import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import {
	collectPreparationContext, sourcesChanged, type PreparationSource
} from '../src/lib/agent/taskPreparationContext.ts';

const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
const input = {
	projectPath: '/work/repo', machineId: 'local', prompt: 'Correggi il filtro in resolveLane',
	files: true, history: true, level: 'B' as const, maxContextChars: 2000, signal: new AbortController().signal
};
const file: PreparationSource = {
	kind: 'file', path: 'src/lane.ts', label: 'src/lane.ts:12', excerpt: 'function resolveLane()', revision: 'v1'
};
const history: PreparationSource = { kind: 'history', label: 'chat-1', excerpt: 'user: resolveLane', revision: 'r1' };
let respond: (args: Record<string, unknown>) => PreparationSource[] | Promise<PreparationSource[]>;

beforeEach(() => {
	respond = () => { throw new Error('Lettura inattesa'); };
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: { __TAURI_INTERNALS__: { async invoke(command: string, args: Record<string, unknown>) {
			assert.equal(command, 'task_context_sources');
			assert.equal(args.projectPath, input.projectPath);
			return respond(args);
		} } }
	});
});

afterEach(() => {
	if (original) Object.defineProperty(globalThis, 'window', original);
	else Reflect.deleteProperty(globalThis, 'window');
});

test('Redattore: non invia il testo alla ricerca e non consulta lo storico', async () => {
	assert.deepEqual(await collectPreparationContext({ ...input, level: 'A', files: false }), []);
	respond = args => {
		assert.deepEqual(args.terms, []);
		assert.equal(args.historyEnabled, false);
		assert.equal(args.filesEnabled, true);
		return [{ ...file, label: 'AGENTS.md:1', path: 'AGENTS.md' }];
	};
	assert.equal((await collectPreparationContext({ ...input, level: 'A' }))[0].path, 'AGENTS.md');
});

test('Budget complessivo con escaping e caratteri non BMP; conserva anche decisioni e storico', async () => {
	respond = args => {
		assert.equal((args.terms as string[])[0], 'resolvelane');
		return [
			{ ...file, excerpt: '"\n𝄞'.repeat(1000) },
			{ ...file, kind: 'decision', path: 'docs/DECISIONS.md', label: 'docs/DECISIONS.md:7' },
			history
		];
	};
	const result = await collectPreparationContext({ ...input, maxContextChars: 800 });
	assert.deepEqual(result.map(s => s.kind), ['file', 'decision', 'history']);
	assert.ok(JSON.stringify(result).length <= 800);
	assert.doesNotMatch(result[0].excerpt, /[\uD800-\uDBFF]$/);
	assert.deepEqual(await collectPreparationContext({ ...input, maxContextChars: 10 }), []);
});

test('Nessuna lettura locale se la macchina di progetto è scollegata', async () => {
	let called = false;
	respond = () => { called = true; return [file]; };
	await assert.rejects(collectPreparationContext({ ...input, machineId: 'offline' }));
	assert.equal(await sourcesChanged(input.projectPath, 'offline', [file]), true);
	assert.equal(called, false);
});

test('Annullamento immediato durante IPC e prima della raccolta', async () => {
	const pending = Promise.withResolvers<PreparationSource[]>();
	const controller = new AbortController();
	let calls = 0;
	respond = () => { calls++; return pending.promise; };
	const request = collectPreparationContext({ ...input, signal: controller.signal });
	controller.abort();
	await assert.rejects(request, { name: 'AbortError' });
	await assert.rejects(collectPreparationContext({ ...input, signal: controller.signal }), { name: 'AbortError' });
	pending.resolve([file]);
	assert.equal(calls, 1);
});

test('Riapertura: verifica solo le fonti scelte, rileva modifiche e revoca dello storico', async () => {
	const changed = () => sourcesChanged(input.projectPath, input.machineId, [file, history]);
	respond = args => {
		assert.deepEqual(args.verify, { files: ['src/lane.ts'], sessions: ['chat-1'] });
		return [history, { ...file, label: 'src/lane.ts:1', excerpt: '' }];
	};
	assert.equal(await changed(), false);
	respond = () => [{ ...file, revision: 'v2' }, history];
	assert.equal(await changed(), true);
	respond = () => [file];
	assert.equal(await changed(), true);
});
