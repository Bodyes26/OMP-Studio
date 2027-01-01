#!/usr/bin/env node
// Compila in locale l'installer per il sistema operativo corrente, genera il
// manifest nightly.json con checksum esatti per asset e aggiorna la prerelease
// `nightly` su GitHub tramite `gh` in modo fail-safe.
//
// Dal Mac (NLC-012) Windows, Linux e i controlli indipendenti dal sistema
// partono subito su GitHub, mentre qui si compila il DMG e girano i test Rust.
// Si pubblica solo con i gate verdi; il cloud aggiunge poi i propri installer.
// Il PC collegato resta la riserva per Windows (R-MI-37, `nightly-remote.mjs`):
// lo si usa con --remote o se GitHub non accetta il run.
// Dal PC l'intera pubblicazione passa al Mac collegato (NLC-017).
//
// Uso:
//   npm run nightly                    # build locale e pubblicazione completa
//   npm run nightly -- --dry-run        # build locale senza upload
//   npm run nightly -- --skip-build     # pubblica l'installer gia' compilato
//   npm run nightly -- --build-id 123   # specifica un ID build numerico

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	unlinkSync,
	writeFileSync
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
	WORKER_MANIFEST,
	WORKER_STAGING,
	bridgeFromEnv,
	chooseWorker,
	cloudPlatforms,
	mergeWorker,
	notifyStudio,
	startWorker
} from './nightly-remote.mjs';
import { cancelRuns, dispatchNightlyRun, findRedCheck, redCheckMessage, waitForGate, waitForRun } from './nightly-cloud.mjs';
import { printSummary, verifyNightly, withNightlyLock } from './verify-nightly.mjs';
import { wrapWindowsInstaller } from './build-windows-installer.mjs';
import { computeFrontendFingerprint, computeFrontendFingerprintDetails } from './nightly-cache.mjs';
import {
	ROOT,
	VERSION_FILES,
	computeVersionBumps,
	getNightlyVersion,
	isGitAncestor,
	nextNightlyNumber,
	nightlyPublishConflict,
	normalizeBuildId,
	publishedNightlyDetails,
	publishedNightlyManifest,
	read,
	remoteNightlyTagCommit,
	write
} from './nightly-version.mjs';

// Chiavi accettate dall'input `platforms` di .github/workflows/nightly.yml.
const ALL_PLATFORMS = ['windows', 'macos', 'linux'];

// Attesa massima di una pubblicazione gia' in corso sullo stesso checkout: la
// seconda aspetta che finisca e poi rivaluta (NLC-020).
export const PUBLISH_LOCK_WAIT_MS = 45 * 60_000;

const REQUIRED_INSTALLERS = [
	{ label: 'macOS', extensions: ['.dmg'] },
	{ label: 'Windows', extensions: ['.exe'] }
];

/** Installer attesi mancanti nel manifest pubblicato (Linux non blocca, NLC-013). */
export function missingNightlyInstallers(published) {
	const names = Object.keys(published?.checksums ?? {}).map((name) => name.toLowerCase());
	return REQUIRED_INSTALLERS
		.filter((group) => !names.some((name) => group.extensions.some((extension) => name.endsWith(extension))))
		.map((group) => group.label);
}

/**
 * Raggruppamento Nightly (NLC-019/NLC-020): una Nightly gia' pubblicata che
 * contiene questo commit e gli installer attesi rende inutile ricompilare e
 * pubblicare di nuovo; se manca un installer si ripubblica, e --republish
 * salta comunque il raggruppamento.
 */
export function nightlyPublicationDecision({ commit, published, isAncestor, republish = false }) {
	if (republish) return { action: 'publish', reason: 'republish' };
	if (!commit || !published?.commit) return { action: 'publish', reason: 'no-published' };
	const short = commit.slice(0, 8);
	const publishedShort = published.commit.slice(0, 8);
	const label = published.version ? `Nightly ${published.version}` : 'La Nightly pubblicata';
	const sameCommit = published.commit === commit;
	if (!sameCommit && !isAncestor(commit, published.commit)) {
		return { action: 'publish', reason: 'not-contained' };
	}
	const missing = missingNightlyInstallers(published);
	if (missing.length > 0) {
		return {
			action: 'publish',
			reason: 'missing-installers',
			message: `${label} per il commit ${short} e' incompleta (mancano ${missing.join(', ')}): si ripubblica.`
		};
	}
	if (sameCommit) {
		return {
			action: 'skip',
			reason: 'same-commit',
			message: `${label} e' gia' pubblicata per il commit ${short}: nessuna nuova pubblicazione.`
		};
	}
	return {
		action: 'skip',
		reason: 'contained',
		message: `${label} (${publishedShort}) contiene gia' il commit ${short}: nessuna nuova pubblicazione.`
	};
}

function parseArgs() {
	const args = process.argv.slice(2);
	const opts = {
		buildId: null,
		dryRun: false,
		skipBuild: false,
		noCloud: false,
		allowDirty: false,
		skipCommandCheck: false,
		skipSetupFlowCheck: false,
		full: false,
		republish: false,
		worker: false,
		noRemote: false,
		remote: false,
		ignoreRed: false,
		help: false
	};

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--help' || arg === '-h') {
			opts.help = true;
		} else if (arg === '--dry-run' || arg === '--no-upload') {
			opts.dryRun = true;
		} else if (arg === '--skip-build') {
			opts.skipBuild = true;
		} else if (arg === '--no-cloud') {
			opts.noCloud = true;
		} else if (arg === '--allow-dirty') {
			opts.allowDirty = true;
		} else if (arg === '--skip-command-check') {
			opts.skipCommandCheck = true;
		} else if (arg === '--skip-setup-flow-check') {
			opts.skipSetupFlowCheck = true;
		} else if (arg === '--full') {
			opts.full = true;
		} else if (arg === '--republish') {
			opts.republish = true;
		} else if (arg === '--worker') {
			opts.worker = true;
		} else if (arg === '--no-remote') {
			opts.noRemote = true;
		} else if (arg === '--remote') {
			opts.remote = true;
		} else if (arg === '--ignore-red') {
			opts.ignoreRed = true;
		} else if (arg === '--build-id') {
			opts.buildId = args[++i];
		} else if (/^[1-9]\d*$/.test(arg)) {
			opts.buildId = arg;
		} else {
			console.error(`Opzione sconosciuta: ${arg}`);
			process.exit(1);
		}
	}

	return opts;
}

function printHelp() {
	console.log(`
Uso: npm run nightly -- [opzioni]

Opzioni:
  --build-id <id>     Numero della Nightly (default: il successivo a quella pubblicata;
                      con --dry-run, senza questo, e' un numero locale provvisorio)
  --dry-run           Compila e genera manifest senza pubblicare su GitHub ne' interrogarlo
  --no-upload         Alias di --dry-run
  --skip-build        Salta la compilazione e usa l'installer piu' recente
  --no-cloud          Non avviare su GitHub la build degli altri sistemi operativi
  --allow-dirty       Compila anche con modifiche non committate (solo con --dry-run)
  --skip-command-check Salta la verifica comandi omp con il catalogo (emergenza)
  --skip-setup-flow-check
                     Salta la verifica dell'impronta del setup di omp (emergenza)
  --full             Riesegue tutti i gate, senza riusare verifiche precedenti
  --republish        Salta il raggruppamento e ripubblica anche se la Nightly
                      contiene gia' questo commit
  --remote           Dal Mac: compila Windows sul PC collegato invece che su GitHub
  --no-remote        Dentro Studio non usa mai l'altra macchina collegata
  --ignore-red       Ripete un commit gia' bocciato dai controlli (test instabile)
  --worker           Uso interno della build distribuita: compila e prepara gli
                     installer per il coordinatore, senza preflight ne' upload
  -h, --help          Mostra questo messaggio di aiuto
`);
}

export function runCommand(cmd, args, options = {}) {
	const res = spawnSync(cmd, args, {
		cwd: ROOT,
		stdio: options.stdio || 'inherit',
		encoding: 'utf8',
		...options
	});
	if (res.error) {
		throw res.error;
	}
	// Ctrl+C arriva anche al figlio: il comando termina per segnale e lo
	// script deve fermarsi qui, lasciando al finally il ripristino delle versioni.
	if (res.signal || interrupted) {
		throw new Error(`Interrotto (${res.signal || 'segnale'}) durante '${cmd}'`);
	}
	if (res.status !== 0 && !options.allowFailure) {
		const formatted = [cmd, ...args].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ');
		throw new Error(`Comando '${formatted}' fallito con codice di uscita ${res.status}`);
	}
	return res;
}

const timings = [];
const abortController = new AbortController();

// npm resta il punto d'ingresso canonico anche nei figli, senza interpolare
// argomenti in una shell o avviare PowerShell su Windows.
async function runNpm(script, args = [], { signal = abortController.signal, observe = () => {} } = {}) {
	const npmCli = process.env.npm_execpath;
	if (!npmCli || !/\.(?:c?js|mjs)$/i.test(npmCli)) {
		throw new Error('Avvia la pubblicazione con npm run nightly.');
	}
	signal.throwIfAborted();
	const detached = process.platform !== 'win32' && process.env.OMP_STUDIO_REMOTE_JOB !== '1';
	await new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [npmCli, 'run', script, '--', ...args], {
			cwd: ROOT,
			env: process.env,
			stdio: ['inherit', 'pipe', 'pipe'],
			windowsHide: true,
			detached
		});
		let killTimer;
		const abort = () => {
			if (!child.pid) return;
			if (process.platform === 'win32') {
				// Aspetta close prima di ripristinare versioni: npm puo avere
				// ancora Cargo/NSIS discendenti che leggono quei file.
				const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
					stdio: 'ignore',
					windowsHide: true
				});
				killer.once('error', () => child.kill('SIGTERM'));
			} else if (!detached) {
				child.kill('SIGTERM');
			} else {
				try { process.kill(-child.pid, 'SIGTERM'); } catch {}
				killTimer = setTimeout(() => {
					try { process.kill(-child.pid, 'SIGKILL'); } catch {}
				}, 1500);
				killTimer.unref();
			}
		};
		signal.addEventListener('abort', abort, { once: true });
		if (signal.aborted) abort();
		for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
			stream.on('data', (chunk) => {
				output.write(chunk);
				observe(chunk.toString());
			});
		}
		child.once('error', (error) => {
			signal.removeEventListener('abort', abort);
			clearTimeout(killTimer);
			reject(error);
		});
		child.once('close', (code, exitSignal) => {
			signal.removeEventListener('abort', abort);
			clearTimeout(killTimer);
			if (code === 0 && !exitSignal && !interrupted) resolve();
			else reject(new Error(`npm run ${script} interrotto o fallito (${exitSignal || code})`));
		});
	});
}

function snapshotBuildInputs() {
	const details = computeFrontendFingerprintDetails(ROOT);
	if (!details.receipt) throw new Error(`Impossibile attestare gli input della build (${details.error}): pubblicazione bloccata.`);
	return details;
}

async function buildInstaller(platform, signal) {
	let start = performance.now();
	console.log('\nCompilazione frontend...');
	await runNpm('build', [], { signal });
	timings.push({ fase: 'Frontend', secondi: ((performance.now() - start) / 1000).toFixed(1) });

	// Mantiene il packaging Tauri e il profilo nightly originali. Il frontend
	// e gia pronto: il merge temporaneo evita di compilarlo una seconda volta.
	const config = join(ROOT, '.omp', 'cache', 'nightly-build.json');
	mkdirSync(dirname(config), { recursive: true });
	writeFileSync(config, JSON.stringify({ build: { beforeBuildCommand: '' } }));
	const args = [...platform.bundleArgs];
	const separator = args.indexOf('--');
	args.splice(separator < 0 ? args.length : separator, 0, '--config', config);
	start = performance.now();
	let rustFinished = null;
	let lineBuffer = '';
	try {
		await runNpm('tauri', ['build', ...args], {
			signal,
			observe: (chunk) => {
				lineBuffer += chunk.replace(/\x1b\[[0-9;]*m/g, '');
				const lines = lineBuffer.split(/\r?\n/);
				lineBuffer = lines.pop() || '';
				for (const line of lines) {
					if (rustFinished === null && /\bFinished\b.*\bprofile\b/.test(line)) {
						rustFinished = performance.now();
					}
				}
			}
		});
		const end = performance.now();
		if (rustFinished !== null) {
			timings.push({ fase: 'Rust (avvio Tauri incluso)', secondi: ((rustFinished - start) / 1000).toFixed(1) });
			timings.push({ fase: 'Installer (dopo Cargo)', secondi: ((end - rustFinished) / 1000).toFixed(1) });
		} else {
			timings.push({ fase: 'Rust + installer (marker Cargo assente)', secondi: ((end - start) / 1000).toFixed(1) });
		}
	} finally {
		if (existsSync(config)) unlinkSync(config);
	}
}

// Con un gestore registrato Node non termina subito su Ctrl+C: lo script
// esce dal passo in corso e il finally rimette i quattro file di versione
// alla versione stabile. Senza, restavano sulla versione nightly.
let interrupted = false;
function installSignalHandlers() {
	for (const signal of ['SIGINT', 'SIGTERM']) {
		process.on(signal, () => {
			if (interrupted) return;
			interrupted = true;
			abortController.abort(new Error(`Interrotto da ${signal}`));
			console.error(`\n${signal} ricevuto: interrompo e ripristino i file di versione...`);
		});
	}
}

// Una sola chiamata Git restituisce sia lo stato del working tree sia HEAD:
// evita due processi per lo stesso controllo prima e dopo il preflight.
export function readWorkingTreeSnapshot() {
	const res = spawnSync('git', ['status', '--porcelain=v2', '--branch'], { cwd: ROOT, encoding: 'utf8' });
	if (res.error || res.status !== 0) {
		return { error: true, message: res.error?.message || `git status terminato con codice ${res.status}` };
	}
	const lines = String(res.stdout || '').split(/\r?\n/);
	const oidLine = lines.find((line) => line.startsWith('# branch.oid '));
	const oid = oidLine ? oidLine.slice('# branch.oid '.length).trim() : '';
	return {
		error: false,
		sha: oid && oid !== '(initial)' ? oid : null,
		dirty: lines.filter((line) => line && !line.startsWith('# ')).join('\n')
	};
}

// L'installer locale deve corrispondere al commit dichiarato in nightly.json,
// che e' anche quello compilato in cloud per gli altri sistemi operativi.
function assertCleanWorkingTree(opts, snapshot = readWorkingTreeSnapshot()) {
	if (snapshot.error) {
		throw new Error('Impossibile leggere lo stato git del working tree');
	}
	const dirty = snapshot.dirty;
	if (!dirty) return;
	if (opts.allowDirty && opts.dryRun) {
		console.warn('Attenzione: working tree con modifiche non committate (--allow-dirty).');
		return;
	}
	throw new Error(
		`Il working tree contiene modifiche non committate: committale prima della Nightly.\n${dirty}`
	);
}

function getCommitSha(snapshot = null) {
	if (snapshot?.sha) return snapshot.sha;
	const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
	if (res.error) {
		throw new Error(`Impossibile determinare il commit git corrente: ${res.error.message}`);
	}
	if (res.status !== 0 || !res.stdout) {
		throw new Error(
			`Impossibile determinare il commit git corrente: git rev-parse HEAD e' terminato con codice ${res.status}`
		);
	}
	return res.stdout.trim();
}

export function verifyGhAuth() {
	const res = spawnSync('gh', ['auth', 'status'], { cwd: ROOT, stdio: 'ignore' });
	if (res.error || res.status !== 0) {
		throw new Error(
			'GitHub CLI (gh) non risulta autenticata. Esegui `gh auth login` prima di pubblicare.'
		);
	}
}

// Identita' di firma macOS condivisa con i runner GitHub (secret APPLE_SIGNING_IDENTITY).
// Serve un certificato Apple con Team ID (R-MI-66): con il self-signed il
// portachiavi registra nelle partizioni l'hash di ogni build (`cdhash:`) e
// chiede di nuovo l'accesso a ogni aggiornamento; con il Team ID la partizione
// e' `teamid:` e vale per tutte le build.
const MAC_SIGNING_IDENTITY = 'Apple Development: apple@maurizioactis.it (PRF667R7JB)';

// La firma ad-hoc della configurazione lega l'identita' dell'app all'hash del
// binario: ogni aggiornamento sembrerebbe un'altra app e macOS richiederebbe di
// nuovo permessi e accesso al portachiavi. Nightly locale e DMG della stabile
// devono quindi usare lo stesso certificato delle build cloud, o non partire.
export function useMacSigningIdentity() {
	const identity = process.env.APPLE_SIGNING_IDENTITY || MAC_SIGNING_IDENTITY;
	const res = spawnSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' });
	if (res.status !== 0 || !res.stdout.includes(`"${identity}"`)) {
		throw new Error(
			`Identita' di firma macOS "${identity}" assente dal portachiavi: importa il certificato ` +
				'(vedi docs/DECISIONS.md, firma macOS) prima di pubblicare.'
		);
	}
	process.env.APPLE_SIGNING_IDENTITY = identity;
}

// Profilo Cargo `nightly` su tutte le piattaforme locali (stessa scelta del
// workflow cloud): compilazione piu' rapida a parita' di funzionalita'. Tauri
// scrive il bundle sotto `target/nightly`; la release stabile resta invariata.
export function getPlatformConfig(platform = process.platform) {
	switch (platform) {
		case 'win32':
			// NSIS zlib sul profilo nightly: installatore piu' grande ma piu' rapido.
			return {
				key: 'windows',
				name: 'Windows x64',
				bundleArgs: [
					'--bundles',
					'nsis',
					'--config',
					join('src-tauri', 'tauri.nightly.conf.json'),
					'--',
					'--profile',
					'nightly'
				],
				bundleDir: join(ROOT, 'src-tauri', 'target', 'nightly', 'bundle', 'nsis'),
				extensions: ['.exe']
			};
		case 'darwin':
			return {
				key: 'macos',
				name: 'macOS',
				bundleArgs: ['--bundles', 'dmg', '--', '--profile', 'nightly'],
				bundleDir: join(ROOT, 'src-tauri', 'target', 'nightly', 'bundle', 'dmg'),
				extensions: ['.dmg']
			};
		case 'linux':
			return {
				key: 'linux',
				name: 'Linux',
				bundleArgs: ['--bundles', 'deb,appimage', '--', '--profile', 'nightly'],
				bundleDir: join(ROOT, 'src-tauri', 'target', 'nightly', 'bundle'),
				extensions: ['.deb', '.AppImage', '.appimage']
			};
		default:
			throw new Error(`Piattaforma non supportata per build locale: ${platform}`);
	}
}

function findInstallers(platformConfig, version, buildStartTime) {
	const dir = platformConfig.bundleDir;
	if (!existsSync(dir)) {
		throw new Error(`Directory bundle non trovata: ${dir}`);
	}

	function scanDir(currentDir, results = []) {
		const entries = readdirSync(currentDir, { withFileTypes: true });
		for (const entry of entries) {
			const fullPath = join(currentDir, entry.name);
			if (entry.isDirectory()) {
				scanDir(fullPath, results);
			} else if (entry.isFile()) {
				const matchesExt = platformConfig.extensions.some((ext) =>
					entry.name.toLowerCase().endsWith(ext.toLowerCase())
				);
				if (matchesExt) {
					const stats = statSync(fullPath);
					results.push({
						path: fullPath,
						name: entry.name,
						size: stats.size,
						mtimeMs: stats.mtimeMs
					});
				}
			}
		}
		return results;
	}

	const candidates = scanDir(dir);
	if (candidates.length === 0) {
		throw new Error(`Nessun installer trovato in ${dir}`);
	}

	// 1. Cerca i file che contengono esattamente la versione nel nome
	const exactMatches = candidates.filter((c) => c.name.includes(version));
	if (exactMatches.length > 0) {
		return exactMatches;
	}

	// 2. Se non c'e' match per nome esatto, raggruppa per estensione e prendi il piu' recente
	candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
	const byExt = new Map();
	for (const cand of candidates) {
		const ext = cand.name.substring(cand.name.lastIndexOf('.')).toLowerCase();
		if (!byExt.has(ext)) {
			byExt.set(ext, cand);
		}
	}
	const selected = Array.from(byExt.values());
	for (const cand of selected) {
		if (buildStartTime && cand.mtimeMs < buildStartTime - 10000) {
			console.warn(
				`Attenzione: l'installer trovato (${cand.name}) e' anteriore all'avvio della build.`
			);
		}
	}
	return selected;
}

/**
 * Compila gli installer della piattaforma con la versione temporanea e rimette
 * i file di versione com'erano, qualunque sia l'esito.
 */
async function compileInstallers({ platform, version, commitSha, skipBuild = false, signal = abortController.signal }) {
	// Salva copie di backup in memoria per il ripristino
	const backups = new Map(VERSION_FILES.map((rel) => [rel, read(rel)]));
	let versionApplied = false;
	const buildStartTime = Date.now();

	try {
		// 1. Applica versione temporanea
		console.log(`Imposto la versione temporanea ${version}...`);
		// Il flag precede le scritture: se una fallisce a meta' (file bloccato su
		// Windows), quelle gia' fatte vanno comunque ripristinate dal finally.
		const edits = computeVersionBumps(version);
		versionApplied = true;
		for (const [rel, content] of edits) {
			write(rel, content);
		}
		const buildInputs = snapshotBuildInputs();

		// 2. Compilazione
		if (!skipBuild) {
			console.log(`\nAvvio compilazione Tauri (${platform.name})...`);
			await buildInstaller(platform, signal);
		} else {
			console.log(`\nSalto la compilazione (--skip-build).`);
		}
		// Installer grafico Windows: sostituisce il setup NSIS mantenendone il nome.
		// Idempotente, quindi vale anche con --skip-build. L'elenco si riusa poi
		// per lo staging, senza una seconda scansione della cartella bundle.
		let rawInstallers = null;
		if (platform.key === 'windows') {
			const start = performance.now();
			rawInstallers = findInstallers(platform, version, buildStartTime);
			for (const setup of rawInstallers) {
				wrapWindowsInstaller({ setupPath: setup.path, profile: 'nightly' });
				const stats = statSync(setup.path);
				setup.size = stats.size;
				setup.mtimeMs = stats.mtimeMs;
			}
			timings.push({ fase: 'Installer grafico', secondi: ((performance.now() - start) / 1000).toFixed(1) });
		}
		const afterInputs = snapshotBuildInputs();
		const currentCommit = getCommitSha();
		if (afterInputs.receipt !== buildInputs.receipt || currentCommit !== commitSha) {
			const beforeMap = new Map(buildInputs.entries.map(([n, ...rest]) => [n, rest.join(':')]));
			const afterMap = new Map(afterInputs.entries.map(([n, ...rest]) => [n, rest.join(':')]));
			const diffs = [];
			for (const [k, v] of beforeMap) {
				if (!afterMap.has(k)) {
					diffs.push(`rimosso: ${k}`);
				} else if (afterMap.get(k) !== v) {
					if (VERSION_FILES.includes(k)) {
						const text = read(k);
						const applied = edits.find(([rel]) => rel === k)?.[1];
						if (applied && text.replace(/\r\n/g, '\n') === applied.replace(/\r\n/g, '\n')) {
							continue;
						}
					}
					diffs.push(`modificato: ${k}`);
				}
			}
			for (const [k] of afterMap) {
				if (!beforeMap.has(k)) diffs.push(`aggiunto: ${k}`);
			}
			if (afterInputs.envSig !== buildInputs.envSig) diffs.push('envSignature cambiata');
			if (diffs.length > 0 || currentCommit !== commitSha) {
				console.error(`Differenze input build: ${diffs.join(', ')}`);
				throw new Error('Sorgenti o commit cambiati durante la build: installer non pubblicato.');
			}
		}
		return rawInstallers ?? findInstallers(platform, version, buildStartTime);
	} finally {
		// Ripristino garantito dei file di versione allo stato stabile pulito
		if (versionApplied) {
			console.log(`\nRipristino file di versione allo stato stabile...`);
			for (const [rel, originalContent] of backups) {
				write(rel, originalContent);
			}
			console.log(`File di versione ripristinati.`);
		}
	}
}

/** nightly.yml compila il commit da GitHub: se manca, il run fallirebbe dopo la partenza. */
function assertCommitOnMain(commitSha) {
	runCommand('git', ['fetch', '--quiet', 'origin', 'main']);
	if (!isGitAncestor(commitSha, 'FETCH_HEAD')) {
		throw new Error(`Il commit ${commitSha} non e' su main di GitHub: esegui prima git push origin main.`);
	}
}

/**
 * Compila gli installer mentre girano i test Rust e il gate nel cloud. Torna
 * solo con tutti i controlli verdi; il primo errore ferma anche gli altri.
 */
async function compileAndVerify({ opts, platform, version, commitSha, gateRun }) {
	let installers = null;
	const { signal } = abortController;
	const gate = gateRun ? waitForGate(gateRun, { signal }) : null;
	gate?.catch((error) => abortController.abort(error));
	const verify = async (branches) => printSummary(await verifyNightly({
		root: ROOT, full: opts.full, quick: false, lockHeld: true, signal, ...branches
	}));
	try {
		// Senza cloud nessun altro controlla tipi, test JS e relay. Prima della
		// build e non insieme: Vite riscrive i messaggi che i test stanno leggendo.
		if (!gateRun) await verify({ rust: false });
		await verify({
			frontend: false,
			whileTesting: async (testSignal) => {
				installers = await compileInstallers({ platform, version, commitSha, signal: testSignal });
			}
		});
		const start = performance.now();
		await gate;
		timings.push({ fase: 'Attesa del gate nel cloud', secondi: ((performance.now() - start) / 1000).toFixed(1) });
	} catch (error) {
		throw signal.aborted ? signal.reason : error;
	}
	return installers;
}

/** Segue il run Windows fino in fondo: chi ha lanciato la Nightly riceve un esito solo. */
async function reportWindowsRun(run) {
	console.log(`\nNightly per Mac pubblicata. Attendo Windows: ${run.url}`);
	const start = performance.now();
	const conclusion = await waitForRun(run, { signal: abortController.signal });
	timings.push({ fase: 'Attesa di Windows nel cloud', secondi: ((performance.now() - start) / 1000).toFixed(1) });
	if (conclusion === 'success') {
		console.log('Installer Windows pubblicato.');
		return;
	}
	process.exitCode = 1;
	console.error(`Installer Windows non pubblicato (${conclusion}): ${run.url}`);
}

async function main() {
	const opts = parseArgs();
	if (opts.help) {
		printHelp();
		return;
	}
	installSignalHandlers();
	await withNightlyLock(ROOT, () => publish(opts), {
		signal: abortController.signal,
		timeoutMs: PUBLISH_LOCK_WAIT_MS,
		retryIntervalMs: 1000
	});
}

/** Un commit bocciato per il codice fallirebbe di nuovo, dopo minuti (NLC-016). */
async function assertCommitNotRed(commitSha) {
	let red;
	try {
		red = await findRedCheck(commitSha, { signal: abortController.signal });
	} catch (error) {
		abortController.signal.throwIfAborted();
		console.warn(`Controlli precedenti del commit non leggibili (${error.message}): proseguo.`);
		return;
	}
	if (red) throw new Error(redCheckMessage(commitSha, red));
}

/** Il Mac compila, controlla e pubblica; da qui si segue il log fino all'esito. */
async function publishFromMac({ opts, machine, commitSha }) {
	const { signal } = abortController;
	const bridge = bridgeFromEnv();
	console.log(`Nightly affidata a ${machine.name}: compila il DMG e avvia Windows e Linux su GitHub.`);
	const job = await startWorker({ bridge, machine, commit: commitSha, args: opts.ignoreRed ? ['--ignore-red'] : [], signal });
	try {
		const status = await job.done;
		if (status.state !== 'exited' || status.code !== 0) {
			const reason = status.state === 'exited' ? `codice ${status.code}` : status.error || status.state;
			throw new Error(`Nightly su ${machine.name} non riuscita (${reason}). Per compilare da qui: npm run nightly -- --no-remote`);
		}
	} finally {
		if (!job.finished) await job.cancel();
	}
	const { version, commit } = publishedNightlyManifest() ?? {};
	if (commit !== commitSha) throw new Error(`${machine.name} ha finito, ma la Nightly pubblicata e' del commit ${commit ?? 'sconosciuto'}.`);
	await notifyStudio({ bridge, version, machineIds: [machine.id] });
	console.log(`\nNightly ${version} pubblicata da ${machine.name}.`);
}

async function publish(opts) {
	const totalStart = performance.now();
	// Il worker gira nella cartella di lavoro dedicata di «Esegui su macchina»,
	// gia' al commit esatto: il preflight l'ha fatto il coordinatore sullo stesso
	// commit, e qui non si ripete (R-MI-37).
	if (opts.worker && !opts.buildId) throw new Error('--worker richiede --build-id');
	let initialTree = null;
	if (!opts.worker) {
		initialTree = readWorkingTreeSnapshot();
		assertCleanWorkingTree(opts, initialTree);
	}
	const commitSha = getCommitSha(initialTree);
	const platform = getPlatformConfig();
	// Dal Mac i controlli lunghi non precedono la build: girano insieme a lei e
	// nel cloud, e la pubblicazione li aspetta tutti (NLC-012).
	const parallel = platform.key === 'macos' && !opts.worker && !opts.skipBuild;
	let remote = null;
	let earlyPublished;
	if (!opts.worker && !opts.dryRun) {
		verifyGhAuth();
		// Sotto il lock si rilegge lo stato pubblicato: una Nightly appena
		// conclusa da un'altra richiesta non viene ripetuta su questo commit.
		earlyPublished = publishedNightlyDetails();
		const grouping = nightlyPublicationDecision({
			commit: commitSha,
			published: earlyPublished,
			isAncestor: isGitAncestor,
			republish: opts.republish
		});
		if (grouping.action === 'skip') {
			console.log(grouping.message);
			return;
		}
		if (grouping.reason === 'missing-installers') console.log(grouping.message);
		if (!opts.ignoreRed) await assertCommitNotRed(commitSha);
		if (platform.key === 'windows' && !opts.noRemote && !opts.skipBuild && !opts.buildId) {
			assertCommitOnMain(commitSha);
			remote = await chooseWorker({ bridge: bridgeFromEnv(), localPlatform: platform.key, signal: abortController.signal });
		}
	}
	const delegated = remote?.mode === 'machine';
	if (!opts.worker) {
		const verification = await verifyNightly({
			root: ROOT,
			full: opts.full,
			frontend: !parallel && !delegated,
			rust: !parallel && !delegated,
			lockHeld: true,
			signal: abortController.signal,
			skipCommandCheck: opts.skipCommandCheck,
			skipSetupFlowCheck: opts.skipSetupFlowCheck
		});
		printSummary(verification);

		const verifiedTree = readWorkingTreeSnapshot();
		assertCleanWorkingTree(opts, verifiedTree);
		if (getCommitSha(verifiedTree) !== commitSha) {
			throw new Error('Commit cambiato durante il preflight: pubblicazione interrotta.');
		}
	}
	if (delegated) return publishFromMac({ opts, machine: remote.machine, commitSha });
	// Con CI=true (impostata anche da alcuni terminali e agenti) il bundler di
	// Tauri salta lo script Finder del DMG: niente sfondo ne' posizioni delle icone.
	if (process.platform === 'darwin') {
		useMacSigningIdentity();
		process.env.TAURI_BUNDLER_DMG_IGNORE_CI = 'true';
	}
	// Il numero e' calcolato una volta sola qui; prima di pubblicare si
	// ricontrolla che nessuno abbia pubblicato nel frattempo (AGG-009).
	let initialPublished = null;
	let buildId;
	const provisionalBuild = opts.dryRun && !opts.buildId;
	if (opts.buildId) {
		buildId = normalizeBuildId(opts.buildId);
	} else if (opts.dryRun) {
		// Dry-run senza --build-id: nessuna chiamata a GitHub, solo un numero
		// locale per compilare e generare il manifest di prova.
		buildId = normalizeBuildId();
	} else {
		initialPublished = earlyPublished !== undefined ? earlyPublished : publishedNightlyManifest();
		buildId = nextNightlyNumber(initialPublished?.version ?? null);
	}
	if (!opts.worker && !opts.dryRun && opts.buildId) {
		initialPublished = earlyPublished !== undefined ? earlyPublished : publishedNightlyManifest();
	}
	const version = getNightlyVersion(buildId);

	console.log(`\n========================================`);
	console.log(`  ${opts.worker ? 'Build Nightly per il coordinatore' : 'Pubblicazione Nightly Locale'}`);
	console.log(`========================================`);
	console.log(`  Piattaforma:  ${platform.name}`);
	console.log(`  Build ID:     ${buildId}${provisionalBuild ? ' (provvisorio)' : ''}`);
	console.log(`  Versione:     ${version}${provisionalBuild ? ' (provvisoria)' : ''}`);
	console.log(`  Commit:       ${commitSha}`);
	console.log(`  Modalita':    ${opts.worker ? 'WORKER (nessun upload)' : opts.dryRun ? 'DRY-RUN (nessun upload)' : 'Pubblicazione GitHub'}`);
	console.log(`========================================\n`);
	if (provisionalBuild) {
		console.warn('Dry-run senza --build-id: numero e versione sono provvisori, GitHub non viene interrogato.');
	}

	// Un run per piattaforma: Linux non deve mai trattenere Windows, e un suo
	// errore si recupera alla Nightly successiva.
	const cloudRuns = {};
	if (parallel && !opts.dryRun && !opts.noCloud) {
		assertCommitOnMain(commitSha);
		for (const target of opts.remote ? ['linux'] : ['windows', 'linux']) {
			try {
				cloudRuns[target] = await dispatchNightlyRun({ commit: commitSha, buildId, platforms: target, signal: abortController.signal });
				console.log(`Build ${target} avviata su GitHub: ${cloudRuns[target].url}`);
			} catch (error) {
				abortController.signal.throwIfAborted();
				console.warn(`GitHub non ha avviato la build ${target} (${error.message}).`);
			}
		}
	}

	// Build distribuita (R-MI-37): l'altra piattaforma la compila l'altra
	// macchina collegata, in parallelo a questa; fuori da Studio `mode: none`.
	let worker = null;
	let published = false;
	if (!opts.worker && !opts.noRemote && !opts.skipBuild && !cloudRuns.windows) {
		const bridge = bridgeFromEnv();
		remote ??= await chooseWorker({ bridge, localPlatform: platform.key, signal: abortController.signal });
		if (remote.mode === 'machine') {
			console.log(`Build ${remote.platform} affidata a ${remote.machine.name}, in parallelo a questa.`);
			try {
				worker = await startWorker({ bridge, machine: remote.machine, buildId, commit: commitSha, signal: abortController.signal });
			} catch (error) {
				abortController.signal.throwIfAborted();
				console.warn(`Impossibile avviare ${remote.machine.name} (${error.message}): ${remote.platform} passa al cloud.`);
			}
			// L'esito si legge dopo la build locale; un rifiuto prima non deve
			// diventare un errore non gestito.
			worker?.done.catch(() => {});
		} else if (remote.mode === 'local') {
			console.log(`Build ${remote.platform} esclusa: pubblico solo ${platform.name}.`);
		} else if (remote.mode === 'cloud') {
			console.log(`Build ${remote.platform} affidata al cloud.`);
		}
	}

	const stagingDir = join(ROOT, opts.worker ? WORKER_STAGING : 'staging-nightly');
	const remoteDir = join(ROOT, 'staging-nightly-remote');

	try {
		const rawInstallers = parallel
			? await compileAndVerify({ opts, platform, version, commitSha, gateRun: cloudRuns.windows ?? cloudRuns.linux })
			: await compileInstallers({ platform, version, commitSha, skipBuild: opts.skipBuild });

		// 3. Individuazione installer e preparazione staging piatto con nomi normalizzati a punti
		const counterparts = rawInstallers.flatMap((installer) => {
			const path = `${installer.path}.sig`;
			if (!existsSync(path)) return [];
			const signature = statSync(path);
			return signature.isFile() && signature.mtimeMs >= installer.mtimeMs
				? [{ path, name: `${installer.name}.sig`, size: signature.size, mtimeMs: signature.mtimeMs }]
				: [];
		});
		rawInstallers.push(...counterparts);
		if (existsSync(stagingDir)) {
			rmSync(stagingDir, { recursive: true, force: true });
		}
		mkdirSync(stagingDir, { recursive: true });

		console.log(`\nPreparazione staging piatto (${rawInstallers.length} file)...`);
		const stagedInstallers = [];
		const checksums = {};
		const sha256Lines = [];

		for (const raw of rawInstallers) {
			// Normalizza a punti PRIMA di calcolare checksum e caricare
			const targetName = raw.name.replace(/ /g, '.');
			const targetPath = join(stagingDir, targetName);
			copyFileSync(raw.path, targetPath);

			const fileBuffer = readFileSync(targetPath);
			const fileSha = createHash('sha256').update(fileBuffer).digest('hex');
			const stats = statSync(targetPath);

			checksums[targetName] = fileSha;
			sha256Lines.push(`${fileSha}  ${targetName}`);
			stagedInstallers.push({
				name: targetName,
				path: targetPath,
				size: stats.size,
				sha256: fileSha
			});

			const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
			console.log(`  - ${targetName} (${sizeMb} MB) -> SHA256: ${fileSha}`);
		}

		// Installer per il coordinatore: li riporta «Esegui su macchina».
		if (opts.worker) {
			const workerManifest = {
				platform: platform.key,
				version,
				commit: commitSha,
				installers: stagedInstallers.map(({ name, size, sha256 }) => ({ name, size, sha256 }))
			};
			writeFileSync(join(stagingDir, WORKER_MANIFEST), JSON.stringify(workerManifest, null, 2) + '\n', 'utf8');
			console.log(`\nInstaller pronti per il coordinatore in ${stagingDir}.`);
			return;
		}

		// Installer dell'altra macchina: stessa versione e stesso commit, o niente.
		if (worker) {
			const status = await worker.done.catch((error) => ({ state: 'failed', error: error.message }));
			if (status.state === 'exited' && status.code === 0) {
				try {
					const workerManifest = await worker.collect(remoteDir);
					mergeWorker({ manifest: workerManifest, version, commit: commitSha, stagingDir, staged: stagedInstallers, checksums, sha256Lines });
					remote.ok = true;
					for (const installer of workerManifest.installers) {
						console.log(`  - ${installer.name} (${remote.machine.name}) -> SHA256: ${installer.sha256}`);
					}
				} catch (error) {
					console.warn(`Installer di ${remote.machine.name} non usabili (${error.message}): ${remote.platform} passa al cloud.`);
				}
			} else {
				const reason = status.state === 'exited' ? `codice ${status.code}` : status.error || status.state;
				console.warn(`Build su ${remote.machine.name} non riuscita (${reason}): ${remote.platform} passa al cloud.`);
			}
		}

		// Scrivi file SHA256SUMS.txt nello staging
		const sumsPath = join(stagingDir, 'SHA256SUMS.txt');
		writeFileSync(sumsPath, sha256Lines.join('\n') + '\n', 'utf8');

		// 4. Generazione manifest e note
		// Il campo legacy `sha256` si riferisce esplicitamente all'installer Windows .exe se presente
		const exeInstaller = stagedInstallers.find((i) => i.name.toLowerCase().endsWith('.exe'));
		const legacySha256 = exeInstaller ? exeInstaller.sha256 : (stagedInstallers[0] ? stagedInstallers[0].sha256 : undefined);

		const manifest = {
			version,
			commit: commitSha,
			published_at: new Date().toISOString(),
			checksums,
			sha256: legacySha256
		};
		const manifestPath = join(stagingDir, 'nightly.json');
		writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

		const notesContent = [
			`Build locale del commit \`${commitSha}\` (${platform.name}${remote?.ok ? `, ${remote.platform} da ${remote.machine.name}` : ''}).`,
			'',
			`Versione prerelease: \`${version}\``,
			'',
			'Questa versione può contenere modifiche sperimentali non ancora verificate per il canale stabile.'
		].join('\n');
		const notesPath = join(stagingDir, 'nightly-notes.md');
		writeFileSync(notesPath, notesContent + '\n', 'utf8');

		// 5. Upload GitHub fail-safe (upload/clobber prima, poi pulizia obsoleti, poi spostamento tag)
		if (!opts.dryRun) {
			// Prima di toccare GitHub si rilegge lo stato pubblicato (per id) e il
			// tag: se qualcuno ha pubblicato durante la build la versione o il
			// commit non sono piu' quelli giusti, e il tag non puo' tornare indietro.
			const currentPublished = publishedNightlyManifest();
			const tagCommit = remoteNightlyTagCommit();
			const conflict = nightlyPublishConflict({
				expectedVersion: version,
				expectedCommit: commitSha,
				initialPublished,
				published: currentPublished,
				tagCommit,
				tagIsAncestor: !tagCommit || tagCommit === commitSha || isGitAncestor(tagCommit, commitSha)
			});
			if (conflict) throw new Error(`Pubblicazione Nightly fermata: ${conflict}`);
			const uploadStart = performance.now();
			const uploadFiles = [
				...stagedInstallers.map((i) => i.path),
				sumsPath,
				manifestPath
			];

			const releaseCheck = runCommand('gh', ['release', 'view', 'nightly'], {
				stdio: 'ignore',
				allowFailure: true
			});
			const releaseExists = releaseCheck.status === 0;

			if (releaseExists) {
				// `gh release upload --clobber` e `gh release view` leggono gli asset da
				// `releases/tags/nightly`, una copia in cache che resta indietro anche di
				// decine di minuti dopo una pubblicazione: elenca asset gia' cancellati
				// (il clobber va in 404) oppure nessun asset (l'upload va in 422
				// «already exists»). `releases/{id}` e' aggiornato: gli asset si
				// leggono e si cancellano per id da li'.
				const releaseId = String(
					runCommand('gh', ['api', 'repos/{owner}/{repo}/releases/tags/nightly', '--jq', '.id'], {
						stdio: 'pipe'
					}).stdout
				).trim();
				const listRemoteAssets = () =>
					JSON.parse(
						String(
							runCommand('gh', ['api', `repos/{owner}/{repo}/releases/${releaseId}/assets?per_page=100`], {
								stdio: 'pipe'
							}).stdout
						)
					);
				// GitHub sostituisce gli spazi dei nomi file con punti.
				const currentNames = new Set(
					[...stagedInstallers.map((i) => i.name), 'SHA256SUMS.txt', 'nightly.json'].map((n) =>
						n.replace(/ /g, '.')
					)
				);

				console.log(`Sostituzione asset nella prerelease 'nightly' (release ${releaseId})...`);
				for (const asset of listRemoteAssets()) {
					if (currentNames.has(asset.name)) {
						runCommand('gh', ['api', '-X', 'DELETE', `repos/{owner}/{repo}/releases/assets/${asset.id}`]);
					}
				}
				runCommand('gh', ['release', 'upload', 'nightly', ...uploadFiles]);

				console.log(`Aggiornamento metadati prerelease 'nightly'...`);
				runCommand('gh', [
					'release',
					'edit',
					'nightly',
					'--title',
					`Nightly ${version}`,
					'--notes-file',
					notesPath,
					'--prerelease'
				]);

				// Rimuove solo gli asset obsoleti non appartenenti al set appena caricato
				console.log(`Pulizia asset obsoleti dalla prerelease 'nightly'...`);
				for (const asset of listRemoteAssets()) {
					if (!currentNames.has(asset.name) && !asset.name.includes(version)) {
						console.log(`Eliminazione asset obsoleto: ${asset.name}`);
						runCommand('gh', ['api', '-X', 'DELETE', `repos/{owner}/{repo}/releases/assets/${asset.id}`], {
							allowFailure: true
						});
					}
				}
			} else {
				console.log(`Creazione nuova prerelease 'nightly'...`);
				runCommand('gh', [
					'release',
					'create',
					'nightly',
					...uploadFiles,
					// gh crea il tag se manca: deve nascere gia' sul commit giusto,
					// altrimenti il lease qui sotto lo troverebbe spostato.
					'--target',
					commitSha,
					'--prerelease',
					'--title',
					`Nightly ${version}`,
					'--notes-file',
					notesPath
				]);
			}

			// Spostamento del tag git mobile 'nightly' solo a valle del completamento dell'upload
			console.log(`\nAggiorno il tag git 'nightly' sul commit ${commitSha}...`);
			runCommand('git', ['tag', '-f', 'nightly', commitSha]);
			// Il lease impedisce di spostare il tag se un'altra pubblicazione lo
			// ha mosso dopo il controllo: il tag nightly non torna mai indietro.
			runCommand('git', [
				'push',
				`--force-with-lease=refs/tags/nightly:${tagCommit ?? ''}`,
				'origin',
				'refs/tags/nightly'
			]);
			// Da qui i run del cloud hanno una Nightly da completare.
			published = true;

			// Completa la release con gli installer degli altri sistemi operativi: il
			// workflow compila lo stesso commit con lo stesso build-id (quindi la stessa
			// versione) e aggiunge i propri asset senza toccare quelli appena caricati.
			if (!opts.noCloud) {
				const others = cloudPlatforms({ all: ALL_PLATFORMS, local: platform.key, remote }).filter((target) => !cloudRuns[target]);
				// Un run per piattaforma: un runner macOS mai assegnato non trattiene Linux.
				for (const target of others) {
					console.log(`\nAvvio su GitHub la build di ${target} per il commit ${commitSha}...`);
					runCommand('gh', [
						'workflow',
						'run',
						'nightly.yml',
						'--ref',
						'main',
						'-f',
						`commit=${commitSha}`,
						'-f',
						`build_id=${buildId}`,
						'-f',
						`platforms=${target}`,
						'-f',
						'ignore_red=true'
					]);
				}
			}

			console.log(`\nPrerelease Nightly pubblicata con successo!`);
			runCommand('gh', ['api', `repos/{owner}/{repo}/releases/tags/nightly`, '--jq', '.html_url'], {
				allowFailure: true
			});
			timings.push({ fase: 'Upload e aggiornamento release', secondi: ((performance.now() - uploadStart) / 1000).toFixed(1) });
			// Studio cerca aggiornamenti ogni 6 ore: qui lo si avvisa subito, e
			// l'altra macchina lo segue appena questa e' aggiornata (R-MI-64).
			await notifyStudio({ bridge: bridgeFromEnv(), version, machineIds: remote?.ok ? [remote.machine.id] : [] });
			if (cloudRuns.windows) await reportWindowsRun(cloudRuns.windows);
		} else {
			console.log(`\n[DRY-RUN] File di staging generati in ${stagingDir}`);
			console.log(`[DRY-RUN] Manifest:\n${JSON.stringify(manifest, null, 2)}`);
			console.log(`[DRY-RUN] Nessun upload effettuato su GitHub.`);
		}
	} finally {
		// Senza una Nightly da completare i run aspetterebbero il tag a vuoto.
		if (!published) await cancelRuns(Object.values(cloudRuns));
		// Un'interruzione o un errore qui ferma anche la build dell'altra macchina.
		if (worker && !worker.finished) {
			await worker.cancel();
		}
		// Lo staging del worker resta: il coordinatore lo scarica a job finito.
		if (!opts.dryRun && !opts.worker && existsSync(stagingDir)) {
			rmSync(stagingDir, { recursive: true, force: true });
		}
		if (existsSync(remoteDir)) {
			rmSync(remoteDir, { recursive: true, force: true });
		}
		console.table(timings);
		console.log(`Tempo totale locale: ${((performance.now() - totalStart) / 1000).toFixed(1)} s`);
	}
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	main().catch((err) => {
		console.error(`\nErrore durante la pubblicazione nightly:`, err.message || err);
		process.exit(1);
	});
}
