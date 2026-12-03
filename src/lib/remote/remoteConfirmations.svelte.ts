/**
 * Conferme di avvio delle altre macchine, visibili e rispondibili da questa
 * finestra (R-MI-78, F5).
 *
 * Prima leggeva lo snapshot solo la PWA: qui la stessa verita' arriva a
 * `LaneDispatchDialog`/`LaneProfileDialog`. Lo store non tiene una copia
 * propria: le voci derivano dallo snapshot dell'host, quindi rispondere altrove
 * (telefono o l'altra finestra) chiude il dialogo anche qui senza comandi.
 */

import type { RemoteDispatchAnswer, RemoteDispatchOutcome } from '$remote-protocol';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import {
	collectRemoteConfirmations,
	confirmationForTask,
	respondDispatchCommand,
	type RemoteConfirmationEntry
} from './remoteConfirmations.ts';

class RemoteConfirmationsStore {
	/** Tutte le conferme in sospeso, per macchina e progetto. */
	entries = $derived.by(() => collectRemoteConfirmations(
		linkStore.hosts,
		// Nome scelto dall'utente, non l'id del collegamento.
		(machineId) => linkStore.machineFor(machineId)?.name ?? machineId,
		// La copia in barra del progetto pubblicato: `null` se e' nascosta o chiusa.
		(machineId, hostProjectId) => projectStore.projects.find(
			(project) => project.machineId === machineId && project.hostProjectId === hostProjectId
		)?.id ?? null
	));

	/**
	 * La conferma aperta in questa finestra. Si tiene l'id, non la voce: se
	 * l'host la ritira il dialogo sparisce, e un esito `confirm` puo' aprire
	 * subito la domanda successiva.
	 */
	private openedId = $state<string | null>(null);
	/**
	 * Una risposta e' in volo: un secondo clic non ne manda un'altra e i
	 * pulsanti del dialogo lo mostrano (R-MI-88).
	 */
	responding = $state(false);

	active = $derived(
		(this.openedId ? this.entries.find((entry) => entry.confirmation.id === this.openedId) : undefined) ?? null
	);

	/** Il chip della riga di coda ha aperto questa conferma. */
	open(entry: RemoteConfirmationEntry): void {
		this.openedId = entry.confirmation.id;
	}

	/**
	 * Apre la conferma che l'host ha appena annunciato in un esito `confirm`,
	 * anche se la snapshot che la porta non e' ancora arrivata: `active` la
	 * trova al primo riepilogo.
	 */
	openById(confirmationId: string): void {
		this.openedId = confirmationId;
	}

	/** La conferma che riguarda il task di questa riga. */
	forTask(machineId: string, taskId: string): RemoteConfirmationEntry | null {
		return confirmationForTask(this.entries, machineId, taskId);
	}

	/**
	 * Risponde qui per conto della finestra. L'esito puo' essere un avvio, una
	 * seconda conferma (il worktree chiede a sua volta i file locali) o —
	 * sull'annullamento — niente. Un errore lascia la domanda aperta: si puo'
	 * riprovare, e la snapshot la ritira quando viene risposta altrove.
	 */
	async respond(answer: RemoteDispatchAnswer): Promise<RemoteDispatchOutcome | undefined> {
		const entry = this.active;
		if (!entry || this.responding) return undefined;
		this.responding = true;
		try {
			const outcome = await linkStore.command<RemoteDispatchOutcome | undefined>(
				entry.machineId,
				respondDispatchCommand(entry.hostProjectId, entry.confirmation.id, answer)
			);
			this.openedId = outcome?.status === 'confirm' ? outcome.confirmationId : null;
			return outcome;
		} finally {
			this.responding = false;
		}
	}
}

export const remoteConfirmations = new RemoteConfirmationsStore();
