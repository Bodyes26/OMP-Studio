/**
 * W09 Contract Test: routing deterministico della coda e slot automatico.
 *
 * Difende le invarianti del Gate R27 / PLAN W09:
 * 1. Click su un task: `Principale` libera -> `Principale`; `Principale` al
 *    lavoro -> prompt; `Shift` + click -> nuova corsia senza dialog.
 * 2. La corsia visibile non riceve task che non le sono stati assegnati.
 * 3. Auto-dispatch: un solo slot worktree automatico per progetto, occupato
 *    fino ad archiviazione; le corsie manuali sospendono l'auto-avvio.
 * 4. Nessun soft-cap: il terzo agente parte come il secondo (RAM-002).
 * 5. La coda resta ancorata alla radice canonica anche quando la spedizione
 *    avviene dentro un worktree.
 * 6. Lo storico distingue i lanci `main` dai lanci `worktree`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkStore } from '../src/lib/backend/link.svelte.ts';
import { LaneOrchestrator } from '../src/lib/lanes/laneOrchestrator.svelte.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import {
	decideAutoDispatch,
	decideQueueRoute,
	mainLaneReservations,
	resolveQueueRoot,
	type LaneDispatchSnapshot
} from '../src/lib/lanes/queueDispatch.ts';
import {
	isTaskSessionOrigin,
	taskRunFromOrigin,
	type TaskSessionOrigin
} from '../src/lib/stores/taskSerialization.ts';
import {
	laneRecordFromAgentLane,
	parseLaneStoreDocument,
	serializeLaneStoreDocument,
	type LaneRecord
} from '../src/lib/stores/lanePersistence.ts';
import {
	canonicalProjectPath,
	createMainLane,
	laneId,
	projectId,
	workspacePath
} from '../src/lib/types/lanes.ts';

const PROJECT_ID = projectId('project-1');
const CANONICAL = 'C:/Users/dev/repos/app';

function dispatchProject(surface: 'gui' | 'terminal'): Project {
	return {
		id: PROJECT_ID, name: 'App', label: null, canonicalProjectPath: canonicalProjectPath(CANONICAL),
		hue: 220, colorMode: 'auto',
		lane: createMainLane(PROJECT_ID, canonicalProjectPath(CANONICAL), surface),
		layout: { left: 300, center: 0.6, leftSection: 'files', editorOpen: false },
		lastOpened: 0, autoDispatch: false, taskDefaults: null, worktreeResumeChat: true
	};
}

function mainLane(overrides: Partial<LaneDispatchSnapshot> = {}): LaneDispatchSnapshot {
	return {
		laneId: 'main',
		title: 'Principale',
		origin: 'main',
		status: 'active',
		busy: false,
		...overrides
	};
}

function workLane(
	id: string,
	overrides: Partial<LaneDispatchSnapshot> = {}
): LaneDispatchSnapshot {
	return {
		laneId: id,
		title: `Worktree ${id}`,
		origin: 'manual',
		status: 'active',
		busy: true,
		...overrides
	};
}

describe('W09 — Routing della coda verso le corsie', () => {
	describe('1. Click e Shift+click', () => {
		it('manda il task a Principale quando Principale e\' libera', () => {
			const route = decideQueueRoute({
				lanes: [mainLane()],
				worktreeCapable: true
			});
			assert.deepEqual(route, { kind: 'main' });
		});

		it('una domanda in attesa vince sul lavoro in corso, anche se la chat e\' di un altro computer (ASK-035)', (t) => {
			const orchestrator = new LaneOrchestrator();
			const project = dispatchProject('gui');
			// Progetto di questa macchina, chat guidata da un'altra: run vivo e domanda insieme.
			let working = true;
			let question = true;
			t.mock.method(linkStore, 'laneWorkingRemotely', () => working);
			t.mock.method(linkStore, 'laneQuestionRemotely', () => question);
			assert.equal(orchestrator.laneAgentState(project, 'main'), 'attention');
			question = false;
			assert.equal(orchestrator.laneAgentState(project, 'main'), 'working');

			// Progetto dell'altra macchina, ramo mai aperto qui: parla il suo riepilogo.
			working = false;
			t.after(() => { projectStore.remoteLaneStates = {}; });
			const summary = { projectId: PROJECT_ID, laneId: 'main', agentState: 'working' as const, attention: false, headsUp: null, turn: null };
			projectStore.remoteLaneStates = { [PROJECT_ID]: [summary] };
			assert.equal(orchestrator.laneAgentState(project, 'main'), 'working');
			projectStore.remoteLaneStates = { [PROJECT_ID]: [{ ...summary, attention: true }] };
			assert.equal(orchestrator.laneAgentState(project, 'main'), 'attention');
			assert.equal(orchestrator.laneAgentState(project, 'wt-1'), 'unknown');
		});

		it('non chiede una corsia isolata per una Principale aperta da remoto ma ferma', (t) => {
			const orchestrator = new LaneOrchestrator();
			const project = dispatchProject('gui');
			t.mock.method(linkStore, 'laneBusyRemotely', () => true);
			let working = false;
			t.mock.method(linkStore, 'laneWorkingRemotely', () => working);
			const routeInput = (mode: 'manual' | 'auto') => ({
				lanes: orchestrator.laneDispatchSnapshots(project, mode),
				worktreeCapable: true
			});

			assert.deepEqual(decideQueueRoute(routeInput('manual')), { kind: 'main' });
			assert.deepEqual(decideAutoDispatch(routeInput('auto')), { kind: 'new-lane' });

			working = true;
			assert.deepEqual(decideQueueRoute(routeInput('manual')), { kind: 'prompt' });
		});

		it('auto-avvio: la vista remota ferma non blocca, il lavoro remoto si (R-MI-18)', (t) => {
			const orchestrator = new LaneOrchestrator();
			const project = dispatchProject('gui');
			const saved = linkStore.activity;
			t.after(() => { linkStore.activity = saved; });
			// Con un altro ramo aperto a mano una Principale occupata ferma la coda.
			const decide = (lane: Record<string, unknown>) => {
				linkStore.activity = {
					revision: 1,
					lanes: [{ projectId: String(PROJECT_ID), laneId: 'main', working: false, peerIds: ['pc'], ...lane }]
				};
				return decideAutoDispatch({
					lanes: [...orchestrator.laneDispatchSnapshots(project, 'auto'), workLane('wt-1', { busy: false })],
					worktreeCapable: true
				});
			};
			assert.deepEqual(decide({}), { kind: 'main' });
			const wait = { kind: 'wait', reason: 'manual-lanes-active' };
			assert.deepEqual(decide({ working: true }), wait);
			assert.deepEqual(decide({ question: true }), wait);
			assert.deepEqual(decide({ heldUntil: Date.now() + 60_000 }), wait);
			assert.deepEqual(decide({ heldUntil: Date.now() - 1 }), { kind: 'main' });
		});

		it('ignora lo stato prima del montaggio ma protegge il terminale in attesa di risposta', (t) => {
			const project = dispatchProject('terminal');
			const orchestrator = new LaneOrchestrator();
			const route = () => decideQueueRoute({
				lanes: orchestrator.laneDispatchSnapshots(project, 'manual'),
				worktreeCapable: true
			});
			project.lane.agentState = 'working';
			assert.deepEqual(route(), { kind: 'main' });

			t.mock.method(orchestrator.terminalSessions, 'has', () => true);
			project.lane.agentState = 'idle';
			assert.deepEqual(route(), { kind: 'main' });

			orchestrator.updateTerminalMeta(orchestrator.runtimeKey(project.id, project.lane.laneId), { inputPending: true });
			assert.deepEqual(route(), { kind: 'prompt' });
		});

		it('un avvio senza finestra non aggira il testo a meta nel terminale della Principale (R-AGA-24)', (t) => {
			const project = dispatchProject('terminal');
			const orchestrator = new LaneOrchestrator();
			t.mock.method(orchestrator.terminalSessions, 'has', () => true);
			const key = orchestrator.runtimeKey(project.id, project.lane.laneId);
			const lanes = () => orchestrator.laneDispatchSnapshots(project, 'auto');
			orchestrator.updateTerminalMeta(key, { inputPending: true });

			const unattended = decideQueueRoute({ lanes: lanes(), worktreeCapable: true, unattended: true });
			assert.equal(unattended.kind, 'blocked');
			assert.equal(unattended.kind === 'blocked' && unattended.reason, 'main-blocked');
			assert.deepEqual(decideAutoDispatch({ lanes: lanes(), worktreeCapable: true }), { kind: 'wait', reason: 'main-blocked' });

			// Un agente che parte nel terminale e' lavoro vero: worktree nuovo.
			orchestrator.updateTerminalMeta(key, { inputPending: true, awaitingStart: true });
			assert.deepEqual(decideAutoDispatch({ lanes: lanes(), worktreeCapable: true }), { kind: 'new-lane' });

			// Terminale fermo senza testo: la Principale.
			orchestrator.updateTerminalMeta(key, { inputPending: false, awaitingStart: false });
			assert.deepEqual(decideQueueRoute({ lanes: lanes(), worktreeCapable: true, unattended: true }), { kind: 'main' });
		});

		it('chiede conferma quando Principale sta lavorando', () => {
			const route = decideQueueRoute({
				lanes: [mainLane({ busy: true })],
				worktreeCapable: true
			});
			assert.equal(route.kind, 'prompt');
		});

		it('con Shift crea subito una corsia, anche a Principale libera', () => {
			const route = decideQueueRoute({
				shiftKey: true,
				lanes: [mainLane()],
				worktreeCapable: true
			});
			assert.deepEqual(route, { kind: 'new-lane' });
		});

		it('non puo\' isolare un progetto senza radice canonica', () => {
			const busy = decideQueueRoute({
				lanes: [mainLane({ busy: true })],
				worktreeCapable: false
			});
			assert.deepEqual(busy, { kind: 'blocked', reason: 'no-worktree-support' });
			const forced = decideQueueRoute({
				shiftKey: true,
				lanes: [mainLane()],
				worktreeCapable: false
			});
			assert.deepEqual(forced, { kind: 'blocked', reason: 'no-worktree-support' });
		});
	});

	describe('2. La corsia visibile non cattura i task', () => {
		it('con Principale libera il task va a Principale anche con corsie aperte', () => {
			const route = decideQueueRoute({
				lanes: [mainLane(), workLane('wt-1', { busy: false }), workLane('wt-2')],
				worktreeCapable: true
			});
			assert.deepEqual(route, { kind: 'main' });
		});

		it('con Principale occupata nasce una corsia nuova, non si riusa una esistente', () => {
			const route = decideQueueRoute({
				shiftKey: true,
				lanes: [mainLane({ busy: true }), workLane('wt-1', { busy: false })],
				worktreeCapable: true
			});
			assert.equal(route.kind, 'new-lane');
		});
	});

	describe('3. Slot unico dell\'auto-dispatch', () => {
		it('usa Principale quando e\' libera', () => {
			const decision = decideAutoDispatch({
				lanes: [mainLane()],
				worktreeCapable: true
			});
			assert.deepEqual(decision, { kind: 'main' });
		});

		it('apre una sola corsia automatica con Principale occupata', () => {
			const first = decideAutoDispatch({
				lanes: [mainLane({ busy: true })],
				worktreeCapable: true
			});
			assert.deepEqual(first, { kind: 'new-lane' });

			const second = decideAutoDispatch({
				lanes: [mainLane({ busy: true }), workLane('wt-1', { origin: 'auto' })],
				worktreeCapable: true
			});
			assert.deepEqual(second, { kind: 'wait', reason: 'auto-slot-busy' });
		});

		it('tiene lo slot occupato anche a corsia automatica ferma o in revisione', () => {
			for (const lane of [
				workLane('wt-1', { origin: 'auto', busy: false }),
				workLane('wt-1', { origin: 'auto', busy: false, status: 'review_ready' }),
				workLane('wt-1', { origin: 'auto', busy: false, status: 'conflict' })
			]) {
				const decision = decideAutoDispatch({
					lanes: [mainLane({ busy: true }), lane],
					worktreeCapable: true
				});
				assert.deepEqual(decision, { kind: 'wait', reason: 'auto-slot-busy' });
			}
		});

		it('libera lo slot solo dopo merge o rifiuto (corsia archiviata)', () => {
			const decision = decideAutoDispatch({
				lanes: [
					mainLane({ busy: true }),
					workLane('wt-1', { origin: 'auto', busy: false, status: 'archived' })
				],
				worktreeCapable: true
			});
			assert.deepEqual(decision, { kind: 'new-lane' });
		});

		it('le corsie manuali sospendono l\'auto-avvio', () => {
			const decision = decideAutoDispatch({
				lanes: [mainLane({ busy: true }), workLane('wt-1', { origin: 'manual', busy: false })],
				worktreeCapable: true
			});
			assert.deepEqual(decision, { kind: 'wait', reason: 'manual-lanes-active' });
		});

		it('5 task con Principale occupata generano una sola corsia automatica', () => {
			const lanes: LaneDispatchSnapshot[] = [mainLane({ busy: true })];
			let created = 0;
			let dispatchedOnMain = 0;
			for (let task = 0; task < 5; task++) {
				const decision = decideAutoDispatch({ lanes, worktreeCapable: true });
				if (decision.kind === 'new-lane') {
					created += 1;
					lanes.push(workLane(`auto-${created}`, { origin: 'auto' }));
				} else if (decision.kind === 'main') {
					dispatchedOnMain += 1;
				}
			}
			assert.equal(created, 1);
			assert.equal(dispatchedOnMain, 0);
			assert.equal(lanes.filter((lane) => lane.origin === 'auto').length, 1);
		});

		it('il rollback di un task non duplica la corsia automatica', () => {
			// Il task torna in coda dopo un fallimento di consegna: la corsia
			// automatica e' ancora viva, quindi lo slot resta suo.
			const lanes = [mainLane({ busy: true }), workLane('auto-1', { origin: 'auto' })];
			const retry = decideAutoDispatch({ lanes, worktreeCapable: true });
			assert.deepEqual(retry, { kind: 'wait', reason: 'auto-slot-busy' });

			// La corsia creata e mai usata viene archiviata come 'rifiutata':
			// solo allora l'auto-dispatch puo' riprovare, una volta sola.
			const afterCleanup: LaneDispatchSnapshot[] = [
				mainLane({ busy: true }),
				workLane('auto-1', { origin: 'auto', busy: false, status: 'archived' })
			];
			const second = decideAutoDispatch({ lanes: afterCleanup, worktreeCapable: true });
			assert.deepEqual(second, { kind: 'new-lane' });
			afterCleanup.push(workLane('auto-2', { origin: 'auto' }));
			assert.deepEqual(decideAutoDispatch({ lanes: afterCleanup, worktreeCapable: true }), {
				kind: 'wait',
				reason: 'auto-slot-busy'
			});
		});
	});

	describe('4. Nessun soft-cap dal terzo agente', () => {
		it('il click crea una corsia senza conferma anche con agenti gia\' attivi', () => {
			const lanes = [mainLane({ busy: true }), workLane('wt-1'), workLane('wt-2')];
			const route = decideQueueRoute({ shiftKey: true, lanes, worktreeCapable: true });
			assert.deepEqual(route, { kind: 'new-lane' });
		});

	});

	describe('5. Coda ancorata alla radice canonica', () => {
		it('il workspace di una corsia non diventa mai la chiave della coda', () => {
			const resolved = resolveQueueRoot(
				{ canonicalProjectPath: CANONICAL },
				'C:/Users/dev/repos/.omp-wt-app-wt-1'
			);
			assert.equal(resolved.path, CANONICAL);
			assert.equal(resolved.redirected, true);
		});

		it('la Principale non risulta reindirizzata', () => {
			const resolved = resolveQueueRoot({ canonicalProjectPath: CANONICAL }, CANONICAL);
			assert.equal(resolved.path, CANONICAL);
			assert.equal(resolved.redirected, false);
		});

		it('senza radice canonica non esiste coda da scrivere', () => {
			assert.deepEqual(resolveQueueRoot({ canonicalProjectPath: null }, '/tmp/wt'), {
				path: null,
				redirected: false
			});
		});
	});

	describe('6. Storico: main e worktree restano distinguibili', () => {
		const base: TaskSessionOrigin = {
			projectPath: CANONICAL.toLowerCase(),
			sessionId: 'session-9',
			taskId: 'task-9',
			title: 'Aggiorna il changelog',
			launchedAt: 1_700_000_000_000
		};

		it('un lancio in worktree conserva corsia, branch e workspace', () => {
			const origin: TaskSessionOrigin = {
				...base,
				laneId: 'wt-1',
				laneTitle: 'Aggiorna il changelog',
				laneKind: 'worktree',
				workspacePath: 'C:/Users/dev/repos/.omp-wt-app-wt-1',
				branch: 'omp/lane-wt-1',
				targetBranch: 'main'
			};
			assert.equal(isTaskSessionOrigin(origin), true);
			const run = taskRunFromOrigin(origin, PROJECT_ID);
			assert.equal(run.laneKind, 'worktree');
			assert.equal(run.laneId, 'wt-1');
			assert.equal(run.branch, 'omp/lane-wt-1');
			assert.equal(run.targetBranch, 'main');
			// `workspacePath` normalizza i separatori per la piattaforma corrente:
			// il confronto passa dalla stessa normalizzazione, non da una stringa fissa.
			assert.equal(run.workspacePath, workspacePath('C:/Users/dev/repos/.omp-wt-app-wt-1'));
		});

		it('i lanci precedenti alle corsie valgono come Principale', () => {
			const run = taskRunFromOrigin(base, PROJECT_ID);
			assert.equal(run.laneKind, 'main');
			assert.equal(run.laneId, 'main');
			assert.equal(run.workspacePath, workspacePath(base.projectPath));
		});

		it('rifiuta un tipo di corsia sconosciuto', () => {
			assert.equal(isTaskSessionOrigin({ ...base, laneKind: 'lane' }), false);
		});
	});

	describe('7. Provenienza della corsia persistita', () => {
		it('sopravvive al round-trip di lanes.json', () => {
			const main = laneRecordFromAgentLane(
				createMainLane(PROJECT_ID, canonicalProjectPath(CANONICAL), 'gui')
			);
			const auto: LaneRecord = {
				...main,
				laneId: laneId('wt-1'),
				title: 'Worktree 1',
				origin: 'auto',
				workspacePath: workspacePath('C:/Users/dev/repos/.omp-wt-app-wt-1'),
				branch: 'omp/lane-wt-1'
			};
			const parsed = parseLaneStoreDocument(serializeLaneStoreDocument([main, auto], [], 3));
			assert.ok(parsed);
			assert.deepEqual(
				parsed.lanes.map((lane) => lane.origin),
				['main', 'auto']
			);
		});

		it('un registro scritto prima di W09 non perde le corsie', () => {
			const main = laneRecordFromAgentLane(
				createMainLane(PROJECT_ID, canonicalProjectPath(CANONICAL), 'gui')
			);
			const document = serializeLaneStoreDocument(
				[main, { ...main, laneId: laneId('wt-1'), title: 'Worktree 1', origin: 'auto' }],
				[],
				1
			);
			for (const lane of document.lanes) {
				delete (lane as Partial<{ origin: unknown }>).origin;
			}
			const parsed = parseLaneStoreDocument(document);
			assert.ok(parsed);
			// Provenienza ignota = manuale: l'auto-dispatch resta in pausa invece
			// di rivendicare uno slot che non sa di avere gia' speso.
			assert.deepEqual(
				parsed.lanes.map((lane) => lane.origin),
				['main', 'manual']
			);
		});
	});
});

describe('Destinazione predefinita degli avvii senza finestra (telefono, accesso agenti)', () => {
	it('Principale idle con un processo omp vivo resta la destinazione', (t) => {
		const orchestrator = new LaneOrchestrator();
		const project = dispatchProject('terminal');
		t.mock.method(orchestrator.terminalSessions, 'has', () => true);
		project.lane.agentState = 'idle';
		const lanes = orchestrator.laneDispatchSnapshots(project, 'manual');
		assert.equal(lanes[0].liveProcess, true);
		assert.deepEqual(decideQueueRoute({ unattended: true, lanes, worktreeCapable: true }), { kind: 'main' });
	});

	it('Principale occupata da un agente: worktree nuovo (il dialogo non serve a chi avvia da fuori)', () => {
		const route = decideQueueRoute({ unattended: true, lanes: [mainLane({ busy: true })], worktreeCapable: true });
		assert.deepEqual(route, { kind: 'prompt' });
	});

	it('Principale ferma per quota: blocco con il motivo invece di un worktree a sorpresa', () => {
		const lanes = [mainLane({ busy: true, blockedBy: 'Quota esaurita' })];
		assert.deepEqual(decideQueueRoute({ unattended: true, lanes, worktreeCapable: true }), {
			kind: 'blocked',
			reason: 'main-blocked',
			detail: 'Quota esaurita'
		});
		// Al computer resta il dialogo di sempre; l'auto-avvio aspetta.
		assert.deepEqual(decideQueueRoute({ lanes, worktreeCapable: true }), { kind: 'prompt' });
		assert.deepEqual(decideAutoDispatch({ lanes, worktreeCapable: true }), { kind: 'wait', reason: 'main-blocked' });
	});

	it('due avvii concorrenti: la riserva lascia la Principale a uno solo', () => {
		const orchestrator = new LaneOrchestrator();
		const project = dispatchProject('gui');
		const route = () =>
			decideQueueRoute({ unattended: true, lanes: orchestrator.laneDispatchSnapshots(project, 'manual'), worktreeCapable: true });
		assert.deepEqual(route(), { kind: 'main' });
		assert.equal(mainLaneReservations.tryReserve(PROJECT_ID, 'task-a'), true);
		try {
			// Il secondo avvio vede la Principale occupata e va in un worktree.
			assert.deepEqual(route(), { kind: 'prompt' });
			assert.equal(mainLaneReservations.tryReserve(PROJECT_ID, 'task-b'), false);
			assert.equal(mainLaneReservations.tryReserve(PROJECT_ID, 'task-a'), true, 'la stessa consegna non si blocca da sola');
			mainLaneReservations.release(PROJECT_ID, 'task-b');
			assert.equal(mainLaneReservations.isReserved(PROJECT_ID), true, 'solo chi la tiene la rilascia');
		} finally {
			mainLaneReservations.release(PROJECT_ID, 'task-a');
		}
		assert.deepEqual(route(), { kind: 'main' });
	});
});
