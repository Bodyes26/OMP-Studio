/**
 * Parte pura della riga task della Home quotidiana (CMP-064).
 *
 * Vive fuori dal componente perche' testo breve, miniature e soprattutto
 * l'annullamento della programmazione sono regole verificabili senza DOM:
 * - l'annullamento vale solo sul task ancora in coda e non toccato dopo;
 * - non riarma una programmazione gia' scaduta (orario passato o reset perso);
 * - non cancella/ripristina nulla se qualcun altro ha cambiato lo schedule.
 */

import type { ImageContent } from './wire.ts';
import type { StudioTask, TaskSchedule } from '../stores/taskSerialization.ts';
import { sameFieldValue } from '../stores/taskSerialization.ts';
import { splitTaskText } from '../stores/taskTitle.ts';

export const HOME_ROW_PREVIEW_MAX_CHARS = 160;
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
}

function compactText(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

function clipText(text: string, max: number): string {
	const compact = compactText(text);
	if (compact.length <= max) return compact;
	return `${compact.slice(0, Math.max(0, max - 1)).trimEnd()}\u2026`;
}

function makeText(title: string, preview: string): HomeRowText {
	const cleanTitle = compactText(title);
	const cleanPreview = clipText(preview, HOME_ROW_PREVIEW_MAX_CHARS);
	return {
		title: cleanTitle,
		preview: cleanPreview === cleanTitle ? '' : cleanPreview
	};
}

/**
 * Titolo e breve testo per la riga. Il titolo generato valido vince; una prima
 * riga markdown breve fa da titolo al resto; altrimenti la prima riga del
 * prompt e' il titolo e le righe successive sono l'estratto. Non duplica il
 * titolo nel testo sotto.
 */
export function homeRowText(task: Pick<StudioTask, 'prompt' | 'title' | 'titleHash' | 'mergedFrom'>): HomeRowText {
	const split = splitTaskText(task);
	if (split.headline) return makeText(split.headline, split.body);

	const prompt = split.body.trim();
	if (!prompt) return { title: '', preview: '' };
	const lines = prompt.split(/\r?\n/);
	const firstIndex = lines.findIndex((line) => line.trim());
	if (firstIndex < 0) return { title: '', preview: '' };
	const title = lines[firstIndex];
	const rest = lines.slice(firstIndex + 1).join('\n');
	return makeText(title, rest);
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
