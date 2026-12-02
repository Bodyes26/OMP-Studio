// Stato osservabile delle creazioni avviate dal menu «+» della riga corsie.
//
// Prima di questo store la creazione viveva solo dentro il menu: chiuso il menu
// non restava traccia, e un errore arrivava da una finestra del sistema senza
// il contesto che l'aveva provocato (COM-010). Qui la creazione e' una voce
// della riga corsie: scheda in attesa con lo spinner, poi scheda rossa con il
// motivo e «Riprova»/«Scarta» nel popover ancorato.
//
// Il tentativo e' lo stesso per l'avvio e per la ripetizione: la scheda non
// ricrea nulla di diverso da quello che l'utente aveva chiesto.

export type LaneCreationKind = 'lane' | 'prototype';

export interface LaneCreation {
	id: string;
	projectId: string;
	kind: LaneCreationKind;
	/** Testo della scheda mentre la creazione gira (prototipo o macchina). */
	label: string;
	status: 'pending' | 'error';
	error: string | null;
	/** Cosa fare al primo tentativo e a ogni «Riprova». */
	run: () => Promise<void>;
}

let nextCreationId = 0;

class LaneCreations {
	items = $state<LaneCreation[]>([]);

	forProject(projectId: string): LaneCreation[] {
		return this.items.filter((item) => item.projectId === projectId);
	}

	/** Avvia subito: la scheda compare prima che la creazione sia finita. */
	start(input: {
		projectId: string;
		kind: LaneCreationKind;
		label: string;
		run: () => Promise<void>;
	}): string {
		const id = `lane-creation-${++nextCreationId}`;
		this.items = [
			...this.items,
			{
				id,
				projectId: input.projectId,
				kind: input.kind,
				label: input.label,
				status: 'pending',
				error: null,
				run: input.run
			}
		];
		void this.attempt(id);
		return id;
	}

	/**
	 * Ripetizione esplicita dal popover: l'errore torna al chiamante perche'
	 * `AnchoredConfirm` lo mostri dentro di se', con un nuovo «Riprova».
	 */
	async retry(id: string): Promise<void> {
		if (!(await this.attempt(id))) {
			const failed = this.items.find((item) => item.id === id);
			throw new Error(failed?.error ?? '');
		}
	}

	discard(id: string): void {
		this.items = this.items.filter((item) => item.id !== id);
	}

	/**
	 * Legge la voce dall'array (proxied) prima di mutarla: mutare l'oggetto
	 * passato a `start` non farebbe scattare la reattivita' della scheda.
	 * `false` = la creazione e' fallita e l'errore e' gia' sulla voce.
	 */
	private async attempt(id: string): Promise<boolean> {
		const creation = this.items.find((item) => item.id === id);
		if (!creation) return true;
		creation.status = 'pending';
		creation.error = null;
		try {
			await creation.run();
			this.discard(id);
			return true;
		} catch (error) {
			creation.status = 'error';
			creation.error = error instanceof Error ? error.message : String(error ?? '');
			return false;
		}
	}
}

export const laneCreations = new LaneCreations();
