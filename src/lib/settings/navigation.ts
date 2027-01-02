// Mappa delle Impostazioni: voci, gruppi, rimandi e nomi storici.
// Modulo puro: lo usano il modal, i riferimenti in chat e «Mostrami» delle novita'.

export const SETTINGS_GROUPS = [
	{ id: 'models', sections: ['roles', 'providers', 'free'] },
	{ id: 'interface', sections: ['general', 'appearance', 'notifications', 'capture'] },
	{ id: 'work', sections: ['chat', 'assistant', 'commands', 'suggestions', 'tasks'] },
	{ id: 'projects', sections: ['workspace', 'projectBar', 'github'] },
	{ id: 'connections', sections: ['devices', 'agentAccess', 'updates'] },
	{ id: 'activity', sections: ['backgroundJobs', 'stats', 'doctor'] }
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]['id'];
export type SettingsSection = (typeof SETTINGS_GROUPS)[number]['sections'][number];

export const SETTINGS_SECTIONS: readonly SettingsSection[] = SETTINGS_GROUPS.flatMap((group) => [...group.sections]);

/** «Vedi anche» in fondo alla pagina. */
export const RELATED_SECTIONS: Record<SettingsSection, readonly SettingsSection[]> = {
	roles: ['providers', 'free'],
	providers: ['roles', 'free'],
	free: ['roles', 'providers'],
	general: ['appearance', 'notifications', 'updates'],
	appearance: ['general', 'chat', 'workspace'],
	notifications: ['devices', 'general'],
	capture: ['general', 'commands'],
	chat: ['assistant', 'commands', 'suggestions'],
	assistant: ['roles', 'tasks', 'chat'],
	commands: ['chat', 'suggestions'],
	suggestions: ['chat', 'commands', 'assistant'],
	tasks: ['assistant', 'roles', 'projectBar'],
	workspace: ['appearance', 'projectBar'],
	projectBar: ['tasks', 'workspace'],
	github: ['projectBar', 'devices'],
	devices: ['agentAccess', 'updates'],
	agentAccess: ['devices', 'doctor'],
	updates: ['devices', 'doctor'],
	backgroundJobs: ['doctor', 'tasks'],
	stats: ['roles', 'providers'],
	doctor: ['backgroundJobs', 'updates']
};

/**
 * Nomi di sezioni che non esistono piu'. Restano nelle novita' gia' pubblicate e
 * nelle risposte salvate degli agenti: devono portare dove la funzione vive ora.
 */
const MOVED_SECTIONS: Record<string, SettingsSection> = {
	models: 'roles',
	usage: 'stats',
	companion: 'general',
	accessibility: 'appearance'
};

/** Sezione da aprire per un nome attuale o storico; `null` se sconosciuto. */
export function resolveSettingsSection(name: string | null | undefined, tab?: string | null): SettingsSection | null {
	if (!name) return null;
	if (name === 'models' && (tab === 'providers' || tab === 'free')) return tab;
	if ((SETTINGS_SECTIONS as readonly string[]).includes(name)) return name as SettingsSection;
	return Object.hasOwn(MOVED_SECTIONS, name) ? MOVED_SECTIONS[name] : null;
}

/** Minuscole senza accenti: «attivita» trova «Attività». */
export function normalizeSearch(text: string): string {
	return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim();
}

/** Voci che contengono tutte le parole cercate, prima quelle con il nome che inizia cosi'. */
export function searchSections(
	query: string,
	entries: readonly { id: SettingsSection; label: string; keywords: string }[]
): SettingsSection[] {
	const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	return entries
		.map((entry) => ({ id: entry.id, label: normalizeSearch(entry.label), all: normalizeSearch(`${entry.label} ${entry.keywords}`) }))
		.filter((entry) => words.every((word) => entry.all.includes(word)))
		.sort((a, b) => Number(b.label.startsWith(words[0])) - Number(a.label.startsWith(words[0])))
		.map((entry) => entry.id);
}
