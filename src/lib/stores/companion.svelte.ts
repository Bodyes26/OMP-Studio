import { emit, invoke, listen, type UnlistenFn } from '#lib/backend/ipc.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { projectStore, type Project } from './projects.svelte';
import { pathKey } from '#lib/utils/paths.ts';
import { settingsStore, type TaskDefaults } from './settings.svelte';
import { modelSettingsStore, STANDARD_ROLES, splitModelSelector } from './modelSettings.svelte';
import {
	parseProjectTaskFile,
	serializeProjectTasksFile,
	initializeTaskFields,
	type TaskDeliveryReceipts,
	type StudioTask,
	type StudioTaskOptions
} from './taskSerialization';
import { createDirectiveSnapshot, directiveDisplayName, directiveDisplayDescription } from './taskDirectives';
import { removeAttentionRequest, upsertAttentionRequest } from './companionAttention';
import { broadcastToWindows, listenFromWindows } from './windowBridge';
import type { AvailableCommand, ImageContent } from '#lib/agent/wire.ts';
import type { ImageRef } from '#lib/agent/userImages.ts';
import { m as messages } from '#lib/paraglide/messages.js';
import { promptBus, type PromptRequest } from '#lib/agent/promptBus.ts';
import { agentControl } from '#lib/agentAccess/control.svelte.ts';
import type { PromptAnswer } from '#lib/agent/askAnswers.ts';
import type { AskFormRequest, AskFormDraft, AskFormSubmission } from '#lib/agent/askForm.ts';
import { copyAskFormDraft } from '#lib/agent/askForm.ts';
import {
	CompanionConversationError,
	type CompanionAssistantReference,
	type CompanionConversationSnapshot,
	type CompanionConversationTarget,
	type CompanionConversationFailureCode
} from '#lib/companion/conversation.ts';
interface ConversationHostResponse {
	correlationId: string;
	snapshot?: CompanionConversationSnapshot;
	ok?: boolean;
	error?: { code: CompanionConversationFailureCode; message: string };
}

export interface RecentChatMessage {
	role: 'user' | 'assistant' | 'tool';
	text: string;
	timestamp?: number;
}

/**
 * Richiesta interattiva cosi' come viaggia verso la finestra companion.
 *
 * Ricalca i campi di `extension_ui_request` che servono a rispondere senza
 * tornare nella finestra principale: la domanda sta in `title` (con i
 * marcatori `(k/N)`), `message` e' il dettaglio facoltativo, `optionDetails`
 * porta le descrizioni delle opzioni e `placeholder`/`prefill` servono ai
 * metodi `input` ed `editor`, che si rispondono con testo libero.
 */
export interface PendingUiPayload {
	kind: string;
	requestId: string;
	laneId?: string | null;
	title?: string;
	message?: string;
	options?: string[];
	optionDetails?: { description?: string }[];
	method?: 'select' | 'confirm' | 'input' | 'editor' | 'ask' | 'form';
	placeholder?: string;
	prefill?: string;
	deadline?: number;
	questions?: unknown[];
	questionIndex?: number;
	totalQuestions?: number;
	form?: AskFormRequest | null;
	formDraft?: AskFormDraft | null;
	blockedQuota?: {
		reasonKind: 'quota_exhausted' | 'provider_error';
		rawError?: string;
		failedProvider?: string;
		failedModelId?: string;
		failedSelector?: string;
		suggestedModel?: {
			selector: string;
			modelName: string;
			roleLabel?: string;
			provider: string;
			modelId: string;
		} | null;
		availableRecoveryModels?: Array<{
			selector: string;
			modelName: string;
			roleLabel?: string;
			provider: string;
			modelId: string;
		}>;
	};
}

export interface AttentionRequest {
	projectId: string;
	laneId?: string | null;
	laneTitle?: string | null;
	projectName: string;
	projectHue: number;
	modelName?: string;
	recentMessages: RecentChatMessage[];
	pendingUi: PendingUiPayload;
}

/**
 * Modello e provider realmente in uso da un progetto, calcolati nella finestra
 * principale (l'unica che possiede le sessioni) e trasmessi alla companion.
 * Lo stato dell'agente viaggia dentro la corsia principale del progetto.
 */
export interface CompanionProjectRuntime {
	projectId: string;
	provider?: string;
	modelId?: string;
	modelLabel?: string;
	credentialPin?: string;
	/** True quando la finestra principale puo' avviare un task in coda. */
	canRunTask?: boolean;
	/** Motivo del blocco, se `canRunTask` e' falso. */
	runBlockReason?: string;
	/**
	 * Ultima riga di attivita' dell'agente: l'intento del tool in corso
	 * mentre lavora, l'inizio della risposta quando ha finito (CPN-008). E' la
	 * differenza tra una card che dice "Completato" e una che dice cosa e'
	 * stato completato.
	 */
	activity?: { text: string; at: number; kind: 'intent' | 'assistant' };
	/** Heads-up non ancora visto (Gate R40): serve alla proiezione remota, la companion non lo mostra (CPN-008). */
	headsUp?: string;
	/** Riferimento all'ultimo messaggio completato dell'assistente per Companion 2.0. */
	latestAssistant?: CompanionAssistantReference;
	/** Suggerimenti generati sull'ultima risposta, gli stessi del composer della chat (CPN-007). */
	suggestions?: string[];
	availableCommands?: AvailableCommand[];
}

/** Progetto locale registrato ma non aperto in Studio (CPN-002). */
export interface CompanionClosedProject {
	name: string;
	label?: string | null;
	hue: number;
	path: string;
	taskDefaults?: Partial<TaskDefaults> | null;
}

export interface CompanionStateDto {
	isPinned: boolean;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
}

export interface QuickTaskAiParsed {
	projectPath?: string | null;
	projectName?: string | null;
	taskPrompt: string;
	role?: string | null;
	modelSelector?: string | null;
	directiveIds: string[];
	ambiguities: string[];
}

function closedLocalProjects(): CompanionClosedProject[] {
	const open = new Set(
		projectStore.localProjects.flatMap((p) => (p.canonicalProjectPath ? [pathKey(p.canonicalProjectPath)] : []))
	);
	return projectStore.registeredProjectMetadata
		.filter((meta) => !open.has(pathKey(meta.path)))
		.sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0))
		.map((meta) => ({
			name: meta.name,
			label: meta.label,
			hue: meta.hue ?? 200,
			path: meta.path,
			taskDefaults: meta.taskDefaults ? $state.snapshot(meta.taskDefaults) : null
		}));
}

class CompanionStore {
	isCompanionWindow = $state(false);
	isPinned = $state(false);
	attentionRequests = $state<AttentionRequest[]>([]);
	private syncedProjects = $state<Project[] | null>(null);

	get projects() {
		// Lo snapshot vuoto e' autorevole quanto uno con progetti aperti.
		return this.syncedProjects ?? projectStore.projects;
	}
	/** Copie dello stesso progetto gia' rappresentate da un'altra voce (CPN-009). */
	private secondaryCopies = $state.raw<string[]>([]);

	/** Destinazioni di un nuovo task: una voce per progetto, come nella barra. */
	get taskProjects(): Project[] {
		return this.projects.filter((p) => !p.external && !this.secondaryCopies.includes(p.id));
	}
	/** Solo nella finestra Companion: la principale legge il proprio catalogo. */
	closedProjects = $state.raw<CompanionClosedProject[]>([]);
	/** Progetti chiusi la cui cartella non esiste piu' (solo finestra principale). */
	private missingClosed = new Set<string>();
	projectRuntimes = $state<CompanionProjectRuntime[]>([]);
	isParsingTask = $state(false);
	parseError = $state<string | null>(null);
	/**
	 * Vero quando la finestra companion e' sullo schermo. Lo sa anche la
	 * finestra principale, che su questo decide se trasmettere: la riga di
	 * attivita' cambia a ogni tool e trasmetterla a una finestra nascosta e'
	 * lavoro pagato da chi sta compilando altrove.
	 */
	isCompanionVisible = $state(false);

	private unlisteners: UnlistenFn[] = [];
	private initialized = false;
	/** Ultimo elenco pubblicato dalla finestra principale, ritrasmesso alle risincronizzazioni. */
	private publishedRuntimes: CompanionProjectRuntime[] = [];

	constructor() {
		if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
			try {
				const current = getCurrentWindow();
				this.isCompanionWindow = current.label === 'companion';
			} catch {
				this.isCompanionWindow = false;
			}
			void this.init();
		}
	}

	async init() {
		if (this.initialized) return;
		this.initialized = true;

		// Carica stato salvato (pinnato o no)
		try {
			const saved = await invoke<CompanionStateDto>('get_companion_state');
			if (saved) {
				this.isPinned = saved.isPinned ?? false;
			}
		} catch (err) {
			console.warn(messages.ui_ts_companion_companionstore_caricamento_stato_companion_fallito_5487(), err);
		}

		// Ascolta eventi sincronizzazione inter-finestra
		try {
			// I tre canali di stato viaggiano nella busta di `windowBridge`:
			// `emit` consegna anche al mittente, e la finestra principale --
			// che e' la sorgente -- si riapplicava il proprio payload. Passato
			// da JSON quel payload perde le chiavi con valore `undefined`,
			// quindi il confronto lo giudicava diverso dallo stato appena
			// pubblicato: l'effetto riscriveva, ritrasmetteva e la Companion
			// ridisegnava la card a ogni giro, senza fermarsi.
			const u1 = await listenFromWindows<AttentionRequest[]>(
				'studio-attention-update',
				(payload) => {
					this.attentionRequests = payload ?? [];
				}
			);
			if (u1) this.unlisteners.push(u1);

			const u2 = await listenFromWindows<Project[]>('studio-projects-update', (payload) => {
				this.syncedProjects = payload ?? [];
			});
			if (u2) this.unlisteners.push(u2);

			const uClosed = await listenFromWindows<CompanionClosedProject[]>('studio-closed-projects', (payload) => {
				this.closedProjects = payload ?? [];
			});
			if (uClosed) this.unlisteners.push(uClosed);

			const uCopies = await listenFromWindows<string[]>('studio-secondary-copies', (payload) => {
				this.secondaryCopies = payload ?? [];
			});
			if (uCopies) this.unlisteners.push(uCopies);

			const u4 = await listenFromWindows<CompanionProjectRuntime[]>(
				'studio-project-runtime',
				(payload) => {
					this.projectRuntimes = payload ?? [];
				}
			);
			if (u4) this.unlisteners.push(u4);

			const u3 = await listen('studio-request-attention-sync', () => {
				if (!this.isCompanionWindow) {
					this.broadcastState();
					void this.checkClosedProjects();
				}
			});
			this.unlisteners.push(u3);

			// Il pin si comanda sia dalla TopBar sia dall'header della Companion:
			// l'evento arriva da Rust dopo la scrittura su disco, cosi' entrambe
			// le finestre mostrano lo stesso stato.
			const u5 = await listen<boolean>('companion-pinned-changed', (event) => {
				this.isPinned = event.payload === true;
			});
			this.unlisteners.push(u5);

			// Visibilita' della companion: Rust la annuncia a tutte le finestre
			// mostrandola (`companion-summon`) e nascondendola.
			const u6 = await listen('companion-summon', () => {
				this.isCompanionVisible = true;
			});
			this.unlisteners.push(u6);

			const u7 = await listen('companion-hidden', () => {
				this.isCompanionVisible = false;
			});
			this.unlisteners.push(u7);
			// Sincronizzazione continua con PromptBus
			const uPrompt = promptBus.subscribe((pendings) => {
				if (this.isCompanionWindow) {
					this.syncWithPromptBus(pendings);
				}
			});
			this.unlisteners.push(uPrompt);


			if (this.isCompanionWindow) {
				this.syncWithPromptBus(promptBus.getPendings());
				this.requestSync();
			} else {
				// La richiesta iniziale della Companion puo' arrivare mentre i
				// progetti persistiti sono ancora vuoti. A lettura completata
				// la finestra principale ribatte lo snapshot definitivo:
				// nessuna finestra resta dipendente dall'ordine dei listener.
				void projectStore.init().then(() => {
					this.broadcastState();
					return this.checkClosedProjects();
				});
			}
		} catch (err) {
			console.warn(messages.ui_ts_companion_companionstore_registrazione_listener_fallita_342a(), err);
		}
	}

	/** Chiede alla finestra principale lo snapshot inter-finestra corrente. */
	requestSync() {
		if (!this.isCompanionWindow) return;
		void emit('studio-request-attention-sync');
	}

	destroy() {
		for (const u of this.unlisteners) u();
		this.unlisteners = [];
	}

	/**
	 * Notifica a tutte le finestre lo stato attuale dei progetti e delle attenzioni.
	 * I runtime si possono omettere quando li manda gia' `publishProjectRuntimes`,
	 * per non trasmetterli due volte (PERF-020).
	 */
	broadcastState(includeRuntimes = true) {
		void broadcastToWindows('studio-attention-update', $state.snapshot(this.attentionRequests));
		void broadcastToWindows('studio-projects-update', $state.snapshot(projectStore.projects.filter((p) => !p.external)));
		void broadcastToWindows('studio-secondary-copies', this.secondaryCopies);
		this.broadcastClosedProjects();
		if (includeRuntimes) void broadcastToWindows('studio-project-runtime', this.publishedRuntimes);
	}

	private broadcastClosedProjects() {
		void broadcastToWindows(
			'studio-closed-projects',
			closedLocalProjects().filter((p) => !this.missingClosed.has(pathKey(p.path)))
		);
	}

	/**
	 * Il catalogo ricorda anche cartelle spostate o cancellate: sceglierle con
	 * `#` farebbe fallire il salvataggio (CPN-009). Si ricontrolla a ogni
	 * richiesta della Companion, non a ogni trasmissione dello stato.
	 */
	private async checkClosedProjects(): Promise<void> {
		const paths = closedLocalProjects().map((p) => p.path);
		if (paths.length === 0) return;
		try {
			const checks = await invoke<{ path: string; exists: boolean; isDir: boolean }[]>('project_paths_check', { paths });
			this.missingClosed = new Set(checks.filter((c) => !c.exists || !c.isDir).map((c) => pathKey(c.path)));
			this.broadcastClosedProjects();
		} catch (err) {
			console.warn('Controllo cartelle dei progetti chiusi non riuscito:', err);
		}
	}

	/** Copie da non ripetere con `#` (solo finestra principale, che conosce i gruppi della barra). */
	publishSecondaryCopies(ids: string[]) {
		if (ids.length === this.secondaryCopies.length && ids.every((id, i) => id === this.secondaryCopies[i])) return;
		this.secondaryCopies = ids;
		void broadcastToWindows('studio-secondary-copies', ids);
	}

	/** «OK» su una risposta: la segna letta nella finestra principale (CPN-001). */
	async markAnswerRead(sessionId: string, completionId: string): Promise<void> {
		await emit('studio-answer-read', { sessionId, completionId });
	}

	/**
	 * Pubblica modello e provider per progetto (solo finestra principale).
	 * L'elenco viene memorizzato perche' la companion, riaprendosi, chiede una
	 * risincronizzazione e deve ricevere anche i runtime, non solo le attenzioni.
	 */
	publishProjectRuntimes(list: CompanionProjectRuntime[]) {
		this.publishedRuntimes = list;
		this.projectRuntimes = list;
		void broadcastToWindows('studio-project-runtime', list);
	}

	/**
	 * Registra una richiesta di attenzione per un progetto (chiamata dalla finestra main).
	 *
	 * Il chiamante e' un `$effect` che rilegge `attentionRequests`: si scrive
	 * solo quando lo stato cambia davvero, altrimenti l'effetto invaliderebbe
	 * la propria dipendenza e si richiamerebbe all'infinito.
	 */
	setAttentionRequest(request: AttentionRequest) {
		const next = upsertAttentionRequest(this.attentionRequests, request);
		if (!next) return;
		this.attentionRequests = next;
		this.broadcastState();
	}

	/** Rimuove la richiesta di attenzione quando risolta. Converge come `setAttentionRequest`. */
	clearAttentionRequest(projectId: string, laneId?: string | null, requestId?: string) {
		const next = removeAttentionRequest(this.attentionRequests, projectId, laneId, requestId);
		if (!next) return;
		this.attentionRequests = next;
		this.broadcastState();
	}

	/** Invia la risposta all'agente in background (tramite PromptBus o evento fallback). */
	async respondUi(
		projectId: string,
		response: unknown,
		laneId?: string | null,
		requestId?: string | null,
		sessionId?: string | null
	) {
		if (!requestId) this.clearAttentionRequest(projectId, laneId);
		if (requestId && promptBus.hasPending(requestId)) {
			const handled = await promptBus.resolveRequest(requestId, response as PromptAnswer, {
				projectId,
				laneId: laneId ?? undefined,
				sessionId: sessionId ?? undefined
			});
			if (handled) this.clearAttentionRequest(projectId, laneId, requestId);
			return;
		}
		if (requestId) {
			// Una domanda scaduta e sostituita da una nuova nella stessa corsia:
			// ripiegare sull'unica pendente consegnerebbe a quella nuova la
			// risposta destinata alla vecchia (ASK-009). Si fallisce chiusi.
			return;
		}
		if (laneId) {
			const pendings = promptBus.getPendingsForLane(projectId, laneId);
			if (pendings.length === 1) {
				const handled = await promptBus.resolveRequest(pendings[0].requestId, response as PromptAnswer, {
					projectId,
					laneId,
					sessionId: sessionId ?? undefined
				});
				if (handled) return;
			}
		} else {
			const pendings = promptBus.getPendingsForProject(projectId);
			if (pendings.length === 1) {
				const handled = await promptBus.resolveRequest(pendings[0].requestId, response as PromptAnswer, {
					projectId,
					sessionId: sessionId ?? undefined
				});
				if (handled) return;
			}
		}
		await emit('studio-respond-ui', {
			projectId,
			laneId: laneId ?? undefined,
			requestId: requestId ?? undefined,
			sessionId: sessionId ?? undefined,
			response
		});
	}

	/** Invia la risposta all'agente tramite requestId esatto su PromptBus (first-response-wins). */
	async respondPrompt(requestId: string, answer: PromptAnswer, laneId?: string | null): Promise<boolean> {
		const req = promptBus.getRequest(requestId);
		const handled = await promptBus.resolveRequest(requestId, answer, { laneId: laneId ?? undefined });
		if (handled && req) this.clearAttentionRequest(req.projectId, req.laneId ?? laneId, requestId);
		return handled;
	}
	/** Aggiorna la bozza del modulo su PromptBus e nello stato locale. */
	updateFormDraft(requestId: string, draft: AskFormDraft) {
		const bus = promptBus as unknown as { updateFormDraft?: (id: string, d: AskFormDraft) => void };
		if (typeof bus.updateFormDraft === 'function') {
			bus.updateFormDraft(requestId, draft);
		}
		const req = this.attentionRequests.find((r) => r.pendingUi?.requestId === requestId);
		if (req && req.pendingUi) {
			req.pendingUi.formDraft = copyAskFormDraft(draft);
		}
	}

	/** Recupera la bozza corrente del modulo se presente. */
	getFormDraft(requestId: string): AskFormDraft | undefined {
		const bus = promptBus as unknown as { getFormDraft?: (id: string) => AskFormDraft | undefined };
		if (typeof bus.getFormDraft === 'function') {
			const busDraft = bus.getFormDraft(requestId);
			if (busDraft) return busDraft;
		}
		const req = this.attentionRequests.find((r) => r.pendingUi?.requestId === requestId);
		return req?.pendingUi?.formDraft ?? req?.pendingUi?.form?.draft ?? undefined;
	}

	/** Invia la risposta del form ask HTML attraverso il promptBus autoritativo. */
	async submitAskForm(
		projectId: string,
		submission: AskFormSubmission,
		laneId?: string | null,
		requestId?: string | null
	): Promise<boolean> {
		const targetReqId =
			requestId ??
			this.attentionRequests.find(
				(r) => r.projectId === projectId && (!laneId || (r.laneId ?? 'main') === laneId)
			)?.pendingUi?.requestId;
		const answer = { action: 'form' as const, submission };
		if (targetReqId) {
			// Attende l'ack autoritativo dell'owner su promptBus: nessun fallback cieco
			// a respondUi in caso di risoluzione in-flight o fallita, per evitare doppi invii.
			return await this.respondPrompt(targetReqId, answer as unknown as PromptAnswer, laneId);
		}
		await this.respondUi(projectId, answer, laneId, targetReqId);
		return true;
	}

	/** Invia la richiesta di cambio modello e ripresa (one-click) per quota bloccata. */
	async resolveQuotaBlocked(
		projectId: string,
		targetSelector?: string,
		thinkingLevel?: string,
		laneId?: string | null
	) {
		this.clearAttentionRequest(projectId, laneId);
		await emit('studio-resolve-quota-blocked', {
			projectId,
			laneId: laneId ?? undefined,
			targetSelector,
			thinkingLevel
		});
	}

	/** Rimette la sessione in coda: riprende con `/retry` al reset della quota. */
	async waitQuotaReset(projectId: string, laneId?: string | null) {
		this.clearAttentionRequest(projectId, laneId);
		await emit('studio-wait-quota-reset', { projectId, laneId: laneId ?? undefined });
	}

	/** Archivia l'avviso di blocco quota senza eseguire switch o ripresa. */
	async dismissQuotaBlocked(projectId: string, laneId?: string | null) {
		this.clearAttentionRequest(projectId, laneId);
		await emit('studio-dismiss-quota-blocked', { projectId, laneId: laneId ?? undefined });
	}

	/**
	 * Sincronizza lo stato delle richieste di attenzione con i prompt pendenti sul PromptBus.
	 * Garantisce che all'apertura tardiva della Companion le domande pendenti siano
	 * immediatamente renderizzate, e che le domande risolte vengano rimosse.
	 */
	private syncWithPromptBus(all: PromptRequest[]) {
		// Le domande di una conversazione condotta da un client le gira lui (R-AGA-26).
		const pendings = all.filter((pending) => !agentControl.controllerOf(pending.sessionId));
		if (pendings.length === 0) {
			const nonAsk = this.attentionRequests.filter((r) => r.pendingUi.kind !== 'ask');
			if (nonAsk.length !== this.attentionRequests.length) {
				this.attentionRequests = nonAsk;
			}
			return;
		}
		for (const p of pendings) {
			const pLane = (p.laneId ?? 'main').toLowerCase();
			const existing = this.attentionRequests.find(
				(r) =>
					r.projectId.toLowerCase() === p.projectId.toLowerCase() &&
					(r.laneId ?? 'main').toLowerCase() === pLane
			);
			const pExt = p as unknown as { form?: AskFormRequest | null; formDraft?: AskFormDraft | null };
			if (existing && pExt.formDraft && existing.pendingUi.formDraft !== pExt.formDraft) {
				existing.pendingUi.formDraft = pExt.formDraft;
			}
			const laneId = p.laneId ?? 'main';
			const promptLabel = p.laneLabel?.trim() ?? '';
			const fallbackTitle = laneId !== 'main' ? laneId : messages.lanestrip_tab_main();
			const laneTitle = promptLabel || fallbackTitle;
			// Un'etichetta vera gia' arrivata dalla finestra principale non si
			// sovrascrive con una di ripiego; solo il ripiego si corregge.
			const unresolved = !existing?.laneTitle || existing.laneTitle === fallbackTitle;
			if (
				!existing ||
				existing.pendingUi.requestId !== p.requestId ||
				existing.pendingUi.title !== p.title ||
				(promptLabel !== '' && existing.laneTitle !== laneTitle && unresolved)
			) {
				const project = this.projects.find((prj) => prj.id.toLowerCase() === p.projectId.toLowerCase()) ?? {
					id: p.projectId,
					name: p.projectId,
					hue: 200
				};
				const attentionReq: AttentionRequest = {
					projectId: project.id,
					laneId,
					laneTitle,
					projectName: project.name,
					projectHue: (project as Project).hue ?? 200,
					recentMessages: existing?.recentMessages ?? [],
					pendingUi: {
						kind: p.kind || 'ask',
						requestId: p.requestId,
						laneId,
						title: p.title,
						message: p.message,
						options: [...p.options],
						optionDetails: [...p.optionDetails],
						method: pExt.form ? 'form' : p.method,
						placeholder: p.placeholder,
						prefill: p.prefill,
						deadline: p.deadline,
						questions: p.questions,
						questionIndex: p.questionIndex,
						totalQuestions: p.totalQuestions,
						form: pExt.form ?? null,
						formDraft: pExt.formDraft ?? null
					}
				};
				const next = upsertAttentionRequest(this.attentionRequests, attentionReq);
				if (next) this.attentionRequests = next;
			}
		}

		const activeKeys = new Set(
			pendings.map((p) => `${p.projectId.toLowerCase()}\u0000${(p.laneId ?? 'main').toLowerCase()}`)
		);
		const filtered = this.attentionRequests.filter((r) => {
			if (r.pendingUi.kind !== 'ask') return true;
			const key = `${r.projectId.toLowerCase()}\u0000${(r.laneId ?? 'main').toLowerCase()}`;
			return activeKeys.has(key);
		});
		if (filtered.length !== this.attentionRequests.length) {
			this.attentionRequests = filtered;
		}
	}
	/**
	 * Commuta la modalita' tra Spotlight (effimera) e Widget (pinnata persistente).
	 *
	 * Non invia geometria: la legge Rust dalla finestra vera. Inviarla da qui
	 * significava perderla ogni volta che il pin partiva dalla TopBar della
	 * finestra principale, che non conosce le dimensioni della Companion.
	 */
	async setPinned(pinned: boolean) {
		this.isPinned = pinned;
		try {
			await invoke('set_companion_pinned', { pinned });
		} catch (err) {
			console.warn(messages.ui_ts_companion_companionstore_salvataggio_stato_pinned_fallito_4cfb(), err);
		}
	}

	/** Apre o mostra la finestra companion. */
	async toggleCompanion() {
		try {
			await invoke('toggle_companion_window');
		} catch (err) {
			console.error(messages.ui_ts_companion_companionstore_toggle_finestra_companion_fallito_870b(), err);
		}
	}

	/**
	 * Uscita animata della vista companion, registrata dalla finestra stessa:
	 * ogni percorso di chiusura (Esc, blur, auto-hide, X, focus progetto,
	 * scorciatoia globale) passa da qui, quindi l'uscita e' una sola.
	 */
	private exitAnimation: { play: () => Promise<void>; cancel: () => void } | null = null;

	setExitAnimation(animation: { play: () => Promise<void>; cancel: () => void } | null) {
		this.exitAnimation = animation;
	}

	/** Nasconde la finestra companion dopo l'uscita animata. */
	async hideCompanion() {
		await this.exitAnimation?.play();
		try {
			await invoke('hide_companion_window');
		} catch (err) {
			// La finestra resta a vista: non deve restare dissolta.
			this.exitAnimation?.cancel();
			console.error(messages.ui_ts_companion_companionstore_chiusura_finestra_companion_fallita_4941(), err);
		}
	}

	/** Chiede alla finestra principale di avviare un task in coda. */
	async runTask(projectId: string, taskId: string, follow = false) {
		await emit('studio-run-task', { projectId, taskId, follow });
	}

	private requestConversation<T>(
		kind: 'load' | 'send',
		payload: Record<string, unknown>,
		decode: (response: ConversationHostResponse) => T
	): Promise<T> {
		const { promise, resolve, reject } = Promise.withResolvers<T>();
		const correlationId = crypto.randomUUID();
		let unlisten: UnlistenFn | null = null;
		let settled = false;
		const cleanup = () => {
			clearTimeout(timer);
			unlisten?.();
		};
		const fail = (error: unknown) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(error instanceof CompanionConversationError
				? error
				: new CompanionConversationError('failed', error instanceof Error ? error.message : String(error)));
		};
		const timer = setTimeout(() => fail(new CompanionConversationError(
			'unavailable',
			kind === 'send'
				? messages.l10n_state_companion_send_unconfirmed()
				: messages.l10n_state_companion_conversation_timeout()
		)), kind === 'send' ? 180_000 : 10_000);

		void listen<ConversationHostResponse>(`companion-${kind}-conversation-res`, (event) => {
			const response = event.payload;
			if (settled || response?.correlationId !== correlationId) return;
			if (response.error) {
				fail(new CompanionConversationError(response.error.code, response.error.message));
				return;
			}
			try {
				const result = decode(response);
				settled = true;
				cleanup();
				resolve(result);
			} catch (error) {
				fail(error);
			}
		}).then((listener) => {
			// Un listener arrivato dopo la scadenza non deve consegnare il messaggio.
			if (settled) {
				listener();
				return;
			}
			unlisten = listener;
			return emit(`companion-${kind}-conversation-req`, { ...payload, correlationId });
		}).catch(fail);
		return promise;
	}

	/**
	 * Carica lo snapshot della conversazione (ultimo messaggio assistente e capacita' di invio)
	 * per la corsia del progetto indicato. L'host principale risponde via IPC correlato;
	 * la webview Companion non carica il registro delle sessioni o l'orchestratore.
	 */
	async loadConversation(projectId: string, laneId = 'main'): Promise<CompanionConversationSnapshot> {
		return this.requestConversation('load', { projectId, laneId }, (response) => {
			if (!response.snapshot) throw new CompanionConversationError('failed', messages.l10n_state_companion_empty_response());
			return response.snapshot;
		});
	}

	/**
	 * Invia un messaggio o comando alla sessione della conversazione letta.
	 * Rifiuta rigorosamente l'invio se la sessione attiva e' cambiata o ambigua.
	 */
	async sendConversation(
		target: CompanionConversationTarget,
		text: string,
		images: ImageContent[] = [],
		imageRefs?: ImageRef[]
	): Promise<void> {
		return this.requestConversation('send', { target, text, images, imageRefs }, (response) => {
			if (response.ok !== true) throw new CompanionConversationError('failed', messages.l10n_state_companion_send_not_confirmed());
		});
	}

	/**
	 * Porta la finestra principale in primo piano sul progetto indicato.
	 *
	 * Serve al caso che la sola coda non copriva: un agente che ha finito e'
	 * "fermo" esattamente come uno in attesa di un compito, ma nel primo caso
	 * quello che vuoi e' leggere il risultato, non far partire altro lavoro.
	 * In modalita' Spotlight la companion si ritira: ha finito il suo compito.
	 */
	async focusProject(projectId: string) {
		await emit('studio-focus-project', { projectId });
		trackUsage('companion_focus', { source: 'companion' });
		if (!this.isPinned) await this.hideCompanion();
	}

	/**
	 * Adatta l'altezza della finestra al contenuto (solo Spotlight).
	 *
	 * Lato Rust il comando esce da solo quando la finestra e' pinnata: la
	 * geometria del widget la decide l'utente trascinandone il bordo.
	 */
	async fitToContent(height: number) {
		if (this.isPinned) return;
		try {
			await invoke('fit_companion_to_content', { height });
		} catch {
			// Finestra non ancora pronta o piattaforma senza ridimensionamento:
			// il layout resta valido, si perde solo l'adattamento.
		}
	}

	/**
	 * Esegue il parsing in linguaggio naturale di una riga di testo per creare un task.
	 */
	async parseQuickTask(input: string): Promise<QuickTaskAiParsed | null> {
		this.isParsingTask = true;
		this.parseError = null;

		try {
			await settingsStore.init();
			await modelSettingsStore.loadAll();

			// Prepara metadati progetti noti
			const knownProjects = this.taskProjects
				.flatMap((p) =>
					p.canonicalProjectPath
						? [{
								id: p.id,
								name: p.name,
								label: p.label,
								path: p.canonicalProjectPath
							}]
						: []
				);

			// Prepara direttive note
			const knownDirectives = settingsStore.taskDirectives
				.filter((d) => !d.hidden)
				.map((d) => ({
					id: d.id,
					name: directiveDisplayName(d),
					tag: d.tag,
					description: directiveDisplayDescription(d)
				}));

			const config = modelSettingsStore.config;
			const roles = STANDARD_ROLES
				.filter((role) => Boolean(config?.modelRoles?.[role.id]?.trim()))
				.map((role) => role.id);

			// Il catalogo completo vale decine di migliaia di caratteri: spedirlo intero
			// gonfiava il contesto del parser senza aggiungere nulla, perche' un task puo'
			// citare solo modelli che l'utente ha davvero configurato. Restano i modelli
			// assegnati ai ruoli, quelli del ciclo rapido e quelli delle catene di fallback.
			const catalogModels = [
				...Object.values(config?.modelRoles ?? {}),
				...(config?.cycleOrder ?? []),
				...Object.values(config?.fallbackChains ?? {}).flat()
			]
				.map((selector) => selector?.trim())
				.filter((selector): selector is string => Boolean(selector))
				.filter((selector, index, all) => all.indexOf(selector) === index);

			// Il parser e' un'estrazione JSON da una frase: gira sul modello del ruolo
			// `smol`, non su quello buono.
			const parserModel = config?.modelRoles?.smol?.trim() || undefined;

			const parsed = await invoke<QuickTaskAiParsed>('parse_quick_task_ai', {
				input,
				projects: knownProjects,
				directives: knownDirectives,
				roles,
				catalogModels,
				modelSelector: parserModel
			});

			return parsed;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.parseError = msg;
			return null;
		} finally {
			this.isParsingTask = false;
		}
	}

	/**
	 * La coda di un progetto di un'altra macchina la possiede la finestra
	 * principale (R-MI-15): la consegna all'host, o la tiene finche' torna in linea.
	 */
	private async queueRemoteTask(task: StudioTask): Promise<void> {
		const correlationId = crypto.randomUUID();
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		const unlisten = await listen<{ correlationId: string; error?: string }>('companion-remote-task-res', (event) => {
			if (event.payload?.correlationId !== correlationId) return;
			if (event.payload.error) reject(new Error(event.payload.error));
			else resolve();
		});
		const timer = setTimeout(
			() => reject(new Error(messages.l10n_state_companion_conversation_timeout())),
			10_000
		);
		try {
			await emit('companion-remote-task-req', { correlationId, task });
			await promise;
		} finally {
			clearTimeout(timer);
			unlisten();
		}
	}

	/**
	 * Salva il task interpretato nella coda del progetto target: il file
	 * .omp/tasks.json se e' di questa macchina, altrimenti la coda dell'host.
	 */
	async saveTask(parsed: QuickTaskAiParsed, images: ImageContent[] = [], imageRefs?: ImageRef[]): Promise<boolean> {
		if (!parsed.projectPath || (!parsed.taskPrompt.trim() && images.length === 0)) {
			this.parseError = messages.ui_ts_companion_percorso_progetto_o_contenuto_del_task_mancante_085e();
			return false;
		}

		try {
			// Il salvataggio ha bisogno dei ruoli configurati e dei selettori
			// del catalogo: sono letture di `config.yml` e `models.db`.
			// `loadAll` avvia anche `omp models --json`, un processo da
			// secondi, e teneva il primo salvataggio in attesa per nulla.
			await Promise.all([settingsStore.init(), modelSettingsStore.ensureConfigAndCatalog()]);

			// Prepara opzioni task
			const samePath = this.projects.filter(
				(p) =>
					p.canonicalProjectPath &&
					p.canonicalProjectPath.toLowerCase() === parsed.projectPath!.toLowerCase()
			);
			// Lo stesso percorso puo' esistere su due macchine: vale quello di qui.
			const project = samePath.find((p) => !projectStore.isRemote(p)) ?? samePath[0];
			const closed = project
				? undefined
				: this.closedProjects.find((p) => pathKey(p.path) === pathKey(parsed.projectPath!));
			const defaults = {
				...settingsStore.taskDefaults,
				...(project?.taskDefaults ?? closed?.taskDefaults ?? {})
			};
			const config = modelSettingsStore.config;
			// Senza ruolo scelto vale il ruolo predefinito dei task, risolto nel suo
			// modello come fa l'editor: senza `modelSelector` il task finiva in coda
			// senza ruolo, sul modello della sessione.
			const role = parsed.role || (defaults.role && defaults.role !== 'custom' ? defaults.role : 'default');
			const configuredRoleSelector = config?.modelRoles?.[role]?.trim() ?? '';
			const knownModelSelectors = new Set(modelSettingsStore.catalog.map((model) => model.selector));
			const configuredRole = splitModelSelector(configuredRoleSelector, knownModelSelectors);
			const explicitModelSelector = parsed.modelSelector?.trim() || '';

			// Mappa le direttive selezionate
			const directiveSnapshots = settingsStore.taskDirectives
				.filter((d) => !d.hidden && parsed.directiveIds.includes(d.id))
				.map(createDirectiveSnapshot);

			const options: StudioTaskOptions = {
				role: explicitModelSelector ? 'custom' : role,
				modelSelector: explicitModelSelector || configuredRole.base || undefined,
				thinkingLevel: explicitModelSelector
					? defaults.thinkingLevel
					: configuredRole.thinking || defaults.thinkingLevel,
				includeEditorContext: defaults.includeEditorContext,
				directives: directiveSnapshots.length > 0 ? directiveSnapshots : undefined
			};

			const now = Date.now();
			const newTask: StudioTask = {
				id: crypto.randomUUID(),
				projectPath: parsed.projectPath.toLowerCase(),
				prompt: parsed.taskPrompt,
				images: [...images],
				imageRefs,
				options,
				position: 0,
				createdAt: now,
				updatedAt: now,
				status: 'queued',
				manualStartOnly: true
			};
			// Metadati per campo (S11-Q3): senza, la prima replica confronterebbe
			// il record intero e la cattura potrebbe cancellare modifiche fatte
			// altrove su programmazione o macchina.
			initializeTaskFields(newTask, now);

			if (project && projectStore.isRemote(project)) {
				await this.queueRemoteTask(newTask);
				trackUsage('task_create', { source: 'companion', projectPath: parsed.projectPath });
				return true;
			}

			// Si riscrive il file per intero, ricevute di consegna comprese (R-MI-15):
			// se nel frattempo ha salvato la finestra principale si rilegge e si
			// riprova. Un errore di lettura ferma tutto, non vale coda vuota.
			for (let attempt = 1; ; attempt++) {
				const raw = await invoke<string>('project_tasks_read', { projectPath: parsed.projectPath });
				const file = raw?.trim()
					? parseProjectTaskFile(raw, parsed.projectPath.toLowerCase())
					: { tasks: [], receipts: {} };
				const content = serializeProjectTasksFile(
					[...file.tasks, { ...newTask, position: file.tasks.length }],
					file.receipts
				);
				try {
					await invoke('project_tasks_write', { projectPath: parsed.projectPath, content, expected: raw ?? '' });
					break;
				} catch (error) {
					if (!String(error).includes('tasks_conflict') || attempt === 5) throw error;
				}
			}

			// Notifica il cambio a tutti i watcher
			// Anche il mittente deve rileggere: questo percorso scrive il file
			// direttamente e non ha ancora aggiunto il task al proprio
			// `taskStore`. A differenza di `saveProjectImmediate`, quindi,
			// l'evento non porta `source` e non viene filtrato.
			await emit('project-tasks-changed', { projectPath: parsed.projectPath });
			trackUsage('task_create', { source: 'companion', projectPath: parsed.projectPath });
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.parseError = messages.ui_ts_companion_salvataggio_task_fallito_value1_783d({ value1: msg });
			return false;
		}
	}
}

export const companionStore = new CompanionStore();
