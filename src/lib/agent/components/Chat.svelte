<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Contenuto della colonna destra in modalita' GUI.
	//
	// Autoscroll ancorato in basso: se l'utente si allontana dal fondo,
	// l'autoscroll si sospende e compare un pulsante «In fondo» con icona freccia in giu'.
	// Unico punto di innesto per i ganci verso il guscio (`setAgentUiHooks`).

	import type { AgentSession, QueuedMessage } from '../session.svelte';
	import type { RestoredQueuedMessage } from '../wire';
	import type { SuggestionChipItem } from '#lib/stores/promptSuggestions.ts';
	import { setContext, tick as svelteTick } from 'svelte';
	import { chatReveal } from '../motion';
	import { setAgentUiHooks } from '../ui-context';
	import { IconArrowDown, IconAt } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { motionReduced } from '../motionState.svelte';
	import { pendingSwitch, dissolve } from '#lib/switchDissolve.ts';
	import { projectSettle } from '#lib/stores/projectSettle.svelte.ts';
	import { currentTransit, subscribeTransit } from '#lib/agent/machineTransit.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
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
	import CopyDivergenceStrip from './CopyDivergenceStrip.svelte';
	import MachineWorkStrip from '#lib/components/machines/MachineWorkStrip.svelte';
	import type { MachineChoice } from '../machineChoice.ts';
	import ComposerTray from './ComposerTray.svelte';
	import LoopComposer from './LoopComposer.svelte';
	import SchedulePopover from './SchedulePopover.svelte';
	import { scheduledMessages } from '../scheduledMessages.svelte';
	import GoalBanner from './GoalBanner.svelte';
	import GuidedGoalAskCard from './GuidedGoalAskCard.svelte';
	import GuidedGoalStrip from './GuidedGoalStrip.svelte';
	import { modelSupportsImages, type Goal } from '../wire';
	import QueueChips from './QueueChips.svelte';
	import SubagentDrawer from './SubagentDrawer.svelte';
	import SuggestionChips from './SuggestionChips.svelte';
	import Transcript from './Transcript.svelte';
	import PlanTray from './PlanTray.svelte';
	import PlanApprovalCard from './PlanApprovalCard.svelte';
	import CompactChoiceCard from './CompactChoiceCard.svelte';
	import OriginCheckStrip from './OriginCheckStrip.svelte';
	import MoveDecisionCard from './MoveDecisionCard.svelte';
	import OutcomeRow from '#lib/ui/OutcomeRow.svelte';
	import {
		dismissMoveOutcome,
		moveDecisionFor,
		moveOutcomesFor,
		subscribeMoveDecision,
		subscribeMoveOutcome
	} from '../sessionMove.ts';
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
		onSwitchToTerminal,
		onSlashCommand,
		onNewChat,
		onBeforeFirstPrompt,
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
		onOpenFile?: (path: string, line?: number | null) => void;
		onOpenDiff?: (path: string) => void;
		onOpenImage?: (data: string, mimeType: string) => void;
		onSwitchToTerminal?: () => void;
		onOpenDiagram?: (diagram: { title?: string; mermaid: string }) => void;
		onSlashCommand?: (raw: string) => boolean;
		onNewChat?: () => void;
		onBeforeFirstPrompt?: (report: OriginProgress) => Promise<boolean>;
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

	/** Inserisce testo nel composer della sessione attiva */
	export function insertText(text: string): void {
		session.insertComposerText(text);
	}
	setContext<() => string>('git-diff-project-path', () => session.cwd);
	provideChatPreview(() => ({ machine: session.machineId, project: session.hostProjectId, owner: session.projectKey }));
	// C4/S14-04: la sessione sa se la chat e' a schermo. Con la chat nascosta i
	// progressi dei subagenti non servono: la sottoscrizione passa a `off` e non
	// viaggia un frame; al ritorno si riallinea l'elenco.
	$effect(() => {
		session.setViewVisible(visible && settled);
	});
	// Arrivando su questa chat da un cambio di progetto partito da un
	// composer, il fuoco passa al composer subito, senza aspettare
	// l'assestamento: la chat lasciata e' nascosta e il tasto scritto appena
	// dopo il cambio non deve andare perso (PERF-017).
	$effect(() => {
		if (!visible || readOnly) return;
		if (projectSettle.takeChatFocus() && document.hasFocus()) {
			void svelteTick().then(() => composerRef?.focus());
		}
	});
	// Ganci condivisi passati via contesto: i componenti annidati non hanno
	// bisogno di callback inoltrate a mano.
	setAgentUiHooks({
		openFile: (path, line) => onOpenFile?.(path, line),
		openDiff: (path) => (onOpenDiff ? onOpenDiff(path) : onOpenFile?.(path, null)),
		openImage: (data, mimeType) => onOpenImage?.(data, mimeType),
		openSubagent: (id) => {
			activeSubagentId = id;
		},
		cancelSubagent: (id) => {
			void session.cancelSubagent(id);
		},
		switchToTerminal: () => onSwitchToTerminal?.(),
		openDiagram: (diagram) => onOpenDiagram?.(diagram),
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
		}
	});

	let scrollEl: HTMLElement | null = $state(null);
	let contentEl: HTMLElement | null = $state(null);
	let userScrolledUp = $state(false);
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
		if (visible && document.hasFocus()) void svelteTick().then(() => composerRef?.focus());
	}
	function openAsk() {
		askMinimizedRequestId = null;
	}
	let currentFormDraft = $state<AskFormDraft | null>(null);

	// Spostamento della chat (COM-005, COM-007, COM-008): la scheda decisione
	// prende il posto del composer, gli esiti restano nel transcript. Lo stato
	// vive in `sessionMove`; qui la revisione riletta e' l'unico segnale.
	let decisionRevision = $state(0);
	$effect(() => subscribeMoveDecision(() => (decisionRevision += 1)));
	const moveDecision = $derived.by(() => {
		void decisionRevision;
		return moveDecisionFor(session.sessionKey);
	});
	let outcomeRevision = $state(0);
	$effect(() => subscribeMoveOutcome(() => (outcomeRevision += 1)));
	const moveOutcomes = $derived.by(() => {
		void outcomeRevision;
		return moveOutcomesFor(session.sessionKey);
	});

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
	let activeSubagentId = $state<string | null>(null);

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
			onChooseModel: () => modelSettingsStore.openModal('catalog'),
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
	// Soglia in pixel per considerare l'utente "al fondo" (tolleranza subpixel e font scaling).
	const SCROLL_THRESHOLD = 40;

	function requestScrollToBottom() {
		if (!visible || !scrollEl || !pinned || userScrolledUp) return;
		if (motionReduced()) {
			const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
			scrollEl.scrollTop = maxScroll;
			lastScrollTop = scrollEl.scrollTop;
			return;
		}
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

	function handleWheel(e: WheelEvent) {
		if (e.deltaY < 0) {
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
		if (distance <= SCROLL_THRESHOLD) {
			pinned = true;
			userScrolledUp = false;
		} else if (currentScrollTop < lastScrollTop - 2) {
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

	// Quando viene seminato un nuovo prompt (lancio da coda), garantisce l'ancoraggio in fondo.
	$effect(() => {
		if (session.seededPrompt) {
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

		const resizeObserver = new ResizeObserver(() => {
			requestScrollToBottom();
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
	function markInteraction() {
		lastInteraction = Date.now();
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
			scrollToBottom();
		}, 1000);
		return () => clearInterval(timer);
	});

	let isDraggingColumn = $state(false);
	let dragSummary = $state('');
	let surfaceEl: HTMLElement | null = $state(null);
	let composerRef: {
		focus: () => void;
		addPaths: (paths: readonly string[]) => Promise<void>;
		restoreQueue: (entries: readonly RestoredQueuedMessage[]) => void;
		visibleSuggestionChips: () => SuggestionChipItem[];
		applySuggestionChip: (prompt: string) => void;
	} | null = $state(null);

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
	style:visibility={visible ? 'visible' : 'hidden'}
	style:content-visibility={visible ? 'visible' : 'hidden'}
	style:pointer-events={visible ? 'auto' : 'none'}
	style:position="absolute"
	style:inset="0"
>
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
				<span class="session-opening-elapsed">{m.machine_transit_elapsed({ seconds: openingElapsed })}</span>
			{/if}
		</div>
	{/if}
	<div class="scroll-area" bind:this={scrollEl} onscroll={handleScroll}>
		<div
			bind:this={contentEl}
			class="chat-content-container"
			class:readable={settingsStore.general.chatWidth === 'readable'}
		>
			<Transcript {session} {visible} />
			{#if session.originCheck}
				<OriginCheckStrip check={session.originCheck} />
			{/if}
			<!-- Esiti dello spostamento della chat: restano dove sono successi,
			     con l'azione concreta, finche' non si archiviano (COM-008). -->
			{#each moveOutcomes as outcome (outcome.id)}
				<OutcomeRow
					tone={outcome.tone}
					title={outcome.title}
					body={outcome.body}
					actions={outcome.actions}
					onDismiss={() => dismissMoveOutcome(session.sessionKey, outcome.id)}
				/>
			{/each}

			{#if session.streamAsk && !session.pendingUi && session.streamAsk.state.questions.length > 0}
				<div class="pending-ui-slot" transition:chatReveal={{ duration: 220, blur: 4, distance: 3 }}>
					<AskStreamPreview state={session.streamAsk.state} />
				</div>
			{/if}
		</div>
	</div>

	{#if !readOnly}
	<div class="footer-stack" class:content-below={userScrolledUp}>
		<div
			class="footer-inner"
			class:readable={settingsStore.general.chatWidth === 'readable'}
		>
			{#if userScrolledUp}
				<div class="scroll-bottom-wrap">
					<Tooltip text={m.chat_scroll_to_bottom()}>
						<button
							type="button"
							class="scroll-bottom-btn rv-lift"
							onclick={() => scrollToBottom(true)}
							aria-label={m.chat_scroll_to_bottom()}
							style="--dur: 200ms; --blur: 2px;"
						>
							<IconArrowDown aria-hidden="true" />
						</button>
					</Tooltip>
				</div>
			{/if}
			{#snippet queuedRows()}
				<QueueChips
					chips={session.queuedChips}
					onEdit={editQueuedMessage}
					onRemove={removeQueuedMessage}
					onPromote={promoteQueuedMessage}
				/>
			{/snippet}
			{#if session.btw.open && visible}
				<BtwPopover btw={session.btw} onUseInMessage={focusComposerSoon} onClose={focusComposerSoon} />
			{/if}
			<!-- Sopra il vassoio: vassoio e composer restano un blocco unico. -->
			<SuggestionChips
				chips={composerRef?.visibleSuggestionChips() ?? []}
				onSelect={(prompt) => composerRef?.applySuggestionChip(prompt)}
			/>
			{#if session.plan.building}
				<PlanTray outline={session.plan.outline} planFilePath={session.plan.planFilePath} isLab={session.plan.isLab} />
			{/if}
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
			<ComposerTray
				quota={quotaInfo}
				phases={session.todoPhases}
				reminder={session.todoReminder}
				subagents={session.subagents}
				queueCount={Math.max(session.queuedChips.length, session.queuedMessageCount)}
				queue={queuedRows}
				btw={btwTray}
				questionOpen={session.pendingUi !== null}
				onOpenSubagent={(id) => (activeSubagentId = id)}
				onCancelSubagent={(id) => void session.cancelSubagent(id)}
				questionMinimized={askMinimized && session.pendingUi
					? {
							title: session.pendingUi.form?.title || session.pendingUi.title,
							count: session.pendingUi.form ? session.pendingUi.form.form.sections.length : session.pendingUi.totalQuestions,
							onOpen: openAsk
						}
					: undefined}
			/>
			{#if moveDecision}
				<!-- Spostamento della chat: la scheda decisione prende il posto del composer. -->
				<MoveDecisionCard decision={moveDecision} {visible} />
			{/if}
			{#if session.plan.approvalOpen}
				<!-- Revisione del Piano: la scheda prende il posto del composer. -->
				<PlanApprovalCard {session} {visible} />
			{/if}
			{#if session.pendingUi && !askMinimized && !session.plan.approvalOpen}
				{#if session.pendingUi.form}
					{@const targetRequestId = session.pendingUi.requestId}
					{@const formReq = session.pendingUi.form}
					{@const activeDraft = currentFormDraft ?? promptBus.getFormDraft(targetRequestId) ?? createAskFormDraft(formReq)}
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
				{:else}
					{@const cardKey = `${session.pendingUi.toolCallId ?? session.pendingUi.requestId}:${session.pendingUi.questions?.length ?? 0}:${session.pendingUi.questionIndex ?? 0}`}
					{#key cardKey}
						<AskCard {session} pending={session.pendingUi} {visible} onMinimize={minimizeAsk} />
					{/key}
				{/if}
			{/if}
			{#if session.compactChoiceOpen}
				<CompactChoiceCard {session} {visible} />
			{/if}
			{#if guidedAsking && session.guidedGoal}
				<GuidedGoalAskCard {session} interview={session.guidedGoal} {visible} />
			{/if}
			<div
				class:composer-under-ask={(session.pendingUi !== null && !askMinimized) || session.plan.approvalOpen || session.plan.handingOff || guidedAsking || moveDecision !== null}
			>
				{#if !readOnly}
					<MachineWorkStrip projectId={session.projectKey} machineId={session.machineId} />
					<CopyDivergenceStrip projectId={session.projectKey} {visible} />
					<SchedulePopover
						{session}
						onClose={() => {
							if (visible && document.hasFocus()) void svelteTick().then(() => composerRef?.focus());
						}}
					/>
				{/if}
				<Composer
					bind:this={composerRef}
					{session}
					visible={visible && moveDecision === null && (session.pendingUi === null || askMinimized) && !session.plan.approvalOpen && !session.plan.handingOff && !guidedAsking}
					dropTarget={isDraggingColumn}
					onSlashCommand={(cmd: string) => (onSlashCommand ? onSlashCommand(cmd) : false)}
					{onNewChat}
					{onBeforeFirstPrompt}
					{machineChoices}
					{onPickMachine}
					shellOverride={session.loopSetup || session.loop ? loopShell : undefined}
				/>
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
				if (visible && document.hasFocus()) void svelteTick().then(() => composerRef?.focus());
			}}
		/>
	{/if}

	{#if activeSubagentId}
		<SubagentDrawer
			{session}
			subagentId={activeSubagentId}
			onClose={() => (activeSubagentId = null)}
		/>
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
	/* R-MI-86: apertura della sessione nella colonna chat. */
	.session-opening {
		position: absolute;
		top: 10px;
		left: 50%;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 10px;
		max-width: calc(100% - 24px);
		padding: 4px 10px;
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
		/* Stessa ocra del velo, light-dark come la scena. */
		--transit-glow: light-dark(oklch(0.56 0.11 82), rgb(227 192 106));
		color: var(--transit-glow);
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
	.scroll-area {
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow-y: auto;
		overflow-anchor: none;
		display: flex;
		flex-direction: column;
	}
	.chat-content-container {
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}

	.chat-content-container.readable {
		max-width: 720px;
		margin: 0 auto;
	}


	.pending-ui-slot {
		padding: 0 var(--space-3) var(--space-3);
		min-width: 0;
	}

	.scroll-bottom-wrap {
		position: absolute;
		right: var(--space-4);
		bottom: calc(100% + var(--space-3) + 28px);
		z-index: var(--z-sticky);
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
		transition: background-color var(--dur-fast), border-color var(--dur-fast), transform var(--dur-fast);
	}
	.scroll-bottom-btn:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}
	.scroll-bottom-btn:active {
		transform: scale(0.97);
	}
	.composer-under-ask { display: none; }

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
		max-width: 720px;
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
