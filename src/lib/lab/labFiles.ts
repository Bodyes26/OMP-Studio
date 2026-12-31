/**
 * Copia locale dei file del prototipo e firma del bundle (PF-L5, PF-Q6).
 *
 * Modulo puro senza import pesanti: lo usano il runtime del Laboratorio e i
 * test, che non devono caricare il builder del documento ne' esbuild.
 */

import type { LabFile } from './types';

/**
 * PERF-022: un iframe nascosto non si ricarica per lavoro che nessuno aspetta.
 * Il primo documento e un cambio di radice si caricano sempre; `wanted` e' vero
 * se l'anteprima e' a video o l'agente ha bisogno dei suoi errori.
 */
export function shouldLoadLabFrame(current: { url: string } | null, url: string, wanted: boolean): boolean {
	return wanted || current?.url !== url;
}

/**
 * Copia dei file aggiornata con i soli percorsi cambiati (PF-L5).
 *
 * `changed` arriva da `lab://changed`, `delta` e' cio' che il backend ha
 * trovato su disco: un percorso sparito dal delta viene tolto, gli altri file
 * restano com'erano.
 */
export function mergeLabFiles(
	current: ReadonlyMap<string, LabFile>,
	changed: readonly string[],
	delta: readonly LabFile[]
): Map<string, LabFile> {
	const changedSet = new Set(changed.map((path) => path.replace(/\\/g, '/').replace(/\/+$/, '')));
	const found = new Map(delta.map((file) => [file.path, file]));
	const next = new Map(current);
	for (const path of changedSet) {
		// Un percorso puo' essere una cartella (rinominata, cancellata,
		// creata): i file sotto di lei che il backend non ha piu' trovato
		// escono dalla copia, quelli trovati entrano sotto.
		const prefix = `${path}/`;
		for (const key of [...next.keys()]) {
			if ((key === path || key.startsWith(prefix)) && !found.has(key)) next.delete(key);
		}
	}
	for (const [path, file] of found) next.set(path, file);
	return next;
}

/** Ordine stabile dei file: la firma e il build non dipendono dall'ordine di arrivo. */
export function sortedLabFiles(files: Iterable<LabFile>): LabFile[] {
	return [...files].sort((left, right) => left.path.localeCompare(right.path));
}

/** Nome del bundle con la firma del contenuto (`app.1a2b3c4d.js`, PF-Q6). */
export function hashedBundleName(code: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < code.length; i += 1) {
		hash ^= code.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return `app.${(hash >>> 0).toString(16).padStart(8, '0')}.js`;
}

/**
 * Indirizzo dell'iframe per una pubblicazione (PF-P5). Il server ignora la
 * query: cambia solo l'indirizzo, cosi' l'iframe naviga al documento nuovo
 * senza essere ricreato e senza `location.reload()` su un'altra origine.
 */
export function labFrameSrc(url: string, publishSeq: number): string {
	const base = url.split('#')[0];
	return `${base}${base.includes('?') ? '&' : '?'}v=${publishSeq}`;
}
