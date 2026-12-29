/**
 * Pill dei rami: working set (RAM-005), copia principale (RAM-003), HEAD
 * staccato, rami solo-peer (RAM-017) e conteggio del «+N».
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBranchPills, peerLaneBranches, type PillLaneInput } from '../src/lib/lanes/branchPills.ts';
import type { BranchInfo, BranchOverview } from '../src/lib/git/api.ts';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function branch(name: string, overrides: Partial<BranchInfo> = {}): BranchInfo {
	return {
		name,
		tip: `${name}-tip`,
		committerDate: Math.floor((NOW - 200 * DAY) / 1000),
		authorEmail: 'altro@example.com',
		subject: name,
		upstream: null,
		upstreamGone: false,
		ahead: 0,
		behind: 0,
		worktreePath: null,
		isPrimary: false,
		lockedReason: null,
		prunableReason: null,
		studio: {
			laneId: null,
			managed: false,
			adopted: false,
			baseCommit: null,
			targetBranch: null,
			integratedCommit: null
		},
		baseRef: 'main',
		baseSource: 'default',
		mergedIntoBase: false,
		isDefault: false,
		...overrides
	};
}

function overview(branches: BranchInfo[], overrides: Partial<BranchOverview> = {}): BranchOverview {
	return {
		repoRoot: '/repos/app',
		projectSubpath: '',
		primaryCheckoutPath: '/repos/app',
		primaryBranch: 'main',
		primaryDetached: false,
		unborn: false,
		defaultBranch: 'main',
		remotes: [],
		userEmail: 'tizio@example.com',
		operation: null,
		branches,
		remoteBranches: [],
		...overrides
	};
}

function lane(id: string, branchName: string | null, overrides: Partial<PillLaneInput> = {}): PillLaneInput {
	return {
		laneId: id,
		title: branchName ?? id,
		branch: branchName,
		kind: 'git',
		status: 'active',
		workspacePath: `/repos/.omp-wt-${id}`,
		agentState: 'idle',
		...overrides
	};
}

describe('pill dei rami', () => {
	it('con Lab attivo e HEAD non in elenco la copia peer non duplica la principale', () => {
		const pills = buildBranchPills({
			overview: overview([], { unborn: true }),
			lanes: [lane('lab-1', null, { kind: 'lab' })],
			activeLaneId: 'lab-1',
			peers: [{ branch: 'main', machineId: 'mac', machineName: 'Mac', online: true }]
		});
		assert.deepEqual(pills.visible.map(p => [p.laneId, p.isActive]), [
			['main', false], ['lab-1', true]
		]);
		assert.equal(pills.primary?.peers[0]?.machineId, 'mac');
	});
	it('segue il checkout dell’agente senza assegnare la sua chat ai rami solo creati', () => {
		const lanes = [
			lane('main', 'main', { workspacePath: '/repos/app', agentState: 'working' }),
			lane('wt-2', 'delegato', { agentState: 'attention' })
		];
		for (const head of ['main', 'feature']) {
			const pills = buildBranchPills({
				overview: overview(['main', 'feature', 'delegato'].map((name) =>
					branch(name, { isPrimary: name === head, isDefault: name === 'main' })
				), { primaryBranch: head }),
				activeLaneId: 'main', lanes, now: NOW
			});
			assert.equal(pills.primary?.name, head);
			assert.equal(pills.primary?.laneId, 'main');
			assert.equal(pills.primary?.agentState, 'working');
			assert.deepEqual(pills.all.filter((p) => p.isActive).map((p) => p.name), [head]);
			const idle = pills.all.find((p) => p.name === (head === 'main' ? 'feature' : 'main'));
			assert.equal(idle?.laneId, null);
			assert.equal(idle?.agentState, 'unknown');
			const delegated = pills.all.find((p) => p.name === 'delegato');
			assert.equal(delegated?.laneId, 'wt-2');
			assert.equal(delegated?.agentState, 'attention');
		}
	});

	it('la prima pill e\' il ramo della copia principale, non «Principale»', () => {
		const pills = buildBranchPills({
			overview: overview([
				branch('develop', { isPrimary: true }),
				branch('main', { isDefault: true })
			], { primaryBranch: 'develop' }),
			lanes: [lane('main', 'develop', { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			now: NOW
		});

		assert.equal(pills.primary?.label, 'develop');
		assert.equal(pills.primary?.placement, 'primary');
		assert.equal(pills.visible[0]?.label, 'develop');
		assert.notEqual(pills.primary?.label, 'Principale');
	});

	it('recenti, tuoi, attivi, sporchi e con agente restano visibili; gli altri vanno dietro +N', () => {
		const branches = [
			branch('main', { isDefault: true }),
			branch('fissa'),
			branch('attiva'),
			branch('agente'),
			branch('sporca'),
			branch('recente', { committerDate: Math.floor((NOW - DAY) / 1000) }),
			branch('mia', {
				authorEmail: 'tizio@example.com',
				committerDate: Math.floor((NOW - 10 * DAY) / 1000)
			}),
			branch('vecchia'),
			branch('altro-vecchio')
		];
		const pills = buildBranchPills({
			overview: overview(branches),
			lanes: [
				lane('main', 'main', { workspacePath: '/repos/app' }),
				lane('wt-attiva', 'attiva'),
				lane('wt-agente', 'agente', { agentState: 'working' })
			],
			activeLaneId: 'wt-attiva',
			branchPrefs: { fissa: { pinned: true, pinOrder: 1, lastUsedAt: null } },
			dirtyBranches: ['sporca'],
			now: NOW,
			softCap: 2
		});

		const names = pills.visible.map((pill) => pill.name);
		for (const expected of ['main', 'fissa', 'attiva', 'agente', 'sporca', 'recente', 'mia']) {
			assert.ok(names.includes(expected), `${expected} deve restare nella barra`);
		}
		assert.equal(pills.hiddenCount, 2);
		assert.equal(pills.totalBranchCount, branches.length);
		assert.equal(pills.visibleBranchCount, branches.length - 2);
	});

	it('con centinaia di rami vecchi la barra mostra solo la principale e conta il resto', () => {
		const branches = [branch('main', { isDefault: true })];
		for (let index = 0; index < 19; index++) branches.push(branch(`vecchio-${index}`));
		const pills = buildBranchPills({
			overview: overview(branches),
			lanes: [lane('main', 'main', { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			now: NOW
		});

		assert.equal(pills.visible.length, 1);
		assert.equal(pills.visible[0]?.name, 'main');
		assert.equal(pills.hiddenCount, 19);
	});

	it('repo senza commit: la prima pill e\' comunque il ramo della copia principale', () => {
		const pills = buildBranchPills({
			overview: overview([], {
				unborn: true,
				primaryBranch: 'main',
				defaultBranch: 'main'
			}),
			lanes: [lane('main', null, { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			now: NOW
		});

		assert.equal(pills.primary?.name, 'main');
		assert.equal(pills.primary?.placement, 'primary');
		assert.equal(pills.primary?.isActive, true);
		assert.equal(pills.visible[0]?.name, 'main');
	});

	it('la principale e\' attiva anche senza il record della corsia', () => {
		const pills = buildBranchPills({
			overview: overview([branch('main', { isDefault: true })]),
			lanes: [],
			activeLaneId: 'main',
			now: NOW
		});

		assert.equal(pills.primary?.isActive, true);
	});

	it('HEAD staccato e\' una pill esplicita, senza badge di copia principale', () => {
		const pills = buildBranchPills({
			overview: overview([branch('main')], {
				primaryBranch: null,
				primaryDetached: true
			}),
			lanes: [lane('main', null, { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			now: NOW
		});

		assert.equal(pills.primary?.detached, true);
		assert.equal(pills.primary?.label, 'HEAD');
		assert.equal(pills.detached?.kind, 'detached');
		assert.equal(pills.visible[0]?.detached, true);
	});

	it('un ramo solo su un\'altra macchina e\' una pill peer-only, mai creata in silenzio', () => {
		const pills = buildBranchPills({
			overview: overview([branch('main', { isDefault: true })]),
			lanes: [lane('main', 'main', { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			peers: [
				{
					branch: 'fix/solo-mac',
					machineId: 'mac-1',
					machineName: 'Mac di Tizio',
					online: true
				},
				{
					branch: 'mai-aperto',
					machineId: 'mac-1',
					machineName: 'Mac di Tizio',
					online: true,
					onlyPeer: true
				}
			],
			now: NOW
		});

		const peer = pills.all.find((pill) => pill.name === 'fix/solo-mac');
		assert.ok(peer);
		assert.equal(peer.peerOnly, true);
		assert.equal(peer.placement, 'none');
		assert.deepEqual(peer.peers.map((entry) => entry.machineName), ['Mac di Tizio']);
		assert.ok(pills.visible.some((pill) => pill.name === 'fix/solo-mac'));
		// Non in uso nemmeno di la': solo nell'elenco completo (RAM-005).
		assert.ok(pills.all.some((pill) => pill.name === 'mai-aperto'));
		assert.ok(!pills.visible.some((pill) => pill.name === 'mai-aperto'));
	});

	it('un ramo chiuso o archiviato sull\'altra macchina non compare nella barra di questa', () => {
		const copy = { machineId: 'mac-1', machineName: 'Mac', online: true, projectId: 'mac-1::p' };
		const pills = buildBranchPills({
			overview: overview([branch('main', { isDefault: true })]),
			lanes: [lane('main', 'main')],
			activeLaneId: 'main',
			peers: peerLaneBranches(copy, [
				lane('main', 'main'),
				lane('wt-14', 'ramo-2', { status: 'closed' }),
				lane('wt-16', 'ramo-4', { status: 'archived' }),
				lane('wt-17', 'ramo-vivo')
			]),
			now: NOW
		});

		assert.deepEqual(pills.all.map((pill) => pill.name), ['main', 'ramo-vivo']);
		assert.equal(pills.all[1].peers[0].laneId, 'wt-17');
	});

	it('un ramo chiuso nella barra non torna per recente o worktree finche\' non lo si riapre', () => {
		const pills = buildBranchPills({
			overview: overview([
				branch('main', { isDefault: true }),
				branch('recente', { committerDate: Math.floor((NOW - DAY) / 1000) }),
				branch('con-worktree', {
					worktreePath: '/repos/.omp-wt-chiuso',
					committerDate: Math.floor((NOW - DAY) / 1000)
				})
			]),
			lanes: [
				lane('main', 'main', { workspacePath: '/repos/app' }),
				lane('wt-chiuso', 'con-worktree', {
					status: 'closed',
					workspacePath: '/repos/.omp-wt-chiuso'
				})
			],
			activeLaneId: 'main',
			dismissedBranches: ['recente'],
			now: NOW,
			softCap: 4
		});

		const names = pills.visible.map((pill) => pill.name);
		assert.ok(!names.includes('recente'), 'il ramo nascosto non torna per recente');
		assert.ok(!names.includes('con-worktree'), 'il worktree chiuso non torna in barra');
		assert.equal(pills.hiddenCount, 2);
		assert.ok(pills.all.some((pill) => pill.name === 'recente' && pill.dismissed));
		assert.ok(pills.all.some((pill) => pill.name === 'con-worktree' && pill.dismissed));
	});

	it('il pin esplicito riporta in barra un ramo chiuso', () => {
		const pills = buildBranchPills({
			overview: overview([
				branch('main', { isDefault: true }),
				branch('recente', { committerDate: Math.floor((NOW - DAY) / 1000) })
			]),
			lanes: [lane('main', 'main', { workspacePath: '/repos/app' })],
			activeLaneId: 'main',
			branchPrefs: { recente: { pinned: true, pinOrder: 1, lastUsedAt: null } },
			dismissedBranches: ['recente'],
			now: NOW
		});

		assert.ok(pills.visible.some((pill) => pill.name === 'recente'));
		assert.equal(pills.hiddenCount, 0);
	});

	it('il cap morbido limita solo i rami opzionali, non pin, worktree o laboratorio', () => {
		const branches = [
			branch('main', { isDefault: true }),
			branch('recente-1', { committerDate: Math.floor((NOW - DAY) / 1000) }),
			branch('recente-2', { committerDate: Math.floor((NOW - 2 * DAY) / 1000) }),
			branch('recente-3', { committerDate: Math.floor((NOW - 3 * DAY) / 1000) })
		];
		const pills = buildBranchPills({
			overview: overview(branches),
			lanes: [
				lane('main', 'main', { workspacePath: '/repos/app' }),
				lane('lab-1', null, { kind: 'lab', title: 'Prototipo', workspacePath: '/lab/1' })
			],
			activeLaneId: 'main',
			now: NOW,
			softCap: 2
		});

		assert.equal(pills.hiddenCount, 1);
		assert.ok(pills.visible.some((pill) => pill.kind === 'lab' && pill.title === 'Prototipo'));
	});
});
