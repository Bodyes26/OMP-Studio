// Lo «scavo» (F26): le parti di una tavola ancora da scrivere sono pietra in
// caratteri, e un fronte ocra le scopre quando sono pronte. Canvas puro, senza
// framework; il componente Excavation.svelte lo aggancia al DOM.
//
// Vincolo che decide tutto: vedere la costruzione non deve rallentarla. Glifi a
// misura costante sullo schermo, pietra ferma disegnata una volta sola in una
// piastrella comune, si ridisegnano solo le celle vicine a un fronte, e senza
// niente di nuovo non gira nessun requestAnimationFrame.
import { GLYPH_RAMP, glyphNoise, glyphRelief } from '../ui/glyphs.ts';

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Una parte della tavola, in pixel di tavola. */
export interface ExcavationRegion {
	id: string;
	rect: Rect;
	done: boolean;
	/** Contenuto gia' arrivato dall'alto della parte (pixel di tavola): il fronte lo insegue. */
	front?: number;
}

/** Misure della griglia in pixel schermo: non cambiano con lo zoom. */
const CELL_W = 6;
const CELL_H = 8;
/** Irregolarita' massima del fronte fra una colonna e l'altra. */
const FRONT_JITTER = 20;
/** Fascia che si scalda sotto il fronte e scia che si stacca sopra. */
const HEAT = 46;
const TRAIL = 42;
const DIRTY_ABOVE = FRONT_JITTER + TRAIL + 18;
const EASE_MS = 210;

export const DIG_MIN_MS = 350;
export const DIG_MAX_MS = 900;

/** Durata dello scavo: proporzionale all'altezza da scoprire, mai un lampo ne' un'attesa. */
export function digDuration(height: number): number {
	return Math.min(DIG_MAX_MS, Math.max(DIG_MIN_MS, height * 0.9));
}

export interface DigRegion {
	id: string;
	rect: Rect;
	done: boolean;
	/** Fronte in pixel di tavola dall'alto della parte; `null` = pietra intatta. */
	front: number | null;
	/** Contenuto arrivato, in pixel di tavola: non torna mai indietro. */
	target: number;
	/** Scavo a tempo, quando la parte e' pronta. */
	dig: { from: number; elapsed: number; duration: number } | null;
	/** Quanto il fronte si sta muovendo (0-1): guida la scia. */
	motion: number;
	gone: boolean;
	/** Da ridisegnare: lo azzera chi disegna. */
	dirty: boolean;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => v * v * (3 - 2 * v);
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Stato e tempi dello scavo, senza DOM. */
export class ExcavationModel {
	regions: DigRegion[] = [];
	/** Scala di visualizzazione: i margini del fronte sono in pixel schermo. */
	scale = 1;
	#instant: boolean;
	#finished = false;
	#seen = false;

	/** `instant`: movimento ridotto, la pietra resta ferma e sparisce di colpo. */
	constructor(instant = false) {
		this.#instant = instant;
	}

	/** Aggiorna le parti; vero se cambia cio' che e' gia' disegnato. */
	setRegions(next: readonly ExcavationRegion[]): boolean {
		let changed = next.length !== this.regions.length;
		const before = new Map(this.regions.map((region) => [region.id, region]));
		this.regions = next.map((input) => {
			let region = before.get(input.id);
			if (!region) {
				changed = true;
				// Una parte che arriva gia' pronta non e' mai stata pietra: niente da scavare.
				region = {
					id: input.id,
					rect: { ...input.rect },
					done: input.done,
					front: null,
					target: 0,
					dig: null,
					motion: 0,
					gone: input.done,
					dirty: false
				};
				if (!input.done && this.#finished) this.#startDig(region);
			} else {
				if (!sameRect(region.rect, input.rect)) {
					region.rect = { ...input.rect };
					changed = true;
				}
				if (input.done && !region.done) this.#startDig(region);
				else if (!input.done && region.done && !this.#finished) {
					// La parte viene riscritta: torna pietra.
					Object.assign(region, { front: null, target: 0, dig: null, motion: 0, gone: false });
					changed = true;
				}
				region.done = input.done;
			}
			if (!region.done && !this.#instant && input.front !== undefined && input.front > region.target) {
				region.target = input.front;
			}
			return region;
		});
		if (next.length) this.#seen = true;
		return changed;
	}

	/** Scava tutto quello che resta: ogni parte dura al massimo `DIG_MAX_MS`. */
	finish(): void {
		this.#finished = true;
		for (const region of this.regions) if (!region.gone && !region.dig) this.#startDig(region);
	}

	#startDig(region: DigRegion): void {
		if (region.gone) return;
		if (this.#instant) {
			region.gone = true;
			region.dirty = true;
			return;
		}
		const from = region.front ?? -FRONT_JITTER / this.scale;
		region.dig = { from, elapsed: 0, duration: digDuration(region.rect.h - Math.max(0, from)) };
	}

	#easing(region: DigRegion): boolean {
		return region.target > 0 && Math.min(region.target, region.rect.h) > (region.front ?? 0);
	}

	/** Vero finche' qualcosa deve ancora muoversi. */
	get moving(): boolean {
		return this.regions.some((region) => !region.gone && (region.dig !== null || region.motion > 0 || this.#easing(region)));
	}

	/** Vero quando non resta nessun glifo. */
	get complete(): boolean {
		return (this.#seen || this.#finished) && this.regions.every((region) => region.gone);
	}

	/** Avanza di `dt` millisecondi e segna le parti da ridisegnare. */
	step(dt: number): void {
		const settle = 1 - Math.pow(0.84, dt / 16.7);
		for (const region of this.regions) {
			if (region.gone) continue;
			const { dig } = region;
			if (dig) {
				dig.elapsed += dt;
				const p = clamp01(dig.elapsed / dig.duration);
				// Alla fine il fronte e' sotto la parte di tutta la scia: non resta un glifo.
				const end = region.rect.h + (FRONT_JITTER + TRAIL) / this.scale;
				region.front = Math.max(region.front ?? dig.from, dig.from + (end - dig.from) * smooth(p));
				region.motion += (1 - region.motion) * settle;
				region.gone = p >= 1;
				region.dirty = true;
				continue;
			}
			const easing = this.#easing(region);
			if (!easing && region.motion === 0) continue;
			let go = 0;
			if (easing) {
				const from = region.front ?? -FRONT_JITTER / this.scale;
				const goal = Math.min(region.target, region.rect.h);
				go = (goal - from) * (1 - Math.exp(-dt / EASE_MS));
				if ((goal - from - go) * this.scale < 0.5) go = goal - from;
				region.front = from + go;
			}
			const speed = dt > 0 ? clamp01((go * this.scale * 9) / dt) : 0;
			region.motion += (speed - region.motion) * settle;
			if (region.motion < 0.04 && speed < 0.04) region.motion = 0;
			region.dirty = true;
		}
	}
}

/** Un ciclo di fotogrammi comune a tutte le tavole, fermo quando non serve a nessuna. */
export class FrameLoop {
	#tasks = new Set<(now: number) => boolean>();
	#request: (callback: (now: number) => void) => number;
	#cancel: (handle: number) => void;
	#handle: number | null = null;
	#paused = false;

	constructor(request: (callback: (now: number) => void) => number, cancel: (handle: number) => void) {
		this.#request = request;
		this.#cancel = cancel;
	}

	get running(): boolean {
		return this.#handle !== null;
	}

	/** Il compito resta finche' restituisce vero. */
	add(task: (now: number) => boolean): void {
		this.#tasks.add(task);
		this.#schedule();
	}

	remove(task: (now: number) => boolean): void {
		this.#tasks.delete(task);
		if (!this.#tasks.size) this.#stop();
	}

	pause(paused: boolean): void {
		this.#paused = paused;
		if (paused) this.#stop();
		else this.#schedule();
	}

	#schedule(): void {
		if (this.#handle === null && !this.#paused && this.#tasks.size) this.#handle = this.#request(this.#tick);
	}

	#stop(): void {
		if (this.#handle !== null) this.#cancel(this.#handle);
		this.#handle = null;
	}

	#tick = (now: number): void => {
		this.#handle = null;
		for (const task of this.#tasks) if (!task(now)) this.#tasks.delete(task);
		this.#schedule();
	};
}

// ---------------------------------------------------------------------------
// Disegno
// ---------------------------------------------------------------------------

/** Piastrella di pietra (in celle), ripetibile e larga quanto la tavola piu' larga: in orizzontale non si ripete. */
const TILE_COLS = 320;
const TILE_ROWS = 96;
const TILE_W = TILE_COLS * CELL_W;
const TILE_H = TILE_ROWS * CELL_H;
/** Riquadro di un glifo nell'atlante, piu' largo della cella per non tagliarlo. */
const SPRITE_W = 8;
const SPRITE_H = 10;
/** Letterale: `var(--font-mono)` non si risolve in `ctx.font`. */
const FONT = 'bold 8px "JetBrains Mono Variable", "JetBrains Mono", Menlo, Consolas, monospace';
/** Tetto ai pixel di una tela: oltre i 16 milioni WebKit rifiuta la tela, e una tavola alta a grandezza intera li supera. */
const MAX_PIXELS = 16_000_000;

let stone: Uint8Array | null = null;
let shade: Float32Array | null = null;
let jitter: Float32Array | null = null;

/** Rilievo, rumore e fronte sono uguali per tutte le tavole: si calcolano una volta. */
function fields(): void {
	if (stone) return;
	stone = new Uint8Array(TILE_COLS * TILE_ROWS);
	shade = new Float32Array(TILE_COLS * TILE_ROWS);
	for (let r = 0; r < TILE_ROWS; r++) {
		for (let c = 0; c < TILE_COLS; c++) {
			const n = glyphRelief(c / 8, r / 4.8, 1, 40, 20) * 0.62 + glyphRelief(c / 3.2, r / 1.6, 2, 100, 60) * 0.38;
			const ledge = Math.abs(((glyphRelief(c / 16, r / 3, 5, 20, 32) * 6) % 1) - 0.5) < 0.09 ? -0.35 : 0;
			const t = clamp01(n * 1.25 - 0.12 + ledge);
			stone[r * TILE_COLS + c] = Math.round(t * (GLYPH_RAMP.length - 1));
			shade[r * TILE_COLS + c] = 0.07 + 0.34 * t;
		}
	}
	jitter = new Float32Array(2048);
	for (let c = 0; c < jitter.length; c++) jitter[c] = (glyphRelief(c / 5, 0, 8) - 0.5) * 30 + (glyphNoise(c, 2) - 0.5) * 9;
}

interface Palette {
	ink: string;
	bg: string;
	glow: string;
}

interface Sprites {
	/** Glifi gia' disegnati: prima riga inchiostro, seconda ocra. */
	atlas: HTMLCanvasElement;
	/** La pietra ferma. */
	tile: HTMLCanvasElement;
	ratio: number;
}

const spriteCache = new Map<string, Sprites>();

function spritesFor(palette: Palette, ratio: number): Sprites {
	const key = `${ratio}|${palette.ink}|${palette.bg}|${palette.glow}`;
	const cached = spriteCache.get(key);
	if (cached) return cached;
	fields();
	const atlas = document.createElement('canvas');
	atlas.width = Math.ceil(GLYPH_RAMP.length * SPRITE_W * ratio);
	atlas.height = Math.ceil(2 * SPRITE_H * ratio);
	const a = atlas.getContext('2d')!;
	a.scale(ratio, ratio);
	a.font = FONT;
	a.textAlign = 'center';
	a.textBaseline = 'middle';
	[palette.ink, palette.glow].forEach((color, row) => {
		a.fillStyle = color;
		for (let i = 0; i < GLYPH_RAMP.length; i++) a.fillText(GLYPH_RAMP[i]!, (i + 0.5) * SPRITE_W, (row + 0.5) * SPRITE_H);
	});
	const tile = document.createElement('canvas');
	tile.width = Math.round(TILE_W * ratio);
	tile.height = Math.round(TILE_H * ratio);
	const t = tile.getContext('2d')!;
	t.scale(tile.width / TILE_W, tile.height / TILE_H);
	t.fillStyle = palette.bg;
	t.fillRect(0, 0, TILE_W, TILE_H);
	const sprites = { atlas, tile, ratio };
	for (let r = 0; r < TILE_ROWS; r++) {
		for (let c = 0; c < TILE_COLS; c++) {
			const i = r * TILE_COLS + c;
			t.globalAlpha = shade![i]!;
			glyph(t, sprites, stone![i]!, 0, (c + 0.5) * CELL_W, (r + 0.5) * CELL_H);
		}
	}
	// Pochi temi e densita' per volta: i vecchi non servono piu'.
	if (spriteCache.size >= 4) spriteCache.clear();
	spriteCache.set(key, sprites);
	return sprites;
}

function glyph(ctx: CanvasRenderingContext2D, sprites: Sprites, index: number, row: number, x: number, y: number): void {
	const k = sprites.ratio;
	ctx.drawImage(sprites.atlas, index * SPRITE_W * k, row * SPRITE_H * k, SPRITE_W * k, SPRITE_H * k, x - SPRITE_W / 2, y - SPRITE_H / 2, SPRITE_W, SPRITE_H);
}

/** Copia la pietra ferma nel rettangolo, ripetendo la piastrella. */
function blitStone(ctx: CanvasRenderingContext2D, sprites: Sprites, x: number, y: number, w: number, h: number): void {
	const { tile } = sprites;
	const kx = tile.width / TILE_W, ky = tile.height / TILE_H;
	for (let top = y; top < y + h - 0.001; ) {
		const sy = top % TILE_H, sh = Math.min(TILE_H - sy, y + h - top);
		for (let left = x; left < x + w - 0.001; ) {
			const sx = left % TILE_W, sw = Math.min(TILE_W - sx, x + w - left);
			ctx.drawImage(tile, sx * kx, sy * ky, sw * kx, sh * ky, left, top, sw, sh);
			left += sw;
		}
		top += sh;
	}
}

let loop: FrameLoop | null = null;
const live = new Set<Excavation>();

/** Ciclo e ascoltatori comuni, creati con la prima tavola. */
function sharedLoop(): FrameLoop {
	if (loop) return loop;
	loop = new FrameLoop((callback) => requestAnimationFrame(callback), (handle) => cancelAnimationFrame(handle));
	const shared = loop;
	document.addEventListener('visibilitychange', () => shared.pause(document.hidden));
	shared.pause(document.hidden);
	// Il carattere puo' arrivare dopo il primo disegno: la pietra va rifatta.
	void document.fonts?.load(FONT).then(() => {
		spriteCache.clear();
		for (const excavation of live) excavation.layout();
	});
	watchDensity();
	return shared;
}

/** La finestra puo' passare su uno schermo con un'altra densita'. */
function watchDensity(): void {
	window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
		'change',
		() => {
			for (const excavation of live) excavation.layout();
			watchDensity();
		},
		{ once: true }
	);
}

export interface ExcavationInput {
	/** Misura della tavola in pixel di tavola. */
	width: number;
	height: number;
	/** Scala con cui la tavola e' mostrata. */
	scale: number;
	regions: readonly ExcavationRegion[];
}

export interface ExcavationOptions {
	/** Una volta, quando non resta nessun glifo: chi monta puo' togliere la tela. */
	onDone?: () => void;
	/** Movimento ridotto. */
	reduced?: boolean;
}

/** Lo scavo su una tela grande quanto la tavola. */
export class Excavation {
	#canvas: HTMLCanvasElement;
	#ctx: CanvasRenderingContext2D;
	#model: ExcavationModel;
	#onDone: (() => void) | undefined;
	#observer: IntersectionObserver;
	#palette!: Palette;
	#sprites: Sprites | null = null;
	#width = 0;
	#height = 0;
	#ratio = 1;
	/** Fronte disegnato per parte, in pixel schermo: da li' parte il ridisegno. */
	#drawn = new Map<string, number>();
	#visible = false;
	#last: number | null = null;
	#reported = false;
	#destroyed = false;

	constructor(canvas: HTMLCanvasElement, options: ExcavationOptions = {}) {
		this.#canvas = canvas;
		this.#ctx = canvas.getContext('2d')!;
		this.#model = new ExcavationModel(options.reduced);
		this.#onDone = options.onDone;
		// La tela nasce vuota: non occupa memoria finche' non si vede.
		canvas.width = canvas.height = 0;
		this.#readPalette();
		live.add(this);
		sharedLoop();
		this.#observer = new IntersectionObserver((entries) => {
			const visible = entries[entries.length - 1]!.isIntersecting;
			if (visible === this.#visible) return;
			this.#visible = visible;
			this.layout();
		});
		this.#observer.observe(canvas);
	}

	update(input: ExcavationInput): void {
		const resized = input.width !== this.#width || input.height !== this.#height || input.scale !== this.#model.scale;
		this.#width = input.width;
		this.#height = input.height;
		this.#model.scale = input.scale;
		const changed = this.#model.setRegions(input.regions);
		if (resized) this.layout();
		else {
			if (changed) this.#paint();
			else this.#flush();
			this.#wake();
		}
		this.#report();
	}

	finish(): void {
		this.#model.finish();
		this.#flush();
		this.#wake();
		this.#report();
	}

	/** Il tema e' cambiato: i colori si rileggono dai token. */
	refresh(): void {
		this.#readPalette();
		this.layout();
	}

	destroy(): void {
		this.#destroyed = true;
		this.#observer.disconnect();
		loop?.remove(this.#frame);
		live.delete(this);
		this.#canvas.width = this.#canvas.height = 0;
	}

	/** Dimensiona la tela e ridisegna; fuori dallo schermo la libera. */
	layout(): void {
		const cssW = this.#width * this.#model.scale, cssH = this.#height * this.#model.scale;
		if (!this.#visible || cssW <= 0 || cssH <= 0) {
			loop?.remove(this.#frame);
			this.#canvas.width = this.#canvas.height = 0;
			return;
		}
		// Oltre il tetto la densita' scende a ottavi: piastrella e tela restano alla stessa
		// densita' (niente ricampionamento) e zoomando non si rifa' a ogni fotogramma.
		const cap = Math.floor(Math.sqrt(MAX_PIXELS / (cssW * cssH)) * 8) / 8;
		this.#ratio = Math.min(window.devicePixelRatio || 1, 2, cap);
		const width = Math.max(1, Math.round(cssW * this.#ratio)), height = Math.max(1, Math.round(cssH * this.#ratio));
		if (this.#canvas.width !== width || this.#canvas.height !== height) {
			this.#canvas.width = width;
			this.#canvas.height = height;
		}
		this.#sprites = spritesFor(this.#palette, this.#ratio);
		this.#paint();
		this.#wake();
	}

	#readPalette(): void {
		const probe = document.createElement('i');
		(this.#canvas.parentElement ?? document.body).append(probe);
		const read = (token: string) => {
			probe.style.color = `var(${token})`;
			return getComputedStyle(probe).color;
		};
		this.#palette = { ink: read('--ink'), bg: read('--bg-base'), glow: read('--transit-glow') };
		probe.remove();
	}

	#wake(): void {
		if (!this.#visible || !this.#model.moving) return;
		this.#last = null;
		loop!.add(this.#frame);
	}

	#frame = (now: number): boolean => {
		const dt = this.#last === null ? 16 : Math.min(64, now - this.#last);
		this.#last = now;
		this.#model.step(dt);
		this.#flush();
		this.#report();
		return this.#model.moving;
	};

	#report(): void {
		if (!this.#model.complete) {
			this.#reported = false;
			return;
		}
		if (this.#reported) return;
		this.#reported = true;
		// Fuori dall'effetto o dal fotogramma in corso: chi ascolta smonta la tela.
		queueMicrotask(() => {
			if (!this.#destroyed && this.#model.complete) this.#onDone?.();
		});
	}

	/** Ridisegna le sole parti segnate, dalla zona vicina al fronte precedente. */
	#flush(): void {
		for (const region of this.#model.regions) {
			if (!region.dirty) continue;
			region.dirty = false;
			if (this.#visible) this.#draw(region, this.#drawn.get(region.id));
		}
	}

	/** Ridisegna tutto: misure, parti o colori sono cambiati. */
	#paint(): void {
		if (!this.#visible || !this.#sprites) return;
		this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
		this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
		this.#drawn.clear();
		for (const region of this.#model.regions) {
			region.dirty = false;
			this.#draw(region);
		}
	}

	#draw(region: DigRegion, previous?: number): void {
		const ctx = this.#ctx, sprites = this.#sprites;
		if (!sprites || !this.#canvas.width) return;
		const scale = this.#model.scale, ratio = this.#ratio;
		// Bordi sui pixel del dispositivo: due parti contigue non lasciano fessure.
		const snap = (v: number) => Math.round(v * scale * ratio) / ratio;
		const x = snap(region.rect.x), y = snap(region.rect.y);
		const right = snap(region.rect.x + region.rect.w), bottom = snap(region.rect.y + region.rect.h);
		const front = region.front === null ? null : region.front * scale;
		const top = previous === undefined ? y : Math.max(y, Math.floor(y + previous - DIRTY_ABOVE));
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.globalAlpha = 1;
		if (right <= x || bottom <= top) return;
		if (region.gone) {
			ctx.clearRect(x, top, right - x, bottom - top);
			this.#drawn.delete(region.id);
			return;
		}
		if (front === null) {
			blitStone(ctx, sprites, x, y, right - x, bottom - y);
			return;
		}
		this.#drawn.set(region.id, front);
		const edge = y + front;
		// Sotto la fascia calda la pietra e' quella ferma, a righe intere.
		const still = Math.min(bottom, Math.max(top, Math.ceil((edge + FRONT_JITTER + HEAT) / CELL_H) * CELL_H));
		ctx.save();
		ctx.beginPath();
		ctx.rect(x, top, right - x, bottom - top);
		ctx.clip();
		ctx.clearRect(x, top, right - x, bottom - top);
		if (still < bottom) blitStone(ctx, sprites, x, still, right - x, bottom - still);
		const c0 = Math.floor(x / CELL_W), c1 = Math.ceil(right / CELL_W);
		ctx.fillStyle = this.#palette.bg;
		for (let c = c0; c < c1; c++) {
			const from = Math.max(y, edge + jitter![c % jitter!.length]!);
			if (from < still) ctx.fillRect(c * CELL_W, from, CELL_W + 0.5, still - from);
		}
		// Il calore entra con i primi pixel: la pietra ferma non ha ocra.
		const warmth = clamp01((front + FRONT_JITTER) / 24);
		const r0 = Math.max(Math.floor(y / CELL_H), Math.floor((edge - FRONT_JITTER - TRAIL) / CELL_H));
		for (let r = r0; r * CELL_H < still; r++) {
			const cy = (r + 0.5) * CELL_H;
			const line = (r % TILE_ROWS) * TILE_COLS;
			for (let c = c0; c < c1; c++) {
				const i = line + (c % TILE_COLS);
				const k = (cy - edge - jitter![c % jitter!.length]!) / HEAT;
				const q = glyphNoise(c, r);
				if (k >= 0) {
					const heat = clamp01(1 - k) * warmth;
					ctx.globalAlpha = Math.min(1, shade![i]! + heat * heat * 0.5);
					glyph(ctx, sprites, stone![i]!, heat > q * 0.9 ? 1 : 0, (c + 0.5) * CELL_W, cy);
				} else if (region.motion > 0.04 && q < 0.5 && k > -0.9) {
					// I glifi appena scavati si staccano e derivano.
					const away = -k / 0.9;
					ctx.globalAlpha = (1 - away) * 0.75 * region.motion;
					glyph(ctx, sprites, Math.max(0, Math.round(stone![i]! - away * 6)), 1, (c + 0.5) * CELL_W + away * 26 * (q - 0.1), cy - away * 10);
				}
			}
		}
		ctx.restore();
	}
}
