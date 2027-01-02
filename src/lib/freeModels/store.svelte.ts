/**
 * Stato condiviso del ruolo `free`: la sezione delle impostazioni e il passo del
 * setup leggono e scrivono lo stesso stato (FREE-031, FREE-032).
 */
import { invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import { getLocale } from '#lib/paraglide/runtime.js';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import {
	FREE_MODELS_CHANGED_EVENT,
	type FreeModelsChanged,
	type FreeModelsSettings,
	type FreeModelsView,
	type Localized,
	type PoolChange
} from './types.ts';

/** Testo nella lingua dell'interfaccia, con l'altra lingua come ripiego. */
export function localized(text: Localized | null | undefined): string {
	if (!text) return '';
	const italian = getLocale().startsWith('it');
	return (italian ? text.it || text.en : text.en || text.it) ?? '';
}

type ChangeListener = (added: PoolChange[], removed: PoolChange[]) => void;

class FreeModelsStore {
	#view = $state<FreeModelsView | null>(null);
	loading = $state(false);
	busy = $state(false);
	error = $state<string | null>(null);

	#unlisten: UnlistenFn | null = null;
	#listening: Promise<void> | null = null;
	#changeListeners = new Set<ChangeListener>();

	get view(): FreeModelsView | null {
		return this.#view;
	}

	set view(value: FreeModelsView | null) {
		this.#view = value;
		modelSettingsStore.setFreeRoleManaged(value?.managed ?? null);
	}

	get settings(): FreeModelsSettings | null {
		return this.view?.settings ?? null;
	}

	/** Ascolta gli aggiornamenti del backend; una sola volta per finestra. */
	ensureListening(): Promise<void> {
		this.#listening ??= listen<FreeModelsChanged>(FREE_MODELS_CHANGED_EVENT, (event) => {
			this.view = event.payload.view;
			void modelSettingsStore.realignAfterFreeAction();
			const { added, removed } = event.payload;
			if (added.length > 0 || removed.length > 0) {
				for (const listener of this.#changeListeners) listener(added, removed);
			}
		}).then((unlisten) => {
			this.#unlisten = unlisten;
		});
		return this.#listening;
	}

	/** Modelli entrati o usciti dal pool (FREE-011). */
	onPoolChange(listener: ChangeListener): () => void {
		this.#changeListeners.add(listener);
		return () => this.#changeListeners.delete(listener);
	}

	async #run(task: () => Promise<FreeModelsView>): Promise<FreeModelsView | null> {
		this.busy = true;
		this.error = null;
		try {
			const view = await task();
			this.view = view;
			await modelSettingsStore.realignAfterFreeAction();
			return view;
		} catch (error) {
			this.error = String(error);
			return null;
		} finally {
			this.busy = false;
		}
	}

	async load(): Promise<void> {
		void this.ensureListening();
		this.loading = true;
		this.error = null;
		try {
			this.view = await invoke<FreeModelsView>('free_models_state');
		} catch (error) {
			this.error = String(error);
		} finally {
			this.loading = false;
		}
	}

	refresh(force = false) {
		return this.#run(() => invoke<FreeModelsView>('free_models_refresh', { force }));
	}

	probe(selector: string) {
		return this.#run(() => invoke<FreeModelsView>('free_models_probe', { selector }));
	}

	setSettings(patch: Partial<FreeModelsSettings>) {
		const current = this.view?.settings;
		if (!current) return Promise.resolve(null);
		const settings: FreeModelsSettings = { ...current, ...patch };
		if (this.view) this.view = { ...this.view, settings };
		return this.#run(() => invoke<FreeModelsView>('free_models_set_settings', { settings }));
	}

	/** Ordine manuale dei modelli; vuoto torna a quello di Studio. */
	setOrder(order: string[]) {
		if (this.view) this.view = { ...this.view, settings: { ...this.view.settings, order } };
		return this.#run(() => invoke<FreeModelsView>('free_models_set_order', { order }));
	}

	/** `provider` e' l'id di omp (`openrouter`), come `FreeModelRow.provider`. */
	isProviderExcluded(provider: string): boolean {
		return this.settings?.excludedProviders.includes(provider) ?? false;
	}

	setProviderExcluded(provider: string, excluded: boolean) {
		const settings = this.view?.settings;
		if (this.view && settings) {
			const others = settings.excludedProviders.filter((item) => item !== provider);
			const excludedProviders = excluded ? [...others, provider] : others;
			this.view = { ...this.view, settings: { ...settings, excludedProviders } };
		}
		return this.#run(() =>
			invoke<FreeModelsView>('free_models_set_provider_excluded', { provider, excluded })
		);
	}

	setEnabled(enabled: boolean) {
		return this.setSettings({ enabled });
	}

	resolveConflict(overwrite: boolean) {
		return this.#run(() => invoke<FreeModelsView>('free_models_resolve_conflict', { overwrite }));
	}

	enableProvider(provider: string) {
		return this.#run(() => invoke<FreeModelsView>('free_models_enable_provider', { provider }));
	}

	connectProvider(providerId: string, apiKey?: string | null) {
		return this.#run(() =>
			invoke<FreeModelsView>('free_models_connect_provider', { providerId, apiKey: apiKey ?? null })
		);
	}

	disconnectProvider(providerId: string) {
		return this.#run(() => invoke<FreeModelsView>('free_models_disconnect_provider', { providerId }));
	}

	dispose(): void {
		this.#unlisten?.();
		this.#unlisten = null;
		this.#listening = null;
	}
}

export const freeModelsStore = new FreeModelsStore();
