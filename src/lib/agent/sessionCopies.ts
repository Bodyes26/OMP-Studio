/**
 * Storico sessioni di un progetto presente su più macchine (R-MI-12, F19).
 *
 * L'elenco è **unificato** e ogni riga dice da quale macchina viene: a
 * differenza della coda, le sessioni vivono su una sola macchina e non si
 * replicano, quindi senza il badge l'utente non saprebbe dove riprenderle né
 * perché alcune non si aprono.
 *
 * Su un progetto presente su una sola macchina il badge non serve e non
 * compare: la domanda non si pone.
 */

/** Una copia del progetto su una macchina, da interrogare per lo storico. */
export interface SessionCopy {
	machineId: string;
	/** Nome mostrato nel badge. */
	name: string;
	/** Percorso del progetto su quella macchina. */
	projectPath: string;
	/** Il collegamento la raggiunge adesso: una copia spenta non si interroga. */
	online: boolean;
}

/** Una sessione dello storico, con la macchina che la possiede. */
export interface MachineSession<Entry> extends Record<string, unknown> {
	entry: Entry;
	machineId: string;
	machineName: string;
}

/** Esito della lettura di una copia: anche il fallimento, per non perderne traccia. */
export interface CopyResult<Entry> {
	copy: SessionCopy;
	entry: Entry;
}

/**
 * Unisce i risultati delle copie in un elenco unico, dal più recente.
 *
 * L'ordine è per `created_at` decrescente e, a parità, il nome della macchina:
 * così due sessioni create nello stesso secondo non ballano fra un aggiornamento
 * e l'altro. La chiave di deduplicazione include la macchina, perché lo stesso
 * id su due istanze sarebbe una coincidenza, non la stessa conversazione.
 */
export function mergeSessionCopies<Entry extends { id: string; created_at: number }>(
	results: readonly CopyResult<Entry>[]
): MachineSession<Entry>[] {
	const seen = new Set<string>();
	const merged: MachineSession<Entry>[] = [];
	for (const { copy, entry } of results) {
		const key = `${copy.machineId}\0${entry.id}`;
		if (seen.has(key)) continue;
		seen.add(key);
		merged.push({ entry, machineId: copy.machineId, machineName: copy.name });
	}
	return merged.sort(
		(a, b) =>
			b.entry.created_at - a.entry.created_at ||
			a.machineName.localeCompare(b.machineName) ||
			a.entry.id.localeCompare(b.entry.id)
	);
}

/**
 * Vale la pena mostrare il badge? Sì solo quando il progetto ha più di una
 * copia: su una macchina sola sarebbe rumore su ogni riga.
 */
export function needsMachineBadge(copies: readonly SessionCopy[]): boolean {
	return copies.length > 1;
}

/**
 * Copie da interrogare. Le macchine spente si **escludono**: la loro parte di
 * storico comparirebbe come «non raggiungibile» riga per riga, mentre l'utente
 * non può aprire nulla; meglio non elencarla e dirlo una volta, se serve.
 */
export function reachableCopies(copies: readonly SessionCopy[]): SessionCopy[] {
	return copies.filter((copy) => copy.online);
}

/**
 * Specchio dell'elenco delle sessioni di un'altra macchina (PF-L6,
 * PERF-009). Oggi ogni apertura dello storico chiedeva `sessions_list` a ogni
 * copia: una lettura completa dell'indice sull'altra macchina, che su Windows
 * costa decine di millisecondi di `git`/disco per essere poi quasi sempre
 * uguale. Qui resta l'ultimo elenco letto, per macchina e progetto.
 *
 * Lo specchio si invalida quando lo snapshot dell'altra macchina dice che le
 * sue sessioni aperte sono cambiate (una chat nuova, una chiusa) e comunque
 * dopo `SESSION_COPY_FRESH_MS`: la lettura completa resta il ripiego, quindi
 * un evento perso non lascia lo storico sbagliato per sempre.
 */
export const SESSION_COPY_FRESH_MS = 5 * 60_000;

interface CachedCopy {
	entries: unknown[];
	at: number;
}

const cache = new Map<string, CachedCopy>();

function cacheKey(machineId: string, projectPath: string): string {
	return `${machineId}\u0000${projectPath.toLowerCase()}`;
}

/**
 * Elenco gia' letto, se ancora valido: `null` significa «rileggi». La
 * scadenza e' un parametro per i test (orologio finto) e per chi vuole un
 * elenco sempre fresco dopo un gesto esplicito.
 */
export function cachedSessionCopies<Entry>(
	machineId: string,
	projectPath: string,
	now = Date.now(),
	freshMs = SESSION_COPY_FRESH_MS
): Entry[] | null {
	const hit = cache.get(cacheKey(machineId, projectPath));
	if (!hit) return null;
	if (now - hit.at > freshMs) return null;
	return hit.entries as Entry[];
}

/** Ricorda un elenco appena letto. */
export function rememberSessionCopies<Entry>(
	machineId: string,
	projectPath: string,
	entries: readonly Entry[],
	now = Date.now()
): void {
	cache.set(cacheKey(machineId, projectPath), { entries: [...entries], at: now });
}

/** Dimentica una macchina (o tutto): la prossima apertura rilegge. */
export function forgetSessionCopies(machineId?: string): void {
	if (machineId === undefined) {
		cache.clear();
		return;
	}
	const prefix = `${machineId}\u0000`;
	for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
}

/** Quante voci ha lo specchio, per i test e per chi misura. */
export function sessionCopyCacheSize(): number {
	return cache.size;
}

/**
 * Firma delle sessioni aperte di una macchina nello snapshot dell'host: se
 * cambia, l'elenco dello storico puo' essere cambiato (chat nuova, chiusa o
 * ripresa). Non serve sapere quale progetto: si invalida la macchina intera,
 * che costa al massimo una lettura per macchina al prossimo giro.
 */
export function hostSessionsSignature(
	sessions: readonly { sessionId?: string | null }[] | undefined
): string {
	if (!sessions || sessions.length === 0) return '';
	return sessions
		.map((session) => session.sessionId ?? '')
		.sort()
		.join('|');
}

/**
 * Revisione dell'indice di una macchina (item 6 del riesame): non solo le
 * sessioni aperte — che il registro dell'host non elenca finche' non vengono
 * aperte — ma anche coda e corsie, cioe' cio' che fa nascere una sessione
 * nuova o la rinomina. Una chat creata e chiusa altrove deve comunque
 * invalidare lo specchio alla prossima apertura dello storico.
 */
export function hostHistorySignature(snapshot: {
	sessions?: readonly { sessionId?: string | null }[];
	tasks?: readonly unknown[];
	lanes?: readonly unknown[];
} | undefined): string {
	if (!snapshot) return '';
	const sessions = hostSessionsSignature(snapshot.sessions);
	const tasks = (snapshot.tasks ?? []).map((task) => fieldOf(task, ['id', 'taskId'])).sort().join(',');
	const lanes = (snapshot.lanes ?? []).map((lane) => fieldOf(lane, ['laneId', 'id', 'key'])).sort().join(',');
	return `${sessions}#${tasks}#${lanes}`;
}

/** Primo campo testuale non vuoto di un oggetto sconosciuto (snapshot tipizzati a monte). */
function fieldOf(value: unknown, keys: readonly string[]): string {
	if (!value || typeof value !== 'object') return '';
	const record = value as Record<string, unknown>;
	for (const key of keys) {
		const found = record[key];
		if (typeof found === 'string' && found) return found;
	}
	return '';
}

const signatures = new Map<string, string>();

/**
 * Applica la firma delle sessioni di una macchina e dice se lo specchio e'
 * stato invalidato: chi chiama decide se rileggere subito (pannello aperto) o
 * alla prossima apertura.
 */
export function applyHostSessionsSignature(machineId: string, signature: string): boolean {
	if (signatures.get(machineId) === signature) return false;
	signatures.set(machineId, signature);
	forgetSessionCopies(machineId);
	return true;
}
