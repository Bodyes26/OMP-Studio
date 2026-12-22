/**
 * Diario di progetto lato Studio (Gate R41): lettura del manifest e del
 * diario, contesto per «Chiedi al diario» e contratto con l'estensione. Il
 * cablaggio dell'estensione (inclusione nel binario e `-e`) vive in
 * `extension-wiring.test.ts`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	DOC_ROLES,
	buildAskContext,
	chunkMarkdown,
	defaultManifest,
	diaryRelFor,
	isDefaultDoc,
	latestEntries,
	parseDiary,
	parseManifest,
	previousMonth
} from '../src/lib/projectDocs/projectDocs.ts';
import * as app from '../src/lib/projectDocs/projectDocs.ts';
import * as ext from '../extensions/studio-docs.ts';

describe('Diario lato Studio: contratto con l\'estensione', () => {
	it('stessi ruoli, stessi percorsi di default e stesso manifest', () => {
		assert.deepEqual([...DOC_ROLES], [...ext.DOC_ROLES]);
		assert.deepEqual(defaultManifest('repo'), ext.defaultManifest('repo'));
		assert.deepEqual(defaultManifest('local'), ext.defaultManifest('local'));
		const date = new Date(2026, 0, 5);
		assert.equal(diaryRelFor(defaultManifest('repo'), date), ext.diaryRelFor(ext.defaultManifest('repo'), date));
	});

	it('legge il diario scritto dall\'estensione', () => {
		const root = mkdtempSync(join(tmpdir(), 'omp-studio-pd-'));
		try {
			const now = new Date(2026, 9, 8);
			const manifest = ext.initProject(root, 'repo', now).manifest;
			ext.appendDiary(root, manifest, 'Scelto Tauri per il guscio\nAperta la questione Windows ARM', 'sessione 5b90c1a2', now);
			ext.appendDiary(root, manifest, 'Rilasciata la 1.8 [commit 41aa0d1]', 'sessione 5b90c1a2', new Date(2026, 9, 9));
			const parsedManifest = parseManifest(readFileSync(join(root, '.omp/progetto.json'), 'utf8'));
			assert.deepEqual(parsedManifest?.docs, manifest.docs);
			const entries = parseDiary(readFileSync(join(root, diaryRelFor(parsedManifest!, now)), 'utf8'));
			assert.equal(entries.length, 3);
			assert.deepEqual(entries[0], {
				date: '2026-10-08',
				text: 'Scelto Tauri per il guscio',
				sources: [{ kind: 'sessione', id: '5b90c1a2', label: 'sessione 5b90c1a2' }]
			});
			assert.equal(entries[2].sources[0].label, 'commit 41aa0d1');
			assert.equal(latestEntries(entries, 1)[0].text, 'Rilasciata la 1.8');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe('Diario lato Studio: manifest', () => {
	it('completa i ruoli mancanti e riconosce i documenti mappati', () => {
		const manifest = parseManifest('{"storage":"repo","docs":{"decisioni":"docs/DECISIONS.md"}}');
		assert.ok(manifest);
		assert.equal(manifest.docs.decisioni, 'docs/DECISIONS.md');
		assert.equal(manifest.docs.uso, 'docs/progetto/uso.md');
		assert.equal(isDefaultDoc(manifest, 'decisioni'), false);
		assert.equal(isDefaultDoc(manifest, 'uso'), true);
		assert.equal(parseManifest('non json'), null);
		assert.equal(parseManifest('{"storage":"local"}')?.diaryDir, '.omp/progetto/diario');
	});

	it('il mese precedente attraversa l\'anno', () => {
		assert.equal(diaryRelFor(defaultManifest(), previousMonth(new Date(2026, 0, 3))), 'docs/diario/2025-12.md');
	});
});

describe('Diario lato Studio: chiedi al diario', () => {
	it('sceglie le sezioni pertinenti e resta sotto il tetto', () => {
		const files = [
			{ rel: 'docs/progetto/decisioni.md', text: '# Decisioni\n\n## Guscio\n\nScelto Tauri invece di Electron per il peso.\n\n## Colori\n\nNeutri.' },
			{ rel: 'docs/progetto/uso.md', text: '# Uso\n\nSi apre dal menu.' },
			{ rel: 'docs/diario/2026-10.md', text: '# Diario\n\n## 2026-10-08\n- Rilasciata la 1.8', diary: true }
		];
		const context = buildAskContext('Perché abbiamo scelto Tauri?', files);
		assert.match(context, /docs\/progetto\/decisioni\.md › Guscio/);
		assert.match(context, /docs\/diario\/2026-10\.md/, 'il diario recente entra sempre');
		assert.doesNotMatch(context, /Colori/);
		assert.doesNotMatch(context, /Si apre dal menu/);
		const small = buildAskContext('tauri', files, 40);
		assert.ok(small.length <= 40);
	});

	it('legge i nomi precedenti come l\'estensione e li aggiunge alla domanda', () => {
		const md = '# Nomi\n\n- **Corsia**: worktree, lane\n- `Coda`: elenco task\nriga: senza elenco\n';
		assert.deepEqual(app.parseNames(md), ext.parseNames(md));
		assert.equal(app.parseNames(md).length, 2);
		for (const storage of ['repo', 'local'] as const) {
			assert.equal(app.namesRel(app.defaultManifest(storage)), ext.namesRel(ext.defaultManifest(storage)));
		}
		assert.match(app.expandNames('perche\' la corsia?', app.parseNames(md)), /worktree, lane/);
		assert.equal(app.expandNames('perche\' il planet?', app.parseNames(md)), 'perche\' il planet?');
	});

	it('di un registro lungo passa le righe pertinenti, non l\'inizio', () => {
		const rows = Array.from({ length: 400 }, (_, i) => `| X-${i} | voce qualunque numero ${i} con altro testo |`);
		rows[350] = '| X-350 | riordino trascinamento della coda |';
		const context = app.buildAskContext('riordino trascinamento', [{ rel: 'docs/requisiti/x.md', text: `# X\n\n${rows.join('\n')}` }]);
		assert.match(context, /X-350/);
		assert.ok(context.length < 5000);
	});

	it('chunkMarkdown ignora i titoli nei blocchi di codice', () => {
		const chunks = chunkMarkdown('a.md', '# A\ntesto\n```\n# no\n```\n## B\naltro');
		assert.deepEqual(
			chunks.map((c) => c.heading),
			['A', 'B']
		);
	});
});
