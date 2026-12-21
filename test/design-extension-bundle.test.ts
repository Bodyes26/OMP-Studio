// Il bundle incorporato da src-tauri (extensions/dist/studio-design.js) deve
// corrispondere ai sorgenti: altrimenti Studio spedirebbe strumenti vecchi.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUNDLE, buildDesignExtension } from '../scripts/build-design-extension.mjs';

it('extensions/dist/studio-design.js e\' aggiornato (npm run build:design)', async () => {
	const fresh = await buildDesignExtension();
	assert.ok(readFileSync(BUNDLE, 'utf8') === fresh, 'bundle vecchio: esegui npm run build:design');
});
