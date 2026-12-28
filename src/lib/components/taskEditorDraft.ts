import type { ImageContent } from '#lib/agent/wire.ts';
import type { ComposerAttachment } from '#lib/agent/components/AttachmentThumb.svelte';
import { sameFieldValue, type StudioTaskOptions } from '#lib/stores/taskSerialization.ts';
import { m } from '#lib/paraglide/messages.js';
import { directiveDisplayName, directiveDisplayDescription, type TaskDirectiveSnapshot } from '#lib/stores/taskDirectives.ts';
import type { SuggestionItem } from '#lib/agent/components/SuggestPanel.svelte';

export function directiveSuggestions(
	available: readonly TaskDirectiveSnapshot[],
	active: readonly TaskDirectiveSnapshot[] | undefined,
	query: string
): SuggestionItem[] {
	const term = query.toLowerCase();
	const matches: SuggestionItem[] = [];
	for (const item of available) {
		const label = directiveDisplayName(item);
		if (term && !label.toLowerCase().includes(term) && !item.tag.toLowerCase().includes(term) &&
			!directiveDisplayDescription(item).toLowerCase().includes(term)) continue;
		const action = active?.some((d) => d.id === item.id)
			? m.task_sentence_flag_remove() : m.task_editor_add_directive();
		matches.push({ kind: 'directive', value: item.id, label, hint: `${action} · ${item.tag}` });
	}
	return matches;
}

export const DEFAULT_TASK_OPTIONS: StudioTaskOptions = {
	role: 'default',
	thinkingLevel: 'auto',
	includeEditorContext: true
};

export interface TaskEditorDraft {
	prompt: string;
	images: ImageContent[];
	options: StudioTaskOptions;
}

export interface TaskEditorDraftBaseline extends TaskEditorDraft {}

export interface ExternalTaskDraft {
	prompt: string;
	images?: readonly ImageContent[];
	options?: StudioTaskOptions;
}

export interface DraftSyncResult {
	local: TaskEditorDraft;
	baseline: TaskEditorDraftBaseline;
	contentAdopted: boolean;
	optionsAdopted: boolean;
}

export function copyTaskOptions(value?: StudioTaskOptions): StudioTaskOptions {
	const source = value ?? DEFAULT_TASK_OPTIONS;
	const copy: StudioTaskOptions = { ...source };
	if (source.directives) copy.directives = source.directives.map((directive) => ({ ...directive }));
	else delete copy.directives;
	return copy;
}

export function copyTaskImages(images?: readonly ImageContent[]): ImageContent[] {
	return images ? images.map((image) => ({ ...image })) : [];
}

/** Copia gli allegati senza condividere oggetti con la bozza della chat. */
export function copyAttachments(attachments?: readonly ComposerAttachment[]): ComposerAttachment[] {
	return attachments ? attachments.map((attachment) => ({ ...attachment })) : [];
}

/**
 * Converte un allegato immagine del composer in `ImageContent` per il task.
 * Video e documenti non entrano in `images`: si persistono come riferimenti
 * testuali al loro percorso, come fa gia' la chat all'invio.
 */
export function imageFromAttachment(attachment: ComposerAttachment): ImageContent | null {
	if (attachment.kind !== 'image') return null;
	let data = typeof attachment.base64 === 'string' ? attachment.base64 : '';
	let mimeType = attachment.mimeType ?? '';
	if (!data && attachment.url?.startsWith('data:')) {
		const comma = attachment.url.indexOf(',');
		if (comma > 5) {
			const header = attachment.url.slice(5, comma);
			const payload = attachment.url.slice(comma + 1);
			mimeType ||= header.split(';')[0] || 'image/png';
			if (header.endsWith(';base64')) {
				data = payload;
			} else {
				try {
					data = btoa(decodeURIComponent(payload));
				} catch {
					return null;
				}
			}
		}
	}
	if (!data || !mimeType) return null;
	return { type: 'image', data, mimeType };
}

/** Costruisce l'allegato del composer da un'immagine persistita nel task. */
export function attachmentFromImage(
	image: ImageContent,
	id: string | number,
	name: string
): ComposerAttachment {
	const mime = image.mimeType || 'image/jpeg';
	return {
		id,
		kind: 'image',
		name,
		size: Math.round((image.data.length * 3) / 4),
		url: `data:${mime};base64,${image.data}`,
		mimeType: mime,
		base64: image.data,
		tokens: 1600
	};
}

/** Allegati mostrati per le immagini gia' salvate sul task. */
export function attachmentsFromImages(
	images: readonly ImageContent[] | undefined,
	nameFor: (index: number) => string,
	idFor?: (index: number) => string | number
): ComposerAttachment[] {
	return (images ?? []).map((image, index) =>
		attachmentFromImage(image, idFor?.(index) ?? `task-img-${index}`, nameFor(index))
	);
}

/** Immagini del task ricavate dagli allegati correnti, nello stesso ordine. */
export function taskImagesFromAttachments(attachments: readonly ComposerAttachment[]): ImageContent[] {
	const images: ImageContent[] = [];
	for (const attachment of attachments) {
		const image = imageFromAttachment(attachment);
		if (image) images.push(image);
	}
	return images;
}

/** Percorso persistente di un documento o video, assente per le immagini. */
function attachmentPath(attachment: ComposerAttachment): string | null {
	if (attachment.kind === 'image') return null;
	const path = typeof attachment.path === 'string' ? attachment.path.trim() : '';
	return path || null;
}

/**
 * Allegati non immagine senza un percorso sul disco: non sopravvivono a un
 * riavvio e non possono essere salvati nel task senza perdere il riferimento.
 */
export function unpersistableAttachments(
	attachments: readonly ComposerAttachment[]
): ComposerAttachment[] {
	return attachments.filter((attachment) => attachmentPath(attachment) === null && attachment.kind !== 'image');
}

/**
 * Aggiunge al testo i riferimenti ai documenti con percorso, con lo stesso
 * blocco che il composer usa all'invio in chat (TasksAutomations-01).
 */
export function promptWithAttachmentPaths(
	prompt: string,
	attachments: readonly ComposerAttachment[]
): string {
	const paths = attachments
		.map(attachmentPath)
		.filter((path): path is string => path !== null);
	if (paths.length === 0) return prompt;
	const block = `${m.chat_v2_composer_attachments_block()}\n${paths.map((path) => `- ${path}`).join('\n')}`;
	// Una proposta preparata a partire dal task salvato puo' gia' includere
	// il blocco: gli allegati dell'editor restano gli stessi.
	if (prompt.includes(block)) return prompt;
	return prompt.trim() ? `${prompt}\n\n${block}` : block;
}

/**
 * Contenuto che il task sa davvero conservare: testo utente, immagini valide o
 * documenti con un percorso persistente. Cio' che non si salva non conta come
 * contenuto e viene rifiutato prima del salvataggio.
 */
export function hasPersistableTaskContent(
	prompt: string,
	attachments: readonly ComposerAttachment[]
): boolean {
	if (prompt.trim().length > 0) return true;
	return attachments.some((attachment) =>
		attachment.kind === 'image'
			? imageFromAttachment(attachment) !== null
			: attachmentPath(attachment) !== null
	);
}

/**
 * Il parser del dettato segnala «nuovo ramo» con il valore `new`: non e' il
 * nome di un ramo, quindi resta solo come richiesta da nominare in UI.
 */
export function seedBranch(value: string | undefined): { branch: string; asksNew: boolean } {
	const trimmed = value?.trim() ?? '';
	if (trimmed.toLowerCase() === 'new') return { branch: '', asksNew: true };
	return { branch: trimmed, asksNew: false };
}

/** Il nome del ramo e' accettabile per il campo? La validazione Git resta al backend. */
export function branchNameLooksValid(value: string): boolean {
	const branch = value.trim();
	if (!branch || branch.toLowerCase() === 'new') return false;
	return !/\s/.test(branch) && !branch.startsWith('-');
}

export interface ChangedDraftGroups {
	prompt: boolean;
	images: boolean;
	content: boolean;
	options: boolean;
}

/** Cosa l'utente ha davvero cambiato dall'ultimo valore caricato o salvato. */
export function changedDraftGroups(
	local: TaskEditorDraft,
	baseline: TaskEditorDraftBaseline
): ChangedDraftGroups {
	const prompt = local.prompt !== baseline.prompt;
	const images = !sameFieldValue(local.images, baseline.images);
	return {
		prompt,
		images,
		content: prompt || images,
		options: !sameFieldValue(local.options, baseline.options)
	};
}

/**
 * Adotta un aggiornamento esterno (altra copia, Companion, tool) solo per i
 * gruppi che l'utente non sta modificando qui. Un gruppo sporco resta locale
 * finche' non viene salvato, cosi' il form non perde cio' che si sta scrivendo
 * e non riscrive con valori vecchi un campo cambiato altrove.
 */
export function syncEditorDraft(
	local: TaskEditorDraft,
	baseline: TaskEditorDraftBaseline,
	external: ExternalTaskDraft,
	touched?: { content: boolean; options: boolean }
): DraftSyncResult {
	const changed = changedDraftGroups(local, baseline);
	let prompt = local.prompt;
	let images = local.images;
	let options = local.options;
	let basePrompt = baseline.prompt;
	let baseImages = baseline.images;
	let baseOptions = baseline.options;
	let contentAdopted = false;
	let optionsAdopted = false;

	if ((!changed.content || touched?.content) &&
		(external.prompt !== baseline.prompt || !sameFieldValue(external.images ?? [], baseline.images))) {
		basePrompt = external.prompt;
		baseImages = copyTaskImages(external.images);
		if (!touched?.content) {
			prompt = basePrompt;
			images = copyTaskImages(baseImages);
			contentAdopted = true;
		}
	}

	if ((!changed.options || touched?.options) &&
		!sameFieldValue(external.options ?? DEFAULT_TASK_OPTIONS, baseline.options)) {
		baseOptions = copyTaskOptions(external.options);
		if (!touched?.options) {
			options = copyTaskOptions(baseOptions);
			optionsAdopted = true;
		}
	}

	return {
		local: { prompt, images, options },
		baseline: { prompt: basePrompt, images: baseImages, options: baseOptions },
		contentAdopted,
		optionsAdopted
	};
}

/**
 * Il modello predefinito del ruolo si compila da solo solo quando l'utente
 * non ha ancora scelto modello o ragionamento per questa bozza. Senza questa
 * guardia la configurazione che arriva in ritardo (o si aggiorna da un'altra
 * copia) sovrascrive la scelta appena fatta.
 */
export function shouldApplyRoleDefault(
	options: StudioTaskOptions,
	userChoseConfiguration: boolean
): boolean {
	if (userChoseConfiguration) return false;
	const role = options.role;
	if (!role || role === 'custom' || options.modelSelector) return false;
	return true;
}
