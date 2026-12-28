import { runPromptHelper } from './promptHelper.ts';
import type { PreparationSource } from './taskPreparationContext.ts';

export async function prepareTaskPrompt(input: {
	prompt: string;
	targetModel: string;
	directives: { id: string; name: string }[];
	skills: string[];
	sources: PreparationSource[];
	model: string;
	fallback: string;
	level: 'A' | 'B' | 'C';
	machineId: string;
	signal: AbortSignal;
}): Promise<{ prompt: string; directives: string[]; skills: string[]; analysis: string }> {
	const { prompt, targetModel, directives, skills, sources, model, fallback, level, machineId, signal } = input;
	const output = await runPromptHelper({
		kind: 'prepare',
		// Il Redattore lavora solo sul testo: non invia fonti o cataloghi al modello.
		text: JSON.stringify({
			prompt,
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
	return JSON.parse(output);
}
