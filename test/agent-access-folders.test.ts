import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { listAgentProjectFolders, openAgentProjectFolder } from '../src/lib/agentAccess/folders.ts';
import { AgentAccessFailure } from '../src/lib/agentAccess/protocol.ts';
import type { ProjectCommandDeps, ProjectFolderEntry } from '../src/lib/remote/projectCommands.ts';

const ROOT = '/r';
const dir = (name: string): ProjectFolderEntry => ({ name, isDir: true });
const file = (name: string): ProjectFolderEntry => ({ name, isDir: false });

/** Radice di prova: un repository, un contenitore con repository, worktree e cartelle qualsiasi. */
const TREE: Record<string, ProjectFolderEntry[]> = {
	'/r': [dir('app'), dir('Flowe'), dir('wt'), dir('.hidden')],
	'/r/app': [dir('.git'), dir('pkg')],
	'/r/app/pkg': [dir('.git')],
	'/r/Flowe': [dir('flowe-os'), dir('flowe-os-wt'), dir('docs'), dir('node_modules'), file('README.md')],
	'/r/Flowe/flowe-os': [dir('.git'), dir('src')],
	'/r/Flowe/flowe-os-wt': [file('.git'), dir('src')],
	'/r/Flowe/docs': [file('index.md')],
	'/r/Flowe/node_modules': [dir('.git')],
	'/r/wt': [file('.git')]
};

function deps(overrides: Partial<ProjectCommandDeps> = {}) {
	const opened: string[] = [];
	const canonicalized: Array<[string, string]> = [];
	const value: ProjectCommandDeps = {
		getProjectRoot: () => ROOT,
		getOpenProjects: () => [],
		isGithubAuthenticated: () => false,
		readDir: async (path) => {
			const entries = TREE[path];
			if (!entries) throw new Error(`ENOENT ${path}`);
			return entries;
		},
		detectGithubRemotes: async () => [],
		openProject: (path) => {
			opened.push(path);
			return `id:${path}`;
		},
		createProject: async () => {
			throw new Error('not used');
		},
		canonicalizeChildDir: (root, candidate) => {
			canonicalized.push([root, candidate]);
			return `${root}/${candidate}`;
		},
		isWin: false,
		...overrides
	};
	return { value, opened, canonicalized };
}

describe('accesso agenti: cartelle dei progetti', () => {
	it('elenca i repository dentro un contenitore, non worktree, cartelle qualsiasi o figli di un repository', async () => {
		const { value } = deps();
		const listing = await listAgentProjectFolders(value);
		assert.equal(listing.root, ROOT);
		assert.deepEqual(
			listing.folders.map((folder) => folder.folder),
			['app', 'Flowe', 'Flowe/flowe-os', 'wt']
		);
		const nested = listing.folders.find((folder) => folder.folder === 'Flowe/flowe-os');
		assert.deepEqual([nested?.name, nested?.path, nested?.git], ['flowe-os', '/r/Flowe/flowe-os', true]);
	});

	it('apre il repository annidato con il controllo sul percorso reale, un livello per volta, senza primo piano deciso qui', async () => {
		const { value, opened, canonicalized } = deps();
		const result = await openAgentProjectFolder(value, 'Flowe/flowe-os');
		assert.deepEqual(canonicalized, [[ROOT, 'Flowe'], ['/r/Flowe', 'flowe-os']]);
		assert.deepEqual(opened, ['/r/Flowe/flowe-os']);
		assert.equal(result.projectId, 'id:/r/Flowe/flowe-os');
	});

	it('riusa un progetto gia\' aperto sullo stesso percorso', async () => {
		const { value, opened } = deps({ getOpenProjects: () => [{ id: 'p-lume', canonicalProjectPath: '/r/Flowe/flowe-os' }] });
		assert.equal((await openAgentProjectFolder(value, 'Flowe/flowe-os')).projectId, 'p-lume');
		assert.deepEqual(opened, []);
	});

	it('rifiuta cartelle non elencate (risalite, worktree, sottocartelle di un repository) senza aprire nulla', async () => {
		const { value, opened } = deps();
		for (const folder of ['../etc', 'Flowe/../../etc', 'Flowe/flowe-os-wt', 'Flowe/docs', 'app/pkg', '/r/app', 'Flowe/flowe-os/src']) {
			await assert.rejects(openAgentProjectFolder(value, folder), (error) => error instanceof AgentAccessFailure && error.code === 'not_found', folder);
		}
		assert.deepEqual(opened, []);
	});

	it('un link che porta fuori dal contenitore e\' rifiutato dal controllo reale', async () => {
		const { value, opened } = deps({
			canonicalizeChildDir: (root, candidate) => {
				if (candidate === 'flowe-os') throw new Error('The folder must sit directly under the projects root.');
				return `${root}/${candidate}`;
			}
		});
		await assert.rejects(openAgentProjectFolder(value, 'Flowe/flowe-os'), (error) => error instanceof AgentAccessFailure && error.code === 'rejected');
		assert.deepEqual(opened, []);
	});

	it('senza radice dei progetti non elenca e non apre nulla', async () => {
		const { value } = deps({ getProjectRoot: () => null });
		assert.deepEqual(await listAgentProjectFolders(value), { root: null, folders: [], truncated: false });
		await assert.rejects(openAgentProjectFolder(value, 'app'), (error) => error instanceof AgentAccessFailure && error.code === 'not_found');
	});

	it('cerca .git prima di applicare il tetto e dichiara quando il tetto taglia', async () => {
		const readDir = (tree: Record<string, ProjectFolderEntry[]>) => async (path: string) => {
			const entries = tree[path];
			if (!entries) throw new Error(`ENOENT ${path}`);
			return entries;
		};

		// Un repository dopo 60 cartelle qualsiasi: il vecchio taglio a 50 fatte
		// prima del controllo `.git` lo perdeva, senza dirlo.
		const late: Record<string, ProjectFolderEntry[]> = {
			'/r': [dir('Big')],
			'/r/Big': [...Array.from({ length: 60 }, (_, index) => dir(`plain-${index}`)), dir('target')],
			'/r/Big/target': [dir('.git')]
		};
		const found = await listAgentProjectFolders(deps({ readDir: readDir(late) }).value);
		assert.deepEqual(found.folders.map((folder) => folder.folder), ['Big', 'Big/target']);
		assert.equal(found.truncated, false);

		// 51 repository: il primo in piu' resta fuori, e l'elenco lo dice.
		const many: Record<string, ProjectFolderEntry[]> = { '/r': [dir('Many')] };
		many['/r/Many'] = Array.from({ length: 51 }, (_, index) => dir(`repo-${index}`));
		for (let index = 0; index < 51; index += 1) many[`/r/Many/repo-${index}`] = [dir('.git')];
		const capped = await listAgentProjectFolders(deps({ readDir: readDir(many) }).value);
		assert.equal(capped.folders.filter((folder) => folder.git).length, 50);
		assert.equal(capped.truncated, true);
	});
});
