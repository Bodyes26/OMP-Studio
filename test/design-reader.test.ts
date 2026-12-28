// Studio Design: lettore delle versioni con cache LRU e prefetch (SD-025).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDesignReader } from '../src/lib/design/archive.ts';
import type { ProjectBackend } from '../src/lib/backend/projectScope.ts';

type Invoke = ProjectBackend['invoke'];
type Files = Record<string, string>;

const manifest = (rev: string) => JSON.stringify({
	format: 'openpaper-design',
	formatVersion: 1,
	id: 'chat',
	name: `Design ${rev}`,
	createdAt: '2026-01-01T00:00:00.000Z',
	pages: []
});

const filesFor = (rev: string): Files => ({ 'openpaper.json': manifest(rev) });

interface Gate<T> {
	promise: Promise<T>;
	resolve(value: T): void;
	reject(error: unknown): void;
}

function deferred<T>(): Gate<T> {
	return Promise.withResolvers<T>();
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function readerInvoke(handler: (rev: string) => Promise<Files>) {
	const calls: string[] = [];
	const invoke = (async (command: string, args?: Record<string, unknown>) => {
		if (command !== 'design_files') throw new Error(`Comando inatteso: ${command}`);
		const rev = String(args?.rev);
		calls.push(rev);
		return handler(rev);
	}) as unknown as Invoke;
	return { invoke, calls };
}

describe('lettore delle versioni', () => {
	it('una versione gia letta non richiama l\'archivio', async () => {
		const { invoke, calls } = readerInvoke(async (rev) => filesFor(rev));
		const reader = createDesignReader(invoke, '/progetto');
		const first = await reader.at('chat', 'aaaa1111');
		const second = await reader.at('chat', 'aaaa1111');
		assert.deepEqual(calls, ['aaaa1111']);
		assert.equal(first.hash, 'aaaa1111');
		assert.equal(first.doc.name, 'Design aaaa1111');
		assert.equal(second, first);
		assert.equal(reader.peek('chat', 'aaaa1111'), first);
		assert.deepEqual(calls, ['aaaa1111']);
	});

	it('due letture in corso della stessa versione condividono una promessa', async () => {
		const gate = deferred<Files>();
		const { invoke, calls } = readerInvoke(() => gate.promise);
		const reader = createDesignReader(invoke, '/progetto');
		const one = reader.at('chat', 'bbbb2222');
		const two = reader.at('chat', 'bbbb2222');
		assert.equal(one, two);
		assert.equal(calls.length, 1);
		gate.resolve(filesFor('bbbb2222'));
		const [viewOne, viewTwo] = await Promise.all([one, two]);
		assert.equal(viewOne, viewTwo);
		assert.equal(reader.peek('chat', 'bbbb2222'), viewOne);
	});

	it('la cache tiene al massimo sei versioni e scarta la meno usata di recente', async () => {
		const { invoke, calls } = readerInvoke(async (rev) => filesFor(rev));
		const reader = createDesignReader(invoke, '/progetto');
		for (const rev of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']) await reader.at('chat', rev);
		// `peek` su r1 la rende la piu' recente: la prossima entrata scarta r2.
		assert.notEqual(reader.peek('chat', 'r1'), null);
		await reader.at('chat', 'r7');
		assert.equal(calls.length, 7);
		assert.equal(reader.peek('chat', 'r2'), null);
		assert.notEqual(reader.peek('chat', 'r1'), null);
		assert.notEqual(reader.peek('chat', 'r7'), null);
	});

	it('una lettura fallita non resta in cache e si puo riprovare', async () => {
		let attempt = 0;
		const { invoke, calls } = readerInvoke(async (rev) => {
			attempt += 1;
			if (attempt === 1) throw new Error('archivio guasto');
			return filesFor(rev);
		});
		const reader = createDesignReader(invoke, '/progetto');
		await assert.rejects(reader.at('chat', 'cccc3333'), /archivio guasto/);
		assert.equal(reader.peek('chat', 'cccc3333'), null);
		const view = await reader.at('chat', 'cccc3333');
		assert.equal(view.hash, 'cccc3333');
		assert.equal(calls.length, 2);
		assert.equal(reader.peek('chat', 'cccc3333'), view);
	});

	it('clear durante una lettura in corso impedisce alla vecchia risposta di riempire la cache', async () => {
		const gate = deferred<Files>();
		let call = 0;
		const { invoke, calls } = readerInvoke(() => {
			call += 1;
			return call === 1 ? gate.promise : Promise.resolve(filesFor('dddd4444'));
		});
		const reader = createDesignReader(invoke, '/progetto');
		const old = reader.at('chat', 'dddd4444');
		assert.equal(calls.length, 1);
		reader.clear();
		gate.resolve(filesFor('dddd4444'));
		const oldView = await old;
		assert.equal(oldView.hash, 'dddd4444');
		assert.equal(reader.peek('chat', 'dddd4444'), null);
		const fresh = await reader.at('chat', 'dddd4444');
		assert.equal(calls.length, 2);
		assert.equal(fresh.hash, 'dddd4444');
		assert.equal(reader.peek('chat', 'dddd4444'), fresh);
	});

	it('prefetch legge una versione alla volta, assorbe gli errori e non ritarda il primo piano', async () => {
		const gates = new Map<string, Gate<Files>>();
		const { invoke, calls } = readerInvoke((rev) => {
			const gate = deferred<Files>();
			gates.set(rev, gate);
			return gate.promise;
		});
		const reader = createDesignReader(invoke, '/progetto');
		reader.prefetch('chat', ['pa', 'pb']);
		await tick();
		assert.deepEqual(calls, ['pa']);

		const foreground = reader.at('chat', 'pf');
		await tick();
		assert.deepEqual(calls, ['pa', 'pf']);
		gates.get('pf')!.resolve(filesFor('pf'));
		assert.equal((await foreground).hash, 'pf');

		gates.get('pa')!.reject(new Error('lettura in secondo piano fallita'));
		await tick();
		assert.deepEqual(calls, ['pa', 'pf', 'pb']);
		gates.get('pb')!.resolve(filesFor('pb'));
		await tick();
		assert.equal(reader.peek('chat', 'pa'), null);
		assert.equal(reader.peek('chat', 'pb')?.hash, 'pb');
		assert.equal(reader.peek('chat', 'pf')?.hash, 'pf');
	});
});
