// Modificatori delle scorciatoie del composer (docs/SHORTCUTS.md).
//
// Su Windows e Linux le scorciatoie a lettera usano Alt; Ctrl+Alt resta
// escluso perche' su Windows e' AltGr, che scrive @ € [ ] nei layout europei.
// Su macOS Opzione+lettera scrive caratteri (€ ç ñ ø ...): rubarla
// impediva di scriverli, quindi li' le stesse scorciatoie passano a
// Ctrl+Opzione, che non produce caratteri.

export interface ModifierState {
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
}

export type ComposerChord = 'letter' | 'command' | null;

/**
 * `letter`: la combinazione delle scorciatoie a lettera (Alt, o Ctrl+Opzione
 * su Mac). `command`: Ctrl/Cmd da solo (Ctrl+P, Ctrl+C).
 */
export function composerChord(e: ModifierState, isMac: boolean): ComposerChord {
	if (e.shiftKey) return null;
	if (isMac) {
		if (e.ctrlKey && e.altKey && !e.metaKey) return 'letter';
	} else if (e.altKey && !e.ctrlKey && !e.metaKey) {
		return 'letter';
	}
	if ((e.ctrlKey || e.metaKey) && !e.altKey) return 'command';
	return null;
}

/** Etichetta del modificatore delle scorciatoie a lettera, nel formato `A+B` della guida. */
export function letterChordLabel(isMac: boolean): string {
	return isMac ? '⌃+⌥' : 'Alt';
}

/**
 * Ctrl+Tab / Ctrl+Shift+Tab (Cmd+Tab non arriva qui: lo prende il sistema):
 * il cambio progetto e' del guscio. Va riconosciuto prima della palette dei
 * suggerimenti, che altrimenti intercetta Tab e sceglie una voce mentre il
 * guscio cambia progetto.
 */
export function isShellProjectTab(e: ModifierState & { key: string }): boolean {
	return e.key === 'Tab' && (e.ctrlKey || e.metaKey);
}

/**
 * Vero per un campo di testo dentro il composer (ricerca modello, percorso
 * dello sfogliatore allegati, editor del loop): li' i tasti appartengono al
 * campo e le scorciatoie della GUI non devono rubarli. L'editor
 * contenteditable del composer non e' un campo da proteggere: e' la superficie
 * dove Invio, Alt+lettera e Ctrl+lettera valgono.
 */
export function isComposerTextField(el: unknown): boolean {
	if (!el || typeof el !== 'object') return false;
	const node = el as { tagName?: unknown; isContentEditable?: unknown; closest?: unknown };
	const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
	if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
	if (node.isContentEditable === true) return false;
	return typeof node.closest === 'function'
		? Boolean((node.closest as (selector: string) => unknown)('input, textarea'))
		: false;
}

// Lettere che con Ctrl+Alt (Ctrl+Opzione su Mac) aprono pannelli del guscio
// (src/routes/+page.svelte). Su Mac la stessa combinazione e' anche quella
// delle scorciatoie del composer: le due si separano per fuoco.
const SHELL_CHORD_LETTERS = new Set(['a', 'b', 'c', 'd', 'l', 'm', 'n', 'p', 'r', 's', 't', 'u']);

/**
 * Vero se una scorciatoia a lettera del composer va lasciata al guscio: su Mac,
 * col fuoco fuori dal composer, Ctrl+Opzione+N e' «nuovo progetto», non «nuova chat».
 * Su Windows e Linux le due famiglie non si sovrappongono (Alt contro Ctrl+Alt).
 */
export function yieldsToShellShortcut(key: string, isMac: boolean, insideComposer: boolean): boolean {
	return isMac && !insideComposer && SHELL_CHORD_LETTERS.has(key);
}

/**
 * Alt+Maiusc+P (Ctrl+Opzione+Maiusc+P su Mac): accende e spegne la modalita'
 * Piano, come `app.plan.toggle` di omp nel Terminale. `code` e non `key`: con
 * Maiusc e Alt alcuni layout producono un carattere diverso da `P`.
 */
export function isPlanToggleChord(e: ModifierState & { code: string }, isMac: boolean): boolean {
	if (!e.shiftKey || e.code !== 'KeyP') return false;
	if (isMac) return e.ctrlKey && e.altKey && !e.metaKey;
	return e.altKey && !e.ctrlKey && !e.metaKey;
}
