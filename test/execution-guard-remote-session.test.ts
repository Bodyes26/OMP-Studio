/**
 * LinkMachines-01 (R-MI-94): un prompt avviato su una copia remota perde il
 * reclamo di esclusione dopo l'ammissione. La sessione viva sta solo nella
 * finestra A, ma il progetto appartiene alla macchina B: `sessionClaim` scarta
 * il reclamo perche' la macchina di esecuzione non e' quella locale, e la
 * finestra B non pubblica nulla.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { executionClaimsForSnapshot } from '../src/lib/stores/executionGuardRuntime.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { sessionRegistry } from '../src/lib/agent/sessionRegistry.ts';
import { linkStore } from '../src/lib/backend/link.svelte.ts';
import {
	createExecutionGuardStore,
	type ExecutionGuardHost,
	type GuardAction
} from '../src/lib/stores/executionGuardStore.svelte.ts';
import {
	makeClaim,
	type ExecutionClaim,
	type GuardSnapshot
} from '../src/lib/stores/executionGuard.ts';

function remoteProject(id: string, machineId: string): Project {
	return {
		id,
		machineId,
		hostProjectId: id,
		name: 'app',
		label: null,
		canonicalProjectPath: '/work/app',
		hue: 200,
		colorMode: 'auto',
		lane: {
			laneId: 'main',
			workspacePath: '/work/app',
			branch: 'main',
			surface: 'gui',
			agentState: 'idle'
		},
		layout: {},
		lastOpened: 1,
		autoDispatch: false,
		taskDefaults: null,
		worktreeResumeChat: false,
		external: false,
		identity: null
	} as unknown as Project;
}

function streamingSession(projectKey: string, laneId: string, machineId: string) {
	return {
		scope: 'lane',
		projectKey,
		laneId,
		sessionKey: `lane:${projectKey}:${laneId}`,
		cwd: '/work/app',
		machineId,
		sessionId: 'sess-1',
		isStreaming: true,
		open: async () => {},
		close: async () => {},
		abort: async () => {}
	} as never;
}

describe('LinkMachines-01: reclamo di una esecuzione su copia remota', () => {
	it('la finestra A che possiede la sessione pubblica il reclamo con la macchina di esecuzione', () => {
		const previousProjects = projectStore.projects;
		const previousMachine = linkStore.status.machineId;
		const previousName = linkStore.status.name;
		try {
			projectStore.projects = [remoteProject('proj-remote', 'win')];
			linkStore.status.machineId = 'mac';
			linkStore.status.name = 'Mac di A';
			sessionRegistry.setLaneSession(
				'proj-remote',
				'main',
				streamingSession('proj-remote', 'main', 'win')
			);

			// Controllo: con la macchina di esecuzione uguale a quella locale la
			// stessa sessione produce il reclamo (esclude errori di preparazione).
			linkStore.status.machineId = 'win';
			const localControl = executionClaimsForSnapshot();
			assert.ok(
				localControl.some((entry) => entry.laneId === 'main' && entry.machineId === 'win'),
				'controllo: sessione locale alla macchina di esecuzione'
			);

			// Finestra A (macchina locale `mac`) con la sessione sulla copia `win`.
			linkStore.status.machineId = 'mac';
			const claims = executionClaimsForSnapshot();
			const claim = claims.find((entry) => entry.projectKey && entry.laneId === 'main');
			assert.ok(
				claim,
				'la sessione viva sulla copia remota deve pubblicare un reclamo di esclusione'
			);
			assert.equal(claim.machineId, 'win');
			assert.equal(claim.branch, 'main');
			assert.equal(claim.sessionId, 'sess-1');
		} finally {
			sessionRegistry.removeLaneSession('proj-remote', 'main');
			projectStore.projects = previousProjects;
			linkStore.status.machineId = previousMachine;
			linkStore.status.name = previousName;
		}
	});

	it('una domanda dedotta a fine turno non occupa il ramo, una domanda vera si', () => {
		const previousProjects = projectStore.projects;
		try {
			projectStore.projects = [remoteProject('proj-fermo', 'win')];
			const claimsWith = (state: Record<string, unknown>) => {
				sessionRegistry.setLaneSession('proj-fermo', 'main', {
					...(streamingSession('proj-fermo', 'main', 'win') as object),
					isStreaming: false,
					agentState: 'attention',
					...state
				} as never);
				return executionClaimsForSnapshot().filter((entry) => entry.sessionId === 'sess-1').length;
			};
			const inferredAttention = { question: 'Procedo?', suggestions: [] };
			assert.equal(claimsWith({ inferredAttention }), 0);
			assert.equal(claimsWith({ inferredAttention, backgroundPending: true }), 1);
			assert.equal(claimsWith({ pendingUi: { requestId: 'ask' } }), 1);
			assert.equal(claimsWith({}), 1, 'un blocco di quota resta occupato');
		} finally {
			sessionRegistry.removeLaneSession('proj-fermo', 'main');
			projectStore.projects = previousProjects;
		}
	});

	it('lo snapshot di un peer conserva i reclami con macchina di esecuzione diversa dal mittente', async () => {
		const claim: ExecutionClaim = makeClaim({
			id: 'exec:win:origin:acme/app#main:main',
			projectKey: 'origin:acme/app',
			branch: 'main',
			machineId: 'win',
			laneId: 'main',
			sessionId: 'sess-1',
			title: 'app',
			startedAt: 10,
			source: 'session'
		});
		const control: ExecutionClaim = {
			...claim,
			id: 'exec:mac:origin:acme/app#main:main',
			machineId: 'mac'
		};
		const snapshot = (revision: number, claims: ExecutionClaim[]): GuardSnapshot => ({
			revision,
			claims,
			choices: []
		});
		// Il peer `mac` e' la finestra che possiede la sessione; l'esecuzione
		// gira sulla macchina `win`, quindi il reclamo porta machineId `win`.
		const host: ExecutionGuardHost = {
			selfMachineId: () => 'pc',
			onlineMachines: () => ({ mac: true }),
			localClaims: () => [],
			hostClaims: () => [],
			hostChoices: () => [],
			machineName: () => null,
			async send(machine: string | null, _action: GuardAction): Promise<GuardSnapshot> {
				if (machine === 'mac') return snapshot(1, [control, claim]);
				return snapshot(1, []);
			}
		};
		const store = createExecutionGuardStore();
		store.configure(host);
		await store.syncWithPeers();
		const known = store.knownClaims();
		assert.ok(
			known.some((entry) => entry.id === control.id),
			'controllo: il reclamo del peer con macchina uguale al mittente resta noto'
		);
		assert.ok(
			known.some((entry) => entry.id === claim.id),
			'il reclamo del peer con macchina di esecuzione win deve restare noto'
		);
	});
});
