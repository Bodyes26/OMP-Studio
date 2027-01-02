// Lettura delle statistiche di omp, macchina per macchina (IMP-010): ognuna ha
// il suo `stats.db` e pubblica subito i propri numeri, anche se un'altra tarda.

import { BackendRouteError, LOCAL_MACHINE, invoke } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import type { StatsSummary } from '#lib/stats/usageStats.ts';
import type { MachineStats, MachineStatsState, MachineTarget } from '#lib/stats/machineStats.ts';

/** Finestra temporale da chiedere: la stessa a ogni macchina. */
export interface StatsWindow {
	hours: number;
	endAtMs: number;
}

/** Le macchine consultabili: questa e le abbinate. */
export function machineTargets(): MachineTarget[] {
	return [
		{ id: LOCAL_MACHINE, name: '', local: true, online: true, compatible: true },
		...linkStore.status.peers.map((peer) => ({
			id: peer.id,
			name: peer.name,
			local: false,
			online: peer.online,
			compatible: peer.compatible
		}))
	];
}

/** Cartelle dei progetti di una macchina: servono a dare un nome alle sessioni. */
function projectPathsFor(machineId: string): string[] {
	return projectStore.projects
		.filter((p) => (p.machineId ?? LOCAL_MACHINE) === machineId && p.canonicalProjectPath)
		.map((p) => p.canonicalProjectPath as string);
}

function failure(error: unknown): { state: MachineStatsState; detail: string } {
	if (error instanceof BackendRouteError) {
		return error.reason === 'incompatible_version'
			? { state: 'incompatible', detail: '' }
			: { state: 'unreachable', detail: '' };
	}
	const value = String(error);
	const kind = value.startsWith('missing:') ? 'missing' : value.startsWith('schema:') ? 'schema' : 'error';
	return { state: kind, detail: value.replace(/^(missing|schema):/, '') };
}

async function readMachine(target: MachineTarget, window: StatsWindow): Promise<MachineStats> {
	if (!target.online) return { ...target, state: 'unreachable', detail: '', summary: null };
	if (!target.compatible) return { ...target, state: 'incompatible', detail: '', summary: null };
	try {
		const summary = await invoke<StatsSummary>(
			'stats_summary',
			{ rangeHours: window.hours, projectPaths: projectPathsFor(target.id), endAtMs: window.endAtMs },
			{ machine: target.id }
		);
		// Una versione precedente ignora la fine condivisa: i totali non sarebbero confrontabili.
		if (summary.to !== window.endAtMs) return { ...target, state: 'incompatible', detail: '', summary: null };
		return { ...target, state: 'ok', detail: '', summary };
	} catch (error) {
		return { ...target, ...failure(error), summary: null };
	}
}

/** Una finestra temporale letta da tutte le macchine; vince l'ultima richiesta. */
export class StatsSlot {
	machines = $state.raw<MachineStats[]>([]);
	updatedAt = $state<number | null>(null);
	#generation = 0;

	async load(window: StatsWindow, keep = false): Promise<void> {
		const token = ++this.#generation;
		const targets = machineTargets();
		// Rileggendo dopo la sincronizzazione i numeri restano a video.
		if (!keep) {
			this.machines = targets.map((target) => ({
				...target,
				state: !target.online ? 'unreachable' : !target.compatible ? 'incompatible' : 'loading',
				detail: '',
				summary: null
			}));
			this.updatedAt = null;
		}
		await Promise.all(targets.map(async (target) => {
			const machine = await readMachine(target, window);
			if (token !== this.#generation) return;
			this.machines = this.machines.some((entry) => entry.id === machine.id)
				? this.machines.map((entry) => (entry.id === machine.id ? machine : entry))
				: [...this.machines, machine];
			if (machine.state === 'ok') this.updatedAt = Date.now();
		}));
	}
}

/** Fa ingerire a omp le sessioni nuove; `false` se qualche macchina non ci e' riuscita. */
export async function syncStats(): Promise<boolean> {
	let complete = true;
	await Promise.all(machineTargets().filter((t) => t.online && t.compatible).map(async (target) => {
		try {
			await invoke('stats_sync', {}, { machine: target.id });
		} catch {
			complete = false;
		}
	}));
	return complete;
}
