#!/usr/bin/env node
// `npm run verify:changed` (PERF-024): dal merge-base di origin/main piu' il
// working tree sceglie, nell'ordine, solo i controlli che i file cambiati
// richiedono. `--list` stampa il piano senza eseguirlo.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectDependencies, createImportCache } from './import-graph.mjs';
import { listRepoFiles } from './source-files.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const VERSION_FILES = new Set([
	'package.json',
	'src-tauri/Cargo.toml',
	'src-tauri/Cargo.lock',
	'src-tauri/tauri.conf.json'
]);
const CHANGELOG_FILES = new Set(['CHANGELOG.md', 'CHANGELOG.en.md']);
const RUNNER_HARNESS_FILES = new Set([
	'test/register-alias.mjs',
	'test/alias-hooks.mjs',
	'test/runes-shim.mjs',
	'test/exit-timers.mjs',
	'test/transpile-ts.mjs',
	'scripts/run-smoke-tests.mjs',
	'scripts/run-cached-tests.mjs'
]);
const CHANGELOG_TESTS = ['update-news.test.ts', 'release-changelog.test.ts'];

const normalizePath = (value) => String(value).replace(/\\/g, '/').replace(/^\.\//, '');

/** I tipi servono per file TypeScript/Svelte di src, vite.config.ts o configurazioni. */
export function pathsNeedTypes(changedPaths) {
	return changedPaths.some((raw) => {
		const path = normalizePath(raw);
		if (/^(?:tsconfig(?:\.[^/]+)?\.json|svelte\.config\.(?:js|ts)|vite\.config\.(?:ts|js))$/.test(path)) return true;
		return (path.startsWith('src/') || path === 'vite.config.ts') && /\.(ts|svelte)$/.test(path);
	});
}

/**
 * Moduli Rust cambiati: `null` se src-tauri non e' toccato, altrimenti il
 * filtro comune per `cargo test` o `null` quando serve la suite intera.
 */
export function rustPlanFor(changedPaths) {
	const touched = changedPaths.filter((path) => normalizePath(path).startsWith('src-tauri/'));
	if (touched.length === 0) return null;
	const modules = [];
	let full = false;
	for (const raw of touched) {
		const path = normalizePath(raw);
		if (!path.startsWith('src-tauri/src/') || !path.endsWith('.rs')) {
			full = true;
			continue;
		}
		const rel = path.slice('src-tauri/src/'.length, -'.rs'.length);
		if (rel === 'lib' || rel === 'main') {
			full = true;
			continue;
		}
		const base = rel.endsWith('/mod') ? rel.slice(0, -'/mod'.length) : rel;
		if (!base) {
			full = true;
			continue;
		}
		modules.push(base.split('/').join('::'));
	}
	if (full || modules.length === 0) return { filter: null, modules };
	let prefix = modules[0].split('::');
	for (const modulePath of modules.slice(1)) {
		const parts = modulePath.split('::');
		let index = 0;
		while (index < prefix.length && index < parts.length && prefix[index] === parts[index]) index++;
		prefix = prefix.slice(0, index);
	}
	return {
		filter: prefix.length > 0 ? `${prefix.join('::')}::` : null,
		modules
	};
}

function listTestFiles(root) {
	return readdirSync(join(root, 'test'))
		.filter((name) => name.endsWith('.test.ts') && name !== 'smoke.test.ts')
		.sort();
}

function sourceText(root, rel, cache) {
	if (!cache.has(rel)) {
		let text = '';
		try {
			text = readFileSync(join(root, rel), 'utf8');
		} catch {}
		cache.set(rel, text);
	}
	return cache.get(rel);
}

/**
 * Test da eseguire per i file cambiati: import esatti per i test senza accesso
 * a file/processi; per gli altri, nome del file cambiato nel sorgente oppure
 * qualsiasi modifica fuori da docs/ e site/ (non escludibile con certezza).
 */
export function selectTestsForChanges(root, changedPaths) {
	const changed = new Set(changedPaths.map(normalizePath));
	if (changed.size === 0) return [];
	const changedList = [...changed];
	const tests = listTestFiles(root);
	const runnerChanged = changedList.some((path) => RUNNER_HARNESS_FILES.has(path));
	const outsideDocsSite = changedList.some((path) => !path.startsWith('docs/') && !path.startsWith('site/'));
	const basenames = changedList.map((path) => path.slice(path.lastIndexOf('/') + 1)).filter(Boolean);
	let inventory;
	try {
		inventory = new Set(listRepoFiles(root));
	} catch {
		return tests;
	}
	const selected = [];
	const cache = createImportCache();
	const textCache = new Map();
	for (const name of tests) {
		const entry = `test/${name}`;
		if (runnerChanged) {
			selected.push(name);
			continue;
		}
		const deps = collectDependencies(root, [entry], { inventory, cache });
		if (!deps.exact) {
			if (outsideDocsSite) {
				selected.push(name);
				continue;
			}
			const files = deps.files.length > 0 ? deps.files : [entry];
			if (files.some((file) => basenames.some((base) => sourceText(root, file, textCache).includes(base)))) {
				selected.push(name);
			}
			continue;
		}
		if (deps.files.some((file) => changed.has(file))) selected.push(name);
	}
	return selected;
}

function shellDisplay(root, command, args) {
	const show = (value) => String(value).replace(`${root}/`, '').replace(`${root}\\`, '');
	return [command, ...args].map((part) => {
		const text = show(part);
		return /\s/.test(text) ? `"${text}"` : text;
	}).join(' ');
}

/**
 * Costruisce il piano di verify:changed. Ogni passo e' eseguito una volta,
 * nell'ordine: test, tipi, cargo check, cargo test, versione, changelog.
 */
export function buildPlan({ root = ROOT, changedPaths = [], branch = null } = {}) {
	const changed = [...new Set(changedPaths.map(normalizePath))].sort();
	const onBranch = Boolean(branch) && branch !== 'main';
	const steps = [];
	const nodeStep = (id, title, args) => ({
		id,
		title,
		command: process.execPath,
		args,
		display: shellDisplay(root, 'node', args)
	});

	const tests = selectTestsForChanges(root, changed);
	const changelogChanged = changed.some((path) => CHANGELOG_FILES.has(path));
	const extraChangelogTests = changelogChanged
		? CHANGELOG_TESTS.filter((name) => !tests.includes(name))
		: [];
	if (tests.length > 0) {
		steps.push(nodeStep(
			'tests',
			`Test (${tests.length} file)`,
			[join(root, 'scripts', 'run-cached-tests.mjs'), ...tests.flatMap((name) => ['--file', name])]
		));
	}
	if (pathsNeedTypes(changed)) {
		steps.push(nodeStep('types', 'Tipi', [join(root, 'scripts', 'run-cached-check.mjs')]));
	}
	const rust = rustPlanFor(changed);
	if (rust) {
		const cargoCheck = {
			id: 'cargo-check',
			title: 'Cargo check',
			command: 'cargo',
			args: ['check', '--manifest-path', 'src-tauri/Cargo.toml'],
			display: 'cargo check --manifest-path src-tauri/Cargo.toml'
		};
		steps.push(cargoCheck);
		if (rust.filter === null && onBranch) {
			// Su un ramo la suite Rust intera gira nel cloud dopo il push:
			// `npm run verify:cloud` ne aspetta l'esito (PERF-027).
			cargoCheck.note = 'La suite Rust completa gira nel cloud con `npm run verify:cloud` dopo il push.';
		} else {
			steps.push({
				id: 'cargo-test',
				title: rust.filter ? `Cargo test (${rust.filter})` : 'Cargo test (suite intera)',
				command: 'cargo',
				args: [
					'test', '--manifest-path', 'src-tauri/Cargo.toml',
					...(rust.filter ? [rust.filter] : [])
				],
				display: `cargo test --manifest-path src-tauri/Cargo.toml${rust.filter ? ` ${rust.filter}` : ''}`
			});
		}
	}
	if (changed.some((path) => VERSION_FILES.has(path))) {
		steps.push(nodeStep('version', 'Allineamento versioni', [join(root, 'scripts', 'release.mjs'), '--check']));
	}
	if (extraChangelogTests.length > 0) {
		steps.push(nodeStep(
			'changelog',
			'Changelog',
			[join(root, 'scripts', 'run-cached-tests.mjs'), ...extraChangelogTests.flatMap((name) => ['--file', name])]
		));
	}
	return steps;
}

export function formatPlan(steps) {
	if (steps.length === 0) return 'Nessun controllo necessario per i file cambiati.';
	return steps.map((step, index) => {
		const note = step.note ? `\n   ${step.note}` : '';
		return `${index + 1}. [${step.id}] ${step.title}\n   ${step.display}${note}`;
	}).join('\n');
}

function runGit(root, args) {
	const result = spawnSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 16 * 1024 * 1024,
		windowsHide: true
	});
	if (result.error || result.status !== 0) {
		throw new Error(`git ${args[0]} non riuscito: ${result.error?.message || (result.stderr || '').trim()}`);
	}
	return result.stdout;
}

export function changedPathsFromGit(root = ROOT) {
	const baseResult = spawnSync('git', ['merge-base', 'HEAD', 'origin/main'], {
		cwd: root, encoding: 'utf8', windowsHide: true
	});
	if (baseResult.error || baseResult.status !== 0 || !baseResult.stdout.trim()) {
		throw new Error('origin/main non trovato: esegui `git fetch origin main` e riprova.');
	}
	const base = baseResult.stdout.trim();
	const tracked = runGit(root, ['diff', '--name-only', '--no-renames', '-z', base]);
	const untracked = runGit(root, ['ls-files', '--others', '--exclude-standard', '-z']);
	const paths = [...new Set([...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean))]
		.map(normalizePath)
		.sort();
	const branchResult = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], {
		cwd: root, encoding: 'utf8', windowsHide: true
	});
	const branch = !branchResult.error && branchResult.status === 0 ? branchResult.stdout.trim() || null : null;
	return { base, paths, branch };
}

export function executePlan(steps, { root = ROOT } = {}) {
	const results = [];
	let failed = false;
	for (const step of steps) {
		console.log(`\n[verify:changed] ${step.title}\n  ${step.display}`);
		if (step.note) console.log(`  ${step.note}`);
		const startedAt = Date.now();
		const result = spawnSync(step.command, step.args, {
			cwd: root,
			stdio: 'inherit',
			env: process.env,
			windowsHide: true
		});
		const durationMs = Date.now() - startedAt;
		const ok = !result.error && result.status === 0;
		results.push({ id: step.id, title: step.title, durationMs, ok, status: result.status, error: result.error?.message });
		if (!ok) {
			if (result.error) console.error(`[verify:changed] ${step.title}: ${result.error.message}`);
			failed = true;
			break;
		}
	}
	console.log('\nRiepilogo verify:changed:');
	for (const result of results) {
		const status = result.ok ? 'OK' : `FALLITO${result.status !== null && result.status !== undefined ? ` (${result.status})` : ''}`;
		console.log(`  - ${result.title}: ${(result.durationMs / 1000).toFixed(1)}s ${status}`);
	}
	const total = results.reduce((sum, result) => sum + result.durationMs, 0);
	console.log(`  Totale: ${(total / 1000).toFixed(1)}s`);
	return { ok: !failed, results };
}

function printHelp() {
	console.log(`Uso: npm run verify:changed -- [--list]

  --list   Stampa il piano dei controlli senza eseguirlo
  --help   Mostra questo aiuto
`);
}

function cliMain() {
	const argv = process.argv.slice(2);
	let listOnly = false;
	for (const arg of argv) {
		if (arg === '--list') listOnly = true;
		else if (arg === '--help' || arg === '-h') {
			printHelp();
			return;
		} else {
			console.error(`Opzione sconosciuta: ${arg}`);
			process.exitCode = 1;
			return;
		}
	}
	try {
		const { base, paths, branch } = changedPathsFromGit(ROOT);
		const plan = buildPlan({ root: ROOT, changedPaths: paths, branch });
		if (listOnly) {
			console.log(`Piano verify:changed (merge-base origin/main: ${base.slice(0, 8)}, ${paths.length} file cambiati)`);
			console.log(formatPlan(plan));
			return;
		}
		if (plan.length === 0) {
			console.log('Nessun controllo necessario per i file cambiati.');
			return;
		}
		const outcome = executePlan(plan, { root: ROOT });
		if (!outcome.ok) process.exitCode = 1;
	} catch (error) {
		console.error(`verify:changed: ${error?.message || error}`);
		process.exitCode = 1;
	}
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) cliMain();
