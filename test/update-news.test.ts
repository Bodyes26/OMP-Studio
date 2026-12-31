/** Novita' della finestra aggiornamenti (AGG-003…005): lettura e confronto dei changelog. */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryHeadline, newsMarker, newsSince, parseChangelog } from '../src/lib/updates/changelog.ts';
import { changelogAreaErrors } from '../scripts/release.mjs';

const unreleased = (...entries: string[]) => `# Changelog\n\n## [Unreleased]\n\n### Added\n${entries.join('\n')}\n`;
const released = '\n## [1.11.0] - 2026-11-20\n\n### Fixed\n- Vecchia voce.\n';
const trova = '- **Editor: Trova usi** — Dal menu dell\'editor `Shift+F12` (EDC-004). <!-- mostra: settings/capture -->';
const coda = '- **Coda: Ordine** — Trascina i task.';

describe('Lettura delle voci', () => {
	it('separa area, titolo, testo e destinazione', () => {
		const [entry] = parseChangelog(unreleased(trova))[0].entries;
		assert.equal(entry.area, 'Editor');
		assert.equal(entry.title, 'Trova usi');
		assert.equal(entry.text, 'Dal menu dell\'editor `Shift+F12`.');
		assert.deepEqual(entry.show, { section: 'capture', tab: null });
	});

	it('ignora destinazioni e immagini fuori dai percorsi ammessi', () => {
		const [entry] = parseChangelog(unreleased('- **Git: X** — y <!-- mostra: https://x.y --> <!-- immagine: ../../segreto.png -->'))[0].entries;
		assert.equal(entry.show, null);
		assert.equal(entry.image, null);
		assert.equal(entry.text, 'y');
	});

	it('da una voce di omp toglie issue e autori e ricava un titolo', () => {
		const line = '- `omp plugin doctor` checks plugins. More text ([#1](https://x/1) by [@a](https://x/a))';
		const [entry] = parseChangelog(`## [19.8.12] - 2026-12-23\n\n### Added\n${line}\n`)[0].entries;
		assert.equal(entry.text, '`omp plugin doctor` checks plugins. More text');
		assert.equal(entryHeadline(entry), 'omp plugin doctor checks plugins');
	});
});

describe('Cosa e\' nuovo', () => {
	it('fra due Nightly contano solo le voci aggiunte, anche se il testo cambia', () => {
		const read = newsMarker(parseChangelog(unreleased(trova) + released));
		const reworded = trova.replace('Dal menu', 'Sempre dal menu');
		const news = newsSince(parseChangelog(unreleased(coda, reworded) + released), read);
		assert.deepEqual(news.map((entry) => entry.title), ['Ordine']);
	});

	it('la stabile non ripete cio\' che si e\' gia\' letto in Nightly', () => {
		const read = newsMarker(parseChangelog(unreleased(trova) + released));
		const stable = unreleased() + `\n## [1.12.0] - 2027-01-10\n\n### Added\n${coda}\n${trova}\n` + released;
		assert.deepEqual(newsSince(parseChangelog(stable), read).map((entry) => entry.title), ['Ordine']);
	});

	it('nessuna novita\' dopo aver letto la stessa versione', () => {
		const releases = parseChangelog(unreleased(trova, coda) + released);
		assert.deepEqual(newsSince(releases, newsMarker(releases)), []);
	});
});

it('le voci non rilasciate del repository hanno area e titolo nelle due lingue', () => {
	const pending = (path: string) => /## \[Unreleased\]\r?\n([\s\S]*?)(?=\n## \[)/.exec(readFileSync(path, 'utf8'))?.[1] ?? '';
	assert.deepEqual(changelogAreaErrors(pending('CHANGELOG.md'), pending('CHANGELOG.en.md')), []);
});
