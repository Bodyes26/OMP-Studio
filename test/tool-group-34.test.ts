import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	LIVE_WINDOW_SIZE,
	batchRows,
	buildToolGroupRows,
	commandCitation,
	isGroupOpen,
	isParallelWithPrevious,
	sliceLiveWindow,
	summarizeRows,
	visibleGroupRows
} from '../src/lib/agent/tools/toolGroup.ts';
import { buildSubagentTrace } from '../src/lib/agent/subagentTrace.ts';
import type { ToolEntry, AssistantEntry } from '../src/lib/agent/session.svelte.ts';
import type { AgentProgress } from '../src/lib/agent/wire.ts';
import { useLocale } from './locale.ts';

// Scenario '34 chiamate tool' (Gate R32 - C10 Acceptance) e correzioni
// della lettura: storico chiuso, finestra dal vivo, parallelismo reale,
// conteggi senza thinking, errore breve e subagenti senza progressi.
describe('Scenario 34 chiamate tool (Gate R32 - C10, C11)', () => {
	beforeEach(() => useLocale('it'));

	function makeTool(
		id: number,
		name: string,
		args: Record<string, unknown>,
		opts: {
			diff?: string;
			fail?: boolean;
			par?: boolean;
			startedAt?: number;
			endedAt?: number;
			running?: boolean;
			resultText?: string;
			details?: Record<string, unknown>;
			batchId?: string;
		} = {}
	): ToolEntry {
		const resultText = opts.resultText ?? (opts.fail ? 'Command failed' : 'Success');
		const details = {
			...(opts.diff ? { diff: opts.diff } : {}),
			...(opts.details ?? {})
		};
		const entry: ToolEntry = {
			id,
			kind: 'tool',
			toolCallId: `call_${id}`,
			toolName: name,
			args: { ...args, ...(opts.par ? { _par: true } : {}) },
			result: opts.running
				? undefined
				: {
						isError: opts.fail === true,
						details,
						content: [{ type: 'text', text: resultText }]
					},
			running: opts.running === true,
			startedAt: opts.startedAt ?? id * 1000,
			endedAt: opts.running ? undefined : (opts.endedAt ?? id * 1000 + 400)
		};
		if (opts.batchId) Object.assign(entry, { batchId: opts.batchId });
		return entry;
	}

	function makeThinking(id: number, text: string): AssistantEntry {
		return {
			id,
			kind: 'assistant',
			blocks: [{ type: 'thinking', text }]
		} as AssistantEntry;
	}

	it('finestra dal vivo: 34 chiamate restano entro 6 righe durante il lavoro', () => {
		const totalCalls = 34;
		const entries = Array.from({ length: totalCalls }, (_, i) =>
			makeTool(i + 1, 'bash', { command: `cmd ${i + 1}` })
		);
		const rows = buildToolGroupRows(entries);

		for (let count = 1; count <= totalCalls; count++) {
			const partial = rows.slice(0, count);
			const window = sliceLiveWindow(partial, LIVE_WINDOW_SIZE);
			const renderedRowCount = window.visible.length + (window.hiddenCount > 0 ? 1 : 0);
			assert.ok(
				renderedRowCount <= 6,
				`Con ${count} chiamate avviate, le righe visualizzate (${renderedRowCount}) devono essere <= 6`
			);
			assert.ok(window.visible.length <= 5, 'la finestra visibile non supera mai 5 elementi');
			assert.equal(window.visible.at(-1)?.id, count, 'la finestra finisce sull’attività più recente');
			if (count > 5) {
				assert.equal(window.hiddenCount, count - 5, 'il contatore nascosto è esatto');
			} else {
				assert.equal(window.hiddenCount, 0);
			}
		}
	});

	it('la finestra dal vivo conta le attività ma il conteggio chiamate esclude il ragionamento', () => {
		const entries: (ToolEntry | AssistantEntry)[] = [
			makeThinking(1, 'raccolgo il contesto'),
			makeTool(2, 'read', { path: 'src/a.ts' }),
			makeThinking(3, 'valuto la modifica'),
			makeTool(4, 'edit', { path: 'src/a.ts' }),
			makeThinking(5, 'verifico i test'),
			makeTool(6, 'bash', { command: 'npm test' }),
			makeTool(7, 'read', { path: 'src/b.ts' })
		];
		const rows = buildToolGroupRows(entries);
		const stats = summarizeRows(rows);
		assert.equal(stats.callCount, 4, 'solo le 4 chiamate tool sono chiamate');
		assert.equal(stats.activityCount, 7, 'le attività includono i passaggi di ragionamento');
		assert.equal(stats.counts.think, 3);

		const window = sliceLiveWindow(rows, 5);
		assert.deepEqual(window.visible.map((row) => row.id), [3, 4, 5, 6, 7]);
		assert.equal(window.hiddenCount, 2);
		assert.equal(window.hiddenCallCount, 1, 'fra le nascoste solo una è una chiamata');
	});

	it('raggruppamento parallelo: bracketing corretto con segnale esplicito', () => {
		const entries: ToolEntry[] = [
			makeTool(1, 'bash', { command: 'gh run list' }),
			makeTool(2, 'bash', { command: 'gh run view 8812' }),
			makeTool(3, 'bash', { command: 'gh run view 8790' }, { par: true }),
			makeTool(4, 'bash', { command: 'gh run view 8764' }, { par: true }),
			makeTool(5, 'grep', { pattern: 'waitForTimeout' }),
			makeTool(6, 'grep', { pattern: 'Date.now()' }, { par: true })
		];

		const batches = batchRows(buildToolGroupRows(entries));
		assert.equal(batches.length, 3, 'raggruppa in 3 batch distinti');
		assert.deepEqual(batches.map((batch) => batch.map((row) => row.id)), [[1], [2, 3, 4], [5, 6]]);
	});

	it('non deduce il parallelismo dalla sola vicinanza temporale', () => {
		const sequential = makeTool(1, 'read', { path: 'a.ts' }, { startedAt: 1000, endedAt: 1050 });
		const next = makeTool(2, 'read', { path: 'b.ts' }, { startedAt: 1100, endedAt: 1500 });
		assert.equal(
			isParallelWithPrevious(next, sequential),
			false,
			'due chiamate ravvicinate ma non sovrapposte restano sequenziali'
		);

		const running = makeTool(3, 'bash', { command: 'npm run build' }, {
			startedAt: 2000,
			running: true
		});
		const concurrent = makeTool(4, 'bash', { command: 'npm run lint' }, {
			startedAt: 2000,
			running: true
		});
		assert.equal(
			isParallelWithPrevious(concurrent, running),
			true,
			'la seconda parte mentre la prima è ancora in corso'
		);

		const sameBatch = makeTool(6, 'grep', { pattern: 'x' }, { batchId: 'batch-1' });
		const sameBatchNext = makeTool(7, 'grep', { pattern: 'y' }, { batchId: 'batch-1' });
		assert.equal(isParallelWithPrevious(sameBatchNext, sameBatch), true, 'batchId esplicito');
	});

	it('lo storico è chiuso di default; dal vivo è aperto e la scelta manuale vince', () => {
		assert.equal(isGroupOpen(false, null), false, 'storico chiuso di default');
		assert.equal(isGroupOpen(true, null), true, 'dal vivo aperto di default');
		assert.equal(isGroupOpen(false, true), true, 'apertura manuale rispettata a fine turno');
		assert.equal(isGroupOpen(true, false), false, 'chiusura manuale rispettata dal vivo');

		const rows = buildToolGroupRows(
			Array.from({ length: 8 }, (_, i) => makeTool(i + 1, 'read', { path: `file-${i}.ts` }))
		);
		assert.equal(visibleGroupRows(rows, { live: false, showAllLive: false }).visible.length, 8);
		const liveWindow = visibleGroupRows(rows, { live: true, showAllLive: false });
		assert.equal(liveWindow.visible.length, 5);
		assert.equal(liveWindow.hiddenCount, 3);
		const expanded = visibleGroupRows(rows, { live: true, showAllLive: true });
		assert.equal(expanded.visible.length, 8);
		assert.equal(expanded.hiddenCount, 0);
	});

	it('il riepilogo finale somma fedelmente modifiche (+a -d) ed errori', () => {
		// Le modifiche dello scenario 3 del prototipo:
		// edit('src/test/setup.ts', [6, 0]) -> +6, -0
		// edit('tests/unit/orderSummary.test.ts', [9, 3]) -> +9, -3
		// edit('tests/e2e/checkout.spec.ts', [7, 12]) -> +7, -12
		// edit('tests/e2e/cart.spec.ts', [4, 6]) -> +4, -6
		// edit('tests/e2e/fixtures/api.ts', [11, 2]) -> +11, -2
		// Totale aggiunte: 6 + 9 + 7 + 4 + 11 = 37
		// Totale rimozioni: 0 + 3 + 12 + 6 + 2 = 23
		function buildOmpDiff(added: number, removed: number): string {
			const rows: string[] = [' 1|// context'];
			for (let i = 0; i < added; i++) rows.push(`+${i + 2}|added line ${i}`);
			for (let j = 0; j < removed; j++) rows.push(`-${j + 2}|removed line ${j}`);
			return rows.join('\n');
		}

		const group3Tools: ToolEntry[] = [
			makeTool(1, 'edit', { path: 'src/test/setup.ts' }, { diff: buildOmpDiff(6, 0) }),
			makeTool(2, 'edit', { path: 'tests/unit/orderSummary.test.ts' }, { diff: buildOmpDiff(9, 3) }),
			makeTool(3, 'edit', { path: 'tests/e2e/checkout.spec.ts' }, { diff: buildOmpDiff(7, 12), par: true }),
			makeTool(4, 'edit', { path: 'tests/e2e/cart.spec.ts' }, { diff: buildOmpDiff(4, 6), par: true }),
			makeTool(5, 'edit', { path: 'tests/e2e/fixtures/api.ts' }, { diff: buildOmpDiff(11, 2) }),
			makeTool(6, 'bash', { command: 'pnpm lint' }),
			makeTool(7, 'bash', { command: 'pnpm typecheck' }, { par: true }),
			makeTool(8, 'bash', { command: 'pnpm test orderSummary --repeat 200' }),
			makeTool(9, 'bash', { command: 'pnpm playwright test checkout cart' }, { par: true }),
			makeTool(10, 'bash', { command: 'pnpm test' }),
			makeTool(11, 'bash', { command: 'git diff --stat' })
		];

		// Esempio con errori da gruppo 2:
		const group2Errors: ToolEntry[] = [
			makeTool(12, 'bash', { command: 'pnpm test orderSummary --repeat 50' }, {
				fail: true,
				details: { exitCode: 1 },
				resultText: 'error[E0432]: unresolved import `crate::missing::Module`\n  --> src/main.rs:12:5\n'
			}),
			makeTool(13, 'bash', { command: 'pnpm playwright test checkout' }, {
				fail: true,
				par: true,
				details: { exitCode: 1 },
				resultText: 'Test failed: checkout'
			})
		];

		const allRows = buildToolGroupRows([...group3Tools, ...group2Errors]);
		const summary = summarizeRows(allRows);

		assert.equal(summary.totalAdd, 37, 'totale righe aggiunte corretto (37)');
		assert.equal(summary.totalDel, 23, 'totale righe rimosse corretto (23)');
		assert.equal(summary.failedCount, 2, 'conteggio errori corretto (2 falliti)');
		assert.equal(summary.counts.edit, 5, '5 modifiche');
		assert.equal(summary.counts.run, 8, '8 comandi run');
		assert.equal(summary.callCount, 13, '13 chiamate');
		assert.equal(summary.failedReasons.length, 2);
		assert.ok(
			summary.failedReasons[0]?.includes('unresolved import'),
			`motivo di errore breve e utile: "${summary.failedReasons[0]}"`
		);
		assert.ok(summary.failedReasons[0]!.length <= 140, 'il motivo resta breve');
	});

	it('cita il comando con il codice di uscita, non il log intero', () => {
		const entry = makeTool(1, 'bash', { command: 'pnpm test orderSummary' }, {
			fail: true,
			details: { exitCode: 1 },
			resultText: 'prima riga\nseconda riga di log\nultima riga di log'
		});
		const citation = commandCitation(entry);
		assert.ok(citation);
		assert.match(citation!, /\$ pnpm test orderSummary/);
		assert.match(citation!, /exit 1/);
		assert.doesNotMatch(citation!, /prima riga|ultima riga/, 'non include il log del comando');

		const ok = makeTool(2, 'bash', { command: 'pnpm lint' }, { details: { exitCode: 0 } });
		assert.equal(commandCitation(ok), '$ pnpm lint\nexit 0');
		assert.equal(commandCitation(makeTool(3, 'read', { path: 'a.ts' })), undefined);
	});
});

describe('SubagentTrace: stato vivo e errore senza progressi (VSUB-009)', () => {
	beforeEach(() => useLocale('it'));

	it('un task concluso senza progressi non resta al lavoro', () => {
		const entry: ToolEntry = {
			id: 1,
			kind: 'tool',
			toolCallId: 'task_1',
			toolName: 'task',
			args: { tasks: [{ agent: 'reviewer', task: 'Controlla il diff' }] },
			result: { details: {}, content: [{ type: 'text', text: 'fatto' }] },
			running: false,
			startedAt: 1000,
			endedAt: 2000
		};
		const trace = buildSubagentTrace(entry, []);
		assert.equal(trace.live, false);
		assert.equal(trace.total, 1);
		assert.equal(trace.failed, false);
	});

	it('un task ancora in corso senza progressi resta al lavoro', () => {
		const entry: ToolEntry = {
			id: 1,
			kind: 'tool',
			toolCallId: 'task_2',
			toolName: 'task',
			args: { tasks: [{ agent: 'reviewer', task: 'Controlla il diff' }] },
			running: true,
			startedAt: 1000
		};
		const trace = buildSubagentTrace(entry, []);
		assert.equal(trace.live, true);
		assert.equal(trace.total, 1);
	});

	it('un errore senza progressi è fallito, con motivo breve, e non vivo', () => {
		const entry: ToolEntry = {
			id: 1,
			kind: 'tool',
			toolCallId: 'task_3',
			toolName: 'task',
			args: { tasks: [{ agent: 'reviewer', task: 'Controlla il diff' }] },
			result: {
				isError: true,
				content: [{ type: 'text', text: 'API key mancante per il subagente\nstack trace' }]
			},
			running: false,
			startedAt: 1000,
			endedAt: 1200
		};
		const trace = buildSubagentTrace(entry, []);
		assert.equal(trace.live, false);
		assert.equal(trace.failed, true);
		assert.equal(trace.done, 0);
		assert.ok(trace.errorReason?.includes('API key mancante'));
		assert.ok(trace.errorReason!.length <= 140);
	});

	it('falliti e fermati non contano fra i completati', () => {
		const entry: ToolEntry = {
			id: 1,
			kind: 'tool',
			toolCallId: 'task_esiti',
			toolName: 'task',
			args: {},
			running: false,
			startedAt: 1000,
			endedAt: 2000
		};
		const subagents: AgentProgress[] = (['completed', 'failed', 'aborted', 'running'] as const).map((status) => ({
			id: status,
			parentToolCallId: 'task_esiti',
			status
		}));
		const trace = buildSubagentTrace(entry, subagents);
		assert.deepEqual([trace.done, trace.failedCount, trace.stoppedCount, trace.total], [1, 1, 1, 4]);
	});

	it('riconosce lo stato vivo dal progresso del subagente', () => {
		const entry: ToolEntry = {
			id: 1,
			kind: 'tool',
			toolCallId: 'task_4',
			toolName: 'task',
			args: { task: 'Controlla il diff' },
			result: { details: { progress: [{ id: 'sub-1', status: 'running', toolCount: 2 }] } },
			running: false,
			startedAt: 1000,
			endedAt: 2000
		};
		const progress: AgentProgress[] = [{ id: 'sub-1', parentToolCallId: 'task_4', status: 'running' }];
		const trace = buildSubagentTrace(entry, progress);
		assert.equal(trace.live, true);
		assert.equal(trace.total, 1);
		assert.equal(trace.done, 0);
		assert.equal(trace.totalCalls, 2);
		// Lo snapshot diretto più recente vince: completato non è più vivo.
		const doneTrace = buildSubagentTrace(entry, [
			{ id: 'sub-1', parentToolCallId: 'task_4', status: 'completed', toolCount: 2, durationMs: 500 }
		]);
		assert.equal(doneTrace.live, false);
		assert.equal(doneTrace.done, 1);
		assert.equal(doneTrace.totalMs, 500);
	});
});
