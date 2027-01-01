import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildPlan, formatPlan, rustPlanFor, selectTestsForChanges } from '../scripts/verify-changed.mjs';

describe('Piano di verify:changed (PERF-024)', () => {
	let root: string;

	const write = (rel: string, content: string) => {
		const path = join(root, rel);
		mkdirSync(join(path, '..'), { recursive: true });
		writeFileSync(path, content);
	};

	const stepIds = (paths: string[]) => buildPlan({ root, changedPaths: paths }).map((step) => step.id);
	const testsFor = (paths: string[]) => {
		const step = buildPlan({ root, changedPaths: paths }).find((item) => item.id === 'tests');
		return step ? step.args.filter((arg: string) => arg.endsWith('.test.ts')).map((arg: string) => arg) : [];
	};
	const cargoTest = (paths: string[]) => buildPlan({ root, changedPaths: paths }).find((step) => step.id === 'cargo-test');

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'omp-test-verify-changed-'));
		const init = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8', windowsHide: true });
		assert.equal(init.status, 0, init.stderr);
		write('.gitignore', '/.omp/\n');
		write('src/lib/alpha.ts', 'export const alpha = 1;\n');
		write('src/lib/beta.ts', 'export const beta = 1;\n');
		write('src/lib/ui.svelte', '<main>ciao</main>\n');
		write('test/alpha.test.ts', "import '../src/lib/alpha.ts';\n");
		write('test/beta.test.ts', "import '../src/lib/beta.ts';\n");
		write('scripts/release.mjs', 'export const release = true;\n');
		write('test/release-changelog.test.ts', "import '../scripts/release.mjs';\n");
		write('test/update-news.test.ts', 'export {};\n');
		write('test/alias-hooks.mjs', '// harness\n');
		write('src-tauri/Cargo.toml', '[package]\nname = "fixture"\n');
		write('src-tauri/src/lib.rs', 'pub fn lib() {}\n');
		write('src-tauri/src/git_read.rs', 'pub fn read() {}\n');
		write('src-tauri/src/git_state.rs', 'pub fn state() {}\n');
		write('src-tauri/src/agent_access/server.rs', 'pub fn serve() {}\n');
		write('CHANGELOG.md', '# Changelog\n');
		write('CHANGELOG.en.md', '# Changelog\n');
		write('package.json', '{"version":"1.0.0"}\n');
		write('docs/note.md', '# nota\n');
	});

	afterEach(() => {
		try { rmSync(root, { recursive: true, force: true }); } catch {}
	});

	it('sceglie test, tipi, Cargo e versioni/changelog dai soli file cambiati', () => {
		const table: Array<{ changed: string[]; ids: string[] }> = [
			{ changed: ['src/lib/alpha.ts'], ids: ['tests', 'types'] },
			{ changed: ['src/lib/ui.svelte'], ids: ['types'] },
			{ changed: ['docs/note.md'], ids: [] },
			{ changed: ['CHANGELOG.md'], ids: ['changelog'] },
			{ changed: ['package.json'], ids: ['version'] },
			{ changed: ['test/beta.test.ts'], ids: ['tests'] },
			{ changed: ['scripts/release.mjs'], ids: ['tests'] },
			{ changed: ['src-tauri/src/git_read.rs'], ids: ['cargo-check', 'cargo-test'] },
			{ changed: ['src-tauri/src/agent_access/server.rs'], ids: ['cargo-check', 'cargo-test'] },
			{ changed: ['src-tauri/src/lib.rs'], ids: ['cargo-check', 'cargo-test'] },
			{ changed: ['src-tauri/Cargo.toml'], ids: ['cargo-check', 'cargo-test', 'version'] },
			{ changed: ['src/lib/alpha.ts', 'CHANGELOG.md'], ids: ['tests', 'types', 'changelog'] },
			{ changed: ['test/alias-hooks.mjs'], ids: ['tests'] }
		];
		for (const row of table) {
			assert.deepEqual(stepIds(row.changed), row.ids, row.changed.join(', '));
		}
	});

	it('seleziona solo i test il cui grafo import raggiunge il file cambiato', () => {
		assert.deepEqual(testsFor(['src/lib/alpha.ts']), ['alpha.test.ts']);
		assert.deepEqual(testsFor(['src/lib/beta.ts']), ['beta.test.ts']);
		assert.deepEqual(testsFor(['scripts/release.mjs']), ['release-changelog.test.ts']);
		assert.deepEqual(testsFor(['test/beta.test.ts']), ['beta.test.ts']);
		assert.deepEqual(testsFor(['src/lib/ui.svelte']), []);
		assert.deepEqual(testsFor(['docs/note.md']), []);
		assert.deepEqual(testsFor(['test/alias-hooks.mjs']).sort(), [
			'alpha.test.ts', 'beta.test.ts', 'release-changelog.test.ts', 'update-news.test.ts'
		]);
	});

	it('filtra cargo test per modulo Rust cambiato e usa la suite intera quando serve', () => {
		assert.equal(cargoTest(['src-tauri/src/git_read.rs'])?.args.at(-1), 'git_read::');
		assert.equal(cargoTest(['src-tauri/src/agent_access/server.rs'])?.args.at(-1), 'agent_access::server::');
		assert.equal(cargoTest(['src-tauri/src/lib.rs'])?.args.at(-1), 'src-tauri/Cargo.toml');
		assert.equal(cargoTest(['src-tauri/src/git_read.rs', 'src-tauri/src/git_state.rs'])?.args.at(-1), 'src-tauri/Cargo.toml');
		assert.deepEqual(stepIds(['src-tauri/Cargo.toml']), ['cargo-check', 'cargo-test', 'version']);
		assert.deepEqual(rustPlanFor(['src/lib/alpha.ts']), null);
		assert.deepEqual(rustPlanFor(['src-tauri/src/agent_access/server.rs']), {
			filter: 'agent_access::server::',
			modules: ['agent_access::server']
		});
	});

	it('un test con import non risolvibile si esegue per modifiche di codice ma non per docs', () => {
		write('test/dinamico.test.ts', "const carica = (p: string) => import(p);\nexport { carica };\n");
		assert.ok(selectTestsForChanges(root, ['src/lib/alpha.ts']).includes('dinamico.test.ts'));
		assert.ok(!selectTestsForChanges(root, ['docs/note.md']).includes('dinamico.test.ts'));
	});

	it('un test che legge file per percorso si esegue quando cambia quel file', () => {
		write('src-tauri/permissions/app-commands.toml', 'commands = []\n');
		write('src/lib/backend/commands.json', '[]\n');
		write('test/acl-coverage.test.ts', [
			"import { readFileSync } from 'node:fs';",
			"readFileSync('src-tauri/permissions/app-commands.toml', 'utf8');",
			"readFileSync('src/lib/backend/commands.json', 'utf8');"
		].join('\n'));
		assert.deepEqual(
			selectTestsForChanges(root, ['src-tauri/permissions/app-commands.toml']),
			['acl-coverage.test.ts']
		);

		write('docs/letto.md', 'contenuto\n');
		write('test/documento.test.ts', [
			"import { readFileSync } from 'node:fs';",
			"readFileSync('docs/letto.md', 'utf8');"
		].join('\n'));
		const docsSelection = selectTestsForChanges(root, ['docs/letto.md']);
		assert.ok(docsSelection.includes('documento.test.ts'), 'basename nel sorgente del test');
		assert.ok(!docsSelection.includes('acl-coverage.test.ts'), 'altro test non lo cita ne\' lo importa');
	});

	it('su un ramo la suite Rust intera lascia solo cargo check e rimanda a verify:cloud', () => {
		const mainPlan = buildPlan({ root, changedPaths: ['src-tauri/src/lib.rs'], branch: 'main' });
		assert.deepEqual(mainPlan.map((step) => step.id), ['cargo-check', 'cargo-test']);

		const branchPlan = buildPlan({ root, changedPaths: ['src-tauri/src/lib.rs'], branch: 'feature' });
		assert.deepEqual(branchPlan.map((step) => step.id), ['cargo-check']);
		assert.match(branchPlan[0].note ?? '', /verify:cloud/);
		assert.match(formatPlan(branchPlan), /verify:cloud/);

		const filtered = buildPlan({ root, changedPaths: ['src-tauri/src/git_read.rs'], branch: 'feature' });
		assert.deepEqual(filtered.map((step) => step.id), ['cargo-check', 'cargo-test']);
		assert.equal(filtered[0].note, undefined);
	});

	it('un changelog cambiato sceglie i suoi test e non li esegue due volte', () => {
		const plan = buildPlan({ root, changedPaths: ['CHANGELOG.md'] });
		assert.deepEqual(plan.map((step) => step.id), ['changelog']);
		const changelogFiles = plan[0].args.filter((arg: string) => arg.endsWith('.test.ts'));
		assert.deepEqual(changelogFiles, ['update-news.test.ts', 'release-changelog.test.ts']);

		const combined = buildPlan({ root, changedPaths: ['scripts/release.mjs', 'CHANGELOG.md'] });
		assert.deepEqual(combined.map((step) => step.id), ['tests', 'changelog']);
		const allFiles = combined.flatMap((step) => step.args.filter((arg: string) => arg.endsWith('.test.ts')));
		assert.deepEqual(allFiles.sort(), ['release-changelog.test.ts', 'update-news.test.ts']);
	});

	it('formatPlan stampa i comandi del piano o il messaggio di vuoto', () => {
		assert.match(formatPlan([]), /Nessun controllo/);
		const plan = buildPlan({ root, changedPaths: ['src/lib/alpha.ts'] });
		const text = formatPlan(plan);
		assert.match(text, /\[tests\]/);
		assert.match(text, /run-cached-tests\.mjs --file alpha\.test\.ts/);
		assert.match(text, /run-cached-check\.mjs/);
	});
});
