/**
 * R-MI-73: il commit di fine turno prende solo il lavoro del turno.
 *
 * I test usano le dipendenze iniettate: niente store, niente collegamenti,
 * niente Tauri. Quello che si difende e' la decisione (quando si committa,
 * con che messaggio, su quale macchina) e il fatto che un commit mancato
 * resti un fatto di log e non un errore in chat.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import {
	commitsOnOutcome,
	createTurnCommitDeps,
	createTurnTracker,
	isSharedProject,
	turnCommitMessage,
	type SnapshotEntry,
	type TurnCommitIpc,
	type TurnContext,
	type TurnCommitDeps,
	type TurnOutcome,
	type TurnTracker
} from '../src/lib/stores/turnCommit.ts';
import type { Project } from '../src/lib/stores/projects.svelte.ts';

/** Progetto minimo: bastano identita' e nessuna bozza di Laboratorio. */
function project(overrides: Partial<Project> = {}): Project {
	return {
		id: 'project-1',
		name: 'app',
		label: null,
		canonicalProjectPath: '/work/app',
		labDraft: null,
		...overrides
	} as Project;
}

function context(overrides: Partial<TurnContext> = {}): TurnContext {
	return {
		sessionKey: 'project-1:main',
		project: project(),
		cwd: '/work/app',
		machine: 'win',
		title: 'Sistemare il login',
		...overrides
	};
}

interface Recorded {
	snapshot: TurnContext[];
	commits: Array<{
		context: TurnContext;
		baseline: SnapshotEntry[];
		end: SnapshotEntry[] | null;
		message: string;
	}>;
	after: TurnContext[];
	logs: Array<{ level: 'info' | 'warn'; message: string }>;
	/** Attese chieste dai nuovi tentativi dopo un `busy` (D-F2). */
	waits: number[];
	/** Attese per la fine del giro delle copie, dopo i ritardi fissi. */
	rounds: number[];
}

interface ScriptedResult {
	committed: string[];
	commit: string | null;
	skipped: string | null;
}

function tracker(options: {
	active?: boolean;
	snapshot?: (context: TurnContext) => Promise<SnapshotEntry[]>;
	commit?: (
		context: TurnContext,
		baseline: SnapshotEntry[],
		end: SnapshotEntry[] | null,
		message: string
	) => Promise<ScriptedResult>;
	/** Esiti in ordine: il primo commit prende il primo, e cosi' via. */
	results?: ScriptedResult[];
	/** Le attese si risolvono da sole (per i test dei ritardi). */
	autoWait?: boolean;
	copyRoundRunning?: boolean;
} = {}): { tracker: TurnTracker; recorded: Recorded; releaseWaits: () => void } {
	const recorded: Recorded = { snapshot: [], commits: [], after: [], logs: [], waits: [], rounds: [] };
	const gates: Array<() => void> = [];
	const delay = (bucket: number[], ms: number): Promise<void> => {
		bucket.push(ms);
		if (options.autoWait) return Promise.resolve();
		const { promise, resolve } = Promise.withResolvers<void>();
		gates.push(resolve);
		return promise;
	};
	let attempt = 0;
	const deps: TurnCommitDeps = {
		active: () => options.active ?? true,
		snapshot: async (ctx) => {
			recorded.snapshot.push(ctx);
			return options.snapshot ? options.snapshot(ctx) : [];
		},
		commit: async (ctx, baseline, end, message) => {
			recorded.commits.push({ context: ctx, baseline, end, message });
			const scripted = options.results?.[attempt++];
			if (scripted) return scripted;
			return options.commit
				? options.commit(ctx, baseline, end, message)
				: { committed: ['a.ts'], commit: 'abc1234', skipped: null };
		},
		machineName: (machine) => (machine === 'local' ? 'Questo computer' : 'Windows'),
		afterCommit: (ctx) => recorded.after.push(ctx),
		wait: (ms) => delay(recorded.waits, ms),
		copyRoundRunning: () => options.copyRoundRunning ?? false,
		copyRoundIdle: (ms) => delay(recorded.rounds, ms),
		log: (level, message) => recorded.logs.push({ level, message })
	};
	const releaseWaits = () => {
		const ready = gates.splice(0);
		for (const resolve of ready) resolve();
	};
	return { tracker: createTurnTracker(deps), recorded, releaseWaits };
}

describe('Commit di fine turno (R-MI-73)', () => {
	it('prende la baseline all inizio e committa solo alla fine, con il messaggio fisso', async () => {
		const baseline: SnapshotEntry[] = [{ path: 'a.ts', hash: 'prima' }];
		const { tracker: commit, recorded } = tracker({ snapshot: async () => baseline });
		const ctx = context();
		await commit.onTurnStart(ctx);
		assert.deepEqual(commit.baselineFor(ctx.sessionKey), baseline);
		assert.deepEqual(recorded.commits, []);

		await commit.onTurnEnd(ctx, 'normal');
		assert.equal(recorded.commits.length, 1);
		assert.deepEqual(recorded.commits[0].baseline, baseline);
		assert.equal(recorded.commits[0].message, 'Studio · Windows · Sistemare il login');
		// La macchina che esegue la sessione e' quella che committa.
		assert.equal(recorded.commits[0].context.machine, 'win');
		// Baseline consumata: un secondo `agent_end` non ricommitta.
		assert.equal(commit.baselineFor(ctx.sessionKey), null);
		assert.equal(recorded.after.length, 1);
	});

	it('senza titolo usa il ripiego localizzato, mai una stringa vuota', () => {
		overwriteGetLocale(() => 'it');
		assert.equal(turnCommitMessage('Windows', null), 'Studio · Windows · chat senza titolo');
		assert.equal(turnCommitMessage('Windows', '   '), 'Studio · Windows · chat senza titolo');
		overwriteGetLocale(() => 'en');
		assert.equal(turnCommitMessage('Mac', null), 'Studio · Mac · untitled chat');
	});

	it('non committa per un errore di omp ne per l uscita a meta turno', () => {
		assert.equal(commitsOnOutcome('normal'), true);
		// Dopo lo Stop dell'utente il lavoro fatto resta lavoro del turno.
		assert.equal(commitsOnOutcome('stop'), true);
		assert.equal(commitsOnOutcome('error'), false);
		assert.equal(commitsOnOutcome('exit'), false);
	});

	it('non tocca niente quando il turno e finito male', async () => {
		const { tracker: commit, recorded } = tracker({ snapshot: async () => [{ path: 'a.ts', hash: 'x' }] });
		const ctx = context();
		for (const outcome of ['error', 'exit'] as TurnOutcome[]) {
			await commit.onTurnStart(ctx);
			await commit.onTurnEnd(ctx, outcome);
			assert.deepEqual(recorded.commits, []);
			assert.equal(commit.baselineFor(ctx.sessionKey), null);
		}
	});

	it('in un progetto su una sola macchina non prende nemmeno la baseline', async () => {
		const { tracker: commit, recorded } = tracker({ active: false });
		const ctx = context();
		await commit.onTurnStart(ctx);
		assert.deepEqual(recorded.snapshot, []);
		assert.equal(commit.baselineFor(ctx.sessionKey), null);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(recorded.commits, []);
	});

	it('senza baseline non committa: non si sa cosa abbia toccato l agente', async () => {
		const { tracker: commit, recorded } = tracker();
		await commit.onTurnEnd(context(), 'normal');
		assert.deepEqual(recorded.commits, []);
	});

	it('un commit mancato resta nel log di Studio', async () => {
		const { tracker: commit, recorded } = tracker({
			commit: async () => {
				throw new Error('index.lock occupato');
			}
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		assert.equal(recorded.after.length, 0);
		assert.equal(recorded.logs.at(-1)?.level, 'warn');
		assert.match(recorded.logs.at(-1)?.message ?? '', /index\.lock/);
	});

	it('un istantanea non riuscita non ferma il turno e non produce commit', async () => {
		const { tracker: commit, recorded } = tracker({
			snapshot: async () => {
				throw new Error('git assente');
			}
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		assert.equal(commit.baselineFor(ctx.sessionKey), null);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(recorded.commits, []);
		assert.equal(recorded.logs.at(-1)?.level, 'warn');
	});

	it('un turno nuovo non riusa la baseline di quello precedente rimasta appesa', async () => {
		let counter = 0;
		const { tracker: commit } = tracker({ snapshot: async () => [{ path: 'a.ts', hash: String(counter++) }] });
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnStart(ctx);
		assert.deepEqual(commit.baselineFor(ctx.sessionKey), [{ path: 'a.ts', hash: '1' }]);
	});

	it('un istantanea che torna dopo la fine del turno non lascia una baseline al turno dopo', async () => {
		const pending: Array<(entries: SnapshotEntry[]) => void> = [];
		// Il segnale e' «snapshot e' stata chiamata», non un ritardo indovinato:
		// un `setTimeout(0)` legherebbe il test all'orologio e sotto carico
		// diventerebbe intermittente.
		const called = Promise.withResolvers<SnapshotEntry[]>();
		const { tracker: commit, recorded } = tracker({
			snapshot: () => {
				const next = Promise.withResolvers<SnapshotEntry[]>();
				pending.push(next.resolve);
				called.resolve([]);
				return next.promise;
			}
		});
		const ctx = context();
		const start = commit.onTurnStart(ctx);
		// L'istantanea e' in volo: la fine del turno arriva prima della risposta.
		await called.promise;
		assert.equal(pending.length, 1);
		await commit.onTurnEnd(ctx, 'normal');
		pending[0]([{ path: 'a.ts', hash: 'vecchia' }]);
		await start;
		// Nessuna baseline: il turno era finito, non si committa e soprattutto
		// quella risposta in ritardo non resta appesa per il turno dopo.
		assert.equal(commit.baselineFor(ctx.sessionKey), null);
		assert.deepEqual(recorded.commits, []);

		const second = commit.onTurnStart(ctx);
		// Stesso segnale: la seconda istantanea e' partita adesso.
		await called.promise;
		pending[1]([{ path: 'a.ts', hash: 'nuova' }]);
		await second;
		assert.deepEqual(commit.baselineFor(ctx.sessionKey), [{ path: 'a.ts', hash: 'nuova' }]);
	});

	it('una sessione senza cartella o senza progetto non prende istantanee', async () => {
		const { tracker: commit, recorded } = tracker();
		await commit.onTurnStart(context({ cwd: null }));
		await commit.onTurnStart(context({ project: null }));
		assert.deepEqual(recorded.snapshot, []);
	});

	it('un progetto che vive solo qui non e un progetto condiviso', () => {
		// Una copia sola, di questa macchina: niente commit di fine turno.
		assert.equal(isSharedProject(project(), [undefined], 'local'), false);
		assert.equal(isSharedProject(project(), ['local'], 'local'), false);
		// Una sola copia su un'altra macchina (progetto aperto da remoto):
		// nemmeno lei e' condivisa, non c'e' nessuna gemella da raggiungere.
		assert.equal(isSharedProject(project({ machineId: 'mac' }), ['mac'], 'local'), false);
		// La stessa macchina elencata due volte resta una macchina sola.
		assert.equal(isSharedProject(project(), ['win', 'win'], 'local'), false);
		assert.equal(isSharedProject(project(), [undefined, 'local'], 'local'), false);
		// Due macchine distinte, accese o spente che sia: condiviso.
		assert.equal(isSharedProject(project(), ['local', 'win'], 'local'), true);
		assert.equal(isSharedProject(project(), [undefined, 'win'], 'local'), true);
		assert.equal(isSharedProject(project({ machineId: 'mac' }), ['mac', 'win'], 'local'), true);
		// Un prototipo del Laboratorio non si committa mai, anche se ha copie.
		assert.equal(isSharedProject(project({ labDraft: { prototypeId: 'p1' } }), ['win'], 'local'), false);
		// Senza percorso canonico non c'e' un repository da committare.
		assert.equal(isSharedProject(project({ canonicalProjectPath: null }), ['win'], 'local'), false);
		assert.equal(isSharedProject(null, ['win'], 'local'), false);
	});

	it('un progetto aperto da remoto con una copia sola non prende istantanea ne commit', async () => {
		const calls: string[] = [];
		const deps = createTurnCommitDeps({
			invoke: (async (command: string) => {
				calls.push(command);
				return command === 'git_turn_snapshot' ? [] : { committed: [], commit: null, skipped: null };
			}) as TurnCommitIpc['invoke'],
			// Il gruppo ha la sola copia del Mac: questa finestra e' Windows.
			isShared: (target) => isSharedProject(target, ['mac'], 'win'),
			machineName: () => 'Mac',
			afterCommit: () => undefined,
			log: () => undefined
		});
		const commit = createTurnTracker(deps);
		const ctx = context({ machine: 'mac' });
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(calls, [], 'nessun comando git per una copia sola');
		assert.equal(commit.baselineFor(ctx.sessionKey), null);
	});

	it('il confine IPC vero manda al backend i comandi e gli argomenti attesi', async () => {
		overwriteGetLocale(() => 'it');
		const calls: Array<{ command: string; args: Record<string, unknown>; machine: string }> = [];
		const shared: string[] = [];
		const after: string[] = [];
		const entries: SnapshotEntry[] = [{ path: 'src/a.ts', hash: 'h1' }];
		const deps = createTurnCommitDeps({
			invoke: (async (command: string, args: Record<string, unknown>, machine: string) => {
				calls.push({ command, args, machine });
				if (command === 'git_turn_snapshot') return entries;
				return { committed: ['src/a.ts'], commit: 'deadbeef', skipped: null };
			}) as TurnCommitIpc['invoke'],
			isShared: (target) => {
				shared.push(target.id);
				return true;
			},
			machineName: (machine) => (machine === 'local' ? 'Mac Studio' : machine),
			afterCommit: (target) => after.push(target.id),
			log: () => undefined
		});
		const commit = createTurnTracker(deps);
		const ctx = context({ machine: 'local', cwd: '/work/app', title: null });
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');

		assert.deepEqual(calls.map((call) => call.command), ['git_turn_snapshot', 'git_turn_commit']);
		assert.equal(calls[0].args.projectPath, '/work/app');
		assert.deepEqual(calls[1].args.baseline, entries);
		// Il titolo mancante diventa il ripiego localizzato, mai una stringa vuota.
		assert.equal(calls[1].args.message, 'Studio · Mac Studio · chat senza titolo');
		// Il commit va sulla macchina che esegue la sessione (R-MI-73), non qui.
		assert.deepEqual(calls.map((call) => call.machine), ['local', 'local']);
		assert.deepEqual(shared, ['project-1', 'project-1']);
		assert.deepEqual(after, ['project-1']);
	});

	it('il confine IPC vero non committa un progetto non condiviso', async () => {
		const calls: string[] = [];
		const deps = createTurnCommitDeps({
			invoke: (async (command: string) => {
				calls.push(command);
				return [];
			}) as TurnCommitIpc['invoke'],
			isShared: () => false,
			machineName: () => 'Mac',
			afterCommit: () => undefined,
			log: () => undefined
		});
		const commit = createTurnTracker(deps);
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(calls, []);
	});

	/**
	 * Il contratto che il backend Rust si aspetta, nomi compresi (camelCase da
	 * entrambe le parti): `projectPath`, `baseline` con le voci `path`/`hash`,
	 * `message`. Una baseline vuota o con le chiavi sbagliate farebbe prendere
	 * al commit file che l'agente non ha toccato, che e' proprio l'errore che
	 * R-MI-73 vieta. E' il primo posto da guardare se la prima `cargo test`
	 * o la prima prova reale fallisce.
	 */
	it('manda al backend projectPath, baseline con path/hash e message, sulla macchina della sessione', async () => {
		const sent: Array<{ command: string; args: Record<string, unknown>; machine: string }> = [];
		const deps = createTurnCommitDeps({
			invoke: (async (command: string, args: Record<string, unknown>, machine: string) => {
				sent.push({ command, args, machine });
				return command === 'git_turn_snapshot' ? [{ path: 'a.ts', hash: 'h1' }] : { committed: ['a.ts'], commit: 'c0ffee', skipped: null };
			}) as TurnCommitIpc['invoke'],
			isShared: () => true,
			machineName: () => 'Windows',
			afterCommit: () => undefined,
			log: () => undefined
		});
		const commit = createTurnTracker(deps);
		const ctx = context({ cwd: '/work/app', machine: 'win' });
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');

		assert.deepEqual(sent.map((call) => call.command), ['git_turn_snapshot', 'git_turn_commit']);
		// La macchina che esegue la sessione e' quella che committa.
		assert.deepEqual(sent.map((call) => call.machine), ['win', 'win']);
		assert.deepEqual(sent[0].args, { projectPath: '/work/app' });
		assert.deepEqual(sent[1].args, {
			projectPath: '/work/app',
			baseline: [{ path: 'a.ts', hash: 'h1' }],
			message: 'Studio · Windows · Sistemare il login'
		});
		// Le chiavi sono esattamente quelle che `SnapshotEntry` serializza: se
		// cambiassero, il backend riceverebbe voci senza impronta e
		// considererebbe cambiato ogni file.
		const baseline = sent[1].args.baseline as SnapshotEntry[];
		assert.deepEqual(Object.keys(baseline[0]).sort(), ['hash', 'path']);
	});

	// ── D-F2: commit trovato `busy` ───────────────────────────────────────

	it('un commit trovato busy riprova e committa il lavoro del turno', async () => {
		const baseline: SnapshotEntry[] = [{ path: 'a.ts', hash: 'prima' }];
		const { tracker: commit, recorded } = tracker({
			snapshot: async () => baseline,
			results: [
				{ committed: [], commit: null, skipped: 'busy' },
				{ committed: ['a.ts'], commit: 'abc1234', skipped: null }
			],
			autoWait: true
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		await commit.settle();

		assert.equal(recorded.commits.length, 2, 'primo tentativo piu\' quello riuscito');
		// La base del turno e' la stessa: `busy` non l'ha consumata.
		assert.deepEqual(recorded.commits[1].baseline, baseline);
		assert.equal(recorded.commits[1].message, 'Studio · Windows · Sistemare il login');
		assert.deepEqual(recorded.waits, [2_000], 'prima attesa di 2 secondi');
		assert.equal(recorded.after.length, 1, 'la sincronizzazione riparte una volta sola');
	});

	it('dopo i cinque ritardi riprova a ogni fine del giro delle copie', async () => {
		const baseline: SnapshotEntry[] = [{ path: 'a.ts', hash: 'prima' }];
		const busy = { committed: [], commit: null, skipped: 'busy' };
		const { tracker: commit, recorded } = tracker({
			snapshot: async () => baseline,
			results: [busy, busy, busy, busy, busy, busy, { committed: ['a.ts'], commit: 'abc1234', skipped: null }],
			autoWait: true,
			copyRoundRunning: true
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		await commit.settle();

		assert.deepEqual(recorded.waits, [2_000, 5_000, 15_000, 30_000, 60_000]);
		assert.deepEqual(recorded.rounds, [60_000], 'poi aspetta la fine del giro delle copie');
		assert.equal(recorded.commits.length, 7);
		assert.equal(recorded.after.length, 1);
	});

	it('un turno nuovo prima del successo tiene i file del turno precedente committabili', async () => {
		let snapshots = 0;
		const first: SnapshotEntry[] = [{ path: 'a.ts', hash: 'h0' }];
		const second: SnapshotEntry[] = [
			{ path: 'a.ts', hash: 'h1' },
			{ path: 'b.ts', hash: 'h9' }
		];
		const { tracker: commit, recorded, releaseWaits } = tracker({
			snapshot: async () => (snapshots++ === 0 ? first : second),
			results: [{ committed: [], commit: null, skipped: 'busy' }]
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(recorded.waits, [2_000], 'il tentativo e\' in attesa');

		// Nuovo turno prima che il tentativo riesca. La base resta quella
		// vecchia: `b.ts` era pulito prima del turno 1, quindi il suo contenuto
		// di adesso e' proprio il cambiamento da committare. Se lo mettessimo
		// nella base con l'impronta nuova sembrerebbe «sporco da prima» e non
		// verrebbe mai committato.
		await commit.onTurnStart(ctx);
		assert.deepEqual(commit.baselineFor(ctx.sessionKey), [{ path: 'a.ts', hash: 'h0' }]);
		releaseWaits();
		await commit.settle();
		assert.equal(recorded.commits.length, 1, 'il turno vecchio non riparte: la base e\' passata al nuovo');

		await commit.onTurnEnd(ctx, 'normal');
		assert.equal(recorded.commits.length, 2);
		assert.deepEqual(recorded.commits[1].baseline, [{ path: 'a.ts', hash: 'h0' }]);
		assert.equal(recorded.after.length, 1);
	});

	it('un busy tornato a turno nuovo gia partito non perde i file del turno prima', async () => {
		const first = Promise.withResolvers<void>();
		const before: SnapshotEntry[] = [];
		const dirty: SnapshotEntry[] = [{ path: 'a.ts', hash: 'vecchio' }];
		const baselines: SnapshotEntry[][] = [];
		let snapshots = 0;
		let commits = 0;
		const { tracker: turns } = tracker({
			snapshot: async () => (snapshots++ === 0 ? before : dirty),
			commit: async (_ctx, baseline) => {
				baselines.push(baseline);
				if (commits++ > 0) return { committed: ['a.ts'], commit: 'abc1234', skipped: null };
				await first.promise;
				return { committed: [], commit: null, skipped: 'busy' };
			}
		});
		await turns.onTurnStart(context());
		const ending = turns.onTurnEnd(context(), 'normal');
		await turns.onTurnStart(context());
		first.resolve();
		await ending;
		await turns.onTurnEnd(context(), 'normal');
		assert.deepEqual(baselines, [before, before]);
	});

	it('il tentativo rimandato non prende i file salvati a mano dopo la fine del turno', async () => {
		// R-MI-73: la base del turno dice «questi file erano puliti prima», ma
		// non dice piu' com'erano alla fine del turno. La fotografia presa sul
		// `busy` lo dice: `b.ts`, salvato dopo, non deve entrare nel commit con
		// il messaggio del turno.
		const baseline: SnapshotEntry[] = [{ path: 'a.ts', hash: 'prima' }];
		const end: SnapshotEntry[] = [{ path: 'a.ts', hash: 'dopo-il-turno' }];
		let snapshots = 0;
		const { tracker: commit, recorded } = tracker({
			snapshot: async () => (snapshots++ === 0 ? baseline : end),
			results: [
				{ committed: [], commit: null, skipped: 'busy' },
				{ committed: ['a.ts'], commit: 'abc1234', skipped: null }
			],
			autoWait: true
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		await commit.settle();

		assert.equal(recorded.snapshot.length, 2, 'base del turno piu\' fotografia di fine turno');
		assert.equal(recorded.commits.length, 2);
		// La prima prova non ha una fotografia da rispettare.
		assert.equal(recorded.commits[0].end, null);
		// Il tentativo rimandato porta la stessa base e la fotografia di fine
		// turno: il backend scarta chi ha un contenuto diverso da quella.
		assert.deepEqual(recorded.commits[1].baseline, baseline);
		assert.deepEqual(recorded.commits[1].end, end);
		assert.equal(recorded.commits[1].message, 'Studio · Windows · Sistemare il login');
		assert.deepEqual(recorded.waits, [2_000]);
		assert.equal(recorded.after.length, 1);
	});

	it('senza fotografia di fine turno il tentativo rimandato non riparte', async () => {
		// Se git non risponde sul `busy`, riprovare con la sola base
		// committerebbe anche cio' che l'utente salva nel frattempo: il lavoro
		// resta nel working tree e lo diranno il giro delle copie e il log.
		let snapshots = 0;
		const { tracker: commit, recorded } = tracker({
			snapshot: async () => {
				if (snapshots++ === 0) return [{ path: 'a.ts', hash: 'prima' }];
				throw new Error('git assente');
			},
			results: [{ committed: [], commit: null, skipped: 'busy' }],
			autoWait: true
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		await commit.settle();

		assert.equal(recorded.commits.length, 1, 'nessun tentativo senza fotografia');
		assert.deepEqual(recorded.waits, [], 'nessuna attesa programmata');
		assert.equal(recorded.logs.at(-1)?.level, 'warn');
		assert.match(recorded.logs.at(-1)?.message ?? '', /istantanea di fine turno/);
	});

	it('un turno nuovo prima del successo tiene la fotografia del turno vecchio', async () => {
		// Il tentativo in pausa porta con se' la fotografia del turno che l'ha
		// fatto partire: se il turno nuovo non finisce bene, il retry non deve
		// prendere cio' che l'utente ha toccato nel frattempo.
		let snapshots = 0;
		const first: SnapshotEntry[] = [{ path: 'a.ts', hash: 'h0' }];
		const end: SnapshotEntry[] = [{ path: 'a.ts', hash: 'h1' }];
		const { tracker: commit, recorded, releaseWaits } = tracker({
			snapshot: async () => {
				snapshots++;
				return snapshots === 1 ? first : end;
			},
			results: [
				{ committed: [], commit: null, skipped: 'busy' },
				{ committed: ['a.ts'], commit: 'abc1234', skipped: null }
			]
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		assert.deepEqual(recorded.waits, [2_000], 'il tentativo e\' in attesa');

		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'error');
		releaseWaits();
		await commit.settle();

		assert.equal(recorded.commits.length, 2);
		assert.deepEqual(recorded.commits[1].baseline, first);
		assert.deepEqual(recorded.commits[1].end, end, 'la fotografia non si perde nel passaggio');
	});

	it('un turno finito male non butta il commit rimasto busy del turno prima', async () => {
		let snapshots = 0;
		const first: SnapshotEntry[] = [{ path: 'a.ts', hash: 'h0' }];
		const second: SnapshotEntry[] = [{ path: 'a.ts', hash: 'h1' }];
		const { tracker: commit, recorded, releaseWaits } = tracker({
			snapshot: async () => (snapshots++ === 0 ? first : second),
			results: [{ committed: [], commit: null, skipped: 'busy' }]
		});
		const ctx = context();
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'normal');
		// Il turno nuovo parte e finisce male: il tentativo in pausa riparte
		// con la sua base, non si perde.
		await commit.onTurnStart(ctx);
		await commit.onTurnEnd(ctx, 'error');
		assert.equal(recorded.commits.length, 1, 'il turno fallito non committa');

		releaseWaits();
		await commit.settle();
		assert.equal(recorded.commits.length, 2);
		assert.deepEqual(recorded.commits[1].baseline, first);
		assert.equal(recorded.after.length, 1);
	});
});
