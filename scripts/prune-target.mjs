/**
 * Pota la cartella `target` di Cargo prima delle build della Nightly.
 *
 * Cargo non cancella mai nulla: ogni variante del crate (lib, test, bin,
 * check/build, flag diversi) tiene la sua cartella incrementale da 1-2 GB e
 * ogni profilo la sua copia completa delle dipendenze. Le varianti e i profili
 * che nessuno usa piu' restano per sempre e portano `target` a decine di GB.
 *
 * Regole, applicate solo dentro `target` della copia corrente:
 * 1. incremental: per ogni crate resta la variante usata piu' di recente; le
 *    altre ferme da piu' di 7 giorni vengono tolte;
 * 2. profili (debug, nightly, release, <triple>/release) fermi da 30 giorni;
 * 3. se `target` supera 30 GB si toglie il profilo usato meno di recente,
 *    mai l'ultimo rimasto (controllo al massimo una volta al giorno).
 *
 * Tutto cio' che si toglie Cargo lo ricostruisce alla build successiva.
 *
 * Uso: node scripts/prune-target.mjs [--dry-run]
 */
import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DAY_MS = 86_400_000;

export const DEFAULT_PRUNE_LIMITS = Object.freeze({
	staleIncrementalDays: 7,
	staleProfileDays: 30,
	maxTargetBytes: 30 * 1024 ** 3
});

export const getTargetDir = (root) =>
	// Cargo gira da `src-tauri`: un percorso relativo parte da li'.
	resolve(root, 'src-tauri', process.env.CARGO_TARGET_DIR || 'target');

function listDirs(dir) {
	try {
		return readdirSync(dir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => join(dir, entry.name));
	} catch {
		return [];
	}
}

function mtimeMs(path) {
	try {
		return statSync(path).mtimeMs;
	} catch {
		return 0;
	}
}

// Un profilo e' la cartella in cui Cargo scrive `.fingerprint`: `target/debug`
// oppure, con un target esplicito, `target/<triple>/release`.
function isProfile(dir) {
	try {
		return statSync(join(dir, '.fingerprint')).isDirectory();
	} catch {
		return false;
	}
}

export function findProfiles(targetDir) {
	const profiles = [];
	for (const dir of listDirs(targetDir)) {
		if (isProfile(dir)) profiles.push(dir);
		else for (const inner of listDirs(dir)) if (isProfile(inner)) profiles.push(inner);
	}
	return profiles;
}

// Cargo riscrive l'impronta di ogni unita' che ricompila e rustc apre una
// sessione nuova nell'incrementale: la piu' recente delle due e' l'ultimo uso.
function lastActivity(profile) {
	let latest = mtimeMs(profile);
	for (const dir of [...listDirs(join(profile, '.fingerprint')), ...listDirs(join(profile, 'incremental'))]) {
		latest = Math.max(latest, mtimeMs(dir));
	}
	return latest;
}

export function dirSize(dir) {
	let total = 0;
	const stack = [dir];
	while (stack.length > 0) {
		const current = stack.pop();
		let entries;
		try {
			entries = readdirSync(current, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries) {
			const path = join(current, entry.name);
			if (entry.isDirectory()) stack.push(path);
			else if (entry.isFile()) {
				try {
					total += statSync(path).size;
				} catch {
					// File sparito durante la scansione: non conta.
				}
			}
		}
	}
	return total;
}

/**
 * @param {{ targetDir: string, now?: number, limits?: Partial<typeof DEFAULT_PRUNE_LIMITS>, dryRun?: boolean }} options
 * @returns {{ removed: { path: string, reason: string, bytes: number }[], failed: { path: string, error: string }[] }}
 */
export function pruneTarget({ targetDir, now = Date.now(), limits = {}, dryRun = false }) {
	const { staleIncrementalDays, staleProfileDays, maxTargetBytes } = { ...DEFAULT_PRUNE_LIMITS, ...limits };
	const removed = [];
	const failed = [];

	const remove = (path, reason, bytes = dirSize(path)) => {
		if (!dryRun) {
			try {
				rmSync(path, { recursive: true, force: true });
			} catch (error) {
				// Su Windows un eseguibile in uso blocca la cartella: si riprova alla prossima build.
				failed.push({ path, error: String(error?.message || error) });
				return false;
			}
		}
		removed.push({ path, reason, bytes });
		return true;
	};

	let profiles = findProfiles(targetDir).map((path) => ({ path, activity: lastActivity(path) }));

	// Regola 2 prima della 1: un profilo fermo sparisce tutto insieme.
	profiles = profiles.filter((profile) => {
		if (now - profile.activity <= staleProfileDays * DAY_MS) return true;
		return !remove(profile.path, `profilo fermo da piu' di ${staleProfileDays} giorni`);
	});

	for (const profile of profiles) {
		/** @type {Map<string, { path: string, mtime: number }[]>} */
		const byCrate = new Map();
		for (const path of listDirs(join(profile.path, 'incremental'))) {
			// Le cartelle sono `<crate>-<hash>`: una per variante dello stesso crate.
			const crate = basename(path).replace(/-[^-]+$/, '');
			const variants = byCrate.get(crate) || [];
			variants.push({ path, mtime: mtimeMs(path) });
			byCrate.set(crate, variants);
		}
		for (const variants of byCrate.values()) {
			variants.sort((a, b) => b.mtime - a.mtime);
			for (const variant of variants.slice(1)) {
				if (now - variant.mtime > staleIncrementalDays * DAY_MS) {
					remove(variant.path, `variante incrementale ferma da piu' di ${staleIncrementalDays} giorni`);
				}
			}
		}
	}

	// Misurare decine di GB costa minuti su Windows con l'antivirus: la soglia
	// si controlla al massimo una volta al giorno.
	const stampPath = join(targetDir, '.prune-size-check');
	if (profiles.length > 1 && now - mtimeMs(stampPath) > DAY_MS) {
		if (!dryRun) writeFileSync(stampPath, '');
		const sized = profiles.map((profile) => ({ ...profile, bytes: dirSize(profile.path) }));
		let total = sized.reduce((sum, profile) => sum + profile.bytes, 0);
		sized.sort((a, b) => a.activity - b.activity);
		while (total > maxTargetBytes && sized.length > 1) {
			const oldest = sized.shift();
			const limitGb = Math.round(maxTargetBytes / 1024 ** 3);
			if (remove(oldest.path, `target oltre ${limitGb} GB: profilo usato meno di recente`, oldest.bytes)) {
				total -= oldest.bytes;
			}
		}
	}

	return { removed, failed };
}

const formatGb = (bytes) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

export function printPruneSummary(result, { dryRun = false } = {}) {
	if (result.removed.length === 0 && result.failed.length === 0) {
		console.log('Pulizia target: niente da togliere.');
		return;
	}
	const freed = result.removed.reduce((sum, item) => sum + item.bytes, 0);
	console.log(`Pulizia target: ${dryRun ? 'da liberare' : 'liberati'} ${formatGb(freed)}`);
	for (const item of result.removed) console.log(`  - ${item.path} (${formatGb(item.bytes)}): ${item.reason}`);
	for (const item of result.failed) console.log(`  ! ${item.path}: ${item.error}`);
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	const dryRun = process.argv.includes('--dry-run');
	const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
	printPruneSummary(pruneTarget({ targetDir: getTargetDir(root), dryRun }), { dryRun });
}
