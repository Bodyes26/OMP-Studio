import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { limitWrites } from '../scripts/paraglide-writes.js';

test('scrive tutti i file senza superare il tetto di scritture insieme', async () => {
	let open = 0;
	let peak = 0;
	const written: string[] = [];
	const writes = limitWrites(async (path: string) => {
		peak = Math.max(peak, ++open);
		await setImmediate();
		written.push(path);
		open--;
	}, 4);
	await Promise.all(Array.from({ length: 50 }, (_, index) => writes.writeFile(`f${index}`, '')));
	assert.equal(peak, 4);
	assert.equal(new Set(written).size, 50);
	writes.check();
});

test('un errore di scrittura ignorato dal chiamante ferma comunque la build', async () => {
	const writes = limitWrites(async (path: string) => {
		if (path === 'rotto') throw new Error('EMFILE');
	}, 1);
	await Promise.allSettled(['a', 'rotto', 'b'].map((path) => writes.writeFile(path, '')));
	assert.throws(() => writes.check(), /EMFILE/);
	writes.check();
});
