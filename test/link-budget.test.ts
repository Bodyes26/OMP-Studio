/**
 * PERF-004, PF-L2/PF-L3 (budget delle richieste del collegamento a Studio
 * fermo, PERF-015).
 *
 * Il test guida il **motore di produzione** (`CopySyncEngine`, quello che
 * `copySyncStore` usa, con il suo `CopySyncScheduler`) con un orologio finto e
 * conta **ogni** chiamata al confine IPC: cime (`copy_sync_heads`), riepiloghi
 * (`git_state_snapshot` / `git_upstream_status`), giri `copy_sync` e i loro
 * nuovi tentativi. L'effetto della pagina e' simulato nel caso peggiore: a ogni
 * passo richiama `syncIfChanged` per tutte le coppie, come quando lo stato Git
 * si rilegge di continuo durante un turno.
 *
 * Il battito e' escluso: e' un messaggio del protocollo (`Ping`/`PingHeads`),
 * non un comando del catalogo (PERF-004, «battito escluso»). Le sue impronte
 * a riposo non cambiano (test Rust `a_rotating_window_does_not_look_like_a_change`).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	CopySyncScheduler,
	copyStripRefreshDue,
	FULL_CHECK_MS,
	fullCheckIntervalMs,
	type CadenceTimers,
	TICK_MS
} from '../src/lib/stores/copySyncCadence.ts';
import {
	CopySyncEngine,
	type EngineReport
} from '../src/lib/stores/copySyncEngine.ts';
import { createGitSafetyPoller, GitSafetyRound } from '../src/lib/stores/gitPoll.ts';

/** Budget di PERF-004: richieste al minuto per macchina, battito escluso. */
const BUDGET_PER_MINUTE = 0.2;
const T0 = 1_700_000_000_000;

it('la striscia non interroga le copie a ogni riepilogo di 30 s (PERF-004)', () => {
	for (const announced of [true, false]) {
		let last = T0;
		let calls = 0;
		for (let now = T0 + 30_000; now <= T0 + 3_600_000; now += 30_000) {
			if (!copyStripRefreshDue(now - last, announced)) continue;
			last = now;
			calls++;
		}
		if (announced) assert.ok(calls > 0 && calls <= 12, 'solo rete di sicurezza');
		else assert.equal(calls, 60, 'senza annunci resta il recupero al minuto');
	}
});

/** Orologio finto: i timer scattano solo quando il test avanza il tempo. */
class FakeClock implements CadenceTimers {
	now = T0;
	private next = 1;
	private jobs = new Map<number, { at: number; handler: () => void }>();

	setTimeout(handler: () => void, ms: number): number {
		const id = this.next++;
		this.jobs.set(id, { at: this.now + ms, handler });
		return id;
	}

	clearTimeout(id: number): void {
		this.jobs.delete(id);
	}

	/**
	 * Avanza di `ms`, eseguendo i timer in ordine e lasciando girare le
	 * promesse fra un timer e l'altro (`setImmediate` non aspetta tempo vero).
	 */
	async advance(ms: number, onStep?: () => void): Promise<void> {
		const target = this.now + ms;
		for (;;) {
			await settle();
			const due = [...this.jobs.entries()]
				.filter(([, job]) => job.at <= target)
				.sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
			if (!due) break;
			this.jobs.delete(due[0]);
			this.now = due[1].at;
			due[1].handler();
			onStep?.();
		}
		this.now = target;
		await settle();
	}
}

async function settle(): Promise<void> {
	for (let round = 0; round < 5; round++) await new Promise<void>((resolve) => setImmediate(resolve));
}

interface Pair {
	key: string;
	machine: string;
	local: string;
	remote: string;
}

interface Scenario {
	projectsPerMachine?: number;
	machines?: string[];
	announces?: boolean;
	/** Esito di `copy_sync` per coppia (default: tutto allineato). */
	report?: (pair: Pair) => EngineReport;
	/** Un gesto aspetta queste macchine fino a quell'istante. */
	gestureUntil?: number;
	/** Schedulatore alternativo, per installare un poll sbagliato. */
	scheduler?: (engine: CopySyncEngine<Pair, EngineReport>) => CopySyncScheduler;
}

interface Harness {
	engine: CopySyncEngine<Pair, EngineReport>;
	clock: FakeClock;
	pairs: Pair[];
	/** Chiamate IPC per macchina e per comando. */
	calls: Array<{ machine: string; command: string; at: number }>;
	perMachine(from?: number): Map<string, number>;
	effect(): void;
}

function harness(scenario: Scenario = {}): Harness {
	const clock = new FakeClock();
	const machines = scenario.machines ?? ['pc'];
	const pairs: Pair[] = [];
	for (const machine of machines) {
		for (let index = 0; index < (scenario.projectsPerMachine ?? 1); index++) {
			pairs.push({ key: `p${index}|${machine}`, machine, local: `/l/p${index}`, remote: `/r/p${index}` });
		}
	}
	const calls: Harness['calls'] = [];
	const engine = new CopySyncEngine<Pair, EngineReport>(
		{
			invoke: async <T,>(command: string, args: Record<string, unknown>, options: { machine?: string }) => {
				const machine = options.machine ?? String(args.machine ?? 'local');
				calls.push({ machine, command, at: clock.now });
				if (command === 'copy_sync_heads') return { branches: [{ name: 'main', commit: 'a1' }] } as T;
				if (command === 'copy_sync') {
					const pair = pairs.find((candidate) => candidate.local === args.projectPath && candidate.machine === machine);
					return (scenario.report?.(pair as Pair) ?? { branches: [{ state: 'equal', reason: null }] }) as T;
				}
				return {} as T;
			},
			timers: clock,
			now: () => clock.now,
			enabled: () => true,
			pairs: () => pairs,
			machineOf: (pair) => pair.machine,
			localPath: (pair) => pair.local,
			remotePath: (pair) => pair.remote,
			pathKey: (path) => path.toLowerCase(),
			// Nulla cambia: Studio e' fermo.
			signature: () => 'stabile',
			busyPaths: () => [],
			heldByGesture: () => clock.now < (scenario.gestureUntil ?? 0),
			announces: () => scenario.announces ?? true,
			isVisible: () => true,
			applyPeerSummary: () => {},
			loadUpstreamStatus: async (path, machine) => {
				calls.push({ machine, command: 'git_upstream_status', at: clock.now });
				void path;
			},
			onRoundStart: () => {},
			onRoundEnd: () => {},
			onReport: () => {},
			describeError: (error) => String(error),
			announceFailure: () => {}
		},
		scenario.scheduler
	);
	return {
		engine,
		clock,
		pairs,
		calls,
		perMachine(from = 0) {
			const counts = new Map<string, number>();
			for (const call of calls) {
				if (call.at < from) continue;
				counts.set(call.machine, (counts.get(call.machine) ?? 0) + 1);
			}
			return counts;
		},
		effect() {
			for (const pair of pairs) engine.syncIfChanged(pair, 'stabile');
		}
	};
}

/**
 * Un'ora di quiete dopo l'avvio: la prima ora parte dopo la riconciliazione
 * d'avvio (una lettura e un giro per coppia, che non sono poll). L'effetto
 * della pagina gira a ogni passo, nel caso peggiore.
 */
async function idleHour(app: Harness): Promise<Map<string, number>> {
	app.engine.start();
	app.effect();
	await app.clock.advance(2 * 60_000, () => app.effect());
	const from = app.clock.now;
	await app.clock.advance(60 * 60_000, () => app.effect());
	app.engine.stop();
	return app.perMachine(from);
}

function assertWithinBudget(counts: Map<string, number>, machines: string[], label: string): void {
	for (const machine of machines) {
		const calls = counts.get(machine) ?? 0;
		assert.ok(
			calls / 60 <= BUDGET_PER_MINUTE + 1e-9,
			`${label}, ${machine}: ${calls} richieste in un'ora (${(calls / 60).toFixed(3)}/min)`
		);
	}
}

describe('Budget delle richieste del collegamento a riposo (PERF-004)', () => {
	it('con gli annunci un\u2019ora di quiete sta nel budget, per 1, 2, 5 e 12 progetti', async () => {
		for (const projects of [1, 2, 5, 12]) {
			const app = harness({ projectsPerMachine: projects });
			assertWithinBudget(await idleHour(app), ['pc'], `${projects} progetti`);
			// Il controllo completo resta: non si e' solo spento tutto.
			const heads = app.calls.filter((call) => call.command === 'copy_sync_heads').length;
			assert.ok(heads >= projects * 2, `${projects} progetti: avvio e controllo completo leggono le cime`);
		}
	});

	it('due macchine con due progetti ciascuna si contano separatamente', async () => {
		const app = harness({ projectsPerMachine: 2, machines: ['pc', 'mac'] });
		assertWithinBudget(await idleHour(app), ['pc', 'mac'], 'due macchine');
	});

	it('una copia ferma per sempre (HEAD staccato) non ritenta a vuoto', async () => {
		// A del riesame: un ramo in attesa per un motivo che il tempo non
		// risolve aspetta un cambio d'impronta, non un giro ogni 15 s.
		const app = harness({
			projectsPerMachine: 2,
			report: (pair) => pair.key.startsWith('p0')
				? { branches: [{ state: 'pending', reason: 'detached' }] }
				: { branches: [{ state: 'equal', reason: null }] }
		});
		const counts = await idleHour(app);
		assertWithinBudget(counts, ['pc'], 'HEAD staccato');
		const rounds = app.calls.filter((call) => call.command === 'copy_sync').length;
		assert.equal(rounds, 2, 'solo il giro d\u2019avvio per coppia');
	});

	it('una cartella occupata ritenta con attesa crescente, non ogni 15 s', async () => {
		const app = harness({
			projectsPerMachine: 1,
			report: () => ({ branches: [{ state: 'pending', reason: 'busy' }] })
		});
		app.engine.start();
		app.effect();
		await app.clock.advance(60 * 60_000, () => app.effect());
		app.engine.stop();
		const rounds = app.calls.filter((call) => call.command === 'copy_sync').map((call) => call.at - T0);
		const gaps = rounds.slice(1).map((at, index) => at - rounds[index]);
		// 15 s, 30 s, 1 min, 2 min, 4 min, poi il tetto di 5 min.
		assert.deepEqual(gaps.slice(0, 5), [15_000, 30_000, 60_000, 120_000, 240_000]);
		assert.ok(gaps.slice(5).every((gap) => gap === 300_000), gaps.join(','));
	});

	it('oltre 64 repository nessuna lettura in piu\u2019 a riposo (69 progetti)', async () => {
		// La finestra del battito ruota sull'host (test Rust): qui, lato
		// finestra, 69 coppie a riposo restano nel budget.
		const app = harness({ projectsPerMachine: 69 });
		app.engine.start();
		app.effect();
		await app.clock.advance(2 * 60_000);
		const from = app.clock.now;
		await app.clock.advance(fullCheckIntervalMs(69) + 60_000, () => app.effect());
		app.engine.stop();
		const calls = app.perMachine(from).get('pc') ?? 0;
		const minutes = (fullCheckIntervalMs(69) + 60_000) / 60_000;
		assert.ok(calls / minutes <= BUDGET_PER_MINUTE + 1e-9, `${calls} in ${minutes} min`);
	});

	it('un gesto lungo rinvia le letture al massimo sei volte, poi legge una volta sola', async () => {
		const app = harness({ projectsPerMachine: 1, gestureUntil: T0 + 30 * 60_000 });
		app.engine.start();
		// Un annuncio durante il gesto.
		app.engine.peerGitState('pc', '/r/p0');
		await app.clock.advance(10_000);
		const reads = app.calls.filter((call) => call.command === 'copy_sync_heads');
		assert.equal(reads.length, 1, 'rinvii limitati, poi una lettura di fondo');
		assert.equal(reads[0].at - T0, 6_000);
		// Un secondo annuncio riparte da zero rinvii: la voce e' stata tolta.
		app.engine.peerGitState('pc', '/r/p0');
		await app.clock.advance(3_000);
		assert.equal(app.calls.filter((call) => call.command === 'copy_sync_heads').length, 1, 'di nuovo in attesa del gesto');
		app.engine.stop();
	});

	it('la cadenza di oggi resta con l interruttore o una gemella vecchia', async () => {
		// D-P5 e R-MI-10: senza annunci torna il poll di dieci secondi, e il
		// riepilogo e' `git_upstream_status`, mai `git_state_snapshot`.
		const app = harness({ announces: false });
		app.engine.start();
		await app.clock.advance(10 * 60_000);
		app.engine.stop();
		const heads = app.calls.filter((call) => call.command === 'copy_sync_heads').length;
		assert.equal(heads, (10 * 60_000) / TICK_MS);
		assert.equal(app.calls.filter((call) => call.command === 'git_state_snapshot').length, 0);
		assert.ok(app.calls.some((call) => call.command === 'git_upstream_status'), 'prima lettura delle cime: stato di oggi');
	});

	it('un poll aggiunto per errore nello schedulatore sfonda il budget', async () => {
		// PERF-015: si installa davvero un poll nello schedulatore di produzione
		// (ogni tick rilegge le cime di tutte le coppie) e il conteggio lo vede.
		class Mistaken extends CopySyncScheduler {}
		const app = harness({
			projectsPerMachine: 1,
			scheduler: (engine) => {
				const base = engine.defaultScheduler();
				const scheduler = new Mistaken(
					{
						pairs: () => app.pairs.map((pair) => ({ key: pair.key, machine: pair.machine })),
						announces: () => true,
						isVisible: () => true,
						readHeads: (ref) => {
							const pair = app.pairs.find((candidate) => candidate.key === ref.key);
							if (pair) void engine.readPeerHead(pair, false, false);
						},
						reconcile: () => engine.syncAll(),
						now: () => app.clock.now
					},
					app.clock
				);
				const tick = scheduler.tick.bind(scheduler);
				scheduler.tick = () => {
					tick();
					for (const pair of app.pairs) void engine.readPeerHead(pair, false, false);
				};
				void base;
				return scheduler;
			}
		});
		const counts = await idleHour(app);
		const calls = counts.get('pc') ?? 0;
		assert.ok(calls / 60 > BUDGET_PER_MINUTE, `il poll sbagliato fa ${calls} richieste in un'ora`);
	});

	it('il controllo completo non scende sotto i dieci minuti e si allunga con i progetti', () => {
		assert.equal(fullCheckIntervalMs(1), FULL_CHECK_MS);
		assert.equal(fullCheckIntervalMs(2), FULL_CHECK_MS);
		assert.equal(fullCheckIntervalMs(3), 15 * 60_000);
		assert.equal(fullCheckIntervalMs(12), 60 * 60_000);
	});

	it('il controllo di sicurezza Git non aggiunge richieste a una gemella col battito (RV11-03)', async () => {
		// Barra superiore: 11 progetti non attivi della gemella, controllo
		// ogni cinque minuti e un rientro a fuoco ogni minuto, sommati al
		// traffico delle copie della stessa ora.
		for (const beats of [true, false]) {
			const app = harness({ projectsPerMachine: 11 });
			const round = new GitSafetyRound('local', () => beats);
			const candidates = app.pairs.map((pair, index) => ({ id: `p${index}`, machine: pair.machine, path: pair.remote }));
			const rounds: number[] = [];
			const poller = createGitSafetyPoller({
				clock: {
					setTimeout: (handler, delayMs) => app.clock.setTimeout(handler, delayMs),
					clearTimeout: (id) => app.clock.clearTimeout(id),
					now: () => app.clock.now,
					isHidden: () => false
				},
				run: () => {
					void round.run(candidates, {
						now: () => app.clock.now,
						changed: async (_machine, paths) => {
							rounds.push(app.clock.now);
							return paths.map(() => false);
						},
						refresh: () => {}
					});
				}
			});
			let minute = 0;
			const counts = await idleHour({
				...app,
				effect: () => {
					app.effect();
					const now = Math.floor((app.clock.now - T0) / 60_000);
					if (now > minute) {
						minute = now;
						poller.notifyFocus();
					}
				}
			});
			poller.stop();
			if (beats) {
				assert.deepEqual(rounds, [], 'col battito nessuna richiesta di sicurezza');
				assertWithinBudget(counts, ['pc'], 'copie con il battito');
			} else {
				// Gemella vecchia (R-MI-10): una richiesta per progetto, ma al
				// massimo un giro ogni dieci minuti anche con il fuoco.
				const gaps = rounds.slice(1).map((at, index) => at - rounds[index]);
				assert.ok(gaps.every((gap) => gap >= 10 * 60_000), gaps.join(','));
			}
		}
	});
});
