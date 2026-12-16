/**
 * PERF-017: scorrendo i progetti da tastiera le tessere attraversate non
 * diventano mai «assestate» (niente viste montate ne' letture), e quella su
 * cui ci si ferma arriva al rilascio del modificatore o dopo una pausa.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_IDLE_MS, ProjectSettle, type SettleScheduler } from '../src/lib/stores/projectSettle.svelte.ts';

/** Orologio finto: `paint()` disegna un frame, `advance(ms)` scorre i timer. */
function fakeScheduler() {
	let now = 0;
	let paints: Array<() => void> = [];
	let timers: Array<{ at: number; fn: () => void }> = [];
	const scheduler: SettleScheduler = {
		afterPaint(fn) {
			paints.push(fn);
			return () => { paints = paints.filter((p) => p !== fn); };
		},
		timer(fn, ms) {
			const entry = { at: now + ms, fn };
			timers.push(entry);
			return () => { timers = timers.filter((t) => t !== entry); };
		}
	};
	return {
		scheduler,
		paint() {
			const due = paints;
			paints = [];
			for (const fn of due) fn();
		},
		advance(ms: number) {
			now += ms;
			const due = timers.filter((t) => t.at <= now);
			timers = timers.filter((t) => t.at > now);
			for (const t of due) t.fn();
		}
	};
}

function startedOn(id: string) {
	const clock = fakeScheduler();
	const settle = new ProjectSettle(clock.scheduler);
	settle.follow(id);
	return { clock, settle };
}

describe('projectSettle', () => {
	it('il primo progetto si assesta subito', () => {
		const settle = new ProjectSettle(fakeScheduler().scheduler);
		settle.follow('a');
		assert.equal(settle.id, 'a');
		assert.equal(settle.pending, false);
	});

	it('Ctrl tenuto su A→B→C→D: si assesta solo D, al rilascio', () => {
		const { clock, settle } = startedOn('a');
		const seen: Array<string | null> = [];
		for (const id of ['b', 'c', 'd']) {
			settle.hold();
			settle.follow(id);
			clock.paint();
			clock.advance(110);
			seen.push(settle.id);
		}
		assert.deepEqual(seen, ['a', 'a', 'a']);
		settle.release();
		assert.equal(settle.id, 'd', 'la chat di D e\' gia\' disegnata: nessun frame da aspettare');
		assert.equal(settle.pending, false);
	});

	it('rilascio prima che la chat del passo sia disegnata: si aspetta il disegno', () => {
		const { clock, settle } = startedOn('a');
		settle.hold();
		settle.follow('b');
		clock.paint();
		settle.hold();
		settle.follow('c');
		settle.release();
		assert.equal(settle.id, 'a');
		clock.paint();
		assert.equal(settle.id, 'c');
	});

	it('con Ctrl ancora tenuto si assesta dopo la pausa, non prima', () => {
		const { clock, settle } = startedOn('a');
		settle.hold();
		settle.follow('b');
		clock.advance(HOLD_IDLE_MS - 1);
		clock.paint();
		assert.equal(settle.id, 'a');
		settle.hold();
		settle.follow('c');
		clock.advance(HOLD_IDLE_MS - 1);
		assert.equal(settle.id, 'a', 'ogni passo riavvia la pausa');
		clock.advance(1);
		clock.paint();
		assert.equal(settle.id, 'c');
	});

	it('senza modificatore il cambio successivo prima del disegno supera quello in attesa', () => {
		const { clock, settle } = startedOn('a');
		settle.follow('b');
		settle.follow('c');
		clock.paint();
		assert.equal(settle.id, 'c');
	});

	it('tornando sul progetto assestato non resta nulla in attesa', () => {
		const { clock, settle } = startedOn('a');
		settle.hold();
		settle.follow('b');
		settle.follow('a');
		assert.equal(settle.pending, false);
		settle.release();
		clock.paint();
		clock.advance(HOLD_IDLE_MS);
		assert.equal(settle.id, 'a');
	});

	it('il fuoco della chat passa a una sola chat', () => {
		const { settle } = startedOn('a');
		settle.noteChatFocus(true);
		assert.equal(settle.takeChatFocus(), true);
		assert.equal(settle.takeChatFocus(), false);
	});
});
