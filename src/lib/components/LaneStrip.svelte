<script lang="ts">
	// Barra dei rami (RAM-001, RAM-003, RAM-005, RAM-006, RAM-017).
	//
	// Ogni pill e' un ramo: la corsia (worktree o copia principale) e' solo la
	// sua collocazione. Le pill le deriva `branchPills` dai dati Git e dalle
	// corsie; qui restano le azioni, la rinomina in linea, i menu e i dialoghi.
	import { onMount, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import { projectSettle } from '#lib/stores/projectSettle.svelte.ts';
	import {
		laneOrchestrator,
		type BranchOpenReason
	} from '#lib/lanes/laneOrchestrator.svelte.ts';
	import { gitApiFor, isGitOpError } from '#lib/git/api.ts';
	import { deleteBranchFlow } from '#lib/git/branchDelete.ts';
	import { checkBranchDeleteConsent } from '#lib/git/branchDeleteGuard.ts';
	import { buildBranchPills, type BranchPill, type PeerBranchInput } from '#lib/lanes/branchPills.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { machineName, provenance } from '#lib/stores/projectMachines.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import {
		MAIN_LANE_ID,
		type LaneId,
		type ProjectId,
		type AgentLane
	} from '#lib/types/lanes.ts';
	import {
		IconGitBranch,
		IconLab,
		IconClose,
		IconDiff,
		IconPlus,
		IconChevronLeft,
		IconChevronRight,
		IconWarning,
		IconRename,
		IconTrash,
		IconPin,
		IconCheck,
		IconEyeOff
	} from '#lib/icons.ts';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import { laneCreations, type LaneCreation } from '#lib/lanes/laneCreations.svelte.ts';
	import {
		closeLane,
		deleteLabPrototype,
		deleteWorktreeLane,
		inspectUnintegratedWork,
		type LaneUnintegratedLoss
	} from '#lib/lanes/laneLifecycle.ts';
	import { openLabEntry } from '#lib/lanes/laneActions.ts';
	import { ignoredFilesFromError, ignoredFilesPreview } from '#lib/lanes/laneCleanup.ts';
	import {
		dialogForProject,
		dialogOwnerFor,
		dialogOwnedBy,
		type DialogOwner
	} from '#lib/lanes/projectDialog.ts';
	import { renameLane, LANE_TITLE_MAX } from '#lib/lanes/laneNaming.ts';
	import { labApiFor } from '#lib/lab/api.ts';
	import {
		recordAllowlistDecision,
		reviewProjectProfile,
		type ProjectProfileReview
	} from '#lib/lanes/laneProfile.ts';
	import type { LaneProcessInfo } from '#lib/lanes/processSupervisor.ts';
	import { agentLanes } from '#lib/lanes/agentLanes.svelte.ts';
	import { badgeReveal } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import BranchPanel from './BranchPanel.svelte';
	import LaneDispatchDialog from './LaneDispatchDialog.svelte';
	import LaneProfileDialog from './LaneProfileDialog.svelte';
	import {
		answerAfterMergeDialog,
		dismissAfterMergeDialog,
		subscribeAfterMergeDialog,
		type AfterMergeDeleteRequest
	} from '#lib/git/afterMerge.ts';

	let {
		project,
		onReviewLane,
		onOpenCopy
	}: {
		project: Project;
		onReviewLane?: (lane: AgentLane | LaneRecord) => void;
		/** Apre una corsia che vive su un'altra copia: passaggio con velo (R-MI-85). */
		onOpenCopy: (projectId: string, laneId: string) => void | Promise<void>;
	} = $props();

	let tablistTrackEl = $state<HTMLElement | null>(null);
	let tablistEl = $state<HTMLElement | null>(null);
	let canScrollLeft = $state(false);
	let canScrollRight = $state(false);
	let branchPanelOpen = $state(false);
	let inlineError = $state<string | null>(null);

	/** Stato di rinomina in linea col doppio click. */
	let renamingKey = $state<string | null>(null);
	let renameDraft = $state('');
	let renameInputEl = $state<HTMLInputElement | null>(null);

	/** Profilo tecnico in attesa del consenso una tantum sui file locali (W10). */
	let profileReview = $state<{ owner: DialogOwner; review: ProjectProfileReview } | null>(null);

	let newBranchOpen = $state(false);
	let newBranchOwner = $state<DialogOwner | null>(null);
	let newBranchName = $state('');
	let newBranchBase = $state('');
	let newBranchWithAgent = $state(false);
	let newBranchBusy = $state(false);
	let newBranchError = $state<string | null>(null);
	let pendingNewBranch = $state<{
		owner: DialogOwner;
		name: string;
		base: string;
		withAgent: boolean;
	} | null>(null);

	/** Dialogo di eliminazione del ramo (RAM-015). */
	let branchDeleteTarget = $state<{
		owner: DialogOwner;
		pill: BranchPill;
		alsoRemote: boolean;
		busy: boolean;
		error: string | null;
		/** Integrazione verificata nell'ultima lettura: decide l'avviso mostrato. */
		merged: boolean;
		/** Cima per cui l'avviso di commit non integrati e' gia' stato mostrato. */
		warnedTip: string | null;
		/** Il ramo locale e' gia' sparito: e' fallita solo l'eventuale parte remota. */
		localDeleted?: boolean;
		/** File ignorati da eliminare col ramo: serve la conferma esplicita. */
		ignoredFiles?: string[];
	} | null>(null);

	/** Domanda dopo merge/PR, aperta anche dalla colonna Git. */
	let afterMergeRequest = $state<AfterMergeDeleteRequest | null>(null);
	let afterMergeAlsoRemote = $state(false);
	let afterMergeBusy = $state(false);
	let afterMergeError = $state<string | null>(null);

	/** Corsia la cui eliminazione e' bloccata da processi vivi. */
	let processBlock = $state<{
		owner: DialogOwner;
		laneId: LaneId;
		title: string;
		processes: LaneProcessInfo[];
		discardUnintegrated: boolean;
		branch?: string;
		adopted?: boolean;
		loss?: LaneUnintegratedLoss | null;
		ignoredFiles?: string[];
	} | null>(null);

	/** Bersaglio del dialogo di eliminazione definitiva di prototipo/corsia. */
	let deleteConfirmTarget = $state<{
		owner: DialogOwner;
		laneId: LaneId;
		title: string;
		branch?: string;
		prototypeId?: string;
		loss?: LaneUnintegratedLoss | null;
		adopted?: boolean;
		ignoredFiles?: string[];
	} | null>(null);
	let cleanupPending = $state<Record<string, string>>({});
	let deleteError = $state<string | null>(null);
	let creationError = $state<{
		id: string;
		kind: 'lane' | 'prototype';
		anchor: HTMLElement;
	} | null>(null);

	const creationFailure = $derived.by(() => {
		const target = creationError;
		return target ? laneCreations.items.find((item) => item.id === target.id) ?? null : null;
	});

	const projectLanes = $derived(laneStore.lanesFor(project.id as ProjectId));
	const overview = $derived(branchStore.overviewFor(project));
	const branchEntry = $derived(branchStore.entryFor(project));
	const prefs = $derived(laneStore.branchPrefs[project.id] ?? {});
	const machine = $derived((project.machineId ?? LOCAL_MACHINE) as typeof LOCAL_MACHINE);

	type BranchOpenNoticeReason = BranchOpenReason | 'error';

	const copies = $derived(provenance(project).copies);
	const siblings = $derived(
		copies
			.filter((copy) => copy.project.id !== project.id)
			.flatMap((copy) =>
				laneStore
					.lanesFor(copy.project.id as ProjectId)
					.filter(
						(lane) =>
							lane.laneId !== MAIN_LANE_ID &&
							lane.status !== 'archived' &&
							lane.status !== 'closed' &&
							(lane.kind === 'lab' || !lane.branch)
					)
					.map((lane) => ({ copy, lane, key: `${copy.project.id}:${lane.laneId}` }))
			)
	);

	/** Copie peer: corsie materializzate e rami `OnlyPeer` della sincronizzazione. */
	const peers = $derived.by((): PeerBranchInput[] => {
		const entries: PeerBranchInput[] = [];
		for (const copy of copies) {
			if (copy.project.id === project.id) continue;
			for (const lane of laneStore.lanesFor(copy.project.id as ProjectId)) {
				if (!lane.branch || lane.status === 'archived') continue;
				entries.push({
					branch: lane.branch,
					machineId: copy.machineId,
					machineName: copy.name,
					online: copy.online,
					projectId: copy.project.id,
					laneId: lane.laneId
				});
			}
		}
		try {
			for (const branch of copySyncStore.pendingBranches(project)) {
				if (branch.state !== 'onlyPeer') continue;
				entries.push({
					branch: branch.name,
					machineId: branch.peer,
					machineName: machineName(branch.peer),
					online: true,
					onlyPeer: true
				});
			}
		} catch {
			// Progetto remoto o sincronizzazione non avviata: la barra vive lo stesso.
		}
		const seen = new Set<string>();
		return entries.filter((entry) => {
			const key = `${entry.machineId}\u0000${entry.branch}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	});

	const mainSnapshot = $derived(project.canonicalProjectPath
		? gitStateStore.snapshotFor(project.canonicalProjectPath, machine)
		: null);

	// Un checkout fatto dall'agente o dal terminale non passa da openBranch.
	// Anche senza watcher, il controllo periodico di HEAD riallinea la barra.
	const primaryHead = $derived(mainSnapshot?.branch);
	$effect(() => {
		const head = primaryHead;
		const owner = project;
		if (head === undefined) return;
		untrack(() => {
			const known = branchStore.overviewFor(owner);
			if (known && (known.primaryBranch ?? '') !== head) void branchStore.refresh(owner, true);
		});
	});

	const dirtyBranches = $derived.by((): string[] => {
		const dirty = new Set<string>();
		if (mainSnapshot?.hasUncommitted && mainSnapshot.branch) dirty.add(mainSnapshot.branch);
		for (const lane of projectLanes) {
			if (lane.laneId === MAIN_LANE_ID || !lane.branch || !lane.workspacePath) continue;
			const snapshot = gitStateStore.snapshotFor(lane.workspacePath, machine);
			if (snapshot?.hasUncommitted) dirty.add(lane.branch);
		}
		return [...dirty];
	});

	const hiddenBranches = $derived(branchStore.hiddenBranches(project));
	const pills = $derived(
		buildBranchPills({
			overview,
			lanes: projectLanes,
			activeLaneId: project.lane.laneId,
			branchPrefs: prefs,
			peers,
			dirtyBranches,
			dismissedBranches: hiddenBranches
		})
	);
	const fallbackPrimaryLabel = $derived(
		primaryHead || projectLanes.find((lane) => lane.laneId === MAIN_LANE_ID)?.branch ||
			m.lanestrip_tab_main()
	);

	let rovingKey = $state<string>(MAIN_LANE_ID);
	const activePillKey = $derived(pills.visible.find((pill) => pill.isActive)?.key ?? project.lane.laneId);

	$effect(() => {
		// Le cartelle dei worktree cambiano con le corsie: il token tiene
		// aggiornati i percorsi degli eventi, `untrack` evita il giro sull'entry.
		const owner = project;
		void owner.canonicalProjectPath;
		void owner.machineId;
		for (const lane of projectLanes) void lane.workspacePath;
		// Una tessera solo attraversata mostra i rami gia' noti senza
		// rileggerli: la lettura parte quando ci si ferma (PERF-017).
		if (projectSettle.id !== owner.id) return;
		untrack(() => branchStore.ensure(owner));
	});

	$effect(() => {
		rovingKey = activePillKey;
	});

	onMount(() => {
		const unsubscribe = subscribeAfterMergeDialog((request) => {
			if (request) {
				afterMergeRequest = request;
				afterMergeAlsoRemote = false;
				afterMergeError = null;
			} else if (!afterMergeBusy) {
				afterMergeRequest = null;
			}
		});
		return unsubscribe;
	});

	function updateScrollState() {
		if (!tablistTrackEl) return;
		const { scrollLeft, scrollWidth, clientWidth } = tablistTrackEl;
		canScrollLeft = scrollLeft > 2;
		canScrollRight = scrollLeft + clientWidth < scrollWidth - 2;
	}

	function scrollTabs(delta: number) {
		if (!tablistTrackEl) return;
		tablistTrackEl.scrollBy({ left: delta, behavior: motionReduced() ? 'auto' : 'smooth' });
	}

	function revealTab(tab: HTMLElement | null) {
		if (!tab) return;
		tab.scrollIntoView({
			behavior: motionReduced() ? 'auto' : 'smooth',
			block: 'nearest',
			inline: 'nearest'
		});
	}

	let revealedPillKey = '';
	$effect(() => {
		// Solo il cambio di pill attiva deve far scorrere la barra: il roaming
		// da frecce ha gia' fatto `revealTab` e non deve forzare un'altra
		// misura di layout (PERF-020). Lo scorrimento parte dopo il primo
		// disegno: nell'effetto forzerebbe il layout prima che la chat nuova
		// sia dipinta (profilo del cambio corsia).
		const key = activePillKey;
		if (!tablistTrackEl || !key || key === revealedPillKey) return;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const frame = requestAnimationFrame(() => {
			timer = setTimeout(() => {
				timer = null;
				const tab =
					tablistTrackEl
						? Array.from(tablistTrackEl.querySelectorAll<HTMLElement>('[data-pill-key]')).find(
								(el) => el.dataset.pillKey === key
							) ?? null
						: null;
				if (!tab) return;
				revealedPillKey = key;
				revealTab(tab);
			}, 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			if (timer !== null) clearTimeout(timer);
		};
	});

	$effect(() => {
		const _ = pills.visible.length + siblings.length + laneCreations.items.length;
		const timer = setTimeout(updateScrollState, 50);
		return () => clearTimeout(timer);
	});

	function labelFor(pill: BranchPill): string {
		if (pill.detached) return m.lanestrip_branch_detached();
		return pill.kind === 'lab' ? pill.title : pill.name;
	}

	/**
	 * I dettagli di collocazione e stato stanno nel tooltip: la barra resta
	 * leggibile e la prima pill mostra solo il nome (RAM-019).
	 */
	function pillTooltip(pill: BranchPill): string {
		if (pill.kind === 'lab') return pill.title;
		const details: string[] = [];
		if (pill.detached) {
			details.push(m.lanestrip_branch_detached());
		} else {
			if (pill.isPrimary) details.push(m.lanestrip_primary_chat());
			else if (pill.laneId) details.push(m.lanestrip_independent_chat());
			else if (pill.placement === 'worktree') details.push(m.lanestrip_branch_badge_worktree());
			else if (!pill.peerOnly) details.push(m.lanestrip_unassigned_branch());
			if (pill.isDefault) details.push(m.branches_default_badge());
			if (pill.ahead > 0 || pill.behind > 0) {
				details.push(
					m.branches_track_summary({ ahead: pill.ahead, behind: pill.behind })
				);
			}
			if (pill.dirty) details.push(m.branches_dirty());
			if (pill.merged) details.push(m.branches_merged());
			if (pill.peers.length > 0) {
				details.push(
					m.lanestrip_pill_machines({
						machines: pill.peers.map((peer) => peer.machineName).join(', ')
					})
				);
			}
		}
		return [labelFor(pill), ...details].join(' · ');
	}

	/** Aprire un ramo lo rimette in barra: il nascosto era solo visibilita'. */
	function revealInBar(branch: string | null | undefined) {
		if (branch) branchStore.showBranch(project, branch);
	}

	function reasonText(pill: BranchOpenNoticeReason): string {
		switch (pill) {
			case 'agent':
				return m.branch_notice_reason_agent();
			case 'sync':
				return m.branch_notice_reason_sync();
			case 'dirty':
				return m.branch_notice_reason_dirty();
			case 'busy_process':
				return m.branch_notice_reason_busy_process();
			case 'operation_in_progress':
				return m.branch_notice_reason_operation();
			case 'checked_out_elsewhere':
				return m.branch_notice_reason_checked_out();
			case 'requested':
				return m.branch_notice_reason_requested();
			default:
				return '';
		}
	}

	function showError(error: unknown) {
		inlineError = isGitOpError(error) ? error.message : String(error);
	}

	async function selectPrimary() {
		if (project.lane.laneId === MAIN_LANE_ID) return;
		inlineError = null;
		try {
			await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
		} catch (error) {
			showError(error);
		}
	}

	async function openPill(pill: BranchPill) {
		inlineError = null;
		revealInBar(pill.branch);
		try {
			if (pill.kind === 'lab' && pill.laneId) {
				await laneOrchestrator.switchLane(project.id as ProjectId, pill.laneId as LaneId);
				return;
			}
			if (pill.detached) {
				await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
				return;
			}
			if (!pill.branch) return;
			if (pill.peerOnly) {
				await openPeerBranch(pill.name);
				return;
			}
			await laneOrchestrator.openBranch(project, pill.branch, {
				primaryBranch: overview?.primaryBranch ?? null
			});
		} catch (error) {
			showError(error);
		}
	}

	async function openPillByName(branch: string) {
		inlineError = null;
		revealInBar(branch);
		try {
			await laneOrchestrator.openBranch(project, branch, {
				primaryBranch: overview?.primaryBranch ?? null
			});
		} catch (error) {
			showError(error);
		}
	}

	async function openPeer(peer: PeerBranchInput) {
		if (peer.projectId && peer.laneId) {
			await onOpenCopy(peer.projectId, peer.laneId);
			return;
		}
		// Mai creare il ramo in silenzio: senza una collocazione qui si spiega
		// dove vive e si lascia l'azione esplicita «Apri qui».
		await openPeerBranch(peer.branch);
	}

	async function openPeerHere(branch: string) {
		const remote = overview?.remoteBranches.find(
			(candidate) => candidate.ref === `${candidate.remote}/${branch}`
		);
		if (remote) {
			await trackRemote(remote.ref);
			return;
		}
		await openPeerBranch(branch);
	}

	async function pinBranch(branch: string, pinned: boolean) {
		try {
			await laneStore.setBranchPinned(
				project.id as ProjectId,
				branch,
				pinned,
				pinned ? Date.now() : Number.MAX_SAFE_INTEGER
			);
			// Fissare un ramo significa volerlo in barra: la chiusura cade.
			if (pinned) await showBranchInBar(branch);
		} catch (error) {
			showError(error);
		}
	}

	/**
	 * Rimettere un ramo in barra dall'elenco completo. Se la sua corsia era
	 * stata chiusa, torna attiva senza comandi Git: il worktree e il ramo sono
	 * rimasti intatti, cambia solo la visibilita' (RAM-020).
	 */
	async function showBranchInBar(branch: string) {
		const closed = projectLanes.find(
			(lane) => lane.kind === 'git' && lane.branch === branch && lane.status === 'closed'
		);
		if (closed) {
			try {
				// Riusa il worktree se c'e' ancora, altrimenti lo ricrea dal ramo:
				// non basta riattivare il record o la vista punterebbe a una
				// cartella sparita.
				await laneStore.reopenLane(project, closed.laneId as LaneId);
				await branchStore.refresh(project, true);
			} catch (error) {
				showError(error);
				return;
			}
		}
		branchStore.showBranch(project, branch);
	}

	async function openPeerBranch(branch: string) {
		const peer = peers.find((entry) => entry.branch === branch && entry.projectId && entry.laneId);
		if (peer?.projectId && peer.laneId) {
			await onOpenCopy(peer.projectId, peer.laneId);
			return;
		}
		const machineLabel = peers.find((entry) => entry.branch === branch)?.machineName ?? '?';
		inlineError = m.branch_notice_peer_only({ branch, machine: machineLabel });
	}

	async function trackRemote(remoteRef: string) {
		if (!project.canonicalProjectPath) return;
		inlineError = null;
		try {
			const tracked = await gitApiFor(machine).trackBranch(project.canonicalProjectPath, remoteRef);
			await branchStore.refresh(project, true);
			revealInBar(tracked.name);
			await laneOrchestrator.openBranch(project, tracked.name, {
				primaryBranch: overview?.primaryBranch ?? null
			});
		} catch (error) {
			showError(error);
		}
	}

	async function openInWorktree(pill: BranchPill) {
		if (!pill.branch) return;
		inlineError = null;
		revealInBar(pill.branch);
		try {
			// La corsia `main` (anche con un ramo vecchio) e le corsie chiuse non
			// sono un worktree vivo: il ramo va riaperto o materializzato.
			const lane = projectLanes.find(
				(candidate) =>
					candidate.kind === 'git' &&
					candidate.laneId !== MAIN_LANE_ID &&
					candidate.status !== 'closed' &&
					candidate.status !== 'archived' &&
					candidate.branch === pill.branch
			);
			if (lane) {
				await laneOrchestrator.switchLane(project.id as ProjectId, lane.laneId);
				return;
			}
			await laneOrchestrator.openBranch(project, pill.branch, {
				forceWorktree: true,
				primaryBranch: overview?.primaryBranch ?? null
			});
			await branchStore.refresh(project, true);
		} catch (error) {
			showError(error);
		}
	}

	async function bringToPrimary(pill: BranchPill) {
		if (!pill.branch) return;
		inlineError = null;
		revealInBar(pill.branch);
		try {
			await laneOrchestrator.bringBranchToPrimary(project, pill.branch);
		} catch (error) {
			showError(error);
		}
	}

	async function togglePin(pill: BranchPill) {
		try {
			await laneStore.setBranchPinned(
				project.id as ProjectId,
				pill.name,
				!pill.isPinned,
				pill.isPinned ? Number.MAX_SAFE_INTEGER : Date.now()
			);
		} catch (error) {
			showError(error);
		}
	}

	/**
	 * Chiudere una pill non elimina nulla (RAM-020): la corsia va in `closed`
	 * con il worktree intatto, il ramo senza corsia viene solo tolto dalla
	 * barra. In entrambi i casi si riapre dall'elenco completo.
	 */
	async function closePill(pill: BranchPill) {
		inlineError = null;
		const lane = pill.lane;
		if (!lane || lane.laneId === MAIN_LANE_ID) {
			await hidePill(pill);
			return;
		}
		const owner = project;
		if (lane.kind === 'git' && laneOrchestrator.laneAgentState(owner, lane.laneId) === 'working') {
			inlineError = m.lane_landing_agent_busy();
			return;
		}
		if (lane.status === 'integrating') {
			inlineError = m.lanereview_integrating();
			return;
		}
		try {
			const outcome = await closeLane(owner.id as ProjectId, lane.laneId as LaneId);
			if (outcome.kind === 'failed') {
				inlineError = outcome.message;
				return;
			}
			if (pill.branch && pill.isPinned) await laneStore.setBranchPinned(owner.id as ProjectId, pill.branch, false);
		} catch (error) {
			showError(error);
		}
	}

	/** Chiudere un ramo senza corsia e' solo visibilita': nessun comando Git. */
	async function hidePill(pill: BranchPill) {
		if (!pill.branch || pill.isPrimary || pill.peerOnly) return;
		await hidePillByName(pill.branch, pill.isPinned);
	}

	/** Chiusura dalla barra o dal pannello: nessun comando Git, solo visibilita'. */
	async function hidePillByName(branch: string, pinned = prefs[branch]?.pinned === true) {
		inlineError = null;
		try {
			if (pinned) {
				// Il pin vince sulla chiusura: toglierlo evita una pill nascosta
				// che pero' resta fissata (e inspiegabilmente visibile al riavvio).
				await laneStore.setBranchPinned(project.id as ProjectId, branch, false);
			}
			branchStore.hideBranch(project, branch);
		} catch (error) {
			showError(error);
		}
	}

	function requestDeleteBranch(pill: BranchPill) {
		if (!pill.branch || pill.isPrimary || pill.isDefault) return;
		const info = overview?.branches.find((candidate) => candidate.name === pill.branch);
		const tip = info?.tip ?? null;
		const merged = pill.merged;
		branchDeleteTarget = {
			owner: dialogOwnerFor(project),
			pill,
			alsoRemote: false,
			busy: false,
			error: null,
			merged,
			warnedTip: merged ? null : tip
		};
	}

	async function executeDeleteBranch() {
		const target = dialogForProject(branchDeleteTarget, project);
		if (!target || !target.pill.branch || !project.canonicalProjectPath) {
			branchDeleteTarget = null;
			return;
		}
		const ownerProject = project;
		const ownerMachine = (ownerProject.machineId ?? LOCAL_MACHINE) as typeof LOCAL_MACHINE;
		const canonical = project.canonicalProjectPath;
		target.busy = true;
		target.error = null;
		try {
			// Rilegge integrazione e cima alla conferma (RAM-015): il force e
			// l'assenza di avviso valgono solo per lo stato che l'utente vede.
			const currentOverview = await gitApiFor(ownerMachine).overview(canonical);
			if (!dialogOwnedBy(target.owner, project)) {
				branchDeleteTarget = null;
				return;
			}
			const info = currentOverview.branches.find(
				(candidate) => candidate.name === target.pill.branch
			);
			if (!info) {
				target.error = m.gitcol_err_generic();
				target.busy = false;
				return;
			}
			const check = checkBranchDeleteConsent(
				{ tip: info.tip, merged: info.mergedIntoBase },
				{ warnedTip: target.warnedTip }
			);
			if (check.action === 'warn') {
				// Una cima nuova non e' quella per cui l'avviso era mostrato:
				// si aggiorna il dialogo e si attende un'altra conferma.
				branchDeleteTarget = {
					...target,
					merged: false,
					warnedTip: check.tip,
					busy: false,
					error: null
				};
				return;
			}
			const remote =
				currentOverview.remotes.find((item) => item.name === 'origin')?.name ??
				currentOverview.remotes[0]?.name ??
				null;
			const result = await deleteBranchFlow(ownerProject, target.pill.branch, {
				force: check.force,
				remote: target.alsoRemote && remote ? remote : null,
				discardIgnored: Boolean(target.ignoredFiles?.length)
			});
			if (result.remoteError) {
				target.localDeleted = true;
				target.error = result.remoteError;
				target.busy = false;
				await branchStore.refresh(ownerProject, true);
				return;
			}
			branchDeleteTarget = null;
			await branchStore.refresh(ownerProject, true);
		} catch (error) {
			if (!dialogOwnedBy(target.owner, project)) {
				branchDeleteTarget = null;
				return;
			}
			if (isGitOpError(error) && error.code === 'ignored_files') {
				branchDeleteTarget = {
					...target,
					ignoredFiles: ignoredFilesFromError(error),
					error: null,
					busy: false
				};
				return;
			}
			target.error = isGitOpError(error) ? error.message : String(error);
			target.busy = false;
		}
	}

	function deleteRemote(): string | null {
		return (
			overview?.remotes.find((remote) => remote.name === 'origin')?.name ??
			overview?.remotes[0]?.name ??
			null
		);
	}

	// Il browser consegna il primo click prima di sapere se sara' doppio.
	// Non iniziare un checkout che non potremmo annullare alla rinomina.
	let pendingOpen: ReturnType<typeof setTimeout> | undefined;
	let pendingKey = $state<string | null>(null);
	function cancelOpen() {
		clearTimeout(pendingOpen);
		pendingOpen = undefined;
		pendingKey = null;
	}

	$effect(() => {
		void project.id;
		void project.machineId;
		void project.lane.laneId;
		// Un dialogo distruttivo o di creazione appartiene al progetto che lo
		// ha aperto: se il progetto attivo cambia si chiude senza agire.
		untrack(() => {
			if (branchDeleteTarget && !dialogOwnedBy(branchDeleteTarget.owner, project)) {
				branchDeleteTarget = null;
			}
			if (deleteConfirmTarget && !dialogOwnedBy(deleteConfirmTarget.owner, project)) {
				deleteConfirmTarget = null;
			}
			if (processBlock && !dialogOwnedBy(processBlock.owner, project)) {
				processBlock = null;
			}
			if (profileReview && !dialogOwnedBy(profileReview.owner, project)) {
				profileReview = null;
			}
			if (pendingNewBranch && !dialogOwnedBy(pendingNewBranch.owner, project)) {
				pendingNewBranch = null;
			}
			if (
				newBranchOpen &&
				(!newBranchOwner || !dialogOwnedBy(newBranchOwner, project))
			) {
				newBranchOpen = false;
				newBranchOwner = null;
				newBranchName = '';
				newBranchError = null;
				newBranchBusy = false;
			}
		});
		return cancelOpen;
	});

	function selectPill(event: MouseEvent, pill: BranchPill) {
		cancelOpen();
		if (event.detail === 0 || pill.detached) {
			void openPill(pill);
			return;
		}
		pendingKey = pill.key;
		pendingOpen = setTimeout(() => {
			cancelOpen();
			const current = pills.visible.find(item => item.key === pill.key);
			if (current) void openPill(current);
		}, 400);
	}

	function startRename(pill: BranchPill) {
		if (pill.detached) return;
		renamingKey = pill.key;
		renameDraft = pill.kind === 'lab' ? pill.title : pill.name;
		setTimeout(() => {
			renameInputEl?.focus();
			renameInputEl?.select();
		}, 10);
	}

	function cancelRename() {
		renamingKey = null;
		renameDraft = '';
	}

	async function commitRename(pill: BranchPill) {
		if (renamingKey !== pill.key) return;
		const next = renameDraft.trim();
		renamingKey = null;
		renameDraft = '';
		if (!next) return;
		if (pill.kind === 'lab') {
			if (pill.laneId) {
				await renameLane(project.id as ProjectId, pill.laneId as LaneId, next).catch(showError);
			}
			return;
		}
		if (next === pill.name) return;
		await laneOrchestrator.renameBranch(project, pill.name, next).catch(showError);
	}

	function handleContextMenu(event: MouseEvent, pill: BranchPill) {
		cancelOpen();
		event.preventDefault();
		event.stopPropagation();
		const items: ContextMenuEntry[] = [];

		items.push({
			kind: 'item',
			label: m.lanestrip_action_open(),
			icon: IconGitBranch,
			run: () => void openPill(pill)
		});

		if (pill.kind === 'lab') {
			items.push({
				kind: 'item',
				label: m.lanestrip_action_rename(),
				icon: IconRename,
				run: () => startRename(pill)
			});
			items.push({
				kind: 'item',
				label: m.lanestrip_action_close(),
				icon: IconClose,
				run: () => void closePill(pill)
			});
			if (pill.lane?.labPrototypeId) {
				const prototypeId = pill.lane.labPrototypeId;
				items.push({ kind: 'separator' });
				items.push({
					kind: 'item',
					label: m.lanestrip_action_delete_prototype(),
					icon: IconTrash,
					danger: true,
					run: () => requestDeletePrototype(pill.laneId as LaneId, pill.title, prototypeId)
				});
			}
			contextMenu.open(event, { label: labelFor(pill), items, invoker: event.currentTarget as HTMLElement });
			return;
		}

		if (pill.detached) {
			contextMenu.open(event, { label: labelFor(pill), items, invoker: event.currentTarget as HTMLElement });
			return;
		}

		if (pill.peerOnly) {
			const remote = overview?.remoteBranches.find(
				(candidate) => candidate.ref === `${candidate.remote}/${pill.name}`
			);
			if (remote) {
				items.push({
					kind: 'item',
					label: m.branches_open_here(),
					icon: IconGitBranch,
					run: () => void trackRemote(remote.ref)
				});
			}
			items.push({
				kind: 'item',
				label: pill.isPinned ? m.lanestrip_action_unpin() : m.lanestrip_action_pin(),
				icon: IconPin,
				run: () => void togglePin(pill)
			});
			contextMenu.open(event, { label: labelFor(pill), items, invoker: event.currentTarget as HTMLElement });
			return;
		}

		if (!pill.isPrimary && (pill.placement !== 'worktree' || !pill.hasWorktree)) {
			items.push({
				kind: 'item',
				label: m.lanestrip_action_open_worktree(),
				icon: IconGitBranch,
				run: () => void openInWorktree(pill)
			});
		}
		if (pill.hasWorktree && pill.lane && pill.laneId !== MAIN_LANE_ID) {
			items.push({
				kind: 'item',
				label: m.lanestrip_action_bring_primary(),
				icon: IconGitBranch,
				run: () => void bringToPrimary(pill)
			});
			items.push({
				kind: 'item',
				label: m.lanestrip_action_close_worktree(),
				icon: IconClose,
				run: () => void closePill(pill)
			});
		}
		items.push({ kind: 'separator' });
		items.push({
			kind: 'item',
			label: m.lanestrip_action_rename(),
			icon: IconRename,
			run: () => startRename(pill)
		});
		items.push({
			kind: 'item',
			label: pill.isPinned ? m.lanestrip_action_unpin() : m.lanestrip_action_pin(),
			icon: IconPin,
			run: () => void togglePin(pill)
		});
		if (!pill.isPrimary && !pill.lane) {
			// Ramo senza corsia: chiudere significa togliere dalla barra, senza
			// toccare Git e senza perdere il lavoro. Si riapre dall'elenco.
			items.push({
				kind: 'item',
				label: m.lanestrip_action_hide(),
				icon: IconEyeOff,
				run: () => void hidePill(pill)
			});
		}
		items.push({ kind: 'separator' });
		const protectedBranch = pill.isPrimary || pill.isDefault;
		items.push({
			kind: 'item',
			label: m.lanestrip_action_delete_branch(),
			icon: IconTrash,
			danger: true,
			disabled: protectedBranch,
			hint: protectedBranch ? m.lanestrip_branch_delete_protected() : undefined,
			run: () => requestDeleteBranch(pill)
		});

		contextMenu.open(event, { label: labelFor(pill), items, invoker: event.currentTarget as HTMLElement });
	}

	function requestDeletePrototype(laneIdValue: LaneId, title: string, prototypeId: string) {
		deleteError = null;
		deleteConfirmTarget = {
			owner: dialogOwnerFor(project),
			laneId: laneIdValue,
			title,
			prototypeId
		};
	}

	function handleTablistKeydown(event: KeyboardEvent) {
		cancelOpen();
		if (!tablistEl) return;
		const tabs = Array.from(
			tablistEl.querySelectorAll<HTMLButtonElement>('button[role="tab"][data-pill-key]')
		);
		if (tabs.length === 0) return;

		const currentIndex = tabs.findIndex((el) => el.getAttribute('data-pill-key') === rovingKey);
		let nextIndex = currentIndex;
		if (event.key === 'ArrowRight') {
			event.preventDefault();
			nextIndex = (currentIndex + 1) % tabs.length;
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
		} else if (event.key === 'Home') {
			event.preventDefault();
			nextIndex = 0;
		} else if (event.key === 'End') {
			event.preventDefault();
			nextIndex = tabs.length - 1;
		} else {
			return;
		}
		const targetTab = tabs[nextIndex];
		if (targetTab) {
			const nextKey = targetTab.getAttribute('data-pill-key');
			if (nextKey) {
				rovingKey = nextKey;
				targetTab.focus({ preventScroll: true });
				revealTab(targetTab);
			}
		}
	}

	function handleNewMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		const invoker = event.currentTarget as HTMLElement;
		const items: ContextMenuEntry[] = [];
		if (!project.external) {
			items.push({
				kind: 'item',
				label: m.lanestrip_new_branch(),
				icon: IconGitBranch,
				disabled: !project.canonicalProjectPath,
				run: () => openNewBranchDialog(false)
			});
			items.push({
				kind: 'item',
				label: m.lanestrip_new_branch_agent(),
				icon: IconGitBranch,
				disabled: !project.canonicalProjectPath,
				run: () => openNewBranchDialog(true)
			});
		}
		if (project.canonicalProjectPath) {
			items.push({
				kind: 'item',
				label: m.lanestrip_new_prototype(),
				icon: IconLab,
				run: () => createPrototype()
			});
		}
		items.push({ kind: 'separator' });
		items.push({
			kind: 'item',
			label: m.lanestrip_all_branches(),
			icon: IconGitBranch,
			run: () => {
				branchPanelOpen = true;
			}
		});
		contextMenu.open(event, { label: m.lanestrip_tab_new(), items, invoker });
	}

	function openNewBranchDialog(withAgent: boolean) {
		newBranchOwner = dialogOwnerFor(project);
		newBranchName = '';
		newBranchBase = overview?.defaultBranch ?? overview?.primaryBranch ?? '';
		newBranchWithAgent = withAgent;
		newBranchError = null;
		newBranchBusy = false;
		newBranchOpen = true;
	}

	async function submitNewBranch() {
		const owner = newBranchOpen && newBranchOwner ? newBranchOwner : null;
		if (!owner || !dialogOwnedBy(owner, project)) {
			newBranchOpen = false;
			newBranchOwner = null;
			return;
		}
		const ownerProject = project;
		const name = newBranchName.trim();
		if (!name) {
			newBranchError = m.lanestrip_new_branch_name_required();
			return;
		}
		const payload = { name, base: newBranchBase, withAgent: newBranchWithAgent };
		try {
			const review = await reviewProjectProfile(ownerProject);
			if (!dialogOwnedBy(owner, project)) {
				newBranchOpen = false;
				newBranchOwner = null;
				return;
			}
			if (review?.needsConsent) {
				profileReview = { owner, review };
				pendingNewBranch = { owner, ...payload };
				newBranchOpen = false;
				newBranchOwner = null;
				return;
			}
		} catch (error) {
			console.warn('Analisi del profilo di progetto fallita:', error);
		}
		if (!dialogOwnedBy(owner, project)) {
			newBranchOpen = false;
			newBranchOwner = null;
			return;
		}
		await createBranchFrom(payload, ownerProject);
	}

	async function createBranchFrom(
		payload: { name: string; base: string; withAgent: boolean },
		owner: Project
	) {
		if (!owner.canonicalProjectPath) return;
		const ownerMachine = (owner.machineId ?? LOCAL_MACHINE) as typeof LOCAL_MACHINE;
		newBranchBusy = true;
		newBranchError = null;
		try {
			await gitApiFor(ownerMachine).createBranch(
				owner.canonicalProjectPath,
				payload.name,
				payload.base || null,
				false
			);
			await branchStore.refresh(owner, true);
			revealInBar(payload.name);
			await laneOrchestrator.openBranch(owner, payload.name, {
				forceWorktree: payload.withAgent,
				primaryBranch: overview?.primaryBranch ?? null
			});
			newBranchOpen = false;
			newBranchOwner = null;
			newBranchName = '';
		} catch (error) {
			newBranchError = isGitOpError(error) ? error.message : String(error);
		} finally {
			newBranchBusy = false;
		}
	}

	function createPrototype() {
		if (!project.canonicalProjectPath) return;
		const path = project.canonicalProjectPath;
		laneCreations.start({
			projectId: project.id,
			kind: 'prototype',
			label: m.lanestrip_new_prototype(),
			run: async () => {
				const entry = await labApiFor(project).createPrototype(path);
				await openLabEntry(project.id, entry);
			}
		});
	}

	async function confirmProfile(accepted: string[]) {
		const current = profileReview;
		const creation = pendingNewBranch;
		profileReview = null;
		pendingNewBranch = null;
		if (!current || !dialogOwnedBy(current.owner, project)) return;
		if (creation && !dialogOwnedBy(creation.owner, project)) return;
		const ownerProject = project;
		try {
			await recordAllowlistDecision(ownerProject, {
				accepted,
				reviewed: current.review.pendingCandidates.map((candidate) => candidate.relativePath)
			});
		} catch (error) {
			console.error('Registrazione del consenso sui file locali fallita:', error);
		}
		if (creation && dialogOwnedBy(current.owner, project)) {
			await createBranchFrom(
				{ name: creation.name, base: creation.base, withAgent: creation.withAgent },
				ownerProject
			);
		}
	}

	function cancelProfile() {
		profileReview = null;
		pendingNewBranch = null;
	}

	function openCreationError(creation: LaneCreation, anchor: HTMLElement) {
		if (creation.status !== 'error') return;
		creationError = { id: creation.id, kind: creation.kind, anchor };
	}

	async function retryCreation() {
		const target = creationError;
		if (!target) return;
		await laneCreations.retry(target.id);
		creationError = null;
	}

	function discardCreation() {
		const target = creationError;
		creationError = null;
		if (target) laneCreations.discard(target.id);
	}

	/**
	 * `corsia_scarta` non cancella mai lavoro mai integrato senza l'utente:
	 * apre lo stesso dialogo con la perdita calcolata.
	 */
	$effect(() => {
		const request = agentLanes.deleteRequest;
		if (!request || request.projectId !== project.id) return;
		agentLanes.deleteRequest = null;
		const lane = projectLanes.find((candidate) => candidate.laneId === request.laneId);
		if (!lane || lane.status === 'archived') return;
		if (lane.kind === 'lab' && lane.labPrototypeId) {
			requestDeletePrototype(lane.laneId, lane.title, lane.labPrototypeId);
		} else {
			void requestDeleteWorktree(lane.laneId, lane.title, lane.branch ?? undefined, lane.adopted);
		}
	});

	async function requestDeleteWorktree(
		targetLaneId: LaneId,
		title: string,
		branch?: string,
		adopted?: boolean
	) {
		const owner = dialogOwnerFor(project);
		const ownerProjectId = project.id as ProjectId;
		const loss = await inspectUnintegratedWork(ownerProjectId, targetLaneId);
		if (!dialogOwnedBy(owner, project)) return;
		deleteError = null;
		deleteConfirmTarget = { owner, laneId: targetLaneId, title, branch, loss, adopted: adopted ?? false };
	}

	async function executeDelete() {
		const target = dialogForProject(deleteConfirmTarget, project);
		if (!target) {
			deleteConfirmTarget = null;
			return;
		}
		const ownerProjectId = project.id as ProjectId;
		deleteError = null;
		if (target.prototypeId) {
			const outcome = await deleteLabPrototype(ownerProjectId, target.prototypeId);
			if (!dialogOwnedBy(target.owner, project)) return;
			if (outcome.kind === 'failed') {
				deleteError = outcome.message;
			} else {
				deleteConfirmTarget = null;
			}
			return;
		}
		const discardUnintegrated = Boolean(target.loss);
		const outcome = await deleteWorktreeLane(ownerProjectId, target.laneId, {
			discardUnintegrated,
			discardIgnored: Boolean(target.ignoredFiles?.length)
		});
		if (!dialogOwnedBy(target.owner, project)) return;
		if (outcome.kind === 'ignored-files') {
			deleteConfirmTarget = { ...target, ignoredFiles: outcome.files };
			return;
		}
		if (outcome.kind === 'unintegrated') {
			deleteConfirmTarget = { ...target, loss: outcome.loss };
			return;
		}
		if (outcome.kind === 'processes-active') {
			// Quando subentra il dialogo dei processi, quello di conferma si
			// chiude: altrimenti resta sotto e ricompare a eliminazione fatta.
			processBlock = {
				owner: target.owner,
				laneId: target.laneId,
				title: target.title,
				processes: outcome.processes,
				discardUnintegrated,
				branch: target.branch,
				adopted: target.adopted,
				loss: target.loss,
				ignoredFiles: target.ignoredFiles
			};
			deleteConfirmTarget = null;
			return;
		}
		if (outcome.kind === 'failed') {
			cleanupPending = { ...cleanupPending, [target.laneId]: outcome.message };
			deleteError = outcome.message;
			return;
		}
		deleteConfirmTarget = null;
		const { [target.laneId]: _removed, ...rest } = cleanupPending;
		cleanupPending = rest;
	}

	async function confirmStopProcesses() {
		const pending = dialogForProject(processBlock, project);
		processBlock = null;
		if (!pending) return;
		const ownerProjectId = project.id as ProjectId;
		const outcome = await deleteWorktreeLane(ownerProjectId, pending.laneId, {
			stopProcesses: true,
			discardUnintegrated: pending.discardUnintegrated,
			discardIgnored: Boolean(pending.ignoredFiles?.length)
		});
		if (!dialogOwnedBy(pending.owner, project)) return;
		if (outcome.kind === 'processes-active') {
			// Qualcuno e' sopravvissuto: il dialogo torna con i processi rimasti.
			processBlock = { ...pending, processes: outcome.processes };
			return;
		}
		if (outcome.kind === 'ignored-files') {
			deleteConfirmTarget = {
				owner: pending.owner,
				laneId: pending.laneId,
				title: pending.title,
				branch: pending.branch,
				adopted: pending.adopted,
				loss: pending.loss,
				ignoredFiles: outcome.files
			};
			return;
		}
		if (outcome.kind === 'unintegrated') {
			deleteConfirmTarget = {
				owner: pending.owner,
				laneId: pending.laneId,
				title: pending.title,
				branch: pending.branch,
				adopted: pending.adopted,
				loss: outcome.loss,
				ignoredFiles: pending.ignoredFiles
			};
			return;
		}
		if (outcome.kind === 'failed') {
			cleanupPending = { ...cleanupPending, [pending.laneId]: outcome.message };
			return;
		}
		if (outcome.kind === 'deleted') {
			const { [pending.laneId]: _removed, ...rest } = cleanupPending;
			cleanupPending = rest;
		}
	}

	async function confirmAfterMerge() {
		const request = afterMergeRequest;
		if (!request) return;
		afterMergeBusy = true;
		afterMergeError = null;
		const outcome = await answerAfterMergeDialog(request.id, afterMergeAlsoRemote);
		afterMergeBusy = false;
		// Nel frattempo puo' essere arrivata un'altra domanda: quella nuova
		// non va chiusa con l'esito della precedente.
		if (afterMergeRequest?.id !== request.id) return;
		if (outcome.error && !outcome.result) {
			// Locale non riuscito: la domanda resta aperta e si puo' riprovare.
			afterMergeError = outcome.error;
			return;
		}
		if (outcome.error) inlineError = outcome.error;
		afterMergeRequest = null;
	}

	function cancelAfterMerge() {
		// Durante l'eliminazione la domanda e' vincolata alla risposta in corso.
		if (afterMergeBusy) return;
		const request = afterMergeRequest;
		afterMergeRequest = null;
		if (request) dismissAfterMergeDialog(request.id);
	}
</script>

<nav class="lane-strip" aria-label={m.lanestrip_title()}>
	{#if canScrollLeft}
		<button
			type="button"
			class="lane-scroll-btn left"
			onclick={() => scrollTabs(-140)}
			aria-label={m.lanestrip_scroll_left()}
		>
			<IconChevronLeft />
		</button>
	{/if}

	<div
		bind:this={tablistTrackEl}
		class="lane-tablist-track"
		class:fade-left={canScrollLeft}
		class:fade-right={canScrollRight}
		onscroll={updateScrollState}
	>
		<!-- svelte-ignore a11y_interactive_supports_focus -->
		<div
			bind:this={tablistEl}
			class="lane-tablist"
			role="tablist"
			aria-orientation="horizontal"
			aria-label={m.lanestrip_title()}
			onkeydown={handleTablistKeydown}
		>
			<!-- La chat principale esiste anche se Git non risponde e i Lab sono gia' visibili. -->
			{#if !pills.primary}
				<div class="lane-tab-item" class:selected={project.lane.laneId === MAIN_LANE_ID}>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						class:selected={project.lane.laneId === MAIN_LANE_ID}
						aria-selected={project.lane.laneId === MAIN_LANE_ID}
						tabindex={rovingKey === MAIN_LANE_ID ? 0 : -1}
						data-pill-key={MAIN_LANE_ID}
						title={`${fallbackPrimaryLabel} · ${m.lanestrip_branch_badge_primary()}`}
						onclick={selectPrimary}
					>
						{#if project.lane.laneId === MAIN_LANE_ID}
							<span class="lane-cursor" aria-hidden="true" transition:badgeReveal>›</span>
						{/if}
						<span class="lane-title">{fallbackPrimaryLabel}</span>
					</button>
				</div>
			{/if}

			{#each pills.visible as pill, pillIndex (pill.key)}
				{@const laneState = pill.laneId ? laneOrchestrator.laneAgentState(project, pill.laneId) : pill.agentState}
				{@const selected = pill.isActive}
				{@const pendingCleanup = pill.lane
					? (cleanupPending[pill.lane.laneId] ??
						(pill.lane.recoveryState === 'cleanup_pending' ? m.lanestrip_cleanup_pending() : null))
					: null}
				<div
					class="lane-tab-item"
					class:selected
					class:attention={pill.conflict || laneState === 'attention'}
					class:finished={!selected && (laneState === 'finished' || pill.reviewReady)}
					class:lab={pill.kind === 'lab'}
					in:badgeReveal={{ duration: 300, blur: 2, delay: pillIndex * 40 }}
					out:badgeReveal={{ duration: 210, blur: 2 }}
				>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						class:selected
						aria-selected={selected}
						tabindex={rovingKey === pill.key ? 0 : -1}
						data-pill-key={pill.key}
						data-active={selected ? 'true' : undefined}
						title={pillTooltip(pill)}
						aria-busy={pendingKey === pill.key}
						onmousedown={(event) => {
							if (event.detail === 2 && pendingKey === pill.key) clearTimeout(pendingOpen);
						}}
						onclick={(event) => {
							if (event.detail === 2 && pendingKey === pill.key) {
								cancelOpen();
								startRename(pill);
							} else if (event.detail <= 1) {
								selectPill(event, pill);
							}
						}}
						oncontextmenu={(event) => handleContextMenu(event, pill)}
					>
						{#if selected}
							<span class="lane-cursor" aria-hidden="true" transition:badgeReveal>›</span>
						{/if}
						{#if pill.isPrimary && pill.kind !== 'lab'}
							<!-- La copia principale mostra solo il nome: niente icona del
							     ramo, niente badge, niente glifo della macchina locale. -->
							{#if laneState === 'working'}
								<span class="lane-signal working" aria-hidden="true">
									<span class="lane-work-ring"></span>
								</span>
							{:else if pill.conflict || laneState === 'attention'}
								<span class="lane-signal attention" aria-hidden="true"></span>
							{:else if laneState === 'finished' || pill.reviewReady}
								<span class="lane-signal finished" aria-hidden="true"></span>
							{/if}
						{:else}
							<span class="lane-type-icon" aria-hidden="true">
								{#if laneState === 'working'}
									<span class="lane-work-ring"></span>
								{:else if pill.kind === 'lab'}
									<IconLab />
								{:else}
									<IconGitBranch />
								{/if}
							</span>
						{/if}

						{#if pill.peers.length > 0}
							<span class="pill-machines">
								{#each pill.peers.slice(0, 2) as peer (peer.machineId)}
									<span title={peer.machineName}>
										<MachineGlyph kind={peer.online ? 'remote' : 'offline'} size={11} />
									</span>
								{/each}
								{#if pill.peers.length > 2}
									<span class="pill-machines-more">+{pill.peers.length - 2}</span>
								{/if}
							</span>
						{/if}

						{#if renamingKey === pill.key}
							<input
								bind:this={renameInputEl}
								type="text"
								class="lane-rename-input"
								bind:value={renameDraft}
								maxlength={pill.kind === 'lab' ? LANE_TITLE_MAX : 250}
								onkeydown={(event) => {
									// Frecce e Home/End servono al cursore, non alla navigazione.
									event.stopPropagation();
									if (event.key === 'Enter') {
										event.preventDefault();
										void commitRename(pill);
									} else if (event.key === 'Escape') {
										event.preventDefault();
										cancelRename();
									}
								}}
								onblur={() => void commitRename(pill)}
								onclick={(event) => event.stopPropagation()}
							/>
						{:else}
							<span class="lane-title">{labelFor(pill)}</span>
						{/if}
						<!-- Lo stato ha anche un nome: il segno da solo non basta. -->
						{#if laneState === 'working'}
							<span class="sr-only">{m.topbar_agent_state_working()}</span>
						{:else if pill.conflict || laneState === 'attention'}
							<span class="sr-only">{m.topbar_agent_state_attention()}</span>
						{:else if laneState === 'finished' || pill.reviewReady}
							<span class="sr-only">{m.topbar_agent_state_finished()}</span>
						{/if}

						{#if pill.isPinned}
							<span class="pill-pin" title={m.lanestrip_action_pin()}><IconPin /></span>
						{/if}
						{#if pill.merged && !pill.isPrimary}
							<span class="pill-merged" title={m.branches_merged()}><IconCheck /></span>
						{/if}
						{#if pill.dirty}
							<span class="pill-dirty" title={m.branches_dirty()} role="img" aria-label={m.branches_dirty()}>*</span>
						{/if}
						{#if pill.ahead > 0 || pill.behind > 0}
							<span class="pill-track" aria-label={m.branches_track_summary({ ahead: pill.ahead, behind: pill.behind })}>
								{#if pill.ahead}<span>↑{pill.ahead}</span>{/if}
								{#if pill.behind}<span>↓{pill.behind}</span>{/if}
							</span>
						{/if}
						{#if pendingCleanup}
							<span class="lane-cleanup-warn" title={pendingCleanup} role="img" aria-label={pendingCleanup}>
								<IconWarning />
							</span>
						{/if}
					</button>

					<!-- Pronta per la revisione: l'azione resta nel flusso con l'etichetta. -->
					{#if pill.kind !== 'lab' && !pill.isPrimary && pill.reviewReady && pill.lane}
						<button
							type="button"
							class="lane-action-btn lane-integrate-btn ready"
							title={m.lanestrip_action_integrate()}
							aria-label={m.lanestrip_action_integrate()}
							onclick={(event) => {
								event.stopPropagation();
								onReviewLane?.(pill.lane as LaneRecord);
							}}
						>
							<span class="action-label">{m.lanestrip_action_integrate()}</span>
						</button>
					{/if}
					<div class="lane-tab-actions">
						<div class="lane-tab-actions-inner">
							{#if pill.kind !== 'lab' && !pill.isPrimary && pill.lane && !pill.reviewReady}
								<button
									type="button"
									class="lane-action-btn lane-integrate-btn"
									title={m.lanestrip_action_integrate()}
									aria-label={m.lanestrip_action_integrate()}
									onclick={(event) => {
										event.stopPropagation();
										onReviewLane?.(pill.lane as LaneRecord);
									}}
								>
									<IconDiff />
								</button>
							{/if}
							{#if pill.kind === 'lab' || (!pill.isPrimary && pill.lane && pill.laneId !== MAIN_LANE_ID)}
								<button
									type="button"
									class="lane-action-btn lane-close-btn"
									title={pill.kind === 'lab' ? m.lanestrip_action_close() : m.lanestrip_action_close_worktree()}
									aria-label={pill.kind === 'lab' ? m.lanestrip_action_close() : m.lanestrip_action_close_worktree()}
									onclick={(event) => {
										event.stopPropagation();
										void closePill(pill);
									}}
								>
									<IconClose />
								</button>
							{:else if !pill.isPrimary && pill.branch && !pill.peerOnly}
								<button
									type="button"
									class="lane-action-btn lane-close-btn"
									title={m.lanestrip_action_hide()}
									aria-label={m.lanestrip_action_hide()}
									onclick={(event) => {
										event.stopPropagation();
										void hidePill(pill);
									}}
								>
									<IconEyeOff />
								</button>
							{/if}
						</div>
					</div>
				</div>
			{/each}

			{#if pills.hiddenCount > 0}
				<button
					transition:badgeReveal
					type="button"
					class="lane-more-btn"
					title={m.lanestrip_all_branches()}
					aria-label={m.lanestrip_all_branches()}
					onclick={() => (branchPanelOpen = true)}
				>
					+{pills.hiddenCount}
				</button>
			{/if}

			<!-- Creazioni in corso o non riuscite (COM-010). -->
			{#each laneCreations.forProject(project.id) as creation (creation.id)}
				<div class="lane-tab-item" class:creation-error={creation.status === 'error'} transition:badgeReveal>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						aria-selected="false"
						aria-disabled={creation.status === 'pending'}
						tabindex="-1"
						data-pill-key={creation.id}
						title={creation.status === 'error'
							? (creation.kind === 'prototype'
								? m.lane_creation_prototype_failed()
								: m.lane_creation_lane_failed())
							: m.lane_creation_in_progress({ label: creation.label })}
						onclick={(event) => openCreationError(creation, event.currentTarget)}
					>
						<span class="lane-type-icon" aria-hidden="true">
							{#if creation.status === 'pending'}
								<span class="lane-creation-spinner"></span>
							{:else}
								<IconWarning />
							{/if}
						</span>
						<span class="lane-title">{creation.label}</span>
						{#if creation.status === 'error'}
							<span class="lane-creation-failed">· {m.lane_creation_failed()}</span>
						{/if}
					</button>
				</div>
			{/each}

			{#each siblings as { copy, lane, key } (key)}
				<div class="lane-tab-item" transition:badgeReveal>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						aria-selected="false"
						tabindex={rovingKey === key ? 0 : -1}
						data-pill-key={key}
						title={m.lane_on_machine({ lane: lane.title, machine: copy.name })}
						aria-label={m.lane_on_machine({ lane: lane.title, machine: copy.name })}
						onclick={() => void onOpenCopy(copy.project.id, lane.laneId)}
					>
						<MachineGlyph kind={!copy.online ? 'offline' : copy.local ? 'here' : 'remote'} size={12} />
						<span class="lane-title">{lane.title}</span>
					</button>
				</div>
			{/each}
		</div>
	</div>

	{#if canScrollRight}
		<button
			type="button"
			class="lane-scroll-btn right"
			onclick={() => scrollTabs(140)}
			aria-label={m.lanestrip_scroll_right()}
		>
			<IconChevronRight />
		</button>
	{/if}

	{#if !project.external}
		<button
			type="button"
			class="lane-new-btn"
			title={m.lanestrip_tab_new()}
			aria-label={m.lanestrip_tab_new()}
			onclick={handleNewMenu}
		>
			<IconPlus />
		</button>
	{/if}
</nav>

{#if laneOrchestrator.branchNotice && laneOrchestrator.branchNotice.projectId === project.id}
	{@const notice = laneOrchestrator.branchNotice}
	<div class="branch-notice" role="status">
		{#if notice.reason === 'error'}
			<span class="branch-notice-text error">{notice.message ?? m.branch_notice_bring_blocked()}</span>
		{:else}
			<span class="branch-notice-text">
				{m.lanestrip_branch_notice({
					branch: notice.branch,
					reason: reasonText(notice.reason as BranchOpenNoticeReason)
				})}
			</span>
			<button type="button" class="branch-notice-action" onclick={() => void laneOrchestrator.bringBranchToPrimary(project, notice.branch)}>
				{m.branch_notice_action()}
			</button>
		{/if}
		<button
			type="button"
			class="branch-notice-close"
			aria-label={m.common_cancel()}
			onclick={() => (laneOrchestrator.branchNotice = null)}
		>
			<IconClose />
		</button>
	</div>
{/if}

{#if inlineError}
	<div class="branch-inline-error" role="alert">
		<IconWarning />
		<span>{inlineError}</span>
		<button type="button" onclick={() => (inlineError = null)} aria-label={m.common_cancel()}>
			<IconClose />
		</button>
	</div>
{/if}

<BranchPanel
	open={branchPanelOpen}
	{overview}
	prefs={prefs}
	{peers}
	hidden={pills.all.filter((pill) => pill.dismissed && !pill.isPrimary && !pill.lane && !pill.isPinned).map((pill) => pill.name)}
	loading={branchEntry?.loading ?? false}
	error={branchEntry?.error ?? null}
	onClose={() => (branchPanelOpen = false)}
	onOpen={(branch) => void openPillByName(branch)}
	onTrack={(ref) => void trackRemote(ref)}
	onOpenPeer={(peer) => void openPeer(peer)}
	onOpenHere={(branch) => void openPeerHere(branch)}
	onTogglePin={(branch, pinned) => void pinBranch(branch, pinned)}
	onToggleVisibility={(branch, visible) => {
		if (visible) void showBranchInBar(branch);
		else void hidePillByName(branch);
	}}
/>

<!-- Nuovo ramo: nome, base, eventuale worktree per un agente. -->
<Dialog
	open={newBranchOpen}
	title={m.lanestrip_new_branch_title()}
	onClose={() => (newBranchOpen = false)}
	initialFocus="#new-branch-name"
>
	{#snippet body()}
		<div class="branch-form">
			<label for="new-branch-name">{m.lanestrip_new_branch_name()}</label>
			<input
				id="new-branch-name"
				bind:value={newBranchName}
				type="text"
				autocomplete="off"
				spellcheck="false"
				onkeydown={(event) => {
					if (event.key === 'Enter') void submitNewBranch();
				}}
			/>
			<label for="new-branch-base">{m.lanestrip_new_branch_base()}</label>
			<select id="new-branch-base" bind:value={newBranchBase}>
				<option value="">{m.branches_default_badge()}</option>
				{#each overview?.branches ?? [] as branch (branch.name)}
					<option value={branch.name}>{branch.name}</option>
				{/each}
			</select>
			<label class="branch-form-check">
				<input type="checkbox" bind:checked={newBranchWithAgent} />
				<span>{m.lanestrip_new_branch_agent()}</span>
			</label>
			{#if newBranchError}
				<p class="branch-form-error" role="alert">
					{m.lanestrip_new_branch_error({ error: newBranchError })}
				</p>
			{/if}
		</div>
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (newBranchOpen = false)}>
			{m.common_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={newBranchBusy}
			onclick={() => void submitNewBranch()}
		>
			{m.lanestrip_new_branch_confirm()}
		</button>
	{/snippet}
</Dialog>

<!-- Elimina ramo: conferma, avviso commit mai integrati, remoto opzionale. -->
<Dialog
	open={branchDeleteTarget !== null}
	onClose={() => (branchDeleteTarget = null)}
	title={m.lanestrip_branch_delete_title()}
>
	{#snippet body()}
		{#if branchDeleteTarget}
			<div class="branch-form">
				<p class="branch-dialog-desc">
					{m.lanestrip_branch_delete_message({ branch: branchDeleteTarget.pill.name })}
				</p>
				{#if !branchDeleteTarget.merged}
					<p class="branch-dialog-warn" role="alert">
						<IconWarning />
						<span>{m.lanestrip_branch_delete_unmerged()}</span>
					</p>
				{/if}
				{#if branchDeleteTarget.pill.hasWorktree}
					<p class="branch-dialog-hint">{m.lanestrip_branch_delete_worktree_hint()}</p>
				{/if}
				{#if deleteRemote()}
					<label class="branch-form-check">
						<input type="checkbox" bind:checked={branchDeleteTarget.alsoRemote} />
						<span>{m.lanestrip_branch_delete_remote({ remote: deleteRemote() ?? '' })}</span>
					</label>
				{/if}
				{#if branchDeleteTarget.ignoredFiles?.length}
					{@const ignored = ignoredFilesPreview(branchDeleteTarget.ignoredFiles ?? [])}
					<div class="branch-dialog-warn" role="alert">
						<IconWarning />
						<span>{m.lanestrip_delete_ignored_warning()}</span>
					</div>
					<ul class="ignored-files-list">
						{#each ignored.shown as file (file)}
							<li title={file}>{file}</li>
						{/each}
					</ul>
					{#if ignored.more > 0}
						<p class="branch-dialog-hint">
							{m.lanestrip_delete_ignored_more({ count: ignored.more })}
						</p>
					{/if}
				{/if}
				{#if branchDeleteTarget.error}
					<p class="branch-form-error" role="alert">{branchDeleteTarget.error}</p>
				{/if}
			</div>
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (branchDeleteTarget = null)}>
			{m.common_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-danger"
			disabled={branchDeleteTarget?.busy || branchDeleteTarget?.localDeleted}
			onclick={() => void executeDeleteBranch()}
		>
			{branchDeleteTarget?.ignoredFiles?.length
				? m.lanestrip_delete_ignored_confirm()
				: m.lanestrip_branch_delete_confirm()}
		</button>
	{/snippet}
</Dialog>

<!-- RAM-015: dopo un merge (qui o dalla colonna Git) si chiede subito. -->
<Dialog
	open={afterMergeRequest !== null}
	onClose={cancelAfterMerge}
	title={m.branch_after_merge_title()}
>
	{#snippet body()}
		{#if afterMergeRequest}
			<div class="branch-form">
				<p class="branch-dialog-desc">
					{m.branch_after_merge_message({ branch: afterMergeRequest.branch })}
				</p>
				{#if afterMergeRequest.projectName}
					<p class="branch-dialog-hint">
						{m.branch_after_merge_project({ project: afterMergeRequest.projectName })}
					</p>
				{/if}
				{#if afterMergeRequest.remote}
					<label class="branch-form-check">
						<input type="checkbox" bind:checked={afterMergeAlsoRemote} />
						<span>{m.branch_after_merge_remote({ remote: afterMergeRequest.remote })}</span>
					</label>
				{/if}
				{#if afterMergeError}
					<p class="branch-form-error" role="alert">
						{m.branch_after_merge_error({ error: afterMergeError })}
					</p>
				{/if}
			</div>
		{/if}
	{/snippet}
	{#snippet footer()}
		<button
			type="button"
			class="ui-button ui-button-secondary"
			disabled={afterMergeBusy}
			onclick={cancelAfterMerge}
		>
			{m.branch_after_merge_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-danger"
			disabled={afterMergeBusy}
			onclick={() => void confirmAfterMerge()}
		>
			{m.branch_after_merge_confirm()}
		</button>
	{/snippet}
</Dialog>

<!-- Eliminazione definitiva di prototipo o di una corsia richiesta dall'agente. -->
<Dialog
	open={Boolean(deleteConfirmTarget)}
	onClose={() => (deleteConfirmTarget = null)}
	title={deleteConfirmTarget?.prototypeId
		? m.lab_delete_dialog_title()
		: deleteConfirmTarget?.adopted
			? m.l10n_cmp_lane_discard_action()
			: m.lanestrip_delete_dialog_title()}
	ariaDescribedBy="lane-delete-desc"
>
	{#snippet body()}
		{#if deleteConfirmTarget}
			<p id="lane-delete-desc" class="branch-dialog-desc">
				{#if deleteConfirmTarget.prototypeId}
					{m.lab_delete_dialog_message({ name: deleteConfirmTarget.title })}
				{:else if deleteConfirmTarget.adopted}
					{m.l10n_cmp_lane_discard_adopted_message({ name: deleteConfirmTarget.title })}
				{:else}
					{m.lanestrip_delete_dialog_message({ name: deleteConfirmTarget.title })}
				{/if}
			</p>
			{#if !deleteConfirmTarget.prototypeId && deleteConfirmTarget.loss}
				<p class="branch-dialog-warn" role="alert">
					<IconWarning />
					<span>{m.lanestrip_branch_delete_unmerged()}</span>
				</p>
			{/if}
			{#if !deleteConfirmTarget.prototypeId && deleteConfirmTarget.ignoredFiles?.length}
				{@const ignored = ignoredFilesPreview(deleteConfirmTarget.ignoredFiles ?? [])}
				<div class="branch-dialog-warn" role="alert">
					<IconWarning />
					<span>{m.lanestrip_delete_ignored_warning()}</span>
				</div>
				<ul class="ignored-files-list">
					{#each ignored.shown as file (file)}
						<li title={file}>{file}</li>
					{/each}
				</ul>
				{#if ignored.more > 0}
					<p class="branch-dialog-hint">
						{m.lanestrip_delete_ignored_more({ count: ignored.more })}
					</p>
				{/if}
			{/if}
			{#if deleteError}
				<p class="branch-form-error" role="alert">
					{m.project_tabs_lanes_delete_failed({ error: deleteError })}
				</p>
			{/if}
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (deleteConfirmTarget = null)}>
			{m.lanestrip_delete_dialog_cancel()}
		</button>
		<button type="button" class="ui-button ui-button-danger" onclick={() => void executeDelete()}>
			{deleteError
				? m.surface_error_retry()
				: deleteConfirmTarget?.ignoredFiles?.length
					? m.lanestrip_delete_ignored_confirm()
					: deleteConfirmTarget?.adopted
						? m.l10n_cmp_lane_discard_confirm()
						: m.lanestrip_delete_dialog_confirm()}
		</button>
	{/snippet}
</Dialog>

<AnchoredConfirm
	open={creationError !== null}
	anchor={creationError?.anchor ?? null}
	title={creationError?.kind === 'prototype'
		? m.lane_creation_prototype_failed()
		: m.lane_creation_lane_failed()}
	body={creationFailure?.error
		? m.project_tabs_lanes_create_failed({ error: creationFailure.error })
		: m.ui_confirm_error_unknown()}
	confirmLabel={m.surface_error_retry()}
	cancelLabel={m.l10n_cmp_lane_discard_confirm()}
	errorTitle={creationError?.kind === 'prototype'
		? m.lane_creation_prototype_failed()
		: m.lane_creation_lane_failed()}
	errorCancelLabel={m.l10n_cmp_lane_discard_confirm()}
	onConfirm={retryCreation}
	onCancel={discardCreation}
/>

<LaneDispatchDialog
	open={processBlock !== null}
	mode="processes"
	laneTitle={processBlock?.title ?? ''}
	processes={processBlock?.processes ?? []}
	onConfirm={() => void confirmStopProcesses()}
	onCancel={() => (processBlock = null)}
/>

<LaneProfileDialog
	open={profileReview !== null}
	detection={profileReview?.review.detection ?? null}
	candidates={profileReview?.review.pendingCandidates ?? []}
	onConfirm={(accepted) => void confirmProfile(accepted)}
	onCancel={cancelProfile}
/>

<style>
	.lane-tab[aria-busy="true"] {
		background: var(--bg-hover);
	}
	.lane-strip {
		display: flex;
		align-items: center;
		height: 34px;
		background-color: var(--bg-base);
		border-bottom: 1px solid var(--line);
		padding: 0 var(--space-3);
		user-select: none;
		z-index: calc(var(--z-topbar) - 1);
		flex-shrink: 0;
		position: relative;
		gap: 2px;
	}

	.lane-scroll-btn {
		height: 24px;
		width: 18px;
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		border-radius: var(--radius-sm);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		font-size: var(--text-xs);
		line-height: 1;
		flex-shrink: 0;
		transition: var(--transition-control);
		z-index: 3;
		padding: 0;
	}

	.lane-scroll-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.lane-scroll-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.lane-tablist-track {
		display: flex;
		align-items: center;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
		-ms-overflow-style: none;
		min-width: 0;
		flex: 0 1 auto;
		scroll-behavior: smooth;
	}

	.lane-tablist-track::-webkit-scrollbar {
		display: none;
	}

	.lane-tablist-track.fade-left {
		-webkit-mask-image: linear-gradient(to right, transparent 0, black 12px);
		mask-image: linear-gradient(to right, transparent 0, black 12px);
	}
	.lane-tablist-track.fade-right {
		-webkit-mask-image: linear-gradient(to left, transparent 0, black 12px);
		mask-image: linear-gradient(to left, transparent 0, black 12px);
	}
	.lane-tablist-track.fade-left.fade-right {
		-webkit-mask-image: linear-gradient(
			to right,
			transparent 0,
			black 12px,
			black calc(100% - 12px),
			transparent 100%
		);
		mask-image: linear-gradient(
			to right,
			transparent 0,
			black 12px,
			black calc(100% - 12px),
			transparent 100%
		);
	}

	@media (prefers-reduced-motion: reduce) {
		.lane-tablist-track {
			scroll-behavior: auto;
		}
	}

	:global(:root[data-animations="false"]) .lane-tablist-track {
		scroll-behavior: auto;
	}

	.lane-tablist {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-shrink: 0;
	}

	/* La scelta e' il segno «›» con il peso, senza riquadro (GRA-018). */
	.lane-tab-item {
		display: inline-flex;
		align-items: center;
		height: 33px;
		color: var(--ink-muted);
		transition: var(--transition-control);
		position: relative;
	}

	.lane-tab-item:hover:not(.selected) {
		color: var(--ink);
	}

	.lane-tab-item.selected {
		color: var(--ink);
		font-weight: 600;
	}

	.lane-cursor {
		font-family: var(--font-mono);
		color: var(--brand-ink);
	}

	.lane-tab-item.attention .lane-type-icon::after,
	.lane-tab-item.finished .lane-type-icon::after {
		content: '!';
		position: absolute;
		top: -6px;
		right: -5px;
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 700;
		line-height: 1;
		color: var(--warn);
		pointer-events: none;
	}

	.lane-tab-item.attention .lane-type-icon::after {
		animation: breathing-amber-ring var(--dur-breathing, 1.9s)
			var(--ease-breathing, cubic-bezier(0.4, 0, 0.2, 1)) infinite;
		will-change: opacity;
	}

	.lane-tab-item.finished .lane-type-icon::after {
		content: '✓';
		color: var(--ink-muted);
	}

	@media (prefers-reduced-motion: reduce) {
		.lane-tab-item.attention .lane-type-icon::after {
			animation: none;
			opacity: 1;
		}
	}

	:global(:root[data-animations="false"]) .lane-tab-item.attention .lane-type-icon::after {
		animation: none;
		opacity: 1;
	}

	.lane-work-ring {
		box-sizing: border-box;
		width: 12px;
		height: 12px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		animation: spin 0.9s linear infinite;
	}

	@media (prefers-reduced-motion: reduce) {
		.lane-work-ring {
			animation: none;
		}
	}

	:global(:root[data-animations="false"]) .lane-work-ring {
		animation: none;
	}

	.lane-tab {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		height: 100%;
		padding: 0 var(--space-1);
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		font-family: inherit;
		font-weight: inherit;
		font-size: var(--text-label);
		cursor: pointer;
		white-space: nowrap;
		outline: none;
	}

	.lane-tab:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.lane-type-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--ink-faint);
		flex-shrink: 0;
		position: relative;
	}

	.lane-type-icon :global(svg) {
		width: 13px;
		height: 13px;
	}

	.lane-tab-item.selected .lane-type-icon {
		color: var(--brand-ink);
	}

	.lane-title {
		max-width: 160px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Segnale minimo della copia principale: solo stato utile, nessuna icona. */
	.lane-signal {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-weight: 700;
		color: var(--ink-muted);
	}

	.lane-signal.attention {
		color: var(--warn);
		animation: breathing-amber-ring var(--dur-breathing, 1.9s)
			var(--ease-breathing, cubic-bezier(0.4, 0, 0.2, 1)) infinite;
		will-change: opacity;
	}

	.lane-signal.attention::before {
		content: '!';
	}

	.lane-signal.finished::before {
		content: '✓';
	}

	.lane-signal.working {
		width: 12px;
		height: 12px;
	}

	@media (prefers-reduced-motion: reduce) {
		.lane-signal.attention {
			animation: none;
			opacity: 1;
		}
	}

	:global(:root[data-animations="false"]) .lane-signal.attention {
		animation: none;
		opacity: 1;
	}

	.pill-pin :global(svg),
	.pill-merged :global(svg) {
		width: 10px;
		height: 10px;
	}

	.pill-pin {
		display: inline-flex;
		color: var(--brand-ink);
		flex-shrink: 0;
	}

	.pill-merged {
		display: inline-flex;
		color: var(--ok, var(--brand));
		flex-shrink: 0;
	}

	.pill-dirty {
		font-family: var(--font-mono);
		font-weight: 700;
		color: var(--warn);
		flex-shrink: 0;
	}

	.pill-track {
		display: inline-flex;
		gap: 3px;
		font-size: var(--text-meta);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
	}

	.pill-machines {
		display: inline-flex;
		align-items: center;
		gap: 1px;
		color: var(--ink-muted);
		flex-shrink: 0;
	}

	.pill-machines-more {
		font-size: var(--text-meta);
	}

	.lane-rename-input {
		width: 140px;
		height: 18px;
		padding: 0 4px;
		font-size: var(--text-caption);
		font-family: inherit;
		background: var(--bg-overlay);
		color: var(--ink);
		border: 1px solid var(--brand);
		border-radius: var(--radius-sm);
		outline: none;
		box-sizing: border-box;
	}

	.lane-cleanup-warn {
		display: inline-flex;
		align-items: center;
		color: var(--warn);
		flex-shrink: 0;
	}

	.lane-cleanup-warn :global(svg) {
		width: 12px;
		height: 12px;
	}

	.lane-tab-actions {
		display: grid;
		grid-template-columns: 0fr;
		transition: grid-template-columns var(--dur-fast) var(--ease-out, ease);
	}

	.lane-tab-actions-inner {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
		overflow: hidden;
		opacity: 0;
		transition: opacity var(--dur-fast);
	}

	.lane-tab-item:hover .lane-tab-actions,
	.lane-tab-item:focus-within .lane-tab-actions,
	.lane-tab-item.selected .lane-tab-actions {
		grid-template-columns: 1fr;
	}

	.lane-tab-item:hover .lane-tab-actions-inner,
	.lane-tab-item:focus-within .lane-tab-actions-inner,
	.lane-tab-item.selected .lane-tab-actions-inner {
		opacity: 1;
		padding-right: 4px;
	}

	.lane-action-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		padding: 0 3px;
		height: 18px;
		border-radius: var(--radius-sm);
		font-size: var(--text-caption);
		font-family: inherit;
		transition: var(--transition-control);
	}

	.lane-action-btn:hover {
		color: var(--ink);
		background-color: var(--bg-hover);
	}

	.lane-action-btn.lane-integrate-btn {
		gap: 3px;
	}

	.lane-action-btn.lane-integrate-btn.ready {
		margin-right: 4px;
		color: var(--brand-ink);
		font-weight: 600;
	}

	.lane-action-btn.lane-close-btn:hover {
		color: var(--danger);
		background-color: color-mix(in srgb, var(--danger) 15%, transparent);
	}

	.lane-action-btn :global(svg) {
		width: 11px;
		height: 11px;
	}

	.action-label {
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.lane-new-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border-radius: var(--radius-sm);
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		transition: var(--transition-control);
		flex-shrink: 0;
		margin-left: var(--space-1);
	}

	.lane-new-btn:hover:not(:disabled) {
		color: var(--ink);
		background-color: var(--bg-hover);
	}

	.lane-new-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.lane-new-btn :global(svg) {
		width: 13px;
		height: 13px;
	}

	.lane-more-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 22px;
		min-width: 28px;
		padding: 0 5px;
		margin-left: 2px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		flex-shrink: 0;
	}

	.lane-more-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.branch-notice {
		position: absolute;
		top: 36px;
		left: var(--space-2);
		z-index: calc(var(--z-topbar) + 1);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: min(720px, 90vw);
		padding: 5px var(--space-2) 5px var(--space-3);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		font-size: var(--text-caption);
		color: var(--ink);
	}

	.branch-notice-text {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.branch-notice-text.error {
		color: var(--danger);
	}

	.branch-notice-action {
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-caption);
		padding: 1px var(--space-2);
		cursor: pointer;
		flex-shrink: 0;
	}

	.branch-notice-action:hover {
		border-color: var(--brand);
	}

	.branch-notice-close,
	.branch-inline-error button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		padding: 0;
		flex-shrink: 0;
	}

	.branch-inline-error {
		position: absolute;
		top: 36px;
		left: var(--space-2);
		z-index: calc(var(--z-topbar) + 1);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		max-width: min(720px, 90vw);
		padding: 5px var(--space-2) 5px var(--space-3);
		border: 1px solid var(--danger);
		border-radius: var(--radius-md);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		font-size: var(--text-caption);
		color: var(--danger);
	}

	.branch-inline-error :global(svg),
	.branch-notice-close :global(svg) {
		width: 12px;
		height: 12px;
	}

	.branch-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 340px;
	}

	.branch-form label {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink-muted);
	}

	.branch-form input[type='text'],
	.branch-form select {
		height: 30px;
		padding: 0 var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
	}

	.branch-form-check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.branch-form-check span {
		font-size: var(--text-body);
		color: var(--ink);
	}

	.branch-form-error {
		margin: 0;
		color: var(--danger);
		font-size: var(--text-body);
	}

	.branch-dialog-desc {
		margin: 0;
		font-size: var(--text-body);
		color: var(--ink-muted);
		line-height: 1.45;
	}

	.branch-dialog-warn {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin: 0;
		color: var(--danger);
		font-size: var(--text-body);
	}

	.branch-dialog-warn :global(svg) {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
		margin-top: 2px;
	}

	.branch-dialog-hint {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.ignored-files-list {
		margin: 0;
		padding-left: 18px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	.lane-tab-item.creation-error {
		color: var(--danger);
	}
	.lane-creation-failed {
		margin-left: 2px;
		font-size: var(--text-meta);
		color: var(--danger);
	}
	.lane-creation-spinner {
		box-sizing: border-box;
		width: 12px;
		height: 12px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--line-strong);
		border-top-color: var(--ink);
		animation: spin 0.9s linear infinite;
	}
	@media (prefers-reduced-motion: reduce) {
		.lane-creation-spinner {
			animation: none;
		}
	}
	:global(:root[data-animations="false"]) .lane-creation-spinner {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.lane-tab-item,
		.lane-tab,
		.lane-action-btn,
		.lane-new-btn,
		.lane-scroll-btn {
			transition: none !important;
			animation: none !important;
		}
	}
</style>
