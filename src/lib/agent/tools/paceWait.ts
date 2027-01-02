/**
 * PERF-033: attesa dei comandi pesanti in chat.
 *
 * Modello puro, senza rune ne' store: legge un `PaceJob` del custode e separa
 * l'attesa dall'esecuzione. Il tempo non si conta due volte: l'attesa va da
 * `queuedAt` a `startedAt`, il comando da `startedAt` a `endedAt` (o a `now`
 * mentre gira). Un annullamento in coda non ha esecuzione.
 */

import type { PaceJob } from '#lib/stores/pace.svelte.ts';

/** Sotto un secondo l'attesa non vale una riga a parte: la coda vuota dura pochi ms. */
export const PACE_WAIT_VISIBLE_MS = 1000;

export interface PaceSnapshot {
	jobs: readonly PaceJob[];
	history: readonly PaceJob[];
	now: number;
}

export interface PaceEntryState {
	job: PaceJob;
	/** In coda: non ancora partito ne' concluso. */
	waiting: boolean;
	/** Annullato in coda: non e' stato eseguito. */
	cancelled: boolean;
	/** Partito per richiesta esplicita dell'utente. */
	forced: boolean;
	/** Partito perche' e' scaduta l'attesa massima. */
	timedOut: boolean;
	/** Attesa reale da mostrare separata dall'esecuzione. */
	showWait: boolean;
	waitMs: number;
	executionMs: number;
	/** Millisecondi che mancano all'avvio comunque; 0 a scadenza raggiunta o fuori attesa. */
	remainingMs: number;
	deadlineMs: number;
}

/**
 * Trova il job del custode legato a una chiamata della chat.
 *
 * Un job ancora fra gli attivi con la chiamata gia' conclusa appartiene a un
 * comando in sottofondo (bash async): non va mostrato come attesa di quella
 * chiamata. Lo storico e' ordinato dal piu' recente.
 */
export function findPaceJob(
	toolCallId: string | undefined,
	entryRunning: boolean,
	jobs: readonly PaceJob[],
	history: readonly PaceJob[]
): PaceJob | undefined {
	if (!toolCallId) return undefined;
	for (const job of jobs) {
		if (job.toolCallId !== toolCallId) continue;
		if (entryRunning || job.endedAt !== null) return job;
		break;
	}
	for (const job of history) {
		if (job.toolCallId === toolCallId) return job;
	}
	return undefined;
}

/** Stato leggibile di un job: attesa, esecuzione e scadenza, senza sovrapposizioni. */
export function paceEntryState(job: PaceJob, now: number): PaceEntryState {
	const nowMs = Number.isFinite(now) ? now : Date.now();
	const queuedAt = Number.isFinite(job.queuedAt) ? job.queuedAt : nowMs;
	const startedAt = job.startedAt;
	const endedAt = job.endedAt;
	const waiting = startedAt === null && endedAt === null;
	const cancelled = job.reason === 'cancelled';
	const forced = job.reason === 'forced';
	const timedOut = job.reason === 'timeout';
	const waitSeconds = Number.isFinite(job.waitSeconds) && job.waitSeconds > 0 ? job.waitSeconds : 0;
	const deadlineMs = queuedAt + waitSeconds * 1000;
	const waitEnd = startedAt ?? endedAt ?? nowMs;
	const waitMs = Math.max(0, waitEnd - queuedAt);
	const executionMs = startedAt === null ? 0 : Math.max(0, (endedAt ?? nowMs) - startedAt);
	const remainingMs = waiting && waitSeconds > 0 ? Math.max(0, deadlineMs - nowMs) : 0;
	const showWait = forced || timedOut || cancelled || waitMs >= PACE_WAIT_VISIBLE_MS;
	return { job, waiting, cancelled, forced, timedOut, showWait, waitMs, executionMs, remainingMs, deadlineMs };
}

/** Correla la chiamata al job del custode; `null` se non passa dalla coda. */
export function paceStateForTool(
	toolCallId: string | undefined,
	entryRunning: boolean,
	snapshot: PaceSnapshot
): PaceEntryState | null {
	const job = findPaceJob(toolCallId, entryRunning, snapshot.jobs, snapshot.history);
	return job ? paceEntryState(job, job.endedAt ?? snapshot.now) : null;
}
