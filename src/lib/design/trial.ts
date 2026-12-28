// Prove di una tavola interattiva dentro Studio (SD-039).
//
// L'agente manda dei passi (clic, testo, tasti, misure, immagini); l'estensione
// li mette nel documento della tavola e il render host di Studio lo disegna nel
// suo iframe sandbox, come per uno snapshot. Finita l'attesa di quiete,
// l'harness chiama `window.__studioTrial.run` e allega l'esito alla conferma.
//
// Gli eventi sono emulati nella pagina. Il fuoco non e' mai quello vero:
// l'iframe vive nella finestra di Studio e un `focus()` toglierebbe la tastiera
// a chi sta scrivendo. Fuoco e puntatore sono attributi, e le regole CSS con
// `:hover`, `:focus` e simili valgono anche per quegli attributi.
import { inline } from './boards.ts';

export const TRIAL_ACTIONS = ['click', 'dblclick', 'hover', 'fill', 'type', 'press', 'select', 'scroll', 'drag', 'wait', 'shot', 'read', 'eval'] as const;
export type TrialAction = (typeof TRIAL_ACTIONS)[number];

export interface TrialStep {
	do: TrialAction;
	target?: string;
	to?: string;
	text?: string;
	key?: string;
	ms?: number;
	at?: number;
	by?: number;
	code?: string;
}

export interface TrialImage {
	mimeType: string;
	data: string;
}

export interface TrialResult {
	steps: Array<{ ok: boolean; detail: string }>;
	/** Immagini chieste dai passi `shot`, con l'indice del passo. */
	shots: Array<TrialImage & { step: number }>;
	error?: string;
}

/** Tempo massimo dei passi; il render host aspetta questo piu' la quiete e la cattura. */
export const TRIAL_BUDGET_MS = 20_000;
export const TRIAL_HOST_MS = 32_000;
export const TRIAL_META = 'studio-design-trial';
const MAX_STEPS = 40;
const MAX_SHOTS = 6;
const MAX_WAIT_MS = 10_000;

const AsyncFunction = (async () => {}).constructor as new (body: string) => unknown;

/** Un'espressione o il corpo di una funzione asincrona; l'errore di sintassi arriva prima di aprire Studio. */
function functionBody(code: string): string {
	try {
		new AsyncFunction(`return (${code}\n)`);
		return `return (${code}\n)`;
	} catch {
		new AsyncFunction(code);
		return code;
	}
}

/** Passi dell'agente controllati; un errore dice quale correggere. */
export function cleanSteps(raw: unknown): TrialStep[] {
	if (!Array.isArray(raw) || !raw.length) throw new Error('steps needs at least one step, e.g. [{"do":"click","target":"text=Save"},{"do":"shot"}].');
	if (raw.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps per trial.`);
	const steps = raw.map((item: Record<string, unknown>, index): TrialStep => {
		const fail = (message: string): never => {
			throw new Error(`Step ${index + 1}: ${message}`);
		};
		const action = item?.do as TrialAction;
		if (!TRIAL_ACTIONS.includes(action)) fail(`"do" must be one of ${TRIAL_ACTIONS.join(', ')}.`);
		const step: TrialStep = { do: action };
		for (const key of ['target', 'to', 'text', 'key', 'code'] as const) if (item[key] !== undefined) step[key] = String(item[key]);
		for (const key of ['ms', 'at', 'by'] as const) {
			if (item[key] === undefined) continue;
			const value = Number(item[key]);
			if (!Number.isFinite(value) || (key !== 'by' && value < 0)) fail(`${key} must be a number${key === 'by' ? '' : ' of at least 0'}.`);
			step[key] = value;
		}
		const need = (key: keyof TrialStep) => {
			if (step[key] === undefined || (step[key] === '' && key !== 'text')) fail(`${action} needs "${key}".`);
		};
		if (['click', 'dblclick', 'hover', 'fill', 'select', 'drag'].includes(action)) need('target');
		if (['fill', 'type', 'select'].includes(action)) need('text');
		if (action === 'press') need('key');
		if (action === 'drag') need('to');
		if (action === 'scroll') need('by');
		if (action === 'wait' && step.ms === undefined && !step.target) fail('wait needs "ms" or a "target" to appear.');
		if (action === 'eval') {
			need('code');
			try {
				functionBody(step.code!);
			} catch (error) {
				fail(`the code does not parse: ${(error as Error).message}`);
			}
		}
		return step;
	});
	if (steps.filter((step) => step.do === 'shot').length > MAX_SHOTS) throw new Error(`At most ${MAX_SHOTS} shots per trial.`);
	if (steps.reduce((sum, step) => sum + (step.ms ?? 0), 0) > MAX_WAIT_MS) throw new Error(`The waits add up to more than ${MAX_WAIT_MS / 1000} s.`);
	return steps;
}

/** Cio' che l'harness mette a disposizione dei passi. */
interface TrialApi {
	capture(target: Element | null): Promise<TrialImage>;
	errors(): string[];
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Eseguita dentro la tavola prima di ogni suo script: viaggia come sorgente, senza dipendenze. */
function trialRuntime(steps: TrialStep[], budget: number) {
	const HOVER = 'data-studio-hover';
	const FOCUS = 'data-studio-focus';
	const RING = 'data-studio-focus-visible';
	const WITHIN = 'data-studio-focus-within';
	const ACTIVE = 'data-studio-active';
	const FOCUSABLE = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, dialog, [tabindex], [contenteditable]:not([contenteditable="false"])';
	const TEXTUAL = /^(text|search|url|tel|email|password|number|date|month|week|time|datetime-local|)$/;
	let focused: Element | null = null;
	let hovered: Element | null = null;
	let captured: Element | null = null;
	let keyboard = false;
	let lastChange = 0;
	const dirty = new Set<Element>();

	const setTimer = window.setTimeout.bind(window);
	const clock = () => performance.now();
	/* Con la finestra coperta WebKit porta i timer a un secondo: le attese brevi passano dai messaggi. */
	const sleep = (ms: number) =>
		new Promise<void>((resolve) => {
			if (!document.hidden || ms > 300) return void setTimer(resolve, ms);
			const end = clock() + ms;
			const channel = new MessageChannel();
			channel.port1.onmessage = () => {
				if (clock() < end) return channel.port2.postMessage(0);
				channel.port1.close();
				resolve();
			};
			channel.port2.postMessage(0);
		});

	const shown = (el: Element) => {
		if (!el.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) return false;
		const box = el.getBoundingClientRect();
		return box.width > 0 && box.height > 0;
	};
	const squash = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').trim();
	const describe = (el: Element) => {
		const text = squash(el.getAttribute('aria-label') || (el as HTMLElement).innerText).slice(0, 40);
		const name = el.classList[0];
		return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : name ? `.${name}` : ''}>${text ? ` “${text}”` : ''}`;
	};
	const isField = (el: Element | null): el is Field => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXTUAL.test(el.type));
	const isRich = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && (el.isContentEditable || el.matches('[contenteditable]:not([contenteditable="false"])'));
	const isOff = (el: Element) => el.matches(':disabled') || el.closest('[inert]') !== null;

	/* ---- pseudo-classi emulate ---- */
	const PSEUDO: Array<[RegExp, string, string]> = [
		[/:hover(?![-\w])/g, ':hover', HOVER],
		[/:focus-visible(?![-\w])/g, ':focus-visible', RING],
		[/:focus-within(?![-\w])/g, ':focus-within', WITHIN],
		[/:focus(?![-\w])/g, ':focus', FOCUS],
		[/:active(?![-\w])/g, ':active', ACTIVE]
	];
	const patched = new WeakSet<object>();
	const patchRules = (rules: CSSRuleList) => {
		for (const rule of Array.from(rules)) {
			if (!patched.has(rule)) {
				patched.add(rule);
				const style = rule as CSSStyleRule;
				if (style.selectorText && /:(hover|focus|active)/.test(style.selectorText)) {
					let next = style.selectorText;
					for (const [pattern, pseudo, attribute] of PSEUDO) next = next.replace(pattern, `:is(${pseudo}, [${attribute}])`);
					try {
						style.selectorText = next;
					} catch {}
				}
			}
			const inner = (rule as CSSGroupingRule).cssRules;
			if (inner && inner.length) patchRules(inner);
		}
	};
	const patchStyles = () => {
		for (const sheet of Array.from(document.styleSheets)) {
			try {
				patchRules(sheet.cssRules);
			} catch {}
		}
	};
	const mark = (attribute: string, on: Set<Element>) => {
		for (const el of Array.from(document.querySelectorAll(`[${attribute}]`))) if (!on.has(el)) el.removeAttribute(attribute);
		for (const el of on) if (!el.hasAttribute(attribute)) el.setAttribute(attribute, '');
	};
	const lineage = (el: Element | null) => {
		const out = new Set<Element>();
		for (let at = el; at; at = at.parentElement) out.add(at);
		return out;
	};

	/* ---- fuoco emulato ---- */
	const canFocus = (el: Element) => el.matches(FOCUSABLE) && !isOff(el) && el.checkVisibility();
	const commitChange = (el: Element) => {
		if (dirty.delete(el)) el.dispatchEvent(new Event('change', { bubbles: true }));
	};
	const setFocus = (el: Element | null) => {
		const old = focused && focused.isConnected ? focused : null;
		if (old === el) return;
		focused = el;
		mark(FOCUS, new Set(el ? [el] : []));
		mark(RING, new Set(el && (keyboard || isField(el) || isRich(el)) ? [el] : []));
		mark(WITHIN, lineage(el));
		if (old) {
			commitChange(old);
			old.dispatchEvent(new FocusEvent('blur', { relatedTarget: el, composed: true }));
			old.dispatchEvent(new FocusEvent('focusout', { relatedTarget: el, bubbles: true, composed: true }));
		}
		if (el && focused === el) {
			el.dispatchEvent(new FocusEvent('focus', { relatedTarget: old, composed: true }));
			el.dispatchEvent(new FocusEvent('focusin', { relatedTarget: old, bubbles: true, composed: true }));
		}
	};
	for (const proto of [HTMLElement.prototype, SVGElement.prototype] as Array<HTMLElement | SVGElement>) {
		proto.focus = function (this: Element) {
			if (canFocus(this)) setFocus(this);
		};
		proto.blur = function (this: Element) {
			if (focused === this) setFocus(null);
		};
	}
	Object.defineProperty(document, 'activeElement', { configurable: true, get: () => (focused && focused.isConnected ? focused : document.body) });
	document.hasFocus = () => true;
	/* Il puntatore e' emulato: la cattura vera rifiuterebbe il suo id. */
	Element.prototype.setPointerCapture = function (this: Element) {
		captured = this;
	};
	Element.prototype.releasePointerCapture = function (this: Element) {
		if (captured === this) captured = null;
	};
	Element.prototype.hasPointerCapture = function (this: Element) {
		return captured === this;
	};

	/* ---- ricerca degli elementi ---- */
	const labelOf = (el: Element) => squash(el.getAttribute('aria-label') || el.getAttribute('placeholder') || (el instanceof HTMLInputElement && /^(button|submit|reset)$/.test(el.type) ? el.value : '') || (el as HTMLElement).innerText || el.getAttribute('title')).toLowerCase();
	const matches = (target: string): Element[] => {
		if (!/^text=/i.test(target)) {
			try {
				return Array.from(document.querySelectorAll(target));
			} catch {
				throw new Error(`"${target}" is not a valid CSS selector. Use CSS, or text=Visible text.`);
			}
		}
		const wanted = squash(target.slice(5)).toLowerCase();
		const all = Array.from(document.body.querySelectorAll('*')).filter((el) => !/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName));
		const exact = all.filter((el) => labelOf(el) === wanted);
		const found = exact.length ? exact : all.filter((el) => labelOf(el).includes(wanted));
		const deepest = found.filter((el) => !found.some((other) => other !== el && el.contains(other)));
		return Array.from(new Set(deepest.map((el) => el.closest('button, a, label, [role="button"], [role="option"], [role="tab"], [role="menuitem"]') || el)));
	};
	let note = '';
	const find = (target: string): Element => {
		const all = matches(target);
		const seen = all.filter(shown);
		if (!seen.length) throw new Error(all.length ? `"${target}" matches ${all.length} hidden element(s), none visible.` : `Nothing matches "${target}".`);
		note = seen.length > 1 ? ` (first of ${seen.length})` : '';
		return seen[0]!;
	};

	/* ---- puntatore ---- */
	const fire = (el: Element, type: string, x: number, y: number, more: MouseEventInit = {}) => {
		const quiet = /(enter|leave)$/.test(type);
		const init = { bubbles: !quiet, cancelable: !quiet, composed: true, view: window, clientX: x, clientY: y, ...more };
		return el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, init));
	};
	const pointOf = (el: Element) => {
		el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
		const box = Array.from(el.getClientRects()).find((r) => r.width > 0 && r.height > 0) || el.getBoundingClientRect();
		return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
	};
	/* Come un clic vero: arriva a chi sta davanti, e se e' un altro il passo fallisce. */
	const aim = (el: Element) => {
		const { x, y } = pointOf(el);
		const hit = document.elementFromPoint(x, y);
		if (!hit) throw new Error(`${describe(el)} is outside the board.`);
		const label = hit.closest('label');
		if (hit !== el && !el.contains(hit) && !(label && (label as HTMLLabelElement).control === el)) throw new Error(`${describe(el)} is covered by ${describe(hit)}.`);
		return { x, y, hit };
	};
	const moveTo = (hit: Element, x: number, y: number, buttons = 0) => {
		const old = hovered && hovered.isConnected ? hovered : null;
		if (old !== hit) {
			const before = lineage(old);
			const after = lineage(hit);
			hovered = hit;
			mark(HOVER, after);
			if (old) {
				for (const kind of ['pointer', 'mouse']) {
					fire(old, `${kind}out`, x, y, { relatedTarget: hit, buttons });
					for (const el of before) if (!after.has(el)) fire(el, `${kind}leave`, x, y, { relatedTarget: hit, buttons });
				}
			}
			for (const kind of ['pointer', 'mouse']) {
				fire(hit, `${kind}over`, x, y, { relatedTarget: old, buttons });
				for (const el of Array.from(after).reverse()) if (!before.has(el)) fire(el, `${kind}enter`, x, y, { relatedTarget: old, buttons });
			}
		}
		const receiver = captured || hit;
		fire(receiver, 'pointermove', x, y, { buttons });
		fire(receiver, 'mousemove', x, y, { buttons });
	};
	const press = (hit: Element, x: number, y: number, detail: number) => {
		keyboard = false;
		mark(ACTIVE, lineage(hit));
		fire(hit, 'pointerdown', x, y, { buttons: 1, detail: 0 });
		if (!fire(hit, 'mousedown', x, y, { buttons: 1, detail })) return;
		let at: Element | null = hit;
		while (at && !canFocus(at)) at = at.parentElement;
		const label = hit.closest('label');
		const control = label && (label as HTMLLabelElement).control;
		if (!control || at !== null) setFocus(at);
	};
	const dismiss = (hit: Element) => {
		const open = Array.from(document.querySelectorAll('[popover]:popover-open')) as HTMLElement[];
		for (const el of open.reverse()) {
			if (el.popover !== 'auto' || el.contains(hit)) continue;
			const source = hit.closest('[popovertarget]');
			if (source && source.getAttribute('popovertarget') === el.id) continue;
			el.hidePopover();
		}
	};
	const release = (hit: Element, x: number, y: number, detail: number) => {
		const receiver = captured || hit;
		fire(receiver, 'pointerup', x, y, { detail: 0 });
		fire(receiver, 'mouseup', x, y, { detail });
		captured = null;
		mark(ACTIVE, new Set());
	};
	const click = (el: Element, times = 1) => {
		if (el instanceof HTMLSelectElement) throw new Error('A native menu cannot be clicked open: use {"do":"select"}.');
		if (isOff(el)) throw new Error(`${describe(el)} is disabled.`);
		for (let n = 1; n <= times; n++) {
			if (!el.isConnected) break;
			const { x, y, hit } = aim(el);
			moveTo(hit, x, y);
			press(hit, x, y, n);
			release(hit, x, y, n);
			dismiss(hit);
			if (hit.isConnected) fire(hit, 'click', x, y, { detail: n });
			if (n === 2 && hit.isConnected) fire(hit, 'dblclick', x, y, { detail: 2 });
		}
	};
	const drag = async (from: Element, to: Element) => {
		const start = aim(from);
		const end = pointOf(to);
		const source = from.closest('[draggable="true"]');
		const data = source ? new DataTransfer() : null;
		const send = (el: Element, type: string, x: number, y: number) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: data }));
		moveTo(start.hit, start.x, start.y);
		press(start.hit, start.x, start.y, 1);
		if (source && !send(source, 'dragstart', start.x, start.y)) return;
		let over: Element | null = null;
		const moves = 8;
		for (let n = 1; n <= moves; n++) {
			const x = start.x + ((end.x - start.x) * n) / moves;
			const y = start.y + ((end.y - start.y) * n) / moves;
			const hit: Element = document.elementFromPoint(x, y) || document.documentElement;
			if (source) {
				if (over !== hit) {
					send(hit, 'dragenter', x, y);
					if (over) send(over, 'dragleave', x, y);
				}
				over = hit;
				send(hit, 'dragover', x, y);
			} else moveTo(hit, x, y, 1);
			await sleep(16);
		}
		const last = document.elementFromPoint(end.x, end.y) || document.documentElement;
		if (source) {
			send(last, 'drop', end.x, end.y);
			send(source, 'dragend', end.x, end.y);
		}
		release(last, end.x, end.y, 1);
	};

	/* ---- testo e tastiera ---- */
	const setValue = (el: Field | HTMLSelectElement, value: string) => {
		const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
		Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
	};
	const caret = (el: Field): [number, number] => {
		const end = el.value.length;
		try {
			return [el.selectionStart ?? end, el.selectionEnd ?? end];
		} catch {
			return [end, end];
		}
	};
	const setCaret = (el: Field, start: number, end = start) => {
		try {
			el.setSelectionRange(start, end);
		} catch {}
	};
	const edit = (el: Element, inputType: string, data: string | null) => {
		if (!el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType, data }))) return;
		if (isField(el)) {
			if (el.readOnly) return;
			let [start, end] = caret(el);
			if (data === null && start === end) {
				if (inputType === 'deleteContentBackward') start = Math.max(0, start - 1);
				else end = Math.min(el.value.length, end + 1);
			}
			const next = el.value.slice(0, start) + (data || '') + el.value.slice(end);
			if (data && el.maxLength >= 0 && next.length > el.maxLength) return;
			setValue(el, next);
			setCaret(el, start + (data || '').length);
			dirty.add(el);
		} else if (data === null) el.textContent = (el.textContent || '').slice(0, -1);
		else el.append(document.createTextNode(data));
		el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType, data }));
	};
	const editable = (target: string | undefined) => {
		const el = target ? find(target) : document.activeElement;
		if (!isField(el) && !isRich(el) && !(el instanceof HTMLInputElement)) throw new Error(`${el ? describe(el) : 'The page'} is not a text field.`);
		if (isOff(el) || (isField(el) && el.readOnly)) throw new Error(`${describe(el)} is disabled or read-only.`);
		return el;
	};
	const fill = (el: Element, text: string) => {
		keyboard = false;
		setFocus(el);
		if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
			setValue(el, text);
			if (el.value !== text) throw new Error(`${describe(el)} does not accept “${text}”.`);
			if (isField(el)) setCaret(el, text.length);
		} else el.textContent = text;
		el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: text }));
		if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
			dirty.delete(el);
			el.dispatchEvent(new Event('change', { bubbles: true }));
		}
	};
	const tabStops = () => {
		const modal = Array.from(document.querySelectorAll('dialog:modal')).pop();
		return Array.from((modal || document).querySelectorAll(FOCUSABLE)).filter((el) => canFocus(el) && (el as HTMLElement).tabIndex >= 0 && el.tagName !== 'DIALOG');
	};
	const activate = (el: Element) => {
		const { x, y } = pointOf(el);
		fire(el, 'click', x, y, { detail: 0 });
	};
	const changed = (el: Element) => {
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
	};
	const keyDefault = (el: Element, key: string, held: { ctrl: boolean; shift: boolean; alt: boolean }) => {
		const textual = isField(el) || isRich(el);
		if (key === 'Tab') {
			const stops = tabStops();
			const at = stops.indexOf(el);
			const next = at < 0 ? (held.shift ? stops.length - 1 : 0) : (at + (held.shift ? -1 : 1) + stops.length) % stops.length;
			return setFocus(stops[next] || null);
		}
		if (key === 'Escape') {
			const popover = (Array.from(document.querySelectorAll('[popover]:popover-open')) as HTMLElement[]).filter((p) => p.popover === 'auto').pop();
			if (popover) return popover.hidePopover();
			const modal = Array.from(document.querySelectorAll('dialog:modal')).pop() as HTMLDialogElement | undefined;
			if (modal && modal.dispatchEvent(new Event('cancel', { cancelable: true }))) modal.close();
			return;
		}
		if (held.ctrl || held.alt) {
			if (held.ctrl && key.toLowerCase() === 'a' && isField(el)) setCaret(el, 0, el.value.length);
			return;
		}
		if (key === 'Enter') {
			if (el instanceof HTMLTextAreaElement || isRich(el)) return edit(el, 'insertLineBreak', '\n');
			if (el instanceof HTMLInputElement) {
				commitChange(el);
				const form = el.form;
				if (!form) return;
				const button = Array.from(form.elements).find((item) => (item instanceof HTMLButtonElement || item instanceof HTMLInputElement) && item.type === 'submit') as HTMLElement | undefined;
				if (button) activate(button);
				else form.requestSubmit();
				return;
			}
			if (el.matches('a[href], button, summary')) activate(el);
			return;
		}
		if (textual) {
			if (key.length === 1) return edit(el, 'insertText', key);
			if (key === 'Backspace') return edit(el, 'deleteContentBackward', null);
			if (key === 'Delete') return edit(el, 'deleteContentForward', null);
			if (!isField(el)) return;
			const [start, end] = caret(el);
			if (key === 'ArrowLeft') setCaret(el, start === end ? Math.max(0, start - 1) : start);
			if (key === 'ArrowRight') setCaret(el, start === end ? end + 1 : end);
			if (key === 'Home') setCaret(el, 0);
			if (key === 'End') setCaret(el, el.value.length);
			return;
		}
		if (key === ' ' && el.matches('button, summary, input[type="checkbox"], input[type="radio"]')) return activate(el);
		const step = /^Arrow(Down|Right)$/.test(key) ? 1 : /^Arrow(Up|Left)$/.test(key) ? -1 : 0;
		if (!step) return;
		if (el instanceof HTMLSelectElement) {
			const next = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + step));
			if (next === el.selectedIndex) return;
			el.selectedIndex = next;
			changed(el);
		} else if (el instanceof HTMLInputElement && el.type === 'range') {
			const before = el.value;
			const up = key === 'ArrowRight' || key === 'ArrowUp';
			if (up) el.stepUp();
			else el.stepDown();
			if (el.value !== before) changed(el);
		} else if (el instanceof HTMLInputElement && el.type === 'radio') {
			const group = tabStops().filter((item): item is HTMLInputElement => item instanceof HTMLInputElement && item.type === 'radio' && item.name === el.name && item.form === el.form);
			const next = group[(group.indexOf(el) + step + group.length) % group.length];
			if (!next || next === el) return;
			setFocus(next);
			activate(next);
		}
	};
	const pressKey = (combo: string) => {
		const parts = combo === '+' ? ['+'] : combo.split(/\+(?!$)/);
		const raw = parts.pop()!;
		const key = raw === 'Space' ? ' ' : raw;
		const has = (name: RegExp) => parts.some((part) => name.test(part));
		const init = {
			key,
			code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key === ' ' ? 'Space' : key,
			ctrlKey: has(/^(ctrl|control)$/i),
			metaKey: has(/^(cmd|command|meta)$/i),
			altKey: has(/^(alt|option)$/i),
			shiftKey: has(/^shift$/i),
			bubbles: true,
			cancelable: true,
			composed: true
		};
		keyboard = true;
		const el = document.activeElement || document.body;
		if (el.dispatchEvent(new KeyboardEvent('keydown', init))) keyDefault(el, key, { ctrl: init.ctrlKey || init.metaKey, shift: init.shiftKey, alt: init.altKey });
		(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keyup', init));
	};

	/* ---- attese e animazioni ---- */
	const moving = () =>
		document.getAnimations().filter((a) => {
			const end = a.effect ? a.effect.getComputedTiming().endTime : 0;
			return a.playState === 'running' && Number.isFinite(Number(end));
		});
	/* Fino a pagina ferma: DOM quieto e animazioni finite; oltre un secondo si portano alla fine. */
	const settle = async () => {
		const end = clock() + 1000;
		await sleep(20);
		while (clock() < end && ((!document.hidden && moving().length) || clock() - lastChange < 50)) await sleep(20);
		for (const animation of moving()) {
			try {
				animation.finish();
			} catch {}
		}
		await sleep(0);
	};
	/* Ferma ogni animazione all'istante chiesto e la fa ripartire dopo. */
	const freeze = async (at: number) => {
		const end = clock() + 120;
		while (!moving().length && clock() < end) await sleep(10);
		const list = moving();
		for (const animation of list) {
			animation.pause();
			animation.currentTime = at;
		}
		return () => {
			for (const animation of list) animation.play();
		};
	};

	const cut = (text: string, size: number) => (text.length > size ? `${text.slice(0, size)}… (${text.length} characters)` : text);
	const read = (target: string | undefined) => {
		const el = target ? find(target) : document.body;
		const box = el.getBoundingClientRect();
		const out: Record<string, unknown> = { element: describe(el), box: [box.left, box.top, box.width, box.height].map(Math.round), text: cut(squash((el as HTMLElement).innerText), 1500) };
		if ('value' in el && el.tagName !== 'LI') out.value = (el as HTMLInputElement).value;
		if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type)) out.checked = el.checked;
		for (const name of ['aria-checked', 'aria-selected', 'aria-expanded', 'aria-pressed', 'aria-activedescendant']) if (el.hasAttribute(name)) out[name] = el.getAttribute(name);
		if (isOff(el)) out.disabled = true;
		const active = document.activeElement;
		if (active && active !== document.body && (el === active || el.contains(active))) out.focus = describe(active);
		return JSON.stringify(out);
	};
	const scroll = async (target: string | undefined, by: number) => {
		let el: Element | null = target ? find(target) : document.scrollingElement;
		while (target && el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
		const box = el || document.scrollingElement || document.documentElement;
		const before = box.scrollTop;
		const root = box === document.scrollingElement;
		let heard = false;
		const listener = () => (heard = true);
		(root ? document : box).addEventListener('scroll', listener, { once: true });
		box.scrollBy({ top: by, behavior: 'instant' });
		await sleep(80);
		/* Senza fotogrammi (finestra coperta) l'evento non parte da solo. */
		if (!heard && box.scrollTop !== before) (root ? document : box).dispatchEvent(new Event('scroll', { bubbles: root }));
		return `scrolled from ${Math.round(before)} to ${Math.round(box.scrollTop)} of ${box.scrollHeight - box.clientHeight}`;
	};
	const pick = (el: Element, text: string) => {
		if (!(el instanceof HTMLSelectElement)) throw new Error(`${describe(el)} is not a native select: click it instead.`);
		const option = Array.from(el.options).find((o) => o.value === text) || Array.from(el.options).find((o) => squash(o.text) === squash(text));
		if (!option) throw new Error(`No option “${text}”. Options: ${Array.from(el.options).map((o) => squash(o.text)).join(', ')}.`);
		setFocus(el);
		el.value = option.value;
		changed(el);
	};

	const shots: TrialResult['shots'] = [];
	const trial = { fns: [] as Array<(() => Promise<unknown>) | null>, run };

	async function perform(step: TrialStep, index: number, api: TrialApi): Promise<string> {
		const { target } = step;
		switch (step.do) {
			case 'click':
			case 'dblclick': {
				const el = find(target!);
				const name = describe(el);
				click(el, step.do === 'click' ? 1 : 2);
				return name + note;
			}
			case 'hover': {
				const el = find(target!);
				const { x, y, hit } = aim(el);
				moveTo(hit, x, y);
				return describe(el) + note;
			}
			case 'fill': {
				const el = editable(target);
				fill(el, step.text!);
				return describe(el) + note;
			}
			case 'type': {
				const el = editable(target);
				keyboard = false;
				setFocus(el);
				for (const char of step.text!) {
					pressKey(char);
					await sleep(15);
				}
				return describe(el) + note;
			}
			case 'press':
				if (target) setFocus(find(target));
				pressKey(step.key!);
				return `${step.key}, focus on ${describe(document.activeElement || document.body)}`;
			case 'select': {
				const el = find(target!);
				pick(el, step.text!);
				return `${describe(el)} = ${(el as HTMLSelectElement).value}${note}`;
			}
			case 'scroll':
				return scroll(target, step.by!);
			case 'drag': {
				const from = find(target!);
				const to = find(step.to!);
				const names = `${describe(from)} to ${describe(to)}`;
				await drag(from, to);
				return names;
			}
			case 'wait': {
				if (!target) {
					await sleep(step.ms!);
					return `${step.ms} ms`;
				}
				const start = clock();
				const end = start + (step.ms ?? 3000);
				while (!matches(target).some(shown)) {
					if (clock() > end) throw new Error(`"${target}" did not appear in ${step.ms ?? 3000} ms.`);
					await sleep(20);
				}
				return `${target} appeared after ${Math.round(clock() - start)} ms`;
			}
			case 'shot': {
				const image = await api.capture(target ? find(target) : null);
				shots.push({ ...image, step: index });
				return `image ${shots.length}${step.at === undefined ? '' : ` at ${step.at} ms`}`;
			}
			case 'read':
				return read(target);
			case 'eval': {
				const fn = trial.fns[index];
				if (!fn) throw new Error('The code did not load: is a tag left open in the board?');
				const value = await fn();
				const text = value instanceof Element ? describe(value) : JSON.stringify(value);
				return cut(text === undefined ? 'undefined' : text, 4000);
			}
		}
	}

	async function run(api: TrialApi): Promise<TrialResult> {
		const out: TrialResult['steps'] = [];
		const end = clock() + budget;
		new MutationObserver(() => (lastChange = clock())).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
		const first = document.querySelector('[autofocus]');
		if (first && !focused && canFocus(first)) setFocus(first);
		for (const [index, step] of steps.entries()) {
			const known = api.errors().length;
			let ok = true;
			let detail: string;
			try {
				if (clock() > end) throw new Error('Not run: the trial reached its time limit. Split it in two.');
				patchStyles();
				if (step.do !== 'wait' && step.at === undefined) await settle();
				const resume = step.at === undefined ? null : await freeze(step.at);
				note = '';
				try {
					detail = await perform(step, index, api);
				} finally {
					if (resume) resume();
				}
				await sleep(0);
			} catch (error) {
				ok = false;
				detail = String((error && (error as Error).message) || error);
			}
			const fresh = api.errors().slice(known);
			if (fresh.length) detail += ` [page error: ${fresh.join('; ')}]`;
			out.push({ ok, detail });
			if (!ok) break;
		}
		/* L'immagine finale mostra la pagina ferma, se l'ultimo passo non chiedeva un istante preciso. */
		if (steps[steps.length - 1]!.at === undefined) await settle();
		return { steps: out, shots };
	}

	(window as unknown as Record<string, unknown>).__studioTrial = trial;
}

/** In coda alla tavola, cosi' le righe degli errori restano quelle dell'agente. */
function stepFunctions(steps: readonly TrialStep[]): string {
	if (!steps.some((step) => step.code)) return '';
	const list = steps.map((step) => (step.code ? `async function(){${functionBody(step.code)}\n}` : 'null')).join(',');
	return `<script>window.__studioTrial.fns=[${list.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')}];</script>`;
}

/** Il documento della tavola con i passi dentro; `source` viene da `frameSource`. */
export function withTrial(source: string, steps: readonly TrialStep[]): string {
	const plain = steps.map(({ code: _code, ...step }) => step);
	const data = JSON.stringify(plain).replace(/</g, '\\u003c');
	const head = `<meta name="${TRIAL_META}" content="${TRIAL_HOST_MS}"><script>(${inline(trialRuntime)})(${data},${TRIAL_BUDGET_MS});</script>`;
	const anchor = '<meta name="studio-design-frame"';
	const at = source.indexOf(anchor);
	if (at < 0) throw new Error('This board cannot be tried.');
	return source.slice(0, at) + head + source.slice(at) + stepFunctions(steps);
}
