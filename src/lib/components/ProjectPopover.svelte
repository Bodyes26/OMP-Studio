<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { projectStore, normalizeProjectPath, isWindows, type Project } from '#lib/stores/projects.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { notificationManager } from '#lib/stores/notifications.svelte.ts';
	import { companionStore } from '#lib/stores/companion.svelte.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import { gitDiffStore } from '#lib/stores/gitDiff.svelte.ts';
	import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
	import { MAIN_LANE_ID, type AgentLane, type ProjectId } from '#lib/types/lanes.ts';
	import { automationsStore } from '#lib/automations/store.svelte.ts';
	import { askQuestionText } from '#lib/agent/askTitle.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { associateDraftToProject } from '#lib/lanes/laneActions.ts';
	import { revealItemInDir } from '@tauri-apps/plugin-opener';
	import HuePicker from './HuePicker.svelte';
	import ProjectQueueView from './ProjectQueueView.svelte';
	import ProjectAssistantView from './ProjectAssistantView.svelte';
	import { assistantSettings, assistantFeatureActive } from '#lib/stores/composerAssistant.svelte.ts';
	import ProjectGitView from './ProjectGitView.svelte';
	import ProjectLanesView from './ProjectLanesView.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import PeerUpdateNotice from '#lib/components/PeerUpdateNotice.svelte';
	import RemoteOpenItems from '#lib/components/RemoteOpenItems.svelte';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { provenance, copyDivergence, copyPending, divergenceSummary, pendingSummary, linkCandidates, decidedCopies, originUpdates, machineName, refreshCopiesGit, type LinkCandidate, type MachineCopy, type OriginUpdate } from '#lib/stores/projectMachines.svelte.ts';
	import { copyKeyOf, projectLinks } from '#lib/stores/projectLinks.svelte.ts';
	import { applyAutoDispatch } from '#lib/stores/autoDispatchSwitch.ts';
	import { autoDispatchRow } from '#lib/stores/autoDispatchPlan.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { agoParts } from '#lib/stores/machineStatus.ts';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { closePreviews, requestPreview } from '#lib/backend/remotePreview.svelte.ts';
	import { elsewhereOpenItems } from '#lib/remote/openItems.ts';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import IconAutomation from './automations/IconAutomation.svelte';
	import {
		IconArrowLeft, IconArrowRight, IconChevronLeft, IconChevronRight,
		IconClose, IconCopy, IconGhost, IconLab, IconGitBranch, IconPlus,
		IconQueue, IconFolderOpen, IconEyeOff, IconCheck, IconBell, IconBellOff, IconSparkles
	} from '#lib/icons.ts';

	interface Props {
		project: Project;
		anchor: HTMLElement | null;
		pinned?: boolean;
		opening: { initialView: 'home' | 'assistant' };
		onAssistantSettings: () => void;
		autoHue: number;
		onClose: () => void;
		onHoverChange: (inside: boolean) => void;
		onRunTask?: (projectId: string, taskId: string, follow: boolean, newWorktree?: boolean) => boolean | Promise<boolean>;
		onEditTask?: (projectId: string, taskId: string) => void;
		onNewTask?: (projectId: string) => void;
		onRequestCloseProject: (projectId: string) => void;
		onReviewLane: (lane: AgentLane | LaneRecord) => void;
		canRunTask?: (projectId: string) => boolean;
		runReason?: (projectId: string) => string;
		waitReason?: (projectId: string) => string;
		/** Passaggio a un'altra copia del progetto mostrato (R-MI-85). */
		onSwitchCopy: (projectId: string, laneId?: string) => void | Promise<void>;
	}
	let { project, anchor, pinned = false, opening, onAssistantSettings, autoHue, onClose, onHoverChange,
		onRunTask, onEditTask, onNewTask, onRequestCloseProject, onReviewLane,
		canRunTask, runReason, waitReason, onSwitchCopy }: Props = $props();

	type View = 'home' | 'assistant' | 'queue' | 'git' | 'lanes' | 'associate' | 'machines' | 'close';
	let panelEl = $state<HTMLElement | null>(null);
	let stageEl = $state<HTMLElement | null>(null);
	let bodyEl = $state<HTMLElement | null>(null);
	let fieldEl = $state<HTMLInputElement | null>(null);
	let view = $state<View>('home');
	let colorOpen = $state(false);
	let moving = $state(false);
	let fixedPosition = $state<{ left: number; top: number } | null>(null);
	let editing = $state<{ projectId: string; field: 'name' | 'label' } | null>(null);
	let fieldDraft = $state('');
	let notice = $state('');
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	let navEpoch = 0;
	let lastProjectId: string | null = null;
	let lastOpening: Props['opening'] | undefined;
	let contentEl = $state<HTMLElement | null>(null);
	let prePinned = untrack(() => pinned);
	let morphFrom: { width: number; height: number; clone: HTMLElement } | null = null;
	// Passaggio anteprima -> card fissata: e' lo stesso nodo, quindi la
	// cornice cambia misura e il vecchio contenuto sfuma sopra il nuovo.
	$effect.pre(() => {
		const next = pinned;
		if (next === prePinned) return;
		prePinned = next;
		if (!panelEl || !contentEl || reducedMotion()) return;
		const rect = panelEl.getBoundingClientRect();
		const clone = contentEl.cloneNode(true) as HTMLElement;
		clone.setAttribute('aria-hidden', 'true');
		clone.setAttribute('inert', '');
		clone.style.cssText = `position:absolute;left:0;top:0;width:${rect.width - 2}px;box-sizing:border-box;padding:${next ? 16 : 0}px;pointer-events:none;`;
		morphFrom = { width: rect.width, height: rect.height, clone };
	});
	$effect(() => {
		void pinned;
		const from = morphFrom;
		if (!from || !panelEl) return;
		morphFrom = null;
		const el = panelEl;
		const to = el.getBoundingClientRect();
		const easing = 'cubic-bezier(.22,.61,.36,1)';
		el.style.overflow = 'hidden';
		el.appendChild(from.clone);
		const done = [
			el.animate([{ width: `${from.width}px`, height: `${from.height}px` }, { width: `${to.width}px`, height: `${to.height}px` }], { duration: 210, easing }).finished,
			from.clone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: 'ease-out', fill: 'forwards' }).finished,
			contentEl?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], { duration: 210, easing }).finished
		];
		Promise.allSettled(done).then(() => {
			from.clone.remove();
			el.style.overflow = '';
		});
	});
	let lastPinned = false;

	const isDraft = $derived(Boolean(project.labDraft));
	const isScratchpad = $derived(!project.canonicalProjectPath && !isDraft);
	const hasWorkspace = $derived(Boolean(project.canonicalProjectPath) && !isDraft && !project.external);
	const gitPath = $derived(project.lane.kind === 'git' ? project.lane.workspacePath ?? project.canonicalProjectPath : null);
	const upstream = $derived(gitPath ? gitStateStore.snapshotFor(gitPath, project.machineId ?? LOCAL_MACHINE) : null);
	const canGit = $derived(hasWorkspace && gitPath && (upstream?.isGit ?? gitDiffStore.forPath(gitPath).isRepo));
	$effect(() => {
		if (hasWorkspace && gitPath) void gitDiffStore.load(gitPath);
	});
	const hue = $derived(project.colorMode === 'custom' ? project.hue : autoHue);
	const queueCount = $derived(project.canonicalProjectPath ? taskStore.tasksFor(project.canonicalProjectPath).length : 0);
	const lanes = $derived(laneStore.lanesFor(project.id as ProjectId).filter(l => l.laneId !== MAIN_LANE_ID && l.status !== 'archived' && l.status !== 'closed'));
	const attention = $derived(companionStore.attentionRequests.find(r => r.projectId === project.id));
	const realProjects = $derived(projectStore.projects.filter(p => p.canonicalProjectPath && !p.labDraft && !p.external));
	const position = $derived(projectOrder.list.findIndex(p => p.id === project.id));
	const manualOrder = $derived(settingsStore.projectBar.order === 'fixed');
	/** Dove vive il progetto (R-MI-23): macchina in uso e altre copie. */
	const prov = $derived(provenance(project));
	const onlyHere = $derived(prov.kind === 'local');
	const divergence = $derived(prov.kind === 'copies' ? copyDivergence(project) : null);
	const pending = $derived(prov.kind === 'copies' ? copyPending(project) : []);
	/**
	 * Sincronizzazione delle copie (R-MI-50): mentre il giro gira l'anteprima
	 * dice «sincronizzazione in corso», altrimenti da quanto e' ferma l'ultima.
	 * La copia locale del gruppo e' quella che ha i giri: le altre le sincronizza
	 * la loro macchina.
	 */
	// Solo la copia locale ha i giri: un progetto che qui non ha una copia si
	// sincronizza sulla sua macchina e qui non ha nulla da raccontare.
	const localCopyId = $derived(prov.copies.find((copy) => copy.local)?.project.id ?? null);
	const syncing = $derived(localCopyId !== null && copySyncStore.runningFor(localCopyId));
	const lastSyncAt = $derived(localCopyId === null ? null : copySyncStore.lastSyncFor(localCopyId));
	// Il tempo relativo invecchia mentre il pannello e' aperto, anche in anteprima.
	let syncNow = $state(Date.now());
	$effect(() => {
		const timer = window.setInterval(() => { syncNow = Date.now(); }, 30_000);
		return () => window.clearInterval(timer);
	});
	const syncText = $derived.by(() => {
		if (syncing) return m.machines_tile_syncing();
		if (lastSyncAt === null) return m.machines_tile_never();
		const { value, unit } = agoParts(syncNow - lastSyncAt);
		if (unit === 'minute' && value === 0) return m.machines_tile_now();
		return m.machines_tile_ago({ ago: i18n.formatRelativeTime(-value, unit) });
	});
	const hasLocalCopy = $derived(prov.copies.some((copy) => copy.local));
	/** Altre macchine del progetto: ognuna puo' dover aggiornare Studio (R-MI-38). */
	const remoteMachineIds = $derived([...new Set(prov.copies.filter((copy) => !copy.local && copy.project.machineId).map((copy) => copy.project.machineId!))]);
	/**
	 * Quante cose sono aperte nelle altre copie (IMP-011): una riga
	 * nell'anteprima dice che c'è qualcosa da vedere, il pannello lo elenca.
	 */
	const remoteOpenCount = $derived(
		elsewhereOpenItems(project).reduce(
			(total, entry) => total + entry.lanes.reduce(
				(sum, lane) => sum + lane.openFiles.length + (lane.previewFile ? 1 : 0),
				0
			),
			0
		)
	);
	/** Macchina in uso spenta: se il relay non risponde da qui lo dice, non è la macchina (R-MI-30). */
	const unreachableLabel = $derived(linkStore.offlineReason(prov.inUse.project.machineId ?? '') === 'relay'
		? m.project_popover_relay_unreachable({ machine: prov.inUse.name })
		: m.project_popover_machine_unreachable({ machine: prov.inUse.name }));
	// Identità delle copie (R-MI-32): fork senza origin da confermare e copie
	// con l'origin di prima di una rinomina su GitHub.
	const candidates = $derived(linkCandidates(project));
	// Decisioni gia' prese, condivise fra le macchine e modificabili da qui (R-MI-44).
	const decided = $derived(decidedCopies(project));
	const renames = $derived(originUpdates(project));
	function linkCopies(candidate: LinkCandidate) {
		projectLinks.link(candidate.root, [copyKeyOf(candidate.mine), copyKeyOf(candidate.other)]);
	}
	function keepApart(candidate: LinkCandidate) {
		projectLinks.refuse(copyKeyOf(candidate.mine), copyKeyOf(candidate.other), candidate.root);
	}
	async function updateOrigin(update: OriginUpdate) {
		// La card puo' passare a un altro progetto durante l'attesa.
		const source = project;
		try {
			await invoke('github_update_origin', { projectPath: update.copy.canonicalProjectPath, slug: update.slug }, { machine: update.copy.machineId ?? LOCAL_MACHINE });
			refreshCopiesGit(source, true);
		} catch (error) {
			if (project.id === source.id) flash(String(error));
		}
	}
	/** A turno in corso la macchina non si cambia: lo spostamento è la fase 3 (R-MI-14). */
	const machineBusy = $derived(prov.inUse.project.lane.agentState === 'working');
	const autoOwner = $derived(prov.copies.find((copy) => copy.project.autoDispatch) ?? null);
	/** Macchine scelte per «Chiudi progetto…»: tutte quelle raggiungibili. */
	let closeSelection = $state<Record<string, boolean>>({});
	const closeTargets = $derived(prov.copies.filter((copy) => copy.online && closeSelection[copy.project.id] !== false));
	const stateLabel = $derived.by(() => {
		switch (project.lane.agentState) {
			case 'working': return m.topbar_agent_state_working();
			case 'attention': return m.topbar_agent_state_attention();
			case 'finished': return m.topbar_agent_state_finished();
			case 'unknown': return m.topbar_agent_state_unknown();
			default: return m.topbar_agent_state_idle();
		}
	});
	const assistant = $derived(assistantSettings.forProject(project.id));
	const rewriteLabels = $derived({
		off: m.settings_assistant_rewrite_off(),
		manual: m.settings_assistant_rewrite_manual(),
		complex: m.settings_assistant_rewrite_complex(),
		always: m.settings_assistant_rewrite_always()
	});
	const assistantStatus = $derived.by(() => {
		switch (assistant.rewrite) {
			case 'off': return assistant.classify ? m.assistant_menu_only_classify() : m.assistant_menu_disabled();
			case 'complex': return m.assistant_menu_smart();
			default: return rewriteLabels[assistant.rewrite];
		}
	});
	const title = $derived(view === 'assistant' ? m.settings_nav_assistant() : view === 'queue' ? m.project_tabs_core_queue() : view === 'git' ? m.project_tabs_core_git() : view === 'lanes' ? m.project_tabs_core_lanes() : view === 'machines' ? (prov.kind === 'copies' ? m.project_popover_machines() : m.project_popover_machine()) : view === 'close' ? m.project_popover_close_project() : m.lab_lane_associate_project());
	const displayPath = $derived.by(() => {
		const path = project.canonicalProjectPath;
		if (!path) return '';
		const normalized = normalizeProjectPath(path).replaceAll('\\', '/');
		const root = normalizeProjectPath(projectStore.projectRoot).replaceAll('\\', '/');
		if (!root) return normalized;
		const key = isWindows ? normalized.toLowerCase() : normalized;
		const rootKey = isWindows ? root.toLowerCase() : root;
		if (key === rootKey) return '~';
		const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`;
		return key.startsWith(prefix) ? `~/${normalized.slice(prefix.length)}` : normalized;
	});

	function reducedMotion() {
		return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.animations === 'false';
	}
	function flash(text: string) {
		notice = text;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => { notice = ''; }, 2600);
	}
	function beginEdit(field: 'name' | 'label') {
		finishEdit(true);
		editing = { projectId: project.id, field };
		fieldDraft = field === 'name' ? project.name : project.label ?? '';
	}
	function finishEdit(save: boolean) {
		const target = editing;
		if (!target) return;
		editing = null;
		if (!save || !projectStore.projects.some(p => p.id === target.projectId)) return;
		if (target.field === 'name') projectStore.renameProject(target.projectId, fieldDraft);
		else projectStore.setProjectLabel(target.projectId, fieldDraft);
	}
	function fieldKeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' && event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		finishEdit(event.key === 'Enter');
	}
	$effect(() => {
		if (editing && fieldEl) {
			fieldEl.focus({ preventScroll: true });
			fieldEl.select();
		}
	});
	$effect(() => {
		const nextId = project.id;
		const nextPinned = pinned;
		const changedProject = nextId !== lastProjectId;
		if (changedProject || opening !== lastOpening) {
			lastOpening = opening;
			untrack(() => finishEdit(true));
			lastProjectId = nextId;
			view = opening.initialView;
			closeSelection = {};
			colorOpen = false;
			fixedPosition = null;
			notice = '';
			moving = false;
			navEpoch++;
		}
		if (nextPinned && (!lastPinned || changedProject)) {
			void tick().then(() => {
				if (project.id === nextId && pinned) panelEl?.focus({ preventScroll: true });
			});
		}
		lastPinned = nextPinned;
	});

	async function navigate(next: View) {
		finishEdit(true);
		if (next === view) return;
		const epoch = ++navEpoch;
		const sourceId = project.id;
		const height = stageEl?.getBoundingClientRect().height ?? 0;
		moving = true;
		if (bodyEl && !reducedMotion()) {
			await bodyEl.animate([{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: `translateX(${next === 'home' ? 8 : -8}px)` }], { duration: 90, easing: 'ease-out' }).finished.catch(() => {});
		}
		if (epoch !== navEpoch || sourceId !== project.id) return;
		view = next;
		colorOpen = false;
		await tick();
		if (epoch !== navEpoch || !stageEl) return;
		stageEl.scrollTop = 0;
		const targetHeight = stageEl.getBoundingClientRect().height;
		if (!reducedMotion()) {
			const animations: Animation[] = [];
			if (height && height !== targetHeight) animations.push(stageEl.animate([{ height: `${height}px` }, { height: `${targetHeight}px` }], { duration: 210, easing: 'cubic-bezier(.22,.61,.36,1)' }));
			if (bodyEl) animations.push(bodyEl.animate([{ opacity: 0, transform: `translateX(${next === 'home' ? -8 : 8}px)` }, { opacity: 1, transform: 'translateX(0)' }], { duration: 210, easing: 'cubic-bezier(.22,.61,.36,1)' }));
			await Promise.allSettled(animations.map(a => a.finished));
		}
		if (epoch !== navEpoch) return;
		moving = false;
		bodyEl?.querySelector<HTMLElement>('button:not(:disabled), input')?.focus({ preventScroll: true });
	}
	async function shift(delta: number) {
		if (!manualOrder || !panelEl) return;
		const rect = panelEl.getBoundingClientRect();
		fixedPosition = { left: rect.left, top: rect.top };
		projectStore.shiftProject(project.id, delta);
	}
	function releasePosition() { fixedPosition = null; }
	function closePanel() { finishEdit(true); onClose(); }
	function requestCloseProject() {
		const id = project.id;
		closePanel();
		onRequestCloseProject(id);
	}
	function newTask() {
		const id = project.id;
		closePanel();
		onNewTask?.(id);
	}
	async function copyPath(path = project.canonicalProjectPath) {
		const target = project;
		if (!path) return;
		try {
			await navigator.clipboard.writeText(path);
			if (project.id === target.id) flash(m.project_popover_toast_copied());
		} catch {
			if (project.id === target.id) flash(m.project_popover_toast_copy_failed());
		}
	}
	/**
	 * Copia in uso (R-MI-13, R-MI-23): su un progetto mostrato si passa a
	 * quella copia, come l'indicatore sotto il composer; altrimenti cambia
	 * solo dove nasceranno le prossime chat, senza saltare su quel progetto.
	 */
	function pickInUse(copy: MachineCopy) {
		if (copy.inUse || !copy.online || machineBusy) return;
		if (prov.copies.some((candidate) => candidate.project.id === projectStore.activeId)) {
			// Stesso progetto a video: si passa come l'indicatore del composer,
			// con il velo e le modifiche non committate (R-MI-85, R-MI-63).
			void onSwitchCopy(copy.project.id);
		} else {
			projectStore.markUsed(copy.project.id);
		}
	}
	/**
	 * L'auto-avvio è acceso su una sola copia (F20): accenderlo qui lo spegne
	 * altrove. La regola, e il comando all'host, vivono in
	 * `autoDispatchSwitch.ts`: la coda rapida usa la stessa, o per una tessera
	 * remota l'interruttore cambiava solo la vista.
	 */
	function pickAutoDispatch(copy: MachineCopy) {
		if (!copy.online || copy.project.autoDispatch) return;
		const source = project;
		void applyAutoDispatch(
			prov.copies.map((candidate) => autoDispatchRow(candidate.project)),
			copy.project.id,
			true
		).catch((error) => {
			if (project.id === source.id) flash(String(error));
		});
	}
	/** Toglie le tessere remote solo da questa finestra (R-MI-20). */
	function hideHere() {
		const ids = prov.copies.filter((copy) => !copy.local).map((copy) => copy.project.id);
		closePanel();
		for (const id of ids) projectStore.hideRemote(id);
	}
	/**
	 * Chiude sulle macchine scelte (R-MI-20). La copia locale passa dalla
	 * chiusura di sempre, che chiede conferma per il lavoro in corso; quelle
	 * remote ricevono il comando, e la loro tessera sparisce con il riepilogo.
	 *
	 * R-MI-88: la tessera sparisce subito, senza aspettare la risposta
	 * dell'host; se la chiusura fallisce torna al suo posto e l'avviso dice su
	 * quale macchina, perche' il popover a quel punto e' gia' chiuso.
	 */
	function closeOnSelected() {
		const targets = closeTargets;
		if (targets.length === 0) return;
		closePanel();
		for (const copy of targets) {
			if (copy.local) {
				onRequestCloseProject(copy.project.id);
				continue;
			}
			projectStore.beginRemoteClose(copy.project.id);
			void linkStore
				.command(copy.machineId, { kind: 'close_project', projectId: copy.project.hostProjectId ?? '' })
				.catch((error) => {
					projectStore.endRemoteClose(copy.project.id);
					machineAlertFeed.announce(
						m.project_popover_close_failed({ machine: copy.name, error: String(error) }),
						'error'
					);
				});
		}
	}
	function copyLaneCount(copy: MachineCopy): number {
		const lanes = copy.local
			? laneStore.lanesFor(copy.project.id as ProjectId)
			: (projectStore.remoteLanes[copy.project.id] ?? []);
		return lanes.filter((lane) => lane.laneId !== MAIN_LANE_ID && lane.status !== 'archived' && lane.status !== 'closed').length;
	}
	async function reveal() {
		const target = project;
		if (!target.canonicalProjectPath) return;
		try { await revealItemInDir(target.canonicalProjectPath); }
		catch (error) { if (project.id === target.id) flash(String(error)); }
	}
	async function associate(target: Project) {
		const draft = project;
		if (!target.canonicalProjectPath) return;
		try {
			await associateDraftToProject(draft, target.canonicalProjectPath);
			if (project.id === draft.id) closePanel();
		} catch (error) { if (project.id === draft.id) flash(String(error)); }
	}
	function openAttention() {
		projectStore.setActive(project.id);
		closePanel();
		void tick().then(() => document.querySelector<HTMLElement>('.composer-editor')?.focus());
	}
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.preventDefault();
		event.stopPropagation();
		if (editing) { finishEdit(false); return; }
		if (colorOpen) { colorOpen = false; return; }
		if (view !== 'home') { void navigate('home'); return; }
		closePanel();
	}
	$effect(() => {
		if (!pinned) return;
		function outside(event: PointerEvent) {
			const target = event.target;
			if (!(target instanceof Element) || panelEl?.contains(target)) return;
			finishEdit(true);
			// Un altro trigger aggiorna la card esistente, senza smontarla al pointerdown.
			if (!fixedPosition && (target.closest('[data-project-menu-trigger]') || (event.button === 2 && target.closest('[data-tab-id]')))) return;
			closePanel();
		}
		function pointermove(event: PointerEvent) {
			if (fixedPosition && event.target instanceof Node && !panelEl?.contains(event.target)) releasePosition();
		}
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('pointermove', pointermove, { passive: true });
		document.documentElement.addEventListener('pointerleave', releasePosition);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			document.removeEventListener('pointermove', pointermove);
			document.documentElement.removeEventListener('pointerleave', releasePosition);
		};
	});
	$effect(() => () => {
		finishEdit(true);
		clearTimeout(noticeTimer);
		navEpoch++;
	});
</script>

<div bind:this={panelEl} class="project-popover" class:preview={!pinned} popover="manual"
	role={pinned ? 'dialog' : 'tooltip'} aria-modal={pinned ? false : undefined}
	aria-label={m.project_popover_aria_label({ name: project.name })} tabindex="-1"
	use:anchoredPopover={{ anchor, offset: 6, constrainHeight: true, motion: true, fixedPosition }}
	onpointerenter={() => onHoverChange(true)} onpointerleave={() => onHoverChange(false)} onkeydown={keydown}
>
	<div class="popover-content" bind:this={contentEl}>
	{#if !pinned}
		{#if !onlyHere && hasWorkspace}
			<!-- Prima dove gira, poi il progetto (R-MI-23, F22). -->
			<div class="peek-machine">
				<MachineGlyph kind={prov.inUse.local ? 'here' : prov.inUse.online ? 'remote' : 'offline'} size={12} />
				<span>{prov.inUse.online ? prov.inUse.name : unreachableLabel}</span>
			</div>
		{/if}
		{#each remoteMachineIds as machineId (machineId)}<PeerUpdateNotice {machineId} compact />{/each}
		<div class="peek-identity">
			<span class="identity-code" style="--proj-hue: {hue}">{#if isDraft}<IconLab />{:else if isScratchpad}<IconGhost />{:else}{project.label ?? project.name.slice(0, 2).toUpperCase()}{/if}</span>
			<strong>{project.name}</strong>
		</div>
		{#if displayPath && onlyHere}<p class="peek-path">{displayPath}</p>{/if}
		<div class="peek-status"><StatusMark status={project.lane.agentState === 'working' ? 'running' : project.lane.agentState === 'attention' ? 'attention' : project.lane.agentState === 'finished' ? 'completed' : 'pending'} /><span>{stateLabel}</span>{#if hasWorkspace}<span class="peek-count">{m.project_popover_queue_header({ count: queueCount })}</span>{/if}</div>
		{#if prov.kind === 'copies' && localCopyId !== null}<p class="peek-sync" class:running={syncing}>{syncText}</p>{/if}
		{#if attention}<p class="peek-question">{askQuestionText(attention.pendingUi, m.project_popover_quick_ask_title())}</p>{/if}
		{#if divergence}
			<!-- Il motivo, non solo il titolo (S3-link-front-28, R-MI-49). -->
			<p class="peek-diverged">{m.copies_diverged_title()} · {divergenceSummary(divergence).join(' · ')}</p>
		{/if}
		{#if remoteOpenCount > 0}
			<p class="peek-open">{m.open_items_peek({ count: remoteOpenCount })}</p>
		{/if}
		{#if prov.others.length > 0}
			<div class="peek-also">
				<span>{m.project_popover_also_on()}</span>
				{#each prov.others as copy (copy.project.id)}
					<span class="peek-machine-chip" class:offline={!copy.online}>
						<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} size={11} />{copy.name}
					</span>
				{/each}
			</div>
		{/if}
	{:else}
		<div class="card-close"><Tooltip text={m.project_tabs_core_dismiss()} placement="bottom"><button class="close-card icon-button" aria-label={m.project_tabs_core_dismiss()} onclick={closePanel}><IconClose /></button></Tooltip></div>
		{#if view === 'home'}
			<header class="identity-header">
				<div class="identity-line">
					{#if !isScratchpad && !isDraft}<Tooltip text={m.project_popover_color_title()} placement="bottom"><button class="color-trigger icon-button" aria-label={m.project_popover_color_title()} aria-expanded={colorOpen} onclick={() => { finishEdit(true); colorOpen = !colorOpen; }}><span class="color-dot" style="--proj-hue: {hue}"></span></button></Tooltip>{/if}
					{#if isDraft || isScratchpad}<span class="identity-code">{#if isDraft}<IconLab />{:else}<IconGhost />{/if}</span>
					{:else if editing?.field === 'label'}<input class="identity-edit code-edit" bind:this={fieldEl} bind:value={fieldDraft} aria-label={m.project_popover_code_aria()} onblur={() => finishEdit(true)} onkeydown={fieldKeydown} />
					{:else}<button class="identity-code editable" style="--proj-hue: {hue}" aria-label={m.project_popover_code_aria()} onclick={() => beginEdit('label')}>{project.label ?? project.name.slice(0, 2).toUpperCase()}</button>{/if}
					{#if editing?.field === 'name'}<input class="identity-edit name-edit" bind:this={fieldEl} bind:value={fieldDraft} aria-label={m.project_popover_name_aria()} onblur={() => finishEdit(true)} onkeydown={fieldKeydown} />
					{:else}<button class="identity-name editable" aria-label={m.project_popover_edit_name_title()} onclick={() => beginEdit('name')}>{project.name}</button>{/if}
				</div>
				{#if displayPath && onlyHere}<div class="path-line"><Tooltip text={m.project_tabs_core_reveal()} placement="bottom"><button class="project-path" onclick={() => void reveal()}>{displayPath}</button></Tooltip><Tooltip text={m.project_popover_copy_path()} placement="bottom"><button class="icon-button copy-path" onclick={() => void copyPath()} aria-label={m.project_popover_copy_path()}><IconCopy /></button></Tooltip></div>
				{:else if !hasWorkspace}<span class="project-kind">{isDraft ? m.lab_lane_draft_badge() : m.project_popover_badge_scratchpad()}</span>{/if}
			</header>
			<div class="color-fold" class:open={colorOpen}><div class="color-fold-inner" inert={!colorOpen}><div class="color-content"><HuePicker hue={project.hue} mode={project.colorMode} {autoHue} onhue={(next) => projectStore.setProjectHue(project.id, next)} onauto={() => projectStore.useAutomaticProjectColor(project.id)} /></div></div></div>
		{:else}
			<header class="detail-header"><button class="back-button" onclick={() => void navigate('home')}><IconChevronLeft /><span>{project.name}</span></button><h2>{title}</h2></header>
		{/if}
		<div class="view-stage" class:moving bind:this={stageEl}>
			<div class="view-body" bind:this={bodyEl}>
				{#if view === 'home'}
					<div class="home-actions">
						{#each candidates as candidate (candidate.other.id)}
							<div class="link-box" role="status">
								<p>{m.project_links_same_question({ machine: machineName(candidate.other.machineId), name: candidate.other.name })}</p>
								<div class="link-actions">
									<button type="button" class="link-action primary" onclick={() => linkCopies(candidate)}>{m.project_links_merge()}</button>
									<button type="button" class="link-action" onclick={() => keepApart(candidate)}>{m.project_links_different()}</button>
								</div>
							</div>
						{/each}
						{#each renames as update (update.copy.id)}
							<div class="link-box" role="status">
								<p>{m.project_links_renamed({ machine: machineName(update.copy.machineId), slug: update.slug })}</p>
								<div class="link-actions">
									<button type="button" class="link-action primary" onclick={() => void updateOrigin(update)}>{m.project_links_update_origin()}</button>
								</div>
							</div>
						{/each}
						{#each decided as choice (choice.other.id)}
							<div class="link-box" role="status">
								<p>{choice.same ? m.project_links_merged_with({ machine: machineName(choice.other.machineId), name: choice.other.name }) : m.project_links_kept_apart({ machine: machineName(choice.other.machineId), name: choice.other.name })}</p>
								<div class="link-actions">
									{#if choice.same}
										<button type="button" class="link-action" onclick={() => keepApart(choice)}>{m.project_links_separate()}</button>
									{:else}
										<button type="button" class="link-action" onclick={() => linkCopies(choice)}>{m.project_links_merge()}</button>
									{/if}
								</div>
							</div>
						{/each}
						{#each remoteMachineIds as machineId (machineId)}<div class="update-notice"><PeerUpdateNotice {machineId} /></div>{/each}
						<!-- Ciò che l'altra macchina ha aperto in questo lavoro (IMP-011):
						     visibile e apribile qui, senza rifare l'apertura là. -->
						<div class="open-items-block"><RemoteOpenItems {project} {onSwitchCopy} /></div>
						{#if project.machineId && project.machineId !== LOCAL_MACHINE && project.hostProjectId}
							{@const source = { machine: project.machineId, project: project.hostProjectId, owner: project.id }}
							<button class="menu-row" onclick={() => { requestPreview(source); closePanel(); }}><IconPlus /><span>{m.remote_preview_title()}</span></button>
							<button class="menu-row" onclick={() => { closePreviews(project.id); closePanel(); }}><IconClose /><span>{m.remote_preview_close()}</span></button>
						{/if}
						{#if divergence}<button class="menu-row diverged-row" onclick={() => void navigate('machines')}><MachineGlyph kind="copies" copies={prov.marks} diverge /><span>{m.copies_diverged_title()}</span><IconChevronRight /></button>{/if}
						{#if !onlyHere && hasWorkspace}
							<button class="menu-row" onclick={() => void navigate('machines')}>
								<span class="row-glyph"><MachineGlyph kind={prov.kind === 'copies' ? 'copies' : prov.kind === 'local' ? 'here' : prov.kind} copies={prov.marks} diverge={divergence !== null} /></span>
								<span>{prov.kind === 'copies' ? m.project_popover_machines() : m.project_popover_machine()}<small class="row-hint">{prov.kind === 'copies' ? m.project_popover_machines_hint({ machine: prov.inUse.name }) : prov.inUse.online ? prov.inUse.name : unreachableLabel}</small></span>
								<IconChevronRight />
							</button>
							<div class="divider"></div>
						{/if}
						{#if attention}<button class="menu-row attention-row" onclick={openAttention}><StatusMark status="attention" /><span>{m.project_popover_quick_reply_in_composer()}</span></button>{/if}
						{#if onNewTask && !project.external}<button class="menu-row" onclick={newTask}><IconPlus /><span>{m.project_popover_new_task()}</span></button>{/if}
						{#if hasWorkspace}<button class="menu-row" onclick={() => void navigate('queue')}><IconQueue /><span>{m.project_tabs_core_queue()}</span><small>{queueCount}</small><IconChevronRight /></button>{/if}
						{#if hasWorkspace}<div class="divider"></div>{/if}
						{#if canGit}<button class="menu-row" onclick={() => void navigate('git')}><IconGitBranch /><span>{m.project_tabs_core_git()}</span>{#if upstream && (upstream.behind || upstream.ahead)}<small>{upstream.behind ? `↓ ${upstream.behind}` : ''} {upstream.ahead ? `↑ ${upstream.ahead}` : ''}</small>{/if}<IconChevronRight /></button>{/if}
						{#if hasWorkspace}<button class="menu-row" onclick={() => void navigate('lanes')}><IconLab /><span>{m.project_tabs_core_lanes()}</span>{#if lanes.length}<small>{lanes.length}</small>{/if}<IconChevronRight /></button><button class="menu-row" onclick={() => { const path = project.canonicalProjectPath; const machine = project.machineId ?? LOCAL_MACHINE; closePanel(); automationsStore.open(path ?? undefined, machine); }}><IconAutomation /><span>{m.l10n_cmp_project_automations()}</span></button>{/if}
						{#if hasWorkspace}
							<div class="assistant-row">
								<Tooltip text={`${m.assistant_menu_classify()}: ${assistant.classify ? m.assistant_menu_on() : m.assistant_menu_off()} · ${m.assistant_menu_rewrite()}: ${rewriteLabels[assistant.rewrite]}`}>
									<button class="menu-row" onclick={() => void navigate('assistant')}>
										<IconSparkles /><span>{m.settings_nav_assistant()}</span>
										<small class:enabled={assistantFeatureActive(assistant)}>
											{#if assistantFeatureActive(assistant)}<IconCheck />{:else}<IconClose />{/if}
											{assistantStatus}
										</small>
										<IconChevronRight />
									</button>
								</Tooltip>
							</div>
						{/if}
						{#if isDraft}<button class="menu-row" onclick={() => void navigate('associate')}><IconFolderOpen /><span>{m.lab_lane_associate_project()}</span><IconChevronRight /></button>{/if}
						{#if hasWorkspace}
							{@const muted = notificationManager.isMuted(project.id)}
							<button class="menu-row" onclick={() => notificationManager.setMuted(project.id, !muted)}>
								{#if muted}<IconBell />{:else}<IconBellOff />{/if}
								<span>{muted ? m.project_popover_unmute() : m.project_popover_mute()}<small class="row-hint">{m.project_popover_mute_hint()}</small></span>
							</button>
						{/if}
						<div class="divider"></div>
						<div class="reorder-row"><span>{m.project_tabs_core_order()}</span><Tooltip text={manualOrder ? m.project_popover_shift_left() : m.project_tabs_core_manual_order()}><button class="icon-button" disabled={!manualOrder || position <= 0} onclick={() => void shift(-1)} aria-label={m.project_popover_shift_left_aria()}><IconArrowLeft /></button></Tooltip><Tooltip text={manualOrder ? m.project_popover_shift_right() : m.project_tabs_core_manual_order()}><button class="icon-button" disabled={!manualOrder || position < 0 || position >= projectOrder.list.length - 1} onclick={() => void shift(1)} aria-label={m.project_popover_shift_right_aria()}><IconArrowRight /></button></Tooltip></div>
						{#if onlyHere || !hasWorkspace}
							<button class="menu-row danger" onclick={requestCloseProject}><IconClose /><span>{m.project_popover_close_project()}</span></button>
						{:else}
							{#if !hasLocalCopy}<button class="menu-row" onclick={hideHere}><IconEyeOff /><span>{m.project_popover_hide()}</span></button>{/if}
							<button class="menu-row danger" onclick={() => void navigate('close')}><IconClose /><span>{m.project_popover_close_project_choose()}</span></button>
						{/if}
					</div>
				{:else if view === 'assistant'}
					<ProjectAssistantView projectId={project.id} {rewriteLabels} onSettings={() => { closePanel(); onAssistantSettings(); }} />
				{:else if view === 'queue'}<div class="detail-content"><ProjectQueueView {project} {onRunTask} {onEditTask} {canRunTask} {runReason} {waitReason} onClose={closePanel} /></div>
				{:else if view === 'git'}<div class="detail-content"><ProjectGitView {project} onClose={closePanel} /></div>
				{:else if view === 'lanes'}<div class="detail-content"><ProjectLanesView {project} onClose={closePanel} {onReviewLane} /></div>
				{:else if view === 'machines'}
					<div class="detail-content machines">
						{#if divergence}
							<div class="diverged-box" role="status">
								<strong>{m.copies_diverged_title()}</strong>
								<ul>{#each divergenceSummary(divergence) as line (line)}<li>{line}</li>{/each}</ul>
							</div>
						{/if}
						{#if pending.length > 0}
							<div class="pending-box" role="status">
								<strong>{m.copies_pending_title()}</strong>
								<ul>{#each pendingSummary(pending) as line (line)}<li>{line}</li>{/each}</ul>
							</div>
						{/if}
						{#if prov.kind === 'copies'}
							<div class="group-label">{m.project_popover_new_chats_on()}</div>
							{#each prov.copies as copy (copy.project.id)}
								<button class="choice-row" role="radio" aria-checked={copy.inUse} disabled={!copy.online || (machineBusy && !copy.inUse)} title={machineBusy && !copy.inUse ? m.project_popover_machine_busy() : undefined} onclick={() => pickInUse(copy)}>
									<span class="radio" class:on={copy.inUse}></span>
									<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} />
									<span class="choice-name">{copy.name}</span>
									{#if !copy.online}<small>{m.project_popover_machine_off()}</small>{/if}
								</button>
							{/each}
							<div class="divider"></div>
							<div class="group-label">{m.project_popover_queue_runs_on()}</div>
							{#each prov.copies as copy (copy.project.id)}
								<button class="choice-row" role="radio" aria-checked={autoOwner === copy} disabled={!copy.online} onclick={() => pickAutoDispatch(copy)}>
									<span class="radio" class:on={autoOwner === copy}></span>
									<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} />
									<span class="choice-name">{copy.name}</span>
									{#if !copy.online}<small>{m.project_popover_machine_off()}</small>{/if}
								</button>
							{/each}
							{#if !autoOwner}<p class="empty">{m.project_popover_queue_runs_nowhere()}</p>{/if}
							<div class="divider"></div>
						{/if}
						<div class="group-label">{m.project_popover_copies()}</div>
						{#each prov.copies as copy (copy.project.id)}
							{@const laneCount = copyLaneCount(copy)}
							<div class="copy-row" class:offline={!copy.online}>
								<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} />
								<span class="choice-name">{copy.name}</span>
								<Tooltip text={m.project_popover_copy_path()} placement="bottom"><button class="icon-button copy-path" onclick={() => void copyPath(copy.project.canonicalProjectPath)} aria-label={m.project_popover_copy_path()}><IconCopy /></button></Tooltip>
								<small class="copy-meta">{[copy.online ? '' : m.project_popover_machine_off(), copy.project.lane.agentState === 'working' ? m.project_popover_copy_working() : '', laneCount > 0 ? m.project_popover_copy_lanes({ count: laneCount }) : ''].filter(Boolean).join(' · ')}</small>
							</div>
						{/each}
					</div>
				{:else if view === 'close'}
					<div class="detail-content machines">
						{#each prov.copies as copy (copy.project.id)}
							{@const checked = copy.online && closeSelection[copy.project.id] !== false}
							<button class="choice-row close-choice" role="checkbox" aria-checked={checked} disabled={!copy.online} onclick={() => { closeSelection = { ...closeSelection, [copy.project.id]: !checked }; }}>
								<span class="checkbox" class:on={checked}>{#if checked}<IconCheck />{/if}</span>
								<MachineGlyph kind={copy.local ? 'here' : copy.online ? 'remote' : 'offline'} />
								<span class="choice-name">{copy.name}</span>
								<small class="close-hint" class:warn={copy.online && copy.project.lane.agentState === 'working'}>{!copy.online ? m.project_popover_close_offline() : copy.project.lane.agentState === 'working' ? m.project_popover_close_working() : m.project_popover_close_idle()}</small>
							</button>
						{/each}
						<p class="close-note">{m.project_popover_close_note()}</p>
						<div class="close-actions">
							<button class="ui-button ui-button-ghost" onclick={() => void navigate('home')}>{m.project_popover_close_cancel()}</button>
							<button class="ui-button ui-button-danger" disabled={closeTargets.length === 0} onclick={closeOnSelected}>{m.project_popover_close_confirm({ count: closeTargets.length })}</button>
						</div>
					</div>
				{:else}<div class="detail-content">{#each realProjects as target (target.id)}<button class="menu-row" onclick={() => void associate(target)}><IconFolderOpen /><span>{target.name}</span></button>{:else}<p class="empty">{m.project_tabs_core_no_projects()}</p>{/each}</div>{/if}
			</div>
		</div>
		{#if notice}<p class="notice" role="status">{notice}</p>{/if}
	{/if}
	</div>
</div>

<style>
	/* Niente transizione su `left`/`top`: il pannello e' ancorato e spostarlo
	   con un'animazione lo faceva inseguire l'ancora durante lo scorrimento. */
	.project-popover { width: 306px; max-width: calc(100vw - 16px); max-height: min(82vh, var(--anchored-space, 82vh)); padding: 0; margin: 0; color: var(--ink); background: var(--bg-overlay); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); box-shadow: var(--shadow-overlay); z-index: var(--z-overlay); overflow: visible; font: 450 var(--text-body, 13px)/1.45 var(--font-ui); --icon-size: 15px; }
	.project-popover.preview { width: 286px; padding: 16px; }
	.peek-identity { display: flex; align-items: center; gap: 8px; }
	.peek-identity strong { font-size: var(--text-body, 13px); font-weight: 550; overflow-wrap: anywhere; }
	.peek-path { margin: 8px 0 0; color: var(--ink-faint); font: 11px/1.6 var(--font-mono); overflow-wrap: anywhere; }
	.peek-status { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: var(--text-label); color: var(--ink-muted); }
	.peek-count { margin-left: auto; font-size: var(--text-caption); color: var(--ink-faint); font-variant-numeric: tabular-nums; }
	.peek-question { margin: 12px 0 0; font-size: var(--text-label); color: var(--ink-muted); }
	/* Macchina in testa all'anteprima (R-MI-23): un'etichetta, non un titolo. */
	.peek-machine { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; font-size: var(--text-meta); color: var(--ink-muted); }
	.peek-diverged { margin: 8px 0 0; font-size: var(--text-label); color: var(--warn); }
	/* Cose aperte altrove (IMP-011): una traccia, non un avviso. */
	.peek-open { margin: 8px 0 0; font-size: var(--text-caption); color: var(--ink-faint); }
	/* Sincronizzazione delle copie (R-MI-50): una riga di traccia, non un
	   avviso. Mentre gira resta nel colore del testo, senza ambra. */
	.peek-sync { margin: 8px 0 0; font-size: var(--text-caption); color: var(--ink-faint); }
	.peek-sync.running { color: var(--ink-muted); }
	.peek-also { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--line); font-size: var(--text-caption); color: var(--ink-faint); }
	.peek-machine-chip { display: inline-flex; align-items: center; gap: 5px; padding: 3px 7px; border: 1px solid var(--line); border-radius: var(--radius-sm); color: var(--ink-muted); }
	.peek-machine-chip.offline { border-style: dashed; color: var(--ink-faint); }
	.row-glyph { display: inline-flex; justify-content: center; flex: none !important; min-width: 22px; color: var(--ink-muted); transition: color var(--dur-fast) var(--ease-out); }
	.menu-row:hover .row-glyph, .menu-row:focus-visible .row-glyph { color: var(--ink); }
	.row-hint { display: block; font-size: var(--text-caption); color: var(--ink-faint); }
	.diverged-row { background: color-mix(in oklch, var(--warn-glyph) 14%, transparent); margin-bottom: 4px; }
	.diverged-row:hover { background: color-mix(in oklch, var(--warn-glyph) 20%, transparent); }
	.diverged-row :global(.machine-glyph) { color: var(--ink-muted); }
	.detail-content.machines { padding: 8px 6px 12px; }
	.group-label { font: 600 var(--text-group-label)/1.4 var(--font-ui); letter-spacing: .05em; text-transform: uppercase; color: var(--ink-faint); padding: 4px 8px; }
	.choice-row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 7px 8px; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink); font: inherit; text-align: left; cursor: pointer; transition: background var(--dur-fast) var(--ease-out); }
	.choice-row:hover:not(:disabled) { background: var(--bg-hover); }
	.choice-row:active:not(:disabled) { background: var(--bg-active); }
	.choice-row:disabled { cursor: default; color: var(--ink-faint); }
	.choice-row :global(.machine-glyph) { color: var(--ink-muted); }
	.choice-row small, .copy-row small { margin-left: auto; font-size: var(--text-caption); color: var(--ink-faint); }
	.choice-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.radio { width: 14px; height: 14px; flex: none; border: 1.5px solid var(--ink-faint); border-radius: var(--radius-full); display: grid; place-items: center; }
	.radio.on { border-color: var(--brand); }
	.radio.on::after { content: ''; width: 6px; height: 6px; border-radius: var(--radius-full); background: var(--brand); }
	.checkbox { width: 16px; height: 16px; flex: none; border: 1px solid var(--ink-faint); border-radius: var(--radius-sm); background: var(--bg-sunken); display: grid; place-items: center; color: var(--bg-sunken); --icon-size: 12px; }
	.checkbox.on { background: var(--ink); border-color: var(--ink); }
	.close-choice { flex-wrap: wrap; }
	.close-hint { flex-basis: 100%; margin-left: 46px !important; }
	.close-hint.warn { color: var(--warn); }
	.close-note { margin: 8px 8px 12px; font-size: var(--text-caption); color: var(--ink-faint); }
	.close-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 0 8px; }
	.copy-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px 8px; border-radius: var(--radius-md); }
	.copy-row.offline { color: var(--ink-faint); }
	.copy-row :global(.machine-glyph) { color: var(--ink-muted); }
	.copy-row :global(.tooltip-trigger) { margin-left: auto; }
	.copy-meta { flex-basis: 100%; margin: -4px 0 0 30px !important; }
	.copy-meta:empty { display: none; }
	.diverged-box, .pending-box { margin: 0 2px 8px; padding: 10px; border-radius: var(--radius-md); background: color-mix(in oklch, var(--warn-glyph) 14%, transparent); font-size: var(--text-label); }
	/* «Da aggiornare» non chiede un intervento: fondo neutro, non ambra. */
	.pending-box { background: var(--bg-hover); }
	.diverged-box strong, .pending-box strong { font-weight: 550; }
	.diverged-box ul, .pending-box ul { margin: 4px 0 0; padding-left: 16px; color: var(--ink-muted); }
	/* Domande sull'identità delle copie (R-MI-32): chiedono una scelta, come la divergenza. */
	.link-box { margin: 0 2px 8px; padding: 10px; border-radius: var(--radius-md); background: var(--bg-hover); font-size: var(--text-label); }
	.update-notice { margin: 0 2px 8px; padding: 10px; border-radius: var(--radius-md); background: var(--bg-hover); }
	.update-notice:empty { display: none; }
	.open-items-block:empty { display: none; }
	.link-box p { margin: 0 0 8px; color: var(--ink); }
	.link-actions { display: flex; gap: 6px; }
	.link-action { padding: 5px 8px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--ink-muted); font: inherit; cursor: pointer; transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
	.link-action:hover { background: var(--bg-hover); color: var(--ink); }
	.link-action:active { background: var(--bg-active); }
	.link-action.primary { border-color: var(--line-strong); color: var(--ink); }
	.identity-header { padding: 14px 44px 12px 12px; border-bottom: 1px solid var(--line); }
	.identity-line { display: flex; align-items: center; gap: 6px; min-height: 30px; }
	.icon-button { width: 30px; height: 30px; padding: 6px; border: 0; background: transparent; color: var(--ink-muted); display: grid; place-items: center; border-radius: var(--radius-md); cursor: pointer; flex: none; transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
	.icon-button:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	.icon-button:active:not(:disabled) { background: var(--bg-active); }
	.icon-button:disabled { opacity: .4; cursor: default; }
	.card-close { position: absolute; top: 10px; right: 10px; z-index: 1; }
	.color-trigger { width: 25px; padding: 4px; }
	.color-dot { width: 15px; height: 15px; background: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue)); border-radius: var(--radius-full); }
	.identity-code { display: inline-flex; align-items: center; justify-content: center; flex: none; min-width: 38px; height: 30px; padding: 4px 6px; border: 1px solid transparent; border-radius: var(--radius-sm); font: 600 var(--text-label)/1 var(--font-ui); background: var(--bg-hover); color: var(--ink); text-align: center; }
	.identity-name { min-width: 0; flex: 1; font: 550 15px/1.35 var(--font-ui); color: var(--ink); padding: 4px; background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.editable { cursor: text; transition: background var(--dur-fast), border-color var(--dur-fast); }
	.editable:hover { background: var(--bg-hover); border-color: var(--line); }
	.identity-edit { height: 30px; min-width: 0; padding: 3px 5px; background: var(--bg-sunken); border: 1px solid var(--line-strong); border-radius: var(--radius-sm); color: var(--ink); font: inherit; }
	.code-edit { width: 42px; text-align: center; flex: none; }
	.name-edit { width: 100%; flex: 1; font-size: 15px; }
	.path-line { display: flex; align-items: center; gap: 4px; margin-top: 5px; }
	.path-line :global(.tooltip-trigger) { min-width: 0; }
	.project-path { display: block; max-width: 208px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: underline; text-underline-offset: 3px; background: transparent; border: 0; padding: 4px 0; color: var(--ink-muted); font: 11px/1.5 var(--font-mono); cursor: pointer; }
	.project-path:hover { color: var(--ink); background: transparent; }
	.copy-path { width: 26px; height: 26px; --icon-size: 13px; }
	.project-kind { display: block; font-size: var(--text-caption); color: var(--ink-faint); margin: 6px 4px 0; }
	.color-fold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-slow) var(--ease-reveal); }
	.color-fold.open { grid-template-rows: 1fr; }
	.color-fold-inner { min-height: 0; overflow: hidden; }
	.color-content { padding: 12px 16px; border-bottom: 1px solid var(--line); }
	.detail-header { padding: 10px 44px 12px 16px; border-bottom: 1px solid var(--line); }
	.back-button { display: flex; align-items: center; gap: 6px; min-height: 28px; max-width: 100%; margin: 0 0 6px -6px; padding: 4px 6px; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 14px; transition: background var(--dur-fast) var(--ease-out); }
	.back-button:hover { background: var(--bg-hover); }
	.back-button:active { background: var(--bg-active); }
	.back-button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	h2 { margin: 0; font-size: 16px; font-weight: 550; line-height: 1.4; }
	.view-stage { overflow: auto; overscroll-behavior: contain; max-height: min(65vh, calc(var(--anchored-space, 82vh) - 104px)); scrollbar-width: thin; }
	.view-stage.moving { overflow: hidden; overflow: clip; }
	.home-actions { padding: 6px; }
	.assistant-row :global(.tooltip-wrapper) { width: 100%; }
	.assistant-row small { display: inline-flex; align-items: center; gap: 4px; }
	.assistant-row .menu-row small.enabled :global(svg) { color: var(--brand-ink); }
	/* Righe a riposo in --ink-muted, come i menu contestuali: il testo sale
	   a --ink sotto il puntatore o col fuoco, e le icone restano un gradino
	   sotto. Il chevron di coda e' l'ultimo, il piu' discreto. */
	.menu-row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 36px; padding: 7px 8px; color: var(--ink-muted); font: inherit; font-size: var(--text-body, 13px); text-align: left; background: transparent; border: 0; border-radius: var(--radius-md); cursor: pointer; transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
	.menu-row:hover, .menu-row:focus-visible { background: var(--bg-hover); color: var(--ink); }
	.menu-row:active { background: var(--bg-active); }
	.menu-row > span { min-width: 0; flex: 1; }
	.menu-row :global(svg) { flex: none; color: var(--ink-muted); transition: color var(--dur-fast) var(--ease-out); }
	.menu-row > :global(svg:last-child) { color: var(--ink-faint); }
	.menu-row:hover :global(svg), .menu-row:focus-visible :global(svg) { color: var(--ink); }
	.menu-row:hover > :global(svg:last-child), .menu-row:focus-visible > :global(svg:last-child) { color: var(--ink-muted); }
	.menu-row small { color: var(--ink-faint); font-size: var(--text-caption); font-variant-numeric: tabular-nums; }
	.menu-row:hover small, .menu-row:focus-visible small { color: var(--ink-muted); }
	.danger { color: var(--ink-muted); }
	.danger:hover, .danger:focus-visible { color: var(--danger); background: color-mix(in srgb, var(--danger) 10%, transparent); }
	.menu-row.danger:hover :global(svg), .menu-row.danger:focus-visible :global(svg) { color: var(--danger); }
	.attention-row { color: var(--ink); }
	.diverged-row { color: var(--ink); }
	.divider { height: 1px; background: var(--line); margin: 6px 4px; }
	.reorder-row { display: flex; align-items: center; gap: 4px; padding: 2px 4px 2px 8px; font-size: var(--text-label); color: var(--ink-muted); }
	.reorder-row > span { flex: 1; }
	.detail-content { padding: 16px; }
	.empty { color: var(--ink-muted); font-size: var(--text-label); }
	.notice { margin: 0; padding: 8px 16px; border-top: 1px solid var(--line); font-size: var(--text-label); color: var(--ink-muted); overflow-wrap: anywhere; }
	@media (prefers-reduced-motion: reduce) { .project-popover, .color-fold { transition: none; } }
	:global(:root[data-animations='false']) .project-popover, :global(:root[data-animations='false']) .color-fold { transition: none; }
</style>
