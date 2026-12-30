/**
 * Modello puro della traccia dei subagenti in chat (VSUB-009).
 *
 * Un task concluso senza progressi non resta "al lavoro": lo stato vivo
 * richiede un subagente attivo o la chiamata ancora in esecuzione.
 */

import type { ToolEntry } from './session.svelte';
import type { AgentProgress } from './wire';
import { extractToolErrorReason } from './tools/types';

export interface SubagentTraceData {
	assignments: Record<string, unknown>[];
	progress: AgentProgress[];
	total: number;
	/** Solo gli esiti buoni: falliti e fermati si contano a parte. */
	done: number;
	failedCount: number;
	stoppedCount: number;
	live: boolean;
	failed: boolean;
	errorReason?: string;
	totalCalls: number;
	totalMs: number;
}

function assignmentsFor(entry: ToolEntry): Record<string, unknown>[] {
	const args = entry.args ?? {};
	const raw: unknown[] = Array.isArray(args.tasks)
		? args.tasks
		: Array.isArray(args.subagents)
			? args.subagents
			: args.task
				? [args]
				: [];
	return raw.filter((task): task is Record<string, unknown> => !!task && typeof task === 'object');
}

function progressFor(entry: ToolEntry, subagents: AgentProgress[]): AgentProgress[] {
	const details = entry.result?.details;
	const result: AgentProgress[] =
		details && typeof details === 'object' && 'progress' in details && Array.isArray(details.progress)
			? details.progress.filter((p: unknown): p is AgentProgress => !!p && typeof p === 'object')
			: [];
	const direct = subagents.filter((p) => p.parentToolCallId === entry.toolCallId);
	if (direct.length > 0) {
		return direct.map((p) => ({ ...result.find((r) => r.id && r.id === p.id), ...p }));
	}
	return result;
}

export function buildSubagentTrace(entry: ToolEntry, subagents: AgentProgress[]): SubagentTraceData {
	const assignments = assignmentsFor(entry);
	const progress = progressFor(entry, subagents);
	const total = Math.max(progress.length, assignments.length);
	let done = 0;
	let failedCount = 0;
	let stoppedCount = 0;
	for (const p of progress) {
		if (p.status === 'completed') done += 1;
		else if (p.status === 'failed') failedCount += 1;
		else if (p.status === 'aborted') stoppedCount += 1;
	}
	const active = progress.some((p) => p.status === 'running' || p.status === 'pending');
	// Senza progressi lo stato vivo è solo quello della chiamata ancora in corso.
	const live = active || (progress.length === 0 && entry.running === true);
	const failed = entry.result?.isError === true || failedCount > 0;
	const errorReason =
		entry.result?.isError === true
			? extractToolErrorReason({ args: entry.args, result: entry.result })
			: undefined;
	const totalCalls = progress.reduce(
		(n, p) => n + (p.toolCount ?? p.recentTools?.length ?? 0),
		0
	);
	const totalMs = progress.reduce((n, p) => n + (p.durationMs ?? 0), 0);

	return {
		assignments,
		progress,
		total,
		done,
		failedCount,
		stoppedCount,
		live,
		failed,
		errorReason,
		totalCalls,
		totalMs
	};
}
