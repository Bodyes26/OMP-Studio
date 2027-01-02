import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterThemes, listKeyIndex, slotAt } from '../src/lib/components/settings/appearance/appearance.ts';
import { resolveLayout } from '../src/lib/panelGeometry.ts';

describe('Aspetto: filtro dei temi', () => {
	const names = ['alabaster', 'dark-nord', 'titanium'];
	const light = new Set(['alabaster']);
	it('combina modalita e testo, senza badare a maiuscole e spazi', () => {
		assert.deepEqual(filterThemes(names, light, 'all', ''), names);
		assert.deepEqual(filterThemes(names, light, 'light', ''), ['alabaster']);
		assert.deepEqual(filterThemes(names, light, 'dark', ' NORD '), ['dark-nord']);
		assert.deepEqual(filterThemes(names, light, 'light', 'nord'), []);
	});
	it('le frecce si fermano ai bordi', () => {
		assert.equal(listKeyIndex('ArrowUp', 0, 3), 0);
		assert.equal(listKeyIndex('ArrowDown', 2, 3), 2);
		assert.equal(listKeyIndex('End', 0, 3), 2);
		assert.equal(listKeyIndex('Enter', 0, 3), null);
	});
});

describe('Aspetto: trascinamento delle colonne', () => {
	it('il posto segue il puntatore e resta nei bordi', () => {
		assert.equal(slotAt(100, 100, 300, 3), 0);
		assert.equal(slotAt(250, 100, 300, 3), 1);
		assert.equal(slotAt(999, 100, 300, 3), 2);
		assert.equal(slotAt(-5, 100, 300, 3), 0);
		assert.equal(slotAt(50, 0, 0, 3), 0);
	});
});

describe('disposizione effettiva della finestra', () => {
	it('in automatico impila sotto i 1100px o se la finestra e verticale', () => {
		assert.equal(resolveLayout('auto', 1400, 900), 'horizontal');
		assert.equal(resolveLayout('auto', 1099, 900), 'vertical');
		assert.equal(resolveLayout('auto', 1200, 1600), 'vertical');
		assert.equal(resolveLayout('horizontal', 800, 1200), 'horizontal');
		assert.equal(resolveLayout('vertical', 2000, 900), 'vertical');
	});
});
