import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeComposerSubmit } from '../src/lib/agent/composerSubmit.ts';
import {
	RESET_GRACE_MS,
	dueAtFor,
	nextClock,
	routeScheduleSlash,
	stepParked,
	usageWindow,
	type ParkedMessage
} from '../src/lib/agent/scheduledMessage.ts';
import type { QuotaLimit } from '../src/lib/stores/quota.svelte.ts';

const NOW = Date.parse('2026-12-01T15:00:00');
const APP = NOW - 60_000;

function limit(remaining: number, resetsAt: number, status = 'ok'): QuotaLimit {
	return {
		id: 'window',
		label: '5h',
		status,
		amount: { remainingFraction: remaining },
		window: { resetsAt },
		resetsAt
	};
}

function parked(partial: Partial<ParkedMessage> & Pick<ParkedMessage, 'id' | 'kind'>): ParkedMessage {
	return {
		sessionId: 'ses',
		text: 'ciao',
		createdAt: NOW - 1_000,
		dueAt: null,
		provider: 'anthropic',
		modelId: 'claude',
		missed: false,
		graceUntil: null,
		...partial
	};
}

describe('route /schedule', () => {
	it('non e\' un prompt per il modello', () => {
		assert.equal(routeComposerSubmit('/schedule').kind, 'studio');
		assert.equal(routeComposerSubmit('/schedule 2h30m riprendi i test').kind, 'studio');
	});

	it('apre, elenca, annulla e prepara la bozza', () => {
		assert.deepEqual(routeScheduleSlash('/schedule'), { kind: 'open' });
		assert.deepEqual(routeScheduleSlash('/schedule list'), { kind: 'list' });
		assert.deepEqual(routeScheduleSlash('/schedule cancel 4'), { kind: 'cancel', target: 4 });
		assert.deepEqual(routeScheduleSlash('/schedule cancel all'), { kind: 'cancel', target: 'all' });
		assert.equal(routeScheduleSlash('/schedule cancel').kind, 'invalid');
		assert.equal(routeScheduleSlash('/schedule 5 ciao').kind, 'invalid');
		const draft = routeScheduleSlash('/schedule 2h30m riprendi\ni test');
		assert.equal(draft?.kind, 'draft');
		if (draft?.kind !== 'draft') return;
		assert.equal(draft.text, 'riprendi\ni test');
		assert.deepEqual(draft.when, { kind: 'duration', ms: 2 * 3_600_000 + 30 * 60_000 });
		assert.deepEqual(routeScheduleSlash('/schedule reset')?.kind, 'draft');
		assert.deepEqual(routeScheduleSlash('/schedule 9pm dopo'), {
			kind: 'draft',
			when: { kind: 'clock', hour: 21, minute: 0 },
			text: 'dopo',
			token: '9pm'
		});
	});
});

describe('orari', () => {
	it('durata e orario successivo, un numero nudo no', () => {
		assert.equal(dueAtFor({ kind: 'duration', ms: 45 * 60_000 }, NOW), NOW + 45 * 60_000);
		const later = nextClock(14, 5, NOW);
		assert.ok(later > NOW);
		assert.equal(new Date(later).getHours(), 14);
		assert.equal(new Date(later).getMinutes(), 5);
		assert.equal(dueAtFor({ kind: 'reset' }, NOW, undefined), 'unknown-reset');
		assert.equal(dueAtFor({ kind: 'reset' }, NOW, NOW + 3_600_000), NOW + 3_600_000 + RESET_GRACE_MS);
	});
});

describe('finestra e giro', () => {
	it('finita solo sotto la soglia o con stato esaurito', () => {
		assert.equal(usageWindow([limit(0.5, NOW + 1_000)], NOW).exhausted, false);
		const done = usageWindow([limit(0, NOW + 5_000, 'exhausted')], NOW);
		assert.equal(done.exhausted, true);
		assert.equal(done.resetsAt, NOW + 5_000);
		assert.equal(usageWindow([], NOW).known, false);
	});

	it('un orario passato a Studio chiuso non parte', () => {
		const step = stepParked([parked({ id: 1, kind: 'at', dueAt: APP - 1 })], NOW, APP, () => ({
			exhausted: false,
			known: true
		}));
		assert.equal(step.items[0]?.missed, true);
		assert.deepEqual(step.sendIds, []);
	});

	it('un orario dovuto in questa apertura si invia', () => {
		const step = stepParked([parked({ id: 2, kind: 'at', dueAt: NOW - 10, createdAt: APP + 1 })], NOW, APP, () => ({
			exhausted: false,
			known: true
		}));
		assert.equal(step.items[0]?.missed, false);
		assert.deepEqual(step.sendIds, [2]);
	});

	it('il reset passato a Studio chiuso non parte; in sessione aspetta la grazia', () => {
		const closed = stepParked(
			[parked({ id: 3, kind: 'reset', createdAt: APP - 5_000 })],
			NOW,
			APP,
			() => ({ exhausted: false, known: true })
		);
		assert.equal(closed.items[0]?.missed, true);
		assert.deepEqual(closed.sendIds, []);

		const open = stepParked(
			[parked({ id: 4, kind: 'reset', createdAt: APP + 1 })],
			NOW,
			APP,
			() => ({ exhausted: false, known: true })
		);
		assert.equal(open.sendIds.length, 0);
		assert.equal(open.items[0]?.graceUntil, NOW + RESET_GRACE_MS);

		const later = stepParked(open.items, NOW + RESET_GRACE_MS, APP, () => ({ exhausted: false, known: true }));
		assert.deepEqual(later.sendIds, [4]);
	});

	it('una finestra ancora finita non invia e mostra il reset piu\' la grazia', () => {
		const step = stepParked(
			[parked({ id: 5, kind: 'reset', createdAt: APP + 1 })],
			NOW,
			APP,
			() => ({ exhausted: true, known: true, resetsAt: NOW + 10_000 })
		);
		assert.deepEqual(step.sendIds, []);
		assert.equal(step.items[0]?.dueAt, NOW + 10_000 + RESET_GRACE_MS);
		assert.equal(step.items[0]?.graceUntil, null);
	});
});
