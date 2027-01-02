import { invoke } from '#lib/backend/ipc.ts';

/** Famiglie a larghezza fissa installate, lette dal sistema a ogni apertura della pagina. */
export const monoFonts = $state<{ status: 'loading' | 'ready' | 'error'; names: string[] }>({
	status: 'loading',
	names: []
});

let pending: Promise<void> | null = null;

export function loadMonoFonts(): Promise<void> {
	if (pending) return pending;
	monoFonts.status = 'loading';
	pending = invoke<string[]>('list_monospace_fonts')
		.then((names) => {
			monoFonts.names = names;
			monoFonts.status = 'ready';
		})
		.catch((error: unknown) => {
			console.error('list_monospace_fonts', error);
			monoFonts.status = 'error';
		})
		.finally(() => (pending = null));
	return pending;
}
