import { describe, expect, it } from 'bun:test';
import { qrMatrix, qrSvg } from '../../../src/lib/remote/qr.ts';

describe('S73 QR per il punto della chat', () => {
	it('genera una matrice QR valida con i tre marcatori di posizione', () => {
		const matrix = qrMatrix('http://127.0.0.1:8787/h/abcdefghijklmnopqrstuvwxyz0123456789abcd');
		expect(matrix.length).toBeGreaterThanOrEqual(21);
		expect(matrix.every((row) => row.length === matrix.length)).toBe(true);
		// Marcatore in alto a sinistra: bordo 7x7 scuro con anello chiaro e 3x3 scuro.
		expect(matrix[0][0]).toBe(true);
		expect(matrix[0][6]).toBe(true);
		expect(matrix[1][1]).toBe(false);
		expect(matrix[2][2]).toBe(true);
		expect(matrix[3][3]).toBe(true);
		// Stessa stringa, stessa matrice; testo diverso cambia i moduli.
		expect(qrMatrix('hello')).toEqual(qrMatrix('hello'));
		expect(qrMatrix('hello')).not.toEqual(qrMatrix('hello!'));
	});

	it('disegna un SVG con area di silenzio e area bianca', () => {
		const svg = qrSvg('hello', { title: 'Apri <chat> & punto' });
		expect(svg).toContain('<svg');
		expect(svg).toContain('Apri &lt;chat&gt; &amp; punto');
		const size = qrMatrix('hello').length;
		expect(svg).toContain(`viewBox="0 0 ${size + 8} ${size + 8}"`);
	});
});
