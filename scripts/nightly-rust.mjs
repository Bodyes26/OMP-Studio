#!/usr/bin/env node
/**
 * OMP Studio — Compilazione ed esecuzione controllata del gate Rust per Nightly.
 *
 * Invarianti (NL5 / NLC-001, 005, 007):
 * 1. Cargo decide la freschezza: la fase di compilazione (`compileRustTests`) viene sempre
 *    eseguita per sfruttare la gestione nativa delle dipendenze e configurazioni esterne di Cargo.
 * 2. Streaming della diagnostica compiler: i messaggi di compilazione vengono inviati in tempo reale
 *    su stderr; in caso di errore, i messaggi renderizzati vengono allegati all'eccezione.
 * 3. Selezione rigorosa degli artifact test harness:
 *    - `msg.profile?.test === true`
 *    - `msg.target?.harness !== false`
 *    MAI avviare l'eseguibile desktop dell'app.
 * 4. Doctest (`runRustDoctests`) e runtime (`runRustTests`) separati, con `cwd: src-tauri`. Gli
 *    harness partono senza Cargo e ricevono `CARGO_MANIFEST_DIR` come da `cargo test`.
 * 5. Terminazione robusta su Windows: `killProcessTree` termina l'intero albero di processi via taskkill.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Con le sole tabelle delle righe la crate dei test si compila in circa meta'
// del tempo (Mac M1: 72 s contro 131-166 s) e i backtrace restano leggibili.
// Stesso valore in nightly.yml e release.yml.
// Uguale per ogni comando Cargo: una variabile diversa fra test, clippy e doctest
// (era CARGO_MANIFEST_DIR) faceva ricompilare la crate a ogni passo.
const GATE_ENV = { CARGO_PROFILE_DEV_DEBUG: 'line-tables-only' };

/**
 * Termina l'intero albero di processi associato a un ChildProcess.
 * @param {import('node:child_process').ChildProcess} child
 */
export function killProcessTree(child) {
	if (!child || !child.pid) return;
	if (process.platform === 'win32') {
		try {
			const result = spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
			if (result.error || result.status !== 0) child.kill('SIGKILL');
		} catch {}
	} else {
		try {
			process.kill(-child.pid, 'SIGKILL');
		} catch {}
	}
}

/**
 * Esegue un comando figlio con supporto ad abort, gestione del tree di processi e cattura stdio.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {Record<string, string>} [options.env]
 * @param {AbortSignal} [options.signal]
 * @param {'inherit' | 'pipe' | 'ignore'} [options.stdio]
 * @param {(line: string) => void} [options.onStdoutLine]
 * @returns {Promise<{ code: number }>}
 */
function runSubprocess(cmd, args, options = {}) {
	return new Promise((resolvePromise, rejectPromise) => {
		const { cwd, env, signal, stdio = 'inherit', onStdoutLine } = options;

		if (signal?.aborted) {
			const err = new Error(`Comando '${cmd}' interrotto prima dell'avvio`);
			err.name = 'AbortError';
			return rejectPromise(err);
		}

		const childStdio = onStdoutLine ? ['ignore', 'pipe', 'inherit'] : stdio;

		const child = spawn(cmd, args, {
			cwd,
			env: env ? { ...process.env, ...env } : process.env,
			stdio: childStdio,
			windowsHide: true,
			detached: process.platform !== 'win32'
		});

		let lineBuffer = '';
		if (onStdoutLine && child.stdout) {
			child.stdout.setEncoding('utf8');
			child.stdout.on('data', (chunk) => {
				lineBuffer += chunk.toString('utf8');
				const lines = lineBuffer.split('\n');
				lineBuffer = lines.pop() || '';
				for (const line of lines) {
					const trimmed = line.trim();
					if (trimmed) onStdoutLine(trimmed);
				}
			});
		}

		let aborted = false;
		const onAbort = () => {
			aborted = true;
			killProcessTree(child);
		};

		if (signal) {
			signal.addEventListener('abort', onAbort, { once: true });
		}
		if (signal?.aborted) onAbort();

		child.on('error', (err) => {
			if (signal) signal.removeEventListener('abort', onAbort);
			rejectPromise(err);
		});

		child.on('close', (code) => {
			if (signal) signal.removeEventListener('abort', onAbort);

			if (lineBuffer.trim() && onStdoutLine) {
				onStdoutLine(lineBuffer.trim());
			}

			if (aborted || signal?.aborted) {
				const err = new Error(`Comando '${cmd}' interrotto da segnale`);
				err.name = 'AbortError';
				return rejectPromise(err);
			}

			if (code !== 0) {
				const formatted = [cmd, ...args].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ');
				return rejectPromise(new Error(`Comando '${formatted}' fallito con codice di uscita ${code}`));
			}

			resolvePromise({ code });
		});
	});
}

/**
 * Cattura la firma della toolchain nativa (rustc -vV, rustdoc -V, cargo -V, env).
 * Fallimento => null => runtime eseguito full senza salvataggio cache.
 *
 * @param {string} manifestDir
 * @returns {string | null}
 */
function getToolchainSignature(manifestDir) {
	try {
		const rustc = spawnSync('rustc', ['-vV'], { cwd: manifestDir, encoding: 'utf8' });
		if (rustc.status !== 0 || !rustc.stdout) return null;

		const rustdoc = spawnSync('rustdoc', ['--version'], { cwd: manifestDir, encoding: 'utf8' });
		if (rustdoc.status !== 0 || !rustdoc.stdout) return null;

		const cargo = spawnSync('cargo', ['--version'], { cwd: manifestDir, encoding: 'utf8' });
		if (cargo.status !== 0 || !cargo.stdout) return null;

		const relevantEnv = [
			`RUSTFLAGS=${process.env.RUSTFLAGS || ''}`,
			`RUST_TEST_THREADS=${process.env.RUST_TEST_THREADS || ''}`,
			`CARGO_TARGET_DIR=${process.env.CARGO_TARGET_DIR || ''}`,
			`RUSTUP_TOOLCHAIN=${process.env.RUSTUP_TOOLCHAIN || ''}`,
			`LIB=${process.env.LIB || ''}`,
			`INCLUDE=${process.env.INCLUDE || ''}`
		].join(';');

		return [rustc.stdout.trim(), rustdoc.stdout.trim(), cargo.stdout.trim(), relevantEnv].join('\n');
	} catch {
		return null;
	}
}

/** Compila gli harness senza avviare il binario desktop. */
export async function compileRustTests(root, options = {}) {
	const signal = options.signal;
	const stdio = options.stdio || 'inherit';

	const manifestDir = join(root, 'src-tauri');
	const manifestPath = join(manifestDir, 'Cargo.toml');
	if (!existsSync(manifestPath)) {
		throw new Error(`Manifest Cargo non trovato: ${manifestPath}`);
	}
	if (/^\s*harness\s*=\s*false\b/m.test(readFileSync(manifestPath, 'utf8'))) {
		throw new Error('Harness Cargo personalizzato non supportato: esecuzione automatica bloccata per non avviare il programma desktop.');
	}

	const compileStartTime = performance.now();
	const harnessExecutables = new Set();
	const compileErrors = [];

	try {
		await runSubprocess(
			'cargo',
			['test', '--manifest-path', 'Cargo.toml', '--no-run', '--message-format=json'],
			{
				cwd: manifestDir,
				env: GATE_ENV,
				signal,
				onStdoutLine: (line) => {
					try {
						const msg = JSON.parse(line);
						if (msg.reason === 'compiler-message' && msg.message?.rendered) {
							if (stdio !== 'ignore') {
								process.stderr.write(msg.message.rendered);
							}
							if (msg.message.level === 'error') {
								compileErrors.push(msg.message.rendered);
							}
						} else if (msg.reason === 'compiler-artifact') {
							const isTestProfile = msg.profile?.test === true;
							const hasHarness = msg.target?.harness !== false;
							const hasExecutable = typeof msg.executable === 'string' && msg.executable.length > 0;

							// Gli eseguibili dei test stavano in `target/debug/deps/`; con
							// Cargo 1.100 (layout di `build-dir`) stanno in
							// `target/debug/build/<pacchetto>/<hash>/out/`. Il profilo di test
							// con harness e un eseguibile bastano a riconoscerli: gli script
							// di build non hanno il profilo di test.
							if (isTestProfile && hasHarness && hasExecutable) {
								harnessExecutables.add(msg.executable);
							}
						}
					} catch {}
				}
			}
		);
	} catch (err) {
		const cause = compileErrors.length > 0 ? `\n${compileErrors.join('\n')}` : `\n${err?.message || err}`;
		throw new Error(`Compilazione test Rust fallita:${cause}`);
	}

	const compileDurationMs = performance.now() - compileStartTime;

	if (harnessExecutables.size === 0) {
		throw new Error(
			'Nessun artefatto test harness valido nei messaggi di `cargo test --no-run`. ' +
			'Verifica la configurazione del manifest src-tauri/Cargo.toml.'
		);
	}

	const toolchain = getToolchainSignature(manifestDir);

	return {
		executables: Array.from(harnessExecutables),
		compileDurationMs,
		toolchain
	};
}

/**
 * Doctest separati dagli harness: passano da Cargo, quindi vanno eseguiti prima
 * di lasciare la cartella target a un altro comando (NLC-005).
 *
 * @param {string} root Radice del workspace
 * @param {{ signal?: AbortSignal, stdio?: 'inherit' | 'pipe' | 'ignore' }} [options]
 */
export async function runRustDoctests(root, options = {}) {
	await runSubprocess(
		'cargo',
		['test', '--manifest-path', 'Cargo.toml', '--doc'],
		{
			cwd: join(root, 'src-tauri'),
			env: GATE_ENV,
			signal: options.signal,
			stdio: options.stdio || 'inherit'
		}
	);
}

/**
 * Avvia solo eseguibili gia' compilati: puo' girare mentre Cargo compila altro.
 *
 * @param {string} root Radice del workspace
 * @param {{ executables: string[] }} compiled Risultato di compileRustTests
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {'inherit' | 'pipe' | 'ignore'} [options.stdio]
 * @returns {Promise<{ runtimeDurationMs: number, harnessCount: number }>}
 */
export async function runRustTests(root, compiled, options = {}) {
	const signal = options.signal;
	const stdio = options.stdio || 'inherit';

	const manifestDir = join(root, 'src-tauri');
	const rustEnv = {
		CARGO_MANIFEST_DIR: manifestDir
	};

	const runtimeStartTime = performance.now();

	for (const harnessExe of compiled.executables) {
		if (signal?.aborted) {
			const err = new Error('Esecuzione test Rust interrotta prima di completare tutti gli harness');
			err.name = 'AbortError';
			throw err;
		}

		await runSubprocess(harnessExe, [], {
			cwd: manifestDir,
			env: rustEnv,
			signal,
			stdio
		});
	}

	return {
		runtimeDurationMs: performance.now() - runtimeStartTime,
		harnessCount: compiled.executables.length
	};
}

/**
 * Stesso lint dei job di build in CI: con `-D warnings` ogni avviso blocca la Nightly,
 * quindi va scoperto qui e non dopo il push. Sempre eseguito, senza cache: Cargo
 * decide da solo la freschezza e un controllo aggiornato costa pochi secondi.
 *
 * @param {string} root Radice del workspace
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {'inherit' | 'pipe' | 'ignore'} [options.stdio]
 * @returns {Promise<{ durationMs: number }>}
 */
export async function runRustClippy(root, options = {}) {
	const start = performance.now();
	await runSubprocess(
		'cargo',
		['clippy', '--manifest-path', 'Cargo.toml', '--all-targets', '--', '-D', 'warnings'],
		{
			cwd: join(root, 'src-tauri'),
			env: GATE_ENV,
			signal: options.signal,
			stdio: options.stdio || 'inherit'
		}
	);
	return { durationMs: performance.now() - start };
}
