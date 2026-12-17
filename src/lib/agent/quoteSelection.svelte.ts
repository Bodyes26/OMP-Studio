// Selezione, copia, citazione e trascinamento dalle risposte (CMP-040/044).
//
// Un solo insieme di listener globali condiviso fra tutti i MarkdownInline
// montati: la barra «Cita / Copia» compare sulla selezione non vuota dentro
// una risposta, non attiva i link attraversati e sopravvive agli aggiornamenti
// dello streaming ripristinando gli stessi offset nel contenitore.

const POPUP_WIDTH = 184;
const POPUP_HEIGHT = 38;
const CLEAR_DELAY_MS = 120;

export const quotePopup = $state({
	visible: false,
	left: 0,
	top: 0,
	text: ''
});

export const quoteOwnerState = $state({ active: 0 });

let ownerSequence = 0;
export function nextQuoteOwnerId(): number {
	ownerSequence += 1;
	return ownerSequence;
}

interface SavedSelection {
	root: HTMLElement;
	selector: string;
	index: number;
	start: number;
	end: number;
	text: string;
	rangeText: string;
	rect: { left: number; top: number; bottom: number; right: number; width: number; height: number };
}

let saved: SavedSelection | null = null;
let listeners = 0;
let attached = false;
let pointerDown = false;
let ignoringSelection = false;
let clearTimer: number | null = null;
let showTimer: number | null = null;
let observer: MutationObserver | null = null;
let restoringQueued = false;
let scrollFrame = 0;

const SCOPE_SELECTORS = ['.assistant-entry', '.markdown-wrap', '[data-quote-scope]'] as const;
const EXCLUDED_SELECTOR =
	'.user-bubble, .composer-root, .composer-shell, .quote-selection-bar, input, textarea, [contenteditable="true"]';

function elementOf(node: Node | null): Element | null {
	if (!node) return null;
	return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function findScope(node: Node): { root: HTMLElement; selector: string; index: number } | null {
	const element = elementOf(node);
	if (!element || element.closest(EXCLUDED_SELECTOR)) return null;
	for (const selector of SCOPE_SELECTORS) {
		const root = element.closest(selector);
		if (root instanceof HTMLElement) {
			const matches = Array.from(document.querySelectorAll(selector));
			return { root, selector, index: matches.indexOf(root) };
		}
	}
	return null;
}

function boundaryOffset(root: HTMLElement, node: Node, offset: number): number {
	const range = document.createRange();
	range.selectNodeContents(root);
	range.setEnd(node, offset);
	return range.toString().length;
}

function locateOffset(root: HTMLElement, target: number): { node: Node; offset: number } {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	let remaining = Math.max(0, target);
	let last: Text | null = null;
	let node = walker.nextNode();
	while (node) {
		const text = node as Text;
		last = text;
		const length = text.data.length;
		if (remaining <= length) return { node: text, offset: remaining };
		remaining -= length;
		node = walker.nextNode();
	}
	if (last) return { node: last, offset: last.data.length };
	return { node: root, offset: root.childNodes.length };
}

function readSelection(): { selection: SavedSelection; range: Range } | null {
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
	const range = selection.getRangeAt(0);
	const rangeText = range.toString();
	if (!rangeText.trim()) return null;
	const text = selection.toString() || rangeText;
	const startElement = elementOf(range.startContainer);
	if (!startElement || startElement.closest(EXCLUDED_SELECTOR)) return null;
	const scope = findScope(range.startContainer);
	if (!scope) return null;
	if (!scope.root.contains(range.startContainer) || !scope.root.contains(range.endContainer)) return null;
	const start = boundaryOffset(scope.root, range.startContainer, range.startOffset);
	const end = boundaryOffset(scope.root, range.endContainer, range.endOffset);
	if (end <= start) return null;
	const rect = range.getBoundingClientRect();
	return {
		range,
		selection: {
			root: scope.root,
			selector: scope.selector,
			index: scope.index,
			start,
			end,
			text,
			rangeText,
			rect: { left: rect.left, top: rect.top, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height }
		}
	};
}

function positionPopup(rect: SavedSelection['rect']): void {
	const viewportWidth = window.innerWidth;
	const viewportHeight = window.innerHeight;
	quotePopup.left = Math.max(8, Math.min(rect.left, viewportWidth - POPUP_WIDTH - 8));
	if (rect.top > POPUP_HEIGHT + 12) {
		quotePopup.top = Math.max(8, rect.top - POPUP_HEIGHT - 8);
	} else {
		quotePopup.top = Math.max(8, Math.min(viewportHeight - POPUP_HEIGHT - 8, rect.bottom + 8));
	}
}

function showSelection(info: SavedSelection): void {
	saved = info;
	quotePopup.text = info.text;
	quotePopup.visible = true;
	positionPopup(info.rect);
	observeSaved();
}

function cancelClearTimer(): void {
	if (clearTimer !== null) {
		clearTimeout(clearTimer);
		clearTimer = null;
	}
}

function clearSaved(): void {
	cancelClearTimer();
	if (showTimer !== null) {
		clearTimeout(showTimer);
		showTimer = null;
	}
	saved = null;
	quotePopup.visible = false;
	quotePopup.text = '';
	if (observer) {
		observer.disconnect();
		observer = null;
	}
}

function resolveSavedRoot(entry: SavedSelection): HTMLElement | null {
	if (entry.root.isConnected) return entry.root;
	const matches = Array.from(document.querySelectorAll(entry.selector));
	const candidate = matches[entry.index] ?? matches[0];
	return candidate instanceof HTMLElement ? candidate : null;
}

function restoreRange(): void {
	if (!saved) return;
	const root = resolveSavedRoot(saved);
	if (!root) return;
	saved.root = root;
	const start = locateOffset(root, saved.start);
	const end = locateOffset(root, saved.end);
	const range = document.createRange();
	try {
		range.setStart(start.node, start.offset);
		range.setEnd(end.node, end.offset);
	} catch {
		return;
	}
	const selection = window.getSelection();
	if (!selection) return;
	ignoringSelection = true;
	selection.removeAllRanges();
	selection.addRange(range);
	ignoringSelection = false;
	const rect = range.getBoundingClientRect();
	saved.rect = { left: rect.left, top: rect.top, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height };
	if (quotePopup.visible) positionPopup(saved.rect);
}

function restoreIfLost(): void {
	if (!saved) return;
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
		restoreRange();
		return;
	}
	const range = selection.getRangeAt(0);
	const root = resolveSavedRoot(saved);
	if (!root || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
	if (range.toString() === saved.rangeText) return;
	restoreRange();
}

function observeSaved(): void {
	if (!saved) return;
	if (!observer) {
		observer = new MutationObserver((records) => {
			if (!saved) return;
			const scope = saved;
			const relevant = records.some((record) => {
				const target = record.target;
				if (scope.root.contains(target)) return true;
				for (const node of Array.from(record.addedNodes)) {
					if (scope.root.contains(node)) return true;
				}
				return !scope.root.isConnected;
			});
			if (!relevant || restoringQueued) return;
			restoringQueued = true;
			queueMicrotask(() => {
				restoringQueued = false;
				restoreIfLost();
			});
		});
	}
	observer.disconnect();
	observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

function onSelectionChange(): void {
	if (ignoringSelection) return;
	const current = readSelection();
	if (pointerDown) {
		if (current) saved = current.selection;
		return;
	}
	if (current) {
		cancelClearTimer();
		showSelection(current.selection);
		return;
	}
	if (saved) {
		// Non nascondere subito: durante lo streaming il DOM puo' collassare la
		// selezione per un istante prima che l'osservatore la ripristini.
		if (clearTimer !== null) clearTimeout(clearTimer);
		clearTimer = window.setTimeout(() => {
			clearTimer = null;
			const selection = window.getSelection();
			if (!selection || selection.isCollapsed || !selection.toString().trim()) clearSaved();
		}, CLEAR_DELAY_MS);
		return;
	}
	quotePopup.visible = false;
}

function showCurrentSelectionSoon(): void {
	if (showTimer !== null) clearTimeout(showTimer);
	showTimer = window.setTimeout(() => {
		showTimer = null;
		if (pointerDown) return;
		const current = readSelection();
		if (current) {
			showSelection(current.selection);
		} else {
			clearSaved();
		}
	}, 0);
}

function onPointerDown(event: PointerEvent): void {
	const target = elementOf(event.target instanceof Node ? event.target : null);
	if (target?.closest('.quote-selection-bar')) return;
	pointerDown = true;
	clearSaved();
}

function onPointerUp(event: Event): void {
	const target = elementOf(event.target instanceof Node ? event.target : null);
	if (target?.closest('.quote-selection-bar')) return;
	pointerDown = false;
	showCurrentSelectionSoon();
}

function onKeyDown(event: KeyboardEvent): void {
	if (event.key === 'Escape') {
		clearSaved();
		return;
	}
	if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === 'c' || event.key.toLowerCase() === 'x')) {
		return;
	}
	if (event.shiftKey && (event.key.length > 1 || event.key === 'Shift')) return;
	if (!saved) return;
	const target = elementOf(event.target instanceof Node ? event.target : null);
	if (target?.closest(EXCLUDED_SELECTOR)) return;
	clearSaved();
}

function onDragStart(event: DragEvent): void {
	const current = readSelection();
	const info = current?.selection ?? saved;
	if (!info) return;
	const transfer = event.dataTransfer;
	if (!transfer) return;
	transfer.effectAllowed = 'copy';
	transfer.setData('text/x-studio-quote', info.text);
	transfer.setData('text/plain', info.text);
	quotePopup.visible = false;
}

function onWindowBlur(): void {
	pointerDown = false;
}

function onScroll(): void {
	if (scrollFrame || !quotePopup.visible || !saved) return;
	scrollFrame = requestAnimationFrame(() => {
		scrollFrame = 0;
		if (!quotePopup.visible || !saved) return;
		const selection = window.getSelection();
		if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
		const rect = selection.getRangeAt(0).getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) return;
		saved.rect = { left: rect.left, top: rect.top, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height };
		positionPopup(saved.rect);
	});
}

function attachListeners(): void {
	if (attached || typeof document === 'undefined') return;
	attached = true;
	document.addEventListener('pointerdown', onPointerDown, true);
	document.addEventListener('pointerup', onPointerUp, true);
	document.addEventListener('pointercancel', onPointerUp, true);
	document.addEventListener('mouseup', onPointerUp, true);
	document.addEventListener('keydown', onKeyDown, true);
	document.addEventListener('selectionchange', onSelectionChange);
	document.addEventListener('dragstart', onDragStart, true);
	window.addEventListener('scroll', onScroll, true);
	window.addEventListener('blur', onWindowBlur);
}

function detachListeners(): void {
	if (!attached) return;
	attached = false;
	document.removeEventListener('pointerdown', onPointerDown, true);
	document.removeEventListener('pointerup', onPointerUp, true);
	document.removeEventListener('pointercancel', onPointerUp, true);
	document.removeEventListener('mouseup', onPointerUp, true);
	document.removeEventListener('keydown', onKeyDown, true);
	document.removeEventListener('selectionchange', onSelectionChange);
	document.removeEventListener('dragstart', onDragStart, true);
	window.removeEventListener('scroll', onScroll, true);
	window.removeEventListener('blur', onWindowBlur);
	if (scrollFrame) cancelAnimationFrame(scrollFrame);
	scrollFrame = 0;
	clearSaved();
}

export function acquireQuoteSelection(): () => void {
	listeners += 1;
	attachListeners();
	return () => {
		listeners = Math.max(0, listeners - 1);
		if (listeners === 0) detachListeners();
	};
}

/** «Cita»: manda l'estratto al composer e chiude la barra. */
export function quoteSelected(): void {
	const text = saved?.text || quotePopup.text;
	if (!text) return;
	window.dispatchEvent(new CustomEvent('studio-quote', { detail: { text } }));
	window.getSelection()?.removeAllRanges();
	clearSaved();
}

/** «Copia»: copia l'estratto senza alterare la selezione. */
export async function copySelected(): Promise<void> {
	const text = saved?.text || quotePopup.text;
	if (!text) return;
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		const area = document.createElement('textarea');
		area.value = text;
		area.setAttribute('readonly', '');
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		area.select();
		try {
			document.execCommand('copy');
		} catch {
			// Il testo resta selezionabile se anche il ripiego non e' disponibile.
		}
		area.remove();
	}
	quotePopup.visible = false;
}
