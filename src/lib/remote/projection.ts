/**
 * Proiezione pura dello stato di Studio in HostState ($remote-protocol, Gate R44).
 *
 * Mappa le strutture interne di Studio (progetti, corsie, sessioni, richieste di
 * attenzione, task e quote) nel contratto condiviso con relay e PWA.
 * Modulo puro: nessun effetto collaterale o chiamata a store reattivi.
 */

import type {
	HostState,
	RemoteProject,
	RemoteLane,
	RemoteAgent,
	RemoteAttention,
	RemoteAskQuestion,
	RemoteChatLine,
	RemoteTask,
	RemoteTaskSchedule,
	RemoteTaskStatus,
	RemoteQuota,
	RemoteQuotaProvider,
	RemoteQuotaWindow,
	RemoteAgentState,
	RemoteTheme,
	RemoteSessionSnapshot,
	RemoteDispatchConfirmation
} from '$remote-protocol';
import { REMOTE_ATTENTION_MAX_BYTES, REMOTE_FRAME_TOO_LARGE } from '$remote-protocol';
import { resolveActiveRole } from '#lib/stores/modelSettingsHelpers.ts';
import { taskLabel } from '#lib/stores/taskTitle.ts';
import type { AttentionRequest, CompanionProjectRuntime } from '#lib/stores/companion.svelte.ts';
import type { StudioTask } from '#lib/stores/tasks.svelte.ts';
import type { QuotaReport, QuotaLimit } from '#lib/stores/quota.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { isAskFormDraft, type AskFormRequest, type FormBlock } from '#lib/agent/askForm.ts';
import type { LaneStateSummary } from '#lib/backend/host.ts';
import type { LaneStatus } from '#lib/types/lanes.ts';

/** Il relay conta i byte, non le unita' UTF-16. */
const utf8 = new TextEncoder();

export interface ProjectInput {
	id: string;
	name: string;
	canonicalProjectPath?: string | null;
	hue?: number;
	autoDispatch?: boolean;
	/**
	 * Chiave di fusione delle copie (R-REM-17): la calcola chi chiama con
	 * `repositoryIdentityOf` + `publishedProjectIdentity`, la stessa regola
	 * della barra. `null`/assente = la copia resta un progetto a se'.
	 */
	identity?: string | null;
	/** Ultimo uso di questa copia, epoch ms (F18); `Project.lastOpened` in Studio. */
	lastUsedAt?: number | null;
}

export interface LaneInput {
	projectId: string;
	laneId: string;
	title?: string;
	surface?: 'gui' | 'terminal';
	kind?: 'main' | 'worktree' | 'lab' | 'git';
	/** Lo store conserva anche le corsie finite: il telefono vede solo le aperte (R-REM-40). */
	status?: LaneStatus;
	agentState?: RemoteAgentState | string;
}

/** Una corsia letta dall'host prima del filtro: qui arrivano sessione e record. */
export interface LaneStateInput {
	projectId: string;
	laneId: string;
	agentState?: string | null;
	attention?: boolean;
	headsUp?: string | null;
	turn?: number | null;
}

const SUMMARY_AGENT_STATES: Record<string, true> = {
	idle: true,
	working: true,
	attention: true,
	finished: true,
	unknown: true
};

/**
 * Riepilogo per corsia dello snapshot desktop (F9, R-MI-06): solo le corsie
 * che hanno qualcosa da mostrare. Una corsia ferma e senza frase non serve al
 * viewer e allarga lo snapshot per niente; una con un heads-up si' anche se
 * non sta lavorando, perche' la frase e' il motivo stesso del riepilogo.
 */
export function buildLaneStates(rows: readonly LaneStateInput[]): LaneStateSummary[] {
	const out = new Map<string, LaneStateSummary>();
	for (const row of rows) {
		if (!row.projectId || !row.laneId) continue;
		const agentState = (SUMMARY_AGENT_STATES[row.agentState ?? '']
			? row.agentState
			: 'unknown') as LaneStateSummary['agentState'];
		const attention = Boolean(row.attention) || agentState === 'attention';
		const headsUp = row.headsUp?.trim() || null;
		const worth = attention || headsUp !== null || agentState === 'working' || agentState === 'finished';
		if (!worth) continue;
		out.set(`${row.projectId}\n${row.laneId}`, {
			projectId: row.projectId,
			laneId: row.laneId,
			agentState,
			attention,
			headsUp,
			turn: row.turn ?? null
		});
	}
	return [...out.values()];
}

export interface SessionInput {
	isOpen?: boolean;
	exited?: boolean;
	backgroundPending?: boolean;
	agentState?: string;
	surface?: 'gui' | 'terminal' | null;
	model?: { provider?: string; id?: string; name?: string } | null;
	activityLine?: { text: string; at: number; kind: 'intent' | 'assistant' } | null;
	activity?: { text: string; at: number; kind: 'intent' | 'assistant' } | null;
	headsUp?: { text: string } | string | null;
	thinkingLevel?: string | null;
	lastPickedRole?: string | null;
	role?: string | null;
	context?: RemoteAgent['context'];
	session?: RemoteSessionSnapshot | null;
}
export interface ScheduleTargetOutput {
	dueAt?: number;
	provider?: string;
}

export interface BuildHostStateInput {
	projects: ProjectInput[];
	activeProjectId?: string | null;
	lanes?: LaneInput[];
	lanesForProject?: (projectId: string) => LaneInput[];
	sessions?:
		| Map<string, SessionInput>
		| ((projectId: string, laneId: string) => SessionInput | undefined);
	runtimes?: CompanionProjectRuntime[];
	attentionRequests?: AttentionRequest[];
	tasks?: StudioTask[];
	tasksForProject?: (project: ProjectInput) => StudioTask[];
	resolveScheduleTarget?: (task: StudioTask) => ScheduleTargetOutput | undefined;
	scheduleTargets?: Map<string, ScheduleTargetOutput>;
	candidateTaskIdForProject?: (projectId: string) => string | null | undefined;
	nextCandidateTaskIds?: Set<string> | Map<string, string>;
	quotaReports?: QuotaReport[];
	quotaFetchedAt?: number | null;
	theme?: RemoteTheme | null;
	/** Id di questa macchina nel collegamento fra computer (`LinkStatus.machineId`). */
	linkMachineId?: string | null;
	/**
	 * Id delle macchine collegate a questa (`LinkStatus.peers`). La PWA propone
	 * una macchina per i lavori solo se ogni copia del progetto le pubblica e
	 * si elencano a vicenda (RV-R6): due macchine abbinate allo stesso relay ma
	 * non collegate fra loro non possono scambiarsi un lavoro.
	 */
	linkPeerIds?: string[];
	/** R-REM-38: inattività dell'utente al computer (secondi), per il relay. */
	activity?: { idleSeconds: number | null };
	rolesMap?: Readonly<Record<string, string>>;
	knownSelectors?: ReadonlySet<string>;
	dispatchConfirmationsForProject?: (projectId: string) => RemoteDispatchConfirmation[] | undefined;
}
export function mapAgentState(session?: SessionInput | null): RemoteAgentState {
	if (!session || session.isOpen === false || session.exited === true) {
		return 'offline';
	}
	if (session.backgroundPending) {
		return 'background';
	}
	switch (session.agentState) {
		case 'attention':
			return 'attention';
		case 'working':
			return 'working';
		case 'idle':
			return 'idle';
		case 'error':
			return 'error';
		case 'offline':
			return 'offline';
		default:
			return 'idle';
	}
}

function resolveSession(
	inputSessions: BuildHostStateInput['sessions'],
	projectId: string,
	laneId: string
): SessionInput | undefined {
	if (!inputSessions) return undefined;
	if (typeof inputSessions === 'function') {
		return inputSessions(projectId, laneId);
	}
	return inputSessions.get(`${projectId}:${laneId}`);
}

function resolveLanes(input: BuildHostStateInput, projectId: string): LaneInput[] {
	const lanes = input.lanesForProject
		? input.lanesForProject(projectId)
		: (input.lanes ?? []).filter((lane) => lane.projectId === projectId);
	return lanes.filter((lane) => lane.status !== 'archived' && lane.status !== 'closed');
}

function activityFromSession(session: SessionInput | undefined) {
	const activity = session?.activityLine ?? session?.activity;
	return activity ? { text: activity.text, at: activity.at, kind: activity.kind } : null;
}

function headsUpFromSession(session: SessionInput | undefined): string | null {
	if (!session?.headsUp) return null;
	return typeof session.headsUp === 'string' ? session.headsUp : session.headsUp.text;
}

function mapLanes(
	project: ProjectInput,
	lanes: LaneInput[],
	inputSessions: BuildHostStateInput['sessions'],
	runtime?: CompanionProjectRuntime,
	rolesMap?: Readonly<Record<string, string>>,
	knownSelectors?: ReadonlySet<string>
): RemoteLane[] {
	// Assicura che esista almeno la corsia principale
	const hasMain = lanes.some((l) => l.laneId === 'main');
	const allLanes: LaneInput[] = hasMain
		? [...lanes]
		: [{ projectId: project.id, laneId: 'main', kind: 'main', title: m.companion_lane_main() }, ...lanes];

	// Ordina mettendo la Principale per prima
	allLanes.sort((a, b) => {
		if (a.laneId === 'main') return -1;
		if (b.laneId === 'main') return 1;
		return 0;
	});

	return allLanes.map((lane): RemoteLane => {
		const isMain = lane.laneId === 'main';
		const id = isMain ? 'main' : lane.laneId;
		const kind: 'main' | 'worktree' | 'lab' = isMain
			? 'main'
			: lane.kind === 'lab'
				? 'lab'
				: 'worktree';
		const title = isMain
			? lane.title || m.companion_lane_main()
			: lane.title || lane.laneId;

		const session = resolveSession(inputSessions, project.id, lane.laneId);
		let agentState = mapAgentState(session);
		// Se non c'e' una sessione GUI ma la corsia e' su terminale, usa lo stato runtime terminale
		if (agentState === 'offline' && lane.surface === 'terminal' && lane.agentState && lane.agentState !== 'unknown') {
			agentState = mapAgentState({
				isOpen: lane.agentState !== 'offline',
				agentState: lane.agentState,
				surface: 'terminal'
			});
		}
		// Provider, modello, attivita' e headsUp
		let provider: string | null = null;
		let modelId: string | null = null;
		let modelLabel: string | null = null;
		let activity: { text: string; at: number; kind: 'intent' | 'assistant' } | null = null;
		let headsUp: string | null = null;

		if (isMain) {
			provider = runtime?.provider ?? session?.model?.provider ?? null;
			modelId = runtime?.modelId ?? session?.model?.id ?? null;
			modelLabel = runtime?.modelLabel ?? session?.model?.name ?? null;
			if (runtime?.activity) {
				activity = {
					text: runtime.activity.text,
					at: runtime.activity.at,
					kind: runtime.activity.kind
				};
			} else {
				activity = activityFromSession(session);
			}
			headsUp = runtime?.headsUp || headsUpFromSession(session);
		} else {
			provider = session?.model?.provider ?? null;
			modelId = session?.model?.id ?? null;
			modelLabel = session?.model?.name ?? session?.model?.id ?? null;
			activity = activityFromSession(session);
			headsUp = headsUpFromSession(session);
		}

		const surface = lane.surface ?? (session?.surface ?? null);
		const isTerminal = surface === 'terminal';
		let role: string | null = null;
		let thinkingLevel: string | null = null;

		if (!isTerminal) {
			if (session?.role !== undefined) {
				role = session.role;
			} else if (rolesMap) {
				const effectiveModel =
					session?.model ??
					(modelId ? { provider: provider ?? undefined, id: modelId } : null);
				role = resolveActiveRole(
					rolesMap,
					effectiveModel,
					session?.thinkingLevel,
					session?.lastPickedRole,
					knownSelectors
				);
			}
			thinkingLevel = session?.thinkingLevel ?? null;
		}

		const agent: RemoteAgent = {
			state: agentState,
			surface,
			provider,
			modelId,
			modelLabel,
			activity,
			headsUp,
			role,
			thinkingLevel,
			context: isTerminal ? null : session?.context ?? null
		};
		return {
			id,
			title,
			kind,
			agent,
			...(session && 'session' in session ? { session: session.session } : {})
		};
	});
}

function sanitizeFormProjection(form: AskFormRequest | null | undefined): AskFormRequest | null {
	if (!form || !form.form || !Array.isArray(form.form.sections)) return null;
	const sanitizeBlocks = (blocks: FormBlock[]) => blocks.map((block) => {
		if (block.kind === 'image') {
			const isSafeData = /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(block.src);
			return {
				...block,
				src: isSafeData ? block.src : ''
			};
		}
		return block;
	});
	const safeSections = form.form.sections.map((section) => ({
		title: section.title,
		blocks: sanitizeBlocks(section.blocks)
	}));
	const safeCards = Array.isArray(form.form.cards)
		? form.form.cards.map((card) => ({ ...card, blocks: sanitizeBlocks(card.blocks) }))
		: form.form.cards;

	return {
		version: 1,
		toolCallId: form.toolCallId,
		title: form.title,
		html: '', // I client remoti rendono il modello semantico parsed; svuotare il raw HTML evita di duplicare pesanti data URI nel frame
		form: {
			...form.form,
			sections: safeSections,
			...(safeCards !== undefined ? { cards: safeCards } : {})
		},
		defaults: form.defaults,
		draft: form.draft,
		error: form.error,
		...(form.current ? { current: form.current } : {}),
		...(form.recommended ? { recommended: form.recommended } : {})
	};
}

function mapAttention(requests: AttentionRequest[], projectId: string): RemoteAttention[] {
	const projectRequests = requests.filter((r) => r.projectId === projectId);
	return projectRequests.map((req): RemoteAttention => {
		const pending = req.pendingUi;
		let method: 'ask' | 'select' | 'confirm' | 'input' | 'editor' | 'form' = 'select';
		if (pending.method) {
			method = pending.method;
		} else if (pending.blockedQuota) {
			method = 'confirm';
		} else if (pending.form) {
			method = 'form';
		} else if (Array.isArray(pending.questions) && pending.questions.length > 0) {
			method = 'ask';
		}

		const options = Array.isArray(pending.options)
			? pending.options.map((label, idx) => ({
					label: String(label),
					description: pending.optionDetails?.[idx]?.description ?? null
				}))
			: [];

		const questions: RemoteAskQuestion[] = Array.isArray(pending.questions)
			? pending.questions.map((q: unknown) => {
					const obj = q && typeof q === 'object' ? (q as Record<string, unknown>) : {};
					const rawOptions = Array.isArray(obj.options) ? obj.options : [];
					return {
						id: String(obj.id ?? ''),
						question: String(obj.question ?? ''),
						header: typeof obj.header === 'string' ? obj.header : null,
						options: rawOptions.map((opt: unknown) => {
							if (typeof opt === 'string') return { label: opt, description: null };
							const optObj = opt && typeof opt === 'object' ? (opt as Record<string, unknown>) : {};
							return {
								label: String(optObj.label ?? ''),
								description: typeof optObj.description === 'string' ? optObj.description : null
							};
						}),
						multi: Boolean(obj.multi),
						recommended: typeof obj.recommended === 'number' ? obj.recommended : null
					};
				})
			: [];

		const quotaBlocked = pending.blockedQuota
			? {
					reason:
						pending.blockedQuota.reasonKind === 'provider_error'
							? ('provider_error' as const)
							: ('quota_exhausted' as const),
					provider: pending.blockedQuota.failedProvider ?? null,
					modelId: pending.blockedQuota.failedModelId ?? null
				}
			: null;

		const recentMessages: RemoteChatLine[] = Array.isArray(req.recentMessages)
			? req.recentMessages.map((line) => ({
					role: line.role,
					text: line.text,
					timestamp: typeof line.timestamp === 'number' ? line.timestamp : null
				}))
			: [];

		const formProj = sanitizeFormProjection(pending.form);
		const draftProj = pending.formDraft && isAskFormDraft(pending.formDraft) ? pending.formDraft : null;
		// Il tetto vale per il modello e per la bozza, anche se le immagini
		// stanno solo in form.draft: azzerare la bozza separata lascerebbe
		// partire uno stato che il relay scarta per intero.
		const estimatedBytes =
			(formProj ? utf8.encode(JSON.stringify(formProj)).length : 0) +
			(draftProj ? utf8.encode(JSON.stringify(draftProj)).length : 0);
		const overFrame = (formProj !== null || draftProj !== null) && estimatedBytes > REMOTE_ATTENTION_MAX_BYTES;
		return {
			requestId: pending.requestId,
			laneId: req.laneId ?? null,
			laneTitle: req.laneTitle ?? null,
			method,
			title: pending.title ?? '',
			message: pending.message ?? null,
			options,
			placeholder: pending.placeholder ?? null,
			prefill: pending.prefill ?? null,
			questions,
			deadline: typeof pending.deadline === 'number' ? pending.deadline : null,
			quotaBlocked,
			recentMessages,
			form: overFrame ? null : formProj,
			formDraft: overFrame ? null : draftProj,
			frameError: overFrame ? REMOTE_FRAME_TOO_LARGE : null
		};
	});
}

export function tasksOfProject(
	tasks: readonly StudioTask[],
	project: Pick<ProjectInput, 'id' | 'canonicalProjectPath'>
): StudioTask[] {
	const norm = (project.canonicalProjectPath ?? '').replace(/\\/g, '/').toLowerCase();
	return tasks.filter((t) => {
		const tNorm = (t.projectPath ?? '').replace(/\\/g, '/').toLowerCase();
		return tNorm === norm || t.projectPath === project.id;
	});
}

function resolveTasks(input: BuildHostStateInput, project: ProjectInput): StudioTask[] {
	if (input.tasksForProject) {
		return input.tasksForProject(project);
	}
	return input.tasks ? tasksOfProject(input.tasks, project) : [];
}

function resolveNextCandidateTaskId(
	input: BuildHostStateInput,
	projectId: string
): string | null {
	if (input.candidateTaskIdForProject) {
		return input.candidateTaskIdForProject(projectId) ?? null;
	}
	if (input.nextCandidateTaskIds instanceof Set) {
		// Non indicizzato per progetto, ma potremmo cercarlo
		return null;
	}
	if (input.nextCandidateTaskIds instanceof Map) {
		return input.nextCandidateTaskIds.get(projectId) ?? null;
	}
	return null;
}


function mapTasks(
	projectTasks: StudioTask[],
	input: BuildHostStateInput,
	projectId: string
): RemoteTask[] {
	// Filtra solo task attivi: queued, dispatching, in_progress
	const activeTasks = projectTasks.filter(
		(t) => t.status === 'queued' || t.status === 'dispatching' || t.status === 'in_progress'
	);

	// Ordina per coda
	activeTasks.sort(
		(a, b) => a.position - b.position || (a.createdAt ?? 0) - (b.createdAt ?? 0)
	);

	const nextCandidateTaskId = resolveNextCandidateTaskId(input, projectId);

	return activeTasks.map((t): RemoteTask => {
		const rawTitle = taskLabel(t) || '';
		const prompt = t.prompt.length > 4000 ? t.prompt.slice(0, 4000) : t.prompt;
		const status = t.status as RemoteTaskStatus;
		const resume = Boolean(t.resume);
		const next = nextCandidateTaskId
			? t.id === nextCandidateTaskId
			: input.nextCandidateTaskIds instanceof Set
				? input.nextCandidateTaskIds.has(t.id)
				: false;

		// Macchina scelta per il lavoro (R-REM-19). In Studio il valore e'
		// `local` per questa macchina: sul canale conta l'id del collegamento,
		// che e' quello che la PWA confronta con `HostState.linkMachineId`.
		// `null` = parte dove e' acceso l'auto-avvio, come nella coda di Studio.
		const chosenMachine = t.machineId?.trim();
		const machineId = chosenMachine
			? chosenMachine === 'local'
				? input.linkMachineId?.trim() || null
				: chosenMachine
			: null;

		let schedule: RemoteTaskSchedule | null = null;
		if (t.schedule) {
			const target = input.resolveScheduleTarget
				? input.resolveScheduleTarget(t)
				: input.scheduleTargets?.get(t.id);

			schedule = {
				kind: t.schedule.kind,
				provider: target?.provider ?? t.schedule.provider ?? null,
				notBefore: target?.dueAt ?? t.schedule.notBefore ?? null,
				missed: Boolean(t.schedule.missed)
			};
		}

		return {
			id: t.id,
			title: rawTitle,
			prompt,
			status,
			position: t.position,
			schedule,
			resume,
			next,
			role: t.options?.role ?? null,
			modelSelector: t.options?.modelSelector ?? null,
			thinkingLevel: t.options?.thinkingLevel ?? null,
			directives: (t.options?.directives || []).map((d) => ({ id: d.id, name: d.name })),
			imageCount: t.images?.length ?? 0,
			machineId,
			// Orologio della coda replicata: la PWA tiene la copia piu' recente.
			updatedAt: t.updatedAt
		};
	});
}

function usedFractionOf(limit: QuotaLimit): number | null {
	if (typeof limit.amount?.usedFraction === 'number' && Number.isFinite(limit.amount.usedFraction)) {
		return Math.max(0, Math.min(1, limit.amount.usedFraction));
	}
	if (
		typeof limit.amount?.remainingFraction === 'number' &&
		Number.isFinite(limit.amount.remainingFraction)
	) {
		return Math.max(0, Math.min(1, 1 - limit.amount.remainingFraction));
	}
	return null;
}

function mapQuotaLimit(limit: QuotaLimit): RemoteQuotaWindow {
	const usedFraction = usedFractionOf(limit);
	const resetsAt = limit.window?.resetsAt ?? limit.resetsAt ?? null;

	return {
		id: limit.id,
		label: limit.label || limit.id,
		usedFraction,
		resetsAt
	};
}

function mapQuota(reports?: QuotaReport[], fetchedAt?: number | null): RemoteQuota | null {
	if (!reports || reports.length === 0) return null;

	const providers: RemoteQuotaProvider[] = reports.map((report) => {
		const windows = (report.limits || []).map(mapQuotaLimit);
		let status: 'ok' | 'warning' | 'exhausted' | 'unknown' = 'unknown';

		if (windows.length > 0) {
			const hasExhausted = (report.limits || []).some((l) => {
				if (l.status === 'exhausted') return true;
				const used = usedFractionOf(l);
				return used !== null && used >= 0.999;
			});

			if (hasExhausted) {
				status = 'exhausted';
			} else {
				const hasWarning = (report.limits || []).some((l) => {
					if (l.status === 'warning') return true;
					const used = usedFractionOf(l);
					return used !== null && used >= 0.7;
				});
				status = hasWarning ? 'warning' : 'ok';
			}
		}

		const meta = report.metadata;
		const account =
			[meta?.email, meta?.orgName, meta?.accountId, (meta as Record<string, unknown>)?.account].find(
				(value): value is string => typeof value === 'string' && value.trim() !== ''
			) ?? null;

		return {
			provider: report.provider,
			account,
			status,
			windows
		};
	});

	return {
		fetchedAt: typeof fetchedAt === 'number' ? fetchedAt : null,
		providers
	};
}

/** Un solo progetto: la proiezione viva lo ricostruisce solo quando cambia (PERF-021). */
export function buildRemoteProject(input: Omit<BuildHostStateInput, 'projects'>, p: ProjectInput): RemoteProject {
	const runtime = input.runtimes?.find((r) => r.projectId === p.id);
	const full = input as BuildHostStateInput;
	const remoteLanes = mapLanes(
		p,
		resolveLanes(full, p.id),
		input.sessions,
		runtime,
		input.rolesMap,
		input.knownSelectors
	);
	const attention = mapAttention(input.attentionRequests || [], p.id);
	const tasks = mapTasks(resolveTasks(full, p), full, p.id);

	return {
		id: p.id,
		name: p.name,
		path: p.canonicalProjectPath ?? null,
		hue: typeof p.hue === 'number' ? p.hue : 0,
		active: Boolean(input.activeProjectId && p.id === input.activeProjectId),
		lanes: remoteLanes,
		attention,
		tasks,
		autoDispatch: Boolean(p.autoDispatch),
		canRunTask: runtime?.canRunTask ?? false,
		runBlockReason: runtime?.runBlockReason ?? null,
		dispatchConfirmations: input.dispatchConfirmationsForProject?.(p.id),
		// Chiave di fusione e ultimo uso (R-REM-17, R-REM-18): la PWA unisce
		// le copie con la stessa chiave e propone quella usata per ultima.
		identity: p.identity ?? null,
		lastUsedAt: typeof p.lastUsedAt === 'number' ? p.lastUsedAt : null
	};
}

/** I campi di macchina di HostState, senza i progetti. */
export function buildHostHeader(input: Omit<BuildHostStateInput, 'projects'>): Omit<HostState, 'projects'> {
	return {
		quota: mapQuota(input.quotaReports, input.quotaFetchedAt),
		theme: input.theme ?? null,
		// Id di questa macchina nel collegamento fra computer (R-REM-19): senza,
		// la PWA non sa a chi attribuire i lavori e non disegna il glifo.
		linkMachineId: input.linkMachineId ?? null,
		// Macchine collegate a questa (RV-R6): la PWA le confronta fra le copie
		// prima di proporre una scelta di macchina. Sempre presente, anche
		// vuoto: la PWA distingue «nessun peer» da «host vecchio, campo assente».
		linkPeerIds: input.linkPeerIds ?? [],
		...(input.activity ? { activity: input.activity } : {})
	};
}

/**
 * Lo stesso testo di `JSON.stringify(HostState)`, riusando i progetti gia'
 * serializzati: i non cambiati non si rileggono.
 */
export function joinHostStateJson(projectJsons: readonly string[], headerJson: string): string {
	return `{"projects":[${projectJsons.join(',')}],${headerJson.slice(1)}`;
}

/**
 * Costruisce l'istantanea pura HostState per il relay da tutti i dati disponibili.
 */
export function buildHostState(input: BuildHostStateInput): HostState {
	return {
		projects: input.projects.map((p) => buildRemoteProject(input, p)),
		...buildHostHeader(input)
	};
}
