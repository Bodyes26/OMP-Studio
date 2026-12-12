<script lang="ts">
	import { unintegratedWarning } from '#lib/lanes/laneCleanup.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
	import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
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
		IconTrash
	} from '#lib/icons.ts';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import { projectLaneActions } from '#lib/lanes/laneActions.ts';
	import { laneCreations, type LaneCreation } from '#lib/lanes/laneCreations.svelte.ts';
	import {
		closeLane,
		deleteLabPrototype,
		deleteWorktreeLane,
		inspectUnintegratedWork,
		type LaneUnintegratedLoss
	} from '#lib/lanes/laneLifecycle.ts';
	import { renameLane, LANE_TITLE_MAX } from '#lib/lanes/laneNaming.ts';
	import {
		fetchWorktreeBranches,
		type WorktreeBranchEntry,
		type ProjectLaneActionsOptions
	} from '#lib/lanes/laneActions.ts';
	import LaneDispatchDialog from './LaneDispatchDialog.svelte';
	import LaneProfileDialog from './LaneProfileDialog.svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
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
	import { provenance } from '#lib/stores/projectMachines.svelte.ts';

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
	let isCreating = $state(false);
	let canScrollLeft = $state(false);
	let canScrollRight = $state(false);

	let pendingAdoptBranch = $state<WorktreeBranchEntry | null>(null);
	/** Profilo tecnico in attesa del consenso una tantum sui file locali (W10). */
	let profileReview = $state<ProjectProfileReview | null>(null);
	/**
	 * Corsia il cui cleanup e' bloccato da processi ancora vivi. `discardUnintegrated`
	 * conserva il consenso gia' dato alla perdita dei commit per il nuovo tentativo.
	 */
	let processBlock = $state<{
		laneId: LaneId;
		title: string;
		processes: LaneProcessInfo[];
		discardUnintegrated: boolean;
	} | null>(null);
	/**
	 * Bersaglio del dialogo di conferma eliminazione definitiva: worktree, o
	 * prototipo Lab se c'e' prototypeId. `loss` e' il lavoro mai integrato che
	 * andrebbe perso: col dialogo che lo dice, la conferma vale come consenso.
	 */
	let deleteConfirmTarget = $state<{
		laneId: LaneId;
		title: string;
		branch?: string;
		prototypeId?: string;
		loss?: LaneUnintegratedLoss | null;
		adopted?: boolean;
	} | null>(null);
	/** Ultimo cleanup fallito per lock o rifiuto di Git, per corsia. */
	let cleanupPending = $state<Record<string, string>>({});
	/** Errore dell'ultima eliminazione definitiva: resta dentro lo stesso dialogo. */
	let deleteError = $state<string | null>(null);
	/** Creazione fallita il cui popover ancorato e' aperto (COM-010). */
	let creationError = $state<{
		id: string;
		kind: 'lane' | 'prototype';
		anchor: HTMLElement;
	} | null>(null);
	/** La voce che il popover d'errore mostra: lo store puo' averla gia' tolta
	 *  (per esempio quando «Riprova» riesce mentre il popover sta chiudendo). */
	const creationFailure = $derived.by(() => {
		const target = creationError;
		return target ? laneCreations.items.find((item) => item.id === target.id) ?? null : null;
	});

	/** Stato di rinomina in linea col doppio click. */
	let renamingLaneId = $state<string | null>(null);
	let renameDraft = $state('');
	let renameInputEl = $state<HTMLInputElement | null>(null);

	const projectLanes = $derived(laneStore.lanesFor(project.id as ProjectId));
	// Le corsie secondarie escludono Principale, archiviate e chiuse (Decisione 5)
	const secondaryLanes = $derived(
		projectLanes.filter(
			(l) => l.laneId !== MAIN_LANE_ID && l.status !== 'archived' && l.status !== 'closed'
		)
	);
	const copies = $derived(provenance(project).copies);
	const siblings = $derived(copies.filter((copy) => copy.project.id !== project.id).flatMap((copy) =>
		laneStore.lanesFor(copy.project.id as ProjectId)
			.filter((lane) => lane.laneId !== MAIN_LANE_ID && lane.status !== 'archived' && lane.status !== 'closed')
			.map((lane) => ({ copy, lane, key: `${copy.project.id}:${lane.laneId}` }))
	));
	const activeLaneId = $derived(project.lane.laneId);

	let rovingLaneId = $state<string>(MAIN_LANE_ID);

	$effect(() => {
		rovingLaneId = activeLaneId;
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

	/** Porta in vista una scheda della striscia senza cambiare il fuoco. */
	function revealLaneTab(tab: HTMLElement | null) {
		if (!tab) return;
		tab.scrollIntoView({
			behavior: motionReduced() ? 'auto' : 'smooth',
			block: 'nearest',
			inline: 'nearest'
		});
	}

	// La corsia attiva cambia anche fuori dalla striscia (nuova corsia, rientro
	// da un'altra vista): la scheda deve entrare in vista da sola, altrimenti
	// con molte corsie si resta con la selezione nascosta.
	$effect(() => {
		const laneId = activeLaneId;
		if (!tablistTrackEl || !laneId) return;
		const tab = Array.from(tablistTrackEl.querySelectorAll<HTMLElement>('[data-lane-id]'))
			.find((el) => el.dataset.laneId === laneId) ?? null;
		revealLaneTab(tab);
	});

	$effect(() => {
		// Ricalcola lo scorrimento quando cambiano le schede visibili
		const _ = secondaryLanes.length + siblings.length;
		const timer = setTimeout(updateScrollState, 50);
		return () => clearTimeout(timer);
	});

	type LaneKindState =
		| 'attention'
		| 'conflict'
		| 'finished'
		| 'review_ready'
		| 'working'
		| 'idle';

	function classifyLaneState(lane: AgentLane | LaneRecord): LaneKindState {
		const state = laneOrchestrator.laneAgentState(project, lane.laneId);
		if (lane.status === 'conflict') return 'conflict';
		if (state === 'attention') return 'attention';
		if (lane.status === 'review_ready') return 'review_ready';
		if (state === 'working') return 'working';
		if (state === 'finished') return 'finished';
		return 'idle';
	}

	const mainRecord = $derived(
		projectLanes.find((l) => l.laneId === MAIN_LANE_ID) ?? project.lane
	);
	const mainDisplayState = $derived(classifyLaneState(mainRecord));

	function selectLane(targetLaneId: LaneId) {
		if (project.lane.laneId === targetLaneId) return;
		rovingLaneId = targetLaneId;
		void laneOrchestrator.switchLane(project.id as ProjectId, targetLaneId);
	}

	/**
	 * Chiusura reversibile della corsia (nasconde la tab, arresta processi/sessione,
	 * preserva branch e cartella su disco).
	 */
	async function handleCloseLane(targetLaneId: LaneId) {
		const outcome = await closeLane(project.id as ProjectId, targetLaneId);
		if (outcome.kind === 'failed') {
			cleanupPending = { ...cleanupPending, [targetLaneId]: outcome.message };
		}
	}

	async function requestDeleteWorktree(
		targetLaneId: LaneId,
		title: string,
		branch?: string,
		adopted?: boolean
	) {
		const loss = await inspectUnintegratedWork(project.id as ProjectId, targetLaneId);
		deleteError = null;
		deleteConfirmTarget = {
			laneId: targetLaneId,
			title,
			branch,
			loss,
			adopted: adopted ?? false
		};
	}

	function requestDeletePrototype(targetLaneId: LaneId, title: string, prototypeId: string) {
		deleteError = null;
		deleteConfirmTarget = { laneId: targetLaneId, title, prototypeId };
	}

	/**
	 * `corsia_scarta` non cancella mai lavoro mai integrato (ne' un prototipo)
	 * senza l'utente: apre questo stesso dialogo, con la perdita calcolata qui.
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

	async function executeDelete() {
		const target = deleteConfirmTarget;
		deleteConfirmTarget = null;
		deleteError = null;
		if (!target) return;

		if (target.prototypeId) {
			const outcome = await deleteLabPrototype(project.id as ProjectId, target.prototypeId);
			if (outcome.kind === 'failed') {
				// Il dialogo si riapre con il motivo e «Riprova»: l'errore
				// appartiene alla conferma che l'ha provocato (COM-003).
				deleteError = outcome.message;
				deleteConfirmTarget = target;
			}
			return;
		}

		const discardUnintegrated = Boolean(target.loss);
		const outcome = await deleteWorktreeLane(project.id as ProjectId, target.laneId, {
			discardUnintegrated
		});
		if (outcome.kind === 'unintegrated') {
			// Commit arrivati dopo l'apertura del dialogo: si richiede la conferma col conto giusto.
			deleteConfirmTarget = { ...target, loss: outcome.loss };
			return;
		}
		if (outcome.kind === 'processes-active') {
			processBlock = {
				laneId: target.laneId,
				title: target.title,
				processes: outcome.processes,
				discardUnintegrated
			};
			return;
		}
		if (outcome.kind === 'failed') {
			cleanupPending = { ...cleanupPending, [target.laneId]: outcome.message };
			return;
		}
		const { [target.laneId]: _removed, ...rest } = cleanupPending;
		cleanupPending = rest;
	}

	async function confirmStopProcesses() {
		const pending = processBlock;
		processBlock = null;
		if (!pending) return;

		const outcome = await deleteWorktreeLane(project.id as ProjectId, pending.laneId, {
			stopProcesses: true,
			discardUnintegrated: pending.discardUnintegrated
		});
		if (outcome.kind === 'unintegrated') {
			deleteConfirmTarget = { laneId: pending.laneId, title: pending.title, loss: outcome.loss };
			return;
		}
		if (outcome.kind === 'failed') {
			cleanupPending = { ...cleanupPending, [pending.laneId]: outcome.message };
			return;
		}
		const { [pending.laneId]: _removed, ...rest } = cleanupPending;
		cleanupPending = rest;
	}

	function startRename(targetLaneId: string, currentTitle: string) {
		renamingLaneId = targetLaneId;
		renameDraft = currentTitle;
		setTimeout(() => {
			if (renameInputEl) {
				renameInputEl.focus();
				renameInputEl.select();
			}
		}, 10);
	}

	function cancelRename() {
		renamingLaneId = null;
		renameDraft = '';
	}

	async function commitRename(targetLaneId: string) {
		if (renamingLaneId !== targetLaneId) return;
		const next = renameDraft.trim();
		renamingLaneId = null;
		renameDraft = '';
		if (!next) return;
		try {
			await renameLane(project.id as ProjectId, targetLaneId as LaneId, next);
		} catch (err) {
			console.error('Rinomina corsia fallita:', err);
		}
	}

	function handleTabContextMenu(event: MouseEvent, lane: AgentLane | LaneRecord) {
		event.preventDefault();
		event.stopPropagation();

		const items: ContextMenuEntry[] = [];

		items.push({
			kind: 'item',
			label: m.lanestrip_action_rename(),
			icon: IconRename,
			run: () => {
				startRename(lane.laneId, lane.title);
			}
		});

		if (lane.kind === 'lab') {
			items.push({
				kind: 'item',
				label: m.lanestrip_action_close(),
				icon: IconClose,
				run: () => {
					void handleCloseLane(lane.laneId);
				}
			});
			const prototypeId = lane.labPrototypeId;
			if (prototypeId) {
				items.push({ kind: 'separator' });
				items.push({
					kind: 'item',
					label: m.lanestrip_action_delete_prototype(),
					icon: IconTrash,
					danger: true,
					run: () => {
						requestDeletePrototype(lane.laneId, lane.title, prototypeId);
					}
				});
			}
		} else {
			items.push({
				kind: 'item',
				label: m.lanestrip_action_integrate_main(),
				icon: IconDiff,
				run: () => {
					onReviewLane?.(lane);
				}
			});
			items.push({ kind: 'separator' });
			items.push({
				kind: 'item',
				label: lane.adopted
					? m.l10n_cmp_lane_discard_action()
					: m.lanestrip_action_delete_worktree(),
				icon: IconTrash,
				danger: true,
				run: () => {
					void requestDeleteWorktree(
						lane.laneId,
						lane.title,
						lane.branch ?? undefined,
						lane.adopted
					);
				}
			});
		}

		contextMenu.open(event, {
			label: lane.title,
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}

	async function handleOpenNewMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		const invoker = event.currentTarget as HTMLElement;

		const actionOptions: ProjectLaneActionsOptions = {
			onCreateWorktree: () => void handleCreateNewLane(),
			onOpenBranch: (branch) => void handleOpenBranch(branch),
			onRequestDelete: (entry) => {
				if (entry.kind === 'lab') {
					requestDeletePrototype(entry.laneId, entry.title, entry.prototypeId);
				} else {
					void requestDeleteWorktree(entry.laneId, entry.title);
				}
			},
			onProfileReview: (review) => {
				profileReview = review as ProjectProfileReview;
			}
		};

		if (!project.canonicalProjectPath || project.labDraft) {
			const items = await projectLaneActions(project, actionOptions);
			contextMenu.open(event, {
				label: m.lanestrip_tab_new(),
				items,
				invoker
			});
			return;
		}

		// Mostra subito il menu con lo stato di caricamento dei branch
		const initialItems = await projectLaneActions(project, {
			...actionOptions,
			branchesState: { loading: true, error: null, data: null }
		});
		contextMenu.open(event, {
			label: m.lanestrip_tab_new(),
			items: initialItems,
			invoker
		});

		// Carica i branch asincronamente e aggiorna il menu in tempo reale
		try {
			const branchesData = await fetchWorktreeBranches(project.canonicalProjectPath, project.machineId);
			const updatedItems = await projectLaneActions(project, {
				...actionOptions,
				branchesState: { loading: false, error: null, data: branchesData }
			});
			contextMenu.updateItems(updatedItems);
		} catch (err) {
			console.warn('Caricamento branch fallito per il menu:', err);
			const errorItems = await projectLaneActions(project, {
				...actionOptions,
				branchesState: { loading: false, error: String(err), data: null }
			});
			contextMenu.updateItems(errorItems);
		}
	}

	async function handleOpenBranch(branch: WorktreeBranchEntry) {
		if (isCreating) return;
		try {
			const review = await reviewProjectProfile(project);
			if (review?.needsConsent) {
				profileReview = review;
				pendingAdoptBranch = branch;
				return;
			}
		} catch (error) {
			console.error('Analisi del profilo di progetto fallita:', error);
		}
		openBranch(branch);
	}

	function openBranch(branch: WorktreeBranchEntry) {
		if (isCreating) return;
		// La scheda in attesa nasce nella riga corsie prima della chiamata:
		// il clic ha un posto dove mostrare l'esito anche se la corsia vive
		// sull'altra macchina (R-MI-88, COM-010).
		laneCreations.start({
			projectId: project.id,
			kind: 'lane',
			label: m.tm_arrivals_opening_branch({ branch: branch.name }),
			run: () => runOpenBranch(branch)
		});
	}

	async function runOpenBranch(branch: WorktreeBranchEntry) {
		isCreating = true;
		try {
			const record = await laneOrchestrator.openBranchLane(project, {
				branch: branch.name,
				kind: branch.kind
			});
			rovingLaneId = record.laneId;
		} finally {
			isCreating = false;
		}
	}

	async function handleCreateNewLane() {
		if (isCreating) return;
		await prepareAndCreateLane();
	}

	async function prepareAndCreateLane() {
		try {
			const review = await reviewProjectProfile(project);
			if (review?.needsConsent) {
				profileReview = review;
				pendingAdoptBranch = null;
				return;
			}
		} catch (error) {
			console.error('Analisi del profilo di progetto fallita:', error);
		}
		createLane();
	}

	async function confirmProfile(accepted: string[]) {
		const review = profileReview;
		profileReview = null;
		const branchToAdopt = pendingAdoptBranch;
		pendingAdoptBranch = null;
		if (review) {
			try {
				await recordAllowlistDecision(project, {
					accepted,
					reviewed: review.pendingCandidates.map((candidate) => candidate.relativePath)
				});
			} catch (error) {
				console.error('Registrazione del consenso sui file locali fallita:', error);
			}
		}
		if (branchToAdopt) {
			openBranch(branchToAdopt);
		} else {
			createLane();
		}
	}

	function createLane() {
		if (isCreating) return;
		laneCreations.start({
			projectId: project.id,
			kind: 'lane',
			label: m.lanestrip_new_worktree(),
			run: () => runCreateLane()
		});
	}

	async function runCreateLane() {
		isCreating = true;
		try {
			const record = await laneOrchestrator.createNewLane(project);
			rovingLaneId = record.laneId;
		} finally {
			isCreating = false;
		}
	}

	/**
	 * Apre l'errore della creazione fallita sotto la sua scheda: «Riprova» ripete
	 * lo stesso tentativo e «Scarta» toglie la scheda (COM-010).
	 */
	function openCreationError(creation: LaneCreation, anchor: HTMLElement) {
		if (creation.status !== 'error') return;
		creationError = { id: creation.id, kind: creation.kind, anchor };
	}

	async function retryCreation() {
		const target = creationError;
		if (!target) return;
		// Se fallisce di nuovo `AnchoredConfirm` mostra l'esito dentro di se'.
		await laneCreations.retry(target.id);
		creationError = null;
	}

	function discardCreation() {
		const target = creationError;
		creationError = null;
		if (target) laneCreations.discard(target.id);
	}

	function handleTablistKeydown(event: KeyboardEvent) {
		if (!tablistEl) return;
		// Le schede di creazione non hanno una corsia da raggiungere: restano
		// fuori dal giro delle frecce finche' non diventano una corsia vera.
		const tabs = Array.from(
			tablistEl.querySelectorAll<HTMLButtonElement>('button[role="tab"][data-lane-id]')
		);
		if (tabs.length === 0) return;

		const currentIndex = tabs.findIndex((el) => el.getAttribute('data-lane-id') === rovingLaneId);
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
			const nextLaneId = targetTab.getAttribute('data-lane-id');
			if (nextLaneId) {
				rovingLaneId = nextLaneId;
				// Il fuoco non deve scattare: prima lo si sposta senza scroll,
				// poi la scheda entra in vista con la transizione condivisa.
				targetTab.focus({ preventScroll: true });
				revealLaneTab(targetTab);
			}
		}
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
			<!-- Tab Principale fissa -->
			<div
				class="lane-tab-item"
				class:selected={activeLaneId === MAIN_LANE_ID}
				class:attention={mainDisplayState === 'attention' || mainDisplayState === 'conflict'}
				class:finished={activeLaneId !== MAIN_LANE_ID && (mainDisplayState === 'finished' || mainDisplayState === 'review_ready')}
			>
				<button
					type="button"
					role="tab"
					class="lane-tab"
					class:selected={activeLaneId === MAIN_LANE_ID}
					aria-selected={activeLaneId === MAIN_LANE_ID}
					tabindex={rovingLaneId === MAIN_LANE_ID ? 0 : -1}
					data-lane-id={MAIN_LANE_ID}
					onclick={() => selectLane(MAIN_LANE_ID)}
				>
					<span class="lane-title">{m.lanestrip_tab_main()}</span>
				</button>
			</div>

			<!-- Corsie secondarie -->
			{#each secondaryLanes as lane, laneIndex (lane.laneId)}
				{@const laneState = classifyLaneState(lane)}
				{@const isSelected = activeLaneId === lane.laneId}
				{@const pendingCleanup =
					cleanupPending[lane.laneId] ??
					(lane.recoveryState === 'cleanup_pending' ? m.lanestrip_cleanup_pending() : null)}
				{@const isLab = lane.kind === 'lab'}
				<div
					class="lane-tab-item"
					class:selected={isSelected}
					class:attention={laneState === 'attention' || laneState === 'conflict'}
					class:finished={!isSelected && (laneState === 'finished' || laneState === 'review_ready')}
					in:badgeReveal={{ duration: 300, blur: 2, delay: laneIndex * 40 }}
					out:badgeReveal={{ duration: 210, blur: 2 }}
				>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						class:selected={isSelected}
						aria-selected={isSelected}
						tabindex={rovingLaneId === lane.laneId ? 0 : -1}
						data-lane-id={lane.laneId}
						onclick={() => selectLane(lane.laneId)}
						ondblclick={() => startRename(lane.laneId, lane.title)}
						oncontextmenu={(e) => handleTabContextMenu(e, lane)}
					>
						<span class="lane-type-icon" aria-hidden="true">
							{#if laneState === 'working'}
								<span class="lane-work-ring"></span>
							{:else if isLab}
								<IconLab />
							{:else}
								<IconGitBranch />
							{/if}
						</span>
						{#if copies.length > 1}
							<span title={copies.find((copy) => copy.project.id === project.id)?.name}>
								<MachineGlyph kind={projectStore.isRemote(project) ? 'remote' : 'here'} size={12} />
							</span>
						{/if}

						{#if renamingLaneId === lane.laneId}
							<input
								bind:this={renameInputEl}
								type="text"
								class="lane-rename-input"
								bind:value={renameDraft}
								maxlength={LANE_TITLE_MAX}
								onkeydown={(e) => {
									// Le frecce e Home/End servono al cursore del testo, non alla
									// navigazione fra le tab gestita dal tablist; lo spazio non deve
									// attivare il pulsante della tab che contiene il campo.
									e.stopPropagation();
									if (e.key === 'Enter') {
										e.preventDefault();
										void commitRename(lane.laneId);
									} else if (e.key === 'Escape') {
										e.preventDefault();
										cancelRename();
									}
								}}
								onblur={() => void commitRename(lane.laneId)}
								onclick={(e) => e.stopPropagation()}
							/>
						{:else}
							<span class="lane-title">{lane.title}</span>
						{/if}

						{#if pendingCleanup}
							<span class="lane-cleanup-warn" title={pendingCleanup} role="img" aria-label={pendingCleanup}>
								<IconWarning />
							</span>
						{/if}
					</button>

					<!-- Pronta per la revisione: l'azione resta nel flusso con l'etichetta,
					     perche' e' la cosa da fare adesso e non deve dipendere dall'hover. -->
					{#if !isLab && laneState === 'review_ready'}
						<button
							type="button"
							class="lane-action-btn lane-integrate-btn ready"
							title={m.lanestrip_action_integrate()}
							aria-label={m.lanestrip_action_integrate()}
							onclick={(e) => {
								e.stopPropagation();
								onReviewLane?.(lane);
							}}
						>
							<IconDiff />
							<span class="action-label">{m.lanestrip_action_integrate()}</span>
						</button>
					{/if}
					<div class="lane-tab-actions">
						<div class="lane-tab-actions-inner">
							{#if !isLab && laneState !== 'review_ready'}
								<button
									type="button"
									class="lane-action-btn lane-integrate-btn"
									title={m.lanestrip_action_integrate()}
									aria-label={m.lanestrip_action_integrate()}
									onclick={(e) => {
										e.stopPropagation();
										onReviewLane?.(lane);
									}}
								>
									<IconDiff />
								</button>
							{/if}
							<button
								type="button"
								class="lane-action-btn lane-close-btn"
								title={m.lanestrip_action_close()}
								aria-label={m.lanestrip_action_close()}
								onclick={(e) => {
									e.stopPropagation();
									void handleCloseLane(lane.laneId);
								}}
							>
								<IconClose />
							</button>
						</div>
					</div>
				</div>
			{/each}
			<!-- Creazioni in corso o non riuscite: la scheda nasce gia' nella riga
			     corsie, cosi' il clic ha un posto dove mostrare l'esito (COM-010). -->
			{#each laneCreations.forProject(project.id) as creation (creation.id)}
				<div class="lane-tab-item" class:creation-error={creation.status === 'error'}>
					<button
						type="button"
						role="tab"
						class="lane-tab"
						aria-selected="false"
						aria-disabled={creation.status === 'pending'}
						tabindex="-1"
						title={creation.status === 'error'
							? (creation.kind === 'prototype'
								? m.lane_creation_prototype_failed()
								: m.lane_creation_lane_failed())
							: m.lane_creation_in_progress({ label: creation.label })}
						aria-label={creation.status === 'error'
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
				<div class="lane-tab-item">
					<button type="button" role="tab" class="lane-tab" aria-selected="false"
						tabindex={rovingLaneId === key ? 0 : -1}
						data-lane-id={key}
						title={m.lane_on_machine({ lane: lane.title, machine: copy.name })}
						aria-label={m.lane_on_machine({ lane: lane.title, machine: copy.name })}
						onclick={() => void onOpenCopy(copy.project.id, lane.laneId)}>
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

	<!-- Pulsante + icon-only senza freccia ne' testo: nascosto per progetti esterni -->
	{#if !project.external}
		<button
			type="button"
			class="lane-new-btn"
			title={m.lanestrip_tab_new()}
			aria-label={m.lanestrip_tab_new()}
			onclick={handleOpenNewMenu}
			disabled={isCreating}
		>
			<IconPlus />
		</button>
	{/if}
</nav>

<!-- Dialogo conferma eliminazione definitiva worktree -->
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
			<p id="lane-delete-desc" class="lane-dialog-desc">
				{#if deleteConfirmTarget.prototypeId}
					{m.lab_delete_dialog_message({ name: deleteConfirmTarget.title })}
				{:else if deleteConfirmTarget.adopted}
					{m.l10n_cmp_lane_discard_adopted_message({ name: deleteConfirmTarget.title })}
				{:else}
					{m.lanestrip_delete_dialog_message({ name: deleteConfirmTarget.title })}
				{/if}
			</p>
			{#if !deleteConfirmTarget.prototypeId && deleteConfirmTarget.loss}
				<p class="lane-dialog-desc lane-dialog-loss" role="alert">
					<IconWarning />
					<span>
						{unintegratedWarning(deleteConfirmTarget.loss)}
					</span>
				</p>
			{/if}
			{#if deleteError}
				<p class="lane-dialog-desc lane-dialog-error" role="alert">
					{m.project_tabs_lanes_delete_failed({ error: deleteError })}
				</p>
			{/if}
		{/if}
	{/snippet}
	{#snippet footer()}
		<button
			type="button"
			class="ui-button ui-button-secondary"
			onclick={() => (deleteConfirmTarget = null)}
		>
			{m.lanestrip_delete_dialog_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-danger"
			onclick={() => void executeDelete()}
		>
			{deleteError
				? m.surface_error_retry()
				: deleteConfirmTarget?.adopted
					? m.l10n_cmp_lane_discard_confirm()
					: m.lanestrip_delete_dialog_confirm()}
		</button>
	{/snippet}
</Dialog>

<!-- Errore di creazione ancorato alla scheda fallita: «Riprova» ripete lo
     stesso tentativo, «Scarta» toglie la scheda (COM-010). -->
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
	detection={profileReview?.detection ?? null}
	candidates={profileReview?.pendingCandidates ?? []}
	onConfirm={(accepted) => void confirmProfile(accepted)}
	onCancel={() => {
		profileReview = null;
		pendingAdoptBranch = null;
	}}
/>

<style>
	.lane-strip {
		display: flex;
		align-items: center;
		height: 34px;
		background-color: var(--bg-base);
		border-bottom: 1px solid var(--line);
		padding: 0 var(--space-2);
		user-select: none;
		z-index: calc(var(--z-topbar) - 1);
		flex-shrink: 0;
		position: relative;
		gap: 2px;
	}

	.lane-scroll-btn {
		height: 24px;
		width: 18px;
		border: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink-muted);
		border-radius: var(--radius-md);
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
		border-color: var(--line-strong);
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
		/* Non cresce: il + segue l'ultima corsia invece di finire a destra,
		   sopra il pulsante della nuova chat. Si restringe solo se le tab traboccano. */
		flex: 0 1 auto;
		scroll-behavior: smooth;
	}

	.lane-tablist-track::-webkit-scrollbar {
		display: none;
	}

	/* Le estremita' sfumate dicono che la riga continua oltre il bordo
	   visibile: senza, l'ultima corsia sembra tagliata dalla finestra.
	   La maschera e' solo visiva e non intercetta clic ne' scorrimento. */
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

	/* Con movimento ridotto la striscia si sposta senza animazione, anche
	   quando a guidarla e' un'API di scorrimento. */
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
		gap: 2px;
		flex-shrink: 0;
	}

	.lane-tab-item {
		display: inline-flex;
		align-items: center;
		height: 26px;
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background-color: transparent;
		color: var(--ink-muted);
		transition: var(--transition-control);
		position: relative;
	}

	.lane-tab-item:hover:not(.selected) {
		background-color: var(--bg-hover);
		color: var(--ink);
	}

	/* La corsia scelta non cambia peso del testo: un titolo piu' pesante
	   allarga la scheda e sposta di lato le corsie vicine. Fondo rialzato,
	   filetto e icona d'accento bastano a distinguerla. */
	.lane-tab-item.selected {
		background-color: var(--bg-raised);
		color: var(--ink);
		border-color: var(--line-strong);
	}

	/* Stato: un segnalino sull'icona della corsia, non un anello sul bordo.
	   Il filetto della corsia scelta resta quello neutro. Si muove solo il
	   segnalino che chiede una risposta. */
	.lane-tab-item.attention .lane-type-icon::after,
	.lane-tab-item.finished .lane-type-icon::after {
		content: '';
		position: absolute;
		top: -3px;
		right: -4px;
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background-color: var(--warn);
		box-shadow: 0 0 0 1.5px var(--bg-base);
		pointer-events: none;
	}

	.lane-tab-item.attention .lane-type-icon::after {
		animation: breathing-amber-ring var(--dur-breathing, 1.9s) var(--ease-breathing, cubic-bezier(0.4, 0, 0.2, 1)) infinite;
		will-change: opacity;
	}

	.lane-tab-item.finished .lane-type-icon::after {
		background-color: var(--ink-faint);
	}

	/* Il segnalino ritaglia il suo alone sul fondo della scheda, non su
	   quello della striscia: sulla corsia scelta il fondo e' --bg-raised. */
	.lane-tab-item.selected .lane-type-icon::after {
		box-shadow: 0 0 0 1.5px var(--bg-raised);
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

	/* Agente al lavoro: l'anello prende il posto dell'icona. Cambia la forma,
	   non solo il colore, e non chiama nessuno: l'unico che respira in ambra
	   resta "serve una risposta". Il quarto in ink e' lo stesso di StatusMark. */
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
		padding: 0 var(--space-2);
		border: none;
		border-radius: inherit;
		background: transparent;
		color: inherit;
		font-family: inherit;
		font-size: var(--text-caption);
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

	.lane-rename-input {
		width: 120px;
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

	/* Azioni della tab: si aprono in colonna sull'hover o sulla tab
	   selezionata, con lo stesso `0fr -> 1fr` della rivelazione nella barra
	   progetti. Nascoste non occupano spazio (a riposo la tab e' larga quanto
	   il nome) e non si sovrappongono al titolo, che resta leggibile anche con
	   gli sfondi traslucidi di hover. */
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
		background-color: color-mix(in srgb, var(--brand) 12%, transparent);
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

	/* Pulsante + compatto (icon-only) */
	.lane-new-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border-radius: var(--radius-md);
		border: 1px dashed var(--line);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		transition: var(--transition-control);
		flex-shrink: 0;
		margin-left: var(--space-1);
	}

	.lane-new-btn:hover:not(:disabled) {
		border-color: var(--line-strong);
		color: var(--ink);
		background-color: var(--bg-hover);
	}

	.lane-new-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.lane-new-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.lane-new-btn :global(svg) {
		width: 13px;
		height: 13px;
	}

	.lane-dialog-desc {
		margin: 0;
		font-size: var(--text-body);
		color: var(--ink-muted);
		line-height: 1.45;
	}
	.lane-dialog-loss {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin-top: var(--space-2);
		color: var(--danger);
		--icon-size: 14px;
	}
	.lane-dialog-loss :global(svg) {
		flex-shrink: 0;
		margin-top: 2px;
	}
	/* L'errore appartiene alla conferma che l'ha provocato: stesso dialogo,
	   con «Riprova» come azione principale. */
	.lane-dialog-error {
		margin-top: var(--space-2);
		color: var(--danger);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
	}

	/* Scheda di una creazione in corso o fallita (COM-010): resta nella riga
	   corsie, col motivo a un clic. */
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
