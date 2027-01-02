/**
 * Regole dell'aggiornamento guidato del server di collegamento (R-MI-104).
 * Il server non si aggiorna da solo (DECISIONS, Gate R44 punto 14): Studio
 * riconosce che e' indietro e prepara il comando per chi lo ospita.
 */

import { compareStudioVersions, parseStudioVersion } from '#lib/backend/peerUpdateRules.ts';

export const SERVER_UPDATE_COMMAND = 'docker compose pull && docker compose up -d';

/** L'ultima stabile al momento della build: le Nightly contano sopra di lei (AGG-011). */
export function stableBehind(studio: string | null | undefined): string | null {
	const { base, nightly } = parseStudioVersion(studio);
	if (!base) return null;
	const [major, minor, patch] = base;
	if (nightly === null) return base.join('.');
	if (patch > 0) return `${major}.${minor}.${patch - 1}`;
	return minor > 0 ? `${major}.${minor - 1}.0` : null;
}

export interface ServerUpdate {
	from: string;
	/** Stabile da raggiungere; `null` per l'immagine `nightly`, il cui numero non si conosce da qui. */
	to: string | null;
}

/**
 * Un server stabile segue `latest`: si confronta con l'ultima stabile e mai con
 * la Nightly di Studio, altrimenti l'avviso resterebbe anche dopo il `pull`.
 * Le immagini `nightly` della CI portano la data al posto del progressivo: a
 * parita' di base risultano piu' nuove di Studio e non si avvisa.
 */
export function serverUpdate(relay: string | null | undefined, studio: string | null | undefined): ServerUpdate | null {
	const { base, nightly } = parseStudioVersion(relay);
	if (!relay || !base) return null;
	const target = nightly === null ? stableBehind(studio) : studio;
	if (!target || compareStudioVersions(relay, target) >= 0) return null;
	return { from: relay, to: nightly === null ? target : null };
}
