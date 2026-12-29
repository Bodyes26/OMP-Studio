/**
 * Contratto della coda task: solo uno stato che impedisce davvero a omp di
 * ricevere un nuovo comando puo' bloccare il click. La distinzione piu'
 * importante e' tra `pendingUi` (il tool ask sospende il processo) e una
 * domanda dedotta dal testo finale (il processo e' gia' libero). L'auto-run
 * resta piu' prudente e aspetta il verdetto post-turno.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	autoDispatchWaitNote,
	canOpenForTask,
	remoteAutomationGate,
	resolveAutomationGate,
	type GuiGateSnapshot
} from '../src/lib/agent/automationGate.ts';
import { m } from '../src/lib/paraglide/messages.js';

function gui(overrides: Partial<GuiGateSnapshot> = {}): GuiGateSnapshot {
	return {
		ready: true,
		attached: true,
		streaming: false,
		compacting: false,
		blockingQuestion: null,
		quotaBlock: null,
		inferencePending: false,
		inferredQuestion: null,
		...overrides
	};
}

describe('blocco della coda task', () => {
	it('blocca su una richiesta ask e mostra la domanda reale della chat', () => {
		const gate = resolveAutomationGate({
			surface: 'gui',
			busy: false,
			session: gui({
				streaming: true,
				blockingQuestion: 'Quale ambiente vuoi pubblicare?'
			})
		});

		assert.equal(gate.ready, false);
		assert.equal(gate.block, 'question');
		assert.equal(gate.needsAnswer, true);
		assert.match(gate.detail, /Quale ambiente vuoi pubblicare\?/);
	});

	it('lascia la scelta manuale su una domanda dedotta ma sospende l auto-run', () => {
		const gate = resolveAutomationGate({
			surface: 'gui',
			busy: false,
			session: gui({
				inferredQuestion: 'Vuoi che cambi anche il nome del contributor?'
			})
		});

		assert.equal(gate.ready, true);
		assert.equal(gate.autoDispatchReady, false);
		assert.equal(gate.block, 'ready');
		assert.match(gate.note ?? '', /nome del contributor/);
	});

	it('non fa partire l auto-run mentre la classificazione post-turno e in corso', () => {
		const gate = resolveAutomationGate({
			surface: 'gui',
			busy: false,
			session: gui({ inferencePending: true })
		});

		assert.equal(gate.ready, true);
		assert.equal(gate.autoDispatchReady, false);
		assert.equal(gate.note, null);
	});

	it('considera pronto un terminale che ha finito mentre era in background', () => {
		const gate = resolveAutomationGate({
			surface: 'terminal',
			busy: false,
			inputPending: false,
			agentState: 'finished'
		});

		assert.equal(gate.ready, true);
		assert.equal(gate.block, 'ready');
	});

	it('spiega separatamente avvio, lavoro e testo terminale non inviato', () => {
		assert.equal(
			resolveAutomationGate({ surface: 'gui', busy: false, session: gui({ attached: false }) }).block,
			'starting'
		);
		assert.equal(
			resolveAutomationGate({ surface: 'gui', busy: false, session: gui({ streaming: true }) }).block,
			'working'
		);
		assert.equal(
			resolveAutomationGate({ surface: 'terminal', busy: false, inputPending: true, agentState: 'idle' }).block,
			'terminal-input'
		);
	});
});

describe('cancello della coda per una copia su un altra macchina (MI-3)', () => {
	const machine = 'PIE-CN-LTC13';

	it('macchina spenta: blocco, con il nome della macchina', () => {
		const gate = remoteAutomationGate({ machine, online: false, compatible: true, agentsAllowed: true });
		assert.equal(gate.ready, false);
		assert.equal(gate.block, 'offline');
		assert.equal(gate.label, m.machines_state_offline());
		assert.match(gate.detail, new RegExp(machine));
	});

	it('macchina incompatibile: non si legge come spenta (F13)', () => {
		const gate = remoteAutomationGate({ machine, online: true, compatible: false, agentsAllowed: true });
		assert.equal(gate.ready, false);
		assert.equal(gate.block, 'incompatible');
		assert.equal(gate.label, m.machines_state_incompatible());
		assert.notEqual(gate.label, m.machines_state_offline());
		assert.match(gate.detail, new RegExp(machine));
	});

	it('permesso Agenti spento: blocco con il rimedio', () => {
		const gate = remoteAutomationGate({ machine, online: true, compatible: true, agentsAllowed: false });
		assert.equal(gate.ready, false);
		assert.equal(gate.block, 'forbidden');
		assert.match(gate.detail, new RegExp(machine));
		assert.ok(gate.hint.length > 0);
	});

	it('incompatibile batte il permesso: il rimedio giusto e aggiornare', () => {
		const gate = remoteAutomationGate({ machine, online: true, compatible: false, agentsAllowed: false });
		assert.equal(gate.block, 'incompatible');
	});

	it('tutto a posto: pronto, e la riga dice su quale macchina parte', () => {
		const gate = remoteAutomationGate({ machine, online: true, compatible: true, agentsAllowed: true });
		assert.equal(gate.ready, true);
		assert.equal(gate.block, 'ready');
		assert.equal(gate.label, m.machines_start_on({ machine }));
	});
});

describe('avvio di un task sul suo ramo (CMP-020)', () => {
	const gateOf = (session: GuiGateSnapshot | null) => resolveAutomationGate({ surface: 'gui', busy: false, session });

	it('una corsia appena creata parte anche se la sua sessione non e ancora aperta', () => {
		for (const session of [null, gui({ ready: false, attached: false })]) {
			assert.equal(gateOf(session).ready, false);
			assert.equal(canOpenForTask(gateOf(session), { created: true, opening: false }), true);
			assert.equal(canOpenForTask(gateOf(session), { created: true, opening: true }), true);
		}
	});

	it('una corsia gia esistente apre la sessione, ma non scavalca una ripresa in corso', () => {
		assert.equal(canOpenForTask(gateOf(null), { created: false, opening: false }), true);
		const starting = gateOf(gui({ ready: false, attached: false }));
		assert.equal(canOpenForTask(starting, { created: false, opening: false }), true);
		assert.equal(canOpenForTask(starting, { created: false, opening: true }), false);
	});

	it('lavoro, domande e quota restano blocchi', () => {
		for (const state of [{ streaming: true }, { blockingQuestion: 'Quale?' }, { quotaBlock: 'finita' }]) {
			assert.equal(canOpenForTask(gateOf(gui(state)), { created: true, opening: false }), false);
		}
	});
});

describe('motivo dell attesa con l auto-avvio acceso (R-MI-18)', () => {
	it('dice che cosa occupa la Principale e perche non nasce un altro ramo', () => {
		const manual = autoDispatchWaitNote('manual-lanes-active', m.gate_detail_working());
		assert.ok(manual.includes(m.gate_detail_working()));
		const auto = autoDispatchWaitNote('auto-slot-busy', m.gate_detail_working());
		assert.ok(auto.includes(m.gate_detail_working()));
		assert.notEqual(manual, auto);
		assert.equal(autoDispatchWaitNote('main-blocked', 'quota'), m.dispatch_main_blocked({ detail: 'quota' }));
	});
});
