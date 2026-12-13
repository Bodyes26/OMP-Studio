/**
 * Scritture del ruolo `free` in fila indiana.
 *
 * Ogni modifica e' immediata (niente pulsante Salva) e il comando riceve
 * l'oggetto impostazioni intero. Due interruttori premuti in rapida successione
 * partirebbero con la stessa vista di partenza e il secondo cancellerebbe il
 * primo: qui la modifica calcola il patch quando tocca a lei, sulla vista gia'
 * aggiornata dal backend.
 */
import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
import type { FreeModelsSettings, FreeModelsView } from '#lib/freeModels/types.ts';

let tail: Promise<unknown> = Promise.resolve();

/** Ogni comando sul ruolo `free` passa di qui: uno alla volta, in ordine di clic. */
export function queueFreeAction<T>(task: () => Promise<T | null>): Promise<T | null> {
	// Un errore chiude l'operazione con `null` ma non ferma la fila: le
	// operazioni successive devono poter partire.
	const run = tail.then(task, task).catch(() => null);
	tail = run;
	return run;
}

export function mutateSettings(
	compute: (current: FreeModelsSettings) => Partial<FreeModelsSettings>
): Promise<FreeModelsView | null> {
	return queueFreeAction(() => {
		const current = freeModelsStore.settings;
		if (!current) return Promise.resolve(null);
		const view = await freeModelsStore.setSettings(compute(current));
		if (!view) {
			// Lo store aggiorna la vista in modo ottimistico: se il backend rifiuta,
			// rileggere lo stato rimette gli interruttori dove sono davvero.
			const failure = freeModelsStore.error;
			await freeModelsStore.load();
			if (failure) freeModelsStore.error = failure;
		}
		return view;
	});
}

/** Pin in coda all'ordine scelto; toglierlo lo lascia decidere al punteggio. */
export function togglePinned(selector: string): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		pinned: current.pinned.includes(selector)
			? current.pinned.filter((item) => item !== selector)
			: [...current.pinned, selector]
	}));
}

export function toggleExcludedModel(selector: string): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		excludedModels: current.excludedModels.includes(selector)
			? current.excludedModels.filter((item) => item !== selector)
			: [...current.excludedModels, selector]
	}));
}

/** Lo stato voluto arriva dall'interruttore, non da un «inverti»: due clic rapidi restano due stati. */
export function setSubagent(agent: string, enabled: boolean): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		subagentOverrides: enabled
			? [...current.subagentOverrides.filter((item) => item !== agent), agent]
			: current.subagentOverrides.filter((item) => item !== agent)
	}));
}

export function setConfirmedFreeAccount(
	provider: string,
	confirmed: boolean
): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		confirmedFreeAccounts: confirmed
			? [...current.confirmedFreeAccounts.filter((item) => item !== provider), provider]
			: current.confirmedFreeAccounts.filter((item) => item !== provider)
	}));
}

export function addExcludedProject(path: string): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		excludedProjects: current.excludedProjects.includes(path)
			? current.excludedProjects
			: [...current.excludedProjects, path]
	}));
}

export function removeExcludedProject(path: string): Promise<FreeModelsView | null> {
	return mutateSettings((current) => ({
		excludedProjects: current.excludedProjects.filter((item) => item !== path)
	}));
}

