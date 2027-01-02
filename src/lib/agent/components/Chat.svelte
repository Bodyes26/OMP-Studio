<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Contenuto della colonna destra in modalita' GUI.
	//
	// Autoscroll ancorato in basso: se l'utente si allontana dal fondo,
	// l'autoscroll si sospende e compare un pulsante «In fondo» con icona freccia in giu'.
	// Unico punto di innesto per i ganci verso il guscio (`setAgentUiHooks`).

	import type { AgentSession, QueuedMessage, TranscriptEntry } from '../session.svelte';
	import type { ImageContent, RestoredQueuedMessage } from '../wire';
	import type { SuggestionChipItem } from '#lib/stores/promptSuggestions.ts';
	import { setContext, tick as svelteTick, onDestroy, untrack } from 'svelte';
	import { chatReveal } from '../motion';
	import { setAgentUiHooks, setChatOnScreen, type BrowserPathRequest } from '../ui-context';
	import BrowserPathView from './BrowserPathView.svelte';
	import { repeatRequest, reportRequest, type BrowserStep } from '../tools/browserPath';
	import { BrowserWorkspace, browserWorkspaces } from '#lib/design/browserWorkspace.svelte.ts';
	import { IconArrowDown, IconArrowUp, IconAt, IconClose, IconListTodo, IconUndo } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { motionReduced } from '../motionState.svelte';
	import { pendingSwitch, dissolve } from '#lib/switchDissolve.ts';
	import { projectSettle } from '#lib/stores/projectSettle.svelte.ts';
	import { currentTransit, subscribeTransit } from '#lib/agent/machineTransit.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { activeQuotaStore } from '#lib/stores/activeQuota.svelte.ts';
	import { isAutoRedeemSessionPrompt } from '#lib/quota/usageResets.ts';
	import UsageResetCard from '#lib/components/quota/UsageResetCard.svelte';
	import { getCurrentWebview } from '@tauri-apps/api/webview';
	import { dropSummary, physicalToCssPoint } from '../chatDrop';
	import { sessionCompletions } from '../completion.svelte';
	import { provideChatPreview } from '#lib/backend/remotePreview.svelte.ts';

	import AskCard from './AskCard.svelte';
	import AskForm from './AskForm.svelte';
	import MermaidDiagram from './MermaidDiagram.svelte';
	import { promptBus } from '../promptBus';
	import { createAskFormDraft, type AskFormDraft } from '../askForm';
	import AskStreamPreview from './AskStreamPreview.svelte';
	import BranchPanel from './BranchPanel.svelte';
	import BtwPopover from './BtwPopover.svelte';
	import { btwLatestTurn, isBtwRunning } from '../btw';
	import Composer from './Composer.svelte';
	import TaskHome from './TaskHome.svelte';
	import Home from './Home.svelte';
	import { sessionRegistry } from '../sessionRegistry';
	import { detectInterruptedSession, type InterruptedSessionInfo } from '../interruptedSession.ts';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import { mergeTasksRequest, taskHomeRequest } from '../taskHomeRequest.ts';
	import { formatReference, taskReference } from '../referenceSyntax.ts';
	import { composerFor } from '../taskHandoff.svelte.ts';
	import { attachmentsFromImages } from '#lib/components/taskEditorDraft.ts';
	import type { TaskSeed } from '../taskHandoff.svelte.ts';
	import CopyDivergenceStrip from './CopyDivergenceStrip.svelte';
	import ChatReceiptStrip from './ChatReceiptStrip.svelte';
	import ComposerNoticeStrip from './ComposerNoticeStrip.svelte';
	import MachineWorkStrip from '#lib/components/machines/MachineWorkStrip.svelte';
	import MachineOutageStrip from '#lib/components/machines/MachineOutageStrip.svelte';
	import { noticeAnchor } from '#lib/ui/noticeAnchor.svelte.ts';
	import { noticeDeck } from '#lib/ui/notices.svelte.ts';
	import type { MachineChoice } from '../machineChoice.ts';
	import ComposerTray from './ComposerTray.svelte';
	import LoopComposer from './LoopComposer.svelte';
	import AgentControlFrame from './AgentControlFrame.svelte';
	import AgentControlBar from './AgentControlBar.svelte';
	import { agentControl } from '#lib/agentAccess/control.svelte.ts';
	import { askQuestionText } from '../askTitle.ts';
	import SchedulePopover from './SchedulePopover.svelte';
	import { scheduledMessages } from '../scheduledMessages.svelte';
	import GoalBanner from './GoalBanner.svelte';
	import GuidedGoalAskCard from './GuidedGoalAskCard.svelte';
	import GuidedGoalStrip from './GuidedGoalStrip.svelte';
	import { modelSupportsImages, type Goal } from '../wire';
	import QueueChips from './QueueChips.svelte';
	import SubagentPanel from './SubagentPanel.svelte';
	import { SubagentPeek } from '../subagentPeek.svelte';
	import { outcomeIndexFor, subagentRoster } from '../subagentDetail';
	import SuggestionChips from './SuggestionChips.svelte';
	import QuoteSelection from './QuoteSelection.svelte';
	import Transcript from './Transcript.svelte';
	import { RENDER_WINDOW } from '../transcriptWindow';
	import {
		timelineActiveIndex as pickTimelineActiveIndex,
		timelineMarkText,
		timelineMarkTime,
		timelinePinnedIndex as pickTimelinePinnedIndex,
		timelineReturnPoint,
		type TimelineMark,
		type TimelineMarkKind,
		type TimelineMetric,
		type TimelineReturnPoint
	} from '../timeline';
	import PlanTray from './PlanTray.svelte';
	import PlanApprovalCard from './PlanApprovalCard.svelte';
	import CompactChoiceCard from './CompactChoiceCard.svelte';
	import OriginCheckStrip from './OriginCheckStrip.svelte';
	import BranchChatBlocks from './BranchChatBlocks.svelte';
	import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { projectNeedsGit } from '#lib/lanes/branchDraftLaunch.ts';
	import MovePanel from './MovePanel.svelte';
	import MoveArrivalLine from './MoveArrivalLine.svelte';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { remoteMessageId } from '#lib/remote/chatProjection.ts';
	import { machineSwitchNotice, undoMovedChanges } from '../sessionMove.ts';
	import { laneMoves, subscribeLaneMoves, type LaneMove } from '../moveViews.ts';
	import { liveChats } from '../liveChat.svelte.ts';
	import { NOTICE_MS, useNotices, type Notice } from '#lib/ui/notices.svelte.ts';
	import type { OriginProgress } from '#lib/stores/gitPreflight.svelte.ts';

	let {
		session,
		visible = true,
		settled = true,
		readOnly = false,
		onOpenFile,
		onOpenDiff,
		onOpenImage,
		onOpenDiagram,
		onOpenDesign,
		onSwitchToTerminal,
		onSlashCommand,
		onNewChat,
		onBeforeFirstPrompt,
		taskHome,
		machineChoices = [],
		onPickMachine
	} = $props<{
		session: AgentSession;
		visible?: boolean;
		/**
		 * Il progetto della chat e' quello su cui l'utente si e' fermato
		 * (PERF-017). Una chat a schermo ma non assestata si mostra soltanto:
		 * niente sottoscrizioni ne' letture finche' lo scorrimento continua.
		 */
		settled?: boolean;
		readOnly?: boolean;
		onOpenFile?: (path: string, line?: number | null, mentionedBy?: 'user' | 'agent') => void;
		onOpenDiff?: (path: string) => void;
		onOpenImage?: (data: string, mimeType: string) => void;
		onSwitchToTerminal?: () => void;
		onOpenDiagram?: (diagram: { title?: string; mermaid: string }) => void;
		onOpenDesign?: () => void;
		onSlashCommand?: (raw: string) => boolean;
		onNewChat?: () => void;
		onBeforeFirstPrompt?: (report: OriginProgress) => Promise<boolean>;
		taskHome?: {
			path: string;
			newTask?: () => void;
			onHomeChange?: (home: boolean) => void;
			edit: (id: string) => void;
			run: (id: string, shift: boolean) => void;
			merge: (seed: TaskSeed) => void;
		};
		/** Macchine su cui esiste il progetto, per l'indicatore sotto il composer. */
		machineChoices?: MachineChoice[];
		/** Cambio della macchina: attiva la copia gemella del progetto. */
		onPickMachine?: (machineId: string) => void;
	}>();

	// R-MI-86: la colonna chat dice che la sessione si sta aprendo. Sotto i
	// 250 ms e' un'apertura locale veloce e non deve lampeggiare; dopo i primi
	// tre secondi arrivano i secondi. Il velo del passaggio, quando c'e', dice
	// gia' tutto: qui non si ripete. Il composer resta scrivibile e i messaggi
	// si accodano (`session.send` con la sessione non pronta).
	const OPENING_DELAY_MS = 250;
	const OPENING_SECONDS_AFTER = 3;
	/** Stessa rampa della scena del velo: il flusso si legge come lo stesso segno. */
	const FLOW_CELLS = ['.', ':', '-', '=', '+', '*', '#', '%', '@'] as const;
	let openingSince = $state<number | null>(null);
	let openingNow = $state(Date.now());
	let transitNow = $state(currentTransit());
	$effect(() => subscribeTransit(() => (transitNow = currentTransit())));
	$effect(() => {
		const waiting = visible && !readOnly && !session.isReady && !session.exited;
		if (!waiting) {
			openingSince = null;
			return;
		}
		if (openingSince !== null) return;
		const startedAt = Date.now();
		const timer = setTimeout(() => (openingSince = startedAt), OPENING_DELAY_MS);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		if (openingSince === null) return;
		openingNow = Date.now();
		const timer = setInterval(() => (openingNow = Date.now()), 500);
		return () => clearInterval(timer);
	});
	/** Il velo intero copre gia' le colonne: qui resta spento. */
	const openingVisible = $derived(openingSince !== null && (transitNow === null || transitNow.held));
	const openingElapsed = $derived(
		openingSince === null ? 0 : Math.max(0, Math.floor((openingNow - openingSince) / 1000))
	);
	const openingText = $derived(
		session.machineId === LOCAL_MACHINE
			? m.tm_arrivals_opening_local()
			: m.tm_arrivals_opening_remote({ machine: machineName(session.machineId) })
	);

	setContext<() => string>('git-diff-project-path', () => session.cwd);
	provideChatPreview(() => ({ machine: session.machineId, project: session.hostProjectId, owner: session.projectKey }));
	// C4/S14-04: la sessione sa se la chat e' a schermo. Con la chat nascosta i
	// progressi dei subagenti non servono: la sottoscrizione passa a `off` e non
	// viaggia un frame; al ritorno si riallinea l'elenco.
	$effect(() => {
		session.setViewVisible(visible && settled);
	});
	$effect(() => {
		session.setOnScreen(visible);
	});
	setChatOnScreen(() => visible);
	// Arrivando su questa chat da un cambio di progetto partito da un
	// composer, il fuoco passa al composer subito, senza aspettare
	// l'assestamento: la chat lasciata e' nascosta e il tasto scritto appena
	// dopo il cambio non deve andare perso (PERF-017).
	$effect(() => {
		if (!visible || readOnly) return;
		if (projectSettle.takeChatFocus() && document.hasFocus()) {
			focusComposerSoon();
		}
	});
	// Ganci condivisi passati via contesto: i componenti annidati non hanno
	// bisogno di callback inoltrate a mano.
	$effect(() => {
		if (!onOpenDesign || readOnly || !settingsStore.general.browserPathInDesign) return;
		const owner = session;
		// Un nuovo transcript puo' riusare la stessa istanza di AgentSession.
		void owner.sessionId;
		browserWorkspaces.set(owner, new BrowserWorkspace(owner, reportBrowserShot, repeatBrowserPath));
		return () => { browserWorkspaces.delete(owner); };
	});

	setAgentUiHooks({
		openFile: (path, line, mentionedBy) => onOpenFile?.(path, line, mentionedBy),
		openDiff: (path) => (onOpenDiff ? onOpenDiff(path) : onOpenFile?.(path, null)),
		openImage: (data, mimeType) => onOpenImage?.(data, mimeType),
		readMedia: (file) => invoke<ArrayBuffer>(
			'media_read_bytes',
			{ projectPath: session.cwd, file },
			{ machine: session.machineId }
		),
		get openBrowserDesign() {
			const workspace = onOpenDesign && browserWorkspaces.get(session);
			if (!workspace) return undefined;
			return (id: string) => {
				workspace.open(id);
				onOpenDesign?.();
			};
		},
		openBrowserPath: (request) => {
			browserPathRequest = request;
		},
		openSubagent: (id) => {
			subagentPeek.show([id]);
		},
		openSubagents: (ids) => subagentPeek.show(ids),
		cancelSubagent: (id) => {
			void session.cancelSubagent(id);
		},
		switchToTerminal: () => onSwitchToTerminal?.(),
		openDiagram: (diagram) => onOpenDiagram?.(diagram),
		handoffToPhone: (entry) => {
			handoffMessageId = remoteMessageId(entry);
		},
		canHandoffToPhone: () => remoteStore.status.enabled && remoteStore.status.paired,
		openPreview: (filePath, origin) => window.dispatchEvent(new CustomEvent('studio-open-preview',{detail:{filePath, origin}})),
		openCommit: (hash) => window.dispatchEvent(new CustomEvent('studio-open-commit',{detail:hash})),
		openSettings: (section) => window.dispatchEvent(new CustomEvent('studio-open-settings',{detail:section})),
		branch: {
			canBranch: () => !readOnly && session.canBranch,
			blockedReason: () => session.branchBlockedReason(),
			fromUserMessage: (transcriptId, mode) => {
				void session.branchFromUserMessage(transcriptId, mode).then((outcome: { kind: string }) => {
					// «Modifica e riprova»: il testo e' tornato nel composer, il fuoco lo segue.
					if (mode === 'edit' && outcome.kind === 'done') composerRef?.focus();
				});
			},
			afterTurn: (turn) => void session.forkAfterTurn(turn)
		},
		ask: {
			isOpen: (toolCallId) => session.pendingUi?.toolCallId === toolCallId,
			canReopen: (toolCallId) => !readOnly && session.canReopenAsk(toolCallId),
			reopen: (toolCallId) => void session.reopenAsk(toolCallId)
		}
	});

	let handoffMessageId = $state<string | null>(null);
	let browserPathRequest = $state.raw<BrowserPathRequest | null>(null);

	function reportBrowserShot(steps: readonly BrowserStep[], index: number) {
		const shot = steps[index].shot;
		if (!shot) return;
		browserPathRequest = null;
		const extension = shot.mimeType.split('/')[1] ?? 'png';
		composerRef?.reportImage(reportRequest(steps, index), `browser-${index + 1}.${extension}`, {
			type: 'image',
			...shot
		});
	}

	function repeatBrowserPath(steps: readonly BrowserStep[]) {
		browserPathRequest = null;
		const { text, shots } = repeatRequest(steps);
		composerRef?.restoreQueue([{ text, images: shots.map((shot) => ({ type: 'image', ...shot })) }]);
	}
	let scrollEl: HTMLElement | null = $state(null);
	let contentEl: HTMLElement | null = $state(null);
	let userScrolledUp = $state(false);
	let awayFrom = $state<number | null>(null);
	$effect(() => {
		if (!userScrolledUp) awayFrom = null;
		else if (awayFrom === null) awayFrom = untrack(() => session.entries.length);
	});
	const newMessages = $derived.by(() => {
		if (awayFrom === null) return 0;
		let count = 0;
		for (let i = session.entries.length - 1; i >= awayFrom; i--) {
			const entry = session.entries[i];
			if (entry.kind === 'user' || (entry.kind === 'assistant' && entry.hasResponseContent)) count++;
		}
		return count;
	});
	let windowVisible = $state(false);
	// Una sola chat e' a schermo per corsia, ma il guscio monta una `Chat` per
	// ogni corsia e progetto: i tre listener globali e la sottoscrizione del
	// trascinamento nativo valgono solo per quella visibile (S5-05). La chat
	// nascosta li accende quando torna davanti, quindi `windowVisible` riparte
	// gia' allineato e non serve aspettare un cambio di fuoco.
	$effect(() => {
		if (!visible) {
			windowVisible = false;
			return;
		}
		const update = () => { windowVisible = document.visibilityState === 'visible' && document.hasFocus(); };
		update();
		document.addEventListener('visibilitychange', update);
		window.addEventListener('focus', update);
		window.addEventListener('blur', update);
		return () => {
			document.removeEventListener('visibilitychange', update);
			window.removeEventListener('focus', update);
			window.removeEventListener('blur', update);
		};
	});
	$effect(() => {
		const sessionId = session.sessionId;
		const completion = sessionCompletions.get(sessionId);
		if (!sessionId || !completion || completion.seen || !visible || !windowVisible ||
			userScrolledUp || !scrollEl || session.isStreaming || session.backgroundPending ||
			session.isRebuildingTranscript) return;
		let cancelled = false;
		let frame = 0;
		void svelteTick().then(() => {
			if (cancelled) return;
			frame = requestAnimationFrame(() => {
				if (cancelled || !scrollEl || document.visibilityState !== 'visible' || !document.hasFocus()) return;
				if (scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <= SCROLL_THRESHOLD) {
					sessionCompletions.markSeen(sessionId, completion.id);
				}
			});
		});
		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
		};
	});
	let pinned = true;
	let rafId = 0;
	let askMinimizedRequestId = $state<string | null>(null);
	const askMinimized = $derived(
		session.pendingUi !== null && session.pendingUi.requestId === askMinimizedRequestId
	);
	function minimizeAsk() {
		if (!session.pendingUi) return;
		askMinimizedRequestId = session.pendingUi.requestId;
		focusComposerSoon();
	}
	function openAsk() {
		askMinimizedRequestId = null;
	}
	// Raw: la bozza e' immutabile e la sua identita' serve al modulo per
	// riconoscere la propria modifica che ritorna.
	let currentFormDraft = $state.raw<AskFormDraft | null>(null);

	// Spostamento della chat (R-MI-102): il pannello che decide sta nel velo;
	// qui restano la fascia delle attese lunghe, gli annunci e la riga di
	// arrivo. Lo stato vive fuori dalle rune: la revisione e' il segnale.
	let moveRevision = $state(0);
	$effect(() => subscribeLaneMoves(() => (moveRevision += 1)));
	const moves = $derived.by(() => {
		void moveRevision;
		return laneMoves(session.sessionKey);
	});
	const movedNotice = $derived.by(() => {
		void moveRevision;
		return machineSwitchNotice(session.sessionKey);
	});
	/** Esito dello spostamento incerto: qui non si scrive finche' non si sa. */
	const moveLocks = $derived(moves.panel?.view.outcome?.locks ?? false);

	function pillText({ view }: LaneMove): string {
		const machine = view.from.name;
		if (view.request?.interrupt === 'stopping') return m.move_pill_stopping({ machine });
		if (view.request?.interrupt && view.request.block?.reason === 'agent') return m.move_pill_wait({ machine });
		return m.move_pill_ask({ machine });
	}

	$effect(() => {
		const reqId = session.pendingUi?.requestId;
		const formReq = session.pendingUi?.form;
		if (reqId && formReq) {
			const existing = promptBus.getFormDraft(reqId);
			currentFormDraft = existing ?? createAskFormDraft(formReq);
		} else {
			currentFormDraft = null;
		}
	});

	$effect(() => {
		const unsub = promptBus.subscribe((pendings) => {
			const reqId = session.pendingUi?.requestId;
			if (!reqId || !session.pendingUi?.form) return;
			const found = pendings.find((p) => p.requestId === reqId);
			const draft = found?.formDraft ?? promptBus.getFormDraft(reqId);
			if (draft) {
				currentFormDraft = draft;
			}
		});
		return unsub;
	});
	const subagentPeek = new SubagentPeek();
	// A riquadro chiuso non si legge nulla; all'apertura l'indice e' quello del transcript.
	const subagentOutcomes = $derived(
		subagentPeek.open ? outcomeIndexFor(session).outcomes(session.entries) : new Map<never, never>()
	);
	const subagentSpawns = $derived(subagentPeek.open ? outcomeIndexFor(session).spawns(session.entries) : []);
	// Falliti per primi, come i segni sopra il composer.
	const SUBAGENT_ORDER = ['failed', 'running', 'pending', 'completed', 'aborted'];
	const peekSubagents = $derived.by(() => {
		if (!subagentPeek.open) return [];
		const list = subagentPeek.ids === null
			? [...session.subagents]
			: subagentRoster(subagentPeek.ids, session.subagents, subagentSpawns, subagentOutcomes, session.isStreaming || session.backgroundPending);
		return list.sort((a, b) => SUBAGENT_ORDER.indexOf(a.status ?? 'pending') - SUBAGENT_ORDER.indexOf(b.status ?? 'pending'));
	});

	/** Client esterno che conduce questa conversazione (R-AGA-27). */
	const controller = $derived(readOnly ? null : agentControl.controllerOf(session.sessionId));
	function takeControl() {
		agentControl.takeByUser(session.sessionId);
		void svelteTick().then(() => composerRef?.focus());
	}

	// --- Obiettivo (goal mode) ------------------------------------------------
	// L'intervista dell'obiettivo guidato prende il posto del composer; l'obiettivo
	// avviato vive nel banner in cima. Un obiettivo completato resta nel banner
	// (verde, chiudibile) anche dopo che omp lo toglie dallo stato della sessione.
	const guidedAsking = $derived(
		session.guidedGoal !== null &&
			(session.guidedGoal.phase === 'asking' || session.guidedGoal.phase === 'idea') &&
			session.pendingUi === null
	);
	let finishedGoal = $state<Goal | null>(null);
	let lastGoalSeen: Goal | null = null;
	let lastGoalSession: string | null = null;
	$effect(() => {
		const current = session.goal?.goal ?? null;
		const sessionId = session.sessionId ?? null;
		if (sessionId !== lastGoalSession) {
			lastGoalSession = sessionId;
			lastGoalSeen = null;
			finishedGoal = null;
		}
		if (current) {
			if (current.status !== 'complete') finishedGoal = null;
			lastGoalSeen = current;
		} else {
			if (lastGoalSeen?.status === 'complete') finishedGoal = lastGoalSeen;
			lastGoalSeen = null;
		}
	});
	const bannerGoal = $derived.by(() => {
		const current = session.goal?.goal ?? null;
		if (current && current.status !== 'dropped') return current;
		return finishedGoal;
	});
	let goalOpBusy = $state(false);
	async function goalOp(run: () => Promise<boolean>) {
		if (goalOpBusy) return;
		goalOpBusy = true;
		try {
			await run();
		} finally {
			goalOpBusy = false;
		}
	}
	let quotaSwitching = $state(false);
	// La quota che arriva risveglia i messaggi parcheggiati «al reset».
	$effect(() => {
		void quotaStore.reports;
		void quotaStore.status;
		scheduledMessages.start();
		scheduledMessages.pump();
	});
	const quotaInfo = $derived.by(() => {
		const bq = session.blockedQuotaState;
		if (!bq || bq.dismissed) return undefined;
		const suggested = bq.suggestedModel;
		return {
			kind: bq.reasonKind === 'quota_exhausted' ? ('exhausted' as const) : ('limit' as const),
			title: bq.title,
			message: bq.message,
			diagnostic: bq.rawError,
			switchLabel: suggested ? m.chat_v2_tray_quota_switch({ model: suggested.modelName }) : undefined,
			switching: quotaSwitching,
			onSwitch: suggested
				? async () => {
						if (quotaSwitching) return;
						quotaSwitching = true;
						try {
							await session.applyQuotaRecovery(suggested.selector, suggested.thinking);
						} finally {
							quotaSwitching = false;
						}
				  }
				: undefined,
			onChooseModel: () => modelSettingsStore.openPicker(),
			onDismiss: () => session.dismissBlockedQuota(),
			// Coda al reset (Gate R35): la sessione si rimette in testa
			// alla coda e riprende con `/retry` quando il provider si resetta.
			waitResetLabel:
				bq.reasonKind === 'quota_exhausted' && session.sessionId && !session.labConfig
					? waitResetLabel(bq.failedSelector)
					: undefined,
			onWaitReset: () =>
				window.dispatchEvent(
					new CustomEvent('studio-quota-wait-reset', {
						detail: { projectId: session.projectKey, laneId: session.laneId ?? 'main' }
					})
				)
		};
	});
	const resetCandidate = $derived.by(() => {
		const bq = session.blockedQuotaState;
		const blockedProvider =
			bq && !bq.dismissed && bq.reasonKind === 'quota_exhausted'
				? bq.failedProvider
				: session.usageLimit?.stage === 'wrap_up'
					? session.model?.provider
					: undefined;
		return quotaStore.activeResetCandidate({
			activeProvider: session.model?.provider ?? activeQuotaStore.activeProvider,
			activeAccountEmail: activeQuotaStore.info.accountEmail,
			activeBlockedProvider: blockedProvider,
			suppressForSessionPrompt: isAutoRedeemSessionPrompt(session.pendingUi?.title)
		});
	});

	function waitResetLabel(selector: string | undefined): string {
		const fallback = session.usageLimit?.resetsAtSec ? session.usageLimit.resetsAtSec * 1000 : undefined;
		const when = scheduleStore.previewResetWhen(selector, fallback);
		return when ? m.schedule_quota_wait_reset({ when }) : m.schedule_quota_wait_reset_plain();
	}

	// Domanda a margine a riquadro chiuso: riga nel vassoio con «Apri».
	const btwTray = $derived.by(() => {
		const record = session.btw.trayRecord;
		if (!record) return undefined;
		const status = btwLatestTurn(record).status;
		return {
			question: record.question,
			state: isBtwRunning(record) ? ('running' as const) : status === 'complete' ? ('ready' as const) : ('stopped' as const),
			onOpen: () => session.btw.setOpen(true),
			onDismiss: () => session.btw.dismissTray()
		};
	});

	function focusComposerSoon() {
		if (visible && document.hasFocus()) void svelteTick().then(() => composerRef?.focus());
	}

	let lastScrollTop = 0;
	/** Ultimo gesto dell'utente che puo' aver mosso lo scorrimento, inerzia compresa. */
	let lastScrollGesture = 0;
	const SCROLL_GESTURE_MS = 1500;
	const FIND_GESTURE_MS = 60_000;
	// Soglia in pixel per considerare l'utente "al fondo" (tolleranza subpixel e font scaling).
	const SCROLL_THRESHOLD = 40;

	function requestScrollToBottom() {
		if (!visible || !scrollEl || !pinned || userScrolledUp) return;
		// Anche con movimento ridotto si passa dallo stesso rAF: una scrittura
		// per frame invece di una lettura di layout a ogni callback del
		// ResizeObserver, cosi' le due varianti seguono lo streaming allo stesso modo.
		if (rafId) return;
		rafId = requestAnimationFrame(() => {
			rafId = 0;
			if (!visible || !scrollEl || !pinned || userScrolledUp) return;
			const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
			if (Math.abs(scrollEl.scrollTop - maxScroll) >= 1) {
				scrollEl.scrollTop = maxScroll;
				lastScrollTop = scrollEl.scrollTop;
			}
		});
	}

	/**
	 * `smooth` vale solo per il salto chiesto dall'utente: l'autoscroll deve
	 * restare istantaneo, altrimenti inseguirebbe il testo in arrivo. Con
	 * movimento ridotto, o mentre l'agente lavora, si salta subito.
	 */
	function scrollToBottom(smooth = false) {
		if (!visible || !scrollEl) return;
		if (historyStart !== null) {
			historyStart = null;
			const token = ++timelineSeekToken;
			void svelteTick().then(() => {
				if (token === timelineSeekToken) scrollToBottom();
			});
			return;
		}
		timelineBack = null;
		readingLocked = false;
		pinned = true;
		userScrolledUp = false;
		if (rafId) {
			cancelAnimationFrame(rafId);
			rafId = 0;
		}
		const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
		if (smooth && !motionReduced() && !session.isStreaming && !session.backgroundPending) {
			scrollEl.scrollTo({ top: maxScroll, behavior: 'smooth' });
		} else {
			scrollEl.scrollTop = maxScroll;
		}
		lastScrollTop = scrollEl.scrollTop;
	}

	// --- Cronologia conversazione -------------------------------------------
	// Rotaia dei tick a destra, richiesta fissata in alto e ritorno al punto
	// di lettura. I segnalibri arrivano da Transcript (storia intera, voci
	// nascoste escluse); qui si misurano le righe realmente nel DOM, cosi'
	// una sessione lunga carica le finestre precedenti solo quando si salta
	// davvero a un messaggio vecchio.
	let timelineMarks = $state.raw<TimelineMark[]>([]);
	let historyStart = $state<number | null>(null);
	let readingLocked = false;
	type ReadingPoint = TimelineReturnPoint & { start: number | null; follow: boolean };
	let readingEl: HTMLElement | null = $state(null);
	let ticksEl: HTMLElement | null = $state(null);
	let peekEl: HTMLElement | null = $state(null);
	let activeTimelineIndex = $state(-1);
	let hoverTimelineIndex = $state<number | null>(null);
	let pinnedTimelineIndex = $state(-1);
	let timelineBack = $state<ReadingPoint | null>(null);
	let timelinePeekTop = $state(0);
	/** Posizione di ogni tacca nella traccia (0..1), dalla riga reale nel contenuto. */
	let timelineTickRatios = $state.raw<number[]>([]);
	let scrollThumbTop = $state(0);
	let scrollThumbHeight = $state(24);
	let scrollMetricsScrollable = $state(false);
	let scrollMetricsFrame = 0;
	let thumbDrag: { pointerId: number; startY: number; startScrollTop: number } | null = null;
	let thumbDragging = $state(false);

	let readingWidth = $state(0);
	const readableColumn = $derived(settingsStore.general.chatWidth === 'readable');
	// La colonna di lettura e il composer restano della stessa larghezza e
	// centrati sullo stesso asse (D086). Quando il pannello non ha spazio per
	// tenere la rotaia fuori dalla colonna, la colonna si restringe quanto
	// basta a lasciare una gutter dedicata a destra, cosi' le tacche non
	// coprono mai la prosa.
	const columnInset = $derived.by(() => {
		if (!readableColumn || readingWidth <= 0) return 0;
		const column = Math.min(720, Math.max(0, readingWidth - 56));
		return Math.max(0, (readingWidth - column) / 2);
	});
	const railRight = $derived.by(() => {
		if (readableColumn) return Math.max(0, columnInset - 40);
		return readingWidth > 0 && readingWidth < 640 ? 4 : 10;
	});
	const pinRight = $derived.by(() => {
		if (readableColumn) return Math.max(railRight + 42, columnInset + 12);
		return readingWidth > 0 && readingWidth < 640 ? 44 : 52;
	});
	const peekRight = $derived(railRight + 34);
	const transcriptPadRight = $derived(
		readableColumn ? 'var(--space-3)' : `calc(${railRight}px + 42px)`
	);
	const scrollBottomRight = $derived(columnInset + 48);

	let timelineMetrics: TimelineMetric[] = [];
	let timelineMeasureFrame = 0;
	let timelineThrottleTimer: ReturnType<typeof setTimeout> | null = null;
	/** Durante lo streaming l'altezza cresce a ogni frame: misurare la rotaia a ogni resize era lavoro di layout inutile. */
	const STREAM_TIMELINE_MEASURE_MS = 400;
	let timelineScrub: { point: ReadingPoint; index: number } | null = null;
	let timelineScrubPointerId: number | null = null;
	let timelineKeyIndex = 0;
	let timelineSeekToken = 0;

	type TimelineSaveMode = 'replace' | 'none';

	const hoveredTimelineMark = $derived(
		hoverTimelineIndex !== null ? timelineMarks[hoverTimelineIndex] ?? null : null
	);
	const pinnedTimelineMark = $derived(
		pinnedTimelineIndex >= 0 ? timelineMarks[pinnedTimelineIndex] ?? null : null
	);
	const hoveredTimelineText = $derived.by(() => {
		const mark = hoveredTimelineMark;
		return mark ? markPreview(mark) : '';
	});
	const hoveredTimelineTime = $derived.by(() => {
		const mark = hoveredTimelineMark;
		return mark ? untrack(() => timelineMarkTime(mark.entry)) : '';
	});
	const pinnedTimelineText = $derived.by(() => {
		const mark = pinnedTimelineMark;
		return mark ? untrack(() => timelineMarkText(mark.entry)) : '';
	});
	const pinnedTimelineTime = $derived.by(() => {
		const mark = pinnedTimelineMark;
		return mark ? untrack(() => timelineMarkTime(mark.entry)) : '';
	});
	const activeTimelineAria = $derived.by(() => {
		const mark = activeTimelineIndex >= 0 ? timelineMarks[activeTimelineIndex] : undefined;
		if (!mark) return m.chat_timeline_aria();
		const label = timelineKindLabel(mark.kind);
		const text = markPreview(mark).slice(0, 100);
		return text ? `${label} · ${text}` : label;
	});

	function markPreview(mark: TimelineMark): string {
		if (mark.kind === 'activity' && mark.entry.kind === 'tool') return mark.entry.toolName;
		return mark.preview ?? untrack(() => timelineMarkText(mark.entry));
	}

	function timelineKindLabel(kind: TimelineMarkKind): string {
		if (kind === 'user') return m.chat_timeline_kind_user();
		if (kind === 'ask') return m.chat_timeline_kind_ask();
		if (kind === 'answer') return m.chat_timeline_answer();
		if (kind === 'code') return m.chat_timeline_code();
		if (kind === 'activity') return m.chat_timeline_activity();
		return m.chat_timeline_kind_assistant();
	}

	function receiveTimelineMarks(marks: TimelineMark[]) {
		timelineMarks = marks;
		if (marks.length === 0) {
			activeTimelineIndex = -1;
			pinnedTimelineIndex = -1;
			hoverTimelineIndex = null;
			timelineBack = null;
			timelineTickRatios = [];
			return;
		}
		if (marks.length !== timelineTickRatios.length) timelineTickRatios = [];
		if (activeTimelineIndex >= marks.length) activeTimelineIndex = marks.length - 1;
		if (pinnedTimelineIndex >= marks.length) pinnedTimelineIndex = -1;
		if (hoverTimelineIndex !== null && hoverTimelineIndex >= marks.length) {
			hoverTimelineIndex = null;
		}
	}

	function findTimelineRow(entryId: number): HTMLElement | null {
		if (!scrollEl) return null;
		return scrollEl.querySelector<HTMLElement>(`[data-entry-id="${entryId}"]`);
	}

	function markTarget(
		row: HTMLElement,
		mark: TimelineMark,
		open = false,
		codeBlocks?: Map<HTMLElement, NodeListOf<HTMLElement>>
	): HTMLElement | null {
		if (mark.kind === 'answer') {
			const details = row.querySelector('details');
			if (details && open) details.open = true;
			if (!details?.open) return null;
			return row.querySelector<HTMLElement>('[data-ask-answer]');
		}
		if (mark.codeIndex !== undefined) {
			let blocks = codeBlocks?.get(row);
			if (!blocks) {
				blocks = row.querySelectorAll<HTMLElement>('.markdown-wrap .code-block, .markdown-wrap .mermaid-card, .markdown-wrap .file-chips-block');
				codeBlocks?.set(row, blocks);
			}
			return blocks[mark.codeIndex] ?? null;
		}
		return row;
	}

	function measureTimeline() {
		timelineMeasureFrame = 0;
		if (!scrollEl || !visible) {
			timelineMetrics = [];
			timelineTickRatios = [];
			return;
		}
		const marks = timelineMarks;
		if (marks.length === 0) {
			timelineMetrics = [];
			timelineTickRatios = [];
			applyTimelineScrollState();
			return;
		}
		const scrollRect = scrollEl.getBoundingClientRect();
		const scrollTop = scrollEl.scrollTop;
		const scrollHeight = Math.max(1, scrollEl.scrollHeight);
		const rows = scrollEl.querySelectorAll<HTMLElement>('[data-entry-id]');
		const byId = new Map<number, HTMLElement>();
		for (const row of rows) {
			const id = Number(row.dataset.entryId);
			if (!Number.isFinite(id) || byId.has(id)) continue;
			byId.set(id, row);
		}
		const rowGeometries = new Map<number, { top: number; height: number }>();
		// Un messaggio con molti blocchi di codice ha una tacca per blocco:
		// l'elenco si cerca una volta per riga, non una per tacca.
		const codeBlocks = new Map<HTMLElement, NodeListOf<HTMLElement>>();
		const ratios = new Array<number>(marks.length).fill(0);
		const loaded = new Set<number>();
		const metrics: TimelineMetric[] = [];
		for (let index = 0; index < marks.length; index++) {
			const mark = marks[index];
			const row = byId.get(mark.entryId);
			if (!row) continue;
			let rowGeometry = rowGeometries.get(mark.entryId);
			if (rowGeometry === undefined) {
				const rowRect = row.getBoundingClientRect();
				rowGeometry = {
					top: rowRect.top - scrollRect.top + scrollTop,
					height: rowRect.height
				};
				rowGeometries.set(mark.entryId, rowGeometry);
			}
			// Centro della riga: una risposta alta che copre la vista resta
			// comunque dentro la porzione del cursore (non solo la sua testa).
			const rowCenter = rowGeometry.top + rowGeometry.height / 2;
			ratios[index] = Math.min(1, Math.max(0, rowCenter / scrollHeight));
			loaded.add(index);
			const target = markTarget(row, mark, false, codeBlocks);
			if (!target) continue;
			const rect = target.getBoundingClientRect();
			const top = rect.top - scrollRect.top + scrollTop;
			metrics.push({
				index,
				entryId: mark.entryId,
				top,
				bottom: top + rect.height,
				height: rect.height
			});
		}
		// Le voci fuori dalla finestra caricata non hanno una riga nel DOM:
		// si interpolano tra le tacche caricate per non perdere la storia.
		if (loaded.size === 0) {
			for (let index = 0; index < marks.length; index++) {
				ratios[index] = marks.length > 1 ? index / (marks.length - 1) : 0;
			}
		} else if (loaded.size < marks.length) {
			const loadedIndices: number[] = [];
			for (let index = 0; index < marks.length; index++) {
				if (loaded.has(index)) loadedIndices.push(index);
			}
			const firstLoaded = loadedIndices[0];
			const lastLoaded = loadedIndices[loadedIndices.length - 1];
			const firstEntry = marks[firstLoaded].entryIndex;
			const lastEntry = marks[lastLoaded].entryIndex;
			const startEntry = marks[0].entryIndex;
			const endEntry = marks[marks.length - 1].entryIndex;
			let cursor = 0;
			for (let index = 0; index < marks.length; index++) {
				if (loaded.has(index)) continue;
				const entryIndex = marks[index].entryIndex;
				if (index < firstLoaded) {
					const span = Math.max(1, firstEntry - startEntry);
					ratios[index] =
						ratios[firstLoaded] * Math.min(1, Math.max(0, (entryIndex - startEntry) / span));
				} else if (index > lastLoaded) {
					const span = Math.max(1, endEntry - lastEntry);
					ratios[index] =
						ratios[lastLoaded] +
						(1 - ratios[lastLoaded]) * Math.min(1, Math.max(0, (entryIndex - lastEntry) / span));
				} else {
					while (cursor < loadedIndices.length - 1 && loadedIndices[cursor + 1] < index) cursor++;
					const before = loadedIndices[cursor];
					const after = loadedIndices[cursor + 1] ?? before;
					const beforeEntry = marks[before].entryIndex;
					const afterEntry = marks[after].entryIndex;
					const span = Math.max(1, afterEntry - beforeEntry);
					const t = Math.min(1, Math.max(0, (entryIndex - beforeEntry) / span));
					ratios[index] = ratios[before] + (ratios[after] - ratios[before]) * t;
				}
			}
		}
		let ratiosChanged = timelineTickRatios.length !== ratios.length;
		if (!ratiosChanged) {
			for (let index = 0; index < ratios.length; index++) {
				if (timelineTickRatios[index] !== ratios[index]) {
					ratiosChanged = true;
					break;
				}
			}
		}
		if (ratiosChanged) timelineTickRatios = ratios;
		metrics.sort((a, b) => a.top - b.top);
		timelineMetrics = metrics;
		applyTimelineScrollState();
	}

	function scheduleTimelineMeasure() {
		if (!visible || timelineMeasureFrame) return;
		timelineMeasureFrame = requestAnimationFrame(() => {
			timelineMeasureFrame = 0;
			measureTimeline();
		});
	}

	/**
	 * Mentre arriva testo la coda cresce a ogni frame: la rotaia si rimisura a
	 * intervalli brevi invece che a ogni resize, e un ultimo giro alla fine
	 * dello stream riallinea le tacche al contenuto definitivo.
	 */
	function scheduleStreamingTimelineMeasure() {
		if (!visible) return;
		if (!session.isStreaming) {
			scheduleTimelineMeasure();
			return;
		}
		if (timelineThrottleTimer !== null) return;
		timelineThrottleTimer = setTimeout(() => {
			timelineThrottleTimer = null;
			if (!visible || !session.isStreaming) return;
			scheduleTimelineMeasure();
		}, STREAM_TIMELINE_MEASURE_MS);
	}

	/**
	 * Geometria del cursore della rotaia: porzione visibile del contenuto
	 * (posizione = scrollTop/scrollHeight, altezza = clientHeight/scrollHeight,
	 * minimo 24 px). Si legge in un solo rAF per non forzare layout a ogni
	 * evento di scorrimento e usa l'altezza reale delle righe (D089).
	 */
	function updateScrollMetrics() {
		if (!scrollEl) {
			scrollMetricsScrollable = false;
			return;
		}
		const scrollHeight = scrollEl.scrollHeight;
		const clientHeight = scrollEl.clientHeight;
		const trackHeight = ticksEl?.clientHeight ?? Math.max(0, (readingEl?.clientHeight ?? 0) - 29);
		if (scrollHeight <= clientHeight + 1 || trackHeight <= 0) {
			scrollMetricsScrollable = false;
			return;
		}
		const ratio = clientHeight / scrollHeight;
		const thumbHeight = Math.min(trackHeight, Math.max(24, ratio * trackHeight));
		const maxTop = Math.max(0, trackHeight - thumbHeight);
		const rawTop = (scrollEl.scrollTop / scrollHeight) * trackHeight;
		const thumbTop = Math.min(maxTop, Math.max(0, rawTop));
		scrollMetricsScrollable = true;
		if (scrollThumbHeight !== thumbHeight) scrollThumbHeight = thumbHeight;
		if (scrollThumbTop !== thumbTop) scrollThumbTop = thumbTop;
	}

	function scheduleScrollMetrics() {
		if (!visible || scrollMetricsFrame) return;
		scrollMetricsFrame = requestAnimationFrame(() => {
			scrollMetricsFrame = 0;
			updateScrollMetrics();
		});
	}

	function applyTimelineScrollState() {
		if (!scrollEl || timelineMarks.length === 0) {
			if (pinnedTimelineIndex !== -1) pinnedTimelineIndex = -1;
			if (activeTimelineIndex !== -1) activeTimelineIndex = -1;
			return;
		}
		const top = scrollEl.scrollTop;
		let pinned = pickTimelinePinnedIndex(timelineMarks, timelineMetrics, top);
		// In una sessione lunga la finestra caricata puo' iniziare dopo una
		// richiesta dell'utente: finche' non la si carica, la barra in alto
		// ricorda l'ultima richiesta precedente invece di sparire.
		if (pinned === -1 && timelineMetrics.length > 0 && (historyStart ?? session.entries.length - session.visibleCount) > 0) {
			const firstLoaded = timelineMetrics[0].index;
			const visibleRequest = timelineMetrics.some(metric =>
				metric.top <= top + 80 && timelineMarks[metric.index]?.kind === 'user');
			for (let index = firstLoaded - 1; !visibleRequest && index >= 0; index--) {
				if (timelineMarks[index]?.kind === 'user') {
					pinned = index;
					break;
				}
			}
		}
		if (pinnedTimelineIndex !== pinned) pinnedTimelineIndex = pinned;
		const active = pickTimelineActiveIndex(
			timelineMarks,
			timelineMetrics,
			top,
			historyStart === null ? scrollEl.scrollHeight : Infinity,
			scrollEl.clientHeight,
			pinned >= 0
		);
		if (activeTimelineIndex !== active) activeTimelineIndex = active;
	}

	function captureTimelinePoint(): ReadingPoint {
		// Il delta va riferito alla riga, anche se il tick attivo e' un
		// sottoblocco (codice o risposta) della stessa riga.
		// Se e' visibile un elemento non indicizzato (ad es. un todo),
		// preferiamo la sua riga al segnalibro di molte righe prima.
		if (scrollEl) {
			const view = scrollEl.getBoundingClientRect();
			const top = document.elementFromPoint(view.left + 18, view.top + 2)?.closest<HTMLElement>('.entry-row[data-entry-id]');
			if (top && scrollEl.contains(top)) {
				return { entryId: Number(top.dataset.entryId), gap: view.top - top.getBoundingClientRect().top,
					y: scrollEl.scrollTop, start: historyStart, follow: pinned && !userScrolledUp };
			}
		}
		const point = timelineReturnPoint(timelineMetrics, scrollEl?.scrollTop ?? 0);
		const row = point.entryId !== null ? findTimelineRow(point.entryId) : null;
		if (row && scrollEl) point.gap = scrollEl.getBoundingClientRect().top - row.getBoundingClientRect().top;
		return { ...point, start: historyStart, follow: pinned && !userScrolledUp };
	}

	async function scrollToTimelinePoint(point: ReadingPoint) {
		const token = ++timelineSeekToken;
		let start = point.start;
		if (!point.follow && point.entryId !== null && !findTimelineRow(point.entryId)) {
			const index = session.entries.findIndex((entry: TranscriptEntry) => entry.id === point.entryId);
			if (index >= 0 && (start === null || index < start || index >= start + RENDER_WINDOW)) start = windowFor(index);
		}
		if (historyStart !== start) {
			historyStart = start;
			await svelteTick();
			if (token !== timelineSeekToken) return;
		}
		readingLocked = !point.follow;
		pinned = point.follow;
		userScrolledUp = !point.follow;
		if (!scrollEl) return;
		let target = point.y;
		if (point.entryId !== null) {
			const row = findTimelineRow(point.entryId);
			if (row) {
				const rowRect = row.getBoundingClientRect();
				const scrollRect = scrollEl.getBoundingClientRect();
				const rowTop = rowRect.top - scrollRect.top + scrollEl.scrollTop;
				target = rowTop + point.gap;
			}
		}
		scrollEl.scrollTop = point.follow ? scrollEl.scrollHeight : Math.max(0, target);
		lastScrollTop = scrollEl.scrollTop;
		scheduleTimelineMeasure();
	}

	function restoreTimelineBack() {
		const point = timelineBack;
		if (!point) return;
		scrollToTimelinePoint(point);
		timelineBack = null;
		scheduleTimelineMeasure();
	}

	// Un salto distante non deve montare tutte le righe intermedie.
	// La pagina di lettura e' locale alla vista: non sposta la coda live.
	function windowFor(index: number) {
		return index >= session.entries.length - session.visibleCount
			? null : Math.max(0, index - Math.floor(RENDER_WINDOW / 2));
	}

	function pauseForReading() {
		readingLocked = true;
		pinned = false;
		userScrolledUp = true;
	}

	async function pageHistory(index: number) {
		if (!scrollEl) return;
		const token = ++timelineSeekToken;
		pauseForReading();
		const previous = index < (historyStart ?? session.entries.length - session.visibleCount);
		historyStart = previous ? Math.max(0, index + 1 - RENDER_WINDOW) : windowFor(index);
		await svelteTick();
		if (token !== timelineSeekToken || !scrollEl) return;
		const entry = session.entries[index];
		const row = entry && findTimelineRow(entry.id);
		scrollEl.scrollTop = row ? row.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop - 60 :
			previous ? scrollEl.scrollHeight : 0;
		scheduleTimelineMeasure();
	}

	async function seekTimelineMark(index: number, save: TimelineSaveMode) {
		const mark = timelineMarks[index];
		if (!mark || !scrollEl) return;
		const token = ++timelineSeekToken;
		let point: ReadingPoint | null = null;
		if (save === 'replace') {
			measureTimeline();
			point = captureTimelinePoint();
		}
		pauseForReading();
		let row = findTimelineRow(mark.entryId);
		if (!row) {
			historyStart = windowFor(mark.entryIndex);
			await svelteTick();
			if (token !== timelineSeekToken || !scrollEl) return;
			row = findTimelineRow(mark.entryId);
		}
		if (row) row = markTarget(row, mark, true) ?? row;
		if (!row) {
			// Voce nascosta nella finestra corrente o non piu' raggiungibile:
			// si torna dov'era la lettura e non si lascia un ritorno fittizio.
			if (point) {
				scrollToTimelinePoint(point);
				scheduleTimelineMeasure();
			}
			return;
		}
		if (save === 'replace' && point) timelineBack = point;
		const offset = mark.kind === 'user' ? 14 : 76;
		const rowRect = row.getBoundingClientRect();
		const scrollRect = scrollEl.getBoundingClientRect();
		scrollEl.scrollTop = Math.max(
			0,
			scrollEl.scrollTop + (rowRect.top - scrollRect.top) - offset
		);
		lastScrollTop = scrollEl.scrollTop;
		if (!motionReduced()) {
			row.classList.remove('timeline-land');
			void row.offsetWidth;
			row.classList.add('timeline-land');
			window.setTimeout(() => row.classList.remove('timeline-land'), 1100);
		}
		scheduleTimelineMeasure();
	}

	/** Raggio di aggancio del puntatore a una tacca, in pixel. */
	const TICK_HIT_RADIUS = 5;

	function tickRatio(index: number): number {
		const ratio = timelineTickRatios[index];
		if (ratio !== undefined) return ratio;
		const count = timelineMarks.length;
		return count > 1 ? index / (count - 1) : 0;
	}

	function nearestTickIndex(clientY: number): { index: number; distance: number } | null {
		const count = timelineMarks.length;
		if (count === 0 || !ticksEl) return null;
		const rect = ticksEl.getBoundingClientRect();
		if (rect.height <= 0) return null;
		const yOf = (index: number) => rect.top + tickRatio(index) * rect.height;
		let lo = 0;
		let hi = count - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (yOf(mid) < clientY) lo = mid + 1;
			else hi = mid;
		}
		let best = lo;
		let bestDistance = Math.abs(yOf(lo) - clientY);
		if (lo > 0) {
			const distance = Math.abs(yOf(lo - 1) - clientY);
			if (distance < bestDistance) {
				best = lo - 1;
				bestDistance = distance;
			}
		}
		if (lo + 1 < count) {
			const distance = Math.abs(yOf(lo + 1) - clientY);
			if (distance < bestDistance) {
				best = lo + 1;
				bestDistance = distance;
			}
		}
		return { index: best, distance: bestDistance };
	}

	/** Clic sulla rotaia fuori da tacche e cursore: centra la vista sul punto (minimap). */
	function jumpToRailPoint(clientY: number) {
		if (!scrollEl || !ticksEl) return;
		const rect = ticksEl.getBoundingClientRect();
		if (rect.height <= 0) return;
		const fraction = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
		const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
		if (maxScroll <= 0) return;
		const point = captureTimelinePoint();
		pauseForReading();
		timelineBack = point;
		const target = fraction * scrollEl.scrollHeight - scrollEl.clientHeight / 2;
		scrollEl.scrollTop = Math.min(maxScroll, Math.max(0, target));
		lastScrollTop = scrollEl.scrollTop;
		scheduleScrollMetrics();
		scheduleTimelineMeasure();
	}

	function onTimelinePointerDown(event: PointerEvent) {
		if (event.button !== 0 || !ticksEl) return;
		const targetEl = event.target as Element | null;
		if (targetEl?.closest('.timeline-thumb')) {
			if (!scrollEl || !scrollMetricsScrollable) return;
			thumbDrag = {
				pointerId: event.pointerId,
				startY: event.clientY,
				startScrollTop: scrollEl.scrollTop
			};
			thumbDragging = true;
			hoverTimelineIndex = null;
			try {
				ticksEl.setPointerCapture(event.pointerId);
			} catch {
				// Cattura gia' persa: il trascinamento resta valido finche' arriva l'evento.
			}
			event.preventDefault();
			return;
		}
		const hit = timelineMarks.length > 0 ? nearestTickIndex(event.clientY) : null;
		if (hit && hit.distance <= TICK_HIT_RADIUS) {
			measureTimeline();
			const point = captureTimelinePoint();
			timelineScrub = { point, index: -1 };
			timelineScrubPointerId = event.pointerId;
			try {
				ticksEl.setPointerCapture(event.pointerId);
			} catch {
				// Puntatore gia' rilasciato: lo scrub resta valido finche' dura l'evento.
			}
			onTimelinePointerMove(event);
			return;
		}
		jumpToRailPoint(event.clientY);
	}

	function onTimelinePointerMove(event: PointerEvent) {
		if (thumbDrag && thumbDrag.pointerId === event.pointerId && scrollEl && ticksEl) {
			const dragRange = Math.max(1, ticksEl.clientHeight - scrollThumbHeight);
			const scrollRange = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
			const delta = ((event.clientY - thumbDrag.startY) / dragRange) * scrollRange;
			scrollEl.scrollTop = Math.min(
				scrollRange,
				Math.max(0, thumbDrag.startScrollTop + delta)
			);
			lastScrollTop = scrollEl.scrollTop;
			scheduleScrollMetrics();
			return;
		}
		if (!ticksEl || timelineMarks.length === 0) return;
		const hit = nearestTickIndex(event.clientY);
		if (!timelineScrub) {
			const nextHover = hit && hit.distance <= TICK_HIT_RADIUS ? hit.index : null;
			if (hoverTimelineIndex !== nextHover) hoverTimelineIndex = nextHover;
			return;
		}
		const index = hit ? hit.index : timelineScrub.index;
		if (hoverTimelineIndex !== index) hoverTimelineIndex = index;
		if (timelineScrub.index !== index) {
			timelineScrub.index = index;
			void seekTimelineMark(index, 'none');
		}
	}

	function onTimelinePointerUp(event: PointerEvent) {
		const target = event.currentTarget as HTMLElement;
		if (thumbDrag && thumbDrag.pointerId === event.pointerId) {
			thumbDrag = null;
			thumbDragging = false;
			try {
				if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
			} catch {
				// Cattura gia' persa: il cursore resta nella posizione raggiunta.
			}
			scheduleScrollMetrics();
			return;
		}
		if (timelineScrubPointerId !== null) {
			try {
				if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
			} catch {
				// Cattura gia' persa: si chiude comunque lo scrub.
			}
			timelineScrubPointerId = null;
		}
		if (!timelineScrub) return;
		const point = timelineScrub.point;
		timelineScrub = null;
		timelineBack = point;
		hoverTimelineIndex = null;
	}

	function onTimelinePointerCancel() {
		thumbDrag = null;
		thumbDragging = false;
		timelineScrubPointerId = null;
		if (timelineScrub) {
			scrollToTimelinePoint(timelineScrub.point);
			timelineScrub = null;
			scheduleTimelineMeasure();
		}
		hoverTimelineIndex = null;
	}

	function onTimelinePointerLeave() {
		if (!timelineScrub && !thumbDrag) hoverTimelineIndex = null;
	}

	function onTimelineBlur() {
		hoverTimelineIndex = null;
	}

	function onTimelineFocus() {
		timelineKeyIndex = activeTimelineIndex >= 0 ? activeTimelineIndex : 0;
	}

	function onTimelineKeyDown(event: KeyboardEvent) {
		if (timelineMarks.length === 0) return;
		if (timelineKeyIndex >= timelineMarks.length) timelineKeyIndex = timelineMarks.length - 1;
		if (timelineKeyIndex < 0) timelineKeyIndex = 0;
		if (event.key === 'Escape') {
			event.preventDefault();
			hoverTimelineIndex = null;
			restoreTimelineBack();
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			const save: TimelineSaveMode = timelineBack ? 'none' : 'replace';
			void seekTimelineMark(timelineKeyIndex, save);
			hoverTimelineIndex = null;
			return;
		}
		const steps: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 };
		let next = timelineKeyIndex;
		if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = timelineMarks.length - 1;
		else if (event.key in steps) next = timelineKeyIndex + steps[event.key];
		else return;
		event.preventDefault();
		timelineKeyIndex = Math.max(0, Math.min(timelineMarks.length - 1, next));
		hoverTimelineIndex = timelineKeyIndex;
		const save: TimelineSaveMode = timelineBack ? 'none' : 'replace';
		void seekTimelineMark(timelineKeyIndex, save);
	}

	function onPinbarClick() {
		if (pinnedTimelineIndex >= 0) void seekTimelineMark(pinnedTimelineIndex, 'replace');
	}

	function dismissTimelineBack() {
		timelineBack = null;
	}

	function resetTimelineState() {
		historyStart = null;
		readingLocked = false;
		timelineSeekToken += 1;
		timelineScrub = null;
		timelineScrubPointerId = null;
		timelineKeyIndex = 0;
		timelineMarks = [];
		timelineMetrics = [];
		timelineTickRatios = [];
		hoverTimelineIndex = null;
		pinnedTimelineIndex = -1;
		activeTimelineIndex = -1;
		timelineBack = null;
		thumbDrag = null;
		thumbDragging = false;
		if (timelineThrottleTimer !== null) {
			clearTimeout(timelineThrottleTimer);
			timelineThrottleTimer = null;
		}
		scheduleTimelineMeasure();
		scheduleScrollMetrics();
	}

	$effect(() => {
		if (!visible) return;
		void timelineMarks;
		scheduleTimelineMeasure();
		scheduleScrollMetrics();
	});

	// Fine dello streaming: la throttled measure durante il turno lascia il
	// posto a una misura immediata con l'altezza definitiva.
	$effect(() => {
		if (!visible) return;
		if (!session.isStreaming) scheduleTimelineMeasure();
	});

	$effect(() => {
		if (!ticksEl) return;
		scheduleScrollMetrics();
	});

	$effect(() => {
		const index = hoverTimelineIndex;
		if (index === null || !peekEl || !readingEl || !ticksEl) return;
		const count = timelineMarks.length;
		if (count === 0 || index >= count) return;
		const readingRect = readingEl.getBoundingClientRect();
		const railRect = ticksEl.getBoundingClientRect();
		const height = peekEl.offsetHeight;
		const railTop = railRect.top - readingRect.top;
		const center = railTop + railRect.height * tickRatio(index);
		const minTop = pinnedTimelineMark ? 64 : 4;
		const maxTop = Math.max(4, readingEl.clientHeight - height - 5);
		timelinePeekTop = Math.min(maxTop, Math.max(minTop, center - height / 2));
	});

	onDestroy(() => {
		if (timelineMeasureFrame) cancelAnimationFrame(timelineMeasureFrame);
		timelineMeasureFrame = 0;
		if (scrollMetricsFrame) cancelAnimationFrame(scrollMetricsFrame);
		scrollMetricsFrame = 0;
		if (timelineThrottleTimer !== null) {
			clearTimeout(timelineThrottleTimer);
			timelineThrottleTimer = null;
		}
		timelineSeekToken += 1;
	});

	function handleWheel(e: WheelEvent) {
		if (e.deltaY < 0 && scrollEl && scrollEl.scrollTop > 0) {
			pinned = false;
			userScrolledUp = true;
			if (rafId) {
				cancelAnimationFrame(rafId);
				rafId = 0;
			}
		}
	}

	function handleScroll() {
		if (!scrollEl) return;
		const currentScrollTop = scrollEl.scrollTop;
		const distance = scrollEl.scrollHeight - currentScrollTop - scrollEl.clientHeight;

		// Se l'utente e' entro la soglia dal fondo, si riaggancia automaticamente.
		if (historyStart !== null) {
			pauseForReading();
		} else if (distance <= SCROLL_THRESHOLD) {
			readingLocked = false;
			pinned = true;
			userScrolledUp = false;
		} else if (currentScrollTop < lastScrollTop - 2 && pinned && Date.now() - lastScrollGesture > SCROLL_GESTURE_MS) {
			// Nessuno ha scorso: e' il layout che si e' assestato (righe fuori
			// vista misurate, chat appena tornata a schermo). Si resta in fondo.
			requestScrollToBottom();
		} else if (currentScrollTop < lastScrollTop - 2) {
			if (distance >= scrollEl.clientHeight / 2) readingLocked = true;
			// Solo se lo scroll si muove effettivamente verso l'alto l'utente ha deciso
			// di allontanarsi dal fondo.
			pinned = false;
			userScrolledUp = true;
			if (rafId) {
				cancelAnimationFrame(rafId);
				rafId = 0;
			}
		}

		lastScrollTop = currentScrollTop;
		applyTimelineScrollState();
		scheduleScrollMetrics();
	}

	// Quando cambia la sessione attiva, ripristina l'ancoraggio in fondo.
	let lastSessionId: string | null = null;
	$effect(() => {
		const currentSessionId = session.sessionId ?? '';
		if (lastSessionId !== null && lastSessionId !== currentSessionId) {
			pinned = true;
			userScrolledUp = false;
			if (rafId) {
				cancelAnimationFrame(rafId);
				rafId = 0;
			}
			if (scrollEl && visible) {
				scrollEl.scrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
				lastScrollTop = scrollEl.scrollTop;
			}
			resetTimelineState();
		}
		lastSessionId = currentSessionId;
	});

	// Dissolvenza mirata dello switch di progetto/corsia: quando questa chat diventa
	// quella a schermo, rientrano a cascata le sole righe del transcript visibili.
	// Composer, vassoio e intestazioni restano fermi; una chat che nasce gia' visibile
	// (nuova corsia, avvio) non e' uno switch e non anima.
	let wasVisible: boolean | null = null;
	let switchHandled = 0;
	$effect(() => {
		const nowVisible = visible;
		const justShown = nowVisible && wasVisible === false;
		wasVisible = nowVisible;
		if (!justShown) return;
		const sw = pendingSwitch();
		if (!sw || sw.epoch === switchHandled) return;
		switchHandled = sw.epoch;
		void dissolveVisibleRows();
	});

	async function dissolveVisibleRows() {
		// Il frame dopo: la chat appena scoperta deve avere il layout per sapere cosa si vede.
		await svelteTick();
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		if (!scrollEl) return;
		const view = scrollEl.getBoundingClientRect();
		const rows = [...scrollEl.querySelectorAll<HTMLElement>('.entry-row')].filter((row) => {
			const box = row.getBoundingClientRect();
			return box.bottom > view.top && box.top < view.bottom;
		});
		dissolve(rows);
	}

	// Alla ripresa lo storico completo si aggiunge sopra la coda gia' a schermo:
	// chi ha gia' scorso verso l'alto resta sulla stessa riga.
	$effect.pre(() => {
		if (session.tailAdoptions === 0) return;
		untrack(() => {
			if (!scrollEl || !userScrolledUp) return;
			const fromBottom = scrollEl.scrollHeight - scrollEl.scrollTop;
			void svelteTick().then(() => {
				if (!scrollEl) return;
				scrollEl.scrollTop = scrollEl.scrollHeight - fromBottom;
				lastScrollTop = scrollEl.scrollTop;
			});
		});
	});

	// Una compattazione o ricostruzione puo' accorciare lo storico: se la pagina
	// di lettura non esiste piu' si torna alla coda. Finche' esiste resta ferma,
	// per non spostare chi sta rileggendo.
	$effect(() => {
		if (historyStart === null || historyStart < session.entries.length) return;
		resetTimelineState();
		pinned = true;
		userScrolledUp = false;
		void svelteTick().then(() => scrollToBottom());
	});

	// Quando viene seminato un nuovo prompt (lancio da coda), garantisce l'ancoraggio in fondo.
	$effect(() => {
		if (session.seededPrompt) {
			historyStart = null;
			readingLocked = false;
			timelineBack = null;
			pinned = true;
			userScrolledUp = false;
			if (rafId) {
				cancelAnimationFrame(rafId);
				rafId = 0;
			}
			if (scrollEl && visible) {
				scrollEl.scrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
				lastScrollTop = scrollEl.scrollTop;
			}
		}
	});

	// Autoscroll ancorato in fondo tramite ResizeObserver con coalescing per frame:
	// segue lo streaming e le rivelazioni (chatReveal) senza ritardo esponenziale.
	$effect(() => {
		if (!scrollEl || !visible) return;

		scrollEl.addEventListener('wheel', handleWheel, { passive: true });
		requestScrollToBottom();
		scheduleScrollMetrics();

		const resizeObserver = new ResizeObserver(() => {
			requestScrollToBottom();
			scheduleStreamingTimelineMeasure();
			scheduleScrollMetrics();
		});

		resizeObserver.observe(scrollEl);
		if (contentEl) {
			resizeObserver.observe(contentEl);
		}
		return () => {
			scrollEl?.removeEventListener('wheel', handleWheel);
			if (rafId) {
				cancelAnimationFrame(rafId);
				rafId = 0;
			}
			resizeObserver.disconnect();
		};
	});

	// Se l'utente si e' allontanato dal fondo, l'autoscroll riprende solo con un
	// agente al lavoro e dopo IDLE_RESUME_MS senza interazioni con la scheda del
	// progetto (chat, editor, anteprima). Il conteggio parte dall'ultima
	// interazione, non dall'arrivo di nuovo testo: per questo gli ascoltatori
	// restano attivi finche' la chat e' a schermo, anche ad agente fermo.
	const IDLE_RESUME_MS = 10_000;
	let lastInteraction = Date.now();
	function markInteraction(event?: Event) {
		lastInteraction = Date.now();
		// La barra Trova del motore (WebView2) sposta la pagina senza altri eventi:
		// i suoi salti valgono come scorrimento voluto.
		if (event instanceof KeyboardEvent && (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f'))) {
			lastScrollGesture = lastInteraction + FIND_GESTURE_MS;
			return;
		}
		// Un gesto che puo' scorrere la conversazione: rotella, tocco, tasti o
		// barra trascinata. Scrivere nel composer o cambiare corsia non lo e'.
		if (!(event?.target instanceof Node) || !readingEl?.contains(event.target)) return;
		if (event.type === 'pointermove' && !(event as PointerEvent).buttons) return;
		lastScrollGesture = Math.max(lastScrollGesture, lastInteraction);
	}
	$effect(() => {
		if (!visible) return;
		markInteraction();
		// In cattura sul documento: Monaco, xterm e altri componenti interni possono
		// fermare la propagazione. Niente `scroll`: lo emettono anche gli scorrimenti
		// automatici (terminali, elenchi di strumenti) e terrebbero fermo il conteggio.
		const events = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'] as const;
		for (const name of events) document.addEventListener(name, markInteraction, { capture: true, passive: true });
		return () => {
			for (const name of events) document.removeEventListener(name, markInteraction, { capture: true });
		};
	});
	$effect(() => {
		if (!scrollEl || !visible || !userScrolledUp || !session.isStreaming) return;
		const timer = setInterval(() => {
			// Gli eventi dentro un iframe (anteprima) non arrivano al documento:
			// il puntatore sopra l'iframe conta come interazione.
			if (document.querySelector('iframe:hover')) markInteraction();
			if (Date.now() - lastInteraction < IDLE_RESUME_MS) return;
			if (readingLocked || timelineBack || timelineScrub || scrollEl?.matches(':hover')) return;
			const selection = window.getSelection();
			if (selection && !selection.isCollapsed && scrollEl?.contains(selection.anchorNode)) return;
			scrollToBottom();
		}, 1000);
		return () => clearInterval(timer);
	});

	// La coda di progetto non e' la coda dei messaggi del turno. Niente
	// caricamenti nelle chat nascoste, nelle anteprime o nel Laboratorio.
	const home = $derived(!!taskHome && !readOnly && !session.isLoading && !session.transcriptLoad
		&& !session.visibleEntries.length && !session.isStreaming && !session.pendingUi && !session.loop
		&& !session.loopSetup && !session.plan.approvalOpen && !session.plan.handingOff && !guidedAsking
		&& !session.originCheck && !moves.panel && !moves.line && !session.streamAsk
		&& !session.isCompacting && !session.compactChoiceOpen && !session.backgroundPending);
	// La testata segue solo la chat in primo piano. Una nuova callback del
	// genitore non e' un cambio di stato; al rientro invece si riallinea.
	const visibleHome = $derived(visible ? home : null);
	$effect(() => {
		const current = visibleHome;
		if (current !== null) untrack(() => taskHome?.onHomeChange?.(current));
	});
	const homeTasks = $derived(visible && settled && home && taskHome
		? taskStore.tasksFor(taskHome.path).filter(task => task.status === 'queued' && !task.resume)
		: []);
	let boardOpen = $state(false);
	let selectedTasks = $state<string[]>([]);
	let interruptedResume = $state<InterruptedSessionInfo | null>(null);
	let interruptedScan = $state(0);

	$effect(() => {
		if (!visible || !settled) return;
		const refresh = () => { interruptedScan += 1; };
		window.addEventListener('studio-sessions-refresh', refresh);
		return () => window.removeEventListener('studio-sessions-refresh', refresh);
	});

	// RAM-026: nella Home vuota si guarda l'ultima sessione con messaggi della
	// corsia. Il segnale e' il transcript persistito (stopReason/ruolo), non il
	// titolo; una sessione viva al lavoro o un turno concluso non suggeriscono
	// nulla. Il clic emette solo l'evento: il guscio riapre senza reinviare.
	$effect(() => {
		if (!visible || !settled || !home || !taskHome) {
			interruptedResume = null;
			return;
		}
		const projectId = session.projectKey;
		const laneId = session.laneId ?? 'main';
		const projectPath = session.cwd || taskHome.path;
		if (!projectId || !projectPath) {
			interruptedResume = null;
			return;
		}
		const machineId = session.machineId;
		const currentSessionId = session.sessionId;
		void interruptedScan;
		let cancelled = false;
		void detectInterruptedSession({
			projectId,
			laneId,
			projectPath,
			machineId,
			excludeSessionIds: currentSessionId ? [currentSessionId] : [],
			isBusy: (sessionId) => {
				const live = sessionRegistry.findSessionById(sessionId);
				return !!live && (live.isStreaming || live.agentState === 'working' || live.backgroundPending);
			}
		})
			.then((result) => {
				if (!cancelled) interruptedResume = result;
			})
			.catch(() => {
				if (!cancelled) interruptedResume = null;
			});
		return () => {
			cancelled = true;
		};
	});

	$effect(() => {
		if (!home) {
			boardOpen = false;
			selectedTasks = [];
		}
	});

	function citeSelection() {
		if (!composerRef || !selectedTasks.length || !selectedTasks.every(id => homeTasks.some(t => t.id === id))) return;
		composerRef.citeTasks(selectedTasks.map(id => formatReference(taskReference(id))).join(' '));
		selectedTasks = [];
		boardOpen = false;
		surfaceEl?.scrollTo({ top: 0 });
	}

	/**
	 * La bacheca cambia altezza quando si espande o si riduce: animare il
	 * contenitore con la stessa durata del vassoio evita che il piede e il
	 * composer saltino di colpo (D009). Con movimento ridotto il cambio e'
	 * immediato.
	 */
	function animateTaskHomeHeight(node: HTMLElement, open: boolean) {
		let lastHeight = node.offsetHeight;
		let lastOpen = open;
		let pendingToggle = false;
		let animation: Animation | null = null;
		let animating = false;
		const finish = () => {
			animating = false;
			animation = null;
			node.style.overflow = '';
			lastHeight = node.offsetHeight;
		};
		const observer = new ResizeObserver(() => {
			if (animating) return;
			const nextHeight = node.offsetHeight;
			if (!pendingToggle) {
				// Le aperture interne dei gruppi hanno gia' la loro piegatura CSS:
				// qui si aggiorna solo il riferimento per il prossimo toggle.
				lastHeight = nextHeight;
				return;
			}
			pendingToggle = false;
			if (Math.abs(nextHeight - lastHeight) < 0.5) return;
			const from = lastHeight;
			lastHeight = nextHeight;
			if (motionReduced()) return;
			animating = true;
			node.style.overflow = 'clip';
			animation = node.animate(
				[{ height: `${from}px` }, { height: `${nextHeight}px` }],
				{ duration: 420, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' }
			);
			animation.onfinish = finish;
			animation.oncancel = finish;
		});
		observer.observe(node);
		return {
			update(nextOpen: boolean) {
				if (nextOpen === lastOpen) return;
				lastOpen = nextOpen;
				pendingToggle = true;
			},
			destroy() {
				observer.disconnect();
				animation?.cancel();
				node.style.overflow = '';
			}
		};
	}

	async function prepareFromQueue(kind: 'discuss' | 'merge' | 'compare', ids: string[]) {
		if (!taskHome || !home || !visible || !composerRef) return;
		const imageLabel = (index: number) => m.task_editor_image_name({ index });
		if (kind === 'merge') {
			const request = mergeTasksRequest(homeTasks, ids, imageLabel, (first, others) =>
				!first ? m.home_merged_title_plain({ count: others + 1 })
					: others === 1 ? m.home_merged_title_one({ title: first })
						: m.home_merged_title({ title: first, count: others }));
			if (!request) {
				session.flashNotice('warning', m.home_sources_changed());
				return;
			}
			taskHome.merge({
				text: request.text,
				attachments: attachmentsFromImages(request.images, index => imageLabel(index + 1)),
				merge: request.merge
			});
		} else {
			const request = taskHomeRequest(homeTasks, ids, imageLabel);
			if (!request) {
				session.flashNotice('warning', m.home_sources_changed());
				return;
			}
			if (hasDraft) {
				const target = session;
				try {
					if (await composerFor(target)?.suspend()) return;
				} catch (error) {
					target.flashNotice('error', m.cmp_draft_error({error:String(error)}));
					return;
				}
				if (!visible || !home || session !== target || !composerRef?.isDraftEmpty()) return;
			}
			const intro = kind === 'compare' ? m.home_compare_prompt() : m.home_discuss_prompt();
			composerRef.restoreQueue([{ text: `${intro}\n\n${request.text}`, images: request.images }]);
			boardOpen = false;
			surfaceEl?.scrollTo({ top: 0 });
		}
		selectedTasks = [];
	}
	let isDraggingColumn = $state(false);
	let dragSummary = $state('');
	let surfaceEl: HTMLElement | null = $state(null);
	let composerRef: {
		focus: () => void;
		submit: () => void;
		isDraftEmpty: () => boolean;
		hasDraft: () => boolean;
		citeTasks: (text: string) => void;
		addPaths: (paths: readonly string[]) => Promise<void>;
		restoreQueue: (entries: readonly RestoredQueuedMessage[]) => void;
		reportImage: (text: string, name: string, image: ImageContent) => void;
		visibleSuggestionChips: () => SuggestionChipItem[];
		applySuggestionChip: (prompt: string) => void;
		openMachineMenu: () => void;
	} | null = $state(null);
	const hasDraft = $derived.by(() => homeTasks.length > 0 && !!composerRef?.hasDraft());
	/** Una scheda (Piano, obiettivo) sta al posto del composer. */
	const composerCovered = $derived(session.plan.approvalOpen || session.plan.handingOff || guidedAsking);
	/** Nuovo ramo in un progetto senza Git: prima si prepara, poi si scrive (RAM-029). */
	const draftNeedsGit = $derived.by(() => {
		if (!branchDrafts.get(session.projectKey, session.laneId)) return false;
		const owner = projectStore.projects.find((candidate) => candidate.id === session.projectKey);
		return Boolean(owner && projectNeedsGit(owner));
	});
	const noticesHere = $derived(visible && !readOnly && !composerCovered);

	useNotices(() => {
		if (!noticesHere) return [];
		const list: (Notice & { key: string })[] = [];
		if (moves.pill) list.push({ key: `move:${moves.pill.view.id}`, tone: 'info', text: pillText(moves.pill), closable: false });
		const moved = movedNotice;
		// Con una chat arrivata lo dice la sua riga; qui il passaggio a chat vuota.
		if (moved?.kind === 'moved' && !moves.line) {
			list.push({
				key: `moved:${moved.id}`,
				tone: 'info',
				text: m.copies_moved_notice({ count: moved.count, from: moved.machine }),
				actions: [{ label: m.common_cancel(), run: () => void undoMovedChanges(session.sessionKey, moved.id) }]
			});
		} else if (moved?.kind === 'moved-back') {
			list.push({ key: `back:${moved.id}`, tone: 'info', text: m.copies_moved_back({ machine: moved.machine }), duration: NOTICE_MS.brief });
		}
		const live = liveChats.offers[session.sessionKey];
		if (live) {
			list.push({
				key: `live:${live.sessionId}`,
				tone: 'info',
				text: m.move_live_chat({ machine: live.machine }),
				actions: [{ label: m.move_live_chat_open(), run: live.open, primary: true, closes: true }],
				onClose: () => liveChats.set(session.sessionKey, null)
			});
		}
		return list;
	});

	/**
	 * Il trascinamento dal sistema operativo e' intercettato da Tauri
	 * (dragDropEnabled): gli eventi HTML `drop` non ricevono i file, arriva
	 * solo l'evento nativo con i percorsi e la posizione. Ogni Chat montata lo
	 * riceve, ma reagisce solo quella sotto il puntatore: le chat nascoste
	 * hanno `visibility: hidden` e `elementFromPoint` non le trova.
	 * I trascinamenti interni (linguette dell'editor) restano HTML5 e non
	 * passano da qui.
	 */
	function isOverThisChat(position: { x: number; y: number }): boolean {
		if (readOnly || !visible || !surfaceEl) return false;
		const point = physicalToCssPoint(position, window.devicePixelRatio);
		const target = document.elementFromPoint(point.x, point.y);
		return target !== null && surfaceEl.contains(target);
	}

	$effect(() => {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
		// Solo la chat davanti riceve il trascinamento: una sottoscrizione per
		// corsia montata era un listener nativo di troppo per ogni chat nascosta (S5-05).
		if (!visible) {
			// Una chat che sparisce a meta' trascinamento non deve riapparire con
			// la cornice di rilascio accesa.
			isDraggingColumn = false;
			return;
		}
		let disposed = false;
		let unlisten: (() => void) | null = null;
		let paths: string[] = [];
		void getCurrentWebview()
			.onDragDropEvent((event) => {
				const payload = event.payload;
				if (payload.type === 'leave') {
					isDraggingColumn = false;
					paths = [];
					return;
				}
				if (payload.type === 'enter') {
					paths = payload.paths;
					dragSummary = dropSummary(paths);
				}
				const inside = paths.length > 0 && isOverThisChat(payload.position);
				if (payload.type === 'drop') {
					isDraggingColumn = false;
					const dropped = payload.paths.length > 0 ? payload.paths : paths;
					paths = [];
					if (inside && dropped.length > 0 && composerRef) {
						void composerRef.addPaths(dropped).then(() => composerRef?.focus());
					}
					return;
				}
				isDraggingColumn = inside;
			})
			.then((stop) => {
				if (disposed) stop();
				else unlisten = stop;
			})
			.catch((error) => console.warn('Trascinamento nativo non disponibile:', error));
		return () => {
			disposed = true;
			unlisten?.();
			isDraggingColumn = false;
		};
	});

	/**
	 * Modifica di un chip: il messaggio esce dalla coda di omp e torna
	 * nell'editor, accanto alla bozza se ce n'e' una. Il testo del chip e'
	 * opaco e va rimandato identico al comando.
	 */
	async function editQueuedMessage(chip: QueuedMessage) {
		const restored = await session.removeQueuedMessage(chip.text, chip.queue);
		if (!restored) return;
		composerRef?.restoreQueue([restored]);
		composerRef?.focus();
	}

	async function removeQueuedMessage(chip: QueuedMessage) {
		await session.removeQueuedMessage(chip.text, chip.queue);
	}

	async function promoteQueuedMessage(chip: QueuedMessage) {
		await session.promoteQueuedMessage(chip.text);
	}

</script>

<div
	bind:this={surfaceEl}
	class="chat-surface"
	class:task-home={home}
	class:show-board={home && boardOpen && homeTasks.length > 0}
	class:off-screen={!visible}
	style:position="absolute"
	style:inset="0"
>
	{#if controller}
		<!-- Mentre la sessione si apre, in alto c'e' il suo avviso: il comando resta nella barra in basso. -->
		<AgentControlFrame clientName={controller.clientName} pill={!openingVisible} onTake={takeControl} />
	{/if}
	{#if !readOnly && bannerGoal}
		<GoalBanner
			goal={bannerGoal}
			attempts={session.goalAttempts}
			cap={session.goalAttemptCap}
			busy={goalOpBusy}
			onPause={() => void goalOp(() => session.pauseGoal())}
			onResume={() => void goalOp(() => session.resumeGoal())}
			onDrop={() => void goalOp(() => session.dropGoal())}
			onDismiss={session.goal ? undefined : () => (finishedGoal = null)}
		/>
	{:else if !readOnly && session.guidedGoal && session.guidedGoalOpen}
		<GuidedGoalStrip interview={session.guidedGoal} />
	{/if}
	{#if isDraggingColumn}
		<div class="chat-column-drag-overlay" aria-hidden="true">
			<div class="drag-overlay-card">
				<span class="drag-overlay-label">
					<IconAt aria-hidden="true" />
					{m.chat_v2_composer_drop_overlay()}
				</span>
				{#if dragSummary}
					<span class="drag-overlay-names font-mono">{dragSummary}</span>
				{/if}
				<span class="drag-overlay-hint">{m.chat_v2_drop_hint()}</span>
			</div>
		</div>
	{/if}
	{#if openingVisible}
		<!-- R-MI-86: la sessione non e' pronta, ma la colonna lo dice invece di
		     restare muta; il composer sotto resta scrivibile. In alto, sopra il
		     transcript: resta visibile anche quando lo storico e' lungo. -->
		<div class="session-opening" role="status" aria-live="polite" aria-busy="true">
			<span class="session-opening-flow" aria-hidden="true">
				{#each FLOW_CELLS as cell, index (cell)}
					<span style="--i:{index}">{cell}</span>
				{/each}
			</span>
			<span class="session-opening-text">{openingText}</span>
				{#if openingElapsed >= OPENING_SECONDS_AFTER}
					<!-- Il contatore cambia ogni secondo: fuori dalla live region per non ripeterlo. -->
					<span class="session-opening-elapsed" aria-hidden="true">{m.machine_transit_elapsed({ seconds: openingElapsed })}</span>
				{/if}
		</div>
	{/if}
	{#if moves.panel?.mode === 'strip'}
		<MovePanel move={moves.panel} surface="strip" active={visible} />
	{/if}
	<div
		class="reading-area"
		class:has-timeline={timelineMarks.length > 0}
		bind:this={readingEl}
		bind:clientWidth={readingWidth}
		style:--rail-right={`${railRight}px`}
		style:--pin-right={`${pinRight}px`}
		style:--peek-right={`${peekRight}px`}
		style:--transcript-pad-right={transcriptPadRight}
	>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- Contenitore scorrevole raggiungibile da tastiera; il cursore della rotaia e' decorativo. -->
	<div
		class="scroll-area"
		class:reading={userScrolledUp}
		bind:this={scrollEl}
		onscroll={handleScroll}
		tabindex="0"
		role="region"
		aria-label={m.chat_timeline_aria()}
	>
		<div
			bind:this={contentEl}
			class="chat-content-container"
			class:readable={readableColumn}
		>
			<QuoteSelection />
			<Transcript {session} {visible} {historyStart} onPage={pageHistory} onTimelineMarks={receiveTimelineMarks} />
			{#if session.originCheck}
				<OriginCheckStrip check={session.originCheck} />
			{/if}
			{#if !readOnly && !session.labConfig && !session.automationConfig}
				<BranchChatBlocks {session} visible={noticesHere} onRetry={() => composerRef?.submit()} />
			{/if}
			{#if moves.line}
				<MoveArrivalLine move={moves.line} />
			{/if}

			{#if session.streamAsk && !session.pendingUi && session.streamAsk.state.questions.length > 0}
				<div class="pending-ui-slot" transition:chatReveal={{ duration: 220, blur: 4, distance: 3 }}>
					<AskStreamPreview state={session.streamAsk.state} />
				</div>
			{/if}
		</div>
	</div>

	{#if timelineMarks.length > 0 || scrollMetricsScrollable}
		{#if pinnedTimelineMark}
			<div class="timeline-pin">
				<button
					type="button"
					class="ui-press"
					title={pinnedTimelineText || m.chat_timeline_origin_title()}
					onclick={onPinbarClick}
				>
					<IconArrowUp aria-hidden="true" />
					<span>{pinnedTimelineText || timelineKindLabel(pinnedTimelineMark.kind)}</span>
					{#if pinnedTimelineTime}<time>{pinnedTimelineTime}</time>{/if}
				</button>
			</div>
		{/if}

		{#if timelineMarks.length > 1 || scrollMetricsScrollable}
			<div
				class="timeline-ticks"
				class:dense={timelineMarks.length > 150}
				bind:this={ticksEl}
				tabindex="0"
				role="slider"
				aria-label={m.chat_timeline_aria()}
				aria-orientation="vertical"
				aria-valuemin="1"
				aria-valuemax={Math.max(1, timelineMarks.length)}
				aria-valuenow={activeTimelineIndex >= 0 ? activeTimelineIndex + 1 : 1}
				aria-valuetext={activeTimelineAria}
				onpointerdown={onTimelinePointerDown}
				onpointermove={onTimelinePointerMove}
				onpointerup={onTimelinePointerUp}
				onpointercancel={onTimelinePointerCancel}
				onpointerleave={onTimelinePointerLeave}
				onblur={onTimelineBlur}
				onfocus={onTimelineFocus}
				onkeydown={onTimelineKeyDown}
			>
				<!-- Cursore decorativo: la tastiera scorre gia' il contenitore. -->
				<div
					class="timeline-thumb"
					class:visible={scrollMetricsScrollable}
					class:dragging={thumbDragging}
					aria-hidden="true"
					style:top={`${scrollThumbTop}px`}
					style:height={`${scrollThumbHeight}px`}
				></div>
				{#if timelineMarks.length > 0}
					<div class="timeline-marks">
						{#each timelineMarks as mark, index (`${mark.entryId}:${mark.kind}:${mark.codeIndex ?? ''}`)}
							<!-- Mentre il testo cresce ogni tacca si sposta di frazioni di pixel:
							     col decimo di percento cambiano solo quelle che si muovono davvero. -->
							<i
								style:top={`${Math.round(tickRatio(index) * 1000) / 10}%`}
								class:user-tick={mark.kind === 'user' || mark.kind === 'answer'}
								class:block-tick={mark.kind === 'code' || mark.kind === 'activity'}
								class:ask-tick={mark.kind === 'ask'}
								class:active-tick={activeTimelineIndex === index}
								class:near-tick={hoverTimelineIndex === index}
								class:next-tick={hoverTimelineIndex !== null && Math.abs(hoverTimelineIndex - index) === 1}
							></i>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		{#if hoveredTimelineMark && hoverTimelineIndex !== null}
			<div
				class="timeline-peek"
				bind:this={peekEl}
				style={`top: ${timelinePeekTop}px`}
				aria-hidden="true"
			>
				<small>
					{m.chat_timeline_peek_meta({
						index: hoverTimelineIndex + 1,
						total: timelineMarks.length,
						kind: timelineKindLabel(hoveredTimelineMark.kind)
					})}{#if hoveredTimelineTime} <span class="peek-time">{hoveredTimelineTime}</span>{/if}
				</small>
				<div>{hoveredTimelineText || timelineKindLabel(hoveredTimelineMark.kind)}</div>
			</div>
		{/if}

		{#if timelineBack}
			<div class="timeline-back">
				<button type="button" class="ui-press" onclick={restoreTimelineBack}>
					<IconUndo aria-hidden="true" />
					<span>{m.chat_timeline_back()}</span>
				</button>
			<Tooltip text={m.chat_timeline_dismiss()}>
				<button
					type="button"
					class="timeline-back-dismiss ui-press"
					aria-label={m.chat_timeline_dismiss()}
					onclick={dismissTimelineBack}
				>
					<IconClose aria-hidden="true" />
				</button>
			</Tooltip>
			</div>
		{/if}
	{/if}
	</div>

	{#snippet subagentPanel()}
		<SubagentPanel peek={subagentPeek} subagents={peekSubagents} outcomes={subagentOutcomes} {session} {visible} {readOnly} />
	{/snippet}
	<!-- Senza composer (sola lettura, piano da approvare) il riquadro sta da solo. -->
	{#if subagentPeek.open && peekSubagents.length > 0 && (readOnly || composerCovered)}
		<div class="subagent-host" class:readable={readableColumn} role="region" aria-label={m.free_subagents_title()}>
			<div class="subagent-host-bar">
				<strong>{m.free_subagents_title()}</strong>
				<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => subagentPeek.close()}>{m.common_close()}</button>
			</div>
			{@render subagentPanel()}
		</div>
	{/if}

	{#if !readOnly}
	<div class="footer-stack" class:content-below={userScrolledUp}>
		<div
			class="footer-inner"
			class:readable={readableColumn}
		>
			{#if userScrolledUp}
				<div class="scroll-bottom-wrap" style:right={`${scrollBottomRight}px`}>
					{#if newMessages}
						<span class="new-messages">{m.chat_timeline_new({ count: newMessages })}</span>
					{/if}
					<Tooltip text={m.chat_scroll_to_bottom()}>
						<button
							type="button"
							class="scroll-bottom-btn rv-lift ui-press"
							onclick={() => scrollToBottom(true)}
							aria-label={m.chat_scroll_to_bottom()}
							style="--dur: var(--dur-gesture, 150ms); --blur: 2px;"
						>
							<IconArrowDown aria-hidden="true" />
						</button>
					</Tooltip>
				</div>
			{/if}
			{#if session.btw.open && visible}
				<BtwPopover
					btw={session.btw}
					onUseInMessage={focusComposerSoon}
					onClose={focusComposerSoon}
					onDelegate={session.parallelSupported ? (work) => session.startParallel(work) : undefined}
					delegateBlocked={session.plan.active ? m.tan_plan_blocked() : null}
				/>
			{/if}
			<!-- Sopra il vassoio: vassoio e composer restano un blocco unico. -->
			<SuggestionChips
				chips={controller ? [] : (composerRef?.visibleSuggestionChips() ?? [])}
				onSelect={(prompt) => composerRef?.applySuggestionChip(prompt)}
			/>
			<PlanTray
				outline={session.plan.outline}
				planFilePath={session.plan.planFilePath}
				isLab={session.plan.isLab}
				visible={session.plan.building}
			/>
			{#if resetCandidate && !(resetCandidate.mode === 'auto_informed' && session.isStreaming)}
				<div class="reset-card-slot">
					<UsageResetCard
						candidate={resetCandidate}
						redeeming={quotaStore.redeemingTarget !== null}
						outcome={quotaStore.lastRedeemOutcome}
						onConfirm={async (target) => {
							const res = await quotaStore.redeemReset(target);
							if (res.ok && session.blockedQuotaState) {
								session.dismissBlockedQuota();
							}
						}}
						onDismiss={() => {
							if (resetCandidate) {
								quotaStore.dismissResetEpisode(resetCandidate.episodeKey);
							}
							quotaStore.clearLastRedeemOutcome();
						}}
					/>
				</div>
			{/if}
			{#snippet trayDock()}
				<ComposerTray
					{visible}
					quota={quotaInfo}
					phases={session.todoPhases}
					reminder={session.todoReminder}
					subagents={session.subagents.length > 0 ? session.subagents : peekSubagents}
					working={session.isStreaming || session.backgroundPending}
					queueCount={session.queuedChips.length}
					btw={btwTray}
					questionOpen={session.pendingUi !== null}
					peek={composerCovered ? undefined : subagentPeek}
					{subagentPanel}
					questionMinimized={askMinimized && session.pendingUi
						? {
								title: session.pendingUi.form?.title || session.pendingUi.title,
								count: session.pendingUi.form ? session.pendingUi.form.form.sections.length : session.pendingUi.totalQuestions,
								onOpen: openAsk
							}
						: undefined}
				/>
			{/snippet}
			{#if session.plan.approvalOpen}
				<!-- Revisione del Piano: la scheda prende il posto del composer. -->
				<PlanApprovalCard {session} {visible} />
			{/if}
			{#snippet askSlot()}
				{#if session.pendingUi?.form}
					{@const targetRequestId = session.pendingUi.requestId}
					{@const formReq = session.pendingUi.form}
					{@const activeDraft = currentFormDraft ?? promptBus.getFormDraft(targetRequestId) ?? createAskFormDraft(formReq)}
					{#key targetRequestId}
					<AskForm
						form={formReq}
						draft={activeDraft}
						onDraft={(d) => {
							currentFormDraft = d;
							promptBus.updateFormDraft(targetRequestId, d);
						}}
						onSubmit={(sub) => session.submitAskForm(sub)}
						onCancel={() => session.cancelPendingUi()}
						onMinimize={minimizeAsk}
						supportsImages={modelSupportsImages(session.model)}
						mermaid={MermaidDiagram}
					/>
					{/key}
				{:else if session.pendingUi}
					{@const cardKey = `${session.pendingUi.toolCallId ?? session.pendingUi.requestId}:${session.pendingUi.questions?.length ?? 0}:${session.pendingUi.questionIndex ?? 0}`}
					{#key cardKey}
						<AskCard {session} pending={session.pendingUi} {visible} onMinimize={minimizeAsk} />
					{/key}
				{/if}
			{/snippet}
			{#if session.compactChoiceOpen}
				<CompactChoiceCard {session} {visible} />
			{/if}
			{#if guidedAsking && session.guidedGoal}
				<GuidedGoalAskCard {session} interview={session.guidedGoal} {visible} />
			{/if}
			<div
				class:composer-under-ask={composerCovered}
				inert={moveLocks}
				style:opacity={moveLocks ? 0.5 : undefined}
				use:noticeAnchor={visible && !readOnly && !composerCovered}
			>
					<div class="notice-room" data-notice-room style:height="{noticesHere ? noticeDeck.room : 0}px"></div>
					<ComposerNoticeStrip {session} visible={noticesHere} />
					<ChatReceiptStrip {session} visible={noticesHere} />
					<MachineWorkStrip projectId={session.projectKey} machineId={session.machineId} visible={noticesHere} />
					<MachineOutageStrip
						machineId={session.machineId}
						visible={noticesHere}
						onSwitch={machineChoices.length > 1 && onPickMachine ? () => composerRef?.openMachineMenu() : undefined}
					/>
					<CopyDivergenceStrip
						projectId={session.projectKey}
						visible={noticesHere}
						newSession={!session.isLoading && session.visibleEntries.length === 0}
					/>
					<SchedulePopover
						{session}
						onClose={focusComposerSoon}
					/>
				{#if !session.pendingUi || askMinimized}
					<QueueChips
						chips={session.queuedChips}
						onEdit={editQueuedMessage}
						onRemove={removeQueuedMessage}
						onPromote={promoteQueuedMessage}
					/>
				{/if}
				<Composer
					bind:this={composerRef}
					{session}
					visible={visible && !draftNeedsGit && (session.pendingUi === null || askMinimized || controller !== null) && !session.plan.approvalOpen && !session.plan.handingOff && !guidedAsking}
					dropTarget={isDraggingColumn}
					board={homeTasks.length ? {
						expanded: boardOpen, selected: selectedTasks.length, cite: citeSelection,
						toggle: () => {boardOpen = !boardOpen; surfaceEl?.scrollTo({ top: 0 });}
					} : undefined}
					onSlashCommand={(cmd: string) => (onSlashCommand ? onSlashCommand(cmd) : false)}
					{onNewChat}
					{onBeforeFirstPrompt}
					{machineChoices}
					{onPickMachine}
					shellOverride={controller ? controlShell : session.loopSetup || session.loop ? loopShell : undefined}
					dock={trayDock}
					ask={session.pendingUi && !controller && !askMinimized && !session.plan.approvalOpen ? askSlot : undefined}
				/>
				{#if home && taskHome?.newTask}
					<button
						type="button"
						class="home-new-task ui-press"
						aria-keyshortcuts="Control+Alt+K"
						onmousedown={(event) => event.preventDefault()}
						onclick={taskHome.newTask}
					>
						<IconListTodo aria-hidden="true" />
						{m.agent_panel_new_task_btn()}
						<kbd>Ctrl+Alt+K</kbd>
					</button>
				{/if}
				{#if home && interruptedResume}
					<Home resume={interruptedResume} />
				{/if}
				{#if taskHome && homeTasks.length}
					<div
						class="task-home-slot"
						use:animateTaskHomeHeight={boardOpen}
						out:chatReveal={{ duration: 180, blur: 3, distance: 2 }}
					>
						<TaskHome tasks={homeTasks} bind:expanded={boardOpen} bind:selected={selectedTasks}
							{hasDraft} onPrepare={prepareFromQueue} onEdit={taskHome.edit} onRun={taskHome.run}
							onOpenImage={(data, mimeType) => onOpenImage?.(data, mimeType)} />
					</div>
				{/if}
				{#snippet controlShell()}
					{#if controller}
						<AgentControlBar
							clientName={controller.clientName}
							question={session.pendingUi ? askQuestionText(session.pendingUi) : null}
							onTake={takeControl}
						/>
					{/if}
				{/snippet}
				{#snippet loopShell()}
					<LoopComposer {session} {visible} />
				{/snippet}
			</div>
		</div>
	</div>
	{/if}


	{#if !readOnly && session.branchPanelOpen}
		<BranchPanel
			{session}
			onClose={() => {
				session.branchPanelOpen = false;
				focusComposerSoon();
			}}
		/>
	{/if}

	{#if browserPathRequest}
		<BrowserPathView
			path={browserPathRequest.path()}
			stepId={browserPathRequest.stepId}
			onClose={() => (browserPathRequest = null)}
			onReport={readOnly ? undefined : reportBrowserShot}
			onRepeat={readOnly ? undefined : repeatBrowserPath}
		/>
	{/if}

	{#if handoffMessageId}
		{#await import('#lib/remote/PhoneHandoffDialog.svelte') then { default: PhoneHandoffDialog }}
			<PhoneHandoffDialog
				projectId={session.hostProjectId}
				laneId={session.laneId ?? 'main'}
				messageId={handoffMessageId}
				onClose={() => (handoffMessageId = null)}
			/>
		{/await}
	{/if}
</div>

<style>
	.chat-surface {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		background-color: var(--bg-sunken);
		min-width: 0;
		overflow: hidden;
		position: relative;
	}
	/* Chat montata ma non a schermo. `visibility` e `pointer-events` si
	   ereditano: cambiarle ricalcolava lo stile di ogni nodo della chat lasciata
	   e di quella aperta. Il contenuto saltato non si disegna, non prende il
	   fuoco e non riceve clic; il ritaglio toglie anche lo sfondo (PERF-020). */
	.chat-surface.off-screen {
		content-visibility: hidden;
		clip-path: inset(100%);
	}
	@supports not (content-visibility: hidden) {
		.chat-surface.off-screen {
			visibility: hidden;
		}
	}
	.chat-surface.task-home {
		overflow-y: auto;
		overflow-anchor: none;
		scrollbar-width: thin;
		/* Anche la bacheca e' un'area scorrevole fuori dalla conversazione. */
		scrollbar-gutter: stable;
	}
	/* I margini automatici centrano logo, campo e coda insieme e si azzerano
	   quando la colonna e' bassa: anche la prima riga resta raggiungibile. */
	.task-home .reading-area {
		flex: none;
		margin-top: auto;
		justify-content: center;
		opacity: 1;
		visibility: visible;
		transition: opacity var(--dur-base) var(--ease-out), visibility 0s;
	}
	.task-home .scroll-area { overflow: visible; flex: none; }
	.task-home .footer-stack { flex: none; margin-bottom: auto; }
	.home-new-task {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: fit-content;
		min-height: 32px;
		margin: var(--space-3) auto 0;
		padding: 4px var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 500;
		cursor: pointer;
		--icon-size: 15px;
	}
	.home-new-task :global(svg) { color: var(--brand-ink); }
	.home-new-task:hover { background: var(--bg-hover); }
	.home-new-task:focus-visible { box-shadow: var(--focus-wash); }
	.home-new-task kbd {
		padding: 1px 4px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
	}
	.task-home-slot {
		display: flow-root;
		min-width: 0;
	}
	/* A bacheca aperta lo spazio del logo passa ai gruppi. */
	.task-home.show-board .reading-area {
		height: 0;
		margin-top: 0;
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition: opacity var(--dur-base) var(--ease-out), visibility 0s linear var(--dur-base);
	}
	.task-home.show-board .footer-stack { padding-top: var(--space-3); }
	.task-home :global(.omp-welcome:not(.is-loading)) {
		padding: var(--space-4);
		gap: var(--space-2);
	}
	.task-home :global(.omp-welcome:not(.is-loading) .hint-slot) { display:none; }
	.task-home :global(.omp-welcome .mark) {
		height: 53px;
		filter: drop-shadow(0 0 14px color-mix(in oklab, var(--brand) 24%, transparent));
	}
	.task-home :global(.omp-welcome .word) { font-size: 50px; }
	.task-home :global(.omp-welcome .lockup) { gap: 20px; }
	.task-home :global(.omp-welcome .mark .ink) { fill: transparent; }
	.task-home :global(.omp-welcome .mark .sweep) { opacity: 1; }
	/* R-MI-86: apertura della sessione nella colonna chat. */
	.session-opening {
		position: absolute;
		top: var(--space-2);
		left: 50%;
		z-index: var(--z-sticky);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: calc(100% - var(--space-5));
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: color-mix(in oklab, var(--bg-raised) 88%, transparent);
		backdrop-filter: blur(6px);
		-webkit-backdrop-filter: blur(6px);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		transform: translateX(-50%);
		pointer-events: none;
	}

	.session-opening-flow {
		display: inline-flex;
		gap: 1px;
		flex: none;
		/* Ambra dei segni grafici dal token semantico del tema. */
		color: var(--warn-glyph);
	}

	.session-opening-flow span {
		opacity: 0.35;
		animation: tm-session-flow 1100ms ease-in-out infinite;
		animation-delay: calc(var(--i) * 90ms);
	}

	.session-opening-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.session-opening-elapsed {
		flex: none;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	@keyframes tm-session-flow {
		0%,
		100% {
			opacity: 0.3;
		}
		50% {
			opacity: 1;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.session-opening-flow span {
			animation: none;
			opacity: 0.8;
		}
		.timeline-ticks,
		.timeline-thumb {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .session-opening-flow span {
		animation: none;
		opacity: 0.8;
	}

	.chat-column-drag-overlay {
		position: absolute;
		inset: var(--space-2);
		z-index: var(--z-overlay);
		display: flex;
		align-items: center;
		justify-content: center;
		border: 2px dashed var(--brand-ink);
		border-radius: var(--radius-2xl);
		background: color-mix(in oklch, var(--bg-sunken) 75%, transparent);
		backdrop-filter: none;
		pointer-events: none;
	}

	.drag-overlay-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-1);
		max-width: min(420px, calc(100% - 2 * var(--space-4)));
		padding: var(--space-3) var(--space-4);
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-overlay);
		text-align: center;
	}

	.drag-overlay-label {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		font-weight: 500;
		--icon-size: 15px;
	}

	.drag-overlay-names {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--brand-ink);
		font-size: var(--text-xs);
	}

	.drag-overlay-hint {
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		line-height: 1.4;
	}
	.reading-area {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
	}
	/* Fascia superiore riservata al riquadro della richiesta fissata (D012):
	   la prosa non passa mai sotto il riquadro. */
	.reading-area.has-timeline {
		padding-top: calc(var(--space-5) + var(--space-4));
	}
	.scroll-area {
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow-y: auto;
		overflow-anchor: none;
		display: flex;
		flex-direction: column;
		/* Rotaia unica: la scrollbar nativa della conversazione e' nascosta,
		   il cursore vive sulla rotaia delle tacche. */
		scrollbar-width: none;
		-ms-overflow-style: none;
	}
	.scroll-area::-webkit-scrollbar {
		display: none;
	}
	.scroll-area.reading {
		overflow-anchor: auto;
	}
	.chat-content-container {
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}

	.chat-content-container.readable {
		/* Stessa colonna del piede: 720 px al massimo, con 56 px totali di
		   gutter per tenere la rotaia fuori dal testo (D086). */
		width: min(720px, calc(100% - 56px));
		max-width: none;
		margin: 0 auto;
	}

	/* Rotaia dei messaggi: una tacca per messaggio, compatta anche con
	   centinaia di voci; la richiesta fissata in alto resta a destra e lascia
	   al transcript il suo margine. */
	.timeline-pin {
		position: absolute;
		top: 4px;
		right: var(--pin-right, 52px);
		/* Sopra la rotaia: anche se le aree si sfiorano, il riquadro vince (D140). */
		z-index: calc(var(--z-sticky) + 1);
		width: min(78%, 540px);
		pointer-events: none;
		display: flex;
		justify-content: flex-end;
	}
	.timeline-pin button {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: fit-content;
		max-width: 100%;
		min-height: 32px;
		padding: 6px 10px;
		background: var(--bg-overlay);
		color: var(--ink);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		font-size: var(--text-body);
		line-height: 1.4;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
	}
	.timeline-pin button:hover {
		border-color: var(--brand-ink);
	}
	.timeline-pin button:focus-visible {
		box-shadow: var(--focus-wash);
	}
	.timeline-pin button :global(svg) {
		flex: none;
		width: 14px;
		height: 14px;
		color: var(--brand-ink);
	}
	.timeline-pin button span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.timeline-pin time {
		flex: none;
		white-space: nowrap;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.timeline-ticks {
		position: absolute;
		right: var(--rail-right, 10px);
		top: 14px;
		bottom: 15px;
		z-index: var(--z-sticky);
		width: 24px;
		touch-action: none;
		cursor: ns-resize;
		user-select: none;
		transition: width var(--dur-fast) var(--ease-out);
	}
	.timeline-ticks:hover {
		width: 32px;
	}
	.timeline-ticks:focus-visible {
		box-shadow: var(--focus-wash);
		border-radius: var(--radius-md);
	}
	.timeline-marks {
		position: absolute;
		inset: 0;
		z-index: 1;
		pointer-events: none;
	}
	.timeline-thumb {
		position: absolute;
		right: 2px;
		z-index: 0;
		width: 4px;
		border-radius: var(--radius-full);
		background: var(--line-strong);
		opacity: 0;
		pointer-events: none;
		cursor: grab;
		transition:
			width var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}
	.timeline-thumb.visible {
		opacity: 1;
		pointer-events: auto;
	}
	.timeline-ticks:hover .timeline-thumb,
	.timeline-thumb.dragging {
		width: 6px;
		background: var(--ink-faint);
	}
	.timeline-thumb.dragging {
		cursor: grabbing;
	}
	.timeline-ticks i {
		position: absolute;
		left: 0;
		right: 10px;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		height: 6px;
		transform: translateY(-50%);
		pointer-events: none;
	}
	/* Le tacche vicine possono sovrapporsi: quella attiva o sotto il puntatore
	   resta sempre sopra le altre. */
	.timeline-ticks i.active-tick,
	.timeline-ticks i.near-tick,
	.timeline-ticks i.next-tick {
		z-index: 2;
	}
	.timeline-ticks i::after {
		content: '';
		flex: none;
		width: 8px;
		height: 2px;
		border-radius: var(--radius-full);
		background: var(--line-strong);
		transition: width var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
	}
	/* Nelle sessioni lunghe una tacca per pixel formerebbe una barra
	   continua. Il puntatore continua a raggiungere tutti i messaggi. */
	.timeline-ticks.dense i:not(:nth-child(4n + 1)):not(.active-tick):not(.near-tick):not(.next-tick)::after {
		opacity: 0;
	}
	.timeline-ticks i.block-tick::after {
		width: 5px;
		height: 1px;
	}
	.timeline-ticks i.user-tick::after {
		width: 16px;
		background: var(--ink-faint);
	}
	.timeline-ticks i.ask-tick::after {
		width: 12px;
		background: color-mix(in srgb, var(--brand-ink) 55%, var(--line));
	}
	.timeline-ticks i.active-tick::after,
	.timeline-ticks i.near-tick::after {
		width: 21px;
		height: 3px;
		background: var(--brand-ink);
	}
	.timeline-ticks i.next-tick::after {
		width: 15px;
		background: var(--ink-muted);
	}

	.timeline-peek {
		position: absolute;
		right: var(--peek-right, 44px);
		z-index: calc(var(--z-sticky) + 2);
		width: min(320px, 74%);
		padding: 11px 14px;
		background: var(--bg-overlay);
		border: 1px solid var(--line);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-size: var(--text-body);
		line-height: 1.48;
		pointer-events: none;
		user-select: none;
	}
	.timeline-peek small {
		display: block;
		margin-bottom: var(--space-1);
		color: var(--brand-ink);
		font-size: var(--text-caption);
	}
	.timeline-peek .peek-time {
		margin-inline-start: var(--space-2);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
	.timeline-peek div {
		display: -webkit-box;
		line-clamp: 3;
		-webkit-line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.timeline-back {
		position: absolute;
		left: 50%;
		bottom: 9px;
		z-index: calc(var(--z-sticky) + 1);
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		padding: 2px;
		background: var(--bg-overlay);
		border: 1px solid var(--line);
		border-radius: var(--radius-xl);
		box-shadow: var(--shadow-overlay);
		user-select: none;
	}
	.timeline-back button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: 28px;
		padding: 0 var(--space-2);
		background: transparent;
		border: 0;
		border-radius: var(--radius-md);
		color: var(--brand-ink);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.timeline-back button:hover {
		background: var(--bg-hover);
	}
	.timeline-back button:focus-visible {
		box-shadow: var(--focus-wash);
	}
	.timeline-back button :global(svg) {
		width: 13px;
		height: 13px;
	}
	.timeline-back .timeline-back-dismiss {
		width: 28px;
		height: 28px;
		padding: 0;
		justify-content: center;
	}

	@media (max-width: 640px) {
		.timeline-pin time {
			display: none;
		}
	}

	.pending-ui-slot {
		padding: 0 var(--space-3) var(--space-3);
		min-width: 0;
	}

	.scroll-bottom-wrap {
		position: absolute;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		bottom: calc(100% + var(--space-3) + 28px);
		z-index: var(--z-sticky);
	}
	.new-messages {
		font-size: var(--text-caption);
		background: var(--bg-overlay);
		color: var(--ink-muted);
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		padding: 4px 9px;
		font-variant-numeric: tabular-nums;
	}
	.scroll-bottom-btn {
		width: 28px;
		height: 28px;
		background: var(--bg-overlay);
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		padding: 0;
		color: var(--ink);
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-shadow: var(--shadow-overlay);
		--icon-size: 16px;
	}
	.scroll-bottom-btn:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}
	.composer-under-ask { display: none; }
	/* Posto per gli avvisi che restano: senza, coprirebbero la fine della chat. */
	.notice-room { transition: height var(--dur-tray) var(--ease-reveal); }

	.subagent-host {
		flex: none;
		container-type: inline-size;
		box-sizing: border-box;
		width: calc(100% - 2 * var(--space-3));
		margin: 0 auto var(--space-3);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		overflow: hidden;
	}
	.subagent-host.readable { width: min(calc(720px - 2 * var(--space-3)), calc(100% - 56px)); }
	.subagent-host-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px 2px 16px; font-size: var(--text-label); }
	.subagent-host-bar strong { font-weight: 600; }

	.footer-inner {
		position: relative;
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		box-sizing: border-box;
		padding-inline: var(--space-3);
	}

	.footer-inner.readable {
		width: min(720px, calc(100% - 56px));
		max-width: none;
		margin: 0 auto;
	}

	/* Nessuna linea tra chat e composer: basta lo spazio. Quando la conversazione
	   scorre sotto il composer una sfumatura leggera la dissolve, invece di tagliarla. */
	.footer-stack {
		position: relative;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		padding-bottom: var(--space-3);
		min-width: 0;
		z-index: var(--z-sticky);
	}

	.footer-stack::before {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 100%;
		height: 28px;
		pointer-events: none;
		background: linear-gradient(to bottom, transparent, var(--bg-sunken));
		backdrop-filter: blur(2px);
		/* Solo il canale alfa conta nella maschera: usiamo var(--ink) come token opaco */
		mask-image: linear-gradient(to bottom, transparent, var(--ink));
		opacity: 0;
		transition: opacity var(--dur-base) var(--ease-out);
	}

	.footer-stack.content-below::before {
		opacity: 1;
	}
</style>
