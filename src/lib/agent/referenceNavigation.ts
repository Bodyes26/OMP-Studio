// Navigazione dai riferimenti delle risposte (CMP-041..043).
// Apre file nell'editor, l'anteprima esatta nella colonna centrale, la sezione
// delle impostazioni e segnala il commit al pannello Git. Non esegue comandi
// del contenuto citato (CMP-043).

import { projectStore } from '#lib/stores/projects.svelte.ts';
import { laneSurfaceStore } from '#lib/stores/laneSurfaces.svelte.ts';
import { settingsStore, type SettingsSection } from '#lib/stores/settings.svelte.ts';
import { sessionRegistry } from './sessionRegistry.ts';
import { previewsFromEntry } from '#lib/agentAccess/jobs.ts';
import type { InlineReference, SettingsSectionId } from './markdownReferences.ts';

export interface ReferenceOpenOptions {
	/** Override del ganci dell'editor (anteprime dei task fuori dal transcript). */
	openFile?: (path: string, line?: number | null) => void;
	/** Ganci del transcript. */
	hooks?: { openFile(path: string, line?: number | null): void };
}

interface PreviewTarget {
	filePath: string;
	projectId?: string;
	laneId?: string;
}

export function previewTarget(reference: Extract<InlineReference, { kind: 'preview' }>): PreviewTarget | null {
	if (reference.path) {
		return { filePath: reference.path };
	}
	if (!reference.sessionId || !reference.previewId) return null;
	const session =
		sessionRegistry.findSessionById(reference.sessionId) ??
		sessionRegistry.getAllSessions().find((candidate) => candidate.sessionId === reference.sessionId);
	if (!session) return null;
	const entries = session.entries ?? [];
	for (const entry of entries) {
		if (entry.kind !== 'tool') continue;
		for (const preview of previewsFromEntry(entry)) {
			if (preview.previewId === reference.previewId && preview.filePath) {
				return {
					filePath: preview.filePath,
					projectId: session.projectKey,
					laneId: session.laneId ?? undefined
				};
			}
		}
	}
	return null;
}

/** Percorso del file dell'anteprima, se il riferimento e' gia' risolvibile. */
export function resolvePreviewFilePath(reference: Extract<InlineReference, { kind: 'preview' }>): string | null {
	return previewTarget(reference)?.filePath ?? null;
}

/** Apre l'anteprima esatta indicata, non il sorgente HTML ne l'ultima usata. */
export function openPreviewReference(reference: Extract<InlineReference, { kind: 'preview' }>): boolean {
	const target = previewTarget(reference);
	if (!target) return false;
	const active = projectStore.activeProject;
	let project = target.projectId
		? projectStore.projects.find((candidate) => candidate.id === target.projectId)
		: active;
	if (!project) project = active;
	if (!project) return false;
	if (target.projectId && projectStore.activeId !== project.id) {
		projectStore.setActive(project.id);
	}
	const laneId = target.laneId ?? project.lane.laneId;
	laneSurfaceStore.setLanePreview(project.id, laneId, target.filePath);
	return true;
}

export function openSettingsReference(section: SettingsSectionId): void {
	settingsStore.openSection(section as SettingsSection);
}

/**
 * Il commit viene aperto dal guscio, che possiede lo stato del pannello Git e
 * del diff nell'editor: `studio-show-git` scopre il pannello, l'evento
 * `studio-open-commit` chiede di espandere/aprire il diff del commit indicato.
 */
export function openCommitReference(hash: string): void {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent('studio-show-git'));
	window.dispatchEvent(new CustomEvent('studio-open-commit', { detail: { hash } }));
}

function openEditorFile(path: string, line: number | null, options: ReferenceOpenOptions): boolean {
	if (options.openFile) {
		options.openFile(path, line);
		return true;
	}
	if (options.hooks) {
		options.hooks.openFile(path, line);
		return true;
	}
	return false;
}

/** Esegue la navigazione associata al riferimento; restituisce false se non navigabile. */
export function openReference(reference: InlineReference, options: ReferenceOpenOptions = {}): boolean {
	switch (reference.kind) {
		case 'file':
			return openEditorFile(reference.path, reference.startLine, options);
		case 'symbol':
			return openEditorFile(reference.path, reference.line, options);
		case 'preview':
			return openPreviewReference(reference);
		case 'commit':
			openCommitReference(reference.hash);
			return true;
		case 'settings':
			openSettingsReference(reference.section);
			return true;
		default:
			return false;
	}
}
