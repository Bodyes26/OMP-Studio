/**
 * Collegamento dell'accesso agenti agli store di Studio (R-AGA-02…22).
 *
 * Le azioni sono quelle che usa gia' il resto dell'app: l'esecutore dei
 * comandi remoti (avvio, cancellazione, interruzione), la consegna
 * idempotente della coda, le conferme del dispatcher, il render host delle
 * anteprime, i comandi di progetto del telefono con il loro confinamento
 * alla radice dei progetti. I privilegi del collegamento fra computer non
 * passano di qui: nessun comando `PEER_ONLY`, nessun percorso arbitrario.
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
import { quotaStore } from '#lib/stores/quota.svelte.ts';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import { STANDARD_ROLE_METAS } from '#lib/stores/modelSettingsHelpers.ts';
import { roleConfigFromSelector } from '#lib/components/taskRoleConfig.ts';
import { sendRemotePrompt } from '#lib/remote/sessionCommands.ts';
import { agentControl, agentJobRecords, type AgentJobRecord } from './control.svelte.ts';
import { quotaProviders } from './quota.ts';
import type { DispatchChoice, DispatchReason } from '#lib/lanes/queueDispatch.ts';
import { RemoteCommandFailure } from '#lib/remote/commands.ts';
import {
	createRemoteProject,
	getDefaultProjectCommandDeps,
	type ProjectCommandDeps
} from '#lib/remote/projectCommands.ts';
import { listAgentProjectFolders, openAgentProjectFolder } from './folders.ts';
import {
	createAgentAccessHandler,
	type AgentCloseOutcome,
	type AgentLaneInfo,
	type AgentNoticeAction,
	type AgentProjectInfo
} from './handler.ts';
import { AgentAccessFailure, type AgentCommandEvent } from './protocol.ts';
import { agentAccessStore, releaseUnreachable, type AgentAccessStatus } from './store.svelte.ts';
import { providersMatch } from '#lib/quota/providers.ts';
import type { AskQuestion } from '#lib/agent/askAnswers.ts';

const COMMAND_EVENT = 'agent-access://command';
/** Giro delle ricevute: solo letture in memoria, e solo per i lavori non conclusi. */
const OBSERVE_MS = 5_000;

export interface AgentAccessSetup {
	executor: RemoteCommandExecutor;
	/** Apre l'anteprima nel viewer sulla corsia giusta, senza fuoco di sistema. */
	presentPreview: (projectId: string, laneId: string, filePath: string) => Promise<void>;
	/** Chiusura con le stesse condizioni della scheda: niente da confermare, o niente chiusura. */
	closeProject: (projectId: string) => Promise<AgentCloseOutcome>;
	/** Porta alla conversazione di un lavoro, se e' ancora quella aperta. */
	openJob: (job: AgentJobRecord) => Promise<boolean>;
}

/**
 * Apre senza cambiare il progetto in primo piano: un evento esterno non
 * sposta la vista di Maurizio (stessa regola delle automazioni).
 */
function openWithoutFocus(path: string): string | null {
	const active = projectStore.activeId;
	const id = projectStore.openProject(path);
	if (active) projectStore.activeId = active;
	return id;
}

function projectDeps(): ProjectCommandDeps {
	return { ...getDefaultProjectCommandDeps(), openProject: openWithoutFocus };
}

/** Gli esiti dei comandi di progetto del telefono, con i codici dell'accesso agenti. */
async function asAgentFailure<T>(action: () => Promise<T>): Promise<T> {
	try {
		return await action();
	} catch (error) {
		if (error instanceof RemoteCommandFailure) {
			throw new AgentAccessFailure(error.code === 'rejected' || error.code === 'not_found' ? error.code : 'failed', error.message);
		}
		throw error;
	}
}

const ACTION_LABELS: Record<AgentNoticeAction, () => string> = {
	enqueued: () => m.agent_access_action_enqueued(),
	started: () => m.agent_access_action_started(),
	cancelled: () => m.agent_access_action_cancelled(),
	aborted: () => m.agent_access_action_aborted(),
	presented: () => m.agent_access_action_presented(),
	project_opened: () => m.agent_access_action_project_opened(),
	project_created: () => m.agent_access_action_project_created(),
	control_taken: () => m.agent_access_action_control_taken(),
	control_released: () => m.agent_access_action_control_released(),
	answered: () => m.agent_access_action_answered(),
	messaged: () => m.agent_access_action_messaged()
};

function roleModels(): Readonly<Record<string, string>> {
	return (modelSettingsStore.config || modelSettingsStore.draftConfig)?.modelRoles ?? {};
}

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

const CHOICE_LABELS: Record<DispatchReason, () => string> = {
	main_idle: () => m.agent_access_choice_main_idle(),
	main_busy: () => m.agent_access_choice_main_busy(),
	new_lane_requested: () => m.agent_access_choice_new_lane_requested(),
	lane_requested: () => m.agent_access_choice_lane_requested(),
	resume: () => m.agent_access_choice_resume()
};

/** Avviso nella sessione del progetto: chi ha fatto cosa, e dove e' partito (R-AGA-06). */
function notify(
	clientName: string,
	project: AgentProjectInfo,
	action: AgentNoticeAction,
	laneId: string | null,
	choice?: DispatchChoice
): void {
	const base = m.agent_access_notice({ client: clientName, action: ACTION_LABELS[action](), project: project.name });
	const text = choice ? `${base} — ${CHOICE_LABELS[choice.reason]()}` : base;
	const session = sessionFor(project.id, laneId ?? 'main') ?? sessionRegistry.getMainSession(project.id);
	if (!session) return;
	session.flashNotice('info', text);
	session.pushNotice('info', text, 'agent-access');
}

export async function setupAgentAccess(setup: AgentAccessSetup): Promise<UnlistenFn> {
	agentAccessStore.openJob = setup.openJob;
	// Ogni conferma aperta e' un oggetto nuovo: un id debole la distingue
	// anche quando un'altra conferma prende il posto della precedente (R-AGA-04).
	const confirmationAttempts = new WeakMap<object, string>();
	const handle = createAgentAccessHandler({
		bootId: crypto.randomUUID(),
		projects: () => projectStore.projects.map(projectInfo),
		lanes: lanesOf,
		deliver: ({ projectPath, deliveryId, prompt, role }) => {
			// Un ruolo porta modello e ragionamento configurati, come nel TaskEditor.
			const config = role ? roleConfigFromSelector(roleModels()[role] ?? '') : null;
			return taskStore.deliverQueuedTask({
				projectPath,
				deliveryId,
				prompt,
				manualStartOnly: true,
				...(role
					? { options: { role, modelSelector: config?.model || undefined, thinkingLevel: config?.thinking || undefined } }
					: {})
			});
		},
		control: agentControl,
		canConverse: (clientId, projectId) => {
			const status = agentAccessStore.status;
			if (!status?.enabled || status.listening === false) return false;
			const client = status.clients.find((candidate) => candidate.id === clientId);
			return Boolean(
				client &&
				client.scopes.includes('read') &&
				client.scopes.includes('answer') &&
				(client.allProjects || client.projects.includes(projectId))
			);
		},
		records: agentJobRecords,
		answerPrompt: (projectId, laneId, requestId, answer) =>
			promptBus.resolveRequest(requestId, answer, { projectId, laneId }),
		answerDispatch: async (projectId, confirmationId, accepted) => {
			await asAgentFailure(() => setup.executor.respondDispatch(projectId, confirmationId, { action: 'files', accepted }));
		},
		sendMessage: ({ projectId, laneId, sessionId, text, mode }) =>
			asAgentFailure(async () => {
				const session = sessionFor(projectId, laneId);
				// Il processo puo' essere chiuso: si riprende questa conversazione,
				// perche' l'invio comune ne aprirebbe una nuova.
				await session?.ensureOpen(sessionId);
				if (!session || session.sessionId !== sessionId) {
					throw new AgentAccessFailure('not_found', 'This conversation is no longer the one open in its lane');
				}
				if (agentControl.controllerOf(sessionId) === null) {
					throw new AgentAccessFailure('user_in_control', 'The user took control of this conversation in Studio');
				}
				await sendRemotePrompt(projectId, laneId, text, mode);
			}),
		roles: () => {
			const configured = roleModels();
			const labels = new Map(STANDARD_ROLE_METAS.map((role) => [role.id, role.label]));
			return [...new Set([...labels.keys(), ...Object.keys(configured)])].map((id) => ({
				id,
				label: labels.get(id) ?? id,
				model: configured[id] ? roleConfigFromSelector(configured[id]).model || null : null
			}));
		},
		quota: async () => {
			await quotaStore.refresh();
			return { readAt: quotaStore.lastFetchedAt, providers: quotaProviders(quotaStore.reports) };
		},
		quotaAlert: (provider) => {
			if (!provider) return null;
			const found = quotaProviders(quotaStore.reports).find((entry) => providersMatch(entry.provider, provider));
			return found && found.state !== 'ok' ? found : null;
		},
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
			// Nessun soft-cap di agenti (RAM-002): l'unica conferma che il
			// dispatcher puo' ancora chiedere e' il consenso sui file locali.
			const id = `local_files:${taskId}`;
			const found = dispatchConfirmationsStore.findConfirmation(id);
			if (!found || found.prompt.projectId !== projectId) return null;
			let attempt = confirmationAttempts.get(found.prompt);
			if (!attempt) {
				attempt = crypto.randomUUID();
				confirmationAttempts.set(found.prompt, attempt);
			}
			return {
				id,
				kind: found.kind,
				message: m.l10n_state_run_task_profile_consent(),
				files: found.prompt.review.pendingCandidates.map((candidate) => candidate.relativePath),
				attempt
			};
		},
		// Stesso dispatcher della coda e del telefono, destinazione predefinita:
		// Principale se libera, worktree nuovo se un altro agente ci lavora.
		// Nessuna finestra spostata, nessuna conferma saltata (R-AGA-12).
		runTask: (projectId, taskId, destination) =>
			Promise.resolve(setup.executor.runTask(projectId, taskId, { follow: false, destination })),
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
				planReview: Boolean(session.plan.review),
				entries: session.entries,
				title: session.sessionName,
				provider: session.model?.provider ?? null
			};
		},
		prompts: (projectId, laneId) =>
			promptBus.getPendingsForLane(projectId, laneId).map((request) => ({
				requestId: request.requestId,
				method: request.method,
				title: request.title,
				message: request.message,
				options: [...request.options],
				sessionId: request.sessionId ?? null,
				questions: request.questions as AskQuestion[] | undefined,
				form: request.form
			})),
		completion: (sessionId) => {
			const completion = sessionCompletions.get(sessionId);
			return completion ? { id: completion.id, at: completion.at } : null;
		},
		presentPreview: setup.presentPreview,
		renderPreview: ({ cwd, filePath, title, staticHtml }) => renderPreview({ cwd, filePath, title, snapshot: true, staticHtml }),
		requestTaskTitle,
		notify: (client, project, action, laneId, choice) => notify(client.name, project, action, laneId, choice),
		knownProjects: () =>
			projectStore.registeredProjectMetadata.flatMap((metadata) =>
				metadata.id ? [{ id: metadata.id, name: metadata.label?.trim() || metadata.name, path: metadata.path }] : []
			),
		projectFolders: () => listAgentProjectFolders(projectDeps()),
		openProject: (target) =>
			asAgentFailure(async () => {
				const deps = projectDeps();
				// Solo una cartella che la radice contiene davvero (al primo livello o
				// un repository dentro un contenitore), con il controllo del telefono
				// sul percorso reale.
				if ('folder' in target) return await openAgentProjectFolder(deps, target.folder);
				// Progetto registrato: la cartella deve esistere ancora.
				await deps.readDir(target.path).catch(() => {
					throw new AgentAccessFailure('not_found', 'The folder of this project no longer exists');
				});
				const projectId = openWithoutFocus(target.path);
				if (!projectId) throw new AgentAccessFailure('failed', 'Studio could not open the project');
				await projectStore.flushSave();
				return { projectId };
			}),
		// Solo progetti locali: GitHub resta un'azione di Maurizio in Studio.
		createProject: (name) => asAgentFailure(() => createRemoteProject(name, null, projectDeps())),
		closeProject: setup.closeProject,
		commandAlive: (commandId) => invoke<boolean>('agent_access_command_alive', { commandId }),
		reportResult: async (commandId, ok, error, data) => {
			// Un comando chiuso da uno spegnimento, una revoca o un timeout non
			// e' piu' atteso: il client ha gia' avuto la sua risposta.
			await invoke('agent_access_command_result', { commandId, ok, error: error ?? null, data: data ?? null }).catch(
				() => undefined
			);
		}
	});
	const status = await invoke<AgentAccessStatus>('agent_access_status');
	// Lo stato serve subito a `canConverse` per i comandi che arrivano dopo.
	agentAccessStore.status = status;
	// Permessi tolti o accesso spento mentre Studio era chiuso: nessuna
	// conversazione resta affidata a chi non puo' piu' rispondere.
	releaseUnreachable(status);
	const observer = setInterval(() => {
		// PERF-020: senza accesso attivo o client non c'e' nulla da osservare.
		const current = agentAccessStore.status ?? status;
		if (!current.enabled || current.clients.length === 0) return;
		handle.observe(current.hostId);
	}, OBSERVE_MS);
	const unlisten = await listen<AgentCommandEvent>(COMMAND_EVENT, (event) => {
		if (event.payload) void handle(event.payload);
	});
	// Solo da qui Rust consegna i comandi: prima risponde `not_ready`.
	await invoke('agent_access_frontend_ready');
	return () => {
		clearInterval(observer);
		unlisten();
	};
}
