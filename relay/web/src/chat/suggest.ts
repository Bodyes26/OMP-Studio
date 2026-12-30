/**
 * Logica pura per l'autocompletamento di comandi slash e skill nel composer della PWA.
 * Portata da Studio (src/lib/agent/suggestItems.ts), senza dipendenze dalla GUI.
 */

import { rankCommands } from '../../../../src/lib/agent/suggestItems.ts';
import type { RemoteSlashCommand } from '../../../src/protocol.ts';

export interface CommandSuggestionItem {
	kind: 'cmd';
	command: RemoteSlashCommand;
	isSkill: boolean;
	hits: number[];
}

/**
 * Calcola gli indici dei caratteri corrispondenti alla query nel nome del comando.
 */
function findHits(name: string, query: string): number[] {
	if (!query) return [];
	const lowerName = name.toLowerCase();
	const lowerQuery = query.toLowerCase();
	const idx = lowerName.indexOf(lowerQuery);
	if (idx === -1) return [];
	const hits: number[] = [];
	for (let i = 0; i < lowerQuery.length; i++) {
		hits.push(idx + i);
	}
	return hits;
}

/**
 * Filtra e ordina i comandi e le skill che corrispondono alla query.
 * L'ordine e' quello di Studio (CMP-090), con gli usi contati dal computer.
 */
export function commandSuggestions(commands: RemoteSlashCommand[], rawQuery: string): CommandSuggestionItem[] {
	let clean = rawQuery.trim();
	if (clean.startsWith('/')) {
		clean = clean.slice(1);
	}
	const cleanLower = clean.toLowerCase();
	const isSkillPrefix = cleanLower.startsWith('skill:');
	const isTypingSkillKeyword = !isSkillPrefix && 'skill:'.startsWith(cleanLower) && cleanLower.length >= 2;
	const search = isSkillPrefix ? clean.slice(6) : clean;
	const lower = search.toLowerCase();

	const matches = commands.filter((c) => {
		if (!cleanLower) return true;
		const nameLower = c.name.toLowerCase();
		if (isSkillPrefix) {
			return c.kind === 'skill' && (!lower || nameLower.includes(lower));
		}
		if (c.kind === 'skill' && isTypingSkillKeyword) {
			return true;
		}
		return nameLower.includes(lower);
	});

	return rankCommands(matches, clean, (c) => ({
		names: c.kind === 'skill' ? [c.name, `skill:${c.name}`] : [c.name],
		isSkill: c.kind === 'skill',
		uses: c.uses ?? 0
	})).map((command): CommandSuggestionItem => ({
		kind: 'cmd',
		command,
		isSkill: command.kind === 'skill',
		hits: findHits(command.name, search)
	}));
}
