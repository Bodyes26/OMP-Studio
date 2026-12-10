/**
 * Istantanea delle schede per il primo fotogramma (PF-A1).
 *
 * Il requisito di `setup.md` vieta di mostrare il setup su uno stato vuoto
 * transitorio: la barra deve nascere con le schede dell'ultimo avvio e
 * riconciliarsi con `settings.json` appena risponde. Qui si prova il formato
 * salvato: ordine, progetto attivo, tetto delle schede e istantanee illeggibili.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	parseTabsSnapshot,
	serializeTabsSnapshot,
	TABS_SNAPSHOT_KEY,
	TABS_SNAPSHOT_MAX,
	type TabsSnapshot
} from '../src/lib/stores/tabsSnapshot.ts';

test('l istantanea conserva ordine e progetto attivo', () => {
	const projects = [{ id: 'b' }, { id: 'a' }, { id: 'c' }];
	const raw = serializeTabsSnapshot('a', projects);
	const parsed = parseTabsSnapshot<{ id: string }>(raw);
	assert.ok(parsed);
	assert.equal(parsed.version, 1);
	assert.equal(parsed.activeId, 'a');
	assert.deepEqual(parsed.projects.map((project) => project.id), ['b', 'a', 'c']);
	assert.equal(TABS_SNAPSHOT_KEY, 'studio.tabs.snapshot.v1');
});

test('senza progetto attivo salvato l istantanea resta senza attivo', () => {
	const parsed = parseTabsSnapshot<{ id: string }>(serializeTabsSnapshot(null, [{ id: 'x' }]));
	assert.ok(parsed);
	assert.equal(parsed.activeId, null);
});

test('un istantanea illeggibile o di un altra versione non si usa', () => {
	assert.equal(parseTabsSnapshot(null), null);
	assert.equal(parseTabsSnapshot('non json'), null);
	assert.equal(parseTabsSnapshot(JSON.stringify({ version: 2, projects: [] })), null);
	assert.equal(parseTabsSnapshot(JSON.stringify({ version: 1, projects: 'nope' })), null);
});

test('il tetto delle schede salvate e quello dichiarato', () => {
	const projects = Array.from({ length: TABS_SNAPSHOT_MAX + 5 }, (_, index) => ({ id: `${index}` }));
	const parsed = parseTabsSnapshot<{ id: string }>(serializeTabsSnapshot(null, projects));
	assert.ok(parsed);
	assert.equal(parsed.projects.length, TABS_SNAPSHOT_MAX);
});

test('un istantanea di una versione futura non entra nella forma corrente', () => {
	const raw = JSON.stringify({ version: 1, activeId: 42, projects: [] }) satisfies string;
	const parsed = parseTabsSnapshot<{ id: string }>(raw);
	assert.ok(parsed);
	assert.equal(parsed.activeId, null, 'un attivo non testuale viene scartato');
	const shaped: TabsSnapshot<{ id: string }> = parsed;
	assert.deepEqual(shaped.projects, []);
});
