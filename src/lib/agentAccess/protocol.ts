/**
 * Contratto fra il socket dell'accesso agenti (Rust, `src-tauri/src/agent_access/`)
 * e la WebView (R-AGA-01…19). Il client esterno non vede questi tipi: vede
 * il JSON descritto in `docs/AGENT-ACCESS.md`, che ne e' la forma pubblica.
 */

/** `manage`: aprire, riaprire, creare e chiudere progetti (R-AGA-21). */
export type AgentScope = 'read' | 'queue' | 'start' | 'present' | 'manage';

/** Client autenticato da Rust: identita', permessi e progetti ammessi. */
export interface AgentPrincipal {
	id: string;
	name: string;
	scopes: AgentScope[];
	projects: string[];
	/** «Tutti i progetti Studio, anche futuri»: `projects` non limita (R-AGA-20). */
	allProjects: boolean;
}

export type AgentOp =
	| 'list_projects'
	| 'list_lanes'
	| 'list_jobs'
	| 'get_job'
	| 'enqueue'
	| 'start'
	| 'abort'
	| 'present_preview'
	| 'preview_snapshot'
	| 'search_projects'
	| 'open_project'
	| 'create_project'
	| 'close_project';

export interface AgentCommandEvent {
	commandId: string;
	op: AgentOp;
	args: Record<string, unknown>;
	client: AgentPrincipal;
	hostId: string;
}

/** Codici che il client riceve dalla WebView, oltre a quelli di Rust. */
export type AgentErrorCode =
	| 'not_found'
	| 'rejected'
	| 'failed'
	| 'unsupported'
	| 'forbidden'
	| 'project_not_allowed'
	| 'invalid_request'
	| 'render_failed'
	| 'conflict'
	| 'studio_unavailable';

export class AgentAccessFailure extends Error {
	readonly code: AgentErrorCode;
	readonly extra: Record<string, unknown>;
	constructor(code: AgentErrorCode, message: string, extra: Record<string, unknown> = {}) {
		super(message);
		this.name = 'AgentAccessFailure';
		this.code = code;
		this.extra = extra;
	}
}

/**
 * Stato del lavoro per il client (R-AGA-13), dagli stati veri di Studio:
 * task in coda o in partenza, sessione della corsia, richieste aperte,
 * completamento registrato.
 */
export type JobStatus =
	| 'queued'
	| 'starting'
	| 'running'
	| 'waiting'
	| 'completed'
	| 'failed'
	| 'interrupted'
	| 'cancelled'
	| 'unknown';

export interface JobRef {
	hostId: string;
	projectId: string;
	/** Id del task di Studio: lo stesso prima e dopo l'avvio. */
	jobId: string;
	laneId: string | null;
	sessionId: string | null;
}

export interface JobQuestion {
	requestId: string;
	kind: 'question' | 'confirmation';
	method?: string;
	title: string;
	message?: string;
	options?: string[];
	/** Dove Maurizio risponde: in V1 sempre in Studio. */
	answerIn: 'studio';
	where: string;
}

export type PreviewRenderState = 'pending' | 'rendered' | 'render_errors' | 'unconfirmed' | 'failed';

export interface JobPreview {
	previewId: string;
	kind: 'html' | 'svg';
	title: string;
	filePath: string | null;
	render: PreviewRenderState;
	width?: number;
	height?: number;
	errors?: string[];
	at?: number;
}

export interface JobUpdate {
	/** Posizione nel transcript della sessione del lavoro. */
	seq: number;
	kind: 'assistant' | 'tool' | 'notice' | 'question' | 'preview';
	at: number | null;
	text?: string;
	/** Anteprime prodotte da questa voce, da passare a «presenta» o «snapshot». */
	previewIds?: string[];
	tool?: { name: string; status: 'running' | 'done' | 'error' };
}

export interface JobView {
	ref: JobRef;
	title: string;
	status: JobStatus;
	/** Motivo leggibile da una macchina (es. `manual_start`, `agent_working`). */
	reason: string;
	detail?: string;
	/** Serve Maurizio: domanda, conferma o blocco. */
	attention: boolean;
	/** Stato finale: il monitor puo' smettere di chiedere. */
	final: boolean;
	createdAt: number | null;
	startedAt: number | null;
	lane: { laneId: string; title: string; branch: string | null; status: string | null } | null;
	/**
	 * Dove e' partito il lavoro e perche': Principale libera, worktree nuovo
	 * perche' un altro agente la occupava, destinazione chiesta. `reason`
	 * e' `null` se la scelta non e' stata vista da questo avvio di Studio.
	 */
	destination: {
		kind: 'main' | 'worktree';
		laneId: string;
		branch: string | null;
		reason: string | null;
	} | null;
	questions: JobQuestion[];
	confirmation: { confirmationId: string; kind: string; message: string; where: string } | null;
	result: { summary: string; completedAt: number | null } | null;
	previews: JobPreview[];
	/** Le anteprime e gli aggiornamenti si leggono solo con la sessione aperta in Studio. */
	transcriptAvailable: boolean;
}
