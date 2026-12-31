#!/usr/bin/env node
/**
 * Impacchetta extensions/studio-design.ts in un solo file per Studio.
 *
 * src-tauri incorpora le estensioni con `include_str!` e le scrive come file
 * singoli accanto alle altre: questa importa il nucleo di OpenPaper
 * (vendor/openpaper-core) e gli adattamenti di src/lib/design, quindi va
 * spedita come bundle. Il risultato e' versionato in
 * extensions/dist/studio-design.js; test/design-extension-bundle.test.ts
 * fallisce se non corrisponde ai sorgenti.
 *
 *   node scripts/build-design-extension.mjs           # scrive il bundle
 *   node scripts/build-design-extension.mjs --check   # esce con 1 se e' vecchio
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild-wasm';
import { brotliCompressSync, constants } from 'node:zlib';
import { runtimeSources } from './design-assets.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BUNDLE = join(ROOT, 'extensions', 'dist', 'studio-design.js');

const BANNER = `// GENERATO da scripts/build-design-extension.mjs: non modificare.
// Sorgenti: extensions/studio-design.ts, extensions/design/, src/lib/design/,
// vendor/openpaper-core/ (OpenPaper, MIT: vedi THIRD-PARTY-NOTICES.md).
/*!
${['svelte', 'esbuild-wasm'].map(pkg => readFileSync(join(ROOT, 'node_modules', pkg, 'LICENSE.md'), 'utf8').replaceAll('\r\n', '\n')).join('\n')}
*/`;

// L'agente non ha bisogno di Node, node_modules o binari nativi nel progetto
// aperto. Nessuna decompressione o istanziazione per le tavole HTML.
function packed(data) {
	return JSON.stringify(brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).toString('base64'));
}

const componentAssets = {
	name: 'design-components',
	setup(build) {
		build.onLoad({ filter: /[/\\]scripts[/\\]design-assets\.mjs$/ }, async () => ({
			resolveDir: ROOT,
			contents: `
				import { brotliDecompressSync } from 'node:zlib';
				import * as esbuild from 'esbuild-wasm/esm/browser.js';
				const unpack = data => brotliDecompressSync(Buffer.from(data, 'base64'));
				export async function componentTools() {
					const bytes = unpack(${packed(readFileSync(join(ROOT, 'node_modules/esbuild-wasm/esbuild.wasm')))});
					await esbuild.initialize({ wasmModule: await WebAssembly.compile(bytes), worker: false });
					return { esbuild, runtime: JSON.parse(unpack(${packed(JSON.stringify(await runtimeSources()))}).toString()) };
				}`
		}));
		build.onLoad({ filter: /esbuild-wasm[/\\]esm[/\\]browser\.js$/ }, ({ path }) => ({
			// Il backend Go deve vedere solo le API di un worker, non fs/process di Bun.
			contents: `const self = { crypto: globalThis.crypto, performance: globalThis.performance, TextEncoder, TextDecoder, Object, Array, Uint8Array, Uint8ClampedArray, Date, Error, console };
${readFileSync(path, 'utf8')}`
		}));
		// Inizializza il compilatore UMD solo alla prima tavola Svelte.
		build.onResolve({ filter: /^svelte\/compiler$/ }, () => ({ path: 'compiler', namespace: 'svelte-lazy' }));
		build.onLoad({ filter: /.*/, namespace: 'svelte-lazy' }, () => ({
			resolveDir: ROOT,
			contents: `export const compile = (...args) => require('./node_modules/svelte/compiler/index.js').compile(...args);
				export const compileModule = (...args) => require('./node_modules/svelte/compiler/index.js').compileModule(...args);`
		}));
	}
};

/** Il bundle come testo, senza scriverlo. */
export async function buildDesignExtension() {
	const result = await esbuild.build({
		entryPoints: [join(ROOT, 'extensions', 'studio-design.ts')],
		bundle: true,
		plugins: [componentAssets],
		write: false,
		format: 'esm',
		platform: 'node',
		target: 'node22',
		// Percorsi relativi nei commenti del bundle: uguale su ogni macchina.
		absWorkingDir: ROOT,
		legalComments: 'inline',
		banner: { js: BANNER },
		logLevel: 'silent'
	});
	return result.outputFiles[0].text;
}

async function main() {
	const text = await buildDesignExtension();
	if (process.argv.includes('--check')) {
		let current = '';
		try {
			current = readFileSync(BUNDLE, 'utf8');
		} catch {}
		if (current !== text) {
			console.error('extensions/dist/studio-design.js non corrisponde ai sorgenti: esegui npm run build:design');
			process.exit(1);
		}
		console.log('Bundle di Studio Design aggiornato.');
		return;
	}
	mkdirSync(dirname(BUNDLE), { recursive: true });
	writeFileSync(BUNDLE, text);
	console.log(`Scritto ${BUNDLE.slice(ROOT.length + 1)} (${(text.length / 1024).toFixed(0)} KB).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	await main();
}
