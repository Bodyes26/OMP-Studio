/**
 * COM-010 — La creazione di una corsia o di un prototipo vive nella riga
 * corsie: scheda in attesa, poi scheda in errore con motivo e «Riprova»/
 * «Scarta». Qui si prova il contratto dello store che le disegna, senza
 * finestre: lo stesso tentativo viene ripetuto e l'errore resta sulla voce.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { laneCreations } from '../src/lib/lanes/laneCreations.svelte.ts';

/** I tentativi girano su microtask: nessun timer da attendere. */
async function settle() {
	for (let i = 0; i < 5; i++) await Promise.resolve();
}

function reset() {
	for (const item of [...laneCreations.items]) laneCreations.discard(item.id);
}

describe('laneCreations — scheda di creazione della riga corsie (COM-010)', () => {
	beforeEach(reset);

	it('mostra la scheda in attesa della sua corsia e poi l\'errore con il motivo', async () => {
		const gate = Promise.withResolvers<void>();
		const id = laneCreations.start({
			projectId: 'project-1',
			kind: 'prototype',
			label: 'Nuovo prototipo',
			run: () => gate.promise
		});

		const pending = laneCreations.forProject('project-1');
		assert.equal(pending.length, 1);
		assert.equal(pending[0]?.status, 'pending');
		assert.equal(laneCreations.forProject('project-2').length, 0);

		gate.reject(new Error('lab workspace path already exists'));
		await settle();

		const failed = laneCreations.forProject('project-1')[0];
		assert.equal(failed?.id, id);
		assert.equal(failed?.status, 'error');
		assert.equal(failed?.error, 'lab workspace path already exists');
	});

	it('Riprova ripete lo stesso tentativo e toglie la scheda quando riesce', async () => {
		let attempts = 0;
		const id = laneCreations.start({
			projectId: 'project-1',
			kind: 'lane',
			label: 'Nuova corsia su Mac',
			run: async () => {
				attempts += 1;
				if (attempts === 1) throw new Error('macchina non raggiungibile');
			}
		});
		await settle();
		assert.equal(laneCreations.forProject('project-1')[0]?.status, 'error');

		await laneCreations.retry(id);
		await settle();

		assert.equal(attempts, 2);
		assert.equal(laneCreations.items.length, 0);
	});

	it('un secondo errore resta sulla scheda e arriva a chi ha premuto Riprova', async () => {
		const id = laneCreations.start({
			projectId: 'project-1',
			kind: 'prototype',
			label: 'Nuovo prototipo',
			run: async () => {
				throw new Error('EBUSY: resource busy or locked');
			}
		});
		await settle();

		await assert.rejects(() => laneCreations.retry(id), /EBUSY/);
		assert.equal(laneCreations.forProject('project-1')[0]?.status, 'error');
	});

	it('Scarta toglie la scheda fallita senza lasciare voci', async () => {
		const id = laneCreations.start({
			projectId: 'project-1',
			kind: 'lane',
			label: 'Nuova corsia su Mac',
			run: async () => {
				throw new Error('macchina spenta');
			}
		});
		await settle();

		laneCreations.discard(id);

		assert.equal(laneCreations.items.length, 0);
		assert.equal(laneCreations.forProject('project-1').length, 0);
	});
});
