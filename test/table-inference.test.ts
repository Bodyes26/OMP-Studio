import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { inferTable } from '../src/lib/agent/intelligent-ui/tableInference.ts';
import { localIntelligence } from '../src/lib/stores/localIntelligence.svelte.ts';

it('una sola classificazione per tabella, senza Apple, richieste simultanee o celle sensibili', async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
	const mode = localIntelligence.mode;
	const calls: string[] = [];
	let active = 0;
	let peak = 0;
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: { __TAURI_INTERNALS__: { async invoke(command: string, args: { model: string; text: string }) {
			calls.push(`${command}:${args.model}`);
			peak = Math.max(peak, ++active);
			await setImmediate();
			active--;
			return { output: args.text.includes('invalida') ? 'not a view' : 'C' };
		} } }
	});
	try {
		const header = ['Funzionalità', 'Studio', 'Tern'];
		const run = (label: string) => inferTable(header, [[label, 'In chat', 'Nella barra'], ['Ricerca', 'Nel menu', 'Con un tasto']], 'local', new AbortController().signal);
		localIntelligence.mode = 'local';
		assert.equal(await run('Apertura'), 'grid');
		localIntelligence.mode = 'auto';
		assert.equal(await run('Password'), 'grid');
		assert.deepEqual(await Promise.all([run('Apertura'), run('Apertura'), run('invalida')]), ['comparison', 'comparison', 'grid']);
		assert.equal(await run('Apertura'), 'comparison');
		assert.deepEqual(calls, ['run_prompt_helper:@smol', 'run_prompt_helper:@smol']);
		assert.equal(peak, 1);
	} finally {
		localIntelligence.mode = mode;
		if (original) Object.defineProperty(globalThis, 'window', original);
		else Reflect.deleteProperty(globalThis, 'window');
	}
});
