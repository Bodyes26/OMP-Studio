/**
 * Azione primaria contestuale della colonna Git (RAM-009).
 *
 * Una sola azione alla volta, decisa in ordine fisso: conflitti -> commit ->
 * pubblica -> pull/push/sync -> PR -> merge locale -> elimina. La funzione e'
 * pura: riceve lo stato gia' letto e restituisce `{ kind, reason }`, dove
 * `reason` non nullo significa «disabilitata, e questo e' il motivo». La UI
 * traduce il motivo in testo; i test verificano la macchina a stati senza
 * dipendere dalle stringhe.
 */
import type { GitOperation, PrInfo } from '#lib/git/api.ts';

export type PrimaryKind =
	| 'resolve_conflicts'
	| 'commit'
	| 'publish'
	| 'pull'
	| 'push'
	| 'sync'
	| 'create_pr'
	| 'merge_pr'
	| 'merge_local'
	| 'delete_branch'
	| 'none';

/** Perche' l'azione primaria non e' disponibile adesso. */
export type PrimaryReason =
	| 'running'
	| 'not_git'
	| 'detached'
	| 'unborn'
	| 'operation'
	| 'no_remote'
	| 'no_upstream'
	| 'no_base'
	| 'on_base'
	| 'draft'
	| 'conflicting'
	| 'checks_failing'
	| 'checks_pending'
	| 'checks_unknown'
	| 'review_changes'
	| 'primary_branch';

export interface PrimaryState {
	isGit: boolean;
	/** Repository senza commit. */
	unborn: boolean;
	/** HEAD staccato: nessun ramo su cui agire. */
	detached: boolean;
	operation: GitOperation | null;
	/** File in conflitto dell'operazione in corso. */
	conflicts: readonly string[];
	/** File non committati (tracciati o no). */
	workingFiles: number;
	/** Numero di remote configurati. */
	remotes: number;
	upstream: string | null;
	upstreamGone: boolean;
	ahead: number;
	behind: number;
	branch: string | null;
	baseRef: string | null;
	/** Commit del ramo non nella base; 0 se sconosciuto. */
	aheadOfBase: number;
	/** Gia' contenuto nella base (antenato o ricevuta di integrazione). */
	mergedIntoBase: boolean;
	isDefault: boolean;
	/** Il ramo e' quello della copia principale: non si elimina. */
	branchIsPrimary: boolean;
	/** Cima del ramo locale: una PR unita vale solo se ha unito questa. */
	branchTip?: string | null;
	pr: PrInfo | null;
	/** Esiste un percorso PR: API o pagina di confronto. */
	prFlow: boolean;
	/** Il provider ha le API complete (GitHub con gh o token). */
	prApi: boolean;
	/** Un'altra azione della colonna e' in corso. */
	running: boolean;
}

export interface PrimaryAction {
	kind: PrimaryKind;
	reason: PrimaryReason | null;
}

/**
 * Motivo per cui una PR aperta non si unisce adesso, indipendente dalla
 * primaria della colonna (RAM-009): bozza, conflitti, check e review.
 */
export function prMergeBlock(pr: PrInfo): PrimaryReason | null {
	if (pr.draft) return 'draft';
	if (pr.mergeable === 'conflicting') return 'conflicting';
	if (pr.checks.state === 'failure') return 'checks_failing';
	if (pr.checks.state === 'pending') return 'checks_pending';
	if (pr.checks.state === 'unknown') return 'checks_unknown';
	if (pr.reviewDecision === 'changes_requested') return 'review_changes';
	return null;
}

export function primaryAction(state: PrimaryState): PrimaryAction {
	const running: PrimaryReason | null = state.running ? 'running' : null;
	const pick = (kind: PrimaryKind, reason: PrimaryReason | null = null): PrimaryAction => ({ kind, reason });
	const guard = (reason: PrimaryReason | null) => running ?? reason;

	if (!state.isGit) return pick('none', 'not_git');
	if (state.unborn) return pick('none', guard('unborn'));
	if (state.detached) return pick('none', guard('detached'));

	// 1. Operazione a meta': i conflitti si risolvono, non si committa sopra.
	if (state.operation) {
		if (state.conflicts.length > 0) return pick('resolve_conflicts', running);
		return pick('none', guard('operation'));
	}

	// 2. Albero sporco: il commit viene prima di qualunque movimento di rete.
	if (state.workingFiles > 0) return pick('commit', running);

	const ahead = Math.max(0, state.ahead);
	const behind = Math.max(0, state.behind);
	const hasUpstream = Boolean(state.upstream) && !state.upstreamGone;

	// 3. Ramo mai pubblicato (o upstream sparito): la prima cosa e' esistere sul remoto.
	if (state.remotes > 0 && !hasUpstream) return pick('publish', running);

	// 4. Movimento verticale: allineato il ramo, si sceglie fra pull, push e sync.
	if (hasUpstream) {
		if (ahead > 0 && behind > 0) return pick('sync', running);
		if (behind > 0) return pick('pull', running);
		if (ahead > 0) return pick('push', running);
	}

	const aheadOfBase = Math.max(0, state.aheadOfBase);
	const canMergeIntoBase = Boolean(state.baseRef) && state.baseRef !== state.branch;
	// Una PR unita chiude il lavoro solo se ha unito proprio la cima attuale:
	// nuovi commit (o una PR chiusa senza merge) lasciano rifare la PR.
	const pr = state.pr;
	const openPr = pr?.state === 'open' ? pr : null;
	const mergedPrAtTip =
		pr?.state === 'merged' &&
		(!pr.headSha || !state.branchTip || pr.headSha === state.branchTip);

	// 5. PR: una aperta si unisce (con i suoi motivi di blocco), altrimenti si crea.
	if (state.prFlow && hasUpstream) {
		if (openPr) {
			// Ordine dei blocchi: una PR in bozza non si unisce nemmeno se i check
			// sono verdi; i conflitti contano prima dei check, che sarebbero
			// comunque da rifare dopo un aggiornamento del ramo.
			const block = prMergeBlock(openPr);
			// Check non leggibili: non si propone il merge come primaria; la
			// colonna lascia «Aggiorna» e il motivo dice cosa manca.
			if (block === 'checks_unknown') return pick('none', guard(block));
			return pick('merge_pr', guard(block));
		}
		// Un ramo gia' integrato (magari con squash) non merita una PR: i suoi
		// commit non sono antenati della base ma il contenuto c'e' gia'.
		if (!mergedPrAtTip && !state.mergedIntoBase && aheadOfBase > 0) {
			if (!canMergeIntoBase) return pick('create_pr', guard('on_base'));
			return pick('create_pr', running);
		}
	}

	// 6. Senza flusso PR (repo locale o provider senza API/pagina) si integra in locale.
	if (!state.prFlow && !state.mergedIntoBase && aheadOfBase > 0) {
		if (!state.baseRef) return pick('merge_local', guard('no_base'));
		if (!canMergeIntoBase) return pick('merge_local', guard('on_base'));
		return pick('merge_local', running);
	}

	// 7. Ramo gia' integrato (locale o PR unita sulla cima attuale): resta da
	// ripulire. Il ramo della copia principale e il default non si propongono.
	if (state.mergedIntoBase || mergedPrAtTip) {
		if (state.branchIsPrimary || state.isDefault) return pick('none', running);
		return pick('delete_branch', running);
	}

	return pick('none', running);
}
