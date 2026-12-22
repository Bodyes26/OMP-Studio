import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { alignLines, createRelocator, hunksOf } from '../src/lib/editor/relocate.ts';
import { declaredName, symbolRulesFor } from '../src/lib/editor/symbols.ts';

const fn = (name: string, body: string[]) => [`export function ${name}() {`, ...body.map((line) => `\t${line}`), '}', ''];
const ALFA = fn('alfa', ['const uno = 1;', 'return uno;']);
const BETA = fn('beta', ['const due = leggi();', 'if (!due) return null;', 'return due * 2;']);
const GAMMA = fn('gamma', ['return "gamma finale";']);

function relocate(before: string[], after: string[], text: string, path = 'src/a.ts') {
	const line = before.findIndex((entry) => entry.includes(text)) + 1;
	assert.ok(line > 0);
	const result = createRelocator(path, before, after, alignLines(before, after))(line);
	return { ...result, text: after[result.line - 1] };
}

function apply(before: string[], after: string[]): string[] {
	const out = [...before];
	for (const hunk of hunksOf(alignLines(before, after), after.length).reverse()) {
		out.splice(hunk.start, hunk.end - hunk.start, ...after.slice(hunk.newStart, hunk.newEnd));
	}
	return out;
}

describe('Posizione di lettura dopo una modifica esterna (EDC-001, EDC-002)', () => {
	const before = [...ALFA, ...BETA, ...GAMMA];

	it('segue il codice quando sopra arrivano 50 righe', () => {
		const added = Array.from({ length: 50 }, (_, i) => `const nuova${i} = ${i};`);
		const found = relocate(before, [...added, ...before], 'if (!due)');
		assert.equal(found.text, '\tif (!due) return null;');
		assert.equal(found.removed, null);
	});

	it('segue una funzione messa in un altro punto del file', () => {
		const found = relocate(before, [...ALFA, ...GAMMA, ...fn('delta', ['return 4;', 'return 5;']), ...BETA], 'if (!due)');
		assert.equal(found.text, '\tif (!due) return null;');
	});

	it('segue una funzione rinominata', () => {
		const renamed = BETA.map((line) => line.replace('beta', 'raddoppia'));
		const found = relocate(before, ['// intro', ...ALFA, ...renamed, ...GAMMA], 'function beta');
		assert.equal(found.text, 'export function raddoppia() {');
		assert.equal(found.removed, null);
	});

	it('trova per nome una funzione riscritta', () => {
		const found = relocate(before, ['// intro', ...ALFA, ...fn('beta', ['return calcola();']), ...GAMMA], 'function beta');
		assert.equal(found.text, 'export function beta() {');
	});

	it('dichiara rimossa una funzione che non c e piu e resta vicino', () => {
		const found = relocate(before, [...ALFA, ...GAMMA], 'if (!due)');
		assert.equal(found.removed, 'beta');
		assert.ok(found.line >= 1 && found.line <= ALFA.length + GAMMA.length);
	});

	it('funziona senza dichiarazioni riconosciute e con file svuotato', () => {
		const text = ['Primo paragrafo', '', 'Secondo paragrafo', '', 'Terzo paragrafo'];
		assert.equal(relocate(text, ['Titolo', '', ...text], 'Secondo', 'note.txt').text, 'Secondo paragrafo');
		assert.equal(relocate(text, [''], 'Secondo', 'note.txt').line, 1);
	});

	it('le sostituzioni ricostruiscono sempre il file nuovo', () => {
		let seed = 7;
		const next = (max: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % max;
		for (let round = 0; round < 3000; round++) {
			const a = Array.from({ length: next(14) + 1 }, () => String.fromCharCode(97 + next(6)));
			const b = Array.from({ length: next(14) + 1 }, () => String.fromCharCode(97 + next(6)));
			assert.deepEqual(apply(a, b), b, `${a.join('')} -> ${b.join('')}`);
			const map = [...alignLines(a, b)].filter((line) => line !== -1);
			assert.ok(map.every((line, i) => i === 0 || line > map[i - 1]), 'allineamento crescente');
		}
	});

	it('riconosce le dichiarazioni nei componenti e in Visual Basic', () => {
		assert.equal(declaredName(symbolRulesFor('A.svelte'), '\tasync function salva() {'), 'salva');
		assert.equal(declaredName(symbolRulesFor('a.ts'), '\tconst interna = 1;'), null);
		assert.equal(declaredName(symbolRulesFor('A.vb'), '    Public Shared Function Calcola(x As Integer) As Integer'), 'Calcola');
		assert.equal(declaredName(symbolRulesFor('A.cs'), '    public async Task<int> Leggi(string x)'), 'Leggi');
	});
});
