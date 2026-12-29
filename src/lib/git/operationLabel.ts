import { m } from '#lib/paraglide/messages.js';
import type { GitOperation } from '#lib/git/api.ts';

export function operationLabel(op: GitOperation): string {
	if (op === 'rebase') return m.gitcol_operation_rebase();
	if (op === 'cherry-pick') return m.gitcol_operation_cherry_pick();
	if (op === 'revert') return m.gitcol_operation_revert();
	if (op === 'bisect') return m.gitcol_operation_bisect();
	return m.gitcol_operation_merge();
}
