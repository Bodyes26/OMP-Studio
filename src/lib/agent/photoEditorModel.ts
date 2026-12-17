// Modello puro delle annotazioni sulle foto del composer (CMP-045..048).
//
// Le coordinate sono normalizzate 0..1 rispetto all'immagine sorgente: cosi'
// restano valide quando l'editor viene mostrato in colonne strette o larghe e
// quando si ritaglia. Le aree riusano `LabRect` del Laboratorio (S62) per non
// duplicare il tipo dei riquadri; il layout della futura lavagna Design (S12)
// resta libero di consumare questi oggetti serializzabili.

import type { LabRect } from '#lib/lab/visualNotes.ts';

export interface NormRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Riquadro normalizzato compatibile con il tipo del Laboratorio. */
export type PhotoRect = LabRect;

export const FULL_RECT: NormRect = { x: 0, y: 0, width: 1, height: 1 };
export const MIN_SHAPE_SIZE = 0.004;
export const MIN_CROP_SIZE = 0.02;

export type PhotoTool = 'point' | 'rect' | 'ellipse' | 'arrow' | 'label' | 'note' | 'blackout' | 'crop';
export type PhotoAnnotationKind = 'point' | 'rect' | 'ellipse' | 'arrow' | 'label' | 'note' | 'blackout';

interface BaseAnnotation {
	id: string;
}

export interface PhotoPointAnnotation extends BaseAnnotation {
	kind: 'point';
	n: number;
	x: number;
	y: number;
	text: string;
}

export interface PhotoAreaAnnotation extends BaseAnnotation {
	kind: 'rect' | 'ellipse';
	n: number;
	x: number;
	y: number;
	width: number;
	height: number;
	text: string;
}

export interface PhotoArrowAnnotation extends BaseAnnotation {
	kind: 'arrow';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	text: string;
}

export interface PhotoLabelAnnotation extends BaseAnnotation {
	kind: 'label';
	x: number;
	y: number;
	text: string;
}

export interface PhotoNoteAnnotation extends BaseAnnotation {
	kind: 'note';
	x: number;
	y: number;
	text: string;
}

export interface PhotoBlackoutAnnotation extends BaseAnnotation {
	kind: 'blackout';
	x: number;
	y: number;
	width: number;
	height: number;
}

export type PhotoAnnotation =
	| PhotoPointAnnotation
	| PhotoAreaAnnotation
	| PhotoArrowAnnotation
	| PhotoLabelAnnotation
	| PhotoNoteAnnotation
	| PhotoBlackoutAnnotation;

export type NumberedAnnotation = PhotoPointAnnotation | PhotoAreaAnnotation;

export function isNumberedAnnotation(a: PhotoAnnotation): a is NumberedAnnotation {
	return a.kind === 'point' || a.kind === 'rect' || a.kind === 'ellipse';
}

export function isBlackoutAnnotation(a: PhotoAnnotation): a is PhotoBlackoutAnnotation {
	return a.kind === 'blackout';
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
	return clamp(value, 0, 1);
}

/** Rettangolo positivo da due angoli, limitato all'immagine. */
export function normalizeDragRect(
	x1: number,
	y1: number,
	x2: number,
	y2: number
): NormRect {
	const ax = clamp01(Math.min(x1, x2));
	const ay = clamp01(Math.min(y1, y2));
	const bx = clamp01(Math.max(x1, x2));
	const by = clamp01(Math.max(y1, y2));
	return { x: ax, y: ay, width: Math.max(0, bx - ax), height: Math.max(0, by - ay) };
}

export function clampPointToRect(x: number, y: number, bounds: NormRect): { x: number; y: number } {
	return {
		x: clamp(x, bounds.x, bounds.x + bounds.width),
		y: clamp(y, bounds.y, bounds.y + bounds.height)
	};
}

/** Interseca due rettangoli normalizzati; null se non si toccano. */
export function intersectRects(a: NormRect, b: NormRect): NormRect | null {
	const x1 = Math.max(a.x, b.x);
	const y1 = Math.max(a.y, b.y);
	const x2 = Math.min(a.x + a.width, b.x + b.width);
	const y2 = Math.min(a.y + a.height, b.y + b.height);
	if (x2 <= x1 || y2 <= y1) return null;
	return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function rectContainsPoint(rect: NormRect, x: number, y: number): boolean {
	return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
}

/** Limiti del riquadro di un'annotazione (per il ritaglio e per l'ordinamento). */
export function annotationBounds(a: PhotoAnnotation): NormRect {
	switch (a.kind) {
		case 'point':
		case 'label':
		case 'note':
			return { x: a.x, y: a.y, width: 0, height: 0 };
		case 'arrow':
			return normalizeDragRect(a.x1, a.y1, a.x2, a.y2);
		default:
			return { x: a.x, y: a.y, width: a.width, height: a.height };
	}
}

export function isAnnotationVisibleInCrop(a: PhotoAnnotation, crop: NormRect): boolean {
	if (a.kind === 'point' || a.kind === 'label' || a.kind === 'note') {
		return rectContainsPoint(crop, a.x, a.y);
	}
	const bounds = annotationBounds(a);
	return intersectRects(bounds, crop) !== null;
}

function remapCoord(v: number, start: number, size: number): number {
	return (v - start) / size;
}

/**
 * Riporta un'annotazione dal sistema sorgente a quello dell'immagine ritagliata.
 * Le parti fuori dal ritaglio vengono tagliate; cio' che non interseca sparisce
 * (l'annullamento ripristina lo stato precedente perche' le istantanee sono complete).
 */
export function remapAnnotationToCrop(a: PhotoAnnotation, crop: NormRect): PhotoAnnotation | null {
	if (crop.width <= 0 || crop.height <= 0) return null;
	const mx = (v: number) => clamp01(remapCoord(v, crop.x, crop.width));
	const my = (v: number) => clamp01(remapCoord(v, crop.y, crop.height));
	switch (a.kind) {
		case 'point':
		case 'label':
		case 'note': {
			if (!rectContainsPoint(crop, a.x, a.y)) return null;
			return { ...a, x: mx(a.x), y: my(a.y) };
		}
		case 'rect':
		case 'ellipse': {
			const x1 = mx(a.x);
			const y1 = my(a.y);
			const x2 = mx(a.x + a.width);
			const y2 = my(a.y + a.height);
			if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
			return { ...a, x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
		}
		case 'blackout': {
			const x1 = mx(a.x);
			const y1 = my(a.y);
			const x2 = mx(a.x + a.width);
			const y2 = my(a.y + a.height);
			if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
			return { ...a, x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
		}
		case 'arrow': {
			const bounds = normalizeDragRect(a.x1, a.y1, a.x2, a.y2);
			if (!intersectRects(bounds, crop)) return null;
			return { ...a, x1: mx(a.x1), y1: my(a.y1), x2: mx(a.x2), y2: my(a.y2) };
		}
	}
}

export function remapAnnotationsToCrop(
	annotations: readonly PhotoAnnotation[],
	crop: NormRect
): PhotoAnnotation[] {
	const out: PhotoAnnotation[] = [];
	for (const annotation of annotations) {
		const remapped = remapAnnotationToCrop(annotation, crop);
		if (remapped) out.push(remapped);
	}
	return out;
}

/** Sposta un'annotazione rimanendo nei limiti indicati (di solito il ritaglio corrente). */
export function moveAnnotation(
	a: PhotoAnnotation,
	dx: number,
	dy: number,
	bounds: NormRect = FULL_RECT
): PhotoAnnotation {
	switch (a.kind) {
		case 'point':
		case 'label':
		case 'note': {
			const next = clampPointToRect(a.x + dx, a.y + dy, bounds);
			return { ...a, x: next.x, y: next.y };
		}
		case 'rect':
		case 'ellipse':
		case 'blackout': {
			const minX = bounds.x;
			const maxX = bounds.x + bounds.width - Math.min(a.width, bounds.width);
			const minY = bounds.y;
			const maxY = bounds.y + bounds.height - Math.min(a.height, bounds.height);
			const x = clamp(a.x + dx, minX, Math.max(minX, maxX));
			const y = clamp(a.y + dy, minY, Math.max(minY, maxY));
			return { ...a, x, y };
		}
		case 'arrow': {
			// Si limita lo spostamento, non i singoli estremi: altrimenti la
			// freccia trascinata contro il bordo si accorcia fino a sparire.
			const left = Math.min(a.x1, a.x2);
			const right = Math.max(a.x1, a.x2);
			const top = Math.min(a.y1, a.y2);
			const bottom = Math.max(a.y1, a.y2);
			const mx = clamp(dx, bounds.x - left, Math.max(bounds.x - left, bounds.x + bounds.width - right));
			const my = clamp(dy, bounds.y - top, Math.max(bounds.y - top, bounds.y + bounds.height - bottom));
			return { ...a, x1: a.x1 + mx, y1: a.y1 + my, x2: a.x2 + mx, y2: a.y2 + my };
		}
	}
}

/** Limita un'annotazione appena creata al ritaglio corrente. */
export function clampAnnotationToBounds(a: PhotoAnnotation, bounds: NormRect): PhotoAnnotation {
	switch (a.kind) {
		case 'point':
		case 'label':
		case 'note': {
			const p = clampPointToRect(a.x, a.y, bounds);
			return { ...a, x: p.x, y: p.y };
		}
		case 'rect':
		case 'ellipse':
		case 'blackout': {
			const clipped = intersectRects(a, bounds);
			if (clipped) return { ...a, ...clipped };
			return moveAnnotation(a, 0, 0, bounds);
		}
		case 'arrow': {
			const p1 = clampPointToRect(a.x1, a.y1, bounds);
			const p2 = clampPointToRect(a.x2, a.y2, bounds);
			return { ...a, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
		}
	}
}

export function isUsableShape(a: PhotoAnnotation): boolean {
	switch (a.kind) {
		case 'rect':
		case 'ellipse':
		case 'blackout':
			return a.width >= MIN_SHAPE_SIZE && a.height >= MIN_SHAPE_SIZE;
		case 'arrow':
			return Math.hypot(a.x2 - a.x1, a.y2 - a.y1) >= MIN_SHAPE_SIZE;
		case 'label':
		case 'note':
			return true;
		case 'point':
			return true;
	}
}

/** Legenda ordinata: prima i richiami numerati per numero, poi gli altri in ordine di creazione. */
export function orderedLegend(annotations: readonly PhotoAnnotation[]): PhotoAnnotation[] {
	const numbered = annotations.filter(isNumberedAnnotation).sort((a, b) => a.n - b.n);
	const others = annotations.filter((a) => !isNumberedAnnotation(a));
	return [...numbered, ...others];
}

export function maxAnnotationNumber(annotations: readonly PhotoAnnotation[]): number {
	let max = 0;
	for (const a of annotations) {
		if (isNumberedAnnotation(a) && a.n > max) max = a.n;
	}
	return max;
}

/** Testo da mandare al composer per un punto o un'area. */
export function formatPhotoMention(attachmentName: string, n: number): string {
	const safe = attachmentName.replace(/[\[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
	return safe ? `@foto[${safe}#${n}]` : `@foto[#${n}]`;
}

export interface PhotoMentionSpan {
	start: number;
	end: number;
	raw: string;
	name: string;
	n: number;
}

function mentionBoundary(text: string, index: number): boolean {
	if (index <= 0) return true;
	return !/[A-Za-z0-9_@]/.test(text[index - 1]);
}

function samePhotoName(spanName: string, attachmentName: string): boolean {
	if (!attachmentName.trim()) return true;
	const safe = attachmentName.replace(/[\[\]\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
	return spanName.trim().toLowerCase() === safe.toLowerCase();
}

/** Tutte le menzioni `@foto[nome#n]` del testo. */
export function findPhotoMentions(text: string): PhotoMentionSpan[] {
	const re = /@foto\[([^\]\r\n]*)#(\d+)\]/g;
	const spans: PhotoMentionSpan[] = [];
	let match: RegExpExecArray | null;
	while ((match = re.exec(text)) !== null) {
		const start = match.index;
		if (!mentionBoundary(text, start)) continue;
		const n = Number(match[2]);
		if (!Number.isInteger(n) || n < 1) continue;
		spans.push({
			start,
			end: start + match[0].length,
			raw: match[0],
			name: match[1].trim(),
			n
		});
	}
	return spans;
}

export function photoMentionNumbersFor(text: string, attachmentName: string): number[] {
	const numbers = new Set<number>();
	for (const span of findPhotoMentions(text)) {
		if (samePhotoName(span.name, attachmentName)) numbers.add(span.n);
	}
	return [...numbers].sort((a, b) => a - b);
}

export function hasPhotoMention(text: string, attachmentName: string, n: number): boolean {
	return photoMentionNumbersFor(text, attachmentName).includes(n);
}

/** Riferimenti pronunciati o scritti in chiaro: «punto 2», «area 1», «ellisse 3». */
export interface SpokenPhotoReference {
	start: number;
	end: number;
	raw: string;
	n: number;
	kind: 'point' | 'area';
}

export function findSpokenPhotoReferences(text: string): SpokenPhotoReference[] {
	const re = /\b(?:punto|punti|area|aree|riquadro|riquadri|ellisse|ellissi|point|box|ellipse)s?\s*(?:numero\s*)?(\d+)\b/gi;
	const out: SpokenPhotoReference[] = [];
	let match: RegExpExecArray | null;
	while ((match = re.exec(text)) !== null) {
		const n = Number(match[1]);
		if (!Number.isInteger(n) || n < 1) continue;
		const kind: 'point' | 'area' = /^punt|^point/i.test(match[0]) ? 'point' : 'area';
		out.push({ start: match.index, end: match.index + match[0].length, raw: match[0], n, kind });
	}
	return out;
}

/** Righe brevi per le note disegnate su SVG e canvas con lo stesso a capo. */
export function wrapTextLines(text: string, maxChars = 32): string[] {
	const normalized = text.replace(/\r\n?/g, '\n').trimEnd();
	if (!normalized) return [];
	const lines: string[] = [];
	for (const rawLine of normalized.split('\n')) {
		if (!rawLine) {
			lines.push('');
			continue;
		}
		let rest = rawLine;
		while (rest.length > maxChars) {
			let cut = rest.lastIndexOf(' ', maxChars);
			if (cut <= 0) cut = maxChars;
			lines.push(rest.slice(0, cut).trimEnd());
			rest = rest.slice(cut).trimStart();
		}
		if (rest.length > 0) lines.push(rest);
	}
	return lines;
}

/** Oggetti serializzabili condivisi con Laboratorio (S62) e futura lavagna Design (S12). */
export function serializeAnnotations(annotations: readonly PhotoAnnotation[]): PhotoAnnotation[] {
	return annotations.map((a) => ({ ...a }));
}

export interface PhotoNoteLabels {
	point: string;
	rect: string;
	ellipse: string;
	arrow: string;
	label: string;
	note: string;
	blackout: string;
	noNote: string;
}

/** Blocco testuale delle annotazioni per l'agente, in coda al prompt se richiesto. */
export function formatPhotoNotesBlock(
	attachmentName: string,
	annotations: readonly PhotoAnnotation[],
	labels: PhotoNoteLabels
): string {
	const ordered = orderedLegend(annotations).filter((a) => a.kind !== 'blackout');
	if (ordered.length === 0) return '';
	const name = attachmentName.replace(/"/g, '\\"');
	const lines = [`<photo-notes image="${name}">`];
	for (const a of ordered) {
		let kindLabel: string;
		let text = '';
		if (a.kind === 'point') {
			kindLabel = labels.point;
			text = a.text.trim();
			lines.push(`[${a.n}] ${kindLabel} @ ${Math.round(a.x * 100)}%,${Math.round(a.y * 100)}% — ${text || labels.noNote}`);
		} else if (a.kind === 'rect' || a.kind === 'ellipse') {
			kindLabel = a.kind === 'rect' ? labels.rect : labels.ellipse;
			text = a.text.trim();
			lines.push(
				`[${a.n}] ${kindLabel} @ ${Math.round(a.x * 100)}%,${Math.round(a.y * 100)}% ${Math.round(a.width * 100)}%×${Math.round(a.height * 100)}% — ${text || labels.noNote}`
			);
		} else if (a.kind === 'arrow') {
			kindLabel = labels.arrow;
			text = a.text.trim();
			lines.push(
				`${kindLabel} @ ${Math.round(a.x1 * 100)}%,${Math.round(a.y1 * 100)}% → ${Math.round(a.x2 * 100)}%,${Math.round(a.y2 * 100)}% — ${text || labels.noNote}`
			);
		} else if (a.kind === 'label') {
			kindLabel = labels.label;
			lines.push(`${kindLabel} @ ${Math.round(a.x * 100)}%,${Math.round(a.y * 100)}% — ${a.text.trim() || labels.noNote}`);
		} else {
			kindLabel = labels.note;
			lines.push(`${kindLabel} @ ${Math.round(a.x * 100)}%,${Math.round(a.y * 100)}% — ${a.text.trim() || labels.noNote}`);
		}
	}
	lines.push('</photo-notes>');
	return lines.join('\n');
}
