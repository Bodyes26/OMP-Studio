#!/usr/bin/env node
/**
 * Aggiornamento del nucleo di OpenPaper copiato in `vendor/openpaper-core/`.
 *
 * Il nucleo non si modifica mai a mano: gli adattamenti di Studio vivono in
 * `src/lib/design/`. Questo script confronta la copia con un clone di
 * OpenPaper e, su richiesta, la sostituisce con una revisione piu' recente.
 *
 *   node scripts/openpaper-sync.mjs [clone] [--to <rev>] [--apply] [--force]
 *
 * - `clone`: cartella di un clone di https://github.com/arshit09/OpenPaper
 *   (predefinita `ricerca/OpenPaper`). Lo script non esegue `git fetch`: il
 *   clone si aggiorna prima, a mano, cosi' la revisione confrontata e' quella
 *   che si e' scelto di guardare.
 * - `--to`: revisione di arrivo (predefinita `HEAD` del clone).
 * - senza `--apply`: prova a secco. Mostra i commit e i file di
 *   `packages/core` cambiati dal commit fissato in UPSTREAM.md, il diffstat,
 *   le dipendenze da allineare e se la copia locale e' stata toccata a mano.
 * - `--apply`: sostituisce la copia con `packages/core` alla revisione di
 *   arrivo, copia la LICENSE e riscrive UPSTREAM.md. Rifiuta se la copia e'
 *   stata modificata a mano, salvo `--force`. Le dipendenze non si toccano:
 *   lo script stampa il comando `bun add` da eseguire.
 * - Prima copia: senza UPSTREAM.md serve `--apply` (con `--to` se non HEAD).
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor', 'openpaper-core');
const UPSTREAM = join(VENDOR, 'UPSTREAM.md');
const REPO_URL = 'https://github.com/arshit09/OpenPaper';
const CORE = 'packages/core';
/** File della copia che non vengono da `packages/core`. */
const OWN_FILES = new Set(['UPSTREAM.md', 'LICENSE']);

function parseArgs(argv) {
	const out = { clone: join(ROOT, 'ricerca', 'OpenPaper'), to: 'HEAD', apply: false, force: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--apply') out.apply = true;
		else if (a === '--force') out.force = true;
		else if (a === '--to') out.to = argv[++i] ?? '';
		else if (a.startsWith('--to=')) out.to = a.slice(5);
		else if (a.startsWith('-')) throw new Error(`Opzione sconosciuta: ${a}`);
		else out.clone = resolve(a);
	}
	if (!out.to) throw new Error('--to richiede una revisione');
	return out;
}

const git = (clone, args, opts = {}) =>
	execFileSync('git', ['-c', 'core.quotepath=false', '-C', clone, ...args], {
		encoding: opts.encoding ?? 'utf8',
		maxBuffer: 64 << 20,
		// stderr finisce nel messaggio dell'errore, non sulla console a ogni prova fallita (hasCommit).
		stdio: ['ignore', 'pipe', 'pipe']
	});

/** Commit fissato nell'intestazione di UPSTREAM.md (null alla prima copia). */
function pinnedCommit() {
	if (!existsSync(UPSTREAM)) return null;
	const m = /^commit:\s*([0-9a-f]{40})\s*$/m.exec(readFileSync(UPSTREAM, 'utf8'));
	if (!m) throw new Error(`${relative(ROOT, UPSTREAM)} non contiene la riga "commit: <sha>"`);
	return m[1];
}

function hasCommit(clone, rev) {
	try {
		git(clone, ['cat-file', '-e', `${rev}^{commit}`]);
		return true;
	} catch {
		return false;
	}
}

function listFiles(dir) {
	const out = [];
	const walk = (d) => {
		for (const e of readdirSync(d, { withFileTypes: true })) {
			const p = join(d, e.name);
			if (e.isDirectory()) walk(p);
			else out.push(relative(dir, p).split(sep).join('/'));
		}
	};
	if (existsSync(dir)) walk(dir);
	return out.sort();
}

/** `packages/core` alla revisione data, estratto in una cartella temporanea. */
function extractCore(clone, rev) {
	const tmp = mkdtempSync(join(tmpdir(), 'openpaper-core-'));
	const tar = git(clone, ['archive', '--format=tar', rev, CORE], { encoding: 'buffer' });
	execFileSync('tar', ['-x', '-C', tmp], { input: tar });
	return { tmp, dir: join(tmp, ...CORE.split('/')) };
}

/** File della copia diversi da `packages/core` al commit fissato: modifiche a mano. */
function localEdits(clone, pinned) {
	const { tmp, dir } = extractCore(clone, pinned);
	try {
		const upstream = new Set(listFiles(dir));
		const local = listFiles(VENDOR).filter((f) => !OWN_FILES.has(f));
		const edits = [];
		for (const f of local) {
			if (!upstream.has(f)) edits.push(`+ ${f} (non esiste upstream)`);
			else if (!readFileSync(join(VENDOR, f)).equals(readFileSync(join(dir, f)))) edits.push(`M ${f}`);
		}
		for (const f of upstream) if (!local.includes(f)) edits.push(`- ${f} (mancante nella copia)`);
		return edits;
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

/** Dipendenze di `packages/core` alla revisione data, confrontate con package.json di Studio. */
function dependencyPlan(clone, rev) {
	const core = JSON.parse(git(clone, ['show', `${rev}:${CORE}/package.json`]));
	const studio = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
	const have = { ...studio.dependencies, ...studio.devDependencies };
	const rows = [];
	for (const [section, deps] of [['dependencies', core.dependencies ?? {}], ['devDependencies', core.devDependencies ?? {}]]) {
		for (const [name, version] of Object.entries(deps)) {
			// zod e' dichiarato ma nessun sorgente del nucleo lo importa: in Studio lo fornisce omp (pi.zod).
			if (name === 'zod') continue;
			if (have[name] !== version) rows.push({ section, name, version, current: have[name] ?? null });
		}
	}
	return rows;
}

function countLines(dir, files) {
	let lines = 0;
	for (const f of files) lines += readFileSync(join(dir, f), 'utf8').split('\n').length - 1;
	return lines;
}

function upstreamMd({ commit, date, subject, files, lines, testFiles, testLines }) {
	return `# OpenPaper core — copia non modificata

<!-- Riga letta da scripts/openpaper-sync.mjs: non cambiarne il formato. -->
repo: ${REPO_URL}
commit: ${commit}
date: ${date}

- **Origine:** \`${CORE}/\` di [OpenPaper](${REPO_URL}) al commit
  [\`${commit.slice(0, 7)}\`](${REPO_URL}/commit/${commit}) del ${date.slice(0, 10)} («${subject}»).
- **Copiato:** l'intera cartella \`${CORE}/\` (${files} file, ${lines} righe, di cui ${testFiles} file di test
  per ${testLines} righe) e la \`LICENSE\` MIT della radice del repository. Nient'altro.
- **Licenza:** MIT, Copyright (c) 2026 OpenPaper contributors (vedi \`LICENSE\`).
  \`src/shaders/presets.generated.ts\` contiene valori di preset di Paper Shaders (Apache-2.0, Copyright 2026 Paper):
  vedi \`THIRD-PARTY-NOTICES.md\` di Studio.

## Regole

- Questa cartella **non si modifica a mano**. Gli adattamenti di Studio vivono in \`src/lib/design/\`.
- Si aggiorna solo con lo script, che prima mostra cosa cambia:

  \`\`\`
  git -C ricerca/OpenPaper pull
  node scripts/openpaper-sync.mjs ricerca/OpenPaper           # prova a secco
  node scripts/openpaper-sync.mjs ricerca/OpenPaper --apply   # sostituisce la copia e questo file
  \`\`\`

- I test di OpenPaper (\`*.test.ts\`, Vitest) restano nella copia per confronto ma non girano in Studio:
  le prove di Studio sul nucleo stanno in \`test/design-*.test.ts\`.
- \`tsconfig.json\` della copia estende \`../../tsconfig.base.json\` di OpenPaper e non si usa: il nucleo si
  compila con la configurazione di Studio.
`;
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	if (!existsSync(join(args.clone, '.git'))) throw new Error(`Nessun clone Git in ${args.clone}`);
	const to = git(args.clone, ['rev-parse', '--verify', `${args.to}^{commit}`]).trim();
	const pinned = pinnedCommit();
	const short = (h) => h.slice(0, 7);

	console.log(`Clone:    ${args.clone}`);
	console.log(`Fissato:  ${pinned ?? '(nessuna copia)'}`);
	console.log(`Arrivo:   ${to}${args.to !== to ? ` (${args.to})` : ''}`);

	let edits = [];
	// Il commit fissato puo' mancare nel clone (clone vecchio, o storia riscritta upstream):
	// senza, non si possono ne' controllare le modifiche a mano ne' mostrare il diff.
	const pinnedKnown = pinned !== null && hasCommit(args.clone, pinned);
	if (pinned && !pinnedKnown) {
		console.log(`\nIl commit fissato ${short(pinned)} non e' nel clone: esegui \`git -C ${args.clone} fetch\`.`);
		console.log('Senza, non si possono verificare modifiche a mano ne\' mostrare il diff; --apply richiede --force.');
	}
	if (pinnedKnown) {
		edits = localEdits(args.clone, pinned);
		console.log(`\nCopia locale rispetto a ${short(pinned)}: ${edits.length ? `${edits.length} differenze (modifiche a mano!)` : 'identica'}`);
		for (const e of edits) console.log(`  ${e}`);

		if (pinned === to) {
			console.log('\nNessun cambiamento: la copia e\' gia\' alla revisione di arrivo.');
		} else {
			const log = git(args.clone, ['log', '--oneline', '--no-decorate', `${pinned}..${to}`, '--', CORE]).trim();
			console.log(`\nCommit che toccano ${CORE} (${pinned.slice(0, 7)}..${short(to)}):`);
			console.log(log ? log.replace(/^/gm, '  ') : '  nessuno');
			const status = git(args.clone, ['diff', '--name-status', pinned, to, '--', CORE]).trim();
			console.log('\nFile cambiati:');
			console.log(status ? status.replace(/^/gm, '  ') : '  nessuno');
			const stat = git(args.clone, ['diff', '--stat=120', pinned, to, '--', CORE]).trim();
			if (stat) console.log(`\nDiffstat:\n${stat.replace(/^/gm, '  ')}`);
		}
	}

	const deps = dependencyPlan(args.clone, to);
	console.log(`\nDipendenze del nucleo a ${short(to)} rispetto a package.json di Studio: ${deps.length ? '' : 'allineate'}`);
	for (const d of deps) console.log(`  ${d.section}: ${d.name} ${d.current ?? '(assente)'} -> ${d.version}`);
	if (deps.length) {
		const prod = deps.filter((d) => d.section === 'dependencies').map((d) => `${d.name}@${d.version}`);
		const dev = deps.filter((d) => d.section === 'devDependencies').map((d) => `${d.name}@${d.version}`);
		if (prod.length) console.log(`  bun add --exact ${prod.join(' ')}`);
		if (dev.length) console.log(`  bun add --exact -d ${dev.join(' ')}`);
	}

	if (!args.apply) {
		console.log('\nProva a secco: nessun file cambiato. Aggiungi --apply per aggiornare la copia.');
		return;
	}
	if (edits.length && !args.force) {
		throw new Error('La copia locale e\' stata modificata a mano: sposta gli adattamenti in src/lib/design/ o usa --force.');
	}
	if (pinned && !pinnedKnown && !args.force) {
		throw new Error(`Commit fissato ${short(pinned)} assente nel clone: aggiorna il clone o usa --force.`);
	}

	const { tmp, dir } = extractCore(args.clone, to);
	try {
		rmSync(VENDOR, { recursive: true, force: true });
		mkdirSync(VENDOR, { recursive: true });
		cpSync(dir, VENDOR, { recursive: true });
		writeFileSync(join(VENDOR, 'LICENSE'), git(args.clone, ['show', `${to}:LICENSE`]));
		const files = listFiles(VENDOR).filter((f) => !OWN_FILES.has(f));
		const tests = files.filter((f) => f.endsWith('.test.ts'));
		const [date, subject] = git(args.clone, ['log', '-1', '--format=%cI%n%s', to]).trim().split('\n');
		writeFileSync(
			UPSTREAM,
			upstreamMd({
				commit: to,
				date,
				subject,
				files: files.length,
				lines: countLines(VENDOR, files),
				testFiles: tests.length,
				testLines: countLines(VENDOR, tests)
			})
		);
		console.log(`\nCopia aggiornata a ${short(to)}: ${files.length} file in ${relative(ROOT, VENDOR)}.`);
		if (statSync(UPSTREAM).isFile()) console.log(`Scritto ${relative(ROOT, UPSTREAM)}.`);
		if (deps.length) console.log('Ricorda di allineare le dipendenze con i comandi sopra, poi `npm run check` e `npm test -- --file design-roundtrip.test.ts`.');
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

try {
	main();
} catch (error) {
	console.error(`openpaper-sync: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
