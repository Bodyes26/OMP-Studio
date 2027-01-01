// Canale fra la pagina di Studio e un palco (PERF-030, `src-tauri/src/stage.rs`).
//
// Il palco e' un'altra WebView: non condivide memoria con la pagina. Ogni palco
// ha eventi col proprio nome, cosi' chi non li ascolta non riceve nulla.
import { emit, invoke, isTauri, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import { IS_MAC } from '#lib/utils/platform.ts';
import { CLICK_GRACE_MS, KeyboardClaim } from './keyboard.ts';

/** Rust ha rifiutato un palco (interruttore `perfLegacy.stage`): non si riprova a ogni scheda. */
let refused = false;

export function refuseStages(): void {
	refused = true;
}

/** Vero dove vale la pena aprire un palco; altrove il contenuto resta nella pagina. */
export function stagesAvailable(): boolean {
	return IS_MAC && isTauri() && !refused;
}

/** `props`, `live`: verso il palco. Gli altri: verso la pagina di Studio. */
export type StageChannel = 'props' | 'live' | 'ready' | 'call' | 'key' | 'focus' | 'invite' | 'message' | 'load' | 'post';

const eventName = (label: string, channel: StageChannel) => `${label}:${channel}`;

export function sendStage(label: string, channel: StageChannel, payload: unknown = null): void {
	// Un palco appena chiuso non ascolta piu': non e' un errore da mostrare.
	void emit(eventName(label, channel), payload).catch(() => {});
}

/** Ascolta un canale; la funzione restituita smette anche se l'ascolto e' ancora in corso. */
export function onStage<T>(label: string, channel: StageChannel, handle: (payload: T) => void): () => void {
	let stopped = false;
	let stop: UnlistenFn | null = null;
	void listen<T>(eventName(label, channel), (event) => {
		if (!stopped) handle(event.payload);
	}).then(
		(unlisten) => {
			if (stopped) unlisten();
			else stop = unlisten;
		},
		() => {}
	);
	return () => {
		stopped = true;
		stop?.();
	};
}

/** I tasti che nel palco non ha usato nessuno: le scorciatoie di Studio valgono anche li'. */
export interface StageKey {
	key: string;
	code: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	up: boolean;
}

const FUNCTION_KEY = /^F\d{1,2}$/;

/** Solo combinazioni e tasti di servizio: il testo scritto in una tavola resta li'. */
export function forwardsKey(event: KeyboardEvent): boolean {
	if (event.defaultPrevented || event.isComposing) return false;
	if (event.type === 'keyup') return ['Control', 'Meta', 'Alt', 'Shift'].includes(event.key);
	return event.ctrlKey || event.metaKey || event.altKey || event.key === 'Escape' || FUNCTION_KEY.test(event.key);
}

/** Un clic dentro un iframe non avvisa la pagina che lo ospita: lo si nota cosi'. */
const FOCUS_CHECK_MS = 400;

/** Dal palco: inoltra le scorciatoie e dice quando la tastiera entra o esce. */
export function shareInput(label: string): () => void {
	const claim = new KeyboardClaim();
	let reported = false;
	let settling: ReturnType<typeof setTimeout> | undefined;
	const allow = () => claim.allow(performance.now());
	const report = (value: boolean) => {
		if (value !== reported) sendStage(label, 'focus', (reported = value));
	};
	const settle = () => {
		settling = undefined;
		if (!document.hasFocus()) return;
		if (claim.keeps(performance.now())) report(true);
		else void invoke('stage_focus', { label: null }).catch(() => {});
	};
	const stopInvites = onStage<boolean>(label, 'invite', (invited) => {
		if (invited) allow();
		else claim.release();
	});
	// Il clic dentro una tavola aperta: il fuoco e' dell'iframe, e solo un clic
	// o il tasto Tab ce lo portano.
	const watch = setInterval(() => {
		if (settling) return;
		if (!document.hasFocus()) report(false);
		else if (document.activeElement?.tagName === 'IFRAME') {
			allow();
			claim.keeps(performance.now());
			report(true);
		}
	}, FOCUS_CHECK_MS);
	const key = (event: KeyboardEvent) => {
		if (!forwardsKey(event)) return;
		const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
		sendStage(label, 'key', { key, code, ctrlKey, metaKey, altKey, shiftKey, up: event.type === 'keyup' } satisfies StageKey);
	};
	const focus = () => {
		clearTimeout(settling);
		settling = setTimeout(settle, CLICK_GRACE_MS);
	};
	const blur = () => {
		if (!document.hasFocus()) report(false);
	};
	window.addEventListener('pointerdown', allow, true);
	window.addEventListener('keydown', key);
	window.addEventListener('keyup', key);
	window.addEventListener('focus', focus);
	window.addEventListener('blur', blur);
	return () => {
		clearTimeout(settling);
		clearInterval(watch);
		stopInvites();
		window.removeEventListener('pointerdown', allow, true);
		window.removeEventListener('keydown', key);
		window.removeEventListener('keyup', key);
		window.removeEventListener('focus', focus);
		window.removeEventListener('blur', blur);
	};
}

let focused: string | null = null;

/** Il fuoco e' in un palco: per Studio la finestra resta in uso. */
export function setStageFocus(label: string, value: boolean): void {
	if (value) focused = label;
	else if (focused === label) focused = null;
}

/** Come `document.hasFocus()`, contando anche i palchi della stessa finestra. */
export function studioHasFocus(): boolean {
	return focused !== null || (typeof document !== 'undefined' && document.hasFocus());
}
