/**
 * R-MI-15: la coda di un progetto che vive su un'altra macchina. Lo specchio
 * segue l'host, tiene le modifiche fatte qui finché l'host non le conferma e
 * non fa partire da solo un task consegnato in ritardo (F12).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	DELIVERY_RETRY_BASE_MS,
	DELIVERY_RETRY_MAX_MS,
	countQueuedAcrossCopies,
	deliveryRetryDelay,
	ensureTaskOnCopy,
	holdOverdueSchedules,
	mergeCopyQueues,
	mergeHostQueue,
	queueIsOrphaned,
	samePathLoose,
	type SchedulableTask
} from '../src/lib/stores/remoteQueue.ts';
import {
	STUDIO_TASK_FIELD_SPEC,
	initializeTaskFields,
	stampTaskFields,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';

const task = (id: string, over: Partial<SchedulableTask> & Record<string, unknown> = {}): SchedulableTask & Record<string, unknown> => ({
	id,
	updatedAt: 100,
	position: 0,
	...over
});

describe('Coda di un progetto remoto (R-MI-15)', () => {
	it('i task scritti qui a macchina spenta restano finché l host non li riceve', () => {
		const written = [task('a', { position: 0, updatedAt: 500 }), task('b', { position: 1, updatedAt: 600 })];
		const out = mergeHostQueue(written, [], new Set(['a', 'b']), {});
		assert.deepEqual(out.tasks.map((t) => t.id), ['a', 'b'], 'nell ordine in cui sono stati scritti');
		assert.deepEqual([...out.edits].sort(), ['a', 'b'], 'ancora in attesa');
	});

	it('quando l host pubblica la versione ricevuta il task non è più in attesa, senza duplicati', () => {
		const mine = task('a', { updatedAt: 500, prompt: 'modificato' });
		const out = mergeHostQueue([mine], [task('a', { updatedAt: 500, prompt: 'modificato' })], new Set(['a']), {});
		assert.equal(out.tasks.length, 1);
		assert.equal(out.edits.size, 0);
	});

	it('una modifica fatta qui non viene coperta da una versione più vecchia dell host', () => {
		const mine = task('a', { updatedAt: 500, prompt: 'nuovo' });
		const out = mergeHostQueue([mine], [task('a', { updatedAt: 100, prompt: 'vecchio' })], new Set(['a']), {});
		assert.equal(out.tasks[0].prompt, 'nuovo');
		assert.ok(out.edits.has('a'));
	});

	it('un task tolto sull host sparisce anche qui se qui non è stato toccato', () => {
		const out = mergeHostQueue([task('a'), task('b', { position: 1 })], [task('b', { position: 1 })], new Set(), {});
		assert.deepEqual(out.tasks.map((t) => t.id), ['b']);
	});

	it('un task cancellato qui resta fuori finché l host non lo toglie', () => {
		const out = mergeHostQueue([], [task('a', { updatedAt: 100 })], new Set(), { a: 200 });
		assert.equal(out.tasks.length, 0);
	});

	it('un orario già passato alla consegna non fa partire il task da solo (F12)', () => {
		const now = 10_000;
		const overdue = task('a', { schedule: { kind: 'at', notBefore: now - 1 } });
		const future = task('b', { schedule: { kind: 'at', notBefore: now + 1 } });
		const untouched = task('c', { schedule: { kind: 'at', notBefore: now - 1 } });
		const held = holdOverdueSchedules([overdue, future, untouched], new Set(['a', 'b']), now);
		assert.equal(held[0].schedule?.missed, true);
		assert.equal(held[1].schedule?.missed, undefined);
		assert.equal(held[2].schedule?.missed, undefined, 'solo i task scritti qui');
	});

	it('vale anche per un reset gia passato, ma non dopo «Avvia ora» (F12)', () => {
		const now = 10_000;
		const missed = task('a', { schedule: { kind: 'reset', notBefore: now - 1, setAt: now - 500 } });
		const restarted = task('b', { schedule: { kind: 'at', notBefore: now - 100, setAt: now - 1 } });
		const held = holdOverdueSchedules([missed, restarted], new Set(['a', 'b']), now);
		assert.equal(held[0].schedule?.missed, true);
		assert.equal(held[1].schedule?.missed, undefined);
	});

	it('una consegna fallita si ritenta con attese crescenti (D7)', () => {
		// Prima era «in attesa di conferma» per sempre: la modifica resta finche'
		// l'host non la vede, ma i tentativi ripartono da soli.
		assert.equal(deliveryRetryDelay(0), DELIVERY_RETRY_BASE_MS);
		assert.equal(deliveryRetryDelay(1), DELIVERY_RETRY_BASE_MS * 2);
		assert.equal(deliveryRetryDelay(2), DELIVERY_RETRY_BASE_MS * 4);
		assert.equal(deliveryRetryDelay(3), DELIVERY_RETRY_BASE_MS * 8);
		assert.equal(deliveryRetryDelay(40), DELIVERY_RETRY_MAX_MS, 'il tetto vale anche dopo molti tentativi');
		assert.ok(deliveryRetryDelay(2) > deliveryRetryDelay(1), 'l attesa cresce');
	});

	it('un progetto che l host non pubblica piu non fa ritentare la coda (S3-06)', () => {
		// Il task resta in attesa (R-MI-15): si fermano solo i tentativi e la
		// coda dice «progetto chiuso», invece di farsi rifiutare le radici a ogni giro.
		const host = { projectIds: new Set(['p-aperto']), reduced: false };
		assert.equal(queueIsOrphaned(host, 'p-chiuso'), true);
		assert.equal(queueIsOrphaned(host, 'p-aperto'), false);
		// Versione incompatibile: l'host manda solo l'elenco e non si sa nulla.
		assert.equal(queueIsOrphaned({ projectIds: new Set(), reduced: true }, 'p-chiuso'), false);
		// Senza id sull'host non si puo' provare che il progetto sia chiuso.
		assert.equal(queueIsOrphaned(host, null), false);
		// Macchina mai vista: nessuna prova.
		assert.equal(queueIsOrphaned(null, 'p-chiuso'), false);
	});

	it('riconosce lo stesso percorso scritto da Windows o dal Mac', () => {
		assert.equal(samePathLoose('C:\\Users\\Maurizio\\Sito\\', 'c:/users/maurizio/sito'), true);
		assert.equal(samePathLoose('/Users/maurizio/sito', '/Users/maurizio/altro'), false);
	});
});

describe('S11-Q3: lo specchio fonde per campo', () => {
	function studioTask(id: string, over: Partial<StudioTask> = {}, at = 100): StudioTask {
		const base: StudioTask = {
			id,
			projectPath: 'c:/progetto',
			prompt: 'vecchio',
			images: [],
			position: 0,
			createdAt: at,
			updatedAt: at,
			status: 'queued'
		};
		initializeTaskFields(base, at);
		return { ...base, ...over };
	}

	it('programmazione cambiata qui e testo cambiato sull host sopravvivono', () => {
		const mine = studioTask('a');
		mine.schedule = { kind: 'at', origin: 'user', setAt: 200, notBefore: 9_000 };
		stampTaskFields(mine, ['schedule'], 200);
		const host = studioTask('a');
		host.prompt = 'testo dell host';
		stampTaskFields(host, ['content'], 300);
		const out = mergeHostQueue([mine], [host], new Set(['a']), {}, STUDIO_TASK_FIELD_SPEC);
		assert.equal(out.tasks[0]!.prompt, 'testo dell host');
		assert.equal(out.tasks[0]!.schedule?.notBefore, 9_000);
		assert.ok(out.edits.has('a'), 'la programmazione non e ancora confermata dall host');
	});

	it('l host che pubblica la programmazione ricevuta chiude l attesa', () => {
		const mine = studioTask('a');
		mine.schedule = { kind: 'at', origin: 'user', setAt: 200, notBefore: 9_000 };
		stampTaskFields(mine, ['schedule'], 200);
		const host = studioTask('a');
		host.schedule = { kind: 'at', origin: 'user', setAt: 200, notBefore: 9_000 };
		stampTaskFields(host, ['schedule'], 200);
		const out = mergeHostQueue([mine], [host], new Set(['a']), {}, STUDIO_TASK_FIELD_SPEC);
		assert.equal(out.edits.size, 0);
		assert.equal(out.tasks[0]!.schedule?.notBefore, 9_000);
	});
});

describe('S11-Q2: la coda mandata a un altra copia (R-MI-13)', () => {
	it('manda la coda della tessera di partenza, non lo specchio della destinazione', async () => {
		// Il task e' appena nato sulla coda locale; il percorso della copia
		// remota indica lo specchio dell'host, che non lo conosce ancora.
		const local: StudioTask[] = [
			{
				id: 't-appena-creato',
				projectPath: 'c:/progetti/app',
				prompt: 'nuovo',
				images: [],
				position: 0,
				createdAt: 10,
				updatedAt: 10,
				status: 'queued'
			}
		];
		const onHost: StudioTask[] = [];
		const written: string[] = [];
		const ok = await ensureTaskOnCopy(
			{
				read: async () => onHost,
				write: async (_machine, _path, payload) => {
					written.push(payload);
					// L'host fonde per task: dopo la scrittura il task c'e'.
					const parsed = JSON.parse(payload) as { tasks: StudioTask[] };
					onHost.splice(0, onHost.length, ...parsed.tasks);
				},
				tasksFor: (path) => (path === 'c:/progetti/app' ? local : []),
				removedFor: () => ({})
			},
			'pc-uuid',
			'c:/progetti-altra/app',
			'c:/progetti/app',
			't-appena-creato',
			'mac-uuid'
		);
		assert.equal(ok, true, 'il task arriva alla copia scelta');
		const payload = JSON.parse(written[0]!) as { tasks: StudioTask[]; writer: string };
		assert.deepEqual(payload.tasks.map((task) => task.id), ['t-appena-creato']);
		assert.equal(payload.writer, 'mac-uuid');
	});

	it('se la copia resta senza il task risponde false, senza avviare nulla', async () => {
		const ok = await ensureTaskOnCopy(
			{
				read: async () => [],
				write: async () => {
					throw new Error('macchina spenta');
				},
				tasksFor: () => [],
				removedFor: () => ({})
			},
			'pc-uuid',
			'c:/progetti-altra/app',
			'c:/progetti/app',
			't-mai-arrivato',
			'mac-uuid'
		);
		assert.equal(ok, false);
	});
});

describe('Coda unificata delle copie (R-MI-13, F7)', () => {
	it('fonde per id e dice quale copia possiede il task', () => {
		const merged = mergeCopyQueues([
			[task('a')],
			[task('a'), task('b')]
		]);
		assert.deepEqual(merged.map((entry) => `${entry.task.id}@${entry.copy}`), ['a@0', 'b@1']);
	});

	it('lo stesso lavoro replicato su due code non compare due volte', () => {
		const merged = mergeCopyQueues([[task('a'), task('b')], [task('b'), task('c')]]);
		assert.deepEqual(merged.map((entry) => entry.task.id), ['a', 'b', 'c']);
	});

	it('una copia senza coda non sposta le altre', () => {
		const merged = mergeCopyQueues([[], [task('a')]]);
		assert.deepEqual(merged.map((entry) => entry.copy), [1]);
	});

	it('il badge della tessera somma le code delle copie una volta per id', () => {
		const queued = (id: string, status = 'queued') => ({ id, status });
		assert.equal(
			countQueuedAcrossCopies([
				[queued('a'), queued('done', 'completed')],
				[queued('a'), queued('b')]
			]),
			2
		);
		assert.equal(countQueuedAcrossCopies([[], []]), 0);
	});
});
