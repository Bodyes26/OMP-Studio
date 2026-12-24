import { previewFileChanged, type PreviewFileStamp } from '#lib/prototype/focusReload.ts';

/** File in cache con l'impronta dell'ultima lettura. La chiave e' relativa alla radice. */
export interface CachedFileStamp {
	key: string;
	stamp: PreviewFileStamp | null;
}

/**
 * File la cui impronta (mtime + dimensione) non coincide piu' con quella
 * letta: solo questi vanno riletti dopo una stat batch (PERF-020). Le regole
 * sono le stesse dell'anteprima (PF-P6), compresa la grana grossa dell'mtime.
 */
export function selectStaleFiles(
	files: readonly CachedFileStamp[],
	stamps: Readonly<Record<string, PreviewFileStamp>>,
	now = Date.now()
): string[] {
	const stale: string[] = [];
	for (const file of files) {
		const current = Object.hasOwn(stamps, file.key) ? stamps[file.key] : null;
		if (previewFileChanged(file.stamp, current, now)) stale.push(file.key);
	}
	return stale;
}

/**
 * File da verificare ad attivazione. Se la stat batch non e' disponibile
 * (macchina gemella con una versione precedente che non conosce
 * `file_stat_many`, R-MI-10) si torna a verificare ogni file come prima,
 * senza errori a schermo; altrimenti solo quelli con impronta cambiata.
 */
export function planFreshness(
	files: readonly CachedFileStamp[],
	stamps: Readonly<Record<string, PreviewFileStamp>> | null,
	now = Date.now()
): string[] {
	if (stamps === null) return files.map((file) => file.key);
	return selectStaleFiles(files, stamps, now);
}

/**
 * Identita' di un buffer Monaco: macchina + percorso assoluto. Due copie con
 * lo stesso percorso su macchine diverse non condividono modello ne' vista.
 */
export function editorModelKey(machine: string, absPath: string): string {
	return `${machine}\u0000${absPath}`;
}

/**
 * L'authority separa i modelli della stessa copia su macchine diverse senza
 * toccare il percorso dell'URI (il worker TS legge l'estensione dal path).
 * `null` per la macchina locale: l'URI resta `file:///...`.
 */
export function editorMachineAuthority(machine: string): string | null {
	return machine === 'local' ? null : machine;
}

/**
 * Vero solo quando l'errore dice che la macchina non conosce o non instrada
 * `file_stat_many` (R-MI-10); un errore di rete o temporaneo non deve
 * disattivare il comando per sempre.
 */
export function isStatBatchUnsupportedError(error: unknown): boolean {
	const record =
		error && typeof error === 'object'
			? (error as { name?: unknown; reason?: unknown; message?: unknown })
			: null;
	if (record?.name === 'BackendRouteError') {
		return record.reason === 'incompatible_version' || record.reason === 'local_only';
	}
	const text = [
		typeof error === 'string' ? error : '',
		error instanceof Error ? error.message : '',
		typeof record?.message === 'string' ? record.message : ''
	].join(' ');
	return /unknown remote command|unknown command|invalid command|command\s+\S+\s+not found|not allowed by acl|unsupported command|unrecognized command|no such command|comando .* sconosciuto|comando .* non (?:trovato|supportato|consentito)/i.test(
		text
	);
}

export interface EvictionCandidate {
	key: string;
	lastUsed: number;
	/** Vero solo se la voce si puo' espellere senza perdere modifiche non salvate. */
	evictable: boolean;
}

/**
 * Voce meno recente da espellere dalla cache limitata: mai un buffer sporco
 * o un salvataggio in corso, perche' i dati non salvati non si perdono.
 */
export function pickEviction(
	candidates: Iterable<EvictionCandidate>,
	keepKey?: string
): string | null {
	let victim: EvictionCandidate | null = null;
	for (const candidate of candidates) {
		if (!candidate.evictable || candidate.key === keepKey) continue;
		if (!victim || candidate.lastUsed < victim.lastUsed) victim = candidate;
	}
	return victim?.key ?? null;
}
