/**
 * Gestione dei task da remoto (Gate R44, R5): creare, modificare, programmare,
 * spostare ed eliminare task in coda. `handleRemoteCommand` ha gia' verificato
 * progetto, appartenenza del task e stato in coda.
 */

import { invoke } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import type {
	RemoteScheduleChoice,
	RemoteTaskOptions,
	RemotePromptImage,
	RemoteImageRef,
	RemoteTaskDetail,
	RemoteTaskImage,
	RemoteTaskSchedule,
	RemoteTaskDelivery
} from '$remote-protocol';
import { TASK_DETAIL_MAX_BYTES } from '$remote-protocol';
import { RemoteCommandFailure, validateImageRefs, type RemoteTaskPatch } from './commands';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import { taskStore, type StudioTask, type TaskSchedule } from '#lib/stores/tasks.svelte.ts';
import { buildAtSchedule } from '#lib/quota/scheduleTarget.ts';
import { requestTaskTitle } from '#lib/stores/backgroundJobs.svelte.ts';
import type { DroppedImage } from '#lib/agent/chatDrop.ts';
import type { ImageContent } from '#lib/agent/wire.ts';
import type { StudioTaskOptions } from '#lib/stores/taskSerialization.ts';
import { createDirectiveSnapshot, type TaskDirectiveSnapshot } from '#lib/stores/taskDirectives.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { STANDARD_ROLE_METAS } from '#lib/stores/modelSettingsHelpers.ts';
import { roleConfigFromSelector } from '#lib/components/taskRoleConfig.ts';
const MAX_PROMPT_LENGTH = 20_000;
/** Margine di tolleranza per sfasamento orologio client/host (60 secondi). */
const SKEW_TOLERANCE_MS = 60_000;
/** Limite massimo nel futuro per una programmazione ad orario (365 giorni). */
const MAX_FUTURE_SCHEDULE_MS = 365 * 24 * 60 * 60 * 1000;

export interface TaskCommandDeps {
	findProject: (projectId: string) => { id: string; canonicalProjectPath?: string | null; taskDefaults?: { role?: string } | null } | undefined;
	loadProject: (projectPath: string) => Promise<boolean>;
	createTask: (projectPath: string) => StudioTask;
	/**
	 * Con `projectPath` cerca e modifica solo la copia di quel progetto: lo
	 * stesso id vive anche negli specchi delle code delle altre macchine.
	 */
	taskById: (taskId: string, projectPath?: string) => StudioTask | undefined;
	tasksFor: (projectPath: string) => StudioTask[];
	updateTask: (
		taskId: string,
		prompt: string,
		images?: ImageContent[],
		options?: StudioTaskOptions,
		projectPath?: string,
		imageRefs?: StudioTask['imageRefs']
	) => void;
	updatePrompt: (taskId: string, prompt: string, projectPath?: string) => void;
	deleteTask: (taskId: string, projectPath?: string) => void;
	/**
	 * Macchina del lavoro (`StudioTask.machineId`), fuori da `options` perche'
	 * nel task sta alla radice: `null` toglie la scelta.
	 */
	setTaskMachine?: (taskId: string, machineId: string | null, projectPath?: string) => void;
	setSchedule: (taskId: string, schedule: TaskSchedule | undefined, projectPath?: string) => void;
	moveTaskToIndex: (taskId: string, toIndex: number, projectPath?: string) => void;
	buildResetSchedule: (task: Pick<StudioTask, 'options'>) => TaskSchedule | null;
	requestTaskTitle?: (taskId: string, projectPath?: string) => void;
	/**
	 * Ruoli configurati (`ruolo -> provider/id[:thinking]`) e selettori noti. Li
	 * passa chi crea i comandi: lo store dei modelli trascina il terminale, che
	 * qui non serve.
	 */
	roleModels?: () => Readonly<Record<string, string>>;
	knownSelectors?: () => ReadonlySet<string>;
	/** Orario e provider attuali della programmazione, come nell'istantanea. */
	scheduleTarget?: (task: StudioTask) => { dueAt?: number; provider?: string } | undefined;
	/**
	 * Macchine note al collegamento fra computer (R-REM-19): id di questa
	 * macchina e peer. Il telefono parla di machine id del collegamento, il
	 * task salvato usa `local` per questa macchina come fa il TaskEditor.
	 */
	machines?: () => { selfId: string | null; peers: readonly { id: string; name?: string }[] };
	now?: () => number;
	/**
	 * Inserimento durevole di un lavoro rinviato (S11-Q1), fornito dallo
	 * store: `deliveryId` e' l'identita' stabile del tentativo, un secondo
	 * invio con lo stesso id riusa il task gia' creato, e un orario `at` gia'
	 * passato viene salvato marcato `missed` prima di essere visibile allo
	 * scheduler. `await` di questa promessa e' la conferma di salvataggio che
	 * il relay aspetta per togliere la voce dall'outbox.
	 */
	deliverQueuedTask: (input: {
		projectPath: string;
		deliveryId: string;
		prompt: string;
		images?: ImageContent[];
		options?: StudioTaskOptions;
		schedule?: TaskSchedule;
		machineId?: string;
	}) => Promise<{ taskId: string; created: boolean }>;
}

const defaultDeps: TaskCommandDeps = {
	findProject: (projectId: string) => projectStore.projects.find((p) => p.id === projectId),
	loadProject: (projectPath: string) => taskStore.loadProject(projectPath),
	createTask: (projectPath: string) => taskStore.createTask(projectPath),
	taskById: (taskId: string, projectPath?: string) =>
		projectPath ? taskStore.taskInProject(projectPath, taskId) : taskStore.taskById(taskId),
	tasksFor: (projectPath: string) => taskStore.tasksFor(projectPath),
	updateTask: (taskId: string, prompt: string, images?: ImageContent[], options?: StudioTaskOptions, projectPath?: string, imageRefs?: StudioTask['imageRefs']) =>
		taskStore.updateTask(taskId, prompt, images, options, projectPath, imageRefs),
	updatePrompt: (taskId: string, prompt: string, projectPath?: string) =>
		taskStore.updatePrompt(taskId, prompt, projectPath),
	deleteTask: (taskId: string, projectPath?: string) => taskStore.deleteTask(taskId, projectPath),
	setTaskMachine: (taskId: string, machineId: string | null, projectPath?: string) =>
		taskStore.setTaskMachine(taskId, machineId, projectPath),
	setSchedule: (taskId: string, schedule: TaskSchedule | undefined, projectPath?: string) =>
		taskStore.setSchedule(taskId, schedule, projectPath),
	moveTaskToIndex: (taskId: string, toIndex: number, projectPath?: string) =>
		taskStore.moveTaskToIndex(taskId, toIndex, projectPath),
	buildResetSchedule: () => null,
	requestTaskTitle: (taskId: string, projectPath?: string) => requestTaskTitle(taskId, projectPath),
	deliverQueuedTask: (input) => taskStore.deliverQueuedTask(input),
	now: () => Date.now()
};

function validatePrompt(prompt: unknown): string {
	if (typeof prompt !== 'string') {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_prompt_invalid_type());
	}
	const trimmed = prompt.trim();
	if (trimmed.length === 0) {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_prompt_empty());
	}
	if (prompt.length > MAX_PROMPT_LENGTH) {
		throw new RemoteCommandFailure(
			'rejected',
			m.l10n_lab_remote_prompt_too_long({
				length: String(prompt.length),
				max: String(MAX_PROMPT_LENGTH)
			})
		);
	}
	return prompt;
}

/**
 * Forma e distanza di un orario `at`, senza giudicare se e' gia' passato:
 * serve anche alla consegna attestata, dove un orario scaduto e' un lavoro
 * `missed` da salvare, non un comando invalido (S11-Q1).
 */
function validateAtScheduleWindow(notBefore: unknown, now: number): number {
	if (typeof notBefore !== 'number' || !Number.isFinite(notBefore)) {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_schedule_invalid());
	}
	if (notBefore > now + MAX_FUTURE_SCHEDULE_MS) {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_schedule_too_far());
	}
	return notBefore;
}

function validateAtSchedule(notBefore: unknown, now: number): number {
	const value = validateAtScheduleWindow(notBefore, now);
	if (value < now - SKEW_TOLERANCE_MS) {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_schedule_past());
	}
	return value;
}

function resolveSchedule(
	choice: RemoteScheduleChoice | null | undefined,
	task: Pick<StudioTask, 'options'>,
	deps: TaskCommandDeps
): TaskSchedule | undefined {
	if (!choice) return undefined;
	const currentNow = deps.now ? deps.now() : Date.now();

	if (choice.kind === 'reset') {
		const resolved = deps.buildResetSchedule(task);
		if (!resolved) {
			throw new RemoteCommandFailure(
				'rejected',
				m.l10n_lab_remote_quota_provider_missing()
			);
		}
		return resolved;
	}

	if (choice.kind === 'at') {
		const validNotBefore = validateAtSchedule(choice.notBefore, currentNow);
		return buildAtSchedule(validNotBefore, currentNow);
	}

	throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_schedule_kind_unknown());
}

/**
 * Programma di un lavoro consegnato dall'outbox del relay (S11-Q1). L'orario
 * `at` puo' essere gia' passato: lo store lo salva marcato `missed` prima di
 * renderlo visibile, cosi' non parte con l'auto-avvio ordinario. Forma e
 * distanza restano validate: una data assurda non diventa un task.
 */
function resolveDeliveredSchedule(
	choice: RemoteScheduleChoice,
	options: StudioTaskOptions | undefined,
	deps: TaskCommandDeps,
	now: number
): TaskSchedule {
	if (choice.kind === 'reset') {
		const resolved = deps.buildResetSchedule({ options: options ?? {} });
		if (!resolved) {
			throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_quota_provider_missing());
		}
		return resolved;
	}
	if (choice.kind === 'at') {
		return buildAtSchedule(validateAtScheduleWindow(choice.notBefore, now), now);
	}
	throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_schedule_kind_unknown());
}

export async function resolvePromptImages(images: RemotePromptImage[]): Promise<ImageContent[]> {
	const result: ImageContent[] = [];
	for (const img of images) {
		if (img.data) {
			result.push({
				type: 'image',
				data: img.data,
				mimeType: img.mimeType || 'image/jpeg'
			});
		} else if (img.path) {
			try {
				const dropped = await invoke<DroppedImage>('chat_attachment_read_image', { path: img.path });
				result.push({
					type: 'image',
					data: dropped.base64,
					mimeType: dropped.mimeType || img.mimeType || 'image/jpeg'
				});
			} catch (err) {
				throw new RemoteCommandFailure(
					'failed',
					m.l10n_lab_remote_attachment_image_read_failed({
						error: err instanceof Error ? err.message : String(err)
					})
				);
			}
		}
	}
	return result;
}

/**
 * Macchina scelta per il lavoro (R-REM-19, S11-Q2), con le stesse regole del
 * TaskEditor: `null` toglie la scelta (parte dove e' acceso l'auto-avvio), un
 * id deve essere questa macchina o una collegata. Si scrive sempre l'id
 * assoluto del collegamento, anche per questa macchina: un `local` vale «chi
 * legge la coda», quindi in una coda replicata indicava la macchina sbagliata.
 * I `local` gia' salvati restano leggibili e li converte `migrateTaskMachine`.
 */
function resolveTaskMachine(deps: TaskCommandDeps, machineId: string | null): string | undefined {
	if (machineId === null) return undefined;
	if (typeof machineId !== 'string') {
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_machine_invalid());
	}
	const wanted = machineId.trim();
	if (!wanted) return undefined;
	const machines = deps.machines?.();
	if (!machines) {
		// Nessun collegamento configurato: l'unica macchina possibile e' questa.
		throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_machine_unknown({ machine: wanted }));
	}
	const self = machines.selfId?.trim();
	if (self && wanted === self) return self;
	if (machines.peers.some((peer) => peer.id === wanted)) return wanted;
	throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_machine_unknown({ machine: wanted }));
}

function resolveRoleDefault(project?: { taskDefaults?: { role?: string } | null }): string {
	return project?.taskDefaults?.role || settingsStore.taskDefaults?.role || 'default';
}

function resolveRoleConfig(deps: TaskCommandDeps, roleId: string): { model: string; thinking: string } {
	return roleConfigFromSelector(deps.roleModels?.()[roleId] ?? '', deps.knownSelectors?.());
}

/**
 * Applica alle opzioni del task quelle arrivate dal dispositivo, con le stesse
 * regole del TaskEditor: un ruolo nuovo porta il suo modello e ragionamento,
 * `null` torna al valore del ruolo. Prewalk e contesto editor restano.
 */
function validateAndNormalizeOptions(
	deps: TaskCommandDeps,
	options: RemoteTaskOptions,
	defaultRole: string,
	existingOptions?: StudioTaskOptions
): StudioTaskOptions {
	const result: StudioTaskOptions = { ...existingOptions };

	let roleChanged = false;
	if (options.role !== undefined) {
		if (options.role === null) {
			result.role = defaultRole;
			roleChanged = true;
		} else {
			const role = options.role.trim();
			const knownRoles = new Set(STANDARD_ROLE_METAS.map((r) => r.id));
			for (const r of Object.keys(deps.roleModels?.() ?? {})) knownRoles.add(r);
			knownRoles.add('custom');
			if (!knownRoles.has(role)) {
				throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_role_unknown({ role }));
			}
			result.role = role;
			roleChanged = true;
		}
	}

	const effectiveRole = result.role || defaultRole;

	if (roleChanged && options.modelSelector === undefined && effectiveRole !== 'custom') {
		const cfg = resolveRoleConfig(deps, effectiveRole);
		result.modelSelector = cfg.model || undefined;
		result.thinkingLevel = cfg.thinking || undefined;
	}

	if (options.modelSelector !== undefined) {
		if (options.modelSelector === null) {
			const cfg = resolveRoleConfig(deps, effectiveRole);
			result.modelSelector = cfg.model || undefined;
		} else {
			const selector = options.modelSelector.trim();
			const slash = selector.indexOf('/');
			if (slash <= 0 || slash === selector.length - 1) {
				throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_model_selector_invalid({ selector }));
			}
			result.modelSelector = selector;
		}
	}

	if (options.thinkingLevel !== undefined) {
		if (options.thinkingLevel === null) {
			const cfg = resolveRoleConfig(deps, effectiveRole);
			result.thinkingLevel = cfg.thinking || undefined;
		} else {
			result.thinkingLevel = options.thinkingLevel.trim();
		}
	}

	if (options.directiveIds !== undefined) {
		const catalog = settingsStore.taskDirectives || [];
		const snapshots: TaskDirectiveSnapshot[] = [];
		for (const id of options.directiveIds) {
			const found = catalog.find((d) => d.id === id);
			if (!found) {
				throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_directive_not_found({ id }));
			}
			snapshots.push(createDirectiveSnapshot(found));
		}
		result.directives = snapshots.length > 0 ? snapshots : undefined;
	}

	return result;
}
export function createTaskCommands(customDeps?: Partial<TaskCommandDeps>) {
	const deps: TaskCommandDeps = { ...defaultDeps, ...customDeps };
	const pathOf = (projectId: string): string | undefined =>
		deps.findProject(projectId)?.canonicalProjectPath ?? undefined;

	return {
		getRemoteTask: async (projectId: string, taskId: string): Promise<RemoteTaskDetail> => {
			const task = deps.taskById(taskId, pathOf(projectId));
			if (!task) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_task_not_found({ task: taskId }));
			}
			const project = deps.findProject(projectId);
			if (!project) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_project_not_found({ project: projectId }));
			}

			let accumulatedBytes = 0;
			const images: RemoteTaskImage[] = (task.images || []).map((img) => {
				const byteSize = img.data ? img.data.length : 0;
				if (accumulatedBytes + byteSize <= TASK_DETAIL_MAX_BYTES) {
					accumulatedBytes += byteSize;
					return {
						mimeType: img.mimeType || 'image/jpeg',
						data: img.data ?? null
					};
				}
				return {
					mimeType: img.mimeType || 'image/jpeg',
					data: null
				};
			});

			let schedule: RemoteTaskSchedule | null = null;
			if (task.schedule) {
				const target = deps.scheduleTarget?.(task);
				schedule = {
					kind: task.schedule.kind,
					provider: target?.provider ?? task.schedule.provider ?? null,
					notBefore: target?.dueAt ?? task.schedule.notBefore ?? null,
					missed: Boolean(task.schedule.missed)
				};
			}

			return {
				id: task.id,
				prompt: task.prompt,
				role: task.options?.role ?? null,
				modelSelector: task.options?.modelSelector ?? null,
				thinkingLevel: task.options?.thinkingLevel ?? null,
				directives: (task.options?.directives || []).map((d) => ({ id: d.id, name: d.name })),
				images,
				schedule
			};
		},

		createRemoteTask: async (
			projectId: string,
			prompt: string,
			schedule: RemoteScheduleChoice | null,
			options?: RemoteTaskOptions,
			images?: RemotePromptImage[],
			delivery?: RemoteTaskDelivery,
			imageRefs?: RemoteImageRef[]
		): Promise<{ taskId: string; created: boolean }> => {
			const validPrompt = validatePrompt(prompt);
			const currentNow = deps.now ? deps.now() : Date.now();

			// Comando nuovo: un orario gia' passato e' un errore, non un lavoro
			// da consegnare. La consegna attestata (sotto) lo ammette.
			if (schedule && schedule.kind === 'at' && !delivery) {
				validateAtSchedule(schedule.notBefore, currentNow);
			}

			const project = deps.findProject(projectId);
			if (!project || !project.canonicalProjectPath) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_project_not_found({ project: projectId }));
			}

			// La macchina si valida prima di creare il lavoro: un id sconosciuto
			// non deve lasciare dietro un task appena creato e cancellato.
			const machine =
				options?.machineId !== undefined ? resolveTaskMachine(deps, options.machineId) : undefined;

			await deps.loadProject(project.canonicalProjectPath);

			const resolvedImages = images && images.length > 0 ? await resolvePromptImages(images) : undefined;
			const refs = validateImageRefs(imageRefs, resolvedImages?.length ?? 0, validPrompt.length);

			if (delivery) {
				// S11-Q1: lavoro tornato dall'outbox. Va scritto una volta sola e
				// in modo durevole, con la programmazione possibilmente `missed`
				// gia' impostata: la risposta al relay e' la conferma di quel
				// salvataggio, non la scrittura sul socket.
				const studioOptions = options
					? validateAndNormalizeOptions(deps, options, resolveRoleDefault(project))
					: undefined;
				const resolvedSchedule = schedule
					? resolveDeliveredSchedule(schedule, studioOptions, deps, currentNow)
					: undefined;
				const delivered = await deps.deliverQueuedTask({
					projectPath: project.canonicalProjectPath,
					deliveryId: delivery.commandId,
					prompt: validPrompt,
					images: resolvedImages,
					options: studioOptions,
					schedule: resolvedSchedule,
					machineId: machine
				});
				if (delivered.created) deps.requestTaskTitle?.(delivered.taskId);
				return delivered;
			}

			const task = deps.createTask(project.canonicalProjectPath);
			try {
				// Senza opzioni il lavoro tiene le impostazioni predefinite del progetto,
				// gia' scritte da `createTask`.
				if (options || resolvedImages) {
					const studioOptions = options
						? validateAndNormalizeOptions(deps, options, resolveRoleDefault(project), task.options)
						: task.options;
					deps.updateTask(
						task.id,
						validPrompt,
						resolvedImages,
						studioOptions,
						undefined,
						refs.length ? refs : undefined
					);
				} else {
					deps.updatePrompt(task.id, validPrompt);
				}
				// La macchina sta alla radice del task, non in `options`: si scrive
				// dopo, come fa il TaskEditor quando si sceglie dal suo elenco.
				if (machine !== undefined) deps.setTaskMachine?.(task.id, machine);
				deps.requestTaskTitle?.(task.id);

				if (schedule) {
					const resolvedSchedule = resolveSchedule(schedule, deps.taskById(task.id) ?? task, deps);
					if (resolvedSchedule) {
						deps.setSchedule(task.id, resolvedSchedule);
					}
				}

				return { taskId: task.id, created: true };
			} catch (err) {
				deps.deleteTask(task.id);
				throw err;
			}
		},

		updateRemoteTask: async (
			_projectId: string,
			taskId: string,
			patch: RemoteTaskPatch
		): Promise<void> => {
			const projectPath = pathOf(_projectId);
			const task = deps.taskById(taskId, projectPath);
			if (!task) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_task_not_found({ task: taskId }));
			}

			let newPrompt = task.prompt;
			if (patch.prompt !== undefined) {
				newPrompt = validatePrompt(patch.prompt);
			}

			let newImages: ImageContent[] | undefined = task.images;
			if (patch.images !== undefined) {
				const currentImages = task.images || [];
				const keepIndices = patch.images.keep;
				if (!Array.isArray(keepIndices)) {
					throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_keep_invalid());
				}
				for (const idx of keepIndices) {
					if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= currentImages.length) {
						throw new RemoteCommandFailure(
							'rejected',
							`Indice immagine "${idx}" fuori intervallo (totale immagini: ${currentImages.length})`
						);
					}
				}
				const kept = keepIndices.map((i) => currentImages[i]);
				const added = Array.isArray(patch.images.add) ? await resolvePromptImages(patch.images.add) : [];
				newImages = [...kept, ...added];
			}

			let newOptions: StudioTaskOptions | undefined = task.options;
			// `machineId` vive alla radice del task e si valida prima di
			// scrivere: un id sconosciuto non deve lasciare a meta' le altre
			// modifiche dello stesso comando.
			let newMachineId: string | null | undefined;
			if (patch.options !== undefined) {
				const project = deps.findProject(_projectId);
				const defaultRole = resolveRoleDefault(project);
				newOptions = validateAndNormalizeOptions(deps, patch.options, defaultRole, task.options);
				if (patch.options.machineId !== undefined) {
					newMachineId = resolveTaskMachine(deps, patch.options.machineId) ?? null;
				}
			}

			// Prima di scrivere: lo store aggiorna il task sul posto.
			const promptChanged = newPrompt !== task.prompt;
			if (patch.images !== undefined || patch.options !== undefined) {
				deps.updateTask(task.id, newPrompt, newImages, newOptions, projectPath);
			} else if (promptChanged) {
				// Solo il testo: il resto del task resta quello scritto da Studio.
				deps.updatePrompt(task.id, newPrompt, projectPath);
			}
			if (promptChanged) {
				deps.requestTaskTitle?.(task.id, projectPath);
			}
			// La macchina si scrive dopo le opzioni: `updateTask` riscrive il
			// task in un colpo e non conosce il campo, che vive alla radice.
			if (newMachineId !== undefined) deps.setTaskMachine?.(task.id, newMachineId, projectPath);

			if (patch.schedule !== undefined) {
				if (patch.schedule === null) {
					deps.setSchedule(task.id, undefined, projectPath);
				} else {
					const resolvedSchedule = resolveSchedule(patch.schedule, task, deps);
					deps.setSchedule(task.id, resolvedSchedule, projectPath);
				}
			}
		},

		deleteRemoteTask: async (projectId: string, taskId: string): Promise<void> => {
			const projectPath = pathOf(projectId);
			const task = deps.taskById(taskId, projectPath);
			if (!task) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_task_not_found({ task: taskId }));
			}
			deps.deleteTask(taskId, projectPath);
		},

		moveRemoteTask: async (
			projectId: string,
			taskId: string,
			toIndex: number
		): Promise<void> => {
			if (typeof toIndex !== 'number' || !Number.isFinite(toIndex) || !Number.isInteger(toIndex)) {
				throw new RemoteCommandFailure(
					'rejected',
					m.l10n_lab_remote_move_index_invalid()
				);
			}
			const projectPath = pathOf(projectId);
			const task = deps.taskById(taskId, projectPath);
			if (!task) {
				throw new RemoteCommandFailure('not_found', m.l10n_lab_remote_task_not_found({ task: taskId }));
			}
			deps.moveTaskToIndex(taskId, toIndex, projectPath);
		}
	};
}
