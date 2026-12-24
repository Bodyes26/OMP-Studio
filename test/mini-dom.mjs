// Mini-DOM per i test che montano componenti Svelte 5 lato client in Node.
// Copre solo le API DOM usate dai componenti sotto verifica; nessun layout reale.
import { parseDocument } from 'htmlparser2';

export const ELEMENT_NODE = 1;
export const TEXT_NODE = 3;
export const COMMENT_NODE = 8;
export const DOCUMENT_NODE = 9;
export const DOCUMENT_FRAGMENT_NODE = 11;

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
const VOID_TAGS = new Set([
	'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

let currentDocument = null;

function toCamel(name) {
	return name.replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
}
function toKebab(name) {
	return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

class FakeStyle {
	constructor(element) {
		this._element = element;
		this._props = new Map();
	}
	_get(name) {
		return this._props.get(String(name)) ?? '';
	}
	_set(name, value) {
		const key = String(name);
		if (value === null || value === undefined || value === '') this._props.delete(key);
		else this._props.set(key, String(value));
		this._sync();
	}
	_sync() {
		if (this._element) {
			const text = [...this._props.entries()].map(([k, v]) => `${k}: ${v}`).join('; ');
			if (text) this._element._attributes.set('style', text);
			else this._element._attributes.delete('style');
		}
	}
	get cssText() {
		return [...this._props.entries()].map(([k, v]) => `${k}: ${v}`).join('; ');
	}
	set cssText(value) {
		this._props.clear();
		for (const part of String(value).split(';')) {
			const idx = part.indexOf(':');
			if (idx <= 0) continue;
			const name = part.slice(0, idx).trim();
			const val = part.slice(idx + 1).trim();
			if (name && val) this._props.set(name, val);
		}
		this._sync();
	}
	setProperty(name, value, priority) {
		const key = String(name);
		if (value === null || value === undefined || value === '') this._props.delete(key);
		else this._props.set(key, String(value));
		this._sync();
	}
	removeProperty(name) {
		const old = this._props.get(String(name)) ?? '';
		this._props.delete(String(name));
		this._sync();
		return old;
	}
	getPropertyValue(name) {
		return this._props.get(String(name)) ?? '';
	}
	getPropertyPriority() {
		return '';
	}
}

function makeStyleProxy(element) {
	const style = new FakeStyle(element);
	return new Proxy(style, {
		get(target, prop) {
			if (typeof prop === 'symbol') return target[prop];
			if (prop in target) return target[prop];
			const key = toKebab(prop);
			const value = target._props.get(key);
			return value === undefined ? '' : value;
		},
		set(target, prop, value) {
			if (prop === 'cssText') {
				target.cssText = value;
				return true;
			}
			if (prop in target) {
				target[prop] = value;
				return true;
			}
			target._set(toKebab(prop), value);
			return true;
		}
	});
}

function parseFragment(html, ownerDocument, namespace) {
	const parsed = parseDocument(String(html), { decodeEntities: true });
	const nodes = [];
	const convert = (node, ns) => {
		if (node.type === 'text') {
			return new FakeText(ownerDocument, node.data ?? '');
		}
		if (node.type === 'comment') {
			return new FakeComment(ownerDocument, node.data ?? '');
		}
		if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
			const tag = node.name;
			let childNs = ns;
			if (tag === 'svg') childNs = SVG_NS;
			const el = ownerDocument._createElement(tag, childNs === SVG_NS ? SVG_NS : HTML_NS);
			for (const [key, value] of Object.entries(node.attribs ?? {})) {
				el.setAttribute(key, value);
			}
			for (const child of node.children ?? []) {
				const converted = convert(child, childNs);
				if (converted) el.appendChild(converted);
			}
			return el;
		}
		if (node.children) {
			const frag = new FakeDocumentFragment(ownerDocument);
			for (const child of node.children) {
				const converted = convert(child, ns);
				if (converted) frag.appendChild(converted);
			}
			return frag;
		}
		return null;
	};
	for (const node of parsed.children ?? []) {
		const converted = convert(node, namespace ?? HTML_NS);
		if (converted) nodes.push(converted);
	}
	return nodes;
}

function parseSelectorPart(part) {
	const tokens = [];
	let i = 0;
	const s = part.trim();
	while (i < s.length) {
		const ch = s[i];
		if (ch === '.') {
			let j = i + 1;
			while (j < s.length && /[A-Za-z0-9_-]/.test(s[j])) j++;
			tokens.push({ kind: 'class', value: s.slice(i + 1, j) });
			i = j;
		} else if (ch === '#') {
			let j = i + 1;
			while (j < s.length && /[A-Za-z0-9_-]/.test(s[j])) j++;
			tokens.push({ kind: 'id', value: s.slice(i + 1, j) });
			i = j;
		} else if (ch === '[') {
			const end = s.indexOf(']', i);
			if (end < 0) return null;
			const body = s.slice(i + 1, end).trim();
			const m = body.match(/^([^\s~|^$*=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]*)))?$/);
			if (!m) return null;
			tokens.push({
				kind: 'attr',
				name: m[1],
				op: m[2] ?? null,
				value: m[3] ?? m[4] ?? m[5] ?? null
			});
			i = end + 1;
		} else if (ch === ':') {
			let j = i + 1;
			while (j < s.length && /[A-Za-z0-9_-]/.test(s[j])) j++;
			let arg = null;
			if (s[j] === '(') {
				const end = s.indexOf(')', j);
				if (end < 0) return null;
				arg = s.slice(j + 1, end);
				j = end + 1;
			}
			tokens.push({ kind: 'pseudo', name: s.slice(i + 1, j).replace(/\(.*$/, ''), arg });
			i = j;
		} else if (ch === '*') {
			tokens.push({ kind: 'any' });
			i++;
		} else if (/[A-Za-z0-9_-]/.test(ch)) {
			let j = i + 1;
			while (j < s.length && /[A-Za-z0-9_-]/.test(s[j])) j++;
			tokens.push({ kind: 'tag', value: s.slice(i, j).toLowerCase() });
			i = j;
		} else if (ch === '>') {
			tokens.push({ kind: 'child' });
			i++;
		} else {
			return null;
		}
	}
	return tokens;
}

function matchTokens(el, tokens) {
	if (!el || el.nodeType !== ELEMENT_NODE) return false;
	for (const token of tokens) {
		if (token.kind === 'tag') {
			if ((el.localName ?? '').toLowerCase() !== token.value) return false;
		} else if (token.kind === 'class') {
			if (!el.classList.contains(token.value)) return false;
		} else if (token.kind === 'id') {
			if (el.id !== token.value) return false;
		} else if (token.kind === 'attr') {
			if (!el.hasAttribute(token.name)) return false;
			if (token.op) {
				const actual = el.getAttribute(token.name) ?? '';
				const expected = token.value ?? '';
				if (token.op === '=' && actual !== expected) return false;
				if (token.op === '^=' && !actual.startsWith(expected)) return false;
				if (token.op === '$=' && !actual.endsWith(expected)) return false;
				if (token.op === '*=' && !actual.includes(expected)) return false;
				if (token.op === '~=' && !actual.split(/\s+/).includes(expected)) return false;
				if (token.op === '|=' && actual !== expected && !actual.startsWith(`${expected}-`)) return false;
			}
		} else if (token.kind === 'pseudo') {
			if (token.name === 'focus-visible') {
				if (!el._focusVisible) return false;
			} else if (token.name === 'focus') {
				if (currentDocument?.activeElement !== el) return false;
			} else if (token.name === 'disabled') {
				if (!el.disabled) return false;
			} else if (token.name === 'first-child') {
				const parent = el.parentNode;
				if (!parent || parent.childNodes[0] !== el) return false;
			} else if (token.name === 'not') {
				const inner = parseSelector(token.arg ?? '');
				if (inner && matchesSelectorList(el, token.arg ?? '')) return false;
			} else if (token.name === 'popover-open' || token.name === 'open') {
				if (!el._popoverOpen) return false;
			}
		}
	}
	return true;
}

function matchesSelectorList(el, selector) {
	const groups = splitSelectorGroups(selector);
	for (const group of groups) {
		if (matchesSelector(el, group)) return true;
	}
	return false;
}

function splitSelectorGroups(selector) {
	const groups = [];
	let depth = 0;
	let quote = null;
	let start = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i];
		if (quote) {
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '[' || ch === '(') depth++;
		else if (ch === ']' || ch === ')') depth--;
		else if (ch === ',' && depth === 0) {
			groups.push(selector.slice(start, i));
			start = i + 1;
		}
	}
	groups.push(selector.slice(start));
	return groups;
}

function splitDescendants(selector) {
	const parts = [];
	let depth = 0;
	let quote = null;
	let start = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i];
		if (quote) {
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '[' || ch === '(') depth++;
		else if (ch === ']' || ch === ')') depth--;
		else if ((ch === ' ' || ch === '\t' || ch === '\n') && depth === 0) {
			const piece = selector.slice(start, i).trim();
			if (piece) parts.push(piece);
			start = i + 1;
		}
	}
	const last = selector.slice(start).trim();
	if (last) parts.push(last);
	return parts;
}

function parseSelector(selector) {
	const parts = splitDescendants(selector);
	if (parts.length === 0) return null;
	return parts.map(parseSelectorPart);
}

function matchesSelector(el, selector) {
	const parsed = parseSelector(selector);
	if (!parsed) return false;
	let node = el;
	for (let i = parsed.length - 1; i >= 0; i--) {
		const tokens = parsed[i];
		if (!tokens) return false;
		if (!matchTokens(node, tokens)) return false;
		if (i > 0) {
			node = node.parentNode;
			while (node && (node.nodeType !== ELEMENT_NODE || !matchTokens(node, parsed[i - 1]))) {
				node = node.parentNode;
			}
			if (!node) return false;
			i--; // matched this ancestor
		}
	}
	return true;
}

function descendants(root, out = []) {
	for (const child of root._children ?? []) {
		if (child.nodeType === ELEMENT_NODE) {
			out.push(child);
			descendants(child, out);
		}
	}
	return out;
}

function serializeNode(node) {
	if (node.nodeType === TEXT_NODE) {
		return String(node.data ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	}
	if (node.nodeType === COMMENT_NODE) return `<!--${node.data ?? ''}-->`;
	if (node.nodeType === ELEMENT_NODE) {
		const tag = node.localName;
		const attrs = [...node._attributes.entries()].map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('');
		if (VOID_TAGS.has(tag.toLowerCase())) return `<${tag}${attrs}>`;
		const inner = (node._children ?? []).map(serializeNode).join('');
		return `<${tag}${attrs}>${inner}</${tag}>`;
	}
	if (node.nodeType === DOCUMENT_FRAGMENT_NODE) return (node._children ?? []).map(serializeNode).join('');
	return '';
}

class FakeEventTarget {
	constructor() {
		this._listeners = new Map();
	}
	addEventListener(type, listener, options) {
		if (typeof listener !== 'function' && typeof listener?.handleEvent !== 'function') return;
		const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
		const once = typeof options === 'object' ? Boolean(options?.once) : false;
		let list = this._listeners.get(type);
		if (!list) {
			list = [];
			this._listeners.set(type, list);
		}
		if (list.some((entry) => entry.listener === listener && entry.capture === capture)) return;
		list.push({ listener, capture, once });
	}
	removeEventListener(type, listener, options) {
		const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
		const list = this._listeners.get(type);
		if (!list) return;
		const next = list.filter((entry) => !(entry.listener === listener && entry.capture === capture));
		if (next.length) this._listeners.set(type, next);
		else this._listeners.delete(type);
	}
	_invokeListeners(type, event, capture) {
		const list = this._listeners.get(type);
		if (!list) return;
		for (const entry of [...list]) {
			if (entry.capture !== capture) continue;
			if (entry.once) this.removeEventListener(type, entry.listener, { capture });
			const fn = typeof entry.listener === 'function' ? entry.listener : entry.listener.handleEvent.bind(entry.listener);
			fn.call(this, event);
			if (event.cancelBubble) break;
		}
	}
	dispatchEvent(event) {
		if (!event || typeof event.type !== 'string') return true;
		const define = (key, value) => {
			try {
				Object.defineProperty(event, key, { configurable: true, writable: true, value });
			} catch {
				event[key] = value;
			}
		};
		define('target', this);
		if (event.cancelBubble === undefined) define('cancelBubble', false);
		define('composedPath', () => path.slice());
		if (event.preventDefault === undefined) define('preventDefault', () => { define('defaultPrevented', true); });
		if (event.stopPropagation === undefined) define('stopPropagation', () => { define('cancelBubble', true); });
		if (event.stopImmediatePropagation === undefined) define('stopImmediatePropagation', () => { define('cancelBubble', true); });

		const path = [];
		if (this === currentDocument?.defaultView) {
			path.push(this);
		} else {
			let node = this;
			while (node) {
				path.push(node);
				if (node.nodeType === DOCUMENT_NODE) {
					if (node.defaultView) path.push(node.defaultView);
					break;
				}
				node = node.parentNode ?? null;
			}
		}

		// Fase di capture (dall'alto verso il target).
		for (let i = path.length - 1; i >= 0; i--) {
			const target = path[i];
			define('currentTarget', target);
			target._invokeListeners(event.type, event, true);
			if (event.cancelBubble) return !event.defaultPrevented;
		}
		// Target e fase di bubbling.
		for (let i = 0; i < path.length; i++) {
			const target = path[i];
			define('currentTarget', target);
			if (i === 0) target._invokeListeners(event.type, event, true);
			target._invokeListeners(event.type, event, false);
			if (event.cancelBubble) break;
		}
		return !event.defaultPrevented;
	}
}

class FakeNode extends FakeEventTarget {
	static ELEMENT_NODE = ELEMENT_NODE;
	static TEXT_NODE = TEXT_NODE;
	static PROCESSING_INSTRUCTION_NODE = 7;
	static COMMENT_NODE = COMMENT_NODE;
	static DOCUMENT_NODE = DOCUMENT_NODE;
	static DOCUMENT_FRAGMENT_NODE = DOCUMENT_FRAGMENT_NODE;
	constructor(ownerDocument) {
		super();
		this.ownerDocument = ownerDocument ?? null;
		this.parentNode = null;
		this._children = [];
	}
	get nodeType() {
		return 0;
	}
	get childNodes() {
		return this._children;
	}
	get firstChild() {
		return this._children[0] ?? null;
	}
	get lastChild() {
		return this._children[this._children.length - 1] ?? null;
	}
	get nextSibling() {
		const parent = this.parentNode;
		if (!parent) return null;
		const index = parent._children.indexOf(this);
		return index >= 0 ? (parent._children[index + 1] ?? null) : null;
	}
	get previousSibling() {
		const parent = this.parentNode;
		if (!parent) return null;
		const index = parent._children.indexOf(this);
		return index > 0 ? parent._children[index - 1] : null;
	}
	get parentElement() {
		return this.parentNode && this.parentNode.nodeType === ELEMENT_NODE ? this.parentNode : null;
	}
	get isConnected() {
		let node = this;
		while (node) {
			if (node.nodeType === DOCUMENT_NODE) return true;
			node = node.parentNode;
		}
		return false;
	}
	get textContent() {
		if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) return this.data ?? '';
		return (this._children ?? []).map((child) => child.textContent ?? '').join('');
	}
	set textContent(value) {
		if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
			this.data = String(value ?? '');
			return;
		}
		for (const child of [...this._children]) this.removeChild(child);
		if (value !== null && value !== undefined && String(value) !== '') {
			this.appendChild(new FakeText(this.ownerDocument, String(value)));
		}
	}
	get nodeValue() {
		return this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE ? this.data ?? '' : null;
	}
	set nodeValue(value) {
		if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) this.data = String(value ?? '');
	}
	appendChild(child) {
		if (!child) return child;
		if (child.nodeType === DOCUMENT_FRAGMENT_NODE) {
			for (const nested of [...child._children]) this.appendChild(nested);
			return child;
		}
		if (child.parentNode) child.parentNode.removeChild(child);
		child.parentNode = this;
		this._children.push(child);
		child.ownerDocument ??= this.ownerDocument ?? (this.nodeType === DOCUMENT_NODE ? this : null);
		return child;
	}
	insertBefore(child, reference) {
		if (reference === null || reference === undefined) return this.appendChild(child);
		if (!this._children.includes(reference)) return this.appendChild(child);
		if (child.nodeType === DOCUMENT_FRAGMENT_NODE) {
			for (const nested of [...child._children]) this.insertBefore(nested, reference);
			return child;
		}
		if (child.parentNode) child.parentNode.removeChild(child);
		const index = this._children.indexOf(reference);
		child.parentNode = this;
		this._children.splice(index, 0, child);
		return child;
	}
	removeChild(child) {
		const index = this._children.indexOf(child);
		if (index >= 0) this._children.splice(index, 1);
		if (child) child.parentNode = null;
		return child;
	}
	replaceChild(next, old) {
		const index = this._children.indexOf(old);
		if (index < 0) return old;
		if (next.parentNode) next.parentNode.removeChild(next);
		next.parentNode = this;
		this._children.splice(index, 1, next);
		if (old) old.parentNode = null;
		return old;
	}
	remove() {
		this.parentNode?.removeChild(this);
	}
	before(...nodes) {
		const parent = this.parentNode;
		if (!parent) return;
		for (const node of nodes) parent.insertBefore(this._coerce(node), this);
	}
	after(...nodes) {
		const parent = this.parentNode;
		if (!parent) return;
		let ref = this.nextSibling;
		for (const node of nodes) parent.insertBefore(this._coerce(node), ref);
	}
	replaceWith(...nodes) {
		const parent = this.parentNode;
		if (!parent) return;
		for (const node of nodes) parent.insertBefore(this._coerce(node), this);
		parent.removeChild(this);
	}
	append(...nodes) {
		for (const node of nodes) this.appendChild(this._coerce(node));
	}
	prepend(...nodes) {
		const first = this.firstChild;
		for (const node of nodes) this.insertBefore(this._coerce(node), first);
	}
	_coerce(node) {
		return typeof node === 'string' || typeof node === 'number'
			? new FakeText(this.ownerDocument, String(node))
			: node;
	}
	contains(node) {
		let current = node;
		while (current) {
			if (current === this) return true;
			current = current.parentNode ?? null;
		}
		return false;
	}
	hasChildNodes() {
		return this._children.length > 0;
	}
	getRootNode() {
		let node = this;
		while (node.parentNode) node = node.parentNode;
		return node;
	}
	cloneNode(deep = false) {
		return this._clone(deep);
	}
	getElementsByTagName(tag) {
		const name = String(tag).toLowerCase();
		return descendants(this).filter((el) => name === '*' || el.localName.toLowerCase() === name);
	}
}

class FakeText extends FakeNode {
	constructor(ownerDocument, data = '') {
		super(ownerDocument);
		this.data = String(data ?? '');
	}
	get nodeType() {
		return TEXT_NODE;
	}
	get nodeName() {
		return '#text';
	}
	get length() {
		return this.data.length;
	}
	substringData(offset, count) {
		return this.data.substr(offset, count);
	}
	splitText(offset) {
		const rest = new FakeText(this.ownerDocument, this.data.slice(offset));
		this.data = this.data.slice(0, offset);
		if (this.parentNode) {
			const next = this.nextSibling;
			this.parentNode.insertBefore(rest, next);
		}
		return rest;
	}
	_clone(deep) {
		return new FakeText(this.ownerDocument, this.data);
	}
}

class FakeComment extends FakeNode {
	constructor(ownerDocument, data = '') {
		super(ownerDocument);
		this.data = String(data ?? '');
	}
	get nodeType() {
		return COMMENT_NODE;
	}
	get nodeName() {
		return '#comment';
	}
	_clone(deep) {
		return new FakeComment(this.ownerDocument, this.data);
	}
}

class FakeDocumentFragment extends FakeNode {
	get nodeType() {
		return DOCUMENT_FRAGMENT_NODE;
	}
	get nodeName() {
		return '#document-fragment';
	}
	_clone(deep) {
		const copy = new FakeDocumentFragment(this.ownerDocument);
		if (deep) {
			for (const child of this._children) copy.appendChild(child.cloneNode(true));
		}
		return copy;
	}
	querySelector(selector) {
		for (const el of descendants(this)) {
			if (matchesSelectorList(el, selector)) return el;
		}
		return null;
	}
	querySelectorAll(selector) {
		return descendants(this).filter((el) => matchesSelectorList(el, selector));
	}
}

class FakeElement extends FakeNode {
	constructor(ownerDocument, tagName, namespaceURI = HTML_NS) {
		super(ownerDocument);
		this.namespaceURI = namespaceURI;
		this._localName = namespaceURI === SVG_NS ? tagName : tagName.toLowerCase();
		this._attributes = new Map();
		this._style = makeStyleProxy(this);
		this._popoverOpen = false;
		this._focusVisible = false;
		this.disabled = false;
		this.checked = false;
		this._value = '';
		this.files = [];
	}
	get nodeType() {
		return ELEMENT_NODE;
	}
	get localName() {
		return this._localName;
	}
	get tagName() {
		return this.namespaceURI === HTML_NS ? this._localName.toUpperCase() : this._localName;
	}
	get nodeName() {
		return this.tagName;
	}
	get style() {
		return this._style;
	}
	set style(value) {
		if (value && typeof value === 'object') this._style.cssText = value.cssText ?? '';
		else this._style.cssText = value;
	}
	get dataset() {
		const el = this;
		return new Proxy({}, {
			get(_target, prop) {
				if (typeof prop === 'symbol') return undefined;
				return el._attributes.get(`data-${toKebab(String(prop))}`);
			},
			set(_target, prop, value) {
				const name = `data-${toKebab(String(prop))}`;
				if (value === undefined || value === null) el._attributes.delete(name);
				else el._attributes.set(name, String(value));
				return true;
			},
			deleteProperty(_target, prop) {
				el._attributes.delete(`data-${toKebab(String(prop))}`);
				return true;
			},
			has(_target, prop) {
				return el._attributes.has(`data-${toKebab(String(prop))}`);
			},
			ownKeys() {
				return [...el._attributes.keys()]
					.filter((key) => key.startsWith('data-'))
					.map((key) => toCamel(key.slice(5)));
			},
			getOwnPropertyDescriptor(_target, prop) {
				const name = `data-${toKebab(String(prop))}`;
				if (!el._attributes.has(name)) return undefined;
				return { enumerable: true, configurable: true, value: el._attributes.get(name) };
			}
		});
	}
	get className() {
		return this._attributes.get('class') ?? '';
	}
	set className(value) {
		if (value === null || value === undefined || value === '') this._attributes.delete('class');
		else this._attributes.set('class', String(value));
	}
	get classList() {
		const el = this;
		const classes = () => (el.className ? el.className.split(/\s+/).filter(Boolean) : []);
		const write = (list) => {
			el.className = list.join(' ');
		};
		return {
			get length() {
				return classes().length;
			},
			item(index) {
				return classes()[index] ?? null;
			},
			contains(name) {
				return classes().includes(name);
			},
			add(...names) {
				const list = classes();
				for (const name of names) if (name && !list.includes(name)) list.push(name);
				write(list);
			},
			remove(...names) {
				write(classes().filter((name) => !names.includes(name)));
			},
			toggle(name, force) {
				const list = classes();
				const present = list.includes(name);
				const shouldAdd = force === undefined ? !present : Boolean(force);
				if (shouldAdd && !present) write([...list, name]);
				else if (!shouldAdd && present) write(list.filter((item) => item !== name));
				return shouldAdd;
			},
			replace(oldName, newName) {
				const list = classes();
				const index = list.indexOf(oldName);
				if (index < 0) return false;
				list[index] = newName;
				write(list);
				return true;
			},
			forEach(fn) {
				classes().forEach((name) => fn(name));
			},
			[Symbol.iterator]() {
				return classes()[Symbol.iterator]();
			},
			toString() {
				return el.className;
			}
		};
	}
	get id() {
		return this._attributes.get('id') ?? '';
	}
	set id(value) {
		this.setAttribute('id', value);
	}
	get title() {
		return this._attributes.get('title') ?? '';
	}
	set title(value) {
		this.setAttribute('title', value);
	}
	get value() {
		return this._value;
	}
	set value(value) {
		this._value = value === null || value === undefined ? '' : String(value);
		this._attributes.set('value', this._value);
	}
	get contentEditable() {
		return this._attributes.get('contenteditable') ?? 'inherit';
	}
	set contentEditable(value) {
		this.setAttribute('contenteditable', String(value));
	}
	get isContentEditable() {
		const value = this._attributes.get('contenteditable');
		return value === '' || value === 'true' || value === 'plaintext-only';
	}
	get tabIndex() {
		const raw = this.getAttribute('tabindex');
		return raw === null ? -1 : Number(raw);
	}
	set tabIndex(value) {
		this.setAttribute('tabindex', String(value));
	}
	get draggable() {
		return this.getAttribute('draggable') === 'true';
	}
	set draggable(value) {
		this.setAttribute('draggable', String(Boolean(value)));
	}
	get popover() {
		return this._attributes.get('popover') ?? null;
	}
	set popover(value) {
		if (value === null || value === undefined) this.removeAttribute('popover');
		else this.setAttribute('popover', value === '' ? '' : String(value));
	}
	get hidden() {
		return this.hasAttribute('hidden');
	}
	set hidden(value) {
		if (value) this.setAttribute('hidden', '');
		else this.removeAttribute('hidden');
	}
	get inert() {
		return this._inert ?? false;
	}
	set inert(value) {
		this._inert = Boolean(value);
	}
	get src() {
		return this._attributes.get('src') ?? '';
	}
	set src(value) {
		this.setAttribute('src', value);
	}
	get alt() {
		return this._attributes.get('alt') ?? '';
	}
	set alt(value) {
		this.setAttribute('alt', value);
	}
	get ariaLabel() {
		return this._attributes.get('aria-label') ?? '';
	}
	set ariaLabel(value) {
		this.setAttribute('aria-label', value);
	}
	get offsetWidth() {
		return this._layout?.width ?? 0;
	}
	set offsetWidth(value) {
		this._layout = { ...(this._layout ?? {}), width: value };
	}
	get offsetHeight() {
		return this._layout?.height ?? 0;
	}
	set offsetHeight(value) {
		this._layout = { ...(this._layout ?? {}), height: value };
	}
	get clientWidth() {
		return this._layout?.width ?? 0;
	}
	get clientHeight() {
		return this._layout?.height ?? 0;
	}
	get scrollWidth() {
		return this._layout?.width ?? 0;
	}
	get scrollHeight() {
		return this._layout?.height ?? 0;
	}
	get scrollLeft() {
		return 0;
	}
	set scrollLeft(_v) {}
	get scrollTop() {
		return 0;
	}
	set scrollTop(_v) {}
	get clientLeft() {
		return 0;
	}
	get clientTop() {
		return 0;
	}
	get offsetLeft() {
		return 0;
	}
	get offsetTop() {
		return 0;
	}
	get offsetParent() {
		return this.isConnected ? (this.parentElement ?? null) : null;
	}
	get children() {
		return this._children.filter((child) => child.nodeType === ELEMENT_NODE);
	}
	get firstElementChild() {
		return this.children[0] ?? null;
	}
	get lastElementChild() {
		return this.children[this.children.length - 1] ?? null;
	}
	get nextElementSibling() {
		let sibling = this.nextSibling;
		while (sibling && sibling.nodeType !== ELEMENT_NODE) sibling = sibling.nextSibling;
		return sibling;
	}
	get previousElementSibling() {
		let sibling = this.previousSibling;
		while (sibling && sibling.nodeType !== ELEMENT_NODE) sibling = sibling.previousSibling;
		return sibling;
	}
	get innerHTML() {
		return (this._children ?? []).map(serializeNode).join('');
	}
	set innerHTML(html) {
		for (const child of [...(this._children ?? [])]) this.removeChild(child);
		if (html === null || html === undefined || html === '') return;
		const nodes = parseFragment(String(html), this.ownerDocument, this.namespaceURI);
		for (const node of nodes) this.appendChild(node);
	}
	get attributes() {
		return [...this._attributes.entries()].map(([name, value]) => ({ name, value }));
	}
	setAttribute(name, value) {
		const key = this.namespaceURI === HTML_NS ? String(name).toLowerCase() : String(name);
		const text = String(value);
		this._attributes.set(key, text);
		switch (key) {
			case 'id':
				break;
			case 'class':
				break;
			case 'value':
				this._value = text;
				break;
			case 'checked':
				this.checked = true;
				break;
			case 'disabled':
				this.disabled = true;
				break;
			case 'type':
				this.type = text;
				break;
			case 'style':
				this._style.cssText = text;
				break;
		}
	}
	setAttributeNS(_ns, name, value) {
		this._attributes.set(String(name), String(value));
	}
	getAttribute(name) {
		const key = this.namespaceURI === HTML_NS ? String(name).toLowerCase() : String(name);
		return this._attributes.has(key) ? this._attributes.get(key) : null;
	}
	getAttributeNS(_ns, name) {
		return this.getAttribute(name);
	}
	hasAttribute(name) {
		const key = this.namespaceURI === HTML_NS ? String(name).toLowerCase() : String(name);
		return this._attributes.has(key);
	}
	removeAttribute(name) {
		const key = this.namespaceURI === HTML_NS ? String(name).toLowerCase() : String(name);
		this._attributes.delete(key);
		if (key === 'disabled') this.disabled = false;
		if (key === 'checked') this.checked = false;
	}
	toggleAttribute(name, force) {
		const present = this.hasAttribute(name);
		const next = force === undefined ? !present : Boolean(force);
		if (next) this.setAttribute(name, '');
		else this.removeAttribute(name);
		return next;
	}
	getAttributeNames() {
		return [...this._attributes.keys()];
	}
	matches(selector) {
		return matchesSelectorList(this, selector);
	}
	closest(selector) {
		let node = this;
		while (node && node.nodeType === ELEMENT_NODE) {
			if (matchesSelectorList(node, selector)) return node;
			node = node.parentNode;
		}
		return null;
	}
	querySelector(selector) {
		for (const el of descendants(this)) {
			if (matchesSelectorList(el, selector)) return el;
		}
		return null;
	}
	querySelectorAll(selector) {
		return descendants(this).filter((el) => matchesSelectorList(el, selector));
	}
	getBoundingClientRect() {
		const rect = this._layout ?? { width: 0, height: 0, left: 0, top: 0 };
		const left = rect.left ?? 0;
		const top = rect.top ?? 0;
		const width = rect.width ?? 0;
		const height = rect.height ?? 0;
		return {
			x: left,
			y: top,
			left,
			top,
			right: left + width,
			bottom: top + height,
			width,
			height,
			toJSON() {
				return this;
			}
		};
	}
	getClientRects() {
		const rect = this.getBoundingClientRect();
		return rect.width || rect.height ? [rect] : [];
	}
	focus(options) {
		if (currentDocument) {
			const previous = currentDocument.activeElement;
			if (previous && previous !== this) previous.blur();
			currentDocument.activeElement = this;
			this._focusVisible = options?.focusVisible ?? false;
			this.dispatchEvent(makeEvent('focus'));
			this.dispatchEvent(makeEvent('focusin', { bubbles: true }));
		}
	}
	blur() {
		if (currentDocument && currentDocument.activeElement === this) {
			currentDocument.activeElement = currentDocument.body ?? null;
			this._focusVisible = false;
			this.dispatchEvent(makeEvent('blur'));
			this.dispatchEvent(makeEvent('focusout', { bubbles: true }));
		}
	}
	click() {
		this.dispatchEvent(makeEvent('click', { bubbles: true, cancelable: true }));
	}
	showPopover() {
		this._popoverOpen = true;
	}
	hidePopover() {
		this._popoverOpen = false;
	}
	animate(_keyframes, _options) {
		const animation = {
			cancel() {},
			finish() {},
			play() {},
			pause() {},
			commitStyles() {},
			onfinish: null,
			currentTime: 0,
			playState: 'finished',
			effect: null,
			finished: Promise.resolve(),
			addEventListener() {},
			removeEventListener() {}
		};
		return animation;
	}
	getAnimations() {
		return [];
	}
	scrollIntoView() {}
	setPointerCapture() {}
	releasePointerCapture() {}
	_clone(deep) {
		const copy = this.ownerDocument._createElement(this._localName, this.namespaceURI);
		for (const [name, value] of this._attributes.entries()) copy.setAttribute(name, value);
		copy._value = this._value;
		copy.checked = this.checked;
		copy.disabled = this.disabled;
		if (deep) {
			for (const child of this._children) copy.appendChild(child.cloneNode(true));
		}
		return copy;
	}
}

class FakeHTMLElement extends FakeElement {}
class FakeSVGElement extends FakeElement {
	constructor(ownerDocument, tagName, namespaceURI = SVG_NS) {
		super(ownerDocument, tagName, namespaceURI);
	}
}
class FakeCanvas extends FakeHTMLElement {
	constructor(ownerDocument, tagName = 'canvas') {
		super(ownerDocument, tagName);
		this._width = 300;
		this._height = 150;
		this._ctx = null;
	}
	get width() {
		return this._width;
	}
	set width(value) {
		this._width = Number(value) || 0;
	}
	get height() {
		return this._height;
	}
	set height(value) {
		this._height = Number(value) || 0;
	}
	getContext(type) {
		if (type !== '2d') return null;
		if (!this._ctx) {
			const noop = () => {};
			this._ctx = {
				canvas: this,
				save: noop,
				restore: noop,
				beginPath: noop,
				closePath: noop,
				moveTo: noop,
				lineTo: noop,
				quadraticCurveTo: noop,
				arc: noop,
				ellipse: noop,
				rect: noop,
				clip: noop,
				fill: noop,
				stroke: noop,
				fillRect: noop,
				strokeRect: noop,
				clearRect: noop,
				drawImage: noop,
				fillText: noop,
				measureText: (text) => ({ width: String(text).length * 8 }),
				createLinearGradient: () => ({ addColorStop: noop }),
				setLineDash: noop,
				fillStyle: '#000000',
				strokeStyle: '#000000',
				font: '10px sans-serif',
				textAlign: 'start',
				textBaseline: 'alphabetic',
				lineWidth: 1,
				lineCap: 'butt',
				globalAlpha: 1,
				imageSmoothingEnabled: true,
				imageSmoothingQuality: 'low'
			};
		}
		return this._ctx;
	}
	toDataURL(mime = 'image/png') {
		const payload = Buffer.from(`canvas:${this._width}x${this._height}`).toString('base64');
		return `data:${mime};base64,${payload}`;
	}
}

class FakeHTMLInputElement extends FakeHTMLElement {
	value = '';
	checked = false;
	disabled = false;
	type = 'text';
	files = [];
	multiple = false;
	accept = '';
	name = '';
	select() {}
	click() {
		super.click();
	}
}
class FakeHTMLButtonElement extends FakeHTMLElement {
	type = 'button';
}
class FakeHTMLTextAreaElement extends FakeHTMLElement {
	value = '';
}
class FakeHTMLSelectElement extends FakeHTMLElement {
	value = '';
	selectedIndex = -1;
	add() {}
	remove() {}
}
class FakeHTMLOptionElement extends FakeHTMLElement {
	value = '';
	selected = false;
	get disabled() {
		return this.hasAttribute('disabled');
	}
	set disabled(value) {
		if (value) this.setAttribute('disabled', '');
		else this.removeAttribute('disabled');
	}
}
class FakeHTMLMediaElement extends FakeHTMLElement {
	pause() {}
	play() {
		return Promise.resolve();
	}
	load() {}
}
class FakeHTMLTemplateElement extends FakeHTMLElement {
	constructor(ownerDocument, tagName = 'template', namespaceURI = HTML_NS) {
		super(ownerDocument, tagName, namespaceURI);
		this.content = new FakeDocumentFragment(ownerDocument);
	}
	set innerHTML(html) {
		for (const child of [...this.content._children]) this.content.removeChild(child);
		if (html === null || html === undefined || html === '') return;
		for (const node of parseFragment(String(html), this.ownerDocument, HTML_NS)) this.content.appendChild(node);
	}
	get innerHTML() {
		return this.content._children.map(serializeNode).join('');
	}
	_clone(deep) {
		const copy = new FakeHTMLTemplateElement(this.ownerDocument);
		if (deep) {
			for (const child of this.content._children) copy.content.appendChild(child.cloneNode(true));
		}
		return copy;
	}
}

class FakeRange {
	constructor() {
		this.startContainer = null;
		this.startOffset = 0;
		this.endContainer = null;
		this.endOffset = 0;
		this.collapsed = true;
	}
	setStart(node, offset) {
		this.startContainer = node;
		this.startOffset = offset;
	}
	setEnd(node, offset) {
		this.endContainer = node;
		this.endOffset = offset;
	}
	setStartAfter(node) {
		this.startContainer = node;
		this.startOffset = 1;
	}
	collapse() {
		this.collapsed = true;
	}
	selectNodeContents(node) {
		this.startContainer = node;
		this.endContainer = node;
		this.endOffset = node?.childNodes?.length ?? 0;
	}
	deleteContents() {
		if (this.startContainer && this.startContainer.nodeType === TEXT_NODE) {
			const start = this.startOffset;
			const end = this.endOffset;
			if (this.startContainer === this.endContainer) {
				this.startContainer.data = this.startContainer.data.slice(0, start) + this.startContainer.data.slice(end);
			}
		}
	}
	insertNode(node) {
		const container = this.startContainer;
		if (container && container.nodeType === TEXT_NODE && container.parentNode) {
			const offset = this.startOffset;
			const before = container.data.slice(0, offset);
			const after = container.data.slice(offset);
			container.data = before;
			const next = container.nextSibling;
			const space = new FakeText(container.ownerDocument, after);
			container.parentNode.insertBefore(node, next);
			if (after) container.parentNode.insertBefore(space, node.nextSibling);
		} else if (container) {
			const ref = container.childNodes?.[this.startOffset] ?? null;
			container.insertBefore(node, ref);
		}
	}
	getBoundingClientRect() {
		return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
	}
	getClientRects() {
		return [];
	}
	cloneRange() {
		const copy = new FakeRange();
		copy.startContainer = this.startContainer;
		copy.startOffset = this.startOffset;
		copy.endContainer = this.endContainer;
		copy.endOffset = this.endOffset;
		return copy;
	}
}

class FakeSelection {
	constructor() {
		this.ranges = [];
		this.anchorNode = null;
		this.anchorOffset = 0;
		this.focusNode = null;
		this.focusOffset = 0;
		this.rangeCount = 0;
		this.isCollapsed = true;
	}
	removeAllRanges() {
		this.ranges = [];
		this._refresh();
	}
	addRange(range) {
		this.ranges.push(range);
		this._refresh();
	}
	getRangeAt(index) {
		return this.ranges[index] ?? null;
	}
	setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
		this.anchorNode = anchorNode;
		this.anchorOffset = anchorOffset;
		this.focusNode = focusNode;
		this.focusOffset = focusOffset;
		const range = new FakeRange();
		range.setStart(anchorNode, anchorOffset);
		range.setEnd(focusNode, focusOffset);
		this.ranges = [range];
		this.rangeCount = 1;
		this.isCollapsed = anchorNode === focusNode && anchorOffset === focusOffset;
	}
	_refresh() {
		this.rangeCount = this.ranges.length;
		const last = this.ranges[this.ranges.length - 1];
		this.anchorNode = last?.startContainer ?? null;
		this.anchorOffset = last?.startOffset ?? 0;
		this.focusNode = last?.endContainer ?? null;
		this.focusOffset = last?.endOffset ?? 0;
		this.isCollapsed = this.anchorNode === this.focusNode && this.anchorOffset === this.focusOffset;
	}
	toString() {
		return '';
	}
}

class FakeDocument extends FakeNode {
	constructor() {
		super(null);
		this.ownerDocument = null;
		this.contentType = 'text/html';
		this.compatMode = 'CSS1Compat';
		this._selection = new FakeSelection();
		this.fonts = {
			ready: Promise.resolve(),
			addEventListener() {},
			removeEventListener() {}
		};
		this.styleSheets = [];
		const html = new FakeHTMLElement(this, 'html');
		const head = new FakeHTMLElement(this, 'head');
		const body = new FakeHTMLElement(this, 'body');
		html.appendChild(head);
		html.appendChild(body);
		this.appendChild(html);
		this.documentElement = html;
		this.head = head;
		this.body = body;
		this.activeElement = body;
		this.defaultView = null;
	}
	get nodeType() {
		return DOCUMENT_NODE;
	}
	get nodeName() {
		return '#document';
	}
	_createElement(tag, namespaceURI) {
		const name = String(tag);
		if (namespaceURI === SVG_NS) return new FakeSVGElement(this, name, namespaceURI);
		const lower = name.toLowerCase();
		if (lower === 'template') return new FakeHTMLTemplateElement(this, lower);
		if (lower === 'canvas') return new FakeCanvas(this, lower);
		if (lower === 'input') return new FakeHTMLInputElement(this, lower);
		if (lower === 'button') return new FakeHTMLButtonElement(this, lower);
		if (lower === 'textarea') return new FakeHTMLTextAreaElement(this, lower);
		if (lower === 'select') return new FakeHTMLSelectElement(this, lower);
		if (lower === 'option') return new FakeHTMLOptionElement(this, lower);
		if (['audio', 'video'].includes(lower)) return new FakeHTMLMediaElement(this, lower);
		return new FakeHTMLElement(this, lower);
	}
	createElement(tag, _options) {
		return this._createElement(tag, HTML_NS);
	}
	createElementNS(ns, tag, _options) {
		return this._createElement(tag, ns);
	}
	createTextNode(data) {
		return new FakeText(this, data);
	}
	createComment(data) {
		return new FakeComment(this, data);
	}
	createDocumentFragment() {
		return new FakeDocumentFragment(this);
	}
	createRange() {
		return new FakeRange();
	}
	importNode(node, deep) {
		return node.cloneNode(deep);
	}
	querySelector(selector) {
		return this.documentElement.querySelector(selector);
	}
	querySelectorAll(selector) {
		return this.documentElement.querySelectorAll(selector);
	}
	execCommand() {
		return false;
	}
	hasFocus() {
		return true;
	}
	getElementById(id) {
		return descendants(this.documentElement).find((el) => el.id === id) ?? null;
	}
	elementFromPoint() {
		return null;
	}
}

class FakeWindow extends FakeEventTarget {
	constructor(document) {
		super();
		this.document = document;
		document.defaultView = this;
		this.innerWidth = 1280;
		this.innerHeight = 800;
		this.devicePixelRatio = 1;
		this.location = {
			href: 'http://localhost/',
			origin: 'http://localhost',
			pathname: '/',
			search: '',
			hash: '',
			protocol: 'http:',
			host: 'localhost',
			hostname: 'localhost',
			assign() {},
			replace() {},
			reload() {}
		};
		this.navigator = {
			userAgent: 'Mozilla/5.0 (Node) StudioTest',
			platform: 'MacIntel',
			language: 'it-IT',
			languages: ['it-IT'],
			clipboard: {
				writeText: async () => {},
				readText: async () => ''
			}
		};
		this.localStorage = makeStorage();
		this.sessionStorage = makeStorage();
		this.__svelte = { uid: 1 };
		this.trustedTypes = undefined;
		this.getSelection = () => document._selection;
		this.matchMedia = (query) => ({
			matches: String(query).includes('prefers-reduced-motion') ? true : false,
			media: String(query),
			onchange: null,
			addEventListener() {},
			removeEventListener() {},
			addListener() {},
			removeListener() {},
			dispatchEvent() {
				return true;
			}
		});
		this.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
		this.cancelAnimationFrame = (id) => clearTimeout(id);
		this.setTimeout = (fn, ms, ...args) => setTimeout(fn, ms, ...args);
		this.clearTimeout = (id) => clearTimeout(id);
		this.setInterval = (fn, ms, ...args) => setInterval(fn, ms, ...args);
		this.clearInterval = (id) => clearInterval(id);
		this.queueMicrotask = (fn) => queueMicrotask(fn);
		this.addEventListener = FakeEventTarget.prototype.addEventListener.bind(this);
		this.removeEventListener = FakeEventTarget.prototype.removeEventListener.bind(this);
		this.dispatchEvent = FakeEventTarget.prototype.dispatchEvent.bind(this);
	}
}

function makeStorage() {
	const map = new Map();
	return {
		getItem(key) {
			return map.has(String(key)) ? map.get(String(key)) : null;
		},
		setItem(key, value) {
			map.set(String(key), String(value));
		},
		removeItem(key) {
			map.delete(String(key));
		},
		clear() {
			map.clear();
		},
		key(index) {
			return [...map.keys()][index] ?? null;
		},
		get length() {
			return map.size;
		}
	};
}

export function makeEvent(type, init = {}) {
	const event = new Event(type, {
		bubbles: Boolean(init.bubbles),
		cancelable: Boolean(init.cancelable)
	});
	for (const [key, value] of Object.entries(init)) {
		if (key !== 'bubbles' && key !== 'cancelable') {
			try {
				Object.defineProperty(event, key, { configurable: true, writable: true, value });
			} catch {
				// ignora
			}
		}
	}
	return event;
}

export function makeKeyboardEvent(type, init = {}) {
	const event = makeEvent(type, init);
	event.key = init.key ?? '';
	event.code = init.code ?? '';
	event.altKey = Boolean(init.altKey);
	event.ctrlKey = Boolean(init.ctrlKey);
	event.metaKey = Boolean(init.metaKey);
	event.shiftKey = Boolean(init.shiftKey);
	return event;
}

class FakeImage extends FakeEventTarget {
	constructor() {
		super();
		this.decoding = 'sync';
		this.onload = null;
		this.onerror = null;
		this.naturalWidth = 1000;
		this.naturalHeight = 500;
		this.width = 1000;
		this.height = 500;
		this.complete = false;
		this._src = '';
	}
	get src() {
		return this._src;
	}
	set src(value) {
		this._src = String(value ?? '');
		queueMicrotask(() => {
			this.complete = true;
			this.onload?.();
		});
	}
}

class FakeResizeObserver {
	constructor(callback) {
		this.callback = callback;
	}
	observe() {}
	unobserve() {}
	disconnect() {}
}

class FakeIntersectionObserver {
	constructor(callback) {
		this.callback = callback;
		this.root = null;
		this.rootMargin = '';
		this.thresholds = [];
	}
	observe() {}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}

class FakeMutationObserver {
	constructor(callback) {
		this.callback = callback;
	}
	observe() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}

const GLOBAL_NAMES = [
	'document', 'window', 'navigator', 'localStorage', 'sessionStorage', 'matchMedia',
	'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver',
	'MutationObserver', 'IntersectionObserver', 'Node', 'Element', 'HTMLElement', 'SVGElement', 'Text', 'Comment',
	'DocumentFragment', 'Document', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLTextAreaElement',
	'HTMLSelectElement', 'HTMLOptionElement', 'HTMLMediaElement', 'HTMLTemplateElement', 'HTMLCanvasElement',
	'HTMLImageElement', 'HTMLAnchorElement', 'HTMLDivElement', 'HTMLSpanElement',
	'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'FocusEvent', 'InputEvent', 'DragEvent', 'DOMException', 'Image', 'CSS'
];

class FakeMouseEvent extends Event {
	constructor(type, init = {}) {
		super(type, init);
		this.clientX = init.clientX ?? 0;
		this.clientY = init.clientY ?? 0;
		this.pageX = init.pageX ?? 0;
		this.pageY = init.pageY ?? 0;
		this.button = init.button ?? 0;
		this.buttons = init.buttons ?? 0;
		this.relatedTarget = init.relatedTarget ?? null;
	}
}
class FakePointerEvent extends FakeMouseEvent {
	constructor(type, init = {}) {
		super(type, init);
		this.pointerId = init.pointerId ?? 1;
		this.pointerType = init.pointerType ?? 'mouse';
	}
}
class FakeKeyboardEvent extends Event {
	constructor(type, init = {}) {
		super(type, init);
		this.key = init.key ?? '';
		this.code = init.code ?? '';
		this.altKey = Boolean(init.altKey);
		this.ctrlKey = Boolean(init.ctrlKey);
		this.metaKey = Boolean(init.metaKey);
		this.shiftKey = Boolean(init.shiftKey);
	}
}
class FakeFocusEvent extends Event {
	constructor(type, init = {}) {
		super(type, init);
		this.relatedTarget = init.relatedTarget ?? null;
	}
}
class FakeInputEvent extends Event {
	constructor(type, init = {}) {
		super(type, init);
		this.data = init.data ?? null;
		this.inputType = init.inputType ?? '';
	}
}
class FakeDragEvent extends FakeMouseEvent {
	constructor(type, init = {}) {
		super(type, init);
		this.dataTransfer = init.dataTransfer ?? null;
	}
}

export function installDom() {
	const previous = new Map();
	for (const name of GLOBAL_NAMES) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
	}
	const document = new FakeDocument();
	const window = new FakeWindow(document);
	currentDocument = document;

	Object.assign(document, { defaultView: window });
	const nav = window.navigator;
	const matchMedia = window.matchMedia.bind(window);
	const getComputedStyle = (element) => {
		const base = {
			position: 'static',
			transform: 'none',
			filter: 'none',
			opacity: '1',
			height: '0px',
			width: '0px',
			paddingTop: '0px',
			paddingBottom: '0px',
			marginTop: '0px',
			marginBottom: '0px',
			borderTopWidth: '0px',
			borderBottomWidth: '0px',
			display: 'block',
			visibility: 'visible',
			overflow: 'visible',
			pointerEvents: 'auto',
			getPropertyValue(name) {
				if (name && typeof this[name] === 'string') return this[name];
				return typeof name === 'string' && name.startsWith('--') ? '' : '';
			}
		};
		return new Proxy(base, {
			get(target, prop) {
				if (prop in target) return target[prop];
				const style = element?._style;
				if (style) {
					const val = style.getPropertyValue(toKebab(String(prop)));
					if (val) return val;
				}
				return typeof prop === 'string' ? '' : undefined;
			}
		});
	};
	const rAF = (fn) => setTimeout(() => fn(Date.now()), 0);
	const cAF = (id) => clearTimeout(id);

	const values = {
		document,
		window,
		navigator: nav,
		localStorage: window.localStorage,
		sessionStorage: window.sessionStorage,
		matchMedia,
		getComputedStyle,
		requestAnimationFrame: rAF,
		cancelAnimationFrame: cAF,
		ResizeObserver: FakeResizeObserver,
		MutationObserver: FakeMutationObserver,
		IntersectionObserver: FakeIntersectionObserver,
		Node: FakeNode,
		Element: FakeElement,
		HTMLElement: FakeHTMLElement,
		SVGElement: FakeSVGElement,
		Text: FakeText,
		Comment: FakeComment,
		DocumentFragment: FakeDocumentFragment,
		Document: FakeDocument,
		HTMLInputElement: FakeHTMLInputElement,
		HTMLButtonElement: FakeHTMLButtonElement,
		HTMLTextAreaElement: FakeHTMLTextAreaElement,
		HTMLSelectElement: FakeHTMLSelectElement,
		HTMLOptionElement: FakeHTMLOptionElement,
		HTMLMediaElement: FakeHTMLMediaElement,
		HTMLTemplateElement: FakeHTMLTemplateElement,
		HTMLCanvasElement: FakeCanvas,
		HTMLImageElement: FakeImage,
		Image: FakeImage,
		HTMLAnchorElement: class extends FakeHTMLElement {},
		HTMLDivElement: class extends FakeHTMLElement {},
		HTMLSpanElement: class extends FakeHTMLElement {},
		KeyboardEvent: FakeKeyboardEvent,
		MouseEvent: FakeMouseEvent,
		PointerEvent: FakePointerEvent,
		FocusEvent: FakeFocusEvent,
		InputEvent: FakeInputEvent,
		DragEvent: FakeDragEvent,
		DOMException: globalThis.DOMException ?? class extends Error {},
		CSS: { escape: (value) => String(value).replace(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`), supports: () => false }
	};
	for (const [name, value] of Object.entries(values)) {
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	}
	// `window` deve esporre le stesse classi globali.
	for (const [name, value] of Object.entries(values)) {
		try {
			window[name] = value;
		} catch {
			// alcune proprieta di Window sono readonly
		}
	}
	window.window = window;
	window.globalThis = window;

	return {
		document,
		window,
		uninstall() {
			if (currentDocument === document) currentDocument = null;
			for (const [name, descriptor] of previous) {
				if (descriptor) Object.defineProperty(globalThis, name, descriptor);
				else Reflect.deleteProperty(globalThis, name);
			}
		}
	};
}
