// Palchi di Studio (PERF-030): tastiera, scorciatoie e copertura.
import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyboardClaim } from '../src/lib/stage/keyboard.ts';
import { forwardsKey } from '../src/lib/stage/bridge.ts';
import { overlaps, samplePoints } from '../src/lib/stage/cover.ts';

const key = (init: Partial<KeyboardEvent>) =>
	({ type: 'keydown', key: 'a', ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, isComposing: false, ...init }) as KeyboardEvent;

test('un focus automatico del palco non tiene la tastiera', () => {
	const claim = new KeyboardClaim();
	assert.equal(claim.keeps(1000), false);
});

test('un clic nel palco tiene la tastiera, anche tornando da un altro programma', () => {
	const claim = new KeyboardClaim();
	claim.allow(1000);
	assert.equal(claim.keeps(1080), true);
	// Molto dopo il clic: la finestra e' tornata davanti e il palco l'aveva gia'.
	assert.equal(claim.keeps(60_000), true);
});

test('dopo il ritorno alla chat un focus automatico non la riprende', () => {
	const claim = new KeyboardClaim();
	claim.allow(1000);
	assert.equal(claim.keeps(1010), true);
	claim.release();
	assert.equal(claim.keeps(5000), false);
});

test('un clic vecchio non giustifica un fuoco arrivato dopo', () => {
	const claim = new KeyboardClaim();
	claim.allow(1000);
	assert.equal(claim.keeps(2000), false);
});

test('le scorciatoie passano a Studio, il testo resta nella tavola', () => {
	assert.equal(forwardsKey(key({ key: 'a' })), false);
	assert.equal(forwardsKey(key({ key: 'A' })), false);
	assert.equal(forwardsKey(key({ key: 'Enter' })), false);
	assert.equal(forwardsKey(key({ key: 'Tab', ctrlKey: true })), true);
	assert.equal(forwardsKey(key({ key: 'k', metaKey: true })), true);
	assert.equal(forwardsKey(key({ key: 'Escape' })), true);
	assert.equal(forwardsKey(key({ key: 'F1' })), true);
	// Il rilascio di Ctrl chiude il giro fra i progetti; quello di una lettera no.
	assert.equal(forwardsKey(key({ type: 'keyup', key: 'Control' })), true);
	assert.equal(forwardsKey(key({ type: 'keyup', key: 'a' })), false);
});

test('una scorciatoia gia\' usata dalla tavola o una composizione non passano', () => {
	assert.equal(forwardsKey(key({ key: 'z', metaKey: true, defaultPrevented: true })), false);
	assert.equal(forwardsKey(key({ key: 'e', altKey: true, isComposing: true })), false);
});

test('i punti di prova coprono gli angoli e restano dentro il riquadro', () => {
	const box = { left: 100, top: 50, right: 900, bottom: 650 };
	const points = samplePoints(box);
	assert.ok(points.every(([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom));
	assert.deepEqual(points[0], [102, 52]);
	assert.deepEqual(points.at(-1), [898, 648]);
	assert.deepEqual(samplePoints({ left: 0, top: 0, right: 2, bottom: 2 }), []);
});

test('un menu accanto al palco non lo copre', () => {
	const stage = { left: 400, top: 40, right: 1400, bottom: 800 };
	assert.equal(overlaps(stage, { left: 380, top: 0, right: 420, bottom: 60 }), true);
	assert.equal(overlaps(stage, { left: 0, top: 0, right: 400, bottom: 800 }), false);
	assert.equal(overlaps(stage, { left: 400, top: 0, right: 900, bottom: 40 }), false);
});
