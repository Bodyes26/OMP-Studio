/**
 * TM-9 (R-MI-88): la voce dell'albero compare subito dopo il gesto e si
 * toglie se `tree_read` non l'ha confermata. Percorsi sbagliati farebbero
 * sparire la riga giusta o lascerebbero un doppione.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	provisionalEntry,
	renameTargetRel,
	withProvisionalEntry,
	withoutEntryPath,
	type TreeEntry
} from '../src/lib/components/fileTreeProvisional.ts';

const entries: TreeEntry[] = [
	{ name: 'src', path: 'src', is_dir: true },
	{ name: 'README.md', path: 'README.md', is_dir: false }
];

describe('Voci provvisorie dell albero (TM-9)', () => {
	it('aggiunge il file nuovo in coda senza toccare le voci lette', () => {
		const next = withProvisionalEntry(entries, provisionalEntry('', 'note.txt', false));
		assert.deepEqual(next.map((entry) => entry.path), ['src', 'README.md', 'note.txt']);
	});

	it('sostituisce invece di duplicare quando il percorso esiste gia', () => {
		const next = withProvisionalEntry(entries, provisionalEntry('', 'README.md', false));
		assert.equal(next.length, entries.length);
		assert.equal(next.filter((entry) => entry.path === 'README.md').length, 1);
	});

	it('calcola il percorso della voce dentro la cartella aperta', () => {
		assert.equal(provisionalEntry('src/lib', 'nuovo.ts', false).path, 'src/lib/nuovo.ts');
		assert.equal(provisionalEntry('src/', 'nuovo.ts', false).path, 'src/nuovo.ts');
	});

	it('toglie la voce provvisoria quando la scrittura fallisce', () => {
		const next = withProvisionalEntry(entries, provisionalEntry('', 'rotto.txt', false));
		assert.deepEqual(
			withoutEntryPath(next, 'rotto.txt').map((entry) => entry.name),
			['src', 'README.md']
		);
	});

	it('calcola il nuovo percorso mantenendo la cartella di appartenenza', () => {
		assert.equal(renameTargetRel('src/lib/a.ts', 'b.ts'), 'src/lib/b.ts');
		assert.equal(renameTargetRel('a.ts', 'b.ts'), 'b.ts');
	});
});
