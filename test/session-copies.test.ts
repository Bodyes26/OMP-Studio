/**
 * R-MI-12 / F19: lo storico sessioni di un progetto condiviso è un elenco
 * unico, con il badge della macchina su ogni riga.
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyHostSessionsSignature,
	cachedSessionCopies,
	forgetSessionCopies,
	hostSessionsSignature,
	mergeSessionCopies,
	needsMachineBadge,
	reachableCopies,
	rememberSessionCopies,
	sessionCopyCacheSize,
	SESSION_COPY_FRESH_MS,
	type SessionCopy
} from '../src/lib/agent/sessionCopies.ts';

const mac: SessionCopy = { machineId: 'mac', name: 'MacBook Air', projectPath: '/Users/other/dev/repo', online: true };
const pc: SessionCopy = { machineId: 'local', name: 'PIE-CN-LTC13', projectPath: 'C:\\Users\\other\\repo', online: true };

describe('Storico sessioni unificato (F19)', () => {
	it('unisce le sessioni delle due macchine in un elenco solo', () => {
		const merged = mergeSessionCopies([
			{ copy: mac, entry: { id: 'a', created_at: 100 } },
			{ copy: pc, entry: { id: 'b', created_at: 200 } }
		]);
		assert.deepEqual(merged.map((m) => m.entry.id), ['b', 'a'], 'dalla piu recente');
	});

	it('ogni riga porta la macchina che la possiede', () => {
		const merged = mergeSessionCopies([{ copy: mac, entry: { id: 'a', created_at: 100 } }]);
		assert.equal(merged[0].machineId, 'mac');
		assert.equal(merged[0].machineName, 'MacBook Air');
	});

	it('lo stesso id su due macchine resta due sessioni', () => {
		const merged = mergeSessionCopies([
			{ copy: mac, entry: { id: 'uguale', created_at: 100 } },
			{ copy: pc, entry: { id: 'uguale', created_at: 100 } }
		]);
		assert.equal(merged.length, 2, 'stesso id su istanze diverse non e la stessa conversazione');
	});

	it('a pari istante l ordine e stabile per macchina e id', () => {
		const merged = mergeSessionCopies([
			{ copy: pc, entry: { id: 'x', created_at: 100 } },
			{ copy: mac, entry: { id: 'y', created_at: 100 } }
		]);
		assert.deepEqual(merged.map((m) => m.entry.id), ['y', 'x'], 'MacBook Air prima di PIE-CN-LTC13');
	});

	it('una copia ripetuta non duplica le righe', () => {
		const merged = mergeSessionCopies([
			{ copy: mac, entry: { id: 'a', created_at: 100 } },
			{ copy: mac, entry: { id: 'a', created_at: 100 } }
		]);
		assert.equal(merged.length, 1);
	});
});

describe('Badge e copie interrogate', () => {
	it('il badge serve solo con piu di una copia', () => {
		assert.equal(needsMachineBadge([mac]), false);
		assert.equal(needsMachineBadge([mac, pc]), true);
	});

	it('le copie spente non si interrogano', () => {
		const offline: SessionCopy = { ...mac, online: false };
		assert.deepEqual(reachableCopies([offline, pc]).map((c) => c.machineId), ['local']);
	});
});

/**
 * PF-L6: lo storico non rilegge l'elenco remoto a ogni apertura. Lo specchio
 * vale finche' resta fresco e finche' lo snapshot dell'altra macchina non dice
 * che le sue sessioni aperte sono cambiate; la lettura completa resta il
 * ripiego, quindi un evento perso non lascia lo storico sbagliato per sempre.
 */
describe('Specchio dell elenco remoto (PF-L6)', () => {
	beforeEach(() => {
		forgetSessionCopies();
	});

	it('la prima apertura legge, la seconda usa lo specchio', () => {
		assert.equal(cachedSessionCopies('mac', '/Users/other/dev/repo', 1_000), null);
		rememberSessionCopies('mac', '/Users/other/dev/repo', [{ id: 'a' }], 1_000);
		assert.deepEqual(cachedSessionCopies('mac', '/Users/other/dev/repo', 2_000), [{ id: 'a' }]);
	});

	it('lo specchio scade: dopo la soglia si rilegge', () => {
		rememberSessionCopies('mac', '/Users/other/dev/repo', [{ id: 'a' }], 1_000);
		const fresh = 1_000 + SESSION_COPY_FRESH_MS;
		assert.notEqual(cachedSessionCopies('mac', '/Users/other/dev/repo', fresh), null);
		assert.equal(cachedSessionCopies('mac', '/Users/other/dev/repo', fresh + 1), null);
	});

	it('il percorso non distingue maiuscole ma la macchina si', () => {
		rememberSessionCopies('mac', 'C:\\Users\\Other\\Repo', [{ id: 'a' }], 1_000);
		assert.notEqual(cachedSessionCopies('mac', 'c:\\users\\other\\repo', 1_100), null);
		assert.equal(cachedSessionCopies('pc', 'c:\\users\\other\\repo', 1_100), null, 'stesso percorso su un altra macchina e un altra copia');
	});

	it('una sessione nuova nello snapshot dell host invalida quella macchina', () => {
		rememberSessionCopies('mac', '/Users/other/dev/repo', [{ id: 'a' }], 1_000);
		// Prima firma: nessuna invalidazione (la macchina non e' mai stata vista).
		assert.equal(applyHostSessionsSignature('mac', hostSessionsSignature([{ sessionId: 'a' }])), true);
		rememberSessionCopies('mac', '/Users/other/dev/repo', [{ id: 'a' }], 1_100);
		// Stessa firma: lo specchio resta valido.
		assert.equal(applyHostSessionsSignature('mac', hostSessionsSignature([{ sessionId: 'a' }])), false);
		assert.notEqual(cachedSessionCopies('mac', '/Users/other/dev/repo', 1_200), null);
		// Chat nuova sull'altra macchina: la prossima apertura rilegge.
		assert.equal(applyHostSessionsSignature('mac', hostSessionsSignature([{ sessionId: 'a' }, { sessionId: 'b' }])), true);
		assert.equal(cachedSessionCopies('mac', '/Users/other/dev/repo', 1_200), null);
	});

	it('dimenticare una macchina non tocca le altre', () => {
		rememberSessionCopies('mac', '/Users/other/dev/repo', [{ id: 'a' }], 1_000);
		rememberSessionCopies('pc', 'C:\\Users\\other\\repo', [{ id: 'b' }], 1_000);
		forgetSessionCopies('mac');
		assert.equal(cachedSessionCopies('mac', '/Users/other/dev/repo', 1_100), null);
		assert.notEqual(cachedSessionCopies('pc', 'C:\\Users\\other\\repo', 1_100), null);
		forgetSessionCopies();
		assert.equal(sessionCopyCacheSize(), 0);
	});
});
