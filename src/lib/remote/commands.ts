/**
 * Gestione dei comandi remoti ricevuti dal relay (Gate R44).
 *
 * Riceve RemoteCommandEvent da remoteBridge.onCommand, valida stato, progetto e task,
 * instrada verso promptBus o i gestori esecutivi di Studio, risponde sempre
 * con remoteBridge.commandResult e mostra un avviso locale in-app (non OS).
 */

import type {
	CommandError,
	CommandErrorCode,
	DeviceInfo,
	RemoteAnswer,
	RemoteArtifact,
	RemoteChatPage,
	RemoteCommand,
	RemoteComposerCatalog,
	RemoteImageRef,
	RemotePromptImage,
	RemoteFolderList,
	RemoteScheduleChoice,
	RemoteSessionPage,
	RemoteTaskOptions,
	RemoteTaskDetail,
	RemoteDispatchAnswer,
	RemoteDispatchOutcome,
	RemoteDispatchDestination,
	RemoteLaneAction,
	RemoteCommandData,
	RemoteTaskDelivery,
	RemoteCaptureResult
} from '$remote-protocol';
import { PEER_ONLY_COMMANDS } from '$remote-protocol';
import { remoteBridge, type RemoteCommandEvent } from './bridge';
import { remoteStore } from './remoteStore.svelte';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { taskStore } from '#lib/stores/tasks.svelte.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { worktreeErrorMessage } from '#lib/lanes/laneCleanup.ts';
import type { LaneRecord } from '#lib/stores/lanes.svelte.ts';
import type { AgentLane } from '#lib/types/lanes.ts';
import { promptBus } from '#lib/agent/promptBus.ts';
import { agentControl } from '#lib/agentAccess/control.svelte.ts';
import type { PromptAnswer } from '#lib/agent/askAnswers.ts';
import type { ImageRef } from '#lib/agent/userImages.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { migrateTaskMachine } from '#lib/stores/autoDispatchGate.ts';
import { isAskFormSubmission } from '#lib/agent/askForm.ts';
import type { DispatchChoice } from '#lib/lanes/queueDispatch.ts';
import { noteAnswerSource, trackMessage, trackSlashes, trackUsage } from '#lib/usage/track.ts';
/** Esito strutturato dell'avvio di un task condiviso tra GUI, Companion e Controllo Remoto. */
export type RunTaskOutcome =
	| {
			kind: 'started';
			laneId?: string;
			/** Destinazione effettiva e motivo della scelta, quando li decide il dispatcher. */
			choice?: DispatchChoice;
	  }
	| {
			kind: 'blocked';
			reason: string;
			/** `main_blocked`: Principale ferma per un motivo che un worktree non risolve. */
			code?: 'main_blocked';
			/**
			 * Annullato dall'utente (dialogo di origin), non un blocco: la
			 * superficie lo mostra dove serve ma non lo annuncia come esito
			 * (MI-2), altrimenti ogni «Annulla» diventa un errore.
			 */
			cancelled?: true;
	  }
	| { kind: 'needs_confirmation'; confirmationId?: string; message?: string }
	| { kind: 'failed'; message: string };

/**
 * Rifiuto di un comando con il suo codice: gli esecutori la lanciano quando
 * l'azione non si puo' fare (`not_found`, `rejected`...). Ogni altro errore
 * arriva al dispositivo come `failed`.
 */
export class RemoteCommandFailure extends Error {
	readonly code: CommandErrorCode;
	constructor(code: CommandErrorCode, message: string) {
		super(message);
		this.name = 'RemoteCommandFailure';
		this.code = code;
	}
}

/**
 * Valida i riferimenti posizionali delle immagini (CMP-089) arrivati da un
 * dispositivo: indici entro le immagini presenti, offset crescenti e dentro il
 * testo davvero inviato. Assente = nessun riferimento (host precedenti).
 */
export function validateImageRefs(
	refs: unknown,
	imageCount: number,
	textLength: number
): ImageRef[] {
	if (refs === undefined) return [];
	if (!Array.isArray(refs)) {
		throw new RemoteCommandFailure('rejected', 'imageRefs non valido: atteso un array');
	}
	const result: ImageRef[] = [];
	let previousEnd = 0;
	for (const raw of refs) {
		if (!raw || typeof raw !== 'object') {
			throw new RemoteCommandFailure('rejected', 'imageRefs non valido: voce non valida');
		}
		const { image, start, end } = raw as { image?: unknown; start?: unknown; end?: unknown };
		if (
			typeof image !== 'number' ||
			!Number.isInteger(image) ||
			image < 0 ||
			image >= imageCount
		) {
			throw new RemoteCommandFailure(
				'rejected',
				`Riferimento immagine "${String(image)}" fuori intervallo (immagini: ${imageCount})`
			);
		}
		if (
			typeof start !== 'number' ||
			typeof end !== 'number' ||
			!Number.isInteger(start) ||
			!Number.isInteger(end) ||
			start < previousEnd ||
			end <= start ||
			end > textLength
		) {
			throw new RemoteCommandFailure('rejected', 'Posizione del riferimento immagine non valida');
		}
		previousEnd = end;
		result.push({ image, start, end });
	}
	return result;
}

export interface RemoteLaneTarget {
	project: Project;
	lane: AgentLane | LaneRecord | undefined;
	isMain: boolean;
	effectiveLaneId: string;
	surface: 'gui' | 'terminal';
}

/**
 * Progetto, corsia e superficie di un comando remoto: stessa risoluzione per
 * sessione, chat e configurazione della corsia. `includeExternal` resta
 * configurabile per la chat, che tiene fuori i progetti esterni.
 */
export function resolveRemoteLaneTarget(
	projectId: string,
	laneId: string | null,
	options: { includeExternal?: boolean } = {}
): RemoteLaneTarget {
	const project = projectStore.projects.find(
		(p) => p.id === projectId && (options.includeExternal !== false || !p.external)
	);
	if (!project) {
		throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_project_not_found({ project: projectId }));
	}

	const isMain = !laneId || laneId === 'main';
	const effectiveLaneId = isMain ? 'main' : laneId;

	const lane = laneOrchestrator.laneRecord(project, effectiveLaneId);
	if (!lane && !isMain) {
		throw new RemoteCommandFailure(
			'not_found',
			m.l10n_lab_remote_lane_not_found({ lane: laneId ?? 'main', project: projectId })
		);
	}

	const surface = (project.lane.laneId === effectiveLaneId)
		? project.lane.surface
		: (lane?.surface ?? 'gui');

	return { project, lane, isMain, effectiveLaneId, surface };
}

export interface RemoteTaskPatch {
	prompt?: string;
	schedule?: RemoteScheduleChoice | null;
	options?: RemoteTaskOptions;
	images?: { keep: number[]; add: RemotePromptImage[] };
}

/**
 * Azioni di Studio dietro ai comandi. Le validazioni comuni (controllo remoto
 * acceso, progetto esistente, task del progetto e ancora in coda) le fa
 * `handleRemoteCommand` prima di chiamarle.
 */
export interface RemoteCommandExecutor {
	resumeSession: (projectId: string, sessionId: string) => Promise<{ laneId: string }>;
	design: (
		path: string,
		command: Extract<RemoteCommand, { kind: 'list_designs' | 'design_boards' | 'design_html' | 'design_feedback' }>,
		check: () => Promise<void>
	) => Promise<RemoteCommandData['list_designs' | 'design_boards' | 'design_html' | 'design_feedback']>;
	runTask: (
		projectId: string,
		taskId: string,
		options?: { follow?: boolean; destination?: RemoteDispatchDestination; viewLaneId?: string }
	) => Promise<RunTaskOutcome | void> | RunTaskOutcome | void;
	waitQuotaReset: (projectId: string, laneId?: string) => Promise<void> | void;
	dismissQuotaBlocked: (projectId: string, laneId?: string) => Promise<void> | void;
	createTask: (
		projectId: string,
		prompt: string,
		schedule: RemoteScheduleChoice | null,
		options?: RemoteTaskOptions,
		images?: RemotePromptImage[],
		/** Presente solo per un lavoro rinviato attestato dal relay (S11-Q1). */
		delivery?: RemoteTaskDelivery,
		imageRefs?: RemoteImageRef[]
	) => Promise<{ taskId: string; created?: boolean }>;
	updateTask: (projectId: string, taskId: string, patch: RemoteTaskPatch) => Promise<void>;
	deleteTask: (projectId: string, taskId: string) => Promise<void>;
	moveTask: (projectId: string, taskId: string, toIndex: number) => Promise<void>;
	getTask: (projectId: string, taskId: string) => Promise<RemoteTaskDetail>;
	respondDispatch: (
		projectId: string,
		confirmationId: string,
		answer: RemoteDispatchAnswer
	) => Promise<RemoteDispatchOutcome | undefined>;
	refreshQuota: () => Promise<void>;
	abort: (projectId: string, laneId: string | null) => Promise<void>;
	sendPrompt: (
		projectId: string,
		laneId: string | null,
		text: string,
		whileBusy: 'steer' | 'follow_up',
		images?: RemotePromptImage[],
		attachments?: Array<{ path: string; name: string }>,
		imageRefs?: RemoteImageRef[]
	) => Promise<void>;
	stageAttachment: (
		projectId: string,
		laneId: string | null,
		fileName: string,
		data: string,
		chunkIndex?: number,
		totalChunks?: number,
		stageId?: string
	) => Promise<{ path: string; name: string; size: number }>;
	refreshContext: (projectId: string, laneId: string | null, force?: boolean) => Promise<{ success: true }>;
	compactContext: (projectId: string, laneId: string | null) => Promise<{ success: true }>;
	getArtifact: (
		projectId: string,
		laneId: string | null,
		messageId: string
	) => Promise<{ artifact: RemoteArtifact }>;
	chatHistory: (
		projectId: string,
		laneId: string | null,
		before: string | null,
		limit: number
	) => Promise<RemoteChatPage>;
	listProjectFolders: () => Promise<RemoteFolderList>;
	/** La cartella va verificata sotto la radice dei progetti: il percorso arriva da un dispositivo. */
	openProject: (path: string) => Promise<{ projectId: string }>;
	/**
	 * Auto-avvio esclusivo (F20): accendere su questa macchina lo spegne sulle
	 * altre, che lo chiedono a loro volta. `projectId` è l'id locale all'host.
	 */
	setAutoDispatch: (projectId: string, enabled: boolean) => void;
	/**
	 * Corsie chieste da un'altra istanza (R-MI-06): worktree e registro sono
	 * di questa macchina. `projectId` è l'id locale all'host.
	 */
	laneAction: (projectId: string, action: RemoteLaneAction) => Promise<RemoteCommandData['lane_action']>;
	/**
	 * Coda arrivata da un'altra macchina (F19): si fonde per task, non si
	 * sovrascrive il file — i task creati qui nel frattempo restano.
	 * `writer` e' il peer autenticato dal collegamento (l'id del dispositivo
	 * nel frame), mai il `writer` scritto nel payload: quello decide come
	 * migrare i `local` e la macchina mittente non deve poterlo imporre.
	 */
	writeQueue: (projectPath: string, tasksJson: string, writer?: string) => Promise<void>;
	/** Coda di questo progetto, come JSON: la chiede un'altra copia (F19). */
	readQueue: (projectPath: string) => Promise<string>;
	/**
	 * Chiude il progetto su questa macchina, chiesto da un'altra finestra
	 * (R-MI-20). La conferma sul lavoro interrotto l'ha già data chi lo chiede.
	 */
	closeProject: (projectId: string) => void;
	createProject: (
		name: string,
		github: { visibility: 'private' | 'public' } | null
	) => Promise<{ projectId: string }>;
	composerCatalog: (projectId: string, laneId: string | null) => Promise<RemoteComposerCatalog>;
	setLaneRole: (projectId: string, laneId: string | null, roleId: string) => Promise<void>;
	setLaneModel: (
		projectId: string,
		laneId: string | null,
		provider: string,
		modelId: string
	) => Promise<void>;
	setLaneThinking: (projectId: string, laneId: string | null, level: string) => Promise<void>;
	listSessions: (
		projectId: string,
		before: string | null,
		limit: number,
		query?: string
	) => Promise<RemoteSessionPage>;
	sessionHistory: (
		projectId: string,
		sessionId: string,
		before: string | null,
		limit: number
	) => Promise<RemoteChatPage>;
	markSessionSeen: (
		projectId: string,
		laneId: string | null,
		sessionId: string,
		completionId: string
	) => Promise<void>;
	/**
	 * R-REM-39: cattura la sola finestra di Studio per il dispositivo indicato.
	 * Il permesso vive sul desktop ed è verificato di nuovo nel processo nativo.
	 */
	captureStudioWindow?: (device: DeviceInfo) => Promise<RemoteCaptureResult>;
}

export interface CommandProjectInfo {
	id: string;
	name: string;
	canonicalProjectPath?: string | null;
}

export interface CommandTaskInfo {
	id: string;
	projectPath?: string;
	status?: string;
	/**
	 * Macchina scelta per il lavoro, nella forma di Studio: `local` = questa,
	 * altrimenti l'id di una macchina collegata (`StudioTask.machineId`).
	 */
	machineId?: string;
}

export interface CommandContext {
	isEnabled: () => boolean;
	findProject: (id: string) => CommandProjectInfo | undefined;
	/** Il task nella coda di `project`: lo stesso id vive anche negli specchi delle altre macchine. */
	findTask: (id: string, project: CommandProjectInfo) => CommandTaskInfo | undefined;
	/** Nome leggibile di una macchina collegata, per i messaggi d'errore. */
	machineName?: (machineId: string) => string | undefined;
	/** Id di questa macchina nel collegamento fra computer (per i suoi lavori). */
	selfMachineId?: () => string | null;
	/**
	 * Canale da cui arriva il comando (R-REM-24): `phone` e' il relay della
	 * PWA, `desktop` il collegamento fra computer, dove Rust confina percorsi
	 * e ambiti. Assente = `phone`: un contesto nuovo non deve accettare per
	 * distrazione i comandi riservati alle altre istanze.
	 */
	channel?: 'phone' | 'desktop';
	/**
	 * Il comando e' ancora atteso da Rust? Sul collegamento fra computer una
	 * revoca arrivata mentre il comando era gia' in volo deve fermare la
	 * finestra prima del passo irreversibile (RV11-19). Il canale del telefono
	 * non ha ancora questo controllo: senza `commandAlive` si comporta come
	 * prima.
	 */
	commandAlive?: (commandId: string) => Promise<boolean>;
	executor: RemoteCommandExecutor;
	resolvePrompt?: (params: {
		projectId: string;
		requestId: string;
		laneId: string | null;
		answer: RemoteAnswer;
	}) => Promise<boolean>;
	reportResult: (commandId: string, ok: boolean, error?: CommandError, data?: unknown) => Promise<void>;
	notify?: (
		device: DeviceInfo,
		project: { id: string; name: string },
		kind: RemoteCommand['kind'],
		laneId?: string | null
	) => void;
}

/**
 * Verifica se un task appartiene al progetto del comando confrontando percorsi e identificatori.
 */
export function taskBelongsToProject(
	task: CommandTaskInfo,
	project: CommandProjectInfo
): boolean {
	if (!task.projectPath) return false;
	const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
	const tNorm = normalize(task.projectPath);
	if (tNorm === normalize(project.id)) return true;
	if (project.canonicalProjectPath && tNorm === normalize(project.canonicalProjectPath)) {
		return true;
	}
	return false;
}

/**
 * Task di un comando nella coda del progetto indicato. Una coda condivisa fra
 * computer tiene lo stesso id anche nello specchio dell'altra macchina: cercare
 * solo per id poteva trovare quello e rifiutare l'avvio. Il ripiego serve al
 * messaggio d'errore («non e' di questo progetto» invece di «non trovato»).
 */
export function findCommandTask(id: string, project: CommandProjectInfo): CommandTaskInfo | undefined {
	const scoped = project.canonicalProjectPath
		? taskStore.taskInProject(project.canonicalProjectPath, id)
		: undefined;
	return scoped ?? taskStore.taskById(id);
}

// Etichette risolte a ogni uso: la lingua cambia a runtime senza ricaricare la WebView.
const ACTION_LABEL_KEYS: Record<RemoteCommand['kind'], () => string> = {
	resume_session: () => m.remote_resumed(),
	list_designs: () => m.design_title(),
	design_boards: () => m.design_title(),
	design_html: () => m.design_title(),
	design_feedback: () => m.remote_design_feedback(),
	respond_ui: () => m.l10n_lab_remote_action_respond_ui(),
	run_task: () => m.l10n_lab_remote_action_run_task(),
	wait_quota_reset: () => m.l10n_lab_remote_action_wait_quota_reset(),
	dismiss_quota_blocked: () => m.l10n_lab_remote_action_dismiss_quota_blocked(),
	create_task: () => m.l10n_lab_remote_action_create_task(),
	update_task: () => m.l10n_lab_remote_action_update_task(),
	delete_task: () => m.l10n_lab_remote_action_delete_task(),
	move_task: () => m.l10n_lab_remote_action_move_task(),
	get_task: () => m.l10n_lab_remote_action_get_task(),
	respond_dispatch: () => m.l10n_lab_remote_action_respond_dispatch(),
	refresh_quota: () => m.l10n_lab_remote_action_refresh_quota(),
	abort: () => m.l10n_lab_remote_action_abort(),
	send_prompt: () => m.l10n_lab_remote_action_send_prompt(),
	chat_history: () => m.l10n_lab_remote_action_chat_history(),
	list_project_folders: () => m.l10n_lab_remote_action_list_project_folders(),
	set_auto_dispatch: () => m.l10n_lab_remote_action_set_auto_dispatch(),
	lane_action: () => m.l10n_lab_remote_action_lane_action(),
	read_queue: () => m.l10n_lab_remote_action_read_queue(),
	write_queue: () => m.l10n_lab_remote_action_write_queue(),
	open_project: () => m.l10n_lab_remote_action_open_project(),
	close_project: () => m.l10n_lab_remote_action_close_project(),
	create_project: () => m.l10n_lab_remote_action_create_project(),
	composer_catalog: () => m.l10n_lab_remote_action_composer_catalog(),
	set_lane_role: () => m.l10n_lab_remote_action_set_lane_role(),
	set_lane_model: () => m.l10n_lab_remote_action_set_lane_model(),
	set_lane_thinking: () => m.l10n_lab_remote_action_set_lane_thinking(),
	stage_attachment: () => m.l10n_lab_remote_action_stage_attachment(),
	refresh_context: () => m.l10n_lab_remote_action_refresh_context(),
	compact_context: () => m.l10n_lab_remote_action_compact_context(),
	list_sessions: () => m.l10n_lab_remote_action_list_sessions(),
	session_history: () => m.l10n_lab_remote_action_session_history(),
	mark_session_seen: () => m.l10n_lab_remote_action_mark_session_seen(),
	get_artifact: () => m.l10n_lab_remote_action_get_artifact(),
	capture_permission: () => m.phone_capture_title(),
	capture_studio_window: () => m.l10n_lab_remote_action_capture_studio_window()
};

/** Le letture non lasciano traccia: avvisano solo le azioni che cambiano qualcosa. */
const SILENT_KINDS: Partial<Record<RemoteCommand['kind'], true>> = {
	capture_permission: true,
	list_designs: true,
	design_boards: true,
	design_html: true,
	chat_history: true,
	list_project_folders: true,
	composer_catalog: true,
	stage_attachment: true,
	list_sessions: true,
	session_history: true,
	mark_session_seen: true,
	get_artifact: true,
	get_task: true
};
/**
 * Notifica in-app dell'avvenuta esecuzione di un comando remoto, registrata
 * sul transcript della sessione e segnalata sul composer (senza notifiche di sistema).
 */
export function notifyRemoteCommandExecuted(
	device: DeviceInfo,
	project: { id: string; name: string },
	kind: RemoteCommand['kind'],
	laneId?: string | null
): void {
	if (SILENT_KINDS[kind]) return;
	const noticeText = m.l10n_lab_remote_remote_notice({
		device: device.name,
		action: ACTION_LABEL_KEYS[kind](),
		project: project.name
	});

	const session =
		sessionRegistry.getLaneSession(project.id, laneId ?? 'main') ??
		sessionRegistry.getMainSession(project.id);
	if (session) {
		session.flashNotice('info', noticeText);
		session.pushNotice('info', noticeText, 'remote');
	}
}

function toCommandError(err: unknown): CommandError {
	if (err instanceof RemoteCommandFailure) return { code: err.code, message: err.message };
	// I comandi nativi rifiutano con `{ code, message }`, non con un `Error`.
	return { code: 'failed', message: worktreeErrorMessage(err, String(err)) };
}

/**
 * Esito dell'avvio per il dispositivo: partito (con il ramo da aprire) o in
 * attesa di una conferma gia' pubblicata nell'istantanea. Un blocco o un
 * errore diventano il rifiuto del comando.
 */
export function toDispatchOutcome(outcome: RunTaskOutcome | void): RemoteDispatchOutcome | undefined {
	if (!outcome) return undefined;
	switch (outcome.kind) {
		case 'started':
			return { status: 'started', laneId: outcome.laneId ?? 'main' };
		case 'needs_confirmation':
			if (!outcome.confirmationId) {
				throw new RemoteCommandFailure('rejected', outcome.message || m.l10n_lab_remote_confirm_required());
			}
			return { status: 'confirm', confirmationId: outcome.confirmationId };
		case 'blocked':
			throw new RemoteCommandFailure('rejected', outcome.reason || m.l10n_lab_remote_automation_blocked());
		case 'failed':
			throw new RemoteCommandFailure('failed', outcome.message || m.l10n_lab_remote_task_dispatch_failed());
	}
}

/**
 * «Avvia» da remoto per un lavoro assegnato a un'altra macchina (R-REM-19).
 *
 * Il desktop non lo avvia mai qui: l'auto-avvio scarta i candidati con una
 * `machineId` che non e' la propria (`+page.svelte`, `autoDispatchCandidateFor`),
 * e nella GUI il pulsante del lavoro agisce sulla coda della copia aperta.
 * Un `run_task` che arrivasse alla macchina sbagliata partirebbe invece
 * davvero, sulla macchina sbagliata: meglio rifiutare e dire dove va.
 */
function refuseForeignMachine(machineId: string | null | undefined, ctx: CommandContext): void {
	// Il task arriva dalla coda di questa macchina (o da una coda replicata, gia'
	// migrata alla lettura col suo scrittore): un `local` vale lo scrittore,
	// cioe' questa macchina, mai «chi riceve» un comando di terzi (S11-Q2).
	const self = ctx.selfMachineId?.() ?? null;
	const target = migrateTaskMachine(machineId ?? undefined, self ?? 'local');
	if (!target || target === 'local' || target === self) return;
	throw new RemoteCommandFailure(
		'rejected',
		m.l10n_lab_remote_task_other_machine({ machine: ctx.machineName?.(target) ?? target })
	);
}

/**
 * Coda replicata in arrivo dal collegamento fra computer (F19, S11-Q2).
 *
 * Il writer e' il peer autenticato (`event.device.id`), non il campo `writer`
 * del payload: lo scrive la macchina mittente, e un valore sbagliato o
 * falsificato cambierebbe la migrazione dei `local` (un task assegnato al Mac
 * finirebbe attribuito al PC). L'id si passa anche all'esecutore e si
 * sostituisce nel payload; senza id autenticato il payload resta com'e'.
 */
function withAuthenticatedWriter(tasksJson: string, writerId: string | undefined): string {
	const writer = writerId?.trim();
	if (!writer) return tasksJson;
	try {
		const parsed: unknown = JSON.parse(tasksJson);
		if (Array.isArray(parsed)) return JSON.stringify({ tasks: parsed, writer });
		if (!parsed || typeof parsed !== 'object') return tasksJson;
		return JSON.stringify({ ...(parsed as Record<string, unknown>), writer });
	} catch {
		// Payload illeggibile: lo stesso errore lo dara' chi lo interpreta.
		return tasksJson;
	}
}

/**
 * Il comando e' ancora atteso da Rust? Si chiede subito prima di ogni passo
 * irreversibile, non una volta all'arrivo: fra i due momenti una revoca puo'
 * essere arrivata e il comando non deve piu' avere effetti (RV11-19, come
 * `agent_access_command_alive` per il telefono).
 */
async function stillAllowed(ctx: CommandContext, event: RemoteCommandEvent): Promise<void> {
	if (!ctx.commandAlive || (await ctx.commandAlive(event.commandId))) return;
	throw new RemoteCommandFailure('disabled', m.link_error_pairing_revoked({ machine: event.device.name }));
}

/** Letture e trasporto: la PWA e le istanze collegate li mandano da sole (USO-002). */
const PASSIVE_COMMANDS: Partial<Record<RemoteCommand['kind'], true>> = {
	capture_permission: true,
	list_designs: true,
	design_boards: true,
	design_html: true,
	list_project_folders: true,
	read_queue: true,
	write_queue: true,
	refresh_quota: true,
	get_task: true,
	chat_history: true,
	refresh_context: true,
	get_artifact: true,
	composer_catalog: true,
	stage_attachment: true,
	list_sessions: true,
	session_history: true,
	mark_session_seen: true
};

/**
 * Conta un comando riuscito come la stessa azione fatta in Studio, con la sua
 * provenienza (USO-003); solo chi non ha una voce propria va in `remote_command`.
 */
function trackRemoteCommand(command: RemoteCommand, source: 'phone' | 'computer', projectPath: string | null, data: unknown): void {
	if (PASSIVE_COMMANDS[command.kind]) return;
	switch (command.kind) {
		case 'respond_ui':
			// La conta la sessione quando la risposta arriva davvero all'agente.
			return;
		case 'send_prompt':
			// Da un altro computer li ha gia' contati il suo composer.
			if (source === 'phone') trackSlashes(command.text, source);
			trackMessage({ source, projectPath, attachments: Boolean(command.images?.length || command.attachments?.length) });
			return;
		case 'create_task':
			trackUsage('task_create', { source, projectPath });
			if ((data as { dispatch?: RemoteDispatchOutcome } | undefined)?.dispatch?.status === 'started') {
				trackUsage('task_run', { source, projectPath });
			}
			return;
		case 'run_task':
		case 'respond_dispatch':
			if ((data as RemoteDispatchOutcome | undefined)?.status === 'started') {
				trackUsage('task_run', { source, projectPath });
			}
			return;
		case 'capture_studio_window':
			trackUsage('remote_capture', { source, projectPath: null });
			return;
		default:
			trackUsage('remote_command', { source, detail: command.kind, projectPath });
	}
}

/**
 * Esegue la logica di gestione di un comando remoto su un contesto iniettabile.
 * Isolata e testabile senza runtime Tauri.
 */
export async function handleRemoteCommand(
	event: RemoteCommandEvent,
	context: CommandContext
): Promise<void> {
	const { commandId, device, command } = event;
	const usageSource = context.channel === 'desktop' ? 'computer' : 'phone';
	const ctx: CommandContext = {
		...context,
		reportResult: async (id, ok, error, data) => {
			await context.reportResult(id, ok, error, data);
			if (!ok) return;
			const target = 'projectId' in command ? context.findProject(command.projectId) : undefined;
			trackRemoteCommand(command, usageSource, target?.canonicalProjectPath ?? null, data);
		}
	};

	if (!ctx.isEnabled()) {
		await ctx.reportResult(commandId, false, {
			code: 'disabled',
			message: m.l10n_lab_remote_remote_disabled()
		});
		return;
	}

	// R-REM-24, difesa in profondita': i comandi che le istanze si scambiano
	// sul collegamento fra computer non passano dal canale del telefono, dove
	// manca il confinamento di percorsi e ambiti che fa Rust fra computer.
	// Il relay li rifiuta gia': se uno arriva qui, non deve avere effetti.
	if ((ctx.channel ?? 'phone') === 'phone' && PEER_ONLY_COMMANDS[command.kind]) {
		await ctx.reportResult(commandId, false, {
			code: 'unsupported',
			message: m.l10n_lab_remote_peer_only_command({ kind: command.kind })
		});
		return;
	}

	try {
		// Comandi che non riguardano un progetto aperto.
		switch (command.kind) {
			case 'list_project_folders': {
				await ctx.reportResult(commandId, true, undefined, await ctx.executor.listProjectFolders());
				return;
			}
			case 'set_auto_dispatch': {
				await stillAllowed(ctx, event);
				ctx.executor.setAutoDispatch(command.projectId, command.enabled);
				await ctx.reportResult(commandId, true);
				return;
			}
			case 'lane_action': {
				await stillAllowed(ctx, event);
				const data = await ctx.executor.laneAction(command.projectId, command.action);
				await ctx.reportResult(commandId, true, undefined, data);
				return;
			}
			case 'read_queue': {
				const data = await ctx.executor.readQueue(command.projectPath);
				await ctx.reportResult(commandId, true, undefined, data);
				return;
			}
			case 'write_queue': {
				await stillAllowed(ctx, event);
				// Il peer che ha aperto il collegamento e' il writer della coda:
				// il `writer` dentro il payload non decide la migrazione dei
				// `local` (S11-Q2). Vuoto solo per un contesto senza id.
				const writer = event.device.id.trim() || undefined;
				await ctx.executor.writeQueue(
					command.projectPath,
					withAuthenticatedWriter(command.tasks, writer),
					writer
				);
				await ctx.reportResult(commandId, true);
				return;
			}
			case 'close_project': {
				await stillAllowed(ctx, event);
				const closing = ctx.findProject(command.projectId);
				if (!closing) {
					throw new RemoteCommandFailure(
						'not_found',
						m.l10n_lab_remote_project_not_found({ project: command.projectId })
					);
				}
				// L'avviso va prima: chiuso il progetto, la sua sessione non c'è più.
				ctx.notify?.(device, closing, command.kind, null);
				ctx.executor.closeProject(command.projectId);
				await ctx.reportResult(commandId, true);
				return;
			}
			case 'open_project':
			case 'create_project': {
				await stillAllowed(ctx, event);
				const data =
					command.kind === 'open_project'
						? await ctx.executor.openProject(command.path)
						: await ctx.executor.createProject(command.name, command.github);
				await ctx.reportResult(commandId, true, undefined, data);
				const opened = ctx.findProject(data.projectId);
				if (opened) ctx.notify?.(device, opened, command.kind, null);
				return;
			}
			case 'refresh_quota': {
				await ctx.executor.refreshQuota();
				await ctx.reportResult(commandId, true);
				return;
			}
			case 'capture_permission': {
				if (ctx.channel === 'desktop') throw new RemoteCommandFailure('unsupported', m.l10n_lab_remote_capture_unavailable());
				await stillAllowed(ctx, event);
				const phones = await remoteBridge.listPhones();
				await stillAllowed(ctx, event);
				await ctx.reportResult(commandId, true, undefined, {
					allowed: phones.some(phone => phone.id === device.id && phone.captureAllowed)
				});
				return;
			}
			case 'capture_studio_window': {
				// R-REM-39: richiesta esplicita del telefono sbloccato; il
				// permesso per singolo dispositivo è verificato da Rust e non
				// dalla PWA. L'immagine torna solo nel risultato del comando.
				if (!ctx.executor.captureStudioWindow) {
					throw new RemoteCommandFailure(
						'unsupported',
						m.l10n_lab_remote_capture_unavailable()
					);
				}
				await stillAllowed(ctx, event);
				const captured = await ctx.executor.captureStudioWindow(device);
				await stillAllowed(ctx, event);
				await ctx.reportResult(commandId, true, undefined, captured);
				return;
			}
		}

		const project = ctx.findProject(command.projectId);
		if (!project) {
			throw new RemoteCommandFailure(
				'not_found',
				m.l10n_lab_remote_project_not_found({ project: command.projectId })
			);
		}

		// Un task arriva da un dispositivo: deve essere di questo progetto e ancora in coda.
		const queuedTask = (taskId: string): CommandTaskInfo => {
			const task = ctx.findTask(taskId, project);
			if (!task) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_task_not_found({ task: taskId }));
			}
			if (!taskBelongsToProject(task, project)) {
				throw new RemoteCommandFailure(
					'not_found',
					m.l10n_lab_remote_task_not_in_project({ task: taskId, project: command.projectId })
				);
			}
			if (task.status !== 'queued') {
				throw new RemoteCommandFailure(
					'rejected',
					m.l10n_lab_remote_task_not_queued({
						task: taskId,
						status: task.status ?? m.l10n_lab_remote_status_unknown()
					})
				);
			}
			return task;
		};

		let data: unknown;
		let laneId: string | null = null;
		switch (command.kind) {
			case 'respond_ui': {
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				noteAnswerSource(command.requestId, usageSource);
				const handled = ctx.resolvePrompt
					? await ctx.resolvePrompt({
							projectId: command.projectId,
							requestId: command.requestId,
							laneId: command.laneId,
							answer: command.answer
						})
					: false;
				if (!handled) {
					throw new RemoteCommandFailure(
						'not_found',
						m.l10n_lab_remote_interactive_request_not_found({ request: command.requestId })
					);
				}
				break;
			}

			case 'run_task': {
				const runTask = queuedTask(command.taskId);
				refuseForeignMachine(runTask.machineId, ctx);
				await stillAllowed(ctx, event);
				const outcome = await ctx.executor.runTask(command.projectId, command.taskId, {
					follow: false,
					destination: command.destination ?? 'auto',
					...(command.viewLaneId ? { viewLaneId: command.viewLaneId } : {})
				});
				data = toDispatchOutcome(outcome);
				break;
			}

			case 'wait_quota_reset':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.waitQuotaReset(command.projectId, command.laneId ?? undefined);
				break;

			case 'dismiss_quota_blocked':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.dismissQuotaBlocked(command.projectId, command.laneId ?? undefined);
				break;

			case 'create_task': {
				// «Avvia ora» su un lavoro destinato a un'altra macchina (R-REM-19)
				// partirebbe qui, nel posto sbagliato. Si rifiuta prima di creare
				// qualsiasi cosa, con lo stesso errore di `run_task`: il telefono
				// deve mandare il comando alla macchina giusta.
				// La sola messa in coda (`start` assente) passa: il lavoro e' di
				// tutte le copie e parte dove l'ha assegnato l'utente.
				if (command.start) refuseForeignMachine(command.options?.machineId, ctx);
				await stillAllowed(ctx, event);
				const result = await ctx.executor.createTask(
					command.projectId,
					command.prompt,
					command.schedule,
					command.options,
					command.images,
					event.delivery,
					command.imageRefs
				);
				// Il lavoro e' gia' salvato: se l'avvio viene rifiutato resta in coda.
				if (command.start) {
					// La revoca puo' arrivare mentre il task veniva creato: in quel
					// caso resta in coda e non parte (RV11-19).
					await stillAllowed(ctx, event);
					const outcome = await ctx.executor.runTask(command.projectId, result.taskId, {
						follow: false,
						destination: command.start.destination
					});
					data = {
						taskId: result.taskId,
						dispatch: toDispatchOutcome(outcome),
						...(event.delivery
							? { delivery: { commandId: event.delivery.commandId, duplicate: result.created === false } }
							: {})
					};
				} else {
					data = {
						taskId: result.taskId,
						...(event.delivery
							? { delivery: { commandId: event.delivery.commandId, duplicate: result.created === false } }
							: {})
					};
				}
				break;
			}

			case 'update_task': {
				queuedTask(command.taskId);
				await stillAllowed(ctx, event);
				const patch: RemoteTaskPatch = {};
				if (command.prompt !== undefined) patch.prompt = command.prompt;
				if (command.schedule !== undefined) patch.schedule = command.schedule;
				if (command.options !== undefined) patch.options = command.options;
				if (command.images !== undefined) patch.images = command.images;
				await ctx.executor.updateTask(command.projectId, command.taskId, patch);
				break;
			}

			case 'get_task':
				queuedTask(command.taskId);
				data = await ctx.executor.getTask(command.projectId, command.taskId);
				break;

			case 'respond_dispatch':
				await stillAllowed(ctx, event);
				data = await ctx.executor.respondDispatch(
					command.projectId,
					command.confirmationId,
					command.answer
				);
				break;

			case 'delete_task':
				queuedTask(command.taskId);
				await stillAllowed(ctx, event);
				await ctx.executor.deleteTask(command.projectId, command.taskId);
				break;

			case 'move_task':
				queuedTask(command.taskId);
				await stillAllowed(ctx, event);
				await ctx.executor.moveTask(command.projectId, command.taskId, command.toIndex);
				break;

			case 'abort':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.abort(command.projectId, command.laneId);
				break;

			case 'send_prompt':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.sendPrompt(
					command.projectId,
					command.laneId,
					command.text,
					command.whileBusy,
					command.images,
					command.attachments,
					command.imageRefs
				);
				break;

			case 'stage_attachment':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				data = await ctx.executor.stageAttachment(
					command.projectId,
					command.laneId,
					command.fileName,
					command.data,
					command.chunkIndex,
					command.totalChunks,
					command.stageId
				);
				break;

			case 'refresh_context':
				laneId = command.laneId;
				data = await ctx.executor.refreshContext(command.projectId, command.laneId, command.force);
				break;

			case 'compact_context':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				data = await ctx.executor.compactContext(command.projectId, command.laneId);
				break;

			case 'chat_history':
				data = await ctx.executor.chatHistory(
					command.projectId,
					command.laneId,
					command.before,
					command.limit
				);
				break;

			case 'get_artifact':
				laneId = command.laneId;
				data = await ctx.executor.getArtifact(command.projectId, command.laneId, command.messageId);
				break;


			case 'composer_catalog':
				laneId = command.laneId;
				data = await ctx.executor.composerCatalog(command.projectId, command.laneId);
				break;

			case 'set_lane_role':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.setLaneRole(command.projectId, command.laneId, command.roleId);
				break;

			case 'set_lane_model':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.setLaneModel(
					command.projectId,
					command.laneId,
					command.provider,
					command.modelId
				);
				break;

			case 'set_lane_thinking':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.setLaneThinking(command.projectId, command.laneId, command.level);
				break;

			case 'resume_session':
			case 'list_designs':
			case 'design_boards':
			case 'design_html':
			case 'design_feedback': {
				if (ctx.channel === 'desktop' || !project.canonicalProjectPath) {
					throw new RemoteCommandFailure('unsupported', m.design_chat_unavailable());
				}
				await stillAllowed(ctx, event);
				const result = command.kind === 'resume_session'
					? await ctx.executor.resumeSession(project.id, command.sessionId)
					: await ctx.executor.design(project.canonicalProjectPath, command, () => stillAllowed(ctx, event));
				await stillAllowed(ctx, event);
				if ('laneId' in result) laneId = result.laneId;
				data = result;
				break;
			}

			case 'list_sessions':
				data = await ctx.executor.listSessions(
					command.projectId,
					command.before,
					command.limit,
					command.query
				);
				break;

			case 'session_history':
				data = await ctx.executor.sessionHistory(
					command.projectId,
					command.sessionId,
					command.before,
					command.limit
				);
				break;


			case 'mark_session_seen':
				await stillAllowed(ctx, event);
				laneId = command.laneId;
				await ctx.executor.markSessionSeen(
					command.projectId,
					command.laneId,
					command.sessionId,
					command.completionId
				);
				data = { success: true };
				break;
		}

		await ctx.reportResult(commandId, true, undefined, data);
		ctx.notify?.(device, project, command.kind, laneId);
	} catch (err) {
		await ctx.reportResult(commandId, false, toCommandError(err));
	}
}

export interface RemoteCommandSetupOptions {
	clearAttentionRequest?: (projectId: string, laneId: string | null, requestId: string) => void;
}

/**
 * Crea il risolutore di richieste interattive per i comandi remoti.
 * Richiede corrispondenza esatta dell'id richiesta, del progetto e della corsia;
 * non applica fallback permissivi verso altre richieste pendenti nel progetto.
 */
export function createRemotePromptResolver(options: RemoteCommandSetupOptions = {}) {
	return async ({
		projectId,
		requestId,
		laneId,
		answer
	}: {
		projectId: string;
		requestId: string;
		laneId: string | null;
		answer: RemoteAnswer;
	}): Promise<boolean> => {
		if (answer.action === 'form' && !isAskFormSubmission(answer.submission)) {
			return false;
		}
		const promptAnswer = answer as unknown as PromptAnswer;
		if (!requestId) return false;
		const pending = promptBus.getRequest(requestId);
		if (!pending || pending.status !== 'pending') return false;

		// Verifica rigorosa che la richiesta appartenga allo stesso progetto
		if (pending.projectId.trim().toLowerCase() !== projectId.trim().toLowerCase()) {
			return false;
		}

		// Verifica rigorosa che la corsia coincida (null/undefined/vuoto corrispondono alla Principale)
		const expectedLane = (pending.laneId ?? 'main').trim().toLowerCase();
		const commandLane = (laneId ?? 'main').trim().toLowerCase();
		if (expectedLane !== commandLane) {
			return false;
		}

		const handled = await promptBus.resolveRequest(requestId, promptAnswer, {
			projectId,
			laneId: laneId ?? undefined
		});
		if (handled) {
			// Dal telefono risponde l'utente: la conversazione torna a lui (R-AGA-27).
			agentControl.takeByUser(pending.sessionId);
			options.clearAttentionRequest?.(projectId, laneId, requestId);
			return true;
		}
		return false;
	};
}

/**
 * Registra il listener Tauri globale per i comandi remoti e collega gli store di produzione.
 */
export async function setupRemoteCommands(
	executor: RemoteCommandExecutor,
	options: RemoteCommandSetupOptions = {}
): Promise<UnlistenFn> {
	const prodContext: CommandContext = {
		isEnabled: () => remoteStore.status.enabled,
		findProject: (id) => projectStore.projects.find((p) => p.id === id && (!p.machineId || p.machineId === 'local')),
		findTask: findCommandTask,
		// Nome leggibile di una macchina collegata, per i messaggi d'errore.
		machineName: (id) => linkStore.status.peers.find((peer) => peer.id === id)?.name,
		selfMachineId: () => linkStore.status.machineId || null,
		// Canale del telefono (R-REM-24): i comandi del collegamento fra
		// computer qui si rifiutano prima di toccare qualsiasi cosa.
		channel: 'phone',
		executor,
		resolvePrompt: createRemotePromptResolver(options),
		reportResult: async (commandId, ok, error, data) => {
			await remoteBridge.commandResult(commandId, ok, error, data);
		},
		notify: notifyRemoteCommandExecuted
	};

	const desktopContext: CommandContext = {
		...prodContext,
		isEnabled: () => linkStore.status.enabled,
		// Il collegamento fra computer e' l'unico canale da cui i comandi
		// riservati alle istanze devono passare (R-REM-24, R-MI-09).
		channel: 'desktop',
		// RV11-19: una revoca arrivata a comando gia' consegnato ferma la
		// finestra prima del passo irreversibile.
		commandAlive: (commandId) => invoke<boolean>('link_command_alive', { commandId }),
		reportResult: (commandId, ok, error, data) => invoke('link_command_result', {
			commandId, ok, error: error ?? null, data: data ?? null
		})
	};
	const subscriptions = await Promise.allSettled([
		remoteBridge.onCommand((event) => { void handleRemoteCommand(event, prodContext); }),
		listen<RemoteCommandEvent>('link:command', (event) => {
			void handleRemoteCommand(event.payload, desktopContext).catch((error) => console.error('[link] Host action failed:', error));
		})
	]);
	const failed = subscriptions.find((subscription) => subscription.status === 'rejected');
	if (failed) {
		for (const subscription of subscriptions) if (subscription.status === 'fulfilled') subscription.value();
		throw failed.reason;
	}
	// Da qui in poi Rust consegna subito i comandi: prima il listener non
	// esisteva e un comando arrivato all'avvio a freddo andava perso (T11-Q3).
	await remoteBridge.frontendReady();
	return () => {
		for (const subscription of subscriptions) if (subscription.status === 'fulfilled') subscription.value();
	};
}
