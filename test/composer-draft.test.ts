/**
 * Deposito della bozza del composer per corsia: il testo scritto e non
 * inviato deve sopravvivere allo smontaggio della chat (passaggio GUI ->
 * Terminale) e tornare al ritorno; la bozza consumata non deve tornare.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	MAX_COMPOSER_DRAFTS,
	composerDraft,
	forgetComposerDraft,
	rememberComposerDraft
} from '../src/lib/agent/composerDraft.ts';
import { parsePlainTextToSegments, segmentsToWireText } from '../src/lib/agent/composerDoc.ts';

describe('Composer: deposito della bozza', () => {
	it('conserva il testo per corsia e non lo mescola con altre', () => {
		rememberComposerDraft('prova:bozza:a', 'prima riga\nseconda riga');
		rememberComposerDraft('prova:bozza:b', 'altra corsia');
		assert.equal(composerDraft('prova:bozza:a'), 'prima riga\nseconda riga');
		assert.equal(composerDraft('prova:bozza:b'), 'altra corsia');
		assert.equal(composerDraft('prova:bozza:mancante'), null);
	});

	it('una bozza vuota cancella la voce invece di lasciare una stringa vuota', () => {
		rememberComposerDraft('prova:bozza:vuota', 'testo');
		rememberComposerDraft('prova:bozza:vuota', '');
		assert.equal(composerDraft('prova:bozza:vuota'), null);
	});

	it('dimenticare una bozza consumata non tocca le altre', () => {
		rememberComposerDraft('prova:bozza:inviata', 'ciao');
		rememberComposerDraft('prova:bozza:resta', 'resta');
		forgetComposerDraft('prova:bozza:inviata');
		assert.equal(composerDraft('prova:bozza:inviata'), null);
		assert.equal(composerDraft('prova:bozza:resta'), 'resta');
	});

	it('la voce riscritta resta e la meno usata esce al limite', () => {
		rememberComposerDraft('prova:lru:0', 'zero');
		for (let i = 1; i < MAX_COMPOSER_DRAFTS; i++) {
			rememberComposerDraft(`prova:lru:${i}`, `testo ${i}`);
		}
		// La 0 e' la piu' vecchia: riscriverla la rende la piu' recente.
		rememberComposerDraft('prova:lru:0', 'zero aggiornata');
		rememberComposerDraft('prova:lru:nuova', 'nuova');
		assert.equal(composerDraft('prova:lru:0'), 'zero aggiornata');
		assert.equal(composerDraft('prova:lru:1'), null);
		assert.equal(composerDraft('prova:lru:nuova'), 'nuova');
	});

	it('il testo conservato ripristina gli stessi badge al ritorno', () => {
		const wire = segmentsToWireText([
			{ t: 'cmd', name: 'compact' },
			{ t: 'text', s: ' tieni ' },
			{ t: 'file', path: 'Documenti UMA/modulo.pdf' }
		]);
		rememberComposerDraft('prova:badge', wire);
		const saved = composerDraft('prova:badge');
		assert.ok(saved);
		assert.equal(segmentsToWireText(parsePlainTextToSegments(saved)), wire);
	});
});
