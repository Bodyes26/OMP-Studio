/**
 * Stato di un lavoro dell'accesso agenti, calcolato dagli stati veri di
 * Studio (R-AGA-13…16): niente registro parallelo, solo una lettura.
 *
 * Il lavoro e' un task della coda nato da una consegna idempotente; dopo
 * l'avvio il task esce dalla coda e resta il suo record di lancio
 * (`TaskSessionOrigin`) con corsia e sessione. Da li' si leggono sessione,
 * richieste aperte e completamento.
 */

import type { TranscriptEntry, ToolEntry, AssistantEntry } from '#lib/agent/session.svelte.ts';
import { editedPaths } from '#lib/agent/turnHeadsUp.ts';
import { questionContext, questionFields, type QuestionSource } from './questions.ts';
import type {
	JobControl,
	JobPreview,
	JobQuestion,
	JobStatus,
	JobUpdate,
	JobView,
	PreviewRenderState
} from './protocol.ts';

export const MAX_SUMMARY_CHARS = 4000;
export const MAX_UPDATE_TEXT_CHARS = 1000;
export const MAX_UPDATES_PER_READ = 50;
export const PREVIEW_TOOL = 'studio_preview';
const MAX_FILES = 100;

/** Task ancora in coda, come lo vede il lavoro. */
export interface JobTaskInput {
	status: string;
	manualStartOnly?: boolean;
	hasSchedule?: boolean;
	createdAt: number;
	title: string;
}

/** Record di lancio (`TaskSessionOrigin`). */
export interface JobOriginInput {
	sessionId: string;
	laneId: string | null;
	laneTitle: string | null;
	branch: string | null;
	launchedAt: number;
	title: string;
}

/** Sessione viva della corsia, solo se e' quella del lavoro. */
export interface JobSessionInput {
	sessionId: string | null;
	isOpen: boolean;
	exited: boolean;
	agentState: string;
	isStreaming: boolean;
	backgroundPending: boolean;
	blockedQuota: boolean;
	/** La sessione ha un Piano in attesa di approvazione in Studio (R-AGA-25). */
	planReview?: boolean;
	entries: readonly TranscriptEntry[];
}

export interface JobPromptInput extends QuestionSource {
	requestId: string;
	message?: string;
	sessionId?: string | null;
}

export interface JobInput {
	hostId: string;
	projectId: string;
	projectName: string;
	jobId: string;
	receiptAt: number | null;
	task: JobTaskInput | null;
	starting: boolean;
	confirmation: { id: string; kind: string; message: string; files?: string[] } | null;
	origin: JobOriginInput | null;
	lane: { laneId: string; title: string; branch: string | null; status: string | null } | null;
	session: JobSessionInput | null;
	prompts: JobPromptInput[];
	completion: { id: string; at: number } | null;
	/** Perche' il dispatcher ha scelto quella destinazione, se registrato. */
	choice?: { reason: string } | null;
	/**
	 * Ultimo esito letto mentre la sessione del lavoro era aperta: quando la
	 * corsia passa a un altro lavoro (la Principale apre una sessione nuova
	 * per ogni task) il lavoro concluso conserva riepilogo e anteprime.
	 */
	retained?: {
		summary: string;
		previews: JobPreview[];
		files?: string[];
		lastProgressAt?: number | null;
		final?: { status: JobStatus; reason: string } | null;
	} | null;
	control?: JobControl;
	/** Cartelle da cui rendere relativi i file modificati. */
	roots?: readonly string[];
	now?: number;
}

/**
 * Solo il turno del lavoro: dal suo prompt fino al prossimo prompt arrivato
 * dopo che il turno si era chiuso. Nella stessa sessione l'utente puo'
 * continuare a scrivere a lavoro concluso: quel seguito non e' del lavoro e
 * non deve renderlo di nuovo «in corso». Un messaggio mandato mentre il
 * turno gira (steer) resta del lavoro.
 */
export function jobTurn<T extends JobSessionInput>(session: T): T & { turnEnded: boolean } {
	const entries = session.entries;
	let prompted = false;
	let closed = false;
	for (let index = 0; index < entries.length; index += 1) {
		const entry = entries[index];
		if (entry.kind === 'user') {
			if (prompted && closed) {
				return {
					...session,
					entries: entries.slice(0, index),
					isStreaming: false,
					agentState: 'idle',
					backgroundPending: false,
					blockedQuota: false,
					turnEnded: true
				};
			}
			prompted = true;
			closed = false;
		} else if (entry.kind === 'assistant') {
			// omp chiude il turno con ogni motivo di stop tranne `toolUse`.
			closed = Boolean(entry.stopReason) && entry.stopReason !== 'toolUse';
		} else if (entry.kind === 'tool') {
			closed = false;
		}
	}
	return { ...session, turnEnded: false };
}

function clip(text: string, max: number): string {
	const trimmed = text.trim();
	return trimmed.length > max ? `${trimmed.slice(0, max - 1)}\u2026` : trimmed;
}

function assistantText(entry: AssistantEntry): string {
	return (entry.blocks ?? [])
		.flatMap((block) => (block.type === 'text' ? [block.text] : []))
		.join('\n')
		.trim();
}

function lastAssistant(entries: readonly TranscriptEntry[]): AssistantEntry | null {
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const entry = entries[index];
		if (entry.kind === 'assistant') return entry;
	}
	return null;
}

function where(projectName: string, laneTitle: string | null): string {
	return laneTitle
		? `OMP Studio → project "${projectName}" → lane "${laneTitle}"`
		: `OMP Studio → project "${projectName}" → task queue`;
}

function recordOf(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Una chiamata `studio_preview` come la registra omp: argomenti ed esito dell'estensione. */
interface PreviewCall {
	previewId: string;
	args: Record<string, unknown>;
	/** Dettagli scritti da `studio-diagram.ts`: `filePath`, `timeout`, `errors`, misure. */
	details: Record<string, unknown> | null;
	running: boolean;
	isError: boolean;
}

/**
 * Le chiamate `studio_preview` di una voce del transcript. Il tool arriva in
 * due forme: chiamata nativa, oppure comando dentro `bash` (omp espone i tool
 * delle estensioni anche come comandi della shell e ne registra l'esito in
 * `details.toolCommands[]`). Si leggono solo i dettagli strutturati che omp
 * scrive per il tool: un file in `proto/` scritto in altro modo non e' un'anteprima.
 */
function previewCalls(entry: ToolEntry): PreviewCall[] {
	if (entry.toolName === PREVIEW_TOOL) {
		return [
			{
				previewId: entry.toolCallId,
				args: entry.args ?? {},
				details: recordOf(entry.result?.details),
				running: entry.running,
				isError: entry.result?.isError === true
			}
		];
	}
	if (entry.toolName !== 'bash' || entry.running) return [];
	const commands = recordOf(entry.result?.details)?.toolCommands;
	if (!Array.isArray(commands)) return [];
	const calls: PreviewCall[] = [];
	commands.forEach((value, index) => {
		const command = recordOf(value);
		if (command?.tool !== PREVIEW_TOOL || command.mode !== 'execute') return;
		calls.push({
			// L'indice nell'elenco dei comandi rende l'id stabile anche con piu' anteprime nello stesso bash.
			previewId: `${entry.toolCallId}:${index}`,
			args: recordOf(command.args) ?? {},
			details: recordOf(command.inner),
			running: false,
			isError: typeof command.exitCode === 'number' && command.exitCode !== 0
		});
	});
	return calls;
}

/** Esito del render di un `studio_preview` dal suo risultato (estensione `studio-diagram.ts`). */
function previewOf(call: PreviewCall, entry: ToolEntry): JobPreview {
	const { args, details } = call;
	const title = typeof args.title === 'string' ? args.title : 'Preview';
	const code = typeof args.code === 'string' ? args.code : '';
	const kind: JobPreview['kind'] = /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code) ? 'svg' : 'html';
	const filePath = typeof details?.filePath === 'string' ? details.filePath : null;
	let render: PreviewRenderState;
	if (call.running) render = 'pending';
	else if (!filePath) render = 'failed';
	else if (details?.timeout === true) render = 'unconfirmed';
	else if (call.isError) render = 'render_errors';
	else render = 'rendered';
	const preview: JobPreview = {
		previewId: call.previewId,
		kind,
		title: clip(title, 200),
		filePath,
		render,
		at: entry.endedAt ?? entry.startedAt
	};
	if (typeof details?.width === 'number') preview.width = details.width;
	if (typeof details?.height === 'number') preview.height = details.height;
	const errors = details?.errors;
	if (Array.isArray(errors)) {
		preview.errors = errors
			.map((error) => (error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)))
			.slice(0, 10)
			.map((message) => clip(message, 300));
	}
	return preview;
}

export function previewsFromEntry(entry: ToolEntry): JobPreview[] {
	return previewCalls(entry).map((call) => previewOf(call, entry));
}

export function previewsOf(entries: readonly TranscriptEntry[]): JobPreview[] {
	const previews: JobPreview[] = [];
	for (const entry of entries) {
		if (entry.kind === 'tool') previews.push(...previewsFromEntry(entry));
	}
	return previews;
}

/** Ultimo istante in cui la sessione ha prodotto qualcosa (R-AGA-31). */
export function lastProgressOf(entries: readonly TranscriptEntry[]): number | null {
	let last: number | null = null;
	for (const entry of entries) {
		const at = entry.kind === 'tool' ? (entry.endedAt ?? entry.startedAt) : entry.kind === 'assistant' ? entry.messageTs : null;
		if (typeof at === 'number' && (last === null || at > last)) last = at;
	}
	return last;
}

/** File toccati dentro il progetto: un percorso fuori dalle radici non esce (R-AGA-22). */
export function filesOf(entries: readonly TranscriptEntry[], roots: readonly string[]): string[] {
	const files = new Set<string>();
	const bases = roots.filter(Boolean).map((root) => `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/`);
	for (const entry of entries) {
		if (entry.kind !== 'tool' || entry.running || entry.result?.isError) continue;
		for (const raw of editedPaths(entry)) {
			const path = raw.replace(/\\/g, '/');
			const base = bases.find((candidate) => path.toLowerCase().startsWith(candidate.toLowerCase()));
			const relative = base ? path.slice(base.length) : path.replace(/^\.\//, '');
			if (!base && (/^(\/|~|[a-z]:|[a-z][a-z\d+.-]*:\/\/)/i.test(path) || relative.split('/').includes('..'))) continue;
			files.add(relative);
			if (files.size >= MAX_FILES) return [...files];
		}
	}
	return [...files];
}

function questionsOf(input: JobInput): JobQuestion[] {
	const sessionId = input.origin?.sessionId ?? null;
	return input.prompts
		.filter((prompt) => !prompt.sessionId || !sessionId || prompt.sessionId === sessionId)
		.map((prompt) => {
			const question: JobQuestion = {
				requestId: prompt.requestId,
				kind: prompt.method === 'confirm' ? 'confirmation' : 'question',
				method: prompt.method,
				title: clip(prompt.title || 'Question', 300),
				answerIn: input.control?.owner === 'you' ? 'client' : 'studio',
				where: where(input.projectName, input.lane?.title ?? input.origin?.laneTitle ?? null),
				fields: questionFields(prompt)
			};
			const context = questionContext(prompt);
			if (context) question.context = context;
			if (prompt.message) question.message = clip(prompt.message, MAX_UPDATE_TEXT_CHARS);
			if (prompt.options.length > 0) question.options = prompt.options.slice(0, 20).map((option) => clip(option, 200));
			return question;
		});
}

interface Derived {
	status: JobStatus;
	reason: string;
	detail?: string;
}

function derive(input: JobInput, questions: JobQuestion[]): Derived {
	const origin = input.origin;
	if (!origin) {
		if (input.confirmation) {
			return { status: 'waiting', reason: 'dispatch_confirmation', detail: input.confirmation.message };
		}
		if (input.task) {
			if (input.task.status === 'dispatching' || input.starting) return { status: 'starting', reason: 'dispatching' };
			if (input.task.hasSchedule) return { status: 'queued', reason: 'scheduled' };
			return { status: 'queued', reason: input.task.manualStartOnly ? 'manual_start' : 'queued' };
		}
		if (input.starting) return { status: 'starting', reason: 'dispatching' };
		return {
			status: 'cancelled',
			reason: 'removed_from_queue',
			detail: 'The task left the queue without starting (deleted in Studio or cancelled).'
		};
	}
	const session = input.session;
	if (!session) {
		if (input.completion) return { status: 'completed', reason: 'completed' };
		if (input.retained?.final) return { ...input.retained.final };
		if (input.lane && input.lane.status && input.lane.status !== 'active') {
			return { status: 'interrupted', reason: 'lane_closed', detail: `Lane is ${input.lane.status}` };
		}
		return {
			status: 'unknown',
			reason: 'session_not_loaded',
			detail: 'The job session is not open in Studio (for example after a restart); open the lane in Studio to read it.'
		};
	}
	if (questions.length > 0) return { status: 'waiting', reason: 'agent_question' };
	if (session.blockedQuota) return { status: 'waiting', reason: 'quota_blocked', detail: 'Provider quota exhausted; decide in Studio.' };
	if (session.agentState === 'attention') {
		if (session.planReview) {
			return {
				status: 'waiting',
				reason: 'plan_review',
				detail: 'The agent proposed a plan: it is approved or refined in Studio, not from here.'
			};
		}
		return { status: 'waiting', reason: 'agent_attention' };
	}
	if (session.isStreaming || session.agentState === 'working' || session.backgroundPending) {
		return { status: 'running', reason: session.backgroundPending ? 'background_work' : 'agent_working' };
	}
	const last = lastAssistant(session.entries);
	if (last?.stopReason === 'aborted') return { status: 'interrupted', reason: 'aborted' };
	if (last?.stopReason === 'error') return { status: 'failed', reason: 'agent_error' };
	if (input.completion) return { status: 'completed', reason: 'completed' };
	if (session.exited || !session.isOpen) {
		return { status: 'interrupted', reason: 'agent_process_closed', detail: 'The agent process of the lane is not running.' };
	}
	if (last && assistantText(last)) return { status: 'completed', reason: 'turn_finished' };
	return { status: 'running', reason: 'session_starting' };
}

const FINAL: ReadonlySet<JobStatus> = new Set(['completed', 'failed', 'interrupted', 'cancelled']);

export function isFinalStatus(status: JobStatus): boolean {
	return FINAL.has(status);
}

export function buildJobView(input: JobInput): JobView {
	const questions = questionsOf(input);
	const derived = derive(input, questions);
	const entries = input.session?.entries ?? [];
	const last = input.session ? lastAssistant(entries) : null;
	const summary = last ? clip(assistantText(last), MAX_SUMMARY_CHARS) : (input.retained?.summary ?? '');
	const laneTitle = input.lane?.title ?? input.origin?.laneTitle ?? null;
	const roots = input.roots ?? [];
	const view: JobView = {
		ref: {
			hostId: input.hostId,
			projectId: input.projectId,
			jobId: input.jobId,
			laneId: input.origin?.laneId ?? null,
			sessionId: input.origin?.sessionId ?? null
		},
		title: input.origin?.title ?? input.task?.title ?? '',
		status: derived.status,
		reason: derived.reason,
		attention: derived.status === 'waiting' || derived.status === 'failed',
		final: FINAL.has(derived.status),
		createdAt: input.task?.createdAt ?? input.receiptAt,
		startedAt: input.origin?.launchedAt ?? null,
		lane: input.lane
			? { ...input.lane }
			: input.origin?.laneId
				? { laneId: input.origin.laneId, title: laneTitle ?? input.origin.laneId, branch: input.origin.branch, status: null }
				: null,
		destination: input.origin?.laneId
			? {
					kind: input.origin.laneId === 'main' ? 'main' : 'worktree',
					laneId: input.origin.laneId,
					branch: input.lane?.branch ?? input.origin.branch,
					reason: input.choice?.reason ?? null
				}
			: null,
		questions,
		confirmation: input.confirmation
			? {
					confirmationId: input.confirmation.id,
					kind: input.confirmation.kind,
					message: input.confirmation.message,
					where: where(input.projectName, null),
					...(input.confirmation.files ? { files: input.confirmation.files } : {})
				}
			: null,
		result:
			derived.status === 'completed' && summary
				? { summary, completedAt: input.completion?.at ?? null }
				: derived.status === 'completed'
					? { summary: '', completedAt: input.completion?.at ?? null }
					: null,
		previews: input.session ? previewsOf(entries) : (input.retained?.previews ?? []),
		transcriptAvailable: Boolean(input.session),
		control: input.control ?? { owner: 'user', changedAt: null, takenByUser: false },
		lastMessage: summary,
		activity: {
			readAt: input.now ?? Date.now(),
			processAlive: Boolean(input.session?.isOpen && !input.session.exited),
			lastProgressAt: input.session ? lastProgressOf(entries) : (input.retained?.lastProgressAt ?? null)
		},
		files: input.session ? filesOf(entries, roots) : (input.retained?.files ?? [])
	};
	if (derived.detail) view.detail = derived.detail;
	return view;
}

/* ------------------------------------------------------------ cursore */

interface CursorState {
	boot: string;
	session: string;
	seq: number;
}

export function encodeCursor(state: CursorState): string {
	const raw = JSON.stringify([1, state.boot, state.session, state.seq]);
	return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor(cursor: unknown): CursorState | null {
	if (typeof cursor !== 'string' || !cursor || cursor.length > 512) return null;
	try {
		const padded = cursor.replace(/-/g, '+').replace(/_/g, '/');
		const parsed: unknown = JSON.parse(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)));
		if (!Array.isArray(parsed) || parsed[0] !== 1) return null;
		const [, boot, session, seq] = parsed;
		if (typeof boot !== 'string' || typeof session !== 'string' || typeof seq !== 'number') return null;
		return { boot, session, seq };
	} catch {
		return null;
	}
}

function toolStatus(entry: ToolEntry): 'running' | 'done' | 'error' {
	if (entry.running) return 'running';
	return entry.result?.isError ? 'error' : 'done';
}

/**
 * Voce del transcript come aggiornamento per il client (R-AGA-15): testo
 * dell'assistente troncato, nome e stato dei tool, anteprime. Mai argomenti
 * o output dei tool, mai ragionamento, mai il prompt dell'utente.
 */
function updateOf(entry: TranscriptEntry): JobUpdate | null {
	if (entry.kind === 'assistant') {
		const text = assistantText(entry);
		if (!text) return null;
		return { seq: entry.id, kind: 'assistant', at: entry.messageTs ?? null, text: clip(text, MAX_UPDATE_TEXT_CHARS) };
	}
	if (entry.kind === 'tool') {
		const tool = entry;
		const previews = previewsFromEntry(tool);
		if (previews.length > 0) {
			return {
				seq: tool.id,
				kind: 'preview',
				at: tool.endedAt ?? tool.startedAt,
				text: previews.map((preview) => `${preview.title}: ${preview.render}`).join('; '),
				previewIds: previews.map((preview) => preview.previewId),
				tool: { name: PREVIEW_TOOL, status: toolStatus(tool) }
			};
		}
		return { seq: tool.id, kind: 'tool', at: tool.endedAt ?? tool.startedAt, tool: { name: tool.toolName, status: toolStatus(tool) } };
	}
	if (entry.kind === 'notice') {
		if (entry.level !== 'error' && entry.level !== 'warning') return null;
		return { seq: entry.id, kind: 'notice', at: null, text: clip(entry.message ?? '', MAX_UPDATE_TEXT_CHARS) };
	}
	return null;
}

export interface UpdatesRead {
	updates: JobUpdate[];
	cursor: string;
	cursorExpired: boolean;
	more: boolean;
}

/**
 * Aggiornamenti dopo il cursore (R-AGA-14). Il cursore vale per un avvio di
 * Studio e una sessione: dopo un riavvio, o se la sessione e' cambiata, e'
 * scaduto e il chiamante usa lo snapshot del lavoro che riceve insieme.
 */
export function readUpdates(
	cursor: unknown,
	bootId: string,
	session: JobSessionInput | null,
	limit = MAX_UPDATES_PER_READ
): UpdatesRead {
	const sessionId = session?.sessionId ?? '';
	const entries = session?.entries ?? [];
	const fresh = (seq: number) => encodeCursor({ boot: bootId, session: sessionId, seq });
	if (cursor === undefined || cursor === null || cursor === '') {
		// Prima lettura: si parte dall'inizio della sessione del lavoro.
		return collect(entries, -1, bootId, sessionId, limit, false);
	}
	// Le sessioni lunghe possono superare il limite di argomenti di Math.max.
	let maxSeq = -1;
	for (const entry of entries) if (entry.id > maxSeq) maxSeq = entry.id;
	const decoded = decodeCursor(cursor);
	const expired =
		!decoded ||
		decoded.boot !== bootId ||
		(decoded.session !== '' && decoded.session !== sessionId) ||
		decoded.seq > maxSeq;
	if (expired) return { updates: [], cursor: fresh(maxSeq), cursorExpired: true, more: false };
	return collect(entries, decoded.seq, bootId, sessionId, limit, false);
}

function collect(
	entries: readonly TranscriptEntry[],
	after: number,
	bootId: string,
	sessionId: string,
	limit: number,
	expired: boolean
): UpdatesRead {
	const updates: JobUpdate[] = [];
	let last = after;
	let more = false;
	for (const entry of entries) {
		if (entry.id <= after) continue;
		// Un tool o un messaggio ancora in corso si rilegge quando ha finito.
		if ((entry.kind === 'tool' && entry.running) || (entry.kind === 'assistant' && entry === entries[entries.length - 1] && !entry.stopReason)) {
			break;
		}
		const update = updateOf(entry);
		if (update) {
			if (updates.length >= limit) {
				more = true;
				break;
			}
			updates.push(update);
		}
		last = entry.id;
	}
	return { updates, cursor: encodeCursor({ boot: bootId, session: sessionId, seq: last }), cursorExpired: expired, more };
}
