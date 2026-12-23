/** Causa dei subagenti fermi (VSUB-010), su risultati reali di omp. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAsyncResult } from '../src/lib/agent/notices.ts';
import { groupFailures } from '../src/lib/agent/subagentFailure.ts';

const LIMIT = "[commandcode/deepseek/deepseek-v4-pro] 429 You've reached your 5-hour usage limit for your plan. Your limit resets at 2026-11-20T23:27:03.119Z. Please wait. (type=rate_limit_error)";
const envelope = (id: string, body: string, status = 'failed (exit 1)') =>
	`── Job ${id} (${id}) ──\n<task-result id="${id}" agent="task" status="${status}" duration="1m">\n${body}\n</task-result>`;
const parse = (items: [string, string, string?][]) =>
	parseAsyncResult(
		`<system-notice>\n${items.length} background jobs have completed. Resume your work using the results below.\n\n${items.map(([id, body, status]) => envelope(id, body, status)).join('\n\n')}\n</system-notice>`,
		{ jobs: items.map(([id]) => ({ jobId: id, agentId: id, type: 'task', status: 'failed' })) }
	);

test('due guasti identici fanno una voce, quello diverso resta separato', () => {
	const groups = groupFailures(parse([
		['A', `<output>\n${LIMIT}\n</output>`],
		['B', '<output>\n[google-antigravity/gemini] Retry budget exhausted after 10 retries: Request was aborted\n</output>'],
		['C', `<output>\n${LIMIT}\n</output>`]
	]));
	assert.deepEqual(groups.map((g) => [g.cause.kind, g.cause.provider, g.jobs.map((j) => j.agentId)]), [
		['limit', 'commandcode', ['A', 'C']],
		['retries', 'google-antigravity', ['B']]
	]);
	assert.equal(groups[0].cause.resetsAt, Date.parse('2026-11-20T23:27:03.119Z'));
	assert.equal(groups[1].cause.count, 10);
});

test('un subagente fermato su richiesta non passa per guasto', () => {
	const jobs = parse([
		['A', '<abort-reason>Cancelled by caller — the agent is still live</abort-reason>\n<output>\n(no output) after 4 req\n</output>', 'cancelled'],
		['B', '<abort-reason>Soft request budget exceeded (305 requests; budget 200) — agent did not yield</abort-reason>', 'cancelled']
	]);
	assert.deepEqual(jobs.map((job) => job.statusKind), ['aborted', 'aborted']);
	const causes = groupFailures(jobs).map((g) => g.cause);
	assert.deepEqual(causes.map((c) => c.kind), ['cancelled', 'requests']);
	assert.deepEqual([causes[1].count, causes[1].max], [305, 200]);
});

test('una causa non riconosciuta resta con le parole di omp', () => {
	const [group] = groupFailures(parse([['A', '<output>\nQualcosa di mai visto\n</output>'], ['B', '<error>SYSTEM WARNING: Subagent ended without a final message.</error>']]));
	assert.deepEqual([group.cause.kind, group.cause.text], ['other', 'Qualcosa di mai visto']);
});

test('ripresa fallita senza envelope: il limite si riconosce dal testo', () => {
	const [group] = groupFailures(parseAsyncResult(
		'<system-notice>\nBackground job W has completed.\nResume your work using the result below.\nWake turn failed: [anthropic/claude] 429 {"type":"error","error":{"type":"rate_limit_error"}} retry-after-ms=10137000. No answer was produced.\n</system-notice>',
		{ jobs: [{ jobId: 'W', agentId: 'W', type: 'task', status: 'failed' }] }
	));
	assert.deepEqual([group.cause.kind, group.cause.provider, group.cause.resetsAt], ['limit', 'anthropic', undefined]);
});
