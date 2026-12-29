import { m } from '#lib/paraglide/messages.js';
import type { MachineDotState } from '#lib/stores/machineStatus.ts';

/** Etichetta accessibile di uno stato macchina, condivisa da chip e popover. */
export function stateLabel(state: MachineDotState): string {
	switch (state) {
		case 'online': return m.machines_state_online();
		case 'waiting': return m.machines_response_waiting();
		case 'relay': return m.machines_state_relay();
		case 'incompatible': return m.machines_state_incompatible();
		default: return m.machines_state_offline();
	}
}
