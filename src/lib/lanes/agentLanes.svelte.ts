// Servizio delle corsie guidate dall'agente (tool `corsia_*`).
//
// Riceve le richieste del bridge loopback (`lane-bridge://request`, una per
// verbo) e le esegue riusando i flussi della GUI: creazione e spedizione del
// task nella corsia (+page.svelte, registrato come host), integrazione
// (`laneLanding`), chiusura ed eliminazione (`laneLifecycle`), Laboratorio
// (`labApi`). Ogni richiesta riceve SEMPRE una risposta con
// `lane_bridge_respond`, tranne `proponi`, che resta aperta finche' l'utente
// non clicca una delle due scelte sulla card in chat.
//
// Decisioni (DECISIONS.md, Gate R43):
// - l'agente non tocca mai git: nessun percorso di worktree o comando nei testi;
// - integrazione pulita automatica; con conflitti la corsia passa all'utente
//   (revisione aperta), l'agente non risolve nulla;
// - `corsia_avvia` accetta un ramo esistente e parte subito: nessuna coda e
//   nessun limite di agenti simultanei (RAM-002, RAM-018);
// - scartare lavoro mai integrato chiede sempre conferma nella finestra della GUI.

import { untrack } from 'svelte';
import { invoke } from '#lib/backend/ipc.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { provenance, projectGroup } from '#lib/stores/projectMachines.svelte.ts';
import { taskStore } from '#lib/stores/tasks.svelte.ts';
import { modelSettingsStore, STANDARD_ROLES } from '#lib/stores/modelSettings.svelte.ts';
import { roleConfigFromSelector } from '#lib/components/taskRoleConfig.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { applyRoleToSession } from '#lib/agent/laneRole.ts';
import type { PlanReviewActionOutcome } from '#lib/agent/planController.svelte.ts';
import { laneOrchestrator } from './laneOrchestrator.svelte';
import { laneLanding, type LandCaller } from './laneLanding.svelte';
import { closeLane, deleteWorktreeLane, inspectUnintegratedWork } from './laneLifecycle';
import { fetchWorktreeBranches } from './branchFilter';
import { labApiFor } from '#lib/lab/api.ts';
import { labLaneFor } from './laneActions';
import type { LabIndexEntry } from '#lib/lab/types.ts';
import { peekLabRuntime } from '#lib/lab/runtime.svelte.ts';
import {
	MAIN_LANE_ID,
	type AgentLane,
	type LaneId,
	type ProjectId
} from '#lib/types/lanes.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	buildLabHandoffPackage,
	callerIsMain,
	classifyAgentLane,
	computeDiffstat,
	describeLaneChoices,
	formatDiffstat,
	formatStatoText,
	listPaths,
	parseCorsiaVerbo,
	planBranchStart,
	proposalAgentText,
	resolveLaneRef,
	verboAllowedForCaller,
	type AgentLaneRow,
	type BranchLaneCandidate,
	type CorsiaVerbo,
	type Diffstat,
	type LaneStartProvenance,
	type ProposalChoice
} from './agentLaneRoutes';

/** Evento `lane-bridge://request` emesso da `lane_bridge.rs`. */
export interface CorsieBridgePayload {
	requestId: string;
	/** Assente solo se il frontend parla con un backend precedente al router. */
	route?: string;
	ownerKind: 'agent' | 'terminal';
	ownerId: number;
	projectId: string | null;
	callerLaneId: string | null;
	cwd: string;
	laneId: string | null;
	message: string;
	body?: Record<string, unknown>;
}

interface BridgeResponse {
	ok: boolean;
	text: string;
	details?: Record<string, unknown>;
}

/** Esito della spedizione di un task in una corsia nuova (host: +page.svelte). */
export type AgentLaneDispatchOutcome =
	| { kind: 'started'; lane: LaneRecord }
	| { kind: 'awaiting-consent'; confirmationId?: string }
	| { kind: 'failed'; message: string };

/**
 * La spedizione vive in +page.svelte (dialoghi, stato del terminale, errori
 * per corsia): la pagina la registra qui all'avvio, cosi' l'agente passa per
 * esattamente lo stesso percorso del click con `Shift`.
 */
export interface AgentLaneHost {
	dispatchTaskInNewLane(
		project: Project,
		taskId: string,
		options: { follow?: boolean }
	): Promise<AgentLaneDispatchOutcome>;
}

export interface PendingLaneProposal {
	/** Chiave della card: `toolCallId` della chiamata, o `requestId` se manca. */
	key: string;
	requestId: string;
	projectId: string;
	motivo: string;
	obiettivo: string | null;
	createdAt: number;
	resolving: boolean;
}

export interface ResolvedLaneProposal {
	key: string;
	choice: ProposalChoice;
	laneId?: string;
	laneTitle?: string;
	error?: string;
}

export type PlanReviewMode = 'compact' | 'keep';

/** Revisione del brief di un prototipo Lab mostrata nella chat della Principale. */
export interface PendingPlanReview {
	/** Chiave della card: `toolCallId` della chiamata, o `requestId` se manca. */
	key: string;
	requestId: string;
	projectId: string;
	laneId: string;
	laneTitle: string;
	prototypeId: string | null;
	/** Id della richiesta `editor` di omp: distingue una revisione nuova da quella gia' decisa. */
	planRequestId: string;
	title: string;
	planFilePath: string;
	/** Testo del brief mostrato all'utente: l'approvazione passa dalla sua lettura. */
	content: string;
	createdAt: number;
	resolving: boolean;
}

export type PlanReviewChoice =
	| { action: 'approve'; mode: PlanReviewMode }
	| { action: 'refine'; feedback: string }
	| { action: 'cancel' };

export interface ResolvedPlanReview {
	key: string;
	action: 'approve' | 'refine' | 'cancel';
	ok: boolean;
	mode?: PlanReviewMode;
	savedPath?: string | null;
	error?: string;
	warning?: string;
}

/** Richiesta in attesa di un clic che nessuna card della chat sta mostrando. */
export type LooseLaneRequest =
	| { kind: 'proposal'; key: string; createdAt: number; proposal: PendingLaneProposal }
	| { kind: 'review'; key: string; createdAt: number; review: PendingPlanReview };

/** Richiesta alla GUI di aprire un dialogo esistente su una corsia. */
export interface LaneUiRequest {
	projectId: string;
	laneId: string;
	nonce: number;
}

function text(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
		return (error as { message: string }).message;
	}
	return String(error);
}

interface ReviewInspection {
	files: Array<{ path: string; additions: number; deletions: number }>;
	targetBranch: string;
	hasUnresolvedConflicts: boolean;
}

class AgentLaneService {
	/** Proposte in attesa del clic, per chiave della card. */
	proposals = $state<Record<string, PendingLaneProposal>>({});
	/** Scelte gia' fatte: la card mostra l'esito anche dopo la risposta. */
	resolvedProposals = $state<Record<string, ResolvedLaneProposal>>({});
	/** Revisioni del brief Lab in attesa di un clic nella chat della Principale. */
	planReviews = $state<Record<string, PendingPlanReview>>({});
	/** Esiti gia' cliccati: la card resta come riepilogo. */
	resolvedPlanReviews = $state<Record<string, ResolvedPlanReview>>({});
	/** Card montate nelle trascrizioni, per chiave: le altre richieste vanno nel riquadro della pagina. */
	private cards = $state<Record<string, number>>({});
	/** La pagina apre `LaneReviewModal` su questa corsia (conflitti da `corsia_integra`). */
	reviewRequest = $state<LaneUiRequest | null>(null);
	/** La `LaneStrip` del progetto apre il suo dialogo di eliminazione (`corsia_scarta`). */
	deleteRequest = $state<LaneUiRequest | null>(null);

	private host: AgentLaneHost | null = null;
	private nonce = 0;

	setHost(host: AgentLaneHost | null): void {
		this.host = host;
	}

	requestReview(projectId: string, laneId: string): void {
		this.reviewRequest = { projectId, laneId, nonce: ++this.nonce };
	}

	requestDelete(projectId: string, laneId: string): void {
		this.deleteRequest = { projectId, laneId, nonce: ++this.nonce };
	}

	/** Una card della chat mostra questa richiesta finche' resta montata. */
	attachCard(key: string): () => void {
		const add = (delta: number) => untrack(() => {
			const { [key]: current = 0, ...rest } = this.cards;
			this.cards = current + delta > 0 ? { ...rest, [key]: current + delta } : rest;
		});
		add(1);
		return () => add(-1);
	}

	/**
	 * Richieste del progetto senza una card in chat. La card nasce dal nome del
	 * tool nella trascrizione, quindi manca quando la chiamata parte da `bash`,
	 * da `eval`, da un subagente o da un omp nel terminale: l'agente aspetta lo
	 * stesso, e la domanda deve vedersi comunque.
	 */
	looseRequests(projectId: string): LooseLaneRequest[] {
		const out: LooseLaneRequest[] = [];
		for (const proposal of Object.values(this.proposals)) {
			if (proposal.projectId === projectId && !this.cards[proposal.key]) {
				out.push({ kind: 'proposal', key: proposal.key, createdAt: proposal.createdAt, proposal });
			}
		}
		for (const review of Object.values(this.planReviews)) {
			if (review.projectId === projectId && !this.cards[review.key]) {
				out.push({ kind: 'review', key: review.key, createdAt: review.createdAt, review });
			}
		}
		return out.sort((a, b) => a.createdAt - b.createdAt);
	}

	/**
	 * Il bridge ha chiuso la richiesta senza un clic: attesa scaduta, tool
	 * annullato o sessione terminata (`lane-bridge://closed`). La scheda sparisce,
	 * perche' il clic non arriverebbe a nessuno; se l'utente ha gia' scelto,
	 * l'esito lo racconta chi sta rispondendo.
	 */
	handleBridgeClosed(requestId: string): void {
		const proposal = Object.values(this.proposals).find((item) => item.requestId === requestId);
		if (proposal && !proposal.resolving) {
			const { [proposal.key]: _closed, ...rest } = this.proposals;
			this.proposals = rest;
			this.noticeWithoutCard(proposal, 'info', m.lane_request_expired({ title: proposal.motivo }));
		}
		const review = Object.values(this.planReviews).find((item) => item.requestId === requestId);
		if (review && !review.resolving) {
			const { [review.key]: _closed, ...rest } = this.planReviews;
			this.planReviews = rest;
			this.noticeWithoutCard(review, 'info', m.lane_request_expired({ title: review.laneTitle }));
		}
	}

	/** La card in chat racconta da sola com'e' finita; senza card lo dice un avviso. */
	private noticeWithoutCard(
		request: { key: string; projectId: string },
		level: 'info' | 'warning',
		message: string
	): void {
		if (this.cards[request.key]) return;
		sessionRegistry.getMainSession(request.projectId)?.pushNotice(level, message, 'studio');
	}

	async handleBridgeRequest(payload: CorsieBridgePayload): Promise<void> {
		// Un backend senza router manda solo l'integrazione storica.
		const verbo: CorsiaVerbo | null = payload.route === undefined ? 'integra' : parseCorsiaVerbo(payload.route);
		const body: Record<string, unknown> = payload.body ?? {
			corsia: payload.laneId,
			messaggio: payload.message
		};
		try {
			if (!verbo) {
				await this.respond(payload.requestId, {
					ok: false,
					text: m.l10n_state_lane_unknown_verb({ verb: String(payload.route) })
				});
				return;
			}
			// Il token nasce solo con un projectId: indovinare il progetto
			// rischierebbe di agire sulla corsia sbagliata.
			const project = payload.projectId
				? projectStore.projects.find((p) => p.id === payload.projectId)
				: undefined;
			if (!project) {
				await this.respond(payload.requestId, { ok: false, text: m.l10n_state_lane_project_not_found() });
				return;
			}
			if (!verboAllowedForCaller(verbo, payload.callerLaneId)) {
				await this.respond(payload.requestId, {
					ok: false,
					text:
						verbo === 'fatto'
							? 'corsia_fatto si usa solo dentro una corsia.'
							: 'Dentro una corsia sono ammessi solo corsia_fatto e corsia_stato.'
				});
				return;
			}
			if (verbo !== 'stato') {
				trackUsage('lane_agent', { source: 'agent', detail: verbo, projectPath: project.canonicalProjectPath });
			}
			// `proponi` e `revisione` rispondono solo al clic dell'utente.
			if (verbo === 'proponi') {
				this.openProposal(project, payload, body);
				return;
			}
			if (verbo === 'revisione') {
				const immediate = await this.openPlanReview(project, payload, body);
				if (immediate) await this.respond(payload.requestId, immediate);
				return;
			}
			// `dispatch` allega il progetto su cui ha davvero agito: quando la
			// corsia vive su un'altra macchina il progetto non e' il chiamante.
			await this.respond(payload.requestId, await this.dispatch(verbo, project, payload, body));
		} catch (error) {
			await this.respond(payload.requestId, {
				ok: false,
				text: m.l10n_state_lane_unexpected_error({
					verb: String(verbo ?? payload.route),
					error: errorMessage(error)
				})
			});
		}
	}

	private async respond(requestId: string, response: BridgeResponse): Promise<boolean> {
		try {
			await invoke('lane_bridge_respond', { requestId, response });
			return true;
		} catch (error) {
			console.warn('[agentLanes] Risposta al bridge non consegnata:', error);
			return false;
		}
	}

	private async dispatch(
		verbo: Exclude<CorsiaVerbo, 'proponi' | 'revisione'>,
		project: Project,
		payload: CorsieBridgePayload,
		body: Record<string, unknown>
	): Promise<BridgeResponse> {
		const reference = text(body.corsia);
		// Progetto su cui dispatch agisce davvero: puo' essere una copia diversa
		// da quella del chiamante quando la corsia e' nominata con `macchina::id`.
		let effective = project;
		if (reference && (verbo === 'risultato' || verbo === 'integra' || verbo === 'chiudi' || verbo === 'scarta')) {
			const [machine, laneId] = reference.split('::');
			if (laneId) {
				const target = provenance(project).copies.find((copy) => copy.machineId === machine);
				if (!target?.online) {
					return this.withProject(effective, { ok: false, text: m.lane_machine_unavailable({ machine }) });
				}
				effective = target.project;
				body = { ...body, corsia: laneId };
			} else if (!this.lanes(project).some((lane) => lane.laneId === reference)) {
				const matches = projectGroup(project).filter((copy) => this.lanes(copy).some((lane) => lane.laneId === reference));
				if (matches.length === 1) effective = matches[0];
			}
		}
		switch (verbo) {
			case 'avvia':
				return this.withProject(effective, await this.avvia(effective, body));
			case 'stato':
				return this.withProject(effective, await this.groupStatus(effective));
			case 'risultato':
				return this.withProject(effective, await this.risultato(effective, text(body.corsia)));
			case 'integra':
				return this.withProject(effective, await this.integra(effective, payload, body));
			case 'chiudi':
				return this.withProject(effective, await this.chiudi(effective, text(body.corsia)));
			case 'scarta':
				return this.withProject(effective, await this.scarta(effective, text(body.corsia)));
			case 'consegna':
				return this.withProject(effective, await this.consegna(effective, text(body.prototipo)));
			case 'fatto':
				return this.withProject(effective, await this.fatto(effective, payload.callerLaneId, text(body.riassunto)));
		}
	}

	/**
	 * La card in chat ha bisogno del progetto per "Apri" e "Revisiona": e' il
	 * progetto dove dispatch ha agito, non necessariamente il chiamante.
	 */
	private withProject(project: Project, response: BridgeResponse): BridgeResponse {
		response.details = { ...(response.details ?? {}), progetto: project.id };
		return response;
	}

	private lanes(project: Project): LaneRecord[] {
		return laneStore.lanesFor(project.id as ProjectId);
	}

	private resolve(project: Project, ref: string | null): { lane: LaneRecord } | { error: BridgeResponse } {
		const lanes = this.lanes(project);
		const found = resolveLaneRef(lanes, ref);
		if (found.kind === 'found') return { lane: found.lane };
		if (found.kind === 'ambiguous') {
			return {
				error: {
					ok: false,
					text: `Piu' corsie si chiamano "${ref}": usa l'id.\n${found.matches.map((l) => `- ${l.laneId}: ${l.title}`).join('\n')}`
				}
			};
		}
		return {
			error: {
				ok: false,
				text: m.l10n_state_lane_not_found({ ref: ref ?? '', choices: describeLaneChoices(lanes) })
			}
		};
	}

	private async avvia(project: Project, body: Record<string, unknown>): Promise<BridgeResponse> {
		const obiettivo = text(body.obiettivo);
		if (!obiettivo) return { ok: false, text: m.l10n_state_lane_required_field({ field: 'obiettivo' }) };
		const profilo = text(body.profilo);
		const ramo = text(body.ramo);
		const machine = text(body.macchina);
		// La copia del chiamante serve a `proceedInPrimary`: un ramo in checkout
		// altrove non puo' far restare il lavoro in questa chat.
		const callerProject = project;
		if (machine) {
			const matches = provenance(project).copies.filter((copy) => copy.machineId === machine || copy.name.toLowerCase() === machine.toLowerCase());
			if (matches.length !== 1 || !matches[0].online) return { ok: false, text: m.lane_machine_unavailable({ machine }) };
			if (body.tipo === 'lab' && matches[0].project.id !== project.id) return { ok: false, text: m.lane_machine_lab_local() };
			project = matches[0].project;
		}
		if (body.tipo === 'lab') {
			if (ramo) return { ok: false, text: m.l10n_state_lane_branch_lab_conflict() };
			return this.avviaLab(project, obiettivo, profilo);
		}

		if (!project.canonicalProjectPath) {
			return { ok: false, text: m.l10n_state_lane_no_git_lane() };
		}
		if (ramo) return this.avviaOnBranch(project, ramo, obiettivo, profilo, callerProject);

		// Nessun ramo nominato: corsia nuova su un ramo nuovo, subito (RAM-002).
		const created = await this.createGoalTask(project, obiettivo, profilo);
		if ('error' in created) return { ok: false, text: created.error };
		return this.startGoal(project, created.taskId, { follow: false });
	}

	/**
	 * `corsia_avvia` con un ramo (RAM-018) e' una DELEGA: l'obiettivo va a un
	 * agente separato, in background, e non sposta mai la vista del
	 * coordinatore. Il ramo della copia principale non ha una seconda cartella:
	 * li' il lavoro resta nella chat stessa e l'agente lo prosegue senza un
	 * secondo agente. Un ramo con una corsia (anche chiusa) riusa la sua
	 * cartella; se l'agente e' occupato la delega si rifiuta, non si accoda
	 * (RAM-002). Ogni altro ramo nasce in una cartella isolata, con tracking se
	 * e' un remoto.
	 */
	private async avviaOnBranch(
		project: Project,
		ramo: string,
		obiettivo: string,
		profilo: string | null,
		callerProject: Project
	): Promise<BridgeResponse> {
		if (!project.canonicalProjectPath) return { ok: false, text: m.l10n_state_lane_no_git_lane() };
		const list = await fetchWorktreeBranches(project.canonicalProjectPath, project.machineId).catch(() => null);
		if (!list) return { ok: false, text: m.l10n_state_lane_branch_list_failed() };
		const plan = planBranchStart({
			ramo,
			lanes: this.lanes(project).map(
				(lane): BranchLaneCandidate => ({ laneId: lane.laneId, branch: lane.branch, kind: lane.kind, status: lane.status })
			),
			branches: list.branches,
			primaryBranch: list.primaryBranch,
			// Il chiamante e' sempre la Principale (i permessi del bridge lo
			// impongono): il suo turno in corso non e' un conflitto. Qui non si
			// apre un secondo agente, quindi non c'e' nulla da occupare.
			mainIdle: true
		});
		if (plan.kind === 'error') return { ok: false, text: plan.message };

		if (plan.kind === 'main') {
			// Stesso checkout: il lavoro resta in questa chat, ma solo se la copia
			// principale e' quella del chiamante.
			if (project.id !== callerProject.id) {
				return { ok: false, text: m.l10n_state_lane_branch_primary_elsewhere({ ramo: plan.branch }) };
			}
			return this.proceedInPrimary(project, plan.branch);
		}
		if (plan.kind === 'reuse') {
			let lane = this.lanes(project).find((candidate) => candidate.laneId === plan.laneId);
			if (!lane) return { ok: false, text: m.l10n_state_lane_not_found({ ref: plan.laneId, choices: describeLaneChoices(this.lanes(project)) }) };
			// Riusare la cartella non significa interrompere chi ci sta lavorando:
			// un secondo incarico sullo stesso agente confonderebbe due obiettivi.
			if (laneOrchestrator.laneBusy(project, lane)) {
				return {
					ok: false,
					text: m.l10n_state_lane_branch_lane_busy({ ramo: plan.branch, id: lane.laneId })
				};
			}
			let provenienza: 'corsia_esistente' | 'corsia_riaperta' = 'corsia_esistente';
			if (plan.reopen) {
				try {
					lane = await laneStore.reopenLane(project, lane.laneId);
				} catch (error) {
					return {
						ok: false,
						text: m.l10n_state_lane_start_failed({ message: errorMessage(error) }),
						details: { ramo: plan.branch, corsia: lane.laneId }
					};
				}
				provenienza = 'corsia_riaperta';
			}
			return this.promptLane(project, lane, obiettivo, plan.branch, plan.placement, profilo, provenienza);
		}
		try {
			// Delega su un ramo che non e' nella copia principale: sempre una
			// cartella separata in background. Anche con la copia principale
			// pulita un checkout li' sposterebbe il lavoro del coordinatore.
			const lane = await laneOrchestrator.openBranchLane(project, {
				branch: plan.branch,
				kind: plan.branchKind,
				origin: 'manual',
				surface: 'gui',
				activate: false
			});
			return this.promptLane(project, lane, obiettivo, lane.branch ?? plan.branch, 'worktree', profilo, 'worktree_nuovo');
		} catch (error) {
			return {
				ok: false,
				text: m.l10n_state_lane_start_failed({ message: errorMessage(error) }),
				details: { ramo: plan.branch }
			};
		}
	}

	/**
	 * Il ramo richiesto e' gia' in checkout nella copia principale: nessuna
	 * corsia da aprire e nessun secondo agente. L'agente prosegue qui, come
	 * farebbe dopo un semplice checkout.
	 */
	private proceedInPrimary(project: Project, ramo: string): BridgeResponse {
		const lane = laneOrchestrator.mainLaneRecord(project);
		return {
			ok: true,
			text: m.l10n_state_lane_branch_primary_here({ ramo }),
			details: {
				stato: 'qui',
				corsia: lane.laneId,
				titolo: lane.title,
				tipo: 'ramo',
				ramo,
				cartella: 'primary',
				provenienza: 'copia_principale'
			}
		};
	}

	/**
	 * Affida l'obiettivo all'agente di una corsia gia' esistente. Il testo e'
	 * l'obiettivo stesso: nessun task in coda, cosi' la coda del progetto non
	 * porta un secondo lavoro mai partito.
	 */
	private async promptLane(
		project: Project,
		lane: LaneRecord | AgentLane,
		obiettivo: string,
		ramo: string,
		placement: 'worktree' | 'primary',
		profilo: string | null,
		provenienza: LaneStartProvenance
	): Promise<BridgeResponse> {
		// Gli id delle corsie sono per copia (`wt-1`): su una macchina diversa da
		// questa il riferimento deve portare la macchina, altrimenti un
		// `corsia_chiudi` successivo colpirebbe la corsia omonima locale.
		const laneRef =
			project.machineId && project.machineId !== 'local' ? `${project.machineId}::${lane.laneId}` : lane.laneId;
		const details = {
			stato: 'in_corso',
			// `corsia` resta l'id semplice: la card lo usa per aprire la pill.
			corsia: lane.laneId,
			...(laneRef !== lane.laneId ? { riferimento: laneRef } : {}),
			titolo: lane.title,
			tipo: 'ramo',
			ramo,
			cartella: placement,
			provenienza
		};
		try {
			const session = laneOrchestrator.getOrCreateAgentSession(project, lane);
			await session.ensureOpen(null);
			if (profilo) {
				// Il ruolo vale anche per un ramo esistente: senza, `profilo`
				// resterebbe un parametro muto del tool.
				await applyRoleToSession(session, profilo, {
					ensureLoaded: () => modelSettingsStore.ensureMachineModels(project.machineId),
					getModelConfig: () => modelSettingsStore.configFor(project.machineId, session.cwd),
					getKnownSelectors: () => modelSettingsStore.knownSelectorsFor(project.machineId)
				});
			}
			// Su un turno gia' in corso il compito entra dopo, senza interrompere.
			const delivery = await session.prompt(obiettivo, [], session.isStreaming ? 'followUp' : 'steer');
			if (delivery === 'failed' || delivery === 'empty') throw new Error('prompt non consegnato');
		} catch (error) {
			return {
				ok: false,
				text: m.l10n_state_lane_lane_prompt_failed({ ramo, id: laneRef, error: errorMessage(error) }),
				details
			};
		}
		const place = placement === 'primary' ? m.l10n_state_lane_place_primary() : m.l10n_state_lane_place_worktree();
		return {
			ok: true,
			text: m.l10n_state_lane_branch_started({ ramo, id: laneRef, place }),
			details
		};
	}

	/** Il profilo e' un ruolo modello di Studio: ne eredita modello e thinking. */
	private async createGoalTask(
		project: Project,
		obiettivo: string,
		profilo: string | null
	): Promise<{ taskId: string } | { error: string }> {
		const root = project.canonicalProjectPath;
		if (!root) return { error: m.l10n_state_lane_no_folder() };
		let roleOptions: { role: string; modelSelector?: string; thinkingLevel?: string } | null = null;
		if (profilo) {
			const role = STANDARD_ROLES.find((candidate) => candidate.id === profilo.toLowerCase());
			if (!role) {
				return {
					error: m.l10n_state_lane_unknown_profile({
						profile: profilo,
						profiles: STANDARD_ROLES.map((r) => r.id).join(', ')
					})
				};
			}
			// Il task parte sulla macchina del progetto: vale la sua configurazione dei ruoli.
			await modelSettingsStore.ensureMachineModels(project.machineId);
			const roles = modelSettingsStore.configFor(project.machineId, root)?.modelRoles ?? {};
			const { model, thinking } = roleConfigFromSelector(roles[role.id] ?? '', modelSettingsStore.knownSelectorsFor(project.machineId));
			roleOptions = { role: role.id, modelSelector: model || undefined, thinkingLevel: model ? thinking : undefined };
		}
		await taskStore.loadProject(root).catch(() => false);
		const task = taskStore.createTask(root);
		taskStore.updateTask(task.id, obiettivo, [], { ...(task.options ?? {}), ...(roleOptions ?? {}) });
		return { taskId: task.id };
	}

	private async groupStatus(project: Project): Promise<BridgeResponse> {
		const copies = provenance(project).copies.filter((copy) => copy.online);
		if (copies.length < 2) return this.stato(project);
		const parts = await Promise.all(copies.map(async (copy) => {
			const result = await this.stato(copy.project, copy.project.id === project.id ? '' : `${copy.machineId}::`);
			return { text: `${copy.name}:\n${result.text}`, rows: result.details?.corsie as AgentLaneRow[] };
		}));
		return { ok: true, text: parts.map((part) => part.text).join('\n\n'), details: { corsie: parts.flatMap((part) => part.rows) } };
	}

	private async startGoal(
		project: Project,
		taskId: string,
		options: { follow?: boolean }
	): Promise<BridgeResponse> {
		if (!this.host) {
			return { ok: false, text: m.l10n_state_lane_not_ready() };
		}
		const outcome = await this.host.dispatchTaskInNewLane(project, taskId, options);
		if (outcome.kind === 'started') {
			const id = project.machineId && project.machineId !== 'local' ? `${project.machineId}::${outcome.lane.laneId}` : outcome.lane.laneId;
			return {
				ok: true,
				text: m.l10n_state_lane_started({ id, title: outcome.lane.title }),
				details: {
					stato: 'in_corso',
					corsia: id,
					titolo: outcome.lane.title,
					tipo: 'ramo',
					ramo: outcome.lane.branch ?? null,
					cartella: 'worktree',
					provenienza: 'worktree_nuovo' satisfies LaneStartProvenance
				}
			};
		}
		if (outcome.kind === 'awaiting-consent') {
			return {
				ok: true,
				text: m.l10n_state_lane_awaiting_files(),
				details: { stato: 'consenso_utente', taskId }
			};
		}
		return { ok: false, text: m.l10n_state_lane_start_failed({ message: outcome.message }), details: { taskId } };
	}

	private async avviaLab(project: Project, obiettivo: string, profilo: string | null): Promise<BridgeResponse> {
		if (!project.canonicalProjectPath) return { ok: false, text: m.l10n_state_lane_no_folder() };
		if (profilo) {
			// Il Laboratorio ha la sua configurazione confinata: il ruolo non si applica.
			console.info('[agentLanes] Profilo ignorato per il Laboratorio:', profilo);
		}
		const title = obiettivo.length > 48 ? `${obiettivo.slice(0, 47)}\u2026` : obiettivo;
		// Il prototipo nasce sulla macchina che possiede il progetto (S3-link-front-05).
		const entry = await labApiFor(project).createPrototype(project.canonicalProjectPath, title);
		const record = await labLaneFor(project, entry);
		try {
			const session = laneOrchestrator.getOrCreateAgentSession(project, record);
			await session.ensureOpen(null);
			const delivery = await session.prompt(obiettivo, [], 'steer');
			if (delivery === 'failed' || delivery === 'empty') throw new Error('prompt non consegnato');
		} catch (error) {
			return {
				ok: false,
				text: m.l10n_state_lane_prototype_start_failed({ id: entry.id, error: errorMessage(error) }),
				details: { corsia: record.laneId, prototipo: entry.id }
			};
		}
		return {
			ok: true,
			text: m.l10n_state_lane_prototype_started({ id: entry.id, lane: record.laneId }),
			details: { stato: 'in_corso', corsia: record.laneId, titolo: record.title, tipo: 'lab', prototipo: entry.id }
		};
	}

	private async inspect(project: Project, lane: LaneRecord): Promise<ReviewInspection | null> {
		if (!project.canonicalProjectPath || !lane.workspacePath || lane.kind === 'lab') return null;
		try {
			return await invoke<ReviewInspection>('worktree_review_inspect', {
				args: {
					projectPath: project.canonicalProjectPath,
					worktreePath: lane.workspacePath,
					targetBranch: lane.targetBranch ?? undefined
				}
			}, { machine: project.machineId });
		} catch {
			return null;
		}
	}

	private async labIndex(project: Project): Promise<LabIndexEntry[]> {
		if (!project.canonicalProjectPath) return [];
		return labApiFor(project).listIndex(project.canonicalProjectPath).catch(() => [] as LabIndexEntry[]);
	}

	private async stato(project: Project, prefix = ''): Promise<BridgeResponse> {
		const lanes = this.lanes(project).filter(
			(lane) => lane.laneId !== MAIN_LANE_ID && lane.status !== 'archived' && lane.status !== 'closed'
		);
		const index = lanes.some((lane) => lane.kind === 'lab') ? await this.labIndex(project) : [];
		const rows: AgentLaneRow[] = await Promise.all(
			lanes.map(async (lane) => {
				const state = classifyAgentLane({
					status: lane.status,
					agentState: laneOrchestrator.laneAgentState(project, lane.laneId),
					agentSummaryAt: lane.agentSummaryAt,
					recoveryState: lane.recoveryState
				});
				if (lane.kind === 'lab') {
					const entry = index.find((item) => item.id === lane.labPrototypeId);
					return {
						laneId: `${prefix}${lane.laneId}`,
						title: lane.title,
						kind: 'lab' as const,
						state,
						briefPending: !prefix && sessionRegistry.getLaneSession(project.id, lane.laneId)?.plan.approvalOpen,
						revision: entry?.lastRevision?.message ?? null,
						summary: lane.agentSummary ?? null
					};
				}
				const inspection = await this.inspect(project, lane);
				return {
					laneId: `${prefix}${lane.laneId}`,
					title: lane.title,
					kind: 'git' as const,
					state,
					branch: lane.branch,
					placement: lane.laneId === MAIN_LANE_ID ? ('primary' as const) : ('worktree' as const),
					diffstat: inspection ? computeDiffstat(inspection.files) : null,
					summary: lane.agentSummary ?? null
				};
			})
		);
		return { ok: true, text: formatStatoText(rows), details: { corsie: rows } };
	}

	private async risultato(project: Project, ref: string | null): Promise<BridgeResponse> {
		const found = this.resolve(project, ref);
		if ('error' in found) return found.error;
		const lane = found.lane;
		const state = classifyAgentLane({
			status: lane.status,
			agentState: laneOrchestrator.laneAgentState(project, lane.laneId),
			agentSummaryAt: lane.agentSummaryAt,
			recoveryState: lane.recoveryState
		});
		const summary = lane.agentSummary?.trim() || null;
		const header = m.l10n_state_lane_status_header({
			id: lane.laneId,
			title: lane.title,
			state: state.replace('_', ' ')
		});
		const summaryText = summary
			? m.l10n_state_lane_summary_header({ summary })
			: m.l10n_state_lane_no_summary_yet();

		if (lane.kind === 'lab') {
			const entry = (await this.labIndex(project)).find((item) => item.id === lane.labPrototypeId) ?? null;
			const runtime = peekLabRuntime(project.id, lane.laneId);
			const revision = entry?.lastRevision ?? null;
			const lines = [header, summaryText];
			if (sessionRegistry.getLaneSession(project.id, lane.laneId)?.plan.approvalOpen) {
				lines.push(m.lane_brief_pending({ lane: lane.laneId }));
			}
			if (entry?.summary) lines.push(m.l10n_state_lane_prototype_summary({ summary: entry.summary }));
			lines.push(
				revision
					? m.l10n_state_lane_last_revision({
							sha: revision.sha.slice(0, 7),
							message: revision.message,
							date: revision.date
						})
					: m.l10n_state_lane_no_revision()
			);
			if (runtime?.url) {
				lines.push(
					m.l10n_state_lane_preview_line({
						url: runtime.url,
						errors:
							runtime.errors > 0
								? m.l10n_state_lane_preview_errors({ count: runtime.errors })
								: m.l10n_state_lane_preview_clean()
					})
				);
			} else {
				lines.push(m.l10n_state_lane_preview_not_compiled());
			}
			return {
				ok: true,
				text: lines.join('\n'),
				details: {
					corsia: lane.laneId,
					titolo: lane.title,
					tipo: 'lab',
					stato: state,
					riassunto: summary,
					prototipo: lane.labPrototypeId,
					revisione: revision,
					anteprima: runtime?.url ?? null,
					erroriAnteprima: runtime?.errors ?? 0
				}
			};
		}

		const inspection = await this.inspect(project, lane);
		const stat: Diffstat | null = inspection ? computeDiffstat(inspection.files) : null;
		const lines = [
			header,
			summaryText,
			m.l10n_state_lane_diff_vs({
				branch: inspection?.targetBranch ?? lane.targetBranch ?? 'main',
				diffstat: formatDiffstat(stat)
			})
		];
		const paths = listPaths(stat?.paths ?? [], 30);
		if (paths) lines.push(m.l10n_state_lane_files_short({ files: paths }));
		return {
			ok: true,
			text: lines.join('\n'),
			details: {
				corsia: lane.laneId,
				titolo: lane.title,
				tipo: 'ramo',
				ramo: lane.branch,
				cartella: lane.laneId === MAIN_LANE_ID ? 'primary' : 'worktree',
				stato: state,
				riassunto: summary,
				diffstat: stat,
				targetBranch: inspection?.targetBranch ?? lane.targetBranch ?? null
			}
		};
	}

	private async integra(
		project: Project,
		payload: CorsieBridgePayload,
		body: Record<string, unknown>
	): Promise<BridgeResponse> {
		const messaggio = text(body.messaggio);
		if (!messaggio) return { ok: false, text: m.l10n_state_lane_message_required({ field: 'messaggio' }) };
		const ref = text(body.corsia);
		let lane: LaneRecord;
		if (ref) {
			const found = this.resolve(project, ref);
			if ('error' in found) return found.error;
			lane = found.lane;
		} else {
			// Senza nome si integra solo se la scelta e' univoca.
			const open = this.lanes(project).filter(
				(l) => l.laneId !== MAIN_LANE_ID && l.kind !== 'lab' && l.status !== 'archived' && l.status !== 'closed'
			);
			if (open.length !== 1) {
				return {
					ok: false,
					text:
					open.length === 0
						? m.l10n_state_lane_nothing_integrate()
						: m.l10n_state_lane_specify({ choices: describeLaneChoices(open) })
				};
			}
			lane = open[0];
		}
		if (lane.kind === 'lab') {
			return { ok: false, text: m.l10n_state_lane_lab_no_integrate() };
		}
		const caller: LandCaller = {
			kind: payload.ownerKind,
			ownerId: projectStore.isRemote(project) ? 0 : payload.ownerId,
			callerLaneId: projectStore.isRemote(project) ? null : callerIsMain(payload.callerLaneId) ? 'main' : payload.callerLaneId
		};
		const result = await laneLanding.land(project, lane.laneId, { message: messaggio, caller });
		return {
			ok: result.kind !== 'error',
			text: result.agentText,
			details: { ...result, corsia: lane.laneId, titolo: lane.title }
		};
	}

	private async chiudi(project: Project, ref: string | null): Promise<BridgeResponse> {
		const found = this.resolve(project, ref);
		if ('error' in found) return found.error;
		const lane = found.lane;
		if (lane.status === 'closed') {
			return {
				ok: true,
				text: m.l10n_state_lane_already_closed({ id: lane.laneId }),
				details: { corsia: lane.laneId, titolo: lane.title, esito: 'chiusa' }
			};
		}
		const outcome = await closeLane(project.id as ProjectId, lane.laneId);
		if (outcome.kind === 'failed') {
			return { ok: false, text: m.l10n_state_lane_close_failed({ message: outcome.message }) };
		}
		return {
			ok: true,
			text: m.l10n_state_lane_closed_ok({ id: lane.laneId, title: lane.title }),
			details: { corsia: lane.laneId, titolo: lane.title, tipo: lane.kind === 'lab' ? 'lab' : 'ramo', ramo: lane.branch, esito: 'chiusa' }
		};
	}

	private async scarta(project: Project, ref: string | null): Promise<BridgeResponse> {
		const found = this.resolve(project, ref);
		if ('error' in found) return found.error;
		const lane = found.lane;
		const base = { corsia: lane.laneId, titolo: lane.title, tipo: lane.kind === 'lab' ? 'lab' : 'ramo', ramo: lane.branch };

		if (lane.kind === 'lab') {
			// Un prototipo eliminato perde tutte le revisioni: decide sempre l'utente.
			this.requestDelete(project.id, lane.laneId);
			return {
				ok: true,
				text: m.l10n_state_lane_delete_confirm_lab({ id: lane.labPrototypeId ?? lane.laneId }),
				details: { ...base, esito: 'conferma_utente' }
			};
		}

		const loss = await inspectUnintegratedWork(project.id as ProjectId, lane.laneId);
		if (loss) {
			this.requestDelete(project.id, lane.laneId);
			return {
				ok: true,
				text: m.l10n_state_lane_delete_confirm_dirty({ id: lane.laneId }),
				details: { ...base, esito: 'conferma_utente', perdita: loss }
			};
		}
		const outcome = await deleteWorktreeLane(project.id as ProjectId, lane.laneId);
		if (outcome.kind === 'deleted') {
			return {
				ok: true,
				text: m.l10n_state_lane_discarded_ok({ id: lane.laneId, title: lane.title }),
				details: { ...base, esito: 'scartata' }
			};
		}
		if (
			outcome.kind === 'unintegrated' ||
			outcome.kind === 'processes-active' ||
			outcome.kind === 'ignored-files'
		) {
			// Commit arrivati nel frattempo, processi vivi o file ignorati:
			// decide l'utente nello stesso dialogo della GUI.
			this.requestDelete(project.id, lane.laneId);
			return {
				ok: true,
				text:
					outcome.kind === 'unintegrated'
						? m.l10n_state_lane_delete_confirm_dirty({ id: lane.laneId })
						: outcome.kind === 'processes-active'
							? m.l10n_state_lane_delete_confirm_processes({ id: lane.laneId })
							: m.l10n_state_lane_delete_confirm_ignored({ id: lane.laneId }),
				details: { ...base, esito: 'conferma_utente' }
			};
		}
		return {
			ok: false,
			text: m.l10n_state_lane_delete_failed({ message: outcome.message }),
			details: { ...base, esito: 'errore' }
		};
	}

	private async consegna(project: Project, ref: string | null): Promise<BridgeResponse> {
		if (!project.canonicalProjectPath) return { ok: false, text: m.l10n_state_lane_no_folder() };
		const index = await this.labIndex(project);
		const lanes = this.lanes(project).filter((lane) => lane.kind === 'lab');
		const byLane = resolveLaneRef(lanes, ref);
		const wanted = (ref ?? '').trim().toLowerCase();
		const entry =
			(byLane.kind === 'found' ? index.find((item) => item.id === byLane.lane.labPrototypeId) : undefined) ??
			index.find((item) => item.id === ref?.trim()) ??
			index.find((item) => item.title.trim().toLowerCase() === wanted);
		if (!entry) {
			const list = index.map((item) => `- ${item.id}: ${item.title}`).join('\n');
			return {
				ok: false,
				text: m.l10n_state_lane_prototype_not_found({
					ref: ref ?? '',
					list: list ? m.l10n_state_lane_prototype_list({ list }) : ''
				})
			};
		}
		const api = labApiFor(project);
		const exists = await api.workspaceExists(entry.workspacePath).catch(() => false);
		if (!exists) {
			return {
				ok: false,
				text: m.l10n_state_lane_prototype_folder_missing({ id: entry.id })
			};
		}
		const log = await api.log(entry.workspacePath, 1);
		const revision = log[0] ?? entry.lastRevision ?? null;
		// Brief e sorgenti devono descrivere la stessa revisione, non un turno ancora in corso.
		const files = revision
			? await api.filesAt(entry.workspacePath, revision.sha)
			: await api.snapshot(entry.workspacePath);
		const lane = lanes.find((candidate) => candidate.labPrototypeId === entry.id);
		const runtime = lane ? peekLabRuntime(project.id, lane.laneId) : null;
		const pacchetto = buildLabHandoffPackage({
			prototypeId: entry.id,
			title: entry.title,
			summary: lane?.agentSummary?.trim() || entry.summary,
			workspacePath: entry.workspacePath,
			revision,
			files: files.map((file) => file.path),
			brief: files.find((file) => file.path === '.lab/brief.md')?.content ?? null,
			previewUrl: runtime?.url ?? null,
			previewErrors: runtime?.errors ?? 0
		});
		return {
			ok: true,
			text: pacchetto,
			details: {
				prototipo: entry.id,
				titolo: entry.title,
				corsia: lane?.laneId ?? null,
				revisione: revision,
				file: files.length
			}
		};
	}

	private async fatto(project: Project, callerLaneId: string | null, riassunto: string | null): Promise<BridgeResponse> {
		if (!riassunto) return { ok: false, text: m.l10n_state_lane_required_field({ field: 'riassunto' }) };
		if (callerIsMain(callerLaneId)) return { ok: false, text: 'corsia_fatto si usa solo dentro una corsia.' };
		const lane = this.lanes(project).find((candidate) => candidate.laneId === callerLaneId);
		if (!lane) return { ok: false, text: m.l10n_state_lane_session_missing() };
		await laneStore.updateLane(project.id as ProjectId, lane.laneId, {
			agentSummary: riassunto,
			agentSummaryAt: Date.now(),
			// Un worktree finito e' pronto per la revisione: l'anello della barra lo dice.
			...(lane.kind === 'git' && lane.status === 'active' ? { status: 'review_ready' as const } : {})
		});
		const main = sessionRegistry.getMainSession(project.id);
		const first = riassunto.split('\n', 1)[0] ?? riassunto;
		main?.pushNotice('info', m.agent_lane_finished_notice({ title: lane.title, summary: first.length > 140 ? `${first.slice(0, 139)}\u2026` : first }), 'studio');
		return {
			ok: true,
			text: m.l10n_state_lane_summary_saved(),
			details: { corsia: lane.laneId, titolo: lane.title, riassunto }
		};
	}

	private openProposal(project: Project, payload: CorsieBridgePayload, body: Record<string, unknown>): void {
		const key = text(body.toolCallId) ?? payload.requestId;
		this.proposals = {
			...this.proposals,
			[key]: {
				key,
				requestId: payload.requestId,
				projectId: project.id,
				motivo: text(body.motivo) ?? '',
				obiettivo: text(body.obiettivo),
				createdAt: Date.now(),
				resolving: false
			}
		};
	}

	/** Clic su una delle due pillole della card di proposta. */
	async resolveProposal(key: string, choice: ProposalChoice): Promise<void> {
		const proposal = this.proposals[key];
		if (!proposal || proposal.resolving) return;
		this.proposals = { ...this.proposals, [key]: { ...proposal, resolving: true } };

		let resolved: ResolvedLaneProposal = { key, choice };
		let response: BridgeResponse;
		if (choice === 'main') {
			response = { ok: true, text: proposalAgentText('main'), details: { scelta: 'main' } };
		} else {
			const project = projectStore.projects.find((p) => p.id === proposal.projectId);
			const outcome = project
				? await this.createProposedLane(project, proposal)
				: { error: m.l10n_state_lane_project_closed() };
			if ('error' in outcome) {
				resolved = { ...resolved, error: outcome.error };
				response = { ok: true, text: proposalAgentText('worktree', outcome), details: { scelta: 'worktree', errore: outcome.error } };
			} else {
				resolved = { ...resolved, laneId: outcome.laneId, laneTitle: outcome.title };
				response = {
					ok: true,
					text: proposalAgentText('worktree', outcome),
					details: { scelta: 'worktree', corsia: outcome.laneId, titolo: outcome.title, affidato: outcome.dispatched }
				};
			}
		}
		response.details = { ...(response.details ?? {}), progetto: proposal.projectId };
		const delivered = await this.respond(proposal.requestId, response);
		if (!delivered && !resolved.error) {
			// Il bridge ha gia' chiuso la richiesta (attesa scaduta o agente fermato):
			// la scelta resta visibile, ma l'agente non la ricevera'.
			resolved = { ...resolved, error: m.l10n_state_lane_agent_no_longer_waiting() };
		}
		if (resolved.error) {
			this.noticeWithoutCard(
				proposal,
				'warning',
				resolved.laneId || choice === 'main' ? resolved.error : m.corsia_proposal_error({ error: resolved.error })
			);
		}
		const { [key]: _done, ...rest } = this.proposals;
		this.proposals = rest;
		this.resolvedProposals = { ...this.resolvedProposals, [key]: resolved };
	}

	/**
	 * Mostra nella chat della Principale la revisione del brief di un prototipo
	 * Lab. Torna `null` quando la scheda e' aperta e aspetta il clic; altrimenti
	 * la risposta immediata per il bridge. Non tocca le altre domande (`ask`).
	 */
	private async openPlanReview(
		project: Project,
		payload: CorsieBridgePayload,
		body: Record<string, unknown>
	): Promise<BridgeResponse | null> {
		const reply = (response: BridgeResponse): BridgeResponse => this.withProject(project, response);
		const ref = text(body.prototipo);
		if (!ref) return reply({ ok: false, text: m.l10n_state_lane_required_field({ field: 'prototipo' }) });

		const labLanes = this.lanes(project).filter((lane) => lane.kind === 'lab');
		const resolved = resolveLaneRef(labLanes, ref);
		if (resolved.kind === 'ambiguous') {
			return reply({
				ok: false,
				text: `Piu' prototipi si chiamano "${ref}": usa l'id.\n${resolved.matches.map((lane) => `- ${lane.laneId}: ${lane.title}`).join('\n')}`
			});
		}
		if (resolved.kind === 'missing') {
			const other = resolveLaneRef(this.lanes(project).filter((lane) => lane.kind === 'git'), ref);
			if (other.kind === 'found') {
				return reply({ ok: false, text: m.l10n_state_lane_plan_review_not_lab({ ref }) });
			}
			return reply({
				ok: false,
				text: m.l10n_state_lane_not_found({ ref, choices: describeLaneChoices(labLanes) })
			});
		}
		const lane = resolved.lane;
		const baseDetails = {
			corsia: lane.laneId,
			titolo: lane.title,
			prototipo: lane.labPrototypeId ?? null
		};
		if (lane.status === 'closed' || lane.status === 'archived') {
			return reply({
				ok: true,
				text: m.l10n_state_lane_plan_review_lane_closed({ title: lane.title }),
				details: { ...baseDetails, stato: 'corsia_chiusa' }
			});
		}
		const session = sessionRegistry.getLaneSession(project.id, lane.laneId);
		if (!session) {
			return reply({
				ok: true,
				text: m.l10n_state_lane_plan_review_no_session({ title: lane.title }),
				details: { ...baseDetails, stato: 'nessuna_sessione' }
			});
		}
		const plan = session.plan;
		const review = plan.review;
		const doc = plan.openDoc;
		if (!plan.isLab || !review || !doc) {
			if (session.pendingUi) {
				// Guardia esplicita: la domanda resta all'utente nel prototipo.
				return reply({
					ok: true,
					text: m.l10n_state_lane_plan_review_other_question({ title: lane.title }),
					details: { ...baseDetails, stato: 'altra_domanda' }
				});
			}
			return reply({
				ok: true,
				text: m.l10n_state_lane_plan_review_none({ title: lane.title }),
				details: { ...baseDetails, stato: 'nessuna_revisione' }
			});
		}

		const key = text(body.toolCallId) ?? payload.requestId;
		if (!body.toolCallId || this.planReviews[key] || this.resolvedPlanReviews[key]) {
			return reply({ ok: false, text: m.l10n_state_lane_plan_review_failed_generic() });
		}
		const alreadyOpen = Object.values(this.planReviews).some(
			(item) =>
				item.projectId === project.id &&
				item.laneId === lane.laneId &&
				item.planRequestId === review.requestId
		);
		if (alreadyOpen) {
			return reply({
				ok: false,
				text: m.l10n_state_lane_plan_review_already_open({ title: lane.title }),
				details: { ...baseDetails, stato: 'gia_aperta' }
			});
		}
		this.planReviews = {
			...this.planReviews,
			[key]: {
				key,
				requestId: payload.requestId,
				projectId: project.id,
				laneId: lane.laneId,
				laneTitle: lane.title,
				prototypeId: lane.labPrototypeId ?? null,
				planRequestId: review.requestId,
				title: doc.request.title,
				planFilePath: doc.request.planFilePath,
				content: plan.finalContent(doc),
				createdAt: Date.now(),
				resolving: false
			}
		};
		return null;
	}

	// Se l'utente decide direttamente nel Lab, libera anche l'agente chiamante.
	// Non inoltrare mai una decisione ad un'altra richiesta o dopo il timeout.
	watchPlanReviews(): () => void {
		let next = Infinity;
		for (const pending of Object.values(this.planReviews)) {
			if (pending.resolving) continue;
			const session = sessionRegistry.getLaneSession(pending.projectId, pending.laneId);
			const remaining = pending.createdAt + 30 * 60_000 - Date.now();
			if (remaining > 0 && session?.plan.review?.requestId === pending.planRequestId) {
				next = Math.min(next, remaining);
				continue;
			}
			const { [pending.key]: _old, ...rest } = this.planReviews;
			this.planReviews = rest;
			void this.respond(pending.requestId, { ok: false, text: m.plan_review_none() });
		}
		const timer = Number.isFinite(next) ? setTimeout(() => this.watchPlanReviews(), next) : undefined;
		return () => clearTimeout(timer);
	}
	/** Clic dell'utente sulla scheda di revisione mostrata nella chat della Principale. */
	async resolvePlanReview(key: string, decision: PlanReviewChoice): Promise<void> {
		const pending = this.planReviews[key];
		if (!pending || pending.resolving) return;
		const feedback = decision.action === 'refine' ? decision.feedback.trim() : '';
		if (decision.action === 'refine' && !feedback) return;
		this.planReviews = { ...this.planReviews, [key]: { ...pending, resolving: true } };

		const mode: PlanReviewMode | undefined =
			decision.action === 'approve' ? (decision.mode === 'compact' ? 'compact' : 'keep') : undefined;
		const baseDetails = {
			corsia: pending.laneId,
			titolo: pending.laneTitle,
			prototipo: pending.prototypeId,
			progetto: pending.projectId
		};
		const failed = (error?: string): { resolved: ResolvedPlanReview; response: BridgeResponse } => {
			const message = error || m.l10n_state_lane_plan_review_failed_generic();
			return {
				resolved: {
					key,
					action: decision.action,
					ok: false,
					error: message,
					...(mode ? { mode } : {})
				},
				response: {
					ok: false,
					text: m.l10n_state_lane_plan_review_failed({ error: message }),
					details: { ...baseDetails, azione: decision.action, esito: 'errore', errore: message }
				}
			};
		};

		const project = projectStore.projects.find((p) => p.id === pending.projectId);
		const session = project ? sessionRegistry.getLaneSession(pending.projectId, pending.laneId) : undefined;
		let resolved: ResolvedPlanReview;
		let response: BridgeResponse;
		if (!session) {
			({ resolved, response } = failed(
				m.l10n_state_lane_plan_review_session_gone({ title: pending.laneTitle })
			));
		} else {
			try {
				let outcome: PlanReviewActionOutcome;
				if (decision.action === 'approve') {
					outcome = await session.plan.approveForHost(
						mode ?? 'keep',
						pending.planRequestId,
						pending.content
					);
					if (outcome.ok) {
						const modeLabel =
							mode === 'compact'
								? m.l10n_state_lane_plan_review_mode_compact()
								: m.l10n_state_lane_plan_review_mode_keep();
						resolved = {
							key,
							action: 'approve',
							ok: true,
							mode: mode ?? 'keep',
							savedPath: outcome.savedPath ?? null
						};
						response = {
							ok: true,
							text: m.l10n_state_lane_plan_review_approved({
								title: pending.laneTitle,
								mode: modeLabel
							}),
							details: {
								...baseDetails,
								azione: 'approva',
								esito: 'approvato',
								modalita: mode ?? 'keep',
								brief: outcome.savedPath ?? null
							}
						};
					} else {
						({ resolved, response } = failed(outcome.error));
					}
				} else if (decision.action === 'refine') {
					outcome = await session.plan.refineForHost(
						feedback,
						pending.planRequestId,
						pending.content
					);
					if (outcome.ok) {
						resolved = { key, action: 'refine', ok: true };
						response = {
							ok: true,
							text: m.l10n_state_lane_plan_review_refined({ title: pending.laneTitle }),
							details: { ...baseDetails, azione: 'modifiche', esito: 'inviate' }
						};
					} else {
						({ resolved, response } = failed(outcome.error));
					}
				} else {
					outcome = await session.plan.cancelForHost(pending.planRequestId);
					if (outcome.ok) {
						resolved = { key, action: 'cancel', ok: true };
						response = {
							ok: true,
							text: m.l10n_state_lane_plan_review_closed({ title: pending.laneTitle }),
							details: { ...baseDetails, azione: 'chiudi', esito: 'chiusa' }
						};
					} else {
						({ resolved, response } = failed(outcome.error));
					}
				}
			} catch (error) {
				({ resolved, response } = failed(errorMessage(error)));
			}
		}

		const delivered = await this.respond(pending.requestId, response);
		if (!delivered && resolved.ok) {
			// La decisione resta valida: il bridge non ascolta piu' (attesa scaduta o agente fermato).
			resolved = { ...resolved, warning: m.l10n_state_lane_agent_no_longer_waiting() };
		}
		if (!resolved.ok) {
			this.noticeWithoutCard(pending, 'warning', m.corsia_review_error({ error: resolved.error ?? '—' }));
		} else if (resolved.warning) {
			this.noticeWithoutCard(pending, 'warning', resolved.warning);
		}
		const { [key]: _done, ...rest } = this.planReviews;
		this.planReviews = rest;
		this.resolvedPlanReviews = { ...this.resolvedPlanReviews, [key]: resolved };
	}

	private async createProposedLane(
		project: Project,
		proposal: PendingLaneProposal
	): Promise<{ laneId: string; title: string; dispatched: boolean } | { error: string }> {
		if (!project.canonicalProjectPath) return { error: m.l10n_state_lane_project_no_git() };
		try {
			if (proposal.obiettivo) {
				// Il clic dell'utente e' gia' la conferma: parte subito, senza coda.
				const created = await this.createGoalTask(project, proposal.obiettivo, null);
				if ('error' in created) return { error: created.error };
				if (!this.host) return { error: m.l10n_state_lane_not_ready_short() };
				const outcome = await this.host.dispatchTaskInNewLane(project, created.taskId, { follow: false });
				if (outcome.kind === 'started') {
					return { laneId: outcome.lane.laneId, title: outcome.lane.title, dispatched: true };
				}
				if (outcome.kind === 'awaiting-consent') {
					return { error: m.l10n_state_lane_awaiting_local_files() };
				}
				return { error: outcome.message };
			}
			const title = proposal.motivo.length > 48 ? `${proposal.motivo.slice(0, 47)}\u2026` : proposal.motivo;
			const lane = await laneOrchestrator.createNewLane(project, {
				origin: 'manual',
				surface: 'gui',
				title: title || undefined,
				activate: true
			});
			if (projectStore.activeId !== project.id) projectStore.setActive(project.id);
			await laneOrchestrator.switchLane(project.id as ProjectId, lane.laneId);
			return { laneId: lane.laneId, title: lane.title, dispatched: false };
		} catch (error) {
			return { error: errorMessage(error) };
		}
	}

}

export const agentLanes = new AgentLaneService();
