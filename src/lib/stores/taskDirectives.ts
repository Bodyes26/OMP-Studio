/**
 * Tipi, costanti di fabbrica e logica di composizione pura per le Direttive dei Task.
 *
 * Principi (docs/DECISIONS.md & PRODUCT.md):
 * - Le direttive sono istruzioni semantiche aggiunte al prompt dei task (prima o dopo il testo principale).
 * - I 4 preset di fabbrica (Piano, Discussione, Minimale, Ricerca) sono modificabili, nascondibili e ripristinabili.
 * - Le direttive personalizzate create dall'utente possono essere create, modificate, riordinate ed eliminate.
 * - Un task memorizza uno snapshot immutabile delle direttive attive al momento della creazione/modifica.
 */

import { m } from '#lib/paraglide/messages.js';

/** Un messaggio Paraglide senza parametri, invocabile per lingua. */
type LocalizedMessage = (inputs?: Record<string, never>, options?: { locale?: 'en' | 'it' }) => string;
export type DirectivePlacement = 'before' | 'after';
export type FactoryDirectiveKey = 'plan' | 'discussion' | 'minimal' | 'research';

export interface TaskDirective {
	id: string;
	factoryKey?: FactoryDirectiveKey;
	name: string;
	description: string;
	tag: string;
	prompt: string;
	placement: DirectivePlacement;
	order: number;
	revision: number;
	hidden?: boolean;
}

export interface TaskDirectiveSnapshot {
	id: string;
	factoryKey?: FactoryDirectiveKey;
	name: string;
	description: string;
	tag: string;
	prompt: string;
	placement: DirectivePlacement;
	order: number;
	revision: number;
}

export const FACTORY_DIRECTIVES: readonly TaskDirective[] = [
	{
		id: 'dir_factory_plan',
		factoryKey: 'plan',
		// Nome, descrizione e testo nascono nella lingua attiva.
		get name() {
			return m.directive_factory_plan_name();
		},
		get description() {
			return m.directive_factory_plan_desc();
		},
		tag: '/plan',
		get prompt() {
			return m.directive_factory_plan_prompt();
		},
		placement: 'before',
		order: 10,
		revision: 2
	},
	{
		id: 'dir_factory_discussion',
		factoryKey: 'discussion',
		get name() {
			return m.directive_factory_discussion_name();
		},
		get description() {
			return m.directive_factory_discussion_desc();
		},
		tag: '/grill-me',
		get prompt() {
			return m.directive_factory_discussion_prompt();
		},
		placement: 'before',
		order: 20,
		revision: 2
	},
	{
		id: 'dir_factory_minimal',
		factoryKey: 'minimal',
		get name() {
			return m.directive_factory_minimal_name();
		},
		get description() {
			return m.directive_factory_minimal_desc();
		},
		tag: '/ponytail',
		get prompt() {
			return m.directive_factory_minimal_prompt();
		},
		placement: 'before',
		order: 30,
		revision: 2
	},
	{
		id: 'dir_factory_research',
		factoryKey: 'research',
		get name() {
			return m.directive_factory_research_name();
		},
		get description() {
			return m.directive_factory_research_desc();
		},
		tag: 'Web',
		get prompt() {
			return m.directive_factory_research_prompt();
		},
		placement: 'after',
		order: 40,
		revision: 2
	}
] as const;

/**
 * Testi di fabbrica delle versioni precedenti. Il catalogo salva il testo per
 * intero: chi lo ha ancora identico non lo ha personalizzato e riceve quello
 * nuovo. Quando cambia un testo qui sopra, il vecchio si aggiunge a questo elenco.
 */
const SUPERSEDED_FACTORY_PROMPTS: Record<FactoryDirectiveKey, readonly string[]> = {
	plan: [
		"[Modalita Piano: formula prima un piano di esecuzione dettagliato passo-passo ed esponilo per approvazione prima di procedere con modifiche.]"
	],
	discussion: [
		"[Modalita Discussione: NON modificare codice subito. Analizza il progetto e usa la skill /grill-me o interroga l'utente con domande mirate per chiarire decisioni, vincoli e architettura prima di procedere.]"
	],
	minimal: [
		"[Modalita Minimale: applica la soluzione piu pigra, semplice e minimale possibile (/ponytail). Evita astrazioni premature, boilerplate o nuove dipendenze se non indispensabili.]"
	],
	research: [
		"[Direttiva Ricerca Online: Dopo aver analizzato al completo la richiesta e tutto il codice collegato nel progetto, effettua ricerche online approfondite sull'ambito e sulla richiesta (documentazione, riferimenti, librerie e best practice) prima di procedere con l'implementazione o le modifiche.]"
	]
};

/** Aggiorna il solo testo di un preset mai personalizzato; il resto resta dell'utente. */
function upgradeFactoryPrompt(directive: TaskDirective): TaskDirective {
	const factory = FACTORY_DIRECTIVES.find((f) => f.id === directive.id || f.factoryKey === directive.factoryKey);
	if (!factory?.factoryKey || !SUPERSEDED_FACTORY_PROMPTS[factory.factoryKey].includes(directive.prompt)) return directive;
	return {
		...directive,
		prompt: factory.prompt,
		// Oltre la revisione salvata: i task in coda con il testo vecchio propongono «Aggiorna».
		revision: Math.max(directive.revision + 1, factory.revision)
	};
}

/**
 * Crea uno snapshot congelato da una direttiva di catalogo.
 */
export function createDirectiveSnapshot(
	directive: TaskDirective | TaskDirectiveSnapshot
): TaskDirectiveSnapshot {
	return {
		id: directive.id,
		factoryKey: directive.factoryKey,
		name: directive.name,
		description: directive.description,
		tag: directive.tag,
		prompt: directivePrompt(directive),
		placement: directive.placement,
		order: directive.order,
		revision: directive.revision
	};
}

/**
 * Restituisce la definizione originaria di fabbrica per una chiave specificata.
 */
export function getFactoryDirective(key: FactoryDirectiveKey): TaskDirective | undefined {
	return FACTORY_DIRECTIVES.find((d) => d.factoryKey === key);
}

const FACTORY_MESSAGES: Record<FactoryDirectiveKey, Record<'name' | 'description' | 'prompt', LocalizedMessage>> = {
	plan: { name: m.directive_factory_plan_name, description: m.directive_factory_plan_desc, prompt: m.directive_factory_plan_prompt },
	discussion: { name: m.directive_factory_discussion_name, description: m.directive_factory_discussion_desc, prompt: m.directive_factory_discussion_prompt },
	minimal: { name: m.directive_factory_minimal_name, description: m.directive_factory_minimal_desc, prompt: m.directive_factory_minimal_prompt },
	research: { name: m.directive_factory_research_name, description: m.directive_factory_research_desc, prompt: m.directive_factory_research_prompt }
};

interface DirectiveIdentity {
	factoryKey?: FactoryDirectiveKey | null;
	id?: string;
}

/**
 * Testo di un preset nella lingua attiva. Il catalogo e gli snapshot salvano il
 * testo nella lingua in cui sono nati: entrambe le varianti contano come «non
 * personalizzato», qualunque altro testo e' dell'utente e resta com'e'.
 */
function localizedText(directive: DirectiveIdentity, field: 'name' | 'description' | 'prompt', saved = ''): string {
	const key = directive.factoryKey ?? (directive.id?.replace(/^dir_factory_/, '') as FactoryDirectiveKey | undefined);
	const message = key && FACTORY_MESSAGES[key]?.[field];
	if (!message) return saved;
	return !saved || saved === message({}, { locale: 'it' }) || saved === message({}, { locale: 'en' }) ? message() : saved;
}

/** Nome della direttiva, localizzato se e' un preset non modificato. */
export function directiveDisplayName(directive: DirectiveIdentity & { name: string }): string {
	return localizedText(directive, 'name', directive.name);
}

/** Descrizione della direttiva, localizzata se e' un preset non modificato. */
export function directiveDisplayDescription(directive: DirectiveIdentity & { description?: string }): string {
	return localizedText(directive, 'description', directive.description);
}

/** Testo inviato all'agente, localizzato se e' un preset non modificato. */
export function directivePrompt(directive: DirectiveIdentity & { prompt: string }): string {
	return localizedText(directive, 'prompt', directive.prompt);
}

/**
 * Confronta la revisione di uno snapshot nel task con il catalogo corrente.
 */
export function compareDirectiveRevision(
	snapshot: TaskDirectiveSnapshot,
	catalog: TaskDirective[]
): 'up_to_date' | 'upgrade_available' | 'orphan' {
	const current = catalog.find((d) => d.id === snapshot.id);
	if (!current) return 'orphan';
	if (current.revision > snapshot.revision) return 'upgrade_available';
	return 'up_to_date';
}

/**
 * Valida un singolo oggetto direttiva.
 */
export function isTaskDirective(value: unknown): value is TaskDirective {
	if (!value || typeof value !== 'object') return false;
	const d = value as Record<string, unknown>;
	return (
		typeof d.id === 'string' &&
		d.id.trim().length > 0 &&
		typeof d.name === 'string' &&
		typeof d.description === 'string' &&
		typeof d.tag === 'string' &&
		typeof d.prompt === 'string' &&
		(d.placement === 'before' || d.placement === 'after') &&
		typeof d.order === 'number' &&
		typeof d.revision === 'number'
	);
}

/**
 * Valida un singolo snapshot congelato.
 */
export function isTaskDirectiveSnapshot(value: unknown): value is TaskDirectiveSnapshot {
	if (!value || typeof value !== 'object') return false;
	const d = value as Record<string, unknown>;
	return (
		typeof d.id === 'string' &&
		d.id.trim().length > 0 &&
		typeof d.name === 'string' &&
		typeof d.tag === 'string' &&
		typeof d.prompt === 'string' &&
		(d.placement === 'before' || d.placement === 'after') &&
		typeof d.order === 'number' &&
		typeof d.revision === 'number'
	);
}

/**
 * Sanitizza e normalizza il catalogo delle direttive salvato su disco.
 * Reinserisce i preset di fabbrica mancanti, tranne quelli che l'utente ha eliminato
 * (`removed`), aggiorna quelli rimasti a un testo di fabbrica superato e ordina.
 */
export function sanitizeDirectivesCatalog(input: unknown, removed: readonly string[] = []): TaskDirective[] {
	const result: TaskDirective[] = [];
	const seenIds = new Set<string>();

	if (Array.isArray(input)) {
		for (const item of input) {
			if (isTaskDirective(item) && !seenIds.has(item.id)) {
				seenIds.add(item.id);
				result.push(upgradeFactoryPrompt({
					id: item.id.trim(),
					factoryKey: item.factoryKey,
					name: item.name.trim(),
					description: item.description.trim(),
					tag: item.tag.trim(),
					prompt: item.prompt.trim(),
					placement: item.placement === 'after' ? 'after' : 'before',
					order: typeof item.order === 'number' ? item.order : result.length * 10,
					revision: typeof item.revision === 'number' && item.revision > 0 ? item.revision : 1,
					hidden: item.hidden === true
				}));
			}
		}
	}

	// Assicura che i 4 preset di fabbrica esistano sempre nel catalogo
	for (const factory of FACTORY_DIRECTIVES) {
		const existing = result.find(
			(d) => d.id === factory.id || (factory.factoryKey && d.factoryKey === factory.factoryKey)
		);
		if (!existing && !removed.includes(factory.factoryKey!)) {
			result.push({ ...factory });
			seenIds.add(factory.id);
		}
	}

	return result.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/**
 * Compone il testo del prompt finale applicando le direttive selezionate
 * nel corretto ordine deterministico:
 * 1. Direttive `before` (in ordine crescente di `order`);
 * 2. Corpo del prompt utente;
 * 3. Direttive `after` (in ordine crescente di `order`).
 */
export function applyTaskDirectives(
	prompt: string,
	directives?: (TaskDirective | TaskDirectiveSnapshot)[]
): string {
	const body = prompt.trim();
	if (!directives || directives.length === 0) {
		return body;
	}

	const beforeList = directives
		.filter((d) => d.placement === 'before' && d.prompt && d.prompt.trim().length > 0)
		.sort((a, b) => a.order - b.order)
		.map((d) => d.prompt.trim());

	const afterList = directives
		.filter((d) => d.placement === 'after' && d.prompt && d.prompt.trim().length > 0)
		.sort((a, b) => a.order - b.order)
		.map((d) => d.prompt.trim());

	let result = body;

	if (beforeList.length > 0) {
		const beforeBlock = beforeList.join('\n\n');
		result = result ? `${beforeBlock}\n\n${result}` : beforeBlock;
	}

	if (afterList.length > 0) {
		const afterBlock = afterList.join('\n\n');
		result = result ? `${result}\n\n${afterBlock}` : afterBlock;
	}

	return result;
}
