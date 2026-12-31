// File di progetto isolati per la compilazione dei componenti (SD-049…SD-051).
//
// Il VFS legge solo sorgenti e risorse consentiti sotto la radice del progetto
// e i moduli browser installati in node_modules. Le sostituzioni in memoria
// (`files`) vincono sul disco, compreso il file d'ingresso. Non esegue
// configurazioni o codice del progetto e non usa la rete: tsconfig e
// package.json si leggono solo come dati (JSON/JSONC).
import { readFileSync, realpathSync, statSync, type Stats } from "node:fs";
import { isAbsolute, join, relative, resolve as resolvePath, sep } from "node:path";

export interface ComponentFile {
	path: string;
	code: string;
}

export interface ComponentFileLimits {
	readonly maxVirtualFiles: number;
	readonly maxVirtualBytes: number;
	readonly maxFileBytes: number;
	readonly maxTotalFiles: number;
	readonly maxTotalBytes: number;
}

const MAX_VIRTUAL_FILES = 512;
const MAX_VIRTUAL_BYTES = 8 << 20;
const MAX_FILE_BYTES = 16 << 20;
const MAX_TOTAL_FILES = 4096;
const MAX_TOTAL_BYTES = 128 << 20;
const MAX_RESOLVE_DEPTH = 16;

export const COMPONENT_FILE_LIMITS: Readonly<ComponentFileLimits> = Object.freeze({
	maxVirtualFiles: MAX_VIRTUAL_FILES,
	maxVirtualBytes: MAX_VIRTUAL_BYTES,
	maxFileBytes: MAX_FILE_BYTES,
	maxTotalFiles: MAX_TOTAL_FILES,
	maxTotalBytes: MAX_TOTAL_BYTES
});

const SOURCE_EXTENSIONS = new Set([
	".svelte",
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".json",
	".jsonc",
	".css",
	".scss",
	".sass",
	".less",
	".html"
]);

const ASSET_EXTENSIONS = new Set([
	".svg",
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".avif",
	".ico",
	".bmp",
	".woff",
	".woff2",
	".ttf",
	".otf",
	".eot",
	".mp3",
	".wav",
	".ogg",
	".mp4",
	".webm"
]);

const ALLOWED_EXTENSIONS = new Set([...SOURCE_EXTENSIONS, ...ASSET_EXTENSIONS]);

/** Ordine di risoluzione senza estensione (simile a esbuild, con Svelte prima di JS). */
const PROBE_EXTENSIONS = [".ts", ".tsx", ".svelte", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json", ".css"] as const;

/** Import TypeScript/ESM con estensione .js che puntano a un sorgente .ts/.svelte. */
const JS_EXTENSION_FALLBACKS: Record<string, readonly string[]> = {
	".js": [".ts", ".tsx", ".jsx", ".mjs", ".cjs"],
	".jsx": [".tsx", ".ts"],
	".mjs": [".mts", ".ts", ".js"],
	".cjs": [".cts", ".ts", ".js"]
};

/** Condizioni scelte per un componente nel browser; `types` e `node` restano fuori. */
const EXPORT_CONDITIONS = ["browser", "svelte", "import", "module", "production", "default"] as const;

/** Nomi di file che possono contenere credenziali: mai leggibili, nemmeno virtuali. */
const SECRET_SEGMENT =
	/^(?:\.env(?:\..*)?|\.npmrc|\.yarnrc(?:\..*)?|\.netrc|\.git-credentials|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials?\.(?:json|ya?ml|toml|ini|txt|conf)|secrets?\.(?:json|ya?ml|toml|ini|txt|conf)|service[-_]?account[^/]*\.json|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|secret)(?:\..*)?)$/i;

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

function fail(message: string): never {
	throw new Error(`ComponentFiles: ${message}`);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function limitLabel(bytes: number): string {
	return bytes >= 1 << 20 && bytes % (1 << 20) === 0 ? `${bytes >> 20} MB` : `${bytes} bytes`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extensionOf(rel: string): string {
	const base = rel.slice(rel.lastIndexOf("/") + 1);
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

function dirnameOf(rel: string): string {
	const slash = rel.lastIndexOf("/");
	return slash >= 0 ? rel.slice(0, slash) : "";
}

function hasDrivePrefix(text: string): boolean {
	return /^[A-Za-z]:\//.test(text);
}

/** Normalizza un percorso relativo alla radice; rifiuta assoluti e fughe. Può dare "". */
function normalizeDir(baseDir: string, raw: string, label: string): string {
	if (typeof raw !== "string") fail(`${label}: invalid path`);
	if (raw.includes("\0")) fail(`${label}: path contains a NUL character`);
	const text = raw.replace(/\\/g, "/");
	if (text.startsWith("/") || hasDrivePrefix(text)) fail(`${label}: absolute paths are not allowed`);
	const parts = baseDir ? baseDir.split("/") : [];
	for (const part of text.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (!parts.length) fail(`${label}: path escapes the project root`);
			parts.pop();
			continue;
		}
		parts.push(part);
	}
	return parts.join("/");
}

/** Come normalizeDir, ma il risultato deve essere un file (non la radice). */
function normalizeJoined(baseDir: string, raw: string, label: string): string {
	const rel = normalizeDir(baseDir, raw, label);
	if (!rel) fail(`${label}: path resolves to the project root, not a file`);
	return rel;
}

/** Percorso canonico relativo alla radice; rifiuta "..", assoluti e percorsi vuoti. */
function canonicalRelative(raw: string, what: string): string {
	if (typeof raw !== "string") fail(`${what} must be a string`);
	if (raw.includes("\0")) fail(`${what} contains a NUL character`);
	const text = raw.replace(/\\/g, "/");
	if (text.startsWith("/") || hasDrivePrefix(text)) fail(`${what} must be relative to the project root (no leading slash): "${raw}"`);
	const parts: string[] = [];
	for (const part of text.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (!parts.length) fail(`${what} escapes the project root: "${raw}"`);
			parts.pop();
			continue;
		}
		parts.push(part);
	}
	if (!parts.length) fail(`${what} is empty`);
	return parts.join("/");
}

/** Vieta .git, credenziali e (fuori da node_modules) file e cartelle nascosti. */
function checkPathPolicy(rel: string, what: string, allowHidden = false): void {
	if (!rel) return;
	let inNodeModules = false;
	for (const segment of rel.split("/")) {
		if (!segment || segment === "." || segment === "..") continue;
		const lower = segment.toLowerCase();
		if (lower === "node_modules") inNodeModules = true;
		if (lower === ".git") fail(`${what} "${rel}" is inside a Git directory and is not readable`);
		if (SECRET_SEGMENT.test(segment)) fail(`${what} "${rel}" is a secret file and is not readable`);
		if (!allowHidden && !inNodeModules && segment.startsWith(".")) fail(`${what} "${rel}" is a hidden file and is not readable`);
	}
}

function checkFilePolicy(rel: string, what: string): void {
	checkPathPolicy(rel, what);
	const ext = extensionOf(rel);
	if (!ext) fail(`${what} "${rel}" has no extension and is not an allowed source or asset file`);
	if (!ALLOWED_EXTENSIONS.has(ext)) fail(`${what} "${rel}" is not an allowed source or asset file (extension "${ext}")`);
}

interface PatternMatch {
	key: string;
	capture: string;
	folder: boolean;
	score: number;
	length: number;
}

/** Corrisponde a una chiave esatta, con `*` o (deprecata) con `/` finale. */
function matchKeys(keys: readonly string[], request: string): PatternMatch | null {
	let best: PatternMatch | null = null;
	for (const key of keys) {
		const star = key.indexOf("*");
		if (star === -1) {
			if (key === request) return { key, capture: "", folder: false, score: Number.MAX_SAFE_INTEGER, length: key.length };
			if (key.endsWith("/") && request.startsWith(key) && request.length > key.length) {
				const candidate: PatternMatch = {
					key,
					capture: request.slice(key.length),
					folder: true,
					score: key.length,
					length: key.length
				};
				if (!best || candidate.score > best.score || (candidate.score === best.score && candidate.length > best.length)) best = candidate;
			}
			continue;
		}
		const prefix = key.slice(0, star);
		const suffix = key.slice(star + 1);
		if (suffix.includes("*")) continue;
		if (request.length < prefix.length + suffix.length) continue;
		if (!request.startsWith(prefix) || !request.endsWith(suffix)) continue;
		const candidate: PatternMatch = {
			key,
			capture: request.slice(prefix.length, request.length - suffix.length),
			folder: false,
			score: prefix.length,
			length: key.length
		};
		if (!best || candidate.score > best.score || (candidate.score === best.score && candidate.length > best.length)) best = candidate;
	}
	return best;
}

function substitutePattern(target: string, match: PatternMatch): string {
	if (target.includes("*")) return target.split("*").join(match.capture);
	if (match.folder && match.capture) return target + match.capture;
	return target;
}

/** Target di `exports`/`imports` in ordine di preferenza per il browser. */
function collectTargets(value: unknown, match: PatternMatch, out: string[]): void {
	if (typeof value === "string") {
		out.push(substitutePattern(value, match));
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collectTargets(item, match, out);
		return;
	}
	if (!isPlainObject(value)) return;
	for (const condition of EXPORT_CONDITIONS) {
		if (!Object.prototype.hasOwnProperty.call(value, condition)) continue;
		const selected = value[condition];
		if (selected === null || selected === false) return;
		const before = out.length;
		collectTargets(selected, match, out);
		if (out.length > before) return;
	}
}

function stripJsonComments(text: string): string {
	let out = "";
	let inString = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		const next = text[i + 1];
		if (inString) {
			out += ch;
			if (ch === "\\") {
				if (next !== undefined) {
					out += next;
					i++;
				}
			} else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') {
			inString = true;
			out += ch;
			continue;
		}
		if (ch === "/" && next === "/") {
			i += 2;
			while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
			if (i < text.length) out += text[i];
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i + 1 < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
			i++;
			continue;
		}
		out += ch;
	}
	return out;
}

function stripTrailingCommas(text: string): string {
	let out = "";
	let inString = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (inString) {
			out += ch;
			if (ch === "\\") {
				if (i + 1 < text.length) {
					out += text[i + 1];
					i++;
				}
			} else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') {
			inString = true;
			out += ch;
			continue;
		}
		if (ch === ",") {
			let j = i + 1;
			while (j < text.length && /\s/.test(text[j]!)) j++;
			if (text[j] === "}" || text[j] === "]") continue;
		}
		out += ch;
	}
	return out;
}

function parseJsonText(text: string, rel: string, jsonc: boolean): unknown {
	const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	const body = jsonc ? stripTrailingCommas(stripJsonComments(source)) : source;
	try {
		return JSON.parse(body);
	} catch (error) {
		fail(`cannot parse "${rel}": ${errorMessage(error)}`);
	}
}

interface DiskFile {
	kind: "file";
	abs: string;
	realRel: string;
	size: number;
}

interface DiskDir {
	kind: "dir";
	abs: string;
	realRel: string;
}

type DiskEntry = DiskFile | DiskDir;

interface PackageMeta {
	dir: string;
	name: string;
	json: Record<string, unknown>;
}

interface TsConfigLayer {
	baseUrl: string | null;
	paths: Map<string, string[]> | null;
	pathsBase: string;
}

interface TsConfigData {
	baseUrl: string | null;
	paths: Map<string, string[]>;
	pathsBase: string;
}

interface BrowserRemap {
	kind: "file" | "specifier" | "disabled";
	path?: string;
	specifier?: string;
	packageDir?: string;
	packageName?: string;
}

export class ComponentFiles {
	private readonly root: string;
	private readonly virtual = new Map<string, Uint8Array>();
	private readonly virtualDirs = new Set<string>();
	private readonly diskEntries = new Map<string, DiskEntry | null>();
	private readonly diskFiles = new Map<string, Uint8Array>();
	private diskFileCount = 0;
	private diskByteCount = 0;
	private readonly packageMetas = new Map<string, PackageMeta>();
	private rootPackage: Record<string, unknown> | null = null;
	private tsconfigLoaded = false;
	private tsconfig: TsConfigData | null = null;

	constructor(root: string, files: Array<{ path: string; code: string }> = []) {
		if (typeof root !== "string" || !root.trim()) fail("project root must be a non-empty path");
		let realRoot: string;
		try {
			realRoot = realpathSync(resolvePath(root));
		} catch (error) {
			fail(`project root "${root}" does not exist or cannot be read: ${errorMessage(error)}`);
		}
		let rootStats: Stats;
		try {
			rootStats = statSync(realRoot);
		} catch (error) {
			fail(`project root "${root}" cannot be read: ${errorMessage(error)}`);
		}
		if (!rootStats.isDirectory()) fail(`project root "${root}" is not a directory`);
		this.root = realRoot;

		if (!Array.isArray(files)) fail("virtual files must be an array");
		if (files.length > MAX_VIRTUAL_FILES) fail(`too many virtual files: ${files.length} (max ${MAX_VIRTUAL_FILES})`);
		let virtualBytes = 0;
		for (const file of files) {
			if (!file || typeof file !== "object") fail("each virtual file must be an object with path and code");
			if (typeof file.path !== "string" || typeof file.code !== "string") fail("each virtual file needs a string path and a string code");
			const rel = canonicalRelative(file.path, "virtual file path");
			checkFilePolicy(rel, "virtual file");
			const encoded = ENCODER.encode(file.code);
			if (encoded.byteLength > MAX_FILE_BYTES) fail(`virtual file "${rel}" is larger than ${limitLabel(MAX_FILE_BYTES)}`);
			const previous = this.virtual.get(rel);
			if (previous) virtualBytes -= previous.byteLength;
			else if (this.virtual.size >= MAX_VIRTUAL_FILES) fail(`too many virtual files (max ${MAX_VIRTUAL_FILES})`);
			virtualBytes += encoded.byteLength;
			if (virtualBytes > MAX_VIRTUAL_BYTES) fail(`virtual files exceed ${limitLabel(MAX_VIRTUAL_BYTES)}`);
			this.virtual.set(rel, encoded);
			let slash = rel.lastIndexOf("/");
			while (slash > 0) {
				this.virtualDirs.add(rel.slice(0, slash));
				slash = rel.lastIndexOf("/", slash - 1);
			}
		}
	}

	/**
	 * Risolve `specifier` come lo vede `importer` (percorso canonico relativo
	 * alla radice). Con `importer` vuoto il nome è un file d'ingresso o un CSS
	 * del progetto relativo alla radice.
	 */
	resolve(specifier: string, importer: string): string {
		return this.resolveInternal(specifier, importer, 0);
	}

	/** Contenuto del file risolto, virtuale o su disco. */
	read(path: string): Uint8Array {
		const rel = canonicalRelative(path, "read path");
		checkPathPolicy(rel, "read path");
		const virtual = this.virtual.get(rel);
		if (virtual) return virtual;
		const entry = this.diskEntry(rel, false);
		if (!entry) fail(`cannot read "${path}": file not found in the project`);
		if (entry.kind !== "file") fail(`cannot read "${path}": it is a directory`);
		checkFilePolicy(rel, "read path");
		if (entry.realRel !== rel) checkFilePolicy(entry.realRel, "read path");
		const cached = this.diskFiles.get(rel);
		if (cached) return cached;
		if (entry.size > MAX_FILE_BYTES) fail(`cannot read "${path}": file is larger than ${limitLabel(MAX_FILE_BYTES)}`);
		if (this.diskFileCount >= MAX_TOTAL_FILES) fail(`cannot read "${path}": too many files (max ${MAX_TOTAL_FILES})`);
		if (this.diskByteCount + entry.size > MAX_TOTAL_BYTES) fail(`cannot read "${path}": total file bytes exceed ${limitLabel(MAX_TOTAL_BYTES)}`);
		let raw: Uint8Array;
		try {
			raw = readFileSync(entry.abs);
		} catch (error) {
			fail(`cannot read "${path}": ${errorMessage(error)}`);
		}
		if (raw.byteLength > MAX_FILE_BYTES) fail(`cannot read "${path}": file is larger than ${limitLabel(MAX_FILE_BYTES)}`);
		this.diskFiles.set(rel, raw);
		this.diskFileCount++;
		this.diskByteCount += raw.byteLength;
		return raw;
	}

	private resolveInternal(specifierRaw: string, importerRaw: string, depth: number): string {
		if (depth > MAX_RESOLVE_DEPTH) fail(`too many nested aliases while resolving "${specifierRaw}"`);
		if (typeof specifierRaw !== "string") fail("import specifier must be a string");
		if (typeof importerRaw !== "string") fail("importer must be a string");
		const raw = specifierRaw;
		if (!raw.trim()) fail(`cannot resolve an empty import${importerRaw ? ` from "${importerRaw}"` : ""}`);
		if (raw.includes("\0")) fail(`cannot resolve "${raw}": invalid import specifier`);
		if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
			fail(`external URL "${raw}" is not allowed: components only read project files and local node_modules`);
		}
		const importer = importerRaw ? canonicalRelative(importerRaw, "importer") : "";
		const importerLabel = importer ? ` from "${importer}"` : " from the project root";

		let spec = raw;
		if (!spec.startsWith("#")) {
			const cut = spec.search(/[?#]/);
			if (cut >= 0) spec = spec.slice(0, cut);
			if (!spec) fail(`cannot resolve "${raw}"${importerLabel}: empty path`);
		}
		spec = spec.replace(/\\/g, "/");
		if (hasDrivePrefix(spec)) fail(`cannot resolve "${raw}"${importerLabel}: absolute paths are not allowed`);

		if (!importer) {
			if (spec.startsWith(".")) return this.resolveRelative("", spec, raw, importerLabel, depth);
			if (spec.startsWith("/")) return this.resolvePublic(spec, raw, importerLabel);
			const viaTs = this.tryTsPaths(spec, raw, importerLabel);
			if (viaTs) return viaTs;
			const viaImports = this.tryPackageImports(spec, raw, importerLabel, depth);
			if (viaImports) return viaImports;
			const viaStd = this.tryStandardAlias(spec, raw, importerLabel);
			if (viaStd) return viaStd;
			if (spec.startsWith("#")) fail(`cannot resolve "${raw}"${importerLabel}: unknown "#" import alias`);
			const rootRel = normalizeJoined("", spec, `cannot resolve project file "${raw}"`);
			const foundRoot = this.probeFile(rootRel);
			if (!foundRoot) fail(`cannot resolve project file "${raw}": file not found (tried "${rootRel}")`);
			return foundRoot;
		}

		const importerDir = dirnameOf(importer);
		if (spec.startsWith(".")) return this.resolveRelative(importerDir, spec, raw, importerLabel, depth);
		if (spec.startsWith("/")) return this.resolvePublic(spec, raw, importerLabel);
		if (spec.startsWith("#")) {
			const viaTs = this.tryTsPaths(spec, raw, importerLabel);
			if (viaTs) return viaTs;
			const viaImports = this.tryPackageImports(spec, raw, importerLabel, depth);
			if (viaImports) return viaImports;
			const viaStd = this.tryStandardAlias(spec, raw, importerLabel);
			if (viaStd) return viaStd;
			fail(`cannot resolve "${raw}"${importerLabel}: unknown "#" import alias`);
		}
		const viaTs = this.tryTsPaths(spec, raw, importerLabel);
		if (viaTs) return viaTs;
		const viaStd = this.tryStandardAlias(spec, raw, importerLabel);
		if (viaStd) return viaStd;
		const viaBase = this.tryTsBaseUrl(spec, raw, importerLabel);
		if (viaBase) return viaBase;
		const remap = this.browserRemapBare(spec, importerDir);
		if (remap) return this.followBrowserRemap(remap, raw, importerLabel, depth);
		return this.resolvePackage(spec, importerDir, raw, importerLabel);
	}

	private resolveRelative(baseDir: string, spec: string, raw: string, importerLabel: string, depth: number): string {
		const rel = normalizeJoined(baseDir, spec, `cannot resolve "${raw}"${importerLabel}`);
		const remap = this.browserRemapFile(rel);
		if (remap) return this.followBrowserRemap(remap, raw, importerLabel, depth);
		const found = this.probeFile(rel);
		if (!found) fail(`cannot resolve "${raw}"${importerLabel}: file not found (tried "${rel}")`);
		return found;
	}

	private resolvePublic(spec: string, raw: string, importerLabel: string): string {
		const rest = spec.replace(/^\/+/, "");
		if (!rest) fail(`cannot resolve "${raw}"${importerLabel}: empty public path`);
		const cleaned = normalizeJoined("", rest, `cannot resolve "${raw}"${importerLabel}`);
		const tried: string[] = [];
		for (const dir of ["public", "static"]) {
			const candidate = `${dir}/${cleaned}`;
			const found = this.probeFile(candidate);
			if (found) return found;
			tried.push(candidate);
		}
		fail(`cannot resolve "${raw}"${importerLabel}: file not found in public/ or static/ (tried ${tried.join(", ")})`);
	}

	private followBrowserRemap(remap: BrowserRemap, raw: string, importerLabel: string, depth: number): string {
		if (remap.kind === "disabled") {
			fail(`cannot resolve "${raw}"${importerLabel}: package "${remap.packageName ?? "unknown"}" disables it in the browser`);
		}
		if (remap.kind === "specifier") {
			const target = remap.specifier ?? "";
			return this.resolveInternal(target, `${remap.packageDir ?? ""}/package.json`, depth + 1);
		}
		const path = remap.path ?? "";
		const found = this.probeFile(path);
		if (!found) fail(`cannot resolve "${raw}"${importerLabel}: browser mapping points to missing file "${path}"`);
		return found;
	}

	private tryTsPaths(spec: string, raw: string, importerLabel: string): string | null {
		const config = this.loadTsconfig();
		if (!config || config.paths.size === 0) return null;
		const match = matchKeys([...config.paths.keys()], spec);
		if (!match) return null;
		const targets = config.paths.get(match.key) ?? [];
		const tried: string[] = [];
		for (const target of targets) {
			const targetText = substitutePattern(target, match);
			if (!targetText) {
				tried.push("<empty>");
				continue;
			}
			const resolved = normalizeJoined(config.pathsBase, targetText, `tsconfig path "${match.key}" for "${raw}"`);
			tried.push(resolved);
			const found = this.probeFile(resolved);
			if (found) return found;
		}
		fail(`cannot resolve "${raw}"${importerLabel}: tsconfig path "${match.key}" points to missing files (${tried.join(", ") || "no targets"})`);
	}

	private tryTsBaseUrl(spec: string, raw: string, importerLabel: string): string | null {
		const config = this.loadTsconfig();
		if (!config || config.baseUrl === null) return null;
		const resolved = normalizeDir(config.baseUrl, spec, `cannot resolve "${raw}"${importerLabel}`);
		if (!resolved) return null;
		return this.probeFile(resolved);
	}

	private tryPackageImports(spec: string, raw: string, importerLabel: string, depth: number): string | null {
		if (!spec.startsWith("#")) return null;
		const pkg = this.rootPackageJson();
		const importsField = pkg.imports;
		if (!isPlainObject(importsField)) return null;
		const keys = Object.keys(importsField).filter((key) => key.startsWith("#"));
		const match = matchKeys(keys, spec);
		if (!match) return null;
		const targets: string[] = [];
		collectTargets(importsField[match.key], match, targets);
		if (!targets.length) fail(`cannot resolve "${raw}"${importerLabel}: package.json imports "${match.key}" is not available for the browser`);
		const tried: string[] = [];
		for (const target of targets) {
			if (target.startsWith("./")) {
				const rel = normalizeJoined("", target.slice(2), `package.json imports "${match.key}"`);
				tried.push(rel);
				const found = this.probeFile(rel);
				if (found) return found;
				continue;
			}
			if (target.startsWith("/") || target.startsWith("../") || hasDrivePrefix(target)) {
				fail(`package.json imports "${match.key}" has an invalid target "${target}"`);
			}
			tried.push(target);
			return this.resolveInternal(target, "package.json", depth + 1);
		}
		fail(`cannot resolve "${raw}"${importerLabel}: package.json imports "${match.key}" points to missing files (${tried.join(", ")})`);
	}

	private tryStandardAlias(spec: string, raw: string, importerLabel: string): string | null {
		let rel: string | null = null;
		if (spec === "$lib") rel = "src/lib";
		else if (spec.startsWith("$lib/")) rel = `src/lib/${spec.slice(5)}`;
		else if (spec === "#lib") rel = "src/lib";
		else if (spec.startsWith("#lib/")) rel = `src/lib/${spec.slice(5)}`;
		else if (spec.startsWith("@/")) rel = `src/${spec.slice(2)}`;
		if (rel === null) return null;
		const resolved = normalizeJoined("", rel, `cannot resolve "${raw}"${importerLabel}`);
		const found = this.probeFile(resolved);
		if (!found) fail(`cannot resolve "${raw}"${importerLabel}: alias target "${resolved}" was not found`);
		return found;
	}

	private browserRemapBare(spec: string, importerDir: string): BrowserRemap | null {
		const owner = this.owningNodePackage(importerDir);
		if (!owner) return null;
		const browser = owner.json.browser;
		if (!isPlainObject(browser) || !Object.prototype.hasOwnProperty.call(browser, spec)) return null;
		const value = browser[spec];
		if (value === false) return { kind: "disabled", packageName: owner.name };
		if (typeof value === "string") {
			if (value.startsWith(".")) {
				const mapped = normalizeJoined(owner.dir, value, `browser mapping for "${spec}"`);
				if (!mapped.startsWith(`${owner.dir}/`)) fail(`package "${owner.name}" browser mapping for "${spec}" points outside the package`);
				return { kind: "file", path: mapped };
			}
			return { kind: "specifier", specifier: value, packageDir: owner.dir };
		}
		return null;
	}

	private browserRemapFile(targetRel: string): BrowserRemap | null {
		const owner = this.owningNodePackage(dirnameOf(targetRel));
		if (!owner) return null;
		const browser = owner.json.browser;
		if (!isPlainObject(browser)) return null;
		if (!targetRel.startsWith(`${owner.dir}/`)) return null;
		const pkgRel = targetRel.slice(owner.dir.length + 1);
		for (const key of [`./${pkgRel}`, pkgRel]) {
			if (!Object.prototype.hasOwnProperty.call(browser, key)) continue;
			const value = browser[key];
			if (value === false) return { kind: "disabled", packageName: owner.name };
			if (typeof value === "string") {
				if (value.startsWith(".")) {
					const mapped = normalizeJoined(owner.dir, value, `browser mapping for "${targetRel}"`);
					if (!mapped.startsWith(`${owner.dir}/`)) fail(`package "${owner.name}" browser mapping for "${targetRel}" points outside the package`);
					return { kind: "file", path: mapped };
				}
				return { kind: "specifier", specifier: value, packageDir: owner.dir };
			}
		}
		return null;
	}

	private owningNodePackage(dirRel: string): PackageMeta | null {
		if (!dirRel) return null;
		const segments = dirRel.split("/");
		for (let i = segments.length - 1; i >= 0; i--) {
			if (segments[i] !== "node_modules") continue;
			const first = segments[i + 1];
			if (!first) continue;
			let end = i + 2;
			if (first.startsWith("@")) {
				if (!segments[i + 2]) continue;
				end = i + 3;
			}
			const pkgDir = segments.slice(0, end).join("/");
			if (this.virtualDirs.has(pkgDir) || this.diskEntry(pkgDir, false)?.kind === "dir") return this.packageMeta(pkgDir);
		}
		return null;
	}

	private resolvePackage(spec: string, importerDir: string, raw: string, importerLabel: string): string {
		const parsed = parsePackageSpecifier(spec);
		if (!parsed) fail(`cannot resolve "${raw}"${importerLabel}: "${spec}" is not a valid package specifier`);
		const pkgDir = this.findPackageDir(parsed.name, importerDir);
		if (!pkgDir) fail(`cannot resolve "${raw}"${importerLabel}: package "${parsed.name}" is not installed in node_modules`);
		const meta = this.packageMeta(pkgDir);
		const subpath = parsed.rest ? `./${parsed.rest}` : ".";
		if (Object.prototype.hasOwnProperty.call(meta.json, "exports") && meta.json.exports !== undefined) {
			return this.resolvePackageExports(meta.name, pkgDir, meta.json.exports, subpath, raw, importerLabel);
		}
		if (subpath === ".") {
			const candidates: string[] = [];
			const browser = meta.json.browser;
			if (typeof browser === "string") candidates.push(browser);
			if (typeof meta.json.module === "string") candidates.push(meta.json.module);
			if (typeof meta.json.main === "string") candidates.push(meta.json.main);
			const tried: string[] = [];
			for (const target of candidates) {
				if (!target.trim()) continue;
				const rel = this.packageTarget(meta.name, pkgDir, target);
				tried.push(rel);
				const found = this.probeFile(rel);
				if (found) return found;
			}
			const indexRel = `${pkgDir}/index`;
			tried.push(indexRel);
			const indexFound = this.probeFile(indexRel);
			if (indexFound) return indexFound;
			fail(`cannot resolve "${raw}"${importerLabel}: package "${meta.name}" has no entry file (tried ${tried.join(", ")})`);
		}
		const rel = normalizeJoined(pkgDir, parsed.rest, `cannot resolve "${raw}"${importerLabel}`);
		if (rel !== pkgDir && !rel.startsWith(`${pkgDir}/`)) {
			fail(`cannot resolve "${raw}"${importerLabel}: package subpath "${parsed.rest}" points outside package "${meta.name}"`);
		}
		const found = this.probeFile(rel);
		if (!found) fail(`cannot resolve "${raw}"${importerLabel}: file not found in package "${meta.name}" (tried "${rel}")`);
		return found;
	}

	private resolvePackageExports(
		name: string,
		pkgDir: string,
		exportsField: unknown,
		subpath: string,
		raw: string,
		importerLabel: string
	): string {
		let targetValue: unknown;
		let match: PatternMatch;
		if (isPlainObject(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."))) {
			const found = matchKeys(Object.keys(exportsField), subpath);
			if (!found) fail(`cannot resolve "${raw}"${importerLabel}: package "${name}" does not export "${subpath}"`);
			match = found;
			targetValue = exportsField[match.key];
		} else {
			if (subpath !== ".") fail(`cannot resolve "${raw}"${importerLabel}: package "${name}" does not export "${subpath}"`);
			match = { key: ".", capture: "", folder: false, score: 0, length: 1 };
			targetValue = exportsField;
		}
		const targets: string[] = [];
		collectTargets(targetValue, match, targets);
		if (!targets.length) fail(`cannot resolve "${raw}"${importerLabel}: package "${name}" does not export "${subpath}" for the browser`);
		const tried: string[] = [];
		for (const target of targets) {
			if (!target.startsWith("./")) fail(`package "${name}" has an invalid export target "${target}" (must start with "./")`);
			if (target.includes("\\") || target.includes("\0")) fail(`package "${name}" has an invalid export target "${target}"`);
			const rel = normalizeJoined(pkgDir, target, `package "${name}" export "${subpath}"`);
			if (rel !== pkgDir && !rel.startsWith(`${pkgDir}/`)) {
				fail(`package "${name}" export "${subpath}" points outside the package`);
			}
			tried.push(rel);
			const found = this.probeFile(rel);
			if (found) return found;
		}
		fail(`cannot resolve "${raw}"${importerLabel}: package "${name}" export "${subpath}" points to missing files (${tried.join(", ")})`);
	}

	private packageTarget(name: string, pkgDir: string, target: string): string {
		if (target.startsWith("/") || hasDrivePrefix(target)) fail(`package "${name}" entry "${target}" is not a relative path`);
		const rel = normalizeJoined(pkgDir, target, `package "${name}" entry "${target}"`);
		if (rel !== pkgDir && !rel.startsWith(`${pkgDir}/`)) fail(`package "${name}" entry "${target}" points outside the package`);
		return rel;
	}

	private findPackageDir(name: string, importerDir: string): string | null {
		let dir = importerDir;
		for (;;) {
			const skip = dir === "node_modules" || dir.endsWith("/node_modules");
			if (!skip) {
				const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
				if (this.virtualDirs.has(candidate)) return candidate;
				const entry = this.diskEntry(candidate, false);
				if (entry?.kind === "dir") return candidate;
			}
			if (!dir) return null;
			const slash = dir.lastIndexOf("/");
			dir = slash >= 0 ? dir.slice(0, slash) : "";
		}
	}

	private packageMeta(dir: string): PackageMeta {
		const cached = this.packageMetas.get(dir);
		if (cached) return cached;
		let json: Record<string, unknown> = {};
		const text = this.configText(`${dir}/package.json`, false);
		if (text !== null) {
			const parsed = parseJsonText(text, `${dir}/package.json`, false);
			if (!isPlainObject(parsed)) fail(`"${dir}/package.json" must contain a JSON object`);
			json = parsed;
		}
		const fallbackName = dir.slice(dir.lastIndexOf("/") + 1);
		const meta: PackageMeta = { dir, name: typeof json.name === "string" && json.name ? json.name : fallbackName, json };
		this.packageMetas.set(dir, meta);
		return meta;
	}

	private rootPackageJson(): Record<string, unknown> {
		if (this.rootPackage) return this.rootPackage;
		const text = this.configText("package.json", false);
		if (text === null) {
			this.rootPackage = {};
			return this.rootPackage;
		}
		const parsed = parseJsonText(text, "package.json", false);
		if (!isPlainObject(parsed)) fail(`"package.json" must contain a JSON object`);
		this.rootPackage = parsed;
		return parsed;
	}

	private configText(rel: string, allowHidden: boolean): string | null {
		const virtual = this.virtual.get(rel);
		if (virtual) return DECODER.decode(virtual);
		const entry = this.diskEntry(rel, allowHidden);
		if (!entry) return null;
		if (entry.kind !== "file") fail(`"${rel}" is not a file`);
		if (entry.size > MAX_FILE_BYTES) fail(`"${rel}" is larger than ${limitLabel(MAX_FILE_BYTES)}`);
		try {
			return readFileSync(entry.abs, "utf8");
		} catch (error) {
			fail(`cannot read "${rel}": ${errorMessage(error)}`);
		}
	}

	private loadTsconfig(): TsConfigData | null {
		if (this.tsconfigLoaded) return this.tsconfig;
		this.tsconfigLoaded = true;
		let rootFile: string | null = null;
		if (this.virtual.has("tsconfig.json") || this.diskEntry("tsconfig.json", false)?.kind === "file") rootFile = "tsconfig.json";
		else if (this.virtual.has("jsconfig.json") || this.diskEntry("jsconfig.json", false)?.kind === "file") rootFile = "jsconfig.json";
		if (!rootFile) {
			this.tsconfig = null;
			return null;
		}
		const layer = this.readTsConfigFile(rootFile, new Set<string>());
		this.tsconfig = { baseUrl: layer.baseUrl, paths: layer.paths ?? new Map<string, string[]>(), pathsBase: layer.pathsBase };
		return this.tsconfig;
	}

	private readTsConfigFile(rel: string, stack: Set<string>): TsConfigLayer {
		if (stack.has(rel)) fail(`tsconfig extends cycle at "${rel}"`);
		stack.add(rel);
		const text = this.configText(rel, true);
		if (text === null) fail(`tsconfig file "${rel}" not found`);
		const parsed = parseJsonText(text, rel, true);
		if (!isPlainObject(parsed)) fail(`"${rel}" must contain a JSON object`);
		const configDir = dirnameOf(rel);
		let baseUrl: string | null = null;
		let paths: Map<string, string[]> | null = null;
		let pathsBase = configDir;

		const rawExtends = parsed.extends;
		const extendsList =
			typeof rawExtends === "string"
				? [rawExtends]
				: Array.isArray(rawExtends)
					? rawExtends.filter((item: unknown): item is string => typeof item === "string")
					: [];
		for (const ext of extendsList) {
			if (!ext.startsWith(".") && !ext.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(ext)) continue;
			if (ext.startsWith("/") || /^[A-Za-z]:/.test(ext)) fail(`tsconfig "${rel}" extends an absolute path "${ext}", outside the project`);
			const target = normalizeJoined(configDir, ext, `tsconfig "${rel}" extends`);
			let resolvedExt: string | null = null;
			if (this.configFileExists(target)) resolvedExt = target;
			else {
				const withJson = `${target}.json`;
				if (this.configFileExists(withJson)) resolvedExt = withJson;
			}
			if (!resolvedExt) fail(`tsconfig "${rel}" extends missing file "${ext}"`);
			const parent = this.readTsConfigFile(resolvedExt, stack);
			if (parent.baseUrl !== null) baseUrl = parent.baseUrl;
			if (parent.paths) {
				paths = parent.paths;
				pathsBase = parent.pathsBase;
			}
		}

		const options = parsed.compilerOptions;
		if (isPlainObject(options)) {
			if (typeof options.baseUrl === "string" && options.baseUrl.trim()) {
				baseUrl = normalizeDir(configDir, options.baseUrl, `tsconfig "${rel}" baseUrl`);
			}
			if (isPlainObject(options.paths)) {
				const map = new Map<string, string[]>();
				for (const [key, value] of Object.entries(options.paths)) {
					if (!key || !Array.isArray(value)) continue;
					const targets = value.filter((item): item is string => typeof item === "string" && item.length > 0);
					if (targets.length) map.set(key, targets);
				}
				paths = map;
				pathsBase = baseUrl ?? configDir;
			}
		}
		stack.delete(rel);
		return { baseUrl, paths, pathsBase };
	}

	private configFileExists(rel: string): boolean {
		return this.virtual.has(rel) || this.diskEntry(rel, true)?.kind === "file";
	}

	private isDirectory(rel: string): boolean {
		if (this.virtualDirs.has(rel)) return true;
		return this.diskEntry(rel, false)?.kind === "dir";
	}

	/** Trova un file (o indice di cartella) con estensioni e fallback TS/ESM. */
	private probeFile(rel: string): string | null {
		if (this.virtual.has(rel)) return rel;
		const entry = this.diskEntry(rel, false);
		if (entry?.kind === "file") {
			checkFilePolicy(rel, "file");
			if (entry.realRel !== rel) checkFilePolicy(entry.realRel, "file");
			return rel;
		}
		const ext = extensionOf(rel);
		if (!ext) {
			for (const candidateExt of PROBE_EXTENSIONS) {
				const found = this.findFile(`${rel}${candidateExt}`);
				if (found) return found;
			}
		}
		if (entry?.kind === "dir" || this.isDirectory(rel)) {
			for (const candidateExt of PROBE_EXTENSIONS) {
				const found = this.findFile(`${rel}/index${candidateExt}`);
				if (found) return found;
			}
			return null;
		}
		if (ext && !ALLOWED_EXTENSIONS.has(ext)) fail(`"${rel}" is not an allowed source or asset file (extension "${ext}")`);
		const fallbacks = ext ? JS_EXTENSION_FALLBACKS[ext] : undefined;
		if (fallbacks) {
			const stem = rel.slice(0, rel.length - ext.length);
			for (const fallback of fallbacks) {
				const found = this.findFile(`${stem}${fallback}`);
				if (found) return found;
			}
		}
		return null;
	}

	private findFile(rel: string): string | null {
		if (this.virtual.has(rel)) return rel;
		const entry = this.diskEntry(rel, false);
		if (!entry || entry.kind !== "file") return null;
		checkFilePolicy(rel, "file");
		if (entry.realRel !== rel) checkFilePolicy(entry.realRel, "file");
		return rel;
	}

	private diskEntry(rel: string, allowHidden: boolean): DiskEntry | null {
		const key = `${allowHidden ? "H:" : ""}${rel}`;
		const cached = this.diskEntries.get(key);
		if (cached !== undefined) return cached;
		if (!rel) return null;
		checkPathPolicy(rel, "path", allowHidden);
		const abs = join(this.root, ...rel.split("/"));
		let real: string;
		try {
			real = realpathSync(abs);
		} catch (error) {
			if (error && typeof error === "object" && "code" in error) {
				const code = error.code;
				if (code === "ENOENT" || code === "ENOTDIR") {
					this.diskEntries.set(key, null);
					return null;
				}
			}
			fail(`cannot access "${rel}": ${errorMessage(error)}`);
		}
		const relativeReal = relative(this.root, real);
		if (relativeReal === ".." || relativeReal.startsWith(`..${sep}`) || isAbsolute(relativeReal)) {
			fail(`"${rel}" resolves outside the project root (symlink to "${real}")`);
		}
		const realRel = relativeReal.split(sep).join("/");
		if (realRel) checkPathPolicy(realRel, "path", allowHidden);
		let stats: Stats;
		try {
			stats = statSync(real);
		} catch (error) {
			fail(`cannot access "${rel}": ${errorMessage(error)}`);
		}
		let entry: DiskEntry | null;
		if (stats.isFile()) entry = { kind: "file", abs: real, realRel, size: stats.size };
		else if (stats.isDirectory()) entry = { kind: "dir", abs: real, realRel };
		else entry = null;
		this.diskEntries.set(key, entry);
		return entry;
	}
}

function parsePackageSpecifier(spec: string): { name: string; rest: string } | null {
	const parts = spec.split("/");
	if (!parts.length || parts.some((part) => !part)) return null;
	let name: string;
	let restParts: string[];
	if (parts[0]!.startsWith("@")) {
		if (!parts[0] || parts[0].length < 2 || !parts[1]) return null;
		name = `${parts[0]}/${parts[1]}`;
		restParts = parts.slice(2);
	} else {
		name = parts[0]!;
		restParts = parts.slice(1);
	}
	const valid = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
	if (!valid.test(name)) return null;
	return { name, rest: restParts.join("/") };
}
