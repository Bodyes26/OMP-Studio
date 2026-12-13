/**
 * R-MI-78 / F5: le conferme di avvio pubblicate da un'altra macchina.
 *
 * Lo snapshot dell'host e' la fonte unica: le voci dello store derivano da li'
 * e la risposta e' un `respond_dispatch` sul progetto di quella macchina. Una
 * conferma che la snapshot non porta piu' e' stata risposta altrove (telefono o
 * l'altra finestra) e il dialogo deve chiudersi da solo.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	collectRemoteConfirmations,
	confirmationForTask,
	profileCandidatesOf,
	respondDispatchCommand,
	type HostConfirmationSnapshot
} from '../src/lib/remote/remoteConfirmations.ts';
import type { RemoteDispatchConfirmation } from '$remote-protocol';

/** Voce di un peer piu' vecchio: non deve piu' comparire ne' essere risposta. */
const legacyConcurrency: Extract<RemoteDispatchConfirmation, { kind: 'concurrency' }> = {
	id: 'conf-1',
	kind: 'concurrency',
	taskId: 'task-1',
	taskTitle: 'Sistemare la coda',
	activeLanes: [
		{ laneId: 'main', title: 'Principale', modelLabel: 'opus', state: 'working' },
		{ laneId: 'lane-2', title: 'Correzione bug', modelLabel: null, state: 'attention' }
	]
};

const localFiles: Extract<RemoteDispatchConfirmation, { kind: 'local_files' }> = {
	id: 'conf-2',
	kind: 'local_files',
	taskId: 'task-2',
	taskTitle: 'Nuova corsia',
	files: [
		{ path: '.env', category: 'dot_env', bytes: 120, suggested: true },
		{ path: 'appsettings.Local.json', category: 'local_settings', bytes: null, suggested: true }
	]
};

const snapshot = (confirmations: RemoteDispatchConfirmation[] | undefined): HostConfirmationSnapshot => ({
	state: {
		projects: [
			{
				id: 'host-proj',
				name: 'OMP Studio',
				...(confirmations === undefined ? {} : { dispatchConfirmations: confirmations })
			}
		]
	}
});

const noCopy = () => null;

describe('Conferme remote viste da questa finestra (R-MI-78, F5)', () => {
	it('la snapshot diventa una voce con macchina, progetto e conferma', () => {
		const entries = collectRemoteConfirmations(
			{ 'mac-uuid': snapshot([localFiles]) },
			() => 'Mac',
			() => 'mac::host-proj'
		);
		assert.equal(entries.length, 1);
		const entry = entries[0]!;
		assert.equal(entry.machineId, 'mac-uuid');
		assert.equal(entry.machineName, 'Mac');
		assert.equal(entry.hostProjectId, 'host-proj');
		assert.equal(entry.localProjectId, 'mac::host-proj');
		assert.equal(entry.projectName, 'OMP Studio');
		assert.equal(entry.confirmation.id, 'conf-2');
	});

	it('una conferma «agenti simultanei» di un peer vecchio viene ignorata', () => {
		const entries = collectRemoteConfirmations(
			{ 'mac-uuid': snapshot([legacyConcurrency]) },
			() => 'Mac',
			noCopy
		);
		assert.deepEqual(entries, []);
	});

	it('un progetto non in barra resta una voce senza tessera, non sparisce', () => {
		// La conferma puo' essere gia' in snapshot prima che la tessera sia disegnata.
		const entries = collectRemoteConfirmations({ 'mac-uuid': snapshot([localFiles]) }, () => 'Mac', noCopy);
		assert.equal(entries.length, 1);
		assert.equal(entries[0]!.localProjectId, null);
	});

	it('quando la snapshot ritira la conferma la vista si chiude da sola', () => {
		const before = collectRemoteConfirmations({ 'mac-uuid': snapshot([localFiles]) }, () => 'Mac', noCopy);
		assert.equal(before.length, 1);
		// Risposta altrove: l'host non pubblica piu' la conferma.
		const after = collectRemoteConfirmations({ 'mac-uuid': snapshot([]) }, () => 'Mac', noCopy);
		assert.deepEqual(after, []);
		// Host senza `state` (snapshot ridotto da una versione incompatibile).
		assert.deepEqual(collectRemoteConfirmations({ 'mac-uuid': { state: null } }, () => 'Mac', noCopy), []);
	});

	it('due macchine pubblicano due voci distinte, con il nome giusto', () => {
		const entries = collectRemoteConfirmations(
			{ 'mac-uuid': snapshot([localFiles]), 'pc-uuid': snapshot([localFiles]) },
			(machineId) => (machineId === 'mac-uuid' ? 'Mac' : 'PC'),
			(machineId) => `${machineId}::host-proj`
		);
		assert.deepEqual(entries.map((entry) => `${entry.machineName}:${entry.confirmation.id}`), ['Mac:conf-2', 'PC:conf-2']);
	});

	it('la conferma di un task su una macchina non vale per l omonimo altrove', () => {
		const entries = collectRemoteConfirmations(
			{ 'mac-uuid': snapshot([legacyConcurrency, localFiles]) },
			() => 'Mac',
			noCopy
		);
		assert.equal(confirmationForTask(entries, 'mac-uuid', 'task-2')?.confirmation.id, 'conf-2');
		assert.equal(confirmationForTask(entries, 'mac-uuid', 'task-1'), null);
		assert.equal(confirmationForTask(entries, 'pc-uuid', 'task-2'), null);
		assert.equal(confirmationForTask(entries, 'mac-uuid', 'task-9'), null);
	});
});

describe('La risposta a una conferma remota (respond_dispatch)', () => {
	it('parte sul progetto della macchina che ha pubblicato la conferma', () => {
		assert.deepEqual(respondDispatchCommand('host-proj', 'conf-1', { action: 'confirm' }), {
			kind: 'respond_dispatch',
			projectId: 'host-proj',
			confirmationId: 'conf-1',
			answer: { action: 'confirm' }
		});
	});

	it('i file locali viaggiano con i percorsi selezionati, anche nessuno', () => {
		assert.deepEqual(respondDispatchCommand('host-proj', 'conf-2', { action: 'files', accepted: ['.env'] }), {
			kind: 'respond_dispatch',
			projectId: 'host-proj',
			confirmationId: 'conf-2',
			answer: { action: 'files', accepted: ['.env'] }
		});
		assert.deepEqual(
			respondDispatchCommand('host-proj', 'conf-2', { action: 'files', accepted: [] }).answer,
			{ action: 'files', accepted: [] }
		);
	});

	it('annullare si risponde senza corpo', () => {
		assert.deepEqual(respondDispatchCommand('host-proj', 'conf-1', { action: 'cancel' }).answer, { action: 'cancel' });
	});
});

describe('Le domande remote nei dialoghi desktop (F5)', () => {
	it('i file locali diventano candidati con la regola del profilo', () => {
		const candidates = profileCandidatesOf(localFiles);
		assert.deepEqual(candidates.map((candidate) => candidate.relativePath), ['.env', 'appsettings.Local.json']);
		assert.deepEqual(candidates.map((candidate) => candidate.rule), ['dot_env', 'local_settings']);
		assert.deepEqual(candidates.map((candidate) => candidate.bytes), [120, 0]);
	});
});
