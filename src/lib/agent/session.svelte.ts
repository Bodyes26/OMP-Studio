import { randomUUID } from '../utils/randomId.ts';
import { attachEditorContext, splitMessageAndEditorContext, stripEditorContext } from '#lib/editor/editorContext.ts';
import { branchDrafts } from '#lib/lanes/branchDrafts.svelte.ts';
import { GIT_CONTEXT_MARKER } from '#lib/editor/editorContextParsing.ts';
import { invoke as backendInvoke, LOCAL_MACHINE, type MachineId, type BackendCommand, type InvokeArgs } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { machineName } from '#lib/stores/projectMachines.svelte.ts';
import { sleep } from '#lib/utils/sleep.ts';
import { orchestratePromptPreflight, type PromptPreflightDeps } from './promptPreflight';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { formatTokens } from '#lib/utils/format.ts';
import { notifyGitStatusRefresh } from '#lib/stores/gitDiff.svelte.ts';
// R-MI-73: il lavoro dell'agente diventa un commit a fine turno. L'aggancio
// vive in `turnCommitLive` perche' `turnCommit` resta caricabile dai test.
import { turnCommit } from '#lib/stores/turnCommitLive.ts';
import type { TurnContext, TurnOutcome } from '#lib/stores/turnCommit.ts';
import { nameExistingPrototypeIfLong, nameLaneFromPrompt } from '#lib/lanes/laneNaming.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import { perfMark, perfSample, perfSpan } from '#lib/perf.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { trackAnswer, trackUsage } from '#lib/usage/track.ts';
import { generateSessionTitle } from '#lib/stores/backgroundJobs.svelte.ts';
import type { OriginProgress, OriginStep } from '#lib/stores/gitPreflight.svelte.ts';
import {
	agentHeadsUp,
	collectTurnFacts,
	factsSentence,
	lastAssistantId,
	lastTurnEntries,
	resolveHeadsUp,
	type HeadsUpPhrases,
	type TurnHeadsUp
} from './turnHeadsUp';
import type { RemoteChatEvent } from '$remote-protocol';
import { entryToRemoteMessage, remoteMessageId } from '#lib/remote/chatProjection.ts';
import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
import { sessionCompletions } from './completion.svelte';
import { observeSessionJobs, finishSessionJobs, type SessionJob } from './jobActivity';
import { bashLeavesBackgroundJob, isVolatileTool, sleepBlockReason, type SleepSnapshot } from './idleChats';
import { scheduledMessages } from './scheduledMessages.svelte';
import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
import { guardSessionStart } from '#lib/stores/executionGuardRuntime.ts';
import { createDeliveryId, isUnknownDeliveryError, type ChatDraft, type ChatReceiptsService } from './chatReceipts.ts';
import { chatReceiptStore } from './chatReceipts.svelte.ts';
import type { WaitContext } from './tools/wait';
import { imagesOf, textOf } from './tools/types';
import { authenticationFailureOutcome } from './providerAuthentication';

let firstComposerReadyMarked = false;
/** Intervallo minimo tra due aggiornamenti visibili del livello del microfono. */
const DICTATION_LEVEL_INTERVAL_MS = 100;

function readDictationState(event: AgentSessionEvent): DictationPhase | null {
	if (!('state' in event)) return null;
	const state: unknown = event.state;
	if (state === 'starting' || state === 'recording' || state === 'transcribing') return state;
	return null;
}

function readDictationLevel(event: AgentSessionEvent): number | null {
	// `level` e' anche il livello dei notice: qui conta solo se e' numerico.
	if (!('level' in event)) return null;
	const level: unknown = event.level;
	return typeof level === 'number' && Number.isFinite(level) ? level : null;
}
// Stato della superficie GUI: un'istanza per progetto.
//
// Il riduttore e' esplicito e volutamente noioso: ogni frame del protocollo
// ha una riga qui, e i frame sconosciuti cadono. La forma delle entry e' di
// Studio, non di omp: e' quello che permette a replay e diretta di passare
// dallo stesso rendering (`ricerca/TOOL-DETAILS.md`).

import { isAllowedExternalUrl } from '#lib/utils/externalUrl.ts';
import { openExternalUrl } from '#lib/utils/openExternal.ts';
import { OmpRpcClient } from './client';
import { isMissingSessionError, parseUnavailableResumeModel } from './resumeErrors';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { laneLabelFor } from '#lib/lanes/laneLabelFor.ts';
import type { LaneId, ProjectId } from '#lib/types/lanes.ts';
import { splitModelSelector } from '#lib/stores/modelSettingsHelpers.ts';
import {
	handOffPrewalk,
	isPrewalkHandOff,
	normalizePrewalkTargets,
	parsePrewalkNotice,
	reducePrewalkNotice,
	type PrewalkSlashAction,
	type PrewalkState,
	type PrewalkTargets
} from './prewalk';
import {
	normalizePromptAnswer,
	type AskQuestion,
	type PromptAnswer
} from './askAnswers';
import type { AskFormRequest, AskFormDraft, AskFormSubmission } from './askForm';
import {
	parseAskFormRequest,
	createAskFormDraft,
	ASK_FORM_IMAGE_BUDGET,
	ASK_FORM_TITLE_PREFIX
} from './askForm';
import { AskStreamTracker, type StreamAskState } from './askStream';
import { LiveBuildFeed } from '#lib/design/liveBuild.svelte.ts';
import { isAskReopenable, reopenedAskAnswer } from './askHistory';
import { queueChips } from './queueRestore';
import { isExpectedTransportError } from './transportErrors';
import { canRestorePrompt, promptBus, type PromptRequest } from './promptBus';
import { laneSessionKey } from './sessionKeys';
import { SessionSuggestions } from './suggestions.svelte';
import { askQuestionText } from './askTitle';
import type { RecentChatMessage } from '#lib/stores/companion.svelte.ts';
import {
	ACTIVITY_MAX_CHARS,
	RECENT_MESSAGE_MAX_CHARS,
	openingOfText,
	tailOfText
} from '#lib/stores/companionText.ts';
import type { GuiGateSnapshot } from './automationGate';
import {
	reduceExtensionUi,
	type ExtensionStatusMap,
	type ExtensionWidgetMap
} from './extensionUi';
import {
	INITIAL_SETTLE,
	isBackgroundPending,
	isBackgroundYield,
	promptResultError,
	settleFromState,
	settleOnAgentStart,
	settleOnPromptResult,
	settleOnSessionSettled,
	settleOnYield,
	type SettleState
} from './settle';
import {
	AWAITING_RUN_TIMEOUT_MS,
	INITIAL_RUN_ACTIVITY,
	awaitingRunExpired,
	quietForMs,
	reduceRunActivity,
	runActivityOnPromptDropped,
	runActivityOnPromptSent,
	runActivityReset,
	verifyQuietSnapshot,
	type QuietVerdict,
	type RunActivity
} from './runActivity';
import {
	LOOP_CONTROL_COMMAND,
	LOOP_STATUS_KEY,
	controlLine,
	draftCommand,
	isLoopActive,
	isLoopPromptEcho,
	nativeLoopView,
	parseLoopSnapshot,
	parseNativeLoop,
	type LoopDraft,
	type LoopProbe,
	type LoopState
} from './loopMode';
import {
	answerCurrent,
	canLaunch,
	currentQuestion,
	describeAnswer,
	goalMarkdown,
	mergeAgentSuggestions,
	parseAttemptCap,
	parseFreeAnswer,
	parseStudioGoalStatus,
	setIdea,
	shouldPauseForCap,
	skipCurrent,
	startInterview,
	STUDIO_GOAL_COMMAND,
	STUDIO_GOAL_STATUS_KEY,
	suggestCommand,
	type GoalAnswerValue,
	type GoalDraft,
	type GoalFieldKey,
	type GoalInterview
} from './guidedGoal';
import { getLocale } from '#lib/paraglide/runtime.js';
import { untrack } from 'svelte';
import {
	adoptTailIds,
	RENDER_WINDOW,
	clampVisibleCount,
	sliceVisibleEntries,
	hasEarlierEntries
} from './transcriptWindow';
import type { SubagentTraceEvidence } from './subagentFailure';
import type { SubagentTranscript } from './subagentDetail';
import {
	ANSWERABLE_UI_METHODS,
	type AgentMessage,
	type AgentProgress,
	type AgentSessionEvent,
	type AgentToolResult,
	type AvailableCommand,
	type ContentBlock,
	type ContextUsage,
	type ImageContent,
	type MessageUsage,
	type ModelInfo,
	type RpcLoopState,
	type RpcSessionState,
	type SessionStats,
	type StreamingBehavior,
	type QueuedMessagesState,
	type QueuedMessageQueue,
	type RemoveQueuedMessageResult,
	type RestoredQueuedMessage,
	type ThinkingLevel,
	type TodoPhase,
	type FastModeResult,
	type DictationPhase,
	type DictationStopResult,
	type GoalModeState,
	type GoalResult,
	type UsageLimitState,
	type CacheWarmingPhase,
	type CacheWarmingMode,
	type RpcCommand,
	type SubagentSubscription,
	type AskDialogAnswer,
	type AskDialogQuestion,
	type CancelSubagentResult,
	type CompactionBoundaries,
	type ContextBreakdown,
	type ModelPresetsState,
	modelSupportsImages,
	StreamBatcher
} from './wire';
import {
	compactCommandLine,
	needsCompactChoice,
	parseCompactArgs,
	compactOutcome,
	type CompactionEnd,
	type CompactMode,
	type CompactResult
} from './compactMode';
import { generationMs } from './turnStats';
import {
	canOpenLocalHandoffPath,
	copyLocalHandoffPath,
	engineHasLocalHandoff,
	isLocalHandoffEmptyError,
	readLocalHandoffResult
} from './localHandoff';
import { resolveFastModeControl, type CacheWarmingInFlight, type CacheWarmingLast } from './sessionModes';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import { computeQuotaInfo } from '#lib/quota/projectQuota.ts';
import { quotaStoreFor } from '#lib/stores/quota.svelte.ts';
import {
	type BlockedQuotaState,
	classifyFailureReason,
	recommendRecoveryModel
} from './quotaRecovery';
import { classifySystemMessage, noticeDedupKey, skillPromptText, type JobResult } from './notices';
import {
	OmpEntryCache,
	activePath,
	previousMessageEntryId,
	requestBranch,
	requestFork,
	resolveTurnEndEntryId,
	resolveUserEntryId,
	type BranchOutcome,
	type OmpEntriesPage,
	type OmpTreeSnapshot
} from './sessionTree';
import {
	isContextReportText,
	parseContextReport,
	reportFromBreakdown,
	type ContextReport
} from './contextReport';
import {
	cacheObservationFromMessage,
	latestPromptCacheObservation,
	type PromptCacheObservation
} from './promptCache';
import { m as messages } from '#lib/paraglide/messages.js';
import { PlanController } from './planController.svelte';
import { PLAN_STATUS_KEY, parsePlanReviewRequest, reanchorEntries } from './planMode';
import { SessionBtw } from './btwState.svelte';
/** Stato dell'agente per la barra dei progetti: stessa semantica del PTY. */
/**
 * PERF-022: eventi che non aprono ne' chiudono righe del transcript: non devono
 * svuotare il testo accorpato. Tutto il resto lo fa, per conservare l'ordine.
 */
const TEXT_INDEPENDENT_EVENTS: Record<string, true> = {
	subagent_lifecycle: true,
	subagent_progress: true,
	tool_execution_update: true,
	cache_warming_start: true,
	cache_warming_end: true,
	available_commands_update: true,
	paused_changed: true
};

/**
 * PERF-022: cede al loop degli eventi fra due pagine di storico. Un messaggio
 * di canale e non un timer: nelle finestre in secondo piano i timer rallentano
 * fino a un secondo e rinvierebbero la sessione.
 */
function yieldToForeground(): Promise<void> {
	const { port1, port2 } = new MessageChannel();
	const { promise, resolve } = Promise.withResolvers<void>();
	port1.onmessage = () => {
		port1.close();
		port2.close();
		resolve();
	};
	port2.postMessage(null);
	return promise;
}

function sameShallow(a: object, b: object): boolean {
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length &&
		keys.every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
}

/**
 * Fotografia del progresso di un figlio per la card `wait`. Rende `previous`
 * se nulla e' cambiato e ricopia `recentTools` solo quando differiscono.
 */
function waitProgressSnapshot(previous: AgentProgress, current: AgentProgress): AgentProgress {
	const sameTools = previous.recentTools?.length === current.recentTools?.length &&
		(current.recentTools ?? []).every((tool, i) => sameShallow(previous.recentTools![i], tool));
	const sameOutput = previous.recentOutput?.length === current.recentOutput?.length &&
		(current.recentOutput ?? []).every((line, i) => previous.recentOutput![i] === line);
	let changed = !sameTools || !sameOutput;
	for (const key of Object.keys(current) as (keyof AgentProgress)[]) {
		if (changed) break;
		if (key !== 'recentTools' && key !== 'recentOutput') changed = previous[key] !== current[key];
	}
	if (!changed) return previous;
	return {
		...current,
		recentTools: sameTools ? previous.recentTools : current.recentTools?.map((tool) => ({ ...tool })),
		recentOutput: sameOutput ? previous.recentOutput : current.recentOutput
	};
}

export type AgentSurfaceState = 'idle' | 'working' | 'attention' | 'unknown';

export type Block =
	| { type: 'text'; text: string }
	| { type: 'thinking'; text: string }
	| { type: 'image'; data: string; mimeType: string };

export interface SeededPrompt {
	id: number;
	content: string;
	images: { data: string; mimeType: string }[];
	createdAt: number;
}

export interface UserEntry {
	id: number;
	kind: 'user';
	content: string;
	images: { data: string; mimeType: string }[];
	attribution?: string;
	/**
	 * Macchina che ha prodotto la voce (R-MI-96): valorizzata solo sulle voci
	 * arrivate dal vivo. Lo storico letto da omp non porta l'origine, quindi
	 * resta `undefined` e non riceve sigilli inventati.
	 */
	origin?: string;
	/**
	 * `message.timestamp` (ms) del messaggio omp: e' lo stesso valore che omp
	 * scrive nel file di sessione, quindi lega l'entry del transcript all'entry
	 * durevole di `get_entries` per diramare da questo punto.
	 */
	messageTs?: number;
	/** Prompt ripetuto dal loop: numero del giro (il transcript lo ripiega). */
	loopGiro?: number;
	/** Messaggio d'avvio di un /loop dalla GUI: id del loop, per la riga di riepilogo. */
	loopStart?: string;
	/** Scritto durante una compattazione: parte da solo appena finisce (CMP-076). */
	held?: boolean;
	/** Invio duraturo (R-MI-95): id correlato con la ricevuta sull'host. */
	deliveryId?: string;
	/** Stato locale dell'invio duraturo, visibile solo sulla postazione di invio. */
	deliveryState?: 'uncertain' | 'rejected' | 'confirmed';
}

export interface AssistantEntry {
	id: number;
	kind: 'assistant';
	blocks: Block[];
	/** Macchina che ha prodotto la risposta dal vivo (R-MI-96). */
	origin?: string;
	usage?: MessageUsage;
	model?: string;
	provider?: string;
	stopReason?: string;
	/** Come `UserEntry.messageTs`; condiviso dai pezzi di uno stesso messaggio. */
	messageTs?: number;
	/** Tempo di sola generazione in ms (`duration - ttft`), per i token al secondo del turno. */
	genMs?: number;
	/** Presenza di almeno un blocco con contenuto (thinking, immagine o testo non vuoto). */
	hasContent?: boolean;
	/** Presenza di testo per l'utente (non vuoto dopo trim) o immagini. */
	hasResponseContent?: boolean;
}

export interface ToolEntry {
	id: number;
	kind: 'tool';
	toolCallId: string;
	toolName: string;
	/** Macchina che ha prodotto la chiamata dal vivo (R-MI-96). */
	origin?: string;
	args: Record<string, unknown>;
	intent?: string;
	result?: AgentToolResult;
	running: boolean;
	startedAt: number;
	endedAt?: number;
	/** Contesto catturato per questa attesa, mai ricavato dalle attivita di una sessione successiva. */
	waitContext?: WaitContext;
}

export interface NoticeAction {
	label: string;
	title?: string;
	run: () => void;
}

export interface NoticeEntry {
	id: number;
	kind: 'notice';
	level: 'info' | 'warning' | 'error';
	message: string;
	source?: string;
	/** Righe di contesto (stderr di un processo morto, per esempio). */
	detail?: string[];
	/** Presente sugli avvisi che offrono il passaggio alla TUI. */
	offerTerminal?: boolean;
	/** Azione azionabile associata all'avviso (es. scelta modello). */
	action?: NoticeAction;
	/** Azioni aggiuntive mostrate accanto alla principale (es. apri e copia). */
	actions?: NoticeAction[];
}

/**
 * Esito effimero di un comando di Studio: vive sopra il composer e non entra nel
 * transcript, cosi' una conferma (ruolo, thinking, copia) non cancella l'hero
 * di una chat vuota e non resta nello storico della sessione.
 */
export interface ComposerNotice {
	id: number;
	level: 'info' | 'warning' | 'error';
	message: string;
}

export interface CompactionEntry {
	id: number;
	kind: 'compaction';
	message: string;
	running: boolean;
	/** Inizio (ms), solo dal vivo: la riga mostra da quanto dura. */
	startedAt?: number;
	summary?: string;
	shortSummary?: string;
	tokensBefore?: number;
	tokensAfter?: number;
}

export interface RetryEntry {
	id: number;
	kind: 'retry';
	message: string;
}

export interface TtsrEntry {
	id: number;
	kind: 'ttsr';
	rules: string[];
}

/**
 * Risultato di uno o piu' job asincroni eseguiti in background (subagenti task,
 * comandi bash, script eval).
 */
export interface SubagentResultEntry {
	id: number;
	kind: 'subagent-result';
	jobs: JobResult[];
	/** Arrivo del risultato (ms): separa il lavoro fatto prima da un'eventuale ripresa. */
	at?: number;
}

/** Lavoro parallelo avviato con `/tan` (VSUB-029). */
export interface ParallelWorkEntry {
	id: number;
	kind: 'parallel-work';
	agentId: string;
	work: string;
}

/** Messaggio del protocollo IRC tra agenti o auto-risposta. */
export interface IrcEntry {
	id: number;
	kind: 'irc';
	direction: 'in' | 'out';
	peer: string;
	body: string;
	replyTo?: string;
}

/**
 * Notifica di sistema compatta (chip), visibile normalmente o solo con
 * l'interruttore diagnostico per i messaggi interni upstream.
 */
export interface SystemChipEntry {
	id: number;
	kind: 'system-chip';
	customType: string;
	title: string;
	body: string;
	/** true per i messaggi che upstream marca `display: false`: la timeline li mostra solo con l'interruttore diagnostico attivo. */
	internal?: boolean;
}
/**
 * Risultato o stato di un'operazione di integrazione corsia (Lane Landing).
 * Lo stato vive nel servizio reattivo `laneLanding`, indicizzato per `landingId`.
 */
export interface LaneLandingEntry {
	id: number;
	kind: 'lane-landing';
	landingId: string;
}

/**
 * Voce del solo client per la modalita' Piano (Gate R36): riga d'entrata
 * o d'uscita, card del piano in revisione, card del passaggio di compito.
 * `refId` punta allo stato in `planCards`; `anchorTs` e `sessionId` la
 * rimettono al suo posto dopo una ricostruzione del transcript.
 */
export interface PlanEntry {
	id: number;
	kind: 'plan';
	variant: 'enter' | 'exit' | 'doc' | 'handoff';
	refId: string;
	anchorTs: number | null;
	sessionId: string | null;
}

/**
 * Passo dell'intervista dell'obiettivo guidato: vive solo in Studio (non va a
 * omp e non entra nel contesto). `draft` disegna la card della bozza leggendo
 * `session.guidedGoal` per `interviewId`.
 */
export interface GuidedGoalEntry {
	id: number;
	kind: 'guided-goal';
	part: 'command' | 'question' | 'answer' | 'draft' | 'started' | 'note';
	interviewId: string;
	text: string;
	field?: GoalFieldKey;
}

export type TranscriptEntry =
	| GuidedGoalEntry
	| UserEntry
	| AssistantEntry
	| ToolEntry
	| NoticeEntry
	| CompactionEntry
	| RetryEntry
	| TtsrEntry
	| SubagentResultEntry
	| ParallelWorkEntry
	| IrcEntry
	| SystemChipEntry
	| LaneLandingEntry
	| PlanEntry;
/** Una voce della coda di omp: testo opaco del chip e coda di provenienza. */
export interface QueuedMessage {
	text: string;
	queue: QueuedMessageQueue;
}

export interface PendingAsk {
	kind: 'ask';
	requestId: string;
	/**
	 * Chiamata `ask` a cui la richiesta appartiene. Serve a legare la card e il
	 * piano di consegna alla chiamata invece che al singolo round del filo.
	 */
	toolCallId?: string;

	method: 'select' | 'confirm' | 'input' | 'editor' | 'ask' | 'form';
	title: string;
	message?: string;
	options: string[];
	optionDetails: { description?: string }[];
	placeholder?: string;
	prefill?: string;
	/** Scadenza assoluta in ms; oltre, omp risolve da se' al default. */
	deadline?: number;
	/**
	 * Lista completa delle domande ricavata dagli argomenti del tool `ask`.
	 * Presente solo quando le opzioni di *questa* richiesta corrispondono
	 * davvero a quelle della domanda `questionIndex`: senza la verifica il
	 * wizard finirebbe per rispondere alla domanda sbagliata.
	 */
	questions?: AskQuestion[];
	/**
	 * Indice 0-based della domanda che omp sta chiedendo adesso. Ricavato dal
	 * titolo `(k/N)` e confermato dalle opzioni quando la lista c'e'.
	 */
	questionIndex?: number;
	/** Conteggio totale delle domande nella sequenza */
	totalQuestions?: number;
	form?: AskFormRequest;
	formDraft?: AskFormDraft;
}

export type PendingUiRequest = PendingAsk;

/** Contenuto di una risposta a una `extension_ui_request`. */
type AskAnswerPayload =
	| { value: string }
	| { confirmed: boolean }
	| { cancelled: true; timedOut?: boolean }
	| { answers: AskDialogAnswer[] };

/** Tentativi di ricostruzione del transcript prima di arrendersi. */
const REBUILD_ATTEMPTS = 3;

/**
 * Pagina della ricostruzione progressiva: piu' piccola di quella atomica
 * (256) perche' la chat compaia a blocchi brevi invece di un solo salto.
 */
const PROGRESSIVE_PAGE_SIZE = 64;

/** Comando di `extensions/studio-ask.ts` che ripresenta una domanda senza risposta. */
const ASK_EXTENSION_COMMAND = '/studio-ask';

/**
 * Voci della coda mostrate alla ripresa prima che omp risponda (PF-S1). Sono
 * gli ultimi messaggi del ramo attivo del JSONL: `mapHistory` li legge con la
 * stessa forma della diretta, e la trascrizione di omp li sostituisce appena
 * arriva.
 */
const TRANSCRIPT_TAIL_ENTRIES = 40;

/**
 * La prima composer pronta si annuncia una volta per avvio (PF-A3): da li' il
 * backend fa partire le letture di quota differite.
 */
let composerReadyNotified = false;

/** Stato che `mapHistory` porta da una pagina dello storico alla successiva. */
type HistoryContext = {
	/** Chiamate di tool ancora senza risultato: il risultato puo' arrivare nella pagina dopo. */
	tools: Map<string, ToolEntry>;
	/** Contesti di `wait` del solo client, recuperati dal transcript precedente. */
	waitContexts: Map<string, NonNullable<ToolEntry['waitContext']>>;
};

/**
 * Ogni quanto si richiede `get_state` mentre si aspetta la quiete. E' solo la
 * rete per un `session_settled` perso: il segnale normale e' il frame.
 */
const SETTLE_POLL_MS = 15_000;

/**
 * Con un omp che non riporta la quiete, un run che ha ceduto senza un
 * `agent_end` terminale (continuazione annullata) resterebbe «vivo» per
 * sempre. Dopo questo tempo senza eventi `get_state` decide.
 */
const RUN_STALE_MS = 20_000;

/** Un ritentativo silenzioso di un comando accessorio: dopo, se fallisce
 *  ancora, non si insiste (D1: un avviso al massimo per evento). */
const ACCESSORY_RETRY_MS = 15_000;

/** PERF-020: raffica di richieste di refresh git dello stesso run. */
const GIT_STATUS_REFRESH_DEBOUNCE_MS = 300;

/** PERF-020: cadenza massima con cui si applicano i parziali dei tool fuori schermo. */
const TOOL_UPDATE_FLUSH_MS = 500;

function pause(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	window.setTimeout(resolve, ms);
	return promise;
}

/**
 * La sottoscrizione ai subagenti e' stato idempotente lato omp, ma con il
 * processo occupato il comando puo' scadere prima di essere applicato e il
 * livello resta quello vecchio (`off` all'avvio). Si riafferma finche' omp
 * non lo conferma, con attesa crescente e tetto per non rafficare.
 */
const SUBAGENT_SUBSCRIPTION_RETRY_MS = 15_000;
const SUBAGENT_SUBSCRIPTION_RETRY_MAX_MS = 60_000;

/** Livello di sottoscrizione ai subagenti: `off` a chat non visibile (S14-04). */
const SUBAGENT_SUBSCRIPTION_VISIBLE: SubagentSubscription = 'progress';
const SUBAGENT_SUBSCRIPTION_HIDDEN: SubagentSubscription = 'off';

/**
 * `get_subagents` risponde con `SubagentSnapshot`: campi identita' e stato in
 * cima e il record `AgentProgress` sotto `progress`. Il vassoio lavora su un
 * solo oggetto piatto; tenerli separati faceva sparire attivita' e modello al
 * ritorno sulla chat. Accetta anche una voce gia' piatta.
 */
/** Tipo di agente che omp assegna ai lavori `/tan`. */
const TAN_AGENT = 'tan';

function normalizeSubagentSnapshot(raw: unknown): AgentProgress | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const entry = raw as Record<string, unknown>;
	const nested =
		entry.progress && typeof entry.progress === 'object' && !Array.isArray(entry.progress)
			? (entry.progress as Record<string, unknown>)
			: undefined;
	const merged: Record<string, unknown> = {};
	for (const source of [nested, entry]) {
		if (!source) continue;
		for (const [key, value] of Object.entries(source)) {
			if (key === 'progress' || value === undefined) continue;
			merged[key] = value;
		}
	}
	const id = typeof merged.id === 'string' && merged.id.length > 0 ? merged.id : undefined;
	if (!id) return null;
	merged.id = id;
	if (typeof merged.status === 'string') {
		const status = merged.status;
		if (
			status !== 'pending' &&
			status !== 'running' &&
			status !== 'completed' &&
			status !== 'failed' &&
			status !== 'aborted'
		) {
			delete merged.status;
		}
	}
	return merged as AgentProgress;
}

/** `i` e' l'intento, non un argomento: va nell'intestazione della card. */
function stripIntent(args: Record<string, unknown> | undefined): Record<string, unknown> {
	if (!args) return {};
	const { i: _intent, ...rest } = args;
	return rest;
}

/** Solo i blocchi di testo di una risposta: il pensiero e le immagini restano fuori. */
function assistantEntryText(entry: AssistantEntry): string {
	return entry.blocks
		.filter((b) => b.type === 'text')
		.map((b) => b.text)
		.filter(Boolean)
		.join('\n')
		.trim();
}

/** Testi localizzati per la frase dei fatti dell'heads-up. */
function headsUpPhrases(): HeadsUpPhrases {
	return {
		failed: (command) => messages.headsup_fact_failed({ command }),
		failedTwo: (first, second) => messages.headsup_fact_failed_two({ first, second }),
		failedMany: (command, others) => messages.headsup_fact_failed_many({ command, count: others }),
		expiredQuestion: () => messages.headsup_fact_expired_question()
	};
}

export interface AutomationSessionOptions {
	executionId?: string;
	readOnly?: boolean;
	projectPaths?: string[];
	allowedRoots?: string[];
	maxCostUsd?: number | null;
	preventPayg?: boolean;
	origin?: string;
	model?: string;
}

export interface AgentSessionConfig {
	cwd: string;
	machineId?: MachineId;
	scope?: 'lane' | 'main';
	laneId?: string | null;
	projectKey?: string | null;
	lab?: { prototypeId: string; projectPath: string | null };
	client?: OmpRpcClient;
	automation?: AutomationSessionOptions;
	/** Deposito delle ricevute/bozze; nei test si inietta un finto. */
	receipts?: ChatReceiptsService;
	/** Apre un percorso assoluto sul disco della macchina locale (riepilogo locale). */
	openPath?: (path: string) => void;
}

export class AgentSession {
	readonly client: OmpRpcClient;
	readonly machineId: MachineId;
	readonly hostProjectId: string;
	private readonly receipts: ChatReceiptsService;
	/** Ascoltatori delle bozze incerte di questa sessione (R-MI-95). */
	private receiptWatchers = new Map<string, () => void>();
	readonly suggestions: SessionSuggestions = new SessionSuggestions(this);
	/**
	 * Domande a margine (`/btw`): riquadro sopra il composer, storico e
	 * citazione «Usa nel messaggio». Non toccano mai il transcript.
	 */
	readonly btw: SessionBtw = new SessionBtw({
		send: (command) => this.client.send(command),
		flash: (level, message) => this.flashNotice(level, message),
		notice: (level, message) => this.pushNotice(level, message, 'studio')
	});

	readonly scope: 'lane' | 'main';
	readonly laneId: string | null;
	readonly labConfig?: { prototypeId: string; projectPath: string | null };
	readonly projectKey: string;

	readonly automationConfig?: AutomationSessionOptions;
	private sessionEventListeners = new Set<(event: AgentSessionEvent) => void>();

	subscribeSessionEvent(listener: (event: AgentSessionEvent) => void): () => void {
		this.sessionEventListeners.add(listener);
		return () => this.sessionEventListeners.delete(listener);
	}

	get blockingQuestionText(): string | null {
		return this.pendingUi ? askQuestionText(this.pendingUi) : null;
	}

	get lastAssistantText(): string | null {
		for (let index = this.entries.length - 1; index >= 0; index--) {
			const entry = this.entries[index];
			if (entry.kind === 'assistant') {
				const text = assistantEntryText(entry);
				if (text && text.trim()) return text;
			}
		}
		return null;
	}
	private composerInsertHandlers = new Set<(text: string) => void>();

	/** Compositori montati che sanno rimettersi in bozza l'input ritirato dalla coda. */
	private queueRestoreHandlers = new Set<(entries: readonly RestoredQueuedMessage[]) => void>();
	/** Input ritirato senza compositore montato: consegnato al primo che si registra. */
	private pendingQueueRestore: RestoredQueuedMessage[] = [];
	private remoteChatListeners = new Set<(event: RemoteChatEvent) => void>();

	subscribeRemoteChat(listener: (event: RemoteChatEvent) => void): () => void {
		this.remoteChatListeners.add(listener);
		// Chi guarda da un altro dispositivo e' un osservatore: la chat non dorme
		// e, se dormiva, torna subito (PERF-026).
		this.lastActivityAt = Date.now();
		if (this.sleeping) {
			void this.wake().catch((error) => studioLog.warn('session', `risveglio non riuscito: ${this.reason(error)}`));
		}
		// Una superficie remota legge anche i parziali dei tool: si applicano subito.
		this.flushPendingToolUpdates();
		// Una superficie remota chiede i progressi di questa chat: la
		// sottoscrizione deve restare accesa anche a chat non visibile (C4).
		if (this.remoteChatListeners.size === 1 && !this.viewVisible && this.isReady) {
			this.applySubagentSubscription('vista remota');
		}
		this.paceStream();
		return () => {
			this.remoteChatListeners.delete(listener);
			this.paceStream();
			if (this.remoteChatListeners.size === 0 && !this.viewVisible && this.isReady) {
				this.applySubagentSubscription('vista remota');
			}
		};
	}

	private publishRemoteEntry(entry: TranscriptEntry): void {
		// Senza telefoni in ascolto evitiamo di ricostruire diff, output e anteprime.
		// Chi si collega dopo riceve lo storico dalla stessa proiezione.
		if (!this.remoteChatListeners.size) return;
		const message = entryToRemoteMessage(entry, { live: true });
		if (message) this.emitRemoteChat({ kind: 'message', message });
	}

	emitRemoteChat(event: RemoteChatEvent): void {
		for (const listener of this.remoteChatListeners) {
			try {
				listener(event);
			} catch {
				// ignora errori nei listener remoti
			}
		}
	}
	registerComposerInsertHandler(handler: (text: string) => void): () => void {
		this.composerInsertHandlers.add(handler);
		return () => this.composerInsertHandlers.delete(handler);
	}

	/** Falso se nessun composer e' montato: il testo non e' andato da nessuna parte. */
	insertComposerText(text: string): boolean {
		for (const handler of this.composerInsertHandlers) {
			handler(text);
		}
		return this.composerInsertHandlers.size > 0;
	}

	/**
	 * Dettatura locale (OMP-06): la cattura e' del processo omp della sessione,
	 * non del microfono della finestra. Livello e anteprima sono solo stato
	 * effimero dell'indicatore: niente audio, livelli o trascrizioni persistiti
	 * o messi in cronologia; il testo entra una sola volta nella bozza all'esito.
	 */
	dictationAvailable = $state<boolean | null>(null);
	dictationPhase = $state<DictationPhase>('idle');
	dictationLevel = $state(0);
	dictationPreview = $state('');
	private dictationCaptureId: string | null = null;
	private dictationSessionId: string | null = null;
	private dictationEpoch = -1;
	private dictationLevelAt = 0;
	private dictationPendingLevel: number | null = null;
	private dictationLevelTimer: number | null = null;

	/** Disponibile solo se omp lo dichiara e il microfono e' su questa macchina. */
	get canDictate(): boolean {
		return this.machineId === LOCAL_MACHINE && this.dictationAvailable === true && this.isReady;
	}

	get dictationActive(): boolean {
		return this.dictationPhase !== 'idle';
	}

	/** Avvia la cattura RPC locale; ignora doppi avvii e macchine remote. */
	async startDictation(): Promise<void> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.dictationCaptureId !== null || !this.canDictate) return;
		const captureId = randomUUID() ?? `dictation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		this.dictationCaptureId = captureId;
		this.dictationSessionId = this.sessionId;
		this.dictationEpoch = this.client.epoch;
		this.resetDictationLevel();
		this.dictationPhase = 'starting';
		this.dictationPreview = '';
		try {
			await this.client.send({ type: 'dictation_start', captureId });
			if (this.dictationCaptureId !== captureId) return;
			if (this.dictationPhase === 'starting') this.dictationPhase = 'recording';
		} catch (error) {
			if (this.dictationCaptureId !== captureId) return;
			this.finishDictation(captureId, '', this.reason(error));
			// Un timeout non annulla la cattura lato omp: si ferma esplicitamente.
			void this.client.send({ type: 'dictation_stop' }).catch(() => {});
		}
	}

	/** Ferma il microfono e attende il testo; l'inserimento avviene una volta. */
	async stopDictation(): Promise<void> {
		const captureId = this.dictationCaptureId;
		if (captureId === null) return;
		if (this.dictationPhase === 'starting') {
			this.cancelDictation();
			return;
		}
		if (this.dictationPhase === 'transcribing') return;
		this.dictationPhase = 'transcribing';
		this.resetDictationLevel();
		try {
			const result = await this.client.send<DictationStopResult>({ type: 'dictation_stop' });
			if (this.dictationCaptureId !== captureId) return;
			this.finishDictation(captureId, typeof result?.text === 'string' ? result.text : '', undefined);
		} catch (error) {
			if (this.dictationCaptureId !== captureId) return;
			this.finishDictation(captureId, '', this.reason(error));
		}
	}

	/** Annulla la cattura corrente e scarta il testo; gli eventi tardivi restano fuori. */
	cancelDictation(): void {
		if (this.dictationCaptureId === null) return;
		this.stopDictationCapture();
	}

	/**
	 * Ferma la cattura lato omp prima di azzerare lo stato locale, perche'
	 * cambiare sessione o processo non deve lasciare il microfono acceso.
	 */
	private stopDictationCapture(): void {
		const active = this.dictationCaptureId !== null || this.dictationPhase !== 'idle';
		this.resetDictationState();
		if (active && this.isOpen) {
			void this.client.send<DictationStopResult>({ type: 'dictation_stop' }).catch(() => {});
		}
	}

	private finishDictation(captureId: string, text: string, error: string | undefined): void {
		if (this.dictationCaptureId !== captureId) return;
		if (this.dictationSessionId !== null && this.sessionId !== this.dictationSessionId) {
			this.stopDictationCapture();
			return;
		}
		this.resetDictationState();
		if (error) {
			if (/no speech/i.test(error)) this.flashNotice('warning', messages.dictation_no_speech());
			else this.flashNotice('error', messages.dictation_failed({ error }));
			return;
		}
		if (text.trim().length === 0) {
			this.flashNotice('warning', messages.dictation_no_speech());
			return;
		}
		// Solo la bozza: nessun invio, e il testo vi entra una volta sola.
		this.insertComposerText(text);
	}

	private resetDictationState(): void {
		this.resetDictationLevel();
		this.dictationCaptureId = null;
		this.dictationSessionId = null;
		this.dictationEpoch = -1;
		this.dictationPhase = 'idle';
		this.dictationPreview = '';
	}

	private resetDictationLevel(): void {
		if (this.dictationLevelTimer !== null) {
			window.clearTimeout(this.dictationLevelTimer);
			this.dictationLevelTimer = null;
		}
		this.dictationPendingLevel = null;
		this.dictationLevelAt = 0;
		this.dictationLevel = 0;
	}

	/** Riduce i soli frame effimeri della cattura corrente; i ritardatari si scartano. */
	private reduceDictation(event: AgentSessionEvent): void {
		const captureId = typeof event.captureId === 'string' ? event.captureId : '';
		if (!captureId || captureId !== this.dictationCaptureId) return;
		if (this.client.epoch !== this.dictationEpoch) return;
		if (this.dictationSessionId !== null && this.sessionId !== this.dictationSessionId) {
			this.stopDictationCapture();
			return;
		}
		switch (event.type) {
			case 'dictation_state': {
				const state = readDictationState(event);
				if (state === null || state === 'idle') return;
				if (state === 'starting' && this.dictationPhase !== 'starting') return;
				if (state === 'recording' && this.dictationPhase !== 'starting' && this.dictationPhase !== 'recording') {
					return;
				}
				if (state === 'transcribing' && this.dictationPhase === 'idle') return;
				this.dictationPhase = state;
				if (state !== 'recording') this.resetDictationLevel();
				return;
			}
			case 'dictation_transcript':
				if (typeof event.text === 'string' && event.text !== this.dictationPreview) {
					this.dictationPreview = event.text;
				}
				return;
			case 'dictation_levels': {
				if (this.dictationPhase !== 'recording') return;
				const raw = readDictationLevel(event);
				if (raw === null) return;
				const level = Math.min(1, Math.max(0, raw));
				const now = Date.now();
				const elapsed = now - this.dictationLevelAt;
				if (this.dictationLevelAt === 0 || elapsed >= DICTATION_LEVEL_INTERVAL_MS) {
					this.dictationLevelAt = now;
					this.dictationLevel = level;
					this.dictationPendingLevel = null;
					return;
				}
				this.dictationPendingLevel = level;
				if (this.dictationLevelTimer !== null) return;
				this.dictationLevelTimer = window.setTimeout(() => {
					this.dictationLevelTimer = null;
					const pending = this.dictationPendingLevel;
					this.dictationPendingLevel = null;
					if (pending === null || this.dictationPhase !== 'recording') return;
					this.dictationLevelAt = Date.now();
					this.dictationLevel = pending;
				}, DICTATION_LEVEL_INTERVAL_MS - elapsed);
				return;
			}
			case 'dictation_end': {
				const text = typeof event.text === 'string' ? event.text : '';
				const error =
					typeof event.error === 'string' && event.error.trim() ? event.error : undefined;
				this.finishDictation(captureId, text, error);
				return;
			}
		}
	}

	get sessionKey(): string {
		return laneSessionKey(this.projectKey, this.laneId ?? 'main');
	}

	private openReadySpanEnd: ((outcome?: string) => void) | null = null;
	private readyWaiters: Array<(ready: boolean) => void> = [];
	private attachWaiters: Array<(attached: boolean) => void> = [];

	get isOpen(): boolean {
		return this.client.isOpen;
	}

	get isOpening(): boolean {
		return this.opening !== null;
	}

	get hasPendingStartupPrompts(): boolean {
		return this.pendingStartupPrompts.length > 0;
	}

	/**
	 * Attende che la sessione sia pronta (frame `ready` ricevuto da omp), o che scada il timeout.
	 */
	async waitUntilReady(timeoutMs = 7000): Promise<boolean> {
		if (this.isReady) return true;
		if (this.exited || this.sleeping) return false;
		return new Promise<boolean>((resolve) => {
			let timer: number | null = null;
			const done = (ready: boolean) => {
				if (timer !== null) {
					window.clearTimeout(timer);
					timer = null;
				}
				const idx = this.readyWaiters.indexOf(done);
				if (idx !== -1) this.readyWaiters.splice(idx, 1);
				resolve(ready);
			};
			timer = window.setTimeout(() => done(this.isReady), timeoutMs);
			this.readyWaiters.push(done);
		});
	}

	/** Attende l'insediamento (storico e stato) dopo `ready`: serve a chi riprende una chat sospesa. */
	async waitUntilAttached(timeoutMs = 7000): Promise<boolean> {
		if (this.isAttached) return true;
		if (this.exited) return false;
		const { promise, resolve } = Promise.withResolvers<boolean>();
		let timer: number | null = null;
		const done = (attached: boolean) => {
			if (timer !== null) {
				window.clearTimeout(timer);
				timer = null;
			}
			const idx = this.attachWaiters.indexOf(done);
			if (idx !== -1) this.attachWaiters.splice(idx, 1);
			resolve(attached);
		};
		timer = window.setTimeout(() => done(this.isAttached), timeoutMs);
		this.attachWaiters.push(done);
		return promise;
	}

	/** Risveglia chi attende l'insediamento: `true` a sessione pronta, `false` se chiusa o uscita. */
	private settleAttachWaiters(attached: boolean): void {
		const waiters = this.attachWaiters;
		this.attachWaiters = [];
		for (const waiter of waiters) waiter(attached);
	}

	/**
	 * Attende che omp abbia riaperto proprio `sessionId`. Il frame `ready` non
	 * basta: quale chat e' aperta lo dice `get_state`, durante l'insediamento.
	 */
	async waitUntilResumed(sessionId: string, timeoutMs: number): Promise<boolean> {
		const deadline = Date.now() + timeoutMs;
		if (!await this.waitUntilReady(timeoutMs)) return false;
		while (!this.isAttached) {
			if (!this.isReady || Date.now() >= deadline) return false;
			await sleep(100);
		}
		return this.sessionId === sessionId;
	}

	entries = $state<TranscriptEntry[]>([]);
	visibleCount = $state(RENDER_WINDOW);
	/**
	 * Avanzamento della ricostruzione progressiva dello storico: la chat mostra
	 * i messaggi gia' arrivati e segnaposto per quelli mancanti. `total` viene
	 * da `totalMessages` di `get_messages_page`; `null` finche' omp non lo dice.
	 */
	transcriptLoad = $state<{ loaded: number; total: number | null } | null>(null);
	/**
	 * Righe provvisorie dalla coda del JSONL (PF-S1). Vivono **fuori** da
	 * `entries`: la storia autorevole non le contiene mai, quindi una pagina di
	 * omp non puo' duplicarle e un commit non puo' conservarle. Si vedono solo
	 * finche' `entries` e' vuoto (la prima pagina autorevole le sostituisce).
	 */
	private provisionalEntries = $state<TranscriptEntry[] | null>(null);
	/**
	 * Vero dalla scelta esplicita di un'altra sessione alla prima pagina
	 * autorevole: la vista mostra la coda della sessione scelta (o niente)
	 * invece della conversazione che si sta lasciando (PERF-010).
	 */
	private provisionalOverride = $state(false);
	/** Cresce quando lo storico completo subentra alla coda gia' a schermo (`Chat` tiene fermo lo scorrimento). */
	tailAdoptions = $state(0);
	/** Ultima entry arrivata con quel subentro: fin qui le righe non si animano. */
	adoptedEntryId = 0;
	/** Ultima lettura della coda partita: una piu' vecchia non si mostra. */
	private tailToken = 0;
	/** Sessione della coda in corso o mostrata, per non rileggerla in `open`. */
	private tailTarget: string | null = null;
	/**
	 * Transcript tolto dalla vista al passaggio terminale -> GUI: la ricostruzione
	 * ne recupera card del Piano e contesti di `wait` (non sono nella storia di
	 * omp) e lo rimette se lo storico non si puo' rileggere.
	 */
	private handoffStash: TranscriptEntry[] | null = null;

	isStreaming = $state(false);
	// Cresce di uno a ogni `agent_end` terminale: e' la fine della richiesta
	// dell'utente. `isStreaming` non basta, perche `turn_end` lo spegne dopo
	// ogni giro di tool e resta spento fino alla riconciliazione.
	runEndSeq = $state(0);
	private pendingCompletion: { sessionId: string; id: string; at: number } | null = null;
	// Ancora del cronometro di attesa mostrato in chat; misura il turno intero,
	// non la singola tratta, perche l'indicatore appare e sparisce piu volte
	// mentre l'agente alterna pensiero, testo e tool.
	turnStartedAt: number | null = $state(null);
	isCompacting = $state(false);
	/** Scheda di scelta della modalita' di compattazione aperta sopra il composer. */
	compactChoiceOpen = $state(false);
	isReady = $state(false);
	isAttached = $state(false);
	isAttaching = $state(false);
	isRebuildingTranscript = $state(false);
	requestedResume = $state<string | null>(null);
	activeAssistantId = $state<number | null>(null);

	model = $state<ModelInfo | null>(null);
	thinkingLevel = $state<ThinkingLevel | null>(null);
	prewalk = $state<PrewalkState>({ state: 'off' });
	overlayEnabled = $state(false);
	prewalkBusy = $state(false);
	private prewalkRestarting = false;
	private prewalkGeneration = 0;
	private prewalkConfirmation: {
		expected: 'armed' | 'off';
		resolve: () => void;
		reject: (error: Error) => void;
		timer: number;
	} | null = null;
	private prewalkOverlayWrite: Promise<void> = Promise.resolve();
	/**
	 * Destinazione e ripartenza del prewalk per questa chat: si leggono da
	 * `config.yml` al primo uso e viaggiano nell'overlay a ogni scrittura.
	 */
	prewalkTargets = $state<PrewalkTargets | null>(null);
	private prewalkTargetsLoad: Promise<PrewalkTargets> | null = null;
	/** Scheda del prewalk sopra il composer (pulsante della riga di stato o `/prewalk`). */
	prewalkCardOpen = $state(false);
	/** Ultimo errore del prewalk: nella scheda se aperta, altrimenti nell'etichetta del composer. */
	prewalkError = $state<string | null>(null);
	/**
	 * Ultimo ruolo scelto da Studio (menu, `/role`, Ctrl+P). omp non espone il ruolo
	 * via RPC e piu' ruoli possono condividere lo stesso modello: senza ricordarlo
	 * il composer mostrerebbe il primo ruolo con quel modello. Vedi resolveActiveRole.
	 */
	lastPickedRole = $state<string | null>(null);
	contextUsage = $state<ContextUsage | null>(null);
	/** `undefined`: il motore non la comunica (prima di omp 19.9). */
	compactionBoundaries = $state<CompactionBoundaries | null | undefined>(undefined);
	/** `null`: motore precedente alla 19.9, che non ha nemmeno `get_context_breakdown`. */
	modelPresets = $state<ModelPresetsState | null>(null);
	/** Ripartizione locale di omp, associata allo snapshot per cui e' stata richiesta. */
	contextReport = $state<ContextReport | null>(null);
	contextReportStatus = $state<'idle' | 'loading' | 'ready' | 'unavailable' | 'error'>('idle');
	promptCacheObservation = $state<PromptCacheObservation | null>(null);
	promptCacheContextChanged = $state(false);
	private contextReportRevision = $state(0);
	/** Ultimo esito di un comando di Studio, mostrato sopra il composer. */
	composerNotice = $state<ComposerNotice | null>(null);
	private composerNoticeSeq = 0;
	private contextReportStamp = $state('');
	// Una sola sonda per snapshot; un errore si ritenta solo su richiesta esplicita.
	private contextProbedStamp = '';
	private contextProbeInvokesAgent = false;
	private contextReportWanted = '';
	private contextReportInflight: Promise<void> | null = null;
	private capturingContextReport = false;
	private contextReportCapture: string | null = null;
	// Righe `command_output` raccolte mentre una compattazione passa dal comando slash.
	private compactCapture: string[] | null = null;
	/**
	 * Compattazione avviata da Studio (`compact()`, `handoff()`): i suoi eventi
	 * `manual_compaction_*` (omp 18.13.3+) li gestisce gia' la risposta RPC.
	 */
	private ownCompaction = false;
	/**
	 * Esito dell'ultimo `manual_compaction_end` di una compattazione propria:
	 * da omp 19 l'RPC `handoff` risponde `{}` e i token risparmiati arrivano solo qui.
	 */
	private ownCompactionResult: CompactResult | null = null;
	/** Fine della compattazione avviata con `/compact <modo>` (vedi `compactWithMode`). */
	private modeCompaction: { end: CompactionEnd | null; finish: () => void } | null = null;
	/** Stop premuto durante una compattazione: l'annullamento non e' un errore. */
	private compactionStopped = false;
	/**
	 * Messaggi inviati mentre omp compatta (CMP-076). Li tiene Studio e non omp:
	 * omp ne accetta uno solo e lo esegue comunque anche dopo uno Stop.
	 */
	private heldPrompts: {
		message: string;
		images: ImageContent[];
		behavior: StreamingBehavior;
		options: Parameters<AgentSession['prompt']>[3];
		entry: UserEntry;
		/** Sessione e processo a cui appartiene il testo trattenuto. */
		sessionId: string | null;
		epoch: number;
	}[] = [];
	private releasingHeld = false;
	private heldWatchTimer: number | null = null;
	sessionId = $state<string | null>(null);
	sessionFile = $state<string | null>(null);
	sessionName = $state<string | null>(null);
	/** Modello non disponibile rilevato su resume fallito */
	private unavailableResumeModel: string | null = null;
	/** Modello fallback applicato durante la ripresa automatica */
	private resumedFallbackModel: string | null = null;
	/** Flag per tentare il fallback automatico su modello default una sola volta */
	private resumeFallbackAttempted = false;
	/** omp ha annunciato che la sessione prosegue in un altro file: il prossimo cambio di id e' quello. */
	private relocationNotified = false;
	/**
	 * Il motore espone `fastModeSupported` (dalla 19.8.3, stessa release di
	 * `handoff` con `local`): e' la presenza del campo, non il suo valore.
	 */
	handoffLocalSupported = $state(false);
	private lastLocalHandoffRevision = 0;
	private localHandoffBusy = false;
	private readonly openPath?: (path: string) => void;
	/**
	 * Timestamp del messaggio assistente in streaming: i pezzi aperti dopo una
	 * chiamata tool appartengono allo stesso messaggio omp e lo ereditano.
	 */
	private liveAssistantTs: number | undefined = undefined;
	/** Pannello «Rami» aperto (da `/tree`, dal pin o dal menu della chat). */
	branchPanelOpen = $state(false);
	/** Una diramazione e' in corso: menu e pannello non ne accettano un'altra. */
	branchBusy = $state(false);
	/** Copia di `get_entries`, aggiornata in coda: serve a tradurre i messaggi in entry. */
	private readonly ompEntries = new OmpEntryCache();
	queuedMessageCount = $state(0);
	/**
	 * Coda di omp come la mostra la tray: chip preprint. Sorgente di verita' e'
	 * omp (`get_state.queuedMessages` e l'evento `queue_update`); qui non c'e'
	 * nessuno specchio locale, perche' ogni modifica passa da un comando.
	 */
	queuedMessages = $state<QueuedMessagesState>({ steering: [], followUp: [] });
	sessionCost = $state<number | null>(null);
	subagentCost = $state(0);

	/** Costo totale comprensivo della sessione principale e dei subagenti. */
	get totalCost(): number | null {
		if (this.sessionCost === null && this.subagentCost === 0) return null;
		return (this.sessionCost ?? 0) + this.subagentCost;
	}

	todoPhases = $state<TodoPhase[]>([]);
	subagents = $state<AgentProgress[]>([]);
	backgroundJobs = $state<SessionJob[]>([]);
	todoReminder = $state<{ attempt: number; max: number } | null>(null);
	availableCommands = $state<AvailableCommand[]>([]);
	pendingUi = $state<PendingUiRequest | null>(null);
	/** Solo anteprima: nessuna risposta parte finche' omp non emette extension_ui_request. */
	streamAsk = $state<{ toolCallId: string | null; state: StreamAskState } | null>(null);
	private readonly askTracker = new AskStreamTracker();
	/** SD-031: la tavola di `publish_boards` che il modello sta scrivendo. */
	private readonly liveBuild = new LiveBuildFeed(() => ({ projectKey: this.projectKey, machine: this.machineId }));
	/**
	 * Voci di stato delle estensioni (`setStatus`), per `statusKey`. Nella TUI
	 * stanno nel piede; qui nella riga di stato del composer.
	 */
	extensionStatus = $state<ExtensionStatusMap>({});
	/** Widget di testo delle estensioni (`setWidget`), sopra o sotto il composer. */
	extensionWidgets = $state<ExtensionWidgetMap>({});
	/**
	 * Quiete della sessione (`session_settled`): vedi `settle.ts`. Finche' omp
	 * non dimostra di riportarla, lo yield vale come fine del lavoro.
	 */
	settle = $state<SettleState>({ ...INITIAL_SETTLE });
	private settlePollTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * Attivita' del run per l'avvio automatico della coda (`runActivity.ts`).
	 * Il record intero non e' reattivo (cambia a ogni delta); i due flag che
	 * il cancello legge sono rispecchiati in `awaitingRun` e `isRetrying`.
	 */
	private runActivity: RunActivity = { ...INITIAL_RUN_ACTIVITY };
	/** Prompt ammesso, `agent_start` non ancora arrivato. */
	awaitingRun = $state(false);
	/** omp aspetta per ritentare la chiamata al modello. */
	isRetrying = $state(false);
	private awaitingRunTimer: ReturnType<typeof setTimeout> | null = null;
	private runWatchTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * Prese in carico del prompt ancora da ritirare (IMP-006): si registrano
	 * quando la richiesta parte e si tolgono appena il run parte davvero sulla
	 * destinazione. Senza questo ritiro la riga sopra il composer resterebbe
	 * li' fino alla scadenza, anche a lavoro iniziato.
	 */
	private readonly pendingPromptFeedback = new Set<number>();
	/**
	 * Quante volte la destinazione ha mostrato di lavorare (`agent_start`,
	 * `turn_start`). Serve a non lasciare in sospeso una presa in carico la cui
	 * conferma arriva dopo che il run e' gia' partito.
	 */
	private activitySeq = 0;
	/**
	 * /loop della GUI (estensione `studio-loop.ts`): stato pubblicato con
	 * `setStatus("studio.loop")`. Resta dopo la fine finche' l'utente non
	 * preme «Chiudi», come il pannello del prototipo.
	 */
	loop = $state<LoopState | null>(null);
	/** Loop nativo di omp (`get_state.loop` / `loop_updated`); `null` spento. */
	nativeLoop = $state<RpcLoopState | null>(null);
	/** Chi pubblica il loop mostrato: l'estensione Studio o il motore nativo. */
	loopOrigin = $state<'studio' | 'native' | null>(null);
	/** Esito dell'ultimo «Prova ora» sul comando della condizione. */
	loopProbe = $state<LoopProbe | null>(null);
	/** Composer in modalita' ripetizione (pillole) prima dell'avvio. */
	loopSetup = $state<LoopDraft | null>(null);
	/** Id dei loop gia' annunciati con il messaggio d'avvio nel transcript. */
	private readonly announcedLoops = new Set<string>();
	/** `--between reset`: la sessione nuova per il giro e' gia' stata chiesta. */
	private loopResetFor: string | null = null;
	private nativeLoopPrompt: string | null = null;
	private lastLoopRevision = 0;
	/** Pausa chiesta dall'utente (CMP-096); vale per tutto il processo omp. */
	paused = $state(false);
	/** Falso finche' omp non riporta `paused` (prima della 19.9.2). */
	pauseSupported = $state(false);
	private lastPauseRevision = 0;
	private lastGoalRevision = 0;
	private goalCreateBusy = false;
	seededPrompt = $state<SeededPrompt | null>(null);
	startupPhase = $state<'idle' | 'starting' | 'ready'>('idle');
	/**
	 * Controllo «manca un commit da origin» del primo messaggio (IMP-007),
	 * disegnato in chat sotto la bolla: copia per copia, poi `done` quando
	 * il controllo ha dato il via. Sparisce quando il run parte davvero.
	 */
	originCheck = $state<{ steps: readonly OriginStep[]; done: boolean } | null>(null);
	exited = $state(false);

	fastModeEnabled = $state(false);
	fastModeActive = $state(false);
	/** `null`: il motore non espone `fastModeSupported`; vale il fallback locale. */
	fastModeSupported = $state<boolean | null>(null);
	slowModeSupported = $state(false);
	slowModeEnabled = $state(false);
	slowModeScope = $state<'session' | 'global' | null>(null);
	usageLimit = $state<UsageLimitState | null>(null);
	goal = $state<GoalModeState | null>(null);
	/** Modalita' Piano della chat GUI: revisione e passaggio di compito. */
	readonly plan: PlanController = new PlanController(this);
	/** Intervista dell'obiettivo guidato in corso (o appena conclusa). */
	guidedGoal = $state<GoalInterview | null>(null);
	/** Tentativi dell'obiettivo corrente contati da Studio (turni con l'obiettivo attivo). */
	goalAttempts = $state(0);
	/** Tetto di tentativi dell'obiettivo corrente (dal testo dell'obiettivo). */
	goalAttemptCap = $state<number | null>(null);
	private goalTrackedId: string | null = null;
	private goalAttemptOpen = false;
	private guidedGoalSeq = 0;
	private guidedGoalTimer: ReturnType<typeof setTimeout> | null = null;
	cacheWarmingInFlight = $state<CacheWarmingInFlight | null>(null);
	cacheWarmingLast = $state<CacheWarmingLast | null>(null);

	private preflightDeps: PromptPreflightDeps | null = null;

	/** Test seam per iniettare mock o configurazioni preflight */
	setPreflightDeps(deps: PromptPreflightDeps | null) {
		this.preflightDeps = deps;
	}

	/** Stato per la tessera di progetto: derivato, non inventato. */
	agentState = $state<AgentSurfaceState>('unknown');
	/** Stato di blocco per esaurimento quota o errore irreversibile del provider. */
	blockedQuotaState = $state<BlockedQuotaState | null>(null);
	/** Attenzione dedotta dall'analisi semantica del turno (domanda/richiesta di conferma senza tool ask). */
	inferredAttention = $state<{ question: string; suggestions: string[] } | null>(null);
	/**
	 * Riga di attivita' per le superfici esterne (finestra companion).
	 *
	 * Aggiornata a eventi discreti -- inizio di un tool, fine del turno -- e
	 * mai a ogni token: un `$derived` sul transcript avrebbe invalidato
	 * l'effetto di trasmissione a ogni delta dello streaming.
	 */
	activityLine = $state<{ text: string; at: number; kind: 'intent' | 'assistant' } | null>(null);
	/**
	 * Heads-up dell'ultimo turno concluso (Gate R40): una frase, o
	 * null quando non c'e' niente che l'utente rischi di perdere. Si fissa a
	 * fine turno (agente o fatti) e si azzera all'avvio del turno successivo.
	 */
	headsUp = $state<TurnHeadsUp | null>(null);

	private nextEntryId = 1;
	private assistantEntry: AssistantEntry | null = null;
	/**
	 * `contentIndex` del filo verso la posizione nel segmento aperto.
	 * Cursor tiene intro, tool e risposta nello stesso messaggio: dopo un
	 * tool l'indice non riparte da zero, e usarlo cosi' com'e' riempie la
	 * bolla di paragrafi vuoti. La mappa vale solo per l'entry `segmentFor`.
	 */
	private segmentWireIndex = new Map<number, number>();
	private segmentFor: number | null = null;
	private readonly toolEntries = new Map<string, ToolEntry>();
	/** Le sole card `wait` in corso (S4-09): `refreshWaitContexts` parte a ogni
	 *  progresso di subagente e non deve scorrere tutte le card vive. Le voci
	 *  non piu' in `toolEntries` si tolgono pigramente al giro successivo. */
	private readonly liveWaits = new Set<string>();
	private renderedCustomKeys = new Set<string>();
	/** Lavori `/tan` gia' in chat: l'evento dal vivo precede il messaggio, che arriva a fine turno. */
	private parallelRows = new Set<string>();
	/** Cambia una volta sola, quando la bozza di un ramo riceve la sua cartella. */
	cwd = $state('');
	private stateRefresh: Promise<void> | null = null;
	private reconcilePending = false;
	private opening: Promise<void> | null = null;
	private lastRecoveryTarget: { rpcId: number | null } | undefined;
	/** Processo chiuso perche' la chat e' passata a un'altra macchina: non si riaggancia. */
	private movedRpcId: number | null = null;
	/**
	 * PERF-026: la chat dorme. Il processo omp e' chiuso, ma sessione, transcript,
	 * titolo, modello, livello di pensiero e posizione restano in memoria; il
	 * primo bisogno la risveglia con `wake()`.
	 */
	sleeping = $state(false);
	/** Chiusura del processo per la sospensione in corso: `wake()` la attende prima di riaprire. */
	private sleepClosing: Promise<void> | null = null;
	/** Apertura in volo di un risveglio: una sola, condivisa da chi arriva insieme. */
	private waking: Promise<void> | null = null;
	/** Un risveglio deve ancora insediarsi: i comandi che seguono aspettano `ready` e storico. */
	private wakeAwaitingReady = false;
	/**
	 * Scelte dell'utente in una chat ancora vuota (nessun messaggio
	 * dell'assistente): il file della sessione puo' non esistere, quindi al
	 * risveglio si apre una sessione nuova e queste scelte vanno riapplicate.
	 */
	private emptyChatChoices: {
		model: ModelInfo | null;
		thinkingLevel: ThinkingLevel | null;
		fastModeEnabled: boolean;
		slowModeEnabled: boolean;
	} | null = null;
	private emptyWakePending = false;
	private restoreEmptyOnAttach = false;
	private emptyRestoreFailed = false;
	/** Ultimo segnale di vita: l'orologio di inattivita' di PERF-026 parte da qui. */
	private lastActivityAt = Date.now();
	/**
	 * La sessione ha eseguito `eval` o avviato un servizio con nome in questo
	 * processo: variabili di shell e kernel vivono solo qui e morirebbero con
	 * il processo. Si tiene sveglia almeno 4x la soglia (vedi `idleChats.ts`).
	 */
	private volatileProcess = false;

	private get remoteTarget() {
		if (this.machineId === LOCAL_MACHINE || this.labConfig || this.automationConfig ||
			!linkStore.hasResponded(this.machineId) || !linkStore.machineFor(this.machineId)?.online) return;
		const host = linkStore.hosts[this.machineId];
		if (!host || host.reduced) return;
		return host.sessions.find((s) => s.projectId === this.hostProjectId &&
			s.laneId === this.laneId && s.rpcId != null);
	}

	/** R-MI-07: una fine processo non chiude la corsia sulla macchina proprietaria. */
	async recoverRemoteExit(): Promise<void> {
		if (!this.exited || this.reopening || this.client.isOpen) return;
		const target = this.remoteTarget;
		if (!target || target === this.lastRecoveryTarget || target.rpcId === this.movedRpcId) return;
		// Un exit puo' arrivare nel replay prima che rpc_open sia rientrato.
		if (this.opening) {
			await this.opening;
			return this.recoverRemoteExit();
		}
		this.lastRecoveryTarget = target;
		await this.open(null, { tail: false, followHost: 'recover' });
	}
	/**
	 * Sessione che l'apertura in volo sta riprendendo (`null` = sessione
	 * nuova). Serve a distinguere «la stessa apertura, chiesta due volte» da
	 * «un'altra sessione, che deve prendere il posto di questa».
	 */
	private openTarget: string | null = null;
	/**
	 * Cambio di sessione in corso (`reopen`). Copre anche la `close()`: in
	 * quella finestra `opening` e' gia' vuoto e il processo chiuso, e senza
	 * questa guardia `ensureOpen` riaprirebbe l'ultima sessione conosciuta
	 * prima che `reopen` arrivi a chiedere quella scelta.
	 */
	private reopening: Promise<boolean> | null = null;
	private recoveredResume: string | null = null;
	private attachEventQueue: AgentSessionEvent[] = [];
	/**
	 * Generazione dell'insediamento. `close()`, `studio_exit` e ogni nuovo
	 * `attach()` la fanno avanzare: un insediamento superato, che riprende
	 * dopo i suoi `await`, non deve piu' toccare `isAttaching`/`isAttached`,
	 * o spegnerebbe la coda dell'insediamento vivo e marcherebbe collegato
	 * (o scollegato) il processo sbagliato.
	 */
	private attachGeneration = 0;
	// Ordine di partenza, non di risposta: un evento puo' superare get_state.
	private stateRevision = 0;
	private lastSnapshotRevision = 0;
	private lastTodoRevision = 0;
	/**
	 * Revisione dell'ultimo cambio locale di `isCompacting`: uno snapshot
	 * partito prima non puo' spegnere o riaccendere la compattazione.
	 */
	private lastCompactionRevision = 0;
	private lastFastRevision = 0;
	/**
	 * Generazione della vista (S4-04): avanza a ogni cambio di sessione, come
	 * `attachGeneration`, e anche a ogni nuova ricostruzione e alla chiusura.
	 * Una ricostruzione superata smette di appendere pagine e di riassegnare
	 * `entries` appena il gettone cambia: senza, il transcript della chat
	 * precedente finiva in quella nuova.
	 */
	private viewSeq = 0;
	/** Preferenze gia' applicate a questo processo: `epoch` del client + valori. */
	private appliedSetup: { epoch: number; queue: string; cache: string | null } = { epoch: -1, queue: '', cache: null };
	/** Ritentativi silenziosi gia' usati nell'epoca corrente. */
	private accessoryRetried = new Set<'queue' | 'cache'>();
	private accessoryRetryTimers: number[] = [];
	/** Guasti di preferenza gia' mostrati (uno per tipo, non per sessione). */
	private reportedAccessoryFailures = new Set<string>();
	/** Ultimo livello di sottoscrizione confermato da omp per questa epoca. */
	private appliedSubagentSubscription: { epoch: number; level: SubagentSubscription } | null = null;
	/** Un solo timer di ritentativo: l'ultimo livello richiesto vince. */
	private subscriptionRetryTimer: number | null = null;
	private subscriptionRetryDelayMs = SUBAGENT_SUBSCRIPTION_RETRY_MS;
	private subscriptionRequestSeq = 0;
	/** Ultimo evento live per subagente: distingue uno snapshot vecchio da uno recente. */
	private subagentTouchSeq = new Map<string, number>();
	private subagentEventSeq = 0;
	private subagentRefresh: Promise<void> | null = null;
	private subagentRefreshQueued = false;
	/** Costo subagenti: una lettura IPC alla volta (PERF-020). */
	private subagentCostRefresh: Promise<void> | null = null;
	private subagentCostQueued = false;
	/** La chat di questa sessione e' a schermo: vedi `setViewVisible`. */
	private viewVisible = true;
	/** La chat e' disegnata, anche se il cambio di vista non si e' ancora assestato. */
	private onScreen = true;
	/**
	 * PERF-020: notifica `git-status-refresh` accorpata: edit/write, fine
	 * turno e fine run dello stesso run producono una sola notifica.
	 */
	private gitStatusRefreshTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * PERF-020: parziali `tool_execution_update` di una chat non a schermo e
	 * senza superfici remote: solo l'ultimo per tool, applicato ogni 500 ms o
	 * subito quando qualcosa lo legge.
	 */
	private pendingToolUpdates = new Map<string, AgentToolResult>();
	private pendingToolFlushTimer: ReturnType<typeof setTimeout> | null = null;
	/** Refresh dei contesti `wait` accorpato a un microtask. */
	private waitContextsRefreshQueued = false;
	/** Ricostruzione rinviata a fine run (compattazione a run vivo, S4-05). */
	private rebuildAfterRun = false;
	/** All'insediamento omp aveva messaggi che questa finestra non ha ricevuto in diretta. */
	private attachMissesHistory = true;
	/** Run interrotto dall'utente: un `agent_end` tardivo non e' un turno finito. */
	private abortedRun = false;
	/** Turno aperto per il commit di fine turno (R-MI-73): chiuso una volta sola. */
	private turnOpen = false;
	/**
	 * Apertura del client (`client.epoch`) che ha gia' emesso `ready`. Un
	 * processo omp emette `ready` una sola volta: un secondo `ready` sulla
	 * stessa apertura non e' un processo nuovo, e trattarlo come tale
	 * scollegava a meta' turno una sessione che stava lavorando, lasciando
	 * la composer su «in avvio...» per sempre.
	 */
	private readyEpoch: number | null = null;
	private isAborting = false;
	/** Rete di sicurezza dello Stop: chiude l'interruzione se omp non manda `agent_end`. */
	private abortFallbackTimer: number | null = null;
	/** Prompt scritti subito dopo uno Stop che aspettano la fine dell'interruzione. */
	private abortSettledWaiters: Array<() => void> = [];
	/** Chi aspetta la fine del turno (passaggio di compito del Piano). */
	private idleWaiters: Array<(idle: boolean) => void> = [];
	private unsubscribeEvent: (() => void) | null = null;
	private deltaBatcher = new StreamBatcher((items) => {
		let chars = 0;
		for (const item of items) chars += item.delta.length;
		perfSample(this.onScreen ? 'session.batch.visible' : 'session.batch.hidden', chars);
		for (const item of items) {
			this.applyBufferedDelta(item.kind, item.contentIndex, item.delta);
		}
	});
	/**
	 * Messaggio dell'utente gia' disegnato in attesa dell'eco di omp. Senza,
	 * il testo sparisce dal campo di scrittura e riappare solo al ritorno del
	 * frame `message_start`: mezzo secondo in cui la chat sembra ferma.
	 */
	private optimisticUser: UserEntry | null = null;
	private pendingStartupPrompts: {
		message: string;
		/** Testo scritto dall'utente, da rimettere nel composer; `null` se viene da un task. */
		draft: string | null;
		images: ImageContent[];
		behavior: StreamingBehavior;
		optimisticUser: UserEntry;
	}[] = [];

	/**
	 * Notifica che i prompt in attesa dell'insediamento sono stati buttati via
	 * perche' il processo omp e' morto prima di riceverli. Chi lancia i task
	 * ci rimette il lavoro in coda: il prompt esiste solo qui dentro, e il
	 * task e' gia' uscito dalla coda.
	 */
	onStartupPromptsDropped: (() => void) | null = null;

	/** Vero quando la sessione e' in fase di apertura, collegamento o caricamento dello storico. */
	get isLoading(): boolean {
		// Una chat sospesa non sta caricando: e' ferma, e le altre corsie non
		// devono considerarla occupata mentre dorme (PERF-026).
		return !this.exited && !this.sleeping && (!this.isAttached || this.isAttaching || this.isRebuildingTranscript);
	}

	/** Vero se la sessione corrente sta effettuando la ripresa da uno storico di sessione. */
	get isResuming(): boolean {
		return this.isLoading && (!!this.requestedResume || (this.entries.length === 0 && !this.isAttached));
	}

	/**
	 * Cio' che la coda dei task deve sapere per decidere se un nuovo lavoro
	 * puo' partire. Il confine e' qui perche' solo la sessione conosce la
	 * differenza tra le due attese: `pendingUi` sospende il processo omp
	 * (aspetta il frame di risposta su stdin) mentre `inferredAttention` e'
	 * una domanda dedotta a fine turno, con il processo libero. La seconda
	 * sospende l'auto-dispatch finche' l'utente non decide, ma non gli toglie
	 * la possibilita' di avviare manualmente un altro lavoro.
	 */
	get automationSnapshot(): GuiGateSnapshot {
		const quota = this.blockedQuotaState;
		return {
			ready: this.isReady,
			attached: this.isAttached,
			// Fra un turno e l'altro `isStreaming` torna falso mentre l'agente
			// continua: lo stato della sessione e' lo stesso che leggono badge
			// e routing, cosi' il cancello non dice "pronto" a un agente al lavoro.
			// Il lavoro in background tiene `working` ma ha un motivo suo.
			streaming: this.isStreaming || (this.agentState === 'working' && !this.backgroundPending),
			// Il run resta vivo da `agent_start` allo yield anche quando
			// `turn_end` ha spento `isStreaming` fra un giro di tool e l'altro,
			// durante l'attesa di un nuovo tentativo o una compattazione che
			// continua il run. Prima di questi campi il cancello diceva
			// "pronto" in quelle pause e l'auto-avvio spediva il task dopo.
			runActive: this.settle.running,
			awaitingRun: this.awaitingRun,
			retrying: this.isRetrying,
			compacting: this.isCompacting,
			nativeQueue: this.queuedMessageCount > 0,
			// Un `/tan` non conta per la quiete di omp, ma una chat nuova lo annullerebbe.
			subagentsRunning: this.parallelRunning ||
				!this.settle.aware && this.subagents.some((sub) => sub.status === 'running' || sub.status === 'pending'),
			blockingQuestion: this.pendingUi ? askQuestionText(this.pendingUi) : null,
			goalHold: this.goalHoldsSession,
			quotaBlock: quota && !quota.dismissed ? quota.title : null,
			inferencePending: this.suggestions.isAnalyzing,
			inferredQuestion: this.inferredAttention?.question ?? null,
			backgroundWork: this.backgroundPending,
			loopActive: isLoopActive(this.loop)
		};
	}

	/** Millisecondi dall'ultimo evento del ciclo di vita del run. */
	quietForMs(now = Date.now()): number {
		return quietForMs(this.runActivity, now);
	}

	/**
	 * Ri-verifica autorevole prima di un avvio automatico: chiede `get_state`,
	 * lo applica (riallinea run, coda e quiete) e risponde se omp e' davvero
	 * fermo. Un errore vale «non fermo»: meglio un giro di attesa in piu' che
	 * un task spedito sopra un run.
	 */
	async verifyQuietForDispatch(): Promise<QuietVerdict> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.isReady || !this.isAttached || this.exited) return { quiet: false, reason: 'streaming' };
		try {
			const generation = this.attachGeneration;
			const revision = ++this.stateRevision;
			const state = await this.client.send<RpcSessionState>({ type: 'get_state' });
			if (generation !== this.attachGeneration || revision < this.lastSnapshotRevision) {
				return { quiet: false, reason: 'streaming' };
			}
			this.applyState(state, revision);
			return verifyQuietSnapshot(state);
		} catch {
			return { quiet: false, reason: 'streaming' };
		}
	}

	/** Nessun lavoro che possa ancora risvegliare la sessione (vedi `settle.ts`). */
	/** omp esegue `/tan` da RPC (19.9.2+). */
	get parallelSupported(): boolean {
		return this.availableCommands.some((command) => command.name === 'tan' && command.source === 'builtin');
	}

	/** Un `/tan` lavora ancora: omp considera la chat ferma lo stesso. */
	get parallelRunning(): boolean {
		return this.subagents.some((sub) => sub.agent === TAN_AGENT && (sub.status === 'running' || sub.status === 'pending'));
	}

	get settled(): boolean {
		return this.settle.settled;
	}

	/**
	 * L'agente ha ceduto il turno ma omp ha ancora lavoro in background
	 * (subagenti asincroni, bash, coda) che puo' risvegliarlo. Sempre falso con
	 * un omp che non riporta la quiete.
	 */
	get backgroundPending(): boolean {
		return isBackgroundPending(this.settle, this.isStreaming || this.isCompacting);
	}
	constructor(config: AgentSessionConfig) {
		const project = projectStore.projects.find((project) => project.id === config.projectKey);
		this.machineId = config.machineId ?? project?.machineId ?? LOCAL_MACHINE;
		this.client = config.client ?? new OmpRpcClient(this.machineId);
		this.cwd = config.cwd;
		this.scope = config.scope ?? 'lane';
		this.laneId = config.laneId ?? 'main';
		this.labConfig = config.lab;
		this.projectKey = config.projectKey ?? config.cwd;
		this.hostProjectId = project?.hostProjectId ?? this.projectKey;
		this.unsubscribeEvent = this.client.onEvent((event) => this.reduce(event));
		this.automationConfig = config.automation;
		this.receipts = config.receipts ?? chatReceiptStore;
		this.openPath = config.openPath;
	}

	private invoke<T>(command: BackendCommand, args?: InvokeArgs): Promise<T> {
		return backendInvoke<T>(command, args, { machine: this.machineId });
	}

	/**
	 * Entry effettivamente disegnate: l'ultima finestra dello storico, piu' il
	 * prompt seminato finche' omp non lo ha fatto proprio. `$derived` perche'
	 * `Transcript` la legge cinque volte per giro (anche solo per `.length`) e
	 * un getter ricopiava fino a 300 entry a ogni lettura.
	 */
	visibleEntries = $derived.by((): TranscriptEntry[] => {
		// Le righe provvisorie non entrano mai nella storia: restano a schermo,
		// seguite da cio' che si scrive nel frattempo, finche' lo storico
		// completo non prende il loro posto in un colpo solo.
		const source = this.provisionalOverride
			? (this.provisionalEntries ?? [])
			: this.provisionalEntries
				? [...this.provisionalEntries, ...this.entries]
				: this.entries;
		const visible = sliceVisibleEntries(source, this.visibleCount);
		const seeded = this.seededPrompt;
		if (seeded && !this.entries.some((e) => e.id === seeded.id)) {
			return [...visible, {
				id: seeded.id,
				kind: 'user',
				content: seeded.content,
				images: seeded.images
			}];
		}
		return visible;
	});

	get hasEarlier(): boolean {
		return hasEarlierEntries(this.entries.length, this.visibleCount);
	}

	/**
	 * Mostra una finestra precedente di entry dello storico (di default RENDER_WINDOW = 300 entry),
	 * con clamp alla dimensione totale di `entries`.
	 */
	showEarlier(step = RENDER_WINDOW): void {
		if (!this.hasEarlier) return;
		this.visibleCount = clampVisibleCount(this.entries.length, this.visibleCount, step);
	}

	/**
	 * Ultimi messaggi utente e assistente per dare contesto alle richieste
	 * esterne (Companion / TopBar).
	 *
	 * Ogni testo e' limitato a `RECENT_MESSAGE_MAX_CHARS` dalla coda: questo
	 * elenco attraversa l'IPC a ogni aggiornamento di attenzione, e un
	 * messaggio da centinaia di kilobyte lo attraverserebbe per intero senza
	 * che nessuno lo legga. Si taglia la testa, non la coda: la conclusione e'
	 * la parte che serve a rispondere.
	 */
	get recentMessages(): RecentChatMessage[] {
		const result: RecentChatMessage[] = [];
		for (let i = this.entries.length - 1; i >= 0 && result.length < 10; i--) {
			const entry = this.entries[i];
			if (entry.kind === 'user') {
				result.unshift({
					role: 'user',
					// Il contesto aggiunto al prompt (Source Hints, Git, editor) non e'
					// del messaggio: la companion e la PWA mostrano solo cio' che si e' scritto.
					text: tailOfText(stripEditorContext(entry.content), RECENT_MESSAGE_MAX_CHARS)
				});
			} else if (entry.kind === 'assistant') {
				const text = assistantEntryText(entry);
				if (text) {
					result.unshift({
						role: 'assistant',
						text: tailOfText(text, RECENT_MESSAGE_MAX_CHARS)
					});
				}
			}
		}
		return result;
	}

	/** Inizio dell'ultima risposta con del testo, in una riga (CPN-008). */
	answerOpening(): string {
		const text = this.lastAssistantText;
		return text ? openingOfText(text, ACTIVITY_MAX_CHARS) : '';
	}

	/**
	 * Fissa nella riga di attivita' l'inizio della risposta a fine turno. E' il
	 * testo che companion e telefono mostrano accanto al progetto: senza di lui
	 * resta solo l'etichetta di stato, e per sapere se il risultato interessa
	 * bisogna comunque aprire la chat.
	 */
	private captureAssistantActivity() {
		const text = this.answerOpening();
		if (text) this.activityLine = { text, at: Date.now(), kind: 'assistant' };
	}

	/** Fissa l'heads-up del turno appena chiuso: frase dell'agente o fatti certi. */
	private captureHeadsUp() {
		const turn = lastTurnEntries(this.entries);
		const facts = collectTurnFacts(turn);
		this.headsUp = resolveHeadsUp({
			agent: agentHeadsUp(turn),
			facts,
			factsText: factsSentence(facts, headsUpPhrases()),
			fallbackEntryId: lastAssistantId(turn)
		});
	}

	/**
	 * Garantisce un processo vivo senza cambiare quello che sta nascendo. E' la
	 * strada dell'`$effect` che tiene su le superfici GUI e di chi ha solo
	 * bisogno che la sessione sia pronta: un'apertura gia' in volo si attende,
	 * non si scavalca, o la sessione scelta dall'utente verrebbe sostituita
	 * dall'ultima sessione conosciuta.
	 */
	async ensureOpen(resume?: string | null, opts?: { tail?: boolean }) {
		if (this.sleeping) {
			// Il preriscaldamento delle chat nascoste (`tail: false`) non e' un
			// bisogno della chat: non deve riaprire un processo appena sospeso
			// (PERF-026). Ogni altro chiamante sta chiedendo la chat e la sveglia.
			if (opts?.tail === false) return;
			await this.wake(resume);
			return;
		}
		if (this.reopening) {
			await this.reopening;
			return;
		}
		if (this.client.isOpen) return;
		if (this.opening) {
			await this.opening;
			return;
		}
		await this.open(resume, { tail: opts?.tail, followHost: 'auto' });
	}

	/**
	 * Sostituisce il processo con uno sulla sessione indicata (`null` =
	 * sessione nuova). `close()` attende l'uscita di omp, fino a qualche
	 * secondo: chiusura e apertura separate lasciavano agli `$effect` il tempo
	 * di riaprire la sessione precedente, e la `open()` successiva trovava il
	 * processo vivo e non riprendeva nulla.
	 *
	 * Ritorna `false` quando una riapertura chiesta dopo ha preso il posto di
	 * questa: il chiamante sa che la sessione chiesta non e' quella viva (per
	 * esempio non deve riaprire i tab del suo ricordo).
	 */
	async reopen(
		resume: string | null,
		options?: { modelOverride?: string | null; restart?: boolean; fresh?: boolean }
	): Promise<boolean> {
		// PERF-026: una chat sospesa non ha un processo da chiudere. La
		// riapertura e' lo stesso risveglio, verso la sessione chiesta (o nuova
		// quando `fresh` lo impone); se un risveglio era gia' in volo lo si attende.
		if (this.sleeping) {
			if (this.waking) await this.waking.catch(() => undefined);
			if (this.sleeping) {
				await this.open(resume, {
					modelOverride: options?.modelOverride ?? null,
					fresh: options?.fresh,
					followHost: 'auto'
				});
				return true;
			}
		}
		// PF-S3: la stessa conversazione gia' viva non si chiude e rilancia.
		//
		// Il confronto e' con la sessione **confermata** del processo
		// (`sessionId`, quella del frame `ready`/`get_state`), non con l'id
		// chiesto all'apertura: dentro lo stesso processo l'agente puo' aver
		// creato o diramato un'altra conversazione, e riusare l'id di apertura
		// rimanderebbe la chat sbagliata. Serve un processo sano e insediato,
		// nessuna sostituzione in corso; `restart` (o un modello esplicito)
		// resta la strada per riavviare davvero.
		if (
			!perfLegacy('sessionReuse') &&
			!options?.modelOverride &&
			!options?.restart &&
			resume !== null &&
			this.client.isOpen &&
			this.isAttached &&
			!this.opening &&
			this.sessionId === resume
		) {
			return true;
		}
		// PERF-010: verso un'altra sessione la coda parte subito, in parallelo
		// a chiusura e apertura, e prende il posto della chat che si lascia.
		if (resume !== null && resume !== this.sessionId) {
			this.beginTailTranscript(resume, true);
		}
		// La chiusura parte dopo l'assegnazione della guardia: chi reagisce
		// alla `close()` deve gia' trovarla.
		const reopening: Promise<boolean> = Promise.resolve().then(async () => {
			await this.close(true);
			// Un cambio chiesto dopo questo ha gia' chiuso e aperto la sua
			// sessione: riaprire qui rimetterebbe la scelta precedente.
			if (this.reopening !== reopening) return false;
			await this.open(resume, options);
			return true;
		});
		this.reopening = reopening;
		try {
			return await reopening;
		} finally {
			if (this.reopening === reopening) this.reopening = null;
		}
	}

	async open(resume?: string | null, opts?: { modelOverride?: string | null; tail?: boolean; followHost?: 'auto' | 'recover'; fresh?: boolean }) {
		// PERF-026: chi apre una chat sospesa la riprende sulla stessa sessione,
		// anche se il chiamante ha passato `null` (es. un comando remoto); solo
		// `fresh` vuole davvero una conversazione nuova. La chiusura in corso
		// della sospensione si attende: due processi sovrapposti non si aprono.
		const sleptAtEntry = this.sleeping;
		const sleptSessionId = this.sessionId;
		if (sleptAtEntry && this.sleepClosing) await this.sleepClosing.catch(() => undefined);
		if (this.client.isOpen) {
			this.sleeping = false;
			return;
		}
		// Una chat vuota non ha un file di sessione scritto: il resume
		// fallirebbe a ogni risveglio. Si apre una sessione nuova e si
		// riapplicano modello, pensiero e modalita' scelti dall'utente.
		const targetsSaved = resume == null || resume === sleptSessionId;
		const emptyRestart =
			(sleptAtEntry || this.emptyWakePending) && targetsSaved && !this.hasAssistantEntry();
		const requestedResume = emptyRestart
			? null
			: resume ?? (sleptAtEntry && !opts?.fresh ? sleptSessionId : null);
		const emptyModel = emptyRestart ? this.emptyChatChoices?.model ?? null : null;
		const modelOverride =
			opts?.modelOverride ??
			(emptyModel?.provider && emptyModel.id ? `${emptyModel.provider}/${emptyModel.id}` : null);

		if (this.openTarget !== requestedResume) {
			this.resumeFallbackAttempted = false;
		}
		// PF-S1: la coda del JSONL parte ora, in parallelo all'apertura; non
		// nelle aperture di preriscaldamento (nessuno guarda) e non due volte
		// se la scelta esplicita l'ha gia' avviata.
		if (opts?.tail !== false && this.tailTarget !== requestedResume) {
			this.beginTailTranscript(requestedResume);
		}

		if (this.openReadySpanEnd) {
			this.openReadySpanEnd('sostituito');
			this.openReadySpanEnd = null;
		}
		const projectName = projectStore.projects.find((p) => p.id === this.projectKey)?.name ?? this.projectKey;
		const lane = this.laneId ?? 'main';
		this.openReadySpanEnd = perfSpan('session', `rpc_open->ready ${projectName} ${lane}`);
		perfMark('boot', `session requested ${projectName} ${lane}`);
		studioLog.info('session', `apertura ${projectName} ${lane} ripresa=${requestedResume ?? 'nuova'}`);

		if (this.opening) {
			// Stessa sessione e nessun override: una sola apertura basta.
			if (this.openTarget === requestedResume && !modelOverride) return this.opening;
			// Sessione diversa o override richiesto: vince la richiesta piu' recente.
			await this.close();
		}
		if (sleptAtEntry || emptyRestart) this.wakeAwaitingReady = true;
		this.restoreEmptyOnAttach = emptyRestart && this.emptyChatChoices !== null;
		if (this.sleeping) {
			this.sleeping = false;
			perfMark('session', `wake ${projectName} ${lane}`);
			studioLog.info('session', `risveglio ${projectName} ${lane} ripresa=${requestedResume ?? 'nuova'}`);
		}
		// Un processo appena aperto (anche solo dal preriscaldamento) e' vita
		// della chat: la soglia di sospensione riparte da qui.
		this.lastActivityAt = Date.now();

		// `close()` stacca il riduttore dal canale: senza riagganciarlo qui il
		// frame `ready` del nuovo processo cadrebbe nel vuoto, `attach()` non
		// partirebbe mai e la superficie resterebbe vuota per sempre. E' il
		// percorso di ogni ripresa dallo storico (close + open sulla stessa
		// istanza) e di ogni cambio di superficie.
		this.unsubscribeEvent ??= this.client.onEvent((event) => this.reduce(event));

		const recovering = opts?.followHost === 'recover';
		const opening = (async () => {
			if (!recovering) {
				this.exited = false;
				this.movedRpcId = null;
			}
			this.requestedResume = requestedResume;
			this.clearPrewalkState();
			try {
				// D6 (R-MI-11): all'avvio la sessione di un progetto dell'altra
				// macchina partiva prima del collegamento e falliva con
				// `machine_unreachable`. Si aspetta il primo riepilogo dell'host;
				// se la macchina e' spenta la promessa si risolve subito e
				// l'apertura fallisce in modo ordinato, poi si riapre al ritorno
				// in linea (vedi `+page.svelte`).
				if (this.machineId !== LOCAL_MACHINE && !recovering) await linkStore.whenResponded(this.machineId);
				if (this.labConfig) {
					await this.client.openLab({
						workspacePath: this.cwd,
						projectPath: this.labConfig.projectPath,
						prototypeId: this.labConfig.prototypeId,
						projectId: this.hostProjectId,
						laneId: this.laneId ?? 'main',
						resume: requestedResume,
						continueLast: true,
						model: modelOverride
					});
					void nameExistingPrototypeIfLong(this.projectKey, this.laneId ?? 'main');
				} else {
					const project = projectStore.projects.find((p) => p.id === this.projectKey);
					const isWorktreeLane = Boolean(this.laneId && this.laneId !== 'main');
					// La bozza di un ramo gira nella cartella del progetto: riprendere
					// «l'ultima chat» aprirebbe quella di main. Anche il ramo appena
					// nato riparte da zero, pure se la cartella ha un nome gia' usato.
					const continueLast = isWorktreeLane && !opts?.fresh &&
						!branchDrafts.get(this.projectKey, this.laneId) && (project?.worktreeResumeChat ?? true);
					// La memoria del viewer puo' indicare una chat precedente. Dopo il
					// primo riepilogo conta il processo vivo, non quel resume.
					const attachRpcId = opts?.followHost ? this.remoteTarget?.rpcId : null;
					if (recovering && attachRpcId == null) return;
					if (attachRpcId != null) this.requestedResume = null;
					await this.client.open(this.cwd, attachRpcId != null ? null : requestedResume, {
						attachRpcId: attachRpcId ?? undefined,
						laneId: this.laneId ?? null,
						projectId: this.hostProjectId,
						continueLast,
						model: modelOverride ?? this.automationConfig?.model ?? null,
						automationOrigin: this.automationConfig?.origin ?? (this.automationConfig ? 'automation' : null),
						readOnly: this.automationConfig?.readOnly,
						allowedRoots: this.automationConfig?.allowedRoots ?? this.automationConfig?.projectPaths,
						maxCostUsd: this.automationConfig?.maxCostUsd,
						preventPayg: this.automationConfig?.preventPayg,
						executionId: this.automationConfig?.executionId ?? null
					});
				}
				perfMark('boot', `rpc_open returned ${projectName} ${lane}`);
			} catch (error) {
				studioLog.warn('session', `apertura non riuscita ${projectName} ${lane}: ${this.reason(error)}`);
				if (this.openReadySpanEnd) {
					this.openReadySpanEnd('errore');
					this.openReadySpanEnd = null;
				}
				const waiters = this.readyWaiters;
				this.readyWaiters = [];
				for (const w of waiters) w(false);
				if (this.requestedResume === requestedResume) this.requestedResume = null;
				// Apertura fallita: niente coda provvisoria a fingersi la chat.
				this.dropProvisional();
				this.restoreEmptyOnAttach = false;
				this.wakeAwaitingReady = false;
				throw error;
			}
			// `attach` parte dal frame `ready`: prima di quello `get_state`
			// risponderebbe su una sessione non ancora insediata.
		})();
		this.opening = opening;
		this.openTarget = requestedResume;
		try {
			await opening;
			if (emptyRestart) this.emptyWakePending = false;
		} finally {
			if (this.opening === opening) this.opening = null;
		}
	}

	async close(replacing = false) {
		studioLog.info('session', `chiusura ${projectStore.projects.find((p) => p.id === this.projectKey)?.name ?? this.projectKey} ${this.laneId ?? 'main'}`);
		this.sleeping = false;
		this.sleepClosing = null;
		this.waking = null;
		this.wakeAwaitingReady = false;
		this.restoreEmptyOnAttach = false;
		this.emptyChatChoices = null;
		this.emptyWakePending = false;
		this.emptyRestoreFailed = false;
		this.volatileProcess = false;
		this.clearPrewalkState();
		for (const unsubscribe of this.receiptWatchers.values()) unsubscribe();
		this.receiptWatchers.clear();
		this.unsubscribeEvent?.();
		this.unsubscribeEvent = null;
		// Un'apertura ancora in volo non deve piu' fare da guardia: senza
		// azzerarla, la `open()` successiva restituirebbe la promise della
		// sessione appena chiusa e la ripresa non aprirebbe nulla.
		this.opening = null;
		this.openTarget = null;
		// PERF-020: il testo e i parziali accumulati vanno applicati finche'
		// streaming e abort sono ancora attivi.
		this.deltaBatcher.flush();
		this.flushPendingToolUpdates();
		this.flushRefreshWaitContexts();
		this.liveBuild.clear();
		// La chiusura e' osservabile dagli effetti: si marca la sessione non
		// pronta prima di invalidare l'analisi, altrimenti per un frame la coda
		// risulterebbe libera e l'auto-dispatch potrebbe correre contro close().
		if (this.openReadySpanEnd) {
			this.openReadySpanEnd('chiuso');
			this.openReadySpanEnd = null;
		}
		const waiters = this.readyWaiters;
		this.readyWaiters = [];
		for (const w of waiters) w(false);
		this.isReady = false;
		this.isAttached = false;
		this.isAttaching = false;
		this.isStreaming = false;
		this.setLocalCompacting(false);
		this.agentState = 'unknown';
		this.settleAttachWaiters(false);
		this.attachGeneration++;
		this.viewSeq++;
		this.abortedRun = false;
		this.rebuildAfterRun = false;
		this.isRebuildingTranscript = false;
		this.transcriptLoad = null;
		this.requestedResume = null;
		this.sessionId = null;
		this.sessionFile = null;
		this.relocationNotified = false;
		this.endAborting();
		this.failIdleWaiters();
		// R-MI-73: la chat si chiude a meta' turno, il lavoro resta com'e'.
		this.closeTurn('exit');
		// I ritentativi silenziosi delle preferenze non servono a una sessione
		// chiusa: restano solo un timer che tiene vivo questo oggetto.
		for (const timer of this.accessoryRetryTimers) window.clearTimeout(timer);
		this.accessoryRetryTimers = [];
		this.accessoryRetried.clear();
		if (this.gitStatusRefreshTimer !== null) {
			clearTimeout(this.gitStatusRefreshTimer);
			this.gitStatusRefreshTimer = null;
		}
		// Il task in attesa dell'insediamento torna in coda: il suo testo vive
		// solo nel prompt perduto (D2, ARCHITECTURE §5.3).
		this.dropStartupPrompts('chiusura');
		this.clearPendingUi();
		this.btw.resetForProcess();
		// Analisi e domanda dedotta appartengono al transcript che si chiude:
		// precedente e terrebbe sospeso l'auto-dispatch del progetto nuovo.
		this.suggestions.invalidate();
		this.resetProcessScopedState();
		await this.client.close(replacing);
	}

	/**
	 * Risveglio di una chat sospesa (PERF-026): riapre lo stesso processo sulla
	 * stessa sessione. Una sola apertura in volo, condivisa da chi arriva
	 * insieme (visibilita', prompt, comando remoto): non nascono due omp.
	 */
	wake(resume?: string | null): Promise<void> {
		if (this.waking) return this.waking;
		if (!this.sleeping) {
			return this.opening ? this.opening.then(() => undefined) : Promise.resolve();
		}
		const target = resume ?? this.sessionId;
		// `open()` esegue la parte sincrona prima del primo await: azzera
		// `sleeping` e installa `opening`, cosi' un secondo chiamante lo vede.
		const opening = this.open(target, { followHost: 'auto' });
		const waking = opening.then(
			() => undefined,
			(error) => {
				this.wakeAwaitingReady = false;
				studioLog.warn('session', `risveglio non riuscito: ${this.reason(error)}`);
				throw error;
			}
		);
		this.waking = waking;
		const clear = () => {
			if (this.waking === waking) this.waking = null;
		};
		void waking.then(clear, clear);
		return waking;
	}

	/**
	 * Prima di un comando che ha bisogno del processo: una chat sospesa si
	 * risveglia e si insedia (PERF-026). Se il risveglio fallisce si prosegue,
	 * cosi' il comando fallisce come faceva con un processo chiuso.
	 */
	private async wakeIfSleeping(): Promise<void> {
		if (this.sleeping) {
			try {
				await this.wake();
			} catch {
				return;
			}
		} else if (this.waking) {
			try {
				await this.waking;
			} catch {
				return;
			}
		}
		if (!this.wakeAwaitingReady) return;
		if (!await this.waitUntilReady(10_000)) return;
		await this.waitUntilAttached(10_000);
	}

	/**
	 * Chiude il processo omp se la chat e' ferma e nascosta oltre la soglia
	 * scelta (PERF-026). Non passa da `close()`: quella azzera sessione, file,
	 * domande e transcript. Qui si chiude solo il processo, tenendo tutto cio'
	 * che serve a riprendere la stessa conversazione.
	 */
	async sleepIfIdle(now = Date.now()): Promise<boolean> {
		if (this.sleeping || !this.client.isOpen) return false;
		if (this.opening || this.reopening || this.waking || this.sleepClosing) return false;
		if (sleepBlockReason(this.sleepSnapshot(), now) !== null) return false;
		const projectName = projectStore.projects.find((p) => p.id === this.projectKey)?.name ?? this.projectKey;
		const lane = this.laneId ?? 'main';
		this.emptyRestoreFailed = false;
		this.captureEmptyChatChoices();
		this.sleeping = true;
		this.volatileProcess = false;
		perfMark('session', `sleep ${projectName} ${lane}`);
		studioLog.info('session', `sospensione ${projectName} ${lane} sessione=${this.sessionId ?? 'nessuna'}`);
		const closing = this.closeProcessForSleep();
		this.sleepClosing = closing;
		try {
			await closing;
			return true;
		} catch (error) {
			this.sleeping = false;
			this.emptyWakePending = false;
			this.emptyChatChoices = null;
			studioLog.warn('session', `sospensione non riuscita: ${this.reason(error)}`);
			return false;
		} finally {
			if (this.sleepClosing === closing) this.sleepClosing = null;
		}
	}

	/** Fotografia dei motivi per cui la chat deve restare sveglia (vedi `idleChats.ts`). */
	private sleepSnapshot(): SleepSnapshot {
		const activeSubagents = this.subagents.some(
			(sub) => sub.status === 'running' || sub.status === 'pending'
		);
		const activeJobs = this.hasActiveBackgroundJob();
		return {
			visible: this.viewVisible || this.onScreen,
			remoteObserving: this.remoteChatListeners.size > 0,
			opening: this.opening !== null || this.waking !== null,
			ready: this.isReady,
			attached: this.isAttached,
			exited: this.exited,
			// Lo stato e' noto quando omp dichiara la quiete: agentState resta
			// com'e' (niente effetti su tessere, coda e notifiche all'apertura).
			stateKnown: this.settle.aware && this.settle.settled,
			streaming: this.isStreaming,
			compacting: this.isCompacting,
			retrying: this.isRetrying,
			awaitingRun: this.awaitingRun,
			runActive: this.settle.running,
			backgroundPending: this.backgroundPending,
			pendingUi: this.pendingUi !== null,
			streamAsk: this.streamAsk !== null,
			inferredAttention: this.inferredAttention !== null,
			quotaBlock: Boolean(this.blockedQuotaState && !this.blockedQuotaState.dismissed),
			planReview: this.plan.review !== null,
			planHandoff: this.plan.handingOff,
			queuedMessages:
				this.queuedMessageCount > 0 ||
				this.queuedMessages.steering.length > 0 ||
				this.queuedMessages.followUp.length > 0,
			startupPrompts: this.pendingStartupPrompts.length > 0,
			heldPrompts: this.heldPrompts.length > 0,
			seededPrompt: this.seededPrompt !== null,
			scheduledMessages: Boolean(
				this.sessionId && scheduledMessages.forSession(this.sessionId).length > 0
			),
			subagentsActive: activeSubagents,
			backgroundJobs: activeJobs,
			loopActive: this.loopActive,
			goalActive: this.goalHoldsSession,
			automation: Boolean(this.automationConfig),
			btwActive: this.btw.open || this.btw.busy || this.btw.draft.trim().length > 0,
			branchBusy: this.branchBusy || this.branchPanelOpen,
			dictationActive: this.dictationActive || this.dictationCaptureId !== null,
			terminalSurface: this.terminalSurfaceOwner(),
			remoteOwner: this.remoteOwnerBlocksSleep(),
			// Il Laboratorio ha una sola chat continua legata al prototipo:
			// finche' ha una sessione o un transcript non si sospende.
			labWithWork: Boolean(this.labConfig) && (this.sessionId !== null || this.entries.length > 0),
			persistedSession: Boolean(this.sessionFile) && Boolean(this.sessionId),
			emptyChatBlocked: this.emptyChatUnsupported(),
			volatile: this.volatileProcess,
			lastActivityAt: this.lastActivityAt,
			idleMinutes: settingsStore.performance.idleChatMinutes
		};
	}

	/** La corsia e' passata al terminale: il processo lo possiede il PTY, non la GUI. */
	private terminalSurfaceOwner(): boolean {
		const laneId = this.laneId ?? 'main';
		const project = projectStore.projects.find((p) => p.id === this.projectKey);
		if (!project) return false;
		if ((project.lane.laneId ?? 'main') === laneId) return project.lane.surface !== 'gui';
		const lane = laneStore.lanesFor(this.projectKey as ProjectId).find((record) => record.laneId === laneId);
		return lane ? lane.surface !== 'gui' : false;
	}

	/**
	 * Un'altra macchina o un'altra finestra possiede o sta usando la corsia:
	 * chiudere qui il processo toglierebbe il lavoro a qualcun altro.
	 */
	private remoteOwnerBlocksSleep(): boolean {
		const lane = this.laneId ?? 'main';
		if (linkStore.laneBusyRemotely(this.projectKey, lane)) return true;
		if (this.machineId === LOCAL_MACHINE) return false;
		if (!linkStore.hasResponded(this.machineId)) return true;
		const target = this.remoteTarget;
		if (!target) return true;
		if (this.client.id !== null && target.rpcId !== this.client.id) return true;
		// Due finestre attaccate allo stesso processo: chiuderlo qui toglierebbe
		// la sessione anche all'altra.
		const owners = (linkStore.hosts[this.machineId]?.sessions ?? []).filter(
			(session) =>
				session.projectId === this.hostProjectId &&
				session.laneId === this.laneId &&
				session.rpcId != null
		);
		return owners.length > 1;
	}

	/** `eval` e i servizi con nome vivono nel processo: vedi `idleChats.ts`. */
	private noteVolatileTool(toolName: string | undefined, args?: Record<string, unknown> | null): void {
		if (toolName && isVolatileTool(toolName, args)) this.volatileProcess = true;
	}

	/** C'e' un job ancora vivo osservato da omp? */
	private hasActiveBackgroundJob(): boolean {
		const finishedStatuses: Record<string, true> = {
			completed: true,
			failed: true,
			cancelled: true,
			aborted: true,
			done: true,
			error: true,
			stopped: true
		};
		return this.backgroundJobs.some((job) => finishedStatuses[job.status.toLowerCase()] !== true);
	}

	/** Il transcript contiene gia' una risposta dell'assistente? */
	private hasAssistantEntry(): boolean {
		return this.entries.some((entry) => entry.kind === 'assistant');
	}

	/**
	 * Una chat senza risposte dell'assistente non ha un file di sessione da
	 * riprendere. Le scelte fatte prima di dormire (modello, pensiero, Fast e
	 * Slow) viaggiano con noi e si riapplicano alla sessione nuova.
	 */
	private captureEmptyChatChoices(): void {
		this.emptyRestoreFailed = false;
		if (this.hasAssistantEntry()) {
			this.emptyChatChoices = null;
			this.emptyWakePending = false;
			return;
		}
		this.emptyChatChoices = {
			model: this.model ? { ...this.model } : null,
			thinkingLevel: this.thinkingLevel,
			fastModeEnabled: this.fastModeEnabled,
			slowModeEnabled: this.slowModeEnabled
		};
		this.emptyWakePending = true;
	}

	/**
	 * Una chat vuota che ha scelte non riapplicabili (Piano, prewalk o un
	 * ripristino fallito) resta sveglia: al risveglio resterebbe con valori
	 * diversi da quelli scelti.
	 */
	private emptyChatUnsupported(): boolean {
		if (this.hasAssistantEntry()) return false;
		return (
			this.emptyRestoreFailed ||
			this.plan.active ||
			this.plan.nativeOnly ||
			this.prewalk.state !== 'off' ||
			this.overlayEnabled
		);
	}

	/** Riapplica alla sessione nuova le scelte della chat vuota andata a dormire. */
	private async restoreEmptyChatChoices(generation: number): Promise<void> {
		const choices = this.emptyChatChoices;
		this.emptyChatChoices = null;
		if (!choices) return;
		let failed = false;
		const apply = async (command: RpcCommand): Promise<boolean> => {
			try {
				await this.client.send(command);
				return true;
			} catch (error) {
				failed = true;
				studioLog.warn('session', `scelta della chat vuota non riapplicata: ${this.reason(error)}`);
				return false;
			}
		};
		if (choices.model && (choices.model.provider || choices.model.id)) {
			if (
				await apply({
					type: 'set_model',
					provider: choices.model.provider ?? '',
					modelId: choices.model.id ?? ''
				})
			) {
				this.model = choices.model;
			}
		}
		if (choices.thinkingLevel) {
			if (await apply({ type: 'set_thinking_level', level: choices.thinkingLevel })) {
				this.thinkingLevel = choices.thinkingLevel;
			}
		}
		if (choices.fastModeEnabled) {
			if (await apply({ type: 'set_fast_mode', enabled: true })) {
				this.fastModeEnabled = true;
			}
		}
		if (choices.slowModeEnabled) {
			if (await apply({ type: 'set_slow_mode', enabled: true })) {
				this.slowModeEnabled = true;
			}
		}
		if (generation !== this.attachGeneration) return;
		this.emptyRestoreFailed = failed;
	}

	/**
	 * Chiusura del solo processo per la sospensione: conserva sessione, file,
	 * nome, modello, livello di pensiero e transcript; azzera solo lo stato che
	 * apparteneva al processo (quiete, code, estensioni, subagenti, timer).
	 */
	private async closeProcessForSleep(): Promise<void> {
		this.clearPrewalkState();
		for (const unsubscribe of this.receiptWatchers.values()) unsubscribe();
		this.receiptWatchers.clear();
		this.unsubscribeEvent?.();
		this.unsubscribeEvent = null;
		this.opening = null;
		this.openTarget = null;
		this.deltaBatcher.flush();
		this.flushPendingToolUpdates();
		this.flushRefreshWaitContexts();
		this.liveBuild.clear();
		if (this.openReadySpanEnd) {
			this.openReadySpanEnd('sospeso');
			this.openReadySpanEnd = null;
		}
		const waiters = this.readyWaiters;
		this.readyWaiters = [];
		for (const w of waiters) w(false);
		this.isReady = false;
		this.isAttached = false;
		this.isAttaching = false;
		this.isStreaming = false;
		this.setLocalCompacting(false);
		// La chat sospesa non e' un processo morto: per la UI e' ferma.
		this.agentState = 'idle';
		this.wakeAwaitingReady = false;
		this.restoreEmptyOnAttach = false;
		this.settleAttachWaiters(false);
		this.attachGeneration++;
		this.viewSeq++;
		this.abortedRun = false;
		this.rebuildAfterRun = false;
		this.isRebuildingTranscript = false;
		this.transcriptLoad = null;
		this.requestedResume = null;
		this.relocationNotified = false;
		this.endAborting();
		this.failIdleWaiters();
		this.closeTurn('exit');
		for (const timer of this.accessoryRetryTimers) window.clearTimeout(timer);
		this.accessoryRetryTimers = [];
		this.accessoryRetried.clear();
		if (this.gitStatusRefreshTimer !== null) {
			window.clearTimeout(this.gitStatusRefreshTimer);
			this.gitStatusRefreshTimer = null;
		}
		this.pendingCompletion = null;
		this.btw.resetForProcess();
		this.suggestions.invalidate();
		this.resetProcessScopedState();
		// Un esito non letto di una chat che dorme non deve suonare o segnare «da leggere».
		const sessionId = this.sessionId;
		if (sessionId) {
			const completion = sessionCompletions.get(sessionId);
			if (completion && !completion.seen) sessionCompletions.markSeen(sessionId, completion.id);
		}
		try {
			await this.client.close();
		} catch (error) {
			// Il client ha gia' chiuso il canale prima dell'invoke: il processo non
			// e' piu' raggiungibile da qui. La chat resta sospesa e si riapre dopo.
			studioLog.warn('session', `chiusura per sospensione non riuscita: ${this.reason(error)}`);
		}
	}

	/**
	 * Passaggio terminale -> GUI: nel terminale la conversazione e' andata
	 * avanti, quella in memoria qui e' vecchia. Si toglie subito dalla vista,
	 * cosi' durante l'avvio di omp compare il caricamento e non una chat che
	 * sembra attuale; la ricostruzione ne recupera cio' che omp non conserva.
	 */
	clearForHandoff(): void {
		if (this.entries.length === 0) return;
		this.handoffStash = this.entries;
		this.entries = [];
		this.visibleCount = RENDER_WINDOW;
		this.toolEntries.clear();
	}

	/**
	 * Insediamento: stato, poi ricostruzione del transcript. Solo `get_state`
	 * e' bloccante: e' l'unico comando senza il quale la chat non sa cosa
	 * mostrare. La sottoscrizione ai subagenti, il dialogo delle domande e i
	 * sync delle preferenze partono senza attesa e con esito solo nel
	 * registro: con omp occupato (S14) una loro risposta in ritardo lasciava
	 * la chat senza storico e gli eventi live accodati per un minuto.
	 */
	private async attach() {
		if (this.isAttached) return;
		const generation = ++this.attachGeneration;
		this.isAttaching = true;
		this.attachEventQueue = [];
		// Lo storico si rilegge: cio' che era a meta' non ha piu' un seguito certo.
		this.liveBuild.clear();
		const projectName = projectStore.projects.find((p) => p.id === this.projectKey)?.name ?? this.projectKey;
		const lane = this.laneId ?? 'main';
		const endAttachSpan = perfSpan('session', `attach ${projectName} ${lane}`);
		let notice: string | null = null;
		let commandsReady: Promise<void> | null = null;
		try {
			const revision = ++this.stateRevision;
			const state = await this.client.send<RpcSessionState>({ type: 'get_state' });
			if (generation !== this.attachGeneration) return;
			// Il replay fresco non include agent_start. Gli eventi successivi
			// sono ancora in coda: questo snapshot non puo' scavalcare agent_end.
			if (state?.isStreaming && typeof state.isSettled !== 'boolean') {
				this.settle = settleOnAgentStart(this.settle);
			}
			// I frame arrivano in ordine: i messaggi conclusi in coda sono quelli
			// che questa finestra ha gia' visto prima dello snapshot.
			const seenLive = this.attachEventQueue.filter((event) => event.type === 'message_end').length;
			this.attachMissesHistory = typeof state?.messageCount !== 'number' || state.messageCount > seenLive;
			this.applyState(state, revision);
			if (this.isStreaming) this.markWorking();
		} catch (error) {
			notice = messages.ui_ts_session_insediamento_della_sessione_non_completato_value1_bce4({ value1: this.reason(error) });
		}
		if (notice === null) {
			try {
				// Una chat vuota riaperta come sessione nuova riceve qui le scelte
				// che l'utente aveva fatto prima di dormire (PERF-026).
				if (this.restoreEmptyOnAttach) {
					this.restoreEmptyOnAttach = false;
					await this.restoreEmptyChatChoices(generation);
					if (generation !== this.attachGeneration) return;
				}
				// Accessori: nessuno condiziona la ricostruzione (D1).
				this.syncOnAttach();
				await this.rebuildTranscript({ progressive: true });
				if (generation !== this.attachGeneration) return;
				void this.refreshCost();
				// Dopo un resume o un riavvio di omp lo stato del loop si chiede
				// esplicitamente: il frame di `session_start` puo' arrivare prima
				// che la chat sia in ascolto.
				commandsReady = this.refreshCommands();
				void commandsReady.then(() => this.requestLoopStatus());
				// Sonda e storico insieme: un omp senza `/btw` nasconde il pulsante.
				void this.btw.loadHistory();
				endAttachSpan('ok');
				studioLog.info('session', `insediata ${projectName} ${lane}`);
			} catch (error) {
				endAttachSpan('errore');
				notice = messages.ui_ts_session_insediamento_della_sessione_non_completato_value1_bce4({ value1: this.reason(error) });
			}
		} else {
			endAttachSpan('errore');
		}
		if (notice !== null) {
			if (this.restoreEmptyOnAttach) this.emptyRestoreFailed = true;
			this.restoreEmptyOnAttach = false;
			// Un insediamento fallito non tiene la coda ferma: si scarica quella
			// arrivata finora e la sessione smette di accodare. Resta «insediata»
			// perche' i prompt devono poter partire lo stesso: e' lo storico a
			// mancare, non il processo.
			if (generation === this.attachGeneration) {
				// Le domande non si scartano: l'hub le ripete solo all'aggancio e
				// l'agente resterebbe fermo senza che nessuno lo sappia (ASK-035).
				const requests = this.attachEventQueue.filter((event) => event.type === 'extension_ui_request');
				this.isAttaching = false;
				this.attachEventQueue = [];
				this.isAttached = true;
				this.wakeAwaitingReady = false;
				this.settleAttachWaiters(true);
				for (const request of requests) this.reduce(request);
			}
			this.pushNotice('error', notice);
			if (generation === this.attachGeneration) await this.flushStartupPrompts();
			return;
		}
		if (generation !== this.attachGeneration) return;

		// 1. Svuota e sincronizza in ordine FIFO la coda eventi accumulata durante l'insediamento
		this.isAttaching = false;
		const queuedEvents = this.attachEventQueue;
		this.attachEventQueue = [];
		for (const queuedEvent of queuedEvents) {
			// Un frame che il riduttore non sa applicare costa quel frame, non
			// l'insediamento: senza questa rete `isAttached` restava falso,
			// i prompt di avvio non partivano e la composer diceva «in avvio».
			try {
				this.reduce(queuedEvent);
			} catch (error) {
				console.error('Evento accodato durante l\u2019insediamento non applicato:', queuedEvent.type, error);
			}
		}
		// Il replay puo' contenere `studio_exit`: il processo e' gia' finito.
		if (generation !== this.attachGeneration) return;

		this.isAttached = true;
		this.wakeAwaitingReady = false;
		this.settleAttachWaiters(true);
		// Dopo il replay degli eventi accodati lo snapshot e' l'unica fonte per
		// i subagenti gia' in corso all'insediamento (reload, riaggancio, rebind):
		// omp non rimanda lifecycle gia' emessi cambiando sottoscrizione.
		if (this.subagentSubscriptionLevel() !== 'off') void this.refreshSubagents();
		if (this.unavailableResumeModel && this.resumedFallbackModel) {
			const failed = this.unavailableResumeModel;
			const fallback = this.resumedFallbackModel;
			this.unavailableResumeModel = null;
			this.resumedFallbackModel = null;
			this.pushNotice(
				'warning',
				messages.ui_ts_session_modello_non_disponibile_ripresa_con({
					model: failed,
					fallback
				}),
				'session'
			);
		}
		if (!firstComposerReadyMarked) {
			firstComposerReadyMarked = true;
			perfMark('boot', `ready frame ${projectName} ${lane}`);
			perfMark('boot', `composer ready ${projectName}`);
			if (!composerReadyNotified) {
				composerReadyNotified = true;
				backendInvoke('studio_composer_ready', undefined).catch(() => {});
			}
		}
		if (!this.pendingUi) {
			const projectPrompts = promptBus.getPendingsForProject(this.projectKey);
				const owner = this.promptOwner();
			const matching = projectPrompts.filter((p) => {
				const targetLane = (this.laneId ?? 'main').toLowerCase();
				const promptLane = (p.laneId ?? 'main').toLowerCase();
				if (targetLane !== promptLane) return false;
				if (this.sessionId && p.sessionId && this.sessionId !== p.sessionId) return false;
				// Solo il processo che ha aperto la richiesta puo' riceverne la
				// risposta: quella di un processo precedente e' un fantasma.
				if (!owner || p.owner !== owner) return false;
				return true;
			});
			if (matching.length === 1) {
				this.restorePendingUiFromPrompt(matching[0]);
			}
		}
		const recoveredResume = this.recoveredResume;
		if (recoveredResume) {
			this.recoveredResume = null;
			this.pushNotice(
				'warning',
				messages.ui_ts_session_la_sessione_value1_non_e_piu_disponibile_49b9({ value1: recoveredResume })
			);
		}

		// 2. Svuota e invia i prompt di avvio in ordine FIFO
		await this.flushStartupPrompts();

		// 3. Dopo gli eventi accodati e i prompt: una domanda gia' ripresentata
		// dal replay o un messaggio dell'utente hanno la precedenza.
		void commandsReady?.then(() => {
			if (generation === this.attachGeneration) void this.resumeInterruptedAsk();
		});
	}


	async refreshState() {
		// Lettura di stato: su una chat sospesa non deve svegliare il processo.
		if (this.sleeping) return;
		const generation = this.attachGeneration;
		const revision = ++this.stateRevision;
		const state = await this.client.send<RpcSessionState>({ type: 'get_state' });
		this.lastActivityAt = Date.now();
		if (generation === this.attachGeneration) this.applyState(state, revision);
	}

	/**
	 * Comandi accessori dell'insediamento: sottoscrizione ai subagenti, dialogo
	 * delle domande, preferenze di coda e cache warming. Partono insieme, senza
	 * che nessuno venga atteso: non servono a disegnare la chat, e un loro
	 * errore atteso (sessione chiusa, macchina spenta, omp occupato) resta nel
	 * registro di Studio senza diventare un avviso (D1).
	 */
	private syncOnAttach(): void {
		this.applySubagentSubscription('nuovo insediamento', true);
		void this.sendAccessory({ type: 'set_ask_dialog', enabled: true }, 'nuovo insediamento');
		void this.applyQueueModes();
		void this.applyCacheWarming();
	}

	/**
	 * Comando accessorio: un errore atteso finisce solo nel registro. Un errore
	 * vero resta visibile, ma non interrompe il flusso che l'ha lanciato.
	 */
	private async sendAccessory(command: RpcCommand, label: string): Promise<boolean> {
		try {
			await this.client.send(command);
			return true;
		} catch (error) {
			if (isExpectedTransportError(error)) {
				studioLog.info('session', `${label}: "${command.type}" non applicato (${this.reason(error)})`);
			} else {
				studioLog.warn('session', `${label}: "${command.type}" non applicato (${this.reason(error)})`);
			}
			return false;
		}
	}

	/** Le categorie sono stime locali: la freschezza dipende dalla richiesta, non dalla loro somma. */
	get currentContextReport(): ContextReport | null {
		if (!this.isReady || !this.isAttached || this.isStreaming || this.isCompacting) return null;
		return this.contextReportStamp === this.contextStamp() ? this.contextReport : null;
	}
	get activePreset(): string | null {
		return this.modelPresets?.active ?? null;
	}
	get contextReportVersion(): number {
		return this.contextReportRevision;
	}

	/** Stato pubblico per i controlli del contesto, anche nelle superfici remote. */
	get isContextBusy(): boolean {
		return this.isStreaming || this.isCompacting || this.isAborting || this.pendingUi !== null;
	}


	/** Chiede il rapporto locale, senza avviare il modello; `force` e' il tentativo manuale. */
	async refreshContextReport(force = false): Promise<void> {
		if (!this.canProbeContext()) return;
		const stamp = this.contextStamp();
		if (force && !this.contextReportInflight) this.contextProbedStamp = '';
		if (this.contextProbedStamp === stamp) return;
		this.contextReportWanted = stamp;
		if (this.contextReportInflight) return this.contextReportInflight;
		this.contextReportInflight = this.drainContextReport();
		return this.contextReportInflight;
	}

	private invalidateContextReport(): void {
		this.contextReport = null;
		this.contextReportStamp = '';
		this.contextReportStatus = 'idle';
		this.contextReportRevision++;
	}

	private canProbeContext(): boolean {
		if (!this.isReady || !this.isAttached || this.exited) return false;
		if (this.isStreaming || this.isCompacting || this.isAborting || this.pendingUi) return false;
		if (this.modelPresets) return true;
		return !this.contextProbeInvokesAgent && this.availableCommands.some(
			(command) => command.name === 'context' || command.aliases?.includes('context')
		);
	}

	private contextStamp(): string {
		const usage = this.contextUsage;
		return [
			this.sessionId ?? '',
			this.model?.provider ?? '',
			this.model?.id ?? '',
			usage?.contextWindow ?? '',
			usage?.tokens ?? '',
			this.contextReportRevision
		].join(':');
	}

	private async drainContextReport(): Promise<void> {
		try {
			while (this.contextReportWanted) {
				if (!this.canProbeContext()) {
					this.contextReportWanted = '';
					return;
				}
				const stamp = this.contextReportWanted;
				if (this.contextProbedStamp === stamp) {
					this.contextReportWanted = '';
					return;
				}
				const sessionId = this.sessionId;
				await this.probeContextReport(stamp, sessionId);
				if (this.contextReportWanted === stamp) this.contextReportWanted = '';
			}
		} finally {
			this.contextReportInflight = null;
		}
	}

	private async probeContextReport(stamp: string, sessionId: string | null): Promise<void> {
		this.contextProbedStamp = stamp;
		this.contextReportStatus = 'loading';
		this.contextReportCapture = null;
		const structured = this.modelPresets !== null;
		this.capturingContextReport = !structured;
		try {
			let parsed: ContextReport | null;
			if (structured) {
				const data = await this.client.send<ContextBreakdown>({ type: 'get_context_breakdown' });
				if (this.sessionId !== sessionId || this.contextStamp() !== stamp) return;
				parsed = reportFromBreakdown(data);
			} else {
				const data = await this.client.send<{ agentInvoked?: boolean }>({
					type: 'prompt',
					message: '/context'
				});
				if (this.sessionId !== sessionId || this.contextStamp() !== stamp) return;
				if (data?.agentInvoked === true) {
					this.contextProbeInvokesAgent = true;
					this.contextReportStatus = 'unavailable';
					this.flashNotice('warning', messages.chat_v2_composer_context_probe_sent());
					return;
				}
				parsed = this.contextReportCapture ? parseContextReport(this.contextReportCapture) : null;
			}
			if (!parsed) {
				this.contextReportStatus = 'unavailable';
				return;
			}
			this.contextReport = parsed;
			this.contextReportStamp = stamp;
			this.contextReportStatus = 'ready';
		} catch {
			if (this.sessionId === sessionId && this.contextStamp() === stamp) {
				this.contextReportStatus = 'error';
			}
		} finally {
			this.capturingContextReport = false;
			this.contextReportCapture = null;
		}
	}

	/**
	 * Riafferma le modalita' di coda e interruzione configurate nelle impostazioni.
	 * I modi di coda sono stato di sessione lato omp e si resettano a ogni chat:
	 * Studio li riafferma sia durante l'insediamento sia quando l'utente modifica
	 * le preferenze globali.
	 *
	 * La chiave dell'ultima applicazione (valori + epoca del client) evita di
	 * rimandare gli stessi tre comandi a ogni giro: l'effetto di `+page.svelte`
	 * chiama questa funzione per tutte le sessioni e senza la chiave ne
	 * partivano quattro per sessione a ogni cambiamento dell'elenco.
	 * Le letture sono dentro `untrack`: un effetto che chiama questa funzione
	 * non deve diventare dipendente da `isReady` o dalle preferenze.
	 */
	async applyQueueModes(): Promise<void> {
		const ready = untrack(() => this.isReady);
		if (!ready) return;
		const { steeringMode, followUpMode, interruptMode } = untrack(() => settingsStore.general);
		const key = `${steeringMode}|${followUpMode}|${interruptMode}`;
		if (this.appliedSetup.epoch === this.client.epoch && this.appliedSetup.queue === key) return;
		await untrack(async () => {
			const results = await Promise.allSettled([
				this.client.send({ type: 'set_steering_mode', mode: steeringMode }),
				this.client.send({ type: 'set_follow_up_mode', mode: followUpMode }),
				this.client.send({ type: 'set_interrupt_mode', mode: interruptMode })
			]);
			const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
			if (!failure) {
				this.appliedSetup.epoch = this.client.epoch;
				this.appliedSetup.queue = key;
				return;
			}
			this.logAccessoryFailure('modalita di coda', failure.reason);
			this.retryAccessory('queue');
		});
	}

	/**
	 * Riafferma la modalita' di riscaldamento cache configurata nelle impostazioni.
	 * Studio la riafferma sia durante l'insediamento sia quando l'utente modifica
	 * la preferenza in Settings. Stessa chiave per epoca di `applyQueueModes`.
	 */
	async applyCacheWarming(mode?: CacheWarmingMode): Promise<void> {
		const ready = untrack(() => this.isReady);
		if (!ready) return;
		const targetMode = mode ?? untrack(() => settingsStore.general.cacheWarming);
		if (this.appliedSetup.epoch === this.client.epoch && this.appliedSetup.cache === targetMode) return;
		await untrack(async () => {
			const ok = await this.sendAccessory({ type: 'set_cache_warming', mode: targetMode }, 'preferenze');
			if (ok) {
				this.appliedSetup.epoch = this.client.epoch;
				this.appliedSetup.cache = targetMode;
				return;
			}
			this.retryAccessory('cache');
		});
	}

	/**
	 * Un errore di preferenza: atteso non e' un avviso, ma il registro lo
	 * tiene. Un vero guasto resta visibile una volta sola per epoca, cosi' un
	 * `connection lost` seguito da venti sessioni non riempie il transcript.
	 */
	private logAccessoryFailure(label: string, error: unknown): void {
		if (isExpectedTransportError(error)) {
			studioLog.info('session', `${label}: non applicate (${this.reason(error)})`);
			return;
		}
		studioLog.warn('session', `${label}: non applicate (${this.reason(error)})`);
		const key = `${label}`;
		if (this.reportedAccessoryFailures.has(key)) return;
		this.reportedAccessoryFailures.add(key);
		this.pushNotice(
			'warning',
			label === 'modalita di coda'
				? messages.ui_ts_session_impossibile_sincronizzare_le_modalita_di_coda_value1_1e87({ value1: this.reason(error) })
				: messages.ui_ts_session_impossibile_sincronizzare_cache_warming_value1_e82a({ value1: this.reason(error) })
		);
	}

	/** Un solo ritentativo silenzioso per epoca, al prossimo `ready`. */
	private retryAccessory(kind: 'queue' | 'cache'): void {
		const retried = this.accessoryRetried;
		if (retried.has(kind)) return;
		retried.add(kind);
		const epoch = this.client.epoch;
		const timer = window.setTimeout(() => {
			if (epoch !== this.client.epoch) return;
			if (kind === 'queue') void this.applyQueueModes();
			else void this.applyCacheWarming();
		}, ACCESSORY_RETRY_MS);
		this.accessoryRetryTimers.push(timer);
	}

	/** Livello di sottoscrizione ai subagenti per lo stato di vista corrente.
	 *  Una superficie remota (relay, telefono) mostra i progressi di una chat
	 *  che qui non e' a schermo: finche' ha ascoltatori resta `progress`. */
	private subagentSubscriptionLevel(): SubagentSubscription {
		return this.viewVisible || this.remoteChatListeners.size > 0
			? SUBAGENT_SUBSCRIPTION_VISIBLE
			: SUBAGENT_SUBSCRIPTION_HIDDEN;
	}

	/**
	 * Ritmo del testo in arrivo (PERF-020): a schermo segue i frame, nascosta
	 * si accumula. Chi guarda da un altro dispositivo conta come schermo.
	 * Separato da `setViewVisible`, che aspetta l'assestamento: tornando sulla
	 * chat il testo accumulato deve esserci gia' nel primo disegno.
	 */
	setOnScreen(onScreen: boolean): void {
		if (this.onScreen === onScreen) return;
		this.onScreen = onScreen;
		// Nascondere la chat fa partire l'orologio da adesso: non deve dormire
		// un istante dopo essere stata guardata. Tornare a schermo la sveglia.
		this.lastActivityAt = Date.now();
		if (onScreen) {
			this.flushPendingToolUpdates();
			if (this.sleeping) {
				void this.wake().catch((error) => studioLog.warn('session', `risveglio non riuscito: ${this.reason(error)}`));
			}
		}
		this.paceStream();
	}

	private paceStream(): void {
		this.deltaBatcher.setBackground(!this.onScreen && this.remoteChatListeners.size === 0);
	}

	/** PERF-020: accorpa le richieste di refresh git di un run in una sola notifica. */
	private scheduleGitStatusRefresh(): void {
		if (this.gitStatusRefreshTimer !== null) clearTimeout(this.gitStatusRefreshTimer);
		this.gitStatusRefreshTimer = setTimeout(() => {
			this.gitStatusRefreshTimer = null;
			notifyGitStatusRefresh(this.cwd, this.machineId, 'agent');
		}, GIT_STATUS_REFRESH_DEBOUNCE_MS);
	}

	/** A fine run la notifica e' garantita subito, senza aspettare il timer. */
	private flushGitStatusRefresh(): void {
		if (this.gitStatusRefreshTimer !== null) {
			clearTimeout(this.gitStatusRefreshTimer);
			this.gitStatusRefreshTimer = null;
		}
		notifyGitStatusRefresh(this.cwd, this.machineId, 'agent');
	}

	/** Serba solo l'ultimo parziale del tool; un solo timer per sessione. */
	private queuePendingToolUpdate(toolCallId: string, partialResult: AgentToolResult): void {
		this.pendingToolUpdates.set(toolCallId, partialResult);
		if (this.pendingToolFlushTimer !== null) return;
		this.pendingToolFlushTimer = setTimeout(() => {
			this.pendingToolFlushTimer = null;
			this.flushPendingToolUpdates();
		}, TOOL_UPDATE_FLUSH_MS);
	}

	/** Applica i parziali in attesa letti dagli eventi o dal ritorno a schermo. */
	private flushPendingToolUpdates(): void {
		if (this.pendingToolFlushTimer !== null) {
			clearTimeout(this.pendingToolFlushTimer);
			this.pendingToolFlushTimer = null;
		}
		if (this.pendingToolUpdates.size === 0) return;
		const pending = this.pendingToolUpdates;
		for (const [toolCallId, result] of pending) {
			const entry = this.toolEntries.get(toolCallId);
			if (!entry) continue;
			if (!entry.running && entry.result?.isError) continue;
			entry.result = result;
		}
		pending.clear();
	}

	private discardPendingToolUpdates(): void {
		if (this.pendingToolFlushTimer !== null) {
			clearTimeout(this.pendingToolFlushTimer);
			this.pendingToolFlushTimer = null;
		}
		this.pendingToolUpdates.clear();
	}

	/**
	 * La chat e' a schermo (C4/S14-04). Con la chat non visibile i progressi
	 * dei subagenti non servono a nessuno: la sottoscrizione passa a `off` e
	 * non viaggia un solo frame di progresso. Al ritorno si ripristina il
	 * livello e si riallinea l'elenco, perche' nel frattempo non e' arrivato
	 * nulla.
	 */
	setViewVisible(visible: boolean): void {
		if (this.viewVisible === visible) return;
		this.viewVisible = visible;
		this.lastActivityAt = Date.now();
		if (visible && this.sleeping) {
			void this.wake().catch((error) => studioLog.warn('session', `risveglio non riuscito: ${this.reason(error)}`));
			return;
		}
		if (!this.isReady) return;
		this.applySubagentSubscription('vista della chat');
		if (visible) void this.refreshSubagents();
	}

	/**
	 * Riafferma `progress` quando questa chat visibile sa che stanno per
	 * partire o sono in corso subagenti. Il livello di sottoscrizione e' uno
	 * solo nel processo omp e lo condividono tutte le finestre collegate
	 * (un'altra istanza o un consumatore remoto con la chat nascosta puo'
	 * averlo abbassato a `off`); la conferma rilegge anche `get_subagents`,
	 * cosi' i subagenti gia' partiti tornano nel vassoio.
	 */
	private ensureSubagentSubscription(label: string): void {
		if (this.subagentSubscriptionLevel() === 'off') return;
		this.applySubagentSubscription(label, true);
	}

	/**
	 * Riafferma il livello di sottoscrizione ai subagenti. Il comando e'
	 * idempotente: se scade mentre omp e' occupato il livello resta quello
	 * vecchio (`off` all'avvio), quindi si ritenta finche' omp non lo conferma.
	 * Una conferma riallinea anche l'elenco, per recuperare gli eventi di
	 * avvio persi mentre il livello era `off`.
	 */
	private applySubagentSubscription(label: string, force = false): void {
		const epoch = this.client.epoch;
		const desired = this.subagentSubscriptionLevel();
		if (
			!force &&
			this.appliedSubagentSubscription?.epoch === epoch &&
			this.appliedSubagentSubscription.level === desired
		) {
			this.clearSubagentSubscriptionRetry();
			return;
		}
		this.clearSubagentSubscriptionRetry();
		this.subscriptionRetryDelayMs = SUBAGENT_SUBSCRIPTION_RETRY_MS;
		void this.sendSubagentSubscription(desired, epoch, label);
	}

	private async sendSubagentSubscription(
		level: SubagentSubscription,
		epoch: number,
		label: string
	): Promise<void> {
		const seq = ++this.subscriptionRequestSeq;
		const ok = await this.sendAccessory({ type: 'set_subagent_subscription', level }, label);
		if (seq !== this.subscriptionRequestSeq || epoch !== this.client.epoch) return;
		if (!ok) {
			const current = this.subagentSubscriptionLevel();
			if (current !== level) {
				this.applySubagentSubscription('vista della chat');
				return;
			}
			this.scheduleSubagentSubscriptionRetry(level, epoch, label);
			return;
		}
		this.appliedSubagentSubscription = { epoch, level };
		this.subscriptionRetryDelayMs = SUBAGENT_SUBSCRIPTION_RETRY_MS;
		this.clearSubagentSubscriptionRetry();
		const current = this.subagentSubscriptionLevel();
		if (current !== level) {
			this.applySubagentSubscription('vista della chat');
			return;
		}
		if (level !== 'off' && this.isAttached) void this.refreshSubagents();
	}

	private scheduleSubagentSubscriptionRetry(
		level: SubagentSubscription,
		epoch: number,
		label: string
	): void {
		if (this.subscriptionRetryTimer !== null) return;
		if (this.subagentSubscriptionLevel() !== level) return;
		const delay = this.subscriptionRetryDelayMs;
		this.subscriptionRetryDelayMs = Math.min(delay * 2, SUBAGENT_SUBSCRIPTION_RETRY_MAX_MS);
		const seq = this.subscriptionRequestSeq;
		this.subscriptionRetryTimer = window.setTimeout(() => {
			this.subscriptionRetryTimer = null;
			if (seq !== this.subscriptionRequestSeq || epoch !== this.client.epoch) return;
			if (!this.isReady || this.exited) return;
			if (this.subagentSubscriptionLevel() !== level) return;
			if (
				this.appliedSubagentSubscription?.epoch === epoch &&
				this.appliedSubagentSubscription.level === level
			) {
				return;
			}
			void this.sendSubagentSubscription(level, epoch, label);
		}, delay);
	}

	private clearSubagentSubscriptionRetry(): void {
		if (this.subscriptionRetryTimer === null) return;
		window.clearTimeout(this.subscriptionRetryTimer);
		this.subscriptionRetryTimer = null;
	}

	/** Riallinea l'elenco dei subagenti a quello che omp conosce adesso. */
	private refreshSubagents(): Promise<void> {
		// Una sola lettura in volo: le richieste concorrenti (ritorno alla
		// vista, conferma della sottoscrizione, insediamento) si accodano a un
		// secondo giro, cosi' una risposta vecchia non scavalca una nuova.
		if (this.subagentRefresh) {
			this.subagentRefreshQueued = true;
			return this.subagentRefresh;
		}
		const run = (async () => {
			do {
				this.subagentRefreshQueued = false;
				await this.fetchSubagentsOnce();
			} while (this.subagentRefreshQueued && this.isReady && !this.exited);
		})();
		this.subagentRefresh = run;
		void run.finally(() => {
			if (this.subagentRefresh === run) this.subagentRefresh = null;
		});
		return run;
	}

	private async fetchSubagentsOnce(): Promise<void> {
		const epoch = this.client.epoch;
		const generation = this.attachGeneration;
		const requestSeq = this.subagentEventSeq;
		try {
			const data = await this.client.send<{ subagents?: unknown[] }>({ type: 'get_subagents' });
			if (epoch !== this.client.epoch || generation !== this.attachGeneration) return;
			if (this.exited || !this.isReady || !Array.isArray(data?.subagents)) return;
			this.reconcileSubagentSnapshots(data.subagents, requestSeq);
		} catch (error) {
			if (!isExpectedTransportError(error)) {
				studioLog.warn('session', `elenco subagenti non letto: ${this.reason(error)}`);
			}
		}
	}

	/**
	 * Fonde lo snapshot di `get_subagents` (soli subagenti ancora tracciati da
	 * omp) con le voci live. Un esito gia' terminale non torna indietro, una
	 * voce aggiornata da un evento dopo la richiesta non viene scartata ne'
	 * sovrascritta da uno snapshot partito prima, e una voce non terminale che
	 * omp non riporta piu' sparisce invece di restare un falso «al lavoro».
	 */
	private reconcileSubagentSnapshots(rawList: unknown[], requestSeq: number): void {
		const snapshots: AgentProgress[] = [];
		for (const raw of rawList) {
			const normalized = normalizeSubagentSnapshot(raw);
			if (normalized) snapshots.push(normalized);
		}
		const byId = new Map<string, AgentProgress>();
		for (const snapshot of snapshots) {
			if (snapshot.id && !byId.has(snapshot.id)) byId.set(snapshot.id, snapshot);
		}
		const next: AgentProgress[] = [];
		const seen = new Set<string>();
		for (const current of this.subagents) {
			const id = current.id;
			if (!id) {
				next.push(current);
				continue;
			}
			if (
				current.status === 'completed' ||
				current.status === 'failed' ||
				current.status === 'aborted'
			) {
				next.push(current);
				seen.add(id);
				continue;
			}
			const incoming = byId.get(id);
			if (!incoming) {
				if ((this.subagentTouchSeq.get(id) ?? 0) > requestSeq) {
					next.push(current);
					seen.add(id);
				}
				continue;
			}
			seen.add(id);
			if ((this.subagentTouchSeq.get(id) ?? 0) > requestSeq) {
				next.push(current);
			} else {
				next.push({ ...current, ...incoming, id });
			}
		}
		for (const incoming of snapshots) {
			const id = incoming.id;
			if (!id || seen.has(id)) continue;
			seen.add(id);
			next.push(incoming);
		}
		this.subagents = next;
		for (const id of Array.from(this.subagentTouchSeq.keys())) {
			if (!seen.has(id)) this.subagentTouchSeq.delete(id);
		}
		this.scheduleRefreshWaitContexts();
	}

	/**
	 * Rimuove una credenziale memorizzata per un provider tramite il comando RPC nativo logout.
	 */
	async logout(providerId: string, credentialId: number): Promise<{ remainingSource?: string }> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		return this.client.send<{ remainingSource?: string }>({
			type: 'logout',
			providerId,
			credentialId
		});
	}
	async refreshCommands() {
		if (this.sleeping) return;
		try {
			const res = await this.client.send<{ commands?: AvailableCommand[] }>({ type: 'get_available_commands' });
			if (res && Array.isArray(res.commands)) {
				this.availableCommands = res.commands;
			}
		} catch {
			// Fallback silente: i comandi restano quelli noti
		}
	}


	private applyState(state: RpcSessionState | null | undefined, revision: number) {
		if (!state || revision < this.lastSnapshotRevision) return;
		this.lastSnapshotRevision = revision;
		if (state.model) this.model = state.model;
		if (state.thinkingLevel) this.thinkingLevel = state.thinkingLevel;
		if (state.contextUsage) this.contextUsage = state.contextUsage;
		this.compactionBoundaries = state.compactionBoundaries;
		this.modelPresets = state.modelPresets ?? null;
		const isInitialSession = this.sessionId === null;
		const sessionIdChanged = typeof state.sessionId === 'string' && state.sessionId !== this.sessionId;
		const sessionFileChanged =
			typeof state.sessionFile === 'string' &&
			this.sessionFile !== null &&
			state.sessionFile !== this.sessionFile;
		// Un id nuovo da solo non dice nulla: lo cambia anche una nuova chat
		// aperta da un'altra finestra. Solo omp sa di aver lasciato il file.
		const conversationMoved = !isInitialSession && (sessionIdChanged || sessionFileChanged);
		const involuntaryRelocation = conversationMoved && this.relocationNotified;
		if (conversationMoved) this.relocationNotified = false;

		if (typeof state.sessionId === 'string' && state.sessionId !== this.sessionId) {
			// Lo storico `/btw` vive accanto al file di sessione: con la sessione cambia.
			if (this.sessionId !== null) this.btw.resetForSession();
			// I messaggi trattenuti appartengono alla conversazione di prima:
			// tornano al composer invece di partire nella sessione nuova.
			this.returnHeldPrompts();
			this.stopDictationCapture();
			this.pendingCompletion = null;
			this.invalidateContextReport();
			this.contextProbedStamp = '';
			this.contextProbeInvokesAgent = false;
			this.contextReportWanted = '';
			this.promptCacheObservation = null;
			this.promptCacheContextChanged = false;
			this.cacheWarmingInFlight = null;
			this.cacheWarmingLast = null;
		}
		if (typeof state.sessionId === 'string') this.sessionId = state.sessionId;
		if (typeof state.sessionFile === 'string') {
			const changed = state.sessionFile !== this.sessionFile;
			this.sessionFile = state.sessionFile;
			if (changed) void this.refreshSubagentCost();
		}
		if (typeof state.sessionName === 'string') this.sessionName = state.sessionName;

		// Aggiorna la corsia persistita per qualunque cambio sessione (sia volontario che rilocalizzato)
		if (sessionIdChanged && this.projectKey && typeof state.sessionId === 'string') {
			const lane = this.laneId ?? 'main';
			void laneStore
				.updateLane(this.projectKey as ProjectId, lane as LaneId, {
					sessionId: state.sessionId
				})
				.catch((err) => console.warn('Aggiornamento sessionId corsia fallito:', err));
		}

		if (conversationMoved && typeof window !== 'undefined') {
			window.dispatchEvent(
				new CustomEvent('studio-sessions-refresh', {
					detail: { projectPath: this.cwd, sessionId: this.sessionId ?? undefined }
				})
			);
		}

		// Quando la sessione e' continuata in un nuovo file perche' un altro processo omp scriveva il file precedente
		if (involuntaryRelocation && typeof state.sessionId === 'string') {
			const newSessionId = state.sessionId;
			if (this.sessionName) {
				// La sessione vive sull'altra macchina: il salvataggio è confermato
				// solo quando il suo comando risponde (IMP-006).
				const remote = this.machineId !== LOCAL_MACHINE;
				const feedback = remote
					? machineFeedback.begin({ kind: 'session', machineId: this.machineId, projectId: this.projectKey })
					: null;
				void this.invoke('session_title_save', {
					sessionId: newSessionId,
					title: this.sessionName
				})
					.then(() => { if (feedback !== null) machineFeedback.confirm(feedback); })
					.catch((err) => {
						if (feedback !== null) machineFeedback.fail(feedback, this.reason(err));
						console.warn('Copia titolo sessione fallita:', err);
					});
			}

			this.pushNotice(
				'info',
				messages.ui_ts_session_continua_in_nuovo_file(),
				'session-persistence'
			);
		}
		if (revision >= this.lastTodoRevision) {
			if (Array.isArray(state.todoPhases)) this.replaceTodos(state.todoPhases);
			else if (sessionIdChanged) this.replaceTodos([]);
		}
		// Prima la quiete: decide se uno snapshot fermo e' "finito" o "in background".
		const wasBackground = this.backgroundPending;
		this.settle = settleFromState(this.settle, state);
		// omp senza quiete: un run rimasto «vivo» senza eventi da tempo e che
		// `get_state` dice fermo e' una continuazione mai partita.
		if (
			typeof state.isSettled !== 'boolean' &&
			this.settle.running &&
			state.isStreaming === false &&
			state.isCompacting !== true &&
			this.quietForMs() >= RUN_STALE_MS
		) {
			this.settle = { ...this.settle, running: false };
		}
		if (typeof state.isStreaming === 'boolean') {
			// Se il turno ha gia' ceduto (non in corsa o quieto), uno snapshot get_state
			// obsoleto partito prima di agent_end/turn_end non deve resuscitare isStreaming a true.
			const shouldIgnoreStreamingResurrection =
				state.isStreaming && !this.settle.running && !this.backgroundPending;
			if (!shouldIgnoreStreamingResurrection) {
				// PERF-020: uno snapshot che spegne lo stream non deve scartare
				// l'ultimo testo ancora accumulato dalla chat nascosta.
				if (!state.isStreaming) this.deltaBatcher.flush();
				this.isStreaming = state.isStreaming;
			}
			if (!this.isStreaming && this.agentState === 'working' && !this.backgroundPending) {
				this.agentState = this.pendingUi ? 'attention' : 'idle';
				this.assistantEntry = null;
				this.activeAssistantId = null;
			}
		}
		// Uscire dal background puo' significare che il job ha riavviato il run,
		// non che e' finito: solo la quiete autorizza a spegnere lo streaming.
		if (wasBackground && this.settle.settled) this.onSettled();
		else if (this.backgroundPending) this.scheduleSettlePoll();
		// Uno snapshot partito prima di un cambio locale di compattazione non
		// deve spegnere o riaccendere il flag; durante una compattazione avviata
		// da Studio, un `false` in volo non la dichiara finita.
		if (
			typeof state.isCompacting === 'boolean' &&
			revision >= this.lastCompactionRevision &&
			!(this.ownCompaction && state.isCompacting === false)
		) {
			this.isCompacting = state.isCompacting;
		}
		if (typeof state.queuedMessageCount === 'number') this.queuedMessageCount = state.queuedMessageCount;
		// Lo snapshot di `get_state` e' l'autorita' anche sui testi dei chip; se
		// manca (versione vecchia) restano quelli dell'ultimo `queue_update`.
		if (state.queuedMessages) this.applyQueuedMessages(state.queuedMessages);
		if (revision >= this.lastFastRevision) {
			if ('fastModeEnabled' in state) this.fastModeEnabled = Boolean(state.fastModeEnabled);
			if ('fastModeActive' in state) this.fastModeActive = Boolean(state.fastModeActive);
			this.fastModeSupported =
				typeof state.fastModeSupported === 'boolean' ? state.fastModeSupported : null;
			this.lastFastRevision = revision;
		}
		if (revision >= this.lastLocalHandoffRevision) {
			this.handoffLocalSupported = engineHasLocalHandoff(state);
			this.lastLocalHandoffRevision = revision;
		}
		if ('slowModeSupported' in state) this.slowModeSupported = Boolean(state.slowModeSupported);
		if ('slowModeEnabled' in state) this.slowModeEnabled = Boolean(state.slowModeEnabled);
		if ('slowModeScope' in state) this.slowModeScope = state.slowModeScope ?? null;
		if ('usageLimit' in state) this.usageLimit = state.usageLimit ?? null;
		if ('dictationAvailable' in state) this.dictationAvailable = state.dictationAvailable === true;
		else this.dictationAvailable = null;
		if (this.dictationAvailable !== true && this.dictationCaptureId !== null) this.cancelDictation();
		if ('goal' in state && revision >= this.lastGoalRevision) {
			this.lastGoalRevision = revision;
			this.goal = state.goal ?? null;
			this.syncGoalTracking();
		}
		// Campi del protocollo 19.8+: assenti sui motori precedenti, non vanno
		// confusi con `null`/`false`. Una risposta di stato partita prima di un
		// evento `loop_updated` non deve annullarlo.
		if ('loop' in state && revision >= this.lastLoopRevision) {
			this.lastLoopRevision = revision;
			this.applyNativeLoop(state.loop ?? null, 'snapshot');
		}
		if ('paused' in state && revision >= this.lastPauseRevision) {
			this.lastPauseRevision = revision;
			this.pauseSupported = true;
			this.paused = state.paused === true;
		}
		if ('planModeEnabled' in state) {
			this.plan.applyNativeState(state.planModeEnabled === true);
		}
	}

	/**
	 * Sostituisce i chip della coda con lo snapshot di omp. Il testo e' quello
	 * del chip, opaco: si rimanda identico a `remove_queued_message`. Il
	 * conteggio autorevole e' `queuedMessageCount`, che include anche voci non
	 * modificabili dall'utente (card advisor); i chip restano il sottoinsieme
	 * su cui i comandi agiscono.
	 */
	private applyQueuedMessages(queued: QueuedMessagesState | null | undefined) {
		this.queuedMessages = {
			steering: Array.isArray(queued?.steering) ? [...queued.steering] : [],
			followUp: Array.isArray(queued?.followUp) ? [...queued.followUp] : []
		};
	}

	/**
	 * Azzera il riflesso della coda: il processo che ne era la sorgente non c'e'
	 * piu', quindi i chip non vanno mostrati come se fossero vivi.
	 */
	private clearQueueState() {
		this.queuedMessageCount = 0;
		this.queuedMessages = { steering: [], followUp: [] };
	}

	private async refreshCost() {
		if (this.sleeping || !this.client.isOpen) return;
		try {
			const stats = await this.client.send<SessionStats>({ type: 'get_session_stats' });
			if (!stats) return;
			// Le chiavi cambiano per versione: si prende la prima che c'e' e si
			// lascia il chip vuoto se non c'e' nessuna.
			const total =
				typeof stats.totalCost === 'number'
					? stats.totalCost
					: typeof stats.cost === 'number'
						? stats.cost
						: typeof stats.cost?.total === 'number'
							? stats.cost.total
							: stats.usage?.cost?.total;
			if (typeof total === 'number') this.sessionCost = total;
		} catch {
			// Le statistiche sono un chip, non un invariante.
		}
		await this.refreshSubagentCost();
	}

	/**
	 * Trascrizione provvisoria dalla coda del file di sessione (PF-S1).
	 *
	 * Parte quando si sceglie una ripresa, in parallelo all'apertura del
	 * processo: non aspetta il frame `ready`, non ritarda la prima pagina RPC e
	 * per una chat nuova (nessun id) non tocca il disco. Le righe restano
	 * provvisorie (`provisionalEntries`) finche' la storia autorevole arriva.
	 */
	private beginTailTranscript(resume: string | null, explicit = false): void {
		const token = ++this.tailToken;
		this.tailTarget = resume;
		this.provisionalEntries = null;
		if (perfLegacy('tailTranscript')) return;
		// La scelta esplicita di un'altra sessione svuota subito la vista: la
		// conversazione che si lascia non resta a fingersi attuale.
		if (explicit) this.provisionalOverride = true;
		if (!resume || !this.cwd) return;
		void this.readSessionTail(resume)
			.then((raw) => {
				// Una lettura superata (altra scelta, storia gia' arrivata) non
				// si mostra: senza, comparirebbe la coda di un'altra sessione.
				if (token !== this.tailToken) return;
				if (!this.provisionalOverride && this.entries.length > 0) return;
				if (raw.length === 0) return;
				const mapped = this.mapHistory(raw, { tools: new Map(), waitContexts: new Map() });
				if (token !== this.tailToken) return;
				this.provisionalEntries = mapped;
			})
			.catch(() => {
				// File assente o non autorizzato: la vista aspetta la prima pagina.
			});
	}

	/** Ultimi messaggi dal file della sessione: non passa da omp, quindi risponde anche a turno in corso. */
	private async readSessionTail(sessionId: string): Promise<AgentMessage[]> {
		const raw = await this.invoke<unknown>('read_historical_session_messages', {
			projectPath: this.cwd,
			sessionId,
			knownWorktreePaths: laneStore
				.lanesFor(this.projectKey as ProjectId)
				.map((lane) => lane.workspacePath)
				.filter((path) => typeof path === 'string' && path.length > 0)
				.map((path) => String(path)),
			tail: TRANSCRIPT_TAIL_ENTRIES
		});
		return Array.isArray(raw) ? (raw as AgentMessage[]) : [];
	}

	/**
	 * Contesto della domanda quando omp nega lo storico (ASK-035): il turno
	 * finisce solo dopo la risposta, quindi «compare a fine turno» vorrebbe
	 * dire rispondere alla cieca. Non si attende: la domanda viene prima. A
	 * fine turno la ricostruzione rimette lo storico completo.
	 */
	private async showTailBehindQuestion(seq: number): Promise<void> {
		const tail = this.sessionId && this.cwd
			? await this.readSessionTail(this.sessionId).catch((): AgentMessage[] => [])
			: [];
		if (seq !== this.viewSeq) return;
		if (tail.length === 0) {
			this.pushNotice('info', messages.ui_ts_session_storico_a_fine_turno());
			return;
		}
		this.entries = [...this.mapHistory(tail, { tools: new Map(), waitContexts: new Map() }), ...this.entries];
		this.indexRunningTools();
	}

	/** La storia autorevole e' arrivata: via le righe provvisorie. */
	private dropProvisional(): void {
		this.tailToken += 1;
		this.tailTarget = null;
		this.provisionalEntries = null;
		this.provisionalOverride = false;
	}

	/**
	 * Ricostruzione paginata. `get_messages` monolitico non e' un'opzione: un
	 * solo messaggio con immagini sfonda il frame fisico da 1 MiB.
	 *
	 * `progressive` (insediamento: ripresa, passaggio dal terminale, avvio)
	 * svuota la vista e la riempie pagina per pagina, con `transcriptLoad` per i
	 * segnaposto dei messaggi mancanti: la conversazione vecchia non resta a
	 * fingersi attuale mentre arriva quella vera. Se pero' la coda della sessione
	 * e' gia' a schermo le pagine si raccolgono da parte: omp le consegna dalla
	 * piu' vecchia, e disegnarle farebbe sparire e riscrivere la conversazione
	 * (RSE-008). Gli altri percorsi (fork,
	 * compattazione, handoff) sostituiscono il transcript in un colpo solo, per
	 * non far lampeggiare una chat viva.
	 */
	private async rebuildTranscript(opts: { progressive?: boolean } = {}) {
		const progressive = opts.progressive === true;
		// La ricostruzione post-compattazione a run vivo viene rinviata: la
		// storia letta ora non contiene il messaggio ancora aperto, e
		// sostituire `entries` lo faceva sparire sotto gli occhi (S4-05).
		const seq = ++this.viewSeq;
		// Il transcript precedente porta card del Piano e contesti di `wait`, che
		// la storia di omp non ha; al passaggio dal terminale e' gia' fuori vista.
		const previous = this.handoffStash ?? this.entries;
		this.handoffStash = null;
		this.isRebuildingTranscript = true;
		/** omp rifiuta lo storico perche' un turno e' in corso, non per un guasto. */
		let busyRun = false;
		/** Il turno e' fermo su una domanda: ritentare lo storico e' inutile. */
		let asking = false;
		try {
			for (let attempt = 1; attempt <= REBUILD_ATTEMPTS; attempt++) {
				if (seq !== this.viewSeq) return;
				const collected: AgentMessage[] = [];
				let cursor: string | undefined;
				let failed: string | null = null;
				// Nel percorso atomico il contesto nasce solo a lettura riuscita: azzerare
				// prima `toolEntries` farebbe perdere gli aggiornamenti della diretta.
				const history = progressive ? this.newHistoryContext(previous) : null;
				if (progressive) {
					// Con la coda a schermo un nuovo tentativo non ha pagine parziali da
					// togliere: in `entries` c'e' solo cio' che si e' scritto nel frattempo.
					if (attempt === 1 || !this.provisionalEntries) this.entries = [];
					this.visibleCount = RENDER_WINDOW;
					this.provisionalOverride = false;
					this.transcriptLoad = this.provisionalEntries ? null : { loaded: 0, total: null };
				}
				// Storico raccolto dietro la coda visibile; `null` se si disegna a pagine.
				let behindTail: TranscriptEntry[] | null = null;

				// PF-S2: la pagina successiva parte mentre questa si disegna: il
				// giro di rete non sta piu' sulla strada del disegno. Il cursore
				// resta seriale (lo impone omp), l'attesa no.
				type Page = {
					messages?: AgentMessage[];
					nextCursor?: string;
					totalMessages?: number;
				};
				type PageResult = { ok: true; page: Page } | { ok: false; error: unknown };
				const requestPage = (pageCursor?: string): Promise<PageResult> =>
					this.client
						.send<Page>({
							type: 'get_messages_page',
							cursor: pageCursor,
							limit: progressive && !this.provisionalEntries ? PROGRESSIVE_PAGE_SIZE : 256
						})
						.then(
							(page): PageResult => ({ ok: true, page }),
							(error): PageResult => ({ ok: false, error })
						);

				let pendingPage = requestPage(cursor);
				let pageIndex = 0;
				while (true) {
					const result = await pendingPage;
					// Superata mentre la pagina era in volo: si esce senza toccare
					// `entries`, `isRebuildingTranscript` o `transcriptLoad` (S4-04).
					if (seq !== this.viewSeq) return;
					if (!result.ok) {
						// `session_busy` e `stale_cursor` invalidano le pagine gia'
						// raccolte: mescolarle darebbe un transcript inventato.
						const error = result.error;
						const code = error instanceof Error && 'code' in error ? error.code : undefined;
						failed = code === 'session_busy' || code === 'stale_cursor' ? code : 'fatal';
						break;
					}
					const page = result.page;
					const pageMessages = Array.isArray(page?.messages) ? page.messages : [];
					collected.push(...pageMessages);
					cursor = typeof page?.nextCursor === 'string' ? page.nextCursor : undefined;
					// La pagina dopo parte prima di mappare questa.
					const following = cursor ? requestPage(cursor) : null;
					pageIndex += 1;
					perfMark('transcript', `page ${pageIndex} ${collected.length}`);
					perfSample('session.history.page', pageMessages.length);
					if (history) {
						const fresh = this.mapHistory(pageMessages, history);
						if (pageIndex === 1 && this.provisionalEntries) {
							behindTail = [];
							this.transcriptLoad = null;
						}
						if (behindTail) {
							behindTail.push(...fresh);
						} else {
							this.appendHistoryPage(fresh, history);
							this.transcriptLoad = {
								loaded: collected.length,
								total: typeof page?.totalMessages === 'number' ? page.totalMessages : null
							};
						}
					}
					if (!following) break;
					pendingPage = following;
					// PERF-022: una chat che nessuno guarda lascia passare input e
					// disegno fra una pagina e l'altra, anche se la successiva e' pronta.
					if (history && !this.onScreen && this.remoteChatListeners.size === 0) {
						perfSample('session.history.yield');
						await yieldToForeground();
						if (seq !== this.viewSeq) return;
					}
				}

				if (failed === null) {
					if (seq !== this.viewSeq) return;
					// Le card del Piano non sono nella storia di omp: tornano al loro posto.
					const planEntries = (progressive ? previous : this.entries).filter(
						(entry): entry is PlanEntry => entry.kind === 'plan' && entry.sessionId === this.sessionId
					);
					let mapped: TranscriptEntry[];
					if (behindTail) {
						adoptTailIds(behindTail, this.provisionalEntries ?? []);
						mapped = [...behindTail, ...this.entries];
						this.adoptedEntryId = this.nextEntryId - 1;
						this.tailAdoptions += 1;
					} else {
						mapped = history ? this.entries : this.mapHistory(collected, this.newHistoryContext(this.entries));
					}
					this.entries = [...reanchorEntries(mapped, planEntries), ...this.heldPrompts.map((held) => held.entry)];
					// La storia autorevole c'e': le righe provvisorie non servono piu'.
					this.dropProvisional();
					const cacheHistory = latestPromptCacheObservation(collected);
					this.promptCacheObservation = cacheHistory.observation;
					this.promptCacheContextChanged = cacheHistory.contextChanged;
					// Le card ricostruite devono restare aggiornabili dalla diretta:
					// nella mappa vanno le istanze reattive, prese dopo l'assegnazione.
					this.indexRunningTools();
					this.optimisticUser = null;
					this.visibleCount = RENDER_WINDOW;
					this.restoreGuidedGoalEntries();
					if (this.remoteChatListeners.size > 0) {
						this.emitRemoteChat({ kind: 'reset' });
					}
					return;
				}
				if (failed === 'fatal') {
					busyRun = false;
					break;
				}
				asking = progressive && this.attachEventQueue.some((event) =>
					event.type === 'extension_ui_request' && typeof event.method === 'string' &&
					ANSWERABLE_UI_METHODS[event.method] === true);
				busyRun = failed === 'session_busy' && (asking || this.runAlive);
				// Tutto cio' che c'e' e' gia' arrivato in diretta, o il turno
				// aspetta una risposta: ritentare terrebbe solo ferma la chat.
				if (busyRun && progressive && (asking || !this.attachMissesHistory)) break;
				const { promise, resolve } = Promise.withResolvers<void>();
				window.setTimeout(resolve, 400 * attempt);
				await promise;
				if (seq !== this.viewSeq) return;
			}
			if (seq !== this.viewSeq) return;
			const missing = !progressive || this.attachMissesHistory;
			// Storico illeggibile: meglio la conversazione di prima di una parziale.
			if (progressive) {
				this.entries = previous;
				this.dropProvisional();
				this.indexRunningTools();
			}
			// Turno in corso: omp non da' lo storico finche' non finisce. Se la
			// finestra ha gia' ricevuto tutto in diretta non manca nulla.
			if (busyRun && !missing) return;
			if (busyRun) {
				this.rebuildAfterRun = true;
				if (asking && !this.entries.some((entry) => entry.kind === 'user' || entry.kind === 'assistant')) {
					void this.showTailBehindQuestion(seq);
				} else {
					this.pushNotice('info', messages.ui_ts_session_storico_a_fine_turno());
				}
				return;
			}
			this.pushNotice('warning', messages.ui_ts_session_transcript_storico_non_ricostruito_la_sessione_e_1030());
		} finally {
			// Una ricostruzione superata non spegne il caricamento di quella viva.
			if (seq === this.viewSeq) {
				this.isRebuildingTranscript = false;
				this.transcriptLoad = null;
			}
		}
	}

	/**
	 * Ricostruzione dopo una compattazione. A run concluso si sostituisce il
	 * transcript subito; a run vivo si rinvia alla fine (S4-05): la storia di
	 * omp non contiene ancora il messaggio aperto, e la rebuild atomica lo
	 * faceva sparire. Fino ad allora resta visibile il transcript precedente
	 * con la voce «compattato» aggiornata.
	 */
	private refreshAfterCompaction(): void {
		if (this.isStreaming || this.settle.running) {
			this.rebuildAfterRun = true;
			void this.releaseHeldPrompts();
			return;
		}
		// I messaggi in attesa partono dopo la rilettura: omp la rifiuta a turno avviato.
		void this.rebuildTranscript().finally(() => this.releaseHeldPrompts());
	}

	/** Mette da parte un messaggio scritto durante la compattazione. */
	private holdPrompt(message: string, images: ImageContent[], behavior: StreamingBehavior, options: Parameters<AgentSession['prompt']>[3]): void {
		const entry = this.push<UserEntry>({
			id: this.nextEntryId++,
			kind: 'user',
			content: message.trim(),
			images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
			messageTs: Date.now(),
			held: true
		});
		this.heldPrompts.push({
			message,
			images,
			behavior,
			options,
			entry,
			sessionId: this.sessionId,
			epoch: this.client.epoch
		});
		this.watchHeldPrompts();
	}

	/** Un evento di fine perso non deve trattenere i messaggi: si chiede a omp. */
	private watchHeldPrompts(): void {
		if (this.heldWatchTimer !== null) return;
		this.heldWatchTimer = window.setTimeout(() => {
			this.heldWatchTimer = null;
			if (this.heldPrompts.length === 0) return;
			void this.refreshState()
				.then(() => this.releaseHeldPrompts())
				.catch(() => {})
				.finally(() => this.watchHeldPrompts());
		}, 5000);
	}

	private async releaseHeldPrompts(): Promise<void> {
		if (this.releasingHeld || this.isRebuildingTranscript) return;
		this.releasingHeld = true;
		try {
			while (this.heldPrompts.length > 0 && !this.isCompacting && this.isReady) {
				const next = this.heldPrompts[0]!;
				if (next.sessionId !== this.sessionId || next.epoch !== this.client.epoch) {
					this.returnHeldPrompts();
					return;
				}
				this.heldPrompts.shift();
				this.removeEntry(next.entry.id);
				const delivery = await this.prompt(next.message, next.images, next.behavior, next.options);
				if (delivery === 'failed') {
					this.restoreQueueToComposer([{ text: next.message, images: next.images }]);
					this.returnHeldPrompts();
					return;
				}
				// omp rifiuta un secondo prompt fra l'ammissione e l'avvio del turno;
				// a turno avviato quelli dopo entrano nella sua coda, in ordine.
				for (let attempt = 0; attempt < 100 && this.heldPrompts.length > 0 && this.awaitingRun && !this.isStreaming; attempt++) {
					await pause(50);
				}
				for (const held of this.heldPrompts) held.behavior = 'followUp';
			}
		} finally {
			this.releasingHeld = false;
		}
	}

	/** Compattazione annullata o sessione chiusa: i testi tornano nel composer. */
	private returnHeldPrompts(): void {
		const held = this.heldPrompts;
		if (held.length === 0) return;
		this.heldPrompts = [];
		for (const { entry } of held) this.removeEntry(entry.id);
		this.restoreQueueToComposer(held.map(({ message, images }) => ({ text: message, images })));
	}

	/** Un turno e' vivo, anche se il suo avvio e' ancora nella coda dell'insediamento. */
	private get runAlive(): boolean {
		return (
			this.isStreaming ||
			this.settle.running ||
			this.attachEventQueue.some((event) => event.type === 'agent_start' || event.type === 'turn_start')
		);
	}

	/** Run concluso: la ricostruzione rinviata (compattazione, omp occupato) parte ora. */
	private flushRebuildAfterRun(): void {
		if (!this.rebuildAfterRun) return;
		if (this.isStreaming || this.settle.running) return;
		this.rebuildAfterRun = false;
		void this.rebuildTranscript();
	}

	/**
	 * Apre il turno per il commit di fine turno (R-MI-73): `agent_start` prende
	 * l'istantanea dei file sporchi, cosi' alla fine si committano solo quelli
	 * che l'agente ha toccato. Un turno gia' aperto non viene riaperto: le
	 * continuazioni dello stesso run non cambiano la baseline.
	 */
	private openTurn(): void {
		if (this.turnOpen) return;
		this.turnOpen = true;
		void turnCommit.onTurnStart(this.turnCommitContext()).catch((error) => {
			studioLog.warn('copies', `inizio turno non registrato: ${this.reason(error)}`);
		});
	}

	/**
	 * Chiude il turno per il commit di fine turno (R-MI-73): e' l'unico punto
	 * di uscita, cosi' i quattro esiti (normale, Stop, errore, uscita) non
	 * divergono. Gli errori attesi non diventano avvisi: il lavoro resta nel
	 * working tree e il giro delle copie lo segnala.
	 */
	private closeTurn(outcome: TurnOutcome): void {
		if (!this.turnOpen) return;
		this.turnOpen = false;
		void turnCommit.onTurnEnd(this.turnCommitContext(), outcome).catch((error) => {
			if (isExpectedTransportError(error)) return;
			studioLog.warn('copies', `fine turno non registrata: ${this.reason(error)}`);
		});
		// PF-Q2: il consumo di quota e' cambiato adesso. La lettura invalida la
		// cache del backend per la macchina di questa sessione, cosi' la chip
		// mostra il valore nuovo al prossimo giro utile senza aspettare il TTL.
		quotaStoreFor(this.machineId).refreshAfterTurn().catch(() => {});
	}

	/**
	 * Dati della sessione per il commit di fine turno. Il progetto va cercato
	 * sulla radice (o sulla copia della macchina), non sul cwd della corsia:
	 * il commit avviene dove l'agente ha lavorato, ma l'appartenenza al
	 * progetto la dice il registro.
	 */
	private turnCommitContext(): TurnContext {
		return {
			sessionKey: this.sessionKey,
			project: projectStore.projects.find((p) => p.id === this.projectKey) ?? null,
			cwd: this.cwd || null,
			machine: this.machineId,
			title: this.sessionName
		};
	}

	private askEntry(toolCallId: string): ToolEntry | undefined {
		return this.entries.findLast(
			(entry): entry is ToolEntry => entry.kind === 'tool' && entry.toolName === 'ask' && entry.toolCallId === toolCallId
		);
	}

	/**
	 * Card di una domanda ripresa che omp non riporta piu' nello storico: ucciso
	 * prima di registrarne l'esito, toglie la chiamata dal contesto.
	 */
	private reopenedAskEntry(
		ask: { toolCallId: string; args: Record<string, unknown>; result?: AgentToolResult },
		at = Date.now()
	): ToolEntry {
		return {
			id: this.nextEntryId++,
			kind: 'tool',
			toolCallId: ask.toolCallId,
			toolName: 'ask',
			args: ask.args,
			result: ask.result,
			running: false,
			startedAt: at,
			endedAt: ask.result ? at : undefined
		};
	}

	private get askCommandAvailable(): boolean {
		return this.availableCommands.some((command) => command.name === ASK_EXTENSION_COMMAND.slice(1));
	}

	/** Solo l'ultima domanda della chat, ad agente fermo: le precedenti sono superate. */
	canReopenAsk(toolCallId: string): boolean {
		if (!this.isAttached || this.exited || this.isContextBusy || !this.askCommandAvailable) return false;
		const last = this.entries.findLast(
			(entry): entry is ToolEntry => entry.kind === 'tool' && entry.toolName === 'ask'
		);
		return last?.toolCallId === toolCallId && isAskReopenable(last.args, last.result, last.running);
	}

	/** Riapre il modulo di una domanda chiusa senza risposta (ASK-034). */
	async reopenAsk(toolCallId: string): Promise<void> {
		if (!this.canReopenAsk(toolCallId)) return;
		try {
			await this.client.send({ type: 'prompt', message: `${ASK_EXTENSION_COMMAND} reopen ${toolCallId}` });
		} catch (error) {
			this.pushNotice('error', messages.chat_v2_ask_reopen_failed({ error: this.reason(error) }), 'studio');
		}
	}

	/**
	 * Alla ripresa l'estensione cerca nel file della sessione una domanda rimasta
	 * in attesa e ne ripresenta il modulo (ASK-033). La cerca lei e non la GUI
	 * perche' lo storico di omp puo' non contenerla piu'.
	 */
	private async resumeInterruptedAsk(): Promise<void> {
		if (this.automationConfig || !this.askCommandAvailable) return;
		if (!this.isAttached || this.isContextBusy || this.awaitingRun || this.settle.running) return;
		await this.sendAccessory({ type: 'prompt', message: `${ASK_EXTENSION_COMMAND} resume` }, 'domanda interrotta');
	}

	/** Le card ancora in corso, nelle istanze reattive, aggiornabili dalla diretta. */
	private indexRunningTools(): void {
		this.toolEntries.clear();
		this.liveWaits.clear();
		for (const entry of this.entries) {
			if (entry.kind !== 'tool' || entry.result) continue;
			this.toolEntries.set(entry.toolCallId, entry);
			if (entry.waitContext) this.liveWaits.add(entry.toolCallId);
		}
	}

	/**
	 * Accoda alla vista le entry di una pagina dello storico. I risultati delle
	 * pagine successive devono aggiornare card gia' disegnate: nel contesto
	 * vanno le istanze reattive lette dopo l'inserimento, non gli oggetti grezzi.
	 */
	private appendHistoryPage(fresh: TranscriptEntry[], history: HistoryContext): void {
		if (fresh.length === 0) return;
		// La prima pagina autorevole prende il posto delle righe provvisorie.
		if (this.provisionalOverride || this.provisionalEntries) this.dropProvisional();
		const start = this.entries.length;
		this.entries.push(...fresh);
		for (let i = start; i < this.entries.length; i++) {
			const entry = this.entries[i];
			// Un `ask` interrotto ha gia' un esito, ma la risposta data dopo la
			// ripresa puo' stare nella pagina successiva e deve sostituirlo.
			if (entry.kind === 'tool' && (!entry.result || entry.toolName === 'ask')) history.tools.set(entry.toolCallId, entry);
		}
	}

	/** Contesto nuovo per una lettura completa dello storico. */
	private newHistoryContext(previous: TranscriptEntry[]): HistoryContext {
		this.renderedCustomKeys.clear();
		this.parallelRows.clear();
		this.toolEntries.clear();
		return {
			tools: new Map(),
			waitContexts: new Map(
				previous.flatMap((entry) =>
					entry.kind === 'tool' && entry.waitContext ? [[entry.toolCallId, entry.waitContext] as const] : []
				)
			)
		};
	}

	/**
	 * Storico -> entry. Stessa forma della diretta: nessun percorso separato.
	 * Il contesto passa da una pagina all'altra: un risultato puo' arrivare
	 * nella pagina successiva a quella della sua chiamata.
	 */
	private mapHistory(history: AgentMessage[], context: HistoryContext): TranscriptEntry[] {
		const entries: TranscriptEntry[] = [];
		const { tools, waitContexts } = context;

		for (const message of history) {
			if (message.role === 'compactionSummary' || (typeof message.summary === 'string' && !message.role)) {
				let msg = messages.l10n_agent_compacted();
				if (typeof message.tokensBefore === 'number' && typeof message.tokensAfter === 'number') {
					const saved = message.tokensBefore - message.tokensAfter;
					if (saved > 0) {
						msg = messages.l10n_agent_compacted_saved({
							before: formatTokens(message.tokensBefore),
							after: formatTokens(message.tokensAfter),
							saved: formatTokens(saved)
						});
					} else {
						msg = messages.l10n_agent_compacted_tokens({ tokens: formatTokens(message.tokensAfter) });
					}
				} else if (message.shortSummary) {
					msg = messages.l10n_agent_compacted_summary({ summary: message.shortSummary });
				}
				entries.push({
					id: this.nextEntryId++,
					kind: 'compaction',
					message: msg,
					running: false,
					summary: message.summary,
					shortSummary: message.shortSummary,
					tokensBefore: message.tokensBefore,
					tokensAfter: message.tokensAfter
				});
				continue;
			}
			if (message.role === 'user') {
				entries.push({
					id: this.nextEntryId++,
					kind: 'user',
					content: textOf(message.content),
					images: imagesOf(message.content),
					attribution: message.attribution,
					messageTs: message.timestamp
				});
				continue;
			}
			if (message.role === 'custom' || message.role === 'developer') {
				const answer = reopenedAskAnswer(message);
				if (answer) {
					const asked = tools.get(answer.toolCallId);
					if (asked) {
						asked.result = answer.result;
						asked.endedAt = message.timestamp;
					} else {
						entries.push(this.reopenedAskEntry(answer, message.timestamp));
					}
					continue;
				}
				// Lo storico non e' lavoro vivo: un risultato di subagente gia'
				// concluso resta nel transcript ma non popola il vassoio.
				const entry = this.classifiedEntry(message, false);
				if (entry) {
					entries.push(entry);
				}
				continue;
			}
			if (message.role === 'assistant') {
				const currentBlocks: Block[] = [];
				const flushBlocks = (isLast: boolean) => {
					if (currentBlocks.length === 0) return;
					const hasContent = currentBlocks.some((b) => b.type !== 'text' || b.text.length > 0);
					const hasResponseContent = currentBlocks.some(
						(b) => (b.type === 'text' && b.text.trim().length > 0) || b.type === 'image'
					);
					entries.push({
						id: this.nextEntryId++,
						kind: 'assistant',
						blocks: [...currentBlocks],
						hasContent,
						hasResponseContent,
						model: message.model,
						usage: isLast ? message.usage : undefined,
						genMs: isLast ? generationMs(message) : undefined,
						stopReason: isLast ? message.stopReason : undefined,
						messageTs: message.timestamp
					});
					currentBlocks.length = 0;
				};

				const content = Array.isArray(message.content) ? message.content : [];
				for (let i = 0; i < content.length; i++) {
					const block = content[i];
					if (block.type === 'text' && typeof block.text === 'string') {
						currentBlocks.push({ type: 'text', text: block.text });
					} else if (block.type === 'thinking' && typeof block.thinking === 'string') {
						currentBlocks.push({ type: 'thinking', text: block.thinking });
					} else if (block.type === 'image' && typeof block.data === 'string') {
						currentBlocks.push({ type: 'image', data: block.data, mimeType: block.mimeType ?? 'image/png' });
					} else if (block.type === 'toolCall' && typeof block.id === 'string' && typeof block.name === 'string') {
						const hasSubsequentBlocks = content
							.slice(i + 1)
							.some((b) => b.type === 'text' || b.type === 'thinking' || b.type === 'image');
						flushBlocks(!hasSubsequentBlocks);
						const entry: ToolEntry = {
							id: this.nextEntryId++,
							kind: 'tool',
							toolCallId: block.id,
							toolName: block.name,
							args: stripIntent(block.arguments),
							intent: block.intent ?? (typeof block.arguments?.i === 'string' ? block.arguments.i : undefined),
							running: false,
							startedAt: message.timestamp ?? 0,
							...(block.name === 'wait' && waitContexts.has(block.id)
								? { waitContext: waitContexts.get(block.id) }
								: {}),
						};
						entries.push(entry);
						tools.set(block.id, entry);
					}
				}
				flushBlocks(true);
				continue;
			}
			if (message.role === 'toolResult' && typeof message.toolCallId === 'string') {
				const entry = tools.get(message.toolCallId);
				const result: AgentToolResult = {
					content: Array.isArray(message.content) ? message.content : undefined,
					details: message.details,
					isError: message.isError === true
				};
				if (entry) {
					entry.result = result;
					entry.endedAt = message.timestamp;
					this.backgroundJobs = observeSessionJobs(this.backgroundJobs, entry.toolName, entry.args, result.details);
					continue;
				}
				// Risultato senza chiamata: la sessione e' stata compattata o
				// ramificata. Meglio una card orfana che un buco silenzioso.
				entries.push({
					id: this.nextEntryId++,
					kind: 'tool',
					toolCallId: message.toolCallId,
					toolName: message.toolName ?? 'tool',
					args: {},
					result,
					running: false,
					startedAt: message.timestamp ?? 0,
					endedAt: message.timestamp
				});
			}
		}
		return entries;
	}

	private reduce(event: AgentSessionEvent) {
		// Protezione da eventi per sessioni/prototipi diversi o revisioni superate
		// ("un evento in ritardo non aggiorna l'oggetto sbagliato")
		// Qualunque frame del processo e' vita della chat: l'orologio di
		// inattivita' di PERF-026 riparte da qui.
		this.lastActivityAt = Date.now();

		if (event.type === 'studio_rebind') {
			this.attachGeneration++;
			this.dropStartupPrompts('rebind');
			// Il rebind e' un processo nuovo: l'insediamento e le ricostruzioni
			// in volo non devono piu' scrivere nella vista.
			this.invalidateView();
			this.stopSettlePoll();
			this.stopRunWatch();
			this.headsUp = null;
			this.isAttaching = false;
			this.isAttached = false;
			this.isReady = false;
			this.isStreaming = false;
			this.setLocalCompacting(false);
			this.attachEventQueue = [];
			this.transcriptLoad = null;
			this.deltaBatcher.clear();
			this.clearPendingUi(true);
			this.resetLiveSessionState();
			return;
		}
		if (event.type === 'studio_session_changed') {
			this.attachGeneration++;
			this.invalidateView();
			this.isAttaching = false;
			this.isAttached = false;
			this.attachEventQueue = [];
			this.deltaBatcher.clear();
			this.clearPendingUi();
			this.suggestions.invalidate();
			this.returnHeldPrompts();
			this.resetLiveSessionState();
			// Il task che aspettava l'insediamento non e' stato consegnato:
			// torna in coda (D2, ARCHITECTURE §5.3).
			this.dropStartupPrompts('cambio sessione');
			void this.attach();
			return;
		}
		// Frame effimeri di dettatura: non entrano nella cronologia, non
		// passano agli ascoltatori della sessione e non toccano l'attivita'.
		if (event.type.startsWith('dictation_')) {
			this.reduceDictation(event);
			return;
		}

		// Se la sessione e' in fase di attach, accoda tutti gli eventi in ordine FIFO
		// tranne quelli di terminazione/errore critico che interrompono l'attach.
		if (this.isAttaching) {
			if (event.type === 'studio_exit' || event.type === 'studio_error') {
				this.isAttaching = false;
				this.attachEventQueue = [];
			} else {
				this.attachEventQueue.push(event);
				return;
			}
		}

		perfSample('session.event');
		if (event.type !== 'studio_delta' && TEXT_INDEPENDENT_EVENTS[event.type] !== true) {
			this.deltaBatcher.flush();
		}

		this.applyRunActivity(reduceRunActivity(this.runActivity, event, Date.now()));
		for (const listener of this.sessionEventListeners) {
			try {
				listener(event);
			} catch {
				// non interrompere il riduttore principale
			}
		}

		switch (event.type) {
			case 'ready':
				if (this.readyEpoch === this.client.epoch) {
					console.warn('Frame `ready` duplicato sulla stessa apertura: ignorato.');
					return;
				}
				this.readyEpoch = this.client.epoch;
				if (this.exited && this.lastRecoveryTarget) {
					this.resetLiveSessionState();
					this.sessionId = null;
					this.sessionFile = null;
					this.sessionName = null;
				}
				this.exited = false;
				this.lastRecoveryTarget = undefined;
				this.requestedResume = null;
				this.isReady = true;
				if (this.openReadySpanEnd) {
					this.openReadySpanEnd('ok');
					this.openReadySpanEnd = null;
				}
				const readyWaiters = this.readyWaiters;
				this.readyWaiters = [];
				for (const w of readyWaiters) w(true);
				this.endAborting();
				// `ready` e' l'handshake di un processo nuovo: l'insediamento
				// precedente non vale piu'. Senza azzerarlo `attach()` uscirebbe
				// subito e il transcript resterebbe quello del processo di
				// prima, che nella ripresa di una chat significa nessun
				// messaggio a schermo.
				this.isAttached = false;
				// Il processo e' nuovo: una ricostruzione del precedente non
				// deve piu' scrivere nella vista, e le preferenze vanno
				// riaffermate (l'epoca del client e' cambiata).
				this.invalidateView();
				this.appliedSetup = { epoch: -1, queue: '', cache: null };
				this.accessoryRetried.clear();
				// Il supporto alla quiete e lo stato delle estensioni ripartono: un
				// processo nuovo puo' essere un omp di un'altra versione, e le
				// estensioni ripubblicano le loro voci all'avvio.
				this.resetProcessScopedState();
				this.btw.resetForProcess();
				void this.attach();
				return;

			case 'studio_delta':
				this.applyDelta(event);
				return;

			// Domande a margine: fuori dal transcript, solo nel riquadro «A margine».
			case 'btw_record':
				this.btw.applyRecordFrame(event.record);
				return;
			case 'btw_delta':
				this.btw.applyDeltaFrame(event.recordId, event.delta);
				return;

			case 'message_start': {
				const message = this.asMessage(event.message);
				if (!message) return;
				if (message.role === 'user') {
					this.assistantEntry = null;
					this.activeAssistantId = null;
					const content = textOf(message.content);
					const pending = this.optimisticUser;
					this.optimisticUser = null;
					// Il prompt ripetuto dal loop e' un giro, non un nuovo messaggio:
					// lo stato del giro arriva prima del prompt (vedi l'estensione).
					const loopGiro =
						this.loop?.status === 'running' && isLoopPromptEcho(this.loop, content) ? this.loop.giro : undefined;
					// L'eco del messaggio appena spedito non va disegnata due
					// volte: si completa quella gia' a schermo.
					if (pending && pending.content === content) {
						pending.images = imagesOf(message.content);
						pending.attribution = message.attribution;
						pending.messageTs = message.timestamp;
						pending.origin ??= this.machineId;
						if (loopGiro !== undefined) pending.loopGiro = loopGiro;
						return;
					}
					const createdUser = this.push({
						id: this.nextEntryId++,
						kind: 'user',
						content,
						images: imagesOf(message.content),
						attribution: message.attribution,
						origin: this.machineId,
						messageTs: message.timestamp,
						loopGiro
					});
					this.publishRemoteEntry(createdUser);
				} else if (message.role === 'assistant') {
					if (!this.isStreaming || this.isAborting) return;
					// Un messaggio nuovo (anche un ritentativo) riparte da indice 0.
					this.liveBuild.dropWriting();
					// `push` restituisce l'istanza dentro l'array reattivo: tenere
					// l'oggetto grezzo significherebbe mutarlo fuori dal proxy di
					// Svelte e non far mai comparire il testo in streaming.
					this.liveAssistantTs = message.timestamp;
					this.assistantEntry = this.push({
						id: this.nextEntryId++,
						kind: 'assistant',
						blocks: [],
						hasContent: false,
						hasResponseContent: false,
						origin: this.machineId,
						messageTs: message.timestamp
					}) as AssistantEntry;
					this.activeAssistantId = this.assistantEntry.id;
				} else if (message.role === 'custom' || message.role === 'developer') {
					const answer = reopenedAskAnswer(message);
					if (answer) {
						const asked = this.askEntry(answer.toolCallId);
						if (asked) {
							asked.result = answer.result;
							asked.endedAt = message.timestamp;
						} else {
							this.push(this.reopenedAskEntry(answer, message.timestamp));
						}
						return;
					}
					const entry = this.classifiedEntry(message);
					if (entry) {
						this.push(entry);
					}
				}
				return;
			}

			case 'message_update':
				this.applyAssistantEvent(event);
				return;

			case 'message_end': {
				const message = this.asMessage(event.message);
				if (!message || message.role !== 'assistant') return;
				// Argomenti lasciati a meta': il tool non partira'.
				if (message.stopReason === 'error' || message.stopReason === 'aborted') this.liveBuild.dropWriting();
				// Un fallback puo' differire dal modello selezionato nella UI.
				if (message.provider && !message.synthetic) {
					const provider = message.provider;
					const outcome = message.stopReason === 'error'
						? authenticationFailureOutcome(message.errorMessage ?? '')
						: message.stopReason && message.stopReason !== 'aborted' ? 'verified' : null;
					if (outcome) {
						void import('#lib/stores/modelSettings.svelte.ts').then(({ modelSettingsStore }) =>
							modelSettingsStore.observeAuthentication(provider, outcome)
						).catch(() => {});
					}
				}
				const cacheObservation = cacheObservationFromMessage(message);
				if (cacheObservation) {
					this.promptCacheObservation = cacheObservation;
					this.promptCacheContextChanged = false;
				}
				this.invalidateContextReport();
				this.liveAssistantTs = undefined;
				if (this.assistantEntry) {
					this.assistantEntry.usage = message.usage;
					this.assistantEntry.genMs = generationMs(message);
					this.assistantEntry.model = message.model;
					this.assistantEntry.provider = message.provider || this.model?.provider;
					if (typeof message.timestamp === 'number') this.assistantEntry.messageTs = message.timestamp;
					if (!this.assistantEntry.stopReason) {
						this.assistantEntry.stopReason = message.stopReason;
					}
					if (!this.assistantEntry.hasContent) {
						this.assistantEntry.hasContent = this.assistantEntry.blocks.some(
							(b) => b.type !== 'text' || b.text.length > 0
						);
					}
					if (!this.assistantEntry.hasResponseContent) {
						this.assistantEntry.hasResponseContent = this.assistantEntry.blocks.some(
							(b) => (b.type === 'text' && b.text.trim().length > 0) || b.type === 'image'
						);
					}
					this.publishRemoteEntry(this.assistantEntry);
					this.assistantEntry = null;
				}
				this.activeAssistantId = null;
				return;
			}

			case 'tool_execution_start': {
				if (typeof event.toolCallId !== 'string' || typeof event.toolName !== 'string') return;
				this.noteVolatileTool(event.toolName, event.args);
				if (!this.isStreaming || this.isAborting) return;
				// Se un'entry assistant era ancora aperta, chiudila: l'esecuzione
				// del tool appartiene al passo successivo del flusso di esecuzione.
				// Il testo che arriva dopo, nello stesso messaggio, non si scarta:
				// apre una bolla nuova sotto il tool (vedi `localBlockIndex`).
				this.assistantEntry = null;
				this.activeAssistantId = null;
				const entry: ToolEntry = {
					id: this.nextEntryId++,
					kind: 'tool',
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					origin: this.machineId,
					args: stripIntent(event.args),
					intent: event.intent ?? (typeof event.args?.i === 'string' ? event.args.i : undefined),
					running: true,
					startedAt: Date.now(),
					...(event.toolName === 'wait' ? {
						waitContext: {
							subagents: this.subagents
								.filter((sub) => sub.status === 'running' || sub.status === 'pending')
								.map((sub) => ({ ...sub, recentTools: sub.recentTools?.map((tool) => ({ ...tool })) })),
							jobs: this.backgroundJobs
								.filter((job) => ['running', 'pending', 'in_progress'].includes(job.status))
								.map((job) => ({ ...job }))
						}
					} : {})
				};
				// Stessa ragione dell'entry assistant: nella mappa va l'istanza
				// reattiva, non quella grezza appena costruita.
				this.toolEntries.set(event.toolCallId, this.push(entry) as ToolEntry);
				if (entry.waitContext) this.liveWaits.add(event.toolCallId);
				this.publishRemoteEntry(entry);
				// Riga di attivita' per la companion: l'intento dichiarato dice
				// cosa sta facendo l'agente, il nome del tool e' il ripiego.
				this.activityLine = {
					text: event.intent?.trim() || event.toolName,
					at: Date.now(),
					kind: 'intent'
				};
				// Il task puo' lanciare subagenti in background e `wait` li aspetta:
				// il processo omp ha una sola sottoscrizione condivisa fra le
				// finestre collegate, quindi si riafferma `progress` prima che
				// partano o mentre sono al lavoro. Per `wait` solo se ne conosciamo
				// gia' di vivi, per non mandare comandi a vuoto durante un omp occupato.
				if (event.toolName === 'task') this.ensureSubagentSubscription('task avviato');
				else if (
					event.toolName === 'wait' &&
					this.subagents.some((sub) => sub.status === 'running' || sub.status === 'pending')
				) this.ensureSubagentSubscription('attesa in background');
				return;
			}

			case 'tool_execution_update': {
				const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : null;
				const entry = toolCallId ? this.toolEntries.get(toolCallId) : undefined;
				if (!entry || !event.partialResult) return;
				if (!entry.running && entry.result?.isError) return;
				// PERF-020: nessuno guarda la chat: si tiene l'ultimo parziale e si
				// applica al massimo ogni 500 ms, mai fuori ordine col suo tool.
				if (toolCallId && !this.onScreen && this.remoteChatListeners.size === 0) {
					this.queuePendingToolUpdate(toolCallId, event.partialResult);
					return;
				}
				entry.result = event.partialResult;
				return;
			}

			case 'tool_execution_end': {
				if (typeof event.toolCallId === 'string') this.liveBuild.result(event.toolCallId);
				this.flushPendingToolUpdates();
				// PERF-020: una wait chiusa nello stesso giro di un progresso
				// deve ricevere l'ultimo contesto prima di essere chiusa.
				this.flushRefreshWaitContexts();
				const entry = typeof event.toolCallId === 'string' ? this.toolEntries.get(event.toolCallId) : undefined;
				if (entry) {
					if (event.result && (!entry.result || !entry.result.isError)) entry.result = event.result;
					entry.running = false;
					entry.endedAt = Date.now();
					// La card e' chiusa: fuori dall'indice delle vive. Senza questa
					// potatura ogni frame di progresso, ogni fine tool e ogni
					// `refreshWaitContexts` scandivano tutte le card del run.
					if (typeof event.toolCallId === 'string') this.toolEntries.delete(event.toolCallId);
					this.backgroundJobs = observeSessionJobs(this.backgroundJobs, entry.toolName, entry.args, entry.result?.details);
					this.scheduleRefreshWaitContexts();
					this.publishRemoteEntry(entry);
				}
				if (
					entry &&
					(entry.toolName === 'edit' || entry.toolName === 'write') &&
					entry.result?.isError !== true
				) {
					this.scheduleGitStatusRefresh();
				}
				if (entry?.toolName === 'ask' && this.streamAsk?.toolCallId === event.toolCallId) {
					this.clearStreamAsk();
				}
				// Un'altra finestra puo' aver abbassato la sottoscrizione condivisa
				// mentre il task girava: si riafferma e si rilegge lo snapshot.
				const endedToolName =
					entry?.toolName ?? (typeof event.toolName === 'string' ? event.toolName : undefined);
				this.noteVolatileTool(endedToolName, entry?.args);
				// Una bash con `nohup`/`&` che non finisce in `backgroundJobs`
				// lascia un servizio vivo: il processo non va sostituito per 4x.
				if (
					endedToolName === 'bash' &&
					bashLeavesBackgroundJob(entry?.args) &&
					!this.hasActiveBackgroundJob()
				) {
					this.volatileProcess = true;
				}
				if (endedToolName === 'task') this.ensureSubagentSubscription('task concluso');
				if (!this.isStreaming) {
					const hasRunning = Array.from(this.toolEntries.values()).some((t) => t.running);
					if (!hasRunning) {
						this.agentState = this.resolveSettledState();
					}
				}
				return;
			}

			case 'agent_start':
				this.pendingCompletion = null;
				this.releasePromptFeedback();
				if (this.isAborting) return;
				// Un run nuovo: lo Stop precedente e' chiuso davvero.
				this.abortedRun = false;
				// R-MI-73: istantanea dei file sporchi all'inizio del turno.
				this.openTurn();
				this.invalidateContextReport();
				if (this.turnStartedAt === null) this.turnStartedAt = Date.now();
				this.suggestions.invalidate();
				this.settle = settleOnAgentStart(this.settle);
				this.stopSettlePoll();
				this.headsUp = null;
				this.isStreaming = true;
				this.markWorking();
				this.noteGoalAttemptStart();
				return;

			case 'agent_end': {
				this.flushPendingToolUpdates();
				// `abortedRun` copre l'`agent_end` tardivo: dopo lo Stop la rete a
				// 2,5 s spegne `isAborting`, e il turno chiuso un istante dopo
				// sarebbe stato contato come concluso (analisi post-turno,
				// heads-up, notifica, tentativo dell'obiettivo).
				const wasAborting = this.isAborting || this.abortedRun;
				this.endAborting();
				// `isTerminal: false` significa che la sessione riprendera' solo se non e' stato
				// richiesto un abort. Eccezione: una fine che aspetta solo un job in background
				// e' un turno concluso, se omp dira' poi quando la sessione e' quieta.
				const backgroundYield = isBackgroundYield(this.settle, event);
				if (event.isTerminal === false && !wasAborting && !backgroundYield) {
					this.scheduleRunWatch();
					return;
				}
				this.settle = settleOnYield(this.settle);
				// Lavoro asincrono ancora in volo: la chat visibile deve ricevere i
				// progressi dei subagenti anche se un altro consumatore li ha spenti.
				if (backgroundYield) this.ensureSubagentSubscription('lavoro in background');
				this.clearStreamAsk();
				this.liveBuild.clear();
				this.isStreaming = false;
				this.turnStartedAt = null;
				this.setLocalCompacting(false);
				this.assistantEntry = null;
				this.activeAssistantId = null;
				this.abortedRun = false;
				this.runEndSeq += 1;
				this.agentState = this.resolveSettledState();
				if (!wasAborting && this.sessionId) {
					const at = Date.now();
					this.pendingCompletion = { sessionId: this.sessionId, id: `${at}:${this.runEndSeq}`, at };
					if (this.settle.settled) this.captureCompletion();
				} else {
					this.pendingCompletion = null;
				}
				this.releaseIdleWaiters();
				this.noteGoalAttemptEnd(wasAborting);
				void this.reconcile();
				this.captureAssistantActivity();
				this.flushGitStatusRefresh();
				if (!wasAborting) this.captureHeadsUp();
				if (!this.pendingUi && !wasAborting) {
					this.suggestions.notifyTurnEnd();
				}
				if (this.backgroundPending) this.scheduleSettlePoll();
				else this.flushRebuildAfterRun();
				// R-MI-73: un turno fermato dall'utente resta lavoro del turno,
				// quindi si committa lo stesso; `abortedRun` distingue i due casi.
				this.closeTurn(wasAborting ? 'stop' : 'normal');
				return;
			}

			// omp 18.8+: la sessione e' quieta, nulla la risveglera'. E' qui, non
			// su `agent_end`, che il lavoro e' davvero finito.
			case 'session_settled': {
				this.flushPendingToolUpdates();
				this.isStreaming = false;
				this.setLocalCompacting(false);
				this.settle = settleOnSessionSettled();
				this.onSettled();
				this.flushRebuildAfterRun();
				return;
			}

			// omp 18.8+: esito di un `prompt`. Porta la quiete al momento dello
			// yield e, in caso di errore del provider, il messaggio pulito.
			case 'prompt_result': {
				const wasSettled = this.settle.settled;
				const failure = promptResultError(event);
				if (failure) this.pendingCompletion = null;
				this.settle = settleOnPromptResult(this.settle, event);
				if (!wasSettled && this.settle.settled) this.onSettled();
				// La quota ha gia' la sua riga nel vassoio con le azioni di recupero.
				if (failure && !(this.blockedQuotaState && !this.blockedQuotaState.dismissed)) {
					this.pushNotice('error', this.promptFailureText(failure), 'provider');
				}
				return;
			}
			case 'turn_start':
				if (this.isAborting) return;
				// Un run contiene piu' giri di tool: turn_end spegne lo streaming,
				// ma agent_start non viene ripetuto prima del giro successivo.
				this.releasePromptFeedback();
				this.isStreaming = true;
				if (this.turnStartedAt === null) this.turnStartedAt = Date.now();
				this.suggestions.invalidate();
				this.markWorking();
				return;
			case 'turn_end':
				this.liveBuild.clear();
				this.flushPendingToolUpdates();
				this.isStreaming = false;
				this.turnStartedAt = null;
				this.setLocalCompacting(false);
				this.assistantEntry = null;
				this.activeAssistantId = null;
				this.agentState = this.settle.running ? 'working' : this.resolveSettledState();
				this.scheduleRunWatch();
				void this.reconcile();
				this.captureAssistantActivity();
				this.scheduleGitStatusRefresh();
				return;

			case 'notice': {
				const text = typeof event.message === 'string' ? event.message : '';
				if (!text) return;
				const level = this.noticeLevel(event.level);
				// Gli avvisi dei device xd:// (es. i tool MCP montati) arrivano all'avvio:
				// nel transcript toglierebbero l'hero di una chat vuota. L'annuncio del
				// mount e' rumore e si scarta; un problema va nell'etichetta del composer.
				if (event.source === 'xdev') {
					if (level !== 'info') this.flashNotice(level, text);
					return;
				}
				// Avviso di rilocalizzazione sessione da omp: forza get_state immediato e sopprime il notice inglese grezzo.
				// La stessa sorgente con livello `error` segnala una scrittura fallita, non un cambio di file.
				if (event.source === 'session-persistence') {
					if (level === 'warning') this.relocationNotified = true;
					void this.refreshState()
						.then(() => { this.relocationNotified = false; })
						.catch(() => {});
					return;
				}
				const prewalkNotice = parsePrewalkNotice(event.source, event.level, text);
				if (prewalkNotice) {
					const waiter = this.prewalkConfirmation;
					this.prewalk = reducePrewalkNotice(this.prewalk, prewalkNotice);
					if (prewalkNotice.kind === 'armed') this.prewalkRestarting = false;
					if (prewalkNotice.kind === 'error') {
						waiter?.reject(new Error(prewalkNotice.message));
					} else if (
						(prewalkNotice.kind === 'armed' && waiter?.expected === 'armed') ||
						(prewalkNotice.kind === 'disarmed' && waiter?.expected === 'off')
					) {
						waiter?.resolve();
					}
					// Armo e disarmo sono stato, non racconto: li mostrano la voce della
					// riga di stato e la scheda. Nel transcript comparivano due volte.
					if (prewalkNotice.kind === 'armed' || prewalkNotice.kind === 'disarmed') return;
					if (prewalkNotice.kind === 'error') {
						// Con un'operazione in attesa l'errore lo mostra chi l'ha chiesta.
						if (!waiter) this.reportPrewalkError(prewalkNotice.message);
						return;
					}
					if (prewalkNotice.kind === 'handedOff') this.resetHandedOffOverlay();
				}
				this.pushNotice(level, text, typeof event.source === 'string' ? event.source : undefined);
				if (level === 'error') {
					const hasRunningTools = Array.from(this.toolEntries.values()).some((t) => t.running);
					if (!hasRunningTools && !this.assistantEntry) {
						this.isStreaming = false;
						this.turnStartedAt = null;
						this.agentState = this.resolveSettledState();
					}
				}
				return;
			}

			case 'irc_message': {
				const message = this.asMessage(event.message);
				if (message) {
					const normalized: AgentMessage = {
						...message,
						role: message.role || 'custom'
					};
					const entry = this.classifiedEntry(normalized);
					if (entry) {
						this.push(entry);
					}
				}
				return;
			}

			case 'command_output': {
				const output =
					typeof event.text === 'string'
						? event.text
						: typeof event.output === 'string'
							? event.output
							: typeof event.message === 'string'
								? event.message
								: '';
				if (output && this.compactCapture) {
					this.compactCapture.push(output);
					if (/Tokens:\s*\d|failed:/.test(output)) this.modeCompaction?.finish();
					return;
				}
				if (output && this.capturingContextReport && isContextReportText(output)) {
					this.contextReportCapture = output;
					return;
				}
				// Esito di «Ripeti» chiesto da Studio (`/prewalk restart`): lo stato lo
				// mostra la scheda; «reset» vuol dire che non c'e' nulla da armare.
				if (output && /^Prewalk (?:restarted|reset):/.test(output)) {
					if (output.startsWith('Prewalk reset:')) {
						if (this.prewalkConfirmation) this.prewalkConfirmation.reject(new Error(output));
						else this.reportPrewalkError(output);
					}
					return;
				}
				// La riga in chat c'e' gia' (VSUB-029).
				if (/^Dispatched background tan \S+$/.test(output)) return;
				// Come gli esiti dei comandi di Studio: etichetta sopra il composer,
				// non voce del transcript.
				if (output) this.flashNotice('info', output);
				return;
			}

			case 'auto_compaction_start':
				this.setLocalCompacting(true);
				this.push({ id: this.nextEntryId++, kind: 'compaction', message: messages.ui_ts_session_compattazione_del_contesto_in_corso_845b(), running: true, startedAt: Date.now() });
				return;

			case 'auto_compaction_end': {
				this.setLocalCompacting(false);
				// Come `manual_compaction_end`: una compattazione interrotta o
				// fallita non si racconta come riuscita. La voce «in corso»
				// sparisce e l'errore (se c'e' un testo) va negli avvisi. Un
				// campo vuoto non e' un errore: `errorMessage: ''` arriva anche
				// sugli esiti riusciti.
				const failureText =
					typeof event.errorMessage === 'string' && event.errorMessage !== ''
						? event.errorMessage
						: typeof event.error === 'string' && event.error !== ''
							? event.error
							: null;
				const failed = event.aborted === true || Boolean(event.error) || failureText !== null;
				if (!failed) {
					this.promptCacheContextChanged = true;
					this.cacheWarmingLast = null;
					this.invalidateContextReport();
				}
				const last = this.lastOfKind('compaction');
				if (last?.running) {
					if (failed) {
						const idx = this.entries.indexOf(last);
						if (idx !== -1) this.entries.splice(idx, 1);
					} else {
						last.running = false;
						last.message = messages.l10n_agent_compacted();
					}
				}
				if (failed && !event.aborted && failureText !== null) {
					this.pushNotice('error', messages.l10n_agent_compaction_failed({ error: failureText }), 'studio');
				}
				if (!this.isStreaming) {
					this.agentState = this.resolveSettledState();
				}
				void this.reconcile();
				this.refreshAfterCompaction();
				void this.refreshCost();
				return;
			}

			// omp 18.13.3+: compattazione manuale partita fuori da Studio
			// (`ctx.compact()` di un'estensione, `/compact` di un altro client).
			case 'manual_compaction_start': {
				if (this.ownCompaction) return;
				this.setLocalCompacting(true);
				if (!this.lastOfKind('compaction')?.running) {
					this.push({ id: this.nextEntryId++, kind: 'compaction', message: messages.ui_ts_session_compattazione_del_contesto_in_corso_845b(), running: true, startedAt: Date.now() });
				}
				return;
			}

			case 'manual_compaction_end': {
				if (this.ownCompaction) {
					this.ownCompactionResult = (event.result as CompactResult | undefined) ?? null;
					const own = this.modeCompaction;
					if (own) {
						own.end = event as CompactionEnd;
						// Il testo con i token arriva subito dopo; un annullamento non ne ha.
						if (event.aborted) own.finish();
						else window.setTimeout(own.finish, 500);
					}
					return;
				}
				this.setLocalCompacting(false);
				const last = this.lastOfKind('compaction');
				const result = event.result as CompactResult | undefined;
				if (last?.running) {
					if (result && !event.aborted) {
						this.applyCompactResult(last, result);
					} else {
						const idx = this.entries.indexOf(last);
						if (idx !== -1) this.entries.splice(idx, 1);
					}
				}
				if (result && !event.aborted) {
					this.promptCacheContextChanged = true;
					this.cacheWarmingLast = null;
					this.invalidateContextReport();
				} else if (event.skipped) {
					this.flashNotice('info', messages.ui_ts_session_nessun_contenuto_da_compattare_la_sessione_e_322e());
				} else if (!event.aborted && typeof event.errorMessage === 'string') {
					this.pushNotice(
						'error',
						messages.l10n_agent_compaction_failed({ error: event.errorMessage }),
						'studio'
					);
				}
				if (!this.isStreaming) {
					this.agentState = this.resolveSettledState();
				}
				void this.reconcile();
				this.refreshAfterCompaction();
				void this.refreshCost();
				return;
			}

			case 'auto_retry_start':
				this.push({
					id: this.nextEntryId++,
					kind: 'retry',
					message: this.retryText(event, messages.ui_ts_session_nuovo_tentativo_in_corso_7c38())
				});
				return;

			case 'auto_retry_end':
				if (event.success === false) {
					const failureReason =
						typeof event.finalError === 'string'
							? event.finalError
							: typeof event.errorMessage === 'string'
								? event.errorMessage
								: messages.ui_ts_session_tentativi_automatici_di_chiamata_al_modello_esauriti_0155();
					this.checkAndSetQuotaBlocked(failureReason, true);
				} else if (event.success === true && this.blockedQuotaState) {
					this.blockedQuotaState = null;
				}
				return;

			case 'retry_fallback_applied':
			case 'retry_fallback_succeeded':
				this.push({
					id: this.nextEntryId++,
					kind: 'retry',
					message: this.retryText(event, messages.ui_ts_session_modello_di_riserva_applicato_c194())
				});
				return;

			case 'ttsr_triggered': {
				// omp manda le regole intere (`Rule[]`): alla riga serve solo il nome.
				const rules = (Array.isArray(event.rules) ? event.rules : [])
					.map((rule: { name?: unknown } | null) => rule?.name)
					.filter((name): name is string => typeof name === 'string' && name !== '');
				if (rules.length > 0) this.push({ id: this.nextEntryId++, kind: 'ttsr', rules });
				return;
			}

			case 'todo_updated':
				if (Array.isArray(event.phases)) {
					this.lastTodoRevision = ++this.stateRevision;
					this.replaceTodos(event.phases);
				}
				return;

			case 'todo_reminder':
				if (typeof event.attempt === 'number' && typeof event.maxAttempts === 'number') {
					this.todoReminder = { attempt: event.attempt, max: event.maxAttempts };
				}
				// Il promemoria e' piatto; anche sui vecchi motori recuperiamo le fasi.
				void this.reconcile();
				return;

			case 'todo_auto_clear':
				this.lastTodoRevision = ++this.stateRevision;
				this.replaceTodos([]);
				return;

			case 'model_changed':
				// Cambio modello: lo snapshot partito prima non deve sovrascrivere lo stato Fast nuovo.
				this.lastFastRevision = ++this.stateRevision;
				this.fastModeActive = false;
				this.fastModeSupported = null;
				if (event.model && typeof event.model === 'object') {
					this.model = event.model;
					if (!this.prewalkRestarting && isPrewalkHandOff(this.prewalk, event.model)) {
						this.prewalk = handOffPrewalk(this.prewalk, event.model);
						this.resetHandedOffOverlay();
					} else if (this.prewalk.state === 'handedOff') {
						this.prewalk = { ...this.prewalk, handedOffTo: event.model.name ?? event.model.id };
					}
					// fastModeActive e slowModeSupported dipendono dal modello attivo
					void this.refreshState().catch((error) => console.warn('Aggiornamento stato modello:', error));
				} else {
					// omp 18.4.10 emette solo il tipo; il notice switched conferma
					// il passaggio. get_state distingue anche un cambio manuale.
					void this.refreshState().then(() => {
						if (!this.prewalkRestarting && isPrewalkHandOff(this.prewalk, this.model)) {
							this.prewalk = handOffPrewalk(this.prewalk, this.model ?? undefined);
							this.resetHandedOffOverlay();
						} else if (this.prewalk.state === 'handedOff' && this.model) {
							this.prewalk = { ...this.prewalk, handedOffTo: this.model.name ?? this.model.id };
						}
					}).catch((error) => console.warn('Aggiornamento modello prewalk:', error));
				}
				return;

			case 'thinking_level_changed':
				this.promptCacheContextChanged = true;
				this.cacheWarmingLast = null;
				this.invalidateContextReport();
				if (typeof event.thinkingLevel === 'string') this.thinkingLevel = event.thinkingLevel;
				return;

			case 'config_update':
			case 'session_info_update':
				this.invalidateContextReport();
				void this.reconcile();
				return;

			case 'loop_updated': {
				// Il loop nativo e' un frame live (fuori dal filtro sessioni):
				// una risposta `get_state` piu' vecchia non deve riportarlo indietro.
				this.lastLoopRevision = ++this.stateRevision;
				this.applyNativeLoop('loop' in event ? (event.loop ?? null) : null, 'event');
				return;
			}

			case 'paused_changed':
				this.applyPaused(event.paused === true);
				return;

			case 'goal_updated': {
				this.lastGoalRevision = ++this.stateRevision;
				if (event.state !== undefined) {
					this.goal = event.state ?? null;
				} else if (event.goal !== undefined) {
					if (event.goal === null) {
						this.goal = null;
					} else {
						this.goal = {
							enabled: event.goal.status === 'active',
							mode: event.goal.status === 'dropped' ? 'exiting' : 'active',
							goal: event.goal
						};
					}
				}
				this.syncGoalTracking();
				return;
			}

			case 'cache_warming_start': {
				const phase = (event.phase as CacheWarmingPhase) ?? 'idle';
				const provider = typeof event.provider === 'string' ? event.provider : '';
				const model = typeof event.model === 'string' ? event.model : '';
				this.cacheWarmingInFlight = {
					phase,
					provider,
					model,
					since: Date.now()
				};
				return;
			}

			case 'cache_warming_end': {
				this.cacheWarmingInFlight = null;
				const outcome = event.outcome;
				if (outcome !== 'hit' && outcome !== 'miss' && outcome !== 'error' && outcome !== 'aborted') return;
				const phase = event.phase as CacheWarmingPhase | undefined;
				const provider = typeof event.provider === 'string' ? event.provider : undefined;
				const model = typeof event.model === 'string' ? event.model : undefined;
				const usage = event.usage as MessageUsage | undefined;
				const rawCost = (usage?.cost as { total?: number } | undefined)?.total ?? (typeof usage?.cost === 'number' ? usage.cost : undefined);
				const warmingStopReason = typeof event.warmingStopReason === 'string' ? event.warmingStopReason : undefined;
				this.cacheWarmingLast = {
					outcome,
					phase,
					provider,
					model,
					usage,
					cost: typeof rawCost === 'number' && Number.isFinite(rawCost) ? rawCost : undefined,
					warmingStopReason,
					at: Date.now()
				};
				return;
			}

			case 'available_commands_update':
				if (Array.isArray(event.commands)) this.availableCommands = event.commands;
				return;

			// `queue_update` e' uno snapshot che sostituisce lo stato precedente:
			// omp lo emette coalescendo i cambiamenti, quindi non serve confronto.
			case 'queue_update':
				this.applyQueuedMessages({ steering: event.steering ?? [], followUp: event.followUp ?? [] });
				return;

			case 'subagent_lifecycle':
			case 'subagent_progress':
				this.applySubagent(event);
				return;

			case 'extension_ui_request':
				this.applyUiRequest(event);
				return;

			case 'extension_error': {
				const path =
					typeof event.extensionPath === 'string'
						? event.extensionPath
						: messages.l10n_agent_notice_source_extension();
				const detail = typeof event.error === 'string' ? event.error : messages.ui_ts_session_errore_non_descritto_567a();
				this.pushNotice('warning', `${path}: ${detail}`, messages.l10n_agent_notice_source_extension());
				return;
			}

			case 'studio_error': {
				this.flushPendingToolUpdates();
				this.flushRefreshWaitContexts();
				this.stopDictationCapture();
				this.clearStreamAsk();
				this.liveBuild.clear();
				const msg = typeof event.message === 'string' ? event.message : messages.ui_ts_session_errore_del_trasporto_rpc_b9d7();
				this.endAborting();
				this.isStreaming = false;
				this.turnStartedAt = null;
				this.setLocalCompacting(false);
				if (this.assistantEntry) {
					if (!this.assistantEntry.stopReason) {
						this.assistantEntry.stopReason = 'error';
					}
					this.assistantEntry = null;
				}
				this.activeAssistantId = null;
				for (const entry of this.toolEntries.values()) {
					if (entry.running) {
						entry.running = false;
						entry.endedAt = Date.now();
						if (!entry.result) {
							entry.result = { isError: true, content: [{ type: 'text', text: msg }] };
						}
					}
				}
				// Il trasporto e' caduto: nessun `session_settled` arrivera' da questo canale.
				this.stopSettlePoll();
				this.settle = { ...this.settle, settled: true, running: false };
				// R-MI-73: un errore del provider o di omp lascia il working
				// tree a meta', quindi non si committa.
				this.closeTurn('error');
				this.agentState = this.pendingUi ? 'attention' : 'idle';
				this.pushNotice('error', msg);
				void this.reconcile();
				return;
			}

			case 'error':
			case 'agent_error': {
				this.flushPendingToolUpdates();
				this.flushRefreshWaitContexts();
				this.clearStreamAsk();
				this.liveBuild.clear();
				const msg =
					typeof event.error === 'string'
						? event.error
						: typeof event.message === 'string'
							? event.message
							: messages.ui_ts_session_errore_durante_l_esecuzione_di_omp_ac74();
				this.endAborting();
				this.isStreaming = false;
				this.turnStartedAt = null;
				this.setLocalCompacting(false);
				if (this.assistantEntry) {
					if (!this.assistantEntry.stopReason) {
						this.assistantEntry.stopReason = 'error';
					}
					this.assistantEntry = null;
				}
				this.activeAssistantId = null;
				for (const entry of this.toolEntries.values()) {
					if (entry.running) {
						entry.running = false;
						entry.endedAt = Date.now();
						if (!entry.result) {
							entry.result = { isError: true, content: [{ type: 'text', text: msg }] };
						}
					}
				}
				this.checkAndSetQuotaBlocked(msg, false);
				const failedProvider = typeof event.provider === 'string' ? event.provider : this.model?.provider;
				if (failedProvider) {
					// Senza identita' dell'account non deduciamo un logout globale.
					void import('#lib/stores/modelSettings.svelte.ts').then(({ modelSettingsStore }) =>
						modelSettingsStore.checkProviderAuthentication(failedProvider)
					).catch(() => {});
				}
				// Come per `isStreaming`: per Studio il run e' finito. Se omp
				// continua davvero, `agent_start`/`get_state` lo riaccendono.
				if (this.settle.running) this.settle = { ...this.settle, running: false };
				// R-MI-73: stesso esito dell'errore di trasporto.
				this.closeTurn('error');
				this.agentState = this.resolveSettledState();
				this.pushNotice('error', msg);
				void this.reconcile();
				return;
			}

			case 'studio_exit': {
				this.flushPendingToolUpdates();
				this.flushRefreshWaitContexts();
				this.clearPrewalkState();
				const code = typeof event.code === 'number' ? event.code : null;
				const stderr = Array.isArray(event.stderr)
					? event.stderr.filter((line): line is string => typeof line === 'string')
					: [];
				const requestedResume = this.requestedResume;
				const resumeMissing =
					requestedResume !== null && isMissingSessionError(stderr, requestedResume);
				this.endAborting();
				this.isStreaming = false;
				this.turnStartedAt = null;
				this.setLocalCompacting(false);
				this.activeAssistantId = null;
				this.assistantEntry = null;
				this.clearStreamAsk();
				this.liveBuild.clear();
				this.clearQueueState();
				this.resetProcessScopedState();
				this.exited = true;
				this.isReady = false;
				const exitWaiters = this.readyWaiters;
				this.readyWaiters = [];
				for (const w of exitWaiters) w(false);
				this.isAttached = false;
				this.isAttaching = false;
				this.wakeAwaitingReady = false;
				this.settleAttachWaiters(false);
				this.attachGeneration++;
				this.attachEventQueue = [];
				// Il processo che aspettava la risposta non c'e' piu': la voce sul
				// bus va chiusa, o la Companion e il prossimo insediamento la
				// riaprirebbero come domanda fantasma.
				this.clearPendingUi();
				// R-MI-73: processo uscito a meta' turno, il working tree non e'
				// finito: nessun commit.
				this.closeTurn('exit');
				this.agentState = 'idle';

				for (const entry of this.toolEntries.values()) {
					if (entry.running) {
						entry.running = false;
						entry.endedAt = Date.now();
						if (!entry.result) {
							entry.result = {
								isError: true,
								content: [{ type: 'text', text: messages.l10n_agent_tool_process_ended() }]
							};
						}
					}
				}

				for (let i = 0; i < this.subagents.length; i++) {
					const sub = this.subagents[i];
					if (sub.status === 'running' || sub.status === 'pending') {
						this.subagents[i] = { ...sub, status: 'failed' };
					}
				}

				this.client.markExited();
				// Il processo non c'e' piu': chi aspetta il turno non lo vedra' finire.
				this.failIdleWaiters();
				if (this.seededPrompt) {
					this.clearSeed();
				}

				this.returnHeldPrompts();
				if (this.pendingStartupPrompts.length > 0) {
					this.dropStartupPrompts('processo terminato');
					this.pushNotice('error', messages.ui_ts_session_prompt_non_inviato_la_sessione_omp_e_f327());
				}
				if (resumeMissing) {
					this.requestedResume = null;
					this.recoveredResume = requestedResume;
					void this.recoverMissingResume();
					return;
				}
				const unavailableResumeModel =
					requestedResume !== null ? parseUnavailableResumeModel(stderr) : null;
				if (unavailableResumeModel && requestedResume !== null && !this.resumeFallbackAttempted) {
					this.resumeFallbackAttempted = true;
					this.unavailableResumeModel = unavailableResumeModel;
					this.requestedResume = null;
					void this.recoverUnavailableModelResume(requestedResume, unavailableResumeModel, stderr);
					return;
				}
				if (unavailableResumeModel) {
					this.requestedResume = null;
					this.unavailableResumeModel = null;
					this.resumedFallbackModel = null;
					this.push({
						id: this.nextEntryId++,
						kind: 'notice',
						level: 'error',
						message:
							messages.ui_ts_session_modello_non_disponibile_errore({
								model: unavailableResumeModel
							}),
						detail: stderr.slice(-12),
						offerTerminal: true,
						action: {
							label: messages.ui_ts_session_scegli_modello(),
							run: () => {
								modelSettingsStore.openForSelection(async (chosenSelector) => {
									const { base } = splitModelSelector(chosenSelector, modelSettingsStore.knownSelectors);
									await this.open(requestedResume, { modelOverride: base });
								});
							}
						}
					});
					return;
				}

				this.requestedResume = null;
				if (event.movedTo) {
					// Chiusura voluta: la chat prosegue altrove, non e' un guasto.
					this.movedRpcId = event.rpcId ?? null;
					const machine = event.movedTo === linkStore.status.machineId ? LOCAL_MACHINE : event.movedTo;
					this.pushNotice('info', messages.session_moved_to({ machine: machineName(machine) }));
					return;
				}
				this.push({
					id: this.nextEntryId++,
					kind: 'notice',
					level: code === 0 ? 'info' : 'error',
					message:
						code === 0
							? messages.ui_ts_session_la_sessione_omp_e_terminata_58c0()
							: messages.ui_ts_session_la_sessione_omp_e_terminata_codice_value1_5c24({ value1: code ?? 'sconosciuto' }),
					detail: stderr.slice(-12),
					offerTerminal: code !== 0
				});
				return;
			}

			default:
				return;
		}
	}
	private async recoverMissingResume() {
		const opening = this.opening;
		if (opening) {
			try {
				await opening;
			} catch {
				// L'errore utile e' gia' nello stderr del processo terminato.
			}
		}
		try {
			await this.open();
		} catch (error) {
			this.recoveredResume = null;
			this.pushNotice(
				'error',
				messages.l10n_agent_new_chat_not_started({ error: this.reason(error) }),
				undefined,
				true
			);
		}
	}

	private async recoverUnavailableModelResume(sessionId: string, failedModel: string, stderr: string[]) {
		const opening = this.opening;
		if (opening) {
			try {
				await opening;
			} catch {
				// L'errore utile e' gia' nello stderr del processo terminato.
			}
		}
		let defaultModel: string | null = null;
		try {
			// Il modello di ripiego e' il `default` della macchina che esegue la sessione.
			await modelSettingsStore.ensureMachineModels(this.machineId);
			const raw = modelSettingsStore.configFor(this.machineId, this.cwd)?.modelRoles?.default;
			if (raw) {
				const base = splitModelSelector(raw, modelSettingsStore.knownSelectorsFor(this.machineId)).base.trim();
				if (base && base !== failedModel) {
					defaultModel = base;
				}
			}
		} catch (error) {
			console.warn('Risoluzione modello di default non riuscita:', error);
		}

		if (defaultModel) {
			this.resumedFallbackModel = defaultModel;
			try {
				await this.open(sessionId, { modelOverride: defaultModel });
				return;
			} catch (error) {
				console.warn('Tentativo di riapertura con modello default fallito:', error);
			}
		}

		// Se nessun modello di default o il retry fallisce, mostra l'avviso di errore con l'azione per scegliere il modello
		this.unavailableResumeModel = null;
		this.resumedFallbackModel = null;
		this.push({
			id: this.nextEntryId++,
			kind: 'notice',
			level: 'error',
			message:
				messages.ui_ts_session_modello_non_disponibile_errore({
					model: failedModel
				}),
			detail: stderr.slice(-12),
			offerTerminal: true,
			action: {
				label: messages.ui_ts_session_scegli_modello(),
				run: () => {
					modelSettingsStore.openForSelection(async (chosenSelector) => {
						const { base } = splitModelSelector(chosenSelector, modelSettingsStore.knownSelectors);
						await this.open(sessionId, { modelOverride: base });
					});
				}
			}
		});
	}

	private asMessage(value: AgentMessage | string | undefined): AgentMessage | null {
		return value && typeof value === 'object' ? value : null;
	}

	/**
	 * Traduce un messaggio di sistema di `omp` nella entry che la timeline sa
	 * disegnare. Unico punto di verita': live e replay storico devono produrre
	 * la stessa cosa, altrimenti riprendere una sessione cambia quello che vedi.
	 */
	private classifiedEntry(message: AgentMessage, live = true): TranscriptEntry | null {
		const dedupKey = noticeDedupKey({
			role: message.role,
			customType: message.customType,
			timestamp: message.timestamp
		});
		if (dedupKey && this.renderedCustomKeys.has(dedupKey)) {
			return null;
		}

		const skillPrompt = skillPromptText(message);
		if (skillPrompt !== null) {
			if (dedupKey) this.renderedCustomKeys.add(dedupKey);
			const pending = live ? this.optimisticUser : null;
			if (pending) {
				this.optimisticUser = null;
				pending.messageTs = message.timestamp;
				pending.attribution = message.attribution;
				return null;
			}
			return {
				id: this.nextEntryId++,
				kind: 'user',
				content: skillPrompt,
				images: imagesOf(message.content),
				attribution: message.attribution,
				origin: live ? this.machineId : undefined,
				messageTs: message.timestamp
			};
		}

		if (message.customType === 'background-tan-dispatch' && message.display !== false) {
			if (dedupKey) this.renderedCustomKeys.add(dedupKey);
			const details = message.details as { agentId?: unknown } | undefined;
			const agentId = typeof details?.agentId === 'string' ? details.agentId : null;
			if (agentId) return this.parallelWorkEntry(agentId, textOf(message.content));
		}

		const text = textOf(message.content);
		const classified = classifySystemMessage({
			role: message.role,
			customType: message.customType,
			display: message.display,
			details: message.details,
			text
		});

		if (!classified) {
			return null;
		}

		if (dedupKey) {
			this.renderedCustomKeys.add(dedupKey);
		}

		switch (classified.kind) {
			case 'subagent-result': {
				if (live) {
					if (message.customType === 'tan-result') this.markStoppedTans(classified.jobs);
					this.reconcileSubagentsFromJobs(classified.jobs);
				}
				this.backgroundJobs = finishSessionJobs(this.backgroundJobs, classified.jobs);
				this.scheduleRefreshWaitContexts();
				return {
					id: this.nextEntryId++,
					kind: 'subagent-result',
					jobs: classified.jobs,
					at: message.timestamp
				};
			}

			case 'irc': {
				return {
					id: this.nextEntryId++,
					kind: 'irc',
					direction: classified.direction,
					peer: classified.peer,
					body: classified.body,
					replyTo: classified.replyTo
				};
			}

			case 'chip': {
				return {
					id: this.nextEntryId++,
					kind: 'system-chip',
					customType: classified.customType,
					title: classified.title,
					body: classified.body,
					internal: false
				};
			}

			case 'hidden': {
				return {
					id: this.nextEntryId++,
					kind: 'system-chip',
					customType: classified.customType,
					title: classified.title,
					body: classified.body,
					internal: true
				};
			}

			case 'todo-reminder': {
				if (typeof classified.attempt === 'number' && typeof classified.maxAttempts === 'number') {
					this.todoReminder = { attempt: classified.attempt, max: classified.maxAttempts };
				}
				return null;
			}
		}
	}

	/** Riga di un lavoro parallelo, una sola volta. */
	private parallelWorkEntry(agentId: string, work: string): ParallelWorkEntry | null {
		if (this.parallelRows.has(agentId)) return null;
		this.parallelRows.add(agentId);
		return { id: this.nextEntryId++, kind: 'parallel-work', agentId, work: stripEditorContext(work).trim() };
	}

	/** Un `/tan` fermato dall'utente arriva da omp come riuscito: lo stato vero e' quello gia' visto qui. */
	private markStoppedTans(jobs: JobResult[]) {
		for (const job of jobs) {
			if (!this.subagents.some((sub) => sub.id === job.agentId && sub.status === 'aborted')) continue;
			job.statusKind = 'aborted';
			job.raw = 'interrupted by user';
		}
	}

	/**
	 * Riconcilia lo stato dei subagenti nello store `subagents` con gli esiti
	 * arrivati nei job asincroni. Se il risultato arriva dopo la fine del turno,
	 * i conteggi di SubagentBar altrimenti resterebbero fermi a `running`.
	 */
	private reconcileSubagentsFromJobs(jobs: JobResult[]) {
		for (const job of jobs) {
			if (job.jobType !== 'task' && !job.agentId && !job.envelope) continue;
			const env = job.envelope;
			const key = job.agentId ?? env?.id;
			if (!key) continue;

			const effectiveKind =
				job.statusKind && job.statusKind !== 'unknown'
					? job.statusKind
					: env?.statusKind;
			const mappedStatus: AgentProgress['status'] | undefined =
				effectiveKind === 'completed'
					? 'completed'
					: effectiveKind === 'failed'
						? 'failed'
						: effectiveKind === 'aborted'
							? 'aborted'
							: effectiveKind === 'running'
								? 'running'
								: undefined;

			const existing = this.subagents.findIndex(
				(candidate) =>
					candidate.id === key ||
					(Boolean(job.jobId) && candidate.jobId === job.jobId)
			);
			this.subagentTouchSeq.set(key, ++this.subagentEventSeq);
			if (existing === -1) {
				const entry: AgentProgress = {
					id: key,
					jobId: job.jobId && job.jobId !== 'unknown' ? job.jobId : undefined,
					agent: env?.agent,
					status: mappedStatus ?? 'completed'
				};
				if (typeof job.durationMs === 'number') {
					entry.durationMs = job.durationMs;
				}
				this.subagents.push(entry);
			} else {
				const current = this.subagents[existing];
				this.subagents[existing] = {
					...current,
					id: current.id ?? key,
					jobId: job.jobId && job.jobId !== 'unknown' ? job.jobId : current.jobId,
					agent: current.agent ?? env?.agent,
					status: mappedStatus ?? current.status,
					durationMs: typeof job.durationMs === 'number' ? job.durationMs : current.durationMs
				};
			}
		}
	}

	private replaceTodos(phases: TodoPhase[]) {
		this.todoPhases = phases;
		if (this.todoReminder && !phases.some((phase) =>
			phase.tasks.some((task) => task.status === 'pending' || task.status === 'in_progress')
		)) this.todoReminder = null;
	}

	private noticeLevel(level: unknown): 'info' | 'warning' | 'error' {
		if (level === 'error') return 'error';
		if (level === 'warn' || level === 'warning') return 'warning';
		return 'info';
	}

	private retryText(event: AgentSessionEvent, fallback: string): string {
		const reason = event.reason ?? event.message ?? event.error;
		return typeof reason === 'string' && reason ? reason : fallback;
	}

	private resolveSettledState(): AgentSurfaceState {
		if (this.pendingUi) return 'attention';
		if (this.blockedQuotaState && !this.blockedQuotaState.dismissed) return 'attention';
		if (this.inferredAttention) return 'attention';
		// Turno ceduto ma lavoro ancora in volo: per la tessera e per le
		// notifiche l'agente non ha finito. `finished` arriva con la quiete.
		if (this.backgroundPending) return 'working';
		return 'idle';
	}

	/** Il lavoro in background e' finito: lo stato torna quello di un turno concluso. */
	private onSettled() {
		this.stopSettlePoll();
		this.deltaBatcher.flush();
		this.isStreaming = false;
		this.setLocalCompacting(false);
		if (this.agentState === 'working') this.agentState = this.resolveSettledState();
		this.captureCompletion();
		this.flushRebuildAfterRun();
	}

	private captureCompletion(): void {
		const completion = this.pendingCompletion;
		if (!completion || completion.sessionId !== this.sessionId || !this.settle.settled) return;
		this.pendingCompletion = null;
		// Un abort o un errore prima della risposta non sono un risultato da leggere.
		for (let index = this.entries.length - 1; index >= 0; index--) {
			const answer = this.entries[index];
			if (answer.kind === 'user') return;
			if (answer.kind !== 'assistant') continue;
			if (answer.stopReason === 'error' || answer.stopReason === 'aborted') return;
			if (!answer.blocks.some((block) => block.type === 'text' && block.text.trim())) continue;
			sessionCompletions.complete(completion.sessionId, completion.id, completion.at);
			return;
		}
	}

	/**
	 * Rete di sicurezza per un `session_settled` perso (processo riavviato a
	 * meta', frame scartato): finche' si aspetta il background, `get_state` ogni
	 * tanto riporta `isSettled`. Un timer solo, mai sovrapposto.
	 */
	private scheduleSettlePoll() {
		if (this.settlePollTimer !== null || this.exited) return;
		this.settlePollTimer = setTimeout(() => {
			this.settlePollTimer = null;
			if (!this.backgroundPending || this.exited || !this.isReady) return;
			void this.reconcile().finally(() => {
				if (this.backgroundPending) this.scheduleSettlePoll();
			});
		}, SETTLE_POLL_MS);
	}

	private stopSettlePoll() {
		if (this.settlePollTimer === null) return;
		clearTimeout(this.settlePollTimer);
		this.settlePollTimer = null;
	}

	/**
	 * Rispecchia i flag reattivi solo quando cambiano: il record si aggiorna a
	 * ogni delta e scriverlo in una `$state` riaccenderebbe il cancello della
	 * coda a ogni token.
	 */
	private applyRunActivity(next: RunActivity) {
		this.runActivity = next;
		if (this.awaitingRun !== next.awaitingRun) this.awaitingRun = next.awaitingRun;
		if (this.isRetrying !== next.retrying) this.isRetrying = next.retrying;
		if (next.awaitingRun) this.armAwaitingRunTimer();
		else {
			if (this.awaitingRunTimer !== null) {
				clearTimeout(this.awaitingRunTimer);
				this.awaitingRunTimer = null;
			}
			// Il run e' partito (o il prompt e' caduto): il controllo ha detto la sua.
			if (this.originCheck?.done) this.originCheck = null;
		}
	}

	/**
	 * La destinazione ha cominciato: le prese in carico ancora appese non
	 * dicono piu' nulla, il transcript (o la riga di lavoro) basta. Si ritirano
	 * qui, non alla fine del turno, perche' altrimenti coprirebbero il composer
	 * per tutta la durata del lavoro.
	 */
	private releasePromptFeedback(): void {
		this.activitySeq += 1;
		if (this.pendingPromptFeedback.size === 0) return;
		for (const id of this.pendingPromptFeedback) {
			// Se l'ammissione non e' ancora arrivata la riga resta in attesa: la
			// ritira l'ack che segue, cosi' un errore non va perso.
			if (machineFeedback.settlePrompt(id) !== 'waiting') this.pendingPromptFeedback.delete(id);
		}
	}

	/** Rete di sicurezza: un prompt ammesso che non avvia mai un run non blocca la coda per sempre. */
	private armAwaitingRunTimer() {
		if (this.awaitingRunTimer !== null) return;
		this.awaitingRunTimer = setTimeout(() => {
			this.awaitingRunTimer = null;
			if (!this.runActivity.awaitingRun) return;
			// La compattazione prima del prompt ha il suo stato: si aspetta ancora.
			if (this.isCompacting || !awaitingRunExpired(this.runActivity, Date.now())) {
				this.armAwaitingRunTimer();
				return;
			}
			this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
		}, AWAITING_RUN_TIMEOUT_MS);
	}

	/**
	 * omp senza quiete: se il run resta «vivo» senza eventi, `get_state` dopo
	 * `RUN_STALE_MS` decide (vedi `applyState`). Con la quiete serve a nulla:
	 * `session_settled` e `isSettled` chiudono gia' il run.
	 */
	private scheduleRunWatch() {
		if (this.settle.aware || this.runWatchTimer !== null || this.exited) return;
		this.runWatchTimer = setTimeout(() => {
			this.runWatchTimer = null;
			if (!this.settle.running || this.isStreaming || this.exited || !this.isReady) return;
			if (this.quietForMs() < RUN_STALE_MS) {
				this.scheduleRunWatch();
				return;
			}
			void this.reconcile().finally(() => {
				if (this.settle.running && !this.isStreaming) this.scheduleRunWatch();
			});
		}, RUN_STALE_MS);
	}

	private stopRunWatch() {
		if (this.runWatchTimer === null) return;
		clearTimeout(this.runWatchTimer);
		this.runWatchTimer = null;
	}

	private setLocalCompacting(compacting: boolean): void {
		this.isCompacting = compacting;
		this.lastCompactionRevision = ++this.stateRevision;
	}

	/** Quiete e voci delle estensioni appartengono al processo omp, non alla chat. */
	private resetProcessScopedState() {
		this.lastPauseRevision = ++this.stateRevision;
		this.paused = false;
		this.pauseSupported = false;
		this.clearNativeLoop();
		this.extensionStatus = {};
		this.extensionWidgets = {};
		this.stopSettlePoll();
		this.stopRunWatch();
		this.settle = { ...INITIAL_SETTLE };
		this.subagents = [];
		this.subagentTouchSeq.clear();
		this.subagentRefresh = null;
		this.subagentRefreshQueued = false;
		this.appliedSubagentSubscription = null;
		this.clearSubagentSubscriptionRetry();
		this.discardPendingToolUpdates();
		this.backgroundJobs = [];
		this.applyRunActivity(runActivityReset(this.runActivity, Date.now()));
		this.lastLocalHandoffRevision = ++this.stateRevision;
		this.handoffLocalSupported = false;
		this.localHandoffBusy = false;
		this.resetFastModeState();
		this.dictationAvailable = null;
		this.returnHeldPrompts();
		this.stopDictationCapture();
	}

	/** Invalida lo stato Fast quando il processo o la sessione cambiano. */
	private resetFastModeState(): void {
		this.lastFastRevision = ++this.stateRevision;
		this.fastModeEnabled = false;
		this.fastModeActive = false;
		this.fastModeSupported = null;
	}

	/** Messaggio d'errore di un `prompt_result`: provider, modello, HTTP e se si puo' riprovare. */
	private promptFailureText(failure: NonNullable<ReturnType<typeof promptResultError>>): string {
		const source = [failure.provider, failure.model].filter(Boolean).join(' · ');
		const http = failure.httpStatus !== undefined ? ` (HTTP ${failure.httpStatus})` : '';
		const head = source
			? messages.chat_v2_prompt_error_with_source({ source: `${source}${http}` })
			: messages.chat_v2_prompt_error({ http });
		const tail = failure.retryable ? messages.chat_v2_prompt_error_retryable() : '';
		return [`${head} ${failure.message}`, tail].filter(Boolean).join(' ');
	}

	/**
	 * Registra un'attenzione dedotta post-turno quando l'agente pone una domanda
	 * o attende conferma senza aver invocato il tool ask.
	 */
	setInferredAttention(question: string, suggestions: string[]) {
		this.inferredAttention = { question, suggestions };
		if (!this.isStreaming && !this.pendingUi) {
			this.agentState = 'attention';
		}
	}

	/**
	 * Azzera l'attenzione dedotta quando l'utente risponde o invia un nuovo prompt.
	 */
	clearInferredAttention() {
		if (this.inferredAttention) {
			this.inferredAttention = null;
			if (!this.isStreaming) {
				this.agentState = this.resolveSettledState();
			}
		}
	}

	private checkAndSetQuotaBlocked(rawError: string, force = false) {
		const currentModel = this.model;
		const provider = currentModel?.provider || '';
		const modelId = currentModel?.id || '';
		// Quote, ruoli e catalogo della macchina che esegue la sessione (R-MI-06).
		const machineQuota = quotaStoreFor(this.machineId);
		const qInfo = computeQuotaInfo(provider, modelId, undefined, machineQuota);
		const classification = classifyFailureReason(rawError, qInfo.status);

		// Se non e' un esaurimento effettivo di quota/crediti e non e' forzato
		// (ad esempio dal completamento dei tentativi automatici auto_retry_end),
		// non bloccare la quota del progetto: un semplice errore di esecuzione
		// o tool non deve congelare la coda ne' mostrare il banner di cambio modello.
		if (!force && classification.kind !== 'quota_exhausted') {
			return;
		}

		const recovery = recommendRecoveryModel({
			failedProvider: provider,
			failedModelId: modelId,
			config: modelSettingsStore.configFor(this.machineId, this.cwd),
			catalog: modelSettingsStore.catalogFor(this.machineId),
			knownSelectors: modelSettingsStore.knownSelectorsFor(this.machineId),
			checkQuota: (p, m) => computeQuotaInfo(p, m, undefined, machineQuota).status
		});

		this.blockedQuotaState = {
			id: `quota-blocked-${Date.now()}`,
			reasonKind: classification.kind,
			title: classification.title,
			message: classification.summary,
			rawError,
			failedProvider: provider,
			failedModelId: modelId,
			failedSelector: provider && modelId ? `${provider}/${modelId}` : modelId,
			timestamp: Date.now(),
			dismissed: false,
			suggestedModel: recovery.primary,
			availableRecoveryModels: recovery.all
		};

		this.agentState = 'attention';
	}

	private applyAssistantEvent(event: AgentSessionEvent) {
		if (!this.isStreaming || this.isAborting) return;
		const inner = event.assistantMessageEvent;
		if (!inner) return;
		const wireIndex = inner.contentIndex ?? 0;
		if (inner.type === 'toolcall_start' || inner.type === 'toolcall_delta' || inner.type === 'toolcall_end') {
			this.liveBuild.event(this.sessionId, inner);
			this.applyAskToolDelta(inner);
			return;
		}

		// I `*_end` portano il testo autorevole: rimpiazzano il blocco e sanano
		// ogni delta perso. Se il tool ha gia' chiuso la bolla, il blocco apre
		// il segmento successivo invece di cadere.
		if (inner.type === 'text_end' && typeof inner.content === 'string') {
			this.setBlock(this.localBlockIndex(wireIndex), { type: 'text', text: inner.content });
			return;
		}
		if (inner.type === 'thinking_end' && typeof inner.content === 'string') {
			this.setBlock(this.localBlockIndex(wireIndex), { type: 'thinking', text: inner.content });
			return;
		}
		if (inner.type === 'image_end' && typeof inner.content === 'string') {
			this.setBlock(this.localBlockIndex(wireIndex), {
				type: 'image',
				data: inner.content,
				mimeType: inner.mimeType ?? 'image/png'
			});
			return;
		}
	}

	private clearStreamAsk() {
		this.streamAsk = null;
		this.askTracker.reset();
	}

	private rejectUnsupportedAskForm(id: string): void {
		this.clearStreamAsk();
		void this.client.respondUi({ type: 'extension_ui_response', id, cancelled: true });
		this.pushNotice(
			'warning',
			messages.chat_v2_ask_form_unsupported(),
			messages.l10n_agent_notice_source_questions()
		);
	}

	private applyAskToolDelta(inner: NonNullable<AgentSessionEvent['assistantMessageEvent']>) {
		const index = inner.contentIndex ?? 0;
		const call = inner.toolCall ?? (Array.isArray(inner.partial?.content)
			? inner.partial.content[index]
			: undefined);
		if (inner.type === 'toolcall_start') {
			if (this.askTracker.start(index, call)) this.streamAsk = this.askTracker.current;
			return;
		}
		if (inner.type === 'toolcall_end') {
			if (this.askTracker.end(index, call)) {
				this.streamAsk = this.askTracker.current;
			}
			return;
		}
		if (this.askTracker.delta(index, inner.delta ?? '', call)) this.streamAsk = this.askTracker.current;
	}

	private applyDelta(event: AgentSessionEvent) {
		if (!this.isStreaming || this.isAborting) return;
		const kind = event.kind ?? 'text';
		const delta = typeof event.delta === 'string' ? event.delta : '';
		const index = typeof event.contentIndex === 'number' ? event.contentIndex : 0;
		// Il backend ricompone anche i `toolcall_delta` in `studio_delta`: senza
		// questo ramo l'anteprima di `ask` restava vuota fino a `toolcall_end`.
		// Non apre una bolla: la card arriva da `tool_execution_start`.
		if (kind === 'toolcall') {
			this.liveBuild.delta(this.sessionId, index, delta);
			if (this.askTracker.delta(index, delta)) this.streamAsk = this.askTracker.current;
			return;
		}
		if (kind !== 'text' && kind !== 'thinking') return;
		this.deltaBatcher.push(kind, index, delta);
	}

	private applyBufferedDelta(kind: string, wireIndex: number, delta: string) {
		if (!this.isStreaming || this.isAborting) return;
		if (kind !== 'text' && kind !== 'thinking') return;
		const index = this.localBlockIndex(wireIndex);
		const entry = this.assistantEntry;
		if (!entry) return;
		const existing = entry.blocks[index];
		if (existing && existing.type === kind) {
			existing.text += delta;
		} else {
			this.setBlock(index, { type: kind, text: delta });
		}
		if (!entry.hasContent && (delta.length > 0 || kind !== 'text')) {
			entry.hasContent = true;
		}
		if (!entry.hasResponseContent && kind === 'text') {
			const currentText = existing && existing.type === 'text' ? existing.text : delta;
			if (currentText.trim().length > 0) {
				entry.hasResponseContent = true;
			}
		}
		if (this.remoteChatListeners.size > 0) {
			const isRich = remoteStore.status.relayFeatures?.includes('chat_rich');
			if (kind === 'text' || (kind === 'thinking' && isRich)) {
				this.emitRemoteChat({
					kind: 'delta',
					messageId: remoteMessageId(entry),
					text: delta,
					block: kind as 'text' | 'thinking',
					index,
					offset: existing?.type === kind ? existing.text.length - delta.length : 0
				});
			}
		}
	}
	/**
	 * Indice locale del segmento aperto. Va chiamato quando il blocco si
	 * scrive davvero: apre la bolla se un tool l'ha chiusa, e fa ripartire
	 * gli indici da zero solo per quella bolla.
	 */
	private localBlockIndex(wireIndex: number): number {
		const entry = this.ensureAssistant();
		if (this.segmentFor !== entry.id) {
			this.segmentWireIndex.clear();
			this.segmentFor = entry.id;
		}
		const known = this.segmentWireIndex.get(wireIndex);
		if (known !== undefined) return known;
		const local = this.segmentWireIndex.size;
		this.segmentWireIndex.set(wireIndex, local);
		return local;
	}

	private ensureAssistant(): AssistantEntry {
		if (this.assistantEntry) return this.assistantEntry;
		this.assistantEntry = this.push({
			id: this.nextEntryId++,
			kind: 'assistant',
			blocks: [],
			hasContent: false,
			hasResponseContent: false,
			messageTs: this.liveAssistantTs
		}) as AssistantEntry;
		this.activeAssistantId = this.assistantEntry.id;
		return this.assistantEntry;
	}

	private setBlock(index: number, block: Block) {
		const entry = this.ensureAssistant();
		while (entry.blocks.length < index) entry.blocks.push({ type: 'text', text: '' });
		entry.blocks[index] = block;
		if (!entry.hasContent) {
			if (block.type !== 'text' || block.text.length > 0) {
				entry.hasContent = true;
			}
		}
		if (!entry.hasResponseContent) {
			if (block.type === 'image' || (block.type === 'text' && block.text.trim().length > 0)) {
				entry.hasResponseContent = true;
			}
		}
	}

	private applySubagent(event: AgentSessionEvent) {
		const payload = event.payload;
		if (!payload) return;
		// `sessionFile` e `parentToolCallId` stanno alla radice del payload, non
		// dentro `progress`: prendere solo `progress` li perdeva, e senza
		// `sessionFile` il cassetto del subagent non sa cosa leggere.
		const base: Partial<AgentProgress> = {
			index: payload.index,
			id: payload.id,
			agent: payload.agent,
			agentSource: payload.agentSource,
			description: payload.description,
			sessionFile: payload.sessionFile,
			parentToolCallId: payload.parentToolCallId
		};
		// `task` e `assignment` stanno alla radice del payload, non in `progress`.
		if (typeof payload.task === 'string') base.task = payload.task;
		if (typeof payload.assignment === 'string') base.assignment = payload.assignment;
		const progress: AgentProgress = payload.progress
			? { ...base, ...payload.progress }
			: {
					...base,
					status:
						payload.status === 'started'
							? 'running'
							: payload.status === 'completed' || payload.status === 'failed' || payload.status === 'aborted'
								? payload.status
								: 'pending'
				};
		const key = progress.id ?? payload.id;
		if (!key) return;
		this.subagentTouchSeq.set(key, ++this.subagentEventSeq);
		// Il primo evento porta solo il nome: la riga aspetta il testo del lavoro.
		if (progress.agent === TAN_AGENT && progress.status === 'running' && progress.task && !this.parallelRows.has(key)) {
			this.deltaBatcher.flush();
			const row = this.parallelWorkEntry(key, progress.task);
			if (row) this.push(row);
		}
		const existing = this.subagents.findIndex((candidate) => candidate.id === key);
		if (existing === -1) this.subagents.push({ ...progress, id: key });
		// `retryState` assente nel progress vuol dire retry concluso: il merge per
		// spread lo lascerebbe appeso, quindi si prende dal progress quando c'e'.
		else {
			const current = this.subagents[existing];
			// PERF-020: si muta l'oggetto reattivo gia' in `subagents` e si
			// toccano solo i campi cambiati; niente nuova istanza da proxare.
			const target = current as unknown as Record<string, unknown>;
			for (const field of Object.keys(progress) as (keyof AgentProgress)[]) {
				if (field === 'id' || field === 'retryState') continue;
				const value = progress[field];
				if (target[field as string] === value) continue;
				target[field as string] = value;
			}
			const retryState = payload.progress ? progress.retryState : current.retryState;
			if (current.retryState !== retryState) current.retryState = retryState;
			if (current.id !== key) current.id = key;
		}
		this.scheduleRefreshWaitContexts();

		if (progress.status === 'completed' || progress.status === 'failed' || progress.status === 'aborted') {
			void this.refreshSubagentCost();
		}
	}

	/** PERF-020: un frame di progresso aggiorna al piu' una volta le card `wait`. */
	private scheduleRefreshWaitContexts(): void {
		if (this.waitContextsRefreshQueued) return;
		this.waitContextsRefreshQueued = true;
		queueMicrotask(() => {
			if (!this.waitContextsRefreshQueued) return;
			this.waitContextsRefreshQueued = false;
			this.refreshWaitContexts();
		});
	}

	/** Scarica subito un refresh `wait` in attesa prima di chiudere o fermare una card. */
	private flushRefreshWaitContexts(): void {
		if (!this.waitContextsRefreshQueued) return;
		this.waitContextsRefreshQueued = false;
		this.refreshWaitContexts();
	}

	/**
	 * Aggiorna solo le identita gia presenti nell'attesa, sostituendo le sole
	 * voci mutate; a fine chiamata il contesto resta congelato.
	 */
	private refreshWaitContexts() {
		for (const id of this.liveWaits) {
			const entry = this.toolEntries.get(id);
			if (!entry || !entry.running || !entry.waitContext) {
				this.liveWaits.delete(id);
				continue;
			}
			const { subagents, jobs } = entry.waitContext;
			for (let i = 0; i < (subagents?.length ?? 0); i++) {
				const previous = subagents![i];
				const current = this.subagents.find((candidate) => candidate.id === previous.id);
				if (!current) continue;
				const next = waitProgressSnapshot(previous, current);
				if (next !== previous) subagents![i] = next;
			}
			for (let i = 0; i < (jobs?.length ?? 0); i++) {
				const current = this.backgroundJobs.find((candidate) => candidate.id === jobs![i].id);
				if (current && !sameShallow(jobs![i], current)) jobs![i] = { ...current };
			}
		}
	}

	/**
	 * Le `extension_ui_request` arrivano dal filo: i campi si restringono uno
	 * per uno. Non tutte sono domande — `setWidget` arriva da sola e non
	 * vuole risposta.
	 */
	private applyUiRequest(event: AgentSessionEvent) {
		const id = typeof event.id === 'string' ? event.id : null;
		const method = typeof event.method === 'string' ? event.method : '';
		if (!id || !method) return;
		const title = typeof event.title === 'string' ? event.title : undefined;
		const text = typeof event.message === 'string' ? event.message : undefined;

		if (method === 'cancel') {
			const target = typeof event.targetId === 'string' ? event.targetId : null;
			// Revisione del Piano ritirata da omp (turno interrotto): via la scheda.
			if (target && this.plan.closeReview(target)) {
				this.settleAttention();
				return;
			}
			if (!target || this.pendingUi?.requestId === target) {
				const cancelId = target ?? this.pendingUi?.requestId;
				if (cancelId && promptBus.hasPending(cancelId)) {
					// La cancellazione viene da omp: rimandargliela sarebbe un'eco.
					void promptBus.cancelRequest(cancelId, undefined, true);
				}
				this.clearPendingUi();
				if (event.answeredElsewhere !== true) {
					this.pushNotice(
						'info',
						messages.chat_v2_ask_withdrawn(),
						messages.l10n_agent_notice_source_questions()
					);
				}
			}
			return;
		}
		if (method === 'notify') {
			const body = text ?? title;
			// omp manda il livello in `notifyType`; `level` resta per i frame vecchi.
			if (body)
				this.pushNotice(
					this.noticeLevel(event.notifyType ?? event.level),
					body,
					messages.l10n_agent_notice_source_extension()
				);
			return;
		}
		// Le chiavi riservate di Studio portano stato strutturato (JSON) per la
		// GUI: si intercettano prima del ramo generico, cosi' non compaiono mai
		// come voce di stato o widget dell'estensione.
		if (method === 'setStatus' && event.statusKey === PLAN_STATUS_KEY) {
			// Lo stato del Piano arriva su una chiave sua: non e' testo per la riga di stato.
			this.plan.applyStatus(event.statusText);
			return;
		}
		if (method === 'setStatus' && event.statusKey === STUDIO_GOAL_STATUS_KEY) {
			// Risposta dell'estensione `studio-goal`: dati per l'intervista, non uno stato da mostrare.
			this.applyStudioGoalStatus(typeof event.statusText === 'string' ? event.statusText : undefined);
			return;
		}
		if (method === 'setStatus' && event.statusKey === LOOP_STATUS_KEY) {
			this.applyLoopStatus(event.statusText);
			return;
		}
		if (method === 'setStatus' || method === 'setWidget') {
			const next = reduceExtensionUi(
				{ status: this.extensionStatus, widgets: this.extensionWidgets },
				event
			);
			if (next) {
				this.extensionStatus = next.status;
				this.extensionWidgets = next.widgets;
			}
			return;
		}
		// `setTitle` e' il titolo del terminale (omp in RPC lo sopprime se non c'e'
		// PI_RPC_EMIT_TITLE=1): non e' il nome della sessione, che Studio genera
		// e salva da se'. Usarlo come titolo della scheda lo sovrascriverebbe con
		// testi di stato da terminale. Lo si ignora di proposito.
		if (method === 'setTitle') return;
		if (method === 'open_url') {
			// Il campo `launchUrl` esiste proprio per questo: quando c'e', e'
			// l'indirizzo da aprire davvero. L'evento arriva da un'estensione
			// dell'agente, quindi il protocollo va verificato prima di aprirlo.
			const target = typeof event.launchUrl === 'string' ? event.launchUrl : typeof event.url === 'string' ? event.url : null;
			if (target === null) return;
			if (!isAllowedExternalUrl(target)) {
				this.pushNotice(
					'warning',
					messages.l10n_agent_open_blocked({ target }),
					messages.l10n_agent_notice_source_extension()
				);
				return;
			}
			void openExternalUrl(target);
			return;
		}
		// `form` nativo di omp: arriva solo se `studio-ask.ts` non si e' caricata
		// (omp aggiornato sotto uno Studio che non lo conosce ancora). La GUI non
		// ha il parser canonico per disegnarlo: ignorarlo lasciava l'anteprima
		// «sta preparando le domande» appesa e l'agente fermo in attesa.
		if (method === 'form') {
			this.rejectUnsupportedAskForm(id);
			return;
		}
		if (ANSWERABLE_UI_METHODS[method] !== true) return;

		// Revisione del Piano: `editor` con titolo `studio-plan-review:`. Non e'
		// una domanda generica: la decide la scheda di approvazione.
		if (method === 'editor') {
			const review = parsePlanReviewRequest(title, event.prefill);
			if (review) {
				this.plan.openReview(id, review);
				this.agentState = 'attention';
				return;
			}
			const formRequest = parseAskFormRequest(title, event.prefill);
			if (formRequest) {
				// Lo stesso frame puo' arrivare due volte (replay dell'hub piu'
				// diretta): il modulo gia' aperto per quell'id non si registra
				// di nuovo sul bus.
				if (this.pendingUi?.requestId === id) return;
				if (formRequest.reopened) {
					if (!this.askEntry(formRequest.toolCallId)) {
						this.push(this.reopenedAskEntry({ toolCallId: formRequest.toolCallId, args: { html: formRequest.html } }));
					}
					this.activateFormUi(id, formRequest);
					return;
				}
				const runningAsk = Array.from(this.toolEntries.values())
					.reverse()
					.find((t) => t.running && t.toolName === 'ask');

				// Identità diversa con tool ask attivo: rifiuto esplicito anti-spoofing
				if (runningAsk && runningAsk.toolCallId !== formRequest.toolCallId) {
					void this.client.respondUi({
						type: 'extension_ui_response',
						id,
						cancelled: true
					});
					this.pushNotice(
						'warning',
						messages.l10n_agent_reply_not_sent({
							error: messages.l10n_agent_reply_resource_not_allowed()
						})
					);
					return;
				}

				// Il modulo si apre sempre, anche se la sua tool call non e' (ancora)
				// nota: chi si aggancia a domanda gia' posta non riceve
				// `tool_execution_start`, e omp nega lo storico finche' il turno
				// aspetta proprio questa risposta. Attendere una conferma era uno
				// stallo: agente fermo e chat su «sta pensando» (ASK-035).
				this.activateFormUi(id, formRequest, runningAsk ?? this.askEntry(formRequest.toolCallId));
				return;
			}
			// Titolo del modulo ask ma busta illeggibile (blocco che questa
			// versione non conosce): mai l'editor JSON grezzo al suo posto.
			// L'estensione rifiuta gia' il modulo; qui si annulla per sicurezza.
			if (typeof title === 'string' && title.startsWith(ASK_FORM_TITLE_PREFIX)) {
				this.rejectUnsupportedAskForm(id);
				return;
			}
		}

		if (method === 'ask') {
			const questions: AskQuestion[] = Array.isArray(event.questions)
				? (event.questions as AskDialogQuestion[]).map((q, idx) => ({
						id: typeof q.id === 'string' && q.id ? q.id : `q${idx + 1}`,
						question: typeof q.question === 'string' ? q.question : '',
						header: typeof q.header === 'string' ? q.header : undefined,
						options: Array.isArray(q.options)
							? q.options.map((opt) => ({
									label: typeof opt.label === 'string' ? opt.label : String(opt),
									description: typeof opt.description === 'string' ? opt.description : undefined,
									preview: typeof opt.preview === 'string' ? opt.preview : undefined
								}))
							: [],
						multi: q.multi === true,
						recommended: typeof q.recommended === 'number' ? q.recommended : undefined
					}))
				: [];

			const runningAsk = Array.from(this.toolEntries.values())
				.reverse()
				.find((t) => t.running && t.toolName === 'ask');

			this.pendingUi = {
				kind: 'ask',
				requestId: id,
				toolCallId: runningAsk?.toolCallId ?? this.streamAsk?.toolCallId ?? undefined,
				method: 'ask',
				title: questions[0]?.question ?? '',
				message: undefined,
				options: questions[0]?.options.map((o) => o.label) ?? [],
				optionDetails: questions[0]?.options.map((o) => ({ description: o.description })) ?? [],
				deadline: typeof event.timeout === 'number' ? Date.now() + event.timeout : undefined,
				questions,
				questionIndex: 0,
				totalQuestions: questions.length
			};
			this.agentState = 'attention';
			// La scheda vera sostituisce l'anteprima: senza azzerarla qui, se
			// `tool_execution_end` non la riconosce (id assente o diverso)
			// riappare dopo la risposta e resta fino a fine run.
			this.clearStreamAsk();

			promptBus.registerRequest({
				requestId: id,
				projectId: this.projectKey,
				laneId: this.laneId ?? 'main',
				laneLabel: this.promptLaneLabel(),
				sessionId: this.sessionId,
				toolCallId: runningAsk?.toolCallId,
				owner: this.promptOwner(),
				kind: 'ask',
				method: 'ask',
				title: this.pendingUi.title,
				message: this.pendingUi.message,
				options: this.pendingUi.options,
				optionDetails: this.pendingUi.optionDetails,
				deadline: this.pendingUi.deadline,
				questions,
				questionIndex: 0,
				totalQuestions: questions.length,
				responder: async (answer) => {
					return this.handlePromptAnswer(id, answer);
				}
			});
			return;
		}

		const options = Array.isArray(event.options)
			? event.options.filter((option): option is string => typeof option === 'string')
			: [];
		const optionDetails = Array.isArray(event.optionDetails)
			? event.optionDetails.map((detail) => ({
					description:
						detail && typeof detail === 'object' && 'description' in detail && typeof detail.description === 'string'
							? detail.description
							: undefined
				}))
			: [];

		this.pendingUi = {
			kind: 'ask',
			requestId: id,
			toolCallId: undefined,
			method: method === 'confirm' || method === 'input' || method === 'editor' ? method : 'select',
			title: title ?? '',
			message: text,
			options,
			optionDetails,
			placeholder: typeof event.placeholder === 'string' ? event.placeholder : undefined,
			prefill: typeof event.prefill === 'string' ? event.prefill : undefined,
			deadline: typeof event.timeout === 'number' ? Date.now() + event.timeout : undefined
		};
		this.agentState = 'attention';

		promptBus.registerRequest({
			requestId: id,
			projectId: this.projectKey,
			laneId: this.laneId ?? 'main',
			laneLabel: this.promptLaneLabel(),
			sessionId: this.sessionId,
			owner: this.promptOwner(),
			kind: 'ask',
			method: this.pendingUi.method,
			title: this.pendingUi.title,
			message: this.pendingUi.message,
			options: this.pendingUi.options,
			optionDetails: this.pendingUi.optionDetails,
			placeholder: this.pendingUi.placeholder,
			prefill: this.pendingUi.prefill,
			deadline: this.pendingUi.deadline,
			responder: async (answer) => {
				return this.handlePromptAnswer(id, answer);
			}
		});
	}

	private activateFormUi(id: string, formRequest: AskFormRequest, runningAsk?: ToolEntry): void {
		const toolCallId = formRequest.toolCallId;
		const saved = this.rebindDraft;
		this.rebindDraft = null;
		const initialDraft = (saved?.id === id && saved.toolCallId === toolCallId ? saved.draft : undefined)
			?? formRequest.draft ?? createAskFormDraft(formRequest);

		this.pendingUi = {
			kind: 'ask',
			requestId: id,
			toolCallId,
			method: 'form',
			title: formRequest.title || (typeof runningAsk?.args?.title === 'string' ? runningAsk.args.title : '') || messages.chat_v2_ask_agent_question(),
			message: undefined,
			options: [],
			optionDetails: [],
			// Il modulo non ha una scadenza: ask.timeout 0 e l'invio resta esplicito.
			deadline: undefined,
			form: formRequest,
			formDraft: initialDraft
		};
		this.agentState = 'attention';
		this.clearStreamAsk();

		promptBus.registerRequest({
			requestId: id,
			projectId: this.projectKey,
			laneId: this.laneId ?? 'main',
			laneLabel: this.promptLaneLabel(),
			sessionId: this.sessionId,
			toolCallId,
			owner: this.promptOwner(),
			kind: 'ask',
			method: 'form',
			title: this.pendingUi.title,
			message: this.pendingUi.message,
			options: [],
			optionDetails: [],
			deadline: this.pendingUi.deadline,
			form: formRequest,
			formDraft: initialDraft,
			responder: async (answer) => {
				return this.handlePromptAnswer(id, answer);
			}
		});
	}

	/**
	 * Bozza del wizard della domanda aperta (risposte, passo corrente). Sta
	 * qui e non nella card perche' la card ridotta nel vassoio viene smontata:
	 * un solo slot, legato alla richiesta e alla sua forma (domande note o no).
	 */
	private askDraft: { requestId: string; variant: string; value: unknown } | null = null;

	askWizardDraft<T>(requestId: string, variant: string, create: () => T): T {
		const current = this.askDraft;
		if (current && current.requestId === requestId && current.variant === variant) return current.value as T;
		const value = create();
		this.askDraft = { requestId, variant, value };
		return value;
	}

	private rebindDraft: { id: string; toolCallId: string; draft: AskFormDraft } | null = null;

	private clearPendingUi(rebind = false) {
		const reqId = this.pendingUi?.requestId;
		if (!rebind) this.rebindDraft = null;
		if (rebind && reqId && promptBus.hasPending(reqId)) {
			// L'hub puo' ripetere la stessa domanda dopo una ripresa fuori dalla coda.
			// Non marcare il suo id come chiuso: la prima risposta deve ancora arrivare.
			const draft = promptBus.getFormDraft(reqId) ?? this.pendingUi?.formDraft;
			const toolCallId = this.pendingUi?.toolCallId;
			this.rebindDraft = draft && toolCallId ? { id: reqId, toolCallId, draft } : null;
			promptBus.detachForRebind(reqId);
		}
		this.pendingUi = null;
		this.askDraft = null;
		if (this.agentState === 'attention') this.agentState = this.isStreaming ? 'working' : 'idle';
		if (!rebind && reqId && promptBus.hasPending(reqId)) {
			// Chiusura locale: il bus non deve richiamare il responder, che
			// risponderebbe `cancelled` a omp per una richiesta gia' chiusa.
			void promptBus.cancelRequest(reqId, undefined, true);
		}
	}

	/** Identita' del processo omp corrente per le voci del bus delle domande. */
	private promptOwner(): string | null {
		const id = this.client.id;
		return id === null ? null : `rpc:${id}`;
	}

	/** Stesso nome della barra dei rami (RAM-003): nel Companion non deve mai cambiare. */
	private promptLaneLabel(): string {
		const project = projectStore.projects.find((project) => project.id === this.projectKey) ?? null;
		return laneLabelFor(project, this.laneId ?? 'main', this.machineId);
	}

	/**
	 * Passa a `working` solo se non c'e' una domanda aperta. Gli eventi del
	 * ciclo di vita (`tool_execution_start` di `ask`, `agent_start`,
	 * `turn_start`) possono arrivare dopo la richiesta interattiva, perche'
	 * omp scrive `extension_ui_request` per conto suo mentre gli altri eventi
	 * passano dallo stream dell'agent-loop: senza questa guardia lo stato
	 * tornerebbe "in esecuzione" mentre l'agente aspetta l'utente, spegnendo
	 * l'anello di attenzione nella barra progetti e l'allerta sull'icona.
	 */
	private markWorking() {
		if (this.pendingUi || this.plan.review) return;
		this.inferredAttention = null;
		this.blockedQuotaState = null;
		this.agentState = 'working';
	}

	private wasAnsweredElsewhere(error: unknown, requestId: string): boolean {
		if (!(error instanceof Error) || !('code' in error) ||
			(error.code !== 'ui_already_answered' && error.code !== 'ui_request_closed')) return false;
		if (this.pendingUi?.requestId === requestId) this.clearPendingUi();
		if (promptBus.hasPending(requestId)) void promptBus.cancelRequest(requestId, undefined, true);
		this.pushNotice('info', error.message, messages.l10n_agent_notice_source_questions());
		return true;
	}

	/**
	 * Invia una risposta e conferma lo stato solo se l'invio riesce. Su errore
	 * la richiesta torna all'utente cosi' com'era: perderla lascerebbe
	 * l'agente in attesa di qualcosa che non arrivera' mai.
	 */
	private async respond(
		pending: PendingUiRequest,
		answer: AskAnswerPayload
	): Promise<boolean> {
		const previousState = this.agentState;
		this.pendingUi = null;
		if (this.agentState === 'attention') this.agentState = this.isStreaming ? 'working' : 'idle';

		try {
			await this.client.respondUi(
				'cancelled' in answer
					? {
							type: 'extension_ui_response',
							id: pending.requestId,
							cancelled: true,
							...(answer.timedOut ? { timedOut: true } : {})
						}
					: 'answers' in answer
						? {
								type: 'extension_ui_response',
								id: pending.requestId,
								answers: answer.answers
							}
						: 'confirmed' in answer
							? {
									type: 'extension_ui_response',
									id: pending.requestId,
									confirmed: answer.confirmed
								}
							: {
									type: 'extension_ui_response',
									id: pending.requestId,
									value: answer.value
								}
			);
			trackAnswer(
				pending.requestId,
				!('cancelled' in answer) ? 'answered' : answer.timedOut ? 'timeout' : 'dismissed'
			);
			if (promptBus.hasPending(pending.requestId)) {
				if ('cancelled' in answer) {
					void promptBus.cancelRequest(pending.requestId, undefined, true);
				} else {
					void promptBus.resolveRequest(pending.requestId, answer as PromptAnswer, undefined, true);
				}
			}
			return true;
		} catch (error) {
			if (this.wasAnsweredElsewhere(error, pending.requestId)) return false;
			this.pendingUi = pending;
			this.agentState = previousState;
			this.pushNotice('error', messages.l10n_agent_reply_not_sent({ error: this.reason(error) }));
			return false;
		}
	}

	async submitAskAnswers(
		answers: AskDialogAnswer[],
		imageSteers: { message: string; images: ImageContent[] }[] = []
	): Promise<void> {
		if (answers.length === 0) {
			await this.cancelPendingUi();
			return;
		}
		const pending = this.pendingUi;
		if (!pending) return;
		const ok = await this.respond(pending, { answers });
		if (!ok) {
			throw new Error(messages.l10n_agent_reply_resource_not_allowed());
		}
		for (let index = 0; index < imageSteers.length; index++) {
			try {
				// Non passa da prompt(): una domanda successiva puo' essere gia'
				// arrivata e quel percorso la annullerebbe per inviare il messaggio.
				await this.client.send({ type: 'steer', ...imageSteers[index] });
			} catch {
				// La risposta e' partita: conserva gli allegati non accettati nel
				// composer, anziche' perderli con lo smontaggio della scheda.
				this.restoreQueueToComposer(
					imageSteers.slice(index).map(({ message, images }) => ({ text: message, images }))
				);
				this.pushNotice('warning', messages.ask_images_send_failed());
				break;
			}
		}
	}

	async answerSelect(value: string): Promise<void> {
		const pending = this.pendingUi;
		if (!pending) return;
		const ok = await this.respond(pending, { value });
		if (!ok) {
			throw new Error(messages.l10n_agent_reply_resource_not_allowed());
		}
	}

	async answerConfirm(confirmed: boolean): Promise<void> {
		const pending = this.pendingUi;
		if (!pending) return;
		const ok = await this.respond(pending, { confirmed });
		if (!ok) {
			throw new Error(messages.l10n_agent_reply_resource_not_allowed());
		}
	}
	async cancelPendingUi(timedOut = false): Promise<boolean> {
		const pending = this.pendingUi;
		if (!pending) return true;
		return this.respond(pending, { cancelled: true, timedOut });
	}

	private async respondFormSubmission(
		pending: PendingUiRequest,
		submission: AskFormSubmission
	): Promise<boolean> {
		if (pending.method !== 'form') return false;

		// 0. Verifica stato media del draft autorevole: se immagini in preparazione o con errori, blocca e conserva
		const authoritativeDraft = promptBus.getFormDraft(pending.requestId) ?? pending.formDraft;
		if (authoritativeDraft?.media) {
			if (authoritativeDraft.media.pending > 0) {
				this.pushNotice(
					'warning',
					messages.l10n_agent_reply_not_sent({
						error: messages.ask_form_image_preparing()
					})
				);
				return false;
			}
			const errorCount = Object.keys(authoritativeDraft.media.errors ?? {}).length;
			if (errorCount > 0) {
				const firstError = Object.values(authoritativeDraft.media.errors)[0];
				this.pushNotice(
					'error',
					messages.l10n_agent_reply_not_sent({
						error: firstError || messages.ask_form_invalid_media()
					})
				);
				return false;
			}
		}

		// 1. Validazione immagini totale <= ASK_FORM_IMAGE_BUDGET (700000 base64)
		let totalImageBase64 = 0;
		if (Array.isArray(submission.annotations)) {
			for (const ann of submission.annotations) {
				if (Array.isArray(ann.images)) {
					for (const img of ann.images) {
						if (typeof img?.data === 'string') {
							totalImageBase64 += img.data.length;
						}
					}
				}
			}
		}
		if (totalImageBase64 > ASK_FORM_IMAGE_BUDGET) {
			this.pushNotice(
				'error',
				messages.l10n_agent_reply_not_sent({
					error: messages.ask_form_image_budget_exceeded()
				})
			);
			return false;
		}

		// 2. Validazione UTF-8 byte length della JSON line (< 1 MiB)
		const payloadString = JSON.stringify(submission);
		const byteLength = new TextEncoder().encode(payloadString).length;
		if (byteLength >= 1024 * 1024) {
			this.pushNotice(
				'error',
				messages.l10n_agent_reply_not_sent({
					error: messages.l10n_agent_image_too_large_for_rpc()
				})
			);
			return false;
		}

		// La risposta a una domanda ripresa avvia un turno nuovo: vale lo stesso
		// controllo di un prompt, un solo agente per progetto e ramo (R-MI-94).
		const guard = pending.form?.reopened ? await guardSessionStart(this) : null;
		if (guard && !guard.allow) {
			if (guard.notice) this.pushNotice('warning', guard.notice, 'studio');
			return false;
		}

		const previousState = this.agentState;
		this.pendingUi = null;
		if (this.agentState === 'attention') this.agentState = this.isStreaming ? 'working' : 'idle';

		try {
			await this.client.respondUi({
				type: 'extension_ui_response',
				id: pending.requestId,
				value: payloadString
			});
			trackAnswer(pending.requestId, 'answered');
			return true;
		} catch (error) {
			void guard?.release?.();
			if (this.wasAnsweredElsewhere(error, pending.requestId)) return false;
			// Conserva pending e bozza intatti su fallimento
			this.pendingUi = pending;
			this.agentState = previousState;
			this.pushNotice('error', messages.l10n_agent_reply_not_sent({ error: this.reason(error) }));
			return false;
		}
	}

	async submitAskForm(submission: AskFormSubmission): Promise<boolean> {
		const pending = this.pendingUi;
		if (!pending || pending.method !== 'form') {
			return false;
		}
		const reqId = pending.requestId;

		return await promptBus.resolveRequest(reqId, {
			action: 'form',
			submission
		});
	}

	/**
	 * Ripristina lo stato di una richiesta pendente da PromptBus (es. dopo reload o riapertura).
	 */
	restorePendingUiFromPrompt(promptReq: PromptRequest) {
		this.pendingUi = {
			kind: 'ask',
			requestId: promptReq.requestId,
			toolCallId: promptReq.toolCallId ?? undefined,
			method: promptReq.method,
			title: promptReq.title,
			message: promptReq.message,
			options: promptReq.options ? [...promptReq.options] : [],
			optionDetails: promptReq.optionDetails ? [...promptReq.optionDetails] : [],
			placeholder: promptReq.placeholder,
			prefill: promptReq.prefill,
			deadline: promptReq.deadline,
			questions: promptReq.questions as AskQuestion[] | undefined,
			questionIndex: promptReq.questionIndex,
			totalQuestions: promptReq.totalQuestions,
			form: promptReq.form,
			formDraft: promptReq.formDraft ?? (promptReq.form ? promptBus.getFormDraft(promptReq.requestId) ?? createAskFormDraft(promptReq.form) : undefined)
		};
		this.agentState = 'attention';
		promptBus.attachResponder(promptReq.requestId, async (answer) => {
			return this.handlePromptAnswer(promptReq.requestId, answer);
		});
	}

	/**
	 * Risponde a una richiesta interattiva instradata da PromptBus (da qualsiasi finestra).
	 */
	async handlePromptAnswer(requestId: string, answer: PromptAnswer): Promise<boolean> {
		if (!this.pendingUi || this.pendingUi.requestId !== requestId) {
			const stored = promptBus.getRequest(requestId);
			if (stored && canRestorePrompt(stored, {
				projectKey: this.projectKey,
				laneId: this.laneId,
				sessionId: this.sessionId,
				livePendingId: this.pendingUi?.requestId ?? null
			})) {
				this.restorePendingUiFromPrompt(stored);
			}
		}
		const current = this.pendingUi;
		if (!current || current.requestId !== requestId) return false;

		const normalized = normalizePromptAnswer(answer);
		if (normalized.action === 'form' && normalized.submission) {
			try {
				return await this.respondFormSubmission(current, normalized.submission);
			} catch {
				return false;
			}
		}
		if ((normalized.action === 'wizard' || normalized.action === 'ask') && normalized.answers) {
			try {
				await this.submitAskAnswers(normalized.answers);
				return true;
			} catch {
				return false;
			}
		}
		if (normalized.action === 'confirm' && typeof normalized.confirmed === 'boolean') {
			try {
				await this.answerConfirm(normalized.confirmed);
				return true;
			} catch {
				return false;
			}
		}
		if (normalized.action === 'cancel') {
			return await this.cancelPendingUi();
		}
		if (typeof normalized.value === 'string') {
			try {
				await this.answerSelect(normalized.value);
				return true;
			} catch {
				return false;
			}
		}
		return false;
	}

	/**
	 * Invio di un prompt. Durante lo streaming `streamingBehavior` e'
	 * obbligatorio: senza, il comando fallisce lato omp. Predefinito a 'steer'.
	 *
	 * L'esito e' parte del contratto: chi dipende dalla consegna (la coda dei
	 * task, che toglie il task dalla coda solo se il prompt e' partito) non
	 * puo' dedurla dal fatto che la chiamata sia ritornata. `sent` omp lo ha
	 * accettato, `deferred` parte alla fine dell'insediamento, `failed` omp
	 * lo ha rifiutato, `empty` non c'era niente da inviare.
	 */
	/**
	 * Semina preventivamente il prompt nella chat all'avvio del task dalla coda,
	 * prima che il processo omp sia pronto o inizializzato.
	 * Questo elimina la latenza percepita mostrando immediatamente il messaggio
	 * con la transizione fluida, con lo stesso ID che avra la entry finale.
	 */
	seedPrompt(content: string, images: ImageContent[] = []) {
		this.startupPhase = 'starting';
		this.seededPrompt = {
			id: this.nextEntryId++,
			content,
			images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
			createdAt: Date.now()
		};
	}

	/**
	 * Butta i prompt di avvio in attesa dell'insediamento, togliendo le bolle
	 * ottimistiche, e dice a chi ha lanciato i task che non sono stati
	 * consegnati: il testo del prompt esiste solo qui, il task e' gia' uscito
	 * dalla coda (ARCHITECTURE §5.3). Un solo punto per tutti i percorsi che
	 * interrompono l'insediamento; lo Stop esplicito scarta senza rimettere in
	 * coda (D2).
	 */
	dropStartupPrompts(reason: string): void {
		this.returnHeldPrompts();
		if (this.pendingStartupPrompts.length === 0) return;
		const dropped = this.pendingStartupPrompts;
		this.pendingStartupPrompts = [];
		for (const pending of dropped) {
			const idx = this.entries.indexOf(pending.optimisticUser);
			if (idx !== -1) this.entries.splice(idx, 1);
		}
		this.dropOptimisticUser();
		studioLog.info('session', `prompt di avvio scartati (${reason}): ${dropped.length}`);
		if (reason !== 'interruzione') this.onStartupPromptsDropped?.();
	}

	/** Revoca eventuali prompt di avvio accodati in attesa dell'aggancio. */
	clearPendingStartupPrompts() {
		this.dropStartupPrompts('revoca');
	}

	/**
	 * Rimuove il prompt seminato e ripristina lo stato se il lancio del task fallisce.
	 */
	clearSeed() {
		this.seededPrompt = null;
		this.startupPhase = 'idle';
		this.clearPendingStartupPrompts();
	}

	private synthesizeLaneTitleOnFirstPrompt(message: string): void {
		nameLaneFromPrompt(this.projectKey, this.laneId ?? 'main', message);
	}

	/**
	 * In RPC omp non titola le sessioni: al primo messaggio il titolo lo genera
	 * Studio e lo consegna a omp, che lo scrive nel transcript e nel suo indice
	 * (cosi' compare anche nel `/resume` del terminale). I prototipi del
	 * Laboratorio hanno gia' il loro nome.
	 */
	private titleSessionFromFirstPrompt(message: string): void {
		const sessionId = this.sessionId;
		if (!sessionId || this.sessionName || this.labConfig || this.automationConfig || !settingsStore.backgroundJobs.enabled || !settingsStore.backgroundJobs.jobs.sessionTitles.enabled) return;
		void generateSessionTitle(sessionId, message).then(async (title) => {
			// Durante la chiamata l'utente puo' aver cambiato sessione o usato /name.
			if (!title || this.sessionId !== sessionId || this.sessionName) return;
			try {
				await this.client.send({ type: 'set_session_name', name: title });
				this.sessionName = title;
			} catch (err) {
				console.warn('Titolo non consegnato a omp:', err);
			}
			window.dispatchEvent(new CustomEvent('studio-sessions-refresh', { detail: { projectPath: this.cwd } }));
		});
	}

	/**
	 * Imposta manualmente il nome della sessione tramite wire OMP (`set_session_name`).
	 * Utilizzato per titoli stabili e per le automazioni (AUT-094).
	 */
	async setSessionName(name: string): Promise<void> {
		this.sessionName = name;
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		this.lastActivityAt = Date.now();
		if (this.client.isOpen) {
			try {
				await this.client.send({ type: 'set_session_name', name });
			} catch (err) {
				console.warn('Titolo sessione non consegnato via RPC:', err);
			}
		}
	}

	/** Chip della coda di omp: prima gli steer, poi i follow-up. */
	get queuedChips(): QueuedMessage[] {
		return queueChips(this.queuedMessages);
	}

	/** Ultimo messaggio in coda: prima i follow-up, poi gli steer (come la TUI). */
	lastQueuedMessage(): QueuedMessage | null {
		const { steering, followUp } = this.queuedMessages;
		const last = (text: string | undefined, queue: QueuedMessageQueue): QueuedMessage | null =>
			text === undefined ? null : { text, queue };
		return last(followUp.at(-1), 'followUp') ?? last(steering.at(-1), 'steering');
	}

	/**
	 * Ritira un chip dalla coda di omp: il testo e' quello opaco mostrato dal
	 * chip e va rimandato identico. Restituisce il contenuto da ripristinare
	 * nell'editor, o `null` se omp non ha trovato il messaggio.
	 */
	async removeQueuedMessage(text: string, queue: QueuedMessageQueue): Promise<RestoredQueuedMessage | null> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.isReady) return null;
		try {
			const result = await this.client.send<RemoveQueuedMessageResult>({
				type: 'remove_queued_message',
				message: text,
				queue
			});
			if (result?.imagesDropped) this.pushNotice('warning', messages.chat_v2_queue_images_dropped());
			if (!result?.removed) {
				// Il chip non c'era piu' (consumato da omp): si riallinea lo stato.
				void this.reconcile();
				return null;
			}
			return { text, images: result.images ?? [] };
		} catch (error) {
			this.pushNotice('error', messages.chat_v2_queue_edit_failed({ error: this.reason(error) }));
			return null;
		}
	}

	/** Sposta un follow-up in testa alla coda degli steer. */
	async promoteQueuedMessage(text: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.isReady) return false;
		try {
			const result = await this.client.send<{ promoted?: boolean }>({
				type: 'promote_queued_message',
				message: text
			});
			if (!result?.promoted) {
				void this.reconcile();
				return false;
			}
			return true;
		} catch (error) {
			this.pushNotice('error', messages.chat_v2_queue_edit_failed({ error: this.reason(error) }));
			return false;
		}
	}

	/**
	 * Consegna all'editor i messaggi ritirati dalla coda (Stop, modifica di un
	 * chip). I compositori montati si registrano qui: la sessione non conosce
	 * il DOM e il ripristino resta una sola implementazione. Senza compositore
	 * (una corsia che non ha ancora una Chat) il contenuto resta in attesa e
	 * viene consegnato appena uno si registra, invece di andare perso.
	 */
	registerQueueRestoreHandler(handler: (entries: readonly RestoredQueuedMessage[]) => void): () => void {
		this.queueRestoreHandlers.add(handler);
		if (this.pendingQueueRestore.length > 0) {
			const pending = this.pendingQueueRestore;
			this.pendingQueueRestore = [];
			handler(pending);
		}
		return () => this.queueRestoreHandlers.delete(handler);
	}

	private restoreQueueToComposer(entries: readonly RestoredQueuedMessage[]): void {
		const withContent = entries.filter((entry) => entry.text.trim().length > 0 || (entry.images?.length ?? 0) > 0);
		if (withContent.length === 0) return;
		if (this.queueRestoreHandlers.size === 0) {
			this.pendingQueueRestore.push(...withContent);
			return;
		}
		for (const handler of this.queueRestoreHandlers) handler(withContent);
	}

	/** Il motore del loop (estensione di Studio) e' caricato in questo omp. */
	get loopAvailable(): boolean {
		const name = LOOP_CONTROL_COMMAND.slice(1);
		return this.availableCommands.some((command) => command.name === name);
	}

	/** Il loop occupa la sessione: la coda non deve partire, il composer e' il pannello. */
	get loopActive(): boolean {
		return isLoopActive(this.loop) || this.nativeLoop !== null;
	}

	/**
	 * Loop nativo di omp (`get_state.loop`, `loop_updated`). Il loop dello Studio
	 * resta la strada della GUI: se l'estensione ha gia' un ciclo attivo il nativo
	 * non lo sostituisce e non ne avvia un secondo. Al termine (`null`) sparisce
	 * solo se era lui a pubblicare lo stato.
	 */
	private applyNativeLoop(raw: RpcLoopState | null | undefined, source: 'snapshot' | 'event'): void {
		const native = parseNativeLoop(raw);
		if (!native) {
			const hadNative = this.nativeLoop !== null || this.loopOrigin === 'native';
			if (!hadNative) return;
			this.nativeLoop = null;
			this.nativeLoopPrompt = null;
			if (this.loopOrigin === 'native') {
				this.loop = null;
				this.loopOrigin = null;
				this.loopProbe = null;
			}
			return;
		}
		this.nativeLoop = native;
		// Un loop Studio gia' attivo resta l'unico ciclo mostrato e comandato.
		if (this.loopOrigin === 'studio' && isLoopActive(this.loop)) return;
		const previous = this.loopOrigin === 'native' ? this.loop : null;
		const view = nativeLoopView(native, previous, {
			// Da `get_state` e' uno stato ripreso, non una nuova richiesta locale.
			restored: previous ? previous.restored : source === 'snapshot',
			prompt: this.nativeLoopPrompt ?? undefined,
			now: Date.now()
		});
		if (!view) return;
		this.loop = view;
		this.loopOrigin = 'native';
		if (isLoopActive(view)) this.loopSetup = null;
	}

	/** Azzera il riflesso del loop nativo: appartiene al transcript/processo che si lascia. */
	private clearNativeLoop(): void {
		this.lastLoopRevision = ++this.stateRevision;
		const hadNative = this.nativeLoop !== null || this.loopOrigin === 'native';
		this.nativeLoop = null;
		this.nativeLoopPrompt = null;
		if (hadNative && this.loopOrigin === 'native') {
			this.loop = null;
			this.loopOrigin = null;
			this.loopProbe = null;
		}
	}

	private applyLoopStatus(raw: unknown): void {
		const snapshot = parseLoopSnapshot(raw);
		const loop = snapshot?.loop ?? null;
		this.loopProbe = snapshot?.probe ?? null;
		// Una ricognizione dell'estensione non deve cancellare un loop nativo attivo.
		if (!loop && this.loopOrigin === 'native' && this.nativeLoop) return;
		if (loop && !this.announcedLoops.has(loop.id) && loop.prompt && loop.giro <= 1 && !loop.restored) {
			// Il messaggio d'avvio: «/loop» + prompt + riepilogo delle opzioni.
			this.announcedLoops.add(loop.id);
			this.push({ id: this.nextEntryId++, kind: 'user', content: loop.prompt, images: [], loopStart: loop.id });
		} else if (loop) {
			this.announcedLoops.add(loop.id);
		}
		if (loop && isLoopActive(loop)) this.loopSetup = null;
		if (loop) loop.origin = 'studio';
		this.loop = loop;
		this.loopOrigin = loop ? 'studio' : null;
		if (loop?.status === 'resetting' && this.loopResetFor !== `${loop.id}:${loop.giro}`) {
			// `--between reset`: le estensioni non aprono sessioni fuori dai
			// comandi, la apre Studio; il giro riparte su `session_switch`.
			this.loopResetFor = `${loop.id}:${loop.giro}`;
			void this.newSession().catch((error) =>
				this.pushNotice('error', messages.loop_reset_failed({ error: this.reason(error) }), 'loop')
			);
		}
	}

	/** Chiede all'estensione di ripubblicare lo stato (dopo l'insediamento). */
	async requestLoopStatus(): Promise<void> {
		if (this.sleeping) return;
		if (!this.loopAvailable) return;
		await this.sendLoopLine(controlLine('status'), true);
	}

	/**
	 * Le righe del loop passano da `prompt`: l'handler `input` dell'estensione
	 * le consuma prima di qualunque altra cosa, anche a turno in corso, quindi
	 * non entrano mai nel transcript ne' nel contesto. Senza estensione non si
	 * invia nulla: il testo finirebbe al modello.
	 */
	private async sendLoopLine(line: string, quiet = false): Promise<boolean> {
		if (!this.isReady || !this.loopAvailable) {
			if (!quiet) this.flashNotice('warning', messages.loop_unavailable());
			return false;
		}
		try {
			await this.client.send({
				type: 'prompt',
				message: line,
				streamingBehavior: this.isStreaming ? 'steer' : undefined
			});
			return true;
		} catch (error) {
			if (!quiet) this.pushNotice('error', messages.loop_command_failed({ error: this.reason(error) }), 'loop');
			return false;
		}
	}

	openLoopSetup(draft?: LoopDraft): void {
		if (this.loopActive) return;
		if (this.goal?.goal.status === 'active') {
			// Il goal nativo prosegue da solo: un loop Studio aggiungerebbe un
			// secondo ciclo alla stessa sessione.
			this.flashNotice('warning', messages.guided_goal_already_active());
			return;
		}
		if (!this.loopAvailable) {
			this.flashNotice('warning', messages.loop_unavailable());
			return;
		}
		// Un loop finito ancora a schermo lascia il posto alla nuova configurazione.
		if (this.loop) void this.dismissLoop();
		this.loopSetup = draft ?? this.loopSetup ?? {
			prompt: '',
			limit: { kind: 'iterations', count: 6 },
			condition: 'none',
			command: 'npm test',
			between: 'prompt'
		};
	}

	closeLoopSetup(): void {
		this.loopSetup = null;
		this.loopProbe = null;
	}

	/** «Avvia»: la riga `/loop …` della bozza va al motore. */
	async startLoop(draft: LoopDraft): Promise<boolean> {
		const line = draftCommand(draft);
		if (!line || !draft.prompt.trim()) return false;
		return this.startLoopCommand(line);
	}

	/** `/loop …` gia' composto (scritto nel composer o dalle pillole). */
	async startLoopCommand(line: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.loopActive) {
			this.flashNotice('info', messages.loop_already_active());
			return false;
		}
		if (this.goal?.goal.status === 'active') {
			this.flashNotice('warning', messages.guided_goal_already_active());
			return false;
		}
		if (this.loop) await this.dismissLoop();
		const started = await this.sendLoopLine(line);
		if (started) trackUsage('chat_loop');
		return started;
	}

	/** Una riga al loop nativo di omp (solo quando `get_state.loop` l'ha rivelato). */
	private async sendNativeLoopPrompt(message: string): Promise<boolean> {
		if (this.exited || !this.client.isOpen) {
			this.flashNotice('warning', messages.loop_unavailable());
			return false;
		}
		try {
			await this.client.send({
				type: 'prompt',
				message,
				streamingBehavior: this.isStreaming ? 'steer' : undefined
			});
			return true;
		} catch (error) {
			this.pushNotice('error', messages.loop_command_failed({ error: this.reason(error) }), 'loop');
			return false;
		}
	}

	async pauseLoop(): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.loopOrigin === 'native') {
			if (this.exited || !this.client.isOpen) {
				this.flashNotice('warning', messages.loop_unavailable());
				return Promise.resolve(false);
			}
			// Il motore mette in pausa il loop nativo all'abort dell'host e poi
			// pubblica `loop_updated { state: "paused" }`.
			return this.client
				.send({ type: 'abort' })
				.then(() => true)
				.catch((error) => {
					this.pushNotice(
						'error',
						messages.loop_command_failed({ error: this.reason(error) }),
						'loop'
					);
					return false;
				});
		}
		return this.sendLoopLine(controlLine('pause'));
	}

	async resumeLoop(input = ''): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.loopOrigin === 'native') {
			const prompt = input.trim();
			// Il motore in pausa aspetta un nuovo prompt. L'ultimo messaggio
			// della chat puo' essere estraneo al ciclo: non ripeterlo mai.
			if (!this.nativeLoop || this.nativeLoop.state === 'running' || this.isStreaming ||
				!prompt || prompt.startsWith('/')) return Promise.resolve(false);
			this.nativeLoopPrompt = prompt;
			return this.sendNativeLoopPrompt(prompt);
		}
		return this.sendLoopLine(controlLine('resume'));
	}

	async stopLoop(): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.loopOrigin === 'native') return this.sendNativeLoopPrompt('/loop off');
		return this.sendLoopLine(controlLine('stop'));
	}

	/** «Prova ora»: esegue il comando della condizione una volta. */
	async probeLoopCondition(command: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const cmd = command.trim();
		if (!cmd) return false;
		this.loopProbe = { command: cmd, running: true, at: Date.now() };
		const sent = await this.sendLoopLine(controlLine('probe', cmd));
		if (!sent) this.loopProbe = null;
		return sent;
	}

	/** «Chiudi»: toglie il pannello di un loop finito. */
	async dismissLoop(): Promise<void> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.loopActive) return;
		if (this.loopOrigin === 'native') {
			this.loop = null;
			this.loopOrigin = null;
			this.loopProbe = null;
			this.nativeLoop = null;
			this.nativeLoopPrompt = null;
			return;
		}
		this.loop = null;
		this.loopOrigin = null;
		this.loopProbe = null;
		await this.sendLoopLine(controlLine('dismiss'), true);
	}

	/**
	 * Accoda il contesto della selezione editor al prompt. Punto unico per
	 * invio grezzo e strutturato: entrambi passano da qui prima di spedire.
	 */
	/** Fatti accaduti fuori dalla chat, da dire all'agente col prossimo messaggio. */
	private contextNotes: string[] = [];

	addContextNote(note: string): void {
		this.contextNotes.push(note);
	}

	private withContextNotes(message: string): string {
		if (this.contextNotes.length === 0) return message;
		const notes = this.contextNotes.join('\n\n');
		this.contextNotes = [];
		return `${message}\n\n${GIT_CONTEXT_MARKER}\n${notes}`;
	}

	/**
	 * Modello e ragionamento scelti nella bozza, da portare nel processo che
	 * nasce nella cartella del ramo; `null` = quelli predefiniti.
	 */
	get draftModelSelector(): string | null {
		if (!this.model?.provider || !this.model.id) return null;
		const current = `${this.model.provider}/${this.model.id}`;
		const configured = modelSettingsStore.configFor(this.machineId, this.cwd)?.modelRoles?.default;
		if (configured) {
			const { base, thinking } = splitModelSelector(configured);
			if (base === current && thinking === this.thinkingLevel) return null;
		}
		return this.thinkingLevel ? `${current}:${this.thinkingLevel}` : current;
	}

	withEditorContext(message: string): string {
		const linkedProjectPath = this.labConfig?.projectPath?.trim() || null;
		if (this.labConfig) {
			return linkedProjectPath ? attachEditorContext(message, linkedProjectPath) : message;
		}
		return attachEditorContext(message, this.cwd);
	}

	private applyPaused(paused: boolean): void {
		this.lastPauseRevision = ++this.stateRevision;
		this.pauseSupported = true;
		this.paused = paused;
	}

	/** Sospende o riprende agente, subagenti e lavori paralleli; cio' che e' gia' partito finisce. */
	async setPaused(paused: boolean): Promise<boolean> {
		try {
			const result = await this.client.send<{ paused?: boolean } | undefined>({ type: 'set_paused', paused });
			this.applyPaused(result?.paused ?? paused);
			return true;
		} catch (error) {
			this.flashNotice('error', messages.pause_failed({ error: this.reason(error) }));
			return false;
		}
	}

	/**
	 * Avvia un lavoro parallelo (`/tan`) senza toccare il turno in corso. Come
	 * `prompt` e non `steer`: uno steer porterebbe il testo al modello.
	 */
	async startParallel(work: string, images: ImageContent[] = []): Promise<boolean> {
		const text = work.trim();
		if (!text) return false;
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.isReady || !this.parallelSupported) {
			this.flashNotice('warning', messages.tan_unavailable());
			return false;
		}
		const guard = this.isStreaming ? null : await guardSessionStart(this);
		if (guard && !guard.allow) {
			if (guard.notice) this.pushNotice('warning', guard.notice, 'studio');
			return false;
		}
		try {
			await this.client.send({
				type: 'prompt',
				message: `/tan ${text}`,
				images: images.length > 0 ? images : undefined,
				streamingBehavior: this.isStreaming ? 'steer' : undefined
			});
			return true;
		} catch (error) {
			this.flashNotice('error', messages.tan_failed({ error: this.reason(error) }));
			return false;
		} finally {
			void guard?.release?.();
		}
	}

	async prompt(
		message: string,
		images: ImageContent[] = [],
		behavior: StreamingBehavior = 'steer',
		options: {
			/**
			 * Controllo prima dell'invio (IMP-007): la bolla compare subito e il
			 * messaggio parte solo se il controllo da' il via; se no il testo
			 * torna nel composer.
			 */
			gate?: (report: OriginProgress) => Promise<boolean>;
			/** La bolla e' a schermo: il composer puo' svuotarsi. */
			onShown?: () => void;
			/**
			 * Task e invii che portano gia' il proprio contesto: non allegare
			 * la selezione viva dell'editor, che potrebbe essere estranea.
			 */
			skipEditorContext?: boolean;
		} = {}
	): Promise<'sent' | 'deferred' | 'failed' | 'empty'> {
		const trimmed = message.trim();
		if (!trimmed && images.length === 0) return 'empty';
		// PERF-026: una chat sospesa si risveglia subito; la bolla si vede e il
		// messaggio entra in coda, poi parte una volta sola all'insediamento.
		this.lastActivityAt = Date.now();
		if (this.sleeping) {
			void this.wake().catch((error) => studioLog.warn('session', `risveglio non riuscito: ${this.reason(error)}`));
		}
		if (this.isCompacting && !this.isStreaming && this.isReady) {
			this.holdPrompt(message, images, behavior, options);
			options.onShown?.();
			return 'deferred';
		}
		// Subito dopo uno Stop omp sta ancora chiudendo il turno: decidere ora
		// tra prompt e steer leggerebbe uno streaming che sta per finire e il
		// messaggio verrebbe spedito come steer di un turno gia' interrotto.
		if (this.isAborting) await this.waitAbortSettled();
		const answeringAsk = this.pendingUi !== null;
		// In RPC "Chat about this" non e' disponibile. La richiesta bloccante
		// va chiusa prima del messaggio, altrimenti omp resta in attesa del filo UI.
		if (answeringAsk && !(await this.cancelPendingUi())) return 'failed';
		if (answeringAsk && this.isStreaming) behavior = 'followUp';
		const draftGate = branchDrafts.gateFor(this.projectKey, this.laneId);
		if (this.laneId && this.laneId !== 'main' && !draftGate) {
			this.synthesizeLaneTitleOnFirstPrompt(trimmed);
		}
		if (trimmed && !this.entries.some((entry) => entry.kind === 'user')) {
			this.titleSessionFromFirstPrompt(trimmed);
		}
		this.todoReminder = null;
		this.blockedQuotaState = null;
		this.suggestions.invalidate();
		const gate = draftGate
			? async (report: OriginProgress) => (await (options.gate?.(report) ?? true)) && (await draftGate(trimmed))
			: options.gate;
		const gated = gate ? await this.runPromptGate(message, trimmed, images, gate, options.onShown) : null;
		if (gated === false) return 'failed';
		// L'Invio si vede subito (CMP-085): il controllo del ramo sulle altre
		// macchine, il contesto del progetto e la risposta di omp arrivano dopo.
		// A turno in corso la bolla non c'e' (il chip lo pubblica la coda di omp),
		// ma il composer si libera lo stesso.
		let shown: UserEntry | null = gated;
		const released = shown !== null || options.onShown !== undefined;
		if (!shown && options.onShown) {
			if (!this.isStreaming && !this.seededPrompt) shown = this.showPromptBubble(trimmed, images);
			options.onShown();
		}
		const isLab = Boolean(this.labConfig);
		if (isLab && !this.plan.briefApproved) {
			this.plan.notePlanPrompt(trimmed);
			this.plan.active = true;
		}
		const linkedProjectPath = this.labConfig?.projectPath?.trim() || null;
		const preflightPath = isLab ? (linkedProjectPath ?? undefined) : this.cwd;
		// Il contesto del progetto e' una sola lettura con un tetto di tempo:
		// corre insieme al controllo del ramo invece di sommarsi.
		const preflight = orchestratePromptPreflight(
			trimmed,
			{ images, projectPath: preflightPath, machine: this.machineId },
			this.preflightDeps ?? undefined
		);
		// S69, R-MI-94: un solo agente per progetto e ramo fra le copie. Un
		// prompt nella sessione gia' al lavoro e' riuso, uno nuovo deposita il
		// reclamo o aspetta; niente parte prima del via.
		const guard = await guardSessionStart(this);
		if (!guard.allow) {
			if (shown) this.removeEntry(shown.id);
			if (released) this.restoreQueueToComposer([{ text: message, images }]);
			if (guard.notice) this.pushNotice('warning', guard.notice, 'studio');
			return 'failed';
		}
		const enriched = await preflight;
		// L'insediamento della sessione puo' aver ricostruito il transcript
		// durante l'attesa: la bolla gia' mostrata torna al suo posto.
		if (shown && !this.isStreaming) {
			const id = shown.id;
			if (!this.entries.some((entry) => entry.id === id)) shown = this.push(shown) as UserEntry;
		}
		const noted = this.withContextNotes(enriched);
		const fullMessage = options.skipEditorContext ? noted : this.withEditorContext(noted);
		const seed = this.seededPrompt;
		const entryId = shown ? shown.id : seed ? seed.id : this.nextEntryId++;
		if (seed) {
			this.seededPrompt = null;
			this.startupPhase = 'ready';
		}

		// Se il processo omp e' terminato, in crash o fermato con l'arresto
		// forzato (canale chiuso senza `exited`), riapri prima di accodare il messaggio
		if (this.exited || !this.client.isOpen) {
			this.exited = false;
			// La macchina puo' essere spenta: l'apertura riprova piu' tardi, ma
			// l'esito non deve diventare una rejection non gestita (D6).
			void this.ensureOpen(this.sessionId ?? null)
				.catch((error) => studioLog.warn('session', `apertura non riuscita: ${this.reason(error)}`));
		}

		// Se OMP e' ancora in fase di avvio, accoda il messaggio e mostra subito l'entry ottimistica
		if (!this.isReady || !this.isAttached) {
			const optimistic = shown ?? (this.push({
				id: entryId,
				kind: 'user',
				content: fullMessage,
				images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
				origin: this.machineId
			}) as UserEntry);
			optimistic.content = fullMessage;
			this.pendingStartupPrompts.push({
				message: fullMessage,
				draft: seed ? null : message,
				images,
				behavior,
				optimisticUser: optimistic
			});
			// Il prompt non e' stato ammesso da omp: il reclamo non resta
			// appeso, verra' ripreso quando il prompt parte davvero.
			void guard.release?.();
			return 'deferred';
		}

		// Durante lo streaming la coda e' di omp: il messaggio entra li' con il
		// comportamento scelto e il suo chip arriva da `queue_update`. Il testo
		// del transcript resta solo a chi avvia un turno.
		const streaming = this.isStreaming;
		// Un run partito durante il controllo: il messaggio va nella coda di omp
		// e il suo chip prende il posto della bolla disegnata in anticipo.
		if (shown && streaming) this.removeEntry(shown.id);
		if (!streaming) {
			if (shown) shown.content = fullMessage;
			this.optimisticUser = shown ?? (this.push({
				id: entryId,
				kind: 'user',
				content: fullMessage,
				images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
				origin: this.machineId,
				messageTs: Date.now()
			}) as UserEntry);
			this.publishRemoteEntry(this.optimisticUser);
		}
		// Un prompt su un'altra macchina e' preso in carico quando omp risponde
		// all'ammissione: prima e' solo partito (IMP-006). La conferma arriva
		// dopo il `send`, mai dall'entry ottimistica disegnata qui.
		const remote = this.machineId !== LOCAL_MACHINE;
		// R-MI-95: prima di spedire si conserva la bozza sulla macchina di
		// invio, con lo stesso identificativo che viaggia come id RPC e che
		// l'host registra nella ricevuta d'ammissione. La bozza resta 24 ore
		// se la risposta si perde; si toglie a conferma, scarto o scadenza.
		let deliveryId: string | null = null;
		if (remote) {
			deliveryId = createDeliveryId();
			const draft: ChatDraft = {
				deliveryId,
				machineId: this.machineId,
				projectId: this.projectKey,
				sessionKey: this.sessionKey,
				laneId: this.laneId ?? null,
				sessionId: this.sessionId ?? null,
				cwd: this.cwd,
				message: fullMessage,
				images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
				createdAt: Date.now(),
				updatedAt: Date.now(),
				status: 'sending',
				recoveredAt: null
			};
			try {
				await this.receipts.saveDraft(draft);
			} catch (saveError) {
				studioLog.warn('receipts', `bozza ${deliveryId} non salvata: ${this.reason(saveError)}`);
			}
			if (!streaming && this.optimisticUser) this.optimisticUser.deliveryId = deliveryId;
		}
		// Un prompt a sessione ferma avvia un run, ma omp risponde gia'
		// all'ammissione, prima di `agent_start`: fino ad allora la sessione
		// risulterebbe ferma e la coda potrebbe spedire il task dopo.
		if (!streaming) this.applyRunActivity(runActivityOnPromptSent(this.runActivity, Date.now()));
		const feedback = remote ? machineFeedback.begin({ kind: 'prompt', machineId: this.machineId, projectId: this.projectKey }) : null;
		const activityAtSend = this.activitySeq;
		try {
			const ack = await this.client.send<{ agentInvoked?: boolean } | undefined>(
				{
					type: 'prompt',
					message: fullMessage,
					images: images.length > 0 ? images : undefined,
					streamingBehavior: streaming ? behavior : undefined
				},
				deliveryId !== null ? { requestId: deliveryId } : undefined
			);
			if (deliveryId !== null) {
				try {
					await this.receipts.deleteDraft(deliveryId);
				} catch (deleteError) {
					studioLog.warn('receipts', `bozza ${deliveryId} confermata ma non cancellata: ${this.reason(deleteError)}`);
				}
			}
			// Comando locale (slash builtin, estensione): nessun run partira', ma
			// puo' aver cambiato lo stato (`/modelpreset switch`).
			if (ack?.agentInvoked === false) {
				this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
				void this.reconcile();
			}
			if (feedback !== null) {
				machineFeedback.confirm(feedback);
				// La presa in carico e' vera ma provvisoria: si ritira appena la
				// macchina comincia davvero, cosi' non resta sopra il composer per
				// tutta la durata del lavoro. Se il run e' gia' partito mentre
				// aspettavamo la risposta all'ammissione (`agent_start` prima
				// dell'ack), non c'e' niente da aspettare: via subito.
				if (ack?.agentInvoked === false || this.activitySeq !== activityAtSend) machineFeedback.release(feedback);
				else this.pendingPromptFeedback.add(feedback);
			}
		} catch (error) {
			this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
			void guard.release?.();
			// Un guasto dimostra il mancato invio solo se il trasporto non ha
			// scritto a omp (route rifiutata, sessione chiusa prima dell'invio);
			// dopo la spedizione, o in dubbio, l'esito e' incerto e non si
			// ripete il messaggio: si chiede la ricevuta all'host al ritorno.
			if (deliveryId !== null && isUnknownDeliveryError(error)) {
				const entry = !streaming
					? this.optimisticUser ?? (shown && this.entries.includes(shown) ? shown : null)
					: null;
				if (entry) {
					entry.deliveryId = deliveryId;
					entry.deliveryState = 'uncertain';
					this.watchDelivery(entry, deliveryId);
				}
				// Senza una bolla che dica «da verificare» il testo resta nel composer.
				if (!entry && released) this.restoreQueueToComposer([{ text: message, images }]);
				if (feedback !== null) machineFeedback.release(feedback);
				void this.receipts.markUncertain(deliveryId, this.reason(error)).catch((markError) => {
					studioLog.warn('receipts', `bozza ${deliveryId} resta incerta: ${this.reason(markError)}`);
				});
				studioLog.info('receipts', `prompt ${deliveryId} esito incerto: ${this.reason(error)}`);
				return 'failed';
			}
			if (deliveryId !== null) {
				void this.receipts.deleteDraft(deliveryId).catch(() => {});
			}
			this.dropOptimisticUser();
			// Il composer si era gia' svuotato alla bolla: il testo torna li'.
			if (released) this.restoreQueueToComposer([{ text: message, images }]);
			if (feedback !== null) machineFeedback.fail(feedback, this.reason(error));
			this.pushNotice('error', messages.l10n_agent_prompt_not_accepted({ error: this.reason(error) }));
			return 'failed';
		}
		// La sessione viva (o l'host, per una copia remota) riprende lo stesso
		// reclamo: la prenotazione del controllo si puo' lasciare.
		void guard.release?.();
		if (streaming) void this.reconcile();
		return 'sent';
	}

	/** La bolla del messaggio, disegnata prima che omp lo riceva. */
	private showPromptBubble(content: string, images: ImageContent[]): UserEntry {
		return this.push({
			id: this.nextEntryId++,
			kind: 'user',
			content,
			images: images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
			origin: this.machineId,
			messageTs: Date.now()
		}) as UserEntry;
	}

	/**
	 * Bolla subito, poi il controllo con i suoi passi in chat. `false`: il
	 * controllo ha fermato l'invio (copie indietro e scelta annullata) e il
	 * testo e' tornato nel composer; altrimenti la bolla da riusare.
	 */
	private async runPromptGate(
		message: string,
		trimmed: string,
		images: ImageContent[],
		gate: (report: OriginProgress) => Promise<boolean>,
		onShown?: () => void
	): Promise<UserEntry | false> {
		const shown = this.showPromptBubble(trimmed, images);
		onShown?.();
		let proceed = false;
		try {
			proceed = await gate((steps) => {
				this.originCheck = { steps, done: false };
			});
		} catch (error) {
			studioLog.warn('session', `controllo origin non riuscito: ${this.reason(error)}`);
			proceed = false;
		}
		if (!proceed) {
			this.originCheck = null;
			this.removeEntry(shown.id);
			this.restoreQueueToComposer([{ text: message, images }]);
			return false;
		}
		if (this.originCheck) this.originCheck = { ...this.originCheck, done: true };
		return shown;
	}

	private async flushStartupPrompts() {
		if (this.pendingStartupPrompts.length === 0) return;
		const queue = [...this.pendingStartupPrompts];
		this.pendingStartupPrompts = [];
		const remote = this.machineId !== LOCAL_MACHINE;

		for (const pending of queue) {
			if (!this.entries.some((e) => e.id === pending.optimisticUser.id)) {
				this.entries.push(pending.optimisticUser);
			}
			this.optimisticUser = pending.optimisticUser;
			// Il reclamo era stato rilasciato quando il prompt fu differito:
			// riparte il controllo prima di spedirlo all'insediamento.
			const guard = await guardSessionStart(this);
			if (!guard.allow) {
				// Il ramo e' stato preso altrove durante l'avvio: i messaggi mai
				// partiti tornano nel composer, i task tornano in coda.
				this.restoreUnsentPrompts(queue.slice(queue.indexOf(pending)));
				if (this.optimisticUser === pending.optimisticUser) this.optimisticUser = null;
				if (guard.notice) this.pushNotice('warning', guard.notice, 'studio');
				this.onStartupPromptsDropped?.();
				break;
			}

			const streaming = this.isStreaming;
			if (!streaming) this.applyRunActivity(runActivityOnPromptSent(this.runActivity, Date.now()));
			// R-MI-95: anche un prompt partito dopo l'insediamento conserva la
			// bozza e viaggia con il proprio identificativo; la ricevuta
			// dell'host lo conferma o lo lascia da verificare.
			let deliveryId: string | null = null;
			if (remote) {
				deliveryId = createDeliveryId();
				const draft: ChatDraft = {
					deliveryId,
					machineId: this.machineId,
					projectId: this.projectKey,
					sessionKey: this.sessionKey,
					laneId: this.laneId ?? null,
					sessionId: this.sessionId ?? null,
					cwd: this.cwd,
					message: pending.message,
					images: pending.images.map((image) => ({ data: image.data, mimeType: image.mimeType })),
					createdAt: Date.now(),
					updatedAt: Date.now(),
					status: 'sending',
					recoveredAt: null
				};
				try {
					await this.receipts.saveDraft(draft);
				} catch (saveError) {
					studioLog.warn('receipts', `bozza ${deliveryId} non salvata: ${this.reason(saveError)}`);
				}
				pending.optimisticUser.deliveryId = deliveryId;
			}
			try {
				const ack = await this.client.send<{ agentInvoked?: boolean } | undefined>(
					{
						type: 'prompt',
						message: pending.message,
						images: pending.images.length > 0 ? pending.images : undefined,
						streamingBehavior: streaming ? pending.behavior : undefined
					},
					deliveryId !== null ? { requestId: deliveryId } : undefined
				);
				if (deliveryId !== null) {
					try {
						await this.receipts.deleteDraft(deliveryId);
					} catch (deleteError) {
						studioLog.warn('receipts', `bozza ${deliveryId} confermata ma non cancellata: ${this.reason(deleteError)}`);
					}
				}
				if (ack?.agentInvoked === false) this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
				void guard.release?.();
			} catch (error) {
				void guard.release?.();
				this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
				if (deliveryId !== null && isUnknownDeliveryError(error)) {
					pending.optimisticUser.deliveryId = deliveryId;
					pending.optimisticUser.deliveryState = 'uncertain';
					this.watchDelivery(pending.optimisticUser, deliveryId);
					void this.receipts.markUncertain(deliveryId, this.reason(error)).catch((markError) => {
						studioLog.warn('receipts', `bozza ${deliveryId} resta incerta: ${this.reason(markError)}`);
					});
					studioLog.info('receipts', `prompt di avvio ${deliveryId} esito incerto: ${this.reason(error)}`);
					// Il task non e' stato perso: la consegna resta da verificare,
					// quindi non si rimette in coda (sarebbe un doppione). I
					// messaggi dopo di lui non sono partiti: tornano nel composer.
					this.restoreUnsentPrompts(queue.slice(queue.indexOf(pending) + 1));
					break;
				}
				if (deliveryId !== null) void this.receipts.deleteDraft(deliveryId).catch(() => {});
				this.dropOptimisticUser();
				const idx = this.entries.findIndex((e) => e.id === pending.optimisticUser.id);
				if (idx !== -1) this.entries.splice(idx, 1);
				this.pushNotice('error', messages.l10n_agent_prompt_not_accepted({ error: this.reason(error) }));
				this.restoreUnsentPrompts(queue.slice(queue.indexOf(pending) + 1));
				this.onStartupPromptsDropped?.();
				break;
			}
		}
	}

	/** Prompt di avvio mai partiti: via le bolle, il testo torna nel composer. */
	private restoreUnsentPrompts(unsent: typeof this.pendingStartupPrompts): void {
		const ids = new Set(unsent.map((item) => item.optimisticUser.id));
		this.entries = this.entries.filter((entry) => !ids.has(entry.id));
		const drafts = unsent.flatMap((item) => item.draft === null ? [] : [{ text: item.draft, images: item.images }]);
		if (drafts.length > 0) this.restoreQueueToComposer(drafts);
	}

	/** Toglie il messaggio disegnato in anticipo quando l'invio fallisce. */
	private dropOptimisticUser() {
		const pending = this.optimisticUser;
		if (!pending) return;
		this.optimisticUser = null;
		const index = this.entries.indexOf(pending);
		if (index !== -1) this.entries.splice(index, 1);
	}

	/**
	 * Segue una bolla incerta finche' la ricevuta non arriva (R-MI-95). Lo
	 * stato resta solo qui, sulla postazione di invio: l'host vede il lavoro
	 * accettato, non i tentativi in sospeso.
	 */
	private watchDelivery(entry: UserEntry, deliveryId: string): void {
		const subscribe = this.receipts.subscribe?.bind(this.receipts);
		if (!subscribe) return;
		this.receiptWatchers.get(deliveryId)?.();
		let stopped = false;
		let unsubscribe: (() => void) | null = null;
		const stop = () => {
			if (stopped) return;
			stopped = true;
			this.receiptWatchers.delete(deliveryId);
			unsubscribe?.();
		};
		unsubscribe = subscribe(deliveryId, (outcome) => {
			if (outcome === 'admitted') {
				entry.deliveryState = 'confirmed';
				stop();
			} else if (outcome === 'rejected') {
				entry.deliveryState = 'rejected';
				stop();
			} else if (outcome === 'discarded') {
				stop();
				this.removeEntry(entry.id);
			}
		});
		if (stopped) {
			// Il deposito ha risposto durante l'iscrizione: niente voce appesa.
			unsubscribe?.();
		} else {
			this.receiptWatchers.set(deliveryId, () => {
				stopped = true;
				this.receiptWatchers.delete(deliveryId);
				unsubscribe?.();
			});
		}
	}

	/** Riporta manualmente nel composer la bozza di un invio incerto (R-MI-95). */
	async recoverChatDraft(draft: ChatDraft): Promise<void> {
		const index = this.entries.findIndex(
			(candidate): candidate is UserEntry =>
				candidate.kind === 'user' && candidate.deliveryId === draft.deliveryId
		);
		if (index !== -1) {
			this.receiptWatchers.get(draft.deliveryId)?.();
			this.receiptWatchers.delete(draft.deliveryId);
			this.removeEntry(this.entries[index].id);
		}
		this.restoreQueueToComposer([
			{
				text: draft.message,
				images: draft.images.map((image) => ({
					type: 'image' as const,
					data: image.data,
					mimeType: image.mimeType
				}))
			}
		]);
		try {
			await this.receipts.markRecovered(draft.deliveryId);
		} catch (error) {
			studioLog.warn('receipts', `bozza ${draft.deliveryId} recuperata ma non segnata: ${this.reason(error)}`);
		}
	}

	/** Scarta la bozza di un invio incerto: non viene reinviata (R-MI-95). */
	async discardChatDraft(draft: ChatDraft): Promise<void> {
		const entry = this.entries.find(
			(candidate): candidate is UserEntry =>
				candidate.kind === 'user' && candidate.deliveryId === draft.deliveryId
		);
		if (entry) {
			this.receiptWatchers.get(draft.deliveryId)?.();
			this.receiptWatchers.delete(draft.deliveryId);
			this.removeEntry(entry.id);
		}
		await this.receipts.deleteDraft(draft.deliveryId);
	}


	dismissBlockedQuota() {
		if (this.blockedQuotaState) {
			this.blockedQuotaState.dismissed = true;
			this.blockedQuotaState = null;
			this.agentState = this.resolveSettledState();
		}
	}

	async applyQuotaRecovery(targetSelector?: string, thinkingLevel?: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const target = targetSelector || this.blockedQuotaState?.suggestedModel?.selector;
		if (!target) return false;
		const slashIdx = target.indexOf('/');
		const provider = slashIdx >= 0 ? target.slice(0, slashIdx) : '';
		const modelId = slashIdx >= 0 ? target.slice(slashIdx + 1) : target;
		if (!modelId) return false;

		try {
			await this.client.send({
				type: 'set_model',
				provider: provider || this.model?.provider || '',
				modelId
			});
			if (thinkingLevel && thinkingLevel !== 'auto') {
				await this.client.send({
					type: 'set_thinking_level',
					level: thinkingLevel as ThinkingLevel
				});
			}
			await this.refreshState();
			const delivery = await this.prompt('/retry');
			if (delivery !== 'sent' && delivery !== 'deferred') {
				return false;
			}
			if (this.blockedQuotaState) {
				this.blockedQuotaState.dismissed = true;
			}
			return true;
		} catch (err) {
			this.pushNotice('error', messages.ui_ts_session_errore_durante_il_cambio_modello_e_ripresa_1694({ value1: this.reason(err) }));
			return false;
		}
	}

	static readonly ABORT_FALLBACK_MS = 2500;

	/** Fine dell'interruzione: annulla la rete di sicurezza e sblocca i prompt in attesa. */
	private endAborting(): void {
		this.isAborting = false;
		if (this.abortFallbackTimer !== null) {
			window.clearTimeout(this.abortFallbackTimer);
			this.abortFallbackTimer = null;
		}
		const waiters = this.abortSettledWaiters;
		this.abortSettledWaiters = [];
		for (const resolve of waiters) resolve();
	}

	/** Si risolve al primo `agent_end` dopo lo Stop o alla scadenza della rete di sicurezza. */
	private waitAbortSettled(): Promise<void> {
		if (!this.isAborting) return Promise.resolve();
		return new Promise<void>((resolve) => this.abortSettledWaiters.push(resolve));
	}

	/** Ferma la sola compattazione: nessun turno da chiudere, la conversazione resta com'era. */
	private async stopCompaction(): Promise<void> {
		this.compactionStopped = true;
		this.returnHeldPrompts();
		await this.client.abort();
		this.flashNotice('info', messages.chat_v2_compaction_cancelled());
		// Se omp ha perso l'evento di fine, lo stato vero lo dice lui.
		await this.refreshState().catch(() => {});
	}

	/**
	 * `keepParallel`: lo Stop dell'utente lascia continuare i lavori `/tan`, che
	 * ha avviato lui e si fermano dal loro riquadro (VSUB-025). Chi libera la
	 * chat (chiusura, spostamento, nuova chat) ferma tutto.
	 */
	async abort({ keepParallel = false }: { keepParallel?: boolean } = {}) {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.isCompacting && !this.isStreaming) return this.stopCompaction();
		// PERF-020: il testo accorpato di una chat nascosta e i parziali dei tool
		// vanno applicati prima di spegnere lo streaming o alzare l'abort.
		this.deltaBatcher.flush();
		this.flushPendingToolUpdates();
		this.flushRefreshWaitContexts();
		// 1. Notifica lo stato di interruzione e blocca l'accettazione di nuovi delta/messaggi
		this.isAborting = true;
		this.abortedRun = true;
		this.suggestions.invalidate();
		this.turnStartedAt = null;
		this.setLocalCompacting(false);
		this.clearStreamAsk();
		this.liveBuild.clear();

		if (this.assistantEntry) {
			if (!this.assistantEntry.stopReason) {
				this.assistantEntry.stopReason = 'aborted';
			}
			this.assistantEntry = null;
		}
		this.activeAssistantId = null;

		for (const entry of this.toolEntries.values()) {
			if (entry.running) {
				entry.running = false;
				entry.endedAt = Date.now();
				if (!entry.result) {
					entry.result = {
						isError: true,
						content: [{ type: 'text', text: messages.l10n_agent_tool_interrupted_by_user() }]
					};
				}
			}
		}

		const knownSubagents: string[] = [];
		for (let i = 0; i < this.subagents.length; i++) {
			const sub = this.subagents[i];
			if ((sub.status === 'running' || sub.status === 'pending') && !(keepParallel && sub.agent === TAN_AGENT)) {
				if (sub.id) knownSubagents.push(sub.id);
				this.subagents[i] = { ...sub, status: 'aborted' };
			}
		}

		this.clearPendingUi();
		// D2: lo Stop esplicito scarta il task che aspettava l'insediamento, non
		// lo rimette in coda (a differenza di chiusura, nuova chat, diramazione
		// e forceKill).
		this.dropStartupPrompts('interruzione');
		this.attachEventQueue = [];
		this.dropOptimisticUser();

		// Fallback di sicurezza: se il backend non risponde entro la finestra di escalation,
		// disattiva lo streaming per non lasciare l'UI bloccata. Il primo `agent_end` lo annulla.
		if (this.abortFallbackTimer !== null) window.clearTimeout(this.abortFallbackTimer);
		this.abortFallbackTimer = window.setTimeout(() => {
			this.abortFallbackTimer = null;
			if (this.isAborting) {
				this.isStreaming = false;
				if (this.settle.running) this.settle = { ...this.settle, running: false };
				this.applyRunActivity(runActivityOnPromptDropped(this.runActivity));
				this.agentState = 'idle';
				this.endAborting();
			}
		}, AgentSession.ABORT_FALLBACK_MS);

		// 2. Interruzione con recupero della coda: omp ritira l'input accodato e
		// lo restituisce, cosi' lo Stop non lo perde. Lo `abort_bash` che ferma
		// il processo figlio viaggia dentro il comando del client.
		try {
			const restored = await this.client.abortAndRestoreQueue();
			// La coda di omp e' vuota per costruzione: lo specchio locale si
			// allinea subito, senza aspettare il prossimo evento.
			this.clearQueueState();
			if (!restored) {
				void this.reconcile();
				return;
			}
			if (restored.imagesDropped || restored.truncated) {
				this.pushNotice('warning', messages.chat_v2_queue_restore_partial());
			}
			// Dal piu' vecchio: prima gli steer, poi i follow-up, come li
			// rimette l'editor della TUI.
			this.restoreQueueToComposer([...restored.steering, ...restored.followUp]);
		} catch (error) {
			console.warn('Invio comando abort:', error);
		} finally {
			// Dopo l'abort, non prima: un subagente annullato a turno vivo
			// consegna il suo esito al principale e lo fa ripartire.
			await this.cancelRunningSubagents(knownSubagents, keepParallel);
			// L'abort di omp lascia la pausa: il messaggio dopo resterebbe fermo.
			if (this.paused) await this.setPaused(false);
		}
	}

	/**
	 * L'abort di omp ferma solo il turno principale: i subagenti continuano a
	 * scrivere, e `isSettled` torna vero lo stesso (VSUB-024). L'elenco lo da'
	 * omp, che conosce anche quelli mai visti da questa finestra; quello locale
	 * serve solo se la lettura fallisce.
	 */
	private async cancelRunningSubagents(known: string[], keepParallel: boolean): Promise<void> {
		if (this.exited || !this.client.isOpen) return;
		const ids = await this.runningSubagentIds(keepParallel).catch(() => known);
		await Promise.all(ids.map(async (subagentId) => {
			try {
				await this.client.send<CancelSubagentResult>({ type: 'cancel_subagent', subagentId });
			} catch (error) {
				this.pushNotice('error', messages.subagent_notice_cancel_failed({ id: subagentId, error: this.reason(error) }), 'subagent');
			}
		}));
	}

	/** Subagenti ancora al lavoro secondo omp, non secondo lo stato di questa finestra. */
	async runningSubagentIds(exceptParallel = false): Promise<string[]> {
		const data = await this.client.send<{ subagents?: unknown[] }>({ type: 'get_subagents' });
		return (data?.subagents ?? []).flatMap((raw) => {
			const sub = normalizeSubagentSnapshot(raw);
			if (!sub?.id || (sub.status !== 'running' && sub.status !== 'pending')) return [];
			return exceptParallel && sub.agent === TAN_AGENT ? [] : [sub.id];
		});
	}

	/**
	 * Fase 2 dell'escalation: forza l'arresto immediato del processo e dell'albero dei figli (SIGKILL).
	 */
	async forceKill() {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		// PERF-020: come per abort(), si applica prima il testo accorpato.
		this.deltaBatcher.flush();
		this.flushPendingToolUpdates();
		this.flushRefreshWaitContexts();
		this.clearPrewalkState();
		this.endAborting();
		this.abortedRun = true;
		this.isStreaming = false;
		this.turnStartedAt = null;
		this.setLocalCompacting(false);
		this.agentState = 'idle';
		this.suggestions.invalidate();
		this.clearStreamAsk();
		this.liveBuild.clear();

		if (this.assistantEntry) {
			if (!this.assistantEntry.stopReason) {
				this.assistantEntry.stopReason = 'aborted';
			}
			this.assistantEntry = null;
		}
		this.activeAssistantId = null;

		for (const entry of this.toolEntries.values()) {
			if (entry.running) {
				entry.running = false;
				entry.endedAt = Date.now();
				if (!entry.result) {
					entry.result = {
						isError: true,
						content: [{ type: 'text', text: messages.l10n_agent_tool_forced_stop() }]
					};
				}
			}
		}

		for (let i = 0; i < this.subagents.length; i++) {
			const sub = this.subagents[i];
			if (sub.status === 'running' || sub.status === 'pending') {
				this.subagents[i] = { ...sub, status: 'aborted' };
			}
		}

		this.clearPendingUi();
		this.clearQueueState();
		// R-MI-73: arresto chiesto dall'utente, il lavoro fatto fino a qui e'
		// lavoro del turno.
		this.closeTurn('stop');
		this.dropStartupPrompts('arresto forzato');
		this.attachEventQueue = [];
		this.dropOptimisticUser();

		try {
			await this.client.forceKill();
		} catch (error) {
			console.warn('Invio comando forceKill:', error);
		}
	}

	private resetHandedOffOverlay(): void {
		const generation = this.prewalkGeneration;
		void this.writePrewalkOverlay(false, generation).catch((error) => {
			if (generation === this.prewalkGeneration) this.reportPrewalkError(String(error));
		});
	}

	private async settlePrewalkOverlay(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		window.setTimeout(resolve, 400);
		await promise;
	}

	private clearPrewalkState(): void {
		this.prewalkGeneration++;
		this.prewalkConfirmation?.reject(new Error(messages.prewalk_session_changed()));
		if (this.prewalkConfirmation) window.clearTimeout(this.prewalkConfirmation.timer);
		this.prewalkConfirmation = null;
		this.prewalk = { state: 'off' };
		this.overlayEnabled = false;
		this.prewalkBusy = false;
		this.prewalkRestarting = false;
		// Una destinazione scelta solo per la chat (`/prewalk <modello>`) non passa alla successiva.
		this.prewalkTargets = null;
		this.prewalkCardOpen = false;
		this.prewalkError = null;
	}

	private writePrewalkOverlay(enabled: boolean, generation: number): Promise<void> {
		const write = this.prewalkOverlayWrite.catch(() => {}).then(async () => {
			if (generation !== this.prewalkGeneration) throw new Error(messages.prewalk_session_changed());
			await this.client.setPrewalk(enabled, this.prewalkTargets ?? {});
			if (generation !== this.prewalkGeneration) throw new Error(messages.prewalk_session_changed());
			this.overlayEnabled = enabled;
		});
		this.prewalkOverlayWrite = write;
		return write;
	}

	/** Destinazione e ripartenza predefinite da `config.yml`, lette una volta per chat. */
	async ensurePrewalkTargets(): Promise<PrewalkTargets> {
		if (this.prewalkTargets) return this.prewalkTargets;
		this.prewalkTargetsLoad ??= this.invoke<Partial<PrewalkTargets>>('get_prewalk_settings')
			.then(normalizePrewalkTargets)
			.catch((error) => {
				console.warn('Lettura destinazione prewalk:', error);
				return normalizePrewalkTargets(null);
			})
			.finally(() => {
				this.prewalkTargetsLoad = null;
			});
		const loaded = await this.prewalkTargetsLoad;
		// Una scelta fatta mentre la lettura era in volo vince sul valore salvato.
		this.prewalkTargets ??= loaded;
		return this.prewalkTargets;
	}

	/**
	 * Cambia destinazione o ripartenza. Dalla scheda la scelta diventa anche il
	 * predefinito di `config.yml` (nuove chat, terminale, TUI); con un armo in
	 * corso si riarma subito verso la nuova destinazione.
	 */
	async setPrewalkTargets(patch: Partial<PrewalkTargets>, options: { persist: boolean }): Promise<void> {
		const current = await this.ensurePrewalkTargets();
		const next = normalizePrewalkTargets({ ...current, ...patch });
		this.prewalkTargets = next;
		if (options.persist) await this.invoke('set_prewalk_settings', { settings: next });
		if (next.into !== current.into && this.prewalk.state === 'armed') await this.armPrewalk();
	}

	/** Apre la scheda; con `arm` arma se spento, come il `/prewalk` di omp senza argomenti. */
	openPrewalkCard(options: { arm?: boolean } = {}): void {
		if (this.labConfig) {
			this.flashNotice('warning', messages.prewalk_unavailable());
			return;
		}
		this.prewalkCardOpen = true;
		this.prewalkError = null;
		void this.ensurePrewalkTargets();
		if (options.arm && this.prewalk.state === 'off') void this.runPrewalkAction(() => this.armPrewalk());
	}

	closePrewalkCard(): void {
		this.prewalkCardOpen = false;
		this.prewalkError = null;
	}

	/** Azione della scheda o di `/prewalk`: l'errore resta nella scheda, o nell'etichetta se e' chiusa. */
	async runPrewalkAction(action: () => Promise<unknown>): Promise<boolean> {
		this.prewalkError = null;
		try {
			if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
			await action();
			return true;
		} catch (error) {
			this.reportPrewalkError(this.reason(error));
			return false;
		}
	}

	private reportPrewalkError(message: string): void {
		this.prewalkError = message;
		if (!this.prewalkCardOpen) this.flashNotice('warning', message);
	}

	/** `/prewalk` nella chat: lo serve Studio, cosi' l'esito resta nella scheda e non arriva due volte. */
	handlePrewalkSlash(action: PrewalkSlashAction): void {
		if (action.kind === 'usage') {
			this.flashNotice('warning', messages.prewalk_slash_usage());
			return;
		}
		if (action.kind === 'open') {
			this.openPrewalkCard({ arm: true });
			return;
		}
		this.openPrewalkCard();
		if (!this.prewalkCardOpen) return;
		void this.runPrewalkAction(() => {
			if (action.kind === 'off') return this.disarmPrewalk();
			if (action.kind === 'restart') return this.restartPrewalk(action.from, action.into);
			return this.armPrewalk(action.into);
		});
	}

	private async confirmPrewalk(expected: 'armed' | 'off', operation: () => Promise<void>): Promise<void> {
		const { promise: confirmation, resolve, reject } = Promise.withResolvers<void>();
		const timer = window.setTimeout(() => reject(new Error(messages.prewalk_confirmation_timeout({
			action: expected === 'armed' ? messages.prewalk_arm() : messages.prewalk_disarm()
		}))), 5_000);
		const waiter = { expected, resolve, reject, timer };
		this.prewalkConfirmation = waiter;
		// Il notice puo' precedere la risposta IPC, incluso un errore del watcher.
		void confirmation.catch(() => {});
		try {
			await operation();
			await confirmation;
		} finally {
			window.clearTimeout(timer);
			if (this.prewalkConfirmation === waiter) this.prewalkConfirmation = null;
		}
	}

	private async runPrewalk(operation: (generation: number) => Promise<void>): Promise<void> {
		if (this.labConfig || !this.client.isOpen || !this.isReady) throw new Error(messages.prewalk_unavailable());
		if (this.prewalkBusy) throw new Error(messages.prewalk_operation_busy());
		const generation = this.prewalkGeneration;
		this.prewalkBusy = true;
		try {
			await operation(generation);
		} finally {
			if (generation === this.prewalkGeneration) {
				this.prewalkBusy = false;
				this.prewalkRestarting = false;
			}
		}
	}

	private async turnOffPrewalkOverlay(generation: number, forceOff: boolean): Promise<void> {
		if (this.prewalk.state === 'armed') {
			if (!this.overlayEnabled) {
				await this.writePrewalkOverlay(true, generation);
				// Gia' armato via slash: true e' un no-op senza notice. Lascia al
				// watcher un intervallo prima di false, evitando eventi accorpati.
				await this.settlePrewalkOverlay();
			}
			await this.confirmPrewalk('off', () => this.writePrewalkOverlay(false, generation));
		} else if (forceOff || this.overlayEnabled) {
			await this.writePrewalkOverlay(false, generation);
			await this.settlePrewalkOverlay();
		}
	}

	/** `into`: destinazione solo per questa chat (`/prewalk <modello>`), senza toccare `config.yml`. */
	async armPrewalk(into?: string): Promise<void> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		await this.runPrewalk(async (generation) => {
			const targets = await this.ensurePrewalkTargets();
			if (generation !== this.prewalkGeneration) throw new Error(messages.prewalk_session_changed());
			if (into?.trim()) this.prewalkTargets = { ...targets, into: into.trim() };
			// Il watcher reagisce al cambio, non alla riscrittura dello stesso valore.
			await this.turnOffPrewalkOverlay(generation, false);
			await this.confirmPrewalk('armed', () => this.writePrewalkOverlay(true, generation));
		});
	}

	async disarmPrewalk(): Promise<void> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		await this.runPrewalk(async (generation) => {
			const wasArmed = this.prewalk.state === 'armed';
			await this.turnOffPrewalkOverlay(generation, true);
			if (!wasArmed) this.prewalk = { state: 'off' };
		});
	}

	/** `from`/`into` come in `/prewalk restart [from] [into]`: valgono solo per questa chat. */
	async restartPrewalk(from?: string, into?: string): Promise<void> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		await this.runPrewalk(async (generation) => {
			const targets = await this.ensurePrewalkTargets();
			if (generation !== this.prewalkGeneration) throw new Error(messages.prewalk_session_changed());
			const next = { into: into?.trim() || targets.into, from: from?.trim() || targets.from };
			this.prewalkTargets = next;
			await this.turnOffPrewalkOverlay(generation, true);
			this.prewalkRestarting = true;
			await this.confirmPrewalk('armed', async () => {
				await this.client.send({ type: 'prompt', message: `/prewalk restart ${next.from} ${next.into}` });
			});
			await this.refreshState();
		});
	}

	private async resetPrewalk(): Promise<void> {
		// Niente da spegnere: aspettare `ready` o scrivere l'overlay rallenterebbe
		// (o bloccherebbe) una nuova chat per un prewalk mai armato.
		if (this.prewalk.state === 'off' && !this.overlayEnabled) {
			this.clearPrewalkState();
			return;
		}
		if (!this.isReady && !(await this.waitUntilReady())) throw new Error(messages.prewalk_unavailable());
		if (!this.labConfig) await this.disarmPrewalk();
		this.clearPrewalkState();
	}

	/**
	 * Lo spegnimento del prewalk fa da contorno alla nuova chat: se fallisce
	 * si avvisa e si prosegue, perche' l'utente ha chiesto una chat nuova, non
	 * un prewalk spento.
	 */
	private async resetPrewalkForNewChat(): Promise<void> {
		try {
			await this.resetPrewalk();
		} catch (error) {
			this.clearPrewalkState();
			this.flashNotice('warning', messages.chat_v2_prewalk_reset_failed({ error: this.reason(error) }));
		}
	}

	/**
	 * Stato vivo legato al processo e alla sessione di prima: va azzerato a
	 * ogni cambio di sessione voluto (nuova chat, fork, branch), qualunque cosa
	 * contenga la sessione di arrivo.
	 */
	private resetLiveSessionState(): void {
		// Un cambio di sessione/processo non manda i testi trattenuti nella
		// conversazione nuova: tornano al composer di chi li ha scritti.
		this.returnHeldPrompts();
		this.emptyChatChoices = null;
		this.emptyWakePending = false;
		this.restoreEmptyOnAttach = false;
		this.emptyRestoreFailed = false;
		this.plan.onSessionReset();
		this.clearNativeLoop();
		// PERF-020: svuota l'accumulo prima di spegnere lo streaming o azzerare le voci.
		this.deltaBatcher.flush();
		// Un cambio di sessione non e' un inizio di lavoro sulla destinazione: le
		// prese in carico appese si tolgono qui, senza aspettare la scadenza.
		for (const id of this.pendingPromptFeedback) machineFeedback.release(id);
		this.pendingPromptFeedback.clear();
		this.pendingCompletion = null;
		this.backgroundJobs = [];
		this.entries = [];
		this.clearGuidedGoal();
		this.toolEntries.clear();
		this.discardPendingToolUpdates();
		this.clearStreamAsk();
		this.liveBuild.clear();
		this.assistantEntry = null;
		this.activeAssistantId = null;
		this.liveAssistantTs = undefined;
		this.activityLine = null;
		this.headsUp = null;
		this.optimisticUser = null;
		this.subagents = [];
		this.subagentTouchSeq.clear();
		// Anche fork e nuova chat riusano il processo: la generazione da sola
		// non esclude un get_state della conversazione precedente.
		this.lastSnapshotRevision = ++this.stateRevision;
		this.relocationNotified = false;
		this.rebuildAfterRun = false;
		this.replaceTodos([]);
		this.lastLocalHandoffRevision = ++this.stateRevision;
		this.handoffLocalSupported = false;
		this.localHandoffBusy = false;
		this.resetFastModeState();
		this.dictationAvailable = null;
		this.stopDictationCapture();
		this.renderedCustomKeys.clear();
		this.parallelRows.clear();
		this.clearQueueState();
		this.isStreaming = false;
		this.turnStartedAt = null;
		this.setLocalCompacting(false);
		this.agentState = 'idle';
		this.emitRemoteChat({ kind: 'reset' });
		this.visibleCount = RENDER_WINDOW;
		this.ompEntries.invalidate();
	}

	/**
	 * Invalida la vista: le ricostruzioni e gli insediamenti in volo smettono
	 * di scrivere in `entries` appena riprendono dopo un `await` (S4-04).
	 */
	private invalidateView(): void {
		this.viewSeq++;
	}

	/** Voce del Piano nel transcript, ancorata all'ultimo messaggio di omp. */
	pushPlanEntry(variant: PlanEntry['variant'], refId: string): PlanEntry {
		let anchorTs: number | null = null;
		for (let index = this.entries.length - 1; index >= 0; index--) {
			const entry = this.entries[index];
			if ((entry.kind === 'user' || entry.kind === 'assistant') && entry.messageTs !== undefined) {
				anchorTs = entry.messageTs;
				break;
			}
			// Un'altra voce del Piano ha gia' il suo ancoraggio: si va dopo di lei.
			if (entry.kind === 'plan') {
				anchorTs = entry.anchorTs;
				break;
			}
		}
		return this.push<PlanEntry>({
			id: this.nextEntryId++,
			kind: 'plan',
			variant,
			refId,
			anchorTs,
			sessionId: this.sessionId
		});
	}

	/**
	 * Si risolve quando il turno in corso finisce davvero (o subito, a sessione
	 * ferma); `false` se il tempo scade o la sessione si chiude. Fra due giri
	 * di tool `isStreaming` e' falso mentre il run continua: conta anche
	 * `settle.running`, altrimenti una nuova chat partiva a meta' lavoro.
	 */
	waitForIdle(timeoutMs = 60_000): Promise<boolean> {
		if (!this.isStreaming && !this.settle.running) return Promise.resolve(true);
		const { promise, resolve } = Promise.withResolvers<boolean>();
		const timer = window.setTimeout(() => {
			this.idleWaiters = this.idleWaiters.filter((waiter) => waiter !== done);
			resolve(false);
		}, timeoutMs);
		const done = (idle: boolean) => {
			window.clearTimeout(timer);
			resolve(idle);
		};
		this.idleWaiters.push(done);
		return promise;
	}

	private releaseIdleWaiters(): void {
		const waiters = this.idleWaiters;
		this.idleWaiters = [];
		for (const resolve of waiters) resolve(true);
	}

	/** Sessione chiusa o processo uscito: chi aspetta il turno non lo vedra' finire. */
	private failIdleWaiters(): void {
		const waiters = this.idleWaiters;
		this.idleWaiters = [];
		for (const resolve of waiters) resolve(false);
	}

	/** Chiusa una richiesta interattiva del Piano, l'anello d'attenzione si spegne. */
	settleAttention(): void {
		if (this.agentState === 'attention' && !this.pendingUi) {
			this.agentState = this.isStreaming ? 'working' : 'idle';
		}
	}

	async newSession(): Promise<string | null> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		await this.resetPrewalkForNewChat();
		// Il task che aspettava l'insediamento torna in coda (D2): la chat nuova
		// non lo ricevera'.
		this.dropStartupPrompts('nuova chat');
		this.attachEventQueue = [];
		this.endAborting();
		this.abortedRun = false;
		this.suggestions.invalidate();
		// Dopo un arresto forzato (o un'uscita di omp) il canale e' chiuso:
		// `new_session` fallirebbe con "Sessione RPC non aperta" e la chat
		// resterebbe inutilizzabile finche' non si ripassa dal terminale.
		// Si riapre un processo pulito e si aspetta il suo `ready`.
		if (!this.client.isOpen) {
			await this.ensureOpen(null);
			await this.waitUntilReady(15000);
		}
		await this.client.send({ type: 'new_session' });
		this.resetLiveSessionState();
		await this.refreshState();
		return this.sessionId;
	}

	/**
	 * Le diramazioni partono solo a sessione ferma: omp rifiuta comunque `fork`
	 * con `session_busy`, ma `branch` no, e un ramo preso a meta' turno
	 * perderebbe la risposta in arrivo. Le corsie Laboratorio hanno una sola
	 * chat continua (Gate R30) e non diramano.
	 */
	get canBranch(): boolean {
		return (
			!this.labConfig &&
			this.isOpen &&
			!this.isStreaming &&
			!this.isCompacting &&
			!this.branchBusy &&
			this.pendingUi === null
		);
	}

	/** Perche' una diramazione non puo' partire adesso; `null` se puo'. */
	branchBlockedReason(): string | null {
		if (this.labConfig) return messages.branch_lab_unavailable();
		if (this.branchBusy) return messages.branch_in_progress();
		if (this.isStreaming || this.isCompacting || this.pendingUi !== null) return messages.branch_busy();
		if (!this.isOpen) return messages.branch_not_ready();
		return null;
	}

	/** Allinea la copia di `get_entries` (incrementale con `since`). */
	private async syncOmpEntries(): Promise<void> {
		await this.ompEntries.sync(
			(since) => this.client.send<OmpEntriesPage>(since ? { type: 'get_entries', since } : { type: 'get_entries' }),
			this.sessionFile ?? this.sessionId
		);
	}

	private ompActivePath() {
		return activePath((id) => this.ompEntries.get(id), this.ompEntries.leafId);
	}

	/** Albero grezzo della sessione per il pannello Rami. */
	async loadBranchTree(): Promise<OmpTreeSnapshot> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const snapshot = await this.client.send<OmpTreeSnapshot>({ type: 'get_tree' });
		return { tree: Array.isArray(snapshot?.tree) ? snapshot.tree : [], leafId: snapshot?.leafId ?? null };
	}

	/**
	 * Esegue una diramazione e, se omp la accetta, adotta la sessione nuova:
	 * stato, transcript ricostruito dalla cronologia copiata, costi, elenco
	 * sessioni. Un rifiuto (`session_busy`, veto di un'estensione) lascia la
	 * sessione di prima intatta, transcript compreso.
	 */
	private async runBranchTransition(
		request: () => Promise<BranchOutcome>,
		success: string
	): Promise<BranchOutcome> {
		const blocked = this.branchBlockedReason();
		if (blocked) {
			this.flashNotice('warning', blocked);
			return { kind: 'busy' };
		}
		this.branchBusy = true;
		try {
			// Come la nuova chat: con l'overlay prewalk vero il cambio di sessione
			// riarmerebbe il prewalk in silenzio (DECISIONS, Prewalk).
			await this.resetPrewalkForNewChat();
			const outcome = await request();
			if (outcome.kind !== 'done') {
				if (outcome.kind === 'busy') this.flashNotice('warning', messages.branch_busy());
				else if (outcome.kind === 'cancelled') this.flashNotice('warning', messages.branch_cancelled());
				else this.flashNotice('error', messages.page_slash_cmd_fork_error({ error: outcome.message }));
				return outcome;
			}
			// La diramazione adotta una sessione nuova: il task che aspettava
			// l'insediamento torna in coda (D2).
			this.dropStartupPrompts('diramazione');
			this.attachEventQueue = [];
			this.endAborting();
			this.abortedRun = false;
			this.suggestions.invalidate();
			this.resetLiveSessionState();
			await this.refreshState();
			await this.rebuildTranscript();
			void this.refreshCost();
			this.flashNotice('info', success);
			return outcome;
		} catch (error) {
			this.flashNotice('error', messages.page_slash_cmd_fork_error({ error: this.reason(error) }));
			return { kind: 'error', message: this.reason(error) };
		} finally {
			this.branchBusy = false;
		}
	}

	/**
	 * `/fork`: copia l'intera sessione (con gli artefatti) in una nuova e ci
	 * resta sopra. Prima del 18.x Studio mandava `new_session` con il genitore,
	 * che apriva una chat vuota.
	 */
	async forkSession(): Promise<BranchOutcome> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		return this.runBranchTransition(
			() => requestFork((command) => this.client.send(command)),
			messages.branch_fork_done()
		);
	}

	/** Diramazione su un'entry precisa di `get_entries` (pannello Rami, menu). */
	async forkAtEntry(entryId: string, success = messages.branch_fork_point_done()): Promise<BranchOutcome> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		return this.runBranchTransition(
			() => requestFork((command) => this.client.send(command), entryId),
			success
		);
	}

	/**
	 * Ramo che riparte da *prima* di un messaggio utente (entry omp). Si usa
	 * `fork` sul messaggio precedente, che porta con se' gli artefatti citati
	 * dai risultati tool; per il primo messaggio non c'e' nulla da copiare e si
	 * usa `branch`, che apre la sessione vuota. Con `restore` il testo (e le
	 * immagini) del messaggio tornano nel composer: «Modifica e riprova».
	 */
	async branchBeforeUserEntry(
		entryId: string,
		restore: { text: string; images: { data: string; mimeType: string }[] } | null
	): Promise<BranchOutcome> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		try {
			await this.syncOmpEntries();
		} catch (error) {
			this.flashNotice('error', messages.page_slash_cmd_fork_error({ error: this.reason(error) }));
			return { kind: 'error', message: this.reason(error) };
		}
		const previous = previousMessageEntryId((id) => this.ompEntries.get(id), entryId);
		const send = (command: Parameters<OmpRpcClient['send']>[0]) => this.client.send(command);
		const outcome = await this.runBranchTransition(
			() => (previous ? requestFork(send, previous) : requestBranch(send, entryId)),
			restore ? messages.branch_edit_done() : messages.branch_fork_point_done()
		);
		if (outcome.kind === 'done' && restore) {
			// Il blocco del contesto editor che Studio accoda al prompt non e'
			// testo dell'utente: al nuovo invio si ricalcola sul contesto attuale.
			const parsed = splitMessageAndEditorContext(restore.text);
			const text = parsed.context ? parsed.userMessage : restore.text;
			const images = restore.images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType }));
			this.restoreQueueToComposer([{ text, images }]);
		}
		return outcome;
	}

	/** Entry omp del messaggio utente `transcriptId`, o avviso se non si trova. */
	private async userEntryIdFor(transcriptId: number): Promise<string | null> {
		await this.syncOmpEntries();
		const found = resolveUserEntryId(this.entries, transcriptId, this.ompActivePath());
		if (!found) this.flashNotice('warning', messages.branch_unmapped());
		return found;
	}

	/** «Dirama da qui» / «Modifica e riprova» dal menu di un messaggio utente. */
	async branchFromUserMessage(transcriptId: number, mode: 'fork' | 'edit'): Promise<BranchOutcome> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const blocked = this.branchBlockedReason();
		if (blocked) {
			this.flashNotice('warning', blocked);
			return { kind: 'busy' };
		}
		const entry = this.entries.find((candidate) => candidate.id === transcriptId);
		if (!entry || entry.kind !== 'user') return { kind: 'error', message: 'not-a-user-message' };
		let entryId: string | null;
		try {
			entryId = await this.userEntryIdFor(transcriptId);
		} catch (error) {
			this.flashNotice('error', messages.page_slash_cmd_fork_error({ error: this.reason(error) }));
			return { kind: 'error', message: this.reason(error) };
		}
		if (!entryId) return { kind: 'error', message: 'unmapped' };
		return this.branchBeforeUserEntry(
			entryId,
			mode === 'edit' ? { text: entry.content, images: entry.images ?? [] } : null
		);
	}

	/** «Dirama da qui» sotto una risposta: nuova sessione che finisce con questo turno. */
	async forkAfterTurn(turn: { userTranscriptId: number | null; assistantTs: number | null }): Promise<BranchOutcome> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const blocked = this.branchBlockedReason();
		if (blocked) {
			this.flashNotice('warning', blocked);
			return { kind: 'busy' };
		}
		let entryId: string | null;
		try {
			await this.syncOmpEntries();
			entryId = resolveTurnEndEntryId(this.entries, turn, this.ompActivePath());
		} catch (error) {
			this.flashNotice('error', messages.page_slash_cmd_fork_error({ error: this.reason(error) }));
			return { kind: 'error', message: this.reason(error) };
		}
		if (!entryId) {
			this.flashNotice('warning', messages.branch_unmapped());
			return { kind: 'error', message: 'unmapped' };
		}
		return this.forkAtEntry(entryId);
	}

	/**
	 * Ingresso di `/compact` e dei pulsanti. Con un modello che legge le
	 * immagini e senza modalita' ne' focus c'e' una vera scelta (snapcompact,
	 * soft, remote): apre la scheda invece di decidere al posto dell'utente.
	 */
	async requestCompact(args = ''): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.isCompacting) return false;
		const parsed = parseCompactArgs(args);
		if ('error' in parsed) {
			this.flashNotice('warning', parsed.error);
			return false;
		}
		if (needsCompactChoice(parsed, this.model != null && modelSupportsImages(this.model))) {
			this.compactChoiceOpen = true;
			return true;
		}
		return this.compact(parsed.instructions, parsed.mode);
	}

	/**
	 * L'RPC `compact` non porta la modalita': per forzarla si manda a omp la
	 * riga slash `/compact <modo>`, che omp risolve come nella TUI.
	 *
	 * La risposta al `prompt` dice solo «ricevuto»: omp 19 la manda dopo pochi
	 * millisecondi e compatta dopo. La fine e' l'evento `manual_compaction_end`
	 * con il testo che lo segue. Un omp che compatta prima di rispondere ha gia'
	 * mandato il testo; se non arriva nulla lo si chiede a `get_state`.
	 */
	private async compactWithMode(mode: CompactMode, instructions?: string): Promise<CompactResult | null> {
		const output: string[] = [];
		const { promise, resolve } = Promise.withResolvers<void>();
		let finished = false;
		const run = {
			end: null as CompactionEnd | null,
			finish: () => {
				finished = true;
				resolve();
			}
		};
		this.compactCapture = output;
		this.modeCompaction = run;
		try {
			await this.client.send({ type: 'prompt', message: compactCommandLine(mode, instructions) });
			while (!finished) {
				await Promise.race([promise, pause(3000)]);
				if (finished) break;
				if (this.exited || !this.client.isOpen) throw new Error(messages.l10n_agent_tool_process_ended());
				const state = await this.client.send<RpcSessionState>({ type: 'get_state' }).catch(() => null);
				if (state?.isCompacting === false) break;
			}
			const outcome = compactOutcome(run.end, output.join('\n'));
			if (outcome.kind === 'failed') throw new Error(outcome.error);
			return outcome.kind === 'done' ? outcome.result : null;
		} finally {
			this.compactCapture = null;
			this.modeCompaction = null;
		}
	}

	/** Compatta la cronologia e il contesto della sessione attiva. */
	async compact(customInstructions?: string, mode?: CompactMode): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		this.compactChoiceOpen = false;
		if (this.isCompacting) return false;
		this.setLocalCompacting(true);
		this.ownCompaction = true;
		this.compactionStopped = false;
		const entryId = this.nextEntryId++;
		const entry = this.push<CompactionEntry>({
			id: entryId,
			kind: 'compaction',
			message: messages.ui_ts_session_compattazione_del_contesto_in_corso_5036(),
			running: true,
			startedAt: Date.now()
		});

		try {
			const res: CompactResult | null = mode
				? await this.compactWithMode(mode, customInstructions)
				: await this.client.send<CompactResult>({
						type: 'compact',
						customInstructions: customInstructions || undefined
					});

			if (res === null) {
				this.removeEntry(entryId);
				return false;
			}
			this.applyCompactResult(entry, res);

			await this.rebuildTranscript();
			await this.refreshState();
			this.promptCacheContextChanged = true;
			this.cacheWarmingLast = null;
			this.invalidateContextReport();
			void this.refreshCost();
			return true;
		} catch (error) {
			this.removeEntry(entryId);
			// Stop chiude anche la richiesta in corso: non e' un guasto.
			if (this.compactionStopped) return false;
			const errStr = error instanceof Error ? error.message : String(error);
			if (errStr.includes('Nothing to compact') || errStr.includes('session too small') || errStr.includes('no messages')) {
				this.pushNotice('info', messages.ui_ts_session_nessun_contenuto_da_compattare_la_sessione_e_322e(), 'studio');
			} else {
				this.pushNotice(
					'error',
					messages.l10n_agent_compaction_failed({ error: this.reason(error) }),
					'studio'
				);
			}
			return false;
		} finally {
			this.setLocalCompacting(false);
			this.ownCompaction = false;
			if (!this.isStreaming) {
				this.agentState = this.pendingUi ? 'attention' : 'idle';
			}
			void this.releaseHeldPrompts();
		}
	}

	/** Chiude la voce di compattazione con i token risparmiati o il riassunto breve. */
	private applyCompactResult(entry: CompactionEntry, res: CompactResult | null | undefined) {
		entry.running = false;
		let msg = messages.l10n_agent_compacted();
		if (typeof res?.tokensBefore === 'number' && typeof res?.tokensAfter === 'number') {
			const saved = res.tokensBefore - res.tokensAfter;
			if (saved > 0) {
				msg = messages.l10n_agent_compacted_saved({
					before: formatTokens(res.tokensBefore),
					after: formatTokens(res.tokensAfter),
					saved: formatTokens(saved)
				});
			} else {
				msg = messages.l10n_agent_compacted_tokens({ tokens: formatTokens(res.tokensAfter) });
			}
		} else if (res?.shortSummary) {
			msg = messages.l10n_agent_compacted_summary({ summary: res.shortSummary });
		}
		entry.message = msg;
		if (res?.summary) entry.summary = res.summary;
		if (res?.shortSummary) entry.shortSummary = res.shortSummary;
		if (typeof res?.tokensBefore === 'number') entry.tokensBefore = res.tokensBefore;
		if (typeof res?.tokensAfter === 'number') entry.tokensAfter = res.tokensAfter;
	}

	/**
	 * Salva un riepilogo locale senza compattare, cambiare sessione o chiamare
	 * il modello. Non ripiega mai sull'handoff ordinario.
	 */
	async handoffLocal(): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.handoffLocalSupported) {
			this.flashNotice('warning', messages.l10n_agent_handoff_local_unsupported());
			return false;
		}
		if (this.localHandoffBusy) return false;
		this.localHandoffBusy = true;
		try {
			const response = await this.client.send<{ savedPath?: string } | null>({
				type: 'handoff',
				local: true
			});
			const outcome = readLocalHandoffResult(response);
			if (outcome.kind === 'empty') {
				this.flashNotice('info', messages.l10n_agent_handoff_local_empty());
				return false;
			}
			const savedPath = outcome.savedPath;
			const actions: NoticeAction[] = [];
			if (this.openPath && canOpenLocalHandoffPath(this.machineId)) {
				const open = this.openPath;
				actions.push({
					label: messages.l10n_agent_handoff_local_open(),
					run: () => open(savedPath)
				});
			}
			actions.push({
				label: messages.l10n_agent_handoff_local_copy(),
				run: () => {
					void copyLocalHandoffPath(savedPath).then((copied) => {
						this.flashNotice(
							copied ? 'info' : 'error',
							copied
								? messages.l10n_agent_handoff_local_copied()
								: messages.l10n_agent_handoff_local_copy_failed()
						);
					});
				}
			});
			this.pushNotice(
				'info',
				messages.l10n_agent_handoff_local_saved({ path: savedPath }),
				'studio',
				false,
				actions
			);
			return true;
		} catch (error) {
			const errStr = error instanceof Error ? error.message : String(error);
			if (isLocalHandoffEmptyError(errStr)) {
				this.flashNotice('info', messages.l10n_agent_handoff_local_empty());
			} else {
				this.pushNotice(
					'error',
					messages.l10n_agent_handoff_local_failed({ error: this.reason(error) }),
					'studio'
				);
			}
			return false;
		} finally {
			this.localHandoffBusy = false;
		}
	}

	/**
	 * Passaggio di consegne. Da omp 19 l'RPC `handoff` e' una compattazione in
	 * loco (`compact` in modo handoff, in background) e risponde `{}`; fino alla
	 * 18.x apriva una nuova sessione e rispondeva `{ savedPath }` o `null`.
	 */
	async handoff(customInstructions?: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (this.isCompacting) return false;
		this.setLocalCompacting(true);
		this.ownCompaction = true;
		this.compactionStopped = false;
		this.ownCompactionResult = null;
		const entryId = this.nextEntryId++;
		const entry = this.push<CompactionEntry>({
			id: entryId,
			kind: 'compaction',
			message: messages.ui_ts_session_passaggio_delle_consegne_handoff_in_corso_bce8(),
			running: true,
			startedAt: Date.now()
		});
		try {
			const res = await this.client.send<{ savedPath?: string } | null>({
				type: 'handoff',
				customInstructions: customInstructions || undefined
			});

			if (res === null || res === undefined || 'savedPath' in res) {
				this.removeEntry(entryId);
				// La nuova sessione non riceve i messaggi trattenuti nella vecchia.
				this.returnHeldPrompts();
				this.entries = [];
				this.toolEntries.clear();
				this.clearGuidedGoal();
				this.clearNativeLoop();
				this.clearStreamAsk();
				this.liveBuild.clear();
				this.assistantEntry = null;
				this.activeAssistantId = null;
				this.activityLine = null;
				this.headsUp = null;
				this.optimisticUser = null;
				this.subagents = [];
				this.todoPhases = [];
				this.todoReminder = null;
				this.renderedCustomKeys.clear();
		this.parallelRows.clear();
				this.clearQueueState();
				this.visibleCount = RENDER_WINDOW;

				await this.rebuildTranscript();
				await this.refreshState();
				void this.refreshCost();
				this.pushNotice('info', messages.ui_ts_session_handoff_completato_nuova_sessione_avviata_con_il_e2ff(), 'studio');
				return true;
			}

			this.applyCompactResult(entry, this.ownCompactionResult);
			await this.rebuildTranscript();
			await this.refreshState();
			this.promptCacheContextChanged = true;
			this.cacheWarmingLast = null;
			this.invalidateContextReport();
			void this.refreshCost();
			this.pushNotice('info', messages.l10n_agent_handoff_done(), 'studio');
			return true;
		} catch (error) {
			this.removeEntry(entryId);
			if (this.compactionStopped) return false;
			const errStr = error instanceof Error ? error.message : String(error);
			if (
				errStr.includes('Nothing to hand off') ||
				errStr.includes('Nothing to compact') ||
				errStr.includes('session too small') ||
				errStr.includes('no messages')
			) {
				this.pushNotice('info', messages.ui_ts_session_nessun_contenuto_per_l_handoff_la_sessione_129e(), 'studio');
			} else {
				this.pushNotice('error', messages.l10n_agent_handoff_failed({ error: this.reason(error) }), 'studio');
			}
			return false;
		} finally {
			this.setLocalCompacting(false);
			this.ownCompaction = false;
			this.ownCompactionResult = null;
			if (!this.isStreaming) {
				this.agentState = this.pendingUi ? 'attention' : 'idle';
			}
			void this.releaseHeldPrompts();
		}
	}

	private removeEntry(id: number): void {
		const idx = this.entries.findIndex((e) => e.id === id);
		if (idx !== -1) this.entries.splice(idx, 1);
	}

	/** Riallinea i chip locali al conteggio autorevole del server. */
	private async reconcile() {
		if (this.stateRefresh) {
			this.reconcilePending = true;
			await this.stateRefresh;
			return;
		}
		this.stateRefresh = (async () => {
			try {
				do {
					this.reconcilePending = false;
					await this.refreshState();
				} while (this.reconcilePending);
			} catch {
				// Un get_state perso non e' un errore da mostrare: il prossimo
				// evento ne provoca un altro.
			} finally {
				this.stateRefresh = null;
				this.reconcilePending = false;
			}
		})();
		await this.stateRefresh;
	}

	pushNotice(
		level: 'info' | 'warning' | 'error',
		message: string,
		source?: string,
		offerTerminal = false,
		actions?: NoticeAction[]
	) {
		// Gli avvisi mostrati all'utente vanno anche nel registro: sono la parte
		// del racconto che l'utente ha visto e sapra' indicare.
		if (level !== 'info') {
			const name = projectStore.projects.find((p) => p.id === this.projectKey)?.name ?? this.projectKey;
			studioLog.warn('notice', `${name} ${this.laneId ?? 'main'} ${level}: ${message}${source ? ` (${source})` : ''}`);
		}
		this.push({ id: this.nextEntryId++, kind: 'notice', level, message, source, offerTerminal, actions });
	}

	/** Esito di un comando di Studio: sostituisce quello precedente sopra il composer. */
	flashNotice(level: ComposerNotice['level'], message: string) {
		this.composerNotice = { id: ++this.composerNoticeSeq, level, message };
	}

	/** Chiude l'esito indicato, oppure quello corrente se `id` manca. */
	dismissComposerNotice(id?: number) {
		if (id === undefined || this.composerNotice?.id === id) this.composerNotice = null;
	}

	/** Imposta la modalita veloce (fast mode) su omp. */
	async setFastMode(enabled: boolean): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const control = resolveFastModeControl(this.model, {
			enabled: this.fastModeEnabled,
			active: this.fastModeActive,
			supported: this.fastModeSupported
		});
		if (this.fastModeSupported !== null && (control.disabled || (this.fastModeSupported === false && enabled))) {
			return false;
		}
		if (
			this.fastModeSupported === true &&
			!enabled &&
			!this.fastModeEnabled &&
			!this.fastModeActive
		) {
			return false;
		}
		const revision = ++this.stateRevision;
		try {
			const res = await this.client.send<FastModeResult>({ type: 'set_fast_mode', enabled });
			if (revision < this.lastFastRevision) return false;
			if (res) {
				this.fastModeEnabled = Boolean(res.enabled);
				this.fastModeActive = Boolean(res.active);
				this.lastFastRevision = revision;
			}
			void this.reconcile();
			return true;
		} catch (error) {
			this.flashNotice('error', this.reason(error));
			return false;
		}
	}

	/** Imposta la modalita lenta (slow mode) su omp. */
	async setSlowMode(enabled: boolean): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		try {
			const res = await this.client.send<{ enabled: boolean }>({ type: 'set_slow_mode', enabled });
			if (res && typeof res.enabled === 'boolean') {
				this.slowModeEnabled = res.enabled;
			}
			void this.reconcile();
			return true;
		} catch (error) {
			this.flashNotice('error', this.reason(error));
			return false;
		}
	}

	/** Esegue un'operazione sul goal corrente (pause, resume, drop). */
	async setGoalOp(op: 'pause' | 'resume' | 'drop'): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (op === 'resume' && this.loopActive) {
			// Riprendere il goal durante un loop farebbe girare due prosecuzioni.
			this.flashNotice('warning', messages.l10n_agent_loop_already_active());
			return false;
		}
		try {
			const res = await this.client.send<GoalResult>({ type: 'goal', op });
			if (res) {
				if (res.state !== undefined || res.goal !== undefined) {
					this.lastGoalRevision = ++this.stateRevision;
				}
				if (res.state !== undefined) {
					this.goal = res.state;
				} else if (res.goal !== undefined) {
					this.goal = res.goal
						? {
								enabled: res.goal.status === 'active',
								mode: res.goal.status === 'dropped' ? 'exiting' : 'active',
								goal: res.goal
							}
						: null;
				}
				this.syncGoalTracking();
			}
			void this.reconcile();
			return true;
		} catch (error) {
			this.flashNotice('error', this.reason(error));
			return false;
		}
	}

	pauseGoal(): Promise<boolean> {
		return this.setGoalOp('pause');
	}

	resumeGoal(): Promise<boolean> {
		return this.setGoalOp('resume');
	}

	dropGoal(): Promise<boolean> {
		return this.setGoalOp('drop');
	}

	/**
	 * La sessione e' impegnata dall'obiettivo: attivo (omp prosegue da solo fra
	 * un turno e l'altro, quindi `isStreaming` falso non vuol dire libera) o in
	 * definizione (l'intervista occupa il composer). La coda non deve partire.
	 */
	get goalHoldsSession(): boolean {
		if (this.goal?.goal.status === 'active') return true;
		const phase = this.guidedGoal?.phase;
		return phase === 'idea' || phase === 'asking' || phase === 'draft' || phase === 'starting';
	}

	/** Le modifiche a un obiettivo attivo non esistono nell'RPC strutturato. */
	async changeGoal(action: 'budget' | 'set', argument: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		if (!this.isAttached || !this.availableCommands.some(c => c.name === 'goal' && c.source === 'builtin')) {
			this.flashNotice('info', action === 'budget' ? messages.goal_slash_budget_unavailable() : messages.guided_goal_already_active());
			return false;
		}
		if (this.loopActive || this.goalCreateBusy) {
			this.flashNotice('warning', messages.guided_goal_already_active());
			return false;
		}
		this.goalCreateBusy = true;
		try {
			await this.client.send({ type: 'prompt', message: `/goal ${action} ${argument}` });
			void this.reconcile();
			return true;
		} catch (error) {
			this.flashNotice('error', this.reason(error));
			return false;
		} finally {
			this.goalCreateBusy = false;
		}
	}

	/** L'estensione `studio-goal` e' caricata: l'agente puo' proporre le risposte. */
	get goalSuggestionsAvailable(): boolean {
		return this.availableCommands.some((command) => command.name === STUDIO_GOAL_COMMAND);
	}

	/** Intervista ancora da concludere (domande o bozza da avviare). */
	get guidedGoalOpen(): boolean {
		const phase = this.guidedGoal?.phase;
		return phase === 'idea' || phase === 'asking' || phase === 'draft' || phase === 'starting';
	}

	private pushGuided(part: GuidedGoalEntry['part'], text: string, field?: GoalFieldKey): GuidedGoalEntry | null {
		const interview = this.guidedGoal;
		if (!interview) return null;
		return this.push<GuidedGoalEntry>({
			id: this.nextEntryId++,
			kind: 'guided-goal',
			part,
			interviewId: interview.id,
			text,
			field
		});
	}

	/** Mette nel transcript la domanda corrente (testo dell'agente se c'e'). */
	private askCurrentGuidedQuestion(intro = false): void {
		const interview = this.guidedGoal;
		if (!interview) return;
		if (interview.phase === 'idea') {
			this.pushGuided('question', messages.guided_goal_q_idea());
			return;
		}
		const question = currentQuestion(interview);
		if (!question) return;
		const text = intro ? `${messages.guided_goal_intro()} ${question.question}` : question.question;
		this.pushGuided('question', text, question.field);
	}

	/**
	 * Avvia l'intervista. Rifiutata con un obiettivo gia' presente (omp ne tiene
	 * uno per sessione) e in Laboratorio; un'intervista aperta resta quella.
	 */
	startGuidedGoal(idea: string): boolean {
		if (this.labConfig) {
			this.flashNotice('info', messages.guided_goal_lab_unavailable());
			return false;
		}
		if (this.guidedGoalBlocked()) return false;
		if (this.guidedGoalOpen) {
			this.flashNotice('info', messages.guided_goal_already_open());
			return false;
		}
		const id = `gg-${Date.now().toString(36)}-${++this.guidedGoalSeq}`;
		this.guidedGoal = startInterview(id, idea);
		this.pushGuided('command', idea.trim());
		this.askCurrentGuidedQuestion(true);
		this.requestGoalSuggestions();
		return true;
	}

	private guidedGoalBlocked(): boolean {
		if (this.loopActive) {
			// La continuazione nativa del goal e il loop non devono girare insieme.
			this.flashNotice('warning', messages.l10n_agent_loop_already_active());
			return true;
		}
		const status = this.goal?.goal.status;
		if (status && status !== 'complete' && status !== 'dropped') {
			this.flashNotice('warning', messages.guided_goal_already_active());
			return true;
		}
		return false;
	}

	/** Proposte dell'agente con un turno a margine dell'estensione (facoltativo). */
	private requestGoalSuggestions(): void {
		const interview = this.guidedGoal;
		if (!interview || !this.goalSuggestionsAvailable || !this.isReady || this.exited) return;
		if (interview.phase !== 'asking') return; // senza idea non c'e' niente da proporre
		this.guidedGoal = { ...interview, agent: 'pending' };
		const command = suggestCommand(interview.id, interview.idea, getLocale());
		this.client.send({ type: 'prompt', message: command }).catch(() => {
			if (this.guidedGoal?.id === interview.id) this.guidedGoal = { ...this.guidedGoal, agent: 'failed' };
		});
		if (this.guidedGoalTimer) clearTimeout(this.guidedGoalTimer);
		// Il turno a margine puo' non arrivare mai (estensione vecchia, provider lento):
		// dopo un minuto l'intervista resta con le proposte fisse, senza attese.
		this.guidedGoalTimer = setTimeout(() => {
			this.guidedGoalTimer = null;
			if (this.guidedGoal?.id === interview.id && this.guidedGoal.agent === 'pending') {
				this.guidedGoal = { ...this.guidedGoal, agent: 'failed' };
			}
		}, 60_000);
	}

	private applyStudioGoalStatus(text: string | undefined): void {
		const status = parseStudioGoalStatus(text);
		const interview = this.guidedGoal;
		if (!status || !interview || status.requestId !== interview.id) return;
		if (this.guidedGoalTimer) {
			clearTimeout(this.guidedGoalTimer);
			this.guidedGoalTimer = null;
		}
		if (status.type === 'error') {
			this.guidedGoal = { ...interview, agent: 'failed' };
			return;
		}
		const merged = mergeAgentSuggestions(interview, status.suggestions);
		this.guidedGoal = merged;
		// La domanda corrente nel transcript prende il testo dell'agente.
		const question = currentQuestion(merged);
		if (question?.fromAgent) {
			for (let index = this.entries.length - 1; index >= 0; index--) {
				const entry = this.entries[index];
				if (entry.kind === 'guided-goal' && entry.interviewId === merged.id && entry.part === 'question') {
					if (entry.field === question.field) {
						const intro = merged.step === 0 ? `${messages.guided_goal_intro()} ` : '';
						entry.text = `${intro}${question.question}`;
					}
					break;
				}
			}
		}
	}

	/**
	 * Risposta alla domanda corrente: un'opzione proposta (`value`) o testo
	 * libero. Il testo libero che non si lascia interpretare resta comunque la
	 * risposta: la bozza segnala cosa manca prima dell'avvio.
	 */
	answerGuidedGoal(answer: GoalAnswerValue | string): void {
		let interview = this.guidedGoal;
		if (!interview) return;
		if (interview.phase === 'idea') {
			if (typeof answer !== 'string' || !answer.trim()) return;
			interview = setIdea(interview, answer);
			this.guidedGoal = interview;
			this.pushGuided('answer', answer.trim());
			this.askCurrentGuidedQuestion(true);
			this.requestGoalSuggestions();
			return;
		}
		const question = currentQuestion(interview);
		if (!question) return;
		let value: GoalAnswerValue | null;
		let shown: string;
		if (typeof answer === 'string') {
			const text = answer.trim();
			if (!text) return;
			value = parseFreeAnswer(question.field, text);
			shown = text;
		} else {
			value = answer;
			shown = describeAnswer(answer);
		}
		this.pushGuided('answer', shown, question.field);
		if (!value) {
			// Niente da ricavare (per esempio un tetto senza numeri): resta da sistemare nella bozza.
			this.guidedGoal = { ...skipCurrent(interview), answers: { ...interview.answers, [question.field]: shown } };
		} else {
			this.guidedGoal = answerCurrent(interview, value);
		}
		this.afterGuidedAnswer();
	}

	skipGuidedGoalQuestion(): void {
		const interview = this.guidedGoal;
		if (!interview || interview.phase !== 'asking') return;
		const question = currentQuestion(interview);
		this.pushGuided('answer', messages.guided_goal_skipped(), question?.field);
		this.guidedGoal = skipCurrent(interview);
		this.afterGuidedAnswer();
	}

	private afterGuidedAnswer(): void {
		const interview = this.guidedGoal;
		if (!interview) return;
		if (interview.phase === 'asking') {
			this.askCurrentGuidedQuestion();
			return;
		}
		if (interview.phase === 'draft') {
			this.pushGuided('question', messages.guided_goal_draft_intro());
			this.pushGuided('draft', '');
		}
	}

	/**
	 * La ricostruzione del transcript da omp non conosce l'intervista (vive solo
	 * in Studio): se e' ancora aperta, la domanda corrente o la bozza tornano in
	 * coda, altrimenti la bozza da avviare sparirebbe.
	 */
	private restoreGuidedGoalEntries(): void {
		const interview = this.guidedGoal;
		if (!interview || !this.guidedGoalOpen) return;
		if (interview.phase === 'draft' || interview.phase === 'starting') {
			this.pushGuided('question', messages.guided_goal_draft_intro());
			this.pushGuided('draft', '');
		} else {
			this.askCurrentGuidedQuestion();
		}
	}

	/** Correzioni fatte nella card della bozza. */
	updateGuidedGoalDraft(draft: GoalDraft): void {
		const interview = this.guidedGoal;
		if (!interview || interview.phase !== 'draft') return;
		this.guidedGoal = { ...interview, draft };
	}

	cancelGuidedGoal(): void {
		const interview = this.guidedGoal;
		if (!interview || !this.guidedGoalOpen || interview.phase === 'starting') return;
		this.pushGuided('note', messages.guided_goal_cancelled());
		this.guidedGoal = { ...interview, phase: 'cancelled' };
		if (this.guidedGoalTimer) {
			clearTimeout(this.guidedGoalTimer);
			this.guidedGoalTimer = null;
		}
	}

	private clearGuidedGoal(): void {
		if (this.guidedGoalTimer) clearTimeout(this.guidedGoalTimer);
		this.guidedGoalTimer = null;
		this.guidedGoal = null;
	}

	/** «Avvia»: crea l'obiettivo su omp solo se i controlli bloccanti sono passati. */
	async launchGuidedGoal(): Promise<boolean> {
		const interview = this.guidedGoal;
		if (!interview || interview.phase !== 'draft' || !canLaunch(interview.draft)) return false;
		if (this.guidedGoalBlocked()) return false;
		this.guidedGoal = { ...interview, phase: 'starting' };
		const draft = interview.draft;
		const created = await this.createGoal(goalMarkdown(draft), draft.tokenBudget ?? undefined, draft.attempts);
		const current = this.guidedGoal;
		if (!current || current.id !== interview.id) return created;
		if (!created) {
			this.guidedGoal = { ...current, phase: 'draft' };
			return false;
		}
		this.guidedGoal = { ...current, phase: 'started' };
		this.pushGuided('started', draft.objective);
		return true;
	}

	/**
	 * `goal create` su omp. L'obiettivo prosegue da solo fra un turno e l'altro
	 * perche' l'overlay di Studio abilita `goal.continuationModes: rpc`.
	 */
	async createGoal(objective: string, tokenBudget?: number, attemptCap?: number | null): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		const text = objective.trim();
		if (!text) return false;
		if (this.goalCreateBusy) return false;
		if (this.guidedGoalBlocked()) return false;
		this.goalCreateBusy = true;
		try {
			const res = await this.client.send<GoalResult>({
				type: 'goal',
				op: 'create',
				objective: text,
				token_budget: tokenBudget && tokenBudget > 0 ? Math.round(tokenBudget) : undefined
			});
			if (res?.state !== undefined || res?.goal !== undefined) {
				this.lastGoalRevision = ++this.stateRevision;
			}
			if (res?.state !== undefined) this.goal = res.state;
			this.syncGoalTracking();
			if (attemptCap !== undefined) this.goalAttemptCap = attemptCap ?? null;
			void this.reconcile();
			trackUsage('chat_goal');
			return true;
		} catch (error) {
			this.flashNotice('error', messages.guided_goal_create_failed({ error: this.reason(error) }));
			return false;
		} finally {
			this.goalCreateBusy = false;
		}
	}

	/** Nuovo obiettivo (o nessuno): i tentativi ripartono da zero, il tetto si rilegge dal testo. */
	private syncGoalTracking(): void {
		const goal = this.goal?.goal ?? null;
		const id = goal?.id ?? null;
		if (id === this.goalTrackedId) return;
		this.goalTrackedId = id;
		this.goalAttempts = 0;
		this.goalAttemptOpen = false;
		this.goalAttemptCap = goal ? parseAttemptCap(goal.objective) : null;
	}

	/** Un tentativo e' un giro dell'agente con l'obiettivo attivo. */
	private noteGoalAttemptStart(): void {
		if (this.goal?.goal.status !== 'active' || this.goalAttemptOpen) return;
		this.goalAttemptOpen = true;
		this.goalAttempts += 1;
	}

	/**
	 * Fine del giro: al tetto di tentativi l'obiettivo va in pausa, perche' omp
	 * conosce solo il budget di token e altrimenti continuerebbe.
	 */
	private noteGoalAttemptEnd(aborted: boolean): void {
		if (!this.goalAttemptOpen) return;
		this.goalAttemptOpen = false;
		if (aborted) return;
		if (shouldPauseForCap(this.goalAttempts, this.goalAttemptCap, this.goal?.goal.status)) {
			void this.pauseGoal().then((paused) => {
				if (paused) {
					this.pushNotice('info', messages.goal_banner_cap_reached({ count: this.goalAttempts }), 'studio');
				}
			});
		}
	}

	/**
	 * Interrompe l'esecuzione di un singolo subagente senza abortire la sessione principale.
	 */
	async cancelSubagent(subagentId: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		try {
			const res = await this.client.send<CancelSubagentResult>({
				type: 'cancel_subagent',
				subagentId
			});
			if (res && res.cancelled === false) {
				this.pushNotice('info', messages.subagent_notice_already_stopped({ id: subagentId }), 'subagent');
				return false;
			}
			return true;
		} catch (error) {
			this.pushNotice('error', messages.subagent_notice_cancel_failed({ id: subagentId, error: this.reason(error) }), 'subagent');
			return false;
		}
	}

	/**
	 * Invia un messaggio di steering a un subagente in esecuzione.
	 */
	async steerSubagent(subagentId: string, message: string): Promise<boolean> {
		if (this.sleeping || this.wakeAwaitingReady) await this.wakeIfSleeping();
		try {
			await this.client.send({
				type: 'steer_subagent',
				subagentId,
				message
			});
			return true;
		} catch (error) {
			this.pushNotice('error', messages.subagent_notice_steer_failed({ id: subagentId, error: this.reason(error) }), 'subagent');
			return false;
		}
	}

	/** Righe nuove della trascrizione di un subagente; `null` se non c'e' piu'. */
	async readSubagentTranscript(subagentId: string, fromByte: number): Promise<SubagentTranscript | null> {
		const file = this.sessionFile;
		if (!file) return null;
		return this.invoke<SubagentTranscript | null>('session_subagent_transcript', { sessionFile: file, subagentId, fromByte });
	}

	/** Ultimo passo e file modificati di un subagente fermo (VSUB-010). */
	async readSubagentTrace(subagentId: string, untilMs?: number): Promise<SubagentTraceEvidence | null> {
		const file = this.sessionFile;
		if (!file) return null;
		try {
			return await this.invoke<SubagentTraceEvidence | null>('session_subagent_trace', {
				sessionFile: file,
				subagentId,
				untilMs: untilMs ?? null
			});
		} catch (error) {
			// La causa resta comunque leggibile: mancano solo i dettagli.
			console.warn('Errore lettura traccia subagente:', error);
			return null;
		}
	}

	/**
	 * Legge via IPC il costo totale sostenuto dai subagenti scansionando i transcript su disco.
	 */
	async refreshSubagentCost(): Promise<void> {
		// PERF-020: una lettura in volo non si sovrappone; pero' l'ultima
		// richiesta arrivata nel frattempo fa un giro in piu' sul file corrente.
		if (this.subagentCostRefresh) {
			this.subagentCostQueued = true;
			return this.subagentCostRefresh;
		}
		if (!this.sessionFile) return;
		const { promise: pending, resolve: done } = Promise.withResolvers<void>();
		this.subagentCostRefresh = pending;
		try {
			do {
				this.subagentCostQueued = false;
				const file: string | null = this.sessionFile;
				if (!file) break;
				try {
					const cost = await this.invoke<number>('session_subagent_cost', { sessionFile: file });
					// Una risposta per una sessione diversa da quella corrente non vale.
					if (this.sessionFile === file && typeof cost === 'number' && Number.isFinite(cost)) {
						this.subagentCost = cost;
					}
				} catch (error) {
					console.warn('Errore lettura costo subagenti:', error);
				}
			} while (this.subagentCostQueued);
		} finally {
			this.subagentCostRefresh = null;
			done();
		}
	}

	/**
	 * Restituisce l'istanza **dentro** l'array reattivo, non quella passata:
	 * `$state` avvolge in un proxy cio' che entra nell'array, e mutare
	 * l'oggetto originale non emette alcun segnale. Chi deve aggiornare una
	 * entry piu' tardi (streaming, risultato di un tool) tiene questa.
	 */
	private push<T extends TranscriptEntry>(entry: T): T {
		this.entries.push(entry);
		return this.entries[this.entries.length - 1] as T;
	}

	/**
	 * Accoda una tessera di atterraggio corsia (Lane Landing) nel transcript.
	 */
	pushLaneLanding(landingId: string): LaneLandingEntry {
		return this.push<LaneLandingEntry>({
			id: this.nextEntryId++,
			kind: 'lane-landing',
			landingId
		});
	}

	private lastOfKind(kind: 'compaction'): CompactionEntry | null {
		for (let index = this.entries.length - 1; index >= 0; index--) {
			const entry = this.entries[index];
			if (entry.kind === kind) return entry;
		}
		return null;
	}

	private reason(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}
}
