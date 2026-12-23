#!/usr/bin/env node
// Bump di versione allineato sui quattro file che la contengono + chiusura della
// sezione [Unreleased] del changelog. Non committa e non tagga: stampa i
// comandi git da eseguire, la decisione resta all'utente.
//
//   npm run release -- 0.1.1     bump + chiude [Unreleased] (con validazione preliminare)
//   npm run release -- --notes   stampa le note dell'ultima versione rilasciata
//   npm run release -- --check   valida l'allineamento delle versioni nei 4 file
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Il changelog vive in due lingue allineate: stessi heading di versione, stesso
 * ordine. Il rilascio le chiude insieme, cosi' le note pubblicate non restano
 * indietro di una versione in una delle due.
 */
export const CHANGELOG_FILES = [
	{ locale: 'it', path: 'CHANGELOG.md' },
	{ locale: 'en', path: 'CHANGELOG.en.md' }
];

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const write = (rel, text) => writeFileSync(join(ROOT, rel), text);

export const VERSION_FILES = [
	'package.json',
	'src-tauri/tauri.conf.json',
	'src-tauri/Cargo.toml',
	'src-tauri/Cargo.lock'
];

/** Estrae le versioni correnti dichiarate nei quattro file di configurazione. */
export function getVersions(root = ROOT) {
	const readFile = (rel) => readFileSync(join(root, rel), 'utf8');
	let pkgVersion = null;
	try {
		pkgVersion = JSON.parse(readFile('package.json')).version ?? null;
	} catch {}

	let tauriVersion = null;
	try {
		tauriVersion = JSON.parse(readFile('src-tauri/tauri.conf.json')).version ?? null;
	} catch {}

	let cargoTomlVersion = null;
	try {
		const m = readFile('src-tauri/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m);
		cargoTomlVersion = m ? m[1] : null;
	} catch {}

	let cargoLockVersion = null;
	try {
		const m = readFile('src-tauri/Cargo.lock').match(
			/(?:name = "omp-studio-app"\s*[\r\n]+version = )"([^"]+)"/
		);
		cargoLockVersion = m ? m[1] : null;
	} catch {}

	return {
		'package.json': pkgVersion,
		'src-tauri/tauri.conf.json': tauriVersion,
		'src-tauri/Cargo.toml': cargoTomlVersion,
		'src-tauri/Cargo.lock': cargoLockVersion
	};
}

/**
 * Valida che tutti i 4 file abbiano la stessa versione.
 * Restituisce { ok: boolean, version?: string, versions: Record<string, string|null>, error?: string }.
 */
export function checkVersionAlignment({ silent = false, versions = null } = {}) {
	const resolvedVersions = versions ?? getVersions();
	const entries = Object.entries(resolvedVersions);

	const missing = entries.filter(([, v]) => !v);
	if (missing.length > 0) {
		const msg = `Impossibile determinare la versione nei seguenti file: ${missing.map(([f]) => f).join(', ')}`;
		if (!silent) console.error(`Errore: ${msg}`);
		return { ok: false, error: msg, versions: resolvedVersions };
	}

	const distinct = Array.from(new Set(Object.values(resolvedVersions)));
	if (distinct.length > 1) {
		const details = entries.map(([f, v]) => `  ${f}: ${v ?? '(non trovata)'}`).join('\n');
		const msg = `Disallineamento versioni rilevato tra i file di configurazione:\n${details}`;
		if (!silent) {
			console.error(`Errore: ${msg}`);
			console.error('Tutti i 4 file devono avere esattamente la stessa versione prima di procedere.');
		}
		return { ok: false, error: msg, versions: resolvedVersions, distinct };
	}

	const currentVersion = distinct[0];
	if (!silent) {
		console.log(`Versioni allineate (${currentVersion}):`);
		for (const [f, v] of entries) {
			console.log(`  ${f}: ${v}`);
		}
	}
	return { ok: true, version: currentVersion, versions: resolvedVersions };
}

/** Estrae il corpo di una sezione `## [x.y.z] ...` dal changelog. */
function section(changelog, heading) {
	const lines = changelog.split(/\r?\n/);
	const start = lines.findIndex((l) => l.startsWith(`## [${heading}]`));
	if (start === -1) return null;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((l) => l.startsWith('## '));
	return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/**
 * Limite di GitHub per il corpo di una release, in caratteri: oltre,
 * `gh release create` fallisce dopo che tag e installer sono gia' pronti.
 */
export const RELEASE_NOTES_LIMIT = 125_000;

function formatBilingualNotes(itBody, enBody) {
	return `## Italiano\n\n${itBody}\n\n## English\n\n${enBody}`;
}

/**
 * Aree di Studio usate dalla finestra Novita' (AGG-005), nelle due lingue.
 * Ogni voce non ancora rilasciata comincia con `**Area: Titolo** — `.
 */
export const CHANGELOG_AREAS = {
	Chat: 'Chat',
	Composer: 'Composer',
	Domande: 'Questions',
	Editor: 'Editor',
	Git: 'Git',
	Coda: 'Queue',
	Companion: 'Companion',
	Notifiche: 'Notifications',
	Remote: 'Remote',
	Macchine: 'Machines',
	Agenti: 'Agents',
	Laboratorio: 'Lab',
	Design: 'Design',
	Modelli: 'Models',
	Progetti: 'Projects',
	Prestazioni: 'Performance',
	Impostazioni: 'Settings',
	Aggiornamenti: 'Updates'
};

/** Voci senza area nota, o con aree diverse fra le due lingue. */
export function changelogAreaErrors(itBody, enBody) {
	const areas = (body) =>
		body.split(/\r?\n/)
			.filter((line) => line.startsWith('- '))
			.map((line) => ({ line, area: /^- \*\*([^:*]+): [^*]+\*\* — \S/.exec(line)?.[1] }));
	const errors = [];
	const [it, en] = [areas(itBody), areas(enBody)];
	const known = { 'CHANGELOG.md': Object.keys(CHANGELOG_AREAS), 'CHANGELOG.en.md': Object.values(CHANGELOG_AREAS) };
	for (const [file, entries] of [['CHANGELOG.md', it], ['CHANGELOG.en.md', en]]) {
		for (const { line, area } of entries) {
			if (!known[file].includes(area)) {
				errors.push(`${file}: voce senza «**Area: Titolo** — » valida: ${line.slice(0, 80)}`);
			}
		}
	}
	if (errors.length > 0) return errors;
	it.forEach(({ area, line }, index) => {
		if (en[index] && CHANGELOG_AREAS[area] !== en[index].area) {
			errors.push(`area diversa fra IT ed EN: ${line.slice(0, 80)}`);
		}
	});
	return errors;
}

/**
 * Problemi che impediscono di pubblicare una sezione nelle due lingue:
 * categorie `###` ripetute finirebbero doppie nelle note pubblicate,
 * categorie o conteggi diversi fra IT ed EN vogliono dire una traduzione
 * mancante, e note oltre il limite di GitHub fermerebbero la release.
 */
export function changelogStructureErrors(itBody, enBody) {
	const shape = (body) => {
		const categories = [];
		for (const line of body.split(/\r?\n/)) {
			if (line.startsWith('### ')) categories.push({ name: line.slice(4).trim(), entries: 0 });
			else if (line.startsWith('- ') && categories.length) categories[categories.length - 1].entries++;
		}
		return categories;
	};
	const errors = [];
	const byLocale = [['CHANGELOG.md', shape(itBody)], ['CHANGELOG.en.md', shape(enBody)]];
	for (const [file, categories] of byLocale) {
		const seen = new Set();
		for (const { name } of categories) {
			if (seen.has(name)) errors.push(`${file}: categoria «${name}» ripetuta`);
			seen.add(name);
		}
	}
	const [it, en] = byLocale.map(([, categories]) => categories);
	const describe = (categories) => categories.map((c) => `${c.name}(${c.entries})`).join(', ');
	if (describe(it) !== describe(en)) {
		errors.push(`categorie o voci diverse fra IT [${describe(it)}] ed EN [${describe(en)}]`);
	}
	// `length` conta unita' UTF-16, mai meno dei caratteri contati da GitHub.
	const length = formatBilingualNotes(itBody, enBody).length;
	if (length > RELEASE_NOTES_LIMIT) {
		errors.push(`note bilingui di ${length} caratteri: GitHub ne accetta al massimo ${RELEASE_NOTES_LIMIT}`);
	}
	return errors;
}

/** Note di una versione in entrambe le lingue, gia' impaginate per il tag git. */
export function bilingualNotes(version) {
	const [itBody, enBody] = CHANGELOG_FILES.map(({ path }) => section(read(path), version));
	if (!itBody || !enBody) return null;
	return formatBilingualNotes(itBody, enBody);
}

function latestVersion(changelog) {
	const m = changelog.match(/^## \[(\d+\.\d+\.\d+)\]/m);
	return m ? m[1] : null;
}

export function runCli(argv = process.argv.slice(2)) {
	const skipCommandCheck = argv.includes('--skip-command-check');
	const skipSetupFlowCheck = argv.includes('--skip-setup-flow-check');
	const cleanArgv = argv.filter(
		(a) => a !== '--skip-command-check' && a !== '--skip-setup-flow-check'
	);
	const arg = cleanArgv[0];

	if (arg === '--help' || arg === '-h') {
		console.log(
			'Uso: npm run release -- <major.minor.patch> [--skip-command-check] [--skip-setup-flow-check] | --notes [versione] | --check'
		);
		process.exit(0);
	}
	if (arg === '--check' || arg === '-c' || arg === '--verify') {
		const result = checkVersionAlignment();
		process.exit(result.ok ? 0 : 1);
	}
	if (arg === '--notes' || arg === '-n') {
		const version = cleanArgv[1] ?? latestVersion(read('CHANGELOG.md'));
		const notes = version && bilingualNotes(version);
		if (!notes) {
			console.error(
				`Nessuna sezione per la versione ${version ?? '(nessuna)'} in CHANGELOG.md e CHANGELOG.en.md`
			);
			process.exit(1);
		}
		console.log(notes);
		process.exit(0);
	}

	if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(arg ?? '')) {
		console.error(
			'Uso: npm run release -- <major.minor.patch> [--skip-command-check] [--skip-setup-flow-check] | --notes [versione] | --check'
		);
		process.exit(1);
	}
	const version = arg;

	// Gate preliminare: allineamento dei comandi omp con il catalogo di Studio
	if (skipCommandCheck) {
		console.warn('\nATTENZIONE: verifica allineamento comandi omp saltata (--skip-command-check).');
	} else {
		console.log('Verifico l\'allineamento dei comandi omp con il catalogo...');
		const cmdCheck = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', join(ROOT, 'scripts', 'check-commands.mjs')], {
			cwd: ROOT,
			stdio: 'inherit'
		});
		if (cmdCheck.status !== 0) {
			console.error('\nRelease interrotta: il catalogo dei comandi non e\' allineato a omp.');
			console.error('Consulta docs/COMMANDS.md per la procedura di aggiornamento.');
			console.error('Per forzare la release in emergenza: --skip-command-check\n');
			process.exit(1);
		}
	}

	// Gate impronta del setup grafico di omp (SET-043): un setup upstream cambiato
	// rende obsoleta la copia in Studio, quindi blocca il bump come il catalogo.
	if (skipSetupFlowCheck) {
		console.warn('\nATTENZIONE: verifica impronta setup di omp saltata (--skip-setup-flow-check).');
	} else {
		console.log('Verifico l\'impronta del setup grafico di omp...');
		const setupCheck = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-setup-flow.mjs')], {
			cwd: ROOT,
			stdio: 'inherit'
		});
		if (setupCheck.status !== 0) {
			console.error('\nRelease interrotta: il setup grafico di omp e\' cambiato rispetto alla copia di Studio.');
			console.error('Consulta docs/COMMANDS.md § 6 per la procedura di aggiornamento.');
			console.error('Per forzare la release in emergenza: --skip-setup-flow-check\n');
			process.exit(1);
		}
	}

	// Gate icone: import diretti dal pacchetto Lucide o registro rotto bloccano il rilascio.
	console.log('Verifico il registro icone...');
	const iconCheck = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-icons.mjs'), '--strict'], {
		cwd: ROOT,
		stdio: 'inherit'
	});
	if (iconCheck.status !== 0) {
		console.error('\nRelease interrotta: violazioni del registro icone (src/lib/icons.ts).');
		process.exit(1);
	}
// Validazione preliminare fondamentale: i 4 file devono essere allineati prima del bump!
const preCheck = checkVersionAlignment({ silent: false });
if (!preCheck.ok) {
	console.error('Bump interrotto: i 4 file di versione non sono allineati. Risolvere la discrepanza prima di rilasciare.');
	process.exit(1);
}

// Gate pre-release: esegui gli smoke test contro le regressioni critiche
console.log('Esecuzione gate smoke test pre-release...');
const smokeCheck = spawnSync(process.execPath, ['scripts/run-smoke-tests.mjs'], {
	cwd: ROOT,
	stdio: 'inherit'
});
if (smokeCheck.status !== 0) {
	console.error('Bump interrotto: gli smoke test hanno fallito. Risolvere le regressioni prima del rilascio.');
	process.exit(1);
}

// Entrambi i changelog devono avere qualcosa da chiudere e non contenere gia' la versione:
// pubblicare note solo in una lingua e' peggio che non pubblicarle.
const pendingByFile = new Map();
for (const { path } of CHANGELOG_FILES) {
	const changelog = read(path);
	if (section(changelog, version) !== null) {
		console.error(`La versione ${version} è già presente in ${path}`);
		process.exit(1);
	}
	const pendingSection = section(changelog, 'Unreleased');
	if (!pendingSection) {
		console.error(`[Unreleased] è vuota in ${path}: nulla da rilasciare. Annota prima le modifiche.`);
		process.exit(1);
	}
	pendingByFile.set(path, pendingSection);
}
const pending = pendingByFile.get('CHANGELOG.md');
const structureErrors = [
	...changelogStructureErrors(pending, pendingByFile.get('CHANGELOG.en.md')),
	...changelogAreaErrors(pending, pendingByFile.get('CHANGELOG.en.md'))
];
if (structureErrors.length) {
	console.error('[Unreleased] non è pronta per le note di rilascio:');
	for (const error of structureErrors) console.error(`  - ${error}`);
	process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);

// I quattro file che devono restare allineati. Le sostituzioni sono ancorate per
// non toccare le versioni delle dipendenze in Cargo.toml / Cargo.lock.
const bumps = [
	['package.json', /("version":\s*)"[^"]+"/, `$1"${version}"`],
	['src-tauri/tauri.conf.json', /("version":\s*)"[^"]+"/, `$1"${version}"`],
	['src-tauri/Cargo.toml', /^(version\s*=\s*)"[^"]+"/m, `$1"${version}"`],
	[
		'src-tauri/Cargo.lock',
		/(name = "omp-studio-app"\s*[\r\n]+version = )"[^"]+"/,
		`$1"${version}"`
	],
	// Tollerante al fine riga: un CHANGELOG in CRLF non deve far fallire la
	// sostituzione in silenzio.
	...CHANGELOG_FILES.map(({ path }) => [
		path,
		/## \[Unreleased\][\s\S]*?(?=\r?\n## \[)/,
		`## [Unreleased]\n\n## [${version}] - ${today}\n\n${pendingByFile.get(path)}`
	])
];

// Prima si valida tutto, poi si scrive: un fallimento a metà lascerebbe le
// versioni disallineate tra i file.
const edits = bumps.map(([rel, pattern, replacement]) => {
	const before = read(rel);
	const after = before.replace(pattern, replacement);
	if (after === before) {
		console.error(`Sostituzione non applicabile in ${rel} (versione assente o già ${version}?)`);
		process.exit(1);
	}
	return [rel, after];
});
for (const [rel, content] of edits) {
	write(rel, content);
	const isChangelog = CHANGELOG_FILES.some((file) => file.path === rel);
	console.log(`  ${rel} -> ${isChangelog ? `sezione [${version}] - ${today}` : version}`);
}

// Verifica di coerenza finale: controlla che tutti i file siano allineati alla nuova versione
const postCheck = checkVersionAlignment({ silent: true });
if (!postCheck.ok || postCheck.version !== version) {
	console.error(`Errore di coerenza: dopo la scrittura, le versioni non risultano allineate alla versione target ${version}.`);
	process.exit(1);
}

console.log(`
Note di release:
${pending.split('\n').map((l) => `  ${l}`).join('\n')}

Comandi da eseguire:
  { echo v${version}; echo; node scripts/release.mjs --notes; } > .release-notes.md
  git add package.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json CHANGELOG.md CHANGELOG.en.md
  git commit -m "release: v${version}"
  git tag -a v${version} --cleanup=verbatim -F .release-notes.md
  git push --follow-tags

Il push del tag avvia .github/workflows/release.yml: la release viene pubblicata
solo dopo la compilazione di tutti gli installer (Windows x64 .exe, macOS .dmg,
Linux .deb e .AppImage).
--cleanup=verbatim e' necessario: senza, git toglie dal messaggio del tag le
righe che iniziano con '#', cioe' tutti i titoli delle note.`);
}

const isDirectExecution =
	Boolean(process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)));

if (isDirectExecution) {
	runCli();
}
