/**
 * Dove parte un avvio manuale, in una forma che le righe della coda e il Task
 * Editor possono mostrare (R-MI-13, F7).
 *
 * La decisione resta di `chooseTaskStart` (`autoDispatchGate.ts`): qui si
 * costruiscono soltanto le copie del progetto e si applica la regola D-C1 —
 * la copia scelta sotto il composer, cioe' quella che l'utente sta guardando,
 * se puo' eseguire. `+page.svelte` usa la stessa costruzione per l'avvio vero:
 * le due non devono decidere macchine diverse.
 */

import { m } from '#lib/paraglide/messages.js';
import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { projectOrder } from './projectOrder.svelte.ts';
import type { Project } from './projects.svelte.ts';
import type { DispatchCopy } from './autoDispatchOwner.ts';
import { startTargetFor, type StartCopy, type StartTarget } from './autoDispatchGate.ts';

/**
 * Le copie del progetto su cui un avvio manuale puo' cadere (S11-Q2), nella
 * forma della decisione condivisa con la PWA. La copia di questa finestra
 * risponde sia a `local` sia all'id assoluto del collegamento.
 */
export function startCopiesForProject(project: Project): (StartCopy & DispatchCopy)[] {
	return [project, ...projectOrder.copiesOf(project)].map((copy) => {
		const remote = Boolean(copy.machineId && copy.machineId !== LOCAL_MACHINE);
		const machine = remote && copy.machineId ? linkStore.machineFor(copy.machineId) : undefined;
		return {
			machineId: copy.machineId ?? LOCAL_MACHINE,
			projectId: copy.hostProjectId ?? copy.id,
			projectPath: copy.canonicalProjectPath ?? '',
			name: remote
				? (machine?.name ?? copy.machineId!)
				: (linkStore.status.name || m.machine_indicator_this_device()),
			online: remote ? Boolean(machine?.online) : true,
			// F13: incompatibile non e' spenta, e la frase lo dice.
			compatible: remote ? Boolean(machine?.compatible) : true,
			autoDispatch: copy.autoDispatch,
			enabledAt: copy.autoDispatchAt ?? null,
			lastUsed: copy.lastOpened ?? null,
			self: !remote
		};
	});
}

/** Gli id con cui questa macchina si chiama: `local` e, se noto, l'id del collegamento. */
function hereMachineIds(): string[] {
	const own = linkStore.status.machineId;
	return own ? [LOCAL_MACHINE, own] : [LOCAL_MACHINE];
}

/**
 * Dove finirebbe l'avvio manuale di questo task da questa finestra (D-C1,
 * R-MI-13). `null` solo se il progetto non ha copie.
 */
export function startTargetForProject(
	project: Project,
	task: { machineId?: string }
): StartTarget | null {
	// La copia scelta per il progetto e' quella attiva in barra: il selettore
	// sotto il composer la rende attiva, quindi e' quella da cui si clicca.
	const preferred = project.machineId ?? LOCAL_MACHINE;
	const writer = project.machineId ?? (linkStore.status.machineId || LOCAL_MACHINE);
	return startTargetFor(startCopiesForProject(project), task.machineId, writer, hereMachineIds(), preferred);
}
