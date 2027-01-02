// La scorciatoia globale della Companion vive nel backend, che la registra
// all'avvio: qui c'e' solo la copia che le Impostazioni mostrano.
import { invoke } from '#lib/backend/ipc.ts';

interface CompanionShortcutState {
	/** `null` se nessuna combinazione si e' potuta registrare. */
	active: string | null;
	custom: boolean;
}

class CompanionShortcutStore {
	active = $state<string | null>(null);
	custom = $state(false);

	async load(): Promise<void> {
		try {
			this.apply(await invoke<CompanionShortcutState>('get_companion_shortcut'));
		} catch (error) {
			console.warn('Lettura della scorciatoia Companion non riuscita:', error);
		}
	}

	/** `null` torna alla predefinita. Se fallisce resta attiva la precedente. */
	async set(shortcut: string | null): Promise<boolean> {
		try {
			this.apply(await invoke<CompanionShortcutState>('set_companion_shortcut', { shortcut }));
			return true;
		} catch (error) {
			console.warn('Registrazione della scorciatoia Companion non riuscita:', error);
			return false;
		}
	}

	private apply(state: CompanionShortcutState): void {
		this.active = state.active;
		this.custom = state.custom;
	}
}

export const companionShortcut = new CompanionShortcutStore();
