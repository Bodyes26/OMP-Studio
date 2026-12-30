/**
 * Contratto del controllo remoto (Gate R44): relay, PWA e Studio importano
 * questo modulo e nessun altro definisce frame, stato o API.
 *
 * Modulo puro: niente Bun, DOM o Tauri, cosi' compila in tutti e tre.
 * Il bridge Rust di Studio ripete solo nome, versione e funzioni del
 * protocollo (`src-tauri/src/remote/`): una versione diversa la ferma il relay
 * con `CloseCode.incompatible`, non un errore silenzioso.
 */

import type { RemoteContextSnapshot } from '../../src/lib/agent/contextPanelState';
export type { RemoteContextSnapshot };
import type {
	AskFormRequest,
	AskFormDraft,
	AskFormSubmission
} from '../../src/lib/agent/askForm';
export type {
	AskFormRequest,
	AskFormDraft,
	AskFormSubmission
};

export const PROTOCOL = { name: 'omp-studio-remote', version: 1 } as const;

/**
 * Il relay accetta macchine con versione di protocollo fra questa e
 * `PROTOCOL.version`. Piu' macchine si aggiornano in momenti diversi (una in
 * Nightly, una in stabile): quando la versione sale, il relay continua ad
 * accettare la precedente per almeno un rilascio stabile. La PWA invece e'
 * servita dal relay stesso e parla sempre `PROTOCOL.version`.
 */
export const MIN_HOST_PROTOCOL_VERSION = 1;

export interface ProtocolId {
	name: string;
	version: number;
}

/**
 * Funzioni facoltative: ogni macchina dichiara le sue nel `hello`, il relay
 * tiene l'intersezione con le proprie e la PWA mostra solo i comandi coperti.
 * Una funzione nuova non chiede di alzare `PROTOCOL.version`: le macchine che
 * non la dichiarano non ricevono i suoi comandi ne' i suoi frame.
 *
 * - `task_edit`: creare, modificare, programmare, spostare ed eliminare task;
 * - `session_control`: interrompere l'agente e scrivere alla sessione;
 * - `chat`: storico della conversazione e flusso dal vivo (`chat_*`);
 * - `projects`: elenco delle cartelle dei progetti, apertura e creazione;
 * - `chat_rich`: la PWA servita dal relay disegna i blocchi `thinking` in
 *   streaming. Studio manda i delta di ragionamento solo se il `welcome` la
 *   elenca: una PWA vecchia li accoderebbe al testo della risposta;
 * - `lane_config`: nuova chat, ruolo, modello e ragionamento della corsia, e
 *   catalogo del composer (comandi, skill, modelli, ruoli);
 * - `artifacts`: anteprime dei tool (`RemoteToolCall.artifact`) e comando
 *   `get_artifact` per i contenuti oltre il tetto inline;
 * - `task_options`: lavori in coda completi (Gate R48): ruolo, modello,
 *   ragionamento, direttive e immagini in `RemoteTask`, `get_task`, opzioni e
 *   immagini in `create_task`/`update_task`, avvio con destinazione;
 * - `dispatch_confirm`: conferme di avvio in un nuovo worktree pubblicate in
 *   `RemoteProject.dispatchConfirmations` e risolte con `respond_dispatch`;
 * - `quota_refresh`: aggiornamento delle quote dal dispositivo;
 * - `task_delivery`: la macchina riceve i `create_task` rinviati con
 *   `delivery` (identita' stabile del tentativo) e risponde solo dopo averli
 *   salvati; il relay tiene la riga nell'outbox finche' non arriva
 *   l'esito. Senza questa funzione resta la consegna «al massimo una volta»
 *   alla sola scrittura sul socket, come nelle build precedenti (S11-Q1).
 */
export const FEATURES = [
	'respond_ui',
	'run_task',
	'quota_actions',
	'task_edit',
	'session_control',
	'chat',
	'projects',
	'chat_rich',
	'lane_config',
	'fleet',
	'artifacts',
	'task_options',
	'dispatch_confirm',
	'quota_refresh',
	'task_delivery',
	'phone_capture',
	'capture_permission',
	'design',
	'resume_session'
] as const;
export type Feature = (typeof FEATURES)[number];

/** Battito del relay verso entrambi i lati; resta sotto i timeout di proxy e CDN. */
export const HEARTBEAT_MS = 25_000;
/** Chi non riceve nulla per tanto considera la connessione morta e si ricollega. */
export const HEARTBEAT_TIMEOUT_MS = 70_000;
/** Oltre questo tempo il relay risponde al client `timeout` al posto della macchina. */
export const COMMAND_TIMEOUT_MS = 30_000;
/** Tempo concesso dopo l'apertura per mandare `hello`. */
export const HELLO_TIMEOUT_MS = 5_000;
/** Tetto di un frame JSON, in byte. Uno stato di macchina resta molto sotto. */
export const MAX_FRAME_BYTES = 512 * 1024;
/** Tetto massimo stimato per i dati di form/bozza dentro un'attenzione prima di rischiare di eccedere MAX_FRAME_BYTES in HostState. */
export const REMOTE_ATTENTION_MAX_BYTES = 360 * 1024;
/**
 * `RemoteAttention.frameError` quando form o bozza non entrano nel frame.
 * Il client lo traduce. Una frase libera e' solo uno stato gia' in volo
 * da una build precedente e si mostra cosi' com'e'.
 */
export const REMOTE_FRAME_TOO_LARGE = 'remote_frame_too_large';

export const CloseCode = {
	normal: 1000,
	protocolError: 4400,
	unauthorized: 4401,
	/** Dispositivo o macchina revocati: non ritentare. */
	revoked: 4403,
	/** La stessa macchina si e' ricollegata altrove: vince l'ultima connessione. */
	replaced: 4409,
	/** Versione del protocollo diversa: aggiornare Studio o il relay. */
	incompatible: 4426
} as const;
export type CloseCodeValue = (typeof CloseCode)[keyof typeof CloseCode];

// ---------------------------------------------------------------------------
// Identita'
// ---------------------------------------------------------------------------

export type Platform = 'windows' | 'macos' | 'linux';

export interface DeviceInfo {
	id: string;
	name: string;
}

export interface HostSummary {
	/** UUID generato da Studio all'installazione: stabile fra riavvii e riabbinamenti. */
	id: string;
	name: string;
	platform: Platform;
	appVersion: string;
	/** Intersezione fra funzioni dichiarate dalla macchina e funzioni del relay. */
	features: Feature[];
	online: boolean;
	pairedAt: number;
	lastSeenAt: number | null;
	/**
	 * Lavori messi in coda dal telefono mentre la macchina era spenta
	 * (R-REM-22): il relay li consegna al ritorno. Assente dai relay precedenti.
	 */
	deferred?: RemoteDeferredTask[];
}

/**
 * Lavoro rinviato attestato dal relay (S11-Q1). `commandId` non cambia fra i
 * ritentativi: la macchina lo usa come identita' di consegna e un secondo
 * invio con lo stesso id non deve creare un doppione.
 */
export interface RemoteTaskDelivery {
	/** Id scelto dal telefono e conservato con il lavoro nell'outbox. */
	commandId: string;
	/** Quando il telefono ha messo il lavoro in coda (ms epoch). */
	queuedAt: number;
}

/** Lavoro in attesa nel relay per una macchina spenta (`create_task` rinviato). */
export interface RemoteDeferredTask {
	commandId: string;
	projectId: string;
	/** Inizio del prompt, al massimo 200 caratteri. */
	prompt: string;
	createdAt: number;
	deviceId: string;
}

// ---------------------------------------------------------------------------
// Stato di una macchina: istantanea completa, pochi KB
// ---------------------------------------------------------------------------

/**
 * - `offline`: nessun processo omp per la corsia;
 * - `idle`: sessione pronta, niente in corso;
 * - `working`: turno in corso;
 * - `background`: turno ceduto, lavoro in background non ancora quieto;
 * - `attention`: l'agente aspetta l'utente;
 * - `error`: ultimo turno finito in errore.
 */
export type RemoteAgentState = 'offline' | 'idle' | 'working' | 'background' | 'attention' | 'error';

export interface RemoteActivity {
	text: string;
	at: number;
	kind: 'intent' | 'assistant';
}

export interface RemoteAgent {
	state: RemoteAgentState;
	surface: 'gui' | 'terminal' | null;
	provider: string | null;
	modelId: string | null;
	modelLabel: string | null;
	activity: RemoteActivity | null;
	/** Heads-up dell'ultimo turno (Gate R40), finche' non e' visto. */
	headsUp: string | null;
	/** Ruolo attivo della sessione (`default`, `plan`...). Assente dagli host precedenti. */
	role?: string | null;
	/** Livello di ragionamento della sessione (`off`...`max`). Assente dagli host precedenti. */
	thinkingLevel?: string | null;
	/** Dati osservati della finestra di contesto e della cache; null sul terminale. */
	context?: RemoteContextSnapshot | null;
}

export interface RemoteLane {
	/** `main` per la Principale. */
	id: string;
	title: string;
	kind: 'main' | 'worktree' | 'lab';
	agent: RemoteAgent;
	session?: RemoteSessionSnapshot | null;
}

export interface RemoteSessionSnapshot {
	turnStartedAt?: number | null;
	id: string | null;
	title: string | null;
	updatedAt: number | null;
	completion: { id: string; at: number; seen: boolean } | null;
	progress: { done: number; total: number; items: Array<{ content: string; status: string }> } | null;
	subagents: Array<{ id: string; name: string; task: string | null; status: string }>;
	jobs: Array<{ id: string; label: string; status: string }>;
}

export interface RemoteSessionSummary {
	sessionId: string;
	title: string | null;
	prompt: string;
	createdAt: number;
	laneId: string | null;
	laneTitle: string | null;
}

export interface RemoteSessionPage {
	sessions: RemoteSessionSummary[];
	before: string | null;
}

export interface RemoteAskQuestion {
	id: string;
	question: string;
	header: string | null;
	options: { label: string; description: string | null }[];
	multi: boolean;
	/** Indice in `options` della scelta consigliata. */
	recommended: number | null;
}

export interface RemoteChatLine {
	role: 'user' | 'assistant' | 'tool';
	text: string;
	timestamp: number | null;
}

/** Una richiesta dell'agente che aspetta l'utente: domanda, conferma, testo o blocco di quota. */
export interface RemoteAttention {
	requestId: string;
	laneId: string | null;
	laneTitle: string | null;
	method: 'ask' | 'select' | 'confirm' | 'input' | 'editor' | 'form';
	/** Domanda per `select`, `confirm`, `input`, `editor`. */
	title: string;
	message: string | null;
	/** Opzioni di `select`. */
	options: { label: string; description: string | null }[];
	placeholder: string | null;
	prefill: string | null;
	/** Domande di `ask` (una richiesta, una o piu' domande). */
	questions: RemoteAskQuestion[];
	/** Scadenza assoluta (epoch ms), se l'agente ne ha data una. */
	deadline: number | null;
	/** Avviso di quota esaurita: si risolve con i comandi `quota_actions`, non con una risposta. */
	quotaBlocked: { reason: 'quota_exhausted' | 'provider_error'; provider: string | null; modelId: string | null } | null;
	/** Ultime righe della conversazione, per capire la domanda senza aprire la chat. */
	recentMessages: RemoteChatLine[];
	/** Richiesta e modello form canonico (ask HTML). */
	form?: AskFormRequest | null;
	/** Bozza corrente sincronizzata tra le superfici. */
	formDraft?: AskFormDraft | null;
	/**
	 * `remote_frame_too_large` se form e bozza non vanno inviati: il telefono
	 * non riceve un modulo parziale e la bozza resta sul computer.
	 * Una frase libera e' uno stato precedente e non e' un modulo inviabile.
	 */
	frameError?: string | null;
}

export type RemoteTaskStatus = 'queued' | 'dispatching' | 'in_progress';

export interface RemoteTaskSchedule {
	kind: 'reset' | 'at';
	/** `at`: orario scelto. `reset`: reset stimato, se noto. */
	notBefore: number | null;
	provider: string | null;
	/** Il momento e' passato a Studio chiuso: aspetta una decisione e non parte da solo. */
	missed: boolean;
}

/** Direttiva salvata nel task: istantanea del catalogo al momento della scelta. */
export interface RemoteTaskDirective {
	id: string;
	name: string;
}

export interface RemoteTask {
	id: string;
	/** Titolo sintetico, o l'inizio del prompt quando manca. */
	title: string;
	/** Anteprima del prompt, troncata a 4.000 caratteri: il testo completo arriva con `get_task`. */
	prompt: string;
	status: RemoteTaskStatus;
	position: number;
	schedule: RemoteTaskSchedule | null;
	/** Voce di ripresa creata da un blocco di quota. */
	resume: boolean;
	/** Il prossimo che l'arbitro avvierebbe. */
	next: boolean;
	/**
	 * Campi `task_options`, assenti dagli host precedenti. `role` null = ruolo
	 * predefinito del progetto; `modelSelector` (`provider/id`) e
	 * `thinkingLevel` null = quelli del ruolo.
	 */
	role?: string | null;
	modelSelector?: string | null;
	thinkingLevel?: string | null;
	directives?: RemoteTaskDirective[];
	/** Immagini allegate: solo il conteggio, i dati arrivano con `get_task`. */
	imageCount?: number;
	/**
	 * Macchina scelta per il lavoro (R-MI-13, R-REM-19): id della macchina nel
	 * collegamento fra computer (`HostState.linkMachineId`). `null` = parte dove
	 * è acceso l'auto-avvio. Assente dagli host precedenti.
	 */
	machineId?: string | null;
	/**
	 * Ultima modifica (orologio della coda replicata, F19): fra le copie di un
	 * progetto la PWA tiene la voce più recente. Assente dagli host precedenti.
	 */
	updatedAt?: number;
}

/** Immagine di un lavoro in coda restituita da `get_task`. */
export interface RemoteTaskImage {
	mimeType: string;
	/** Base64; `null` quando supera il tetto di `get_task`: l'immagine resta nel lavoro ma non si vede. */
	data: string | null;
}

/** Lavoro in coda completo, per il pannello di modifica. */
export interface RemoteTaskDetail {
	id: string;
	/** Testo completo, senza troncamento. */
	prompt: string;
	role: string | null;
	modelSelector: string | null;
	thinkingLevel: string | null;
	directives: RemoteTaskDirective[];
	/** Nell'ordine del task: gli indici servono a `update_task.images.keep`. */
	images: RemoteTaskImage[];
	schedule: RemoteTaskSchedule | null;
}

/** Tetto dei dati immagine restituiti da `get_task`: resta sotto `MAX_FRAME_BYTES`. */
export const TASK_DETAIL_MAX_BYTES = 384 * 1024;

/**
 * Conferma chiesta da Studio prima di aprire un nuovo worktree (Gate R48):
 * - `concurrency`: gli agenti attivi superano la soglia;
 * - `local_files`: file locali non versionati da copiare nel worktree, decisione
 *   ricordata nel profilo del progetto.
 * Una sola fonte di verita': rispondere da Studio o da Remote chiude la stessa
 * conferma su entrambe le superfici.
 */
export type RemoteDispatchConfirmation =
	| {
			id: string;
			kind: 'concurrency';
			taskId: string;
			taskTitle: string;
			activeLanes: Array<{ laneId: string; title: string; modelLabel: string | null; state: RemoteAgentState }>;
	  }
	| {
			id: string;
			kind: 'local_files';
			taskId: string;
			taskTitle: string;
			files: Array<{ path: string; category: string; bytes: number | null; suggested: boolean }>;
	  };

/** Esito dell'avvio di un lavoro da remoto. */
export type RemoteDispatchOutcome =
	| { status: 'started'; laneId: string }
	/** Serve una conferma: e' gia' pubblicata in `RemoteProject.dispatchConfirmations`. */
	| { status: 'confirm'; confirmationId: string };

/**
 * Dove avviare un lavoro: `auto` segue le regole della coda di Studio
 * (Principale se libera, altrimenti un worktree nuovo, senza chiedere);
 * `new_lane` apre sempre un worktree nuovo.
 */
export type RemoteDispatchDestination = 'auto' | 'new_lane';

export interface RemoteQuotaWindow {
	id: string;
	label: string;
	/** 0..1, null se il provider non lo dice. */
	usedFraction: number | null;
	resetsAt: number | null;
}

export interface RemoteQuotaProvider {
	provider: string;
	/**
	 * Account del provider (email, organizzazione o id). Con piu' account dello stesso
	 * provider `provider` si ripete: e' l'account a distinguerli. Assente dagli host
	 * pubblicati prima del campo, quindi opzionale.
	 */
	account?: string | null;
	status: 'ok' | 'warning' | 'exhausted' | 'unknown';
	windows: RemoteQuotaWindow[];
}

export interface RemoteQuota {
	fetchedAt: number | null;
	providers: RemoteQuotaProvider[];
}

export interface RemoteProject {
	/** Esiti GitHub Actions recenti, solo su richiesta del progetto. */
	actionNotices?: { id: string; title: string; body: string }[];
	id: string;
	name: string;
	/** Cartella del progetto sulla macchina: serve a riaprirlo con `open_project`. Assente dagli host precedenti. */
	path?: string | null;
	/** Tinta d'identita' del progetto (0..360). */
	hue: number;
	/** Il progetto aperto in primo piano in Studio. */
	active: boolean;
	/** La Principale per prima. */
	lanes: RemoteLane[];
	attention: RemoteAttention[];
	/** Solo task attivi, in ordine di coda. */
	tasks: RemoteTask[];
	autoDispatch: boolean;
	canRunTask: boolean;
	runBlockReason: string | null;
	/** Conferme di avvio in sospeso (`dispatch_confirm`). */
	dispatchConfirmations?: RemoteDispatchConfirmation[];
	/**
	 * Chiave di fusione delle copie (R-REM-17, stessa regola di R-MI-12):
	 * `origin:<owner/repo>` in minuscolo, con il nome attuale dopo una rinomina
	 * (R-MI-32); `root:<primo commit>` solo per le copie senza origin che
	 * l'utente ha confermato come lo stesso progetto (R-MI-44). `null` = la
	 * copia resta un progetto a sé. Assente dagli host precedenti.
	 */
	identity?: string | null;
	/**
	 * Ultimo uso di questa copia, epoch ms (F18): fra le copie di un progetto
	 * la PWA propone quella usata per ultima. Assente dagli host precedenti.
	 */
	lastUsedAt?: number | null;
}

/**
 * Ancore del tema di Studio (`src/lib/theme.ts`, `ThemeAnchors`): la PWA ne
 * deriva gli stessi token, cosi' il telefono ha i colori della macchina.
 */
export interface RemoteTheme {
	/** Superficie dell'app, colore CSS. */
	bgBase: string;
	/** Pozzo di terminale ed editor, colore CSS. */
	bgSunken: string;
	brandH: number;
	brandC: number;
	warnH: number;
	warnC: number;
	isLight: boolean;
}

export interface HostState {
	projects: RemoteProject[];
	quota: RemoteQuota | null;
	/** Assente dagli host pubblicati prima del campo. */
	theme?: RemoteTheme | null;
	/**
	 * Id di questa macchina nel collegamento fra computer (`LinkStatus.machineId`):
	 * lega `RemoteTask.machineId` alla macchina del relay (R-REM-19). `null`
	 * con la multi-istanza spenta; assente dagli host precedenti.
	 */
	linkMachineId?: string | null;
	/**
	 * Id delle macchine collegate a questa (`LinkStatus.peers`, R-MI-29). La PWA
	 * propone una macchina per un lavoro solo se ogni copia del progetto
	 * pubblica `linkMachineId` e i peer si elencano a vicenda: due macchine
	 * abbinate allo stesso relay ma non collegate fra loro non possono
	 * scambiarsi un lavoro, e `machineId` resterebbe «machine unknown»
	 * (RV-R6). Assente dagli host precedenti, che quindi non offrono la scelta.
	 */
	linkPeerIds?: string[];
	/**
	 * Inattività dell'utente al computer (`system_idle_seconds`, R-REM-38):
	 * il relay la usa per preferire il telefono raggiungibile dopo dieci minuti
	 * di inattività dei computer. Assente dagli host precedenti.
	 */
	activity?: { idleSeconds: number | null };
}

// ---------------------------------------------------------------------------
// Comandi
// ---------------------------------------------------------------------------

/** Sottoinsieme canonico di `PromptAnswer` (`src/lib/agent/askAnswers.ts`). */
export type RemoteAnswer =
	| { action: 'select'; value: string }
	| { action: 'confirm'; confirmed: boolean }
	| { action: 'input' | 'editor'; value: string }
	| { action: 'ask'; answers: { id: string; selectedOptions: string[]; customInput?: string }[] }
	| { action: 'form'; submission: AskFormSubmission }
	| { action: 'cancel' };

/**
 * Programmazione scelta da remoto. Il provider del reset lo risolve Studio dal
 * ruolo o dal modello del task, come quando la scelta si fa nella GUI.
 */
export type RemoteScheduleChoice = { kind: 'reset' } | { kind: 'at'; notBefore: number };

/**
 * Impostazioni di un lavoro in coda scelte da remoto (`task_options`). Campo
 * assente = invariato; `null` = torna al valore del ruolo o del progetto.
 * Prewalk, contesto editor e avvio solo manuale non passano da qui e
 * restano quelli del task.
 */
export interface RemoteTaskOptions {
	role?: string | null;
	modelSelector?: string | null;
	thinkingLevel?: string | null;
	/** Id del catalogo `RemoteComposerCatalog.directives`, nell'ordine scelto. */
	directiveIds?: string[];
	/** Macchina del lavoro (`RemoteTask.machineId`); `null` = dove è acceso l'auto-avvio. */
	machineId?: string | null;
}

/** Risposta a una conferma di avvio. */
export type RemoteDispatchAnswer =
	| { action: 'cancel' }
	/** `concurrency`: avvia comunque. */
	| { action: 'confirm' }
	/** `local_files`: file da copiare (anche nessuno). */
	| { action: 'files'; accepted: string[] };

/** Corsia di un progetto: `main` per la Principale. */
export interface RemoteLaneRef {
	projectId: string;
	laneId: string;
}

/** Operazione sulle corsie chiesta da un'altra istanza di Studio (`lane_action`). */
export type RemoteLaneAction =
	| { op: 'create'; title?: string; origin?: string; surface?: 'gui' | 'terminal' }
	| { op: 'open_branch'; branch: string; branchKind: 'local' | 'remote'; origin?: string; surface?: 'gui' | 'terminal' }
	/** Apre o riapre la corsia di un prototipo del Laboratorio gia' nell'indice. */
	| { op: 'open_lab'; prototypeId: string }
	| { op: 'visibility'; target: string; closed: boolean }
	| {
			op: 'delete_worktree';
			target: string;
			stopProcesses?: boolean;
			discardUnintegrated?: boolean;
			discardIgnored?: boolean;
	  }
	| {
			op: 'archive';
			laneId: string;
			reason: string;
			stopProcesses?: boolean;
			discardIgnored?: boolean;
	  }
	| { op: 'land'; laneId: string; message?: string; interactive: boolean; confirmed?: boolean };

export interface RemoteDesignRound {
	rev: string;
	number: number;
	title: string;
	approved: boolean;
	sessionId: string | null;
	toolCallId: string | null;
	working: boolean;
}

export interface RemoteDesign {
	id: string;
	name: string;
	rounds: RemoteDesignRound[];
}

export interface RemoteBoard {
	id: string;
	name: string;
	width: number;
	height: number;
	interactive: boolean;
	note?: string;
	options: Array<{ id: string; label: string; type: 'toggle' | 'choice'; value: boolean | string; choices?: Array<{ value: string; label: string }> }>;
	values: Record<string, boolean | string>;
}

export type RemoteCommand =
	| { kind: 'resume_session'; projectId: string; sessionId: string }
	| { kind: 'list_designs'; projectId: string }
	| { kind: 'design_boards'; projectId: string; designId: string; rev: string }
	| { kind: 'design_html'; projectId: string; designId: string; rev: string; boardId: string; offset: number }
	| { kind: 'design_feedback'; projectId: string; designId: string; rev: string; boardId: string; action: 'approve' | 'choose' | 'comment'; note: string; point?: { x: number; y: number }; values?: Record<string, boolean | string> }
	| { kind: 'respond_ui'; projectId: string; laneId: string | null; requestId: string; answer: RemoteAnswer }
	/**
	 * `destination` (`task_options`) assente = `auto`. `viewLaneId`: ramo che
	 * l'altro computer sta guardando, dove il task deve partire (RAM-040).
	 * Risultato: `RemoteDispatchOutcome`.
	 */
	| { kind: 'run_task'; projectId: string; taskId: string; destination?: RemoteDispatchDestination; viewLaneId?: string }
	| { kind: 'wait_quota_reset'; projectId: string; laneId: string | null }
	| { kind: 'dismiss_quota_blocked'; projectId: string; laneId: string | null }
	/**
	 * Task in coda in fondo. Senza `options` usa le impostazioni predefinite del
	 * progetto. `images` con `path` restituiti da `stage_attachment`. Con
	 * `start` il lavoro parte subito: il risultato porta anche `dispatch`.
	 */
	| {
			kind: 'create_task';
			projectId: string;
			prompt: string;
			schedule: RemoteScheduleChoice | null;
			options?: RemoteTaskOptions;
			images?: RemotePromptImage[];
			/** Badge delle immagini nel prompt (assente dagli host precedenti). */
			imageRefs?: RemoteImageRef[];
			start?: { destination: RemoteDispatchDestination };
	  }
	/** Campo assente = invariato; `schedule: null` toglie la programmazione. Solo task in coda. */
	| {
			kind: 'update_task';
			projectId: string;
			taskId: string;
			prompt?: string;
			schedule?: RemoteScheduleChoice | null;
			options?: RemoteTaskOptions;
			/** `keep`: indici delle immagini attuali da conservare; `add`: nuove, in coda. */
			images?: { keep: number[]; add: RemotePromptImage[] };
	  }
	| { kind: 'delete_task'; projectId: string; taskId: string }
	/** `toIndex` e' la posizione fra i task in coda del progetto, da 0. */
	| { kind: 'move_task'; projectId: string; taskId: string; toIndex: number }
	/** Lavoro in coda completo (`task_options`). */
	| { kind: 'get_task'; projectId: string; taskId: string }
	/** Risponde a una conferma di avvio; risultato `RemoteDispatchOutcome` (puo' chiederne un'altra). */
	| { kind: 'respond_dispatch'; projectId: string; confirmationId: string; answer: RemoteDispatchAnswer }
	/** Rilegge le quote di tutti i provider configurati. */
	| { kind: 'refresh_quota' }
	/** Come Stop in Studio: interrompe il turno della corsia. */
	| { kind: 'abort'; projectId: string; laneId: string | null }
	/**
	 * Messaggio alla sessione della corsia. Ad agente fermo e' un nuovo turno;
	 * mentre lavora entra nella coda di `omp` come `steer` o `follow_up`.
	 */
	| {
			kind: 'send_prompt';
			projectId: string;
			laneId: string | null;
			text: string;
			whileBusy: 'steer' | 'follow_up';
			images?: RemotePromptImage[];
			attachments?: Array<{ path: string; name: string }>;
			/** Badge delle immagini nel testo (assente dagli host precedenti). */
			imageRefs?: RemoteImageRef[];
	  }
	/** Pagina di storico, dalla piu' recente indietro; `before` e' il cursore della pagina precedente. */
	| { kind: 'chat_history'; projectId: string; laneId: string | null; before: string | null; limit: number }
	| { kind: 'list_project_folders' }
	/** Solo cartelle sotto la radice dei progetti di Studio, come nel selettore della GUI. */
	/**
	 * Auto-avvio esclusivo (F20): accendere su una macchina lo spegne sulle
	 * altre, e i task partono in locale dove è acceso.
	 */
	| { kind: 'set_auto_dispatch'; projectId: string; enabled: boolean }
	/**
	 * Corsie di un progetto di un'altra macchina (R-MI-06): le crea, adotta e
	 * archivia la macchina che possiede il progetto, perché worktree e registro
	 * delle corsie stanno sul suo disco. `projectId` è l'id locale all'host.
	 */
	| { kind: 'lane_action'; projectId: string; action: RemoteLaneAction }
	/** Replica della coda (F19): la coda di un progetto, come JSON. */
	| { kind: 'read_queue'; projectPath: string }
	| { kind: 'write_queue'; projectPath: string; tasks: string }
	| { kind: 'open_project'; path: string }
	/**
	 * Chiude il progetto sulla macchina che lo possiede (R-MI-20): lo chiede
	 * un'altra finestra dalla vista «Chiudi progetto…», dove l'utente ha già
	 * visto il lavoro che si interrompe. `projectId` è l'id locale all'host.
	 */
	| { kind: 'close_project'; projectId: string }
	/** Cartella nuova sotto la radice, `git init`, repository GitHub facoltativo. */
	| { kind: 'create_project'; name: string; github: { visibility: 'private' | 'public' } | null }
	/** Comandi, skill, modelli e ruoli per il composer della corsia (vedi `RemoteComposerCatalog`). */
	| { kind: 'composer_catalog'; projectId: string; laneId: string | null }
	/** Applica alla sessione il modello e il ragionamento assegnati al ruolo. */
	| { kind: 'set_lane_role'; projectId: string; laneId: string | null; roleId: string }
	| { kind: 'set_lane_model'; projectId: string; laneId: string | null; provider: string; modelId: string }
	| { kind: 'set_lane_thinking'; projectId: string; laneId: string | null; level: string }
	| {
			kind: 'stage_attachment';
			projectId: string;
			laneId: string | null;
			fileName: string;
			data: string;
			chunkIndex?: number;
			totalChunks?: number;
			stageId?: string;
	  }
	| { kind: 'refresh_context'; projectId: string; laneId: string | null; force?: boolean }
	| { kind: 'compact_context'; projectId: string; laneId: string | null }
	| { kind: 'list_sessions'; projectId: string; before: string | null; limit: number; query?: string }
	| { kind: 'session_history'; projectId: string; sessionId: string; before: string | null; limit: number }
	| { kind: 'mark_session_seen'; projectId: string; laneId: string | null; sessionId: string; completionId: string }
	/** Contenuto completo dell'anteprima del messaggio `messageId` (tool con `artifact.content: null`). */
	| { kind: 'get_artifact'; projectId: string; laneId: string | null; messageId: string }
	/**
	 * Cattura singola della finestra di Studio richiesta dal telefono sbloccato
	 * (R-REM-39). Il permesso è abilitato sul desktop per singolo dispositivo;
	 * l'immagine torna solo nel risultato e il relay non la conserva.
	 */
	| { kind: 'capture_permission' }
	| { kind: 'capture_studio_window' };

/** Funzione che una macchina deve dichiarare perche' il comando le arrivi. */
export const COMMAND_FEATURE: Record<RemoteCommand['kind'], Feature> = {
	resume_session: 'resume_session',
	list_designs: 'design',
	design_boards: 'design',
	design_html: 'design',
	design_feedback: 'design',
	respond_ui: 'respond_ui',
	run_task: 'run_task',
	wait_quota_reset: 'quota_actions',
	dismiss_quota_blocked: 'quota_actions',
	create_task: 'task_edit',
	update_task: 'task_edit',
	delete_task: 'task_edit',
	move_task: 'task_edit',
	get_task: 'task_options',
	respond_dispatch: 'dispatch_confirm',
	refresh_quota: 'quota_refresh',
	abort: 'session_control',
	send_prompt: 'session_control',
	chat_history: 'chat',
	list_project_folders: 'projects',
	set_auto_dispatch: 'projects',
	lane_action: 'projects',
	read_queue: 'projects',
	write_queue: 'projects',
	open_project: 'projects',
	close_project: 'projects',
	create_project: 'projects',
	composer_catalog: 'lane_config',
	set_lane_role: 'lane_config',
	set_lane_model: 'lane_config',
	set_lane_thinking: 'lane_config',
	stage_attachment: 'session_control',
	refresh_context: 'session_control',
	compact_context: 'session_control',
	list_sessions: 'fleet',
	session_history: 'fleet',
	mark_session_seen: 'fleet',
	get_artifact: 'artifacts',
	capture_permission: 'capture_permission',
	capture_studio_window: 'phone_capture'
};

/**
 * Comandi che si scambiano solo le istanze di Studio sul collegamento fra
 * computer, dove Rust confina percorsi e ambiti (R-MI-09). Dal telefono non
 * passano: relay e Studio li rifiutano su questo canale (R-REM-24).
 */
export const PEER_ONLY_COMMANDS: Partial<Record<RemoteCommand['kind'], true>> = {
	read_queue: true,
	write_queue: true,
	lane_action: true,
	close_project: true,
	set_auto_dispatch: true
};

export interface RemoteChatMessage {
	/** Stabile nella sessione: un evento `message` con lo stesso id sostituisce il precedente. */
	id: string;
	role: 'user' | 'assistant' | 'tool' | 'system';
	/** Markdown per utente e assistente; riassunto di una riga per i tool. */
	text: string;
	toolName: string | null;
	timestamp: number | null;
	/**
	 * Campi ricchi: assenti dagli host pubblicati prima, che la PWA disegna
	 * con `text` e `toolName`. Assistente: blocchi nell'ordine del messaggio.
	 */
	blocks?: RemoteChatBlock[];
	/** Assistente: modello che ha risposto. */
	model?: string | null;
	/** Utente: immagini allegate (conteggio per fallback). */
	images?: number;
	/** Miniature base64 delle immagini inviate dall'utente per rendering fedele nel transcript. */
	imagePreviews?: Array<{ data: string; mimeType: string }>;
	tool?: RemoteToolCall;
}

export interface RemoteChatBlock {
	type: 'text' | 'thinking';
	text: string;
}

/** Categorie visuali dei tool di Studio (`src/lib/agent/tools/categories.ts`). */
export type RemoteToolCategory =
	| 'read'
	| 'search'
	| 'run'
	| 'edit'
	| 'web'
	| 'think'
	| 'wait'
	| 'other'
	| 'task'
	| 'todo'
	| 'ask';

export interface RemoteTodoItem {
	text: string;
	status: 'pending' | 'in_progress' | 'completed' | 'abandoned';
}

export interface RemoteToolCall {
	toolCallId?: string;
	ask?: {
		state: 'waiting' | 'closed' | 'timed-out' | 'answered';
		answers: Array<{
			id: string; question: string; header?: string; kind: 'answered' | 'decided' | 'none';
			choices: string[]; note?: string; clarification?: string; images: { data: string; mimeType: string }[];
		}>;
		headline: string;
		extra: number;
		hasAnswer: boolean;
		clarificationOnly: boolean;
		answerAvailable: boolean;
		expandable: boolean;
	};
	category: RemoteToolCategory;
	/** Verbo gia' nella lingua di Studio («Modifica», «Cerca»...). */
	label: string;
	/** Oggetto della chiamata: percorso, comando, pattern, url. */
	detail: string | null;
	/** Esito sintetico: «5 in 2 file», «28 righe», «exit 1». */
	meta: string | null;
	/** Intento dichiarato dall'agente. */
	intent: string | null;
	status: 'running' | 'ok' | 'error';
	errorReason: string | null;
	startedAt: number;
	endedAt: number | null;
	/** Righe aggiunte e rimosse dalle modifiche. */
	diffStats: [number, number] | null;
	/** Diff nel formato di omp (`<segno><riga>|<testo>`), troncato. */
	diff: string | null;
	/** Coda dell'output testuale, troncata. */
	output: string | null;
	/** Tool `todo`: lista aggiornata dopo la chiamata. */
	todos: RemoteTodoItem[] | null;
	/** Anteprima prodotta dal tool (diagramma, SVG, prototipo): vedi `RemoteArtifact`. */
	artifact?: RemoteArtifact | null;
	/** Frase di `studio_headsup` (Gate R40), gia' ridotta a una riga. */
	headsup?: string | null;
}

/** Tipi di anteprima che la PWA sa aprire nella superficie dedicata. */
export type RemoteArtifactKind = 'mermaid' | 'svg' | 'html';

/** Oltre questa dimensione il contenuto non viaggia nel messaggio: va chiesto con `get_artifact`. */
export const ARTIFACT_INLINE_MAX_BYTES = 24 * 1024;
/** Tetto assoluto di un contenuto servito da `get_artifact`: resta sotto `MAX_FRAME_BYTES`. */
export const ARTIFACT_MAX_BYTES = 384 * 1024;

/**
 * Anteprima visuale di una chiamata a tool. `mermaid`: sorgente del diagramma
 * (`studio_diagram`, file `.mmd`); `svg`: markup (file `.svg`, da sanificare
 * lato PWA); `html`: codice HTML/TSX di un prototipo (`studio_preview`), che la
 * PWA avvolge e pubblica sul relay (`POST /v1/preview`) per mostrarlo in un
 * iframe isolato.
 */
export interface RemoteArtifact {
	kind: RemoteArtifactKind;
	title: string;
	/** Dimensione in byte UTF-8 del contenuto completo. */
	bytes: number;
	/** `null` quando supera `ARTIFACT_INLINE_MAX_BYTES`: la PWA lo chiede con `get_artifact`. */
	content: string | null;
}

export interface RemoteChatPage {
	/** In ordine cronologico. */
	messages: RemoteChatMessage[];
	/** Cursore per la pagina precedente; `null` all'inizio della sessione. */
	before: string | null;
}

/**
 * Evento dal vivo della corsia seguita:
 * - `message`: messaggio nuovo o completato (sostituisce per `id`);
 * - `delta`: testo in streaming da accodare al messaggio `messageId`. `block`
 *   e `index` dicono a quale blocco dell'assistente va (assenti: testo); i
 *   delta `thinking` arrivano solo con la funzione `chat_rich`;
 * - `reset`: la corsia ha cambiato sessione, lo storico va riletto.
 */
export type RemoteChatEvent =
	| { kind: 'message'; message: RemoteChatMessage }
	/** offset: posizione UTF-16 nel blocco prima del frammento, per sovrapporre storico e diretta. */
	| { kind: 'delta'; messageId: string; text: string; block?: RemoteChatBlock['type']; index?: number; offset?: number }
	| { kind: 'reset' };

export interface RemoteFolder {
	name: string;
	/** Percorso assoluto sulla macchina. */
	path: string;
	/** Progetto gia' aperto in Studio su quella cartella. */
	openProjectId: string | null;
	git: boolean;
	/**
	 * `owner/repo` GitHub in minuscolo: il selettore unisce la stessa cartella
	 * presente su più macchine (R-MI-21). Assente dagli host precedenti.
	 */
	repo?: string | null;
}

export interface RemoteFolderList {
	/** Radice dei progetti configurata in Studio; `null` se manca. */
	root: string | null;
	folders: RemoteFolder[];
	/** GitHub autenticato su questa macchina (Gate R44 R7). */
	githubAvailable?: boolean;
}

/**
 * Comando del composer che la sessione esegue se arriva come testo del prompt:
 * i comandi di `omp` e delle sue estensioni e le skill. Quelli che Studio
 * gestisce in casa (`/loop`, `/goal`...) restano fuori, perche' `send_prompt`
 * li manderebbe al modello come testo.
 */
export interface RemoteSlashCommand {
	/** Senza `/`; per le skill il nome da scrivere dopo `/skill:`. */
	name: string;
	kind: 'command' | 'skill';
	description: string | null;
	/** Suggerimento per l'argomento, se il comando ne prende uno. */
	hint: string | null;
	/** Usi recenti, per l'ordine dei suggerimenti (CMP-090). Assente da uno Studio precedente. */
	uses?: number;
}

export interface RemoteModelOption {
	provider: string;
	id: string;
	name: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	thinking?: boolean | string[] | { mode?: string; efforts?: string[] };
	input?: string[];
	promptCache?: boolean;
}

export interface RemoteRoleOption {
	/** `default`, `plan`, `smol`, `slow`, ... */
	id: string;
	label: string;
	/** Modello assegnato (`provider/id`), `null` se il ruolo non ne ha. */
	model: string | null;
	modelLabel: string | null;
	thinking: string | null;
}

/** Direttiva del catalogo di Studio assegnabile a un lavoro (`task_options`). */
export interface RemoteDirectiveOption {
	id: string;
	name: string;
	description: string | null;
}

export interface RemoteComposerCatalog {
	commands: RemoteSlashCommand[];
	/** Modelli assegnabili: provider configurati con credenziali valide. */
	models: RemoteModelOption[];
	roles: RemoteRoleOption[];
	/** Livelli di ragionamento supportati dal modello attuale, dal piu' basso. */
	thinkingLevels: string[];
	/** Direttive visibili del catalogo dei task; assente dagli host senza `task_options`. */
	directives?: RemoteDirectiveOption[];
}

/** Dati restituiti in `command_result.data` dai comandi che ne hanno. */
export interface RemoteCommandData {
	resume_session: { laneId: string };
	list_designs: { designs: RemoteDesign[]; previews: Array<{ laneId: string; messageId: string; artifact: RemoteArtifact }> };
	design_boards: { boards: RemoteBoard[] };
	design_html: { html: string; next: number | null };
	design_feedback: { laneId: string };
	/**
	 * `dispatch` solo con `start`. `delivery` c'e' solo per un lavoro arrivato
	 * dall'outbox a una macchina con `task_delivery`: dice che il task e' stato
	 * salvato e se questo tentativo ha riusato il lavoro gia' consegnato.
	 */
	create_task: {
		taskId: string;
		dispatch?: RemoteDispatchOutcome;
		delivery?: { commandId: string; duplicate: boolean };
	};
	/** Dagli host senza `task_options` nessun dato. */
	run_task: RemoteDispatchOutcome;
	get_task: RemoteTaskDetail;
	respond_dispatch: RemoteDispatchOutcome;
	chat_history: RemoteChatPage;
	list_project_folders: RemoteFolderList;
	open_project: { projectId: string };
	create_project: { projectId: string };
	composer_catalog: RemoteComposerCatalog;
	stage_attachment: { path: string; name: string; size: number };
	refresh_context: { success: true };
	compact_context: { success: true };
	list_sessions: RemoteSessionPage;
	session_history: RemoteChatPage;
	mark_session_seen: { success: true };
	get_artifact: { artifact: RemoteArtifact };
	capture_permission: { allowed: boolean };
	capture_studio_window: RemoteCaptureResult;
	/** `lane` è il record della corsia come lo salva l'host; `archive` ne restituisce l'esito. */
	lane_action: { lane?: Record<string, unknown>; outcome?: Record<string, unknown> };
}

/** Immagine di una singola cattura della finestra di Studio (R-REM-39, mai salvata sul relay). */
export interface RemoteCaptureResult {
	mimeType: string;
	/** Immagine in base64, già ridimensionata sotto il tetto del frame. */
	data: string;
	capturedAt: number;
}

export interface RemotePromptImage {
	type: 'image';
	data?: string;
	path?: string;
	mimeType: string;
}

/**
 * Posizione di un'immagine dentro il testo inviato: e' il badge che il composer
 * aveva nel testo al momento dell'invio (CMP-089). `image` e' l'indice fra le
 * immagini dell'elenco, `start`/`end` sono offset in caratteri nel testo.
 */
export interface RemoteImageRef {
	image: number;
	start: number;
	end: number;
}

export type CommandErrorCode =
	| 'host_offline'
	| 'timeout'
	| 'unsupported'
	| 'not_found'
	| 'rejected'
	| 'disabled'
	| 'failed';

export interface CommandError {
	code: CommandErrorCode;
	message: string;
}

// ---------------------------------------------------------------------------
// Frame WebSocket
// ---------------------------------------------------------------------------

/** Studio -> relay, su `API.hostSocket` con `Authorization: Bearer <credential>`. */
export type HostFrame =
	| {
			type: 'hello';
			protocol: ProtocolId;
			features: string[];
			host: { name: string; platform: Platform; appVersion: string };
	  }
	/** `seq` cresce dentro una connessione; il relay accetta la prima istantanea di ogni connessione. */
	| { type: 'snapshot'; seq: number; state: HostState }
	/** `data` segue `RemoteCommandData` per il tipo del comando. */
	| { type: 'command_result'; commandId: string; ok: boolean; error?: CommandError; data?: unknown }
	/** Solo per le corsie elencate nell'ultimo `chat_watch`. */
	| { type: 'chat_event'; projectId: string; laneId: string; event: RemoteChatEvent }
	| { type: 'pong'; seq: number };

/** Relay -> Studio. */
export type RelayToHostFrame =
	| {
			type: 'welcome';
			protocol: ProtocolId;
			relay: RelayInfo;
			features: Feature[];
			heartbeatMs: number;
			clients: DeviceInfo[];
	  }
	/** Dispositivi collegati in questo momento: alimentano l'indicatore di Studio. */
	| { type: 'clients'; clients: DeviceInfo[] }
	/**
	 * `delivery` c'e' solo per un `create_task` che viene dall'outbox di una
	 * macchina spenta e che la macchina ha dichiarato di saper ricevere con
	 * `task_delivery` (S11-Q1). `commandId` resta quello del telefono a ogni
	 * ritentativo: la macchina risponde solo dopo aver salvato e un secondo
	 * invio con lo stesso id riusa il lavoro gia' consegnato.
	 */
	| { type: 'command'; commandId: string; device: DeviceInfo; command: RemoteCommand; delivery?: RemoteTaskDelivery }
	/**
	 * Corsie che almeno un dispositivo segue adesso; sostituisce l'elenco precedente.
	 * Lo ricevono solo le macchine con `chat`: le altre non conoscono il frame.
	 */
	| { type: 'chat_watch'; lanes: RemoteLaneRef[] }
	| { type: 'ping'; seq: number; t: number };

/** PWA -> relay, su `API.clientSocket` con il cookie di sessione. */
export type ClientFrame =
	/**
	 * `snapshots` elenca cio' che il client ha gia' salvato (`seq` e
	 * `receivedAt` di ogni macchina): il relay non rimanda uno stato identico,
	 * cosi' le riconnessioni frequenti della PWA non ritrasportano ogni volta
	 * l'intero insieme degli stati (fino a qualche centinaio di KB).
	 */
	| {
			type: 'hello';
			protocol: ProtocolId;
			snapshots?: Array<{ hostId: string; seq: number; receivedAt: number }>;
	  }
	/**
	 * `commandId` lo genera il client (UUID) e torna nel risultato.
	 * `deferIfOffline` vale solo per `create_task`: con la macchina spenta il
	 * relay conserva il comando e lo consegna al ritorno (R-REM-22). Per un
	 * lavoro rinviato verso una macchina con `task_delivery` lo stesso
	 * `commandId` resta valido anche nei ritentativi, che non creano doppioni.
	 */
	| { type: 'command'; commandId: string; hostId: string; command: RemoteCommand; deferIfOffline?: boolean }
	/**
	 * Annulla un lavoro rinviato non ancora consegnato. `cancelId`, se
	 * presente, torna nel `command_result` con lo stesso `commandId`: cosi' la
	 * PWA distingue l'esito dell'annullamento da quello del comando originale,
	 * che usa `commandId` per entrambi (RV-R7).
	 */
	| { type: 'cancel_deferred'; hostId: string; commandId: string; cancelId?: string }
	/** Inizia o smette di seguire la chat di una corsia (`laneId` `main` per la Principale). */
	| { type: 'chat_subscribe'; hostId: string; projectId: string; laneId: string }
	| { type: 'chat_unsubscribe'; hostId: string; projectId: string; laneId: string }
	| { type: 'pong'; seq: number }
	| { type: 'visibility'; visible: boolean };

/** Relay -> PWA. */
export type RelayToClientFrame =
	| {
			type: 'welcome';
			protocol: ProtocolId;
			relay: RelayInfo;
			heartbeatMs: number;
			device: DeviceInfo;
			hosts: HostSummary[];
	  }
	/** Elenco cambiato: macchina abbinata, rinominata o revocata. */
	| { type: 'hosts'; hosts: HostSummary[] }
	| { type: 'host_status'; host: HostSummary }
	| { type: 'host_snapshot'; hostId: string; seq: number; receivedAt: number; state: HostState }
	| {
			type: 'command_result';
			hostId: string;
			commandId: string;
			ok: boolean;
			error?: CommandError;
			data?: unknown;
			/** Comando conservato dal relay per una macchina spenta (`deferIfOffline`). */
			deferred?: boolean;
			/** Presente solo nella risposta a un `cancel_deferred` che l'ha mandato. */
			cancelId?: string;
	  }
	| { type: 'chat_event'; hostId: string; projectId: string; laneId: string; event: RemoteChatEvent }
	| { type: 'ping'; seq: number; t: number };

// ---------------------------------------------------------------------------
// API HTTP
// ---------------------------------------------------------------------------

/** Versione del relay installato: Studio e PWA la mostrano e la confrontano. */
export interface RelayInfo {
	version: string;
	/** Versioni di protocollo accettate dalle macchine. */
	protocol: { name: string; min: number; max: number };
}

/**
 * Risposta pubblica di `/healthz`. Studio la legge quando il relay lo chiude
 * con `CloseCode.incompatible`, per dire chi va aggiornato: Studio o il relay.
 */
export interface HealthResponse {
	ok: true;
	service: 'omp-studio-relay';
	version: string;
	protocol: { name: string; min: number; max: number };
}

export const API = {
	pairDevice: '/v1/pair/device',
	pairHost: '/v1/pair/host',
	session: '/v1/session',
	logout: '/v1/session/logout',
	codes: '/v1/codes',
	devices: '/v1/devices',
	hosts: '/v1/hosts',
	hostSocket: '/v1/host',
	clientSocket: '/v1/client',
	pushVapidPublicKey: '/v1/push/vapid-public-key',
	pushSubscriptions: '/v1/push/subscriptions',
	preview: '/v1/preview',
	/** R-MI-56: l'host autenticato chiede quale relay iroh dichiara il server. */
	hostInfo: '/v1/host/info',
	/** R-REM-25: l'host genera il codice di un nuovo telefono. */
	hostCodes: '/v1/host/codes',
	/** R-MI-55: deposito (autenticato) e ritiro (una volta) del codice corto. */
	hostMailbox: '/v1/host/mailbox',
	mailbox: '/v1/mailbox/',
	/** R-MI-52: l'host revoca un telefono abbinato a lui. */
	hostDevices: '/v1/host/devices/',
	/** R-MI-52/R-REM-39: elenco dei telefoni abbinati a questo host. */
	hostDeviceList: '/v1/host/devices',
	/** R-REM-37: l'host crea un QR monouso per il punto della chat. */
	hostHandoff: '/v1/host/handoff',
	/** R-REM-37: pagina aperta dalla fotocamera del telefono. */
	handoffPage: '/h/'
} as const;

/** R-REM-37: validità del QR monouso per il punto della chat. */
export const HANDOFF_TTL_MS = 2 * 60_000;

export interface HandoffCreateRequest {
	projectId: string;
	laneId: string;
	messageId: string;
}

export interface HandoffCreateResponse {
	/** Token monouso (anche dentro l'URL); non è un codice di abbinamento. */
	token: string;
	/** URL da disegnare nel QR. */
	url: string;
	expiresAt: number;
}

export interface HostDeviceItem extends DeviceInfo {
	createdAt: number;
	lastSeenAt: number | null;
	lastActiveAt: number | null;
	captureAllowed?: boolean;
}

export interface HostDevicesResponse {
	devices: HostDeviceItem[];
}

/** R-MI-55: validita' del deposito del codice corto, uguale a quella dei codici. */
export const MAILBOX_TTL_MS = 10 * 60_000;

/** R-MI-55: tetto del corpo cifrato del deposito (il codice completo e' ~2 KB). */
export const MAILBOX_MAX_BYTES = 16 * 1024;

/** Stato del deposito di un codice corto: il relay vede solo il cifrato. */
export interface MailboxDepositRequest {
	/** Impronta SHA-256 del codice corto: il relay non conserva il codice. */
	id: string;
	/** `salt || nonce || ciphertext` in base64url. */
	payload: string;
}
export interface MailboxDepositResponse {
	expiresAt: number;
}
export interface MailboxWithdrawResponse {
	payload: string;
}

/** R-MI-56: risposta di `GET /v1/host/info`, da variabile d'ambiente del server. */
export interface HostInfoResponse {
	irohRelay: string | null;
}

/** Percorso con cui il relay serve un prototipo pubblicato: `/p/<id>/`. */
export const PREVIEW_PATH_PREFIX = '/p/';

/** Tetto del documento HTML di un prototipo pubblicato con `POST /v1/preview`, in byte UTF-8. */
export const PREVIEW_MAX_HTML_BYTES = 1024 * 1024;

export interface PublishPreviewRequest {
	html: string;
}

export interface PublishPreviewResponse {
	/** Percorso relativo da mettere in un `<iframe sandbox="allow-scripts">`. */
	url: string;
}

/** Cookie di sessione dei dispositivi: `HttpOnly`, `SameSite=Strict`, `Secure` in HTTPS. */
export const SESSION_COOKIE = 'relay_session';

/** Validita' di un codice di abbinamento. */
export const PAIRING_CODE_TTL_MS = 10 * 60_000;

/** Primo dispositivo con `adminToken`, gli altri con un `code` emesso da un dispositivo abbinato. */
export interface PairDeviceRequest {
	name: string;
	code?: string;
	adminToken?: string;
}
export interface PairDeviceResponse {
	device: DeviceInfo;
}

/** Chiamata dal bridge Rust di Studio; la credenziale si vede solo qui. */
export interface PairHostRequest {
	code: string;
	hostId: string;
	name: string;
	platform: Platform;
	appVersion: string;
}
export interface PairHostResponse {
	hostId: string;
	credential: string;
}

export type PairingKind = 'device' | 'host';
export interface CreateCodeRequest {
	kind: PairingKind;
}
export interface CreateCodeResponse {
	code: string;
	kind: PairingKind;
	expiresAt: number;
}

export interface SessionResponse {
	device: DeviceInfo;
}

export interface DeviceListItem extends DeviceInfo {
	createdAt: number;
	lastSeenAt: number | null;
	current: boolean;
	online: boolean;
}
export interface DevicesResponse {
	devices: DeviceListItem[];
}
export interface HostsResponse {
	hosts: HostSummary[];
}

/**
 * Corpo degli errori HTTP. Codici: `bad_request` 400, `unauthorized` 401,
 * `forbidden_origin` 403, `not_found` 404, `rate_limited` 429.
 */
export interface ApiError {
	error: { code: string; message: string };
}

// ---------------------------------------------------------------------------
// Codici di abbinamento
// ---------------------------------------------------------------------------

/** Alfabeto di Crockford: niente I, L, O, U, per poterli dettare e trascrivere. */
export const PAIRING_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

/**
 * Riporta un codice digitato alla forma canonica: maiuscole, senza trattini
 * e spazi, con le lettere ambigue lette come cifre. `null` se non e' un codice.
 */
export function normalizePairingCode(input: string): string | null {
	const code = input
		.toUpperCase()
		.replace(/[\s-]/g, '')
		.replace(/O/g, '0')
		.replace(/[IL]/g, '1');
	if (code.length !== PAIRING_CODE_LENGTH) return null;
	for (const char of code) {
		if (!PAIRING_ALPHABET.includes(char)) return null;
	}
	return code;
}

/** `ABCD1234` -> `ABCD-1234`, per mostrarlo e dettarlo. */
export function formatPairingCode(code: string): string {
	return `${code.slice(0, 4)}-${code.slice(4)}`;
}

// ---------------------------------------------------------------------------
// Notifiche Web Push (Gate R44 - R9)
// ---------------------------------------------------------------------------

export interface VapidPublicKeyResponse {
	publicKey: string;
}

export interface PushSubscriptionKeys {
	p256dh: string;
	auth: string;
}

export interface PushSubscriptionData {
	endpoint: string;
	keys: PushSubscriptionKeys;
	expirationTime?: number | null;
}

export interface SavePushSubscriptionRequest {
	subscription: PushSubscriptionData;
	userAgent?: string;
	/**
	 * Lingua della UI del dispositivo: il relay localizza titolo e corpo delle
	 * notifiche. Assente (client vecchi) vale l'inglese.
	 */
	language?: 'it' | 'en';
}

export interface SavePushSubscriptionResponse {
	ok: boolean;
	subscriptionId: string;
}

export interface DeletePushSubscriptionRequest {
	endpoint?: string;
}

export interface PushNotificationPayload {
	title: string;
	body: string;
	icon?: string;
	badge?: string;
	tag?: string;
	data?: {
		hostId?: string;
		projectId?: string;
		laneId?: string;
		requestId?: string;
		type?: 'attention' | 'quota' | 'idle' | 'dismiss' | string;
		url?: string;
		/** R-REM-38: tag della notifica da ritirare quando la richiesta è già risolta altrove. */
		dismissTag?: string;
		/**
		 * Contenuto strutturato della notifica: il relay lo ricompone nella lingua
		 * dichiarata dalla sottoscrizione al momento dell'invio (`pushText.ts`).
		 * `title`/`body` restano la resa inglese predefinita per i client vecchi.
		 */
		text?: PushNotificationText;
	};
}

/** Contenuto strutturato di una notifica, sufficiente a comporla in ogni lingua. */
export interface PushNotificationText {
	kind: 'attention' | 'quota_blocked' | 'quota_provider_exhausted' | 'lane_idle';
	hostName: string;
	projectName?: string | null;
	/** Titolo o messaggio della richiesta in attesa. */
	question?: string | null;
	/** `quota_exhausted` oppure un errore del fornitore. */
	reason?: string | null;
	provider?: string | null;
	account?: string | null;
	laneTitle?: string | null;
}
