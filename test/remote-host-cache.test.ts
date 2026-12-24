/**
 * PERF-020 / R-MI-11: la cache degli specchi host non deve perdere le macchine
 * ancora abbinate solo perche' spente al salvataggio, ne' conservare le revocate.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeCachedHosts } from '../src/lib/stores/remoteHostCache.ts';
import type { DesktopHostSnapshot } from '../src/lib/backend/host.ts';

function host(projectRoot: string): DesktopHostSnapshot {
	return {
		version: 1,
		platform: 'macos',
		projectRoot,
		projects: [],
		lanes: [],
		tasks: [],
		sessions: [],
		laneStates: [],
		state: {} as DesktopHostSnapshot['state'],
		linkDecisions: [],
		openItems: [],
		executionClaims: [],
		executionChoices: []
	};
}

describe('mergeCachedHosts', () => {
	it('conserva la tessera di un peer abbinato e spento', () => {
		const live = host('/live');
		const cached = host('/cache');
		const merged = mergeCachedHosts({}, { 'pc-1': cached }, ['pc-1']);
		assert.equal(merged['pc-1'], cached);
	});

	it('preferisce il riepilogo live e non lascia peer revocati', () => {
		const live = host('/live');
		const cached = host('/cache');
		const merged = mergeCachedHosts(
			{ 'pc-1': live },
			{ 'pc-1': cached, 'pc-vecchio': host('/old') },
			['pc-1']
		);
		assert.deepEqual(Object.keys(merged), ['pc-1']);
		assert.equal(merged['pc-1'], live);
	});

	it('uno snapshot ridotto non sostituisce lo specchio pieno in cache', () => {
		const cached = host('/cache');
		const reduced = { ...host('/ridotto'), reduced: true as const };
		const merged = mergeCachedHosts({ 'pc-1': reduced }, { 'pc-1': cached }, ['pc-1']);
		assert.equal(merged['pc-1'], cached);
	});

	it('un peer abbinato senza cache ne live non crea voci', () => {
		assert.deepEqual(mergeCachedHosts({}, { 'pc-1': host('/cache') }, ['pc-2']), {});
	});
});
