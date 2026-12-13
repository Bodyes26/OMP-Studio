/**
 * Modello puro delle pill della barra dei rami (RAM-001, RAM-005, RAM-017).
 *
 * Una pill e' un ramo, non una corsia: la corsia (worktree o copia principale)
 * e' solo la sua collocazione. Il modulo non conosce Svelte ne' Tauri, cosi'
 * gli smoke test possono fissare le regole del working set senza montare la UI.
 */
import type { BranchInfo, BranchOverview } from '#lib/git/api.ts';
import type { AgentState, LaneStatus } from '#lib/types/lanes.ts';

export type PillKind = 'branch' | 'lab' | 'detached';
export type PillPlacement = 'primary' | 'worktree' | 'none';

/** Parte di `LaneRecord` che serve a collocare un ramo. */
export interface PillLaneInput {
	laneId: string;
	title: string;
	branch: string | null;
	kind: 'git' | 'lab';
	status: LaneStatus;
	workspacePath: string | null;
	agentState: AgentState;
	recoveryState?: 'registered' | 'recovered' | 'cleanup_pending';
	adopted?: boolean;
	createdAt?: number | null;
	labPrototypeId?: string | null;
}

export interface PeerBranchInput {
	branch: string;
	machineId: string;
	machineName: string;
	online: boolean;
	/** Corsia che materializza il ramo sulla copia peer, quando la si conosce. */
	projectId?: string | null;
	laneId?: string | null;
	/** Vero quando il ramo esiste solo sull'altra copia (`OnlyPeer`). */
	onlyPeer?: boolean;
}

export interface BranchPrefInput {
	pinned?: boolean;
	pinOrder?: number;
	lastUsedAt?: number | null;
}

export interface PillMachine {
	machineId: string;
	machineName: string;
	online: boolean;
	laneId: string | null;
	projectId: string | null;
}

export interface BranchPillInput {
	overview: BranchOverview | null;
	lanes: readonly PillLaneInput[];
	activeLaneId: string | null;
	branchPrefs?: Readonly<Record<string, BranchPrefInput>>;
	peers?: readonly PeerBranchInput[];
	/** Rami sporchi secondo lo stato Git gia' letto dalla finestra. */
	dirtyBranches?: readonly string[];
	now?: number;
	/** Cap morbido dei rami opzionali (recenti/tuoi), non dell'insieme visibile. */
	softCap?: number;
}

export interface BranchPill {
	key: string;
	name: string;
	/** Etichetta mostrata: il nome del ramo, il titolo Lab o `HEAD`. */
	label: string;
	branch: string | null;
	kind: PillKind;
	detached: boolean;
	laneId: string | null;
	title: string;
	placement: PillPlacement;
	isPrimary: boolean;
	isActive: boolean;
	isPinned: boolean;
	pinOrder: number;
	isDefault: boolean;
	merged: boolean;
	dirty: boolean;
	conflict: boolean;
	reviewReady: boolean;
	agentState: AgentState;
	ahead: number;
	behind: number;
	upstream: string | null;
	upstreamGone: boolean;
	authorEmail: string | null;
	committerDate: number;
	isMine: boolean;
	isRecent: boolean;
	hasWorktree: boolean;
	peerOnly: boolean;
	peers: PillMachine[];
	lane: PillLaneInput | null;
}

export interface BranchPills {
	primary: BranchPill | null;
	detached: BranchPill | null;
	visible: BranchPill[];
	/** Rami dietro «+N»: i Lab restano sempre visibili e non si contano qui. */
	hiddenCount: number;
	visibleBranchCount: number;
	totalBranchCount: number;
	all: BranchPill[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 14;
const MINE_DAYS = 90;
export const DEFAULT_PILL_SOFT_CAP = 12;

function normalizedEmail(value: string | null | undefined): string | null {
	const email = value?.trim().toLowerCase();
	return email || null;
}

function withinDays(timestamp: number | null | undefined, days: number, now: number): boolean {
	if (!timestamp || !Number.isFinite(timestamp)) return false;
	const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
	return now - ms <= days * DAY_MS;
}

function machineOf(peer: PeerBranchInput): PillMachine {
	return {
		machineId: peer.machineId,
		machineName: peer.machineName,
		online: peer.online,
		laneId: peer.laneId ?? null,
		projectId: peer.projectId ?? null
	};
}

/**
 * Fonde rami Git, corsie materializzate, preferenze e copie peer in pill.
 *
 * Regole (modello 09 §4, §6.1, §7):
 * - identita' = nome del ramo; `laneId` resta solo la collocazione;
 * - il ramo in HEAD della copia principale e' la prima pill, con badge
 *   «copia principale», e non si chiama mai «Principale» (RAM-003);
 * - un ramo con worktree o con agente/terminale vivo, sporco, in revisione o
 *   in conflitto resta sempre visibile; recenti e «tuoi» riempiono il cap
 *   morbido; il resto finisce dietro «+N» (RAM-005);
 * - HEAD staccato e rami solo-peer sono pill esplicite (RAM-003, RAM-017).
 */
export function buildBranchPills(input: BranchPillInput): BranchPills {
	const now = input.now ?? Date.now();
	const overview = input.overview;
	const prefs = input.branchPrefs ?? {};
	const opened = input.lanes.filter(
		(lane) => lane.status !== 'archived' && lane.status !== 'closed'
	);
	const mainLane = opened.find((lane) => lane.laneId === 'main') ?? null;
	const worktreeByBranch = new Map<string, PillLaneInput>();
	for (const lane of opened) {
		if (lane.kind !== 'git' || lane.laneId === 'main' || !lane.branch) continue;
		worktreeByBranch.set(lane.branch, lane);
	}
	const dirty = new Set(input.dirtyBranches ?? []);
	const peerByBranch = new Map<string, PeerBranchInput[]>();
	const peerOrder: string[] = [];
	for (const peer of input.peers ?? []) {
		if (!peer.branch) continue;
		const list = peerByBranch.get(peer.branch);
		if (list) {
			if (!list.some((entry) => entry.machineId === peer.machineId)) list.push(peer);
		} else {
			peerByBranch.set(peer.branch, [peer]);
			peerOrder.push(peer.branch);
		}
	}

	const primaryBranch = overview?.primaryBranch ?? null;
	const primaryDetached = overview?.primaryDetached === true;
	const userEmail = normalizedEmail(overview?.userEmail ?? null);
	const localNames = new Set<string>();
	const pills: BranchPill[] = [];

	function pillFromBranch(info: BranchInfo): BranchPill {
		const name = info.name;
		const lane = worktreeByBranch.get(name) ?? null;
		const isPrimary = !primaryDetached && name === primaryBranch;
		const placement: PillPlacement = isPrimary
			? 'primary'
			: lane || info.worktreePath
				? 'worktree'
				: 'none';
		const pref = prefs[name] ?? {};
		const peers = (peerByBranch.get(name) ?? []).map(machineOf);
		const author = normalizedEmail(info.authorEmail);
		const machineLane =
			lane ?? (isPrimary && mainLane ? mainLane : null);
		const activeLaneId = input.activeLaneId;
		return {
			key: `branch:${name}`,
			name,
			label: name,
			branch: name,
			kind: 'branch',
			detached: false,
			laneId: machineLane?.laneId ?? (isPrimary ? (mainLane?.laneId ?? 'main') : null),
			title: machineLane?.title ?? name,
			placement,
			isPrimary,
			isActive:
				(isPrimary && activeLaneId === 'main') ||
				(Boolean(activeLaneId) && machineLane?.laneId === activeLaneId),
			isPinned: pref.pinned === true,
			pinOrder: pref.pinOrder ?? Number.MAX_SAFE_INTEGER,
			isDefault: info.isDefault,
			merged: info.mergedIntoBase,
			dirty: dirty.has(name),
			conflict: machineLane?.status === 'conflict',
			reviewReady:
				machineLane?.status === 'review_ready' || machineLane?.status === 'integrating',
			agentState: machineLane?.agentState ?? 'unknown',
			ahead: info.ahead ?? 0,
			behind: info.behind ?? 0,
			upstream: info.upstream,
			upstreamGone: info.upstreamGone,
			authorEmail: info.authorEmail,
			committerDate: info.committerDate,
			isMine: Boolean(userEmail && author === userEmail),
			isRecent:
				withinDays(info.committerDate, RECENT_DAYS, now) ||
				withinDays(pref.lastUsedAt, RECENT_DAYS, now),
			hasWorktree: placement === 'worktree',
			peerOnly: false,
			peers,
			lane: machineLane
		};
	}

	if (overview && !overview.unborn) {
		for (const info of overview.branches) {
			localNames.add(info.name);
			pills.push(pillFromBranch(info));
		}
	}

	if (
		overview?.primaryBranch &&
		!primaryDetached &&
		!pills.some((pill) => pill.isPrimary)
	) {
		// Repository appena inizializzato (unborn) o principale non ancora
		// elencata: la prima pill resta il ramo della copia principale (RAM-003).
		const name = overview.primaryBranch;
		pills.push({
			...emptyPill(name, now),
			kind: 'branch',
			placement: 'primary',
			isPrimary: true,
			isDefault: overview.defaultBranch === name,
			laneId: 'main',
			title: mainLane?.title ?? name,
			isActive: input.activeLaneId === 'main',
			agentState: mainLane?.agentState ?? 'unknown',
			dirty: dirty.has(name),
			isPinned: prefs[name]?.pinned === true,
			pinOrder: prefs[name]?.pinOrder ?? Number.MAX_SAFE_INTEGER,
			peers: (peerByBranch.get(name) ?? []).map(machineOf),
			lane: mainLane
		});
	}

	// Una corsia con worktree il cui ramo non compare (ancora) nell'overview
	// non deve sparire: la barra mostrerebbe una cartella senza pill.
	for (const [name, lane] of worktreeByBranch) {
		if (localNames.has(name)) continue;
		localNames.add(name);
		pills.push({
			...emptyPill(name, now),
			title: lane.title,
			kind: 'branch',
			laneId: lane.laneId,
			placement: 'worktree',
			hasWorktree: true,
			isActive: lane.laneId === input.activeLaneId,
			conflict: lane.status === 'conflict',
			reviewReady: lane.status === 'review_ready' || lane.status === 'integrating',
			agentState: lane.agentState,
			isPinned: prefs[name]?.pinned === true,
			pinOrder: prefs[name]?.pinOrder ?? Number.MAX_SAFE_INTEGER,
			peers: (peerByBranch.get(name) ?? []).map(machineOf),
			lane
		});
	}

	// Rami che esistono solo su un'altra copia: visibili col glifo macchina,
	// mai creati in silenzio qui (RAM-017).
	for (const name of peerOrder) {
		if (localNames.has(name)) continue;
		localNames.add(name);
		const peers = peerByBranch.get(name) ?? [];
		pills.push({
			...emptyPill(name, now),
			kind: 'branch',
			placement: 'none',
			peerOnly: true,
			isRecent: true,
			isPinned: prefs[name]?.pinned === true,
			peers: peers.map(machineOf),
			lane: null
		});
	}

	// Le corsie Lab restano pill separate: non sono rami e non entrano nel +N.
	const labPills: BranchPill[] = [];
	for (const lane of opened) {
		if (lane.kind !== 'lab') continue;
		labPills.push({
			...emptyPill(lane.title, now),
			key: `lab:${lane.laneId}`,
			label: lane.title,
			branch: null,
			kind: 'lab',
			laneId: lane.laneId,
			title: lane.title,
			placement: 'none',
			isActive: lane.laneId === input.activeLaneId,
			conflict: lane.status === 'conflict',
			reviewReady: lane.status === 'review_ready' || lane.status === 'integrating',
			agentState: lane.agentState,
			isRecent: true,
			lane
		});
	}

	let detachedPill: BranchPill | null = null;
	if (primaryDetached) {
		detachedPill = {
			...emptyPill('HEAD', now),
			key: 'detached:head',
			label: 'HEAD',
			branch: null,
			kind: 'detached',
			detached: true,
			laneId: mainLane?.laneId ?? 'main',
			title: mainLane?.title ?? 'HEAD',
			placement: 'primary',
			isPrimary: true,
			isActive: input.activeLaneId === 'main',
			agentState: mainLane?.agentState ?? 'unknown',
			dirty: dirty.has('HEAD'),
			lane: mainLane
		};
	}

	const primaryPill =
		pills.find((pill) => pill.isPrimary) ?? detachedPill ?? null;
	const branchPills = pills.filter((pill) => pill !== primaryPill);

	const alwaysVisible = (pill: BranchPill): boolean =>
		pill.isActive ||
		pill.isPinned ||
		pill.hasWorktree ||
		pill.agentState === 'working' ||
		pill.agentState === 'attention' ||
		pill.dirty ||
		pill.reviewReady ||
		pill.conflict ||
		pill.peers.length > 0 ||
		pill.peerOnly;

	const optional = branchPills
		.filter(
			(pill) => !alwaysVisible(pill) && (pill.isRecent || pill.isMine)
		)
		.sort(
			(a, b) =>
				a.pinOrder - b.pinOrder ||
				b.committerDate - a.committerDate ||
				a.name.localeCompare(b.name)
		);
	const softCap = input.softCap ?? DEFAULT_PILL_SOFT_CAP;
	const optionalVisible = optional.slice(0, Math.max(0, softCap));

	const pinned = branchPills
		.filter((pill) => pill.isPinned)
		.sort((a, b) => a.pinOrder - b.pinOrder || a.name.localeCompare(b.name));
	const active = branchPills.filter((pill) => pill.isActive && !pill.isPinned);
	const worktrees = branchPills.filter(
		(pill) => pill.hasWorktree && !pill.isPinned && !pill.isActive
	);
	// Sporchi, agenti al lavoro, conflitti e rami con una collocazione peer:
	// sempre visibili anche senza pin o worktree (RAM-005 §7.1).
	const liveOverlays = branchPills.filter(
		(pill) =>
			alwaysVisible(pill) &&
			!pill.isPinned &&
			!pill.isActive &&
			!pill.hasWorktree &&
			!pill.peerOnly
	);
	const peerOnly = branchPills.filter(
		(pill) => pill.peerOnly && !pill.isPinned && !pill.isActive
	);
	const visibleSet = new Set<string>(
		[primaryPill, ...pinned, ...active, ...worktrees, ...liveOverlays, ...optionalVisible, ...peerOnly]
			.filter((pill): pill is BranchPill => pill !== null)
			.map((pill) => pill.key)
	);
	const orderedVisible = [
		...(primaryPill ? [primaryPill] : []),
		...pinned,
		...active,
		...worktrees,
		...liveOverlays,
		...optionalVisible,
		...peerOnly,
		...labPills
	];

	const all = [primaryPill, ...branchPills, ...labPills].filter(
		(pill): pill is BranchPill => pill !== null
	);
	const visibleBranchPills = all.filter(
		(pill) => pill.kind !== 'lab' && visibleSet.has(pill.key)
	);
	const totalBranchPills = all.filter((pill) => pill.kind !== 'lab');
	return {
		primary: primaryPill,
		detached: detachedPill,
		visible: orderedVisible,
		hiddenCount: Math.max(0, totalBranchPills.length - visibleBranchPills.length),
		visibleBranchCount: visibleBranchPills.length,
		totalBranchCount: totalBranchPills.length,
		all
	};
}

function emptyPill(name: string, now: number): BranchPill {
	return {
		key: `branch:${name}`,
		name,
		label: name,
		branch: name,
		kind: 'branch',
		detached: false,
		laneId: null,
		title: name,
		placement: 'none',
		isPrimary: false,
		isActive: false,
		isPinned: false,
		pinOrder: Number.MAX_SAFE_INTEGER,
		isDefault: false,
		merged: false,
		dirty: false,
		conflict: false,
		reviewReady: false,
		agentState: 'unknown',
		ahead: 0,
		behind: 0,
		upstream: null,
		upstreamGone: false,
		authorEmail: null,
		committerDate: 0,
		isMine: false,
		isRecent: false,
		hasWorktree: false,
		peerOnly: false,
		peers: [],
		lane: null
	};
}
