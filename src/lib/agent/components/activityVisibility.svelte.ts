/**
 * Documento a schermo, per i cronometri della chat: con la finestra nascosta o
 * ridotta a icona nessuno li guarda. Un solo ascoltatore per modulo; la corsia
 * nascosta la dice `chatOnScreen` (PERF-020).
 */
let shown = $state(typeof document === 'undefined' || document.visibilityState === 'visible');

if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', () => {
		shown = document.visibilityState === 'visible';
	});
}

export function documentVisible(): boolean {
	return shown;
}
