// Testi che Studio Design prepara nel composer (SD-019, SD-009): li legge
// l'utente, che li completa e li invia; l'agente ritrova design, versione e
// tavola dal riferimento fra parentesi quadre.
import { m } from '#lib/paraglide/messages.js';
import type { BoardOption, OptionValues } from './boards.ts';

export interface DesignRef {
	designId: string;
	designName: string;
	version: number;
	boardId?: string;
	boardName?: string;
}

function head(ref: DesignRef): string {
	const names = [ref.designName, `V${ref.version}`, ...(ref.boardName ? [ref.boardName] : [])].join(' · ');
	return `${names} [studio-design:${ref.designId}@V${ref.version}${ref.boardId ? `#${ref.boardId}` : ''}]`;
}

const optionName = (option: BoardOption) => (option.label.toLowerCase().startsWith(option.id.toLowerCase()) ? option.label : `${option.id} ${option.label}`);
const choiceLabel = (option: BoardOption, value: unknown) => option.choices?.find((c) => c.value === value)?.label ?? String(value);

/** Stato completo delle opzioni; il cursore resta sull'ultima riga, per il feedback. */
export function optionsMessage(ref: DesignRef, options: readonly BoardOption[], values: OptionValues): string {
	const toggles = options.filter((o) => o.type === 'toggle');
	const choices = options.filter((o) => o.type === 'choice');
	const list = (items: readonly BoardOption[]) => items.map(optionName).join(', ') || m.design_chat_none();
	const changed = options
		.filter((o) => values[o.id] !== o.value)
		.map((o) => `${optionName(o)} ${o.type === 'choice' ? `(${choiceLabel(o, o.value)} → ${choiceLabel(o, values[o.id])})` : values[o.id] ? m.design_chat_turned_on() : m.design_chat_turned_off()}`);
	return [
		head(ref),
		...(toggles.length
			? [`${m.design_chat_on()}: ${list(toggles.filter((o) => values[o.id] === true))}`, `${m.design_chat_off()}: ${list(toggles.filter((o) => values[o.id] !== true))}`]
			: []),
		...(choices.length ? [`${m.design_chat_choices()}: ${choices.map((o) => `${optionName(o)} = ${choiceLabel(o, values[o.id])}`).join(', ')}`] : []),
		`${m.design_chat_changed()}: ${changed.join(', ') || m.design_chat_none()}`,
		'',
		`${m.design_chat_feedback()}: `
	].join('\n');
}

export const approvalMessage = (ref: DesignRef): string => `${head(ref)}\n${m.design_chat_approved()} `;
export const implementMessage = (ref: DesignRef): string => `${head(ref)}\n${m.design_chat_implement()} `;
