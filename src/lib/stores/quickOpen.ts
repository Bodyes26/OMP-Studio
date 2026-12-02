/**
 * Ricerca della palette di apertura rapida (C-9, COM-012).
 *
 * Qui sta la parte pura: riconoscere un percorso assoluto digitato e ordinare
 * i file del progetto. Il componente `QuickOpen.svelte` tiene soltanto lo
 * stato della finestra (testo, riga a fuoco, passaggio allo sfogliatore), e
 * cosi' la ricerca si prova senza DOM.
 */
import { rankFileCandidates, type RankedFileItem } from '#lib/agent/fileMention.ts';

/**
 * Vero quando il testo e' un percorso (assoluto o la home): `/`, `~/`,
 * `C:/`, `C:\` e le condivisioni UNC `\\server\share`. `C:totals` non lo e':
 * senza separatore e' un'unita' relativa di Windows, non una destinazione.
 */
export function isAbsolutePathQuery(raw: string): boolean {
	const text = raw.trim();
	if (!text) return false;
	if (text === '~' || text.startsWith('~/')) return true;
	if (text.startsWith('/') || text.startsWith('\\\\')) return true;
	return /^[A-Za-z]:[\\/]/.test(text);
}

/** Percorso da passare a `fs_browse`: barre in avanti, come li restituisce il backend. */
export function absolutePathForBrowse(raw: string): string {
	return raw.trim().replace(/\\/g, '/');
}

/**
 * File del progetto per la palette, con la stessa fuzzy della menzione `@`:
 * «totals» trova `src/ordini/totals.ts` anche in mezzo al percorso.
 * `recent` e' dall'apertura piu' recente alla piu' vecchia: senza query decide
 * la cima della lista, con una query aggiunge solo priorita'.
 */
export function rankQuickOpenFiles(
	query: string,
	files: readonly string[],
	recent: readonly string[] = [],
	limit = 8
): RankedFileItem[] {
	return rankFileCandidates(query, files, { openFiles: recent }, limit);
}
