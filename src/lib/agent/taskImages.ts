import type { ComposerAttachment } from './components/AttachmentThumb.svelte';
import { imageFromAttachment } from '../components/taskEditorDraft.ts';
import { stripEditorContext } from '../editor/editorContextParsing.ts';
import type { StudioTask } from '../stores/taskSerialization.ts';
import { parsePlainTextToSegments, segmentsToWireText, type ComposerSegment } from './composerDoc.ts';
import { rememberImageRefs, type ImageRef } from './userImages.ts';

// La coda conserva solo le immagini persistibili, non gli ID temporanei del composer.
export function taskImageRefs(segments: ComposerSegment[], attachments: ComposerAttachment[], prompt: string,
	isSkill?: (name: string) => boolean): ImageRef[] | undefined {
	const photos = attachments.filter(imageFromAttachment);
	if (!photos.length) return;
	const refs: ImageRef[] = [];
	const wire = segmentsToWireText(segments, isSkill, (id, start, end) => {
		const image = photos.findIndex(photo => String(photo.id) === String(id));
		if (image >= 0) refs.push({ image, start, end });
	});
	// Il comando per preparare il task puo' essere stato tolto dal testo.
	const body = prompt.trim();
	const offset = wire.indexOf(body);
	if (offset < 0 || !refs.length) return;
	const visible = refs.filter(ref => ref.start >= offset && ref.end <= offset + body.length);
	if (!visible.length) return;
	for (const ref of visible) {
		ref.start -= offset;
		ref.end -= offset;
	}
	return visible;
}

export function taskSegments(prompt: string, attachments: ComposerAttachment[], refs?: ImageRef[],
	isSkill?: (name: string) => boolean): ComposerSegment[] {
	if (!refs?.length) return parsePlainTextToSegments(prompt, isSkill);
	const photos = attachments.filter(imageFromAttachment);
	const leading = prompt.length - prompt.trimStart().length;
	const segments: ComposerSegment[] = [];
	let cursor = 0;
	for (const ref of refs) {
		const photo = photos[ref.image];
		const start = leading + ref.start;
		const end = leading + ref.end;
		if (!photo || end > prompt.length) continue;
		if (start > cursor) segments.push(...parsePlainTextToSegments(prompt.slice(cursor, start), isSkill));
		// Il nome sintetico dell'allegato ricaricato non deve sostituire le parole originali.
		segments.push({ t: 'attachmentRef', mode: 'name', id: photo.id, label: prompt.slice(start, end) });
		cursor = end;
	}
	if (cursor < prompt.length) segments.push(...parsePlainTextToSegments(prompt.slice(cursor), isSkill));
	return segments;
}

export function rememberTaskImages(task: StudioTask, fullPrompt: string) {
	if (!task.images?.length || !task.imageRefs?.length) return;
	rememberImageRefs(stripEditorContext(fullPrompt), task.images, stripEditorContext(task.prompt).trim(), task.imageRefs);
}
