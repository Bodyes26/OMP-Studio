#!/usr/bin/env node
/**
 * OMP Studio — la patch di tao arriva davvero da `vendor/tao`? (RV-U4)
 *
 * `src-tauri/Cargo.toml` ha `[patch.crates-io] tao = { path = "vendor/tao" }`:
 * il fork corregge un `Rc` non atomico che su Windows chiudeva Studio senza
 * messaggi (0xc0000374). Cargo applica la patch solo alla versione 0.35.3: se
 * un `cargo update` porta `tauri-runtime-wry` a chiedere tao >= 0.35.4, Cargo
 * lascia un avviso «Patch `tao v0.35.3` was not used» e il crash torna, senza
 * che nessun test se ne accorga.
 *
 * Qui si legge solo `cargo metadata` (niente compilazione): la voce `tao` del
 * grafo deve essere un pacchetto di percorso con manifest sotto `vendor/tao`.
 *
 * Opzioni:
 *   --manifest <path>  Manifest del pacchetto (default: src-tauri/Cargo.toml)
 *   --json             Esito in JSON, per integrazioni automatiche
 */

import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
	let manifest = join(ROOT, 'src-tauri', 'Cargo.toml');
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--json') {
			json = true;
		} else if (arg === '--manifest') {
			manifest = resolve(argv[++i] ?? '');
		} else if (arg.startsWith('--manifest=')) {
			manifest = resolve(arg.slice('--manifest='.length));
		} else if (arg === '--help' || arg === '-h') {
			console.log('Uso: node scripts/check-tao-patch.mjs [--manifest <Cargo.toml>] [--json]');
			process.exit(0);
		} else {
			console.error(`Opzione sconosciuta: ${arg}`);
			process.exit(2);
		}
	}
	return { manifest, json };
}

/** Esito del controllo su un grafo di `cargo metadata`. Puro, testabile. */
export function checkTaoSource(metadata, vendorDir) {
	const packages = Array.isArray(metadata?.packages) ? metadata.packages : [];
	const tao = packages.filter((pkg) => pkg?.name === 'tao');
	if (tao.length === 0) {
		return { ok: false, reason: 'tao non compare nel grafo delle dipendenze' };
	}
	// `resolve.nodes` conta solo le voci raggiungibili davvero: una voce
	// orfana nei `packages` non dimostra che il fork sia in uso.
	const reachable = new Set((metadata?.resolve?.nodes ?? []).map((node) => node.id));
	const used = tao.filter((pkg) => reachable.size === 0 || reachable.has(pkg.id));
	if (used.length === 0) {
		return { ok: false, reason: 'tao non e\' raggiungibile dalle dipendenze del pacchetto' };
	}
	const expected = vendorDir.endsWith(sep) ? vendorDir : vendorDir + sep;
	const outside = used.filter((pkg) => {
		if (pkg.source !== null && pkg.source !== undefined) return true;
		const manifest = typeof pkg.manifest_path === 'string' ? pkg.manifest_path : '';
		return !manifest.startsWith(expected);
	});
	if (outside.length > 0) {
		const where = outside
			.map((pkg) => `${pkg.version} da ${pkg.source ?? pkg.manifest_path ?? '(sconosciuto)'}`)
			.join(', ');
		return {
			ok: false,
			reason: `la patch [patch.crates-io] non e' in uso: tao arriva da ${where}, non da vendor/tao`
		};
	}
	const versions = [...new Set(used.map((pkg) => pkg.version))].join(', ');
	return { ok: true, reason: `tao ${versions} arriva da vendor/tao` };
}

function main() {
	const { manifest, json } = parseArgs(process.argv.slice(2));
	const vendorDir = join(dirname(manifest), 'vendor', 'tao');
	let metadata;
	try {
		const output = execFileSync(
			'cargo',
			['metadata', '--locked', '--format-version', '1', '--manifest-path', manifest],
			{ cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 128 * 1024 * 1024 }
		);
		metadata = JSON.parse(output);
	} catch (error) {
		const reason = `cargo metadata non eseguito: ${error?.message ?? error}`;
		if (json) console.log(JSON.stringify({ ok: false, reason }));
		else console.error(`[FAIL] ${reason}`);
		process.exit(1);
	}
	const result = checkTaoSource(metadata, vendorDir);
	if (json) {
		console.log(JSON.stringify(result));
	} else if (result.ok) {
		console.log(`[PASS] ${result.reason}`);
	} else {
		console.error(`[FAIL] ${result.reason}`);
		console.error('Aggiorna `vendor/tao` alla versione richiesta e la patch in src-tauri/Cargo.toml, oppure togli la patch se non serve piu\'.');
	}
	process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main();
}
