/**
 * Stato della schermata Coda (S-25, S-27; R-REM-11, R-REM-12, R-REM-19, R-REM-22).
 *
 * Una coda sola per progetto: i lavori arrivano da `mergedTasks` (una voce per
 * lavoro, vince la replica piu' recente) e i rinvii da `deferredForGroup`.
 * Modifica e conferme riusano il foglio dei lavori (`workSheet`); qui restano
 * le operazioni dirette della coda: aggiunta rapida, riordino, eliminazione
 * con «Annulla», avvio e scelta della macchina.
 *
 * «Annulla» non e' un viaggio di andata e ritorno: l'eliminazione (come
 * l'annullamento di un rinvio) parte davvero allo scadere dell'avviso, cosi'
 * il lavoro resta intatto con tutte le impostazioni che il telefono non vede
 * (prewalk, avvio manuale, contesto editor). Chiudere la coda o cambiare
 * progetto chiude la finestra di annullamento ed esegue l'operazione.
 */

import type {
	CommandError,
	RemoteDispatchOutcome,
	RemoteScheduleChoice,
	RemoteTask
} from '../../src/protocol.ts';
import { connection } from './connection.svelte.ts';
import { navigation, type ChatRoute } from './navigation.svelte.ts';
import { workSheet } from './work.svelte.ts';
import { formatCommandError } from './errors.ts';
import { calculateScheduleEpoch, defaultScheduleTime, formatHHMM } from './schedule.ts';
import { t } from './i18n.ts';
import {
	copyForMachine,
	createTaskCopy,
	deferredForGroup,
	editTaskCopy,
	groupForProject,
	machineOptions,
	machinesAreLinked,
	mergedTasks,
	proposedMachine,
	runTaskTarget,
	taskMachine,
	type DeferredEntry,
	type MachineOption,
	type ProjectCopy,
	type ProjectGroup,
	type TaskEntry
} from './multiMachine.ts';

export type QueueScheduleWhen = 'manual' | 'reset' | 'at';

/** Avviso in basso, con l'azione «Annulla» quando il gesto si puo' disfare. */
export interface QueueToast {
	message: string;
	action?: { label: string; run: () => void | Promise<void> };
}

/** Lavori rinviati in attesa di una macchina spenta, raccolti per macchina. */
export interface QueueDeferredGroup {
	hostId: string;
	hostName: string;
	entries: DeferredEntry[];
}

/** Stato della macchina quando il lavoro non puo' partire adesso. */
export interface QueueOfflineInfo {
	lost: boolean;
	machineName: string;
	others: MachineOption[];
	canChangeMachine: boolean;
}

/** Durata della finestra di «Annulla»: quanto resta la riga o il rinvio in attesa. */
const UNDO_MS = 6000;

function errorText(err: unknown): string {
	if (err && typeof err === 'object' && 'code' in err) return formatCommandError(err as CommandError);
	if (err instanceof Error && err.message) return err.message;
	return t('errUnknown');
}

function responseCode(err: unknown): string | null {
	if (err && typeof err === 'object' && 'code' in err) {
		const code = err.code;
		return typeof code === 'string' ? code : null;
	}
	return null;
}

function deferredKey(entry: { hostId: string; commandId: string }): string {
	return `${entry.hostId}:${entry.commandId}`;
}

function chatKey(route: ChatRoute | null): string {
	if (!route) return '';
	if (route.isHistory) return `h:${route.hostId}:${route.projectId}:${route.sessionId}`;
	return `l:${route.hostId}:${route.projectId}:${route.laneId}:${route.messageId ?? ''}`;
}

interface PendingDelete {
	timer: ReturnType<typeof setTimeout>;
	entry: TaskEntry;
	fallback: ProjectCopy;
}

interface PendingDeferredCancel {
	timer: ReturnType<typeof setTimeout>;
	entry: DeferredEntry;
}

class QueueStore {
	isOpen = $state(false);
	hostId = $state('');
	projectId = $state('');

	/** Testo dell'aggiunta rapida in fondo alla schermata. */
	quickText = $state('');
	quickBusy = $state(false);

	toast = $state<QueueToast | null>(null);
	startingId = $state<string | null>(null);
	/** Ultimo lavoro creato dall'aggiunta rapida: la vista lo porta in fondo. */
	lastAddedId = $state<string | null>(null);

	menuTaskId = $state<string | null>(null);
	offlineTaskId = $state<string | null>(null);
	machineTaskId = $state<string | null>(null);
	scheduleTaskId = $state<string | null>(null);

	scheduleWhen = $state<QueueScheduleWhen>('manual');
	scheduleTime = $state(defaultScheduleTime());
	scheduleDay = $state<'today' | 'tomorrow'>('today');

	/** Righe tolte in attesa di conferma (o gia' eliminate, in attesa dello snapshot). */
	hiddenTasks = $state<string[]>([]);
	/** Rinvii annullati in attesa di conferma. */
	hiddenDeferred = $state<string[]>([]);

	private pendingDeletes = new Map<string, PendingDelete>();
	private pendingDeferredCancels = new Map<string, PendingDeferredCancel>();
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private openedChatKey = '';

	get projectKey(): string {
		return `${this.hostId}:${this.projectId}`;
	}

	get group(): ProjectGroup | null {
		if (!this.hostId || !this.projectId) return null;
		return groupForProject(connection.hosts, connection.hostStates, this.hostId, this.projectId);
	}

	get projectName(): string {
		return this.group?.name ?? '';
	}

	get machines(): MachineOption[] {
		const group = this.group;
		return group ? machineOptions(group) : [];
	}

	/**
	 * La scelta della macchina ha senso solo se le copie del progetto sono
	 * collegate fra loro (RV-R6): un id che Studio non riconosce farebbe
	 * fallire il lavoro con «machine unknown».
	 */
	get canChooseMachine(): boolean {
		const group = this.group;
		return Boolean(group && machinesAreLinked(group) && machineOptions(group).length > 1);
	}

	/** Tutti i lavori in coda del progetto, prima del filtro di «Annulla». */
	get rawTasks(): TaskEntry[] {
		const group = this.group;
		if (!group) return [];
		return [...mergedTasks(group)].sort((a, b) => a.task.position - b.task.position);
	}

	get tasks(): TaskEntry[] {
		const hidden = this.hiddenTasks;
		return this.rawTasks.filter((entry) => !hidden.includes(entry.task.id));
	}

	/** Lavori rinviati che aspettano una macchina spenta. */
	get deferred(): DeferredEntry[] {
		const group = this.group;
		if (!group) return [];
		const hidden = this.hiddenDeferred;
		return deferredForGroup(group, connection.hosts).filter((entry) => !hidden.includes(deferredKey(entry)));
	}

	get deferredGroups(): QueueDeferredGroup[] {
		const groups = new Map<string, QueueDeferredGroup>();
		for (const entry of this.deferred) {
			const existing = groups.get(entry.hostId);
			if (existing) existing.entries.push(entry);
			else groups.set(entry.hostId, { hostId: entry.hostId, hostName: entry.hostName, entries: [entry] });
		}
		return [...groups.values()];
	}

	get menuTask(): TaskEntry | null {
		return this.menuTaskId ? (this.tasks.find((entry) => entry.task.id === this.menuTaskId) ?? null) : null;
	}

	get menuIndex(): number {
		if (!this.menuTaskId) return -1;
		return this.tasks.findIndex((entry) => entry.task.id === this.menuTaskId);
	}

	get offlineTask(): TaskEntry | null {
		return this.offlineTaskId ? (this.tasks.find((entry) => entry.task.id === this.offlineTaskId) ?? null) : null;
	}

	get machineTask(): TaskEntry | null {
		return this.machineTaskId ? (this.tasks.find((entry) => entry.task.id === this.machineTaskId) ?? null) : null;
	}

	get scheduleTask(): TaskEntry | null {
		return this.scheduleTaskId
			? (this.tasks.find((entry) => entry.task.id === this.scheduleTaskId) ?? null)
			: null;
	}

	/** Un foglio della coda e' aperto: i gesti delle righe non devono partire. */
	get hasSheet(): boolean {
		return Boolean(this.menuTask || this.offlineTask || this.machineTask || this.scheduleTask);
	}

	machineIsAuto(task: RemoteTask): boolean {
		return !task.machineId;
	}

	machineOnline(task: RemoteTask): boolean {
		const group = this.group;
		if (!group) return false;
		if (!task.machineId) return group.reachable;
		return taskMachine(group, task)?.online ?? false;
	}

	machineLabel(task: RemoteTask): string {
		const group = this.group;
		if (!group) return '';
		if (!task.machineId) return this.machineOnline(task) ? t('workMachineAutoDispatch') : t('queueAutoAllOff');
		const option = taskMachine(group, task);
		const name = option?.name ?? t('queueTaskMachineUnknown');
		return option && !option.online ? t('queueMachineOff', { machine: name }) : name;
	}

	/** Stato del foglio «macchina spenta» per il lavoro aperto. */
	get offlineInfo(): QueueOfflineInfo | null {
		const entry = this.offlineTask;
		const group = this.group;
		if (!entry || !group) return null;
		const lost = connection.status !== 'connected';
		const assigned = taskMachine(group, entry.task);
		const effective = assigned ?? proposedMachine(group) ?? machineOptions(group)[0] ?? null;
		const machineName = entry.task.machineId
			? (assigned?.name ?? t('queueTaskMachineUnknown'))
			: (effective?.name ?? t('queueTaskMachineUnknown'));
		const others =
			!lost && this.canChooseMachine
				? machineOptions(group).filter(
						(machine) => machine.online && machine.id !== effective?.id && machine.id !== entry.task.machineId
					)
				: [];
		return {
			lost,
			machineName,
			others,
			canChangeMachine: !lost && this.canChooseMachine
		};
	}

	/** Orario scelto nel foglio di programmazione, epoch ms, o null se non valido. */
	get scheduleAtEpoch(): number | null {
		return calculateScheduleEpoch(this.scheduleTime, this.scheduleDay);
	}

	get scheduleValid(): boolean {
		if (this.scheduleWhen !== 'at') return true;
		const epoch = this.scheduleAtEpoch;
		return epoch !== null && epoch > Date.now();
	}

	/** Apre la coda di una copia del progetto (Home, chat o pulsante Coda). */
	open(hostId: string, projectId: string): void {
		if (this.isOpen) this.flushPending();
		this.hostId = hostId;
		this.projectId = projectId;
		this.isOpen = true;
		this.quickText = '';
		this.quickBusy = false;
		this.startingId = null;
		this.lastAddedId = null;
		this.hiddenTasks = [];
		this.hiddenDeferred = [];
		this.closeSheets();
		this.dismissToast();
		this.openedChatKey = chatKey(navigation.chat);
	}

	close(): void {
		if (!this.isOpen) return;
		this.flushPending();
		this.isOpen = false;
		this.closeSheets();
		this.dismissToast();
		this.quickText = '';
		this.quickBusy = false;
		this.startingId = null;
		this.lastAddedId = null;
		this.openedChatKey = '';
	}

	/** Se una chat si apre mentre la coda e' in vista, la coda lascia posto. */
	syncChatRoute(): void {
		if (!this.isOpen) return;
		if (chatKey(navigation.chat) !== this.openedChatKey) this.close();
	}

	// --- Avvisi ---------------------------------------------------------------

	showToast(message: string, action?: QueueToast['action']): void {
		clearTimeout(this.toastTimer);
		this.toast = { message, action };
		this.toastTimer = setTimeout(
			() => {
				this.toast = null;
			},
			action ? UNDO_MS : 3200
		);
	}

	dismissToast(): void {
		clearTimeout(this.toastTimer);
		this.toast = null;
	}

	// --- Fogli ----------------------------------------------------------------

	openMenu(taskId: string): void {
		if (!this.tasks.some((entry) => entry.task.id === taskId)) return;
		this.offlineTaskId = null;
		this.machineTaskId = null;
		this.scheduleTaskId = null;
		this.menuTaskId = taskId;
	}

	closeMenu(): void {
		this.menuTaskId = null;
	}

	openOffline(taskId: string): void {
		this.menuTaskId = null;
		this.machineTaskId = null;
		this.scheduleTaskId = null;
		this.offlineTaskId = taskId;
	}

	closeOffline(): void {
		this.offlineTaskId = null;
	}

	openMachine(taskId: string): void {
		this.menuTaskId = null;
		this.offlineTaskId = null;
		this.scheduleTaskId = null;
		this.machineTaskId = taskId;
	}

	closeMachine(): void {
		this.machineTaskId = null;
	}

	openSchedule(taskId: string): void {
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		if (!entry) return;
		this.menuTaskId = null;
		this.offlineTaskId = null;
		this.machineTaskId = null;
		this.scheduleTaskId = taskId;
		const schedule = entry.task.schedule;
		if (!schedule) {
			this.scheduleWhen = 'manual';
			this.scheduleTime = defaultScheduleTime();
			this.scheduleDay = 'today';
			return;
		}
		this.scheduleWhen = schedule.kind;
		if (schedule.kind === 'at' && !schedule.missed && schedule.notBefore != null) {
			this.scheduleTime = formatHHMM(schedule.notBefore);
			const when = new Date(schedule.notBefore);
			const now = new Date();
			this.scheduleDay =
				when.getFullYear() === now.getFullYear() &&
				when.getMonth() === now.getMonth() &&
				when.getDate() === now.getDate()
					? 'today'
					: 'tomorrow';
		} else {
			this.scheduleTime = defaultScheduleTime();
			this.scheduleDay = 'today';
		}
	}

	closeSchedule(): void {
		this.scheduleTaskId = null;
	}

	private closeSheets(): void {
		this.menuTaskId = null;
		this.offlineTaskId = null;
		this.machineTaskId = null;
		this.scheduleTaskId = null;
	}

	// --- Modifica, nuovo lavoro e conferme (riuso di workSheet) ---------------

	/** Apre il foglio di modifica del lavoro, sopra la coda. */
	edit(taskId: string): void {
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return;
		this.closeSheets();
		const target = editTaskCopy(group, entry.task, entry.copy);
		void workSheet.openTask({
			hostId: target.hostId,
			projectId: target.project.id,
			taskId
		});
	}

	/** «Nuovo lavoro con opzioni»: il foglio parte dal progetto della coda. */
	newWork(): void {
		if (!this.hostId) return;
		this.closeSheets();
		workSheet.openNew({
			hostId: this.hostId,
			projectId: this.projectId || undefined
		});
	}

	/**
	 * Le conferme di avvio (agenti attivi, file locali) sono le stesse del
	 * foglio dei lavori (R-REM-10): si mostrano li', cosi' rispondere chiude
	 * la domanda su Studio e su ogni altra superficie.
	 */
	private presentConfirmation(confirmationId: string, target: ProjectCopy, task: RemoteTask): void {
		// `openTask` azzera lo stato della conferma precedente (file suggeriti
		// compresi); subito dopo si passa alla vista di conferma, prima che il
		// foglio possa disegnare quella di modifica.
		void workSheet.openTask({
			hostId: target.hostId,
			projectId: target.project.id,
			taskId: task.id
		});
		workSheet.confirmationId = confirmationId;
		workSheet.confirmationHostId = target.hostId;
		workSheet.confirmationProjectId = target.project.id;
		workSheet.selectedFiles = [];
		workSheet.view = 'confirm';
		workSheet.isOpen = true;
	}

	// --- Aggiunta rapida ------------------------------------------------------

	/** Crea un lavoro dalla riga in fondo, con le impostazioni predefinite del progetto. */
	async quickAdd(): Promise<void> {
		const text = this.quickText.trim();
		if (!text || this.quickBusy) return;
		const group = this.group;
		if (!group) return;
		const target = createTaskCopy(group, null);
		// Come «Metti in coda»: solo un progetto che vive su una macchina spenta
		// resta nel relay e arriva al suo ritorno (R-REM-22).
		const defer = group.copies.length === 1 && !group.copies[0]!.online;
		const commandId = crypto.randomUUID();
		this.quickBusy = true;
		this.quickText = '';
		try {
			const result = (await connection.sendCommand(
				target.hostId,
				{
					kind: 'create_task',
					projectId: target.project.id,
					prompt: text,
					schedule: null
				},
				defer ? { deferIfOffline: true, commandId } : undefined
			)) as { taskId?: string; deferred?: boolean; commandId?: string } | undefined;
			const queued = result?.deferred === true || (defer && result === undefined);
			if (queued) {
				const deferredCommandId = result?.commandId ?? commandId;
				this.showToast(t('workDeferredToast', { machine: target.hostName }), {
					label: t('undo'),
					run: async () => {
						try {
							await connection.cancelDeferred(target.hostId, deferredCommandId);
							this.quickText = text;
						} catch (err) {
							this.showToast(errorText(err));
						}
					}
				});
				return;
			}
			const taskId = result?.taskId;
			if (taskId) {
				this.lastAddedId = taskId;
				this.showToast(t('workSavedToast', { project: target.project.name }), {
					label: t('queueEditAction'),
					run: () => {
						this.edit(taskId);
					}
				});
			}
		} catch (err) {
			this.quickText = text;
			this.showToast(errorText(err));
		} finally {
			this.quickBusy = false;
		}
	}

	// --- Riordino -------------------------------------------------------------

	/** Sposta il lavoro alla posizione fra i lavori in coda (0 = prossimo). */
	async move(taskId: string, toIndex: number): Promise<void> {
		const visible = this.tasks;
		const from = visible.findIndex((entry) => entry.task.id === taskId);
		if (from < 0) return;
		const to = Math.max(0, Math.min(visible.length - 1, toIndex));
		if (to === from) return;
		await this.flushPending();
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return;
		const target = editTaskCopy(group, entry.task, entry.copy);
		try {
			await connection.sendCommand(target.hostId, {
				kind: 'move_task',
				projectId: target.project.id,
				taskId,
				toIndex: to
			});
			if (this.menuTaskId === taskId) this.menuTaskId = null;
			this.showToast(to === 0 ? t('workNextToast') : t('workMovedToast', { pos: to + 1 }));
		} catch (err) {
			this.showToast(errorText(err));
		}
	}

	step(taskId: string, delta: -1 | 1): void {
		const from = this.tasks.findIndex((entry) => entry.task.id === taskId);
		const to = from + delta;
		if (from < 0 || to < 0 || to >= this.tasks.length) return;
		void this.move(taskId, to);
	}

	moveToTop(taskId: string): void {
		const from = this.tasks.findIndex((entry) => entry.task.id === taskId);
		if (from <= 0) return;
		void this.move(taskId, 0);
	}

	// --- Eliminazione con «Annulla» -------------------------------------------

	remove(taskId: string): void {
		if (this.hiddenTasks.includes(taskId)) return;
		const entry = this.rawTasks.find((candidate) => candidate.task.id === taskId);
		if (!entry) return;
		const timer = setTimeout(() => {
			void this.commitDelete(taskId);
		}, UNDO_MS);
		this.pendingDeletes.set(taskId, { timer, entry, fallback: entry.copy });
		this.hiddenTasks = [...this.hiddenTasks, taskId];
		if (
			this.menuTaskId === taskId ||
			this.offlineTaskId === taskId ||
			this.machineTaskId === taskId ||
			this.scheduleTaskId === taskId
		) {
			this.closeSheets();
		}
		this.showToast(t('queueDeletedToast'), {
			label: t('undo'),
			run: () => {
				const pending = this.pendingDeletes.get(taskId);
				if (pending) {
					clearTimeout(pending.timer);
					this.pendingDeletes.delete(taskId);
				}
				this.hiddenTasks = this.hiddenTasks.filter((id) => id !== taskId);
			}
		});
	}

	private async commitDelete(taskId: string): Promise<void> {
		const pending = this.pendingDeletes.get(taskId);
		if (!pending) return;
		this.pendingDeletes.delete(taskId);
		clearTimeout(pending.timer);
		const group = groupForProject(
			connection.hosts,
			connection.hostStates,
			pending.entry.copy.hostId,
			pending.entry.copy.project.id
		);
		const current = group
			? mergedTasks(group).find((candidate) => candidate.task.id === taskId)?.task
			: undefined;
		if (group && !current) {
			// Gia' sparito dallo snapshot: qualcuno lo ha avviato o eliminato.
			return;
		}
		const task = current ?? pending.entry.task;
		const target = group ? editTaskCopy(group, task, pending.fallback) : pending.fallback;
		try {
			await connection.sendCommand(target.hostId, {
				kind: 'delete_task',
				projectId: target.project.id,
				taskId
			});
		} catch (err) {
			if (responseCode(err) === 'not_found') return;
			// Non e' stato eliminato: torna visibile e l'errore si dice.
			this.hiddenTasks = this.hiddenTasks.filter((id) => id !== taskId);
			this.showToast(errorText(err));
		}
	}

	// --- Annullamento dei lavori rinviati -------------------------------------

	cancelDeferred(entry: DeferredEntry): void {
		const key = deferredKey(entry);
		if (this.hiddenDeferred.includes(key) || this.pendingDeferredCancels.has(key)) return;
		const timer = setTimeout(() => {
			void this.commitDeferredCancel(entry);
		}, UNDO_MS);
		this.pendingDeferredCancels.set(key, { timer, entry });
		this.hiddenDeferred = [...this.hiddenDeferred, key];
		this.showToast(t('queueDeferredCancelled'), {
			label: t('queueRestore'),
			run: () => {
				const pending = this.pendingDeferredCancels.get(key);
				if (pending) {
					clearTimeout(pending.timer);
					this.pendingDeferredCancels.delete(key);
				}
				this.hiddenDeferred = this.hiddenDeferred.filter((candidate) => candidate !== key);
			}
		});
	}

	private async commitDeferredCancel(entry: DeferredEntry): Promise<void> {
		const key = deferredKey(entry);
		const pending = this.pendingDeferredCancels.get(key);
		if (pending) {
			this.pendingDeferredCancels.delete(key);
			clearTimeout(pending.timer);
		}
		try {
			await connection.cancelDeferred(entry.hostId, entry.commandId);
		} catch (err) {
			// Gia' consegnato o rifiutato: torna visibile e l'errore si dice (RV-R7).
			this.hiddenDeferred = this.hiddenDeferred.filter((candidate) => candidate !== key);
			this.showToast(errorText(err));
		}
	}

	// --- Macchina -------------------------------------------------------------

	/** Cambia la macchina del lavoro; `null` = dove e' acceso l'auto-avvio. */
	async applyMachine(taskId: string, machineId: string | null): Promise<void> {
		this.machineTaskId = null;
		this.offlineTaskId = null;
		const ok = await this.sendMachine(taskId, machineId);
		if (!ok) return;
		if (!machineId) {
			this.showToast(t('queueAssignAuto'));
			return;
		}
		const name = this.machines.find((machine) => machine.id === machineId)?.name ?? t('queueTaskMachineUnknown');
		this.showToast(t('queueAssignedTo', { machine: name }));
	}

	private async sendMachine(
		taskId: string,
		machineId: string | null,
		preferred?: ProjectCopy
	): Promise<boolean> {
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return false;
		const target = preferred ?? editTaskCopy(group, entry.task, entry.copy);
		try {
			await connection.sendCommand(target.hostId, {
				kind: 'update_task',
				projectId: target.project.id,
				taskId,
				options: { machineId }
			});
			return true;
		} catch (err) {
			this.showToast(errorText(err));
			return false;
		}
	}

	/** «Avvia su <altra macchina>» dal foglio della macchina spenta. */
	async startOnMachine(taskId: string, machineId: string): Promise<void> {
		this.offlineTaskId = null;
		this.machineTaskId = null;
		const group = this.group;
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		if (!group || !entry) return;
		const chosen = copyForMachine(group, machineId);
		const target = chosen?.online ? chosen : editTaskCopy(group, entry.task, entry.copy);
		if (!(await this.sendMachine(taskId, machineId, target))) return;
		await this.start(taskId, machineId);
	}

	// --- Avvio ----------------------------------------------------------------

	/**
	 * «Avvia» diretto. La macchina e' quella decisa dalle regole di Studio
	 * (assegnata, auto-avvio, ultima usata): `machineOverride` serve quando
	 * l'assegnazione e' appena stata confermata qui (S11-Q2).
	 */
	async start(taskId: string, machineOverride?: string | null): Promise<void> {
		if (this.startingId) return;
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return;
		if (connection.status !== 'connected') {
			this.openOffline(taskId);
			return;
		}
		const decision = runTaskTarget(group, entry.task, machineOverride);
		if (decision.kind === 'unavailable') {
			this.openOffline(taskId);
			return;
		}
		const target = decision.copy;
		this.startingId = taskId;
		this.closeSheets();
		try {
			const outcome = (await connection.sendCommand(target.hostId, {
				kind: 'run_task',
				projectId: target.project.id,
				taskId
			})) as RemoteDispatchOutcome | undefined;
			if (!outcome) {
				// Macchina senza esito strutturato: il lavoro e' partito li'.
				this.showToast(t('workStartedToast'));
				return;
			}
			if (outcome.status === 'started') {
				const laneId = outcome.laneId;
				this.showToast(t('queueStartedOn', { machine: target.hostName }), {
					label: t('queueOpen'),
					run: () => {
						this.close();
						navigation.openChat({ hostId: target.hostId, projectId: target.project.id, laneId });
					}
				});
				return;
			}
			this.presentConfirmation(outcome.confirmationId, target, entry.task);
		} catch (err) {
			if (responseCode(err) === 'host_offline') this.openOffline(taskId);
			else this.showToast(errorText(err));
		} finally {
			this.startingId = null;
		}
	}

	// --- Programmazione -------------------------------------------------------

	async applySchedule(): Promise<void> {
		const taskId = this.scheduleTaskId;
		if (!taskId) return;
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return;
		let choice: RemoteScheduleChoice | null = null;
		if (this.scheduleWhen === 'reset') {
			choice = { kind: 'reset' };
		} else if (this.scheduleWhen === 'at') {
			const epoch = this.scheduleAtEpoch;
			if (epoch === null || epoch <= Date.now()) return;
			choice = { kind: 'at', notBefore: epoch };
		}
		const target = editTaskCopy(group, entry.task, entry.copy);
		try {
			await connection.sendCommand(target.hostId, {
				kind: 'update_task',
				projectId: target.project.id,
				taskId,
				schedule: choice
			});
			this.scheduleTaskId = null;
			this.showToast(t('workScheduleUpdated'));
		} catch (err) {
			this.showToast(errorText(err));
		}
	}

	/** «Togli» sull'orario saltato: il lavoro torna senza programmazione. */
	async clearSchedule(taskId: string): Promise<void> {
		const entry = this.tasks.find((candidate) => candidate.task.id === taskId);
		const group = this.group;
		if (!entry || !group) return;
		const previous = entry.task.schedule;
		const target = editTaskCopy(group, entry.task, entry.copy);
		try {
			await connection.sendCommand(target.hostId, {
				kind: 'update_task',
				projectId: target.project.id,
				taskId,
				schedule: null
			});
			// Un «a un orario» gia' passato non si puo' rimandare a Studio: la
			// programmazione si rimette solo se e' ancora valida.
			const restoreChoice: RemoteScheduleChoice | null = previous
				? previous.kind === 'reset'
					? { kind: 'reset' }
					: previous.notBefore != null && previous.notBefore > Date.now()
						? { kind: 'at', notBefore: previous.notBefore }
						: null
				: null;
			const action: QueueToast['action'] = restoreChoice
				? {
						label: t('undo'),
						run: async () => {
							const current = this.tasks.find((candidate) => candidate.task.id === taskId);
							const currentGroup = this.group;
							if (!current || !currentGroup) return;
							const restoreTarget = editTaskCopy(currentGroup, current.task, current.copy);
							try {
								await connection.sendCommand(restoreTarget.hostId, {
									kind: 'update_task',
									projectId: restoreTarget.project.id,
									taskId,
									schedule: restoreChoice
								});
								this.showToast(t('workScheduleUpdated'));
							} catch (err) {
								this.showToast(errorText(err));
							}
						}
					}
				: undefined;
			this.showToast(t('queueScheduleRemoved'), action);
		} catch (err) {
			this.showToast(errorText(err));
		}
	}

	// --- Operazioni in attesa -------------------------------------------------

	/** Esegue subito eliminazioni e annullamenti ancora nella finestra di «Annulla». */
	private async flushPending(): Promise<void> {
		const deletes = [...this.pendingDeletes.keys()];
		const cancels = [...this.pendingDeferredCancels.values()];
		this.pendingDeferredCancels.clear();
		await Promise.all([
			...deletes.map((taskId) => this.commitDelete(taskId)),
			...cancels.map((pending) => this.commitDeferredCancel(pending.entry))
		]);
	}
}

export const queue = new QueueStore();
