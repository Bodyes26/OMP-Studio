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

it('annulla il job gia\' partito e avvia il successivo solo alla sua uscita', async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
	const mode = localIntelligence.mode;
	const log: string[] = [];
	const running = Promise.withResolvers<never>();
	let firstJob = '';
	const started = Promise.withResolvers<void>();
	const cancelled = Promise.withResolvers<void>();
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: { __TAURI_INTERNALS__: { async invoke(command: string, args: { jobId: string }) {
			if (command === 'cancel_prompt_helper') {
				log.push(args.jobId === firstJob ? 'cancel' : 'cancel-altro');
				cancelled.resolve();
				return true;
			}
			log.push('run');
			if (firstJob) return { output: 'C' };
			firstJob = args.jobId;
			started.resolve();
			return running.promise;
		} } }
	});
	try {
		localIntelligence.mode = 'auto';
		const header = ['Voce', 'Prima', 'Dopo'];
		const controller = new AbortController();
		const first = inferTable(header, [['Avvio', 'Lento', 'Rapido'], ['Ricerca', 'Menu', 'Tasto']], 'local', controller.signal);
		const second = inferTable(header, [['Uscita', 'Menu', 'Tasto'], ['Copia', 'Menu', 'Tasto']], 'local', new AbortController().signal);
		await started.promise;
		controller.abort();
		await cancelled.promise;
		await setImmediate();
		assert.deepEqual(log, ['run', 'cancel']);
		running.reject(new Error('cancelled'));
		assert.deepEqual(await Promise.all([first, second]), ['grid', 'comparison']);
		assert.deepEqual(log, ['run', 'cancel', 'run']);
	} finally {
		localIntelligence.mode = mode;
		if (original) Object.defineProperty(globalThis, 'window', original);
		else Reflect.deleteProperty(globalThis, 'window');
	}
});
