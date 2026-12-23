import { m } from '#lib/paraglide/messages.js';
import type { WaitReason } from '#lib/backend/peerUpdateRules.ts';

const LABELS: Record<WaitReason, () => string> = {
	agents: () => m.peer_update_reason_agents(),
	questions: () => m.peer_update_reason_questions(),
	jobs: () => m.peer_update_reason_jobs(),
	unsaved: () => m.peer_update_reason_unsaved()
};

/** Cosa tiene occupata una macchina, in una riga. */
export function waitReasonText(reasons: readonly WaitReason[]): string {
	return reasons.map((reason) => LABELS[reason]()).join(', ');
}
