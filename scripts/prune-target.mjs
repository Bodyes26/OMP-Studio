/**
 * Pota la cartella `target` di Cargo prima delle build della Nightly.
 *
 * Cargo non cancella mai nulla: ogni variante del crate (lib, test, bin,
 * check/build, flag diversi) tiene la sua cartella incrementale da 1-2 GB e
 * ogni profilo la sua copia completa delle dipendenze. Le varianti e i profili
 * che nessuno usa piu' restano per sempre e portano `target` a decine di GB.
 *
 * Cargo ha due formati: fino all'autunno 2026 `.fingerprint/`, `deps/` e
 * `build/<pacchetto>-<hash>/`; oggi una cartella per unita' compilata,
 * `build/<pacchetto>/<hash>/{fingerprint,out}`.
 *
 * Regole, applicate solo dentro `target` della copia corrente:
 * 1. incremental: per ogni crate resta la variante usata piu' di recente; le
 *    altre ferme da piu' di 7 giorni vengono tolte;
 * 2. profili (debug, nightly, release, <triple>/release) fermi da 30 giorni;
 * 3. unita' dei nostri crate: restano quelle degli ultimi 3 giorni e, per ogni
 *    tipo, la piu' recente (la Nightly cambia versione, quindi hash, ogni volta);
 * 4. dipendenze che nessuna unita' rimasta usa piu', seguendo le impronte di
 *    Cargo (aggiornamenti di Rust, di `Cargo.lock` o dei profili);
 * 5. resti del formato vecchio, dove il profilo usa gia' quello nuovo;
 * 6. se `target` supera 30 GB si toglie il profilo usato meno di recente,
 *    mai l'ultimo rimasto (controllo al massimo una volta al giorno).
 *
 * Tutto cio' che si toglie Cargo lo ricostruisce alla build successiva.
 *
 * Uso: node scripts/prune-target.mjs [--dry-run]
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withNightlyLock } from './nightly-lock.mjs';

const DAY_MS = 86_400_000;
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export const DEFAULT_PRUNE_LIMITS = Object.freeze({
	staleIncrementalDays: 7,
	staleUnitDays: 3,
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

// Un profilo e' la cartella in cui Cargo tiene il suo lock: `target/debug` oppure,
// con un target esplicito, `target/<triple>/release`.
function isProfile(dir) {
	return existsSync(join(dir, '.cargo-lock')) || existsSync(join(dir, '.fingerprint'));
}

export function findProfiles(targetDir) {
	const profiles = [];
	for (const dir of listDirs(targetDir)) {
		if (isProfile(dir)) profiles.push(dir);
		else for (const inner of listDirs(dir)) if (isProfile(inner)) profiles.push(inner);
	}
	return profiles;
}

/** Nomi dei crate del workspace: solo le loro unita' si ricompilano a ogni modifica. */
export function getWorkspacePackages(root) {
	const manifestDir = join(root, 'src-tauri');
	const packageName = (dir) => /^\[package\]\s*^name\s*=\s*"([^"]+)"/m.exec(readFileSync(join(dir, 'Cargo.toml'), 'utf8'))?.[1];
	const members = /^members\s*=\s*\[([^\]]*)\]/m.exec(readFileSync(join(manifestDir, 'Cargo.toml'), 'utf8'))?.[1] ?? '';
	return [manifestDir, ...[...members.matchAll(/"([^"]+)"/g)].map((match) => join(manifestDir, match[1]))]
		.map(packageName)
		.filter(Boolean);
}

/**
 * Unita' compilate nel formato nuovo. In `<tipo>.json` Cargo elenca le dipendenze
 * con la loro impronta, un intero a 64 bit; il file `<tipo>` accanto contiene la
 * propria, gli stessi 8 byte in esadecimale little-endian.
 */
function readUnits(profile) {
	const units = [];
	for (const packageDir of listDirs(join(profile, 'build'))) {
		for (const path of listDirs(packageDir)) {
			const fingerprint = join(path, 'fingerprint');
			let names;
			try {
				names = readdirSync(fingerprint);
			} catch {
				continue;
			}
			const kind = names.find((name) => name.endsWith('.json'))?.slice(0, -'.json'.length);
			let hash = null;
			let deps = [];
			if (kind) {
				try {
					hash = readFileSync(join(fingerprint, kind), 'utf8').trim();
					// Niente JSON.parse: gli interi a 64 bit perderebbero le ultime cifre.
					const json = readFileSync(join(fingerprint, `${kind}.json`), 'utf8');
					deps = [...json.matchAll(/\[\d+,"[^"]*",(?:true|false),(\d+)\]/g)].map((match) => {
						const bytes = Buffer.alloc(8);
						bytes.writeBigUInt64LE(BigInt(match[1]));
						return bytes.toString('hex');
					});
				} catch {
					// Compilazione fallita o interrotta: resta senza impronta.
				}
			}
			units.push({
				path,
				package: basename(packageDir),
				kind: kind ?? '',
				hash,
				deps,
				activity: Math.max(mtimeMs(path), mtimeMs(fingerprint), mtimeMs(join(fingerprint, 'invoked.timestamp')))
			});
		}
	}
	return units;
}

/**
 * Unita' da togliere (regole 3 e 4). Le dipendenze si seguono su tutti i profili
 * insieme: con `--target` le macro e gli script di build stanno in `target/release`
 * e chi li usa in `target/<triple>/release`.
 */
function findStaleUnits(profiles, packages, isRecent) {
	const kept = [];
	const stale = [];
	for (const { units } of profiles) {
		const kinds = new Set();
		const own = units.filter((unit) => packages.includes(unit.package)).sort((a, b) => b.activity - a.activity);
		for (const unit of own) {
			const key = `${unit.package}/${unit.kind}`;
			if (!kinds.has(key) || isRecent(unit.activity)) kept.push(unit);
			else stale.push({ path: unit.path, reason: 'versione superata del nostro codice' });
			kinds.add(key);
		}
	}

	const all = profiles.flatMap(({ units }) => units);
	/** @type {Map<string, typeof all>} */
	const byHash = new Map();
	for (const unit of all) {
		if (unit.hash) byHash.set(unit.hash, [...(byHash.get(unit.hash) ?? []), unit]);
	}
	// Se Cargo cambia formato i collegamenti non tornano: meglio tenere tutte le dipendenze.
	const newest = kept.filter((unit) => unit.deps.length > 0).sort((a, b) => b.activity - a.activity)[0];
	if (!newest || newest.deps.some((hash) => !byHash.has(hash))) return stale;

	const used = new Set(kept);
	// Un Set visita anche gli elementi aggiunti durante il ciclo.
	for (const unit of used) {
		for (const hash of unit.deps) for (const dependency of byHash.get(hash) ?? []) used.add(dependency);
	}
	for (const unit of all) {
		if (packages.includes(unit.package) || used.has(unit) || isRecent(unit.activity)) continue;
		stale.push({ path: unit.path, reason: "dipendenza che nessuna compilazione recente usa piu'" });
	}
	return stale;
}

// Cargo riscrive l'impronta di ogni unita' che ricompila e rustc apre una
// sessione nuova nell'incrementale: la piu' recente delle due e' l'ultimo uso.
function lastActivity(profile, units) {
	let latest = mtimeMs(profile);
	for (const dir of [...listDirs(join(profile, '.fingerprint')), ...listDirs(join(profile, 'incremental'))]) {
		latest = Math.max(latest, mtimeMs(dir));
	}
	for (const unit of units) latest = Math.max(latest, unit.activity);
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
 * @param {{ targetDir: string, packages?: string[], now?: number, limits?: Partial<typeof DEFAULT_PRUNE_LIMITS>, dryRun?: boolean }} options
 * @returns {{ removed: { path: string, reason: string, bytes: number }[], failed: { path: string, error: string }[] }}
 */
export function pruneTarget({ targetDir, packages = getWorkspacePackages(ROOT), now = Date.now(), limits = {}, dryRun = false }) {
	const { staleIncrementalDays, staleUnitDays, staleProfileDays, maxTargetBytes } = { ...DEFAULT_PRUNE_LIMITS, ...limits };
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

	let profiles = findProfiles(targetDir).map((path) => {
		const units = readUnits(path);
		return { path, units, activity: lastActivity(path, units) };
	});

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

	const isRecentUnit = (activity) => now - activity <= staleUnitDays * DAY_MS;
	for (const { path, reason } of findStaleUnits(profiles, packages, isRecentUnit)) remove(path, reason);
	for (const profile of profiles) {
		if (profile.units.length === 0) continue;
		const legacy = join(profile.path, '.fingerprint');
		if (!existsSync(legacy) || isRecentUnit(mtimeMs(legacy))) continue;
		const legacyBuilds = listDirs(join(profile.path, 'build')).filter((path) => /-[0-9a-f]{16}$/.test(path));
		// `.fingerprint` per ultima: se la rimozione si interrompe, la prossima riprende da qui.
		for (const path of [join(profile.path, 'deps'), ...legacyBuilds, legacy]) {
			if (existsSync(path)) remove(path, 'formato precedente di Cargo');
		}
	}

	// Misurare decine di GB costa minuti su Windows con l'antivirus: la soglia
	// si controlla al massimo una volta al giorno.
	const stampPath = join(targetDir, '.prune-size-check');
	if (profiles.length > 1 && now - mtimeMs(stampPath) > DAY_MS) {
		if (!dryRun) writeFileSync(stampPath, '');
		// In prova i file ci sono ancora: si sottrae cio' che le regole sopra avrebbero tolto.
		const pending = (profile) => dryRun
			? removed.filter((item) => item.path.startsWith(join(profile, sep))).reduce((sum, item) => sum + item.bytes, 0)
			: 0;
		const sized = profiles.map(({ path, activity }) => ({ path, activity, bytes: dirSize(path) - pending(path) }));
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
	// Una riga per motivo e profilo: le unita' possono essere centinaia.
	const groups = new Map();
	for (const item of result.removed) {
		const place = item.path.split(/[\\/](?:build|deps|incremental|\.fingerprint)(?:[\\/]|$)/)[0];
		const key = `${place}: ${item.reason}`;
		const group = groups.get(key) ?? { count: 0, bytes: 0 };
		groups.set(key, { count: group.count + 1, bytes: group.bytes + item.bytes });
	}
	for (const [key, { count, bytes }] of groups) console.log(`  - ${key} (${count}, ${formatGb(bytes)})`);
	for (const item of result.failed) console.log(`  ! ${item.path}: ${item.error}`);
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	const dryRun = process.argv.includes('--dry-run');
	// Mai mentre una verifica o una Nightly compila nella stessa cartella.
	await withNightlyLock(ROOT, async () => {
		printPruneSummary(pruneTarget({ targetDir: getTargetDir(ROOT), dryRun }), { dryRun });
	});
}
