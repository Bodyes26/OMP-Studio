// Cattura schermo lato frontend (CMP-049).
//
// Il backend nativo produce un PNG (dal sistema o da GDI) e lo consegna qui:
// questa API lo trasforma in `File`, lo recapita al composer che ha il fuoco
// (o all'ultimo che l'ha avuto) con l'evento `studio-capture` e non invia mai
// nulla da solo. La scorciatoia globale puo' arrivare anche mentre Studio e'
// in secondo piano: il backend riporta la finestra in primo piano prima di
// emettere l'evento, cosi' il composer ricorda comunque dove stava scrivendo.

import { invoke, isTauri, listen } from '#lib/backend/ipc.ts';
import { settingsStore, type CaptureSettings } from '#lib/stores/settings.svelte.ts';
import {
	CAPTURE_MODES,
	type CaptureMode
} from '#lib/shortcuts/captureShortcut.ts';

export { CAPTURE_MODES, type CaptureMode };

/** Evento finestra consegnato al composer: `detail` e' il `File` catturato. */
export const CAPTURE_EVENT = 'studio-capture';
/** Evento finestra per un errore di cattura non annullato dall'utente. */
export const CAPTURE_ERROR_EVENT = 'studio-capture-error';

const BACKEND_CAPTURED_EVENT = 'capture://captured';
const BACKEND_ERROR_EVENT = 'capture://error';

export interface CapturePayload {
	name: string;
	mime: string;
	dataBase64: string;
}

export interface CaptureErrorPayload {
	message: string;
	cancelled: boolean;
}

export interface CaptureShortcutResult {
	ok: boolean;
	error?: string;
}

let initialized = false;
let backendListeners: Promise<void> | null = null;
let focusedComposer: HTMLElement | null = null;
let pendingCaptureTarget: HTMLElement | null = null;
let lastAppliedSignature = '';

function composerRootFor(target: EventTarget | null): HTMLElement | null {
	if (!target || typeof (target as Element).closest !== 'function') return null;
	const root = (target as Element).closest('.composer-shell');
	return root && typeof (root as HTMLElement).focus === 'function' ? (root as HTMLElement) : null;
}

function isConnected(element: HTMLElement): boolean {
	return element.isConnected !== false;
}

function resolveVisibleComposer(): HTMLElement | null {
	if (typeof document === 'undefined') return null;
	const roots = document.querySelectorAll<HTMLElement>('.composer-shell');
	for (const root of roots) {
		if (root.isConnected === false) continue;
		const rects = root.getClientRects?.();
		const visible = rects ? rects.length > 0 : root.offsetParent !== null;
		if (visible) return root;
	}
	return null;
}

/** Radice del composer che deve ricevere la prossima cattura. */
export function captureTargetRoot(): HTMLElement | null {
	if (pendingCaptureTarget) return pendingCaptureTarget;
	if (focusedComposer && isConnected(focusedComposer)) return focusedComposer;
	const visible = resolveVisibleComposer();
	if (visible) focusedComposer = visible;
	return visible;
}

/**
 * Vero solo per il composer di destinazione. Il listener `studio-capture` di
 * ogni istanza di Composer usa questo controllo perche' l'evento e' su
 * `window`, mentre la cattura appartiene a un solo campo. Senza DOM (test) o
 * senza un composer ricordato non ostacola chi ascolta.
 */
export function isCaptureTarget(root: HTMLElement | null | undefined): boolean {
	if (!root) return false;
	const active = pendingCaptureTarget ?? focusedComposer ?? resolveVisibleComposer();
	if (active === null) return true;
	return active === root || active.contains(root) || root.contains(active);
}

/** Registra esplicitamente il composer focalizzato (opzionale: il focusin basta). */
export function markCaptureComposerFocus(root: HTMLElement | null): void {
	if (root && isConnected(root)) focusedComposer = root;
}

function handleFocusIn(event: FocusEvent): void {
	const root = composerRootFor(event.target);
	if (root) focusedComposer = root;
}

function base64ToBytes(dataBase64: string): Uint8Array {
	const binary = atob(dataBase64);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) {
		bytes[index] = binary.charCodeAt(index);
	}
	return bytes;
}

/** Costruisce il `File` dal payload del backend; separato per i test. */
export function fileFromCapturePayload(payload: CapturePayload): File {
	if (!payload || typeof payload.dataBase64 !== 'string' || !payload.dataBase64) {
		throw new Error('Capture payload is empty');
	}
	const bytes = base64ToBytes(payload.dataBase64);
	const name = typeof payload.name === 'string' && payload.name.trim()
		? payload.name
		: 'capture.png';
	const mime = typeof payload.mime === 'string' && payload.mime.trim()
		? payload.mime
		: 'image/png';
	return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: mime, lastModified: Date.now() });
}

function focusCaptureComposer(target: HTMLElement | null): void {
	if (!target) return;
	const editable = target.querySelector<HTMLElement>('.composer-editable') ?? target;
	try {
		editable.focus({ preventScroll: true });
	} catch {
		// Il composer puo' essere smontato fra la cattura e il fuoco.
	}
}

/**
 * Consegna il `File` al composer attivo. L'evento parte da `window` come
 * previsto dal contratto condiviso; il bersaglio e' esposto tramite
 * `isCaptureTarget` e viene messo a fuoco prima del dispatch.
 */
export function deliverCaptureFile(file: File): HTMLElement | null {
	const target = captureTargetRoot();
	focusCaptureComposer(target);
	pendingCaptureTarget = target;
	try {
		if (typeof window !== 'undefined') {
			window.dispatchEvent(new CustomEvent<File>(CAPTURE_EVENT, { detail: file }));
		}
	} finally {
		pendingCaptureTarget = null;
	}
	return target;
}

function deliverCapturePayload(payload: CapturePayload): void {
	try {
		deliverCaptureFile(fileFromCapturePayload(payload));
	} catch (error) {
		dispatchCaptureError(error instanceof Error ? error.message : String(error));
	}
}

function dispatchCaptureError(message: string): void {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent<string>(CAPTURE_ERROR_EVENT, { detail: message }));
}

function errorText(error: unknown): string {
	if (typeof error === 'string') return error;
	if (error instanceof Error) return error.message;
	try {
		return JSON.stringify(error);
	} catch {
		return String(error);
	}
}

async function attachBackendListeners(): Promise<void> {
	if (backendListeners || !isTauri()) return backendListeners ?? Promise.resolve();
	backendListeners = (async () => {
		try {
			await listen<CapturePayload>(BACKEND_CAPTURED_EVENT, (event) => {
				deliverCapturePayload(event.payload);
			});
			await listen<CaptureErrorPayload>(BACKEND_ERROR_EVENT, (event) => {
				const payload = event.payload;
				if (!payload || payload.cancelled) return;
				dispatchCaptureError(errorText(payload.message || 'Capture failed'));
			});
		} catch (error) {
			backendListeners = null;
			throw error;
		}
	})().catch(() => {
		// Fuori dall'app desktop (anteprima) non ci sono eventi Tauri da ascoltare.
	});
	return backendListeners;
}

/**
 * Applica la scorciatoia e il modo predefinito al backend. Le chiamate sono
 * serializzate: un cambio rapido nelle impostazioni non deve registrare la
 * scorciatoia vecchia dopo la nuova.
 */
let applyChain: Promise<CaptureShortcutResult> = Promise.resolve({ ok: true });

export function applyCaptureSettings(settings: CaptureSettings): Promise<CaptureShortcutResult> {
	const signature = `${settings.enabled ? '1' : '0'}|${settings.shortcut}|${settings.defaultMode}`;
	if (signature === lastAppliedSignature) return Promise.resolve({ ok: true });
	lastAppliedSignature = signature;

	const run = async (): Promise<CaptureShortcutResult> => {
		if (!isTauri()) return { ok: true };
		try {
			await invoke('capture_set_shortcut', {
				shortcut: settings.enabled ? settings.shortcut : null,
				mode: settings.defaultMode
			});
			return { ok: true };
		} catch (error) {
			// Lascia riprovare dopo un conflitto o un backend non ancora pronto.
			lastAppliedSignature = '';
			return { ok: false, error: errorText(error) };
		}
	};
	applyChain = applyChain.then(run, run);
	return applyChain;
}

/**
 * Chiede una cattura. Per Studio e per le catture immediate il `File` viene
 * consegnato prima che la promessa si risolva; su Windows la selezione di
 * area/finestra arriva con l'evento backend `capture://captured`.
 */
export async function requestCapture(mode: CaptureMode): Promise<void> {
	initCapture();
	const payload = await invoke<CapturePayload | null>('capture_request', { mode });
	if (payload) deliverCapturePayload(payload);
}

/** Avvia ascoltatori, tracciamento del fuoco e sincronizzazione della scorciatoia. */
export function initCapture(): void {
	if (initialized) return;
	initialized = true;
	if (typeof document !== 'undefined') {
		document.addEventListener('focusin', handleFocusIn, true);
	}
	settingsStore.registerCaptureSync((settings) => applyCaptureSettings(settings));
	void attachBackendListeners();
}
