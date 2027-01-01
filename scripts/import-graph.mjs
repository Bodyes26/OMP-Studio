// Grafo degli import locali dei test e degli script: serve sia alla cache dei
// test (`--file`) sia a verify:changed. Qualunque import che non si riesce a
// risolvere con certezza obbliga al ripiego prudente (tutta la suite).

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { listRepoFiles } from './source-files.mjs';

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.svelte'];
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.svelte'];
const PARAGLIDE_DIR = 'src/lib/paraglide/';
const PARAGLIDE_SOURCES = ['scripts/prepare-frontend.mjs', 'scripts/paraglide-declarations.mjs'];
const FS_PROCESS_SPECIFIER = /^(?:node:)?(?:fs(?:\/promises)?|child_process)$/;
// Se il test o una dipendenza legge file o avvia processi, gli import statici
// non bastano a dire cosa influenza il risultato: la prova non e' esatta.
const EXTERNAL_ACCESS_PATTERNS = [
	/\b(?:readFile\w*|readdir\w*|existsSync|createReadStream)\s*\(/,
	/\b(?:stat|lstat|fstat)(?:Sync)?\s*\(/,
	/\bglob(?:Sync)?\s*\(/,
	/\b(?:spawn|exec|fork)\w*\s*\(/,
	/\bimport\.meta\.glob\b/,
	/\bnew\s+URL\s*\([^)]*import\.meta\.url\b/
];

const packageImportsCache = new Map();

export class UnresolvableImportError extends Error {}

/** Cache condivisa fra piu' test nella stessa esecuzione: evita riletture ripetute. */
export function createImportCache() {
	return { imports: new Map(), resolutions: new Map() };
}

const toPosix = (value) => value.split(sep).join('/');
const isCodeFile = (rel) => CODE_EXTENSIONS.some((ext) => rel.endsWith(ext));

function stripComments(source) {
	let out = '';
	let index = 0;
	while (index < source.length) {
		const char = source[index];
		const next = source[index + 1];
		if (char === '/' && next === '/') {
			index += 2;
			while (index < source.length && source[index] !== '\n') index++;
			continue;
		}
		if (char === '/' && next === '*') {
			index += 2;
			while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
				if (source[index] === '\n') out += '\n';
				index++;
			}
			index += 2;
			continue;
		}
		if (char === "'" || char === '"' || char === '`') {
			const quote = char;
			out += char;
			index++;
			while (index < source.length) {
				const current = source[index];
				out += current;
				index++;
				if (current === '\\' && index < source.length) {
					out += source[index];
					index++;
					continue;
				}
				if (current === quote) break;
			}
			continue;
		}
		out += char;
		index++;
	}
	return out;
}

function scriptOnly(file, source) {
	if (!file.endsWith('.svelte')) return source;
	const blocks = [];
	for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) blocks.push(match[1]);
	return blocks.join('\n');
}

/** Import statici e dinamici letterali di un sorgente, e se ne esistono di non risolvibili. */
export function parseImports(source, file = 'file.ts') {
	const code = stripComments(scriptOnly(file, source));
	const specifiers = new Set();
	for (const pattern of [
		/\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
		/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
		/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g
	]) {
		for (const match of code.matchAll(pattern)) specifiers.add(match[1]);
	}
	const dynamic = /\bimport\s*\(\s*(?!['"])/.test(code) || /\brequire\s*\(\s*(?!['"])/.test(code);
	const externalAccess = [...specifiers].some((specifier) => FS_PROCESS_SPECIFIER.test(specifier.split('?')[0])) ||
		EXTERNAL_ACCESS_PATTERNS.some((pattern) => pattern.test(code));
	return { specifiers: [...specifiers], dynamic, externalAccess };
}

function readPackageImports(root) {
	if (!packageImportsCache.has(root)) {
		let imports = {};
		try {
			imports = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).imports ?? {};
		} catch {
			imports = {};
		}
		packageImportsCache.set(root, imports);
	}
	return packageImportsCache.get(root);
}

function mappingTarget(value) {
	if (typeof value === 'string') return value;
	if (value && typeof value === 'object') {
		for (const key of ['import', 'default', 'node', 'browser']) {
			if (typeof value[key] === 'string') return value[key];
		}
	}
	return null;
}

function resolvePackageImport(root, specifier) {
	const map = readPackageImports(root);
	if (Object.hasOwn(map, specifier)) {
		const target = mappingTarget(map[specifier]);
		if (!target) throw new UnresolvableImportError(`Mapping non risolvibile per ${specifier}`);
		return resolve(root, target);
	}
	for (const [key, value] of Object.entries(map)) {
		if (!key.endsWith('/*')) continue;
		const prefix = key.slice(0, -1);
		if (!specifier.startsWith(prefix)) continue;
		const target = mappingTarget(value);
		if (!target || !target.includes('*')) throw new UnresolvableImportError(`Mapping non risolvibile per ${specifier}`);
		return resolve(root, target.replace('*', specifier.slice(prefix.length)));
	}
	throw new UnresolvableImportError(`Alias non mappato: ${specifier}`);
}

function existingFile(base) {
	const candidates = [base];
	const extension = RESOLVE_EXTENSIONS.find((ext) => base.endsWith(ext));
	if (extension) {
		const bare = base.slice(0, -extension.length);
		for (const ext of ['.ts', '.tsx', '.mts', '.cts']) {
			if (ext !== extension) candidates.push(`${bare}${ext}`);
		}
	}
	for (const ext of RESOLVE_EXTENSIONS) candidates.push(`${base}${ext}`);
	for (const ext of RESOLVE_EXTENSIONS) candidates.push(join(base, `index${ext}`));
	for (const candidate of candidates) {
		try {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
		} catch {
			// Un candidato illeggibile non ferma la ricerca degli altri.
		}
	}
	return null;
}

function resolveLocal(root, base) {
	const rel = toPosix(relative(root, base));
	if (rel.startsWith('..') || isAbsolute(rel)) {
		throw new UnresolvableImportError(`Percorso fuori dal progetto: ${base}`);
	}
	if (`${rel}/`.startsWith(PARAGLIDE_DIR)) return { type: 'generated', name: 'paraglide' };
	const file = existingFile(base);
	if (!file) throw new UnresolvableImportError(`Import non trovato: ${rel}`);
	const resolvedRel = toPosix(relative(root, file));
	if (resolvedRel.startsWith('..') || isAbsolute(resolvedRel)) {
		throw new UnresolvableImportError(`Percorso fuori dal progetto: ${file}`);
	}
	return { type: 'file', rel: resolvedRel };
}

/**
 * Risolve un import: `{ type:'file', rel }`, `{ type:'external' }` o
 * `{ type:'generated', name:'paraglide' }`; `throw` se e' locale ma incerto.
 */
export function resolveImport(root, fromAbs, rawSpecifier) {
	// `#lib/...` e' un alias del progetto: il cancelletto iniziale non e' un frammento.
	const withoutQuery = rawSpecifier.split('?')[0];
	const specifier = withoutQuery.startsWith('#') ? withoutQuery : withoutQuery.split('#')[0];
	if (!specifier) throw new UnresolvableImportError('Import vuoto');
	if (specifier === '$remote-protocol') return resolveLocal(root, join(root, 'relay', 'src', 'protocol.ts'));
	if (specifier.startsWith('$app/') || specifier.startsWith('$env/') || specifier === '$service-worker') {
		return { type: 'external' };
	}
	if (specifier.startsWith('$lib/')) return resolveLocal(root, join(root, 'src', 'lib', specifier.slice('$lib/'.length)));
	if (specifier.startsWith('#')) return resolveLocal(root, resolvePackageImport(root, specifier));
	if (specifier.startsWith('.')) return resolveLocal(root, resolve(dirname(fromAbs), specifier));
	if (specifier.startsWith('/')) throw new UnresolvableImportError(`Percorso assoluto non classificato: ${specifier}`);
	// Specificatore nudo: pacchetto in node_modules o modulo integrato di Node.
	return { type: 'external' };
}

/**
 * Dipendenze locali transitive dei file indicati (percorsi relativi POSIX).
 * Restituisce `{ exact:false, reason }` al primo dubbio: chi chiama ripiega.
 */
export function collectDependencies(root, entryRels, { inventory, cache } = {}) {
	let filesInRepo;
	try {
		filesInRepo = inventory ? new Set(inventory) : new Set(listRepoFiles(root));
	} catch (error) {
		return { exact: false, files: [], reason: error.message };
	}
	const deps = new Set();
	const visited = new Set();
	const stack = [];
	let usesParaglide = false;
	let exact = true;
	let reason = null;
	const inexact = (why) => {
		if (exact) {
			exact = false;
			reason = why;
		}
	};

	for (const entry of entryRels) {
		const rel = toPosix(entry);
		if (!filesInRepo.has(rel)) {
			inexact(`File non classificato: ${rel}`);
			continue;
		}
		deps.add(rel);
		stack.push(rel);
	}

	while (stack.length > 0) {
		const rel = stack.pop();
		const abs = resolve(root, rel);
		if (visited.has(abs)) continue;
		visited.add(abs);
		if (!isCodeFile(rel)) continue;
		let parsed = cache?.imports.get(abs);
		if (!parsed) {
			let source;
			try {
				source = readFileSync(abs, 'utf8');
			} catch (error) {
				parsed = {
					error: `Lettura fallita per ${rel}: ${error.message}`,
					specifiers: [],
					dynamic: false,
					externalAccess: false
				};
			}
			if (!parsed) parsed = parseImports(source, rel);
			cache?.imports.set(abs, parsed);
		}
		if (parsed.error) {
			inexact(parsed.error);
			continue;
		}
		if (parsed.dynamic) inexact(`Import dinamico in ${rel}`);
		if (parsed.externalAccess) inexact(`Accesso a file o processi in ${rel}`);
		for (const specifier of parsed.specifiers) {
			const cacheKey = `${abs}\0${specifier}`;
			let resolved;
			const cachedResolution = cache?.resolutions.get(cacheKey);
			if (cachedResolution) {
				if (cachedResolution.error) {
					inexact(cachedResolution.error);
					continue;
				}
				resolved = cachedResolution.value;
			} else {
				try {
					resolved = resolveImport(root, abs, specifier);
					cache?.resolutions.set(cacheKey, { value: resolved });
				} catch (error) {
					cache?.resolutions.set(cacheKey, { error: error.message });
					inexact(error.message);
					continue;
				}
			}
			if (resolved.type === 'external') continue;
			if (resolved.type === 'generated') {
				if (resolved.name === 'paraglide') usesParaglide = true;
				continue;
			}
			if (!filesInRepo.has(resolved.rel)) {
				inexact(`Dipendenze fuori inventario: ${resolved.rel}`);
				continue;
			}
			deps.add(resolved.rel);
			if (isCodeFile(resolved.rel) && !visited.has(resolve(root, resolved.rel))) stack.push(resolved.rel);
		}
	}

	if (usesParaglide) {
		for (const file of filesInRepo) {
			if (file.startsWith('messages/') || file.startsWith('project.inlang/')) deps.add(file);
		}
		for (const extra of PARAGLIDE_SOURCES) {
			if (filesInRepo.has(extra)) deps.add(extra);
		}
	}

	return exact
		? { exact: true, files: [...deps].sort() }
		: { exact: false, files: [...deps].sort(), reason };
}
