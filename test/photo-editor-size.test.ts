/**
 * Riproduzione PhotoCapture-01: la copia salvata dall'editor foto non passa da
 * prepareImage e puo' superare il limite base64/frame del prompt.
 *
 * Il canvas e' finto perche' Node non ne ha uno, ma `toDataURL('image/png')`
 * produce un PNG valido (IHDR+IDAT zlib) di pixel pseudo-casuali grande quanto
 * quello che un browser restituirebbe per una foto 1568x1045 rumorosa.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

const IMAGE_WIDTH = 1568;
const IMAGE_HEIGHT = 1045;
// Stesso tetto di src/lib/agent/images.ts (MAX_BASE64_LENGTH).
const MAX_BASE64_LENGTH = 700_000;

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length, 0);
	const kind = Buffer.from(type, 'ascii');
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0);
	return Buffer.concat([length, kind, Buffer.from(data), crc]);
}

/** PNG RGBA valido con rumore deterministico (non comprimibile). */
function noisyPng(width: number, height: number): Buffer {
	const rowBytes = width * 4 + 1;
	const raw = Buffer.alloc(rowBytes * height);
	let a = 0x12345678;
	let b = 0x9abcdef0;
	let c = 0x0fedcba9;
	let d = 0x87654321;
	for (let y = 0; y < height; y++) {
		const rowStart = y * rowBytes;
		raw[rowStart] = 0; // filtro PNG "None"
		for (let x = 4; x < rowBytes; x++) {
			const t = a ^ (a << 11);
			a = b;
			b = c;
			c = d;
			d = (d ^ (d >>> 19)) ^ (t ^ (t >>> 8));
			raw[rowStart + x] = d & 0xff;
		}
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 6 })),
		chunk('IEND', new Uint8Array())
	]);
}

function pngDataUrl(width: number, height: number): string {
	return `data:image/png;base64,${noisyPng(width, height).toString('base64')}`;
}

/** JPEG finto ma con dimensioni leggibili in SOF0: serve solo a ricodifiche leggere. */
function jpegDataUrl(width: number, height: number, quality = 0.85): string {
	const sof = Buffer.alloc(19);
	sof[0] = 0xff;
	sof[1] = 0xc0;
	sof.writeUInt16BE(17, 2);
	sof[4] = 8;
	sof.writeUInt16BE(height, 5);
	sof.writeUInt16BE(width, 7);
	sof[9] = 3;
	// Byte di riempimento proporzionali alla dimensione e alla qualita', come
	// un JPEG rumoroso compresso dal browser (sempre sotto il limite per 1568px).
	const payload = Buffer.alloc(Math.max(256, Math.round(width * height * 0.07 * quality)), 0x2a);
	return `data:image/jpeg;base64,${Buffer.concat([sof, payload]).toString('base64')}`;
}

function dimensionsFromDataUrl(url: string): { width: number; height: number } | null {
	const base64 = url.slice(url.indexOf(',') + 1);
	let bytes: Buffer;
	try {
		bytes = Buffer.from(base64, 'base64');
	} catch {
		return null;
	}
	if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
		return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
	}
	for (let i = 0; i + 8 < bytes.length; i++) {
		if (bytes[i] === 0xff && bytes[i + 1] === 0xc0) {
			return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
		}
	}
	return null;
}

function fakeContext(canvas: { width: number; height: number }) {
	const noop = () => {};
	const ctx: Record<string, unknown> = {
		canvas,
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
		measureText: (text: string) => ({ width: String(text).length * 8 }),
		createLinearGradient: () => ({ addColorStop: noop }),
		setLineDash: noop
	};
	return ctx;
}

class FakeCanvas {
	width = 300;
	height = 150;
	className = '';
	private context: Record<string, unknown> | null = null;
	ownerDocument: unknown;
	constructor(ownerDocument: unknown) {
		this.ownerDocument = ownerDocument;
	}
	getContext(type: string): unknown {
		if (type !== '2d') return null;
		this.context ??= fakeContext(this);
		return this.context;
	}
	toDataURL(mime = 'image/png', quality?: number): string {
		const type = mime.split(';')[0] || 'image/png';
		if (type === 'image/jpeg' || type === 'image/webp') {
			return jpegDataUrl(this.width, this.height, quality ?? 0.85);
		}
		return pngDataUrl(this.width, this.height);
	}
	get clientWidth() {
		return this.width;
	}
	get clientHeight() {
		return this.height;
	}
	setAttribute() {}
}

class FakeImage {
	decoding = 'sync';
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	naturalWidth = IMAGE_WIDTH;
	naturalHeight = IMAGE_HEIGHT;
	width = IMAGE_WIDTH;
	height = IMAGE_HEIGHT;
	set src(_value: string) {
		queueMicrotask(() => this.onload?.());
	}
}

class FakeDocument {
	contentType = 'text/html';
	createElement(tag: string) {
		if (tag === 'canvas') return new FakeCanvas(this);
		return new FakeCanvas(this) as unknown;
	}
	createElementNS(_ns: string, tag: string) {
		return this.createElement(tag);
	}
	createTextNode(text: string) {
		return { nodeType: 3, textContent: text };
	}
	createComment(text: string) {
		return { nodeType: 8, textContent: text };
	}
	createDocumentFragment() {
		return { nodeType: 11, childNodes: [] };
	}
	querySelector() {
		return null;
	}
	querySelectorAll() {
		return [];
	}
	addEventListener() {}
	removeEventListener() {}
	dispatchEvent() {
		return true;
	}
	get activeElement() {
		return null;
	}
	get body() {
		return null;
	}
}

const originals = new Map<string, PropertyDescriptor | undefined>();
function setGlobal(name: string, value: unknown) {
	if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
	Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

afterEach(() => {
	for (const [name, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, name, descriptor);
		else Reflect.deleteProperty(globalThis, name);
	}
	originals.clear();
});

describe('PhotoCapture-01: la copia salvata dall\'editor rispetta il tetto base64', () => {
	it('dopo save() il base64 della copia non supera 700_000 caratteri', async () => {
		setGlobal('document', new FakeDocument());
		setGlobal('Image', FakeImage);
		setGlobal('window', {
			__svelte: { uid: 1 },
			addEventListener() {},
			removeEventListener() {},
			dispatchEvent() {
				return true;
			},
			innerWidth: 1280,
			innerHeight: 800
		});
		setGlobal('createImageBitmap', async (blob: Blob) => {
			let width = IMAGE_WIDTH;
			let height = IMAGE_HEIGHT;
			try {
				if (blob && typeof (blob as Blob).text === 'function') {
					const text = await (blob as Blob).text();
					const parsed = dimensionsFromDataUrl(text);
					if (parsed) ({ width, height } = parsed);
				} else if (blob instanceof Uint8Array || Buffer.isBuffer(blob)) {
					const parsed = dimensionsFromDataUrl(`data:;base64,${Buffer.from(blob as Uint8Array).toString('base64')}`);
					if (parsed) ({ width, height } = parsed);
				}
			} catch {
				// restano le dimensioni della sorgente
			}
			return {
				width,
				height,
				close() {},
				draw(this: unknown) {}
			};
		});

		const { photoEditor } = await import('../src/lib/agent/photoEditor.svelte.ts');

		// Foto gia' passata da prepareImage: JPEG 1568x1045, base64 entro il tetto.
		const preparedBase64 = 'A'.repeat(1200);
		const attachment = {
			id: 'img-1',
			kind: 'image' as const,
			name: 'dettaglio.jpg',
			size: Math.floor((preparedBase64.length * 3) / 4),
			url: `data:image/jpeg;base64,${preparedBase64}`,
			mimeType: 'image/jpeg',
			base64: preparedBase64,
			tokens: 1600,
			path: '/tmp/originale/dettaglio.jpg'
		};

		const opened = photoEditor.editPhoto(attachment, () => {}, () => {});
		await opened;
		assert.equal(photoEditor.status, 'ready', 'l\'editor deve aprire la foto');
		assert.ok(photoEditor.session, 'la sessione foto deve essere attiva');

		const updated = await photoEditor.save();
		assert.ok(updated, 'save() deve produrre la copia da inviare');
		assert.equal(photoEditor.error, null);
		assert.ok(
			updated.base64.length <= MAX_BASE64_LENGTH,
			`la copia definitiva deve rispettare il limite base64 di prepareImage (${MAX_BASE64_LENGTH} caratteri), invece ne ha ${updated.base64.length}`
		);
		assert.equal(updated.url, `data:${updated.mimeType};base64,${updated.base64}`);

		// PhotoCapture-07: una copia censurata perde sempre il percorso sorgente.
		const blackout = photoEditor.addAnnotation('blackout', { x: 0.1, y: 0.1 }, { x: 0.3, y: 0.3 });
		assert.ok(blackout, 'la censura va aggiunta alla sessione');
		const censored = await photoEditor.save();
		assert.ok(censored, 'save() deve produrre anche la copia censurata');
		assert.equal(photoEditor.error, null);
		assert.equal(Object.hasOwn(censored, 'path'), false, 'nessun percorso nella copia censurata');
		assert.ok(censored.base64.length <= MAX_BASE64_LENGTH);
		assert.equal(censored.url, `data:${censored.mimeType};base64,${censored.base64}`);
	});
});
