import type { ImageContent } from '#lib/agent/wire.ts';
import { sameFieldValue, type StudioTaskOptions } from '#lib/stores/taskSerialization.ts';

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
