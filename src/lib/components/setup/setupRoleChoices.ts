/**
 * Scelte dei ruoli del setup, pure (SET-012).
 *
 * `setupRoles.ts` parla con il negozio dei modelli, che tira dentro icone e
 * Tauri: quello che si decide resta qui, cosi' i test lo eseguono in Node.
 */
import type { RoleId, RolePicks, RoleProposalResponse } from './setupRoles.ts';

/** Le card che il setup scrive, nello stesso ordine di `CARD_ROLES`. */
export const ROLE_ORDER: RoleId[] = ['default', 'plan', 'smol', 'vision', 'task'];

export interface RoleWrite {
	role: RoleId;
	/** Selettore scelto: pick dell'utente, valore attuale o proposta. */
	selector: string;
	/** Vero quando il valore viene dalla proposta e non da una scelta. */
	fromProposal: boolean;
	/** Thinking della proposta, solo per `plan` e senza scelta dell'utente. */
	thinking: string | null;
}

export interface RoleChoicePlan {
	/** Ruoli da scrivere in `modelRoles`. */
	writes: RoleWrite[];
	/** Selezione finale per ruolo, anche per quelli gia' configurati. */
	selection: Partial<Record<RoleId, string>>;
}

/**
 * Cosa scrivere in `modelRoles` alla conferma del passo Ruoli.
 *
 * Regola (contratto `local://setup-impl.md`): si scrive un ruolo se l'utente
 * l'ha cambiato o se era vuoto; un ruolo gia' configurato e non toccato resta
 * com'e'. La proposta vale come scelta quando `picks` non dice niente: e' il
 * caso del profilo nuovo, dove «Continua» deve scrivere `default`.
 */
export function planRoleChoices(
	picks: RolePicks,
	proposal: RoleProposalResponse,
	configuredRoles: Partial<Record<RoleId, string>>
): RoleChoicePlan {
	const byRole = new Map(proposal.roles.map((entry) => [entry.role, entry]));
	const writes: RoleWrite[] = [];
	const selection: Partial<Record<RoleId, string>> = {};

	for (const role of ROLE_ORDER) {
		const picked = picks[role];
		const entry = byRole.get(role);
		const configured = configuredRoles[role] ?? null;
		const current = entry?.current ?? configured;
		const chosen = picked ?? current ?? entry?.selector ?? null;
		if (!chosen) continue;
		selection[role] = chosen;

		const changed = picked !== undefined && picked !== current;
		if (!changed && configured) continue;

		writes.push({
			role,
			selector: chosen,
			fromProposal: picked === undefined && chosen === entry?.selector,
			thinking: role === 'plan' && picked === undefined ? (entry?.thinking ?? null) : null
		});
	}

	return { writes, selection };
}

/** «Continua» al passo Ruoli: basta un ruolo `default` scritto o proposto. */
export function rolesReady(
	defaultModel: string | null,
	picks: RolePicks,
	proposal: RoleProposalResponse
): boolean {
	if (defaultModel) return true;
	if (Object.keys(picks).length > 0) return true;
	return proposal.roles.some((entry) => entry.role === 'default' && !!entry.selector);
}

/**
 * Esito del salvataggio dei ruoli: il passo si segna fatto solo quando
 * `saveConfig` e' riuscito; un fallimento resta visibile e non prosegue.
 */
export async function saveRolesStep(
	save: () => Promise<boolean>,
	onFailure: () => void
): Promise<boolean> {
	if (await save()) return true;
	onFailure();
	return false;
}
