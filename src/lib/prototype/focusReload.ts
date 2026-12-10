/**
 * Decisione di rilettura dell'anteprima al fuoco della finestra (PF-P6).
 *
 * Oggi `PreviewViewer` rileggeva sempre il file: su un progetto di un'altra
 * macchina significa trasferirlo a ogni passaggio di finestra, anche quando
 * nessuno l'ha toccato. La stampa (mtime + dimensione) costa una sola lettura
 * di metadati e basta a dire se il contenuto e' cambiato.
 */

export interface PreviewFileStamp {
	exists: boolean;
	/** Millisecondi dall'epoca dell'ultima modifica. */
	modified: number;
	size: number;
}

/**
 * Vero quando il file e' cambiato dall'ultima lettura (o non si sa piu'
 * com'era): in quel caso l'anteprima va riletta.
 */
export function previewFileChanged(
	loaded: PreviewFileStamp | null,
	current: PreviewFileStamp | null,
	now = Date.now()
): boolean {
	if (!current || !current.exists) return true;
	if (!loaded || !loaded.exists) return true;
	// File system con mtime a grana grossa (FAT 2 s, HFS+ 1 s): due scritture
	// della stessa dimensione nello stesso intervallo hanno la stessa stampa.
	// Se l'ultima modifica e' cosi' recente, non ci si fida e si rilegge.
	if (now - current.modified < MTIME_GRANULARITY_MS) return true;
	return loaded.modified !== current.modified || loaded.size !== current.size;
}

/** Grana peggiore dell'mtime fra i file system che Studio incontra (FAT). */
export const MTIME_GRANULARITY_MS = 2000;
