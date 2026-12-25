import {
	invoke,
	listen,
	LOCAL_MACHINE,
	routeErrorText,
	type BackendCommand,
	type MachineId,
	type UnlistenFn
} from '#lib/backend/ipc.ts';
import { t } from './i18n.ts';
import { pathKey } from '#lib/utils/paths.ts';
import { samePathLoose } from '#lib/stores/remoteQueue.ts';
import {
	newAutomationDefinition,
	type AutomationContext,
	type AutomationDefinition,
	type AutomationDraft,
	type AutomationEvent,
	type AutomationOccurrence,
	type AutomationOutput,
	type AutomationPreview,
	type AutomationSettings,
	type AutomationSnapshot,
	type AutomationState
} from './types.ts';

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
/** Un errore del collegamento va mostrato con la frase tradotta (R-MI-79). */
function userErrorText(error: unknown, machine: MachineId): string {
	return machine === LOCAL_MACHINE ? errorText(error) : routeErrorText(error);
}
function nativeAvailable(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Per quanto vale la copia delle automazioni di un'altra macchina. Di la' non
 * arriva `automations://changed`: senza una scadenza la finestra mostrerebbe
 * per sempre le regole lette al primo giro.
 */
const REMOTE_SNAPSHOT_TTL_MS = 30_000;

export class AutomationsStore {
	snapshot = $state<AutomationSnapshot | null>(null);
	loading = $state(false);
	error = $state<string | null>(null);
	opened = $state(false);
	/**
	 * Macchina delle automazioni mostrate (D-C3): quella del progetto aperto,
	 * altrimenti questa. Come per i modelli di una sessione, le regole di un
	 * progetto remoto sono quelle di la' e si modificano con `{ machine }`.
	 */
	machine = $state<MachineId>(LOCAL_MACHINE);
	projectFilter = $state<string | null>(null);
	selectedId = $state<string | null>(null);
	selectedRunId = $state<string | null>(null);
	editingDraft = $state<AutomationDraft | null>(null);
	createWithAi = $state(false);
	attentionOnly = $state(false);
	private initialized = false;
	private initialization: Promise<void> | null = null;
	/** Ultima copia letta per macchina: cambiando progetto si riparte da qui. */
	private machineSnapshots = $state<Record<MachineId, { snapshot: AutomationSnapshot; at: number }>>({});
	private refreshing = new Map<MachineId, Promise<AutomationSnapshot>>();
	private refreshAgain = new Set<MachineId>();
	/** Dopo un giro andato male non si ritenta a ogni disegno della vista. */
	private machineRetryAt = new Map<MachineId, number>();
	private refreshTimer: number | undefined;
	private unlisteners: UnlistenFn[] = [];
	private lastContext = '';
	private contextQueue: Promise<void> = Promise.resolve();

	get definitions(): AutomationDefinition[] { return this.snapshot?.definitions ?? []; }
	get drafts(): AutomationDraft[] { return this.snapshot?.drafts ?? []; }
	get runs(): AutomationOccurrence[] { return this.snapshot?.runs ?? []; }
	get selected(): AutomationDefinition | null {
		return this.definitions.find((definition) => definition.id === this.selectedId) ?? null;
	}

	async init(): Promise<void> {
		if (this.initialized) return;
		if (this.initialization) return this.initialization;
		this.initialization = this.initialize().finally(() => { this.initialization = null; });
		return this.initialization;
	}
	private async initialize(): Promise<void> {
		if (!nativeAvailable()) {
			this.error = t('store_error_desktop_required');
			return;
		}
		this.loading = true;
		try {
			// Gli eventi sono del backend di questa macchina: la copia remota si
			// rilegge a richiesta, non la toccano i cambiamenti locali.
			this.unlisteners.push(await listen('automations://changed', () => this.scheduleRefresh(LOCAL_MACHINE)));
			this.unlisteners.push(await listen<{ draftId: string }>('automations://review', (event) => {
				void this.openReview(event.payload.draftId, LOCAL_MACHINE).catch((error) => { this.error = errorText(error); });
			}));
			await this.refresh(this.machine);
			this.initialized = true;
		} catch (error) {
			this.error = errorText(error);
			for (const unlisten of this.unlisteners.splice(0)) unlisten();
			throw error;
		} finally {
			this.loading = false;
		}
	}
	private scheduleRefresh(machine: MachineId): void {
		if (this.refreshTimer !== undefined) return;
		// L'output arriva a blocchi: non serve una query SQLite per ciascun byte.
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = undefined;
			void this.refresh(machine).catch((error) => {
				if (this.machine === machine) this.error = errorText(error);
			});
		}, 100);
	}
	/**
	 * Rilegge lo snapshot della macchina indicata. Le richieste di macchine
	 * diverse non si confondono: una risposta locale non deve sovrascrivere la
	 * copia remota mostrata, e viceversa.
	 */
	async refresh(machine: MachineId = this.machine): Promise<AutomationSnapshot> {
		const pending = this.refreshing.get(machine);
		if (pending) {
			this.refreshAgain.add(machine);
			return pending;
		}
		const request = (async () => {
			let snapshot: AutomationSnapshot;
			do {
				this.refreshAgain.delete(machine);
				snapshot = await invoke<AutomationSnapshot>('automations_snapshot', undefined, { machine });
				this.adoptSnapshot(machine, snapshot);
			} while (this.refreshAgain.delete(machine));
			return snapshot;
		})().catch((error) => {
			if (this.machine === machine) this.error = userErrorText(error, machine);
			throw error;
		}).finally(() => { this.refreshing.delete(machine); });
		this.refreshing.set(machine, request);
		return request;
	}
	private adoptSnapshot(machine: MachineId, snapshot: AutomationSnapshot): void {
		this.machineSnapshots = { ...this.machineSnapshots, [machine]: { snapshot, at: Date.now() } };
		if (this.machine !== machine) return;
		this.snapshot = snapshot;
		this.error = null;
	}
	/** Copia pubblicata di una macchina: quella mostrata, o l'ultima letta. */
	snapshotFor(machine: MachineId = this.machine): AutomationSnapshot | null {
		if (machine === this.machine) return this.snapshot;
		return this.machineSnapshots[machine]?.snapshot ?? null;
	}
	/**
	 * Mostra le automazioni della macchina indicata, come `configFor(machine)`
	 * fa coi modelli. La copia locale resta aggiornata dagli eventi; quella di
	 * un'altra macchina si rilegge quando e' vecchia, perche' di la' non arriva
	 * alcun evento.
	 */
	async ensureMachine(machine: MachineId = LOCAL_MACHINE): Promise<void> {
		const changed = machine !== this.machine;
		if (changed) {
			this.machine = machine;
			this.snapshot = this.machineSnapshots[machine]?.snapshot ?? null;
			// L'errore era dell'altra macchina: non resta appeso alla nuova.
			this.error = null;
			this.selectedId = null;
			this.selectedRunId = null;
			this.editingDraft = null;
		}
		if (!this.initialized) {
			await this.init();
			if (!this.initialized) return;
		}
		// Qui gli eventi locali tengono la copia allineata: inutile rileggerla.
		if (machine === LOCAL_MACHINE) return;
		const cached = this.machineSnapshots[machine];
		if (cached && Date.now() - cached.at < REMOTE_SNAPSHOT_TTL_MS) return;
		await this.refresh(machine);
	}
	/**
	 * Apre la vista sulle automazioni di `machine` (D-C3): quella del progetto
	 * scelto, altrimenti questa. Il filtro resta il percorso del progetto, che
	 * vive sulla macchina indicata e non su quella di chi guarda.
	 */
	open(projectPath?: string, machine: MachineId = LOCAL_MACHINE): void {
		this.projectFilter = projectPath || null;
		this.opened = true;
		void this.ensureMachine(machine).catch((error) => { this.error = userErrorText(error, machine); });
	}
	close(): void { this.opened = false; }
	newDraft(projectPath = ''): AutomationDraft {
		const now = Date.now();
		const draft: AutomationDraft = {
			id: crypto.randomUUID(), definition: newAutomationDefinition(projectPath),
			baseRevision: null, conversation: [], createdAt: now, updatedAt: now, source: 'user'
		};
		this.editingDraft = draft;
		this.createWithAi = false;
		this.open(projectPath, this.machine);
		return draft;
	}
	edit(definition: AutomationDefinition): AutomationDraft {
		const existing = this.drafts.find((draft) => draft.definition.id === definition.id && draft.baseRevision === definition.revision);
		const now = Date.now();
		const draft = existing ? structuredClone($state.snapshot(existing)) : {
			id: crypto.randomUUID(), definition: structuredClone($state.snapshot(definition)),
			baseRevision: definition.revision, conversation: [], createdAt: now, updatedAt: now, source: 'user'
		};
		this.editingDraft = draft;
		this.createWithAi = false;
		this.selectedId = definition.id;
		this.opened = true;
		return draft;
	}
	async openReview(draftId: string, machine: MachineId = this.machine): Promise<void> {
		const snapshot = await this.refresh(machine);
		const draft = snapshot.drafts.find((candidate) => candidate.id === draftId);
		if (!draft) throw new Error(t('store_error_draft_unavailable'));
		await this.ensureMachine(machine);
		this.editingDraft = structuredClone($state.snapshot(draft));
		this.createWithAi = false;
		this.opened = true;
	}
	private async mutate<T>(command: BackendCommand, args: Record<string, unknown>, target?: MachineId): Promise<T> {
		// La macchina si cattura prima: una risposta in ritardo non deve
		// rileggere le automazioni di un'altra macchina. Le superfici globali
		// (l'indicatore in basso) passano la loro, anche se la vista e' su
		// un'altra.
		const machine = target ?? this.machine;
		try {
			const result = await invoke<T>(command, args, { machine });
			await this.refresh(machine);
			return result;
		} catch (error) {
			if (this.machine === machine) this.error = userErrorText(error, machine);
			throw error;
		}
	}
	async saveDraft(draft: AutomationDraft): Promise<AutomationDraft> {
		return this.mutate('automations_save_draft', { draft: $state.snapshot(draft) });
	}
	async activate(draftId: string, expectedRevision: number | null): Promise<AutomationDefinition> {
		const definition = await this.mutate<AutomationDefinition>('automations_activate', { draftId, expectedRevision });
		if (this.editingDraft?.id === draftId) this.editingDraft = null;
		this.selectedId = definition.id;
		return definition;
	}
	async setState(id: string, state: AutomationState): Promise<void> { await this.mutate('automations_set_state', { id, state }); }
	async remove(id: string, deleteHistory = false): Promise<void> {
		await this.mutate('automations_delete', { id, deleteHistory });
		if (this.selectedId === id) this.selectedId = null;
	}
	async runNow(id: string, targetPaths?: string[]): Promise<AutomationOccurrence> {
		return this.mutate('automations_run_now', { id, targetPaths: targetPaths ?? null });
	}
	async cancel(runId: string, executionId?: string, machine: MachineId = this.machine): Promise<void> {
		await this.mutate('automations_cancel', { runId, executionId: executionId ?? null }, machine);
	}
	async extendWait(runId: string, executionId: string, minutes: number): Promise<void> {
		await this.mutate('automations_extend_wait', { runId, executionId, minutes });
	}
	async acknowledge(runId: string, resolveUnknown = false, machine: MachineId = this.machine): Promise<void> {
		await this.mutate('automations_acknowledge', { runId, resolveUnknown }, machine);
	}
	async saveSettings(settings: AutomationSettings): Promise<void> { await this.mutate('automations_settings', { settings: $state.snapshot(settings) }); }
	async preview(definition: AutomationDefinition): Promise<AutomationPreview> {
		return invoke('automations_preview', { definition: $state.snapshot(definition) }, { machine: this.machine });
	}
	async getOutput(executionId: string, offset = 0, limit = 64 * 1024): Promise<AutomationOutput> {
		return invoke('automations_output', { executionId, offset, limit }, { machine: this.machine });
	}
	async exportDefinitions(ids: string[]): Promise<string> {
		return invoke('automations_export', { ids }, { machine: this.machine });
	}
	async importDefinitions(json: string): Promise<AutomationDraft[]> { return this.mutate('automations_import', { json }); }
	async putSecret(id: string, value: string): Promise<void> {
		await invoke('automations_secret_put', { id, value }, { machine: this.machine });
	}
	async deleteSecret(id: string): Promise<void> {
		await invoke('automations_secret_delete', { id }, { machine: this.machine });
	}
	async emitEvent(event: AutomationEvent): Promise<void> {
		if (!nativeAvailable()) return;
		await invoke('automations_event', { event });
	}
	updateContext(context: AutomationContext): Promise<void> {
		const json = JSON.stringify(context);
		if (json === this.lastContext) return this.contextQueue;
		this.lastContext = json;
		// Snapshot ordinati anche se una risposta IPC precedente e' piu' lenta.
		this.contextQueue = this.contextQueue.catch(() => {}).then(async () => {
			await invoke('automations_update_context', { context });
		}).catch((error) => {
			if (this.lastContext === json) this.lastContext = '';
			this.error = errorText(error);
			// Chi chiama deve sapere che il contesto non e' arrivato.
			throw error;
		});
		return this.contextQueue;
	}
	/**
	 * C'e' un'automazione al lavoro su questo progetto. Per un progetto di
	 * un'altra macchina conta la copia pubblicata da quella macchina: il disco
	 * di questa non sa nulla di quel lavoro, e lo stesso percorso qui puo'
	 * essere un'altra tessera.
	 */
	projectIsReserved(projectPath: string, machine: MachineId = LOCAL_MACHINE): boolean {
		return this.activeRunsFor(projectPath, machine).length > 0;
	}
	activeRunsFor(projectPath: string, machine: MachineId = LOCAL_MACHINE): AutomationOccurrence[] {
		const snapshot = this.snapshotFor(machine);
		if (!snapshot) {
			// Mai letta: si chiede adesso a quella macchina, e il prossimo
			// controllo (o l'apertura della vista) rispondera' con i suoi dati.
			// Se la macchina e' spenta non si ritenta a ogni disegno.
			if (machine !== LOCAL_MACHINE && Date.now() >= (this.machineRetryAt.get(machine) ?? 0)) {
				void this.refresh(machine).catch(() => {
					this.machineRetryAt.set(machine, Date.now() + REMOTE_SNAPSHOT_TTL_MS);
				});
			}
			return [];
		}
		return snapshot.runs.filter((run) => run.executions.some((execution) =>
			(execution.state === 'running' || execution.state === 'needsInput') &&
			execution.targets.some((target) => target.kind === 'project' && this.sameProjectPath(target.path, projectPath, machine))
		));
	}
	/**
	 * Confronto di percorsi fra sistemi diversi: lo snapshot di un'altra
	 * macchina porta i suoi percorsi, e `pathKey` di questa li corromperebbe.
	 */
	private sameProjectPath(candidate: string, projectPath: string, machine: MachineId): boolean {
		if (machine === LOCAL_MACHINE) return pathKey(candidate) === pathKey(projectPath);
		return samePathLoose(candidate, projectPath);
	}
	destroy(): void {
		clearTimeout(this.refreshTimer);
		this.refreshTimer = undefined;
		for (const unlisten of this.unlisteners.splice(0)) unlisten();
		this.initialized = false;
		this.lastContext = '';
		this.machine = LOCAL_MACHINE;
		this.machineSnapshots = {};
		this.machineRetryAt.clear();
	}
}
export const automationsStore = new AutomationsStore();
