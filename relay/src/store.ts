import { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type {
	Feature,
	HostState,
	PairingKind,
	Platform,
	RemoteCommand,
	RemoteDeferredTask
} from './protocol.ts';
export const MAX_ACTIVE_CODES_PER_DEVICE = 10;
export const PAIRING_CODE_SWEEP_MS = 60_000;
/** Righe di registro comandi conservate per la diagnostica. */
export const COMMAND_LOG_MAX = 500;
/**
 * La potatura del registro e' una `DELETE` con sottoquery sull'intera tabella:
 * eseguirla a ogni comando costava una scansione completa. Ogni N inserimenti
 * basta a tenere la tabella vicina al tetto, con l'errore massimo di N righe.
 */
export const COMMAND_LOG_PRUNE_EVERY = 64;
export const MAX_PUSH_SUBSCRIPTIONS_PER_DEVICE = 5;
/** Tetto dei lavori in attesa per una macchina spenta: evita una crescita senza fine dell'outbox. */
export const MAX_DEFERRED_PER_HOST = 20;
/** Anteprima del prompt mostrata nella PWA per un lavoro in attesa. */
export const DEFERRED_PROMPT_PREVIEW = 200;
/** R-REM-37: quanti QR per il punto della chat possono restare validi insieme per host. */
export const MAX_ACTIVE_HANDOFF_CODES_PER_HOST = 10;

export interface HostRecord {
	id: string;
	name: string;
	platform: Platform;
	appVersion: string;
	features: Feature[];
	pairedAt: number;
	lastSeenAt: number | null;
	credentialHash: string;
	lastState: HostState | null;
	lastStateAt: number | null;
}

export interface DeviceRecord {
	id: string;
	name: string;
	createdAt: number;
	lastSeenAt: number | null;
	sessionHash: string;
	revoked: boolean;
}

export interface PushSubscriptionRecord {
	id: string;
	deviceId: string;
	endpoint: string;
	p256dh: string;
	auth: string;
	userAgent: string | null;
	/** Lingua dichiarata dal dispositivo per le notifiche; `null` per i client vecchi (inglese). */
	language: string | null;
	createdAt: number;
	lastUsedAt: number | null;
}

interface RawHostRow {
	id: string;
	name: string;
	platform: string;
	app_version: string;
	features: string;
	paired_at: number;
	last_seen_at: number | null;
	credential_hash: string;
	last_state: string | null;
	last_state_at: number | null;
}

interface RawDeferredRow {
	host_id: string;
	command_id: string;
	device_id: string;
	kind: string;
	command: string;
	project_id: string;
	prompt_preview: string;
	created_at: number;
}

interface RawDeviceRow {
	id: string;
	name: string;
	created_at: number;
	last_seen_at: number | null;
	session_hash: string;
	revoked: number;
	last_active_at?: number | null;
}

interface HandoffTarget {
	hostId: string;
	projectId: string;
	laneId: string;
	messageId: string;
}

/**
 * Gestore della persistenza SQLite per dispositivi, macchine, codici e comandi.
 * Utilizza WAL per consentire letture concorrenti senza bloccare le scritture.
 */
export class RelayStore {
	private readonly db: Database;
	private closed = false;
	private sweepTimer?: Timer;
	private commandLogInserts = 0;
	constructor(dataDir: string) {
		const dbPath = join(dataDir, 'relay.db');
		this.db = new Database(dbPath);
		this.db.exec('PRAGMA journal_mode = WAL;');
		this.initSchema();
		// Pulizia periodica dei codici di abbinamento scaduti o consumati
		this.sweepTimer = setInterval(() => {
			this.prunePairingCodes(Date.now());
		}, PAIRING_CODE_SWEEP_MS);
		this.sweepTimer.unref?.();
	}

	private initSchema(): void {
		const versionRow = this.db.query<{ user_version: number }, []>('PRAGMA user_version;').get();
		const currentVersion = versionRow?.user_version ?? 0;
		if (currentVersion < 1) {
			this.db.run(`
				CREATE TABLE IF NOT EXISTS devices (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL,
					created_at INTEGER NOT NULL,
					last_seen_at INTEGER,
					session_hash TEXT NOT NULL,
					revoked INTEGER NOT NULL DEFAULT 0
				);
				CREATE TABLE IF NOT EXISTS hosts (
					id TEXT PRIMARY KEY,
					name TEXT NOT NULL,
					platform TEXT NOT NULL,
					app_version TEXT NOT NULL,
					features TEXT NOT NULL,
					paired_at INTEGER NOT NULL,
					last_seen_at INTEGER,
					credential_hash TEXT NOT NULL,
					last_state TEXT,
					last_state_at INTEGER
				);
				CREATE TABLE IF NOT EXISTS pairing_codes (
					code_hash TEXT PRIMARY KEY,
					kind TEXT NOT NULL,
					created_by_device TEXT,
					expires_at INTEGER NOT NULL,
					used_at INTEGER
				);
				CREATE TABLE IF NOT EXISTS command_log (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					at INTEGER NOT NULL,
					device_id TEXT NOT NULL,
					host_id TEXT NOT NULL,
					kind TEXT NOT NULL,
					outcome TEXT NOT NULL
				);
				CREATE INDEX IF NOT EXISTS idx_devices_session ON devices (session_hash);
				CREATE INDEX IF NOT EXISTS idx_hosts_credential ON hosts (credential_hash);
				CREATE INDEX IF NOT EXISTS idx_pairing_codes_lookup ON pairing_codes (kind, expires_at);
			`);
			this.db.run('PRAGMA user_version = 1;');
		}
		if (currentVersion < 2) {
			this.db.run(`
				CREATE TABLE IF NOT EXISTS vapid_keys (
					id TEXT PRIMARY KEY,
					public_key TEXT NOT NULL,
					private_key TEXT NOT NULL,
					created_at INTEGER NOT NULL
				);
				CREATE TABLE IF NOT EXISTS push_subscriptions (
					id TEXT PRIMARY KEY,
					device_id TEXT NOT NULL,
					endpoint TEXT NOT NULL UNIQUE,
					p256dh TEXT NOT NULL,
					auth TEXT NOT NULL,
					user_agent TEXT,
					created_at INTEGER NOT NULL,
					last_used_at INTEGER
				);
				CREATE INDEX IF NOT EXISTS idx_push_subs_device ON push_subscriptions (device_id);
				CREATE INDEX IF NOT EXISTS idx_push_subs_endpoint ON push_subscriptions (endpoint);
			`);
			this.db.run('PRAGMA user_version = 2;');
		}
		if (currentVersion < 3) {
			// Lingua delle notifiche per dispositivo: `NULL` per le sottoscrizioni
			// registrate prima di questo campo, che ricevono l'inglese.
			const columns = this.db
				.query<{ name: string }, []>('PRAGMA table_info(push_subscriptions);')
				.all();
			if (!columns.some((column) => column.name === 'language')) {
				this.db.run('ALTER TABLE push_subscriptions ADD COLUMN language TEXT;');
			}
			this.db.run('PRAGMA user_version = 3;');
		}
		if (currentVersion < 4) {
			// Outbox dei `create_task` rinviati a macchina spenta (R-REM-22). Il
			// comando intero sta in JSON: al ritorno dell'host va inoltrato cosi'
			// com'e', con il `commandId` scelto dal telefono come chiave.
			this.db.run(`
				CREATE TABLE IF NOT EXISTS deferred_commands (
					host_id TEXT NOT NULL,
					command_id TEXT NOT NULL,
					device_id TEXT NOT NULL,
					kind TEXT NOT NULL,
					command TEXT NOT NULL,
					project_id TEXT NOT NULL,
					prompt_preview TEXT NOT NULL,
					created_at INTEGER NOT NULL,
					PRIMARY KEY (host_id, command_id)
				);
				CREATE INDEX IF NOT EXISTS idx_deferred_host ON deferred_commands (host_id, created_at);
			`);
			this.db.run('PRAGMA user_version = 4;');
		}
		if (currentVersion < 5) {
			// R-MI-55: deposito del codice corto (solo indice, cifrato e scadenza)
			// e R-REM-25/R-MI-52: il codice del telefono e il dispositivo che
			// nasce da lui ricordano l'host che li ha creati.
			this.db.run(`
				CREATE TABLE IF NOT EXISTS mailbox (
					id TEXT PRIMARY KEY,
					payload TEXT NOT NULL,
					created_by_host TEXT NOT NULL,
					expires_at INTEGER NOT NULL
				);
				CREATE INDEX IF NOT EXISTS idx_mailbox_expiry ON mailbox (expires_at);
			`);
			const pairingColumns = this.db
				.query<{ name: string }, []>('PRAGMA table_info(pairing_codes);')
				.all();
			if (!pairingColumns.some((column) => column.name === 'created_by_host')) {
				this.db.run('ALTER TABLE pairing_codes ADD COLUMN created_by_host TEXT;');
			}
			const deviceColumns = this.db
				.query<{ name: string }, []>('PRAGMA table_info(devices);')
				.all();
			if (!deviceColumns.some((column) => column.name === 'host_id')) {
				this.db.run('ALTER TABLE devices ADD COLUMN host_id TEXT;');
			}
			this.db.run('PRAGMA user_version = 5;');
		}
		if (currentVersion < 6) {
			// R-REM-37: QR monouso per il punto della chat (solo hash del token,
			// destinazione e scadenza; nessun contenuto della conversazione).
			// R-REM-38: ultimo uso reale del dispositivo per scegliere il più recente.
			this.db.run(`
				CREATE TABLE IF NOT EXISTS handoff_codes (
					token_hash TEXT PRIMARY KEY,
					host_id TEXT NOT NULL,
					project_id TEXT NOT NULL,
					lane_id TEXT NOT NULL,
					message_id TEXT NOT NULL,
					expires_at INTEGER NOT NULL
				);
				CREATE INDEX IF NOT EXISTS idx_handoff_host ON handoff_codes (host_id, expires_at);
			`);
			const deviceColumns = this.db
				.query<{ name: string }, []>('PRAGMA table_info(devices);')
				.all();
			if (!deviceColumns.some((column) => column.name === 'last_active_at')) {
				this.db.run('ALTER TABLE devices ADD COLUMN last_active_at INTEGER;');
			}
			this.db.run('PRAGMA user_version = 6;');
		}
	}

	/**
	 * Registra un nuovo dispositivo client abbinato.
	 *
	 * `hostId` (R-REM-25, R-MI-52) e' l'host che ha generato il codice: solo lui
	 * potra' revocare il telefono. `null` per i dispositivi abbinati con il
	 * token amministratore o con un codice emesso da un telefono.
	 */
	createDevice(name: string, sessionHash: string, now: number, hostId: string | null = null): { id: string; name: string } {
		const id = randomUUID();
		this.db
			.query(
				'INSERT INTO devices (id, name, created_at, last_seen_at, session_hash, revoked, host_id) VALUES (?, ?, ?, ?, ?, 0, ?);'
			)
			.run(id, name, now, now, sessionHash, hostId);
		return { id, name };
	}

	/** Cerca un dispositivo attivo tramite l'impronta del token di sessione. */
	findDeviceBySessionHash(sessionHash: string): DeviceRecord | null {
		const row = this.db
			.query<RawDeviceRow, [string]>('SELECT * FROM devices WHERE session_hash = ? LIMIT 1;')
			.get(sessionHash);
		if (!row) return null;
		return {
			id: row.id,
			name: row.name,
			createdAt: row.created_at,
			lastSeenAt: row.last_seen_at,
			sessionHash: row.session_hash,
			revoked: row.revoked === 1
		};
	}

	/** Aggiorna il timestamp di ultima attivita' del dispositivo. */
	touchDevice(id: string, now: number): void {
		if (this.closed) return;
		this.db.query('UPDATE devices SET last_seen_at = ? WHERE id = ?;').run(now, id);
	}

	/**
	 * R-REM-38: il dispositivo è stato usato (app in primo piano o gesto).
	 * Distinto dalla sola connessione: un telefono in tasca resta collegato
	 * senza essere «l'ultimo usato».
	 */
	touchDeviceActive(id: string, now: number): void {
		if (this.closed) return;
		this.db
			.query('UPDATE devices SET last_active_at = ?, last_seen_at = ? WHERE id = ?;')
			.run(now, now, id);
	}

	/** Telefoni abbinati a un host (per l'abilitazione della cattura sul desktop). */
	listDevicesForHost(hostId: string): Array<{
		id: string;
		name: string;
		createdAt: number;
		lastSeenAt: number | null;
		lastActiveAt: number | null;
	}> {
		if (this.closed) return [];
		const rows = this.db
			.query<RawDeviceRow, [string]>(
				'SELECT * FROM devices WHERE host_id = ? AND revoked = 0 ORDER BY created_at ASC;'
			)
			.all(hostId);
		return rows.map((row) => ({
			id: row.id,
			name: row.name,
			createdAt: row.created_at,
			lastSeenAt: row.last_seen_at,
			lastActiveAt: row.last_active_at ?? row.last_seen_at
		}));
	}

	/** Tutti i dispositivi attivi con l'ultimo uso, per scegliere il destinatario di un avviso. */
	listDevicesWithActivity(): Array<{
		id: string;
		name: string;
		lastActiveAt: number | null;
		lastSeenAt: number | null;
	}> {
		if (this.closed) return [];
		const rows = this.db
			.query<RawDeviceRow, []>('SELECT * FROM devices WHERE revoked = 0;')
			.all();
		return rows.map((row) => ({
			id: row.id,
			name: row.name,
			lastActiveAt: row.last_active_at ?? null,
			lastSeenAt: row.last_seen_at
		}));
	}

	/**
	 * Unica invalidazione di un dispositivo (S11-L2): revoca la sessione e
	 * toglie insieme codici non usati, sottoscrizioni push e lavori rinviati.
	 * Le anteprime e i socket li chiude `invalidateDevice` in `api.ts`, cosi'
	 * revoca da Studio, revoca dalla PWA e logout seguono lo stesso percorso.
	 *
	 * Idempotente: ripeterla su un dispositivo gia' revocato rifinisce le
	 * pulizie, senza dire di no a chi ripete la revoca. `false` solo se il
	 * dispositivo non esiste.
	 */
	invalidateDevice(id: string): boolean {
		const row = this.db.query<{ id: string }, [string]>('SELECT id FROM devices WHERE id = ? LIMIT 1;').get(id);
		if (!row) return false;
		this.db.query('UPDATE devices SET revoked = 1 WHERE id = ?;').run(id);
		// Invalida e rimuove immediatamente i codici non utilizzati emessi dal dispositivo revocato
		this.db.query('DELETE FROM pairing_codes WHERE created_by_device = ? AND used_at IS NULL;').run(id);
		// Rimuove anche le sottoscrizioni push associate al dispositivo revocato
		this.db.query('DELETE FROM push_subscriptions WHERE device_id = ?;').run(id);
		// RV-R1: i lavori rinviati messi in coda dal telefono revocato non
		// devono partire al ritorno della macchina. Un telefono rubato che
		// lascia 20 `create_task` diventa altrimenti una shell differita.
		this.db.query('DELETE FROM deferred_commands WHERE device_id = ?;').run(id);
		return true;
	}

	/** Elenca tutti i dispositivi non revocati. */
	listDevices(): Array<{ id: string; name: string; createdAt: number; lastSeenAt: number | null }> {
		const rows = this.db
			.query<RawDeviceRow, []>(
				'SELECT id, name, created_at, last_seen_at, session_hash, revoked FROM devices WHERE revoked = 0 ORDER BY created_at ASC;'
			)
			.all();
		return rows.map((r) => ({
			id: r.id,
			name: r.name,
			createdAt: r.created_at,
			lastSeenAt: r.last_seen_at
		}));
	}

	/** Registra una macchina o ne aggiorna le credenziali preservando lo stato precedente. */
	upsertHost(
		hostId: string,
		name: string,
		platform: Platform,
		appVersion: string,
		credentialHash: string,
		now: number
	): void {
		const existing = this.db.query<{ id: string }, [string]>('SELECT id FROM hosts WHERE id = ?;').get(hostId);
		if (existing) {
			this.db
				.query('UPDATE hosts SET name = ?, platform = ?, app_version = ?, credential_hash = ? WHERE id = ?;')
				.run(name, platform, appVersion, credentialHash, hostId);
		} else {
			this.db
				.query(
					'INSERT INTO hosts (id, name, platform, app_version, features, paired_at, credential_hash) VALUES (?, ?, ?, ?, ?, ?, ?);'
				)
				.run(hostId, name, platform, appVersion, '[]', now, credentialHash);
		}
	}

	/** Cerca una macchina registrata tramite l'impronta del token di autenticazione. */
	getHostByCredentialHash(credentialHash: string): HostRecord | null {
		const row = this.db
			.query<RawHostRow, [string]>('SELECT * FROM hosts WHERE credential_hash = ? LIMIT 1;')
			.get(credentialHash);
		return row ? this.mapHost(row) : null;
	}

	/** Recupera una macchina per identificativo UUID. */
	getHost(hostId: string): HostRecord | null {
		if (this.closed) return null;
		const row = this.db.query<RawHostRow, [string]>('SELECT * FROM hosts WHERE id = ? LIMIT 1;').get(hostId);
		return row ? this.mapHost(row) : null;
	}

	/** Aggiorna i metadati dichiarati dalla macchina all'apertura del socket hello. */
	updateHostHello(
		hostId: string,
		name: string,
		platform: Platform,
		appVersion: string,
		features: Feature[],
		now: number
	): void {
		this.db
			.query('UPDATE hosts SET name = ?, platform = ?, app_version = ?, features = ?, last_seen_at = ? WHERE id = ?;')
			.run(name, platform, appVersion, JSON.stringify(features), now, hostId);
	}

	/** Persiste l'istantanea di stato dell'host. */
	saveHostState(hostId: string, state: HostState, now: number): void {
		if (this.closed) return;
		this.db
			.query('UPDATE hosts SET last_state = ?, last_state_at = ?, last_seen_at = ? WHERE id = ?;')
			.run(JSON.stringify(state), now, now, hostId);
	}

	/** Aggiorna il timestamp di ultima attivita' della macchina. */
	touchHost(hostId: string, now: number): void {
		if (this.closed) return;
		this.db.query('UPDATE hosts SET last_seen_at = ? WHERE id = ?;').run(now, hostId);
	}

	/** Elenca tutte le macchine abbinate. */
	listHosts(): HostRecord[] {
		if (this.closed) return [];
		const rows = this.db.query<RawHostRow, []>('SELECT * FROM hosts ORDER BY paired_at ASC;').all();
		return rows.map((r) => this.mapHost(r));
	}

	/** Elimina una macchina, il suo stato e i lavori che aspettavano il suo ritorno. */
	deleteHost(hostId: string): boolean {
		const res = this.db.query('DELETE FROM hosts WHERE id = ?;').run(hostId);
		// Alla revoca l'outbox non ha piu' destinatario: senza questa pulizia le
		// righe resterebbero per sempre (R-REM-22).
		this.db.query('DELETE FROM deferred_commands WHERE host_id = ?;').run(hostId);
		this.db.query('DELETE FROM handoff_codes WHERE host_id = ?;').run(hostId);
		// RV-R3: i codici telefono che questo host aveva coniato valgono solo
		// finche' l'host esiste. Consumarli qui evita che una credenziale host
		// compromessa lasci 10 minuti di sessioni complete dopo la revoca.
		this.db.query('DELETE FROM pairing_codes WHERE created_by_host = ? AND used_at IS NULL;').run(hostId);
		return res.changes > 0;
	}

	// -------------------------------------------------------------------------
	// Outbox dei lavori rinviati (R-REM-22)
	// -------------------------------------------------------------------------

	/**
	 * Conserva un `create_task` per una macchina spenta. Oltre il tetto per host
	 * rifiuta il nuovo invece di scartare un lavoro gia' accettato: il telefono
	 * riceve `rejected` e lo puo' dire, senza perdite silenziose.
	 * Restituisce `false` anche per un `commandId` gia' presente.
	 */
	saveDeferredCommand(
		hostId: string,
		commandId: string,
		deviceId: string,
		kind: string,
		command: RemoteCommand,
		now: number
	): boolean {
		if (this.closed) return false;
		const existing = this.db
			.query<{ command_id: string }, [string, string]>(
				'SELECT command_id FROM deferred_commands WHERE host_id = ? AND command_id = ? LIMIT 1;'
			)
			.get(hostId, commandId);
		if (existing) return false;
		if (this.countDeferredForHost(hostId) >= MAX_DEFERRED_PER_HOST) return false;

		const projectId =
			'projectId' in command && typeof command.projectId === 'string' ? command.projectId : '';
		const prompt =
			'prompt' in command && typeof command.prompt === 'string' ? command.prompt : '';
		this.db
			.query(
				`INSERT INTO deferred_commands (host_id, command_id, device_id, kind, command, project_id, prompt_preview, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?);`
			)
			.run(
				hostId,
				commandId,
				deviceId,
				kind,
				JSON.stringify(command),
				projectId,
				prompt.slice(0, DEFERRED_PROMPT_PREVIEW),
				now
			);
		return true;
	}

	/**
	 * Lavori rinviati di una macchina, dal piu' vecchio: l'ordine di consegna.
	 * RV-R1: si escludono le righe di un dispositivo revocato anche se la
	 * pulizia alla revoca non le ha toccate (revoca concorrente a un deposito).
	 */
	listDeferredForHost(hostId: string): Array<{
		commandId: string;
		deviceId: string;
		kind: string;
		command: RemoteCommand;
		/** Quando il telefono ha messo in coda il lavoro: `delivery.queuedAt`. */
		createdAt: number;
	}> {
		if (this.closed) return [];
		const rows = this.db
			.query<RawDeferredRow, [string]>(
				`SELECT d.* FROM deferred_commands d
				 INNER JOIN devices v ON v.id = d.device_id AND v.revoked = 0
				 WHERE d.host_id = ? ORDER BY d.created_at ASC, d.rowid ASC;`
			)
			.all(hostId);
		const out: Array<{
			commandId: string;
			deviceId: string;
			kind: string;
			command: RemoteCommand;
			createdAt: number;
		}> = [];
		for (const row of rows) {
			try {
				out.push({
					commandId: row.command_id,
					deviceId: row.device_id,
					kind: row.kind,
					command: JSON.parse(row.command) as RemoteCommand,
					createdAt: row.created_at
				});
			} catch {
				// Riga illeggibile: la si scarta invece di bloccare la consegna delle altre.
				this.db
					.query('DELETE FROM deferred_commands WHERE host_id = ? AND command_id = ?;')
					.run(row.host_id, row.command_id);
			}
		}
		return out;
	}

	/**
	 * Riepilogo per la PWA: cosa aspetta una macchina spenta. RV-R1: stesso
	 * filtro della consegna, cosi' un lavoro che non partira' mai (telefono
	 * revocato) non compare come «in attesa».
	 */
	listDeferredSummaries(hostId: string): RemoteDeferredTask[] {
		if (this.closed) return [];
		const rows = this.db
			.query<RawDeferredRow, [string]>(
				`SELECT d.* FROM deferred_commands d
				 INNER JOIN devices v ON v.id = d.device_id AND v.revoked = 0
				 WHERE d.host_id = ? ORDER BY d.created_at ASC, d.rowid ASC;`
			)
			.all(hostId);
		return rows.map((row) => ({
			commandId: row.command_id,
			projectId: row.project_id,
			prompt: row.prompt_preview,
			createdAt: row.created_at,
			deviceId: row.device_id
		}));
	}

	/** Righe valide nell'outbox di una macchina: quelle consegnabili (RV-R1). */
	countDeferredForHost(hostId: string): number {
		if (this.closed) return 0;
		const row = this.db
			.query<{ count: number }, [string]>(
				`SELECT COUNT(*) as count FROM deferred_commands d
				 INNER JOIN devices v ON v.id = d.device_id AND v.revoked = 0
				 WHERE d.host_id = ?;`
			)
			.get(hostId);
		return row?.count ?? 0;
	}

	/** Un lavoro rinviato senza toglierlo: chi lo ha chiesto e che cosa contiene. */
	getDeferredCommand(
		hostId: string,
		commandId: string
	): { deviceId: string; kind: string; command: RemoteCommand } | null {
		if (this.closed) return null;
		const row = this.db
			.query<RawDeferredRow, [string, string]>(
				'SELECT * FROM deferred_commands WHERE host_id = ? AND command_id = ? LIMIT 1;'
			)
			.get(hostId, commandId);
		if (!row) return null;
		try {
			return {
				deviceId: row.device_id,
				kind: row.kind,
				command: JSON.parse(row.command) as RemoteCommand
			};
		} catch {
			return null;
		}
	}

	/** Rimuove un lavoro rinviato: consegnato o annullato dal telefono. */
	deleteDeferredCommand(hostId: string, commandId: string): RemoteCommand | null {
		if (this.closed) return null;
		const row = this.db
			.query<RawDeferredRow, [string, string]>(
				'SELECT * FROM deferred_commands WHERE host_id = ? AND command_id = ? LIMIT 1;'
			)
			.get(hostId, commandId);
		if (!row) return null;
		this.db
			.query('DELETE FROM deferred_commands WHERE host_id = ? AND command_id = ?;')
			.run(hostId, commandId);
		try {
			return JSON.parse(row.command) as RemoteCommand;
		} catch {
			return null;
		}
	}

	/** Svuota l'outbox di una macchina: alla revoca i lavori non hanno piu' destinatario. */
	deleteDeferredForHost(hostId: string): number {
		if (this.closed) return 0;
		const res = this.db.query('DELETE FROM deferred_commands WHERE host_id = ?;').run(hostId);
		return res.changes;
	}

	// -------------------------------------------------------------------------
	// QR monouso per il punto della chat (R-REM-37)
	// -------------------------------------------------------------------------

	/** Salva il QR monouso. Oltre il tetto per host rifiuta il nuovo. */
	createHandoffCode(
		tokenHash: string,
		hostId: string,
		projectId: string,
		laneId: string,
		messageId: string,
		expiresAt: number,
		now: number
	): boolean {
		if (this.closed) return false;
		this.pruneHandoffCodes(now);
		const count = this.db
			.query<{ count: number }, [string, number]>(
				'SELECT COUNT(*) as count FROM handoff_codes WHERE host_id = ? AND expires_at > ?;'
			)
			.get(hostId, now);
		if ((count?.count ?? 0) >= MAX_ACTIVE_HANDOFF_CODES_PER_HOST) return false;
		this.db
			.query(
				'INSERT INTO handoff_codes (token_hash, host_id, project_id, lane_id, message_id, expires_at) VALUES (?, ?, ?, ?, ?, ?);'
			)
			.run(tokenHash, hostId, projectId, laneId, messageId, expiresAt);
		return true;
	}

	/**
	 * Consuma il QR una sola volta: `DELETE ... RETURNING` è atomico, quindi
	 * due scansioni simultanee non aprono entrambe il messaggio. Un token
	 * scaduto viene comunque rimosso e risulta non valido.
	 */
	consumeHandoffCode(tokenHash: string, now: number): HandoffTarget | null {
		if (this.closed) return null;
		const row = this.db
			.query<
				{
					host_id: string;
					project_id: string;
					lane_id: string;
					message_id: string;
					expires_at: number;
				},
				[string]
			>(
				'DELETE FROM handoff_codes WHERE token_hash = ? RETURNING host_id, project_id, lane_id, message_id, expires_at;'
			)
			.get(tokenHash);
		if (!row || row.expires_at <= now) return null;
		return {
			hostId: row.host_id,
			projectId: row.project_id,
			laneId: row.lane_id,
			messageId: row.message_id
		};
	}

	pruneHandoffCodes(now: number): number {
		if (this.closed) return 0;
		return this.db.query('DELETE FROM handoff_codes WHERE expires_at <= ?;').run(now).changes;
	}

	/** Salva un codice di abbinamento temporaneo. */
	createPairingCode(codeHash: string, kind: PairingKind, createdByDevice: string | null, expiresAt: number): void {
		this.db
			.query('INSERT INTO pairing_codes (code_hash, kind, created_by_device, expires_at) VALUES (?, ?, ?, ?);')
			.run(codeHash, kind, createdByDevice, expiresAt);
	}

	/**
	 * R-REM-25: codice emesso dall'host autenticato (non da un telefono). Il
	 * mittente resta scritto, cosi' il dispositivo che nasce da quel codice
	 * risulta abbinato a quell'host e solo lui puo' revocarlo.
	 */
	createHostPairingCode(codeHash: string, hostId: string, expiresAt: number): void {
		this.db
			.query('INSERT INTO pairing_codes (code_hash, kind, created_by_device, expires_at, created_by_host) VALUES (?, ?, NULL, ?, ?);')
			.run(codeHash, 'device', expiresAt, hostId);
	}

	/**
	 * Consuma un codice e dice chi lo ha emesso (telefono o host). `null` se il
	 * codice non vale. Serve a legare il nuovo dispositivo all'host giusto.
	 */
	consumeDeviceCode(codeHash: string, now: number): { hostId: string | null } | null {
		const row = this.db
			.query<{ created_by_host: string | null; created_by_device: string | null }, [string, number]>(
				`SELECT created_by_host, created_by_device FROM pairing_codes
				 WHERE code_hash = ? AND kind = 'device' AND used_at IS NULL AND expires_at > ?
				   AND (created_by_device IS NULL OR created_by_device IN (SELECT id FROM devices WHERE revoked = 0))
				   AND (created_by_host IS NULL OR created_by_host IN (SELECT id FROM hosts));`
			)
			.get(codeHash, now);
		if (!row) return null;
		const res = this.db
			.query(`UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL;`)
			.run(now, codeHash);
		if (res.changes === 0) return null;
		return { hostId: row.created_by_host };
	}

	/** Codici ancora validi emessi da un host: la stessa quota dei telefoni. */
	countActiveCodesForHost(hostId: string, now: number): number {
		if (this.closed) return 0;
		const row = this.db
			.query<{ count: number }, [string, number]>(
				'SELECT COUNT(*) as count FROM pairing_codes WHERE created_by_host = ? AND used_at IS NULL AND expires_at > ?;'
			)
			.get(hostId, now);
		return row?.count ?? 0;
	}

	/**
	 * R-MI-55: deposito del codice corto. Il relay conserva l'indice e il
	 * cifrato, mai il codice: `expiresAt` e' l'unico altro dato che gli serve
	 * per scartarlo. L'indice e' un derivato Argon2id del codice con sale fisso
	 * (RV-R5, D4): chi legge questo database non ritrova il codice con 2^40
	 * impronte veloci, gli costa una derivazione Argon2id per tentativo. Il
	 * cifrato resta illeggibile senza il codice, che il relay non ha mai.
	 * Un secondo deposito con lo stesso indice sostituisce il precedente (chi
	 * rigenera il codice corto non lascia copie vecchie), e questo non allunga
	 * la vita del deposito.
	 */
	depositMailbox(id: string, payload: string, hostId: string, expiresAt: number): number {
		this.db
			.query('INSERT OR REPLACE INTO mailbox (id, payload, created_by_host, expires_at) VALUES (?, ?, ?, ?);')
			.run(id, payload, hostId, expiresAt);
		return expiresAt;
	}

	/**
	 * R-MI-55: ritiro una volta sola. `DELETE ... RETURNING` e' atomico in
	 * SQLite, quindi due ritiri insieme non ottengono entrambi il contenuto.
	 */
	withdrawMailbox(id: string, now: number): string | null {
		const row = this.db
			.query<{ payload: string }, [string, number]>(
				'DELETE FROM mailbox WHERE id = ? AND expires_at > ? RETURNING payload;'
			)
			.get(id, now);
		return row?.payload ?? null;
	}

	/** Pulizia dei depositi scaduti, insieme ai codici. */
	pruneMailbox(now: number): number {
		return this.db.query('DELETE FROM mailbox WHERE expires_at <= ?;').run(now).changes;
	}

	/** Il dispositivo esiste ed e' stato abbinato da questo host? */
	deviceBelongsToHost(deviceId: string, hostId: string): boolean {
		const row = this.db
			.query<{ id: string }, [string, string]>('SELECT id FROM devices WHERE id = ? AND host_id = ? LIMIT 1;')
			.get(deviceId, hostId);
		return row !== null && row !== undefined;
	}

	/** Consuma un codice di abbinamento verificando tipo, validita' temporale e unicita'. */
	consumePairingCode(codeHash: string, kind: PairingKind, now: number): boolean {
		// Controllo atomico con subquery: richiede che il dispositivo emittente esista e non sia revocato
		const res = this.db
			.query(
				`UPDATE pairing_codes
				 SET used_at = ?
				 WHERE code_hash = ?
				   AND kind = ?
				   AND used_at IS NULL
				   AND expires_at > ?
				   AND (created_by_device IS NULL OR created_by_device IN (SELECT id FROM devices WHERE revoked = 0));`
			)
			.run(now, codeHash, kind, now);
		return res.changes > 0;
	}

	/** Rimuove i codici di abbinamento gia' utilizzati o scaduti. */
	prunePairingCodes(now: number): number {
		if (this.closed) return 0;
		const res = this.db.query('DELETE FROM pairing_codes WHERE used_at IS NOT NULL OR expires_at <= ?;').run(now);
		this.pruneHandoffCodes(now);
		return res.changes;
	}

	/** Conta i codici non scaduti e non ancora utilizzati emessi da un dispositivo. */
	countActiveCodesForDevice(deviceId: string, now: number): number {
		if (this.closed) return 0;
		const row = this.db
			.query<{ count: number }, [string, number]>(
				'SELECT COUNT(*) as count FROM pairing_codes WHERE created_by_device = ? AND used_at IS NULL AND expires_at > ?;'
			)
			.get(deviceId, now);
		return row?.count ?? 0;
	}

	/**
	 * Registra l'esito di un comando mantenendo le ultime 500 righe.
	 *
	 * La potatura non gira a ogni insert: la `DELETE ... NOT IN (SELECT ...
	 * LIMIT 500)` costa una scansione completa della tabella, e a ogni comando
	 * rendeva caro un registro che serve solo alla diagnostica. Si sfoltisce
	 * ogni `COMMAND_LOG_PRUNE_EVERY` inserimenti e alla chiusura del DB.
	 */
	logCommand(at: number, deviceId: string, hostId: string, kind: string, outcome: string): void {
		if (this.closed) return;
		this.db
			.query('INSERT INTO command_log (at, device_id, host_id, kind, outcome) VALUES (?, ?, ?, ?, ?);')
			.run(at, deviceId, hostId, kind, outcome);
		this.commandLogInserts += 1;
		if (this.commandLogInserts >= COMMAND_LOG_PRUNE_EVERY) {
			this.commandLogInserts = 0;
			this.pruneCommandLog();
		}
	}

	/** Riduce `command_log` alle ultime `COMMAND_LOG_MAX` righe. */
	pruneCommandLog(): void {
		if (this.closed) return;
		this.db
			.query(
				'DELETE FROM command_log WHERE id NOT IN (SELECT id FROM command_log ORDER BY id DESC LIMIT ?);'
			)
			.run(COMMAND_LOG_MAX);
	}


	/** Recupera la coppia di chiavi VAPID salvata in SQLite. */
	getVapidKeys(): { publicKey: string; privateKey: string } | null {
		if (this.closed) return null;
		const row = this.db
			.query<{ public_key: string; private_key: string }, [string]>(
				'SELECT public_key, private_key FROM vapid_keys WHERE id = ? LIMIT 1;'
			)
			.get('default');
		if (!row) return null;
		return { publicKey: row.public_key, privateKey: row.private_key };
	}

	/** Salva o aggiorna la coppia di chiavi VAPID in SQLite. */
	saveVapidKeys(publicKey: string, privateKey: string, now: number): void {
		if (this.closed) return;
		this.db
			.query(
				'INSERT OR REPLACE INTO vapid_keys (id, public_key, private_key, created_at) VALUES (?, ?, ?, ?);'
			)
			.run('default', publicKey, privateKey, now);
	}

	/** Salva una sottoscrizione push per un dispositivo rispettando il tetto per dispositivo. */
	savePushSubscription(
		deviceId: string,
		endpoint: string,
		p256dh: string,
		auth: string,
		userAgent: string | null,
		language: string | null,
		now: number
	): string {
		const existing = this.db
			.query<{ id: string }, [string]>('SELECT id FROM push_subscriptions WHERE endpoint = ? LIMIT 1;')
			.get(endpoint);

		if (existing) {
			this.db
				.query(
					'UPDATE push_subscriptions SET device_id = ?, p256dh = ?, auth = ?, user_agent = ?, language = ?, last_used_at = ? WHERE id = ?;'
				)
				.run(deviceId, p256dh, auth, userAgent, language, now, existing.id);
			return existing.id;
		}

		// Controllo quota per dispositivo: rimuove la piu' vecchia se eccede il tetto
		const countRow = this.db
			.query<{ count: number }, [string]>(
				'SELECT COUNT(*) as count FROM push_subscriptions WHERE device_id = ?;'
			)
			.get(deviceId);
		if ((countRow?.count ?? 0) >= MAX_PUSH_SUBSCRIPTIONS_PER_DEVICE) {
			this.db
				.query(
					`DELETE FROM push_subscriptions WHERE id IN (
						SELECT id FROM push_subscriptions WHERE device_id = ? ORDER BY created_at ASC LIMIT 1
					);`
				)
				.run(deviceId);
		}

		const id = randomUUID();
		this.db
			.query(
				'INSERT INTO push_subscriptions (id, device_id, endpoint, p256dh, auth, user_agent, language, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);'
			)
			.run(id, deviceId, endpoint, p256dh, auth, userAgent, language, now, now);
		return id;
	}

	/** Elimina una specifica sottoscrizione push tramite l'endpoint. */
	deletePushSubscription(endpoint: string): boolean {
		if (this.closed) return false;
		const res = this.db.query('DELETE FROM push_subscriptions WHERE endpoint = ?;').run(endpoint);
		return res.changes > 0;
	}

	/** Elimina le sottoscrizioni push di un dispositivo (opzionalmente filtrando per endpoint). */
	deletePushSubscriptionsForDevice(deviceId: string, endpoint?: string): number {
		if (this.closed) return 0;
		if (endpoint) {
			const res = this.db
				.query('DELETE FROM push_subscriptions WHERE device_id = ? AND endpoint = ?;')
				.run(deviceId, endpoint);
			return res.changes;
		}
		const res = this.db.query('DELETE FROM push_subscriptions WHERE device_id = ?;').run(deviceId);
		return res.changes;
	}

	/** Elenca tutte le sottoscrizioni push attive per un dato dispositivo. */
	getPushSubscriptionsForDevice(deviceId: string): PushSubscriptionRecord[] {
		if (this.closed) return [];
		return this.db
			.query<
				PushSubscriptionRecord,
				[string]
			>(
				'SELECT id, device_id as deviceId, endpoint, p256dh, auth, user_agent as userAgent, language, created_at as createdAt, last_used_at as lastUsedAt FROM push_subscriptions WHERE device_id = ?;'
			)
			.all(deviceId);
	}

	/** Elenca tutte le sottoscrizioni push di tutti i dispositivi non revocati. */
	getAllPushSubscriptions(): PushSubscriptionRecord[] {
		if (this.closed) return [];
		return this.db
			.query<PushSubscriptionRecord, []>(
				`SELECT p.id, p.device_id as deviceId, p.endpoint, p.p256dh, p.auth, p.user_agent as userAgent, p.language, p.created_at as createdAt, p.last_used_at as lastUsedAt
				 FROM push_subscriptions p
				 INNER JOIN devices d ON d.id = p.device_id
				 WHERE d.revoked = 0;`
			)
			.all();
	}
	close(): void {
		// Idempotente: `SocketHub.stop()` chiude lo store, e i test lo
		// richiamano a mano; una seconda `db.close()` farebbe eccezione.
		if (this.closed) return;
		// Sfoltisce le righe residue di registro non ancora potate.
		if (this.commandLogInserts > 0) this.pruneCommandLog();
		this.closed = true;
		clearInterval(this.sweepTimer);
		this.db.close();
	}
	private mapHost(row: RawHostRow): HostRecord {
		let features: Feature[] = [];
		try {
			const parsed = JSON.parse(row.features);
			if (Array.isArray(parsed)) features = parsed as Feature[];
		} catch {
			features = [];
		}

		let lastState: HostState | null = null;
		if (row.last_state) {
			try {
				lastState = JSON.parse(row.last_state) as HostState;
			} catch {
				lastState = null;
			}
		}

		return {
			id: row.id,
			name: row.name,
			platform: row.platform as Platform,
			appVersion: row.app_version,
			features,
			pairedAt: row.paired_at,
			lastSeenAt: row.last_seen_at,
			credentialHash: row.credential_hash,
			lastState,
			lastStateAt: row.last_state_at
		};
	}
}
