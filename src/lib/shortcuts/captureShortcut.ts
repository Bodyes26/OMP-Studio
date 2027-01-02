// Scorciatoia globale di cattura (CMP-049): normalizzazione, lettura delle
// combinazioni dal tastierino delle impostazioni e etichette per l'interfaccia.
//
// Il backend registra l'acceleratore con `global_hotkey`, che accetta nomi
// canonici come `CommandOrControl+Shift+KeyC`. Qui si parte da cio' che
// digitano gli utenti (Ctrl, Cmd, Opzione, 4, C...) e si produce sempre la
// stessa forma, cosi' il valore salvato in `settings.json` resta valido anche
// se cambia la piattaforma.

export const CAPTURE_MODES = ['studio', 'area', 'window'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/**
 * Combinazione predefinita: quattro tasti per non sottrarre scorciatoie
 * comuni di sistema (su macOS Cmd+Shift+4 e' gia' la cattura di sistema).
 */
export const DEFAULT_CAPTURE_SHORTCUT = 'CommandOrControl+Alt+Shift+KeyC';

const MODIFIER_ORDER = ['CommandOrControl', 'control', 'super', 'alt', 'shift'] as const;
type ModifierToken = (typeof MODIFIER_ORDER)[number];

const MODIFIER_ALIASES: Record<string, ModifierToken> = {
	commandorcontrol: 'CommandOrControl',
	commandorctrl: 'CommandOrControl',
	cmdorcontrol: 'CommandOrControl',
	cmdorctrl: 'CommandOrControl',
	cmdctrl: 'CommandOrControl',
	ctrl: 'control',
	control: 'control',
	cmd: 'super',
	command: 'super',
	super: 'super',
	meta: 'super',
	win: 'super',
	alt: 'alt',
	option: 'alt',
	opt: 'alt',
	shift: 'shift'
};

const NAMED_KEYS: Record<string, string> = {
	'`': 'Backquote',
	backquote: 'Backquote',
	'\\': 'Backslash',
	backslash: 'Backslash',
	'[': 'BracketLeft',
	bracketleft: 'BracketLeft',
	']': 'BracketRight',
	bracketright: 'BracketRight',
	',': 'Comma',
	comma: 'Comma',
	'=': 'Equal',
	equal: 'Equal',
	'-': 'Minus',
	minus: 'Minus',
	'.': 'Period',
	period: 'Period',
	"'": 'Quote',
	quote: 'Quote',
	';': 'Semicolon',
	semicolon: 'Semicolon',
	'/': 'Slash',
	slash: 'Slash',
	space: 'Space',
	enter: 'Enter',
	return: 'Enter',
	tab: 'Tab',
	esc: 'Escape',
	escape: 'Escape',
	backspace: 'Backspace',
	delete: 'Delete',
	del: 'Delete',
	insert: 'Insert',
	home: 'Home',
	end: 'End',
	pageup: 'PageUp',
	pgup: 'PageUp',
	pagedown: 'PageDown',
	pgdn: 'PageDown',
	up: 'ArrowUp',
	arrowup: 'ArrowUp',
	down: 'ArrowDown',
	arrowdown: 'ArrowDown',
	left: 'ArrowLeft',
	arrowleft: 'ArrowLeft',
	right: 'ArrowRight',
	arrowright: 'ArrowRight',
	printscreen: 'PrintScreen',
	prtsc: 'PrintScreen',
	capslock: 'CapsLock',
	numlock: 'NumLock',
	scrolllock: 'ScrollLock',
	pause: 'Pause'
};

function canonicalKey(raw: string): string | null {
	const token = raw.trim();
	if (!token) return null;
	const upper = token.toUpperCase();
	if (/^KEY[A-Z]$/.test(upper)) return `Key${upper.slice(3)}`;
	if (/^[A-Z]$/.test(upper)) return `Key${upper}`;
	if (/^DIGIT[0-9]$/.test(upper)) return `Digit${upper.slice(5)}`;
	if (/^[0-9]$/.test(upper)) return `Digit${upper}`;
	if (/^F([1-9]|1[0-9]|2[0-4])$/.test(upper)) return upper;
	const name = token.toLowerCase();
	return Object.hasOwn(NAMED_KEYS, name) ? NAMED_KEYS[name] : null;
}

/** Vero per le modalita' di cattura gestite dal backend. */
export function isCaptureMode(value: unknown): value is CaptureMode {
	return typeof value === 'string' && (CAPTURE_MODES as readonly string[]).includes(value);
}

/**
 * Normalizza una combinazione testuale nella forma accettata dal backend.
 * Restituisce `null` se manca il tasto, se i modificatori sono dopo il tasto
 * o se il tasto non e' noto; un acceleratore globale senza modificatore viene
 * rifiutato perche' ruberebbe un tasto normale a tutto il sistema.
 */
export function parseCaptureAccelerator(input: string): string | null {
	if (typeof input !== 'string') return null;
	const trimmed = input.trim();
	if (!trimmed || trimmed.length > 80) return null;
	const tokens = trimmed.split('+').map((part) => part.trim());
	if (tokens.some((part) => part === '')) return null;

	const modifiers = new Set<ModifierToken>();
	let key: string | null = null;
	for (const token of tokens) {
		if (key !== null) return null;
		const name = token.toLowerCase();
		const modifier = Object.hasOwn(MODIFIER_ALIASES, name) ? MODIFIER_ALIASES[name] : undefined;
		if (modifier) {
			modifiers.add(modifier);
			continue;
		}
		key = canonicalKey(token);
		if (!key) return null;
	}
	if (!key) return null;
	const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
	if (modifiers.size === 0 && !functionKey) return null;

	const ordered = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
	return [...ordered, key].join('+');
}

/**
 * Valore sicuro da salvare nelle impostazioni: la forma canonica se valida,
 * altrimenti il fallback predefinito. Un file modificato a mano non deve
 * lasciare il backend con un acceleratore che non sa registrare.
 */
export function sanitizeCaptureShortcut(value: unknown, fallback = DEFAULT_CAPTURE_SHORTCUT): string {
	if (typeof value !== 'string') return fallback;
	return parseCaptureAccelerator(value) ?? fallback;
}

/** Etichetta leggibile della scorciatoia, con i simboli di macOS su Mac. */
export function formatCaptureShortcut(accelerator: string, isMac: boolean): string {
	return captureShortcutParts(accelerator, isMac).join(isMac ? '' : '+');
}

/** Un'etichetta per tasto, per disegnare la combinazione. */
export function captureShortcutParts(accelerator: string, isMac: boolean): string[] {
	const parsed = parseCaptureAccelerator(accelerator) ?? accelerator;
	const parts = parsed.split('+');
	const modifiers = parts.slice(0, -1);
	const key = parts[parts.length - 1] ?? '';
	if (isMac) {
		const symbols: Record<string, string> = {
			CommandOrControl: '⌘',
			control: '⌃',
			super: '⌘',
			alt: '⌥',
			shift: '⇧'
		};
		return [...modifiers.map((modifier) => symbols[modifier] ?? modifier), displayKey(key)];
	}
	const labels: Record<string, string> = {
		CommandOrControl: 'Ctrl',
		control: 'Ctrl',
		super: 'Win',
		alt: 'Alt',
		shift: 'Shift'
	};
	return [...modifiers.map((modifier) => labels[modifier] ?? modifier), displayKey(key)];
}

function displayKey(key: string): string {
	if (/^Key[A-Z]$/.test(key)) return key.slice(3);
	if (/^Digit[0-9]$/.test(key)) return key.slice(5);
	const symbols: Record<string, string> = {
		Space: 'Space',
		Enter: '↵',
		Tab: '⇥',
		Escape: 'Esc',
		Backspace: '⌫',
		Delete: 'Del',
		ArrowUp: '↑',
		ArrowDown: '↓',
		ArrowLeft: '←',
		ArrowRight: '→',
		PrintScreen: 'PrtSc'
	};
	return symbols[key] ?? key;
}

export interface CaptureKeyboardEventLike {
	key: string;
	code?: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
}

const MODIFIER_ONLY_KEYS: Record<string, true> = {
	Shift: true,
	Control: true,
	Alt: true,
	AltGraph: true,
	Meta: true,
	OS: true,
	CapsLock: true
};

/**
 * Converte la pressione di una combinazione in acceleratore canonico. Serve
 * al pulsante «Registra» delle impostazioni; i soli modificatori vengono
 * ignorati finche' non arriva il tasto che chiude la combinazione.
 */
export function eventToCaptureAccelerator(
	event: CaptureKeyboardEventLike,
	isMac: boolean
): string | null {
	if (MODIFIER_ONLY_KEYS[event.key]) return null;

	const mods: ModifierToken[] = [];
	if (isMac ? event.metaKey : event.ctrlKey) mods.push('CommandOrControl');
	if (isMac ? event.ctrlKey : event.metaKey) mods.push(isMac ? 'control' : 'super');
	if (event.altKey) mods.push('alt');
	if (event.shiftKey) mods.push('shift');

	let key: string | null = null;
	if (event.code) {
		const code = canonicalKey(event.code);
		if (code && !/^(shift|control|alt|altgraph|meta|os)$/i.test(event.code)) key = code;
	}
	if (!key) {
		if (event.key.length === 1 && event.key !== ' ') key = canonicalKey(event.key);
		else key = NAMED_KEYS[event.key.toLowerCase()] ?? null;
	}
	if (!key) return null;
	return parseCaptureAccelerator([...mods, key].join('+'));
}
