/**
 * PERF-029: il pannello Git di un progetto su un'altra macchina si apre con
 * una sola richiesta (`git_panel_read`), e una parte fallita non nasconde le
 * altre. Una gemella vecchia non annuncia la capacita' e resta sul percorso
 * di prima.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readGitPanel, type GitPanelReadResult, type BranchOverview } from '../src/lib/git/api.ts';
import { branchDiffStore } from '../src/lib/git/branchDiff.svelte.ts';
import { supportsGitPanelRead, updateLinkedMachines } from '../src/lib/backend/ipc.ts';

const globals = globalThis as unknown as { window?: unknown };
let previousWindow: unknown;

afterEach(() => {
	globals.window = previousWindow;
});

function fakeWindow(reply: GitPanelReadResult) {
	const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
	previousWindow = globals.window;
	globals.window = {
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent() {},
		setTimeout,
		clearTimeout,
		__TAURI_INTERNALS__: {
			transformCallback: () => 1,
			invoke: async (cmd: string, args: Record<string, unknown>) => {
				calls.push({ cmd, args });
				if (cmd === 'link_invoke') return reply;
				return 1;
			}
		}
	};
	return calls;
}

function panelResult(): GitPanelReadResult {
	return {
		overview: {
			ok: true,
			value: {
				repoRoot: '/progetti/uno',
				projectSubpath: '',
				primaryCheckoutPath: '/progetti/uno',
				primaryBranch: 'main',
				primaryDetached: false,
				unborn: false,
				defaultBranch: 'main',
				remotes: [],
				userEmail: null,
				operation: null,
				branches: [],
				remoteBranches: []
			}
		},
		operationState: { ok: false, error: { code: 'git', message: 'non in corso' } },
		state: { ok: false, error: 'stato non leggibile' },
		diff: { ok: true, value: null },
		lastCommit: { ok: true, value: null },
		recentCommits: { ok: true, value: [] }
	};
}

describe('Lettura unica del pannello Git (PERF-029)', () => {
	it('il montaggio del pannello remoto fa una sola invoke', async () => {
		updateLinkedMachines([
			{ id: 'pc', online: true, compatible: true, capabilities: ['git-panel-read/1', 'state-delta/1'] }
		]);
		assert.equal(supportsGitPanelRead('pc'), true);
		const calls = fakeWindow(panelResult());
		const result = await readGitPanel('pc', '/progetti/uno');
		assert.equal(calls.length, 1, 'una sola riga di collegamento');
		assert.equal(calls[0].cmd, 'link_invoke');
		assert.equal(calls[0].args.command, 'git_panel_read');
		assert.equal(calls[0].args.machine, 'pc');
		assert.deepEqual(calls[0].args.args, { projectPath: '/progetti/uno', limit: 10 });
		// Le parti arrivano tutte, comprese quelle fallite.
		assert.equal(result.overview.ok, true);
		assert.equal(result.operationState.ok, false);
		assert.equal(result.state.ok, false);
		assert.equal(result.diff.ok, true);
	});

	it('una gemella vecchia non annuncia la capacita e resta sulle letture singole', () => {
		updateLinkedMachines([{ id: 'vecchia', online: true, compatible: true, capabilities: ['git-state/1'] }]);
		assert.equal(supportsGitPanelRead('vecchia'), false);
		assert.equal(supportsGitPanelRead('local'), true);
	});

	it('l albero riusa l overview letta dal pannello invece di chiederla di nuovo', async () => {
		const path = `/progetti/condiviso-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const calls = fakeWindow(panelResult());
		const overview: BranchOverview = {
			repoRoot: path,
			projectSubpath: 'sotto',
			primaryCheckoutPath: path,
			primaryBranch: 'main',
			primaryDetached: false,
			unborn: false,
			defaultBranch: 'main',
			remotes: [],
			userEmail: null,
			operation: null,
			branches: [],
			remoteBranches: []
		};
		const adopted = branchDiffStore.adoptOverview(path, 'pc', Promise.resolve(overview));
		const fromTree = await branchDiffStore.ensureOverview(path, 'pc');
		assert.equal(fromTree, overview, 'FileTree riceve la stessa overview del pannello');
		await adopted;
		assert.equal(calls.length, 0, 'nessuna seconda lettura di git_branches_overview');
	});
});
