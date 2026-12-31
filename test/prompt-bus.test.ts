/// <reference types="node" />
/// <reference lib="es2020" />
/**
 * Suite di test per PromptBus: architettura unificata e resiliente per interazioni utente pendenti.
 *
 * 1. Registrazione, arricchimento e consultazione delle richieste (`registerRequest`, `getPendings`).
 * 2. Risoluzione atomica con semantica First-Response-Wins (`resolveRequest`).
 * 3. Annullamento atomico (`cancelRequest`).
 * 4. Resilienza ai reload e crash della WebView tramite persistenza locale temporanea.
 * 5. Sincronizzazione inter-finestra tra Main e Companion (notifiche e first-response-wins cross-window).
 * 6. Apertura tardiva della Companion e recupero immediato dello stato pendente.
 * 7. Normalizzazione delle risposte utente (`normalizePromptAnswer`).
 * 8. Filtraggio per progetto, pulizia e gestione delle scadenze (deadline / TTL).
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PromptBus, canRestorePrompt, type PromptBusStorage } from '../src/lib/agent/promptBus.ts';
import { normalizePromptAnswer } from '../src/lib/agent/askAnswers.ts';
import type { AskFormDraft } from '../src/lib/agent/askForm.ts';

function createMockStorage(): PromptBusStorage {
	const map = new Map<string, string>();
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, val: string) => map.set(key, val),
		removeItem: (key: string) => map.delete(key)
	};
}

interface MockBusChannel {
	broadcast: <T>(event: string, payload: T) => Promise<void>;
	listen: <T>(event: string, handler: (payload: T) => void) => Promise<(() => void) | null>;
	emitToListeners: <T>(event: string, payload: T) => void;
}

function createMockBusChannel(): MockBusChannel {
	const listeners = new Map<string, Set<(payload: unknown) => void>>();
	return {
		broadcast: async <T>(event: string, payload: T) => {
			const set = listeners.get(event);
			if (set) {
				for (const handler of set) {
					handler(payload);
				}
			}
		},
		listen: async <T>(event: string, handler: (payload: T) => void) => {
			if (!listeners.has(event)) {
				listeners.set(event, new Set());
			}
			const set = listeners.get(event)!;
			set.add(handler as (payload: unknown) => void);
			return () => {
				set.delete(handler as (payload: unknown) => void);
			};
		},
		emitToListeners: <T>(event: string, payload: T) => {
			const set = listeners.get(event);
			if (set) {
				for (const handler of set) {
					handler(payload);
				}
			}
		}
	};
}

describe('PromptBus: Architettura e Resilienza Input Pendenti', () => {
	let storage: PromptBusStorage;
	let channel: MockBusChannel;

	beforeEach(() => {
		storage = createMockStorage();
		channel = createMockBusChannel();
	});

	describe('1. Registrazione, arricchimento e interrogazione', () => {
		it('registra correttamente una nuova richiesta ask e la rende visibile in getPendings', () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });

			const req = bus.registerRequest({
				requestId: 'req-1',
				projectId: 'proj-areait',
				kind: 'ask',
				method: 'select',
				title: 'Quale zona aggiornare?',
				options: ['Cuneo', 'Alba', 'Bra']
			});

			assert.equal(req.requestId, 'req-1');
			assert.equal(req.projectId, 'proj-areait');
			assert.equal(req.status, 'pending');
			assert.equal(req.title, 'Quale zona aggiornare?');
			assert.deepEqual(req.options, ['Cuneo', 'Alba', 'Bra']);

			const pendings = bus.getPendings();
			assert.equal(pendings.length, 1);
			assert.equal(pendings[0].requestId, 'req-1');
			assert.equal(bus.hasPending('req-1'), true);
		});

		it('arricchisce una richiesta pendente se arrivano dettagli aggiuntivi senza duplicare o resettare', () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });

			bus.registerRequest({
				requestId: 'req-2',
				projectId: 'proj-flotta',
				title: 'Richiesta mezzo',
				method: 'select',
				options: ['Auto 1', 'Auto 2']
			});

			// Arriva l'arricchimento con le domande complete e toolCallId
			const enriched = bus.registerRequest({
				requestId: 'req-2',
				projectId: 'proj-flotta',
				title: 'Richiesta mezzo (1/2)',
				method: 'select',
				toolCallId: 'call-99',
				questions: [
					{ id: 'q1', question: 'Quale auto?', options: [{ label: 'Auto 1' }, { label: 'Auto 2' }] }
				],
				questionIndex: 0,
				totalQuestions: 2
			});

			assert.equal(enriched.requestId, 'req-2');
			assert.equal(enriched.toolCallId, 'call-99');
			assert.equal(enriched.totalQuestions, 2);
			assert.equal(enriched.status, 'pending');

			// Non devono esserci duplicati
			assert.equal(bus.getPendings().length, 1);
		});

		it('filtra per progetto in modo isolato tramite getPendingsForProject', () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });

			bus.registerRequest({ requestId: 'r1', projectId: 'proj-A', title: 'Domanda A' });
			bus.registerRequest({ requestId: 'r2', projectId: 'proj-B', title: 'Domanda B' });
			bus.registerRequest({ requestId: 'r3', projectId: 'proj-A', title: 'Domanda A2' });

			assert.equal(bus.getPendings().length, 3);
			assert.equal(bus.getPendingsForProject('proj-A').length, 2);
			assert.equal(bus.getPendingsForProject('proj-B').length, 1);
			assert.equal(bus.getPendingsForProject('proj-C').length, 0);
		});
	});

	describe('2. Semantica First-Response-Wins e Risoluzione Atomica', () => {
		it('risolve la richiesta al primo arrivo e rifiuta risposte concorrenti successive', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });
			let responderCalls = 0;
			let answeredValue = '';

			bus.registerRequest({
				requestId: 'req-atomic',
				projectId: 'proj-1',
				title: 'Confermi?',
				method: 'confirm',
				responder: async (ans) => {
					responderCalls++;
					if ('confirmed' in ans) answeredValue = String(ans.confirmed);
					return true;
				}
			});

			// Prima risposta: vince
			const first = await bus.resolveRequest('req-atomic', { action: 'confirm', confirmed: true });
			assert.equal(first, true, 'la prima risposta deve essere accettata con successo');
			assert.equal(responderCalls, 1);
			assert.equal(answeredValue, 'true');

			const reqAfter = bus.getRequest('req-atomic');
			assert.equal(reqAfter?.status, 'resolved');

			// Seconda risposta concorrente (es. utente ha cliccato contemporaneamente altrove)
			const second = await bus.resolveRequest('req-atomic', { action: 'confirm', confirmed: false });
			assert.equal(second, false, 'la seconda risposta deve essere scartata atomicamente');
			assert.equal(responderCalls, 1, 'il responder non deve essere invocato una seconda volta');

			// Tentativo di cancellazione su richiesta gia risolta
			const cancelAttempt = await bus.cancelRequest('req-atomic');
			assert.equal(cancelAttempt, false, 'non e possibile cancellare una richiesta gia risolta');
		});

		it('annulla la richiesta e rifiuta successive risoluzioni o cancellazioni', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });
			let cancelResponderCalled = false;

			bus.registerRequest({
				requestId: 'req-cancel-1',
				projectId: 'proj-1',
				title: 'Annulla test',
				responder: async (ans) => {
					if ('action' in ans && ans.action === 'cancel') {
						cancelResponderCalled = true;
					}
					return true;
				}
			});

			const cancelled = await bus.cancelRequest('req-cancel-1');
			assert.equal(cancelled, true);
			assert.equal(cancelResponderCalled, true);
			assert.equal(bus.getRequest('req-cancel-1')?.status, 'cancelled');

			// Tentativo ulteriore
			const secondCancel = await bus.cancelRequest('req-cancel-1');
			assert.equal(secondCancel, false);

			const resolveAfterCancel = await bus.resolveRequest('req-cancel-1', { action: 'select', value: 'X' });
			assert.equal(resolveAfterCancel, false);
		});
	});

	describe('3. Resilienza a Crash WebView e Ricaricamenti (Persistenza Temporanea)', () => {
		it('salva le richieste pendenti nello storage e le recupera dopo un reload simulato', async () => {
			// Simulazione della webview pre-reload
			const busPreReload = new PromptBus({
				storage,
				broadcast: channel.broadcast,
				listen: channel.listen
			});

			busPreReload.registerRequest({
				requestId: 'req-survivor',
				projectId: 'proj-areait',
				kind: 'ask',
				method: 'select',
				title: 'Scegli la stampante',
				options: ['LaserJet 1', 'DeskJet 2'],
				questionIndex: 0,
				totalQuestions: 1
			});

			assert.equal(busPreReload.getPendings().length, 1);

			// Simulazione del reload della WebView2 (l'istanza JavaScript precedente muore completamente)
			busPreReload.destroy();

			// Nuova istanza creata dopo il reload con lo stesso storage
			const busPostReload = new PromptBus({
				storage,
				broadcast: channel.broadcast,
				listen: channel.listen
			});

			// Le richieste pendenti devono essere recuperate immediatamente
			const pendings = busPostReload.getPendings();
			assert.equal(pendings.length, 1, 'la richiesta deve sopravvivere al reload della WebView');
			assert.equal(pendings[0].requestId, 'req-survivor');
			assert.equal(pendings[0].title, 'Scegli la stampante');
			assert.deepEqual(pendings[0].options, ['LaserJet 1', 'DeskJet 2']);

			// Il responder puo essere riagganciato dalla nuova sessione riaperta
			let responderInvoked = false;
			const reattached = busPostReload.attachResponder('req-survivor', async () => {
				responderInvoked = true;
				return true;
			});
			assert.equal(reattached, true);

			// Risolvendo la richiesta dopo il reload, il responder viene eseguito e lo storage viene ripulito
			await busPostReload.resolveRequest('req-survivor', { action: 'select', value: 'LaserJet 1' });
			assert.equal(responderInvoked, true);
			assert.equal(busPostReload.getPendings().length, 0);

			// Un terzo avvio trovera lo storage pulito
			const busThird = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });
			assert.equal(busThird.getPendings().length, 0, 'le richieste risolte non devono persistere come pendenti');
		});

		it('scarta automaticamente richieste scadute oltre il TTL (24 ore)', () => {
			const staleTime = Date.now() - 25 * 60 * 60 * 1000;
			storage.setItem(
				'omp-studio-pending-prompts',
				JSON.stringify([
					{
						requestId: 'stale-1',
						projectId: 'proj-old',
						title: 'Vecchia domanda',
						createdAt: staleTime,
						options: []
					}
				])
			);

			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen });
			assert.equal(bus.getPendings().length, 0, 'le richieste stantie oltre 24h devono essere scartate');
		});
	});

	describe('4. Sincronizzazione atomica tra Finestra Principale e Companion', () => {
		it('trasmette la risoluzione da Companion a Finestra Principale e chiude su entrambe', async () => {
			// Simuliamo due finestre separate: Finestra Principale (A) e Companion (B)
			const channelAB = createMockBusChannel();

			const mainBus = new PromptBus({
				storage,
				broadcast: channelAB.broadcast,
				listen: channelAB.listen,
				autoInit: false
			});
			await mainBus.init();

			const companionBus = new PromptBus({
				storage,
				broadcast: channelAB.broadcast,
				listen: channelAB.listen,
				autoInit: false
			});
			await companionBus.init();

			let mainResponderAnswer = '';
			mainBus.registerRequest({
				requestId: 'req-cross',
				projectId: 'proj-shared',
				title: 'Conferma rilascio?',
				method: 'confirm',
				responder: async (ans) => {
					if ('confirmed' in ans) mainResponderAnswer = String(ans.confirmed);
					return true;
				}
			});

			// Companion vede la richiesta (tramite storage o registrazione remota)
			assert.equal(companionBus.hasPending('req-cross'), true);

			// L'utente risponde dalla Finestra Companion
			const resFromCompanion = await companionBus.resolveRequest('req-cross', {
				action: 'confirm',
				confirmed: true
			});
			assert.equal(resFromCompanion, true);

			// Main window deve aver ricevuto la risoluzione ed eseguito il suo responder verso OMP
			assert.equal(mainResponderAnswer, 'true', 'il responder della sessione principale deve essere stato eseguito');
			assert.equal(mainBus.getRequest('req-cross')?.status, 'resolved');
			assert.equal(mainBus.getPendings().length, 0);
			assert.equal(companionBus.getPendings().length, 0);

			// Se l'utente tenta di rispondere subito dopo da Main, la chiamata viene respinta
			const lateMainAnswer = await mainBus.resolveRequest('req-cross', { action: 'confirm', confirmed: false });
			assert.equal(lateMainAnswer, false, 'seconda risposta respinta atomicamente (first-response-wins)');
		});

		it('all\'apertura tardiva della Companion, le richieste pendenti vengono recuperate e sincronizzate', async () => {
			const channelLate = createMockBusChannel();

			// 1. Finestra Principale attiva
			const mainBus = new PromptBus({
				storage,
				broadcast: channelLate.broadcast,
				listen: channelLate.listen,
				autoInit: false
			});
			await mainBus.init();

			mainBus.registerRequest({
				requestId: 'req-late',
				projectId: 'proj-areait',
				title: 'Domanda prima dell\'apertura companion',
				method: 'select',
				options: ['Opzione 1', 'Opzione 2']
			});

			assert.equal(mainBus.getPendings().length, 1);

			// 2. Companion si apre successivamente
			const lateCompanionBus = new PromptBus({
				storage,
				broadcast: channelLate.broadcast,
				listen: channelLate.listen,
				autoInit: false
			});
			await lateCompanionBus.init();

			// La Companion deve possedere immediatamente la richiesta pendente
			const companionPendings = lateCompanionBus.getPendings();
			assert.equal(companionPendings.length, 1, 'la Companion deve acquisire la richiesta pendente');
			assert.equal(companionPendings[0].requestId, 'req-late');
			assert.equal(companionPendings[0].title, 'Domanda prima dell\'apertura companion');
		});
	});

	describe('4b. Domande fantasma', () => {
		it("all'avvio della finestra principale una voce stantia non torna pending", async () => {
			const previousRun = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			previousRun.registerRequest({
				requestId: 'req-ghost',
				projectId: 'proj',
				owner: 'rpc:3',
				title: 'Domanda di un processo morto',
				options: ['A', 'B']
			});
			previousRun.destroy();

			const cancelled: string[] = [];
			await channel.listen<{ requestId: string }>('studio-prompt-cancelled', (p) => cancelled.push(p.requestId));
			const main = new PromptBus({
				storage,
				broadcast: channel.broadcast,
				listen: channel.listen,
				autoInit: false,
				expireRestored: true
			});
			assert.equal(main.getPendings().length, 0);
			assert.equal(main.hasPending('req-ghost'), false);
			assert.equal(main.getRequest('req-ghost')?.status, 'expired');
			assert.deepEqual(cancelled, ['req-ghost'], 'le altre finestre chiudono la stessa voce');
			await main.init();
			assert.equal(main.getPendings().length, 0, 'la rilettura in init non la resuscita');

			// La Companion aperta dopo legge lo stesso storage: niente piu' voci pendenti.
			const companion = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			assert.equal(companion.getPendings().length, 0);
		});

		it('le richieste registrate nel runtime corrente conservano il processo proprietario', () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			const req = bus.registerRequest({ requestId: 'r1', projectId: 'p', owner: 'rpc:7', title: 'T' });
			assert.equal(req.owner, 'rpc:7');
		});

		it('canRestorePrompt: solo voci pendenti della stessa sessione senza un\'altra domanda viva', () => {
			const base = { status: 'pending' as const, projectId: 'Proj', laneId: 'main', sessionId: 's1', requestId: 'r1' };
			const session = { projectKey: 'proj', laneId: null, sessionId: 's1', livePendingId: null };
			assert.equal(canRestorePrompt(base, session), true);
			assert.equal(canRestorePrompt({ ...base, status: 'cancelled' }, session), false, 'cancel partito da noi: niente eco');
			assert.equal(canRestorePrompt({ ...base, status: 'expired' }, session), false);
			assert.equal(canRestorePrompt({ ...base, sessionId: 's2' }, session), false);
			assert.equal(canRestorePrompt(base, { ...session, livePendingId: 'r9' }), false);
			assert.equal(canRestorePrompt(base, { ...session, livePendingId: 'r1' }), true);
			assert.equal(canRestorePrompt({ ...base, laneId: 'lane-2' }, session), false);
		});

		it('una cancellazione locale con fromResponder non richiama il responder (nessuna eco verso omp)', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			let calls = 0;
			bus.registerRequest({
				requestId: 'r2',
				projectId: 'p',
				title: 'T',
				responder: async () => {
					calls++;
					return true;
				}
			});
			assert.equal(await bus.cancelRequest('r2', undefined, true), true);
			assert.equal(calls, 0);
		});
	});

	// ASK-009: la bozza viaggia da una finestra all'altra e puo' arrivare dopo
	// che la richiesta e' stata risolta. Riscriverla la faceva restare in
	// `formDrafts` per sempre (fino a ~700 KB con immagini base64), perche'
	// nessun `closeRequest` sarebbe piu' passato da lei.
	describe('4c. Bozze che arrivano tardi', () => {
		it('una bozza dopo la risoluzione non viene memorizzata', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			await bus.init();
			bus.registerRequest({
				requestId: 'req-draft',
				projectId: 'p1',
				method: 'form',
				title: 'Modulo',
				responder: async () => true
			});
			assert.equal(await bus.resolveRequest('req-draft', { action: 'cancel' }), true);

			// Una Companion in ritardo annuncia la bozza che aveva in mano.
			await channel.broadcast('studio-prompt-draft-updated', {
				requestId: 'req-draft',
				draft: { data: { campo: 'valore' }, annotations: [], other: {} }
			});

			assert.equal(bus.getFormDraft('req-draft'), undefined, 'la bozza di una richiesta chiusa non torna');
			assert.equal(bus.getRequest('req-draft')?.formDraft, undefined);
		});

		it('una bozza per una richiesta ancora aperta viene memorizzata', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			await bus.init();
			bus.registerRequest({ requestId: 'req-viva', projectId: 'p1', method: 'form', title: 'Modulo' });

			await channel.broadcast('studio-prompt-draft-updated', {
				requestId: 'req-viva',
				draft: { data: { campo: 'valore' }, annotations: [], other: {} }
			});

			assert.deepEqual({ ...bus.getFormDraft('req-viva')?.data }, { campo: 'valore' });
		});

		it('una bozza malformata da un altra finestra viene ignorata', async () => {
			const bus = new PromptBus({ storage, broadcast: channel.broadcast, listen: channel.listen, autoInit: false });
			await bus.init();
			bus.registerRequest({ requestId: 'req-bad', projectId: 'p1', method: 'form', title: 'Modulo' });

			await channel.broadcast('studio-prompt-draft-updated', {
				requestId: 'req-bad',
				draft: { data: {}, annotations: [], other: {}, clarifications: { campo: 3 } }
			});

			assert.equal(bus.getFormDraft('req-bad'), undefined);
		});
	});

	describe('4d. Immagini della bozza fra finestre', () => {
		const DRAFT_EVENT = 'studio-prompt-draft-updated';
		type Wire = { draft: { annotations: { images: { data?: string }[] }[] } };
		const image = (data: string) => ({ type: 'image' as const, data, mimeType: 'image/png' });
		const draftWith = (note: string, ...data: string[]): AskFormDraft => ({
			data: { nota: note },
			annotations: [{ field: 'nota', note: '', images: data.map(image) }],
			other: {}
		});
		const sentData = (wire: Wire) => wire.draft.annotations[0].images.map((item) => item.data);
		const images = (bus: PromptBus) => bus.getFormDraft('r')?.annotations[0].images;

		async function pair() {
			const wires: Wire[] = [];
			let drop = false;
			const broadcast = async <T,>(event: string, payload: T): Promise<void> => {
				if (event === DRAFT_EVENT) {
					wires.push(payload as unknown as Wire);
					if (drop) return;
				}
				await channel.broadcast(event, payload);
			};
			const open = async () => {
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });
				await bus.init();
				return bus;
			};
			const main = await open();
			const companion = await open();
			main.registerRequest({ requestId: 'r', projectId: 'p', method: 'form', title: 'M', responder: async () => true });
			return { main, companion, wires, open, lose: (value: boolean) => { drop = value; } };
		}

		it('il base64 viaggia una volta sola, in entrambi i versi, e lo storage non lo contiene', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			const { main, companion, wires } = await pair();

			main.updateFormDraft('r', draftWith('a', 'AAAA'));
			t.mock.timers.tick(500);
			main.updateFormDraft('r', draftWith('b', 'AAAA', 'BBBB'));
			t.mock.timers.tick(500);
			companion.updateFormDraft('r', draftWith('c', 'BBBB', 'AAAA'));
			t.mock.timers.tick(500);

			assert.deepEqual(wires.map(sentData), [['AAAA'], [undefined, 'BBBB'], [undefined, undefined]]);
			assert.deepEqual(images(main), [image('BBBB'), image('AAAA')]);
			assert.deepEqual(images(companion), [image('BBBB'), image('AAAA')]);
			assert.equal(main.getFormDraft('r')?.data.nota, 'c');
			assert.doesNotMatch(storage.getItem('omp-studio-pending-prompts') ?? '', /AAAA|BBBB/);
		});

		it('un evento perso fa richiedere la bozza intera', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			const { main, companion, wires, lose } = await pair();

			lose(true);
			main.updateFormDraft('r', draftWith('persa', 'AAAA'));
			t.mock.timers.tick(500);
			lose(false);
			main.updateFormDraft('r', draftWith('dopo', 'AAAA'));
			// Oltre la diffusione (120 ms), prima del reinvio richiesto.
			t.mock.timers.tick(150);
			assert.equal(companion.getFormDraft('r'), undefined, 'una bozza incompleta non si applica');
			t.mock.timers.tick(500);

			assert.deepEqual(sentData(wires.at(-1)!), ['AAAA']);
			assert.equal(companion.getFormDraft('r')?.data.nota, 'dopo');
			assert.deepEqual(images(companion), [image('AAAA')]);
		});

		it('la finestra aperta o ricaricata dopo riceve le immagini al posto della copia da storage', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			const { main, companion, wires, open } = await pair();
			main.updateFormDraft('r', draftWith('a', 'AAAA'));
			t.mock.timers.tick(500);
			companion.destroy();

			const late = await open();
			assert.deepEqual(images(late), [], 'dallo storage arriva la bozza senza immagini');
			await channel.broadcast('studio-prompt-sync-request', {});
			assert.deepEqual(images(late), [image('AAAA')]);

			main.updateFormDraft('r', draftWith('b', 'AAAA'));
			t.mock.timers.tick(500);
			assert.deepEqual(sentData(wires.at(-1)!), ['AAAA']);
			assert.equal(late.getFormDraft('r')?.data.nota, 'b');
			assert.deepEqual(images(late), [image('AAAA')]);
		});

		it('dopo l\'invio dalla Companion non restano bozze ne eventi', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			const { main, companion, wires } = await pair();
			main.updateFormDraft('r', draftWith('a', 'AAAA'));
			t.mock.timers.tick(500);
			companion.updateFormDraft('r', draftWith('b', 'AAAA'));

			assert.equal(await companion.resolveRequest('r', { action: 'cancel' }), true);
			t.mock.timers.tick(1000);

			assert.equal(wires.length, 1);
			assert.equal(main.getFormDraft('r'), undefined);
			assert.equal(companion.getFormDraft('r'), undefined);
		});
	});

	describe('5. Normalizzazione delle risposte utente (normalizePromptAnswer)', () => {
		it('normalizza formati ad azione esplicita e oggetti primitivi', () => {
			assert.deepEqual(normalizePromptAnswer({ action: 'select', value: 'Alba' }), {
				action: 'select',
				value: 'Alba'
			});

			assert.deepEqual(normalizePromptAnswer({ value: 'Cuneo' }), {
				action: 'select',
				value: 'Cuneo'
			});

			assert.deepEqual(normalizePromptAnswer({ confirmed: true }), {
				action: 'confirm',
				confirmed: true
			});

			assert.deepEqual(normalizePromptAnswer({ cancelled: true }), {
				action: 'cancel'
			});

			assert.deepEqual(normalizePromptAnswer({ action: 'cancel' }), {
				action: 'cancel'
			});
		});
	});

	describe('6. Coalescing delle bozze e corse di chiusura', () => {
		const BIG_IMAGE = { type: 'image' as const, data: 'A'.repeat(140_000), mimeType: 'image/png' };
		type DraftPayload = { requestId: string; draft: AskFormDraft; owner?: string | null };

		function formDraft(note: string, withImage = false): AskFormDraft {
			return {
				data: { nota: note },
				annotations: [{ field: 'nota', note: '', images: withImage ? [{ ...BIG_IMAGE }] : [] }],
				other: {}
			};
		}

		function captureEvents() {
			const drafts: DraftPayload[] = [];
			const broadcast = async <T,>(event: string, payload: T): Promise<void> => {
				if (event === 'studio-prompt-draft-updated') {
					// Il ponte finto consegna la busta della bozza cosi' com'e'.
					drafts.push(payload as unknown as DraftPayload);
				}
			};
			return { drafts, broadcast };
		}

		it('20 aggiornamenti ravvicinati con allegato producono una sola diffusione e una sola scrittura', (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			try {
				let writes = 0;
				const map = new Map<string, string>();
				const countedStorage: PromptBusStorage = {
					getItem: (key) => map.get(key) ?? null,
					setItem: (key, value) => {
						writes++;
						map.set(key, value);
					},
					removeItem: (key) => {
						writes++;
						map.delete(key);
					}
				};
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({
					storage: countedStorage,
					broadcast,
					listen: channel.listen,
					autoInit: false
				});
				bus.registerRequest({ requestId: 'req-coalesce', projectId: 'p', method: 'form', title: 'Modulo' });
				const writesAfterRegister = writes;

				for (let i = 0; i < 20; i++) {
					bus.updateFormDraft('req-coalesce', formDraft(`v${i}`, true));
				}

				assert.equal(bus.getFormDraft('req-coalesce')?.data.nota, 'v19', 'stato locale immediato');
				assert.equal(bus.getRequest('req-coalesce')?.formDraft?.data.nota, 'v19');
				assert.equal(drafts.length, 0, 'nessuna diffusione durante la raffica');
				assert.equal(writes, writesAfterRegister, 'nessuna scrittura storage durante la raffica');

				t.mock.timers.tick(500);
				assert.equal(drafts.length, 1, 'una sola diffusione coalescata');
				const payload = drafts[0];
				assert.equal(payload.draft.data.nota, 'v19');
				assert.equal(payload.draft.annotations[0].images[0].data.length, 140_000);
				assert.ok(JSON.stringify(payload).length < 200_000, 'viaggia una bozza, non venti');
				assert.equal(writes, writesAfterRegister + 1, 'una sola scrittura storage');
				const stored = JSON.parse(map.get('omp-studio-pending-prompts') ?? '[]');
				assert.equal(stored[0].formDraft.annotations[0].images.length, 0, 'lo storage resta senza base64');
				assert.equal(stored[0].formDraft.data.nota, 'v19');

				t.mock.timers.tick(1000);
				assert.equal(drafts.length, 1, 'nessun secondo invio dopo il flush');
			} finally {
				t.mock.timers.reset();
			}
		});

		it('risposta e revoca scartano la bozza in attesa senza replay tardivo', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			try {
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });

				bus.registerRequest({
					requestId: 'req-answer',
					projectId: 'p',
					method: 'form',
					title: 'Modulo',
					responder: async () => true
				});
				bus.updateFormDraft('req-answer', formDraft('prima della risposta'));
				assert.equal(await bus.resolveRequest('req-answer', { action: 'cancel' }), true);
				t.mock.timers.tick(1000);
				assert.equal(drafts.length, 0, 'nessuna bozza dopo la risposta');
				assert.equal(bus.getFormDraft('req-answer'), undefined);

				bus.registerRequest({
					requestId: 'req-revoke',
					projectId: 'p',
					method: 'form',
					title: 'Modulo',
					responder: async () => true
				});
				bus.updateFormDraft('req-revoke', formDraft('prima della revoca'));
				assert.equal(await bus.cancelRequest('req-revoke'), true);
				t.mock.timers.tick(1000);
				assert.equal(drafts.length, 0, 'nessuna bozza dopo la revoca');
				assert.equal(bus.getFormDraft('req-revoke'), undefined);
			} finally {
				t.mock.timers.reset();
			}
		});

		it('se il responder rifiuta, la bozza resta e viene diffusa una sola volta', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			try {
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });
				bus.registerRequest({
					requestId: 'req-failed',
					projectId: 'p',
					method: 'form',
					title: 'Modulo',
					responder: async () => false
				});
				bus.updateFormDraft('req-failed', formDraft('v1'));
				bus.updateFormDraft('req-failed', formDraft('v2'));
				assert.equal(await bus.resolveRequest('req-failed', { action: 'cancel' }), false);
				t.mock.timers.tick(500);
				assert.equal(drafts.length, 1);
				assert.equal(drafts[0].draft.data.nota, 'v2');
				assert.equal(bus.getFormDraft('req-failed')?.data.nota, 'v2');
				assert.equal(bus.hasPending('req-failed'), true);
			} finally {
				t.mock.timers.reset();
			}
		});

		it('una modifica locale dopo la risoluzione non risale ne resta in memoria', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			try {
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });
				bus.registerRequest({
					requestId: 'req-late-local',
					projectId: 'p',
					method: 'form',
					title: 'Modulo',
					responder: async () => true
				});
				assert.equal(await bus.resolveRequest('req-late-local', { action: 'cancel' }), true);
				bus.updateFormDraft('req-late-local', formDraft('tardiva'));
				t.mock.timers.tick(1000);
				assert.equal(drafts.length, 0);
				assert.equal(bus.getFormDraft('req-late-local'), undefined);
				assert.equal(bus.getRequest('req-late-local')?.formDraft, undefined);
			} finally {
				t.mock.timers.reset();
			}
		});

		it('una nuova richiesta non eredita la bozza in attesa di quella chiusa', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			try {
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });
				bus.registerRequest({
					requestId: 'req-old',
					projectId: 'p',
					method: 'form',
					title: 'Vecchia',
					responder: async () => true
				});
				bus.updateFormDraft('req-old', formDraft('vecchia'));
				assert.equal(await bus.resolveRequest('req-old', { action: 'cancel' }), true);
				bus.registerRequest({ requestId: 'req-new', projectId: 'p', method: 'form', title: 'Nuova' });
				bus.updateFormDraft('req-new', formDraft('nuova'));
				t.mock.timers.tick(500);
				assert.equal(drafts.length, 1);
				assert.equal(drafts[0].requestId, 'req-new');
				assert.equal(drafts[0].draft.data.nota, 'nuova');
				assert.equal(bus.getFormDraft('req-old'), undefined);
				assert.equal(bus.getFormDraft('req-new')?.data.nota, 'nuova');
			} finally {
				t.mock.timers.reset();
			}
		});

		it('la chiusura o il nascondiglio della finestra porta fuori subito la bozza in attesa', async (t) => {
			t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
			const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
			const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
			const listeners = new Map<string, Set<() => void>>();
			const docListeners = new Map<string, Set<() => void>>();
			const fakeWindow = {
				addEventListener: (type: string, handler: () => void) => {
					const set = listeners.get(type) ?? new Set();
					set.add(handler);
					listeners.set(type, set);
				},
				removeEventListener: (type: string, handler: () => void) => {
					listeners.get(type)?.delete(handler);
				}
			};
			const fakeDocument = {
				visibilityState: 'visible',
				addEventListener: (type: string, handler: () => void) => {
					const set = docListeners.get(type) ?? new Set();
					set.add(handler);
					docListeners.set(type, set);
				},
				removeEventListener: (type: string, handler: () => void) => {
					docListeners.get(type)?.delete(handler);
				}
			};
			Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
			Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });
			try {
				const { drafts, broadcast } = captureEvents();
				const bus = new PromptBus({ storage, broadcast, listen: channel.listen, autoInit: false });
				await bus.init();
				bus.registerRequest({ requestId: 'req-life', projectId: 'p', method: 'form', title: 'Modulo' });

				bus.updateFormDraft('req-life', formDraft('v1'));
				fakeDocument.visibilityState = 'hidden';
				for (const handler of docListeners.get('visibilitychange') ?? []) handler();
				assert.equal(drafts.length, 1);
				assert.equal(drafts[0].draft.data.nota, 'v1');

				bus.updateFormDraft('req-life', formDraft('v2'));
				for (const handler of listeners.get('pagehide') ?? []) handler();
				assert.equal(drafts.length, 2);
				assert.equal(drafts[1].draft.data.nota, 'v2');

				bus.updateFormDraft('req-life', formDraft('v3'));
				bus.destroy();
				assert.equal(drafts.length, 3);
				assert.equal(drafts[2].draft.data.nota, 'v3');
				assert.equal(listeners.get('pagehide')?.size ?? 0, 0, 'i listener si staccano alla distruzione');
				t.mock.timers.tick(1000);
				assert.equal(drafts.length, 3);
			} finally {
				if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
				else Reflect.deleteProperty(globalThis, 'window');
				if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
				else Reflect.deleteProperty(globalThis, 'document');
				t.mock.timers.reset();
			}
		});
	});
});
