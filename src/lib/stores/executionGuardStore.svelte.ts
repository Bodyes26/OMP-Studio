/**
 * Store della protezione «una sola esecuzione per progetto e ramo» (S69,
 * R-MI-94). Le regole pure stanno in `executionGuard.ts`, il registro
 * condiviso nel backend (`link/guard.rs`); qui si orchestrano:
 * - i reclami locali (sessione/corsia in lavoro, task in spedizione);
 * - lo scambio con le copie in linea (`sync` completo, con risposta) prima di
 *   lasciar partire un agente, cosi' due avvii simultanei convergono sullo
 *   stesso vincitore;
 * - la conferma esplicita quando il lavoro noto e' su una macchina scollegata;
 * - la scelta dell'utente quando al ritorno risultano due lavori attivi.
 */

import { logicalClock } from './logicalClock.ts';
import {
	claimsForKey,
	decideExecutionGuard,
	EMPTY_GUARD_SNAPSHOT,
	executionKey,
	executionLabel,
	mergeChoices,
	mergeClaims,
	openConflicts,
	raceWinner,
	validChoiceForKey,
	type ExecutionChoice,
	type ExecutionClaim,
	type GuardConflict,
	type GuardDecision,
	type GuardMode,
	type GuardSnapshot,
	type GuardTarget
} from './executionGuard.ts';

export type GuardAction =
	| { op: 'state' }
	| { op: 'sync'; claims: ExecutionClaim[]; choices: ExecutionChoice[] }
	| { op: 'choose'; choice: ExecutionChoice };

export interface ForcePrompt {
	key: string;
	branch: string;
	execution: ExecutionClaim;
	executions: ExecutionClaim[];
	machines: string[];
	/** Nome leggibile della macchina, per l'avviso. */
	machineName(machineId: string): string;
	resolve(confirmed: boolean): void;
}

/** Tutto cio' che lo store legge dal resto dell'app, iniettabile nei test. */
export interface ExecutionGuardHost {
	selfMachineId(): string;
	onlineMachines(): Record<string, boolean>;
	/** Reclami generati dall'attivita' locale viva (sessioni, corsie). */
	localClaims(): ExecutionClaim[];
	/** Ultimi reclami visti negli snapshot delle altre macchine (anche offline). */
	hostClaims(): ExecutionClaim[];
	hostChoices(): ExecutionChoice[];
	machineName(machineId: string): string | null;
	/** Chiamata al registro Rust: locale (`null`) o su una copia in linea. */
	send(machine: string | null, action: GuardAction): Promise<GuardSnapshot>;
	/** Ascolta gli aggiornamenti emessi dal registro locale. */
	listen?(listener: (snapshot: GuardSnapshot) => void): () => void;
}

export type AcquireOutcome =
	| { kind: 'acquired'; claim: ExecutionClaim; forced: boolean }
	| { kind: 'reuse'; execution: ExecutionClaim; sameTarget: boolean; alternatives?: ExecutionClaim[] }
	| { kind: 'blocked'; decision: GuardDecision };

export interface AcquireRequest {
	/** Reclamo da depositare; `id` stabile per la stessa destinazione. */
	claim: ExecutionClaim;
	target?: GuardTarget | null;
	mode: GuardMode;
	/** Chiedere conferma all'utente quando il ramo e' occupato su una macchina spenta. */
	confirmForce?: boolean;
}

/** Tempo massimo in cui una prenotazione sopravvive senza diventare lavoro vivo. */
export const RESERVATION_TTL_MS = 15_000;

interface Reservation {
	claim: ExecutionClaim;
	at: number;
}

class ExecutionGuardStore {
	/** Ultimo riepilogo del registro Rust locale. */
	snapshot = $state<GuardSnapshot>(EMPTY_GUARD_SNAPSHOT);
	/** Reclami dei peer, per macchina: rimpiazzati in blocco a ogni loro risposta. */
	peerClaims = $state<Record<string, ExecutionClaim[]>>({});
	/** Scelte note, fuse per istante piu' recente. */
	choices = $state<Record<string, ExecutionChoice>>({});
	/** Cambia a ogni mutazione visibile (serve alla proiezione dello snapshot). */
	version = $state(0);
	forceRequest = $state.raw<ForcePrompt | null>(null);

	private readonly reservations = new Map<string, Reservation>();
	private readonly explicit = new Map<string, ExecutionClaim>();
	/**
	 * Peer in linea il cui ultimo scambio dei reclami non e' riuscito: i
	 * lavori che se ne conoscono valgono come di una macchina irraggiungibile,
	 * quindi chiedono conferma. Senza un lavoro noto sul ramo non si blocca
	 * nulla: un peer con una versione vecchia fermerebbe ogni invio (R-MI-94).
	 */
	private readonly unconfirmedPeers = new Set<string>();
	private host: ExecutionGuardHost | null = null;
	private stopListening: (() => void) | null = null;
	private forceQueue: ForcePrompt[] = [];
	private syncing: Promise<void> | null = null;
	private syncAgain = false;

	get configured(): boolean {
		return this.host !== null;
	}

	configure(host: ExecutionGuardHost): void {
		this.host = host;
		if (host.listen) {
			this.stopListening?.();
			this.stopListening = host.listen((snapshot) => this.applyLocalSnapshot(snapshot));
		}
	}

	dispose(): void {
		this.stopListening?.();
		this.stopListening = null;
	}

	/** Registra i reclami locali fissi (task in spedizione, ecc.). */
	register(claim: ExecutionClaim): void {
		this.reservations.delete(claim.id);
		this.explicit.set(claim.id, claim);
		this.touch();
	}

	unregister(claimId: string): void {
		if (!this.explicit.delete(claimId)) return;
		this.touch();
	}

	private touch(): void {
		this.version += 1;
	}

	/** Reclami locali vivi: attivita' delle sessioni + prenotazioni + espliciti. */
	localClaims(now = Date.now()): ExecutionClaim[] {
		const provider = this.host?.localClaims() ?? [];
		const providerIds = new Set(provider.map((claim) => claim.id));
		for (const [id, reservation] of this.reservations) {
			// Il lavoro e' diventato vivo con lo stesso id, oppure la
			// prenotazione e' scaduta senza mai partire.
			if (providerIds.has(id) || now - reservation.at > RESERVATION_TTL_MS) {
				this.reservations.delete(id);
			}
		}
		// La prenotazione e' un lavoro in attesa, non vivo: viaggia con la sua
		// scadenza cosi' anche le copie smettono di vederla allo scadere.
		return mergeClaims(
			provider,
			[...this.reservations.values()].map((entry) => ({
				...entry.claim,
				leaseUntil: entry.at + RESERVATION_TTL_MS
			})),
			[...this.explicit.values()]
		);
	}

	/**
	 * Tutti i reclami noti: locali, registro locale (reclami remoti), risposte
	 * dei peer e ultimi snapshot delle macchine (anche offline). Per una
	 * macchina in linea la risposta diretta del peer vince sullo snapshot
	 * vecchio.
	 */
	knownClaims(): ExecutionClaim[] {
		const self = this.host?.selfMachineId() ?? 'local';
		const connected = this.host?.onlineMachines() ?? {};
		const local = this.localClaims();
		const observedPeers = new Set(Object.keys(this.peerClaims));
		const visible = (claim: ExecutionClaim, fallbackPublisher?: string): boolean => {
			if (typeof claim.leaseUntil === 'number' && claim.leaseUntil <= Date.now()) return false;
			const publisher = claim.publisher || fallbackPublisher || claim.machineId;
			// R-MI-94: il lavoro proprio di una macchina spenta resta noto e
			// chiede conferma; un reclamo pubblicato da una finestra di un'altra
			// macchina vive finche' quella finestra e' in linea.
			if (publisher === claim.machineId) return true;
			return connected[publisher] === true;
		};
		const fromLocalRust = this.snapshot.claims.filter((claim) => {
			const publisher = claim.publisher || claim.machineId;
			if (publisher === self || observedPeers.has(publisher)) return false;
			return visible(claim, publisher);
		});
		const fromPeers = Object.values(this.peerClaims).flat().filter((claim) => visible(claim));
		const fromHosts = (this.host?.hostClaims() ?? []).filter((claim) => {
			const publisher = claim.publisher || claim.machineId;
			if (publisher === self) return false;
			// Peer in linea con una risposta recente: quella e' autoritativa,
			// lo snapshot puo' non aver ancora recepito la fine del lavoro.
			if (connected[publisher] === true && observedPeers.has(publisher)) return false;
			return visible(claim, publisher);
		});
		return mergeClaims(local, fromLocalRust, fromPeers, fromHosts);
	}

	onlineMap(): Record<string, boolean> {
		const self = this.host?.selfMachineId() ?? 'local';
		const online: Record<string, boolean> = { ...(this.host?.onlineMachines() ?? {}), [self]: true };
		// Un peer in linea che non ha confermato lo scambio non rende libero
		// il ramo: per la decisione vale come non raggiungibile.
		for (const machine of this.unconfirmedPeers) {
			if (machine !== self) online[machine] = false;
		}
		return online;
	}

	/** Scelte note: quelle del registro e quelle viste negli snapshot dei peer. */
	knownChoices(): Record<string, ExecutionChoice> {
		void this.version;
		return mergeChoices(this.choices, this.host?.hostChoices() ?? []);
	}

	/** Decisione pura sullo stato attuale (senza depositare reclami). */
	decide(key: string, target: GuardTarget | null, mode: GuardMode, force = false): GuardDecision {
		return decideExecutionGuard({
			key,
			selfMachineId: this.host?.selfMachineId() ?? 'local',
			claims: this.knownClaims(),
			online: this.onlineMap(),
			choices: this.knownChoices(),
			target,
			mode,
			force
		});
	}

	/** Cresce quando un avvio si ferma per un conflitto: il dialogo chiuso senza scelta riappare. */
	conflictBlocks = $state(0);

	/** Conflitti aperti da mostrare all'utente per la scelta. */
	get conflicts(): GuardConflict[] {
		// Legge version per ridisegnare anche quando cambiano solo i reclami locali.
		void this.version;
		return openConflicts(this.knownClaims(), this.knownChoices(), this.onlineMap());
	}

	/** Riepilogo scelto per un ramo (per la UI di conflitto). */
	chosenFor(key: string): ExecutionClaim | null {
		const claims = claimsForKey(this.knownClaims(), key);
		const choice = validChoiceForKey(this.knownChoices(), key, claims);
		return choice ? claims.find((claim) => claim.id === choice.executionId) ?? null : null;
	}

	label(claim: ExecutionClaim): string {
		return executionLabel(claim);
	}

	machineName(machineId: string, claim?: ExecutionClaim): string {
		return this.host?.machineName(machineId)?.trim() || claim?.machineName?.trim() || machineId;
	}

	/**
	 * Applica un riepilogo emesso dal registro locale (revisione monotona).
	 * `from` e' il peer che ha provocato il cambio (assente o `local` per una
	 * scrittura della finestra): i suoi reclami nello snapshot sono
	 * autoritativi e rimpiazzano quelli tenuti dalla sua ultima risposta.
	 */
	applyLocalSnapshot(snapshot: GuardSnapshot | null | undefined, from?: string | null): void {
		if (!snapshot || typeof snapshot.revision !== 'number' || !Array.isArray(snapshot.claims)) return;
		if (snapshot.revision <= this.snapshot.revision) return;
		this.snapshot = snapshot;
		const self = this.host?.selfMachineId() ?? 'local';
		if (from && from !== 'local' && from !== self) {
			const next = { ...this.peerClaims };
			next[from] = this.peerOwnClaims(from, snapshot.claims);
			this.peerClaims = next;
		}
		this.mergeKnownChoices(snapshot.choices);
		for (const claim of snapshot.claims) {
			if (claim.startedAt) logicalClock.observe(claim.startedAt);
		}
		this.touch();
	}

	private mergeKnownChoices(incoming: readonly ExecutionChoice[]): void {
		if (incoming.length === 0) return;
		for (const choice of incoming) if (choice.chosenAt) logicalClock.observe(choice.chosenAt);
		const merged = mergeChoices(this.choices, incoming);
		// Confronto economico: sostituisce solo se qualcosa e' cambiato davvero.
		if (Object.keys(merged).length !== Object.keys(this.choices).length ||
			Object.entries(merged).some(([key, choice]) => this.choices[key] !== choice)) {
			this.choices = merged;
			this.touch();
		}
	}

	/** Reclami dello snapshot pubblicati dalla finestra di `machine`. */
	private peerOwnClaims(machine: string, claims: readonly ExecutionClaim[]): ExecutionClaim[] {
		const own: ExecutionClaim[] = [];
		for (const claim of claims) {
			if (!claim || !claim.id || !claim.key) continue;
			// Un reclamo pubblicato da un'altra finestra non appartiene a questa:
			// la sua risposta non deve sostituirlo ne' cancellarlo.
			if (claim.publisher && claim.publisher !== machine) continue;
			own.push(claim.publisher ? claim : { ...claim, publisher: machine });
		}
		return own;
	}

	/** Assorbe la risposta di una macchina: i suoi reclami sono autoritativi. */
	private mergePeerResponse(machine: string, snapshot: GuardSnapshot | null | undefined): void {
		if (!snapshot || !Array.isArray(snapshot.claims)) return;
		const own = this.peerOwnClaims(machine, snapshot.claims);
		const next = { ...this.peerClaims };
		next[machine] = own;
		this.peerClaims = next;
		this.mergeKnownChoices(snapshot.choices ?? []);
		for (const claim of snapshot.claims) if (claim.startedAt) logicalClock.observe(claim.startedAt);
		this.touch();
	}

	/** Segna un peer come non confermato finche' uno scambio non riesce. */
	private markPeer(machine: string, reachable: boolean): void {
		if (reachable) {
			if (this.unconfirmedPeers.delete(machine)) this.touch();
			return;
		}
		const online = this.host?.onlineMachines() ?? {};
		if (online[machine] !== true) return;
		if (!this.unconfirmedPeers.has(machine)) {
			this.unconfirmedPeers.add(machine);
			this.touch();
		}
	}

	private async exchangePeer(machine: string, action: GuardAction): Promise<GuardSnapshot | null> {
		const host = this.host;
		if (!host) return null;
		try {
			const snapshot = await host.send(machine, action);
			this.markPeer(machine, true);
			return snapshot;
		} catch {
			// Peer caduto o rifiuto: non e' una conferma che il ramo e' libero.
			this.markPeer(machine, false);
			return null;
		}
	}

	private peerMachines(): string[] {
		const self = this.host?.selfMachineId() ?? 'local';
		const online = this.host?.onlineMachines() ?? {};
		return Object.entries(online)
			.filter(([machine, up]) => up && machine !== self)
			.map(([machine]) => machine)
			.sort();
	}

	/** Rilegge il registro locale e riallinea le copie in linea (ritorno, avvio). */
	async refresh(): Promise<void> {
		if (!this.host) return;
		try {
			this.applyLocalSnapshot(await this.host.send(null, { op: 'state' }));
		} catch {
			// Registro non ancora pronto: lo store resta con lo stato locale.
		}
		await this.syncWithPeers();
	}

	/** Manda lo stato locale a tutte le copie in linea e assorbe le risposte. */
	syncWithPeers(): Promise<void> {
		if (!this.host) return Promise.resolve();
		if (this.syncing) {
			this.syncAgain = true;
			return this.syncing;
		}
		const running = this.runSyncLoop();
		this.syncing = running;
		return running;
	}

	private async runSyncLoop(): Promise<void> {
		try {
			do {
				this.syncAgain = false;
				await this.runSync();
			} while (this.syncAgain);
		} finally {
			this.syncing = null;
		}
	}

	private async runSync(): Promise<void> {
		const host = this.host;
		if (!host) return;
		const action: GuardAction = {
			op: 'sync',
			claims: this.localClaims(),
			choices: Object.values(this.knownChoices())
		};
		try {
			this.applyLocalSnapshot(await host.send(null, action));
		} catch {
			// Si prosegue comunque: le risposte dei peer restano utili.
		}
		await Promise.all(this.peerMachines().map(async (machine) => {
			const snapshot = await this.exchangePeer(machine, action);
			if (snapshot) this.mergePeerResponse(machine, snapshot);
		}));
	}

	/**
	 * Tenta di acquisire l'esecuzione per il reclamo indicato. Prima di
	 * lasciar partire l'agente scambia lo stato con tutte le copie in linea e
	 * risolve una eventuale corsa con lo stesso vincitore su ogni macchina.
	 */
	async acquire(request: AcquireRequest): Promise<AcquireOutcome> {
		if (!this.host) {
			return { kind: 'blocked', decision: { kind: 'offline', execution: request.claim, executions: [request.claim], machines: [] } };
		}
		const host = this.host;
		const self = host.selfMachineId();
		// La decisione usa anche i reclami appena letti dal registro locale.
		try {
			this.applyLocalSnapshot(await host.send(null, { op: 'state' }));
		} catch {
			// Continua con lo stato noto.
		}
		const key = request.claim.key || executionKey(request.claim.projectKey, request.claim.branch);
		let decision = this.decide(key, request.target ?? null, request.mode);
		// Prima di fermare un avvio per un lavoro pubblicato altrove lo si chiede
		// a chi lo ha pubblicato: risposte ed eventi possono incrociarsi e
		// lasciare qui un reclamo gia' chiuso, che senza un nuovo scambio
		// bloccherebbe il ramo per sempre.
		const heldElsewhere = decision.kind !== 'allow' && !(decision.kind === 'reuse' && decision.sameTarget) &&
			claimsForKey(this.knownClaims(), key).some((claim) => (claim.publisher || claim.machineId) !== self);
		if (heldElsewhere) {
			await this.syncWithPeers();
			decision = this.decide(key, request.target ?? null, request.mode);
		}
		let forced = false;
		if (decision.kind === 'reuse') {
			return {
				kind: 'reuse',
				execution: decision.execution,
				sameTarget: decision.sameTarget,
				...('alternatives' in decision && decision.alternatives ? { alternatives: decision.alternatives } : {})
			};
		}
		if (decision.kind === 'conflict' || decision.kind === 'busy') {
			if (decision.kind === 'conflict') this.conflictBlocks++;
			return { kind: 'blocked', decision };
		}
		if (decision.kind === 'offline') {
			if (!request.confirmForce) return { kind: 'blocked', decision };
			const confirmed = await this.requestForce(decision, key);
			if (!confirmed) return { kind: 'blocked', decision };
			forced = true;
			// Dopo la conferma si rilegge: nel frattempo l'altra macchina puo'
			// essere tornata o aver confermato anche lei.
			try {
				this.applyLocalSnapshot(await host.send(null, { op: 'state' }));
			} catch {
				// Resta lo stato noto.
			}
			decision = this.decide(key, request.target ?? null, request.mode, true);
			if (decision.kind === 'conflict' || decision.kind === 'busy') {
				if (decision.kind === 'conflict') this.conflictBlocks++;
				return { kind: 'blocked', decision };
			}
			if (decision.kind === 'reuse') {
				return { kind: 'reuse', execution: decision.execution, sameTarget: decision.sameTarget };
			}
		}

		const startedAt = request.claim.startedAt || logicalClock.now();
		const claim: ExecutionClaim = {
			...request.claim,
			key,
			startedAt,
			machineId: request.claim.machineId || self,
			forced: forced || request.claim.forced === true
		};
		// Prenotazione sincrona: un secondo avvio nello stesso processo la vede
		// subito, prima di qualunque attesa di rete.
		this.reservations.set(claim.id, { claim, at: Date.now() });
		this.touch();
		const action: GuardAction = {
			op: 'sync',
			claims: this.localClaims(),
			choices: Object.values(this.knownChoices())
		};
		const aggregate: GuardSnapshot[] = [];
		try {
			this.applyLocalSnapshot(await host.send(null, action));
		} catch {
			// Il registro locale non risponde: il reclamo resta in memoria e
			// si scambia lo stesso con i peer.
		}
		await Promise.all(this.peerMachines().map(async (machine) => {
			const snapshot = await this.exchangePeer(machine, action);
			if (snapshot) {
				aggregate.push(snapshot);
				this.mergePeerResponse(machine, snapshot);
			}
		}));
		const allClaims = mergeClaims(
			this.knownClaims(),
			this.snapshot.claims,
			aggregate.flatMap((snapshot) => snapshot.claims ?? [])
		);
		// Alla corsa partecipano solo i lavori raggiungibili: un reclamo noto
		// su una macchina spenta resta come avviso offline, non ruba la corsa
		// a una partenza forzata in locale.
		const online = this.onlineMap();
		const racing = allClaims.filter((entry) => entry.machineId === self || online[entry.machineId] === true);
		const race = raceWinner(racing, key, claim.id);
		if (!race.won) {
			// Un'altra copia ha vinto la corsa: si ritira il reclamo prima di
			// avviare qualunque cosa.
			this.reservations.delete(claim.id);
			this.touch();
			await this.pushState();
			const winner = race.winner;
			if (winner && request.target && winner.machineId === request.target.machineId &&
				((request.target.sessionId && winner.sessionId === request.target.sessionId) ||
					(request.target.laneId && winner.laneId === request.target.laneId))) {
				return { kind: 'reuse', execution: winner, sameTarget: true };
			}
			const executions = claimsForKey(allClaims, key);
			if (executions.length > 1 && !validChoiceForKey(this.knownChoices(), key, executions)) {
				return { kind: 'blocked', decision: { kind: 'conflict', executions, blocked: true } };
			}
			const execution = winner ?? executions[0];
			const online = this.onlineMap();
			if (execution && online[execution.machineId] !== true && execution.machineId !== self) {
				return {
					kind: 'blocked',
					decision: { kind: 'offline', execution, executions, machines: [execution.machineId] }
				};
			}
			return execution
				? { kind: 'blocked', decision: { kind: 'busy', execution } }
				: { kind: 'blocked', decision: { kind: 'conflict', executions, blocked: true } };
		}
		return { kind: 'acquired', claim, forced: claim.forced === true };
	}

	/** Rilascia un reclamo locale (fine lavoro, avvio fallito, annullamento). */
	async release(claimId: string): Promise<void> {
		const reserved = this.reservations.delete(claimId);
		if (!this.explicit.delete(claimId) && !reserved) return;
		this.touch();
		await this.pushState();
	}

	/** Manda lo stato locale aggiornato al registro e alle copie in linea. */
	private async pushState(): Promise<void> {
		const host = this.host;
		if (!host) return;
		const action: GuardAction = {
			op: 'sync',
			claims: this.localClaims(),
			choices: Object.values(this.knownChoices())
		};
		try {
			this.applyLocalSnapshot(await host.send(null, action));
		} catch {
			// Resta coerente in memoria.
		}
		await Promise.all(this.peerMachines().map(async (machine) => {
			const snapshot = await this.exchangePeer(machine, action);
			if (snapshot) this.mergePeerResponse(machine, snapshot);
		}));
	}

	/**
	 * Sceglie quale dei due lavori proseguire dopo una forzatura. La scelta
	 * viaggia su tutte le copie in linea e non ferma ne' unisce i processi.
	 */
	async choose(key: string, executionId: string): Promise<ExecutionChoice | null> {
		const claims = claimsForKey(this.knownClaims(), key);
		if (!claims.some((claim) => claim.id === executionId)) return null;
		const choice: ExecutionChoice = {
			key,
			executionId,
			chosenAt: logicalClock.now(),
			machineId: this.host?.selfMachineId() ?? 'local'
		};
		this.choices = mergeChoices(this.choices, [choice]);
		this.touch();
		const host = this.host;
		if (!host) return choice;
		const action: GuardAction = { op: 'choose', choice };
		try {
			this.applyLocalSnapshot(await host.send(null, action));
		} catch {
			// Resta la scelta locale.
		}
		await Promise.all(this.peerMachines().map(async (machine) => {
			const snapshot = await this.exchangePeer(machine, action);
			if (snapshot) this.mergePeerResponse(machine, snapshot);
		}));
		return choice;
	}

	/** Avviso di conferma per un ramo occupato su una macchina spenta. */
	requestForce(
		decision: Extract<GuardDecision, { kind: 'offline' }>,
		key: string
	): Promise<boolean> {
		const execution = decision.execution;
		const { promise, resolve } = Promise.withResolvers<boolean>();
		const prompt: ForcePrompt = {
			key,
			branch: execution.branch,
			execution,
			executions: decision.executions,
			machines: decision.machines,
			machineName: (machineId) => this.machineName(machineId, execution),
			resolve: (confirmed) => {
				if (this.forceRequest === prompt) {
					this.forceRequest = this.forceQueue.shift() ?? null;
				} else {
					this.forceQueue = this.forceQueue.filter((entry) => entry !== prompt);
				}
				resolve(confirmed);
			}
		};
		if (this.forceRequest) {
			// Una domanda alla volta: le successive aspettano il loro turno.
			this.forceQueue.push(prompt);
		} else {
			this.forceRequest = prompt;
		}
		return promise;
	}

	/** Risposta del dialogo all'avviso in corso. */
	answerForce(confirmed: boolean): void {
		this.forceRequest?.resolve(confirmed);
	}
}

export const executionGuardStore = new ExecutionGuardStore();
export const EXECUTION_GUARD_STORE_KEY = 'executionGuardStore';
export function createExecutionGuardStore(): ExecutionGuardStore {
	return new ExecutionGuardStore();
}
export type { ExecutionGuardStore };
