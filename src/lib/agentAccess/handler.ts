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
import type { PreviewRenderAck } from '#lib/prototype/renderRequests.ts';
import {
	AgentAccessFailure,
	type AgentCommandEvent,
	type AgentPrincipal,
	type JobPreview,
	type JobStatus,
	type JobView
} from './protocol.ts';
import {
	buildJobView,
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
}

export type AgentNoticeAction = 'enqueued' | 'started' | 'cancelled' | 'aborted' | 'presented' | 'project_opened' | 'project_created';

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
	deliver(input: { projectPath: string; deliveryId: string; prompt: string }): Promise<{ taskId: string; created: boolean }>;
	receipt(projectPath: string, deliveryId: string): { taskId: string; at: number } | undefined;
	deliveries(prefix: string): Array<{ projectKey: string; deliveryId: string; taskId: string; at: number }>;
	projectKey(projectPath: string): string;
	task(projectPath: string, taskId: string): AgentTaskInfo | undefined;
	origin(projectPath: string, taskId: string): AgentOriginInfo | undefined;
	confirmationFor(projectId: string, taskId: string): { id: string; kind: string; message: string } | null;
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
	return `agent:${client.id}:`;
}

/** Avvii in corso per lavoro: un secondo «avvia» aspetta il primo (R-AGA-11). */
const inflightStarts = new Map<string, Promise<unknown>>();
const START_DESTINATIONS: Record<string, 'auto' | 'new_lane'> = { default: 'auto', new_worktree: 'new_lane' };
/** Lavori di cui si ricordano destinazione ed esito: Studio resta aperto per giorni (RV11-21). */
const MAX_REMEMBERED_JOBS = 200;
/**
 * Tetto di PNG (base64) + HTML statico in una risposta, sotto i 12 MB del
 * socket: oltre, l'HTML resta fuori e il PNG arriva comunque (RV11-20).
 */
const SNAPSHOT_RESPONSE_BUDGET = 10 * 1024 * 1024;

/** `Map` usata come LRU: inserire porta in coda, oltre il tetto esce il piu' vecchio. */
function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
	map.delete(key);
	map.set(key, value);
	while (map.size > MAX_REMEMBERED_JOBS) {
		const oldest = map.keys().next();
		if (oldest.done) break;
		map.delete(oldest.value);
	}
}

export function createAgentAccessHandler(ctx: AgentAccessContext) {
	/** Destinazione decisa dal dispatcher per lavoro, per mostrarla anche dopo l'avvio. */
	const dispatchChoices = new Map<string, DispatchChoice>();
	/**
	 * Esito del lavoro letto l'ultima volta con la sessione aperta. La
	 * Principale apre una sessione nuova per ogni task: il lavoro precedente
	 * perde la sessione viva ma conserva riepilogo e anteprime.
	 */
	const retainedResults = new Map<
		string,
		{ sessionId: string; summary: string; previews: JobPreview[]; final: { status: JobStatus; reason: string } | null }
	>();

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
		return jobTurn(session);
	}

	function jobInput(hostId: string, project: AgentProjectInfo, queuePath: string, jobId: string, receiptAt: number | null): {
		input: JobInput;
		origin: AgentOriginInfo | undefined;
		session: AgentSessionInfo | null;
	} {
		const task = ctx.task(queuePath, jobId);
		const origin = ctx.origin(queuePath, jobId);
		const session = liveSession(project, origin);
		const lane = laneOf(project, origin?.laneId ?? null);
		const retained = retainedResults.get(jobId);
		const choice = dispatchChoices.get(jobId);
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
			choice: choice ? { destination: choice.destination, reason: choice.reason } : null,
			retained: !session && retained && retained.sessionId === origin?.sessionId ? retained : null
		};
		return { input, origin, session };
	}

	/** Vista del lavoro con la sua sessione; ricorda l'esito finche' la sessione e' aperta. */
	function resolve(hostId: string, project: AgentProjectInfo, queuePath: string, jobId: string, receiptAt: number | null) {
		const { input, origin, session } = jobInput(hostId, project, queuePath, jobId, receiptAt);
		const job = buildJobView(input);
		if (session?.sessionId) {
			remember(retainedResults, jobId, {
				sessionId: session.sessionId,
				summary: job.result?.summary ?? '',
				previews: job.previews,
				// Uno stato finale non torna «sconosciuto» quando la corsia passa al lavoro dopo.
				final: job.final ? { status: job.status, reason: job.reason } : null
			});
		}
		return { job, origin, session };
	}

	function view(hostId: string, project: AgentProjectInfo, queuePath: string, jobId: string, receiptAt: number | null): JobView {
		return resolve(hostId, project, queuePath, jobId, receiptAt).job;
	}

	function findPreview(jobId: string, origin: AgentOriginInfo | undefined, session: AgentSessionInfo | null, previewId: string): JobPreview {
		let preview: JobPreview | undefined;
		if (!session) {
			// Lavoro concluso la cui corsia e' passata ad altro: vale quello che si
			// era letto con la sessione aperta, nient'altro.
			const retained = retainedResults.get(jobId);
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
				.map((known) => ({ projectId: known.id, name: known.name, open: false }));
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
			results.push({ projectId: known.id, name: known.name, open: false, state: 'closed' });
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
		const delivered = await ctx.deliver({ projectPath: queuePath, deliveryId, prompt: rawPrompt });
		if (delivered.created) {
			ctx.requestTaskTitle?.(delivered.taskId);
			ctx.notify(client, project, 'enqueued', null);
		}
		const receipt = ctx.receipt(queuePath, deliveryId);
		return {
			stage: 'persisted',
			created: delivered.created,
			autoStart: false,
			job: view(event.hostId, project, queuePath, delivered.taskId, receipt?.at ?? null)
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
		const before = view(event.hostId, project, queuePath, jobId, delivery.at);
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
		const run = stillAllowed(event).then(() => ctx.runTask(project.id, jobId, destination));
		inflightStarts.set(jobId, run);
		let outcome: RunTaskOutcome | void;
		try {
			outcome = await run;
		} finally {
			inflightStarts.delete(jobId);
		}
		if (outcome?.kind === 'started' && outcome.choice) remember(dispatchChoices, jobId, outcome.choice);
		const after = view(event.hostId, project, queuePath, jobId, delivery.at);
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
		const { job, session } = resolve(event.hostId, project, queuePath, jobId, delivery.at);
		const read = readUpdates(event.args.cursor, ctx.bootId, session);
		return { job, ...read };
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
			jobs.push(view(event.hostId, project, project.canonicalProjectPath!, delivery.taskId, delivery.at));
		}
		return { jobs };
	}

	async function abort(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const job = view(event.hostId, project, queuePath, jobId, delivery.at);
		if (job.final) throw new AgentAccessFailure('rejected', `Job already ${job.status}`, { job });
		if (!job.ref.sessionId) {
			if (job.status === 'starting') throw new AgentAccessFailure('rejected', 'Job is starting; read it again and abort once running');
			if (!event.client.scopes.includes('queue')) throw new AgentAccessFailure('forbidden', 'Cancelling a queued job needs the queue permission');
			await stillAllowed(event);
			await ctx.deleteTask(project.id, jobId);
			ctx.notify(event.client, project, 'cancelled', null);
			return { outcome: 'cancelled', job: view(event.hostId, project, queuePath, jobId, delivery.at) };
		}
		if (!event.client.scopes.includes('start')) throw new AgentAccessFailure('forbidden', 'Stopping a running job needs the start permission');
		if (!job.transcriptAvailable || !job.ref.laneId) {
			throw new AgentAccessFailure('rejected', 'The job session is not running in Studio');
		}
		await stillAllowed(event);
		await ctx.abortLane(project.id, job.ref.laneId);
		ctx.notify(event.client, project, 'aborted', job.ref.laneId);
		return { outcome: 'abort_requested', job: view(event.hostId, project, queuePath, jobId, delivery.at) };
	}

	async function presentPreview(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const previewId = requireText(event.args, 'previewId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { origin, session } = resolve(event.hostId, project, queuePath, jobId, delivery.at);
		const preview = findPreview(jobId, origin, session, previewId);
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
		const jobId = requireText(event.args, 'jobId');
		const previewId = requireText(event.args, 'previewId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { origin, session } = resolve(event.hostId, project, queuePath, jobId, delivery.at);
		const preview = findPreview(jobId, origin, session, previewId);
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

	return async function handle(event: AgentCommandEvent): Promise<void> {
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
				default:
					throw new AgentAccessFailure('unsupported', `Unknown operation '${String(event.op)}'`);
			}
			await ctx.reportResult(event.commandId, true, undefined, data && withoutReadDetails(event.client, data));
		} catch (error) {
			const failure =
				error instanceof AgentAccessFailure
					? { code: error.code, message: error.message, ...error.extra }
					: { code: 'failed', message: error instanceof Error ? error.message : String(error), outcome: 'unknown' };
			await ctx.reportResult(event.commandId, false, withoutReadDetails(event.client, failure));
		}
	};
}

/** Campi del lavoro visibili anche senza `read`: riferimenti ed esito. */
const JOB_FIELDS_WITHOUT_READ: Record<string, true> = { ref: true, status: true, reason: true, attention: true, final: true, destination: true };

/**
 * Campi dell'anteprima visibili anche senza `read`: riferimento ed esito del
 * render. Titolo, percorso del file ed errori raccontano cosa c'e' dentro il
 * progetto, che senza `read` non si legge.
 */
const PREVIEW_FIELDS_WITHOUT_READ: Record<string, true> = { previewId: true, kind: true, render: true, width: true, height: true };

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
	if ('where' in reduced) {
		const { where: _where, ...rest } = reduced;
		reduced = rest;
	}
	return reduced;
}
