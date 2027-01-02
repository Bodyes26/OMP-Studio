// Valori dei task per l'ambito scelto: Globale o un progetto che li eredita finche' non li cambia.
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { settingsStore, type TaskDefaults } from '#lib/stores/settings.svelte.ts';
import { assistantSettings, type TaskPreparationConfig } from '#lib/stores/composerAssistant.svelte.ts';

export function scopeDefaults(project: Project | null): TaskDefaults {
	const own = project?.taskDefaults;
	const global = settingsStore.taskDefaults;
	return {
		role: own?.role ?? global.role,
		thinkingLevel: own?.thinkingLevel ?? global.thinkingLevel,
		includeEditorContext: own?.includeEditorContext ?? global.includeEditorContext,
		selectedDirectiveIds: own?.selectedDirectiveIds ?? global.selectedDirectiveIds
	};
}

export function setDefault(project: Project | null, patch: Partial<TaskDefaults>): void {
	if (project) projectStore.setTaskDefaults(project.id, patch);
	else settingsStore.patchTaskDefaults(patch);
}

export function isDefaultOverridden(project: Project | null, key: keyof TaskDefaults): boolean {
	return project?.taskDefaults?.[key] !== undefined;
}

export function undoDefault(project: Project, key: keyof TaskDefaults): void {
	const rest = { ...project.taskDefaults };
	delete rest[key];
	// `setTaskDefaults` fonde: per togliere una chiave si azzera e si riscrive il resto.
	projectStore.setTaskDefaults(project.id, null);
	if (Object.keys(rest).length > 0) projectStore.setTaskDefaults(project.id, rest);
}

export function isPrepOverridden(project: Project | null, key: keyof TaskPreparationConfig): boolean {
	return !!project && assistantSettings.projects[project.id]?.preparation?.[key] !== undefined;
}

export function undoPrep(project: Project, key: keyof TaskPreparationConfig): void {
	const rest = { ...assistantSettings.projects[project.id]?.preparation };
	delete rest[key];
	assistantSettings.setProjectOverride(project.id, { preparation: rest });
}

export function hasOverrides(project: Project): boolean {
	return !!project.taskDefaults || !!assistantSettings.projects[project.id]?.preparation;
}

export function resetScope(project: Project): void {
	projectStore.setTaskDefaults(project.id, null);
	assistantSettings.setProjectOverride(project.id, { preparation: undefined });
}
