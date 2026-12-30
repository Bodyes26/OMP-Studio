/**
 * Parte pura della riga task della Home quotidiana (CMP-064).
 *
 * Vive fuori dal componente perche' testo breve, miniature e soprattutto
 * l'annullamento della programmazione sono regole verificabili senza DOM:
 * - l'annullamento vale solo sul task ancora in coda e non toccato dopo;
 * - non riarma una programmazione gia' scaduta (orario passato o reset perso);
 * - non cancella/ripristina nulla se qualcun altro ha cambiato lo schedule.
 */

import { compactText } from '../utils/format.ts';
import type { ImageContent } from './wire.ts';
import type { StudioTask, TaskSchedule } from '../stores/taskSerialization.ts';
import { sameFieldValue } from '../stores/taskSerialization.ts';
import { splitTaskText } from '../stores/taskTitle.ts';

export const HOME_ROW_THUMBNAIL_LIMIT = 2;
export const HOME_ROW_DIRECTIVE_LIMIT = 2;

/** CMP-081: l'avvio non e' mai un'azione del corpo della riga. */
export function taskRowAction(
	event: Pick<MouseEvent, 'button' | 'defaultPrevented'>,
	nestedControl: boolean,
	selectedText: boolean,
	selecting: boolean
): 'edit' | 'select' | null {
	if (event.button !== 0 || event.defaultPrevented || nestedControl || selectedText) return null;
	return selecting ? 'select' : 'edit';
}

/** Anche il clic su un'icona dentro un comando appartiene a quel comando.
 * Una selezione nella chat, invece, non impedisce di aprire un task. */
export function taskRowClick(event: MouseEvent, selecting = false) {
	const row = event.currentTarget as Node;
	const target = event.target as Element;
	// Il popover dei progetti ospita l'intera lista: escludere soltanto
	// i popover interni alla riga, come il menu di programmazione.
	const control = target.closest('button, a, input, textarea, select, label, [role="button"], [role="link"], [popover]');
	const selection = window.getSelection();
	return taskRowAction(
		event,
		row.contains(control),
		!!selection && !selection.isCollapsed && selection.containsNode(row, true),
		selecting
	);
}

export interface HomeRowText {
	title: string;
	/** Estratto breve, gia' compattato: vuoto se non resta testo sotto il titolo. */
	preview: string;
	/** Solo per estratti abbreviati. Mantiene Markdown e a capo, senza contesto editor. */
	fullText?: string;
}

export function homeRowText(
	task: Pick<StudioTask, 'prompt' | 'title' | 'titleHash' | 'mergedFrom'>,
	board: boolean
): HomeRowText {
	const { headline, body } = splitTaskText(task);
	const limit = board ? 82 : 68;
	const title = compactText(headline ?? '');
	const text = compactText(body);
	if (text === title) return { title, preview: '' };
	if (text.length <= limit) {
		return title ? { title, preview: text } : { title: text, preview: '' };
	}

	// Senza titolo distinto anche un prompt di una sola riga deve poter
	// espandersi. Non ripeterlo sopra il Markdown e non spezzare un surrogate.
	const cut = text.lastIndexOf(' ', limit - 1);
	const end = cut >= limit / 2 ? cut : limit - 1;
	const prefix = text.slice(0, end).replace(/[\uD800-\uDBFF]$/, '');
	return { title, preview: `${prefix}…`, fullText: body };
}

export interface HomeRowThumbnails {
	visible: ImageContent[];
	extra: number;
}

export function homeRowThumbnails(
	images: readonly ImageContent[] | null | undefined,
	limit = HOME_ROW_THUMBNAIL_LIMIT
): HomeRowThumbnails {
	const list = images ?? [];
	const count = Math.max(0, Math.floor(limit));
	return {
		visible: list.slice(0, count),
		extra: Math.max(0, list.length - count)
	};
}

export interface HomeRowDirectives<T> {
	visible: T[];
	extra: T[];
}

export function homeRowDirectives<T>(
	directives: readonly T[] | null | undefined,
	limit = HOME_ROW_DIRECTIVE_LIMIT
): HomeRowDirectives<T> {
	const list = directives ?? [];
	const count = Math.max(0, Math.floor(limit));
	return {
		visible: list.slice(0, count),
		extra: list.slice(count)
	};
}

/** Copia simple delle programmazioni: lo store muta l'oggetto del task. */
export function cloneSchedule(schedule: TaskSchedule | null | undefined): TaskSchedule | undefined {
	return schedule ? { ...schedule } : undefined;
}

/** Uguaglianza di contenuto: undefined e null valgono entrambi «nessuna programmazione». */
export function sameSchedule(
	left: TaskSchedule | null | undefined,
	right: TaskSchedule | null | undefined
): boolean {
	return sameFieldValue(left ?? null, right ?? null);
}

/**
 * Una programmazione scaduta non si riarma con l'annullamento. «Al reset»
 * senza orario stimato non si presume scaduto; se il provider lo decide, lo
 * segna `missed`.
 */
export function scheduleExpired(schedule: TaskSchedule | null | undefined, now: number): boolean {
	if (!schedule) return false;
	if (schedule.missed === true) return true;
	if (schedule.kind === 'at') {
		return (
			typeof schedule.notBefore !== 'number' ||
			!Number.isFinite(schedule.notBefore) ||
			schedule.notBefore <= now
		);
	}
	return (
		typeof schedule.notBefore === 'number' &&
		Number.isFinite(schedule.notBefore) &&
		schedule.notBefore <= now
	);
}

type HomeRowUndoTask = Pick<
	StudioTask,
	| 'id'
	| 'projectPath'
	| 'status'
	| 'schedule'
	| 'prompt'
	| 'images'
	| 'options'
	| 'branch'
	| 'machineId'
	| 'resume'
	| 'manualStartOnly'
	| 'position'
	| 'updatedAt'
	| 'stateAt'
	| 'fieldVersions'
>;

function clonePlain<T>(value: T): T {
	if (Array.isArray(value)) return value.map((item) => clonePlain(item)) as T;
	if (value !== null && typeof value === 'object') {
		const copy: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
			copy[key] = clonePlain(item);
		}
		return copy as T;
	}
	return value;
}

interface TaskGuardSnapshot {
	status: StudioTask['status'];
	projectPath: string;
	prompt: string;
	images: StudioTask['images'];
	options: StudioTask['options'];
	branch: StudioTask['branch'];
	machineId: StudioTask['machineId'];
	resume: StudioTask['resume'];
	manualStartOnly: StudioTask['manualStartOnly'];
	position: number;
	updatedAt: number;
	stateAt: StudioTask['stateAt'];
	fieldVersions: StudioTask['fieldVersions'];
}

/**
 * Impronta dello stato che rende un annullamento sicuro. Titolo e titolo
 * generato restano fuori: sono derivati e `setTaskTitle` non muove
 * `updatedAt` (non sono una modifica dell'utente).
 */
function snapshotTaskGuard(task: HomeRowUndoTask): TaskGuardSnapshot {
	return {
		status: task.status,
		projectPath: task.projectPath,
		prompt: task.prompt,
		images: clonePlain(task.images),
		options: clonePlain(task.options),
		branch: task.branch,
		machineId: task.machineId,
		resume: clonePlain(task.resume),
		manualStartOnly: task.manualStartOnly,
		position: task.position,
		updatedAt: task.updatedAt,
		stateAt: task.stateAt,
		fieldVersions: clonePlain(task.fieldVersions)
	};
}

export interface ScheduleUndoRecord {
	taskId: string;
	/** Programmazione di prima dell'azione; `undefined` = nessuna. */
	previous: TaskSchedule | undefined;
	/** Programmazione applicata dall'azione; `undefined` = rimozione. */
	applied: TaskSchedule | undefined;
	guard: TaskGuardSnapshot;
}

/** Fotografia da prendere subito dopo la modifica fatta dalla riga. */
export function createScheduleUndoRecord(
	task: HomeRowUndoTask,
	previous: TaskSchedule | null | undefined,
	applied: TaskSchedule | null | undefined
): ScheduleUndoRecord {
	return {
		taskId: task.id,
		previous: cloneSchedule(previous),
		applied: cloneSchedule(applied),
		guard: snapshotTaskGuard(task)
	};
}

export type ScheduleUndoDenial =
	| 'different-task'
	| 'not-queued'
	| 'schedule-changed'
	| 'task-modified'
	| 'expired';

export type ScheduleUndoResult =
	| { allowed: true; next: TaskSchedule | undefined }
	| { allowed: false; reason: ScheduleUndoDenial };

/**
 * Decide se annullare la modifica registrata. Restituisce solo la
 * programmazione da rimettere (o `undefined` per togliere quella applicata):
 * l'annullamento non avvia mai il task e non tocca ripresa o gate manuale.
 * Fallisce chiuso se il task e' uscito dalla coda, se lo stato e' cambiato
 * dopo l'azione o se il ripristino rimetterebbe in moto un orario scaduto.
 */
export function resolveScheduleUndo(
	record: ScheduleUndoRecord,
	task: HomeRowUndoTask | null | undefined,
	now: number
): ScheduleUndoResult {
	if (!task || task.id !== record.taskId) {
		return { allowed: false, reason: 'different-task' };
	}
	if (task.status !== 'queued') {
		return { allowed: false, reason: 'not-queued' };
	}
	if (!sameSchedule(task.schedule, record.applied)) {
		return { allowed: false, reason: 'schedule-changed' };
	}
	if (!sameFieldValue(snapshotTaskGuard(task), record.guard)) {
		return { allowed: false, reason: 'task-modified' };
	}
	if (task.schedule?.missed === true || record.applied?.missed === true) {
		return { allowed: false, reason: 'expired' };
	}
	if (record.previous && scheduleExpired(record.previous, now)) {
		return { allowed: false, reason: 'expired' };
	}
	return { allowed: true, next: cloneSchedule(record.previous) };
}
