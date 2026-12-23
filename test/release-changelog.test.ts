import test from 'node:test';
import assert from 'node:assert/strict';

import { changelogAreaErrors, changelogStructureErrors, RELEASE_NOTES_LIMIT } from '../scripts/release.mjs';

const it = '### Added\n- a\n\n### Fixed\n- b\n- c';
const en = '### Added\n- a\n\n### Fixed\n- b\n- c';

test('sezioni allineate e senza categorie ripetute: nessun errore', () => {
	assert.deepEqual(changelogStructureErrors(it, en), []);
});

test('una categoria ripetuta blocca il rilascio anche se le due lingue coincidono', () => {
	const twice = '### Fixed\n- a\n\n### Added\n- b\n\n### Fixed\n- c';
	const errors = changelogStructureErrors(twice, twice);
	assert.equal(errors.length, 2);
	assert.ok(errors.every((error) => error.includes('«Fixed» ripetuta')));
});

test('una voce non tradotta viene segnalata', () => {
	const errors = changelogStructureErrors(it, '### Added\n- a\n\n### Fixed\n- b');
	assert.equal(errors.length, 1);
	assert.match(errors[0], /Fixed\(2\).*Fixed\(1\)/);
});

test('ogni voce dichiara la stessa area nelle due lingue (AGG-005)', () => {
	assert.deepEqual(changelogAreaErrors('- **Coda: Ordine** — a', '- **Queue: Order** — a'), []);
	assert.match(changelogAreaErrors('- **Ordine** — a', '- **Queue: Order** — a')[0], /CHANGELOG\.md: voce senza/);
	assert.match(changelogAreaErrors('- **Cucina: Ordine** — a', '- **Queue: Order** — a')[0], /CHANGELOG\.md: voce senza/);
	assert.match(changelogAreaErrors('- **Git: Rami** — a', '- **Queue: Order** — a')[0], /area diversa/);
});

test('note oltre il limite di GitHub bloccano il rilascio', () => {
	const long = `### Added\n- ${'x'.repeat(RELEASE_NOTES_LIMIT / 2)}`;
	const errors = changelogStructureErrors(long, long);
	assert.equal(errors.length, 1);
	assert.match(errors[0], /GitHub ne accetta al massimo 125000/);
});
