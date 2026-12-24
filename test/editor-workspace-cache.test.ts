import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	editorMachineAuthority,
	editorModelKey,
	isStatBatchUnsupportedError,
	planFreshness,
	selectStaleFiles,
	pickEviction
} from '../src/lib/editor/workspaceCachePolicy.ts';
import {
	getDirtyEditorPaths,
	getDirtyFilesForProject,
	registerEditorDirty,
	unregisterProjectDirty
} from '../src/lib/editor/editorActivity.svelte.ts';

type Stamp = { exists: boolean; modified: number; size: number };

describe('Cache di workspace: freschezza e tetto (PERF-020)', () => {
	const now = 100_000;
	const stamp = (modified: number, size = 10): Stamp => ({ exists: true, modified, size });

	it('salta i file con impronta invariata e rilegge solo i cambiati', () => {
		const stamps: Record<string, Stamp> = {
			'a.ts': stamp(1000),
			'b.ts': stamp(2000, 12),
			'c.ts': stamp(3000)
		};
		const stale = selectStaleFiles(
			[
				{ key: 'a.ts', stamp: stamp(1000) },
				{ key: 'b.ts', stamp: stamp(2000, 10) },
				{ key: 'c.ts', stamp: stamp(2500) }
			],
			stamps,
			now
		);
		assert.deepEqual(stale, ['b.ts', 'c.ts']);
	});

	it('rilegge stampa sconosciuta, file mancante e modifica troppo recente', () => {
		const recent = now - 500;
		const stamps: Record<string, Stamp> = {
			'nuovo.ts': stamp(1000),
			'sparito.ts': { exists: false, modified: 0, size: 0 },
			'recente.ts': stamp(recent)
		};
		const stale = selectStaleFiles(
			[
				{ key: 'nuovo.ts', stamp: null },
				{ key: 'sparito.ts', stamp: stamp(1000) },
				{ key: 'recente.ts', stamp: stamp(recent) }
			],
			stamps,
			now
		);
		assert.deepEqual(stale, ['nuovo.ts', 'sparito.ts', 'recente.ts']);
	});

	it('lo stesso percorso su macchine diverse ha modelli Monaco distinti', () => {
		assert.notEqual(
			editorModelKey('mac-a', '/repos/proj/file.ts'),
			editorModelKey('mac-b', '/repos/proj/file.ts')
		);
		assert.equal(
			editorModelKey('mac-a', '/repos/proj/file.ts'),
			editorModelKey('mac-a', '/repos/proj/file.ts')
		);
		assert.equal(editorMachineAuthority('local'), null);
		assert.equal(editorMachineAuthority('mac-b'), 'mac-b');
	});

	it('disattiva la stat batch solo per comando sconosciuto o non instradabile', () => {
		assert.equal(isStatBatchUnsupportedError('Unknown remote command: file_stat_many'), true);
		assert.equal(isStatBatchUnsupportedError(new Error('Command file_stat_many not found')), true);
		assert.equal(
			isStatBatchUnsupportedError({ name: 'BackendRouteError', reason: 'incompatible_version' }),
			true
		);
		assert.equal(
			isStatBatchUnsupportedError({ name: 'BackendRouteError', reason: 'machine_unreachable' }),
			false
		);
		assert.equal(isStatBatchUnsupportedError(new Error('link_not_responding: timeout')), false);
		assert.equal(isStatBatchUnsupportedError(new Error('connection reset by peer')), false);
	});

	it('il registro dei file sporchi distingue la macchina', () => {
		const root = `/tmp/perf020-dirty-${process.pid}-${Date.now()}`;
		try {
			registerEditorDirty(root, 'a.ts', true, 'local');
			registerEditorDirty(root, 'a.ts', true, 'remote-1');
			registerEditorDirty(root, 'a.ts', false, 'remote-1');
			assert.deepEqual(getDirtyFilesForProject(root, 'local'), ['a.ts']);
			assert.deepEqual(getDirtyFilesForProject(root, 'remote-1'), []);
			assert.ok(getDirtyEditorPaths().includes(root));
		} finally {
			registerEditorDirty(root, 'a.ts', false, 'local');
			unregisterProjectDirty(root, 'remote-1');
		}
	});

	it('senza stat batch (macchina con versione precedente, R-MI-10) verifica tutti i file', () => {
		const entries = [
			{ key: 'a.ts', stamp: stamp(1000) },
			{ key: 'b.ts', stamp: stamp(2000) }
		];
		assert.deepEqual(planFreshness(entries, null, now), ['a.ts', 'b.ts']);
		const stamps: Record<string, Stamp> = {
			'a.ts': stamp(1000),
			'b.ts': stamp(2000)
		};
		assert.deepEqual(planFreshness(entries, stamps, now), []);
	});

	it('non espelle buffer sporchi o salvataggi in corso', () => {
		const entries = [
			{ key: 'a', lastUsed: 1, evictable: true },
			{ key: 'b', lastUsed: 2, evictable: false },
			{ key: 'c', lastUsed: 3, evictable: true }
		];
		assert.equal(pickEviction(entries), 'a');
		assert.equal(pickEviction(entries, 'a'), 'c');
		assert.equal(pickEviction([{ key: 'b', lastUsed: 2, evictable: false }]), null);
	});
});
