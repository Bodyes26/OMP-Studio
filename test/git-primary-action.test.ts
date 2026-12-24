/**
 * RAM-009: l'azione primaria della colonna Git e' una sola e contestuale.
 * La macchina a stati e' pura, quindi si verifica ogni ramo senza montare UI:
 * ogni caso qui sotto e' uno stato reale del repository.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	primaryAction,
	type PrimaryState
} from '../src/lib/components/git/primaryAction.ts';
import type { PrInfo } from '../src/lib/git/api.ts';

function state(overrides: Partial<PrimaryState> = {}): PrimaryState {
	return {
		isGit: true,
		unborn: false,
		detached: false,
		operation: null,
		conflicts: [],
		workingFiles: 0,
		remotes: 1,
		upstream: 'origin/feature/x',
		upstreamGone: false,
		ahead: 0,
		behind: 0,
		branch: 'feature/x',
		baseRef: 'main',
		aheadOfBase: 2,
		mergedIntoBase: false,
		isDefault: false,
		branchIsPrimary: false,
		pr: null,
		prFlow: true,
		prApi: true,
		running: false,
		...overrides
	};
}

function pr(overrides: Partial<PrInfo> = {}): PrInfo {
	return {
		number: 12,
		url: 'https://github.com/o/r/pull/12',
		title: 'Feature',
		state: 'open',
		draft: false,
		baseRef: 'main',
		headRef: 'feature/x',
		headSha: 'abc123',
		mergeable: 'mergeable',
		reviewDecision: null,
		checks: { state: 'success', total: 3, passed: 3, failed: 0, pending: 0, items: [] },
		...overrides
	};
}

describe('Azione primaria della colonna Git', () => {
	it('senza repository non propone nulla', () => {
		assert.deepEqual(primaryAction(state({ isGit: false })), { kind: 'none', reason: 'not_git' });
	});

	it('repository senza commit: nessuna azione, con motivo', () => {
		assert.deepEqual(primaryAction(state({ unborn: true })), { kind: 'none', reason: 'unborn' });
	});

	it('HEAD staccato: nessuna azione, con motivo', () => {
		assert.deepEqual(primaryAction(state({ detached: true })), { kind: 'none', reason: 'detached' });
	});

	it('conflitti di un\'operazione in corso: prima si risolvono', () => {
		const action = primaryAction(
			state({ operation: 'merge', conflicts: ['src/a.ts'], workingFiles: 4 })
		);
		assert.deepEqual(action, { kind: 'resolve_conflicts', reason: null });
	});

	it('operazione in corso senza conflitti: la superficie e\' il banner, non l\'azione primaria', () => {
		assert.deepEqual(primaryAction(state({ operation: 'rebase' })), { kind: 'none', reason: 'operation' });
	});

	it('albero sporco: il commit viene prima di pull, push e PR', () => {
		assert.deepEqual(primaryAction(state({ workingFiles: 2, ahead: 3, behind: 4 })), {
			kind: 'commit',
			reason: null
		});
	});

	it('ramo senza upstream su un repo con remote: si pubblica', () => {
		assert.deepEqual(primaryAction(state({ upstream: null })), { kind: 'publish', reason: null });
	});

	it('upstream sparito: si ripubblica, non risulta allineato', () => {
		assert.deepEqual(primaryAction(state({ upstreamGone: true, ahead: 0, behind: 0 })), {
			kind: 'publish',
			reason: null
		});
	});

	it('solo indietro: pull', () => {
		assert.deepEqual(primaryAction(state({ behind: 2 })), { kind: 'pull', reason: null });
	});

	it('solo avanti: push', () => {
		assert.deepEqual(primaryAction(state({ ahead: 2 })), { kind: 'push', reason: null });
	});

	it('divergente: sincronizza e chiede la strategia', () => {
		assert.deepEqual(primaryAction(state({ ahead: 1, behind: 2 })), { kind: 'sync', reason: null });
	});

	it('pubblicato e allineato con commit sulla base: crea la PR', () => {
		assert.deepEqual(primaryAction(state()), { kind: 'create_pr', reason: null });
	});

	it('provider senza API ma con pagina di confronto: crea la PR sul web', () => {
		assert.deepEqual(primaryAction(state({ prApi: false })), { kind: 'create_pr', reason: null });
	});

	it('nessun commit rispetto alla base: niente PR', () => {
		assert.deepEqual(primaryAction(state({ aheadOfBase: 0 })), { kind: 'none', reason: null });
	});

	it('PR aperta e unibile: la primaria e\' unire la PR', () => {
		assert.deepEqual(primaryAction(state({ pr: pr() })), { kind: 'merge_pr', reason: null });
	});

	it('PR aperta in bozza: non si unisce', () => {
		assert.deepEqual(primaryAction(state({ pr: pr({ draft: true }) })), {
			kind: 'merge_pr',
			reason: 'draft'
		});
	});

	it('PR aperta con conflitti: non si unisce', () => {
		assert.deepEqual(primaryAction(state({ pr: pr({ mergeable: 'conflicting' }) })), {
			kind: 'merge_pr',
			reason: 'conflicting'
		});
	});

	it('PR aperta con check falliti: non si unisce', () => {
		assert.deepEqual(
			primaryAction(
				state({ pr: pr({ checks: { state: 'failure', total: 2, passed: 1, failed: 1, pending: 0, items: [] } }) })
			),
			{ kind: 'merge_pr', reason: 'checks_failing' }
		);
	});

	it('PR aperta con check in corso: non si unisce', () => {
		assert.deepEqual(
			primaryAction(
				state({ pr: pr({ checks: { state: 'pending', total: 2, passed: 1, failed: 0, pending: 1, items: [] } }) })
			),
			{ kind: 'merge_pr', reason: 'checks_pending' }
		);
	});

	it('PR aperta con check non leggibili: la primaria non propone il merge', () => {
		assert.deepEqual(
			primaryAction(
				state({ pr: pr({ checks: { state: 'unknown', total: 0, passed: 0, failed: 0, pending: 0, items: [] } }) })
			),
			{ kind: 'none', reason: 'checks_unknown' }
		);
	});

	it('PR aperta con modifiche richieste: non si unisce', () => {
		assert.deepEqual(primaryAction(state({ pr: pr({ reviewDecision: 'changes_requested' }) })), {
			kind: 'merge_pr',
			reason: 'review_changes'
		});
	});

	it('repo solo locale: integra nella base invece di pubblicare o creare PR', () => {
		assert.deepEqual(
			primaryAction(state({ remotes: 0, upstream: null, prFlow: false, prApi: false })),
			{ kind: 'merge_local', reason: null }
		);
	});

	it('provider senza flusso PR ma con upstream: integra in locale', () => {
		assert.deepEqual(primaryAction(state({ prFlow: false, prApi: false })), {
			kind: 'merge_local',
			reason: null
		});
	});

	it('base irrisolvibile: il merge locale dice perche\'', () => {
		assert.deepEqual(primaryAction(state({ remotes: 0, upstream: null, prFlow: false, baseRef: null })), {
			kind: 'merge_local',
			reason: 'no_base'
		});
	});

	it('ramo che coincide con la base: non si unisce in se stesso', () => {
		assert.deepEqual(
			primaryAction(state({ branch: 'main', baseRef: 'main', remotes: 0, upstream: null, prFlow: false })),
			{ kind: 'merge_local', reason: 'on_base' }
		);
	});

	it('ramo gia\' integrato nella base: resta da eliminarlo', () => {
		assert.deepEqual(primaryAction(state({ mergedIntoBase: true, aheadOfBase: 0 })), {
			kind: 'delete_branch',
			reason: null
		});
	});

	it('PR unita: si chiede subito di eliminare il ramo', () => {
		assert.deepEqual(primaryAction(state({ pr: pr({ state: 'merged' }), aheadOfBase: 0 })), {
			kind: 'delete_branch',
			reason: null
		});
	});

	it('il ramo della copia principale non si propone per l eliminazione', () => {
		assert.deepEqual(primaryAction(state({ mergedIntoBase: true, branchIsPrimary: true })), {
			kind: 'none',
			reason: null
		});
	});

	it('PR chiusa senza merge: nessuna azione automatica', () => {
		assert.deepEqual(primaryAction(state({ pr: pr({ state: 'closed' }), aheadOfBase: 0 })), {
			kind: 'none',
			reason: null
		});
	});

	it('un\'altra azione in corso disabilita la primaria con il motivo', () => {
		assert.deepEqual(primaryAction(state({ running: true, workingFiles: 1 })), {
			kind: 'commit',
			reason: 'running'
		});
		assert.deepEqual(primaryAction(state({ running: true, operation: 'merge', conflicts: ['a'] })), {
			kind: 'resolve_conflicts',
			reason: 'running'
		});
	});
});
