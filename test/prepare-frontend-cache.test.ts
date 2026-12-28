import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { declareMessageModule } from '../scripts/paraglide-declarations.mjs';
import { prepareFrontend } from '../scripts/prepare-frontend.mjs';

function write(path: string, content: string) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
}

function compileRuns(root: string): number {
	return Number(readFileSync(join(root, '.compile-runs'), 'utf8'));
}

describe('prepareFrontend: riuso validato di Paraglide', () => {
	let root: string;

	before(() => {
		root = mkdtempSync(join(tmpdir(), 'omp-prepare-frontend-'));
		write(join(root, 'project.inlang', 'settings.json'), '{"baseLocale":"en"}');
		write(join(root, 'messages', 'en.json'), '{"hello":"ciao"}');
		write(join(root, 'node_modules', '@inlang', 'paraglide-js', 'package.json'), '{"version":"test"}');
		write(join(root, 'node_modules', '@sveltejs', 'kit', 'svelte-kit.js'), "require('node:fs').writeFileSync('sync-runs', '1');");
		write(
			join(root, 'node_modules', '@inlang', 'paraglide-js', 'bin', 'run.js'),
			`const fs = require('node:fs');
const runs = fs.existsSync('.compile-runs') ? Number(fs.readFileSync('.compile-runs', 'utf8')) + 1 : 1;
fs.writeFileSync('.compile-runs', String(runs));
fs.mkdirSync('src/lib/paraglide/messages', { recursive: true });
const source = fs.readFileSync('messages/en.json', 'utf8');
fs.writeFileSync('src/lib/paraglide/messages.js', "export * from './messages/_index.js'");
const known = '/** @typedef {{}} HelloInputs */\\nexport const hello = /** @type {(inputs: HelloInputs) => string} */ (() => ' + JSON.stringify(source) + ');';
fs.writeFileSync('src/lib/paraglide/messages/en.js', source.includes('schema-nuovo') ? 'export function hello() {}' : known);
if (process.argv.includes('--emit-ts-declarations')) fs.writeFileSync('src/lib/paraglide/messages/en.d.ts', 'ufficiale');`
		);
		write(
			join(root, 'node_modules', '@inlang', 'paraglide-js', 'dist', 'compiler', 'emit-ts-declarations.js'),
			'export const emitTsDeclarations = async () => ({});'
		);
	});

	after(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it('salta la compilazione solo quando input e output restano identici', async () => {
		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), 1);

		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), 1, 'nessuna ricompilazione se input e output coincidono');

		// Un contenuto diverso con timestamp vecchio non deve passare la validazione.
		const messagePath = join(root, 'messages', 'en.json');
		writeFileSync(messagePath, '{"hello":"salve"}');
		const old = new Date('2000-01-01T00:00:00Z');
		utimesSync(messagePath, old, old);
		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), 2);
		assert.match(readFileSync(join(root, 'src', 'lib', 'paraglide', 'messages', 'en.js'), 'utf8'), /salve/);

		// Un output corrotto invalida il riuso anche con gli input invariati.
		writeFileSync(join(root, 'src', 'lib', 'paraglide', 'messages', 'en.js'), 'corrotto');
		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), 3);
		assert.match(readFileSync(join(root, 'src', 'lib', 'paraglide', 'messages', 'en.js'), 'utf8'), /salve/);
	});

	it('ricava le dichiarazioni senza una seconda compilazione e torna a quelle ufficiali se lo schema cambia', async () => {
		const declarations = join(root, 'src', 'lib', 'paraglide', 'messages', 'en.d.ts');
		assert.match(readFileSync(declarations, 'utf8'), /^export const hello: \(inputs: HelloInputs\) => string;$/m);

		const runs = compileRuns(root);
		writeFileSync(join(root, 'messages', 'en.json'), '{"hello":"schema-nuovo"}');
		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), runs + 2);
		assert.equal(readFileSync(declarations, 'utf8'), 'ufficiale');
	});

	it('due preparazioni insieme compilano una volta sola', async () => {
		writeFileSync(join(root, 'messages', 'en.json'), '{"hello":"insieme"}');
		const runs = compileRuns(root);
		await Promise.all([prepareFrontend(root, { stdio: 'ignore' }), prepareFrontend(root, { stdio: 'ignore' })]);
		assert.equal(compileRuns(root), runs + 1);
		assert.equal(existsSync(join(root, 'node_modules', '.cache', 'omp-studio', 'prepare-frontend.lock')), false);
	});

	it('non si blocca sul lock di un processo ucciso', async () => {
		// PID oltre il massimo di macOS, Linux e Windows: non puo' essere vivo.
		writeFileSync(join(root, 'node_modules', '.cache', 'omp-studio', 'prepare-frontend.lock'), '2147483646');
		await prepareFrontend(root, { stdio: 'ignore' });
	});
});

describe('declareMessageModule', () => {
	it('conserva tipi e commenti e ignora il testo dentro i commenti', () => {
		const source = [
			'/* eslint-disable */',
			"/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */",
			'/** @typedef {{ n: NonNullable<unknown> }} CountInputs */',
			'/**',
			'* | output |',
			'export const finto = 1',
			'*/',
			'export const count = /** @type {((inputs: CountInputs) => LocalizedString) & X<{}>} */ ((inputs) => {',
			'\treturn __it.count(inputs)',
			'});'
		].join('\n');
		assert.equal(
			declareMessageModule(source),
			[
				"export type LocalizedString = import('../runtime.js').LocalizedString;",
				'export type CountInputs = { n: NonNullable<unknown> };',
				'/**',
				'* | output |',
				'export const finto = 1',
				'*/',
				'export const count: ((inputs: CountInputs) => LocalizedString) & X<{}>;',
				''
			].join('\n')
		);
	});

	it('rifiuta una riga di esportazione che non riconosce', () => {
		assert.equal(declareMessageModule('export { a as "x.y" };'), null);
		assert.equal(declareMessageModule(''), null);
	});
});
