// Ask HTML di Studio: riusa il tool nativo e il suo parser, sostituendo solo
// la superficie form sul contesto UI pubblico condiviso dal trasporto RPC.
// Il risultato resta una sola tool call, comprese le immagini dell'utente.
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// Nessun import statico da `@oh-my-pi`: quei moduli vivono solo dentro il
// runtime omp, cambiano percorso fra le versioni e non sono risolvibili dai
// test di Studio che caricano questo file con Node. Un import statico
// mancante fa fallire il caricamento dell'intera estensione, quindi `ask`
// sparirebbe dalla GUI. Tutto passa da import dinamici con cache (sotto).
// La copia estratta e' autonoma: questa busta JSON coincide con askForm.ts,
// mentre struttura dei campi e validazione rimangono quelle canoniche OMP.
type AskFormValue = string | number | boolean | string[];
type AskFormData = Record<string, AskFormValue>;

// Modello del form come lo espone il parser OMP. I campi sono quelli da
// 18.18.3; da 19.2 arriva `fieldset`, da 19.4 il blocco `mermaid` e le carte
// `<booldeck>` (risposta booleana per nome, campo `cards`).
interface FormSpan { text: string; style?: "code" | "strong" | "em" }
interface ChoiceOption { value: string; label: FormSpan[]; checked: boolean; disabled: boolean }
interface ChoiceField {
	kind: "choice"; name: string; multi: boolean; select: boolean; other: boolean;
	label: FormSpan[]; options: ChoiceOption[]; required: boolean;
}
interface TextField {
	kind: "text"; name: string; type: string; multiline: boolean;
	label: FormSpan[]; value: string; placeholder: string; required: boolean;
	min?: number; max?: number; pattern?: string; minLength?: number; maxLength?: number; rows: number;
}
type FormField = ChoiceField | TextField;
type FormBlock =
	| { kind: "text"; spans: FormSpan[]; heading: boolean }
	| { kind: "list"; items: FormSpan[][]; ordered: boolean }
	| { kind: "pre"; text: string }
	| { kind: "table"; rows: FormSpan[][][]; headerRows: number }
	| { kind: "image"; src: string; alt: string }
	| { kind: "svg"; markup: string; alt: string }
	| { kind: "mermaid"; source: string }
	| { kind: "field"; field: FormField; optionsEnd?: number };
// `fieldset` esiste da 19.2: opzionale perche' il parser di 18/19.0 non lo manda.
interface FormSection { title: FormSpan[]; blocks: FormBlock[]; fieldset?: boolean }
/** Una carta `<booldeck>` di 19.4: contenuto, etichette si'/no e nome della risposta. */
interface SwipeCard { name: string; blocks: FormBlock[]; yes: string; no: string }
/** Un form interpretato: sezioni, campi, carte e `<input type="hidden">`. */
interface HtmlForm { sections: FormSection[]; fields: FormField[]; cards?: SwipeCard[]; hidden: [name: string, value: string][] }

/** Import OMP risolti a runtime (percorso e firma cambiano fra le versioni). */
interface FormModules {
	parseHtmlForm(html: string): HtmlForm;
	defaultFormData(form: HtmlForm): AskFormData;
	fieldError(field: FormField, value: AskFormValue | undefined): string | undefined;
	fieldQuestions(form: HtmlForm): Map<FormField, string>;
	textValue(field: TextField, text: string): AskFormValue;
}
interface AskFormAnnotation { field: string; note: string; images: ImagePart[] }
interface AskFormSubmission {
	action: "submit" | "delegate";
	data: AskFormData;
	annotations: AskFormAnnotation[];
	clarifications?: Record<string, string>;
	skipped?: string[];
}
interface AskFormDraft {
	data: AskFormData;
	annotations: AskFormAnnotation[];
	other: Record<string, { enabled: boolean; text: string }>;
	skipped?: string[];
	clarifications?: Record<string, string>;
}
interface AskFormRequest {
	version: 1;
	toolCallId: string;
	title: string;
	html: string;
	form: HtmlForm & { questions: Record<string, string> };
	defaults: AskFormData;
	draft?: AskFormDraft;
	error?: string;
	current?: Record<string, string>;
	recommended?: Record<string, string>;
	/** Domanda di un processo precedente: la sua tool call non e' in corso e puo' mancare dallo storico. */
	reopened?: true;
}

/** Stesso criterio di `src/lib/agent/askForm.ts` (`isAskImageData`). */
function normalizeAskImageData(data: string): string {
	return data.replace(/[ \t\r\n]+/g, "");
}

function isAskImageData(data: string): boolean {
	return data.length > 0 && /^[a-z\d+/]*={0,2}$/i.test(data);
}

const TITLE_PREFIX = "studio-ask-form:";
const IMAGE_BUDGET = 700_000;
const FORM_MEDIA_BYTES = 160_000;

/** Come `resizeImage` di OMP: bytes e MIME, con base64 gia' calcolato dal modulo. */
interface ResizedImage {
	buffer: Uint8Array;
	mimeType: string;
	data: string;
	decodeFailed?: boolean;
}
type ResizeImageInput = { bytes: Uint8Array; mimeType: string } | { type: "image"; data: string; mimeType: string };
type ResizeImage = (
	image: ResizeImageInput,
	options: { maxWidth?: number; maxHeight?: number; maxBytes?: number; excludeWebP?: boolean }
) => Promise<ResizedImage>;

/**
 * Il parser e le regole di validazione sono quelli canonici di OMP, in
 * `@oh-my-pi/pi-coding-agent/tools/html-form/*` da 19.2. Niente ripiego sul
 * vecchio percorso `@oh-my-pi/pi-tui/html-form/*` (fino a 19.1): da 19.3 il
 * loader rifiuta l'intera estensione se un suo specificatore letterale nomina
 * un sottopercorso di pi-tui che non esiste piu', anche dentro un import
 * dinamico mai eseguito. Su omp 19.1 o precedenti `ask` risponde con l'errore
 * qui sotto invece di far sparire l'estensione. L'import non puo' essere
 * statico (vedi commento in testa al file); `resizeImage` e' in `utils/image-resize`.
 */
let formModules: Promise<FormModules> | undefined;
function loadFormModules(): Promise<FormModules> {
	if (!formModules) {
		formModules = (async () => {
			// Gli specificatori devono restare letterali: il loader delle estensioni
			// di OMP li riscrive nel sorgente per servire i moduli interni, e una
			// variabile non viene intercettata ("Cannot find package").
			try {
				const [parse, data] = await Promise.all([
					import("@oh-my-pi/pi-coding-agent/tools/html-form/parse") as Promise<{ parseHtmlForm: FormModules["parseHtmlForm"] }>,
					import("@oh-my-pi/pi-coding-agent/tools/html-form/data") as Promise<Omit<FormModules, "parseHtmlForm">>
				]);
				return { parseHtmlForm: parse.parseHtmlForm, ...data };
			} catch {
				throw new Error(tr("Parser HTML di OMP non disponibile (aggiorna omp alla versione 19.2.0 o successiva)", "OMP HTML parser is not available (update omp to 19.2.0 or later)"));
			}
		})();
	}
	return formModules;
}

let resizeImageLoader: Promise<ResizeImage> | undefined;
function loadResizeImage(): Promise<ResizeImage> {
	if (!resizeImageLoader) {
		resizeImageLoader = (async () => {
			try {
				// Percorso scelto a runtime, come sopra: il pacchetto OMP non e' nel repo.
				const module = (await import("@oh-my-pi/pi-coding-agent/utils/image-resize")) as { resizeImage: ResizeImage };
				return module.resizeImage;
			} catch {
				throw new Error(tr("Ridimensionamento immagini di OMP non disponibile", "OMP image resizing is not available"));
			}
		})();
	}
	return resizeImageLoader;
}

/** Limite del caricatore di OMP per una singola immagine del form. */
const MAX_FORM_IMAGE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const SVG_MIME = "image/svg+xml";

function decodeDataUri(uri: string): Uint8Array {
	const comma = uri.indexOf(",");
	if (comma === -1) throw new Error(tr("URI data: malformato", "Malformed data: URI"));
	const header = uri.slice(5, comma);
	const payload = uri.slice(comma + 1);
	if (/;base64$/i.test(header)) return Buffer.from(payload.replace(/\s+/g, ""), "base64");
	return new TextEncoder().encode(decodeURIComponent(payload));
}

/** Un `<svg>` come documento autonomo: namespace e dimensioni dal `viewBox`. */
function svgStandalone(markup: string): string {
	const open = /<svg\b[^>]*>/i.exec(markup)?.[0];
	if (!open) return markup;
	const added: string[] = [];
	if (!/\bxmlns\s*=/i.test(open)) added.push(`xmlns="${SVG_NAMESPACE}"`);
	const box = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(open);
	if (box && !/\swidth\s*=/i.test(open) && !/\sheight\s*=/i.test(open)) added.push(`width="${box[1]}"`, `height="${box[2]}"`);
	return added.length > 0 ? markup.replace(/<svg\b/i, `<svg ${added.join(" ")}`) : markup;
}

/** MIME di un raster dai primi byte, come `parseImageMetadata` di OMP. */
function rasterMime(bytes: Uint8Array): string | undefined {
	const ascii = (offset: number, text: string): boolean => {
		if (bytes.length < offset + text.length) return false;
		for (let index = 0; index < text.length; index++) if (bytes[offset + index] !== text.charCodeAt(index)) return false;
		return true;
	};
	if (bytes[0] === 0x89 && ascii(1, "PNG")) return "image/png";
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (ascii(0, "GIF8")) return "image/gif";
	if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
	return undefined;
}

/**
 * Un `<img>` disegnato dal form: http(s), data URI, `file:` o percorso locale.
 * Da omp 19.2 il caricatore TUI (`pi-tui/media`, prima
 * `pi-tui/html-form/media`) non e' piu' esportato: il comportamento equivalente
 * (stessi limiti, stessi MIME, SVG reso autonomo) e' qui, con node:fs e fetch.
 * Il confinamento al progetto e' applicato qui, non dal chiamante, cosi' non
 * esiste una strada che legga un file fuori dalla cartella del progetto.
 */
export async function loadFormImage(
	src: string,
	options: { cwd: string; signal?: AbortSignal }
): Promise<{ bytes: Uint8Array; mime: string }> {
	const source = imageSource(src, options.cwd);
	let bytes: Uint8Array;
	if (/^data:/i.test(source)) {
		bytes = decodeDataUri(source);
	} else if (/^https?:\/\//i.test(source)) {
		const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
		const response = await fetch(source, {
			signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const declared = Number(response.headers.get("content-length") ?? 0);
		if (declared > MAX_FORM_IMAGE_BYTES) throw new Error(tr("Immagine troppo grande", "Image is too large"));
		// La lunghezza dichiarata puo' mancare: ci si ferma mentre si legge.
		const chunks: Uint8Array[] = [];
		let size = 0;
		for await (const chunk of response.body ?? []) {
			size += chunk.byteLength;
			if (size > MAX_FORM_IMAGE_BYTES) throw new Error(tr("Immagine troppo grande", "Image is too large"));
			chunks.push(chunk);
		}
		bytes = new Uint8Array(Buffer.concat(chunks));
	} else {
		// La dimensione si controlla prima di leggere: un file enorme non deve
		// arrivare in memoria per poi essere scartato.
		const size = (await stat(source)).size;
		if (size > MAX_FORM_IMAGE_BYTES) throw new Error(tr("Immagine troppo grande", "Image is too large"));
		bytes = new Uint8Array(await readFile(source));
	}
	if (bytes.byteLength > MAX_FORM_IMAGE_BYTES) throw new Error(tr("Immagine troppo grande", "Image is too large"));
	const raster = rasterMime(bytes);
	if (raster) return { bytes, mime: raster };
	// I primi 4 KB servono solo a capire che e' un SVG: il markup da
	// restituire e' tutto il file, altrimenti un disegno piu' grande arrivava
	// troncato e l'`<img>` mostrava un'immagine rotta (ASK-007).
	const head = new TextDecoder().decode(bytes.subarray(0, 4096));
	if (/<svg[\s>]/i.test(head)) return { bytes: new TextEncoder().encode(svgStandalone(new TextDecoder().decode(bytes))), mime: SVG_MIME };
	throw new Error(tr("Non e' un'immagine PNG, JPEG, GIF, WebP o SVG", "Not a PNG, JPEG, GIF, WebP or SVG image"));
}

type TextPart = { type: "text"; text: string };
type ImagePart = { type: "image"; data: string; mimeType: string };
interface ToolResult {
	content: (TextPart | ImagePart)[];
	details?: Record<string, unknown>;
	isError?: boolean;
}
interface DialogOptions { signal?: AbortSignal; timeout?: number }
interface StudioUi {
	formDialog?: (html: string, options?: DialogOptions) => Promise<{ data: AskFormData; timedOut?: boolean } | undefined>;
	editor(title: string, prefill: string, options?: DialogOptions): Promise<string | undefined>;
	notify?(message: string, type: "error"): void;
}
interface ToolContext {
	hasUI?: boolean;
	cwd?: string;
	agent?: { kind: string };
	ui: StudioUi;
	models?: { current(): { input?: string[] } | undefined };
	model?: { input?: string[] };
	isIdle?: () => boolean;
	sessionManager?: { getBranch?: () => unknown[]; getSessionId?: () => string | null };
	invokeTool?: (params: Record<string, unknown>, options?: { signal?: AbortSignal; onUpdate?: unknown }) => Promise<ToolResult>;
}
interface StringSchema { describe(text: string): StringSchema }
interface StudioApi {
	zod: { string(): StringSchema; object(shape: Record<string, StringSchema>): unknown };
	registerTool(definition: {
		name: string; label: string; description: string; parameters: unknown; approval: "read";
		strict: boolean; concurrency: "exclusive"; loadMode: "discoverable";
		execute(id: string, params: { html: string }, signal: AbortSignal | undefined, onUpdate: unknown, ctx: ToolContext): Promise<ToolResult>;
	}): void;
	registerCommand?(name: string, command: { description: string; handler: (args: string, ctx: ToolContext) => Promise<void> }): void;
	appendEntry?(customType: string, data?: unknown): void;
	sendMessage?(
		message: { customType: string; content: (TextPart | ImagePart)[]; display: boolean; attribution: "user"; details: Record<string, unknown> },
		options: { triggerTurn: boolean }
	): void;
}

function tr(it: string, en: string): string {
	return (process.env.OMP_STUDIO_LOCALE || "en").toLowerCase().startsWith("it") ? it : en;
}

function object(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Attributi di un tag HTML letti senza dipendere dal DOM di omp. */
function tagAttributes(text: string): Record<string, string | true> {
	const attrs: Record<string, string | true> = Object.create(null);
	const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(text)) !== null) {
		const value = match[2] ?? match[3] ?? match[4];
		attrs[match[1].toLowerCase()] = value === undefined ? true : value
			.replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
	}
	return attrs;
}

interface HtmlMarks {
	inputs: Map<string, { value: string; current: boolean; recommended: boolean; checked: boolean }[]>;
	selects: Map<string, { current: boolean; recommended: boolean; selected: boolean }[]>;
}

function marked(value: string | true | undefined): boolean {
	return value === true || value === "" || value === "true";
}

/** I marcatori espliciti (`data-current`, `data-recommended`, `checked`/`selected`) del markup. */
function readHtmlMarks(html: string): HtmlMarks {
	const inputs: HtmlMarks["inputs"] = new Map();
	const selects: HtmlMarks["selects"] = new Map();
	const cleaned = html
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<(script|style|template|textarea|title|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
	let select: { name: string; options: { current: boolean; recommended: boolean; selected: boolean }[] } | undefined;
	for (let index = 0; index < cleaned.length; index++) {
		const start = cleaned.indexOf("<", index);
		if (start < 0) break;
		let end = start + 1;
		let quote = "";
		for (; end < cleaned.length; end++) {
			const char = cleaned[end];
			if (quote) {
				if (char === quote) quote = "";
			} else if (char === '"' || char === "'") quote = char;
			else if (char === ">") break;
		}
		if (end >= cleaned.length) break;
		const raw = cleaned.slice(start + 1, end).trim();
		index = end;
		if (!raw || raw.startsWith("!") || raw.startsWith("?")) continue;
		const closing = raw.startsWith("/");
		const body = closing ? raw.slice(1).trim() : raw;
		const nameMatch = /^([a-zA-Z][\w:-]*)/.exec(body);
		if (!nameMatch) continue;
		const tag = nameMatch[1].toLowerCase();
		if (tag === "select") {
			if (closing) {
				select = undefined;
				continue;
			}
			const attrs = tagAttributes(body.slice(nameMatch[0].length));
			if (typeof attrs.name === "string" && attrs.name) {
				select = { name: attrs.name, options: [] };
				selects.set(select.name, select.options);
			}
			continue;
		}
		if (tag === "option") {
			if (!select || closing) continue;
			const attrs = tagAttributes(body.slice(nameMatch[0].length));
			select.options.push({
				current: marked(attrs["data-current"]),
				recommended: marked(attrs["data-recommended"]),
				selected: Object.hasOwn(attrs, "selected")
			});
			continue;
		}
		if (tag !== "input" || closing) continue;
		const attrs = tagAttributes(body.slice(nameMatch[0].length));
		const type = typeof attrs.type === "string" ? attrs.type.toLowerCase() : "text";
		const name = typeof attrs.name === "string" ? attrs.name : "";
		if (type !== "radio" || !name) continue;
		const list = inputs.get(name) ?? [];
		list.push({
			value: typeof attrs.value === "string" ? attrs.value : "on",
			current: marked(attrs["data-current"]),
			recommended: marked(attrs["data-recommended"]),
			checked: Object.hasOwn(attrs, "checked")
		});
		inputs.set(name, list);
	}
	return { inputs, selects };
}

/**
 * Solo le scelte singole dichiarate esplicitamente come attuali sono
 * verificabili; un consiglio (o un `checked` senza provenienza) non e' una
 * scelta dell'utente e non deve partire selezionato.
 */
export function formChoiceMarks(
	form: HtmlForm,
	html: string
): { current: Record<string, string>; recommended: Record<string, string> } {
	const marks = readHtmlMarks(html);
	const current: Record<string, string> = Object.create(null);
	const recommended: Record<string, string> = Object.create(null);
	for (const field of form.fields) {
		if (!field.name || field.kind !== "choice" || field.multi) continue;
		const enabled = (value: string): boolean => field.options.some((option) => !option.disabled && option.value === value);
		const currentSet = new Set<string>();
		const explicitRecommended = new Set<string>();
		const checkedSet = new Set<string>();
		if (field.select) {
			const raw = marks.selects.get(field.name) ?? [];
			field.options.forEach((option, index) => {
				if (option.disabled) return;
				const mark = raw[index];
				if (!mark) return;
				if (mark.current) currentSet.add(option.value);
				if (mark.recommended) explicitRecommended.add(option.value);
				if (mark.selected) checkedSet.add(option.value);
			});
		} else {
			for (const input of marks.inputs.get(field.name) ?? []) {
				if (!enabled(input.value)) continue;
				if (input.current) currentSet.add(input.value);
				if (input.recommended) explicitRecommended.add(input.value);
				if (input.checked) checkedSet.add(input.value);
			}
		}
		if (currentSet.size === 1) {
			const value = [...currentSet][0];
			if (enabled(value)) current[field.name] = value;
		}
		const candidates = [...(explicitRecommended.size > 0 ? explicitRecommended : checkedSet)]
			.filter((value) => enabled(value) && value !== current[field.name]);
		if (candidates.length === 1) recommended[field.name] = candidates[0];
	}
	return { current, recommended };
}

/** I default del parser restano per testo e nascosti; le scelte partono solo se attuali verificate. */
function formDefaults(form: HtmlForm, base: AskFormData, current: Record<string, string>): AskFormData {
	const data: AskFormData = Object.create(null);
	for (const [name, value] of Object.entries(base)) data[name] = Array.isArray(value) ? [...value] : value;
	const hidden = new Set(form.hidden.map(([name]) => name));
	for (const field of form.fields) {
		if (!field.name || field.kind !== "choice") continue;
		const verified = current[field.name];
		if (!field.multi && verified !== undefined) data[field.name] = verified;
		else if (!hidden.has(field.name)) delete data[field.name];
	}
	return data;
}

/** I blocchi che il modello di `askForm.ts` sa disegnare (piu' i campi). */
const KNOWN_BLOCKS: Record<string, true> = {
	text: true, list: true, pre: true, table: true, image: true, svg: true, mermaid: true, field: true
};

/**
 * Un blocco che questa versione di Studio non sa disegnare non deve mai aprire
 * il modulo: la GUI scarterebbe la busta e mostrerebbe l'editor JSON grezzo.
 * Meglio un errore esplicito per l'agente, che puo' ripetere `ask` con HTML
 * supportato (omp piu' nuovo di Studio puo' aggiungere blocchi nuovi).
 */
export function formBlockProblem(form: { sections: { blocks: FormBlock[] }[]; cards?: { blocks: FormBlock[] }[] }): string | undefined {
	const cards = form.cards ?? [];
	for (const block of [...form.sections.flatMap((section) => section.blocks), ...cards.flatMap((card) => card.blocks)]) {
		const kind: unknown = object(block) ? block.kind : undefined;
		if (typeof kind === "string" && Object.hasOwn(KNOWN_BLOCKS, kind)) continue;
		return tr(
			`Il modulo usa un blocco «${String(kind)}» che questa versione di Studio non conosce. Ripeti ask con testo, elenchi, tabelle, codice, immagini, SVG o un diagramma Mermaid; se serve, aggiorna Studio.`,
			`The form uses a "${String(kind)}" block this Studio version does not know. Repeat ask with text, lists, tables, code, images, SVG or a Mermaid diagram; if needed, update Studio.`
		);
	}
	// Le carte contengono solo contenuto: un controllo dentro una carta non
	// verrebbe disegnato e la risposta non avrebbe un campo.
	if (cards.some((card) => card.blocks.some((block) => block.kind === "field"))) {
		return tr(
			"Il modulo mette un campo dentro una carta <booldeck>: il campo non sarebbe rispondibile. Sposta i campi fuori dalle carte.",
			"The form puts a field inside a <booldeck> card: the field could not be answered. Move fields out of the cards."
		);
	}
	return undefined;
}

/** I file del modello non possono espandere il perimetro del progetto via symlink. */
export function imageSource(src: string, cwd: string): string {
	if (/^data:/i.test(src)) return src;
	if (/^https?:\/\//i.test(src)) {
		const url = new URL(src);
		if (url.username || url.password) throw new Error(tr("URL immagine con credenziali non ammesso", "Image URLs with credentials are not allowed"));
		return url.href;
	}
	const candidate = /^file:/i.test(src) ? fileURLToPath(src) : resolve(cwd, src);
	const root = realpathSync(cwd);
	const file = realpathSync(candidate);
	const rel = relative(root, file);
	if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel)) {
		throw new Error(tr("Immagine fuori dalla cartella del progetto", "Image is outside the project directory"));
	}
	return file;
}

/** Le immagini arrivano ai client come dati, mai come percorsi del computer host. */
async function prepareForm(form: HtmlForm, cwd: string, signal?: AbortSignal): Promise<void> {
	// Le carte `<booldeck>` possono contenere immagini: vanno caricate come
	// quelle delle sezioni, altrimenti il client mostra un `<img src="...">`
	// con un percorso che non puo' leggere.
	const lists = [...form.sections.map((section) => section.blocks), ...(form.cards ?? []).map((card) => card.blocks)];
	const count = lists.reduce((total, blocks) => total + blocks.filter((block) => block.kind === "image").length, 0);
	if (!count) return;
	let remaining = FORM_MEDIA_BYTES;
	for (const blocks of lists) {
		for (let index = 0; index < blocks.length; index++) {
			const block = blocks[index];
			if (block.kind !== "image") continue;
			try {
				if (signal?.aborted) throw signal.reason;
				const loaded = await loadFormImage(block.src, { cwd, signal });
				if (loaded.mime === "image/svg+xml") {
					blocks[index] = { kind: "svg", markup: new TextDecoder().decode(loaded.bytes), alt: block.alt };
					continue;
				}
				const maxBytes = Math.max(1024, Math.min(remaining, Math.floor(FORM_MEDIA_BYTES / Math.max(1, count))));
				// Caricato qui, non prima del ciclo: un modulo assente deve
				// diventare il testo di ripiego di quella immagine, non far
				// fallire l'intero form.
				const resizeImage = await loadResizeImage();
				const picture = await resizeImage({ bytes: loaded.bytes, mimeType: loaded.mime }, {
					maxWidth: 1280, maxHeight: 1280, maxBytes, excludeWebP: true
				});
				if (picture.decodeFailed || picture.buffer.byteLength > remaining) throw new Error(tr("Immagine troppo grande per il modulo", "Image is too large for the form"));
				remaining -= picture.buffer.byteLength;
				block.src = `data:${picture.mimeType};base64,${picture.data}`;
			} catch (error) {
				if (signal?.aborted) throw error;
				blocks[index] = {
					kind: "text", heading: false,
					spans: [{ text: `${block.alt || tr("Immagine", "Image")}: ${error instanceof Error ? error.message : tr("non disponibile", "unavailable")}` }]
				};
			}
		}
	}
}

interface ParsedSubmission { submission: AskFormSubmission; other: AskFormDraft["other"] }

/** La busta non puo' inserire file, valori o associazioni estranei al form. */
export function readSubmission(
	raw: string,
	form: HtmlForm,
	modules: FormModules,
	remember: (draft: AskFormDraft) => void
): ParsedSubmission {
	const value: unknown = JSON.parse(raw);
	if (!object(value) || (value.action !== "submit" && value.action !== "delegate") || !object(value.data) || !Array.isArray(value.annotations)) {
		throw new Error(tr("Risposta al modulo non valida", "Invalid form response"));
	}
	const fieldNames = new Set(form.fields.map((field) => field.name).filter(Boolean));
	const cards = form.cards ?? [];
	const cardNames = new Set(cards.map((card) => card.name).filter(Boolean));
	const hidden = new Set(form.hidden.map(([name]) => name));
	const names = new Set([...fieldNames, ...cardNames]);
	const clarifications: Record<string, string> = Object.create(null);
	if (value.clarifications !== undefined) {
		if (!object(value.clarifications)) throw new Error(tr("Chiarimento del modulo non valido", "Invalid form clarification"));
		for (const [name, text] of Object.entries(value.clarifications)) {
			if (!fieldNames.has(name) || typeof text !== "string") throw new Error(tr("Chiarimento del modulo non valido", "Invalid form clarification"));
			if (!text.trim()) throw new Error(tr("Scrivi il testo del chiarimento", "Write the clarification text"));
			clarifications[name] = text;
		}
	}
	const skipped: string[] = [];
	if (value.skipped !== undefined) {
		if (!Array.isArray(value.skipped)) throw new Error(tr("Risposta al modulo non valida", "Invalid form response"));
		for (const name of value.skipped) {
			if (typeof name !== "string" || !cardNames.has(name) || skipped.includes(name)) {
				throw new Error(tr("Risposta della carta non valida", "Invalid card answer"));
			}
			skipped.push(name);
		}
	}
	const data: AskFormData = Object.create(null);
	for (const [name, input] of Object.entries(value.data)) {
		if (!names.has(name) && !hidden.has(name)) throw new Error(tr("La risposta contiene un campo estraneo", "The response contains an unknown field"));
		if (Object.hasOwn(clarifications, name)) throw new Error(tr("Un chiarimento non puo' essere anche una risposta", "A clarification cannot also be an answer"));
		if (skipped.includes(name)) throw new Error(tr("Una carta saltata non puo' avere una risposta", "A skipped card cannot have an answer"));
		// Un booleano e' la risposta di una carta; un campo non lo accetta.
		if (typeof input === "boolean") {
			if (!cardNames.has(name) || fieldNames.has(name)) throw new Error(tr("Valore del campo non valido", "Invalid field value"));
		} else if (!(typeof input === "string" || (typeof input === "number" && Number.isFinite(input)) ||
			(Array.isArray(input) && input.every((entry) => typeof entry === "string")))) throw new Error(tr("Valore del campo non valido", "Invalid field value"));
		data[name] = input;
	}
	for (const [name, input] of form.hidden) {
		if (Object.hasOwn(clarifications, name) || skipped.includes(name)) continue;
		if (!names.has(name) || data[name] === undefined) data[name] = input;
	}
	const annotations: AskFormAnnotation[] = [];
	let imageLength = 0;
	const seen = new Set<string>();
	for (const entry of value.annotations) {
		if (!object(entry) || typeof entry.field !== "string" || !names.has(entry.field) || seen.has(entry.field) ||
			typeof entry.note !== "string" || !Array.isArray(entry.images)) throw new Error(tr("Annotazione del modulo non valida", "Invalid form annotation"));
		seen.add(entry.field);
		const images: ImagePart[] = [];
		for (const image of entry.images) {
			if (!object(image) || image.type !== "image" || typeof image.data !== "string" ||
				typeof image.mimeType !== "string" || !/^image\/(?:png|jpeg|webp|gif)$/i.test(image.mimeType)) {
				throw new Error(tr("Allegato immagine non valido", "Invalid image attachment"));
			}
			const imageData = normalizeAskImageData(image.data);
			if (!isAskImageData(imageData)) throw new Error(tr("Allegato immagine non valido", "Invalid image attachment"));
			imageLength += imageData.length;
			if (imageLength > IMAGE_BUDGET) throw new Error(tr("Gli allegati superano il limite della risposta", "Attachments exceed the response size limit"));
			images.push({ type: "image", data: imageData, mimeType: image.mimeType });
		}
		annotations.push({ field: entry.field, note: entry.note, images });
	}
	const other: AskFormDraft["other"] = Object.create(null);
	for (const field of form.fields) {
		if (!field.name || Object.hasOwn(clarifications, field.name)) continue;
		let input = data[field.name];
		if (field.kind === "text") {
			if (input !== undefined && Array.isArray(input)) throw new Error(tr("Valore testuale non valido", "Invalid text value"));
			input = modules.textValue(field, input === undefined ? "" : String(input));
			data[field.name] = input;
		} else if (input !== undefined) {
			const multiple = field.multi && field.options.length > 1;
			if (multiple !== Array.isArray(input) || (!multiple && typeof input !== "string")) throw new Error(tr("Scelta non valida", "Invalid choice"));
			const chosen = Array.isArray(input) ? input : [String(input)];
			const hiddenFallback = form.hidden.some(([name, fallback]) => name === field.name && fallback === input);
			const extra = chosen.filter((item) => !field.options.some((option) => !option.disabled && option.value === item));
			if (extra.length && !hiddenFallback && (!field.other || extra.length > 1)) throw new Error(tr("Opzione non disponibile", "Unavailable option"));
			if (extra.length && !hiddenFallback) other[field.name] = { enabled: true, text: extra[0] };
		}
	}
	const draftData: AskFormData = { ...data };
	for (const card of cards) {
		if (!card.name) continue;
		const input = data[card.name];
		// Una carta saltata resta fuori; un `<input type="hidden">` con lo
		// stesso nome e' l'unico valore non booleano ammesso.
		if (input !== undefined && typeof input !== "boolean" && !form.hidden.some(([name, fallback]) => name === card.name && fallback === input)) {
			throw new Error(tr("Risposta della carta non valida", "Invalid card answer"));
		}
	}
	for (const field of form.fields) {
		if (field.kind !== "choice" || !other[field.name]?.enabled) continue;
		const input = draftData[field.name];
		if (Array.isArray(input)) {
			draftData[field.name] = input.filter((item) => field.options.some((option) => !option.disabled && option.value === item));
		} else delete draftData[field.name];
	}
	remember({
		data: draftData,
		annotations,
		other,
		...(skipped.length > 0 ? { skipped } : {}),
		...(Object.keys(clarifications).length > 0 ? { clarifications } : {})
	});
	if (value.action === "submit") {
		const questions = modules.fieldQuestions(form);
		for (const field of form.fields) {
			if (!field.name) continue;
			// Il dubbio dichiarato sostituisce la risposta: non si inventa un
			// valore per far passare un campo obbligatorio.
			if (Object.hasOwn(clarifications, field.name)) continue;
			const error = modules.fieldError(field, data[field.name]);
			if (error) throw new Error(`${questions.get(field) || field.name}: ${error}`);
		}
	}
	return {
		submission: {
			action: value.action,
			data,
			annotations,
			...(Object.keys(clarifications).length > 0 ? { clarifications } : {}),
			...(skipped.length > 0 ? { skipped } : {})
		},
		other
	};
}

async function prepareAttachments(submission: AskFormSubmission, ctx: ToolContext): Promise<void> {
	const count = submission.annotations.reduce((total, annotation) => total + annotation.images.length, 0);
	if (!count) return;
	const model = ctx.models?.current() ?? ctx.model;
	if (!model?.input?.includes("image")) throw new Error(tr("Il modello attuale non supporta immagini. Cambia modello o rimuovi gli allegati.", "The current model does not support images. Change model or remove the attachments."));
	const resizeImage = await loadResizeImage();
	let total = 0;
	for (const annotation of submission.annotations) {
		for (let index = 0; index < annotation.images.length; index++) {
			const original = annotation.images[index];
			const image = await resizeImage(original, { maxBytes: Math.floor(IMAGE_BUDGET * 0.75 / count), excludeWebP: true });
			if (image.decodeFailed) throw new Error(tr("Impossibile leggere un allegato immagine", "An image attachment could not be decoded"));
			total += image.data.length;
			if (total > IMAGE_BUDGET) throw new Error(tr("Gli allegati superano il limite della risposta", "Attachments exceed the response size limit"));
			annotation.images[index] = { type: "image", data: image.data, mimeType: image.mimeType };
		}
	}
}

interface FormOutcome { submission: AskFormSubmission; form: HtmlForm; questions: Record<string, string> }

/** Apre il modulo nella GUI e ripete finche' la risposta e' valida; `undefined` se l'utente lo chiude. */
async function openForm(html: string, toolCallId: string, ctx: ToolContext, signal?: AbortSignal, reopened = false): Promise<FormOutcome | undefined> {
	// Il parser canonico arriva a runtime: se manca, l'errore e' esplicito.
	const modules = await loadFormModules();
	const form = modules.parseHtmlForm(html);
	// Un blocco che il frontend non sa disegnare non deve arrivare
	// alla GUI: la busta verrebbe scartata e l'agente resterebbe
	// con un editor JSON al posto del modulo.
	const problem = formBlockProblem(form);
	if (problem) throw new Error(problem);
	// omp 19.2/19.3 non manda `cards`: il modello del frontend le vuole.
	form.cards = form.cards ?? [];
	const questions = Object.fromEntries([...modules.fieldQuestions(form)].map(([field, question]) => [field.name, question]));
	const marks = formChoiceMarks(form, html);
	await prepareForm(form, ctx.cwd || process.cwd(), signal);
	const request: AskFormRequest = {
		version: 1, toolCallId, title: tr("Domanda dell'agente", "Agent question"), html,
		form: { ...form, questions },
		defaults: formDefaults(form, modules.defaultFormData(form), marks.current),
		...(Object.keys(marks.current).length > 0 ? { current: marks.current } : {}),
		...(Object.keys(marks.recommended).length > 0 ? { recommended: marks.recommended } : {}),
		...(reopened ? { reopened } : {})
	};
	// Studio Design toglie «L'agente sta lavorando»: chi aspetta una risposta e' fermo.
	(globalThis as Record<symbol, (() => void) | undefined>)[Symbol.for("omp-studio.question-open")]?.();
	for (;;) {
		const answer = await ctx.ui.editor(`${TITLE_PREFIX}${JSON.stringify({ version: 1, toolCallId })}`, JSON.stringify(request), { signal });
		if (answer === undefined) return undefined;
		try {
			const { submission } = readSubmission(answer, form, modules, (draft) => { request.draft = draft; });
			await prepareAttachments(submission, ctx);
			return { submission, form, questions };
		} catch (error) {
			if (signal?.aborted) throw error;
			request.error = error instanceof Error ? error.message : tr("Risposta non valida", "Invalid response");
		}
	}
}

interface FormAnswer { name: string; question: string; answer: string | string[] }

/** Le risposte leggibili che il tool nativo scrive in `details.answers`. */
function formAnswers({ submission, form, questions }: FormOutcome): FormAnswer[] {
	const plain = (spans: FormSpan[]): string => spans.map((span) => span.text).join("").trim();
	const answers: FormAnswer[] = [];
	for (const field of form.fields) {
		const value = submission.data[field.name];
		if (!field.name || value === undefined) continue;
		const label = (item: string): string => {
			if (field.kind !== "choice") return item;
			const option = field.options.find((entry) => entry.value === item);
			return option ? plain(option.label) || item : `Other: ${item}`;
		};
		answers.push({
			name: field.name,
			question: questions[field.name] || field.name,
			answer: Array.isArray(value) ? value.map(label) : label(String(value))
		});
	}
	for (const card of form.cards ?? []) {
		const value = submission.data[card.name];
		if (!card.name || typeof value !== "boolean") continue;
		const first = card.blocks.find((block) => block.kind === "text");
		answers.push({
			name: card.name,
			question: (first?.kind === "text" && plain(first.spans)) || card.name,
			answer: value ? card.yes : card.no
		});
	}
	return answers;
}

/** Aggiunge a `base` delega, chiarimenti, note e immagini dell'utente. */
function composeResult(accepted: AskFormSubmission, base: (TextPart | ImagePart)[], answers: { name: string; question: string }[], fieldQuestions: Record<string, string>): { content: (TextPart | ImagePart)[]; details: Record<string, unknown> } {
	const content: (TextPart | ImagePart)[] = accepted.action === "delegate"
		? [{ type: "text" as const, text: `The user explicitly delegates this decision to you. Current form values (not a completed confirmation):\n${JSON.stringify(accepted.data, null, 2)}` }]
		: [...base];
	const questionFor = (field: string): string => answers.find((answer) => answer.name === field)?.question || fieldQuestions[field] || field;
	const clarifications: { field: string; question: string; text: string }[] = [];
	for (const [field, text] of Object.entries(accepted.clarifications ?? {})) {
		const question = questionFor(field);
		clarifications.push({ field, question, text });
		content.push({
			type: "text",
			text: `User asks for clarification — ${question}:\n${text}\n(The user did not answer or approve this item; answer the question and do not treat this as consent. Continue only independent work already authorized.)`
		});
	}
	if (accepted.skipped?.length) content.push({ type: "text", text: `Skipped (neither approved nor declined): ${JSON.stringify(accepted.skipped)}` });
	if (accepted.annotations.length) content.push({ type: "text", text: "Read each note or image together with its answer. If the combination is not possible, ask before proceeding. A note alone grants no permission." });
	const annotations: { field: string; note: string; imageCount: number; imageIndices: number[] }[] = [];
	for (const annotation of accepted.annotations) {
		const caption = questionFor(annotation.field);
		if (annotation.note.trim()) content.push({ type: "text", text: `User note — ${caption}:\n${annotation.note}` });
		const imageIndices: number[] = [];
		for (const image of annotation.images) {
			content.push({ type: "text", text: `User attachment — ${caption}` });
			imageIndices.push(content.length);
			content.push(image);
		}
		annotations.push({ field: annotation.field, note: annotation.note, imageCount: annotation.images.length, imageIndices });
	}
	return {
		content,
		details: {
			annotations,
			delegated: accepted.action === "delegate",
			...(clarifications.length > 0 ? { clarifications } : {}),
			...(accepted.skipped?.length ? { skipped: accepted.skipped } : {})
		}
	};
}

// Domanda rimasta senza risposta alla chiusura della sessione (ASK-033). La
// chiamata originale e' gia' chiusa in omp e via RPC non si puo' riaprire: il
// modulo torna da un comando e la risposta parte come messaggio dell'utente,
// legata alla domanda da `details.toolCallId`.
const ASK_COMMAND = "studio-ask";
const ASK_ANSWER_TYPE = "studio-ask-answer";
const ASK_DISMISSED_TYPE = "studio-ask-dismissed";

/** Errori che omp registra quando la domanda cade con il processo o con il turno, non per scelta dell'utente. */
const ASK_INTERRUPTED = /^(?:RPC client disconnected|Ask input was cancelled)/;

export interface SavedAsk {
	toolCallId: string;
	html: string;
	/** Falso se omp e' stato ucciso prima di registrare l'esito: allora la domanda non e' nel contesto del modello. */
	recorded: boolean;
}

/**
 * Cerca una domanda nel ramo attivo. Con `toolCallId` la restituisce sempre;
 * senza, solo se la conversazione e' ferma li': interrotta, senza messaggi
 * successivi e non gia' chiusa dall'utente dopo una riapertura.
 */
export function findSavedAsk(branch: readonly unknown[], toolCallId?: string): SavedAsk | undefined {
	const results = new Map<unknown, { interrupted: boolean }>();
	const dismissed = new Set<unknown>();
	for (let index = branch.length - 1; index >= 0; index--) {
		const entry = branch[index];
		if (!object(entry)) continue;
		if (entry.type === "custom" && entry.customType === ASK_DISMISSED_TYPE && object(entry.data)) {
			dismissed.add(entry.data.toolCallId);
			continue;
		}
		if (entry.type === "custom_message" && entry.customType === ASK_ANSWER_TYPE && !toolCallId) return undefined;
		if (entry.type !== "message" || !object(entry.message)) continue;
		const { role, content } = entry.message;
		const blocks = Array.isArray(content) ? content.filter(object) : [];
		if (role === "toolResult") {
			const text = blocks.map((block) => typeof block.text === "string" ? block.text : "").join("");
			results.set(entry.message.toolCallId, { interrupted: entry.message.isError === true && ASK_INTERRUPTED.test(text) });
			continue;
		}
		if (role === "user" && !toolCallId) return undefined;
		if (role !== "assistant") continue;
		for (const block of blocks) {
			if (block.type !== "toolCall" || block.name !== "ask" || typeof block.id !== "string" ||
				!object(block.arguments) || typeof block.arguments.html !== "string") continue;
			const result = results.get(block.id);
			if (toolCallId ? block.id === toolCallId : !dismissed.has(block.id) && (!result || result.interrupted)) {
				return { toolCallId: block.id, html: block.arguments.html, recorded: result !== undefined };
			}
		}
		// Il messaggio vuoto che omp aggiunge dopo un'interruzione non e' un seguito.
		const followed = blocks.some((block) => block.type === "toolCall" || (typeof block.text === "string" && block.text.trim()));
		if (followed && !toolCallId) return undefined;
	}
	return undefined;
}

/** Attende la domanda precedente; un abort durante l'attesa esce senza aprire il modulo. */
function untilSettled(prior: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
	if (!signal) return prior;
	signal.throwIfAborted();
	const { promise, resolve, reject } = Promise.withResolvers<void>();
	const onAbort = () => reject(signal.reason);
	signal.addEventListener("abort", onAbort, { once: true });
	void prior.then(() => {
		signal.removeEventListener("abort", onAbort);
		resolve();
	});
	return promise;
}

export default function studioAskExtension(pi: StudioApi): void {
	if (process.env.OMP_STUDIO_ASK !== "1") return;
	// Da omp 19.4.2 le chiamate di uno stesso messaggio partono insieme e
	// `concurrency: "exclusive"` viene ignorato (resta per 19.2-19.4.1): le
	// domande si mettono in fila qui, una sola superficie form alla volta.
	let askQueue: Promise<void> = Promise.resolve();
	const reopened = new Set<string>();

	async function reopen({ html, toolCallId, recorded }: SavedAsk, ctx: ToolContext): Promise<void> {
		const sessionId = ctx.sessionManager?.getSessionId?.();
		const prior = askQueue;
		const { promise: turn, resolve: release } = Promise.withResolvers<void>();
		askQueue = prior.then(() => turn);
		try {
			await prior;
			const outcome = await openForm(html, toolCallId, ctx, undefined, true);
			// Una sessione cambiata nel frattempo non riceve la risposta di un'altra.
			if (ctx.sessionManager?.getSessionId?.() !== sessionId) return;
			if (!outcome) {
				pi.appendEntry?.(ASK_DISMISSED_TYPE, { toolCallId });
				return;
			}
			const answers = formAnswers(outcome);
			const composed = composeResult(outcome.submission, [
				{ type: "text", text: `User answers:\n${JSON.stringify(outcome.submission.data, null, 2)}` }
			], answers, outcome.questions);
			pi.sendMessage?.({
				customType: ASK_ANSWER_TYPE,
				// In coda, non in testa: gli indici delle immagini restano validi.
				content: [...composed.content, {
					type: "text",
					text: "(This is the user's answer to your earlier `ask` form, whose call was interrupted before the answer arrived. Treat it as the result of that call and continue from there.)" +
						(recorded ? "" : `\nThe form you had asked:\n${html}`)
				}],
				display: true,
				attribution: "user",
				details: { toolCallId, html, answers, ...composed.details }
			}, { triggerTurn: true });
		} finally {
			release();
		}
	}

	pi.registerCommand?.(ASK_COMMAND, {
		description: tr("Riapre una domanda rimasta senza risposta (uso interno della GUI di Studio)", "Reopens an unanswered question (internal Studio GUI use)"),
		handler: async (args, ctx) => {
			// `resume` cerca da solo la domanda interrotta; `reopen <id>` e' il clic dell'utente.
			const [op, toolCallId] = args.trim().split(/\s+/);
			if (op !== "resume" && (op !== "reopen" || !toolCallId)) return;
			if (!ctx.hasUI || ctx.agent?.kind === "sub" || ctx.isIdle?.() === false) return;
			const ask = findSavedAsk(ctx.sessionManager?.getBranch?.() ?? [], op === "reopen" ? toolCallId : undefined);
			if (!ask || reopened.has(ask.toolCallId)) return;
			reopened.add(ask.toolCallId);
			// Fuori dal gestore: il prompt RPC non resta appeso finche' l'utente risponde.
			setTimeout(() => {
				void reopen(ask, ctx)
					.catch((error: unknown) => {
						ctx.ui.notify?.(tr("Domanda non riaperta: ", "Question not reopened: ") + (error instanceof Error ? error.message : String(error)), "error");
					})
					.finally(() => reopened.delete(ask.toolCallId));
			}, 0);
		}
	});
	pi.registerTool({
		name: "ask", label: "Ask", approval: "read", strict: true, concurrency: "exclusive", loadMode: "discoverable",
		description: "Ask the user to fill in one HTML <form>. Use semantic HTML: fieldset/legend, labels, radio and checkbox groups, selects, text/number/date/email/url inputs, and textareas. Every control needs a name. Context may contain paragraphs, lists, tables, code, images (HTTP(S), data URI, or project-local file) and inline SVG; explain alternatives in prose with concrete references instead of forcing a comparison table, and keep the recommendation advisory. Do not add scripts, styles, submit buttons, or file inputs: Studio owns presentation and Submit/Cancel. Radio and checkbox groups automatically get a free-text Other answer. Recommendations and verified current values: a suggestion is never preselected. Mark a suggested single-choice option with data-recommended (or checked; Studio shows it as recommended and does not select it). Mark a verified current single-choice setting with data-current on that option: Studio labels it Current and preserves it in the initial draft. If provenance is uncertain, leave it unmarked so the field starts empty. For text/number/date fields, set value only for a verified current value. Clarifications: the user can ask for clarification with their own text on any field. A clarification is a question, not an answer or consent, and replaces an answer even for a required field; never treat it as approval. Continue only with independent work already authorized; do not infer partial consent for an indivisible permission from a note or clarification. Quick yes/no: for a single quick decision, put exactly one radio group with two options labeled Yes and No (or the user's language, e.g. Si/No) and values yes/no in the form, with no other fields; Studio shows a compact quick row. Cards: use <booldeck> of <card name=\"...\"> for independent yes/no ideas (not for permissions). Each card's first text is its question; cards may contain pictures and context, and the user can answer yes, answer no, or skip. Skipped cards are omitted from answers; cards also accept notes and screenshots. A <booldeck> form holds only cards, no other controls. The user can add notes and screenshots to any field or card. Receive submitted named values as JSON, plus user clarifications, notes and actual image content in this same tool result. The form waits for explicit submission; it never submits defaults on inactivity.",
		parameters: pi.zod.object({ html: pi.zod.string().describe("One semantic HTML <form> with named controls") }),
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			if (!ctx.hasUI || ctx.agent?.kind === "sub" || !ctx.invokeTool) {
				throw new Error(tr("Il modulo richiede la sessione interattiva principale e omp 19.2.0 o successivo.", "The form requires the main interactive session and omp 19.2.0 or later."));
			}
			const prior = askQueue;
			const { promise: turn, resolve: release } = Promise.withResolvers<void>();
			// La successiva aspetta anche le precedenti: un abort in attesa non scavalca la fila.
			askQueue = prior.then(() => turn);
			try {
				await untilSettled(prior, signal);
			} catch (error) {
				release();
				throw error;
			}
			// Da omp 19 il contesto UI RPC e' una classe con `formDialog` come getter
			// senza setter: l'assegnazione fallisce, una proprieta' propria lo copre.
			const previous = Object.getOwnPropertyDescriptor(ctx.ui, "formDialog");
			let accepted: AskFormSubmission | undefined;
			let fieldQuestions: Record<string, string> = Object.create(null);
			let opened = false;
			try {
				// RPC usa lo stesso oggetto pubblico per i tool e per le estensioni.
				// Il tool nativo conserva schema, cancel, steer e bookkeeping.
				const studioFormDialog: StudioUi["formDialog"] = async (html, options) => {
					opened = true;
					const outcome = await openForm(html, toolCallId, ctx, options?.signal ?? signal);
					if (!outcome) return undefined;
					accepted = outcome.submission;
					fieldQuestions = outcome.questions;
					return { data: accepted.data };
				};
				Object.defineProperty(ctx.ui, "formDialog", { value: studioFormDialog, writable: true, configurable: true, enumerable: true });
				const result = await ctx.invokeTool({ html: params.html }, { signal, onUpdate });
				if (!opened && !result.isError && !(Array.isArray(result.details?.answers) && result.details.answers.length === 0)) {
					throw new Error(tr("OMP non ha aperto la superficie form di Studio.", "OMP did not open Studio's form surface."));
				}
				if (!accepted) return result;
				const answers = result.details && Array.isArray(result.details.answers)
					? result.details.answers as { name: string; question: string }[]
					: [];
				const composed = composeResult(accepted, result.content, answers, fieldQuestions);
				return { ...result, content: composed.content, details: { ...result.details, ...composed.details } };
			} finally {
				// Prima lo sblocco: un ripristino fallito non deve lasciare la domanda aperta.
				release();
				if (previous) Object.defineProperty(ctx.ui, "formDialog", previous);
				else delete ctx.ui.formDialog;
			}
		}
	});
}
