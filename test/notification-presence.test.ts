/**
 * R-MI-31: con più macchine collegate notifica solo quella usata per ultima.
 * R-MI-24, R-MI-31 (F8): una notifica e un ack per tessera unificata.
 * R-MI-06 (F9): il heads-up di una corsia remota in background arriva qui.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EVERYONE_IDLE_SECONDS, notifiesHere } from '../src/lib/stores/notificationPresence.ts';
import { projectStore, type Project } from '../src/lib/stores/projects.svelte.ts';
import { notificationManager } from '../src/lib/stores/notifications.svelte.ts';
import { projectOrder } from '../src/lib/stores/projectOrder.svelte.ts';
import { taskStore, type StudioTask } from '../src/lib/stores/tasks.svelte.ts';
import {
	groupAgentState,
	notificationGroupKey,
	remoteHeadsUpCandidates
} from '../src/lib/stores/projectActivity.ts';
import type { LaneRecord } from '../src/lib/stores/lanePersistence.ts';
import type { LaneStateSummary } from '../src/lib/backend/host.ts';
import {
	createMainLane,
	projectId as toProjectId,
	type AgentState,
	type LaneId,
	type ProjectId
} from '../src/lib/types/lanes.ts';

const IDENTITY = { repoSlug: 'bodyes26/omp-studio', rootCommit: null };

/** Copia dello stesso repository su una macchina; `null` = questa macchina. */
function copy(id: string, machine: string | null, state: AgentState): Project {
	const globalId = toProjectId(machine ? `${machine}::${id}` : id);
	const path = machine === 'mac-1' ? '/Users/dev/omp-studio' : '/dev/omp-studio';
	return {
		id: globalId,
		machineId: machine ?? undefined,
		hostProjectId: machine ? id : undefined,
		name: 'omp-studio',
		label: null,
		canonicalProjectPath: path as Project['canonicalProjectPath'],
		hue: 220,
		colorMode: 'auto',
		lane: { ...createMainLane(globalId, path as Project['canonicalProjectPath'], 'gui'), agentState: state },
		layout: { left: 260, center: 0.5, leftSection: 'files', editorOpen: true },
		lastOpened: 0,
		autoDispatch: false,
		taskDefaults: null,
		worktreeResumeChat: true,
		external: false,
		identity: IDENTITY
	};
}

function remoteLane(owner: string, lane: string, state: AgentState): LaneRecord {
	return {
		projectId: owner as ProjectId,
		laneId: lane as LaneId,
		title: 'Worktree',
		workspacePath: null,
		branch: 'worktree',
		baseCommit: null,
		targetBranch: null,
		createdAt: null,
		status: 'active',
		origin: 'manual',
		agentState: state,
		openFiles: [],
		activeFile: null,
		surface: 'gui',
		kind: 'git',
		labPrototypeId: null,
		sessionId: null,
		headCommit: null,
		recoveryState: 'registered',
		archiveReason: null,
		archivedAt: null,
		recoveredAt: null,
		closedAt: null
	};
}

beforeEach(() => {
	projectStore.projects = [];
	projectStore.activeId = null;
	projectStore.remoteLanes = {};
	projectStore.remoteLaneStates = {};
});

describe('Quale macchina notifica (R-MI-31)', () => {
	it('notifica la macchina toccata più di recente, non le altre', () => {
		const pc = { machineId: 'pc', idleSeconds: 5 };
		const mac = { machineId: 'mac', idleSeconds: 900 };
		assert.equal(notifiesHere(pc, [mac]), true);
		assert.equal(notifiesHere(mac, [pc]), false, 'il Mac tace mentre l utente è al PC');
	});

	it('con l utente lontano da tutte notificano tutte', () => {
		const idle = EVERYONE_IDLE_SECONDS + 1;
		assert.equal(notifiesHere({ machineId: 'mac', idleSeconds: idle + 100 }, [{ machineId: 'pc', idleSeconds: idle }]), true);
	});

	it('a parità sceglie una macchina sola, la stessa vista da entrambe', () => {
		const a = { machineId: 'a', idleSeconds: 30 };
		const b = { machineId: 'b', idleSeconds: 30 };
		assert.notEqual(notifiesHere(a, [b]), notifiesHere(b, [a]));
	});

	it('nel dubbio notifica: misura assente qui o nessuna risposta dalle altre', () => {
		assert.equal(notifiesHere({ machineId: 'mac', idleSeconds: null }, [{ machineId: 'pc', idleSeconds: 1 }]), true);
		assert.equal(notifiesHere({ machineId: 'mac', idleSeconds: 900 }, [{ machineId: 'pc', idleSeconds: null }]), true);
	});
});

describe('Una notifica e un ack per tessera unificata (R-MI-24, F8)', () => {
	it('la chiave del gruppo non cambia con l ordine delle copie e isola i repository', () => {
		const local = copy('omp', null, 'idle');
		const remote = copy('omp', 'mac-1', 'idle');
		const other = copy('altro', 'mac-1', 'idle');
		other.canonicalProjectPath = '/Users/dev/altro' as Project['canonicalProjectPath'];
		other.identity = { repoSlug: 'bodyes26/altro', rootCommit: null };

		assert.equal(notificationGroupKey([local, remote]), notificationGroupKey([remote, local]));
		assert.notEqual(notificationGroupKey([local, remote]), notificationGroupKey([local, other]));
	});

	it('una domanda in una corsia worktree remota e una sola notifica sul computer usato per ultimo', () => {
		const local = copy('omp', null, 'idle');
		const remote = copy('omp', 'mac-1', 'idle');
		projectStore.projects = [local, remote];
		projectStore.remoteLanes[remote.id] = [remoteLane(remote.id, 'wt-2', 'attention')];
		projectStore.remoteLaneStates[remote.id] = [{
			projectId: remote.id,
			laneId: 'wt-2',
			agentState: 'attention',
			attention: true,
			headsUp: null,
			turn: 3
		}];

		const groups = projectOrder.groups;
		assert.equal(groups.length, 1, 'due copie sono una tessera');
		assert.equal(groups[0].length, 2);
		const asking = groups.filter((group) => groupAgentState(group) === 'attention');
		assert.equal(asking.length, 1, 'la domanda del Mac non fa una seconda tessera');
		// La regola di presenza R-MI-31 lascia parlare solo la macchina toccata per ultima.
		assert.equal(notifiesHere({ machineId: 'pc', idleSeconds: 1 }, [{ machineId: 'mac', idleSeconds: 120 }]), true);
		assert.equal(notifiesHere({ machineId: 'mac', idleSeconds: 120 }, [{ machineId: 'pc', idleSeconds: 1 }]), false);
	});

	it('il chip della coda conta una volta il lavoro replicato fra le copie (R-MI-13)', () => {
		const local = copy('omp', null, 'idle');
		const remote = copy('omp', 'mac-1', 'idle');
		const savedTasks = taskStore.tasks;
		projectStore.projects = [local, remote];
		const task = (id: string, path: string, status = 'queued') => ({
			id, projectPath: path.toLowerCase(), status, prompt: id, position: 0, createdAt: 1, updatedAt: 1
		}) as StudioTask;
		taskStore.tasks = [
			task('a', '/dev/omp-studio'), task('b', '/dev/omp-studio'), task('fatto', '/dev/omp-studio', 'completed'),
			task('a', '/Users/dev/omp-studio'), task('b', '/Users/dev/omp-studio'), task('c', '/Users/dev/omp-studio'),
			task('chiuso', '/dev/progetto-chiuso')
		];
		try {
			assert.equal(projectOrder.totalQueued, 3);
		} finally {
			taskStore.tasks = savedTasks;
		}
	});

	it('la presa visione di una copia spegne il badge di tutte', () => {
		const local = copy('omp', null, 'attention');
		const remote = copy('omp', 'mac-1', 'attention');
		projectStore.projects = [local, remote];
		projectStore.activeId = local.id;
		assert.equal(projectOrder.groups.length, 1);
		assert.equal(notificationManager.unacknowledgedAttentionCount, 1, 'una tessera, non due copie');

		notificationManager.acknowledge(remote.id);
		assert.equal(notificationManager.unacknowledgedAttentionCount, 0, 'l altra copia non resta accesa');
	});
});

describe('Heads-up di una corsia remota in background (R-MI-06, F9)', () => {
	const summary: LaneStateSummary = {
		projectId: 'mac-1::host',
		laneId: 'wt-2',
		agentState: 'finished',
		attention: false,
		headsUp: 'Ho aggiornato i test',
		turn: 7
	};

	it('la frase arriva al viewer che non ha quella Session', () => {
		assert.deepEqual(remoteHeadsUpCandidates([summary], () => false), [
			{ laneId: 'wt-2', text: 'Ho aggiornato i test', turn: 7 }
		]);
	});

	it('una frase gia vista e il turno nuovo', () => {
		assert.deepEqual(remoteHeadsUpCandidates([summary], () => true), []);
		assert.deepEqual(
			remoteHeadsUpCandidates([{ ...summary, turn: 8 }], () => false),
			[{ laneId: 'wt-2', text: 'Ho aggiornato i test', turn: 8 }],
			'un turno nuovo riporta la stessa frase'
		);
	});

	it('una corsia che aspetta una risposta non manda il heads-up', () => {
		assert.deepEqual(
			remoteHeadsUpCandidates([{ ...summary, attention: true }], () => false),
			[],
			'la notifica di attenzione basta, come per le sessioni locali'
		);
	});
});
