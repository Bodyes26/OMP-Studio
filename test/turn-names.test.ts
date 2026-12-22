import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nameFindings, namesToSearch, turnNames, type NameUsage } from '../src/lib/agent/turnNames.ts';
import { groupUsages } from '../src/lib/editor/symbolUsages.svelte.ts';

const edit = (id: number, path: string, diff: string, isError = false) =>
	({ id, kind: 'tool', toolCallId: `c${id}`, toolName: 'edit', args: { path }, running: false, result: { content: [], isError, details: { path, diff } } }) as any;
const turn = (...tools: any[]) => [{ id: 1, kind: 'user', content: 'Fai', images: [] }, ...tools] as any[];
const use = (name: string, path: string, line: number, text: string): NameUsage => ({ name, path, line, text });
const names = (entries: any[]) => {
	const { added, removed } = turnNames(entries, 1);
	return { added: added.map((n) => n.name), removed: removed.map((n) => n.name) };
};

describe('Nomi da ricontrollare (EDC-005)', () => {
	it('distingue aggiunte, rimozioni e semplici spostamenti', () => {
		const found = names(turn(
			edit(2, 'src/a.ts', '-3|export function vecchia() {\n-9|function spostata() {\n+3|export function nuova() {'),
			edit(3, 'src/b.ts', '+1|function spostata() {'),
			edit(4, 'src/c.ts', '+1|function fallita() {', true)
		));
		assert.deepEqual(found, { added: ['nuova'], removed: ['vecchia'] });
	});

	it('legge i file di una modifica multipla e i file nuovi', () => {
		const multi = edit(2, 'src/a.ts', '');
		multi.result.details = { diff: 'x', perFileResults: [{ path: 'src/a.ts', diff: '+1|const primo = 1;' }, { path: 'src/b.rs', diff: '+1|    pub fn secondo() {' }] };
		const write = { ...edit(3, 'src/n.ts', ''), toolName: 'write', args: { path: 'src/n.ts', content: 'export const terzo = 1;\n' } };
		write.result = { content: [], details: {} };
		assert.deepEqual(names(turn(multi, write)).added, ['primo', 'secondo', 'terzo']);
	});

	it('non propone cio che chiama il framework, i test o un turno diverso', () => {
		const entries = turn(
			edit(2, 'src/lib.rs', ' 1|#[tauri::command]\n+2|pub fn comando() {\n+5|fn main() {'),
			edit(3, 'src/routes/+page.ts', '+1|export const prerender = true;'),
			edit(4, 'test/a.test.ts', '+1|function aiuto() {')
		);
		entries.push({ id: 9, kind: 'user', content: 'Altro' }, edit(10, 'src/z.ts', '+1|function dopo() {'));
		assert.deepEqual(names(entries), { added: [], removed: [] });
	});

	it('segnala solo cio che la ricerca dimostra', () => {
		const declared = turnNames(turn(edit(2, 'src/a.ts',
			'+1|export function sola() {\n+2|function usata() {\n+3|function troppi() {\n+4|function omonima() {\n-8|function campo() {\n-9|function alias() {\n-5|function tolta() {\n-6|function altrove() {\n-7|function citata() {')), 1);
		assert.deepEqual(namesToSearch(declared).slice(0, 5), ['campo', 'alias', 'tolta', 'altrove', 'citata']);
		const found = nameFindings(declared, {
			truncated: ['troppi'],
			usages: [
				use('sola', 'src/a.ts', 1, 'export function sola() {'),
				use('usata', 'src/a.ts', 2, 'function usata() {'),
				use('usata', 'src/b.ts', 4, "import('./a').then((m) => m.usata())"),
				use('troppi', 'src/a.ts', 3, 'function troppi() {'),
				use('omonima', 'src/a.ts', 4, 'function omonima() {'),
				use('omonima', 'src/x.ts', 1, 'function omonima() {'),
				use('tolta', 'src/c.ts', 8, '\ttolta();'),
				use('tolta', 'CHANGELOG.md', 1, 'tolta'),
				use('altrove', 'src/d.ts', 1, 'export const altrove = 1;'),
				use('altrove', 'src/e.ts', 2, 'altrove;'),
				use('campo', 'src/f.ts', 1, '\tcampo?: string;'),
				use('campo', 'src/f.ts', 9, 'item.campo'),
				use('alias', 'src/f.ts', 2, 'import { altro as alias } from "./x"'),
				use('citata', 'src/e.ts', 3, '// citata non serve piu')
			]
		});
		assert.deepEqual(found.unused.map((n) => [n.name, n.exported, n.line]), [['sola', true, 1]]);
		assert.deepEqual(found.dangling.map((n) => [n.name, n.usages.length]), [['tolta', 1]]);
	});
});

describe('Trova usi (EDC-004)', () => {
	it('raggruppa per cartella e file', () => {
		const groups = groupUsages([use('x', 'README.md', 1, 'x'), use('x', 'src/a.ts', 1, 'x'), use('x', 'src/a.ts', 5, 'x'), use('x', 'src/lib/b.ts', 2, 'x')]);
		assert.deepEqual(groups.map((g) => [g.folder, g.files.map((f) => [f.name, f.usages.length])]), [
			['', [['README.md', 1]]], ['src', [['a.ts', 2]]], ['src/lib', [['b.ts', 1]]]
		]);
	});
});
