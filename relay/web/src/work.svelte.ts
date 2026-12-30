/**
 * Stato del pannello Nuovo lavoro / Lavoro in coda (Gate R48, R-REM-09…12).
 *
 * Un solo foglio per creare un lavoro e per modificarne uno in coda: stesse
 * regole, stessi controlli, cambia solo cio' che si salva. Ruolo, modello e
 * ragionamento restano `null` finche' l'utente non li sceglie: `null` vuol dire
 * «quelli del ruolo», come nel task di Studio, cosi' salvare un lavoro senza
 * toccarli non lo lega al modello di oggi.
 */

import type {
	CommandError,
	Feature,
	RemoteCommand,
	RemoteComposerCatalog,
	RemoteDispatchAnswer,
	RemoteDispatchConfirmation,
	RemoteDispatchOutcome,
	RemoteImageRef,
	RemoteProject,
	RemotePromptImage,
	RemoteScheduleChoice,
	RemoteTask,
	RemoteTaskDetail,
	RemoteTaskImage,
	RemoteTaskOptions
} from '../../src/protocol.ts';
import { connection } from './connection.svelte.ts';
import { navigation } from './navigation.svelte.ts';
import { formatCommandError } from './errors.ts';
import { calculateScheduleEpoch, defaultScheduleTime, formatHHMM } from './schedule.ts';
import { findRole, isMainBusy, splitSelector } from './work.ts';
import { queue } from './queue.svelte.ts';
import { stageFileToHost } from './chat/remoteAttachments.svelte.ts';
import { isImageFile, prepareImage } from '#lib/agent/images.ts';
import { base64ToBlob } from '#lib/agent/chatDrop.ts';
import type { MachineOption, ProjectCopy, ProjectGroup } from './multiMachine.ts';
import {
	copyForMachine,
	createTaskCopy,
	editTaskCopy,
	groupForProject,
	groupProjects,
	machineOptions,
	machinesAreLinked,
	mergedTasks,
	proposedMachine,
	runTaskTarget,
	type TaskRunTarget
} from './multiMachine.ts';
import { t } from './i18n.ts';

export type WorkView =
	| 'main'
	| 'project'
	| 'machine'
	| 'directives'
	| 'when'
	| 'menu'
	| 'schedule'
	| 'delete'
	| 'confirm'
	| 'quick';
export type WhenChoice = 'manual' | 'reset' | 'at';

/** Avviso in basso, con l'azione «Annulla» quando il gesto si puo' disfare. */
export interface WorkToast {
	message: string;
	action?: { label: string; run: () => void };
}

/** Immagine del composer della chat da portare in un lavoro (R-REM-36). */
export interface QuickSaveImage {
	name: string;
	base64: string;
	mimeType: string;
}

/**
 * «Salva come lavoro» dal composer (R-REM-36): testo, configurazione e immagini
 * della chat diventano un lavoro in coda nel progetto scelto, senza inviarlo.
 * `onSaved` svuota il composer, `onUndone` lo ripristina dopo «Annulla».
 */
export interface QuickSaveRequest {
	hostId: string;
	/** Progetto della chat: primo nell'elenco, mai scelto in automatico. */
	projectId: string;
	prompt: string;
	role: string | null;
	modelSelector: string | null;
	/** Nome del modello come lo mostra il composer, per il riepilogo. */
	modelLabel: string | null;
	thinking: string | null;
	images: QuickSaveImage[];
	/** Posizioni dei badge immagine nel prompt, come nel composer della chat. */
	imageRefs?: RemoteImageRef[];
	onSaved?: () => void;
	onUndone?: () => void;
}

export interface WorkImage {
	id: string;
	name: string;
	/** Data URL originale: serve a rifare lo staging se cambia la macchina del lavoro. */
	url: string;
	mimeType: string;
	status: 'staging' | 'ready' | 'error';
	stagedPath?: string;
	/** Macchina e progetto su cui vive `stagedPath`: lo staging e' locale a quel disco. */
	stagedHostId?: string;
	stagedProjectId?: string;
	error?: string;
}

interface Baseline {
	prompt: string;
	role: string | null;
	modelSelector: string | null;
	thinking: string | null;
	directiveIds: string[];
	/** Macchina del lavoro: cambiarla e' una modifica da salvare (R-REM-19). */
	machineId: string | null;
}

/** Bozza di una nuova chat, legata al progetto da cui e' nata (S-13). */
interface WorkDraft {
	prompt: string;
	role: string | null;
	modelSelector: string | null;
	thinking: string | null;
	directiveIds: string[];
	newWorktree: boolean;
	machineId: string | null;
	when: WhenChoice;
	atTime: string;
	newImages: WorkImage[];
}

/** Stato da ripristinare dopo «Annulla» di un accodamento o avvio. */
interface NewChatSnapshot extends WorkDraft {
	hostId: string;
	projectId: string;
	askProject: boolean;
	draftKey: string;
}

/** L'istantanea porta solo l'inizio del testo: oltre, senza `get_task`, non si puo' salvarlo. */
const PROMPT_PREVIEW_LIMIT = 4000;
/** Tetto della singola immagine dopo la compressione, come nel composer della chat. */
const MAX_IMAGE_BASE64 = 320_000;

function errorText(err: unknown): string {
	if (err && typeof err === 'object' && 'code' in err) return formatCommandError(err as CommandError);
	if (err instanceof Error && err.message) return err.message;
	return t('errUnknown');
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

class WorkSheetStore {
	isOpen = $state(false);
	mode = $state<'new' | 'edit'>('new');
	hostId = $state('');
	projectId = $state('');
	taskId = $state<string | null>(null);
	view = $state<WorkView>('main');

	prompt = $state('');
	role = $state<string | null>(null);
	modelSelector = $state<string | null>(null);
	thinking = $state<string | null>(null);
	directiveIds = $state<string[]>([]);
	newWorktree = $state(false);
	/** Macchina scelta per il lavoro (R-REM-20): id del collegamento o hostId per gli host vecchi. */
	machineId = $state<string | null>(null);
	/** Nuova chat nata senza progetto: il chip del progetto resta visibile (S-03, S-12). */
	askProject = $state(false);

	existingImages = $state<RemoteTaskImage[]>([]);
	keptImages = $state<number[]>([]);
	newImages = $state<WorkImage[]>([]);

	when = $state<WhenChoice>('manual');
	atTime = $state(defaultScheduleTime());

	catalog = $state<RemoteComposerCatalog | null>(null);
	loading = $state(false);
	busy = $state(false);
	error = $state<string | null>(null);
	/** Testo arrivato troncato da una macchina senza `task_options`: si vede ma non si salva. */
	promptLocked = $state(false);

	confirmationId = $state<string | null>(null);
	/** Macchina e progetto che hanno pubblicato la conferma: la risposta torna li'. */
	confirmationHostId = $state<string | null>(null);
	confirmationProjectId = $state<string | null>(null);
	selectedFiles = $state<string[]>([]);

	toast = $state<WorkToast | null>(null);
	/** Salvataggio rapido dalla chat in attesa della scelta del progetto. */
	quick = $state<QuickSaveRequest | null>(null);
	/** Badge immagine del salvataggio rapido, nell'ordine delle immagini stagionate. */
	private quickImageRefs: RemoteImageRef[] | undefined = undefined;
	/** Progetto toccato nel salvataggio rapido, mentre le immagini salgono. */
	quickProjectId = $state<string | null>(null);
	/** «Metti in coda» senza progetto: il tocco sul progetto salva (R-REM-35). */
	pendingQueue = $state(false);

	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private baseline: Baseline | null = null;
	private draftKey = '';
	private drafts = new Map<string, WorkDraft>();
	// Ogni apertura invalida le risposte ancora in viaggio di quella precedente.
	private openSeq = 0;
	private confirmationSeen = false;

	get features(): Feature[] {
		return connection.hosts.find((host) => host.id === this.hostId)?.features ?? [];
	}

	has(feature: Feature): boolean {
		return this.features.includes(feature);
	}

	get hostName(): string {
		return connection.hosts.find((host) => host.id === this.hostId)?.name ?? '';
	}

	/** Nuova chat a schermo intero, distinta da «Lavoro in coda» e dal salvataggio rapido. */
	get isNewChat(): boolean {
		return this.isOpen && this.mode === 'new' && !this.quick;
	}

	/** Principale occupata: la destinazione proposta diventa un nuovo worktree (S-12). */
	get mainBusy(): boolean {
		return isMainBusy(this.project?.lanes ?? []);
	}

	/** Macchina che il foglio mostra: quella scelta, altrimenti quella della copia. */
	get displayMachineName(): string {
		return this.selectedMachine?.name ?? this.hostName;
	}

	/**
	 * Un solo elenco logico di tutti i progetti delle macchine collegate
	 * (R-REM-17): le copie dello stesso progetto compaiono una volta sola.
	 * Nel salvataggio rapido il progetto della chat resta la prima voce.
	 */
	get projectGroups(): ProjectGroup[] {
		return groupProjects(connection.hosts, connection.hostStates);
	}

	/** Lavori in coda per copia, contati sulla coda unica del progetto (R-REM-19). */
	get queuedCounts(): Map<RemoteProject, number> {
		const counts = new Map<RemoteProject, number>();
		for (const group of this.projectGroups) {
			const count = mergedTasks(group).length;
			for (const copy of group.copies) counts.set(copy.project, count);
		}
		return counts;
	}

	get projects(): RemoteProject[] {
		const chat = this.quick;
		const groups = this.projectGroups;
		if (chat) {
			const index = groups.findIndex((group) =>
				group.copies.some((copy) => copy.hostId === chat.hostId && copy.project.id === chat.projectId)
			);
			if (index > 0) groups.unshift(...groups.splice(index, 1));
		}
		return groups.map((group) => {
			if (chat) {
				const chatCopy = group.copies.find(
					(copy) => copy.hostId === chat.hostId && copy.project.id === chat.projectId
				);
				if (chatCopy) return chatCopy.project;
			}
			return group.primary.project;
		});
	}

	get project(): RemoteProject | undefined {
		return (
			connection.hostStates[this.hostId]?.state.projects.find((project) => project.id === this.projectId) ??
			this.projects.find((project) => project.id === this.projectId)
		);
	}

	get task(): RemoteTask | undefined {
		return this.project?.tasks.find((task) => task.id === this.taskId);
	}

	get queuedTasks(): RemoteTask[] {
		return (this.project?.tasks ?? []).filter((task) => task.status === 'queued');
	}

	/** Il gruppo di copie di questo progetto su tutte le macchine (R-REM-17). */
	get group(): ProjectGroup | null {
		if (!this.hostId || !this.projectId) return null;
		return groupForProject(connection.hosts, connection.hostStates, this.hostId, this.projectId);
	}

	/** Macchine proponibili per il lavoro, una per macchina (R-REM-20). */
	get machines(): MachineOption[] {
		const group = this.group;
		return group ? machineOptions(group) : [];
	}

	/**
	 * La scelta ha senso solo se il progetto vive su piu' macchine e quelle
	 * macchine sono collegate fra loro (RV-R6): un `machineId` che Studio non
	 * riconosce farebbe fallire il lavoro con «machine unknown».
	 */
	get canChooseMachine(): boolean {
		const group = this.group;
		if (!group || !machinesAreLinked(group)) return false;
		return this.machines.length > 1;
	}

	get selectedMachine(): MachineOption | null {
		const id = this.machineId;
		if (!id) return null;
		return this.machines.find((machine) => machine.id === id) ?? null;
	}

	/** Ruolo, modello, direttive e immagini: solo con le macchine che li gestiscono. */
	get withOptions(): boolean {
		return this.has('task_options');
	}

	get canQueue(): boolean {
		return this.has('task_edit');
	}

	get canStart(): boolean {
		return this.has('run_task');
	}

	get roleDef() {
		return findRole(this.catalog?.roles, this.role);
	}

	/** Valori da mostrare: la scelta esplicita o, in mancanza, quella del ruolo. */
	get display(): { role: string; provider: string | null; modelId: string | null; modelLabel: string | null; thinking: string | null } {
		const roleDef = this.roleDef;
		const selector = this.modelSelector ?? roleDef?.model ?? null;
		const { provider, modelId } = splitSelector(selector);
		const option = this.catalog?.models.find((model) => model.provider === provider && model.id === modelId);
		const modelLabel = option?.name ?? (this.modelSelector ? modelId : (roleDef?.modelLabel ?? modelId));
		return {
			role: this.role ?? 'default',
			provider,
			modelId,
			modelLabel,
			thinking: this.thinking ?? roleDef?.thinking ?? null
		};
	}

	get imagesStaging(): boolean {
		return this.newImages.some((image) => image.status === 'staging');
	}

	get confirmation(): RemoteDispatchConfirmation | null {
		if (!this.confirmationId || !this.confirmationHostId) return null;
		const hostState = connection.hostStates[this.confirmationHostId]?.state;
		const project =
			hostState?.projects.find((candidate) => candidate.id === this.confirmationProjectId) ?? this.project;
		return project?.dispatchConfirmations?.find((entry) => entry.id === this.confirmationId) ?? null;
	}

	get dirty(): boolean {
		const base = this.baseline;
		if (this.mode !== 'edit' || !base) return false;
		if (this.prompt.trim() !== base.prompt.trim()) return true;
		if (this.optionsChanged(base)) return true;
		return this.imagesChanged();
	}

	/**
	 * Il progetto non si sceglie mai in automatico (R-REM-35): parte gia' scelto
	 * solo quando la chat si apre da un progetto (riga, chat). Da «Nuova chat»
	 * resta da scegliere e il tocco sul progetto la lascia vuota (S-03).
	 */
	openNew({ hostId, projectId, prompt }: { hostId: string; projectId?: string; prompt?: string }): void {
		if (this.isOpen && this.mode === 'new' && !this.quick) this.saveDraft();
		this.reset();
		this.mode = 'new';
		const copy = projectId ? this.projectCopy(projectId, hostId) : undefined;
		this.hostId = copy?.hostId ?? hostId;
		this.projectId = copy?.project.id ?? '';
		this.askProject = !this.projectId;
		this.draftKey = this.draftKeyFor();
		const saved = this.drafts.get(this.draftKey);
		if (saved) this.loadDraft(saved);
		if (prompt !== undefined) this.prompt = prompt;
		this.isOpen = true;
		// La macchina proposta e' l'ultima usata (R-REM-20), salvo quella
		// della bozza ritrovata: su un progetto su una macchina sola non c'e'
		// nulla da scegliere.
		if (this.projectId) this.selectProjectMachine(saved?.machineId);
	}

	/** Chiave della bozza: il progetto logico di partenza, o «new:» senza progetto. */
	private draftKeyFor(): string {
		if (!this.projectId) return 'new:';
		const group = this.group;
		return group ? `new:${group.key}` : `new:${this.hostId}:${this.projectId}`;
	}

	private loadDraft(draft: WorkDraft): void {
		this.prompt = draft.prompt;
		this.role = draft.role;
		this.modelSelector = draft.modelSelector;
		this.thinking = draft.thinking;
		this.directiveIds = [...draft.directiveIds];
		this.newWorktree = draft.newWorktree;
		this.machineId = draft.machineId;
		this.when = draft.when;
		this.atTime = draft.atTime;
		this.newImages = draft.newImages.map((image) => ({ ...image }));
	}

	/** Conserva la bozza della nuova chat per il progetto di partenza (S-13). */
	saveDraft(): void {
		if (!this.isOpen || this.mode !== 'new' || this.quick || !this.draftKey) return;
		const draft: WorkDraft = {
			prompt: this.prompt,
			role: this.role,
			modelSelector: this.modelSelector,
			thinking: this.thinking,
			directiveIds: [...this.directiveIds],
			newWorktree: this.newWorktree,
			machineId: this.machineId,
			when: this.when,
			atTime: this.atTime,
			// Le immagini ancora in caricamento non sopravvivono alla chiusura.
			newImages: this.newImages.filter((image) => image.status === 'ready')
		};
		const hasContent =
			draft.prompt.trim().length > 0 ||
			draft.newImages.length > 0 ||
			draft.role !== null ||
			draft.modelSelector !== null ||
			draft.thinking !== null ||
			draft.directiveIds.length > 0 ||
			draft.newWorktree ||
			draft.when !== 'manual';
		if (hasContent) this.drafts.set(this.draftKey, draft);
		else this.drafts.delete(this.draftKey);
	}

	private clearSavedDraft(): void {
		if (this.draftKey) this.drafts.delete(this.draftKey);
	}

	private newChatSnapshot(): NewChatSnapshot {
		return {
			hostId: this.hostId,
			projectId: this.projectId,
			askProject: this.askProject,
			draftKey: this.draftKey,
			prompt: this.prompt,
			role: this.role,
			modelSelector: this.modelSelector,
			thinking: this.thinking,
			directiveIds: [...this.directiveIds],
			newWorktree: this.newWorktree,
			machineId: this.machineId,
			when: this.when,
			atTime: this.atTime,
			newImages: [...this.newImages]
		};
	}

	/** «Annulla» dopo un accodamento: riapre la bozza con testo e scelte (R-REM-35). */
	private restoreNewChat(snapshot: NewChatSnapshot): void {
		this.reset();
		this.mode = 'new';
		this.hostId = snapshot.hostId;
		this.projectId = snapshot.projectId;
		this.askProject = snapshot.askProject;
		this.draftKey = snapshot.draftKey;
		this.loadDraft(snapshot);
		this.drafts.set(snapshot.draftKey, {
			prompt: snapshot.prompt,
			role: snapshot.role,
			modelSelector: snapshot.modelSelector,
			thinking: snapshot.thinking,
			directiveIds: [...snapshot.directiveIds],
			newWorktree: snapshot.newWorktree,
			machineId: snapshot.machineId,
			when: snapshot.when,
			atTime: snapshot.atTime,
			newImages: [...snapshot.newImages]
		});
		this.isOpen = true;
		if (this.projectId) {
			if (snapshot.machineId && this.machines.some((machine) => machine.id === snapshot.machineId)) {
				this.applyMachine(snapshot.machineId);
			} else {
				this.machineId = null;
			}
			void this.loadCatalog();
		}
	}

	/** Tocco sul chip del progetto: si sceglie, ma la chat non parte da sola (S-03). */
	browseProjects(): void {
		if (this.busy) return;
		this.pendingQueue = false;
		this.view = 'project';
	}

	/** Invio della nuova chat: senza progetto chiede prima dove (S-03), poi avvia. */
	submitNew(): void {
		if (this.mode !== 'new' || this.quick || this.busy || this.loading) return;
		if (!this.prompt.trim()) return;
		if (!this.projectId) {
			this.browseProjects();
			return;
		}
		if (this.canStart) {
			void this.start();
			return;
		}
		if (this.canQueue) void this.queueOrPickProject();
	}

	/** La copia che corrisponde a un id progetto, preferendo quella della macchina indicata. */
	private projectCopy(projectId: string, hostId?: string): ProjectCopy | undefined {
		const copies = this.projectGroups.flatMap((group) => group.copies);
		if (hostId) {
			const exact = copies.find((copy) => copy.hostId === hostId && copy.project.id === projectId);
			if (exact) return exact;
		}
		const current = copies.find((copy) => copy.hostId === this.hostId && copy.project.id === projectId);
		if (current) return current;
		return copies.find((copy) => copy.project.id === projectId);
	}

	/** «Salva come lavoro» dalla chat: si apre sull'elenco dei progetti (R-REM-36). */
	openQuickSave(request: QuickSaveRequest): void {
		if (this.isOpen && this.mode === 'new' && !this.quick) this.saveDraft();
		this.reset();
		this.mode = 'new';
		this.hostId = request.hostId;
		this.projectId = '';
		this.prompt = request.prompt;
		this.role = request.role;
		this.modelSelector = request.modelSelector;
		this.thinking = request.thinking;
		this.quick = request;
		this.quickImageRefs = request.imageRefs;
		this.view = 'quick';
		this.isOpen = true;
	}

	/**
	 * Tocco su un progetto nel salvataggio rapido: le immagini salgono sulla
	 * macchina di quel progetto, poi il lavoro entra in coda «quando lo avvio io».
	 */
	async quickSave(projectId: string): Promise<void> {
		const request = this.quick;
		if (!request || this.busy) return;
		this.busy = true;
		this.quickProjectId = projectId;
		this.error = null;
		const copy = this.projectCopy(projectId, request.hostId);
		this.hostId = copy?.hostId ?? this.hostId;
		this.projectId = copy?.project.id ?? projectId;
		this.selectProjectMachine();
		// Dopo la scelta della macchina, host e progetto sono quelli della copia
		// che ricevera' il lavoro: lo staging (R-REM-36) deve usare quella.
		const targetHostId = this.hostId;
		const targetProjectId = this.projectId;
		try {
			for (const image of request.images) {
				const extension = image.mimeType === 'image/png' ? 'png' : 'jpg';
				const file = new File(
					[base64ToBlob(image.base64, image.mimeType)],
					`${image.name.replace(/\.[^.]+$/, '')}.${extension}`,
					{ type: image.mimeType }
				);
				const staged = await stageFileToHost(file, targetHostId, targetProjectId, null, connection);
				this.newImages = [
					...this.newImages,
					{
						id: `img-${this.newImages.length}`,
						name: image.name,
						url: `data:${image.mimeType};base64,${image.base64}`,
						mimeType: image.mimeType,
						status: 'ready',
						stagedPath: staged.path,
						stagedHostId: targetHostId,
						stagedProjectId: targetProjectId
					}
				];
			}
		} catch (err) {
			this.newImages = [];
			this.error = errorText(err);
			this.busy = false;
			this.quickProjectId = null;
			return;
		}
		this.busy = false;
		this.when = 'manual';
		await this.queue();
		if (this.isOpen) this.quickProjectId = null;
	}

	/** «Metti in coda» del pannello: senza progetto prima si sceglie dove. */
	queueOrPickProject(): void {
		if (this.project) {
			void this.queue();
			return;
		}
		this.pendingQueue = true;
		this.view = 'project';
	}

	async openTask({ hostId, projectId, taskId }: { hostId: string; projectId: string; taskId: string }): Promise<void> {
		if (this.isOpen && this.mode === 'new' && !this.quick) this.saveDraft();
		this.reset();
		this.mode = 'edit';
		this.hostId = hostId;
		this.projectId = projectId;
		this.taskId = taskId;
		this.machineId = this.task?.machineId ?? null;
		this.isOpen = true;
		const seq = this.openSeq;
		void this.loadCatalog();

		const snapshot = this.task;
		if (!this.withOptions) {
			this.prompt = snapshot?.prompt ?? '';
			this.promptLocked = this.prompt.length >= PROMPT_PREVIEW_LIMIT;
			this.captureBaseline();
			return;
		}

		this.loading = true;
		try {
			const detail = (await connection.sendCommand(hostId, { kind: 'get_task', projectId, taskId })) as RemoteTaskDetail;
			if (seq !== this.openSeq) return;
			this.prompt = detail.prompt;
			this.role = detail.role;
			this.modelSelector = detail.modelSelector;
			this.thinking = detail.thinkingLevel;
			this.directiveIds = detail.directives.map((directive) => directive.id);
			this.existingImages = detail.images;
			this.keptImages = detail.images.map((_, index) => index);
			this.captureBaseline();
		} catch (err) {
			if (seq !== this.openSeq) return;
			// Senza il testo completo il salvataggio lo troncherebbe: si resta in lettura.
			this.prompt = snapshot?.prompt ?? '';
			this.promptLocked = true;
			this.error = errorText(err);
		} finally {
			if (seq === this.openSeq) this.loading = false;
		}
	}

	close(): void {
		if (this.isOpen && this.mode === 'new' && !this.quick) this.saveDraft();
		this.isOpen = false;
		this.view = 'main';
		this.confirmationId = null;
		this.openSeq++;
	}

	/** Esc e tocco sullo sfondo: chiudono prima il sotto-foglio, poi il pannello. */
	back(): void {
		if (this.busy) return;
		if (this.view === 'confirm') return;
		if (this.view === 'quick') {
			this.close();
			return;
		}
		this.pendingQueue = false;
		if (this.view === 'schedule' || this.view === 'delete') {
			this.view = 'menu';
			return;
		}
		if (this.view !== 'main') {
			this.view = 'main';
			return;
		}
		this.close();
	}

	private reset(): void {
		this.openSeq++;
		this.view = 'main';
		this.taskId = null;
		this.prompt = '';
		this.role = null;
		this.modelSelector = null;
		this.thinking = null;
		this.directiveIds = [];
		this.newWorktree = false;
		this.machineId = null;
		this.askProject = false;
		this.draftKey = '';
		this.existingImages = [];
		this.keptImages = [];
		this.newImages = [];
		this.when = 'manual';
		this.atTime = defaultScheduleTime();
		this.catalog = null;
		this.loading = false;
		this.busy = false;
		this.error = null;
		this.promptLocked = false;
		this.confirmationId = null;
		this.confirmationHostId = null;
		this.confirmationProjectId = null;
		this.confirmationSeen = false;
		this.selectedFiles = [];
		this.baseline = null;
		this.quick = null;
		this.quickImageRefs = undefined;
		this.quickProjectId = null;
		this.pendingQueue = false;
	}

	private captureBaseline(): void {
		this.baseline = {
			prompt: this.prompt,
			role: this.role,
			modelSelector: this.modelSelector,
			thinking: this.thinking,
			directiveIds: [...this.directiveIds],
			machineId: this.machineId
		};
	}

	private async loadCatalog(): Promise<void> {
		if (!this.has('lane_config') || !this.projectId) return;
		const seq = this.openSeq;
		const projectId = this.projectId;
		const hostId = this.hostId;
		try {
			const catalog = (await connection.sendCommand(hostId, {
				kind: 'composer_catalog',
				projectId,
				laneId: null
			})) as RemoteComposerCatalog;
			if (seq === this.openSeq && hostId === this.hostId && projectId === this.projectId) this.catalog = catalog;
		} catch (err) {
			// Senza catalogo restano scrittura, coda e avvio: ruolo e modello seguono il progetto.
			console.warn('[WorkSheet] Catalogo non disponibile:', err);
		}
	}

	private selectProjectMachine(preferredMachineId?: string | null): void {
		this.machineId = null;
		const group = this.group;
		const options = group ? machineOptions(group) : [];
		const preferred = preferredMachineId
			? options.find((machine) => machine.id === preferredMachineId) ?? null
			: null;
		const proposed = preferred ?? (group && this.canChooseMachine ? proposedMachine(group) : null);
		const previousHost = this.hostId;
		if (proposed) this.applyMachine(proposed.id);
		// Se cambia host, applyMachine ha gia' richiesto il catalogo della nuova copia.
		if (previousHost === this.hostId) void this.loadCatalog();
	}

	setProject(projectId: string, hostId?: string): void {
		if (this.mode !== 'new' || this.busy) return;
		this.view = 'main';
		const copy = this.projectCopy(projectId, hostId);
		const nextHostId = copy?.hostId ?? hostId ?? this.hostId;
		const nextProjectId = copy?.project.id ?? projectId;
		if (nextProjectId !== this.projectId || nextHostId !== this.hostId) {
			this.openSeq++;
			this.hostId = nextHostId;
			this.projectId = nextProjectId;
			this.catalog = null;
			// Le direttive e la destinazione appartengono al progetto precedente.
			this.directiveIds = [];
			this.selectProjectMachine();
		}
		// Scelto dopo «Metti in coda»: il tocco sul progetto completa il salvataggio.
		if (this.pendingQueue) {
			this.pendingQueue = false;
			void this.queue();
		}
	}

	/**
	 * Cambia la macchina del lavoro (R-REM-19, R-REM-20). Le opzioni del
	 * catalogo (ruolo, modello, direttive) valgono per progetto, non per
	 * macchina: si ricaricano solo se la copia scelta non le conosce.
	 */
	applyMachine(machineId: string): void {
		this.machineId = machineId;
		const copy = this.copyFor(machineId);
		// Una macchina spenta resta la destinazione del lavoro, ma il foglio
		// continua a lavorare sulla copia raggiungibile (R-REM-22).
		if (copy?.online && (copy.hostId !== this.hostId || copy.project.id !== this.projectId)) {
			this.hostId = copy.hostId;
			this.projectId = copy.project.id;
			this.catalog = null;
			void this.loadCatalog();
		}
	}

	/** La copia di una macchina scelta, dentro il gruppo del progetto. */
	private copyFor(machineId: string): ProjectCopy | undefined {
		const group = this.group;
		return group ? copyForMachine(group, machineId) : undefined;
	}

	/** Dove creare il lavoro (R-REM-20): la copia della macchina scelta. */
	private createTarget(): ProjectCopy {
		const group = this.group;
		if (!group) throw { code: 'not_found', message: t('errUnknown') } as CommandError;
		return createTaskCopy(group, this.machineId);
	}

	/** Dove aggiornare o eliminare il lavoro: la macchina del lavoro se raggiungibile. */
	private editTarget(): ProjectCopy {
		const group = this.group;
		const task = this.task;
		if (!group) throw { code: 'not_found', message: t('errUnknown') } as CommandError;
		const fallback = group.copies.find((copy) => copy.hostId === this.hostId);
		// La macchina del foglio, non quella dello snapshot: una modifica fatta
		// insieme al cambio di assegnazione va dove l'utente l'ha assegnata.
		const current = task && this.withOptions ? { ...task, machineId: this.machineId ?? undefined } : task;
		return current ? editTaskCopy(group, current, fallback) : createTaskCopy(group, this.machineId);
	}

	/** Un ruolo nuovo porta con se' modello e ragionamento, come in Studio. */
	setRole(roleId: string): void {
		this.role = roleId;
		this.modelSelector = null;
		this.thinking = null;
	}

	setModel(provider: string, modelId: string): void {
		this.modelSelector = `${provider}/${modelId}`;
	}

	setThinking(level: string): void {
		this.thinking = level;
	}

	toggleDirective(id: string): void {
		this.directiveIds = this.directiveIds.includes(id)
			? this.directiveIds.filter((value) => value !== id)
			: [...this.directiveIds, id];
	}

	removeExistingImage(index: number): void {
		this.keptImages = this.keptImages.filter((value) => value !== index);
	}

	removeNewImage(id: string): void {
		this.newImages = this.newImages.filter((image) => image.id !== id);
	}

	async addFiles(files: FileList | File[]): Promise<void> {
		const hostId = this.hostId;
		const projectId = this.projectId;
		if (!hostId || !projectId) return;
		for (const file of Array.from(files)) {
			if (!isImageFile(file)) {
				this.showToast(t('workImagesOnly'));
				continue;
			}
			const prepared = await prepareImage(file, MAX_IMAGE_BASE64);
			if ('error' in prepared) {
				this.showToast(prepared.error);
				continue;
			}
			const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			this.newImages = [
				...this.newImages,
				{
					id,
					name: file.name,
					url: `data:${prepared.mimeType};base64,${prepared.data}`,
					mimeType: prepared.mimeType,
					status: 'staging'
				}
			];
			// L'immagine passa dal disco della macchina: dentro `create_task`
			// viaggia solo il percorso, cosi' il comando resta sotto il tetto del frame.
			const extension = prepared.mimeType === 'image/png' ? 'png' : 'jpg';
			const staged = new File(
				[base64ToBlob(prepared.data, prepared.mimeType)],
				`${file.name.replace(/\.[^.]+$/, '')}.${extension}`,
				{ type: prepared.mimeType }
			);
			try {
				const result = await stageFileToHost(staged, hostId, projectId, null, connection);
				this.updateImage(id, {
					status: 'ready',
					stagedPath: result.path,
					stagedHostId: hostId,
					stagedProjectId: projectId
				});
			} catch (err) {
				this.updateImage(id, { status: 'error', error: errorText(err) });
			}
		}
	}

	private updateImage(id: string, patch: Partial<WorkImage>): void {
		this.newImages = this.newImages.map((image) => (image.id === id ? { ...image, ...patch } : image));
	}

	/**
	 * Lo staging e' un percorso locale alla macchina che lo ha ricevuto
	 * (R-REM-20, R-REM-36): prima di creare o modificare il lavoro le immagini
	 * ancora legate a un'altra copia vengono spedite sulla destinazione vera.
	 */
	private async ensureImagesOnTarget(target: ProjectCopy): Promise<void> {
		const pending = this.newImages.filter(
			(image) =>
				image.status === 'ready' &&
				(image.stagedHostId !== target.hostId || image.stagedProjectId !== target.project.id)
		);
		for (const image of pending) {
			const match = /^data:([^;,]+);base64,(.*)$/.exec(image.url);
			if (!match) throw { code: 'failed', message: t('chatAttachFailed') } as CommandError;
			this.updateImage(image.id, { status: 'staging' });
			try {
				const mimeType = match[1] || image.mimeType;
				const extension = mimeType === 'image/png' ? 'png' : 'jpg';
				const file = new File(
					[base64ToBlob(match[2]!, mimeType)],
					`${image.name.replace(/\.[^.]+$/, '')}.${extension}`,
					{ type: mimeType }
				);
				const staged = await stageFileToHost(file, target.hostId, target.project.id, null, connection);
				this.updateImage(image.id, {
					status: 'ready',
					stagedPath: staged.path,
					stagedHostId: target.hostId,
					stagedProjectId: target.project.id
				});
			} catch (err) {
				this.updateImage(image.id, {
					status: 'error',
					error: errorText(err),
					stagedPath: undefined,
					stagedHostId: undefined,
					stagedProjectId: undefined
				});
				throw err;
			}
		}
	}

	/** Con un'azione l'avviso resta di piu': il tempo di leggerlo e decidere. */
	showToast(message: string, action?: WorkToast['action']): void {
		clearTimeout(this.toastTimer);
		this.toast = { message, action };
		this.toastTimer = setTimeout(() => {
			this.toast = null;
		}, action ? 5600 : 3200);
	}

	dismissToast(): void {
		clearTimeout(this.toastTimer);
		this.toast = null;
	}

	private optionsPayload(): RemoteTaskOptions {
		return {
			role: this.role,
			modelSelector: this.modelSelector,
			thinkingLevel: this.thinking,
			directiveIds: [...this.directiveIds],
			// La macchina viaggia nel lavoro (R-REM-19): la replica della coda
			// la porta alle altre copie, e «Avvia» sa dove andare.
			machineId: this.machineId
		};
	}

	private stagedImages(): RemotePromptImage[] {
		return this.newImages
			.filter((image) => image.status === 'ready' && image.stagedPath)
			.map((image): RemotePromptImage => ({ type: 'image', path: image.stagedPath, mimeType: image.mimeType }));
	}

	private optionsChanged(base: Baseline): boolean {
		return (
			this.role !== base.role ||
			this.modelSelector !== base.modelSelector ||
			this.thinking !== base.thinking ||
			!sameList(this.directiveIds, base.directiveIds) ||
			this.machineId !== base.machineId
		);
	}

	private imagesChanged(): boolean {
		return (
			this.keptImages.length !== this.existingImages.length ||
			this.newImages.some((image) => image.status === 'ready')
		);
	}

	/** Programmazione della coda, oggi o domani se l'orario e' gia' passato. */
	scheduleChoice(when: WhenChoice): RemoteScheduleChoice | null {
		if (when === 'reset') return { kind: 'reset' };
		if (when !== 'at') return null;
		const today = calculateScheduleEpoch(this.atTime, 'today');
		const notBefore = today !== null && today > Date.now() ? today : calculateScheduleEpoch(this.atTime, 'tomorrow');
		return notBefore === null ? null : { kind: 'at', notBefore };
	}

	/** Orario che il lavoro programmato ha adesso, per precompilare la scelta. */
	currentAtTime(): string {
		const schedule = this.task?.schedule;
		return schedule?.kind === 'at' && schedule.notBefore ? formatHHMM(schedule.notBefore) : defaultScheduleTime();
	}

	private validate(): boolean {
		if (!this.prompt.trim()) {
			this.error = t('workValidationPromptEmpty');
			return false;
		}
		if (this.imagesStaging) {
			this.error = t('chatAttachStaging');
			return false;
		}
		this.error = null;
		return true;
	}

	/** Solo i campi cambiati: il resto del lavoro, prewalk compreso, resta com'e' in Studio. */
	private updateCommand(): Extract<RemoteCommand, { kind: 'update_task' }> | null {
		const base = this.baseline;
		if (!this.taskId || !base) return null;
		const command: Extract<RemoteCommand, { kind: 'update_task' }> = {
			kind: 'update_task',
			projectId: this.projectId,
			taskId: this.taskId
		};
		let changed = false;
		const prompt = this.prompt.trim();
		if (!this.promptLocked && prompt !== base.prompt.trim()) {
			command.prompt = prompt;
			changed = true;
		}
		if (this.withOptions && this.optionsChanged(base)) {
			command.options = this.optionsPayload();
			changed = true;
		}
		if (this.withOptions && this.imagesChanged()) {
			command.images = { keep: [...this.keptImages], add: this.stagedImages() };
			changed = true;
		}
		return changed ? command : null;
	}

	/**
	 * «Metti in coda» di un lavoro nuovo, con la programmazione scelta.
	 * `waitingFor`: macchina spenta a cui il lavoro resta assegnato.
	 */
	async queue(waitingFor?: string): Promise<void> {
		if (this.busy || !this.validate()) return;
		const snapshot = this.newChatSnapshot();
		this.busy = true;
		try {
			const target = this.createTarget();
			await this.ensureImagesOnTarget(target);
			const command: Extract<RemoteCommand, { kind: 'create_task' }> = {
				kind: 'create_task',
				projectId: target.project.id,
				prompt: this.prompt.trim(),
				schedule: this.scheduleChoice(this.when),
				...(this.withOptions
					? {
							options: this.optionsPayload(),
							images: this.stagedImages(),
							...(this.quickImageRefs?.length ? { imageRefs: this.quickImageRefs } : {})
						}
					: {})
			};
			// Progetto solo su una macchina spenta: il relay conserva il lavoro
			// e lo consegna al ritorno (R-REM-22), invece di un host_offline.
			const defer = !target.online && this.deferable;
			const commandId = crypto.randomUUID();
			const result = (await connection.sendCommand(target.hostId, command, {
				deferIfOffline: defer,
				commandId
			})) as { deferred?: boolean; taskId?: string; commandId?: string } | undefined;
			// Lo stato mostrato viene dalla risposta del relay, non dalla
			// deduzione di prima (RV-R2): `frame.deferred` e' ormai esposto.
			const queued = result?.deferred === true || (defer && result === undefined);
			const quick = this.quick;
			quick?.onSaved?.();
			// «Annulla» toglie il lavoro appena creato o rinviato e riporta il
			// testo da dove veniva: il composer della chat o il pannello
			// (R-REM-35, R-REM-36).
			const taskId = !queued ? result?.taskId : undefined;
			const deferredCommandId = queued ? result?.commandId ?? commandId : undefined;
			const restore = () => {
				if (quick) {
					quick.onUndone?.();
					return;
				}
				this.restoreNewChat(snapshot);
			};
			this.showToast(
				queued || waitingFor
					? t('workDeferredToast', { machine: waitingFor ?? target.hostName })
					: t('workSavedToast', { project: target.project.name }),
				taskId
					? {
							label: t('undo'),
							run: () => void this.undoCreate(target.hostId, target.project.id, taskId, restore)
						}
					: deferredCommandId
						? {
								label: t('undo'),
								run: () => void this.undoDeferred(target.hostId, deferredCommandId, restore)
							}
						: undefined
			);
			this.close();
			this.clearSavedDraft();
		} catch (err) {
			this.error = errorText(err);
			// Dal salvataggio rapido si resta sull'elenco: il testo non e' mai visibile altrove.
			this.view = this.quick ? 'quick' : 'main';
			if (this.quick) this.newImages = [];
		} finally {
			this.busy = false;
		}
	}

	/** Il lavoro puo' aspettare una macchina spenta solo se il progetto vive li' soltanto (R-REM-22). */
	private get deferable(): boolean {
		const group = this.group;
		return Boolean(group && group.copies.length === 1 && !group.copies[0]!.online);
	}

	/** Toglie il lavoro appena salvato; se la macchina lo rifiuta lo dice. */
	private async undoCreate(hostId: string, projectId: string, taskId: string, restore: () => void): Promise<void> {
		this.dismissToast();
		try {
			await connection.sendCommand(hostId, { kind: 'delete_task', projectId, taskId });
			restore();
		} catch (err) {
			this.showToast(errorText(err));
		}
	}

	/** Annulla un lavoro differito (R-REM-22) e riapre la bozza da cui veniva. */
	private async undoDeferred(hostId: string, commandId: string, restore: () => void): Promise<void> {
		this.dismissToast();
		try {
			await connection.cancelDeferred(hostId, commandId);
			restore();
		} catch (err) {
			this.showToast(errorText(err));
		}
	}

	async save(): Promise<void> {
		if (this.busy || !this.validate()) return;
		this.busy = true;
		try {
			const target = this.editTarget();
			await this.ensureImagesOnTarget(target);
			const command = this.updateCommand();
			if (!command) {
				this.close();
				return;
			}
			await connection.sendCommand(target.hostId, { ...command, projectId: target.project.id });
			this.showToast(t('workUpdatedToast'));
			this.close();
		} catch (err) {
			this.error = errorText(err);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * «Avvia ora»: le regole della coda di Studio decidono dove (R-REM-09);
	 * «Nuovo worktree» lo chiede esplicitamente. Un lavoro in coda modificato si
	 * salva prima di partire.
	 */
	async start(): Promise<void> {
		// Senza progetto l'avvio chiede prima dove, e la chat resta vuota (S-03).
		if (this.mode === 'new' && !this.projectId) {
			this.browseProjects();
			return;
		}
		if (this.busy || !this.validate()) return;
		const destination = this.newWorktree ? 'new_lane' : 'auto';
		this.busy = true;
		try {
			if (this.mode === 'new') {
				// La macchina scelta decide dove parte (R-REM-20).
				const target = this.createTarget();
				// Macchina scelta ma spenta: il lavoro si mette in coda con la sua
				// assegnazione (R-REM-22), invece di partire su un'altra copia o
				// di farsi rifiutare l'avvio dall'host.
				const assignedName = this.machineId
					? this.machines.find((machine) => machine.id === this.machineId)?.name
					: undefined;
				const assignedOffline = Boolean(this.machineId) && !this.machines.some(
					(machine) => machine.id === this.machineId && machine.online
				);
				// RV-R2: «Avvia ora» non si differisce. Un avvio conservato dal
				// relay partirebbe da solo al ritorno della macchina, senza
				// nessuno davanti, e un secondo tocco ne creerebbe un altro.
				// Il lavoro si mette in coda, che e' quanto chiede R-REM-22.
				if ((!target.online && this.deferable) || assignedOffline) {
					this.busy = false;
					await this.queue(assignedOffline ? assignedName : undefined);
					return;
				}
				await this.ensureImagesOnTarget(target);
				if (this.withOptions) {
					const result = (await connection.sendCommand(target.hostId, {
						kind: 'create_task',
						projectId: target.project.id,
						prompt: this.prompt.trim(),
						schedule: null,
						options: this.optionsPayload(),
						images: this.stagedImages(),
						start: { destination }
					})) as { taskId: string; dispatch?: RemoteDispatchOutcome };
					this.taskId = result.taskId ?? null;
					this.handleOutcome(result.dispatch, target);
				} else {
					// Macchina precedente: crea e avvia con le regole che conosce.
					const created = (await connection.sendCommand(target.hostId, {
						kind: 'create_task',
						projectId: target.project.id,
						prompt: this.prompt.trim(),
						schedule: null
					})) as { taskId: string };
					this.taskId = created.taskId;
					// La creazione e' confermata: se l'avvio fallisce si ritenta sullo
					// stesso lavoro, senza crearne un secondo.
					this.hostId = target.hostId;
					this.projectId = target.project.id;
					this.mode = 'edit';
					this.clearSavedDraft();
					this.captureBaseline();
					const outcome = (await connection.sendCommand(target.hostId, {
						kind: 'run_task',
						projectId: target.project.id,
						taskId: created.taskId
					})) as RemoteDispatchOutcome | undefined;
					this.handleOutcome(outcome, target);
				}
			} else if (this.taskId) {
				// «Avvia» va alla macchina del lavoro, poi all'auto-avvio, poi
				// all'ultima usata (R-REM-19). L'assegnazione e' quella appena
				// confermata dal foglio (S11-Q2): dopo un cambio di macchina non si
				// usa la copia ancora in ritardo nello snapshot.
				const group = this.group;
				const task = this.task;
				if (!group || !task) {
					this.error = t('errUnknown');
					return;
				}
				const assignment = this.withOptions ? this.machineId : (this.machineId ?? task.machineId ?? null);
				const decision = runTaskTarget(group, task, assignment);
				if (decision.kind === 'unavailable') {
					// La scelta si salva comunque su una copia raggiungibile; l'avvio
					// no: una macchina spenta e' uno stato esplicito (R-REM-22).
					const update = this.updateCommand();
					if (update) {
						try {
							const fallback = this.editTarget();
							await connection.sendCommand(fallback.hostId, { ...update, projectId: fallback.project.id });
							this.captureBaseline();
						} catch {
							// Il salvataggio non cambia l'esito dell'avvio.
						}
					}
					this.error = this.unavailableText(decision);
					return;
				}
				const target: ProjectCopy = decision.copy;
				await this.ensureImagesOnTarget(target);
				const update = this.updateCommand();
				if (update) {
					// Aggiornamento e avvio sulla stessa copia: l'host che avvia ha
					// gia' l'assegnazione confermata.
					await connection.sendCommand(target.hostId, { ...update, projectId: target.project.id });
					this.captureBaseline();
				}
				const outcome = (await connection.sendCommand(target.hostId, {
					kind: 'run_task',
					projectId: target.project.id,
					taskId: this.taskId,
					...(this.withOptions ? { destination } : {})
				})) as RemoteDispatchOutcome | undefined;
				this.handleOutcome(outcome, target);
			}
		} catch (err) {
			this.error = errorText(err);
		} finally {
			this.busy = false;
		}
	}

	/** Macchina non disponibile: dice quale, invece di avviare altrove (S11-Q2). */
	private unavailableText(target: Extract<TaskRunTarget, { kind: 'unavailable' }>): string {
		const machine = target.name ?? target.machineId;
		return `${t('workOnMachine', { machine })}: ${t('errHostOffline')}`;
	}

	/** Programmazione di un lavoro in coda: si applica subito, come in Studio. */
	async applySchedule(when: WhenChoice): Promise<void> {
		if (this.busy || !this.taskId) return;
		this.busy = true;
		try {
			const target = this.editTarget();
			await connection.sendCommand(target.hostId, {
				kind: 'update_task',
				projectId: target.project.id,
				taskId: this.taskId,
				schedule: this.scheduleChoice(when)
			});
			this.showToast(t('workScheduleUpdated'));
			this.view = 'main';
		} catch (err) {
			this.error = errorText(err);
			this.view = 'main';
		} finally {
			this.busy = false;
		}
	}

	async move(delta: -1 | 1): Promise<void> {
		if (this.busy || !this.taskId) return;
		const queued = this.queuedTasks;
		const from = queued.findIndex((task) => task.id === this.taskId);
		const to = from + delta;
		if (from < 0 || to < 0 || to >= queued.length) return;
		this.busy = true;
		try {
			const target = this.editTarget();
			await connection.sendCommand(target.hostId, {
				kind: 'move_task',
				projectId: target.project.id,
				taskId: this.taskId,
				toIndex: to
			});
			this.showToast(to === 0 ? t('workNextToast') : t('workMovedToast', { pos: to + 1 }));
			this.view = 'main';
		} catch (err) {
			this.error = errorText(err);
			this.view = 'main';
		} finally {
			this.busy = false;
		}
	}

	async remove(): Promise<void> {
		if (this.busy || !this.taskId) return;
		this.busy = true;
		try {
			const target = this.editTarget();
			await connection.sendCommand(target.hostId, {
				kind: 'delete_task',
				projectId: target.project.id,
				taskId: this.taskId
			});
			this.showToast(t('workDeletedToast', { project: this.project?.name ?? '' }));
			this.close();
		} catch (err) {
			this.error = errorText(err);
			this.view = 'main';
		} finally {
			this.busy = false;
		}
	}

	// --- Esito dell'avvio e conferme (R-REM-10) ------------------------------

	private handleOutcome(outcome: RemoteDispatchOutcome | undefined, target: ProjectCopy): void {
		if (!outcome) {
			// Macchina senza esito strutturato: il lavoro e' partito dove ha deciso Studio.
			this.showToast(t('workStartedToast'));
			this.close();
			this.clearSavedDraft();
			queue.close();
			return;
		}
		if (outcome.status === 'started') {
			this.close();
			this.clearSavedDraft();
			// La coda può stare sotto alla nuova chat: a chat aperta va chiusa.
			queue.close();
			navigation.openChat({ hostId: target.hostId, projectId: target.project.id, laneId: outcome.laneId });
			return;
		}
		// La conferma vive sull'istantanea della macchina che ha risposto (R-REM-10).
		this.confirmationId = outcome.confirmationId;
		this.confirmationHostId = target.hostId;
		this.confirmationProjectId = target.project.id;
		this.confirmationSeen = false;
		this.selectedFiles = [];
		this.view = 'confirm';
	}

	/**
	 * Allinea la conferma all'istantanea: alla prima comparsa preseleziona i file
	 * suggeriti; se sparisce senza una nostra risposta, e' stata decisa su Studio.
	 */
	syncConfirmation(): void {
		if (!this.confirmationId || this.busy) return;
		const confirmation = this.confirmation;
		if (confirmation) {
			if (!this.confirmationSeen) {
				this.confirmationSeen = true;
				if (confirmation.kind === 'local_files') {
					this.selectedFiles = confirmation.files.filter((file) => file.suggested).map((file) => file.path);
				}
			}
			return;
		}
		if (this.confirmationSeen) {
			this.close();
			this.clearSavedDraft();
			this.showToast(t('workConfirmationResolvedDesktop'));
		}
	}

	toggleFile(path: string): void {
		this.selectedFiles = this.selectedFiles.includes(path)
			? this.selectedFiles.filter((value) => value !== path)
			: [...this.selectedFiles, path];
	}

	async respond(answer: RemoteDispatchAnswer): Promise<void> {
		const confirmationId = this.confirmationId;
		if (!confirmationId || this.busy) return;
		this.busy = true;
		try {
			const target =
				this.group?.copies.find(
					(copy) =>
						copy.hostId === this.confirmationHostId && copy.project.id === this.confirmationProjectId
				) ?? this.editTarget();
			const outcome = (await connection.sendCommand(target.hostId, {
				kind: 'respond_dispatch',
				projectId: target.project.id,
				confirmationId,
				answer
			})) as RemoteDispatchOutcome | undefined;
			if (answer.action === 'cancel') {
				// Nessun worktree: il lavoro resta in coda, dove Studio l'ha salvato.
				this.close();
				this.clearSavedDraft();
				this.showToast(t('workLeftInQueue'));
				return;
			}
			this.handleOutcome(outcome, target);
		} catch (err) {
			this.error = errorText(err);
		} finally {
			this.busy = false;
		}
	}
}

export const workSheet = new WorkSheetStore();
