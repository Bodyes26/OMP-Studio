import { m } from '#lib/paraglide/messages.js';
import type { MachineOp } from '#lib/stores/machineFeedback.svelte.ts';

/**
 * Testo del riscontro per un'operazione verso un'altra macchina (IMP-006).
 * `failed` distingue l'errore, che non scade come una conferma.
 */
export function feedbackText(
	op: MachineOp | null,
	name: string
): { text: string; failed: boolean } | null {
	if (!op) return null;
	if (op.phase === 'failed') {
		return { text: m.machines_feedback_failed({ error: op.detail ?? '' }), failed: true };
	}
	const args = { name };
	const waiting = op.phase === 'waiting';
	switch (op.kind) {
		case 'prompt':
			return { text: waiting ? m.machines_feedback_prompt_waiting(args) : m.machines_feedback_prompt_confirmed(args), failed: false };
		case 'files':
			return { text: waiting ? m.machines_feedback_files_waiting(args) : m.machines_feedback_files_confirmed(args), failed: false };
		case 'session':
			return { text: waiting ? m.machines_feedback_session_waiting(args) : m.machines_feedback_session_confirmed(args), failed: false };
		case 'queue':
			return { text: waiting ? m.machines_feedback_queue_waiting(args) : m.machines_feedback_queue_confirmed(args), failed: false };
		case 'git':
			return { text: waiting ? m.machines_feedback_git_waiting(args) : m.machines_feedback_git_confirmed(args), failed: false };
	}
	return null;
}
