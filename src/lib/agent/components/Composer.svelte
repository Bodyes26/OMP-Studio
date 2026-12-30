<script lang="ts">
	/**
	 * Composer v2 (Gate R32).
	 * Editor contenteditable a badge per @file e /comando, barra strumenti con
	 * allegati, @, ruolo, modello, thinking e pulsante Invio/Stop; il contesto usato
	 * sta sul bordo superiore del riquadro (GRA-006).
	 */
	import type { AgentSession, QueuedMessage, TranscriptEntry } from '#lib/agent/session.svelte.ts';
	import type { ImageContent, ModelInfo, ThinkingLevel, AvailableCommand, RestoredQueuedMessage } from '#lib/agent/wire.ts';
	import { restoreBesideDraft, restoredQueueImages, restoredQueueText } from '#lib/agent/queueRestore.ts';
	import { modelSupportsImages, modelSupportsReasoning } from '#lib/agent/wire.ts';
	import { resolveFastModeControl } from '../sessionModes';
	import { STUDIO_SLASH_COMMANDS, mergeCommands } from '#lib/agent/commands.ts';
	import {
		SUGGEST_WIDTH,
		commandSuggestions,
		isSkillName,
		suggestKeyAction
	} from '#lib/agent/suggestItems.ts';
	import { computeCaretAnchorLeft } from '#lib/agent/fileMention.ts';
	import { reconcileDraft } from '../reconcileDraft.ts';
	import {
		parsePlainTextToSegments,
		segmentsToWireText,
		createFileBadgeElement,
		createCommandBadgeElement,
		type ComposerSegment,
		type ComposerTrigger
	} from '#lib/agent/composerDoc.ts';
	import { prepareImage, isImageFile } from '#lib/agent/images.ts';
	import { rememberImageRefs, type ImageRef } from '../userImages.ts';
	import { taskImageRefs } from '../taskImages.ts';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { settingsStore, type StreamingBehavior } from '#lib/stores/settings.svelte.ts';
	import {
		visibleSuggestions,
		composeSuggestionChips,
		MAX_STATIC_CHIPS,
		type SuggestionChipItem
	} from '#lib/stores/promptSuggestions.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { splitModelSelector, resolveActiveRole, supportedThinkingLevels, resolveCatalogModel } from '#lib/stores/modelSettingsHelpers.ts';
	import { shortcutsModalStore } from '#lib/stores/shortcutsModal.svelte.ts';
	import { isImeComposing, isTypingSurface } from '#lib/agent/askFocus.ts';
	import { resolveContextWindow } from '#lib/agent/contextReport.ts';
	import { formatTokens } from '#lib/utils/format.ts';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { trackMessage, trackSlash, trackUsage } from '#lib/usage/track.ts';
	import { commandUses } from '#lib/usage/commandUses.ts';
	import { refreshCommandUses } from '#lib/usage/loadCommandUses.ts';
	import type { PathBrowserSelection } from '#lib/stores/pathBrowser.svelte.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { badgeReveal, chatReveal } from '#lib/agent/motion.ts';
	import Meter from '#lib/ui/Meter.svelte';
	import {
		MAX_STAGED_ATTACHMENT_BYTES,
		base64ToBlob,
		isPreviewableImagePath,
		pathBaseName,
		readImageErrorCode,
		readImageErrorMessage,
		stageAttachmentHeaders,
		uniquePaths,
		type DroppedImage
	} from '#lib/agent/chatDrop.ts';
	import { tick, untrack, type Snippet } from 'svelte';
	import { routeComposerSubmit, remainingAfterSend, remainingDraftText } from '#lib/agent/composerSubmit.ts';
	import {
		composerDraft,
		forgetComposerDraft,
		rememberComposerDraft
	} from '#lib/agent/composerDraft.ts';
	import { limitsForModel, usageWindow } from '#lib/agent/scheduledMessage.ts';
	import { scheduledMessages } from '#lib/agent/scheduledMessages.svelte.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { TwoStepStop } from '#lib/agent/twoStepStop.ts';
	import {
		composerChord,
		isComposerTextField,
		isPlanToggleChord,
		isShellProjectTab,
		yieldsToShellShortcut
	} from '#lib/agent/composerShortcuts.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import { m } from '#lib/paraglide/messages.js';

	import ComposerEditor from './ComposerEditor.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import ThinkingMeter from './ThinkingMeter.svelte';
	import ReasoningSlider from '#lib/components/models/ReasoningSlider.svelte';
	import ModelPickerList from '#lib/components/models/ModelPickerList.svelte';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import RoleMenu, { type RoleAssignment } from './RoleMenu.svelte';
	import ContextPanel from './ContextPanel.svelte';
	import AttachMenu from './AttachMenu.svelte';
	import type { ComposerAttachment } from './AttachmentThumb.svelte';
	import ComposerCollection from './ComposerCollection.svelte';
	import PromptAssist from './PromptAssist.svelte';
	import SelectionTag from './SelectionTag.svelte';
	import { taskHandoff, registerComposer, type TaskSeed } from '../taskHandoff.svelte.ts';
	import { projectDrafts, saveProjectDraft, deleteProjectDraft, type ProjectDraft } from '../projectDrafts.svelte.ts';
	import { inspectPrompt } from '../inspection.svelte.ts';
	import {
		prefetchReferencePalette,
		referenceBranchToken,
		referenceSuggestions,
		subscribeReferencePaletteSources
	} from '../referencePalette.ts';
	import { preservedSuggestionIndex } from '../suggestSelection.ts';
	import {
		requestCapture,
		isCaptureTarget,
		markCaptureComposerFocus
	} from '../capture.ts';
	import { photoEditor } from '../photoEditor.svelte.ts';
	import { formatPhotoNotesBlock } from '../photoEditorModel.ts';
	import { photoNoteLabels } from '../photoEditorLabels.ts';
	import { clearSelectionSnapshot } from '../selectionContext.ts';
	import SuggestPanel, { type SuggestionItem } from './SuggestPanel.svelte';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import PrewalkCard from './PrewalkCard.svelte';
	import ComposerStatusLine from './ComposerStatusLine.svelte';
	import MachineIndicator from './MachineIndicator.svelte';
	import {
		cancelMachineSwitch,
		machineSwitchNotice,
		subscribeMachineSwitch,
		switchBlock,
		switchBlockText,
		undoMovedChanges
	} from '#lib/agent/sessionMove.ts';
	import type { MachineChoice } from '../machineChoice.ts';
	import ExtensionWidgets from './ExtensionWidgets.svelte';
	import ComposerPinnedItem from './ComposerPinnedItem.svelte';
	import LabNotesQueue from '#lib/lab/LabNotesQueue.svelte';
	import { labVisualNotesFor } from '#lib/lab/visualNotesStore.svelte.ts';
	import { appendLabNotes, formatLabNotesBlock, type LabNote } from '#lib/lab/visualNotes.ts';
	import { labNotesLabels } from '#lib/lab/visualNotesLabels.ts';
	import { renderAnnotatedFrame } from '#lib/lab/annotateFrame.ts';
	import { resolveLayout, itemsInZone, partitionToolbar } from '#lib/agent/commandCatalog/layout.ts';
	import { COMMAND_MANIFEST } from '#lib/agent/commandCatalog/manifest/index.ts';
	import { resolveCommandText } from '../commandCatalog/text.ts';
	import type { CommandManifestEntry, PinnedCommand } from '#lib/agent/commandCatalog/types.ts';
	import { flip } from 'svelte/animate';
	import { scale } from 'svelte/transition';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import {
		IconAttach,
		IconAt,
		IconMic,
		IconArrowUp,
		IconStop,
		IconWarning,
		IconChevronUp,
		IconSparkles,
		IconPlan,
		IconMore,
		IconAside,
		IconClose,
		IconQuote,
		IconCamera,
		IconListTodo,
		IconColumns3,
		IconViewPreview
	} from '#lib/icons.ts';
	import BranchStartMenu from './BranchStartMenu.svelte';
	import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
	import { btwQuotePreview, withBtwQuote } from '#lib/agent/btw.ts';
	import type { OriginProgress } from '#lib/stores/gitPreflight.svelte.ts';

	let {
		session,
		visible = true,
		dropTarget = false,
		onSlashCommand,
		onNewChat,
		onBeforeFirstPrompt,
		board,
		shellOverride,
		dock,
		ask,
		machineChoices = [],
		onPickMachine
	} = $props<{
		session: AgentSession;
		visible?: boolean;
		/** Un trascinamento dal sistema operativo e' sopra la chat: evidenzia la sagoma. */
		dropTarget?: boolean;
		onSlashCommand?: (raw: string) => boolean;
		onNewChat?: () => void;
		/** Controllo prima del primo messaggio (IMP-007): riporta i passi alla chat. */
		onBeforeFirstPrompt?: (report: OriginProgress) => Promise<boolean>;
		board?: { expanded: boolean; toggle: () => void; selected: number; cite: () => void };
		/**
		 * Sostituisce la sagoma (editor e barra) restando dentro il composer:
		 * avvisi e riga di stato restano dove sono. Lo usa /loop, che trasforma
		 * il composer in modalita' ripetizione. La bozza resta nell'editor nascosto.
		 */
		shellOverride?: Snippet;
		/** Stato della sessione fuso nel bordo superiore del riquadro: nessuna barra staccata. */
		dock?: Snippet;
		/**
		 * Domanda aperta: prende il posto di editor e barra nello stesso riquadro.
		 * La bozza resta montata e nascosta, cosi' la risposta non la perde.
		 */
		ask?: Snippet;
		/**
		 * Macchine su cui il progetto esiste, per l'indicatore sotto il composer
		 * (R-MI-13). Vuoto o una sola voce: niente indicatore, la domanda non si
		 * pone.
		 */
		machineChoices?: MachineChoice[];
		/** Cambio della macchina su cui nascono le chat di questa corsia. */
		onPickMachine?: (machineId: string) => void;
	}>();

	export function imageContentToAttachment(img: ImageContent): ComposerAttachment {
		const mime = img.mimeType || 'image/jpeg';
		return {
			id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			kind: 'image',
			name: 'image.jpg',
			size: Math.round((img.data.length * 3) / 4),
			url: `data:${mime};base64,${img.data}`,
			mimeType: mime,
			base64: img.data,
			tokens: 1600
		};
	}

	let rootEl = $state<HTMLDivElement | null>(null);
	let editorRef = $state<ReturnType<typeof ComposerEditor> | null>(null);
	let controlsStripEl = $state<HTMLDivElement | null>(null);
	type MenuKind = 'mode' | 'attach' | 'role' | 'model' | 'thinking' | 'more' | 'context' | 'sendMode' | 'branch' | null;
	let activeMenu = $state<MenuKind>(null);
	/** Scheda «nuovo ramo» prima del primo messaggio (RAM-029). */
	const branchDraft = $derived(branchDrafts.get(session.projectKey, session.laneId));
	const draftProject = $derived(branchDraft ? projectStore.projects.find((project) => project.id === session.projectKey) : undefined);
	/** Sfogliatore aperto dal menu allega: `files` o `folders`. */
	let attachPalette = $state<'files' | 'folders' | null>(null);
	let attachPaletteEl = $state<HTMLDivElement | null>(null);

	// Avviso del cambio macchina (R-MI-62, R-MI-63): prenotato a fine turno,
	// oppure modifiche portate con «Annulla». Lo stato vive in `sessionMove`,
	// che lo scrive da fuori; la revisione riletta qui e' l'unico segnale.
	let switchRevision = $state(0);
	$effect(() => subscribeMachineSwitch(() => (switchRevision += 1)));
	const switchNotice = $derived.by(() => {
		void switchRevision;
		return machineSwitchNotice(session.sessionKey);
	});
	// La copia di questa macchina e le gemelle: le stesse che il flusso del
	// cambio riceve, cosi' indicatore e spostamento non divergono (R-MI-62).
	const switchFrom = $derived(projectStore.projects.find((copy) => copy.id === session.projectKey));
	const switchTo = $derived.by(() => {
		const from = switchFrom;
		const map = new Map<string, Project>();
		if (!from) return map;
		for (const copy of [from, ...projectOrder.copiesOf(from)]) {
			map.set(copy.machineId ?? LOCAL_MACHINE, copy);
		}
		return map;
	});

	// L'indicatore resta cliccabile anche a turno in corso: il cambio si
	// prenota (R-MI-62). Si disabilita solo cio' che davvero non si puo' fare,
	// con la stessa regola del flusso.
	function machineBlocked(machineId: string): string | null {
		const from = switchFrom;
		const to = switchTo.get(machineId);
		if (!from || !to || !session.machineId || machineId === session.machineId) return null;
		const blocked = switchBlock(from, to, session);
		return blocked ? switchBlockText(blocked) : null;
	}

	let attachments = $state<ComposerAttachment[]>([]);
	let collection = $state<ComposerCollection>();
	let assist = $state<PromptAssist>();
	let waiting = $state(false);
	let imagePicker = $state<HTMLInputElement>();
	let restoredDraftId: string | undefined;
	let parkedDraftId: string | undefined;
	let savedSelection: unknown;
	// Il menu di conversione e le righe della coda prendono il fuoco prima
	// del clic. La selezione uscente vale solo per la stessa bozza.
	let selectionOnBlur: unknown;
	function taskSelection() {
		return editorRef?.saveSelection() ?? selectionOnBlur;
	}
	let attachmentSelection: unknown;
	let taskSourceRevision = -1;
	const suspended = $derived(taskHandoff.session === session);
	const standardChat = $derived(!session.labConfig && !!switchFrom?.canonicalProjectPath && !switchFrom.external);
	const interactive = $derived(visible && !suspended && !shellOverride && projectStore.activeId === session.projectKey);
	// Se l'assistente viene smontato (cambio progetto/task/superficie) non
	// deve restare il pannello «Classificazione in corso» con Annulla inerte.
	$effect(() => {
		if (!standardChat || !interactive) waiting = false;
		if (suspended) activeMenu = null;
	});
	async function suspend() {
		parkedDraftId = undefined;
		savedSelection = undefined;
		if (!editorRef || isDraftEmpty()) return null;
		savedSelection = taskSelection();
		const text = editorRef.getWireText(isSkillCommand);
		if (session.entries.some((e: TranscriptEntry) => e.kind === 'user') || session.btw.quote || labNoteCount) {
			return text.trim().slice(0, 110) || m.cmp_collection({count:attachments.length});
		}
		const revision = draftRevision;
		const items = attachments;
		const id = await saveProjectDraft({
			projectId:session.projectKey, sessionKey:draftKey(), id:restoredDraftId, text,
			attachments:$state.snapshot(items), segments:editorRef.getSegments()
		});
		if (revision !== draftRevision || items !== attachments) {
			restoredDraftId = id;
			throw new Error(m.cmp_changed());
		}
		parkedDraftId = id;
		restoredDraftId = undefined;
		clear();
		return null;
	}

	function consumeStoredDraft() {
		if (!restoredDraftId) return;
		const id = restoredDraftId;
		restoredDraftId = undefined;
		void deleteProjectDraft(id).catch(error => session.flashNotice('error',m.cmp_draft_error({error:String(error)})));
	}

	async function restoreStoredDraft(draft: ProjectDraft) {
		if (!interactive || !editorRef || draft.projectId !== session.projectKey) return;
		if (draft.sessionKey !== draftKey()) { session.flashNotice('warning', m.cmp_other_lane()); return; }
		if (restoredDraftId === draft.id) { focus(); return; }
		if (!isDraftEmpty()) {
			if (await suspend()) { session.flashNotice('warning',m.cmp_finish_first()); return; }
			if (!interactive || !editorRef) return;
		}
		attachments = draft.attachments;
		restoredDraftId = draft.id;
		await tick();
		if (draft.segments.length) editorRef?.setSegments(draft.segments);
		else editorRef?.setPlainText(draft.text, isSkillCommand);
		if (interactive && !rootEl?.closest('[inert]')) editorRef?.focusEnd();
	}

	function prepareTask(seed: Omit<TaskSeed,'attachments'>) {
		if (!standardChat || !interactive || submitting) return;
		activeMenu = null;
		savedSelection = taskSelection();
		taskSourceRevision = draftRevision;
		taskHandoff.prepare?.(session, {
			...seed, attachments: $state.snapshot(attachments),
			imageRefs: taskImageRefs(currentSegments, attachments, seed.text, isSkillCommand)
		});
	}

	$effect(() => registerComposer(session,{
		suspend,
		parkedDraft: () => parkedDraftId ? projectDrafts.drafts.find(draft => draft.id === parkedDraftId) : undefined,
		shell: () => rootEl?.querySelector<HTMLElement>('.composer-shell') ?? null,
		resume() {
			void tick().then(() => {
				if (!interactive || rootEl?.closest('[inert]')) return;
				focus();
				if (savedSelection) editorRef?.restoreSelection(savedSelection);
				savedSelection = undefined;
			});
		},
		consume() {
			if (taskSourceRevision !== draftRevision) return;
			consumeStoredDraft();
			clear();
		},
		restore:restoreStoredDraft
	}));

	$effect(() => {
		if (!interactive) return;
		function quote(event: Event) { editorRef?.insertQuote((event as CustomEvent<{text:string}>).detail.text); }
		function capture(event: Event) {
			if (!isCaptureTarget(rootEl)) return;
			void addFiles([(event as CustomEvent<File>).detail]);
		}
		function captureError(event: Event) {
			if (!isCaptureTarget(rootEl)) return;
			session.flashNotice('error',String((event as CustomEvent).detail || ''));
		}
		const focusFromEditor = () => focus();
		window.addEventListener('studio-focus-composer',focusFromEditor);
		window.addEventListener('studio-quote',quote);
		window.addEventListener('studio-capture',capture);
		window.addEventListener('studio-capture-error',captureError);
		const shell = rootEl?.querySelector<HTMLElement>('.composer-shell') ?? rootEl;
		// Consegna anche una cattura arrivata quando nessun composer era visibile.
		if (shell) markCaptureComposerFocus(shell);
		return () => {
			window.removeEventListener('studio-focus-composer',focusFromEditor);
			window.removeEventListener('studio-quote',quote);
			window.removeEventListener('studio-capture',capture);
			window.removeEventListener('studio-capture-error',captureError);
		};
	});

	function replaceDraft(body: string) {
		editorRef?.setSegments(reconcileDraft(currentSegments, body,isSkillCommand));
	}

	function captureImage(mode:'studio'|'area'|'window') {
		activeMenu = null;
		void requestCapture(mode).catch(error => session.flashNotice('error',String(error)));
	}

	function addDocuments(text:string, items: readonly ComposerAttachment[]) {
		const paths = items.filter(a => a.path && a.kind !== 'image').map(a => `- ${a.path}`).join('\n');
		return !paths ? text : text ? `${text}\n\n${m.chat_v2_composer_attachments_block()}\n${paths}` : paths;
	}

	/** Testo corrente del composer: serve all'editor foto e alla bozza. */
	function currentComposerText(): string {
		return editorRef?.getWireText(isSkillCommand) ?? '';
	}

	/** Note scritte sulle foto (CMP-047/048): solo dove ce n'e' almeno una con un testo. */
	function appendPhotoNotes(text: string, items: readonly ComposerAttachment[]): string {
		const blocks = items.flatMap((item) => item.photoNotes?.some((note) => note.kind !== 'blackout' && note.text.trim())
			? [formatPhotoNotesBlock(item.name, item.photoNotes, photoNoteLabels())]
			: []);
		return [text, ...blocks].filter((part) => part.trim()).join('\n\n');
	}

	function inspect() {
		activeMenu = null;
		const quote = session.btw.quote;
		const prepared = quote ? withBtwQuote(quote.markdown,wireDraft) : wireDraft;
		inspectPrompt({
			original:wireDraft, prepared:session.withEditorContext(addDocuments(prepared,attachments)), attachments,
			details:[activeRole,session.model?.name ?? session.model?.id,session.thinkingLevel].filter((v): v is string => !!v),
			estimatedTokens:draftTokensEstimate,context:resolveContextWindow(session.contextUsage,session.model?.contextWindow)
		});
	}
	// Note visive del Laboratorio («Indica e disegna»): solo nelle corsie Lab.
	const labNotes = $derived(session.labConfig ? labVisualNotesFor(session) : null);
	const labNoteCount = $derived(labNotes?.notes.length ?? 0);
	let draftRevision = $state(0);
	let availableModels = $state<ModelInfo[]>([]);
	// Durate JS allineate ai token di studio.css (--dur-gesture, --dur-move):
	// il riordino dei comandi usa il movimento, la comparsa il gesto.
	const GESTURE_MS = 150;
	const MOVE_MS = 230;

	let currentTrigger = $state<ComposerTrigger | null>(null);
	let paletteBranchToken = -1;

	let suggestItems = $state<SuggestionItem[]>([]);
	let suggestIndex = $state(0);

	// La palette si ancora al caret dell'editor; il rect del composer si
	// aggiorna a frame unito e non a ogni tasto, cosi' il posizionamento non
	// legge il layout dentro l'evento.
	interface RootAnchorRect {
		left: number;
		top: number;
		bottom: number;
		width: number;
	}
	const paletteOpen = $derived(currentTrigger !== null);
	let rootAnchorRect = $state<RootAnchorRect | null>(null);
	let rootAnchorFrame = 0;

	function scheduleRootAnchor() {
		if (rootAnchorFrame) return;
		rootAnchorFrame = requestAnimationFrame(() => {
			rootAnchorFrame = 0;
			if (!rootEl) return;
			const rect = rootEl.getBoundingClientRect();
			const current = rootAnchorRect;
			if (
				current &&
				current.left === rect.left &&
				current.top === rect.top &&
				current.bottom === rect.bottom &&
				current.width === rect.width
			) return;
			rootAnchorRect = {
				left: rect.left,
				top: rect.top,
				bottom: rect.bottom,
				width: rect.width
			};
		});
	}

	// Mentre la palette e' chiusa non serve osservare il composer: si aggancia
	// solo all'apertura e si stacca alla chiusura.
	$effect(() => {
		const el = rootEl;
		if (!el || !visible || !paletteOpen) return;
		scheduleRootAnchor();
		let observer: ResizeObserver | null = null;
		if (typeof ResizeObserver !== 'undefined') {
			observer = new ResizeObserver(() => scheduleRootAnchor());
			observer.observe(el);
		}
		const onResize = () => scheduleRootAnchor();
		window.addEventListener('resize', onResize);
		return () => {
			observer?.disconnect();
			window.removeEventListener('resize', onResize);
			if (rootAnchorFrame) {
				cancelAnimationFrame(rootAnchorFrame);
				rootAnchorFrame = 0;
			}
		};
	});

	// Stop a due stadi: abort, poi «Forza arresto» se l'agente non si ferma.
	let stopArmed = $state(false);
	const canStop = $derived(session.isStreaming || session.isCompacting || session.backgroundPending || stopArmed);
	const stopControl = new TwoStepStop({
		abort: () => session.abort(),
		forceKill: () => session.forceKill(),
		onChange: (armed) => (stopArmed = armed),
		setTimer: (callback, ms) => window.setTimeout(callback, ms),
		clearTimer: (handle) => window.clearTimeout(handle as number)
	});
	// Fine reale del turno, processo uscito o sessione cambiata: niente da forzare.
	$effect(() => {
		void session;
		void session.runEndSeq;
		void session.isCompacting;
		void session.exited;
		void session.sessionId;
		stopControl.settle();
	});
	$effect(() => () => stopControl.settle());
	// Dettatura locale (OMP-06): il pulsante compare solo con disponibilita'
	// confermata da omp e microfono su questa macchina; mai sulla remota.
	const dictationPhase = $derived(session.dictationPhase);
	const dictationActive = $derived(dictationPhase !== 'idle');
	const showDictation = $derived(session.canDictate || dictationActive);
	const dictationLabel = $derived.by(() => {
		switch (dictationPhase) {
			case 'starting':
				return m.dictation_cancel_aria();
			case 'recording':
				return m.dictation_stop_aria();
			case 'transcribing':
				return m.dictation_state_transcribing();
			default:
				return m.dictation_start_aria();
		}
	});
	const dictationTooltip = $derived(
		dictationPhase === 'idle'
			? `${m.dictation_title()}: ${m.dictation_desc()}`
			: dictationLabel
	);
	function toggleDictation() {
		switch (session.dictationPhase) {
			case 'idle':
				void session.startDictation();
				break;
			case 'starting':
				session.cancelDictation();
				break;
			case 'recording':
				void session.stopDictation();
				break;
		}
	}
	// Un turno nuovo riparte dal primo stadio: senza, uno stato armato rimasto
	// dal turno precedente (abort chiuso dal timer di sicurezza, senza agent_end)
	// farebbe uccidere omp al primo clic invece di tentare l'interruzione.
	let wasStreaming = false;
	let wasBackgroundPending = false;
	$effect(() => {
		const streaming = session.isStreaming;
		const backgroundPending = session.backgroundPending;
		if ((streaming && !wasStreaming) || (wasBackgroundPending && !backgroundPending)) {
			stopControl.settle();
		}
		wasStreaming = streaming;
		wasBackgroundPending = backgroundPending;
	});

	let sendBehaviorChoice = $state<StreamingBehavior>(settingsStore.general.defaultStreamingBehavior);
	$effect(() => {
		sendBehaviorChoice = settingsStore.general.defaultStreamingBehavior;
	});
	// Testo unico del pulsante Invio: il tooltip accessibile e la spiegazione
	// della modalita' di streaming restano allineati quando la scelta cambia.
	const sendTooltip = $derived(
		sendBehaviorChoice === 'steer'
			? `${m.chat_v2_composer_send_tooltip()} — ${m.chat_v2_composer_send_steer()}`
			: `${m.chat_v2_composer_send_tooltip()} — ${m.chat_v2_composer_send_followup()}`
	);

	const allCommands = $derived.by(() => {
		return mergeCommands(STUDIO_SLASH_COMMANDS, session.availableCommands).filter(
			(command) => command.name !== 'handoff-local' || session.handoffLocalSupported
		);
	});

	function isSkillCommand(name: string): boolean {
		return isSkillName(allCommands, name);
	}

	// Layout configurabile del composer, risolto contro il manifesto curato dei comandi
	const layout = $derived(resolveLayout(settingsStore.composerLayout, COMMAND_MANIFEST));
	const toolbarPins = $derived(
		itemsInZone(layout, 'toolbar').filter(
			(pin) => pin.id !== 'handoff-local' || session.handoffLocalSupported
		)
	);
	const partitioned = $derived(partitionToolbar(toolbarPins));
	const toolbarLeftPins = $derived(partitioned.left);
	// A destra c'e' solo il contesto: la sua voce in barra accende il bordo superiore.
	const showContextEdge = $derived(partitioned.right.length > 0);
	// Prima le scelte del turno. Il menu azioni raccoglie i comandi che non
	// starebbero accanto a modello e invio.
	let toolbarEl = $state<HTMLDivElement | null>(null);
	let toolbarWidth = $state(0);
$effect(() => {
	const el = toolbarEl;
	if (!el || !visible || shellOverride || ask) return;
	const update = () => {
		toolbarWidth = el.clientWidth;
		fitToolbar();
	};
	untrack(update);
	// Col carattere di ripiego le etichette hanno un'altra larghezza.
	void document.fonts?.ready.then(update);
	if (typeof ResizeObserver === 'undefined') return;
	const observer = new ResizeObserver(update);
	observer.observe(el);
	return () => observer.disconnect();
});
	// Una modalita' accesa resta in barra: li' si vede e si spegne. Il Piano ha la sua linguetta.
	const foldablePins = $derived(partitioned.center.filter(pin => !pin.id.startsWith('ctl.') &&
		(pin.id !== 'btw' || (showBtwButton && !session.btw.open && !session.btw.busy))));
	const foldedPins = $derived(standardChat && toolbarWidth < 960 ? foldablePins : []);
	// Senza menu azioni (Laboratorio, progetti esterni) serve un menu di overflow.
	const spillPins = $derived(foldedPins.length ? [] : foldablePins);
	const toolbarCenterPins = $derived(foldedPins.length
		? partitioned.center.filter(pin => !foldedPins.includes(pin))
		: partitioned.center);

	// La barra non scorre: ruolo, modello e thinking si leggono sempre. Se lo spazio
	// manca cede un elemento alla volta, dal meno utile: slot di Migliora/Ispeziona
	// (sono anche nel menu azioni), altri comandi (nel menu «…»), etichette delle
	// modalita' accese, nome del modello.
	const FIT_STEPS = ['actions', 'extras', 'labels', 'model'];
	let toolbarFit = $state('');

	/** Prova i passi in ordine, nel DOM e nello stesso frame: nessuna larghezza da ricordare. */
	function fitToolbar() {
		const bar = toolbarEl;
		const strip = controlsStripEl;
		if (!bar || !strip || !bar.clientWidth) return;
		const fits = (fit: string) => {
			bar.dataset.fit = fit;
			return strip.scrollWidth <= strip.clientWidth;
		};
		const tightest = FIT_STEPS.join(' ');
		// La seconda riga si decide contando sempre Stop (34 px) e la scelta di invio
		// (23 px): il composer non cambia altezza quando il turno parte o finisce.
		// Stop in uscita occupa ancora il suo posto: conta il DOM, non lo stato.
		const reserve = (bar.querySelector('.stop-slot') ? 0 : 34) + (session.isStreaming ? 0 : 23);
		strip.style.marginInlineEnd = `${reserve}px`;
		const oneRow = fits(tightest);
		strip.style.marginInlineEnd = '';
		let fit = oneRow ? tightest : `${tightest} rows`;
		for (let step = 0; oneRow && step < FIT_STEPS.length; step += 1) {
			const candidate = FIT_STEPS.slice(0, step).join(' ');
			if (fits(candidate)) {
				fit = candidate;
				break;
			}
		}
		bar.dataset.fit = fit;
		toolbarFit = fit;
	}

	const manifestMap = $derived(new Map(COMMAND_MANIFEST.map((entry) => [entry.id, entry])));
	const fastControl = $derived(
		resolveFastModeControl(session.model, {
			enabled: session.fastModeEnabled,
			active: session.fastModeActive,
			supported: session.fastModeSupported
		})
	);
	function fastDisabledText(): string | null {
		if (!fastControl.disabled) return null;
		return fastControl.reason === 'always-active'
			? m.chat_v2_composer_modes_fast_always_active()
			: m.chat_v2_composer_modes_fast_unavailable();
	}
	function fastTooltipText(): string {
		if (fastControl.reason === 'always-active') {
			return `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_always_active()}`;
		}
		if (fastControl.paused || fastControl.reason === 'unavailable') {
			return `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_unavailable()}`;
		}
		return `${m.chat_v2_composer_modes_fast_title()}: ${m.chat_v2_composer_modes_fast_desc()}`;
	}
	let fastBusy = $state(false);

	/**
	 * Esecuzione di un comando fissato nel composer (clic su chip o icona).
	 * Rispetta l'instradamento reale: se ha argomenti obbligatori (<...>) inserisce
	 * '/id ' nell'editor e mette a fuoco; altrimenti passa da Studio o omp.
	 */
	function handlePinnedCommand(entry: CommandManifestEntry) {
		if (entry.id === 'fast') {
			if (fastControl.disabled || fastBusy || fastControl.nextEnabled === null) {
				const reason = fastDisabledText();
				if (reason) session.flashNotice('info', `${m.chat_v2_composer_modes_fast_title()}: ${reason}`);
				return;
			}
			const enable = fastControl.nextEnabled;
			fastBusy = true;
			void (async () => {
				try {
					session.dismissComposerNotice();
					if (enable && session.slowModeEnabled && !(await session.setSlowMode(false))) return;
					await session.setFastMode(enable);
				} finally {
					fastBusy = false;
				}
			})();
			return;
		}
		const requiresArgs = Boolean(entry.argsHint && /<[^>]+>/.test(entry.argsHint));
		if (requiresArgs) {
			editorRef?.insertPlainText(`/${entry.id} `, isSkillCommand);
			focus();
			return;
		}

		const raw = `/${entry.id}`;
		trackSlash(raw);
		const route = routeComposerSubmit(raw);
		if (route.kind === 'studio' && onSlashCommand?.(route.raw)) {
			return;
		}

		void (async () => {
			session.dismissComposerNotice();
			try {
				await session.prompt(raw, [], sendBehaviorChoice);
			} catch (error) {
				session.flashNotice(
					'error',
					m.chat_v2_composer_prompt_rejected({
						error: error instanceof Error ? error.message : String(error)
					})
				);
			}
		})();
	}

	function isPinnedCommandDisabled(entry: CommandManifestEntry): boolean {
		if (entry.origin === 'studio') return false;
		if (entry.id === 'fast' && (fastControl.disabled || fastBusy)) return true;
		return !session.isReady || session.isCompacting;
	}

	// Caricamento modelli disponibili. Il composer e' visibile prima che la
	// sessione RPC sia aperta: `send` lanciava, l'errore veniva ingoiato e,
	// senza dipendere da `isReady`, la lista restava vuota per sempre.
	// Si ricarica anche a ogni apertura del menu: un login dalle impostazioni
	// aggiunge modelli a sessione gia' avviata.
	const modelMenuOpen = $derived(activeMenu === 'model');
	let modelsLoadedFor: AgentSession | null = null;
	let modelsLoadFailed = false;
	let modelsLoading = $state(false);
	let modelsLoadingFor: AgentSession | null = null;
	$effect(() => {
		const target = session;
		if (!visible || !target.isReady) return;
		// TM-6: l'elenco si chiede appena la sessione e' pronta, non all'apertura
		// del menu. Il menu serve solo a riprovare dopo un errore.
		void modelMenuOpen;
		const needsLoad = modelsLoadedFor !== target || (modelsLoadFailed && modelMenuOpen);
		if (!needsLoad || modelsLoadingFor === target) return;
		// Un'altra sessione (magari su un'altra macchina) non deve mostrare il
		// suo elenco come se fosse gia' quello giusto.
		if (modelsLoadedFor !== target) availableModels = [];
		modelsLoadingFor = target;
		modelsLoading = true;
		modelsLoadFailed = false;
		void (async () => {
			let timer: ReturnType<typeof setTimeout> | null = null;
			try {
				// Nessuna attesa senza limite: oltre 20 s l'elenco si considera
				// fallito e il menu riprova.
				const res = await Promise.race([
					target.client.send({ type: 'get_available_models' }),
					new Promise<never>((_, reject) => {
						timer = setTimeout(() => reject(new Error('models timeout')), 20_000);
					})
				]);
				if (target !== session) return;
				if (Array.isArray(res)) {
					availableModels = res as ModelInfo[];
				} else if (res && typeof res === 'object' && 'models' in res && Array.isArray((res as { models: unknown }).models)) {
					availableModels = (res as { models: ModelInfo[] }).models;
				}
				modelsLoadedFor = target;
			} catch {
				// Fallback silente: resta l'ultimo elenco caricato; il menu riprova.
				if (target === session) modelsLoadFailed = true;
			} finally {
				if (timer !== null) clearTimeout(timer);
				if (modelsLoadingFor === target) {
					modelsLoadingFor = null;
					modelsLoading = false;
				}
			}
		})();
	});

	// Senza configurazione caricata le assegnazioni sono vuote e il ruolo mostrato
	// resterebbe 'default' fino alla prima apertura delle impostazioni modelli.
	// Ruoli e catalogo sono quelli della macchina che esegue la sessione: una
	// chat remota usa `config.yml` dell'altra macchina (R-MI-06).
	$effect(() => {
		if (visible) void modelSettingsStore.ensureMachineModels(session.machineId);
	});

	const rolesMap = $derived(modelSettingsStore.configFor(session.machineId, session.cwd)?.modelRoles || {});
	const machineSelectors = $derived(modelSettingsStore.knownSelectorsFor(session.machineId));
	const roleAssignments = $derived.by(() => {
		const out: Record<string, RoleAssignment> = {};
		const catalog = modelSettingsStore.catalogFor(session.machineId);
		for (const [rId, sel] of Object.entries(rolesMap)) {
			if (typeof sel === 'string') {
				const { base, thinking } = splitModelSelector(sel, machineSelectors);
				const catalogMatch = resolveCatalogModel(catalog, base);
				const provider = catalogMatch?.provider || (base.includes('/') ? base.split('/')[0] : '');
				out[rId] = { model: base, provider: provider || undefined, thinking: thinking ?? undefined };
			}
		}
		return out;
	});
	// Il ruolo e' una configurazione Studio, non uno stato del protocollo RPC.
	const activeRole = $derived(
		resolveActiveRole(
			rolesMap,
			session.model,
			session.thinkingLevel,
			session.lastPickedRole,
			machineSelectors
		) ?? 'default'
	);



	// Aggiornamento suggerimenti palette. Il rect del trigger cambia al frame
	// con lo stesso oggetto logico: l'effetto guarda solo tipo e query, cosi'
	// il debounce non riparte per un nuovo rect.
	const triggerKind = $derived(currentTrigger?.kind ?? null);
	const triggerQuery = $derived(currentTrigger?.query ?? '');
	let suggestLoadToken = 0;
	let appliedSuggestQuery = '\u0000';

	/** Carica e applica i suggerimenti solo se sessione, tipo e query sono ancora quelli. */
	function loadReferenceSuggestions(target: AgentSession, query: string, files: ComposerAttachment[]): void {
		const token = ++suggestLoadToken;
		// Punti e aree della foto aperta: stessa ricerca e stesso inserimento
		// dei riferimento, con il token canonico @foto[nome#n] (CMP-048).
		void referenceSuggestions(target, query, files, {
			refresh: false,
			photoTargets: photoEditor.mentionTargets()
		}).then(items => {
			if (token !== suggestLoadToken || target !== session) return;
			const latest = untrack(() => currentTrigger);
			if (!latest || latest.kind !== '@' || latest.query !== query) return;
			// Stessa query: la voce scelta resta selezionata per identita' anche
			// se il catalogo ripubblicato la sposta; solo se sparisce torna a 0.
			const nextIndex =
				appliedSuggestQuery === query
					? preservedSuggestionIndex(
							untrack(() => suggestItems),
							untrack(() => suggestIndex),
							items
						)
					: 0;
			suggestItems = items;
			suggestIndex = nextIndex;
			appliedSuggestQuery = query;
		}).catch(() => {
			if (token !== suggestLoadToken || target !== session) return;
			const latest = untrack(() => currentTrigger);
			if (latest?.kind === '@' && latest.query === query) {
				suggestItems = [];
				suggestIndex = 0;
				appliedSuggestQuery = '\u0000';
			}
		});
	}

	// Letti prima della prima `/`: la palette si apre gia' nell'ordine giusto.
	$effect(() => void refreshCommandUses());

	$effect(() => {
		const kind = triggerKind;
		const q = triggerQuery;
		if (!kind) {
			suggestLoadToken += 1;
			appliedSuggestQuery = '\u0000';
			suggestItems = [];
			suggestIndex = 0;
			return;
		}

		if (kind === '@') {
			const target = session;
			let stale = false;
			const files = attachments;
			const timer = setTimeout(() => {
				if (!stale) loadReferenceSuggestions(target, q, files);
			}, q ? 65 : 0);
			return () => {
				stale = true;
				clearTimeout(timer);
				suggestLoadToken += 1;
			};
		} else {
			suggestLoadToken += 1;
			appliedSuggestQuery = '\u0000';
			void refreshCommandUses();
			suggestItems = commandSuggestions(allCommands, q, commandUses);
			suggestIndex = 0;
		}
	});

	// Commit e simboli arrivano in sottofondo dopo l'apertura della palette:
	// con la palette @ aperta si ripubblica la query corrente.
	$effect(() => {
		if (!visible) return;
		return subscribeReferencePaletteSources(() => {
			const trigger = untrack(() => currentTrigger);
			if (trigger?.kind !== '@') return;
			loadReferenceSuggestions(session, trigger.query, untrack(() => attachments));
		});
	});

	// I rami vivono in uno store reattivo: l'arrivo dell'overview cambia il
	// token e fa ripubblicare la palette senza riaprirla.
	$effect(() => {
		if (currentTrigger?.kind !== '@') {
			paletteBranchToken = -1;
			return;
		}
		const token = referenceBranchToken(session);
		if (paletteBranchToken !== -1 && token !== paletteBranchToken) {
			const trigger = untrack(() => currentTrigger);
			if (trigger?.kind === '@') {
				loadReferenceSuggestions(session, trigger.query, untrack(() => attachments));
			}
		}
		paletteBranchToken = token;
	});

	// La palette si apre sopra la riga in cui si sta scrivendo, allineata al trigger,
	// non sopra l'intero composer: l'occhio resta dove c'e' il cursore. Se sopra
	// manca spazio nella vista si ribalta sotto la riga, come nel Task Editor.
	const SUGGEST_MAX_HEIGHT = 330;
	const LINE_HEIGHT = 24;
	const suggestAnchor = $derived.by(() => {
		if (!currentTrigger || !rootAnchorRect) return { left: 0, bottom: 0, top: undefined };
		const caret = currentTrigger.caretRect;
		const rootRect = rootAnchorRect;
		const left = computeCaretAnchorLeft(caret, rootRect, SUGGEST_WIDTH);
		if (caret.top < SUGGEST_MAX_HEIGHT) {
			return {
				left,
				bottom: 0,
				top: caret.top - rootRect.top + LINE_HEIGHT + 6
			};
		}
		return {
			left,
			bottom: Math.max(0, rootRect.bottom - caret.top + 6),
			top: undefined
		};
	});

	// Identificazione comando corrente nel testo per banner argomenti
	const currentSegments = $derived.by(() => {
		draftRevision;
		return editorRef?.getSegments() ?? [];
	});
	const wireDraft = $derived(segmentsToWireText(currentSegments, isSkillCommand));
	const activeCmdSeg = $derived(currentSegments.find((s) => s.t === 'cmd') as { t: 'cmd'; name: string } | undefined);
	const activeCmdDef = $derived.by(() => {
		if (!activeCmdSeg) return null;
		const clean = activeCmdSeg.name.replace(/^skill:/, '');
		return allCommands.find((c) => c.name.toLowerCase() === clean.toLowerCase()) ?? null;
	});


	const draftTokensEstimate = $derived.by(() => {
		let total = 0;
		for (const seg of currentSegments) {
			if (seg.t === 'text') total += Math.round(seg.s.length / 4);
			else if (seg.t === 'file') total += 60;
			else if (seg.t === 'cmd') total += 30;
		}
		for (const att of attachments) {
			total += att.tokens;
		}
		// Note visive: ~80 token di testo per nota piu' il fotogramma (~1600).
		if (labNoteCount > 0) total += 1600 + labNoteCount * 80;
		return total;
	});

	// Valori correnti dei trigger: tooltip e nome accessibile li ripetono sempre,
	// cosi' anche a larghezza ridotta o con VoiceOver si legge il valore vero.
	const activeModelName = $derived(
		session.model?.name || session.model?.id || m.chat_v2_composer_model_label()
	);
	const roleTooltip = $derived(m.composer_role_active({ role: activeRole }));
	const modelTooltip = $derived(session.activePreset
		? m.composer_model_active_preset({ model: activeModelName, preset: session.activePreset })
		: m.composer_model_active({ model: activeModelName }));
	const activeThinking = $derived(session.thinkingLevel || 'off');
	const thinkingTooltip = $derived(m.composer_thinking_active({ level: activeThinking }));
	const contextWindowMax = $derived(
		resolveContextWindow(session.contextUsage, session.model?.contextWindow)
	);
	const contextUsedTokens = $derived(
		(session.contextUsage?.tokens || 0) + draftTokensEstimate
	);
	const contextPct = $derived(Math.min(1, contextUsedTokens / contextWindowMax));
	const contextTone = $derived(contextPct > 0.85 ? 'danger' : contextPct > 0.6 ? 'warn' : 'muted');
	const contextTooltip = $derived.by(() => {
		const value = m.composer_context_active({
			used: formatTokens(contextUsedTokens),
			total: formatTokens(contextWindowMax),
			percent: Math.round(contextPct * 100)
		});
		return session.cacheWarmingInFlight
			? `${value} · ${m.chat_v2_composer_modes_cache_in_flight({ phase: session.cacheWarmingInFlight.phase })}`
			: value;
	});

	// Avviso visivo quando il modello non supporta immagini ma sono presenti immagini o video
	const hasVisualAttachments = $derived(
		labNoteCount > 0 || attachments.some((a) => a.kind === 'image' || a.kind === 'video')
	);
	const visualNoVisionWarning = $derived(hasVisualAttachments && !modelSupportsImages(session.model));

	async function insertAsset(id: ComposerAttachment['id']) {
		await tick();
		if (!editorRef || !attachments.some(a => a.id === id)) return;
		const result = editorRef.insertAttachment(id);
		if (result?.kind !== 'filled-slot') return;
		const from = attachments.findIndex(a => a.id === id);
		const to = Math.min(attachments.length-1, result.ordinal-1);
		if (from < 0 || from === to) return;
		const next = attachments.slice();
		next.splice(to,0,...next.splice(from,1));
		attachments = next;
	}
	export async function addFiles(files: FileList | File[]): Promise<void> {
		const list = Array.from(files);
		for (const file of list) {
			let inserted: ComposerAttachment | undefined;
			if (isImageFile(file)) {
				const prep = await prepareImage(file);
				if ('data' in prep) {
					inserted = {
						id: crypto.randomUUID(), kind:'image', name:file.name,
						size:Math.floor(prep.data.length * .75),
						url:`data:${prep.mimeType};base64,${prep.data}`,
						mimeType:prep.mimeType, base64:prep.data, tokens:1600
					};
				} else {
					session.flashNotice('warning', prep.error);
				}
			} else {
				const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(file.name);
				// Il limite si controlla prima di leggere: un file enorme non deve
				// passare per la memoria della WebView solo per essere rifiutato.
				if (file.size > MAX_STAGED_ATTACHMENT_BYTES) {
					session.flashNotice(
						'warning',
						m.chat_v2_composer_attachment_too_large({
							name: file.name,
							limit: String(MAX_STAGED_ATTACHMENT_BYTES / (1024 * 1024))
						})
					);
					continue;
				}
				try {
					// IPC grezzo: i byte viaggiano come corpo binario, i metadati negli header.
					const bytes = new Uint8Array(await file.arrayBuffer());
					// La macchina della sessione: l'agente remoto legge il percorso sul suo disco (R-MI-08).
					const staged = await invoke<{ path: string; name: string; size: number }>('stage_chat_attachment', bytes, {
						headers: stageAttachmentHeaders(session.sessionKey, file.name),
						machine: session.machineId
					});
					const objUrl = isVideo ? URL.createObjectURL(file) : undefined;
					inserted = {
						id:crypto.randomUUID(), kind:isVideo ? 'video' : 'file', name:staged.name,
						size:staged.size, url:objUrl, path:staged.path,
						tokens:isVideo ? 9000 : Math.min(40000, Math.round(staged.size / 4))
					};
				} catch (err) {
					session.flashNotice(
						'error',
						m.chat_v2_composer_attachment_failed({ error: err instanceof Error ? err.message : String(err) })
					);
				}
			}
			if (inserted) {
				attachments = [...attachments,inserted];
				await insertAsset(inserted.id);
			}
		}
	}

	/**
	 * File e cartelle dal sistema operativo (trascinati o scelti dal
	 * selettore): ognuno diventa una menzione `@` con il percorso assoluto,
	 * come quelle della palette. Nessuna copia e nessun limite: omp legge il
	 * file da se'. Le immagini fino a 5 MB si allegano anche come immagine,
	 * perche' il modello le veda.
	 */
	export async function addPaths(paths: readonly string[], machine: string = LOCAL_MACHINE): Promise<void> {
		const list = uniquePaths(paths);
		if (list.length === 0 || !editorRef) return;
		for (const path of list) {
			// L'anteprima si legge dal disco locale: un percorso di un'altra
			// macchina resta una menzione.
			if (machine === LOCAL_MACHINE && isPreviewableImagePath(path)) {
				const added = await attachImageFromPath(path);
				if (added) {
					await insertAsset(added.id);
					continue;
				}
			}
			editorRef?.insertBadges([createFileBadgeElement(path)]);
		}
	}

	async function attachImageFromPath(path: string): Promise<ComposerAttachment | undefined> {
		const name = pathBaseName(path);
		try {
			const image = await invoke<DroppedImage>('chat_attachment_read_image', { path });
			const prep = await prepareImage(base64ToBlob(image.base64, image.mimeType));
			if (!('data' in prep)) {
				session.flashNotice('warning', m.chat_v2_drop_image_failed({ name, error: prep.error }));
				return;
			}
			attachments = [
				...attachments,
				{
					id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
					kind: 'image',
					name,
					size: image.size,
					url: `data:${prep.mimeType};base64,${prep.data}`,
					mimeType: prep.mimeType,
					base64: prep.data,
					path,
					tokens: 1600
				}
			];
			return attachments[attachments.length-1];
		} catch (err) {
			const code = readImageErrorCode(err);
			// Il file resta citato per percorso: oltre 5 MB lo si dice, un file
			// che solo nel nome sembra un'immagine non merita un avviso.
			if (code === 'too_large') session.flashNotice('info', m.chat_v2_drop_image_too_large({ name }));
			else if (code !== 'not_image') {
				session.flashNotice('warning', m.chat_v2_drop_image_failed({ name, error: readImageErrorMessage(err) }));
			}
		}
	}

	/** Radice da cui parte lo sfogliatore: la cartella in cui lavora la sessione. */
	const attachRoot = $derived(session.cwd || '');
	/** La macchina della sessione: un allegato sta sul disco che omp legge. */
	const attachMachine = $derived(session.machineId ?? LOCAL_MACHINE);

	function openAttachPalette(mode: 'files' | 'folders'): void {
		activeMenu = null;
		attachPalette = mode;
	}

	function closeAttachPalette(restoreFocus = false): void {
		attachPalette = null;
		activeMenu = null;
		if (restoreFocus) focus();
	}

	async function attachFromBrowser(selection: PathBrowserSelection): Promise<void> {
		attachPalette = null;
		await addPaths(selection.paths, selection.machine);
		focus();
	}

	/** Esc chiude lo sfogliatore prima che lo gestisca il suo campo percorso. */
	function handleAttachPaletteKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		closeAttachPalette(true);
	}

	/** Il primo campo utile e' il percorso: da li' si scrive o si scende con le frecce. */
	function focusAttachPath(node: HTMLElement) {
		requestAnimationFrame(() => {
			node.querySelector<HTMLInputElement>('input[type="text"]')?.focus();
		});
	}

	// Clic fuori: la palette si chiude come un popover. Il fuoco resta dove
	// l'utente ha cliccato; solo Esc e i pulsanti lo riportano all'editor.
	$effect(() => {
		if (!attachPalette) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!target || attachPaletteEl?.contains(target)) return;
			closeAttachPalette(false);
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => document.removeEventListener('pointerdown', onPointerDown, true);
	});


	/** Gli URL blob dei video tengono in memoria l'intero file finche' non si revocano. */
	function releaseAttachments(list: readonly ComposerAttachment[]): void {
		for (const att of list) {
			if (att.url?.startsWith('blob:')) URL.revokeObjectURL(att.url);
		}
	}
	// Solo alla distruzione: l'effetto non ha dipendenze e la lettura avviene nel teardown.
	$effect(() => () => releaseAttachments(untrack(() => attachments)));

	function pickSuggestion(item: SuggestionItem) {
		if (!currentTrigger || !editorRef) return;

		if (item.kind === 'file') {
			const badge = createFileBadgeElement(item.item.path);
			editorRef.replaceTrigger(badge, currentTrigger);
			currentTrigger = null;
		} else if (item.kind === 'reference') {
			const selected = item.category === 'attachment' ? attachments.find(a => String(a.id) === item.id) : undefined;
			editorRef.replaceTrigger(null,currentTrigger);
			currentTrigger = null;
			if (selected) editorRef.insertAttachment(selected.id,{forceInline:true});
			else if (item.wire.startsWith('@foto[')) editorRef.insertPlainText(`${item.wire} `);
			else editorRef.insertReference(item.label,item.wire);
		} else if (item.kind === 'cmd') {
			const cmd = item.command;
			const isImmediate =
				!item.isSkill && ['new', 'copy', 'model', 'role', 'thinking'].includes(cmd.name);

			if (isImmediate) {
				trackSlash(`/${cmd.name}`);
				editorRef.replaceTrigger(null, currentTrigger);
				currentTrigger = null;
				executeImmediateCommand(cmd.name);
			} else {
				const badge = createCommandBadgeElement(cmd.name);
				editorRef.replaceTrigger(badge, currentTrigger);
				currentTrigger = null;
			}
		}
	}

	function executeImmediateCommand(name: string) {
		if (name === 'model' || name === 'role' || name === 'thinking') {
			activeMenu = name;
			return;
		}
		if (name === 'new') {
			// La nuova chat non eredita la bozza: il percorso da testo
			// («/new» + Invio) la consuma in handleSubmit; Alt+N e la scelta
			// dalla palette devono fare lo stesso, altrimenti il testo vecchio
			// ricompare nella chat appena nata. Gli allegati restano, come per
			// gli altri comandi di Studio.
			clearDraftText();
			if (onSlashCommand?.(`/${name}`)) return;
			if (onNewChat) onNewChat();
			else void session.newSession();
			return;
		}
		if (onSlashCommand?.(`/${name}`)) return;
	}

	// Livelli offerti dalla sessione: «auto» esiste solo per task e ruoli. Si
	// mostrano solo gli sforzi che il modello attivo accetta; la scala intera
	// resta per i modelli che non li dichiarano.
	const CHAT_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
	const chatThinkingLevels = $derived<readonly ThinkingLevel[]>(
		supportedThinkingLevels(session.model) ?? CHAT_THINKING_LEVELS
	);

	// omp esegue i comandi in fila: un `set_thinking_level` + `get_state` per
	// ogni passo dello slider allungava la coda. Mentre un cambio e' in volo si
	// tiene solo l'ultimo livello chiesto, e lo stato si rilegge una volta alla fine.
	let thinkingInFlight = false;
	let thinkingQueued: ThinkingLevel | null = null;
	let thinkingRequested: ThinkingLevel | null = null;

	async function applyThinkingLevel(level: ThinkingLevel) {
		thinkingRequested = level;
		if (thinkingInFlight) {
			thinkingQueued = level;
			return;
		}
		thinkingInFlight = true;
		const target = session;
		try {
			let next: ThinkingLevel | null = level;
			while (next && target === session) {
				thinkingQueued = null;
				await target.client.send({ type: 'set_thinking_level', level: next });
				next = thinkingQueued;
			}
			await target.refreshState();
		} catch (error) {
			target.flashNotice('error', error instanceof Error ? error.message : String(error));
		} finally {
			thinkingInFlight = false;
			thinkingQueued = null;
			thinkingRequested = null;
		}
	}

	function cycleThinkingLevel() {
		const levels = chatThinkingLevels;
		const current = thinkingRequested ?? session.thinkingLevel ?? 'off';
		const next = levels[(levels.indexOf(current) + 1) % levels.length];
		void applyThinkingLevel(next);
	}

	// La larghezza della barra la segue il ResizeObserver; qui cio' che ne cambia il contenuto.
	$effect(() => {
		if (!visible || shellOverride || ask) return;
		void [
			toolbarLeftPins, toolbarCenterPins, spillPins,
			activeRole, activeModelName, session.model?.provider,
			session.isStreaming, canStop, stopArmed, showDictation, standardChat,
			session.plan.active, session.btw.open, session.btw.busy
		];
		fitToolbar();
	});

	/**
	 * Richiama in bozza l'ultimo messaggio in coda: esce dalla coda di omp
	 * (`remove_queued_message`) e torna nell'editor accanto alla bozza. La
	 * gesture ha senso a bozza vuota, come il dequeue della TUI.
	 */
	async function recallQueuedMessage(chip: QueuedMessage) {
		const restored = await session.removeQueuedMessage(chip.text, chip.queue);
		if (restored) restoreQueue([restored]);
	}

	function handleKeydownFilter(e: KeyboardEvent): boolean {
		// Ctrl+Tab e Ctrl+Shift+Tab sono del guscio (progetto successivo /
		// precedente): il controllo viene prima della palette, che con Tab
		// sceglierebbe una voce mentre il guscio cambia progetto.
		if (isShellProjectTab(e)) return false;

		if (e.altKey && e.key === 'ArrowUp' && isDraftEmpty()) {
			const chip = session.lastQueuedMessage();
			if (chip) {
				e.preventDefault();
				void recallQueuedMessage(chip);
				return true;
			}
		}
		if (currentTrigger && suggestItems.length > 0) {
			const action = suggestKeyAction(e, suggestItems.length, suggestIndex);
			if (action?.kind === 'move') suggestIndex = action.index;
			else if (action?.kind === 'pick') {
				const target = suggestItems[suggestIndex];
				if (target) pickSuggestion(target);
			} else if (action?.kind === 'dismiss') {
				if (editorRef) editorRef.dismissCurrentTrigger(currentTrigger);
				currentTrigger = null;
			}
			if (action) return true;
		}

		if (e.key === 'Tab' && e.shiftKey) {
			e.preventDefault();
			cycleThinkingLevel();
			return true;
		}

		return false;
	}

	// Scorciatoie della superficie GUI (docs/SHORTCUTS.md). Ascoltate sulla finestra
	// perche' valgono anche con il fuoco fuori dal composer; chi scrive in un'altra
	// superficie (Monaco, terminale, AskCard) tiene i propri tasti.
	function handleWindowKeydown(e: KeyboardEvent) {
		// `isImeComposing` copre anche WebView2/Safari, che consegnano il tasto
		// di conferma della composizione con `isComposing` gia' falso.
		if (!visible || suspended || e.defaultPrevented || isImeComposing(e) || rootEl?.closest('[inert]')) return;
		const activeEl = document.activeElement;
		const insideComposer = !!rootEl && activeEl instanceof Node && rootEl.contains(activeEl);
		// Dentro il composer ci sono anche campi veri (ricerca modello,
		// percorso allegati, editor del loop): li' i tasti sono del campo.
		if (insideComposer && isComposerTextField(activeEl)) return;
		if (!insideComposer && (isTypingSurface(e.target) || isTypingSurface(activeEl))) return;
		if (settingsStore.open || modelSettingsStore.isOpen || shortcutsModalStore.isOpen) return;

		// Modalita' Piano: stessa combinazione del Terminale (app.plan.toggle).
		if (isPlanToggleChord(e, IS_MAC)) {
			e.preventDefault();
			void session.plan.toggle();
			return;
		}

		// Alt+lettera su Windows/Linux, Ctrl+Opzione+lettera su Mac: Opzione da
		// sola scrive caratteri (€ ç ñ) e non va rubata.
		const chord = composerChord(e, IS_MAC);
		if (chord === null) return;
		const ctrlOnly = chord === 'command';
		// e.code prima di e.key: con Alt alcuni layout producono caratteri speciali.
		const key = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
		if (chord === 'letter' && yieldsToShellShortcut(key, IS_MAC, insideComposer)) return;

		if (ctrlOnly) {
			if (key === 'b') {
				// Domanda a margine. Nel composer (contenteditable) Ctrl+B
				// farebbe il grassetto: il default va fermato in ogni caso.
				e.preventDefault();
				session.btw.toggle();
				return;
			}
			if (key === 'p') {
				// Senza preventDefault la WebView apre la stampa.
				e.preventDefault();
				onSlashCommand?.('/role next');
			} else if (key === 'c' && canStop && !window.getSelection()?.toString()) {
				e.preventDefault();
				stopControl.press();
			}
			return;
		}

		const digit = /^(?:Digit|Numpad)([1-6])$/.exec(e.code)?.[1];
		if (digit) {
			const chip = showSuggestionChips ? displayedSuggestions[Number(digit) - 1] : undefined;
			if (chip) {
				e.preventDefault();
				insertComposerText(chip.prompt);
				focus();
			}
			return;
		}

		const toggle = (menu: 'role' | 'model' | 'thinking') => {
			activeMenu = activeMenu === menu ? null : menu;
		};
		switch (key) {
			case 'r':
				toggle('role');
				break;
			case 'p':
				toggle('model');
				break;
			case 'm':
				toggle('thinking');
				break;
			case 't':
				cycleThinkingLevel();
				break;
			case 'c':
				if (canStop) stopControl.press();
				else clear();
				break;
			case 'e':
				focus();
				break;
			case 'n':
				executeImmediateCommand('new');
				break;
			default:
				return;
		}
		e.preventDefault();
	}

	// Invio del messaggio: la bozza rimane intatta finche' omp o la coda locale accettano.
	let submitting = false;
	// Conta gli invii partiti: rinasce la freccia e ne anima il ritorno.
	let sentCount = $state(0);
	let skipQuotaGate = false;
	let quotaHold = $state<{ resetsAt?: number } | null>(null);

	function waitForWindowReset() {
		const text = editorRef?.getWireText(isSkillCommand) ?? '';
		const result = scheduledMessages.park({
			sessionId: session.sessionId,
			text,
			draft: { mode: 'reset', custom: '', clock: '', text, invalid: '' },
			provider: session.model?.provider ?? '',
			modelId: session.model?.id ?? ''
		});
		quotaHold = null;
		if (!result.ok) {
			session.flashNotice(
				'warning',
				result.error === 'no-session' ? m.schedmsg_need_session() : m.schedmsg_need_text()
			);
			return;
		}
		if (attachments.length > 0) session.flashNotice('info', m.schedmsg_attachments_stay());
		clearDraftText();
	}

	async function handleSubmit(isAlt = false, prepared?: string) {
		if (!editorRef || submitting || suspended || isDraftEmpty()) return;
		if (prepared === undefined && !skipQuotaGate && !wireDraft.trimStart().startsWith('/') && assist?.submit(isAlt)) return;
		submitting = true;
		// Un nuovo invio chiude l'esito precedente, errori compresi.
		session.dismissComposerNotice();
		try {
			const imageRefs: ImageRef[] = [];
			const photos = attachments.filter(a => a.kind === 'image' && a.base64);
			const segments = editorRef.getSegments();
			const sentDraftWire = segmentsToWireText(segments, isSkillCommand, (id, start, end) => {
				const image = photos.findIndex(photo => String(photo.id) === String(id));
				if (image >= 0) imageRefs.push({ image, start, end });
			});
			let wireText = prepared ?? sentDraftWire;
			// I comandi di Studio passano dal guscio prima di omp; cio' che il
			// guscio non riconosce (skill, comandi delle estensioni) va a omp.
			const route = routeComposerSubmit(wireText);
			if (prepared === undefined) {
				if (route.kind === 'studio' || /^\s*\/skill:/i.test(wireText)) trackSlash(wireText);
				// Le skill citate dentro la frase; quella in testa e' gia' contata.
				const lead = segments.find((segment) => segment.t !== 'text' || segment.s.trim());
				for (const segment of segments) {
					if (segment.t !== 'cmd' || segment === lead || !isSkillCommand(segment.name)) continue;
					trackSlash(`/skill:${segment.name.replace(/^skill:/, '')}`);
				}
			}
			if (prepared === undefined && route.kind === 'studio' && onSlashCommand?.(route.raw)) {
				// Il comando consuma solo il testo: allegati e immagini restano per
				// il prossimo messaggio invece di sparire senza essere mai partiti.
				clearDraftText();
				quotaHold = null;
				return;
			}
			// Finestra del provider finita: non mandare in silenzio sui fallback.
			if (!skipQuotaGate) {
				const provider = session.model?.provider;
				const window = provider
					? usageWindow(limitsForModel(quotaStore.reports, provider, session.model?.id ?? ''), Date.now())
					: null;
				if (window?.exhausted) {
					quotaHold = { resetsAt: window.resetsAt };
					return;
				}
			} else {
				skipQuotaGate = false;
			}
			// Il controllo del primo messaggio gira dopo la bolla, non prima:
			// l'Invio deve vedersi subito e i passi compaiono in chat.
			const gate = onBeforeFirstPrompt && !session.entries.some((entry: TranscriptEntry) => entry.kind === 'user')
				? onBeforeFirstPrompt
				: undefined;
			const sent = [...attachments];
			// «Usa nel messaggio»: la citazione della domanda a margine entra
			// nel contesto solo adesso, in testa al messaggio inviato.
			const quote = session.btw.quote;
			if (quote) wireText = withBtwQuote(quote.markdown, wireText);
			// Note visive: un blocco compatto in coda al testo e un solo fotogramma
			// annotato. Se la cattura non c'e' (o il modello non vede), solo testo.
			const sentNotes = labNotes && labNotes.notes.length > 0 ? labNotes : null;
			let notesImage: ImageContent | null = null;
			if (sentNotes) {
				const noteList = $state.snapshot(sentNotes.notes) as LabNote[];
				const wantsImage = modelSupportsImages(session.model);
				const frame = wantsImage ? await sentNotes.frameForSend() : null;
				if (frame) {
					try {
						const img = await renderAnnotatedFrame(frame, noteList);
						notesImage = { type: 'image', data: img.data, mimeType: img.mimeType };
					} catch {
						notesImage = null;
					}
				}
				if (wantsImage && !notesImage) session.flashNotice('warning', m.lab_notes_frame_failed_notice());
				wireText = appendLabNotes(
					wireText,
					formatLabNotesBlock(noteList, {
						labels: labNotesLabels(),
						viewport: sentNotes.viewport,
						imageAttached: notesImage !== null
					})
				);
			}
			wireText = addDocuments(wireText,sent);
			wireText = appendPhotoNotes(wireText, sent);
			const imagesToSend: ImageContent[] = photos
				.map((a) => ({ type: 'image', data: a.base64!, mimeType: a.mimeType || 'image/jpeg' }));
			if (notesImage) imagesToSend.push(notesImage);
			if (imagesToSend.length) {
				rememberImageRefs(wireText, imagesToSend, sentDraftWire, imageRefs);
			}
			let behavior: StreamingBehavior = sendBehaviorChoice;
			if (isAlt) behavior = behavior === 'steer' ? 'followUp' : 'steer';
			// In Piano la bolla prende il badge «Piano».
			if (session.plan.active) session.plan.notePlanPrompt(wireText);
			let cleared = false;
			const clearSent = () => {
				if (cleared) return;
				cleared = true;
				sentCount += 1;
				// Anche con testo nuovo scritto durante l'invio si rimuove solo cio'
				// che e' partito: il messaggio successivo e i suoi allegati restano.
				clearAfterSend(sent, sentDraftWire);
				if (quote && session.btw.quote === quote) session.btw.clearQuote();
				sentNotes?.clear();
			};
			const result = await session.prompt(wireText, imagesToSend, behavior, { gate, onShown: clearSent });
			if (result === 'sent' || result === 'deferred') {
				trackMessage({ attachments: sent.length > 0 });
				// L'istantanea fissata ha accompagnato questo invio: si toglie solo
				// dopo che il contesto e' stato incorporato nel messaggio reale.
				clearSelectionSnapshot(session);
				clearSent();
			}
		} catch (error) {
			session.flashNotice(
				'error',
				m.chat_v2_composer_prompt_rejected({ error: error instanceof Error ? error.message : String(error) })
			);
		} finally {
			submitting = false;
		}
	}

	/** Rimanda cio' che e' nel composer, come l'Invio. */
	export function submit(): void {
		void handleSubmit();
	}

	export function hasDraft(): boolean {
		return canSend;
	}

	export function isDraftEmpty(): boolean {
		return (!editorRef || editorRef.getIsEmpty()) && attachments.length === 0 && !session.btw.quote && labNoteCount === 0;
	}

	/**
	 * Il testo del composer vive nel DOM del contenteditable, che sparisce
	 * quando Chat viene smontato (passaggio GUI -> Terminale): si conserva
	 * per corsia al primo `input` e si rilegge alla rimonta. Il deposito e'
	 * solo testo: gli allegati hanno dati e URL legati al componente.
	 */
	function draftKey(): string {
		// La stessa corsia esiste anche sulle copie del progetto in altre
		// macchine: la bozza dell'una non deve comparire nell'altra.
		return `${session.sessionKey}:${session.machineId ?? ''}`;
	}

	function rememberDraft(wireText?: string): void {
		if (!editorRef) return;
		// Chi arriva da un input passa gia' il wire letto dal derivato: non si
		// riserializza il DOM una seconda volta per ricordare la bozza.
		rememberComposerDraft(draftKey(), wireText ?? editorRef.getWireText(isSkillCommand));
	}

	/** Consuma la bozza (invio riuscito, comando, nuova chat): non deve tornare. */
	function clearDraftText(): void {
		editorRef?.clear();
		currentTrigger = null;
		// La bozza ripristinata non e' piu' nel composer: non deve essere
		// cancellata ne' sovrascritta da un invio o una sospensione successivi.
		restoredDraftId = undefined;
		forgetComposerDraft(draftKey());
	}

	// Rilettura alla rimonta, dopo che il contenteditable del figlio esiste.
	let draftRestored = false;
	$effect(() => {
		const editor = editorRef;
		if (!editor || draftRestored) return;
		draftRestored = true;
		const saved = composerDraft(draftKey());
		if (!saved) return;
		void tick().then(() => {
			// Solo su un editor ancora vuoto: un testo arrivato nel frattempo
			// (es. `insertComposerText` all'apertura) ha la precedenza.
			if (editor !== editorRef || !editor.getIsEmpty()) return;
			editor.setPlainText(saved, isSkillCommand);
		});
	});


	export function clear(): void {
		collection?.reset();
		clearDraftText();
		releaseAttachments(attachments);
		attachments = [];
		savedSelection = undefined;
	}

	/** Dopo l'invio restano gli allegati aggiunti mentre la richiesta era in volo. */
	function clearAfterSend(sent: ComposerAttachment[], sentDraftWire: string): void {
		consumeStoredDraft();
		collection?.reset();
		const currentWire = currentComposerText();
		if (!editorRef || currentWire === sentDraftWire) {
			clearDraftText();
		} else {
			const remainder = remainingDraftText(currentWire, sentDraftWire);
			currentTrigger = null;
			forgetComposerDraft(draftKey());
			if (remainder) editorRef.setPlainText(remainder, isSkillCommand);
			else clearDraftText();
		}
		releaseAttachments(sent);
		attachments = remainingAfterSend(attachments, sent);
	}

	export function focus(): void {
		// Un tick di una risposta o di un cambio corsia puo' arrivare dopo
		// l'apertura del task, anche se la chat e' ancora montata e visibile.
		if (!visible || suspended || rootEl?.closest('[inert]')) return;
		editorRef?.focus();
	}

	export function citeTasks(text: string): void {
		editorRef?.focusEnd();
		editorRef?.insertPlainText(`${wireDraft.trim() ? '\n\n' : ''}${text} `);
	}

	export function insertComposerText(text: string): void {
		if (editorRef) {
			editorRef.setPlainText(text, isSkillCommand);
		}
	}

	// Testo da altre superfici (Laboratorio, «Chiedi all'agente»): entra alla
	// posizione del cursore e non sostituisce la bozza in corso.
	$effect(() => {
		const target = session;
		return target.registerComposerInsertHandler((text: string) => {
			editorRef?.insertPlainText(text, isSkillCommand);
		});
	});

	// Microfono locale: chiudere o nascondere il composer annulla la cattura,
	// cosi' nessun risultato tardi entra in un'altra bozza.
	$effect(() => {
		const target = session;
		return () => target.cancelDictation();
	});
	$effect(() => {
		if (!visible || suspended) {
			if (session.dictationPhase !== 'idle') session.cancelDictation();
		}
	});

	// L'input ritirato dalla coda (Stop, modifica di un chip) torna qui: la
	// sessione conosce il protocollo, il composer conosce l'editor.
	$effect(() => {
		const target = session;
		return target.registerQueueRestoreHandler((entries: readonly RestoredQueuedMessage[]) => restoreQueue(entries));
	});

	/**
	 * Riporta nell'editor l'input ritirato dalla coda di omp: il testo si
	 * accoda alla bozza corrente (una riga vuota in mezzo), le immagini vanno
	 * negli allegati. Sostituisce il vecchio ripristino a bozza vuota, che
	 * rifiutava di lavorare con una bozza presente e perdeva il messaggio.
	 */
	export function restoreQueue(entries: readonly RestoredQueuedMessage[]): void {
		if (!editorRef) return;
		const restored = restoredQueueText(entries);
		const images = restoredQueueImages(entries);
		if (!restored && images.length === 0) return;
		const draft = editorRef.getWireText(isSkillCommand);
		editorRef.setPlainText(restoreBesideDraft(draft, restored), isSkillCommand);
		if (images.length > 0) attachments = [...attachments, ...images.map(imageContentToAttachment)];
		focus();
	}

	/**
	 * Porta nella bozza uno screenshot da segnalare (BRW-009) e apre l'editor
	 * foto sopra: testo e immagine entrano accanto a cio' che c'e' gia'.
	 */
	export function reportImage(text: string, name: string, image: ImageContent): void {
		if (!editorRef) return;
		const attachment = { ...imageContentToAttachment(image), name };
		attachments = [...attachments, attachment];
		editorRef.setPlainText(
			restoreBesideDraft(editorRef.getWireText(isSkillCommand), text),
			isSkillCommand
		);
		editorRef.focusEnd();
		void collection?.annotate(attachment.id);
	}

	const canSend = $derived(
		currentSegments.some((s) => s.t !== 'text' || s.s.trim().length > 0) ||
			attachments.length > 0 ||
			session.btw.quote !== null ||
			labNoteCount > 0
	);
	/** Il pulsante «A margine» c'e' solo se omp sa rispondere (18.6.3+); lo sondano l'avvio e il primo uso. */
	const showBtwButton = $derived(session.isReady && session.btw.supported !== false);
	const isLab = $derived(Boolean(session.labConfig));
	const placeholderText = $derived(
		session.plan.active
			? (isLab ? m.plan_lab_composer_placeholder() : m.plan_composer_placeholder())
			: session.isStreaming
				? m.chat_v2_composer_placeholder_busy()
				: m.chat_v2_composer_placeholder_idle()
	);
	const planActive = $derived(session.plan.active);

	// Chip di risposta: le statiche configurate davanti, poi quelle generate dal
	// modello leggero sull'ultimo turno (anche quando l'agente chiude con una
	// domanda senza tool ask). Solo ad agente fermo e bozza vuota: una chip
	// sostituisce il testo, non deve cancellare quello che si sta scrivendo.
	const displayedSuggestions = $derived.by<SuggestionChipItem[]>(() =>
		composeSuggestionChips(
			visibleSuggestions(settingsStore.promptSuggestions, MAX_STATIC_CHIPS),
			session.suggestions.items,
			settingsStore.suggestions.maxDynamic
		)
	);
	// Nessun chip all'avvio (hero): hanno senso solo dopo una risposta dell'agente.
	const hasAssistantTurn = $derived(session.entries.some((e: TranscriptEntry) => e.kind === 'assistant'));
	const showSuggestionChips = $derived(
		visible &&
			hasAssistantTurn &&
			!session.isStreaming &&
			!canSend &&
			!currentTrigger &&
			displayedSuggestions.length > 0
	);

	/**
	 * Le chip le disegna Chat.svelte sopra il vassoio (todo, subagenti, coda):
	 * qui in mezzo staccherebbero il vassoio dal riquadro a cui e' agganciato.
	 * Lo stato resta qui perche' dipende dalla bozza e dalla tendina @ e /.
	 */
	export function visibleSuggestionChips(): SuggestionChipItem[] {
		return showSuggestionChips ? displayedSuggestions : [];
	}

	export function applySuggestionChip(prompt: string): void {
		insertComposerText(prompt);
		focus();
	}

	let machineIndicator = $state<{ show: () => void } | null>(null);

	/** Apre il menu delle macchine: lo chiede l'avviso di macchina caduta. */
	export function openMachineMenu(): void {
		machineIndicator?.show();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<!-- Il trascinamento dal sistema operativo arriva come evento nativo di
     Tauri e lo gestisce Chat.svelte (addPaths): i gestori HTML non ricevono file. -->
<div bind:this={rootEl} class="composer-root" class:hidden={!visible && !ask}>
	{#if !shellOverride}
		<PrewalkCard {session} models={availableModels} {roleAssignments} />
	{/if}
	<ExtensionWidgets widgets={session.extensionWidgets} placement="aboveEditor" />

	{#if quotaHold}
		<div
			class="quota-hold"
			role="status"
			transition:chatReveal={{ duration: 200, blur: 4, distance: 2 }}
		>
			<p class="quota-hold-title">{m.schedmsg_quota_title()}</p>
			<p class="quota-hold-body">
				{quotaHold.resetsAt
					? m.schedmsg_quota_body({ when: new Date(quotaHold.resetsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })
					: m.schedmsg_quota_body_unknown()}
			</p>
			<div class="quota-hold-actions">
				<button type="button" class="ui-button ui-button-primary" onclick={waitForWindowReset}>{m.schedmsg_quota_wait()}</button>
				<button
					type="button"
					class="ui-button ui-button-secondary"
					onclick={() => {
						skipQuotaGate = true;
						quotaHold = null;
						void handleSubmit(false);
					}}
				>
					{m.schedmsg_quota_send()}
				</button>
				<button type="button" class="ui-button ui-button-ghost" onclick={() => (quotaHold = null)}>{m.schedmsg_quota_dismiss()}</button>
			</div>
		</div>
	{/if}

	{#if shellOverride}
		{@render shellOverride()}
	{/if}

	<!-- Linguetta del Piano (GRA-008): spunta dal bordo tratteggiato del riquadro. -->
	{#if planActive}
		{@const exitLabel = isLab ? m.plan_lab_pill_exit_title() : m.plan_pill_exit_title()}
		<div class="plan-tab-row" transition:chatReveal={{ duration: MOVE_MS, blur: 3, distance: 4 }}>
			<span class="plan-tab">
				<IconPlan aria-hidden="true" />
				<strong class="plan-tab-name">{isLab ? m.plan_lab_pill_label() : m.plan_pill_label()}</strong>
				<span class="plan-tab-note">{m.plan_tab_readonly()}</span>
				<Tooltip text={exitLabel} placement="top" offset={4}>
					<button
						type="button"
						class="plan-tab-close ui-press"
						aria-label={exitLabel}
						disabled={session.plan.handingOff}
						onclick={() => void session.plan.toggle()}
					>
						<IconClose />
					</button>
				</Tooltip>
			</span>
		</div>
	{/if}

	<!-- Tendina suggerimenti @ o / ancorata sul Range rect del cursore -->
	{#if currentTrigger && suggestItems.length > 0 && !shellOverride}
		<SuggestPanel
			kind={currentTrigger.kind}
			query={currentTrigger.query}
			items={suggestItems}
			selectedIndex={suggestIndex}
			left={suggestAnchor.left}
			bottom={suggestAnchor.bottom}
			top={suggestAnchor.top}
			onPick={pickSuggestion}
			onHover={(idx) => (suggestIndex = idx)}
		/>
	{/if}

	<!-- Sfogliatore degli allegati: nasce sopra il composer, sulla macchina della sessione -->
	{#if attachPalette && !shellOverride}
		<div
			bind:this={attachPaletteEl}
			class="attach-palette"
			role="dialog"
			aria-label={attachPalette === 'files'
				? m.chat_v2_composer_attach_palette_files()
				: m.chat_v2_composer_attach_palette_folder()}
			popover="manual"
			use:anchoredPopover={{
				anchor: rootEl,
				placement: 'top',
				offset: 8,
				matchWidth: true,
				constrainHeight: true,
				motion: true
			}}
			onkeydowncapture={handleAttachPaletteKeydown}
			use:focusAttachPath
		>
			<PathBrowser
				mode={attachPalette === 'files' ? 'files' : 'folders'}
				multiple={attachPalette === 'files'}
				machine={attachMachine}
				startPath={attachRoot}
				actionLabel={attachPalette === 'files'
					? m.chat_v2_composer_attach_confirm_files()
					: m.chat_v2_composer_attach_confirm_folder()}
				height={300}
				onSelect={(selection) => void attachFromBrowser(selection)}
				onCancel={() => closeAttachPalette(true)}
			/>
		</div>
	{/if}

	<!-- Riquadro principale del composer (nascosto, non smontato, sotto /loop) -->
	<div class="composer-shell" class:fresh={!hasAssistantTurn && !session.isStreaming} class:dragging={dropTarget} class:planmode={planActive} class:shell-hidden={Boolean(shellOverride) && !ask} class:answering={Boolean(ask)}>
		<!-- Contesto usato sul bordo superiore: apre il pannello di dettaglio. -->
		{#if showContextEdge}
			<div class="context-edge">
				<MenuButton
					open={activeMenu === 'context'}
					title={m.chat_v2_composer_context_title()}
					ariaLabel={contextTooltip}
					tooltip={contextTooltip}
					hasPopup="dialog"
					contentRole="dialog"
					align="right"
					width="min(320px, calc(100vw - 16px))"
					className="context-edge-btn"
					onToggle={() => (activeMenu = activeMenu === 'context' ? null : 'context')}
					onClose={() => (activeMenu = null)}
				>
					{#snippet trigger()}
						<Meter value={contextPct} tone={contextTone} stretch />
						{#if session.cacheWarmingInFlight}
							<span class="context-warming-dot" aria-hidden="true"></span>
						{/if}
						<span class="context-edge-text tone-{contextTone}">
							{m.composer_context_edge({ percent: Math.round(contextPct * 100), total: formatTokens(contextWindowMax) })}
						</span>
					{/snippet}
					{#snippet children()}
						<ContextPanel
							{session}
							cacheWarmingMode={settingsStore.general.cacheWarming}
							draftTokens={draftTokensEstimate}
							onCompact={() => {
								activeMenu = null;
								void session.requestCompact();
							}}
						/>
					{/snippet}
				</MenuButton>
			</div>
		{/if}
		{#if dock}{@render dock()}{/if}
		{#if ask}
			<div class="composer-ask-slot">{@render ask()}</div>
		{/if}
		{#if activeCmdDef}
			<div class="cmd-strip rv-blur" style="--dur: var(--dur-gesture, 150ms); --blur: 4px;">
				<span class="cmd-strip-icon">
					{#if isSkillCommand(activeCmdDef.name)}
						<IconSparkles />
					{:else}
						<span class="font-mono">/</span>
					{/if}
				</span>
				<span class="cmd-strip-name font-mono">/{activeCmdDef.name}</span>
				<span class="cmd-strip-desc" title={activeCmdDef.description}>{activeCmdDef.description}</span>
				{#if activeCmdDef.input?.hint}
					<span class="cmd-strip-hint font-mono">‹{activeCmdDef.input.hint}›</span>
				{/if}
			</div>
		{/if}

		<!-- Citazione da «A margine»: entra nel contesto solo all'invio -->
		{#if session.btw.quote}
			{@const quote = session.btw.quote}
			<div class="btw-quote-row">
				<div class="btw-quote-chip rv-blur" style="--dur: var(--dur-gesture, 150ms); --blur: 3px;" role="note" aria-label={m.btw_quote_aria()}>
					<span class="btw-quote-icon" aria-hidden="true"><IconQuote /></span>
					<strong>{m.btw_title()}</strong>
					<span class="btw-quote-text" title={quote.answer}>«{quote.question}» — {btwQuotePreview(quote.answer)}</span>
					<Tooltip text={m.btw_quote_remove()} placement="top" offset={4}>
						<button
							type="button"
							class="btw-quote-remove ui-press"
							aria-label={m.btw_quote_remove()}
							onclick={() => session.btw.clearQuote()}
						>
							<IconClose />
						</button>
					</Tooltip>
				</div>
			</div>
		{/if}

		{#if labNotes && labNoteCount > 0}
			<LabNotesQueue notes={labNotes} />
		{/if}

		<ComposerCollection
			bind:this={collection}
			bind:attachments
			covered={currentSegments.some(s => (s.t === 'attachment' || s.t === 'attachmentRef') && s.id === attachments[0]?.id)}
			getComposerText={currentComposerText}
			onMention={text => editorRef?.insertPlainText(text)}
			onInsert={id => {
				if (attachmentSelection) editorRef?.restoreSelection(attachmentSelection);
				editorRef?.insertAttachment(id,{forceInline:true});
			}}
			onError={reason => session.flashNotice('error',reason)}
		/>
		<input hidden type="file" accept="image/*" bind:this={imagePicker} onchange={() => {
			if (!imagePicker?.files?.length) return;
			void addFiles(Array.from(imagePicker.files));
			imagePicker.value = '';
		}} />
		{#if board?.selected}
			<button class="cite-tasks ui-press" type="button" onclick={board.cite}>
				<IconListTodo />{m.home_cite({count: board.selected})}
			</button>
		{/if}
		{#if standardChat && interactive}
			<!-- L'assistente resta ancorato sopra il bordo superiore del composer:
			     il suo pannello non entra nel flusso e non sposta editor e barra. -->
			<PromptAssist
				bind:this={assist}
				bind:waiting
				{session}
				projectId={session.projectKey}
				text={wireDraft}
				onTask={prepareTask}
				onSchedule={body => {
					scheduledMessages.open(session.sessionKey,{mode:'reset',text:body,custom:'',clock:'',invalid:''});
					if (attachments.length) session.flashNotice('info',m.schedmsg_attachments_stay());
				}}
				onReady={(body,alt) => void handleSubmit(alt,body)}
				onReplace={replaceDraft}
			/>
			<SelectionTag {session} />
		{/if}

		<!-- Striscia avviso per modelli senza supporto visione -->
		{#if visualNoVisionWarning}
			<div
				class="vision-warning-strip"
				transition:chatReveal={{ duration: GESTURE_MS, blur: 3, distance: 2 }}
			>
				<IconWarning />
				<span>{m.chat_v2_composer_vision_warning({ model: session.model?.name || session.model?.id || m.chat_v2_composer_model_fallback() })}</span>
				<button type="button" class="change-model-btn" onclick={() => (activeMenu = 'model')}>
					{m.chat_v2_composer_change_model()}
				</button>
			</div>
		{/if}

		<div class="composer-field" onfocusout={() => (selectionOnBlur = editorRef?.saveSelection())}>
		<span class="composer-prompt" aria-hidden="true">›</span>
		<ComposerEditor
			bind:this={editorRef}
			{attachments}
			onAttachmentClick={(id,anchor) => {
				attachmentSelection = editorRef?.saveSelection();
				collection?.open(id,anchor);
			}}
			onMissingImage={() => imagePicker?.click()}
			placeholder={placeholderText}
			onSend={(isAlt) => handleSubmit(isAlt)}
			onFilesPaste={(files) => void addFiles(files)}
			onTriggerChange={(tr) => {
				const opened = tr !== null && currentTrigger === null;
				const opensReference = tr?.kind === '@' && currentTrigger?.kind !== '@';
				currentTrigger = tr;
				if (opened || opensReference) scheduleRootAnchor();
				if (!tr || !opensReference) return;
				const target = session;
				void prefetchReferencePalette(target).then((refreshed) => {
					if (!refreshed || target !== session) return;
					const latest = untrack(() => currentTrigger);
					if (!latest || latest.kind !== '@') return;
					// La lettura dei file puo' finire dopo il debounce: si ripubblica per
					// la query corrente, non per quella di quando la palette si e' aperta,
					// conservando la voce selezionata.
					loadReferenceSuggestions(target, latest.query, untrack(() => attachments));
				});
			}}
			onKeydownFilter={handleKeydownFilter}
			onInput={() => {
				draftRevision += 1;
				selectionOnBlur = undefined;
				if (photoEditor.active) photoEditor.syncComposerText(wireDraft);
				rememberDraft(wireDraft);
			}}
		/>
		</div>

		{#snippet foldedItem(pin: PinnedCommand)}
			{@const entry = manifestMap.get(pin.id)}
			{#if entry}
				<button type="button" role="menuitem" class="ui-press"
					disabled={pin.id === 'plan' ? session.plan.handingOff : isPinnedCommandDisabled(entry)}
					title={pin.id === 'fast' ? fastTooltipText() : undefined}
					aria-label={pin.id === 'fast' ? fastTooltipText() : undefined}
					onclick={() => {
						activeMenu = null;
						if (pin.id === 'btw') session.btw.toggle();
						else if (pin.id === 'plan') void session.plan.toggle();
						else handlePinnedCommand(entry);
					}}>
					{resolveCommandText(entry).title}
				</button>
			{/if}
		{/snippet}

		{#snippet toolbarPinnedItem(pin: PinnedCommand)}
			{@const entry = manifestMap.get(pin.id)}
			{#if entry}
				<ComposerPinnedItem
					{entry}
					form={pin.form}
					zone="toolbar"
					disabled={isPinnedCommandDisabled(entry)}
					disabledReason={entry.id === 'fast' ? (fastDisabledText() ?? '') : ''}
					active={entry.id === 'fast' && fastControl.on}
					pressed={entry.id === 'fast' ? fastControl.pressed : false}
					paused={entry.id === 'fast' && fastControl.paused}
					tooltipText={entry.id === 'fast' ? fastTooltipText() : undefined}
					onActivate={handlePinnedCommand}
				/>
			{/if}
		{/snippet}
		<div class="composer-toolbar" bind:this={toolbarEl} data-fit={toolbarFit}>
			<div class="toolbar-left">
				{#if branchDraft && draftProject}
					<BranchStartMenu
						project={draftProject}
						draft={branchDraft}
						open={activeMenu === 'branch'}
						onToggle={() => (activeMenu = activeMenu === 'branch' ? null : 'branch')}
						onClose={() => (activeMenu = null)}
					/>
				{/if}
				{#if standardChat}
					<MenuButton open={activeMenu === 'mode'} title={m.cmp_mode()} width="max-content" className="composer-mode"
						onToggle={() => activeMenu = activeMenu === 'mode' ? null : 'mode'} onClose={() => activeMenu = null}>
						{#snippet trigger()}<span class="toolbar-attach-icon"><IconMore /></span>{/snippet}
						{#snippet children()}
							<div class="mode-items">
								<button type="button" role="menuitem" class="ui-press" onclick={() => prepareTask({text:wireDraft})}><IconListTodo />{m.cmp_to_task()}</button>
								{#if board}
									<button type="button" role="menuitem" class="ui-press" onclick={() => {activeMenu=null; board?.toggle()}}>
										<IconColumns3 />{board.expanded ? m.task_editor_return_to_chat() : m.home_board_expand()}
									</button>
								{/if}
								<button type="button" role="menuitem" class="ui-press" disabled={!canSend} onclick={inspect}><IconViewPreview />{m.cmp_inspect()}</button>
								<button type="button" role="menuitem" class="ui-press" disabled={!wireDraft.trim()} onclick={() => {activeMenu=null;assist?.improve()}}><IconSparkles />{m.cmp_improve()}</button>
								{#if foldablePins.length && (foldedPins.length || toolbarFit.includes('extras'))}
									<div class="mode-rule"></div>
									{#each foldablePins as pin (pin.id)}{@render foldedItem(pin)}{/each}
								{/if}
							</div>
						{/snippet}
					</MenuButton>
				{/if}
				{#each toolbarLeftPins as pin (pin.id)}
					<span
						class="toolbar-pin-item"
						onoutroend={fitToolbar}
						animate:flip={{ duration: motionReduced() ? 0 : MOVE_MS }}
						in:scale={{ duration: motionReduced() ? 0 : GESTURE_MS, start: 0.85 }}
						out:scale={{ duration: motionReduced() ? 0 : 100, start: 0.85 }}
					>
						{#if pin.id === 'ctl.attach'}
							<MenuButton
								open={activeMenu === 'attach'}
								title={m.chat_v2_composer_attach_title()}
								hasPopup="menu"
								width="min(260px, calc(100vw - 16px))"
								onToggle={() => (activeMenu = activeMenu === 'attach' ? null : 'attach')}
								onClose={() => (activeMenu = null)}
							>
								{#snippet trigger()}
									<span class="toolbar-attach-icon"><IconAttach /></span>
								{/snippet}
								{#snippet children()}
									<AttachMenu
										onPickFiles={() => openAttachPalette('files')}
										onPickFolder={() => openAttachPalette('folders')}
									/>
									{#if session.machineId === LOCAL_MACHINE}
										<div class="mode-items">
											<button type="button" role="menuitem" class="ui-press" onclick={() => captureImage('area')}><IconCamera />{m.cmp_area()}</button>
											<button type="button" role="menuitem" class="ui-press" onclick={() => captureImage('window')}><IconCamera />{m.cmp_window()}</button>
											<button type="button" role="menuitem" class="ui-press" onclick={() => captureImage('studio')}><IconCamera />{m.cmp_studio()}</button>
										</div>
									{/if}
								{/snippet}
							</MenuButton>
						{:else if pin.id === 'ctl.mention'}
							<Tooltip text={m.chat_v2_composer_mention_title()} placement="top" offset={6}>
								<button
									type="button"
									class="composer-icon-btn"
									aria-label={m.chat_v2_composer_mention_title()}
									onclick={() => editorRef?.insertTrigger('@')}
								>
									<IconAt />
								</button>
							</Tooltip>
						{:else}
							{@render toolbarPinnedItem(pin)}
						{/if}
					</span>
				{/each}
				{#if showDictation}
					<span class="toolbar-pin-item" transition:badgeReveal={{ duration: GESTURE_MS }} onoutroend={fitToolbar}>
						<Tooltip text={dictationTooltip} placement="top" offset={6}>
							<button
								type="button"
								class="composer-icon-btn dictation-btn"
								aria-label={dictationLabel}
								aria-pressed={dictationActive}
								disabled={dictationPhase === 'transcribing'}
								onclick={toggleDictation}
							>
								<IconMic />
							</button>
						</Tooltip>
					</span>
				{/if}
			</div>

			<!-- Controlli della sessione: ruolo, modello, thinking e gli altri comandi
			     fissati dall'utente. Non scorre: vedi fitToolbar. -->
			<div
				class="toolbar-controls-strip"
				bind:this={controlsStripEl}
				role="group"
				aria-label={m.composer_controls_strip_aria()}
			>
				{#each toolbarCenterPins as pin (pin.id)}
					<span
						class="toolbar-pin-item"
						class:pin-model={pin.id === 'ctl.model'}
						class:pin-spill={spillPins.includes(pin)}
						onoutroend={fitToolbar}
						animate:flip={{ duration: motionReduced() ? 0 : MOVE_MS }}
						in:scale={{ duration: motionReduced() ? 0 : GESTURE_MS, start: 0.85 }}
						out:scale={{ duration: motionReduced() ? 0 : 100, start: 0.85 }}
					>
						{#if pin.id === 'btw'}
							{#if showBtwButton}
								<Tooltip text={m.btw_button_tooltip()} placement="top" offset={6}>
									<button
										type="button"
										class="btw-pill ui-press"
										class:on={session.btw.open}
										aria-pressed={session.btw.open}
										aria-label={m.btw_button_tooltip()}
										onclick={() => session.btw.toggle()}
									>
										<IconAside aria-hidden="true" />
										<span class="btw-pill-label">{m.btw_title()}</span>
										{#if session.btw.busy && !session.btw.open}
											<span class="btw-pill-live" aria-hidden="true"></span>
										{/if}
									</button>
								</Tooltip>
							{/if}
						{:else if pin.id === 'plan'}
							<Tooltip
								text={planActive
									? (isLab ? m.plan_lab_pill_exit_title() : m.plan_pill_exit_title())
									: (isLab ? m.plan_lab_pill_enter_title({ keys: IS_MAC ? '⌃⌥⇧P' : m.l10n_agentcmp_plan_keys() }) : m.plan_pill_enter_title({ keys: IS_MAC ? '⌃⌥⇧P' : m.l10n_agentcmp_plan_keys() }))}
								placement="top"
								offset={6}
							>
								<button
									type="button"
									class="plan-pill ui-press"
									class:on={planActive}
									aria-pressed={planActive}
									aria-label={isLab ? m.plan_lab_pill_label() : m.plan_pill_label()}
									disabled={session.plan.handingOff}
									onclick={() => void session.plan.toggle()}
								>
									<IconPlan aria-hidden="true" />
									<span class="plan-pill-label">{isLab ? m.plan_lab_pill_label() : m.plan_pill_label()}</span>
								</button>
							</Tooltip>
						{:else if pin.id === 'ctl.role'}
							<MenuButton
								open={activeMenu === 'role'}
								title={m.chat_v2_composer_role_title()}
								ariaLabel={roleTooltip}
								tooltip={roleTooltip}
								hasPopup="listbox"
								width="min(420px, calc(100vw - 16px))"
								maxHeight="560px"
								onToggle={() => (activeMenu = activeMenu === 'role' ? null : 'role')}
								onClose={() => (activeMenu = null)}
							>
								{#snippet trigger()}
									<span class="active-role-dot"></span>
									<span class="role-name font-mono tabular-nums">{activeRole}</span>
								{/snippet}
								{#snippet children()}
									<RoleMenu
										activeRole={activeRole}
										assignments={roleAssignments}
										onPick={(roleId) => {
											activeMenu = null;
											onSlashCommand?.(`/role ${roleId}`);
										}}
									/>
								{/snippet}
							</MenuButton>
						{:else if pin.id === 'ctl.model'}
							<MenuButton
								open={activeMenu === 'model'}
								title={m.chat_v2_composer_model_title()}
								ariaLabel={modelTooltip}
								tooltip={modelTooltip}
								hasPopup="dialog"
								contentRole="dialog"
								width="min(420px, calc(100vw - 16px))"
								maxHeight="440px"
								onToggle={() => (activeMenu = activeMenu === 'model' ? null : 'model')}
								onClose={() => (activeMenu = null)}
							>
								{#snippet trigger()}
									{#if session.model?.provider}
										<ProviderLogo provider={session.model.provider} size={13} />
									{/if}
									<span class="model-name-label">{activeModelName}</span>
									<span class="chevron-indicator"><IconChevronUp /></span>
								{/snippet}
								{#snippet children()}
									<ModelPickerList
										catalog={availableModels}
										loading={modelsLoading}
										value={session.model?.provider && session.model?.id
											? `${session.model.provider}/${session.model.id}`
											: session.model?.id || ''}
										placeholder={m.chat_v2_composer_model_search()}
										onSelect={(selector, mod) => {
											activeMenu = null;
											const provider = mod.provider || (selector.includes('/') ? selector.split('/')[0] : '');
											const modelId = mod.id || (selector.includes('/') ? selector.split('/')[1] : selector);
											if (provider && modelId) {
												const target = session;
												void target.client
													.send({ type: 'set_model', provider, modelId })
													.then(() => {
														trackUsage('chat_model');
														return target.refreshState();
													})
													.catch((error: unknown) =>
														target.flashNotice('error', error instanceof Error ? error.message : String(error))
													);
											}
										}}
										onClose={() => (activeMenu = null)}
									/>
								{/snippet}
							</MenuButton>
						{:else if pin.id === 'ctl.thinking'}
							<MenuButton
								open={activeMenu === 'thinking'}
								title={m.chat_v2_composer_thinking_title()}
								ariaLabel={thinkingTooltip}
								tooltip={thinkingTooltip}
								hasPopup="dialog"
								contentRole="dialog"
								width="min(300px, calc(100vw - 16px))"
								onToggle={() => (activeMenu = activeMenu === 'thinking' ? null : 'thinking')}
								onClose={() => (activeMenu = null)}
							>
								{#snippet trigger()}
									<ThinkingMeter level={activeThinking} />
									<span class="thinking-label font-mono tabular-nums">{activeThinking}</span>
								{/snippet}
								{#snippet children()}
									<!-- Il popover resta aperto mentre si trascina: ogni passo si applica subito. -->
									<div class="thinking-popover">
										{#if modelSupportsReasoning(session.model)}
											<ReasoningSlider
												value={activeThinking}
												levels={chatThinkingLevels}
												onChange={(level) => void applyThinkingLevel(level as ThinkingLevel)}
											/>
										{:else}
											<p class="thinking-unsupported">
												{m.chat_v2_composer_thinking_unsupported({ model: session.model?.name || session.model?.id || m.chat_v2_composer_model_fallback() })}
											</p>
										{/if}
									</div>
								{/snippet}
							</MenuButton>
						{:else}
							{@render toolbarPinnedItem(pin)}
						{/if}
					</span>
				{/each}
				{#if !standardChat && spillPins.length}
					<span class="toolbar-spill">
						<MenuButton
							open={activeMenu === 'more'}
							title={m.composer_more_commands()}
							width="max-content"
							onToggle={() => (activeMenu = activeMenu === 'more' ? null : 'more')}
							onClose={() => (activeMenu = null)}
						>
							{#snippet trigger()}<span class="toolbar-attach-icon"><IconMore /></span>{/snippet}
							{#snippet children()}
								<div class="mode-items">
									{#each spillPins as pin (pin.id)}{@render foldedItem(pin)}{/each}
								</div>
							{/snippet}
						</MenuButton>
					</span>
				{/if}
			</div>

			<!-- Parte destra: Pulsante Invio/Stop -->
			<div class="toolbar-right">
				{#if standardChat}
					<!-- Lo slot di Migliora/Ispeziona resta largo 56 px: i pulsanti compaiono
					     con opacita' e visibilita' ma non spostano l'invio. -->
					<div class="draft-actions" class:shown={canSend} aria-hidden={!canSend}>
						<Tooltip text={m.cmp_improve()} placement="top" offset={6}>
							<button type="button" class="composer-icon-btn" aria-label={m.cmp_improve()} disabled={!canSend || !wireDraft.trim()} onclick={() => assist?.improve()}><IconSparkles /></button>
						</Tooltip>
						<Tooltip text={m.cmp_inspect()} placement="top" offset={6}>
							<button type="button" class="composer-icon-btn" aria-label={m.cmp_inspect()} disabled={!canSend} onclick={inspect}><IconViewPreview /></button>
						</Tooltip>
					</div>
				{/if}
				<!-- Stop resta disponibile anche durante il lavoro in background, senza bloccare l'invio.
				     Se l'abort non ferma l'agente, il pulsante si arma come «Forza arresto». -->
				{#if canStop}
					{@const stopLabel = stopArmed ? m.force_kill_session_btn() : m.chat_v2_composer_stop_tooltip()}
					<span class="stop-slot" transition:scale={{ duration: motionReduced() ? 0 : GESTURE_MS, start: 0.85 }} onoutroend={fitToolbar}>
						<Tooltip text={stopLabel} placement="top" offset={6}>
							<button
								type="button"
								class="composer-send-btn send-btn stop"
								class:armed={stopArmed}
								aria-label={stopLabel}
								onclick={() => stopControl.press()}
							>
								<IconStop />
								{#if stopArmed}
									<span class="stop-force-text">{m.force_kill_session_short()}</span>
								{/if}
							</button>
						</Tooltip>
					</span>
				{/if}
				<span class="sr-only" aria-live="polite">{stopArmed ? m.chat_v2_composer_stop_armed_announce() : ''}</span>
				{#if waiting}
					<button class="send-original ui-press" type="button" onclick={() => handleSubmit(false)}>{m.cmp_send_original()}</button>
				{/if}
				<div class="send-split-group">
						<Tooltip text={sendTooltip} placement="top" offset={6}>
							<button
								type="button"
								class="composer-send-btn send-btn main"
								disabled={!canSend}
								aria-label={sendTooltip}
								onclick={() => handleSubmit(false)}
							>
								{#key sentCount}
									<span class="send-arrow" class:flown={sentCount > 0}><IconArrowUp /></span>
								{/key}
							</button>
						</Tooltip>

						{#if session.isStreaming}
						<MenuButton
							open={activeMenu === 'sendMode'}
							title={m.chat_v2_composer_send_mode_title()}
							hasPopup="menu"
							align="right"
							width="min(240px, calc(100vw - 16px))"
							className="send-mode-trigger"
							onToggle={() => (activeMenu = activeMenu === 'sendMode' ? null : 'sendMode')}
							onClose={() => (activeMenu = null)}
						>
							{#snippet trigger()}
								<span class="send-mode-chevron"><IconChevronUp /></span>
							{/snippet}
							{#snippet children()}
								<div class="send-mode-menu">
									<button
										type="button"
										role="menuitemradio"
										aria-checked={sendBehaviorChoice === 'steer'}
										class="send-mode-option ui-press"
										class:selected={sendBehaviorChoice === 'steer'}
										onclick={() => {
											sendBehaviorChoice = 'steer';
											activeMenu = null;
										}}
									>
										<span class="mode-title">{m.chat_v2_composer_send_steer()}</span>
										<span class="mode-sub">{m.chat_v2_composer_send_mode_default_hint()}</span>
									</button>
									<button
										type="button"
										role="menuitemradio"
										aria-checked={sendBehaviorChoice === 'followUp'}
										class="send-mode-option ui-press"
										class:selected={sendBehaviorChoice === 'followUp'}
										onclick={() => {
											sendBehaviorChoice = 'followUp';
											activeMenu = null;
										}}
									>
										<span class="mode-title">{m.chat_v2_composer_send_followup()}</span>
										<span class="mode-sub">{m.chat_v2_composer_send_mode_alt_hint({ modifier: IS_MAC ? '⌥' : 'Alt' })}</span>
									</button>
								</div>
							{/snippet}
						</MenuButton>
						{/if}
				</div>
			</div>
		</div>
	</div>

	<div class="composer-footer">
		{#if switchNotice}
			{@const pending = switchNotice}
			{@const switchText = pending.kind === 'deferred'
				? m.session_switch_deferred({ machine: pending.machine })
				: pending.kind === 'moved'
					? m.copies_moved_notice({ count: pending.count, from: pending.machine })
					: m.copies_moved_back({ machine: pending.machine })}
			<div class="switch-notice" role="status">
				<span class="switch-text" title={switchText}>{switchText}</span>
				{#if pending.kind !== 'moved-back'}
					<button
						type="button"
						class="switch-action"
						onclick={() => (pending.kind === 'deferred'
							? cancelMachineSwitch(session.sessionKey)
							: void undoMovedChanges(session.sessionKey, pending.id))}
					>
						{m.common_cancel()}
					</button>
				{/if}
			</div>
		{/if}
		{#if session.machineId && machineChoices.length > 1 && onPickMachine}
			<MachineIndicator
				bind:this={machineIndicator}
				machines={machineChoices}
				current={session.machineId}
				blocked={machineBlocked}
				onChange={onPickMachine}
			/>
		{/if}
		<ComposerStatusLine
			{session}
			{activeRole}
			{isLab}
			{layout}
			visible={visible || Boolean(ask)}
			draftTokens={draftTokensEstimate}
			onActivateCommand={handlePinnedCommand}
			onInsertMention={() => {
				editorRef?.insertTrigger('@');
				focus();
			}}
		/>
	</div>
	<ExtensionWidgets widgets={session.extensionWidgets} placement="belowEditor" />
</div>

<style>
	/* Indicatore della macchina sopra la riga di stato: una riga sola quando
	   c'è, nessuno spazio quando il progetto vive su una macchina sola. */
	.composer-footer {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 0 2px;
	}

	/* Avviso del cambio macchina (R-MI-62, R-MI-63): una riga sola sotto il
	   composer, dove l'utente ha appena cliccato la macchina. */
	.switch-notice {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 1px 2px;
		font-size: var(--text-caption);
		line-height: 1.4;
		color: var(--ink-muted);
	}
	.switch-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.switch-action {
		flex: none;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--ink);
		font: inherit;
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.switch-action:hover {
		color: var(--brand-ink);
	}

	/* Nel top layer (popover="manual") lo sfogliatore non viene tagliato da
	   nessun overflow; il piazzamento e' di anchoredPopover, ancorato al composer. */
	.attach-palette {
		position: fixed;
		inset: auto;
		margin: 0;
		z-index: var(--z-overlay);
		max-width: calc(100vw - 24px);
		max-height: min(var(--anchored-space, calc(100vh - 24px)), 520px);
		overflow: hidden;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
	}

	.composer-root {
		position: relative;
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		container-type: inline-size;
		/* Gutter unico delle righe interne: banner, toolbar, editor e citazione
		   partono dalla stessa colonna sinistra. */
		--composer-gutter: 14px;
	}

	.composer-root.hidden {
		display: none;
	}

	.composer-shell.shell-hidden {
		display: none;
	}

	.context-edge {
		display: flex;
		padding: 4px var(--composer-gutter) 0;
	}
	.context-edge :global(:is(.menu-button-container, .tooltip-wrapper)) {
		display: flex;
		flex: 1;
		min-width: 0;
	}
	.context-edge :global(.menu-button.context-edge-btn) {
		flex: 1;
		min-width: 0;
		height: 18px;
		gap: 8px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
	}
	.context-edge-text {
		flex: none;
		font-size: var(--text-caption);
		line-height: 14px;
		font-variant-numeric: tabular-nums;
		color: var(--ink-muted);
	}
	.context-edge-text.tone-warn { color: var(--warn); }
	.context-edge-text.tone-danger { color: var(--danger); }

	.composer-field {
		display: flex;
		align-items: flex-start;
		min-width: 0;
	}
	.composer-prompt {
		flex: none;
		padding: 10px 0 0 var(--composer-gutter);
		font-family: var(--font-mono);
		font-size: var(--text-chat);
		font-weight: 700;
		line-height: 24px;
		color: var(--brand-ink);
		user-select: none;
	}
	.composer-field > :global(.composer-editor-wrapper) {
		flex: 1;
		padding-left: 8px;
	}
	.composer-field :global(.editor-placeholder) {
		left: 8px;
	}

	.plan-tab-row {
		display: flex;
		padding: 0 18px;
		/* Si appoggia sul bordo del riquadro e lo copre per la sua larghezza. */
		margin-bottom: -1px;
		position: relative;
		z-index: 1;
	}
	.plan-tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		height: 24px;
		padding: 0 4px 0 10px;
		border: 1px dashed var(--brand-ink);
		border-bottom: 0;
		border-radius: var(--radius-md) var(--radius-md) 0 0;
		background: var(--bg-raised);
		color: var(--brand-ink);
		font-size: var(--text-sm);
		white-space: nowrap;
		--icon-size: 12px;
	}
	.plan-tab-name {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 700;
		text-transform: uppercase;
	}
	.plan-tab-note {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.plan-tab-close {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		cursor: pointer;
		--icon-size: 11px;
	}
	.plan-tab-close:hover:not(:disabled) {
		background: var(--bg-hover);
	}
	.plan-tab-close:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* La domanda sostituisce editor e barra; il dock di stato resta visibile. */
	/* :global perche' i figli vengono anche da altri componenti (editor, dock). */
	.composer-shell.answering > :global(:not(.composer-ask-slot):not(.composer-dock):not(.composer-dock-tray)) {
		display: none !important;
	}

	.composer-ask-slot {
		display: flex;
		flex-direction: column;
		min-width: 0;
		animation: ask-in var(--dur-move, 230ms) var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) both;
	}

	@keyframes ask-in {
		from { opacity: 0; transform: translateY(6px); filter: blur(3px); }
	}

	@media (prefers-reduced-motion: reduce) {
		.composer-ask-slot { animation: none; }
	}

	.cmd-strip {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) var(--composer-gutter) 0;
		padding: 6px 10px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
		color: var(--ink-muted);
	}

	/* Il comando attivo e' l'unico segno di stato in questa striscia:
	   l'accento resta sul glifo, il testo rimane in rampa. */
	.cmd-strip-icon {
		color: var(--brand-ink);
		display: inline-flex;
		--icon-size: 14px;
	}

	.cmd-strip-name {
		font-weight: 600;
		color: var(--ink);
	}

	.cmd-strip-desc {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cmd-strip-hint {
		color: var(--ink-faint);
		margin-left: auto;
	}

	.vision-warning-strip {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) var(--composer-gutter) 0;
		padding: 6px 10px;
		background: color-mix(in oklch, var(--warn) 10%, transparent);
		border: 1px solid color-mix(in oklch, var(--warn) 30%, transparent);
		border-radius: var(--radius-md);
		font-size: var(--text-xs);
		color: var(--warn);
		--icon-size: 14px;
	}

	.change-model-btn {
		margin-left: auto;
		background: transparent;
		border: none;
		color: var(--warn);
		font-weight: 600;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}

	.toolbar-attach-icon {
		display: inline-flex;
		align-items: center;
		--icon-size: 15px;
	}

	.chevron-indicator {
		display: inline-flex;
		align-items: center;
		--icon-size: 12px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.stop-slot { display: inline-flex; }
	.send-arrow {
		display: inline-flex;
	}
	.send-arrow.flown {
		animation: send-lift var(--dur-move, 230ms) var(--ease-out) backwards;
	}
	@keyframes send-lift {
		from { opacity: 0; transform: translateY(9px); }
	}
	@media (prefers-reduced-motion: reduce) {
		.send-arrow.flown { animation: none; }
	}

	/* Un po' piu' d'aria in alto separa la barra dal testo senza linee. */
	.composer-toolbar { padding: 6px var(--composer-gutter) 10px; gap:4px }
	.composer-shell {
		--editor-min-height:36px;
		--editor-max-height:clamp(96px,32vh,360px);
	}
	.composer-shell.fresh {--editor-min-height:52px; --text-chat:var(--text-prose)}
	@container (min-width: 661px) {
		.composer-toolbar {gap:var(--space-2)}
	}
	@container (max-width:380px) {
		.composer-shell.fresh {--editor-min-height:44px;--text-chat:var(--text-prose)}
	}
	.toolbar-left :global(.menu-button.composer-mode) {color:var(--ink-muted)}
	.cite-tasks {
		display:flex;align-items:center;gap:6px;--icon-size:14px;
		background:transparent;color:var(--brand-ink);border:0;
		padding:6px 12px;cursor:pointer;font-size:var(--text-label);
	}
	.cite-tasks:hover {text-decoration:underline}
	.mode-items {display:grid;min-width:196px;padding:4px;--icon-size:14px}
	.mode-rule {height:1px;margin:4px 6px;background:var(--line)}
	.mode-items button {display:flex;align-items:center;gap:8px;padding:7px 8px;background:none;border:0;border-radius:var(--radius-md);color:var(--ink);cursor:pointer;font-size:var(--text-body);font-weight:450;text-align:left;white-space:nowrap}
	.mode-items button:hover {background:var(--bg-hover)}
	.mode-items button:disabled {opacity:.45;cursor:default}
	.draft-actions {
		display: flex;
		width: 56px;
		flex: none;
		justify-content: flex-end;
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition: opacity var(--dur-fast) var(--ease-out), visibility 0s linear var(--dur-fast);
	}
	.draft-actions.shown {
		opacity: 1;
		visibility: visible;
		pointer-events: auto;
		transition: opacity var(--dur-base) var(--ease-out), visibility 0s;
	}
		.send-original {position:absolute;bottom:calc(100% + 6px);right:0;max-width:calc(100vw - 24px);white-space:normal;text-align:left;border:1px solid var(--line);border-radius:var(--radius-xl);padding:7px 12px;color:var(--brand-ink);background:var(--bg-raised);font-size:var(--text-label);box-shadow:var(--shadow-dock);cursor:pointer;z-index:var(--z-sticky)}
	@container (max-width:660px) {
		.toolbar-controls-strip :global(.menu-button) {padding-inline:5px}
	}

	/* I passi di fitToolbar, cumulativi: ogni nome e' cio' che la barra ha ceduto. */
	.composer-toolbar[data-fit~='actions'] .draft-actions,
	.composer-toolbar[data-fit~='extras'] .pin-spill,
	.composer-toolbar[data-fit~='labels'] .btw-pill-label,
	.composer-toolbar[data-fit~='labels'] .plan-pill-label,
	.composer-toolbar[data-fit~='model'] .pin-model .chevron-indicator {
		display: none;
	}
	.toolbar-spill {
		display: none;
	}
	.composer-toolbar[data-fit~='extras'] .toolbar-spill {
		display: inline-flex;
	}
	/* Il nome del modello si accorcia con l'ellissi; quello intero e' nel tooltip. */
	.composer-toolbar[data-fit~='model'] .toolbar-controls-strip > .pin-model {
		flex: 0 1 auto;
		min-width: 88px;
	}
	.composer-toolbar[data-fit~='model'] .pin-model :global(:is(.menu-button-container, .tooltip-wrapper, .menu-button)) {
		min-width: 0;
		max-width: 100%;
	}
	.composer-toolbar[data-fit~='model'] .pin-model .model-name-label {
		flex: 0 1 auto;
		min-width: 0;
	}
	.composer-toolbar[data-fit~='rows'] {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 2px;
	}
	.composer-toolbar[data-fit~='rows'] .toolbar-controls-strip {
		grid-row: 1;
		grid-column: 1 / -1;
	}
	.composer-toolbar[data-fit~='rows'] .toolbar-controls-strip > .pin-model {
		min-width: 0;
	}
	.composer-toolbar[data-fit~='rows'] :is(.toolbar-left, .toolbar-right) {
		grid-row: 2;
	}
	/* In colonne minime i pulsanti di sinistra vanno a capo: mai sotto l'invio. */
	.composer-toolbar[data-fit~='rows'] .toolbar-left {
		min-width: 0;
		flex-wrap: wrap;
	}
	@container (max-width: 300px) {
		.composer-toolbar[data-fit~='rows'] .toolbar-left .chevron-indicator {
			display: none;
		}
		.composer-toolbar[data-fit~='rows'] .toolbar-right {
			gap: 2px;
		}
	}

	.toolbar-left {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
	}

	.toolbar-pin-item {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
	}

	/* Piano e «A margine»: testo e icona. Accesi si riconoscono dalla sottolineatura,
	   a peso invariato perche' la larghezza non cambi. */
	.plan-pill,
	.btw-pill {
		height: 28px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		background: transparent;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		--icon-size: 14px;
	}
	.plan-pill:hover:not(:disabled),
	.btw-pill:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.plan-pill.on,
	.btw-pill.on {
		color: var(--ink);
		box-shadow: inset 0 -2px var(--brand-ink);
	}
	.plan-pill.on :global(svg),
	.btw-pill.on :global(svg) {
		color: var(--brand-ink);
	}
	.plan-pill:disabled,
	.btw-pill:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.composer-shell.planmode {
		border-style: dashed;
		border-color: var(--brand-ink);
	}

	.toolbar-controls-strip {
		display: flex;
		align-items: center;
		gap: 2px;
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}

	.toolbar-controls-strip > * {
		flex-shrink: 0;
	}

	.btw-pill-live {
		width: 7px;
		height: 7px;
		border-radius: var(--radius-full);
		background: var(--warn);
		animation: state-pulse 1.2s ease-in-out infinite;
	}

	.quota-hold {
		margin: 0 0 8px;
		padding: 10px 12px;
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
	}
	.quota-hold-title {
		margin: 0;
		font-size: var(--text-body);
		font-weight: 600;
	}
	.quota-hold-body {
		margin: 4px 0 8px;
		color: var(--ink-muted);
		font-size: var(--text-meta);
	}
	.quota-hold-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.btw-quote-row {
		display: flex;
		padding: 8px var(--composer-gutter) 0;
		min-width: 0;
	}
	.btw-quote-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		min-width: 0;
		padding: 4px 6px 4px 8px;
		border-radius: var(--radius-md);
		background: var(--bg-hover);
		/* Riga sottile: il chip resta un oggetto sopra la superficie del
		   composer anche quando l'hover non c'e'. */
		box-shadow: inset 0 0 0 1px var(--line);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}
	.btw-quote-chip strong {
		color: var(--ink);
		font-weight: 600;
		white-space: nowrap;
		flex: none;
	}
	.btw-quote-icon {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 12px;
		flex: none;
	}
	.btw-quote-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.btw-quote-remove {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		flex: none;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 11px;
	}
	.btw-quote-remove:hover {
		color: var(--ink);
		background: var(--bg-active);
	}

	.active-role-dot {
		width: 7px;
		height: 7px;
		border-radius: var(--radius-full);
		background: var(--brand-ink);
	}

	/* Ruolo e modello cambiano solo per scelta esplicita: basta un minimo che
	   tenga ferma la barra fra i ruoli brevi e un massimo con ellissi (il nome
	   intero e' nel tooltip). Il thinking invece cambia a ogni passo dello
	   slider, quindi ha uno slot fisso. */
	.role-name {
		display: inline-block;
		flex: none;
		min-inline-size: 7ch;
		max-inline-size: 12ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.model-name-label {
		display: inline-block;
		flex: none;
		max-inline-size: 160px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.thinking-label {
		display: inline-block;
		flex: none;
		inline-size: 7ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-caption);
		text-align: left;
	}

	.thinking-popover {
		padding: 10px 15px 15px;
	}

	.thinking-unsupported {
		margin: 0;
		font-size: var(--text-label);
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.toolbar-right {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	/* Riscaldamento della cache in corso: il dettaglio sta nel pannello del contesto. */
	.context-warming-dot {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--warn);
		animation: context-warming 1.2s ease-in-out infinite;
	}

	@keyframes context-warming {
		50% {
			opacity: 0.35;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.context-warming-dot {
			animation: none;
		}
	}

	/* Pulsante tondo pieno: riprende il raggio del composer che lo contiene.
	   Con la scelta della modalita' (durante lo streaming) il gruppo diventa una pillola. */
	.send-split-group {
		display: flex;
		align-items: center;
		background: var(--brand);
		border-radius: var(--radius-full);
		overflow: hidden;
	}

	/* L'invio e' l'azione primaria: la tinta scende verso la superficie
	   del tema invece di cambiare colore, e la pressione e' di 60ms. */
	.send-btn {
		transition:
			background-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out),
			scale var(--dur-gesture, 150ms) var(--ease-out);
	}
	.send-btn.main {background:var(--brand);color:var(--on-brand)}
	.send-btn.main:hover:not(:disabled) {
		background: color-mix(in oklab, var(--brand) 88%, var(--ink));
	}
	.send-btn.stop:hover {
		background: color-mix(in oklab, var(--danger) 88%, var(--bg-base));
	}
	@media (prefers-reduced-motion: no-preference) {
		.send-btn:enabled:active {
			scale: 0.94;
			transition-duration: var(--dur-press, 60ms);
		}
	}
	:root[data-animations='false'] .send-btn:active {
		scale: 1;
	}

	.send-btn.stop {
		border-radius: var(--radius-full);
		background: var(--danger);
		color: var(--on-danger);
		--icon-size: 15px;
	}

	/* Armato: pillola con il testo del secondo clic e contorno cremisi che pulsa. */
	.send-btn.stop.armed {
		display: inline-flex;
		align-items: center;
		width: auto;
		gap: 6px;
		padding: 0 10px;
		outline: 2px solid var(--danger);
		outline-offset: 2px;
		animation: stop-armed-pulse 1.2s var(--ease-out) infinite;
	}

	.stop-force-text {
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		font-weight: 600;
		white-space: nowrap;
	}

	@keyframes stop-armed-pulse {
		0%,
		100% {
			outline-color: color-mix(in oklch, var(--danger) 90%, transparent);
		}
		50% {
			outline-color: color-mix(in oklch, var(--danger) 25%, transparent);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.send-btn.stop.armed {
			animation: none;
		}
	}

	.send-mode-chevron {
		display: inline-flex;
		align-items: center;
		--icon-size: 11px;
	}

	:global(.menu-button.send-mode-trigger) {
		height: 28px;
		/* Piu' spazio a destra: la pillola arrotonda l'estremita' del chevron. */
		padding: 0 7px 0 4px;
		background: var(--brand);
		color: var(--on-brand);
		border: none;
		border-radius: 0;
		border-left: 1px solid color-mix(in oklch, var(--bg-base) 25%, transparent);
	}

	:global(.menu-button.send-mode-trigger:hover:not(:disabled)),
	:global(.menu-button.send-mode-trigger.active) {
		background: color-mix(in oklch, var(--ink) 90%, var(--bg-base) 10%);
		color: var(--bg-base);
		border-left-color: color-mix(in oklch, var(--bg-base) 35%, transparent);
	}

	.send-mode-menu {
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
		gap: 2px;
	}

	.send-mode-option {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		padding: 6px 10px;
		border-radius: var(--radius-md);
		background: transparent;
		border: none;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		font-family: var(--font-ui);
	}

	.send-mode-option:hover,
	.send-mode-option.selected {
		background: var(--bg-hover);
	}

	.send-mode-option.selected .mode-title {
		color: var(--brand-ink);
	}

	.mode-title {
		font-size: var(--text-xs);
		font-weight: 500;
	}

	.mode-sub {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

</style>
