/** R-MI-81. La stessa pietra del sito, campionata una volta alla scala del velo. */
const WIDTH = 560;
const HEIGHT = 232;
const CELL = 5;
const COLS = 50;
const ROWS = 44;
const RAMP = ':-=+*#%@';
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => v * v * (3 - 2 * v);

interface Glyph {
	x: number;
	y: number;
	ch: string;
	tone: number;
	seed: number;
}

let stone: Promise<Glyph[]> | undefined;

async function sampleStone(): Promise<Glyph[]> {
	const grid = document.createElement('canvas');
	grid.width = COLS;
	grid.height = ROWS;
	const ctx = grid.getContext('2d', { willReadFrequently: true })!;
	async function sample(src: string) {
		const image = new Image();
		image.src = src;
		await image.decode();
		// Riquadro del pi nella coppia foto/maschera 1672 x 941 del setup.
		ctx.drawImage(image, 390, 78, 770, 678, 0, 0, COLS, ROWS);
		return ctx.getImageData(0, 0, COLS, ROWS).data;
	}
	const mask = await sample('/img/ruin-mask.png');
	const photo = await sample('/img/ruin.webp');
	const glyphs: Glyph[] = [];
	for (let i = 0; i < COLS * ROWS; i++) {
		const p = i * 4;
		if (mask[p] < 128) continue;
		const tone = clamp((photo[p] * 0.3 + photo[p + 1] * 0.59 + photo[p + 2] * 0.11) / 210);
		glyphs.push({
			x: (WIDTH - COLS * CELL) / 2 + (i % COLS + 0.5) * CELL,
			y: (HEIGHT - ROWS * CELL) / 2 + (Math.floor(i / COLS) + 0.5) * CELL,
			ch: RAMP[Math.round(tone * (RAMP.length - 1))], tone, seed: Math.random()
		});
	}
	return glyphs;
}

export interface TransitScene {
	setState(progress: number, flow: number): void;
	arrive(): void;
	dispose(): void;
}

export function mountTransitScene(canvas: HTMLCanvasElement, reduced: boolean): TransitScene {
	const ctx = canvas.getContext('2d')!;
	const layer = document.createElement('canvas');
	const style = getComputedStyle(canvas);
	const ink = style.color;
	const ochre = style.outlineColor;
	const dpr = Math.min(2, devicePixelRatio || 1);
	canvas.width = Math.round(WIDTH * dpr);
	canvas.height = Math.round(HEIGHT * dpr);
	ctx.scale(dpr, dpr);
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.font = "bold 7px 'JetBrains Mono Variable', 'Cascadia Mono', Consolas, monospace";
	layer.width = canvas.width;
	layer.height = canvas.height;
	const cache = layer.getContext('2d')!;
	let cachedProgress = -1;
	const start = performance.now();
	let last = start;
	let distance = 0;
	let progress = 0;
	let target = 0;
	let flow = 0;
	let arrival: number | undefined;
	let raf = 0;
	let disposed = false;
	let glyphs: Glyph[] = [];

	function drawStone(elapsed: number, dissolve: number) {
		// Un fronte ocra segue le fasi reali, non un conto alla rovescia simulato.
		const front = (WIDTH - COLS * CELL) / 2 + progress * COLS * CELL;
		for (const g of glyphs) {
			const enter = reduced ? 1 : smooth(clamp((elapsed - g.seed * 130 - (HEIGHT - g.y) * 0.55) / 300));
			const exit = smooth(clamp(dissolve * 2 - g.seed));
			if (enter === 0 || exit === 1) continue;
			const lit = g.x < front + (g.seed - 0.5) * 32;
			ctx.fillStyle = lit ? ochre : ink;
			ctx.globalAlpha = enter * (1 - exit) * (0.36 + 0.64 * g.tone);
			ctx.fillText(g.ch, g.x - (1 - enter) * 44 + exit * 65, g.y);
		}
	}

	function draw(now: number) {
		const dt = Math.min(80, now - last);
		last = now;
		const elapsed = now - start;
		if (reduced || Math.abs(target - progress) < 0.001) progress = target;
		else progress += (target - progress) * (1 - Math.exp(-dt / (arrival === undefined ? 190 : 75)));
		const dissolve = arrival === undefined || reduced ? 0 : smooth(clamp((now - arrival - 200) / 540));
		ctx.clearRect(0, 0, WIDTH, HEIGHT);
		// Tra due fasi cambiano solo i fili: non ristampare mille glifi a ogni frame.
		if (!reduced && dissolve === 0 && progress === cachedProgress) {
			ctx.globalAlpha = 1;
			ctx.drawImage(layer, 0, 0, WIDTH, HEIGHT);
		} else {
			drawStone(elapsed, dissolve);
			if (!reduced && elapsed >= 560 && dissolve === 0 && progress === target) {
				cache.clearRect(0, 0, layer.width, layer.height);
				cache.drawImage(canvas, 0, 0);
				cachedProgress = progress;
			}
		}
		// Fili discontinui ai lati della pietra. Nessun rumore rigenerato per fotogramma.
		if (reduced) return;
		distance += dt * (0.085 + flow * 0.07);
		ctx.fillStyle = ochre;
		for (let i = 0; i < 48; i++) {
			const x = (distance * (1 + (i % 5) * 0.12) + i * 137) % WIDTH;
			const edge = Math.min(x, WIDTH - x);
			if (edge >= 164) continue;
			const y = HEIGHT / 2 + ((i * 17) % 25 - 12) * CELL * (1.3 - edge / 190);
			ctx.globalAlpha = (1 - dissolve) * Math.sin(Math.PI * edge / 164) * (0.35 + flow * 0.45);
			ctx.fillText('·:−+'[i % 4], x, y);
		}
		if (dissolve < 1) raf = requestAnimationFrame(draw);
	}

	(stone ??= sampleStone()).then((cells) => {
		if (disposed) return;
		glyphs = cells;
		draw(performance.now());
	}, () => {
		// La rotta e la fase restano leggibili anche se la WebView non decodifica la foto.
		stone = undefined;
	});

	return {
		setState(nextProgress, nextFlow) {
			target = nextProgress;
			flow = nextFlow;
			if (reduced) draw(performance.now());
		},
		arrive() {
			arrival = performance.now();
			target = 1;
		},
		dispose() {
			disposed = true;
			cancelAnimationFrame(raf);
		}
	};
}
