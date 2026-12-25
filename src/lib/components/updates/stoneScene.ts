import { canvasColors, onThemeChange, tokenHex } from '#lib/theme.ts';
import { STONE } from './stoneMap.ts';

/**
 * Scena della finestra aggiornamenti: il pi greco di pietra e la versione
 * scolpita, entrambi fatti di caratteri. Disegna solo quando qualcosa cambia:
 * a riposo non chiede fotogrammi.
 */

export interface StoneState {
	/** `start`: solo la pietra, centrata nel suo riquadro (schermata senza progetti, GRA-011). */
	layout: 'update' | 'news' | 'start';
	/** Versione (`1.12.0.5`) o percentuale (`42%`). */
	text: string;
	/** Versione da cui nasce il numero alla prima comparsa. */
	from: string;
	/** Tutto il numero in accento; altrimenti solo la quarta cifra. */
	accent: boolean;
	/** Pietra colorata dal basso: quota 0–1, oppure un'onda se l'avanzamento e' ignoto. */
	fill: number | 'wave';
	/** Attenua la pietra non accesa: durante lo scarico, o dietro a un elenco lungo. */
	dim: boolean;
}

interface Glyph {
	x: number;
	y: number;
	/** Tono 0–1. */
	t: number;
	/** Sfasamento casuale, per non muoversi in blocco. */
	r: number;
}
interface StoneGlyph extends Glyph {
	/** Altezza 0 (base) – 1 (cima). */
	h: number;
}
interface NumberGlyph extends Glyph {
	sx: number;
	sy: number;
	tail: boolean;
}

const FONT = '"JetBrains Mono Variable","JetBrains Mono",ui-monospace,monospace';
const RAMP = ':-=+*#%@';
const DIGITS: Record<string, string> = {
	'0': '01110 11011 11011 11011 11011 11011 01110',
	'1': '00110 01110 00110 00110 00110 00110 01111',
	'2': '11110 00011 00011 01110 11000 11000 11111',
	'3': '11110 00011 00011 01110 00011 00011 11110',
	'4': '11011 11011 11011 11111 00011 00011 00011',
	'5': '11111 11000 11110 00011 00011 11011 01110',
	'6': '01110 11000 11110 11011 11011 11011 01110',
	'7': '11111 00011 00011 00110 00110 01100 01100',
	'8': '01110 11011 11011 01110 11011 11011 01110',
	'9': '01110 11011 11011 01111 00011 00011 01110',
	'.': '00 00 00 00 00 11 11',
	'%': '11001 11011 00011 00110 01100 11011 10011'
};
const MORPH_MS = 900;
const BUILD_MS = 1100;
const POINTER_RADIUS = 60;

function tone(char: string | undefined): number {
	return char && char !== ' ' ? 'abcdefghij'.indexOf(char) / 9 : 0.85;
}

/** Larghezza in unita': ogni pixel della cifra vale due caratteri, piu' lo stacco. */
function textUnits(text: string): number {
	let units = 0;
	for (const char of text) units += (DIGITS[char]?.indexOf(' ') ?? 0) * 2 + 2;
	return units;
}

function carve(text: string, left: number, top: number, unit: number): NumberGlyph[] {
	const glyphs: NumberGlyph[] = [];
	let x = left;
	let dots = 0;
	for (const char of text) {
		const rows = DIGITS[char]?.split(' ');
		if (!rows) continue;
		if (char === '.') dots++;
		rows.forEach((row, rowIndex) => {
			for (let column = 0; column < row.length; column++) {
				if (row[column] !== '1') continue;
				for (let quarter = 0; quarter < 4; quarter++) {
					const gx = column * 2 + (quarter % 2);
					const gy = rowIndex * 2 + (quarter >> 1);
					// Le cifre prendono la grana dalla gamba destra del pi greco.
					const grain = tone(STONE[24 + gy]?.[41 + ((gx + Math.floor(x)) % 18)]);
					glyphs.push({ x: x + gx * unit, y: top + gy * unit, sx: 0, sy: 0, t: Math.max(0.5, grain), r: Math.random(), tail: dots === 3 });
				}
			}
		});
		x += (rows[0].length * 2 + 2) * unit;
	}
	return glyphs;
}

export class StoneScene {
	#canvas: HTMLCanvasElement;
	#context: CanvasRenderingContext2D;
	#still: () => boolean;
	#state: StoneState;
	#stone: StoneGlyph[] = [];
	#number: NumberGlyph[] = [];
	#unit = 5;
	#cell = 6;
	#width = 0;
	#height = 0;
	#born = performance.now();
	#morphAt = -Infinity;
	#pointer: { x: number; y: number; at: number } | null = null;
	#frame = 0;
	#colors = { ink: '', accent: '', light: false };
	#dispose: (() => void)[] = [];

	constructor(canvas: HTMLCanvasElement, state: StoneState, still: () => boolean) {
		this.#canvas = canvas;
		this.#context = canvas.getContext('2d')!;
		this.#state = state;
		this.#still = still;
		this.#readColors();
		const observer = new ResizeObserver(() => this.#layout());
		observer.observe(canvas);
		const host = canvas.parentElement ?? canvas;
		const move = (event: PointerEvent) => {
			if (this.#still()) return;
			const box = canvas.getBoundingClientRect();
			this.#pointer = { x: event.clientX - box.left, y: event.clientY - box.top, at: performance.now() };
			this.#kick();
		};
		host.addEventListener('pointermove', move);
		this.#dispose.push(
			() => observer.disconnect(),
			() => host.removeEventListener('pointermove', move),
			onThemeChange(() => { this.#readColors(); this.#kick(); })
		);
	}

	set(state: StoneState): void {
		const textChanged = state.text !== this.#state.text;
		this.#state = state;
		// Le percentuali si susseguono: rinascere a ogni punto sarebbe solo rumore.
		if (textChanged) this.#carve(!state.text.endsWith('%'));
		this.#kick();
	}

	destroy(): void {
		cancelAnimationFrame(this.#frame);
		for (const dispose of this.#dispose) dispose();
	}

	#readColors(): void {
		const { ink, isLight } = canvasColors();
		this.#colors = { ink, accent: tokenHex('--brand-ink'), light: isLight };
	}

	#layout(): void {
		const { clientWidth: width, clientHeight: height } = this.#canvas;
		if (!width || !height) return;
		this.#width = width;
		this.#height = height;
		const ratio = Math.min(2, window.devicePixelRatio || 1);
		this.#canvas.width = width * ratio;
		this.#canvas.height = height * ratio;
		this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
		const news = this.#state.layout === 'news';
		const start = this.#state.layout === 'start';
		this.#cell = news ? 5.2 : start ? Math.min(height / STONE.length, width / 64) : height / STONE.length;
		const left = news ? -70 : start ? (width - 64 * this.#cell) / 2 : Math.max(width - 64 * this.#cell - 52, width < 560 ? width * 0.42 : 0);
		const top = news ? height - 190 : start ? (height - STONE.length * this.#cell) / 2 : 0;
		this.#stone = [];
		STONE.forEach((row, rowIndex) => {
			const y = top + (rowIndex + 0.5) * this.#cell;
			if (y >= height) return;
			for (let column = 0; column < row.length; column++) {
				if (row[column] === ' ') continue;
				this.#stone.push({ x: left + column * this.#cell, y, t: tone(row[column]), r: Math.random(), h: (height - y) / (height - top) });
			}
		});
		this.#carve(this.#number.length === 0);
		this.#kick();
	}

	#carve(morph: boolean): void {
		if (!this.#width) return;
		const { text, from, layout } = this.#state;
		const news = layout === 'news';
		const narrow = this.#width < 560;
		const room = news ? 200 : this.#width * (narrow ? 0.6 : 0.445);
		const left = narrow && !news ? 18 : 27;
		this.#unit = Math.min(news ? 3 : 5.6, room / Math.max(1, textUnits(text)));
		const next = carve(text, left, news ? 84 : 112, this.#unit);
		// «1» ha la prima colonna vuota: il bordo visibile resta in linea col testo.
		const indent = next.reduce((edge, glyph) => Math.min(edge, glyph.x), Infinity) - left;
		for (const glyph of next) glyph.x -= indent;
		const source = this.#number.length ? this.#number : carve(from, left, 84, 1.1);
		next.forEach((glyph, index) => {
			const start = source[Math.floor((index * source.length) / next.length)] ?? glyph;
			glyph.sx = start.x;
			glyph.sy = start.y;
		});
		this.#number = next;
		this.#morphAt = morph ? performance.now() : -Infinity;
	}

	#kick(): void {
		if (!this.#frame) this.#frame = requestAnimationFrame((now) => this.#draw(now));
	}

	#draw(now: number): void {
		this.#frame = 0;
		// Riquadro nascosto (finestra stretta): niente fotogrammi a vuoto.
		if (!this.#width) return;
		const context = this.#context;
		const { fill, dim, accent, layout } = this.#state;
		// La schermata di avvio resta aperta a lungo: senza fuoco la pietra e' ferma.
		const still = this.#still() || (layout === 'start' && !document.hasFocus());
		const age = still ? Infinity : now - this.#born;
		const morph = still ? 1 : Math.min(1, (now - this.#morphAt) / MORPH_MS);
		const wave = fill === 'wave' ? (still ? 0.5 : ((now / 2600) % 1.35) - 0.15) : null;
		const level = fill === 'wave' ? 0 : fill;
		const pointer = this.#pointer && !still ? this.#pointer : null;
		const force = pointer ? Math.max(0, 1 - (now - pointer.at) / 700) : 0;
		const { ink, accent: accentColor, light } = this.#colors;

		const put = (glyph: Glyph, x: number, y: number, lit: boolean, alpha: number) => {
			const shade = light ? 1 - glyph.t * 0.42 : glyph.t;
			let step = Math.round(shade * 7);
			if (pointer && force > 0) {
				const dx = x - pointer.x;
				const dy = y - pointer.y;
				const distance = (dx * dx + dy * dy) / (POINTER_RADIUS * POINTER_RADIUS);
				if (distance < 1) {
					const push = (1 - distance) * force;
					step = (step + Math.floor(now / 70 + glyph.r * 8)) % 8;
					x += dx * push * 0.16;
					y += dy * push * 0.16;
					lit ||= push > 0.45;
				}
			}
			context.fillStyle = lit ? accentColor : ink;
			context.globalAlpha = alpha * (light ? 0.55 + 0.45 * shade : 0.34 + 0.66 * shade);
			context.fillText(RAMP[step], x, y);
		};

		context.clearRect(0, 0, this.#width, this.#height);
		context.textAlign = 'center';
		context.textBaseline = 'middle';
		context.font = `bold ${this.#cell * 1.42}px ${FONT}`;
		const base = layout === 'news' ? 0.5 : 0.86;
		const faint = layout === 'news' ? 0.28 : 0.5;
		for (const glyph of this.#stone) {
			const shown = Math.min(1, Math.max(0, (age - glyph.r * 160 - glyph.h * 420) / 380));
			if (!shown) continue;
			const lit = wave !== null
				? Math.abs(glyph.h - wave) < 0.11 + (glyph.r - 0.5) * 0.06
				: level > 0 && glyph.h < level + (glyph.r - 0.5) * 0.05;
			put(glyph, glyph.x, glyph.y + (1 - shown) * 26, lit, shown * base * (dim && !lit ? faint : 1));
		}
		context.font = `bold ${this.#unit * 1.5}px ${FONT}`;
		for (const glyph of this.#number) {
			const linear = Math.min(1, Math.max(0, morph * 1.35 - glyph.r * 0.35));
			const eased = 1 - (1 - linear) ** 3;
			put(
				glyph,
				glyph.sx + (glyph.x - glyph.sx) * eased,
				glyph.sy + (glyph.y - glyph.sy) * eased - Math.sin(eased * Math.PI) * 14 * glyph.r,
				accent || glyph.tail,
				1
			);
		}
		if (age < BUILD_MS || morph < 1 || force > 0 || (wave !== null && !still)) this.#kick();
	}
}
