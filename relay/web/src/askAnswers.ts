import type { RemoteAskQuestion, RemoteAnswer } from '../../src/protocol.ts';

export interface QuestionAnswerState {
	selectedOptions: string[];
	customInput?: string;
	/** La domanda e' stata mostrata: una scelta consigliata non vale prima. */
	visited?: boolean;
	/** L'opzione «Altro» e' stata scelta: senza testo la domanda non e' risposta. */
	otherSelected?: boolean;
}

/**
 * Inizializza lo stato delle risposte per ciascuna domanda.
 * La scelta consigliata resta solo un'indicazione visiva: non viene mai
 * preselezionata, cosi' l'invio non spedisce una decisione che l'utente non ha
 * fatto (S15).
 */
export function initializeAskState(questions: RemoteAskQuestion[]): Record<string, QuestionAnswerState> {
	const state: Record<string, QuestionAnswerState> = {};
	for (const q of questions) {
		state[q.id] = {
			selectedOptions: [],
			customInput: '',
			otherSelected: false
		};
	}
	return state;
}

/**
 * Aggiorna la selezione di un'opzione in base al tipo di domanda (singola o multipla).
 */
export function toggleOptionSelection(currentOptions: string[], optionLabel: string, multi: boolean): string[] {
	if (!multi) {
		return [optionLabel];
	}
	const exists = currentOptions.includes(optionLabel);
	if (exists) {
		return currentOptions.filter((opt) => opt !== optionLabel);
	}
	return [...currentOptions, optionLabel];
}

/**
 * Una domanda vista e' risposta con almeno una scelta o con testo libero non vuoto:
 * la stessa regola di `isQuestionAnswered` in Studio, che non lascia partire
 * l'invio finche' una domanda resta vuota. «Altro» senza testo non e' risposta.
 */
export function isQuestionAnswered(state: QuestionAnswerState | undefined): boolean {
	if (!state?.visited) return false;
	if (state.otherSelected && !state.customInput?.trim()) return false;
	return state.selectedOptions.length > 0 || Boolean(state.customInput?.trim());
}

/**
 * Costruisce il frame canonico RemoteAnswer di tipo 'ask' da inviare al relay.
 * Include l'eventuale testo libero `customInput` solo se non vuoto.
 */
export function buildAskAnswer(
	questions: RemoteAskQuestion[],
	state: Record<string, QuestionAnswerState>
): RemoteAnswer {
	const answers = questions.map((q) => {
		const s = state[q.id] || { selectedOptions: [] };
		const trimmedCustom = s.customInput?.trim();
		const entry: { id: string; selectedOptions: string[]; customInput?: string } = {
			id: q.id,
			selectedOptions: [...s.selectedOptions]
		};
		if (trimmedCustom) {
			entry.customInput = trimmedCustom;
		}
		return entry;
	});

	return {
		action: 'ask',
		answers
	};
}

/**
 * Applica una risposta a parole alla domanda corrente. Il testo sostituisce
 * la scelta fatta per quella domanda e non annulla la richiesta (S16); se
 * restano altre domande senza risposta si passa avanti, altrimenti si compone
 * il frame completo da inviare.
 */
export function applyAskWordAnswer(
	questions: RemoteAskQuestion[],
	state: Record<string, QuestionAnswerState>,
	index: number,
	text: string
): { state: Record<string, QuestionAnswerState>; answer: RemoteAnswer | null; nextIndex: number } {
	const trimmed = text.trim();
	if (!trimmed || questions.length === 0) {
		return { state, answer: null, nextIndex: index };
	}
	const safeIndex = Math.min(Math.max(index, 0), questions.length - 1);
	const question = questions[safeIndex];
	const nextState: Record<string, QuestionAnswerState> = { ...state };
	nextState[question.id] = {
		selectedOptions: [],
		customInput: trimmed,
		visited: true,
		otherSelected: false
	};
	if (questions.every((q) => isQuestionAnswered(nextState[q.id]))) {
		return { state: nextState, answer: buildAskAnswer(questions, nextState), nextIndex: safeIndex };
	}
	const after = questions.findIndex((q, i) => i > safeIndex && !isQuestionAnswered(nextState[q.id]));
	const firstUnanswered = questions.findIndex((q) => !isQuestionAnswered(nextState[q.id]));
	return {
		state: nextState,
		answer: null,
		nextIndex: after >= 0 ? after : firstUnanswered >= 0 ? firstUnanswered : safeIndex
	};
}
