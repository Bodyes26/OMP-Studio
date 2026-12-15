import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
fs.writeFileSync('src/lib/paraglide/messages.js', 'export const source = ' + JSON.stringify(source) + ';');
fs.writeFileSync('src/lib/paraglide/messages/en.js', 'export const en = ' + JSON.stringify(source) + ';');`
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
		assert.match(readFileSync(join(root, 'src', 'lib', 'paraglide', 'messages.js'), 'utf8'), /salve/);

		// Un output corrotto invalida il riuso anche con gli input invariati.
		writeFileSync(join(root, 'src', 'lib', 'paraglide', 'messages', 'en.js'), 'corrotto');
		await prepareFrontend(root, { stdio: 'ignore' });
		assert.equal(compileRuns(root), 3);
		assert.match(readFileSync(join(root, 'src', 'lib', 'paraglide', 'messages', 'en.js'), 'utf8'), /salve/);
	});
});
