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

/** Lo script delle opzioni su una riga: le righe degli errori restano quelle dell'agente. */
export function optionsScript(options: readonly BoardOption[], values?: OptionValues): string {
	const defs = options.map((o) => ({ ...o, value: values?.[o.id] ?? o.value }));
	const data = JSON.stringify(defs).replace(/</g, '\\u003c');
	const source = optionsRuntime
		.toString()
		.replace(/^\s*\/\/.*$/gm, '')
		.replace(/\n\s*/g, ' ');
	return `<script>(${source})(${data},${JSON.stringify(OPTIONS_MESSAGE)},${JSON.stringify(OPTIONS_SET_MESSAGE)});</script>`;
}
