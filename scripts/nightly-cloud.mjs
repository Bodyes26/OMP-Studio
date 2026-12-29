// Run di GitHub Actions che accompagnano la Nightly compilata sul Mac (NLC-012):
// partono prima della build locale, cosi' i due tempi si sovrappongono invece
// di sommarsi. I loro job di pubblicazione aspettano il tag `nightly`, che lo
// script locale sposta per ultimo: chi pubblica per primo e' sempre il Mac.

import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { ROOT } from './nightly-version.mjs';

const execFileAsync = promisify(execFile);

/** Nome del job di gate.yml dentro nightly.yml («Gate di qualita / …»). */
const GATE_PREFIX = 'Gate di qualita';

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
		'-f', 'wait_for_local=true'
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
