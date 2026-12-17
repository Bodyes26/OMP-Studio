import { projectStore } from '#lib/stores/projects.svelte.ts';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';

export interface PromptInspection {
	original: string;
	prepared: string;
	attachments: readonly ComposerAttachment[];
	details: string[];
	context?: number;
	estimatedTokens?: number;
}

// I dati sono locali alla finestra e non entrano nella cronologia del progetto.
export const inspection = $state<{ current: PromptInspection | null }>({ current: null });

export function inspectPrompt(input: PromptInspection) {
	if (!projectStore.activeProject) return;
	inspection.current = { ...input, attachments: [...input.attachments] };
}
