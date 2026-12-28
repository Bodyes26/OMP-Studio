import type { StudioTask } from '../stores/taskSerialization.ts';
import type { TaskDirectiveSnapshot } from '../stores/taskDirectives.ts';
import type { PreparationSource } from './taskPreparationContext.ts';
import type { AssistantLevel, AssistantEffectiveSettings } from '../stores/composerAssistant.svelte.ts';

export interface TaskProposal {
	prompt: string;
	/** Solo per un task unito: arriva con la riscrittura, senza altre chiamate. */
	title?: string;
	analysis: string;
	skills: string[];
	directives: TaskDirectiveSnapshot[];
	sources: PreparationSource[];
	level: AssistantLevel;
	targetModel: string;
}

export interface PreparedChoice {
	prompt: string;
	directives: TaskDirectiveSnapshot[];
}

export function preparationKey(task: Pick<StudioTask, 'projectPath' | 'id'>): string {
	return `${task.projectPath}\0${task.id}`;
}

// Riordino, titolo generato e orario non cambiano la richiesta. Non copiare le immagini:
// il preparatore non le riceve e la scelta conserva sempre gli allegati del task corrente.
export function preparationRevision(task: StudioTask): string {
	return JSON.stringify([task.createdAt, task.prompt, task.options?.modelSelector, task.options?.role,
		task.options?.thinkingLevel, task.options?.directives?.map(d => [d.id, d.revision]), task.branch]);
}

export function preparationPolicy(settings: AssistantEffectiveSettings): string {
	const c = settings.preparation;
	return JSON.stringify([c.level, c.files, c.history, c.maxContextChars,
		c.model || settings.rewriter, c.model ? '' : settings.rewriterFallback]);
}

/** Le skill usano lo stesso formato wire del composer. Mai applicare suggerimenti non selezionati. */
export function chooseProposal(task: StudioTask, proposal: TaskProposal, text: string,
	skills: readonly string[], directives: readonly string[]): PreparedChoice {
	const prompt = text.trim();
	const words = skills.length ? new Set(prompt.split(/\s+/)) : undefined;
	const selected = proposal.skills.filter(name => skills.includes(name) && !words?.has(`/skill:${name}`));
	const active = [...(task.options?.directives ?? [])];
	for (const d of proposal.directives) {
		if (directives.includes(d.id) && !active.some(item => item.id === d.id)) active.push(d);
	}
	return {
		prompt: [...selected.map(name => `/skill:${name}`), prompt].join(' '),
		directives: active.sort((a, b) => a.order - b.order)
	};
}
