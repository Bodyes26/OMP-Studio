/**
 * GitUi-01: i dialoghi distruttivi o di creazione della barra dei rami sono
 * legati al progetto che li ha aperti (RAM-015, RAM-017, RAM-020): se il
 * progetto attivo cambia, il dialogo si chiude senza agire sul nuovo.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	dialogForProject,
	dialogOwnerFor,
	dialogOwnedBy
} from '../src/lib/lanes/projectDialog.ts';

const projectA = { id: 'progetto-a', machineId: 'mac' };
const projectB = { id: 'progetto-b', machineId: 'mac' };

describe('GitUi-01: dialoghi legati al progetto che li ha aperti', () => {
	it('un dialogo aperto sul progetto A non appartiene al progetto B', () => {
		const target = { owner: dialogOwnerFor(projectA), laneId: 'wt-1' };
		assert.equal(dialogOwnedBy(target.owner, projectA), true);
		assert.equal(dialogOwnedBy(target.owner, projectB), false);
		assert.equal(dialogForProject(target, projectB), null);
	});

	it('lo stesso id su una macchina diversa non e lo stesso progetto', () => {
		const owner = dialogOwnerFor({ id: 'progetto-a', machineId: 'pc' });
		assert.equal(dialogOwnedBy(owner, { id: 'progetto-a', machineId: 'mac' }), false);
	});

	it('il bersaglio resta utilizzabile solo per il progetto attivo', () => {
		const target = { owner: dialogOwnerFor(projectA), laneId: 'wt-1' };
		assert.equal(dialogForProject(target, projectA), target);
		assert.equal(dialogForProject(null, projectA), null);
	});
});
