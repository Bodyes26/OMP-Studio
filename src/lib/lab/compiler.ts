// Compiler del Laboratorio prototipi.
//
// Compila sorgenti multifile React/TSX in bundle ESM eseguibile nell'anteprima.
// Invarianti:
//  1. Ingresso: src/main.tsx con fallback (src/main.ts, src/index.tsx, src/index.ts, src/App.tsx);
//  2. Output ESM con JSX automatico (react/jsx-runtime);
//  3. File locali risolti dal VFS dello snapshot, dipendenze bare esterne con import map;
//  4. Dipendenze verificate rispetto a package.json (devono essere presenti e con versione esatta);
//  5. CSS aggregato in tag <style type="text/tailwindcss"> con rimozione di @import "tailwindcss";
//  6. JSX in modalita' sviluppo (`jsxDev`) verso lo shim `react/jsx-dev-runtime` del Lab, che marca
//     ogni elemento host con `data-lab-loc="file:riga:colonna"` per «Indica» (R42).

import type * as esbuild from 'esbuild-wasm';
import {
	buildEsmShUrl,
	isExactVersion,
	LOCAL_VENDOR_SPECIFIERS,
	parsePackageSpecifier
} from './catalog.ts';
import type { LabFile, LabPreviewError } from './types.ts';
import { LAB_JSX_DEV_SHIM } from './inspect/jsxDevShim.ts';
import { m } from '#lib/paraglide/messages.js';
import { perfSpan } from '#lib/perf.ts';

export interface LabCompileResult {
	ok: boolean;
	errors: LabPreviewError[];
	compiledJs: string;
	compiledCss: string;
	importMap: Record<string, string>;
}

function normalizeVfsPath(rawPath: string): string {
	const forward = rawPath.replace(/\\/g, '/');
	return forward.startsWith('/') ? forward : '/' + forward;
}

const ENTRY_CANDIDATES = [
	'/src/main.tsx',
	'/src/main.ts',
	'/src/index.tsx',
	'/src/index.ts',
	'/src/App.tsx'
];

const EXTENSION_CANDIDATES = ['.tsx', '.ts', '.jsx', '.js', '.json', '.css'] as const;

let esbuildInitPromise: Promise<void> | null = null;
let esbuildModulePromise: Promise<typeof esbuild> | null = null;

/**
 * PERF-020: esbuild-wasm (224 KB di runtime JS) entra solo al primo uso, non
 * con il bundle iniziale; la promessa memoizzata lo carica una volta sola.
 */
function loadEsbuild(): Promise<typeof esbuild> {
	if (!esbuildModulePromise) esbuildModulePromise = import('esbuild-wasm');
	return esbuildModulePromise;
}

export async function ensureEsbuildInitialized(wasmUrl = '/lab/esbuild.wasm'): Promise<void> {
	if (esbuildInitPromise) return esbuildInitPromise;

	esbuildInitPromise = (async () => {
		// PF-0.4: l'avvio di esbuild-wasm e' la parte fissa del primo build.
		const closeSpan = perfSpan('lab', 'esbuild initialize');
		try {
			const esbuild = await loadEsbuild();
			const maybeGlobal: Record<string, unknown> = globalThis;
			const hasNodeProcess = 'process' in maybeGlobal && typeof maybeGlobal.process === 'object' && maybeGlobal.process !== null;
			const nodeVersions = hasNodeProcess
				? (maybeGlobal.process as { versions?: { node?: unknown } }).versions
				: undefined;
			// Node si riconosce da `process.versions.node`, non dall'assenza di
			// `window`: gli smoke test definiscono un `window` finto.
			if (typeof nodeVersions?.node === 'string') {
				// In ambiente Node.js esbuild-wasm si inizializza senza opzioni
				await esbuild.initialize({});
			} else {
				// In ambiente browser / Web Worker serve wasmURL
				await esbuild.initialize({
					wasmURL: wasmUrl
				});
			}
		} catch (err: unknown) {
			// Se gia' inizializzato (chiamate parallele o ricarica), non e' un errore bloccante
			if (err instanceof Error && err.message.includes('initialize')) {
				return;
			}
			throw err;
		} finally {
			closeSpan();
		}
	})();

	return esbuildInitPromise;
}
function stripTailwindImports(css: string): string {
	return css.replace(/@import\s+["']tailwindcss(?:\/[^"']*)?["']\s*;?/g, '').trim();
}

/**
 * Compila il prototipo memorizzato nello snapshot VFS in un bundle ESM
 * e genera l'import map associata.
 */
/**
 * Compilatore incrementale del Laboratorio (PF-P5).
 *
 * Il vecchio percorso creava un `new Worker` e un `esbuild.build` a ogni
 * compilazione: il worker pagava l'avvio di esbuild-wasm (centinaia di ms) e
 * il build rileggeva tutto. Qui il contesto esbuild resta vivo e `rebuild()`
 * riusa la cache: cambiano solo i file toccati. Una modifica all'entry o al
 * `package.json` ricrea il contesto, perche' cambia la forma del grafo.
 */
export class LabIncrementalCompiler {
	private contents = new Map<string, string>();
	private dependencies: Record<string, string> = {};
	private errors: LabPreviewError[] = [];
	private cssParts: string[] = [];
	private importMap: Record<string, string> = { ...LOCAL_VENDOR_SPECIFIERS };
	private context: esbuild.BuildContext | null = null;
	private contextKey = '';
	private plugin: esbuild.Plugin | null = null;

	/** Coda delle compilazioni: una alla volta, nell'ordine di arrivo. */
	private queue: Promise<unknown> = Promise.resolve();

	/**
	 * Compila (o ricompila) l'albero di file indicato. Le chiamate si mettono
	 * in fila: lo stato e' condiviso (contenuti, CSS, errori) e due
	 * compilazioni sovrapposte (due corsie, due salvataggi) mescolerebbero i
	 * sorgenti dell'una nel bundle dell'altra.
	 */
	compile(files: LabFile[]): Promise<LabCompileResult> {
		const run = this.queue.then(() => this.compileNow(files));
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async compileNow(files: LabFile[]): Promise<LabCompileResult> {
		// Gli oggetti di stato si svuotano invece di essere sostituiti: il
		// plugin esbuild li cattura alla prima compilazione e deve vedere i
		// contenuti aggiornati al `rebuild()` successivo.
		const errors = this.errors;
		errors.length = 0;
		const cssParts = this.cssParts;
		cssParts.length = 0;
		const vfsMap = this.contents;
		vfsMap.clear();
		for (const file of files) {
			vfsMap.set(normalizeVfsPath(file.path), file.content);
		}
		const importMap = this.importMap;
		for (const key of Object.keys(importMap)) delete importMap[key];
		Object.assign(importMap, LOCAL_VENDOR_SPECIFIERS);

	// 1. Parsing package.json (aggiornato in place: il plugin lo legge)
	const dependencies = this.dependencies;
	for (const key of Object.keys(dependencies)) delete dependencies[key];
	const packageJsonRaw = vfsMap.get('/package.json');
	if (packageJsonRaw) {
		try {
			const parsed = JSON.parse(packageJsonRaw);
			if (parsed && typeof parsed.dependencies === 'object' && parsed.dependencies !== null) {
				Object.assign(dependencies, parsed.dependencies as Record<string, string>);
			}
		} catch {
			errors.push({
				kind: 'compile',
				message: m.l10n_lab_remote_compile_package_json_invalid()
			});
		}
	}

	// 2. Ricerca entry point
	let entryPath: string | null = null;
	for (const candidate of ENTRY_CANDIDATES) {
		if (vfsMap.has(candidate)) {
			entryPath = candidate;
			break;
		}
	}

	if (!entryPath) {
		errors.push({
			kind: 'compile',
			message: m.l10n_lab_remote_compile_no_entry({
				candidates: ENTRY_CANDIDATES.map((c) => c.slice(1)).join(', ')
			})
		});
		return {
			ok: false,
			errors: [...errors],
			compiledJs: '',
			compiledCss: '',
			importMap: { ...importMap }
		};
	}

	// 3. Raccoglie CSS iniziale
	for (const [path, content] of vfsMap.entries()) {
		if (path.endsWith('.css')) {
			const stripped = stripTailwindImports(content);
			if (stripped) cssParts.push(stripped);
		}
	}

	// 4. Plugin VFS per esbuild (creato una volta: legge lo stato mutabile)
	const vfsPlugin = this.plugin ?? {
		name: 'lab-vfs-resolver',
		setup(build: esbuild.PluginBuild) {
			// Runtime JSX di sviluppo: modulo virtuale che aggiunge la mappa sorgente.
			// Va registrato prima del risolutore dei bare specifier.
			build.onResolve({ filter: /^react\/jsx-dev-runtime$/ }, () => ({
				path: 'jsx-dev-runtime',
				namespace: 'lab-internal'
			}));
			build.onLoad({ filter: /.*/, namespace: 'lab-internal' }, () => ({
				contents: LAB_JSX_DEV_SHIM,
				loader: 'js'
			}));

			// Risolve file locali
			build.onResolve({ filter: /^\.{1,2}\/|^\// }, (args) => {
				const importer = args.importer || '/';
				const importerDir = importer.slice(0, importer.lastIndexOf('/') + 1) || '/';
				let targetPath = args.path.startsWith('/')
					? args.path
					: normalizeVfsPath(importerDir + args.path);

				// Normalizza segmenti ./ e ../
				const segments = targetPath.split('/').filter(Boolean);
				const resolvedSegments: string[] = [];
				for (const seg of segments) {
					if (seg === '.') continue;
					if (seg === '..') {
						resolvedSegments.pop();
					} else {
						resolvedSegments.push(seg);
					}
				}
				targetPath = '/' + resolvedSegments.join('/');

				// Controlla corrispondenza esatta
				if (vfsMap.has(targetPath)) {
					return { path: targetPath, namespace: 'vfs' };
				}

				// Controlla estensioni candidate
				for (const ext of EXTENSION_CANDIDATES) {
					if (vfsMap.has(targetPath + ext)) {
						return { path: targetPath + ext, namespace: 'vfs' };
					}
				}

				// Controlla directory con index
				for (const ext of EXTENSION_CANDIDATES) {
					const indexCandidate = targetPath + '/index' + ext;
					if (vfsMap.has(indexCandidate)) {
						return { path: indexCandidate, namespace: 'vfs' };
					}
				}

				return {
					errors: [
						{
							text: m.l10n_lab_remote_compile_module_not_found({ path: args.path }),
							location: {
								file: args.importer,
								line: 1,
								column: 0,
								length: 0,
								lineText: '',
								namespace: 'vfs',
								suggestion: ''
							}
						}
					]
				};
			});

			// Risolve bare specifiers
			build.onResolve({ filter: /^[^./]/ }, (args) => {
				const specifier = args.path;

				// Vendor React locale
				if (Object.prototype.hasOwnProperty.call(LOCAL_VENDOR_SPECIFIERS, specifier)) {
					importMap[specifier] = LOCAL_VENDOR_SPECIFIERS[specifier];
					return { path: specifier, external: true };
				}

				const { pkg, subpath } = parsePackageSpecifier(specifier);
				const declaredVersion = dependencies[pkg];

				if (!declaredVersion) {
					errors.push({
						kind: 'compile',
						message: m.l10n_lab_remote_compile_dependency_missing({ pkg }),
						file: args.importer || 'src/main.tsx'
					});
					return { path: specifier, external: true };
				}

				if (!isExactVersion(declaredVersion)) {
					errors.push({
						kind: 'compile',
						message: m.l10n_lab_remote_compile_dependency_not_exact({ pkg, version: declaredVersion }),
						file: args.importer || 'src/main.tsx'
					});
					return { path: specifier, external: true };
				}

				importMap[specifier] = buildEsmShUrl(pkg, declaredVersion, subpath);
				return { path: specifier, external: true };
			});

			// Carica il contenuto dei file dal VFS
			build.onLoad({ filter: /.*/, namespace: 'vfs' }, (args) => {
				const content = vfsMap.get(args.path);
				if (content === undefined) {
					return { errors: [{ text: m.l10n_lab_remote_compile_content_missing({ path: args.path }) }] };
				}

				if (args.path.endsWith('.css')) {
					const stripped = stripTailwindImports(content);
					if (stripped && !cssParts.includes(stripped)) {
						cssParts.push(stripped);
					}
					return { contents: '', loader: 'js' };
				}

				if (args.path.endsWith('.json')) {
					return { contents: content, loader: 'json' };
				}

				if (args.path.endsWith('.tsx')) {
					return { contents: content, loader: 'tsx' };
				}

				if (args.path.endsWith('.ts')) {
					return { contents: content, loader: 'ts' };
				}

				if (args.path.endsWith('.jsx')) {
					return { contents: content, loader: 'jsx' };
				}

				if (args.path.endsWith('.js')) {
					return { contents: content, loader: 'js' };
				}

				if (args.path.endsWith('.svg')) {
					const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(content)}`;
					return { contents: `export default ${JSON.stringify(dataUrl)};`, loader: 'js' };
				}

				return { contents: content, loader: 'text' };
			});
		}
	};

	try {
		await ensureEsbuildInitialized();
		const esbuild = await loadEsbuild();
		const result = await esbuild.build({
			entryPoints: [entryPath],
			bundle: true,
			format: 'esm',
			jsx: 'automatic',
			jsxDev: true,
			target: 'es2022',
			// Nessun tsconfig dal disco: il prototipo vive tutto nel VFS.
			tsconfigRaw: '{}',
			write: false,
			plugins: [vfsPlugin]
		});

		if (result.errors.length > 0) {
			for (const err of result.errors) {
				errors.push({
					kind: 'compile',
					message: err.text,
					file: err.location?.file ?? null,
					line: err.location?.line ?? null,
					column: err.location?.column ?? null
				});
			}
		}

		if (errors.length > 0) {
			return {
				ok: false,
				errors: [...errors],
				compiledJs: '',
				compiledCss: cssParts.join('\n\n'),
				importMap: { ...importMap }
			};
		}

		const compiledJs = result.outputFiles?.[0]?.text ?? '';
		return {
			ok: true,
			errors: [],
			compiledJs,
			compiledCss: cssParts.join('\n\n'),
			importMap: { ...importMap }
		};
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		errors.push({
			kind: 'compile',
			message
		});
		return {
			ok: false,
			errors: [...errors],
			compiledJs: '',
			compiledCss: cssParts.join('\n\n'),
			importMap: { ...importMap }
		};
	}
	}

	/** Chiude il contesto esbuild (e la sua cache) quando il compilatore non serve piu'. */
	async dispose(): Promise<void> {
		await this.queue;
		const context = this.context;
		this.context = null;
		this.contextKey = '';
		await context?.dispose().catch(() => undefined);
	}
}

/** Compilazione una tantum: stesso motore, contesto creato e chiuso qui. */
export async function compileLabPrototype(files: LabFile[]): Promise<LabCompileResult> {
	const compiler = new LabIncrementalCompiler();
	try {
		return await compiler.compile(files);
	} finally {
		await compiler.dispose();
	}
}

/**
 * Worker *persistente* della compilazione (PF-P5).
 *
 * Prima ogni compilazione creava un `new Worker` e lo terminava: l'avvio del
 * worker e l'inizializzazione di esbuild-wasm (centinaia di millisecondi su
 * Windows) si pagavano a ogni salvataggio. Il worker vive quanto la finestra e
 * dentro di se' tiene un `LabIncrementalCompiler`, quindi `rebuild()` riusa la
 * cache di esbuild. Si ricrea solo dopo un errore o un timeout.
 */
interface CompileWorkerPending {
	resolve: (result: LabCompileResult) => void;
	timer: ReturnType<typeof setTimeout>;
}

let compileWorker: Worker | null = null;
let compileSeq = 0;
let lastCompiled: { signature: string; result: LabCompileResult } | null = null;
const compilePending = new Map<number, CompileWorkerPending>();

/** Firma del contenuto: stesso snapshot -> stesso risultato, senza compilare. */
export function snapshotSignature(files: LabFile[]): string {
	let hash = 0x811c9dc5;
	const mix = (text: string) => {
		for (let i = 0; i < text.length; i += 1) {
			hash ^= text.charCodeAt(i);
			hash = Math.imul(hash, 0x01000193);
		}
		hash ^= 0x1f;
	};
	for (const file of files) {
		mix(file.path);
		mix(file.content);
	}
	return `${files.length}:${(hash >>> 0).toString(16)}`;
}

function timeoutResult(timeoutMs: number): LabCompileResult {
	return {
		ok: false,
		errors: [
			{
				kind: 'compile',
				message: m.l10n_lab_remote_compile_timeout({ ms: String(timeoutMs) })
			}
		],
		compiledJs: '',
		compiledCss: '',
		importMap: { ...LOCAL_VENDOR_SPECIFIERS }
	};
}

function ensureCompileWorker(): Worker | null {
	if (typeof Worker === 'undefined') return null;
	if (compileWorker) return compileWorker;
	try {
		const created = new Worker(new URL('./compiler-worker.ts', import.meta.url), {
			type: 'module',
			name: 'omp-lab-compiler'
		});
		created.onmessage = (event: MessageEvent<{ id: number; result: LabCompileResult }>) => {
			const pending = compilePending.get(event.data?.id);
			if (!pending) return;
			compilePending.delete(event.data.id);
			clearTimeout(pending.timer);
			pending.resolve(event.data.result);
		};
		created.onerror = () => resetCompileWorker(m.l10n_lab_remote_compile_worker_error());
		compileWorker = created;
	} catch {
		compileWorker = null;
	}
	return compileWorker;
}

/** Chiude il worker e sblocca chi aspettava con l'errore indicato. */
function resetCompileWorker(message: string): void {
	compileWorker?.terminate();
	compileWorker = null;
	const waiting = [...compilePending.values()];
	compilePending.clear();
	for (const pending of waiting) {
		clearTimeout(pending.timer);
		pending.resolve({
			ok: false,
			errors: [{ kind: 'compile', message }],
			compiledJs: '',
			compiledCss: '',
			importMap: { ...LOCAL_VENDOR_SPECIFIERS }
		});
	}
}

/** Compila nel worker persistente; `Worker` assente (test Node) -> compilazione diretta. */
export async function compileLabPrototypeInWorker(
	files: LabFile[],
	options?: { timeoutMs?: number }
): Promise<LabCompileResult> {
	if (typeof Worker === 'undefined') {
		return compileLabPrototype(files);
	}

	const signature = snapshotSignature(files);
	if (lastCompiled?.signature === signature) return lastCompiled.result;

	const instance = ensureCompileWorker();
	if (!instance) return compileLabPrototype(files);

	const timeoutMs = options?.timeoutMs ?? 15_000;
	const id = ++compileSeq;
	const { promise, resolve } = Promise.withResolvers<LabCompileResult>();
	const timer = setTimeout(() => {
		compilePending.delete(id);
		resetCompileWorker(m.l10n_lab_remote_compile_timeout({ ms: String(timeoutMs) }));
	}, timeoutMs);
	compilePending.set(id, {
		timer,
		resolve: (result) => {
			lastCompiled = { signature, result };
			resolve(result);
		}
	});
	try {
		instance.postMessage({ id, files });
	} catch (err) {
		compilePending.delete(id);
		clearTimeout(timer);
		resetCompileWorker(err instanceof Error ? err.message : String(err));
	}
	return promise;
}

/** Chiude il worker di compilazione (smontaggio, test). */
export function disposeLabCompileWorker(): void {
	resetCompileWorker('disposed');
	lastCompiled = null;
}
