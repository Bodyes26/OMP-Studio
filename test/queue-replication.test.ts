/**
 * R-MI-12 / F19: la coda di un progetto condiviso si replica fra macchine.
 * Vince l'ultima modifica per task, e i task di entrambe le parti restano.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	mergeQueues,
	mergeRemoved,
	parseReplicatedQueue,
	pruneRemoved,
	REMOVED_RETENTION_MS,
	resequence,
	type ReplicableTask
} from '../src/lib/stores/queueReplication.ts';
import { LogicalClock, MAX_OBSERVED_SKEW_MS } from '../src/lib/stores/logicalClock.ts';
import {
	STUDIO_TASK_FIELD_SPEC,
	initializeTaskFields,
	stampTaskFields,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';
import { promptHash } from '../src/lib/stores/taskTitle.ts';

type TestTask = ReplicableTask & Record<string, unknown>;

const task = (id: string, over: Partial<TestTask> = {}): TestTask => ({
	id,
	updatedAt: 100,
	position: 0,
	...over
});

describe('Replica della coda (F19)', () => {
	it('adotta i task creati sull altra macchina', () => {
		const out = mergeQueues([task('a')], [task('b', { position: 1 })]);
		assert.deepEqual(out.tasks.map((t) => t.id), ['a', 'b']);
		assert.deepEqual(out.adopted, ['b']);
		assert.equal(out.changed, true);
	});

	it('a parita di id vince la modifica piu recente', () => {
		const out = mergeQueues([task('a', { updatedAt: 100, position: 0 })], [task('a', { updatedAt: 200, position: 5 })]);
		assert.equal(out.tasks[0].position, 5, 'la versione remota e piu recente');
	});

	it('una copia remota vecchia non sovrascrive quella locale', () => {
		const out = mergeQueues([task('a', { updatedAt: 300, position: 9 })], [task('a', { updatedAt: 100 })]);
		assert.equal(out.tasks[0].position, 9);
		assert.equal(out.changed, false, 'nulla da riscrivere');
	});

	it('a parita di orologio le due copie convergono, senza ping-pong', () => {
		const left = mergeQueues([task('b', { position: 1 })], [task('b', { position: 2 })]);
		const right = mergeQueues([task('b', { position: 2 })], [task('b', { position: 1 })]);
		assert.equal(left.tasks[0].position, right.tasks[0].position, 'stesso spareggio sui due lati');
		// La copia che ha gia' il valore scelto non riscrive nulla; l'altra si
		// allinea una volta sola e al giro dopo e' identica.
		const chosen = left.tasks[0].position;
		assert.equal(left.changed, chosen !== 1);
		assert.equal(right.changed, false);
	});

	it('un task avviato altrove non torna in coda con lo stato vecchio', () => {
		const local = task('a', { updatedAt: 200, status: 'running' });
		const remote = task('a', { updatedAt: 100, status: 'queued' });
		assert.equal(mergeQueues([local], [remote]).tasks[0].status, 'running');
	});

	it('un task cancellato su una macchina non risorge dalla copia dell altra (C1)', () => {
		// Il Mac ha cancellato `a` a 200; il PC ha ancora la versione di 100.
		const onMac = mergeQueues([task('b', { position: 1 })], [task('a'), task('b', { position: 1 })], { a: 200 });
		assert.deepEqual(onMac.tasks.map((t) => t.id), ['b'], 'il Mac non la riadotta');
		assert.deepEqual(onMac.adopted, []);
		const onPc = mergeQueues([task('a'), task('b', { position: 1 })], [task('b', { position: 1 })], { a: 200 });
		assert.deepEqual(onPc.tasks.map((t) => t.id), ['b'], 'il PC la toglie');
		assert.equal(onPc.changed, true, 'e riscrive la propria coda');
	});

	it('un task avviato altrove non torna in coda per essere avviato di nuovo', () => {
		// L'avvio toglie il task dalla coda del detentore: l'altra copia ha
		// ancora la versione «queued» con lo stesso istante.
		const out = mergeQueues([task('a', { status: 'queued' })], [], { a: 101 });
		assert.equal(out.tasks.length, 0);
	});

	it('una modifica successiva alla cancellazione tiene il task', () => {
		const out = mergeQueues([], [task('a', { updatedAt: 300 })], { a: 200 });
		assert.deepEqual(out.tasks.map((t) => t.id), ['a']);
	});

	it('le rimozioni si uniscono tenendo l istante piu recente e scadono', () => {
		assert.deepEqual(mergeRemoved({ a: 100, b: 300 }, { a: 200, b: 100, c: 50 }), { a: 200, b: 300, c: 50 });
		const now = 10 * REMOVED_RETENTION_MS;
		assert.deepEqual(pruneRemoved({ old: now - REMOVED_RETENTION_MS - 1, fresh: now - 1 }, now), { fresh: now - 1 });
	});

	it('legge sia il formato nuovo sia l array di una copia non aggiornata', () => {
		assert.deepEqual(parseReplicatedQueue(JSON.stringify([task('a')])), { tasks: [task('a')], removed: {} });
		const parsed = parseReplicatedQueue(JSON.stringify({ tasks: [task('a')], removed: { b: 5, bad: 'x' } }));
		assert.deepEqual(parsed.removed, { b: 5 });
	});

	it('rinumera le posizioni per evitare collisioni fra macchine', () => {
		const merged = resequence([task('a', { position: 0 }), task('b', { position: 0 })]);
		assert.deepEqual(merged.map((t) => t.position), [0, 1]);
	});

	it('una coda locale in ordine diverso ma con gli stessi oggetti non e riscritta', () => {
		const a = task('a', { position: 1 });
		const b = task('b', { position: 0 });
		assert.equal(mergeQueues([a, b], [b, a]).changed, false);
	});

	it('una coda identica non viene riscritta', () => {
		const local = [task('a'), task('b', { position: 1 })];
		const out = mergeQueues(local, local);
		assert.equal(out.changed, false);
	});

	it('a parita di istante due scritture convergono sulla stessa copia', () => {
		const local = { ...task('a', { updatedAt: 100 }), machineId: 'local' };
		const remote = { ...task('a', { updatedAt: 100 }), machineId: 'mac' };
		const left = mergeQueues([local], [remote]).tasks[0];
		const right = mergeQueues([remote], [local]).tasks[0];
		assert.deepEqual(left, right, 'stesso esito sui due lati: nessun ping-pong');
	});
});

describe('Orologio fra macchine (C2, C3)', () => {
	it('un azione fatta dopo aver visto l altra macchina la supera anche con l orologio indietro', () => {
		let wall = 1_000;
		const pc = new LogicalClock(() => wall);
		// Il Mac e avanti di 5 minuti: la sua modifica porta 301_000.
		pc.observe(301_000);
		assert.ok(pc.now() > 301_000, 'la modifica del PC vince');
		wall = 2_000;
		const first = pc.now();
		assert.ok(pc.now() > first, 'gli istanti emessi crescono sempre');
	});

	it('ignora istanti assurdamente nel futuro', () => {
		const clock = new LogicalClock(() => 1_000);
		clock.observe(1_000 + MAX_OBSERVED_SKEW_MS + 1);
		assert.equal(clock.now(), 1_000);
	});
});

/** Un task con i metadati del formato, come li scrive lo store di Studio. */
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

describe('S11-Q3: conflitti per campo', () => {
	it('offline, prompt su una copia e programmazione sull altra: sopravvivono entrambe', () => {
		// A tocca solo il testo a 200; B solo la programmazione a 300.
		const a = studioTask('a');
		a.prompt = 'testo del PC';
		stampTaskFields(a, ['content'], 200);
		const b = studioTask('a');
		b.prompt = 'vecchio';
		b.schedule = { kind: 'at', origin: 'user', setAt: 300, notBefore: 999_000 };
		stampTaskFields(b, ['schedule'], 300);

		const onA = mergeQueues([a], [b], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		const onB = mergeQueues([b], [a], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(onA.prompt, 'testo del PC', 'il testo del PC resta');
		assert.equal(onA.schedule?.notBefore, 999_000, 'la programmazione del Mac resta');
		assert.deepEqual(onA, onB, 'le due copie convergono sullo stesso task');
		assert.equal(onA.updatedAt, 300, 'updatedAt resta la sintesi piu alta');
	});

	it('due scritture sullo stesso campo a parita di istante convergono', () => {
		const a = studioTask('a');
		a.prompt = 'AAA';
		stampTaskFields(a, ['content'], 500);
		const b = studioTask('a');
		b.prompt = 'BBB';
		stampTaskFields(b, ['content'], 500);
		const onA = mergeQueues([a], [b], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		const onB = mergeQueues([b], [a], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(onA.prompt, onB.prompt);
	});

	it('testo e immagini sono una sola scelta: non si spaiato', () => {
		const a = studioTask('a');
		a.prompt = 'nuovo';
		a.images = [{ type: 'image', data: 'x', mimeType: 'image/png' }] as StudioTask['images'];
		stampTaskFields(a, ['content'], 400);
		const b = studioTask('a');
		b.prompt = 'vecchio';
		b.images = [];
		stampTaskFields(b, ['content'], 100);
		const merged = mergeQueues([b], [a], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(merged.prompt, 'nuovo');
		assert.equal(merged.images?.length, 1);
	});

	it('una modifica di contenuto non fa risorgere un task rimosso', () => {
		// Rimosso (avviato) a 100; l altra copia ha ancora il testo vecchio e lo
		// modifica a 300: la rimozione resta.
		const remote = studioTask('a');
		remote.prompt = 'modificato dopo';
		stampTaskFields(remote, ['content'], 300);
		const outcome = mergeQueues([], [remote], { a: 100 }, STUDIO_TASK_FIELD_SPEC);
		assert.deepEqual(outcome.tasks, []);
	});

	it('solo una transizione di vita esplicita annulla la rimozione', () => {
		const restored = studioTask('a');
		stampTaskFields(restored, ['state'], 300);
		const outcome = mergeQueues([], [restored], { a: 100 }, STUDIO_TASK_FIELD_SPEC);
		assert.deepEqual(outcome.tasks.map((task) => task.id), ['a']);
	});

	it('la macchina assegnata si fonde per campo, non col record', () => {
		const a = studioTask('a');
		a.machineId = 'mac-uuid';
		stampTaskFields(a, ['machine'], 200);
		const b = studioTask('a');
		b.prompt = 'testo del PC';
		stampTaskFields(b, ['content'], 300);
		const merged = mergeQueues([b], [a], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(merged.prompt, 'testo del PC');
		assert.equal(merged.machineId, 'mac-uuid');
	});

	it('una ripresa fatta da una 1.10.0 non resta rimossa sulle copie 1.11', () => {
		// La 1.10.0 riprende un task rimosso alzando solo `updatedAt`: senza
		// considerarlo transizione di vita, la rimozione a 200 lo cancellerebbe
		// qui mentre sull'altra macchina e' tornato in coda (R-MI-12).
		const restored = studioTask('a', {}, 100);
		restored.updatedAt = 300;
		const outcome = mergeQueues([], [restored], { a: 200 }, STUDIO_TASK_FIELD_SPEC);
		assert.deepEqual(outcome.tasks.map((task) => task.id), ['a']);
	});

	it('senza la specifica del formato vale lo stesso ripiego per lo scrittore vecchio', () => {
		const restored = task('a', {
			createdAt: 50,
			updatedAt: 300,
			fieldVersions: { meta: 100 }
		});
		const outcome = mergeQueues([], [restored], { a: 200 });
		assert.deepEqual(outcome.tasks.map((entry) => entry.id), ['a']);
	});

	it('uno scrittore senza metadati vale per il record intero', () => {
		// Tool/CLI vecchi alzano solo updatedAt: la loro scrittura non resta
		// dietro un istante di campo piu vecchio.
		const legacy = studioTask('a');
		legacy.prompt = 'scritto dal tool';
		legacy.updatedAt = 900;
		delete legacy.fieldVersions;
		const local = studioTask('a');
		local.schedule = { kind: 'at', origin: 'user', setAt: 200, notBefore: 5_000 };
		stampTaskFields(local, ['schedule'], 800);
		const merged = mergeQueues([local], [legacy], {}, STUDIO_TASK_FIELD_SPEC).tasks[0]!;
		assert.equal(merged.prompt, 'scritto dal tool', 'lo scrittore senza metadati vince sul record');
	});
});

describe('Titoli dei task fra due copie (R-MI-12)', () => {
	const titled = (title: string | undefined, over: Partial<StudioTask> = {}): StudioTask => {
		const base = studioTask('a', over);
		return title === undefined ? base : { ...base, title, titleHash: promptHash(base.prompt) };
	};
	const merge = (local: StudioTask, remote: StudioTask) =>
		mergeQueues([local], [remote], {}, STUDIO_TASK_FIELD_SPEC);

	/** Scambi alternati fino alla quiete; fallisce se una copia continua a riscrivere. */
	function exchange(mac: StudioTask, pc: StudioTask) {
		let writes = 0;
		for (let round = 0; round < 6; round++) {
			const onPc = merge(pc, structuredClone(mac));
			pc = onPc.tasks[0]!;
			const onMac = merge(mac, structuredClone(pc));
			mac = onMac.tasks[0]!;
			const changed = Number(onPc.changed) + Number(onMac.changed);
			writes += changed;
			if (round > 0) assert.equal(changed, 0, `giro ${round}: nessuna altra scrittura`);
		}
		assert.equal(mac.title, pc.title);
		assert.equal(mac.titleHash, pc.titleHash);
		assert.equal(mac.prompt, pc.prompt);
		return { mac, pc, writes };
	}

	it('il titolo generato su una copia resta e arriva all altra, da qualunque lato parta', () => {
		assert.equal(exchange(titled('Titolo'), titled(undefined)).pc.title, 'Titolo');
		assert.equal(exchange(titled(undefined), titled('Titolo')).mac.title, 'Titolo');
	});

	it('due titoli generati insieme convergono sullo stesso', () => {
		const one = exchange(titled('Alfa'), titled('Beta')).mac.title;
		const other = exchange(titled('Beta'), titled('Alfa')).mac.title;
		assert.equal(one, other);
	});

	it('un titolo generato non cancella il testo cambiato sull altra copia', () => {
		const edited = titled(undefined, { prompt: 'testo nuovo' });
		stampTaskFields(edited, ['content'], 300);
		for (const result of [exchange(titled('Titolo vecchio'), edited), exchange(edited, titled('Titolo vecchio'))]) {
			assert.equal(result.mac.prompt, 'testo nuovo');
			assert.equal(result.mac.title, undefined, 'il titolo del testo vecchio non lo segue');
		}
	});

	it('a parita di istante con testi diversi il titolo resta legato al suo testo', () => {
		const { mac } = exchange(titled('Titolo di AAA', { prompt: 'AAA' }), titled(undefined, { prompt: 'BBB' }));
		assert.equal(mac.prompt, 'BBB');
		assert.equal(mac.title, undefined);
	});

	it('immagini cambiate altrove senza titolo non fanno sparire quello valido', () => {
		const withImage = titled(undefined);
		withImage.images = [{ type: 'image', data: 'x', mimeType: 'image/png' }] as StudioTask['images'];
		stampTaskFields(withImage, ['content'], 300);
		const { mac } = exchange(titled('Titolo'), withImage);
		assert.equal(mac.images?.length, 1);
		assert.equal(mac.title, 'Titolo');
	});

	it('un titolo scaduto vale come mancante', () => {
		const stale: StudioTask = { ...studioTask('a'), title: 'Zeta', titleHash: 'altro-testo' };
		assert.equal(exchange(stale, titled('Alfa')).mac.title, 'Alfa');
	});

	it('un titolo scritto a mano vince su quello generato', () => {
		for (const titleHash of ['manual', undefined]) {
			const manual: StudioTask = { ...studioTask('a'), title: 'A mano', ...(titleHash ? { titleHash } : {}) };
			assert.equal(exchange(manual, titled('Zeta generato')).pc.title, 'A mano');
			assert.equal(exchange(titled('Zeta generato'), manual).mac.title, 'A mano');
		}
	});
});
