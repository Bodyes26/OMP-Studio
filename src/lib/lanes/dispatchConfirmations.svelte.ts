/**
 * Gestione delle richieste di conferma per l'avvio dei task (Gate R48).
 *
 * Unica sorgente di verita' condivisa tra i dialoghi desktop (LaneDispatchDialog,
 * LaneProfileDialog) e il controllo remoto (RemoteProject.dispatchConfirmations).
 * Rispondere su una superficie chiude immediatamente la conferma anche sull'altra.
 */

import type { RemoteDispatchConfirmation } from '$remote-protocol';
import type { ProjectProfileReview } from '#lib/lanes/laneProfile.ts';

export interface ConcurrencyPrompt {
	id: string;
	projectId: string;
	taskId: string;
	taskTitle: string;
	forceLane: { laneId: string; title: string } | null;
	follow: boolean;
	/**
	 * L'avvio che ha aperto la conferma arriva dal collegamento (R-MI-75): la
	 * risposta deve restare ancorata qui, o la conferma rimbalza al peer.
	 */
	anchorHere?: boolean;
}

export interface ProfilePrompt {
	id: string;
	projectId: string;
	taskId: string;
	taskTitle: string;
	review: ProjectProfileReview;
	follow: boolean;
	/** Come `ConcurrencyPrompt.anchorHere` (R-MI-75). */
	anchorHere?: boolean;
}

class DispatchConfirmationsStore {
	concurrencyPrompt = $state<ConcurrencyPrompt | null>(null);
	profilePrompt = $state<ProfilePrompt | null>(null);

	setConcurrency(prompt: ConcurrencyPrompt): void {
		this.concurrencyPrompt = prompt;
	}

	clearConcurrency(): void {
		this.concurrencyPrompt = null;
	}

	setProfile(prompt: ProfilePrompt): void {
		this.profilePrompt = prompt;
	}

	clearProfile(): void {
		this.profilePrompt = null;
	}

	clearConfirmation(confirmationId: string): boolean {
		if (this.concurrencyPrompt?.id === confirmationId) {
			this.concurrencyPrompt = null;
			return true;
		}
		if (this.profilePrompt?.id === confirmationId) {
			this.profilePrompt = null;
			return true;
		}
		return false;
	}

	findConfirmation(confirmationId: string):
		| { kind: 'local_files'; prompt: ProfilePrompt }
		| null {
		if (this.profilePrompt?.id === confirmationId) {
			return { kind: 'local_files', prompt: this.profilePrompt };
		}
		return null;
	}

	getConfirmationsForProject(projectId: string): RemoteDispatchConfirmation[] {
		const result: RemoteDispatchConfirmation[] = [];
		// Nessuna conferma «agenti simultanei»: l'host pubblica solo i file
		// locali del worktree (RAM-002).
		if (this.profilePrompt && this.profilePrompt.projectId === projectId) {
			result.push({
				id: this.profilePrompt.id,
				kind: 'local_files',
				taskId: this.profilePrompt.taskId,
				taskTitle: this.profilePrompt.taskTitle,
				files: this.profilePrompt.review.pendingCandidates.map((candidate) => ({
					path: candidate.relativePath,
					category: candidate.rule,
					bytes: typeof candidate.bytes === 'number' ? candidate.bytes : null,
					suggested: true
				}))
			});
		}
		return result;
	}
}

export const dispatchConfirmationsStore = new DispatchConfirmationsStore();
