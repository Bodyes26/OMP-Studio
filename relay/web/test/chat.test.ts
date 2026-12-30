import { describe, expect, it } from 'bun:test';
import type { RemoteChatMessage, RemoteChatPage } from '../../src/protocol.ts';
import {
	applyChatEvent,
	applyChatPage,
	batchToolRows,
	buildToolGroupRows,
	classifySpecialTool,
	deduceToolCategory,
	groupMessages,
	isParallelWithPrevious,
	normalizeMessage,
	sliceLiveWindow,
} from '../src/chat/merge.ts';

describe('chat message normalization & old host fallback', () => {
	it('deduces categories for known tool names', () => {
		expect(deduceToolCategory('read')).toBe('read');
		expect(deduceToolCategory('grep')).toBe('search');
		expect(deduceToolCategory('bash')).toBe('run');
		expect(deduceToolCategory('edit')).toBe('edit');
		expect(deduceToolCategory('web_search')).toBe('web');
		expect(deduceToolCategory('unknown_custom_tool')).toBe('other');
		expect(deduceToolCategory(null)).toBe('other');
	});

	it('creates synthetic blocks for old assistant message without blocks', () => {
		const raw: RemoteChatMessage = {
			id: 'm1',
			role: 'assistant',
			text: 'Hello world',
			toolName: null,
			timestamp: 1000
		};
		const norm = normalizeMessage(raw);
		expect(norm.blocks).toBeDefined();
		expect(norm.blocks?.length).toBe(1);
		expect(norm.blocks?.[0]).toEqual({ type: 'text', text: 'Hello world' });
	});

	it('creates synthetic tool call for old tool message without tool object', () => {
		const raw: RemoteChatMessage = {
			id: 't1',
			role: 'tool',
			text: 'src/App.svelte',
			toolName: 'read',
			timestamp: 2000
		};
		const norm = normalizeMessage(raw);
		expect(norm.tool).toBeDefined();
		expect(norm.tool?.category).toBe('read');
		expect(norm.tool?.label).toBe('read');
		expect(norm.tool?.detail).toBe('src/App.svelte');
		expect(norm.tool?.status).toBe('ok');
	});
});

describe('chat event merging', () => {
	it('reconciles partial batches with history without losing repeated words', () => {
		const messages = applyChatEvent([], { kind: 'delta', messageId: 'm', index: 0, offset: 0, text: 'ciao ci' });
		const batch = { kind: 'delta' as const, messageId: 'm', index: 0, offset: 5, text: 'ciao' };
		const merged = applyChatEvent(messages, batch);
		expect(merged[0].text).toBe('ciao ciao');
		expect(applyChatEvent(merged, batch)[0].text).toBe('ciao ciao');
		expect(applyChatEvent(merged, { ...batch, offset: 9, text: 'ciao' })[0].text).toBe('ciao ciaociao');
	});

	it('replaces existing message with same id on message event', () => {
		const initial: RemoteChatMessage[] = [
			{ id: '1', role: 'user', text: 'hi', toolName: null, timestamp: 100 },
			{ id: '2', role: 'assistant', text: 'thinking...', toolName: null, timestamp: 101 }
		];

		const updated = applyChatEvent(initial, {
			kind: 'message',
			message: { id: '2', role: 'assistant', text: 'done!', toolName: null, timestamp: 105 }
		});

		expect(updated.length).toBe(2);
		expect(updated[1].text).toBe('done!');
	});

	it('appends message on message event if id is new', () => {
		const initial: RemoteChatMessage[] = [
			{ id: '1', role: 'user', text: 'hi', toolName: null, timestamp: 100 }
		];

		const updated = applyChatEvent(initial, {
			kind: 'message',
			message: { id: '2', role: 'assistant', text: 'hello', toolName: null, timestamp: 101 }
		});

		expect(updated.length).toBe(2);
		expect(updated[1].id).toBe('2');
	});

	it('creates new assistant message when delta arrives for unknown messageId', () => {
		const initial: RemoteChatMessage[] = [];
		const updated = applyChatEvent(initial, {
			kind: 'delta',
			messageId: 'stream-1',
			text: 'First chunk'
		});

		expect(updated.length).toBe(1);
		expect(updated[0].id).toBe('stream-1');
		expect(updated[0].role).toBe('assistant');
		expect(updated[0].text).toBe('First chunk');
		expect(updated[0].blocks).toEqual([{ type: 'text', text: 'First chunk' }]);
	});

	it('appends text deltas to existing assistant message', () => {
		const initial: RemoteChatMessage[] = [
			{
				id: 'm1',
				role: 'assistant',
				text: 'Hello',
				toolName: null,
				timestamp: 100,
				blocks: [{ type: 'text', text: 'Hello' }]
			}
		];

		const step1 = applyChatEvent(initial, {
			kind: 'delta',
			messageId: 'm1',
			text: ' world'
		});

		expect(step1[0].text).toBe('Hello world');
		expect(step1[0].blocks).toEqual([{ type: 'text', text: 'Hello world' }]);
	});

	it('keeps late thinking out of the answer when reconnecting mid-message', () => {
		const first = applyChatEvent([], { kind: 'delta', messageId: 'm', index: 1, text: 'Ris' });
		const late = applyChatEvent(first, { kind: 'delta', messageId: 'm', index: 0, block: 'thinking', text: 'Analisi' });
		const final = applyChatEvent(late, { kind: 'delta', messageId: 'm', index: 1, text: 'posta' });
		expect(final[0].text).toBe('Risposta');
		expect(final[0].blocks).toEqual([{ type: 'thinking', text: 'Analisi' }, { type: 'text', text: 'Risposta' }]);
		expect(first[0].text).toBe('Ris');
	});

	it('handles thinking and text block deltas with index routing', () => {
		const initial: RemoteChatMessage[] = [];

		const step1 = applyChatEvent(initial, {
			kind: 'delta',
			messageId: 'm1',
			block: 'thinking',
			text: 'I need to check',
			index: 0
		});

		expect(step1[0].blocks).toEqual([{ type: 'thinking', text: 'I need to check' }]);
		expect(step1[0].text).toBe('');

		const step2 = applyChatEvent(step1, {
			kind: 'delta',
			messageId: 'm1',
			block: 'thinking',
			text: ' the files.',
			index: 0
		});

		expect(step2[0].blocks).toEqual([{ type: 'thinking', text: 'I need to check the files.' }]);

		const step3 = applyChatEvent(step2, {
			kind: 'delta',
			messageId: 'm1',
			block: 'text',
			text: 'Here is the result:',
			index: 1
		});

		expect(step3[0].blocks?.length).toBe(2);
		expect(step3[0].blocks?.[0]).toEqual({ type: 'thinking', text: 'I need to check the files.' });
		expect(step3[0].blocks?.[1]).toEqual({ type: 'text', text: 'Here is the result:' });
		expect(step3[0].text).toBe('Here is the result:');
	});
});

describe('history pagination merging', () => {
	it('replaces all messages on replace mode', () => {
		const existing: RemoteChatMessage[] = [
			{ id: '1', role: 'user', text: 'old', toolName: null, timestamp: 10 }
		];
		const page: RemoteChatPage = {
			messages: [{ id: '2', role: 'user', text: 'new', toolName: null, timestamp: 20 }],
			before: 'cursor-1'
		};

		const result = applyChatPage(existing, page, 'replace');
		expect(result.messages.length).toBe(1);
		expect(result.messages[0].id).toBe('2');
		expect(result.before).toBe('cursor-1');
	});

	it('prepends older messages deduplicating by id', () => {
		const existing: RemoteChatMessage[] = [
			{ id: '2', role: 'assistant', text: 'second', toolName: null, timestamp: 20 },
			{ id: '3', role: 'user', text: 'third', toolName: null, timestamp: 30 }
		];
		const olderPage: RemoteChatPage = {
			messages: [
				{ id: '1', role: 'user', text: 'first', toolName: null, timestamp: 10 },
				{ id: '2', role: 'assistant', text: 'second', toolName: null, timestamp: 20 }
			],
			before: null
		};

		const result = applyChatPage(existing, olderPage, 'prepend');
		expect(result.messages.map((m) => m.id)).toEqual(['1', '2', '3']);
		expect(result.before).toBeNull();
	});
});

describe('tool grouping and turn footers', () => {
	it('groups consecutive tool messages and computes tool summary', () => {
		const messages: RemoteChatMessage[] = [
			{ id: 'u1', role: 'user', text: 'Fix bug', toolName: null, timestamp: 1000 },
			{
				id: 't1',
				role: 'tool',
				text: 'grep error',
				toolName: 'grep',
				timestamp: 1100,
				tool: {
					category: 'search',
					label: 'Cerca',
					detail: 'error',
					meta: '1 file',
					intent: null,
					status: 'ok',
					errorReason: null,
					startedAt: 1100,
					endedAt: 1200,
					diffStats: null,
					diff: null,
					output: null,
					todos: null
				}
			},
			{
				id: 't2',
				role: 'tool',
				text: 'edit bug.ts',
				toolName: 'edit',
				timestamp: 1250,
				tool: {
					category: 'edit',
					label: 'Modifica',
					detail: 'bug.ts',
					meta: '2 righe',
					intent: null,
					status: 'ok',
					errorReason: null,
					startedAt: 1250,
					endedAt: 1400,
					diffStats: [3, 1],
					diff: '+1|line\n-2|old',
					output: null,
					todos: null
				}
			},
			{
				id: 'a1',
				role: 'assistant',
				text: 'Bug fixed!',
				toolName: null,
				timestamp: 1500,
				model: 'Claude 3.5'
			}
		];

		const { items, turnFootersByIndex } = groupMessages(messages);

		expect(items.length).toBe(3);
		expect(items[0].kind).toBe('user');
		expect(items[1].kind).toBe('tool-group');
		expect(items[2].kind).toBe('assistant');

		if (items[1].kind === 'tool-group') {
			expect(items[1].summary.totalCalls).toBe(2);
			expect(items[1].summary.counts.search).toBe(1);
			expect(items[1].summary.counts.edit).toBe(1);
			expect(items[1].summary.totalAdd).toBe(3);
			expect(items[1].summary.totalDel).toBe(1);
			expect(items[1].summary.durationMs).toBe(300); // 1400 - 1100
		}

		const footer = turnFootersByIndex.get(2);
		expect(footer).toBeDefined();
		expect(footer?.assistantText).toBe('Bug fixed!');
		expect(footer?.toolCallsCount).toBe(2);
		expect(footer?.model).toBe('Claude 3.5');
		expect(footer?.diff).toEqual({ added: 3, removed: 1 });
	});

	it('keeps one group across the empty assistant step that precedes each tool call', () => {
		const tool = (id: string): RemoteChatMessage => ({ id, role: 'tool', text: 'Leggi', toolName: 'read', timestamp: 1 });
		const silent = (id: string): RemoteChatMessage => ({ id, role: 'assistant', text: '', toolName: null, timestamp: 1 });
		const messages: RemoteChatMessage[] = [
			{ id: 'u1', role: 'user', text: 'Controlla', toolName: null, timestamp: 1 },
			silent('a1'),
			tool('t1'),
			silent('a2'),
			tool('t2'),
			{ id: 'a3', role: 'assistant', text: '', toolName: null, timestamp: 1, blocks: [{ type: 'thinking', text: 'ragiono' }] },
			tool('t3'),
			{ id: 'a4', role: 'assistant', text: 'Fatto', toolName: null, timestamp: 2, blocks: [{ type: 'text', text: 'Fatto' }] }
		];

		const { items } = groupMessages(messages);

		expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'assistant']);
		const group = items[1];
		expect(group.kind === 'tool-group' && group.messages.map((m) => m.id)).toEqual(['t1', 't2', 'a3', 't3']);
	});
});

describe('righe autonome e parita con Studio', () => {
	const toolMessage = (
		id: string,
		toolName: string,
		over: Partial<NonNullable<RemoteChatMessage['tool']>> = {}
	): RemoteChatMessage => ({
		id,
		role: 'tool',
		text: id,
		toolName,
		timestamp: 1000,
		tool: {
			category: 'other',
			label: toolName,
			detail: null,
			meta: null,
			intent: null,
			status: 'ok',
			errorReason: null,
			startedAt: 1000,
			endedAt: 1100,
			diffStats: null,
			diff: null,
			output: null,
			todos: null,
			...over
		}
	});

	it('estrae ask, todo, task, corsia, anteprime, design e heads-up dal gruppo di strumenti', () => {
		const messages: RemoteChatMessage[] = [
			{ id: 'u1', role: 'user', text: 'Fammi vedere', toolName: null, timestamp: 900 },
			toolMessage('t1', 'read', { category: 'read' }),
			toolMessage('a1', 'ask', {
				category: 'ask',
				ask: {
					state: 'answered',
					answers: [{ id: 'q1', question: 'Procedo?', kind: 'answered', choices: ['Si'], images: [] }],
					headline: 'Procedo?',
					extra: 0,
					hasAnswer: true,
					clarificationOnly: false,
					answerAvailable: true,
					expandable: true
				}
			}),
			toolMessage('td1', 'todo', {
				category: 'todo',
				todos: [{ text: 'Fatto', status: 'completed' }]
			}),
			toolMessage('tk1', 'task', { category: 'task' }),
			toolMessage('c1', 'corsia_avvia', { category: 'other' }),
			toolMessage('p1', 'studio_preview', {
				artifact: { kind: 'html', title: 'Prova', bytes: 10, content: '<div/>' }
			}),
			toolMessage('d1', 'publish_boards', { toolCallId: 'd1' }),
			toolMessage('h1', 'studio_headsup', { headsup: 'Manca una verifica.' }),
			{ id: 'a2', role: 'assistant', text: 'Ecco fatto.', toolName: null, timestamp: 1200 }
		];

		const { items, turnFootersByIndex } = groupMessages(messages);
		expect(items.map((item) => item.kind)).toEqual([
			'user',
			'tool-group',
			'ask',
			'todo',
			'task',
			'corsia',
			'preview',
			'design',
			'assistant',
			'headsup'
		]);
		const group = items[1];
		expect(group.kind === 'tool-group' && group.messages.map((message) => message.id)).toEqual(['t1']);
		const headsup = items[9];
		expect(headsup.kind === 'headsup' && headsup.text).toBe('Manca una verifica.');
		expect(turnFootersByIndex.get(items.length - 1)?.toolCallsCount).toBe(7);
	});

	it('un bash che invoca studio_headsup resta un passo e produce la frase a fine turno', () => {
		const { items } = groupMessages([
			{ id: 'u1', role: 'user', text: 'Verifica', toolName: null, timestamp: 900 },
			toolMessage('b1', 'bash', { category: 'run', headsup: 'Attenzione: test non eseguiti' }),
			{ id: 'a1', role: 'assistant', text: 'Fatto', toolName: null, timestamp: 1200 }
		]);
		expect(items.map((item) => item.kind)).toEqual(['user', 'tool-group', 'assistant', 'headsup']);
		expect(items[1].kind === 'tool-group' && items[1].messages.map((m) => m.id)).toEqual(['b1']);
		expect(items[3].kind === 'headsup' && items[3].text).toBe('Attenzione: test non eseguiti');
	});

	it('classifica i tool speciali anche con solo toolName o categoria', () => {
		expect(classifySpecialTool(toolMessage('a', 'ask'))).toBe('ask');
		expect(classifySpecialTool(toolMessage('t', 'todo'))).toBe('todo');
		expect(classifySpecialTool(toolMessage('k', 'task'))).toBe('task');
		expect(classifySpecialTool(toolMessage('c', 'corsia_stato'))).toBe('corsia');
		expect(classifySpecialTool(toolMessage('p', 'studio_preview'))).toBe('corsia');
		expect(
			classifySpecialTool(
				toolMessage('p', 'studio_preview', {
					artifact: { kind: 'mermaid', title: 'D', bytes: 1, content: 'graph TD' }
				})
			)
		).toBe('preview');
		expect(classifySpecialTool(toolMessage('d', 'publish_boards'))).toBe('design');
		expect(classifySpecialTool(toolMessage('h', 'studio_headsup', { headsup: 'Attenzione' }))).toBe('headsup');
		expect(classifySpecialTool(toolMessage('b', 'bash', { headsup: 'Attenzione' }))).toBeNull();
		expect(classifySpecialTool(toolMessage('r', 'read', { category: 'read' }))).toBeNull();
	});

	it('nasconde il pie del turno finche il lavoro o una domanda sono in corso', () => {
		const completed: RemoteChatMessage[] = [
			{ id: 'u1', role: 'user', text: 'Quanto fa?', toolName: null, timestamp: 1000 },
			toolMessage('t1', 'read', { category: 'read', startedAt: 1100, endedAt: 1200 }),
			{ id: 'a1', role: 'assistant', text: 'Due.', toolName: null, timestamp: 1300 }
		];
		expect(groupMessages(completed).turnFootersByIndex.has(2)).toBe(true);
		expect(groupMessages(completed, { busy: true }).turnFootersByIndex.size).toBe(0);

		const running = toolMessage('t1', 'bash', {
			category: 'run',
			status: 'running',
			startedAt: 1100,
			endedAt: null
		});
		expect(
			groupMessages([
				{ id: 'u1', role: 'user', text: 'Esegui', toolName: null, timestamp: 1000 },
				running
			]).turnFootersByIndex.size
		).toBe(0);

		const waitingAsk = toolMessage('a1', 'ask', {
			category: 'ask',
			status: 'running',
			ask: {
				state: 'waiting',
				answers: [],
				headline: 'Quale?',
				extra: 0,
				hasAnswer: false,
				clarificationOnly: false,
				answerAvailable: false,
				expandable: false
			}
		});
		expect(
			groupMessages([
				{ id: 'u1', role: 'user', text: 'Scegli', toolName: null, timestamp: 1000 },
				waitingAsk,
				{ id: 'a2', role: 'assistant', text: 'Aspetto.', toolName: null, timestamp: 1300 }
			]).turnFootersByIndex.size
		).toBe(0);
	});

	it('chiude il pie del turno precedente quando arriva il messaggio utente dopo', () => {
		const { items, turnFootersByIndex } = groupMessages([
			{ id: 'u1', role: 'user', text: 'Primo', toolName: null, timestamp: 1000 },
			toolMessage('t1', 'read', { category: 'read', startedAt: 1000, endedAt: 1500 }),
			{ id: 'a1', role: 'assistant', text: 'Fatto', toolName: null, timestamp: 1600 },
			{ id: 'u2', role: 'user', text: 'Secondo', toolName: null, timestamp: 2000 },
			toolMessage('t2', 'read', { category: 'read', status: 'running', startedAt: 2100, endedAt: null })
		]);
		expect(items[items.length - 1].kind).toBe('tool-group');
		expect(turnFootersByIndex.get(2)?.assistantText).toBe('Fatto');
		expect(turnFootersByIndex.has(items.length - 1)).toBe(false);
	});

	it('raggruppa solo da tre righe di sistema consecutive', () => {
		const system = (id: string): RemoteChatMessage => ({
			id,
			role: 'system',
			text: `nota ${id}`,
			toolName: null,
			timestamp: null
		});
		const two = groupMessages([system('s1'), system('s2')]).items;
		expect(two.map((item) => item.kind)).toEqual(['system', 'system']);
		const three = groupMessages([system('s1'), system('s2'), system('s3')]).items;
		expect(three.length).toBe(1);
		expect(three[0].kind).toBe('system-group');
		expect(three[0].kind === 'system-group' && three[0].messages.map((m) => m.id)).toEqual([
			's1',
			's2',
			's3'
		]);
		const interrupted = groupMessages([system('s1'), system('s2'), { id: 'a1', role: 'assistant', text: 'ciao', toolName: null, timestamp: 1 }, system('s3')]).items;
		expect(interrupted.map((item) => item.kind)).toEqual(['system', 'system', 'assistant', 'system']);
	});

	it('conta chiamate e ragionamento separati, con errori e motivi', () => {
		const messages: RemoteChatMessage[] = [
			{
				id: 'a0',
				role: 'assistant',
				text: '',
				toolName: null,
				timestamp: 1200,
				blocks: [{ type: 'thinking', text: 'Ragiono' }]
			},
			toolMessage('t1', 'bash', {
				category: 'run',
				status: 'error',
				errorReason: 'exit 1',
				startedAt: 1000,
				endedAt: 1500,
				diffStats: [2, 1]
			})
		];
		const summary = groupMessages([
			{ id: 'u1', role: 'user', text: 'Fai', toolName: null, timestamp: 900 },
			...messages
		]).items.find((item) => item.kind === 'tool-group');
		expect(summary?.kind).toBe('tool-group');
		if (summary?.kind !== 'tool-group') return;
		expect(summary.summary.totalCalls).toBe(1);
		expect(summary.summary.activityCount).toBe(2);
		expect(summary.summary.counts).toEqual({ think: 1, run: 1 });
		expect(summary.summary.failedCount).toBe(1);
		expect(summary.summary.failedReasons).toEqual(['exit 1']);
		expect(summary.summary.durationMs).toBe(500);
		expect(summary.summary.totalAdd).toBe(2);
		expect(summary.summary.totalDel).toBe(1);
	});

	it('una risposta di solo ragionamento senza tool resta una risposta normale', () => {
		const { items } = groupMessages([
			{ id: 'u1', role: 'user', text: 'Pensa', toolName: null, timestamp: 900 },
			{
				id: 'a1',
				role: 'assistant',
				text: '',
				toolName: null,
				timestamp: 1000,
				blocks: [{ type: 'thinking', text: 'Ci penso' }]
			}
		]);
		expect(items.map((item) => item.kind)).toEqual(['user', 'assistant']);
	});

	it('raggruppa in batch le chiamate sovrapposte e applica la finestra delle ultime cinque', () => {
		const messages: RemoteChatMessage[] = [
			toolMessage('t1', 'read', { category: 'read', startedAt: 1000, endedAt: 1500 }),
			toolMessage('t2', 'read', { category: 'read', startedAt: 1100, endedAt: 1600 }),
			toolMessage('t3', 'read', { category: 'read', startedAt: 2000, endedAt: 2500 }),
			toolMessage('t4', 'read', { category: 'read', startedAt: 2400, status: 'running', endedAt: null }),
			{
				id: 'th',
				role: 'assistant',
				text: '',
				toolName: null,
				timestamp: 2600,
				blocks: [{ type: 'thinking', text: 'Ragiono' }]
			},
			toolMessage('t5', 'read', { category: 'read', startedAt: 2700, endedAt: 2800 }),
			toolMessage('t6', 'read', { category: 'read', startedAt: 2900, endedAt: 3000 }),
			toolMessage('t7', 'read', { category: 'read', startedAt: 3100, endedAt: 3200 })
		];
		const rows = buildToolGroupRows(messages);
		expect(rows.map((row) => row.id)).toEqual(['t1', 't2', 't3', 't4', 'th', 't5', 't6', 't7']);
		expect(isParallelWithPrevious(messages[0], messages[1])).toBe(true);
		expect(isParallelWithPrevious(messages[1], messages[2])).toBe(false);
		expect(isParallelWithPrevious(messages[2], messages[3])).toBe(true);
		expect(isParallelWithPrevious(messages[4], messages[5])).toBe(false);
		const batches = batchToolRows(rows);
		expect(batches.map((batch) => batch.map((row) => row.id))).toEqual([
			['t1', 't2'],
			['t3', 't4'],
			['th'],
			['t5'],
			['t6'],
			['t7']
		]);
		const windowed = sliceLiveWindow(rows);
		expect(windowed.visible.map((row) => row.id)).toEqual(['t4', 'th', 't5', 't6', 't7']);
		expect(windowed.hidden.map((row) => row.id)).toEqual(['t1', 't2', 't3']);
		expect(windowed.hiddenCount).toBe(3);
		expect(sliceLiveWindow(rows.slice(0, 5)).hiddenCount).toBe(0);
	});
});

describe('duration formatting by language', () => {
	it('formats seconds with comma for italian and dot for english', () => {
		const { formatDurationSecs } = require('../src/chat/merge.ts');
		expect(formatDurationSecs(1400, 'it')).toBe('1,4 s');
		expect(formatDurationSecs(1400, 'en')).toBe('1.4 s');
		expect(formatDurationSecs(2600, 'it')).toBe('2,6 s');
		expect(formatDurationSecs(2600, 'en')).toBe('2.6 s');
		expect(formatDurationSecs(0, 'it')).toBe('0,0 s');
		expect(formatDurationSecs(0, 'en')).toBe('0.0 s');
	});
});
