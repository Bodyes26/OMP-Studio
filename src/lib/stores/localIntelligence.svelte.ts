import { invoke } from '#lib/backend/ipc.ts';
import { IS_MAC } from '#lib/utils/platform.ts';

export type LocalMode = 'omp' | 'auto' | 'local';
const KEY = 'studio.localIntelligence';

// Preferenza di questa macchina, mai nello store condiviso con le altre postazioni.
function savedMode(): LocalMode {
	if (!IS_MAC || typeof window === 'undefined') return 'omp';
	try {
		const mode = localStorage.getItem(KEY);
		return mode === 'local' || mode === 'auto' ? mode : 'omp';
	} catch {
		// Se non possiamo leggere una possibile scelta Solo locale, non inviare la bozza.
		return 'local';
	}
}

type LocalRequest = {
	kind: 'git' | 'lab' | 'title' | 'merged' | 'classify' | 'rewrite';
	prompt: string;
	jobId?: string;
	level?: string;
	existingNames?: string[];
};

class LocalIntelligence {
	available = $state(false);
	mode = $state<LocalMode>(savedMode());

	constructor() {
		if (!IS_MAC || typeof window === 'undefined') return;
		window.addEventListener('storage', (event) => {
			if (event.key === KEY || event.key === null) this.mode = savedMode();
		});
		if (this.mode !== 'omp') void this.refresh();
	}

	async refresh(): Promise<void> {
		if (!IS_MAC) return;
		this.available = await invoke<boolean>('local_model_available').catch(() => false);
	}

	async setMode(mode: LocalMode): Promise<void> {
		if (!this.available && mode !== 'omp') return;
		localStorage.setItem(KEY, mode);
		this.mode = mode;
	}

	// undefined autorizza il percorso omp; null termina senza generazione.
	async generate(request: LocalRequest): Promise<string | null | undefined> {
		const mode = this.mode;
		if (mode === 'omp') return undefined;
		try {
			const output = await invoke<string | null>('generate_local_text', request);
			if (output) return output;
		} catch (error) {
			if (String(error).includes('cancelled')) throw error;
		}
		return mode === 'auto' && this.mode !== 'local' ? undefined : null;
	}
}

export const localIntelligence = new LocalIntelligence();
