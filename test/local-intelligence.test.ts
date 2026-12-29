import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { runPromptHelper } from '../src/lib/agent/promptHelper.ts';
import { localIntelligence } from '../src/lib/stores/localIntelligence.svelte.ts';
import { assistantSettings } from '../src/lib/stores/composerAssistant.svelte.ts';

const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
const calls: string[] = [];
let local: () => Promise<string | null>;
const args = { model: 'test/primary', fallback: '', text: 'Salva i dati.', machineId: 'local', level: 'B', kind: 'rewrite' } as const;

beforeEach(() => {
	calls.length = 0;
	local = async () => null;
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: { __TAURI_INTERNALS__: { async invoke(command: string) {
			calls.push(command);
			if (command === 'generate_local_text') return local();
			if (command === 'run_prompt_helper') return { output: 'Da omp', model: args.model };
			return true;
		} } }
	});
});

afterEach(() => {
	localIntelligence.mode = 'omp';
	if (original) Object.defineProperty(globalThis, 'window', original);
	else Reflect.deleteProperty(globalThis, 'window');
});

it('Solo locale non invia la bozza a omp se il modello non risponde o rifiuta il testo', async () => {
	localIntelligence.mode = 'local';
	for (const kind of ['rewrite', 'classify'] as const) {
		await assert.rejects(runPromptHelper({ ...args, kind, signal: new AbortController().signal }), /local generation/);
		local = async () => { throw new Error('offline'); };
	}
	assert.deepEqual(calls, ['generate_local_text', 'generate_local_text']);
});

it('Automatica ripiega solo sul modello configurato; Solo omp non interroga il dispositivo', async () => {
	localIntelligence.mode = 'auto';
	const signal = new AbortController().signal;
	assert.equal(await runPromptHelper({ ...args, signal }), 'Da omp');
	localIntelligence.mode = 'omp';
	assert.equal(await runPromptHelper({ ...args, signal }), 'Da omp');
	assert.deepEqual(calls, ['generate_local_text', 'run_prompt_helper', 'run_prompt_helper']);
});

it('Il dispositivo basta senza provider e non intercetta la preparazione dei task', async () => {
	localIntelligence.mode = 'local';
	local = async () => 'Salva i dati.';
	const signal = new AbortController().signal;
	assert.equal(assistantSettings.forProject('loc').rewrite, 'manual');
	assert.equal(await runPromptHelper({ ...args, signal, model: '' }), 'Salva i dati.');
	assert.equal(await runPromptHelper({ ...args, signal, kind: 'prepare' }), 'Da omp');
	assert.deepEqual(calls, ['generate_local_text', 'run_prompt_helper']);
});

it('Annullare il tentativo locale non avvia il ripiego su un computer remoto', async () => {
	localIntelligence.mode = 'auto';
	const controller = new AbortController();
	const pending = runPromptHelper({ ...args, machineId: 'other', signal: controller.signal });
	controller.abort();
	await assert.rejects(pending, { name: 'AbortError' });
	assert.deepEqual(calls, ['generate_local_text', 'cancel_prompt_helper']);
});
