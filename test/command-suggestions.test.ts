/** CMP-090: la palette `/` mette prima cio' che si usa di piu'. */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { commandSuggestions } from '../src/lib/agent/suggestItems.ts';
import type { AvailableCommand } from '../src/lib/agent/wire.ts';
import { commandUses, replaceCommandUses } from '../src/lib/usage/commandUses.ts';
import { trackSlash } from '../src/lib/usage/track.ts';

const commands: AvailableCommand[] = [
	{ name: 'new', aliases: ['clear'], source: 'studio' },
	{ name: 'computer', source: 'builtin' },
	{ name: 'renew', source: 'builtin' },
	{ name: 'compute-stats', source: 'builtin' },
	{ name: 'pubblicazione-progetto', aliases: ['skill:pubblicazione-progetto'], source: 'skill' }
];
const names = (query: string) =>
	commandSuggestions(commands, query, commandUses).map((item) => item.kind === 'cmd' ? item.command.name : '');

describe('Ordine dei comandi', () => {
	beforeEach(() => replaceCommandUses([]));

	it('/pu propone la skill usata ogni giorno prima di /computer', () => {
		replaceCommandUses([{ detail: '/skill:pubblicazione-progetto', count: 30 }]);
		assert.deepEqual(names('pu'), ['pubblicazione-progetto', 'computer', 'compute-stats']);
		assert.equal(names('')[0], 'pubblicazione-progetto');
	});

	it('senza usi viene prima chi comincia con le lettere scritte, poi il catalogo', () => {
		assert.deepEqual(names('pu'), ['pubblicazione-progetto', 'computer', 'compute-stats']);
		assert.deepEqual(names(''), commands.map((command) => command.name));
	});

	it('gli usi battono il prefisso, il nome intero batte gli usi', () => {
		replaceCommandUses([{ detail: '/computer', count: 2 }, { detail: '/renew', count: 9 }]);
		assert.equal(names('pu')[0], 'computer');
		assert.deepEqual(names('new'), ['new', 'renew']);
	});

	it('un invio conta subito, e un alias vale per il suo comando', () => {
		trackSlash('/compute-stats ora');
		assert.equal(names('comp')[0], 'compute-stats');
		trackSlash('/clear');
		assert.equal(commandUses(commands[0]), 1);
	});
});
