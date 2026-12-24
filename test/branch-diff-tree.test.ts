import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	baseName,
	buildBranchTree,
	buildDirStatusMap,
	hasBranchComparison,
	normalizeSubpath,
	remapRepoPaths,
} from '../src/lib/git/branchDiffTree.ts';
import type { BranchDiffFile, DiffFileStatus } from '../src/lib/git/api.ts';

function file(
	path: string,
	status: DiffFileStatus,
	extra: Partial<BranchDiffFile> = {}
): BranchDiffFile {
	return {
		path,
		oldPath: null,
		status,
		additions: 1,
		deletions: 0,
		binary: false,
		committed: true,
		working: false,
		outside: false,
		...extra
	};
}

describe('Sottopercorso del progetto: stati git riportati sui percorsi dell albero', () => {
	it('normalizza lo slash finale e i separatori Windows', () => {
		assert.equal(normalizeSubpath('app'), 'app');
		assert.equal(normalizeSubpath('app/'), 'app');
		assert.equal(normalizeSubpath('/app/'), 'app');
		assert.equal(normalizeSubpath('app\\ui\\'), 'app/ui');
		assert.equal(normalizeSubpath(''), '');
		assert.equal(normalizeSubpath(null), '');
	});

	it('toglie il prefisso e scarta le voci fuori dal progetto', () => {
		const statuses = {
			'app/src/a.ts': 'M',
			'app/README.md': 'A',
			'other/x.ts': 'M',
			'app/': 'M'
		};
		assert.deepEqual(remapRepoPaths(statuses, 'app'), {
			'src/a.ts': 'M',
			'README.md': 'A',
			'': 'M'
		});
	});

	it('non tocca le chiavi quando il progetto e la radice del repository', () => {
		const statuses = { 'src/a.ts': 'M', 'b.ts': 'U' };
		assert.deepEqual(remapRepoPaths(statuses, ''), statuses);
		assert.deepEqual(remapRepoPaths(statuses, '/'), statuses);
	});

	it('accetta il percorso del progetto con maiuscole diverse da git', () => {
		const statuses = { 'App/Src/a.ts': 'M', 'Other/x.ts': 'A' };
		assert.deepEqual(remapRepoPaths(statuses, 'app'), { 'Src/a.ts': 'M' });
	});
});

describe('Roll-up delle cartelle (una mappa per cambio di stato)', () => {
	it('aggrega le modifiche su ogni antenato', () => {
		const map = buildDirStatusMap({
			'src/components/A.svelte': 'M',
			'src/lib/b.ts': 'M'
		});
		assert.equal(map.get('src'), 'M');
		assert.equal(map.get('src/components'), 'M');
		assert.equal(map.get('src/lib'), 'M');
	});

	it('una modifica vince sui non tracciati', () => {
		const map = buildDirStatusMap({
			'src/deep/a.ts': 'U',
			'src/b.ts': 'M'
		});
		assert.equal(map.get('src'), 'M');
		assert.equal(map.get('src/deep'), 'U');
	});

	it('una cartella non tracciata intera colora la cartella stessa e i suoi antenati', () => {
		const map = buildDirStatusMap({ 'src/nuova/': 'U' });
		assert.equal(map.get('src'), 'U');
		assert.equal(map.get('src/nuova'), 'U');
		assert.equal(map.has('src/nuova/'), false);
	});

	it('riduce i codici a M o U e include la radice nel roll-up', () => {
		const map = buildDirStatusMap({ 'a/b.ts': 'D', 'a/c.ts': 'U', '': 'M' });
		assert.equal(map.get('a'), 'M');
		assert.equal(map.get(''), 'M');
		assert.deepEqual([...map.keys()], ['a', '']);
		assert.equal(buildDirStatusMap({}).size, 0);
		assert.equal(buildDirStatusMap({ 'src/a.ts': 'U' }).get(''), 'U');
	});
});

describe('Albero delle modifiche del ramo', () => {
	it('raggruppa per cartella, mette prima le cartelle e somma le righe', () => {
		const files = [
			file('src/lib/b.ts', 'M', { additions: 4, deletions: 2 }),
			file('src/a.ts', 'A', { additions: 10, deletions: 0 }),
			file('README.md', 'M', { additions: 1, deletions: 1 })
		];
		const root = buildBranchTree(files);
		assert.equal(root.fileCount, 3);
		assert.equal(root.additions, 15);
		assert.equal(root.deletions, 3);
		assert.deepEqual(
			root.children.map((child) => `${child.kind}:${child.name}`),
			['dir:src', 'file:README.md']
		);
		const src = root.children[0];
		assert.ok(src?.kind === 'dir');
		assert.equal(src.fileCount, 2);
		assert.equal(src.status, 'M');
		assert.deepEqual(
			src.children.map((child) => `${child.kind}:${child.name}`),
			['dir:lib', 'file:a.ts']
		);
		const lib = src.children[0];
		assert.ok(lib?.kind === 'dir');
		assert.equal(lib.path, 'src/lib');
		assert.equal(lib.status, 'M');
	});

	it('tiene i file eliminati, i rinominati con il vecchio nome e scarta gli esterni', () => {
		const root = buildBranchTree([
			file('gone.ts', 'D', { additions: 0, deletions: 7, committed: true, working: false }),
			file('nuovo.ts', 'R', { oldPath: 'vecchio.ts', committed: true }),
			file('fuori/sub.ts', 'M', { outside: true })
		]);
		assert.equal(root.fileCount, 2);
		const [deleted, renamed] = root.children;
		assert.ok(deleted.kind === 'file' && renamed.kind === 'file');
		assert.equal(deleted.status, 'D');
		assert.equal(deleted.deletions, 7);
		assert.equal(renamed.oldPath, 'vecchio.ts');
		assert.ok(renamed.oldPath);
		assert.equal(baseName(renamed.oldPath), 'vecchio.ts');
		assert.equal(root.additions, 1);
	});

	it('distingue commit del ramo e lavoro nella cartella e conserva il binario', () => {
		const root = buildBranchTree([
			file('a.ts', 'M', { committed: true, working: true }),
			file('img.png', 'A', { binary: true, additions: 0, deletions: 0, working: true })
		]);
		const byName = new Map(root.children.map((child) => [child.name, child]));
		const a = byName.get('a.ts');
		const img = byName.get('img.png');
		assert.ok(a?.kind === 'file' && img?.kind === 'file');
		assert.equal(a.committed, true);
		assert.equal(a.working, true);
		assert.equal(img.binary, true);
		assert.equal(root.fileCount, 2);
	});

	it('normalizza percorsi doppi e albero vuoto', () => {
		const root = buildBranchTree([
			file('src/a.ts', 'M'),
			file('src/a.ts', 'M', { additions: 99 })
		]);
		assert.equal(root.fileCount, 1);
		assert.equal(root.additions, 1);
		const empty = buildBranchTree([]);
		assert.equal(empty.fileCount, 0);
		assert.deepEqual(empty.children, []);
	});
});

describe('Confronto del ramo con la base', () => {
	it('esiste solo con una base diversa dal ramo', () => {
		assert.equal(hasBranchComparison('feature/x', 'main'), true);
		assert.equal(hasBranchComparison('main', 'main'), false);
		assert.equal(hasBranchComparison('main', ' origin/main '), true);
		assert.equal(hasBranchComparison(' feature/x ', 'main'), true);
	});

	it('non esiste senza base o con nomi vuoti', () => {
		assert.equal(hasBranchComparison('feature/x', null), false);
		assert.equal(hasBranchComparison('feature/x', ''), false);
		assert.equal(hasBranchComparison('', 'main'), false);
		assert.equal(hasBranchComparison(null, 'main'), false);
		assert.equal(hasBranchComparison('  ', '  '), false);
	});
});
