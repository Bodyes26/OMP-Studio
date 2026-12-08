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

import type { TranscriptEntry, ToolEntry } from '#lib/agent/session.svelte.ts';
import type { RunTaskOutcome } from '#lib/remote/commands.ts';
import type { PreviewRenderAck } from '#lib/prototype/renderRequests.ts';
import {
	AgentAccessFailure,
	type AgentCommandEvent,
	type AgentPrincipal,
	type JobPreview,
	type JobView
} from './protocol.ts';
import {
	buildJobView,
	previewFromEntry,
	readUpdates,
	PREVIEW_TOOL,
	type JobInput,
	type JobPromptInput,
	type JobSessionInput
} from './jobs.ts';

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

export type AgentNoticeAction = 'enqueued' | 'started' | 'cancelled' | 'aborted' | 'presented';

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
	runTask(projectId: string, taskId: string): Promise<RunTaskOutcome | void>;
	deleteTask(projectId: string, taskId: string): Promise<void>;
	abortLane(projectId: string, laneId: string): Promise<void>;
	/** Sessione viva della corsia, qualunque sia: il chiamante controlla l'id. */
	session(projectId: string, laneId: string): AgentSessionInfo | undefined;
	prompts(projectId: string, laneId: string): JobPromptInput[];
	completion(sessionId: string): { id: string; at: number } | null;
	presentPreview(projectId: string, laneId: string, filePath: string): Promise<void>;
	renderPreview(input: { cwd: string; filePath: string; title: string }): Promise<PreviewRenderAck | null>;
	requestTaskTitle?(taskId: string): void;
	notify(client: AgentPrincipal, project: AgentProjectInfo, action: AgentNoticeAction, laneId: string | null): void;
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

export function createAgentAccessHandler(ctx: AgentAccessContext) {
	function allowedProject(client: AgentPrincipal, projectId: string): AgentProjectInfo {
		if (!client.projects.includes(projectId)) {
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

	function liveSession(project: AgentProjectInfo, origin: AgentOriginInfo | undefined): AgentSessionInfo | null {
		if (!origin?.laneId) return null;
		const session = ctx.session(project.id, origin.laneId);
		// La corsia puo' aver aperto un'altra conversazione: quella non e' del lavoro.
		if (!session || session.sessionId !== origin.sessionId) return null;
		return session;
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
			prompts: origin?.laneId && session ? ctx.prompts(project.id, origin.laneId) : [],
			completion: origin ? ctx.completion(origin.sessionId) : null
		};
		return { input, origin, session };
	}

	function view(hostId: string, project: AgentProjectInfo, queuePath: string, jobId: string, receiptAt: number | null): JobView {
		return buildJobView(jobInput(hostId, project, queuePath, jobId, receiptAt).input);
	}

	function findPreview(session: AgentSessionInfo | null, previewId: string): { entry: ToolEntry; preview: JobPreview } {
		if (!session) {
			throw new AgentAccessFailure('not_found', 'The job session is not open in Studio; its previews cannot be read now');
		}
		const entry = session.entries.find(
			(candidate): candidate is ToolEntry => candidate.kind === 'tool' && candidate.toolCallId === previewId
		);
		if (!entry) throw new AgentAccessFailure('not_found', 'This preview does not belong to the job');
		if (entry.toolName !== PREVIEW_TOOL) {
			throw new AgentAccessFailure('unsupported', `Only studio_preview prototypes are supported in V1 (got ${entry.toolName})`);
		}
		const preview = previewFromEntry(entry);
		if (!preview || preview.render === 'pending') {
			throw new AgentAccessFailure('rejected', 'The preview is still being produced');
		}
		if (!preview.filePath || !PREVIEW_FILE_PATTERN.test(preview.filePath)) {
			throw new AgentAccessFailure('render_failed', 'The preview was not saved by Studio', { preview });
		}
		return { entry, preview };
	}

	async function listProjects(client: AgentPrincipal) {
		const open = ctx.projects();
		return {
			projects: client.projects.map((projectId) => {
				const project = open.find((candidate) => candidate.id === projectId);
				if (!project) return { projectId, open: false };
				const queueable = !project.remote && !project.external && Boolean(project.canonicalProjectPath);
				return {
					projectId: project.id,
					name: project.name,
					open: true,
					local: !project.remote,
					queueable,
					autoDispatch: project.autoDispatch,
					lanes: ctx.lanes(project.id).length
				};
			})
		};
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
		const deliveryId = `${deliveryPrefix(client)}${key}`;
		const known = ctx.receipt(queuePath, deliveryId);
		if (known) {
			// Stessa chiave, richiesta diversa: non si risponde con un lavoro
			// che non e' quello chiesto.
			const previous = ctx.task(queuePath, known.taskId)?.prompt ?? ctx.origin(queuePath, known.taskId)?.prompt ?? null;
			if (previous !== null && previous !== rawPrompt) {
				throw new AgentAccessFailure('conflict', 'idempotencyKey already used for a different prompt', { jobId: known.taskId });
			}
		}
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
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const running = inflightStarts.get(jobId);
		if (running) await running.catch(() => undefined);
		const before = view(event.hostId, project, queuePath, jobId, delivery.at);
		if (before.ref.sessionId) return { outcome: 'already_started', job: before };
		if (before.status === 'starting') return { outcome: 'starting', job: before };
		if (before.confirmation) return { outcome: 'needs_confirmation', confirmation: before.confirmation, job: before };
		if (before.status !== 'queued') {
			throw new AgentAccessFailure('rejected', `Job cannot start from status '${before.status}'`, { job: before });
		}
		const run = ctx.runTask(project.id, jobId);
		inflightStarts.set(jobId, run);
		let outcome: RunTaskOutcome | void;
		try {
			outcome = await run;
		} finally {
			inflightStarts.delete(jobId);
		}
		const after = view(event.hostId, project, queuePath, jobId, delivery.at);
		if (!outcome) return { outcome: 'failed', message: 'Studio did not report the start outcome', job: after };
		switch (outcome.kind) {
			case 'started':
				ctx.notify(event.client, project, 'started', outcome.laneId ?? null);
				return { outcome: 'started', laneId: outcome.laneId ?? null, job: after };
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
				return { outcome: 'blocked', reason: outcome.reason, job: after };
			case 'failed':
				return { outcome: 'failed', message: outcome.message, job: after };
		}
	}

	async function getJob(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { input, session } = jobInput(event.hostId, project, queuePath, jobId, delivery.at);
		const job = buildJobView(input);
		const read = readUpdates(event.args.cursor, ctx.bootId, session);
		return { job, ...read };
	}

	async function listJobs(event: AgentCommandEvent) {
		const projectFilter = text(event.args, 'projectId');
		const projects = ctx.projects().filter(
			(project) =>
				event.client.projects.includes(project.id) &&
				(!projectFilter || project.id === projectFilter) &&
				!project.remote &&
				project.canonicalProjectPath
		);
		const byKey = new Map(projects.map((project) => [ctx.projectKey(project.canonicalProjectPath!), project]));
		const jobs: JobView[] = [];
		const deliveries = ctx.deliveries(deliveryPrefix(event.client)).slice(-MAX_LISTED_JOBS).reverse();
		for (const delivery of deliveries) {
			const project = byKey.get(delivery.projectKey);
			if (!project) continue;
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
			await ctx.deleteTask(project.id, jobId);
			ctx.notify(event.client, project, 'cancelled', null);
			return { outcome: 'cancelled', job: view(event.hostId, project, queuePath, jobId, delivery.at) };
		}
		if (!event.client.scopes.includes('start')) throw new AgentAccessFailure('forbidden', 'Stopping a running job needs the start permission');
		if (!job.transcriptAvailable || !job.ref.laneId) {
			throw new AgentAccessFailure('rejected', 'The job session is not running in Studio');
		}
		await ctx.abortLane(project.id, job.ref.laneId);
		ctx.notify(event.client, project, 'aborted', job.ref.laneId);
		return { outcome: 'abort_requested', job: view(event.hostId, project, queuePath, jobId, delivery.at) };
	}

	async function presentPreview(event: AgentCommandEvent, project: AgentProjectInfo) {
		const jobId = requireText(event.args, 'jobId');
		const previewId = requireText(event.args, 'previewId');
		const { queuePath, delivery } = ownedJob(event.client, project, jobId);
		const { origin, session } = jobInput(event.hostId, project, queuePath, jobId, delivery.at);
		const { preview } = findPreview(session, previewId);
		const lane = laneOf(project, origin?.laneId ?? null);
		if (!origin?.laneId || !lane || (lane.status && lane.status !== 'active')) {
			throw new AgentAccessFailure('not_found', 'The lane of this job is no longer open in Studio');
		}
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
		const { origin, session } = jobInput(event.hostId, project, queuePath, jobId, delivery.at);
		const { preview } = findPreview(session, previewId);
		const lane = laneOf(project, origin?.laneId ?? null);
		const cwd = lane?.workspacePath ?? origin?.workspacePath ?? null;
		if (!cwd) throw new AgentAccessFailure('not_found', 'The lane workspace of this job is gone');
		const ack = await ctx.renderPreview({ cwd, filePath: preview.filePath!, title: preview.title });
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
		if (!ack.staticHtml) unavailable.push(`staticHtml: ${ack.staticHtmlError ?? 'not produced'}`);
		return {
			preview: { ...preview, render: 'rendered', width: ack.width, height: ack.height },
			image: ack.snapshot?.data ? { mimeType: ack.snapshot.mimeType || 'image/png', data: ack.snapshot.data } : null,
			staticHtml: ack.staticHtml
				? {
						html: ack.staticHtml,
						bytes: ack.staticHtml.length,
						limits:
							'Rendered DOM without scripts or event handlers; CSP blocks scripts and network. Interactivity, remote images and remote fonts are not included.'
					}
				: null,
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
			let data: unknown;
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
				default:
					throw new AgentAccessFailure('unsupported', `Unknown operation '${String(event.op)}'`);
			}
			await ctx.reportResult(event.commandId, true, undefined, data);
		} catch (error) {
			const failure =
				error instanceof AgentAccessFailure
					? { code: error.code, message: error.message, ...error.extra }
					: { code: 'failed', message: error instanceof Error ? error.message : String(error), outcome: 'unknown' };
			await ctx.reportResult(event.commandId, false, failure);
		}
	};
}
