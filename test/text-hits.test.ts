/**
 * Intervalli evidenziati nelle ricerche (GRA-024): devono indicare nel testo a
 * schermo esattamente le lettere che il filtro ha trovato.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { indexHits, looseHits, phraseHits, type TextHit } from '../src/lib/textHits.ts';

const cut = (text: string, hits: TextHit[]) => hits.map((hit) => (hit ? text.slice(...hit) : null));

test('Ricerca sciolta: i separatori saltati rientrano nella fascia', () => {
	assert.deepEqual(cut('GPT-6.3 Astra', looseHits('gpt63', 'GPT-6.3 Astra')), ['GPT-6.3']);
	assert.deepEqual(cut('GPT-6.3 Astra', looseHits('astra  gpt', 'GPT-6.3 Astra')), ['Astra', 'GPT']);
});

test('Ricerca sciolta: la parola assente tiene il posto, la query vuota no', () => {
	assert.deepEqual(cut('Claude Opus 5', looseHits('anthropic opus', 'Claude Opus 5')), [null, 'Opus']);
	assert.deepEqual(looseHits(' - ', 'Claude'), []);
});

test('Frase intera: maiuscole ignorate, spazi esterni tolti', () => {
	assert.deepEqual(cut('Prova su Windows', phraseHits(' SU win', 'Prova su Windows')), ['su Win']);
	assert.deepEqual(phraseHits('x', 'Prova'), [null]);
	assert.deepEqual(phraseHits('  ', 'Prova'), []);
	assert.deepEqual(phraseHits('b', 'İb'), [null]);
});

test('Indici fuzzy: caratteri vicini uniti, emoji e offset rispettati', () => {
	assert.deepEqual(cut('Editor.svelte', indexHits('Editor.svelte', [0, 1, 7])), ['Ed', 's']);
	assert.deepEqual(cut('😀ab', indexHits('😀ab', [1, 2])), ['ab']);
	assert.deepEqual(cut('b.ts', indexHits('b.ts', [0, 4, 5], 4)), ['b.']);
});
