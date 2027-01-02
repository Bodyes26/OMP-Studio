<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import ProjectScope from '#lib/backend/ProjectScope.svelte';
	import { attachEditorContext } from '#lib/editor/editorContext.ts';
	import { perfLoad, perfMark, perfSpan, startPerfMetrics } from '#lib/perf.ts';
	import { perfLegacy } from '#lib/perfLegacy.ts';
	import { promptBus } from '#lib/agent/promptBus.ts';
	import type TerminalSurface from '#lib/terminal/Terminal.svelte';
	import TerminalStopButton from '#lib/terminal/TerminalStopButton.svelte';
	import type { TerminalStopControl } from '#lib/terminal/stopControl.svelte.ts';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import Chat from '#lib/agent/components/Chat.svelte';
	import { AgentSession } from '#lib/agent/session.svelte.ts';
	import { laneSessionKey, sessionRegistry, type UiResponsePayload } from '#lib/agent/sessionRegistry.ts';
	import { routeBtwSlash, routeGoalSlash, routePlanSlash, routeSessionSlash, type GoalSlashAction } from '#lib/agent/slashRouter.ts';
	import { routeScheduleSlash } from '#lib/agent/scheduledMessage.ts';
	import { emptyScheduleDraft, scheduledMessages, type ScheduleDraft } from '#lib/agent/scheduledMessages.svelte.ts';
	import { idleChats } from '#lib/agent/idleChats.svelte.ts';
	import { setPlanHost } from '#lib/agent/planController.svelte.ts';
	import { goalTitle } from '#lib/agent/guidedGoal.ts';
	import type { RpcCommand, ThinkingLevel } from '#lib/agent/wire.ts';
	import ImageModal from '#lib/agent/components/ImageModal.svelte';
	import { IconListTodo, IconNewChat, IconDesign, IconLab, IconViewPreview } from '#lib/icons.ts';
	import { activeSurfaceTab } from '#lib/agent/laneSurfaces.ts';
	import TopBar from '#lib/components/TopBar.svelte';
	import FileTree from '#lib/components/FileTree.svelte';
	import type EditorSurface from '#lib/editor/Editor.svelte';
	import type DesignSurfaceComponent from '#lib/design/DesignSurface.svelte';
	import DesignDeck from '#lib/design/DesignDeck.svelte';
	import DesignStage from '#lib/design/DesignStage.svelte';
	import BrowserWorkspace from '#lib/design/BrowserWorkspace.svelte';
	import { browserWorkspaces } from '#lib/design/browserWorkspace.svelte.ts';
	import AgentPanel from '#lib/components/AgentPanel.svelte';
	import SidebarHeader, { type SidebarSection } from '#lib/components/SidebarHeader.svelte';
	import WorkHistory from '#lib/components/WorkHistory.svelte';
	import type { CommitInfo } from '#lib/components/git/types.ts';
	import SurfaceSwitch from '#lib/components/SurfaceSwitch.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SurfaceBoundary from '#lib/ui/SurfaceBoundary.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import CharWave from '#lib/ui/CharWave.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import NoticeDeck from '#lib/ui/NoticeDeck.svelte';
	import { useNotices } from '#lib/ui/notices.svelte.ts';
	import UsagePopover, { type ProviderHost } from '#lib/components/UsagePopover.svelte';
	import ProjectPicker from '#lib/components/ProjectPicker.svelte';
	import ProjectRelink from '#lib/components/ProjectRelink.svelte';
	import GitPanel from '#lib/components/GitPanel.svelte';
	import { confirmDiagram } from '#lib/diagramAck.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import type UpdateWindowSurface from '#lib/components/updates/UpdateWindow.svelte';
	import type SettingsModalSurface from '#lib/components/settings/SettingsModal.svelte';
	import AutomationIndicator from '#lib/components/automations/AutomationIndicator.svelte';
	import StatusBarChips from '#lib/components/StatusBarChips.svelte';
	import RemoteBuildAsk from '#lib/components/RemoteBuildAsk.svelte';
	import LaneRequestDock from '#lib/components/LaneRequestDock.svelte';
	import UpdateStatusButton from '#lib/components/updates/UpdateStatusButton.svelte';
	import { ompUpdater } from '#lib/stores/ompUpdater.svelte.ts';
	import { updateCenter } from '#lib/stores/updateCenter.svelte.ts';
	import RemotePreviewDialog from '#lib/components/RemotePreviewDialog.svelte';
	import MovedSessionDialog from '#lib/agent/components/MovedSessionDialog.svelte';
	import { closePreviews } from '#lib/backend/remotePreview.svelte.ts';
	import { ompSync } from '#lib/backend/ompSync.svelte.ts';
	import { continueSessionOn, moveErrorText, noteMoveOutcome, sessionMoveManifest, type SwitchResult } from '#lib/agent/sessionMove.ts';
	import { initMoveSharing, laneMoves, projectAt, subscribeLaneMoves, type MoveView } from '#lib/agent/moveViews.ts';
	import { followLiveChat, liveChats } from '#lib/agent/liveChat.svelte.ts';
	import { copySwitchPlan, type CopySwitchDestination } from '#lib/agent/machineSwitch.ts';
	import { beginTransit, endTransit, updateTransit } from '#lib/agent/machineTransit.ts';
	import MachineTransitVeil from '#lib/components/MachineTransitVeil.svelte';
	import { automationsStore } from '#lib/automations/store.svelte.ts';
	import { presenceStore } from '#lib/automations/presence.svelte.ts';
	import PresenceDialogs from '#lib/components/automations/PresenceDialogs.svelte';
	import { startAutomationHost, notifyAutomationAgentEvent } from '#lib/automations/host.svelte.ts';
	import { loadAutomationSession } from '#lib/automations/runtime.svelte.ts';
	import { getAutomationAssistantActiveCount } from '#lib/automations/assistant.svelte.ts';
	import { occurrenceNeedsAttention } from '#lib/automations/activity.ts';
	import { getDirtyEditorPaths, getDirtyFilesForProject, unregisterProjectDirty } from '#lib/editorActivity.svelte.ts';
	import { disposeWorkspaceCache } from '#lib/editor/workspaceCacheRegistry.ts';
	import { t as automationText, getLocale as automationLocale } from '#lib/automations/i18n.ts';
	import type { AutomationContext, AutomationProjectRequest } from '#lib/automations/types.ts';
	import { pathKey } from '#lib/utils/paths.ts';
	import type { EditorDiffRequest } from '#lib/editor/editorDiffRequest.ts';
	import type { BranchDiffOpenOptions } from '#lib/git/branchDiffTree.ts';
	import CloseConfirmModal, { type ProjectCloseTarget } from '#lib/components/CloseConfirmModal.svelte';
	import QuickOpen from '#lib/components/QuickOpen.svelte';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import type QueueDrawerSurface from '#lib/components/QueueDrawer.svelte';
	import type SetupExperienceSurface from '#lib/components/setup/SetupExperience.svelte';
	import type ShortcutsHelpModalSurface from '#lib/agent/components/ShortcutsHelpModal.svelte';
	import { shortcutsModalStore } from '#lib/stores/shortcutsModal.svelte.ts';
	import { isShortcutsHelpKey, projectCycleDirection, projectJumpDigit, projectJumpIndex } from '#lib/shortcuts/shortcutMatch.ts';
	import { anyModalSurfaceOpen } from '#lib/focusTrap.ts';
	import { projectJumpHints } from '#lib/shortcuts/projectJump.svelte.ts';
	import { provenance, machineName, projectGroup } from '#lib/stores/projectMachines.svelte.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { nextOnlineCopy } from '#lib/stores/projectCopies.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import TaskEditor from '#lib/components/TaskEditor.svelte';
	import TaskSaveNotice from '#lib/components/task-editor/TaskSaveNotice.svelte';
	import TaskPreparationStrip from '#lib/components/TaskPreparationStrip.svelte';
	import TaskComparison from '#lib/components/TaskComparison.svelte';
	import { taskPreparation, type PreparationProject } from '#lib/stores/taskPreparation.svelte.ts';
	import { assistantSettings } from '#lib/stores/composerAssistant.svelte.ts';
	import { preparationRevision, type PreparedChoice, type TaskProposal } from '#lib/agent/taskPreparation.ts';
	import { composerFor, taskHandoff, type TaskSeed } from '#lib/agent/taskHandoff.svelte.ts';
	import { rememberTaskImages } from '#lib/agent/taskImages.ts';
	import type { ProjectDraft } from '#lib/agent/projectDrafts.svelte.ts';
	import { inspection } from '#lib/agent/inspection.svelte.ts';
	import PromptInspector from '#lib/agent/components/PromptInspector.svelte';
	import { photoEditor } from '#lib/agent/photoEditor.svelte.ts';
	import { chatReveal } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { fly } from 'svelte/transition';
	import { isLaneRoutable } from '#lib/agent/automationGate.ts';
	import { draftTitle } from '#lib/agent/projectDrafts.svelte.ts';
	import { prepareMergedTask } from '#lib/agent/taskHomeRequest.ts';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import { studioUpdaterStore } from '#lib/stores/studioUpdater.svelte.ts';
	import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
	import { ompChangelogStore } from '#lib/stores/ompChangelog.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import FreePoolNotice from '#lib/components/freeModels/FreePoolNotice.svelte';
	import ModelPickerDialog from '#lib/components/models/picker/ModelPickerDialog.svelte';
	import { resolveSettingsSection } from '#lib/settings/navigation.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { backgroundJobs } from '#lib/stores/backgroundJobs.svelte.ts';
	import { pace, type PaceJob } from '#lib/stores/pace.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { secondaryCopyIds, startupRemoteLane } from '#lib/stores/projectCopies.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { workingMachines } from '#lib/stores/workingMachines.ts';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { notifyTaskStartOutcome } from '#lib/stores/taskStartNotice.ts';
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	import { checkOriginBehind, updateBehindCopies, type OriginCheck, type OriginProgress } from '#lib/stores/gitPreflight.svelte.ts';
	import GitPreflightDialog from '#lib/components/machines/GitPreflightDialog.svelte';
	import type { OutcomeSample } from '#lib/stores/machineAlerts.ts';
	import type { DesktopHostSnapshot } from '#lib/backend/host.ts';
	import { ensureTaskOnCopy } from '#lib/stores/remoteQueue.ts';
	import { flushCachedHosts, loadCachedHosts, mergeCachedHosts, saveCachedHosts } from '#lib/stores/remoteHostCache.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { machineChoices, type MachineChoice, type MachineCopy } from '#lib/agent/machineChoice.ts';
	import type { SessionCopy } from '#lib/agent/sessionCopies.ts';
	import { dispatchOwner } from '#lib/stores/autoDispatchOwner.ts';
	import { autoDispatchGate, chooseTaskStart, runsTaskHere, type StartCopy, type TaskStartDecision } from '#lib/stores/autoDispatchGate.ts';
	import { notificationManager, idleSecondsOn } from '#lib/stores/notifications.svelte.ts';
	import { remoteHeadsUpCandidates } from '#lib/stores/projectActivity.ts';
	import { usedLast } from '#lib/stores/notificationPresence.ts';
	import {
		mapRemoteSurfaceEvent,
		parseRemoteSurfaceEvent,
		type SurfaceEventName,
		type SurfacePayload
	} from '#lib/remote/surfaceEvents.ts';
	import {
		localViewPinStore,
		pendingSurfaceFromEvent,
		isKnownRemoteOrigin
	} from '#lib/stores/localViewPin.svelte.ts';
	import { resolveTargetLane } from '#lib/agent/laneRouting.ts';
	import LocalViewPinControls from '#lib/agent/components/LocalViewPinControls.svelte';
	import { setupFlow, SETUP_STEPS, type SetupStatus, type SetupStepId, type SetupProgress } from '#lib/stores/setupFlow.svelte.ts';
	import { headsUpSeen } from '#lib/agent/headsUpSeen.svelte.ts';
	import { companionStore, type CompanionProjectRuntime } from '#lib/stores/companion.svelte.ts';
	import { buildAttentionRequest } from '#lib/stores/companionAttention.ts';
	import { resolveLatestAssistantReference, setupCompanionConversationHost } from '#lib/companion/hostConversation.ts';
	import { askQuestionText } from '#lib/agent/askTitle.ts';
	import { activeQuotaStore } from '#lib/stores/activeQuota.svelte.ts';
	import { autoDispatchWaitNote, canOpenForTask, remoteAutomationGate, resolveAutomationGate, type AutomationGate } from '#lib/agent/automationGate.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { providersMatch } from '#lib/quota/providers.ts';
	import { onDestroy } from 'svelte';
	import { gitDiffStore } from '#lib/stores/gitDiff.svelte.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { normalizeProjectPath, projectStore, type AgentState, type Project } from '#lib/stores/projects.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { rulesStore } from '#lib/stores/rules.svelte.ts';
	import { PANEL_SPLIT as SPLIT, DEFAULT_COLUMN_ORDER, panelScope, panelMetrics, resizePanel, panelKeyValue, panelPlacement, filesOnRight, resolveLayout, type PanelGeometry, type SplitterAxis } from '#lib/panelGeometry.ts';
	import { taskStore, formatTaskPrompt, type StudioTask, type TaskRunLaneContext } from '#lib/stores/tasks.svelte.ts';
	import { runTaskStart, taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { mergeRemoved, parseReplicatedQueue, type RemovedTasks } from '#lib/stores/queueReplication.ts';
	import type { RemoteDispatchAnswer, RemoteDispatchOutcome } from '$remote-protocol';
	import { promptHash, taskLabel } from '#lib/stores/taskTitle.ts';
	import { requestTaskTitle } from '#lib/stores/backgroundJobs.svelte.ts';
	import { nextAutoDispatchTask } from '#lib/quota/scheduleQueue.ts';
	import { parkSessionUntilReset, scheduleRunner } from '#lib/stores/scheduleRunner.svelte.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { startRemoteProjection } from '#lib/remote/projection.svelte.ts';
	import { setupRemoteCommands, toDispatchOutcome, type RunTaskOutcome, RemoteCommandFailure, type RemoteCommandExecutor } from '#lib/remote/commands.ts';
	import { setupAgentAccess } from '#lib/agentAccess/setup.ts';
	import { agentControl, clientHandlesAttention, type AgentJobRecord } from '#lib/agentAccess/control.svelte.ts';
	import { AgentAccessFailure } from '#lib/agentAccess/protocol.ts';
	import type { AgentCloseOutcome, AgentCloseReason } from '#lib/agentAccess/handler.ts';
	import { createTaskCommands } from '#lib/remote/taskCommands.ts';
	import { abortRemoteLane, sendRemotePrompt, stageRemoteAttachment, refreshRemoteContext, compactRemoteContext } from '#lib/remote/sessionCommands.ts';
	import { initRemoteChat, remoteChatHistory, remoteGetArtifact } from '#lib/remote/chat.ts';
	import { listRemoteProjectFolders, openRemoteProject, createRemoteProject } from '#lib/remote/projectCommands.ts';
	import { createLaneConfigCommands } from '#lib/remote/laneConfigCommands.ts';
	import { sessionCompletions } from '#lib/agent/completion.svelte.ts';
	import { listRemoteSessions, remoteSessionHistory, resumeRemoteSession } from '#lib/remote/historicalCommands.ts';
	import { remoteDesign } from '#lib/remote/designCommands.ts';
	import { markRemoteSessionSeen } from '#lib/remote/completion.svelte.ts';
	import { dispatchConfirmationsStore } from '#lib/lanes/dispatchConfirmations.svelte.ts';
	import { remoteConfirmations } from '#lib/remote/remoteConfirmations.svelte.ts';
	import { profileCandidatesOf } from '#lib/remote/remoteConfirmations.ts';
	import { startCopiesForProject } from '#lib/stores/startTargets.ts';
	import { applyRoleToSession, RoleApplyError } from '#lib/agent/laneRole.ts';
	import { setUsageContext, shortcutLabel, trackUsage } from '#lib/usage/track.ts';
	import type { UsageFeature, UsageSource } from '#lib/usage/catalog.ts';
	import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
	import { laneLabelFor } from '#lib/lanes/laneLabelFor.ts';
	import { closeLane as closeHostLane, deleteWorktreeLane } from '#lib/lanes/laneLifecycle.ts';
	import {
		laneOrchestrator,
		type SurfaceSwitchOutcome,
		type TerminalMetaEntry
	} from '#lib/lanes/laneOrchestrator.svelte.ts';
	import { describeLaneProcess } from '#lib/lanes/processSupervisor.ts';
	import { laneBranchDeleteArgs } from '#lib/lanes/laneCleanup.ts';
	import {
		decideAutoDispatch,
		decideQueueRoute,
		mainLaneReservations,
		resolveQueueRoot,
		type QueueRoute
	} from '#lib/lanes/queueDispatch.ts';
	import {
		AUTO_DISPATCH_STABLE_MS,
		AUTO_DISPATCH_STABLE_MS_TERMINAL,
		AutoDispatchArbiter,
		type AutoDispatchCandidate
	} from '#lib/lanes/autoDispatchArbiter.ts';
	import { routeLoopSlash } from '#lib/agent/loopMode.ts';
	import { routePrewalkSlash } from '#lib/agent/prewalk.ts';
	import LaneStrip from '#lib/components/LaneStrip.svelte';
	import LaneDispatchDialog from '#lib/components/LaneDispatchDialog.svelte';
	import LaneProfileDialog from '#lib/components/LaneProfileDialog.svelte';
	import { chatReceiptStore } from '#lib/agent/chatReceipts.svelte.ts';
	import { CHAT_RECEIPT_RETENTION_MS } from '#lib/agent/chatReceipts.ts';
	import ExecutionGuardDialog from '#lib/components/ExecutionGuardDialog.svelte';
	import type { ExecutionClaim } from '#lib/stores/executionGuard.ts';
	import {
		acquireTaskExecution,
		executionElsewhere,
		executionMachineFor,
		guardProjectKey,
		initExecutionGuard,
		releaseTerminalGuardClaim,
		syncExecutionGuardIfChanged
	} from '#lib/stores/executionGuardRuntime.ts';
	import UsagesPanel from '#lib/components/UsagesPanel.svelte';
	import { symbolUsages, type UsageOrigin } from '#lib/editor/symbolUsages.svelte.ts';
	import LaneReviewModal from '#lib/components/LaneReviewModal.svelte';
	import { laneLanding } from '#lib/lanes/laneLanding.svelte.ts';
	import {
		agentLanes,
		type AgentLaneDispatchOutcome,
		type CorsieBridgePayload
	} from '#lib/lanes/agentLanes.svelte.ts';
	import {
		recordAllowlistDecision,
		reviewProjectProfile,
		type ProjectProfileReview
	} from '#lib/lanes/laneProfile.ts';
	import { MAIN_LANE_ID, type AgentLane, type LaneId, type ProjectId } from '#lib/types/lanes.ts';
	import {
		laneSurfaceStore,
		type LaneDiagramPayload,
		type LanePreviewPayload
	} from '#lib/stores/laneSurfaces.svelte.ts';
	import {
		openItemsScope,
		sessionOpenItems,
		sessionOpenItemsTracker,
		type SessionOpenItems
	} from '#lib/stores/sessionOpenItems.ts';
	import { labLaneFor, openLabEntry } from '#lib/lanes/laneActions.ts';
	import PreviewRenderHost from '#lib/prototype/PreviewRenderHost.svelte';
	import { labApi, labApiFor } from '#lib/lab/api.ts';
	import type { TerminalSessionInfo } from '#lib/terminal/terminal.ts';
	import { emit, invoke, listen, routeErrorText } from '#lib/backend/ipc.ts';
	import { flushSync, onMount, tick, untrack } from 'svelte';
	import { liveBuilds } from '#lib/design/liveBuild.svelte.ts';
	import { designSlug } from '#lib/design/names.ts';
	import { resolveTaskBranchLane, deleteCreatedTaskBranch } from '#lib/lanes/taskBranchLaunch.ts';
	import { planViewStart, type ViewStartPlan } from '#lib/lanes/taskBranchPlan.ts';
	import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
	import { startBranchDraft } from '#lib/lanes/branchDraftLaunch.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import { registerSnapshotProvider, studioLog } from '#lib/diagnostics/studioLog.ts';
	import { pendingRestore, recoverPendingRestore } from '#lib/stores/pendingRestore.svelte.ts';
	import { markSwitch } from '#lib/switchDissolve.ts';
	import { projectSettle } from '#lib/stores/projectSettle.svelte.ts';
	import ColumnPlaceholder from '#lib/components/ColumnPlaceholder.svelte';
	import { getCurrentWebview } from '@tauri-apps/api/webview';
	import { openPaths, externalOpenState } from '#lib/externalOpen.svelte.ts';
	import ExternalFilesPanel from '#lib/components/ExternalFilesPanel.svelte';
	import { physicalToCssPoint } from '#lib/agent/chatDrop.ts';

	let automationSessionId = $state<string | null>(null);
	/** Macchina che esegue la corsia automatica aperta: lo storico e' di la'. */
	let automationSessionMachine = $state<string>(LOCAL_MACHINE);
	let automationSession = $state<AgentSession | null>(null);
	let automationSessionLoading = $state(false);
	let automationSessionError = $state<string | null>(null);
	let pendingAutomationClose = $state<{ id: string; name: string; path: string } | null>(null);
	let closingAutomationProject = $state(false);
	const automationWorkspaceOpen = $derived(automationsStore.opened || automationSessionId !== null);
	const viewedAutomationExecution = $derived(
		automationsStore.snapshotFor(automationSessionMachine)?.runs.flatMap((run) => run.executions).find((execution) => execution.sessionId === automationSessionId)
	);
	const automationSessionReadOnly = $derived(
		// La corsia di un'altra macchina e' viva di la': qui se ne mostra solo
		// lo storico, e rispondere da questa finestra non arriverebbe all'agente.
		automationSessionMachine !== LOCAL_MACHINE
		|| (viewedAutomationExecution?.state !== 'running' && viewedAutomationExecution?.state !== 'needsInput')
	);

	function closeAutomations() {
		automationSessionId = null;
		automationSession = null;
		automationSessionError = null;
		automationsStore.close();
	}

	/**
	 * Apre l'elenco delle automazioni. `machine` e' quella della vista da cui
	 * si torna (una corsia automatica remota non deve riportare qui l'elenco
	 * locale); dal tray e dalla barra resta questa macchina (D-C3).
	 */
	function openAutomations(runId?: string, machine: string = LOCAL_MACHINE) {
		automationSessionId = null;
		automationSession = null;
		// Gesto esplicito: la superficie si carica subito, non attende la coda idle.
		void automationsViewSurface.load();
		automationsStore.open(undefined, machine);
		if (runId) automationsStore.selectedRunId = runId;
	}

	async function openAutomationSession(sessionId: string, machine: string = automationsStore.machine) {
		// La corsia vive sulla macchina che l'ha eseguita: lo storico va letto
		// la', non sul disco di questa (D-C3). L'indicatore passa questa
		// macchina anche quando la vista e' aperta su un'altra.
		automationSessionMachine = machine;
		const execution = automationsStore.snapshotFor(machine)?.runs.flatMap((run) => run.executions).find((item) => item.sessionId === sessionId);
		automationSessionId = sessionId;
		automationSession = null;
		automationSessionError = null;
		automationSessionLoading = true;
		automationsStore.close();
		try {
			const loaded = execution ? await loadAutomationSession(execution.id, machine) : undefined;
			if (automationSessionId !== sessionId) return;
			automationSession = loaded ?? null;
			if (!loaded) automationSessionError = automationText('host_session_unavailable');
		} catch (error) {
			if (automationSessionId === sessionId) automationSessionError = String(error);
		} finally {
			if (automationSessionId === sessionId) automationSessionLoading = false;
		}
	}

	function buildAutomationContext(): AutomationContext {
		const busyPaths = new Set<string>();
		let interactiveAgentCount = getAutomationAssistantActiveCount();
		for (const dirtyPath of getDirtyEditorPaths()) busyPaths.add(dirtyPath);
		for (const project of projectStore.projects) {
			// Le copie di un'altra istanza lavorano su quella macchina: uscire o
			// aggiornare questa non le interrompe, quindi non contano come lavoro locale.
			if (project.external || projectStore.isRemote(project)) continue;
			for (const lane of laneOrchestrator.getMountedLanes(project)) {
				const gate = automationGate(project.id, lane.laneId, false);
				if (!gate.ready && gate.block !== 'no-session') {
					if (project.canonicalProjectPath) busyPaths.add(project.canonicalProjectPath);
					if (lane.workspacePath) busyPaths.add(lane.workspacePath);
				}
				const session = registeredSessionFor(project, lane.laneId);
				if (session
					? session.isStreaming || session.automationSnapshot.runActive || session.automationSnapshot.awaitingRun || session.backgroundPending
					: terminalBusy[runtimeKey(project, lane.laneId)] || laneOrchestrator.laneAgentState(project, lane.laneId) === 'working' ||
						linkStore.laneWorkingRemotely(project.id, lane.laneId)) {
					interactiveAgentCount++;
				}
			}
		}
		return {
			projects: projectStore.registeredProjectMetadata.map((metadata) => ({
				id: metadata.id ?? pathKey(metadata.path),
				path: metadata.path,
				name: metadata.label?.trim() || metadata.name,
				open: projectStore.projects.some((project) => !project.external && project.canonicalProjectPath && pathKey(project.canonicalProjectPath) === pathKey(metadata.path)),
				workspacePaths: projectStore.projects
					.filter((project) => !project.external && project.canonicalProjectPath && pathKey(project.canonicalProjectPath) === pathKey(metadata.path))
					.flatMap((project) => laneOrchestrator.getMountedLanes(project).flatMap((lane) => lane.workspacePath ? [lane.workspacePath] : []))
			})),
			busyPaths: [...busyPaths],
			interactiveAgentCount,
			interactiveWaiting: dispatchConfirmationsStore.concurrencyPrompt !== null
		};
	}

	async function handleAutomationProjectRequest(request: AutomationProjectRequest) {
		if (request.operation === 'open') {
			const active = projectStore.activeId;
			if (!projectStore.openProject(request.path)) throw new Error(automationText('host_session_unavailable'));
			if (active) projectStore.activeId = active;
			await projectStore.flushSave();
			return;
		}
		const project = projectStore.projects.find((item) => !item.external && item.canonicalProjectPath && pathKey(item.canonicalProjectPath) === pathKey(request.path));
		if (!project) return;
		const context = buildAutomationContext();
		if (context.busyPaths.some((path) => pathKey(path) === pathKey(request.path))
			|| automationsStore.projectIsReserved(request.path)
			|| taskStore.pendingCountFor(request.path) > 0) {
			throw new Error(automationText('host_locked_detail'));
		}
		projectStore.closeProject(project.id);
		await projectStore.flushSave();
	}

	/**
	 * Chiusura chiesta dall'accesso agenti (R-AGA-23). Chiude solo quando la
	 * scheda si chiuderebbe senza domande: lavoro in corso, modifiche non
	 * salvate, coda (salvo «mantieni» nelle Impostazioni) o automazioni
	 * tornano come conferma da dare in Studio, e nulla cambia. Chiudere non
	 * cancella file, coda o sessioni.
	 */
	async function closeProjectForAgent(projectId: string): Promise<AgentCloseOutcome> {
		const project = projectStore.projects.find((p) => p.id === projectId && !projectStore.isRemote(p) && !p.external);
		if (!project) return { kind: 'not_open' };
		const path = project.canonicalProjectPath;
		const lanes = laneOrchestrator.getMountedLanes(project);
		const workspaces = new Set(
			[path, ...lanes.map((lane) => lane.workspacePath)].flatMap((candidate) => (candidate ? [pathKey(candidate)] : []))
		);
		const reasons: AgentCloseReason[] = [];
		if (getDirtyEditorPaths().some((dirty) => workspaces.has(pathKey(dirty)))) reasons.push('unsaved_changes');
		if (lanes.some((lane) => {
			const gate = automationGate(project.id, lane.laneId, false);
			return !gate.ready && gate.block !== 'no-session';
		})) reasons.push('agent_working');
		if (path && taskStore.pendingCountFor(path) > 0 && settingsStore.general.closeWithQueuedTasks !== 'keep') {
			reasons.push('queued_tasks');
		}
		if (path && (automationsStore.activeRunsFor(path).length > 0 || automationsStore.projectIsReserved(path))) {
			reasons.push('automation_running');
		}
		if (reasons.length > 0) return { kind: 'needs_confirmation', reasons };
		projectStore.closeProject(project.id);
		await projectStore.flushSave();
		return { kind: 'closed' };
	}

	async function finishAutomationProjectClose(stop: boolean) {
		const target = pendingAutomationClose;
		if (!target || closingAutomationProject) return;
		closingAutomationProject = true;
		try {
			if (stop) {
				await Promise.all(automationsStore.activeRunsFor(target.path).map((run) => automationsStore.cancel(run.id)));
			}
			pendingAutomationClose = null;
			handleRequestCloseProject(target.id, true);
		} catch (error) {
			automationsStore.error = String(error);
		} finally {
			closingAutomationProject = false;
		}
	}

	$effect(() => {
		if (automationsStore.opened) {
			untrack(() => {
				automationSessionId = null;
				automationSession = null;
			});
		}
	});

	// Copie su più macchine (R-MI-26, R-MI-27, R-MI-57): un giro appena cambia
	// la cima di una delle due copie o si libera una cartella. Gli altri
	// segnali (fuoco, visibilità, progetto attivato, macchina tornata in linea,
	// cime rilette ogni dieci secondi) vivono in `copySyncStore.start()`.
	$effect(() => {
		if (!projectStore.ready) return;
		const plan = copySyncStore.pairs().map((pair) => ({ pair, signature: copySyncStore.signature(pair) }));
		untrack(() => { for (const { pair, signature } of plan) copySyncStore.syncIfChanged(pair, signature); });
	});

	// Avvisi brevi delle macchine (R-MI-51): presenza e esiti dei giri passano
	// alla deduplica pura, che decide cosa merita un avviso. Gli store si
	// leggono fuori dal tracciamento perche' l'avviso non deve riattivare se
	// stesso; la superficie che lo mostra e' la pila degli avvisi del guscio.
	//
	// Le due chiavi qui sotto cambiano solo quando cambia davvero qualcosa
	// (una macchina va giu', una sessione entra o esce dal lavoro): senza di
	// esse l'effetto rileggeva lo stato di ogni sessione a ogni token di
	// streaming, per tutte le sessioni aperte.
	const workingMachinesKey = $derived([...workingMachines()].sort().join(','));
	$effect(() => {
		if (!projectStore.ready) return;
		const peers = linkStore.status.peers.map((peer) => ({ id: peer.id, name: peer.name, online: peer.online }));
		const outcomes: OutcomeSample[] = [];
		// Le copie del progetto a schermo: l'esito e' registrato sulla copia
		// locale anche quando si guarda quella dell'altra macchina (F41).
		const viewed = untrack(() => {
			const active = projectStore.activeProject;
			return new Set<string>(active ? [active, ...projectOrder.copiesOf(active)].map((copy) => copy.id) : []);
		});
		for (const [key, outcome] of Object.entries(copySyncStore.outcomes)) {
			const separator = key.indexOf('|');
			if (separator < 0) continue;
			const localId = key.slice(0, separator);
			const machineId = key.slice(separator + 1);
			const peer = linkStore.machineFor(machineId);
			// Una macchina spenta non produce avvisi: l'ultimo esito resta fermo.
			if (!peer?.online) continue;
			const project = projectStore.projects.find((candidate) => candidate.id === localId);
			outcomes.push({
				machine: machineId,
				name: peer.name,
				project: project?.name ?? localId,
				advanced: outcome.advanced,
				merged: outcome.merged,
				journalOnly: outcome.journalOnly,
				blocked: outcome.blocked,
				head: outcome.head,
				viewed: viewed.has(localId)
			});
		}
		// Solo la caduta di una macchina al lavoro si mostra, nella sua chat
		// (IMP-008). La lettura passa dalla chiave derivata: l'effetto non
		// sottoscrive lo stato delle sessioni.
		const working = new Set(workingMachinesKey ? workingMachinesKey.split(',') : []);
		untrack(() => machineAlertFeed.update(peers, outcomes, working));
	});

	// Code dei progetti di altre macchine (R-MI-15): lo specchio segue il
	// riepilogo di ogni host; le modifiche fatte qui ripartono appena l'host
	// risponde. Le scritture avvengono fuori dal tracciamento: lo specchio
	// cambia `taskStore.tasks`, che qui non deve diventare una dipendenza.
	$effect(() => {
		const plan: Array<[string, Array<{ project: Project; key: string; hostPath: string; tasks: StudioTask[] }>]> = [];
		for (const [machine, snapshot] of Object.entries(linkStore.hosts)) {
			if (snapshot.reduced) continue;
			// Indice per percorso una volta per host: senza, ogni progetto filtrava
			// l'intera coda dell'host (O(progetti x task), PERF-020).
			const tasksByPath = new Map<string, StudioTask[]>();
			const pathKey = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
			for (const task of snapshot.tasks) {
				const key = pathKey(task.projectPath);
				const bucket = tasksByPath.get(key);
				if (bucket) bucket.push(task);
				else tasksByPath.set(key, [task]);
			}
			const entries: Array<{ project: Project; key: string; hostPath: string; tasks: StudioTask[] }> = [];
			for (const project of projectStore.projects) {
				if (project.machineId !== machine || !project.canonicalProjectPath || !project.hostProjectId) continue;
				const hostPath = snapshot.projects.find((host) => host.id === project.hostProjectId)?.canonicalProjectPath;
				if (!hostPath) continue;
				entries.push({
					project,
					key: normalizeProjectPath(project.canonicalProjectPath).toLowerCase(),
					hostPath,
					tasks: tasksByPath.get(pathKey(hostPath)) ?? []
				});
			}
			plan.push([machine, entries]);
		}
		untrack(() => {
			for (const [machine, entries] of plan) {
				taskStore.applyHostQueues(machine, entries.map(({ project, ...entry }) => ({
					...entry,
					removed: projectOrder.copiesOf(project).reduce(
						(all, copy) => copy.canonicalProjectPath ? mergeRemoved(all, taskStore.removedFor(copy.canonicalProjectPath)) : all,
						{}
					)
				})));
			}
		});
	});

	// Coda di un progetto remoto (IMP-006): «in attesa» finché l'host non
	// mostra il task nel suo riepilogo, poi «confermato». La consegna riuscita
	// non basta: `awaitingDelivery` toglie l'id solo quando l'host l'ha visto.
	$effect(() => {
		const pending: Record<string, { machineId: string; projectId: string | null }> = {};
		for (const [taskId, machineId] of Object.entries(taskStore.awaitingDelivery)) {
			const project = projectStore.projects.find((candidate) => taskStore.taskById(taskId)?.projectPath ===
				normalizeProjectPath(candidate.canonicalProjectPath ?? '').toLowerCase());
			pending[taskId] = { machineId, projectId: project?.id ?? null };
		}
		// La conferma è solo quella dell'host: `deliveredAcks` cresce quando il
		// suo riepilogo pubblica il task modificato qui.
		const acks = $state.snapshot(taskStore.deliveredAcks);
		untrack(() => machineFeedback.setQueuePending(pending, acks));
	});

	// Ultimo riepilogo di ogni macchina, per riaprire Studio con l'altra spenta
	// e ritrovare le sue tessere (R-MI-11) e le code su cui lasciare task (R-MI-15).
	const cachedHostsApplied = new Set<string>();
	let cachedHosts: Record<string, DesktopHostSnapshot> | null = null;
	let cachedHostsReady = $state(false);
	// PERF-020: si scrive solo dopo la lettura e l'applicazione iniziale, e
	// mai togliendo le macchine ancora abbinate (un peer spento conserva la
	// sua tessera).
	$effect(() => {
		const hosts = linkStore.hosts;
		const peers = linkStore.status.peers;
		// Senza chiave l'elenco delle macchine e' vuoto perche' illeggibile, non perche' revocato.
		if (!cachedHostsReady || !linkStore.ready || linkStore.status.keyMissing) return;
		const merged = mergeCachedHosts(hosts, cachedHosts, peers.map((peer) => peer.id));
		untrack(() => void saveCachedHosts(merged));
	});
	$effect(() => {
		if (!projectStore.ready || !linkStore.ready) return;
		const peers = linkStore.status.peers.map((peer) => ({ id: peer.id, name: peer.name, online: peer.online }));
		untrack(() => void (async () => {
			cachedHosts ??= await loadCachedHosts();
			for (const peer of peers) {
				const cached = cachedHosts[peer.id];
				if (!cached || peer.online || linkStore.hosts[peer.id] || cachedHostsApplied.has(peer.id)) continue;
				cachedHostsApplied.add(peer.id);
				projectStore.syncRemoteProjects(peer.id, peer.name, cached);
				projectStore.markRemoteMachineOffline(peer.id);
				for (const project of projectStore.projects) {
					if (project.machineId !== peer.id || !project.canonicalProjectPath || !project.hostProjectId) continue;
					const hostPath = cached.projects.find((host) => host.id === project.hostProjectId)?.canonicalProjectPath;
					if (hostPath) taskStore.registerRemoteQueue(normalizeProjectPath(project.canonicalProjectPath).toLowerCase(), peer.id, hostPath);
				}
			}
			// Una macchina revocata non torna dalla cache.
			const known = new Set(peers.map((peer) => peer.id));
			for (const machine of cachedHostsApplied) {
				if (known.has(machine)) continue;
				cachedHostsApplied.delete(machine);
				projectStore.removeRemoteMachine(machine);
			}
			if (!cachedHostsReady) cachedHostsReady = true;
		})());
	});
	$effect(() => copySyncStore.start());
	$effect(() => idleChats.start());
	// PERF-034: lo stato dei comandi pesanti in attesa vive nella barra di
	// stato globale; qui si apre il canale e si chiude con il componente.
	$effect(() => pace.connect());
	// Istantanee rimaste da un'operazione git interrotta (RV-G4, S11-G2): una
	// volta per worktree locale aperto, principale o corsia, anche se si apre
	// dopo l'avvio. Ogni cartella recupera solo i propri riferimenti.
	$effect(() => {
		const seen = new Set<string>();
		for (const project of projectStore.localProjects) {
			if (project.canonicalProjectPath) {
				seen.add(project.canonicalProjectPath);
				void recoverPendingRestore(project.canonicalProjectPath);
			}
		}
		for (const project of projectStore.localProjects) {
			for (const lane of laneStore.lanesFor(project.id)) {
				if (lane.kind !== 'git' || lane.status === 'closed' || !lane.workspacePath) continue;
				const path = lane.workspacePath as string;
				if (seen.has(path)) continue;
				seen.add(path);
				void recoverPendingRestore(path);
			}
		}
	});

	const automationContext = $derived.by(() => projectStore.ready ? buildAutomationContext() : null);
	let presenceActivityDigest = '';

	$effect(() => {
		const locale = automationLocale();
		if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) void presenceStore.setLocale(locale);
	});

	$effect(() => {
		// Presenza desktop e notifiche di questa finestra raccontano le
		// automazioni eseguite qui: la vista puo' mostrare quelle di un progetto
		// remoto, che non devono accendere l'attenzione di questa macchina.
		const snapshot = automationsStore.snapshotFor(LOCAL_MACHINE);
		if (!snapshot) return;
		const attention = snapshot.runs.some(occurrenceNeedsAttention);
		const active = snapshot.runs.filter((run) => run.executions.some((execution) =>
			execution.state === 'running' || execution.state === 'needsInput'
		)).map((run) => run.id).join(',');
		const digest = `${attention}:${active}:${automationContext?.interactiveAgentCount ?? 0}:${backgroundJobs.running?.id ?? ''}`;
		if (digest === presenceActivityDigest) return;
		presenceActivityDigest = digest;
		void presenceStore.setAttention(attention);
	});

	let leftSection = $state<SidebarSection>('files');

	/** «Trova usi» dall'editor (EDC-004): i risultati prendono il posto dell'albero. */
	function findUsagesInTree(project: Project, name: string, origin: UsageOrigin) {
		if (!project.lane.workspacePath) return;
		leftSection = 'files';
		if (isSidebarCollapsed) settingsStore.toggleSidebar();
		void symbolUsages.find(project.lane.workspacePath, name, origin, project.machineId);
	}

	function openFileAtLine(projectId: string, filePath: string, line: number) {
		trackUsage('file_open', { detail: 'usages' });
		projectStore.openFile(projectId, filePath);
		showFileTab();
		if (projectStore.activeProject?.lane.kind === 'lab') labCenterView = 'editor';
		terminalOpenRequest = { projectId, filePath, line, id: ++terminalOpenRequestId };
	}

	function showHistory(path: string) {
		taskStore.setHistoryView(path, 'sessions');
		leftSection = 'git';
		if (isSidebarCollapsed) settingsStore.toggleSidebar();
	}

	// Switch di progetto o di corsia: PRIMA che colonne e chat cambino (`$effect.pre`
	// precede il template e gli effetti dei figli) le regioni fotografano cio' che
	// mostrano, cosi' la dissolvenza mirata anima solo cio' che risulta diverso.
	// Il primo valore e il caricamento iniziale dei progetti non sono uno switch.
	// Lo stesso punto avvisa `projectSettle` (PERF-017): un cambio arrivato
	// mentre il precedente non si era assestato fa parte di una serie, quindi
	// niente dissolvenza; il fuoco del composer passa alla chat che compare.
	let lastSwitchKey: string | null = null;
	let lastSwitchProject: string | null = null;
	/** Un tasto o un clic nel frame del cambio agisce sulla corsia nuova, non su quella ancora disegnata. */
	function settleBeforeInput() {
		if (projectSettle.settleForInput()) flushSync();
	}
	/** Dal cambio alla chat disegnata (PERF-020): l'assestamento arriva dopo il disegno. */
	let endSwitchSpan: ((outcome?: string) => void) | null = null;
	$effect(() => {
		if (projectSettle.id !== projectStore.activeId) return;
		if (projectSettle.laneId !== (projectStore.activeProject?.lane.laneId ?? null)) return;
		endSwitchSpan?.();
		endSwitchSpan = null;
	});
	$effect.pre(() => {
		const projectId = projectStore.activeId;
		const laneId = projectStore.activeProject?.lane.laneId ?? null;
		const key = `${projectId}:${laneId}`;
		untrack(() => {
			if (lastSwitchProject !== null && projectId !== null && key !== lastSwitchKey) {
				const kind = projectId !== lastSwitchProject ? 'project' : 'lane';
				const burst = projectSettle.pending;
				const focused = document.activeElement;
				projectSettle.noteChatFocus(
					kind === 'project' && focused instanceof Element && focused.closest('.chat-surface .composer-root') !== null
				);
				markSwitch(kind, !burst);
				endSwitchSpan = perfSpan('switch', kind);
			}
			projectSettle.follow(projectId, laneId);
		});
		lastSwitchKey = key;
		lastSwitchProject = projectId;
	});
	/** Il progetto attivo, solo quando le sue viste sono montate (PERF-017). */
	const settledProject = $derived(
		projectSettle.id === projectStore.activeId ? projectStore.activeProject : null
	);
	/**
	 * Corsia mostrata da albero, pannello Git e centro (PERF-020). Al cambio di
	 * corsia restano su quella lasciata finche' la chat d'arrivo non e'
	 * disegnata: rimontarli nello stesso istante faceva aspettare la chat.
	 */
	let shownLane: { projectId: string; lane: Project['lane'] } | null = null;
	const settledLane = $derived.by(() => {
		const project = settledProject;
		if (!project) return null;
		if (projectSettle.laneId === project.lane.laneId || shownLane?.projectId !== project.id) {
			shownLane = { projectId: project.id, lane: project.lane };
		}
		return shownLane.lane;
	});
	const currentLaneSurface = $derived(
		settledProject && settledLane
			? laneSurfaceStore.getLaneSurface(settledProject.id, settledLane.laneId)
			: laneSurfaceStore.getLaneSurface('', '')
	);
	/** Scheda di superficie a video; `null` quando si vede il file attivo. */
	const activeSurfaceEntry = $derived(
		activeSurfaceTab(currentLaneSurface, Boolean(settledLane?.activeFile))
	);

	/**
	 * Studio Design: il nucleo di OpenPaper pesa, si carica solo quando la
	 * superficie si apre (come l'editor).
	 */
	let DesignSurface = $state<typeof DesignSurfaceComponent | null>(null);
	$effect(() => {
		if (activeSurfaceEntry?.kind === 'design' && !DesignSurface) {
			void import('#lib/design/DesignSurface.svelte').then((module) => (DesignSurface = module.default));
		}
	});

	// Anteprime e diagrammi restano montati nella stessa corsia. Le lavagne
	// vivono fuori dalla chiave dell'editor, anche al cambio di progetto.
	const shownSurfaces = new SvelteSet<string>();
	let shownSurfacesLane = '';
	$effect.pre(() => {
		const lane = `${settledProject?.id}:${settledProject?.machineId}:${settledLane?.laneId}`;
		const key = activeSurfaceEntry?.key;
		untrack(() => {
			if (lane !== shownSurfacesLane) {
				shownSurfacesLane = lane;
				shownSurfaces.clear();
			}
			if (key) shownSurfaces.add(key);
		});
	});

	const currentDesign = $derived.by(() => {
		if (automationWorkspaceOpen || !settledProject || !settledLane || activeSurfaceEntry?.kind !== 'design') return null;
		const projectId = settledProject.id;
		const laneId = settledLane.laneId;
		const tabKey = activeSurfaceEntry.key;
		const machine = settledProject.machineId;
		const path = settledLane.workspacePath;
		return { key: JSON.stringify([projectId, machine, laneId, path, tabKey]), projectId, machine, laneId, path, tabKey };
	});

	function resolveDesign(entry: NonNullable<typeof currentDesign>) {
		const project = projectStore.projects.find((p) => p.id === entry.projectId);
		if (!project || project.machineId !== entry.machine) return null;
		const lane = laneOf(project, entry.laneId);
		if (!lane || lane.workspacePath !== entry.path) return null;
		const { tabs } = laneSurfaceStore.getLaneSurface(project.id, entry.laneId);
		const tab = tabs.find((t) => t.key === entry.tabKey);
		return tab?.kind === 'design' ? { project, lane, tab, tabs } : null;
	}

	/** Titolo, icona e suggerimento delle schede di superficie, per la barra dell'editor. */
	const surfaceHeads = $derived(
		currentLaneSurface.tabs.map((tab) => {
			if (tab.kind === 'diagram') {
				const label = tab.payload.title || m.diagram_default_title();
				return { key: tab.key, label, hint: label, icon: IconLab };
			}
			if (tab.kind === 'design') {
				const label = tab.title ?? m.design_title();
				return { key: tab.key, label, hint: tab.title ? `${m.design_title()} · ${tab.title}` : label, icon: IconDesign };
			}
			const file = tab.filePath.split(/[\\/]/).pop() ?? tab.filePath;
			return { key: tab.key, label: tab.title ?? file, hint: tab.filePath, icon: IconViewPreview };
		})
	);

	/** `/design <id>` apre quel design; senza id quello aggiornato per ultimo. */
	function openDesign(designId: string | null = null) {
		const proj = projectStore.activeProject;
		if (!proj) return;
		laneSurfaceStore.setLaneDesign(proj.id, proj.lane.laneId, designId);
		trackUsage('design_open');
	}

	/** «Porta in chat» di Studio Design: il testo entra nella bozza della corsia, senza inviarlo (SD-019). */
	async function designToChat(projectId: string, laneId: string, text: string) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const lane = project && laneOf(project, laneId);
		if (project && lane?.surface === 'terminal') {
			const terminal = terminalSessionFor(project, laneId);
			if (terminal) return void (await terminal.paste(text));
		} else if (project && registeredSessionFor(project, laneId)?.insertComposerText(text)) return;
		throw new Error(m.design_chat_unavailable());
	}

	/** Dalla versione di un design alla richiesta che l'ha prodotta (SD-017). */
	async function openDesignChat(projectId: string, laneId: string, sessionId: string, prompt: string | null) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project) return;
		if (registeredSessionFor(project, laneId)?.sessionId !== sessionId) await handleResumeSession(projectId, sessionId, laneId);
		if (!prompt) return;
		await tick();
		window.dispatchEvent(new CustomEvent('studio-goto-prompt', { detail: { sessionId, prompt } }));
	}

	/** Torna al file: le schede di anteprime, design e diagrammi restano aperte. */
	function showFileTab() {
		const proj = projectStore.activeProject;
		if (proj) {
			laneSurfaceStore.activateSurface(proj.id, proj.lane.laneId, null);
		}
	}

	function openPreview(filePath: string, origin: string | null = null) {
		const proj = projectStore.activeProject;
		if (proj) {
			void previewViewerSurface.load();
			laneSurfaceStore.setLanePreview(proj.id, proj.lane.laneId, filePath, { origin });
			trackUsage('preview_open');
		}
	}
	let labCenterView = $state<'preview' | 'editor'>('preview');
	const isLabLane = $derived((settledLane ?? projectStore.activeProject?.lane)?.kind === 'lab');
	$effect.pre(() => {
		const project = projectStore.activeProject;
		modelSettingsStore.projectPath = project && !projectStore.isRemote(project)
			? project.canonicalProjectPath ?? null : null;
	});

	async function handleNewFreeDraft() {
		try {
			const entry = await labApi.createPrototype(null);
			await openLabEntry(null, entry);
		} catch (err) {
			console.error('Creazione prototipo libero fallita:', err);
		}
	}
	let agentAnnouncement = $state('');
	const prevAgentStates = new Map<string, string>();
	let announcementQueue: Array<{ name: string; state: string }> = [];
	let announcementTimer: ReturnType<typeof setTimeout> | null = null;

	function flushAnnouncements() {
		if (announcementQueue.length === 0) return;
		const queue = announcementQueue;
		announcementQueue = [];
		announcementTimer = null;

		if (queue.length === 1) {
			const item = queue[0];
			if (item.state === 'working') {
				agentAnnouncement = m.page_agent_announcement_working({ name: item.name });
			} else if (item.state === 'attention') {
				agentAnnouncement = m.page_agent_announcement_attention({ name: item.name });
			} else if (item.state === 'finished') {
				agentAnnouncement = m.page_agent_announcement_finished({ name: item.name });
			}
			return;
		}

		const byState: Record<string, string[]> = {};
		for (const item of queue) {
			if (!byState[item.state]) byState[item.state] = [];
			if (!byState[item.state].includes(item.name)) {
				byState[item.state].push(item.name);
			}
		}

		const parts: string[] = [];
		if (byState['attention']?.length) {
			parts.push(
				m.page_agent_announcement_many_attention({
					count: byState['attention'].length,
					names: byState['attention'].join(', ')
				})
			);
		}
		if (byState['finished']?.length) {
			parts.push(
				m.page_agent_announcement_many_finished({
					count: byState['finished'].length,
					names: byState['finished'].join(', ')
				})
			);
		}
		if (byState['working']?.length) {
			parts.push(
				m.page_agent_announcement_many_working({
					count: byState['working'].length,
					names: byState['working'].join(', ')
				})
			);
		}

		if (parts.length > 0) {
			agentAnnouncement = parts.join(' · ');
		}
	}

	function queueAnnouncement(name: string, state: string) {
		announcementQueue.push({ name, state });
		if (!announcementTimer) {
			announcementTimer = setTimeout(flushAnnouncements, 150);
		}
	}
	/**
	 * L'editor porta con se' Monaco. Viene prefetchato nel task differito di fine
	 * avvio (in idle) oppure caricato immediatamente se l'utente apre un file prima.
	 */
	let EditorComponent = $state<typeof EditorSurface | null>(null);
	let editorLoadPromise: Promise<void> | null = null;
	function loadEditor(): Promise<void> {
		if (EditorComponent) return Promise.resolve();
		if (!editorLoadPromise) {
			editorLoadPromise = import('#lib/editor/Editor.svelte').then((module) => {
				EditorComponent = module.default;
			});
		}
		return editorLoadPromise;
	}

	// Carica l'editor subito se un progetto ha gia' file aperti o se l'utente ne apre uno
	$effect(() => {
		const active = projectStore.activeProject;
		// La barra delle schede vive nell'editor: serve anche con le sole superfici.
		if (active && (active.lane.activeFile || active.lane.openFiles.length > 0 || surfaceHeads.length > 0)) {
			void loadEditor();
		}
	});

	/**
	 * Terminale xterm e relativi addon: chunk pesante (~1.1MB).
	 * Caricato alla prima apertura di una superficie terminale o in idle a fine avvio.
	 */
	let TerminalComponent = $state<typeof TerminalSurface | null>(null);
	let terminalLoadPromise: Promise<void> | null = null;
	function loadTerminal(): Promise<void> {
		if (TerminalComponent) return Promise.resolve();
		if (!terminalLoadPromise) {
			terminalLoadPromise = import('#lib/terminal/Terminal.svelte').then((module) => {
				TerminalComponent = module.default;
			});
		}
		return terminalLoadPromise;
	}

	// Caricamento immediato del terminale se una corsia visibile ha superficie 'terminal'
	$effect(() => {
		const settled = settledProject;
		const shown = settledLane ?? settled?.lane;
		for (const p of projectStore.projects) {
			const mountedLanes = laneOrchestrator.getMountedLanes(p);
			for (const lane of mountedLanes) {
				const isActiveProject = p.id === projectStore.activeId;
				// PERF-020: la corsia attiva in transizione aspetta il settle, cosi'
				// il chunk non parte nel tick del clic.
				if (isActiveProject && p.id === settled?.id && lane.laneId === shown?.laneId) {
					if (shown && shown.kind !== 'lab' && shown.surface === 'terminal') {
						void loadTerminal();
						return;
					}
					continue;
				}
				if (isActiveProject && lane.laneId === p.lane.laneId) continue;
				if (lane.kind !== 'lab' && lane.surface === 'terminal') {
					void loadTerminal();
					return;
				}
			}
		}
	});

	// Modali pesanti montati on-demand con prefetch in idle a fine avvio
	let SettingsModalComponent = $state<typeof SettingsModalSurface | null>(null);
	let settingsModalPromise: Promise<void> | null = null;
	let settingsModalEverOpened = $state(false);
	function loadSettingsModal(): Promise<void> {
		if (SettingsModalComponent) return Promise.resolve();
		if (!settingsModalPromise) {
			settingsModalPromise = import('#lib/components/settings/SettingsModal.svelte').then((module) => {
				SettingsModalComponent = module.default;
			});
		}
		return settingsModalPromise;
	}
	$effect(() => {
		if (settingsStore.open) {
			settingsModalEverOpened = true;
			void loadSettingsModal();
		}
	});

	// Il setup grafico pesa (rovina, passi, terminale): si scarica solo quando
	// serve, come le altre superfici pesanti.
	let SetupExperienceComponent = $state<typeof SetupExperienceSurface | null>(null);
	let setupExperiencePromise: Promise<void> | null = null;
	function loadSetupExperience(): Promise<void> {
		if (SetupExperienceComponent) return Promise.resolve();
		if (!setupExperiencePromise) {
			setupExperiencePromise = import('#lib/components/setup/SetupExperience.svelte').then((module) => {
				SetupExperienceComponent = module.default;
			});
		}
		return setupExperiencePromise;
	}
	$effect(() => {
		if (setupFlow.open) void loadSetupExperience();
	});

	let QueueDrawerComponent = $state<typeof QueueDrawerSurface | null>(null);
	let queueDrawerPromise: Promise<void> | null = null;
	let queueDrawerEverOpened = $state(false);
	function loadQueueDrawer(): Promise<void> {
		if (QueueDrawerComponent) return Promise.resolve();
		if (!queueDrawerPromise) {
			queueDrawerPromise = import('#lib/components/QueueDrawer.svelte').then((module) => {
				QueueDrawerComponent = module.default;
			});
		}
		return queueDrawerPromise;
	}
	$effect(() => {
		if (queueOpen) {
			queueDrawerEverOpened = true;
			void loadQueueDrawer();
			void taskStore.loadRemainingProjects();
		}
	});

	let UpdateWindowComponent = $state<typeof UpdateWindowSurface | null>(null);
	let updateWindowPromise: Promise<void> | null = null;
	let updateWindowEverOpened = $state(false);
	function loadUpdateWindow(): Promise<void> {
		updateWindowPromise ??= import('#lib/components/updates/UpdateWindow.svelte').then((module) => {
			UpdateWindowComponent = module.default;
		});
		return updateWindowPromise;
	}
	$effect(() => {
		if (updateCenter.view) {
			updateWindowEverOpened = true;
			void loadUpdateWindow();
		}
	});

	let ShortcutsHelpModalComponent = $state<typeof ShortcutsHelpModalSurface | null>(null);
	let shortcutsHelpModalPromise: Promise<void> | null = null;
	let shortcutsHelpModalEverOpened = $state(false);
	function loadShortcutsHelpModal(): Promise<void> {
		if (ShortcutsHelpModalComponent) return Promise.resolve();
		if (!shortcutsHelpModalPromise) {
			shortcutsHelpModalPromise = import('#lib/agent/components/ShortcutsHelpModal.svelte').then((module) => {
				ShortcutsHelpModalComponent = module.default;
			});
		}
		return shortcutsHelpModalPromise;
	}
	$effect(() => {
		if (shortcutsModalStore.isOpen) {
			shortcutsHelpModalEverOpened = true;
			void loadShortcutsHelpModal();
		}
	});

	/**
	 * PERF-020: un solo schema per le superfici rare. Al fallimento la promessa
	 * si azzera e resta `failed`, cosi' il retry riprova davvero lo stesso
	 * import() invece di riusare per sempre il rifiuto; il segnaposto nomina
	 * l'errore con riprova finche' il chunk non arriva.
	 */
	type LazySurface<T> = {
		readonly component: T | null;
		readonly failed: boolean;
		load: () => Promise<void>;
		retry: () => Promise<void>;
	};

	function createLazySurface<T>(importer: () => Promise<{ default: T }>): LazySurface<T> {
		let component = $state<T | null>(null);
		let failed = $state(false);
		let pending: Promise<void> | null = null;
		function load(): Promise<void> {
			if (component) return Promise.resolve();
			if (!pending) {
				failed = false;
				pending = importer()
					.then((module) => {
						component = module.default;
					})
					.catch((error) => {
						failed = true;
						console.error('Caricamento superficie fallito:', error);
					})
					.finally(() => {
						if (!component) pending = null;
					});
			}
			return pending;
		}
		return {
			get component() { return component; },
			get failed() { return failed; },
			load,
			retry: () => load()
		};
	}

	const diagramViewerSurface = createLazySurface(() => import('#lib/components/DiagramViewer.svelte'));
	const previewViewerSurface = createLazySurface(() => import('#lib/components/PreviewViewer.svelte'));
	const automationsViewSurface = createLazySurface(() => import('#lib/components/automations/AutomationsView.svelte'));
	const photoEditorSurface = createLazySurface(() => import('#lib/agent/components/PhotoEditor.svelte'));
	const labPreviewSurface = createLazySurface(() => import('#lib/lab/LabPreview.svelte'));

	$effect(() => {
		if (activeSurfaceEntry?.kind === 'diagram') void diagramViewerSurface.load();
	});
	$effect(() => {
		if (activeSurfaceEntry?.kind === 'preview') void previewViewerSurface.load();
	});
	$effect(() => {
		if (automationsStore.opened) void automationsViewSurface.load();
	});
	$effect(() => {
		if (photoEditor.active) void photoEditorSurface.load();
	});
	$effect(() => {
		for (const p of projectStore.projects) {
			for (const lane of laneOrchestrator.getMountedLanes(p)) {
				if (lane.kind === 'lab' && lane.workspacePath && lane.labPrototypeId) {
					void labPreviewSurface.load();
					return;
				}
			}
		}
	});

	// Quando l'utente si ferma su un altro progetto, idrata la coda e le sue
	// corsie; le tessere solo attraversate non leggono nulla (PERF-017).
	$effect(() => {
		const active = settledProject;
		if (active?.canonicalProjectPath && !active.external) {
			void taskStore.loadProject(active.canonicalProjectPath);
			void laneStore.reconcileProject(active.id, active.canonicalProjectPath);
		}
	});

	$effect(() => {
		for (const p of projectStore.projects) {
			const prev = prevAgentStates.get(p.id);
			const curr = p.lane.agentState;
			if (prev && prev !== curr) {
				if (curr === 'working' || curr === 'attention' || curr === 'finished') {
					queueAnnouncement(p.name, curr);
				}
			}
			prevAgentStates.set(p.id, curr);
		}
	});
	// L'effetto sopra si riesegue a ogni cambio di stato di un progetto: il
	// suo cleanup cancellava il timer appena accodato e gli annunci raggruppati
	// non partivano mai. Il timer va annullato solo allo smontaggio.
	onDestroy(() => {
		if (announcementTimer) {
			clearTimeout(announcementTimer);
			announcementTimer = null;
		}
	});

	function agentStateLabel(state?: string): string {
		switch (state) {
			case 'working': return m.page_agent_state_working();
			case 'attention': return m.page_agent_state_attention();
			case 'finished': return m.page_agent_state_finished();
			case 'idle': return m.page_agent_state_idle();
			default: return m.page_agent_state_ready();
		}
	}

	// La barra di stato parla della corsia a schermo, non dell'aggregato del
	// progetto: quello resta sulla tessera nella barra progetti.
	const activeLaneState = $derived.by((): AgentState => {
		const project = projectStore.activeProject;
		if (!project) return 'idle';
		const state = laneOrchestrator.laneAgentState(project, project.lane.laneId);
		return state === 'unknown' ? 'idle' : state;
	});

	// Cosa raccontare nel registro di Studio quando fotografa un'anomalia:
	// progetto attivo, stato della sua sessione e dialoghi del guscio aperti.
	$effect(() =>
		registerSnapshotProvider('studio', () => {
			const p = projectStore.activeProject;
			if (!p) return 'nessun progetto attivo';
			const s = registeredSessionFor(p);
			const session = s
				? `pronta=${s.isReady} insediata=${s.isAttached} insediamento=${s.isAttaching} uscita=${s.exited} agente=${s.agentState}`
				: 'nessuna';
			const modals = Object.entries({
				settings: settingsStore.open,
				setup: setupFlow.open,
				usage: usageOpen,
				picker: pickerOpen,
				queue: queueOpen,
				closeConfirm: closeConfirmModalState.open,
				laneReview: reviewingLane !== null,
				image: viewingImage !== null,
				updates: updateCenter.view !== null
			})
				.filter(([, open]) => open)
				.map(([name]) => name);
			return `progetto=${p.name} corsia=${p.lane.laneId} superficie=${p.lane.surface} stato=${p.lane.agentState} sessione[${session}] dialoghi=${modals.join(',') || 'nessuno'}`;
		})
	);

	onMount(startPerfMetrics);
	$effect(() => {
		let lanes = 0;
		let children = 0;
		for (const session of sessionRegistry.getAllSessions()) {
			if (session.isStreaming || session.agentState === 'working') lanes++;
			for (const child of session.subagents) {
				if (child.status === 'running' || child.status === 'pending') children++;
			}
		}
		perfLoad(lanes, children);
	});

	onMount(() => {
		void notificationManager.init();
		void freeModelsStore.ensureListening();
		laneLanding.init();
		// I tool `corsia_*` passano dallo stesso percorso del click con Shift.
		agentLanes.setHost({
			dispatchTaskInNewLane: (project, taskId, options) => dispatchAgentTask(project, taskId, options)
		});
		function buildResolutionContext() {
			return {
				projects: projectStore.projects,
				// Le corsie dei progetti dell'altra macchina non stanno in
				// `laneStore.lanes`: senza di loro un evento remoto non trova la
				// corsia worktree che lo ha prodotto (F1, R-MI-77).
				lanes: [...laneStore.lanes, ...Object.values(projectStore.remoteLanes).flat()],
				sessions: sessionRegistry.getAllSessions(),
				activeProjectId: projectStore.activeId,
				activeLaneId: projectStore.activeProject?.lane.laneId ?? 'main'
			};
		}

		function routeSurface(event: SurfaceEventName, payload: SurfacePayload, origin: string | null) {
			const context = buildResolutionContext();
			const common = {
				id: payload.id,
				title: payload.title ?? '',
				cwd: payload.cwd ?? '',
				session_id: payload.session_id ?? '',
				lane_id: payload.lane_id,
				project_id: payload.project_id
			};
			if (event === 'diagram://new') {
				void diagramViewerSurface.load();
				laneSurfaceStore.routeDiagramEvent({ ...common, mermaid: payload.mermaid ?? '' }, context, origin);
			} else {
				void previewViewerSurface.load();
				laneSurfaceStore.routePreviewEvent(
					{ ...common, file_path: payload.file_path ?? '', snapshot: payload.snapshot, design_id: payload.design_id, render: payload.render },
					context,
					origin
				);
			}
		}

		/**
		 * R-MI-96: con la colonna locale fissata un evento remoto non apre nulla
		 * qui e finisce nella linguetta della corsia; l'altra macchina segue le
		 * sue regole. Gli eventi locali e le corsie non fissate non cambiano.
		 */
		function handleSurfaceEvent(
			event: SurfaceEventName,
			payload: SurfacePayload,
			origin: string | null,
			onDone?: () => void
		) {
			const target = resolveTargetLane(
				{
					projectId: payload.project_id ?? null,
					laneId: payload.lane_id ?? null,
					cwd: payload.cwd || null,
					sessionId: payload.session_id || null
				},
				buildResolutionContext()
			);
			if (
				target.matched &&
				target.projectId &&
				target.laneId &&
				isKnownRemoteOrigin(origin, LOCAL_MACHINE) &&
				localViewPinStore.isPinned(target.projectId, target.laneId)
			) {
				localViewPinStore.enqueue(
					target.projectId,
					target.laneId,
					pendingSurfaceFromEvent(event === 'diagram://new' ? 'diagram' : 'preview', payload, origin)
				);
				onDone?.();
				return;
			}
			openSurfaceWhenUsedLast(() => {
				routeSurface(event, payload, origin);
				onDone?.();
			});
		}

		/**
		 * D-C2: anteprime e diagrammi si aprono sulla macchina usata per ultima,
		 * nel dubbio su entrambe (stessa regola delle notifiche, R-MI-31). L'ack
		 * del prototipo resta della macchina che esegue (`PreviewRenderHost`):
		 * qui si decide solo dove si guarda.
		 */
		function openSurfaceWhenUsedLast(open: () => void) {
			void usedLast({
				machineId: linkStore.status.machineId,
				peers: linkStore.status.peers,
				idleSeconds: idleSecondsOn
			})
				.then((here) => {
					if (here) open();
				})
				.catch(() => open());
		}

		const unlistenDiagram = listen<LaneDiagramPayload>('diagram://new', (e) => {
			const payload = e.payload;
			if (!payload) return;
			void confirmDiagram(payload);
			trackUsage('diagram_create', { source: 'agent' });
			handleSurfaceEvent('diagram://new', payload, LOCAL_MACHINE);
		});

		const unlistenPreview = listen<LanePreviewPayload>('preview://new', (e) => {
			const payload = e.payload;
			if (!payload) return;
			// Un design annuncia la versione nuova e poi il suo render: conta la prima.
			if (!payload.design_id) trackUsage('preview_create', { source: 'agent' });
			else if (payload.render === false) trackUsage('design_create', { source: 'agent' });
			// PF-0.4: dall'evento alla superficie aperta (l'attesa dell'host
			// nascosto ha il suo span, `event to ack`).
			const closeOpen = perfSpan('preview', 'event to surface(open)');
			handleSurfaceEvent('preview://new', payload, LOCAL_MACHINE, closeOpen);
		});

		// R-MI-77: la macchina che esegue manda il suo payload con il nome della
		// macchina. `project_id` va rimappato sulla copia di questa finestra e un
		// progetto che non e' in barra si scarta: aprire la corsia `main` di un
		// progetto locale omonimo sarebbe peggio che non aprire nulla.
		const unlistenSurface = listen<unknown>('link:surface-event', (e) => {
			const incoming = parseRemoteSurfaceEvent(e.payload);
			if (!incoming) return;
			const mapped = mapRemoteSurfaceEvent(
				incoming.machine,
				incoming.payload,
				new Set(projectStore.projects.map((project) => project.id))
			);
			if (!mapped) return;
			handleSurfaceEvent(incoming.event, mapped, incoming.machine);
		});
		// SD-040: la scheda si apre quando l'agente comincia a scrivere le tavole,
		// anche per un design che nell'archivio non c'e' ancora. Stesse regole di
		// una versione annunciata; una volta per chiamata.
		const openedBuilds = new Set<string>();
		const stopLiveOpen = $effect.root(() => {
			$effect(() => {
				for (const build of liveBuilds.all()) {
					const designId = build.fileId ?? (build.name ? designSlug(build.name) : null);
					if (!build.toolCallId || !designId || !build.boards.length || openedBuilds.has(build.toolCallId)) continue;
					openedBuilds.add(build.toolCallId);
					const payload: SurfacePayload = { id: build.toolCallId, title: build.name ?? '', session_id: build.sessionId, design_id: designId, render: false };
					untrack(() => handleSurfaceEvent('preview://new', payload, build.machine));
				}
			});
		});
		const unlistenBridge = listen<CorsieBridgePayload>('lane-bridge://request', (e) => {
			if (!e.payload) return;
			void agentLanes.handleBridgeRequest(e.payload);
		});
		const unlistenBridgeClosed = listen<{ requestId: string }>('lane-bridge://closed', (e) => {
			if (e.payload) agentLanes.handleBridgeClosed(e.payload.requestId);
		});

		return () => {
			stopLiveOpen();
			void unlistenDiagram.then((un) => un());
			void unlistenPreview.then((un) => un());
			void unlistenSurface.then((un) => un());
			void unlistenBridge.then((un) => un());
			void unlistenBridgeClosed.then((un) => un());
			laneLanding.dispose();
			agentLanes.setHost(null);
		};
	});
	let usageOpen = $state(false);
	let usageAnchor = $state<HTMLElement | null>(null);
	let pickerOpen = $state(false);
	/** Ctrl+O: palette di apertura rapida (C-9, COM-012). */
	let quickOpenOpen = $state(false);
	// Vista aggregata delle code: serve a vedere in un posto solo su quali
	// progetti c'e' lavoro in attesa, senza aprirli uno a uno.
	let queueOpen = $state(false);
	let queueAnchor = $state<HTMLElement | null>(null);
	// Primo avvio guidato: `setupFlow` sa se la finestra è aperta e a che passo;
	// qui resta solo il segnale per il chip della barra.
	let setupIncomplete = $state(false);

	// Avviso prima di avviare un lavoro (IMP-007): le copie indietro rispetto a
	// origin, l'azione scelta e l'azione da riprendere se si è aggiornato prima.
	let originPrompt = $state<{ projectId: string; check: OriginCheck } | null>(null);
	let originUpdating = $state(false);
	let originUpdateError = $state<string[]>([]);
	let originResolve: ((proceed: boolean) => void) | null = null;
	let originChecking = false;

	/**
	 * IMP-007: prima di avviare un lavoro, la copia che lo eseguira' e' indietro
	 * rispetto a origin? Solo quella (R-MI-88, TM-7): interrogare ogni copia in
	 * linea aggiungeva il fetch di tutte le altre macchine a ogni «Avvia».
	 * L'utente può aggiornare prima o partire comunque.
	 * L'avvio automatico della coda è escluso: non c'è nessuno a rispondere a
	 * una domanda, e le regole della coda restano quelle di R-MI-15.
	 */
	async function confirmOrigin(projectId: string, options: RunTaskOptions = {}, onProgress?: OriginProgress): Promise<boolean> {
		if (options.skipOriginCheck || options.auto) return true;
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project?.canonicalProjectPath || projectGroup(project).length < 2) return true;
		if (originChecking || originPrompt !== null) return false;
		originChecking = true;
		// La macchina del lavoro: quella della tessera da cui si avvia. Per le
		// riprese e' la macchina dove vive la sessione, la stessa della tessera.
		const runningMachineId = project.machineId ?? LOCAL_MACHINE;
		try {
			originUpdateError = [];
			const check = await checkOriginBehind(project, { onProgress, runningMachineId }).catch(() => null);
			if (!check || check.behind.length === 0) return true;
			originPrompt = { projectId, check };
		} finally {
			originChecking = false;
		}
		return new Promise<boolean>((resolve) => { originResolve = resolve; });
	}

	function finishOrigin(proceed: boolean): void {
		const resolve = originResolve;
		originResolve = null;
		originPrompt = null;
		originUpdateError = [];
		resolve?.(proceed);
	}

	async function updateOriginAndContinue(): Promise<void> {
		const prompt = originPrompt;
		if (!prompt || originUpdating) return;
		originUpdating = true;
		originUpdateError = [];
		try {
			const outcome = await updateBehindCopies(prompt.check.behind);
			if (outcome.failed.length === 0) {
				finishOrigin(true);
				return;
			}
			// Alcune copie non si sono aggiornate: l'avviso resta con l'esito,
			// così l'utente vede cosa blocca e può ancora partire comunque.
			originUpdateError = outcome.failed.map((entry) => m.git_preflight_failed({ machine: entry.machine, error: entry.error }));
			const project = projectStore.projects.find((candidate) => candidate.id === prompt.projectId);
			const remaining = project
				? await checkOriginBehind(project, { runningMachineId: project.machineId ?? LOCAL_MACHINE }).catch(() => null)
				: null;
			if (remaining && originPrompt) originPrompt = { ...originPrompt, check: remaining };
		} finally {
			originUpdating = false;
		}
	}

	// Richiesta di apertura diff proveniente dal pannello GIT: porta il file
	// nell'editor gia' in modalita' diff, con la revisione giusta.
	let editorDiffRequest = $state<EditorDiffRequest | null>(null);
	let editorDiffRequestId = 0;

	// Ogni chiave identifica una corsia. PTY e GUI sono adapter alternativi
	// della stessa sessione logica e non condividono stato con le altre corsie.
	const terminalSessions = laneOrchestrator.terminalSessions;

	function runtimeKey(project: Project, laneId: string = project.lane.laneId): string {
		return laneOrchestrator.runtimeKey(project.id, laneId);
	}

	function registeredSessionFor(
		project: Project,
		laneId: string = project.lane.laneId
	): AgentSession | undefined {
		return laneOrchestrator.getLaneSession(project.id, laneId);
	}

	function terminalSessionFor(project: Project, laneId: string = project.lane.laneId) {
		return laneOrchestrator.getTerminalSession(runtimeKey(project, laneId));
	}

	sessionRegistry.setFactory((config) => {
		const session = new AgentSession({
			...config,
			openPath: (path) => {
				trackUsage('file_open', { detail: 'chat_agent' });
				void openPaths([path]);
			}
		});
		// Processo omp morto prima di ricevere il prompt: il task e' gia'
		// uscito dalla coda e il suo testo vive solo nel prompt perduto.
		// Rimetterlo in cima alla coda e' l'unico recupero possibile.
		session.onStartupPromptsDropped = () => {
			if (session.scope !== 'lane' || !session.cwd) return;
			// La coda vive solo nella radice canonica: il cwd di una corsia e' il
			// worktree fratello e non deve mai ricevere un tasks.json.
			const owner = projectStore.projects.find((p) => p.id === session.projectKey);
			if (!owner?.canonicalProjectPath) return;
			void taskStore.restoreDroppedTask(owner.canonicalProjectPath, session.sessionId);
		};
		let ran = false;
		let quotaBlocked = false;
		let failed = false;
		let observationQueued = false;
		const automationRoot = () => projectStore.projects.find((project) => project.id === session.projectKey)?.canonicalProjectPath ?? session.cwd;
		session.subscribeSessionEvent((event) => {
			if (session.scope !== 'lane' || !session.cwd) return;
			// I frammenti di testo non cambiano la quota. Non scandire i
			// progetti e non accodare un microtask per ogni frammento.
			if (event.type === 'studio_delta') return;
			if (event.type === 'agent_start') {
				ran = true;
				failed = false;
			}
			if (event.type === 'studio_error') {
				failed = true;
				void notifyAutomationAgentEvent('agentError', automationRoot(), event.error);
			}
			if (!observationQueued) {
				observationQueued = true;
				queueMicrotask(() => {
					observationQueued = false;
					const blocked = session.blockedQuotaState !== null;
					if (blocked && !quotaBlocked) void notifyAutomationAgentEvent('agentQuota', automationRoot());
					quotaBlocked = blocked;
				});
			}
			if (event.type === 'session_settled' && ran) {
				queueMicrotask(() => {
					if (session.pendingUi || session.isStreaming || session.backgroundPending) return;
					if (!failed && !session.blockedQuotaState) void notifyAutomationAgentEvent('agentFinished', automationRoot());
					ran = false;
				});
			}
		});
		return session;
	});
	const terminalMeta = laneOrchestrator.terminalMeta;
	const terminalBusy = laneOrchestrator.terminalBusy;
	const switchingSurface = laneOrchestrator.switchingSurface;
	const activeSwitching = $derived(laneOrchestrator.activeSwitching);
	const agentErrors = laneOrchestrator.agentErrors;
	let viewingImage = $state<{ data: string; mimeType: string } | null>(null);
	let taskEditorTarget = $state<{
		id: string; path: string; projectId: string; laneId: string;
		reply?: string | null; parked?: ProjectDraft; origin?: number;
	} | null>(null);
	let preparedTask = $state<{ task: StudioTask; seed: TaskSeed } | null>(null);
	let commitFocus = $state<{hash: string; nonce: number} | null>(null);
	let taskRequest = 0;
	let chatHome = $state(false);
	let taskEditor: TaskEditor | undefined = $state();
	let acceptingProposal = false;
	type ProposalAnswer = PreparedChoice | 'original' | null;
	let comparison = $state.raw<{
		task: StudioTask;
		proposal: TaskProposal;
		launch: boolean;
		resolve: (answer: ProposalAnswer) => void;
	} | null>(null);
	let reviewingLane = $state<AgentLane | LaneRecord | null>(null);
	$effect(() => agentLanes.watchPlanReviews());
	let movedChat = $state<{ machine: string; transcript: string; onContinue?: () => Promise<void> } | null>(null);

	/**
	 * `corsia_integra` con conflitti consegna la corsia all'utente: la revisione
	 * si apre appena il progetto e' quello in vista (subito, o quando ci torna).
	 */
	$effect(() => {
		const request = agentLanes.reviewRequest;
		if (!request || projectStore.activeId !== request.projectId) return;
		const lane = laneStore
			.lanesFor(request.projectId as ProjectId)
			.find((candidate) => candidate.laneId === request.laneId);
		agentLanes.reviewRequest = null;
		if (lane && lane.status !== 'archived') reviewingLane = lane;
	});

	async function askLaneToResolveConflicts(prompt: string) {
		const project = projectStore.activeProject;
		const lane = reviewingLane;
		if (!project || !lane) return;
		reviewingLane = null;
		await laneLanding.resolveInLane(project, lane.laneId, prompt);
	}
	// La replica conserva l'id: l'ordine degli specchi cambia a ogni riepilogo.
	// L'editor appartiene alla coda scelta all'apertura, non al primo id trovato.
	const activeTaskEditor = $derived(
		taskEditorTarget && projectStore.activeProject?.canonicalProjectPath
		&& taskEditorTarget.projectId === projectStore.activeId
		&& taskEditorTarget.laneId === projectStore.activeProject.lane.laneId
		&& taskEditorTarget.path === normalizeProjectPath(projectStore.activeProject.canonicalProjectPath).toLowerCase()
			? preparedTask?.task ?? taskStore.taskInProject(taskEditorTarget.path, taskEditorTarget.id)
			: undefined
	);

	const guiHosts = $derived.by(() => {
		const list: ProviderHost[] = [];
		for (const session of sessionRegistry.getAllSessions()) {
			// Un progetto o prototipo consuma quota GUI solo se sta effettivamente generando
			// o se ha subagenti in esecuzione in questo momento.
			const isGenerating = session.isStreaming || session.agentState === 'working';
			const activeSubagents = (session.subagents || []).filter(
				(sub) => sub.status === 'running'
			);

			if (!isGenerating && activeSubagents.length === 0) {
				continue;
			}

			const project = projectStore.projects.find(
				(p) => p.id === session.projectKey || p.lane.workspacePath === session.cwd
			);
			const projectName = project?.label?.trim() || project?.name || m.page_project_fallback_name();
			const projectPath = project?.canonicalProjectPath ?? session.cwd;
			// 1. Modello primario attivo nella sessione GUI (solo se sta generando)
			if (isGenerating && session.model) {
				let provider = session.model.provider || '';
				let modelId = session.model.id || session.model.name || '';
				if (!provider && modelId.includes('/')) {
					const parts = modelId.split('/');
					provider = parts[0];
					modelId = parts.slice(1).join('/');
				}
				if (provider) {
					list.push({
						provider,
						model: modelId,
						host: 'OMP Studio',
						project: projectName,
						project_path: projectPath,
						last_active_ms: Date.now(),
						// Senza pin il popover non sa a quale account attribuire la sessione
						credential_pin: cachedSessionPin(session.sessionId || session.sessionFile || undefined, provider)
					});
				}
			}

			// 2. Eventuali subagenti attualmente in esecuzione
			for (const sub of activeSubagents) {
				if (sub.resolvedModel) {
					const parts = sub.resolvedModel.split('/');
					if (parts.length >= 2) {
						list.push({
							provider: parts[0],
							model: parts.slice(1).join('/'),
							host: 'OMP Studio',
							project: projectName,
							project_path: projectPath,
							last_active_ms: Date.now()
						});
					}
				}
			}
		}
		return list;
	});
	// Memoizzazione dei pin credenziali per le sessioni per non invocare ad ogni tick dell'effetto
	let sessionPinsCache = $state<Record<string, Record<string, string>>>({});
	const sessionPinsInFlight = new Set<string>();
	const sessionPinsRetry = new Map<string, number>();
	const prevGeneratingBySession = new Map<string, boolean>();

	/** Pin credenziale gia' letto per sessione e provider, senza avviare letture. */
	function cachedSessionPin(sessionKey: string | undefined, provider: string): string | undefined {
		const cached = sessionKey ? sessionPinsCache[sessionKey] : undefined;
		if (!cached) return undefined;
		if (cached[provider]) return cached[provider];
		const matchedKey = Object.keys(cached).find((p) => providersMatch(p, provider));
		return matchedKey ? cached[matchedKey] : undefined;
	}
	let postGenerationQuotaDebounceTimer: number | null = null;

	function triggerPostGenerationQuotaRefresh(): void {
		if (postGenerationQuotaDebounceTimer !== null) {
			window.clearTimeout(postGenerationQuotaDebounceTimer);
		}
		// Raggruppa le sessioni che finiscono insieme per non lanciare `omp usage` in parallelo
		postGenerationQuotaDebounceTimer = window.setTimeout(() => {
			postGenerationQuotaDebounceTimer = null;
			void quotaStore.refresh(false);
		}, 1500);
	}
	/**
	 * Ricava provider, modello e pin credenziale realmente in uso da un progetto.
	 *
	 * Serve a due consumatori: la chip di quota della topbar (solo progetto attivo)
	 * e l'elenco della finestra companion (tutti i progetti). Una sola funzione,
	 * cosi' le due superfici non possono divergere.
	 */
	function resolveProjectRuntime(project: Project): {
		provider?: string;
		modelId?: string;
		credentialPin?: string;
	} {
		let provider: string | undefined;
		let modelId: string | undefined;

		const laneKey = runtimeKey(project);
		const agentSession = registeredSessionFor(project);
		const terminalSession = terminalSessionFor(project);
		if (project.lane.surface === 'gui') {
			const session = agentSession;
			if (session?.model) {
				provider = session.model.provider;
				modelId = session.model.id || session.model.name;
				if (!provider && modelId && modelId.includes('/')) {
					const parts = modelId.split('/');
					provider = parts[0];
					modelId = parts.slice(1).join('/');
				}
			}
		} else {
			const term = terminalSession;
			const selector = term?.currentSessionInfo?.modelSelector;
			if (selector) {
				const clean = selector.split(':')[0];
				if (clean.includes('/')) {
					const parts = clean.split('/');
					provider = parts[0];
					modelId = parts.slice(1).join('/');
				} else {
					modelId = clean;
				}
			}
		}

		// Fallback su ruolo default configurato
		if (!provider) {
			const defaultRole = modelSettingsStore.config?.modelRoles?.['default'] || modelSettingsStore.draftConfig?.modelRoles?.['default'];
			if (defaultRole) {
				const clean = defaultRole.split(':')[0];
				if (clean.includes('/')) {
					const parts = clean.split('/');
					provider = parts[0];
					modelId = parts.slice(1).join('/');
				}
			}
		}

		// Recupero del pin credenziale per il provider del progetto
		let credentialPin: string | undefined;
		if (provider) {
			const sessionKey =
				project.lane.surface === 'gui'
					? agentSession?.sessionId || agentSession?.sessionFile || undefined
					: terminalSession?.currentSessionInfo?.sessionId ||
						terminalSession?.currentSessionInfo?.sessionPath ||
						undefined;

			if (sessionKey) {
				const isGenerating =
					project.lane.surface === 'gui'
						? (agentSession?.isStreaming || agentSession?.agentState === 'working')
						: (terminalBusy[laneKey] || project.lane.agentState === 'working');

				const wasGenerating = prevGeneratingBySession.get(sessionKey) ?? false;
				prevGeneratingBySession.set(sessionKey, !!isGenerating);

				// Se la generazione e' appena terminata, invalida la cache per rileggere i pin freschi dal transcript
				if (wasGenerating && !isGenerating) {
					delete sessionPinsCache[sessionKey];
					triggerPostGenerationQuotaRefresh();
				}

				const cached = sessionPinsCache[sessionKey];
				credentialPin = cachedSessionPin(sessionKey, provider);
				// omp scrive il pin alla fine di ogni risposta riuscita: nel primo turno
				// di una sessione nuova il file non lo contiene ancora quando lo leggiamo.
				// Finche' genera senza pin si rilegge a intervalli, altrimenti la chip
				// resta sull'account indovinato per tutto il turno.
				if (isGenerating && cached && !credentialPin && !sessionPinsRetry.has(sessionKey)) {
					sessionPinsRetry.set(
						sessionKey,
						window.setTimeout(() => {
							sessionPinsRetry.delete(sessionKey);
							delete sessionPinsCache[sessionKey];
						}, 5000)
					);
				}
				// Una sola lettura per sessione, rinnovata quando la generazione termina.
				// Il criterio e' l'assenza della voce in cache, non del pin: una sessione
				// senza pin per questo provider (il caso comune) lascia `credentialPin`
				// vuoto anche dopo la risposta, e la scrittura di `sessionPinsCache`
				// rilanciava l'effetto in un ciclo infinito di scansioni del disco.
				if (cached === undefined && !sessionPinsInFlight.has(sessionKey)) {
					sessionPinsInFlight.add(sessionKey);
					// Il transcript della sessione sta sulla macchina che la esegue.
					invoke<Record<string, string>>('session_credential_pins', { sessionId: sessionKey }, { machine: project.machineId })
						.then((pins) => {
							sessionPinsCache[sessionKey] = pins || {};
						})
						.catch(() => {
							sessionPinsCache[sessionKey] = {};
						})
						.finally(() => {
							sessionPinsInFlight.delete(sessionKey);
						});
				}
			}

			// Fallback su providerHosts (es. terminale senza sessionKey nota o finche' session_credential_pins non risponde)
			if (!credentialPin) {
				const projectName = project.label?.trim() || project.name;
				const normActivePath = project.lane.workspacePath
					? normalizeProjectPath(project.lane.workspacePath).toLowerCase()
					: '';
				const host = quotaStore.providerHosts.find((h) => {
					if (!h.credential_pin || !providersMatch(h.provider, provider)) return false;
					const normHostPath = h.project_path ? normalizeProjectPath(h.project_path).toLowerCase() : '';
					const matchesPath = normActivePath && normHostPath && normActivePath === normHostPath;
					const matchesName = h.project && (h.project === projectName || h.project === project.name);
					return matchesPath || matchesName;
				});
				credentialPin = host?.credential_pin;
			}
		}

		return { provider, modelId, credentialPin };
	}

	/**
	 * Etichetta corta del modello per le righe della companion: ultimo segmento
	 * del selettore, senza prefisso provider e senza suffisso di thinking.
	 */
	function shortModelLabel(modelId: string | undefined): string | undefined {
		if (!modelId) return undefined;
		const base = modelId.split(':')[0];
		const tail = base.includes('/') ? base.slice(base.lastIndexOf('/') + 1) : base;
		return tail || undefined;
	}

	// Mantiene la quota contestuale allineata al modello e provider del progetto attivo.
	$effect(() => {
		const project = projectStore.activeProject;
		if (!project) {
			activeQuotaStore.setActiveModel(undefined, undefined);
			return;
		}

		const { provider, modelId, credentialPin } = resolveProjectRuntime(project);
		activeQuotaStore.setActiveModel(provider, modelId, credentialPin, project.machineId);
	});

	// Con `#` la companion elenca un progetto una volta, come la barra (CPN-009):
	// i gruppi li conosce solo questa finestra. Vale la copia di questa macchina,
	// se la sua cartella c'e' ancora.
	$effect(() => {
		const ids = secondaryCopyIds(
			projectOrder.groups,
			(p) => !projectStore.isRemote(p) && !projectStore.isProjectMissing(p)
		);
		untrack(() => companionStore.publishSecondaryCopies(ids));
	});

	// Ritrasmette alla finestra companion stato, modello e riga di attivita' di
	// OGNI progetto. Senza questo, la companion resta ferma allo snapshot
	// ricevuto all'apertura (dove `agentState` vale ancora 'unknown') perche'
	// `broadcastState()` veniva invocato solo all'arrivo o alla chiusura di una
	// richiesta di attenzione.
	let runtimeStructuralDigest = '';
	let runtimeActivityDigest = '';
	let runtimeVisible = false;
	let runtimeBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		const companionVisible = companionStore.isCompanionVisible;
		const remoteActive = remoteStore.status.enabled && remoteStore.status.paired;
		// PERF-020: a finestra nascosta e senza telefono non si costruisce nulla;
		// se serve solo la proiezione remota si fermano i campi che le servono.
		if (!companionVisible && !remoteActive) {
			if (runtimeBroadcastTimer) {
				clearTimeout(runtimeBroadcastTimer);
				runtimeBroadcastTimer = null;
			}
			runtimeStructuralDigest = '';
			runtimeActivityDigest = '';
			runtimeVisible = false;
			return;
		}
		const companionProjects = projectStore.projects.filter((p) => !p.external);
		if (!companionVisible) {
			const runtimes: CompanionProjectRuntime[] = companionProjects.map((p) => {
				const { provider, modelId } = resolveProjectRuntime(p);
				const gate = automationGate(p.id);
				const laneSession = registeredSessionFor(p);
				const activity = laneSession?.activityLine;
				const headsUp =
					laneSession?.headsUp && !laneSession.isStreaming && !headsUpSeen.isSeen(laneSession.sessionId, laneSession.headsUp.text)
						? laneSession.headsUp.text
						: undefined;
				return {
					projectId: p.id,
					provider,
					modelId,
					modelLabel: shortModelLabel(modelId),
					canRunTask: gate.ready,
					runBlockReason: gate.ready ? undefined : `${gate.detail} ${gate.hint}`.trim(),
					activity: activity ? { ...activity } : undefined,
					headsUp
				};
			});
			companionStore.projectRuntimes = runtimes;
			if (runtimeBroadcastTimer) {
				clearTimeout(runtimeBroadcastTimer);
				runtimeBroadcastTimer = null;
			}
			runtimeStructuralDigest = '';
			runtimeActivityDigest = '';
			runtimeVisible = false;
			return;
		}
		const runtimes: CompanionProjectRuntime[] = companionProjects.map((p) => {
			const { provider, modelId, credentialPin } = resolveProjectRuntime(p);
			const gate = automationGate(p.id);
			const laneSession = registeredSessionFor(p);
			const headsUp =
				laneSession?.headsUp && !laneSession.isStreaming && !headsUpSeen.isSeen(laneSession.sessionId, laneSession.headsUp.text)
					? laneSession.headsUp.text
					: undefined;
			const reference = laneSession ? resolveLatestAssistantReference(laneSession) : undefined;
			const completion = reference ? sessionCompletions.get(reference.sessionId) : null;
			// Una sessione ripresa non ha ancora una riga di attivita': la
			// risposta da leggere si riconosce comunque dal suo inizio (CPN-008).
			const activity =
				laneSession?.activityLine ??
				(laneSession && completion
					? { text: laneSession.answerOpening(), at: completion.at, kind: 'assistant' as const }
					: undefined);
			const latestAssistant = reference
				? { ...reference, seen: completion?.seen !== false, completionId: completion?.id }
				: undefined;
			const availableCommands = laneSession?.availableCommands ? [...laneSession.availableCommands] : undefined;
			return {
				projectId: p.id,
				provider,
				modelId,
				modelLabel: shortModelLabel(modelId),
				credentialPin,
				canRunTask: gate.ready,
				// La companion ha solo il tooltip: spiegazione e rimedio insieme,
				// altrimenti resta con un'etichetta che non dice cosa fare.
				runBlockReason: gate.ready ? undefined : `${gate.detail} ${gate.hint}`.trim(),
				activity: activity ? { ...activity } : undefined,
				headsUp,
				latestAssistant,
				suggestions: latestAssistant && laneSession ? [...laneSession.suggestions.items] : undefined,
				availableCommands
			};
		});

		// Digest sui soli campi che la companion mostra: durante lo streaming lo stato
		// sfarfalla e senza confronto si inonderebbe l'IPC a ogni token. Nome, etichetta
		// e tinta ci stanno perche' la companion disegna anche quelli: senza, un
		const structural = companionProjects
			.map((p, i) => {
				const cmds = runtimes[i].availableCommands
					? runtimes[i].availableCommands.map((c) => `${c.name}:${c.source ?? ''}:${c.description ?? ''}`).join(',')
					: '';
				return `${p.id}:${p.name}:${p.label ?? ''}:${p.hue}:${p.colorMode}:${p.lane.laneId}:${p.lane.agentState}:${runtimes[i].provider ?? ''}:${runtimes[i].modelId ?? ''}:${runtimes[i].credentialPin ?? ''}:${runtimes[i].canRunTask ?? false}:${runtimes[i].runBlockReason ?? ''}:${runtimes[i].headsUp ?? ''}:${runtimes[i].latestAssistant ? `${runtimes[i].latestAssistant.sessionId}:${runtimes[i].latestAssistant.messageId}:${runtimes[i].latestAssistant.completionId ?? ''}:${runtimes[i].latestAssistant.seen ?? false}` : ''}:${(runtimes[i].suggestions ?? []).join('\u0000')}:${cmds}`;
			})
			.join('|');
		const activityOnly = runtimes
			.map((r) => (r.activity ? `${r.activity.kind}:${r.activity.at}` : ''))
			.join('|');

		const structuralChanged = structural !== runtimeStructuralDigest;
		const activityChanged = activityOnly !== runtimeActivityDigest;
		if (!structuralChanged && !activityChanged) return;

		const publish = (broadcast: boolean) => {
			runtimeStructuralDigest = structural;
			runtimeActivityDigest = activityOnly;
			companionStore.publishProjectRuntimes(runtimes);
			// Un solo invio dei runtime: `broadcastState` qui manda il resto.
			if (broadcast) companionStore.broadcastState(false);
		};
		// Al ritorno a vista si pubblica subito, senza attendere il throttle;
		// gli aggiornamenti successivi restano limitati a 250 ms/1 s.
		if (!runtimeVisible) {
			runtimeVisible = true;
			publish(true);
			return;
		}
		// Throttle a valle: l'ultimo valore vince sempre, gli intermedi si
		// scartano. La sola riga di attivita' cambia a ogni tool e vale un
		// secondo di attesa; uno stato o un modello diverso e' un cambio che
		// l'utente sta guardando adesso.
		if (runtimeBroadcastTimer) clearTimeout(runtimeBroadcastTimer);
		runtimeBroadcastTimer = setTimeout(() => {
			runtimeBroadcastTimer = null;
			// L'attivita' non cambia progetti/attenzioni: si manda solo il runtime.
			publish(structuralChanged);
		}, structuralChanged ? 250 : 1000);

		return () => {
			if (runtimeBroadcastTimer) {
				clearTimeout(runtimeBroadcastTimer);
				runtimeBroadcastTimer = null;
			}
		};
	});


	/**
	 * Crea la sessione se manca, senza aprirla. Il markup puo' chiamarla
	 * durante il rendering: l'apertura del processo omp e' un effetto
	 * collaterale e vive nell'`$effect` qui sotto, non nel disegno.
	 */
	function agentSessionFor(p: Project, lane: AgentLane | LaneRecord = p.lane): AgentSession {
		return laneOrchestrator.getOrCreateAgentSession(p, lane);
	}

	/** Corsia non archiviata del progetto: l'attiva vive in `p.lane`, le altre nel laneStore. */
	function laneOf(p: Project, laneId: string): AgentLane | LaneRecord | undefined {
		if (p.lane.laneId === laneId) return p.lane;
		return laneStore
			.lanesFor(p.id as ProjectId)
			.find((lane) => lane.laneId === laneId && lane.status !== 'archived' && lane.status !== 'closed');
	}


	/**
	 * Macchine su cui esiste questo progetto, per l'indicatore sotto il
	 * composer (R-MI-13). Sono le copie del gruppo, non le macchine abbinate:
	 * un computer senza il progetto non è una scelta.
	 */
	/**
	 * Replica della coda (F19): quando la coda locale di un progetto condiviso
	 * viene scritta, la si manda alle altre copie. `publish` non attende —
	 * il salvataggio su disco non deve dipendere dalla rete — e chi riceve
	 * fonde per task, non sovrascrive il file.
	 */
	/**
	 * Chiede la coda alle copie raggiungibili e la fonde (F19), poi rimanda la
	 * propria: i task e le rimozioni nati qui mentre l'altra era spenta non le
	 * arriverebbero finché qui non si scrive di nuovo. Gira all'apertura e ogni
	 * volta che una copia torna in linea.
	 */
	async function pullRemoteQueues(project: Project): Promise<void> {
		const copies = projectOrder.copiesOf(project).filter((copy) =>
			copy.machineId && linkStore.machineFor(copy.machineId)?.online
		);
		const localPath = project.canonicalProjectPath ?? '';
		for (const copy of copies) {
			if (!copy.canonicalProjectPath) continue;
			try {
				const raw = await linkStore.command<string>(copy.machineId!, {
					kind: 'read_queue',
					projectPath: copy.canonicalProjectPath
				});
				const queue = parseReplicatedQueue<StudioTask>(raw);
				// `local` nella coda vale la macchina che l'ha scritta: questa copia.
				await taskStore.adoptRemoteQueue(localPath, queue.tasks, queue.removed, copy.machineId);
			} catch {
				// Una copia che non risponde non deve impedire l'apertura.
			}
		}
		if (copies.length > 0) taskStore.republish(localPath);
	}

	function installQueueReplication(): void {
		taskStore.setRemoteQueueBridge({
			online(machine: string) {
				const peer = linkStore.machineFor(machine);
				return Boolean(peer?.online && peer.compatible);
			},
			async send(machine: string, hostPath: string, payload: string) {
				await linkStore.command(machine, { kind: 'write_queue', projectPath: hostPath, tasks: payload });
			}
		});
		taskStore.setReplication({
			publish(projectPath: string, tasks: readonly StudioTask[], removed: RemovedTasks) {
				const candidates = projectStore.projects.filter(
					(candidate) => candidate.canonicalProjectPath &&
						normalizeProjectPath(candidate.canonicalProjectPath).toLowerCase() ===
						normalizeProjectPath(projectPath).toLowerCase()
				);
				// Stesso percorso su due macchine: la coda di qui e' della copia locale.
				const project = candidates.find((candidate) => !projectStore.isRemote(candidate)) ?? candidates[0];
				if (!project) return;
				const copies = projectOrder.copiesOf(project).filter((copy) =>
					copy.machineId && linkStore.machineFor(copy.machineId)?.online
				);
				if (copies.length === 0) return;
				const payload = JSON.stringify({ tasks, removed, writer: linkStore.status.machineId || LOCAL_MACHINE });
				for (const copy of copies) {
					void linkStore
						.command(copy.machineId!, {
							kind: 'write_queue',
							projectPath: copy.canonicalProjectPath ?? '',
							tasks: payload
						})
						.catch(() => undefined);
				}
			}
		});
	}

	/** Copie del progetto da interrogare per lo storico unificato (F19). */
	function sessionCopiesFor(p: Project): SessionCopy[] {
		return [p, ...projectOrder.copiesOf(p)].map((copy) => {
			const isRemote = Boolean(copy.machineId && copy.machineId !== LOCAL_MACHINE);
			return {
				machineId: copy.machineId ?? LOCAL_MACHINE,
				name: isRemote
					? (linkStore.machineFor(copy.machineId!)?.name ?? copy.machineId!)
					: (linkStore.status.name || m.machine_indicator_this_device()),
				projectPath: copy.canonicalProjectPath ?? '',
				online: isRemote ? (linkStore.machineFor(copy.machineId!)?.online ?? false) : true
			};
		});
	}

	/**
	 * Apre la copia di un'altra macchina e ne riprende la sessione scelta:
	 * una sessione vive dove e' nata e non si sposta (la fase 3 lo fara',
	 * R-MI-14). Il passaggio non porta con se' la chat che si sta guardando
	 * (R-MI-85): si attiva la copia come una chat vuota, con le modifiche non
	 * committate che seguono (R-MI-63), e solo dopo si riprende la sessione
	 * scelta. Velo e fasi: controllo, apertura, ripresa.
	 */
	async function switchToCopyMachine(p: Project, machineId: string, sessionId: string): Promise<void> {
		const from = projectStore.projects.find((copy) => copy.id === projectStore.activeId) ?? p;
		const target = projectOrder.copiesOf(p).find((copy) => copy.machineId === machineId);
		if (!target || target.id === from.id) return;
		// Il segno sulla riga parte dal clic, non dall'arrivo (R-MI-88).
		pendingResumeSessionId = sessionId;
		try {
			await switchCopy(from, target, { sessionId });
		} finally {
			if (pendingResumeSessionId === sessionId) pendingResumeSessionId = null;
		}
	}

	function machineChoicesFor(p: Project): MachineChoice[] {
		const copies: MachineCopy[] = [p, ...projectOrder.copiesOf(p)].map((copy) => {
			const machine = copy.machineId ? linkStore.machineFor(copy.machineId) : undefined;
			return {
				machineId: copy.machineId ?? LOCAL_MACHINE,
				name: copy.machineId && copy.machineId !== LOCAL_MACHINE
					? (machine?.name ?? copy.machineId)
					: (linkStore.status.name || m.machine_indicator_this_device()),
				online: copy.machineId && copy.machineId !== LOCAL_MACHINE ? (machine?.online ?? false) : true,
				lastUsed: copy.lastOpened ?? null
			};
		});
		// `selfId`: un task salvato qui deve portare l'id assoluto di questa
		// macchina, non `local`, che sull'altra vale «io» (RV-F3).
		return machineChoices(copies, p.machineId ?? LOCAL_MACHINE, linkStore.status.machineId);
	}

	/**
	 * Cambia la macchina su cui nascono le chat di questa corsia attivando la
	 * copia gemella: la copia attiva è anche «l'ultima usata», quindi la
	 * proposta successiva (F18) segue da sola, senza uno stato in più da
	 * salvare. Le modifiche non committate possono seguire (R-MI-28); spostare
	 * una sessione già avviata resta la fase 3 (R-MI-14).
	 */
	function pickMachineFor(p: Project, machineId: string): void {
		const target = [p, ...projectOrder.copiesOf(p)]
			.find((copy) => (copy.machineId ?? LOCAL_MACHINE) === machineId);
		if (!target || target.id === p.id) return;
		void switchCopy(p, target);
	}

	/**
	 * Passa da una copia all'altra (R-MI-62). Una chat vuota passa subito; una
	 * chat ferma si sposta dopo che le copie sono state allineate; con un agente
	 * al lavoro il cambio si prenota a fine turno. Le modifiche non committate
	 * seguono da sole (R-MI-63): nessuna domanda, un avviso con «Annulla».
	 * Attivare la copia di arrivo tocca a `continueSessionOn`: se lo spostamento
	 * è prenotato o già in corso, qui non si anticipa nulla.
	 */
	async function resumeTransferredChat(fromId: string, project: Project, laneId: LaneRecord['laneId'], sessionId: string, model: string | null, continueWork: boolean) {
		await laneOrchestrator.switchLane(project.id as ProjectId, laneId);
		let target = projectStore.projects.find((copy) => copy.id === project.id);
		if (target?.lane.surface === 'terminal') {
			// Lo spostamento della chat ha gia' deciso la superficie di arrivo.
			await laneOrchestrator.switchSurface(target.id, 'gui', { confirmed: true });
			target = projectStore.projects.find((copy) => copy.id === project.id);
		}
		const lane = target && laneOf(target, laneId);
		if (!target || !lane || lane.surface !== 'gui') throw new Error(m.session_move_resume_failed());
		const session = agentSessionFor(target, lane);
		await session.reopen(sessionId, { modelOverride: model });
		// Una chat lunga su un PC lento puo' impiegare decine di secondi ad
		// aprirsi: si aspetta omp, che se si chiude lo dice subito.
		if (!await session.waitUntilResumed(sessionId, 180_000)) {
			// Un omp che si aprisse piu' tardi terrebbe la chat mentre qui la si
			// riprova o la si riporta indietro.
			await session.close(true);
			throw new Error(m.session_move_resume_failed());
		}
		// Il trasferimento termina anche in background, senza rubare il progetto scelto nel frattempo.
		if (projectStore.activeId === fromId) projectStore.setActive(target.id);
		// Lavoro interrotto per spostarlo (R-MI-101): riparte da solo. Un invio
		// fallito lo dice la chat, che e' comunque arrivata.
		if (continueWork) await session.prompt(m.session_move_continue_prompt(), [], 'steer', { skipEditorContext: true });
	}

	/** Attende che `session` mostri la chat arrivata, agganciandosi al suo processo. */
	async function attachArrival(project: Project, laneId: string, sessionId: string): Promise<void> {
		// Chi gia' seguiva il processo sostituito passa da solo a quello nuovo.
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		const session = registeredSessionFor(project, laneId);
		if (!session?.isOpen || session.isStreaming || session.sessionId === sessionId) return;
		await session.reopen(sessionId);
	}

	/**
	 * Una chat spostata da un'altra finestra e' arrivata (R-MI-102): chi la
	 * guardava sulla partenza la segue e continua a guidarla, chi sta sulla
	 * corsia di arrivo la vede al posto della sua.
	 */
	async function followArrival(view: MoveView): Promise<void> {
		const from = projectAt(view.from);
		const to = projectAt(view.to);
		if (!to) return;
		await attachArrival(to, view.to.laneId, view.sessionId);
		const active = projectStore.activeProject;
		if (!from || active?.id !== from.id || active.lane.laneId !== view.from.laneId) return;
		projectStore.setActive(to.id);
		await showLaneOfCopy(to, view.to.laneId);
	}

	onMount(() => {
		const sharing = initMoveSharing((view) => {
			void followArrival(view).catch((error) => studioLog.warn('session', `chat arrivata non seguita: ${String(error)}`));
		});
		sharing.catch((error) => studioLog.warn('session', `spostamenti non condivisi: ${String(error)}`));
		return () => void sharing.then((stop) => stop(), () => {});
	});

	let moveRevision = $state(0);
	$effect(() => subscribeLaneMoves(() => (moveRevision += 1)));
	/** Spostamento che copre la chat a schermo; al terminale non si mette un velo. */
	const stageMove = $derived.by(() => {
		void moveRevision;
		const active = projectStore.activeProject;
		if (!active || active.lane.surface !== 'gui') return null;
		const panel = laneMoves(laneSessionKey(active.id, active.lane.laneId)).panel;
		return panel?.mode === 'stage' ? panel : null;
	});

	// R-MI-103: un altro computer ha aperto una chat in una corsia di questa
	// macchina. Si guarda solo quando cambia chi la segue, non a ogni turno.
	const liveChatPeers = new Map<string, string>();
	$effect(() => {
		const lanes = linkStore.activity.lanes;
		untrack(() => {
			const present = new Set<string>();
			for (const { projectId, laneId, peerIds = [] } of lanes) {
				const project = projectStore.projects.find((copy) => copy.id === projectId && !projectStore.isRemote(copy));
				if (!project || peerIds.length === 0) continue;
				const key = laneSessionKey(project.id, laneId);
				present.add(key);
				const peers = peerIds.join(' ');
				if (liveChatPeers.get(key) === peers) continue;
				liveChatPeers.set(key, peers);
				void followLiveChat({
					key, projectId, laneId,
					machine: machineName(peerIds[0]),
					session: () => registeredSessionFor(project, laneId),
					open: (sessionId) => void handleResumeSession(project.id, sessionId, laneId)
				}).catch((error) => studioLog.warn('session', `chat in corso non seguita: ${String(error)}`));
			}
			for (const key of [...liveChatPeers.keys()]) {
				if (present.has(key)) continue;
				liveChatPeers.delete(key);
				liveChats.set(key, null);
			}
		});
	});

	/**
	 * Un passaggio alla volta: un secondo clic durante l'attesa non ripete il
	 * lavoro (R-MI-88), e il velo gia' aperto dice che si sta andando.
	 */
	let copySwitchInFlight = false;

	/**
	 * «Presenta» chiesto da un agente esterno (R-AGA-17): l'anteprima del
	 * lavoro nel viewer della sua corsia, poi la vista su quella corsia. E'
	 * un'azione esplicita del client, mai la reazione a un evento; la
	 * finestra non prende il fuoco di sistema.
	 */
	async function presentAgentPreview(projectId: string, laneId: string, filePath: string): Promise<void> {
		// Se Studio mostra la copia di un'altra macchina dello stesso progetto,
		// entrare nella copia locale e' un passaggio fra macchine (porta con se'
		// le modifiche non committate, R-MI-63): non lo decide un client esterno.
		const from = projectStore.activeProject;
		const to = projectStore.projects.find((copy) => copy.id === projectId);
		if (from && to && from.id !== to.id && projectOrder.copiesOf(from).some((copy) => copy.id === to.id)) {
			throw new AgentAccessFailure(
				'rejected',
				'Studio is showing another machine copy of this project; Maurizio switches copy in Studio, then present again'
			);
		}
		void previewViewerSurface.load();
		laneSurfaceStore.setLanePreview(projectId, laneId, filePath);
		await enterCopy(projectId, { laneId });
	}

	/**
	 * «Apri» dall'elenco dei lavori dei client (R-AGA-35). `false` se quella
	 * conversazione non e' piu' aperta: si mostra la ricevuta, mai un'altra chat.
	 */
	async function openAgentJob(job: AgentJobRecord): Promise<boolean> {
		if (!job.sessionId || !job.laneId) return false;
		const session = job.laneId === 'main'
			? sessionRegistry.getMainSession(job.projectId)
			: sessionRegistry.getLaneSession(job.projectId, job.laneId);
		if (session?.sessionId !== job.sessionId) return false;
		if (projectStore.activeId !== job.projectId) projectStore.setActive(job.projectId);
		await enterCopy(job.projectId, { laneId: job.laneId });
		return true;
	}

	/**
	 * Unico ingresso del passaggio fra copie dello stesso progetto (R-MI-85):
	 * tessera del composer, «Nuove chat su», scheda di una corsia dell'altra
	 * copia, ripresa dallo storico, «Gia' aperto». Porta con se' le modifiche
	 * non committate (R-MI-63) e aspetta la sessione di arrivo.
	 */
	async function enterCopy(toId: string, destination: CopySwitchDestination = {}): Promise<void> {
		const to = projectStore.projects.find((copy) => copy.id === toId);
		if (!to) return;
		const from = projectStore.activeProject;
		if (!from || from.id === to.id) {
			// Stessa copia: resta solo la destinazione (una corsia).
			await showLaneOfCopy(to, destination.laneId);
			return;
		}
		if (!projectOrder.copiesOf(from).some((copy) => copy.id === to.id)) {
			// Un altro progetto: si cambia vista e basta, niente velo intero
			// (D-TM2). La colonna chat dice che la sessione si sta aprendo.
			projectStore.setActive(to.id);
			await showLaneOfCopy(to, destination.laneId);
			return;
		}
		await switchCopy(from, to, destination);
	}

	// R-MI-91: il ripristino sceglie solo la vista, non e' un cambio macchina
	// manuale (switchCopy porterebbe le modifiche locali sul lavoro in corso).
	let restoringView = $state(true);
	let restoredProjectId: string | undefined;
	$effect(() => {
		if (!projectStore.ready || !restoringView) return;
		const timer = window.setTimeout(() => { restoringView = false; }, 60_000);
		return () => window.clearTimeout(timer);
	});

	$effect(() => {
		if (!projectStore.ready || !restoringView) return;
		const local = projectStore.activeProject;
		restoredProjectId ??= local?.id;
		if (!local || local.id !== restoredProjectId || local.external || projectStore.isRemote(local)
			|| local.lane.surface !== 'gui' || local.lane.agentState === 'working' || local.lane.agentState === 'attention'
			|| registeredSessionFor(local)?.hasPendingStartupPrompts) {
			restoringView = false;
			return;
		}
		if (!linkStore.status.peers.some((peer) => peer.online && linkStore.hasResponded(peer.id))) return;
		for (const copy of projectOrder.copiesOf(local)) {
			const machine = copy.machineId;
			if (!machine || !copy.hostProjectId || !linkStore.machineFor(machine)?.online || !linkStore.hasResponded(machine)) continue;
			const host = linkStore.hosts[machine];
			if (!host) continue;
			const laneId = startupRemoteLane(host, copy.hostProjectId, (id) => laneOf(copy, id)?.surface === 'gui');
			if (!laneId) continue;
			restoringView = false;
			untrack(() => {
				projectStore.restoredCopy = { remoteId: copy.id, localId: local.id };
				projectStore.setActive(copy.id);
				void showLaneOfCopy(copy, laneId);
				machineAlertFeed.announce(m.machines_alert_resume({
					project: local.label?.trim() || local.name, machine: machineName(machine)
				}));
			});
			return;
		}
	});

	// Seguire un lavoro non equivale a trasferire la copia: nessun WIP in viaggio.
	function showExecution(claim: ExecutionClaim) {
		const self = linkStore.status.machineId || LOCAL_MACHINE;
		const laneId = claim.laneId;
		if (!laneId) return;
		const target = projectStore.projects.find(p => executionMachineFor(p, self) === claim.machineId
			&& guardProjectKey(p) === claim.projectKey && laneOf(p, laneId));
		if (!target || (target.machineId && target.machineId !== LOCAL_MACHINE
			&& !linkStore.machineFor(target.machineId)?.online)) return;
		projectStore.setActive(target.id);
		void showLaneOfCopy(target, laneId);
	}

	// Valuta l'apertura del ramo, non ogni aggiornamento: una sessione appena
	// iniziata altrove non deve strappare il fuoco all'editor di chi sta lavorando.
	$effect(() => {
		const project = projectStore.activeProject;
		if (!projectStore.ready || !project || project.external || project.lane.kind === 'lab') return;
		void project.lane.laneId;
		void project.lane.branch;
		untrack(() => {
			const execution = executionElsewhere(project);
			if (execution) showExecution(execution);
		});
	});

	/** Mostra la corsia richiesta sulla copia gia' attiva. */
	async function showLaneOfCopy(copy: Project, laneId: string | null | undefined): Promise<void> {
		if (!laneId || projectStore.activeId !== copy.id) return;
		if (projectStore.activeProject?.lane.laneId === laneId) return;
		await laneOrchestrator.switchLane(copy.id as ProjectId, laneId as LaneId);
	}

	/**
	 * Il cambio macchina dietro al velo del passaggio (R-MI-81): il velo compare
	 * al clic e resta finche' la copia di arrivo non risponde, cosi' i secondi
	 * in rete non sembrano un clic perso. Con una destinazione il velo dice
	 * anche la fase: apertura della copia, poi la corsia o la sessione scelta.
	 */
	async function switchCopy(from: Project, to: Project, destination: CopySwitchDestination = {}): Promise<void> {
		if (copySwitchInFlight) return;
		copySwitchInFlight = true;
		trackUsage('machine_switch');
		const plan = copySwitchPlan(destination);
		const transitKey = laneSessionKey(from.id, from.lane.laneId);
		const ticket = beginTransit(transitKey, machineName(from.machineId), machineName(to.machineId));
		try {
			const result = plan.decision === 'instant'
				? await runInstantCopySwitch(from, to)
				: await runCopySwitch(from, to);
			if (result === 'instant') {
				if (projectStore.activeId !== from.id) return;
				if (to.machineId && to.machineId !== LOCAL_MACHINE && !linkStore.machineFor(to.machineId)?.online) return;
				projectStore.setActive(to.id);
			}
			// Bloccato, annullato o prenotato: la finestra resta dove l'utente
			// sta guardando, senza fasi inventate.
			if (result !== 'instant' && result !== 'moved') return;
			updateTransit(transitKey, { phase: 'open' });
			await showLaneOfCopy(to, plan.laneId);
			await arrivalReady(to);
			if (!plan.sessionId || projectStore.activeId !== to.id) return;
			updateTransit(transitKey, { phase: 'resume' });
			await handleResumeSession(to.id, plan.sessionId);
		} finally {
			copySwitchInFlight = false;
			endTransit(ticket);
		}
	}

	/**
	 * Passaggio che non sposta la chat corrente: la ripresa di una sessione
	 * scelta (R-MI-85) vuole un'altra conversazione, non quella a video. Le
	 * modifiche non committate seguono come in un passaggio a chat vuota.
	 */
	async function runInstantCopySwitch(from: Project, to: Project): Promise<SwitchResult> {
		return continueSessionOn(from, to, undefined, async () => undefined);
	}

	/**
	 * Aspetta che la copia di arrivo abbia la sua sessione pronta, al massimo
	 * 15 s: la superficie la crea al montaggio, quindi all'inizio puo' mancare.
	 * Se l'utente passa altrove o la corsia e' a terminale non c'e' nulla da
	 * aspettare.
	 */
	async function arrivalReady(to: Project): Promise<void> {
		const deadline = Date.now() + 15_000;
		while (Date.now() < deadline && projectStore.activeId === to.id) {
			const live = projectStore.projects.find((copy) => copy.id === to.id);
			if (!live || live.lane.surface !== 'gui') return;
			const session = registeredSessionFor(live);
			if (session) {
				if (session.sleeping) await session.wake().catch(() => undefined);
				await session.waitUntilReady(Math.max(1, deadline - Date.now()));
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	async function runCopySwitch(from: Project, to: Project): Promise<SwitchResult | null> {
		// La superficie a terminale non si sposta: si passa alla GUI della stessa
		// corsia, e solo se lì un turno sta davvero girando si aspetta. La sola
		// presenza remota non conta (D1): `laneBusy` la includeva e bloccava il
		// cambio su una corsia aperta e ferma sull'altra macchina.
		let switchedFromTerminal = false;
		if (from.lane.surface === 'terminal' && terminalSessionFor(from)?.currentSessionInfo?.sessionId) {
			const agent = registeredSessionFor(from);
			if (agent && (agent.isStreaming || agent.agentState === 'working')) {
				// Nessuna finestra: il motivo resta nella chat della corsia, con
				// la macchina e la cartella (COM-007, COM-001).
				noteMoveOutcome(agent.sessionKey, {
					key: 'terminal-agent',
					tone: 'warn',
					title: m.session_switch_blocked_agent({
						machine: machineName(from.machineId),
						folder: from.lane.workspacePath ?? from.canonicalProjectPath ?? ''
					})
				});
				return null;
			}
			await laneOrchestrator.switchSurface(from.id, 'gui', { confirmed: true });
			switchedFromTerminal = true;
			const updated = projectStore.projects.find((copy) => copy.id === from.id);
			if (!updated || updated.lane.surface !== 'gui') {
				await restoreTerminalSurface(from);
				return null;
			}
			from = updated;
			const ready = registeredSessionFor(from);
			if (!ready || !await ready.waitUntilReady(15_000)) {
				noteMoveOutcome(ready?.sessionKey ?? laneSessionKey(from.id, from.lane.laneId), {
					key: 'terminal-not-ready',
					tone: 'error',
					title: m.session_move_resume_failed()
				});
				await restoreTerminalSurface(from);
				return null;
			}
		}
		const result = await continueSessionOn(from, to, registeredSessionFor(from), async ({ sessionId, lane, model, continueWork }) => {
			await resumeTransferredChat(from.id, to, lane, sessionId, model, continueWork);
			window.dispatchEvent(new CustomEvent('studio-sessions-refresh', { detail: { projectPath: to.canonicalProjectPath, sessionId } }));
		});
		// Bloccato o annullato: la corsia resta dove l'utente la stava guardando.
		// Passare alla GUI prima di sapere l'esito la lasciava in GUI per sempre
		// (S3-18); `deferred`/`pending` prenotano il cambio e restano in GUI
		// perche' lo spostamento e' gia' in corso.
		if (switchedFromTerminal && (result === 'blocked' || result === 'cancelled')) {
			await restoreTerminalSurface(from);
		}
		return result;
	}

	/** Riporta la corsia al terminale dopo un cambio macchina non riuscito. */
	async function restoreTerminalSurface(project: Project): Promise<void> {
		const current = projectStore.projects.find((copy) => copy.id === project.id);
		if (!current || current.lane.surface === 'terminal') return;
		try {
			// Ripristino deciso dal flusso di spostamento, non dall'utente ora.
			await laneOrchestrator.switchSurface(current.id, 'terminal', { confirmed: true });
		} catch (error) {
			studioLog.warn('project', `ripristino terminale non riuscito: ${String(error)}`);
		}
	}

	/**
	 * Come sopra, ma garantisce anche che il processo sia avviato. `ensureOpen`
	 * e non `open`: un'apertura gia' in volo (per esempio la ripresa scelta
	 * dall'utente) non va scavalcata dall'ultima sessione conosciuta.
	 */
	function getOrCreateAgentSession(p: Project): AgentSession {
		const session = agentSessionFor(p);
		removeFromWarmupQueue(p.id);
		// D6: nessuna rejection non gestita se la macchina non risponde; la
		// sessione si riapre quando l'effetto qui sotto la rivede in linea.
		void session.ensureOpen(terminalMeta[runtimeKey(p)]?.sessionId ?? null)
			.catch((error) => studioLog.warn('session', `apertura ${p.name} non riuscita: ${String(error)}`));
		return session;
	}

	// Coda di preriscaldamento per le sessioni GUI non attive all'avvio.
	// PF-A2: prima l'attiva, poi le altre a gruppi di due — il numero misurato
	// sui dodici progetti — cosi' non partono tutte insieme ma nemmeno una per
	// volta con l'attesa di ognuna sulla strada della successiva.
	const WARMUP_CONCURRENCY = 2;
	// Il budget copre apertura **e** attesa di prontezza: una macchina remota
	// che aspetta il primo riepilogo dell'host non deve tenere fermi i progetti
	// locali della stessa fila.
	const WARMUP_ITEM_BUDGET_MS = 20_000;
	type WarmupItem = {
		projectId: string;
		session: AgentSession;
		resumeSessionId: string | null;
	};
	let warmupQueue: WarmupItem[] = [];
	let isWarmingUp = false;

	function removeFromWarmupQueue(projectId: string): void {
		const idx = warmupQueue.findIndex((item) => item.projectId === projectId);
		if (idx !== -1) {
			warmupQueue.splice(idx, 1);
		}
	}

	function enqueueWarmup(projectId: string, session: AgentSession, resumeSessionId: string | null): void {
		if (session.isOpen || session.isOpening) return;
		if (!warmupQueue.some((item) => item.projectId === projectId)) {
			warmupQueue.push({ projectId, session, resumeSessionId });
		}
		void processWarmupQueue();
	}

	async function processWarmupQueue(): Promise<void> {
		if (isWarmingUp) return;
		isWarmingUp = true;
		try {
			// Attende che la sessione attiva corrente sia pronta (o timeout di sicurezza)
			const activeProj = projectStore.activeProject;
			const activeSession = activeProj ? registeredSessionFor(activeProj) : undefined;
			if (activeSession && (activeSession.isOpening || !activeSession.isReady)) {
				await activeSession.waitUntilReady(7000);
			}

			// PF-A2: le altre sessioni aprono a gruppi di due, non una alla
			// volta: in serie ogni attesa di 7 s (omp che non risponde, macchina
			// lenta) bloccava le successive e dodici progetti duravano 8,5-30 s.
			// Il progetto attivo e' gia' pronto qui sopra: la concorrenza non lo
			// tocca. L'interruttore `sessionPriority` riporta la serie di prima.
			const concurrency = perfLegacy('sessionPriority') ? 1 : WARMUP_CONCURRENCY;
			// Le sessioni di questa macchina vanno davanti: se un lotto contiene
			// una macchina remota lenta, i locali non aspettano il suo turno.
			const ownMachine = (item: WarmupItem) =>
				!item.session.machineId || item.session.machineId === LOCAL_MACHINE;
			const withBudget = (work: Promise<unknown>): Promise<void> =>
				new Promise<void>((resolve) => {
					const timer = window.setTimeout(resolve, WARMUP_ITEM_BUDGET_MS);
					void work
						.catch(() => {})
						.finally(() => {
							window.clearTimeout(timer);
							resolve();
						});
				});
			while (warmupQueue.length > 0) {
				warmupQueue = [...warmupQueue.filter(ownMachine), ...warmupQueue.filter((item) => !ownMachine(item))];
				const batch = warmupQueue.splice(0, concurrency);
				const live = batch.filter(
					(next) => !(next.session.isOpen || next.session.isOpening || next.session.exited)
				);
				if (live.length === 0) continue;
				await Promise.all(
					live.map((next) =>
						withBudget(
							next.session
								// D6: un'apertura fallita non deve diventare una rejection non
								// gestita; la macchina potrebbe essere caduta fra i due istanti.
								// Nessuno guarda queste chat: niente lettura della coda.
								.ensureOpen(next.resumeSessionId, { tail: false })
								.then(() => next.session.waitUntilReady(7000))
								.catch((error) => studioLog.warn('session', `apertura ${next.projectId} non riuscita: ${String(error)}`))
						)
					)
				);
			}
		} finally {
			isWarmingUp = false;
			if (warmupQueue.length > 0) {
				void processWarmupQueue();
			}
		}
	}

	// D7 (R-MI-15): quando una macchina torna in linea ripartono subito le code
	// rimaste in attesa di conferma, senza aspettare il prossimo giro. Solo
	// sul passaggio a in linea: lo stato dei peer cambia anche per latenza e
	// battito, e ripartire a ogni cambio annullerebbe l'attesa crescente.
	let queuePeersOnline = new Set<string>();
	$effect(() => {
		const online = new Set(linkStore.status.peers.filter((peer) => peer.online).map((peer) => peer.id));
		untrack(() => {
			for (const machine of online) {
				if (!queuePeersOnline.has(machine)) taskStore.resumeRemoteQueues(machine);
			}
			queuePeersOnline = online;
		});
	});

	// Notifica quando la sessione attiva diventa pronta per la prima volta
	let activeSessionReadyFired = false;
	let terminalReadyMarked = false;
	$effect(() => {
		const activeProj = projectStore.activeProject;
		const activeSession = activeProj ? registeredSessionFor(activeProj) : undefined;
		if (activeSession?.isReady && !activeSessionReadyFired) {
			activeSessionReadyFired = true;
			if (typeof window !== 'undefined') {
				window.dispatchEvent(new CustomEvent('studio-active-session-ready'));
			}
		}
	});

	// Apre i processi delle superfici GUI e ne rispecchia stato e sessione.
	// Ogni scrittura qui dentro deve convergere: `setAgentState` non riassegna
	// un valore uguale e `updateTerminalMeta` scrive solo se qualcosa cambia.
	$effect(() => {
		// PF-A1: prima della riconciliazione `projects` e' l'istantanea del
		// disegno, non l'elenco operativo: nessun processo parte su quella.
		if (!projectStore.ready) return;
		// D6: una macchina spenta non si apre. L'apertura fallirebbe con
		// `machine_unreachable`; la sessione parte al ritorno in linea, perche'
		// leggere qui lo stato dei peer fa ripartire l'effetto. `whenResponded`
		// dentro `open()` copre il caso della macchina gia' in linea ma senza
		// primo riepilogo.
		const offlineMachines = new Set(
			linkStore.status.peers.filter((peer) => !peer.online).map((peer) => peer.id)
		);
		// Un cambio di stato in una corsia non riallinea tutte le altre
		// tessere. Svelte smonta gli effetti figli quando cambia l'elenco.
		for (const p of projectStore.projects) {
			if (p.machineId && offlineMachines.has(p.machineId)) continue;
			$effect(() => syncProjectSessions(p));
		}
	});

	function syncProjectSessions(p: Project) {
			const activeSession = registeredSessionFor(p);
			if (p.lane.surface === 'gui' && activeSession) {
				if (activeSession.exited) {
					void activeSession.recoverRemoteExit()
						.catch((error) => studioLog.warn('session', `riaggancio ${p.name} non riuscito: ${String(error)}`));
				} else {
					// Precedenza al progetto su cui ci si ferma: una tessera solo
					// attraversata resta nella coda di preriscaldamento (PERF-017).
					const isCurrentProject = p.id === projectSettle.id;
					const hasPendingWork =
						(p.canonicalProjectPath ? taskStore.pendingCountFor(p.canonicalProjectPath) > 0 : false) ||
						promptBus.getPendingsForProject(p.id).length > 0 ||
						activeSession.hasPendingStartupPrompts ||
						activeSession.pendingUi !== null ||
						activeSession.blockedQuotaState !== null;

					const resumeSessionId = terminalMeta[runtimeKey(p)]?.sessionId ?? null;

					if (isCurrentProject || hasPendingWork) {
						// Progetto attivo o con lavoro pendente: apertura immediata, scavalca la coda
						removeFromWarmupQueue(p.id);
						void activeSession.ensureOpen(resumeSessionId)
							.catch((error) => studioLog.warn('session', `apertura ${p.name} non riuscita: ${String(error)}`));
					} else {
						// Sessione GUI inattiva senza lavoro pendente: accoda per preriscaldamento seriale
						enqueueWarmup(p.id, activeSession, resumeSessionId);
					}
				}
				if (activeSession.sessionId) {
					updateTerminalMeta(p, { sessionId: activeSession.sessionId });
				}
			}

			// Segno di vita del processo: il prompt del task e' arrivato in
			// sessione e il transcript lo conserva. Da qui in avanti
			// rimetterlo in coda sarebbe lavoro svolto due volte.
			if (
				p.canonicalProjectPath &&
				activeSession &&
				(activeSession.isStreaming || activeSession.agentState === 'working' || activeSession.agentState === 'attention')
			) {
				taskStore.confirmTaskDelivered(p.canonicalProjectPath);
			}

			// Raccogli tutte le sessioni di questo progetto per sincronizzare attenzioni e stato aggregato
			const projectSessions = sessionRegistry.getSessionsForProject(p.id);
			const sessionsToCheck = projectSessions.length > 0 ? projectSessions : (activeSession ? [activeSession] : []);

			// Sincronizza le attenzioni per ciascuna corsia con Companion
			const projectAttentionMessages: string[] = [];

			for (const s of sessionsToCheck) {
				const laneId = s.laneId ?? 'main';
				// Stesso nome della barra dei rami (RAM-003): «main», non «Principale».
				const laneTitle = laneLabelFor(p, laneId, p.machineId ?? LOCAL_MACHINE);

				// Leggiamo recentMessages solo se esiste una potenziale richiesta di attenzione,
				// e sempre dentro untrack() per evitare che ogni singolo token di streaming
				// sottoscriva questo effect multi-progetto e scateni una cascata di re-render.
				// Solo le domande che il client conduce puo' girare le gira lui (R-AGA-26).
				const hasAttentionCandidate = !clientHandlesAttention(s)
					&& Boolean(s.pendingUi || s.blockedQuotaState || s.inferredAttention);
				// Il nome della Principale viene dal ramo della copia principale:
				// se manca ancora, l'overview dei rami lo porta all'effetto dopo.
				if (hasAttentionCandidate && laneId === MAIN_LANE_ID && !branchStore.overviewFor(p)?.primaryBranch) {
					untrack(() => branchStore.ensure(p));
				}
				const attention = hasAttentionCandidate
					? buildAttentionRequest(
							{ id: p.id, name: p.name, hue: p.hue },
							{
								laneId,
								laneTitle,
								pendingUi: s.pendingUi ? $state.snapshot(s.pendingUi) : null,
								blockedQuotaState: s.blockedQuotaState ? $state.snapshot(s.blockedQuotaState) : null,
								inferredAttention: s.inferredAttention ? $state.snapshot(s.inferredAttention) : null,
								model: s.model,
								recentMessages: untrack(() => s.recentMessages)
							}
						)
					: null;

				if (attention) {
					projectAttentionMessages.push(askQuestionText(attention.pendingUi));
					companionStore.setAttentionRequest(attention);
				} else {
					companionStore.clearAttentionRequest(p.id, laneId);
				}
			}

			if (projectAttentionMessages.length > 0) {
				notificationManager.setProjectAskMessage(p.id, projectAttentionMessages[0]);
			} else {
				notificationManager.clearProjectAskMessage(p.id);
			}

			// Calcola lo stato aggregato del progetto: attention > working > finished > idle
			const candidateStates: string[] = [];
			for (const s of sessionsToCheck) {
				if (s.agentState === 'attention' && clientHandlesAttention(s)) {
					candidateStates.push('working');
				} else if (s.agentState && s.agentState !== 'unknown') {
					candidateStates.push(
						s.agentState === 'idle' && !s.backgroundPending &&
						sessionCompletions.get(s.sessionId)?.seen === false ? 'finished' : s.agentState
					);
				}
			}
			if (p.lane.surface === 'terminal' && terminalMeta[runtimeKey(p)]?.inputPending) {
				candidateStates.push('attention');
			}

			let aggregateState: AgentState = 'idle';
			if (candidateStates.includes('attention')) {
				aggregateState = 'attention';
			} else if (candidateStates.includes('working')) {
				aggregateState = 'working';
			} else if (candidateStates.includes('finished')) {
				aggregateState = 'finished';
			} else if (candidateStates.includes('idle')) {
				aggregateState = 'idle';
			}

			if (candidateStates.length > 0) {
				projectStore.setAgentState(p.id, aggregateState);
				if (aggregateState === 'idle' && p.lane.surface === 'gui') {
					projectStore.acknowledgeFinished(p.id);
				}
			}
	}

	// Risposte rapide arrivate dalla finestra Companion o da scorciatoia esterna
	$effect(() => {
		let disposed = false;
		const unlistens: Array<() => void> = [];
		const register = (promise: Promise<() => void>) => {
			void promise.then((fn) => {
				if (disposed) {
					fn();
				} else {
					unlistens.push(fn);
				}
			});
		};

		register(listen<UiResponsePayload>('studio-respond-ui', async (event) => {
			await sessionRegistry.routeUiResponse(event.payload);
		}));

		register(listen<{ projectId: string; laneId?: string; targetSelector?: string; thinkingLevel?: string }>(
			'studio-resolve-quota-blocked',
			async (event) => {
				const { projectId, laneId, targetSelector, thinkingLevel } = event.payload;
				// La Companion chiede il recupero da un'altra finestra: se la
				// macchina del progetto non risponde il rifiuto di instradamento
				// non deve diventare una promessa rifiutata non gestita.
				try {
					await handleResolveQuotaBlocked(projectId, laneId, targetSelector, thinkingLevel);
				} catch (error) {
					const project = projectStore.projects.find((p) => p.id === projectId);
					if (project) {
						agentErrors[runtimeKey(project, laneId ?? project.lane.laneId)] = routeErrorText(error);
					}
				}
			}
		));

		register(listen<{ projectId: string; laneId?: string }>('studio-dismiss-quota-blocked', (event) => {
			handleDismissQuotaBlocked(event.payload.projectId, event.payload.laneId);
		}));

		register(listen<{ projectId: string; laneId?: string }>('studio-wait-quota-reset', (event) => {
			handleWaitQuotaReset(event.payload.projectId, event.payload.laneId);
		}));
		const onWaitQuotaReset = (event: Event) => {
			const detail = (event as CustomEvent<{ projectId: string; laneId?: string }>).detail;
			if (detail?.projectId) handleWaitQuotaReset(detail.projectId, detail.laneId);
		};
		window.addEventListener('studio-quota-wait-reset', onWaitQuotaReset);
		register(Promise.resolve(() => window.removeEventListener('studio-quota-wait-reset', onWaitQuotaReset)));

		register(listen<{ projectId: string; taskId: string; follow?: boolean }>('studio-run-task', (event) => {
			const { projectId, taskId, follow } = event.payload;
			// L'esito non si butta (T11-A1): lo annuncia `handleRunTask` da solo
			// (MI-2), quindi qui non si ripete.
			void handleRunTask(projectId, taskId, { follow: follow ?? false, skipOriginCheck: true, usageSource: 'companion' });
		}));

		// Task della Companion per un progetto che vive solo su un'altra macchina
		// (CPN-010): la risposta conferma la presa in carico, non la consegna.
		register(listen<{ correlationId: string; task: StudioTask }>('companion-remote-task-req', async (event) => {
			const { correlationId, task } = event.payload;
			let error: string | undefined;
			try {
				if (!(await taskStore.loadProject(task.projectPath))) throw new Error(m.companion_remote_queue_unavailable());
				taskStore.enqueuePreparedTask(task);
				void taskStore.saveProjectImmediate(task.projectPath);
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
			await emit('companion-remote-task-res', { correlationId, error });
		}));

		// «OK» nel Companion: il letto si scrive solo qui (CPN-001).
		register(listen<{ sessionId: string; completionId: string }>('studio-answer-read', (event) => {
			sessionCompletions.markSeen(event.payload.sessionId, event.payload.completionId);
		}));

		// La companion chiede di portare qui il fuoco su un progetto: e' la
		// strada rapida per "ha finito, fammi vedere cosa ha fatto". Riusa il
		// percorso del click sulle notifiche di sistema, che sa gia' come
		// ripristinare la finestra e selezionare il progetto.
		register(listen<{ projectId: string }>('studio-focus-project', (event) => {
			void notificationManager.handleNotificationClick(event.payload.projectId);
		}));

		// La Companion e' una webview separata: il CTA «Configura» della quota
		// chiede alla finestra principale di aprire le impostazioni, perche' li'
		// vive la modale (S6-02).
		register(listen<{ section?: string | null }>('studio-open-settings', (event) => {
			settingsStore.openSection(resolveSettingsSection(event.payload?.section) ?? 'general');
		}));

		// «Porta in chat» dalla finestra staccata di Studio Design: la finestra
		// principale torna davanti sulla chat giusta, pronta per il feedback.
		register(listen<{ projectId: string; laneId: string; text: string }>('studio-design-to-chat', (event) => {
			const { projectId, laneId, text } = event.payload;
			void (async () => {
				await notificationManager.handleNotificationClick(projectId);
				await laneOrchestrator.switchLane(projectId as ProjectId, laneId as LaneId);
				await tick();
				await designToChat(projectId, laneId, text);
			})().catch((error: unknown) => {
				agentErrors[`${laneOrchestrator.runtimeKey(projectId, laneId)}`] = error instanceof Error ? error.message : String(error);
			});
		}));

		// Companion 2.0 host: serve le richieste di snapshot conversazione e invio messaggi
		const cleanupCompanionHost = setupCompanionConversationHost({
			registry: sessionRegistry,
			onSlashCommand: (pId, lId, raw) => handleGuiSlashCommand(pId, lId, raw)
		});
		register(Promise.resolve(cleanupCompanionHost));
		void remoteStore.init();
		const stopProjection = startRemoteProjection({
			getCandidateTaskId: (pId) => {
				const p = projectStore.projects.find((candidate) => candidate.id === pId);
				return p ? autoDispatchCandidateFor(p)?.taskId ?? null : null;
			}
		});
		register(Promise.resolve(stopProjection));
		const remoteTasks = createTaskCommands({
			buildResetSchedule: (t) => scheduleStore.buildReset(t, 'user'),
			roleModels: () => (modelSettingsStore.config || modelSettingsStore.draftConfig)?.modelRoles ?? {},
			knownSelectors: () => modelSettingsStore.knownSelectors,
			scheduleTarget: (task) => scheduleStore.targetFor(task),
			// Il telefono sceglie una macchina fra quelle collegate (R-REM-19):
			// l'id di questa e' quello del collegamento, i peer sono gia' noti.
			machines: () => ({
				selfId: linkStore.status.machineId || null,
				peers: linkStore.status.peers
			})
		});
		const remoteLaneConfig = createLaneConfigCommands({
			// La macchina locale usa il catalogo completo delle Impostazioni; le altre la loro copia.
			ensureLoaded: (machine) => !machine || machine === LOCAL_MACHINE
				? modelSettingsStore.ensureLoaded()
				: modelSettingsStore.ensureMachineModels(machine),
			ensureRoleConfig: (machine) => modelSettingsStore.ensureMachineModels(machine),
			getModelConfig: (machine) => modelSettingsStore.configFor(machine),
			getAssignableCatalog: (machine) => !machine || machine === LOCAL_MACHINE
				? modelSettingsStore.assignableCatalog
				: modelSettingsStore.catalogFor(machine),
			getKnownSelectors: (machine) => modelSettingsStore.knownSelectorsFor(machine)
		});
		// Un solo esecutore per telefono, collegamento fra computer e accesso
		// agenti: la logica di dominio e' la stessa, i permessi no (R-AGA-02).
		const remoteExecutor: RemoteCommandExecutor = {
			// Controllo remoto: nessuna finestra a cui chiedere (IMP-007), si avvia.
			// R-MI-75: un `run_task` che arriva dal collegamento esegue qui,
			// senza rivalutare fra le copie. `quiet`: l'esito torna a chi
			// ha chiesto, e la cassa qui resterebbe muta comunque.
			runTask: (pId, tId, opts) => handleRunTask(pId, tId, {
				...opts,
				skipOriginCheck: true,
				anchorHere: true,
				quiet: true,
				usageSource: null
			}),
			waitQuotaReset: handleWaitQuotaReset,
			dismissQuotaBlocked: handleDismissQuotaBlocked,
			createTask: remoteTasks.createRemoteTask,
			updateTask: remoteTasks.updateRemoteTask,
			deleteTask: remoteTasks.deleteRemoteTask,
			moveTask: remoteTasks.moveRemoteTask,
			getTask: remoteTasks.getRemoteTask,
			// Stessa conferma dei dialoghi desktop (Gate R48, R-REM-10): chi risponde
			// per primo la chiude anche sull'altra superficie.
			respondDispatch: async (projectId, confirmationId, answer) => {
				const found = dispatchConfirmationsStore.findConfirmation(confirmationId);
				if (!found || found.prompt.projectId !== projectId) {
					throw new RemoteCommandFailure('not_found', m.l10n_state_remote_confirm_not_found({ id: confirmationId }));
				}
				if (answer.action === 'cancel') {
					dispatchConfirmationsStore.clearConfirmation(confirmationId);
					return undefined;
				}
				if (answer.action !== 'files') {
					throw new RemoteCommandFailure('rejected', m.l10n_state_remote_confirm_bad_action({ action: answer.action }));
				}
				dispatchConfirmationsStore.clearConfirmation(confirmationId);
				if (answer.action === 'files') {
					const project = projectStore.projects.find((p) => p.id === projectId);
					if (project) {
						try {
							await recordAllowlistDecision(project, {
								accepted: answer.accepted,
								reviewed: found.prompt.review.pendingCandidates.map((c) => c.relativePath)
							});
						} catch (error) {
							console.error('Registrazione del consenso sui file locali fallita:', error);
						}
					}
				}
				// Il worktree puo' chiedere a sua volta il consenso sui file: l'esito lo porta.
				// `anchorHere` viaggia con la conferma (R-MI-75): la risposta
				// non deve rimandare al peer un avvio nato dal collegamento.
				return toDispatchOutcome(
					await handleRunTask(projectId, found.prompt.taskId, {
						newLane: true,
						ignoreSavedBranch: true,
						follow: false,
						skipOriginCheck: true,
						anchorHere: found.prompt.anchorHere === true,
						quiet: true,
						usageSource: null
					})
				);
			},
			refreshQuota: async () => {
				await quotaStore.refresh(true);
			},
			abort: abortRemoteLane,
			sendPrompt: async (projectId, laneId, ...message) => {
				await sendRemotePrompt(projectId, laneId, ...message);
				// Dal telefono scrive l'utente: la conversazione torna a lui (R-AGA-27).
				const session = laneId && laneId !== 'main'
					? sessionRegistry.getLaneSession(projectId, laneId)
					: sessionRegistry.getMainSession(projectId);
				agentControl.takeByUser(session?.sessionId);
			},
			stageAttachment: stageRemoteAttachment,
			refreshContext: refreshRemoteContext,
			compactContext: compactRemoteContext,
			chatHistory: remoteChatHistory,
			getArtifact: remoteGetArtifact,
			listProjectFolders: listRemoteProjectFolders,
			openProject: openRemoteProject,
			// Auto-avvio esclusivo (F20): questa è la macchina che
			// possiede la copia, quindi spegne il proprio interruttore
			// quando un'altra lo accende.
			setAutoDispatch: (projectId: string, enabled: boolean) => {
				projectStore.setAutoDispatch(projectId, enabled);
			},
			// Chiusura chiesta dall'altra macchina (R-MI-20): la conferma
			// sul lavoro interrotto l'ha data lei, qui si chiude e basta.
			closeProject: (projectId: string) => {
				const owner = projectStore.projects.find((p) => p.id === projectId && !projectStore.isRemote(p));
				if (!owner) throw new Error(m.l10n_lab_remote_project_not_found({ project: projectId }));
				projectStore.closeProject(owner.id);
			},
			// Corsie chieste dall'altra macchina (R-MI-06): worktree e
			// registro sono di questa. La vista qui non cambia corsia.
			laneAction: async (projectId, action) => {
				const owner = projectStore.projects.find((p) => p.id === projectId && !projectStore.isRemote(p));
				if (!owner) throw new Error(m.l10n_state_lane_project_not_found());
				if (action.op === 'land') {
					const outcome = await laneLanding.land(owner, action.laneId as LaneRecord['laneId'], {
						message: action.message, confirmed: action.confirmed,
						caller: action.interactive ? { kind: 'gui' } : { kind: 'agent', ownerId: 0, callerLaneId: null }
					});
					return { outcome: { ...outcome } };
				}
				if (action.op === 'visibility' || action.op === 'delete_worktree') {
					const lane = laneStore.lanesFor(owner.id as LaneRecord['projectId']).find((row) => row.laneId === action.target);
					// Un prototipo si chiude da qui; riaprirlo passa da `open_lab`.
					const closingLab = lane?.kind === 'lab' && action.op === 'visibility' && action.closed === true;
					if (!lane || (lane.kind !== 'git' && !closingLab) || lane.laneId === MAIN_LANE_ID || lane.status === 'archived') {
						throw new Error(m.lane_error_not_found());
					}
					if (action.op === 'visibility' && action.closed === false) {
						return { lane: { ...await laneStore.reopenLane(owner, lane.laneId) } };
					}
					if (lane.status === 'integrating' || laneOrchestrator.laneBusy(owner, lane)) {
						throw new Error(m.l10n_state_lane_branch_lane_busy({ ramo: lane.branch ?? lane.title, id: lane.laneId }));
					}
					if (action.op === 'delete_worktree') {
						const outcome = await deleteWorktreeLane(lane.projectId, lane.laneId, {
							stopProcesses: action.stopProcesses === true,
							discardUnintegrated: action.discardUnintegrated === true,
							discardIgnored: action.discardIgnored === true
						});
						return { lane: { ...lane }, outcome: { ...outcome } };
					}
					if (action.closed !== true) throw new Error(m.lane_error_not_found());
					if (lane.status !== 'closed') {
						const result = await closeHostLane(lane.projectId, lane.laneId);
						if (result.kind === 'failed') throw new Error(result.message);
					}
					return { lane: { ...lane } };
				}
				const creates = action.op === 'create' || action.op === 'open_branch';
				const surface = creates ? action.surface : undefined;
				const origin = creates ? action.origin as LaneRecord['origin'] | undefined : undefined;
				if (action.op === 'create') {
					const lane = await laneOrchestrator.createNewLane(owner, { title: action.title, origin, surface, activate: false });
					return { lane: { ...lane } };
				}
				if (action.op === 'open_branch') {
					const lane = await laneOrchestrator.openBranchLane(owner, {
						branch: action.branch, kind: action.branchKind, origin, surface, activate: false
					});
					return { lane: { ...lane } };
				}
				if (action.op === 'open_lab') {
					const entry = (await labApiFor(owner).listIndex(owner.canonicalProjectPath))
						.find((candidate) => candidate.id === action.prototypeId);
					if (!entry) throw new Error(m.lane_error_not_found());
					return { lane: { ...await labLaneFor(owner, entry) } };
				}
				if (action.op !== 'archive') throw new Error(m.lane_error_not_found());
				const outcome = await laneOrchestrator.archiveLane(
					owner.id as LaneRecord['projectId'],
					action.laneId as LaneRecord['laneId'],
					action.reason as NonNullable<LaneRecord['archiveReason']>,
					{
						stopProcesses: action.stopProcesses,
						discardIgnored: action.discardIgnored === true
					}
				);
				return { outcome: { ...outcome } };
			},
			// Coda arrivata dall'altra macchina (F19): si fonde per task,
			// così i task creati qui nel frattempo non spariscono.
			readQueue: async (projectPath: string) =>
				JSON.stringify({
					tasks: taskStore.tasksFor(projectPath),
					removed: taskStore.removedFor(projectPath),
					writer: linkStore.status.machineId || LOCAL_MACHINE
				}),
			writeQueue: async (projectPath: string, tasksJson: string) => {
				const queue = parseReplicatedQueue<StudioTask>(tasksJson);
				await taskStore.adoptRemoteQueue(projectPath, queue.tasks, queue.removed, queue.writer);
			},
			createProject: createRemoteProject,
			composerCatalog: remoteLaneConfig.getRemoteComposerCatalog,
			setLaneRole: remoteLaneConfig.setRemoteLaneRole,
			setLaneModel: remoteLaneConfig.setRemoteLaneModel,
			setLaneThinking: remoteLaneConfig.setRemoteLaneThinking,
			listSessions: listRemoteSessions,
			resumeSession: resumeRemoteSession,
			design: remoteDesign,
			sessionHistory: remoteSessionHistory,
			markSessionSeen: markRemoteSessionSeen,
			captureStudioWindow: (device) => remoteStore.captureStudioWindow(device.id)
		};
		register(
			setupRemoteCommands(remoteExecutor, {
				clearAttentionRequest: (pId, lId, requestId) => companionStore.clearAttentionRequest(pId, lId, requestId)
			})
		);
		register(
			setupAgentAccess({
				executor: remoteExecutor,
				presentPreview: presentAgentPreview,
				closeProject: closeProjectForAgent,
				openJob: openAgentJob
			}).catch((error) => {
				console.error('[agent-access] Avvio non riuscito:', error);
				return () => {};
			})
		);
		register(initRemoteChat());
		register(initExecutionGuard());
	installQueueReplication();
	// Lettura delle code delle altre copie: solo per i progetti condivisi, dopo
	// che il collegamento è noto, e di nuovo ogni volta che cambia l'insieme
	// delle copie in linea. Rileggere solo all'apertura lasciava le code
	// divergenti dopo che una macchina era stata spenta (o scollegata).
	const queuePulled = new Map<string, string>();
	$effect(() => {
		// Solo le copie di questa macchina: la coda di una copia remota vive
		// sul suo host e qui il percorso non esiste.
		for (const project of projectStore.localProjects) {
			if (!project.canonicalProjectPath) continue;
			const online = projectOrder.copiesOf(project)
				.map((copy) => copy.machineId)
				.filter((machine): machine is string => Boolean(machine && linkStore.machineFor(machine)?.online))
				.sort()
				.join(',');
			if (!online) {
				queuePulled.delete(project.id);
				continue;
			}
			if (queuePulled.get(project.id) === online) continue;
			queuePulled.set(project.id, online);
			void pullRemoteQueues(project);
		}
	});

		return () => {
			disposed = true;
			for (const unlisten of unlistens) unlisten();
			remoteStore.destroy();
		};
	});
	// Ascolto apertura file esterni da sistema operativo e seconda istanza (EXT-002)
	$effect(() => {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
		let disposed = false;
		let unlistenPaths: (() => void) | null = null;

		void listen('studio://open-paths', async () => {
			try {
				const paths = await invoke<string[]>('external_open_take');
				if (paths && paths.length > 0) {
					trackUsage('file_open', { detail: 'system' });
					await openPaths(paths);
				}
			} catch (err) {
				console.warn('Lettura open-paths fallita:', err);
			}
		}).then((fn) => {
			if (disposed) fn();
			else unlistenPaths = fn;
		});

		// Chiamata iniziale all'avvio: prima listen, poi external_open_take iniziale
		void invoke<string[]>('external_open_take')
			.then((paths) => {
				if (disposed || !paths || paths.length === 0) return;
				trackUsage('file_open', { detail: 'system' });
				void openPaths(paths);
			})
			.catch((err) => console.warn('Lettura iniziale external_open_take fallita:', err));

		return () => {
			disposed = true;
			unlistenPaths?.();
		};
	});

	// R-MI-95: il recupero non dipende dalla chat aperta o dal numero di viste.
	$effect(() => {
		void linkStore.onlinePeersKey;
		let expires = Infinity;
		for (const draft of chatReceiptStore.drafts) {
			void draft.status;
			expires = Math.min(expires, draft.createdAt + CHAT_RECEIPT_RETENTION_MS + 1);
		}
		untrack(() => void chatReceiptStore.reconcile());
		if (!Number.isFinite(expires)) return;
		const timer = window.setTimeout(() => void chatReceiptStore.reconcile(), Math.max(0, expires - Date.now()));
		return () => window.clearTimeout(timer);
	});

	// S69, R-MI-94: quando una sessione comincia o smette di lavorare,
	// riallinea il registro e le copie in linea (i reclami locali cambiano).
	$effect(() => {
		syncExecutionGuardIfChanged();
	});

	// Trascinamento file dal sistema operativo sulla finestra (EXT-002)
	$effect(() => {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
		let disposed = false;
		let unlistenDrop: (() => void) | null = null;

		void getCurrentWebview()
			.onDragDropEvent((event) => {
				const payload = event.payload;
				if (payload.type === 'drop') {
					const dropped = payload.paths;
					if (!dropped || dropped.length === 0) return;
					const point = physicalToCssPoint(payload.position, window.devicePixelRatio);
					const target = document.elementFromPoint(point.x, point.y);
					// Non intercettare se il drop è sopra la superficie della chat (gestito da Chat.svelte)
					if (target?.closest('.chat-surface')) return;
					trackUsage('file_open', { detail: 'system' });
					void openPaths(dropped);
				}
			})
			.then((stop) => {
				if (disposed) stop();
				else unlistenDrop = stop;
			})
			.catch((err) => console.warn('Drag&drop file esterni non disponibile:', err));

		return () => {
			disposed = true;
			unlistenDrop?.();
		};
	});
	// Heads-up di fine turno nella notifica di sistema (Gate R40).
	// Una per turno: si aspetta la fine dell'analisi post-turno perche' e'
	// lei a dire se il turno chiede gia' una risposta; in quel caso la
	// notifica di attenzione basta.
	const notifiedHeadsUpTurns = new Set<string>();
	$effect(() => {
		for (const p of projectStore.projects) {
			for (const s of sessionRegistry.getSessionsForProject(p.id)) {
				const hu = s.headsUp;
				if (!hu || s.isStreaming || s.suggestions.isAnalyzing) continue;
				const turnKey = `${s.sessionKey}|${s.runEndSeq}`;
				if (notifiedHeadsUpTurns.has(turnKey)) continue;
				notifiedHeadsUpTurns.add(turnKey);
				if (s.pendingUi || s.inferredAttention) continue;
				if (untrack(() => headsUpSeen.isSeen(s.sessionId, hu.text))) continue;
				void notificationManager.notifyHeadsUp({ id: p.id, name: p.label?.trim() || p.name }, hu.text);
			}
		}
	});

	// Heads-up delle corsie remote in background (F9, R-MI-06): di la' non
	// esiste una Session in questa finestra, quindi la frase arriva dal
	// riepilogo per corsia dell'host. Una per turno, come per le locali.
	$effect(() => {
		for (const p of projectStore.projects) {
			if (!projectStore.isRemote(p)) continue;
			const summaries = projectStore.remoteLaneStates[p.id];
			if (!summaries || summaries.length === 0) continue;
			const candidates = remoteHeadsUpCandidates(
				summaries,
				(sessionKey, text) => untrack(() => headsUpSeen.isSeen(sessionKey, text))
			).filter((candidate) => !sessionRegistry.getLaneSession(p.id, candidate.laneId));
			for (const candidate of candidates) {
				const turnKey = `${p.id}|${candidate.laneId}|${candidate.turn ?? candidate.text}`;
				if (notifiedHeadsUpTurns.has(turnKey)) continue;
				notifiedHeadsUpTurns.add(turnKey);
				void notificationManager.notifyHeadsUp(
					{ id: p.id, name: p.label?.trim() || p.name },
					candidate.text
				);
			}
		}
	});

	// Notifiche di sistema e allerta sull'icona dell'app (Dock / Taskbar).
	// Una per tessera unificata (F8): lo stato e' quello di tutte le copie e
	// l'ack spegne tutte, altrimenti la copia che non si guarda continua a
	// notificare mentre l'utente ha gia' visto il lavoro.
	$effect(() => {
		for (const group of projectOrder.groups) {
			void notificationManager.onProjectStateChanged(group);
		}
	});

	// Quando ci si ferma su un progetto, azzera l'alert se la finestra ha il
	// focus: una tessera attraversata non conta come vista (PERF-017).
	$effect(() => {
		if (settledProject) {
			notificationManager.checkFocusAcknowledgement();
		}
	});

	// Sincronizza l'attenzione se l'utente cambia l'impostazione appBadge
	$effect(() => {
		const _badgeEnabled = settingsStore.notifications.appBadge;
		void notificationManager.syncNativeAttention(false);
	});

	// Riapplica le modalita' di coda a tutte le sessioni agenti attive quando cambiano le preferenze generali.
	// Le tre preferenze sono le uniche dipendenze: l'elenco delle sessioni e
	// il loro `isReady` vanno letti in `untrack`, altrimenti ogni sessione che
	// si insedia riarma l'effetto e rimanda i comandi a tutte le altre
	// (N sessioni -> N^2 comandi, S4-02).
	$effect(() => {
		void settingsStore.general.steeringMode;
		void settingsStore.general.followUpMode;
		void settingsStore.general.interruptMode;
		untrack(() => {
			for (const session of sessionRegistry.getAllSessions()) {
				void session.applyQueueModes?.();
			}
		});
	});

	// Riapplica la modalita' di cache warming a tutte le sessioni agenti attive quando cambia la preferenza generale.
	// Vale la stessa regola: solo la preferenza e' una dipendenza.
	$effect(() => {
		const warming = settingsStore.general.cacheWarming;
		untrack(() => {
			for (const session of sessionRegistry.getAllSessions()) {
				void session.applyCacheWarming?.(warming);
			}
		});
	});

	/**
	 * Scrive solo se qualcosa cambia davvero. La versione precedente
	 * assegnava un oggetto nuovo a ogni chiamata: dentro l'`$effect` qui sopra
	 * quella scrittura riattivava l'effetto che l'aveva prodotta, Svelte
	 * alzava `effect_update_depth_exceeded` e abbandonava il ciclo di
	 * aggiornamento dell'intera applicazione.
	 */
	function updateTerminalMeta(project: Project, patch: Partial<TerminalMetaEntry>, laneId = project.lane.laneId) {
		laneOrchestrator.updateTerminalMeta(runtimeKey(project, laneId), patch);
	}

	/**
	 * Stato del terminale: oltre a rispecchiarlo sulla tessera, un omp che
	 * lavora conferma che il prompt del task e' arrivato nel PTY. Dopo la
	 * conferma il task non torna piu' in coda: il suo posto e' la sessione.
	 */
	function handleTerminalState(project: Project, state: AgentState, laneId = project.lane.laneId) {
		const previous = laneOrchestrator.laneAgentState(project, laneId);
		laneOrchestrator.handleTerminalState(project, laneId, state);
		// S69, R-MI-94: il terminale non ha una sessione RPC da cui ricavare il
		// reclamo: si tiene finche' non torna fermo, poi si lascia il ramo.
		// Un task appena scritto nel PTY (awaitingStart/progressActive) non e'
		// ancora partito: quel titolo `idle` non libera il ramo.
		const meta = terminalMeta[runtimeKey(project, laneId)];
		if (
			(state === 'idle' || state === 'unknown' || state === 'finished') &&
			meta?.awaitingStart !== true &&
			meta?.progressActive !== true
		) {
			releaseTerminalGuardClaim(project, laneId);
		}
		if (state === 'finished' && previous === 'working') {
			void notifyAutomationAgentEvent('agentFinished', project.canonicalProjectPath ?? project.lane.workspacePath ?? undefined);
		}
	}

	/**
	 * Perche' la coda di questo progetto puo' o non puo' partire. Il motivo
	 * completo (etichetta, spiegazione, rimedio) vive in `automationGate.ts`:
	 * qui si raccoglie solo lo stato delle due superfici.
	 *
	 * Il cancello e' per corsia: la coda puo' partire su `Principale` mentre
	 * una corsia secondaria e' al lavoro, e viceversa.
	 */
	function automationGate(projectId: string, targetLaneId?: string, includeReservation = true): AutomationGate {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project) return resolveAutomationGate({ surface: 'terminal', busy: false, inputPending: false, agentState: 'unknown' });
		// La prenotazione e' di chi esegue il progetto: per una copia remota si
		// guarda la macchina che la possiede, non questo disco (D-C3).
		if (includeReservation && project.canonicalProjectPath
			&& automationsStore.projectIsReserved(project.canonicalProjectPath, project.machineId ?? LOCAL_MACHINE)) {
			return {
				ready: false, autoDispatchReady: false, block: 'busy',
				label: automationText('host_locked_label'), detail: automationText('host_locked_detail'),
				hint: automationText('host_locked_hint'), needsAnswer: false, note: null
			};
		}
		const laneId = targetLaneId ?? project.lane.laneId;
		const isActiveLane = project.lane.laneId === laneId;
		const lane = isActiveLane ? project.lane : laneOrchestrator.laneRecord(project, laneId);
		if (!lane) return resolveAutomationGate({ surface: 'terminal', busy: false, inputPending: false, agentState: 'unknown' });
		const key = runtimeKey(project, laneId);
		const busy = terminalBusy[key] === true;
		if (lane.surface === 'gui') {
			const session = registeredSessionFor(project, laneId);
			return resolveAutomationGate({
				surface: 'gui',
				busy,
				session: session ? session.automationSnapshot : null
			});
		}
		return resolveAutomationGate({
			surface: 'terminal',
			busy,
			inputPending: terminalMeta[key]?.inputPending === true,
			agentState: laneOrchestrator.laneAgentState(project, laneId),
			awaitingStart: terminalMeta[key]?.awaitingStart === true,
			progressActive: terminalMeta[key]?.progressActive === true
		});
	}

	function automationReason(projectId: string) {
		return automationGate(projectId).label;
	}

	/**
	 * Cancello della coda per le superfici che possono avviare su un'altra
	 * macchina (F6, MI-3). Per una copia remota lo stato della sessione qui
	 * non dice nulla — senza chat aperta non c'e' nessuna `Session` e la riga
	 * finiva in «Nessuna sessione», un blocco che non esiste. Decide il
	 * collegamento: spenta, incompatibile, permesso Agenti spento; il resto lo
	 * applica l'host quando riceve `run_task`, e il suo esito si vede (MI-2).
	 */
	function queueGateFor(projectId: string): AutomationGate {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project || !projectStore.isRemote(project) || !project.machineId) {
			const gate = automationGate(projectId, MAIN_LANE_ID);
			const wait = project ? autoDispatchWait(project, gate) : null;
			return wait ? { ...gate, note: wait } : gate;
		}
		const machine = linkStore.machineFor(project.machineId);
		return remoteAutomationGate({
			machine: machine?.name ?? project.machineId,
			online: machine?.online === true,
			compatible: machine?.compatible === true,
			agentsAllowed: machine?.permissions.agents === true
		});
	}

	/**
	 * Cancello di «Avvia» per chi guarda il progetto: conta il ramo aperto, dove
	 * il task partira' (RAM-040), non la copia principale.
	 */
	function viewGateFor(projectId: string): AutomationGate {
		const queue = queueGateFor(projectId);
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const { viewLaneId } = viewedLane(projectId);
		if (!project || !viewLaneId || viewLaneId === MAIN_LANE_ID || projectStore.isRemote(project)) return queue;
		return { ...automationGate(projectId, viewLaneId), note: queue.note };
	}

	/** Il ramo che l'utente ha davanti, da passare a `handleRunTask` al momento del clic. */
	function viewedLane(projectId: string): Pick<RunTaskOptions, 'viewLaneId'> {
		const project = projectStore.activeProject;
		if (!project || project.id !== projectId || project.lane.kind === 'lab') return {};
		return { viewLaneId: project.lane.laneId };
	}

	/** Perche' la coda aspetta con l'auto-avvio acceso, anche se qui la chat risulta libera. */
	function autoDispatchWait(project: Project, gate: AutomationGate): string | null {
		const path = project.canonicalProjectPath;
		if (!project.autoDispatch || !path || !taskStore.tasksFor(path).some((task) => task.status === 'queued')) return null;
		const lanes = laneOrchestrator.laneDispatchSnapshots(project);
		const decision = decideAutoDispatch({ lanes, worktreeCapable: true });
		if (decision.kind !== 'wait') return null;
		if (decision.reason === 'main-blocked') {
			return autoDispatchWaitNote(decision.reason, lanes.find((lane) => lane.laneId === MAIN_LANE_ID)?.blockedBy ?? gate.detail);
		}
		// Il lavoro dell'altro computer viene prima: qui la chat puo' essere
		// ferma o non aperta, e il cancello locale direbbe un altro motivo.
		const detail = linkStore.laneQuestionRemotely(project.id, MAIN_LANE_ID)
			? m.gate_detail_question_generic()
			: linkStore.laneBusyRemotely(project.id, MAIN_LANE_ID)
				? m.gate_detail_working()
				: gate.ready ? m.gate_detail_busy() : gate.detail;
		return autoDispatchWaitNote(decision.reason, detail);
	}

	/** Riga del popover della coda: vuota se l'auto-avvio e' spento o non aspetta. */
	function queueWaitReason(projectId: string): string {
		if (!projectStore.projects.find((candidate) => candidate.id === projectId)?.autoDispatch) return '';
		const gate = queueGateFor(projectId);
		return gate.note ?? (gate.ready ? '' : gate.detail);
	}

	function canAutomate(projectId: string) {
		return automationGate(projectId).ready;
	}

	$effect(() => {
		taskPreparation.reconcile((path, id) => taskStore.taskInProject(path, id));
	});

	$effect(() => {
		if (assistantSettings.ready) untrack(() => void taskPreparation.init());
	});

	function preparationProject(project: Project, task: StudioTask): PreparationProject {
		const role = task.options?.role ?? 'default';
		return {
			projectId: project.id,
			projectPath: project.canonicalProjectPath!,
			machineId: project.machineId ?? LOCAL_MACHINE,
			targetModel: task.options?.modelSelector || modelSettingsStore.config?.modelRoles?.[role] || ''
		};
	}

	$effect(() => {
		const project = projectStore.activeProject;
		const task = activeTaskEditor;
		if (!project || !task) return;
		const saved = taskStore.taskInProject(task.projectPath, task.id);
		if (saved && taskPreparation.state(saved)?.status === 'ready') {
			void taskPreparation.review(saved, preparationProject(project, saved));
		}
	});

	function prepareSavedTask(project: Project, task: StudioTask, manual = false) {
		const context = preparationProject(project, task);
		if (acceptingProposal) {
			taskPreparation.accept(task, context);
			return;
		}
		const settings = assistantSettings.forProject(project.id).preparation;
		if (settings.mode === 'off' || (!manual && settings.mode !== 'auto')) return;
		const skills = registeredSessionFor(project)?.availableCommands
			.filter(cmd => cmd.source === 'skill' || cmd.name.startsWith('skill:'))
			.map(cmd => cmd.name.replace(/^skill:/, '')) ?? [];
		const { id, projectPath, mergedFrom } = task;
		void taskPreparation.prepare(task, context, settingsStore.taskDirectives, skills, manual).then(() => {
			if (!mergedFrom) return;
			// Il titolo dell'unione arriva con la proposta; se manca torna al generatore.
			const latest = taskStore.taskInProject(projectPath, id);
			const state = latest && taskPreparation.state(latest);
			if (state?.status === 'ready') applyProposalTitle(latest, state.proposal);
			requestTaskTitle(id, projectPath);
		});
	}

	function applyProposalTitle(task: StudioTask | undefined, proposal: TaskProposal) {
		if (task && proposal.title) {
			taskStore.setTaskTitle(task.id, proposal.title, promptHash(task.prompt), task.projectPath);
		}
	}

	function askProposal(task: StudioTask, proposal: TaskProposal, launch: boolean) {
		if (comparison) return null;
		const { promise, resolve } = Promise.withResolvers<ProposalAnswer>();
		comparison = { task, proposal, launch, resolve };
		return promise;
	}

	function answerProposal(answer: ProposalAnswer) {
		comparison?.resolve(answer);
		comparison = null;
	}

	async function compareInEditor(project: Project, task: StudioTask) {
		const editor = taskEditor;
		if (!editor || editor.hasLocalChanges()) return;
		const proposal = await taskPreparation.review(task, preparationProject(project, task));
		if (!proposal || taskEditor !== editor || editor.hasLocalChanges()) return;
		const answer = await askProposal(task, proposal, false);
		if (!answer || answer === 'original' || taskEditor !== editor) return;
		const latest = taskStore.taskInProject(task.projectPath, task.id);
		const state = latest && taskPreparation.state(latest);
		if (state?.status !== 'ready' || state.proposal !== proposal || editor.hasLocalChanges()) {
			registeredSessionFor(project)?.flashNotice('warning', m.prep_changed());
			return;
		}
		acceptingProposal = true;
		try {
			if (await editor.applyPrepared(answer.prompt, answer.directives)) {
				applyProposalTitle(taskStore.taskInProject(task.projectPath, task.id), proposal);
			}
		} finally {
			acceptingProposal = false;
		}
	}

	function openNewTask(projectPath: string) {
		void openTask(null, projectPath);
	}

	// Non si crea un lavoro eseguibile mentre l'utente sta ancora dettando.
	async function openTask(taskId: string | null, projectPath: string, seed?: TaskSeed) {
		const active = projectStore.activeProject;
		if (!active?.canonicalProjectPath || active.external) return;
		const path = normalizeProjectPath(projectPath).toLowerCase();
		if (normalizeProjectPath(active.canonicalProjectPath).toLowerCase() !== path) return;
		if (taskEditor && activeTaskEditor) {
			if (activeTaskEditor.id === taskId || !await taskEditor.saveAndClose()) return;
			await tick();
			if (projectStore.activeId !== active.id) return;
		}
		const session = registeredSessionFor(active);
		if (preparedTask) {
			session?.flashNotice('info', m.cmp_finish_first());
			return;
		}
		const laneId = active.lane.laneId;
		const request = ++taskRequest;
		let reply = activeTaskEditor ? taskEditorTarget?.reply : null;
		const port = composerFor(session);
		const shell = port?.shell();
		const origin = shell?.closest('.task-home') ? shell.getBoundingClientRect().top : undefined;
		const suspend = (!seed || seed.merge) && !activeTaskEditor;
		if (suspend) {
			try {
				reply = await composerFor(session)?.suspend();
			} catch (error) {
				session?.flashNotice('error', m.cmp_draft_error({error:String(error)}));
				return;
			}
		}
		if (request !== taskRequest || projectStore.activeId !== active.id || active.lane.laneId !== laneId) return;
		const task = taskId ? taskStore.taskInProject(path, taskId) : taskStore.prepareTask(projectPath);
		if (!task) return;
		if (seed?.merge) prepareMergedTask(task, seed.merge.from);
		if (!taskId) preparedTask = { task, seed: seed ?? { text: '', attachments: [] } };
		const parked = suspend ? port?.parkedDraft() : activeTaskEditor ? taskEditorTarget?.parked : undefined;
		taskHandoff.session = session ?? null;
		taskEditorTarget = { id:task.id, path, projectId:active.id, laneId, reply, parked, origin };
	}

	function closeTask(saved = false) {
		const port = composerFor(taskHandoff.session ?? undefined);
		const savedId = saved && taskEditorTarget?.origin !== undefined ? taskEditorTarget.id : undefined;
		if (saved && preparedTask && !preparedTask.seed.merge && !taskEditorTarget?.reply) port?.consume();
		preparedTask = null;
		taskEditorTarget = null;
		taskHandoff.session = null;
		inspection.current = null;
		port?.resume();
		if (savedId && port) void tick().then(() => {
			const root = port.shell()?.closest('.task-home');
			const row = root?.querySelector<HTMLElement>(`[data-home-task="${CSS.escape(savedId)}"]`);
			if (!row) return;
			row.scrollIntoView({ block: 'nearest', behavior: motionReduced() ? 'instant' : 'smooth' });
			if (!motionReduced()) row.animate([
				{ backgroundColor:'color-mix(in oklab, var(--brand) 16%, transparent)' },
				{ backgroundColor:'transparent' }
			], { duration: 900, easing:'ease-out' });
		});
	}

	function resumeParked() {
		const draft = taskEditorTarget?.parked;
		const session = taskHandoff.session;
		const port = composerFor(session ?? undefined);
		if (!draft || !port) return;
		closeTask();
		void tick().then(() => port.restore(draft))
			.catch(error => session?.flashNotice('error', m.cmp_draft_error({error:String(error)})));
	}

	function taskReveal(node: HTMLElement, origin?: number) {
		const target = node.querySelector('.task-editor');
		if (origin === undefined || !target) return chatReveal(node, { duration: 200, distance: 7, blur: 2 });
		const distance = origin - target.getBoundingClientRect().top;
		return fly(node, { duration: motionReduced() ? 0 : 230, y: distance });
	}

	async function runFromHome(project: Project, id: string, shiftKey: boolean) {
		const path = project.canonicalProjectPath;
		const session = registeredSessionFor(project);
		if (!path || !session || activeTaskEditor || projectStore.activeId !== project.id) return;
		const gate = viewGateFor(project.id);
		const view = viewedLane(project.id);
		if (!shiftKey && !isLaneRoutable(gate)) {
			session.flashNotice('warning', gate.label);
			return;
		}
		const task = taskStore.taskInProject(path, id);
		if (!task || task.status !== 'queued' || task.resume) return;
		const schedule = task.schedule;
		const revision = task.updatedAt;
		const request = ++taskRequest;
		try {
			if (await composerFor(session)?.suspend()) return;
		} catch (error) {
			session.flashNotice('error', m.cmp_draft_error({error:String(error)}));
			return;
		}
		const current = taskStore.taskInProject(path, id);
		if (request !== taskRequest || projectStore.activeId !== project.id || project.canonicalProjectPath !== path ||
			registeredSessionFor(project) !== session || current?.status !== 'queued' || current.schedule !== schedule ||
			current.updatedAt !== revision || activeTaskEditor) return;
		await handleRunTask(project.id, id, { shiftKey, ...view });
	}

	$effect(() => {
		taskHandoff.prepare = (session, seed) => {
			const p = projectStore.activeProject;
			if (p?.canonicalProjectPath && registeredSessionFor(p) === session) void openTask(null, p.canonicalProjectPath, seed);
		};
		function restore(event: Event) {
			const draft = (event as CustomEvent<ProjectDraft>).detail;
			const active = projectStore.activeProject;
			if (!active || active.id !== draft.projectId) return;
			const session = registeredSessionFor(active);
			const port = composerFor(session);
			if (!port || activeTaskEditor) { session?.flashNotice('info', m.cmp_finish_first()); return; }
			queueOpen = false;
			void port.restore(draft).catch(error => session?.flashNotice('error', m.cmp_draft_error({error:String(error)})));
		}
		function preview(event: Event) {
			const project = projectStore.activeProject;
			if (!project || activeTaskEditor) return;
			const detail = (event as CustomEvent<{ filePath: string; origin?: string | null }>).detail;
			if (!detail?.filePath || detail.filePath.includes('://')) return;
			openPreview(detail.filePath, detail.origin ?? null);
		}
		function settings(event: Event) {
			const section = (event as CustomEvent).detail;
			if (!projectStore.activeProject) return;
			settingsStore.openSection(resolveSettingsSection(section) ?? 'general');
		}
		function commit(event: Event) {
			const detail = (event as CustomEvent<{hash?: string} | string>).detail;
			const hash = String((typeof detail === 'string' ? detail : detail?.hash) || '');
			if (!projectStore.activeProject?.canonicalProjectPath || !/^[0-9a-f]{7,40}$/i.test(hash)) return;
			leftSection = 'git';
			commitFocus = {hash, nonce:Date.now()};
		}
		window.addEventListener('studio-restore-draft', restore);
		window.addEventListener('studio-open-preview', preview);
		window.addEventListener('studio-open-settings', settings);
		window.addEventListener('studio-open-commit', commit);
		return () => { taskHandoff.prepare = undefined; window.removeEventListener('studio-restore-draft', restore); window.removeEventListener('studio-open-preview', preview); window.removeEventListener('studio-open-settings', settings); window.removeEventListener('studio-open-commit', commit); };
	});
	$effect(() => {
		const project = projectStore.activeProject;
		if (!project) return;
		const lane = project.lane.laneId, id = project.id;
		commitFocus = null;
		return () => {
			inspection.current = null;
			if (project.lane.laneId !== lane || projectStore.activeId !== id) photoEditor.close();
		};
	});

	/**
	 * Apre nell'editor un task che puo' appartenere a un altro progetto: il
	 * composer vive nella colonna centrale del progetto attivo, quindi prima
	 * si cambia stanza e poi si apre il task.
	 */
	function openTaskOfProject(projectId: string, taskId: string) {
		const path = projectStore.projects.find((project) => project.id === projectId)?.canonicalProjectPath;
		if (!path) return;
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		queueOpen = false;
		leftSection = 'queue';
		openTask(taskId, path);
	}

	/**
	 * Nuovo task chiesto dal pannello di una tessera: il composer vive nella
	 * colonna centrale del progetto attivo, quindi prima si cambia stanza.
	 */
	function openNewTaskOfProject(projectId: string) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project?.canonicalProjectPath || project.external) return;
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		queueOpen = false;
		leftSection = 'queue';
		openNewTask(project.canonicalProjectPath);
	}

	/** Porta alla chat che contiene il blocco spiegato nel drawer globale. */
	function openProjectFromQueue(projectId: string) {
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		queueOpen = false;
	}

	/**
	 * Dalla coda dei comandi pesanti al proprietario (PERF-034): progetto,
	 * corsia e superficie. Mai convertire una chat in terminale (o viceversa):
	 * un comando puo' essere finito mentre l'utente cliccava sulla riga.
	 */
	async function openPaceJob(job: PaceJob): Promise<void> {
		const project = projectStore.projects.find((candidate) => candidate.id === job.projectId);
		if (!project) return;
		const lanes = laneOrchestrator.getMountedLanes(project);
		const ownerLane = lanes.find((lane) =>
			job.ownerKind === 'terminal'
				? lane.ptyId === job.ownerId
				: laneOrchestrator.getLaneSession(project.id, lane.laneId)?.client.id === job.ownerId
		);
		const lane = ownerLane ?? lanes.find((item) => item.laneId === job.laneId);
		if (projectStore.activeId !== project.id) projectStore.setActive(project.id);
		if (lane && project.lane.laneId !== lane.laneId) {
			await laneOrchestrator.switchLane(project.id, lane.laneId);
		}
	}

	interface RunTaskOptions {
		/** Porta il fuoco sulla corsia lanciata (Ctrl+click, "Avvia e apri"). */
		follow?: boolean;
		/** Shift+click: nuova corsia isolata senza passare dal dialog. */
		shiftKey?: boolean;
		/** Corsia gia' decisa: conferma del dialog, auto-dispatch o ripresa. */
		laneId?: string;
		/** Ramo aperto davanti a chi ha premuto «Avvia» (RAM-040): il task parte li'. */
		viewLaneId?: string;
		/** Destinazione gia' decisa dall'utente: il ramo salvato nel task non conta. */
		ignoreSavedBranch?: boolean;
		/** Creazione corsia gia' autorizzata: salta prompt e soft-cap. */
		newLane?: boolean;
		/** La spedizione nasce dall'auto-dispatch: la corsia occupa lo slot unico. */
		auto?: boolean;
		/**
		 * Avvio forzato sulla corsia indicata: salta il cancello e interrompe
		 * il turno o la domanda in corso. Lo sceglie l'utente quando lo stato
		 * dice "occupato" ma l'agente per lui ha finito.
		 */
		force?: boolean;
		/** Destinazione richiesta da controllo remoto (`task_options`). */
		destination?: 'auto' | 'new_lane';
		/**
		 * Salta il controllo su origin (IMP-007): l'utente ha già visto l'avviso
		 * e ha scelto di partire comunque.
		 */
		skipOriginCheck?: boolean;
		/**
		 * L'avvio arriva dal collegamento: esegue qui e basta (R-MI-75, F3).
		 * Non si rivaluta fra le copie e non si rimbalza al peer — l'altro lato
		 * farebbe lo stesso, e il lavoro farebbe ping-pong fino ai timeout.
		 * L'assegnazione esplicita resta autoritativa: un task assegnato a una
		 * terza macchina lo rifiuta gia' il comando.
		 */
		anchorHere?: boolean;
		/**
		 * Nessun avviso dall'esito (MI-2): lo mostrano gia' la superficie che
		 * ha cliccato (TopBar/`ProjectQueueView`) o il destinatario del comando
		 * remoto. Il resto della coda parla con `notifyTaskStartOutcome`.
		 */
		quiet?: boolean;
		/** Chi ha chiesto l'avvio (USO-003); `null` se lo conta gia' il chiamante. */
		usageSource?: UsageSource | null;
	}

	function taskTitleOf(task: StudioTask): string {
		return taskLabel(task) || m.agent_panel_new_task_btn();
	}

	/**
	 * Titolo della corsia per obiettivo: l'etichetta del task quando c'e',
	 * cosi' task e corsia si chiamano allo stesso modo. Il branch tecnico
	 * resta `omp/lane-<id>`.
	 */
	function laneTitleFromTask(task: StudioTask): string {
		const title = taskTitleOf(task);
		return title.length > 48 ? `${title.slice(0, 47)}\u2026` : title;
	}

	/**
	 * Diario di progetto (Gate R41): l'inizializzazione e' un task come
	 * gli altri, cosi' passa dallo stesso instradamento (principale o corsia,
	 * GUI o terminale) e resta nello storico delle sessioni. Il prompt e' il
	 * comando dell'estensione, senza direttive: un prefisso lo romperebbe.
	 */
	async function handleInitJournal(projectId: string, storage: 'repo' | 'local') {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project?.canonicalProjectPath) return;
		const task = taskStore.createTask(project.canonicalProjectPath);
		taskStore.updateTask(task.id, storage === 'local' ? '/diario init locale' : '/diario init', [], {
			role: task.options?.role
		});
		await handleRunTask(projectId, task.id, { skipOriginCheck: true });
	}

	/**
	 * Macchina su cui il lavoro partira', per la riga «Avvio su ...» (R-MI-88).
	 * E' la stessa decisione di `startTaskFlow` (D-C1, S11-Q2); per le riprese
	 * e i progetti esterni vale la macchina della tessera, dove vive la sessione.
	 */
	function taskStartMachineLabel(project: Project | undefined, task: StudioTask | undefined, options: RunTaskOptions): string {
		if (!project || !task || task.resume || project.external) {
			return machineName(project?.machineId ?? LOCAL_MACHINE);
		}
		const decision = startDecisionFor(project, task, options);
		if (decision?.kind === 'copy') return decision.copy.name ?? machineName(decision.copy.machineId);
		if (decision?.kind === 'unavailable') return decision.name ?? machineName(decision.machineId);
		return machineName(project.machineId ?? LOCAL_MACHINE);
	}

	/**
	 * Avvio di un task con l'esito sempre visibile (MI-2, R-MI-76).
	 *
	 * Le superfici della coda non devono ricordarsi di mostrare l'esito: lo fa
	 * questo punto unico, che sia blocco, errore o conferma in attesa. Chi ha
	 * gia' un suo posto dove dirlo (TopBar/`ProjectQueueView` inline, il
	 * destinatario di un comando remoto) passa `quiet`.
	 *
	 * Dal clic all'esito il task resta segnato «Avvio su <macchina>...»
	 * (R-MI-88, TM-7): la riga in coda lo mostra anche con l'editor chiuso, e
	 * un secondo clic non fa ripartire lo stesso task.
	 */
	async function handleRunTask(projectId: string, taskId: string, options: RunTaskOptions = {}): Promise<RunTaskOutcome> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		// La copia giusta della coda, come in `startTaskFlow`: l'etichetta della
		// macchina deve venire dal task che parte davvero.
		const scoped = project?.canonicalProjectPath
			? taskStore.taskInProject(project.canonicalProjectPath, taskId)
			: undefined;
		const task = scoped ?? taskStore.taskById(taskId);
		const outcome = await runTaskStart<RunTaskOutcome>(taskId, taskStartMachineLabel(project, task, options), async () => {
			// I rinvii dopo conferma, il relay e l'auto-avvio non aprono una seconda scelta.
			if (project?.canonicalProjectPath && scoped && !scoped.resume && !options.auto && !options.skipOriginCheck &&
				!options.anchorHere && assistantSettings.forProject(projectId).preparation.mode !== 'off') {
				const revision = preparationRevision(scoped);
				const context = preparationProject(project, scoped);
				const proposal = await taskPreparation.review(scoped, context);
				const answer = proposal ? await askProposal(scoped, proposal, true) : 'original';
				if (!answer) return { kind: 'blocked', cancelled: true, reason: m.prep_start_cancelled() };
				const latest = taskStore.taskInProject(context.projectPath, taskId);
				if (!latest || latest.status !== 'queued' || preparationRevision(latest) !== revision) {
					return { kind: 'blocked', reason: m.prep_changed() };
				}
				if (answer !== 'original') {
					const state = taskPreparation.state(latest);
					if (state?.status !== 'ready' || state.proposal !== proposal) return { kind: 'blocked', reason: m.prep_changed() };
					taskStore.updateTask(taskId, answer.prompt, undefined, { ...latest.options, directives: answer.directives }, context.projectPath);
					applyProposalTitle(latest, state.proposal);
					if (!await taskStore.saveProjectImmediate(context.projectPath)) return { kind: 'failed', message: m.prep_write_failed() };
					taskPreparation.accept(latest, context);
				}
			}
			return startTaskFlow(projectId, taskId, options);
		});
		if (outcome?.kind === 'started' && task) taskPreparation.forget(task);
		if (outcome === null) {
			// Doppio clic durante l'attesa: l'avvio e' gia' in corso, non si ripete.
			const pending = taskStartPending.forTask(taskId);
			return {
				kind: 'blocked',
				reason: m.tm_task_start_pending({ machine: pending?.machine ?? m.machine_this_computer() }),
				cancelled: true
			};
		}
		if (outcome.kind === 'started' && options.usageSource !== null) {
			trackUsage('task_run', {
				source: options.auto ? 'auto' : options.usageSource,
				projectPath: project?.canonicalProjectPath ?? null
			});
		}
		const cancelled = outcome.kind === 'blocked' && outcome.cancelled === true;
		if (!options.quiet && !cancelled) notifyTaskStartOutcome(outcome, taskStore.taskById(taskId));
		return outcome;
	}

	/**
	 * Routing deterministico della coda (Gate R27 / PLAN W09).
	 *
	 * Il bersaglio non e' mai la corsia semplicemente visibile: o `Principale`
	 * (se libera), o una corsia creata apposta per quel task. `Shift` + click
	 * salta il dialog; il dialog compare solo quando `Principale` lavora.
	 */
	async function startTaskFlow(projectId: string, taskId: string, options: RunTaskOptions = {}): Promise<RunTaskOutcome> {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		// Nella copia giusta: la stessa id puo' vivere nella coda locale e nello
		// specchio di un'altra macchina, e avviare quella sbagliata toglierebbe il
		// lavoro dalla coda di chi non lo esegue (S11-Q2).
		const scoped = project?.canonicalProjectPath
			? taskStore.taskInProject(project.canonicalProjectPath, taskId)
			: undefined;
		const task = scoped ?? taskStore.taskById(taskId);
		if (!project?.canonicalProjectPath || !task) {
			return { kind: 'failed', message: m.l10n_state_run_task_not_found() };
		}
		if (!scoped && !projectStore.isRemote(project)) {
			return { kind: 'failed', message: m.l10n_state_run_task_not_found() };
		}
		if (automationsStore.projectIsReserved(project.canonicalProjectPath, project.machineId ?? LOCAL_MACHINE)) {
			return { kind: 'failed', message: automationText('host_locked_detail') };
		}
		// Avvio manuale: stessa decisione della PWA (S11-Q2, R-MI-13, R-REM-19).
		// Macchina assegnata; se assente la copia scelta sotto il composer
		// (D-C1); poi il titolare dell'auto-avvio; altrimenti l'ultima copia
		// usata. Una macchina spenta o sparita e' uno stato esplicito, non un
		// via libera a partire qui. Le riprese restano dove vive la sessione, e
		// l'auto-avvio resta locale (F20).
		if (!task.resume && !project.external) {
			if (options.anchorHere) {
				// R-MI-75: un `run_task` ricevuto dal collegamento esegue dove
				// arriva. Rivalutare le copie qui e' proprio il ping-pong di F3 —
				// nessuno dei due lati si considera quello giusto e i due si
				// rimandano il lavoro fino ai timeout da 300 s.
				if (projectStore.isRemote(project)) {
					return {
						kind: 'failed',
						message: m.task_start_anchor_other_copy({
							machine: linkStore.machineFor(project.machineId)?.name ?? project.machineId ?? ''
						})
					};
				}
			} else {
				const decision = startDecisionFor(project, task, options);
				if (decision?.kind === 'unavailable') {
					return { kind: 'blocked', reason: startUnavailableMessage(decision) };
				}
				if (decision?.kind === 'copy') {
					if (decision.copy.self) {
						// La copia scelta e' questa, ma la tessera aperta e' quella
						// dell'altra macchina: si prosegue sulla copia locale.
						if (projectStore.isRemote(project)) {
							const localCopy = [project, ...projectOrder.copiesOf(project)].find(
								(copy) => !copy.machineId || copy.machineId === LOCAL_MACHINE
							);
							if (!localCopy?.canonicalProjectPath) {
								return {
									kind: 'blocked',
									reason: m.l10n_lab_remote_task_other_machine({ machine: m.machine_indicator_this_device() })
								};
							}
							// Il ramo aperto e' quello dell'altra macchina: qui non vale.
							return startTaskFlow(localCopy.id, taskId, { ...options, viewLaneId: undefined });
						}
					} else if (options.auto) {
						// L'auto-avvio non parte su un'altra macchina: e' il criterio
						// esclusivo di F20 a decidere chi avvia, qui.
						return { kind: 'blocked', reason: m.l10n_state_automation_blocked() };
					} else {
						return startTaskOnCopy(project, task, decision.copy, options);
					}
				}
			}
		}
		// Prima di avviare: nessuna copia deve restare indietro rispetto a origin,
		// non solo quella che eseguirà il lavoro (IMP-007). L'utente decide.
		if (!(await confirmOrigin(projectId, options))) {
			// Annullato: e' una scelta, non un blocco da annunciare (MI-2).
			return { kind: 'blocked', reason: m.git_preflight_cancelled(), cancelled: true };
		}

		// Voce di ripresa (Gate R35): torna nella sua sessione.
		if (task.resume) {
			const delivered = await dispatchResumeTask(project, task);
			if (!delivered) {
				const key = runtimeKey(project, task.resume.laneId ?? MAIN_LANE_ID);
				const reason = agentErrors[key] ?? agentErrors[runtimeKey(project)];
				return { kind: 'failed', message: reason || m.l10n_state_run_task_resume_failed() };
			}
			const resumeLane = task.resume.laneId ?? MAIN_LANE_ID;
			return {
				kind: 'started',
				laneId: resumeLane,
				choice: { laneId: resumeLane, destination: resumeLane === MAIN_LANE_ID ? 'main' : 'worktree', reason: 'resume' }
			};
		}

		let viewPlan: ViewStartPlan = 'saved';
		if (options.viewLaneId) {
			const draft = branchDrafts.get(project.id, options.viewLaneId);
			if (draft?.creating) return { kind: 'blocked', reason: m.branch_draft_creating() };
			const lane = draft?.lane ?? laneOrchestrator.laneRecord(project, options.viewLaneId);
			if (!lane || lane.status === 'archived' || lane.status === 'closed') {
				return { kind: 'failed', message: m.lane_error_not_found() };
			}
			const overview = branchStore.overviewFor(project);
			viewPlan = planViewStart({
				main: lane.laneId === MAIN_LANE_ID,
				busy: lane.status === 'integrating' || laneOrchestrator.laneDispatchSnapshots(project, 'manual')
					.some((snapshot) => snapshot.laneId === lane.laneId && snapshot.busy),
				newLane: options.newLane === true || options.shiftKey === true || options.destination === 'new_lane',
				savedBranch: task.branch,
				branches: [
					...(overview?.branches ?? []).map(({ name }) => ({ name, kind: 'local' as const })),
					...(overview?.remoteBranches ?? []).map(({ ref }) => ({ name: ref, kind: 'remote' as const }))
				],
				primaryBranch: overview?.primaryBranch ?? laneOrchestrator.mainLaneRecord(project).branch ?? 'main'
			});
			if (viewPlan === 'here') return startTaskHere(project, task, lane, options);
		}

		// Il ramo appartiene al task, non all'editor: si crea soltanto qui,
		// dopo i controlli di origine e prima di scegliere una corsia generica.
		if (task.branch && viewPlan === 'saved' && !options.ignoreSavedBranch) {
			const branchLane = await resolveTaskBranchLane(project, task.branch, {
				follow: options.follow === true, origin: options.auto ? 'auto' : 'manual'
			});
			if (branchLane.kind === 'blocked') return { kind: 'blocked', reason: branchLane.reason };
			if (branchLane.kind === 'failed') return { kind: 'failed', message: branchLane.message };
			const lane = branchLane.lane;
			let reserved = false;
			try {
				const gate = automationGate(project.id, lane.laneId);
				const startable = branchLane.main ? gate.ready : canOpenForTask(gate, {
					created: branchLane.createdLane,
					opening: sessionRegistry.getLaneSession(project.id, lane.laneId)?.isOpening === true
				});
				if (!options.force && !startable) {
					if (branchLane.createdLane) await discardUndeliveredLane(project, lane, { keepBranch: true });
					if (branchLane.createdBranch) await deleteCreatedTaskBranch(project, branchLane.branch);
					return { kind: 'blocked', reason: gate.label || m.l10n_state_automation_blocked() };
				}
				if (!options.force && branchLane.main) {
					if (!mainLaneReservations.tryReserve(project.id, taskId)) return { kind: 'blocked', reason: m.dispatch_main_reserved() };
					reserved = true;
				}
				// Il cancello e' appena stato valutato: ripeterlo rifiuterebbe la
				// corsia che deve ancora aprire la sua sessione.
				const delivered = await dispatchTaskInLane(project, lane, task, { ...options, skipGate: true });
				if (!delivered) {
					// Il motivo della mancata consegna, non quello di una pulizia fallita.
					const reason = agentErrors[runtimeKey(project, lane.laneId)];
					if (branchLane.createdLane) await discardUndeliveredLane(project, lane, { keepBranch: true });
					if (branchLane.createdBranch) await deleteCreatedTaskBranch(project, branchLane.branch);
					return { kind: 'failed', message: reason || (branchLane.main ? m.l10n_state_run_task_main_failed() : m.l10n_state_run_task_lane_failed()) };
				}
				return { kind: 'started', laneId: branchLane.main ? MAIN_LANE_ID : lane.laneId, choice: { laneId: branchLane.main ? MAIN_LANE_ID : lane.laneId, destination: branchLane.main ? 'main' : 'worktree', reason: branchLane.main ? 'main_idle' : 'lane_requested' } };
			} finally {
				if (reserved) mainLaneReservations.release(project.id, taskId);
			}
		}
		if (options.newLane) {
			const outcome = await dispatchInNewLane(project, task, options);
			if (outcome.kind === 'started') {
				return {
					kind: 'started',
					laneId: outcome.lane.laneId,
					choice: { laneId: outcome.lane.laneId, destination: 'worktree', reason: 'new_lane_requested' }
				};
			}
			if (outcome.kind === 'awaiting-consent') {
				return { kind: 'needs_confirmation', confirmationId: outcome.confirmationId, message: m.l10n_state_run_task_profile_consent() };
			}
			return { kind: 'failed', message: outcome.message || m.l10n_state_run_task_lane_create_failed() };
		}
		if (options.laneId) {
			const lane = laneOrchestrator.laneRecord(project, options.laneId);
			if (!lane) return { kind: 'failed', message: m.lane_error_not_found() };
			const toMain = lane.laneId === MAIN_LANE_ID;
			if (!options.force) {
				const gate = automationGate(project.id, lane.laneId);
				if (!gate.ready) {
					return { kind: 'blocked', reason: gate.label || m.l10n_state_automation_blocked() };
				}
				// Corsia indicata (auto-avvio, conferma): la Principale riservata
				// da un altro avvio non si scavalca. Il forzato e' una scelta
				// esplicita dell'utente e resta com'era.
				if (toMain && !mainLaneReservations.tryReserve(project.id, taskId)) {
					return { kind: 'blocked', reason: m.dispatch_main_reserved() };
				}
			}
			let delivered: boolean;
			try {
				delivered = await dispatchTaskInLane(project, lane, task, options);
			} finally {
				if (toMain) mainLaneReservations.release(project.id, taskId);
			}
			if (!delivered) {
				const reason = agentErrors[runtimeKey(project, lane.laneId)];
				return { kind: 'failed', message: reason || m.l10n_state_run_task_lane_failed() };
			}
			return {
				kind: 'started',
				laneId: lane.laneId,
				choice: { laneId: lane.laneId, destination: toMain ? 'main' : 'worktree', reason: 'lane_requested' }
			};
		}

		const lanes = laneOrchestrator.laneDispatchSnapshots(project, 'manual');
		const newLaneRequested = options.shiftKey === true || options.destination === 'new_lane';
		const queueRoute: QueueRoute = viewPlan === 'busy' ? { kind: 'prompt' } : decideQueueRoute({
			// Da remoto «Nuovo worktree» vale come Shift + click: worktree nuovo senza dialogo.
			shiftKey: newLaneRequested,
			// Telefono e accesso agenti: nessuno a cui chiedere davanti alla finestra.
			unattended: Boolean(options.destination),
			lanes,
			worktreeCapable: Boolean(project.canonicalProjectPath)
		});
		// Da remoto la Principale occupata porta dritto a un worktree nuovo (Gate R48):
		// il dialogo che offre la corsia aperta a schermo ha senso solo sul computer.
		const route: QueueRoute =
			options.destination && queueRoute.kind === 'prompt' ? { kind: 'new-lane' } : queueRoute;

		if (route.kind === 'main') {
			const mainLane = laneOrchestrator.mainLaneRecord(project);
			if (!options.force) {
				const gate = automationGate(project.id, mainLane.laneId);
				if (!gate.ready) {
					return { kind: 'blocked', reason: gate.label || m.l10n_state_automation_blocked() };
				}
			}
			// Fra la fotografia delle corsie e questa riga non c'e' attesa: la
			// decisione e la riserva sono un unico passo per il progetto, e un
			// secondo avvio arrivato insieme trova la Principale occupata.
			if (!mainLaneReservations.tryReserve(project.id, taskId)) {
				return { kind: 'blocked', reason: m.dispatch_main_reserved() };
			}
			let delivered: boolean;
			try {
				delivered = await dispatchTaskInLane(project, mainLane, task, options);
			} finally {
				mainLaneReservations.release(project.id, taskId);
			}
			if (!delivered) {
				const reason = agentErrors[runtimeKey(project, mainLane.laneId)];
				return { kind: 'failed', message: reason || m.l10n_state_run_task_main_failed() };
			}
			return {
				kind: 'started',
				laneId: MAIN_LANE_ID,
				choice: { laneId: MAIN_LANE_ID, destination: 'main', reason: 'main_idle' }
			};
		}
		if (route.kind === 'blocked' && route.reason === 'main-blocked') {
			// Principale ferma ma senza un agente al lavoro (quota): si dice il
			// motivo, niente worktree a sorpresa.
			return { kind: 'blocked', code: 'main_blocked', reason: m.dispatch_main_blocked({ detail: route.detail }) };
		}
		if (route.kind === 'blocked') {
			const reason = m.lane_dispatch_blocked_detail();
			agentErrors[runtimeKey(project)] = reason;
			return { kind: 'blocked', reason };
		}
		if (route.kind === 'new-lane') {
			const outcome = await dispatchInNewLane(project, task, options);
			if (outcome.kind === 'started') {
				return {
					kind: 'started',
					laneId: outcome.lane.laneId,
					choice: {
						laneId: outcome.lane.laneId,
						destination: 'worktree',
						reason: newLaneRequested ? 'new_lane_requested' : 'main_busy'
					}
				};
			}
			if (outcome.kind === 'awaiting-consent') {
				return { kind: 'needs_confirmation', confirmationId: outcome.confirmationId, message: m.l10n_state_run_task_profile_consent() };
			}
			return { kind: 'failed', message: outcome.message || m.l10n_state_run_task_lane_create_failed() };
		}
		// Resta solo la domanda «la Principale e' occupata: apro una corsia?»,
		// che non limita il numero di agenti (RAM-002). Nessun soft-cap.
		const confirmationId = `concurrency:${taskId}`;
		dispatchConfirmationsStore.setConcurrency({
			id: confirmationId,
			projectId,
			taskId,
			taskTitle: taskTitleOf(task),
			follow: options.follow === true,
			anchorHere: options.anchorHere === true,
			forceLane: { laneId: project.lane.laneId, title: project.lane.title }
		});
		return {
			kind: 'needs_confirmation',
			confirmationId,
			message: m.l10n_state_run_task_confirm_new_lane()
		};
	}

	/**
	 * Il task parte nel ramo aperto (RAM-040). Una scheda «nuovo ramo» fa nascere
	 * prima ramo e cartella, come col primo messaggio; se poi la consegna fallisce
	 * il ramo resta, perche' lo ha aperto l'utente, e il task torna in coda.
	 */
	async function startTaskHere(
		project: Project,
		task: StudioTask,
		lane: AgentLane | LaneRecord,
		options: RunTaskOptions
	): Promise<RunTaskOutcome> {
		let target = lane;
		const draft = branchDrafts.get(project.id, lane.laneId);
		if (draft) {
			const created = await startBranchDraft(project.id, lane.laneId, task.prompt.trim() || taskTitleOf(task));
			if (!created) {
				const message = draft.error ?? m.l10n_state_run_task_lane_create_failed();
				// Lo dice gia' l'esito dell'avvio: «Riprova» nella chat rimanderebbe
				// il testo del composer, non il task.
				draft.error = null;
				return { kind: 'failed', message };
			}
			target = created;
		} else {
			const gate = automationGate(project.id, lane.laneId);
			if (!canOpenForTask(gate, {
				created: false,
				opening: sessionRegistry.getLaneSession(project.id, lane.laneId)?.isOpening === true
			})) return { kind: 'blocked', reason: gate.label || m.l10n_state_automation_blocked() };
		}
		if (!await dispatchTaskInLane(project, target, task, { ...options, skipGate: true })) {
			return { kind: 'failed', message: agentErrors[runtimeKey(project, target.laneId)] || m.l10n_state_run_task_lane_failed() };
		}
		return {
			kind: 'started',
			laneId: target.laneId,
			choice: { laneId: target.laneId, destination: 'worktree', reason: 'lane_requested' }
		};
	}

	/**
	 * Crea la corsia isolata e ci spedisce il task. Se la consegna fallisce la
	 * corsia viene archiviata subito: un worktree vuoto terrebbe occupato lo
	 * slot dell'auto-dispatch senza che nessun lavoro sia partito.
	 */
	async function dispatchInNewLane(
		project: Project,
		task: StudioTask,
		options: RunTaskOptions
	): Promise<AgentLaneDispatchOutcome> {
		const key = runtimeKey(project);
		if (!options.auto) {
			const review = await reviewProjectProfile(project).catch((error) => {
				console.error('Analisi del profilo di progetto fallita:', error);
				return null;
			});
			if (review?.needsConsent) {
				const confirmationId = `local_files:${task.id}`;
				dispatchConfirmationsStore.setProfile({
					id: confirmationId,
					projectId: project.id,
					taskId: task.id,
					taskTitle: taskTitleOf(task),
					review,
					follow: options.follow === true,
					anchorHere: options.anchorHere === true
				});
				return { kind: 'awaiting-consent', confirmationId };
			}
		}
		let created: LaneRecord;
		try {
			created = await laneOrchestrator.createNewLane(project, {
				origin: options.auto ? 'auto' : 'manual',
				// La corsia nasce senza xterm montato: la chat parte subito,
				// il terminale richiederebbe di attendere il DOM.
				surface: 'gui',
				title: laneTitleFromTask(task),
				// La corsia nasce in secondo piano: il workspace visibile cambia
				// solo se l'utente ha chiesto di seguirla (Ctrl+click).
				activate: options.follow === true
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			agentErrors[key] = message;
			return { kind: 'failed', message };
		}

		const delivered = await dispatchTaskInLane(project, created, task, {
			...options,
			skipGate: true
		});
		if (!delivered) {
			const reason = agentErrors[runtimeKey(project, created.laneId)];
			await discardUndeliveredLane(project, created);
			return { kind: 'failed', message: reason || m.lane_dispatch_agent_failed() };
		}
		if (options.follow) {
			if (projectStore.activeId !== project.id) projectStore.setActive(project.id);
			await laneOrchestrator.switchLane(project.id as ProjectId, created.laneId);
		}
		return { kind: 'started', lane: created };
	}

	/** Spedizione chiesta da un tool `corsia_*`: stesso percorso, esito restituito all'agente. */
	async function dispatchAgentTask(
		project: Project,
		taskId: string,
		options: { follow?: boolean }
	): Promise<AgentLaneDispatchOutcome> {
		const task = project.canonicalProjectPath
			? taskStore.taskInProject(project.canonicalProjectPath, taskId)
			: undefined;
		if (!task) {
			return { kind: 'failed', message: m.lane_dispatch_agent_failed() };
		}
		return dispatchInNewLane(project, task, { follow: options.follow === true });
	}

	/**
	 * Corsia nata per un task che non e' partito: la sessione GUI aperta per la
	 * consegna terrebbe vivo omp dentro il worktree (e su Windows bloccherebbe
	 * la rimozione), quindi va chiusa prima. Se il worktree resta su disco la
	 * corsia passa in `cleanup_pending` e l'utente lo vede, invece di trovarsi
	 * uno slot dell'auto-dispatch occupato senza spiegazione.
	 */
	async function discardUndeliveredLane(project: Project, lane: AgentLane | LaneRecord, options: {keepBranch?: boolean} = {}) {
		const ownerProjectId = project.id as ProjectId;
		const session = sessionRegistry.getLaneSession(project.id, lane.laneId);
		if (session) await sessionRegistry.disposeSession(session).catch(() => undefined);
		let failure: string | null = null;
		try {
			const outcome = await laneOrchestrator.archiveLane(ownerProjectId, lane.laneId, 'rejected', {
				stopProcesses: true
			});
			if (outcome.kind !== 'archived') {
				failure =
					outcome.kind === 'processes-active'
						? outcome.processes.map(describeLaneProcess).join(', ') || outcome.diagnosis.message
						: outcome.diagnosis.message;
			} else if (project.canonicalProjectPath && !options.keepBranch) {
				// Branch appena creato e senza lavoro: senza consenso esplicito il
				// backend rifiuta comunque di cancellare commit mai integrati.
				await invoke(
					'worktree_delete_lane_branch',
					laneBranchDeleteArgs(project.canonicalProjectPath, lane.laneId, false)
				).catch((error) => console.warn('Branch della corsia non consegnata non eliminato:', error));
			}
		} catch (error) {
			failure = error instanceof Error ? error.message : String(error);
		}
		if (failure === null) return;
		const record = laneStore.lanesFor(ownerProjectId).find((l) => l.laneId === lane.laneId);
		if (record && record.recoveryState !== 'cleanup_pending') {
			await laneStore
				.updateLane(ownerProjectId, lane.laneId, { recoveryState: 'cleanup_pending' })
				.catch(() => undefined);
		}
		agentErrors[runtimeKey(project)] = m.lane_dispatch_cleanup_failed({
			name: lane.title,
			reason: failure
		});
	}

	/**
	 * Spedizione vera e propria dentro una corsia precisa. La coda letta e
	 * riscritta resta sempre quella canonica del progetto: una corsia worktree
	 * non possiede un proprio `.omp/tasks.json`.
	 */
	async function dispatchTaskInLane(
		project: Project,
		lane: AgentLane | LaneRecord,
		task: StudioTask,
		options: RunTaskOptions & { skipGate?: boolean }
	): Promise<boolean> {
		const queue = resolveQueueRoot(project, lane.workspacePath);
		if (!queue.path) return false;
		if (!options.skipGate && !options.force && !automationGate(project.id, lane.laneId).ready) return false;

		const taskId = task.id;
		const key = runtimeKey(project, lane.laneId);
		// S69, R-MI-94: un solo agente per progetto e ramo, anche fra copie e
		// per la coda. Copre l'avvio manuale e l'auto-avvio; l'auto-avvio non
		// forza mai, l'avvio manuale chiede conferma solo se il ramo e'
		// occupato su una macchina scollegata.
		const guard = await acquireTaskExecution({
			project,
			laneId: lane.laneId,
			lane,
			task,
			auto: options.auto === true,
			remote: options.anchorHere === true
		});
		if (guard.kind === 'blocked') {
			agentErrors[key] = guard.reason;
			return false;
		}
		let guardDelivered = false;
		let guardTerminal = false;
		const isVisibleLane =
			projectStore.activeId === project.id && project.lane.laneId === lane.laneId;
		if (options.follow && projectStore.activeId !== project.id) projectStore.setActive(project.id);
		queueOpen = false;

		const laneContext: TaskRunLaneContext = {
			laneId: lane.laneId,
			laneTitle: lane.title,
			laneKind: lane.laneId === MAIN_LANE_ID ? 'main' : 'worktree',
			workspacePath: lane.workspacePath,
			branch: lane.branch,
			targetBranch: lane.targetBranch
		};

		terminalBusy[key] = true;
		agentErrors[key] = null;
		taskStore.markDispatching(taskId, task.projectPath);

		try {
			const surface = isVisibleLane ? project.lane.surface : lane.surface;
			guardTerminal = surface !== 'gui';
			if (surface === 'gui') {
				const session = laneOrchestrator.getOrCreateAgentSession(project, lane);
				// Forzare vuol dire partire adesso: un turno ancora aperto o una
				// domanda di `ask` in sospeso terrebbero il processo occupato e
				// `newSession()` lo troverebbe a meta' lavoro.
				if (options.force && (session.isStreaming || session.agentState === 'working' || session.pendingUi)) {
					await session.abort();
				}
				const fullPrompt = formatTaskPrompt(task, queue.path);
				rememberTaskImages(task, fullPrompt);
				if (isVisibleLane) {
					// Semina ottimistica: mostra immediatamente il prompt come primo messaggio
					// nella chat con transizione fluida (chatReveal), nascondendo i tempi tecnici
					// di spawn del processo omp, handshake e roundtrip RPC.
					session.seedPrompt(fullPrompt, task.images ?? []);
				}
				// Una sola apertura, attesa: `newSession()` ha bisogno del
				// processo vivo, e aprirne un secondo qui lo farebbe partire
				// mentre il primo sta ancora nascendo.
				await session.ensureOpen(terminalMeta[key]?.sessionId ?? null);
				const sid = await session.newSession();
				// Una configurazione esplicita e' parte del contratto del task:
				// se non si applica, il task resta in coda invece di partire col
				// modello sbagliato.
				if (task.options?.modelSelector) {
					const rawSelector = task.options.modelSelector;
					const separator = rawSelector.indexOf('/');
					const provider = separator >= 0 ? rawSelector.slice(0, separator) : session.model?.provider || '';
					const modelId = separator >= 0 ? rawSelector.slice(separator + 1) : rawSelector;
					await session.client.send({
						type: 'set_model',
						provider,
						modelId
					});
				}

				if (task.options?.thinkingLevel && task.options.thinkingLevel !== 'auto') {
					await session.client.send({
						type: 'set_thinking_level',
						level: task.options.thinkingLevel as ThinkingLevel
					});
				}

				if (task.options?.prewalk) {
					await session.armPrewalk();
				}

				// Il task esce dalla coda solo a consegna avvenuta: `prompt()`
				// riporta il rifiuto di omp senza sollevare, e senza sessione
				// pubblicata non esiste nemmeno la riga di storico da cui
				// recuperarlo. In entrambi i casi il posto del task e' la coda.
				const delivery = await session.prompt(fullPrompt, task.images ?? [], 'steer', {skipEditorContext:true});
				if (delivery === 'failed' || delivery === 'empty') {
					throw new Error(m.ui_ts_session_prompt_non_inviato_la_sessione_omp_e_f327());
				}
				const resolvedSid = sid ?? session.sessionId;
				if (!resolvedSid) {
					throw new Error(m.ui_ts_terminal_omp_non_ha_ancora_pubblicato_la_sessione_494e());
				}
				taskStore.completeDispatch(taskId, resolvedSid, laneContext, task.projectPath);
				if (taskEditorTarget?.id === taskId && taskEditorTarget.path === task.projectPath) closeTask(true);
				window.dispatchEvent(new CustomEvent('studio-sessions-refresh', {
					detail: { projectPath: queue.path, sessionId: resolvedSid }
				}));
			} else {
				const term = terminalSessionFor(project, lane.laneId);
				if (!term) throw new Error(m.ui__page_terminale_non_pronto_6be5());
				const fullPrompt = formatTaskPrompt(task, queue.path);
				const configuration = (task.options?.modelSelector || task.options?.prewalk)
					? {
							modelSelector: task.options.modelSelector,
							thinkingLevel: task.options.thinkingLevel || 'auto',
							prewalk: task.options.prewalk
						}
					: undefined;
				const session = await term.startTask(fullPrompt, configuration);
				taskStore.completeDispatch(taskId, session.sessionId, laneContext, task.projectPath);
				if (taskEditorTarget?.id === taskId && taskEditorTarget.path === task.projectPath) closeTask(true);
				window.dispatchEvent(new CustomEvent('studio-sessions-refresh', {
					detail: { projectPath: queue.path, sessionId: session.sessionId }
				}));
			}
			guardDelivered = true;
			return true;
		} catch (error) {
			if (lane.surface === 'gui') {
				try {
					laneOrchestrator.getOrCreateAgentSession(project, lane).clearSeed();
				} catch {
					// ignora se la sessione non e' reperibile
				}
			}
			taskStore.rollbackDispatch(taskId, task.projectPath);
			agentErrors[key] = error instanceof Error ? error.message : String(error);
			return false;
		} finally {
			terminalBusy[key] = false;
			// La sessione GUI vive nel registro e riprende lo stesso reclamo;
			// il terminale no, quindi il suo si tiene finche' non torna fermo.
			if (guard.kind === 'acquired') {
				if (guardDelivered && guardTerminal) guard.lease.keepExplicit();
				else await guard.lease.release();
			}
		}
	}

	function confirmLaneDispatch() {
		const request = dispatchConfirmationsStore.concurrencyPrompt;
		if (!request) return;
		dispatchConfirmationsStore.clearConcurrency();
		void handleRunTask(request.projectId, request.taskId, {
			newLane: true,
			ignoreSavedBranch: true,
			follow: request.follow,
			skipOriginCheck: true,
			// R-MI-75: la conferma nata da un avvio del collegamento resta qui.
			anchorHere: request.anchorHere === true
		});
	}

	/** Il task parte nella corsia aperta anche se risulta occupata. */
	function forceLaneDispatch() {
		const request = dispatchConfirmationsStore.concurrencyPrompt;
		if (!request?.forceLane) return;
		dispatchConfirmationsStore.clearConcurrency();
		void handleRunTask(request.projectId, request.taskId, {
			laneId: request.forceLane.laneId,
			ignoreSavedBranch: true,
			force: true,
			follow: request.follow,
			skipOriginCheck: true,
			anchorHere: request.anchorHere === true
		});
	}

	/**
	 * Decisione presa: registra l'allowlist (anche vuota) e riprende la
	 * spedizione, che ora trova il profilo confermato e non chiede piu' nulla.
	 */
	async function confirmLaneProfile(accepted: string[]) {
		const request = dispatchConfirmationsStore.profilePrompt;
		if (!request) return;
		dispatchConfirmationsStore.clearProfile();
		const project = projectStore.projects.find((candidate) => candidate.id === request.projectId);
		if (!project) return;
		try {
			await recordAllowlistDecision(project, {
				accepted,
				reviewed: request.review.pendingCandidates.map((candidate) => candidate.relativePath)
			});
		} catch (error) {
			console.error('Registrazione del consenso sui file locali fallita:', error);
		}
		await handleRunTask(request.projectId, request.taskId, {
			newLane: true,
			ignoreSavedBranch: true,
			follow: request.follow,
			skipOriginCheck: true,
			anchorHere: request.anchorHere === true
		});
	}

	/**
	 * MI-5 (R-MI-78): le conferme di avvio pubblicate da un'altra macchina si
	 * vedono e si rispondono qui, con `respond_dispatch`. Una seconda domanda
	 * (i file locali del worktree) arriva dallo stesso canale e si apre da
	 * sola: lo store tiene l'id, non la voce.
	 */
	const remoteProfileConfirmation = $derived.by(() => {
		const active = remoteConfirmations.active;
		return active && active.confirmation.kind === 'local_files' ? active.confirmation : null;
	});
	const remoteConfirmationMachine = $derived(remoteConfirmations.active?.machineName ?? '');

	async function answerRemoteConfirmation(answer: RemoteDispatchAnswer): Promise<void> {
		const entry = remoteConfirmations.active;
		if (!entry) return;
		const machine = entry.machineName;
		try {
			const outcome = await remoteConfirmations.respond(answer);
			if (outcome?.status !== 'started') return;
			machineAlertFeed.announce(m.task_start_remote_started({
				machine,
				lane: outcome.laneId === MAIN_LANE_ID
					? m.lanestrip_tab_main()
					: (entry.confirmation.taskTitle || m.queue_drawer_title_new_task())
			}));
		} catch (error) {
			// La domanda resta aperta per riprovare, e la frase nomina la macchina.
			machineAlertFeed.announce(`${machine}: ${routeErrorText(error)}`, 'error');
		}
	}

	/**
	 * Auto-avvio per progetto (spento di default, vedi docs/DECISIONS.md Gate
	 * R12): quando l'agente di un progetto con l'interruttore acceso e' fermo
	 * davvero e ha task in coda, il primo parte da solo.
	 *
	 * Con `Principale` occupata l'auto-avvio apre al massimo **una** corsia
	 * worktree per progetto (Gate R27): lo slot resta impegnato finche' quella
	 * corsia non viene archiviata, e le corsie create a mano lo sospendono del
	 * tutto. Un task che ha gia' fatto fallire un auto-avvio in una corsia
	 * nuova non viene ritentato da solo: rispedirlo genererebbe una seconda
	 * corsia per lo stesso lavoro.
	 *
	 * L'effetto si limita a dire all'arbitro (`autoDispatchArbiter.ts`) quali
	 * candidati sono idonei *adesso*. L'arbitro chiede che lo restino per un
	 * periodo continuato (pause fra un giro di tool, prompt appena ammesso,
	 * attese di un nuovo tentativo non bastano piu'), ri-verifica con
	 * `get_state` o con lo stato del PTY e spedisce sotto un lock per
	 * progetto. La spedizione parte da un timer, fuori dall'effetto:
	 * `handleRunTask` scrive `terminalBusy` e `markDispatching`, cioe' proprio
	 * lo stato che l'effetto legge (`effect_update_depth_exceeded`).
	 */
	const autoDispatchFailed = new Set<string>();
	let autoDispatchEpoch = $state(0);

	function mainLaneSurface(project: Project): 'gui' | 'terminal' | undefined {
		const lane =
			project.lane.laneId === MAIN_LANE_ID ? project.lane : laneOrchestrator.laneRecord(project, MAIN_LANE_ID);
		return lane?.surface;
	}

	/**
	 * L'auto-avvio di un progetto condiviso sta acceso su una sola macchina
	 * (F20): senza questo controllo due copie con l'interruttore acceso
	 * avvierebbero lo stesso task. Vale anche per i task programmati, che
	 * senza il presidio partirebbero comunque ("la programmazione e' gia'
	 * l'azione esplicita") aggirando la regola.
	 */
	function dispatchOwnerFor(project: Project) {
		return dispatchOwner(startCopiesForProject(project));
	}

	/**
	 * Gli id con cui questa macchina si chiama: `local` e, quando il
	 * collegamento lo conosce, il suo id assoluto. La coda replicata puo'
	 * portare l'uno o l'altro (RV-F3): un task scritto prima di F17 porta
	 * `local`, uno scritto dopo l'id del collegamento.
	 */
	function hereMachineIds(): string[] {
		const own = linkStore.status.machineId;
		return own ? [LOCAL_MACHINE, own] : [LOCAL_MACHINE];
	}

	/** Il task e' assegnato a questa macchina (F17, RV-F3, S11-Q2). */
	function taskRunsHere(machineId: string | undefined, writerMachineId?: string | null): boolean {
		return runsTaskHere(machineId, hereMachineIds(), writerMachineId);
	}

	/**
	 * La macchina che scrive la coda in cui vive il task (S11-Q2): l'host per
	 * una tessera remota, questa macchina — col suo id assoluto — per una coda
	 * locale. `local` da solo non direbbe chi l'ha scritta a chi la riceve.
	 */
	function queueWriterFor(project: Project): string {
		return project.machineId ?? (linkStore.status.machineId || LOCAL_MACHINE);
	}

	/**
	 * Stessa decisione per l'avvio manuale da desktop e PWA (R-MI-13, R-REM-19).
	 *
	 * D-C1: un lavoro non assegnato avviato a mano parte sulla copia scelta
	 * per quel progetto — il selettore sotto il composer attiva la copia che
	 * si sta guardando, quindi e' quella da cui si e' cliccato. L'auto-avvio
	 * non la riceve: chi avvia la coda lo decide F20, non il selettore.
	 */
	function startDecisionFor(project: Project, task: StudioTask, options: RunTaskOptions = {}): TaskStartDecision | null {
		const preferred = options.auto ? undefined : (project.machineId ?? LOCAL_MACHINE);
		// La regola vive in `startTargets.ts`: la usano anche i chip della coda e
		// il Task Editor (R-MI-13), e non deve esistere in due copie.
		return chooseTaskStart(
			startCopiesForProject(project),
			task.machineId,
			queueWriterFor(project),
			hereMachineIds(),
			preferred
		);
	}

	function startUnavailableMessage(decision: Extract<TaskStartDecision, { kind: 'unavailable' }>): string {
		const machine = decision.name ?? decision.machineId;
		const assigned = m.l10n_lab_remote_task_other_machine({ machine });
		if (decision.unknown) return assigned;
		if (decision.incompatible) return `${assigned} · ${m.machines_error_incompatible({ machine })}`;
		return `${assigned} · ${m.machine_indicator_offline()}`;
	}

	/**
	 * Avvio su un'altra copia (S11-Q2): stesso esito dell'avvio locale, con
	 * destinazione e conferma del caso. `run_task` sul collegamento fra
	 * computer rifiuta a sua volta un task assegnato a terzi.
	 */
	async function startTaskOnCopy(
		project: Project,
		task: StudioTask,
		target: StartCopy,
		options: RunTaskOptions
	): Promise<RunTaskOutcome> {
		// La coda si legge sul percorso di quella copia, non su quello aperto qui;
		// il `writer` e' chi possiede le voci che le mandiamo (S11-Q2).
		const projectPath = target.projectPath ?? project.canonicalProjectPath ?? '';
		const writer = queueWriterFor(project);
		// La coda da mandare e' quella della tessera da cui parte l'avvio, non
		// lo specchio della copia remota (S11-Q2, R-MI-13).
		const sourcePath = project.canonicalProjectPath ?? projectPath;
		const ensured = await ensureTaskOnCopy(
			{
				read: async (machine, path) =>
					parseReplicatedQueue<StudioTask>(
						await linkStore.command<string>(machine, { kind: 'read_queue', projectPath: path })
					).tasks,
				write: async (machine, path, payload) => {
					await linkStore.command(machine, { kind: 'write_queue', projectPath: path, tasks: payload });
				},
				tasksFor: (path) => taskStore.tasksFor(path),
				removedFor: (path) => taskStore.removedFor(path)
			},
			target.machineId,
			projectPath,
			sourcePath,
			task.id,
			writer
		);
		if (!ensured) {
			// R-MI-76: il motivo dice su quale macchina il lavoro non c'e'.
			return {
				kind: 'blocked',
				reason: m.task_start_copy_missing({
					machine: target.name ?? target.machineId,
					task: taskLabel(task) || task.id
				})
			};
		}
		const destination = options.newLane === true || options.shiftKey === true || options.destination === 'new_lane'
			? 'new_lane'
			: 'auto';
		try {
			const data = await linkStore.command<RemoteDispatchOutcome | undefined>(target.machineId, {
				kind: 'run_task',
				projectId: target.projectId,
				taskId: task.id,
				destination,
				// Solo se il ramo aperto vive proprio sulla macchina che esegue.
				...(options.viewLaneId && target.machineId === project.machineId ? { viewLaneId: options.viewLaneId } : {})
			});
			if (data?.status === 'started') {
				// `follow`: il fuoco va alla copia che ora esegue il lavoro.
				if (options.follow) {
					const copy = [project, ...projectOrder.copiesOf(project)].find(
						(candidate) => (candidate.machineId ?? LOCAL_MACHINE) === target.machineId
					);
					projectStore.setActive(copy?.id ?? project.id);
				}
				// R-MI-76: il lavoro e' partito di la', e va detto qui — la
				// cassetta della coda resta muta finche' non arriva un evento
				// dell'altra macchina.
				if (!options.quiet) {
					machineAlertFeed.announce(m.task_start_remote_started({
						machine: target.name ?? target.machineId,
						lane: data.laneId === MAIN_LANE_ID
							? m.lanestrip_tab_main()
							: taskLabel(task) || m.queue_drawer_title_new_task()
					}));
				}
				return { kind: 'started', laneId: data.laneId };
			}
			if (data?.status === 'confirm') {
				// R-MI-78: la domanda vive nella snapshot dell'host; si apre da
				// sola appena arriva, col nome della macchina, e il motivo lo
				// dice anche l'avviso della coda.
				remoteConfirmations.openById(data.confirmationId);
				return {
					kind: 'needs_confirmation',
					confirmationId: data.confirmationId,
					message: m.task_start_needs_confirmation_machine({ machine: target.name ?? target.machineId })
				};
			}
			return { kind: 'failed', message: m.task_start_remote_failed({ machine: target.name ?? target.machineId }) };
		} catch (failure) {
			return {
				kind: 'failed',
				message: failure instanceof Error ? failure.message : String(failure)
			};
		}
	}

	/**
	 * Due copie con l'auto-avvio acceso (A4): capita accendendolo su una
	 * macchina mentre l'altra è spenta, perché il comando che la spegneva non
	 * arriva. Ogni macchina spegne da sé solo la propria copia, se non è quella
	 * dell'accensione più recente: tutte vedono gli stessi istanti, quindi
	 * nessuno deve aspettare un comando e non restano mai due detentori.
	 */
	$effect(() => {
		for (const project of projectStore.localProjects) {
			if (!project.autoDispatch || projectOrder.copiesOf(project).length === 0) continue;
			const owner = dispatchOwnerFor(project);
			if (owner.conflict && owner.toDisable.includes(LOCAL_MACHINE)) {
				studioLog.info('project', `auto-avvio spento qui: acceso piu' di recente su ${owner.name ?? owner.machineId}`);
				projectStore.setAutoDispatch(project.id, false);
			}
		}
	});

	function autoDispatchCandidateFor(project: Project): AutoDispatchCandidate | null {
		// Chi puo' avviare, deciso in un punto solo (`autoDispatchGate`): una
		// copia sola segue 1.10.0 (i programmati partono anche con l'auto-avvio
		// spento, TPR-016, RV-F1), con piu' copie vale F20, e la tessera di un
		// progetto che vive altrove non avvia mai nulla (RV-F5) — la coda la
		// avvia l'host, e qui c'e' solo il suo specchio: senza quel presidio lo
		// stesso task programmato partiva due volte.
		const gate = autoDispatchGate({
			remote: projectStore.isRemote(project),
			copies: projectOrder.copiesOf(project).length + 1,
			owner: dispatchOwnerFor(project)
		}, hereMachineIds());
		if (!gate.scheduled && !gate.queue) return null;
		// Task programmati (Gate R35): passano per primi, dallo stesso arbitro
		// (scheduleRunner), con il filtro della macchina scelta (RV-F3/F5).
		if (gate.scheduled) {
			const scheduled = scheduleRunner.candidateFor(project, scheduleRouteDeps);
			if (scheduled) return { projectId: project.id, ...scheduled };
		}
		if (!gate.queue || !project.autoDispatch || !project.canonicalProjectPath) return null;
		// Un task assegnato a un'altra macchina si salta, non ferma la coda
		// (RV-F3): prima ogni giro tornava lo stesso task e nulla dietro partiva.
		const next = nextAutoDispatchTask(
			taskStore.tasksFor(project.canonicalProjectPath),
			autoDispatchFailed,
			(machineId) => taskRunsHere(machineId, queueWriterFor(project))
		);
		if (!next) return null;
		const decision = decideAutoDispatch({
			lanes: laneOrchestrator.laneDispatchSnapshots(project),
			worktreeCapable: Boolean(project.canonicalProjectPath)
		});
		if (decision.kind === 'wait') return null;
		if (decision.kind === 'main') {
			// Il click manuale puo' scavalcare una domanda testuale; l'auto-run
			// aspetta invece sia la classificazione sia la decisione dell'utente.
			if (!automationGate(project.id, MAIN_LANE_ID).autoDispatchReady) return null;
		}
		return { projectId: project.id, taskId: next.id, newLane: decision.kind === 'new-lane' };
	}

	const scheduleRouteDeps = {
		route: (project: Project) =>
			decideAutoDispatch({
				lanes: laneOrchestrator.laneDispatchSnapshots(project),
				worktreeCapable: Boolean(project.canonicalProjectPath)
			}).kind,
		laneReady: (projectId: string, laneId: string) => automationGate(projectId, laneId).autoDispatchReady,
		// Un task programmato assegnato a un'altra macchina non parte qui e non
		// blocca quelli dietro (RV-F3, RV-F5). Il `local` e' quello della coda
		// locale, cioe' questa macchina (S11-Q2).
		runsHere: (machineId: string | undefined) =>
			taskRunsHere(machineId, linkStore.status.machineId || LOCAL_MACHINE)
	};
	onMount(() => scheduleRunner.start(() => projectStore.projects));
	// Solo la finestra principale invia gli avvisi, non anche la Companion.
	onMount(() => githubStore.startActionsMonitor());

	const autoDispatchArbiter = new AutoDispatchArbiter({
		now: () => Date.now(),
		setTimer: (fn, ms) => window.setTimeout(fn, ms),
		clearTimer: (handle) => window.clearTimeout(handle as number),
		stableMs: (candidate) => {
			if (candidate.newLane) return AUTO_DISPATCH_STABLE_MS;
			const project = projectStore.projects.find((p) => p.id === candidate.projectId);
			return project && mainLaneSurface(project) === 'terminal'
				? AUTO_DISPATCH_STABLE_MS_TERMINAL
				: AUTO_DISPATCH_STABLE_MS;
		},
		quietForMs: (candidate) => {
			if (candidate.newLane) return null;
			const project = projectStore.projects.find((p) => p.id === candidate.projectId);
			if (!project || mainLaneSurface(project) !== 'gui') return null;
			return registeredSessionFor(project, MAIN_LANE_ID)?.quietForMs() ?? null;
		},
		stillEligible: (candidate) => {
			const project = projectStore.projects.find((p) => p.id === candidate.projectId);
			const current = project ? autoDispatchCandidateFor(project) : null;
			return (
				current !== null &&
				current.taskId === candidate.taskId &&
				current.newLane === candidate.newLane
			);
		},
		verify: async (candidate) => {
			// Programmato: reset confermato su usage fresco; la ripresa di una
			// corsia secondaria guarda il cancello di quella corsia.
			if (!(await scheduleRunner.verify(candidate.taskId))) return false;
			const resumeLane = scheduleRunner.resumeLaneOf(candidate.taskId);
			if (resumeLane && resumeLane !== MAIN_LANE_ID) {
				return automationGate(candidate.projectId, resumeLane).autoDispatchReady;
			}
			// Una corsia nuova nasce per questo task: non c'e' nulla da sorprendere.
			if (candidate.newLane) return true;
			const project = projectStore.projects.find((p) => p.id === candidate.projectId);
			if (!project) return false;
			if (mainLaneSurface(project) === 'gui') {
				const session = registeredSessionFor(project, MAIN_LANE_ID);
				if (!session) return false;
				return (await session.verifyQuietForDispatch()).quiet;
			}
			return terminalSessionFor(project, MAIN_LANE_ID)?.isAutomationQuiet() ?? false;
		},
		dispatch: async (candidate) => {
			await handleRunTask(candidate.projectId, candidate.taskId, {
				auto: true,
				newLane: candidate.newLane,
				laneId: candidate.newLane ? undefined : MAIN_LANE_ID
			});
			const path = projectStore.projects.find((project) => project.id === candidate.projectId)?.canonicalProjectPath;
			const task = path ? taskStore.taskInProject(path, candidate.taskId) : undefined;
			// Solo i tentativi che hanno creato una corsia restano fuori
			// dall'auto-avvio: riprovarli genererebbe un secondo worktree per
			// lo stesso lavoro. Un fallimento su `Principale` non lascia
			// risorse dietro di se' e riparte dopo una pausa.
			if (candidate.newLane && task) autoDispatchFailed.add(candidate.taskId);
			return task?.status === 'queued' ? 'failed' : 'delivered';
		},
		requestResync: () => {
			autoDispatchEpoch += 1;
		}
	});

	$effect(() => {
		void autoDispatchEpoch;
		const candidates: AutoDispatchCandidate[] = [];
		for (const project of projectStore.projects) {
			// PERF-020: progetti remoti/senza cartella non possono avviare nulla;
			// con auto-avvio spento serve almeno un task programmato, e per
			// saperlo bastano struttura/stato della coda (non il testo).
			if (projectStore.isRemote(project) || !project.canonicalProjectPath) continue;
			if (!project.autoDispatch) {
				const key = normalizeProjectPath(project.canonicalProjectPath).toLowerCase();
				if (!taskStore.tasks.some((task) => task.projectPath === key && task.schedule !== undefined)) continue;
			}
			const candidate = autoDispatchCandidateFor(project);
			if (candidate) candidates.push(candidate);
		}
		const editingTaskId = comparison?.task.id ?? activeTaskEditor?.id ?? null;
		untrack(() => autoDispatchArbiter.sync(candidates, editingTaskId));
	});

	onDestroy(() => autoDispatchArbiter.dispose());

	/**
	 * Voce di ripresa: riapre la sessione fermata dal limite (se non e' gia'
	 * quella aperta nella corsia) e ci manda `/retry`. Nel terminale passa dal
	 * PTY come la spedizione (`/resume <id>`, poi `/retry`). La voce sparisce
	 * a consegna avvenuta; in caso di errore torna in coda con il motivo a vista.
	 */
	async function dispatchResumeTask(project: Project, task: StudioTask): Promise<boolean> {
		const resume = task.resume;
		if (!resume) return false;
		const lane = laneOf(project, resume.laneId ?? MAIN_LANE_ID);
		if (!lane) {
			scheduleRunner.markFailed(task.id);
			agentErrors[runtimeKey(project)] = m.schedule_resume_lane_missing();
			return false;
		}
		const key = runtimeKey(project, lane.laneId);
		terminalBusy[key] = true;
		agentErrors[key] = null;
		taskStore.markDispatching(task.id, task.projectPath);
		try {
			const isVisibleLane = projectStore.activeId === project.id && project.lane.laneId === lane.laneId;
			const surface = isVisibleLane ? project.lane.surface : lane.surface;
			if (surface === 'gui') {
				const session = agentSessionFor(project, lane);
				if (session.isOpen && session.sessionId !== resume.sessionId) await session.reopen(resume.sessionId);
				else await session.ensureOpen(resume.sessionId);
				session.dismissBlockedQuota();
				const delivery = await session.prompt('/retry');
				if (delivery === 'failed' || delivery === 'empty') {
					throw new Error(m.ui_ts_session_prompt_non_inviato_la_sessione_omp_e_f327());
				}
			} else {
				const term = terminalSessionFor(project, lane.laneId);
				if (!term) throw new Error(m.ui__page_terminale_non_pronto_6be5());
				await term.resumeSession(resume.sessionId);
				await term.sendRunCommand('/retry');
			}
			taskStore.deleteTask(task.id, task.projectPath);
			companionStore.clearAttentionRequest(project.id, lane.laneId);
			window.dispatchEvent(new CustomEvent('studio-sessions-refresh', {
				detail: { projectPath: project.canonicalProjectPath, sessionId: resume.sessionId }
			}));
			return true;
		} catch (error) {
			taskStore.rollbackDispatch(task.id, task.projectPath);
			// Niente secondo giro automatico: errore a vista, «Avvia» resta li'.
			scheduleRunner.markFailed(task.id);
			agentErrors[key] = error instanceof Error ? error.message : String(error);
			return false;
		} finally {
			terminalBusy[key] = false;
		}
	}

	/** «Aspetta il prossimo reset» dal blocco di quota (vassoio della chat o Companion). */
	function handleWaitQuotaReset(projectId: string, laneId?: string) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project?.canonicalProjectPath) return;
		const targetLaneId = laneId ?? project.lane.laneId;
		const session = registeredSessionFor(project, targetLaneId);
		if (!session) return;
		const lane = laneOf(project, targetLaneId);
		const queue = resolveQueueRoot(project, lane?.workspacePath ?? project.canonicalProjectPath);
		if (!queue.path) return;
		if (parkSessionUntilReset(session, queue.path, targetLaneId)) {
			companionStore.clearAttentionRequest(projectId, targetLaneId);
		}
	}

	/**
	 * La riga dello storico che si sta riprendendo (R-MI-88): il clic lascia un
	 * segno nella lista finche' la sessione non e' aperta, o finche' l'errore
	 * non arriva nella chat della corsia. Vuoto quando non c'e' nulla in corso.
	 */
	let pendingResumeSessionId = $state<string | null>(null);

	/**
	 * Ripresa in volo per corsia. Due riprese vicine sullo stesso processo si
	 * superano a vicenda (`reopen` fa vincere l'ultima), quindi solo l'ultima
	 * puo' dichiarare la corsia libera: se la prima spegnesse `terminalBusy`
	 * mentre la seconda sta ancora chiudendo e riaprendo, un auto-avvio
	 * lancerebbe `newSession()` sopra la chat che si sta riprendendo.
	 */
	const resumeInFlight = new Map<string, symbol>();

	/**
	 * File e anteprima aperti per sessione: si ricordano a ogni cambio dei tab
	 * della corsia mostrata, cosi' riprendendo la sessione dallo storico si
	 * riaprono. Cosa scrivere lo decide `sessionOpenItemsTracker` (RV11-13…16).
	 */
	$effect(() => {
		const proj = settledProject;
		const lane = settledLane;
		if (!proj || !lane) return;
		// Una superficie nata su una chiave nuova si vede solo dal contatore.
		void laneSurfaceStore.version;
		const shown = activeSurfaceTab(laneSurfaceStore.getLaneSurface(proj.id, lane.laneId), Boolean(lane.activeFile));
		sessionOpenItemsTracker.observe({
			projectId: proj.id,
			laneId: lane.laneId,
			scope: openItemsScope(proj.machineId ?? LOCAL_MACHINE, lane.laneId, lane.workspacePath),
			sessionId:
				(lane.surface === 'gui'
					? registeredSessionFor(proj, lane.laneId)?.sessionId
					: terminalMeta[runtimeKey(proj, lane.laneId)]?.sessionId) ?? null,
			openFiles: [...lane.openFiles],
			activeFile: lane.activeFile,
			previewFile: shown?.kind === 'preview' ? shown.filePath : null
		});
	});

	/**
	 * Riapre file e anteprima che la sessione aveva quando e' stata lasciata,
	 * accanto ai tab gia' aperti: chiuderli rischierebbe modifiche non salvate.
	 * I tab gia' aperti restano ma non entrano nel ricordo della sessione
	 * ripresa finche' l'utente non li usa (D-R3).
	 */
	function restoreSessionOpenItems(project: Project, laneId: string, sessionId: string, saved: SessionOpenItems | null) {
		const live = projectStore.projects.find((p) => p.id === project.id) ?? project;
		// I tab sono della corsia mostrata; una in secondo piano tiene i suoi.
		if (live.lane.laneId !== laneId) return;
		// Un ricordo nato su un'altra macchina, corsia o cartella ha percorsi
		// di un'altra radice: la sessione riparte senza tab (RV11-15).
		const scope = openItemsScope(live.machineId ?? LOCAL_MACHINE, laneId, live.lane.workspacePath);
		const usable = saved?.scope === scope ? saved : null;
		sessionOpenItemsTracker.beginResume(
			{ projectId: live.id, laneId, openFiles: live.lane.openFiles, activeFile: live.lane.activeFile },
			sessionId,
			usable
		);
		if (!usable) return;
		for (const file of usable.openFiles) projectStore.openFile(live.id, file);
		if (usable.activeFile) projectStore.openFile(live.id, usable.activeFile);
		if (usable.previewFile) laneSurfaceStore.setLanePreview(live.id, laneId, usable.previewFile);
		// Si lascia solo un'anteprima: design e diagramma restano davanti (RV11-14).
		else if (usable.openFiles.length > 0) {
			const state = laneSurfaceStore.getLaneSurface(live.id, laneId);
			if (state.tabs.find((tab) => tab.key === state.active)?.kind === 'preview') {
				laneSurfaceStore.activateSurface(live.id, laneId, null);
			}
		}
	}

	/**
	 * `restart`: la scelta esplicita dell'utente (storico, comando di ripresa)
	 * riavvia il processo anche se e' gia' su quella sessione, come prima di
	 * PF-S3: e' la strada per recuperare un omp bloccato. Le riprese
	 * programmatiche (spostamento, Piano) riusano il processo vivo.
	 */
	async function handleResumeSession(
		projectId: string,
		sessionId: string,
		laneId?: string,
		opts?: { restart?: boolean }
	) {
		pendingResumeSessionId = sessionId;
		trackUsage('chat_resume');
		try {
			await resumeSession(projectId, sessionId, laneId, opts);
		} finally {
			if (pendingResumeSessionId === sessionId) pendingResumeSessionId = null;
		}
	}

	async function resumeSession(
		projectId: string,
		sessionId: string,
		laneId?: string,
		opts?: { restart?: boolean }
	) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project?.canonicalProjectPath || !canAutomate(projectId)) return;
		const lane = laneOf(project, laneId ?? project.lane.laneId);
		if (!lane) return;
		const redirect = await invoke<{ machine: string; projectPath: string; sourcePath: string; targetPath: string; model: string | null } | null>('session_move_redirect', { session: sessionId }, { machine: project.machineId }).catch(() => null);
		if (redirect) {
			const machine = redirect.machine === linkStore.status.machineId ? LOCAL_MACHINE : redirect.machine;
			const name = machineName(machine);
			const target = [project, ...projectOrder.copiesOf(project)].find((copy) => (copy.machineId ?? LOCAL_MACHINE) === machine && copy.canonicalProjectPath === redirect.projectPath);
			// La chat vive sull'altro computer: la si guida da qui, senza
			// passare da una copia di sola lettura (R-MI-102). Il riquadro
			// serve solo se non risponde o se l'arrivo non era completo.
			const reachable = target && (machine === LOCAL_MACHINE || linkStore.machineFor(machine)?.online);
			const arrivedLane = target && laneOf(target, redirect.targetPath === redirect.projectPath
				? MAIN_LANE_ID
				: laneStore.lanesFor(target.id as ProjectId).find((item) => item.workspacePath === redirect.targetPath)?.laneId ?? '');
			if (target && reachable && arrivedLane && canAutomate(target.id)) {
				const session = agentSessionFor(target, arrivedLane);
				projectStore.setActive(target.id);
				await laneOrchestrator.switchLane(target.id as ProjectId, arrivedLane.laneId);
				try {
					await session.reopen(sessionId);
					if (await session.waitUntilResumed(sessionId, 180_000)) return;
				} catch (error) {
					studioLog.warn('session', `chat spostata non riaperta: ${String(error)}`);
				}
			}
			const title = m.session_move_title({ machine: name });
			try {
				const transcript = await invoke<string>('session_move_recover', { projectPath: redirect.sourcePath, session: sessionId }, { machine: project.machineId });
				// Origine e identità del trasferimento (T11-S3): sono un comando
				// locale della macchina di partenza, quindi ci sono solo se il
				// trasferimento è partito da qui; altrimenti restano vuote e la
				// destinazione ricade sul comportamento precedente.
				const manifest = await sessionMoveManifest(project.machineId, redirect.sourcePath, sessionId);
				movedChat = { machine: name, transcript, onContinue: target ? async () => {
					const row = laneStore.lanesFor(target.id as ProjectId).find((item) => item.workspacePath === redirect.targetPath);
					if (redirect.targetPath !== redirect.projectPath && !row) throw new Error(m.session_move_commit());
					const next = laneOf(target, row?.laneId ?? MAIN_LANE_ID);
					if (!next || !canAutomate(target.id)) throw new Error(m.session_move_resume_failed());
					await invoke('session_move_import', {
						projectPath: redirect.targetPath, sourcePath: redirect.sourcePath, session: sessionId, transcript,
						origin: manifest.originPath || null, transferId: manifest.transferId || null
					}, { machine });
					await agentSessionFor(target, next).reopen(sessionId, { modelOverride: redirect.model });
					projectStore.setActive(target.id);
					await laneOrchestrator.switchLane(target.id as ProjectId, next.laneId);
					movedChat = null;
				} : undefined };
			} catch (error) {
				// Nessuna finestra: il motivo resta nella chat della corsia che
				// l'utente sta guardando (COM-009).
				noteMoveOutcome(registeredSessionFor(project, lane.laneId)?.sessionKey ?? laneSessionKey(project.id, project.lane.laneId), {
					key: 'move-recover-failed',
					tone: 'error',
					title: m.move_card_block_chat_title(),
					body: moveErrorText(error)
				});
			}
			return;
		}
		const key = runtimeKey(project, lane.laneId);
		const token = Symbol(key);
		resumeInFlight.set(key, token);

		terminalBusy[key] = true;
		agentErrors[key] = null;
		try {
			// Letto prima della ripresa: da li' in poi la corsia scrive sotto la nuova sessione.
			const saved = sessionOpenItems.get(sessionId);
			if (lane.surface === 'gui') {
				// `agentSessionFor` e non `getOrCreateAgentSession`: quest'ultimo
				// avvierebbe un processo sulla sessione precedente proprio mentre
				// la stiamo chiudendo per riprenderne un'altra.
				const session = agentSessionFor(project, lane);
				const landed = await session.reopen(sessionId, { restart: opts?.restart === true });
				// Una ripresa superata da una piu' recente torna `false` senza
				// aprire nulla: i tab del suo ricordo non sono quelli della chat
				// viva, e marcarli ereditati sporcherebbe la sessione nuova.
				if (!landed) return;
				restoreSessionOpenItems(project, lane.laneId, sessionId, saved);
				window.dispatchEvent(new CustomEvent('studio-sessions-refresh', {
					detail: { projectPath: project.canonicalProjectPath, sessionId }
				}));
			} else {
				const term = terminalSessionFor(project, lane.laneId);
				if (!term) throw new Error(m.ui__page_terminale_non_pronto_6be5());
				// `resumeSession` attende la conferma di quella sessione: se ne
				// parla un'altra, la ripresa e' stata superata e i suoi tab non
				// vanno riaperti.
				const confirmed = await term.resumeSession(sessionId);
				if (confirmed.sessionId !== sessionId) return;
				restoreSessionOpenItems(project, lane.laneId, sessionId, saved);
				window.dispatchEvent(new CustomEvent('studio-sessions-refresh', {
					detail: { projectPath: project.canonicalProjectPath, sessionId }
				}));
			}
		} catch (error) {
			agentErrors[key] = error instanceof Error ? error.message : String(error);
		} finally {
			// Solo l'ultima ripresa della corsia la dichiara libera: la prima
			// puo' uscire mentre la seconda sta ancora riaprendo il processo.
			if (resumeInFlight.get(key) === token) {
				resumeInFlight.delete(key);
				terminalBusy[key] = false;
			}
		}
	}

	// Modalita' Piano (Gate R36): il passaggio di compito sulla strada
	// «nuova corsia» e il ritorno alla sessione di pianificazione sono cose del
	// guscio. La corsia nasce con il meccanismo di sempre (`createNewLane`) e
	// la vista la segue, come un task lanciato con Ctrl+clic.
	onMount(() => {
		setPlanHost({
			createLane: async (origin, { title }) => {
				const project = projectStore.projects.find((candidate) => candidate.id === origin.projectKey);
				if (!project?.canonicalProjectPath) return null;
				const created = await laneOrchestrator.createNewLane(project, {
					origin: 'manual',
					surface: 'gui',
					title,
					activate: true
				});
				const session = laneOrchestrator.getOrCreateAgentSession(project, created);
				await session.ensureOpen(null);
				await session.waitUntilReady(15000);
				await laneOrchestrator.switchLane(project.id as ProjectId, created.laneId);
				return { session, title: created.title, branch: created.branch ?? '' };
			},
			resumeSession: (origin, sessionId) => {
				void handleResumeSession(origin.projectKey, sessionId, origin.laneId ?? undefined);
			}
		});
		return () => setPlanHost({});
	});

	/**
	 * Handoff tra TERMINAL e GUI: un solo processo omp attivo per progetto.
	 * La sessione passa da una superficie all'altra con `--resume <sessionId>`
	 * in entrambi i versi: verso la GUI lo riceve `rpc_open`, verso il
	 * terminale lo riceve il PTY tramite la prop `resumeSessionId`.
	 *
	 * Chi chiama questo wrapper ha gia' scelto la superficie (scorciatoia,
	 * azione della chat, ripresa dopo un errore): la conferma con lavoro vivo
	 * appartiene allo switch della testata, che passa da
	 * `switchSurfaceFromHeader` (COM-004).
	 */
	async function switchSurface(projectId: string, target: 'terminal' | 'gui') {
		if (target === 'terminal') void loadTerminal();
		await laneOrchestrator.switchSurface(projectId, target, { confirmed: true });
	}

	/** Cambio chiesto dallo switch TERMINALE/GUI: la prima volta puo' fermarsi
	 *  in `needs_confirmation`, che il componente mostra sotto lo switch. */
	async function switchSurfaceFromHeader(
		projectId: string,
		target: 'terminal' | 'gui',
		confirmed: boolean
	): Promise<SurfaceSwitchOutcome> {
		if (target === 'terminal') void loadTerminal();
		if (!projectId) return { kind: 'skipped' };
		return await laneOrchestrator.switchSurface(projectId, target, { confirmed });
	}

	async function handleResolveQuotaBlocked(
		projectId: string,
		laneId?: string,
		targetSelector?: string,
		thinkingLevel?: string
	) {
		const project = projectStore.projects.find((p) => p.id === projectId);
		if (!project) return;
		const lane = laneOf(project, laneId ?? project.lane.laneId);
		if (!lane) return;

		// Il recupero passa dalla GUI (Decisione Q6) e l'handoff di superficie
		// agisce solo sulla corsia attiva: una corsia in background al terminale
		// va prima portata in primo piano, altrimenti si aprirebbe un secondo
		// processo omp sulla stessa sessione del PTY.
		if (lane.surface === 'terminal') {
			if (project.lane.laneId !== lane.laneId) {
				await laneOrchestrator.switchLane(project.id as ProjectId, lane.laneId);
			}
			await switchSurface(project.id, 'gui');
		}

		const session = agentSessionFor(project, laneOf(project, lane.laneId) ?? lane);
		await session.ensureOpen();
		const success = await session.applyQuotaRecovery(targetSelector, thinkingLevel);
		if (success) {
			companionStore.clearAttentionRequest(projectId, lane.laneId);
		}
	}

	function handleDismissQuotaBlocked(projectId: string, laneId?: string) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const targetLaneId = laneId ?? project?.lane.laneId;
		const session = project && targetLaneId ? registeredSessionFor(project, targetLaneId) : undefined;
		if (session) session.dismissBlockedQuota();
		companionStore.clearAttentionRequest(projectId, targetLaneId);
	}

	/**
	 * Intercettazione dei comandi slash nella chat GUI.
	 *
	 * Regola di fondo: un comando slash non deve **mai** finire in `prompt`.
	 * `omp --mode rpc-ui` non li interpreta — verificato sul binario: il
	 * comando entra nel transcript come messaggio dell'utente e l'assistente
	 * risponde vuoto. Chi non trova qui una risposta riceve un avviso, non un
	 * silenzio. Un testo che inizia per `/` ma non nomina un comando conosciuto
	 * (un percorso assoluto, per esempio) resta un prompt normale.
	 */
	async function handleNewChat(projectId: string, laneId?: string) {
		const project = projectStore.projects.find((p) => p.id === projectId);
		const lane = project ? laneOf(project, laneId ?? project.lane.laneId) : undefined;
		if (!project || !lane || lane.kind === 'lab') return;
		const session = agentSessionFor(project, lane);
		try {
			// newSession() azzera isStreaming solo localmente e non inoltra l'abort al
			// processo omp: senza questo, i token della risposta in corso finirebbero
			// dentro la chat appena creata.
			if (session.isStreaming) await session.abort();
			await session.newSession();
			trackUsage('chat_new');
		} catch (error) {
			// Su una macchina spenta o con il processo chiuso `newSession` passa da
			// `ensureOpen` e puo' rigettare con `BackendRouteError`: senza cattura
			// era una promessa rifiutata non gestita e il pulsante sembrava morto.
			agentErrors[runtimeKey(project, lane.laneId)] = routeErrorText(error);
		}
	}

	function handleGuiSlashCommand(projectId: string, laneId: string, raw: string): boolean {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		const session = project ? registeredSessionFor(project, laneId) : undefined;
		if (!project?.canonicalProjectPath || !session) return false;

		const trimmed = raw.trim();
		const [cmd, ...rest] = trimmed.split(/\s+/);
		const lowerCmd = cmd.toLowerCase();
		const argument = rest.join(' ').trim();

		// --- comandi del guscio: li serve Studio, non omp ---------------------
		if (lowerCmd === '/new' || lowerCmd === '/clear') {
			const targetLane = laneOf(project, laneId);
			if (targetLane?.kind === 'lab') {
				session.pushNotice('info', m.lane_lifecycle_lab_single_chat(), 'studio');
				return true;
			}
			void handleNewChat(projectId, laneId);
			return true;
		}
		// Sessioni e rami: instradamento puro in `slashRouter` (coperto dai test).
		const sessionAction = routeSessionSlash(trimmed);
		if (sessionAction) {
			if (laneOf(project, laneId)?.kind === 'lab') {
				session.pushNotice(
					'info',
					sessionAction.kind === 'fork' || sessionAction.kind === 'branches'
						? m.branch_lab_unavailable()
						: m.lane_lifecycle_lab_no_sessions(),
					'studio'
				);
				return true;
			}
			switch (sessionAction.kind) {
				case 'resume':
					void handleResumeSession(projectId, sessionAction.sessionId, laneId, { restart: true });
					break;
				case 'sessions':
					showHistory(project.canonicalProjectPath);
					break;
				case 'branches':
					session.branchPanelOpen = true;
					break;
				case 'fork':
					// Esito (fatto, occupato, annullato, errore) annunciato dalla sessione.
					void session.forkSession();
					break;
			}
			return true;
		}
		// Modalita' Piano (Gate R36): `/plan` e `/plan-review` di omp sono solo
		// TUI, nella chat li serve Studio con l'estensione studio-plan.
		const planAction = routePlanSlash(trimmed);
		if (planAction) {
			if (planAction.kind === 'plan-review') void session.plan.reopenReview();
			else if (planAction.kind === 'plan-on') void session.plan.enter();
			else if (planAction.kind === 'plan-off') void session.plan.exit();
			else if (planAction.argument) void session.plan.enter(planAction.argument);
			else void session.plan.toggle();
			return true;
		}
		// Domanda a margine: riquadro sopra il composer, mai un prompt al modello.
		const btwAction = routeBtwSlash(trimmed);
		if (btwAction) {
			// Con omp senza `/btw` `setOpen` lascia un avviso e il riquadro resta chiuso.
			session.btw.setOpen(true);
			if (btwAction.question && session.btw.open) void session.btw.ask(btwAction.question);
			return true;
		}
		// /loop nella chat: il composer diventa la ripetizione (variante B).
		// Instradamento puro in `loopMode.ts`; il motore e' l'estensione.
		if (lowerCmd === '/loop') {
			const action = routeLoopSlash(argument, session.loopActive);
			switch (action.kind) {
				case 'setup':
					session.openLoopSetup(action.draft);
					break;
				case 'start':
					void session.startLoopCommand(action.command);
					break;
				case 'stop':
					void session.stopLoop();
					break;
				case 'error':
					session.flashNotice('warning', action.message);
					break;
			}
			return true;
		}
		// /prewalk nella chat: lo serve Studio con la scheda sopra il composer
		// (stato, destinazione); stessa grammatica del comando di omp.
		if (lowerCmd === '/prewalk') {
			session.handlePrewalkSlash(routePrewalkSlash(argument));
			return true;
		}
		// Obiettivo (goal mode): `/guided-goal` e `/goal` in omp esistono solo nel
		// terminale; qui li serve Studio con l'intervista e l'RPC `goal`.
		const scheduled = routeScheduleSlash(trimmed);
		if (scheduled) {
			const key = session.sessionKey;
			if (scheduled.kind === 'cancel') {
				if (!session.sessionId) session.flashNotice('warning', m.schedmsg_need_session());
				else {
					const removed = scheduledMessages.cancel(session.sessionId, scheduled.target);
					session.flashNotice(
						'info',
						removed > 0 ? m.schedmsg_cancelled({ count: removed }) : m.schedmsg_cancel_missing()
					);
				}
			} else if (scheduled.kind === 'invalid') {
				scheduledMessages.open(key, {
					...emptyScheduleDraft(scheduled.text),
					mode: 'custom',
					custom: scheduled.token,
					invalid: scheduled.token
				});
			} else if (scheduled.kind === 'draft') {
				const base: ScheduleDraft = { ...emptyScheduleDraft(scheduled.text), invalid: '' };
				const when = scheduled.when;
				if (when.kind === 'reset') scheduledMessages.open(key, { ...base, mode: 'reset' });
				else if (when.kind === 'duration' && when.ms === 30 * 60_000) scheduledMessages.open(key, { ...base, mode: '30m' });
				else if (when.kind === 'duration' && when.ms === 2 * 3_600_000) scheduledMessages.open(key, { ...base, mode: '2h' });
				else if (when.kind === 'duration') scheduledMessages.open(key, { ...base, mode: 'custom', custom: scheduled.token });
				else {
					const clock = `${String(when.hour).padStart(2, '0')}:${String(when.minute).padStart(2, '0')}`;
					scheduledMessages.open(key, { ...base, mode: 'clock', clock });
				}
			} else {
				scheduledMessages.open(key);
			}
			return true;
		}
		const goalAction = routeGoalSlash(trimmed);
		if (goalAction) {
			handleGoalSlash(session, goalAction);
			return true;
		}
		if (lowerCmd === '/drop') {
			const targetLane = laneOf(project, laneId);
			if (targetLane?.kind === 'lab') {
				session.flashNotice('info', m.lane_lifecycle_lab_no_sessions());
				return true;
			}
			showHistory(project.canonicalProjectPath);
			session.flashNotice('info', m.page_slash_cmd_drop_hint());
			return true;
		}
		if (lowerCmd === '/quit' || lowerCmd === '/exit') {
			const targetLane = laneOf(project, laneId);
			if (targetLane?.kind === 'lab') {
				session.flashNotice('info', m.lane_lifecycle_lab_single_chat());
				return true;
			}
			void session.newSession();
			return true;
		}
		if (lowerCmd === '/copy') {
			const transcriptText = session.entries
				.map((entry) => {
					if (entry.kind === 'user') return `${m.l10n_state_transcript_user_label()}: ${entry.content || ''}`;
					if (entry.kind === 'assistant') {
						const text = entry.blocks
							.map((b) => (b.type === 'text' ? b.text : b.type === 'thinking' ? `[${m.l10n_state_transcript_thinking_label()}: ${b.text}]` : ''))
							.filter(Boolean)
							.join('\n');
						return `${m.l10n_state_transcript_assistant_label()}: ${text}`;
					}
					if (entry.kind === 'notice') return `[${entry.level}]: ${entry.message || ''}`;
					return '';
				})
				.filter(Boolean)
				.join('\n\n');
			if (transcriptText) {
				void navigator.clipboard.writeText(transcriptText);
				session.flashNotice('info', m.page_slash_cmd_copy_success());
			} else {
				session.flashNotice('warning', m.page_slash_cmd_copy_empty());
			}
			return true;
		}
		if (lowerCmd === '/login' || lowerCmd === '/logout') {
			modelSettingsStore.openModal('providers', argument || undefined);
			return true;
		}
		if (lowerCmd === '/switch') {
			pickerOpen = true;
			return true;
		}
		if (lowerCmd === '/git' || lowerCmd === '/branch') {
			leftSection = 'git';
			return true;
		}
		if (lowerCmd === '/design') {
			openDesign(argument.trim() || null);
			return true;
		}
		if (lowerCmd === '/settings' || lowerCmd === '/setup' || lowerCmd === '/models') {
			modelSettingsStore.openModal('roles');
			return true;
		}
		if (lowerCmd === '/doctor') {
			settingsStore.openSection('doctor');
			return true;
		}
		if (lowerCmd === '/usage' || lowerCmd === '/quota') {
			if (lowerCmd === '/usage' && /^reset\s+\S+/i.test(argument)) {
				window.setTimeout(() => void quotaStore.refresh(true), 1500);
				return false;
			}
			if (argument.toLowerCase() === 'reset') {
				void quotaStore.refresh(true);
			}
			usageOpen = true;
			return true;
		}
		if (lowerCmd === '/changelog' || lowerCmd === '/whatsnew') {
			const showFull = argument.toLowerCase() === 'full';
			updateCenter.showNews('omp', showFull);
			return true;
		}
		if (lowerCmd === '/terminal') {
			void switchSurface(projectId, 'terminal');
			return true;
		}
		if (lowerCmd === '/help') {
			session.pushNotice('info', guiHelpText(session), 'studio');
			return true;
		}

		// --- comandi con una RPC corrispondente -------------------------------
		if (lowerCmd === '/compact') {
			void session.requestCompact(argument);
			return true;
		}
		if (lowerCmd === '/handoff') {
			void session.handoff(argument || undefined);
			return true;
		}
		if (lowerCmd === '/handoff-local') {
			void session.handoffLocal();
			return true;
		}
		if (lowerCmd === '/thinking' || lowerCmd === '/reasoning') {
			const level = argument.toLowerCase();
			if (!THINKING_LEVELS.includes(level as ThinkingLevel)) {
				session.flashNotice('warning', m.page_slash_cmd_thinking_levels({ levels: THINKING_LEVELS.join(', ') }));
				return true;
			}
			void runSessionCommand(session, m.page_slash_cmd_thinking_set({ level: level }), {
				type: 'set_thinking_level',
				level: level as ThinkingLevel
			});
			return true;
		}
		if (lowerCmd === '/role' || lowerCmd === '/roles') {
			if (!argument) {
				modelSettingsStore.openModal('roles');
				return true;
			}
			const arg = argument.trim().toLowerCase();
			void (async () => {
				try {
					const result = await applyRoleToSession(session, arg, {
						ensureLoaded: () => modelSettingsStore.ensureMachineModels(session.machineId),
						getModelConfig: () => modelSettingsStore.configFor(session.machineId, session.cwd),
						getKnownSelectors: () => modelSettingsStore.knownSelectorsFor(session.machineId)
					});
					session.flashNotice(
						'info',
						m.page_slash_cmd_active_role({
							role: result.role,
							model: session.model?.name || result.modelId
						})
					);
				} catch (err) {
					// Stessi messaggi localizzati di prima dell'estrazione: il motivo arriva tipizzato.
					if (err instanceof RoleApplyError) {
						session.flashNotice(
							'warning',
							err.reason === 'no_configured_roles'
								? m.page_slash_cmd_no_configured_roles()
								: m.page_slash_cmd_unconfigured_role({ role: err.role })
						);
						return;
					}
					session.flashNotice(
						'warning',
						m.l10n_state_role_apply_failed({
							role: arg,
							error: err instanceof Error ? err.message : String(err)
						})
					);
				}
			})();
			return true;
		}
		if (lowerCmd === '/model') {
			if (!argument) {
				modelSettingsStore.openPicker();
				return true;
			}
			if (argument.toLowerCase() === 'next' || argument.toLowerCase() === 'cycle') {
				void (async () => {
					await modelSettingsStore.ensureConfigAndCatalog();
					const cfg = modelSettingsStore.config || modelSettingsStore.draftConfig;
					const rolesMap = cfg?.modelRoles || {};
					const cycleOrder = cfg?.cycleOrder && cfg.cycleOrder.length > 0 ? cfg.cycleOrder : Object.keys(rolesMap);
					const configured = cycleOrder.filter(r => Boolean(rolesMap[r]));
					if (configured.length > 0) {
						const curId = session.model?.id || '';
						const curProvider = session.model?.provider || '';
						let curIdx = -1;
						for (let i = 0; i < configured.length; i++) {
							const raw = (rolesMap[configured[i]] || '').split(':')[0];
							if (raw === curId || raw === `${curProvider}/${curId}` || raw.endsWith(`/${curId}`)) {
								curIdx = i;
								break;
							}
						}
						const nextRole = configured[(curIdx + 1) % configured.length];
						const full = rolesMap[nextRole];
						const [rawSelector, thinking] = full.split(':');
						const [prov, mId] = rawSelector.includes('/') ? rawSelector.split('/') : ['', rawSelector];
						await session.client.send({ type: 'set_model', provider: prov || session.model?.provider || '', modelId: mId });
						if (thinking && thinking !== 'auto') {
							await session.client.send({ type: 'set_thinking_level', level: thinking as any });
						}
						await session.refreshState();
						session.flashNotice('info', m.page_slash_cmd_active_role({ role: nextRole, model: session.model?.name || mId }));
					} else {
						await session.client.send({ type: 'cycle_model' });
						await session.refreshState();
						const current = session.model?.name || session.model?.id || 'default';
						session.flashNotice('info', m.page_slash_cmd_active_model({ model: current }));
					}
				})();
				return true;
			}
			session.flashNotice('info', m.page_slash_cmd_model_hint());
			return true;
		}
		if (lowerCmd === '/name' || lowerCmd === '/rename') {
			if (!argument) {
				session.flashNotice('warning', m.page_slash_cmd_name_usage());
				return true;
			}
			void runSessionCommand(session, m.page_slash_cmd_name_set({ name: argument }), {
				type: 'set_session_name',
				name: argument
			});
			return true;
		}
		if (lowerCmd === '/cost' || lowerCmd === '/stats' || lowerCmd === '/status') {
			void reportSessionStats(session);
			return true;
		}

		// --- Tutti gli altri comandi slash -------------------------------------
		// Qualsiasi altro comando slash (skill, template, prompt, modalita'
		// /plan, /vibe, /goal, /loop, comandi builtin come /fast, /security,
		// /todo, /mcp, /jobs, /dirs, /plugins, ecc.) viene inoltrato
		// direttamente a omp via RPC prompt: omp lo esegue ed emette l'output
		// corrispondente (command_output/notice) oppure attiva l'agente.
		return false;
	}

	const THINKING_LEVELS: ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

	/** Manda una RPC e riporta l'esito sopra il composer, buono o cattivo. */
	async function runSessionCommand(session: AgentSession, done: string, command: RpcCommand) {
		try {
			await session.client.send(command);
			await session.refreshState();
			session.flashNotice('info', done);
		} catch (error) {
			session.flashNotice(
				'error',
				m.page_slash_cmd_command_failed({ error: error instanceof Error ? error.message : String(error) })
			);
		}
	}

	async function reportSessionStats(session: AgentSession) {
		try {
			const stats = await session.client.send<Record<string, unknown>>({ type: 'get_session_stats' });
			const cost = typeof stats?.cost === 'number' ? `$${stats.cost.toFixed(4)}` : m.page_slash_cmd_cost_unavailable();
			const messages = typeof stats?.totalMessages === 'number' ? stats.totalMessages : '?';
			const tools = typeof stats?.toolCalls === 'number' ? stats.toolCalls : '?';
			session.pushNotice(
				'info',
				m.page_slash_cmd_stats_summary({ session: session.sessionName ?? session.sessionId ?? '', messages: messages, tools: tools, cost: cost }),
				'studio'
			);
		} catch (error) {
			session.flashNotice(
				'error',
				m.page_slash_cmd_stats_unavailable({ error: error instanceof Error ? error.message : String(error) })
			);
		}
	}

	function handleGoalSlash(session: AgentSession, action: GoalSlashAction) {
		const goal = session.goal?.goal ?? null;
		switch (action.kind) {
			case 'interview':
				session.startGuidedGoal(action.idea);
				return;
			case 'default':
			case 'show':
				if (goal) {
					session.flashNotice('info', m.goal_slash_status({ status: goal.status, title: goalTitle(goal.objective) }));
				} else if (action.kind === 'default') {
					session.startGuidedGoal('');
				} else {
					session.flashNotice('info', m.goal_slash_none());
				}
				return;
			case 'create':
				if (goal && goal.status !== 'complete' && goal.status !== 'dropped') {
					if (action.replace) void session.changeGoal('set', action.objective);
					else session.flashNotice('warning', m.guided_goal_already_active());
					return;
				}
				void session.createGoal(action.objective).then((created) => {
					if (created) session.flashNotice('info', m.goal_slash_created());
				});
				return;
			case 'pause':
			case 'resume':
			case 'drop':
				if (!goal) {
					session.flashNotice('info', m.goal_slash_none());
					return;
				}
				void session.setGoalOp(action.kind);
				return;
			case 'budget':
				void session.changeGoal('budget', action.argument);
				return;
			case 'usage':
				session.flashNotice('info', m.commands_goal_desc());
				return;
		}
	}

	function guiHelpText(session: AgentSession): string {
		const lines = [
			m.page_gui_help_title(),
			m.ui__page_new_clear_avvia_una_nuova_sessione_f67b(),
			m.ui__page_resume_id_riprende_una_sessione_o_apre_97fd(),
			m.page_gui_help_fork(),
			m.page_gui_help_tree(),
			m.page_gui_help_plan(),
			m.page_gui_help_btw(),
			m.page_gui_help_goal(),
			m.page_gui_help_compact(),
			m.ui__page_handoff_istruzioni_passa_il_testimone_a_una_1f1b(),
			m.page_gui_help_handoff_local(),
			'/thinking <off|minimal|low|medium|high|xhigh|max>',
			m.ui__page_model_next_apre_le_impostazioni_modelli_o_70f9(),
			m.ui__page_name_titolo_rinomina_la_sessione_0a14(),
			m.ui__page_cost_stats_status_riepilogo_della_sessione_9df5(),
			m.page_gui_help_panels(),
			'',
			m.page_gui_help_shortcuts_title(),
			m.ui__page_alt_p_cambia_modello_rapido_ctrl_p_66d1(),
			m.page_gui_help_thinking_keys(),
			m.ui__page_alt_invio_invia_con_la_modalita_alternativa_4b23(),
			m.ui__page_alt_c_interrompi_cancella_alt_e_fuoco_0496()
		];
		if (session.availableCommands.length > 0) {
			lines.push('', m.page_gui_help_more_commands({ count: session.availableCommands.length }));
		}
		return lines.join('\n');
	}

	/** Il processo omp muore con la scheda: senza questo resta orfano. */
	function disposeAgentSession(projectId: string) {
		void sessionRegistry.disposeProjectSessions(projectId);
	}

	onMount(() => {
		const stopOmpSync = ompSync.start();
		// Percorsi dei progetti locali ancora aperti: serve a fermare i watcher
		// della coda dei progetti chiusi (S8-16).
		const openTaskProjectPaths = () =>
			projectStore.localProjects
				.filter((project) => !project.external && project.canonicalProjectPath)
				.map((project) => project.canonicalProjectPath!);
		const onProjectClosed = (event: Event) => {
			const detail = (event as CustomEvent<{ projectId?: string; machineId?: string; paths?: string[] }>).detail;
			const projectId = detail?.projectId;
			if (!projectId) return;
			// L'annuncio arriva dopo che il progetto e' uscito dall'elenco:
			// per questo i percorsi arrivano nell'evento e si uniscono alle
			// corsie worktree ancora caricate (EditorShell-08).
			const machine = detail?.machineId ?? LOCAL_MACHINE;
			const roots = new Set<string>(detail?.paths ?? []);
			for (const lane of laneStore.lanesFor(projectId as ProjectId)) {
				if (lane.workspacePath) roots.add(lane.workspacePath);
			}
			// Il progetto puo' chiudersi anche senza l'utente davanti (telefono,
			// client esterno, copia remota scollegata): i file non salvati si
			// scartano solo se li ha scartati lui, altrimenti restano recuperabili.
			const discard = discardUnsavedOnClose === projectId;
			if (discard) discardUnsavedOnClose = null;
			for (const root of roots) {
				if (!discard && getDirtyFilesForProject(root, machine).length > 0) continue;
				unregisterProjectDirty(root, machine);
				disposeWorkspaceCache(machine, root);
			}
			// La chiusura non deve aspettare il timer dei runtime della Companion.
			companionStore.broadcastState();
			disposeAgentSession(projectId);
			closePreviews(projectId);
			void laneStore.removeDraftLanes(projectId as ProjectId).catch(() => undefined);
			// Un progetto chiuso non ha piu' una coda da seguire (S8-16): il
			// percorso non e' nell'evento, quindi si allinea dai percorsi aperti.
			void taskStore.syncWatchedProjects(openTaskProjectPaths());
		};
		// «Confronta» della striscia sulle copie divergenti (R-MI-22): apre Git.
		const onShowGit = () => { leftSection = 'git'; };
		const onInterrupted = (event: Event) => {
			const { projectId, laneId, sessionId } = (event as CustomEvent<{
				projectId: string; laneId: string; sessionId: string;
			}>).detail;
			const active = projectStore.activeProject;
			if (active?.id !== projectId || active.lane.laneId !== laneId || pendingResumeSessionId) return;
			void handleResumeSession(projectId, sessionId, laneId, { restart: true });
		};
		window.addEventListener('studio-resume-interrupted', onInterrupted);
		window.addEventListener('studio-project-closed', onProjectClosed);
		window.addEventListener('studio-show-git', onShowGit);
		return () => {
			stopOmpSync();
			window.removeEventListener('studio-project-closed', onProjectClosed);
			window.removeEventListener('studio-show-git', onShowGit);
			window.removeEventListener('studio-resume-interrupted', onInterrupted);
		};
	});

	onDestroy(() => {
		void sessionRegistry.clearAll();
	});

	let closeConfirmModalState = $state<{
		open: boolean;
		project?: ProjectCloseTarget;
	}>({ open: false });
	/** Progetto di cui l'utente ha appena accettato di perdere i file non salvati. */
	let discardUnsavedOnClose: string | null = null;
	/** Chiusura in attesa di conferma perche' il progetto ha file non salvati. */
	let pendingCloseUnsaved = $state<{
		id: string;
		automationReviewed: boolean;
		count: number;
	} | null>(null);

	/**
	 * Uscita da Studio: il task rimasto in spedizione torna in coda e le
	 * scritture ritardate vengono svuotate subito. Un task consegnato non
	 * torna in coda: la sua sessione esiste e si riprende dallo storico.
	 *
	 * Nessuna domanda all'utente: le code vivono in `.omp/tasks.json` dentro
	 * ogni progetto, quindi chiudere l'app non perde nulla. "Conservo o scarto
	 * la coda?" ha senso solo chiudendo un singolo progetto, che sparisce dalla
	 * barra e porta via la coda dalla vista.
	 */
	async function persistWorkBeforeQuit() {
		// PERF-020: Cmd+Q arriva da exit-requested senza onCloseRequested; il
		// testo in sospeso dell'editor dev'essere nel task prima dei salvataggi.
		taskStore.flushEditorDrafts();
		for (const p of projectStore.projects) {
			if (!p.canonicalProjectPath) continue;
			// Specchio di un progetto che vive su un'altra macchina (RV-F7): qui
			// non c'e' un file da scrivere, e `resetDispatchingTasks` passerebbe
			// da `write_queue` — una rete per progetto, attesa una alla volta.
			// Con l'host che non risponde l'uscita restava appesa; le modifiche
			// non inviate sono gia' in `saveGlobal` (R-MI-15).
			if (projectStore.isRemote(p)) continue;
			try {
				await taskStore.resetDispatchingTasks(p.canonicalProjectPath);
			} catch (error) {
				console.error(
					'Salvataggio della coda in uscita fallito:',
					p.canonicalProjectPath,
					error
				);
			}
		}
		// Il salvataggio dei progetti e' ritardato di 500 ms e `beforeunload`
		// non attende promesse: senza questa attesa l'ultima modifica (layout,
		// progetto attivo, tessera chiusa) poteva perdersi alla chiusura.
		// Stessa cosa per impostazioni e tombe dei task, il cui salvataggio e'
		// ritardato di 250 ms: uscendo prima del timer la modifica non era mai
		// stata scritta su disco (S7-01, S7-02).
		await Promise.allSettled([
			projectStore.flushSave(),
			laneStore.flush(),
			settingsStore.flush(),
			taskStore.flushGlobal(),
			flushCachedHosts()
		]);
	}

	function projectDirtyFileCount(project: (typeof projectStore.projects)[number]): number {
		const machine = project.machineId ?? LOCAL_MACHINE;
		const roots = new Set<string>();
		if (project.canonicalProjectPath) roots.add(project.canonicalProjectPath);
		if (project.lane.workspacePath) roots.add(project.lane.workspacePath);
		for (const lane of laneStore.lanesFor(project.id)) {
			if (lane.workspacePath) roots.add(lane.workspacePath);
		}
		const files = new Set<string>();
		for (const root of roots) {
			for (const file of getDirtyFilesForProject(root, machine)) files.add(`${root}\u0000${file}`);
		}
		return files.size;
	}

	function handleRequestCloseProject(projectId: string, automationReviewed = false, dirtyReviewed = false) {
		const project = projectStore.projects.find((p) => p.id === projectId);
		if (!project) return;
		// Chiudere la tessera di un progetto remoto non ferma l'automazione,
		// che vive di la': nessuna conferma da chiedere ne' prenotazione da
		// leggere sul disco di questa.
		if (!automationReviewed && !projectStore.isRemote(project) && project.canonicalProjectPath
			&& automationsStore.activeRunsFor(project.canonicalProjectPath).length > 0) {
			pendingAutomationClose = {
				id: project.id, name: project.label?.trim() || project.name, path: project.canonicalProjectPath
			};
			return;
		}
		// Le modifiche non salvate non spariscono in silenzio: si chiede una
		// scelta esplicita, poi il flusso di chiusura di sempre decide su coda
		// e agente al lavoro (EXT-014, EditorShell-08).
		// Vale anche per una copia remota: il buffer vive in questa finestra.
		discardUnsavedOnClose = dirtyReviewed ? project.id : null;
		if (!dirtyReviewed) {
			const count = projectDirtyFileCount(project);
			if (count > 0) {
				pendingCloseUnsaved = { id: project.id, automationReviewed, count };
				return;
			}
		}
		// Un task in spedizione non e' ancora una sessione: conta come lavoro
		// in coda, altrimenti la chiusura lo porta via senza chiedere nulla.
		const queuedCount = project.canonicalProjectPath
			? taskStore.pendingCountFor(project.canonicalProjectPath)
			: 0;
		// Chiudere la tessera di un progetto remoto non ferma il suo agente,
		// che vive sull'altra macchina: nessuna conferma da chiedere.
		const isWorking = !projectStore.isRemote(project) &&
			(project.lane.agentState === 'working' || Boolean(terminalBusy[runtimeKey(project)]));

		if (queuedCount === 0 && !isWorking) {
			projectStore.closeProject(projectId);
			return;
		}

		if (!isWorking && settingsStore.general.closeWithQueuedTasks === 'keep') {
			projectStore.closeProject(projectId);
			return;
		}

		if (!isWorking && settingsStore.general.closeWithQueuedTasks === 'discard') {
			// Prima si svuota la coda, poi si chiude (RV-F8): al contrario
			// `closeProject` annunciava la chiusura, il watcher veniva fermato, e
			// `clearProject` → `loadProject` lo riavviava per un progetto che non
			// c'era piu' (S8-16 annullato per quel percorso).
			void discardQueueAndClose(project);
			return;
		}

		closeConfirmModalState = {
			open: true,
			project: {
				id: project.id,
				name: project.label?.trim() || project.name || m.page_project_fallback_name(),
				path: project.canonicalProjectPath ?? '',
				queuedCount,
				isWorking
			}
		};
	}

	async function handleConfirmKeepClose() {
		const target = closeConfirmModalState.project;
		if (!target) return;
		// La coda di un'altra macchina la tiene lei: attenderla bloccherebbe la chiusura.
		const closing = projectStore.projects.find((project) => project.id === target.id);
		if (target.path && !(closing && projectStore.isRemote(closing))) {
			await taskStore.resetDispatchingTasks(target.path);
		}
		projectStore.closeProject(target.id);
		closeConfirmModalState = { open: false };
	}

	/**
	 * «Chiudi e scarta la coda»: la coda si svuota **prima** della chiusura
	 * (RV-F8). `clearProject` legge il file se non e' idratato, e la lettura
	 * avvia il watcher: chiudendo prima, il watcher tornava vivo su un progetto
	 * appena uscito dalla barra (S8-16).
	 */
	async function discardQueueAndClose(target: { id: string; canonicalProjectPath: string | null }) {
		if (target.canonicalProjectPath) await taskStore.clearProject(target.canonicalProjectPath);
		projectStore.closeProject(target.id);
	}

	async function handleConfirmDiscardClose() {
		const target = closeConfirmModalState.project;
		if (!target) return;
		closeConfirmModalState = { open: false };
		await discardQueueAndClose({ id: target.id, canonicalProjectPath: target.path || null });
	}

	function handleCancelCloseModal() {
		discardUnsavedOnClose = null;
		closeConfirmModalState = { open: false };
	}

	function handleConfirmCloseUnsaved() {
		const target = pendingCloseUnsaved;
		if (!target) return;
		pendingCloseUnsaved = null;
		handleRequestCloseProject(target.id, target.automationReviewed, true);
	}

	function handleCancelCloseUnsaved() {
		pendingCloseUnsaved = null;
	}

	onMount(() => {
		let unlistenClose: (() => void) | undefined;
		if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
			const appWindow = getCurrentWindow();
			// La chiusura passa dal criterio nativo; la webview non deve distruggersi dopo hide().
			void appWindow.onCloseRequested(async (event) => {
				event.preventDefault();
				await presenceStore.handleCloseRequest();
			}).then((unlisten) => {
				unlistenClose = unlisten;
			});
		}
		return () => {
			unlistenClose?.();
		};
	});

	function handleGitPanelDiff(
		filePath: string,
		mode: EditorDiffRequest['mode'],
		hash?: string,
		opts?: BranchDiffOpenOptions,
		from: 'git' | 'chat' = 'git'
	) {
		if (!projectStore.activeId) return;
		trackUsage('git_diff', { detail: from });
		projectStore.openFile(projectStore.activeId, filePath);
		showFileTab();
		editorDiffRequest = {
			filePath,
			mode,
			hash,
			baseRev: opts?.baseRev ?? null,
			tipRev: opts?.tipRev ?? null,
			oldPath: opts?.oldPath ?? null,
			deleted: opts?.deleted ?? false,
			id: ++editorDiffRequestId
		};
	}


	let terminalOpenRequest = $state<{
		projectId: string;
		filePath: string;
		line: number | null;
		id: number;
	} | null>(null);
	let terminalOpenRequestId = 0;

	async function handleTerminalOpenFile(
		projectId: string,
		filePath: string,
		line: number | null,
		origin: 'terminal' | 'chat_agent' | 'chat_user' | 'panel'
	) {
		trackUsage('file_open', { detail: origin });
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		let targetPath = filePath;
		let targetLine = line;

		const proj = projectStore.projects.find((p) => p.id === projectId);
		let resolved = false;
		if (proj?.lane.workspacePath) {
			try {
				const res: { rel_path: string; line: number | null } | null = await invoke('resolve_project_file', {
					projectPath: proj.lane.workspacePath,
					candidate: filePath
				});
				if (res?.rel_path) {
					targetPath = res.rel_path;
					if (res.line !== null && targetLine === null) {
						targetLine = res.line;
					}
					resolved = true;
				}
			} catch {
				// In caso di errore IPC o disconnessione, mantieni filePath grezzo come fallback
			}
		}

		if (!resolved) {
			const isAbsolute = filePath.startsWith('/') || filePath.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(filePath);
			if (isAbsolute) {
				const cleanPath = filePath.replace(/:\d+(?::\d+)?$/, '');
				await openPaths([cleanPath]);
				// openPaths puo' attivare un altro progetto: si libera il centro di quello.
				showFileTab();
				return;
			}
		}

		projectStore.openFile(projectId, targetPath);
		// Anteprima, browser o lavagna coprono l'editor: senza toglierli il file
		// si apre in una scheda invisibile e il clic sul badge sembra non fare nulla.
		showFileTab();
		if (projectStore.activeProject?.lane.kind === 'lab') {
			labCenterView = 'editor';
		}
		terminalOpenRequest = {
			projectId,
			filePath: targetPath,
			line: targetLine,
			id: ++terminalOpenRequestId
		};
	}

	/**
	 * Badge `+N −M` del piè di turno: apre il diff con HEAD del file, lo stesso
	 * del pannello Git. Il percorso arriva dalla card del tool (relativo o
	 * assoluto) e si risolve come i link del terminale.
	 */
	async function handleChatOpenDiff(projectId: string, filePath: string) {
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		let targetPath = filePath;
		const proj = projectStore.projects.find((p) => p.id === projectId);
		if (proj?.lane.workspacePath) {
			try {
				const res: { rel_path: string; line: number | null } | null = await invoke('resolve_project_file', {
					projectPath: proj.lane.workspacePath,
					candidate: filePath
				});
				if (res?.rel_path) targetPath = res.rel_path;
			} catch {
				// Senza risoluzione si prova con il percorso grezzo, come per i link.
			}
		}
		handleGitPanelDiff(targetPath, 'working', undefined, undefined, 'chat');
	}
	function handleChatOpenDiagram(projectId: string, laneId: string, diagram: { title?: string; mermaid: string; origin?: string | null }) {
		if (projectStore.activeId !== projectId) projectStore.setActive(projectId);
		trackUsage('diagram_open');
		const proj = projectStore.projects.find((p) => p.id === projectId);
		const targetLane = proj ? laneOrchestrator.getMountedLanes(proj).find((l) => l.laneId === laneId) : null;
		const workspacePath = targetLane?.workspacePath ?? proj?.canonicalProjectPath ?? '';
		laneSurfaceStore.setLaneDiagram(projectId, laneId, {
			id: `chat-diagram-${Date.now()}`,
			title: diagram.title || 'Diagram',
			mermaid: diagram.mermaid,
			cwd: workspacePath,
			session_id: 'chat',
			lane_id: laneId,
			project_id: projectId
		}, diagram.origin ?? null);
	}


	// Chip @file nelle anteprime dei task (coda, popover di progetto): apre il
	// file nel progetto del task; handleTerminalOpenFile libera il centro.
	function openMentionedFile(projectId: string, relPath: string) {
		queueOpen = false;
		void handleTerminalOpenFile(projectId, relPath, null, 'panel');
	}

	/**
	 * Problemi del registro corsie da far vedere: prima erano solo in console.
	 * Il testo fa anche da chiave dell'avviso: un problema nuovo riappare.
	 */
	const laneStoreNotice = $derived.by(() => {
		if (laneStore.loadError) return m.lanes_store_notice_load_error({ reason: laneStore.loadError });
		if (laneStore.saveError) return m.lanes_store_notice_save_error({ reason: laneStore.saveError });
		const discarded = laneStore.loadDiscarded;
		if (!discarded) return null;
		const count = discarded.lanes + discarded.profiles;
		if (laneStore.backupError) {
			return m.lanes_store_notice_discarded_backup_failed({ count, error: laneStore.backupError });
		}
		if (laneStore.backupPath) {
			return m.lanes_store_notice_discarded_backup({ count, path: laneStore.backupPath });
		}
		return m.lanes_store_notice_discarded({ count });
	});

	// Errori del guscio: restano finche' non li si chiude o si risolvono. Una
	// chiave sparita e tornata e' un avviso nuovo, quindi si rivede.
	useNotices(() => {
		const errors: { text: string | null; onClose?: () => void }[] = [
			{ text: laneStoreNotice },
			{ text: projectStore.loadError && m.page_projects_load_error({ reason: projectStore.loadError }) },
			{ text: externalOpenState.notice, onClose: () => externalOpenState.clearNotice() },
			{
				text: settingsStore.saveError && m.page_settings_save_error({ reason: settingsStore.saveError }),
				onClose: () => (settingsStore.saveError = null)
			}
		];
		return errors.flatMap(({ text, onClose }) => text ? [{ key: text, tone: 'error' as const, text, onClose }] : []);
	});
	/** Versione e soglia minima di `omp` dal contratto: sotto la soglia l'avviso
	 *  in barra resta acceso finche' l'utente non aggiorna. */
	function applyContractVersion(status: SetupStatus) {
		if (status.ompVersion) {
			ompVersionStore.set(status.ompVersion);
		}
		ompUpdater.required = status.ompOutdated ? (status.minOmpVersion ?? null) : null;
	}

	/**
	 * Decide se (e dove) aprire il setup grafico (SET-020/021).
	 *
	 * Tre casi soli, perché la finestra è una sola:
	 * - **primo avvio** — il setup non è mai stato completato e manca qualcosa:
	 *   ingresso lungo, dal primo passo (o dal punto salvato, SET-041);
	 * - **ritorno** — il setup è già stato fatto ma un pezzo bloccante è sparito
	 *   (omp assente o rotto, nessuna credenziale, nessun modello predefinito):
	 *   si apre sul passo che manca, gli altri segnati come fatti, niente ingresso;
	 * - **niente** — i problemi non bloccanti (omp vecchio, Git Bash, database)
	 *   restano nel chip della barra e nelle notifiche.
	 */
	async function checkSetupContract() {
		try {
			// I progetti salvati arrivano dal disco in modo asincrono (S09): la
			// decisione li attende, altrimenti un utente con progetti vedrebbe
			// il setup solo perche' la lista e' ancora vuota. Stato e progresso
			// non dipendono da progetti ne' da corsie e partono insieme (PERF-020).
			const progressPromise = setupFlow.readProgress();
			const [status] = await Promise.all([
				setupFlow.readStatus(),
				projectStore.init(),
				laneStore.init()
			]);
			if (!status) return;
			applyContractVersion(status);
			// Il chip resta acceso anche per i soli avvisi non bloccanti (SET-021):
			// è lì che finiscono, non in un'apertura automatica della finestra.
			setupIncomplete = setupFlow.warnings.length > 0 || status.missing.length > 0;

			const progress: SetupProgress | null = await progressPromise;
			const blocked = setupFlow.blockingMissing.length > 0;
			// Senza file di progresso si conta come concluso chi ha già passato il
			// wizard di omp (`setupVersion` alla soglia): chi aggiorna Studio con omp
			// configurato non deve ritrovarsi il setup del primo avvio.
			const completedBefore = progress ? progress.completed : !status.wizardPending;

			if (!completedBefore && blocked) {
				// Primo avvio. Il passo salvato vale solo se è ancora coerente con
				// lo stato: un progresso fermo su Provider mentre manca omp
				// riaprirebbe la finestra su un passo che non può proseguire.
				const saved = progress?.step as SetupStepId | undefined;
				const resume = saved && SETUP_STEPS.includes(saved) && SETUP_STEPS.indexOf(saved) <= SETUP_STEPS.indexOf(setupFlow.firstMissingStep)
					? saved
					: setupFlow.firstMissingStep;
				const done = (progress?.done ?? []).filter((id): id is SetupStepId => SETUP_STEPS.includes(id as SetupStepId));
				setupFlow.openAt('first', resume, done.filter((id) => id !== resume));
				return;
			}

			if (!completedBefore && progress) {
				// Setup lasciato a metà ma ormai senza pezzi bloccanti: riparte dal
				// passo salvato (SET-041), così l'utente vede cosa resta e chiude.
				const done = progress.done.filter((id): id is SetupStepId => SETUP_STEPS.includes(id as SetupStepId));
				const saved = progress.step as SetupStepId;
				setupFlow.openAt('first', SETUP_STEPS.includes(saved) ? saved : 'summary', done.filter((id) => id !== saved));
				return;
			}

			if (!blocked) return;

			// Ritorno: si riparte dal passo che manca con gli altri già fatti.
			const done = SETUP_STEPS.filter((id) => id !== setupFlow.firstMissingStep && id !== 'summary');
			setupFlow.openAt('return', setupFlow.firstMissingStep, done);
		} catch (e) {
			console.error(m.ui__page_verifica_del_contratto_omp_545e(), e);
		}
	}

	/** Apertura dal chip della barra o dallo stato vuoto: sempre in modalità ritorno. */
	async function openSetup() {
		await loadSetupExperience();
		await setupFlow.readStatus();
		let step: SetupStepId;
		if (setupFlow.blockingMissing.length > 0) {
			step = setupFlow.firstMissingStep;
		} else if (setupFlow.warnings.length > 0) {
			// Gli avvisi non bloccanti (SET-021) si leggono e si risolvono nel
			// passo Motore: lì c'è l'aggiornamento di omp e la spiegazione degli altri.
			step = 'engine';
		} else {
			step = setupFlow.firstOpenStep;
		}
		const done = SETUP_STEPS.filter((id) => id !== step && id !== 'summary');
		setupFlow.openAt('return', step, done);
	}

	async function closeSetup() {
		// Rileggere lo stato aggiorna il chip: se manca ancora qualcosa resta
		// visibile in barra, ma la finestra non si riapre da sola — sarebbe una
		// trappola.
		const wasIncomplete = setupIncomplete;
		await refreshSetupChip();
		if (wasIncomplete) await ompVersionStore.refresh();
		// Appena finito il setup senza un progetto aperto, lo stato vuoto di
		// Studio (SET-018) mostra i repository della cartella scelta: il selettore
		// che li elenca è già quello dei progetti, quindi si apre da lì.
		if (setupFlow.progress?.completed && projectStore.projects.length === 0 && !automationWorkspaceOpen) {
			pickerOpen = true;
		}
	}

	/**
	 * Aggiorna il solo indicatore, senza decidere di aprire niente. Il chip resta
	 * acceso anche per i soli avvisi non bloccanti: è lì che finiscono (SET-021),
	 * e spegnerlo quando mancano solo quelli li nasconderebbe.
	 */
	async function refreshSetupChip() {
		const status = await setupFlow.readStatus();
		if (!status) return;
		applyContractVersion(status);
		setupIncomplete = setupFlow.warnings.length > 0 || status.missing.length > 0;
	}

	/** Un giro di inattivita' del browser; WebKit non espone requestIdleCallback. */
	function runWhenIdle(callback: () => void, timeoutMs = 250): void {
		const idle = (window as Window & {
			requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
		}).requestIdleCallback;
		if (typeof idle === 'function') {
			idle.call(window, () => callback(), { timeout: timeoutMs });
		} else {
			window.setTimeout(callback, 120);
		}
	}

	// PERF-020: la prewarm della Companion costava una seconda webview mentre
	// l'utente cominciava a usare la principale; ora parte solo dopo 4 s di
	// quiete, o subito se il puntatore va sul comando Companion.
	const COMPANION_QUIET_MS = 4000;
	let lastUserActivityAt = performance.now();
	let companionPrewarmTimer: number | null = null;
	let companionPrewarmed = false;
	let bootQueueCancelled = false;

	function prewarmCompanion(): void {
		if (companionPrewarmed) return;
		companionPrewarmed = true;
		if (companionPrewarmTimer !== null) {
			window.clearTimeout(companionPrewarmTimer);
			companionPrewarmTimer = null;
		}
		void invoke('companion_prewarm').catch(() => {});
	}

	function scheduleCompanionPrewarm(): void {
		if (companionPrewarmed || bootQueueCancelled) return;
		const quietLeft = Math.max(0, COMPANION_QUIET_MS - (performance.now() - lastUserActivityAt));
		companionPrewarmTimer = window.setTimeout(() => {
			companionPrewarmTimer = null;
			if (companionPrewarmed || bootQueueCancelled) return;
			if (performance.now() - lastUserActivityAt < COMPANION_QUIET_MS) {
				scheduleCompanionPrewarm();
				return;
			}
			prewarmCompanion();
		}, Math.max(quietLeft, 50));
	}

	/** Coda idle sequenziale: un compito per giro, nell'ordine di probabilita' d'uso. */
	function runBootIdleQueue(): void {
		const jobs: Array<() => void | Promise<unknown>> = [
			() => loadSettingsModal(),
			() => loadQueueDrawer(),
			() => loadEditor(),
			() => loadTerminal(),
			() => taskStore.loadRemainingProjects(),
			() => laneStore.reconcileRemainingProjects(),
			() => ompChangelogStore.checkStatus(),
			() => loadUpdateWindow(),
			() => loadShortcutsHelpModal(),
			() => loadSetupExperience()
		];
		const next = (index: number): void => {
			if (index >= jobs.length) {
				scheduleCompanionPrewarm();
				return;
			}
			runWhenIdle(() => {
				if (bootQueueCancelled) return;
				Promise.resolve()
					.then(() => jobs[index]())
					.catch(() => {})
					.finally(() => {
						// Il prossimo giro passa da runWhenIdle: nessun burst nello stesso tick.
						next(index + 1);
					});
			});
		};
		next(0);
	}

	/**
	 * Differisce compiti non critici all'avvio: partono quando la sessione
	 * attiva e' pronta oppure dopo ~10s (il primo dei due).
	 */
	function scheduleDeferredBootTask(task: () => void): void {
		let executed = false;
		let timeoutId: number | null = null;
		let cleanup: (() => void) | null = null;

		const run = () => {
			if (executed) return;
			executed = true;
			if (timeoutId !== null) window.clearTimeout(timeoutId);
			cleanup?.();
			task();
		};

		timeoutId = window.setTimeout(run, 10_000);
		const onReady = () => run();
		window.addEventListener('studio-active-session-ready', onReady, { once: true });
		cleanup = () => window.removeEventListener('studio-active-session-ready', onReady);
	}

	onMount(() => {
		perfMark('boot', 'app start');
		// PF-A1: "tabs painted" e' il primo fotogramma in cui la barra mostra le
		// schede (dall'istantanea, non dal disco): due rAF sono il primo giro in
		// cui il browser ha davvero dipinto.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => perfMark('boot', `tabs painted ${projectStore.projects.length}`))
		);
		let disposed = false;
		let stopHost: (() => void) | undefined;
		presenceStore.setBeforeExit(persistWorkBeforeQuit);
		void presenceStore.init();
		void startAutomationHost({
			getContext: () => automationContext,
			handleProjectRequest: handleAutomationProjectRequest,
			onOpenRun: openAutomations
		}).then((stop) => {
			if (disposed) stop();
			else stopHost = stop;
		}).catch((error) => { automationsStore.error = String(error); });
		// Non lanciamo ompVersionStore.refresh() all'avvio: checkSetupContract()
		// interroga `setup_status` che popola gia' la versione senza spawnare
		// un processo `omp --version` separato a vuoto.
		scheduleDeferredBootTask(() => {
			runBootIdleQueue();
		});

		// Un gesto dell'utente rimanda la prewarm della Companion: 4 s di quiete.
		const markUserActivity = () => {
			lastUserActivityAt = performance.now();
		};
		for (const event of ['pointerdown', 'keydown', 'wheel'] as const) {
			window.addEventListener(event, markUserActivity, { passive: true });
		}

		// Prefetch anticipato su pointerover per evitare latenza al click
		const handlePointerOver = (e: PointerEvent) => {
			const target = e.target as HTMLElement | null;
			if (target?.closest?.('.settings-chip')) {
				void loadSettingsModal();
			} else if (target?.closest?.('.queue-chip')) {
				void loadQueueDrawer();
				void taskStore.loadRemainingProjects();
			} else if (target?.closest?.('.companion-chip')) {
				prewarmCompanion();
			}
		};
		window.addEventListener('pointerover', handlePointerOver, { passive: true });
		void checkSetupContract();
		studioUpdaterStore.init();
		updateCenter.start();
		modelSettingsStore.initHealthWatch();
		backgroundJobs.init({
			getModelConfig: () => ({
				modelRoles: modelSettingsStore.config?.modelRoles,
				knownSelectors: modelSettingsStore.knownSelectors,
				catalog: modelSettingsStore.catalog
			})
		});
		return () => {
			disposed = true;
			bootQueueCancelled = true;
			if (companionPrewarmTimer !== null) {
				window.clearTimeout(companionPrewarmTimer);
				companionPrewarmTimer = null;
			}
			stopHost?.();
			presenceStore.destroy();
			automationsStore.destroy();
			window.removeEventListener('pointerover', handlePointerOver);
			for (const event of ['pointerdown', 'keydown', 'wheel'] as const) {
				window.removeEventListener(event, markUserActivity);
			}
		};
	});

	onDestroy(() => {
		if (postGenerationQuotaDebounceTimer !== null) {
			window.clearTimeout(postGenerationQuotaDebounceTimer);
			postGenerationQuotaDebounceTimer = null;
		}
		studioUpdaterStore.destroy();
		modelSettingsStore.destroyHealthWatch();
		backgroundJobs.destroy();
	});
	let columnsEl = $state<HTMLElement | null>(null);
	let columnsWidth = $state(0);
	let columnsHeight = $state(0);
	let dragging = $state(false);
	let draggingWhich = $state<SplitterAxis | null>(null);
	let stopPanelDrag: (() => void) | null = null;

	let windowWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 1200);
	let windowHeight = $state(typeof window !== 'undefined' ? window.innerHeight : 800);

	$effect(() => {
		const updateDims = () => {
			windowWidth = window.innerWidth;
			windowHeight = window.innerHeight;
		};
		updateDims();
		window.addEventListener('resize', updateDims);
		return () => window.removeEventListener('resize', updateDims);
	});

	const effectiveLayout = $derived(resolveLayout(settingsStore.general.layoutMode, windowWidth, windowHeight));
	const activeLaneKind = $derived(projectStore.activeProject?.lane.kind ?? 'git');
	const isSidebarCollapsed = $derived(
		activeLaneKind === 'lab'
			? settingsStore.general.labSidebarCollapsed
			: settingsStore.general.sidebarCollapsed
	);

	// Il branch viene dalla cache gia' aggiornata dalla topbar, senza un secondo poller.
	const geometryScope = $derived.by(() => {
		const p = projectStore.activeProject;
		if (!p) return '';
		if (p.lane.kind === 'lab') return panelScope('lab', p.lane.labPrototypeId ?? p.lane.laneId);
		const status = p.lane.workspacePath
			? githubStore.upstreamByPath[normalizeProjectPath(p.lane.workspacePath).toLowerCase()]
			: undefined;
		return panelScope('git', status?.branch ?? p.lane.branch ?? '');
	});
	const geometryOwner = $derived(JSON.stringify([projectStore.activeId, geometryScope]));
	let dragGeometry = $state.raw<PanelGeometry | null>(null);
	const geometry = $derived<PanelGeometry>(
		dragGeometry ?? projectStore.activeProject?.layout.panelGeometry?.[geometryScope] ?? {
			left: projectStore.activeProject?.layout.left ?? 260, centerRatio: 0.5, topRatio: 0.5
		}
	);
	const panelBounds = $derived(panelMetrics(
		geometry, columnsWidth || windowWidth, columnsHeight || windowHeight,
		effectiveLayout === 'vertical', isSidebarCollapsed
	));
	const leftWidth = $derived(panelBounds.left);
	const centerValue = $derived(effectiveLayout === 'vertical' ? panelBounds.top : panelBounds.center);
	const centerMin = $derived(effectiveLayout === 'vertical' ? panelBounds.topMin : panelBounds.centerMin);
	const centerMax = $derived(effectiveLayout === 'vertical' ? panelBounds.topMax : panelBounds.centerMax);

	// Solo per il progetto e la corsia su cui ci si ferma (PERF-017, PERF-020).
	$effect(() => {
		const p = settledProject;
		const lane = settledLane;
		const path = p && lane?.kind === 'git' && !p.external ? lane.workspacePath : null;
		if (path && !githubStore.wasUpstreamRefreshedRecently(path)) {
			untrack(() => { void githubStore.loadUpstreamStatus(path); });
		}
	});

	$effect(() => {
		void geometryOwner;
		untrack(() => stopPanelDrag?.());
	});

	// La scheda Git dipende dal repository vero, non dalla cache delle
	// statistiche: una cache fredda non deve far rimbalzare la colonna su File.
	const isGitAvailable = $derived.by(() => {
		const project = projectStore.activeProject;
		if (!project) return true;
		const path = project.lane.workspacePath ?? '';
		const snapshot = gitStateStore.snapshotFor(path, project.machineId ?? LOCAL_MACHINE);
		if (snapshot) return snapshot.isGit;
		// Nessuna lettura dello stato unico: vale la cache delle statistiche solo
		// se e' recente, altrimenti si aspetta invece di nascondere la scheda.
		return gitDiffStore.wasRefreshedRecently(path)
			? gitDiffStore.forPath(path).isRepo
			: true;
	});

	// Al cambio di cartella la disponibilita' Git si legge subito sul percorso
	// nuovo (corsia worktree compresa): senza, la prima schermata userebbe lo
	// stato della cartella precedente.
	let gitAvailabilityKey = '';
	$effect(() => {
		const project = settledProject;
		const lane = settledLane;
		const path = lane?.workspacePath ?? '';
		if (!project || !path) return;
		const machine = project.machineId ?? LOCAL_MACHINE;
		const key = `${machine}\u0000${path}`;
		if (gitAvailabilityKey === key) return;
		gitAvailabilityKey = key;
		if (!gitStateStore.snapshotFor(path, machine)) {
			void gitStateStore.load(path, { machine, background: true });
		}
	});

	const sidebarGitAttention = $derived.by(() => {
		const path = projectStore.activeProject?.lane.workspacePath;
		return isGitAvailable && path && pendingRestore.isCollapsed(path)
			? m.pending_restore_title()
			: undefined;
	});

	const sidebarQueuePath = $derived(activeLaneKind !== 'lab' && !projectStore.activeProject?.external
		? projectStore.activeProject?.canonicalProjectPath ?? null : null);
	const sidebarAuxiliary = $derived(leftSection === 'rules' || leftSection === 'project');

	function selectSidebar(section: SidebarSection) {
		leftSection = section;
		if (section === 'git') {
			const path = projectStore.activeProject?.lane.workspacePath;
			if (path) pendingRestore.reopen(path);
		}
	}

	function resumeFromHistory(project: Project, sessionId: string, machineId?: string) {
		// Una sessione nasce sulla macchina scelta, non necessariamente su quella del client.
		if (machineId && machineId !== (project.machineId ?? LOCAL_MACHINE)) {
			void switchToCopyMachine(project, machineId, sessionId);
		} else {
			void handleResumeSession(project.id, sessionId, undefined, { restart: true });
		}
	}

	// Lo switch della colonna destra usa la stessa primitiva delle schede di
	// sinistra (D2); la scorciatoia passa dal Tooltip, non da un `title` (D8).
	const surfaceTabs = $derived([
		{
			id: 'terminal',
			label: m.page_tabs_terminal(),
			tooltip: activeSwitching ? m.page_tabs_terminal_switching() : m.page_tabs_terminal_label(),
			disabled: activeSwitching
		},
		{
			id: 'gui',
			label: m.page_tabs_gui(),
			tooltip: activeSwitching ? m.page_tabs_terminal_switching() : m.page_tabs_gui_label(),
			disabled: activeSwitching
		}
	]);
	const activeSurface = $derived(projectStore.activeProject?.lane.surface === 'gui' ? 'gui' : 'terminal');

	// Controlli di arresto dei terminali montati: lo Stop della corsia attiva
	// vive nella testata della colonna, mai sopra la viewport (D6).
	const terminalStops = new SvelteMap<string, TerminalStopControl>();
	const activeTerminalStop = $derived(
		projectStore.activeProject && activeSurface === 'terminal'
			? terminalStops.get(laneSessionKey(projectStore.activeProject.id, projectStore.activeProject.lane.laneId))
			: undefined
	);

	$effect(() => {
		if (!sidebarQueuePath && (leftSection === 'queue' || sidebarAuxiliary)) leftSection = 'files';
	});

	// Automazioni ha una disposizione propria: l'ordine scelto dall'utente vale solo per l'officina.
	const columnOrder = $derived(automationWorkspaceOpen ? DEFAULT_COLUMN_ORDER : settingsStore.general.columnOrder);
	const sidebarOnRight = $derived(filesOnRight(columnOrder));
	const placement = $derived(panelPlacement(
		columnOrder, !automationWorkspaceOpen && effectiveLayout === 'vertical',
		leftWidth, isSidebarCollapsed ? 0 : SPLIT, centerValue
	));
	const gridColumns = $derived.by(() => {
		if (automationWorkspaceOpen) {
			return projectStore.projects.length === 0
				? '0px 0px minmax(0, 1fr) 0px 0px'
				: `0px 0px minmax(560px, 1fr) ${SPLIT}px minmax(320px, 0.8fr)`;
		}
		return placement.columns;
	});
	const gridRows = $derived(automationWorkspaceOpen ? '1fr' : placement.rows);

	function savePanelGeometry(value: PanelGeometry) {
		const p = projectStore.activeProject;
		if (!p || !projectStore.ready) return;
		// R-MI-80: le copie dello stesso progetto su piu' macchine hanno una
		// misura sola delle colonne, altrimenti cambiare macchina le sposta.
		for (const copy of [p, ...projectOrder.copiesOf(p)]) {
			projectStore.updateLayout(copy.id, (layout) => {
				layout.panelGeometry ??= {};
				layout.panelGeometry[geometryScope] = { ...value };
			});
		}
	}

	// R-MI-80: passando a un'altra copia dello stesso progetto la copia di
	// arrivo prende le misure di quella di partenza, prima del disegno; da li'
	// in poi `savePanelGeometry` le scrive su tutte. Serve per le misure salvate
	// prima, quando ogni copia aveva le sue.
	let geometrySource: Project | null = null;
	$effect.pre(() => {
		const active = projectStore.activeProject ?? null;
		untrack(() => {
			const previous = geometrySource;
			geometrySource = active;
			if (!active || !previous || previous.id === active.id || !projectStore.ready) return;
			if (!projectOrder.copiesOf(active).some((copy) => copy.id === previous.id)) return;
			const source = $state.snapshot(previous.layout);
			if (source.left === active.layout.left &&
				JSON.stringify(source.panelGeometry ?? {}) === JSON.stringify($state.snapshot(active.layout.panelGeometry) ?? {})) return;
			projectStore.updateLayout(active.id, (layout) => {
				layout.left = source.left;
				layout.panelGeometry = source.panelGeometry;
			});
		});
	});

	function setPanelSize(which: SplitterAxis, value: number) {
		savePanelGeometry(resizePanel(geometry, which, value, columnsWidth, columnsHeight,
			effectiveLayout === 'vertical', isSidebarCollapsed));
	}

	function handlePanelKey(e: KeyboardEvent, which: SplitterAxis) {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			resetSplit(which);
			return;
		}
		const value = panelKeyValue(e.key,
			which === 'left' ? leftWidth : centerValue,
			which === 'left' ? panelBounds.leftMin : centerMin,
			which === 'left' ? panelBounds.leftMax : centerMax,
			which === 'center' && effectiveLayout === 'vertical', e.shiftKey,
			(which === 'left' ? placement.filesSign : placement.editorSign) < 0);
		if (value === null) return;
		e.preventDefault();
		e.stopPropagation();
		setPanelSize(which, value);
	}

	function startDrag(e: PointerEvent, which: SplitterAxis) {
		if (!columnsEl || e.button !== 0) return;
		stopPanelDrag?.();
		const handle = e.currentTarget as HTMLElement;
		const owner = geometryOwner;
		const vertical = effectiveLayout === 'vertical';
		const start = which === 'left' ? leftWidth : centerValue;
		const sign = which === 'left' ? placement.filesSign : placement.editorSign;
		const coordinate = which === 'center' && vertical ? e.clientY : e.clientX;
		handle.focus();
		handle.setPointerCapture(e.pointerId);
		dragging = true;
		draggingWhich = which;

		// Solo l'ultima coordinata di ogni frame cambia la griglia. Le copie del
		// progetto ricevono la misura definitiva una volta sola, al rilascio.
		let frame: number | null = null;
		let value = start;
		const stillHere = () => owner === geometryOwner && vertical === (effectiveLayout === 'vertical');
		const paint = () => {
			frame = null;
			if (!stillHere()) return;
			dragGeometry = resizePanel(geometry, which, value, columnsWidth, columnsHeight, vertical, isSidebarCollapsed);
		};
		const onMove = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const next = start + sign * ((which === 'center' && vertical ? ev.clientY : ev.clientX) - coordinate);
			if (next === value) return;
			value = next;
			frame ??= requestAnimationFrame(paint);
		};
		const onUp = (ev?: PointerEvent) => {
			if (ev && ev.pointerId !== e.pointerId) return;
			if (frame !== null) {
				cancelAnimationFrame(frame);
				paint();
			}
			if (dragGeometry && stillHere()) savePanelGeometry(dragGeometry);
			dragGeometry = null;
			dragging = false;
			draggingWhich = null;
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onUp);
			handle.removeEventListener('pointercancel', onUp);
			handle.removeEventListener('lostpointercapture', onUp);
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
			stopPanelDrag = null;
		};
		stopPanelDrag = onUp;
		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onUp);
		handle.addEventListener('pointercancel', onUp);
		handle.addEventListener('lostpointercapture', onUp);
	}

	function resetSplit(which: SplitterAxis) {
		savePanelGeometry(which === 'left'
			? { ...geometry, left: 260 }
			: effectiveLayout === 'vertical'
				? { ...geometry, topRatio: 0.5 }
				: { ...geometry, centerRatio: 0.5 });
	}

	// Il resize limita soltanto la resa: non distrugge le preferenze del monitor piu' grande.
	$effect(() => {
		if (!columnsEl) return;
		const el = columnsEl;
		const measure = () => {
			columnsWidth = el.clientWidth;
			columnsHeight = el.clientHeight;
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => {
			ro.disconnect();
			stopPanelDrag?.();
		};
	});

	function cycleProject(direction: 1 | -1) {
		// Una tessera per progetto (TPR-040): le copie su altre macchine non
		// sono fermate in piu', ci si muove fra loro con Ctrl+Alt+Su/Giu.
		const normalProjects = projectOrder.unified;
		const externalProjects = projectStore.projects.filter((p) => p.external);
		const hasExternal = externalProjects.length > 0;
		const totalSlots = normalProjects.length + (hasExternal ? 1 : 0);
		if (totalSlots < 2) return;

		const isExtActive = Boolean(projectStore.activeProject?.external);
		const currentIdx = isExtActive
			? normalProjects.length
			: Math.max(0, normalProjects.findIndex((p) => p.id === projectStore.activeId));

		const nextIdx = direction === 1
			? (currentIdx + 1) % totalSlots
			: (currentIdx - 1 + totalSlots) % totalSlots;

		if (nextIdx === normalProjects.length && hasExternal) {
			const lastUsed = externalProjects.slice().sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0))[0];
			if (lastUsed) projectStore.setActive(lastUsed.id);
		} else if (normalProjects[nextIdx]) {
			projectStore.setActive(normalProjects[nextIdx].id);
		}
	}

	/** Ctrl+1…9 (Cmd su Mac): la tessera in quella posizione, 9 l'ultima (TPR-042). */
	function jumpToProject(digit: number) {
		const tiles = projectOrder.unified;
		const index = projectJumpIndex(digit, tiles.length);
		if (index === null) return;
		projectSettle.hold();
		projectStore.setActive(tiles[index].id);
	}

	/**
	 * Ctrl+Alt+Su/Giu: la copia del progetto sulla macchina in linea
	 * precedente/successiva (R-MI-25). Passa dallo stesso flusso
	 * dell'indicatore sotto il composer (R-MI-62): chat vuota subito, chat ferma
	 * spostata, turno in corso prenotato a fine turno.
	 */
	function cycleMachine(direction: 1 | -1) {
		const active = projectStore.activeProject;
		if (!active || active.external) return;
		const copies = provenance(active).copies;
		const target = nextOnlineCopy(copies, copies.findIndex((copy) => copy.project.id === active.id), direction);
		if (target) void switchCopy(active, target.project);
	}

	function shellModalOpen(): boolean {
		// Una superficie modale aperta sospende le scorciatoie di shell: prima
		// l'elenco a mano ne dimenticava otto e una scorciatoia cambiava
		// progetto sotto la finestra di revisione. La fonte vera e' il DOM
		// (top layer, stack di focusTrap, popover): l'elenco degli stati resta
		// come rete per il frame in cui il componente non e' ancora montato.
		if (anyModalSurfaceOpen()) return true;
		return settingsStore.open ||
			shortcutsModalStore.isOpen ||
			closeConfirmModalState.open ||
			pendingCloseUnsaved !== null ||
			setupFlow.open ||
			usageOpen ||
			pickerOpen ||
			queueOpen ||
			reviewingLane !== null ||
			viewingImage !== null ||
			movedChat !== null ||
			updateCenter.view !== null ||
			originPrompt !== null ||
			dispatchConfirmationsStore.concurrencyPrompt !== null ||
			dispatchConfirmationsStore.profilePrompt !== null ||
			pendingAutomationClose !== null ||
			quickOpenOpen;
	}

	/**
	 * Radice e macchina della palette rapida: i file del progetto attivo, sul
	 * disco che li contiene. Senza progetto restano solo i percorsi digitati.
	 */
	const quickOpenRoot = $derived(
		projectStore.activeProject?.lane.workspacePath ??
			projectStore.activeProject?.canonicalProjectPath ??
			''
	);
	const quickOpenMachine = $derived(projectStore.activeProject?.machineId ?? LOCAL_MACHINE);
	/** Tab aperti dal piu' recente: l'ultimo aperto e' gia' l'MRU del progetto. */
	const quickOpenRecent = $derived([...(projectStore.activeProject?.lane.openFiles ?? [])].reverse());

	/**
	 * La scelta passa dall'ingresso comune `openPaths`, che sa aprire sul
	 * progetto o creare quello esterno. Una copia remota fa eccezione: il suo
	 * file si apre per percorso relativo, perche' li' l'editor legge dal disco
	 * dell'altra macchina.
	 */
	function openQuickOpenPath(selection: { path: string; rel: string | null }): void {
		trackUsage('file_open', { detail: 'quick_open' });
		const active = projectStore.activeProject;
		if (selection.rel !== null && active && active.machineId && active.machineId !== LOCAL_MACHINE) {
			projectStore.openFile(active.id, selection.rel);
			showFileTab();
			return;
		}
		void openPaths([selection.path]);
	}

	// USO-001: progetto e rami vivi accompagnano ogni conteggio della finestra.
	$effect(() => {
		const project = projectStore.activeProject;
		const branches = new Set<string>([MAIN_LANE_ID]);
		if (project) {
			for (const lane of laneOrchestrator.getMountedLanes(project)) {
				if (lane.kind !== 'lab') branches.add(lane.laneId);
			}
		}
		setUsageContext(project?.external ? null : project?.canonicalProjectPath ?? null, branches.size);
	});

	/** Conta ogni apertura di un pannello, da qualunque comando arrivi. */
	function countOpenings(isOpen: () => boolean, feature: UsageFeature) {
		let wasOpen = false;
		$effect(() => {
			const now = isOpen();
			if (now && !wasOpen) trackUsage(feature);
			wasOpen = now;
		});
	}
	countOpenings(() => usageOpen, 'quota_open');
	countOpenings(() => pickerOpen, 'project_picker');
	countOpenings(() => quickOpenOpen, 'file_quick_open');
	countOpenings(() => queueOpen, 'queue_open');
	countOpenings(() => reviewingLane !== null, 'lane_review');
	countOpenings(() => shortcutsModalStore.isOpen, 'shortcuts_help');
	countOpenings(() => updateCenter.view !== null, 'updates_open');
	countOpenings(() => automationsStore.opened, 'automation_open');

	$effect(() => {
		if (!settingsStore.open) return;
		trackUsage('settings_open', { detail: settingsStore.section });
	});

	let countedSection: SidebarSection = 'files';
	$effect(() => {
		if (leftSection === countedSection) return;
		countedSection = leftSection;
		trackUsage('panel_sidebar', { detail: leftSection });
	});

	function handleKeydown(e: KeyboardEvent) {
		projectJumpHints.keydown(e);

		// Esc chiude il dialogo piu' esterno, dal piu' recente al piu' vecchio.
		if (e.key === 'Escape') {

			if (shortcutsModalStore.isOpen) {
				e.preventDefault();
				shortcutsModalStore.close();
				return;
			}
			return;
		}

		// Alt+H, Alt+K, F1 o Ctrl+Alt+H: guida scorciatoie globale
		if (isShortcutsHelpKey(e)) {
			e.preventDefault();
			shortcutsModalStore.toggle();
			return;
		}

		// Ctrl+Tab: progetto successivo. Ctrl+Shift+Tab: precedente (TPR-041).
		// Il tasto non scrive nulla, quindi vale anche col cursore nel composer o
		// in un campo: niente guard sui campi di testo.
		const cycle = projectCycleDirection(e);
		if (cycle !== null) {
			if (shellModalOpen()) return;
			e.preventDefault();
			// Ctrl resta premuto fra un Tab e l'altro: si assesta al rilascio.
			projectSettle.hold();
			cycleProject(cycle);
			return;
		}

		// Ctrl+1…9 (Cmd su Mac): salto alla tessera. Ctrl+cifra non scrive nulla
		// nei campi, quindi vale anche dal composer.
		const digit = projectJumpDigit(e, IS_MAC);
		if (digit !== null) {
			if (shellModalOpen()) return;
			e.preventDefault();
			jumpToProject(digit);
			return;
		}

		// Ctrl+O / Cmd+O: palette di apertura rapida (EXT-002, C-9). Nel
		// terminale resta alla TUI di omp, che lo usa per espandere l'output.
		const inTerminal = e.target instanceof Element && e.target.closest('.xterm') !== null;
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'o' && !inTerminal) {
			if (shellModalOpen()) return;
			e.preventDefault();
			quickOpenOpen = true;
			return;
		}

		if (!(e.ctrlKey || e.metaKey) || !e.altKey) return;
		// Con una superficie modale aperta il resto delle scorciatoie di shell
		// tace: Ctrl+Alt+N non deve aprire la palette sopra una finestra di
		// revisione, ne' Ctrl+Alt+T la coda sopra una conferma distruttiva.
		if (shellModalOpen()) return;
		// Su tastiere internazionali AltGr alza sia ctrlKey sia altKey: senza
		// questa guardia scrivere una parentesi graffa in un campo di testo
		// aprirebbe un pannello. Nei campi le scorciatoie del guscio tacciono.
		const target = e.target;
		if (e.key.toLowerCase() === 'k' && !e.getModifierState('AltGraph') && !e.shiftKey && !e.isComposing) {
			const project = projectStore.activeProject;
			if (project?.canonicalProjectPath && !project.external && project.lane.kind !== 'lab') {
				e.preventDefault();
				if (!e.repeat && !activeTaskEditor) openNewTask(project.canonicalProjectPath);
			}
			return;
		}
		if (
			target instanceof HTMLInputElement
			|| target instanceof HTMLTextAreaElement
			|| (target instanceof HTMLElement && target.isContentEditable)
		) {
			return;
		}

		if (e.key.toLowerCase() === 's') {
			e.preventDefault();
			projectStore.openScratchpad();
		} else if (e.key.toLowerCase() === 'n') {
			e.preventDefault();
			pickerOpen = true;
		} else if (e.key.toLowerCase() === 'u') {
			e.preventDefault();
			usageOpen = !usageOpen;
		} else if (e.key.toLowerCase() === 'm') {
			e.preventDefault();
			modelSettingsStore.openPicker();
		} else if (e.key.toLowerCase() === 'd') {
			e.preventDefault();
			settingsStore.openSection('doctor');
		} else if (e.key === ',') {
			e.preventDefault();
			settingsStore.openSection();
		} else if (e.key.toLowerCase() === 't') {
			e.preventDefault();
			queueOpen = !queueOpen;
		} else if (e.key.toLowerCase() === 'b') {
			e.preventDefault();
			settingsStore.toggleSidebar(activeLaneKind);
		} else if (e.key.toLowerCase() === 'l') {
			e.preventDefault();
			settingsStore.cycleLayoutMode();
		} else if (e.key.toLowerCase() === 'p') {
			e.preventDefault();
			void handleNewFreeDraft();
		} else if (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'r') {
			e.preventDefault();
			void companionStore.toggleCompanion();
		} else if (e.key.toLowerCase() === 'a') {
			e.preventDefault();
			if (projectStore.activeProject) {
				const next = projectStore.activeProject.lane.surface === 'gui' ? 'terminal' : 'gui';
				void switchSurface(projectStore.activeProject.id, next);
			}
		} else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			const activeProj = projectStore.activeProject;
			const secondaryLanes = activeProj
				? laneStore.lanesFor(activeProj.id as ProjectId).filter((l) => l.laneId !== MAIN_LANE_ID && l.status !== 'archived' && l.status !== 'closed')
				: [];

			if (activeProj && secondaryLanes.length > 0 && !e.shiftKey) {
				void laneOrchestrator.cycleLane(activeProj.id as ProjectId, e.key === 'ArrowRight' ? 'next' : 'prev');
				return;
			}

			// La navigazione segue l'ordine mostrato, non quello dell'array:
			// con ordinamento per priorita' o alfabetico i due divergono.
			const projects = projectOrder.list;
			const idx = projects.findIndex(p => p.id === projectStore.activeId);
			if (idx === -1 || projects.length < 2) return;
			if (e.shiftKey) {
				projectOrder.shift(projects[idx].id, e.key === 'ArrowRight' ? 1 : -1);
				return;
			}
			projectSettle.hold();
			cycleProject(e.key === 'ArrowRight' ? 1 : -1);
		} else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey) {
			e.preventDefault();
			cycleMachine(e.key === 'ArrowDown' ? 1 : -1);
		}
	}
</script>

<svelte:window
	onkeydowncapture={settleBeforeInput}
	onpointerdowncapture={settleBeforeInput}
	onkeydown={(event) => {
		restoringView = false;
		const free = !event.defaultPrevented;
		handleKeydown(event);
		// Consumato dal guscio adesso: e' una sua scorciatoia, non un tasto scritto.
		if (free && event.defaultPrevented && !event.repeat && event.key !== 'Escape') {
			trackUsage('shortcut', { detail: shortcutLabel(event) });
		}
	}}
	oninput={() => { restoringView = false; }}
	onkeyup={(event) => {
		projectJumpHints.reset();
		if (!event.ctrlKey && !event.metaKey) projectSettle.release();
	}}
	onblur={() => { projectJumpHints.reset(); projectSettle.release(); }}
	onpointerdown={() => { restoringView = false; projectJumpHints.reset(); projectSettle.release(); }}
/>

<div class="app-layout">
	{#snippet lazySurfaceError(retry: () => Promise<void>)}
		<div class="lazy-surface-error">
			<AlertBanner
				variant="error"
				title={m.surface_error_title()}
				message={m.surface_error_desc()}
				retryLabel={m.surface_error_retry()}
				onRetry={retry}
			/>
		</div>
	{/snippet}
	<TopBar
		onUsageClick={(anchor) => { usageAnchor = anchor ?? null; usageOpen = !usageOpen; }}
		onNewProject={() => pickerOpen = true}
		onSettingsClick={(section) => settingsStore.openSection(section)}
		onSetupClick={openSetup}
		onQueueClick={(anchor) => { queueAnchor = anchor ?? null; queueOpen = !queueOpen; }}

		{setupIncomplete}
		onRunTask={async (projectId, taskId, follow, newWorktree) => {
			// `quiet`: la coda del popover mostra l'esito nella sua riga di
			// stato, un avviso in piu' sarebbe lo stesso fatto detto due volte.
			const outcome = await handleRunTask(projectId, taskId, { follow, newLane: newWorktree, quiet: true, ...viewedLane(projectId) });
			if (outcome.kind === 'failed') throw new Error(outcome.message);
			if (outcome.kind === 'blocked') throw new Error(outcome.reason);
			return outcome.kind === 'started';
		}}
		onEditTask={openTaskOfProject}
		onNewTask={openNewTaskOfProject}
		canRunTask={(projectId) => viewGateFor(projectId).ready}
		runReason={(projectId) => viewGateFor(projectId).label}
		waitReason={queueWaitReason}
		onRequestCloseProject={handleRequestCloseProject}
		onReviewLane={(projectId, lane) => {
			projectStore.setActive(projectId);
			reviewingLane = lane;
		}}
		onSwitchCopy={(projectId, laneId) => enterCopy(projectId, laneId ? { laneId } : {})}
	/>
	<ProjectRelink />
	{#if projectStore.activeProject && projectStore.activeProject.canonicalProjectPath}
		<LaneStrip
			project={projectStore.activeProject}
			onReviewLane={(lane) => (reviewingLane = lane)}
			onOpenCopy={(toId, laneId) => enterCopy(toId, { laneId })}
		/>
	{/if}
	{#if SetupExperienceComponent && setupFlow.open}
		<SetupExperienceComponent onClose={closeSetup} />
	{/if}
	{#if quickOpenOpen}
		<QuickOpen
			machine={quickOpenMachine}
			projectRoot={quickOpenRoot}
			recent={quickOpenRecent}
			onOpen={(selection) => {
				quickOpenOpen = false;
				openQuickOpenPath(selection);
			}}
			onClose={() => (quickOpenOpen = false)}
		/>
	{/if}
	<UsagePopover
		open={usageOpen}
		anchor={usageAnchor}
		onClose={() => usageOpen = false}
		{guiHosts}
		onOpenSettings={(section) => settingsStore.openSection(section)}
	/>
	<ProjectPicker open={pickerOpen} onClose={() => pickerOpen = false} />
	{#if SettingsModalComponent && (settingsStore.open || settingsModalEverOpened)}
		<SettingsModalComponent />
	{/if}
	<PresenceDialogs />
	<ConfirmDialog
		open={pendingCloseUnsaved !== null}
		title={m.project_close_unsaved_title()}
		message={m.project_close_unsaved_message({ count: pendingCloseUnsaved?.count ?? 0 })}
		confirmLabel={m.project_close_unsaved_confirm()}
		tone="danger"
		onConfirm={handleConfirmCloseUnsaved}
		onCancel={handleCancelCloseUnsaved}
	/>
	<ConfirmDialog
		open={pendingAutomationClose !== null}
		title={automationText('host_close_title')}
		message={automationText('host_close_body', { project: pendingAutomationClose?.name ?? '' })}
		confirmLabel={automationText('host_close_keep')}
		secondaryLabel={automationText('host_close_stop')}
		confirmDisabled={closingAutomationProject}
		onConfirm={() => void finishAutomationProjectClose(false)}
		onSecondary={() => void finishAutomationProjectClose(true)}
		onCancel={() => { if (!closingAutomationProject) pendingAutomationClose = null; }}
	/>
	<CloseConfirmModal
		open={closeConfirmModalState.open}
		project={closeConfirmModalState.project}
		onConfirmKeep={handleConfirmKeepClose}
		onConfirmDiscard={handleConfirmDiscardClose}
		onCancel={handleCancelCloseModal}
	/>
	<LaneDispatchDialog
		open={dispatchConfirmationsStore.concurrencyPrompt !== null}
		taskTitle={dispatchConfirmationsStore.concurrencyPrompt?.taskTitle ?? ''}
		forceLaneTitle={dispatchConfirmationsStore.concurrencyPrompt?.forceLane?.title ?? ''}
		onConfirm={confirmLaneDispatch}
		onForce={dispatchConfirmationsStore.concurrencyPrompt?.forceLane ? forceLaneDispatch : undefined}
		onCancel={() => dispatchConfirmationsStore.clearConcurrency()}
	/>
	<GitPreflightDialog
		open={originPrompt !== null}
		check={originPrompt?.check ?? null}
		busy={originUpdating}
		errors={originUpdateError}
		onUpdate={() => void updateOriginAndContinue()}
		onForce={() => finishOrigin(true)}
		onCancel={() => finishOrigin(false)}
	/>
	<ExecutionGuardDialog onChoose={showExecution} />
	<LaneProfileDialog
		open={dispatchConfirmationsStore.profilePrompt !== null}
		detection={dispatchConfirmationsStore.profilePrompt?.review.detection ?? null}
		candidates={dispatchConfirmationsStore.profilePrompt?.review.pendingCandidates ?? []}
		onConfirm={(accepted) => void confirmLaneProfile(accepted)}
		onCancel={() => dispatchConfirmationsStore.clearProfile()}
	/>
	<!-- MI-5 (R-MI-78): le stesse domande quando arrivano dall'altra macchina,
	     con il suo nome. Spariscono da sole se la snapshot le ritira, cioe' se
	     qualcuno ha gia' risposto altrove. -->
	<LaneProfileDialog
		open={remoteProfileConfirmation !== null}
		machine={remoteConfirmationMachine}
		detection={null}
		candidates={remoteProfileConfirmation ? profileCandidatesOf(remoteProfileConfirmation) : []}
		onConfirm={(accepted) => void answerRemoteConfirmation({ action: 'files', accepted })}
		onCancel={() => void answerRemoteConfirmation({ action: 'cancel' })}
	/>
	{#if projectStore.activeProject}
		<LaneReviewModal
			open={reviewingLane !== null}
			lane={reviewingLane}
			project={projectStore.activeProject}
			onClose={() => (reviewingLane = null)}
			onResolveConflicts={(prompt) => void askLaneToResolveConflicts(prompt)}
		/>
	{/if}
	{#if QueueDrawerComponent && (queueOpen || queueDrawerEverOpened)}
		<QueueDrawerComponent
			open={queueOpen}
			anchor={queueAnchor}
			onClose={() => queueOpen = false}
			onRunTask={(projectId, taskId, options) => handleRunTask(projectId, taskId, { ...options, ...viewedLane(projectId) })}
			onEditTask={openTaskOfProject}
			onOpenProject={openProjectFromQueue}
			gateFor={viewGateFor}
			onOpenFile={openMentionedFile}
		/>
	{/if}

	<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
		{agentAnnouncement}
	</div>
	<!-- Toast e avvisi, tutti nello stesso mazzo. -->
	<NoticeDeck />
	{#if !activeTaskEditor}<TaskSaveNotice />{/if}
	<FreePoolNotice />
	<ModelPickerDialog session={projectStore.activeProject ? registeredSessionFor(projectStore.activeProject) : undefined} />


	{#if !projectStore.ready}
		<!-- I progetti salvati non sono ancora arrivati dal disco: `projects` e'
		     vuoto perche' non si sa niente, non perche' non ce ne siano. Qui va
		     lo sfondo del tema e nient'altro, altrimenti si vede la schermata
		     «nessun progetto» per tutta la lettura e poi sparire. -->
		<main class="empty-workspace" aria-busy="true"></main>
	{:else if projectStore.projects.length === 0 && !automationWorkspaceOpen}
		<main class="empty-workspace">
			<EmptyState
				variant="no-projects"
				setupIncomplete={setupIncomplete}
				onSetupClick={() => void openSetup()}
				primaryAction={{
					label: m.page_empty_open_project(),
					shortcut: 'Ctrl+Alt+N',
					onClick: () => pickerOpen = true
				}}
				secondaryAction={{
					label: m.page_empty_open_scratchpad(),
					shortcut: 'Ctrl+Alt+S',
					onClick: () => projectStore.openScratchpad()
				}}
				shortcuts={[
					{ key: 'Ctrl+Alt+N', label: m.page_empty_open_folder_shortcut(), action: () => pickerOpen = true },
					{ key: 'Ctrl+Alt+S', label: m.page_empty_new_chat_shortcut(), action: () => projectStore.openScratchpad() },
					{ key: 'Ctrl+Alt+P', label: m.page_empty_lab_shortcut(), action: () => void handleNewFreeDraft() },
					{ key: 'Ctrl+Alt+U', label: m.page_empty_quota_shortcut(), action: () => usageOpen = true },
					{ key: 'Ctrl+Alt+,', label: m.page_empty_settings_shortcut(), action: () => settingsStore.openSection() },
					{ key: 'Ctrl+Alt+M', label: m.page_empty_models_shortcut(), action: () => modelSettingsStore.openPicker() }
				]}
			/>
		</main>
	{:else}
	<main
		class="columns"
		class:dragging
		class:dragging-row={dragging && draggingWhich === 'center' && effectiveLayout === 'vertical'}
		class:layout-vertical={!automationWorkspaceOpen && effectiveLayout === 'vertical'}
		class:sidebar-collapsed={isSidebarCollapsed || automationWorkspaceOpen}
		class:automation-workspace={automationWorkspaceOpen}
		class:automation-no-projects={automationWorkspaceOpen && projectStore.projects.length === 0}
		class:sidebar-right={sidebarOnRight}
		bind:this={columnsEl}
		style:grid-template-columns={gridColumns}
		style:grid-template-rows={gridRows}
		ontransitionend={(e) => {
			if (e.target === columnsEl && e.propertyName === 'grid-template-columns') {
				window.dispatchEvent(new Event('resize'));
			}
		}}
	>
		<aside
			class="col-left"
			id="workspace-files-panel"
			inert={isSidebarCollapsed || automationWorkspaceOpen}
			style:--sidebar-width="{leftWidth}px"
			style:grid-column={placement.files.column}
			style:grid-row={placement.files.row}
		>
			<div class="col-left-inner">
				<div class="col-header tabs-header">
					<SidebarHeader
						section={leftSection}
						projectPath={sidebarQueuePath}
						lab={activeLaneKind === 'lab'}
						hasGit={isGitAvailable}
						attention={sidebarGitAttention}
						visible={!isSidebarCollapsed && !automationWorkspaceOpen}
						onSelect={selectSidebar}
					/>
				</div>
				<div
					class="col-content"
					class:agent-content={leftSection !== 'files' && leftSection !== 'git'}
					role={sidebarAuxiliary ? 'region' : 'tabpanel'}
					id={`sidebar-panel-${leftSection}`}
					aria-labelledby={`sidebar-tab-${leftSection}`}
					tabindex="0"
				>
					<SurfaceBoundary name="sidebar">
					{#if projectStore.activeProject && !settledProject}
						<ColumnPlaceholder kind="rows" />
					{:else if settledProject}
						{@const proj = settledProject}
						{@const lane = settledLane ?? proj.lane}
					{#key `${proj.id}:${proj.machineId ?? 'local'}`}
					<ProjectScope machine={proj.machineId}>
					{#if !lane.workspacePath}
						<div style="padding: var(--space-2); color: var(--ink-faint);">
							{m.page_scratchpad_notice()}
						</div>
					{:else if leftSection === 'files'}
						{#if proj.external}
							<ExternalFilesPanel
								project={proj}
								onFileSelect={(file: string) => {
									trackUsage('file_open', { detail: 'tree' });
									projectStore.openFile(proj.id, file);
									showFileTab();
								}}
								onPromote={() => projectStore.promoteExternal(proj.id)}
							/>
						{:else}
							{#key `${proj.id}:${lane.laneId}:${lane.workspacePath}`}
								{@const usageRoot = lane.workspacePath}
								{@const usageSearch = symbolUsages.get(usageRoot, proj.machineId)}
								{#if usageSearch}
									<UsagesPanel
										search={usageSearch}
										onOpen={(path, line) => openFileAtLine(proj.id, path, line)}
										onClose={() => symbolUsages.close(usageRoot, proj.machineId)}
									/>
								{/if}
								<!-- L'albero resta montato: chiudendo gli usi le cartelle sono come prima. -->
								<div style:display={usageSearch ? 'none' : 'contents'}>
								<FileTree
									projectPath={lane.workspacePath}
									name={proj.name}
									onFileSelect={(file: string) => {
										trackUsage('file_open', { detail: 'tree' });
										projectStore.openFile(proj.id, file);
										showFileTab();
										if (lane.kind === 'lab') {
											labCenterView = 'editor';
										}
									}}
									onFileDiff={(path: string, opts?: BranchDiffOpenOptions) =>
										handleGitPanelDiff(path, opts?.baseRev ? 'base' : 'working', undefined, opts)}
									onPathRenamed={(from: string, to: string, isDir: boolean) => projectStore.renamePath(proj.id, from, to, isDir)}
									onPathTrashed={(path: string, isDir: boolean) => projectStore.trashPath(proj.id, path, isDir)}
								/>
								</div>
							{/key}
						{/if}
					{:else if leftSection === 'git'}
						{#key `${proj.id}:${lane.laneId}:${lane.workspacePath}`}
							{@const path = proj.canonicalProjectPath ?? lane.workspacePath}
							{@const gate = queueGateFor(proj.id)}
							{#snippet history(commits: CommitInfo[])}
								{#if agentErrors[runtimeKey(proj)]}
									<div role="alert" class="history-error">{agentErrors[runtimeKey(proj)]}</div>
								{/if}
								<WorkHistory
									projectPath={path}
									{commits}
									hasGit={isGitAvailable}
									bind:view={() => taskStore.historyView(path), (view) => taskStore.setHistoryView(path, view)}
									onCommit={(hash) => { commitFocus = { hash, nonce: Date.now() }; }}
									canAutomate={gate.ready}
									automationReason={gate.label}
									currentSessionId={(lane.surface === 'gui'
										? registeredSessionFor(proj)?.sessionId : terminalMeta[runtimeKey(proj)]?.sessionId) ?? null}
									copies={sessionCopiesFor(proj)}
									pendingSessionId={pendingResumeSessionId}
									onResume={(id, machine) => resumeFromHistory(proj, id, machine)}
								/>
							{/snippet}
							{#if isGitAvailable}
								<GitPanel
									projectPath={lane.workspacePath}
									history={lane.kind === 'lab' ? undefined : history}
									onOpenWorkingDiff={(p) => handleGitPanelDiff(p, 'working')}
									onOpenCommitDiff={(p, hash) => handleGitPanelDiff(p, 'commit', hash)}
									openCommitHash={commitFocus?.hash ?? null}
									openCommitNonce={commitFocus?.nonce ?? null}
									onOpenBranchDiff={(p, opts) =>
										handleGitPanelDiff(p, opts?.baseRev ? 'base' : 'working', undefined, opts)}
								/>
							{:else if lane.kind !== 'lab'}
								{@render history([])}
							{:else}
								<div class="history-error">{m.git_no_repo()}</div>
							{/if}
						{/key}
					{:else if proj.canonicalProjectPath && sidebarQueuePath}
						<AgentPanel
							view={leftSection}
							projectId={proj.id}
							projectPath={proj.canonicalProjectPath}
							gate={viewGateFor(proj.id)}
							actionError={agentErrors[runtimeKey(proj)] ?? null}
							onCreateTask={() => openNewTask(proj.canonicalProjectPath!)}
							onRunTask={(taskId, shiftKey) => handleRunTask(proj.id, taskId, { shiftKey, ...viewedLane(proj.id) })}
							onEditTask={(taskId) => openTask(taskId, proj.canonicalProjectPath!)}
							onOpenFile={(relPath) => {
								void handleTerminalOpenFile(proj.id, relPath, null, 'panel');
								showFileTab();
							}}
							agentBusy={lane.agentState === 'working' || lane.agentState === 'attention'}
							onInitJournal={(storage) => void handleInitJournal(proj.id, storage)}
						/>
					{/if}
					</ProjectScope>
					{/key}
				{/if}
					</SurfaceBoundary>
				</div>
			</div>
		</aside>

		<div
			class="splitter splitter-left"
			role="separator"
			aria-orientation="vertical"
			aria-label={m.page_splitter_files_resize()}
			tabindex={isSidebarCollapsed ? -1 : 0}
			aria-controls="workspace-files-panel"
			aria-valuemin={Math.round(panelBounds.leftMin)}
			aria-valuemax={Math.round(panelBounds.leftMax)}
			aria-valuenow={Math.round(leftWidth)}
			aria-valuetext={`${Math.round(leftWidth)} px`}
			onkeydown={(e) => handlePanelKey(e, 'left')}
			onpointerdown={(e) => startDrag(e, 'left')}
			ondblclick={() => resetSplit('left')}
			style:grid-column={placement.filesSplit.column}
			style:grid-row={placement.filesSplit.row}
		></div>

		<section
			class="col-center"
			id="workspace-editor-panel"
			style:grid-column={placement.editor.column}
			style:grid-row={placement.editor.row}
		>
			<!-- Ogni vista porta la propria barra da 32 px al posto di questa (D7):
			     resta solo nelle corsie Lab, per lo switch Anteprima/Editor. -->
			{#if isLabLane && !automationWorkspaceOpen}
				<div class="col-header lab-header">
					<Segmented
						mode="tablist"
						tabIdPrefix="lab-view-tab-"
						panelIdPrefix="lab-view-panel-"
						ariaLabel={m.lab_lane_switch_group()}
						options={[
							{ value: 'preview', label: m.lab_lane_switch_preview() },
							{ value: 'editor', label: m.lab_lane_switch_editor() }
						]}
						value={labCenterView}
						onChange={(view) => (labCenterView = view)}
					/>
				</div>
			{/if}
			<div class="col-content fill">
				<div
					class="center-surface"
					id={isLabLane ? 'lab-view-panel-editor' : undefined}
					role={isLabLane ? 'tabpanel' : undefined}
					aria-labelledby={isLabLane ? 'lab-view-tab-editor' : undefined}
				>
				{#if automationsStore.opened}
					{#if automationsViewSurface.component}
						{@const AutomationsViewComponent = automationsViewSurface.component}
						<AutomationsViewComponent onClose={closeAutomations} onOpenSession={(id) => void openAutomationSession(id, automationsStore.machine)} />
					{:else if automationsViewSurface.failed}
						{@render lazySurfaceError(automationsViewSurface.retry)}
					{:else}
						<ColumnPlaceholder kind="editor" />
					{/if}
				{:else if automationSessionId !== null}
					<div class="automation-session">
						<div class="automation-session-header">
							<button type="button" class="ui-button ui-button-ghost" onclick={() => openAutomations(undefined, automationSessionMachine)}>
								{automationText('host_back')}
							</button>
						</div>
						<div class="automation-session-content" aria-busy={automationSessionLoading}>
							{#if automationSession}
								<Chat
									session={automationSession}
									readOnly={automationSessionReadOnly}
									onOpenFile={(path, line, mentionedBy) => {
										if (!automationSession) return;
										// Il percorso della corsia di un'altra macchina non
										// esiste qui: aprirlo creerebbe una tessera locale
										// con un percorso che su questa non c'e'.
										if (automationSessionMachine !== LOCAL_MACHINE) return;
										const id = projectStore.openProject(automationSession.cwd);
										if (id) {
											closeAutomations();
											handleTerminalOpenFile(id, path, line ?? null, mentionedBy === 'user' ? 'chat_user' : 'chat_agent');
										}
									}}
									onOpenImage={(data, mimeType) => (viewingImage = { data, mimeType })}
								/>
							{:else if automationSessionError}
								<p class="automation-session-error" role="alert">{automationSessionError}</p>
							{/if}
						</div>
					</div>
				{:else if projectStore.activeProject && !settledProject}
					<ColumnPlaceholder kind="editor" />
				{:else if settledProject}
					{@const active = settledProject}
					{@const lane = settledLane ?? active.lane}
					{#key `${active.id}:${active.machineId ?? 'local'}`}
					{#snippet localPinHeader()}
						<LocalViewPinControls projectId={active.id} laneId={lane.laneId} />
					{/snippet}
					{#snippet laneSurfaces()}
						{#each currentLaneSurface.tabs as tab (tab.key)}
							{@const shown = tab.key === activeSurfaceEntry?.key}
							{#if tab.kind !== 'design' && (shown || shownSurfaces.has(tab.key))}
								<div class="lane-surface" class:hidden={!shown} inert={!shown}>
									{#if tab.kind === 'diagram'}
										{#if diagramViewerSurface.component}
											{@const DiagramViewerComponent = diagramViewerSurface.component}
											<DiagramViewerComponent
												projectPath={lane.workspacePath ?? ''}
												initialDiagram={tab.payload}
												lastValid={tab.lastValid}
												onValid={(payload) => laneSurfaceStore.markDiagramValid(active.id, lane.laneId, payload)}
												laneId={lane.laneId}
												projectId={active.id}
												origin={tab.origin}
												headerExtra={localPinHeader}
												active={shown}
												onClose={() => laneSurfaceStore.closeSurface(active.id, lane.laneId, tab.key)}
											/>
										{:else if diagramViewerSurface.failed}
											{@render lazySurfaceError(diagramViewerSurface.retry)}
										{:else}
											<ColumnPlaceholder kind="editor" />
										{/if}
									{:else if tab.kind === 'preview'}
										{#if previewViewerSurface.component}
											{@const PreviewViewerComponent = previewViewerSurface.component}
											<PreviewViewerComponent
												projectPath={lane.workspacePath ?? ''}
												filePath={tab.filePath}
												revision={tab.revision}
												origin={tab.origin}
												headerExtra={localPinHeader}
												active={shown}
												onClose={() => laneSurfaceStore.closeSurface(active.id, lane.laneId, tab.key)}
											/>
										{:else if previewViewerSurface.failed}
											{@render lazySurfaceError(previewViewerSurface.retry)}
										{:else}
											<ColumnPlaceholder kind="editor" />
										{/if}
									{/if}
								</div>
							{/if}
						{/each}
					{/snippet}
					<ProjectScope machine={active.machineId}>
					{#if EditorComponent}
						<SurfaceBoundary name="editor">
							<EditorComponent
								projectPath={lane.workspacePath ?? ''}
								filePaths={lane.openFiles}
								filePath={lane.activeFile}
								readOnly={Boolean(active.canonicalProjectPath && automationsStore.projectIsReserved(active.canonicalProjectPath, active.machineId ?? LOCAL_MACHINE))}
								openFileRequest={terminalOpenRequest?.projectId === active.id ? terminalOpenRequest : null}
								editorDiffRequest={editorDiffRequest}
								headerExtra={localPinHeader}
								surfaceTabs={surfaceHeads}
								activeSurfaceKey={activeSurfaceEntry?.key ?? null}
								surfaceBody={laneSurfaces}
								onSelectSurface={(key: string | null) => laneSurfaceStore.activateSurface(active.id, lane.laneId, key)}
								onCloseSurface={(key: string) => laneSurfaceStore.closeSurface(active.id, lane.laneId, key)}
								onCloseOtherSurfaces={(keep: string | null) => laneSurfaceStore.closeOtherSurfaces(active.id, lane.laneId, keep)}
								onAskAgent={activeSurface === 'gui' ? () => window.dispatchEvent(new CustomEvent('studio-focus-composer')) : undefined}
								onFindUsages={active.external ? undefined : (name: string, origin: UsageOrigin) => findUsagesInTree(active, name, origin)}
								onPreviewRequest={(fp: string) => {
									openPreview(fp);
								}}
								onFileSaved={() => {
									window.dispatchEvent(new CustomEvent('git-status-refresh'));
								}}
							/>
						</SurfaceBoundary>
					{:else if surfaceHeads.length > 0}
						<ColumnPlaceholder kind="editor" />
					{/if}
					</ProjectScope>
					{/key}
				{/if}
				{#if DesignSurface && EditorComponent}
					{@const Design = DesignSurface}
					<DesignDeck current={currentDesign} resolve={resolveDesign}>
						{#snippet children({ project, lane, tab, tabs }, shown)}
							<ProjectScope machine={project.machineId}>
								<SurfaceBoundary name="design">
									{@const owner = registeredSessionFor(project, lane.laneId)}
									<BrowserWorkspace workspace={shown && owner ? browserWorkspaces.get(owner) : undefined}>
									{#snippet children(boardVisible)}
									<DesignStage
										Inline={Design}
										projectPath={lane.workspacePath ?? ''}
										projectId={project.id}
										laneId={lane.laneId}
										sessionId={registeredSessionFor(project, lane.laneId)?.sessionId ?? null}
										onToChat={(text: string) => designToChat(project.id, lane.laneId, text)}
										onOpenChat={(id: string, prompt: string | null) => void openDesignChat(project.id, lane.laneId, id, prompt)}
										designId={tab.designId}
										revision={tab.revision}
										active={shown && boardVisible}
										onDetached={() => laneSurfaceStore.closeSurface(project.id, lane.laneId, tab.key)}
										onAbandoned={() => laneSurfaceStore.closeSurface(project.id, lane.laneId, tab.key)}
										onDesignChange={(id: string, name: string) =>
											laneSurfaceStore.rememberLaneDesign(project.id, lane.laneId, tab.key, id, name)}
										openDesigns={tabs.flatMap((t) => (t.kind === 'design' && t.designId ? [t.designId] : []))}
										onOpenDesign={(id: string, name: string) =>
											laneSurfaceStore.setLaneDesign(project.id, lane.laneId, id, name)}
									/>
									{/snippet}
									</BrowserWorkspace>
								</SurfaceBoundary>
							</ProjectScope>
						{/snippet}
					</DesignDeck>
				{:else if currentDesign && EditorComponent}
					<div class="design-loading"><ColumnPlaceholder kind="editor" /></div>
				{/if}
				</div>

				{#if photoEditor.active || inspection.current}
					<div class="composer-tool" transition:chatReveal={{duration:190,distance:5}}>
						{#if photoEditor.active}
							{#if photoEditorSurface.component}
								{@const PhotoEditorComponent = photoEditorSurface.component}
								<PhotoEditorComponent />
							{:else if photoEditorSurface.failed}
								{@render lazySurfaceError(photoEditorSurface.retry)}
							{:else}
								<ColumnPlaceholder kind="editor" />
							{/if}
						{:else if inspection.current}
							{#key inspection.current}<PromptInspector request={inspection.current} />{/key}
						{/if}
					</div>
				{/if}

				<!-- Livelli anteprima Laboratorio per ogni corsia Lab montata (contratto §7 e §8) -->
				{#each projectStore.projects as p (p.id)}
					<ProjectScope machine={p.machineId}>
					{@const mountedLanes = laneOrchestrator.getMountedLanes(p)}
					{#each mountedLanes as lane (lane.laneId)}
						{#if lane.kind === 'lab' && lane.workspacePath && lane.labPrototypeId}
							{@const isLaneActive = p.id === projectStore.activeId && p.lane.laneId === lane.laneId}
							{@const visible = !automationWorkspaceOpen && isLaneActive && labCenterView === 'preview' && projectSettle.id === p.id && projectSettle.laneId === lane.laneId}
							<div
								class="lab-preview-layer"
								class:visible
								id={isLaneActive ? 'lab-view-panel-preview' : undefined}
								role={isLaneActive ? 'tabpanel' : undefined}
								aria-labelledby={isLaneActive ? 'lab-view-tab-preview' : undefined}
							>
								{#if labPreviewSurface.component}
									{@const LabPreviewComponent = labPreviewSurface.component}
									<LabPreviewComponent
										projectId={p.id}
										laneId={lane.laneId}
										prototypeId={lane.labPrototypeId}
										workspacePath={lane.workspacePath}
										projectPath={p.canonicalProjectPath}
										{visible}
										session={laneOrchestrator.getOrCreateAgentSession(p, lane)}
										onRunEnd={() => {
											// La richiesta e' finita: se l'utente sta guardando questa
											// corsia, riporta al centro l'anteprima aggiornata.
											if (projectStore.activeId === p.id && projectStore.activeProject?.lane.laneId === lane.laneId) {
												labCenterView = 'preview';
											}
										}}
									/>
								{:else if labPreviewSurface.failed}
									{@render lazySurfaceError(labPreviewSurface.retry)}
								{:else}
									<ColumnPlaceholder kind="editor" />
								{/if}
							</div>
						{/if}
					{/each}
					</ProjectScope>
				{/each}
			</div>
		</section>

		<div
			class="splitter splitter-center"
			role="separator"
			aria-orientation={effectiveLayout === 'vertical' ? 'horizontal' : 'vertical'}
			aria-label={effectiveLayout === 'vertical' ? m.page_splitter_editor_resize_vertical() : m.page_splitter_editor_resize_horizontal()}
			tabindex="0"
			aria-controls="workspace-editor-panel"
			aria-valuemin={Math.round(centerMin)}
			aria-valuemax={Math.round(centerMax)}
			aria-valuenow={Math.round(centerValue)}
			aria-valuetext={`${Math.round(centerValue)} px`}
			onkeydown={(e) => handlePanelKey(e, 'center')}
			onpointerdown={(e) => startDrag(e, 'center')}
			ondblclick={() => resetSplit('center')}
			style:grid-column={placement.editorSplit.column}
			style:grid-row={placement.editorSplit.row}
		></div>

		<section class="col-right" style:grid-column={placement.agent.column} style:grid-row={placement.agent.row}>
			<div class="col-header tabs-header">
				{#if projectStore.activeProject?.lane.kind !== 'lab'}
					<SurfaceSwitch
						tabs={surfaceTabs}
						selected={activeSurface}
						projectId={projectStore.activeProject?.id ?? ''}
						onSwitch={switchSurfaceFromHeader}
						ariaLabel={m.page_tabs_surfaces_group()}
						tabIdPrefix="surface-tab-"
						panelIdPrefix="surface-panel-"
					/>
				{/if}
				{#if activeSurface === 'gui' && projectStore.activeProject?.lane.kind !== 'lab'}
					{#if !chatHome && !activeTaskEditor && projectStore.activeProject?.canonicalProjectPath && !projectStore.activeProject.external}
						{@const path = projectStore.activeProject.canonicalProjectPath}
						<span class="task-header-action">
							<Tooltip text={m.prep_new_shortcut()} placement="bottom">
								<button type="button" class="header-action new-task" aria-label={m.agent_panel_new_task_btn()} onclick={() => openNewTask(path)}>
									<IconListTodo /><span>{m.agent_panel_new_task_btn()}</span>
								</button>
							</Tooltip>
						</span>
					{/if}
					<Tooltip text={m.page_actions_new_chat()} placement="bottom">
						<button
							type="button"
							class="header-action"
							aria-label={m.page_actions_new_chat()}
							disabled={!!activeTaskEditor}
							onclick={() => projectStore.activeProject && void handleNewChat(projectStore.activeProject.id)}
						><IconNewChat /></button>
					</Tooltip>
				{:else if activeTerminalStop?.visible}
					<span class="header-stop"><TerminalStopButton control={activeTerminalStop} /></span>
				{/if}
			</div>
			<div
				class="col-content fill"
				role={projectStore.activeProject?.lane.kind !== 'lab' ? 'tabpanel' : undefined}
				id={projectStore.activeProject?.lane.kind !== 'lab' ? `surface-panel-${activeSurface}` : undefined}
				aria-labelledby={projectStore.activeProject?.lane.kind !== 'lab' ? `surface-tab-${activeSurface}` : undefined}
			>
				<div class="conversation-layer" inert={!!activeTaskEditor || stageMove !== null} class:suspended={!!activeTaskEditor}>
				{#each projectStore.projects as p (p.id)}
					<ProjectScope machine={p.machineId}>
					{@const mountedLanes = laneOrchestrator.getMountedLanes(p)}
					{#each mountedLanes as lane (lane.laneId)}
						{@const key = laneSessionKey(p.id, lane.laneId)}
						{@const isLaneActive = p.id === projectStore.activeId && p.lane.laneId === lane.laneId}
						{@const currentSurface = isLaneActive ? p.lane.surface : lane.surface}
						{#if lane.kind === 'lab' || currentSurface === 'gui'}
							<SurfaceBoundary name="chat">
								<Chat
									session={laneOrchestrator.getOrCreateAgentSession(p, lane)}
									visible={isLaneActive}
									settled={projectSettle.id === p.id && projectSettle.laneId === lane.laneId}
									onOpenFile={(filePath, line, mentionedBy) =>
										handleTerminalOpenFile(p.id, filePath, line ?? null, mentionedBy === 'user' ? 'chat_user' : 'chat_agent')}
									onOpenDiff={lane.kind === 'lab' ? undefined : (filePath) => void handleChatOpenDiff(p.id, filePath)}
									onOpenImage={(data, mimeType) => (viewingImage = { data, mimeType })}
									onSwitchToTerminal={lane.kind === 'lab' ? undefined : () => void switchSurface(p.id, 'terminal')}
									onSlashCommand={(raw) => handleGuiSlashCommand(p.id, lane.laneId, raw)}
									onNewChat={lane.kind === 'lab' ? undefined : () => void handleNewChat(p.id, lane.laneId)}
									onBeforeFirstPrompt={lane.kind === 'lab' ? undefined : (report: OriginProgress) => confirmOrigin(p.id, {}, report)}
									onOpenDiagram={(diagram) => handleChatOpenDiagram(p.id, lane.laneId, diagram)}
									onOpenDesign={() => {
										const { tabs, active } = laneSurfaceStore.getLaneSurface(p.id, lane.laneId);
										const design = tabs.find(t => t.kind === 'design' && t.key === active) ?? tabs.find(t => t.kind === 'design');
										if (design) laneSurfaceStore.activateSurface(p.id, lane.laneId, design.key);
										else laneSurfaceStore.setLaneDesign(p.id, lane.laneId, null);
									}}
									taskHome={lane.kind !== 'lab' && !p.external && p.canonicalProjectPath ? {
										path: p.canonicalProjectPath,
										newTask: () => openNewTask(p.canonicalProjectPath!),
										onHomeChange: (home) => { if (isLaneActive) chatHome = home; },
										edit: (id) => void openTask(id, p.canonicalProjectPath!),
										run: (id, shift) => runFromHome(p, id, shift),
										merge: (seed) => void openTask(null, p.canonicalProjectPath!, seed)
									} : undefined}
									machineChoices={machineChoicesFor(p)}
									onPickMachine={(machineId) => pickMachineFor(p, machineId)}
								/>
							</SurfaceBoundary>
						{:else if TerminalComponent}
							<TerminalComponent
								cwd={lane.workspacePath ?? p.canonicalProjectPath ?? ''}
								laneId={lane.laneId}
								projectId={p.id}
								continueLast={lane.laneId !== MAIN_LANE_ID && lane.kind === 'git' && p.worktreeResumeChat}
								visible={isLaneActive}
								resumeSessionId={terminalMeta[key]?.sessionId ?? null}
								stopRef={(control) => {
									if (control) terminalStops.set(key, control);
									else terminalStops.delete(key);
								}}
								sessionRef={(s) => {
									if (s) terminalSessions.set(key, s);
									else terminalSessions.delete(key);
								}}
								onStateChange={(state) => handleTerminalState(p, state, lane.laneId)}
								onInputPendingChange={(inputPending) => laneOrchestrator.updateTerminalMeta(key, { inputPending })}
								onHoldChange={(hold) => laneOrchestrator.updateTerminalMeta(key, hold)}
								onSessionChange={(session: TerminalSessionInfo | null) => {
								laneOrchestrator.updateTerminalMeta(key, { sessionId: session?.sessionId ?? null });
								// PF-0.1: il terminale e' pronto quando omp ha detto la sua
								// sessione, non quando la scheda si e' disegnata.
								if (session?.sessionId && !terminalReadyMarked) {
									terminalReadyMarked = true;
									perfMark('boot', 'terminal ready');
								}
							}}
								onOpenFile={(filePath, line) => handleTerminalOpenFile(p.id, filePath, line, 'terminal')}
							/>
						{:else}
							<div class="terminal-placeholder" aria-busy="true"></div>
						{/if}
					{/each}
					</ProjectScope>
				{/each}
				</div>
				{#if projectStore.activeId}
					<LaneRequestDock projectId={projectStore.activeId} />
				{/if}
				{#if activeTaskEditor && projectStore.activeProject}
					{@const active = projectStore.activeProject}
					{#key activeTaskEditor.id}
						<div class="task-overlay" class:from-home={taskEditorTarget?.origin !== undefined}
							transition:taskReveal={taskEditorTarget?.origin}>
							<ProjectScope machine={active.machineId}>
								<TaskEditor
									bind:this={taskEditor}
									task={activeTaskEditor}
									suspendedReply={taskEditorTarget?.reply}
									parkedTitle={taskEditorTarget?.parked ? draftTitle(taskEditorTarget.parked) : undefined}
									onResumeParked={resumeParked}
									seed={preparedTask?.seed}
									session={registeredSessionFor(active) ?? null}
									{guiHosts}
									onClose={closeTask}
									onSaved={(task) => prepareSavedTask(active, task)}
									onPrepare={(task) => prepareSavedTask(active, task, true)}
									onRunTask={(taskId: string, { newLane }) => {
										closeTask(true);
										// Nell'editor il ramo e' scritto nella frase: se e' un altro, vale quello.
										const saved = taskStore.taskInProject(active.canonicalProjectPath ?? '', taskId)?.branch;
										const elsewhere = saved && active.lane.laneId !== MAIN_LANE_ID && saved !== active.lane.branch;
										void handleRunTask(active.id, taskId, { shiftKey:newLane, ...(elsewhere ? {} : viewedLane(active.id)) });
									}}
									machines={machineChoicesFor(active)}
									project={active}
								>
									{#snippet preparation()}
										{#if activeTaskEditor}
											{@const queued = taskStore.taskInProject(activeTaskEditor.projectPath, activeTaskEditor.id) ?? activeTaskEditor}
											<TaskPreparationStrip task={queued} projectId={active.id}
												changed={taskEditor?.hasLocalChanges() ?? false}
												prepare={() => void taskEditor?.prepareNow()}
												compare={() => void compareInEditor(active, queued)} />
										{/if}
									{/snippet}
								</TaskEditor>
							</ProjectScope>
						</div>
					{/key}
				{/if}
				{#if comparison}
					<TaskComparison task={comparison.task} proposal={comparison.proposal} launch={comparison.launch} onChoose={answerProposal} />
				{/if}
				<MachineTransitVeil move={stageMove} />
			</div>
		</section>
	</main>
	{/if}

	<footer class="statusbar">
		<div class="statusbar-left">
			<AutomationIndicator onOpenView={() => openAutomations()} onOpenSession={(id) => void openAutomationSession(id, LOCAL_MACHINE)} />
			<StatusBarChips
				onQueueClick={(anchor) => { queueAnchor = anchor; queueOpen = !queueOpen; }}
				onOpenPaceJob={openPaceJob}
			/>
		</div>
		<div class="statusbar-right">
			<UpdateStatusButton />
			<span class="statusbar-divider" aria-hidden="true"></span>
			<div
				class="status-indicator"
				role="status"
				aria-live="polite"
			>
				{#if activeLaneState === 'working'}
					<CharWave cells={7} active={!motionReduced()} />
				{:else}
					<StatusMark
						status={activeLaneState === 'finished' ? 'completed' : activeLaneState === 'attention' ? 'attention' : 'pending'}
						active={activeLaneState === 'attention'}
					/>
				{/if}
				<span class="status-label">{agentStateLabel(activeLaneState)}</span>
			</div>
		</div>
	</footer>

	<RemoteBuildAsk />
	<RemotePreviewDialog />
	{#if movedChat}<MovedSessionDialog {...movedChat} onClose={() => { movedChat = null; }} />{/if}

	{#if UpdateWindowComponent && updateWindowEverOpened}
		<UpdateWindowComponent />
	{/if}
	{#if ShortcutsHelpModalComponent && (shortcutsModalStore.isOpen || shortcutsHelpModalEverOpened)}
		<ShortcutsHelpModalComponent />
	{/if}
	<PreviewRenderHost />
	{#if viewingImage}
		<ImageModal
			data={viewingImage.data}
			mimeType={viewingImage.mimeType}
			onClose={() => (viewingImage = null)}
		/>
	{/if}
</div>

<style>
	.app-layout {
		display: flex;
		flex-direction: column;
		height: 100vh;
		width: 100vw;
	}

	.empty-workspace {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--bg-base);
		overflow: auto;
		min-height: 0;
		min-width: 0;
	}

	.columns {
		display: grid;
		flex: 1;
		min-height: 0;
		min-width: 0;
	}

	.columns.automation-workspace .col-left,
	.columns.automation-workspace .splitter-left,
	.columns.automation-no-projects .col-right,
	.columns.automation-no-projects .splitter-center {
		visibility: hidden;
		pointer-events: none;
	}

	.automation-session {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		min-width: 0;
		background: var(--bg-sunken);
	}
	.automation-session-header {
		display: flex;
		align-items: center;
		padding: var(--space-1) var(--space-2);
		border-bottom: 1px solid var(--line);
	}
	.automation-session-content {
		position: relative;
		flex: 1;
		min-height: 0;
	}
	.automation-session-error {
		margin: var(--space-4);
		color: var(--danger);
		font-size: var(--text-body);
	}

	.columns:not(.dragging) {
		transition: grid-template-columns var(--dur-slow) var(--ease-reveal);
	}

	.columns.dragging {
		user-select: none;
	}

	.columns.dragging:not(.dragging-row) {
		cursor: col-resize;
	}

	.columns.dragging.dragging-row {
		cursor: row-resize;
	}

	/* Le posizioni nella griglia arrivano inline da panelPlacement (ordine colonne scelto dall'utente). */
	.columns .splitter-left,
	.columns:not(.layout-vertical) .splitter-center {
		cursor: col-resize;
	}
	.columns.layout-vertical .splitter-center {
		cursor: row-resize;
		/* Asse orizzontale: la linea si accende lungo la larghezza. */
		background-size: 100% 0%;
	}
	.columns.layout-vertical .splitter-center:hover,
	.columns.layout-vertical .splitter-center:focus-visible {
		background-size: 100% 1px;
	}
	.columns.layout-vertical .splitter-center:active,
	.columns.layout-vertical.dragging .splitter-center:active {
		background-size: 100% 2px;
		transition-duration: var(--dur-press);
	}

	/* Barra laterale sul bordo destro: durante la chiusura resta agganciata al bordo esterno. */
	.columns.sidebar-right .col-left {
		align-items: flex-end;
	}

	/* Sidebar collassata */
	.columns.sidebar-collapsed .col-left {
		overflow: hidden;
		pointer-events: none;
		visibility: hidden;
		transition: visibility 0s linear var(--dur-slow);
	}

	.columns.sidebar-collapsed .col-left-inner {
		opacity: 0;
		transform: translateX(-16px);
	}

	.columns.sidebar-collapsed.sidebar-right .col-left-inner {
		transform: translateX(16px);
	}

	.columns.sidebar-collapsed .splitter-left {
		overflow: hidden;
		pointer-events: none;
		visibility: hidden;
		transition: visibility 0s linear var(--dur-slow);
	}

	.col-left {
		display: flex;
		flex-direction: column;
		background: var(--bg-base);
		min-width: 0;
		overflow: hidden;
		visibility: visible;
		pointer-events: auto;
		transition: visibility 0s linear;
	}

	.col-left-inner {
		width: var(--sidebar-width, 260px);
		min-width: var(--sidebar-width, 260px);
		height: 100%;
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
		transform: translateX(0);
		opacity: 1;
	}

	.columns:not(.dragging) .col-left-inner {
		transition:
			opacity var(--dur-slow) var(--ease-reveal),
			transform var(--dur-slow) var(--ease-reveal);
	}

	.splitter-left {
		overflow: hidden;
		visibility: visible;
		pointer-events: auto;
		transition: visibility 0s linear;
	}

	/* Le colonne si separano per luminanza, non per riga: il pozzo scuro di
	   terminale ed editor contro la base della colonna file. Nessun bordo
	   verticale nel corpo dell'app. */
	.col-center,
	.col-right {
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		min-width: 0;
		overflow: hidden;
	}

	.col-header {
		height: 32px;
		padding: 0 var(--space-2);
		display: flex;
		align-items: center;
		font-size: var(--text-caption);
		font-weight: 500;
		color: var(--ink-faint);
		background: transparent;
		z-index: var(--z-sticky);
	}

	.tabs-header {
		justify-content: space-between;
		padding: 0;
		gap: 0;
	}

	.header-action {
		width: 28px;
		height: 28px;
		border-radius: var(--radius-md);
		border: none;
		background: transparent;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ink-faint);
		cursor: pointer;
		padding: 0;
		margin-right: 2px;
		--icon-size: 14px;
		flex: 0 0 auto;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.task-header-action { margin-left:auto; }
	.header-action.new-task { width:auto; padding:0 7px; gap:5px; color:var(--ink-muted); font:inherit; }
	.header-action.new-task :global(svg) { color:var(--brand-ink); }
	.col-right > .tabs-header { container-type:inline-size; }
	@container (max-width: 420px) {
		.header-action.new-task span { display:none; }
	}

	.header-stop {
		display: inline-flex;
		align-items: center;
		margin-right: 2px;
	}

	.header-action:hover {
		color: var(--ink);
		background-color: var(--bg-hover);
	}

	.col-content {
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow-y: auto;
		/* Le righe svaniscono passando sotto l'header invece di essere
		   tagliate da una linea. Nella maschera conta solo l'alfa: qualsiasi
		   token opaco vale. */
		-webkit-mask-image: linear-gradient(to bottom, transparent 0, var(--ink) 10px);
		mask-image: linear-gradient(to bottom, transparent 0, var(--ink) 10px);
	}

	.history-error {
		padding: var(--space-2);
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	.col-content.agent-content {
		overflow: hidden;
		-webkit-mask-image: none;
		mask-image: none;
	}

	/* Editor e terminale gestiscono il proprio scroll: uno scroll esterno
	   falserebbe le misure di fit/layout. */
	.col-content.fill {
		position: relative;
		overflow: hidden;
		background: var(--bg-sunken);
		-webkit-mask-image: none;
		mask-image: none;
	}

	.center-surface {
		--editor-header-height: 32px;
		position: relative;
		height: 100%;
	}
	.design-loading {
		position: absolute;
		inset: var(--editor-header-height) 0 0;
	}
	/* Sopra il file, nello spazio sotto la barra delle schede. Nascosta, tiene
	   misura e stato senza essere ridisegnata. */
	.lane-surface {
		position: absolute;
		inset: 0;
		background: var(--bg-sunken);
	}
	.lane-surface.hidden {
		visibility: hidden;
		content-visibility: hidden;
	}
	.lazy-surface-error {
		padding: var(--space-4);
	}
	.conversation-layer, .composer-tool, .task-overlay { position:absolute; inset:0; min-height:0; min-width:0 }
	.conversation-layer { transition:filter var(--dur-base) var(--ease-out),opacity var(--dur-base) var(--ease-out) }
	.conversation-layer.suspended { filter:blur(4px); opacity:.38; pointer-events:none }
	/* Velo del passaggio dentro la GUI: la superficie sotto resta visibile ma
	   sfocata. La regola non tocca il velo stesso, che e' fratello. */
	.col-content.fill:has(> :global(.machine-transit)) > .conversation-layer,
	.col-content.fill:has(> :global(.machine-transit)) > .task-overlay {
		filter: blur(6px) saturate(1.05);
	}
	.task-overlay { transition: filter var(--dur-base) var(--ease-out); }
	.composer-tool, .task-overlay { z-index:var(--z-base); background:var(--bg-base) }
	.task-overlay {display:flex;flex-direction:column;justify-content:flex-end;overflow:auto;background:color-mix(in oklab,var(--bg-base) 58%,transparent)}
	/* L'editor foto si apre anche dal badge nel task: sta sopra il suo editor. */
	.composer-tool { z-index:calc(var(--z-base) + 1) }
	.task-overlay.from-home {
		justify-content: flex-start;
		background: var(--bg-base);
		container-type: size;
	}
	.task-overlay.from-home :global(.task-editor) {
		margin-top: clamp(16px, 23cqh, 250px);
		flex: none;
		max-height: none;
		width: min(696px, calc(100% - 24px));
	}
	.task-overlay.from-home :global(.suspended-reply + .task-editor) { margin-top: 0; }
	@container (height < 570px) {
		.task-overlay.from-home :global(.task-editor) { margin-top: var(--space-3); }
	}
	@media(prefers-reduced-motion:reduce){.conversation-layer,.task-overlay{transition:none}}
	:global(:root[data-animations='false']) .conversation-layer,
	:global(:root[data-animations='false']) .task-overlay { transition:none; }

	/* Barra da 32 px sul pozzo con una linea sotto, come le testate fuse
	   delle viste (Editor, Anteprima, Whiteboard, Task). */
	.lab-header {
		border-bottom: 1px solid var(--line);
	}

	/* Un livello per ogni corsia Lab montata: resta nel DOM anche nascosto,
	   cosi' l'anteprima non si ricarica quando si torna alla corsia. */
	.lab-preview-layer {
		position: absolute;
		inset: 0;
		display: none;
		z-index: var(--z-base);
		pointer-events: none;
	}

	.lab-preview-layer.visible {
		display: block;
		z-index: var(--z-sticky);
		pointer-events: auto;
	}

	.splitter {
		/* La larghezza reale (6px) e' definita dal grid-template inline.
		   La linea brand resta nel fondo a dimensione zero: hover, fuoco e
		   presa la accendono senza spostare colonne ne' testo. */
		background-color: transparent;
		background-image: linear-gradient(var(--brand), var(--brand));
		background-size: 1px 0%;
		background-position: center;
		background-repeat: no-repeat;
		cursor: col-resize;
		touch-action: none;
		z-index: var(--z-splitter);
		transition: background-size var(--dur-gesture) var(--ease-out);
	}

	.splitter:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.splitter:hover,
	.splitter:focus-visible {
		background-size: 1px 100%;
	}

	/* In presa (mouse o trascinamento) la linea si ispessisce subito; al
	   rilascio torna con la durata del gesto. */
	.splitter:active,
	.columns.dragging .splitter:active {
		background-size: 2px 100%;
		transition-duration: var(--dur-press);
	}

	.statusbar {
		height: 26px;
		background-color: var(--bg-base);
		border-top: 1px solid var(--line);
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 var(--space-3);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		z-index: var(--z-sticky);
		user-select: none;
	}

	.statusbar-left {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.statusbar-right {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-left: auto;
	}

	.statusbar-divider {
		width: 1px;
		height: 12px;
		background-color: var(--line);
		margin: 0 2px;
		flex-shrink: 0;
	}

	.status-indicator {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 11px;
		font-weight: 500;
		color: var(--ink-muted);
		padding: 0 4px;
		height: 20px;
		line-height: 1;
	}

	.status-label {
		font-family: var(--font-ui);
		letter-spacing: -0.01em;
	}

	.terminal-placeholder {
		flex: 1;
		width: 100%;
		height: 100%;
		background: var(--bg-surface);
	}
</style>