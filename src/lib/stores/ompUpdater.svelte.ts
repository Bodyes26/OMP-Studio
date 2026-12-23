import { invoke, routeErrorText } from '#lib/backend/ipc.ts';
import { compareOmpVersions } from '#lib/backend/peerUpdateRules.ts';
import { ompChangelogStore } from './ompChangelog.svelte.ts';
import { ompVersionStore } from './ompVersion.svelte.ts';

/**
 * Aggiornamento di omp su questa macchina (AGG-001). `omp update` non dichiara
 * un avanzamento e non si interrompe: qui esistono solo «in corso» e l'esito.
 */
class OmpUpdaterStore {
	latest = $state<string | null>(null);
	checking = $state(false);
	installing = $state(false);
	/** Installato su disco: i processi aperti usano ancora la versione vecchia. */
	restartNeeded = $state(false);
	error = $state<string | null>(null);
	/** Versione minima che Studio richiede, quando quella installata e' piu' vecchia. */
	required = $state<string | null>(null);

	get hasUpdate(): boolean {
		return this.latest !== null && compareOmpVersions(ompVersionStore.current, this.latest) < 0;
	}

	/** Con `silent` un errore di rete non si mostra: e' il controllo periodico. */
	async check(silent = true): Promise<void> {
		if (this.checking || this.installing) return;
		this.checking = true;
		if (!silent) this.error = null;
		try {
			const result = await invoke<{ has_update: boolean; current_version: string; latest_version: string }>('check_omp_update');
			if (result.current_version && result.current_version !== 'unknown') ompVersionStore.set(result.current_version);
			this.latest = result.has_update ? result.latest_version : null;
		} catch (reason) {
			if (!silent) this.error = routeErrorText(reason);
		} finally {
			this.checking = false;
		}
	}

	async install(): Promise<void> {
		if (this.installing) return;
		this.installing = true;
		this.error = null;
		try {
			await invoke('run_omp_update');
			await ompVersionStore.refresh();
			void ompChangelogStore.checkStatus(true);
			this.latest = null;
			this.required = null;
			this.restartNeeded = true;
		} catch (reason) {
			this.error = routeErrorText(reason);
		} finally {
			this.installing = false;
		}
	}
}

export const ompUpdater = new OmpUpdaterStore();
