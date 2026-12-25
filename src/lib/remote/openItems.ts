/**
 * Apertura, qui, di un file o di un'anteprima che è già aperta su un'altra
 * macchina (IMP-011).
 *
 * Non rifà l'apertura là: sceglie la copia e la corsia giuste e mostra lo
 * stesso elemento in questa finestra. I percorsi sono quelli relativi al
 * progetto, pubblicati dalla macchina che li ha aperti: non si convertono i
 * separatori, perché la lettura passa comunque dal backend di chi possiede
 * il progetto (R-MI-08).
 */

import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { laneSurfaceStore } from '#lib/stores/laneSurfaces.svelte.ts';
import { provenance, machineName } from '#lib/stores/projectMachines.svelte.ts';
import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
import { BackendRouteError, routeErrorText } from '#lib/backend/ipc.ts';
import { linkErrorText } from '#lib/remote/linkErrors.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { m } from '#lib/paraglide/messages.js';
import type { OpenItemsLane } from '#lib/backend/host.ts';

/**
 * Porta la finestra sulla copia e sulla corsia indicate (R-MI-85). E' il
 * passaggio fra copie della pagina: velo, modifiche non committate portate,
 * arrivo quando la sessione e' pronta. Qui non si duplica: senza di lui
 * «Gia' aperto» attivava la copia grezza e il clic restava senza risposta.
 */
export type CopyEnter = (projectId: string, laneId: string) => void | Promise<void>;

/**
 * Una copia con qualcosa aperto altrove; `lanes` e' gia' filtrato da chi lo
 * mostra. L'anteprima di una copia mostrata qui non si ripete: il server
 * loopback dell'altra macchina non serve questa finestra, quindi di quella
 * copia resta solo la riga dell'anteprima (IMP-011).
 */
export interface ElsewhereOpenItems {
	copy: { project: Project; name: string };
	lanes: OpenItemsLane[];
}

/**
 * Le aperture delle altre copie raggiungibili, la stessa lista per il
 * conteggio dell'anteprima e per il blocco «Gia' aperto» (S3-link-front-28):
 * prima il conteggio includeva file che il blocco non mostrava.
 */
export function elsewhereOpenItems(project: Project): ElsewhereOpenItems[] {
	return provenance(project)
		.copies.filter((copy) => copy.online && !(copy.local && copy.project.id === projectStore.activeId))
		.map((copy) => {
			const lanes = projectStore.remoteOpenItems[copy.project.id] ?? [];
			const visibleHere = copy.project.id === projectStore.activeId;
			return {
				copy,
				lanes: visibleHere
					? lanes
						.filter((lane) => Boolean(lane.previewFile))
						.map((lane) => ({ ...lane, openFiles: [] }))
					: lanes
			};
		})
		.filter((entry) => entry.lanes.length > 0);
}

/**
 * Apre qui l'elemento che sta altrove. F15/MI-13: l'apertura passa da un
 * comando alla macchina che possiede il progetto e puo' fallire (macchina
 * appena caduta, progetto chiuso la', corsia sparita). Prima la promessa
 * veniva scartata e il clic non faceva nulla; l'esito va nella pila degli
 * avvisi delle macchine, con il nome della macchina e il file.
 */
async function openHere(project: Project, laneId: string, file: string, open: () => void, enter: CopyEnter): Promise<void> {
	try {
		await enter(project.id, laneId);
		// Il passaggio puo' fermarsi (chat da spostare, conflitto, prenotazione):
		// la scheda dello spostamento dice gia' perche', e aprire il file su una
		// copia che non e' quella a video non vorrebbe dire nulla.
		if (projectStore.activeId !== project.id) return;
		open();
	} catch (error) {
		machineAlertFeed.announce(
			m.open_items_failed({
				name: machineName(project.machineId),
				file,
				// R-MI-79: un codice del collegamento diventa una frase con il
				// nome della macchina, invece del testo inglese del backend.
				reason: error instanceof BackendRouteError
					? routeErrorText(error)
					: linkErrorText(error, machineName(project.machineId))
			}),
			'error'
		);
	}
}

/** Apre qui il file che è aperto nell'editor di un'altra macchina. */
export async function openRemoteFile(
	project: Project,
	lane: OpenItemsLane,
	filePath: string,
	enter: CopyEnter
): Promise<void> {
	trackUsage('file_open', { detail: 'other_machine' });
	await openHere(project, lane.laneId, filePath, () => {
		projectStore.openFile(project.id, filePath);
		laneSurfaceStore.activateSurface(project.id, lane.laneId, null);
	}, enter);
}

/**
 * Apre qui l'anteprima che è aperta su un'altra macchina. Il file si legge
 * là (il percorso è relativo al progetto) e la pagina la serve il server di
 * anteprima di questa macchina: nessun URL loopback attraversa il canale.
 */
export async function openRemotePreview(
	project: Project,
	lane: OpenItemsLane,
	filePath: string,
	enter: CopyEnter
): Promise<void> {
	trackUsage('preview_open', { detail: 'other_machine' });
	await openHere(project, lane.laneId, filePath, () =>
		laneSurfaceStore.setLanePreview(project.id, lane.laneId, filePath, {
			origin: project.machineId ?? null
		}), enter
	);
}
