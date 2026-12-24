// Stato e azioni dell'editor foto del composer (CMP-045..048).
//
// Vive fuori dai componenti perche' la colonna editor puo' essere smontata e
// rimontata senza perdere la sessione aperta; il composer resta usable e la
// bozza del messaggio non viene toccata. La chiusura su cambio progetto/corsia
// passa da `close()`, che azzera sessione, callback e caricamenti in corso.

import type { ImageContent } from './wire';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';
import {
	FULL_RECT,
	MIN_CROP_SIZE,
	clampAnnotationToBounds,
	formatPhotoMention,
	intersectRects,
	isAnnotationVisibleInCrop,
	isBlackoutAnnotation,
	isNumberedAnnotation,
	isUsableShape,
	moveAnnotation,
	orderedLegend,
	photoMentionNumbersFor,
	remapAnnotationsToCrop,
	serializeAnnotations,
	type NormRect,
	type PhotoAnnotation,
	type PhotoTool
} from './photoEditorModel.ts';
import {
	dataUrlByteSize,
	loadPhotoImage,
	renderPhotoBase,
	renderPhotoFlat,
	type RenderedPhoto
} from './photoEditorRender.ts';
import { prepareImageDataUrl } from './images.ts';

export type PhotoEditorStatus = 'idle' | 'loading' | 'ready' | 'error';
export type PhotoEditorErrorCode = 'unreadable' | 'unsupported' | 'canvas' | 'cancel' | 'save' | null;

export interface PhotoHistorySnapshot {
	crop: NormRect;
	annotations: PhotoAnnotation[];
	nextN: number;
	redacted: boolean;
}

export interface PhotoEditSession {
	attachment: ComposerAttachment;
	sourceDataUrl: string;
	width: number;
	height: number;
	crop: NormRect;
	annotations: PhotoAnnotation[];
	nextN: number;
	/** Almeno una censura e' stata confermata: la copia non porta piu' il percorso sorgente. */
	redacted: boolean;
	history: PhotoHistorySnapshot[];
	seq: number;
}

export interface PhotoDesignHandoff {
	attachment: {
		id: string | number;
		name: string;
		width: number;
		height: number;
		mimeType: string;
	};
	/** PNG con ritaglio e censure gia' bruciati nei pixel. */
	image: {
		dataUrl: string;
		width: number;
		height: number;
	};
	/** Punti, aree e altri oggetti in coordinate normalizzate 0..1 dell'immagine. */
	annotations: PhotoAnnotation[];
	mentions: string[];
}

export interface PhotoDesignBridge {
	openPhoto(handoff: PhotoDesignHandoff): void | Promise<void>;
}

export interface EditPhotoOptions {
	/** Testo corrente del composer, per evidenziare i richiami gia' scritti. */
	getComposerText?: () => string;
}

const MAX_HISTORY = 30;
export const MAX_PHOTO_HISTORY = MAX_HISTORY;

let designBridge: PhotoDesignBridge | null = null;

function attachmentSource(attachment: ComposerAttachment): string {
	if (attachment.url) return attachment.url;
	if (attachment.base64) {
		return `data:${attachment.mimeType || 'image/png'};base64,${attachment.base64}`;
	}
	return '';
}

function cloneHistoryValue<T>(value: T): T {
	return structuredClone($state.snapshot(value) as T);
}

function withoutSourcePath(attachment: ComposerAttachment): ComposerAttachment {
	const next = { ...attachment } as Record<string, unknown>;
	delete next.path;
	return next as unknown as ComposerAttachment;
}

export function buildUpdatedPhotoAttachment(
	original: ComposerAttachment,
	image: ImageContent,
	redacted: boolean
): ComposerAttachment {
	const base = redacted ? withoutSourcePath(original) : original;
	const url = `data:${image.mimeType};base64,${image.data}`;
	return {
		...base,
		kind: 'image',
		mimeType: image.mimeType,
		url,
		base64: image.data,
		size: dataUrlByteSize(url)
	};
}

export class PhotoEditorController {
	/** Vero finche' la colonna editor mostra la foto (anche durante il caricamento). */
	active = $state(false);
	status = $state<PhotoEditorStatus>('idle');
	session = $state<PhotoEditSession | null>(null);
	tool = $state<PhotoTool>('point');
	preview = $state(false);
	saving = $state(false);
	error = $state<PhotoEditorErrorCode>(null);
	/** Numero del punto/area evidenziato, anche dal composer (CMP-048). */
	highlighted = $state<number | null>(null);
	/** Utile per mostrare la semantica dei richiami in composer con lo stato del punto. */
	composerText = $state('');
	lastMention = $state<string | null>(null);
	designAvailable = $state(false);
	revision = $state(0);

	private opToken = 0;
	private onSaveCb: ((updated: ComposerAttachment) => void) | null = null;
	private onMentionCb: ((text: string) => void) | null = null;
	private getComposerTextCb: (() => string) | null = null;

	private touch(): void {
		this.revision += 1;
	}

	private get currentSession(): PhotoEditSession | null {
		return this.session as PhotoEditSession | null;
	}

	/** Apre una foto nella colonna editor; ignorata se l'allegato non e' un'immagine. */
	async editPhoto(
		attachment: ComposerAttachment,
		onSave: (updated: ComposerAttachment) => void,
		onMention: (text: string) => void,
		options?: EditPhotoOptions
	): Promise<void> {
		if (attachment.kind !== 'image') return;
		// Riapertura dello stesso allegato mentre la sessione e' ancora viva:
		// si aggiornano solo i callback, senza buttare annotazioni e ritaglio.
		const current = this.currentSession;
		if (
			this.active &&
			current &&
			current.attachment.id === attachment.id &&
			current.attachment.url === attachment.url
		) {
			this.onSaveCb = onSave;
			this.onMentionCb = onMention;
			this.getComposerTextCb = options?.getComposerText ?? null;
			if (this.getComposerTextCb) this.composerText = this.getComposerTextCb() ?? '';
			return;
		}
		const token = ++this.opToken;
		this.active = true;
		this.status = 'loading';
		this.error = null;
		this.preview = false;
		this.saving = false;
		this.highlighted = null;
		this.lastMention = null;
		this.session = null;
		this.tool = 'point';
		this.onSaveCb = onSave;
		this.onMentionCb = onMention;
		this.getComposerTextCb = options?.getComposerText ?? null;
		this.composerText = options?.getComposerText?.() ?? '';
		const src = attachmentSource(attachment);
		if (!src) {
			this.status = 'error';
			this.error = 'unsupported';
			return;
		}
		try {
			const img = await loadPhotoImage(src);
			if (token !== this.opToken) return;
			if (!img.naturalWidth || !img.naturalHeight) {
				this.status = 'error';
				this.error = 'unreadable';
				return;
			}
			this.session = {
				attachment: { ...attachment },
				sourceDataUrl: src,
				width: img.naturalWidth,
				height: img.naturalHeight,
				crop: { ...FULL_RECT },
				annotations: [],
				nextN: 1,
				redacted: false,
				history: [],
				seq: 0
			};
			this.status = 'ready';
			this.touch();
		} catch {
			if (token !== this.opToken) return;
			this.status = 'error';
			this.error = 'unreadable';
		}
	}

	/** Chiude l'editor e libera sessione, callback e caricamenti in corso. */
	close(): void {
		this.opToken += 1;
		this.active = false;
		this.status = 'idle';
		this.session = null;
		this.preview = false;
		this.saving = false;
		this.error = null;
		this.highlighted = null;
		this.lastMention = null;
		this.composerText = '';
		this.onSaveCb = null;
		this.onMentionCb = null;
		this.getComposerTextCb = null;
		this.touch();
	}

	/** Alias esplicito per il cambio progetto/corsia. */
	reset(): void {
		this.close();
	}

	setTool(tool: PhotoTool): void {
		this.tool = tool;
		if (this.error === 'save' || this.error === 'canvas') this.error = null;
	}

	setPreview(open: boolean): void {
		this.preview = open;
		if (this.error === 'save' || this.error === 'canvas') this.error = null;
	}

	highlight(n: number | null): void {
		this.highlighted = n;
	}

	/** Il composer segnala il testo corrente: i richiami gia' presenti si mostrano in legenda. */
	syncComposerText(text: string): void {
		this.composerText = text;
	}

	refreshComposerText(): void {
		if (this.getComposerTextCb) this.composerText = this.getComposerTextCb() ?? '';
	}

	/** Primo numero libero da richiami ancora nel testo: un richiamo non cambia bersaglio. */
	private nextFreeNumber(start: number, mentioned: Set<number>): number {
		let n = Math.max(1, start);
		while (mentioned.has(n)) n += 1;
		return n;
	}

	private resetNextNumber(s: PhotoEditSession): void {
		if (s.annotations.some(isNumberedAnnotation)) return;
		// Si riparte da 1 solo quando nessuna menzione superstite lo reclama:
		// altrimenti il nuovo punto erediterebbe un riferimento gia' scritto.
		const mentioned = new Set(photoMentionNumbersFor(this.composerText, s.attachment.name));
		s.nextN = this.nextFreeNumber(1, mentioned);
	}

	pushHistory(): void {
		const s = this.currentSession;
		if (!s || this.saving) return;
		if (this.error === 'save' || this.error === 'canvas') this.error = null;
		const snapshot: PhotoHistorySnapshot = cloneHistoryValue({
			crop: s.crop,
			annotations: s.annotations,
			nextN: s.nextN,
			redacted: s.redacted
		});
		const next = [...s.history, snapshot];
		if (next.length > MAX_HISTORY) next.shift();
		s.history = next;
	}

	undo(): boolean {
		const s = this.currentSession;
		if (!s || this.saving || s.history.length === 0) return false;
		const snapshot = s.history[s.history.length - 1];
		s.history = s.history.slice(0, -1);
		s.crop = { ...snapshot.crop };
		s.annotations = snapshot.annotations.map((a) => ({ ...a }));
		s.nextN = snapshot.nextN;
		s.redacted = snapshot.redacted;
		this.touch();
		return true;
	}

	/** Crea un punto, area, freccia, nome, nota o censura; null se il tratto e' troppo piccolo. */
	addAnnotation(
		tool: Exclude<PhotoTool, 'crop'>,
		start: { x: number; y: number },
		end?: { x: number; y: number }
	): PhotoAnnotation | null {
		const s = this.currentSession;
		if (!s || this.saving) return null;
		const finish = end ?? start;
		const id = `photo-${Date.now().toString(36)}-${s.seq + 1}`;
		let shape: PhotoAnnotation;
		const numbered = tool === 'point' || tool === 'rect' || tool === 'ellipse';
		const mentioned = new Set(photoMentionNumbersFor(this.composerText, s.attachment.name));
		const n = numbered ? this.nextFreeNumber(s.nextN, mentioned) : s.nextN;
		if (tool === 'point') {
			shape = { id, kind: 'point', n, x: start.x, y: start.y, text: '' };
		} else if (tool === 'rect' || tool === 'ellipse' || tool === 'blackout') {
			const rect = {
				x: Math.min(start.x, finish.x),
				y: Math.min(start.y, finish.y),
				width: Math.abs(finish.x - start.x),
				height: Math.abs(finish.y - start.y)
			};
			shape =
				tool === 'blackout'
					? { id, kind: 'blackout', ...rect }
					: { id, kind: tool, n, ...rect, text: '' };
		} else if (tool === 'arrow') {
			shape = { id, kind: 'arrow', x1: start.x, y1: start.y, x2: finish.x, y2: finish.y, text: '' };
		} else if (tool === 'label') {
			shape = { id, kind: 'label', x: start.x, y: start.y, text: '' };
		} else {
			shape = { id, kind: 'note', x: start.x, y: start.y, text: '' };
		}
		shape = clampAnnotationToBounds(shape, s.crop);
		if (!isUsableShape(shape)) return null;
		this.pushHistory();
		s.seq += 1;
		if (numbered) s.nextN = n + 1;
		s.annotations = [...s.annotations, shape];
		this.touch();
		return shape;
	}

	replaceAnnotation(id: string, next: PhotoAnnotation): boolean {
		const s = this.currentSession;
		if (!s || this.saving) return false;
		let changed = false;
		s.annotations = s.annotations.map((a) => {
			if (a.id !== id) return a;
			changed = true;
			return next;
		});
		if (changed) this.touch();
		return changed;
	}

	updateAnnotationText(id: string, text: string): boolean {
		const s = this.currentSession;
		if (!s || this.saving) return false;
		let changed = false;
		s.annotations = s.annotations.map((a) => {
			if (a.id !== id || a.kind === 'blackout') return a;
			if (a.text === text) return a;
			changed = true;
			return { ...a, text };
		});
		if (changed) this.touch();
		return changed;
	}

	moveAnnotationById(id: string, dx: number, dy: number): boolean {
		const s = this.currentSession;
		if (!s || this.saving) return false;
		const current = s.annotations.find((a) => a.id === id);
		if (!current) return false;
		const moved = moveAnnotation(current, dx, dy, s.crop);
		return this.replaceAnnotation(id, moved);
	}

	removeAnnotation(id: string): boolean {
		const s = this.currentSession;
		if (!s || this.saving) return false;
		if (!s.annotations.some((a) => a.id === id)) return false;
		this.pushHistory();
		s.annotations = s.annotations.filter((a) => a.id !== id);
		this.resetNextNumber(s);
		this.highlighted = null;
		this.touch();
		return true;
	}

	/** Applica un ritaglio espresso in coordinate normalizzate della sorgente. */
	applyCrop(rect: NormRect): boolean {
		const s = this.currentSession;
		if (!s || this.saving) return false;
		const normalized = {
			x: Math.max(0, Math.min(rect.x, rect.x + rect.width)),
			y: Math.max(0, Math.min(rect.y, rect.y + rect.height)),
			width: Math.abs(rect.width),
			height: Math.abs(rect.height)
		};
		const clipped = intersectRects(s.crop, normalized);
		if (!clipped || clipped.width < MIN_CROP_SIZE || clipped.height < MIN_CROP_SIZE) return false;
		this.pushHistory();
		s.crop = clipped;
		// Le annotazioni completamente fuori dal ritaglio spariscono; l'undo
		// ripristina anche quelle perche' l'istantanea e' completa.
		s.annotations = s.annotations.filter((a) => isAnnotationVisibleInCrop(a, clipped));
		this.resetNextNumber(s);
		this.touch();
		return true;
	}

	/** Testo canonico del richiamo senza inserirlo (palette @, trascinamento). */
	mentionText(id: string): string | null {
		const s = this.currentSession;
		if (!s) return null;
		const annotation = s.annotations.find((a) => a.id === id);
		if (!annotation || !isNumberedAnnotation(annotation)) return null;
		return formatPhotoMention(s.attachment.name, annotation.n);
	}

	/** Punti e aree richiamabili dalla palette e dal dettato, in ordine di legenda. */
	mentionTargets(): Array<{
		id: string;
		n: number;
		kind: 'point' | 'rect' | 'ellipse';
		text: string;
		wire: string;
	}> {
		const s = this.currentSession;
		if (!s) return [];
		return orderedLegend(s.annotations)
			.filter(isNumberedAnnotation)
			.map((a) => ({
				id: a.id,
				n: a.n,
				kind: a.kind,
				text: a.text.trim(),
				wire: formatPhotoMention(s.attachment.name, a.n)
			}));
	}

	/** Inserisce nel composer il richiamo alla nota numerata. */
	mentionAnnotation(id: string): string | null {
		const text = this.mentionText(id);
		if (!text) return null;
		const s = this.currentSession;
		const annotation = s?.annotations.find((a) => a.id === id);
		if (!annotation || !isNumberedAnnotation(annotation)) return null;
		this.highlighted = annotation.n;
		this.lastMention = text;
		this.onMentionCb?.(text);
		return text;
	}

	/** Chiamato dal doppio clic del componente: richiamo + apertura nota. */
	mentionNumber(n: number): string | null {
		const s = this.currentSession;
		if (!s) return null;
		const annotation = s.annotations.find((a) => isNumberedAnnotation(a) && a.n === n);
		if (!annotation) return null;
		return this.mentionAnnotation(annotation.id);
	}

	legend(): PhotoAnnotation[] {
		return orderedLegend(this.currentSession?.annotations ?? []);
	}

	/**
	 * Salva la copia definitiva: brucia ritaglio e censure nella base, poi
	 * appiattisce le annotazioni in un'immagine senza metadati originali. La sessione
	 * resta aperta con base pulita e annotazioni ancora modificabili; le censure
	 * non tornano piu' un livello rimovibile.
	 */
	async save(): Promise<ComposerAttachment | null> {
		const s = this.currentSession;
		if (!s || this.saving) return null;
		const token = this.opToken;
		const cb = this.onSaveCb;
		this.saving = true;
		this.error = null;
		// Istantanea unica: il disegno e' asincrono e il risultato deve
		// corrispondere a cio' che l'utente vedeva al momento di Applica.
		const snapshot = {
			sourceDataUrl: s.sourceDataUrl,
			width: s.width,
			height: s.height,
			crop: { ...s.crop },
			annotations: s.annotations.map((a) => ({ ...a })),
			redacted: s.redacted,
			attachment: { ...s.attachment }
		};
		try {
			const source = {
				src: snapshot.sourceDataUrl,
				width: snapshot.width,
				height: snapshot.height
			};
			const base = await renderPhotoBase(source, snapshot.crop, snapshot.annotations);
			if (token !== this.opToken || !this.session) return null;
			const remapped = remapAnnotationsToCrop(
				snapshot.annotations.filter((a) => a.kind !== 'blackout'),
				snapshot.crop
			);
			const flat = await renderPhotoFlat(
				{ src: base.dataUrl, width: base.width, height: base.height },
				FULL_RECT,
				remapped
			);
			if (token !== this.opToken || !this.session) return null;
			// La copia da inviare deve stare nello stesso tetto dimensionale e
			// base64 di ogni altro allegato, o supera il frame RPC del prompt.
			const prepared = await prepareImageDataUrl(flat.dataUrl);
			if (token !== this.opToken || !this.session) return null;
			if (!('data' in prepared)) {
				this.error = 'save';
				return null;
			}
			const redacted = snapshot.redacted || snapshot.annotations.some(isBlackoutAnnotation);
			s.sourceDataUrl = base.dataUrl;
			s.width = base.width;
			s.height = base.height;
			s.crop = { ...FULL_RECT };
			s.annotations = remapped;
			s.redacted = redacted;
			s.history = [];
			const updated: ComposerAttachment = {
				...buildUpdatedPhotoAttachment(snapshot.attachment, prepared, redacted),
				photoNotes: remapped.map((annotation) => ({ ...annotation }))
			};
			s.attachment = updated;
			this.resetNextNumber(s);
			this.touch();
			cb?.(updated);
			return updated;
		} catch {
			if (token === this.opToken) this.error = 'save';
			return null;
		} finally {
			if (token === this.opToken) this.saving = false;
		}
	}

	/** Passaggio esplicito alla lavagna Studio Design, se un bridge e' registrato. */
	async openInDesign(): Promise<boolean> {
		const bridge = designBridge;
		const s = this.currentSession;
		if (!bridge || !s || this.saving) return false;
		try {
			const base = await renderPhotoBase(
				{ src: s.sourceDataUrl, width: s.width, height: s.height },
				s.crop,
				s.annotations
			);
			const annotations = remapAnnotationsToCrop(
				s.annotations.filter((a) => a.kind !== 'blackout'),
				s.crop
			);
			const mentions = annotations
				.filter(isNumberedAnnotation)
				.map((a) => formatPhotoMention(s.attachment.name, a.n));
			await bridge.openPhoto({
				attachment: {
					id: s.attachment.id,
					name: s.attachment.name,
					width: base.width,
					height: base.height,
					mimeType: 'image/png'
				},
				image: { dataUrl: base.dataUrl, width: base.width, height: base.height },
				annotations: serializeAnnotations(annotations),
				mentions
			});
			return true;
		} catch {
			this.error = 'canvas';
			return false;
		}
	}
}

export const photoEditor = new PhotoEditorController();

/** Funzione sciolta per il componente che apre dal badge della foto. */
export function editPhoto(
	attachment: ComposerAttachment,
	onSave: (updated: ComposerAttachment) => void,
	onMention: (text: string) => void,
	options?: EditPhotoOptions
): Promise<void> {
	return photoEditor.editPhoto(attachment, onSave, onMention, options);
}

/** Registra la lavagna Studio Design quando esiste; senza bridge il pulsante resta spento. */
export function registerPhotoDesignBridge(bridge: PhotoDesignBridge | null): () => void {
	designBridge = bridge;
	photoEditor.designAvailable = bridge !== null;
	return () => {
		if (designBridge === bridge) {
			designBridge = null;
			photoEditor.designAvailable = false;
		}
	};
}

/** Anteprima della copia definitiva senza toccare la sessione. */
export async function renderPhotoPreview(): Promise<RenderedPhoto | null> {
	const s = photoEditor.session;
	if (!s) return null;
	return renderPhotoFlat(
		{ src: s.sourceDataUrl, width: s.width, height: s.height },
		s.crop,
		s.annotations
	);
}

// Helper di riconoscimento per composer, palette @ e dettato.
export {
	findPhotoMentions,
	findSpokenPhotoReferences,
	hasPhotoMention,
	photoMentionNumbersFor
} from './photoEditorModel.ts';
export { formatPhotoMention };
