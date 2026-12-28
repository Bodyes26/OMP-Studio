#!/usr/bin/env node
/**
 * Preparazione condivisa del frontend (Gate NL4 / NLC-002 / NLC-005):
 * Compila i messaggi Paraglide e sincronizza SvelteKit (.svelte-kit/tsconfig.json,
 * ambient.d.ts) in sequenza una sola volta prima di verifiche o test.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFileLock } from './file-lock.mjs';
import { killProcessTree } from './nightly-rust.mjs';
import { writeParaglideDeclarations } from './paraglide-declarations.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const PARAGLIDE_ARGS = [
	'compile',
	'--project', './project.inlang',
	'--outdir', './src/lib/paraglide',
	'--strategy', 'baseLocale',
	'--output-structure', 'locale-modules',
	'--disable-async-local-storage'
];
const CACHE_VERSION = 2;

function sha256(content) {
	return createHash('sha256').update(content).digest('hex');
}

function hashFile(filePath) {
	return sha256(readFileSync(filePath));
}

function listTree(root, base) {
	const entries = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
			if (entry.name === '.DS_Store') continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.isFile()) entries.push(relative(base, full).split(sep).join('/'));
		}
	};
	if (existsSync(root)) walk(root);
	return entries;
}

function hashOutputs(targetRoot) {
	const outdir = join(targetRoot, 'src', 'lib', 'paraglide');
	const outputs = {};
	for (const rel of listTree(outdir, outdir)) outputs[rel] = hashFile(join(outdir, rel));
	return outputs;
}

function hashInputs(targetRoot) {
	const hash = createHash('sha256');
	hash.update(`prepare-frontend-paraglide-v${CACHE_VERSION}\0`);
	hash.update(JSON.stringify(PARAGLIDE_ARGS));
	hash.update('\0');
	for (const pkg of [
		['@inlang', 'paraglide-js', 'package.json'],
		['@inlang', 'plugin-message-format', 'package.json'],
		['@inlang', 'plugin-message-format', 'dist', 'index.js'],
		['@inlang', 'sdk', 'package.json']
	]) {
		const filePath = join(targetRoot, 'node_modules', ...pkg);
		hash.update(`${pkg.join('/')}:${existsSync(filePath) ? hashFile(filePath) : 'missing'}\0`);
	}
	const addTree = (relDir, skipDirs = []) => {
		const base = join(targetRoot, relDir);
		hash.update(`tree:${relDir}\0`);
		const walk = (dir) => {
			for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
				if (entry.name === '.DS_Store') continue;
				if (entry.isDirectory()) {
					if (skipDirs.includes(entry.name)) continue;
					walk(join(dir, entry.name));
				} else if (entry.isFile()) {
					const rel = relative(base, join(dir, entry.name)).split(sep).join('/');
					hash.update(`${rel}:${hashFile(join(dir, entry.name))}\0`);
				}
			}
		};
		if (existsSync(base)) walk(base);
	};
	addTree('project.inlang', ['cache', '.lix']);
	addTree('messages');
	return hash.digest('hex');
}

function cacheFilePath(targetRoot) {
	return join(targetRoot, 'node_modules', '.cache', 'omp-studio', 'prepare-frontend-paraglide.json');
}

function paraglideIsCurrent(targetRoot, digest) {
	try {
		const cached = JSON.parse(readFileSync(cacheFilePath(targetRoot), 'utf8'));
		if (cached?.version !== CACHE_VERSION || cached?.inputsDigest !== digest || typeof cached.outputs !== 'object' || cached.outputs === null) return false;
		const current = hashOutputs(targetRoot);
		const keys = Object.keys(current);
		if (keys.length !== Object.keys(cached.outputs).length) return false;
		return keys.every((key) => cached.outputs[key] === current[key]);
	} catch {
		return false;
	}
}

function recordParaglideCache(targetRoot, digest) {
	try {
		const cachePath = cacheFilePath(targetRoot);
		mkdirSync(dirname(cachePath), { recursive: true });
		const tmp = `${cachePath}.${process.pid}.tmp`;
		writeFileSync(tmp, JSON.stringify({ version: CACHE_VERSION, inputsDigest: digest, outputs: hashOutputs(targetRoot) }));
		renameSync(tmp, cachePath);
	} catch {
		// La cache e' solo un'ottimizzazione: un errore non deve bloccare la preparazione.
	}
}

function execStep(executable, args, { cwd, signal, label, stdio }) {
	signal?.throwIfAborted();
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(executable, args, {
			cwd, stdio, windowsHide: true,
			detached: process.platform !== 'win32',
			env: { ...process.env, FORCE_COLOR: '1' }
		});
		const abort = () => killProcessTree(child);
		signal?.addEventListener('abort', abort, { once: true });
		if (signal?.aborted) abort();
		child.once('error', (error) => {
			signal?.removeEventListener('abort', abort);
			rejectPromise(error);
		});
		child.once('close', (code, sig) => {
			signal?.removeEventListener('abort', abort);
			if (signal?.aborted) rejectPromise(signal.reason || new Error(`${label} interrotto`));
			else if (code === 0 && !sig) resolvePromise();
			else rejectPromise(new Error(`[prepare-frontend] ${label} fallito (${code ?? sig})`));
		});
	});
}

/**
 * Compila Paraglide e sincronizza SvelteKit in sequenza.
 * @param {string} [root] Radice del progetto.
 * @param {{ signal?: AbortSignal }} [options] Opzioni con eventuale AbortSignal.
 */
export async function prepareFrontend(root, { signal, stdio = 'inherit' } = {}) {
	const targetRoot = root ? resolve(root) : ROOT;

	const paraglideBin = join(targetRoot, 'node_modules', '@inlang', 'paraglide-js', 'bin', 'run.js');
	if (!existsSync(paraglideBin)) {
		throw new Error(`[prepare-frontend] Paraglide non trovato in ${paraglideBin}`);
	}

	const svelteKitBin = join(targetRoot, 'node_modules', '@sveltejs/kit', 'svelte-kit.js');
	if (!existsSync(svelteKitBin)) {
		throw new Error(`[prepare-frontend] svelte-kit non trovato in ${svelteKitBin}`);
	}

	signal?.throwIfAborted();

	await withFileLock(join(targetRoot, 'node_modules', '.cache', 'omp-studio', 'prepare-frontend.lock'), async () => {
		// 1. Paraglide compile
		// Nei controlli ogni processo Node importa i messaggi: migliaia di moduli
		// piccoli moltiplicano l'I/O sotto antivirus. Il bundle produzione resta
		// al plugin Vite, con la sua struttura per messaggio e il tree-shaking.
		// Il riuso salta la compilazione solo se impronta degli input e contenuto
		// di ogni file generato coincidono: un file rimosso/ripristinato o
		// corrotto obbliga sempre a ricompilare.
		const inputsDigest = hashInputs(targetRoot);
		if (!paraglideIsCurrent(targetRoot, inputsDigest)) {
			const compile = (extra = []) => execStep(
				process.execPath,
				[paraglideBin, ...PARAGLIDE_ARGS, ...extra],
				{ cwd: targetRoot, signal, stdio, label: 'Paraglide compile' }
			);
			await compile();
			if (!(await writeParaglideDeclarations(targetRoot, join(targetRoot, 'src', 'lib', 'paraglide')))) {
				await compile(['--emit-ts-declarations']);
			}
			recordParaglideCache(targetRoot, inputsDigest);
		}

		// 2. SvelteKit sync
		await execStep(
			process.execPath,
			[svelteKitBin, 'sync'],
			{ cwd: targetRoot, signal, stdio, label: 'SvelteKit sync' }
		);
	}, { signal });
}


const isDirectCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectCli) {
	const projectRoot = ROOT;
	try {
		console.log(`[prepare-frontend] Preparazione frontend in ${projectRoot}...`);
		await prepareFrontend(projectRoot);
		console.log('[prepare-frontend] Frontend preparato con successo.');
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
