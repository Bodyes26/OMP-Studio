// Client del canale RPC: un processo `omp --mode rpc-ui` per istanza.
//
// Il trasporto vero sta in Rust (`src-tauri/src/rpc/mod.rs`), che riassembla
// i `rpc_chunk`, negozia il protocollo v2 e coalesce i delta di streaming.
// Qui restano tre cose: correlare le risposte, non lasciare promise appese, e
// consegnare i frame non-risposta a chi li riduce.

import { BackendRouteError, Channel, invoke as backendInvoke, LOCAL_MACHINE, type MachineId, type BackendCommand, type InvokeArgs } from '#lib/backend/ipc.ts';
import { RPC_FEATURES } from '#lib/usage/catalog.ts';
import { trackUsage } from '#lib/usage/track.ts';
import type {
	AbortAndRestoreQueueResult,
	AgentSessionEvent,
	ExtensionUiResponse,
	LoginProviderInfo,
	RpcCommand,
	RpcResponse
} from './wire';
import {
	buildHangReport,
	frameLabel,
	getRecentFrames,
	newTally,
	noteReceived,
	type BackendDiagnostics,
	type ClientTally,
	type ClientTallySnapshot
} from './hangReport';
import { m as msg } from '#lib/paraglide/messages.js';
import { studioLog } from '#lib/diagnostics/studioLog.ts';

/** Timeout di default per richiesta. Un comando che non risponde entro un
 *  minuto e' un comando perso: senza timeout la promise resterebbe appesa. */
const DEFAULT_TIMEOUT_MS = 60_000;

/** `compact` e `handoff` fanno una chiamata al modello e `bash` esegue un
 *  comando arbitrario: per tutti e tre il minuto non basta. Una build o una
 *  suite di test superano regolarmente i 60 s, e il rigetto anticipato
 *  lascerebbe il comando in esecuzione senza nessuno che ne raccoglie l'esito. */
const SLOW_COMMAND_TIMEOUT_MS = 300_000;
const SLOW_COMMANDS: Record<string, true> = { compact: true, handoff: true, bash: true };

/** `login` puo' restare in attesa di un intero flusso OAuth interattivo nel
 *  browser dell'utente: ne' il timeout standard ne' quello "lento" bastano.
 *  Stesso valore del client RPC di riferimento di omp. */
const LOGIN_TIMEOUT_MS = 600_000;

/** La dettatura puo' inizializzare un modello STT locale o trascrivere in
 *  coda: stesso margine del client RPC di omp (10 minuti). Un timeout non
 *  annulla la cattura lato omp: la sessione invia comunque `dictation_stop`. */
const DICTATION_TIMEOUT_MS = 600_000;
const DICTATION_COMMANDS: Record<string, true> = { dictation_start: true, dictation_stop: true };

/** `abort`, `abort_bash` e `abort_and_restore_queue` hanno priorita' massima e
 *  non devono mai attendere il timeout di un minuto: l'interruzione deve agire
 *  subito, e se omp e' bloccato la risposta di ripristino va persa in fretta
 *  (l'escalation a `forceKill` resta comunque disponibile). */
const FAST_COMMAND_TIMEOUT_MS = 4_000;
const FAST_COMMANDS: Record<string, true> = {
	abort: true,
	abort_bash: true,
	abort_and_restore_queue: true,
	// omp lo esegue fuori dalla coda dei comandi e risponde subito.
	btw_cancel: true
};

/** Comandi accessori: riaffermano una preferenza o accendono un canale. Se la
 *  risposta arriva dopo un minuto la sessione e' gia' cambiata e il valore non
 *  serve piu'; con omp occupato dietro decine di MB di progressi (S14) il
 *  minuto era una attesa inutile. Timeout breve e ritentativo silenzioso al
 *  prossimo `ready` (D1). */
const SET_COMMAND_TIMEOUT_MS = 8_000;
const SET_COMMANDS: Record<string, true> = {
	set_steering_mode: true,
	set_follow_up_mode: true,
	set_interrupt_mode: true,
	set_cache_warming: true,
	set_subagent_subscription: true,
	set_ask_dialog: true,
	set_event_filter: true
};

/** Frame arrivati durante l'attesa che bastano a dire «omp sta lavorando, la
 *  risposta e' in coda» invece di «il comando e' bloccato». Il primo frame
 *  puo' essere un delta gia' in volo all'invio; due no. */
const FRAMES_DURING_WAIT_BUSY = 2;

/** Un rapporto di blocco al massimo ogni tanto: un blocco fa scadere in
 *  cascata tutte le richieste in volo, e basta fotografarlo una volta. */
const HANG_REPORT_MIN_INTERVAL_MS = 30_000;
/** Tetto alle `invoke` del rapporto: se anche l'IPC e' fermo, l'errore al
 *  chiamante non deve aspettare oltre. */
const HANG_REPORT_INVOKE_TIMEOUT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => setTimeout(() => reject(new Error(msg.l10n_agent_rpc_no_response({ seconds: ms / 1000 }))), ms))
	]);
}
export interface RpcError extends Error {
	code?: string;
	command?: string;
	/**
	 * Solo per gli invii duraturi (R-MI-95): `true` quando il messaggio puo'
	 * essere gia' stato scritto a omp e la risposta e' andata persa. `false`
	 * quando l'errore dimostra che il comando non e' partito.
	 */
	deliveryUnknown?: boolean;
}

interface Pending {
	id: string;
	command: string;
	resolve: (data: unknown) => void;
	reject: (error: RpcError) => void;
	timer: number;
	sentAt: number;
}

function rpcError(message: string, command?: string, code?: string, deliveryUnknown?: boolean): RpcError {
	const error = new Error(message) as RpcError;
	error.command = command;
	error.code = code;
	if (deliveryUnknown !== undefined) error.deliveryUnknown = deliveryUnknown;
	return error;
}

/** Codici del collegamento che dimostrano che la richiesta non e' partita. */
const NOT_DELIVERED_LINK_CODES: Record<string, true> = {
	link_disabled: true,
	pairing_revoked: true,
	permission_denied: true,
	version_incompatible: true,
	machine_unreachable: true,
	path_outside_roots: true,
	invalid_host_snapshot: true
};

/**
 * Un `rpc_send` fallito prima della scrittura e' certo non inviato; un
 * guasto di trasporto o un timeout possono invece arrivare dopo che l'host ha
 * gia' scritto a omp. In dubbio si dice incerto, mai "non inviato".
 */
function deliveryUnknownAfterInvokeError(error: unknown, remote: boolean): boolean {
	if (error instanceof BackendRouteError) return false;
	if (error && typeof error === 'object' && 'name' in error && error.name === 'BackendRouteError') return false;
	const raw = (error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '')).trim();
	const code = raw.split(':', 1)[0].trim();
	if (code === 'timeout_unknown_outcome' || code === 'link_not_responding') return true;
	if (NOT_DELIVERED_LINK_CODES[code] === true) return false;
	// Sulla macchina locale l'errore e' del comando `rpc_send` stesso, che ha
	// rifiutato prima di scrivere su stdin. Su una remota un errore sconosciuto
	// puo' essere un guasto del collegamento a scrittura avvenuta: incerto.
	return remote;
}


export class OmpRpcClient {
	private rpcId: number | null = null;
	/**
	 * Generazione dell'apertura corrente. Un `open()` piu' recente (o un
	 * `close()`) rende stale quello in volo: i suoi frame non vanno ridotti e
	 * il suo processo, se nasce comunque, va chiuso. Senza questo contatore
	 * due processi omp restavano vivi sullo stesso progetto e spingevano
	 * entrambi i loro eventi nello stesso riduttore.
	 */
	private openEpoch = 0;
	private processEpoch = 0;
	private seq = 0;
	/**
	 * Le risposte di omp arrivano a ogni finestra iscritta alla sessione, e una
	 * finestra ricaricata riprende un processo che puo' ancora rispondere ai
	 * comandi della finestra di prima: id solo numerici si scambierebbero le
	 * risposte. Il prefisso casuale le tiene distinte.
	 */
	private readonly requestPrefix = `${crypto.randomUUID().slice(0, 8)}-`;
	private readonly pending = new Map<string, Pending>();
	private eventHandler: ((event: AgentSessionEvent) => void) | null = null;
	private closed = false;
	/** Frame consegnati dal Channel dell'apertura corrente: confrontati con
	 *  quelli spediti dal sink Rust della stessa finestra dicono se il Channel
	 *  si e' fermato. Con una sessione ospitata altrove quei contatori sono di
	 *  un'altra macchina e non si confrontano (vedi `reportHang`). */
	private tally: ClientTally = newTally();
	private lastHangReportAt = 0;
	get id(): number | null {
		return this.rpcId;
	}
	/** Generazione dell'apertura: ogni processo omp ne ha una sua, mai riusata. */
	get epoch(): number {
		return this.processEpoch;
	}
	get isOpen(): boolean {
		return this.rpcId !== null && !this.closed;
	}

	readonly machine: MachineId;
	constructor(machine: MachineId = LOCAL_MACHINE) { this.machine = machine; }

	private invoke<T>(command: BackendCommand, args?: InvokeArgs): Promise<T> {
		return backendInvoke<T>(command, args, { machine: this.machine });
	}

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.eventHandler = handler;
		return () => {
			if (this.eventHandler === handler) {
				this.eventHandler = null;
			}
		};
	}

	async open(
		cwd: string,
		resume?: string | null,
		opts?: {
 			laneId?: string | null;
 			projectId?: string | null;
 			attachRpcId?: number;
 			continueLast?: boolean;
			model?: string | null;
			automationOrigin?: string | null;
			readOnly?: boolean;
			allowedRoots?: string[];
			maxCostUsd?: number | null;
			preventPayg?: boolean;
			executionId?: string | null;
			/** Agente a parte di Studio Design (SD-021): sola lettura sul progetto. */
			designClaim?: string | null;
		}
	): Promise<number> {
		return this.openChannel('rpc_open', {
			cwd,
			resume: resume ?? null,
			laneId: opts?.laneId ?? null,
			projectId: opts?.projectId ?? null,
			...(opts?.attachRpcId != null ? { attachRpcId: opts.attachRpcId } : {}),
			continueLast: opts?.continueLast ?? false,
			model: opts?.model ?? null,
			automationOrigin: opts?.automationOrigin ?? null,
			readOnly: opts?.readOnly ?? null,
			allowedRoots: opts?.allowedRoots ?? null,
			maxCostUsd: opts?.maxCostUsd ?? null,
			preventPayg: opts?.preventPayg ?? null,
			executionId: opts?.executionId ?? null,
			...(opts?.designClaim ? { designClaim: opts.designClaim } : {})
		});
	}

	async openLab(opts: {
		workspacePath: string;
		projectPath: string | null;
		prototypeId: string;
		projectId?: string | null;
		laneId?: string | null;
		resume?: string | null;
		continueLast?: boolean;
		model?: string | null;
	}): Promise<number> {
		return this.openChannel('rpc_open_lab', {
			workspacePath: opts.workspacePath,
			projectPath: opts.projectPath ?? null,
			prototypeId: opts.prototypeId,
			projectId: opts.projectId ?? null,
			laneId: opts.laneId ?? null,
			resume: opts.resume ?? null,
			continueLast: opts.continueLast ?? false,
			model: opts.model ?? null
		});
	}

	private async openChannel(command: 'rpc_open' | 'rpc_open_lab', args: Record<string, unknown>): Promise<number> {
		const epoch = ++this.openEpoch;
		this.processEpoch++;
		const channel = new Channel<unknown>();
		const tally = (this.tally = newTally());
		// Una sessione ripresa dopo una ricarica della finestra rimanda il suo
		// `ready` dentro `rpc_open`, prima che l'id arrivi qui: il riduttore
		// partirebbe con l'insediamento su un client ancora senza id. I frame
		// aspettano l'id, nell'ordine in cui sono arrivati.
		let early: Array<{ payload: unknown; index: number }> | null = [];
		channel.onmessage = (payload) => {
			const index = tally.count++;
			tally.lastAt = Date.now();
			// Frame di un processo superato: la sessione ne sta aprendo un
			// altro. Ridurli significherebbe insediarsi sul primo processo
			// pronto invece che su quello richiesto, e con una sessione nuova
			// e vuota il transcript ricostruito resta vuoto per sempre.
			if (epoch !== this.openEpoch) return;
			if (early) {
				early.push({ payload, index });
				return;
			}
			this.receive(payload, index);
		};
		this.rpcId = null;
		this.closed = false;
		const rpcId = await this.invoke<number>(command, { ...args, onEvent: channel });
		// Un'apertura superata o chiusa nel frattempo: il processo e' nato ed
		// e' vivo, e senza questa chiusura resterebbe a tenere la sessione.
		if (this.closed || epoch !== this.openEpoch) {
			early = null;
			void this.invoke('rpc_close', { rpcId }).catch(() => {});
			return rpcId;
		}
		this.rpcId = rpcId;
		const buffered = early;
		early = null;
		// Puo' contenere `studio_exit` di un avvio fallito: `receive` chiude il
		// client e il riduttore lo racconta.
		for (const frame of buffered) this.receive(frame.payload, frame.index);
		return rpcId;
	}

	/**
	 * L'overlay appartiene al processo, non alla configurazione globale di omp.
	 * `into`/`from` viaggiano con `enabled`: omp risolve la destinazione quando
	 * `enabled` diventa vero.
	 */
	async setPrewalk(enabled: boolean, targets: { into?: string; from?: string } = {}): Promise<void> {
		if (this.rpcId === null || this.closed) throw rpcError(msg.l10n_agent_rpc_session_not_open(), 'prewalk');
		await this.invoke('rpc_set_prewalk', {
			rpcId: this.rpcId,
			enabled,
			into: targets.into ?? null,
			from: targets.from ?? null
		});
	}

	/**
	 * Manda un comando e risolve con il suo `data`. La correlazione e' per
	 * `id`, mai per ordine: `bash` e' dispatchato in concorrenza e l'ordine di
	 * emissione non e' garantito dal protocollo.
	 */
	async send<T = unknown>(command: RpcCommand, options?: { requestId?: string }): Promise<T> {
		if (this.rpcId === null || this.closed) {
			throw rpcError(msg.l10n_agent_rpc_session_not_open(), command.type, 'closed', false);
		}
		// R-MI-95: un invio duraturo porta il proprio identificativo sul filo,
		// lo stesso che l'host registra nella ricevuta e che il mittente
		// conserva con la bozza. Due testi uguali restano due invii distinti.
		const id = options?.requestId ?? `${this.requestPrefix}${++this.seq}`;
		// `/compact <modo>` passa da `prompt` ma fa la stessa chiamata al modello di `compact`.
		const slowPrompt = command.type === 'prompt' && /^\/compact(\s|$)/.test(command.message);
		const timeoutMs =
			command.type === 'login'
				? LOGIN_TIMEOUT_MS
				: DICTATION_COMMANDS[command.type] === true
					? DICTATION_TIMEOUT_MS
					: SLOW_COMMANDS[command.type] === true || slowPrompt
						? SLOW_COMMAND_TIMEOUT_MS
						: FAST_COMMANDS[command.type] === true
							? FAST_COMMAND_TIMEOUT_MS
							: SET_COMMANDS[command.type] === true
								? SET_COMMAND_TIMEOUT_MS
								: DEFAULT_TIMEOUT_MS;
		const { promise, resolve, reject } = Promise.withResolvers<unknown>();
		// Il rifiuto puo' arrivare mentre `rpc_send` e' ancora in volo (canale
		// lento, risposta vecchia, chiusura): senza un gestore subito la WebView
		// lo registra come promessa rifiutata non gestita anche se il chiamante
		// lo intercetta un istante dopo.
		promise.catch(() => {});
		const sentAt = Date.now();
		// Frame arrivati mentre questa richiesta aspetta: distinguono omp
		// occupato (scrive, ma la risposta e' in coda dietro i suoi progressi)
		// da un comando fermo dentro omp.
		const framesAtSend = this.tally.count;

		const timer = window.setTimeout(() => {
			this.pending.delete(id);
			const message = msg.l10n_agent_rpc_no_response_command({
				command: command.type,
				seconds: timeoutMs / 1000
			});
			const framesDuringWait = this.tally.count - framesAtSend;
			const busy = framesDuringWait >= FRAMES_DURING_WAIT_BUSY;
			// Con omp occupato la risposta non e' persa: e' in coda dietro i
			// suoi frame. Un rapporto di blocco direbbe la cosa sbagliata e il
			// ritentativo silenzioso la recupera al prossimo `ready`.
			if (busy) {
				studioLog.info(
					'transport',
					`"${command.type}" senza risposta in ${timeoutMs / 1000}s con ${framesDuringWait} frame ricevuti: omp occupato, nessun rapporto`
				);
				reject(rpcError(message, command.type, 'busy', true));
				return;
			}
			void this.reportHang(id, command.type, sentAt, timeoutMs, framesDuringWait).then((path) =>
				reject(
					rpcError(
						path ? msg.l10n_agent_rpc_timeout_with_report({ message, path }) : message,
						command.type,
						'timeout',
						true
					)
				)
			);
		}, timeoutMs);

		this.pending.set(id, { id, command: command.type, resolve, reject, timer, sentAt });
		try {
			await this.invoke('rpc_send', { rpcId: this.rpcId, line: JSON.stringify({ id, ...command }) });
		} catch (error) {
			window.clearTimeout(timer);
			this.pending.delete(id);
			throw rpcError(
				error instanceof Error ? error.message : String(error),
				command.type,
				'transport',
				deliveryUnknownAfterInvokeError(error, this.machine !== LOCAL_MACHINE)
			);
		}
		const result = (await promise) as T;
		const feature = RPC_FEATURES[command.type];
		if (feature) trackUsage(feature);
		return result;
	}

	/** Elenco dei provider OAuth disponibili per il login, con stato di autenticazione corrente. */
	async getLoginProviders(): Promise<LoginProviderInfo[]> {
		const data = await this.send<{ providers: LoginProviderInfo[] }>({ type: 'get_login_providers' });
		return data.providers;
	}

	/**
	 * Avvia il login OAuth per un provider. Il server risponde emettendo una
	 * `open_url` extension_ui_request per l'URL di autenticazione (ed
	 * eventualmente una `input` per il codice incollato): entrambe arrivano
	 * come normali frame sul canale eventi, gestite dal riduttore di sessione.
	 */
	async login(providerId: string): Promise<{ providerId: string }> {
		return this.send({ type: 'login', providerId });
	}

	/** Risposta a una `extension_ui_request`: fuori dal canale delle risposte. */
	async respondUi(response: ExtensionUiResponse): Promise<void> {
		if (this.rpcId === null || this.closed) return;
		try {
			await this.invoke('rpc_send', { rpcId: this.rpcId, line: JSON.stringify(response) });
		} catch (error) {
			if (error && typeof error === 'object' && 'code' in error &&
				(error.code === 'ui_already_answered' || error.code === 'ui_request_closed')) {
				throw rpcError('message' in error ? String(error.message) : 'Already answered', 'extension_ui_response', error.code);
			}
			throw error;
		}
	}

	/**
	 * Interrompe l'agente con priorita' massima:
	 * 1. Fa fallire immediatamente tutte le richieste in volo non-abort,
	 *    sbloccando i chiamanti senza attendere timeout di rete o del modello.
	 * 2. Invia i comandi `abort` e `abort_bash` a omp su stdin.
	 */
	async abort(): Promise<void> {
		if (this.rpcId === null || this.closed) return;
		this.abortPendingRequests(msg.l10n_agent_tool_interrupted_by_user());
		const rpcId = this.rpcId;
		const abortId = `${this.requestPrefix}${++this.seq}`;
		const abortBashId = `${this.requestPrefix}${++this.seq}`;
		try {
			await this.invoke('rpc_abort', { rpcId }).catch(() =>
				Promise.allSettled([
					this.invoke('rpc_send', { rpcId, line: JSON.stringify({ id: abortId, type: 'abort' }) }),
					this.invoke('rpc_send', { rpcId, line: JSON.stringify({ id: abortBashId, type: 'abort_bash' }) })
				])
			);
		} catch (error) {
			console.warn('Errore invio frame abort su RPC:', error);
		}
	}

	/**
	 * Forza l'arresto immediato dell'agente e dell'intero albero di processi figli (SIGKILL / taskkill).
	 */
	async forceKill(): Promise<void> {
		if (this.rpcId === null || this.closed) return;
		this.abortPendingRequests(msg.l10n_agent_tool_forced_stop());
		const rpcId = this.rpcId;
		try {
			await this.invoke('rpc_force_kill', { rpcId }).catch(() =>
				this.invoke('force_kill_session', { rpcId })
			);
		} catch (error) {
			console.warn('Errore invocazione force kill su RPC:', error);
		}
	}

	/** Fa fallire tutte le richieste ordinarie in volo con stato abortito. */
	abortPendingRequests(reason: string) {
		for (const [id, entry] of this.pending.entries()) {
			if (FAST_COMMANDS[entry.command] === true) continue;
			window.clearTimeout(entry.timer);
			this.pending.delete(id);
			// Un prompt gia' scritto puo' essere stato ammesso anche se l'utente
			// ha interrotto: l'assenza di risposta non prova il mancato invio.
			entry.reject(rpcError(reason, entry.command, 'aborted', true));
		}
	}

	/**
	 * Stop con recupero della coda. `abort_and_restore_queue` e' l'unico comando
	 * la cui risposta ci serve: `abortPendingRequests` cancella tutto il resto
	 * PRIMA dell'invio (come `abort`), poi la richiesta parte dal percorso
	 * normale e si attende con il suo timeout. Cosi' le altre promise in volo si
	 * sbloccano subito senza rischiare di uccidere l'unica risposta utile, e se
	 * il processo e' bloccato la richiesta scade mentre `forceKill` (una `invoke`
	 * a se') resta comunque disponibile.
	 *
	 * Un omp piu' vecchio del 18.4.4 non conosce il comando: in quel caso si
	 * ripiega sull'`abort` semplice, che ferma il turno ma non restituisce la
	 * coda. Il ripiego e' innocuo anche quando la risposta si e' solo persa,
	 * perche' l'abort di omp e' idempotente.
	 */
	async abortAndRestoreQueue(): Promise<AbortAndRestoreQueueResult | null> {
		if (this.rpcId === null || this.closed) return null;
		this.abortPendingRequests(msg.l10n_agent_tool_interrupted_by_user());
		const rpcId = this.rpcId;
		// `abort_and_restore_queue` fa l'abort del turno, `abort_bash` ferma il
		// processo figlio in corso e sblocca i buffer di delta lato Rust.
		void this.invoke('rpc_send', { rpcId, line: JSON.stringify({ id: `${this.requestPrefix}${++this.seq}`, type: 'abort_bash' }) }).catch(
			() => {}
		);
		try {
			const data = await this.send<AbortAndRestoreQueueResult>({ type: 'abort_and_restore_queue' });
			return data ?? null;
		} catch (error) {
			console.warn('abort_and_restore_queue non disponibile, ripiego su abort:', error);
			void this.abort();
			return null;
		}
	}

	async close(replacing = false): Promise<void> {
		const rpcId = this.rpcId;
		this.closed = true;
		this.rpcId = null;
		// Un'apertura ancora in volo non ha ancora un `rpcId` da chiudere: la
		// generazione la invalida, e il processo verra' chiuso appena nasce.
		this.openEpoch++;
		this.failAllPending(msg.l10n_agent_rpc_closed());
		if (rpcId === null) return;
		try {
			await this.invoke('rpc_close', { rpcId, replacing });
		} catch (error) {
			// La sottoscrizione l'ha gia' chiusa il collegamento in locale: una
			// macchina irraggiungibile a questo punto non e' un errore della
			// chat, e propagarlo faceva fallire `close()`/`reopen()`.
			if (!(error instanceof BackendRouteError)) throw error;
			studioLog.warn('transport', `rpc_close non consegnato: ${error.reason}`);
		}
	}

	/** Chiamata dal riduttore quando arriva `studio_exit`. */
	markExited() {
		this.closed = true;
		this.rpcId = null;
		this.failAllPending(msg.l10n_agent_omp_terminated());
	}

	private failAllPending(reason: string) {
		for (const entry of this.pending.values()) {
			window.clearTimeout(entry.timer);
			entry.reject(rpcError(reason, entry.command, 'closed', true));
		}
		this.pending.clear();
	}

	/**
	 * Fotografa il trasporto quando un comando resta senza risposta e scrive
	 * il rapporto nella cartella dei log. Restituisce il percorso, o `null` se
	 * il rapporto e' stato saltato o non si e' potuto scrivere. Non rigetta mai:
	 * chi la chiama deve comunque far fallire il comando.
	 */
	private async reportHang(
		commandId: string,
		command: string,
		sentAt: number,
		timeoutMs: number,
		framesDuringWait: number
	): Promise<string | null> {
		const rpcId = this.rpcId;
		const started = Date.now();
		if (rpcId === null || started - this.lastHangReportAt < HANG_REPORT_MIN_INTERVAL_MS) return null;
		this.lastHangReportAt = started;
		// Copia ora: mentre si attende il backend possono arrivare altri frame.
		const client: ClientTallySnapshot = {
			count: this.tally.count,
			lastAt: this.tally.lastAt,
			recent: getRecentFrames(this.tally)
		};
		const pending = [...this.pending.values()].map((entry) => ({ id: entry.id, command: entry.command, sentAt: entry.sentAt }));
		let backend: BackendDiagnostics | null = null;
		let backendError: string | null = null;
		try {
			backend = await withTimeout(this.invoke<BackendDiagnostics>('rpc_diagnostics', { rpcId }), HANG_REPORT_INVOKE_TIMEOUT_MS);
		} catch (error) {
			backendError = error instanceof Error ? error.message : String(error);
		}
		const report = buildHangReport({
			// L'istante del backend, se c'e': e' quello dei suoi contatori.
			now: backend?.transport.nowMs ?? Date.now(),
			commandId,
			command,
			sentAt,
			timeoutMs,
			client,
			pending,
			backend,
			backendError,
			// `rpc_diagnostics` e' instradato alla macchina della sessione: per
			// una sessione ospitata altrove i suoi contatori sono di un Channel
			// che non e' questo (S1-rpc-01).
			remote: this.machine !== LOCAL_MACHINE,
			framesDuringWait
		});
		console.error('[rpc-hang]', report.verdict.join(' | '));
		try {
			return await withTimeout(
				backendInvoke<string>('rpc_write_hang_report', { report: JSON.stringify(report, null, 2) }),
				HANG_REPORT_INVOKE_TIMEOUT_MS
			);
		} catch (error) {
			console.error('[rpc-hang] scrittura del rapporto fallita:', error, report);
			return null;
		}
	}

	private receive(payload: unknown, index: number) {
		if (this.closed) return;
		let frame: unknown;
		let chars = 0;
		if (typeof payload === 'string') {
			chars = payload.length;
			try {
				frame = JSON.parse(payload);
			} catch (error) {
				noteReceived(this.tally, index, chars, '<illeggibile>', Date.now());
				console.error('Frame RPC illeggibile:', error, payload.slice(0, 400));
				return;
			}
		} else {
			// Con Channel<InvokeResponseBody> Tauri consegna al WebView l'oggetto gia'
			// deserializzato senza doppio parse JSON.
			frame = payload;
			if (payload && typeof payload === 'object' && 'delta' in payload && typeof payload.delta === 'string') {
				chars = payload.delta.length;
			}
		}
		if (!frame || typeof frame !== 'object') return;
		const event = frame as AgentSessionEvent;
		noteReceived(this.tally, index, chars, frameLabel(event), Date.now());
		if (event.type === 'studio_session_changed' &&
			typeof event.requestId === 'string' && event.requestId.startsWith(this.requestPrefix)) return;

		if (event.type === 'studio_rebind') {
			if (typeof event.rpcId !== 'number' || !Number.isSafeInteger(event.rpcId) || event.rpcId < 1) return;
			this.failAllPending(msg.l10n_agent_rpc_closed());
			this.rpcId = event.rpcId;
			this.processEpoch++;
		}

		if (event.type === 'response') {
			this.settle(frame as RpcResponse);
			return;
		}
		if (event.type === 'studio_exit') {
			this.closed = true;
			this.rpcId = null;
			this.abortPendingRequests(msg.l10n_agent_omp_terminated());
		}
		try {
			this.eventHandler?.(event);
		} catch (error) {
			// Channel avanza l'indice solo dopo il ritorno di onmessage:
			// propagare qui un errore del riduttore bloccherebbe per sempre
			// anche gli eventi successivi e le risposte ai comandi.
			// Rilanciarlo fuori dalla callback preserva errore e stack nei
			// diagnostici del WebView senza avvelenare il trasporto.
			queueMicrotask(() => { throw error; });
		}
	}

	private settle(response: RpcResponse) {
		// Le risposte senza `id` esistono per contratto: comando ignoto e
		// `command: "parse"`. La correlazione si fa sul nome del comando, mai
		// sull'anzianita': rigettare la richiesta piu' vecchia significava far
		// fallire un `prompt` legittimo ancora in volo per colpa di un frame
		// malformato che non lo riguardava. Se nessuna richiesta in sospeso
		// porta quel nome, si lascia decidere al timeout: e' l'unica rete che
		// non inventa una vittima.
		if (typeof response.id !== 'string') {
			const orphan = typeof response.command === 'string' ? this.oldestPendingOf(response.command) : null;
			if (!orphan) {
				console.warn(
					'Risposta RPC senza id non correlabile:',
					response.command,
					response.error
				);
				return;
			}
			this.pending.delete(orphan.id);
			window.clearTimeout(orphan.timer);
			orphan.reject(
				rpcError(
					response.error ?? msg.l10n_agent_command_unrecognized({ command: orphan.command }),
					orphan.command,
					'uncorrelated'
				)
			);
			return;
		}

		const entry = this.pending.get(response.id);
		if (!entry) {
			// La negoziazione del protocollo la fa il trasporto in Rust con un
			// id suo: la sua risposta arriva qui e non ha padrone.
			return;
		}
		this.pending.delete(response.id);
		window.clearTimeout(entry.timer);
		if (response.success) entry.resolve(response.data);
		// Un rifiuto esplicito di omp dice che il prompt non e' stato preso in
		// carico: non e' un esito incerto.
		else entry.reject(rpcError(response.error ?? msg.l10n_agent_command_failed(), response.command, response.code, false));
	}

	/** La piu' vecchia richiesta in sospeso con quel nome di comando. */
	private oldestPendingOf(command: string): Pending | null {
		let oldest: Pending | null = null;
		for (const entry of this.pending.values()) {
			if (entry.command !== command) continue;
			if (oldest === null || entry.sentAt < oldest.sentAt) oldest = entry;
		}
		return oldest;
	}
}
