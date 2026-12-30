/** Stato di un'unione in una frase: la stessa in barra e nella chat del ramo. */
import { m } from '#lib/paraglide/messages.js';
import type { LaneUnion } from './laneLanding.svelte';

export function unionText(union: Pick<LaneUnion, 'stage' | 'target' | 'after'> & ({ files: string[] } | { fileCount: number })): string {
	const { target } = union;
	switch (union.stage) {
		case 'waiting_main':
			return m.union_wait_main({ target });
		case 'main_question':
			return m.union_main_question_title({ target });
		case 'waiting_files':
			return m.union_wait_files({ target });
		case 'waiting_turn':
			return union.after ? m.union_wait_turn({ branch: union.after }) : m.union_merging({ target });
		case 'merging':
			return m.union_merging({ target });
		case 'resolving': {
			const count = 'files' in union ? union.files.length : union.fileCount;
			return count === 1 ? m.union_resolving_one() : m.union_resolving({ count });
		}
		case 'resolved':
			return m.union_resolved_title({ target });
		case 'tests_failing':
			return m.union_tests_title();
		case 'consulting':
			return m.union_consulting({ target });
		case 'closing':
			return m.union_closing();
		case 'failed':
			return m.union_failed_title();
	}
}
