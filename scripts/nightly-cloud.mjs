// Run di GitHub Actions che accompagnano la Nightly compilata sul Mac (NLC-012):
// partono prima della build locale, cosi' i due tempi si sovrappongono invece
// di sommarsi. I loro job di pubblicazione aspettano il tag `nightly`, che lo
// script locale sposta per ultimo: chi pubblica per primo e' sempre il Mac.

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ROOT } from './nightly-version.mjs';

const execFileAsync = promisify(execFile);

/** Nome del job di gate.yml dentro nightly.yml («Gate di qualita / …»). */
const GATE_PREFIX = 'Gate di qualita';

/**
 * Passi di gate.yml, nightly.yml e controlli-main.yml che falliscono per il
 * codice: ripeterli sullo stesso commit da' lo stesso esito. Gli altri (rete,
 * cache, runner) si possono ritentare. Chi rinomina un passo aggiorna l'elenco.
 */
const CODE_STEPS = new Set([
	'La patch di tao arriva da vendor/tao',
	'Allineamento dei quattro file di versione',
	'Prepara il frontend',
	'Tipi del frontend',
	'Smoke test delle funzionalita critiche',
	"Igiene del diff dell'ultimo commit",
	'Test, tipi e bundle',
	'Test del backend Rust',
	'Lint del backend Rust'
]);

async function runGh(args, signal) {
	const { stdout } = await execFileAsync('gh', args, { cwd: ROOT, encoding: 'utf8', signal, maxBuffer: 16 * 1024 * 1024 });
	return stdout;
}

/** Avvia nightly.yml in attesa della pubblicazione locale e ne restituisce id e indirizzo. */
export async function dispatchNightlyRun({ commit, buildId, platforms, signal, gh = runGh }) {
	const output = await gh([
		'workflow', 'run', 'nightly.yml', '--ref', 'main',
		'-f', `commit=${commit}`,
		'-f', `build_id=${buildId}`,
		'-f', `platforms=${platforms}`,
		'-f', 'wait_for_local=true',
		// Lo script ha gia' controllato il commit, o l'utente ha scelto --ignore-red.
		'-f', 'ignore_red=true'
	], signal);
	const match = /https:\/\/\S+\/actions\/runs\/(\d+)/.exec(output);
	if (!match) throw new Error('GitHub CLI non ha restituito il run avviato: aggiorna gh.');
	return { id: match[1], url: match[0], platforms };
}

/** Annulla i run rimasti senza una pubblicazione locale da completare. */
export async function cancelRuns(runs, gh = runGh) {
	await Promise.allSettled(runs.map((run) => gh(['run', 'cancel', run.id])));
}

/** Esito complessivo dei job del gate: `pending`, `success` o `failure`. */
export function gateState(jobs) {
	const gate = jobs.filter((job) => job.name.startsWith(GATE_PREFIX));
	if (gate.some((job) => job.status === 'completed' && job.conclusion !== 'success')) return 'failure';
	return gate.length > 0 && gate.every((job) => job.status === 'completed') ? 'success' : 'pending';
}

async function poll(read, { signal, timeoutMs, pollMs, what }) {
	const deadline = Date.now() + timeoutMs;
	let failures = 0;
	for (;;) {
		signal?.throwIfAborted();
		try {
			const result = await read();
			failures = 0;
			if (result !== null) return result;
		} catch (error) {
			signal?.throwIfAborted();
			// Una risposta mancata di GitHub non e' un esito: si insiste per poco.
			if (++failures >= 5) throw error;
		}
		if (Date.now() >= deadline) throw new Error(`${what}: nessun esito entro ${Math.round(timeoutMs / 60_000)} minuti.`);
		await delay(pollMs, undefined, { signal });
	}
}

/** Aspetta che tipi, test, relay e igiene siano verdi nel cloud; altrimenti lancia. */
export async function waitForGate(run, { signal, gh = runGh, timeoutMs = 15 * 60_000, pollMs = 5000 } = {}) {
	const state = await poll(async () => {
		const jobs = JSON.parse(await gh([
			'api', `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`,
			'--jq', '[.jobs[] | {name, status, conclusion}]'
		], signal));
		const current = gateState(jobs);
		return current === 'pending' ? null : current;
	}, { signal, timeoutMs, pollMs, what: 'Gate di qualita\' nel cloud' });
	if (state !== 'success') throw new Error(`Gate di qualita' fallito nel cloud: ${run.url}`);
}

/** Aspetta la fine del run e ne restituisce la conclusione (`success`, `failure`, …). */
export function waitForRun(run, { signal, gh = runGh, timeoutMs = 25 * 60_000, pollMs = 5000 } = {}) {
	return poll(async () => {
		const { status, conclusion } = JSON.parse(await gh([
			'api', `repos/{owner}/{repo}/actions/runs/${run.id}`, '--jq', '{status, conclusion}'
		], signal));
		return status === 'completed' ? conclusion : null;
	}, { signal, timeoutMs, pollMs, what: `Run ${run.url}` });
}

/**
 * Controllo del codice gia' fallito su questo commit, o `null` (NLC-016). Per
 * ogni job conta l'esito piu' recente: un test instabile ripetuto e passato non
 * blocca piu'.
 */
export async function findRedCheck(commit, { signal, gh = runGh } = {}) {
	const runs = JSON.parse(await gh([
		'api', `repos/{owner}/{repo}/actions/runs?head_sha=${commit}&per_page=50`,
		'--jq', '[.workflow_runs[] | select(.status == "completed") | {id, url: .html_url, createdAt: .created_at}]'
	], signal)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const seen = new Set();
	for (const run of runs) {
		const jobs = JSON.parse(await gh([
			'api', `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`,
			'--jq', '[.jobs[] | {name, conclusion, failed: [.steps[]? | select(.conclusion == "failure") | .name]}]'
		], signal));
		for (const { name, conclusion, failed } of jobs) {
			if (seen.has(name) || !['success', 'failure'].includes(conclusion)) continue;
			seen.add(name);
			const step = failed.find((item) => CODE_STEPS.has(item));
			if (step) return { job: name, step, url: run.url };
		}
	}
	return null;
}

export function redCheckMessage(commit, { job, step, url }) {
	return `Il commit ${commit.slice(0, 8)} ha gia' fallito «${step}» (${job}): ${url}\n` +
		"Rilanciarlo darebbe lo stesso esito: correggi e crea un commit nuovo. Se il test e' instabile, --ignore-red (nel workflow ignore_red=true) lo ripete.";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
	const commit = process.argv[2] === '--check-red' ? process.argv[3] : null;
	if (!commit) throw new Error('Uso: node scripts/nightly-cloud.mjs --check-red <commit>');
	const red = await findRedCheck(commit);
	if (red) {
		console.error(redCheckMessage(commit, red));
		process.exitCode = 1;
	}
}
