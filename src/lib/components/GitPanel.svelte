<script module lang="ts">
	/** Dati dell'ultima lettura del pannello per macchina+percorso: al cambio
	 * di corsia il componente rimonta e mostra subito quello che sapeva, poi
	 * rilegge in sottofondo (PERF-020). Le dimensioni restano piccole. */
	interface CachedPanel {
		overview: import('#lib/git/api.ts').BranchOverview | null;
		operationState: import('#lib/git/api.ts').OperationState | null;
		diff: import('#lib/git/api.ts').BranchDiff | null;
		pr: import('#lib/git/api.ts').PrInfo | null;
		capability: import('#lib/git/api.ts').PrCapability | null;
		lastCommit: import('./git/types.ts').CommitInfo | null;
		commits: import('./git/types.ts').CommitInfo[];
		fallbackStatuses: Record<string, string> | null;
		fallbackNumstat: Record<string, { insertions: number | null; deletions: number | null }> | null;
		notGit: boolean;
		readError: import('./git/errorText.ts').UiError | null;
		prKey: string;
		prLoaded: boolean;
		prError: string | null;
	}

	const PANEL_CACHE_LIMIT = 8;
	const panelCache = new Map<string, CachedPanel>();

	function readPanelCache(key: string): CachedPanel | null {
		const hit = panelCache.get(key);
		if (!hit) return null;
		panelCache.delete(key);
		panelCache.set(key, hit);
		return hit;
	}

	function writePanelCache(key: string, entry: CachedPanel): void {
		panelCache.delete(key);
		panelCache.set(key, entry);
		while (panelCache.size > PANEL_CACHE_LIMIT) {
			const oldest = panelCache.keys().next().value;
			if (oldest === undefined) break;
			panelCache.delete(oldest);
		}
	}
</script>

<script lang="ts">
	/**
	 * Colonna Git centrata sul ramo attivo (RAM-009..015, DESIGN §Colonna sinistra).
	 *
	 * Una sola azione primaria contestuale; le secondarie nel menu. Sotto: commit
	 * semplice, confronto ramo/base, scheda PR e storia. I dati vengono dallo
	 * stato unico del repository (`gitStateStore`), dall'overview dei rami
	 * (`git_branches_overview`) e dalle PR (poll 60 s mentre il pannello e'
	 * visibile). Ogni mutazione invalida lo stato e lo rilegge.
	 */
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { LOCAL_MACHINE, supportsGitPanelRead } from '#lib/backend/ipc.ts';
	import { perfLegacy } from '#lib/perfLegacy.ts';
	import { pathKey } from '#lib/utils/paths.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import { IconChevronDown, IconClose, IconMore, IconRefresh } from '#lib/icons.ts';
	import { Lingering, ROW_EXIT_MS } from '#lib/agent/motionState.svelte.ts';
	import GitStatusMark from '#lib/ui/GitStatusMark.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import PendingRestoreNotice from './PendingRestoreNotice.svelte';
	import IgnoredFilesWarning from './IgnoredFilesWarning.svelte';
	import BranchHeader from './git/BranchHeader.svelte';
	import BranchChangesView from './git/BranchChangesView.svelte';
	import ActionsMonitor from './git/ActionsMonitor.svelte';
	import { gitBaseName, gitDirName, hasBranchComparison, type BranchDiffOpenOptions } from '#lib/git/branchDiffTree.ts';
	import { observeBranchHead, quickPullReason, quickPushReason } from '#lib/git/observedBranch.ts';
	import OperationBanner from './git/OperationBanner.svelte';
	import CommitBox from './git/CommitBox.svelte';
	import type { CommitFileRow, CommitInfo } from './git/types.ts';
	import PrCard from './git/PrCard.svelte';
	import PullChoiceDialog from './git/PullChoiceDialog.svelte';
	import CreatePrDialog from './git/CreatePrDialog.svelte';
	import MergeDialog from './git/MergeDialog.svelte';
	import { primaryAction, prMergeBlock, type PrimaryKind } from './git/primaryAction.ts';
	import { reasonText, uiError, type UiError } from './git/errorText.ts';
	import { operationLabel } from '#lib/git/operationLabel.ts';
	import GitActivity from './git/GitActivity.svelte';
	import { gitWorkFor, type GitWorkKey } from '#lib/stores/gitWork.svelte.ts';
	import { chatReveal, trayFold } from '#lib/agent/motion.ts';
	import {
		gitApiFor,
		isGitOpError,
		readGitPanel,
		type BranchDeleteResult,
		type BranchDiff,
		type BranchOverview,
		type GitOperation,
		type GitOpError,
		type MergeMode,
		type OperationState,
		type PrCapability,
		type PrInfo,
		type PullStrategy
	} from '#lib/git/api.ts';
	import { notifyGitStatusRefresh } from '#lib/stores/gitDiff.svelte.ts';
	import { pendingRestore } from '#lib/stores/pendingRestore.svelte.ts';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { gitStateStore, gitStateSignature, type GitStatusRefreshDetail } from '#lib/stores/gitState.svelte.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import { branchDiffStore } from '#lib/git/branchDiff.svelte.ts';
	import { ActionsPollGate } from '#lib/stores/actionsPollGate.ts';
	import { createGitSafetyPoller } from '#lib/stores/gitPoll.ts';
	import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
	import { confirmDeleteBranchAfterMerge } from '#lib/git/afterMerge.ts';
	import { deleteBranchFlow } from '#lib/git/branchDelete.ts';
	import { ignoredFilesFromError } from '#lib/lanes/laneCleanup.ts';

	let {
		projectPath,
		onOpenWorkingDiff,
		onOpenCommitDiff,
		onOpenBranchDiff,
		openCommitHash = null,
		openCommitNonce = null,
		history
	}: {
		openCommitHash?: string | null;
		/** Cambia a ogni richiesta di fuoco, anche sullo stesso hash. */
		openCommitNonce?: number | null;
		projectPath: string;
		onOpenWorkingDiff?: (path: string) => void;
		onOpenCommitDiff?: (path: string, hash: string, short: string) => void;
		/** Diff rispetto alla base del ramo, dal confronto nella colonna. */
		onOpenBranchDiff?: (path: string, options?: BranchDiffOpenOptions) => void;
		/** Storico unificato fornito dalla superficie: riceve i commit recenti. */
		history?: Snippet<[CommitInfo[]]>;
	} = $props();

	const backend = useProjectBackend();
	const { invoke } = backend;
	// La macchina viene dal contesto del progetto (ProjectScope), mai dal
	// percorso: due copie sullo stesso percorso vivono su macchine diverse.
	const api = gitApiFor(backend.machine);
	const prGate = new ActionsPollGate(60_000);
	// La colonna rimonta a ogni cartella: il percorso si fissa qui, perche' un
	// comando che finisce dopo il cambio di progetto deve restare sul suo.
	const repoPath = untrack(() => projectPath);
	const panelCacheId = `${backend.machine}\u0000${repoPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`;
	const cachedPanel = readPanelCache(panelCacheId);
	/** Comando in corso ed esito: sopravvivono al cambio di progetto (RAM-028). */
	const work = gitWorkFor(panelCacheId);

	let panelEl = $state<HTMLDivElement | null>(null);
	let overview = $state<BranchOverview | null>(cachedPanel?.overview ?? null);
	let operationState = $state<OperationState | null>(cachedPanel?.operationState ?? null);
	let diff = $state<BranchDiff | null>(cachedPanel?.diff ?? null);
	let pr = $state<PrInfo | null>(cachedPanel?.pr ?? null);
	let capability = $state<PrCapability | null>(cachedPanel?.capability ?? null);
	let lastCommit = $state<CommitInfo | null>(cachedPanel?.lastCommit ?? null);
	let commits = $state<CommitInfo[]>(cachedPanel?.commits ?? []);
	let fallbackStatuses = $state<Record<string, string> | null>(cachedPanel?.fallbackStatuses ?? null);
	let fallbackNumstat = $state<Record<string, { insertions: number | null; deletions: number | null }> | null>(
		cachedPanel?.fallbackNumstat ?? null
	);

	let loading = $state(!cachedPanel);
	let refreshing = $state(false);
	let notGit = $state(cachedPanel?.notGit ?? false);
	let readError = $state<UiError | null>(cachedPanel?.readError ?? null);

	let prLoading = $state(false);
	let prLoaded = $state(cachedPanel?.prLoaded ?? false);
	let prKey = cachedPanel?.prKey ?? '';
	let prError = $state<string | null>(cachedPanel?.prError ?? null);


	const running = $derived(work.running);
	// Una bozza scritta a mano e un commit in corso restano; un suggerimento
	// di prima puo' parlare di file che non ci sono piu'.
	untrack(() => {
		if (work.messageTouched || work.running) return;
		work.message = '';
		work.excluded = [];
	});
	let suggesting = $state(false);
	let autoSuggestKey = '';

	let incomingOpen = $state(false);
	let outgoingOpen = $state(false);
	let expandedCommit = $state<string | null>(null);
	let changesOpen = $state(false);
	let prOpen = $state(false);
	let branchChange = $state<{ from: string; to: string } | null>(null);
	let openCommitApplied = '';
	let olderCommit = $state<CommitInfo | null>(null);
	let missingCommit = $state(false);

	function rememberPanel(): void {
		writePanelCache(panelCacheId, {
			overview,
			operationState,
			diff,
			pr,
			capability,
			lastCommit,
			commits,
			fallbackStatuses,
			fallbackNumstat,
			notGit,
			readError,
			prKey,
			prLoaded,
			prError
		});
	}

	function findCommit(hash: string): CommitInfo | null {
		const wanted = hash.toLowerCase();
		if (olderCommit?.hash.startsWith(wanted)) return olderCommit;
		if (lastCommit?.hash.startsWith(wanted)) return lastCommit;
		return commits.find(commit => commit.hash.startsWith(wanted)) ?? null;
	}

	/** Commit scelto nello storico unificato: i suoi file stanno sotto, senza lista doppia. */
	const focusedCommit = $derived.by(() => (expandedCommit ? findCommit(expandedCommit) : null));

	function openCommitKey(): string {
		return `${openCommitHash?.toLowerCase() ?? ''}\u0000${openCommitNonce ?? ''}`;
	}

	/** Apre i dettagli del commit richiesto e li porta in vista; false se i dati non ci sono ancora. */
	function applyOpenCommit(): boolean {
		if (!openCommitHash || !/^[0-9a-f]{7,40}$/i.test(openCommitHash)) return false;
		if (history) {
			expandedCommit = openCommitHash;
			if (!findCommit(openCommitHash)) return false;
			// I file del commit compaiono subito; il riquadro va in vista dopo il render.
			requestAnimationFrame(() => {
				panelEl?.querySelector<HTMLElement>('.focused-detail')?.scrollIntoView({
					block: 'nearest',
					behavior: motionReduced() ? 'auto' : 'smooth'
				});
			});
			return true;
		}
		const wanted = openCommitHash.toLowerCase();
		// Le risposte dell'agente citano spesso hash abbreviati: si confronta per prefisso.
		const nodes = [...panelEl?.querySelectorAll<HTMLElement>('[data-commit-hash]') ?? []];
		const matches = (el: HTMLElement) => el.dataset.commitHash?.toLowerCase().startsWith(wanted);
		const node = nodes.find((el) => el.closest('.traditional-history') && matches(el)) ?? nodes.find(matches);
		if (!node) {
			expandedCommit = openCommitHash;
			return false;
		}
		expandedCommit = node.dataset.commitHash ?? openCommitHash;
		node.scrollIntoView({block:'nearest',behavior:motionReduced() ? 'auto' : 'smooth'});
		return true;
	}

	function scheduleOpenCommit() {
		if (!openCommitHash || !/^[0-9a-f]{7,40}$/i.test(openCommitHash)) return;
		if (openCommitKey() === openCommitApplied) return;
		requestAnimationFrame(() => {
			if (openCommitApplied === openCommitKey()) return;
			missingCommit = false;
			if (applyOpenCommit()) {
				openCommitApplied = openCommitKey();
			} else if (history && openCommitHash && repoLoaded) {
				const hash = openCommitHash.toLowerCase();
				const key = openCommitKey();
				openCommitApplied = key;
				void invoke<CommitInfo[]>('git_recent_commits', { projectPath: repoPath, hash, limit: 1 })
					.catch(() => [])
					.then(([commit]) => {
						if (key !== openCommitKey() || expandedCommit?.toLowerCase() !== hash) return;
						// Un host precedente puo' ignorare hash e restituire HEAD.
						olderCommit = commit?.hash.startsWith(hash) ? commit : null;
						missingCommit = !olderCommit;
						if (olderCommit) applyOpenCommit();
					});
			}
		});
	}

	$effect(() => {
		// `openCommitNonce` cambia anche quando lo stesso hash viene richiesto di nuovo.
		void openCommitHash;
		void openCommitNonce;
		scheduleOpenCommit();
	});
	let moreMenuOpen = $state(false);

	let mergeDialogOpen = $state(false);
	let createPrOpen = $state(false);
	let deleteDialogOpen = $state(false);
	let deleteRemote = $state(false);
	let deleteIgnoredFiles = $state<string[]>([]);
	let publishRemoteOpen = $state(false);
	let publishRemoteChoice = $state('');
	let forcePushOpen = $state(false);
	let abortOpen = $state(false);

	let prDraft = $state(false);
	let prTitle = $state('');
	let prBody = $state('');
	let prTitleTouched = $state(false);
	let prBodyTouched = $state(false);
	let prTextLoading = $state(false);
	let prCreateError = $state<string | null>(null);
	let prMergeMethod = $state<'merge' | 'squash' | 'rebase'>('merge');

	let lastLocalAt = 0;
	let booted = false;
	let localRequest = 0;
	let branchToken = 0;
	let suggestRequest = 0;
	let prTextRequest = 0;
	/** Firma dell'ultimo giro completo: un evento `fresh` con la stessa firma
	 * aggiorna solo i file di lavoro dallo snapshot (PERF-020). */
	let lastFullSignature: string | null = null;
	/** Giro completo in corso: un evento leggero si accoda invece di annullarlo. */
	let fullInFlight = false;
	let fullAttempt = 0;
	let pendingLightRefresh = false;
	let observedHead: string | undefined;
	// Cambia a ogni aggiornamento esplicito: il confronto ramo/base salta
	// l'attesa dello store, come le altre sezioni della colonna.
	let changesRefreshToken = $state(0);

	const normalizedKey = $derived(pathKey(repoPath));
	const restoreState = $derived(pendingRestore.forPath(repoPath));
	const snapshot = $derived(gitStateStore.snapshotFor(repoPath, backend.machine));

	const branchName = $derived.by(() => {
		if (snapshot) return snapshot.branch;
		const ov = overview;
		if (!ov) return '';
		return ov.branches.find((b) => b.worktreePath && pathKey(b.worktreePath) === normalizedKey)?.name ?? '';
	});

	const current = $derived(overview?.branches.find((b) => b.name === branchName) ?? null);
	const detached = $derived(Boolean(overview && !overview.unborn && !branchName));
	const unborn = $derived(overview?.unborn ?? false);
	const upstream = $derived(current?.upstream ?? snapshot?.upstream ?? null);
	const upstreamGone = $derived(current?.upstreamGone ?? snapshot?.upstreamGone ?? false);
	const ahead = $derived(current?.ahead ?? snapshot?.ahead ?? 0);
	const behind = $derived(current?.behind ?? snapshot?.behind ?? 0);
	const baseRef = $derived(current?.baseRef ?? null);
	const baseSource = $derived(current?.baseSource ?? 'none');
	const mergedIntoBase = $derived(current?.mergedIntoBase ?? false);
	const branchIsPrimary = $derived(
		Boolean(current?.isPrimary) ||
			(Boolean(branchName) &&
				branchName === overview?.primaryBranch &&
				pathKey(overview?.primaryCheckoutPath ?? '') === normalizedKey)
	);
	const isDefault = $derived(current?.isDefault ?? false);
	const remotes = $derived(overview?.remotes ?? []);
	// Il remote di pubblicazione e di eliminazione: origin, altrimenti l'unico
	// remote. Con piu' remote e nessun origin la scelta e' dell'utente.
	const defaultRemote = $derived(
		remotes.find((r) => r.name === 'origin') ?? (remotes.length === 1 ? remotes[0] : null)
	);
	const needsRemoteChoice = $derived(remotes.length > 1 && !defaultRemote);
	const primaryRemote = $derived(defaultRemote ?? remotes[0] ?? null);
	const remoteProvider = $derived(primaryRemote?.provider ?? null);
	const remoteWebUrl = $derived(primaryRemote?.webUrl ?? null);
	const pushNeedsPublish = $derived(!upstream || upstreamGone);
	// «Commit e push» non deve fallire dopo il commit: senza remote o con la
	// scelta del remote aperta, il motivo si legge prima.
	const pushBlockReason = $derived(
		remotes.length === 0
			? m.gitcol_reason_no_remote()
			: pushNeedsPublish && needsRemoteChoice
				? m.gitcol_reason_choose_remote()
				: null
	);

	const operation = $derived(operationState?.operation ?? overview?.operation ?? null);
	const repoLoaded = $derived(!notGit && !readError && Boolean(overview) && !(loading && !overview));
	const quickReasonState = $derived({
		running: running !== null,
		operation: Boolean(operation),
		detached,
		unborn,
		hasRemote: remotes.length > 0,
		upstream,
		upstreamGone
	});
	const quickPullBlocked = $derived(quickPullReason(quickReasonState));
	const quickPushBlocked = $derived(quickPushReason(quickReasonState));
	const quickPullBlockedText = $derived(quickPullBlocked ? reasonText(quickPullBlocked) : null);
	const quickPushBlockedText = $derived(quickPushBlocked ? reasonText(quickPushBlocked) : null);
	const conflicts = $derived.by(() => {
		const found = new Set(operationState?.conflicts ?? []);
		for (const [path, status] of Object.entries(snapshot?.statuses ?? {})) {
			if (status.includes('U')) found.add(path);
		}
		return [...found];
	});

	const workingFiles = $derived.by<CommitFileRow[]>(() => {
		const statuses = snapshot?.statuses ?? fallbackStatuses ?? {};
		const nums = snapshot?.numstat ?? fallbackNumstat ?? {};
		return Object.entries(statuses)
			.map(([path, status]) => ({
				path,
				status,
				insertions: nums[path]?.insertions ?? null,
				deletions: nums[path]?.deletions ?? null
			}))
			.sort((a, b) => a.path.localeCompare(b.path));
	});

	const selectedCount = $derived(workingFiles.filter((f) => !work.excluded.includes(f.path)).length);
	const prFlow = $derived(Boolean(capability && (capability.api || capability.compareUrl)));
	const incoming = $derived(snapshot?.incomingCommits ?? []);
	const outgoing = $derived(snapshot?.outgoingCommits ?? []);

	const primary = $derived.by(() => {
		const action = primaryAction({
			isGit: overview !== null,
			unborn,
			detached,
			operation,
			conflicts,
			workingFiles: workingFiles.length,
			remotes: remotes.length,
			upstream,
			upstreamGone,
			ahead,
			behind,
			branch: branchName || null,
			baseRef,
			aheadOfBase: diff?.ahead ?? 0,
			mergedIntoBase,
			isDefault,
			branchIsPrimary,
			branchTip: current?.tip ?? null,
			pr,
			prFlow,
			running: running !== null
		});
		// Solo le azioni che dipendono dalla PR aspettano il poll: commit,
		// push e pull non hanno motivo di restare fermi.
		const prDependent =
			action.kind === 'create_pr' || action.kind === 'merge_pr' || action.kind === 'merge_local';
		if (prLoading && prDependent) return { kind: action.kind, reason: 'running' as const };
		return action;
	});

	// Il motivo del pulsante Merge dipende solo dalla PR, anche quando un
	// file locale rende «Commit» la primaria della colonna (RAM-009).
	const prMergeReason = $derived.by(() => {
		const currentPr = pr;
		if (!currentPr || currentPr.state !== 'open') return null;
		const block = prMergeBlock(currentPr);
		return block ? reasonText(block) : null;
	});

	const commitBlockReason = $derived.by(() => {
		if (running) return reasonText('running');
		if (operation) return reasonText('operation');
		if (detached || !branchName) return reasonText('detached');
		if (workingFiles.length === 0) return null;
		if (selectedCount === 0) return m.gitcol_commit_nothing();
		if (!work.message.trim()) return m.gitcol_commit_no_message();
		return null;
	});

	function isPanelVisible(el: HTMLElement | null): boolean {
		if (!el || document.visibilityState === 'hidden') return false;
		return getComputedStyle(el).visibility !== 'hidden';
	}

	function sameProject(target: string): boolean {
		return pathKey(target) === normalizedKey;
	}

	/** `shared`: lo stato del repository e' quello gia' in `gitStateStore` (PERF-020). */
	async function refreshLocal(force = false, shared = false) {
		const target = repoPath;
		if (!target) return;
		if (!force && Date.now() - lastLocalAt < 1500) return;
		const sharedSnapshot = shared ? gitStateStore.snapshotFor(target, backend.machine) : null;
		const snapshotSignature = sharedSnapshot ? gitStateSignature(sharedSnapshot) : null;
		// Un evento leggero durante un giro completo si accoda PRIMA di toccare
		// `localRequest`: altrimenti annullerebbe il giro e la coda non
		// ripartirebbe, lasciando diff e storia vuoti (PERF-020).
		if (shared && fullInFlight) {
			pendingLightRefresh = true;
			return;
		}
		const request = ++localRequest;
		const token = branchToken;
		const isCurrent = () => request === localRequest && sameProject(target) && token === branchToken;
		// Un evento `fresh` con ramo, cima, upstream, impronta refs/config e
		// impronta locale uguali all'ultimo giro completo non puo' cambiare
		// overview, diff o storia: i file di lavoro arrivano dallo snapshot,
		// l'operazione in corso va riletta.
		if (
			shared &&
			snapshotSignature !== null &&
			lastFullSignature !== null &&
			snapshotSignature === lastFullSignature
		) {
			refreshing = true;
			try {
				const ops = await api.operationState(target).catch(() => null);
				if (!isCurrent()) return;
				fallbackStatuses = null;
				fallbackNumstat = null;
				operationState = ops;
				lastLocalAt = Date.now();
			} finally {
				if (isCurrent()) {
					refreshing = false;
					loading = false;
					rememberPanel();
				}
			}
			return;
		}
		const attempt = ++fullAttempt;
		fullInFlight = true;
		pendingLightRefresh = false;
		lastFullSignature = null;
		// L'overview si legge prima dello snapshot: la firma va confrontata
		// prima e dopo il giro, per non attribuirle uno stato piu' nuovo.
		const beforeSnapshot = gitStateStore.snapshotFor(target, backend.machine);
		const signatureBefore = beforeSnapshot ? gitStateSignature(beforeSnapshot) : null;
		refreshing = true;
		try {
			// PERF-029: dove l'host sa rispondere, il montaggio e il refresh del
			// pannello sono una richiesta sola (overview, operazione, stato,
			// diff, ultimo commit e commit recenti insieme). Un host vecchio o
			// l'interruttore `gitWatch` restano sul percorso di prima.
			const useComposite = !perfLegacy('gitWatch') && supportsGitPanelRead(backend.machine);
			if (useComposite) {
				const panelStartedAt = Date.now();
				const pendingPanel = readGitPanel(backend.machine, target, 10);
				// FileTree chiede l'overview allo store condiviso: si aggancia a
				// questa lettura invece di lanciarne una seconda.
				void branchDiffStore.adoptOverview(target, backend.machine, pendingPanel.then((result) =>
					result.overview.ok ? result.overview.value : null
				));
				const result = await pendingPanel;
				if (!isCurrent()) return;
				if (!result.overview.ok) throw result.overview.error;
				overview = result.overview.value;
				operationState = result.operationState.ok ? result.operationState.value : null;
				notGit = false;
				readError = null;
				let state = result.state.ok ? result.state.value : null;
				if (state) {
					// Lo stato unico arriva nella stessa lettura: si adotta senza
					// chiederlo di nuovo, se non e' piu' vecchio di quello noto.
					if (!gitStateStore.adoptSnapshot(target, backend.machine, state, panelStartedAt)) {
						state = gitStateStore.snapshotFor(target, backend.machine) ?? state;
					}
					fallbackStatuses = null;
					fallbackNumstat = null;
				} else {
					// Stato unico non leggibile: come prima si ripiega sui comandi
					// separati per i file di lavoro.
					const [statusResult, numstatResult] = await Promise.all([
						invoke<{ statuses: Record<string, string> }>('project_git_status', { projectPath: target }).catch(
							() => null
						),
						invoke<Record<string, { insertions: number | null; deletions: number | null }>>(
							'git_working_numstat',
							{ projectPath: target }
						).catch(() => null)
					]);
					if (!isCurrent()) return;
					fallbackStatuses = statusResult?.statuses ?? {};
					fallbackNumstat = numstatResult ?? {};
				}
				diff = result.diff.ok ? result.diff.value : null;
				lastCommit = result.lastCommit.ok ? result.lastCommit.value : null;
				commits = result.recentCommits.ok ? result.recentCommits.value : [];
				// Un commit richiesto mentre i dati stavano arrivando si apre appena ci sono.
				if (openCommitHash && /^[0-9a-f]{7,40}$/i.test(openCommitHash) && openCommitKey() !== openCommitApplied) {
					scheduleOpenCommit();
				}
				const afterSnapshot = gitStateStore.snapshotFor(target, backend.machine);
				const fullSignature = state ? gitStateSignature(state) : null;
				const signatureAfter = afterSnapshot ? gitStateSignature(afterSnapshot) : null;
				lastFullSignature = fullSignature !== null &&
					signatureBefore === fullSignature &&
					signatureAfter === fullSignature
					? fullSignature
					: null;
				lastLocalAt = Date.now();
			} else {
				const project = projectForPath(target);
				// Con `force` (gesto, sicurezza, cambio reale) l'overview si rilegge
				// sempre: solo un mount o un evento possono riusare quella condivisa.
				const sharedOverview = !force && project ? branchStore.freshOverviewFor(project) : null;
				if (sharedOverview) void branchDiffStore.adoptOverview(target, backend.machine, Promise.resolve(sharedOverview));
				const [ov, ops] = await Promise.all([
					sharedOverview ? Promise.resolve(sharedOverview) : branchDiffStore.overviewForPanel(target, backend.machine),
					api.operationState(target).catch(() => null)
				]);
				if (!isCurrent()) return;
				overview = ov;
				operationState = ops;
				notGit = false;
				readError = null;
				const state = await gitStateStore.load(target, { machine: backend.machine, force: force && !shared });
				if (!isCurrent()) return;
				const fullSignature = state ? gitStateSignature(state) : null;
				if (state) {
					fallbackStatuses = null;
					fallbackNumstat = null;
				} else {
					// Interruttore `gitWatch` o host senza stato unico: comandi di prima.
					const [statusResult, numstatResult] = await Promise.all([
						invoke<{ statuses: Record<string, string> }>('project_git_status', { projectPath: target }).catch(
							() => null
						),
						invoke<Record<string, { insertions: number | null; deletions: number | null }>>(
							'git_working_numstat',
							{ projectPath: target }
						).catch(() => null)
					]);
					if (!isCurrent()) return;
					fallbackStatuses = statusResult?.statuses ?? {};
					fallbackNumstat = numstatResult ?? {};
				}
				const name =
					state?.branch ??
					ov.branches.find((b) => b.worktreePath && pathKey(b.worktreePath) === pathKey(target))?.name ??
					'';
				const info = ov.branches.find((b) => b.name === name) ?? null;
				const [diffResult, lastResult, recentResult] = await Promise.all([
					hasBranchComparison(name, info?.baseRef)
						? api.diff(target, name, info?.baseRef ?? null, false).catch(() => null)
						: null,
					invoke<CommitInfo | null>('git_last_commit', { projectPath: target }).catch(() => null),
					invoke<CommitInfo[]>('git_recent_commits', { projectPath: target, limit: 10 }).catch(() => [])
				]);
				if (!isCurrent()) return;
				diff = diffResult ?? null;
				lastCommit = lastResult ?? null;
				commits = recentResult ?? [];
				// Un commit richiesto mentre i dati stavano arrivando si apre appena ci sono.
				if (openCommitHash && /^[0-9a-f]{7,40}$/i.test(openCommitHash) && openCommitKey() !== openCommitApplied) {
					scheduleOpenCommit();
				}
				const afterSnapshot = gitStateStore.snapshotFor(target, backend.machine);
				const signatureAfter = afterSnapshot ? gitStateSignature(afterSnapshot) : null;
				lastFullSignature = fullSignature !== null &&
					signatureBefore === fullSignature &&
					signatureAfter === fullSignature
					? fullSignature
					: null;
				lastLocalAt = Date.now();
			}
		} catch (error) {
			if (!isCurrent()) return;
			const failure = uiError(error);
			if (/not a git repository|non (e|è) un repository/i.test(failure.text)) {
				notGit = true;
				readError = null;
			} else {
				readError = failure;
			}
			lastFullSignature = null;
		} finally {
			if (isCurrent()) {
				refreshing = false;
				loading = false;
				rememberPanel();
			}
			if (fullAttempt === attempt) {
				fullInFlight = false;
				if (pendingLightRefresh) {
					pendingLightRefresh = false;
					void refreshLocal(true, true);
				}
			}
		}
	}

	async function refreshPr(force = false) {
		const target = repoPath;
		const name = branchName;
		if (!target || !name || !overview) return;
		const info = overview.branches.find((b) => b.name === name);
		const base = info?.baseRef ?? null;
		const key = `${backend.machine}\u0000${pathKey(target)}\u0000${name}\u0000${base ?? ''}`;
		if (key !== prKey) {
			prKey = key;
			capability = null;
			pr = null;
			prLoaded = false;
		}
		if (!prGate.tryAcquire(key, Date.now(), force || !prLoaded)) return;
		prLoading = true;
		try {
			const cap = capability ?? (await api.prCapability(target, name, base));
			// `undefined` = lettura fallita: si tiene l'ultima PR nota invece di
			// farla sparire (e di far ricomparire «Crea PR» al suo posto).
			let status: PrInfo | null | undefined = null;
			if (cap.api) {
				status = await api.prStatus(target, name).catch(() => undefined);
			}
			if (!sameProject(target) || key !== prKey) return;
			capability = cap;
			if (status !== undefined) pr = status;
			prLoaded = true;
			prError = null;
		} catch (error) {
			if (!sameProject(target) || key !== prKey) return;
			if (!capability) {
				capability = { provider: primaryRemote?.provider ?? 'other', api: false, compareUrl: null };
			}
			prLoaded = true;
			prError = force ? uiError(error).text : null;
		} finally {
			if (key === prKey) prLoading = false;
			rememberPanel();
		}
	}

	async function refreshAll(force = true, shared = false) {
		await refreshLocal(force, shared);
		await refreshPr(force);
	}

	async function refreshAllExplicit() {
		const project = projectForPath(repoPath);
		if (project) void branchStore.refresh(project, true);
		await refreshAll(true);
		changesRefreshToken += 1;
	}

	$effect(() => {
		if (!repoPath || booted) return;
		booted = true;
		untrack(() => void refreshAll(false, true));

		const poller = createGitSafetyPoller({
			run: (reason) => {
				void refreshLocal(true);
				void refreshPr(reason === 'focus');
			}
		});
		const onFocus = () => poller.notifyFocus();
		const onVisibility = () => poller.notifyVisibility();
		window.addEventListener('focus', onFocus);
		document.addEventListener('visibilitychange', onVisibility);

		const onGitRefresh = (event: Event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			if (detail?.machine && detail.machine !== backend.machine) return;
			if (detail?.projectPath && !sameProject(detail.projectPath)) return;
			void refreshLocal(true, detail?.fresh);
			void refreshPr(false);
		};
		window.addEventListener('git-status-refresh', onGitRefresh);

		// I check di una PR cambiano in minuti: 60 s mentre la colonna e' visibile.
		const prTimer = window.setInterval(() => {
			if (isPanelVisible(panelEl)) void refreshPr(false);
		}, 60_000);

		return () => {
			window.removeEventListener('focus', onFocus);
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('git-status-refresh', onGitRefresh);
			window.clearInterval(prTimer);
			poller.stop();
		};
	});

	// Un checkout nella stessa cartella non rimonta la colonna. Nessuna
	// conferma, risposta o diff in volo del vecchio ramo deve passare al nuovo;
	// il cambio si annuncia come osservato, senza attribuirne l'autore.
	$effect(() => {
		const observation = observeBranchHead(observedHead, snapshot?.branch);
		if (!observation) return;
		observedHead = observation.head;
		// Un esito lasciato su un altro ramo non riguarda quello di adesso.
		if (observation.first) untrack(() => work.forgetOtherBranch(observation.head));
		if (!observation.changed) return;
		branchToken += 1;
		localRequest += 1;
		suggestRequest += 1;
		prTextRequest += 1;
		lastFullSignature = null;
		const from = observation.from || m.gitcol_detached();
		const to = observation.to || m.gitcol_detached();
		branchChange = from === to ? null : { from, to };
		diff = null;
		lastCommit = null;
		commits = [];
		prKey = '';
		pr = null;
		prLoading = false;
		prLoaded = false;
		capability = null;
		prError = null;
		prTitle = '';
		prBody = '';
		prTitleTouched = false;
		prBodyTouched = false;
		prTextLoading = false;
		prCreateError = null;
		prDraft = false;
		// Il testo scritto a mano segue i file di lavoro, che un cambio di ramo
		// nella stessa cartella porta con se'; il suggerimento AI invece vale
		// solo per il ramo di prima.
		if (!work.messageTouched) work.message = '';
		suggesting = false;
		autoSuggestKey = '';
		work.error = null;
		work.notice = null;
		work.excluded = [];
		work.hookError = null;
		incomingOpen = false;
		outgoingOpen = false;
		changesOpen = false;
		prOpen = false;
		expandedCommit = null;
		olderCommit = null;
		missingCommit = false;
		openCommitApplied = openCommitKey();
		mergeDialogOpen = createPrOpen = deleteDialogOpen = false;
		publishRemoteOpen = forcePushOpen = work.pullChoiceOpen = abortOpen = false;
		changesRefreshToken += 1;
		untrack(() => void refreshAll(true));
	});

	const commitLinger = new Lingering<string>(ROW_EXIT_MS);
	$effect(() => {
		commitLinger.update(expandedCommit ?? undefined);
	});
	let destroyed = false;
	onDestroy(() => {
		destroyed = true;
		commitLinger.dispose();
	});

	async function perform<T>(key: GitWorkKey, action: () => Promise<T>): Promise<T | null> {
		if (running) return null;
		work.begin(key, branchName);
		let outcome: T | null = null;
		try {
			outcome = await action();
		} catch (error) {
			work.error = uiError(error);
		} finally {
			try {
				await refreshLocal(true);
				notifyGitStatusRefresh(repoPath);
				void refreshPr(true);
			} finally {
				work.finish();
			}
		}
		return outcome;
	}

	function toggleFile(path: string) {
		work.excluded = work.excluded.includes(path) ? work.excluded.filter((p) => p !== path) : [...work.excluded, path];
	}

	function onMessage(text: string) {
		work.message = text;
		// Svuotare il campo lo rende di nuovo «non toccato»: il suggerimento
		// AI torna disponibile senza dover riaprire la colonna.
		work.messageTouched = text.trim().length > 0;
	}

	async function suggestMessage() {
		if (suggesting || work.messageTouched || workingFiles.length === 0) return;
		const target = repoPath;
		const token = branchToken;
		const request = ++suggestRequest;
		suggesting = true;
		try {
			const res = await api.suggestCommitMessage(target, work.excluded);
			if (request !== suggestRequest || token !== branchToken || !sameProject(target)) return;
			if (!work.messageTouched && res.message.trim()) work.message = res.message.trim();
		} catch (error) {
			if (request !== suggestRequest || token !== branchToken || !sameProject(target)) return;
			work.error = uiError(error);
		} finally {
			if (request === suggestRequest) suggesting = false;
		}
	}

	// Prefill pigro: una volta per ramo, solo con file da committare e solo se
	// l'utente non ha gia' scritto. Un suggerimento tardivo non sovrascrive.
	$effect(() => {
		if (!booted || !branchName || workingFiles.length === 0) return;
		if (work.messageTouched || work.message || suggesting) return;
		if (autoSuggestKey === branchName) return;
		autoSuggestKey = branchName;
		untrack(() => void suggestMessage());
	});

	async function commit(andPush: boolean) {
		const text = work.message.trim();
		if (!text || running) return;
		const targetBranch = branchName;
		const needsPublish = !upstream || upstreamGone;
		const remote = defaultRemote?.name ?? null;
		work.hookError = null;
		await perform(andPush ? 'commit_push' : 'commit', async () => {
			let result;
			try {
				result = await api.commit(repoPath, text, work.excluded);
			} catch (error) {
				if (isGitOpError(error) && (error.code === 'hook_failed' || error.code === 'index_locked')) {
					work.hookError = {
						message: m.gitcol_commit_hook_failed(),
						detail: error.detail?.trim() || error.message
					};
					return;
				}
				throw error;
			}
			work.notice = m.gitcol_commit_done({ short: result.short });
			work.message = '';
			work.messageTouched = false;
			work.excluded = [];
			// Il prefill non riparte qui: lo snapshot dei file e' ancora quello
			// precedente al commit e il backend risponderebbe nothing_to_commit.
			if (!andPush || !targetBranch) return;
			// Con il remoto avanti il push sarebbe rifiutato: meglio dirlo subito
			// e lasciare la primaria su Sync.
			if (!needsPublish && behind > 0) {
				work.error = { code: 'diverged', text: m.gitcol_err_diverged(), detail: null };
				return;
			}
			if (needsPublish && needsRemoteChoice) {
				work.error = { code: 'unknown', text: m.gitcol_reason_choose_remote(), detail: null };
				return;
			}
			work.step('push');
			const pushed = await api.push(repoPath, targetBranch, {
				setUpstream: needsPublish,
				remote: needsPublish ? remote : null
			});
			if (pushed.result === 'rejected_non_ff' || pushed.result === 'rejected') {
				throw { code: 'rejected', message: pushed.message } satisfies GitOpError;
			}
			work.notice = m.gitcol_push_done({ upstream: pushed.upstream ?? targetBranch });
		});
	}

	function quickPull() {
		if (quickPullBlocked || running) return;
		void pull('ff');
	}

	function quickPush() {
		if (quickPushBlocked || running) return;
		if (!upstream || upstreamGone) {
			requestPublish();
			return;
		}
		void push(false);
	}

	function toggleIncoming() {
		incomingOpen = !incomingOpen;
	}

	/** Pubblicazione: con piu' remote e nessun origin la scelta e' esplicita. */
	function requestPublish() {
		if (remotes.length === 0 || !branchName) return;
		if (needsRemoteChoice) {
			publishRemoteChoice = remotes[0].name;
			publishRemoteOpen = true;
			return;
		}
		void publishTo(defaultRemote?.name ?? null);
	}

	async function publishTo(remote: string | null) {
		const target = branchName;
		if (!target) return;
		await perform('publish', async () => {
			const pushed = await api.push(repoPath, target, {
				setUpstream: true,
				remote
			});
			if (pushed.result === 'rejected_non_ff' || pushed.result === 'rejected') {
				throw { code: 'rejected', message: pushed.message } satisfies GitOpError;
			}
			work.notice = m.gitcol_push_done({ upstream: pushed.upstream ?? target });
		});
	}

	async function push(forceWithLease: boolean) {
		const target = branchName;
		if (!target || running) return;
		await perform('push', async () => {
			// Con un upstream il remote lo decide Git (branch.remote / pushRemote):
			// un remote esplicito manderebbe il push su un altro host.
			const pushed = await api.push(repoPath, target, {
				setUpstream: !upstream || upstreamGone,
				forceWithLease,
				remote: null
			});
			if (pushed.result === 'rejected_non_ff' || pushed.result === 'rejected') {
				throw { code: 'rejected', message: pushed.message } satisfies GitOpError;
			}
			work.notice =
				pushed.result === 'up_to_date'
					? m.gitcol_up_to_date()
					: m.gitcol_push_done({ upstream: pushed.upstream ?? target });
		});
	}

	async function pull(strategy: PullStrategy) {
		if (running) return;
		await perform('pull', async () => {
			let result;
			try {
				result = await api.pull(repoPath, strategy);
			} catch (error) {
				// Stash autostash non riapplicato: il dettaglio di git spiega cosa
				// resta da recuperare, e va mostrato accanto ai conflitti.
				const failure = uiError(error);
				if (/stash/i.test(failure.detail ?? failure.text)) {
					work.bannerDetail = failure.detail ?? failure.text;
				}
				throw error;
			}
			if (result.result === 'diverged') {
				work.pullChoiceOpen = true;
				return;
			}
			if (result.result === 'conflict') {
				work.notice = m.gitcol_pull_conflict({ count: result.conflicts.length });
				// Il backend puo' allegare il dettaglio dell'autostash all'esito.
				const detail = (result as { detail?: string | null }).detail;
				if (detail) work.bannerDetail = detail;
				return;
			}
			work.notice =
				result.result === 'up_to_date'
					? m.gitcol_up_to_date()
					: m.gitcol_pull_done();
		});
	}

	function choosePullStrategy(strategy: 'rebase' | 'merge') {
		work.pullChoiceOpen = false;
		void pull(strategy);
	}

	async function fetchRemote() {
		if (running || remotes.length === 0) return;
		await perform('fetch', async () => {
			const outcome = await githubStore.syncRepo(repoPath, 'fetch');
			work.notice = outcome || m.gitcol_fetch_done();
		});
	}

	async function mergeLocal(mode: MergeMode) {
		mergeDialogOpen = false;
		const target = branchName;
		const base = baseRef;
		// La cima nota prima del merge: la domanda di eliminazione vale solo se
		// il ramo e' ancora quello che abbiamo appena unito.
		const tip = current?.tip;
		if (!target || !base) return;
		const merged = await perform('merge', async () => {
			const result = await api.mergeInto(repoPath, target, base, mode, null);
			if (result.result === 'conflict') {
				work.error = {
					code: 'conflict',
					text: m.gitcol_merge_conflict({ base }),
					detail: result.conflicts.join('\n') || null
				};
				return false;
			}
			if (result.result === 'up_to_date') {
				work.notice = m.gitcol_merge_up_to_date({ base });
				return false;
			}
			work.notice = m.gitcol_merge_done({ base });
			return true;
		});
		// Merge appena verificato: la domanda usa il percorso canonico, che e'
		// l'unico su cui il helper riconosce il progetto (le corsie sono worktree).
		if (merged) {
			await confirmDeleteBranchAfterMerge(canonicalPathFor(repoPath), target, {
				machine: backend.machine,
				expectedTip: tip
			});
		}
	}

	/** Stesso percorso della barra: chiude il worktree che tiene il ramo, poi
	 * cancella dal percorso canonico. `force` solo dopo un merge verificato. */
	function projectForPath(path: string): Project | null {
		const key = pathKey(path);
		// Stesso percorso su due macchine sono due copie diverse: la domanda
		// dopo il merge deve riferirsi alla copia su cui il merge e' avvenuto.
		const sameMachine = (candidate: Project) =>
			(candidate.machineId ?? LOCAL_MACHINE) === backend.machine;
		return (
			projectStore.projects.find(
				(candidate) =>
					sameMachine(candidate) &&
					candidate.lane.workspacePath &&
					pathKey(candidate.lane.workspacePath) === key
			) ??
			projectStore.projects.find(
				(candidate) =>
					sameMachine(candidate) &&
					candidate.canonicalProjectPath &&
					pathKey(candidate.canonicalProjectPath) === key
			) ??
			null
		);
	}

	function canonicalPathFor(path: string): string {
		const project = projectForPath(path) ?? projectStore.activeProject;
		return project?.canonicalProjectPath ?? path;
	}

	/** La cancellazione passa da `deleteBranchFlow`: chiude il worktree che
	 * tiene il ramo, poi cancella dal percorso canonico. `force` solo dopo un
	 * merge verificato (squash compreso). */
	async function deleteBranch() {
		const target = branchName;
		const project = projectForPath(repoPath);
		if (!target || !project || running) return;
		// Un PR unita su GitHub non basta: il ramo locale deve essere ancora
		// quello che la PR ha unito (la storia puo' essere proseguita dopo).
		const prMergedHere =
			pr?.state === 'merged' && Boolean(pr.headSha) && pr.headSha === current?.tip;
		const force = mergedIntoBase || prMergedHere;
		const remote = deleteRemote ? (defaultRemote?.name ?? null) : null;
		const discardIgnored = deleteIgnoredFiles.length > 0;
		await perform('delete', async () => {
			let result: BranchDeleteResult | null = null;
			try {
				result = await deleteBranchFlow(project, target, { force, remote, discardIgnored });
			} catch (error) {
				if (isGitOpError(error) && error.code === 'ignored_files') {
					deleteIgnoredFiles = ignoredFilesFromError(error);
					return;
				}
				throw error;
			}
			if (!result) return;
			deleteIgnoredFiles = [];
			deleteDialogOpen = false;
			work.notice = result.deletedRemote
				? m.gitcol_branch_deleted_remote({ branch: target })
				: m.gitcol_branch_deleted({ branch: target });
			if (result.remoteError) {
				work.error = { code: 'unknown', text: m.gitcol_remote_delete_failed(), detail: result.remoteError };
			}
		});
	}

	async function setBase(ref: string | null) {
		if (!branchName || running) return;
		await perform('base', async () => {
			await api.setBase(repoPath, branchName, ref);
			// La base vive nella configurazione: l'overview condivisa e' vecchia
			// finche' non si rilegge (PERF-020).
			const project = projectForPath(repoPath);
			if (project) void branchStore.refresh(project, true);
			work.notice = m.gitcol_base_set({ base: ref ?? m.gitcol_base_unknown() });
		});
	}

	async function loadPrText() {
		const base = baseRef;
		if (!branchName || !base || prTextLoading) return;
		const target = repoPath;
		const branch = branchName;
		const token = branchToken;
		const request = ++prTextRequest;
		prTextLoading = true;
		prCreateError = null;
		try {
			const text = await api.suggestPrText(target, branch, base);
			if (
				request !== prTextRequest ||
				token !== branchToken ||
				!sameProject(target) ||
				branch !== branchName ||
				base !== baseRef
			) {
				return;
			}
			// Il testo suggerito non sovrascrive i campi gia' toccati.
			if (!prTitleTouched) prTitle = text.title;
			if (!prBodyTouched) prBody = text.body;
		} catch (error) {
			if (request !== prTextRequest || token !== branchToken || !sameProject(target)) return;
			prCreateError = uiError(error).text;
		} finally {
			if (request === prTextRequest) prTextLoading = false;
		}
	}

	async function createPr() {
		const base = baseRef;
		if (!branchName) return;
		if (!base) {
			work.error = { code: 'unknown', text: reasonText('no_base'), detail: null };
			return;
		}
		if (capability && !capability.api) {
			const url = capability.compareUrl;
			if (url) {
				const opened = await openExternalUrl(url);
				work.notice = opened ? m.gitcol_pr_creation_opened() : m.gitcol_err_generic();
				return;
			}
		}
		prCreateError = null;
		prDraft = false;
		prTitle = '';
		prBody = '';
		prTitleTouched = false;
		prBodyTouched = false;
		createPrOpen = true;
		void loadPrText();
	}

	async function submitPr() {
		const base = baseRef;
		const target = branchName;
		if (!target || !base || !prTitle.trim() || running) return;
		work.begin('pr_create', target);
		prCreateError = null;
		try {
			const created = await api.prCreate(
				repoPath,
				target,
				base,
				prTitle.trim(),
				prBody,
				prDraft
			);
			createPrOpen = false;
			work.notice = m.gitcol_pr_created({ number: created.number });
		} catch (error) {
			// Il dialogo puo' non esserci piu': l'errore resta anche nella colonna.
			if (destroyed) work.error = uiError(error);
			prCreateError = uiError(error).text;
		} finally {
			try {
				await refreshLocal(true);
				notifyGitStatusRefresh(repoPath);
				void refreshPr(true);
			} finally {
				work.finish();
			}
		}
	}

	async function mergePr() {
		const currentPr = pr;
		const target = branchName;
		if (!currentPr || !target || running) return;
		const block = prMergeBlock(currentPr);
		if (block) {
			work.error = { code: 'unknown', text: reasonText(block), detail: null };
			return;
		}
		const merged = await perform('pr_merge', async () => {
			const result = await api.prMerge(repoPath, currentPr.number, prMergeMethod, currentPr.headSha);
			if (result.queued) {
				work.notice = m.gitcol_pr_queued();
				return false;
			}
			if (!result.merged) {
				throw { code: 'rejected', message: result.message ?? '' } satisfies GitOpError;
			}
			work.notice = m.gitcol_pr_merged();
			return true;
		});
		if (merged) {
			await confirmDeleteBranchAfterMerge(canonicalPathFor(repoPath), target, {
				machine: backend.machine,
				expectedTip: currentPr.headSha ?? undefined
			});
		}
	}

	function laneSession() {
		const projects = projectStore.projects.filter(
			(p) => p.lane.workspacePath && pathKey(p.lane.workspacePath) === normalizedKey
		);
		const project =
			projects.find((p) => p.id === projectStore.activeProject?.id) ?? projects[0] ?? null;
		if (!project) return null;
		return sessionRegistry.getLaneSession(project.id, project.lane.laneId) ?? null;
	}

	async function askAgentToResolve() {
		const session = laneSession();
		const op = operation;
		if (!session || !op) {
			work.error = {
				code: 'unknown',
				text: m.gitcol_operation_ask_agent_unavailable(),
				detail: null
			};
			return;
		}
		const text = m.gitcol_ask_agent_prompt({
			operation: operationLabel(op),
			files: conflicts.slice(0, 20).join('\n')
		});
		try {
			const result = await session.prompt(text);
			if (result === 'sent' || result === 'deferred') {
				work.notice = m.gitcol_ask_agent_sent();
			} else {
				work.error = {
					code: 'unknown',
					text: m.gitcol_operation_ask_agent_unavailable(),
					detail: null
				};
			}
		} catch (error) {
			work.error = uiError(error);
		}
	}

	async function continueOperation() {
		await perform('operation', async () => {
			const state = await api.operationContinue(repoPath);
			operationState = state;
			work.notice = state.operation ? m.gitcol_operation_still_open() : m.gitcol_operation_done();
		});
	}

	async function abortOperation() {
		abortOpen = false;
		await perform('operation', async () => {
			const state = await api.operationAbort(repoPath);
			operationState = state;
			work.notice = m.gitcol_operation_aborted();
		});
	}

	function primaryLabel(kind: PrimaryKind): string {
		if (kind === 'resolve_conflicts') return m.gitcol_action_resolve();
		if (kind === 'commit') return m.gitcol_action_commit();
		if (kind === 'publish') return m.gitcol_action_publish();
		if (kind === 'pull') return m.gitcol_action_pull();
		if (kind === 'push') return m.gitcol_action_push();
		if (kind === 'sync') return m.gitcol_action_sync();
		if (kind === 'create_pr') return m.gitcol_action_create_pr();
		if (kind === 'merge_pr') return m.gitcol_action_merge_pr();
		if (kind === 'merge_local') return m.gitcol_action_merge_local({ base: baseRef ?? '' });
		if (kind === 'delete_branch') return m.gitcol_action_delete({ branch: branchName });
		return m.gitcol_action_none();
	}

	function runPrimary() {
		if (primary.reason !== null || running) return;
		const kind = primary.kind;
		if (kind === 'resolve_conflicts') {
			if (conflicts.length > 0) onOpenWorkingDiff?.(conflicts[0]);
			else void continueOperation();
			return;
		}
		if (kind === 'commit') {
			changesOpen = true;
			requestAnimationFrame(() => document.getElementById('git-col-commit-message')?.focus());
			return;
		}
		if (kind === 'publish') return requestPublish();
		if (kind === 'pull') return void pull('ff');
		if (kind === 'push') return void push(false);
		if (kind === 'sync') {
			work.pullChoiceOpen = true;
			return;
		}
		if (kind === 'create_pr') return void createPr();
		if (kind === 'merge_pr') return void mergePr();
		if (kind === 'merge_local') {
			mergeDialogOpen = true;
			return;
		}
		if (kind === 'delete_branch') {
			deleteRemote = false;
			deleteIgnoredFiles = [];
			deleteDialogOpen = true;
		}
	}

	function openMergeDialog() {
		if (!baseRef || baseRef === branchName) return;
		mergeDialogOpen = true;
	}

	function openDeleteDialog() {
		if (!branchName || branchIsPrimary || isDefault) return;
		deleteRemote = false;
		deleteIgnoredFiles = [];
		deleteDialogOpen = true;
	}

	async function openRemote(url: string) {
		await openExternalUrl(url);
	}

	function toggleCommit(hash: string) {
		expandedCommit = expandedCommit === hash ? null : hash;
	}

	function prStateLabel(state: PrInfo['state']): string {
		if (state === 'merged') return m.gitcol_pr_state_merged();
		if (state === 'closed') return m.gitcol_pr_state_closed();
		return m.gitcol_pr_state_open();
	}

	const COMMIT_TIME_DATE: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' };

	const baseCandidates = $derived.by(() => {
		if (!overview) return [];
		const locals = overview.branches.map((b) => b.name);
		const tracked = overview.remotes.length > 0
			? overview.remoteBranches.slice(0, 40).map((b) => b.ref)
			: [];
		// La base attuale resta in elenco anche se e' oltre il tetto dei remoti.
		return [...new Set([...(baseRef ? [baseRef] : []), ...locals, ...tracked])];
	});

	const agentAvailable = $derived(laneSession() !== null);
</script>

{#snippet commitFileRows(files: CommitInfo['files'], hash: string, short: string)}
	{#each files as f (f.path)}
		<button
			type="button"
			class="file-row sub ui-press"
			title={m.l10n_cmp_git_commit_file_diff_title({ path: f.path })}
			onclick={() => onOpenCommitDiff?.(f.path, hash, short)}
		>
			<span class="file-status"><GitStatusMark status={f.status} /></span>
			<div class="file-info">
				<span class="file-name">{gitBaseName(f.path)}</span>
				{#if gitDirName(f.path)}<span class="file-dir">{gitDirName(f.path)}</span>{/if}
			</div>
		</button>
	{/each}
{/snippet}

{#snippet syncCommitFields(c: { shortHash: string; subject: string; date: string; author: string })}
	<span class="commit-hash">{c.shortHash}</span>
	<span class="commit-subject">{c.subject}</span>
	<span class="commit-date">{c.date}</span>
{/snippet}

<div class="git-panel" bind:this={panelEl}>
	{#if restoreState && !restoreState.collapsed}
		<PendingRestoreNotice
			state={restoreState}
			onRestore={async () => {
				await pendingRestore.restore(repoPath);
				if (pendingRestore.forPath(repoPath)?.status === 'error') return;
				await refreshAll(true);
				notifyGitStatusRefresh(repoPath);
			}}
			onLater={() => pendingRestore.later(repoPath)}
		/>
	{/if}

	<div class="git-top">
	{#if notGit}
		<div class="empty">
			{m.git_no_repo()}
		</div>
	{:else if readError}
		<div class="git-error" role="alert">
			<span class="git-error-text" title={readError.detail ?? readError.text}>{readError.text}</span>
			<button type="button" class="ui-button ui-button-secondary retry-btn" onclick={() => void refreshAllExplicit()}>
				{m.git_btn_retry()}
			</button>
		</div>
	{:else if loading && !overview}
		<div class="empty reading-row"><StatusMark status="running" />{m.tm_git_reading()}</div>
	{:else}
		<BranchHeader
			branch={branchName}
			{baseRef}
			{baseSource}
			{baseCandidates}
			{upstream}
			{ahead}
			{behind}
			{upstreamGone}
			{detached}
			provider={remoteProvider}
			webUrl={remoteWebUrl}
			{incomingOpen}
			busy={refreshing || running !== null}
			dirtyCount={workingFiles.length}
			observedChange={branchChange}
			pullReason={quickPullBlockedText}
			pushReason={quickPushBlockedText}
			pullBusy={running === 'pull'}
			pushBusy={running === 'push' || running === 'publish'}
			done={work.done}
			onPull={() => quickPull()}
			onPush={() => quickPush()}
			onSetBase={(ref) => void setBase(ref)}
			onOpenRemote={(url) => void openRemote(url)}
			onToggleIncoming={() => toggleIncoming()}
		/>

		{#if operation}
			<OperationBanner
				{operation}
				{conflicts}
				detail={work.bannerDetail}
				busy={running !== null}
				{agentAvailable}
				onContinue={() => void continueOperation()}
				onAbort={() => (abortOpen = true)}
				onAskAgent={() => void askAgentToResolve()}
				onOpenFile={(path) => onOpenWorkingDiff?.(path)}
			/>
		{/if}

		<div class="primary-block">
			{#if primary.kind === 'none'}
				<button
					type="button"
					class="ui-button ui-button-secondary primary-btn"
					disabled={refreshing || running !== null}
					aria-busy={refreshing || running !== null}
					onclick={() => void refreshAllExplicit()}
				>
					{#if refreshing}<StatusMark status="running" />{:else}<IconRefresh />{/if}{m.gitcol_menu_refresh()}
				</button>
			{:else}
			<button
				type="button"
				class="ui-button ui-button-primary primary-btn"
				disabled={primary.reason !== null || running !== null}
				aria-busy={running !== null}
				title={primary.reason ? reasonText(primary.reason) : primaryLabel(primary.kind)}
				onclick={runPrimary}
			>
				{#if running}<StatusMark status="running" />{/if}{primaryLabel(primary.kind)}
			</button>
			{/if}
			<MenuButton
				open={moreMenuOpen}
				ariaLabel={m.gitcol_menu_more()}
				tooltip={m.gitcol_menu_more()}
				width="250px"
				align="right"
				className="more-trigger"
				disabled={refreshing || running !== null}
				onToggle={() => (moreMenuOpen = !moreMenuOpen)}
				onClose={() => (moreMenuOpen = false)}
			>
				{#snippet trigger()}
					<span class="more-icon" aria-hidden="true"><IconMore /></span>
				{/snippet}
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || remotes.length === 0}
					title={remotes.length === 0 ? reasonText('no_remote') : m.gitcol_menu_fetch()}
					onclick={() => {
						moreMenuOpen = false;
						void fetchRemote();
					}}
				>
					{m.gitcol_menu_fetch()}
				</button>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !upstream}
					title={!upstream ? reasonText('no_upstream') : m.gitcol_menu_pull_rebase()}
					onclick={() => {
						moreMenuOpen = false;
						void pull('rebase');
					}}
				>
					{m.gitcol_menu_pull_rebase()}
				</button>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !upstream}
					title={!upstream ? reasonText('no_upstream') : m.gitcol_menu_pull_merge()}
					onclick={() => {
						moreMenuOpen = false;
						void pull('merge');
					}}
				>
					{m.gitcol_menu_pull_merge()}
				</button>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !upstream}
					title={!upstream ? reasonText('no_upstream') : m.gitcol_menu_push_force()}
					onclick={() => {
						moreMenuOpen = false;
						forcePushOpen = true;
					}}
				>
					{m.gitcol_menu_push_force()}
				</button>
				<div class="menu-divider"></div>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !baseRef || baseRef === branchName}
					title={!baseRef ? reasonText('no_base') : m.gitcol_menu_merge()}
					onclick={() => {
						moreMenuOpen = false;
						openMergeDialog();
					}}
				>
					{m.gitcol_menu_merge()}
				</button>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !capability?.compareUrl}
					title={!capability?.compareUrl ? m.gitcol_menu_create_pr_web_unavailable() : m.gitcol_menu_create_pr_web()}
					onclick={() => {
						moreMenuOpen = false;
						const url = capability?.compareUrl;
						if (url) void openExternalUrl(url);
					}}
				>
					{m.gitcol_menu_create_pr_web()}
				</button>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={running !== null || !branchName || branchIsPrimary || isDefault}
					title={branchIsPrimary ? reasonText('primary_branch') : m.gitcol_menu_delete()}
					onclick={() => {
						moreMenuOpen = false;
						openDeleteDialog();
					}}
				>
					{m.gitcol_menu_delete()}
				</button>
				<div class="menu-divider"></div>
				<button
					type="button"
					class="menu-row ui-press"
					disabled={refreshing || running !== null}
					onclick={() => {
						moreMenuOpen = false;
						void refreshAllExplicit();
					}}
				>
					{#if refreshing}<StatusMark status="running" />{:else}<IconRefresh />{/if}{m.gitcol_menu_refresh()}
				</button>
			</MenuButton>
		</div>

		{#if primary.reason && primary.reason !== 'running'}
			<div class="primary-reason" role="status">{reasonText(primary.reason)}</div>
		{/if}

		<GitActivity {work} />
		{#if prError}
			<div class="pr-read-warning" role="status">{prError}</div>
		{/if}

		{#if !detached && branchName}
			<div class="disclosure-block">
				<button
					type="button"
					class="section-toggle-row ui-press"
					aria-expanded={changesOpen}
					onclick={() => (changesOpen = !changesOpen)}
				>
					<span class="section-chevron" class:open={changesOpen} aria-hidden="true"><IconChevronDown /></span>
					<span>{m.gitcol_changes_title()}</span>
					{#if workingFiles.length > 0}{#key workingFiles.length}<span class="count-badge">{workingFiles.length}</span>{/key}{/if}
				</button>
				{#if changesOpen}
					<div class="disclosure-content" transition:trayFold>
						<CommitBox
							files={workingFiles}
							excluded={work.excluded}
							message={work.message}
							{suggesting}
							suggestDisabledReason={work.messageTouched ? m.gitcol_commit_no_overwrite() : null}
							committing={running === 'commit' || running === 'commit_push'}
							{commitBlockReason}
							{pushBlockReason}
							{selectedCount}
							hookError={work.hookError}
							onToggleFile={toggleFile}
							onMessage={onMessage}
							onSuggest={() => void suggestMessage()}
							onCommit={() => void commit(false)}
							onCommitAndPush={() => void commit(true)}
							onOpenDiff={(path) => onOpenWorkingDiff?.(path)}
						/>

						{#if hasBranchComparison(branchName, baseRef)}
							<div class="vs-base">
								<div class="section-label">{m.gitcol_vs_base_title()}</div>
								{#if diff?.unavailable}
									<div class="vs-base-line muted">{m.gitcol_vs_base_unavailable({ reason: diff.unavailable })}</div>
								{:else if diff}
									<div class="vs-base-line">
										{m.gitcol_vs_base({ ahead: diff.ahead, behind: diff.behind, base: baseRef ?? '' })}
										<span class="vs-diffstat">+{diff.additions} −{diff.deletions}</span>
									</div>
									{#if diff.commits.length > 0}
										<div class="branch-commits">
											{#each diff.commits as commit (commit.sha)}
												<div class="branch-commit" title={`${commit.author} · ${i18n.formatRelativeSeconds(commit.time, COMMIT_TIME_DATE)}`}>
													<span class="commit-hash">{commit.short}</span>
													<span class="commit-subject">{commit.subject}</span>
												</div>
											{/each}
										</div>
									{/if}
								{/if}
								<BranchChangesView
									{projectPath}
									machine={backend.machine}
									branch={branchName}
									baseRef={baseRef ?? ''}
									refreshToken={changesRefreshToken}
									onFileDiff={(path, options) => onOpenBranchDiff?.(path, options)}
								/>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if pr && !detached}
			<div class="disclosure-block">
				<button
					type="button"
					class="section-toggle-row ui-press"
					aria-expanded={prOpen}
					onclick={() => (prOpen = !prOpen)}
				>
					<span class="section-chevron" class:open={prOpen} aria-hidden="true"><IconChevronDown /></span>
					<span>{m.gitcol_pr_number({ number: pr.number })}</span>
					<span class="pr-inline-state" class:merged={pr.state === 'merged'} class:closed={pr.state === 'closed'}>
						{prStateLabel(pr.state)}
					</span>
					{#if pr.draft}<span class="pr-inline-draft">{m.gitcol_pr_draft()}</span>{/if}
				</button>
				{#if prOpen}
					<div class="disclosure-content" transition:trayFold>
						<PrCard
							{pr}
							busy={running !== null}
							refreshing={prLoading}
							mergeReason={prMergeReason}
							mergeMethod={prMergeMethod}
							onMerge={() => void mergePr()}
							onMethod={(method) => (prMergeMethod = method)}
							onOpen={(url) => void openRemote(url)}
							onRefresh={() => void refreshPr(true)}
						/>
					</div>
				{/if}
			</div>
		{/if}

		{#if backend.machine === LOCAL_MACHINE && remoteProvider === 'github' && !detached}
			<ActionsMonitor {projectPath} branch={branchName} />
		{/if}
	{/if}
	</div>

	<div class="history-region" class:with-snippet={Boolean(history)}>
		{#if history}
			<div class="history-snippet">{@render history?.(commits)}</div>
		{/if}

		{#if repoLoaded && ((incomingOpen && incoming.length > 0) || (outgoing.length > 0 && ahead > 0))}
			<div class="sync-commits" class:with-snippet={Boolean(history)}>
				{#if incomingOpen && incoming.length > 0}
					<div class="commit-section" transition:trayFold>
						<div class="section-label">{m.gitcol_incoming_title({ count: incoming.length })}</div>
						{#each incoming as c (c.hash)}
							<div class="incoming-row" title={`${c.author} · ${c.date}`}>
								{@render syncCommitFields(c)}
							</div>
						{/each}
					</div>
				{/if}

				{#if outgoing.length > 0 && ahead > 0}
					<div class="commit-section" transition:trayFold>
						<button type="button" class="section-toggle ui-press" aria-expanded={outgoingOpen} onclick={() => (outgoingOpen = !outgoingOpen)}>
							<span class="toggle-chevron" class:open={outgoingOpen} aria-hidden="true"><IconChevronDown /></span>
							{m.gitcol_outgoing_title({ count: outgoing.length })}
						</button>
						{#if outgoingOpen}
							{#each outgoing as c (c.hash)}
								<div class="incoming-row" transition:chatReveal={{ blur: 2 }} title={`${c.author} · ${c.date}`}>
									{@render syncCommitFields(c)}
								</div>
							{/each}
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		{#if repoLoaded}
			{#if history}
				{#if missingCommit && expandedCommit}
					<div class="empty" role="status">{m.gitcol_commit_missing({ hash: expandedCommit })}</div>
				{:else if focusedCommit}
					<div class="traditional-history focused-detail" transition:trayFold>
						<div class="focused-head">
							<span class="section-label">{m.gitcol_commit_details()}</span>
							<button
								type="button"
								class="focused-close ui-press"
								aria-label={m.common_close()}
								title={m.common_close()}
								onclick={() => (expandedCommit = null)}
							>
								<IconClose />
							</button>
						</div>
						<button
							type="button"
							class="commit-row ui-press"
							data-commit-hash={focusedCommit.hash}
							aria-expanded="true"
							onclick={() => (expandedCommit = null)}
							title={focusedCommit.hash}
						>
							<span class="commit-chevron expanded" aria-hidden="true"><IconChevronDown /></span>
							<div class="commit-info">
								<span class="commit-subject">{focusedCommit.subject}</span>
								<div class="commit-meta">
									<span class="commit-hash">{focusedCommit.short}</span>
									<span class="commit-author">· {focusedCommit.author}</span>
									<span class="commit-time">· {i18n.formatRelativeSeconds(focusedCommit.time, COMMIT_TIME_DATE)}</span>
								</div>
							</div>
						</button>
						{#if focusedCommit.files.length > 0}
							<div class="commit-files">
								<div class="tray-fold-inner">
									{@render commitFileRows(focusedCommit.files, focusedCommit.hash, focusedCommit.short)}
								</div>
							</div>
						{/if}
					</div>
				{/if}
			{:else}
				<div class="traditional-history">
					<div class="traditional-scroll">
						{#if lastCommit && !detached}
							<div class="commit-section">
								<div class="section-label">{m.git_last_commit()}</div>
								<button
									type="button"
									class="commit-row ui-press"
									data-commit-hash={lastCommit.hash}
									aria-expanded={expandedCommit === lastCommit.hash}
									onclick={() => toggleCommit(lastCommit!.hash)}
									title={lastCommit.hash}
								>
									<span class="commit-chevron" class:expanded={expandedCommit === lastCommit.hash} aria-hidden="true">
										<IconChevronDown />
									</span>
									<div class="commit-info">
										<span class="commit-subject">{lastCommit.subject}</span>
										<div class="commit-meta">
											<span class="commit-hash">{lastCommit.short}</span>
											<span class="commit-author">· {lastCommit.author}</span>
											<span class="commit-time">· {i18n.formatRelativeSeconds(lastCommit.time, COMMIT_TIME_DATE)}</span>
										</div>
									</div>
								</button>
								{#if commitLinger.shown === lastCommit.hash}
									<div class="commit-files" class:tray-in={!commitLinger.leaving} class:tray-out={commitLinger.leaving}>
										<div class="tray-fold-inner">
											{@render commitFileRows(lastCommit.files, lastCommit.hash, lastCommit.short)}
										</div>
									</div>
								{/if}
							</div>
						{/if}

						{#if commits.length > 1 && !detached}
							<div class="commit-section">
								<div class="section-label">{m.git_history()}</div>
								{#each commits.slice(1) as c (c.hash)}
									<button
										type="button"
										class="commit-row ui-press"
										data-commit-hash={c.hash}
										aria-expanded={expandedCommit === c.hash}
										onclick={() => toggleCommit(c.hash)}
										title={c.hash}
									>
										<span class="commit-chevron" class:expanded={expandedCommit === c.hash} aria-hidden="true">
											<IconChevronDown />
										</span>
										<div class="commit-info">
											<span class="commit-subject">{c.subject}</span>
											<div class="commit-meta">
												<span class="commit-hash">{c.short}</span>
												<span class="commit-time">· {i18n.formatRelativeSeconds(c.time, COMMIT_TIME_DATE)}</span>
											</div>
										</div>
									</button>
									{#if commitLinger.shown === c.hash}
										<div class="commit-files" class:tray-in={!commitLinger.leaving} class:tray-out={commitLinger.leaving}>
											<div class="tray-fold-inner">
												{@render commitFileRows(c.files, c.hash, c.short)}
											</div>
										</div>
									{/if}
								{/each}
							</div>
						{/if}
					</div>
				</div>
			{/if}
		{/if}
	</div>
</div>

<PullChoiceDialog
	open={work.pullChoiceOpen}
	branch={branchName}
	upstream={upstream ?? ''}
	{ahead}
	{behind}
	onChoose={choosePullStrategy}
	onCancel={() => (work.pullChoiceOpen = false)}
/>

<MergeDialog
	open={mergeDialogOpen}
	source={branchName}
	target={baseRef ?? ''}
	busy={running !== null}
	onConfirm={(mode) => void mergeLocal(mode)}
	onCancel={() => (mergeDialogOpen = false)}
/>

<CreatePrDialog
	open={createPrOpen}
	branch={branchName}
	base={baseRef ?? ''}
	title={prTitle}
	description={prBody}
	draft={prDraft}
	suggesting={prTextLoading}
	creating={running === 'pr_create'}
	error={prCreateError}
	onTitle={(text) => {
		prTitle = text;
		prTitleTouched = true;
	}}
	onBody={(text) => {
		prBody = text;
		prBodyTouched = true;
	}}
	onDraft={(value) => (prDraft = value)}
	onSuggest={() => void loadPrText()}
	onCreate={() => void submitPr()}
	onCancel={() => (createPrOpen = false)}
/>

<ConfirmDialog
	open={deleteDialogOpen}
	title={m.gitcol_delete_title({ branch: branchName })}
	message={m.gitcol_delete_body({ branch: branchName })}
	confirmLabel={deleteIgnoredFiles.length
		? m.lanestrip_delete_ignored_confirm()
		: m.gitcol_delete_confirm()}
	confirmDisabled={running === 'delete'}
	tone="danger"
	onConfirm={() => void deleteBranch()}
	onCancel={() => {
		deleteIgnoredFiles = [];
		deleteDialogOpen = false;
	}}
>
	{#if deleteIgnoredFiles.length}
		<IgnoredFilesWarning files={deleteIgnoredFiles} />
	{/if}
	{#if defaultRemote}
		<label class="delete-remote">
			<input type="checkbox" bind:checked={deleteRemote} />
			<span>{m.gitcol_delete_remote({ remote: defaultRemote.name })}</span>
		</label>
	{/if}
</ConfirmDialog>

<ConfirmDialog
	open={publishRemoteOpen}
	title={m.gitcol_publish_remote_title({ branch: branchName })}
	message={m.gitcol_publish_remote_body()}
	confirmLabel={m.gitcol_action_publish()}
	confirmDisabled={!publishRemoteChoice}
	onConfirm={() => {
		publishRemoteOpen = false;
		void publishTo(publishRemoteChoice);
	}}
	onCancel={() => (publishRemoteOpen = false)}
>
	<div class="remote-choices" role="radiogroup" aria-label={m.gitcol_publish_remote_title({ branch: branchName })}>
		{#each remotes as remote (remote.name)}
			<label class="remote-choice">
				<input
					type="radio"
					name="publish-remote"
					value={remote.name}
					checked={publishRemoteChoice === remote.name}
					onchange={() => (publishRemoteChoice = remote.name)}
				/>
				<span>{remote.name}</span>
			</label>
		{/each}
	</div>
</ConfirmDialog>

<ConfirmDialog
	open={forcePushOpen}
	title={m.gitcol_force_push_title()}
	message={m.gitcol_force_push_body({ branch: branchName })}
	confirmLabel={m.gitcol_force_push_confirm()}
	tone="danger"
	onConfirm={() => {
		forcePushOpen = false;
		void push(true);
	}}
	onCancel={() => (forcePushOpen = false)}
/>

<ConfirmDialog
	open={abortOpen}
	title={m.gitcol_operation_abort_title()}
	message={m.gitcol_operation_abort_body({ operation: operation ? operationLabel(operation) : '' })}
	confirmLabel={m.gitcol_operation_abort()}
	tone="danger"
	onConfirm={() => void abortOperation()}
	onCancel={() => (abortOpen = false)}
/>

<style>
	.git-panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		padding: 0;
		overflow: hidden;
		font-family: var(--font-ui);
	}

	.git-top {
		flex: 0 1 auto;
		min-height: 0;
		max-height: 55%;
		padding-top: var(--space-1);
		overflow-x: hidden;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}

	.history-region {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-height: 0;
		border-top: 1px solid var(--line);
	}

	.history-region:not(.with-snippet) {
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}

	.history-region.with-snippet {
		overflow: hidden;
	}

	.history-snippet {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}

	.traditional-history {
		display: flex;
		flex: 1 1 auto;
		flex-direction: column;
		min-height: 0;
	}

	.traditional-history.focused-detail {
		flex: 0 0 auto;
		max-height: 45%;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		border-top: 1px solid var(--line);
	}

	.sync-commits {
		display: flex;
		flex: 0 0 auto;
		flex-direction: column;
		min-height: 0;
	}

	.sync-commits.with-snippet {
		max-height: 30%;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		border-top: 1px solid var(--line);
	}

	.traditional-scroll {
		display: flex;
		flex-direction: column;
	}

	.focused-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding-right: var(--space-1);
	}

	.focused-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 13px;
	}

	.focused-close:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.focused-close:active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.section-toggle-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 5px var(--space-2);
		background: none;
		border: none;
		border-top: 1px solid var(--line);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 500;
		text-align: left;
		cursor: pointer;
	}

	.section-toggle-row:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.section-toggle-row:active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.section-chevron {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
		transform: rotate(-90deg);
	}

	.section-chevron.open {
		transform: rotate(0deg);
	}

	.disclosure-block {
		display: flex;
		flex-direction: column;
	}

	.disclosure-content {
		display: flex;
		flex-direction: column;
		padding-bottom: var(--space-1);
	}

	.count-badge {
		animation: rv-blur-in var(--dur-move) var(--ease-reveal) backwards;
		--blur: 2px;
		display: inline-flex;
		align-items: center;
		padding: 0 6px;
		border-radius: var(--radius-full);
		background: var(--bg-active);
		color: var(--ink-muted);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		line-height: 16px;
	}

	.pr-inline-state {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.pr-inline-state.merged {
		color: var(--success);
	}

	.pr-inline-state.closed {
		color: var(--ink-faint);
	}

	.pr-inline-draft {
		font-size: var(--text-caption);
		color: var(--warn);
	}

	.empty {
		padding: var(--space-2);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.reading-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}


	.git-error {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-2);
		padding: var(--space-2);
		border: 1px solid color-mix(in oklab, var(--danger) 30%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklab, var(--danger) 6%, transparent);
	}

	.git-error-text {
		font-size: var(--text-meta);
		color: var(--danger);
		line-height: 1.35;
		word-break: break-word;
	}

	.retry-btn {
		align-self: flex-start;
		height: 24px;
		font-size: var(--text-caption);
	}

	.primary-block {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-2) var(--space-2) 0;
	}

	.primary-btn {
		flex: 1;
		height: 30px;
		padding: 0 var(--space-2);
		font-size: var(--text-body);
		font-weight: 550;
	}

	:global(.more-trigger) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		padding: 0;
		color: var(--ink-muted);
	}

	.more-icon {
		display: inline-flex;
		--icon-size: 16px;
	}

	.menu-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 6px 8px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		cursor: pointer;
		text-align: left;
		--icon-size: 13px;
	}

	.menu-row:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.menu-row:focus-visible:not(:disabled) {
		background: var(--bg-active);
	}

	.menu-row:active:not(:disabled) {
		background: var(--bg-active);
	}

	.menu-row:disabled {
		color: var(--ink-faint);
		cursor: default;
	}

	.menu-divider {
		height: 1px;
		margin: var(--space-1) 0;
		background: var(--line);
	}

	.primary-reason {
		padding: 2px var(--space-2) 0;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		line-height: 1.3;
	}

	.pr-read-warning {
		padding: 2px var(--space-2) 0;
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.section-label {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: var(--space-2) var(--space-2) var(--space-1);
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-weight: 500;
	}

	.section-toggle {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: var(--space-1) var(--space-2);
		background: none;
		border: none;
		color: var(--ink-muted);
		font-size: var(--text-label);
		font-weight: 500;
		text-align: left;
		cursor: pointer;
	}

	.section-toggle:hover {
		background: var(--bg-hover);
	}

	.section-toggle:active {
		background: var(--bg-active);
	}

	.toggle-chevron {
		display: inline-flex;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.toggle-chevron.open {
		transform: rotate(180deg);
	}

	.commit-section {
		display: flex;
		flex-direction: column;
		padding-bottom: var(--space-1);
	}

	.incoming-row {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		padding: 2px var(--space-2);
		font-size: var(--text-meta);
		min-width: 0;
	}

	.incoming-row .commit-subject {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.commit-date {
		flex-shrink: 0;
		color: var(--ink-faint);
	}

	.commit-row {
		display: flex;
		align-items: flex-start;
		gap: 4px;
		margin: 1px var(--space-2);
		padding: 4px var(--space-1);
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink);
		cursor: pointer;
		text-align: left;
		width: calc(100% - var(--space-2) * 2);
	}

	.commit-row:hover {
		background: var(--bg-hover);
	}

	.commit-row:active {
		background: var(--bg-active);
	}

	.commit-chevron {
		display: inline-flex;
		margin-top: 2px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.commit-chevron.expanded {
		transform: rotate(180deg);
	}

	.commit-info {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
		flex: 1;
	}

	.commit-subject {
		font-size: var(--text-body);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.commit-meta {
		display: flex;
		gap: 3px;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
		min-width: 0;
	}

	.commit-hash {
		font-family: var(--font-mono);
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.commit-files {
		display: flex;
		flex-direction: column;
	}

	.file-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: calc(100% - var(--space-2) * 2);
		margin: 1px var(--space-2);
		padding: 3px var(--space-1);
		min-height: 26px;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink);
		cursor: pointer;
		text-align: left;
	}

	.file-row.sub {
		padding-left: var(--space-3);
	}

	.file-row:hover {
		background: var(--bg-hover);
	}

	.file-row:active {
		background: var(--bg-active);
	}

	.file-status {
		display: inline-flex;
		flex-shrink: 0;
	}

	.file-info {
		display: flex;
		align-items: baseline;
		gap: 6px;
		min-width: 0;
	}

	.file-name {
		font-size: var(--text-body);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.file-dir {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.vs-base {
		padding-bottom: var(--space-1);
		border-bottom: 1px solid var(--line);
	}

	.vs-base-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		padding: 0 var(--space-2);
		font-size: var(--text-meta);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.vs-base-line.muted {
		padding: var(--space-1) var(--space-2);
		color: var(--ink-faint);
	}

	.vs-diffstat {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.branch-commits {
		display: flex;
		flex-direction: column;
		margin-top: var(--space-1);
		max-height: 180px;
		overflow-y: auto;
	}

	.branch-commit {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		padding: 1px var(--space-2) 1px var(--space-4);
		font-size: var(--text-meta);
		min-width: 0;
	}

	.branch-commit .commit-subject {
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}


	.delete-remote {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
		font-size: var(--text-body);
		color: var(--ink);
		cursor: pointer;
	}

	.delete-remote input {
		accent-color: var(--brand-ink);
	}

	.remote-choices {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin-top: var(--space-2);
	}

	.remote-choice {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink);
		cursor: pointer;
	}

	.remote-choice input {
		accent-color: var(--brand-ink);
	}
</style>
