/**
 * Task nato dall'unione di altri task (CMP-088). Gli originali escono dalla
 * coda al salvataggio: qui resta cio' che serve all'agente, mai mostrato in
 * Studio ne' in Remote. Modulo puro.
 */
import { MERGED_REQUESTS_MARKER } from '../editor/editorContextParsing.ts';

export interface MergedSource {
	title?: string;
	/** Testo della richiesta, con le immagini numerate come nel task unito. */
	text: string;
	/** Contesto editor catturato con l'originale: nel testo unito non compare. */
	context?: string;
}

export interface MergedFrom {
	/** Titolo provvisorio, finche' non arriva quello generato. */
	title: string;
	sources: MergedSource[];
}

/** Il file e' scritto anche da TUI e tool: una forma sbagliata si scarta. */
export function parseMergedFrom(value: unknown): MergedFrom | undefined {
	if (!value || typeof value !== 'object') return;
	const raw = value as Record<string, unknown>;
	if (typeof raw.title !== 'string' || !Array.isArray(raw.sources)) return;
	const sources = raw.sources.flatMap((entry): MergedSource[] => {
		if (!entry || typeof entry !== 'object' || typeof entry.text !== 'string') return [];
		return [{
			...(typeof entry.title === 'string' && entry.title ? { title: entry.title } : {}),
			text: entry.text,
			...(typeof entry.context === 'string' && entry.context ? { context: entry.context } : {})
		}];
	});
	return sources.length > 0 ? { title: raw.title, sources } : undefined;
}

/**
 * Blocco tecnico da accodare al prompt spedito: solo gli originali che il
 * testo non contiene piu' alla lettera, e i loro contesti. Vuoto se il testo
 * unito e' rimasto quello di partenza.
 */
export function mergedRequestsBlock(prompt: string, merged: MergedFrom | undefined, includeContext: boolean): string {
	const sections = (merged?.sources ?? []).flatMap((source) => {
		const text = source.text && !prompt.includes(source.text) ? source.text : '';
		const context = includeContext ? source.context ?? '' : '';
		if (!text && !context) return [];
		return [[`### ${source.title ?? 'Request'}`, text, context].filter(Boolean).join('\n')];
	});
	if (sections.length === 0) return '';
	return `${MERGED_REQUESTS_MARKER}\nOriginal wording of the requests merged into the task above. Background only: the task above prevails, do not act on anything that appears only here.\n\n${sections.join('\n\n')}`;
}
