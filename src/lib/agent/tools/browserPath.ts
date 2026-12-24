/**
 * Percorso dell'agente nel browser (BRW-006…BRW-011).
 *
 * Con omp 19 il browser si usa dentro le celle `eval`: ogni azione arriva come
 * evento `{ op: 'browser', detail }` in `details.cells[].statusEvents`, nella
 * forma `scheda.verbo(argomenti)`, e gli screenshot come blocchi immagine del
 * risultato, nello stesso ordine. Qui si ricostruisce la sequenza dei passi:
 * niente si riesegue e niente si deduce. Uno scatto che non si riesce ad
 * abbinare resta dichiarato come tale.
 */

import { m } from '#lib/paraglide/messages.js';
import type { AgentToolResult } from '../wire';
import { asRecord, num, recordList, resultImages, str } from './types';

export type BrowserStepKind =
	| 'open'
	| 'goto'
	| 'reload'
	| 'back'
	| 'forward'
	| 'click'
	| 'fill'
	| 'press'
	| 'select'
	| 'upload'
	| 'hover'
	| 'scroll'
	| 'drag'
	| 'wait'
	| 'script'
	| 'read'
	| 'screenshot'
	| 'emulate'
	| 'close'
	| 'other'
	| 'error';

export interface BrowserShot {
	data: string;
	mimeType: string;
}

export interface BrowserStep {
	id: string;
	kind: BrowserStepKind;
	/** Verbo di omp: si mostra solo quando il tipo di passo non e' noto. */
	verb: string;
	tab?: string;
	/** Elemento, indirizzo, tasto o coordinate, gia' ripuliti. */
	target?: string;
	/** Testo scritto o scelto; assente quando `hidden`. */
	value?: string;
	/** Il valore c'era ma sembra un segreto, oppure lo ha gia' coperto omp. */
	hidden: boolean;
	error?: string;
	/** Passi uguali consecutivi riuniti in uno. */
	count: number;
	/** Ultimo indirizzo aperto nella scheda, non quello raggiunto con un clic. */
	page?: string;
	shot?: BrowserShot;
	/** Lo scatto non si puo' collegare con certezza a un passo. */
	unplaced: boolean;
}

export interface BrowserPath {
	steps: BrowserStep[];
	/** Passi che omp ha tolto dall'elenco perche' troppi. */
	omitted: number;
}

const KINDS: Record<string, BrowserStepKind> = {
	goto: 'goto',
	pushState: 'goto',
	reload: 'reload',
	back: 'back',
	forward: 'forward',
	click: 'click',
	dblclick: 'click',
	clickAt: 'click',
	mouseDown: 'click',
	check: 'click',
	uncheck: 'click',
	fill: 'fill',
	type: 'fill',
	press: 'press',
	keyDown: 'press',
	select: 'select',
	uploadFile: 'upload',
	hover: 'hover',
	mouseMove: 'hover',
	focus: 'hover',
	wheel: 'scroll',
	scroll: 'scroll',
	scrollIntoView: 'scroll',
	drag: 'drag',
	waitFor: 'wait',
	waitForSelector: 'wait',
	waitForUrl: 'wait',
	waitForText: 'wait',
	waitForDownload: 'wait',
	evaluate: 'script',
	run: 'script',
	addInitScript: 'script',
	screenshot: 'screenshot',
	emulate: 'emulate',
	close: 'close',
	url: 'read',
	title: 'read',
	observe: 'read',
	ariaSnapshot: 'read',
	a11y: 'read',
	extract: 'read',
	form: 'read',
	text: 'read',
	html: 'read',
	value: 'read',
	attr: 'read',
	count: 'read',
	box: 'read',
	boundingBox: 'read',
	styles: 'read',
	isVisible: 'read',
	isHidden: 'read',
	isEnabled: 'read',
	isChecked: 'read',
	console: 'read',
	errors: 'read',
	clearConsole: 'read',
	requests: 'read',
	request: 'read',
	frames: 'read',
	pageDialogs: 'read',
	metrics: 'read',
	vitals: 'read',
	downloads: 'read'
};

/* ------------------------------------------------------------- segreti --- */

const SENSITIVE_FIELD =
	/passw(?:or)?d|passcode|passphrase|\bpwd\b|secret|token|\botp\b|\b2fa\b|\bmfa\b|\bpin\b|\bcvv\b|\bcvc\b|api[-_ ]?key|one-time|verification|\bcod(?:e|ice)\b|cc-number|card[-_ ]?number|\biban\b/i;
const SECRET_VALUE =
	/^(?:(?:sk|pk|rk)[-_]|gh[opsu]_|github_pat_|xox[abp]-|eyJ)[\w.-]{12,}$|^[A-Fa-f0-9]{32,}$/;
const SENSITIVE_PARAM =
	/(?:token|secret|passw|api[-_]?key|signature)|^(?:key|code|auth|sig|pwd|pin|otp)$/i;
const COVER = '•••';

/** Toglie credenziali e parametri segreti da un indirizzo. */
export function safeUrl(url: string): string {
	if (url.startsWith('data:')) return 'data:…';
	return url
		.replace(/:\/\/[^/@\s?#]+@/, '://')
		.replace(/([?&#])([^=&#]+)=([^&#]*)/g, (whole, mark: string, name: string) =>
			SENSITIVE_PARAM.test(name) ? `${mark}${name}=${COVER}` : whole
		);
}

function coverSecrets(text: string): string {
	return text
		.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, `$1 ${COVER}`)
		.replace(/((?:token|secret|password|api[_-]?key)\s*[:=]\s*["']?)[\w.~+/-]{6,}/gi, `$1${COVER}`)
		.replace(/https?:\/\/[^\s"'<>)]+/g, safeUrl);
}

/* ------------------------------------------------------------- lettura --- */

interface Call {
	tab?: string;
	verb: string;
	args: string;
	rest: string;
}

/** Fine della parentesi aperta prima di `from`, saltando le stringhe. */
function closingParen(text: string, from: number): number {
	let depth = 1;
	let quote = '';
	for (let i = from; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
		else if (ch === '(') depth++;
		else if (ch === ')' && --depth === 0) return i;
	}
	return text.length;
}

/** Il nome della scheda puo' contenere spazi e punti: si ferma al primo `.verbo(`. */
function parseCall(text: string): Call | null {
	const head = /^([^("\n]*?)\.(\w+)\(/.exec(text);
	if (!head) return null;
	const start = head[0].length;
	const end = closingParen(text, start);
	return { tab: head[1] || undefined, verb: head[2], args: text.slice(start, end), rest: text.slice(end + 1) };
}

/** Argomenti di primo livello; quelli che non sono JSON restano come testo. */
function splitArgs(source: string): unknown[] {
	const parts: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < source.length; i++) {
		const ch = source[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'") quote = ch;
		else if ('([{'.includes(ch)) depth++;
		else if (')]}'.includes(ch)) depth--;
		else if (ch === ',' && depth === 0) {
			parts.push(source.slice(start, i));
			start = i + 1;
		}
	}
	if (source.slice(start).trim()) parts.push(source.slice(start));
	return parts.map((part) => {
		try {
			return JSON.parse(part) as unknown;
		} catch {
			return part.trim();
		}
	});
}

const READABLE_SELECTOR = /^(?:text|aria|label|placeholder|title|alt)\/(.+)$/s;

function readableTarget(value: unknown): string | undefined {
	if (typeof value !== 'string' || !value) return undefined;
	const named = READABLE_SELECTOR.exec(value);
	return named ? `«${named[1]}»` : value;
}

type ParsedStep = Omit<BrowserStep, 'id' | 'count' | 'unplaced'> & { silent?: boolean };

function stepFromCall(call: Call): ParsedStep {
	let { verb, args: raw, rest } = call;
	let holder: string | undefined;
	let anonymous = false;
	// `id`, `ref` e `frame` portano a un elemento: il passo vero e' la chiamata dopo.
	while (verb === 'id' || verb === 'ref' || verb === 'frame') {
		const next = parseCall(rest);
		if (!next) break;
		if (verb !== 'frame') {
			holder = `#${String(splitArgs(raw)[0] ?? '')}`;
			anonymous = true;
		}
		({ verb, args: raw, rest } = next);
	}
	const kind = Object.hasOwn(KINDS, verb) ? KINDS[verb] : 'other';
	const step: ParsedStep = { kind, verb, tab: call.tab, hidden: false };
	if (kind === 'screenshot') {
		step.silent = /"silent"\s*:\s*true/.test(raw);
		return step;
	}
	// Codice, letture e verbi sconosciuti: gli argomenti possono contenere
	// qualunque cosa (cookie, intestazioni), quindi non si mostrano.
	if (['script', 'read', 'emulate', 'close', 'other'].includes(kind)) return step;

	const args = splitArgs(raw);
	if (kind === 'goto') {
		step.target = typeof args[0] === 'string' ? safeUrl(args[0]) : undefined;
		return step;
	}
	if (typeof args[0] === 'number' && typeof args[1] === 'number') {
		step.target = `${args[0]}, ${args[1]}`;
		return step;
	}
	if (kind !== 'fill' && kind !== 'select') {
		step.target = holder ?? readableTarget(args[0]);
		if (kind === 'drag') {
			const to = readableTarget(args[1]);
			if (step.target && to) step.target = `${step.target} → ${to}`;
		}
		return step;
	}
	step.target = holder ?? readableTarget(args[0]);
	const values = holder ? args : args.slice(1);
	const value = values
		.filter((entry) => typeof entry === 'string' || typeof entry === 'number')
		.join(', ');
	// Di un elemento preso per numero non si sa che campo sia: nel dubbio si copre.
	step.hidden =
		value === '<hidden>' ||
		((kind === 'fill' || kind === 'select') && anonymous) ||
		SENSITIVE_FIELD.test(step.target ?? '') ||
		SECRET_VALUE.test(value);
	if (!step.hidden) step.value = value;
	return step;
}

function stepFromError(message: string): ParsedStep {
	const call = message.startsWith('tab.') ? parseCall(message) : null;
	if (!call) {
		return { kind: 'error', verb: '', hidden: false, error: coverSecrets(message) };
	}
	const step = stepFromCall({ ...call, tab: undefined });
	const reason = call.rest.trim().replace(/^[:;]\s*/, '');
	// La chiamata e' gia' nel passo: ripeterla qui riporterebbe il valore scritto.
	step.error = coverSecrets(reason || message.slice(0, message.indexOf('(')));
	return step;
}

function stepFromEvent(event: Record<string, unknown>): ParsedStep | null {
	const error = str(event.error);
	if (error) return stepFromError(error);
	const detail = str(event.detail);
	if (!detail) return null;
	const opened = /^open (.+?)(?: ([a-z][\w+.-]*:\S*))?$/is.exec(detail);
	if (opened) {
		return {
			kind: 'open',
			verb: 'open',
			tab: opened[1],
			hidden: false,
			target: opened[2] ? safeUrl(opened[2]) : undefined
		};
	}
	const closed = /^close (.+)$/s.exec(detail);
	if (closed) return { kind: 'close', verb: 'close', tab: closed[1], hidden: false };
	const call = parseCall(detail);
	return call ? stepFromCall(call) : null;
}

function sameStep(a: BrowserStep, b: BrowserStep): boolean {
	if (a.kind !== b.kind || a.tab !== b.tab || a.error || b.error || a.kind === 'screenshot') return false;
	if (a.kind === 'script' || a.kind === 'read') return true;
	return a.verb === b.verb && a.target === b.target && a.value === b.value && a.hidden === b.hidden;
}

function parseCell(result: AgentToolResult): BrowserPath | null {
	const details = asRecord(result.details);
	const parsed: ParsedStep[] = [];
	for (const cell of recordList(details?.cells)) {
		for (const event of recordList(cell.statusEvents)) {
			if (event.op !== 'browser') continue;
			const step = stepFromEvent(event);
			if (step) parsed.push(step);
		}
	}
	if (parsed.length === 0) return null;

	const omitted = num(details?.statusEventsElided) ?? 0;
	const images = resultImages(result);
	const shots = parsed.filter((step) => step.kind === 'screenshot' && !step.silent && !step.error);
	// Un'immagine per scatto: solo cosi' l'ordine dice a quale passo appartiene.
	const aligned = images.length === shots.length;
	// Se il file dell'immagine manca, omp lascia il riferimento `blob:sha256:`.
	if (aligned) {
		shots.forEach((step, index) => {
			if (!images[index].data.startsWith('blob:')) step.shot = images[index];
		});
	}

	const steps: BrowserStep[] = [];
	for (const { silent: _silent, ...step } of parsed) {
		const next: BrowserStep = { ...step, id: String(steps.length), count: 1, unplaced: false };
		const previous = steps[steps.length - 1];
		if (previous && sameStep(previous, next)) previous.count++;
		else steps.push(next);
	}
	if (!aligned) {
		for (const shot of images) {
			if (shot.data.startsWith('blob:')) continue;
			steps.push({
				id: String(steps.length),
				kind: 'screenshot',
				verb: 'screenshot',
				hidden: false,
				count: 1,
				shot,
				unplaced: true
			});
		}
	}
	return { steps, omitted };
}

// Il transcript si ridisegna a ogni frammento di risposta: una cella finita non
// cambia piu', quindi si legge una volta sola.
const cache = new WeakMap<object, BrowserPath | null>();

/**
 * Passi nel browser di una cella `eval`; `null` se la cella non lo usa. Gli id
 * valgono dentro la cella: `joinBrowserCells` li rende unici nel transcript.
 */
export function browserCellPath(result: AgentToolResult | null | undefined): BrowserPath | null {
	if (!result) return null;
	const known = cache.get(result);
	if (known !== undefined) return known;
	const path = parseCell(result);
	cache.set(result, path);
	return path;
}

/** Quello che serve di una voce del transcript, senza dipendere dalla sessione. */
export interface BrowserPathEntry {
	kind: string;
	toolName?: string;
	toolCallId?: string;
	result?: AgentToolResult;
}

/** Riunisce piu' celle dello stesso turno, con l'indirizzo della scheda per ogni passo. */
export function joinBrowserCells(entries: readonly BrowserPathEntry[]): BrowserPath {
	const pages = new Map<string, string>();
	const steps: BrowserStep[] = [];
	let omitted = 0;
	let lastTab: string | undefined;
	for (const entry of entries) {
		if (entry.kind !== 'tool' || entry.toolName !== 'eval') continue;
		const path = browserCellPath(entry.result);
		if (!path) continue;
		omitted += path.omitted;
		for (const step of path.steps) {
			// Un errore non dice la scheda: vale quella usata per ultima.
			const tab = step.tab ?? (step.unplaced ? undefined : lastTab);
			if (tab) lastTab = tab;
			if (tab && step.target && !step.error && (step.kind === 'open' || step.kind === 'goto')) {
				pages.set(tab, step.target);
			}
			steps.push({
				...step,
				id: `${entry.toolCallId ?? ''}:${step.id}`,
				tab,
				page: tab ? pages.get(tab) : undefined
			});
		}
	}
	return { steps, omitted };
}

/** Percorso dell'intero turno a cui appartiene una chiamata. */
export function browserTurnPath(entries: readonly BrowserPathEntry[], toolCallId: string): BrowserPath {
	const at = entries.findIndex((entry) => entry.kind === 'tool' && entry.toolCallId === toolCallId);
	if (at < 0) return { steps: [], omitted: 0 };
	let from = at;
	while (from > 0 && entries[from - 1].kind !== 'user') from--;
	let to = at + 1;
	while (to < entries.length && entries[to].kind !== 'user') to++;
	return joinBrowserCells(entries.slice(from, to));
}

/** Schermata da mostrare su un passo: la sua, la prima dopo, altrimenti l'ultima prima. */
export function shotForStep(
	steps: readonly BrowserStep[],
	index: number
): { index: number; when: 'here' | 'after' | 'before' } | null {
	if (steps[index]?.shot) return { index, when: 'here' };
	const tab = steps[index]?.tab;
	const usable = (step: BrowserStep) => step.shot && !step.unplaced && step.tab === tab;
	for (let i = index + 1; i < steps.length; i++) if (usable(steps[i])) return { index: i, when: 'after' };
	for (let i = index - 1; i >= 0; i--) if (usable(steps[i])) return { index: i, when: 'before' };
	return null;
}

/* --------------------------------------------------------------- testi --- */

export function browserStepLabel(step: BrowserStep): string {
	switch (step.kind) {
		case 'open': return m.bpath_step_open();
		case 'goto': return m.bpath_step_goto();
		case 'reload': return m.bpath_step_reload();
		case 'back': return m.bpath_step_back();
		case 'forward': return m.bpath_step_forward();
		case 'click': return m.bpath_step_click();
		case 'fill': return m.bpath_step_fill();
		case 'press': return m.bpath_step_press();
		case 'select': return m.bpath_step_select();
		case 'upload': return m.bpath_step_upload();
		case 'hover': return m.bpath_step_hover();
		case 'scroll': return m.bpath_step_scroll();
		case 'drag': return m.bpath_step_drag();
		case 'wait': return m.bpath_step_wait();
		case 'script': return m.bpath_step_script();
		case 'read': return m.bpath_step_read();
		case 'screenshot': return m.bpath_step_screenshot();
		case 'emulate': return m.bpath_step_emulate();
		case 'close': return m.bpath_step_close();
		case 'error': return m.bpath_step_error();
		default: return step.verb;
	}
}

/** Un passo in una riga di testo, per i messaggi all'agente. */
export function browserStepText(step: BrowserStep): string {
	const value = step.hidden ? `[${m.bpath_value_hidden()}]` : step.value !== undefined ? `"${step.value}"` : '';
	return [browserStepLabel(step), step.target, value].filter(Boolean).join(' ');
}

export function browserStepsCount(count: number): string {
	return count === 1 ? m.bpath_steps_one() : m.bpath_steps_many({ count });
}

/** Gli screenshot allegati a «Ripeti la prova»: gli ultimi, quelli con l'esito. */
export const REPEAT_SHOTS = 4;

/** Richiesta di rifare il percorso: si prepara nel composer, la invia l'utente. */
export function repeatRequest(steps: readonly BrowserStep[]): { text: string; shots: BrowserShot[] } {
	const lines = steps
		.filter((step) => step.kind !== 'read' && step.kind !== 'close' && !step.unplaced)
		.map((step, index) => {
			const failed = step.error ? ` (${m.bpath_repeat_failed({ reason: step.error })})` : '';
			return `${index + 1}. ${browserStepText(step)}${failed}`;
		});
	const shots = steps.flatMap((step) => (step.shot ? [step.shot] : [])).slice(-REPEAT_SHOTS);
	const intro = shots.length > 0 ? m.bpath_repeat_intro_shots() : m.bpath_repeat_intro();
	return { text: `${intro}\n\n${lines.join('\n')}\n\n${m.bpath_repeat_rules()}`, shots };
}

/** Testo che accompagna lo screenshot segnalato: l'ultima azione prima dello scatto e la pagina. */
export function reportRequest(steps: readonly BrowserStep[], index: number): string {
	const { page, tab, unplaced } = steps[index];
	const action = unplaced
		? undefined
		: steps
				.slice(0, index)
				.findLast((step) => step.tab === tab && !['read', 'script', 'screenshot'].includes(step.kind));
	const context = [
		action && `- ${m.bpath_report_after({ step: browserStepText(action) })}`,
		page && `- ${m.bpath_page({ url: page })}`
	].filter(Boolean);
	return context.length > 0
		? `${m.bpath_report_context()}\n${context.join('\n')}\n\n${m.bpath_report_problem()} `
		: `${m.bpath_report_problem()} `;
}
