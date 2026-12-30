// Decisione pura del ramo richiesto da un task (CMP-020/022).
//
// Niente rune ne' Tauri: il piano si verifica con il solo type-stripping di
// Node. Le regole dei rami esistenti restano in `agentLaneRoutes.ts` (RAM-018);
// qui si aggiunge il caso del ramo mancante, che per un task nasce dalla base
// risolta (RAM-007) invece di essere rifiutato come per l'agente.

import {
	isValidBranchName,
	planBranchStart,
	resolveBranchRef,
	type BranchEntry,
	type BranchLaneCandidate
} from './agentLaneRoutes';
import type { LaneId } from '../types/lanes.ts';

export interface TaskBranchStartInput {
	branch: string;
	/** Corsie del progetto: una gia' aperta sul ramo viene riusata, mai duplicata. */
	lanes: readonly BranchLaneCandidate[];
	branches: readonly BranchEntry[];
	/** Ramo in checkout nella copia principale. */
	primaryBranch: string;
	/** Ramo di default del repository, se noto (RAM-007). */
	defaultBranch?: string | null;
	mainIdle: boolean;
}

export type TaskBranchStartPlan =
	| { kind: 'error'; code: 'invalid'; branch: string }
	| { kind: 'error'; code: 'primary_busy'; branch: string }
	| { kind: 'reuse'; laneId: string; branch: string; reopen?: boolean }
	| { kind: 'main'; laneId: LaneId; branch: string }
	| { kind: 'open'; branch: string; branchKind: 'local' | 'remote' }
	| { kind: 'create'; branch: string; base: string | null };

/**
 * Base di un ramo nuovo (RAM-007): default del repository se c'e', poi i nomi
 * convenzionali presenti in locale, infine la copia principale. `null` lascia
 * decidere Git (HEAD), che e' l'unico ripiego quando non ci sono rami locali.
 */
export function newBranchBase(
	input: Pick<TaskBranchStartInput, 'branches' | 'primaryBranch' | 'defaultBranch'>
): string | null {
	const locals = new Set(
		input.branches.filter((entry) => entry.kind === 'local').map((entry) => entry.name)
	);
	const preferred = input.defaultBranch?.trim();
	if (preferred && locals.has(preferred)) return preferred;
	for (const conventional of ['main', 'master', 'trunk', 'develop']) {
		if (locals.has(conventional)) return conventional;
	}
	const primary = input.primaryBranch.trim();
	if (primary && locals.has(primary)) return primary;
	return null;
}

/**
 * Decisione pura: ramo esistente -> riuso/Principale/apertura come
 * `planBranchStart`; ramo mancante ma con nome valido -> creazione sulla base
 * risolta; nome non valido o Principale occupata -> errore. Non esegue Git.
 */
export function planTaskBranchStart(input: TaskBranchStartInput): TaskBranchStartPlan {
	const wanted = input.branch.trim();
	if (!isValidBranchName(wanted)) return { kind: 'error', code: 'invalid', branch: wanted };
	const found = resolveBranchRef(input.branches, wanted);
	if (found.kind === 'invalid') return { kind: 'error', code: 'invalid', branch: wanted };
	if (found.kind === 'missing') {
		return { kind: 'create', branch: wanted, base: newBranchBase(input) };
	}
	const plan = planBranchStart({
		ramo: wanted,
		lanes: input.lanes,
		branches: input.branches,
		primaryBranch: input.primaryBranch,
		mainIdle: input.mainIdle
	});
	if (plan.kind === 'error') {
		// Con un ramo valido ed esistente l'unico errore di `planBranchStart` e'
		// la copia principale occupata: il task non interrompe chi ci lavora.
		return { kind: 'error', code: 'primary_busy', branch: input.primaryBranch };
	}
	if (plan.kind === 'main') {
		return { kind: 'main', laneId: plan.laneId, branch: plan.branch };
	}
	if (plan.kind === 'reuse') {
		return {
			kind: 'reuse',
			laneId: plan.laneId,
			branch: plan.branch,
			...(plan.reopen ? { reopen: true } : {})
		};
	}
	return { kind: 'open', branch: plan.branch, branchKind: plan.branchKind };
}

export interface ViewStartInput {
	/** La corsia aperta e' la copia principale. */
	main: boolean;
	/** Il suo agente sta lavorando. */
	busy: boolean;
	/** Corsia nuova chiesta esplicitamente (Shift+click, «Avvia in nuova corsia»). */
	newLane: boolean;
	savedBranch?: string | null;
	branches: readonly BranchEntry[];
	primaryBranch: string;
}

/**
 * - `saved`: vale il ramo salvato nel task;
 * - `queue`: regole della coda (copia principale se libera, altrimenti corsia
 *   nuova), senza guardare il ramo salvato;
 * - `here`: la corsia aperta;
 * - `busy`: la corsia aperta lavora, serve un ramo nuovo.
 */
export type ViewStartPlan = 'saved' | 'queue' | 'here' | 'busy';

/**
 * «Avvia» premuto guardando un ramo (RAM-040): il task parte li'. Il ramo
 * salvato vale dalla copia principale, dove si sta per abitudine, e quando
 * serve comunque un ramo nuovo e quel nome non esiste ancora.
 */
export function planViewStart(input: ViewStartInput): ViewStartPlan {
	const saved = input.savedBranch?.trim() ?? '';
	const elsewhere = saved !== '' && saved !== input.primaryBranch.trim();
	if (input.newLane || (input.busy && !input.main)) {
		if (elsewhere && input.branches.length > 0 && resolveBranchRef(input.branches, saved).kind === 'missing') return 'saved';
		return input.newLane ? 'queue' : 'busy';
	}
	if (!input.main) return 'here';
	return elsewhere ? 'saved' : 'queue';
}
