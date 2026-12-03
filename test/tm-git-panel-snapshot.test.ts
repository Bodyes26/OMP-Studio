/**
 * TM-6 (D-TM4): l'ultimo dato noto del pannello Git vale per macchina e
 * progetto. Una chiave sbagliata mostrerebbe lo stato di un'altra copia, o lo
 * perderebbe al cambio di separatore fra Windows e macOS.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
	clearGitPanelSnapshots,
	gitPanelCacheKey,
	readGitPanelSnapshot,
	writeGitPanelSnapshot
} from '../src/lib/components/gitPanelSnapshot.ts';

const snapshot = {
	branch: 'main',
	branches: [{ name: 'main', current: true }],
	workingFiles: [{ path: 'src/a.ts', status: 'M', insertions: 2, deletions: 1 }],
	lastCommit: null,
	commits: [],
	notRepo: false
};

describe('Cache dello stato Git per progetto e macchina (TM-6)', () => {
	beforeEach(() => clearGitPanelSnapshots());

	it('rilegge l ultimo dato noto per la stessa macchina e lo stesso progetto', () => {
		const key = gitPanelCacheKey('mac-1', '/Users/m/progetto');
		writeGitPanelSnapshot(key, snapshot);
		assert.deepEqual(readGitPanelSnapshot(key)?.workingFiles, snapshot.workingFiles);
	});

	it('distingue le copie dello stesso percorso su macchine diverse', () => {
		writeGitPanelSnapshot(gitPanelCacheKey('mac-1', '/progetto'), { ...snapshot, branch: 'uno' });
		writeGitPanelSnapshot(gitPanelCacheKey('pc-2', '/progetto'), { ...snapshot, branch: 'due' });
		assert.equal(readGitPanelSnapshot(gitPanelCacheKey('mac-1', '/progetto'))?.branch, 'uno');
		assert.equal(readGitPanelSnapshot(gitPanelCacheKey('pc-2', '/progetto'))?.branch, 'due');
	});

	it('tratta lo stesso percorso con separatori e cassa diversi come una voce', () => {
		const win = gitPanelCacheKey('pc-2', 'C:\\Source\\Sito\\');
		const other = gitPanelCacheKey('pc-2', 'c:/source/sito');
		writeGitPanelSnapshot(win, snapshot);
		assert.equal(win, other);
		assert.equal(readGitPanelSnapshot(other)?.branch, 'main');
	});
});
