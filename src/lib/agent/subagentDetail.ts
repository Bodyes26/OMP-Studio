/**
 * Modello puro del riquadro dei subagenti (VSUB-013): trascrizione letta a
 * pezzi, esiti arrivati in chat ed elenco delle conversazioni riaperte, dove
 * omp non conosce piu' i subagenti conclusi.
 */

import { parseTaskResultEnvelope, type JobResult } from './notices';
import type { ToolEntry, TranscriptEntry } from './session.svelte';
import { outcomeStatus, progressFor, type SubagentOutcome } from './subagentTrace';
import type { AgentProgress } from './wire';

export type SubagentReading = 'request' | 'answer' | 'messages' | 'steps';

export type TranscriptItem =
	| { kind: 'step'; id: string; tool: string; text: string | null; target: string | null; at: number }
	| { kind: 'stepEnd'; id: string; at: number }
	| { kind: 'message'; from: string | null; to: string | null; text: string; at: number }
	| { kind: 'answer'; text: string };

/** Lettura nativa di `session_subagent_transcript`. */
export interface SubagentTranscript {
	nextByte: number;
	reset: boolean;
	task: string | null;
	context: string | null;
	agent: string | null;
	model: string | null;
	thinkingLevel: string | null;
	items: TranscriptItem[];
}

export interface SubagentStep {
	id: string;
	text: string;
	at: number;
	end?: number;
}

export interface SubagentMessage {
	/** `null`: il subagente stesso. */
	from: string | null;
	to: string | null;
	text: string;
	at: number;
}

export interface SubagentDetail {
	nextByte: number;
	task?: string;
	context?: string;
	agent?: string;
	model?: string;
	thinkingLevel?: string;
	steps: SubagentStep[];
	messages: SubagentMessage[];
	answer?: string;
}

/** Aggiunge le righe nuove; una trascrizione riscritta riparte da capo. */
export function applyTranscript(current: SubagentDetail | undefined, read: SubagentTranscript): SubagentDetail {
	const base = read.reset ? undefined : current;
	const next: SubagentDetail = {
		nextByte: read.nextByte,
		task: read.task ?? base?.task,
		context: read.context ?? base?.context,
		agent: read.agent ?? base?.agent,
		model: read.model ?? base?.model,
		thinkingLevel: read.thinkingLevel ?? base?.thinkingLevel,
		steps: base ? [...base.steps] : [],
		messages: base ? [...base.messages] : [],
		answer: base?.answer
	};
	for (const item of read.items) {
		if (item.kind === 'step') {
			next.steps.push({ id: item.id, text: item.text ?? [item.tool, item.target].filter(Boolean).join(' '), at: item.at });
		} else if (item.kind === 'stepEnd') {
			const index = next.steps.findLastIndex((step) => step.id === item.id);
			if (index >= 0) next.steps[index] = { ...next.steps[index], end: item.at };
		} else if (item.kind === 'message') {
			next.messages.push({ from: item.from, to: item.to, text: item.text, at: item.at });
		} else {
			next.answer = item.text;
		}
	}
	return next;
}

/** Subagente a cui appartiene un esito; assente per comandi in background. */
export function subagentOf(job: JobResult): string | undefined {
	return job.agentId ?? job.envelope?.id ??
		(job.jobType === 'task' && job.jobId && job.jobId !== 'unknown' ? job.jobId : undefined);
}

/**
 * Esiti ritirati dall'agente principale con `wait`: omp in quel caso non manda
 * piu' il messaggio di fine, quindi si leggono dal risultato dello strumento.
 */
export function awaitedOutcomes(entry: ToolEntry): SubagentOutcome[] {
	if (entry.toolName !== 'wait' || entry.running) return [];
	const details = entry.result?.details;
	const jobs: unknown = details && typeof details === 'object' && 'jobs' in details ? details.jobs : undefined;
	if (!Array.isArray(jobs)) return [];
	const found: SubagentOutcome[] = [];
	for (const job of jobs as Record<string, unknown>[]) {
		const statusKind = job?.status === 'cancelled' ? 'aborted' : job?.status;
		if (job?.type !== 'task' || typeof job.id !== 'string') continue;
		if (statusKind !== 'completed' && statusKind !== 'failed' && statusKind !== 'aborted') continue;
		const text = (value: unknown) => (typeof value === 'string' ? value : '');
		const raw = text(job.errorText) || text(job.resultText);
		found.push({
			at: typeof job.settledAtMs === 'number' ? job.settledAtMs : entry.endedAt,
			job: {
				jobId: job.id,
				jobType: 'task',
				agentId: text(job.agentUrlId) || job.id,
				statusKind,
				durationMs: typeof job.durationMs === 'number' ? job.durationMs : undefined,
				envelope: parseTaskResultEnvelope(raw) ?? undefined,
				raw
			}
		});
	}
	return found;
}

/** Ultimo esito di ogni subagente: ripreso, conta quello piu' recente. */
export function collectOutcomes(entries: readonly TranscriptEntry[]): Map<string, SubagentOutcome> {
	const found = new Map<string, SubagentOutcome>();
	for (const entry of entries) {
		if (entry.kind === 'tool') {
			for (const outcome of awaitedOutcomes(entry)) found.set(outcome.job.agentId ?? outcome.job.jobId, outcome);
			continue;
		}
		if (entry.kind !== 'subagent-result') continue;
		for (const job of entry.jobs) {
			const id = subagentOf(job);
			if (id) found.set(id, { job, at: entry.at });
		}
	}
	return found;
}

/**
 * Subagenti chiesti per nome, nell'ordine chiesto. Quelli che omp non conosce
 * piu' si ricostruiscono dalla chiamata che li ha creati e dal loro esito.
 */
export function subagentRoster(
	ids: readonly string[],
	live: readonly AgentProgress[],
	entries: readonly TranscriptEntry[],
	outcomes: ReadonlyMap<string, SubagentOutcome>,
	busy: boolean
): AgentProgress[] {
	const known = new Map<string, AgentProgress>();
	for (const progress of live) if (progress.id) known.set(progress.id, progress);
	if (ids.some((id) => !known.has(id))) {
		for (const entry of entries) {
			if (entry.kind !== 'tool' || entry.toolName !== 'task') continue;
			for (const progress of progressFor(entry as ToolEntry, [], outcomes, busy)) {
				if (progress.id && !known.has(progress.id)) known.set(progress.id, progress);
			}
		}
	}
	return ids.map((id) => {
		const progress = known.get(id);
		if (progress) return progress;
		const outcome = outcomes.get(id)?.job;
		return { id, status: outcomeStatus(outcome) ?? 'aborted', durationMs: outcome?.durationMs, agent: outcome?.envelope?.agent };
	});
}

/** Prima riga leggibile di un testo Markdown, per le righe dell'elenco. */
export function firstReadableLine(text: string | undefined): string {
	const line = text?.split('\n').map((row) => row.replace(/^[\s>#*-]+/, '').trim()).find((row) => row && !row.startsWith('```'));
	return (line ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '');
}

/** Esiti di subagenti arrivati di fila si leggono insieme; gli altri lavori restano a parte. */
export function splitJobs(jobs: readonly JobResult[]): { subagents: JobResult[]; others: JobResult[] } {
	const subagents: JobResult[] = [];
	const others: JobResult[] = [];
	for (const job of jobs) (subagentOf(job) ? subagents : others).push(job);
	return { subagents, others };
}
