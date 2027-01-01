// Cache locale dei controlli gia' verdi per `npm run check` e `npm test`
// (PERF-024). Un esito si riusa solo se TUTTI gli input hanno contenuto
// identico a quelli dell'ultima esecuzione verde; qualunque dubbio (Git
// assente, file non classificato, import non risolvibile, cache corrotta,
// esito incerto) obbliga a rieseguire. Un fallimento non viene mai salvato.

import { randomUUID } from 'node:crypto';
import {
	existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { collectDependencies, createImportCache } from './import-graph.mjs';
import { contentDigest, listRepoFiles, sha256 } from './source-files.mjs';

export const VERIFY_CACHE_SCHEMA_VERSION = 1;
export const getVerifyCachePath = (root) => join(root, '.omp', 'cache', 'verify-cache.json');

const emptyCache = () => ({ version: VERIFY_CACHE_SCHEMA_VERSION, runs: {} });
const validHash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Configurazioni, manifest e lockfile entrano sempre: cambiano il risultato
// anche senza toccare un sorgente.
const CONFIG_FILES = [
	'tsconfig.json',
	'svelte.config.js',
	'svelte.config.ts',
	'vite.config.ts',
	'vite.config.js',
	'package.json',
	'bun.lock',
	'bun.lockb'
];

const CHECK_SCRIPTS = [
	'scripts/prepare-frontend.mjs',
	'scripts/paraglide-declarations.mjs',
	'scripts/run-cached-check.mjs',
	'scripts/verify-cache.mjs',
	'scripts/import-graph.mjs',
	'scripts/source-files.mjs'
];

// Il runner e lo shim sono caricati per ogni test: cambiarli riguarda tutti.
const TEST_RUNNER_FILES = [
	'test/register-alias.mjs',
	'test/alias-hooks.mjs',
	'test/runes-shim.mjs',
	'test/exit-timers.mjs',
	'test/transpile-ts.mjs',
	'scripts/run-smoke-tests.mjs',
	'scripts/run-cached-tests.mjs',
	'scripts/prepare-frontend.mjs',
	'scripts/paraglide-declarations.mjs',
	'scripts/verify-cache.mjs',
	'scripts/import-graph.mjs',
	'scripts/source-files.mjs'
];

function isCheckSource(rel) {
	return rel.startsWith('src/') || rel.startsWith('messages/') || rel.startsWith('project.inlang/') ||
		rel.startsWith('extensions/') || CHECK_SCRIPTS.includes(rel);
}

function nodeModuleVersion(root, name) {
	try {
		return JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version ?? null;
	} catch {
		return null;
	}
}

/** Vero se la preparazione frontend precedente ha lasciato i file generati attesi. */
export function hasGeneratedFrontend(root) {
	if (!existsSync(join(root, '.svelte-kit', 'types'))) return false;
	try {
		return readdirSync(join(root, 'src', 'lib', 'paraglide')).length > 0;
	} catch {
		return false;
	}
}

/**
 * Solo i runner di GitHub. `CI` non basta: omp la imposta a `true` nella shell
 * degli agenti, cioe' proprio chi ripete piu' spesso gli stessi controlli.
 */
export function isCiEnvironment(env = process.env) {
	return /^(1|true)$/i.test(String(env.GITHUB_ACTIONS ?? ''));
}

export function readVerifyCache(root) {
	try {
		const data = JSON.parse(readFileSync(getVerifyCachePath(root), 'utf8'));
		if (data?.version !== VERIFY_CACHE_SCHEMA_VERSION || !data.runs || Array.isArray(data.runs) || typeof data.runs !== 'object') {
			return emptyCache();
		}
		for (const entry of Object.values(data.runs)) {
			if (!entry || !validHash(entry.fingerprint) || !Number.isFinite(Date.parse(entry.passedAt))) return emptyCache();
		}
		return data;
	} catch {
		return emptyCache();
	}
}

function writeVerifyCache(root, data) {
	const path = getVerifyCachePath(root);
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
		renameSync(temp, path);
		return true;
	} catch {
		return false;
	} finally {
		try { unlinkSync(temp); } catch {}
	}
}

function versionsForCheck(root) {
	const svelteCheck = nodeModuleVersion(root, 'svelte-check');
	if (!svelteCheck) return null;
	return {
		svelteCheck,
		binary: existsSync(join(root, 'node_modules', 'svelte-check', 'bin', 'svelte-check')),
		typescript: nodeModuleVersion(root, 'typescript') ?? '<absent>',
		svelte: nodeModuleVersion(root, 'svelte') ?? '<absent>'
	};
}

function hashEntries(root, files) {
	return [...new Set(files)].sort().map((rel) => [rel, contentDigest(root, rel)]);
}

function receipt(payload) {
	return sha256(JSON.stringify(payload));
}

/** Impronta di `npm run check`; `null` se un input non e' certificabile. */
export function computeCheckFingerprint(root, { args = [] } = {}) {
	const resolvedRoot = resolve(root);
	try {
		const inventory = listRepoFiles(resolvedRoot);
		const versions = versionsForCheck(resolvedRoot);
		if (!versions) return null;
		const files = new Set(CONFIG_FILES);
		for (const rel of inventory) {
			if (isCheckSource(rel)) files.add(rel);
		}
		return receipt([
			'verify-cache-check', VERIFY_CACHE_SCHEMA_VERSION, resolvedRoot, process.platform, process.arch,
			process.version, versions, [...args].map(String), hashEntries(resolvedRoot, files)
		]);
	} catch {
		return null;
	}
}

/** Impronta di `npm test` (intera o `--file`); `null` se un input non e' certificabile. */
export function computeTestFingerprint(root, { args = [], targets = [] } = {}) {
	const resolvedRoot = resolve(root);
	try {
		const inventory = listRepoFiles(resolvedRoot);
		const normalizedTargets = [...new Set(targets.map((name) => {
			const clean = String(name).replace(/\\/g, '/');
			return clean.startsWith('test/') ? clean : `test/${clean}`;
		}))].sort();
		let files = new Set(CONFIG_FILES);
		let exact = normalizedTargets.length > 0;
		if (exact) {
			const inventorySet = new Set(inventory);
			const cache = createImportCache();
			for (const target of normalizedTargets) {
				const deps = collectDependencies(resolvedRoot, [target], { inventory: inventorySet, cache });
				if (!deps.exact) {
					exact = false;
					break;
				}
				for (const file of deps.files) files.add(file);
			}
		}
		if (!exact) {
			// Import non esatti o suite completa: l'intero inventario Git, perche'
			// un test puo' leggere per percorso qualsiasi file tracciato.
			files = new Set(inventory);
		} else {
			for (const rel of TEST_RUNNER_FILES) files.add(rel);
		}
		return receipt([
			'verify-cache-test', VERIFY_CACHE_SCHEMA_VERSION, resolvedRoot, process.platform, process.arch,
			process.version, normalizedTargets, [...args].map(String), hashEntries(resolvedRoot, files)
		]);
	} catch {
		return null;
	}
}

/** Decide se saltare un'esecuzione; ogni dubbio restituisce `hit: false`. */
export function decideCachedRun({
	root, key, fingerprint, env = process.env, force = false, requireGenerated = false
}) {
	if (isCiEnvironment(env)) return { hit: false, reason: 'ci' };
	if (force) return { hit: false, reason: 'force' };
	if (!validHash(fingerprint)) return { hit: false, reason: 'unknown' };
	if (requireGenerated && !hasGeneratedFrontend(root)) return { hit: false, reason: 'generated-missing' };
	const cache = readVerifyCache(root);
	const entry = cache.runs[key];
	if (entry?.fingerprint === fingerprint && Number.isFinite(Date.parse(entry.passedAt))) {
		return { hit: true, reason: 'match', passedAt: entry.passedAt };
	}
	return { hit: false, reason: entry ? 'changed' : 'missing' };
}

export function recordGreenRun({ root, key, fingerprint, durationMs = 0, env = process.env }) {
	if (isCiEnvironment(env) || !key || !validHash(fingerprint)) return false;
	const cache = readVerifyCache(root);
	cache.runs[key] = {
		fingerprint,
		passedAt: new Date().toISOString(),
		durationMs: Math.max(0, Math.round(Number(durationMs) || 0))
	};
	return writeVerifyCache(root, cache);
}

/** Toglie la prova verde della chiave: dopo un fallimento non si riusa nulla. */
export function invalidateRunEntry({ root, key, env = process.env }) {
	if (isCiEnvironment(env) || !key) return false;
	const cache = readVerifyCache(root);
	if (!cache.runs[key]) return false;
	delete cache.runs[key];
	if (writeVerifyCache(root, cache)) return true;
	try { unlinkSync(getVerifyCachePath(root)); } catch {}
	return false;
}

/**
 * Esegue `run` solo se il contenuto e' cambiato rispetto all'ultimo esito
 * verde. `run` lancia su fallimento; in quel caso la prova viene rimossa e
 * l'errore propagato. Se gli input cambiano durante l'esecuzione non si salva.
 */
export async function executeCached({
	root, key, kind, args = [], targets = [], force = false, env = process.env,
	requireGenerated = false, run
}) {
	const fingerprint = kind === 'check'
		? computeCheckFingerprint(root, { args })
		: kind === 'test'
			? computeTestFingerprint(root, { args, targets })
			: null;
	const decision = decideCachedRun({ root, key, fingerprint, env, force, requireGenerated });
	if (decision.hit) return { skipped: true, fingerprint, decision };
	const startedAt = Date.now();
	// Si esegue davvero: la prova precedente non vale piu' e un'interruzione o
	// un fallimento non devono lasciare in piedi un verde ormai incerto.
	invalidateRunEntry({ root, key, env });
	await run();
	const durationMs = Date.now() - startedAt;
	const after = kind === 'check'
		? computeCheckFingerprint(root, { args })
		: kind === 'test'
			? computeTestFingerprint(root, { args, targets })
			: null;
	if (fingerprint !== null && after === fingerprint) {
		recordGreenRun({ root, key, fingerprint, durationMs, env });
	} else if (fingerprint !== null) {
		// Gli input sono cambiati durante il controllo: il verde non li copre.
		invalidateRunEntry({ root, key, env });
	}
	return { skipped: false, fingerprint, durationMs, decision };
}
