#!/usr/bin/env node
// Wrapper di `npm run check`: salta preparazione e svelte-check quando
// l'ultima esecuzione verde ha visto esattamente gli stessi input (PERF-024).
// `--force` ignora la cache; in CI la cache non si legge e non si scrive.

import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareFrontend } from './prepare-frontend.mjs';
import { executeCached } from './verify-cache.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function parseCheckArgs(argv) {
	const force = argv.includes('--force');
	return { force, args: argv.filter((arg) => arg !== '--force') };
}

function runSvelteCheck(root, args) {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(process.execPath, [
			join(root, 'node_modules', 'svelte-check', 'bin', 'svelte-check'),
			'--tsconfig', './tsconfig.json',
			...args
		], {
			cwd: root,
			stdio: 'inherit',
			env: { ...process.env, FORCE_COLOR: '1' }
		});
		child.once('error', (error) => rejectPromise(error));
		child.once('close', (code, signal) => {
			if (code === 0 && !signal) resolvePromise();
			else rejectPromise(new Error(`svelte-check fallito (${signal || code})`));
		});
	});
}

export async function runCachedCheck({ root = ROOT, argv = process.argv.slice(2), env = process.env } = {}) {
	const { force, args } = parseCheckArgs(argv);
	return executeCached({
		root,
		kind: 'check',
		key: 'check',
		args,
		force,
		env,
		requireGenerated: true,
		run: async () => {
			await prepareFrontend(root);
			await runSvelteCheck(root, args);
		}
	});
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
	runCachedCheck().then((result) => {
		if (result.skipped) {
			console.log("[check] Saltato: contenuto identico all'ultima verifica verde (cache locale). Usa --force per rieseguire.");
		}
	}).catch((error) => {
		console.error(`[check] ${error?.message || error}`);
		process.exitCode = 1;
	});
}
