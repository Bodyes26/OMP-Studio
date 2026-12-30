/**
 * Segno unico di un ramo nella barra (RAM-031): al massimo uno, scelto per
 * urgenza. Prima cio' che aspetta l'utente, poi il lavoro in corso, poi le
 * attese, infine cio' che e' pronto. Un ramo fermo non ha segno.
 */
import type { AgentState } from '#lib/types/lanes.ts';
import { isWaiting, needsUser, type UnionStage } from './unionRules.ts';

export type BranchSign = 'needs' | 'working' | 'waiting' | 'ready' | 'lab' | 'remote' | 'offline';

export interface BranchSignInput {
	kind: 'branch' | 'detached' | 'lab';
	agentState: AgentState;
	union: UnionStage | null;
	conflict: boolean;
	/** La cartella di un ramo gia' chiuso non si e' tolta. */
	cleanupPending: boolean;
	/** Ha finito e c'e' qualcosa da unire. */
	ready: boolean;
	/** La cartella sta nascendo. */
	creating: boolean;
	/** Il ramo vive solo su un altro computer: acceso o spento. */
	elsewhere: 'online' | 'offline' | null;
}

export function branchSign(input: BranchSignInput): BranchSign | null {
	const { union } = input;
	if (input.agentState === 'attention' || input.cleanupPending || (union && needsUser(union)) || (input.conflict && !union)) return 'needs';
	if (input.creating || input.agentState === 'working' || union === 'merging' || union === 'resolving' || union === 'closing') return 'working';
	if (union && (isWaiting(union) || union === 'consulting')) return 'waiting';
	if (input.ready) return 'ready';
	if (input.kind === 'lab') return 'lab';
	if (input.elsewhere) return input.elsewhere === 'online' ? 'remote' : 'offline';
	return null;
}
