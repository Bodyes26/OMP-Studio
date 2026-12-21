import { randomUUID } from 'node:crypto';
import type { ServerWebSocket } from 'bun';
import { tokensMatch } from './auth.ts';
import type { RelayConfig } from './config.ts';
import {
	CloseCode,
	COMMAND_FEATURE,
	COMMAND_TIMEOUT_MS,
	FEATURES,
	HELLO_TIMEOUT_MS,
	HEARTBEAT_TIMEOUT_MS,
	MIN_HOST_PROTOCOL_VERSION,
	PEER_ONLY_COMMANDS,
	PROTOCOL,
	type CommandError,
	type DeviceInfo,
	type Feature,
	type HostState,
	type HostSummary,
	type Platform,
	type RelayToClientFrame,
	type RelayToHostFrame,
	type RemoteChatEvent,
	type RemoteCommand,
	type RemoteLaneRef
} from './protocol.ts';
import type { RelayStore } from './store.ts';

export const CLOSE_UNAUTHORIZED = 4401;
export const MAX_CLIENT_SOCKETS_PER_DEVICE = 5;
export const MAX_TOTAL_CLIENT_SOCKETS = 100;
export const MAX_PENDING_COMMANDS_PER_DEVICE = 20;
export const MAX_GLOBAL_PENDING_COMMANDS = 500;
export const MAX_CHAT_SUBSCRIPTIONS_PER_SOCKET = 4;

export interface DiagSession {
	kind: 'diag';
	authed: boolean;
	authedAt: number;
	seq: number;
	authTimer?: Timer;
	heartbeat?: Timer;
}

export interface HostWsSession {
	kind: 'host';
	hostId: string;
	credentialHash: string;
	lastInboundAt: number;
	authed: boolean;
	helloReceived: boolean;
	firstSnapshotReceived: boolean;
	lastAcceptedSeq: number;
	features: Feature[];
	latestState: HostState | null;
	stateReceivedAt: number | null;
	lastPersistedAt: number;
	dirty: boolean;
	pingSeq: number;
	helloTimer?: Timer;
}

export interface ClientWsSession {
	kind: 'client';
	deviceId: string;
	deviceName: string;
	lastInboundAt: number;
	authed: boolean;
	helloReceived: boolean;
	pingSeq: number;
	visible?: boolean;
	helloTimer?: Timer;
}

export type RelayWsData = DiagSession | HostWsSession | ClientWsSession;

interface PendingCommand {
	relayCommandId: string;
	clientCommandId: string;
	hostId: string;
	deviceId: string;
	kind: RemoteCommand['kind'];
	/** `null` per un lavoro rinviato il cui dispositivo non e' piu' collegato: l'esito si registra e basta. */
	clientWs: ServerWebSocket<RelayWsData> | null;
	/** Assente per una consegna rinviata in attesa di conferma: non scade da sola. */
	timer?: Timer;
	/**
	 * Socket dell'host su cui il frame e' stato scritto. Serve alla pulizia per
	 * socket: un socket sostituito non deve lasciare una consegna rinvii in
	 * volo per sempre (S11-Q1).
	 */
	hostWs?: ServerWebSocket<RelayWsData>;
	/**
	 * Veniva dall'outbox (`deferIfOffline`): alla risposta la riga va rimossa
	 * (R-REM-22). Con `task_delivery` la riga resta finche' l'esito non arriva
	 * (S11-Q1), cosi' un host che cade dopo la scrittura la riceve al ritorno.
	 */
	deferred?: boolean;
}

/** Attese crescenti per riconsegnare un lavoro rifiutato per un errore transitorio (S11-Q1). */
const DEFERRED_RETRY_BASE_MS = 2_000;
const DEFERRED_RETRY_MAX_MS = 60_000;

/**
 * Un esito negativo di un lavoro rinviato e' **transitorio** quando dice «adesso
 * non posso»: progetto non ancora caricato all'avvio (`not_found`), interruttore
 * spento, scrittura fallita (`failed`), host caduto o scadenza. In quei casi la
 * riga resta nell'outbox e si ritenta con attesa crescente. Un rifiuto esplicito
 * (`rejected`, `unsupported`) e' definitivo; senza codice classificabile — host o
 * relay piu' vecchi — si torna al comportamento di prima (riga tolta), perche'
 * ritentare alla cieca bloccherebbe l'outbox.
 */
function isTransientDeferredError(code: string | undefined | null): boolean {
	if (!code) return false;
	return code === 'not_found' || code === 'disabled' || code === 'failed' || code === 'host_offline' || code === 'timeout';
}

function parseJson(raw: string | Buffer): Record<string, unknown> | null {
	if (typeof raw !== 'string') return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/**
 * Gestisce il ciclo di vita delle connessioni WebSocket: sessioni di diagnostica,
 * socket macchine (Studio) e socket client (PWA), con instradamento comandi e battito.
 */
export class SocketHub {
	private readonly hostSockets = new Map<string, Set<ServerWebSocket<RelayWsData>>>();
	private readonly activeHosts = new Map<string, ServerWebSocket<RelayWsData>>();
	private readonly activeClients = new Set<ServerWebSocket<RelayWsData>>();
	private readonly pendingCommands = new Map<string, PendingCommand>();
	/**
	 * Consegne rinvii gia' scritte sul socket di una macchina che ha
	 * dichiarato `task_delivery`, in attesa della conferma di salvataggio
	 * (S11-Q1). La chiave lega host e identita' del telefono: finche' c'e',
	 * l'annullamento non tocca la riga, che serve a ritentare la stessa
	 * consegna dopo una disconnessione.
	 */
	private readonly deferredInFlight = new Set<string>();
	/**
	 * Ritentativi programmati delle consegne rinvii rifiutate per un errore
	 * transitorio, con il numero di tentativi per crescere l'attesa (S11-Q1).
	 */
	private readonly deferredRetryTimers = new Map<string, Timer>();
	private readonly deferredAttempts = new Map<string, number>();
	private readonly clientSubscriptions = new Map<ServerWebSocket<RelayWsData>, Set<string>>();
	private readonly chatWatchers = new Map<string, Set<ServerWebSocket<RelayWsData>>>();
	private diagSessions = 0;
	private heartbeatInterval?: Timer;
	private stopped = false;

	constructor(
		private readonly config: RelayConfig,
		private readonly store: RelayStore,
		private readonly onHostSnapshot?: (hostId: string, hostName: string, state: HostState) => void
	) {
		this.startHeartbeat();
	}

	getDiagSessionsCount(): number {
		return this.diagSessions;
	}
	/**
	 * Chiude il battito globale, i timer di sessione e i socket aperti, poi il
	 * database del relay. Senza questa chiusura il DB SQLite restava aperto e
	 * lo sweep dei codici di abbinamento continuava a girare finche' il
	 * processo non usciva. Idempotente: `server.stop()` puo' arrivare due volte.
	 */
	stop(): void {
		if (this.stopped) return;
		this.stopped = true;
		clearInterval(this.heartbeatInterval);
		for (const pending of this.pendingCommands.values()) {
			clearTimeout(pending.timer);
		}
		this.pendingCommands.clear();
		this.deferredInFlight.clear();
		for (const timer of this.deferredRetryTimers.values()) clearTimeout(timer);
		this.deferredRetryTimers.clear();
		this.deferredAttempts.clear();
		this.clientSubscriptions.clear();
		this.chatWatchers.clear();

		// Socket ancora aperti: quelli host (anche pre-hello, elencati in
		// `hostSockets`) e quelli client. Un set evita di chiudere due volte lo
		// stesso socket, che farebbe arrivare due `handleClose`.
		const closing = new Set<ServerWebSocket<RelayWsData>>();
		for (const sockets of this.hostSockets.values()) {
			for (const ws of sockets) closing.add(ws);
		}
		for (const ws of this.activeHosts.values()) closing.add(ws);
		for (const ws of this.activeClients) closing.add(ws);
		for (const ws of closing) this.closeForStop(ws);
		this.hostSockets.clear();
		this.activeHosts.clear();
		this.activeClients.clear();

		this.store.close();
	}

	private closeForStop(ws: ServerWebSocket<RelayWsData>): void {
		const data = ws.data;
		if (data.kind === 'diag') {
			clearTimeout(data.authTimer);
			clearInterval(data.heartbeat);
		} else {
			clearTimeout(data.helloTimer);
		}
		try {
			ws.close(CloseCode.normal, 'relay stopping');
		} catch {
			// Socket gia' chiuso dal runtime.
		}
	}

	// ---------------------------------------------------------------------------
	// Eventi WebSocket
	// ---------------------------------------------------------------------------

	handleOpen(ws: ServerWebSocket<RelayWsData>): void {
		const data = ws.data;
		if (data.kind === 'diag') {
			this.diagSessions += 1;
			data.authTimer = setTimeout(() => {
				ws.close(CLOSE_UNAUTHORIZED, 'auth timeout');
			}, this.config.authTimeoutMs);
			data.authTimer.unref?.();
			return;
		}

		if (data.kind === 'host') {
			// Traccia ogni socket host fin dall'apertura per gestire revoche e rotazioni
			let sockets = this.hostSockets.get(data.hostId);
			if (!sockets) {
				sockets = new Set();
				this.hostSockets.set(data.hostId, sockets);
			}
			sockets.add(ws);

			data.helloTimer = setTimeout(() => {
				if (!data.helloReceived) {
					ws.close(CloseCode.protocolError, 'hello timeout');
				}
			}, HELLO_TIMEOUT_MS);
			data.helloTimer.unref?.();
			return;
		}

		if (data.kind === 'client') {
			// Tetto globale dei socket client
			if (this.activeClients.size >= MAX_TOTAL_CLIENT_SOCKETS) {
				ws.close(CloseCode.replaced, 'total client socket quota reached');
				return;
			}

			// Tetto per singolo dispositivo client: se raggiunto, chiude la sessione piu' vecchia
			const deviceSockets: ServerWebSocket<RelayWsData>[] = [];
			for (const clientWs of this.activeClients) {
				const clientData = clientWs.data as ClientWsSession;
				if (clientData.deviceId === data.deviceId) {
					deviceSockets.push(clientWs);
				}
			}
			if (deviceSockets.length >= MAX_CLIENT_SOCKETS_PER_DEVICE) {
				const oldest = deviceSockets[0];
				if (oldest) {
					oldest.close(CloseCode.replaced, 'replaced: device client socket quota reached');
					this.activeClients.delete(oldest);
				}
			}

			this.activeClients.add(ws);
			data.helloTimer = setTimeout(() => {
				if (!data.helloReceived) {
					ws.close(CloseCode.protocolError, 'hello timeout');
				}
			}, HELLO_TIMEOUT_MS);
			data.helloTimer.unref?.();
		}
	}

	handleMessage(ws: ServerWebSocket<RelayWsData>, raw: string | Buffer): void {
		const data = ws.data;
		if (data.kind === 'diag') {
			this.handleDiagMessage(ws, data, raw);
			return;
		}
		if (data.kind === 'host') {
			this.handleHostMessage(ws, data, raw);
			return;
		}
		if (data.kind === 'client') {
			this.handleClientMessage(ws, data, raw);
		}
	}

	handleClose(ws: ServerWebSocket<RelayWsData>, code: number, reason: string): void {
		const data = ws.data;
		if (data.kind === 'diag') {
			this.diagSessions -= 1;
			clearTimeout(data.authTimer);
			clearInterval(data.heartbeat);
			return;
		}

		if (data.kind === 'host') {
			clearTimeout(data.helloTimer);
			const sockets = this.hostSockets.get(data.hostId);
			if (sockets) {
				sockets.delete(ws);
				if (sockets.size === 0) {
					this.hostSockets.delete(data.hostId);
				}
			}

			if (data.dirty && data.latestState) {
				this.store.saveHostState(data.hostId, data.latestState, Date.now());
			}
			this.store.touchHost(data.hostId, Date.now());

			// Le consegne rinvii scritte su **questo** socket tornano in coda
			// anche se una connessione nuova l'ha gia' sostituito: la riga resta
			// e il prossimo hello, o il timer, la riconsegna con la stessa
			// identita' (S11-Q1). Prima la pulizia guardava solo l'host attivo e
			// un socket sostituito lasciava le chiavi in volo per sempre.
			this.releaseDeferredForSocket(ws);

			const currentActive = this.activeHosts.get(data.hostId);
			if (currentActive === ws) {
				this.activeHosts.delete(data.hostId);

				// Notifica il fallimento di eventuali comandi in attesa su questa macchina.
				for (const [relayCommandId, pending] of Array.from(this.pendingCommands.entries())) {
					if (pending.hostId !== data.hostId) continue;
					// Le consegne rinvii si liberano per socket
					// (`releaseDeferredForSocket`) o alla scadenza: qui l'hostId
					// non basta, un socket sostituito puo' averne ancora una in
					// volo e la riga resterebbe bloccata (S11-Q1).
					if (pending.deferred) continue;
					clearTimeout(pending.timer);
					this.pendingCommands.delete(relayCommandId);
					this.sendToClient(pending.clientWs, {
						type: 'command_result',
						hostId: data.hostId,
						commandId: pending.clientCommandId,
						ok: false,
						error: { code: 'host_offline', message: 'Host disconnected' }
					});
					this.store.logCommand(Date.now(), pending.deviceId, data.hostId, pending.kind, 'host_offline');
				}

				const summary = this.getHostSummary(data.hostId);
				if (summary) {
					this.broadcastToClients({ type: 'host_status', host: summary });
				}
			}
			return;
		}

		if (data.kind === 'client') {
			clearTimeout(data.helloTimer);
			this.activeClients.delete(ws);

			// Pulisce i comandi pendenti originati da questa sessione client.
			for (const [relayCommandId, pending] of Array.from(this.pendingCommands.entries())) {
				if (pending.clientWs === ws) {
					clearTimeout(pending.timer);
					this.pendingCommands.delete(relayCommandId);
					// La PWA chiusa non deve lasciare la consegna «in volo» per
					// sempre: la riga resta nel relay e si riconsegna al ritorno
					// della macchina (S11-Q1).
					if (pending.deferred) {
						this.deferredInFlight.delete(this.deferredKey(pending.hostId, pending.clientCommandId));
						// La macchina puo' essere ancora in linea e non rispondere
						// piu': la riconsegna programmata evita che la riga resti
						// ferma finche' il socket host non cade (S11-Q1).
						this.scheduleDeferredRetry(pending.hostId, pending.clientCommandId);
					}
				}
			}

			// Pulisce le iscrizioni chat e aggiorna le macchine interessate.
			this.cleanupClientChatSubscriptions(ws);

			// Se il client era gia' autenticato, aggiorna l'elenco dei dispositivi connessi verso le macchine.
			if (data.helloReceived) {
				this.broadcastClientsToHosts();
			}
		}
	}
	// ---------------------------------------------------------------------------
	// Gestione Host (Studio)
	// ---------------------------------------------------------------------------

	private handleHostMessage(
		ws: ServerWebSocket<RelayWsData>,
		conn: HostWsSession,
		raw: string | Buffer
	): void {
		const msg = parseJson(raw);
		if (!msg || typeof msg.type !== 'string') {
			ws.close(CloseCode.protocolError, 'malformed frame');
			return;
		}

		conn.lastInboundAt = Date.now();

		if (!conn.helloReceived) {
			if (msg.type !== 'hello') {
				ws.close(CloseCode.protocolError, 'expected hello frame');
				return;
			}
			this.processHostHello(ws, conn, msg);
			return;
		}

		// Rifiuta frame non pertinenti al canale host (es. comandi da client).
		if (msg.type === 'hello') {
			ws.close(CloseCode.protocolError, 'duplicate hello');
			return;
		}

		if (msg.type === 'snapshot') {
			this.processHostSnapshot(ws, conn, msg);
			return;
		}

		if (msg.type === 'command_result') {
			this.processHostCommandResult(ws, conn, msg);
			return;
		}
		if (msg.type === 'chat_event') {
			this.processHostChatEvent(ws, conn, msg);
			return;
		}

		if (msg.type === 'pong') {
			return;
		}

		ws.close(CloseCode.protocolError, `unexpected frame type: ${msg.type}`);
	}

	private processHostHello(
		ws: ServerWebSocket<RelayWsData>,
		conn: HostWsSession,
		msg: Record<string, unknown>
	): void {
		const protocol = msg.protocol as { name?: unknown; version?: unknown } | undefined;
		if (
			!protocol ||
			protocol.name !== PROTOCOL.name ||
			typeof protocol.version !== 'number' ||
			protocol.version < MIN_HOST_PROTOCOL_VERSION ||
			protocol.version > PROTOCOL.version
		) {
			clearTimeout(conn.helloTimer);
			ws.close(
				CloseCode.incompatible,
				`Incompatible protocol: expected ${PROTOCOL.name} v${MIN_HOST_PROTOCOL_VERSION}..${PROTOCOL.version}, got ${String(protocol?.name)} v${String(protocol?.version)}`
			);
			return;
		}

		const hostInfo = msg.host as { name?: unknown; platform?: unknown; appVersion?: unknown } | undefined;
		if (
			!hostInfo ||
			typeof hostInfo.name !== 'string' ||
			typeof hostInfo.platform !== 'string' ||
			typeof hostInfo.appVersion !== 'string'
		) {
			clearTimeout(conn.helloTimer);
			ws.close(CloseCode.protocolError, 'invalid host payload in hello');
			return;
		}

		// Re-verifica che la credenziale del socket sia ancora valida al momento di hello
		const currentHost = this.store.getHost(conn.hostId);
		if (!currentHost || currentHost.credentialHash !== conn.credentialHash) {
			clearTimeout(conn.helloTimer);
			ws.close(CloseCode.revoked, 'host credential revoked or replaced');
			return;
		}

		clearTimeout(conn.helloTimer);
		conn.helloReceived = true;

		const declaredFeatures = Array.isArray(msg.features) ? msg.features : [];
		conn.features = declaredFeatures.filter((f): f is Feature => FEATURES.includes(f as Feature));

		const now = Date.now();
		this.store.updateHostHello(
			conn.hostId,
			hostInfo.name,
			hostInfo.platform as Platform,
			hostInfo.appVersion,
			conn.features,
			now
		);

		// Chiude l'eventuale connessione precedente della stessa macchina (vince l'ultima).
		const previous = this.activeHosts.get(conn.hostId);
		if (previous && previous !== ws) {
			// Le consegne scritte sulla connessione sostituita non avranno piu'
			// un esito: si liberano prima del nuovo inoltro, altrimenti il nuovo
			// hello le salterebbe come «gia' in volo» e resterebbero ferme
			// (S11-Q1).
			this.releaseDeferredForSocket(previous);
			previous.close(CloseCode.replaced, 'replaced by new connection');
		}
		this.activeHosts.set(conn.hostId, ws);

		const welcome: RelayToHostFrame = {
			type: 'welcome',
			protocol: PROTOCOL,
			relay: {
				version: this.config.version,
				protocol: {
					name: PROTOCOL.name,
					min: MIN_HOST_PROTOCOL_VERSION,
					max: PROTOCOL.version
				}
			},
			features: conn.features,
			heartbeatMs: this.config.heartbeatMs,
			clients: this.getConnectedDeviceInfos()
		};
		ws.send(JSON.stringify(welcome));

		const summary = this.getHostSummary(conn.hostId);
		if (summary) {
			this.broadcastToClients({ type: 'host_status', host: summary });
		}

		if (conn.features.includes('chat')) {
			this.notifyHostChatWatch(conn.hostId);
		}

		// La macchina e' tornata: le si consegnano i lavori che aspettavano,
		// dal piu' vecchio (R-REM-22). Il riepilogo cambia, quindi lo si
		// ribadisce ai client dopo aver svuotato l'outbox.
		this.deliverDeferredCommands(ws, conn);
	}

	/**
	 * Consegna in ordine FIFO i `create_task` conservati per una macchina
	 * tornata in linea. Ogni lavoro diventa un comando in attesa come gli
	 * altri: l'esito va al dispositivo che l'aveva chiesto se e' ancora
	 * collegato, altrimenti resta solo nel registro.
	 *
	 * Due semantiche, negoziate con `task_delivery` (S11-Q1):
	 * - macchina con la funzione: il frame porta `delivery` con l'identita'
	 *   scelta dal telefono e la riga resta nell'outbox finche' non arriva
	 *   l'esito, che la macchina manda solo dopo aver salvato il task. Se la
	 *   connessione cade prima, il prossimo hello ritenta con lo stesso id:
	 *   la macchina riusa il lavoro gia' consegnato invece di duplicarlo.
	 * - macchina senza la funzione (build precedenti): resta «al massimo una
	 *   volta» (RV-R7), la riga si cancella appena il frame e' scritto sul
	 *   socket e l'esito lo dice il timeout.
	 */
	private deliverDeferredCommands(ws: ServerWebSocket<RelayWsData>, conn: HostWsSession): void {
		const deferred = this.store.listDeferredForHost(conn.hostId);
		if (deferred.length === 0) return;

		const acknowledges = conn.features.includes('task_delivery');
		const commandTimeout = this.config.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
		for (const entry of deferred) {
			if (acknowledges && this.deferredInFlight.has(this.deferredKey(conn.hostId, entry.commandId))) {
				// Gia' scritto su questa connessione: si aspetta l'esito, non si ripete.
				continue;
			}
			if (this.pendingCommands.size >= MAX_GLOBAL_PENDING_COMMANDS) {
				// Niente posto per seguire l'esito: la riga resta e si ritenta.
				break;
			}
			const clientWs = this.findDeviceSocket(entry.deviceId);
			const relayCommandId = acknowledges ? entry.commandId : randomUUID();
			const forwardFrame: RelayToHostFrame = {
				type: 'command',
				commandId: relayCommandId,
				device: { id: entry.deviceId, name: this.deviceNameFor(entry.deviceId) },
				command: entry.command,
				...(acknowledges
					? { delivery: { commandId: entry.commandId, queuedAt: entry.createdAt } }
					: {})
			};
			let sent: number;
			try {
				// In Bun `send` non lancia su frame scartato: restituisce 0. Il
				// `try` copre solo un socket gia' chiuso.
				sent = ws.send(JSON.stringify(forwardFrame));
			} catch {
				// Host sparito durante la consegna: la riga resta e si ritenta al
				// prossimo hello invece di perdere il lavoro.
				break;
			}
			if (sent === 0) {
				// Frame scartato: l'host non l'ha ricevuto, quindi la riga resta
				// valida per il prossimo tentativo.
				break;
			}

			if (acknowledges) {
				// La macchina conferma solo dopo il salvataggio: fino ad allora la
				// riga resta la copia persistita del lavoro da consegnare.
				const pendingDeferred: PendingCommand = {
					relayCommandId,
					clientCommandId: entry.commandId,
					hostId: conn.hostId,
					deviceId: entry.deviceId,
					kind: entry.command.kind,
					clientWs,
					deferred: true,
					hostWs: ws
				};
				this.deferredInFlight.add(this.deferredKey(conn.hostId, entry.commandId));
				this.pendingCommands.set(relayCommandId, pendingDeferred);
				// Un esito perso (finestra non pronta all'avvio, host che non
				// risponde) non deve bloccare il lavoro: scaduta l'attesa si
				// libera la chiave **senza** togliere la riga e si ritenta
				// (S11-Q1).
				const retryKey = this.deferredKey(conn.hostId, entry.commandId);
				const timer = setTimeout(() => {
					const current = this.pendingCommands.get(relayCommandId);
					if (current !== pendingDeferred) return;
					this.pendingCommands.delete(relayCommandId);
					this.deferredInFlight.delete(retryKey);
					this.store.logCommand(Date.now(), entry.deviceId, conn.hostId, entry.command.kind, 'retry');
					this.scheduleDeferredRetry(conn.hostId, entry.commandId);
				}, commandTimeout);
				timer.unref?.();
				pendingDeferred.timer = timer;
				continue;
			}

			// Consegnato: la riga sparisce perche' da ora il lavoro vive come
			// comando in volo, e se l'host non risponde scade come gli altri.
			this.store.deleteDeferredCommand(conn.hostId, entry.commandId);

			const pendingEntry: PendingCommand = {
				relayCommandId,
				clientCommandId: entry.commandId,
				hostId: conn.hostId,
				deviceId: entry.deviceId,
				kind: entry.command.kind,
				clientWs,
				timer: undefined as unknown as Timer
			};
			const timer = setTimeout(() => {
				const current = this.pendingCommands.get(relayCommandId);
				if (current !== pendingEntry) return;
				this.pendingCommands.delete(relayCommandId);
				this.sendToClient(clientWs, {
					type: 'command_result',
					hostId: conn.hostId,
					commandId: pendingEntry.clientCommandId,
					ok: false,
					error: { code: 'timeout', message: 'Deferred command timed out' }
				});
				this.store.logCommand(Date.now(), entry.deviceId, conn.hostId, entry.command.kind, 'timeout');
			}, commandTimeout);
			timer.unref?.();
			pendingEntry.timer = timer;
			if (this.pendingCommands.size < MAX_GLOBAL_PENDING_COMMANDS) {
				this.pendingCommands.set(relayCommandId, pendingEntry);
			} else {
				clearTimeout(timer);
				this.sendToClient(clientWs, {
					type: 'command_result',
					hostId: conn.hostId,
					commandId: entry.commandId,
					ok: false,
					error: { code: 'rejected', message: 'Global pending command quota reached' }
				});
			}
		}

		this.broadcastHostSummary(conn.hostId);
	}

	/** Chiave di una consegna rinviata in volo: host e identita' del telefono. */
	private deferredKey(hostId: string, commandId: string): string {
		return `${hostId}\u0000${commandId}`;
	}

	/**
	 * Libera le consegne rinvii scritte su `ws` senza togliere la riga: il
	 * lavoro non e' perso e verra' riconsegnato con la stessa identita'. La
	 * pulizia e' per socket, non per host attivo, perche' un socket sostituito
	 * lasciava la chiave occupata per sempre (S11-Q1).
	 */
	private releaseDeferredForSocket(ws: ServerWebSocket<RelayWsData>): void {
		for (const [relayCommandId, pending] of Array.from(this.pendingCommands.entries())) {
			if (!pending.deferred || pending.hostWs !== ws) continue;
			clearTimeout(pending.timer);
			this.pendingCommands.delete(relayCommandId);
			this.deferredInFlight.delete(this.deferredKey(pending.hostId, pending.clientCommandId));
			this.store.logCommand(Date.now(), pending.deviceId, pending.hostId, pending.kind, 'retry');
		}
	}

	/**
	 * Programma la riconsegna di un lavoro rimasto nell'outbox per un errore
	 * transitorio, con attesa che raddoppia fino a un minuto (S11-Q1). Se la
	 * macchina non e' piu' in linea non si fa nulla: il prossimo hello
	 * riconsegna subito.
	 */
	private scheduleDeferredRetry(hostId: string, commandId: string): void {
		const key = this.deferredKey(hostId, commandId);
		if (this.stopped || this.deferredRetryTimers.has(key)) return;
		const attempt = (this.deferredAttempts.get(key) ?? 0) + 1;
		this.deferredAttempts.set(key, attempt);
		const base = this.config.deferredRetryBaseMs ?? DEFERRED_RETRY_BASE_MS;
		const delay = Math.min(DEFERRED_RETRY_MAX_MS, base * 2 ** Math.min(attempt - 1, 5));
		const timer = setTimeout(() => {
			this.deferredRetryTimers.delete(key);
			if (this.deferredInFlight.has(key)) return;
			const hostWs = this.activeHosts.get(hostId);
			const hostData = hostWs?.data as HostWsSession | undefined;
			if (!hostWs || !hostData?.helloReceived) return;
			this.deliverDeferredCommands(hostWs, hostData);
		}, delay);
		timer.unref?.();
		this.deferredRetryTimers.set(key, timer);
	}

	/** La riga e' stata consegnata o rifiutata: via il ritentativo e il conteggio. */
	private clearDeferredRetry(hostId: string, commandId: string): void {
		const key = this.deferredKey(hostId, commandId);
		const timer = this.deferredRetryTimers.get(key);
		if (timer) {
			clearTimeout(timer);
			this.deferredRetryTimers.delete(key);
		}
		this.deferredAttempts.delete(key);
	}

	/** Il socket di un dispositivo collegato, se ne ha uno; `null` altrimenti. */
	private findDeviceSocket(deviceId: string): ServerWebSocket<RelayWsData> | null {
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.deviceId === deviceId && data.helloReceived) return ws;
		}
		return null;
	}

	/** Nome del dispositivo per il frame verso l'host; ripiega sull'id. */
	private deviceNameFor(deviceId: string): string {
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.deviceId === deviceId) return data.deviceName;
		}
		return deviceId;
	}

	private processHostSnapshot(
		ws: ServerWebSocket<RelayWsData>,
		conn: HostWsSession,
		msg: Record<string, unknown>
	): void {
		if (typeof msg.seq !== 'number' || !msg.state || typeof msg.state !== 'object') {
			ws.close(CloseCode.protocolError, 'invalid snapshot frame');
			return;
		}

		const seq = msg.seq;
		const state = msg.state as HostState;

		let accepted = false;
		if (!conn.firstSnapshotReceived) {
			conn.firstSnapshotReceived = true;
			conn.lastAcceptedSeq = seq;
			accepted = true;
		} else if (seq > conn.lastAcceptedSeq) {
			conn.lastAcceptedSeq = seq;
			accepted = true;
		}

		if (!accepted) {
			return;
		}

		conn.latestState = state;
		conn.stateReceivedAt = Date.now();

		const now = Date.now();
		// Persiste lo stato al massimo una volta ogni 2 secondi per evitare scritture eccessive su disco.
		if (now - conn.lastPersistedAt >= 2000) {
			this.store.saveHostState(conn.hostId, state, now);
			conn.lastPersistedAt = now;
			conn.dirty = false;
		} else {
			conn.dirty = true;
		}

		this.broadcastToClients({
			type: 'host_snapshot',
			hostId: conn.hostId,
			seq,
			receivedAt: conn.stateReceivedAt,
			state
		});

		const hostName = this.store.getHost(conn.hostId)?.name ?? conn.hostId;
		this.onHostSnapshot?.(conn.hostId, hostName, state);
	}
	private processHostCommandResult(
		ws: ServerWebSocket<RelayWsData>,
		conn: HostWsSession,
		msg: Record<string, unknown>
	): void {
		if (typeof msg.commandId !== 'string' || typeof msg.ok !== 'boolean') {
			ws.close(CloseCode.protocolError, 'invalid command_result frame');
			return;
		}

		// Un lavoro rinviato resta nell'outbox finche' la macchina non risponde
		// (S11-Q1): il risultato e' la conferma di salvataggio. La riga si toglie
		// solo con `ok:true` o con un errore **definitivo**; con un errore
		// transitorio (progetto non ancora caricato, interruttore spento, I/O) la
		// consegna torna libera e si ritenta, perche' il lavoro non e' perso. Per
		// le build senza `task_delivery` la riga non c'e' gia' piu'.
		const deferredEntry = this.store.getDeferredCommand(conn.hostId, msg.commandId);
		const pending = this.pendingCommands.get(msg.commandId);
		if (deferredEntry) {
			const errorCode = (msg.error as CommandError | undefined)?.code;
			if (!msg.ok && isTransientDeferredError(errorCode)) {
				if (pending && pending.deferred) {
					clearTimeout(pending.timer);
					this.pendingCommands.delete(msg.commandId);
				}
				this.deferredInFlight.delete(this.deferredKey(conn.hostId, msg.commandId));
				this.store.logCommand(Date.now(), deferredEntry.deviceId, conn.hostId, deferredEntry.kind, 'retry');
				this.scheduleDeferredRetry(conn.hostId, msg.commandId);
				// Il telefono non riceve un errore per un lavoro ancora in coda.
				return;
			}
			this.store.deleteDeferredCommand(conn.hostId, msg.commandId);
			this.clearDeferredRetry(conn.hostId, msg.commandId);
			this.deferredInFlight.delete(this.deferredKey(conn.hostId, msg.commandId));
			this.broadcastHostSummary(conn.hostId);
			if (!pending) {
				// Rifiuto definitivo senza comando in memoria (relay riavviato o
				// telefono staccato): il dispositivo va avvisato lo stesso, se e'
				// collegato. Altrimenti resta il registro.
				const target = this.findDeviceSocket(deferredEntry.deviceId);
				if (target) {
					this.sendToClient(target, {
						type: 'command_result',
						hostId: conn.hostId,
						commandId: msg.commandId,
						ok: false,
						error: (msg.error as CommandError | undefined) ?? {
							code: 'failed',
							message: 'Deferred command rejected'
						}
					});
				}
				this.store.logCommand(
					Date.now(),
					deferredEntry.deviceId,
					conn.hostId,
					deferredEntry.kind,
					errorCode ?? 'failed'
				);
				return;
			}
		}

		if (!pending) return;

		// Accetta il risultato solo dall'host a cui il comando era stato originariamente inoltrato
		if (pending.hostId !== conn.hostId) {
			return;
		}

		clearTimeout(pending.timer);
		this.pendingCommands.delete(msg.commandId);

		// Restituisce al client il suo commandId originale
		this.sendToClient(pending.clientWs, {
			type: 'command_result',
			hostId: conn.hostId,
			commandId: pending.clientCommandId,
			ok: msg.ok,
			error: msg.error as CommandError | undefined,
			data: msg.data
		});

		const outcome = msg.ok ? 'ok' : ((msg.error as CommandError | undefined)?.code ?? 'failed');
		this.store.logCommand(Date.now(), pending.deviceId, conn.hostId, pending.kind, outcome);
	}

	private processHostChatEvent(
		ws: ServerWebSocket<RelayWsData>,
		conn: HostWsSession,
		msg: Record<string, unknown>
	): void {
		const projectId = msg.projectId;
		const laneId = msg.laneId;
		const event = msg.event as Record<string, unknown> | undefined;

		if (
			typeof projectId !== 'string' ||
			!projectId ||
			projectId.length > 256 ||
			typeof laneId !== 'string' ||
			!laneId ||
			laneId.length > 128 ||
			!event ||
			typeof event !== 'object' ||
			typeof event.kind !== 'string' ||
			!['message', 'delta', 'reset'].includes(event.kind)
		) {
			ws.close(CloseCode.protocolError, 'invalid chat_event frame');
			return;
		}

		const key = `${conn.hostId}\0${projectId}\0${laneId}`;
		const subscribers = this.chatWatchers.get(key);
		if (!subscribers || subscribers.size === 0) {
			// Nessun client segue questa corsia: frame scartato.
			return;
		}

		const outFrame: RelayToClientFrame = {
			type: 'chat_event',
			hostId: conn.hostId,
			projectId,
			laneId,
			event: event as unknown as RemoteChatEvent
		};
		const payload = JSON.stringify(outFrame);
		for (const clientWs of subscribers) {
			try {
				clientWs.send(payload);
			} catch {
				// Client disconnesso nel frattempo
			}
		}
	}

	// ---------------------------------------------------------------------------
	// Gestione Client (PWA)
	// ---------------------------------------------------------------------------

	private handleClientMessage(
		ws: ServerWebSocket<RelayWsData>,
		conn: ClientWsSession,
		raw: string | Buffer
	): void {
		const msg = parseJson(raw);
		if (!msg || typeof msg.type !== 'string') {
			ws.close(CloseCode.protocolError, 'malformed frame');
			return;
		}

		conn.lastInboundAt = Date.now();

		// Protezione da confusione di ruolo: i frame della macchina non sono ammessi sul canale client.
		if (msg.type === 'snapshot' || msg.type === 'command_result' || msg.type === 'chat_event' || 'host' in msg) {
			ws.close(CloseCode.protocolError, 'host-only frame on client socket');
			return;
		}

		if (!conn.helloReceived) {
			if (msg.type !== 'hello') {
				ws.close(CloseCode.protocolError, 'expected hello frame');
				return;
			}
			this.processClientHello(ws, conn, msg);
			return;
		}

		if (msg.type === 'hello') {
			ws.close(CloseCode.protocolError, 'duplicate hello');
			return;
		}

		if (msg.type === 'command') {
			this.processClientCommand(ws, conn, msg);
			return;
		}

		if (msg.type === 'cancel_deferred') {
			this.processClientCancelDeferred(ws, conn, msg);
			return;
		}

		if (msg.type === 'resync') {
			this.processClientResync(ws, msg);
			return;
		}

		if (msg.type === 'chat_subscribe') {
			this.processClientChatSubscribe(ws, conn, msg);
			return;
		}

		if (msg.type === 'chat_unsubscribe') {
			this.processClientChatUnsubscribe(ws, conn, msg);
			return;
		}

		if (msg.type === 'pong') {
			return;
		}

		if (msg.type === 'visibility' && typeof msg.visible === 'boolean') {
			conn.visible = msg.visible;
			if (msg.visible) this.store.touchDeviceActive(conn.deviceId, Date.now());
			return;
		}

		ws.close(CloseCode.protocolError, `unexpected frame type: ${msg.type}`);
	}

	private processClientHello(
		ws: ServerWebSocket<RelayWsData>,
		conn: ClientWsSession,
		msg: Record<string, unknown>
	): void {
		const protocol = msg.protocol as { name?: unknown; version?: unknown } | undefined;
		if (!protocol || protocol.name !== PROTOCOL.name || protocol.version !== PROTOCOL.version) {
			clearTimeout(conn.helloTimer);
			ws.close(
				CloseCode.incompatible,
				`Incompatible protocol: expected ${PROTOCOL.name} v${PROTOCOL.version}, got ${String(protocol?.name)} v${String(protocol?.version)}`
			);
			return;
		}
		clearTimeout(conn.helloTimer);
		conn.helloReceived = true;
		this.store.touchDevice(conn.deviceId, Date.now());

		const welcome: RelayToClientFrame = {
			type: 'welcome',
			protocol: PROTOCOL,
			relay: {
				version: this.config.version,
				protocol: {
					name: PROTOCOL.name,
					min: MIN_HOST_PROTOCOL_VERSION,
					max: PROTOCOL.version
				}
			},
			heartbeatMs: this.config.heartbeatMs,
			device: { id: conn.deviceId, name: conn.deviceName },
			hosts: this.getAllHostSummaries()
		};
		ws.send(JSON.stringify(welcome));

		// Stato salvato delle macchine: si salta quello che il client dichiara
		// di avere gia', confrontando `receivedAt` (l'istante in cui il relay ha
		// accettato lo stato) e `seq`. `receivedAt` da solo basterebbe nella
		// pratica, ma due stati accettati nello stesso millisecondo resterebbero
		// indistinguibili. Un client vecchio non manda il campo e riceve tutto
		// come prima.
		const known = new Map<string, { seq: number; receivedAt: number }>();
		if (Array.isArray(msg.snapshots)) {
			for (const entry of msg.snapshots) {
				if (
					entry &&
					typeof entry === 'object' &&
					typeof entry.hostId === 'string' &&
					typeof entry.seq === 'number' &&
					typeof entry.receivedAt === 'number'
				) {
					known.set(entry.hostId, { seq: entry.seq, receivedAt: entry.receivedAt });
				}
			}
		}

		for (const host of this.store.listHosts()) {
			const activeWs = this.activeHosts.get(host.id);
			const activeData = activeWs?.data as HostWsSession | undefined;
			const state = activeData?.latestState ?? host.lastState;
			const receivedAt = activeData?.stateReceivedAt ?? host.lastStateAt;
			const seq = activeData?.lastAcceptedSeq ?? 0;
			if (state && receivedAt !== null) {
				const cached = known.get(host.id);
				// `seq` 0 e' quello che un host spento riporta sempre: in quel caso
				// l'identita' dello stato e' solo `receivedAt`.
				const sameState = cached && cached.receivedAt === receivedAt && (seq === 0 || cached.seq === seq);
				if (sameState) continue;
				const frame: RelayToClientFrame = {
					type: 'host_snapshot',
					hostId: host.id,
					seq,
					receivedAt,
					state
				};
				ws.send(JSON.stringify(frame));
			}
		}

		this.broadcastClientsToHosts();
	}

	private processClientCommand(
		ws: ServerWebSocket<RelayWsData>,
		conn: ClientWsSession,
		msg: Record<string, unknown>
	): void {
		const commandId = msg.commandId;
		const hostId = msg.hostId;
		const command = msg.command as RemoteCommand | undefined;

		if (
			typeof commandId !== 'string' ||
			typeof hostId !== 'string' ||
			!command ||
			typeof command !== 'object' ||
			typeof command.kind !== 'string'
		) {
			ws.close(CloseCode.protocolError, 'invalid command frame');
			return;
		}
		// R-REM-38: un gesto dal telefono lo rende il dispositivo usato più di recente.
		this.store.touchDeviceActive(conn.deviceId, Date.now());

		// Comandi che esistono solo sul collegamento fra computer: dal telefono
		// non c'e' il confinamento di percorsi e ambiti che Rust fa fra computer
		// (R-REM-24). Si rifiutano prima di ogni altro controllo, cosi' un host
		// spento non li fa sembrare consegnabili.
		if (PEER_ONLY_COMMANDS[command.kind]) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'unsupported', message: `Command "${command.kind}" is reserved to the computer link` }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'unsupported');
			return;
		}

		// `deferIfOffline` vale solo per un `create_task` che resta in coda
		// (R-REM-22): altrove sarebbe un comando accettato e mai eseguito.
		// Con `start` sarebbe peggio (RV-R2): il lavoro partirebbe da solo al
		// ritorno della macchina, e un secondo tentativo ne creerebbe un altro.
		const wantsDefer = msg.deferIfOffline === true;
		const deferredStart =
			wantsDefer && command.kind === 'create_task' && command.start !== undefined;
		if (deferredStart) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: {
					code: 'unsupported',
					message: 'deferIfOffline cannot start work: queue it instead'
				}
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'unsupported');
			return;
		}
		if (wantsDefer && command.kind !== 'create_task') {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'unsupported', message: 'deferIfOffline is only valid for create_task' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'unsupported');
			return;
		}

		const hostRecord = this.store.getHost(hostId);
		if (!hostRecord) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'not_found', message: 'Host not found' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'not_found');
			return;
		}

		const hostWs = this.activeHosts.get(hostId);
		const hostData = hostWs?.data as HostWsSession | undefined;
		if (!hostWs || !hostData || !hostData.helloReceived) {
			if (wantsDefer) {
				// La macchina e' spenta: il relay conserva il lavoro e lo consegna
				// al ritorno (R-REM-22). Le funzioni dichiarate l'ultima volta
				// dicono se quella macchina sapra' eseguirlo.
				if (!hostRecord.features.includes(COMMAND_FEATURE[command.kind])) {
					this.sendToClient(ws, {
						type: 'command_result',
						hostId,
						commandId,
						ok: false,
						error: { code: 'unsupported', message: 'Host does not support task_edit' }
					});
					this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'unsupported');
					return;
				}
				const stored = this.store.saveDeferredCommand(
					hostId,
					commandId,
					conn.deviceId,
					command.kind,
					command,
					Date.now()
				);
				if (!stored) {
					this.sendToClient(ws, {
						type: 'command_result',
						hostId,
						commandId,
						ok: false,
						error: { code: 'rejected', message: 'Deferred command quota reached or commandId already queued' }
					});
					this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'rejected');
					return;
				}
				this.sendToClient(ws, {
					type: 'command_result',
					hostId,
					commandId,
					ok: true,
					deferred: true
				});
				this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'deferred');
				this.broadcastHostSummary(hostId);
				return;
			}
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'host_offline', message: 'Host is offline' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'host_offline');
			return;
		}

		const requiredFeature = COMMAND_FEATURE[command.kind];
		if (!requiredFeature || !hostData.features.includes(requiredFeature)) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'unsupported', message: `Host does not support feature "${requiredFeature}"` }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'unsupported');
			return;
		}

		// Tetto globale dei comandi in attesa per prevenire accumulo incontrollato in memoria
		if (this.pendingCommands.size >= MAX_GLOBAL_PENDING_COMMANDS) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'rejected', message: 'Global pending command quota reached' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'rejected');
			return;
		}

		// Tetto comandi in attesa per singolo dispositivo client
		let devicePendingCount = 0;
		for (const pending of this.pendingCommands.values()) {
			if (pending.deviceId === conn.deviceId) {
				devicePendingCount++;
			}
		}
		if (devicePendingCount >= MAX_PENDING_COMMANDS_PER_DEVICE) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'rejected', message: 'Device pending command quota reached' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'rejected');
			return;
		}

		// Rifiuta comandi duplicati in attesa dalla stessa sessione client
		for (const pending of this.pendingCommands.values()) {
			if (pending.clientWs === ws && pending.clientCommandId === commandId) {
				this.sendToClient(ws, {
					type: 'command_result',
					hostId,
					commandId,
					ok: false,
					error: { code: 'rejected', message: 'Duplicate pending commandId' }
				});
				this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'rejected');
				return;
			}
		}

		// Il relay assegna un proprio UUID di routing unico per l'inoltro all'host
		const relayCommandId = randomUUID();
		const forwardFrame: RelayToHostFrame = {
			type: 'command',
			commandId: relayCommandId,
			device: { id: conn.deviceId, name: conn.deviceName },
			command
		};
		hostWs.send(JSON.stringify(forwardFrame));

		const commandTimeout = this.config.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
		const pendingEntry: PendingCommand = {
			relayCommandId,
			clientCommandId: commandId,
			hostId,
			deviceId: conn.deviceId,
			kind: command.kind,
			clientWs: ws,
			timer: undefined as unknown as Timer
		};

		const timer = setTimeout(() => {
			const current = this.pendingCommands.get(relayCommandId);
			if (current !== pendingEntry) return;
			this.pendingCommands.delete(relayCommandId);
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId: pendingEntry.clientCommandId,
				ok: false,
				error: { code: 'timeout', message: 'Command timed out' }
			});
			this.store.logCommand(Date.now(), conn.deviceId, hostId, command.kind, 'timeout');
		}, commandTimeout);
		timer.unref?.();
		pendingEntry.timer = timer;

		this.pendingCommands.set(relayCommandId, pendingEntry);
	}

	/**
	 * Annulla un lavoro che aspetta una macchina spenta (R-REM-22). Puo'
	 * annullarlo qualunque dispositivo abbinato e non solo chi l'ha messo in
	 * coda: i dispositivi sono tutti dello stesso utente e il lavoro compare
	 * «in attesa di <macchina>» su ognuno, quindi un annullamento da un secondo
	 * telefono deve funzionare invece di restare appeso.
	 */
	private processClientCancelDeferred(
		ws: ServerWebSocket<RelayWsData>,
		conn: ClientWsSession,
		msg: Record<string, unknown>
	): void {
		const hostId = msg.hostId;
		const commandId = msg.commandId;
		if (typeof hostId !== 'string' || !hostId || typeof commandId !== 'string' || !commandId) {
			ws.close(CloseCode.protocolError, 'invalid cancel_deferred frame');
			return;
		}

		// `cancelId` torna indietro: la PWA ha un'attesa aperta solo per
		// l'annullamento e la distingue dal risultato del comando originale
		// (RV-R7), che porta lo stesso `commandId`.
		const cancelId = typeof msg.cancelId === 'string' && msg.cancelId ? msg.cancelId : undefined;
		if (this.deferredInFlight.has(this.deferredKey(hostId, commandId))) {
			// Gia' scritto alla macchina e in attesa di conferma (S11-Q1): la
			// riga deve restare perche' serve al ritentativo, e il lavoro non e'
			// piu' annullabile. Stessa risposta di prima per la PWA (RV-R7).
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'not_found', message: 'Deferred command already delivered' },
				...(cancelId ? { cancelId } : {})
			});
			return;
		}
		const removed = this.store.deleteDeferredCommand(hostId, commandId);
		if (!removed) {
			this.sendToClient(ws, {
				type: 'command_result',
				hostId,
				commandId,
				ok: false,
				error: { code: 'not_found', message: 'Deferred command not found' },
				...(cancelId ? { cancelId } : {})
			});
			return;
		}

		this.sendToClient(ws, { type: 'command_result', hostId, commandId, ok: true, ...(cancelId ? { cancelId } : {}) });
		this.clearDeferredRetry(hostId, commandId);
		this.store.logCommand(Date.now(), conn.deviceId, hostId, removed.kind, 'cancelled');
		this.broadcastHostSummary(hostId);
	}

	private processClientResync(ws: ServerWebSocket<RelayWsData>, msg: Record<string, unknown>): void {
		const hostId = msg.hostId;
		if (typeof hostId !== 'string') {
			ws.close(CloseCode.protocolError, 'invalid resync frame');
			return;
		}

		const hostWs = this.activeHosts.get(hostId);
		const hostData = hostWs?.data as HostWsSession | undefined;
		let state: HostState | null = hostData?.latestState ?? null;
		let receivedAt: number | null = hostData?.stateReceivedAt ?? null;
		let seq = hostData?.lastAcceptedSeq ?? 0;

		if (!state) {
			const record = this.store.getHost(hostId);
			if (record?.lastState) {
				state = record.lastState;
				receivedAt = record.lastStateAt;
				seq = 0;
			}
		}

		if (state && receivedAt !== null) {
			const frame: RelayToClientFrame = {
				type: 'host_snapshot',
				hostId,
				seq,
				receivedAt,
				state
			};
			ws.send(JSON.stringify(frame));
		}
	}

	private processClientChatSubscribe(
		ws: ServerWebSocket<RelayWsData>,
		_conn: ClientWsSession,
		msg: Record<string, unknown>
	): void {
		const hostId = msg.hostId;
		const projectId = msg.projectId;
		const laneId = msg.laneId;

		if (
			typeof hostId !== 'string' ||
			!hostId ||
			hostId.length > 128 ||
			typeof projectId !== 'string' ||
			!projectId ||
			projectId.length > 256 ||
			typeof laneId !== 'string' ||
			!laneId ||
			laneId.length > 128
		) {
			ws.close(CloseCode.protocolError, 'invalid chat_subscribe frame');
			return;
		}

		let subs = this.clientSubscriptions.get(ws);
		if (!subs) {
			subs = new Set<string>();
			this.clientSubscriptions.set(ws, subs);
		}

		const key = `${hostId}\0${projectId}\0${laneId}`;
		if (subs.has(key)) {
			return;
		}

		if (subs.size >= MAX_CHAT_SUBSCRIPTIONS_PER_SOCKET) {
			// Tetto massimo per socket raggiunto: ignora ulteriori iscrizioni
			return;
		}

		subs.add(key);

		let watchers = this.chatWatchers.get(key);
		if (!watchers) {
			watchers = new Set<ServerWebSocket<RelayWsData>>();
			this.chatWatchers.set(key, watchers);
		}
		watchers.add(ws);

		if (watchers.size === 1) {
			this.notifyHostChatWatch(hostId);
		}
	}

	private processClientChatUnsubscribe(
		ws: ServerWebSocket<RelayWsData>,
		_conn: ClientWsSession,
		msg: Record<string, unknown>
	): void {
		const hostId = msg.hostId;
		const projectId = msg.projectId;
		const laneId = msg.laneId;

		if (
			typeof hostId !== 'string' ||
			!hostId ||
			hostId.length > 128 ||
			typeof projectId !== 'string' ||
			!projectId ||
			projectId.length > 256 ||
			typeof laneId !== 'string' ||
			!laneId ||
			laneId.length > 128
		) {
			ws.close(CloseCode.protocolError, 'invalid chat_unsubscribe frame');
			return;
		}

		const subs = this.clientSubscriptions.get(ws);
		const key = `${hostId}\0${projectId}\0${laneId}`;
		if (!subs || !subs.has(key)) {
			return;
		}

		subs.delete(key);
		if (subs.size === 0) {
			this.clientSubscriptions.delete(ws);
		}

		const watchers = this.chatWatchers.get(key);
		if (watchers) {
			watchers.delete(ws);
			if (watchers.size === 0) {
				this.chatWatchers.delete(key);
				this.notifyHostChatWatch(hostId);
			}
		}
	}

	private cleanupClientChatSubscriptions(ws: ServerWebSocket<RelayWsData>): void {
		const subs = this.clientSubscriptions.get(ws);
		if (!subs || subs.size === 0) {
			this.clientSubscriptions.delete(ws);
			return;
		}

		const affectedHostIds = new Set<string>();
		for (const key of subs) {
			const sepIdx = key.indexOf('\0');
			const hostId = sepIdx >= 0 ? key.slice(0, sepIdx) : key;
			const watchers = this.chatWatchers.get(key);
			if (watchers) {
				watchers.delete(ws);
				if (watchers.size === 0) {
					this.chatWatchers.delete(key);
					affectedHostIds.add(hostId);
				}
			}
		}
		this.clientSubscriptions.delete(ws);

		for (const hostId of affectedHostIds) {
			this.notifyHostChatWatch(hostId);
		}
	}

	private notifyHostChatWatch(hostId: string): void {
		const hostWs = this.activeHosts.get(hostId);
		if (!hostWs) return;
		const hostData = hostWs.data as HostWsSession | undefined;
		if (!hostData || !hostData.helloReceived) return;
		if (!hostData.features.includes('chat')) return;

		const prefix = `${hostId}\0`;
		const lanes: RemoteLaneRef[] = [];
		for (const key of this.chatWatchers.keys()) {
			if (key.startsWith(prefix)) {
				const rest = key.slice(prefix.length);
				const sep = rest.indexOf('\0');
				if (sep >= 0) {
					const projectId = rest.slice(0, sep);
					const laneId = rest.slice(sep + 1);
					lanes.push({ projectId, laneId });
				}
			}
		}

		const frame: RelayToHostFrame = {
			type: 'chat_watch',
			lanes
		};
		try {
			hostWs.send(JSON.stringify(frame));
		} catch {
			// Host disconnesso nel frattempo
		}
	}
	// ---------------------------------------------------------------------------
	// Diagnostica
	// ---------------------------------------------------------------------------

	private handleDiagMessage(
		ws: ServerWebSocket<RelayWsData>,
		session: DiagSession,
		raw: string | Buffer
	): void {
		const msg = parseJson(raw);
		if (!session.authed) {
			clearTimeout(session.authTimer);
			const token = msg?.type === 'auth' ? msg.token : undefined;
			if (typeof token !== 'string' || !tokensMatch(token, this.config.adminToken)) {
				ws.close(CLOSE_UNAUTHORIZED, 'unauthorized');
				return;
			}
			session.authed = true;
			session.authedAt = Date.now();
			ws.send(
				JSON.stringify({
					type: 'welcome',
					heartbeatMs: this.config.heartbeatMs,
					serverTime: session.authedAt
				})
			);
			session.heartbeat = setInterval(() => {
				session.seq += 1;
				ws.send(JSON.stringify({ type: 'ping', seq: session.seq, t: Date.now() }));
			}, this.config.heartbeatMs);
			return;
		}

		if (msg?.type === 'echo') {
			ws.send(JSON.stringify({ type: 'echo', t: msg.t, serverTime: Date.now() }));
		}
	}

	// ---------------------------------------------------------------------------
	// Battito periodico ed emissioni
	// ---------------------------------------------------------------------------

	private startHeartbeat(): void {
		this.heartbeatInterval = setInterval(() => {
			const now = Date.now();

			// Battito verso le macchine.
			for (const [hostId, ws] of this.activeHosts.entries()) {
				const data = ws.data as HostWsSession;
				if (now - data.lastInboundAt > HEARTBEAT_TIMEOUT_MS) {
					ws.close(CloseCode.protocolError, 'heartbeat timeout');
					continue;
				}
				data.pingSeq += 1;
				const frame: RelayToHostFrame = { type: 'ping', seq: data.pingSeq, t: now };
				ws.send(JSON.stringify(frame));
			}

			// Battito verso i client PWA.
			for (const ws of this.activeClients) {
				const data = ws.data as ClientWsSession;
				if (data.helloReceived) {
					if (now - data.lastInboundAt > HEARTBEAT_TIMEOUT_MS) {
						ws.close(CloseCode.protocolError, 'heartbeat timeout');
						continue;
					}
					data.pingSeq += 1;
					const frame: RelayToClientFrame = { type: 'ping', seq: data.pingSeq, t: now };
					ws.send(JSON.stringify(frame));
				}
			}
		}, this.config.heartbeatMs);
		this.heartbeatInterval.unref?.();
	}

	/** Notifica a tutti i client collegati un frame. */
	broadcastToClients(frame: RelayToClientFrame): void {
		const payload = JSON.stringify(frame);
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.helloReceived) {
				ws.send(payload);
			}
		}
	}

	/** Rimanda ai client il riepilogo di una macchina, outbox compreso. */
	private broadcastHostSummary(hostId: string): void {
		const summary = this.getHostSummary(hostId);
		if (summary) this.broadcastToClients({ type: 'host_status', host: summary });
	}

	/** Invia a tutte le macchine connesse l'elenco dei dispositivi attualmente online. */
	broadcastClientsToHosts(): void {
		const clients = this.getConnectedDeviceInfos();
		const frame: RelayToHostFrame = { type: 'clients', clients };
		const payload = JSON.stringify(frame);
		for (const ws of this.activeHosts.values()) {
			ws.send(payload);
		}
	}

	private sendToClient(ws: ServerWebSocket<RelayWsData> | null, frame: RelayToClientFrame): void {
		if (!ws) return;
		try {
			ws.send(JSON.stringify(frame));
		} catch {
			// Il client potrebbe essersi disconnesso nel frattempo.
		}
	}

	/** Restituisce l'elenco dei dispositivi unici attualmente collegati al relay. */
	getConnectedDeviceInfos(): DeviceInfo[] {
		const seen = new Set<string>();
		const list: DeviceInfo[] = [];
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.helloReceived && !seen.has(data.deviceId)) {
				seen.add(data.deviceId);
				list.push({ id: data.deviceId, name: data.deviceName });
			}
		}
		return list;
	}

	/** Verifica se un dispositivo ha almeno una connessione WebSocket aperta. */
	isDeviceOnline(deviceId: string): boolean {
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.deviceId === deviceId && data.helloReceived) return true;
		}
		return false;
	}

	/** Restituisce l'insieme degli identificativi dei dispositivi che hanno almeno un socket client attivo e visibile. */
	getActiveVisibleDeviceIds(): Set<string> {
		const visible = new Set<string>();
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.helloReceived && data.visible !== false) {
				visible.add(data.deviceId);
			}
		}
		return visible;
	}

	/** Verifica se una macchina ha una connessione WebSocket aperta. */
	isHostOnline(hostId: string): boolean {
		return this.activeHosts.has(hostId);
	}

	/** Riepilogo dei lavori che aspettano questa macchina (R-REM-22), se ce ne sono. */
	private deferredForSummary(hostId: string): { deferred?: HostSummary['deferred'] } {
		const list = this.store.listDeferredSummaries(hostId);
		return list.length > 0 ? { deferred: list } : {};
	}

	/** Restituisce il riepilogo di una macchina registrata. */
	getHostSummary(hostId: string): HostSummary | null {
		const record = this.store.getHost(hostId);
		if (!record) return null;
		const activeWs = this.activeHosts.get(hostId);
		const activeData = activeWs?.data as HostWsSession | undefined;
		return {
			id: record.id,
			name: record.name,
			platform: record.platform,
			appVersion: record.appVersion,
			features: activeData?.features ?? record.features,
			online: this.isHostOnline(hostId),
			pairedAt: record.pairedAt,
			lastSeenAt: record.lastSeenAt,
			...this.deferredForSummary(hostId)
		};
	}

	/** Elenca il riassunto di tutte le macchine registrate. */
	getAllHostSummaries(): HostSummary[] {
		return this.store.listHosts().map((h) => ({
			id: h.id,
			name: h.name,
			platform: h.platform,
			appVersion: h.appVersion,
			features: (this.activeHosts.get(h.id)?.data as HostWsSession | undefined)?.features ?? h.features,
			online: this.isHostOnline(h.id),
			pairedAt: h.pairedAt,
			lastSeenAt: h.lastSeenAt,
			...this.deferredForSummary(h.id)
		}));
	}

	// ---------------------------------------------------------------------------
	// Azioni esterne di revoca e sostituzione
	// ---------------------------------------------------------------------------

	/** Chiude tutti i socket di una macchina (pre-hello e post-hello) su revoca o sostituzione. */
	closeHostIfConnected(hostId: string, code: number, reason: string): void {
		const sockets = this.hostSockets.get(hostId);
		if (sockets) {
			for (const ws of Array.from(sockets)) {
				ws.close(code, reason);
			}
			this.hostSockets.delete(hostId);
		}
		const active = this.activeHosts.get(hostId);
		if (active) {
			active.close(code, reason);
			this.activeHosts.delete(hostId);
		}
	}

	/** Chiude tutti i socket di un dispositivo revocato. */
	revokeDeviceSockets(deviceId: string): void {
		// Le consegne rinvii in volo per questo telefono non hanno piu' un
		// destinatario: si smette di attenderle. La riga nell'outbox l'ha gia'
		// tolta l'invalidazione dello store (S11-L2).
		for (const [relayCommandId, pending] of Array.from(this.pendingCommands.entries())) {
			if (pending.deferred && pending.deviceId === deviceId) {
				this.pendingCommands.delete(relayCommandId);
				this.deferredInFlight.delete(this.deferredKey(pending.hostId, pending.clientCommandId));
				this.clearDeferredRetry(pending.hostId, pending.clientCommandId);
			}
		}
		for (const ws of this.activeClients) {
			const data = ws.data as ClientWsSession;
			if (data.deviceId === deviceId) {
				ws.close(CloseCode.revoked, 'device revoked');
			}
		}
		this.broadcastClientsToHosts();
	}
}
