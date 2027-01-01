#!/usr/bin/env node
// `npm run verify:cloud` (PERF-027): trova il run di controlli-ramo.yml per
// l'esatto commit di HEAD, aspetta con intervalli lunghi e riporta solo i job
// e i passi falliti con le ultime righe di log. Gestisce run annullati,
// superati, saltati (solo docs/sito), gh assente o non autenticata.

import { execFile, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const WORKFLOW_FILE = 'controlli-ramo.yml';
export const DEFAULT_APPEAR_TIMEOUT_MS = 120_000;
export const DEFAULT_APPEAR_POLL_MS = 5_000;
export const DEFAULT_WAIT_TIMEOUT_MS = 45 * 60_000;
export const DEFAULT_WAIT_POLL_MS = 30_000;
export const LOG_TAIL_LINES = 30;

const RUN_LIST_FIELDS = 'databaseId,headSha,createdAt,status,conclusion,url';
const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out']);

async function defaultGh(args, signal) {
	try {
		const { stdout } = await execFileAsync('gh', args, {
			cwd: ROOT,
			encoding: 'utf8',
			signal,
			maxBuffer: 32 * 1024 * 1024
		});
		return stdout;
	} catch (error) {
		if (error?.name === 'AbortError') throw error;
		if (error?.code === 'ENOENT') {
			const missing = new Error('GitHub CLI (gh) non trovata nel PATH');
			missing.code = 'ENOENT';
			throw missing;
		}
		const wrapped = new Error(String(error?.stderr || error?.message || error).trim() || 'gh fallita');
		wrapped.stderr = error?.stderr;
		wrapped.code = error?.code;
		throw wrapped;
	}
}

function normalizeRun(run) {
	return {
		id: String(run.databaseId ?? run.id ?? ''),
		url: run.url ?? run.html_url ?? '',
		headSha: run.headSha ?? run.head_sha ?? '',
		createdAt: run.createdAt ?? run.created_at ?? '',
		status: run.status,
		conclusion: run.conclusion ?? null
	};
}

/** Il run piu' recente per lo SHA esatto, o `null`. */
export function selectRunForCommit(runs, commit) {
	return (runs ?? [])
		.map(normalizeRun)
		.filter((run) => run.headSha === commit)
		.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0] ?? null;
}

async function fetchRunsForCommit(commit, gh, signal) {
	const output = await gh([
		'run', 'list', '--workflow', WORKFLOW_FILE, '--commit', commit,
		'--limit', '20', '--json', RUN_LIST_FIELDS
	], signal);
	const parsed = JSON.parse(output || '[]');
	if (!Array.isArray(parsed)) throw new Error('Risposta di gh run list non valida');
	return parsed;
}

async function waitForRunForCommit({ commit, gh, signal, appearTimeoutMs, appearPollMs }) {
	const deadline = Date.now() + appearTimeoutMs;
	let failures = 0;
	let lastError = null;
	for (;;) {
		signal?.throwIfAborted();
		try {
			const runs = await fetchRunsForCommit(commit, gh, signal);
			failures = 0;
			lastError = null;
			const run = selectRunForCommit(runs, commit);
			if (run) return run;
		} catch (error) {
			if (error?.name === 'AbortError') throw error;
			lastError = error;
			if (++failures >= 5) throw error;
		}
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			if (lastError) throw lastError;
			return null;
		}
		await delay(Math.min(appearPollMs, remaining), undefined, { signal });
	}
}

async function waitForRunCompletion({ runId, gh, signal, waitTimeoutMs, waitPollMs }) {
	const deadline = Date.now() + waitTimeoutMs;
	let failures = 0;
	for (;;) {
		signal?.throwIfAborted();
		try {
			const output = await gh(['run', 'view', String(runId), '--json', 'status,conclusion,jobs'], signal);
			const view = JSON.parse(output);
			failures = 0;
			if (view.status === 'completed') return view;
		} catch (error) {
			if (error?.name === 'AbortError') throw error;
			if (++failures >= 5) throw error;
		}
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			throw new Error(`Run ${runId}: nessun esito entro ${Math.max(1, Math.round(waitTimeoutMs / 60_000))} minuti.`);
		}
		await delay(Math.min(waitPollMs, remaining), undefined, { signal });
	}
}

/** Nomi dei job e dei passi falliti: nient'altro viene stampato. */
export function failedJobSteps(jobs = []) {
	const failed = [];
	for (const job of jobs ?? []) {
		const steps = (job.steps ?? [])
			.filter((step) => FAILED_CONCLUSIONS.has(step.conclusion))
			.map((step) => step.name ?? '(passo)');
		if (FAILED_CONCLUSIONS.has(job.conclusion) || steps.length > 0) {
			failed.push({ job: job.name ?? job.id ?? '(job)', steps });
		}
	}
	return failed;
}

/** Mappa la conclusione del run in un esito con messaggio distinto. */
export function interpretCloudOutcome({ run, jobs = [], newerRun = false, commit = '' }) {
	const sha = (run?.headSha || commit || '').slice(0, 8);
	const url = run?.url ? `: ${run.url}` : '';
	const conclusion = run?.conclusion ?? null;
	if (conclusion === 'success') {
		return { outcome: 'success', exitCode: 0, message: `Controlli del ramo verdi per ${sha}${url}.` };
	}
	if (conclusion === 'skipped' || conclusion === 'neutral') {
		return {
			outcome: 'skipped',
			exitCode: 0,
			message: `Controlli saltati per ${sha}: il commit non ne richiede (solo docs/ o site/).`
		};
	}
	if (conclusion === 'cancelled') {
		if (newerRun) {
			return {
				outcome: 'superseded',
				exitCode: 1,
				message: `Run di ${sha} superato da un push successivo: ripeti npm run verify:cloud su HEAD.`
			};
		}
		return {
			outcome: 'cancelled',
			exitCode: 1,
			message: `Run di ${sha} annullato prima di un esito: rilancia verify:cloud o ripeti il push.`
		};
	}
	return {
		outcome: 'failure',
		exitCode: 1,
		message: `Controlli falliti per ${sha}${url}`,
		failed: failedJobSteps(jobs)
	};
}

export async function fetchFailedLogTail(runId, gh, { signal, maxLines = LOG_TAIL_LINES } = {}) {
	let text = null;
	for (const args of [
		['run', 'view', String(runId), '--log-failed'],
		['run', 'view', String(runId), '--log']
	]) {
		try {
			text = await gh(args, signal);
			if (text) break;
		} catch (error) {
			if (error?.name === 'AbortError') throw error;
		}
	}
	return text ? failedLogTails(text, maxLines) : [];
}

/**
 * Le ultime righe di ogni lavoro fallito. `gh` mette davanti a ogni riga
 * lavoro, passo e ora, e scrive i colori come testo (`^[[1m`): occupano piu'
 * dell'errore. Senza raggruppare si vedrebbe solo l'ultimo lavoro.
 */
export function failedLogTails(text, maxLines = LOG_TAIL_LINES) {
	const groups = new Map();
	for (const raw of String(text).replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, '').split(/\r?\n/)) {
		const parts = raw.split('\t');
		const grouped = parts.length >= 3;
		const title = grouped ? `${parts[0]} / ${parts[1]}` : '';
		const line = (grouped ? parts.slice(2).join('\t').replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '') : raw).trimEnd();
		if (!line.trim()) continue;
		if (!groups.has(title)) groups.set(title, []);
		groups.get(title).push(line);
	}
	return [...groups].flatMap(([title, lines]) => [...(title ? [`[${title}]`] : []), ...lines.slice(-maxLines)]);
}

async function hasNewerRunForBranch({ run, branch, gh, signal }) {
	if (!branch) return false;
	try {
		const output = await gh([
			'run', 'list', '--workflow', WORKFLOW_FILE, '--branch', branch,
			'--limit', '20', '--json', 'databaseId,createdAt,headSha'
		], signal);
		const runs = JSON.parse(output || '[]').map(normalizeRun);
		return runs.some((next) => next.id !== run.id && String(next.createdAt) > String(run.createdAt));
	} catch {
		return false;
	}
}

/**
 * Trova e attende il run del commit; restituisce un esito strutturato senza
 * stampare (la CLI e i test usano `formatCloudOutcome`).
 */
export async function verifyCloudRun({
	commit,
	branch = null,
	gh = defaultGh,
	signal,
	appearTimeoutMs = DEFAULT_APPEAR_TIMEOUT_MS,
	appearPollMs = DEFAULT_APPEAR_POLL_MS,
	waitTimeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
	waitPollMs = DEFAULT_WAIT_POLL_MS,
	isDocsOnly = async () => false,
	logTailLines = LOG_TAIL_LINES
} = {}) {
	if (!commit) return { outcome: 'error', exitCode: 1, message: 'Commit mancante per verify:cloud.' };
	let run;
	try {
		run = await waitForRunForCommit({ commit, gh, signal, appearTimeoutMs, appearPollMs });
	} catch (error) {
		if (error?.name === 'AbortError') throw error;
		return { outcome: 'error', exitCode: 1, message: `Impossibile leggere i run GitHub: ${error.message}` };
	}
	if (!run) {
		const docsOnly = await isDocsOnly(commit).catch(() => false);
		if (docsOnly) {
			return {
				outcome: 'skipped',
				exitCode: 0,
				message: `Nessun run per ${commit.slice(0, 8)}: il commit contiene solo docs/ o site/.`
			};
		}
		return {
			outcome: 'missing',
			exitCode: 1,
			message: `Nessun run di ${WORKFLOW_FILE} per il commit ${commit.slice(0, 8)} (atteso ${Math.round(appearTimeoutMs / 1000)}s): controlla il push o avvia workflow_dispatch.`
		};
	}
	let view;
	try {
		view = await waitForRunCompletion({ runId: run.id, gh, signal, waitTimeoutMs, waitPollMs });
	} catch (error) {
		if (error?.name === 'AbortError') throw error;
		return { outcome: 'timeout', exitCode: 1, message: error.message, run };
	}
	const merged = { ...run, ...view, headSha: run.headSha || view.headSha || '', url: run.url || view.url || '' };
	let newerRun = false;
	if (merged.conclusion === 'cancelled') newerRun = await hasNewerRunForBranch({ run, branch, gh, signal });
	const verdict = interpretCloudOutcome({ run: merged, jobs: view.jobs ?? [], newerRun, commit });
	verdict.run = run;
	if (verdict.outcome === 'failure') {
		verdict.logLines = await fetchFailedLogTail(run.id, gh, { signal, maxLines: logTailLines });
	}
	return verdict;
}

/** Stampa solo l'esito, i nomi di job/passi falliti e le ultime righe di log. */
export function formatCloudOutcome(verdict, { log = console.log, error = console.error } = {}) {
	if (verdict.exitCode === 0) {
		log(verdict.message);
		return;
	}
	if (verdict.outcome === 'failure') {
		error(verdict.message);
		for (const entry of verdict.failed ?? []) {
			error(`  - ${entry.job}${entry.steps.length > 0 ? `: ${entry.steps.join(', ')}` : ''}`);
		}
		if (verdict.logLines?.length > 0) {
			log('Ultime righe rilevanti:');
			for (const line of verdict.logLines) log(`  ${line}`);
		}
		return;
	}
	error(verdict.message);
}

function checkGhReady() {
	const version = spawnSync('gh', ['--version'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
	if (version.error?.code === 'ENOENT') {
		return 'GitHub CLI (gh) non installata: installa gh e riprova.';
	}
	if (version.error || version.status !== 0) {
		return `GitHub CLI (gh) non utilizzabile: ${(version.stderr || version.stdout || version.error?.message || '').trim()}`;
	}
	const auth = spawnSync('gh', ['auth', 'status'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
	if (auth.error || auth.status !== 0) {
		return 'GitHub CLI non autenticata: esegui `gh auth login` prima di verify:cloud.';
	}
	return null;
}

function gitValue(args) {
	const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
	return result.error || result.status !== 0 ? null : result.stdout.trim();
}

function commitOnlyDocsOrSite(commit) {
	const output = gitValue(['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', commit]);
	if (output === null) return false;
	const paths = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	return paths.length > 0 && paths.every((path) => path.startsWith('docs/') || path.startsWith('site/'));
}

async function cliMain() {
	const argv = process.argv.slice(2);
	for (const arg of argv) {
		if (arg === '--help' || arg === '-h') {
			console.log('Uso: npm run verify:cloud\n\nAttende il run di controlli-ramo.yml del commit di HEAD gia\' inviato su origin.');
			return;
		}
		console.error(`Opzione sconosciuta: ${arg}`);
		process.exitCode = 1;
		return;
	}
	const ghProblem = checkGhReady();
	if (ghProblem) {
		console.error(`[verify:cloud] ${ghProblem}`);
		process.exitCode = 1;
		return;
	}
	const branch = gitValue(['symbolic-ref', '--short', '-q', 'HEAD']);
	if (!branch) {
		console.error('[verify:cloud] HEAD scollegato da un ramo: passa a un ramo inviato su origin.');
		process.exitCode = 1;
		return;
	}
	if (branch === 'main') {
		console.error('[verify:cloud] Sei su main: i controlli del ramo girano solo sugli altri rami.');
		process.exitCode = 1;
		return;
	}
	const commit = gitValue(['rev-parse', 'HEAD']);
	if (!commit) {
		console.error('[verify:cloud] Impossibile leggere HEAD.');
		process.exitCode = 1;
		return;
	}
	const remote = spawnSync('git', ['ls-remote', 'origin', `refs/heads/${branch}`], {
		cwd: ROOT, encoding: 'utf8', windowsHide: true
	});
	if (remote.error || remote.status !== 0) {
		console.error(`[verify:cloud] Impossibile leggere origin/${branch}: ${remote.error?.message || (remote.stderr || '').trim()}`);
		process.exitCode = 1;
		return;
	}
	const remoteSha = remote.stdout.trim().split(/\s+/)[0] || '';
	if (remoteSha !== commit) {
		console.error(`[verify:cloud] HEAD (${commit.slice(0, 8)}) non e' su origin/${branch}${remoteSha ? ` (${remoteSha.slice(0, 8)})` : ''}: esegui git push prima di verify:cloud.`);
		process.exitCode = 1;
		return;
	}
	const controller = new AbortController();
	for (const signalName of ['SIGINT', 'SIGTERM']) {
		process.once(signalName, () => controller.abort());
	}
	try {
		const verdict = await verifyCloudRun({
			commit,
			branch,
			signal: controller.signal,
			isDocsOnly: async (sha) => commitOnlyDocsOrSite(sha)
		});
		formatCloudOutcome(verdict);
		process.exitCode = verdict.exitCode;
	} catch (error) {
		if (error?.name === 'AbortError') {
			process.exitCode = 130;
			return;
		}
		console.error(`[verify:cloud] ${error?.message || error}`);
		process.exitCode = 1;
	}
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) await cliMain();
