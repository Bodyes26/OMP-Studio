/**
 * D-C3 / MI-10: le automazioni di un progetto dell'altra macchina sono quelle
 * di quella macchina, come i modelli di una sessione remota. Leggere, salvare e
 * prenotare un progetto remoto sul disco di questa sbagliava tre cose: mostrava
 * regole che di la' non esistono, salvava modifiche nel database sbagliato e
 * lasciava partire un task mentre l'automazione lavorava altrove.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AutomationsStore } from '../src/lib/automations/store.svelte.ts';
import { LOCAL_MACHINE, updateLinkedMachines } from '../src/lib/backend/ipc.ts';
import type {
	AutomationDraft,
	AutomationExecution,
	AutomationOccurrence,
	AutomationSnapshot,
	ResolvedAutomationTarget
} from '../src/lib/automations/types.ts';

const MAC = 'mac-uuid';
const REMOTE_PATH = '/Users/maurizio/remote-project';

interface Call {
	command: string;
	args?: unknown;
	machine?: string;
}

/** Risposte per comando, decise dal test: il resto e' rumore del collegamento. */
type Reply = (call: { command: string; machine?: string }) => unknown;

function snapshot(over: Partial<AutomationSnapshot> = {}): AutomationSnapshot {
	return {
		definitions: [],
		drafts: [],
		runs: [],
		settings: {} as AutomationSnapshot['settings'],
		projects: [],
		monitoringSince: 0,
		errors: [],
		nextRuns: {},
		...over
	};
}

function runningRun(path: string, machineLabel: string): AutomationOccurrence {
	const targets: ResolvedAutomationTarget[] = [
		{ key: path, projectId: null, path, name: 'remote', kind: 'project' }
	];
	const execution: AutomationExecution = {
		id: `exec-${machineLabel}`,
		runId: `run-${machineLabel}`,
		targets,
		state: 'running',
		reason: null,
		startedAt: 1,
		finishedAt: null,
		exitCode: null,
		model: null,
		sessionId: null,
		result: null,
		question: null,
		humanDeadline: null,
		outputTruncated: false
	};
	return {
		id: `run-${machineLabel}`,
		automationId: 'automation-1',
		revision: 1,
		name: 'notte',
		scheduledAt: 1,
		createdAt: 1,
		deadline: 2,
		state: 'running',
		reasons: [],
		targets,
		executions: [execution],
		definition: {} as AutomationOccurrence['definition'],
		acknowledged: false,
		requiresReview: false
	};
}

/**
 * Finta finestra Tauri: `invoke` registra la chiamata e risponde secondo il
 * comando. Le chiamate di instradamento arrivano come `link_invoke`, e solo
 * quelle dichiarano la macchina: e' il punto del test.
 */
function installWindow(reply: Reply): Call[] {
	const calls: Call[] = [];
	const internals = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: async (command: string, args?: unknown) => {
			if (command.startsWith('plugin:event|')) return 1;
			let machine: string | undefined;
			let inner = command;
			let innerArgs = args;
			if (command === 'link_invoke') {
				const body = args as { machine: string; command: string; args?: unknown };
				machine = body.machine;
				inner = body.command;
				innerArgs = body.args;
			}
			calls.push({ command: inner, args: innerArgs, machine });
			return reply({ command: inner, machine });
		}
	};
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: {
			__TAURI_INTERNALS__: internals,
			// `listen` si disiscrive passando da qui: senza, `destroy` lascia
			// promesse rifiutate che il runner segnala come guasti.
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
			setTimeout,
			clearTimeout
		}
	});
	return calls;
}

function removeWindow(): void {
	Reflect.deleteProperty(globalThis, 'window');
}

describe('Automazioni sulla macchina del progetto (D-C3)', () => {
	let store: AutomationsStore;

	beforeEach(() => {
		updateLinkedMachines([{ id: MAC, name: 'MacBook', online: true, compatible: true }]);
		store = new AutomationsStore();
	});

	afterEach(() => {
		store.destroy();
		updateLinkedMachines([]);
		removeWindow();
	});

	it('un progetto remoto mostra e salva le regole di quella macchina', async () => {
		const calls = installWindow(({ command, machine }) => {
			if (command !== 'automations_snapshot') return null;
			return machine === MAC
				? snapshot({ definitions: [{ id: 'remota' } as never] })
				: snapshot({ definitions: [{ id: 'locale' } as never] });
		});

		store.open(REMOTE_PATH, MAC);
		await store.ensureMachine(MAC);

		assert.equal(store.machine, MAC, 'la vista resta sulla macchina del progetto');
		assert.deepEqual(store.definitions.map((definition) => definition.id), ['remota']);
		const reads = calls.filter((call) => call.command === 'automations_snapshot');
		assert.ok(reads.length > 0, 'lo snapshot e letto');
		assert.ok(reads.every((call) => call.machine === MAC), 'solo dalla macchina del progetto');
		assert.equal(store.snapshotFor(LOCAL_MACHINE), null, 'il disco di questa non e stato toccato');

		const draft = { id: 'draft-1' } as AutomationDraft;
		await store.saveDraft(draft);
		const save = calls.find((call) => call.command === 'automations_save_draft');
		assert.equal(save?.machine, MAC, 'la modifica va scritta la, non qui');
	});

	it('un progetto di questa macchina resta locale, senza passare dal collegamento', async () => {
		const calls = installWindow(() => snapshot({ definitions: [{ id: 'locale' } as never] }));

		store.open('/Users/maurizio/local-project', LOCAL_MACHINE);
		await store.ensureMachine(LOCAL_MACHINE);

		assert.equal(store.machine, LOCAL_MACHINE);
		assert.deepEqual(store.definitions.map((definition) => definition.id), ['locale']);
		const reads = calls.filter((call) => call.command === 'automations_snapshot');
		assert.ok(reads.length > 0);
		assert.ok(reads.every((call) => call.machine === undefined), 'chiamata diretta, nessun link_invoke');
	});

	it('la prenotazione di un progetto remoto si legge dal suo snapshot, non dal disco locale', async () => {
		installWindow(({ command, machine }) => {
			if (command !== 'automations_snapshot') return null;
			return machine === MAC ? snapshot({ runs: [runningRun(REMOTE_PATH, 'mac')] }) : snapshot();
		});

		await store.ensureMachine(LOCAL_MACHINE);
		assert.equal(
			store.projectIsReserved(REMOTE_PATH, MAC), false,
			'prima di leggere quella macchina non si inventa una prenotazione'
		);

		await store.ensureMachine(MAC);
		assert.equal(store.projectIsReserved(REMOTE_PATH, MAC), true, 'la macchina che esegue la vede');
		assert.equal(
			store.projectIsReserved(REMOTE_PATH), false,
			'lo stesso percorso su questa macchina non e prenotato: sono due tessere'
		);
		assert.equal(store.activeRunsFor(REMOTE_PATH, MAC).length, 1);

		// Tornando a questa macchina la lettura remota resta, ma non diventa locale.
		await store.ensureMachine(LOCAL_MACHINE);
		assert.equal(store.projectIsReserved(REMOTE_PATH), false);
		assert.equal(store.projectIsReserved(REMOTE_PATH, MAC), true, 'la copia letta resta disponibile');
	});
});
