#!/usr/bin/env node
/**
 * OMP Studio — Preflight unificato delle verifiche Nightly.
 *
 * Invarianti (NL1, NL5, NL6 / NLC-001, 002, 005, 006, 007, 009, 010):
 * 1. Lock esclusivo (`nightly.lock`) per l'intera durata della verifica o della pubblicazione.
 * 2. Allineamento versioni delegato a scripts/release.mjs (checkVersionAlignment con getVersions(root)).
 * 3. Preparazione frontend (Paraglide i18n + SvelteKit sync) una sola volta prima dei consumatori
 *    tramite import statico di scripts/prepare-frontend.mjs (nessun fallback silenzioso).
 * 4. Parallelismo controllato: un ramo frontend (icone, catalogo live, setup omp, typecheck, smoke test JS)
 *    e un ramo Rust (Cargo no-run sempre eseguito per freschezza + riuso del runtime se identico) concorrenti.
 *    Nessuna contesa Cargo concorrente.
 * 5. Catalogo comandi live (`check-commands.mjs`) eseguito ad ogni run senza cache;
 *    può essere omesso solo con `--skip-command-check` (emergenza).
 * 5a. Spazi superflui (`git diff --check`): stesso controllo di gate.yml, che altrimenti ferma
 *    il cloud dopo minuti di build.
 * 5b. Impronta del setup grafico di omp (`check-setup-flow.mjs`, SET-043) eseguita ad ogni run
 *    senza cache; può essere omessa solo con `--skip-setup-flow-check` (emergenza).
 * 5c. Changelog e bundle di Studio Design (NLC-015): gli stessi test del gate cloud, che da soli
 *    durano pochi secondi e altrimenti si scoprono rossi solo a run avviato.
 * 6. Gate icone strict (`check-icons.mjs --strict`).
 * 6b. Lint Rust (`cargo clippy --all-targets -- -D warnings`) come nei job di build CI, senza cache.
 * 7. Riuso conservativo: Cargo compila sempre per determinare freschezza e artifact;
 *    se gli artifact compilati e le fonti runtime sono identici, il runtime nativo e doctest vengono riusati.
 * 8. Abort immediato di entrambi i rami: l'errore in un ramo scatena subito `abortController.abort()`
 *    sui processi compagni, e `Promise.allSettled` attende la chiusura completa prima di rilanciare l'errore.
 *    Incertezza (fingerprint null) => gate eseguito completamente senza cache, non fallimento.
 *    Mutazione accertata tra due fingerprint non-null => fallimento immediato del preflight.
 * 9. Rami selezionabili (NLC-012): `--quick` esegue solo i controlli da pochi secondi, prima del
 *    commit; il publisher dal Mac esegue qui il solo ramo Rust e lascia tipi, test JS e relay al
 *    gate cloud dello stesso commit. `whileTesting` occupa Cargo mentre girano gli harness.
 */

import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	acquireNightlyLock,
	releaseNightlyLock,
	withNightlyLock
} from './nightly-lock.mjs';

import {
	canReuseGate,
	computeFrontendFingerprint,
	computeRustFingerprint,
	invalidateGates,
	readNightlyCache,
	writeNightlyCache
} from './nightly-cache.mjs';

import {
	compileRustTests,
	killProcessTree,
	runRustClippy,
	runRustDoctests,
	runRustTests
} from './nightly-rust.mjs';

import {
	checkVersionAlignment as checkVersionAlignmentFromRelease,
	getVersions
} from './release.mjs';

import { prepareFrontend } from './prepare-frontend.mjs';
import { getTargetDir, printPruneSummary, pruneTarget } from './prune-target.mjs';

export { acquireNightlyLock, releaseNightlyLock, withNightlyLock };

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, '..');

/**
 * Esegue un processo figlio (Node per default) con supporto ad abort controllato e kill dell'albero di processi.
 *
 * @param {string[]} nodeArgs
 * @param {object} options
 * @param {string} options.cwd
 * @param {string} [options.command] Eseguibile diverso da Node (es. `bun` per il relay)
 * @param {NodeJS.ProcessEnv} [options.env] Variabili aggiunte a quelle correnti
 * @param {AbortSignal} [options.signal]
 * @param {'inherit' | 'pipe' | 'ignore'} [options.stdio]
 * @returns {Promise<void>}
 */
function spawnNodeStep(nodeArgs, options) {
	const { cwd, command = process.execPath, env, signal, stdio = 'inherit' } = options;

	return new Promise((resolvePromise, rejectPromise) => {
		if (signal?.aborted) {
			const err = new Error('Operazione interrotta prima dell\'avvio del processo');
			err.name = 'AbortError';
			return rejectPromise(err);
		}

		const child = spawn(command, nodeArgs, {
			cwd,
			env: env ? { ...process.env, ...env } : process.env,
			stdio,
			windowsHide: true,
			detached: process.platform !== 'win32'
		});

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

			if (aborted || signal?.aborted) {
				const err = new Error('Processo interrotto da segnale');
				err.name = 'AbortError';
				return rejectPromise(err);
			}

			if (code !== 0) {
				return rejectPromise(new Error(`Processo '${nodeArgs.join(' ')}' fallito con codice di uscita ${code}`));
			}

			resolvePromise();
		});
	});
}

/**
 * Valida che tutti i 4 file di versione siano allineati, delegando al modulo canonico release.mjs.
 *
 * @param {string} root
 * @returns {{ ok: boolean, version?: string, versions: Record<string, string | null>, error?: string }}
 */
export function checkVersionAlignment(root) {
	const versions = getVersions(root);
	return checkVersionAlignmentFromRelease({ silent: true, versions });
}

/**
 * Spazi superflui nelle modifiche in corso, nei file nuovi e nell'ultimo commit.
 * @param {string} root
 * @returns {string} Righe da correggere, vuoto se e' tutto pulito
 */
export function findWhitespaceErrors(root) {
	const git = (args) => {
		const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true });
		if (res.error || res.status === null || res.status > 3) {
			throw new Error(`git ${args[0]} non riuscito: ${res.error?.message ?? res.stderr}`);
		}
		return res.stdout;
	};
	const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
	// Con --no-index il codice d'uscita dice solo che i file differiscono: conta
	// l'output, che --check riserva ai problemi.
	return [
		git(['diff', '--check', 'HEAD']),
		git(['diff', '--check', 'HEAD^', 'HEAD']),
		...untracked.map((file) => git(['diff', '--check', '--no-index', '--', '/dev/null', file]))
	].join('').trim();
}

/**
 * Esegue le verifiche preflight per la Nightly.
 *
 * @param {object} [options]
 * @param {string} [options.root] Radice del workspace
 * @param {boolean} [options.full=false] Se true, forza riesecuzione ignorando la cache
 * @param {AbortSignal} [options.signal] Segnale per annullare le verifiche in corso
 * @param {boolean} [options.lockHeld=false] Se true, indica che il chiamante detiene già il lock
 * @param {boolean} [options.skipCommandCheck=false] Salta la verifica del catalogo comandi omp (emergenza)
 * @param {boolean} [options.skipSetupFlowCheck=false] Salta la verifica dell'impronta del setup di omp (emergenza)
 * @param {boolean} [options.quick=true] Controlli da pochi secondi: icone, comandi, setup di omp, spazi, changelog, bundle Design
 * @param {boolean} [options.frontend=true] Tipi, test JS e relay
 * @param {boolean} [options.rust=true] Test, doctest e clippy Rust
 * @param {(signal: AbortSignal) => Promise<unknown>} [options.whileTesting] Lavoro che usa Cargo, eseguito
 *   insieme agli harness Rust; deve lasciare i sorgenti come li ha trovati
 * @param {'inherit' | 'pipe' | 'ignore'} [options.stdio='inherit']
 * @returns {Promise<{
 *   ok: boolean,
 *   totalDurationMs: number,
 *   gates: Record<string, { status: 'passed' | 'reused' | 'failed' | 'skipped', durationMs?: number, [key: string]: any }>,
 *   fingerprints: { rust?: string | null, frontend?: string | null }
 * }>}
 */
export async function verifyNightly(options = {}) {
	const root = resolve(options.root || DEFAULT_ROOT);
	const full = Boolean(options.full);
	const lockHeld = Boolean(options.lockHeld);
	const skipCommandCheck = Boolean(options.skipCommandCheck);
	const skipSetupFlowCheck = Boolean(options.skipSetupFlowCheck);
	const { quick = true, frontend = true, rust = true, whileTesting } = options;
	if (whileTesting && !rust) throw new Error('whileTesting richiede il ramo Rust');
	const stdio = options.stdio || 'inherit';
	const externalSignal = options.signal;

	// Se il chiamante non detiene già il lock, acquisizione tramite withNightlyLock con inoltro del segnale
	if (!lockHeld) {
		return withNightlyLock(
			root,
			() =>
				verifyNightly({
					...options,
					root,
					lockHeld: true
				}),
			{ signal: externalSignal }
		);
	}

	// Prima delle compilazioni: sotto lock nessun'altra build scrive in target.
	const pruned = pruneTarget({ targetDir: getTargetDir(root) });
	if (stdio === 'inherit') printPruneSummary(pruned);

	const overallStart = performance.now();
	const cache = readNightlyCache(root);

	/** @type {Record<string, { status: 'passed' | 'reused' | 'failed' | 'skipped', durationMs?: number, [key: string]: any }>} */
	const gates = {};

	const abortController = new AbortController();
	const localSignal = abortController.signal;

	if (externalSignal) {
		if (externalSignal.aborted) {
			abortController.abort();
		} else {
			externalSignal.addEventListener('abort', () => abortController.abort(), { once: true });
		}
	}

	// =========================================================================
	// Gate 1: Allineamento versioni (veloce e fail-fast)
	// =========================================================================
	const versionStart = performance.now();
	const versionCheck = checkVersionAlignment(root);
	if (!versionCheck.ok) {
		gates.versions = {
			status: 'failed',
			durationMs: performance.now() - versionStart,
			error: versionCheck.error
		};
		throw new Error(`Verifica allineamento versioni fallita:\n${versionCheck.error}`);
	}
	gates.versions = {
		status: 'passed',
		durationMs: performance.now() - versionStart,
		version: versionCheck.version
	};

	// Calcolo preliminare del fingerprint Frontend
	const frontendFingerprintBefore = frontend ? computeFrontendFingerprint(root) : null;
	const canReuseFrontend = !full && frontendFingerprintBefore !== null && canReuseGate('frontend', frontendFingerprintBefore, cache);

	/** @type {Record<string, { fingerprint: string, details?: object }>} */
	const gatesToCache = {};

	let compiledRustArtifacts = null;
	let compiledRustToolchain = null;
	let rustFingerprintBefore = null;
	let firstBranchError = null;

	// =========================================================================
	// Esecuzione rami paralleli: Ramo Frontend + Ramo Rust
	// =========================================================================

	const runQuickGates = async () => {
		// 1-3. Gate indipendenti in parallelo: spazi, icone, catalogo comandi live e
		// setup grafico di omp. Non condividono file generati; catalogo e setup
		// restano eseguiti ad ogni run senza cache.
		const independentGates = [
			async () => {
				const start = performance.now();
				const errors = findWhitespaceErrors(root);
				if (errors) throw new Error(`Spazi superflui da togliere:\n${errors}`);
				return { status: 'passed', durationMs: performance.now() - start };
			},
			async () => {
				const start = performance.now();
				const script = join(root, 'scripts', 'check-icons.mjs');
				await spawnNodeStep([script, '--strict'], { cwd: root, signal: localSignal, stdio });
				return { status: 'passed', durationMs: performance.now() - start };
			},
			async () => {
				if (skipCommandCheck) return { status: 'skipped' };
				const start = performance.now();
				const script = join(root, 'scripts', 'check-commands.mjs');
				await spawnNodeStep(
					['--no-warnings', '--experimental-strip-types', script],
					{ cwd: root, signal: localSignal, stdio }
				);
				return { status: 'passed', durationMs: performance.now() - start };
			},
			async () => {
				if (skipSetupFlowCheck) return { status: 'skipped' };
				const start = performance.now();
				const script = join(root, 'scripts', 'check-setup-flow.mjs');
				await spawnNodeStep([script], { cwd: root, signal: localSignal, stdio });
				return { status: 'passed', durationMs: performance.now() - start };
			},
			async () => {
				const start = performance.now();
				const script = join(root, 'scripts', 'run-smoke-tests.mjs');
				// Nessuno dei due file legge messaggi o tipi generati: niente preparazione.
				const files = ['update-news.test.ts', 'design-extension-bundle.test.ts'];
				await spawnNodeStep(
					[script, '--prepared', ...files.flatMap((file) => ['--file', file])],
					{ cwd: root, signal: localSignal, stdio }
				);
				return { status: 'passed', durationMs: performance.now() - start };
			}
		];
		let independentError = null;
		const independentResults = await Promise.allSettled(
			independentGates.map((gate) =>
				gate().catch((error) => {
					independentError ??= error;
					firstBranchError ??= error;
					abortController.abort();
					throw error;
				})
			)
		);
		const gateNames = ['whitespace', 'icons', 'commands', 'setupFlow', 'quickTests'];
		independentResults.forEach((result, index) => {
			if (result.status === 'fulfilled') gates[gateNames[index]] = result.value;
		});
		if (independentError) throw independentError;
	};

	const runFrontendBranch = async () => {
		if (quick) await runQuickGates();
		if (!frontend) return;

		// 4. Gate JS (Typecheck + Smoke test JS)
		const jsStart = performance.now();
		if (canReuseFrontend) {
			gates.frontend = {
				status: 'reused',
				durationMs: 0,
				savedDurationMs: cache.gates.frontend.durationMs,
				fingerprint: frontendFingerprintBefore
			};
		} else {
			// Preparazione frontend condivisa (Paraglide + SvelteKit sync) una sola volta
			const prepareStart = performance.now();
			await prepareFrontend(root, { signal: localSignal, stdio });
			gates.preparation = { status: 'passed', durationMs: performance.now() - prepareStart };

			// Typecheck diretto (svelte-check)
			const typesStart = performance.now();
			const svelteCheckBin = join(root, 'node_modules', 'svelte-check', 'bin', 'svelte-check');
			await spawnNodeStep(
				[svelteCheckBin, '--tsconfig', join(root, 'tsconfig.json')],
				{ cwd: root, signal: localSignal, stdio }
			);
			gates.types = { status: 'passed', durationMs: performance.now() - typesStart };

			// Test JS via runner preparato
			const testsStart = performance.now();
			const testRunnerScript = join(root, 'scripts', 'run-smoke-tests.mjs');
			await spawnNodeStep(
				[testRunnerScript, '--prepared'],
				{ cwd: root, signal: localSignal, stdio }
			);
			gates.tests = { status: 'passed', durationMs: performance.now() - testsStart };

			// Relay e PWA (F11-P1/P2): importano `src/lib`, quindi un tipo cambiato
			// nel desktop li rompeva senza che il preflight se ne accorgesse e la CI
			// del relay restava rossa. Stessa impronta del frontend: l'inventario git
			// copre anche `relay/`, quindi il riuso vale per entrambi.
			const relayStart = performance.now();
			const relayDir = join(root, 'relay');
			await spawnNodeStep(['install', '--frozen-lockfile'], { command: 'bun', cwd: relayDir, signal: localSignal, stdio });
			await spawnNodeStep(['test'], { command: 'bun', cwd: relayDir, signal: localSignal, stdio });
			await spawnNodeStep(['run', 'check'], { command: 'bun', cwd: relayDir, signal: localSignal, stdio });
			await spawnNodeStep(['run', 'check:web'], { command: 'bun', cwd: relayDir, signal: localSignal, stdio });
			// Test e tipi non vedono gli errori del bundler: l'immagine del relay e'
			// rimasta rotta con il preflight verde. Stesso heap del Dockerfile.
			await spawnNodeStep(['run', 'build:web'], {
				command: 'bun',
				cwd: relayDir,
				env: { NODE_OPTIONS: '--max-old-space-size=8192' },
				signal: localSignal,
				stdio
			});
			gates.relay = { status: 'passed', durationMs: performance.now() - relayStart };

			const jsDuration = performance.now() - jsStart;
			// La coerenza col fingerprint iniziale si controlla una sola volta a fine
			// preflight, dopo entrambi i rami: evita una seconda lettura completa qui.
			if (frontendFingerprintBefore !== null) {
				gatesToCache.frontend = {
					fingerprint: frontendFingerprintBefore,
					details: { durationMs: jsDuration }
				};
			}

			gates.frontend = {
				status: 'passed',
				durationMs: jsDuration
			};
		}
	};

	const runRustBranch = async () => {
		// Compilazione Cargo no-run SEMPRE eseguita: Cargo determina freschezza e artifact
		const compiled = await compileRustTests(root, { signal: localSignal, stdio });
		compiledRustArtifacts = compiled.executables;
		compiledRustToolchain = compiled.toolchain;

		const clippy = await runRustClippy(root, { signal: localSignal, stdio });
		gates.clippy = { status: 'passed', durationMs: clippy.durationMs };

		const doctestStart = performance.now();
		await runRustDoctests(root, { signal: localSignal, stdio });
		gates.doctest = { status: 'passed', durationMs: performance.now() - doctestStart };

		// Fingerprint calcolato includendo gli artifact compilati effettivi e la toolchain
		rustFingerprintBefore = computeRustFingerprint(root, {
			artifacts: compiled.executables,
			toolchain: compiled.toolchain
		});

		const canReuseRust = !full && rustFingerprintBefore !== null && canReuseGate('rust', rustFingerprintBefore, cache);

		// Da qui Cargo e' libero: gli harness sono eseguibili gia' compilati.
		const companion = whileTesting ? trackFailure(whileTesting(localSignal)) : null;
		const settled = await Promise.allSettled([trackFailure(runHarness(compiled, canReuseRust)), companion]);
		const failed = settled.find((result) => result.status === 'rejected');
		if (failed) throw failed.reason;
	};

	const runHarness = async (compiled, canReuseRust) => {
		if (canReuseRust) {
			const cachedRuntimeMs = cache.gates.rust.runtimeDurationMs ?? 0;
			gates.rust = {
				status: 'reused',
				durationMs: compiled.compileDurationMs,
				compileDurationMs: compiled.compileDurationMs,
				runtimeDurationMs: 0,
				savedDurationMs: cachedRuntimeMs,
				totalDurationMs: compiled.compileDurationMs,
				harnessCount: compiled.executables.length,
				fingerprint: rustFingerprintBefore
			};
		} else {
			// Esecuzione runtime degli harness e dei doctest
			const rustResult = await runRustTests(root, compiled, { signal: localSignal, stdio });

			const totalRustDuration = compiled.compileDurationMs + rustResult.runtimeDurationMs;

			// La coerenza col fingerprint iniziale si controlla a fine preflight.
			if (rustFingerprintBefore !== null) {
				gatesToCache.rust = {
					fingerprint: rustFingerprintBefore,
					details: {
						compileDurationMs: compiled.compileDurationMs,
						runtimeDurationMs: rustResult.runtimeDurationMs,
						totalDurationMs: totalRustDuration,
						harnessCount: rustResult.harnessCount
					}
				};
			}

			gates.rust = {
				status: 'passed',
				durationMs: totalRustDuration,
				compileDurationMs: compiled.compileDurationMs,
				runtimeDurationMs: rustResult.runtimeDurationMs,
				totalDurationMs: totalRustDuration,
				harnessCount: rustResult.harnessCount
			};
		}
	};

	// Aggancio del catch a ciascun ramo per invocare immediatamente abort sui compagni in volo,
	// e successivo Promise.allSettled per garantire drain/chiusura completa di entrambi.
	const trackFailure = (promise) =>
		promise.catch((err) => {
			firstBranchError ??= err;
			abortController.abort();
			throw err;
		});
	const branchesWithAbort = [trackFailure(runFrontendBranch())];
	if (rust) branchesWithAbort.push(trackFailure(runRustBranch()));

	const results = await Promise.allSettled(branchesWithAbort);

	const failedResult = results.find((r) => r.status === 'rejected');
	if (failedResult) {
		abortController.abort();
		invalidateGates(root, [rust && 'rust', frontend && 'frontend'].filter(Boolean));
		const failure = firstBranchError ?? failedResult.reason;
		failure.verification = { ok: false, totalDurationMs: performance.now() - overallStart, gates };
		throw failure;
	}

	// =========================================================================
	// Verifica finale di coerenza di tutti i fingerprint (inclusi gate riusati)
	// =========================================================================
	const finalRustFingerprint = rust
		? computeRustFingerprint(root, { artifacts: compiledRustArtifacts || [], toolchain: compiledRustToolchain })
		: null;
	const finalFrontendFingerprint = frontend ? computeFrontendFingerprint(root) : null;

	if (
		rustFingerprintBefore !== null &&
		finalRustFingerprint !== rustFingerprintBefore
	) {
		invalidateGates(root, ['rust']);
		throw new Error('Stato sorgenti Rust mutato dopo la decisione di esecuzione/riuso.');
	}

	if (
		frontendFingerprintBefore !== null &&
		finalFrontendFingerprint !== frontendFingerprintBefore
	) {
		invalidateGates(root, ['frontend']);
		throw new Error('Stato sorgenti Frontend mutato dopo la decisione di esecuzione/riuso.');
	}

	// Salvataggio atomico delle nuove prove solo ad intero preflight verde
	if (Object.keys(gatesToCache).length > 0) {
		localSignal.throwIfAborted();
		writeNightlyCache(root, gatesToCache);
	}

	const totalDurationMs = performance.now() - overallStart;

	return {
		ok: true,
		totalDurationMs,
		gates,
		fingerprints: {
			rust: finalRustFingerprint,
			frontend: finalFrontendFingerprint
		}
	};
}

/**
 * Stampa il riepilogo formattato degli esiti per console o publisher.
 *
 * @param {{
 *   ok: boolean,
 *   totalDurationMs: number,
 *   gates: Record<string, { status: string, durationMs?: number, [key: string]: any }>
 * }} result
 */
export function printSummary(result) {
	console.log('\n========================================');
	console.log('  Riepilogo Esiti Preflight Nightly');
	console.log('========================================');
	for (const [gateName, gate] of Object.entries(result.gates)) {
		const duration = gate.durationMs ? `${(gate.durationMs / 1000).toFixed(2)}s` : '-';
		let statusLabel = gate.status;
		if (gate.status === 'passed') statusLabel = 'PASSATO';
		else if (gate.status === 'reused') statusLabel = 'RIUSATO (prova valida)';
		else if (gate.status === 'skipped') statusLabel = 'SALTATO';

		let extraInfo = '';
		if (gateName === 'rust' && gate.compileDurationMs !== undefined) {
			const compSec = (gate.compileDurationMs / 1000).toFixed(2);
			const runSec = (gate.runtimeDurationMs / 1000).toFixed(2);
			extraInfo = ` [compilazione Cargo: ${compSec}s, runtime: ${runSec}s]`;
		}

		console.log(`  - [${gateName}]: ${statusLabel} (${duration})${extraInfo}`);
	}
	console.log('----------------------------------------');
	console.log(`  Tempo totale: ${(result.totalDurationMs / 1000).toFixed(2)}s`);
	console.log('========================================\n');
}

// =============================================================================
// CLI Entry Point
// =============================================================================

function printCliHelp() {
	console.log(`
Uso: node scripts/verify-nightly.mjs [opzioni]

Opzioni:
  --quick               Solo i controlli da pochi secondi, da eseguire prima del commit
  --full                Forza riesecuzione completa ignorando le prove in cache
  --skip-command-check  Salta la verifica live del catalogo comandi omp (emergenza)
  --skip-setup-flow-check
                        Salta la verifica dell'impronta del setup di omp (emergenza)
  -h, --help            Mostra questo messaggio di aiuto
`);
}

async function cliMain() {
	const args = process.argv.slice(2);
	const opts = {
		quick: false,
		full: false,
		skipCommandCheck: false,
		skipSetupFlowCheck: false,
		help: false
	};

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--quick') {
			opts.quick = true;
		} else if (arg === '--full') {
			opts.full = true;
		} else if (arg === '--skip-command-check') {
			opts.skipCommandCheck = true;
		} else if (arg === '--skip-setup-flow-check') {
			opts.skipSetupFlowCheck = true;
		} else if (arg === '--help' || arg === '-h') {
			opts.help = true;
		} else {
			console.error(`Opzione sconosciuta: ${arg}`);
			process.exit(1);
		}
	}

	if (opts.help) {
		printCliHelp();
		return;
	}
	if (opts.quick && opts.full) {
		console.error('--quick e --full si escludono.');
		process.exit(1);
	}

	console.log('\n========================================');
	console.log('  Verifica Preflight Nightly Locale');
	console.log('========================================');
	console.log(`  Modalità:    ${opts.quick ? 'RAPIDA (solo controlli prima del commit)' : opts.full ? 'FULL (cache disattivata)' : 'INCREMENTALE (riuso runtime sicuro con cache)'}`);
	console.log(`  Comandi omp: ${opts.skipCommandCheck ? 'OMESSO (--skip-command-check)' : 'Verifica live catalogo'}`);
	console.log(`  Setup omp:   ${opts.skipSetupFlowCheck ? 'OMESSO (--skip-setup-flow-check)' : 'Confronto impronta sorgenti'}`);
	console.log('========================================\n');

	const abortController = new AbortController();
	for (const sig of ['SIGINT', 'SIGTERM']) {
		process.once(sig, () => {
			console.error(`\nRicevuto segnale ${sig}: arresto in corso dei processi figli...`);
			abortController.abort();
		});
	}

	try {
		const result = await verifyNightly({
			full: opts.full,
			frontend: !opts.quick,
			rust: !opts.quick,
			skipCommandCheck: opts.skipCommandCheck,
			skipSetupFlowCheck: opts.skipSetupFlowCheck,
			signal: abortController.signal,
			stdio: 'inherit'
		});

		printSummary(result);
		process.exit(0);
	} catch (err) {
		if (err.verification) printSummary(err.verification);
		if (abortController.signal.aborted) {
			process.exit(130);
		}
		console.error(`\nERRORE durante la verifica Nightly: ${err?.message || err}\n`);
		process.exit(1);
	}
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	cliMain();
}
