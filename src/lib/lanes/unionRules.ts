/**
 * Regole pure dell'unione di un ramo (RAM-033, RAM-034, RAM-035): quando puo' partire,
 * in che ordine e come si legge cio' che gli agenti scrivono a fine turno.
 */

export type UnionStage =
	/** main sta lavorando: si unisce appena finisce. */
	| 'waiting_main'
	/** main aspetta una risposta dell'utente. */
	| 'main_question'
	/** main ha gli stessi file non ancora salvati in Git. */
	| 'waiting_files'
	/** Un altro ramo si sta unendo o viene prima. */
	| 'waiting_turn'
	| 'merging'
	/** L'agente del ramo risolve i conflitti, solo nel ramo. */
	| 'resolving'
	/** Conflitti risolti: decide l'utente. */
	| 'resolved'
	/** Risolti, ma un test non passa. */
	| 'tests_failing'
	/** Se ne sta parlando con main. */
	| 'consulting'
	/** Unito: si toglie la cartella. */
	| 'closing'
	| 'failed';

export type MainState = 'free' | 'busy' | 'question';

/** Attese che finiscono da sole: Studio le riprova a ogni cambiamento. */
export function isWaiting(stage: UnionStage): boolean {
	return stage === 'waiting_main' || stage === 'main_question' || stage === 'waiting_files' || stage === 'waiting_turn';
}

/** Serve una decisione dell'utente: punto ambra in barra. */
export function needsUser(stage: UnionStage): boolean {
	return stage === 'main_question' || stage === 'resolved' || stage === 'tests_failing' || stage === 'failed';
}

/**
 * main non riceve il prossimo task mentre un ramo aspetta solo che finisca:
 * l'unione viene prima della coda (RAM-033). Le attese che dipendono da altro
 * non la trattengono, altrimenti coda e unione si aspetterebbero a vicenda.
 */
export function holdsMain(stage: UnionStage): boolean {
	return stage === 'waiting_main' || stage === 'waiting_turn' || stage === 'merging';
}

/** Cosa fare adesso di un'unione in attesa; `null` = si puo' unire. */
export function waitFor(input: {
	main: MainState;
	/** L'utente ha scelto «Unisci adesso» davanti alla domanda di main. */
	force: boolean;
	/** Nome del ramo che viene prima, se c'e'. */
	ahead: string | null;
}): Extract<UnionStage, 'waiting_main' | 'main_question' | 'waiting_turn'> | null {
	if (input.main === 'busy') return 'waiting_main';
	if (input.main === 'question' && !input.force) return 'main_question';
	return input.ahead ? 'waiting_turn' : null;
}

export type TestReport = 'passed' | 'failed' | 'unknown';

/** Ultima riga «Test: …» chiesta all'agente del ramo dopo i conflitti. */
export function readTestReport(text: string | null | undefined): { report: TestReport; detail: string } {
	const matches = [...(text ?? '').matchAll(/^[\s>*_-]*tests?[*_]*\s*:\s*[*_]*\s*(.+?)[\s*_]*$/gim)];
	const line = matches.at(-1)?.[1]?.trim() ?? '';
	if (/^(ko|fallit|fail|rott|non pass|not pass)/i.test(line)) {
		return { report: 'failed', detail: line.replace(/^[^\s:,.(–-]+[\s:,.(–-]*/, '').replace(/\)$/, '').trim() };
	}
	if (/^(ok|pass|verdi|green|tutti)/i.test(line)) return { report: 'passed', detail: '' };
	return { report: 'unknown', detail: '' };
}

/** «Decisione: …» con cui main chiude il confronto; `null` finche' non c'e'. */
export function readDecision(text: string | null | undefined): string | null {
	const match = /^[\s>*_-]*(?:decisione|decision)[*_]*\s*:\s*[*_]*\s*([\s\S]+)$/im.exec(text ?? '');
	return match?.[1].trim() || null;
}
