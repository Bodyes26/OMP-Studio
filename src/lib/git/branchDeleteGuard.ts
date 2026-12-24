/**
 * Decisione di eliminazione di un ramo dalla barra dopo la rilettura dello
 * stato fresco (RAM-015).
 *
 * Il `force` passa solo quando il ramo e' integrato adesso nella base oppure
 * quando l'utente ha gia' visto l'avviso di commit mai integrati per la cima
 * corrente: un commit arrivato dopo l'apertura del dialogo non viene perso in
 * silenzio.
 */
export interface BranchDeleteFreshState {
	tip: string;
	merged: boolean;
}

export interface BranchDeleteConsent {
	/** Cima per cui l'avviso e' gia' stato mostrato; `null` se il dialogo non lo mostrava. */
	warnedTip: string | null;
}

export type BranchDeleteCheck =
	| { action: 'proceed'; force: boolean }
	| { action: 'warn'; tip: string };

export function checkBranchDeleteConsent(
	fresh: BranchDeleteFreshState,
	consent: BranchDeleteConsent
): BranchDeleteCheck {
	if (fresh.merged) return { action: 'proceed', force: true };
	if (consent.warnedTip === fresh.tip) return { action: 'proceed', force: true };
	return { action: 'warn', tip: fresh.tip };
}
