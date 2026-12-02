/**
 * T11-A1 (R-MI-61, R-MI-74, F2): il compito di «Allinea tutto» e «Risolvi»
 * parte su QUESTA macchina, non sul titolare dell'auto-avvio.
 *
 * Il task nasce con l'id assoluto del collegamento (la forma di S11-Q2), cosi'
 * `chooseTaskStart` risponde «assegnato a questa copia» anche quando
 * l'auto-avvio e' acceso su un'altra. L'esito `blocked` di un avvio chiesto
 * per evento si annuncia invece di restare invisibile.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { linkStore } from '../src/lib/backend/link.svelte.ts';
import { chooseTaskStart, type StartCopy } from '../src/lib/stores/autoDispatchGate.ts';
import { requestCopyConflictResolution } from '../src/lib/stores/copyConflictTask.ts';
import { machineAlertFeed } from '../src/lib/stores/machineAlertFeed.svelte.ts';
import { notifyTaskStartBlocked, notifyTaskStartOutcome, taskStartNotice } from '../src/lib/stores/taskStartNotice.ts';
import { taskStore } from '../src/lib/stores/tasks.svelte.ts';
import { MAIN_LANE_ID } from '../src/lib/types/lanes.ts';
import type { Project } from '../src/lib/stores/projects.svelte.ts';

const MAC = 'mac-uuid';
const WIN = 'win-uuid';

function project(path: string): Project {
	// La corsia attiva serve a `laneAgentState`: senza, l'enqueue non arriva
	// nemmeno alla scelta della macchina.
	return {
		id: 'project-copy-task',
		name: 'app',
		canonicalProjectPath: path,
		lane: { laneId: MAIN_LANE_ID, surface: 'gui' }
	} as unknown as Project;
}

function startCopy(machineId: string, over: Partial<StartCopy> = {}): StartCopy {
	return {
		machineId,
		projectId: 'project-copy-task',
		projectPath: '/work/app',
		name: machineId === MAC ? 'Mac Studio' : 'PIE-CN-LTC13',
		online: true,
		autoDispatch: false,
		enabledAt: null,
		lastUsed: 100,
		...over
	};
}

describe('Avvio del compito di unione (T11-A1)', () => {
	it('con l auto-avvio acceso su un altra macchina il task di unione parte qui', async () => {
		const previousMachine = linkStore.status.machineId;
		// Un Mac abbinato: l'id assoluto e' quello che il task deve portare.
		linkStore.status.machineId = MAC;
		try {
			const id = await requestCopyConflictResolution({
				project: project('/tmp/omp-copy-task-start'),
				branch: 'main',
				machine: WIN,
				files: ['src/a.ts']
			});
			assert.ok(id);
			const assigned = taskStore.taskById(id)?.machineId;
			assert.equal(assigned, MAC, 'il task porta l id assoluto, non un local che altrove vale io');

			const copies = [
				startCopy(MAC, { self: true }),
				// L'auto-avvio acceso sul PC: senza assegnazione vincerebbe lui.
				startCopy(WIN, { autoDispatch: true, enabledAt: 500 })
			];
			const here = [MAC, 'local'];
			const unassigned = chooseTaskStart(copies, undefined, MAC, here);
			assert.equal(unassigned?.kind === 'copy' ? unassigned.copy.machineId : null, WIN);

			const decision = chooseTaskStart(copies, assigned, MAC, here);
			assert.equal(decision?.kind, 'copy');
			assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : null, MAC);
			assert.equal(decision?.kind === 'copy' ? decision.reason : null, 'assigned');
		} finally {
			linkStore.status.machineId = previousMachine;
		}
	});

	it('un avvio bloccato si vede, con il nome del task e il motivo', () => {
		overwriteGetLocale(() => 'it');
		// La pila puo' avere avvisi di altre prove: si parte da vuota.
		while (machineAlertFeed.current) machineAlertFeed.dismiss();
		notifyTaskStartBlocked({ prompt: 'Risolvi i conflitti di main', title: null, titleHash: null }, 'Principale al lavoro');
		const notice = machineAlertFeed.current;
		assert.ok(notice);
		assert.equal(notice.tone, 'error');
		assert.match(notice.text, /Risolvi i conflitti di main/);
		assert.match(notice.text, /Principale al lavoro/);
		while (machineAlertFeed.current) machineAlertFeed.dismiss();
	});
});

describe('esiti di un avvio segnalati dentro handleRunTask (MI-2, R-MI-76)', () => {
	const task = { prompt: 'Risolvi i conflitti di main', title: null, titleHash: null };

	it('un blocco dice nome del task e motivo', () => {
		overwriteGetLocale(() => 'it');
		const notice = taskStartNotice({ kind: 'blocked', reason: 'Principale al lavoro' }, task);
		assert.ok(notice);
		assert.equal(notice.tone, 'error');
		assert.match(notice.text, /Risolvi i conflitti di main/);
		assert.match(notice.text, /Principale al lavoro/);
	});

	it('un errore porta il messaggio della destinazione, non un testo generico', () => {
		overwriteGetLocale(() => 'it');
		const notice = taskStartNotice({ kind: 'failed', message: 'PIE-CN-LTC13 non e raggiungibile' }, task);
		assert.ok(notice);
		assert.equal(notice.tone, 'error');
		assert.match(notice.text, /PIE-CN-LTC13 non e raggiungibile/);
	});

	it('una conferma in attesa e un avviso, con la frase della macchina', () => {
		overwriteGetLocale(() => 'it');
		const notice = taskStartNotice({
			kind: 'needs_confirmation',
			message: 'Conferma concorrenza agenti richiesta sulla macchina'
		}, task);
		assert.ok(notice);
		assert.equal(notice.tone, 'info');
		assert.match(notice.text, /Risolvi i conflitti di main/);
		assert.match(notice.text, /Conferma concorrenza agenti/);
	});

	it('senza messaggio la conferma parla comunque', () => {
		overwriteGetLocale(() => 'it');
		const notice = taskStartNotice({ kind: 'needs_confirmation' }, task);
		assert.ok(notice);
		assert.ok(notice.text.length > 0);
	});

	it('un avvio riuscito non aggiunge un secondo avviso', () => {
		// La superficie che ha cliccato lo dice gia' (ProjectQueueView) e per
		// una copia remota lo dice `startTaskOnCopy` con la macchina di arrivo.
		while (machineAlertFeed.current) machineAlertFeed.dismiss();
		assert.equal(taskStartNotice({ kind: 'started' }, task), null);
		notifyTaskStartOutcome({ kind: 'started' }, task);
		assert.equal(machineAlertFeed.current, null);
	});
});
