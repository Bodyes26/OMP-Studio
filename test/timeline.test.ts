/**
 * Segnalibri della conversazione: voci nascoste, indice incrementale,
 * mappatura del puntatore e ancore di ritorno sui casi limite (sessioni
 * lunghe e richieste gia' uscite dal viewport).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	TimelineIndex,
	buildTimelineMarks,
	formatTimelineTime,
	timelineActiveIndex,
	timelineIndexAtPointer,
	timelineKindOf,
	timelineMarkText,
	timelinePinnedIndex,
	timelineReturnPoint,
	type TimelineMetric
} from '../src/lib/agent/timeline.ts';
import type { TranscriptEntry } from '../src/lib/agent/session.svelte.ts';

type Entry = Record<string, unknown> & { kind: TranscriptEntry['kind'] };
const asEntries = (items: readonly Entry[]): TranscriptEntry[] => items as unknown as TranscriptEntry[];

let nextId = 1;
function user(content: string, extra: Entry = {}): Entry {
	return { id: nextId++, kind: 'user', content, images: [], ...extra };
}
function assistant(text: string, extra: Entry = {}): Entry {
	return {
		id: nextId++,
		kind: 'assistant',
		blocks: text ? [{ type: 'text', text }] : [],
		hasResponseContent: Boolean(text),
		...extra
	};
}
function tool(toolName: string, args: Record<string, unknown>, extra: Entry = {}): Entry {
	return {
		id: nextId++,
		kind: 'tool',
		toolCallId: `call-${nextId}`,
		toolName,
		args,
		running: false,
		startedAt: 1_700_000_000_000,
		...extra
	};
}

describe('Segnalibri della conversazione', () => {
	it('tiene solo i messaggi visibili, escludendo ragionamento interno e tool nascosti', () => {
		const entries = asEntries([
			user('Ciao\n\n[Editor Context]\n- Open files: `a.ts`'),
			assistant('', { blocks: [{ type: 'thinking', text: 'penso' }], hasContent: true, hasResponseContent: false }),
			assistant('Risposta completa'),
			tool('todo', { op: 'init' }),
			tool('studio_headsup', { text: 'nota nascosta' }),
			tool('ask', { question: 'Quale opzione?' }),
			{ id: nextId++, kind: 'system-chip', customType: 'x', title: 't', body: 'b', internal: true },
			{ id: nextId++, kind: 'guided-goal', part: 'question', interviewId: 'i', text: 'domanda' }
		]);
		const marks = buildTimelineMarks(entries);
		assert.deepEqual(marks.map((mark) => mark.kind), ['user', 'assistant', 'ask']);
		assert.equal(timelineMarkText(marks[0].entry), 'Ciao');
		assert.equal(timelineMarkText(marks[1].entry), 'Risposta completa');
		assert.equal(timelineMarkText(marks[2].entry), 'Quale opzione?');
		// Una voce di sistema interna non diventa mai un tick.
		assert.equal(timelineKindOf(entries[6]), null);
	});

	it('aggiorna l\'indice incrementale quando la risposta in streaming acquista testo', () => {
		const index = new TimelineIndex();
		const first = user('Prima domanda');
		const stream = assistant('', { blocks: [], hasResponseContent: false });
		const entries = asEntries([first, stream]);
		const before = index.marks(entries);
		assert.equal(before.length, 1);
		assert.equal(index.marks(entries), before, 'senza cambiamenti restituisce la stessa fotografia');

		// La stessa entry cambia sul posto al primo pezzo di testo.
		stream.blocks = [{ type: 'text', text: 'Ecco la risposta' }];
		stream.hasResponseContent = true;
		const after = index.marks(entries);
		assert.equal(after.length, 2);
		assert.equal(after[1].kind, 'assistant');
		assert.equal(timelineMarkText(after[1].entry), 'Ecco la risposta');

		// Una nuova voce allunga la storia e un troncamento fa ripartire da zero.
		entries.push(user('Seconda domanda') as unknown as TranscriptEntry);
		assert.equal(index.marks(entries).length, 3);
		entries.splice(1, 1);
		const reset = index.marks(entries);
		assert.deepEqual(reset.map((mark) => mark.entryId), [Number(first.id), Number(entries[1].id)]);
	});

	it('offre una sola tacca per gruppo anche se il ragionamento separa due chiamate', () => {
		const index = new TimelineIndex(entry => entry.toolName === 'read');
		const first = tool('read', {});
		const entries = asEntries([
			user('Verifica'), first, assistant(''), tool('read', {}),
			tool('ask', { question: 'Continuare?' }), tool('read', {})
		]);
		const marks = index.marks(entries);
		assert.deepEqual(marks.map(mark => mark.kind), ['user', 'activity', 'ask', 'activity']);
		assert.equal(marks[1].entryId, first.id);
		const stream = assistant('');
		entries.push(...asEntries([stream]));
		index.marks(entries);
		stream.blocks = [{ type: 'text', text: 'Controllo anche il secondo file.' }];
		stream.hasResponseContent = true;
		entries.push(...asEntries([tool('read', {})]));
		assert.deepEqual(index.marks(entries).slice(-2).map(mark => mark.kind), ['assistant', 'activity']);
	});

	it('formatta tempo e anteprima senza contesto editor e con troncamento', () => {
		const ts = new Date(2026, 0, 2, 9, 5).getTime();
		assert.equal(formatTimelineTime(ts), '09:05');
		assert.equal(formatTimelineTime(undefined), '');
		const entry = asEntries([user('frase   con\nspazi', { messageTs: ts })])[0];
		assert.equal(timelineMarkText(entry, 10), 'frase con…');
		assert.equal(timelineMarkText(asEntries([user('Wow', { messageTs: ts })])[0]), 'Wow');
	});

	it('mappa il puntatore anche con moltissimi tick compressi', () => {
		assert.equal(timelineIndexAtPointer(100, 100, 200, 10), 0);
		assert.equal(timelineIndexAtPointer(119, 100, 200, 10), 0);
		assert.equal(timelineIndexAtPointer(120, 100, 200, 10), 1);
		assert.equal(timelineIndexAtPointer(299, 100, 200, 10), 9);
		assert.equal(timelineIndexAtPointer(999, 100, 200, 10), 9);
		assert.equal(timelineIndexAtPointer(0, 100, 200, 10), 0);
		assert.equal(timelineIndexAtPointer(101, 100, 200, 1000), 5);
		assert.equal(timelineIndexAtPointer(150, 100, 200, 1000), 250);
		assert.equal(timelineIndexAtPointer(150, 100, 0, 1000), 0);
	});

	it('fissa l\'ultima richiesta uscita sopra e la nasconde finche\' l\'originale e\' visibile', () => {
		const entries = asEntries([
			user('prima'),
			assistant('a'),
			user('seconda'),
			assistant('b')
		]);
		const marks = buildTimelineMarks(entries);
		const metrics: TimelineMetric[] = [
			{ index: 0, entryId: marks[0].entryId, top: 0, bottom: 40, height: 40 },
			{ index: 1, entryId: marks[1].entryId, top: 50, bottom: 200, height: 150 },
			{ index: 2, entryId: marks[2].entryId, top: 300, bottom: 340, height: 40 },
			{ index: 3, entryId: marks[3].entryId, top: 350, bottom: 500, height: 150 }
		];
		assert.equal(timelinePinnedIndex(marks, metrics, 30), -1, 'la prima richiesta e\' ancora visibile');
		assert.equal(timelinePinnedIndex(marks, metrics, 50), 0, 'la prima richiesta e\' uscita sopra');
		assert.equal(timelinePinnedIndex(marks, metrics, 320), -1, 'la seconda richiesta e\' visibile');
		assert.equal(timelinePinnedIndex(marks, metrics, 360), 2, 'la seconda richiesta e\' uscita sopra');
		assert.equal(timelinePinnedIndex(marks, metrics, 360, 0), 2, 'il margine alto e\' configurabile');
	});

	it('sceglie il tick attivo e calcola l\'ancora di ritorno', () => {
		const entries = asEntries([
			user('prima'),
			assistant('a'),
			user('seconda')
		]);
		const marks = buildTimelineMarks(entries);
		const metrics: TimelineMetric[] = [
			{ index: 0, entryId: marks[0].entryId, top: 100, bottom: 140, height: 40 },
			{ index: 1, entryId: marks[1].entryId, top: 150, bottom: 250, height: 100 },
			{ index: 2, entryId: marks[2].entryId, top: 300, bottom: 340, height: 40 }
		];
		assert.equal(timelineActiveIndex(marks, metrics, 1000, 1000, 400, false), 2, 'in fondo vale l\'ultimo');
		assert.equal(timelineActiveIndex(marks, metrics, 100, 1000, 400, false), 0);
		assert.equal(timelineActiveIndex(marks, metrics, 120, 1000, 400, true), 1);

		assert.deepEqual(timelineReturnPoint(metrics, 320), {
			entryId: marks[2].entryId,
			gap: 20,
			y: 320
		});
		assert.deepEqual(timelineReturnPoint(metrics, 110), {
			entryId: marks[0].entryId,
			gap: 10,
			y: 110
		});
		// Sopra il primo segnalibro si resta agganciati alla prima riga: se un
		// salto carica righe piu' vecchie, il ritorno non salta in cima.
		assert.deepEqual(timelineReturnPoint(metrics, 20), {
			entryId: marks[0].entryId,
			gap: -80,
			y: 20
		});
	});
});
