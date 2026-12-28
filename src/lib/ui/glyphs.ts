/**
 * Materia comune della grafica 2.0 (docs/requisiti/grafica-2.md): caratteri dal
 * piu' tenue al piu' denso. Tutto e' deterministico: la stessa linea non cambia
 * forma fra un disegno e l'altro.
 */
export const GLYPH_RAMP = ':-=+*#%@';

/** Rumore stabile 0-1 per una coppia di interi. */
export function glyphNoise(a: number, b = 0): number {
	let x = Math.imul(a + 1, 374761393) + Math.imul(b + 7, 668265263);
	x = Math.imul(x ^ (x >>> 13), 1274126177);
	return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** Linea piena che si consuma verso destra; `hold` e' la parte che resta densa. */
export function erodedLine(length: number, seed = 1, hold = 0.04): string {
	let line = '';
	for (let i = 0; i < length; i++) {
		const at = i / length;
		const density = at < hold ? 1 : 1 - (at - hold) / (1 - hold);
		const level = density * density * 7.4 + (glyphNoise(i, seed) - 0.5) * 2.2;
		line += level > 0.9
			? GLYPH_RAMP[Math.min(7, Math.floor(level))]
			: glyphNoise(i, seed + 9) < density * 1.4 ? '·' : ' ';
	}
	return line;
}

/**
 * Fotogrammi dell'onda «al lavoro». Il primo ha la cresta al centro: e' quello
 * che resta con le animazioni spente.
 */
export function waveFrames(cells: number): string[] {
	const count = cells + 6;
	const start = Math.floor(cells / 2) + 3;
	return Array.from({ length: count }, (_, frame) => {
		const crest = ((start + frame) % count) - 3;
		return Array.from({ length: cells }, (_, i) => {
			const distance = Math.abs(i - crest);
			return distance === 0 ? '%' : distance === 1 ? '*' : distance === 2 ? '-' : '·';
		}).join('');
	});
}

const smooth = (v: number) => v * v * (3 - 2 * v);

/**
 * Rumore morbido 0-1: `glyphNoise` interpolato fra i nodi di un reticolo. Con un
 * periodo (in nodi) si ripete senza giunture, e una sola piastrella basta a
 * coprire una superficie grande quanto si vuole.
 */
export function glyphRelief(x: number, y: number, seed = 0, periodX = 0, periodY = 0): number {
	const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j);
	const i0 = periodX ? ((i % periodX) + periodX) % periodX : i;
	const i1 = periodX ? (i0 + 1) % periodX : i + 1;
	const j0 = periodY ? ((j % periodY) + periodY) % periodY : j;
	const j1 = periodY ? (j0 + 1) % periodY : j + 1;
	const a = seed * 31;
	return (glyphNoise(i0 + a, j0) * (1 - u) + glyphNoise(i1 + a, j0) * u) * (1 - v)
		+ (glyphNoise(i0 + a, j1) * (1 - u) + glyphNoise(i1 + a, j1) * u) * v;
}
