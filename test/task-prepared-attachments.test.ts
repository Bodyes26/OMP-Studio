/**
 * TasksAutomations-01 (CMP-066/CMP-065): il salvataggio del task preparato
 * perde gli allegati non immagine.
 *
 * TaskEditor decide il contenuto con `hasContent = prompt || attachments.length`
 * (`TaskEditor.svelte:283`) ma persiste solo `taskImagesFromAttachments(attachments)`
 * (`TaskEditor.svelte:282,1254,1263-1264`), che accetta solo `kind === 'image'`.
 * Il test riproduce quel percorso con i moduli veri (`taskEditorDraft.ts` per
 * la conversione, `taskSerialization.ts` per il salvataggio e la rilettura):
 * il componente non e' montabile nel runner Node senza DOM.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { segmentsToWireText } from '../src/lib/agent/composerDoc.ts';
import { rememberTaskImages, taskImageRefs, taskSegments } from '../src/lib/agent/taskImages.ts';
import { imageRefs } from '../src/lib/agent/userImages.ts';
import {
	attachmentsFromImages,
	copyTaskImages,
	hasPersistableTaskContent,
	promptWithAttachmentPaths,
	taskImagesFromAttachments,
	unpersistableAttachments
} from '../src/lib/components/taskEditorDraft.ts';
import type { ComposerAttachment } from '../src/lib/agent/components/AttachmentThumb.svelte';
import {
	initializeTaskFields,
	parseProjectTasksFile,
	serializeProjectTasksFile,
	type StudioTask
} from '../src/lib/stores/taskSerialization.ts';

const PROJECT_PATH = '/work/app';

function preparedTask(prompt: string, images: StudioTask['images']): StudioTask {
	const task: StudioTask = {
		id: 'task-preparato',
		projectPath: PROJECT_PATH,
		prompt,
		images,
		options: { role: 'default', thinkingLevel: 'auto' },
		position: 0,
		createdAt: 100,
		updatedAt: 100,
		status: 'queued'
	};
	initializeTaskFields(task, 100);
	return task;
}

const pdfAttachment: ComposerAttachment = {
	id: 'file-1',
	kind: 'file',
	name: 'referto.pdf',
	size: 2048,
	url: 'blob:referto',
	path: '/tmp/referto.pdf',
	mimeType: 'application/pdf',
	tokens: 0
};

it('CMP-089: i badge del task restano in posizione dopo modifica, salvataggio e avvio con direttive', () => {
	const photos = attachmentsFromImages(['aaa', 'bbb'].map(data => ({
		type: 'image', data, mimeType: 'image/png'
	})), () => 'image.png');
	const attachments = [pdfAttachment, ...photos];
	const prompt = '  image.png rivediamo questo alert, vedi image.png e image.png';
	const refs = taskImageRefs([
		{ t: 'text', s: '  ' },
		{ t: 'attachment', id: photos[1].id, label: 'image.png' },
		{ t: 'text', s: ' rivediamo questo alert, vedi image.png e ' },
		{ t: 'attachment', id: photos[0].id, label: 'image.png' }
	], attachments, prompt);
	const segments = taskSegments(prompt, attachments, refs);
	assert.equal(segmentsToWireText(segments), prompt);
	segments.unshift({ t: 'text', s: 'Prima: ' });
	const edited = segmentsToWireText(segments);
	const task = preparedTask(`${edited}\n\n[Editor Context]\nfile`, taskImagesFromAttachments(attachments));
	task.imageRefs = taskImageRefs(segments, attachments, edited);
	const [loaded] = parseProjectTasksFile(serializeProjectTasksFile([task]));
	const restored = attachmentsFromImages(loaded.images, i => `Foto ${i}`, i => i + 10);
	const reopened = taskSegments(edited, restored, loaded.imageRefs);
	assert.equal(segmentsToWireText(reopened), edited);
	assert.deepEqual(reopened.flatMap(s => s.t === 'attachmentRef' ? [s.id] : []), [11, 10]);
	const visible = `Direttiva\n\n${edited}`;
	rememberTaskImages(loaded, `Direttiva\n\n${loaded.prompt}`);
	assert.deepEqual(imageRefs(visible, loaded.images!).map(r => [r.image, r.start, visible.slice(r.start, r.end)]),
		[[1, visible.indexOf('image.png'), 'image.png'], [0, visible.lastIndexOf('image.png'), 'image.png']]);
});

describe('TasksAutomations-01: allegati non immagine nel task preparato', () => {
	it('un task preparato con soli documenti non viene salvato vuoto e perso al reload', () => {
		const attachments = [pdfAttachment];
		const prompt = '';

		// Stesso calcolo di TaskEditor per il task preparato.
		const storedPrompt = promptWithAttachmentPaths(prompt, attachments);
		const attachedImages = taskImagesFromAttachments(attachments);
		const hasContent = hasPersistableTaskContent(prompt, attachments);
		const task = preparedTask(storedPrompt, copyTaskImages(attachedImages));

		// `saveAndClose`/`runTask` chiamano enqueuePrepared solo con hasContent.
		const saved = hasContent ? [task] : [];
		const file = serializeProjectTasksFile(saved);
		const reloaded = parseProjectTasksFile(file);

		assert.equal(
			reloaded.length,
			1,
			'un task preparato con un solo documento allegato non deve sparire al reload'
		);
		assert.match(
			reloaded[0]?.prompt ?? '',
			/\/tmp\/referto\.pdf/,
			'il documento deve restare come riferimento al percorso'
		);
	});

	it('non duplica i riferimenti quando si accetta una proposta preparata sul task salvato', () => {
		const saved = promptWithAttachmentPaths('Controlla', [pdfAttachment]);
		const proposal = `${saved}\nVerifica le date`;
		assert.equal(promptWithAttachmentPaths(proposal, [pdfAttachment]), proposal);
	});

	it('un documento senza percorso viene rifiutato e non conta come contenuto', () => {
		const loose = { ...pdfAttachment, path: undefined };
		assert.equal(unpersistableAttachments([loose]).length, 1);
		assert.equal(unpersistableAttachments([pdfAttachment]).length, 0);
		assert.equal(hasPersistableTaskContent('', [loose]), false);
		assert.equal(promptWithAttachmentPaths('', [loose]), '');
	});
});
