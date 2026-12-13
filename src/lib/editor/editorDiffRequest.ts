/**
 * Richiesta di apertura del diff nell'editor (pannello Git, albero file).
 *
 * `working` confronta HEAD con il disco, `commit` confronta un commit col suo
 * genitore, `base` confronta il merge-base di un ramo con il lavoro della
 * cartella (o con la cima del ramo per i file solo committati). Vive fuori dal
 * componente perche' anche `+page.svelte` la usa: un solo tipo, tre modi.
 */
export interface EditorDiffRequest {
	filePath: string;
	mode: 'working' | 'commit' | 'base';
	/** Commit da confrontare col genitore (mode `commit`). */
	hash?: string;
	/** Merge-base del ramo (mode `base`): lato sinistro del confronto. */
	baseRev?: string | null;
	/** Cima del ramo per i file solo committati: il disco potrebbe essere su un altro ramo. */
	tipRev?: string | null;
	/** Percorso prima della rinomina: il lato sinistro (merge-base) e' il blob di questo. */
	oldPath?: string | null;
	/** Il file non esiste nella cartella: il lato destro e' vuoto. */
	deleted?: boolean;
	id: number;
}
