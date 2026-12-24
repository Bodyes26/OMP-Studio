/**
 * Diario di progetto (Gate R41): estensione `studio-docs`, manifest,
 * scrittura del diario con le fonti, protezione delle righe scritte a mano,
 * spostamento fuori da git e riga nel prompt solo dove il diario e' attivo.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import studioDocsExtension, {
	PROMPT_LINE,
	appendDiary,
	commitDiary,
	defaultManifest,
	detectExistingMappings,
	dirtyJournalFiles,
	initProject,
	initPrompt,
	isJournalActive,
	loadManifest,
	loadState,
	normalizeSource,
	resolveProjectRoot,
	runProjectDocs,
	saveState,
	searchDocs,
	splitSections,
	switchStorage,
	updateDoc,
	withSource
} from '../extensions/studio-docs.ts';

process.env.OMP_STUDIO_LOCALE = 'it';

const NOW = new Date(2026, 9, 8, 15, 30);
const LATER = new Date(2026, 9, 9, 9, 0);

let root: string;
let mockAgentDir: string;
let originalAgentDir: string | undefined;

function canonicalPath(p: string): string {
	const real = realpathSync.native(p).replace(/\\/g, '/').replace(/\/+$/, '');
	return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * Configurazione Git isolata per i test: il repository e' temporaneo, ma git
 * legge comunque `~/.gitconfig`. Un'identita' globale, un `commit.gpgsign` o un
 * `core.hooksPath` ereditato cambierebbero l'esito di questi test (che devono
 * poter verificare l'esito dei commit dell'estensione).
 */
const GIT_ISOLATION: Record<string, string> = {
	// Percorso inesistente: git ignora un file globale mancante, mentre `/dev/null`
	// non esiste su Windows.
	GIT_CONFIG_GLOBAL: join(tmpdir(), 'omp-studio-test-gitconfig-none'),
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_AUTHOR_NAME: 't',
	GIT_AUTHOR_EMAIL: 't@t',
	GIT_COMMITTER_NAME: 't',
	GIT_COMMITTER_EMAIL: 't@t'
};

const GIT_ENV: NodeJS.ProcessEnv = { ...process.env, ...GIT_ISOLATION };

const savedGitEnv = new Map<string, string | undefined>();

function isolateGitEnvironment(): void {
	for (const [key, value] of Object.entries(GIT_ISOLATION)) {
		savedGitEnv.set(key, process.env[key]);
		process.env[key] = value;
	}
}

function restoreGitEnvironment(): void {
	for (const [key, value] of savedGitEnv) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	savedGitEnv.clear();
}

function write(rel: string, text: string) {
	mkdirSync(join(root, rel, '..'), { recursive: true });
	writeFileSync(join(root, rel), text);
}

function read(rel: string): string {
	return readFileSync(join(root, rel), 'utf8');
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'omp-studio-docs-'));
	mockAgentDir = mkdtempSync(join(tmpdir(), 'omp-agent-fixture-'));
	originalAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = mockAgentDir;
	// Anche l'estensione invoca git (`gitOut` legge `process.env`): senza
	// questo isolamento un `.gitconfig` globale deciderebbe l'esito dei commit.
	isolateGitEnvironment();
});

afterEach(() => {
	try {
		rmSync(root, { recursive: true, force: true });
	} finally {
		try {
			rmSync(mockAgentDir, { recursive: true, force: true });
		} finally {
			if (originalAgentDir === undefined) {
				delete process.env.PI_CODING_AGENT_DIR;
			} else {
				process.env.PI_CODING_AGENT_DIR = originalAgentDir;
			}
			restoreGitEnvironment();
		}
	}
});

describe('Diario: manifest e inizializzazione', () => {
	it('senza manifest ne\' cartelle il diario non e\' attivo', () => {
		assert.equal(loadManifest(root).source, 'none');
		assert.equal(isJournalActive(root), false);
	});

	it('riconosce un diario avviato dalle cartelle di default anche senza manifest', () => {
		write('docs/diario/2026-10.md', '# Diario 2026-10\n');
		const { manifest, source } = loadManifest(root);
		assert.equal(source, 'detected');
		assert.equal(manifest.storage, 'repo');
		assert.equal(manifest.docs.scopo, 'docs/progetto/scopo.md');
	});

	it('init mappa i documenti esistenti, crea gli altri e il mese corrente', () => {
		write('docs/PRODUCT.md', '# Prodotto\n');
		write('docs/DECISIONS.md', '# Decisioni\n');
		assert.deepEqual(detectExistingMappings(root), { scopo: 'docs/PRODUCT.md', decisioni: 'docs/DECISIONS.md' });
		const init = initProject(root, 'repo', NOW);
		assert.equal(init.manifest.docs.scopo, 'docs/PRODUCT.md');
		assert.equal(init.manifest.docs.decisioni, 'docs/DECISIONS.md');
		assert.deepEqual(init.created.sort(), [
			'docs/diario/2026-10.md',
			'docs/progetto/domande-aperte.md',
			'docs/progetto/storia.md',
			'docs/progetto/uso.md'
		]);
		assert.equal(read('docs/PRODUCT.md'), '# Prodotto\n', 'il documento dell\'utente non si tocca');
		assert.match(read('.omp/.gitignore'), /progetto-stato\.json/);
		assert.doesNotMatch(read('.omp/.gitignore'), /progetto\//);
		const manifest = JSON.parse(read('.omp/progetto.json'));
		assert.equal(manifest.storage, 'repo');
		assert.equal(manifest.initializedAt, '2026-10-08');
		// Idempotente
		assert.deepEqual(initProject(root, 'repo', NOW).created, []);
	});

	it('init locale mette tutto in .omp/progetto e lo esclude da git', () => {
		const init = initProject(root, 'local', NOW);
		assert.equal(init.manifest.diaryDir, '.omp/progetto/diario');
		assert.ok(existsSync(join(root, '.omp/progetto/scopo.md')));
		const ignore = read('.omp/.gitignore');
		assert.match(ignore, /^progetto\/$/m);
		assert.match(ignore, /^progetto\.json$/m);
	});
});

describe('Diario: voci con fonte', () => {
	it('aggiunge punti elenco sotto il giorno, con la fonte su ogni riga', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		appendDiary(root, manifest, 'Aggiunto heads-up\n- Deciso: una frase sola', 'sessione 5b90c1a2', NOW);
		appendDiary(root, manifest, 'Corretto il test [commit 41aa0d1]', 'sessione 5b90c1a2', NOW);
		appendDiary(root, manifest, 'Nuovo giorno', 'commit abcdef1', LATER);
		const text = read('docs/diario/2026-10.md');
		assert.equal(
			text,
			[
				'# Diario 2026-10',
				'',
				'## 2026-10-08',
				'- Aggiunto heads-up [sessione 5b90c1a2]',
				'- Deciso: una frase sola [sessione 5b90c1a2]',
				'- Corretto il test [commit 41aa0d1]',
				'',
				'## 2026-10-09',
				'- Nuovo giorno [commit abcdef1]',
				''
			].join('\n')
		);
	});

	it('normalizza le fonti', () => {
		assert.equal(normalizeSource(undefined, '5b90c1a2-dead-beef'), 'sessione 5b90c1a2');
		assert.equal(normalizeSource('commit 41aa0d1ffee', undefined), 'commit 41aa0d1');
		assert.equal(normalizeSource('41aa0d1ffee', undefined), 'commit 41aa0d1');
		assert.equal(normalizeSource('[session abcdef123456]', undefined), 'sessione abcdef12');
		assert.equal(withSource('riga [commit 1234567]', 'sessione x'), 'riga [commit 1234567]');
	});
});

describe('Diario: documenti e righe scritte a mano', () => {
	it('add_section, append e replace_section su una sezione dell\'agente', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		const state = loadState(root);
		let out = updateDoc(root, manifest, { role: 'decisioni', mode: 'add_section', section: 'Formato heads-up', text: 'Una frase sola.', source: 'sessione aaaa1111' }, state);
		assert.ok(out.ok, out.message);
		out = updateDoc(root, manifest, { role: 'decisioni', mode: 'append', section: 'Formato heads-up', text: 'Niente elenchi.', source: 'sessione aaaa1111' }, state);
		assert.ok(out.ok, out.message);
		out = updateDoc(root, manifest, { role: 'decisioni', mode: 'replace_section', section: 'Formato heads-up', text: 'Una frase, solo se serve.', source: 'commit 1234567' }, state);
		assert.ok(out.ok, out.message);
		const text = read('docs/progetto/decisioni.md');
		assert.match(text, /## Formato heads-up\n\nUna frase, solo se serve\. \[commit 1234567\]\n/);
		assert.doesNotMatch(text, /Niente elenchi/);
	});

	it('non riscrive una sezione modificata a mano, salvo conferma (force)', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		const state = loadState(root);
		updateDoc(root, manifest, { role: 'uso', mode: 'add_section', section: 'Avvio', text: 'Si apre dal menu.', source: 'sessione a' }, state);
		saveState(root, state);
		// L'utente modifica la riga a mano
		const path = 'docs/progetto/uso.md';
		write(path, read(path).replace('Si apre dal menu.', 'Si apre dal menu o con Ctrl+K.'));
		const reloaded = loadState(root);
		const refused = updateDoc(root, manifest, { role: 'uso', mode: 'replace_section', section: 'Avvio', text: 'Si apre dalla barra.', source: 'sessione b' }, reloaded);
		assert.equal(refused.ok, false);
		assert.match(refused.message, /modificato a mano/);
		assert.match(refused.current ?? '', /Ctrl\+K/);
		assert.match(read(path), /Ctrl\+K/, 'il file resta com\'era');
		// append e' sempre ammesso, ma non adotta la sezione dell'utente
		const appended = updateDoc(root, manifest, { role: 'uso', mode: 'append', section: 'Avvio', text: 'Anche dalla companion.', source: 'sessione b' }, reloaded);
		assert.ok(appended.ok);
		assert.equal(updateDoc(root, manifest, { role: 'uso', mode: 'replace_section', section: 'Avvio', text: 'x', source: 'sessione b' }, reloaded).ok, false);
		const forced = updateDoc(root, manifest, { role: 'uso', mode: 'replace_section', section: 'Avvio', text: 'Si apre dalla barra.', source: 'sessione b', force: true }, reloaded);
		assert.ok(forced.ok);
		assert.doesNotMatch(read(path), /Ctrl\+K/);
	});

	it('un documento preesistente dell\'utente e\' protetto fin da subito', () => {
		write('docs/DECISIONS.md', '# Decisioni\n\n## Gate R1\n\nTesto scritto da Maurizio.\n');
		const manifest = initProject(root, 'repo', NOW).manifest;
		const state = loadState(root);
		const out = updateDoc(root, manifest, { role: 'decisioni', mode: 'replace_section', section: 'Gate R1', text: 'altro', source: 'sessione c' }, state);
		assert.equal(out.ok, false);
	});

	it('il segnaposto dello scheletro si puo\' sostituire', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		const out = updateDoc(root, manifest, { role: 'storia', mode: 'replace_section', section: 'Storia', text: 'Nato a ottobre 2026.', source: 'sessione d' }, loadState(root));
		assert.ok(out.ok, out.message);
		assert.equal(read('docs/progetto/storia.md'), '# Storia\n\nNato a ottobre 2026. [sessione d]\n');
	});

	it('splitSections ignora i titoli dentro i blocchi di codice', () => {
		const sections = splitSections(['# A', '```', '# non titolo', '```', '## B', 'x']);
		assert.deepEqual(
			sections.map((s) => s.heading),
			['A', 'B']
		);
	});

	it('cerca nei documenti e nel diario', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		appendDiary(root, manifest, 'Scelto SQLite per lo storico', 'sessione e', NOW);
		const hits = searchDocs(root, manifest, 'perché sqlite?');
		assert.equal(hits.length, 1);
		assert.equal(hits[0].rel, 'docs/diario/2026-10.md');
		assert.equal(hits[0].section, '2026-10-08');
	});
});

describe('Decisioni: ricerca, nomi e validita\'', () => {
	const run = (params: Parameters<typeof runProjectDocs>[1], now = NOW) => runProjectDocs(root, params, 'abcdef12-0000', now);

	it('trova una decisione che sta solo nei registri fuori dal diario (DEC-001)', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		write('docs/requisiti/coda.md', '# Coda\n\n| COD-001 | Riordino manuale con trascinamento |\n');
		write('docs/altro.md', '# Altro\n\nRiordino manuale con trascinamento\n');
		const hits = searchDocs(root, manifest, 'riordino trascinamento');
		assert.deepEqual(hits.map((h) => `${h.rel}:${h.line}`), ['docs/requisiti/coda.md:3']);
	});

	it('una riga con una sola parola su quattro non e\' un risultato', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		appendDiary(root, manifest, 'Riordino degli appunti', 'sessione e', NOW);
		assert.equal(searchDocs(root, manifest, 'riordino manuale coda trascinamento').length, 0);
	});

	it('cerca anche col nome precedente, nei due sensi, e dice quale (DEC-002)', async () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		appendDiary(root, manifest, 'Il worktree si chiude da solo', 'sessione e', NOW);
		appendDiary(root, manifest, 'Nuovo planet nel cielo', 'sessione e', NOW);
		await run({ action: 'names', query: 'Corsia', text: 'worktree, lane' });
		await run({ action: 'names', query: 'corsia', text: 'Lane, ramo di lavoro' });
		assert.match(read('docs/progetto/nomi.md'), /^- Corsia: worktree, lane, ramo di lavoro$/m);
		const hits = searchDocs(root, manifest, 'corsia');
		assert.equal(hits.length, 1, '«lane» non vale dentro «planet»');
		assert.equal(hits[0].via, 'worktree');
		assert.equal(searchDocs(root, manifest, 'worktree')[0].via, undefined);
		appendDiary(root, manifest, 'La corsia resta aperta', 'sessione e', NOW);
		assert.ok(searchDocs(root, manifest, 'worktree').some((h) => h.via === 'Corsia'));
	});

	it('mostra ambito, scadenza passata e decisione che la supera, senza toccare il testo (DEC-003)', async () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		await run({ action: 'update', doc: 'decisioni', text: 'Deroga: copia manuale dei file', scope: 'Windows', review: '2026-10-01' });
		let [hit] = searchDocs(root, manifest, 'deroga copia', 20, NOW);
		assert.equal(hit.scope, 'Windows');
		assert.equal(hit.reviewDue, true);
		assert.equal(searchDocs(root, manifest, 'deroga copia', 20, new Date(2026, 8, 30))[0].reviewDue, undefined);

		const done = await run({ action: 'annotate', doc: 'decisioni', query: 'copia manuale dei file', supersededBy: 'copia automatica' });
		assert.ok(!done.isError);
		assert.match(read(manifest.docs.decisioni), /Deroga: copia manuale dei file .*\[superata da: copia automatica, 2026-10-08\]|Deroga: copia manuale dei file .*\[superseded by: copia automatica, 2026-10-08\]/);
		[hit] = searchDocs(root, manifest, 'deroga copia', 20, NOW);
		assert.match(hit.supersededBy ?? '', /copia automatica/);
		assert.match((await run({ action: 'search', query: 'deroga copia' })).content[0].text, /↳ .*copia automatica/);
	});

	it('riconosce lo stato scritto a mano in testa alla sezione', () => {
		const manifest = initProject(root, 'repo', NOW).manifest;
		write('docs/requisiti/decisioni.md', '# R\n\n## Promozione\n\n**Stato (2026-12-01):** superato da S11-R1. Resto.\n\nLa candidate si promuove.\n\n## Altra\n\nLa candidate resta.\n');
		const hits = searchDocs(root, manifest, 'candidate');
		assert.equal(hits.find((h) => h.section === 'Promozione')?.supersededNote, 'superato da S11-R1');
		assert.equal(hits.find((h) => h.section === 'Altra')?.supersededNote, undefined);
	});

	it('non annota se il testo e\' ambiguo, in tabella o fuori dai documenti', async () => {
		initProject(root, 'repo', NOW);
		write('docs/requisiti/x.md', '# X\n\nScelta ripetuta qui\n\nScelta ripetuta qui\n\n| Riga di tabella unica |\n');
		write('src/codice.md', 'Testo fuori dai documenti\n');
		const before = read('docs/requisiti/x.md');
		for (const [doc, query] of [
			['docs/requisiti/x.md', 'Scelta ripetuta'],
			['docs/requisiti/x.md', 'Riga di tabella'],
			['src/codice.md', 'Testo fuori dai'],
			['../fuori.md', 'Testo fuori dai']
		]) {
			assert.equal((await run({ action: 'annotate', doc, query, scope: 'Windows' })).isError, true, `${doc} ${query}`);
		}
		assert.equal(read('docs/requisiti/x.md'), before);
	});

	it('una nota non fa passare per modificata a mano la sezione dell\'agente', async () => {
		initProject(root, 'repo', NOW);
		await run({ action: 'update', doc: 'decisioni', mode: 'add_section', section: 'Archivio', text: 'Usiamo SQLite per lo storico' });
		await run({ action: 'annotate', doc: 'decisioni', query: 'Usiamo SQLite', scope: 'macOS' });
		const replaced = await run({ action: 'update', doc: 'decisioni', mode: 'replace_section', section: 'Archivio', text: 'Nuovo testo' });
		assert.ok(!replaced.isError);
	});
});

describe('Diario: fuori o dentro git', () => {
	it('sposta i file di default e lascia al loro posto quelli mappati', () => {
		write('docs/DECISIONS.md', '# Decisioni\n');
		const manifest = initProject(root, 'repo', NOW).manifest;
		appendDiary(root, manifest, 'voce', 'sessione f', NOW);
		const { manifest: local, moved } = switchStorage(root, 'local');
		assert.equal(local.storage, 'local');
		assert.equal(local.docs.decisioni, 'docs/DECISIONS.md');
		assert.equal(local.docs.uso, '.omp/progetto/uso.md');
		assert.ok(existsSync(join(root, '.omp/progetto/diario/2026-10.md')));
		assert.ok(!existsSync(join(root, 'docs/progetto/uso.md')));
		assert.ok(moved.length >= 5);
		assert.match(read('.omp/.gitignore'), /^progetto\/$/m);
		const back = switchStorage(root, 'repo').manifest;
		assert.equal(back.docs.uso, 'docs/progetto/uso.md');
		assert.ok(existsSync(join(root, 'docs/diario/2026-10.md')));
		assert.doesNotMatch(read('.omp/.gitignore'), /^progetto\/$/m);
		assert.match(read('.omp/.gitignore'), /progetto-stato\.json/);
	});
});

describe('Diario: tool project_docs', () => {
	it('rifiuta letture e scritture finche\' il diario non e\' attivo', async () => {
		const res = await runProjectDocs(root, { action: 'list' });
		assert.equal(res.isError, true);
		assert.match(res.content[0].text, /\/diario init/);
	});

	it('init, update del diario con la sessione corrente, read e list', async () => {
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		const up = await runProjectDocs(root, { action: 'update', doc: 'diario', text: 'Prima voce' }, 'sess1234abcd', NOW);
		assert.equal(up.isError, undefined);
		const readRes = await runProjectDocs(root, { action: 'read', doc: 'diario:2026-10' }, undefined, NOW);
		assert.match(readRes.content[0].text, /- Prima voce \[sessione sess1234abcd\]/);
		const docUp = await runProjectDocs(root, { action: 'update', doc: 'purpose', mode: 'add_section', section: 'Per chi', text: 'Per Maurizio.' }, 'sess1234abcd', NOW);
		assert.equal(docUp.isError, undefined, docUp.content[0].text);
		const sec = await runProjectDocs(root, { action: 'read', doc: 'scopo', section: 'Per chi' });
		assert.match(sec.content[0].text, /Per Maurizio\. \[sessione sess1234\]/);
		const list = await runProjectDocs(root, { action: 'list' });
		assert.match(list.content[0].text, /scopo: docs\/progetto\/scopo\.md/);
		const bad = await runProjectDocs(root, { action: 'read', doc: 'boh' });
		assert.equal(bad.isError, true);
	});

	it('il diario conserva i legami anche per sessioni con lo stesso prefisso e commit espliciti', async () => {
		await runProjectDocs(root, { action: 'init' }, undefined, NOW);
		await runProjectDocs(root, { action: 'update', doc: 'diario', text: '[lavoro Storico] Ricerca [commit aa12345]\n\n[lavoro Coda] Ripresa' }, '01234567-abcd', NOW);
		await runProjectDocs(root, { action: 'update', doc: 'diario', text: '[lavoro Storico] Filtro', source: 'commit bb12345' }, '01234567-aaaa', NOW);
		assert.deepEqual(read('docs/diario/2026-10.md').split('\n').filter(l => l.startsWith('- ')), [
			'- [lavoro Storico] Ricerca [commit aa12345] [sessione 01234567-abcd]',
			'- [lavoro Coda] Ripresa [sessione 01234567-abcd]',
			'- [lavoro Storico] Filtro [commit bb12345] [sessione 01234567-aaaa]'
		]);
	});

	it('sources elenca documentazione e git senza scrivere niente, isolato da archivi esterni', async () => {
		write('README.md', '# Progetto\n');
		write('docs/guida.md', '# Guida\n');

		// Secondo progetto sintetico per verificare filtraggio
		const otherProjectRoot = mkdtempSync(join(tmpdir(), 'omp-studio-other-'));
		// Archivio personale esterno simulato che non deve essere consultato
		const externalArchiveDir = mkdtempSync(join(tmpdir(), 'omp-personal-archive-'));
		const previousHome = process.env.HOME;
		const previousUserProfile = process.env.USERPROFILE;

		try {
			// Se la funzione ignorasse PI_CODING_AGENT_DIR, il fallback home
			// troverebbe la sentinella invece delle sessioni del progetto.
			process.env.HOME = externalArchiveDir;
			process.env.USERPROFILE = externalArchiveDir;
			// Fixture sessioni per root (Progetto A)
			const sessionsA = join(mockAgentDir, 'sessions', 'proj-a');
			mkdirSync(sessionsA, { recursive: true });
			writeFileSync(
				join(sessionsA, 'sess-a1.jsonl'),
				JSON.stringify({ id: 'sess-a1-1111', cwd: root, timestamp: '2026-11-01T10:00:00.000Z' }) + '\n{"role":"user","content":"p1"}\n'
			);
			writeFileSync(
				join(sessionsA, 'sess-a2.jsonl'),
				JSON.stringify({ id: 'sess-a2-2222', cwd: root, timestamp: '2026-11-02T10:00:00.000Z' }) + '\n{"role":"user","content":"p2"}\n'
			);

			// Fixture sessioni per otherProjectRoot (Progetto B)
			const sessionsB = join(mockAgentDir, 'sessions', 'proj-b');
			mkdirSync(sessionsB, { recursive: true });
			writeFileSync(
				join(sessionsB, 'sess-b1.jsonl'),
				JSON.stringify({ id: 'sess-b1-3333', cwd: otherProjectRoot, timestamp: '2026-11-03T10:00:00.000Z' }) + '\n{"role":"user","content":"p3"}\n'
			);

			// Sessione nell'archivio personale esterno
			const extSessions = join(externalArchiveDir, '.omp', 'agent', 'sessions', 'personal');
			mkdirSync(extSessions, { recursive: true });
			writeFileSync(
				join(extSessions, 'secret.jsonl'),
				JSON.stringify({ id: 'personal-secret-session', cwd: root, timestamp: '2026-11-04T10:00:00.000Z' }) + '\n'
			);

			const resA = await runProjectDocs(root, { action: 'sources' });
			assert.match(resA.content[0].text, /README\.md/);
			assert.match(resA.content[0].text, /docs\/guida\.md/);
			assert.match(resA.content[0].text, /sess-a1-/);
			assert.match(resA.content[0].text, /sess-a2-/);
			assert.doesNotMatch(resA.content[0].text, /sess-b1-/);
			assert.doesNotMatch(resA.content[0].text, /secret\.jsonl/);
			const detailsA = resA.details;
			const countA = detailsA && typeof detailsA === 'object' && 'sessions' in detailsA ? detailsA.sessions : undefined;
			assert.equal(countA, 2);
			assert.ok(!existsSync(join(root, '.omp')), 'sources non crea file nel progetto');

			// Verifica che per il secondo progetto si vedano solo le sue sessioni
			const resB = await runProjectDocs(otherProjectRoot, { action: 'sources' });
			assert.match(resB.content[0].text, /sess-b1-/);
			assert.doesNotMatch(resB.content[0].text, /sess-a1-/);
			assert.doesNotMatch(resB.content[0].text, /sess-a2-/);
			assert.doesNotMatch(resB.content[0].text, /secret\.jsonl/);
			const detailsB = resB.details;
			const countB = detailsB && typeof detailsB === 'object' && 'sessions' in detailsB ? detailsB.sessions : undefined;
			assert.equal(countB, 1);
			assert.ok(!existsSync(join(otherProjectRoot, '.omp')), 'sources non crea file nel secondo progetto');
		} finally {
			try {
				rmSync(otherProjectRoot, { recursive: true, force: true });
				rmSync(externalArchiveDir, { recursive: true, force: true });
			} finally {
				if (previousHome === undefined) delete process.env.HOME;
				else process.env.HOME = previousHome;
				if (previousUserProfile === undefined) delete process.env.USERPROFILE;
				else process.env.USERPROFILE = previousUserProfile;
			}
		}
	});
});

describe('Diario: commit di chi scrive (R-MI-46)', () => {
	const git = (args: string[], cwd = root) =>
		execFileSync('git', args, {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			env: GIT_ENV
		}).trim();

	function gitRepo(): void {
		git(['init', '-q', '-b', 'main']);
		// Anche l'estensione esegue Git: non eredita l'identità del helper.
		git(['config', '--local', 'user.name', 'Studio Docs Test']);
		git(['config', '--local', 'user.email', 'studio-docs-test@example.invalid']);
		write('a.txt', 'a\n');
		git(['add', 'a.txt']);
		git(['commit', '-qm', 'init']);
	}

	it('committa solo il file del diario e lascia in stage quello dell\'utente', async () => {
		gitRepo();
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		// Un file dell'utente gia' in stage: non deve entrare nel commit.
		write('mine.txt', 'mio\n');
		git(['add', 'mine.txt']);

		const res = await runProjectDocs(root, { action: 'update', doc: 'diario', text: 'Voce di fine Nightly' }, 'sess1234abcd', NOW);
		assert.equal(res.isError, undefined, res.content[0].text);
		assert.match(res.content[0].text, /Commit [0-9a-f]{8}/);

		assert.equal(git(['show', '--format=%s', '--no-patch', 'HEAD']), 'diario: 2026-10-08');
		assert.equal(git(['show', '--name-only', '--format=', 'HEAD']), 'docs/diario/2026-10.md');
		// Il file dell'utente resta in stage, fuori dal commit.
		assert.equal(git(['diff', '--cached', '--name-only']), 'mine.txt');
		assert.equal(git(['status', '--porcelain']), 'A  mine.txt');
	});

	it('committa il documento tematico con «docs: <ruolo>»', async () => {
		gitRepo();
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		// L'init crea i file: si committano a mano per isolare il caso.
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		const res = await runProjectDocs(root, { action: 'update', doc: 'scopo', mode: 'add_section', section: 'Per chi', text: 'Per Maurizio.' }, 'sess1234abcd', NOW);
		assert.equal(res.isError, undefined, res.content[0].text);
		assert.equal(git(['show', '--format=%s', '--name-only', 'HEAD']), 'docs: scopo\n\ndocs/progetto/scopo.md');
		assert.equal(git(['status', '--porcelain']), '');
	});

	it('annotate accetta un file di decisioni mappato ma non committa le modifiche dell utente', async () => {
		gitRepo();
		write('docs/DECISIONS.md', '# Decisioni\n\n## Scelta\n\nDeroga: copia manuale dei file\n');
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		// Modifica non committata dell'utente nello stesso file mappato.
		write('docs/DECISIONS.md', read('docs/DECISIONS.md') + '\nRiga scritta a mano dall\'utente.\n');
		const before = git(['rev-parse', 'HEAD']);

		const byPath = await runProjectDocs(
			root,
			{ action: 'annotate', doc: 'docs/DECISIONS.md', query: 'copia manuale dei file', supersededBy: 'copia automatica' },
			'sess1234abcd',
			NOW
		);
		assert.equal(byPath.isError, undefined, byPath.content[0].text);
		assert.match(read('docs/DECISIONS.md'), /\[superata da: copia automatica/);
		assert.equal(git(['rev-parse', 'HEAD']), before, 'il percorso mappato non si committa');

		const byRole = await runProjectDocs(
			root,
			{ action: 'annotate', doc: 'decisioni', query: 'copia manuale dei file', scope: 'Windows' },
			'sess1234abcd',
			NOW
		);
		assert.equal(byRole.isError, undefined, byRole.content[0].text);
		assert.match(read('docs/DECISIONS.md'), /\[vale per: Windows\]/);
		assert.equal(git(['rev-parse', 'HEAD']), before, 'nemmeno l alias del ruolo committa il file mappato');
		assert.match(read('docs/DECISIONS.md'), /Riga scritta a mano dall'utente\./);
		assert.match(git(['status', '--porcelain']), /^M docs\/DECISIONS\.md$/m);
	});

	it('non committa con HEAD staccato e lo dice nel risultato', async () => {
		gitRepo();
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		git(['checkout', '-q', '--detach']);
		const res = await runProjectDocs(root, { action: 'update', doc: 'diario', text: 'Voce' }, 'sess1234abcd', NOW);
		assert.match(res.content[0].text, /HEAD staccato/);
		assert.equal(git(['status', '--porcelain']), 'M docs/diario/2026-10.md');
	});

	it('non committa durante un merge in corso e lascia il file dov\'e\'', async () => {
		gitRepo();
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		// Un merge fermo su un conflitto: il marcatore basta a fermare il commit.
		git(['checkout', '-q', '-b', 'side']);
		write('a.txt', 'side\n');
		git(['commit', '-qam', 'side']);
		git(['checkout', '-q', 'main']);
		write('a.txt', 'main\n');
		git(['commit', '-qam', 'main']);
		try {
			git(['merge', '-q', 'side']);
		} catch {
			// conflitto atteso
		}
		assert.ok(existsSync(join(root, '.git/MERGE_HEAD')));
		const before = git(['rev-parse', 'HEAD']);
		const res = await runProjectDocs(root, { action: 'update', doc: 'diario', text: 'Voce' }, 'sess1234abcd', NOW);
		assert.match(res.content[0].text, /merge o rebase in corso/);
		assert.equal(git(['rev-parse', 'HEAD']), before);
	});

	it('fuori da git scrive e basta, senza aggiungere avvisi', async () => {
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		const res = await runProjectDocs(root, { action: 'update', doc: 'diario', text: 'Voce' }, 'sess1234abcd', NOW);
		assert.equal(res.isError, undefined);
		assert.doesNotMatch(res.content[0].text, /Commit|non committato/);
	});

	it('il cambio locale|repo committa i file spostati', async () => {
		gitRepo();
		await runProjectDocs(root, { action: 'init' }, 'sess1234abcd', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);
		const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
		const notes: string[] = [];
		const zod: Record<string, unknown> = {};
		for (const k of ['object', 'string', 'boolean', 'enum', 'optional', 'describe']) zod[k] = () => zod;
		studioDocsExtension({
			zod: zod as never,
			registerTool: () => {},
			registerCommand: (name, cmd) => commands.set(name, cmd as never),
			on: () => {},
			sendUserMessage: () => {}
		});
		await commands.get('diario')!.handler('locale', { cwd: root, ui: { notify: (m: string) => notes.push(m) } });
		assert.match(notes.pop() ?? '', /fuori da git/);
		// Il manifest e le cancellazioni sono nel commit; la cartella e' pulita.
		assert.equal(git(['status', '--porcelain']), '');
		const files = git(['show', '--name-only', '--format=', 'HEAD']);
		assert.match(files, /^\.omp\/progetto\.json$/m);
		assert.match(files, /^docs\/diario\/2026-10\.md$/m);
	});
});

describe('Diario: fine turno (R-MI-60)', () => {
	const git = (args: string[], cwd = root) =>
		execFileSync('git', args, {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			env: GIT_ENV
		}).trim();

	function gitRepo(): void {
		git(['init', '-q', '-b', 'main']);
		// Anche l'estensione esegue Git: non eredita l'identita' del helper.
		git(['config', '--local', 'user.name', 'Studio Docs Test']);
		git(['config', '--local', 'user.email', 'studio-docs-test@example.invalid']);
		write('a.txt', 'a\n');
		git(['add', 'a.txt']);
		git(['commit', '-qm', 'init']);
	}

	// Cattura l'handler registrato dall'estensione per `agent_end` e lo
	// invoca come farebbe omp alla fine di un turno.
	function extension(): ((ctx?: { cwd?: string }) => void) | null {
		const on = (event: string, handler: (event: unknown, ctx?: unknown) => unknown) => {
			if (event === 'agent_end') agentEndHook = (ctx?: { cwd?: string }) => handler({}, ctx);
		};
		let agentEndHook: ((ctx?: { cwd?: string }) => void) | null = null;
		const pi: Record<string, unknown> = {
			zod: (() => {
				const z: Record<string, unknown> = {};
				for (const k of ['object', 'string', 'boolean', 'enum', 'optional', 'describe']) z[k] = () => z;
				return z;
			})(),
			registerTool: () => {},
			registerCommand: () => {},
			on,
			sendUserMessage: () => {}
		};
		studioDocsExtension(pi as never);
		return agentEndHook;
	}

	it('una modifica semplice del diario a fine turno finisce in un commit «diario: …»', () => {
		gitRepo();
		// Diario attivo con un file del mese gia' committato.
		initProject(root, 'repo', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);

		// L'agente ha scritto con un edit semplice: la cartella e' sporca.
		write('docs/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota a mano.\n');
		assert.equal(git(['status', '--porcelain']), 'M docs/diario/2026-10.md');

		// Stato pulito e un solo commit col solo diario. Il messaggio usa la data
		// di fine turno, non quella del contenuto: l'hook chiama `new Date()` e
		// non la si puo' iniettare, quindi qui si verifica la forma; il testo
		// esatto con una data congelata lo fissa il test di `commitDiary`.
		const agentEnd = extension();
		assert.ok(agentEnd, 'hook agent_end registrato');
		agentEnd!({ cwd: root });

		assert.equal(git(['status', '--porcelain']), '');
		const subject = git(['show', '--format=%s', '--no-patch', 'HEAD']);
		assert.match(subject, /^diario: \d{4}-\d{2}-\d{2}$/, `oggetto del commit inatteso: «${subject}»`);
		assert.equal(git(['show', '--name-only', '--format=', 'HEAD']), 'docs/diario/2026-10.md');
	});

	it('commitDiary firma il commit con la data che riceve', () => {
		gitRepo();
		initProject(root, 'repo', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);

		write('docs/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota a mano.\n');
		const result = commitDiary(root, 'docs/diario/2026-10.md', NOW);

		assert.equal(result.commit !== undefined, true, 'commitDiary deve aver creato un commit');
		assert.equal(git(['show', '--format=%s', '--no-patch', 'HEAD']), 'diario: 2026-10-08');
	});

	it('un file dell\'utente gia\' in stage resta in stage e fuori dal commit', () => {
		gitRepo();
		initProject(root, 'repo', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);

		write('mine.txt', 'mio\n');
		git(['add', 'mine.txt']);
		write('docs/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota a mano.\n');

		const agentEnd = extension();
		agentEnd!({ cwd: root });

		assert.equal(git(['show', '--name-only', '--format=', 'HEAD']), 'docs/diario/2026-10.md');
		assert.equal(git(['diff', '--cached', '--name-only']), 'mine.txt');
		assert.equal(git(['status', '--porcelain']), 'A  mine.txt');
	});

	it('con archivio locale non committa nulla', () => {
		gitRepo();
		initProject(root, 'local', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);

		// storage "local": il diario vive in .omp/progetto/, ignorato da git.
		write('.omp/progetto/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota locale.\n');

		const agentEnd = extension();
		agentEnd!({ cwd: root });

		assert.equal(git(['show', '--format=%s', '--no-patch', 'HEAD']), 'diario iniziale');
	});

	it('fuori da git non lancia e non committa', () => {
		initProject(root, 'repo', NOW);
		write('docs/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota.\n');

		const agentEnd = extension();
		// La cartella non e' un repository: non deve lanciare.
		assert.doesNotThrow(() => agentEnd!({ cwd: root }));
	});

	it('elenca i file sporchi sotto la cartella del diario', () => {
		gitRepo();
		initProject(root, 'repo', NOW);
		git(['add', '-A']);
		git(['commit', '-qm', 'diario iniziale']);

		write('docs/diario/2026-10.md', '# Diario 2026-10\n\n## 2026-10-08\n- Nota.\n');
		write('docs/diario/2026-09.md', '# Diario 2026-09\n\n## 2026-09-02\n- Vecchia.\n');
		write('docs/progetto/scopo.md', 'Scopo\n');
		write('altrove.txt', 'fuori\n');

		assert.deepEqual(dirtyJournalFiles(root, 'docs/diario').sort(), [
			'docs/diario/2026-09.md',
			'docs/diario/2026-10.md'
		]);
	});
});

describe('Diario: corsie e prompt', () => {
	it('in una corsia (worktree) il diario e\' quello del checkout principale', () => {
		const git = (args: string[], cwd = root) =>
			execFileSync('git', args, { cwd, stdio: 'ignore', env: GIT_ENV });
		git(['init', '-q']);
		write('a.txt', 'x');
		git(['add', '.']);
		git(['commit', '-qm', 'init']);
		const lane = join(root, '..', `${root.split(/[\\/]/).pop()}-lane`);
		git(['worktree', 'add', '-q', lane]);
		try {
			const resolved = resolveProjectRoot(lane);
			assert.equal(canonicalPath(resolved), canonicalPath(root));
		} finally {
			rmSync(lane, { recursive: true, force: true });
		}
	});

	it('fuori da git la radice e\' la cartella stessa', () => {
		assert.equal(resolveProjectRoot(root), root);
	});

	it('il prompt di init fa l\'intervista su un progetto vuoto e legge le fonti altrimenti', () => {
		const init = initProject(root, 'repo', NOW);
		const empty = initPrompt({ init, docs: [], git: null, sessions: 0, prompts: 0 });
		assert.match(empty, /INTERVISTA/);
		assert.match(empty, /Una domanda per messaggio/);
		const full = initPrompt({ init, docs: ['README.md'], git: { commits: 40 }, sessions: 12, prompts: 80 });
		assert.match(full, /action 'sources'/);
		assert.match(full, /SOLA LETTURA/);
		assert.doesNotMatch(full, /INTERVISTA/);
	});

	it('registra tool e comando, e aggiunge una riga al prompt solo col diario attivo', async () => {
		const tools = new Map<string, { approval: string; description: string }>();
		const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
		let hook: ((event: { systemPrompt: string[] }, ctx: { cwd?: string }) => unknown) | null = null;
		const sent: string[] = [];
		const notes: string[] = [];
		const zod: Record<string, unknown> = {};
		for (const k of ['object', 'string', 'boolean', 'enum', 'optional', 'describe']) zod[k] = () => zod;
		studioDocsExtension({
			zod: zod as never,
			registerTool: (def: unknown) => {
				const d = def as { name: string; approval: string; description: string };
				tools.set(d.name, d);
			},
			registerCommand: (name, cmd) => commands.set(name, cmd as never),
			on: (event: string, handler: unknown) => {
				// L'estensione registra ora due hook (before_agent_start e
				// agent_end): qui interessa solo la riga del prompt.
				if (event === 'before_agent_start') hook = handler as never;
			},
			sendUserMessage: (text) => sent.push(text)
		});
		assert.equal(tools.get('project_docs')?.approval, 'read');
		assert.match(tools.get('project_docs')?.description ?? '', /without asking/);
		assert.ok(hook);
		assert.equal(hook!({ systemPrompt: ['base'] }, { cwd: root }), undefined, 'niente riga senza diario');

		const ctx = { cwd: root, ui: { notify: (m: string) => notes.push(m) } };
		await commands.get('diario')!.handler('aggiorna', ctx);
		assert.match(notes.pop() ?? '', /\/diario init/);
		await commands.get('diario')!.handler('init', ctx);
		assert.equal(sent.length, 1);
		assert.match(sent[0], /INTERVISTA/);
		assert.ok(existsSync(join(root, '.omp/progetto.json')));

		const result = hook!({ systemPrompt: ['base'] }, { cwd: root }) as { systemPrompt: string[] };
		assert.deepEqual(result.systemPrompt, ['base', PROMPT_LINE]);
		assert.ok(PROMPT_LINE.length < 400, 'una riga sola');

		await commands.get('diario')!.handler('perché abbiamo scelto Tauri?', ctx);
		assert.match(sent[1], /perché abbiamo scelto Tauri\?/);
		await commands.get('diario')!.handler('locale', ctx);
		assert.match(notes.pop() ?? '', /fuori da git/);
		assert.equal(loadManifest(root).manifest.storage, 'local');
		assert.equal(defaultManifest('local').diaryDir, loadManifest(root).manifest.diaryDir);
	});
});
