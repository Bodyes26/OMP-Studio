/**
 * Cosa arriva all'utente dagli eventi delle macchine (R-MI-51, IMP-008): gli
 * esiti nel mazzo degli avvisi, le cadute solo dove un agente stava lavorando.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MachineAlertFeed } from '../src/lib/stores/machineAlertFeed.svelte.ts';
import type { OutcomeSample, PresenceSample } from '../src/lib/stores/machineAlerts.ts';
import { frontSpan, NoticeDeckStore, orderNotices } from '../src/lib/ui/notices.svelte.ts';

const mac: PresenceSample = { id: 'mac', name: 'MacBook', online: true };
const pc: PresenceSample = { id: 'pc', name: 'PC', online: true };
const pcDown: PresenceSample = { ...pc, online: false };

const outcome = (over: Partial<OutcomeSample> = {}): OutcomeSample => ({
	machine: 'mac', name: 'MacBook', project: 'omp-studio', advanced: 0,
	merged: false, journalOnly: false, blocked: [], head: 'abc', viewed: true, ...over
});

function setup() {
	const deck = new NoticeDeckStore();
	const feed = new MachineAlertFeed(deck);
	feed.update([mac, pc], []);
	return { deck, feed };
}

describe('Eventi delle macchine', () => {
	it('una macchina inattiva che cade e torna non dice nulla', () => {
		const { deck, feed } = setup();
		feed.update([mac, pcDown], []);
		feed.update([mac, pc], []);
		assert.equal(deck.entries.length, 0);
		assert.deepEqual(feed.outages, {});
	});

	it('la caduta di una macchina al lavoro si registra e finisce al ritorno, senza toast', () => {
		const { deck, feed } = setup();
		feed.update([mac, pcDown], [], new Set(['pc']), 1000);
		assert.deepEqual(feed.outages, { pc: { name: 'PC', since: 1000 } });
		// Il turno risulta finito mentre la macchina e' ancora giu': resta.
		feed.update([mac, pcDown], [], new Set(), 5000);
		assert.equal(feed.outages.pc?.since, 1000);
		feed.update([mac, pc], []);
		assert.deepEqual(feed.outages, {});
		assert.equal(deck.entries.length, 0);
	});

	it('una caduta chiusa a mano non torna finche\' la macchina non cade di nuovo', () => {
		const { feed } = setup();
		feed.update([mac, pcDown], [], new Set(['pc']), 1000);
		feed.dismissOutage('pc');
		feed.update([mac, pcDown], [], new Set(['pc']), 2000);
		assert.deepEqual(feed.outages, {});
		feed.update([mac, pc], []);
		feed.update([mac, pcDown], [], new Set(['pc']), 3000);
		assert.equal(feed.outages.pc?.since, 3000);
	});

	it('una macchina revocata mentre e\' giu\' non lascia l\'avviso per sempre', () => {
		const { feed } = setup();
		feed.update([mac, pcDown], [], new Set(['pc']));
		feed.update([mac], []);
		assert.deepEqual(feed.outages, {});
	});

	it('gli esiti arrivano anche nello stesso campione di una caduta', () => {
		const { deck, feed } = setup();
		feed.update([mac, pcDown], [outcome({ advanced: 2, head: 'b1' })], new Set(['pc']));
		assert.equal(deck.entries.length, 1);
		assert.ok(deck.entries[0].text.includes('2 commit'));
		assert.equal(deck.entries[0].duration, 3000);
	});
});

describe('Mazzo degli avvisi', () => {
	it('davanti il piu\' recente a tempo, dietro quelli che restano', () => {
		const deck = new NoticeDeckStore();
		deck.show({ tone: 'info', text: 'uno', duration: 3000 });
		deck.show({ tone: 'error', text: 'errore' });
		deck.show({ tone: 'info', text: 'due', duration: 3000 });
		assert.deepEqual(orderNotices(deck.entries).map((entry) => entry.text), ['due', 'uno', 'errore']);
	});

	it('nessun esito supera 5 secondi, e 3 se altri aspettano', () => {
		assert.equal(frontSpan(5000, undefined, false), 5000);
		assert.equal(frontSpan(5000, undefined, true), 3000);
		assert.equal(frontSpan(3000, 2400, false), 2400);
		assert.equal(frontSpan(3000, 100, false), 2000);
	});

	it('lo stesso esito ripetuto non si impila', () => {
		const deck = new NoticeDeckStore();
		deck.show({ tone: 'info', text: 'Copiato', duration: 3000 });
		deck.show({ tone: 'info', text: 'Copiato', duration: 3000 });
		assert.equal(deck.entries.length, 1);
	});

	it('troppi esiti insieme: esce il piu\' vecchio, mai un errore che resta', () => {
		const deck = new NoticeDeckStore();
		deck.show({ tone: 'error', text: 'errore' });
		for (let index = 0; index < 8; index++) deck.show({ tone: 'info', text: `esito ${index}`, duration: 3000 });
		const texts = deck.entries.map((entry) => entry.text);
		assert.equal(texts.length, 7);
		assert.equal(texts[0], 'errore');
		assert.equal(texts[1], 'esito 2');
	});

	it('un avviso chiuso avvisa chi lo tiene e un aggiornamento non lo riapre', () => {
		const deck = new NoticeDeckStore();
		let closed = 0;
		const id = deck.show({ tone: 'warn', text: 'stato', onClose: () => closed++ });
		deck.close(id);
		deck.close(id);
		deck.replace(id, { tone: 'warn', text: 'stato aggiornato' });
		assert.equal(closed, 1);
		assert.equal(deck.entries.length, 0);
	});
});
