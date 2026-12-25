/**
 * L'interruttore dell'auto-avvio di una copia (F20, R-MI-13).
 *
 * Una copia locale cambia lo stato di questa finestra; una copia remota vive
 * sull'host, quindi si toglie subito dalla vista e si manda `set_auto_dispatch`
 * alla macchina giusta, con l'id del progetto **su quell'host**.
 *
 * Un solo punto per la coda rapida e il popover: prima la coda rapida cambiava
 * solo la vista locale, e per una tessera remota il comando non partiva mai —
 * l'interruttore sembrava acceso e nulla partiva.
 */

import { linkStore } from '#lib/backend/link.svelte.ts';
import { projectStore } from './projects.svelte';
import { autoDispatchPlan, type AutoDispatchCopy } from './autoDispatchPlan.ts';

/**
 * Accende o spegne l'auto-avvio della copia indicata. La promessa rigetta se il
 * comando all'host non riesce: chi chiama decide dove mostrarlo.
 */
export function setCopyAutoDispatch(copy: AutoDispatchCopy, enabled: boolean): Promise<void> {
	if (copy.local) {
		projectStore.setAutoDispatch(copy.id, enabled);
		return Promise.resolve();
	}
	const machine = copy.machineId?.trim();
	if (!machine) return Promise.resolve();
	const previous = projectStore.projects.find((project) => project.id === copy.id)?.autoDispatch ?? false;
	projectStore.markRemoteAutoDispatch(copy.id, enabled);
	return linkStore
		.command(machine, { kind: 'set_auto_dispatch', projectId: copy.hostProjectId ?? '', enabled })
		.then(
			() => undefined,
			(error: unknown) => {
				projectStore.markRemoteAutoDispatch(copy.id, previous);
				throw error;
			}
		);
}

/**
 * Applica il piano: prima si spengono le altre copie, poi si accende quella
 * scelta. Un errore su una copia non ferma le altre; il primo errore torna a
 * chi chiama.
 */
export async function applyAutoDispatch(
	copies: readonly AutoDispatchCopy[],
	targetId: string,
	enabled: boolean
): Promise<void> {
	const plan = autoDispatchPlan(copies, targetId, enabled);
	if (!plan) return;
	let firstError: unknown = null;
	for (const copy of plan.others) {
		await setCopyAutoDispatch(copy, false).catch((error) => {
			firstError ??= error;
		});
	}
	if (plan.target.autoDispatch !== enabled) {
		await setCopyAutoDispatch(plan.target, enabled).catch((error) => {
			firstError ??= error;
		});
	}
	if (firstError) throw firstError;
}
