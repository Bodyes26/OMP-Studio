/**
 * Voci provvisorie dell'albero (TM-9, R-MI-88).
 *
 * Dopo un gesto la riga cambia subito; `tree_read` riconcilia il resto. Se la
 * chiamata fallisce la voce provvisoria si toglie e l'errore torna visibile.
 * Funzioni pure: la prova non monta la finestra.
 */

export interface TreeEntry {
	name: string;
	path: string;
	is_dir: boolean;
}

function joinRel(parentRel: string, name: string): string {
	if (!parentRel) return name;
	const slash = parentRel.endsWith('/') ? '' : '/';
	return `${parentRel}${slash}${name}`;
}

export function provisionalEntry(parentRel: string, name: string, isDir: boolean): TreeEntry {
	return { name, path: joinRel(parentRel, name), is_dir: isDir };
}

/** Aggiunge la voce: se il percorso esiste gia' la sostituisce (niente doppioni). */
export function withProvisionalEntry(entries: readonly TreeEntry[], entry: TreeEntry): TreeEntry[] {
	const index = entries.findIndex((candidate) => candidate.path === entry.path);
	if (index === -1) return [...entries, entry];
	return entries.map((candidate, i) => (i === index ? entry : candidate));
}

/** Riallineamento fallito: la voce provvisoria sparisce. */
export function withoutEntryPath(entries: readonly TreeEntry[], path: string): TreeEntry[] {
	return entries.filter((entry) => entry.path !== path);
}

/** Percorso della voce dopo la rinomina, calcolato dal percorso del genitore. */
export function renameTargetRel(fromRel: string, newName: string): string {
	const slash = fromRel.lastIndexOf('/');
	return slash === -1 ? newName : `${fromRel.slice(0, slash + 1)}${newName}`;
}
