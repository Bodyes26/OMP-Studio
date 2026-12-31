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

const NO_OUTCOMES: readonly SubagentOutcome[] = [];
/** Il risultato di uno strumento si sostituisce, non si muta: si interpreta una volta sola. */
const awaitedCache = new WeakMap<object, { endedAt: number | undefined; found: readonly SubagentOutcome[] }>();
const reportedCache = new WeakMap<readonly JobResult[], readonly SubagentOutcome[]>();

/**
 * Esiti ritirati dall'agente principale con `wait`: omp in quel caso non manda
 * piu' il messaggio di fine, quindi si leggono dal risultato dello strumento.
 */
export function awaitedOutcomes(entry: ToolEntry): readonly SubagentOutcome[] {
	if (entry.toolName !== 'wait' || entry.running) return NO_OUTCOMES;
	const result = entry.result;
	if (!result) return NO_OUTCOMES;
	const endedAt = entry.endedAt;
	const cached = awaitedCache.get(result);
	if (cached && cached.endedAt === endedAt) return cached.found;
	const found = parseAwaited(result.details, endedAt);
	awaitedCache.set(result, { endedAt, found });
	return found;
}

function parseAwaited(details: unknown, endedAt: number | undefined): readonly SubagentOutcome[] {
	const jobs: unknown = details && typeof details === 'object' && 'jobs' in details ? details.jobs : undefined;
	if (!Array.isArray(jobs)) return NO_OUTCOMES;
	const found: SubagentOutcome[] = [];
	for (const job of jobs as Record<string, unknown>[]) {
		const statusKind = job?.status === 'cancelled' ? 'aborted' : job?.status;
		if (job?.type !== 'task' || typeof job.id !== 'string') continue;
		if (statusKind !== 'completed' && statusKind !== 'failed' && statusKind !== 'aborted') continue;
		const text = (value: unknown) => (typeof value === 'string' ? value : '');
		const raw = text(job.errorText) || text(job.resultText);
		found.push({
			at: typeof job.settledAtMs === 'number' ? job.settledAtMs : endedAt,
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

type OutcomeEntry = ToolEntry | Extract<TranscriptEntry, { kind: 'subagent-result' }>;

function outcomesOf(entry: OutcomeEntry): readonly SubagentOutcome[] {
	if (entry.kind === 'tool') return awaitedOutcomes(entry);
	const jobs = entry.jobs;
	let found = reportedCache.get(jobs);
	if (!found) {
		found = jobs.map((job) => ({ job, at: entry.at }));
		reportedCache.set(jobs, found);
	}
	return found;
}

/**
 * Esiti e lanci di subagenti di una conversazione. Ogni entry si visita quando
 * compare; poi si rileggono le sole `wait`, `task` ed esiti arrivati, perche'
 * il risultato puo' giungere dopo. Se la storia e' stata riscritta si riparte
 * da capo. Mappa ed elenco cambiano identita' solo quando cambiano, cosi' chi
 * li legge non si ridisegna a ogni riga nuova.
 */
export class OutcomeIndex {
	#cursor = 0;
	#first: TranscriptEntry | undefined;
	#last: TranscriptEntry | undefined;
	#sources: { index: number; entry: OutcomeEntry; found: readonly SubagentOutcome[] }[] = [];
	#spawns: readonly ToolEntry[] = [];
	#outcomes: ReadonlyMap<string, SubagentOutcome> = new Map();
	#stale = false;

	#scan(entries: readonly TranscriptEntry[]): void {
		if (
			entries.length < this.#cursor ||
			(this.#cursor > 0 && (entries[0] !== this.#first || entries[this.#cursor - 1] !== this.#last)) ||
			this.#sources.some((source) => entries[source.index] !== source.entry)
		) {
			this.#cursor = 0;
			this.#sources = [];
			this.#spawns = [];
			this.#stale = true;
		}
		const spawned: ToolEntry[] = [];
		for (let index = this.#cursor; index < entries.length; index++) {
			const entry = entries[index];
			if (entry.kind === 'tool') {
				if (entry.toolName === 'task') spawned.push(entry);
				else if (entry.toolName !== 'wait') continue;
			} else if (entry.kind !== 'subagent-result') continue;
			this.#sources.push({ index, entry, found: NO_OUTCOMES });
		}
		if (spawned.length > 0) this.#spawns = this.#spawns.concat(spawned);
		this.#cursor = entries.length;
		this.#first = entries[0];
		this.#last = entries[entries.length - 1];
	}

	/** Chiamate `task`: bastano a ricostruire i subagenti che omp non conosce piu'. */
	spawns(entries: readonly TranscriptEntry[]): readonly ToolEntry[] {
		this.#scan(entries);
		return this.#spawns;
	}

	/** Ultimo esito di ogni subagente: ripreso, conta quello piu' recente. */
	outcomes(entries: readonly TranscriptEntry[]): ReadonlyMap<string, SubagentOutcome> {
		this.#scan(entries);
		for (const source of this.#sources) {
			const found = outcomesOf(source.entry);
			if (found === source.found) continue;
			if (found.length > 0 || source.found.length > 0) this.#stale = true;
			source.found = found;
		}
		if (!this.#stale) return this.#outcomes;
		const latest = new Map<string, SubagentOutcome>();
		for (const { found } of this.#sources) {
			for (const outcome of found) {
				const id = subagentOf(outcome.job);
				if (id) latest.set(id, outcome);
			}
		}
		this.#stale = false;
		this.#outcomes = latest;
		return latest;
	}
}

const indexes = new WeakMap<object, OutcomeIndex>();

/** Indice condiviso fra transcript e riquadro: uno per sessione. */
export function outcomeIndexFor(session: object): OutcomeIndex {
	let index = indexes.get(session);
	if (!index) indexes.set(session, (index = new OutcomeIndex()));
	return index;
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
