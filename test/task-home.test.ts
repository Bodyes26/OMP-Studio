// Ripresa dei task in coda: adattiva per numero, gruppi dal contenuto reale,
// ranking di programmati/recenti e suggerimenti solo tra contenuti affini.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	TASK_HOME_VISIBLE_LIMIT,
	buildTaskHomeView,
	groupTaskHome,
	queuedTasks,
	rankTaskHome,
	selectedQueuedIds,
	suggestTaskHome as suggestFromView,
	type SuggestTaskHomeOptions
} from '../src/lib/agent/taskHome.ts';
import type { StudioTask } from '../src/lib/stores/taskSerialization.ts';

function task(id: string, prompt: string, overrides: Partial<StudioTask> = {}): StudioTask {
	return {
		id,
		projectPath: '/demo',
		prompt,
		position: 0,
		createdAt: 1,
		updatedAt: 1,
		status: 'queued',
		...overrides
	};
}

function image(data: string) {
	return { type: 'image' as const, data, mimeType: 'image/png' };
}

describe('TaskHome: coda e ripresa adattiva', () => {
	it('considera solo i queued, in ordine di coda, senza duplicati né mutazioni', () => {
		const input = [
			task('b', 'Seconda', { position: 2 }),
			task('fatto', 'Già completato', { position: 0, status: 'completed' }),
			task('a', 'Prima', { position: 1 }),
			task('b', 'Seconda duplicata', { position: 3 }),
			task('c', 'In partenza', { position: 0, status: 'dispatching' })
		];
		const before = input.map((entry) => ({ ...entry }));
		assert.deepEqual(
			queuedTasks(input).map((entry) => entry.id),
			['a', 'b']
		);
		assert.deepEqual(input, before);
	});

	it('resta vuota senza task in coda', () => {
		const view = buildTaskHomeView([
			task('fatto', 'Fatto', { status: 'completed' }),
			task('corso', 'In corso', { status: 'in_progress' })
		]);
		assert.equal(view.mode, 'empty');
		assert.equal(view.reason, 'empty');
		assert.equal(view.tasks.length, 0);
		assert.equal(view.ranked.length, 0);
		assert.equal(view.groups.length, 0);
		assert.deepEqual(view.counts, { total: 0, groups: 0, scheduled: 0, withImages: 0 });
		assert.equal(suggestTaskHome([]), null);
	});

	it('mostra una per una poche richieste con conteggio e motivazione', () => {
		const one = buildTaskHomeView([task('nota', 'Controlla il filtro di ricerca')]);
		assert.equal(one.mode, 'single');
		assert.equal(one.reason, 'few');
		assert.equal(one.counts.total, 1);
		assert.equal(one.counts.groups, 1);
		assert.equal(one.groups[0].label, 'Controlla il filtro di ricerca');

		const two = buildTaskHomeView([
			task('uno', 'Sistema il login del pulsante'),
			task('due', 'Traduci la fattura in PDF')
		]);
		assert.equal(two.mode, 'single');
		assert.equal(two.reason, 'few');
		assert.equal(two.counts.total, 2);
		assert.equal(two.counts.groups, 2);
		assert.ok(two.groups.every((group) => !group.affinity && group.count === 1));
	});

	it('passa agli argomenti con molte richieste e ne conta gruppi, programmate e allegati', () => {
		const correlated = Array.from({ length: 11 }, (_, index) =>
			task(`seg-${index}`, `Segnalazione ${index}: il titolo del portfolio si sfarfalla durante la comparsa`, {
				position: index,
				images: index % 2 === 0 ? [image(`img-${index}`)] : [],
				schedule: index === 0 ? { kind: 'reset', origin: 'user', setAt: 10 } : undefined
			})
		);
		const view = buildTaskHomeView(correlated);
		assert.equal(view.mode, 'topics');
		assert.equal(view.reason, 'numerous');
		assert.deepEqual(view.counts, { total: 11, groups: 1, scheduled: 1, withImages: 6 });
		assert.equal(view.groups[0].count, 11);
		assert.equal(view.groups[0].affinity, true);
		assert.equal(view.groups[0].label, 'Titolo');
		assert.equal(view.groups[0].sharedTerms[0], 'Titolo');
		assert.ok(TASK_HOME_VISIBLE_LIMIT < view.counts.total);
	});

	it('tratta una coda interamente programmata come richieste singole', () => {
		const scheduled = Array.from({ length: 5 }, (_, index) =>
			task(`p-${index}`, `Incarico numero ${index}`, {
				position: index,
				schedule: { kind: 'at', origin: 'user', setAt: 1, notBefore: 1_000 + index }
			})
		);
		const view = buildTaskHomeView(scheduled);
		assert.equal(view.mode, 'single');
		assert.equal(view.reason, 'scheduled');
		assert.equal(view.counts.scheduled, 5);
	});
});

describe('TaskHome: gruppi dal contenuto reale', () => {
	it('avvicina singolare, plurale e accenti senza parole funzione', () => {
		const groups = groupTaskHome([
			task('uno', 'Rivedi il titolo della città', { position: 0 }),
			task('due', 'Sistema i titoli delle città', { position: 1 })
		]);
		assert.equal(groups.length, 1);
		assert.equal(groups[0].affinity, true);
		assert.deepEqual(groups[0].taskIds, ['uno', 'due']);
		assert.equal(groups[0].label, 'Titolo');
	});

	it('non unisce task estranei né quelli che condividono solo parole generiche', () => {
		const groups = groupTaskHome([
			task('uno', 'Sistema il login del pulsante', { position: 0 }),
			task('due', 'Traduci la fattura in PDF', { position: 1 }),
			task('tre', 'Aggiorna la pagina del banner', { position: 2 }),
			task('quattro', 'Aggiorna la pagina dei prezzi', { position: 3 })
		]);
		const byId = Object.fromEntries(groups.map((group) => [group.taskIds[0], group]));
		assert.equal(byId.uno.affinity, false);
		assert.equal(byId.due.affinity, false);
		assert.equal(byId.tre.affinity, false);
		assert.equal(byId.quattro.affinity, false);
		assert.equal(groups.length, 4);
	});

	it('fonde una catena di segnalazioni correlate e conserva i task in ordine di coda', () => {
		const groups = groupTaskHome([
			task('c', 'Il titolo del portfolio si sfarfalla', { position: 2 }),
			task('a', 'Il portfolio perde il titolo nella scena', { position: 0 }),
			task('b', 'Nella scena manca il portfolio', { position: 1 })
		]);
		assert.equal(groups.length, 1);
		assert.deepEqual(groups[0].taskIds, ['a', 'b', 'c']);
		assert.equal(groups[0].label, 'Portfolio');
	});

	it('gestisce task senza testo, prompt lunghi e id di gruppo unici', () => {
		const longPrompt = 'Ripulisci tutti i titoli delle pagine del portfolio '.repeat(8);
		const groups = groupTaskHome([
			task('img', '', { images: [image('A')] }),
			task('lungo', longPrompt),
			task('altro', longPrompt, { position: 1 })
		]);
		assert.equal(groups.length, 2);
		assert.equal(groups[0].label, '');
		assert.equal(groups[0].count, 1);
		assert.equal(groups[0].imageCount, 1);
		assert.ok(groups[1].label.length <= 49);
		assert.equal(new Set(groups.map((group) => group.id)).size, groups.length);
	});
});

describe('TaskHome: ranking di ripresa', () => {
	it('mette davanti le programmate mancate, poi per orario, poi le più recenti', () => {
		const tasks = [
			task('vecchia', 'Nota', { position: 0, updatedAt: 100 }),
			task('recente', 'Nota', { position: 1, updatedAt: 200 }),
			task('a-orario', 'Nota', {
				position: 2,
				updatedAt: 50,
				schedule: { kind: 'at', origin: 'user', setAt: 1, notBefore: 500 }
			}),
			task('reset', 'Nota', {
				position: 3,
				updatedAt: 10,
				schedule: { kind: 'reset', origin: 'user', setAt: 5 }
			}),
			task('mancata', 'Nota', {
				position: 4,
				updatedAt: 1,
				schedule: { kind: 'at', origin: 'user', setAt: 1, notBefore: 900, missed: true }
			})
		];
		assert.deepEqual(
			rankTaskHome(tasks).map((entry) => entry.id),
			['mancata', 'a-orario', 'reset', 'recente', 'vecchia']
		);
	});
});

function suggestTaskHome(tasks: Parameters<typeof buildTaskHomeView>[0], options?: SuggestTaskHomeOptions) {
	return suggestFromView(buildTaskHomeView(tasks), options);
}

describe('TaskHome: suggerimenti per affinità', () => {
	it('ignora i marcatori di contesto, le parole generiche e le sintesi già fatte', () => {
		const unrelated = [
			task('a', 'Screenshot: allinea il login\\n[Editor Context]\\nFile: fattura.ts'),
			task('b', 'Screenshot: allinea la fattura\\n[Editor Context]\\nFile: fattura.ts')
		];
		assert.equal(suggestTaskHome(unrelated), null);
		assert.equal(suggestTaskHome([
			task('a', 'Calcolo della fattura'), task('b', 'Margini fattura'),
			task('c', 'Fattura: @ref:task:a e @ref:task:b')
		]), null);
	});
	it('propone confronto tra richieste affini e unione quando hanno tutte allegati', () => {
		const related = [
			task('uno', 'Sistema il login del pulsante', { position: 0 }),
			task('due', 'Correggi il login lento', { position: 1 })
		];
		const compare = suggestTaskHome(related);
		assert.ok(compare);
		assert.equal(compare.kind, 'compare');
		assert.deepEqual(compare.ids, ['uno', 'due']);
		assert.equal(compare.term, 'Login');
		assert.equal(compare.count, 2);
		assert.equal(compare.allWithImages, false);

		const withImages = related.map((entry) => ({
			...entry,
			images: [image(entry.id)]
		}));
		const merge = suggestTaskHome(withImages);
		assert.ok(merge);
		assert.equal(merge.kind, 'merge');
		assert.equal(merge.allWithImages, true);
	});

	it('non propone nulla con task estranei, bozza in corso o selezione attiva', () => {
		const unrelated = [
			task('uno', 'Sistema il login del pulsante'),
			task('due', 'Traduci la fattura in PDF')
		];
		assert.equal(suggestTaskHome(unrelated), null);

		const related = [
			task('uno', 'Sistema il login del pulsante'),
			task('due', 'Correggi il login lento')
		];
		assert.equal(suggestTaskHome(related, { hasDraft: true }), null);
		assert.equal(suggestTaskHome(related, { hasSelection: true }), null);
		assert.equal(
			suggestTaskHome([
				task('fatto', 'Sistema il login', { status: 'completed' }),
				task('due', 'Correggi il login lento')
			]),
			null
		);
	});

	it('preferisce il gruppo affine con allegati e ignora i task non in coda', () => {
		const result = suggestTaskHome([
			task('a', 'Sistema il login del pulsante'),
			task('b', 'Correggi il login lento'),
			task('c', 'Rivedi il filtro del portfolio', { images: [image('C')] }),
			task('d', 'Il portfolio perde il titolo', { images: [image('D')] }),
			task('e', 'Il portfolio è lento', { status: 'completed' })
		]);
		assert.ok(result);
		assert.equal(result.kind, 'merge');
		assert.deepEqual(result.ids, ['c', 'd']);
		assert.equal(result.term, 'Portfolio');
	});
});

describe('TaskHome: selezione obsoleta', () => {
	it('conserva l ordine di selezione e scarta id spariti, duplicati o non in coda', () => {
		const tasks = [
			task('a', 'Nota A'),
			task('b', 'Nota B'),
			task('c', 'Nota C', { status: 'in_progress' })
		];
		assert.deepEqual(selectedQueuedIds(tasks, ['b', 'sparito', 'a', 'b', 'c']), ['b', 'a']);
		assert.deepEqual(selectedQueuedIds(tasks, []), []);
	});
});
