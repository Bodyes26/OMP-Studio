// Loader per i test UI: compila `.svelte` e `.svelte.ts` lato client (runes
// reali) invece dell'SSR usato da session-svelte-loader.mjs.
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MONACO_STUB = pathToFileURL(join(ROOT, 'test', 'monaco-stub.mjs')).href;
const CLIENT_EXPORTS = {
	'svelte': 'src/index-client.js',
	'svelte/store': 'src/store/index-client.js',
	'svelte/reactivity': 'src/reactivity/index-client.js'
};
import { compile, compileModule } from 'svelte/compiler';
import ts from 'typescript';

function tryWithExtension(base) {
	if (existsSync(base) && statSync(base).isFile()) return base;
	for (const candidate of [`${base}.ts`, `${base}.svelte.ts`, `${base}.svelte`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`]) {
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return null;
}

export async function resolve(specifier, context, nextResolve) {
	if (specifier.includes('?url')) {
		return { url: 'data:text/javascript,export default ""', shortCircuit: true };
	}
	if (specifier === 'monaco-editor') {
		return nextResolve(MONACO_STUB, context);
	}
	if (
		specifier === './monaco' &&
		context.parentURL?.includes('/src/lib/editor/') &&
		!context.parentURL.endsWith('/src/lib/editor/monaco.ts')
	) {
		return nextResolve(MONACO_STUB, context);
	}
	if (specifier === '#lib/editor/monaco.ts') {
		return nextResolve(MONACO_STUB, context);
	}
	if (CLIENT_EXPORTS[specifier]) {
		return nextResolve(pathToFileURL(join(ROOT, 'node_modules', 'svelte', CLIENT_EXPORTS[specifier])).href, context);
	}
	if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
		const parentDir = dirname(fileURLToPath(context.parentURL));
		const target = join(parentDir, specifier);
		if (!(existsSync(target) && statSync(target).isFile())) {
			const candidate = tryWithExtension(target);
			if (candidate) return nextResolve(pathToFileURL(candidate).href, context);
		}
	}
	if (specifier.startsWith('#lib/') && context.parentURL?.startsWith('file:')) {
		const rel = specifier.slice('#lib/'.length);
		const base = join(process.cwd(), 'src', 'lib', rel);
		const stripped = base.replace(/\.js$/, '');
		const candidate = tryWithExtension(stripped);
		if (candidate) return nextResolve(pathToFileURL(candidate).href, context);
	}
	return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
	if (url.endsWith('.svelte.ts') || url.endsWith('.svelte')) {
		const filename = fileURLToPath(url);
		const source = await readFile(filename, 'utf8');
		let code;
		if (url.endsWith('.svelte.ts')) {
			const transpiled = ts.transpileModule(source, {
				fileName: filename,
				compilerOptions: {
					target: ts.ScriptTarget.ESNext,
					module: ts.ModuleKind.ESNext,
					verbatimModuleSyntax: true,
					sourceMap: false
				}
			}).outputText;
			code = compileModule(transpiled, { filename, generate: 'client' }).js.code;
		} else {
			code = compile(source, {
				filename,
				generate: 'client',
				dev: false,
				css: 'external'
			}).js.code;
		}
		return { format: 'module', shortCircuit: true, source: code };
	}
	if (url.endsWith('.ts') && !url.endsWith('.d.ts')) {
		const filename = fileURLToPath(url);
		const source = await readFile(filename, 'utf8');
		if (source.includes('import.meta.glob') || source.includes('import.meta.env')) {
			let transpiled = ts.transpileModule(source, {
				fileName: filename,
				compilerOptions: {
					target: ts.ScriptTarget.ESNext,
					module: ts.ModuleKind.ESNext,
					verbatimModuleSyntax: true,
					sourceMap: false
				}
			}).outputText;
			transpiled = transpiled
				.replaceAll('import.meta.glob', '(() => ({}))')
				.replaceAll('import.meta.env', '({})');
			return { format: 'module', shortCircuit: true, source: transpiled };
		}
	}
	return nextLoad(url, context);
}
