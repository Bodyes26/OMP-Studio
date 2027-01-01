#!/usr/bin/env node
// Genera una versione prerelease per la build nightly.
// Il repository resta sulla versione stabile finche' non viene eseguito release.mjs.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
export const write = (rel, text) => writeFileSync(join(ROOT, rel), text);

export const VERSION_FILES = [
	'package.json',
	'src-tauri/tauri.conf.json',
	'src-tauri/Cargo.toml',
	'src-tauri/Cargo.lock'
];

/**
 * Normalizza qualsiasi input di build-id (stringa data ISO, timestamp secondi o ms, numero build).
 * Garantisce la monotonicita' rispetto a vecchi ID in millisecondi (~13 cifre)
 * convertendo i timestamp in secondi (10 cifre) in millisecondi.
 */
export function normalizeBuildId(buildId) {
	if (buildId === undefined || buildId === null || buildId === '') {
		return Date.now();
	}

	const str = String(buildId).trim();

	// Se e' una stringa data ISO (es. "2026-09-01T12:00:00Z" o github.run_started_at)
	if (isNaN(Number(str))) {
		const parsed = Date.parse(str);
		if (!isNaN(parsed) && parsed > 0) {
			return parsed;
		}
		throw new Error(`build-id data non valido: ${buildId}`);
	}

	const num = Number(str);
	if (!Number.isInteger(num) || num <= 0) {
		throw new Error(`build-id numerico non valido: ${buildId}`);
	}

	// Se il timestamp e' espresso in secondi (10 cifre, es. 1740838123),
	// lo convertiamo in millisecondi per preservare l'ordinamento monotono SemVer
	// rispetto a ID precedenti generati in millisecondi (13 cifre).
	if (num >= 1_000_000_000 && num < 100_000_000_000) {
		return num * 1000;
	}

	return num;
}

/**
 * Passaggio al nuovo schema (AGG-011). Chi ha una 2.1.0-nightly.N installa solo
 * cio' che semver dice piu' nuovo: la terza resta sulla vecchia base e porta
 * l'ordine nuovo, dalla quarta vale la regola generale. Con la prossima stabile
 * questa eccezione non scatta piu' e si puo' togliere.
 */
const TRANSITION = { stable: '2.0.0', base: '2.1.0', last: 3 };

const stableSourceVersion = () => JSON.parse(read('package.json')).version;

/**
 * Le Nightly contano da 1 sopra l'ultima stabile: con la 2.0.1 pubblicata la
 * quinta si legge 2.0.1.5 (AGG-011). Nei file e' `2.0.2-nightly.5`: per semver
 * una prerelease precede la sua base, quindi `2.0.1-nightly.5` risulterebbe
 * piu' vecchia della 2.0.1. Cosi' resta sotto sia la patch sia la minor dopo.
 */
export function getNightlyVersion(buildId, stableVersion = stableSourceVersion()) {
	const normalizedId = normalizeBuildId(buildId);
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(stableVersion);
	if (!match) {
		throw new Error(`La versione sorgente deve essere stabile, ricevuta: ${stableVersion}`);
	}
	if (stableVersion === TRANSITION.stable && normalizedId <= TRANSITION.last) {
		return `${TRANSITION.base}-nightly.${normalizedId}`;
	}
	const [, major, minor, patch] = match;
	return `${major}.${minor}.${Number(patch) + 1}-nightly.${normalizedId}`;
}

/** Numero della prossima Nightly dopo quella pubblicata; riparte da 1 a ogni nuova base. */
export function nextNightlyNumber(publishedVersion, stableVersion = stableSourceVersion()) {
	const number = /-nightly\.(\d+)$/.exec(publishedVersion ?? '')?.[1];
	return number && getNightlyVersion(number, stableVersion) === publishedVersion ? Number(number) + 1 : 1;
}

function readNightlyManifest(gh) {
	let releaseId;
	try {
		releaseId = gh(['api', 'repos/{owner}/{repo}/releases/tags/nightly', '--jq', '.id']).trim();
	} catch (error) {
		if (/HTTP 404/.test(String(error?.stderr ?? error))) return null;
		throw error;
	}
	const assetId = gh([
		'api', `repos/{owner}/{repo}/releases/${releaseId}/assets?per_page=100`,
		'--jq', '.[] | select(.name == "nightly.json") | .id'
	]).trim();
	if (!assetId) throw new Error('La release nightly non contiene nightly.json: numero della prossima Nightly sconosciuto');
	return JSON.parse(
		gh(['api', '-H', 'Accept: application/octet-stream', `repos/{owner}/{repo}/releases/assets/${assetId}`])
	);
}

/**
 * Manifest dell'ultima Nightly pubblicata (`version` e `commit`), `null` se la
 * release non c'e'. Ogni altro errore si propaga: indovinare lo stato ne
 * pubblicherebbe due uguali o una versione su un commit sbagliato.
 */
export function publishedNightlyManifest(gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) {
	const manifest = readNightlyManifest(gh);
	if (!manifest) return null;
	return { version: manifest.version ?? null, commit: manifest.commit ?? null };
}

/** Manifest pubblicato con i checksum degli asset, per sapere quali installer ci sono. */
export function publishedNightlyDetails(gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) {
	const manifest = readNightlyManifest(gh);
	if (!manifest) return null;
	const checksums = manifest.checksums && typeof manifest.checksums === 'object' && !Array.isArray(manifest.checksums)
		? manifest.checksums
		: {};
	return { version: manifest.version ?? null, commit: manifest.commit ?? null, checksums };
}

/** Versione dell'ultima Nightly pubblicata, `null` se la release non c'e'. */
export function publishedNightlyVersion(gh) {
	return publishedNightlyManifest(gh)?.version ?? null;
}

/**
 * Ordine fra due Nightly: base semver, poi numero. Le `X.Y.0-nightly.N` dello
 * schema precedente vengono prima delle `X.(Y-1).1-nightly.N` (AGG-011).
 * Stessa regola di `compareStudioVersions` e di `studio_updater.rs`.
 */
export function compareNightlyVersions(a, b) {
	const order = (value) => {
		const match = /^(\d+)\.(\d+)\.(\d+)-nightly\.(\d+)$/.exec(String(value ?? ''));
		if (!match) return null;
		const [major, minor, patch, number] = match.slice(1).map(Number);
		return patch === 0 && minor > 0 ? [major, minor - 1, 1, 0, number] : [major, minor, patch, 1, number];
	};
	const left = order(a);
	const right = order(b);
	if (!left || !right) {
		const sa = String(a ?? '');
		const sb = String(b ?? '');
		return sa === sb ? 0 : sa < sb ? -1 : 1;
	}
	for (let index = 0; index < left.length; index++) {
		if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
	}
	return 0;
}

/**
 * Controlla subito prima della pubblicazione che nessuno abbia pubblicato
 * durante la build e che il tag nightly non torni indietro. Restituisce il
 * motivo per fermarsi, o `null` se si puo' pubblicare.
 */
export function nightlyPublishConflict({
	expectedVersion,
	expectedCommit,
	initialPublished = null,
	published = null,
	tagCommit = null,
	tagIsAncestor = true
}) {
	if (!expectedVersion || !expectedCommit) return 'Versione o commit da pubblicare mancanti: pubblicazione interrotta.';
	const initialVersion = initialPublished?.version ?? null;
	const initialCommit = initialPublished?.commit ?? null;
	const currentVersion = published?.version ?? null;
	const currentCommit = published?.commit ?? null;
	if (initialVersion !== currentVersion || initialCommit !== currentCommit) {
		return `La Nightly pubblicata e' cambiata durante la build (${initialVersion ?? 'nessuna'} -> ${currentVersion ?? 'nessuna'}): pubblicazione interrotta.`;
	}
	if (published) {
		if (!published.version) return 'Il manifest nightly pubblicato non dichiara la versione: pubblicazione interrotta.';
		if (published.version === expectedVersion) {
			if (published.commit !== expectedCommit) {
				return `La versione ${expectedVersion} e' gia' pubblicata sul commit ${published.commit ?? 'sconosciuto'}: pubblicazione interrotta.`;
			}
		} else if (compareNightlyVersions(expectedVersion, published.version) < 0) {
			return `La Nightly pubblicata (${published.version}) e' piu' nuova di ${expectedVersion}: pubblicazione interrotta.`;
		}
	}
	if (tagCommit && tagCommit !== expectedCommit && !tagIsAncestor) {
		return `Il tag nightly (${tagCommit}) non e' un predecessore di ${expectedCommit}: non si sposta all'indietro.`;
	}
	return null;
}

/** Commit a cui punta il tag `nightly` remoto, o `null` se non esiste. */
export function remoteNightlyTagCommit() {
	const output = execFileSync('git', ['ls-remote', 'origin', 'refs/tags/nightly'], {
		cwd: ROOT,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	}).trim();
	return output ? output.split(/\s+/)[0] : null;
}

/** Vero se `ancestor` e' un predecessore (o uguale) di `descendant`. */
export function isGitAncestor(ancestor, descendant) {
	try {
		execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
			cwd: ROOT,
			stdio: 'ignore'
		});
		return true;
	} catch {
		return false;
	}
}

export function computeVersionBumps(version) {
	const bumps = [
		['package.json', /("version":\s*)"\d+\.\d+\.\d+"/, `$1"${version}"`],
		['src-tauri/tauri.conf.json', /("version":\s*)"\d+\.\d+\.\d+"/, `$1"${version}"`],
		['src-tauri/Cargo.toml', /^(version\s*=\s*)"\d+\.\d+\.\d+"/m, `$1"${version}"`],
		[
			'src-tauri/Cargo.lock',
			/(name = "omp-studio-app"\s*[\r\n]+version = )"\d+\.\d+\.\d+"/,
			`$1"${version}"`
		]
	];

	return bumps.map(([rel, pattern, replacement]) => {
		const before = read(rel);
		const after = before.replace(pattern, replacement);
		if (after === before) {
			throw new Error(`Sostituzione della versione nightly non applicabile in ${rel}`);
		}
		return [rel, after];
	});
}

export function applyNightlyVersion(buildId, checkOnly = false) {
	const version = getNightlyVersion(buildId);
	const edits = computeVersionBumps(version);
	if (!checkOnly) {
		for (const [rel, content] of edits) write(rel, content);
	}
	return version;
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectExecution) {
	const args = process.argv.slice(2);
	const checkOnly = args.includes('--check');
	const printIdOnly = args.includes('--print-id');
	const nextIdOnly = args.includes('--next-id');
	const publishedJsonOnly = args.includes('--published-json');
	const publishCheckOnly = args.includes('--publish-check');
	const printVersionOnly = args.includes('--print-version');
	const positional = args.filter(
		(a) => a !== '--check' && a !== '--print-id' && a !== '--print-version' && a !== '--next-id'
			&& a !== '--published-json' && a !== '--publish-check'
	);
	const rawInput = positional[0] || undefined;

	try {
		if (publishCheckOnly) {
			const expectedVersion = process.env.NIGHTLY_VERSION || '';
			const expectedCommit = process.env.COMMIT || '';
			const initialVersion = process.env.INITIAL_PUBLISHED_VERSION || null;
			const initialCommit = process.env.INITIAL_PUBLISHED_COMMIT || null;
			const initialPublished = initialVersion || initialCommit
				? { version: initialVersion, commit: initialCommit }
				: null;
			const published = publishedNightlyManifest();
			const tagCommit = remoteNightlyTagCommit();
			const conflict = nightlyPublishConflict({
				expectedVersion,
				expectedCommit,
				initialPublished,
				published,
				tagCommit,
				tagIsAncestor: !tagCommit || tagCommit === expectedCommit || isGitAncestor(tagCommit, expectedCommit)
			});
			if (conflict) {
				console.error(conflict);
				process.exit(1);
			}
			console.log(`Nightly ${expectedVersion} da ${expectedCommit}: pubblicazione ancora valida.`);
		} else if (nextIdOnly) {
			console.log(nextNightlyNumber(publishedNightlyVersion()));
		} else if (publishedJsonOnly) {
			console.log(JSON.stringify(publishedNightlyManifest()));
		} else if (printIdOnly) {
			console.log(normalizeBuildId(rawInput));
		} else if (printVersionOnly) {
			console.log(getNightlyVersion(rawInput));
		} else {
			const version = applyNightlyVersion(rawInput, checkOnly);
			console.log(version);
		}
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
