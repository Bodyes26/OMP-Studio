import { projectStore, type Project } from './projects.svelte';
import { laneStore } from './lanes.svelte';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { clientHandlesAttention } from '#lib/agentAccess/control.svelte.ts';
import type { ProjectId } from '#lib/types/lanes.ts';
import type { LaneStateSummary } from '#lib/backend/host.ts';

type AgentState = Project['lane']['agentState'];

/** Priorita' degli stati: la tessera mostra il piu' urgente. */
const URGENCY: AgentState[] = ['attention', 'working', 'finished', 'idle'];

/**
 * Stato di una copia: la corsia mostrata, le altre corsie (un conflitto
 * aspetta l'utente) e le sessioni aperte, comprese le domande pendenti.
 * Le corsie delle copie remote arrivano dallo snapshot dell'host: il record
 * via `laneStore.lanesFor`, lo stato vivo via `remoteLaneStates` (F9).
 */
function copyAgentState(p: Project): AgentState {
	const candidates: AgentState[] = [];
	if (p.lane.agentState && p.lane.agentState !== 'unknown') candidates.push(p.lane.agentState);

	// Un conflitto su una macchina spenta non si puo' risolvere da qui: torna
	// a chiedere attenzione quando lei e' di nuovo raggiungibile (R-MI-11).
	const reachable = !projectStore.isRemote(p) || linkStore.machineFor(p.machineId)?.online === true;
	for (const lane of laneStore.lanesFor(p.id as ProjectId)) {
		if (lane.status === 'archived' || lane.status === 'closed') continue;
		if (lane.status === 'conflict' && reachable) candidates.push('attention');
		if (lane.agentState && lane.agentState !== 'unknown') candidates.push(lane.agentState);
	}

	// Corsie remote con una sessione viva (F9): il loro stato e l'attesa non
	// stanno nel record persistito, che riflette solo l'ultimo salvataggio
	// dell'host. Il riepilogo per corsia e' l'unico dato completo che arriva.
	for (const summary of projectStore.remoteLaneStates[p.id] ?? []) {
		if (summary.attention) candidates.push('attention');
		if (summary.agentState && summary.agentState !== 'unknown') candidates.push(summary.agentState);
	}

	for (const session of sessionRegistry.getSessionsForProject(p.id)) {
		// Solo una domanda che il client conduce puo' girare va a lui: un Piano
		// da approvare o un blocco restano attenzione per l'utente (R-AGA-25).
		if (clientHandlesAttention(session)) {
			candidates.push('working');
			continue;
		}
		if (session.agentState && session.agentState !== 'unknown') candidates.push(session.agentState);
		if (session.pendingUi) candidates.push('attention');
	}

	return URGENCY.find((state) => candidates.includes(state)) ?? p.lane.agentState ?? 'unknown';
}

/**
 * Stato della tessera di un progetto su piu' macchine (R-MI-24): una domanda
 * in attesa sul Mac deve vedersi anche se la tessera rappresenta la copia
 * di Windows.
 */
export function groupAgentState(copies: readonly Project[]): AgentState {
	const states = copies.map(copyAgentState);
	return URGENCY.find((state) => states.includes(state)) ?? states[0] ?? 'unknown';
}

/**
 * Chiave stabile di un gruppo di copie per le notifiche (F8): una tessera
 * unificata produce un avviso e un ack soli, qualunque copia lo generi.
 */
export function notificationGroupKey(copies: readonly Project[]): string {
	return copies.map((copy) => String(copy.id)).sort().join('|');
}

/**
 * Heads-up di una corsia remota che il viewer non ha mai visto (F9): lo
 * snapshot dell'host li porta perche' li' non esiste una `Session` locale.
 * Una corsia che aspetta una risposta non manda il suo heads-up: la notifica
 * di attenzione basta, come per le sessioni locali.
 */
export interface RemoteHeadsUp {
	laneId: string;
	text: string;
	/** Turno dell'host: distingue la stessa frase ripetuta in un turno nuovo. */
	turn: number | null;
}

export function remoteHeadsUpCandidates(
	summaries: readonly LaneStateSummary[],
	isSeen: (sessionId: string, text: string) => boolean
): RemoteHeadsUp[] {
	const out: RemoteHeadsUp[] = [];
	for (const summary of summaries) {
		const text = summary.headsUp?.trim();
		if (!text || summary.attention) continue;
		const sessionKey = `${summary.projectId}:${summary.laneId}`;
		if (isSeen(sessionKey, text)) continue;
		out.push({ laneId: summary.laneId, text, turn: summary.turn ?? null });
	}
	return out;
}

/** La copia aspetta una risposta dall'utente. */
export function copyNeedsAttention(p: Project): boolean {
	return copyAgentState(p) === 'attention';
}
