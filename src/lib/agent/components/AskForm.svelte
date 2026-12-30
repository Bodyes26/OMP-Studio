<script module lang="ts">
	type Vote = boolean | 'skip' | undefined;
	type Position = {
		index: number; review: boolean; all: boolean; folded: boolean; details: boolean;
		history: { index: number; before: Vote; after: Vote }[];
	};
	// Ridurre il composer smonta il modulo: la posizione e' locale alla richiesta,
	// non va sincronizzata con le altre finestre insieme alle risposte.
	const positions = new WeakMap<object, Position>();
	// Ultima scheda toccata o montata: riceve i tasti quando il fuoco e' sul
	// body (in WebKit un clic su un'opzione non sposta il fuoco), senza che due
	// moduli visibili in colonne diverse rispondano allo stesso tasto.
	let activeCard: HTMLElement | null = null;
</script>

<script lang="ts">
	import AskDeck from './AskDeck.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { tick, untrack, type Component, type Snippet } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		IconAsk,
		IconAttach,
		IconCalendar,
		IconCheck,
		IconChevronDown,
		IconChevronLeft,
		IconChevronRight,
		IconChevronUp,
		IconClose,
		IconPencil,
		IconNote,
		IconWarning
	} from '#lib/icons.ts';
	import Slider from '#lib/ui/Slider.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import AttachmentThumb, { type ComposerAttachment } from './AttachmentThumb.svelte';
	import { isImageFile, prepareImage, extractImageFiles } from '../images';
	import { agentUiHooks } from '../ui-context';
	import { isImeComposing, shouldAutoFocusAskCard } from '../askFocus';
	import { sanitizeSvg } from '#lib/editor/svgSandbox.ts';
	import {
		ASK_FORM_IMAGE_BUDGET,
		buildAskFormSubmission,
		copyAskFormDraft,
		type AskFormAnnotation,
		type AskFormDraft,
		type AskFormRequest,
		type AskFormSubmission,
		type FormBlock,
		type FormCard,
		type FormChoiceField,
		type FormSpan,
	} from '../askForm';
	import type { ImageContent } from '../wire';

	// Il disegnatore Mermaid arriva dal contenitore: Desktop e Companion usano
	// `MermaidDiagram.svelte`, la PWA il proprio, cosi' questo modulo resta
	// utilizzabile anche dove `#lib/mermaidSvg.ts` non e' disponibile.
	type MermaidRenderer = Component<{ source: string; error?: string | null; ready?: boolean }, {}, 'error' | 'ready'>;

	let {
		form,
		draft,
		onDraft,
		onSubmit,
		onCancel,
		onMinimize,
		supportsImages = true,
		onOpenImage,
		compact = false,
		phone = false,
		optionPreview,
		step = $bindable(0),
		imageBudget = ASK_FORM_IMAGE_BUDGET,
		mermaid: Mermaid = undefined
	}: {
		form: AskFormRequest;
		draft: AskFormDraft;
		onDraft: (draft: AskFormDraft) => void;
		onSubmit: (submission: AskFormSubmission) => Promise<boolean>;
		onCancel: () => Promise<boolean | void>;
		onMinimize?: () => void;
		supportsImages?: boolean;
		/** Fuori dalla chat il visualizzatore di Studio non c'e': lo fornisce la superficie. */
		onOpenImage?: (data: string, mimeType: string) => void;
		compact?: boolean;
		phone?: boolean;
		optionPreview?: Snippet<[string]>;
		step?: number;
		imageBudget?: number;
		mermaid?: MermaidRenderer;
	} = $props();

	const hooks = agentUiHooks();
	const formTitle = $derived(form.title || m.chat_v2_ask_title_single());

	// Bozza locale reattiva per commit sincrono e protezione da corse asincrone.
	// L'inizializzazione prende solo il primo valore: gli aggiornamenti esterni
	// arrivano dall'effect sotto, altrimenti un draft in arrivo sovrascrive
	// la modifica che l'utente sta ancora scrivendo.
	let appliedDraft = untrack(() => draft);
	let localDraft = $state.raw<AskFormDraft>(untrack(() => copyAskFormDraft(draft)));

	// Sincronizzazione in arrivo dalla prop draft quando cambia esternamente (es. sync da Companion)
	$effect(() => {
		const incoming = draft;
		untrack(() => {
			if (incoming === appliedDraft) return;
			appliedDraft = incoming;
			// La bozza e' immutabile: ogni modifica locale parte da una copia,
			// quindi condividere l'istanza non crea alias mutabili.
			localDraft = incoming;
		});
	});

	function commitDraft(next: AskFormDraft) {
		// `next` e' gia' una copia fresca di localDraft: nessun alias col vecchio stato.
		localDraft = next;
		appliedDraft = next;
		onDraft(next);
	}

	function createEmptyErrors(): Record<string, string> {
		return Object.create(null) as Record<string, string>;
	}

	function cloneErrors(source?: Record<string, string>): Record<string, string> {
		const out: Record<string, string> = Object.create(null);
		if (source) {
			for (const [k, v] of Object.entries(source)) {
				if (typeof v === 'string') out[k] = v;
			}
		}
		return out;
	}

	let formEl = $state<HTMLFormElement | undefined>();
	let expanded = $state(false);
	let isSubmitting = $state(false);
	let activeNoteFields = new SvelteSet<string>();
	const uploading = new SvelteSet<string>();
	// Errore per singolo diagramma: quando la sorgente non compila si mostra
	// il codice Mermaid, cosi' il modulo resta leggibile.
	let mermaidErrors = $state<Record<string, string | null>>({});

	// Sincronizzazione stato media dalla bozza locale per conservazione cross-minimize
	const mediaState = $derived(localDraft.media ?? { pending: 0, errors: createEmptyErrors() });
	const mediaPending = $derived(mediaState.pending ?? 0);
	const mediaErrors = $derived(mediaState.errors ?? createEmptyErrors());
	const hasMediaErrors = $derived(Object.values(mediaErrors).some((msg) => !!msg));
	const isBlocked = $derived(isSubmitting || mediaPending > 0 || hasMediaErrors);

	const totalImageChars = $derived.by(() => {
		let total = 0;
		for (const ann of localDraft.annotations) {
			for (const img of ann.images) {
				total += img.data.length;
			}
		}
		return total;
	});

	function updateMediaState(pendingDelta: number, errorField?: string, errorMsg?: string) {
		const cloned = copyAskFormDraft(localDraft);
		const currentMedia = cloned.media
			? { pending: cloned.media.pending, errors: cloneErrors(cloned.media.errors) }
			: { pending: 0, errors: createEmptyErrors() };

		currentMedia.pending = Math.max(0, currentMedia.pending + pendingDelta);
		if (errorField) {
			if (errorMsg) {
				currentMedia.errors[errorField] = errorMsg;
			} else {
				delete currentMedia.errors[errorField];
			}
		}
		cloned.media = currentMedia;
		commitDraft(cloned);
	}

	function setFieldError(fieldName: string, errorMsg: string) {
		updateMediaState(0, fieldName, errorMsg);
	}

	function clearFieldError(fieldName: string) {
		updateMediaState(0, fieldName, undefined);
	}

	const cards = $derived(form.form.cards ?? []);
	const fields = $derived(form.form.fields);
	const deck = $derived(cards.length > 0);
	const total = $derived(fields.length + cards.length);
	const binary = $derived.by(() => {
		const field = fields[0];
		if (fields.length !== 1 || field.kind !== 'choice' || deck || field.multi || field.select ||
			field.options.length !== 2 || field.options.some(o => o.disabled)) return null;
		const labels = field.options.map(o => plain(o.label).trim().toLowerCase());
		return labels.includes('no') && labels.some(label => /^(s[iì]|yes)$/.test(label)) ? field : null;
	});
	let view = $state<Position>(untrack(() => positions.get(form) ?? {
		index: phone ? step : 0, review: false, all: false, folded: false, details: phone, history: []
	}));
	let help = $state(false);
	let correcting = $state(false);
	let root: HTMLDivElement;
	const quick = $derived(binary && !view.details && !view.review && !form.error && !mediaPending && !hasMediaErrors ? binary : null);
	const inDeck = $derived(deck && view.index >= fields.length);
	const cardIndex = $derived(view.index - fields.length);

	function minimize() {
		positions.set(form, view);
		onMinimize?.();
	}

	function itemName(index: number) {
		return fields[index]?.name ?? cards[index - fields.length]?.name;
	}

	function itemTitle(index: number) {
		const f = fields[index];
		if (!f) return cardQuestion(cards[index - fields.length]);
		return plain(f.label) || form.form.questions[f.name] || f.name;
	}

	function doubt(name: string) {
		return localDraft.clarifications?.[name];
	}

	function clarify(name: string, text?: string) {
		const next = copyAskFormDraft(localDraft);
		const doubts = next.clarifications ??= Object.create(null);
		if (text === undefined) delete doubts[name];
		else doubts[name] = text;
		commitDraft(next);
	}

	function answer(index: number) {
		const name = itemName(index);
		const field = fields[index];
		if (!field) {
			const card = cards[index - fields.length];
			const vote = voteOf(name);
			return vote === 'skip' ? m.ask_deck_skipped() : vote === undefined ? '' : vote ? card.yes || m.ask_deck_yes() : card.no || m.ask_deck_no();
		}
		const question = doubt(name);
		if (question !== undefined) return question.trim() ? `${m.ask_flow_doubt()}: ${question}` : '';
		const value = localDraft.data[name];
		if (field.kind === 'text') return String(value ?? '').trim();
		const captions = field.options.filter(o => isChoiceChecked(name, o.value)).map(o => plain(o.label));
		const other = localDraft.other[name];
		if (other?.enabled) captions.push(other.text.trim());
		return captions.join(', ');
	}

	function issue(index: number) {
		const name = itemName(index);
		if (mediaErrors[name]) return mediaErrors[name];
		const f = fields[index];
		if (!f) return voteOf(name) === undefined ? m.ask_flow_pending() : '';
		if (doubt(name) !== undefined) return doubt(name)?.trim() ? '' : m.ask_flow_write_doubt();
		if (localDraft.other[name]?.enabled && !localDraft.other[name].text.trim()) return m.chat_v2_ask_other_hint();
		return f.required && !answer(index) ? m.ask_flow_pending() : '';
	}

	const indices = $derived(Array.from({ length: total }, (_, i) => i));
	const pending = $derived(indices.filter(i => issue(i)));
	const doubts = $derived(fields.filter(f => doubt(f.name) !== undefined).length);
	const skipped = $derived(localDraft.skipped?.length ?? 0);
	const answered = $derived(indices.filter(i => !issue(i) && doubt(itemName(i)) === undefined &&
		voteOf(itemName(i)) !== 'skip' && answer(i)).length);
	const next = $derived(pending.find(i => i > view.index) ?? pending[0]);
	const progress = $derived([
		pending.length ? m.ask_flow_remaining({ n: pending.length }) : m.ask_flow_ready(),
		doubts ? m.ask_flow_doubts({ n: doubts }) : '',
		skipped ? m.ask_flow_skips({ n: skipped }) : ''
	].filter(Boolean).join(' · '));

	// Il parser puo' raggruppare piu' domande nello stesso fieldset. Manteniamo
	// titoli e prosa in ordine, ma associamo ogni nota al campo effettivo.
	const sections = $derived.by(() => {
		const groups: { title: FormSpan[]; blocks: FormBlock[]; index: number }[] = [];
		const byName = new Map(fields.map((f, index) => [f.name, index]));
		for (const section of form.form.sections) {
			let group = { title: section.title, blocks: [] as FormBlock[], index: -1 };
			for (const block of section.blocks) {
				if (block.kind === 'field') {
					if (group.index >= 0) {
						groups.push(group);
						group = { title: [], blocks: [], index: -1 };
					}
					group.index = byName.get(block.field.name) ?? -1;
				}
				group.blocks.push(block);
			}
			groups.push(group);
		}
		return groups;
	});

	async function focusItem(selector?: string) {
		await tick();
		if (!root?.isConnected) return;
		const scope = view.review ? root : root.querySelector<HTMLElement>(`[data-item="${view.index}"]`) ?? root;
		const target = selector ?? (view.review ? `[data-review="${view.index}"] .summary-head` :
			inDeck ? '.idea' : '.choice-sr:checked, .opt-quick[aria-pressed=true]');
		const control = scope.querySelector<HTMLElement>(target) ??
			scope.querySelector<HTMLElement>('.choice-sr:not(:disabled), .opt-quick, .field-item input, .field-item textarea, .doubt-input, button');
		control?.focus({ preventScroll: true });
		const item = view.review ? root.querySelector<HTMLElement>(`[data-review="${view.index}"]`) : scope === root ? null : scope;
		center(item, control?.closest<HTMLElement>('.ask-opt') ?? control);
	}

	// Tiene la domanda attiva al centro del corpo mentre si passa da una
	// all'altra; se e' piu' alta del corpo ne mostra l'inizio, purche' il
	// controllo col fuoco resti visibile, altrimenti centra il controllo.
	function center(item: HTMLElement | null, control: HTMLElement | null) {
		const box = formEl;
		const first = item ?? control;
		if (!box || !first || !box.contains(first)) return;
		const origin = box.getBoundingClientRect().top - box.scrollTop;
		const offset = (el: HTMLElement) => el.getBoundingClientRect().top - origin;
		const middle = (el: HTMLElement) => offset(el) - (box.clientHeight - el.offsetHeight) / 2;
		let top: number;
		if (item && item.offsetHeight <= box.clientHeight) top = middle(item);
		else if (item && !(control && offset(control) + control.offsetHeight > offset(item) - 8 + box.clientHeight)) top = offset(item) - 8;
		else top = middle(control ?? first);
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		box.scrollTo({ top: Math.max(0, top), behavior: still ? 'auto' : 'smooth' });
	}

	function go(index: number, fromReview = false) {
		closePicker();
		correcting = fromReview;
		view.index = index;
		view.review = false;
		if (phone) step = index;
		void focusItem();
	}

	function review(index = view.index) {
		closePicker();
		view.index = index;
		view.review = true;
		correcting = false;
		void focusItem();
	}

	function voteOf(name: string): Vote {
		const value = localDraft.data[name];
		return typeof value === 'boolean' ? value : localDraft.skipped?.includes(name) ? 'skip' : undefined;
	}

	function changeVote(index: number, vote: Vote, remember = true) {
		const name = itemName(index);
		const before = voteOf(name);
		if (before === vote) return;
		if (remember) view.history.push({ index, before, after: vote });
		const draft = copyAskFormDraft(localDraft);
		draft.skipped = draft.skipped?.filter(key => key !== name) ?? [];
		if (vote === 'skip') draft.skipped.push(name);
		if (typeof vote === 'boolean') draft.data[name] = vote;
		else delete draft.data[name];
		commitDraft(draft);
	}

	function vote(value: boolean | 'skip') {
		const editing = voteOf(itemName(view.index)) !== undefined;
		changeVote(view.index, value);
		if (correcting || !pending.length) review();
		else if (!editing) go(next);
	}

	const lastVote = $derived(view.history.at(-1));
	const canUndo = $derived(!!lastVote && voteOf(itemName(lastVote.index)) === lastVote.after);
	function undo() {
		if (!lastVote || !canUndo) return;
		const { index, before } = lastVote;
		view.history.pop();
		changeVote(index, before, false);
		if (view.review) review(index);
		else go(index);
	}

	function clear(index: number) {
		const name = itemName(index);
		if (!fields[index]) changeVote(index, undefined);
		else {
			const next = copyAskFormDraft(localDraft);
			delete next.data[name];
			delete next.other[name];
			if (next.clarifications) delete next.clarifications[name];
			commitDraft(next);
		}
		if (view.review) review(index);
		else go(index);
	}

	function getAnnotation(fieldName: string): AskFormAnnotation {
		const found = localDraft.annotations.find((a) => a.field === fieldName);
		if (found) return found;
		return { field: fieldName, note: '', images: [] };
	}

	function setNoteText(fieldName: string, noteText: string) {
		const cloned = copyAskFormDraft(localDraft);
		const existing = cloned.annotations.find((a) => a.field === fieldName);
		if (existing) {
			existing.note = noteText;
		} else {
			cloned.annotations.push({ field: fieldName, note: noteText, images: [] });
		}
		commitDraft(cloned);
	}

	function addImages(fieldName: string, newImages: ImageContent[]) {
		const cloned = copyAskFormDraft(localDraft);
		let existing = cloned.annotations.find((a) => a.field === fieldName);
		if (!existing) {
			existing = { field: fieldName, note: '', images: [] };
			cloned.annotations.push(existing);
		}
		existing.images.push(...newImages);
		commitDraft(cloned);
	}

	function moveImage(from: string, index: number, to: string) {
		if (!to || from === to) return;
		const draft = copyAskFormDraft(localDraft);
		const source = draft.annotations.find(a => a.field === from);
		if (!source) return;
		const [image] = source.images.splice(index, 1);
		const destination = draft.annotations.find(a => a.field === to);
		if (destination) destination.images.push(image);
		else draft.annotations.push({ field: to, note: '', images: [image] });
		commitDraft(draft);
	}

	function removeImage(fieldName: string, imageIndex: number) {
		const cloned = copyAskFormDraft(localDraft);
		const existing = cloned.annotations.find((a) => a.field === fieldName);
		if (existing) {
			existing.images.splice(imageIndex, 1);
			commitDraft(cloned);
		}
	}

	async function handleFilesUpload(fieldName: string, files: File[]) {
		if (!supportsImages) {
			setFieldError(fieldName, m.ask_form_image_unsupported());
			return;
		}
		activeNoteFields.add(fieldName);
		clearFieldError(fieldName);

		const validFiles = files.filter(isImageFile);
		if (validFiles.length === 0) return;

		let remainingBudget = imageBudget - totalImageChars;
		if (remainingBudget <= 0) {
			setFieldError(fieldName, m.ask_form_image_budget_exceeded());
			return;
		}

		const batchCount = validFiles.length;
		uploading.add(fieldName);
		updateMediaState(batchCount);
		let processedInBatch = 0;

		try {
			const prepared: ImageContent[] = [];
			for (let i = 0; i < validFiles.length; i++) {
				const file = validFiles[i];
				try {
					const res = await prepareImage(file, remainingBudget);
					if ('error' in res) {
						setFieldError(fieldName, res.error);
						break;
					} else {
						prepared.push(res);
						remainingBudget -= res.data.length;
						if (remainingBudget <= 0 && i < validFiles.length - 1) {
							setFieldError(fieldName, m.ask_form_image_budget_exceeded());
							break;
						}
					}
				} catch (err) {
					setFieldError(fieldName, err instanceof Error ? err.message : String(err));
					break;
				} finally {
					processedInBatch++;
					updateMediaState(-1);
				}
			}

			if (prepared.length > 0) {
				addImages(fieldName, prepared);
			}
		} finally {
			// Se il loop è terminato prematuramente per break o errore,
			// scala la quota di questo batch non ancora decrementata
			uploading.delete(fieldName);
			const leftover = batchCount - processedInBatch;
			if (leftover > 0) {
				updateMediaState(-leftover);
			}
		}
	}

	function openSectionFilePicker(e: MouseEvent) {
		const row = (e.currentTarget as HTMLElement).closest('.note-row');
		row?.querySelector<HTMLInputElement>('input.note-file-input')?.click();
	}

	function handleDropFiles(fieldName: string, e: DragEvent) {
		e.preventDefault();
		e.stopPropagation();
		const files = extractImageFiles(e.dataTransfer);
		if (files.length > 0) {
			void handleFilesUpload(fieldName, files);
		}
	}

	function handlePasteFiles(fieldName: string, e: ClipboardEvent) {
		const files = extractImageFiles(e.clipboardData);
		if (files.length > 0) {
			e.preventDefault();
			void handleFilesUpload(fieldName, files);
		}
	}

	function toAttachment(img: ImageContent, index: number): ComposerAttachment {
		return {
			id: `att_${index}_${img.data.slice(0, 12)}`,
			kind: 'image',
			name: `image_${index + 1}.${img.mimeType.split('/')[1] || 'png'}`,
			size: Math.round((img.data.length * 3) / 4),
			base64: img.data,
			mimeType: img.mimeType,
			tokens: Math.round(img.data.length / 4)
		};
	}

	function setTextValue(name: string, value: string) {
		const cloned = copyAskFormDraft(localDraft);
		cloned.data[name] = value;
		commitDraft(cloned);
	}

	// Le carte salvano booleani nello stesso record dei campi: un input
	// testuale deve ricevere solo i valori che puo' mostrare.
	function fieldText(name: string): string {
		const value = localDraft.data[name];
		return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
	}

	/** Domanda di una carta: il primo testo, come fa `cardQuestion` di omp. */
	function cardQuestion(card: FormCard): string {
		const title = card.blocks.find((block) => block.kind === 'text');
		if (title?.kind === 'text') return plain(title.spans);
		for (const block of card.blocks) {
			if ((block.kind === 'image' || block.kind === 'svg') && block.alt) return block.alt;
		}
		return card.name;
	}

	function selectRadio(name: string, value: string) {
		const cloned = copyAskFormDraft(localDraft);
		if (cloned.clarifications) delete cloned.clarifications[name];
		cloned.data[name] = value;
		if (cloned.other[name]) {
			cloned.other[name].enabled = false;
		}
		commitDraft(cloned);
	}

	function selectOtherRadio(name: string) {
		const cloned = copyAskFormDraft(localDraft);
		if (cloned.clarifications) delete cloned.clarifications[name];
		cloned.data[name] = '';
		if (!cloned.other[name]) {
			cloned.other[name] = { enabled: true, text: '' };
		} else {
			cloned.other[name].enabled = true;
		}
		commitDraft(cloned);
	}

	function toggleCheckbox(name: string, value: string, checked: boolean) {
		const cloned = copyAskFormDraft(localDraft);
		const current = Array.isArray(cloned.data[name]) ? [...(cloned.data[name] as string[])] : [];
		if (checked) {
			if (!current.includes(value)) current.push(value);
		} else {
			const idx = current.indexOf(value);
			if (idx >= 0) current.splice(idx, 1);
		}
		cloned.data[name] = current;
		commitDraft(cloned);
	}

	function toggleOtherCheckbox(name: string, checked: boolean) {
		const cloned = copyAskFormDraft(localDraft);
		if (!cloned.other[name]) {
			cloned.other[name] = { enabled: checked, text: '' };
		} else {
			cloned.other[name].enabled = checked;
		}
		commitDraft(cloned);
	}

	function setOtherText(name: string, text: string) {
		const cloned = copyAskFormDraft(localDraft);
		if (!cloned.other[name]) {
			cloned.other[name] = { enabled: true, text };
		} else {
			cloned.other[name].text = text;
		}
		commitDraft(cloned);
	}

	function isChoiceChecked(name: string, val: string): boolean {
		const curr = localDraft.data[name];
		if (Array.isArray(curr)) return curr.includes(val);
		return curr === val && !localDraft.other[name]?.enabled;
	}

	function plain(spans: readonly FormSpan[]): string {
		return spans.map((span) => span.text).join('');
	}

	// Il modello scrive «Raccomandazione:» in grassetto. Il resto del paragrafo
	// resta il consiglio, senza ripetere la parola dentro il testo.
	function recommendationBody(spans: readonly FormSpan[]): FormSpan[] | null {
		if (spans.length === 0 || spans[0].style !== 'strong') return null;
		if (!/^\s*(?:raccomandazione|recommendation)\b/i.test(spans[0].text)) return null;
		const inline = spans[0].text.replace(/^\s*(?:raccomandazione|recommendation)\s*[:.\-–—]?\s*/i, '');
		const rest = spans.slice(1).map((span, index) =>
			index === 0 ? { ...span, text: span.text.replace(/^[\s:.\-–—]+/, '') } : span
		);
		return inline ? [{ text: inline }, ...rest] : rest;
	}


	let openName = $state<string | null>(null);
	let openKind = $state<'select' | 'date' | null>(null);
	let menuHi = $state(0);
	let dateCursor = $state({ y: new Date().getFullYear(), m: new Date().getMonth() });
	let anchorEl = $state<HTMLElement | null>(null);
	let popEl = $state<HTMLDivElement | null>(null);
	const openField = $derived(form.form.fields.find((field) => field.name === openName) ?? null);
	const weekdays = [0, 1, 2, 3, 4, 5, 6].map((offset) =>
		new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(new Date(2024, 0, 1 + offset))
	);

	function closePicker() {
		openName = null;
		openKind = null;
		anchorEl = null;
	}

	function closePickerToAnchor() {
		const face = anchorEl;
		closePicker();
		// Il menu si smonta nel flush successivo: il fuoco va rimesso dopo,
		// altrimenti resta sul pulsante che sta sparendo.
		queueMicrotask(() => face?.focus());
	}

	// In WebKit l'etichetta da' il fuoco al suo radio dopo il change che monta
	// il campo: il testo lo prende a clic concluso, altrimenti lo perde subito.
	function focusNode(node: HTMLInputElement) {
		const timer = setTimeout(() => node.focus());
		return { destroy: () => clearTimeout(timer) };
	}

	function isoOf(year: number, month: number, day: number): string {
		return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	}

	function prettyDate(iso: string): string {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
		const [year, month, day] = iso.split('-').map(Number);
		return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(
			new Date(year, month - 1, day)
		);
	}

	function monthTitle(year: number, month: number): string {
		const label = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
		return label.charAt(0).toLocaleUpperCase() + label.slice(1);
	}

	function monthGrid(year: number, month: number): { iso: string; label: number; outside: boolean }[] {
		const lead = (new Date(year, month, 1).getDay() + 6) % 7;
		const days = new Date(year, month + 1, 0).getDate();
		const prevDays = new Date(year, month, 0).getDate();
		const cells: { iso: string; label: number; outside: boolean }[] = [];
		for (let index = 0; index < lead; index++) {
			const day = prevDays - lead + 1 + index;
			const prev = month - 1;
			cells.push({ iso: isoOf(prev < 0 ? year - 1 : year, (prev + 12) % 12, day), label: day, outside: true });
		}
		for (let day = 1; day <= days; day++) cells.push({ iso: isoOf(year, month, day), label: day, outside: false });
		const tail = (7 - (cells.length % 7)) % 7;
		for (let day = 1; day <= tail; day++) {
			const next = month + 1;
			cells.push({ iso: isoOf(next > 11 ? year + 1 : year, next % 12, day), label: day, outside: true });
		}
		return cells;
	}

	function selectEntries(field: FormChoiceField): { value: string; label: string; disabled: boolean }[] {
		const rows = field.options.map((opt) => ({ value: opt.value, label: plain(opt.label), disabled: opt.disabled }));
		if (field.other) rows.push({ value: '__other__', label: m.chat_v2_ask_other(), disabled: false });
		return rows;
	}

	function selectDisplay(field: FormChoiceField): string {
		if (!field.multi && localDraft.other[field.name]?.enabled) return localDraft.other[field.name]?.text ?? '';
		if (field.multi) {
			const values = Array.isArray(localDraft.data[field.name]) ? (localDraft.data[field.name] as string[]) : [];
			const labels = field.options.filter((opt) => values.includes(opt.value)).map((opt) => plain(opt.label));
			if (localDraft.other[field.name]?.enabled) {
				labels.push(localDraft.other[field.name]?.text.trim() || m.chat_v2_ask_other());
			}
			return labels.join(', ');
		}
		const current = localDraft.data[field.name];
		const found = field.options.find((opt) => opt.value === current);
		return found ? plain(found.label) : '';
	}

	function selectOn(field: FormChoiceField, value: string): boolean {
		if (value === '__other__') return localDraft.other[field.name]?.enabled ?? false;
		return isChoiceChecked(field.name, value);
	}

	function pickSelect(field: FormChoiceField, value: string) {
		const cloned = copyAskFormDraft(localDraft);
		if (field.multi) {
			if (value === '__other__') {
				const enabled = !(cloned.other[field.name]?.enabled);
				cloned.other[field.name] = { enabled, text: cloned.other[field.name]?.text ?? '' };
			} else {
				const current = Array.isArray(cloned.data[field.name]) ? [...(cloned.data[field.name] as string[])] : [];
				const index = current.indexOf(value);
				if (index >= 0) current.splice(index, 1);
				else current.push(value);
				cloned.data[field.name] = current;
			}
		} else if (value === '__other__') {
			cloned.data[field.name] = '';
			cloned.other[field.name] = { enabled: true, text: cloned.other[field.name]?.text ?? '' };
			closePickerToAnchor();
		} else {
			cloned.data[field.name] = value;
			if (cloned.other[field.name]) cloned.other[field.name].enabled = false;
			closePickerToAnchor();
		}
		commitDraft(cloned);
	}

	function openPicker(kind: 'select' | 'date', name: string, anchor: HTMLElement) {
		if (openKind === kind && openName === name) {
			closePicker();
			return;
		}
		openKind = kind;
		openName = name;
		anchorEl = anchor;
		if (kind === 'date') {
			const raw = String(localDraft.data[name] ?? '');
			let parsed = new Date(`${raw}T12:00:00`);
			if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(parsed.getTime())) parsed = new Date();
			dateCursor = { y: parsed.getFullYear(), m: parsed.getMonth() };
		} else {
			const field = form.form.fields.find((item) => item.name === name);
			if (field && field.kind === 'choice') {
				const entries = selectEntries(field);
				const current = entries.findIndex((entry) => selectOn(field, entry.value));
				menuHi = Math.max(0, current);
			}
		}
	}

	function shiftMonth(delta: number) {
		const next = new Date(dateCursor.y, dateCursor.m + delta, 1);
		dateCursor = { y: next.getFullYear(), m: next.getMonth() };
	}

	function chooseDate(name: string, iso: string) {
		setTextValue(name, iso);
		const parsed = new Date(`${iso}T12:00:00`);
		dateCursor = { y: parsed.getFullYear(), m: parsed.getMonth() };
		closePickerToAnchor();
	}

	$effect(() => {
		const anchor = anchorEl;
		const pop = popEl;
		const name = openName;
		void dateCursor;
		if (!anchor || !pop || !name) return;
		const place = () => {
			const rect = anchor.getBoundingClientRect();
			const width = openKind === 'date' ? 280 : Math.max(rect.width, 220);
			const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
			pop.style.left = `${left}px`;
			pop.style.width = `${width}px`;
			pop.style.top = `${rect.bottom + 4}px`;
			const box = pop.getBoundingClientRect();
			if (box.bottom > window.innerHeight - 8) pop.style.top = `${Math.max(8, rect.top - box.height - 4)}px`;
		};
		place();
		if (!pop.contains(document.activeElement)) pop.focus();
		const scroller = formEl;
		const onScroll = () => place();
		scroller?.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', onScroll);
		const onPointer = (event: PointerEvent) => {
			const target = event.target;
			const host = anchor.parentElement;
			if (!(target instanceof Node) || pop.contains(target) || anchor.contains(target) || host?.contains(target)) return;
			closePicker();
		};
		window.addEventListener('pointerdown', onPointer, true);
		return () => {
			scroller?.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', onScroll);
			window.removeEventListener('pointerdown', onPointer, true);
		};
	});

	function hasCheckedMulti(name: string): boolean {
		const curr = localDraft.data[name];
		return Array.isArray(curr) && curr.length > 0;
	}

	function isValidRasterDataUrl(src: string): boolean {
		return /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\r\n]*$/i.test(src);
	}

	function isSectionNoteActive(fieldName: string): boolean {
		const ann = getAnnotation(fieldName);
		const err = mediaErrors[fieldName];
		return activeNoteFields.has(fieldName) || !!ann.note.trim() || ann.images.length > 0 || !!err;
	}

	function toggleSectionNote(fieldName: string) {
		if (activeNoteFields.has(fieldName)) {
			activeNoteFields.delete(fieldName);
		} else {
			activeNoteFields.add(fieldName);
		}
	}

	// Dal composer del telefono si risponde al campo visibile, mai al primo
	// campo di testo del modulo o a una richiesta di consenso diversa.
	export async function answerFromComposer(text: string): Promise<boolean> {
		if (!phone || isBlocked || view.review || !text.trim()) return false;
		const field = fields[view.index];
		if (!field) {
			const card = cards[cardIndex];
			if (!card) return false;
			const value = text.toLowerCase();
			if (value === (card.yes || m.ask_deck_yes()).toLowerCase()) changeVote(view.index, true);
			else if (value === (card.no || m.ask_deck_no()).toLowerCase()) changeVote(view.index, false);
			else return false;
		} else if (field.kind === 'text') {
			if (doubt(field.name) !== undefined) clarify(field.name);
			setTextValue(field.name, text);
		} else {
			const match = field.options.find(o => !o.disabled && plain(o.label).trim().toLowerCase() === text.toLowerCase());
			if (match && !field.multi) selectRadio(field.name, match.value);
			else if (match || field.other) {
				const draft = copyAskFormDraft(localDraft);
				if (draft.clarifications) delete draft.clarifications[field.name];
				draft.data[field.name] = field.multi ? (match ? [match.value] : []) : '';
				draft.other[field.name] = { enabled: !match, text: match ? '' : text };
				commitDraft(draft);
			} else clarify(field.name, text);
		}
		await tick();
		if (issue(view.index)) return false;
		if (view.index + 1 < total) {
			go(view.index + 1);
			return true;
		}
		return (await handleSubmit()) === true;
	}

	async function handleSubmit() {
		if (isSubmitting) return;
		if (isBlocked || pending.length || (quick && !answer(0))) {
			view.details = true;
			const problem = indices.find(i => mediaErrors[itemName(i)] || uploading.has(itemName(i)));
			go(problem ?? pending[0] ?? view.index);
			return;
		}
		const invalid = formEl?.querySelector<HTMLElement>('input:invalid,textarea:invalid');
		if (invalid) {
			view.details = true;
			go(Number(invalid.closest<HTMLElement>('[data-item]')?.dataset.item ?? view.index));
			await tick();
			formEl?.reportValidity();
			return;
		}
		isSubmitting = true;
		try {
			const submission = buildAskFormSubmission(form.form, localDraft, 'submit');
			return await onSubmit(submission);
		} finally {
			isSubmitting = false;
		}
	}

	export async function handleDelegate() {
		if (isBlocked || doubts) return;
		isSubmitting = true;
		try {
			const submission = buildAskFormSubmission(form.form, localDraft, 'delegate');
			await onSubmit(submission);
		} finally {
			isSubmitting = false;
		}
	}

	function bindCardKeys(node: HTMLElement) {
		activeCard = node;
		const claim = () => { activeCard = node; };
		// Tasti arrivati al body: valgono per questa scheda se e' l'ultima usata e
		// visibile. Esc resta all'app, che lo usa per chiudere pannelli.
		const fromBody = (e: KeyboardEvent) => {
			if (activeCard !== node || e.key === 'Escape' || !node.getClientRects().length) return;
			if (e.target === document.body || e.target === document.documentElement) handleKeyDown(e);
		};
		node.addEventListener('keydown', handleKeyDown);
		node.addEventListener('pointerdown', claim);
		node.addEventListener('focusin', claim);
		document.addEventListener('keydown', fromBody);
		void tick().then(() => {
			if (node.isConnected && shouldAutoFocusAskCard(node.getClientRects().length > 0, document.hasFocus(),
				document.activeElement as HTMLElement | null, document.body, node.contains(document.activeElement))) {
				if (view.review || inDeck || quick || fields[view.index]?.kind === 'choice') void focusItem();
				else node.focus({ preventScroll: true });
			}
		});
		return {
			destroy() {
				node.removeEventListener('keydown', handleKeyDown);
				node.removeEventListener('pointerdown', claim);
				node.removeEventListener('focusin', claim);
				document.removeEventListener('keydown', fromBody);
				if (activeCard === node) activeCard = null;
			}
		};
	}

	function openNote(index: number) {
		view.index = index;
		view.details = true;
		activeNoteFields.add(itemName(index));
		void focusItem('.note-textarea');
	}

	function toggleDoubt(index: number) {
		view.details = true;
		view.index = index;
		const name = itemName(index);
		const asking = doubt(name) === undefined;
		clarify(name, asking ? '' : undefined);
		void focusItem(asking ? '.doubt-input' : undefined);
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (e.defaultPrevented || isImeComposing(e) || !(e.target instanceof HTMLElement)) return;
		const t = e.target;
		const k = e.key.toLowerCase();
		const consume = () => { e.preventDefault(); e.stopPropagation(); };
		if (k === 'enter' && (e.ctrlKey || e.metaKey)) {
			consume();
			if (!e.repeat) void handleSubmit();
			return;
		}
		if (e.altKey || e.metaKey || e.ctrlKey || isSubmitting) return;
		const writing = t.matches('textarea, input:not(.choice-sr), select, [contenteditable=true], [role=slider]');
		const row = t.closest<HTMLElement>('[data-review]');
		const index = Number(row?.dataset.review ?? t.closest<HTMLElement>('[data-item]')?.dataset.item ?? view.index);
		if (k === 'escape') {
			consume();
			if (openName) closePicker();
			else if (help) help = false;
			else if (writing) {
				const scope = t.closest<HTMLElement>('[data-item]') ?? root;
				scope.focus({ preventScroll: true });
			}
			else if (view.review) go(index);
			else if (correcting) review(index);
			else if (binary && view.details) { view.details = false; void focusItem(); }
			else if (onMinimize) minimize();
			return;
		}
		if (openName || writing) {
			if (
				!openName &&
				k === 'enter' &&
				t.matches('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])')
			) {
				consume();
				if (e.repeat) return;
				if (correcting || index + 1 >= total) review(index);
				else go(index + 1);
			}
			return;
		}
		if (k === '?') { consume(); help = !help; return; }
		if (!total) return;
		if (k === 'r') { consume(); if (view.review) go(index); else review(index); return; }
		if (row && k === 'delete') { consume(); if (!e.repeat) clear(index); return; }
		if (view.review || row) {
			if (k === 'arrowup' || k === 'arrowdown') {
				consume();
				const dest = (index + (k === 'arrowup' ? -1 : 1) + total) % total;
				const head = root.querySelector<HTMLElement>(`[data-review="${dest}"] .summary-head`);
				if (head) head.focus();
				else go(dest);
			}
			return;
		}
		if (k === 'arrowleft' || k === 'arrowright') {
			consume();
			go((index + (k === 'arrowleft' ? -1 : 1) + total) % total);
			return;
		}
		if (k === 'n') { consume(); openNote(index); return; }
		if (k === 'e') {
			consume();
			if (inDeck) view.folded = !view.folded;
			else if (binary) view.details = !view.details;
			else view.all = !view.all;
			void focusItem();
			return;
		}
		if (inDeck) {
			if (k === 'backspace' && !t.closest('footer,header')) { consume(); if (!e.repeat) undo(); }
			if (/^[123]$/.test(k) && !t.closest('header,footer')) {
				consume();
				if (!e.repeat) vote(k === '2' ? 'skip' : k === '3');
			}
			return;
		}
		if (k === 'c') { consume(); toggleDoubt(index); return; }
		const scope = root.querySelector(`[data-item="${index}"]`);
		const options = Array.from(scope?.querySelectorAll<HTMLElement>('.choice-sr:not(:disabled), .opt-quick') ?? []);
		if (options.length && (k === 'arrowup' || k === 'arrowdown')) {
			consume();
			const at = options.indexOf(t);
			const start = at < 0 ? (k === 'arrowup' ? 0 : -1) : at;
			options[(start + (k === 'arrowup' ? -1 : 1) + options.length) % options.length].focus();
		} else if (/^[1-9]$/.test(k)) {
			consume();
			if (!e.repeat) {
				const option = options[Number(k) - 1];
				if (option) { option.focus(); option.click(); }
				else if (quick?.other && k === '3') { selectOtherRadio(quick.name); view.details = true; }
			}
		} else if (k === ' ' && t.matches('.choice-sr')) {
			consume();
			if (!e.repeat) t.click();
		} else if (k === 'enter' && !t.closest('button')) {
			consume();
			if (e.repeat) return;
			if (correcting || index + 1 >= total) review(index);
			else go(index + 1);
		}
	}
</script>

{#snippet renderSpans(spans: readonly FormSpan[])}
	{#each spans as span}
		{#if span.style === 'code'}
			<code>{span.text}</code>
		{:else if span.style === 'strong'}
			<strong>{span.text}</strong>
		{:else if span.style === 'em'}
			<em>{span.text}</em>
		{:else}
			{span.text}
		{/if}
	{/each}
{/snippet}

{#snippet choiceControl(
	field: FormChoiceField,
	opts: {
		value: string;
		other: boolean;
		checked: boolean;
		disabled: boolean;
		required: boolean;
		recommended: boolean;
		label: FormSpan[] | null;
		hint: number;
	}
)}
	{@const writable = opts.other && opts.checked}
	<!-- Con «Altro» gia' scelto tutta la riga porta al testo. A scelta multipla
	     il segno di spunta resta l'unico punto che toglie la scelta.
	     Da tastiera ci pensa handleKeyDown, che fa clic sul radio. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
	<label
		class="ask-opt"
		class:disabled={opts.disabled}
		class:selected={opts.checked}
		class:writable
		onmousedown={(e) => { if (writable) e.preventDefault(); }}
		onclick={(e) => {
			if (!writable) return;
			if (field.multi && (e.target as Element).closest('.choice-sr, .choice-mark')) return;
			e.preventDefault();
			e.currentTarget.querySelector<HTMLInputElement>('.other-inline')?.focus();
		}}
	>
		<input
			class="sr-only choice-sr"
			type={field.multi ? 'checkbox' : 'radio'}
			name={field.name}
			value={opts.value}
			disabled={opts.disabled}
			required={opts.required}
			checked={opts.checked}
			tabindex={writable ? -1 : undefined}
			onchange={(e) => {
				if (opts.other) {
					if (field.multi) toggleOtherCheckbox(field.name, e.currentTarget.checked);
					else selectOtherRadio(field.name);
				} else if (field.multi) toggleCheckbox(field.name, opts.value, e.currentTarget.checked);
				else selectRadio(field.name, opts.value);
			}}
		/>
		<span class="choice-mark" class:box={field.multi} class:ring={!field.multi} aria-hidden="true">
			<svg viewBox="0 0 16 16"><path d="M3.2 8.3 6.4 11.4 12.6 4.6" /></svg>
		</span>
		{#if opts.label && optionPreview && fields[view.index]?.name === field.name}
			{@render optionPreview(plain(opts.label))}
		{/if}
		<span class="ask-opt-body">
			{#if writable}
				<input
					class="other-inline"
					type="text"
					autocomplete="off"
					aria-label={m.chat_v2_ask_other()}
					value={localDraft.other[field.name]?.text ?? ''}
					required={field.multi ? field.required && !hasCheckedMulti(field.name) : field.required}
					use:focusNode
					onmousedown={(e) => e.stopPropagation()}
					onclick={(e) => e.stopPropagation()}
					oninput={(e) => setOtherText(field.name, e.currentTarget.value)}
				/>
			{:else}
				<span class="ask-opt-label">
					{#if opts.label}
						{@render renderSpans(opts.label)}
					{:else}
						<span class="other-placeholder">{m.chat_v2_ask_other()}</span>
					{/if}
					{#if !opts.other && form.current?.[field.name] === opts.value}
						<span class="current">{m.ask_flow_current()}</span>
					{:else if opts.recommended}
						<span class="ask-rec">{m.chat_v2_ask_recommended()}</span>
					{/if}
				</span>
			{/if}
		</span>
		{#if opts.hint > 0 && opts.hint < 10}<kbd class="opt-key" aria-hidden="true">{opts.hint}</kbd>{/if}
	</label>
{/snippet}

{#snippet contentBlock(block: FormBlock, key: string)}
	{#if block.kind === 'text'}
		{#if block.heading}
			<h4 class="block-heading">{@render renderSpans(block.spans)}</h4>
		{:else if recommendationBody(block.spans)}
			<div class="block-rec">
				<p class="block-rec-kicker">{m.ask_form_recommendation()}</p>
				<p>{@render renderSpans(recommendationBody(block.spans) ?? [])}</p>
			</div>
		{:else}
			<p class="block-text">{@render renderSpans(block.spans)}</p>
		{/if}
	{:else if block.kind === 'list'}
		{#if block.ordered}
			<ol class="block-list">
				{#each block.items as item, iIdx (iIdx)}
					<li>{@render renderSpans(item)}</li>
				{/each}
			</ol>
		{:else}
			<ul class="block-list">
				{#each block.items as item, iIdx (iIdx)}
					<li>{@render renderSpans(item)}</li>
				{/each}
			</ul>
		{/if}
	{:else if block.kind === 'pre'}
		<pre class="block-pre"><code>{block.text}</code></pre>
	{:else if block.kind === 'table'}
		<div class="block-table-wrapper">
			<table class="block-table">
				{#if block.headerRows > 0}
					<thead>
						{#each block.rows.slice(0, block.headerRows) as hRow, rIdx (rIdx)}
							<tr>
								{#each hRow as cell, cIdx (cIdx)}
									<th>{@render renderSpans(cell)}</th>
								{/each}
							</tr>
						{/each}
					</thead>
				{/if}
				<tbody>
					{#each block.rows.slice(block.headerRows) as bRow, rIdx (rIdx)}
						<tr>
							{#each bRow as cell, cIdx (cIdx)}
								<td>{@render renderSpans(cell)}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else if block.kind === 'image'}
		{#if isValidRasterDataUrl(block.src)}
			<div class="block-image-wrap">
				<img src={block.src} alt={block.alt} class="block-image" />
			</div>
		{:else}
			<div class="block-media-error" role="alert">
				<IconWarning aria-hidden="true" />
				<span>{m.ask_form_invalid_media()}</span>
			</div>
		{/if}
	{:else if block.kind === 'svg'}
		<div class="block-svg-wrap">
			<img
				src={`data:image/svg+xml;utf8,${encodeURIComponent(sanitizeSvg(block.markup))}`}
				alt={block.alt}
				class="block-svg-img"
			/>
		</div>
	{:else if block.kind === 'mermaid'}
		<div class="block-mermaid">
			{#if Mermaid}
				<Mermaid source={block.source} bind:error={mermaidErrors[key]} />
			{/if}
			{#if !Mermaid || mermaidErrors[key]}
				{#if mermaidErrors[key]}
					<p class="block-mermaid-error" role="alert">{mermaidErrors[key]}</p>
				{/if}
				<pre class="block-pre block-mermaid-source"><code>{block.source}</code></pre>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet summaryRow(index: number)}
	{@const name = itemName(index)}
	{@const annotation = getAnnotation(name)}
	{@const problem = issue(index)}
	<div class="summary-row" data-review={index}>
		<button type="button" class="summary-head" onclick={() => { view.details = true; go(index, view.review); }}>
			<span class="serial" class:done={!problem && !!answer(index)}>{index + 1}</span>
			<span class="summary-body">
				<strong>{itemTitle(index)}</strong>
				<span class:attention={problem || doubt(name) !== undefined}>
					{uploading.has(name) ? m.ask_form_image_preparing() : problem || answer(index) || m.ask_flow_optional()}
				</span>
				{#if annotation.note}<span class="excerpt">{annotation.note}</span>{/if}
				{#each annotation.images as image}
					<img width="40" height="40" src={`data:${image.mimeType};base64,${image.data}`} alt={m.ask_images_aria()} />
				{/each}
			</span>
			<IconPencil />
		</button>
		{#if answer(index) || doubt(name) !== undefined || localDraft.other[name]?.enabled}
			<button type="button" class="subtle" onclick={() => clear(index)}>{m.ask_flow_clear()}</button>
		{/if}
	</div>
{/snippet}

{#snippet cardContent(card: FormCard)}
	<div class="section-blocks">
		{#each card.blocks as block, bIdx}
			{@render contentBlock(block, `card-${card.name}-${bIdx}`)}
		{/each}
	</div>
{/snippet}

<div
	class="ask-form-card"
	bind:this={root}
	tabindex="-1"
	class:expanded
	class:compact
	class:phone
	role="region"
	aria-label={formTitle}
	use:bindCardKeys
>
	{#if quick}
		{@const ann = getAnnotation(quick.name)}
		<div class="rapid" data-item="0">
			<button type="button" class="prompt" aria-expanded="false" onclick={() => { view.details = true; void focusItem(); }}>
				<span>{itemTitle(0)}
					{#if form.current?.[quick.name] !== undefined || form.recommended?.[quick.name] !== undefined}
						<small>{form.current?.[quick.name] !== undefined ? m.ask_flow_current() : m.chat_v2_ask_recommended()}: {plain(quick.options.find(o => o.value === (form.current?.[quick.name] ?? form.recommended?.[quick.name]))?.label ?? [])}</small>
					{/if}
				</span>
				<IconChevronDown />
			</button>
			<div class="rapid-controls">
				{#each quick.options as opt}
					<button type="button" class="opt-quick" aria-pressed={isChoiceChecked(quick.name, opt.value) && !doubts}
						onclick={() => selectRadio(quick.name, opt.value)}>{plain(opt.label)}</button>
				{/each}
				<button type="button" class="ui-button ui-button-primary" disabled={isBlocked || !!issue(0) || !answer(0)}
					onclick={() => void handleSubmit()}>{m.ask_flow_send()}</button>
			</div>
			{#if ann.note || ann.images.length || doubts || localDraft.other[quick.name]?.enabled}
				<span class="rapid-extra">{issue(0) || answer(0)} {ann.note}
					{#each ann.images as image}
						<img width="36" height="36" src={`data:${image.mimeType};base64,${image.data}`} alt={m.ask_images_aria()} />
					{/each}
				</span>
			{/if}
		</div>
	{:else}
	{#if !phone}
	<header class="form-head">
		<span class="head-icon" aria-hidden="true"><IconAsk /></span>
		<h2 class="head-title ui-card-title" title={formTitle}>{view.review ? m.ask_flow_review() : formTitle}</h2>
		<span class="progress" role="status">{progress}</span>
		<div class="head-actions">
			{#if !view.review}
				{#if inDeck}
					<button type="button" class="subtle" onclick={() => view.folded = !view.folded}>
						{view.folded ? m.ask_flow_votes() : m.ask_flow_only()}
					</button>
				{:else if binary}
					<button type="button" class="subtle" onclick={() => { view.details = false; void focusItem(); }}>{m.ask_flow_compact()}</button>
				{:else if fields.length > 1}
					<button type="button" class="subtle" onclick={() => view.all = !view.all}>
						{view.all ? m.ask_flow_collapse() : m.ask_flow_expand()}
					</button>
				{/if}
			{/if}
			<Tooltip text={expanded ? m.ask_form_collapse() : m.ask_form_expand()}>
				<button
					type="button"
					class="head-btn"
					onclick={() => (expanded = !expanded)}
					aria-label={expanded ? m.ask_form_collapse() : m.ask_form_expand()}
				>
					{#if expanded}
						<IconChevronDown />
					{:else}
						<IconChevronUp />
					{/if}
				</button>
			</Tooltip>
			{#if onMinimize}
				<Tooltip text={m.chat_v2_ask_minimize()}>
					<button
						type="button"
						class="head-btn"
						onclick={minimize}
						aria-label={m.chat_v2_ask_minimize()}
					>
						<IconClose />
					</button>
				</Tooltip>
			{/if}
		</div>
	</header>
	{/if}

	{#if form.error}
		<div class="form-banner-error" role="alert">
			<IconWarning aria-hidden="true" />
			<span>{form.error}</span>
		</div>
	{/if}

	<!-- Corpo del form compilabile con blocco invio implicito su Enter singolo -->
	<form
		bind:this={formEl}
		class="form-body"
		onsubmit={(e) => {
			e.preventDefault();
		}}
	>
		{#if view.review}
			{#each indices as index}
				{@render summaryRow(index)}
			{/each}
		{/if}
		{#each sections as section, sIdx (sIdx)}
			{@const index = section.index}
			{@const targetField = index >= 0 ? itemName(index) : undefined}
			{@const sectionLabel = plain(section.title) || (targetField ? itemTitle(index) : formTitle)}
			{@const collapsed = index >= 0 && !view.all && index !== view.index}
			{#if collapsed && !view.review && !phone}
				{@render summaryRow(index)}
			{/if}

			<section
				class="form-section"
				hidden={collapsed || view.review}
				data-item={index}
				tabindex="-1"
				onfocusin={() => { if (index >= 0) view.index = index; }}
				role="group"
				aria-label={sectionLabel}
				ondragover={(e) => e.preventDefault()}
				ondrop={(e) => {
					if (targetField) handleDropFiles(targetField, e);
				}}
				onpaste={(e) => {
					if (targetField) handlePasteFiles(targetField, e);
				}}
			>
				{#if index >= 0}
					<div class="question-head">
						{#if total > 1}<span class="serial" aria-hidden="true">{index + 1}</span>{/if}
						<h3 class="section-title">
							{#if section.title.length > 0}{@render renderSpans(section.title)}{:else}{itemTitle(index)}{/if}
						</h3>
					</div>
				{:else if section.title.length > 0}
					<h3 class="section-title">
						{@render renderSpans(section.title)}
					</h3>
				{/if}

				<div class="section-blocks">
					{#each section.blocks as block, bIdx (bIdx)}
						{#if block.kind === 'field'}
							{@const field = block.field}
							<!-- Il titolo della testata e' gia' la domanda: l'etichetta vuota di un gruppo
							     o quella ripetuta senza legenda resta solo per i lettori di schermo -->
							{@const echo = index >= 0 && (field.kind === 'choice' ? !plain(field.label).trim() :
								field.type !== 'range' && !section.title.length && plain(field.label).trim() === itemTitle(index).trim())}
							<div class="field-item">
								<label
									class="field-label"
									class:sr-only={echo}
									for={(field.kind === 'text' && field.type !== 'range') || (field.kind === 'choice' && field.select) ? `f_${field.name}` : undefined}
								>
									{@render renderSpans(field.label)}
									{#if field.required}
										<span class="field-req" aria-hidden="true">*</span>
									{/if}
									{#if field.kind === 'text' && field.type === 'range'}
										<span class="range-value">{localDraft.data[field.name] ?? field.value}</span>
									{/if}
								</label>

								{#if doubt(field.name) !== undefined}
									<textarea class="ui-input doubt-input" rows="2" required
										aria-label={m.ask_flow_write_doubt()} placeholder={m.ask_flow_write_doubt()}
										value={doubt(field.name)} oninput={(e) => clarify(field.name, e.currentTarget.value)}></textarea>
								{:else if field.kind === 'choice'}
									{#if field.select}
										{@const otherOn = localDraft.other[field.name]?.enabled ?? false}
										<div class="picker-field" class:open={openName === field.name}>
											<input
												id={`f_${field.name}`}
												class="ui-input picker-face"
												readonly={field.multi || !otherOn}
												required={field.required}
												placeholder={otherOn && !field.multi ? '' : m.ask_form_select_placeholder()}
												aria-label={otherOn && !field.multi ? m.chat_v2_ask_other() : undefined}
												autocomplete="off"
												aria-haspopup="listbox"
												aria-expanded={openName === field.name}
												value={selectDisplay(field)}
												oninput={(e) => {
													if (!field.multi && otherOn) setOtherText(field.name, e.currentTarget.value);
												}}
												onclick={(e) => {
													if (!field.multi && otherOn) return;
													openPicker('select', field.name, e.currentTarget);
												}}
												onkeydown={(e) => {
													if ((field.multi || !otherOn) && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
														e.preventDefault();
														e.stopPropagation();
														openPicker('select', field.name, e.currentTarget);
													}
												}}
											/>
											<Tooltip text={m.ask_form_select_placeholder()}>
												<button
													type="button"
													class="picker-icon chev"
													aria-label={m.ask_form_select_placeholder()}
													onclick={(e) => {
														const face = e.currentTarget.parentElement?.parentElement?.querySelector('input');
														if (face instanceof HTMLElement) openPicker('select', field.name, face);
													}}
												><IconChevronDown /></button>
											</Tooltip>
										</div>
										{#if field.multi && otherOn}
											<input
												class="ui-input other-follow"
												type="text"
												autocomplete="off"
												aria-label={m.chat_v2_ask_other()}
												value={localDraft.other[field.name]?.text ?? ''}
												required={field.required && !hasCheckedMulti(field.name)}
												use:focusNode
												oninput={(e) => setOtherText(field.name, e.currentTarget.value)}
											/>
										{/if}
									{:else}
										<div class="ask-options">
											{#each field.options as opt, optIdx (opt.value || optIdx)}
												{@render choiceControl(field, {
													value: opt.value,
													other: false,
													checked: isChoiceChecked(field.name, opt.value),
													disabled: opt.disabled,
													required: field.multi
														? optIdx === 0 && field.required && !hasCheckedMulti(field.name) && !(localDraft.other[field.name]?.enabled && localDraft.other[field.name]?.text.trim())
														: field.required && !localDraft.data[field.name] && !localDraft.other[field.name]?.enabled,
													recommended: form.recommended?.[field.name] === opt.value,
													label: opt.label,
													// Stesso ordine dei tasti 1-9 di handleKeyDown: solo opzioni attive
													hint: opt.disabled ? 0 : field.options.slice(0, optIdx).filter(o => !o.disabled).length + 1
												})}
											{/each}
											{#if field.other}
												{@render choiceControl(field, {
													value: '__other__',
													other: true,
													checked: localDraft.other[field.name]?.enabled ?? false,
													disabled: false,
													required: !field.multi && field.required && !localDraft.data[field.name] && !localDraft.other[field.name]?.enabled,
													recommended: false,
													label: null,
													hint: localDraft.other[field.name]?.enabled ? 0 : field.options.filter(o => !o.disabled).length + 1
												})}
											{/if}
										</div>
									{/if}
								{:else if field.kind === 'text'}
									{#if field.multiline}
										<textarea
											id={`f_${field.name}`}
											name={field.name}
											class="ui-input field-textarea"
											rows={field.rows || 3}
											placeholder={field.placeholder || ''}
											required={field.required}
											minlength={field.minLength}
											maxlength={field.maxLength}
											value={fieldText(field.name)}
											oninput={(e) => setTextValue(field.name, e.currentTarget.value)}
										></textarea>
									{:else if field.type === 'date'}
										<div class="picker-field" class:open={openName === field.name}>
											<input
												id={`f_${field.name}`}
												class="ui-input picker-face"
												readonly
												required={field.required}
												placeholder={m.ask_form_choose_date()}
												aria-haspopup="dialog"
												aria-expanded={openName === field.name}
												value={prettyDate(String(localDraft.data[field.name] ?? ''))}
												onclick={(e) => openPicker('date', field.name, e.currentTarget)}
												onkeydown={(e) => {
													if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
														e.preventDefault();
														e.stopPropagation();
														openPicker('date', field.name, e.currentTarget);
													}
												}}
											/>
											<span class="picker-icon" aria-hidden="true"><IconCalendar /></span>
										</div>
									{:else if field.type === 'range'}
										<Slider
											min={field.min ?? 0}
											max={field.max ?? 100}
											value={Number((localDraft.data[field.name] ?? field.value ?? '') === '' ? (field.min ?? 0) : (localDraft.data[field.name] ?? field.value))}
											ariaLabel={plain(field.label)}
											onChange={(value) => setTextValue(field.name, String(value))}
										/>
									{:else}
										<input
											id={`f_${field.name}`}
											type={field.type || 'text'}
											name={field.name}
											class="ui-input field-input"
											placeholder={field.placeholder || ''}
											required={field.required}
											min={field.min}
											max={field.max}
											minlength={field.minLength}
											maxlength={field.maxLength}
											pattern={field.pattern}
											value={fieldText(field.name)}
											oninput={(e) => setTextValue(field.name, e.currentTarget.value)}
										/>
									{/if}
								{/if}
							</div>
						{:else}
							{#if !(index >= 0 && !section.title.length && block.kind === 'text' && !block.heading && plain(block.spans).trim() === itemTitle(index).trim())}
								{@render contentBlock(block, `s${sIdx}-${bIdx}`)}
							{/if}
						{/if}
					{/each}
				</div>

				{#if targetField}
					<div class="question-tools">
						<button type="button" class="subtle" aria-pressed={doubt(targetField) !== undefined} onclick={() => toggleDoubt(index)}>
							<IconAsk aria-hidden="true" />
							{doubt(targetField) === undefined ? m.ask_flow_clarify() : m.ask_flow_answer()} <kbd>C</kbd>
						</button>
						{@render note(targetField)}
						{#if answer(index)}<button type="button" class="subtle clear" onclick={() => clear(index)}>{m.ask_flow_clear()}</button>{/if}
					</div>
				{/if}
			</section>
		{/each}
		{#if inDeck && !view.review}
			<div data-item={view.index} class="deck-wrap" tabindex="-1" role="group" aria-label={formTitle}
				ondragover={(e) => e.preventDefault()} ondrop={(e) => handleDropFiles(itemName(view.index), e)}
				onpaste={(e) => handlePasteFiles(itemName(view.index), e)}>
				<AskDeck {cards} index={cardIndex} draft={localDraft} folded={view.folded} {canUndo}
					onVote={vote} onGo={(i) => go(i + fields.length)} onUndo={undo}
					onClear={() => clear(view.index)} content={cardContent} {note} />
			</div>
		{:else if deck && !view.review && !phone}
			{#each cards as _, i}
				{@render summaryRow(fields.length + i)}
			{/each}
		{/if}
	</form>

	{#snippet note(targetField: string)}
		{@const ann = getAnnotation(targetField)}
		{@const noteOpen = isSectionNoteActive(targetField)}
		{@const sectionError = mediaErrors[targetField]}
					<div class="section-note-dock">
						<button
							type="button"
							class="ui-button ui-button-ghost ui-button-sm note-toggle-btn"
							onclick={() => toggleSectionNote(targetField)}
							aria-expanded={noteOpen}
						>
							{#if ann.note.trim() || ann.images.length > 0}
								<IconNote aria-hidden="true" />
								<span class="note-btn-text">
									{m.ask_form_notes_title()}
									{#if ann.images.length > 0}
										({ann.images.length})
									{/if}
								</span>
							{:else}
								<IconPencil aria-hidden="true" />
								<span class="note-btn-text">{m.ask_form_add_note_or_image()} <kbd>N</kbd></span>
							{/if}
						</button>

						{#if noteOpen}
							<div class="note-drawer">
								<div class="note-row">
									<textarea
										class="ui-input note-input note-textarea"
										rows="1"
										aria-label={m.ask_note_placeholder()}
										placeholder={m.ask_note_placeholder()}
										value={ann.note}
										oninput={(e) => setNoteText(targetField, e.currentTarget.value)}
									></textarea>

									{#if supportsImages}
										<input
											type="file"
											accept="image/png,image/jpeg,image/webp,image/gif"
											multiple
											class="sr-only note-file-input"
											tabindex="-1"
											aria-hidden="true"
											onchange={(e) => {
												const files = Array.from(e.currentTarget.files || []);
												if (files.length > 0) void handleFilesUpload(targetField, files);
												e.currentTarget.value = '';
											}}
										/>
										<button
											type="button"
											class="ui-button ui-button-ghost ui-button-sm note-attach-btn"
											onclick={openSectionFilePicker}
										>
											<IconAttach aria-hidden="true" />
											<span>{m.ask_attach_image()}</span>
										</button>
										{#if mediaPending > 0}
											<span class="prep-indicator text-shimmer">
												{m.ask_form_image_preparing()}
											</span>
										{/if}
									{/if}
								</div>

								{#if supportsImages && ann.images.length > 0}
									<div class="attach-thumbs-grid" role="list" aria-label={m.ask_images_aria()}>
										{#each ann.images as img, iIdx (iIdx)}
											<div role="listitem">
												<AttachmentThumb
													attachment={toAttachment(img, iIdx)}
													onRemove={() => removeImage(targetField, iIdx)}
													onOpen={() => (onOpenImage ?? hooks.openImage)(img.data, img.mimeType)}
												/>
												{#if total > 1}
													<select aria-label={m.ask_flow_move()} onchange={(e) => {
														moveImage(targetField, iIdx, e.currentTarget.value);
														e.currentTarget.value = '';
													}}>
														<option value="">{m.ask_flow_move()}</option>
														{#each indices as i}
															{#if itemName(i) !== targetField}<option value={itemName(i)}>{itemTitle(i)}</option>{/if}
														{/each}
													</select>
												{/if}
											</div>
										{/each}
									</div>
								{/if}

								{#if sectionError}
									<div class="section-error-banner" role="alert">
										<IconWarning aria-hidden="true" />
										<span class="error-msg">{sectionError}</span>
										<Tooltip text={m.ask_form_remove_error()}>
											<button
												type="button"
												class="error-dismiss-btn"
												onclick={() => clearFieldError(targetField)}
												aria-label={m.ask_form_remove_error()}
											>
												<IconClose />
											</button>
										</Tooltip>
									</div>
								{/if}
							</div>
						{/if}
					</div>
	{/snippet}

	{#if openField && openKind === 'select' && openField.kind === 'choice'}
		{@const entries = selectEntries(openField)}
		<div
			class="picker-pop"
			bind:this={popEl}
			role="listbox"
			aria-label={plain(openField.label)}
			tabindex="-1"
			onkeydown={(e) => {
				if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
					e.preventDefault();
					menuHi = (menuHi + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
				} else if (e.key === 'Enter') {
					e.preventDefault();
					const entry = entries[menuHi];
					if (entry && !entry.disabled && openField.kind === 'choice') pickSelect(openField, entry.value);
				} else if (e.key === 'Escape') {
					e.preventDefault();
					e.stopPropagation();
					closePicker();
				}
			}}
		>
			{#each entries as entry, index (entry.value)}
				<button
					type="button"
					class="picker-row"
					class:on={selectOn(openField, entry.value)}
					class:hi={index === menuHi}
					role="option"
					aria-selected={selectOn(openField, entry.value)}
					disabled={entry.disabled}
					onclick={() => {
						if (openField.kind === 'choice') pickSelect(openField, entry.value);
					}}
				>
					{#if openField.multi}
						<span class="choice-mark box" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.2 8.3 6.4 11.4 12.6 4.6" /></svg></span>
					{/if}
					<span class="picker-grow">{entry.label}</span>
					{#if form.current?.[openField.name] === entry.value}
						<span class="current">{m.ask_flow_current()}</span>
					{:else if form.recommended?.[openField.name] === entry.value}
						<span class="ask-rec">{m.chat_v2_ask_recommended()}</span>
					{/if}
					{#if !openField.multi && selectOn(openField, entry.value)}
						<IconCheck />
					{/if}
				</button>
			{/each}
		</div>
	{:else if openField && openKind === 'date' && openField.kind === 'text'}
		{@const today = isoOf(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())}
		{@const selected = String(localDraft.data[openField.name] ?? '')}
		<div class="picker-pop cal" bind:this={popEl} role="dialog" aria-label={plain(openField.label)} tabindex="-1">
			<div class="cal-head">
				<Tooltip text={m.ask_form_prev_month()}>
					<button type="button" class="cal-nav" aria-label={m.ask_form_prev_month()} onclick={() => shiftMonth(-1)}>
						<IconChevronLeft />
					</button>
				</Tooltip>
				<strong>{monthTitle(dateCursor.y, dateCursor.m)}</strong>
				<Tooltip text={m.ask_form_next_month()}>
					<button type="button" class="cal-nav" aria-label={m.ask_form_next_month()} onclick={() => shiftMonth(1)}>
						<IconChevronRight />
					</button>
				</Tooltip>
			</div>
			<div class="cal-grid">
				{#each weekdays as day, index (index)}
					<span class="cal-wd">{day}</span>
				{/each}
				{#each monthGrid(dateCursor.y, dateCursor.m) as cell (cell.iso + (cell.outside ? '-o' : ''))}
					<button
						type="button"
						class="cal-day"
						class:out={cell.outside}
						class:on={cell.iso === selected}
						class:today={cell.iso === today}
						aria-label={prettyDate(cell.iso)}
						aria-pressed={cell.iso === selected}
						onclick={() => {
							if (openField.kind === 'text') chooseDate(openField.name, cell.iso);
						}}
					>
						{cell.label}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	{#if hasMediaErrors}
		<div class="form-banner-error" role="alert">
			<IconWarning aria-hidden="true" />
			<span>{Object.values(mediaErrors)[0]}</span>
		</div>
	{/if}

	{#if doubts}<div class="notice">{m.ask_flow_boundary()}</div>{/if}
	{#if mediaPending}<div class="notice" role="status">{m.ask_form_image_preparing()}</div>{/if}
	<div class="guide">
		<span>{view.review ? m.ask_flow_review_keys() : inDeck ? m.ask_flow_card_keys() : m.ask_flow_keys()}</span>
		<button type="button" class="subtle" aria-expanded={help} onclick={() => help = !help}>{m.ask_flow_help()} <kbd>?</kbd></button>
		{#if help}<div class="key-list">{m.ask_flow_shortcuts()}</div>{/if}
	</div>
	<footer class="form-foot">
		{#if phone}
			{#if view.index > 0 || view.review}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => go(view.review ? view.index : view.index - 1)}>{m.ask_flow_back()}</button>
			{/if}
			{#if !view.review && view.index + 1 < total}
				<button type="button" class="ui-button ui-button-primary" disabled={isBlocked || !!issue(view.index)} onclick={() => go(view.index + 1)}>{m.chat_v2_ask_next()}</button>
			{:else}
				<button type="button" class="ui-button ui-button-primary" disabled={isBlocked} onclick={() => void handleSubmit()}>{m.chat_v2_ask_submit_one()}</button>
			{/if}
		{:else}
		<div class="foot-left">
			<button
				type="button"
				class="ui-button ui-button-secondary"
				disabled={isSubmitting}
				onclick={() => void onCancel()}
			>
				{m.ask_form_cancel()}
			</button>
			<button
				type="button"
				class="ui-button ui-button-ghost"
				disabled={isBlocked || !!doubts}
				onclick={() => void handleDelegate()}
				title={m.chat_v2_ask_decide_title()}
			>
				{m.chat_v2_ask_decide()}
			</button>
		</div>

		<div class="foot-right">
			{#if view.review && canUndo}
				<button type="button" class="subtle" onclick={undo}>{m.ask_deck_undo()}</button>
			{/if}
			{#if total}
				<button type="button" class="subtle" onclick={() => view.review ? go(view.index) : review()}>
					{view.review ? m.ask_flow_back() : m.ask_flow_review()}
				</button>
			{/if}
			{#if pending.length}
				<button type="button" class="ui-button ui-button-primary" onclick={() => go(next, view.review)}>
					{m.ask_flow_go({ n: next + 1 })}
				</button>
			{:else}
				<button type="button" class="ui-button ui-button-primary" disabled={isBlocked} onclick={() => void handleSubmit()}>
					<span>{m.ask_flow_send()}{answered ? ' · ' + m.ask_flow_count({ n: answered }) : ''}{doubts ? ' · ' + m.ask_flow_doubts({ n: doubts }) : ''}{skipped ? ' · ' + m.ask_flow_skips({ n: skipped }) : ''}</span>
					<kbd class="ui-kbd">{IS_MAC ? '⌘+↵' : 'Ctrl+↵'}</kbd>
				</button>
			{/if}
		</div>
		{/if}
	</footer>
	{/if}
</div>

<style>
	.ask-form-card {
		/* Tinte del prototipo 5D: fondo della scelta, bordo scelto, spunta e badge */
		--ask-wash: color-mix(in oklab, var(--brand) 10%, transparent);
		--ask-edge: color-mix(in oklab, var(--brand-ink) 45%, var(--line));
		--ask-tick: var(--bg-sunken);
		--ask-surface: color-mix(in oklab, var(--bg-raised) 95%, var(--ink));
		display: flex;
		flex-direction: column;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		box-shadow: var(--shadow-raise);
		color: var(--ink);
		min-width: 0;
		container-type: inline-size;
		max-height: min(72vh, 610px);
		transition: max-height var(--dur-slow) var(--ease-reveal);
	}
	.ask-form-card.expanded {
		max-height: min(85vh, 840px);
	}
	.ask-form-card.compact:not(.expanded) { max-height: min(75dvh, 540px); }
	.ask-form-card.phone {
		background: transparent;
		border: none;
		box-shadow: none;
		min-height: 0;
	}
	.phone .form-body { padding: 4px; }
	.phone .guide { display: none; }
	.phone .form-foot { padding: 6px 0; gap: 4px; background: transparent; }
	.phone .form-foot button, .phone .ask-opt { min-height: 44px; }
	.phone .form-foot .ui-button-primary { margin-left: auto; }
	.form-section[hidden] { display: none; }
	.form-section:not([hidden]), .summary-row, .note-drawer, .doubt-input, .key-list {
		animation: ask-open 190ms var(--ease-reveal);
	}
	@keyframes ask-open { from { opacity: .35; transform: translateY(4px); } }
	.rapid, .rapid-controls, .prompt, .summary-row, .summary-head, .guide, .question-tools {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.rapid { position: relative; flex-wrap: wrap; padding: 16px 20px; gap: 12px 20px; }
	.prompt, .opt-quick, .summary-head, .subtle {
		appearance: none;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		cursor: pointer;
		border-radius: var(--radius-md);
	}
	.prompt { flex: 1; text-align: left; font-size: 16px; font-weight: 550; padding: 8px 4px; overflow-wrap: anywhere; --icon-size: 16px; }
	.prompt small { display: block; color: var(--ink-muted); font-weight: 400; }
	.prompt::after { content: ''; position: absolute; inset: 0; border-radius: var(--radius-2xl); }
	.prompt:hover::after { background: color-mix(in oklab, var(--ink) 3%, transparent); }
	.rapid-extra { flex-basis: 100%; color: var(--ink-muted); font-size: var(--text-label); overflow-wrap: anywhere; }
	.rapid-controls button { position: relative; width: 84px; height: 44px; padding: 0; border-radius: 10px; font-size: 14px; font-weight: 550; }
	.opt-quick { border: 1px solid var(--line-strong); transition: background-color var(--dur-base), border-color var(--dur-base); }
	.opt-quick:hover, .summary-head:hover, .subtle:hover { background: var(--bg-hover); color: var(--ink); }
	.opt-quick[aria-pressed=true] {
		border-color: var(--brand-ink);
		background-color: var(--ask-wash);
		box-shadow: none;
	}
	.ask-opt.selected {
		border-color: var(--ask-edge);
		background-color: var(--ask-wash);
		box-shadow: none;
	}
	.opt-quick[aria-pressed=true]::after, .ask-opt.selected::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		pointer-events: none;
		background: radial-gradient(circle, var(--brand-ink) .7px, transparent .8px) 0 0 / 6px 6px,
			radial-gradient(circle, var(--brand-ink) .7px, transparent .8px) 3px 3px / 6px 6px;
		opacity: .105;
	}
	.summary-row { border-bottom: 1px solid var(--line); padding-bottom: 6px; }
	.summary-head { flex: 1; min-width: 0; padding: 7px 6px; text-align: left; --icon-size: 13px; }
	.summary-head > :global(svg) { flex: none; color: var(--ink-faint); }
	.summary-head:hover > :global(svg) { color: var(--brand-ink); }
	.serial { display: grid; place-items: center; flex: none; width: 21px; height: 21px; border-radius: 6px; background: var(--ask-surface); color: var(--ink-muted); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
	.serial.done { color: var(--brand-ink); background: var(--ask-wash); }
	.question-head { display: flex; align-items: center; gap: 12px; min-height: 32px; }
	.question-head .serial { background: var(--ink); color: var(--bg-sunken); }
	.question-head .section-title { flex: 1; min-width: 0; font-size: 16px; font-weight: 600; letter-spacing: -.02em; line-height: 1.35; overflow-wrap: anywhere; }
	/* Il contenuto si allinea al titolo, oltre il numero, come nel prototipo */
	.question-head:has(.serial) ~ * { margin-left: 33px; }
	@container (max-width: 500px) { .question-head:has(.serial) ~ * { margin-left: 0; } }
	.done, .current { color: var(--brand-ink); }
	.summary-body { flex: 1; min-width: 0; color: var(--ink-muted); font-size: var(--text-label); overflow-wrap: anywhere; }
	.summary-body strong { display: block; color: var(--ink); font-weight: 550; margin-bottom: 4px; }
	.summary-body img { display: inline-block; vertical-align: middle; object-fit: cover; border-radius: 6px; margin: 4px; }
	.excerpt { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; }
	.subtle, .progress, .notice, .guide, .current { font-size: var(--text-caption); }
	.subtle, .guide, .progress, .notice { color: var(--ink-muted); }
	.subtle { display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px; font-weight: 500; --icon-size: 14px; }
	.other-placeholder { opacity: .72; }
	.attention, .subtle[aria-pressed=true] { color: var(--brand-ink); }
	.guide, .notice { padding: 6px 16px; border-top: 1px solid var(--line); flex-wrap: wrap; justify-content: space-between; gap: 4px; }
	.key-list { flex-basis: 100%; line-height: 1.8; max-height: 100px; overflow: auto; }
	.guide kbd, .question-tools kbd { border: 1px solid var(--line-strong); border-radius: 4px; font: inherit; margin-left: 4px; padding: 0 4px; }
	.question-tools { flex-wrap: wrap; gap: 4px; margin-top: 2px; }
	.question-tools .clear { margin-left: auto; }
	/* Nota in riga con gli altri strumenti; il cassetto aperto va a capo a tutta larghezza */
	.question-tools .section-note-dock { display: contents; }
	.question-tools .note-drawer { flex-basis: 100%; order: 3; }
	.attach-thumbs-grid select { display: block; max-width: 145px; color: var(--ink); background: var(--bg-raised); }
	.deck-wrap { min-width: 0; }
	.deck-wrap .section-blocks { gap: 8px; padding-top: 12px; }
	.deck-wrap .section-blocks > :is(.block-heading, .block-text):first-child {
		font-size: 18px;
		font-weight: 600;
		line-height: 1.3;
		letter-spacing: -.015em;
		color: var(--ink);
	}
	.form-body:has(.deck-wrap) { padding: 0 12px; }
	.form-body:has(.summary-row) { gap: 6px; }
	@container (max-width: 600px) {
		.rapid { padding: 12px 16px 16px; }
		.prompt { flex-basis: 100%; justify-content: space-between; }
		.rapid-controls { width: 100%; }
		.rapid-controls button { flex: 1; min-width: 0; }
		.form-head { flex-wrap: wrap; }
		.head-actions { margin-left: auto; }
		.foot-right .ui-kbd { display: none; }
		.form-foot .foot-right .ui-button { white-space: normal; }
		.guide > span { display: none; }
	}
	@media (prefers-reduced-motion: reduce) {
		.ask-form-card, .ask-form-card * { animation: none !important; transition: none !important; }
	}

	.form-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}
	.head-icon {
		display: inline-flex;
		color: var(--ink-muted);
		--icon-size: 16px;
	}
	.head-title {
		margin: 0;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.head-actions {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.head-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		width: 26px;
		height: 26px;
		cursor: pointer;
		--icon-size: 14px;
		transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}
	.head-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.form-banner-error {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: var(--space-2) var(--space-4);
		background: color-mix(in oklab, var(--danger) 12%, transparent);
		color: var(--danger);
		font-size: var(--text-caption);
		border-bottom: 1px solid color-mix(in oklab, var(--danger) 25%, transparent);
		flex-shrink: 0;
		--icon-size: 14px;
	}

	.form-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-4);
		overflow-y: auto;
		overflow-x: hidden;
		min-height: 0;
		flex: 1;
	}

	.form-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
		transition: background var(--dur-fast) var(--ease-out);
	}
	.form-section:last-child {
		border-bottom: none;
		padding-bottom: 0;
	}

	.section-title {
		margin: 0;
		font-size: var(--text-chat);
		font-weight: 500;
		color: var(--ink);
		line-height: 1.45;
	}
	.section-blocks {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.block-heading {
		margin: var(--space-1) 0;
		font-size: var(--text-body);
		font-weight: 600;
		color: var(--ink);
	}
	.block-text {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--ink-muted);
		max-width: 68ch;
	}
	.block-rec {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-top: 8px;
	}
	.block-rec-kicker {
		margin: 0;
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-faint);
	}
	.block-rec p {
		margin: 0;
		font-size: var(--text-chat);
		font-weight: 500;
		line-height: 1.45;
		color: var(--ink);
		max-width: 62ch;
	}
	.block-list {
		margin: 0;
		padding-left: 20px;
		font-size: var(--text-body);
		line-height: 1.45;
		color: var(--ink);
	}
	.block-pre {
		margin: 0;
		padding: 8px 12px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		overflow-x: auto;
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink);
	}
	.block-table-wrapper {
		overflow-x: auto;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
	}
	.block-table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-body);
		text-align: left;
	}
	.block-table th,
	.block-table td {
		padding: 6px 10px;
		border-bottom: 1px solid var(--line);
	}
	.block-table th {
		background: color-mix(in oklab, var(--bg-sunken) 80%, transparent);
		font-weight: 600;
		color: var(--ink);
	}
	.block-image-wrap {
		border-radius: var(--radius-md);
		overflow: hidden;
		border: 1px solid var(--line);
		max-width: 100%;
		display: inline-flex;
	}
	.block-image {
		max-width: 100%;
		max-height: 320px;
		object-fit: contain;
		display: block;
	}
	.block-media-error {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		background: color-mix(in oklab, var(--danger) 10%, transparent);
		border-radius: var(--radius-sm);
		color: var(--danger);
		font-size: var(--text-caption);
		--icon-size: 14px;
	}
	.block-svg-wrap {
		display: flex;
		justify-content: center;
		padding: 8px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		max-width: 100%;
		overflow: hidden;
	}
	.block-svg-img {
		max-width: 100%;
		height: auto;
		display: block;
	}
	.block-mermaid {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: 8px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		max-width: 100%;
		overflow: hidden;
	}
	.block-mermaid-error {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--danger);
	}
	.block-mermaid-source {
		background: var(--bg-raised);
	}

	.field-item {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 4px;
	}
	.field-label {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}
	.range-value {
		margin-left: auto;
		font-weight: 400;
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}
	.field-req {
		color: var(--danger);
		font-weight: 600;
	}

	.field-textarea {
		height: auto;
		padding: var(--space-1) var(--space-2);
		resize: vertical;
		min-height: 64px;
	}

	/* Opzione come nel prototipo 5D; sovrascrive solo qui lo stile globale di `.ask-opt` */
	.ask-opt {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		align-items: center;
		gap: 11px;
		min-height: 44px;
		padding: 10px 12px;
		border-radius: 10px;
		background: color-mix(in oklab, var(--ink) 2%, transparent);
	}
	.ask-opt:not(.selected):hover {
		background: color-mix(in oklab, var(--ink) 5%, transparent);
		border-color: var(--line-strong);
	}
	.ask-opt :global(.ask-opt-label) { font-size: 13px; line-height: 20px; }
	.ask-opt .ask-rec { margin-left: auto; padding: 0 2px; border: 0; background: none; color: var(--ink-faint); font-weight: 400; font-size: var(--text-caption); }
	.ask-opt .current { margin-left: auto; font-weight: 550; }
	.opt-key {
		flex: none;
		min-width: 19px;
		padding: 0 4px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--bg-raised);
		color: var(--ink-muted);
		font: inherit;
		font-size: 11px;
		font-weight: 500;
		line-height: 16px;
		text-align: center;
	}
	.ask-opt:hover .opt-key { color: var(--ink); }
	.ask-opt:has(.choice-sr:focus-visible) {
		box-shadow: var(--focus-wash);
	}
	.ask-opt:has(.choice-sr:focus-visible) .opt-key { background: var(--brand-ink); border-color: transparent; color: var(--ask-tick); }
	.opt-quick:focus-visible, .subtle:focus-visible, .summary-head:focus-visible, .prompt:focus-visible {
		box-shadow: var(--focus-wash);
	}
	.ask-opt.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.choice-mark {
		width: 18px;
		height: 18px;
		flex: 0 0 18px;
		margin-top: 1px;
		display: grid;
		place-items: center;
		border: 1px solid var(--line-strong);
		background: var(--bg-sunken);
		transition: background-color var(--dur-base) var(--ease-out), border-color var(--dur-base) var(--ease-out);
		background-image: radial-gradient(circle, var(--brand-ink) 69%, transparent 71%);
		background-position: center;
		background-repeat: no-repeat;
		background-size: 0 0;
		transition-property: background-size, border-color;
	}
	.choice-mark.ring { border-radius: 7px; }
	.choice-mark.box { border-radius: 5px; }
	.ask-opt:not(.selected):is(:hover, :has(:focus-visible)) .choice-mark { border-color: var(--brand-ink); }
	.ask-opt:has(.choice-sr:checked) .choice-mark,
	.picker-row.on .choice-mark {
		background-size: 150% 150%;
		border-color: var(--brand-ink);
	}
	.choice-mark svg { width: 13px; height: 13px; color: var(--ask-tick); }
	.choice-mark path {
		fill: none;
		stroke: currentColor;
		stroke-width: 2.4;
		stroke-linecap: round;
		stroke-linejoin: round;
		stroke-dasharray: 14;
		stroke-dashoffset: 14;
		transition: stroke-dashoffset var(--dur-base) var(--ease-out);
	}
	.ask-opt:has(.choice-sr:checked) .choice-mark path,
	.picker-row.on .choice-mark path { stroke-dashoffset: 0; }
	.ask-opt.writable { cursor: text; }
	.ask-opt.writable .choice-mark.box { cursor: pointer; }
	/* Mentre si scrive bastano la riga scelta e il cursore: nessun anello */
	.other-inline:focus-visible { outline: none; }
	.other-inline {
		width: 100%;
		border: 0;
		background: transparent;
		padding: 0;
		margin: 0;
		font: inherit;
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}
	.picker-field { position: relative; }
	.picker-face {
		width: 100%;
		height: 30px;
		padding-right: 28px;
	}
	.picker-face:read-only { cursor: pointer; }
	.picker-face:not(:read-only) { cursor: text; }
	.picker-icon {
		position: absolute;
		right: 8px;
		top: 0;
		height: 30px;
		display: grid;
		place-items: center;
		color: var(--ink-muted);
		pointer-events: none;
		--icon-size: 15px;
	}
	.picker-field :global(.tooltip-wrapper) {
		position: absolute;
		right: 1px;
		top: 0;
		height: 30px;
	}
	button.picker-icon {
		position: static;
		width: 28px;
		height: 30px;
		border: 0;
		background: transparent;
		padding: 0;
		cursor: pointer;
		pointer-events: auto;
	}
	.picker-field.open .picker-icon.chev { transform: rotate(180deg); }
	.picker-icon.chev { transition: transform var(--dur-base) var(--ease-out); }
	.picker-pop {
		position: fixed;
		z-index: var(--z-overlay);
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		padding: 4px;
		max-height: 280px;
		overflow: auto;
	}
	.picker-row {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 8px;
		text-align: left;
		border: 0;
		background: transparent;
		border-radius: var(--radius-md);
		padding: 7px 8px;
		font: inherit;
		font-size: var(--text-body);
		color: var(--ink);
		cursor: pointer;
	}
	.picker-row:hover,
	.picker-row.hi { background: var(--bg-hover); }
	.picker-row.on { background: var(--bg-active); }
	.picker-row:disabled { opacity: 0.5; cursor: not-allowed; }
	.picker-grow { flex: 1; min-width: 0; }
	.picker-row :global(svg) { --icon-size: 14px; }
	.cal { width: 280px; padding: 8px 8px 10px; }
	.cal-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 6px;
	}
	.cal-head strong { font-size: var(--text-body); font-weight: 600; }
	.cal-nav {
		width: 28px;
		height: 28px;
		display: grid;
		place-items: center;
		background: transparent;
		border: 0;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 14px;
	}
	.cal-nav:hover { background: var(--bg-hover); color: var(--ink); }
	.cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
	.cal-wd {
		height: 24px;
		display: grid;
		place-items: center;
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}
	.cal-day {
		height: 32px;
		border: 0;
		background: transparent;
		border-radius: var(--radius-md);
		font: inherit;
		font-size: var(--text-label);
		font-variant-numeric: tabular-nums;
		color: var(--ink);
		cursor: pointer;
	}
	.cal-day.out { color: var(--ink-faint); }
	.cal-day:hover:not(.on) { background: var(--bg-hover); }
	.cal-day.today:not(.on) { box-shadow: inset 0 0 0 1px var(--ink-faint); }
	.cal-day.on { background: var(--brand); color: var(--on-brand); font-weight: 600; }
	@media (prefers-reduced-motion: reduce) {
		.choice-mark,
		.choice-mark path,
		.picker-icon.chev { transition: none; }
	}

	.section-note-dock {
		margin-top: 4px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.note-toggle-btn {
		align-self: flex-start;
		--icon-size: 13px;
	}
	.note-drawer {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.note-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.note-input {
		flex: 1;
		min-width: 0;
	}
	.note-textarea {
		height: auto;
		min-height: 30px;
		max-height: 112px;
		padding: var(--space-1) var(--space-2);
		line-height: 1.45;
		resize: none;
		overflow-y: auto;
		field-sizing: content;
		scrollbar-gutter: stable;
	}
	.note-attach-btn {
		flex-shrink: 0;
		white-space: nowrap;
		--icon-size: 13px;
	}
	.prep-indicator {
		flex-shrink: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.attach-thumbs-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.section-error-banner {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		background: color-mix(in oklab, var(--danger) 12%, transparent);
		border: 1px solid color-mix(in oklab, var(--danger) 25%, transparent);
		border-radius: var(--radius-sm);
		color: var(--danger);
		font-size: var(--text-caption);
		--icon-size: 14px;
	}
	.section-error-banner .error-msg {
		flex: 1;
		min-width: 0;
	}
	.error-dismiss-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: transparent;
		border: none;
		color: var(--danger);
		cursor: pointer;
		padding: 2px;
		border-radius: var(--radius-sm);
		--icon-size: 12px;
	}
	.error-dismiss-btn:hover {
		background: color-mix(in oklab, var(--danger) 20%, transparent);
	}

	.form-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-4);
		border-top: 1px solid var(--line);
		background: color-mix(in oklab, var(--bg-raised) 92%, var(--bg-base));
		border-radius: 0 0 var(--radius-2xl) var(--radius-2xl);
		flex-shrink: 0;
	}
	.foot-left,
	.foot-right {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.foot-right {
		margin-left: auto;
	}
	.form-foot .ui-button {
		white-space: nowrap;
	}
	.form-foot .ui-button-primary .ui-kbd {
		color: inherit;
		border-color: currentColor;
		opacity: 0.7;
	}

	/* Dentro la sagoma del composer il modulo sostituisce l'editor: niente
	   carta su carta; il piede resta ancorato al raggio del riquadro. */
	:global(.composer-shell) .ask-form-card {
		background: transparent;
		border: 0;
		border-radius: inherit;
		box-shadow: none;
	}
	:global(.composer-shell) .ask-form-card .form-foot {
		background: transparent;
		border-radius: 0 0 calc(var(--radius-2xl) - 1px) calc(var(--radius-2xl) - 1px);
	}
</style>
