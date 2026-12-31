/**
 * Motore dei giri delle copie (R-MI-26, R-MI-57, PF-L2, PF-L3, PERF-004).
 *
 * Tutto cio' che decide **quando** si chiede qualcosa all'altra macchina vive
 * qui, senza rune ne' finestra: i giri `copy_sync`, i nuovi tentativi, la
 * lettura delle cime e del riepilogo, i rinvii per un gesto in corso.
 * `copySyncStore` lo usa cosi' com'e' e aggiunge solo lo stato reattivo per
 * la barra; il test di budget lo guida con un orologio finto e conta ogni
 * chiamata al confine IPC (PERF-015).
 *
 * Due percorsi, scelti per coppia (`announces`):
 * - **annunci** (gemella con `git-state/1`, interruttore `linkPush` spento):
 *   le cime arrivano da `git://state` o dall'impronta del battito; un
 *   annuncio resta in attesa finche' la lettura non e' applicata, e il
 *   riepilogo passa da `git_state_snapshot`;
 * - **percorso di oggi** (gemella vecchia, R-MI-10, o interruttore acceso,
 *   D-P5): poll delle cime, `git_upstream_status` solo a cime mosse,
 *   riconciliazione al minuto. Identico a prima.
 */

import { CopySyncScheduler, type CadenceTimers } from './copySyncCadence.ts';
import {
	emptySyncRetry,
	recordSyncFailure,
	recordSyncSuccess,
	syncDue,
	syncRetryDelay,
	type SyncRetryState
} from './copySyncRetry.ts';

/** Riconciliazione periodica del percorso di oggi. */
export const SYNC_INTERVAL_MS = 60_000;
/** Attesa prima di riprovare un giro o una lettura sospesi da un gesto (R-MI-89). */
export const BACKGROUND_RESUME_MS = 1_000;
/** Rinvii di fila di una lettura per un gesto, poi si legge comunque (come fondo). */
export const HEAD_DEFER_MAX = 6;
/** Primo nuovo tentativo di un giro che ha trovato la cartella occupata. */
export const BUSY_RETRY_MS = 15_000;
/** Tetto dell'attesa dei giri rimandati per cartella occupata. */
export const BUSY_RETRY_MAX_MS = 5 * 60_000;
/** Tetto dell'attesa di una lettura delle cime fallita. */
export const HEAD_RETRY_MAX_MS = 60_000;

/**
 * Ultimo campo dello stato Git quando le cime locali non sono seguite (nessuno
 * stato unico o watcher non vivo): un commit su un altro ramo non si vedrebbe,
 * quindi ogni rilascio fa un giro.
 */
export const HEADS_UNKNOWN = '?';

/**
 * L'impronta e' `<stato git>` seguito, riga per riga, dalle cartelle
 * occupate: l'occupazione e' una guardia del giro, non lavoro da fare, quindi
 * il motore la confronta a parte.
 */
function gitPart(signature: string): string {
	const end = signature.indexOf('\n');
	return end < 0 ? signature : signature.slice(0, end);
}

/** Almeno una cartella occupata prima ora e' libera. */
function folderReleased(before: string, after: string): boolean {
	if (before === after) return false;
	const busy = new Set(after.split('\n').slice(1));
	return before.split('\n').slice(1).some((folder) => folder !== '' && !busy.has(folder));
}

/** Ramo di un esito di `copy_sync`, quanto serve al motore. */
export interface EngineBranch {
	state: string;
	reason: string | null;
}

/** Esito di `copy_sync`, quanto serve al motore. */
export interface EngineReport {
	skipped?: string | null;
	branches: EngineBranch[];
}

/** Chiamata al confine IPC: in produzione `ipc.invoke`, nei test un contatore. */
export type EngineInvoke = <T>(
	command: string,
	args: Record<string, unknown>,
	options: { machine?: string; background?: boolean }
) => Promise<T>;

export interface EngineDeps<P extends { key: string }, R extends EngineReport> {
	invoke: EngineInvoke;
	timers: CadenceTimers;
	now(): number;
	/** Giri possibili adesso? Fuori da Tauri nessuno. */
	enabled(): boolean;
	pairs(): P[];
	machineOf(pair: P): string;
	localPath(pair: P): string;
	remotePath(pair: P): string;
	/** Chiave di confronto di un percorso dell'altra macchina (normalizzata). */
	pathKey(path: string): string;
	signature(pair: P): string;
	busyPaths(pair: P): string[];
	heldByGesture(machine: string): boolean;
	/** La coppia usa gli annunci: interruttore spento e capacita' negoziata. */
	announces(machine: string): boolean;
	isVisible(): boolean;
	/** Riepilogo della gemella nello store della tessera (percorso degli annunci). */
	applyPeerSummary(machine: string, path: string, summary: unknown): void;
	/** Lettura dello stato come oggi (`git_upstream_status`, percorso di oggi). */
	loadUpstreamStatus(path: string, machine: string): Promise<unknown>;
	onRoundStart(pair: P): void;
	onRoundEnd(pair: P): void;
	/** Esito di un giro riuscito (anche con rami in attesa). */
	onReport(pair: P, report: R): void;
	/** Testo dell'errore per l'utente e avviso dopo tre fallimenti (R-MI-57). */
	describeError(error: unknown): string;
	announceFailure(pair: P, reason: string): void;
}

interface HeadRequest {
	force: boolean;
	announced: boolean;
}

export class CopySyncEngine<P extends { key: string }, R extends EngineReport> {
	private readonly deps: EngineDeps<P, R>;
	private scheduler: CopySyncScheduler | null = null;
	private readonly schedulerFactory: (engine: CopySyncEngine<P, R>) => CopySyncScheduler;

	private inFlight = new Set<string>();
	/**
	 * Copie il cui ultimo giro non ha lasciato nulla in sospeso: li' il
	 * rilascio di una cartella non ha lavoro da sbloccare.
	 */
	private clean = new Set<string>();
	/** Cartelle liberate durante il giro in corso: conta solo se resta lavoro. */
	private released = new Set<string>();
	/** Impronta dell'ultimo giro riconciliato. */
	private signatures = new Map<string, string>();
	/** Ultima impronta chiesta (dall'effetto della pagina o dal minuto). */
	private desired = new Map<string, string>();
	/** Giro chiesto mentre un altro era in corso: riparte appena finisce. */
	private rerun = new Set<string>();
	/** Copie da rifare perche' la cartella era occupata (`busy`). */
	private dirty = new Set<string>();
	private busyTimers = new Map<string, number>();
	private busyAttempts = new Map<string, number>();
	private retryHistory = new Map<string, SyncRetryState>();
	private retryTimers = new Map<string, number>();
	private resumeTimers = new Map<string, number>();
	private lastSyncAt = new Map<string, number>();

	/** Cime note per copia gemella (`macchina\0percorso`). */
	private peerHeads = new Map<string, string>();
	private headReads = new Set<string>();
	/** Annunci non ancora applicati, con la richiesta piu' forte arrivata. */
	private headPending = new Map<string, HeadRequest>();
	/** Rinvii per un gesto: uno per coppia, il conto vale per un rinvio di fila. */
	private headDefer = new Map<string, number>();
	private headRetry = new Map<string, number>();
	private headFailures = new Map<string, number>();

	constructor(
		deps: EngineDeps<P, R>,
		schedulerFactory?: (engine: CopySyncEngine<P, R>) => CopySyncScheduler
	) {
		this.deps = deps;
		this.schedulerFactory = schedulerFactory ?? ((engine) => engine.defaultScheduler());
	}

	/** Lo schedulatore di produzione, con i ganci di questo motore. */
	defaultScheduler(): CopySyncScheduler {
		const deps = this.deps;
		return new CopySyncScheduler(
			{
				pairs: () => deps.pairs().map((pair) => ({ key: pair.key, machine: deps.machineOf(pair) })),
				announces: (machine) => deps.announces(machine),
				isVisible: () => deps.isVisible(),
				readHeads: (ref, force) => {
					const pair = deps.pairs().find((candidate) => candidate.key === ref.key);
					if (pair) void this.readPeerHead(pair, force, false);
				},
				reconcile: () => this.syncAll(),
				now: () => deps.now()
			},
			deps.timers
		);
	}

	start(): void {
		if (this.scheduler !== null) return;
		this.scheduler = this.schedulerFactory(this);
		this.scheduler.start();
	}

	stop(): void {
		this.scheduler?.stop();
		this.scheduler = null;
		const clear = (timers: Map<string, number>) => {
			for (const id of timers.values()) this.deps.timers.clearTimeout(id);
			timers.clear();
		};
		clear(this.retryTimers);
		clear(this.resumeTimers);
		clear(this.busyTimers);
		clear(this.headDefer);
		clear(this.headRetry);
	}

	/** «Sei tornato» (fuoco, macchina in linea, progetto attivato). */
	wake(): void {
		this.scheduler?.wake();
	}

	/**
	 * L'effetto della pagina vede un'impronta: giro solo se porta lavoro (vedi
	 * `offer`). A impronta invariata non si parte, nemmeno se la copia aspetta
	 * la cartella libera: i nuovi tentativi sono di `retryBusy`, con la sua
	 * attesa crescente (D2 del riesame). Altrimenti ogni rilettura dello stato
	 * Git durante un turno faceva partire un `copy_sync`.
	 */
	syncIfChanged(pair: P, signature: string): void {
		this.offer(pair, signature);
	}

	/**
	 * Registra l'impronta e parte se lo stato Git e' cambiato, oppure se si e'
	 * liberata una cartella e puo' esserci lavoro (vedi `idle`, R-MI-57).
	 * Occuparsi non crea mai lavoro.
	 */
	private offer(pair: P, signature: string): void {
		const previous = this.desired.get(pair.key);
		if (previous === signature) return;
		this.desired.set(pair.key, signature);
		if (previous !== undefined && gitPart(previous) === gitPart(signature)) {
			if (!folderReleased(previous, signature)) return;
			if (this.inFlight.has(pair.key)) {
				this.released.add(pair.key);
				return;
			}
			if (this.idle(pair.key, signature)) return;
		}
		void this.sync(pair);
	}

	/** Nulla in sospeso, e un commit locale si vedrebbe dall'impronta. */
	private idle(key: string, signature: string): boolean {
		return this.clean.has(key) && !gitPart(signature).endsWith(HEADS_UNKNOWN);
	}

	/**
	 * Giro di tutti i pari, ogni minuto. Chi ha appena fallito aspetta la sua
	 * attesa crescente (R-MI-57); chi aspetta la cartella libera ha gia' un
	 * nuovo tentativo in coda. Con gli annunci si parte solo a impronta
	 * nuova; sul percorso di oggi la riconciliazione al minuto resta.
	 */
	syncAll(): void {
		const now = this.deps.now();
		for (const pair of this.deps.pairs()) {
			if (!syncDue(this.retryHistory.get(pair.key) ?? emptySyncRetry(), now)) continue;
			if (this.busyTimers.has(pair.key)) continue;
			const signature = this.deps.signature(pair);
			if (this.deps.announces(this.deps.machineOf(pair))) {
				this.offer(pair, signature);
				continue;
			}
			const last = this.lastSyncAt.get(pair.key) ?? 0;
			const reconciled = this.signatures.get(pair.key);
			if (now - last < SYNC_INTERVAL_MS && reconciled !== undefined
				&& gitPart(reconciled) === gitPart(signature)) {
				this.offer(pair, signature);
				continue;
			}
			this.desired.set(pair.key, signature);
			void this.sync(pair);
		}
	}

	async sync(pair: P): Promise<R | null> {
		if (!this.deps.enabled()) return null;
		if (this.inFlight.has(pair.key)) {
			// Un giro chiesto durante un altro non si perde: riparte alla fine.
			this.rerun.add(pair.key);
			return null;
		}
		const machine = this.deps.machineOf(pair);
		// TM-11 (R-MI-89): la macchina sta rispondendo a un gesto. Il giro di
		// fondo aspetta: contendere il posto allungherebbe proprio quel gesto.
		if (this.deps.heldByGesture(machine)) {
			this.resumeWhenIdle(pair);
			return null;
		}
		this.inFlight.add(pair.key);
		this.clean.delete(pair.key);
		this.deps.onRoundStart(pair);
		const roundSignature = this.desired.get(pair.key) ?? this.deps.signature(pair);
		this.desired.set(pair.key, roundSignature);
		let failed = false;
		try {
			const report = await this.deps.invoke<R>('copy_sync', {
				projectPath: this.deps.localPath(pair),
				machine,
				peerPath: this.deps.remotePath(pair),
				busyPaths: this.deps.busyPaths(pair)
			}, { background: true });
			// Giro non avvenuto perche' la cartella era gia' occupata (C2): la
			// copia resta da rifare, con attesa crescente (item 3 e A).
			if (report.skipped) {
				this.dirty.add(pair.key);
				this.retryBusy(pair);
				return null;
			}
			this.retryHistory.set(pair.key, recordSyncSuccess());
			this.lastSyncAt.set(pair.key, this.deps.now());
			this.deps.onReport(pair, report);
			// Solo la cartella occupata (`busy`) si libera da sola: li' si
			// riprova, con l'attesa che cresce finche' resta occupata. Gli altri
			// motivi (HEAD staccato, conflitto) non cambiano aspettando: si
			// riparte quando cambia l'impronta (A del riesame).
			const waitsForFolder = report.branches.some((branch) =>
				branch.state === 'pending' && branch.reason === 'busy');
			if (waitsForFolder) {
				this.dirty.add(pair.key);
				this.retryBusy(pair);
			} else {
				this.settle(pair.key);
				this.signatures.set(pair.key, roundSignature);
				// Un ramo in attesa o divergente puo' sbloccarsi al rilascio
				// (merge aperto annullato, commit di risoluzione in corsia).
				if (report.branches.every((branch) =>
					branch.state !== 'pending' && branch.state !== 'diverged')) {
					this.clean.add(pair.key);
				}
			}
			return report;
		} catch (error) {
			// Un giro gia' in corso nel backend non e' un errore: e' la guardia
			// occupata, come `skipped` (S2-06, C2).
			if (String(error).includes('sync already running')) {
				this.dirty.add(pair.key);
				this.retryBusy(pair);
				return null;
			}
			failed = true;
			this.failed(pair, this.deps.describeError(error));
			return null;
		} finally {
			this.inFlight.delete(pair.key);
			this.deps.onRoundEnd(pair);
			// Superato: lo stato Git e' cambiato durante il giro, un altro giro e'
			// stato chiesto, o si e' liberata una cartella e resta lavoro. Riparte
			// subito, non dopo l'attesa dei tentativi (P3 del riesame): il limite
			// «entro 10 s» vale anche qui.
			const asked = this.rerun.delete(pair.key);
			const latest = this.desired.get(pair.key) ?? roundSignature;
			const freed = this.released.delete(pair.key) && !this.idle(pair.key, latest);
			const moved = gitPart(latest) !== gitPart(roundSignature);
			if ((asked || freed || moved) && !failed) {
				this.deps.timers.setTimeout(() => { void this.sync(pair); }, 0);
			}
		}
	}

	/** Copia riconciliata: via i nuovi tentativi e il loro conto. */
	private settle(key: string): void {
		this.dirty.delete(key);
		this.busyAttempts.delete(key);
		const timer = this.busyTimers.get(key);
		if (timer !== undefined) this.deps.timers.clearTimeout(timer);
		this.busyTimers.delete(key);
	}

	/**
	 * Nuovo tentativo di un giro che ha trovato la cartella occupata. Il conto
	 * dei tentativi resta finche' la copia non si riconcilia, quindi l'attesa
	 * cresce davvero: 15 s, 30 s, 1 min… fino a 5 min (A del riesame).
	 */
	private retryBusy(pair: P): void {
		const previous = this.busyTimers.get(pair.key);
		if (previous !== undefined) this.deps.timers.clearTimeout(previous);
		const attempts = (this.busyAttempts.get(pair.key) ?? 0) + 1;
		this.busyAttempts.set(pair.key, attempts);
		const delay = Math.min(BUSY_RETRY_MAX_MS, BUSY_RETRY_MS * 2 ** Math.min(attempts - 1, 5));
		this.busyTimers.set(pair.key, this.deps.timers.setTimeout(() => {
			this.busyTimers.delete(pair.key);
			if (this.dirty.has(pair.key)) void this.sync(pair);
		}, delay));
	}

	/** Riprova un giro sospeso da un gesto appena il gesto ha finito. */
	private resumeWhenIdle(pair: P): void {
		if (this.resumeTimers.has(pair.key)) return;
		this.resumeTimers.set(pair.key, this.deps.timers.setTimeout(() => {
			this.resumeTimers.delete(pair.key);
			void this.sync(pair);
		}, BACKGROUND_RESUME_MS));
	}

	/**
	 * Un giro fallito (R-MI-57): attesa crescente e, dopo tre fallimenti di
	 * fila, un solo avviso.
	 */
	private failed(pair: P, reason: string): void {
		const previous = this.retryHistory.get(pair.key) ?? emptySyncRetry();
		const { state, alertReason } = recordSyncFailure(previous, reason, this.deps.now());
		this.retryHistory.set(pair.key, state);
		if (alertReason !== null) this.deps.announceFailure(pair, alertReason);
		const timer = this.retryTimers.get(pair.key);
		if (timer !== undefined) this.deps.timers.clearTimeout(timer);
		this.retryTimers.set(pair.key, this.deps.timers.setTimeout(() => {
			this.retryTimers.delete(pair.key);
			// Un giro riuscito nel frattempo ha gia' chiuso il guasto.
			if (this.retryHistory.has(pair.key)) void this.sync(pair);
		}, syncRetryDelay(state.failures)));
	}

	/**
	 * Annuncio dell'altra macchina (`git://state` inoltrato o impronta del
	 * battito, PF-L2/PF-L3). Senza radice e' un `Resync`: si rilegge tutto,
	 * con forza.
	 */
	peerGitState(machine: string, root: string | undefined): void {
		const wanted = root ? this.deps.pathKey(root) : null;
		for (const pair of this.deps.pairs()) {
			if (this.deps.machineOf(pair) !== machine) continue;
			if (wanted !== null && this.deps.pathKey(this.deps.remotePath(pair)) !== wanted) continue;
			void this.readPeerHead(pair, wanted === null, true);
		}
	}

	private headKey(pair: P): string {
		return `${this.deps.machineOf(pair)}\u0000${this.deps.pathKey(this.deps.remotePath(pair))}`;
	}

	/**
	 * Rilegge le cime (e il riepilogo) della copia gemella.
	 *
	 * Sul percorso di oggi e' esattamente la lettura di prima: cime ogni
	 * dieci secondi, `git_upstream_status` solo a cime mosse o a un «sei
	 * tornato», nessuna attesa per i gesti oltre il prossimo giro.
	 *
	 * Con gli annunci, l'annuncio resta in attesa finche' la lettura non e'
	 * applicata: una lettura in corso lo accoda (con la forza piu' alta
	 * arrivata, anche un `Resync`), un fallimento lo riprova con attesa
	 * crescente, un gesto lo rinvia al massimo `HEAD_DEFER_MAX` volte di fila.
	 */
	async readPeerHead(pair: P, force: boolean, announced: boolean, deferral = 0): Promise<void> {
		const machine = this.deps.machineOf(pair);
		const path = this.deps.remotePath(pair);
		if (!path || !machine) return;
		const key = this.headKey(pair);
		const push = this.deps.announces(machine);
		if (!push) {
			await this.readLegacyHead(pair, key, force);
			return;
		}
		const previous = this.headPending.get(key);
		const request: HeadRequest = {
			force: force || previous?.force === true,
			announced: announced || previous?.announced === true
		};
		this.headPending.set(key, request);
		if (this.deps.heldByGesture(machine) && deferral < HEAD_DEFER_MAX) {
			this.deferHead(pair, key, deferral);
			return;
		}
		// Una lettura gia' in corso: al suo termine riparte con questa
		// richiesta (coalescenza, non perdita).
		if (this.headReads.has(key)) return;
		this.headReads.add(key);
		this.headPending.delete(key);
		let failed = false;
		try {
			const heads = await this.deps.invoke<{ branches: Array<{ name: string; commit: string }> }>(
				'copy_sync_heads', { projectPath: path }, { machine, background: true }
			);
			const head = heads.branches.map((branch) => `${branch.name}@${branch.commit}`).sort().join('|');
			const previousHead = this.peerHeads.get(key);
			// Il primo dato non e' «un cambiamento»: il giro d'avvio lo chiede
			// l'effetto della pagina, e trattarlo come nuovo farebbe partire un
			// secondo `copy_sync` al primo controllo, scavalcando l'attesa.
			const changed = previousHead !== undefined && previousHead !== head;
			this.peerHeads.set(key, head);
			// Un annuncio non dice *cosa* e' cambiato: il riepilogo si rilegge
			// (un `fetch` sulla gemella cambia «da pubblicare» senza muovere
			// rami). Il controllo completo, senza annuncio, solo a cime mosse.
			if (changed || request.force || request.announced || previousHead === undefined) {
				const summary = await this.deps.invoke<unknown>(
					'git_state_snapshot', { projectPath: path }, { machine, background: true }
				);
				this.deps.applyPeerSummary(machine, path, summary);
			}
			this.headFailures.delete(key);
			if (changed || request.force) void this.sync(pair);
		} catch {
			failed = true;
			const failures = (this.headFailures.get(key) ?? 0) + 1;
			this.headFailures.set(key, failures);
			this.peerHeads.delete(key);
			const later = this.headPending.get(key);
			this.headPending.set(key, {
				force: request.force || later?.force === true,
				announced: request.announced || later?.announced === true
			});
			this.retryHead(pair, failures);
		} finally {
			this.headReads.delete(key);
			const next = this.headPending.get(key);
			if (!failed && next !== undefined) {
				this.deps.timers.setTimeout(() => { void this.readPeerHead(pair, next.force, next.announced); }, 0);
			}
		}
	}

	/** Lettura del percorso di oggi, invariata (R-MI-10, D-P5). */
	private async readLegacyHead(pair: P, key: string, force: boolean): Promise<void> {
		const machine = this.deps.machineOf(pair);
		const path = this.deps.remotePath(pair);
		// TM-11: la cima si rilegge al prossimo giro (10 s) se un gesto aspetta.
		if (this.deps.heldByGesture(machine)) return;
		if (this.headReads.has(key)) return;
		this.headReads.add(key);
		try {
			const heads = await this.deps.invoke<{ branches: Array<{ name: string; commit: string }> }>(
				'copy_sync_heads', { projectPath: path }, { machine, background: true }
			);
			const head = heads.branches.map((branch) => `${branch.name}@${branch.commit}`).sort().join('|');
			const changed = this.peerHeads.get(key) !== head;
			this.peerHeads.set(key, head);
			if (!changed && !force) return;
			await this.deps.loadUpstreamStatus(path, machine);
		} catch {
			// Gemella irraggiungibile: al ritorno in linea si rilegge comunque.
			this.peerHeads.delete(key);
		} finally {
			this.headReads.delete(key);
		}
	}

	/**
	 * Rinvio di una lettura per un gesto (R-MI-89, D del riesame): una sola
	 * voce per coppia, tolta quando scatta. Il conto dei rinvii vale per un
	 * rinvio di fila; la forza resta in `headPending` e quindi non si perde.
	 */
	private deferHead(pair: P, key: string, deferral: number): void {
		if (this.headDefer.has(pair.key)) return;
		this.headDefer.set(pair.key, this.deps.timers.setTimeout(() => {
			this.headDefer.delete(pair.key);
			const request = this.headPending.get(key);
			if (request === undefined) return;
			void this.readPeerHead(pair, request.force, request.announced, deferral + 1);
		}, BACKGROUND_RESUME_MS));
	}

	/** Nuovo tentativo di una lettura fallita: 5 s, 15 s, 45 s, poi un minuto. */
	private retryHead(pair: P, failures: number): void {
		const previous = this.headRetry.get(pair.key);
		if (previous !== undefined) this.deps.timers.clearTimeout(previous);
		const delay = Math.min(HEAD_RETRY_MAX_MS, 5_000 * 3 ** Math.min(failures - 1, 2));
		const key = this.headKey(pair);
		this.headRetry.set(pair.key, this.deps.timers.setTimeout(() => {
			this.headRetry.delete(pair.key);
			const request = this.headPending.get(key);
			if (request === undefined) return;
			void this.readPeerHead(pair, request.force, request.announced);
		}, delay));
	}
}
