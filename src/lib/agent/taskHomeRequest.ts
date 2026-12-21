import { stripEditorContext } from '../editor/editorContextParsing.ts';
import { applyTaskModeDirectives, type StudioTask } from '../stores/taskSerialization.ts';
import { formatReference, taskReference } from './referenceSyntax.ts';
import type { ImageContent } from './wire.ts';

/** Una sintesi resta un promemoria anche nei progetti con avvio automatico. */
export function prepareMergedTask(task: StudioTask): void {
	task.manualStartOnly = true;
}

/**
 * Aggiunge o toglie la riga finale che chiede all'agente di eliminare dalla coda
 * le richieste assorbite: senza, gli originali restano in coda dopo il lavoro.
 */
export function withMergeCleanup(text: string, line: string, on: boolean): string {
	const base = text.split(line).join('').trimEnd();
	return on ? (base ? `${base}\n\n${line}` : line) : base;
}

// La selezione puo' essere cambiata da un'altra copia tra il clic e la preparazione.
// Non trasformare mai una selezione incompleta in una richiesta diversa.
export function taskHomeRequest(tasks: readonly StudioTask[], ids: readonly string[], imageLabel: (index: number) => string) {
	if (!ids.length || new Set(ids).size !== ids.length) return null;
	const available = new Map(tasks.map(task => [task.id, task]));
	const images: ImageContent[] = [];
	const sources: { id: string; text: string }[] = [];
	for (const id of ids) {
		const task = available.get(id);
		if (!task || task.status !== 'queued' || task.resume) return null;
		const labels: string[] = [];
		for (const image of task.images ?? []) {
			images.push(image);
			labels.push(imageLabel(images.length));
		}
		const reference = formatReference(taskReference(id));
		const heading = labels.length ? `${reference} · ${labels.join(', ')}` : reference;
		// Non incorporare i blocchi di contesto tecnico: il primo marcatore
		// nasconderebbe nel composer tutte le richieste successive.
		const body = applyTaskModeDirectives(stripEditorContext(task.prompt), task.options);
		sources.push({ id, text: `${heading}\n${body}`.trimEnd() });
	}
	return { sources, images, text: sources.map(source => source.text).join('\n\n') };
}
