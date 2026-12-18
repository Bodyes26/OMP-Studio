/**
 * R-MI-22, regola F25: quando due copie dello stesso progetto divergono.
 * L'avviso sopra il composer dipende da questa regola: un falso positivo lo
 * mostra a chi ha solo una copia da aggiornare, un falso negativo nasconde due
 * codici diversi.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { copyStripVisible, divergenceReasons, divergenceSignature, inUseCopy, nextOnlineCopy, startupRemoteLane, tileCopy, type CopyGitState, type CopyStripState } from '../src/lib/stores/projectCopies.ts';

describe('Ripresa all’avvio (R-MI-91)', () => {
	const main = { projectId: 'p', laneId: 'main', agentState: 'working', attention: false, headsUp: null, turn: 1 } as const;
	const work = { ...main, laneId: 'fix', attention: true };
	const sessions = [main, work].map(({ projectId, laneId }) => ({ projectId, laneId, rpcId: 7, sessionId: laneId }));
	const visible = () => true;

	it('aspetta il riepilogo e apre la corsia che chiede una risposta prima della principale al lavoro', () => {
		assert.equal(startupRemoteLane({ sessions: [] }, 'p', visible), undefined);
		const host = { sessions, laneStates: [main, work] };
		assert.equal(startupRemoteLane(host, 'p', visible), 'fix');
		assert.equal(startupRemoteLane(host, 'p', id => id !== 'fix'), 'main');
		assert.equal(startupRemoteLane(host, 'other', visible), undefined);
	});

	it('ignora cache, sessioni disconnesse e turni conclusi', () => {
		assert.equal(startupRemoteLane({ sessions: [], laneStates: [main] }, 'p', visible), undefined);
		assert.equal(startupRemoteLane({ sessions: [{ ...sessions[0], rpcId: null }], laneStates: [main] }, 'p', visible), undefined);
		assert.equal(startupRemoteLane({ sessions, laneStates: [{ ...main, agentState: 'finished' }] }, 'p', visible), undefined);
	});
});

const copy = (over: Partial<CopyGitState> = {}): CopyGitState => ({
	branch: 'main',
	head: 'a1',
	changedFiles: 0,
	...over
});

describe('Copie divergenti (F25)', () => {
	it('una copia soltanto indietro non diverge: si sincronizza', () => {
		assert.deepEqual(divergenceReasons([copy(), copy({ head: 'b2' })], []), []);
	});

	it('branch diverse sulle due macchine non sono una divergenza', () => {
		assert.deepEqual(divergenceReasons([copy(), copy({ branch: 'redesign' })], []), []);
	});

	it('commit propri su entrambe le copie', () => {
		assert.deepEqual(divergenceReasons([copy(), copy({ head: 'b2' })], ['main']), ['commits']);
	});

	it('una sola copia con modifiche non committate non basta', () => {
		assert.deepEqual(divergenceReasons([copy({ changedFiles: 4 }), copy()], []), []);
	});

	it('modifiche non committate su due copie, anche se non quella in uso', () => {
		assert.deepEqual(divergenceReasons([copy(), copy({ changedFiles: 1 }), copy({ changedFiles: 3 })], []), ['uncommitted']);
	});

	it('branch che differiscono solo per maiuscole sono una divergenza (R-MI-35)', () => {
		const conflict = [{ branch: 'Feature', other: 'feature' }];
		assert.deepEqual(divergenceReasons([copy(), copy()], [], conflict), ['case']);
		assert.notEqual(divergenceSignature([copy(), copy()], []), divergenceSignature([copy(), copy()], [], conflict));
	});

	it('l impronta cambia quando cambia lo stato di una copia o una branch diverge', () => {
		const before = divergenceSignature([copy(), copy({ changedFiles: 2 })], []);
		assert.equal(before, divergenceSignature([copy(), copy({ changedFiles: 2 })], []));
		assert.notEqual(before, divergenceSignature([copy(), copy({ changedFiles: 3 })], []));
		assert.notEqual(before, divergenceSignature([copy(), copy({ changedFiles: 2 })], ['main']));
	});
});

describe('Striscia delle copie sopra il composer (R-MI-93)', () => {
	const base = (over: Partial<CopyStripState> = {}): CopyStripState => ({
		realDivergence: false,
		pending: false,
		uncommitted: false,
		checking: false,
		syncPending: false,
		sessionWorking: false,
		newSession: false,
		...over
	});

	it('resta nascosta durante il sync automatico, anche con una divergenza o in controllo', () => {
		for (const state of [
			base({ realDivergence: true, syncPending: true }),
			base({ pending: true, syncPending: true }),
			base({ uncommitted: true, newSession: true, syncPending: true }),
			base({ checking: true, syncPending: true })
		]) {
			assert.equal(copyStripVisible(state), false);
		}
	});

	it('resta nascosta mentre una sessione lavora su una qualunque copia', () => {
		for (const state of [
			base({ realDivergence: true, sessionWorking: true }),
			base({ pending: true, sessionWorking: true }),
			base({ uncommitted: true, newSession: true, sessionWorking: true }),
			base({ checking: true, sessionWorking: true })
		]) {
			assert.equal(copyStripVisible(state), false);
		}
	});

	it('divergenza vera e copie in attesa restano segnalate a sessioni ferme', () => {
		assert.equal(copyStripVisible(base({ realDivergence: true })), true);
		assert.equal(copyStripVisible(base({ pending: true })), true);
		assert.equal(copyStripVisible(base({ realDivergence: true, uncommitted: true })), true);
		// Il controllo in lettura resta visibile finche' i dati non sono noti.
		assert.equal(copyStripVisible(base({ checking: true })), true);
	});

	it('le modifiche non committate da una sessione finita compaiono solo in una nuova sessione', () => {
		assert.equal(copyStripVisible(base({ uncommitted: true, newSession: true })), true);
		assert.equal(copyStripVisible(base({ uncommitted: true, newSession: false })), false);
	});

	it('cambia risposta appena il sync o la sessione finiscono', () => {
		const busySync = base({ realDivergence: true, syncPending: true });
		assert.equal(copyStripVisible(busySync), false);
		assert.equal(copyStripVisible({ ...busySync, syncPending: false }), true);
		const working = base({ realDivergence: true, sessionWorking: true });
		assert.equal(copyStripVisible(working), false);
		assert.equal(copyStripVisible({ ...working, sessionWorking: false }), true);
	});
});

describe('Copia in uso (F18)', () => {
	it('è l ultima usata; a parità resta la prima', () => {
		const a = { id: 'a', lastOpened: 5 };
		const b = { id: 'b', lastOpened: 9 };
		const c = { id: 'c', lastOpened: 9 };
		assert.equal(inUseCopy([a, b, c])?.id, 'b');
		assert.equal(inUseCopy([]), undefined);
	});
});

describe('Copia aperta dalla tessera (R-MI-24)', () => {
	const windows = { id: 'win', lastOpened: 9, waiting: false };
	const mac = { id: 'mac', lastOpened: 5, waiting: true };
	const linux = { id: 'linux', lastOpened: 7, waiting: true };
	const waiting = (copy: { waiting: boolean }) => copy.waiting;

	it('la copia che aspetta una risposta vince sull ultima usata', () => {
		assert.equal(tileCopy([windows, mac], waiting)?.id, 'mac');
	});

	it('fra più copie in attesa, l ultima usata', () => {
		assert.equal(tileCopy([windows, mac, linux], waiting)?.id, 'linux');
	});

	it('senza attese, l ultima usata (F18)', () => {
		assert.equal(tileCopy([windows, { ...mac, waiting: false }], waiting)?.id, 'win');
	});
});

describe('Cambio macchina da tastiera (R-MI-25)', () => {
	const copies = [
		{ id: 'win', online: true },
		{ id: 'mac', online: false },
		{ id: 'linux', online: true }
	];

	it('salta le macchine spente in entrambe le direzioni, in giro', () => {
		assert.equal(nextOnlineCopy(copies, 0, 1)?.id, 'linux');
		assert.equal(nextOnlineCopy(copies, 2, 1)?.id, 'win');
		assert.equal(nextOnlineCopy(copies, 0, -1)?.id, 'linux');
	});

	it('nessun cambio se non c è un altra copia in linea', () => {
		assert.equal(nextOnlineCopy(copies.slice(0, 2), 0, 1), undefined);
		assert.equal(nextOnlineCopy(copies.slice(0, 1), 0, 1), undefined);
	});
});
