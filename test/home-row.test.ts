import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	cloneSchedule,
	createScheduleUndoRecord,
	homeRowDirectives,
	homeRowText,
	homeRowThumbnails,
	resolveScheduleUndo,
	sameSchedule,
	scheduleExpired,
	taskRowAction
} from '../src/lib/agent/homeRow.ts';
import { promptHash } from '../src/lib/stores/taskTitle.ts';
import type { StudioTask, TaskSchedule } from '../src/lib/stores/taskSerialization.ts';

describe('CMP-081 — attivazione del corpo del task', () => {
	const click = { button: 0, defaultPrevented: false };

	it('modifica di norma, ma in selezione multipla modifica solo la selezione', () => {
		assert.equal(taskRowAction(click, false, false, false), 'edit');
		assert.equal(taskRowAction(click, false, false, true), 'select');
	});

	it('non apre e non seleziona per comandi, selezione di testo o clic già gestiti', () => {
		for (const selecting of [false, true]) {
			assert.equal(taskRowAction(click, true, false, selecting), null);
			assert.equal(taskRowAction(click, false, true, selecting), null);
			assert.equal(taskRowAction({ ...click, defaultPrevented: true }, false, false, selecting), null);
			assert.equal(taskRowAction({ ...click, button: 2 }, false, false, selecting), null);
		}
	});
});

const NOW = 2_000_000_000_000;

function task(overrides: Partial<StudioTask> = {}): StudioTask {
	return {
		id: 'task-1',
		projectPath: '/tmp/progetto',
		prompt: 'Correggi il login',
		position: 0,
		createdAt: NOW - 10_000,
		updatedAt: NOW,
		status: 'queued',
		...overrides
	};
}

const futureAt: TaskSchedule = {
	kind: 'at',
	notBefore: NOW + 60_000,
	origin: 'user',
	setAt: NOW - 1_000
};

const resetFuture: TaskSchedule = {
	kind: 'reset',
	provider: 'anthropic',
	limitId: 'anthropic:5h',
	notBefore: NOW + 120_000,
	origin: 'user',
	setAt: NOW - 1_000
};

describe('homeRowText — titolo e testo breve', () => {
	it('usa il titolo generato valido e lascia il prompt come estratto', () => {
		const text = homeRowText(
			task({ prompt: 'Sistema il login\ncon due fattori', title: 'Accesso a due fattori', titleHash: promptHash('Sistema il login\ncon due fattori') }),
			false
		);
		assert.deepEqual(text, {
			title: 'Accesso a due fattori',
			preview: 'Sistema il login con due fattori'
		});
	});

	it('ignora un titolo generato scaduto', () => {
		const text = homeRowText(
			task({ prompt: 'Prima riga\nSeconda riga', title: 'Vecchio titolo', titleHash: promptHash('altro') }),
			false
		);
		assert.deepEqual(text, { title: 'Prima riga', preview: 'Seconda riga' });
	});

	it('riconosce una prima riga markdown breve e separa il resto', () => {
		const text = homeRowText(task({ prompt: '## Controlli\nVerifica il flusso e i test' }), true);
		assert.deepEqual(text, { title: 'Controlli', preview: 'Verifica il flusso e i test' });
	});

	it('senza titolo usa la prima riga e non ripete il titolo sotto', () => {
		assert.deepEqual(homeRowText(task({ prompt: 'Correggi il login' }), false), {
			title: 'Correggi il login',
			preview: ''
		});
		assert.deepEqual(homeRowText(task({ prompt: '\n\nCorreggi il login\n\ncon calma\n' }), true), {
			title: 'Correggi il login',
			preview: 'con calma'
		});
	});

	it('compatta gli spazi e taglia l’estratto lungo', () => {
		const long = `**Controlli**\n\n- ${'parola '.repeat(80)}\n- Fine`;
		for (const board of [false, true]) {
			const text = homeRowText(task({ prompt: `# Titolo\n${long}` }), board);
			assert.equal(text.title, 'Titolo');
			assert.ok(text.preview.length <= (board ? 82 : 68));
			assert.ok(text.preview.endsWith('…'));
			assert.ok(!text.preview.includes('\n'));
			assert.equal(text.fullText, long);
		}
	});

	it('offre Leggi solo quando la vista abbrevia il testo', () => {
		const body = 'a'.repeat(75);
		const entry = task({ prompt: `## Verifica\n${body}` });
		assert.equal(homeRowText(entry, false).fullText, body);
		assert.deepEqual(homeRowText(entry, true), { title: 'Verifica', preview: body });
	});

	it('espande anche un prompt lungo senza titolo e non spezza coppie surrogate', () => {
		const prompt = 'x'.repeat(66) + '\u{1D400}' + 'y'.repeat(45);
		assert.deepEqual(homeRowText(task({ prompt }), false), {
			title: '', preview: 'x'.repeat(66) + '…', fullText: prompt
		});
	});

	it('non duplica il titolo quando il testo generato coincide con il prompt', () => {
		const prompt = 'Rivedi il ramo';
		const text = homeRowText(
			task({ prompt, title: 'Rivedi il ramo', titleHash: promptHash(prompt) }),
			true
		);
		assert.deepEqual(text, { title: 'Rivedi il ramo', preview: '' });
	});

	it('restituisce titolo e estratto vuoti per prompt assenti', () => {
		assert.deepEqual(homeRowText(task({ prompt: '   \n  ' }), false), { title: '', preview: '' });
	});
});

describe('homeRowThumbnails e homeRowDirectives — limiti e conteggi', () => {
	const image = (n: number) => ({ type: 'image' as const, data: `img-${n}`, mimeType: 'image/png' });

	it('mostra al massimo due miniature e conta le restanti', () => {
		assert.deepEqual(homeRowThumbnails(undefined), { visible: [], extra: 0 });
		assert.deepEqual(homeRowThumbnails([image(1)]), { visible: [image(1)], extra: 0 });
		const two = [image(1), image(2)];
		assert.deepEqual(homeRowThumbnails(two), { visible: two, extra: 0 });
		const three = [image(1), image(2), image(3)];
		assert.deepEqual(homeRowThumbnails(three), { visible: two, extra: 1 });
	});

	it('rispetta un limite esplicito, anche zero', () => {
		const images = [image(1), image(2), image(3)];
		assert.deepEqual(homeRowThumbnails(images, 1), { visible: [image(1)], extra: 2 });
		assert.deepEqual(homeRowThumbnails(images, 0), { visible: [], extra: 3 });
	});

	it('separa le direttive visibili da quelle in eccesso', () => {
		const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		assert.deepEqual(homeRowDirectives(list), {
			visible: [{ id: 'a' }, { id: 'b' }],
			extra: [{ id: 'c' }]
		});
		assert.deepEqual(homeRowDirectives(undefined), { visible: [], extra: [] });
	});
});

describe('scheduleExpired — non riarmare scaduti', () => {
	it('un orario passato o uguale ad adesso è scaduto; uno futuro no', () => {
		assert.equal(scheduleExpired(undefined, NOW), false);
		assert.equal(scheduleExpired({ ...futureAt, notBefore: NOW + 1 }, NOW), false);
		assert.equal(scheduleExpired({ ...futureAt, notBefore: NOW }, NOW), true);
		assert.equal(scheduleExpired({ ...futureAt, notBefore: NOW - 1 }, NOW), true);
		assert.equal(scheduleExpired({ kind: 'at', origin: 'user', setAt: NOW - 1 }, NOW), true);
	});

	it('un al reset scaduto o perso non si riarma; senza orario stimato resta valido', () => {
		assert.equal(scheduleExpired({ ...resetFuture, notBefore: NOW - 1 }, NOW), true);
		assert.equal(scheduleExpired({ ...resetFuture, missed: true }, NOW), true);
		assert.equal(scheduleExpired({ ...resetFuture, notBefore: NOW + 1 }, NOW), false);
		assert.equal(scheduleExpired({ kind: 'reset', provider: 'anthropic', origin: 'user', setAt: NOW - 1 }, NOW), false);
	});
});

describe('resolveScheduleUndo — solo l’azione della riga, solo se ancora valida', () => {
	function scheduledTask(schedule: TaskSchedule | null = futureAt, extra: Partial<StudioTask> = {}): StudioTask {
		return task({
			schedule: cloneSchedule(schedule),
			updatedAt: NOW + 10,
			fieldVersions: {
				meta: NOW + 10,
				content: NOW - 100,
				schedule: NOW + 10,
				state: NOW - 100
			},
			...extra
		});
	}

	it('annulla una programmazione appena messa togliendola, senza avviare', () => {
		const current = scheduledTask(futureAt);
		const record = createScheduleUndoRecord(current, undefined, futureAt);
		const result = resolveScheduleUndo(record, current, NOW + 100);
		assert.deepEqual(result, { allowed: true, next: undefined });
		// La decisione non muta il task: l'unica scrittura la fa il componente con setSchedule.
		assert.deepEqual(current.schedule, futureAt);
		assert.equal(current.status, 'queued');
	});

	it('rimette la programmazione precedente ancora futura', () => {
		const current = scheduledTask(resetFuture);
		const record = createScheduleUndoRecord(current, futureAt, resetFuture);
		const result = resolveScheduleUndo(record, current, NOW + 100);
		assert.equal(result.allowed, true);
		if (result.allowed) {
			assert.deepEqual(result.next, futureAt);
			assert.notEqual(result.next, record.previous);
		}
	});

	it('annulla anche una rimozione ripristinando la programmazione futura', () => {
		const current = scheduledTask(null, { updatedAt: NOW + 20 });
		current.fieldVersions = { ...current.fieldVersions!, schedule: NOW + 20 };
		const record = createScheduleUndoRecord(current, resetFuture, undefined);
		const result = resolveScheduleUndo(record, current, NOW + 100);
		assert.deepEqual(result, { allowed: true, next: resetFuture });
	});

	it('non riarma un orario passato', () => {
		const current = scheduledTask(resetFuture);
		const expiredAt: TaskSchedule = { ...futureAt, notBefore: NOW - 5 };
		const record = createScheduleUndoRecord(current, expiredAt, resetFuture);
		assert.deepEqual(resolveScheduleUndo(record, current, NOW), { allowed: false, reason: 'expired' });
	});

	it('non riarma un reset scaduto o segnato perso', () => {
		const current = scheduledTask(futureAt);
		const expiredReset: TaskSchedule = { ...resetFuture, notBefore: NOW };
		const record = createScheduleUndoRecord(current, expiredReset, futureAt);
		assert.deepEqual(resolveScheduleUndo(record, current, NOW), { allowed: false, reason: 'expired' });

		const missedReset: TaskSchedule = { ...resetFuture, missed: true };
		const missedRecord = createScheduleUndoRecord(current, missedReset, futureAt);
		assert.deepEqual(resolveScheduleUndo(missedRecord, current, NOW), { allowed: false, reason: 'expired' });
	});

	it('non disfa una programmazione cambiata dopo da altri', () => {
		const current = scheduledTask(futureAt);
		const record = createScheduleUndoRecord(current, undefined, futureAt);
		current.schedule = cloneSchedule(resetFuture);
		assert.deepEqual(resolveScheduleUndo(record, current, NOW), {
			allowed: false,
			reason: 'schedule-changed'
		});

		const cleared = scheduledTask(futureAt);
		const clearRecord = createScheduleUndoRecord(cleared, undefined, futureAt);
		delete cleared.schedule;
		assert.deepEqual(resolveScheduleUndo(clearRecord, cleared, NOW), {
			allowed: false,
			reason: 'schedule-changed'
		});
	});

	it('non disfa se il task è stato modificato dopo (testo, opzioni, ramo, ripresa, gate manuale)', () => {
		const cases: Array<[string, Partial<StudioTask>]> = [
			['testo', { prompt: 'Altro testo' }],
			['opzioni', { options: { directives: [{ id: 'dir_factory_plan', name: 'Piano', description: '', tag: '/plan', prompt: 'x', placement: 'before', order: 10, revision: 1 }] } }],
			['ramo', { branch: 'altra' }],
			['ripresa', { resume: { sessionId: 'sess-1' } }],
			['gate manuale', { manualStartOnly: true }],
			['posizione', { position: 3 }],
			['updatedAt', { updatedAt: NOW + 99 }]
		];
		for (const [name, change] of cases) {
			const current = scheduledTask(futureAt);
			const record = createScheduleUndoRecord(current, undefined, futureAt);
			Object.assign(current, change);
			assert.deepEqual(
				resolveScheduleUndo(record, current, NOW),
				{ allowed: false, reason: 'task-modified' },
				name
			);
		}
	});

	it('non annulla se il task non è più in coda', () => {
		for (const status of ['dispatching', 'in_progress', 'completed', 'abandoned'] as const) {
			const current = scheduledTask(futureAt, { status });
			const record = createScheduleUndoRecord(current, undefined, futureAt);
			assert.deepEqual(resolveScheduleUndo(record, current, NOW), {
				allowed: false,
				reason: 'not-queued'
			});
		}
	});

	it('rifiuta un task diverso o assente', () => {
		const current = scheduledTask(futureAt);
		const record = createScheduleUndoRecord(current, undefined, futureAt);
		assert.deepEqual(resolveScheduleUndo(record, null, NOW), {
			allowed: false,
			reason: 'different-task'
		});
		assert.deepEqual(resolveScheduleUndo(record, { ...current, id: 'task-2' }, NOW), {
			allowed: false,
			reason: 'different-task'
		});
	});

	it('non si confonde con la generazione automatica del titolo (dato derivato)', () => {
		const current = scheduledTask(futureAt);
		const record = createScheduleUndoRecord(current, undefined, futureAt);
		current.title = 'Titolo generato';
		current.titleHash = promptHash(current.prompt);
		assert.deepEqual(resolveScheduleUndo(record, current, NOW), { allowed: true, next: undefined });
	});

	it('fotografa le programmazioni: mutare lo store dopo non cambia il record', () => {
		const previous = cloneSchedule(resetFuture)!;
		const applied = cloneSchedule(futureAt)!;
		const current = scheduledTask(applied);
		const record = createScheduleUndoRecord(current, previous, applied);
		current.schedule!.notBefore = NOW + 999_000;
		assert.equal(record.applied?.notBefore, futureAt.notBefore);
		assert.equal(record.previous?.notBefore, resetFuture.notBefore);
		assert.equal(sameSchedule(current.schedule, record.applied), false);
	});
});
