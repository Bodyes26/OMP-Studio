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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BUNDLE = join(ROOT, 'extensions', 'dist', 'studio-design.js');

const BANNER = `// GENERATO da scripts/build-design-extension.mjs: non modificare.
// Sorgenti: extensions/studio-design.ts, extensions/design/, src/lib/design/,
// vendor/openpaper-core/ (OpenPaper, MIT: vedi THIRD-PARTY-NOTICES.md).`;

/** Il bundle come testo, senza scriverlo. */
export async function buildDesignExtension() {
	const result = await esbuild.build({
		entryPoints: [join(ROOT, 'extensions', 'studio-design.ts')],
		bundle: true,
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
