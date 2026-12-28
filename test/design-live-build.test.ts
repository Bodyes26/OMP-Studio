/**
 * SD-031: cio' che si vede di `publish_boards` mentre il modello lo scrive.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';
import { PartialBoardsParser, parsePartialBoards, safePartialHtml } from '../src/lib/design/partialBoards.ts';

// Import dinamici: i moduli a rune si caricano solo dopo il loader che li compila.
register('./session-svelte-loader.mjs', import.meta.url);
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { LiveBuildFeed, liveBuilds } = await import('../src/lib/design/liveBuild.svelte.ts');

const HTML = '<div class="a">\n\t"Ciao" \\ \u{1F600} è <b title=\'x\'>ok</b></div>';
/** Escape di ogni tipo, compresa una coppia surrogata scritta come \uXXXX. */
const SAMPLE = `{"title":"Due tavole","fileId":"app","boards":[{"name":"A","html":${JSON.stringify(HTML).replace('\u{1F600}', '\\ud83d\\ude00').replace('è', '\\u00e8')},"width":400,"height":1200},{"html":"<p/>","interactive":true,"height":20,"width":30,"id":"n2","name":"B"}]}`;

describe('argomenti parziali di publish_boards', () => {
	it('troncato in ogni punto: l html e un prefisso esatto, mai un valore a meta', () => {
		for (let cut = 0; cut <= SAMPLE.length; cut++) {
			const { fileId, boards } = parsePartialBoards(SAMPLE.slice(0, cut));
			assert.ok(fileId === null || fileId === 'app', `fileId a ${cut}`);
			const [a, b] = boards;
			if (!a) continue;
			assert.ok(HTML.startsWith(a.html), `html a ${cut}: ${JSON.stringify(a.html)}`);
			assert.ok(a.html.isWellFormed(), `surrogato spaiato a ${cut}`);
			assert.ok(a.width === null || a.width === 400, `width a ${cut}`);
			assert.ok(a.height === null || a.height === 1200, `height a ${cut}`);
			assert.ok(!b || b.id === null || b.id === 'n2', `id a ${cut}`);
		}
	});

	it('a un carattere per volta da lo stesso esito, con campi in ordine libero', () => {
		const parser = new PartialBoardsParser();
		for (let i = 0; i < SAMPLE.length; i++) {
			parser.write(SAMPLE[i]);
			parser.snapshot();
		}
		assert.deepEqual(parser.snapshot(), {
			fileId: 'app',
			name: null,
			title: 'Due tavole',
			sharedCss: null,
			boards: [
				{ id: null, name: 'A', html: HTML, width: 400, height: 1200, interactive: null, shared: null, complete: true },
				{ id: 'n2', name: 'B', html: '<p/>', width: 30, height: 20, interactive: true, shared: null, complete: true }
			]
		});
	});

	it('il css comune vale solo intero, e la tavola puo farne a meno', () => {
		const raw = '{"shared":{"css":"body{margin:0}","js":"x()"},"boards":[{"name":"A","shared":false,"html":"x"}]}';
		assert.equal(parsePartialBoards(raw.slice(0, 25)).sharedCss, null);
		const { sharedCss, boards } = parsePartialBoards(raw);
		assert.equal(sharedCss, 'body{margin:0}');
		assert.equal(boards[0]!.shared, false);
	});

	it('la tavola aperta non e completa e quella chiusa si', () => {
		const { boards } = parsePartialBoards('{"boards":[{"name":"A","html":"x"},{"html":"<di');
		assert.deepEqual(boards.map((b) => [b.name, b.html, b.complete]), [['A', 'x', true], ['', '<di', false]]);
	});
});

describe('safePartialHtml', () => {
	const cases: Array<[string, string, string]> = [
		['tag a meta', '<p>a</p><div cla', '<p>a</p>'],
		['attributo con > non chiuso', '<a title="x > y', ''],
		['solo il minore', '<p>a<', '<p>a'],
		['minore nel testo', 'a < b', 'a < b'],
		['commento', 'a<!-- <b>', 'a'],
		['entita', '<p>x &amp', '<p>x '],
		['entita numerica', 'x &#12', 'x '],
		['script chiuso', 'a<script>"<p>"</script>b', 'ab'],
		['script aperto', 'a<SCRIPT src=x>alert(1)', 'a'],
		['style aperto', '<style>a{x:"}"}b{color:re', '<style>a{x:"}"}</style>'],
		['style con @media', '<style>@media print{a{}b{c', '<style>@media print{a{}}</style>'],
		['style senza regole', '<style>a{col', '<style></style>'],
		['html intero', '<style>a{}</style><p title=\'<s>\'>ok</p>', '<style>a{}</style><p title=\'<s>\'>ok</p>']
	];
	for (const [label, input, expected] of cases) {
		it(label, () => assert.equal(safePartialHtml(input), expected));
	}
});

class FeedClient {
	id = 'feed';
	private handler: ((event: AgentSessionEvent) => void) | null = null;
	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			this.handler = null;
		};
	}
	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}
	async abortAndRestoreQueue() {
		return null;
	}
	async send() {
		return undefined;
	}
}

function open(sessionId: string) {
	const client = new FeedClient();
	const session = new AgentSession({ cwd: `/tmp/${sessionId}`, client: client as unknown as OmpRpcClient });
	session.sessionId = sessionId;
	return { session, emit: (event: AgentSessionEvent) => client.emit(event) };
}

const call = { id: 'call-1', name: 'publish_boards' };
const toolcall = (type: string, extra: Record<string, unknown> = {}): AgentSessionEvent => ({
	type: 'message_update',
	assistantMessageEvent: { type, contentIndex: 1, toolCall: call, ...extra }
});

describe('liveBuilds nella sessione', () => {
	it('scrive, salva e si chiude col risultato del tool', () => {
		const { emit } = open('s-run');
		emit({ type: 'agent_start' });
		emit({ type: 'message_start', message: { role: 'assistant', timestamp: 1 } });
		emit(toolcall('toolcall_start'));
		// La forma ricomposta dal backend non porta il nome del tool.
		emit({ type: 'studio_delta', kind: 'toolcall', contentIndex: 1, delta: '{"fileId":"d-run","boards":[{"html":"<p>' });
		assert.equal(liveBuilds.for('s-run')?.phase, 'writing');
		const own = { projectKey: '/tmp/s-run', machine: 'local' };
		assert.equal(liveBuilds.forDesign(own, 'd-run', false)[0]?.boards[0].html, '<p>');
		// Un altro progetto o un'altra macchina col design omonimo non vedono niente.
		assert.equal(liveBuilds.forDesign({ ...own, projectKey: '/tmp/altro' }, 'd-run', false).length, 0);
		assert.equal(liveBuilds.forDesign({ ...own, machine: 'pc' }, 'd-run', false).length, 0);

		emit(toolcall('toolcall_end', { toolCall: { ...call, arguments: { fileId: 'd-run', title: 't', boards: [{ name: 'A', html: '<p></p>' }] } } }));
		assert.equal(liveBuilds.for('s-run')?.phase, 'saving');
		assert.equal(liveBuilds.for('s-run')?.boards[0].complete, true);

		emit({ type: 'tool_execution_start', toolCallId: 'call-1', toolName: 'publish_boards', args: {} });
		assert.equal(liveBuilds.for('s-run')?.phase, 'saving');
		emit({ type: 'tool_execution_end', toolCallId: 'call-1', toolName: 'publish_boards', result: { content: [] } });
		assert.equal(liveBuilds.for('s-run'), null);
		assert.equal(liveBuilds.forDesign(own, 'd-run', false).length, 0);
	});

	it('lo Stop toglie l anteprima', async () => {
		const { session, emit } = open('s-abort');
		emit({ type: 'agent_start' });
		emit(toolcall('toolcall_start'));
		assert.ok(liveBuilds.for('s-abort'));
		const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
		Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: () => 0, clearTimeout: () => {} } });
		try {
			await session.abort();
		} finally {
			if (original) Object.defineProperty(globalThis, 'window', original);
			else Reflect.deleteProperty(globalThis, 'window');
		}
		assert.equal(liveBuilds.for('s-abort'), null);
		emit(toolcall('toolcall_delta', { delta: '{"boards":[' }));
		assert.equal(liveBuilds.for('s-abort'), null);
	});

	it('uno storico riletto non crea anteprime', () => {
		const { emit } = open('s-replay');
		const message = { role: 'assistant' as const, timestamp: 1, content: [{ type: 'toolCall', ...call, arguments: { fileId: 'd', boards: [] } }] };
		emit({ type: 'message_start', message });
		emit({ type: 'message_end', message });
		emit({ type: 'tool_execution_start', toolCallId: 'call-1', toolName: 'publish_boards', args: message.content[0].arguments });
		// Delta fuori da un turno in corso.
		emit(toolcall('toolcall_start'));
		emit(toolcall('toolcall_delta', { delta: '{"boards":[' }));
		assert.equal(liveBuilds.for('s-replay'), null);
	});

	it('un altro tool sullo stesso indice non alimenta l anteprima; aggiornamenti al piu ogni 100 ms', () => {
		let now = 1000;
		const feed = new LiveBuildFeed(() => ({ projectKey: 'p', machine: 'local' }), () => now);
		feed.event('s-feed', { type: 'toolcall_start', contentIndex: 0, toolCall: call });
		feed.delta('s-feed', 0, '{"boards":[{"html":"a');
		const first = liveBuilds.for('s-feed');
		feed.delta('s-feed', 0, 'b');
		assert.equal(liveBuilds.for('s-feed'), first);
		now += 100;
		feed.delta('s-feed', 0, 'c');
		assert.equal(liveBuilds.for('s-feed')?.boards[0].html, 'abc');
		feed.event('s-feed', { type: 'toolcall_start', contentIndex: 0, toolCall: { id: 'x', name: 'write' } });
		feed.delta('s-feed', 0, '{"content":"z"}');
		assert.equal(liveBuilds.for('s-feed'), null);
	});
});
