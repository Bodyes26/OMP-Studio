// Pittura su canvas della copia definitiva della foto annotata (CMP-047).
//
// Il canvas reinventa un PNG pulito: i pixel sotto la censura vengono
// sostituiti da nero opaco e il nuovo file non eredita i metadati originali
// (EXIF, profili, chunk vari). La geometria e' quella di `photoEditorModel`.

import {
	clamp01,
	normalizeDragRect,
	wrapTextLines,
	type NormRect,
	type PhotoAnnotation,
	type PhotoBlackoutAnnotation
} from './photoEditorModel.ts';

export interface PhotoRasterSource {
	src: string;
	width: number;
	height: number;
}

export interface RenderedPhoto {
	dataUrl: string;
	width: number;
	height: number;
}

const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Inter, sans-serif';
const CARD_BG = 'rgba(16, 16, 16, 0.88)';
const CARD_INK = '#ffffff';
const BLACKOUT_FILL = '#000000';

interface PaintColors {
	mark: string;
	onMark: string;
	sunken: string;
}

// Il tema vive in CSS: lo leggiamo solo quando si dipinge davvero, cosi' i
// test Node del modello non importano i moduli Vite del tema.
async function resolvePaintColors(): Promise<PaintColors> {
	try {
		const { tokenHex } = await import('#lib/theme.ts');
		return {
			mark: tokenHex('--brand'),
			onMark: tokenHex('--on-brand'),
			sunken: tokenHex('--bg-sunken')
		};
	} catch {
		return { mark: '#c2477c', onMark: '#ffffff', sunken: '#111111' };
	}
}

export function loadPhotoImage(src: string): Promise<HTMLImageElement> {
	const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
	const img = new Image();
	img.decoding = 'async';
	img.onload = () => resolve(img);
	img.onerror = () => reject(new Error('image_unreadable'));
	img.src = src;
	return promise;
}

export function dataUrlToBase64(dataUrl: string): string {
	const comma = dataUrl.indexOf(',');
	return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export function dataUrlByteSize(dataUrl: string): number {
	const comma = dataUrl.indexOf(',');
	const header = comma >= 0 ? dataUrl.slice(0, comma) : '';
	if (!header.startsWith('data:') || !header.includes(';base64')) {
		return comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
	}
	const b64 = dataUrl.slice(comma + 1);
	let padding = 0;
	if (b64.endsWith('==')) padding = 2;
	else if (b64.endsWith('=')) padding = 1;
	return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function outputSize(source: PhotoRasterSource, crop: NormRect): { width: number; height: number } {
	const width = Math.max(1, Math.round(clamp01(crop.width) * source.width));
	const height = Math.max(1, Math.round(clamp01(crop.height) * source.height));
	return { width, height };
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
	const radius = Math.max(0, Math.min(r, w / 2, h / 2));
	if (typeof ctx.roundRect === 'function') {
		ctx.beginPath();
		ctx.roundRect(x, y, w, h, radius);
		return;
	}
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + w - radius, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
	ctx.lineTo(x + w, y + h - radius);
	ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
	ctx.lineTo(x + radius, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.closePath();
}

function paintPoint(
	ctx: CanvasRenderingContext2D,
	a: Extract<PhotoAnnotation, { kind: 'point' }>,
	px: number,
	py: number,
	unit: number,
	mark: string,
	onMark: string,
	sunken: string
): void {
	const r = Math.max(7, unit * 0.022);
	ctx.save();
	ctx.beginPath();
	ctx.arc(px, py, r, 0, Math.PI * 2);
	ctx.fillStyle = mark;
	ctx.fill();
	ctx.lineWidth = Math.max(1.5, r * 0.2);
	ctx.strokeStyle = sunken;
	ctx.stroke();
	ctx.fillStyle = onMark;
	ctx.font = `700 ${r * 1.08}px ${FONT_STACK}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(String(a.n), px, py + r * 0.04);
	ctx.restore();
}

function paintArea(
	ctx: CanvasRenderingContext2D,
	a: Extract<PhotoAnnotation, { kind: 'rect' | 'ellipse' }>,
	x: number,
	y: number,
	w: number,
	h: number,
	unit: number,
	mark: string
): void {
	const stroke = Math.max(1.5, unit * 0.005);
	ctx.save();
	ctx.lineWidth = stroke;
	ctx.strokeStyle = mark;
	ctx.fillStyle = mark;
	ctx.globalAlpha = 0.08;
	if (a.kind === 'ellipse') {
		ctx.beginPath();
		ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.stroke();
	} else {
		ctx.fillRect(x, y, w, h);
		ctx.globalAlpha = 1;
		ctx.strokeRect(x, y, w, h);
	}
	ctx.restore();
}

function paintArrow(
	ctx: CanvasRenderingContext2D,
	a: Extract<PhotoAnnotation, { kind: 'arrow' }>,
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	unit: number,
	mark: string
): void {
	const stroke = Math.max(2, unit * 0.006);
	const head = Math.max(10, unit * 0.032);
	const angle = Math.atan2(y2 - y1, x2 - x1);
	ctx.save();
	ctx.strokeStyle = mark;
	ctx.fillStyle = mark;
	ctx.lineWidth = stroke;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.moveTo(x1, y1);
	ctx.lineTo(x2, y2);
	for (const offset of [-0.5, 0.5]) {
		ctx.moveTo(x2, y2);
		ctx.lineTo(x2 - head * Math.cos(angle + offset), y2 - head * Math.sin(angle + offset));
	}
	ctx.stroke();
	ctx.restore();
}

function paintCard(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	unit: number,
	maxChars: number
): void {
	const trimmed = text.trim();
	if (!trimmed) return;
	const fontSize = Math.max(11, unit * 0.02);
	const pad = fontSize * 0.5;
	const lineHeight = fontSize * 1.35;
	const lines = wrapTextLines(trimmed, maxChars);
	if (lines.length === 0) return;
	ctx.save();
	ctx.font = `500 ${fontSize}px ${FONT_STACK}`;
	let maxWidth = 0;
	for (const line of lines) {
		maxWidth = Math.max(maxWidth, ctx.measureText(line).width);
	}
	const boxW = maxWidth + pad * 2;
	const boxH = lines.length * lineHeight + pad * 2;
	ctx.fillStyle = CARD_BG;
	roundRectPath(ctx, x, y, boxW, boxH, Math.max(4, fontSize * 0.35));
	ctx.fill();
	ctx.fillStyle = CARD_INK;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'top';
	for (let i = 0; i < lines.length; i++) {
		ctx.fillText(lines[i], x + pad, y + pad + i * lineHeight + fontSize * 0.08);
	}
	ctx.restore();
}

function paintAnnotations(
	ctx: CanvasRenderingContext2D,
	annotations: readonly PhotoAnnotation[],
	crop: NormRect,
	width: number,
	height: number,
	onlyBlackout: boolean,
	colors: PaintColors
): void {
	const unit = Math.min(width, height);
	const { mark, onMark, sunken } = colors;
	const mapX = (norm: number) => ((norm - crop.x) / crop.width) * width;
	const mapY = (norm: number) => ((norm - crop.y) / crop.height) * height;
	const drawBlackouts = () => {
		for (const a of annotations) {
			if (a.kind !== 'blackout') continue;
			paintBlackout(ctx, a, mapX, mapY, width, height);
		}
	};
	drawBlackouts();
	if (onlyBlackout) return;
	for (const a of annotations) {
		if (a.kind === 'blackout') continue;
		switch (a.kind) {
			case 'point':
				paintPoint(ctx, a, mapX(a.x), mapY(a.y), unit, mark, onMark, sunken);
				break;
			case 'rect':
			case 'ellipse': {
				const x = mapX(a.x);
				const y = mapY(a.y);
				const w = (a.width / crop.width) * width;
				const h = (a.height / crop.height) * height;
				paintArea(ctx, a, x, y, w, h, unit, mark);
				break;
			}
			case 'arrow':
				paintArrow(ctx, a, mapX(a.x1), mapY(a.y1), mapX(a.x2), mapY(a.y2), unit, mark);
				break;
			case 'label':
				paintCard(ctx, a.text, mapX(a.x), mapY(a.y), unit, 26);
				break;
			case 'note':
				paintCard(ctx, a.text, mapX(a.x), mapY(a.y), unit, 36);
				break;
		}
	}
}

function paintBlackout(
	ctx: CanvasRenderingContext2D,
	a: PhotoBlackoutAnnotation,
	mapX: (n: number) => number,
	mapY: (n: number) => number,
	width: number,
	height: number
): void {
	const x1 = Math.max(0, mapX(a.x));
	const y1 = Math.max(0, mapY(a.y));
	const x2 = Math.min(width, mapX(a.x + a.width));
	const y2 = Math.min(height, mapY(a.y + a.height));
	const w = x2 - x1;
	const h = y2 - y1;
	if (w <= 0 || h <= 0) return;
	ctx.save();
	ctx.globalAlpha = 1;
	ctx.fillStyle = BLACKOUT_FILL;
	// Almeno i pixel interi coperti: nessuna trasparenza residua sul bordo.
	ctx.fillRect(Math.floor(x1), Math.floor(y1), Math.ceil(w) + 1, Math.ceil(h) + 1);
	ctx.restore();
}

async function paintPhoto(
	source: PhotoRasterSource,
	crop: NormRect,
	annotations: readonly PhotoAnnotation[],
	onlyBlackout: boolean
): Promise<RenderedPhoto> {
	const safeCrop = {
		x: clamp01(crop.x),
		y: clamp01(crop.y),
		width: clamp01(crop.width),
		height: clamp01(crop.height)
	};
	if (safeCrop.width <= 0 || safeCrop.height <= 0) throw new Error('crop_invalid');
	const img = await loadPhotoImage(source.src);
	const { width, height } = outputSize(source, safeCrop);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('canvas_unavailable');
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(
		img,
		safeCrop.x * source.width,
		safeCrop.y * source.height,
		safeCrop.width * source.width,
		safeCrop.height * source.height,
		0,
		0,
		width,
		height
	);
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, 0, width, height);
	ctx.clip();
	const colors = await resolvePaintColors();
	paintAnnotations(ctx, annotations, safeCrop, width, height, onlyBlackout, colors);
	ctx.restore();
	const dataUrl = canvas.toDataURL('image/png');
	return { dataUrl, width, height };
}

/** Base definitiva: ritaglio applicato e censure bruciate nei pixel (nessun livello sopra). */
export function renderPhotoBase(
	source: PhotoRasterSource,
	crop: NormRect,
	annotations: readonly PhotoAnnotation[]
): Promise<RenderedPhoto> {
	return paintPhoto(source, crop, annotations, true);
}

/** Copia definitiva completa: base piu' tutte le annotazioni visibili. */
export function renderPhotoFlat(
	source: PhotoRasterSource,
	crop: NormRect,
	annotations: readonly PhotoAnnotation[]
): Promise<RenderedPhoto> {
	return paintPhoto(source, crop, annotations, false);
}

/** Normalizza il rettangolo trascinato per il ritaglio, mantenendo un minimo utile. */
export function cropFromDrag(x1: number, y1: number, x2: number, y2: number): NormRect {
	return normalizeDragRect(x1, y1, x2, y2);
}
