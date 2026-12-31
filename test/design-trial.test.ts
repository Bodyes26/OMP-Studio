// Prove di una tavola dentro Studio (SD-039) e blocco del browser sulle tavole (SD-041).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import studioDesign from '../extensions/studio-design.ts';
import { cleanSteps, withTrial } from '../src/lib/design/trial.ts';
import { frameSource, newDesign, pageFrames, putBoard } from '../src/lib/design/document.ts';

type Part = { type: string; text?: string; data?: string };
type Result = { content: Part[]; isError?: boolean };
type Tool = { execute: (id: string, params: Record<string, unknown>, signal: undefined, onUpdate: undefined, ctx: unknown) => Promise<Result> };
type Schema = { optional(): Schema; describe(text: string): Schema };
type Hook = (event: { toolName: string; input: Record<string, unknown> }, ctx: unknown) => { block: true; reason: string } | undefined;

const schema = (): Schema => ({ optional: schema, describe: schema });
const zod = { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema };
const tools = new Map<string, Tool>();
let hook: Hook;
studioDesign({
	zod,
	registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool),
	on: (event: string, handler: unknown) => {
		if (event === 'tool_call') hook = handler as Hook;
	}
} as never);

const HTML = '<!doctype html>\n<html><head></head>\n<body>\n<button>Salva</button>\n<script>boom()</script>\n</body></html>';

describe('passi di una prova', () => {
	it('un passo sbagliato si ferma prima di aprire Studio e dice quale correggere', () => {
		const cases: Array<[unknown, RegExp]> = [
			[[], /at least one step/],
			[[{ do: 'tap', target: 'a' }], /Step 1: "do" must be one of/],
			[[{ do: 'shot' }, { do: 'click' }], /Step 2: click needs "target"/],
			[[{ do: 'fill', target: 'input' }], /fill needs "text"/],
			[[{ do: 'eval', code: 'const = 1' }], /Step 1: the code does not parse/],
			[[{ do: 'wait' }], /wait needs "ms"/],
			[[{ do: 'wait', ms: 6000 }, { do: 'wait', ms: 6000 }], /more than 10 s/],
			[Array.from({ length: 7 }, () => ({ do: 'shot' })), /At most 6 shots/]
		];
		for (const [steps, message] of cases) assert.throws(() => cleanSteps(steps), message);
		// Svuotare un campo e' un passo valido.
		assert.equal(cleanSteps([{ do: 'fill', target: 'input', text: '' }])[0]!.text, '');
	});

	it('gli script sono validi e le righe della tavola non si spostano', () => {
		const doc = putBoard(newDesign('D'), { name: 'A', html: HTML, width: 400, height: 300, interactive: true }).doc;
		const source = frameSource(doc, pageFrames(doc)[0]!.id);
		const page = withTrial(source, cleanSteps([{ do: 'eval', code: "// nota\nreturn '</script><!--'" }, { do: 'eval', code: '1 + 1' }, { do: 'shot' }]));
		const lineOf = (html: string) => html.slice(0, html.indexOf('boom()')).split('\n').length;
		assert.equal(lineOf(page), lineOf(HTML));
		const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
		assert.ok(scripts.length >= 4);
		for (const script of scripts) assert.doesNotThrow(() => new Function(script));
	});
});

describe('try_board e browser', () => {
	const saved = new Map<string, string | undefined>();
	let home: string;
	let project: string;
	let drafts: string;
	const ctx = () => ({ sessionManager: { getCwd: () => project, getSessionId: () => 's' } });
	const call = (name: string, params: Record<string, unknown>) => tools.get(name)!.execute('call', params, undefined, undefined, ctx());
	const exchange = () => join(home, process.platform === 'win32' ? join('omp-studio', 'previews') : join('.omp-studio', 'previews'));

	before(() => {
		home = mkdtempSync(join(tmpdir(), 'studio-trial-home-'));
		for (const key of ['HOME', 'LOCALAPPDATA', 'OMP_LANE_ID', 'OMP_PROJECT_ID']) saved.set(key, process.env[key]);
		process.env.HOME = home;
		process.env.LOCALAPPDATA = home;
		delete process.env.OMP_LANE_ID;
		delete process.env.OMP_PROJECT_ID;
		project = mkdtempSync(join(process.cwd(), '.trial-project-'));
		execFileSync('git', ['init', '-q'], { cwd: project });
		drafts = mkdtempSync(join(tmpdir(), 'studio-trial-drafts-'));
		mkdirSync(exchange(), { recursive: true });
	});
	after(() => {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		for (const dir of [home, project, drafts]) rmSync(dir, { recursive: true, force: true });
	});

	it('prima di lavorare a un design il browser e libero', () => {
		assert.equal(hook({ toolName: 'eval', input: { code: `await browser.open({ url: "file://${drafts}/A.html" })` } }, ctx()), undefined);
	});

	it('i passi arrivano a Studio e tornano esiti e immagini, senza toccare il design', async () => {
		writeFileSync(join(drafts, 'A.html'), HTML);
		const published = await call('publish_boards', { name: 'Prova', title: 'Bozza', check: false, boards: [{ name: 'A', group: 'v', width: 400, height: 300, interactive: true, htmlPath: join(drafts, 'A.html') }, { name: 'B', group: 'v', width: 400, height: 300, html: HTML, interactive: true }] });
		assert.ok(!published.isError, JSON.stringify(published.content));
		assert.match(JSON.stringify(published.content), /stop and ask the user which one/);

		let page = '';
		const watcher = watch(exchange(), (_event, name) => {
			if (!name || !/^[^.].*(?<!\.ack)\.json$/.test(name) || !existsSync(join(exchange(), name))) return;
			const request = JSON.parse(readFileSync(join(exchange(), name), 'utf8'));
			if (request.render === false || page) return;
			page = readFileSync(join(request.cwd, request.file_path), 'utf8');
			const trial = { steps: [{ ok: true, detail: 'image 1 at 90 ms' }, { ok: false, detail: 'Nothing matches "#x".' }], shots: [{ step: 0, mimeType: 'image/png', data: 'UNO' }] };
			writeFileSync(join(exchange(), `${request.id}.ack.json`), JSON.stringify({ ok: true, errors: [], snapshot: { mimeType: 'image/png', data: 'FINE' }, trial }));
		});
		const before = JSON.stringify((await call('get_version_history', { fileId: 'prova' })).content[1]);
		try {
			const result = await call('try_board', { board: 'A', steps: [{ do: 'shot', at: 90 }, { do: 'click', target: '#x' }, { do: 'read' }] });
			assert.equal(result.isError, true);
			assert.equal(result.content[1]!.text, '1. shot: image 1 at 90 ms\n2. click: FAILED, Nothing matches "#x".\n3. read: not run');
			assert.deepEqual(result.content.filter((part) => part.type === 'image').map((part) => part.data), ['UNO', 'FINE']);
			assert.match(page, /__studioTrial/);
		} finally {
			watcher.close();
		}
		assert.equal(JSON.stringify((await call('get_version_history', { fileId: 'prova' })).content[1]), before);
	});

	it('una tavola aperta nel browser si ferma; app, siti e file del progetto passano', () => {
		const opens = (toolName: string, text: string) => hook({ toolName, input: toolName === 'eval' ? { code: text } : { command: text } }, ctx());
		assert.match(opens('eval', `const t = await browser.open({ name: "p", url: "file://${drafts}/A.html" })`)!.reason, /try_board/);
		assert.ok(opens('eval', 'for (const v of ["A","B"]) await tab.goto(`file:///tmp/picker/${v}.html`)'));
		assert.ok(opens('bash', 'cd /tmp && open /tmp/picker/A.html'));
		for (const [tool, text] of [
			['eval', 'await browser.open({ url: "http://localhost:5173/" })'],
			['eval', 'await browser.open({ url: "https://example.com/a.html" })'],
			['eval', `await browser.open({ url: "file://${project}/index.html" })`],
			['eval', `await read("file://${drafts}/A.html")`],
			['bash', 'cat /tmp/picker/A.html | head']
		] as const) assert.equal(opens(tool, text), undefined, text);
	});
});
