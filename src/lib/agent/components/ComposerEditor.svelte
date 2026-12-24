<script lang="ts">
	/**
	 * Editor contenteditable con badge non modificabili (@file, /comando,
	 * progetto/ruolo, allegati e riferimenti), citazioni brevi o espandibili e
	 * sottolineatura dei riferimenti dubbi. Gestisce incolla testo/file,
	 * sicurezza composizione IME, navigazione caret, cancellazione dei badge,
	 * trascinamento, undo nativo e sincronizzazione con gli allegati.
	 */
	import { untrack } from 'svelte';
	import {
		serializeEditorDom,
		segmentsToWireText,
		parsePlainTextToSegments,
		renderSegmentsToDom,
		fillPasteFragment,
		createAttachmentBadgeElement,
		createAttachmentRefElement,
		createReferenceBadgeElement,
		createInlineQuoteElement,
		createQuoteBlockElement,
		refreshAttachmentBadgeElement,
		refreshAttachmentRefBadgeElement,
		measureQuoteBlockOverflow,
		readBadgeId,
		writeBadgeId,
		NBSP,
		type ComposerSegment,
		type ComposerTrigger,
		type ComposerTriggerKind
	} from '#lib/agent/composerDoc.ts';
	import {
		classifyQuote,
		findAttachmentById,
		findReferenceMatches,
		ordinalFromLabel,
		type InlineAttachment,
		type ReferenceMatch
	} from '#lib/agent/composerInline.ts';
	import type { ComposerAttachment } from './AttachmentThumb.svelte';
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

	const RECOGNIZE_IDLE_MS = 300;
	// Il riconoscimento incrementale guarda solo l'intorno del cursore: un
	// riferimento o un suggerimento non puo' nascere a migliaia di caratteri
	// di distanza da li' senza che il testo sia gia' stato visitato prima.
	const INCREMENTAL_SCAN_LOOKBACK = 512;
	const INCREMENTAL_SCAN_LOOKAHEAD = 128;
	const INCREMENTAL_SCAN_MAX_EXTRA = 512;
	const WORD_CHAR = /[\p{L}\p{N}_]/u;
	// Il trigger e' sempre in coda al testo prima del cursore: leggere l'intero
	// nodo a ogni tasto su un prompt lungo copiava e rileggeva tutto il testo.
	const TRIGGER_LOOKBEHIND = 512;

	interface SavedSelection {
		anchorPath: number[];
		anchorOffset: number;
		focusPath: number[];
		focusOffset: number;
	}

	let {
		placeholder = '',
		ariaLabel = m.chat_v2_composer_editor_aria(),
		submitWithModifier = false,
		disabled = false,
		triggers = ['@', '/'],
		attachments,
		onAttachmentClick,
		onMissingImage,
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
		/** Allegati del composer: la loro presenza abilita i riferimenti inline. */
		attachments?: ComposerAttachment[];
		/** Clic su un badge allegato o su un riferimento risolto. */
		onAttachmentClick?: (id: string | number, anchor: HTMLElement) => void;
		/** Clic su un posto ordinale tratteggiato o su un riferimento mancante. */
		onMissingImage?: (ordinal: number) => void;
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
	let dropActive = $state(false);
	let dismissedTrigger = $state<{ node: Node; start: number } | null>(null);
	let lastTrigger: ComposerTrigger | null = null;

	// Posto ordinale scelto con un clic: il prossimo allegato lo riempie.
	let armedSlot: number | null = null;
	// Badge trascinato dentro l'editor per spostarlo senza cambiare identita'.
	let draggingBadge: HTMLElement | null = null;
	let recognizeTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingRecognizeAnchor: { node: Text; offset: number } | null = null;
	let quoteMeasureFrame = 0;
	// La maggior parte delle bozze non ha citazioni a blocco: senza questo
	// segnale ogni ridimensionamento dell'editor scandiva il DOM e misurava
	// overflow che non esistevano.
	let hasQuoteBlocks = false;
	// Contenuto arrivato per via programmatica (bozza riletta, allegati
	// cambiati): il primo giro di riconoscimento torna completo, poi si
	// riprende il percorso incrementale intorno al cursore.
	let needsFullRecognize = false;
	// Presenza di nodi e badge tracciati dal solo MutationObserver: al posto
	// delle vecchie regole strutturali che ricalcolavano gli stili di mezzo
	// documento.
	let hasEditorContent = $state(false);
	let hasEditorBadge = $state(false);
	// Il trigger annuncia subito i suoi campi; il rect del caret si legge una
	// sola volta per frame, dopo la mutazione del DOM, non dentro l'evento.
	let caretMeasureFrame = 0;
	let caretMeasureTrigger: ComposerTrigger | null = null;

	const attachmentList = $derived<ComposerAttachment[]>(attachments ?? []);
	const inlineFeatures = $derived(attachments !== undefined);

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
			clearRecognizeTimer();
			editorEl.innerHTML = '';
			// Il testo e' sparito per volonta' dell'app: una composizione IME
			// rimasta aperta non ricevera' piu' il suo compositionend e
			// bloccherebbe Invio per sempre.
			isComposing = false;
			armedSlot = null;
			draggingBadge = null;
			hasQuoteBlocks = false;
			needsFullRecognize = false;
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
		clearRecognizeTimer();
		renderSegmentsToDom(segs, editorEl);
		// Sostituzione programmatica del documento (bozza riletta, coda
		// ripristinata): la composizione in corso non puo' piu' chiudersi.
		isComposing = false;
		armedSlot = null;
		hasQuoteBlocks = editorEl.querySelector('.composer-quote-block') !== null;
		needsFullRecognize = segs.length > 0;
		refreshAllAttachmentBadges(attachmentList);
		scheduleQuoteMeasurements();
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

	function caretAfterNode(node: Node): void {
		const sel = window.getSelection();
		if (!sel) return;
		const r = document.createRange();
		r.setStartAfter(node);
		r.collapse(true);
		sel.removeAllRanges();
		sel.addRange(r);
	}

	function nodePath(root: Node, node: Node): number[] | null {
		const path: number[] = [];
		let current: Node | null = node;
		while (current && current !== root) {
			const parent: Node | null = current.parentNode;
			if (!parent) return null;
			const siblings = Array.from(parent.childNodes);
			const index = siblings.indexOf(current as ChildNode);
			if (index < 0) return null;
			path.unshift(index);
			current = parent;
		}
		return current === root ? path : null;
	}

	function nodeAtPath(root: Node, path: readonly number[]): Node | null {
		let current: Node | null = root;
		for (const index of path) {
			if (!current || index < 0 || index >= current.childNodes.length) return null;
			current = current.childNodes[index];
		}
		return current;
	}

	function maxOffset(node: Node): number {
		if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE) {
			return node.textContent?.length ?? 0;
		}
		return node.childNodes.length;
	}

	/**
	 * Salva la selezione come percorso di nodi relativo all'editor: sopravvive
	 * all'aprire un popover e al rimontaggio del composer nella stessa bozza.
	 */
	export function saveSelection(): unknown {
		if (!editorEl) return null;
		const sel = window.getSelection();
		if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return null;
		if (!editorEl.contains(sel.anchorNode) || !editorEl.contains(sel.focusNode)) return null;
		const anchorPath = nodePath(editorEl, sel.anchorNode);
		const focusPath = nodePath(editorEl, sel.focusNode);
		if (!anchorPath || !focusPath) return null;
		const saved: SavedSelection = {
			anchorPath,
			anchorOffset: sel.anchorOffset,
			focusPath,
			focusOffset: sel.focusOffset
		};
		return saved;
	}

	/** Ripristina la selezione salvata; un valore non piu' valido viene ignorato. */
	export function restoreSelection(value: unknown): void {
		if (!editorEl || !value || typeof value !== 'object') return;
		const saved = value as Partial<SavedSelection>;
		if (!Array.isArray(saved.anchorPath) || !Array.isArray(saved.focusPath)) return;
		const anchorNode = nodeAtPath(editorEl, saved.anchorPath);
		const focusNode = nodeAtPath(editorEl, saved.focusPath);
		if (!anchorNode || !focusNode) return;
		if (!editorEl.contains(anchorNode) || !editorEl.contains(focusNode)) return;
		const anchorOffset = Math.max(0, Math.min(Number(saved.anchorOffset) || 0, maxOffset(anchorNode)));
		const focusOffset = Math.max(0, Math.min(Number(saved.focusOffset) || 0, maxOffset(focusNode)));
		editorEl.focus();
		const sel = window.getSelection();
		if (!sel) return;
		try {
			if (typeof sel.setBaseAndExtent === 'function') {
				sel.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
			} else {
				const range = document.createRange();
				range.setStart(anchorNode, anchorOffset);
				range.setEnd(focusNode, focusOffset);
				sel.removeAllRanges();
				sel.addRange(range);
			}
		} catch {
			// Il DOM e' cambiato fra salvataggio e ripristino: il fuoco resta
			// nell'editor senza scegliere una posizione arbitraria.
		}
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
			const spaceNode = document.createTextNode(' ');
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
		// I soli nodi appena inseriti possono contenere nuovi riferimenti: il
		// resto della bozza lunga non viene riletto a ogni inserimento.
		const insertedTexts = collectEditableTextNodes(scratch);
		const last = scratch.lastChild;
		const frag = document.createDocumentFragment();
		frag.append(...Array.from(scratch.childNodes));
		range.insertNode(frag);
		if (last) {
			if (last.nodeType === Node.TEXT_NODE) caretAfter(last, (last.textContent ?? '').length);
			else caretAfterNode(last);
		}
		hasQuoteBlocks = editorEl.querySelector('.composer-quote-block') !== null;
		if (inlineFeatures) recognizeInsertedNodes(insertedTexts);
		scheduleQuoteMeasurements();
		sync();
	}

	function recognizeInsertedNodes(nodes: readonly Text[]): boolean {
		if (!editorEl || nodes.length === 0) return false;
		// Con il contesto immagini il riconoscimento degli ordinali nudi cambia
		// anche per il testo gia' presente: li' serve il giro completo, come
		// prima, per non perdere i riferimenti gia' scritti.
		if (hasImageContext()) return recognizeInline(true, true);
		let changed = false;
		for (const textNode of nodes) {
			if (scanTextNode(textNode, true, true, false)) changed = true;
		}
		if (changed) decorateSuggestionSpans();
		return changed;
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
		if (before && !/[\s\u00A0]/.test(before)) frag.appendChild(document.createTextNode(NBSP));
		for (const badge of badges) {
			frag.appendChild(badge);
			anchor = document.createTextNode(' ');
			frag.appendChild(anchor);
		}
		range.insertNode(frag);
		if (anchor) caretAfter(anchor, 1);
		sync();
	}

	/** Inserisce un nodo inline (badge o citazione breve) con spaziatura e caret dopo. */
	function insertInlineNode(node: Node, trailingSpace = true): boolean {
		if (!editorEl || disabled) return false;
		editorEl.focus();
		ensureCaretInEditor();
		const sel = window.getSelection();
		const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
		if (!range) return false;
		range.deleteContents();
		const before = range.startContainer.nodeType === Node.TEXT_NODE
			? (range.startContainer.textContent ?? '')[range.startOffset - 1]
			: undefined;
		const frag = document.createDocumentFragment();
		if (before && !/[\s\u00A0]/.test(before)) frag.appendChild(document.createTextNode(NBSP));
		frag.appendChild(node);
		let anchor: Node = node;
		if (trailingSpace) {
			// Spazio normale: il caret resta dopo il badge e fra piu' badge
			// esiste un punto di a capo (colonna stretta, 5 foto).
			anchor = document.createTextNode(' ');
			frag.appendChild(anchor);
		}
		range.insertNode(frag);
		if (anchor.nodeType === Node.TEXT_NODE) caretAfter(anchor, (anchor.textContent ?? '').length);
		else caretAfterNode(anchor);
		sync();
		return true;
	}

	/** Inserisce un blocco citazione sopra la riga del commento, con caret sotto. */
	function insertQuoteBlock(text: string): void {
		if (!editorEl || disabled) return;
		editorEl.focus();
		ensureCaretInEditor();
		const sel = window.getSelection();
		const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
		if (!range) return;
		range.deleteContents();
		const block = createQuoteBlockElement(text);
		hasQuoteBlocks = true;
		const br = document.createElement('br');
		const frag = document.createDocumentFragment();
		frag.appendChild(block);
		frag.appendChild(br);
		range.insertNode(frag);
		const after = document.createRange();
		after.setStartAfter(br);
		after.collapse(true);
		sel?.removeAllRanges();
		sel?.addRange(after);
		decorateQuoteAccessibility(block);
		scheduleQuoteMeasurements();
		sync();
	}

	/**
	 * Inserisce una citazione alla posizione del cursore: breve in linea,
	 * lunga o su piu' righe come blocco richiudibile a due righe.
	 */
	export function insertQuote(text: string): void {
		if (!editorEl || disabled) return;
		const { text: clean, block } = classifyQuote(text);
		if (!clean) return;
		if (block) insertQuoteBlock(clean);
		// Una citazione breve resta nella frase con lo stesso stile dei badge.
		else insertInlineNode(createInlineQuoteElement(clean), true);
	}

	function decorateBadgeAccessibility(el: HTMLElement): void {
		const kind = el.dataset.kind;
		if (kind !== 'attachment' && kind !== 'attachmentRef') return;
		const label = el.dataset.label ?? '';
		const id = readBadgeId(el);
		if (kind === 'attachmentRef' && id === undefined) {
			const title = m.composer_editor_insert_image({ label });
			el.setAttribute('aria-label', title);
			el.title = title;
			return;
		}
		if (el.dataset.missing === 'true') {
			const title = m.composer_editor_missing_image({ label });
			el.setAttribute('aria-label', title);
			el.title = title;
			return;
		}
		if (label) el.title = label;
		el.removeAttribute('aria-label');
	}

	function decorateQuoteAccessibility(el: HTMLElement): void {
		if (el.dataset.block !== 'true') return;
		const expanded = el.dataset.expanded === 'true';
		const overflow = el.dataset.overflow === 'true';
		if (!overflow) {
			// Un blocco che non eccede non ha nulla da espandere: non deve
			// fermare il Tab ne' annunciarsi come pulsante (D042).
			el.removeAttribute('role');
			el.removeAttribute('aria-expanded');
			el.removeAttribute('aria-label');
			el.tabIndex = -1;
			el.title = el.dataset.text ?? '';
			return;
		}
		el.setAttribute('role', 'button');
		el.setAttribute('aria-expanded', expanded ? 'true' : 'false');
		// Il blocco espandibile si raggiunge da tastiera come i pulsanti veri.
		el.tabIndex = 0;
		const title = expanded ? m.composer_editor_quote_collapse() : m.composer_editor_quote_expand();
		el.setAttribute('aria-label', title);
		el.title = title;
	}

	function decorateSuggestionSpans(): void {
		if (!editorEl) return;
		const title = m.composer_editor_suggestion_title();
		for (const span of Array.from(editorEl.querySelectorAll<HTMLElement>('[data-suggest]'))) {
			span.title = title;
		}
	}

	function refreshAllAttachmentBadges(list: readonly InlineAttachment[]): boolean {
		if (!editorEl) return false;
		let changed = false;
		const badges = editorEl.querySelectorAll<HTMLElement>(
			'[data-kind="attachment"], [data-kind="attachmentRef"]'
		);
		for (const el of Array.from(badges)) {
			const before = `${el.dataset.label ?? ''}|${el.dataset.missing ?? ''}|${el.dataset.unresolved ?? ''}|${el.className}|${el.dataset.ordinal ?? ''}`;
			if (el.dataset.kind === 'attachment') {
				refreshAttachmentBadgeElement(el, findAttachmentById(list, readBadgeId(el)));
			} else {
				refreshAttachmentRefBadgeElement(el, list);
			}
			decorateBadgeAccessibility(el);
			const after = `${el.dataset.label ?? ''}|${el.dataset.missing ?? ''}|${el.dataset.unresolved ?? ''}|${el.className}|${el.dataset.ordinal ?? ''}`;
			if (before !== after) changed = true;
		}
		for (const quote of Array.from(editorEl.querySelectorAll<HTMLElement>('.composer-quote-block'))) {
			decorateQuoteAccessibility(quote);
		}
		decorateSuggestionSpans();
		return changed;
	}

	function scheduleQuoteMeasurements(): void {
		if (!editorEl || !hasQuoteBlocks) return;
		const run = () => {
			quoteMeasureFrame = 0;
			if (!editorEl) return;
			const blocks = editorEl.querySelectorAll<HTMLElement>('.composer-quote-block');
			hasQuoteBlocks = blocks.length > 0;
			for (const el of Array.from(blocks)) {
				measureQuoteBlockOverflow(el);
				decorateQuoteAccessibility(el);
			}
		};
		if (typeof requestAnimationFrame === 'function') {
			cancelAnimationFrame(quoteMeasureFrame);
			quoteMeasureFrame = requestAnimationFrame(run);
		} else {
			run();
		}
	}

	function toggleQuoteBlock(el: HTMLElement): void {
		if (el.dataset.overflow !== 'true') {
			measureQuoteBlockOverflow(el);
			if (el.dataset.overflow !== 'true') return;
		}
		const expanded = el.dataset.expanded !== 'true';
		el.dataset.expanded = expanded ? 'true' : 'false';
		el.classList.toggle('is-expanded', expanded);
		decorateQuoteAccessibility(el);
	}

	function clearRecognizeTimer(): void {
		if (recognizeTimer !== null) {
			clearTimeout(recognizeTimer);
			recognizeTimer = null;
		}
		pendingRecognizeAnchor = null;
	}

	function scheduleRecognize(): void {
		if (!inlineFeatures || disabled) return;
		clearRecognizeTimer();
		const sel = window.getSelection();
		if (
			sel &&
			sel.rangeCount > 0 &&
			sel.isCollapsed &&
			sel.anchorNode?.nodeType === Node.TEXT_NODE &&
			editorEl?.contains(sel.anchorNode)
		) {
			pendingRecognizeAnchor = { node: sel.anchorNode as Text, offset: sel.anchorOffset };
		}
		recognizeTimer = setTimeout(() => {
			recognizeTimer = null;
			const target = pendingRecognizeAnchor;
			pendingRecognizeAnchor = null;
			if (!editorEl || isComposing) return;
			if (!editorEl.contains(document.activeElement)) return;
			if (needsFullRecognize) {
				needsFullRecognize = false;
				if (recognizeInline(true, false)) sync();
				return;
			}
			if (recognizeInlineAtCaret(true, false, target)) sync();
		}, RECOGNIZE_IDLE_MS);
	}

	function createRecognizedBadge(match: ReferenceMatch): HTMLElement {
		const list = attachmentList;
		if (match.kind === 'ordinal') {
			const ordinal = match.ordinal ?? 1;
			if (match.id !== undefined) {
				const attachment = findAttachmentById(list, match.id);
				return createAttachmentRefElement({
					mode: 'ordinal',
					label: match.label,
					id: match.id,
					attachment,
					ordinal
				});
			}
			return createAttachmentRefElement({
				mode: 'ordinal',
				label: match.label,
				slot: ordinal,
				ordinal
			});
		}
		const attachment = match.id !== undefined ? findAttachmentById(list, match.id) : undefined;
		const badge = createAttachmentRefElement({
			mode: 'name',
			label: match.label,
			id: match.id ?? '',
			attachment
		});
		if (attachment?.name) badge.dataset.boundName = attachment.name.trim();
		return badge;
	}

	interface TextPiece {
		start: number;
		end: number;
		kind: 'text' | 'suggest' | 'badge';
		node: Node;
		inner?: Text;
	}

	/**
	 * Sostituisce un nodo di testo con i match riconosciuti, rimappando il
	 * caret senza spostarlo altrove (i suggerimenti restano testo editabile).
	 */
	function applyMatchesToTextNode(node: Text, matches: ReferenceMatch[]): boolean {
		const parent = node.parentNode;
		if (!parent || matches.length === 0) return false;
		const sel = window.getSelection();
		const anchorNode = sel?.anchorNode ?? null;
		const anchorOffset = sel?.anchorOffset ?? 0;
		const caretInside = anchorNode === node;
		const text = node.data;
		const frag = document.createDocumentFragment();
		const pieces: TextPiece[] = [];
		let pos = 0;
		const appendText = (value: string, start: number) => {
			if (!value) return;
			const t = document.createTextNode(value);
			frag.appendChild(t);
			pieces.push({ start, end: start + value.length, kind: 'text', node: t });
		};
		for (const match of matches) {
			if (match.start > pos) appendText(text.slice(pos, match.start), pos);
			if (match.kind === 'suggest') {
				const span = document.createElement('span');
				span.className = 'composer-suggest';
				span.dataset.suggest = 'true';
				span.title = m.composer_editor_suggestion_title();
				const inner = document.createTextNode(match.label);
				span.appendChild(inner);
				frag.appendChild(span);
				pieces.push({ start: match.start, end: match.end, kind: 'suggest', node: span, inner });
			} else {
				const badge = createRecognizedBadge(match);
				decorateBadgeAccessibility(badge);
				frag.appendChild(badge);
				pieces.push({ start: match.start, end: match.end, kind: 'badge', node: badge });
			}
			pos = match.end;
		}
		if (pos < text.length) appendText(text.slice(pos), pos);
		if (pieces.length === 0) return false;

		let target: { node?: Node; offset?: number; before?: Node; after?: Node } | null = null;
		if (caretInside) {
			for (const piece of pieces) {
				if (piece.kind === 'suggest' && anchorOffset >= piece.start && anchorOffset <= piece.end) {
					target = {
						node: piece.inner!,
						offset: Math.min(anchorOffset - piece.start, piece.inner!.length)
					};
					break;
				}
				if (piece.kind === 'badge' && anchorOffset === piece.start) {
					if (!target) target = { before: piece.node };
					continue;
				}
				if (anchorOffset < piece.end) {
					if (piece.kind === 'text') target = { node: piece.node, offset: Math.max(0, anchorOffset - piece.start) };
					else if (piece.kind === 'suggest') {
						target = {
							node: piece.inner!,
							offset: Math.max(0, Math.min(anchorOffset - piece.start, piece.inner!.length))
						};
					} else target = { after: piece.node };
					break;
				}
				if (anchorOffset === piece.end) {
					if (piece.kind === 'badge') target = { after: piece.node };
					else if (piece.kind === 'text') target = { node: piece.node, offset: piece.end - piece.start };
					else target = { node: piece.inner!, offset: piece.inner!.length };
				}
			}
			if (!target) {
				const last = pieces[pieces.length - 1];
				if (last.kind === 'text') target = { node: last.node, offset: last.end - last.start };
				else if (last.kind === 'suggest') target = { node: last.inner!, offset: last.inner!.length };
				else target = { after: last.node };
			}
		}

		parent.replaceChild(frag, node);
		if (caretInside && target) {
			const range = document.createRange();
			if (target.before) range.setStartBefore(target.before);
			else if (target.after) range.setStartAfter(target.after);
			else {
				const targetNode = target.node!;
				range.setStart(targetNode, Math.min(target.offset ?? 0, maxOffset(targetNode)));
			}
			range.collapse(true);
			const nextSel = window.getSelection();
			nextSel?.removeAllRanges();
			nextSel?.addRange(range);
		}
		return true;
	}

	function unwrapSuggestionSpan(span: HTMLElement): void {
		const parent = span.parentNode;
		if (!parent) return;
		const sel = window.getSelection();
		const anchorNode = sel?.anchorNode ?? null;
		const focusNode = sel?.focusNode ?? null;
		const anchorOffset = sel?.anchorOffset ?? 0;
		const focusOffset = sel?.focusOffset ?? 0;
		let remap = false;
		let nextAnchor: Node = anchorNode ?? parent;
		let nextFocus: Node = focusNode ?? parent;
		let nextAnchorOffset = anchorOffset;
		let nextFocusOffset = focusOffset;
		if (anchorNode === span) {
			const child = span.firstChild;
			nextAnchor = child ?? parent;
			nextAnchorOffset = child ? Math.min(anchorOffset, maxOffset(child)) : 0;
			remap = true;
		}
		if (focusNode === span) {
			const child = span.firstChild;
			nextFocus = child ?? parent;
			nextFocusOffset = child ? Math.min(focusOffset, maxOffset(child)) : 0;
			remap = true;
		}
		while (span.firstChild) parent.insertBefore(span.firstChild, span);
		parent.removeChild(span);
		if (remap && sel) {
			try {
				if (typeof sel.setBaseAndExtent === 'function') {
					sel.setBaseAndExtent(nextAnchor, nextAnchorOffset, nextFocus, nextFocusOffset);
				}
			} catch {
				// La selezione resta dove il browser l'ha lasciata.
			}
		}
	}

	function boundaryAfterTextNode(node: Text): boolean {
		const next = node.nextSibling;
		if (!next) return false;
		if (next.nodeType === Node.TEXT_NODE) return false;
		return next.nodeType === Node.ELEMENT_NODE;
	}

	/** Il testo parla gia' di immagini o contiene un badge allegato. */
	function hasImageContext(): boolean {
		if (!editorEl) return false;
		if (editorEl.querySelector('[data-kind="attachment"], [data-kind="attachmentRef"]')) return true;
		return /\b(immagine|foto|schermata|allegato)\b/iu.test(editorEl.textContent ?? '');
	}

	function suggestionStillValid(span: HTMLElement): boolean {
		const trimmed = (span.textContent ?? '').trim();
		const matches = findReferenceMatches(trimmed, attachmentList, { allowEnd: true });
		return matches.some(
			(match) => match.kind === 'suggest' && match.start === 0 && match.end === trimmed.length
		);
	}

	/** Presenza di caratteri senza concatenare l'intero testo della bozza. */
	function hasAnyText(node: Node): boolean {
		if (node.nodeType === Node.TEXT_NODE) return (node as Text).length > 0;
		for (let child = node.firstChild; child; child = child.nextSibling) {
			if (hasAnyText(child)) return true;
		}
		return false;
	}

	function collectEditableTextNodes(root: Node): Text[] {
		const nodes: Text[] = [];
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let current = walker.nextNode();
		while (current) {
			const textNode = current as Text;
			const parentEl = textNode.parentElement;
			if (parentEl && !parentEl.closest('[data-kind], [data-suggest], [contenteditable="false"]')) {
				nodes.push(textNode);
			}
			current = walker.nextNode();
		}
		return nodes;
	}

	/**
	 * Riconosce i riferimenti in un nodo di testo. Con `focus` limita la
	 * scansione all'intorno del cursore: su un prompt lungo il costo per
	 * tasto non cresce con la lunghezza dell'intero messaggio.
	 */
	function scanTextNode(
		textNode: Text,
		force: boolean,
		allowBareOrdinalEnd: boolean,
		imageContext: boolean,
		focus?: number
	): boolean {
		if (!textNode.isConnected) return false;
		const data = textNode.data;
		if (!data) return false;
		const atBoundary = boundaryAfterTextNode(textNode);
		const allowEnd = force || atBoundary;
		const allowBare = allowBareOrdinalEnd || atBoundary || imageContext;
		let start = 0;
		let end = data.length;
		let windowed = false;
		if (focus !== undefined) {
			// Un nome di allegato puo' essere piu' lungo della finestra fissa:
			// allarga l'occhiata indietro quanto il nome piu' lungo disponibile.
			let maxName = 0;
			for (const attachment of attachmentList) {
				const length = attachment.name?.trim().length ?? 0;
				if (length > maxName) maxName = length;
			}
			const lookback = Math.max(INCREMENTAL_SCAN_LOOKBACK, maxName + 64);
			if (data.length > lookback) {
				windowed = true;
				start = Math.max(0, focus - lookback);
				if (start > 0) {
					// Arretra fino a un confine di parola per non tagliare un
					// riferimento a meta'; se la parola e' lunghissima si torna al
					// nodo intero invece di accettare un confine falso.
					const floor = Math.max(0, start - INCREMENTAL_SCAN_MAX_EXTRA);
					while (start > floor && WORD_CHAR.test(data[start - 1] ?? '')) start--;
					if (start > 0 && WORD_CHAR.test(data[start - 1] ?? '')) start = 0;
				}
				end = Math.min(data.length, focus + INCREMENTAL_SCAN_LOOKAHEAD);
				// Include il delimitatore dopo il cursore, cosi' un match a fine
				// finestra non viene scambiato per la fine del testo.
				if (end < data.length) end = Math.min(data.length, end + 1);
				if (start === 0 && end >= data.length) windowed = false;
			}
		}
		const piece = windowed ? data.slice(start, end) : data;
		const matches = findReferenceMatches(piece, attachmentList, {
			allowEnd,
			allowBareOrdinalEnd: allowBare
		});
		if (matches.length === 0) return false;
		const absolute: ReferenceMatch[] = [];
		for (const match of matches) {
			if (windowed) {
				if (match.start === 0 && start > 0 && WORD_CHAR.test(data[start - 1] ?? '')) continue;
				if (end < data.length && match.end === piece.length && WORD_CHAR.test(data[end] ?? '')) continue;
			}
			absolute.push(
				start === 0 ? match : { ...match, start: match.start + start, end: match.end + start }
			);
		}
		if (absolute.length === 0) return false;
		return applyMatchesToTextNode(textNode, absolute);
	}

	/**
	 * Riconoscimento in tempo reale: badge per ordinali/name certi, posti
	 * tratteggiati per ordinali senza foto, sottolineatura per i dubbi.
	 * Restituisce true se il DOM e' cambiato.
	 */
	function recognizeInline(force = false, allowBareOrdinalEnd = force): boolean {
		if (!editorEl || disabled || !inlineFeatures || isComposing) return false;
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
		if (!sel.anchorNode || !editorEl.contains(sel.anchorNode)) return false;

		// 1. I suggerimenti ancora validi restano; gli altri tornano testo.
		const existing = Array.from(editorEl.querySelectorAll<HTMLElement>('[data-suggest]'));
		for (const span of existing) {
			if (!suggestionStillValid(span)) unwrapSuggestionSpan(span);
		}

		// 2. Elenca i nodi di testo fuori da badge e suggerimenti, poi li
		//    trasforma dal fondo: gli indici dei nodi precedenti restano validi.
		const nodes = collectEditableTextNodes(editorEl);
		let changed = false;
		const imageContext = force ? hasImageContext() : false;
		for (let i = nodes.length - 1; i >= 0; i--) {
			if (scanTextNode(nodes[i], force, allowBareOrdinalEnd, imageContext)) changed = true;
		}
		if (changed) decorateSuggestionSpans();
		return changed;
	}

	function adjacentTextSibling(node: Node, after: boolean): Text | null {
		let current = after ? node.nextSibling : node.previousSibling;
		while (current) {
			if (current.nodeType === Node.TEXT_NODE) {
				const text = current as Text;
				if (text.data) return text;
				current = after ? current.nextSibling : current.previousSibling;
				continue;
			}
			// Un elemento (badge, citazione, blocco) confina il testo: non
			// attraversarlo, altrimenti si tornerebbe a scandire il documento.
			return null;
		}
		return null;
	}

	/**
	 * Percorso per tasto: valida solo il suggerimento sotto il cursore e
	 * riconosce i riferimenti nel nodo di testo intorno al cursore e nei due
	 * nodi adiacenti. Se la selezione non indica un nodo di testo si ripiega
	 * sulla scansione completa, come per incolla, blur e Invio.
	 */
	function recognizeInlineAtCaret(
		force = false,
		allowBareOrdinalEnd = false,
		target?: { node: Text; offset: number } | null
	): boolean {
		if (!editorEl || disabled || !inlineFeatures || isComposing) return false;
		let focusNode: Text;
		let focusOffset: number;
		let suggest: HTMLElement | null = null;
		if (target && target.node.isConnected && editorEl.contains(target.node)) {
			focusNode = target.node;
			focusOffset = target.offset;
			suggest = focusNode.parentElement?.closest<HTMLElement>('[data-suggest]') ?? null;
		} else {
			const sel = window.getSelection();
			if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
			const anchor = sel.anchorNode;
			if (!anchor || !editorEl.contains(anchor)) return false;
			const anchorEl = anchor instanceof Element ? anchor : anchor.parentElement;
			suggest = anchorEl?.closest<HTMLElement>('[data-suggest]') ?? null;
			if (anchor.nodeType !== Node.TEXT_NODE) {
				if (suggest && editorEl.contains(suggest) && !suggestionStillValid(suggest)) {
					unwrapSuggestionSpan(suggest);
				}
				return recognizeInline(force, allowBareOrdinalEnd);
			}
			focusNode = anchor as Text;
			focusOffset = sel.anchorOffset;
		}
		if (suggest && editorEl.contains(suggest) && !suggestionStillValid(suggest)) {
			unwrapSuggestionSpan(suggest);
		}
		if (!focusNode.isConnected) return false;
		const focusParent = focusNode.parentElement;
		if (focusParent?.closest('[data-kind], [data-suggest], [contenteditable="false"]')) return false;

		// Un suggerimento adiacente puo' essere stato toccato da una
		// cancellazione che ha lasciato il cursore fuori dal suo span.
		for (const sibling of [focusNode.previousElementSibling, focusNode.nextElementSibling]) {
			if (sibling?.matches('[data-suggest]') && !suggestionStillValid(sibling as HTMLElement)) {
				unwrapSuggestionSpan(sibling as HTMLElement);
			}
		}

		let changed = false;
		const imageContext = force ? hasImageContext() : false;
		if (scanTextNode(focusNode, force, allowBareOrdinalEnd, imageContext, focusOffset)) changed = true;
		const previous = adjacentTextSibling(focusNode, false);
		if (
			previous &&
			!previous.parentElement?.closest('[data-kind], [data-suggest], [contenteditable="false"]')
		) {
			if (scanTextNode(previous, force, allowBareOrdinalEnd, imageContext, previous.data.length)) {
				changed = true;
			}
		}
		const next = adjacentTextSibling(focusNode, true);
		if (
			next &&
			!next.parentElement?.closest('[data-kind], [data-suggest], [contenteditable="false"]')
		) {
			if (scanTextNode(next, force, allowBareOrdinalEnd, imageContext, 0)) changed = true;
		}
		if (changed) decorateSuggestionSpans();
		return changed;
	}

	/**
	 * Inserisce (o riempie un posto ordinale con) l'allegato indicato.
	 * Restituisce l'esito per il chiamante: `filled-slot` segnala che il
	 * badge tratteggiato e' stato riempito e non va inserito un nuovo badge.
	 */
	export function insertAttachment(
		id: string | number,
		target?: number | { ordinal?: number; forceInline?: boolean }
	):
		| { kind: 'filled-slot'; ordinal: number }
		| { kind: 'inserted'; ref: boolean }
		| { kind: 'duplicate' } {
		if (!editorEl || disabled) return { kind: 'duplicate' };
		const options: { ordinal?: number; forceInline?: boolean } =
			typeof target === 'number' ? { ordinal: target } : (target ?? {});
		const list = attachmentList;
		const attachment = findAttachmentById(list, id);
		const forceInline = options.forceInline === true;

		// Un secondo richiamo della stessa foto diventa un riferimento: la foto
		// resta un solo allegato e si puo' citare piu' volte.
		const existingDirect = findDirectAttachmentBadge(id);
		if (existingDirect) {
			const label = attachment?.name?.trim() || existingDirect.dataset.label || String(id);
			const ref = createAttachmentRefElement({
				mode: 'name',
				label,
				id,
				attachment
			});
			if (attachment?.name) ref.dataset.boundName = attachment.name.trim();
			decorateBadgeAccessibility(ref);
			insertInlineNode(ref, true);
			return { kind: 'inserted', ref: true };
		}

		if (!forceInline) {
			// Un posto scelto con un clic vince sul primo posto disponibile.
			let slotEl: HTMLElement | null = null;
			if (options.ordinal !== undefined) {
				slotEl = findUnresolvedSlot(options.ordinal);
			} else if (armedSlot !== null) {
				slotEl = findUnresolvedSlot(armedSlot);
				armedSlot = null;
			}
			if (!slotEl && options.ordinal === undefined) slotEl = firstUnresolvedSlot();
			if (slotEl) {
				const ordinal = unresolvedSlotOrdinal(slotEl);
				bindSlotToAttachment(slotEl, id, attachment, list);
				armedSlot = null;
				sync();
				return { kind: 'filled-slot', ordinal };
			}
		}

		const badge = createAttachmentBadgeElement(id, attachment, attachment?.name);
		decorateBadgeAccessibility(badge);
		insertInlineNode(badge, true);
		return { kind: 'inserted', ref: false };
	}

	function unresolvedSlotOrdinal(el: HTMLElement): number {
		const slot = el.dataset.slot ? Number(el.dataset.slot) : undefined;
		if (slot !== undefined && Number.isFinite(slot) && slot > 0) return slot;
		const ordinal = Number(el.dataset.ordinal);
		if (Number.isFinite(ordinal) && ordinal > 0) return ordinal;
		return ordinalFromLabel(el.dataset.label ?? '') ?? 1;
	}

	function unresolvedSlots(): HTMLElement[] {
		if (!editorEl) return [];
		const slots = Array.from(
			editorEl.querySelectorAll<HTMLElement>('[data-kind="attachmentRef"]')
		).filter((el) => readBadgeId(el) === undefined || el.dataset.unresolved === 'true');
		return slots.sort((left, right) => unresolvedSlotOrdinal(left) - unresolvedSlotOrdinal(right));
	}

	function firstUnresolvedSlot(): HTMLElement | null {
		return unresolvedSlots()[0] ?? null;
	}

	function findUnresolvedSlot(ordinal: number): HTMLElement | null {
		return unresolvedSlots().find((el) => unresolvedSlotOrdinal(el) === ordinal) ?? null;
	}

	function findDirectAttachmentBadge(id: string | number): HTMLElement | null {
		if (!editorEl) return null;
		for (const el of Array.from(editorEl.querySelectorAll<HTMLElement>('[data-kind="attachment"]'))) {
			if (readBadgeId(el) === id || String(readBadgeId(el)) === String(id)) return el;
		}
		return null;
	}

	function bindSlotToAttachment(
		slotEl: HTMLElement,
		id: string | number,
		attachment: InlineAttachment | undefined,
		list: readonly InlineAttachment[]
	): void {
		const explicit = unresolvedSlotOrdinal(slotEl);
		writeBadgeId(slotEl, id);
		if (!slotEl.dataset.slot) slotEl.dataset.slot = String(explicit);
		slotEl.removeAttribute('data-unresolved');
		slotEl.classList.remove('is-unresolved');
		if (attachment) slotEl.removeAttribute('data-pending');
		else slotEl.dataset.pending = 'true';
		refreshAttachmentRefBadgeElement(slotEl, list);
		decorateBadgeAccessibility(slotEl);
	}

	/** Inserisce un riferimento generico: label visibile, testo wire canonico. */
	export function insertReference(label: string, text: string): void {
		if (!editorEl || disabled) return;
		const badge = createReferenceBadgeElement(label, text);
		insertInlineNode(badge, true);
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
		if (html && document.execCommand('insertHTML', false, html)) {
			hasQuoteBlocks = editorEl.querySelector('.composer-quote-block') !== null;
			refreshAllAttachmentBadges(attachmentList);
			scheduleQuoteMeasurements();
			return;
		}
		const range = window.getSelection()?.getRangeAt(0);
		if (!range) return;
		range.deleteContents();
		const last = scratch.lastChild;
		const frag = document.createDocumentFragment();
		frag.append(...Array.from(scratch.childNodes));
		range.insertNode(frag);
		if (last) {
			if (last.nodeType === Node.TEXT_NODE) caretAfter(last, (last.textContent ?? '').length);
			else caretAfterNode(last);
		}
		hasQuoteBlocks = editorEl.querySelector('.composer-quote-block') !== null;
		refreshAllAttachmentBadges(attachmentList);
		scheduleQuoteMeasurements();
	}

	function handlePaste(e: ClipboardEvent) {
		e.preventDefault();
		const clipboard = e.clipboardData;
		if (!clipboard) return;

		const text = clipboard.getData('text/plain') ?? '';
		const html = clipboard.getData('text/html') ?? '';
		const content = choosePasteContent(text, html, clipboard.files?.length ?? 0);
		if (content === 'files') {
			// Riconosce gli ordinali gia' scritti prima di riempirli con le foto.
			if (inlineFeatures && !isComposing && recognizeInline(true)) sync();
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
		if (inlineFeatures) recognizeInline(true);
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
		// Le frecce spostano il caret senza cambiare il documento: niente
		// notifica alla bozza, altrimenti ogni pressione la riscrive.
		sync(false);
	}

	function handleInput(e: Event) {
		const composing = isComposing || Boolean((e as InputEvent).isComposing);
		if (!composing && inlineFeatures) {
			if (needsFullRecognize) {
				needsFullRecognize = false;
				recognizeInline(false);
			} else {
				recognizeInlineAtCaret();
			}
		}
		sync();
		if (!composing) scheduleRecognize();
	}

	function handleClick(e: MouseEvent) {
		if (!editorEl || disabled) return;
		const target = e.target;
		if (!(target instanceof Element)) return;
		const badge = target.closest<HTMLElement>('[data-kind]');
		if (!badge || !editorEl.contains(badge)) return;
		const sel = window.getSelection();
		// Una selezione in corso non deve attivare badge o citazioni.
		if (sel && !sel.isCollapsed) return;
		const kind = badge.dataset.kind;
		if (kind === 'quote') {
			if (badge.dataset.block === 'true') {
				e.preventDefault();
				toggleQuoteBlock(badge);
			}
			return;
		}
		if (kind !== 'attachment' && kind !== 'attachmentRef') return;
		const id = readBadgeId(badge);
		const ordinal = Number(
			badge.dataset.ordinal ||
				badge.dataset.slot ||
				ordinalFromLabel(badge.dataset.label ?? '') ||
				1
		);
		if (kind === 'attachmentRef' && id === undefined) {
			armedSlot = ordinal;
			if (onMissingImage) {
				e.preventDefault();
				onMissingImage(ordinal);
			}
			return;
		}
		if (id === undefined) return;
		const attachment = findAttachmentById(attachmentList, id);
		if (attachment) {
			if (onAttachmentClick) {
				e.preventDefault();
				onAttachmentClick(id, badge);
			}
			return;
		}
		if (onMissingImage) {
			e.preventDefault();
			onMissingImage(Number.isFinite(ordinal) && ordinal > 0 ? ordinal : 1);
		}
	}

	function inlineBadgeElement(node: Node | null | undefined): HTMLElement | null {
		if (!(node instanceof HTMLElement)) return null;
		const kind = node.dataset.kind;
		if (kind === 'attachment' || kind === 'attachmentRef' || kind === 'reference' || kind === 'quote') {
			return node;
		}
		return null;
	}

	function previousMeaningfulSibling(node: Node): Node | null {
		let prev = node.previousSibling;
		while (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent) prev = prev.previousSibling;
		return prev;
	}

	function nextMeaningfulSibling(node: Node): Node | null {
		let next = node.nextSibling;
		while (next && next.nodeType === Node.TEXT_NODE && !next.textContent) next = next.nextSibling;
		return next;
	}

	/** Cancella un badge adiacente al caret senza toccare gli allegati. */
	function handleBadgeDeletion(key: 'Backspace' | 'Delete'): boolean {
		if (!editorEl) return false;
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
		if (!sel.anchorNode || !editorEl.contains(sel.anchorNode)) return false;
		const range = sel.getRangeAt(0);
		const container = range.startContainer;
		const offset = range.startOffset;
		let target: HTMLElement | null = null;
		if (container.nodeType === Node.TEXT_NODE) {
			const text = container.textContent ?? '';
			if (key === 'Backspace' && offset === 0) {
				target = inlineBadgeElement(previousMeaningfulSibling(container));
			} else if (key === 'Delete' && offset >= text.length) {
				target = inlineBadgeElement(nextMeaningfulSibling(container));
			}
		} else if (container.nodeType === Node.ELEMENT_NODE) {
			const child = key === 'Backspace' ? container.childNodes[offset - 1] : container.childNodes[offset];
			target = inlineBadgeElement(child);
		}
		if (!target || !editorEl.contains(target)) return false;
		const parent = target.parentNode;
		if (!parent) return false;
		const anchor = document.createRange();
		if (key === 'Backspace') {
			anchor.setStartBefore(target);
		} else {
			anchor.setStartBefore(target);
		}
		anchor.collapse(true);
		target.remove();
		sel.removeAllRanges();
		sel.addRange(anchor);
		sync();
		return true;
	}

	function rangeFromPoint(x: number, y: number): Range | null {
		if (!editorEl) return null;
		const doc = document as Document & {
			caretRangeFromPoint?: (x: number, y: number) => Range | null;
			caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
		};
		let range: Range | null = null;
		if (typeof doc.caretRangeFromPoint === 'function') {
			range = doc.caretRangeFromPoint(x, y);
		} else if (typeof doc.caretPositionFromPoint === 'function') {
			const pos = doc.caretPositionFromPoint(x, y);
			if (pos) {
				range = document.createRange();
				range.setStart(pos.offsetNode, pos.offset);
				range.collapse(true);
			}
		}
		if (!range) return null;
		if (!editorEl.contains(range.startContainer)) {
			const rect = editorEl.getBoundingClientRect();
			if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
				const end = document.createRange();
				end.selectNodeContents(editorEl);
				end.collapse(false);
				return end;
			}
			return null;
		}
		const startEl =
			range.startContainer instanceof Element
				? range.startContainer
				: range.startContainer.parentElement;
		const host = startEl?.closest<HTMLElement>('[data-kind]');
		if (host && editorEl.contains(host)) {
			const rect = host.getBoundingClientRect();
			const out = document.createRange();
			if (x < rect.left + rect.width / 2) out.setStartBefore(host);
			else out.setStartAfter(host);
			out.collapse(true);
			return out;
		}
		return range;
	}

	function handleDragStart(e: DragEvent) {
		if (!editorEl || disabled) return;
		const target = e.target;
		if (!(target instanceof Element)) return;
		const badge = target.closest<HTMLElement>(
			'[data-kind="attachment"], [data-kind="attachmentRef"], [data-kind="reference"], [data-kind="quote"]'
		);
		if (!badge || !editorEl.contains(badge)) return;
		if (badge.dataset.kind === 'quote' && badge.dataset.block === 'true') return;
		const sel = window.getSelection();
		if (sel && !sel.isCollapsed) {
			const anchorInside = !!sel.anchorNode && badge.contains(sel.anchorNode);
			const focusInside = !!sel.focusNode && badge.contains(sel.focusNode);
			if (!anchorInside || !focusInside) return;
		}
		draggingBadge = badge;
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', badge.dataset.label ?? badge.textContent ?? '');
			e.dataTransfer.setData('application/x-studio-badge', badge.dataset.kind ?? 'badge');
		}
	}

	function handleDragEnd() {
		draggingBadge = null;
		dropActive = false;
	}

	function handleDragOver(e: DragEvent) {
		if (!editorEl || disabled) return;
		const dt = e.dataTransfer;
		if (!draggingBadge) {
			if (!dt) return;
			const types = Array.from(dt.types ?? []);
			if (!types.includes('text/x-studio-quote')) return;
		}
		e.preventDefault();
		if (dt) dt.dropEffect = draggingBadge ? 'move' : 'copy';
		if (!dropActive) dropActive = true;
	}

	function handleDragLeave(e: DragEvent) {
		if (!editorEl) return;
		const related = e.relatedTarget;
		if (related instanceof Node && editorEl.contains(related)) return;
		dropActive = false;
	}

	function handleDrop(e: DragEvent) {
		if (!editorEl || disabled) return;
		const dt = e.dataTransfer;
		if (!dt) return;
		const badge = draggingBadge;
		const types = Array.from(dt.types ?? []);
		if (!badge && !types.includes('text/x-studio-quote')) return;
		e.preventDefault();
		dropActive = false;
		draggingBadge = null;

		const pointRange = rangeFromPoint(e.clientX, e.clientY);
		if (badge) {
			if (!pointRange || badge.contains(pointRange.startContainer)) return;
			badge.remove();
			const range = rangeFromPoint(e.clientX, e.clientY) ?? pointRange;
			const targetRange = editorEl.contains(range.startContainer) ? range : pointRange;
			if (!editorEl.contains(targetRange.startContainer)) {
				editorEl.appendChild(badge);
			} else {
				targetRange.collapse(true);
				targetRange.deleteContents();
				targetRange.insertNode(badge);
				// Un nodo di testo dopo il badge da' al caret un posto dove scrivere.
				if (!badge.nextSibling) badge.after(document.createTextNode(' '));
				const sel = window.getSelection();
				const after = document.createRange();
				after.setStartAfter(badge);
				after.collapse(true);
				sel?.removeAllRanges();
				sel?.addRange(after);
			}
			refreshAllAttachmentBadges(attachmentList);
			sync();
			return;
		}

		const text = dt.getData('text/x-studio-quote') || dt.getData('text/plain');
		if (!text.trim()) return;
		if (!pointRange || !editorEl.contains(pointRange.startContainer)) {
			insertQuote(text);
			return;
		}
		pointRange.collapse(true);
		const sel = window.getSelection();
		sel?.removeAllRanges();
		sel?.addRange(pointRange);
		insertQuote(text);
	}

	/**
	 * Tasti che spostano il caret senza toccare il testo...
	 */
	function handleKeyDown(e: KeyboardEvent) {
		// Composizione IME (CJK, tasti morti): i tasti appartengono all'IME,
		// anche quelli che la palette o il genitore intercetterebbero (Invio
		// sceglieva un suggerimento mentre si confermava un ideogramma).
		if (isImeComposing(e, isComposing)) return;

		// Blocco citazione espandibile con il fuoco proprio: Enter e Spazio
		// aprono o chiudono senza avviare l'invio del messaggio (D042).
		const quoteBlock =
			e.target instanceof Element
				? e.target.closest<HTMLElement>('[data-kind="quote"][data-block="true"]')
				: null;
		if (quoteBlock && (e.key === 'Enter' || e.key === ' ')) {
			e.preventDefault();
			e.stopPropagation();
			if (quoteBlock.dataset.overflow === 'true') toggleQuoteBlock(quoteBlock);
			return;
		}

		// Se la palette o il parent ha gestito il tasto (es. frecce, invio scelta, Esc)
		if (onKeydownFilter && onKeydownFilter(e)) {
			// Il gestore del primo piano ha gia' consumato il tasto (es. Esc
			// della palette): non deve arrivare anche ai listener di finestra
			// come il pannello di programmazione (D065).
			e.stopPropagation();
			return;
		}

		if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
			if (handleBadgeDeletion(e.key)) {
				e.preventDefault();
				return;
			}
		}

		if (e.key === 'Enter') {
			if (submitWithModifier) {
				// Invio semplice resta il ritorno a capo nativo del contenteditable.
				if (!(e.ctrlKey || e.metaKey)) return;
				e.preventDefault();
				// Tenere premuto Invio non vale come seconda pressione (CMP-026).
				if (e.repeat) return;
				if (inlineFeatures && recognizeInline(true)) sync();
				onSend?.(e.altKey);
				return;
			}
			if (e.shiftKey || e.ctrlKey) {
				// Shift/Ctrl+Invio inseriscono un ritorno a capo.
				return;
			}
			e.preventDefault();
			if (e.repeat) return;
			if (inlineFeatures && recognizeInline(true)) sync();
			const isAlt = e.altKey;
			onSend?.(isAlt);
			return;
		}

		// Il testo e il trigger si rileggono da `input` (e dai metodi che
		// modificano l'editor); qui non serve un secondo giro a ogni tasto.
	}

	function focusEditorFromPadding(event: MouseEvent) {
		// I click nel padding del wrapper non raggiungono il campo: portano qui
		// il fuoco senza far perdere il cursore al contenteditable (D102).
		if (event.target !== event.currentTarget || disabled) return;
		event.preventDefault();
		editorEl?.focus();
	}

	function sameTriggerFields(a: ComposerTrigger | null, b: ComposerTrigger | null): boolean {
		return (
			a?.kind === b?.kind &&
			a?.query === b?.query &&
			a?.node === b?.node &&
			a?.start === b?.start
		);
	}

	function sameTrigger(a: ComposerTrigger | null, b: ComposerTrigger | null): boolean {
		return (
			sameTriggerFields(a, b) &&
			a?.caretRect.left === b?.caretRect.left &&
			a?.caretRect.top === b?.caretRect.top
		);
	}

	function cancelCaretMeasure() {
		if (caretMeasureFrame) cancelAnimationFrame(caretMeasureFrame);
		caretMeasureFrame = 0;
		caretMeasureTrigger = null;
	}

	function measureCaretRect() {
		caretMeasureFrame = 0;
		const trigger = caretMeasureTrigger;
		caretMeasureTrigger = null;
		if (!trigger || !editorEl || !editorEl.contains(trigger.node)) return;
		// Un trigger diverso o gia' chiuso non va misurato: l'ultimo sync ha
		// gia' accodato il proprio frame.
		if (!sameTriggerFields(trigger, lastTrigger)) return;
		const range = document.createRange();
		range.setStart(trigger.node, trigger.start);
		range.setEnd(trigger.node, Math.min(trigger.node.length, trigger.start + 1));
		const rect = range.getBoundingClientRect();
		publishTrigger({ ...trigger, caretRect: { left: rect.left, top: rect.top } });
	}

	function scheduleCaretMeasure(trigger: ComposerTrigger) {
		caretMeasureTrigger = trigger;
		if (caretMeasureFrame) return;
		caretMeasureFrame = requestAnimationFrame(measureCaretRect);
	}

	function publishTrigger(trigger: ComposerTrigger | null) {
		// Il keyup delle frecce non cambia il trigger: ripubblicarlo ricrea la
		// palette nel parent e riporta la selezione alla prima voce.
		if (sameTrigger(trigger, lastTrigger)) return;
		if (!trigger) cancelCaretMeasure();
		lastTrigger = trigger;
		onTriggerChange?.(trigger);
	}

	function sync(notify = true) {
		if (!editorEl) return;
		// Solo presenza di testo, senza concatenare l'intera bozza a ogni tasto:
		// `textContent` su un prompt lungo copiava tutto il testo piu' volte.
		if (hasAnyText(editorEl)) {
			isBlank = false;
		} else {
			const hasBadge = editorEl.querySelector('[data-kind]') !== null;
			if (!hasBadge && editorEl.innerHTML) editorEl.innerHTML = '';
			isBlank = !hasBadge;
		}
		if (notify) onInput?.();

		const trigger = readTrigger();
		if (!trigger) {
			cancelCaretMeasure();
			publishTrigger(null);
			return;
		}
		// Stessi campi: si conserva il rect gia' pubblicato finche' il frame
		// non ne misura uno nuovo, cosi' la palette non salta a zero.
		const announced =
			sameTriggerFields(trigger, lastTrigger) && lastTrigger
				? { ...trigger, caretRect: lastTrigger.caretRect }
				: trigger;
		publishTrigger(announced);
		scheduleCaretMeasure(trigger);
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

		const textNode = node as Text;
		const offset = sel.anchorOffset;
		const sliceStart = Math.max(0, offset - TRIGGER_LOOKBEHIND);
		// Solo la finestra prima del caret: un prompt lungo in un unico nodo
		// non viene piu' copiato per intero a ogni tasto.
		const before = textNode.substringData(sliceStart, offset - sliceStart);
		const previous = sliceStart > 0 ? textNode.substringData(sliceStart - 1, 1) : '';

		let kind: ComposerTriggerKind | null = null;
		let query = '';
		for (const candidate of triggers as ComposerTriggerKind[]) {
			const match = before.match(TRIGGER_PATTERNS[candidate]);
			if (!match) continue;
			// `^` nella fetta vale solo se anche nel testo vero inizio o spazio.
			if (
				match.index === 0 &&
				sliceStart > 0 &&
				!/[\s\u00A0]/.test(previous)
			) {
				continue;
			}
			kind = candidate;
			query = match[1];
			break;
		}
		if (!kind) return null;

		const start = offset - query.length - 1;
		if (dismissedTrigger && dismissedTrigger.node === node && dismissedTrigger.start === start) {
			return null;
		}

		// Il rect del caret si misura nel frame successivo, una volta sola e
		// dopo la mutazione del DOM; qui non si forza alcun layout.
		return {
			kind,
			query,
			node: textNode,
			start,
			caretRect: { left: 0, top: 0 }
		};
	}

	// Quando gli allegati cambiano (riordino, rinomina, sostituzione, censura,
	// rimozione e annullamento) tutti i badge e i riferimenti si aggiornano
	// nello stesso punto, senza ricreare il testo. Si leggono anche i
	// campi mostrati dai badge, cosi' l'effetto reagisce pure alle mutazioni delle
	// proprieta' e non solo alla nuova identita' dell'array.
	$effect(() => {
		const list = attachments ?? [];
		for (const item of list) void [item.name, item.url];
		untrack(() => {
			let changed = refreshAllAttachmentBadges(list);
			if (inlineFeatures && editorEl) {
				if (recognizeInline(false)) changed = true;
				// Se il riconoscimento non aveva il cursore nell'editor, il
				// prossimo input o pausa rilegge tutto il testo una volta.
				needsFullRecognize = true;
			}
			if (changed) sync();
		});
	});

	// Un blocco citazione cambia numero di righe quando cambia la larghezza.
	$effect(() => {
		const el = editorEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => {
			if (hasQuoteBlocks) scheduleQuoteMeasurements();
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
			if (quoteMeasureFrame) cancelAnimationFrame(quoteMeasureFrame);
			quoteMeasureFrame = 0;
		};
	});

	$effect(() => () => {
		clearRecognizeTimer();
		cancelCaretMeasure();
	});

	function readEditorPresence(el: HTMLElement) {
		let content = false;
		for (const child of el.childNodes) {
			if (child.nodeType === Node.COMMENT_NODE || child.nodeType === Node.PROCESSING_INSTRUCTION_NODE) continue;
			if (child.nodeType === Node.TEXT_NODE && (child.textContent?.length ?? 0) === 0) continue;
			content = true;
			break;
		}
		if (hasEditorContent !== content) hasEditorContent = content;
		const badge = el.querySelector('.chat-badge') !== null;
		if (hasEditorBadge !== badge) hasEditorBadge = badge;
	}

	$effect(() => {
		const el = editorEl;
		if (!el) return;
		untrack(() => readEditorPresence(el));
		if (typeof MutationObserver === 'undefined') return;
		const observer = new MutationObserver(() => readEditorPresence(el));
		observer.observe(el, { childList: true, characterData: true, subtree: true });
		return () => observer.disconnect();
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="composer-editor-wrapper"
	class:drag-over={dropActive}
	class:has-content={hasEditorContent}
	onmousedown={focusEditorFromPadding}
>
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
		class:has-badge={hasEditorBadge}
		oninput={handleInput}
		onkeyup={handleKeyUp}
		onclick={handleClick}
		oncut={() => setTimeout(sync, 0)}
		onblur={() => {
			if (inlineFeatures && !isComposing && recognizeInline(true)) sync();
			publishTrigger(null);
		}}
		onfocus={() => sync(false)}
		onpaste={handlePaste}
		onkeydown={handleKeyDown}
		ondragstart={handleDragStart}
		ondragend={handleDragEnd}
		ondragover={handleDragOver}
		ondragleave={handleDragLeave}
		ondrop={handleDrop}
		oncompositionstart={() => {
			clearRecognizeTimer();
			isComposing = true;
		}}
		oncompositionend={() => {
			isComposing = false;
			sync();
			scheduleRecognize();
		}}
	></div>
</div>

<style>
	.composer-editor-wrapper {
		/* Posizioni del placeholder derivate dallo stesso padding del wrapper,
		   cosi' non restano due numeri da tenere allineati a mano (D024). */
		--editor-pad-top: 10px;
		--editor-pad-inline: var(--composer-gutter, 14px);
		--editor-pad-bottom: 4px;
		position: relative;
		width: 100%;
		min-width: 0;
		padding: var(--editor-pad-top) var(--editor-pad-inline) var(--editor-pad-bottom);
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.composer-editor-wrapper.drag-over {
		background: color-mix(in oklch, var(--brand) 6%, transparent);
	}

	.editor-placeholder {
		position: absolute;
		left: var(--editor-pad-inline);
		right: var(--editor-pad-inline);
		top: var(--editor-pad-top);
		color: var(--ink-faint);
		font-family: var(--font-ui);
		font-size: var(--text-chat);
		line-height: 24px;
		pointer-events: none;
		/* Fino a due righe: a colonna stretta l'hint sui comandi resta
		   leggibile invece di essere tagliato alla prima riga (D024). */
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		white-space: normal;
		overflow: hidden;
		overflow-wrap: anywhere;
		user-select: none;
	}

	.composer-editor-wrapper.has-content .editor-placeholder {
		display: none !important;
	}

	/* Altezza regolabile dal consumatore: la chat resta 24-240 px, il Task Editor
	   imposta --editor-min-height e --editor-max-height sul contenitore. */
	.composer-editable {
		min-height: var(--editor-min-height, 24px);
		max-height: var(--editor-max-height, 240px);
		overflow-y: auto;
		overflow-x: hidden;
		scrollbar-gutter: stable;
		/* WebKit tratta un contenteditable come sempre :focus-visible: senza
		   questo l'anello del focus comparirebbe dentro il composer a ogni
		   click. Lo stato di focus e' gia' sul guscio del composer. */
		outline: none;
		font-family: var(--font-ui);
		font-size: var(--text-chat);
		line-height: 24px;
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		word-break: break-word;
		transition: line-height var(--dur-gesture, 150ms) var(--ease-out);
	}

	/* Un badge grande (testo della stessa taglia del testo e padding interno)
	   non ci sta nella riga da 24 px: con almeno un badge l'editor alza
	   l'interlinea e la transizione accompagna il cambio di altezza quando
	   il primo badge compare o l'ultimo sparisce (D006). */
	.composer-editable.has-badge {
		line-height: 32px;
	}

	/* Base pillola, forma, bordo, raggio, font e icona sono in app.css per tutte
	   le varianti del composer; qui restano solo interazione e stati propri. */
	.composer-editable :global(.chat-badge--attachment),
	.composer-editable :global(.chat-badge--ref) {
		transition:
			border-color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	/* Solo allegati e richiami realmente cliccabili mostrano il cursore a
	   mano; il riferimento generico e la citazione breve restano testo (D043). */
	.composer-editable :global(.chat-badge--attachment),
	.composer-editable :global(.chat-badge--ref:not(.chat-badge--reference)) {
		cursor: pointer;
	}

	.composer-editable :global(.chat-badge--attachment:hover),
	.composer-editable :global(.chat-badge--ref:not(.chat-badge--reference):hover) {
		border-color: var(--brand-ink);
		background: color-mix(in oklch, var(--brand) 8%, var(--chip, var(--bg-hover)));
	}

	.composer-editable :global(.chat-badge-thumb) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 1.5em;
		height: 1.5em;
		box-sizing: border-box;
		overflow: hidden;
		border-radius: 50%;
		background: color-mix(in oklch, var(--brand) 12%, transparent);
		color: var(--brand-ink);
	}

	.composer-editable :global(.chat-badge-thumb img) {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.composer-editable :global(.chat-badge-thumb svg) {
		width: 0.92em;
		height: 0.92em;
		opacity: 0.85;
	}

	.composer-editable :global(.chat-badge-thumb--add) {
		border: 1px dashed color-mix(in oklch, var(--brand) 48%, var(--line));
		background: transparent;
		color: var(--brand-ink);
	}

	.composer-editable :global(.chat-badge--ref.is-unresolved),
	.composer-editable :global(.chat-badge--ref.is-missing),
	.composer-editable :global(.chat-badge--attachment.is-missing) {
		border-style: dashed;
		background: transparent;
	}

	.composer-editable :global(.chat-badge.is-missing:not(.is-pending) .chat-badge-name) {
		color: var(--ink-muted);
	}

	.composer-editable :global(.chat-badge--attachment > .chat-badge-name),
	.composer-editable :global(.chat-badge--ref > .chat-badge-name),
	.composer-editable :global(.chat-badge--quote > .chat-badge-name),
	.composer-editable :global(.chat-badge--reference > .chat-badge-name) {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.composer-editable :global(.chat-badge--quote) {
		background: color-mix(in oklch, var(--brand) 9%, var(--chip, var(--bg-hover)));
	}

	/* Citazione lunga: blocco piu' piccolo, sopra il commento, due righe
	   finche' non si espande con un clic. */
	.composer-editable :global(.composer-quote-block) {
		display: block;
		margin: 4px 0;
		padding: 7px 11px;
		border-radius: var(--radius-lg);
		border: 1px solid var(--line);
		background: var(--chip, var(--bg-hover));
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: calc(var(--text-chat) - 1.5px);
		line-height: 1.45;
		letter-spacing: -0.01em;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
		cursor: text;
		transition:
			border-color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	.composer-editable :global(.composer-quote-block[data-overflow='true']) {
		cursor: pointer;
	}

	.composer-editable :global(.composer-quote-block[data-overflow='true']:hover),
	.composer-editable :global(.composer-quote-block[data-overflow='true']:focus-visible) {
		border-color: color-mix(in oklch, var(--brand) 38%, var(--line));
		background: color-mix(in oklch, var(--brand) 5%, var(--chip, var(--bg-hover)));
	}

	.composer-editable :global(.composer-quote-block[data-overflow='true']:focus-visible) {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.composer-editable :global(.composer-quote-text) {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}

	.composer-editable :global(.composer-quote-block[data-expanded='true'] .composer-quote-text) {
		display: block;
		-webkit-line-clamp: unset;
		line-clamp: unset;
		overflow: visible;
	}

	/* Riferimento dubbio: resta testo editabile con sottolineatura di avviso. */
	.composer-editable :global(.composer-suggest) {
		text-decoration-line: underline;
		text-decoration-style: wavy;
		text-decoration-thickness: 1px;
		text-decoration-color: color-mix(in oklch, var(--warn) 72%, var(--ink));
		text-underline-offset: 3px;
		cursor: help;
	}

	.composer-editable.disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	@media (prefers-reduced-motion: reduce) {
		.composer-editable,
		.composer-editor-wrapper,
		.composer-editable :global(.chat-badge--attachment),
		.composer-editable :global(.chat-badge--ref),
		.composer-editable :global(.chat-badge--quote),
		.composer-editable :global(.composer-quote-block) {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .composer-editable,
	:global(:root[data-animations='false']) .composer-editor-wrapper,
	:global(:root[data-animations='false']) .composer-editable :global(.chat-badge--attachment),
	:global(:root[data-animations='false']) .composer-editable :global(.chat-badge--ref),
	:global(:root[data-animations='false']) .composer-editable :global(.chat-badge--quote),
	:global(:root[data-animations='false']) .composer-editable :global(.composer-quote-block) {
		transition: none;
	}
</style>
