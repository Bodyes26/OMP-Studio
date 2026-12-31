import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyTranscript,
	awaitedOutcomes,
	OutcomeIndex,
	firstReadableLine,
	splitJobs,
	subagentRoster,
	type SubagentTranscript
} from '../src/lib/agent/subagentDetail.ts';
import { buildSubagentTrace } from '../src/lib/agent/subagentTrace.ts';
import { failureCause } from '../src/lib/agent/subagentFailure.ts';
import { classifySystemMessage } from '../src/lib/agent/notices.ts';
import type { JobResult } from '../src/lib/agent/notices.ts';
import type { ToolEntry, TranscriptEntry } from '../src/lib/agent/session.svelte.ts';

const read = (over: Partial<SubagentTranscript>): SubagentTranscript => ({
	nextByte: 0, reset: false, task: null, context: null, agent: null, model: null, thinkingLevel: null, items: [], ...over
});
const job = (id: string, statusKind: JobResult['statusKind']): JobResult => ({
	jobId: `job-${id}`, jobType: 'task', agentId: id, statusKind, raw: '', durationMs: 1000
});
const collectOutcomes = (entries: readonly TranscriptEntry[]) => new OutcomeIndex().outcomes(entries);
const spawn = (ids: string[]): ToolEntry => ({
	id: 1, kind: 'tool', toolCallId: 'call', toolName: 'task', args: {}, running: false, startedAt: 0, endedAt: 1,
	result: { details: { progress: ids.map((id) => ({ id, status: 'pending' })) } }
});

describe('riquadro dei subagenti (VSUB-013)', () => {
	it('unisce le letture parziali e chiude il passaggio giusto', () => {
		const first = applyTranscript(undefined, read({ nextByte: 10, task: 'Coda', items: [
			{ kind: 'step', id: 'a', tool: 'read', text: 'Legge', target: null, at: 1 },
			{ kind: 'step', id: 'b', tool: 'bash', text: null, target: 'npm test', at: 2 }
		] }));
		const next = applyTranscript(first, read({ nextByte: 20, items: [
			{ kind: 'stepEnd', id: 'a', at: 5 },
			{ kind: 'message', from: 'Main', to: null, text: 'Vai', at: 6 },
			{ kind: 'answer', text: 'Fatto' }
		] }));
		assert.deepEqual(next.steps, [{ id: 'a', text: 'Legge', at: 1, end: 5 }, { id: 'b', text: 'bash npm test', at: 2 }]);
		assert.equal(next.task, 'Coda');
		assert.equal(next.answer, 'Fatto');
		assert.equal(next.messages.length, 1);
		assert.equal(first.steps[0].end, undefined);
		assert.deepEqual(applyTranscript(next, read({ reset: true })).steps, []);
	});

	it('a chat riaperta ricava gli esiti dalla conversazione', () => {
		const call = spawn(['Uno', 'Due', 'Tre']);
		const entries = [call, { id: 2, kind: 'subagent-result', jobs: [job('Uno', 'completed'), job('Due', 'failed')], at: 9 }] as TranscriptEntry[];
		const outcomes = collectOutcomes(entries);
		const status = (busy: boolean) => subagentRoster(['Uno', 'Due', 'Tre', 'Ignoto'], [], entries, outcomes, busy).map((s) => s.status);
		assert.deepEqual(status(false), ['completed', 'failed', 'aborted', 'aborted']);
		assert.deepEqual(status(true).slice(0, 3), ['completed', 'failed', 'pending']);
		const trace = buildSubagentTrace(call, [], outcomes, false);
		assert.deepEqual([trace.live, trace.done, trace.failedCount, trace.stoppedCount], [false, 1, 1, 1]);
	});

	it('un subagente ripreso mostra l\'ultimo esito e lo stato vivo prevale', () => {
		const entries = [spawn(['Uno']),
			{ id: 2, kind: 'subagent-result', jobs: [job('Uno', 'failed')] },
			{ id: 3, kind: 'subagent-result', jobs: [job('Uno', 'completed')] }] as TranscriptEntry[];
		const outcomes = collectOutcomes(entries);
		assert.equal(outcomes.get('Uno')?.job.statusKind, 'completed');
		assert.equal(subagentRoster(['Uno'], [{ id: 'Uno', status: 'running' }], entries, outcomes, true)[0].status, 'running');
	});

	it('legge gli esiti ritirati con wait, compreso il lancio fermato per quota', () => {
		const held = 'Task execution failed: Studio did not start this subagent: anthropic/claude-sonnet-5-6 is out of quota until 12:41, and the user asked for that model.';
		const wait: ToolEntry = {
			id: 5, kind: 'tool', toolCallId: 'w', toolName: 'wait', args: {}, running: false, startedAt: 0, endedAt: 9,
			result: { details: { jobs: [
				{ id: 'Uno', type: 'task', status: 'completed', durationMs: 5, settledAtMs: 7, agentUrlId: 'Uno', resultText: '<task-result id="Uno" agent="impl" status="completed" duration="2.6s">\n<output>\nok\n</output>\n</task-result>' },
				{ id: 'Due', type: 'task', status: 'failed', agentUrlId: 'Due', errorText: held },
				{ id: 'Tre', type: 'task', status: 'running' },
				{ id: 'bash-1', type: 'bash', status: 'completed' }
			] } }
		};
		const found = awaitedOutcomes(wait);
		assert.deepEqual(found.map(({ job, at }) => [job.agentId, job.statusKind, at]), [['Uno', 'completed', 7], ['Due', 'failed', 9]]);
		assert.equal(found[0].job.envelope?.body?.trim(), 'ok');
		assert.deepEqual(failureCause(found[1].job).kind, 'held');
		assert.equal(failureCause(found[1].job).provider, 'anthropic');
		assert.equal(collectOutcomes([wait]).size, 2);
		assert.deepEqual(awaitedOutcomes({ ...wait, running: true }), []);
	});

	it('indice incrementale: risultato tardivo, ripresa e storia riscritta', () => {
		const index = new OutcomeIndex();
		const wait: ToolEntry = { id: 2, kind: 'tool', toolCallId: 'w', toolName: 'wait', args: {}, running: true, startedAt: 0 };
		const entries = [spawn(['Uno']), wait] as TranscriptEntry[];
		const pending = index.outcomes(entries);
		assert.equal(pending.size, 0);
		entries.push({ id: 3, kind: 'notice' } as TranscriptEntry);
		assert.equal(index.outcomes(entries), pending, 'una riga estranea non cambia la mappa');

		wait.result = { details: { jobs: [{ id: 'Uno', type: 'task', status: 'failed' }] } };
		wait.running = false;
		wait.endedAt = 4;
		assert.equal(index.outcomes(entries).get('Uno')?.job.statusKind, 'failed');

		entries.push({ id: 4, kind: 'subagent-result', jobs: [job('Uno', 'completed')], at: 9 } as TranscriptEntry);
		assert.equal(index.outcomes(entries).get('Uno')?.job.statusKind, 'completed');
		assert.equal(index.spawns(entries).length, 1);

		// Tolta una riga di mezzo e accodata un'altra: stessa lunghezza.
		entries.splice(1, 1);
		entries.push({ id: 5, kind: 'subagent-result', jobs: [job('Due', 'aborted')], at: 10 } as TranscriptEntry);
		assert.deepEqual([...index.outcomes(entries).keys()], ['Uno', 'Due']);

		entries.splice(0);
		assert.equal(index.outcomes(entries).size, 0);
		assert.equal(index.spawns(entries).length, 0);
	});

	it('separa i comandi in background dai subagenti', () => {
		const bash: JobResult = { jobId: 'bash-1', jobType: 'bash', statusKind: 'completed', raw: 'ok' };
		assert.deepEqual(splitJobs([job('Uno', 'completed'), bash]).others, [bash]);
	});

	it('la prima riga leggibile non mostra i segni del Markdown', () => {
		assert.equal(firstReadableLine('\n## **Fatto**: vedi [coda](/x.md)\nresto'), 'Fatto: vedi coda');
	});

	it('i messaggi copiati fra due subagenti non arrivano in chat', () => {
		assert.equal(classifySystemMessage({ role: 'custom', customType: 'irc:relay', display: true, details: { from: 'Uno', to: 'Due', body: 'x' }, text: 'x' }), null);
	});
});
