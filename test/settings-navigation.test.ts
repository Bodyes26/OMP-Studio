import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseInlineCodeReference } from '../src/lib/agent/markdownReferences.ts';
import { resolveSettingsSection, searchSections, SETTINGS_SECTIONS } from '../src/lib/settings/navigation.ts';

describe('navigazione delle Impostazioni', () => {
	it('i nomi storici portano alla pagina che ha preso la funzione', () => {
		assert.equal(resolveSettingsSection('models', 'free'), 'free');
		assert.equal(resolveSettingsSection('models', 'catalog'), 'roles');
		assert.equal(resolveSettingsSection('usage'), 'stats');
		assert.equal(resolveSettingsSection('companion'), 'general');
		assert.equal(resolveSettingsSection('accessibility'), 'appearance');
		assert.equal(resolveSettingsSection('toString'), null);
		const old = parseInlineCodeReference('Impostazioni → Accessibilità');
		assert.ok(old?.kind === 'settings' && old.section === 'appearance');
	});

	it('ogni «Mostrami» gia\' pubblicato apre una pagina esistente', () => {
		for (const file of ['CHANGELOG.md', 'CHANGELOG.en.md']) {
			const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
			for (const [, section, tab] of text.matchAll(/<!--\s*mostra:\s*settings\/([a-zA-Z]+)(?:\/([a-zA-Z]+))?\s*-->/g)) {
				assert.ok(resolveSettingsSection(section, tab), `${file}: ${section}`);
			}
		}
	});

	it('la ricerca ignora accenti e maiuscole e preferisce il nome', () => {
		const entries = [
			{ id: 'stats' as const, label: 'Statistiche', keywords: 'attività costo chat' },
			{ id: 'chat' as const, label: 'Chat', keywords: 'larghezza' }
		];
		assert.deepEqual(searchSections('ATTIVITA', entries), ['stats']);
		assert.deepEqual(searchSections('chat', entries), ['chat', 'stats']);
		assert.deepEqual(searchSections('chat costo', entries), ['stats']);
		assert.deepEqual(searchSections('  ', entries), []);
		assert.equal(new Set(SETTINGS_SECTIONS).size, 21);
	});
});
