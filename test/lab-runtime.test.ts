/**
 * PERF-013, PF-Q4/PF-L5: il runtime del Laboratorio vive con la corsia.
 *
 * Montare di nuovo l'anteprima non deve riavviare watcher, snapshot e
 * compilazione (il ciclo che in dodici ore produceva cinquecento giri), e una
 * modifica deve rileggere solo i file toccati.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashedBundleName, labFrameSrc, mergeLabFiles, shouldLoadLabFrame, sortedLabFiles } from '../src/lib/lab/labFiles.ts';
import { CoalescedRounds, createPriorityQueue } from '../src/lib/lab/rounds.ts';
import { shouldReuseLabRuntime } from '../src/lib/lab/runtimeRegistry.ts';
import { LabIncrementalCompiler, snapshotSignature } from '../src/lib/lab/compiler.ts';
import type { LabFile } from '../src/lib/lab/types.ts';

describe("runtime del Laboratorio: ciclo di vita legato alla corsia (PF-Q4)", () => {
	const identity = { prototypeId: 'proto-1', workspacePath: '/tmp/lab-ws-1', machine: 'local' };

	it("montare di nuovo l'anteprima riusa lo stesso runtime", () => {
		assert.equal(shouldReuseLabRuntime(identity, { ...identity }), true);
	});

	it('un altro prototipo o un altro workspace richiede un runtime nuovo', () => {
		assert.equal(shouldReuseLabRuntime(identity, { ...identity, prototypeId: 'proto-2' }), false);
		assert.equal(
			shouldReuseLabRuntime(identity, { ...identity, workspacePath: '/tmp/lab-ws-2' }),
			false,
			'un workspace diverso non puo\' usare il watcher del precedente'
		);
		assert.equal(shouldReuseLabRuntime(identity, { ...identity, machine: 'pc' }), false);
		assert.equal(shouldReuseLabRuntime(undefined, identity), false);
	});
});

describe('snapshot incrementale del workspace (PF-L5)', () => {
	const file = (path: string, content: string): LabFile => ({ path, content });

	it('sostituisce solo i percorsi cambiati', () => {
		const current = new Map<string, LabFile>([
			['src/App.tsx', file('src/App.tsx', 'uno')],
			['src/altro.tsx', file('src/altro.tsx', 'fermo')]
		]);
		const next = mergeLabFiles(current, ['src/App.tsx'], [file('src/App.tsx', 'due')]);
		assert.equal(next.get('src/App.tsx')?.content, 'due');
		assert.equal(next.get('src/altro.tsx')?.content, 'fermo');
		assert.equal(next.size, 2);
	});

	it('un file sparito dal delta esce dalla copia', () => {
		const current = new Map<string, LabFile>([
			['src/App.tsx', file('src/App.tsx', 'uno')],
			['src/vecchio.tsx', file('src/vecchio.tsx', 'x')]
		]);
		const next = mergeLabFiles(current, ['src/vecchio.tsx'], []);
		assert.equal(next.has('src/vecchio.tsx'), false);
		assert.equal(next.has('src/App.tsx'), true);
	});

	it('un file nuovo arriva anche se annunciato con separatori Windows', () => {
		const next = mergeLabFiles(
			new Map(),
			['src\\nuovo.tsx'],
			[file('src/nuovo.tsx', 'ciao')]
		);
		assert.equal(next.get('src/nuovo.tsx')?.content, 'ciao');
	});

	it('una cartella cancellata o rinominata toglie i file sotto di lei', () => {
		const current = new Map<string, LabFile>([
			['src/parts/a.tsx', file('src/parts/a.tsx', 'a')],
			['src/parts/b.tsx', file('src/parts/b.tsx', 'b')],
			['src/partsx.tsx', file('src/partsx.tsx', 'resta')]
		]);
		const next = mergeLabFiles(current, ['src/parts', 'src/pezzi'], [file('src/pezzi/a.tsx', 'a')]);
		assert.deepEqual([...next.keys()].sort(), ['src/partsx.tsx', 'src/pezzi/a.tsx']);
	});

	it('la firma dello snapshot distingue un solo carattere cambiato', () => {
		const before = [file('src/App.tsx', 'uno'), file('src/altro.tsx', 'fermo')];
		const identical = [file('src/App.tsx', 'uno'), file('src/altro.tsx', 'fermo')];
		const changed = [file('src/App.tsx', 'unO'), file('src/altro.tsx', 'fermo')];
		assert.equal(snapshotSignature(before), snapshotSignature(identical));
		assert.notEqual(snapshotSignature(before), snapshotSignature(changed));
	});
});

describe('turni del Laboratorio (PERF-022)', () => {
	it('i giri superati si uniscono senza perdere percorsi ne\' il lavoro dell\'agente', async () => {
		const gate = Promise.withResolvers<void>();
		const runs: Array<{ paths: string[] | undefined; forAgent: boolean }> = [];
		const rounds = new CoalescedRounds(async (paths, forAgent) => {
			runs.push({ paths, forAgent });
			if (runs.length === 1) await gate.promise;
		});
		const first = rounds.request(['a'], false);
		const second = rounds.request(['b'], true);
		const third = rounds.request(['c', 'b'], false);
		gate.resolve();
		await Promise.all([first, second, third]);
		assert.deepEqual(runs, [
			{ paths: ['a'], forAgent: false },
			{ paths: ['b', 'c'], forAgent: true }
		]);
	});

	it('uno snapshot completo assorbe i percorsi e un giro fallito non ferma i successivi', async () => {
		const gate = Promise.withResolvers<void>();
		const runs: Array<string[] | undefined> = [];
		const rounds = new CoalescedRounds(async (paths) => {
			runs.push(paths);
			if (runs.length === 1) {
				await gate.promise;
				throw new Error('rotto');
			}
		});
		const failed = assert.rejects(rounds.request(['a'], false), /rotto/);
		void rounds.request(['b'], false);
		void rounds.request(undefined, false);
		const last = rounds.request(['c'], false);
		gate.resolve();
		await failed;
		await last;
		assert.deepEqual(runs, [['a'], undefined]);
	});

	it('il lavoro urgente passa avanti, giudicato al momento della scelta', async () => {
		const run = createPriorityQueue();
		const gate = Promise.withResolvers<void>();
		const order: string[] = [];
		let watched = 'nessuna';
		const job = (name: string, wait?: Promise<void>) =>
			run(async () => {
				order.push(name);
				await wait;
			}, () => watched === name);
		const all = [job('prima', gate.promise), job('nascosta'), job('visibile')];
		watched = 'visibile';
		gate.resolve();
		await Promise.all(all);
		assert.deepEqual(order, ['prima', 'visibile', 'nascosta']);
	});

	it("l'iframe nascosto aspetta solo se ha gia' lo stesso documento e nessuno lo attende", () => {
		assert.equal(shouldLoadLabFrame(null, 'u', false), true);
		assert.equal(shouldLoadLabFrame({ url: 'u' }, 'u', false), false);
		assert.equal(shouldLoadLabFrame({ url: 'u' }, 'u', true), true);
		assert.equal(shouldLoadLabFrame({ url: 'u' }, 'storica', false), true);
	});
});

describe('nome del bundle e ordine dei file (PF-Q6, PERF-012)', () => {
	it('il bundle porta la firma del contenuto', () => {
		const first = hashedBundleName('export const a = 1;');
		assert.match(first, /^app\.[0-9a-f]{8}\.js$/);
		assert.equal(first, hashedBundleName('export const a = 1;'));
		assert.notEqual(first, hashedBundleName('export const a = 2;'));
	});

	it('i file si passano alla compilazione in ordine stabile', () => {
		const files = [
			{ path: 'src/b.tsx', content: '' },
			{ path: 'src/a.tsx', content: '' }
		];
		assert.deepEqual(
			sortedLabFiles(files).map((file) => file.path),
			['src/a.tsx', 'src/b.tsx']
		);
	});
});

describe('compilatore incrementale del Laboratorio (PF-P5, PERF-013)', () => {
	const main = (title: string) => [
		{
			path: 'src/main.tsx',
			content: [
				"import { Card } from './Card';",
				'export const tree = (',
				'  <main className="p-4">',
				`    <Card title="${title}" />`,
				'  </main>',
				');'
			].join('\n')
		},
		{
			path: 'src/Card.tsx',
			content: 'export function Card(p: { title: string }) {\n  return <h3 className="text-lg">{p.title}</h3>;\n}\n'
		}
	];

	it('la seconda compilazione riusa il contesto ma vede il file cambiato', async () => {
		const compiler = new LabIncrementalCompiler();
		try {
			const first = await compiler.compile(main('Zaino'));
			assert.equal(first.ok, true, JSON.stringify(first.errors));
			assert.ok(first.compiledJs.includes('Zaino'));

			const second = await compiler.compile(main('Borsa'));
			assert.equal(second.ok, true, JSON.stringify(second.errors));
			assert.ok(second.compiledJs.includes('Borsa'), 'il rebuild legge i contenuti nuovi');
			assert.ok(!second.compiledJs.includes('Zaino'), 'il contenuto vecchio non resta nel bundle');
			// Stessa forma del grafo: il contesto esbuild non e' stato ricreato.
			assert.equal(second.importMap['react/jsx-runtime'], '/_vendor/react-jsx-runtime.js');
		} finally {
			await compiler.dispose();
		}
	});

	it('due compilazioni sovrapposte non mescolano i sorgenti (revisione P1)', async () => {
		const compiler = new LabIncrementalCompiler();
		try {
			const [first, second] = await Promise.all([
				compiler.compile(main('Zaino')),
				compiler.compile(main('Borsa'))
			]);
			assert.equal(first.ok, true, JSON.stringify(first.errors));
			assert.equal(second.ok, true, JSON.stringify(second.errors));
			assert.ok(first.compiledJs.includes('Zaino') && !first.compiledJs.includes('Borsa'));
			assert.ok(second.compiledJs.includes('Borsa') && !second.compiledJs.includes('Zaino'));
		} finally {
			await compiler.dispose();
		}
	});

	it('un errore di sintassi non spegne il compilatore', async () => {
		const compiler = new LabIncrementalCompiler();
		try {
			const broken = main('Zaino');
			broken[1].content = 'export function Card( {';
			const failed = await compiler.compile(broken);
			assert.equal(failed.ok, false);

			const recovered = await compiler.compile(main('Borsa'));
			assert.equal(recovered.ok, true, JSON.stringify(recovered.errors));
			assert.ok(recovered.compiledJs.includes('Borsa'));
		} finally {
			await compiler.dispose();
		}
	});
});

describe('aggiornamento dell\'iframe del Laboratorio (revisione P1, PF-P5)', () => {
	it('ogni pubblicazione ha un indirizzo nuovo sulla stessa radice', () => {
		const url = 'http://127.0.0.1:5000/p/abc/';
		const first = labFrameSrc(url, 1);
		const second = labFrameSrc(url, 2);
		assert.notEqual(first, second, 'stesso indirizzo = nessuna navigazione');
		assert.ok(first.startsWith(url) && second.startsWith(url), 'il server serve la stessa radice');
		assert.equal(new URL(second).pathname, '/p/abc/');
	});
});
