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
import { m } from '#lib/paraglide/messages.js';
import { NOTICE_MS, noticeDeck } from '#lib/ui/notices.svelte.ts';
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

/** Lo store aggiorna la vista in anticipo: se il backend rifiuta, rileggere lo
 *  stato rimette i controlli dove sono davvero, senza perdere l'errore. */
async function applied(view: FreeModelsView | null): Promise<FreeModelsView | null> {
	if (!view) {
		const failure = freeModelsStore.error;
		await freeModelsStore.load();
		if (failure) freeModelsStore.error = failure;
	}
	return view;
}

export function mutateSettings(
	compute: (current: FreeModelsSettings) => Partial<FreeModelsSettings>
): Promise<FreeModelsView | null> {
	return queueFreeAction(async () => {
		const current = freeModelsStore.settings;
		if (!current) return null;
		return applied(await freeModelsStore.setSettings(compute(current)));
	});
}

function offerUndo(text: string, undo: () => void): void {
	noticeDeck.show({
		tone: 'info',
		text,
		duration: NOTICE_MS.read,
		actions: [{ label: m.home_row_undo(), run: undo, closes: true }]
	});
}

/** Modifica con «Annulla»: rimette solo i campi toccati, non le scelte fatte dopo. */
export async function changeSettings(
	message: string,
	compute: (current: FreeModelsSettings) => Partial<FreeModelsSettings>
): Promise<void> {
	let previous: Partial<FreeModelsSettings> = {};
	const view = await mutateSettings((current) => {
		const patch = compute(current);
		previous = Object.fromEntries(
			Object.keys(patch).map((key) => [key, current[key as keyof FreeModelsSettings]])
		) as Partial<FreeModelsSettings>;
		return patch;
	});
	if (view) offerUndo(message, () => void mutateSettings(() => previous));
}

const saveOrder = (order: string[]) =>
	queueFreeAction(async () => applied(await freeModelsStore.setOrder(order)));

/** Ordine dei modelli scelto a mano; vuoto torna a quello di Studio. */
export async function changeOrder(message: string, order: string[]): Promise<void> {
	const previous = freeModelsStore.settings?.order ?? [];
	if (await saveOrder(order)) offerUndo(message, () => void saveOrder(previous));
}

export function toggleExcludedModel(selector: string, name: string): Promise<void> {
	const excluded = freeModelsStore.settings?.excludedModels.includes(selector) ?? false;
	return changeSettings(
		excluded ? m.stg_free_undo_included({ name }) : m.stg_free_undo_excluded({ name }),
		(current) => ({
			excludedModels: excluded
				? current.excludedModels.filter((item) => item !== selector)
				: [...current.excludedModels.filter((item) => item !== selector), selector]
		})
	);
}

/** Toglie o rimette tutti i gratuiti di un provider, con «Annulla». */
export async function setProviderExcluded(provider: string, label: string, excluded: boolean): Promise<void> {
	const apply = (next: boolean) =>
		queueFreeAction(async () => applied(await freeModelsStore.setProviderExcluded(provider, next)));
	if (!(await apply(excluded))) return;
	offerUndo(
		excluded ? m.stg_free_undo_excluded({ name: label }) : m.stg_free_undo_included({ name: label }),
		() => void apply(!excluded)
	);
}

/** Lo stato voluto arriva dal controllo, non da un «inverti»: due clic rapidi restano due stati. */
export function setSubagent(agent: string, label: string, enabled: boolean): Promise<void> {
	return changeSettings(usageMessage(label, enabled), (current) => ({
		subagentOverrides: enabled
			? [...current.subagentOverrides.filter((item) => item !== agent), agent]
			: current.subagentOverrides.filter((item) => item !== agent)
	}));
}

export function usageMessage(name: string, free: boolean): string {
	return free ? m.stg_free_undo_uses_free({ name }) : m.stg_free_undo_uses_role({ name });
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
