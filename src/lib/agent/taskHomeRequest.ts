import { stripEditorContext } from '../editor/editorContextParsing.ts';
import type { MergedFrom, MergedSource } from '../stores/mergedTasks.ts';
import { applyTaskModeDirectives, type StudioTask } from '../stores/taskSerialization.ts';
import { freshGeneratedTitle, taskLabel } from '../stores/taskTitle.ts';
import { formatReference, taskReference } from './referenceSyntax.ts';
import type { ImageContent } from './wire.ts';

const TITLE_MAX = 48;

/** Originale com'era alla selezione: se cambia prima del salvataggio resta in coda. */
export interface MergeOriginal {
	id: string;
	prompt: string;
	images: ImageContent[];
}

export interface TaskMerge {
	originals: MergeOriginal[];
	from: MergedFrom;
}

/** Una sintesi resta un promemoria anche nei progetti con avvio automatico. */
export function prepareMergedTask(task: StudioTask, from: MergedFrom): void {
	task.manualStartOnly = true;
	task.mergedFrom = from;
}

// La selezione puo' essere cambiata da un'altra copia tra il clic e la preparazione.
// Non trasformare mai una selezione incompleta in una richiesta diversa.
function selectedSources(tasks: readonly StudioTask[], ids: readonly string[]): StudioTask[] | null {
	if (!ids.length || new Set(ids).size !== ids.length) return null;
	const available = new Map(tasks.map(task => [task.id, task]));
	const selected: StudioTask[] = [];
	for (const id of ids) {
		const task = available.get(id);
		if (!task || task.status !== 'queued' || task.resume) return null;
		selected.push(task);
	}
	return selected;
}

// Non incorporare i blocchi di contesto tecnico: il primo marcatore
// nasconderebbe nel composer tutte le richieste successive.
function requestBody(task: StudioTask): string {
	return applyTaskModeDirectives(stripEditorContext(task.prompt), task.options);
}

export function taskHomeRequest(tasks: readonly StudioTask[], ids: readonly string[], imageLabel: (index: number) => string) {
	const selected = selectedSources(tasks, ids);
	if (!selected) return null;
	const images: ImageContent[] = [];
	const text = selected.map(task => {
		const labels = (task.images ?? []).map(image => imageLabel(images.push(image)));
		const heading = [formatReference(taskReference(task.id)), labels.join(', ')].filter(Boolean).join(' · ');
		return `${heading}\n${requestBody(task)}`.trimEnd();
	}).join('\n\n');
	return { images, text };
}

/** I richiami «Immagine 1» di una richiesta seguono la numerazione del task unito. */
function shiftImageNumbers(text: string, offset: number, count: number): string {
	if (!offset || !count) return text;
	return text.replace(/\b(immagine|image)(\s+)(\d+)\b/giu, (match, noun, space, digits) => {
		const index = Number(digits);
		return index >= 1 && index <= count ? `${noun}${space}${index + offset}` : match;
	});
}

/**
 * Testo unico delle richieste selezionate, senza riferimenti tecnici: numero,
 * titolo se c'e', testo e immagini rinumerate in sequenza (CMP-088).
 */
export function mergeTasksRequest(
	tasks: readonly StudioTask[],
	ids: readonly string[],
	imageLabel: (index: number) => string,
	mergedTitle: (first: string | null, others: number) => string
): { text: string; images: ImageContent[]; merge: TaskMerge } | null {
	const selected = selectedSources(tasks, ids);
	if (!selected) return null;
	const images: ImageContent[] = [];
	const originals: MergeOriginal[] = [];
	const sources: MergedSource[] = [];
	const inherited: MergedSource[] = [];
	const text = selected.map((task, index) => {
		const own = task.images ?? [];
		const offset = images.length;
		images.push(...own);
		originals.push({ id: task.id, prompt: task.prompt, images: [...own] });
		const body = shiftImageNumbers(requestBody(task), offset, own.length);
		const title = freshGeneratedTitle(task) ?? task.mergedFrom?.title;
		const raw = task.prompt.trim();
		const context = task.options?.includeEditorContext === false
			? '' : raw.slice(stripEditorContext(raw).length).trim();
		sources.push({ ...(title ? { title } : {}), text: body, ...(context ? { context } : {}) });
		// Un'unione di unioni non perde le richieste di partenza.
		for (const source of task.mergedFrom?.sources ?? []) {
			inherited.push({ ...source, text: shiftImageNumbers(source.text, offset, own.length) });
		}
		const missing = own.map((_, i) => imageLabel(offset + i + 1))
			.filter(label => !new RegExp(`${label}(?!\\d)`, 'iu').test(body));
		const heading = [title, missing.join(', ')].filter(Boolean).join(' · ');
		return `${index + 1}. ${[heading, body].filter(Boolean).join('\n')}`;
	}).join('\n\n');
	const label = taskLabel(selected[0])?.replace(/\s+/g, ' ').trim() || null;
	const first = label && label.length > TITLE_MAX ? `${label.slice(0, TITLE_MAX - 1).trimEnd()}…` : label;
	return {
		text, images,
		merge: { originals, from: { title: mergedTitle(first, selected.length - 1), sources: [...sources, ...inherited] } }
	};
}
