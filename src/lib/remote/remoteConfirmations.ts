/**
 * Conferme di avvio pubblicate da un'altra macchina, in una forma che questa
 * finestra puo' mostrare (R-MI-78, F5).
 *
 * L'host le pubblica gia' in `HostState.projects[].dispatchConfirmations`
 * (`projection.ts`). Qui si passa dallo snapshot alla riga da mostrare e si
 * costruisce il comando di risposta: niente stato, cosi' che lo store derivato
 * (`remoteConfirmations.svelte.ts`) e i test vedano la stessa regola.
 */

import type {
	RemoteCommand,
	RemoteDispatchAnswer,
	RemoteDispatchConfirmation
} from '$remote-protocol';
import type { ConcurrencyWarning } from '#lib/lanes/queueDispatch.ts';
import type { CandidateRule, UntrackedCandidate } from '#lib/lanes/stackDetector.ts';
import { MAIN_LANE_ID } from '#lib/types/lanes.ts';

/** Una conferma in sospeso su un'altra macchina, pronta da mostrare. */
export interface RemoteConfirmationEntry {
	machineId: string;
	machineName: string;
	/** Id del progetto sulla macchina che lo possiede: e' quello dei comandi. */
	hostProjectId: string;
	/** Tessera specchio in questa finestra; `null` se il progetto non e' in barra. */
	localProjectId: string | null;
	projectName: string;
	confirmation: RemoteDispatchConfirmation;
}

/**
 * Cio' che dello snapshot di un host serve qui: `RemoteProject` ridotto ai
 * campi letti. Lo snapshot ricostruito da uno ridotto non ha `state`.
 */
export interface HostConfirmationProject {
	id: string;
	name?: string | null;
	dispatchConfirmations?: RemoteDispatchConfirmation[];
}

export interface HostConfirmationSnapshot {
	state?: { projects?: HostConfirmationProject[] | null } | null;
}

/**
 * Tutte le conferme in sospeso degli host noti, una voce per conferma.
 * Un host che smette di pubblicarle sparisce da qui: la vista si chiude da
 * sola quando la stessa conferma viene risposta altrove (la snapshot e' la
 * fonte unica).
 */
export function collectRemoteConfirmations(
	hosts: Readonly<Record<string, HostConfirmationSnapshot>>,
	machineName: (machineId: string) => string,
	localProjectId: (machineId: string, hostProjectId: string) => string | null
): RemoteConfirmationEntry[] {
	const entries: RemoteConfirmationEntry[] = [];
	for (const [machineId, host] of Object.entries(hosts)) {
		for (const project of host.state?.projects ?? []) {
			if (!project.dispatchConfirmations || project.dispatchConfirmations.length === 0) continue;
			for (const confirmation of project.dispatchConfirmations) {
				entries.push({
					machineId,
					machineName: machineName(machineId),
					hostProjectId: project.id,
					localProjectId: localProjectId(machineId, project.id),
					projectName: project.name ?? project.id,
					confirmation
				});
			}
		}
	}
	return entries;
}

/** Il comando che risponde a una conferma remota: `respond_dispatch` sul progetto dell'host. */
export function respondDispatchCommand(
	hostProjectId: string,
	confirmationId: string,
	answer: RemoteDispatchAnswer
): Extract<RemoteCommand, { kind: 'respond_dispatch' }> {
	return { kind: 'respond_dispatch', projectId: hostProjectId, confirmationId, answer };
}

/** La conferma che riguarda questo task su questa macchina, se c'e'. */
export function confirmationForTask(
	entries: readonly RemoteConfirmationEntry[],
	machineId: string,
	taskId: string
): RemoteConfirmationEntry | null {
	return entries.find(
		(entry) => entry.machineId === machineId && entry.confirmation.taskId === taskId
	) ?? null;
}

/** La domanda «agenti simultanei» nella forma del dialogo desktop. */
export function concurrencyWarningOf(
	confirmation: Extract<RemoteDispatchConfirmation, { kind: 'concurrency' }>
): ConcurrencyWarning {
	return {
		activeAgents: confirmation.activeLanes.length,
		lanes: confirmation.activeLanes.map((lane) => ({
			title: lane.title,
			isMain: lane.laneId === MAIN_LANE_ID,
			model: lane.modelLabel,
			liveProcess: lane.state === 'working'
		}))
	};
}

/**
 * I file locali della conferma remota nella forma del dialogo desktop. La
 * categoria arriva dall'host con la stessa regola del profilo (`CandidateRule`).
 */
export function profileCandidatesOf(
	confirmation: Extract<RemoteDispatchConfirmation, { kind: 'local_files' }>
): UntrackedCandidate[] {
	return confirmation.files.map((file) => ({
		relativePath: file.path,
		bytes: file.bytes ?? 0,
		ignored: false,
		rule: file.category as CandidateRule
	}));
}
