<script lang="ts">
	/**
	 * Editor contenteditable con badge non modificabili (@file e /comando) (C19).
	 * Gestisce incollaggio testo semplice/file, sicurezza composizione IME,
	 * navigazione caret, cancellazione e undo nativo.
	 */
	import {
		serializeEditorDom,
		segmentsToWireText,
		parsePlainTextToSegments,
		renderSegmentsToDom,
		fillPasteFragment,
		NBSP,
		type ComposerSegment,
		type ComposerTrigger,
		type ComposerTriggerKind
	} from '#lib/agent/composerDoc.ts';
	import { isImeComposing } from '#lib/agent/askFocus.ts';
	import { choosePasteContent } from '#lib/agent/composerSubmit.ts';
	import { m } from '#lib/paraglide/messages.js';

	// Testo prima del caret che apre ciascuna palette: il carattere a inizio
	// testo o dopo uno spazio, cosi' un / dentro un percorso o un # dentro una
	// parola non aprono nulla.
	const TRIGGER_PATTERNS: Record<ComposerTriggerKind, RegExp> = {
		'@': /(?:^|[\s\u00A0])@([^\s\u00A0@]*)$/,
		'/': /(?:^|[\s\u00A0])\/([\w:-]*)$/,
		'#': /(?:^|[\s\u00A0])#([^\s\u00A0#]*)$/,
		'!': /(?:^|[\s\u00A0])!([^\s\u00A0!]*)$/
	};

	let {
		placeholder = '',
		ariaLabel = m.chat_v2_composer_editor_aria(),
		submitWithModifier = false,
		disabled = false,
		triggers = ['@', '/'],
		onSend,
		onFilesPaste,
		onPreparePaste,
		onTriggerChange,
		onKeydownFilter,
		onInput
	} = $props<{
		placeholder?: string;
		ariaLabel?: string;
		/**
		 * Invio va a capo e solo Ctrl/Cmd+Invio chiama `onSend`: serve dove si scrive
		 * un testo lungo e ponderato (Task Editor), non una battuta della chat.
		 */
		submitWithModifier?: boolean;
		disabled?: boolean;
		/** Caratteri che aprono la palette; `#` e `!` servono solo al companion. */
		triggers?: ComposerTriggerKind[];
		onSend?: (isAlt: boolean) => void;
		onFilesPaste?: (files: FileList | File[]) => void;
		/**
		 * Incolla di testo. `null` lascia l'inserimento grezzo (undo nativo).
		 * Un array sostituisce il frammento con segmenti gia' risolti (badge).
		 */
		onPreparePaste?: (text: string) => ComposerSegment[] | null;
		onTriggerChange?: (trigger: ComposerTrigger | null) => void;
		onKeydownFilter?: (e: KeyboardEvent) => boolean;
		onInput?: () => void;
	}>();

	let editorEl = $state<HTMLDivElement | null>(null);
	let isComposing = $state(false);
	let isBlank = $state(true);
	let dismissedTrigger = $state<{ node: Node; start: number } | null>(null);
	let lastTrigger: ComposerTrigger | null = null;

	export function focus(): void {
		editorEl?.focus();
	}

	/** Fuoco con il cursore in fondo al testo (riapertura di una bozza). */
	export function focusEnd(): void {
		if (!editorEl) return;
		editorEl.focus();
		caretAfter(editorEl, editorEl.childNodes.length);
	}

	export function clear(): void {
		if (editorEl) {
			editorEl.innerHTML = '';
			// Il testo e' sparito per volonta' dell'app: una composizione IME
			// rimasta aperta non ricevera' piu' il suo compositionend e
			// bloccherebbe Invio per sempre.
			isComposing = false;
			sync();
		}
	}

	export function getSegments(): ComposerSegment[] {
		if (!editorEl) return [];
		return serializeEditorDom(editorEl);
	}

	export function getWireText(isSkill?: (name: string) => boolean): string {
		return segmentsToWireText(getSegments(), isSkill);
	}

	export function setSegments(segs: ComposerSegment[]): void {
		if (!editorEl) return;
		renderSegmentsToDom(segs, editorEl);
		// Sostituzione programmatica del documento (bozza riletta, coda
		// ripristinata): la composizione in corso non puo' piu' chiudersi.
		isComposing = false;
		sync();
	}

	export function setPlainText(text: string, isSkill?: (name: string) => boolean): void {
		const segs = parsePlainTextToSegments(text, isSkill);
		setSegments(segs);
	}

	export function getIsBlank(): boolean {
		return isBlank;
	}

	export function getIsEmpty(): boolean {
		const segs = getSegments();
		return !segs.some((s) => s.t !== 'text' || s.s.trim().length > 0);
	}

	/**
	 * Posiziona il cursore subito dopo il nodo specificato.
	 */
	function caretAfter(node: Node, offset: number) {
		const sel = window.getSelection();
		if (!sel) return;
		const r = document.createRange();
		r.setStart(node, offset);
		r.collapse(true);
		sel.removeAllRanges();
		sel.addRange(r);
	}

	/**
	 * Inserisce un carattere di trigger (`@`, `#`, `/`, `!`) alla posizione del
	 * cursore, staccato dalla parola precedente perche' la palette si apra.
	 */
	export function insertTrigger(char: ComposerTriggerKind): void {
		if (!editorEl) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !editorEl.contains(sel.anchorNode)) {
			caretAfter(editorEl, editorEl.childNodes.length);
		}
		const node = sel?.anchorNode;
		const prev = node?.nodeType === Node.TEXT_NODE ? (node.textContent ?? '')[(sel?.anchorOffset ?? 1) - 1] : undefined;
		const textToInsert = prev && !/[\s\u00A0]/.test(prev) ? ` ${char}` : char;
		document.execCommand('insertText', false, textToInsert);
		sync();
	}

	/**
	 * Sostituisce il range del trigger corrente con il badge specificato (o lo elimina).
	 */
	export function replaceTrigger(badgeEl: HTMLElement | null, trigger: { node: Text; start: number; query: string }): void {
		if (!editorEl) return;
		const range = document.createRange();
		range.setStart(trigger.node, trigger.start);
		range.setEnd(trigger.node, Math.min(trigger.node.length, trigger.start + 1 + trigger.query.length));
		range.deleteContents();

		if (badgeEl) {
			range.insertNode(badgeEl);
			const spaceNode = document.createTextNode(NBSP);
			badgeEl.after(spaceNode);
			caretAfter(spaceNode, 1);
		} else {
			caretAfter(trigger.node, trigger.start);
		}
		sync();
	}

	/**
	 * Inserisce testo semplice alla posizione del cursore (in fondo se il
	 * cursore non e' nell'editor) senza toccare il resto della bozza. Le
	 * menzioni `@percorso` e un `/comando` iniziale diventano badge.
	 */
	export function insertPlainText(text: string, isSkill?: (name: string) => boolean): void {
		if (!editorEl || !text) return;
		const segs = parsePlainTextToSegments(text, isSkill);
		if (segs.length === 0) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !editorEl.contains(sel.anchorNode)) {
			caretAfter(editorEl, editorEl.childNodes.length);
		}
		const range = window.getSelection()?.getRangeAt(0);
		if (!range) return;
		range.deleteContents();
		const scratch = document.createElement('div');
		renderSegmentsToDom(segs, scratch);
		const last = scratch.lastChild;
		const frag = document.createDocumentFragment();
		frag.append(...Array.from(scratch.childNodes));
		range.insertNode(frag);
		if (last) {
			if (last.nodeType === Node.TEXT_NODE) caretAfter(last, (last.textContent ?? '').length);
			else caretAfter(editorEl, Array.from(editorEl.childNodes).indexOf(last as ChildNode) + 1);
		}
		sync();
	}

	/**
	 * Inserisce dei badge alla posizione del cursore (in fondo se il cursore
	 * non e' nell'editor), ciascuno seguito da uno spazio: e' il percorso dei
	 * file trascinati o scelti dal selettore, che non passano da un trigger.
	 */
	export function insertBadges(badges: HTMLElement[]): void {
		if (!editorEl || badges.length === 0) return;
		editorEl.focus();
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !editorEl.contains(sel.anchorNode)) {
			caretAfter(editorEl, editorEl.childNodes.length);
		}
		const range = window.getSelection()?.getRangeAt(0);
		if (!range) return;
		range.deleteContents();
		// Staccato dalla parola precedente, come una menzione scritta a mano.
		const before = range.startContainer.nodeType === Node.TEXT_NODE
			? (range.startContainer.textContent ?? '')[range.startOffset - 1]
			: undefined;
		let anchor: Node | null = null;
		const frag = document.createDocumentFragment();
		if (before && !/[\s ]/.test(before)) frag.appendChild(document.createTextNode(NBSP));
		for (const badge of badges) {
			frag.appendChild(badge);
			anchor = document.createTextNode(NBSP);
			frag.appendChild(anchor);
		}
		range.insertNode(frag);
		if (anchor) caretAfter(anchor, 1);
		sync();
	}

	export function dismissCurrentTrigger(trigger: { node: Text; start: number }): void {
		dismissedTrigger = { node: trigger.node, start: trigger.start };
		publishTrigger(null);
	}

	/**
	 * Legge lo stato del trigger abilitato alla posizione corrente del caret.
	 */
	function readTrigger(): ComposerTrigger | null {
		if (!editorEl) return null;
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
		const node = sel.anchorNode;
		if (!node || node.nodeType !== Node.TEXT_NODE || !editorEl.contains(node)) return null;

		const fullText = node.textContent ?? '';
		const before = fullText.slice(0, sel.anchorOffset);

		let kind: ComposerTriggerKind | null = null;
		let query = '';
		for (const candidate of triggers as ComposerTriggerKind[]) {
			const match = before.match(TRIGGER_PATTERNS[candidate]);
			if (match) {
				kind = candidate;
				query = match[1];
				break;
			}
		}
		if (!kind) return null;

		const start = sel.anchorOffset - query.length - 1;
		if (dismissedTrigger && dismissedTrigger.node === node && dismissedTrigger.start === start) {
			return null;
		}

		// Calcolo coordinate Range rettangolo del caret
		const range = document.createRange();
		range.setStart(node, start);
		range.setEnd(node, start + 1);
		const rect = range.getBoundingClientRect();

		return {
			kind,
			query,
			node: node as Text,
			start,
			caretRect: { left: rect.left, top: rect.top }
		};
	}

	function publishTrigger(trigger: ComposerTrigger | null) {
		// Il keyup delle frecce non cambia il trigger: ripubblicarlo ricrea la
		// palette nel parent e riporta la selezione alla prima voce.
		if (
			trigger?.kind === lastTrigger?.kind &&
			trigger?.query === lastTrigger?.query &&
			trigger?.node === lastTrigger?.node &&
			trigger?.start === lastTrigger?.start &&
			trigger?.caretRect.left === lastTrigger?.caretRect.left &&
			trigger?.caretRect.top === lastTrigger?.caretRect.top
		) return;
		lastTrigger = trigger;
		onTriggerChange?.(trigger);
	}

	function sync() {
		if (!editorEl) return;
		// Pulizia nodi vuoti residui
		if (!editorEl.textContent && !editorEl.querySelector('[data-kind]') && editorEl.innerHTML) {
			editorEl.innerHTML = '';
		}

		isBlank = !editorEl.textContent && !editorEl.querySelector('[data-kind]');
		onInput?.();

		publishTrigger(readTrigger());
	}

	function ensureCaretInEditor() {
		if (!editorEl) return;
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !editorEl.contains(sel.anchorNode)) {
			caretAfter(editorEl, editorEl.childNodes.length);
		}
	}

	/**
	 * Inserisce segmenti gia' risolti al posto della selezione. `insertHTML`
	 * resta un solo passo di undo; se il browser lo rifiuta si inserisce il
	 * frammento a mano.
	 */
	function insertPreparedSegments(segs: ComposerSegment[]): void {
		if (!editorEl) return;
		editorEl.focus();
		ensureCaretInEditor();
		if (segs.length === 0) {
			const sel = window.getSelection();
			if (sel && !sel.isCollapsed && editorEl.contains(sel.anchorNode)) {
				document.execCommand('delete');
			}
			return;
		}
		const scratch = document.createElement('div');
		fillPasteFragment(segs, scratch);
		const html = scratch.innerHTML;
		if (html && document.execCommand('insertHTML', false, html)) return;
		const range = window.getSelection()?.getRangeAt(0);
		if (!range) return;
		range.deleteContents();
		const last = scratch.lastChild;
		const frag = document.createDocumentFragment();
		frag.append(...Array.from(scratch.childNodes));
		range.insertNode(frag);
		if (last) {
			if (last.nodeType === Node.TEXT_NODE) caretAfter(last, (last.textContent ?? '').length);
			else caretAfter(editorEl, Array.from(editorEl.childNodes).indexOf(last as ChildNode) + 1);
		}
	}

	function handlePaste(e: ClipboardEvent) {
		e.preventDefault();
		const clipboard = e.clipboardData;
		if (!clipboard) return;

		const text = clipboard.getData('text/plain') ?? '';
		const html = clipboard.getData('text/html') ?? '';
		const content = choosePasteContent(text, html, clipboard.files?.length ?? 0);
		if (content === 'files') {
			onFilesPaste?.(clipboard.files);
			return;
		}
		if (content === 'none') return;
		const prepared = onPreparePaste?.(text) ?? null;
		if (prepared) {
			insertPreparedSegments(prepared);
		} else {
			// Nessun token riconosciuto: testo semplice, un solo passo di undo.
			document.execCommand('insertText', false, text);
		}
		sync();
		if (content === 'both') {
			// Prompt e screenshot dall'estensione Portalino: il testo va nel
			// composer, le immagini diventano allegati.
			const images = Array.from(clipboard.files).filter((file) => file.type.startsWith('image/'));
			if (images.length > 0) onFilesPaste?.(images);
		}
	}

	/**
	 * Tasti che spostano il caret senza toccare il testo. Sono gli unici per
	 * cui il `keyup` deve risincronizzare: dopo un tasto che scrive e' gia'
	 * arrivato `input`, e ripetere li' la lettura del DOM (con la
	 * `getBoundingClientRect` del trigger) era lavoro doppio a ogni carattere.
	 */
	const CARET_KEYS = new Set([
		'ArrowLeft',
		'ArrowRight',
		'ArrowUp',
		'ArrowDown',
		'Home',
		'End',
		'PageUp',
		'PageDown'
	]);

	function handleKeyUp(e: KeyboardEvent) {
		if (!CARET_KEYS.has(e.key)) return;
		sync();
	}

	function handleKeyDown(e: KeyboardEvent) {
		// Composizione IME (CJK, tasti morti): i tasti appartengono all'IME,
		// anche quelli che la palette o il genitore intercetterebbero (Invio
		// sceglieva un suggerimento mentre si confermava un ideogramma).
		if (isImeComposing(e, isComposing)) return;

		// Se la palette o il parent ha gestito il tasto (es. frecce, invio scelta, Esc)
		if (onKeydownFilter && onKeydownFilter(e)) {
			return;
		}

		if (e.key === 'Enter') {
			if (submitWithModifier) {
				// Invio semplice resta il ritorno a capo nativo del contenteditable.
				if (!(e.ctrlKey || e.metaKey)) return;
				e.preventDefault();
				onSend?.(e.altKey);
				return;
			}
			if (e.shiftKey || e.ctrlKey) {
				// Shift/Ctrl+Invio inseriscono un ritorno a capo.
				return;
			}
			e.preventDefault();
			const isAlt = e.altKey;
			onSend?.(isAlt);
			return;
		}

		// Il testo e il trigger si rileggono da `input` (e dai metodi che
		// modificano l'editor); qui non serve un secondo giro a ogni tasto.
	}
</script>

<div class="composer-editor-wrapper">
	{#if isBlank}
		<div class="editor-placeholder" aria-hidden="true">
			{placeholder}
		</div>
	{/if}

	<div
		bind:this={editorEl}
		contenteditable={!disabled}
		role="textbox"
		tabindex={disabled ? -1 : 0}
		aria-multiline="true"
		aria-label={ariaLabel}
		spellcheck="false"
		class="composer-editable"
		class:disabled
		oninput={sync}
		onkeyup={handleKeyUp}
		oncut={() => setTimeout(sync, 0)}
		onblur={() => publishTrigger(null)}
		onfocus={sync}
		onpaste={handlePaste}
		onkeydown={handleKeyDown}
		oncompositionstart={() => (isComposing = true)}
		oncompositionend={() => {
			isComposing = false;
			sync();
		}}
	></div>
</div>

<style>
	.composer-editor-wrapper {
		position: relative;
		width: 100%;
		min-width: 0;
		padding: 10px 14px 4px;
	}

	.editor-placeholder {
		position: absolute;
		left: 14px;
		right: 14px;
		top: 10px;
		color: var(--ink-faint);
		font-family: var(--font-ui);
		font-size: var(--text-chat);
		line-height: 24px;
		pointer-events: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		user-select: none;
	}

	.composer-editor-wrapper:has(.composer-editable:not(:empty)) .editor-placeholder,
	.composer-editor-wrapper:has(:global([data-kind])) .editor-placeholder {
		display: none !important;
	}

	/* Altezza regolabile dal consumatore: la chat resta 24-240 px, il Task Editor
	   imposta --editor-min-height e --editor-max-height sul contenitore. */
	.composer-editable {
		min-height: var(--editor-min-height, 24px);
		max-height: var(--editor-max-height, 240px);
		overflow-y: auto;
		overflow-x: hidden;
		outline: none;
		font-family: var(--font-ui);
		font-size: var(--text-chat);
		line-height: 24px;
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.composer-editable :global(.chat-badge) {
		max-width: min(260px, calc(100% - 2px));
	}

	.composer-editable.disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
