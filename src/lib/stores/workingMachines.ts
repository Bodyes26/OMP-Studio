import { sessionRegistry } from '../agent/sessionRegistry.ts';
import { linkStore } from '../backend/link.svelte.ts';

export function workingMachines(): Set<string> {
	const ids = new Set<string>();
	for (const session of sessionRegistry.getAllSessions()) {
		if (session.machineId && (session.isStreaming || session.agentState === 'working')) ids.add(session.machineId);
	}
	for (const lane of linkStore.activity.lanes) {
		if (!lane.working || !lane.peerIds) continue;
		for (const id of lane.peerIds) ids.add(id);
	}
	return ids;
}
