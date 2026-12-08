/**
 * Collegamento dell'accesso agenti agli store di Studio (R-AGA-02…18).
 *
 * Le azioni sono quelle che usa gia' il resto dell'app: l'esecutore dei
 * comandi remoti (avvio, cancellazione, interruzione), la consegna
 * idempotente della coda, le conferme del dispatcher, il render host delle
 * anteprime. I privilegi del telefono e del collegamento fra computer non
 * passano di qui: nessun comando `PEER_ONLY`, nessuna apertura di progetti.
 */

import { invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import type { RemoteCommandExecutor } from '#lib/remote/commands.ts';
import { mapAgentState } from '#lib/remote/projection.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { taskStore } from '#lib/stores/tasks.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { dispatchConfirmationsStore } from '#lib/lanes/dispatchConfirmations.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { promptBus } from '#lib/agent/promptBus.ts';
import { sessionCompletions } from '#lib/agent/completion.svelte.ts';
import { taskLabel } from '#lib/stores/taskTitle.ts';
import { requestTaskTitle } from '#lib/stores/backgroundJobs.svelte.ts';
import { renderPreview } from '#lib/prototype/renderRequests.ts';
import { m } from '#lib/paraglide/messages.js';
import { createAgentAccessHandler, type AgentLaneInfo, type AgentNoticeAction, type AgentProjectInfo } from './handler.ts';
import type { AgentCommandEvent } from './protocol.ts';

const COMMAND_EVENT = 'agent-access://command';

export interface AgentAccessSetup {
	executor: RemoteCommandExecutor;
	/** Apre l'anteprima nel viewer sulla corsia giusta, senza fuoco di sistema. */
	presentPreview: (projectId: string, laneId: string, filePath: string) => Promise<void>;
}

const ACTION_LABELS: Record<AgentNoticeAction, () => string> = {
	enqueued: () => m.agent_access_action_enqueued(),
	started: () => m.agent_access_action_started(),
	cancelled: () => m.agent_access_action_cancelled(),
	aborted: () => m.agent_access_action_aborted(),
	presented: () => m.agent_access_action_presented()
};

function projectInfo(project: Project): AgentProjectInfo {
	return {
		id: project.id,
		name: project.name,
		canonicalProjectPath: project.canonicalProjectPath,
		remote: projectStore.isRemote(project),
		external: project.external,
		autoDispatch: project.autoDispatch
	};
}

function sessionFor(projectId: string, laneId: string) {
	return laneId === 'main' ? sessionRegistry.getMainSession(projectId) : sessionRegistry.getLaneSession(projectId, laneId);
}

function lanesOf(projectId: string): AgentLaneInfo[] {
	const project = projectStore.projects.find((candidate) => candidate.id === projectId);
	if (!project) return [];
	const records = [laneOrchestrator.mainLaneRecord(project), ...laneStore.lanesFor(project.id)];
	const seen = new Set<string>();
	const lanes: AgentLaneInfo[] = [];
	for (const lane of records) {
		if (seen.has(lane.laneId)) continue;
		seen.add(lane.laneId);
		const session = sessionFor(project.id, lane.laneId);
		lanes.push({
			laneId: lane.laneId,
			title: lane.title,
			kind: lane.laneId === 'main' ? 'main' : lane.kind === 'lab' ? 'lab' : 'worktree',
			status: lane.status ?? null,
			agentState: mapAgentState(
				session
					? { isOpen: session.isOpen, exited: session.exited, backgroundPending: session.backgroundPending, agentState: session.agentState }
					: null
			),
			branch: lane.branch ?? null,
			workspacePath: lane.workspacePath ?? null
		});
	}
	return lanes;
}

/** Avviso nella sessione del progetto: chi ha fatto cosa (R-AGA-06). */
function notify(clientName: string, project: AgentProjectInfo, action: AgentNoticeAction, laneId: string | null): void {
	const text = m.agent_access_notice({ client: clientName, action: ACTION_LABELS[action](), project: project.name });
	const session = sessionFor(project.id, laneId ?? 'main') ?? sessionRegistry.getMainSession(project.id);
	if (!session) return;
	session.flashNotice('info', text);
	session.pushNotice('info', text, 'agent-access');
}

export async function setupAgentAccess(setup: AgentAccessSetup): Promise<UnlistenFn> {
	const handle = createAgentAccessHandler({
		bootId: crypto.randomUUID(),
		projects: () => projectStore.projects.map(projectInfo),
		lanes: lanesOf,
		deliver: ({ projectPath, deliveryId, prompt }) =>
			taskStore.deliverQueuedTask({ projectPath, deliveryId, prompt, manualStartOnly: true }),
		receipt: (projectPath, deliveryId) => taskStore.deliveryReceipt(projectPath, deliveryId),
		deliveries: (prefix) => taskStore.deliveriesWithPrefix(prefix),
		projectKey: (projectPath) => taskStore.keyFor(projectPath),
		task: (projectPath, taskId) => {
			const task = taskStore.tasksFor(projectPath).find((candidate) => candidate.id === taskId);
			if (!task) return undefined;
			return {
				id: task.id,
				prompt: task.prompt,
				status: task.status,
				manualStartOnly: task.manualStartOnly,
				hasSchedule: Boolean(task.schedule),
				createdAt: task.createdAt,
				title: taskLabel(task) ?? ''
			};
		},
		origin: (projectPath, taskId) => {
			const origin = taskStore.originForTask(projectPath, taskId);
			if (!origin) return undefined;
			return {
				sessionId: origin.sessionId,
				laneId: origin.laneId ?? null,
				laneTitle: origin.laneTitle ?? null,
				branch: origin.branch ?? null,
				workspacePath: origin.workspacePath ?? null,
				launchedAt: origin.launchedAt,
				title: origin.title,
				prompt: origin.prompt ?? null
			};
		},
		confirmationFor: (projectId, taskId) => {
			for (const id of [`local_files:${taskId}`, `concurrency:${taskId}`]) {
				const found = dispatchConfirmationsStore.findConfirmation(id);
				if (!found || found.prompt.projectId !== projectId) continue;
				return {
					id,
					kind: found.kind,
					message:
						found.kind === 'local_files'
							? m.l10n_state_run_task_profile_consent()
							: m.l10n_state_run_task_confirm_concurrency()
				};
			}
			return null;
		},
		// Stesso avvio del telefono: corsia worktree nuova, nessuna finestra
		// spostata, nessuna conferma saltata (R-AGA-12).
		runTask: (projectId, taskId) =>
			Promise.resolve(setup.executor.runTask(projectId, taskId, { follow: false, destination: 'new_lane' })),
		deleteTask: (projectId, taskId) => setup.executor.deleteTask(projectId, taskId),
		abortLane: async (projectId, laneId) => {
			await setup.executor.abort(projectId, laneId);
		},
		session: (projectId, laneId) => {
			const session = sessionFor(projectId, laneId);
			if (!session) return undefined;
			return {
				sessionId: session.sessionId,
				isOpen: session.isOpen,
				exited: session.exited,
				agentState: session.agentState,
				isStreaming: session.isStreaming,
				backgroundPending: session.backgroundPending,
				blockedQuota: Boolean(session.blockedQuotaState),
				entries: session.entries
			};
		},
		prompts: (projectId, laneId) =>
			promptBus.getPendingsForLane(projectId, laneId).map((request) => ({
				requestId: request.requestId,
				method: request.method,
				title: request.title,
				message: request.message,
				options: [...request.options],
				sessionId: request.sessionId ?? null
			})),
		completion: (sessionId) => {
			const completion = sessionCompletions.get(sessionId);
			return completion ? { id: completion.id, at: completion.at } : null;
		},
		presentPreview: setup.presentPreview,
		renderPreview: ({ cwd, filePath, title }) => renderPreview({ cwd, filePath, title, snapshot: true, staticHtml: true }),
		requestTaskTitle,
		notify: (client, project, action, laneId) => notify(client.name, project, action, laneId),
		reportResult: async (commandId, ok, error, data) => {
			await invoke('agent_access_command_result', { commandId, ok, error: error ?? null, data: data ?? null });
		}
	});
	const unlisten = await listen<AgentCommandEvent>(COMMAND_EVENT, (event) => {
		if (event.payload) void handle(event.payload);
	});
	// Solo da qui Rust consegna i comandi: prima risponde `not_ready`.
	await invoke('agent_access_frontend_ready');
	return unlisten;
}
