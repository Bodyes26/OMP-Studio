/**
 * Esecuzione unica per progetto e ramo fra copie (S69, R-MI-94).
 *
 * Il riferimento e' progetto + ramo, non la macchina: tutte le postazioni
 * autorizzate seguono la stessa esecuzione, e rami diversi possono lavorare
 * in parallelo. Qui vivono solo le regole pure; lo stato condiviso e la
 * serializzazione stanno nel backend (`src-tauri/src/link/guard.rs`) e nello
 * store (`executionGuardStore.svelte.ts`).
 *
 * Stati decisivi:
 * - `allow`: nessun lavoro attivo sul ramo (chi chiama deposita il reclamo);
 * - `reuse`: esiste gia' un'esecuzione; se e' la stessa destinazione si
 *   continua quella (stessa chat), altrimenti non se ne avvia una seconda;
 * - `offline`: l'esecuzione nota vive su una macchina non raggiungibile: il
 *   ramo non e' libero, serve un avviso e una conferma esplicita (`force`);
 * - `conflict`: dopo una forzatura sono attivi due lavori sullo stesso ramo:
 *   nessun avvio nuovo finche' l'utente non sceglie quale proseguire.
 * Nessun arresto o unione automatici.
 */

import { normalizeProjectPath } from '#lib/utils/paths.ts';
import { identityKey, identityOf, type KnownCopyIdentity } from './projectIdentity.ts';

export type ExecutionSource = 'session' | 'task';

export interface ExecutionClaim {
	id: string;
	/** Chiave `projectKey#branch`: quello che il backend indicizza. */
	key: string;
	projectKey: string;
	branch: string;
	/** Id assoluto della macchina che esegue il lavoro. */
	machineId: string;
	/**
	 * Macchina della finestra che pubblica il reclamo (la esecuzione remota
	 * e' conosciuta solo da chi ne tiene la sessione). Assente = proprietaria.
	 */
	publisher?: string | null;
	/** Scadenza della prenotazione (ms epoch): dopo non vale piu' come lavoro vivo. */
	leaseUntil?: number | null;
	machineName?: string | null;
	laneId?: string | null;
	sessionId?: string | null;
	taskId?: string | null;
	title?: string | null;
	startedAt: number;
	/** Avviato dopo un avviso esplicito su una macchina scollegata. */
	forced?: boolean;
	source?: ExecutionSource;
}

export interface ExecutionChoice {
	key: string;
	executionId: string;
	chosenAt: number;
	machineId?: string | null;
}

export interface GuardSnapshot {
	revision: number;
	claims: ExecutionClaim[];
	choices: ExecutionChoice[];
}

export const EMPTY_GUARD_SNAPSHOT: GuardSnapshot = { revision: 0, claims: [], choices: [] };

/** Un progetto ridotto a cio' che serve per la chiave condivisa. */
export interface GuardProjectRef {
	canonicalPath?: string | null;
	identity?: KnownCopyIdentity | null;
}

/**
 * Chiave del progetto, uguale su macchine diverse per lo stesso repository:
 * prima l'origine GitHub normalizzata, poi il primo commit (se confermato),
 * altrimenti il percorso locale. Senza un'ancora condivisa due copie restano
 * progetti distinti, come nella barra (R-MI-12).
 */
export function executionProjectKey(project: GuardProjectRef): string {
	const identity = identityOf({
		repoSlug: project.identity?.repoSlug ?? null,
		rootCommit: project.identity?.rootCommit ?? null,
		rootConfirmed: true
	});
	const key = identityKey(identity);
	if (key) return key;
	const path = normalizeProjectPath(project.canonicalPath ?? '').toLowerCase();
	return `path:${path || 'unknown'}`;
}

/** Nome del ramo normalizzato; una corsia principale senza ramo noto vale `main`. */
export function executionBranch(branch: string | null | undefined): string {
	const trimmed = (branch ?? '').trim();
	return trimmed || 'main';
}

/** Chiave della protezione: progetto + ramo. */
export function executionKey(projectKey: string, branch: string | null | undefined): string {
	return `${projectKey}#${executionBranch(branch)}`;
}

/** Chiave di un reclamo pronta per il backend. */
export function makeClaim(input: Omit<ExecutionClaim, 'key' | 'projectKey' | 'branch'> & {
	projectKey: string;
	branch?: string | null;
}): ExecutionClaim {
	const branch = executionBranch(input.branch);
	return {
		...input,
		branch,
		key: `${input.projectKey}#${branch}`
	};
}

/** Ordine stabile: chi ha iniziato prima vince; a parita' vince l'id minore. */
export function compareClaims(a: ExecutionClaim, b: ExecutionClaim): number {
	return a.startedAt - b.startedAt || a.id.localeCompare(b.id);
}

export function mergeClaims(...lists: readonly (readonly ExecutionClaim[])[]): ExecutionClaim[] {
	const byId = new Map<string, ExecutionClaim>();
	for (const list of lists) {
		for (const claim of list) {
			if (!claim?.id || !claim.key) continue;
			const known = byId.get(claim.id);
			// Lo stesso reclamo puo' arrivare dal backend e dallo snapshot: si
			// tiene il piu' informativo (istante di partenza vero, titolo)
			// senza duplicarlo.
			if (
				!known ||
				(claim.startedAt > 0 && known.startedAt <= 0) ||
				(claim.startedAt > known.startedAt && claim.startedAt <= known.startedAt + 1_000) ||
				(claimTitle(claim) !== null && claimTitle(known) === null)
			) {
				byId.set(claim.id, claim);
			}
		}
	}
	return [...byId.values()].sort((a, b) => a.key.localeCompare(b.key) || compareClaims(a, b));
}

export function claimsForKey(claims: readonly ExecutionClaim[], key: string): ExecutionClaim[] {
	return mergeClaims(claims.filter((claim) => claim.key === key));
}

/** La scelta piu' recente; a pari istante l'id maggiore, come in Rust. */
export function mergeChoices(
	current: Readonly<Record<string, ExecutionChoice>> | readonly ExecutionChoice[],
	incoming: readonly ExecutionChoice[]
): Record<string, ExecutionChoice> {
	const result: Record<string, ExecutionChoice> = Array.isArray(current)
		? Object.fromEntries(current.map((choice) => [choice.key, choice]))
		: { ...(current as Record<string, ExecutionChoice>) };
	for (const choice of incoming) {
		if (!choice?.key || !choice.executionId) continue;
		const known = result[choice.key];
		if (
			!known ||
			choice.chosenAt > known.chosenAt ||
			(choice.chosenAt === known.chosenAt && choice.executionId > known.executionId)
		) {
			result[choice.key] = choice;
		}
	}
	return result;
}

/** Scelta valida per il ramo: se il lavoro scelto non e' piu' attivo non vale. */
export function validChoiceForKey(
	choices: Readonly<Record<string, ExecutionChoice>> | readonly ExecutionChoice[] | undefined,
	key: string,
	claims: readonly ExecutionClaim[]
): ExecutionChoice | null {
	if (!choices) return null;
	const map = Array.isArray(choices)
		? Object.fromEntries(choices.map((choice) => [choice.key, choice]))
		: (choices as Record<string, ExecutionChoice>);
	const choice = map[key];
	// Gli id di corsia si riusano: la scelta non vale per il conflitto successivo.
	if (!choice || claims.some((claim) => claim.key === key && claim.startedAt > choice.chosenAt)) return null;
	return claims.some((claim) => claim.key === key && claim.id === choice.executionId) ? choice : null;
}

export interface GuardTarget {
	machineId: string;
	laneId?: string | null;
	sessionId?: string | null;
}

/**
 * Il reclamo e' proprio la destinazione da cui si sta partendo (la stessa
 * sessione/corsia): continuare a scrivere li' e' riuso, non un secondo avvio.
 */
export function claimMatchesTarget(claim: ExecutionClaim, target: GuardTarget | null | undefined): boolean {
	if (!target) return false;
	if (claim.machineId !== target.machineId) return false;
	if (target.sessionId && claim.sessionId) return claim.sessionId === target.sessionId;
	if (target.laneId && claim.laneId) return claim.laneId === target.laneId;
	return false;
}

export type GuardMode = 'session' | 'task' | 'queue';

export type GuardDecision =
	| { kind: 'allow'; forced?: true; holder?: ExecutionClaim; alternatives?: ExecutionClaim[] }
	| {
			kind: 'reuse';
			execution: ExecutionClaim;
			/** La sessione chiamante e' gia' l'esecuzione: puo' continuare. */
			sameTarget: boolean;
			alternatives?: ExecutionClaim[];
	  }
	| { kind: 'offline'; execution: ExecutionClaim; executions: ExecutionClaim[]; machines: string[] }
	| { kind: 'conflict'; executions: ExecutionClaim[]; blocked: true }
	| { kind: 'busy'; execution: ExecutionClaim; alternatives?: ExecutionClaim[] };

export interface GuardDecisionInput {
	key: string;
	selfMachineId: string;
	claims: readonly ExecutionClaim[];
	/** Macchine raggiungibili adesso; assente = spenta/non confermata. */
	online: Readonly<Record<string, boolean>>;
	choices?: Readonly<Record<string, ExecutionChoice>> | readonly ExecutionChoice[];
	target?: GuardTarget | null;
	mode: GuardMode;
	/** L'utente ha visto l'avviso e ha confermato l'avvio nonostante il rischio. */
	force?: boolean;
}

function isMachineOnline(machineId: string, selfMachineId: string, online: Readonly<Record<string, boolean>>): boolean {
	if (machineId === selfMachineId) return true;
	return online[machineId] === true;
}

/**
 * Decide se un nuovo avvio (o la continuazione di una chat) puo' partire.
 * Pura: lo stesso stato da' sempre la stessa risposta su tutte le copie.
 */
export function decideExecutionGuard(input: GuardDecisionInput): GuardDecision {
	const executions = claimsForKey(input.claims, input.key);
	if (executions.length === 0) return { kind: 'allow' };
	const onlineExecutions = executions.filter((claim) =>
		isMachineOnline(claim.machineId, input.selfMachineId, input.online)
	);

	// Due lavori attivi e raggiungibili sullo stesso ramo: qualunque sia la
	// causa (forzatura, corsa fra copie), nessun avvio nuovo finche' non si
	// sceglie. Un lavoro su una macchina irraggiungibile non apre il conflitto
	// finche' quella macchina non torna: intanto vale l'esito online.
	if (onlineExecutions.length > 1) {
		const choice = validChoiceForKey(input.choices, input.key, executions);
		if (!choice) return { kind: 'conflict', executions, blocked: true };
		const chosen = executions.find((claim) => claim.id === choice.executionId)!;
		const alternatives = executions.filter((claim) => claim.id !== chosen.id);
		return singleDecision(chosen, alternatives, input);
	}
	if (onlineExecutions.length === 1) {
		const principal = onlineExecutions[0];
		return singleDecision(principal, executions.filter((claim) => claim.id !== principal.id), input);
	}

	// Nessun lavoro raggiungibile ma almeno uno noto: il ramo non e' libero.
	return singleDecision(executions[0], executions.slice(1), input);
}

function singleDecision(
	execution: ExecutionClaim,
	alternatives: ExecutionClaim[],
	input: GuardDecisionInput
): GuardDecision {
	// Continuare a scrivere nella sessione gia' al lavoro e' riuso, non un
	// secondo avvio. Un task o la coda non «continuano» un lavoro attivo:
	// aspettano che il ramo sia libero.
	if (input.mode === 'session' && claimMatchesTarget(execution, input.target)) {
		return { kind: 'reuse', execution, sameTarget: true, ...(alternatives.length ? { alternatives } : {}) };
	}
	if (!isMachineOnline(execution.machineId, input.selfMachineId, input.online)) {
		if (input.force === true) {
			return {
				kind: 'allow',
				forced: true,
				holder: execution,
				...(alternatives.length ? { alternatives } : {})
			};
		}
		return {
			kind: 'offline',
			execution,
			executions: [execution, ...alternatives],
			machines: [...new Set([execution, ...alternatives].filter((claim) =>
				!isMachineOnline(claim.machineId, input.selfMachineId, input.online)
			).map((claim) => claim.machineId))]
		};
	}
	if (input.mode === 'session') {
		return {
			kind: 'reuse',
			execution,
			sameTarget: false,
			...(alternatives.length ? { alternatives } : {})
		};
	}
	return {
		kind: 'busy',
		execution,
		...(alternatives.length ? { alternatives } : {})
	};
}

/**
 * Esito di una corsa fra reclami simultanei: il vincitore e' unico e uguale
 * su tutte le copie, cosi' chi perde ritira il proprio reclamo prima di
 * avviare l'agente.
 */
export function raceWinner(
	claims: readonly ExecutionClaim[],
	key: string,
	selfClaimId: string
): { won: boolean; winner: ExecutionClaim | null; others: ExecutionClaim[] } {
	const executions = claimsForKey(claims, key);
	if (executions.length === 0) return { won: false, winner: null, others: [] };
	const sorted = [...executions].sort(compareClaims);
	const winner = sorted[0];
	return {
		won: winner.id === selfClaimId,
		winner,
		others: sorted.filter((claim) => claim.id !== selfClaimId)
	};
}

/** Un conflitto aperto sul ramo: due o piu' lavori attivi senza scelta valida. */
export interface GuardConflict {
	key: string;
	executions: ExecutionClaim[];
}

export function openConflicts(
	claims: readonly ExecutionClaim[],
	choices: Readonly<Record<string, ExecutionChoice>> | readonly ExecutionChoice[] | undefined,
	online?: Readonly<Record<string, boolean>>
): GuardConflict[] {
	const byKey = new Map<string, ExecutionClaim[]>();
	for (const claim of mergeClaims(claims)) {
		// Con la mappa delle macchine in linea disponibile, un conflitto vero
		// esiste quando i lavori attivi sono raggiungibili. Un lavoro noto su
		// una macchina spenta si mostra come avviso offline, non come scelta.
		if (online && online[claim.machineId] !== true) continue;
		const list = byKey.get(claim.key) ?? [];
		list.push(claim);
		byKey.set(claim.key, list);
	}
	const conflicts: GuardConflict[] = [];
	for (const [key, executions] of byKey) {
		if (executions.length < 2) continue;
		if (validChoiceForKey(choices, key, executions)) continue;
		conflicts.push({ key, executions });
	}
	return conflicts.sort((a, b) => a.key.localeCompare(b.key));
}

/** Etichetta breve per distinguere due lavori nella scelta di conflitto. */
export function executionLabel(claim: ExecutionClaim): string {
	return claim.title?.trim() || claim.taskId || claim.laneId || claim.sessionId || claim.id;
}

export function claimTitle(claim: ExecutionClaim): string | null {
	const title = claim.title?.trim();
	return title ? title : null;
}

/** Nome mostrato della macchina, con ripiego sull'id. */
export function claimMachineName(claim: ExecutionClaim, machineName?: string | null): string {
	return machineName?.trim() || claim.machineName?.trim() || claim.machineId;
}
