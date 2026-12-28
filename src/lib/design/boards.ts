// Dati di Studio sulle tavole di un design (SD-008, SD-019).
//
// Il formato di OpenPaper non ha un posto per note, varianti e opzioni: stanno
// in `studio/boards.json`, accanto ai file del design e nello stesso commit,
// cosi' ogni versione porta con se' anche questi dati. OpenPaper ignora la
// cartella `studio/`.
//
// Contratto delle opzioni (l'agente lo riceve con la guida): un prototipo
// interattivo dichiara le scelte che l'utente puo' provare. Studio inietta
// `window.studioOptions` e collega da solo i controlli con `data-option`:
// cosi' «Porta in chat» legge uno stato completo, anche per le opzioni che in
// quel momento non sono a video.

export const BOARDS_FILE = 'studio/boards.json';

export type OptionValue = boolean | string;

export interface BoardOption {
	id: string;
	label: string;
	type: 'toggle' | 'choice';
	/** Valore consigliato dall'agente: quello con cui la tavola si apre. */
	value: OptionValue;
	choices?: Array<{ value: string; label: string }>;
}

export interface BoardMeta {
	/** Perche' esiste questa tavola o variante, in una frase. */
	note?: string;
	/** Tavole con lo stesso gruppo stanno vicine nella griglia. */
	group?: string;
	options?: BoardOption[];
}

export type BoardsMeta = Record<string, BoardMeta>;
export type OptionValues = Record<string, OptionValue>;

const OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const MAX_OPTIONS = 60;

/** Opzioni dell'agente controllate; un errore dice cosa correggere. */
export function cleanOptions(raw: unknown): BoardOption[] {
	if (raw === undefined || raw === null) return [];
	if (!Array.isArray(raw)) throw new Error('options must be an array.');
	if (raw.length > MAX_OPTIONS) throw new Error(`At most ${MAX_OPTIONS} options per board.`);
	const seen = new Set<string>();
	return raw.map((item: Record<string, unknown>) => {
		const id = String(item?.id ?? '').trim();
		const label = String(item?.label ?? '').trim();
		if (!OPTION_ID.test(id)) throw new Error(`Invalid option id "${id}": use letters, digits, "-" and "_".`);
		if (seen.has(id)) throw new Error(`Option id "${id}" is used twice.`);
		seen.add(id);
		if (!label) throw new Error(`Option "${id}" needs a label the user can read.`);
		if (item.type !== 'choice') {
			if (item.value !== undefined && typeof item.value !== 'boolean') throw new Error(`Option "${id}" is a toggle: value must be true or false.`);
			return { id, label, type: 'toggle', value: item.value === true };
		}
		const choices = (Array.isArray(item.choices) ? item.choices : []).map((choice: unknown) => {
			const record = typeof choice === 'object' && choice !== null ? (choice as Record<string, unknown>) : { value: choice };
			const value = String(record.value ?? '').trim();
			return { value, label: String(record.label ?? value).trim() || value };
		});
		if (choices.length < 2 || choices.some((c) => !c.value)) throw new Error(`Option "${id}" is a choice: give at least two choices.`);
		const value = item.value === undefined ? choices[0]!.value : String(item.value);
		if (!choices.some((c) => c.value === value)) throw new Error(`Option "${id}": "${value}" isn't one of its choices.`);
		return { id, label, type: 'choice', value, choices };
	});
}

export function defaultValues(options: readonly BoardOption[]): OptionValues {
	return Object.fromEntries(options.map((o) => [o.id, o.value]));
}

/** Solo i valori che l'opzione accetta: una scelta salvata puo' non esistere piu'. */
export function acceptedValues(options: readonly BoardOption[], values: Record<string, unknown> | null | undefined): OptionValues {
	const out = defaultValues(options);
	for (const option of options) {
		const value = values?.[option.id];
		if (option.type === 'toggle' ? typeof value === 'boolean' : option.choices?.some((c) => c.value === value)) out[option.id] = value as OptionValue;
	}
	return out;
}

export function parseBoards(text: string | undefined): BoardsMeta {
	if (!text) return {};
	try {
		const raw = JSON.parse(text) as { boards?: BoardsMeta };
		return raw.boards && typeof raw.boards === 'object' ? raw.boards : {};
	} catch {
		return {};
	}
}

/** Testo del file, o null se non c'e' nulla da tenere. `alive`: tavole che esistono ancora. */
export function boardsText(meta: BoardsMeta, alive: (id: string) => boolean): string | null {
	const entries = Object.entries(meta)
		.filter(([id, m]) => alive(id) && (m.note || m.group || m.options?.length))
		.sort(([a], [b]) => (a < b ? -1 : 1));
	return entries.length ? JSON.stringify({ boards: Object.fromEntries(entries) }, null, 2) + '\n' : null;
}

export const OPTIONS_MESSAGE = 'studio-design-options';
export const OPTIONS_SET_MESSAGE = 'studio-design-set';

/** Funzione eseguita dentro il prototipo: viaggia come sorgente, senza dipendenze. */
function optionsRuntime(defs: BoardOption[], messageType: string, setType: string) {
	type Listener = (id: string, value: OptionValue, all: OptionValues) => void;
	const values: OptionValues = {};
	const listeners: Listener[] = [];
	for (const def of defs) values[def.id] = def.value;
	const all = () => Object.assign({}, values);
	const accepts = (id: string, value: unknown) => {
		const def = defs.find((d) => d.id === id);
		return !!def && (def.type === 'toggle' ? typeof value === 'boolean' : (def.choices || []).some((c) => c.value === value));
	};
	const controls = (id: string) => Array.from(document.querySelectorAll('[data-option]')).filter((el) => el.getAttribute('data-option') === id);
	const paint = (id: string) => {
		const value = values[id];
		for (const el of controls(id)) {
			if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = value === true;
			else if (el instanceof HTMLInputElement && el.type === 'radio') el.checked = el.value === String(value);
			else if (el instanceof HTMLSelectElement) el.value = String(value);
			else {
				const own = el.getAttribute('data-value');
				const on = String(own === null ? value === true : own === String(value));
				const role = el.getAttribute('role');
				el.setAttribute(role === 'switch' || role === 'checkbox' || role === 'radio' ? 'aria-checked' : 'aria-pressed', on);
			}
		}
	};
	const publish = (ready?: boolean) => window.parent.postMessage({ type: messageType, values: all(), ready: ready === true }, '*');
	const set = (id: string, value: unknown) => {
		if (!accepts(id, value)) {
			console.warn('studioOptions: unknown option or value', id, value);
			return;
		}
		if (values[id] === value) return paint(id);
		values[id] = value as OptionValue;
		paint(id);
		for (const listener of listeners) listener(id, values[id]!, all());
		publish();
	};
	const wired = () => defs.filter((d) => listeners.length > 0 || controls(d.id).length > 0).map((d) => d.id);
	(window as unknown as Record<string, unknown>).studioOptions = {
		get: (id?: string) => (id === undefined ? all() : values[id]),
		set,
		onChange: (listener: Listener) => void listeners.push(listener),
		wired
	};
	const native = (el: Element) => el instanceof HTMLInputElement || el instanceof HTMLSelectElement;
	const controlOf = (event: Event) => (event.target instanceof Element ? event.target.closest('[data-option]') : null);
	document.addEventListener('change', (event) => {
		const el = controlOf(event);
		if (!el || !native(el)) return;
		const id = el.getAttribute('data-option')!;
		if (el instanceof HTMLInputElement && el.type === 'checkbox') set(id, el.checked);
		else set(id, (el as HTMLInputElement | HTMLSelectElement).value);
	});
	// Se il codice del prototipo ha gia' cambiato il valore nel suo gestore, il
	// clic non lo riporta indietro.
	let before: OptionValue | undefined;
	document.addEventListener('click', (event) => (before = values[controlOf(event)?.getAttribute('data-option') ?? '']), true);
	document.addEventListener('click', (event) => {
		const el = controlOf(event);
		if (!el || native(el) || el.tagName === 'LABEL') return;
		const id = el.getAttribute('data-option')!;
		if (values[id] !== before) return;
		const own = el.getAttribute('data-value');
		set(id, own === null ? values[id] !== true : own);
	});
	window.addEventListener('message', (event) => {
		if (event.source !== window.parent || !event.data || event.data.type !== setType) return;
		for (const [id, value] of Object.entries(event.data.values || {})) set(id, value);
	});
	const start = () => {
		for (const def of defs) paint(def.id);
		// Controlli disegnati piu' tardi dal prototipo: prendono lo stato giusto.
		new MutationObserver((records) => {
			if (records.some((r) => r.addedNodes.length)) for (const def of defs) paint(def.id);
		}).observe(document.documentElement, { childList: true, subtree: true });
		publish(true);
	};
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
	else start();
}

export const PARTS_MESSAGE = 'studio-design-parts';

/** Funzione eseguita dentro il prototipo: dice dove stanno gli elementi che racchiudono le parti (SD-031). */
function partsRuntime(messageType: string) {
	let targets: Array<{ id: string; element: Element }> = [];
	let last = '';
	const report = () => {
		const parts = targets.map(({ id, element }) => {
			const box = element.getBoundingClientRect();
			return { id, x: box.left + window.scrollX, y: box.top + window.scrollY, w: box.width, h: box.height };
		});
		const text = JSON.stringify(parts);
		if (text === last) return;
		last = text;
		window.parent.postMessage({ type: messageType, parts }, '*');
	};
	const start = () => {
		const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
		targets = [];
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const match = /^\s*part:([a-z0-9-]+)/.exec(node.nodeValue || '');
			if (match && node.parentElement) targets.push({ id: match[1]!, element: node.parentElement });
		}
		const observer = new ResizeObserver(report);
		observer.observe(document.documentElement);
		if (document.body) observer.observe(document.body);
		for (const target of targets) observer.observe(target.element);
		report();
	};
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
	else start();
	window.addEventListener('load', report);
	window.addEventListener('resize', report);
}

export const STREAM_MESSAGE = 'studio-design-stream';
export const STREAM_BOTTOM_MESSAGE = 'studio-design-stream-bottom';

/**
 * L'unico script della tavola in scrittura: riceve la pagina parziale, ne
 * sostituisce stili e corpo senza ricaricare e dice fin dove arriva cio' che si
 * vede. Gli script dell'agente qui non girano mai.
 */
function streamRuntime(contentType: string, bottomType: string) {
	const PAINTED = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'INPUT', 'TEXTAREA', 'SELECT', 'HR', 'PROGRESS', 'METER']);
	const visibleBottom = () => {
		let bottom = 0;
		const limit = window.innerHeight;
		const shown = (element: Element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
		const range = document.createRange();
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (node.nodeType === 3) {
				if (!node.nodeValue!.trim() || !shown(node.parentElement!)) continue;
				range.selectNodeContents(node);
				for (const box of range.getClientRects()) if (box.width) bottom = Math.max(bottom, box.bottom);
				continue;
			}
			const element = node as Element;
			const name = element.tagName.toUpperCase();
			const painted = PAINTED.has(name);
			// Un contenitore col suo sfondo arriva in fondo prima del contenuto: contano le foglie.
			if (!painted && element.childElementCount) continue;
			const box = element.getBoundingClientRect();
			if (!box.width || !box.height || !shown(element)) continue;
			if (!painted) {
				const style = getComputedStyle(element);
				const bare = style.backgroundImage === 'none' && /rgba\(.*, 0\)|transparent/.test(style.backgroundColor) && style.borderStyle === 'none' && style.boxShadow === 'none';
				if (bare || box.height > limit * 0.6) continue;
			}
			bottom = Math.max(bottom, box.bottom);
		}
		range.detach();
		return Math.min(limit, Math.ceil(bottom + window.scrollY));
	};
	const clean = (root: Document) => {
		for (const element of root.querySelectorAll('script, iframe, object, embed, base, meta')) element.remove();
		for (const element of root.querySelectorAll('*')) {
			for (const attribute of [...element.attributes]) {
				if (attribute.name.startsWith('on') || /^\s*javascript:/i.test(attribute.value)) element.removeAttribute(attribute.name);
			}
		}
	};
	const copyAttributes = (from: Element, to: Element) => {
		for (const attribute of [...to.attributes]) to.removeAttribute(attribute.name);
		for (const attribute of from.attributes) to.setAttribute(attribute.name, attribute.value);
	};
	window.addEventListener('message', (event) => {
		if (event.source !== window.parent || event.data?.type !== contentType) return;
		const next = new DOMParser().parseFromString(String(event.data.html), 'text/html');
		clean(next);
		for (const old of document.head.querySelectorAll('[data-stream]')) old.remove();
		for (const style of next.querySelectorAll('style, link[rel="stylesheet"]')) {
			const copy = document.importNode(style, true) as Element;
			copy.setAttribute('data-stream', '');
			document.head.append(copy);
			style.remove();
		}
		copyAttributes(next.documentElement, document.documentElement);
		copyAttributes(next.body, document.body);
		document.body.replaceChildren(...[...next.body.childNodes].map((node) => document.importNode(node, true)));
		window.parent.postMessage({ type: bottomType, bottom: visibleBottom() }, '*');
	});
	window.parent.postMessage({ type: bottomType, ready: true }, '*');
}

export const KEY_MESSAGE = 'studio-design-key';
export type BoardKey = 'previous' | 'next' | 'grid';

/** Dove frecce ed Esc servono a chi ha il fuoco: campi e ruoli che si muovono con la tastiera. */
export const KEY_OWNERS = [
	'input',
	'textarea',
	'select',
	'[contenteditable]:not([contenteditable="false"])',
	'dialog[open]',
	...['combobox', 'dialog', 'grid', 'gridcell', 'listbox', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'radiogroup', 'searchbox', 'slider', 'spinbutton', 'tab', 'tablist', 'textbox', 'toolbar', 'tree', 'treeitem'].map((role) => `[role="${role}"]`)
].join(', ');

export interface BoardKeyEvent {
	key: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	defaultPrevented: boolean;
	target: unknown;
}

/**
 * Il comando fra tavole di un tasto, o null se il tasto resta a chi lo ha
 * ricevuto. Ctrl+PagSu/PagGiu' vale ovunque, anche mentre si scrive; frecce ed
 * Esc solo se nessuno li usa. Viaggia come sorgente dentro il prototipo: non
 * puo' dipendere da nulla fuori dai suoi argomenti.
 */
export function boardKey(event: BoardKeyEvent, owners: string): BoardKey | null {
	if (event.metaKey || event.altKey || event.shiftKey) return null;
	if (event.ctrlKey) return event.key === 'PageUp' ? 'previous' : event.key === 'PageDown' ? 'next' : null;
	const key = event.key === 'ArrowLeft' ? 'previous' : event.key === 'ArrowRight' ? 'next' : event.key === 'Escape' ? 'grid' : null;
	const target = event.target as { closest?: (selector: string) => unknown } | null;
	return !key || event.defaultPrevented || target?.closest?.(owners) ? null : key;
}

/** Funzione eseguita dentro il prototipo: inoltra a Studio i tasti fra tavole. */
function keysRuntime(decide: typeof boardKey, owners: string, messageType: string) {
	const send = (key: BoardKey) => window.parent.postMessage({ type: messageType, key }, '*');
	window.addEventListener('keydown', (event) => {
		const key = event.ctrlKey ? decide(event, owners) : null;
		if (!key) return;
		event.preventDefault();
		send(key);
	}, true);
	window.addEventListener('keydown', (event) => {
		const key = event.ctrlKey ? null : decide(event, owners);
		if (key) setTimeout(() => { if (!event.defaultPrevented) send(key); }, 0);
	});
}

/** La sorgente di una funzione su una riga: le righe degli errori restano quelle dell'agente. */
export const inline = (fn: (...args: never[]) => unknown) =>
	fn
		.toString()
		.replace(/^\s*\/\/.*$/gm, '')
		.replace(/\n\s*/g, ' ');

export function partsScript(): string {
	return `<script>(${inline(partsRuntime)})(${JSON.stringify(PARTS_MESSAGE)});</script>`;
}

/**
 * La pagina vuota della tavola in scrittura. La politica sul nonce blocca anche
 * gestori e script che il testo parziale si portasse dietro. Le animazioni
 * d'ingresso saltano alla fine: a ogni aggiornamento ripartirebbero da capo.
 */
export function streamDocument(nonce: string): string {
	return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'; frame-src 'none'"><style>body{margin:0}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}</style></head><body><script nonce="${nonce}">(${inline(streamRuntime)})(${JSON.stringify(STREAM_MESSAGE)},${JSON.stringify(STREAM_BOTTOM_MESSAGE)});</script></body></html>`;
}

export function keysScript(): string {
	const data = JSON.stringify(KEY_OWNERS).replace(/</g, '\\u003c');
	return `<script>(${inline(keysRuntime)})(${inline(boardKey)},${data},${JSON.stringify(KEY_MESSAGE)});</script>`;
}

/** Lo script delle opzioni su una riga. */
export function optionsScript(options: readonly BoardOption[], values?: OptionValues): string {
	const defs = options.map((o) => ({ ...o, value: values?.[o.id] ?? o.value }));
	const data = JSON.stringify(defs).replace(/</g, '\\u003c');
	return `<script>(${inline(optionsRuntime)})(${data},${JSON.stringify(OPTIONS_MESSAGE)},${JSON.stringify(OPTIONS_SET_MESSAGE)});</script>`;
}
