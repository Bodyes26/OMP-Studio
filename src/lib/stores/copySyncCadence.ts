/**
 * Cadenza dei giri di fondo delle copie (PERF-004, PF-L2, PF-L3).
 *
 * A Studio fermo il collegamento non deve chiedere niente: le cime arrivano
 * con gli annunci della gemella (`git://state`) e, se un annuncio si perde,
 * con l'impronta nel battito di dieci secondi.
 *
 * Questo modulo **e'** lo schedulatore che gira nell'app (non una copia della
 * regola): `copySyncStore.start()` glielo affida e lui decide quando si legge,
 * con timer iniettabili. Il budget di PERF-004 si prova cosi' con un orologio
 * finto, contando le letture che finiscono davvero sul collegamento, invece di
 * guardare un log. Restano due casi in cui si legge ancora:
 *
 * - una gemella che non annuncia (versione precedente, R-MI-10) o con
 *   l'interruttore `linkPush` acceso (D-P5): il poll di oggi;
 * - il controllo completo per macchina (PF-L3), il cui intervallo si allunga
 *   con il numero di progetti in modo da stare dentro il budget.
 */

/** Rilettura delle cime di una gemella senza annunci (R-MI-57), finestra visibile. */
export const HEADS_POLL_VISIBLE_MS = 10_000;
/** Da nascosta nessuno guarda la tessera: un minuto basta. */
export const HEADS_POLL_HIDDEN_MS = 60_000;
/** Controllo completo anche con gli annunci: rete di sicurezza di PF-L3. */
export const FULL_CHECK_MS = 600_000;
/** Riconciliazione periodica (coda lasciata indietro da un guard occupato). */
export const RECONCILE_INTERVAL_MS = 60_000;
/** Budget di PERF-004: richieste al minuto per macchina, battito escluso. */
export const BUDGET_PER_MINUTE = 0.2;
/** Passo dello schedulatore: lo stesso del poll di oggi (R-MI-57). */
export const TICK_MS = 10_000;
/** Da nascosta si legge un tick su sei. */
export const TICKS_WHILE_HIDDEN = 6;

/** La striscia di divergenza non e' un secondo poller delle copie:
 * con gli annunci basta il controllo di sicurezza, altrimenti resta
 * la rilettura al minuto. Una copia nuova o tornata online parte subito. */
export function copyStripRefreshDue(elapsed: number, announced: boolean): boolean {
	return elapsed >= (announced ? FULL_CHECK_MS : RECONCILE_INTERVAL_MS);
}

/**
 * Ogni quanto si chiedono le cime di una gemella che non annuncia
 * (`null` = nessun poll: le cime arrivano dagli eventi).
 */
export function headsPollIntervalMs(push: boolean, visible: boolean): number | null {
	if (push) return null;
	return visible ? HEADS_POLL_VISIBLE_MS : HEADS_POLL_HIDDEN_MS;
}

/**
 * Il controllo completo per una macchina e' dovuto? Con `pairs` progetti la
 * lettura costa una richiesta per progetto: l'intervallo si allunga perche'
 * il totale resti dentro `BUDGET_PER_MINUTE`, e non scende mai sotto i dieci
 * minuti chiesti da PF-L3.
 */
export function fullCheckIntervalMs(pairs: number): number {
	const needed = Math.max(1, pairs) / BUDGET_PER_MINUTE;
	return Math.max(FULL_CHECK_MS, Math.ceil(needed) * 60_000);
}

/** Il controllo completo e' dovuto, con il numero di copie della macchina. */
export function fullCheckDue(lastCheckAt: number, now: number, pairs = 1): boolean {
	return now - lastCheckAt >= fullCheckIntervalMs(pairs);
}

/**
 * Richieste del collegamento dovute in `minutes` minuti a Studio fermo, con
 * la sola cadenza (battito escluso: e' un messaggio del protocollo, non un
 * comando del catalogo).
 */
export function idleRequestsPerMinute(push: boolean, visible = true): number {
	const interval = headsPollIntervalMs(push, visible);
	if (interval === null) return 0;
	return 60_000 / interval;
}

/** Una copia da tenere aggiornata: chiave del giro e macchina che la possiede. */
export interface CadencePair {
	key: string;
	machine: string;
}

export interface CadenceHost {
	/** Coppie (copia locale, gemella in linea) del momento. */
	pairs(): readonly CadencePair[];
	/** Le cime di `machine` arrivano da sole (interruttore spento e capacita' negoziata)? */
	announces(machine: string): boolean;
	/** La finestra e' visibile: cambia solo la cadenza del percorso vecchio. */
	isVisible(): boolean;
	/** Rilegge le cime di una copia: e' una richiesta sul collegamento. */
	readHeads(pair: CadencePair, force: boolean): void;
	/** Riconciliazione periodica: a impronta invariata non chiede niente. */
	reconcile(): void;
	now(): number;
}

export interface CadenceTimers {
	setTimeout(handler: () => void, ms: number): number;
	clearTimeout(id: number): void;
}

const defaultTimers: CadenceTimers = {
	setTimeout: (handler, ms) => setTimeout(handler, ms) as unknown as number,
	clearTimeout: (id) => clearTimeout(id)
};

/**
 * Lo schedulatore dell'app: un tick ogni `TICK_MS`, la riconciliazione ogni
 * minuto, il controllo completo per macchina. `tick()` e' pubblico per i test,
 * che avanzano un orologio finto invece di dormire.
 */
export class CopySyncScheduler {
	private timer: number | null = null;
	private ticks = 0;
	private lastReconcile = 0;
	private lastFullCheck = new Map<string, number>();

	private readonly host: CadenceHost;
	private readonly timers: CadenceTimers;

	constructor(host: CadenceHost, timers: CadenceTimers = defaultTimers) {
		this.host = host;
		this.timers = timers;
	}

	start(): void {
		if (this.timer !== null) return;
		this.lastReconcile = this.host.now();
		this.arm();
	}

	stop(): void {
		if (this.timer === null) return;
		this.timers.clearTimeout(this.timer);
		this.timer = null;
	}

	/** «Sei tornato» (fuoco, macchina in linea, Resync): stato completo. */
	wake(): void {
		const now = this.host.now();
		this.lastReconcile = now;
		this.lastFullCheck.clear();
		for (const pair of this.host.pairs()) this.host.readHeads(pair, true);
		this.host.reconcile();
	}

	tick(): void {
		const now = this.host.now();
		if (now - this.lastReconcile >= RECONCILE_INTERVAL_MS) {
			this.lastReconcile = now;
			this.host.reconcile();
		}
		this.ticks += 1;
		const visible = this.host.isVisible();
		const pushed = new Map<string, CadencePair[]>();
		for (const pair of this.host.pairs()) {
			if (!this.host.announces(pair.machine)) {
				// Percorso vecchio (R-MI-10, D-P5): il poll di oggi, con il
				// rallentamento a finestra nascosta.
				if (!visible && this.ticks % TICKS_WHILE_HIDDEN !== 0) continue;
				this.host.readHeads(pair, false);
				continue;
			}
			const list = pushed.get(pair.machine);
			if (list) list.push(pair); else pushed.set(pair.machine, [pair]);
		}
		for (const [machine, list] of pushed) {
			const last = this.lastFullCheck.get(machine) ?? 0;
			if (!fullCheckDue(last, now, list.length)) continue;
			this.lastFullCheck.set(machine, now);
			for (const pair of list) this.host.readHeads(pair, false);
		}
	}

	private arm(): void {
		this.timer = this.timers.setTimeout(() => {
			this.timer = null;
			this.tick();
			this.arm();
		}, TICK_MS);
	}
}
