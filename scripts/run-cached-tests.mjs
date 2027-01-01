#!/usr/bin/env node
// Wrapper di `npm test` (intera suite o `--file`): salta l'esecuzione quando
// l'ultima prova verde ha visto gli stessi input (PERF-024). Per `--file` la
// chiave sono gli import transitivi del test; se non si risolvono tutti, si
// usa l'intero insieme src/test/extensions/scripts. In CI la cache non si usa.

import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './run-smoke-tests.mjs';
import { executeCached } from './verify-cache.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function runSmokeTests(root, args) {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(process.execPath, [join(root, 'scripts', 'run-smoke-tests.mjs'), ...args], {
			cwd: root,
			stdio: 'inherit'
		});
		child.once('error', (error) => rejectPromise(error));
		child.once('close', (code, signal) => {
			if (code === 0 && !signal) return resolvePromise();
			const error = new Error(`smoke test falliti (${signal || code})`);
			error.exitCode = typeof code === 'number' && code !== 0 ? code : 1;
			rejectPromise(error);
		});
	});
}

export async function runCachedTests({ root = ROOT, argv = process.argv.slice(2), env = process.env } = {}) {
	const force = argv.includes('--force');
	const cleanArgs = argv.filter((arg) => arg !== '--force');
	const { targetFiles } = parseArgs(cleanArgs);
	const targets = [...new Set(targetFiles)].sort();
	const key = targets.length > 0 ? `test:${targets.join(',')}` : 'test:all';
	const result = await executeCached({
		root,
		kind: 'test',
		key,
		args: cleanArgs,
		targets,
		force,
		env,
		requireGenerated: true,
		run: () => runSmokeTests(root, cleanArgs)
	});
	return { ...result, targets };
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
	runCachedTests().then((result) => {
		if (result.skipped) {
			const what = result.targets.length > 0 ? result.targets.join(', ') : 'suite completa';
			console.log(`[test] Saltato (${what}): contenuto identico all'ultima verifica verde (cache locale). Usa --force per rieseguire.`);
		}
	}).catch((error) => {
		if (error?.exitCode) {
			process.exitCode = error.exitCode;
			return;
		}
		console.error(`[test] ${error?.message || error}`);
		process.exitCode = 1;
	});
}
