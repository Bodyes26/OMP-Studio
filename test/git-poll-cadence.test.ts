/**
 * PF-G2 / PERF-015: i poll Git sono un controllo di sicurezza ogni cinque
 * minuti, non il modo normale di accorgersi dei cambiamenti. Il test usa un
 * orologio finto: se qualcuno riporta l'intervallo a 15 secondi (o aggiunge un
 * tick al rientro a fuoco dentro il cooldown) fallisce.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	GIT_SAFETY_INTERVAL_MS,
	createGitSafetyPoller,
	gitStateKey,
	planGitSafetyCheck,
	WATCH_RETRY_MAX_MS,
	WATCH_RETRY_MIN_MS,
	WatchBackoff,
	type GitSafetyClock
} from '../src/lib/stores/gitPoll.ts';

/** Orologio finto: i timer si fanno scattare a mano, il tempo lo decide il test. */
function fakeClock() {
	let now = 0;
	let sequence = 0;
	const timers = new Map<number, { at: number; handler: () => void }>();
	let hidden = false;

	const clock: GitSafetyClock = {
		setTimeout: (handler, delayMs) => {
			const id = ++sequence;
			timers.set(id, { at: now + delayMs, handler });
			return id;
		},
		clearTimeout: (id) => {
			timers.delete(id);
		},
		now: () => now,
		isHidden: () => hidden
	};

	return {
		clock,
		timers,
		advance(ms: number) {
			const target = now + ms;
			for (;;) {
				let next: { id: number; at: number; handler: () => void } | null = null;
				for (const [id, timer] of timers) {
					if (timer.at > target) continue;
					if (!next || timer.at < next.at) next = { id, ...timer };
				}
				if (!next) break;
				timers.delete(next.id);
				now = Math.max(now, next.at);
				next.handler();
			}
			now = target;
		},
		setHidden(value: boolean) {
			hidden = value;
		},
	};
}

describe('Ritmo del controllo di sicurezza Git (PF-G2)', () => {
	it('ogni cinque minuti: niente prima, un giro alla scadenza, poi di nuovo silenzio', () => {
		const clock = fakeClock();
		const runs: string[] = [];
		const poller = createGitSafetyPoller({
			clock: clock.clock,
			run: (reason) => runs.push(reason)
		});

		assert.equal(GIT_SAFETY_INTERVAL_MS, 5 * 60_000);
		assert.equal(poller.nextDelayMs(), 5 * 60_000);

		clock.advance(15_000);
		assert.deepEqual(runs, [], 'a 15 secondi non gira: era il vecchio intervallo');
		clock.advance(60_000);
		assert.deepEqual(runs, [], 'a un minuto e quindici secondi ancora niente');

		clock.advance(5 * 60_000 - 75_000);
		assert.deepEqual(runs, ['interval'], 'alla scadenza dei cinque minuti gira una volta');

		clock.advance(4 * 60_000);
		assert.deepEqual(runs, ['interval'], 'quattro minuti dopo non ha ancora rigirato');
		clock.advance(60_000);
		assert.deepEqual(runs, ['interval', 'interval']);

		poller.stop();
		clock.advance(10 * 60_000);
		assert.equal(runs.length, 2, 'fermato non gira piu');
	});

	it('al rientro a fuoco: subito se e passato il cooldown, altrimenti al prossimo giro', () => {
		const clock = fakeClock();
		const runs: string[] = [];
		const poller = createGitSafetyPoller({ clock: clock.clock, run: (reason) => runs.push(reason) });

		// Dentro il cooldown di 5 s dall'avvio: niente lettura immediata.
		clock.advance(2_000);
		poller.notifyFocus();
		assert.deepEqual(runs, []);
		assert.equal(poller.nextDelayMs(), 5 * 60_000, 'il rientro ravvicinato non accorcia il giro');

		// Dopo il cooldown il fuoco provoca un solo controllo, e riparte il ritmo.
		clock.advance(10_000);
		poller.notifyFocus();
		assert.deepEqual(runs, ['focus']);
		assert.equal(poller.nextDelayMs(), 5 * 60_000);

		poller.notifyFocus();
		assert.deepEqual(runs, ['focus'], 'un secondo fuoco dentro il cooldown non ripete');
		poller.stop();
	});

	it('finestra nascosta: nessun tick, e al ritorno un controllo se il dato e vecchio', () => {
		const clock = fakeClock();
		const runs: string[] = [];
		const poller = createGitSafetyPoller({ clock: clock.clock, run: (reason) => runs.push(reason) });

		clock.setHidden(true);
		poller.notifyVisibility();
		assert.equal(poller.nextDelayMs(), null, 'da nascosta non resta un timer acceso');
		clock.advance(10 * 60_000);
		assert.deepEqual(runs, []);

		clock.setHidden(false);
		poller.notifyVisibility();
		assert.deepEqual(runs, ['focus'], 'al ritorno il dato vecchio si rilegge subito');

		clock.setHidden(true);
		clock.advance(30 * 60_000);
		assert.equal(runs.length, 1, 'nessun tick mentre era nascosta');
		poller.stop();
	});
});

describe('Chiave dello stato Git per macchina e percorso (P0-5)', () => {
	it('lo stesso percorso su due macchine sono due stati distinti', () => {
		const path = '/Users/m/source/repos/OMP-Studio';
		assert.notEqual(gitStateKey('mac-1', path), gitStateKey('pc-2', path));
		assert.equal(gitStateKey('mac-1', path), gitStateKey('mac-1', path));
	});

	it('separatori, cassa e slash finali non creano doppioni', () => {
		assert.equal(gitStateKey('pc-2', 'C:\\Source\\Sito\\'), gitStateKey('pc-2', 'c:/source/sito'));
		assert.equal(gitStateKey('pc-2', 'C:\\Source\\Sito'), gitStateKey('pc-2', 'c:/source/sito'));
	});
});

describe('Quali progetti si rileggono e quali solo con l impronta (PF-G2)', () => {
	it('attivo riletto, gli altri confrontati, Laboratorio e carte senza cartella esclusi', () => {
		const plan = planGitSafetyCheck(
			[
				{ id: 'attivo', lab: false, workspacePath: '/dev/a' },
				{ id: 'altro', lab: false, workspacePath: '/dev/b' },
				{ id: 'corsia', lab: false, workspacePath: '/dev/b/.omp-wt-1' },
				{ id: 'lab', lab: true, workspacePath: '/dev/lab' },
				{ id: 'senza', lab: false, workspacePath: null }
			],
			'attivo'
		);
		assert.deepEqual(plan.full, ['attivo']);
		assert.deepEqual(plan.fingerprint, ['altro', 'corsia']);
	});

	it('senza progetto attivo nessuno si rilegge: tutti passano dall impronta', () => {
		const plan = planGitSafetyCheck([{ id: 'uno', lab: false, workspacePath: '/dev/a' }], null);
		assert.deepEqual(plan.full, []);
		assert.deepEqual(plan.fingerprint, ['uno']);
	});
});

describe('Nuovi tentativi del watcher Git (RV11-05)', () => {
	it('dopo un errore il watcher si ritenta solo alle scadenze, con attesa crescente', () => {
		let now = 0;
		const backoff = new WatchBackoff(() => now);
		const attempts: number[] = [];
		// Una lettura ogni secondo per un'ora: prima ogni lettura riprovava.
		for (now = 0; now <= 60 * 60_000; now += 1_000) {
			if (!backoff.canTry('repo')) continue;
			attempts.push(now);
			backoff.failed('repo');
		}
		const gaps = attempts.slice(1).map((at, index) => at - attempts[index]);
		assert.equal(gaps[0], WATCH_RETRY_MIN_MS);
		assert.ok(gaps.every((gap, index) => index === 0 || gap >= gaps[index - 1]), gaps.join(','));
		assert.ok(gaps.every((gap) => gap <= WATCH_RETRY_MAX_MS));
		assert.ok(attempts.length < 25, `${attempts.length} tentativi in un'ora`);
		// Un successo azzera l'attesa: un errore nuovo riparte da 5 s.
		backoff.succeeded('repo');
		assert.ok(backoff.canTry('repo'));
		backoff.failed('repo');
		now += WATCH_RETRY_MIN_MS;
		assert.ok(backoff.canTry('repo'));
	});
});
