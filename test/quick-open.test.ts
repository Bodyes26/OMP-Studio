/**
 * Palette di apertura rapida (C-9, COM-012): decisione del percorso digitato
 * e ordine dei file. Sono le due parti che l'utente osserva: scrivere `/` deve
 * portare allo sfogliatore, e «totals» deve trovare il file del progetto.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	absolutePathForBrowse,
	isAbsolutePathQuery,
	rankQuickOpenFiles
} from '../src/lib/stores/quickOpen.ts';

const FILES = [
	'src/ordini/riepilogo.svelte',
	'src/fatture/export.ts',
	'src/ordini/totals.ts',
	'package.json',
	'README.md'
];

test('Apertura rapida: un percorso assoluto passa allo sfogliatore', () => {
	for (const query of ['/Users/maurizio/Downloads', '~/src', '~', 'C:/Users', 'C:\\Users', '\\\\server\\share']) {
		assert.equal(isAbsolutePathQuery(query), true, query);
	}
	for (const query of ['', '   ', 'totals', 'src/ordini/totals.ts', 'C:totals', '~pippo']) {
		assert.equal(isAbsolutePathQuery(query), false, query);
	}
	assert.equal(absolutePathForBrowse('C:\\Users\\maurizio'), 'C:/Users/maurizio');
	assert.equal(absolutePathForBrowse('  ~/Downloads  '), '~/Downloads');
});

test('Apertura rapida: la fuzzy trova il file del progetto', () => {
	const hits = rankQuickOpenFiles('totals', FILES);
	assert.equal(hits[0]?.path, 'src/ordini/totals.ts');
	assert.equal(rankQuickOpenFiles('ordini total', FILES)[0]?.path, 'src/ordini/totals.ts');
	assert.deepEqual(rankQuickOpenFiles('file-che-non-esiste', FILES), []);
});

test('Apertura rapida: senza query i recenti stanno in cima, nell ordine di apertura', () => {
	const recent = ['src/fatture/export.ts', 'src/ordini/totals.ts'];
	const hits = rankQuickOpenFiles('', FILES, recent);
	assert.deepEqual(hits.slice(0, 2).map((hit) => hit.path), recent);
	const withQuery = rankQuickOpenFiles('totals', FILES, recent);
	assert.equal(withQuery[0]?.path, 'src/ordini/totals.ts');
});
