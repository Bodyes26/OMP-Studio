/**
 * Scena ASCII del passaggio fra macchine (R-MI-81).
 *
 * Stessa lingua visiva della rovina del sito e del setup (rampa, ocra, cella
 * monospazio): due computer di caratteri e un flusso che va dal primo al
 * secondo. Lo schermo di partenza si spegne man mano che le fasi avanzano,
 * quello di arrivo si accende; all'arrivo il flusso si ferma, lo schermo di
 * arrivo si riempie e la scena si scioglie a celle.
 *
 * Un solo orologio (rAF, a 30 fotogrammi: i caratteri non guadagnano nulla dai
 * 60). Con movimento ridotto si disegna una volta per stato, senza flusso.
 */

const RAMP = ' .:-=+*#%@';
const TRAIL = '@%#*+=-:.';
// `var(--font-mono)` non viene risolto dentro un canvas: lo stack va scritto per esteso.
const FONT_STACK = "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace";
const FONT_SIZE = 12;
const LINE = 15;
const COLS = 76;
const ROWS = 15;
const SCREEN_W = 22;
const SCREEN_H = 9;
const TOP = 1;
const LEFT_X = 2;
const RIGHT_X = COLS - 2 - SCREEN_W;
const CABLE_FROM = LEFT_X + SCREEN_W + 1;
const CABLE_TO = RIGHT_X - 2;
const CABLE_Y = TOP + 4;
const NAME_ROW = TOP + SCREEN_H + 3;
const FRAME_MS = 1000 / 30;
const ARRIVE_MS = 260;
const DISSOLVE_MS = 520;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

function hash(a: number, b: number): number {
	let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
	h ^= h >>> 15;
	h = Math.imul(h, 0x2c1b3c6d);
	return ((h ^ (h >>> 12)) >>> 0) / 4294967296;
}

/** Il cavo si alza a meta' strada: un arco basso fra i due schermi. */
function cableRow(col: number): number {
	const u = clamp((col - CABLE_FROM) / (CABLE_TO - CABLE_FROM));
	return CABLE_Y - Math.round(Math.sin(u * Math.PI) * 2);
}

function label(name: string): string {
	const max = SCREEN_W + 4;
	return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

interface Packet {
	/** Posizione lungo il cavo, 0 = partenza, 1 = arrivo. */
	u: number;
	/** Avanzamento al secondo, in frazioni di cavo. */
	speed: number;
	trail: number;
}

export interface TransitScene {
	/** `progress` 0–1 sposta la carica fra gli schermi; `flow` 0–1 la densita' del flusso. */
	setState(progress: number, flow: number): void;
	/** La copia di arrivo e' pronta: il flusso si ferma e la scena si scioglie. */
	arrive(): void;
	dispose(): void;
}

export function mountTransitScene(
	canvas: HTMLCanvasElement,
	options: { from: string; to: string; reduced: boolean }
): TransitScene {
	const ctx = canvas.getContext('2d');
	if (!ctx) return { setState() {}, arrive() {}, dispose() {} };
	// I colori arrivano dal tema attraverso il CSS del canvas: `color`,
	// `outline-color` e `column-rule-color` risolvono le variabili (anche
	// `light-dark()`) in colori che il canvas sa leggere.
	const style = getComputedStyle(canvas);
	const ink = style.color;
	const glow = style.outlineColor;
	const faint = style.columnRuleColor;
	const font = `${FONT_SIZE}px ${FONT_STACK}`;
	const dpr = Math.min(2, devicePixelRatio || 1);
	let cell = 7.2;

	function layout(): void {
		ctx!.font = font;
		cell = Math.ceil(ctx!.measureText('M').width * 10) / 10 || 7.2;
		canvas.width = Math.ceil(COLS * cell * dpr);
		canvas.height = Math.ceil(ROWS * LINE * dpr);
		canvas.style.width = `${Math.ceil(COLS * cell)}px`;
	}
	layout();

	const fromName = label(options.from);
	const toName = label(options.to);
	let progress = 0;
	let flow = 0.4;
	let leftCharge = 1;
	let rightCharge = 0.12;
	let arrivedAt: number | null = null;
	let packets: Packet[] = [];
	let spawnDebt = 0;
	let last = 0;
	let raf = 0;
	let disposed = false;

	function put(ch: string, col: number, row: number, color: string, alpha: number, dissolve: number): void {
		if (ch === ' ' || alpha <= 0.02) return;
		// Scioglimento a celle: ogni cella ha la sua soglia, quelle sul bordo
		// della soglia diventano un carattere a caso prima di sparire.
		const threshold = hash(col * 31 + 7, row * 17 + 3);
		if (dissolve > 0) {
			if (threshold < dissolve - 0.08) return;
			if (threshold < dissolve) {
				ch = RAMP[1 + ((hash(col, row + Math.floor(dissolve * 40)) * 9) | 0)];
				color = glow;
			}
		}
		ctx!.globalAlpha = alpha;
		ctx!.fillStyle = color;
		ctx!.fillText(ch, col * cell, row * LINE + 2);
	}

	function drawMonitor(x: number, charge: number, name: string, t: number, dissolve: number): void {
		const right = x + SCREEN_W - 1;
		const bottom = TOP + SCREEN_H - 1;
		for (let col = x; col <= right; col++) {
			const edge = col === x || col === right;
			put(edge ? '.' : '-', col, TOP, faint, 0.9, dissolve);
			put(edge ? "'" : '-', col, bottom, faint, 0.9, dissolve);
		}
		for (let row = TOP + 1; row < bottom; row++) {
			put('|', x, row, faint, 0.9, dissolve);
			put('|', right, row, faint, 0.9, dissolve);
		}
		// Schermo: rumore di caratteri che respira, con una riga di scansione
		// che scende. La carica decide quanto e' acceso.
		const scan = TOP + 1 + (Math.floor(t / 140) % (SCREEN_H - 2));
		for (let row = TOP + 1; row < bottom; row++) {
			for (let col = x + 1; col < right; col++) {
				const phase = hash(col, row) * Math.PI * 2;
				let v = charge * (0.5 + 0.5 * Math.sin(t * 0.0035 + phase + row * 0.6));
				if (row === scan) v += 0.25 * charge;
				v = clamp(v);
				const index = Math.round(v * (RAMP.length - 1));
				put(RAMP[index], col, row, v > 0.62 ? glow : ink, 0.3 + 0.6 * v, dissolve);
			}
		}
		const center = x + Math.floor(SCREEN_W / 2);
		const neck = '|    |';
		const base = ".-'------'-.";
		for (let i = 0; i < neck.length; i++) put(neck[i], center - 3 + i, bottom + 1, faint, 0.9, dissolve);
		for (let i = 0; i < base.length; i++) put(base[i], center - 6 + i, bottom + 2, faint, 0.9, dissolve);
		const start = center - Math.floor(name.length / 2);
		for (let i = 0; i < name.length; i++) put(name[i], start + i, NAME_ROW, ink, 0.95, dissolve);
	}

	function drawCable(dissolve: number, flowing: boolean): void {
		for (let col = CABLE_FROM; col <= CABLE_TO; col++) put('-', col, cableRow(col), faint, 0.45, dissolve);
		if (!flowing) {
			// Fermo: tre teste lungo il cavo dicono il verso senza movimento.
			for (const u of [0.3, 0.55, 0.8]) {
				const col = Math.round(CABLE_FROM + u * (CABLE_TO - CABLE_FROM));
				put('>', col, cableRow(col), glow, 1, dissolve);
			}
			return;
		}
		for (const packet of packets) {
			const head = CABLE_FROM + packet.u * (CABLE_TO - CABLE_FROM);
			for (let i = 0; i < packet.trail; i++) {
				const col = Math.round(head) - i;
				if (col < CABLE_FROM || col > CABLE_TO) continue;
				const fade = 1 - i / packet.trail;
				put(TRAIL[Math.min(i, TRAIL.length - 1)], col, cableRow(col), i === 0 ? glow : ink, 0.25 + 0.75 * fade, dissolve);
			}
		}
	}

	function step(dt: number): void {
		const target = arrivedAt === null ? progress : 1;
		// Le cariche inseguono la fase: uno schermo si spegne, l'altro si accende.
		const k = 1 - Math.exp(-dt / (arrivedAt === null ? 420 : 120));
		leftCharge += (1 - 0.75 * target - leftCharge) * k;
		rightCharge += (0.08 + 0.92 * target - rightCharge) * k;
		for (const packet of packets) packet.u += packet.speed * (dt / 1000);
		packets = packets.filter((packet) => packet.u < 1.15);
		if (arrivedAt !== null) return;
		spawnDebt += (dt / 1000) * (3 + 15 * flow);
		while (spawnDebt >= 1) {
			spawnDebt -= 1;
			packets.push({ u: -0.02, speed: 0.55 + Math.random() * 0.45 + flow * 0.35, trail: 3 + ((Math.random() * 5) | 0) });
		}
	}

	function draw(now: number): void {
		const dissolve = arrivedAt === null ? 0 : smooth(clamp((now - arrivedAt - ARRIVE_MS) / DISSOLVE_MS));
		ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx!.clearRect(0, 0, COLS * cell, ROWS * LINE);
		ctx!.font = font;
		ctx!.textBaseline = 'top';
		const t = options.reduced ? 0 : now;
		drawMonitor(LEFT_X, leftCharge, fromName, t, dissolve);
		drawMonitor(RIGHT_X, rightCharge, toName, t, dissolve);
		drawCable(dissolve, !options.reduced && arrivedAt === null);
		ctx!.globalAlpha = 1;
	}

	function frame(now: number): void {
		if (disposed) return;
		raf = requestAnimationFrame(frame);
		if (last && now - last < FRAME_MS) return;
		const dt = last ? Math.min(100, now - last) : FRAME_MS;
		last = now;
		step(dt);
		draw(now);
		if (arrivedAt !== null && now - arrivedAt > ARRIVE_MS + DISSOLVE_MS) {
			cancelAnimationFrame(raf);
		}
	}

	function still(): void {
		// Movimento ridotto: le cariche vanno subito al valore della fase.
		const target = arrivedAt === null ? progress : 1;
		leftCharge = 1 - 0.75 * target;
		rightCharge = 0.08 + 0.92 * target;
		draw(performance.now());
	}

	if (options.reduced) still();
	else raf = requestAnimationFrame(frame);

	// Il font monospazio puo' arrivare dopo il primo disegno: si rimisura la cella.
	void document.fonts?.load(font).then(() => {
		if (disposed) return;
		layout();
		if (options.reduced) still();
	});

	return {
		setState(nextProgress, nextFlow) {
			progress = clamp(nextProgress);
			flow = clamp(nextFlow);
			if (options.reduced) still();
		},
		arrive() {
			if (arrivedAt !== null) return;
			arrivedAt = performance.now();
			if (options.reduced) still();
		},
		dispose() {
			disposed = true;
			cancelAnimationFrame(raf);
		}
	};
}
