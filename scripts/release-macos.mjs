#!/usr/bin/env node
// Release stabile, parte macOS: compila il DMG universale su questo Mac, lo
// verifica, lo carica nella bozza della release e solo allora invia il tag.
// Il tag avvia release.yml, che compila Windows e Linux, ricontrolla il DMG e
// pubblica quando tutti i gate sono verdi: un errore qui non lascia tracce pubbliche.
//
// Uso (dopo bump, commit e tag locale; vedi docs/PUBBLICAZIONE.md):
//   npm run release:macos                  # build, bozza su GitHub, push di main e tag
//   npm run release:macos -- --build-only  # solo build e verifica, senza GitHub
//
// Se il tag e' gia' su GitHub (riparazione) sostituisce il DMG e riavvia il workflow.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { withNightlyLock } from './nightly-lock.mjs';
import { ROOT, isGitAncestor, read } from './nightly-version.mjs';
import { readWorkingTreeSnapshot, runCommand, useMacSigningIdentity, verifyGhAuth } from './publish-nightly.mjs';
import { checkVersionAlignment } from './release.mjs';
import { COMMIT_PLIST_KEY, verifyMacDmg } from './verify-macos-dmg.mjs';

const WORK_DIR = join(ROOT, '.omp', 'cache', 'release-macos');
const BUNDLE_DIR = join(ROOT, 'src-tauri', 'target', 'universal-apple-darwin', 'release', 'bundle', 'dmg');

const capture = (cmd, args) => runCommand(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] }).stdout.trim();

/**
 * Come avviare il workflow dopo l'upload: `push` per una release nuova,
 * `dispatch` se il tag e' gia' su GitHub. Lancia se il commit compilato non
 * e' quello che verrebbe pubblicato.
 */
export function planRelease({ tag, commit, localTagCommit, remoteTagCommit, branch, containsRemoteMain }) {
	if (localTagCommit !== commit) {
		throw new Error(`Il tag locale ${tag} ${localTagCommit ? `punta a ${localTagCommit}` : 'non esiste'}: deve puntare a HEAD (${commit}).`);
	}
	if (remoteTagCommit) {
		if (remoteTagCommit !== commit) throw new Error(`Il tag ${tag} su GitHub punta a ${remoteTagCommit}, non a ${commit}.`);
		return 'dispatch';
	}
	if (branch !== 'main') throw new Error(`Una release nuova parte da main, non da ${branch || 'un commit staccato'}.`);
	if (!containsRemoteMain) throw new Error('main su GitHub contiene commit assenti qui: allinea il ramo e ricrea il tag.');
	return 'push';
}

/** Commit di un tag remoto: per i tag annotati vale la riga `^{}`. */
function remoteTagCommit(tag) {
	const lines = capture('git', ['ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`]).split('\n');
	const line = lines.find((entry) => entry.endsWith('^{}')) ?? lines[0];
	return line ? line.split(/\s+/)[0] : null;
}

function localTagCommit(tag) {
	const res = runCommand('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], {
		stdio: 'pipe',
		allowFailure: true
	});
	return res.status === 0 ? res.stdout.trim() : null;
}

function readTree() {
	const snapshot = readWorkingTreeSnapshot();
	if (snapshot.error || !snapshot.sha) throw new Error(`Impossibile leggere lo stato git: ${snapshot.message ?? 'nessun commit'}`);
	return snapshot;
}

/**
 * Mette davanti nel PATH la toolchain fissata da release.yml, con la libreria
 * standard Intel: il Rust di Homebrew compila solo per l'architettura del Mac.
 */
function useRustToolchain() {
	const version = /toolchain: "([\d.]+)"/.exec(read('.github/workflows/release.yml'))?.[1];
	if (!version) throw new Error('Versione di Rust non trovata in .github/workflows/release.yml.');
	const setup = `brew install rustup && "$(brew --prefix rustup)/bin/rustup" toolchain install ${version} --profile minimal --target aarch64-apple-darwin --target x86_64-apple-darwin`;
	const rustup = ['rustup', '/opt/homebrew/opt/rustup/bin/rustup', '/usr/local/opt/rustup/bin/rustup'].find(
		(candidate) => spawnSync(candidate, ['--version'], { stdio: 'ignore' }).status === 0
	);
	if (!rustup) throw new Error(`rustup non trovato. Prepara il Mac con:\n  ${setup}`);
	const targets = spawnSync(rustup, ['target', 'list', '--installed', '--toolchain', version], { encoding: 'utf8' });
	const installed = targets.status === 0 ? targets.stdout.split(/\s+/) : [];
	if (!['aarch64-apple-darwin', 'x86_64-apple-darwin'].every((target) => installed.includes(target))) {
		throw new Error(`Rust ${version} con i target Apple Silicon e Intel non e' installato. Esegui:\n  ${setup}`);
	}
	const bin = dirname(capture(rustup, ['which', '--toolchain', version, 'cargo']));
	process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
	console.log(`Toolchain: Rust ${version}`);
}

function buildDmg({ version, commit }) {
	rmSync(WORK_DIR, { recursive: true, force: true });
	mkdirSync(WORK_DIR, { recursive: true });
	const plist = join(WORK_DIR, 'Info.plist');
	writeFileSync(
		plist,
		`<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>${COMMIT_PLIST_KEY}</key><string>${commit}</string></dict></plist>\n`
	);

	// Un DMG di una build precedente non deve poter passare per quello nuovo.
	const built = join(BUNDLE_DIR, `OMP Studio_${version}_universal.dmg`);
	rmSync(built, { force: true });

	runCommand('bun', ['install', '--frozen-lockfile']);
	runCommand('bun', [
		'tauri', 'build',
		'--bundles', 'app,dmg',
		'--target', 'universal-apple-darwin',
		'--config', JSON.stringify({ bundle: { macOS: { infoPlist: plist } } })
	]);
	if (!existsSync(built)) throw new Error(`DMG non trovato: ${built}`);

	// Stesso nome con i punti che usa la release: GitHub sostituisce gli spazi.
	const dmg = join(WORK_DIR, `OMP.Studio_${version}_universal.dmg`);
	copyFileSync(built, dmg);
	return dmg;
}

/** Carica il DMG nella release del tag, creando la bozza se manca. */
function uploadDmg({ tag, version, dmg }) {
	// Le bozze non compaiono in `releases/tags/<tag>`: si cercano nell'elenco.
	const findReleases = () =>
		capture('gh', [
			'api', '--paginate', 'repos/{owner}/{repo}/releases?per_page=100',
			'--jq', `.[] | select(.tag_name == "${tag}") | .id`
		]).split('\n').filter(Boolean);
	const releases = findReleases();
	if (releases.length > 1) throw new Error(`Ci sono ${releases.length} release per ${tag} su GitHub: elimina le bozze doppie.`);

	const name = `OMP.Studio_${version}_universal.dmg`;
	if (releases.length === 1) {
		// Sostituzione per id, come la Nightly: `--clobber` legge un elenco in cache.
		const stale = capture('gh', [
			'api', `repos/{owner}/{repo}/releases/${releases[0]}/assets?per_page=100`,
			'--jq', `.[] | select(.name == "${name}") | .id`
		]);
		if (stale) runCommand('gh', ['api', '-X', 'DELETE', `repos/{owner}/{repo}/releases/assets/${stale}`]);
		runCommand('gh', ['release', 'upload', tag, dmg]);
		return;
	}
	runCommand('gh', [
		'release', 'create', tag, dmg,
		'--draft',
		'--title', tag,
		'--notes', 'Bozza in attesa degli installer Windows e Linux: la pubblica release.yml.',
		...(version.includes('-') ? ['--prerelease'] : [])
	]);
}

async function release({ buildOnly }) {
	const { ok, version } = checkVersionAlignment({ silent: true });
	if (!ok) throw new Error('I quattro file di versione non sono allineati: npm run release -- --check');
	const tag = `v${version}`;
	const before = readTree();
	if (before.dirty && !buildOnly) {
		throw new Error(`Il working tree contiene modifiche non committate: il DMG non corrisponderebbe al tag.\n${before.dirty}`);
	}
	// Una prova con modifiche locali resta riconoscibile e la CI la rifiuta.
	const commit = before.dirty ? `${before.sha}-dirty` : before.sha;

	let plan = null;
	if (!buildOnly) {
		verifyGhAuth();
		runCommand('git', ['fetch', '--quiet', 'origin', 'main']);
		plan = planRelease({
			tag,
			commit,
			localTagCommit: localTagCommit(tag),
			remoteTagCommit: remoteTagCommit(tag),
			branch: capture('git', ['branch', '--show-current']),
			containsRemoteMain: isGitAncestor('FETCH_HEAD', commit)
		});
	}

	useRustToolchain();
	useMacSigningIdentity();
	// Con CI=true (impostata anche da alcuni agenti) il bundler salta lo script
	// Finder del DMG: niente sfondo ne' posizioni delle icone.
	process.env.TAURI_BUNDLER_DMG_IGNORE_CI = 'true';

	console.log(`Compilo il DMG universale di Studio ${version} (${commit})...`);
	const dmg = buildDmg({ version, commit });
	const after = readTree();
	if (after.sha !== before.sha || after.dirty !== before.dirty) {
		throw new Error('Sorgenti o commit cambiati durante la build: DMG non pubblicato.');
	}
	const checked = verifyMacDmg({
		dmg,
		version,
		commit,
		requireTeamId: true,
		requireNotarization: Boolean(process.env.APPLE_ID)
	});
	console.log(`DMG valido: ${checked.archs.join(' + ')}, Team ID ${checked.team}.`);
	console.log(`${createHash('sha256').update(readFileSync(dmg)).digest('hex')}  ${dmg}`);
	if (buildOnly) return;

	console.log(`Carico il DMG nella release ${tag}...`);
	uploadDmg({ tag, version, dmg });
	if (plan === 'push') {
		// Atomico: se main e' avanzato durante la build non parte nemmeno il tag.
		runCommand('git', ['push', '--atomic', 'origin', `${commit}:refs/heads/main`, `refs/tags/${tag}`]);
	} else {
		runCommand('gh', ['workflow', 'run', 'release.yml', '--ref', 'main', '-f', `tag=${tag}`]);
	}
	console.log(`\nrelease.yml avviato per ${tag}: compila Windows e Linux, verifica il DMG e pubblica la release.`);
	console.log('Segui il run con: gh run list --workflow release.yml --limit 1');
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	try {
		const { values } = parseArgs({ options: { 'build-only': { type: 'boolean', default: false } } });
		if (process.platform !== 'darwin') throw new Error('Il DMG universale si compila solo su macOS.');
		await withNightlyLock(ROOT, () => release({ buildOnly: values['build-only'] }));
	} catch (error) {
		console.error(`\nRelease macOS interrotta: ${error.message}`);
		process.exit(1);
	}
}
