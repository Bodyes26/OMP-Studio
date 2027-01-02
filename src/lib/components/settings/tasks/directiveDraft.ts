// Bozza dell'editor di una direttiva e proposte AI.
import {
	directiveDisplayDescription,
	directiveDisplayName,
	directivePrompt,
	type DirectivePlacement,
	type TaskDirective
} from '#lib/stores/taskDirectives.ts';

export interface DirectiveDraft {
	/** `null` finche' la direttiva non e' nel catalogo. */
	id: string | null;
	name: string;
	description: string;
	tag: string;
	prompt: string;
	placement: DirectivePlacement;
	/** Posizione di una copia: subito dopo l'originale. */
	order?: number;
}

export interface AiProposal {
	id?: string;
	name: string;
	description: string;
	tag: string;
	prompt: string;
	placement: DirectivePlacement;
	reason?: string;
}

export function newDirectiveId(): string {
	return `dir_custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function draftFrom(d: TaskDirective): DirectiveDraft {
	return {
		id: d.id,
		name: directiveDisplayName(d),
		description: directiveDisplayDescription(d),
		tag: d.tag,
		prompt: directivePrompt(d),
		placement: d.placement
	};
}
