/**
 * Quante volte e' stato usato ogni comando, per ordinare la palette `/`
 * (CMP-090). La mappa non e' reattiva di proposito: un aggiornamento arrivato
 * a palette aperta non deve spostare la voce che si sta per scegliere.
 */
let counts = new Map<string, number>();

/** `/skill:nome` e `/nome` sono la stessa voce: la palette mostra solo il nome. */
function keyOf(name: string): string {
	return name.toLowerCase().replace(/^\//, '').replace(/^skill:/, '');
}

export function noteCommandUse(name: string, count = 1): void {
	const key = keyOf(name);
	counts.set(key, (counts.get(key) ?? 0) + count);
}

export function replaceCommandUses(entries: Iterable<{ detail: string; count: number }>): void {
	counts = new Map();
	for (const { detail, count } of entries) noteCommandUse(detail, count);
}

/** Usi del comando, scritto col suo nome o con un alias. */
export function commandUses(command: { name: string; aliases?: string[] }): number {
	let total = 0;
	for (const key of new Set([command.name, ...(command.aliases ?? [])].map(keyOf))) total += counts.get(key) ?? 0;
	return total;
}
