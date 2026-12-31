/**
 * Comandi dell'accesso agenti nella WebView (R-AGA-09…18).
 *
 * Rust ha gia' autenticato il client, controllato permesso e progetto
 * ammesso; qui si ricontrolla il progetto (difesa in profondita') e si
 * usano le stesse azioni di Studio: consegna idempotente nella coda vera,
 * dispatcher in una corsia nuova, conferme pubblicate dove Maurizio le vede,
 * render host del viewer per le anteprime. Il contesto e' iniettabile: la
 * logica si prova senza Tauri.
 */

import type { TranscriptEntry } from '#lib/agent/session.svelte.ts';
import type { RunTaskOutcome } from '#lib/remote/commands.ts';
import type { DispatchChoice } from '#lib/lanes/queueDispatch.ts';
import { noteAnswerSource, trackUsage } from '#lib/usage/track.ts';
import type { PreviewRenderAck } from '#lib/prototype/renderRequests.ts';
import type { PromptAnswer } from '#lib/agent/askAnswers.ts';
import type { AgentControlStore, AgentJobRecord, AgentJobRecordStore } from './control.svelte.ts';
import { buildPromptAnswer, parseReplies } from './questions.ts';
import {
	AgentAccessFailure,
	type AgentCommandEvent,
	type AgentPrincipal,
	type JobControl,
	type JobPreview,
	type JobView
} from './protocol.ts';
import {
	buildJobView,
	isFinalStatus,
	jobTurn,
	previewsFromEntry,
	readUpdates,
	type JobInput,
	type JobPromptInput,
	type JobSessionInput
} from './jobs.ts';
import { validateAgentReferences } from './referencePolicy.ts';

export const MAX_PROMPT_LENGTH = 20_000;
const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const PREVIEW_FILE_PATTERN = /^proto\/[^/\\]+\.html$/;
const MAX_LISTED_JOBS = 50;
/** Ogni consegna di un client comincia cosi': `agent:<clientId>:<chiave>`. */
const DELIVERY_ROOT = 'agent:';

export interface AgentProjectInfo {
	id: string;
	name: string;
	/** Percorso della coda; assente per progetti senza cartella risolta. */
	canonicalProjectPath: string | null;
	/** Copia di un progetto che vive su un'altra macchina (fuori perimetro V1). */
	remote: boolean;
	external: boolean;
	autoDispatch: boolean;
}

export interface AgentLaneInfo {
	laneId: string;
	title: string;
	kind: string;
	status: string | null;
	agentState: string | null;
	branch: string | null;
	workspacePath: string | null;
}

export interface AgentTaskInfo {
	id: string;
	prompt: string;
	status: string;
	manualStartOnly?: boolean;
	hasSchedule: boolean;
	createdAt: number;
	title: string;
}

export interface AgentOriginInfo {
	sessionId: string;
	laneId: string | null;
	laneTitle: string | null;
	branch: string | null;
	workspacePath: string | null;
	launchedAt: number;
	title: string;
	prompt: string | null;
}

export interface AgentSessionInfo extends JobSessionInput {
	entries: readonly TranscriptEntry[];
	title?: string | null;
	/** Fornitore del modello in uso, per l'avviso sulla quota. */
	provider?: string | null;
}

export interface AgentRoleInfo {
	id: string;
	label: string;
	/** `provider/modello` configurato; assente se il ruolo eredita. */
	model: string | null;
}

/** Quota di un fornitore senza dati dell'account (R-AGA-32). */
export interface AgentQuotaProvider {
	provider: string;
	state: 'ok' | 'low' | 'exhausted';
	remainingPercent: number | null;
	windows: Array<{ label: string; remainingPercent: number; resetsAt: number | null }>;
}

export interface AgentQuotaInfo {
	readAt: number | null;
	providers: AgentQuotaProvider[];
}

export type AgentNoticeAction =
	| 'enqueued'
	| 'started'
	| 'cancelled'
	| 'aborted'
	| 'presented'
	| 'project_opened'
	| 'project_created'
	| 'control_taken'
	| 'control_released'
	| 'answered'
	| 'messaged';

/** Progetto registrato in Studio (catalogo dei progetti gia' aperti almeno una volta). */
export interface AgentKnownProject {
	id: string;
	name: string;
	path: string;
}

/**
 * Cartella della radice dei progetti: figlio diretto (stesso confinamento del
 * telefono) o repository dentro un contenitore di primo livello.
 */
export interface AgentProjectFolder {
	name: string;
	/** Identificativo per `open_project`: `nome` o `contenitore/nome`. */
	folder: string;
	path: string;
	openProjectId: string | null;
	git: boolean;
}

/** Motivi per cui Studio chiederebbe conferma (o rifiuta) prima di chiudere. */
export type AgentCloseReason = 'agent_working' | 'unsaved_changes' | 'queued_tasks' | 'automation_running';

export type AgentCloseOutcome =
	| { kind: 'closed' }
	| { kind: 'not_open' }
	| { kind: 'needs_confirmation'; reasons: AgentCloseReason[] };

const MAX_SEARCH_RESULTS = 100;

export interface AgentAccessContext {
	/** Identita' di questo avvio di Studio: i cursori valgono solo dentro. */
	bootId: string;
	projects(): AgentProjectInfo[];
	lanes(projectId: string): AgentLaneInfo[];
	/** Consegna idempotente nella coda vera, con avvio solo manuale. */
	deliver(input: { projectPath: string; deliveryId: string; prompt: string; role?: string }): Promise<{ taskId: string; created: boolean }>;
	/** Chi conduce ogni conversazione (R-AGA-25). */
	control: Pick<AgentControlStore, 'entry' | 'assign' | 'takeByUser' | 'noteSend' | 'markSent' | 'dropSend'>;
	/** Il client puo' ancora condurre: acceso, `read` e `answer`, progetto nell'ambito (R-AGA-25). */
	canConverse(clientId: string, projectId: string): boolean;
	/** Ricevute dei lavori, su disco (R-AGA-30). */
	records: Pick<AgentJobRecordStore, 'get' | 'put'>;
	/** Chiude la domanda aperta; `false` se nel frattempo si e' gia' chiusa. */
	answerPrompt(projectId: string, laneId: string, requestId: string, answer: PromptAnswer): Promise<boolean>;
	/** Consenso sui file locali del worktree nuovo; l'esito e' quello dell'avvio. */
	answerDispatch(projectId: string, confirmationId: string, accepted: string[]): Promise<void>;
	/** Messaggio nella conversazione indicata, mai in una nuova. */
	sendMessage(input: { projectId: string; laneId: string; sessionId: string; text: string; mode: 'steer' | 'follow_up' }): Promise<void>;
	roles(): AgentRoleInfo[];
	quota(): Promise<AgentQuotaInfo>;
	/** Quota bassa o esaurita del fornitore, dai dati gia' letti da Studio. */
	quotaAlert(provider: string | null | undefined): AgentQuotaProvider | null;
	receipt(projectPath: string, deliveryId: string): { taskId: string; at: number } | undefined;
	deliveries(prefix: string): Array<{ projectKey: string; deliveryId: string; taskId: string; at: number }>;
	projectKey(projectPath: string): string;
	task(projectPath: string, taskId: string): AgentTaskInfo | undefined;
	origin(projectPath: string, taskId: string): AgentOriginInfo | undefined;
	confirmationFor(
		projectId: string,
		taskId: string
	): { id: string; kind: string; message: string; files?: string[]; attempt?: string } | null;
	/**
	 * Dispatcher comune di Studio. `auto`: Principale se libera, worktree
	 * nuovo se un altro agente ci lavora, blocco col motivo se e' ferma per
	 * altro; `new_lane`: worktree nuovo chiesto esplicitamente.
	 */
	runTask(projectId: string, taskId: string, destination: 'auto' | 'new_lane'): Promise<RunTaskOutcome | void>;
	deleteTask(projectId: string, taskId: string): Promise<void>;
	abortLane(projectId: string, laneId: string): Promise<void>;
	/** Sessione viva della corsia, qualunque sia: il chiamante controlla l'id. */
	session(projectId: string, laneId: string): AgentSessionInfo | undefined;
	prompts(projectId: string, laneId: string): JobPromptInput[];
	completion(sessionId: string): { id: string; at: number } | null;
	presentPreview(projectId: string, laneId: string, filePath: string): Promise<void>;
	renderPreview(input: { cwd: string; filePath: string; title: string; staticHtml: boolean }): Promise<PreviewRenderAck | null>;
	requestTaskTitle?(taskId: string): void;
	notify(
		client: AgentPrincipal,
		project: AgentProjectInfo,
		action: AgentNoticeAction,
		laneId: string | null,
		choice?: DispatchChoice
	): void;
	/** Progetti registrati in Studio, aperti o chiusi. */
	knownProjects(): AgentKnownProject[];
	/**
	 * Cartelle della radice dei progetti; `root` nullo se non e' impostata.
	 * `truncated` dice che il tetto dei repository annidati e' stato raggiunto
	 * e che l'elenco non e' completo.
	 */
	projectFolders(): Promise<{ root: string | null; folders: AgentProjectFolder[]; truncated: boolean }>;
	/**
	 * Apre o riapre senza cambiare il progetto in primo piano: un progetto
	 * registrato per percorso, oppure una cartella diretta della radice
	 * (confinata e canonicalizzata come per il telefono).
	 */
	openProject(target: { path: string } | { folder: string }): Promise<{ projectId: string }>;
	/** Progetto locale nuovo nella radice: cartella + `git init`, niente GitHub. */
	createProject(name: string): Promise<{ projectId: string }>;
	/** Chiude se Studio non chiederebbe conferma; chiudere non cancella nulla. */
	closeProject(projectId: string): Promise<AgentCloseOutcome>;
	/**
	 * Il comando e' ancora atteso da Rust: accesso acceso e client non
	 * revocato. Si chiede subito prima di ogni passo irreversibile (RV11-19).
	 */
	commandAlive(commandId: string): Promise<boolean>;
	reportResult(commandId: string, ok: boolean, error?: Record<string, unknown>, data?: unknown): Promise<void>;
}

/** Conversazione aperta in una corsia locale, con il lavoro del client se nasce da li'. */
interface OpenConversation {
	lane: AgentLaneInfo;
	session: AgentSessionInfo;
	sessionId: string;
	jobId: string | null;
}

function text(args: Record<string, unknown>, key: string): string {
	const value = args[key];
	return typeof value === 'string' ? value.trim() : '';
}

function requireText(args: Record<string, unknown>, key: string): string {
	const value = text(args, key);
	if (!value) throw new AgentAccessFailure('invalid_request', `${key} is required`);
	return value;
}

function deliveryPrefix(client: AgentPrincipal): string {
	return `${DELIVERY_ROOT}${client.id}:`;
}

/**
 * Ultime due cartelle del percorso, senza unita' Windows ne' cartella
 * dell'utente: distinguono due copie con lo stesso nome senza esporre
 * percorsi assoluti o nomi utente (R-AGA-22, R-AGA-34).
 */
function projectLocation(path: string | null): string | null {
	if (!path) return null;
	let parts = path.replace(/\\/g, '/').replace(/^\/\/[?.]\//, '').split('/').filter(Boolean);
	if (parts[0] && /^[a-z]:$/i.test(parts[0])) parts = parts.slice(1);
	if (parts[0] && (parts[0].toLowerCase() === 'users' || parts[0].toLowerCase() === 'home')) parts = parts.slice(2);
	return parts.length > 0 ? parts.slice(-2).join('/') : null;
}

const START_DESTINATIONS: Record<string, 'auto' | 'new_lane'> = { default: 'auto', new_worktree: 'new_lane' };
/**
 * Tetto di PNG (base64) + HTML statico in una risposta, sotto i 12 MB del
 * socket: oltre, l'HTML resta fuori e il PNG arriva comunque (RV11-20).
 */
const SNAPSHOT_RESPONSE_BUDGET = 10 * 1024 * 1024;

export function createAgentAccessHandler(ctx: AgentAccessContext) {
	/** Avvii in corso per lavoro: un secondo «avvia» aspetta il primo (R-AGA-11). */
	const inflightStarts = new Map<string, Promise<unknown>>();
	/** Messaggi in volo, per chiave: un retry aspetta il primo invio (R-AGA-29). */
	const inflightSends = new Map<string, Promise<void>>();
	/** Spegnimento o revoca arrivati mentre il comando era in volo: niente effetti (RV11-19). */
	async function stillAllowed(event: AgentCommandEvent): Promise<void> {
		if (await ctx.commandAlive(event.commandId)) return;
		throw new AgentAccessFailure('studio_unavailable', 'Agent access was disabled, revoked or restricted', {
			outcome: 'none'
		});
	}

	function inScope(client: AgentPrincipal, projectId: string): boolean {
		return client.allProjects || client.projects.includes(projectId);
	}

	function allowedProject(client: AgentPrincipal, projectId: string): AgentProjectInfo {
		if (!inScope(client, projectId)) {
			throw new AgentAccessFailure('project_not_allowed', 'Project not enabled for this client in Studio');
		}
		const project = ctx.projects().find((candidate) => candidate.id === projectId);
		if (!project) throw new AgentAccessFailure('not_found', 'Project is not open in Studio');
		return project;
	}

	function localQueue(project: AgentProjectInfo): string {
		if (project.remote) {
			throw new AgentAccessFailure('unsupported', 'This project copy lives on another machine; V1 only works on the local host');
		}
		if (project.external || !project.canonicalProjectPath) {
			throw new AgentAccessFailure('unsupported', 'This project has no task queue in Studio');
		}
		return project.canonicalProjectPath;
	}

	function laneOf(project: AgentProjectInfo, laneId: string | null): AgentLaneInfo | null {
		if (!laneId) return null;
		return ctx.lanes(project.id).find((lane) => lane.laneId === laneId) ?? null;
	}

	/**
	 * Una sessione appartiene a un lavoro di questo client solo se nasce da
	 * una sua consegna ancora registrata: citare messaggi, strumenti o
	 * anteprime di altri lavori risponde not_found senza dati (R-AGA-15).
	 */
	function ownsClientSession(client: AgentPrincipal, sessionId: string): boolean {
		for (const delivery of ctx.deliveries(deliveryPrefix(client))) {
			if (ctx.origin(delivery.projectKey, delivery.taskId)?.sessionId === sessionId) return true;
		}
		return false;
	}

	function controlOf(client: Pick<AgentPrincipal, 'id'>, sessionId: string | null | undefined): JobControl {
		const entry = ctx.control.entry(sessionId);
		if (!entry) return { owner: 'user', changedAt: null, takenByUser: false };
		return {
			owner: !entry.owner ? 'user' : entry.owner.clientId === client.id ? 'you' : 'other_client',
			changedAt: entry.changedAt,
			takenByUser: !entry.owner && entry.last.clientId === client.id
		};
	}

	/** Va richiamato subito prima dell'effetto: l'utente puo' aver appena preso il controllo. */
	function requireControl(client: AgentPrincipal, sessionId: string): void {
		const control = controlOf(client, sessionId);
		if (control.owner === 'you') return;
		if (control.owner === 'other_client') {
			throw new AgentAccessFailure('conflict', 'Another client is leading this conversation', { control });
		}
		throw new AgentAccessFailure(
			'user_in_control',
			control.takenByUser
				? 'The user took control of this conversation in Studio. Tell them; take it back only if they ask you to'
				: 'The user is leading this conversation in Studio. Call studio_take_control only if they ask you to continue it',
			{ control }
		);
	}

	/** Conversazione nata da un lavoro di un altro client: resta invisibile (R-AGA-28). */
	function foreignSession(client: AgentPrincipal, sessionId: string): boolean {
		const own = deliveryPrefix(client);
		return ctx
			.deliveries(DELIVERY_ROOT)
			.some((delivery) => !delivery.deliveryId.startsWith(own) && ctx.origin(delivery.projectKey, delivery.taskId)?.sessionId === sessionId);
	}

	function jobOfSession(client: AgentPrincipal, project: AgentProjectInfo, sessionId: string): string | null {
		if (!project.canonicalProjectPath) return null;
		const key = ctx.projectKey(project.canonicalProjectPath);
		return (
			ctx
				.deliveries(deliveryPrefix(client))
				.find((delivery) => delivery.projectKey === key && ctx.origin(key, delivery.taskId)?.sessionId === sessionId)?.taskId ?? null
		);
	}

	/** Corsie locali con una conversazione leggibile; il Laboratorio ha approvazioni sue. */
	function conversations(client: AgentPrincipal, project: AgentProjectInfo) {
		return ctx
			.lanes(project.id)
			.filter((lane) => lane.kind !== 'lab' && lane.status !== 'archived' && lane.status !== 'closed')
			.flatMap((lane) => {
				const session = ctx.session(project.id, lane.laneId);
				return session?.sessionId && !foreignSession(client, session.sessionId)
					? [{ lane, session, sessionId: session.sessionId }]
					: [];
			});
	}

	/** Conversazione indicata per `jobId` proprio o per `sessionId`, aperta in Studio. */
	function openConversation(client: AgentPrincipal, project: AgentProjectInfo, args: Record<string, unknown>): OpenConversation {
		localQueue(project);
		const jobId = text(args, 'jobId');
		let sessionId = text(args, 'sessionId');
		if (Boolean(jobId) === Boolean(sessionId)) {
			throw new AgentAccessFailure('invalid_request', 'Pass exactly one of jobId or sessionId');
		}
		if (jobId) {
			const { queuePath } = ownedJob(client, project, jobId);
			const origin = ctx.origin(queuePath, jobId);
			if (!origin) throw new AgentAccessFailure('rejected', 'This job has no conversation yet');
			sessionId = origin.sessionId;
		}
		const found = conversations(client, project).find((conversation) => conversation.sessionId === sessionId);
		if (!found) {
			throw new AgentAccessFailure('not_found', 'This conversation is not open in Studio; queue a new job to continue the work');
		}
		return { ...found, jobId: jobId || jobOfSession(client, project, sessionId) };
	}

	function conversationView(event: AgentCommandEvent, project: AgentProjectInfo, target: OpenConversation) {
		const { lane, session, sessionId, jobId } = target;
		const origin = {
			sessionId,
			laneId: lane.laneId,
			laneTitle: lane.title,
			branch: lane.branch,
			launchedAt: 0,
			title: session.title?.trim() || lane.title
		};
		const job = buildJobView({
			hostId: event.hostId,
			projectId: project.id,
			projectName: project.name,
			jobId: jobId ?? '',
			receiptAt: null,
			task: null,
			starting: false,
			confirmation: null,
			origin,
			lane: { laneId: lane.laneId, title: lane.title, branch: lane.branch, status: lane.status },
			session,
			prompts: ctx.prompts(project.id, lane.laneId),
			completion: ctx.completion(sessionId),
			control: controlOf(event.client, sessionId),
			roots: [lane.workspacePath ?? '', project.canonicalProjectPath ?? '']
		});
		return { ...job, ref: { ...job.ref, jobId }, startedAt: null };
	}

	/**
	 * Progetto del task, cercato fra i progetti aperti e quelli registrati in
	 * Studio. Serve a distinguere un task fuori ambito (project_not_allowed)
	 * da uno inesistente (not_found), sempre senza restituire titoli o dati.
	 */
	function taskProjectId(taskId: string): string | null {
		const seen = new Set<string>();
		const candidates: Array<{ id: string; path: string }> = [];
		for (const project of ctx.projects()) {
			if (project.remote || project.external || !project.canonicalProjectPath) continue;
			candidates.push({ id: project.id, path: project.canonicalProjectPath });
		}
		for (const known of ctx.knownProjects()) {
			candidates.push({ id: known.id, path: known.path });
		}
		for (const candidate of candidates) {
			const key = `${candidate.id}\u0000${candidate.path}`;
			if (seen.has(key)) continue;
			seen.add(key);
			if (ctx.task(candidate.path, taskId) || ctx.origin(candidate.path, taskId)) {
				return candidate.id;
			}
		}
		return null;
	}

	/** Il lavoro deve essere di questo client e di questo progetto (R-AGA-15). */
	function ownedJob(client: AgentPrincipal, project: AgentProjectInfo, jobId: string) {
		const queuePath = localQueue(project);
		const key = ctx.projectKey(queuePath);
		const delivery = ctx
			.deliveries(deliveryPrefix(client))
			.find((candidate) => candidate.taskId === jobId && candidate.projectKey === key);
		if (!delivery) throw new AgentAccessFailure('not_found', 'No job with this id for this client and project');
		return { queuePath, delivery };
	}

	/**
	 * Sessione viva del lavoro, ristretta al suo turno: la corsia puo' aver
	 * aperto un'altra conversazione (un altro task sulla Principale), o
	 * l'utente puo' aver continuato a scrivere dopo che il lavoro e' finito.
	 */
	function liveSession(
		project: AgentProjectInfo,
		origin: AgentOriginInfo | undefined
	): (AgentSessionInfo & { turnEnded: boolean }) | null {
		if (!origin?.laneId) return null;
		const session = ctx.session(project.id, origin.laneId);
		if (!session || session.sessionId !== origin.sessionId) return null;
		// Una conversazione che il client conduce, o ha condotto, e' tutta del
		// lavoro: i messaggi dopo il primo turno sono il suo seguito.
		return ctx.control.entry(origin.sessionId) ? { ...session, turnEnded: false } : jobTurn(session);
	}

	function jobInput(
		client: Pick<AgentPrincipal, 'id'>,
		hostId: string,
		project: AgentProjectInfo,
		queuePath: string,
		jobId: string,
		receiptAt: number | null
	): {
		input: JobInput;
		origin: AgentOriginInfo | undefined;
		session: AgentSessionInfo | null;
	} {
		const task = ctx.task(queuePath, jobId);
		const origin = ctx.origin(queuePath, jobId);
		const session = liveSession(project, origin);
		const lane = laneOf(project, origin?.laneId ?? null);
		const record = ctx.records.get(jobId);
		const retained = !session && record && origin && record.sessionId === origin.sessionId ? record : null;
		const input: JobInput = {
			hostId,
			projectId: project.id,
			projectName: project.name,
			jobId,
			receiptAt,
			task: task
				? {
						status: task.status,
						manualStartOnly: task.manualStartOnly,
						hasSchedule: task.hasSchedule,
						createdAt: task.createdAt,
						title: task.title
					}
				: null,
			starting: inflightStarts.has(jobId),
			confirmation: origin ? null : ctx.confirmationFor(project.id, jobId),
			origin: origin
				? {
						sessionId: origin.sessionId,
						laneId: origin.laneId,
						laneTitle: origin.laneTitle,
						branch: origin.branch,
						launchedAt: origin.launchedAt,
						title: origin.title
					}
				: null,
			lane: lane ? { laneId: lane.laneId, title: lane.title, branch: lane.branch, status: lane.status } : null,
			session,
			// A turno chiuso una domanda aperta nella sessione e' di chi ha continuato.
			prompts: origin?.laneId && session && !session.turnEnded ? ctx.prompts(project.id, origin.laneId) : [],
			completion: origin ? ctx.completion(origin.sessionId) : null,
			choice: record?.destinationReason ? { reason: record.destinationReason } : null,
			retained: retained
				? { ...retained, final: isFinalStatus(retained.status) ? { status: retained.status, reason: retained.reason } : null }
				: null,
			control: controlOf(client, origin?.sessionId),
			roots: [lane?.workspacePath ?? origin?.workspacePath ?? '', queuePath]
		};
		return { input, origin, session };
	}

	/**
	 * Vista del lavoro con la sua sessione. Aggiorna la ricevuta su disco, che
	 * vale quando la sessione non c'e' piu', e affida la conversazione al
	 * client che l'ha avviata appena la sessione esiste (R-AGA-25). Un client
	 * revocato o senza piu' accesso al progetto non riceve la conduzione.
	 */
	function resolve(
		client: Pick<AgentPrincipal, 'id' | 'name'>,
		hostId: string,
		project: AgentProjectInfo,
		queuePath: string,
		jobId: string,
		receiptAt: number | null
	) {
		const record = ctx.records.get(jobId);
		const sessionId = ctx.origin(queuePath, jobId)?.sessionId;
		const canLead = record?.converses === true && ctx.canConverse(client.id, project.id);
		if (canLead && sessionId && !ctx.control.entry(sessionId)) {
			ctx.control.assign(sessionId, { clientId: client.id, clientName: client.name }, project.id);
		}
		const { input, origin, session } = jobInput(client, hostId, project, queuePath, jobId, receiptAt);
		const job = buildJobView(input);
		ctx.records.put({
			jobId,
			clientId: client.id,
			clientName: client.name,
			converses: canLead,
			confirmationRequester: record?.confirmationRequester ?? null,
			confirmationAttempt: record?.confirmationAttempt ?? null,
			projectId: project.id,
			projectName: project.name,
			title: job.title || record?.title || '',
			sessionId: job.ref.sessionId,
			laneId: job.ref.laneId,
			status: job.status,
			reason: job.reason,
			summary: job.lastMessage,
			previews: job.previews,
			files: job.files,
			destinationReason: record?.destinationReason ?? null,
			createdAt: record?.createdAt ?? job.createdAt ?? Date.now(),
			lastProgressAt: job.activity.lastProgressAt,
			finishedAt: job.final ? (record?.finishedAt ?? job.result?.completedAt ?? Date.now()) : null
		});
		return { job, origin, session };
	}

	function view(event: AgentCommandEvent, project: AgentProjectInfo, queuePath: string, jobId: string, receiptAt: number | null): JobView {
		return resolve(event.client, event.hostId, project, queuePath, jobId, receiptAt).job;
	}

	function patchRecord(jobId: string, patch: Partial<AgentJobRecord>): void {
		const record = ctx.records.get(jobId);
		if (record) ctx.records.put({ ...record, ...patch });
	}

	/**
	 * Aggiorna le ricevute anche se nessun client sta leggendo: l'esito di un
	 * lavoro deve restare quando la Principale passa subito al task dopo.
	 */
	function observe(hostId: string): void {
		const pending = ctx.deliveries(DELIVERY_ROOT).flatMap((delivery) => {
			const record = ctx.records.get(delivery.taskId);
			if (!record || (record.finishedAt !== null && !ctx.control.entry(record.sessionId)?.owner)) return [];
			return [{ delivery, record }];
		});
		// Nella quiete (tutti i lavori conclusi) i progetti non vanno nemmeno letti.
		if (pending.length === 0) return;
		const byKey = new Map(
			ctx
				.projects()
				.filter((project) => !project.remote && !project.external && project.canonicalProjectPath)
				.map((project) => [ctx.projectKey(project.canonicalProjectPath!), project])
		);
		for (const { delivery, record } of pending) {
			const project = byKey.get(delivery.projectKey);
			if (!project) continue;
			resolve({ id: record.clientId, name: record.clientName }, hostId, project, project.canonicalProjectPath!, delivery.taskId, delivery.at);
		}
	}

	function findPreview(jobId: string | null, origin: { sessionId: string } | undefined, session: AgentSessionInfo | null, previewId: string): JobPreview {
		let preview: JobPreview | undefined;
		if (!session) {
			// Lavoro concluso la cui corsia e' passata ad altro: vale quello che si
			// era letto con la sessione aperta, nient'altro.
			const retained = jobId ? ctx.records.get(jobId) : undefined;
			preview =
				retained && retained.sessionId === origin?.sessionId
					? retained.previews.find((candidate) => candidate.previewId === previewId)
					: undefined;
			if (!preview) {
				throw new AgentAccessFailure('not_found', 'The job session is not open in Studio; its previews cannot be read now');
			}
		}
		for (const entry of session?.entries ?? []) {
			if (entry.kind !== 'tool') continue;
			preview = previewsFromEntry(entry).find((candidate) => candidate.previewId === previewId);
			if (preview) break;
			if (entry.toolCallId === previewId) {
				throw new AgentAccessFailure('unsupported', `Only studio_preview prototypes are supported in V1 (got ${entry.toolName})`);
			}
		}
		if (!preview) throw new AgentAccessFailure('not_found', 'This preview does not belong to the job');
		if (preview.render === 'pending') {
			throw new AgentAccessFailure('rejected', 'The preview is still being produced');
		}
		if (!preview.filePath || !PREVIEW_FILE_PATTERN.test(preview.filePath)) {
			throw new AgentAccessFailure('render_failed', 'The preview was not saved by Studio', { preview });
		}
		return preview;
	}

	function projectSummary(project: AgentProjectInfo) {
		return {
			projectId: project.id,
			name: project.name,
			location: projectLocation(project.canonicalProjectPath),
			open: true,
			local: !project.remote,
			queueable: !project.remote && !project.external && Boolean(project.canonicalProjectPath),
			autoDispatch: project.autoDispatch,
			lanes: ctx.lanes(project.id).length
		};
	}

	async function listProjects(client: AgentPrincipal) {
		const open = ctx.projects();
		if (client.allProjects) {
			// Ambito «tutti»: anche i progetti registrati e chiusi (R-AGA-20).
			const visible = open.filter((project) => !project.external);
			const openPaths = new Set(
				visible.flatMap((project) => (project.canonicalProjectPath ? [ctx.projectKey(project.canonicalProjectPath)] : []))
			);
			const closed = ctx
				.knownProjects()
				.filter((known) => !openPaths.has(ctx.projectKey(known.path)))
				.map((known) => ({ projectId: known.id, name: known.name, location: projectLocation(known.path), open: false }));
			return { scope: 'all', projects: [...visible.map(projectSummary), ...closed] };
		}
		return {
			scope: 'selected',
			projects: client.projects.map((projectId) => {
				const project = open.find((candidate) => candidate.id === projectId);
				return project ? projectSummary(project) : { projectId, open: false };
			})
		};
	}

	/**
	 * Ricerca nel perimetro del client (R-AGA-22): progetti aperti, progetti
	 * registrati ma chiusi e, con l'ambito «tutti», le cartelle della radice
	 * dei progetti mai aperte. Nessun percorso assoluto nella risposta: una
	 * cartella si riapre per nome, un progetto per id.
	 */
	async function searchProjects(event: AgentCommandEvent) {
		const { client } = event;
		const query = text(event.args, 'query').toLowerCase();
		const matches = (name: string) => !query || name.toLowerCase().includes(query);
		const open = ctx.projects().filter((project) => !project.external);
		const openPaths = new Set(open.flatMap((project) => (project.canonicalProjectPath ? [ctx.projectKey(project.canonicalProjectPath)] : [])));
		const results: Array<Record<string, unknown>> = [];
		for (const project of open) {
			if (inScope(client, project.id) && matches(project.name)) results.push({ ...projectSummary(project), state: 'open' });
		}
		const knownPaths = new Set<string>();
		for (const known of ctx.knownProjects()) {
			const key = ctx.projectKey(known.path);
			knownPaths.add(key);
			if (openPaths.has(key) || !inScope(client, known.id) || !matches(known.name)) continue;
			results.push({ projectId: known.id, name: known.name, location: projectLocation(known.path), open: false, state: 'closed' });
		}
		let root: string | null = null;
		let truncated = false;
		if (client.allProjects) {
			const listing = await ctx.projectFolders();
			root = listing.root;
			truncated = listing.truncated;
			for (const folder of listing.folders) {
				const key = ctx.projectKey(folder.path);
				if (folder.openProjectId || openPaths.has(key) || knownPaths.has(key) || !matches(folder.folder)) continue;
				results.push({ projectId: null, name: folder.name, folder: folder.folder, open: false, state: 'folder', git: folder.git });
			}
		}
		return {
			scope: client.allProjects ? 'all' : 'selected',
			projectRootConfigured: client.allProjects ? root !== null : undefined,
			// Il tetto dei repository annidati e' stato raggiunto: chi legge sa
			// che una cartella che cerca puo' essere fuori da questo elenco.
			...(truncated ? { truncated: true } : {}),
			projects: results.slice(0, MAX_SEARCH_RESULTS),
			more: results.length > MAX_SEARCH_RESULTS
		};
	}

	async function openProject(event: AgentCommandEvent) {
		const { client } = event;
		const projectId = text(event.args, 'projectId');
		const folder = text(event.args, 'folder');
		if (Boolean(projectId) === Boolean(folder)) {
			throw new AgentAccessFailure('invalid_request', 'Pass exactly one of projectId (known project) or folder (folder of the projects root)');
		}
		let opened: { projectId: string };
		if (projectId) {
			// Rust ha gia' controllato l'id contro l'ambito; qui si ricontrolla.
			if (!inScope(client, projectId)) throw new AgentAccessFailure('project_not_allowed', 'Project not enabled for this client in Studio');
			const already = ctx.projects().find((project) => project.id === projectId);
			if (already) return { outcome: 'already_open', focus: 'not_requested', project: projectSummary(already) };
			const known = ctx.knownProjects().find((candidate) => candidate.id === projectId);
			if (!known) throw new AgentAccessFailure('not_found', 'No project with this id is registered in Studio');
			await stillAllowed(event);
			opened = await ctx.openProject({ path: known.path });
		} else {
			// Una cartella non ha ancora un id da mettere in un elenco: si apre
			// per nome solo con l'ambito «tutti i progetti».
			if (!client.allProjects) {
				throw new AgentAccessFailure('project_not_allowed', "Opening folders needs the 'all Studio projects' scope for this client");
			}
			const before = new Set(ctx.projects().map((project) => project.id));
			await stillAllowed(event);
			opened = await ctx.openProject({ folder });
			if (before.has(opened.projectId)) {
				const project = ctx.projects().find((candidate) => candidate.id === opened.projectId);
				if (project) return { outcome: 'already_open', focus: 'not_requested', project: projectSummary(project) };
			}
		}
		const project = ctx.projects().find((candidate) => candidate.id === opened.projectId);
		if (!project) throw new AgentAccessFailure('failed', 'Studio did not open the project', { outcome: 'unknown' });
		ctx.notify(client, project, 'project_opened', null);
		return { outcome: 'opened', focus: 'not_requested', project: projectSummary(project) };
	}

	async function createProject(event: AgentCommandEvent) {
		const name = requireText(event.args, 'name');
		await stillAllowed(event);
		const created = await ctx.createProject(name);
		const project = ctx.projects().find((candidate) => candidate.id === created.projectId);
		if (!project) throw new AgentAccessFailure('failed', 'Project created but not open in Studio', { outcome: 'unknown' });
		ctx.notify(event.client, project, 'project_created', null);
		return { outcome: 'created', github: false, focus: 'not_requested', project: projectSummary(project) };
	}

	async function closeProject(event: AgentCommandEvent) {
		const projectId = requireText(event.args, 'projectId');
		if (!inScope(event.client, projectId)) throw new AgentAccessFailure('project_not_allowed', 'Project not enabled for this client in Studio');
		const project = ctx.projects().find((candidate) => candidate.id === projectId);
		if (project && (project.remote || project.external)) {
			throw new AgentAccessFailure('unsupported', 'Only local Studio projects can be closed from here');
		}
		await stillAllowed(event);
		const outcome = await ctx.closeProject(projectId);
		switch (outcome.kind) {
			case 'not_open':
				return { outcome: 'already_closed', projectId };
			case 'closed':
				return { outcome: 'closed', projectId, deleted: false };
			case 'needs_confirmation':
				// Le stesse conferme della chiusura in Studio: il client non le da'.
				return {
					outcome: 'needs_confirmation',
					projectId,
					reasons: outcome.reasons,
					where: `OMP Studio → project "${project?.name ?? projectId}" → close the tab`
				};
		}
	}

	async function enqueue(event: AgentCommandEvent, project: AgentProjectInfo) {
		const { args, client } = event;
		const queuePath = localQueue(project);
		const key = requireText(args, 'idempotencyKey');
		if (!KEY_PATTERN.test(key)) {
			throw new AgentAccessFailure('invalid_request', 'idempotencyKey must be 1-128 characters of A-Z a-z 0-9 . _ : -');
		}
		const rawPrompt = args.prompt;
		if (typeof rawPrompt !== 'string' || !rawPrompt.trim()) {
			throw new AgentAccessFailure('invalid_request', 'prompt is required');
		}
		if (rawPrompt.length > MAX_PROMPT_LENGTH) {
			throw new AgentAccessFailure('invalid_request', `prompt exceeds ${MAX_PROMPT_LENGTH} characters`);
		}
		const referenceIssue = validateAgentReferences(rawPrompt, {
			client,
			projectId: project.id,
			ownsSession: (sessionId) => ownsClientSession(client, sessionId),
			taskProjectId
		});
		if (referenceIssue) {
			throw new AgentAccessFailure(referenceIssue.code, referenceIssue.message);
		}
		const role = text(args, 'role');
		if (role && !ctx.roles().some((candidate) => candidate.id === role)) {
			throw new AgentAccessFailure('invalid_request', `Unknown role '${role}'; read studio_list_roles`);
		}
		const deliveryId = `${deliveryPrefix(client)}${key}`;
		// L'id del task nasce dalla sola consegna (client + chiave): la stessa
		// chiave in un altro progetto darebbe due task con lo stesso id, e la
		// coda li rimuove per id. La chiave vale quindi per client, non per progetto.
		const projectKeyOfQueue = ctx.projectKey(queuePath);
		if (ctx.deliveries(deliveryPrefix(client)).some((other) => other.deliveryId === deliveryId && other.projectKey !== projectKeyOfQueue)) {
			throw new AgentAccessFailure('conflict', 'idempotencyKey already used by this client in another project; use a new key');
		}
		const known = ctx.receipt(queuePath, deliveryId);
		if (known) {
			// Stessa chiave, richiesta diversa: non si risponde con un lavoro
			// che non e' quello chiesto.
			const previous = ctx.task(queuePath, known.taskId)?.prompt ?? ctx.origin(queuePath, known.taskId)?.prompt ?? null;
			if (previous !== null && previous !== rawPrompt) {
				throw new AgentAccessFailure('conflict', 'idempotencyKey already used for a different prompt', { jobId: known.taskId });
			}
		}
		await stillAllowed(event);
		const delivered = await ctx.deliver({ projectPath: queuePath, deliveryId, prompt: rawPrompt, ...(role ? { role } : {}) });
		if (delivered.created) {
			ctx.requestTaskTitle?.(delivered.taskId);
			ctx.notify(client, project, 'enqueued', null);
		}
		const receipt = ctx.receipt(queuePath, deliveryId);
		return {
			stage: 'persisted',
			created: delivered.created,
			autoStart: false,
			job: view(event, project, queuePath, delivered.taskId, receipt?.at ?? null)
		};
	}

	async function start(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const requested = text(event.args, 'destination') || 'default';
		const destination = START_DESTINATIONS[requested];
		if (!destination) {
			throw new AgentAccessFailure('invalid_request', "destination must be 'default' or 'new_worktree'");
		}
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		// Si riguarda finche' c'e' un avvio in volo: due chiamate in attesa dello
		// stesso avvio fallito non devono ripartire insieme.
		for (let running = inflightStarts.get(jobId); running; running = inflightStarts.get(jobId)) {
			await running.catch(() => undefined);
		}
		const before = view(event, project, queuePath, jobId, delivery.at);
		if (before.ref.sessionId) return { outcome: 'already_started', destination: before.destination, job: before };
		if (before.status === 'starting') return { outcome: 'starting', job: before };
		if (before.confirmation) return { outcome: 'needs_confirmation', confirmation: before.confirmation, job: before };
		if (before.status !== 'queued') {
			throw new AgentAccessFailure('rejected', `Job cannot start from status '${before.status}'`, { job: before });
		}
		// La destinazione la decide l'host, nel dispatcher comune e con la sua
		// riserva della Principale: nessun controllo separato qui. Il controllo
		// della revoca sta dentro l'avvio registrato: fra il giro sugli avvii
		// in volo e la registrazione non ci deve essere un `await`, o due
		// richieste simultanee partirebbero entrambe (R-AGA-11).
		// Chi avvia conduce solo se l'avvio parte davvero da questo client: la
		// conduzione e' del singolo tentativo, non del lavoro (R-AGA-25). Il
		// segno si mette prima dell'avvio cosi' una revoca durante l'attesa lo
		// puo' azzerare; un esito diverso da `started` lo spegne comunque sotto.
		patchRecord(jobId, {
			converses: ctx.canConverse(event.client.id, project.id),
			confirmationRequester: null,
			confirmationAttempt: null
		});
		const run = stillAllowed(event).then(() => ctx.runTask(project.id, jobId, destination));
		inflightStarts.set(jobId, run);
		let outcome: RunTaskOutcome | void;
		try {
			outcome = await run;
		} catch (error) {
			patchRecord(jobId, { converses: false, confirmationRequester: null, confirmationAttempt: null });
			throw error;
		} finally {
			inflightStarts.delete(jobId);
		}
		if (outcome?.kind === 'started' && outcome.choice) patchRecord(jobId, { destinationReason: outcome.choice.reason });
		if (outcome?.kind === 'started') {
			patchRecord(jobId, { confirmationRequester: null, confirmationAttempt: null });
		} else if (outcome?.kind === 'needs_confirmation') {
			// La conferma sui file appartiene a questo tentativo: solo chi l'ha
			// chiesta puo' rispondere, e con `start` (R-AGA-04).
			const attempt = ctx.confirmationFor(project.id, jobId)?.attempt ?? null;
			patchRecord(jobId, { converses: false, confirmationRequester: event.client.id, confirmationAttempt: attempt });
		} else {
			// Non partito: se poi lo avvia l'utente da Studio, lo conduce lui.
			patchRecord(jobId, { converses: false, confirmationRequester: null, confirmationAttempt: null });
		}
		const after = view(event, project, queuePath, jobId, delivery.at);
		if (!outcome) return { outcome: 'failed', message: 'Studio did not report the start outcome', job: after };
		switch (outcome.kind) {
			case 'started':
				ctx.notify(event.client, project, 'started', outcome.laneId ?? null, outcome.choice);
				return { outcome: 'started', laneId: outcome.laneId ?? null, destination: after.destination, job: after };
			case 'needs_confirmation':
				// Nessuna approvazione dal client: la conferma resta a Maurizio (R-AGA-12).
				return {
					outcome: 'needs_confirmation',
					confirmation: after.confirmation ?? {
						confirmationId: outcome.confirmationId ?? '',
						kind: 'dispatch',
						message: outcome.message ?? '',
						where: `OMP Studio → project "${project.name}"`
					},
					job: after
				};
			case 'blocked':
				// `main_blocked`: Principale ferma senza un agente al lavoro (quota);
				// nessun worktree creato al suo posto.
				return outcome.code
					? { outcome: 'blocked', code: outcome.code, reason: outcome.reason, job: after }
					: { outcome: 'blocked', reason: outcome.reason, job: after };
			case 'failed':
				return { outcome: 'failed', message: outcome.message, job: after };
		}
	}

	async function getJob(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { job, session } = resolve(event.client, event.hostId, project, queuePath, jobId, delivery.at);
		const read = readUpdates(event.args.cursor, ctx.bootId, session);
		return { job, quotaAlert: ctx.quotaAlert(session?.provider), ...read };
	}

	/** Tutte le conversazioni aperte, anche quelle avviate dall'utente (R-AGA-28). */
	async function listConversations(event: AgentCommandEvent) {
		const projectFilter = text(event.args, 'projectId');
		const found = ctx
			.projects()
			.filter(
				(project) =>
					inScope(event.client, project.id) && (!projectFilter || project.id === projectFilter) && !project.remote && !project.external
			)
			.flatMap((project) =>
				conversations(event.client, project)
					.filter(({ session }) => session.entries.length > 0)
					.map((conversation) => {
						const jobId = jobOfSession(event.client, project, conversation.sessionId);
						const job = conversationView(event, project, { ...conversation, jobId });
						return {
							ref: job.ref,
							projectName: project.name,
							title: job.title,
							lane: job.lane,
							status: job.status,
							reason: job.reason,
							attention: job.attention,
							control: job.control,
							activity: job.activity,
							openQuestions: job.questions.length,
							lastMessage: job.lastMessage.slice(0, 400)
						};
					})
			);
		return { conversations: found };
	}

	async function getConversation(event: AgentCommandEvent, project: AgentProjectInfo) {
		const target = openConversation(event.client, project, event.args);
		return {
			conversation: conversationView(event, project, target),
			quotaAlert: ctx.quotaAlert(target.session.provider),
			...readUpdates(event.args.cursor, ctx.bootId, target.session)
		};
	}

	async function takeControl(event: AgentCommandEvent, project: AgentProjectInfo) {
		const { sessionId, lane } = openConversation(event.client, project, event.args);
		await stillAllowed(event);
		const before = controlOf(event.client, sessionId);
		if (before.owner === 'you') return { outcome: 'already_yours', control: before };
		if (before.owner === 'other_client') {
			throw new AgentAccessFailure('conflict', 'Another client is leading this conversation', { control: before });
		}
		ctx.control.assign(sessionId, { clientId: event.client.id, clientName: event.client.name }, project.id);
		ctx.notify(event.client, project, 'control_taken', lane.laneId);
		return { outcome: 'taken', control: controlOf(event.client, sessionId) };
	}

	async function releaseControl(event: AgentCommandEvent, project: AgentProjectInfo) {
		const { sessionId, lane } = openConversation(event.client, project, event.args);
		await stillAllowed(event);
		requireControl(event.client, sessionId);
		ctx.control.takeByUser(sessionId);
		ctx.notify(event.client, project, 'control_released', lane.laneId);
		return { outcome: 'released', control: { ...controlOf(event.client, sessionId), takenByUser: false } };
	}

	async function answerQuestion(event: AgentCommandEvent, project: AgentProjectInfo) {
		const requestId = requireText(event.args, 'requestId');
		const decide = event.args.decide === true;
		const replies = event.args.answers === undefined && decide ? [] : parseReplies(event.args.answers);
		const jobId = text(event.args, 'jobId');
		if (jobId) {
			// Il consenso sui file locali arriva prima della sessione: non c'e'
			// ancora una conversazione da condurre, solo il lavoro del client.
			const { queuePath, delivery } = ownedJob(event.client, project, jobId);
			const job = view(event, project, queuePath, jobId, delivery.at);
			if (job.confirmation?.confirmationId === requestId) {
				const record = ctx.records.get(jobId);
				const requester = record?.confirmationRequester ?? null;
				const attempt = ctx.confirmationFor(project.id, jobId)?.attempt ?? null;
				const sameAttempt = (record?.confirmationAttempt ?? null) === attempt;
				if (!requester || !sameAttempt || requester !== event.client.id) {
					const otherClient = Boolean(requester && sameAttempt);
					throw new AgentAccessFailure(
						otherClient ? 'conflict' : 'user_in_control',
						otherClient
							? 'Another client requested this start; the confirmation is theirs'
							: 'The user started this job in Studio; the local files confirmation is theirs',
						{ control: { owner: 'user', changedAt: null, takenByUser: false } }
					);
				}
				if (!event.client.scopes.includes('start')) {
					throw new AgentAccessFailure('forbidden', 'Answering a local files confirmation needs the start permission');
				}
				const offered = job.confirmation.files ?? [];
				const accepted = replies.flatMap((reply) => reply.selected);
				if (decide || replies.length !== 1 || replies[0].id !== 'files' || replies[0].text) {
					throw new AgentAccessFailure('invalid_request', "answers must be [{id: 'files', selected: [...]}]; an empty list copies nothing");
				}
				if (accepted.some((path) => !offered.includes(path))) {
					throw new AgentAccessFailure('invalid_request', 'selected contains a file Studio did not offer');
				}
				await stillAllowed(event);
				await ctx.answerDispatch(project.id, requestId, accepted);
				patchRecord(jobId, {
					confirmationRequester: null,
					confirmationAttempt: null,
					// Se Studio richiede di nuovo il consenso, il lavoro non e' partito.
					converses: ctx.confirmationFor(project.id, jobId) === null && ctx.canConverse(event.client.id, project.id)
				});
				const answeredJob = view(event, project, queuePath, jobId, delivery.at);
				ctx.notify(event.client, project, 'answered', answeredJob.ref.laneId);
				return { outcome: 'answered', job: answeredJob };
			}
		}
		const { lane, sessionId } = openConversation(event.client, project, event.args);
		requireControl(event.client, sessionId);
		const prompt = ctx
			.prompts(project.id, lane.laneId)
			.find((candidate) => candidate.requestId === requestId && (!candidate.sessionId || candidate.sessionId === sessionId));
		if (!prompt) throw new AgentAccessFailure('not_found', 'This question is no longer open; read the conversation again');
		const answer = buildPromptAnswer(prompt, replies, decide);
		await stillAllowed(event);
		requireControl(event.client, sessionId);
		noteAnswerSource(requestId, 'agent');
		if (!(await ctx.answerPrompt(project.id, lane.laneId, requestId, answer))) {
			throw new AgentAccessFailure('not_found', 'This question was closed before the answer arrived; read the conversation again');
		}
		ctx.notify(event.client, project, 'answered', lane.laneId);
		return { outcome: 'answered', control: controlOf(event.client, sessionId) };
	}

	async function sendMessage(event: AgentCommandEvent, project: AgentProjectInfo) {
		const message = requireText(event.args, 'text');
		if (message.length > MAX_PROMPT_LENGTH) {
			throw new AgentAccessFailure('invalid_request', `text exceeds ${MAX_PROMPT_LENGTH} characters`);
		}
		const key = requireText(event.args, 'idempotencyKey');
		if (!KEY_PATTERN.test(key)) {
			throw new AgentAccessFailure('invalid_request', 'idempotencyKey must be 1-128 characters of A-Z a-z 0-9 . _ : -');
		}
		const requested = text(event.args, 'whileBusy') || 'follow_up';
		if (requested !== 'follow_up' && requested !== 'steer') {
			throw new AgentAccessFailure('invalid_request', "whileBusy must be 'follow_up' or 'steer'");
		}
		const referenceIssue = validateAgentReferences(message, {
			client: event.client,
			projectId: project.id,
			ownsSession: (sessionId) => ownsClientSession(event.client, sessionId),
			taskProjectId
		});
		if (referenceIssue) throw new AgentAccessFailure(referenceIssue.code, referenceIssue.message);
		const { lane, sessionId } = openConversation(event.client, project, event.args);
		await stillAllowed(event);
		const flight = `${sessionId}\u0000${key}`;
		for (let running = inflightSends.get(flight); running; running = inflightSends.get(flight)) {
			await running.catch(() => undefined);
		}
		// Da qui alla registrazione nessun `await`: due retry simultanei non
		// devono trovare entrambi la chiave libera.
		requireControl(event.client, sessionId);
		const known = ctx.control.entry(sessionId)?.sends.find((send) => send.key === key);
		if (known && known.text !== message) {
			throw new AgentAccessFailure('conflict', 'idempotencyKey already used for a different message');
		}
		if (known?.state === 'sent') return { outcome: 'already_sent', control: controlOf(event.client, sessionId) };
		if (known?.state === 'sending') {
			// Un invio interrotto da ricarica o riavvio non si sa se e' arrivato:
			// ripeterlo con la stessa chiave risponderebbe una falsa certezza.
			throw new AgentAccessFailure(
				'failed',
				'The previous delivery of this message had an unknown outcome; read the conversation before sending it again with a new key',
				{ outcome: 'unknown' }
			);
		}
		if (ctx.prompts(project.id, lane.laneId).length > 0) {
			throw new AgentAccessFailure('rejected', 'The agent is waiting for an answer: use studio_answer_question');
		}
		ctx.control.noteSend(sessionId, key, message);
		const sending = ctx
			.sendMessage({ projectId: project.id, laneId: lane.laneId, sessionId, text: message, mode: requested })
			.then(
				() => {
					// Lo stato cambia dentro la stessa promessa attesa dai retry:
					// quando riprendono, vedono gia' l'esito vero.
					ctx.control.markSent(sessionId, key);
				},
				(error: unknown) => {
					ctx.control.dropSend(sessionId, key);
					throw error;
				}
			);
		inflightSends.set(flight, sending);
		try {
			await sending;
		} finally {
			inflightSends.delete(flight);
		}
		ctx.notify(event.client, project, 'messaged', lane.laneId);
		return { outcome: 'sent', control: controlOf(event.client, sessionId) };
	}

	async function listJobs(event: AgentCommandEvent) {
		const projectFilter = text(event.args, 'projectId');
		const projects = ctx.projects().filter(
			(project) =>
				inScope(event.client, project.id) &&
				(!projectFilter || project.id === projectFilter) &&
				!project.remote &&
				project.canonicalProjectPath
		);
		const byKey = new Map(projects.map((project) => [ctx.projectKey(project.canonicalProjectPath!), project]));
		const jobs: JobView[] = [];
		// Filtro prima del limite: un progetto non perde i suoi lavori per quelli degli altri.
		const deliveries = ctx
			.deliveries(deliveryPrefix(event.client))
			.filter((delivery) => byKey.has(delivery.projectKey))
			.slice(-MAX_LISTED_JOBS)
			.reverse();
		for (const delivery of deliveries) {
			const project = byKey.get(delivery.projectKey)!;
			jobs.push(view(event, project, project.canonicalProjectPath!, delivery.taskId, delivery.at));
		}
		return { jobs };
	}

	async function abort(event: AgentCommandEvent, project: AgentProjectInfo) {
		if (text(event.args, 'sessionId')) {
			if (!event.client.scopes.includes('start')) throw new AgentAccessFailure('forbidden', 'Stopping a conversation needs the start permission');
			const { sessionId, lane } = openConversation(event.client, project, event.args);
			await stillAllowed(event);
			requireControl(event.client, sessionId);
			await ctx.abortLane(project.id, lane.laneId);
			ctx.notify(event.client, project, 'aborted', lane.laneId);
			return { outcome: 'abort_requested', control: controlOf(event.client, sessionId) };
		}
		const jobId = requireText(event.args, 'jobId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const job = view(event, project, queuePath, jobId, delivery.at);
		// Un lavoro mai condotto (client senza `answer`) si ferma come prima.
		if (job.ref.sessionId && ctx.control.entry(job.ref.sessionId)) requireControl(event.client, job.ref.sessionId);
		if (job.final) throw new AgentAccessFailure('rejected', `Job already ${job.status}`, { job });
		if (!job.ref.sessionId) {
			if (job.status === 'starting') throw new AgentAccessFailure('rejected', 'Job is starting; read it again and abort once running');
			if (!event.client.scopes.includes('queue')) throw new AgentAccessFailure('forbidden', 'Cancelling a queued job needs the queue permission');
			await stillAllowed(event);
			await ctx.deleteTask(project.id, jobId);
			ctx.notify(event.client, project, 'cancelled', null);
			return { outcome: 'cancelled', job: view(event, project, queuePath, jobId, delivery.at) };
		}
		if (!event.client.scopes.includes('start')) throw new AgentAccessFailure('forbidden', 'Stopping a running job needs the start permission');
		if (!job.transcriptAvailable || !job.ref.laneId) {
			throw new AgentAccessFailure('rejected', 'The job session is not running in Studio');
		}
		await stillAllowed(event);
		if (ctx.control.entry(job.ref.sessionId)) requireControl(event.client, job.ref.sessionId);
		await ctx.abortLane(project.id, job.ref.laneId);
		ctx.notify(event.client, project, 'aborted', job.ref.laneId);
		return { outcome: 'abort_requested', job: view(event, project, queuePath, jobId, delivery.at) };
	}

	/** Anteprima di un lavoro proprio (`jobId`) o di una conversazione aperta (`sessionId`). */
	function previewTarget(event: AgentCommandEvent, project: AgentProjectInfo) {
		const previewId = requireText(event.args, 'previewId');
		if (text(event.args, 'sessionId')) {
			const { lane, session, sessionId, jobId } = openConversation(event.client, project, event.args);
			const origin = { sessionId, laneId: lane.laneId, workspacePath: lane.workspacePath };
			return { origin, preview: findPreview(jobId, origin, session, previewId) };
		}
		const jobId = requireText(event.args, 'jobId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { origin, session } = resolve(event.client, event.hostId, project, queuePath, jobId, delivery.at);
		return { origin, preview: findPreview(jobId, origin, session, previewId) };
	}

	async function presentPreview(event: AgentCommandEvent, project: AgentProjectInfo) {
		const { origin, preview } = previewTarget(event, project);
		const lane = laneOf(project, origin?.laneId ?? null);
		if (!origin?.laneId || !lane || (lane.status && lane.status !== 'active')) {
			throw new AgentAccessFailure('not_found', 'The lane of this job is no longer open in Studio');
		}
		await stillAllowed(event);
		await ctx.presentPreview(project.id, origin.laneId, preview.filePath!);
		ctx.notify(event.client, project, 'presented', origin.laneId);
		return {
			presented: true,
			focus: 'not_requested',
			preview,
			where: `OMP Studio → project "${project.name}" → lane "${lane.title}"`
		};
	}

	async function previewSnapshot(event: AgentCommandEvent, project: AgentProjectInfo) {
		const { origin, preview } = previewTarget(event, project);
		const lane = laneOf(project, origin?.laneId ?? null);
		const cwd = lane?.workspacePath ?? origin?.workspacePath ?? null;
		if (!cwd) throw new AgentAccessFailure('not_found', 'The lane workspace of this job is gone');
		// L'HTML statico si produce solo se il client lo chiede (RV11-20).
		const includeHtml = event.args.includeHtml === true;
		const ack = await ctx.renderPreview({ cwd, filePath: preview.filePath!, title: preview.title, staticHtml: includeHtml });
		if (!ack) {
			throw new AgentAccessFailure('render_failed', 'Studio could not confirm the render in time (network or CDN slow)', {
				preview,
				render: 'unconfirmed'
			});
		}
		const errors = (ack.errors ?? []).map((error) => error.message).slice(0, 10);
		if (!ack.ok || errors.length > 0) {
			throw new AgentAccessFailure('render_failed', 'The preview renders with errors; no snapshot is returned', {
				preview,
				render: 'render_errors',
				errors
			});
		}
		const unavailable: string[] = [];
		if (!ack.snapshot?.data) unavailable.push(`snapshot: ${ack.snapshotError ?? 'not produced'}`);
		let html = includeHtml ? ack.staticHtml : undefined;
		if (includeHtml && !html) unavailable.push(`staticHtml: ${ack.staticHtmlError ?? 'not produced'}`);
		// Il PNG vale piu' dell'HTML: con tutti e due oltre il tetto del socket
		// la risposta intera fallirebbe, quindi resta fuori l'HTML.
		const htmlOmitted = Boolean(html) && (ack.snapshot?.data.length ?? 0) + html!.length > SNAPSHOT_RESPONSE_BUDGET;
		if (htmlOmitted) {
			unavailable.push('staticHtml: too_large');
			html = undefined;
		}
		return {
			preview: { ...preview, render: 'rendered', width: ack.width, height: ack.height },
			image: ack.snapshot?.data ? { mimeType: ack.snapshot.mimeType || 'image/png', data: ack.snapshot.data } : null,
			staticHtml: html
				? {
						html,
						bytes: html.length,
						limits:
							'Rendered DOM without scripts or event handlers; CSP blocks scripts and network. Interactivity, remote images and remote fonts are not included.'
					}
				: null,
			...(htmlOmitted ? { htmlOmitted: 'too_large' } : {}),
			unavailable
		};
	}

	async function listLanes(project: AgentProjectInfo) {
		return {
			lanes: ctx
				.lanes(project.id)
				.filter((lane) => lane.status !== 'archived' && lane.status !== 'closed')
				.map((lane) => ({
				laneId: lane.laneId,
				title: lane.title,
				kind: lane.kind,
				status: lane.status,
				agentState: lane.agentState,
				branch: lane.branch
			}))
		};
	}

	async function handle(event: AgentCommandEvent): Promise<void> {
		try {
			const projectId = text(event.args, 'projectId');
			let data: Record<string, unknown> | undefined;
			switch (event.op) {
				case 'list_projects':
					data = await listProjects(event.client);
					break;
				case 'list_jobs':
					if (projectId) allowedProject(event.client, projectId);
					data = await listJobs(event);
					break;
				case 'list_lanes':
					data = await listLanes(allowedProject(event.client, projectId));
					break;
				case 'get_job':
					data = await getJob(event, allowedProject(event.client, projectId));
					break;
				case 'enqueue':
					data = await enqueue(event, allowedProject(event.client, projectId));
					break;
				case 'start':
					data = await start(event, allowedProject(event.client, projectId));
					break;
				case 'abort':
					data = await abort(event, allowedProject(event.client, projectId));
					break;
				case 'present_preview':
					data = await presentPreview(event, allowedProject(event.client, projectId));
					break;
				case 'preview_snapshot':
					data = await previewSnapshot(event, allowedProject(event.client, projectId));
					break;
				case 'search_projects':
					data = await searchProjects(event);
					break;
				case 'open_project':
					data = await openProject(event);
					break;
				case 'create_project':
					if (!event.client.allProjects) {
						throw new AgentAccessFailure('project_not_allowed', "Creating projects needs the 'all Studio projects' scope for this client");
					}
					data = await createProject(event);
					break;
				case 'close_project':
					data = await closeProject(event);
					break;
				case 'list_conversations':
					if (projectId) allowedProject(event.client, projectId);
					data = await listConversations(event);
					break;
				case 'get_conversation':
					data = await getConversation(event, allowedProject(event.client, projectId));
					break;
				case 'answer_question':
					data = await answerQuestion(event, allowedProject(event.client, projectId));
					break;
				case 'send_message':
					data = await sendMessage(event, allowedProject(event.client, projectId));
					break;
				case 'take_control':
					data = await takeControl(event, allowedProject(event.client, projectId));
					break;
				case 'release_control':
					data = await releaseControl(event, allowedProject(event.client, projectId));
					break;
				case 'list_roles':
					data = { roles: ctx.roles() };
					break;
				case 'quota':
					data = { ...(await ctx.quota()) };
					break;
				default:
					throw new AgentAccessFailure('unsupported', `Unknown operation '${String(event.op)}'`);
			}
			await ctx.reportResult(event.commandId, true, undefined, data && withoutReadDetails(event.client, data));
			if (COUNTED_OPS[event.op]) trackUsage('agent_request', { source: 'agent', detail: event.op });
			if (event.op === 'enqueue') trackUsage('task_create', { source: 'agent' });
			if (event.op === 'send_message') trackUsage('chat_message', { source: 'agent' });
			if (event.op === 'start' && data?.outcome === 'started') trackUsage('task_run', { source: 'agent' });
		} catch (error) {
			const failure =
				error instanceof AgentAccessFailure
					? { code: error.code, message: error.message, ...error.extra }
					: { code: 'failed', message: error instanceof Error ? error.message : String(error), outcome: 'unknown' };
			await ctx.reportResult(event.commandId, false, withoutReadDetails(event.client, failure));
		}
	}

	return Object.assign(handle, { observe });
}

/** Azioni di un client esterno senza una voce propria; le letture non contano (USO-002). */
const COUNTED_OPS: Record<string, true> = {
	abort: true, present_preview: true, open_project: true, create_project: true,
	close_project: true, take_control: true, release_control: true
};

/** Campi del lavoro visibili anche senza `read`: riferimenti ed esito. */
const JOB_FIELDS_WITHOUT_READ: Record<string, true> = {
	ref: true, status: true, reason: true, attention: true, final: true, destination: true, control: true
};

/**
 * Campi dell'anteprima visibili anche senza `read`: riferimento ed esito del
 * render. Titolo, percorso del file ed errori raccontano cosa c'e' dentro il
 * progetto, che senza `read` non si legge.
 */
const PREVIEW_FIELDS_WITHOUT_READ: Record<string, true> = { previewId: true, kind: true, render: true, width: true, height: true };

/** Della conferma sui file senza `read` restano solo id e tipo: i nomi sono del progetto. */
const CONFIRMATION_FIELDS_WITHOUT_READ: Record<string, true> = { confirmationId: true, kind: true };

/**
 * Accodare, avviare o annullare non da' il diritto di leggere il lavoro: a
 * chi non ha `read` restano riferimenti ed esito, non riepilogo, domande,
 * anteprime o corsia (rilievo 14 della review notturna). La stessa regola
 * vale per `present_preview`, che restituisce anteprima e `where`: senza
 * `read` il percorso del file e il nome della corsia non devono uscire.
 */
function withoutReadDetails(client: AgentPrincipal, payload: Record<string, unknown>): Record<string, unknown> {
	if (client.scopes.includes('read')) return payload;
	let reduced = payload;
	const { job, preview } = payload;
	if (job && typeof job === 'object' && !Array.isArray(job)) {
		reduced = { ...reduced, job: Object.fromEntries(Object.entries(job).filter(([key]) => JOB_FIELDS_WITHOUT_READ[key])) };
	}
	if (preview && typeof preview === 'object' && !Array.isArray(preview)) {
		reduced = { ...reduced, preview: Object.fromEntries(Object.entries(preview).filter(([key]) => PREVIEW_FIELDS_WITHOUT_READ[key])) };
	}
	const { confirmation } = payload;
	if (confirmation && typeof confirmation === 'object' && !Array.isArray(confirmation)) {
		reduced = {
			...reduced,
			confirmation: Object.fromEntries(
				Object.entries(confirmation).filter(([key]) => CONFIRMATION_FIELDS_WITHOUT_READ[key])
			)
		};
	}
	if ('where' in reduced) {
		const { where: _where, ...rest } = reduced;
		reduced = rest;
	}
	return reduced;
}
