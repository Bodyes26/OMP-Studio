import { projectStore } from '#lib/stores/projects.svelte.ts';
import { getActiveSelectionReference, formatSelectionReferenceBlock, type SelectionScope } from '../agent/selectionContext';
import { EDITOR_CONTEXT_MARKER } from './editorContextParsing';

export interface EditorContextOptions {
	projectPath?: string;
}

export {
	EDITOR_CONTEXT_MARKER,
	SOURCE_HINTS_MARKER,
	GIT_CONTEXT_MARKER,
	PREFLIGHT_MARKERS,
	type ParsedEditorCursor,
	type ParsedEditorSelection,
	type ParsedEditorContext,
	type SplitMessageContextResult,
	formatEditorContext,
	parseEditorContext,
	splitMessageAndEditorContext,
	stripEditorContext
} from './editorContextParsing';

function scopeFor(projectPath?: string): SelectionScope | null {
	if (projectPath) return { cwd: projectPath };
	const active = projectStore.activeProject;
	const workspace = active?.lane.workspacePath ?? active?.canonicalProjectPath ?? null;
	if (!active || !workspace) return null;
	return { cwd: workspace, projectKey: active.id, laneId: active.lane.laneId };
}

/**
 * Contesto editor da accodare al prompt del progetto indicato: solo la
 * selezione attiva (riferimento dinamico o istantanea esplicita). Le schede
 * aperte e il solo cursore non vengono mai inclusi automaticamente.
 */
export function buildEditorContext(projectPath?: string): string | null {
	const scope = scopeFor(projectPath);
	if (!scope) return null;
	return formatSelectionReferenceBlock(getActiveSelectionReference(scope));
}

/**
 * Aggiunge il contesto editor al messaggio inviato a omp.
 */
export function attachEditorContext(message: string, projectPath?: string): string {
	const trimmed = message.trim();
	if (trimmed.includes(EDITOR_CONTEXT_MARKER)) {
		return trimmed;
	}
	const ctx = buildEditorContext(projectPath);
	if (!ctx) return trimmed;
	return trimmed ? `${trimmed}\n\n${ctx}` : ctx;
}
