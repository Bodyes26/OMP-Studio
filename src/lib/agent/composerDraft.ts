// Deposito in memoria della bozza di testo del composer della chat, per corsia.
//
// `Chat` (e con lui `Composer`) viene smontato quando si passa da GUI a
// Terminale: la bozza viveva solo nel DOM del contenteditable e spariva al
// primo cambio di superficie, senza tornare al ritorno. Qui si conserva il
// solo testo, gia' in forma wire (menzioni e comandi tornano badge quando la
// bozza viene riletta da `parsePlainTextToSegments`).
//
// Gli allegati restano fuori di proposito: contengono data URL o blob legati
// al componente e terrebbero in memoria immagini intere finche' la finestra
// resta aperta.
//
// Il deposito e' limitato alle ultime corsie usate (LRU) cosi' una finestra
// con molti progetti non cresce senza limite.

/** Quante bozze si conservano; oltre, sparisce la meno usata di recente. */
export const MAX_COMPOSER_DRAFTS = 32;

const drafts = new Map<string, string>();

/**
 * Ricorda la bozza di una corsia. Testo vuoto (o solo spazi, gia' ridotti
 * dalla serializzazione) vuol dire nessuna bozza: la voce si toglie.
 */
export function rememberComposerDraft(key: string, text: string): void {
	if (!key) return;
	// Riscrivere una voce la sposta in fondo: e' l'uso piu' recente.
	drafts.delete(key);
	if (!text) return;
	drafts.set(key, text);
	while (drafts.size > MAX_COMPOSER_DRAFTS) {
		const oldest = drafts.keys().next().value;
		if (oldest === undefined) break;
		drafts.delete(oldest);
	}
}

/** La bozza conservata per la corsia, o null se non ce n'e' una. */
export function composerDraft(key: string): string | null {
	return drafts.get(key) ?? null;
}

/** La bozza e' stata inviata o scartata: non deve tornare alla riapertura. */
export function forgetComposerDraft(key: string): void {
	drafts.delete(key);
}
