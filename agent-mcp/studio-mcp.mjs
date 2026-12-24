#!/usr/bin/env node
/**
 * OMP Studio — adapter MCP stdio per l'accesso agenti locali (R-AGA-09).
 *
 * Nessuna dipendenza: Node 22+. Legge il file credenziale creato da Studio
 * (Impostazioni → Accesso agenti) dal percorso in OMP_STUDIO_MCP_CREDENTIAL
 * (o `--credential <percorso>`): il token non passa mai da argomenti, log o
 * output. Ogni tool apre una connessione al socket locale di Studio, manda
 * una richiesta e chiude: nessuna chiamata resta aperta per la durata di un
 * lavoro. Contratto: docs/AGENT-ACCESS.md.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const SERVER_INFO = { name: 'omp-studio', title: 'OMP Studio', version: '2.0.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/**
 * Attese lato adapter: quelle di Studio (status/elenchi 10 s, get_job 15 s,
 * enqueue/abort/open/close 30 s, present 20 s, snapshot 45 s, create 60 s,
 * start e risposte 90 s, messaggi 60 s, quote 45 s) piu' un margine per il socket. Senza margine l'adapter
 * scadrebbe per primo e riporterebbe l'esito sbagliato.
 */
const OP_TIMEOUT_MS = {
	status: 15_000,
	list_projects: 15_000,
	list_lanes: 15_000,
	list_jobs: 15_000,
	get_job: 20_000,
	enqueue: 35_000,
	abort: 35_000,
	present_preview: 25_000,
	preview_snapshot: 50_000,
	start: 95_000,
	search_projects: 20_000,
	open_project: 35_000,
	create_project: 65_000,
	close_project: 35_000,
	list_conversations: 15_000,
	get_conversation: 20_000,
	answer_question: 95_000,
	send_message: 65_000,
	take_control: 20_000,
	release_control: 20_000,
	list_roles: 15_000,
	quota: 50_000
};

/**
 * Operazioni senza effetti, come le classifica Studio: se la risposta manca
 * dopo l'invio, non e' cambiato niente e la chiamata si puo' ripetere
 * (AGENT-ACCESS.md, «Errori»).
 */
const READ_ONLY_OPS = new Set(['status', 'list_projects', 'list_lanes', 'list_jobs', 'get_job', 'preview_snapshot', 'search_projects', 'list_conversations', 'get_conversation', 'list_roles', 'quota']);

/** Cosa dire al client quando scade un'azione che cambia qualcosa: niente retry alla cieca. */
const TIMEOUT_ADVICE = {
	enqueue: 'Retry studio_enqueue_job with the same idempotencyKey, or check studio_list_jobs',
	start: 'Read studio_get_job (same jobId) before retrying studio_start_job',
	abort: 'Read studio_get_job before retrying studio_abort_job',
	present_preview: 'Check the preview in Studio before retrying',
	open_project: 'Check the project state with studio_search_projects before retrying',
	create_project: 'Check studio_search_projects before retrying',
	close_project: 'Check the project state before retrying',
	answer_question: 'Read the job or conversation: if the question is gone, the answer arrived',
	send_message: 'Retry studio_send_message with the same idempotencyKey',
	take_control: 'Read the conversation control field before retrying',
	release_control: 'Read the conversation control field before retrying'
};

const hostIdProp = {
	type: 'string',
	description: 'Optional. Host id returned by studio_status; the call fails with wrong_host if this Studio is a different machine.'
};
const projectIdProp = { type: 'string', description: 'Explicit Studio project id from studio_list_projects or studio_search_projects. Never inferred.' };
const jobIdProp = { type: 'string', description: 'Job id returned by studio_enqueue_job or studio_list_jobs.' };
const sessionIdProp = { type: 'string', description: 'Conversation id (ref.sessionId) from studio_list_conversations or from a job.' };
/** Una conversazione si indica con il proprio lavoro o con la sessione: mai entrambi. */
const conversationProps = { projectId: projectIdProp, jobId: { ...jobIdProp, description: `${jobIdProp.description} Pass this or sessionId.` }, sessionId: sessionIdProp };
const previewIdProp = { type: 'string', description: 'previewId from the job previews (get_job).' };

const TOOLS = [
	{
		name: 'studio_status',
		op: 'status',
		title: 'Studio status and capabilities',
		description:
			'Checks that OMP Studio is running on this machine with agent access on, and returns host id, whether the window is ready, this client\'s permissions and allowed project ids, and the V1 capabilities.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_list_projects',
		op: 'list_projects',
		title: 'List allowed projects',
		description:
			'Projects this client may use, with whether they are open in Studio and can take queued work. scope is "selected" (explicit list) or "all" (every Studio project, including future ones). To find closed projects or project folders use studio_search_projects.',
		inputSchema: { type: 'object', properties: { hostId: hostIdProp }, additionalProperties: false },
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_list_lanes',
		op: 'list_lanes',
		title: 'List lanes of a project',
		description: 'Open lanes (main and worktrees) of an allowed project with their agent state. No transcripts.',
		inputSchema: {
			type: 'object',
			properties: { projectId: projectIdProp, hostId: hostIdProp },
			required: ['projectId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_enqueue_job',
		op: 'enqueue',
		title: 'Queue a job in Studio',
		description:
			'Adds a real task to the Studio queue of the project. It is marked manual-start: Studio auto-dispatch does not start it; call studio_start_job. Retrying with the same idempotencyKey returns the same job (created=false) and never creates a duplicate; reusing a key with a different prompt fails with conflict. The prompt may cite Studio references inline with canonical tokens `@ref:<kind>:<locator>` (kinds: file, folder, symbol, task, message, tool, branch, commit, project, preview; quote the locator with double quotes if it contains spaces, e.g. `@ref:file:"src/My File.ts"`). References are read-only: they never start tasks or change projects, and bare titles such as `@composer` are not resolved arbitrarily. References need the read permission; projects/tasks outside scope are rejected without exposing data, and attachment references are not accepted.',
		inputSchema: {
			type: 'object',
			properties: {
				projectId: projectIdProp,
				prompt: {
					type: 'string',
					description:
						'Task for the Studio agent, max 20000 characters. Optional inline references use `@ref:<kind>:<locator>` (file, folder, symbol, task, message, tool, branch, commit, project, preview), e.g. `@ref:task:<jobId>`, `@ref:message:<sessionId>#<entryId>`, `@ref:file:"src/My File.ts"`. Locators must be explicit; a bare title is plain text.'
				},
				idempotencyKey: {
					type: 'string',
					description: 'Caller-chosen key, 1-128 chars [A-Za-z0-9._:-]. Save it with the job id to retry safely.'
				},
				role: { type: 'string', description: 'Optional Studio role id from studio_list_roles; it brings its configured model. Default: the project default.' },
				hostId: hostIdProp
			},
			required: ['projectId', 'prompt', 'idempotencyKey'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_start_job',
		op: 'start',
		title: 'Start a queued job',
		description:
			'Starts the job with the Studio dispatcher. Default destination: the main lane of the project (its main branch) when no turn or dispatch is running there, even with an idle live session; a new worktree only if another agent is working in the main lane. If the main lane is stopped for another reason (for example quota), the outcome is blocked with code main_blocked and nothing is created. destination=new_worktree asks for a new worktree explicitly. The result carries destination {kind, laneId, branch, reason}. Outcomes: started, already_started, starting, needs_confirmation (ask the user which confirmation.files to copy into the new worktree, then studio_answer_question with requestId = confirmation.confirmationId), blocked, failed. Calling it again never starts the job twice.',
		inputSchema: {
			type: 'object',
			properties: {
				projectId: projectIdProp,
				jobId: jobIdProp,
				destination: {
					type: 'string',
					enum: ['default', 'new_worktree'],
					description: 'default (main lane if free, else a new worktree) or new_worktree. Default: default.'
				},
				hostId: hostIdProp
			},
			required: ['projectId', 'jobId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_get_job',
		op: 'get_job',
		title: 'Read job status and new updates',
		description:
			'Status (queued, starting, running, waiting, completed, failed, interrupted, cancelled, unknown) with reason, who controls the conversation (control.owner: you, user, other_client), open questions with their fields, last message, result summary, changed files and previews, plus updates after `cursor`. activity.lastProgressAt says when work was last observed; a live process alone is not progress. quotaAlert is set when the provider of this job is low or exhausted: tell the user. Save the returned cursor; if cursorExpired is true, rely on the job snapshot. Returns immediately: poll it, do not wait inside the call.',
		inputSchema: {
			type: 'object',
			properties: {
				projectId: projectIdProp,
				jobId: jobIdProp,
				cursor: { type: 'string', description: 'Cursor from the previous studio_get_job call; omit on the first read.' },
				hostId: hostIdProp
			},
			required: ['projectId', 'jobId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_list_jobs',
		op: 'list_jobs',
		title: 'List my jobs',
		description: 'Jobs created by this client (most recent first), optionally for one project. Use it to find a job again after a restart.',
		inputSchema: {
			type: 'object',
			properties: { projectId: { type: 'string', description: 'Optional project filter.' }, hostId: hostIdProp },
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_abort_job',
		op: 'abort',
		title: 'Cancel or stop my job',
		description: 'Cancels the job if still queued (queue permission) or stops the running agent turn (start permission). Works on jobs of this client, or on a conversation this client controls (sessionId).',
		inputSchema: {
			type: 'object',
			properties: { ...conversationProps, hostId: hostIdProp },
			required: ['projectId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
	},
	{
		name: 'studio_present_preview',
		op: 'present_preview',
		title: 'Show a job preview in Studio',
		description:
			'Opens the preview of the job in the Studio preview viewer, on the job project and lane. Studio does not grab system focus. Needs the present permission.',
		inputSchema: {
			type: 'object',
			properties: { ...conversationProps, previewId: previewIdProp, hostId: hostIdProp },
			required: ['projectId', 'previewId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_get_preview_snapshot',
		op: 'preview_snapshot',
		title: 'Get a PNG snapshot of a job preview',
		description:
			'Studio renders the job preview again in its sandbox and returns a PNG image only if the render succeeds, with metadata. With includeHtml it also returns a static self-contained HTML copy of the rendered page (no scripts, CSP blocks scripts and network).',
		inputSchema: {
			type: 'object',
			properties: {
				...conversationProps,
				previewId: previewIdProp,
				includeHtml: { type: 'boolean', description: 'Also return the static HTML artifact (default false).' },
				hostId: hostIdProp
			},
			required: ['projectId', 'previewId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_search_projects',
		op: 'search_projects',
		title: 'Search Studio projects',
		description:
			'Finds projects within this client scope: open projects (state open), projects Studio knows but are closed (state closed, reopen by projectId) and, with the all-projects scope, folders of the Studio projects folder never opened (state folder, open by its folder value: "name" for a direct folder, "container/name" for a git repository inside a container folder). The query also matches the container name. No absolute paths, no other folders.',
		inputSchema: {
			type: 'object',
			properties: { query: { type: 'string', description: 'Optional case-insensitive name filter.' }, hostId: hostIdProp },
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_open_project',
		op: 'open_project',
		title: 'Open or reopen a project',
		description:
			'Opens a project in Studio without bringing it to the front: a known project by projectId (also a closed one), or a folder of the Studio projects folder by the folder value from studio_search_projects (all-projects scope). Needs the manage permission. Outcomes: opened, already_open.',
		inputSchema: {
			type: 'object',
			properties: {
				projectId: { type: 'string', description: 'Known project id (state open or closed in studio_search_projects).' },
				folder: { type: 'string', description: 'The folder value from studio_search_projects (state folder), e.g. "my-app" or "Flowe/flowe-os".' },
				hostId: hostIdProp
			},
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_create_project',
		op: 'create_project',
		title: 'Create a local project',
		description:
			'Creates a new local project in the Studio projects folder (folder + git init, no GitHub, no remote) and opens it without bringing it to the front. Needs the manage permission and the all-projects scope. A name that already exists is rejected.',
		inputSchema: {
			type: 'object',
			properties: { name: { type: 'string', description: 'Folder name, 1-100 characters, no path separators.' }, hostId: hostIdProp },
			required: ['name'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
	},
	{
		name: 'studio_close_project',
		op: 'close_project',
		title: 'Close a project',
		description:
			'Closes the project tab in Studio. It never deletes files, queue or sessions. If Studio would ask a confirmation (agent working, unsaved changes, queued tasks, automation running) nothing happens and the outcome is needs_confirmation with the reasons: the user decides in Studio. Needs the manage permission. Outcomes: closed, already_closed, needs_confirmation.',
		inputSchema: {
			type: 'object',
			properties: { projectId: projectIdProp, hostId: hostIdProp },
			required: ['projectId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_list_conversations',
		op: 'list_conversations',
		title: 'List open conversations',
		description:
			'Every conversation open in Studio in the projects of this client, including the ones the user started: status, last message, open question count, last progress and who controls it. Use it when the user asks how their work in Studio is going.',
		inputSchema: {
			type: 'object',
			properties: { projectId: { type: 'string', description: 'Optional project filter.' }, hostId: hostIdProp },
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_get_conversation',
		op: 'get_conversation',
		title: 'Read one open conversation',
		description: 'Same content as studio_get_job for any open conversation, also one started by the user. Reading never changes who controls it.',
		inputSchema: {
			type: 'object',
			properties: { ...conversationProps, cursor: { type: 'string', description: 'Cursor from the previous read; omit on the first one.' }, hostId: hostIdProp },
			required: ['projectId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_answer_question',
		op: 'answer_question',
		title: 'Bring the user answer to the agent',
		description:
			'Answers an open question of a conversation this client controls. Ask the user first, in this chat, showing question, context and options; pass on what they said. Do not choose for them. Options must be sent by their exact value. decide=true hands the choice to the coding agent: only if the user said so. Fails with user_in_control if the user took over in Studio.',
		inputSchema: {
			type: 'object',
			properties: {
				...conversationProps,
				requestId: { type: 'string', description: 'questions[].requestId, or confirmation.confirmationId (then answer field "files").' },
				answers: {
					type: 'array',
					description: 'One entry for each answered field of questions[].fields.',
					items: {
						type: 'object',
						properties: {
							id: { type: 'string', description: 'Field id.' },
							selected: { type: 'array', items: { type: 'string' }, description: 'Chosen option values.' },
							text: { type: 'string', description: 'Written answer, for text fields or fields with allowsText.' }
						},
						required: ['id'],
						additionalProperties: false
					}
				},
				decide: { type: 'boolean', description: 'The user explicitly wants the coding agent to decide.' },
				hostId: hostIdProp
			},
			required: ['projectId', 'requestId'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
	},
	{
		name: 'studio_send_message',
		op: 'send_message',
		title: 'Write in the conversation',
		description:
			'Sends another message to the coding agent in the same conversation, for example a correction after a result. Only for conversations this client controls. Retrying with the same idempotencyKey never sends twice.',
		inputSchema: {
			type: 'object',
			properties: {
				...conversationProps,
				text: { type: 'string', description: 'Message, max 20000 characters.' },
				idempotencyKey: { type: 'string', description: 'Caller-chosen key, 1-128 chars [A-Za-z0-9._:-], new for every message.' },
				whileBusy: { type: 'string', enum: ['follow_up', 'steer'], description: 'If the agent is working: follow_up waits for the end of the turn (default), steer reaches it now.' },
				hostId: hostIdProp
			},
			required: ['projectId', 'text', 'idempotencyKey'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_take_control',
		op: 'take_control',
		title: 'Take control of a conversation',
		description:
			'Makes this client lead an open conversation: its questions come here instead of Studio. Call it only when the user asks you to continue or resume that work, never on your own after they took control. Outcomes: taken, already_yours.',
		inputSchema: { type: 'object', properties: { ...conversationProps, hostId: hostIdProp }, required: ['projectId'], additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
	},
	{
		name: 'studio_release_control',
		op: 'release_control',
		title: 'Hand a conversation back to the user',
		description: 'Gives control back to the user in Studio, for example when they say they will continue there.',
		inputSchema: { type: 'object', properties: { ...conversationProps, hostId: hostIdProp }, required: ['projectId'], additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
	},
	{
		name: 'studio_list_roles',
		op: 'list_roles',
		title: 'List model roles',
		description: 'Roles configured in Studio with their model, to pass as role in studio_enqueue_job.',
		inputSchema: { type: 'object', properties: { hostId: hostIdProp }, additionalProperties: false },
		annotations: { readOnlyHint: true, openWorldHint: false }
	},
	{
		name: 'studio_quota',
		op: 'quota',
		title: 'Read provider usage limits',
		description: 'Remaining percentage and reset time (epoch ms) of each provider configured in Studio, with state ok, low or exhausted. No account details.',
		inputSchema: { type: 'object', properties: { hostId: hostIdProp }, additionalProperties: false },
		annotations: { readOnlyHint: true, openWorldHint: false }
	}
];

const CAPABILITIES = {
	host: 'local-only',
	transport: process.platform === 'win32' ? 'named-pipe' : 'unix-socket',
	answerQuestions: 'needs the answer permission and control of the conversation',
	approveConfirmations: 'local files for a new worktree only',
	previews: { kinds: ['studio_preview'], snapshotPng: true, staticHtml: true, present: true },
	dispatch: { defaultDestination: 'main lane if free, else new worktree', explicit: ['new_worktree'] },
	projects: {
		scopes: ['selected', 'all'],
		manage: ['open', 'reopen', 'create local', 'close'],
		create: 'local only (no GitHub)',
		closeDeletes: false
	},
	references: {
		syntax: '@ref:<kind>:<locator>',
		kinds: ['file', 'folder', 'symbol', 'task', 'message', 'tool', 'branch', 'commit', 'project', 'preview'],
		requiresPermission: 'read',
		unresolved: 'bare titles stay plain text'
	},
	unsupported: ['browser live views', 'dynamic previews', 'other machines', 'diagrams (studio_diagram)', 'arbitrary paths', 'GitHub publishing']
};

function credentialPath(argv, env) {
	const index = argv.indexOf('--credential');
	if (index >= 0 && argv[index + 1]) return argv[index + 1];
	return env.OMP_STUDIO_MCP_CREDENTIAL || '';
}

function failure(code, message, outcome = 'none', extra = {}) {
	return { ok: false, error: { code, message, outcome, ...extra } };
}

/** Motivi con cui Studio puo' rifiutare prima di dimostrare la propria identita'. */
const REFUSAL_MESSAGES = {
	studio_unavailable: 'Agent access is disabled in Studio',
	unauthenticated: 'Credential unknown or revoked',
	not_ready: 'Studio is busy: try again shortly'
};
/** Il file credenziale si rilegge a ogni chiamata: una revoca vale subito. */
export function loadCredential(path) {
	if (!path) {
		return failure('unauthenticated', 'No credential: set OMP_STUDIO_MCP_CREDENTIAL to the file created in Studio → Settings → Agent access');
	}
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		return failure('unauthenticated', 'Credential file missing or unreadable (revoked in Studio?)');
	}
	if (
		!parsed ||
		typeof parsed.token !== 'string' ||
		!parsed.token ||
		typeof parsed.clientId !== 'string' ||
		!parsed.clientId ||
		typeof parsed.socket !== 'string' ||
		!parsed.socket
	) {
		return failure('unauthenticated', 'Credential file is not a Studio agent credential');
	}
	return { ok: true, credential: parsed };
}

/** Una richiesta, una risposta, connessione chiusa. */
export function callStudio(credential, op, args, timeoutMs = OP_TIMEOUT_MS[op] ?? 30_000) {
	return new Promise((resolve) => {
		let settled = false;
		let sent = false;
		let verified = false;
		let buffer = '';
		let receivedBytes = 0;
		const nonce = randomBytes(24).toString('hex');
		const tokenHash = createHash('sha256').update(credential.token, 'utf8').digest('hex');
		const expectedProof = createHmac('sha256', tokenHash).update(`omp-studio-agent:${nonce}`, 'utf8').digest('hex');
		// Una lettura senza risposta non ha effetti; un'azione che cambia
		// qualcosa ha esito sconosciuto e va verificata prima di ripeterla.
		const afterSendOutcome = () => (READ_ONLY_OPS.has(op) ? 'none' : 'unknown');
		const finish = (value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.destroy();
			resolve(value);
		};
		const socket = createConnection(credential.socket);
		const timer = setTimeout(() => {
			if (!sent) {
				finish(failure('studio_unavailable', 'Could not reach Studio in time'));
				return;
			}
			if (READ_ONLY_OPS.has(op)) {
				finish(failure('timeout', `Studio did not answer '${op}' in time; the read can be repeated.`, 'none'));
				return;
			}
			const advice = TIMEOUT_ADVICE[op] ?? 'Read the state again before retrying';
			finish(failure('timeout', `Studio did not answer '${op}' in time; the outcome is unknown. ${advice}.`, 'unknown'));
		}, timeoutMs);
		socket.setEncoding('utf8');
		socket.on('connect', () => {
			// Prima la sfida d'identita': token e argomenti partono solo verso un
			// server che dimostra di conoscere l'impronta del token (R-AGA-13).
			// Su Windows una pipe falsa con lo stesso nome non li riceve.
			socket.write(`${JSON.stringify({ v: 1, challenge: nonce, clientId: credential.clientId })}\n`);
		});
		socket.on('data', (chunk) => {
			// Il limite e' in byte: il testo UTF-8 puo' pesare piu' dei caratteri.
			receivedBytes += Buffer.byteLength(chunk, 'utf8');
			if (receivedBytes > MAX_RESPONSE_BYTES) {
				finish(failure('failed', 'Studio response too large', sent ? afterSendOutcome() : 'none'));
				return;
			}
			buffer += chunk;
			for (;;) {
				const newline = buffer.indexOf('\n');
				if (newline < 0) return;
				const line = buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				if (!verified) {
					let proofReply;
					try {
						proofReply = JSON.parse(line);
					} catch {
						finish(failure('failed', 'Unreadable answer from Studio', 'none'));
						return;
					}
					// Un rifiuto arriva prima della prova: si riporta il motivo con un
					// testo nostro, perche' chi risponde non e' ancora verificato.
					const refused = proofReply?.ok === false ? REFUSAL_MESSAGES[proofReply.error?.code] : undefined;
					if (refused) {
						finish(failure(proofReply.error.code, refused, 'none'));
						return;
					}
					const proof = proofReply?.ok === true && typeof proofReply.data?.proof === 'string' ? proofReply.data.proof : '';
					const expected = Buffer.from(expectedProof, 'utf8');
					const got = Buffer.from(proof, 'utf8');
					if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
						finish(failure('failed', 'Studio did not prove its identity; nothing was sent', 'none'));
						return;
					}
					verified = true;
					const request = { v: 1, id: `${op}-${Date.now()}`, clientId: credential.clientId, token: credential.token, op, args };
					// Da qui la richiesta puo' essere arrivata a Studio: se non risponde
					// non e' piu' garantito che non sia successo niente.
					sent = true;
					socket.write(`${JSON.stringify(request)}\n`);
					continue;
				}
				try {
					finish(JSON.parse(line));
				} catch {
					finish(failure('failed', 'Unreadable answer from Studio', sent ? afterSendOutcome() : 'none'));
				}
				return;
			}
		});
		socket.on('error', (error) => {
			if (!sent && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED')) {
				finish(
					failure(
						'studio_unavailable',
						'OMP Studio is not running, or agent access is off (Settings → Agent access). Nothing was done.'
					)
				);
				return;
			}
			finish(failure(sent ? 'failed' : 'studio_unavailable', `Socket error: ${error.code ?? error.message}`, sent ? afterSendOutcome() : 'none'));
		});
		socket.on('end', () => {
			if (!settled) finish(failure('failed', 'Studio closed the connection without answering', sent ? afterSendOutcome() : 'none'));
		});
	});
}

function textContent(value) {
	return { type: 'text', text: JSON.stringify(value, null, 2) };
}

/** Risposta di Studio → risultato MCP: testo JSON, contenuto strutturato, immagini. */
export function toToolResult(tool, response, args) {
	if (!response || response.ok !== true) {
		const error = response?.error ?? { code: 'failed', message: 'No answer', outcome: READ_ONLY_OPS.has(tool.op) ? 'none' : 'unknown' };
		const payload = { error, hostId: response?.hostId ?? null };
		return { content: [textContent(payload)], structuredContent: payload, isError: true };
	}
	const data = response.data ?? {};
	if (tool.op === 'status') {
		const payload = { ...data, hostId: response.hostId, capabilities: CAPABILITIES };
		return { content: [textContent(payload)], structuredContent: payload };
	}
	if (tool.op === 'preview_snapshot') {
		const { image, staticHtml, ...meta } = data;
		const sessionId = typeof args.sessionId === 'string' && args.sessionId ? args.sessionId : null;
		const jobId = typeof args.jobId === 'string' && args.jobId ? args.jobId : null;
		const metadata = {
			hostId: response.hostId,
			projectId: args.projectId,
			jobId,
			sessionId,
			...meta,
			image: image ? { mimeType: image.mimeType, bytes: Math.floor((image.data.length * 3) / 4) } : null,
			staticHtml: staticHtml ? { bytes: staticHtml.bytes, limits: staticHtml.limits, included: Boolean(args.includeHtml) } : null
		};
		const content = [textContent(metadata)];
		if (image) content.push({ type: 'image', data: image.data, mimeType: image.mimeType });
		if (staticHtml && args.includeHtml) {
			const ownerPath = sessionId
				? `conversations/${encodeURIComponent(sessionId)}`
				: `jobs/${encodeURIComponent(jobId ?? '')}`;
			content.push({
				type: 'resource',
				resource: {
					uri: `omp-studio://${response.hostId}/${ownerPath}/previews/${encodeURIComponent(args.previewId)}.html`,
					mimeType: 'text/html',
					text: staticHtml.html
				}
			});
		}
		return { content, structuredContent: metadata };
	}
	const payload = { hostId: response.hostId, ...data };
	const problem = tool.op === 'start' && ['blocked', 'failed'].includes(data.outcome);
	return { content: [textContent(payload)], structuredContent: payload, ...(problem ? { isError: true } : {}) };
}

export async function callTool(name, args, env = process.env, argv = process.argv) {
	const tool = TOOLS.find((candidate) => candidate.name === name);
	const request = args ?? {};
	if (!tool) {
		const error = { code: 'unsupported', message: `Unknown tool ${name}`, outcome: 'none' };
		const payload = { error, hostId: null };
		return { content: [textContent(payload)], structuredContent: payload, isError: true };
	}
	const loaded = loadCredential(credentialPath(argv, env));
	if (!loaded.ok) return toToolResult(tool, loaded, request);
	try {
		const response = await callStudio(loaded.credential, tool.op, request);
		return toToolResult(tool, response, request);
	} catch (error) {
		// Un guasto dell'adapter non deve diventare un errore di protocollo
		// senza codice: il client riceve comunque un esito strutturato.
		const outcome = READ_ONLY_OPS.has(tool.op) ? 'none' : 'unknown';
		return toToolResult(tool, failure('failed', `Adapter error: ${error?.message ?? error}`, outcome), request);
	}
}

export function listTools() {
	return TOOLS.map(({ op: _op, ...tool }) => tool);
}

/* --------------------------------------------------------------- stdio */

function send(message) {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleMessage(message) {
	// JSON valido ma non un oggetto (null, numero, stringa, array): non deve
	// far cadere l'adapter, il client aspetta un errore JSON-RPC.
	if (!message || typeof message !== 'object' || Array.isArray(message)) {
		send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
		return;
	}
	const { id, method, params } = message;
	const isRequest = id !== undefined && id !== null;
	if (typeof method !== 'string') {
		if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: missing method' } });
		return;
	}
	try {
		switch (method) {
			case 'initialize': {
				const asked = params?.protocolVersion;
				const protocolVersion = PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0];
				return isRequest
					? send({
							jsonrpc: '2.0',
							id,
							result: {
								protocolVersion,
								capabilities: { tools: { listChanged: false } },
								serverInfo: SERVER_INFO,
								instructions:
									'Tools to hand development work to OMP Studio on this computer and follow it to the end. When the user starts work with you, you stay their only interface: relay every question of the coding agent to them here and bring back their answer with studio_answer_question. Find the project with studio_search_projects (open or create it if needed; if two share a name, compare location and ask), queue with studio_enqueue_job, start with studio_start_job, then poll studio_get_job (no push) until final. Always pass explicit ids, never the project in front; save jobId, idempotencyKey and cursor. Report questions, results, quotaAlert and rendered previews (studio_get_preview_snapshot returns the image). If control.owner becomes user, the user took over in Studio: say so and stop acting on that conversation; call studio_take_control only when they ask you to resume it. For work the user started in Studio use studio_list_conversations. To cite Studio objects in a prompt use `@ref:<kind>:<locator>` tokens (e.g. `@ref:task:<jobId>`); they need the read permission and never execute anything.'
							}
						})
					: undefined;
			}
			case 'ping':
				return isRequest ? send({ jsonrpc: '2.0', id, result: {} }) : undefined;
			case 'tools/list':
				return send({ jsonrpc: '2.0', id, result: { tools: listTools() } });
			case 'tools/call': {
				const result = await callTool(params?.name, params?.arguments ?? {});
				return send({ jsonrpc: '2.0', id, result });
			}
			default:
				if (method?.startsWith('notifications/')) return undefined;
				if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
		}
	} catch (error) {
		if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(error?.message ?? error) } });
	}
}

function main() {
	const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
	// Chiamate ancora aperte: un client che chiude stdin subito dopo la richiesta
	// riceve comunque la risposta, invece di un'azione eseguita in Studio senza esito.
	const pending = new Set();
	lines.on('line', (line) => {
		if (!line.trim()) return;
		let message;
		try {
			message = JSON.parse(line);
		} catch {
			send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
			return;
		}
		const call = handleMessage(message);
		pending.add(call);
		// Un eventuale rifiuto e' gia' gestito dentro handleMessage; qui si
		// toglie solo la chiamata dall'insieme senza lasciare rifiuti orfani.
		const done = () => pending.delete(call);
		void call.then(done, done);
	});
	lines.on('close', () => {
		// Non usare process.exit: troncherebbe le risposte ancora nel buffer
		// di stdout (snapshot PNG o HTML grandi). Con exitCode il processo
		// termina da solo dopo averle consegnate al client.
		void Promise.allSettled([...pending]).then(() => {
			process.exitCode = 0;
		});
	});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
