// Mirror scritti a mano dei soli campi del protocollo RPC che Studio consuma.
//
// Perche' a mano e non generati dal repo di `omp`: generarli vincolerebbe
// Studio a una versione precisa del CLI, e il contratto qui e' esplicitamente
// tollerante — ogni campo opzionale e' un campo che una versione diversa puo'
// non mandare. La forma di `details` per tool e' documentata in
// `ricerca/TOOL-DETAILS.md`, rilevata sul filo e non dedotta.

/* ---------------------------------------------------------------- comandi */

export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type StreamingBehavior = 'steer' | 'followUp';
export type QueueMode = 'all' | 'one-at-a-time';
export type InterruptMode = 'immediate' | 'wait';
export type SubagentSubscription = 'off' | 'progress' | 'events';
export type QueuedMessageQueue = 'steering' | 'followUp';
export type CacheWarmingMode = 'off' | 'streaming' | 'idle';
export type GoalOp = 'get' | 'create' | 'resume' | 'pause' | 'drop';
/** Stati emessi da omp per una cattura di dettatura locale (`dictation_state`). */
export type DictationState = 'starting' | 'recording' | 'transcribing';
/** Fase lato Studio: `idle` quando non c'e' una cattura legata a questa sessione. */
export type DictationPhase = 'idle' | DictationState;

/** Immagine sul filo: `data` e' base64 **nudo**, non un data-URL. */
export interface ImageContent {
	type: 'image';
	data: string;
	mimeType: string;
	detail?: 'low' | 'high' | 'auto';
}

/** Sottoinsieme di `RpcCommand` usato da Studio. */
export type RpcCommand =
	| { type: 'prompt'; message: string; images?: ImageContent[]; streamingBehavior?: StreamingBehavior }
	| { type: 'abort' }
	| { type: 'new_session'; parentSession?: string }
	// Diramazioni (omp 18.8): `fork` copia la sessione intera o fino a `entryId`,
	// `branch` riparte dal genitore di un messaggio utente; entrambi aprono un file nuovo.
	| { type: 'fork'; entryId?: string }
	| { type: 'branch'; entryId: string }
	| { type: 'get_entries'; since?: string }
	| { type: 'get_tree' }
	// Domande a margine (omp 18.6.3+): risposta in streaming con `btw_delta`/`btw_record`.
	| { type: 'btw'; question: string; recordId?: string; inject?: boolean }
	| { type: 'btw_cancel'; recordId?: string }
	| { type: 'get_btw_history' }
	| { type: 'get_state' }
	| { type: 'get_available_commands' }
	| { type: 'get_messages_page'; cursor?: string; limit?: number }
	| { type: 'get_session_stats' }
	| { type: 'get_available_models' }
	| { type: 'set_model'; provider: string; modelId: string }
	| { type: 'cycle_model' }
	| { type: 'set_thinking_level'; level: ThinkingLevel }
	| { type: 'set_steering_mode'; mode: QueueMode }
	| { type: 'set_follow_up_mode'; mode: QueueMode }
	| { type: 'set_interrupt_mode'; mode: InterruptMode }
	| { type: 'set_subagent_subscription'; level: SubagentSubscription }
	| { type: 'get_subagents' }
	| { type: 'get_subagent_messages'; subagentId?: string; sessionFile?: string; fromByte?: number }
	| { type: 'compact'; customInstructions?: string }
	| { type: 'handoff'; customInstructions?: string; local?: boolean }
	| { type: 'set_session_name'; name: string }
	| { type: 'bash'; command: string }
	| { type: 'abort_bash' }
	// Dettatura locale (omp 19.8.9+): il microfono lo apre il processo della sessione.
	| { type: 'dictation_start'; captureId: string }
	| { type: 'dictation_stop' }
	| { type: 'steer'; message: string; images?: ImageContent[] }
	| { type: 'follow_up'; message: string; images?: ImageContent[] }
	| { type: 'remove_queued_message'; message: string; queue: QueuedMessageQueue }
	| { type: 'promote_queued_message'; message: string }
	| { type: 'abort_and_restore_queue' }
	| { type: 'set_fast_mode'; enabled: boolean }
	| { type: 'set_slow_mode'; enabled: boolean }
	| { type: 'set_cache_warming'; mode: CacheWarmingMode }
	| { type: 'goal'; op: GoalOp; objective?: string; token_budget?: number }
	| { type: 'set_ask_dialog'; enabled: boolean }
	| { type: 'cancel_subagent'; subagentId: string }
	| { type: 'steer_subagent'; subagentId: string; message: string }
	| { type: 'get_logout_accounts'; providerId: string }
	| { type: 'logout'; providerId: string; credentialId: number }
	| { type: 'get_login_providers' }
	| { type: 'login'; providerId: string };

/** Risposta a un comando: `code` e' presente sui fallimenti tipizzati. */
export interface RpcResponse {
	id?: string;
	type: 'response';
	command: string;
	success: boolean;
	data?: unknown;
	error?: string;
	code?: string;
}

/* ------------------------------------------------------------------ stato */

/** Durata nominale in secondi delle fasce di prompt cache dichiarate dal catalogo del modello. */
export interface ModelPromptCache {
	short?: number;
	long?: number;
}

export interface ModelInfo {
	id?: string;
	name?: string;
	provider?: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	thinking?: boolean | string[] | { mode?: string; efforts?: string[] };
	input?: string[];
	/** Campi del modello di omp che decidono quali livelli di servizio (/fast, /slow) valgono. */
	api?: string;
	serviceTiers?: string[];
	identity?: { class?: string };
	promptCache?: ModelPromptCache;
}

/** Verifica se il modello supporta l'elaborazione di immagini. */
export function modelSupportsImages(model?: ModelInfo | null): boolean {
	if (!model) return true;
	if (Array.isArray(model.input)) {
		return model.input.includes('image');
	}
	return true;
}

/** Verifica se il modello supporta il reasoning/thinking configurabile. */
export function modelSupportsReasoning(model?: ModelInfo | null): boolean {
	if (!model) return false;
	if (model.reasoning === true) return true;
	if (Array.isArray(model.thinking)) return model.thinking.length > 0;
	if (model.thinking && typeof model.thinking === 'object') {
		return Boolean(model.thinking.mode || (model.thinking.efforts && model.thinking.efforts.length > 0));
	}
	return Boolean(model.thinking);
}

export interface ContextUsage {
	tokens?: number;
	contextWindow?: number;
	/** Scala 0-100, non 0-1. */
	percent?: number;
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'abandoned';

export interface TodoItem {
	id?: string;
	content: string;
	status: TodoStatus;
}

export interface TodoPhase {
	id?: string;
	name: string;
	tasks: TodoItem[];
}

export interface RpcSessionState {
	model?: ModelInfo;
	thinkingLevel?: ThinkingLevel;
	isStreaming?: boolean;
	isCompacting?: boolean;
	steeringMode?: QueueMode;
	followUpMode?: QueueMode;
	interruptMode?: InterruptMode;
	sessionFile?: string;
	sessionId?: string;
	sessionName?: string;
	messageCount?: number;
	queuedMessageCount?: number;
	/** omp 18.4.4+: testo dei chip in coda, accettato tale e quale da `remove_queued_message`. */
	queuedMessages?: QueuedMessagesState;
	todoPhases?: TodoPhase[];
	contextUsage?: ContextUsage;
	autoCompactionEnabled?: boolean;
	fastModeEnabled?: boolean;
	/** `false` con `fastModeEnabled` vuol dire: richiesto ma non applicabile al modello attivo. */
	fastModeActive?: boolean;
	/** Se accendere Fast cambia le richieste del modello attivo; assente sui motori precedenti. */
	fastModeSupported?: boolean;
	slowModeSupported?: boolean;
	slowModeEnabled?: boolean;
	slowModeScope?: 'session' | 'global';
	usageLimit?: UsageLimitState;
	goal?: GoalModeState | null;
	/** Modalita' Piano nativa di omp (assente prima di 19.8). */
	planModeEnabled?: boolean;
	/** Loop mode nativo di omp; `null` spento (assente prima di 19.8). */
	loop?: RpcLoopState | null;
	/** omp 18.8+: job in background o consegne che possono ancora risvegliare la sessione. */
	hasPendingAsyncWork?: boolean;
	/** omp 18.8+: stesso predicato di `session_settled` (nessun run, coda vuota, nessun job). */
	isSettled?: boolean;
	/** omp 19.8.9+: `dictation_start` puo' partire (stt attivo e modello compatibile). Assente sui motori precedenti. */
	dictationAvailable?: boolean;
}

/* ------------------------------------------------- coda, limiti, obiettivi */

export interface QueuedMessagesState {
	steering: string[];
	followUp: string[];
}

export interface RemoveQueuedMessageResult {
	removed: boolean;
	images?: ImageContent[];
	imagesDropped?: boolean;
}

export interface RestoredQueuedMessage {
	text: string;
	images?: ImageContent[];
}

/** Input in coda ritirato prima dell'abort, dal piu' vecchio. */
export interface AbortAndRestoreQueueResult {
	steering: RestoredQueuedMessage[];
	followUp: RestoredQueuedMessage[];
	imagesDropped?: boolean;
	truncated?: boolean;
}

export interface FastModeResult {
	enabled: boolean;
	active: boolean;
}

export interface DictationStopResult {
	text: string;
}

export interface CancelSubagentResult {
	cancelled: boolean;
}

export type UsageLimitState =
	| { stage: 'low_priority'; resetsAtSec: number; allowanceLeftPercent?: number }
	| { stage: 'wrap_up'; resetsAtSec?: number; extraUsage: boolean };

export type GoalStatus = 'active' | 'paused' | 'budget-limited' | 'complete' | 'dropped';

export interface Goal {
	id: string;
	objective: string;
	status: GoalStatus;
	tokenBudget?: number;
	tokensUsed: number;
	timeUsedSeconds: number;
	createdAt: number;
	updatedAt: number;
}

export interface GoalModeState {
	enabled: boolean;
	mode: 'active' | 'exiting';
	reason?: 'completed';
	goal: Goal;
}

/** Loop mode nativo di omp (`get_state.loop` / `loop_updated`); `null` spento. */
export type RpcLoopStateKind = 'waiting' | 'running' | 'paused';

export type RpcLoopLimitState =
	| { kind: 'iterations'; initial: number; remaining: number }
	| { kind: 'duration'; durationMs: number; deadlineMs: number };

export interface RpcLoopConditionState {
	command: string;
	until: boolean;
}

export interface RpcLoopState {
	state: RpcLoopStateKind;
	limit?: RpcLoopLimitState;
	condition?: RpcLoopConditionState;
}

/** Esito di ogni op di `goal`: entrambi null quando la sessione non ha obiettivo. */
export interface GoalResult {
	goal: Goal | null;
	state: GoalModeState | null;
}

export interface LogoutAccount {
	credentialId: number;
	provider: string;
	label: string;
	detail: string;
	type: 'api_key' | 'oauth';
	active: boolean;
}

export type CacheWarmingPhase = 'streaming' | 'idle';
export type CacheWarmingOutcome = 'hit' | 'miss' | 'error' | 'aborted';

export interface AvailableCommand {
	name: string;
	description?: string;
	aliases?: string[];
	source?: string;
	input?: { hint?: string };
	subcommands?: { name: string; description?: string }[];
}

/** Provider OAuth disponibile per login, con stato di autenticazione corrente. */
export interface LoginProviderInfo {
	id: string;
	name: string;
	available: boolean;
	authenticated: boolean;
}

/* --------------------------------------------------------------- messaggi */

export interface UsageCost {
	total?: number;
}

/** Ripartizione per durata dei token scritti in prompt cache (es. Anthropic `cache_creation`). */
export interface MessageUsageCttl {
	ephemeral5m?: number;
	ephemeral1h?: number;
}

export interface MessageUsage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cttl?: MessageUsageCttl;
	cost?: UsageCost;
}

/**
 * Blocco di contenuto. Tipo di confine deliberatamente permissivo: ogni
 * campo e' opzionale perche' quale campo esista dipende da `type`, e una
 * unione discriminata qui costringerebbe a un cast per ogni lettura di un
 * campo che una versione diversa di omp potrebbe non mandare.
 *
 * `type` osservati: `text`, `thinking`, `image`, `toolCall`, `toolResult`.
 */
export interface ContentBlock {
	type: string;
	text?: string;
	thinking?: string;
	thinkingSignature?: string;
	/** `image`: base64 nudo. */
	data?: string;
	mimeType?: string;
	/** `toolCall` */
	id?: string;
	name?: string;
	arguments?: Record<string, unknown>;
	intent?: string;
	/** `toolResult` */
	toolCallId?: string;
	content?: ContentBlock[];
	details?: unknown;
	isError?: boolean;
}

export interface AgentMessage {
	role: 'user' | 'assistant' | 'toolResult' | 'developer' | 'custom' | string;
	/** Tipo personalizzato inviato da omp su ogni messaggio `role: "custom"`. */
	customType?: string;
	/**
	 * Se false, il messaggio e' una direttiva interna per il modello e non
	 * un'informazione diretta per l'utente (mostrato solo in modalita' diagnostica).
	 */
	display?: boolean;
	/** I messaggi `custom` portano una stringa, non blocchi. */
	content?: ContentBlock[] | string;
	provider?: string;
	model?: string;
	usage?: MessageUsage;
	stopReason?: string;
	errorMessage?: string;
	timestamp?: number;
	/** Solo messaggi assistente: durata della richiesta e attesa del primo token, in ms. */
	duration?: number;
	ttft?: number;
	attribution?: string;
	/** Presente sui messaggi `toolResult`: identifica la card da riempire. */
	toolCallId?: string;
	toolName?: string;
	details?: unknown;
	isError?: boolean;
	synthetic?: boolean;
	steering?: boolean;
	/** Presente sui messaggi `compactionSummary`. */
	summary?: string;
	shortSummary?: string;
	tokensBefore?: number;
	tokensAfter?: number;
	method?: string;
}
/**
 * Statistiche di sessione, verificate su omp 17.2.1: `cost` e' un numero al
 * primo livello. Le chiavi restano opzionali perche' cambiano per versione e
 * il chip del costo non e' un invariante.
 */
export interface SessionStats {
	sessionId?: string;
	sessionFile?: string;
	totalMessages?: number;
	userMessages?: number;
	assistantMessages?: number;
	toolCalls?: number;
	toolResults?: number;
	premiumRequests?: number;
	tokens?: Record<string, number>;
	contextUsage?: ContextUsage;
	totalCost?: number;
	cost?: number | UsageCost;
	usage?: MessageUsage;
}

export interface AgentToolResult {
	content?: ContentBlock[];
	details?: unknown;
	isError?: boolean;
}

/* ------------------------------------------------------------------ eventi */

export interface AssistantMessageEvent {
	type: string;
	contentIndex?: number;
	/** Presente sui frame `*_end`: e' il testo autorevole del blocco. */
	content?: string;
	/** Presente su `image_end`: il tipo reale, non sempre PNG. */
	mimeType?: string;
	toolCall?: { id: string; name: string; arguments?: Record<string, unknown> };
	/** Argomenti parziali prima di `toolcall_end`; non sono mai una richiesta rispondibile. */
	delta?: string;
	partial?: AgentMessage;
}

export type AsyncJobStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface AgentProgress {
	index?: number;
	id?: string;
	/** ID effettivo del job nell'AsyncJobManager; differisce da `id` se la registrazione risolve una collisione. */
	jobId?: string;
	agent?: string;
	agentSource?: string;
	modelRole?: string;
	/** Selettore `provider/modello` effettivamente servito, aggiornato da omp durante il lavoro. */
	resolvedModel?: string;
	resolvedThinkingLevel?: string;
	/** Vero se omp ha servito un modello di ripiego al posto di quello richiesto. */
	resolvedModelIsFallback?: boolean;
	contextTokens?: number;
	contextWindow?: number;
	/** Retry automatico in corso; omp lo azzera (campo assente) a retry concluso. */
	retryState?: { attempt: number; maxAttempts: number; delayMs?: number; errorMessage?: string; startedAtMs?: number };
	status?: 'pending' | 'running' | 'completed' | 'failed' | 'aborted';
	task?: string;
	assignment?: string;
	description?: string;
	lastIntent?: string;
	recentTools?: { tool?: string; args?: string; endMs?: number }[];
	recentOutput?: string[];
	toolCount?: number;
	requests?: number;
	tokens?: number;
	cost?: number;
	durationMs?: number;
	/** Radice del payload, non di `progress`: serve al cassetto per leggere. */
	sessionFile?: string;
	parentToolCallId?: string;
}

export interface SubagentLifecyclePayload {
	id?: string;
	agent?: string;
	agentSource?: string;
	parentToolCallId?: string;
	detached?: boolean;
	description?: string;
	status?: string;
	sessionFile?: string;
	index?: number;
}

export interface SubagentProgressPayload extends SubagentLifecyclePayload {
	task?: string;
	assignment?: string;
	progress?: AgentProgress;
}

export interface AsyncResultJobDetails {
	jobId: string;
	type?: 'bash' | 'task' | 'eval';
	/** Stato nativo del job (omp >= 18.9.0): evita di dedurlo dal testo dell'envelope. */
	status?: AsyncJobStatus;
	/** Identita' del subagente figlio nel registro (omp >= 18.9.0); resta invariata anche quando `jobId` riceve un suffisso anti-collisione. */
	agentId?: string;
	label?: string;
	durationMs?: number;
}

export interface AsyncResultDetails {
	jobs: AsyncResultJobDetails[];
}

export interface IrcIncomingDetails {
	id: string;
	from: string;
	message: string;
	replyTo?: string;
}

export interface IrcAutoreplyDetails {
	to: string;
	body: string;
	replyTo?: string;
}

/**
 * Frame in uscita da `omp`, piu' i due coniati dal trasporto di Studio.
 * Volutamente aperto: una versione di `omp` che aggiunge un frame non deve
 * rompere il client, e il riduttore ignora quello che non conosce.
 */
export interface AgentSessionEvent {
	type: string;
	/** `message_update` */
	assistantMessageEvent?: AssistantMessageEvent;
	/**
	 * `message_*`, `turn_end` e `irc_message` portano un `AgentMessage`
	 * (per `irc_message` un messaggio custom con `customType` e `details`);
	 * solo `notice` e `command_output` portano una stringa sulla stessa
	 * chiave. Il riduttore restringe caso per caso invece di fidarsi.
	 */
	message?: AgentMessage | string;
	text?: string;
	output?: string;
	messages?: AgentMessage[];
	/** `agent_end`: terminale quando `!== false`. */
	isTerminal?: boolean;
	/** `agent_end` (omp 18.8+): l'agente ha ceduto il turno; assente nei runtime vecchi. */
	yielded?: boolean;
	/** `agent_end` (omp 18.8+): fine non terminale che solo un job in background puo' riprendere. */
	awaitingAsyncWork?: boolean;
	/** `prompt_result` (omp 18.8+): la sessione era gia' quieta al momento dello yield. */
	sessionSettled?: boolean;
	/** `dictation_state`, `dictation_transcript`, `dictation_levels`, `dictation_end` (omp 19.8.9+): cattura di riferimento. */
	captureId?: string;
	/** `tool_execution_*` */
	toolCallId?: string;
	toolName?: string;
	args?: Record<string, unknown>;
	intent?: string;
	result?: AgentToolResult;
	partialResult?: AgentToolResult;
	/** `notice` */
	level?: string;
	source?: string;
	/** `todo_updated`: elenco completo, anche vuoto. */
	phases?: TodoPhase[];
	/** `todo_reminder` */
	todos?: TodoItem[];
	/** `todo_reminder` */
	attempt?: number;
	/** `todo_reminder` */
	maxAttempts?: number;
	/** `model_changed`, `thinking_level_changed` */
	model?: ModelInfo | string;
	thinkingLevel?: ThinkingLevel;
	/** `subagent_*` */
	payload?: SubagentProgressPayload;
	/** `available_commands_update` */
	commands?: AvailableCommand[];
	/** `studio_delta` */
	kind?: 'text' | 'thinking' | 'toolcall' | string;
	contentIndex?: number;
	delta?: string;
	/** `studio_exit` */
	code?: number | null;
	stderr?: string[];
	/** `error`, `agent_error`, `studio_error`, `extension_error` */
	error?: string;
	reason?: string;
	extensionPath?: string;
	/** `queue_update` */
	steering?: string[];
	followUp?: string[];
	/** `cache_warming_start` / `cache_warming_end` */
	phase?: CacheWarmingPhase;
	/** `btw_record`: record intero della domanda a margine (vedi `btw.ts`). */
	record?: unknown;
	/** `btw_delta`: argomento a cui appartiene `delta`. */
	recordId?: string;
	provider?: string;
	outcome?: CacheWarmingOutcome;
	warmingStopReason?: string;
	usage?: MessageUsage;
	/** `goal_updated` */
	goal?: Goal | null;
	state?: GoalModeState;
	/** `loop_updated`: stato del loop nativo, `null` quando finisce. */
	loop?: RpcLoopState | null;
	[key: string]: unknown;
}

/* --------------------------------------------------------- UI estensioni */

export type ExtensionUiMethod =
	| 'select'
	| 'confirm'
	| 'input'
	| 'editor'
	| 'cancel'
	| 'notify'
	| 'setStatus'
	| 'setWidget'
	| 'setTitle'
	| 'set_editor_text'
	| 'open_url'
	| 'ask';

/** Una domanda di `ask` (omp 18.4.9+, dopo `set_ask_dialog`). "Altro" non e' tra le opzioni: il testo libero c'e' sempre. */
export interface AskDialogQuestion {
	id: string;
	question: string;
	header?: string;
	options: { label: string; description?: string; preview?: string }[];
	multi?: boolean;
	/** Indice in `options` della scelta consigliata. */
	recommended?: number;
}

export interface AskDialogAnswer {
	id: string;
	/** Etichette esatte delle opzioni scelte. */
	selectedOptions: string[];
	customInput?: string;
}

export interface ExtensionUiRequest {
	type: 'extension_ui_request';
	id: string;
	method: ExtensionUiMethod;
	title?: string;
	message?: string;
	options?: string[];
	optionDetails?: { description?: string }[];
	placeholder?: string;
	prefill?: string;
	timeout?: number;
	/** `cancel`: chiude la richiesta indicata senza risposta. */
	targetId?: string;
	/** `open_url` */
	url?: string;
	launchUrl?: string;
	/** `setStatus` (omp 18.x): `statusText` assente o vuoto toglie la voce. */
	statusKey?: string;
	statusText?: string;
	/** `setWidget`: `widgetLines` assente toglie il widget. */
	widgetKey?: string;
	widgetLines?: string[];
	widgetPlacement?: 'aboveEditor' | 'belowEditor';
	/** `notify`: livello dell'avviso (`info`, `warning`, `error`). */
	notifyType?: string;
	content?: unknown;
	/** `ask` */
	questions?: AskDialogQuestion[];
	level?: string;
}

export type ExtensionUiResponse =
	| { type: 'extension_ui_response'; id: string; value: string }
	| { type: 'extension_ui_response'; id: string; confirmed: boolean }
	| { type: 'extension_ui_response'; id: string; cancelled: true; timedOut?: boolean }
	| { type: 'extension_ui_response'; id: string; answers: AskDialogAnswer[] };

/** I soli metodi che vogliono una risposta: `setWidget` & co. arrivano da soli. */
export const ANSWERABLE_UI_METHODS: Record<string, true> = {
	select: true,
	confirm: true,
	input: true,
	editor: true,
	ask: true
};

/* ------------------------------------------------------- frame di Studio */

/**
 * Delta coniato dal trasporto: sostituisce i `message_update` di streaming,
 * che porterebbero il messaggio intero a ogni token.
 */
export interface StudioDeltaFrame {
	type: 'studio_delta';
	kind: 'text' | 'thinking' | 'toolcall';
	contentIndex: number;
	delta: string;
}

/** Morte del processo, con le ultime righe di stderr come causa. */
export interface StudioExitFrame {
	type: 'studio_exit';
	code: number | null;
	stderr: string[];
}

/** Errore del trasporto stesso (sequenza di chunk rotta, frame illeggibile). */
export interface StudioErrorFrame {
	type: 'studio_error';
	message: string;
}

/* ------------------------------------------- micro-batching per streaming */

export interface DeltaBatchItem {
	kind: 'text' | 'thinking' | 'toolcall' | string;
	contentIndex: number;
	delta: string;
}

/**
 * Micro-batching per lo streaming veloce di token e delta:
 * accumula frammenti consecutivi di testo o pensiero e li invia
 * sincronizzati con requestAnimationFrame (con fallback a throttle ~16ms).
 * Evita continui re-render reattivi e ricalcoli markdown durante
 * emissioni ad alta frequenza.
 *
 * Con la chat non a schermo (`setBackground`) nessuno guarda il testo che
 * cresce: i frammenti si accumulano e passano a intervalli larghi. Non si
 * perde nulla: ogni evento che non e' un delta svuota prima l'accumulo, e il
 * ritorno a schermo lo applica subito (PERF-020).
 */
export class StreamBatcher {
	static readonly BACKGROUND_FLUSH_MS = 250;
	private background = false;
	private pending = new Map<string, DeltaBatchItem>();
	private rafId: number | null = null;
	private timeoutId: number | null = null;
	private onFlush: (items: DeltaBatchItem[]) => void;
	private maxBatchSize: number;

	constructor(onFlush: (items: DeltaBatchItem[]) => void, maxBatchSize = 4096) {
		this.onFlush = onFlush;
		this.maxBatchSize = maxBatchSize;
	}

	push(kind: 'text' | 'thinking' | 'toolcall' | string, contentIndex: number, delta: string) {
		const key = `${kind}:${contentIndex}`;
		const existing = this.pending.get(key);
		if (existing) {
			existing.delta += delta;
		} else {
			this.pending.set(key, { kind, contentIndex, delta });
		}

		let totalChars = 0;
		for (const item of this.pending.values()) {
			totalChars += item.delta.length;
		}
		if (totalChars >= this.maxBatchSize) {
			this.flush();
			return;
		}

		if (this.background) {
			if (this.timeoutId !== null) return;
			const host = frameHost();
			if (!host) {
				this.flush();
				return;
			}
			this.timeoutId = host.setTimeout(() => {
				this.timeoutId = null;
				this.flush();
			}, StreamBatcher.BACKGROUND_FLUSH_MS);
			return;
		}

		if (this.rafId === null) {
			const host = frameHost();
			if (host?.requestAnimationFrame) {
				this.rafId = host.requestAnimationFrame(() => {
					this.rafId = null;
					if (this.timeoutId !== null) {
						host.clearTimeout(this.timeoutId);
						this.timeoutId = null;
					}
					this.flush();
				});
				if (this.timeoutId === null) {
					this.timeoutId = host.setTimeout(() => {
						this.timeoutId = null;
						if (this.rafId !== null) {
							host.cancelAnimationFrame?.(this.rafId);
							this.rafId = null;
						}
						this.flush();
					}, 32);
				}
			} else {
				this.flush();
			}
		}
	}

	/** Chat a schermo o no: tornando a schermo il testo accumulato si applica subito. */
	setBackground(background: boolean) {
		if (this.background === background) return;
		this.background = background;
		this.flush();
	}

	flush() {
		const host = frameHost();
		if (this.rafId !== null && host) {
			host.cancelAnimationFrame?.(this.rafId);
			this.rafId = null;
		}
		if (this.timeoutId !== null && host) {
			host.clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}
		if (this.pending.size === 0) return;

		const items = Array.from(this.pending.values());
		this.pending.clear();
		this.onFlush(items);
	}

	clear() {
		const host = frameHost();
		if (this.rafId !== null && host) {
			host.cancelAnimationFrame?.(this.rafId);
			this.rafId = null;
		}
		if (this.timeoutId !== null && host) {
			host.clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}
		this.pending.clear();
	}
}

/**
 * Orologio della finestra senza nominare `window`: questo modulo lo importa
 * anche il typecheck del relay, che non ha la lib DOM. Nel webview trova
 * `requestAnimationFrame`; altrove ricade sul solo timer, come prima.
 */
interface FrameHost {
	requestAnimationFrame?: (callback: (time: number) => void) => number;
	cancelAnimationFrame?: (id: number) => void;
	setTimeout: (callback: () => void, ms: number) => number;
	clearTimeout: (id: number) => void;
}

function frameHost(): FrameHost | null {
	// Nel webview il vero orologio e' `window`; nei test e in Bun lo si
	// sostituisce, quindi va letto per nome invece che da `globalThis`.
	const scope = globalThis as unknown as { window?: Partial<FrameHost> } & Partial<FrameHost>;
	const host = scope.window ?? scope;
	return typeof host.setTimeout === 'function' ? (host as FrameHost) : null;
}

/* ------------------------------------------- parsing e validazione wire */

/**
 * Verifica se un valore è un frame/evento wire valido con tipo stringa.
 */
export function isWireEvent(value: unknown): value is AgentSessionEvent {
	if (!value || typeof value !== 'object') return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.type === 'string' && rec.type.trim().length > 0;
}

/**
 * Verifica se un valore è una risposta RPC conforme al protocollo.
 */
export function isWireResponse(value: unknown): value is RpcResponse {
	if (!isWireEvent(value)) return false;
	const rec = value as Record<string, unknown>;
	return rec.type === 'response' && typeof rec.command === 'string' && typeof rec.success === 'boolean';
}

/**
 * Determina se un metodo di estensione UI richiede una risposta da parte dell'utente/client.
 */
export function isAnswerableUiMethod(method: string): boolean {
	return ANSWERABLE_UI_METHODS[method] === true;
}

/**
 * Parsa e valida una riga JSON o un payload ricevuto dal canale wire OMP.
 * Ritorna l'evento tipizzato o null se la riga è malformata o non valida.
 */
export function parseWireEvent(input: unknown): AgentSessionEvent | null {
	let payload: unknown = input;
	if (typeof input === 'string') {
		try {
			payload = JSON.parse(input);
		} catch {
			return null;
		}
	}
	if (!isWireEvent(payload)) {
		return null;
	}
	return payload;
}

/**
 * Formatta un comando RPC con id per l'invio su stdin/wire a omp.
 */
export function formatWireCommand(command: RpcCommand, id: string): string {
	return JSON.stringify({ id, ...command });
}

