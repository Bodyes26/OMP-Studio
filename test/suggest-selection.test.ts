/**
 * Smoke test della selezione della palette: quando il catalogo si ripubblica
 * la voce scelta resta per identita', non per posizione.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { preservedSuggestionIndex } from '../src/lib/agent/suggestSelection.ts';
import { fileSuggestions, referenceSuggestionsFrom } from '../src/lib/agent/suggestItems.ts';
import { rankFileCandidates } from '../src/lib/agent/fileMention.ts';

test('Palette: conserva la voce selezionata per identita quando la lista si riordina', () => {
	const files = rankFileCandidates('', ['src/lib/a.ts', 'src/lib/b.ts'], {}, 8);
	const oldItems = fileSuggestions(files);
	assert.equal(oldItems.length, 2);
	const reference = referenceSuggestionsFrom([
		{ category: 'task', id: 't1', label: 'Task', wire: '@ref:task:t1' }
	]);
	const newItems = [...reference, ...oldItems];
	// La voce scelta era la seconda: con una voce in testa diventa la terza.
	assert.equal(preservedSuggestionIndex(oldItems, 1, newItems), 2);
	// La prima voce resta la prima voce di file, ora in posizione 1.
	assert.equal(preservedSuggestionIndex(oldItems, 0, newItems), 1);
});

test('Palette: la selezione torna a 0 solo se la voce scelta sparisce', () => {
	const files = rankFileCandidates('', ['src/lib/a.ts', 'src/lib/b.ts'], {}, 8);
	const oldItems = fileSuggestions(files);
	const remaining = oldItems.filter((_, index) => index !== 1);
	assert.equal(preservedSuggestionIndex(oldItems, 1, remaining), 0);
	assert.equal(preservedSuggestionIndex([], 0, oldItems), 0);

	const references = referenceSuggestionsFrom([
		{ category: 'task', id: 'a', label: 'A', wire: '@ref:task:a' },
		{ category: 'task', id: 'b', label: 'B', wire: '@ref:task:b' }
	]);
	const referencesNext = referenceSuggestionsFrom([
		{ category: 'project', id: 'x', label: 'X', wire: '@ref:project:x' },
		{ category: 'task', id: 'b', label: 'B rinominata', wire: '@ref:task:b' }
	]);
	assert.equal(preservedSuggestionIndex(references, 1, referencesNext), 1);
});
