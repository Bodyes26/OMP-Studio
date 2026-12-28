import { runPromptHelper } from './promptHelper.ts';
import type { PreparationSource } from './taskPreparationContext.ts';

const TITLE_MAX = 60;

function cleanTitle(raw: unknown): string | undefined {
	if (typeof raw !== 'string') return;
	const text = raw.replace(/\s+/g, ' ').trim().replace(/^["'«“]+|["'»”.]+$/g, '');
	if (text.length <= TITLE_MAX) return text || undefined;
	return `${text.slice(0, TITLE_MAX - 1).replace(/\s+\S*$/, '')}…`;
}

export async function prepareTaskPrompt(input: {
	prompt: string;
	/** Il testo raccoglie piu' task: istruzioni dedicate e titolo nella risposta. */
	merged: boolean;
	targetModel: string;
	directives: { id: string; name: string }[];
	skills: string[];
	sources: PreparationSource[];
	model: string;
	fallback: string;
	level: 'A' | 'B' | 'C';
	machineId: string;
	signal: AbortSignal;
}): Promise<{ prompt: string; title?: string; directives: string[]; skills: string[]; analysis: string }> {
	const { prompt, merged, targetModel, directives, skills, sources, model, fallback, level, machineId, signal } = input;
	const output = await runPromptHelper({
		kind: 'prepare',
		// Il Redattore lavora solo sul testo: non invia fonti o cataloghi al modello.
		text: JSON.stringify({
			prompt,
			merged,
			targetModel,
			directives: level === 'A' ? [] : directives,
			skills: level === 'A' ? [] : skills,
			sources: level === 'A' ? [] : sources
		}),
		model,
		fallback,
		level,
		machineId,
		signal
	});
	// Il backend ha gia' validato forma, riferimenti e cataloghi prima di accettare il tentativo.
	const result = JSON.parse(output);
	return { ...result, title: merged ? cleanTitle(result.title) : undefined };
}
