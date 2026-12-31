// Studio Design: il segno «l'agente sta ancora lavorando» (SD-031).
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import studioDesign from '../extensions/studio-design.ts';
import studioAsk from '../extensions/studio-ask.ts';
import { openStore, studioProjectDir } from '../extensions/design/store.ts';

// Il parser dei moduli vive dentro omp: qui basta un modulo vuoto.
const FORM_MODULE = `export const parseHtmlForm = () => ({ sections: [], fields: [], cards: [], hidden: [] });
export const defaultFormData = () => ({});
export const fieldQuestions = () => new Map();`;
registerHooks({
	resolve: (specifier, context, next) =>
		specifier.startsWith('@oh-my-pi/pi-coding-agent/tools/html-form/')
			? { url: `data:text/javascript,${encodeURIComponent(FORM_MODULE)}`, shortCircuit: true }
			: next(specifier, context)
});

type Tool = { execute: (id: string, params: unknown, signal: undefined, update: undefined, ctx: unknown) => Promise<{ isError?: boolean; content: unknown }> };
type Handler = (event: unknown, ctx: unknown) => void;
const schema = (): Record<string, unknown> => ({ optional: schema, describe: schema });
const zod = { object: schema, string: schema, number: schema, boolean: schema, array: schema, enum: schema, record: schema, unknown: schema };
const tools = new Map<string, Tool>();
const handlers = new Map<string, Handler>();
studioDesign({
	zod,
	registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool),
	on: (event: string, handler: Handler) => handlers.set(event, handler)
} as never);
// Studio la imposta nei processi che apre: fuori da Studio `ask` non si registra.
process.env.OMP_STUDIO_ASK = '1';
studioAsk({ zod, registerTool: (def: { name: string }) => tools.set(def.name, def as unknown as Tool), on: () => {} } as never);

const saved = new Map<string, string | undefined>();
let home: string;
let project: string;

before(() => {
	home = mkdtempSync(join(tmpdir(), 'studio-design-w-home-'));
	for (const key of ['HOME', 'LOCALAPPDATA', 'OMP_DESIGN_CLAIM']) saved.set(key, process.env[key]);
	process.env.HOME = home;
	process.env.LOCALAPPDATA = home;
	delete process.env.OMP_DESIGN_CLAIM;
});
after(() => {
	for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
	project = mkdtempSync(join(tmpdir(), 'studio-design-w-'));
	execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project });
});
afterEach(() => {
	handlers.get('session_shutdown')!({}, undefined);
	rmSync(project, { recursive: true, force: true });
});

function chat(sessionId: string, kind?: 'sub') {
	const branch: unknown[] = [];
	const ctx = { agent: kind ? { kind } : undefined, sessionManager: { getCwd: () => project, getSessionId: () => sessionId, getBranch: () => branch } };
	const emit = (name: string, event: unknown = {}) => handlers.get(name)!(event, ctx);
	return {
		ask: (text: string) => void branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'user', attribution: 'user', content: text } }),
		publish: async (name: string, label: string) => {
			const params = { check: false, title: label, boards: [{ name: 'A', width: 400, height: 200, html: `<p>${label}</p>` }], ...(openStore(project).exists(name) ? { fileId: name } : { name }) };
			const result = await tools.get('publish_boards')!.execute('call', params, undefined, undefined, ctx);
			assert.ok(!result.isError, JSON.stringify(result.content));
		},
		submit: () => branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'toolResult', toolName: 'ask', details: { answers: [], delegated: true } } }),
		answer: () => emit('message_start', { message: { role: 'assistant' } }),
		end: (willContinue = false, stopReason = 'stop') => emit('agent_end', { willContinue, messages: [{ role: 'assistant', stopReason }] }),
		shutdown: () => emit('session_shutdown')
	};
}

const file = () => join(studioProjectDir(project), 'working.json');
/** Le voci che Studio considera vive, come le legge design.rs. */
const working = () =>
	(existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8')) as Array<{ designId: string; sessionId: string; turn: string; expires: number }>) : [])
		.filter((entry) => entry.expires > Date.now())
		.map((entry) => `${entry.designId} ${entry.turn}`)
		.sort();

describe('turno al lavoro', () => {
	it('compare al primo salvataggio, resta nelle continuazioni, sparisce a fine giro senza toccare la storia', async () => {
		const c = chat('s1');
		c.ask('uno');
		assert.deepEqual(working(), []);
		await c.publish('chat', 'uno');
		assert.deepEqual(working(), ['chat s1:m0']);
		const history = openStore(project).history('chat', 100).map((v) => v.hash);
		c.end(true);
		assert.deepEqual(working(), ['chat s1:m0']);
		c.end();
		assert.deepEqual(working(), []);
		assert.deepEqual(openStore(project).history('chat', 100).map((v) => v.hash), history);
		assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: project }).toString(), '');
	});

	it('annullamento e chiusura della sessione lo tolgono; la fine di un subagente no', async () => {
		const c = chat('s1');
		c.ask('uno');
		await c.publish('chat', 'uno');
		chat('figlio', 'sub').end();
		chat('figlio', 'sub').shutdown();
		assert.deepEqual(working(), ['chat s1:m0']);
		c.end(false, 'aborted');
		assert.deepEqual(working(), []);
		c.ask('due');
		await c.publish('chat', 'due');
		c.shutdown();
		assert.deepEqual(working(), []);
	});

	it('una domanda aperta lo toglie a giro in corso; torna solo col salvataggio successivo', async () => {
		const c = chat('s1');
		c.ask('uno');
		await c.publish('chat', 'uno');
		let whileOpen: string[] | undefined;
		const ui: Record<string, unknown> = { editor: async () => void (whileOpen = working()) };
		await tools.get('ask')!.execute('domanda', { html: '<form></form>' }, undefined, undefined, {
			hasUI: true, agent: { kind: 'main' }, cwd: project, ui,
			invokeTool: async ({ html }: { html: string }) => {
				await (ui.formDialog as (html: string) => Promise<unknown>)(html);
				return { content: [] };
			}
		});
		assert.deepEqual(whileOpen, []);
		c.submit();
		c.answer();
		assert.deepEqual(working(), []);
		await c.publish('chat', 'due');
		assert.deepEqual(working(), ['chat s1:m1']);
	});

	it('un messaggio nuovo sposta il segno sul turno nuovo', async () => {
		const c = chat('s1');
		c.ask('uno');
		await c.publish('chat', 'uno');
		c.ask('due');
		c.answer();
		assert.deepEqual(working(), ['chat s1:m1']);
		c.ask('tre');
		await c.publish('chat', 'tre');
		assert.deepEqual(working(), ['chat s1:m2']);
	});

	it('due chat sullo stesso design restano distinte e le voci scadute si scartano', async () => {
		const one = chat('s1');
		const two = chat('s2');
		one.ask('uno');
		await one.publish('chat', 'uno');
		writeFileSync(file(), JSON.stringify([...JSON.parse(readFileSync(file(), 'utf8')), { designId: 'chat', sessionId: 'caduta', turn: 'caduta:m0', expires: Date.now() - 1 }]));
		two.ask('due');
		await two.publish('chat', 'due');
		assert.deepEqual(working(), ['chat s1:m0', 'chat s2:m0']);
		assert.ok(!readFileSync(file(), 'utf8').includes('caduta'));
		one.end();
		assert.deepEqual(working(), ['chat s2:m0']);
	});
});
