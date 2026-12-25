<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { notificationManager } from '#lib/stores/notifications.svelte.ts';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { projectSettle } from '#lib/stores/projectSettle.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { taskStore } from '#lib/stores/tasks.svelte.ts';
	import { countQueuedAcrossCopies } from '#lib/stores/remoteQueue.ts';
	import { settingsStore, type ProjectBarOrder, type SettingsSection } from '#lib/stores/settings.svelte.ts';
	import { filesOnRight } from '#lib/panelGeometry.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { automaticProjectHue, THEMES } from '#lib/theme.ts';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { onMount, tick, untrack } from 'svelte';
	import { flip } from 'svelte/animate';
	import { revealEase } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { IS_MAC, IS_WINDOWS } from '#lib/utils/platform.ts';
	import { quotaStore } from '#lib/stores/quota.svelte.ts';
	import { activeQuotaStore } from '#lib/stores/activeQuota.svelte.ts';
	import QuotaChip from './quota/QuotaChip.svelte';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import BrandMark from '#lib/ui/BrandMark.svelte';
	import ProjectPopover from './ProjectPopover.svelte';
	import GitDiffBadge from './GitDiffBadge.svelte';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { perfSpan } from '#lib/perf.ts';
	import {
		gitDiffStore,
		hasGitChanges,
		type GitStatusRefreshDetail
	} from '#lib/stores/gitDiff.svelte.ts';
	import { githubStore } from '#lib/stores/github.svelte.ts';
	import { normalizeProjectPath } from '#lib/stores/projects.svelte.ts';
	import { gitStateStore } from '#lib/stores/gitState.svelte.ts';
	import {
		IconChevronDown,
		IconChevronLeft,
		IconChevronRight,
		IconPanelLeftClose,
		IconPanelLeftOpen,
		IconPanelRightClose,
		IconPanelRightOpen,
		IconGhost,
		IconPlus,
		IconQuota,
		IconSettings,
		IconWarning,
		IconLab,
		IconBellOff,
		IconGitBranch,
		IconTrash,
		IconDownload,
		IconFile,
		IconClose,
		IconMore,
		IconCheck,
		IconSparkles,
		IconRefresh
	} from '#lib/icons.ts';
	import { listen, LOCAL_MACHINE, supportsGitStateBeat } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { needsUpdate, peerBehind } from '#lib/backend/peerUpdate.svelte.ts';
	import { studioUpdaterStore } from '#lib/stores/studioUpdater.svelte.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { provenance, copyDivergence, copyPending, type Provenance } from '#lib/stores/projectMachines.svelte.ts';
	import { copySyncStore } from '#lib/stores/copySync.svelte.ts';
	import { laneStore, type LaneRecord } from '#lib/stores/lanes.svelte.ts';
	import { MAIN_LANE_ID, type ProjectId, type AgentLane } from '#lib/types/lanes.ts';
	import { groupAgentState } from '#lib/stores/projectActivity.ts';
	import { projectJumpHints } from '#lib/shortcuts/projectJump.svelte.ts';
	import { projectJumpLabel } from '#lib/shortcuts/shortcutMatch.ts';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import {
		assistantSettings,
		type AssistantLevel,
		type AssistantRewriteMode
	} from '#lib/stores/composerAssistant.svelte.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import { labApi } from '#lib/lab/api.ts';
	import { openLabEntry } from '#lib/lanes/laneActions.ts';
	import { deleteLabPrototype } from '#lib/lanes/laneLifecycle.ts';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import {
		createGitSafetyPoller,
		DEGRADED_CHECK_MS,
		GitSafetyRound,
		planGitSafetyCheck
	} from '#lib/stores/gitPoll.ts';
	import { studioLog } from '#lib/diagnostics/studioLog.ts';

	let {
		onUsageClick, onNewProject, onSettingsClick, onSetupClick, onQueueClick,
		setupIncomplete = false,
		onRunTask, onEditTask, onNewTask, canRunTask, runReason,
		onRequestCloseProject, onReviewLane, onSwitchCopy
	} = $props<{
		onUsageClick?: (anchor?: HTMLElement | null) => void;
		onNewProject?: () => void;
		onSettingsClick?: (section?: SettingsSection) => void;
		onSetupClick?: () => void;
		onQueueClick?: (anchor?: HTMLElement | null) => void;
		/** Vero quando manca qualcosa perche' la GUI funzioni: il chip di
		 *  setup compare solo allora, e sparisce quando non ha piu' niente da
		 *  dire. */
		setupIncomplete?: boolean;
		onRunTask?: (projectId: string, taskId: string, follow: boolean, newWorktree?: boolean) => boolean | Promise<boolean>;
		onEditTask?: (projectId: string, taskId: string) => void;
		/** Apre l'editor di un task nuovo sul progetto indicato. */
		onNewTask?: (projectId: string) => void;
		canRunTask?: (projectId: string) => boolean;
		runReason?: (projectId: string) => string;
		onRequestCloseProject: (projectId: string) => void;
		onReviewLane: (projectId: string, lane: AgentLane | LaneRecord) => void;
		/** Passaggio a un'altra copia del progetto mostrato (R-MI-85): velo e modifiche portate. */
		onSwitchCopy: (projectId: string, laneId?: string) => void | Promise<void>;
	}>();

	/**
	 * Dove gira il progetto, per chi usa un lettore di schermo: il glifo della
	 * tessera non ha testo (R-MI-19).
	 */
	function provenanceAria(view: Provenance, diverged: boolean, pending: boolean): string {
		// Il glifo non dice che l'altra macchina ha un altro Studio (R-MI-38).
		// Base incompatibile o versione piu' vecchia: in entrambi i casi c'e'
		// un aggiornamento da fare (R-MI-64).
		const outdated = view.copies
			.filter((copy) => !copy.local && copy.project.machineId)
			.map((copy) => linkStore.machineFor(copy.project.machineId))
			.filter((machine) => machine && (
				needsUpdate(machine, studioUpdaterStore.currentVersion) ||
				peerBehind(machine, studioUpdaterStore.currentVersion)
			))
			.map((machine) => m.topbar_tab_aria_update({ machine: machine!.name }))
			.join('');
		if (view.kind === 'local') return '';
		if (view.kind === 'remote') return m.topbar_tab_aria_runs_on({ machine: view.inUse.name }) + outdated;
		if (view.kind === 'offline') return m.topbar_tab_aria_unreachable({ machine: view.inUse.name });
		return m.topbar_tab_aria_copies({
			machine: view.inUse.name,
			others: view.others.map((copy) => copy.name).join(', ')
		}) + (diverged ? m.topbar_tab_aria_diverged() : '') + (pending ? m.copies_pending_aria() : '') + outdated;
	}

	async function handleGhostButtonClick(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		ghostMenuAnchor = event.currentTarget as HTMLElement;
		const drafts = await labApi.listIndex(null).catch(() => []);
		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.lab_lane_temporary_chat(),
				icon: IconGhost,
				run: () => {
					projectStore.openScratchpad();
				}
			},
			{
				kind: 'item',
				label: m.lab_lane_draft_free(),
				icon: IconLab,
				run: async () => {
					try {
						const entry = await labApi.createPrototype(null);
						await openLabEntry(null, entry);
					} catch (err) {
						console.error('Creazione prototipo libero fallita:', err);
					}
				}
			}
		];
		if (drafts.length > 0) {
			items.push({ kind: 'separator' });
			for (const draft of drafts) {
				const statusLabel =
					draft.status === 'active'
						? m.lab_lane_status_active()
						: m.lab_lane_status_closed();
				items.push({
					kind: 'item',
					label: `${draft.title} (${statusLabel})`,
					icon: IconLab,
					secondaryAction: {
						label: m.lanestrip_action_delete_prototype(),
						icon: IconTrash,
						run: () => void requestDeleteDraft(draft.id, draft.title)
					},
					run: async () => {
						await openLabEntry(null, draft);
					}
				});
			}
		}
		contextMenu.open(event, {
			label: m.topbar_action_scratchpad(),
			items,
			invoker: ghostMenuAnchor ?? undefined
		});
	}

	/** Dove si aggancia la conferma: il pulsante del menu delle bozze, quando la
	 *  bozza non ha una tessera aperta nella barra. */
	let ghostMenuAnchor = $state<HTMLElement | null>(null);

	/** Cio' che si perde, letto dal workspace solo all'apertura della conferma. */
	let draftDelete = $state<{
		prototypeId: string;
		title: string;
		anchor: HTMLElement | null;
		revisions: number | null;
		files: number | null;
	} | null>(null);

	/** La tessera del prototipo aperto, se c'e': la conferma sta sotto la scheda
	 *  che sparira', non al centro dello schermo. */
	function draftTabAnchor(prototypeId: string): HTMLElement | null {
		const draftProject = projectStore.projects.find(
			(project) => project.labDraft?.prototypeId === prototypeId
		);
		if (!draftProject) return null;
		return (
			tabsTrackEl?.querySelector<HTMLElement>(
				`[data-tab-id="${CSS.escape(draftProject.id)}"] button.tab`
			) ?? null
		);
	}

	function requestDeleteDraft(prototypeId: string, title: string) {
		draftDelete = {
			prototypeId,
			title,
			anchor: draftTabAnchor(prototypeId) ?? ghostMenuAnchor,
			revisions: null,
			files: null
		};
		// Due letture del workspace (Git e file) per dire quanto si perde: il
		// popover si apre subito e i numeri arrivano quando ci sono.
		void labApi
			.listIndex(null)
			.then((entries) => entries.find((entry) => entry.id === prototypeId))
			.then(async (entry) => {
				if (!entry?.workspacePath) return;
				const [log, files] = await Promise.all([
					labApi.log(entry.workspacePath, 100).catch(() => null),
					labApi.snapshot(entry.workspacePath).catch(() => null)
				]);
				const current = draftDelete;
				if (!current || current.prototypeId !== prototypeId) return;
				draftDelete = {
					...current,
					revisions: log?.length ?? null,
					files: files?.length ?? null
				};
			})
			.catch(() => undefined);
	}

	/** L'eliminazione gira dentro il popover: se fallisce, l'errore ci resta
	 *  con «Riprova» invece di aprire una seconda finestra (COM-003). */
	async function confirmDeleteDraft() {
		const target = draftDelete;
		if (!target) return;
		const outcome = await deleteLabPrototype(null, target.prototypeId);
		if (outcome.kind === 'failed') throw new Error(outcome.message);
		draftDelete = null;
	}

	const draftDeleteBody = $derived.by(() => {
		const target = draftDelete;
		if (!target) return '';
		return target.revisions === null || target.files === null
			? m.lab_delete_dialog_message({ name: target.title })
			: m.lab_delete_loss_counts({
					name: target.title,
					revisions: target.revisions,
					files: target.files
				});
	});

	const PROJECT_BAR_ORDER_OPTIONS = $derived.by((): { value: ProjectBarOrder; label: string }[] => [
		{ value: 'fixed', label: m.topbar_order_fixed() },
		{ value: 'mru', label: m.topbar_order_mru() },
		{ value: 'priority', label: m.topbar_order_priority() },
		{ value: 'alpha', label: m.topbar_order_alpha() }
	]);

	// Lo stato di una tessera e' un anello e un colore: senza queste etichette
	// dentro l'`aria-label` sarebbe un'informazione affidata al solo colore.
	const AGENT_STATE_LABEL = $derived.by((): Record<Project['lane']['agentState'], string> => ({
		idle: m.topbar_agent_state_idle(),
		working: m.topbar_agent_state_working(),
		attention: m.topbar_agent_state_attention(),
		finished: m.topbar_agent_state_finished(),
		unknown: m.topbar_agent_state_unknown()
	}));

	const appWindow = getCurrentWindow();

	/** Il pannello di una tessera: chi lo ospita, a che cosa e' agganciato e se
	 *  e' fissato dal click destro invece di seguire il mouse. */
	interface PanelState {
		projectId: string;
		anchor: HTMLElement;
		pinned: boolean;
		invoker: HTMLElement | null;
	}

	const HOVER_OPEN_MS = 280;
	const HOVER_CLOSE_MS = 160;

	let isMaximized = $state(false);
	let panel = $state<PanelState | null>(null);
	let openTimer: ReturnType<typeof setTimeout> | null = null;
	let closeTimer: ReturnType<typeof setTimeout> | null = null;
	let pointerInsidePanel = false;
	let orderMenuOpen = $state(false);
	// Riordino manuale delle tessere tramite Pointer Events con soglia di resistenza:
	// In WebView2/Chromium sotto Tauri il drag&drop HTML5 nativo viene disabilitato
	// quando e' attivo il drop di file nativi (dragDropEnabled). I pointer events
	// con soglia di movimento evitano falsi avvii su normali clic o micro-movimenti.
	const DRAG_RESISTANCE_PX = 6;
	// Assestamento del riordino: stessa durata di --dur-move, interrompibile.
	const TAB_MOVE_MS = 230;
	let dragCandidate = $state<{ id: string; startX: number; startY: number } | null>(null);
	let isDraggingProject = $state(false);
	let draggedProjectId = $state<string | null>(null);
	let dragOverProjectId = $state<string | null>(null);
	let dragOverAfter = $state(false);
	let suppressTabClickUntil = 0;

	$effect(() => {
		if (isDraggingProject) {
			document.body.classList.add('is-dragging-project-tab');
			return () => document.body.classList.remove('is-dragging-project-tab');
		}
	});
	let tabsTrackEl = $state<HTMLElement | null>(null);
	let canScrollLeft = $state(false);
	let canScrollRight = $state(false);

	const panelProject = $derived(
		panel ? projectStore.projects.find((candidate) => candidate.id === panel!.projectId) ?? null : null
	);

	// Il pannello sinistro ha due memorie, una per i prototipi e una per il
	// resto: il logo deve mostrare e commutare quella della corsia a schermo.
	const activeLaneKind = $derived(projectStore.activeProject?.lane.kind ?? 'git');
	const isSidebarCollapsed = $derived(
		activeLaneKind === 'lab' ? settingsStore.general.labSidebarCollapsed : settingsStore.general.sidebarCollapsed
	);
	const sidebarOnRight = $derived(filesOnRight(settingsStore.general.columnOrder));

	/** Tessera che tiene il posto della barra nel tab order: e' quella attiva,
	 *  oppure la prima se nessun progetto lo e' (all'avvio, o dopo la chiusura
	 *  dell'ultimo attivo), altrimenti la barra diventerebbe irraggiungibile
	 *  da tastiera. */
	const unified = $derived(projectOrder.unified);
	const queuedByProject = $derived(taskStore.queuedTasksByProject);
	const externalProjects = $derived(projectStore.projects.filter((p) => p.external));
	const isExternalActive = $derived(Boolean(projectStore.activeProject?.external));
	const lastUsedExternal = $derived(
		externalProjects.slice().sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0))[0]
	);
	let externalMenuOpen = $state(false);
	/** Il menu vive nel top layer: dentro la barra scorrevole verrebbe tagliato. */
	let externalTabEl = $state<HTMLButtonElement | null>(null);

	function handleExternalTileClick() {
		if (externalProjects.length === 0) return;
		if (externalProjects.length === 1) {
			projectStore.setActive(externalProjects[0].id);
			externalMenuOpen = false;
			return;
		}
		if (!isExternalActive && lastUsedExternal) {
			projectStore.setActive(lastUsedExternal.id);
		}
		externalMenuOpen = !externalMenuOpen;
	}

	const rovingTabId = $derived(
		unified.some((candidate) => candidate.id === projectStore.activeId)
			? projectStore.activeId
			: isExternalActive
				? 'external-tab'
				: unified[0]?.id ?? (externalProjects.length > 0 ? 'external-tab' : null)
	);

	/** Tooltip e aria-label per la chip impostazioni: se c'e' un avviso di salute
	 *  dei modelli, antepone il riassunto alla descrizione con la scorciatoia. */
	const settingsChipTitle = $derived(
		modelSettingsStore.attentionLevel !== 'none' && modelSettingsStore.attentionTooltip
			? m.ui_topbar_value1_impostazioni_di_studio_ctrl_alt_f8aa({ value1: modelSettingsStore.attentionTooltip })
			: m.ui_topbar_impostazioni_di_studio_ctrl_alt_3e0d()
	);

	function updateScrollState() {
		if (!tabsTrackEl) return;
		const { scrollLeft, scrollWidth, clientWidth } = tabsTrackEl;
		canScrollLeft = scrollLeft > 2;
		canScrollRight = scrollLeft + clientWidth < scrollWidth - 2;
	}

	/** Misure e scroll dopo il primo disegno: nel tick del clic/lavoro di layout
	 * forzerebbe il layout prima che la vista nuova sia dipinta (PERF-020). */
	function afterPaint(work: () => void): () => void {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const frame = requestAnimationFrame(() => {
			timer = setTimeout(() => {
				timer = null;
				work();
			}, 0);
		});
		return () => {
			cancelAnimationFrame(frame);
			if (timer !== null) clearTimeout(timer);
		};
	}

	function scrollTabs(delta: number) {
		if (!tabsTrackEl) return;
		tabsTrackEl.scrollBy({ left: delta, behavior: motionReduced() ? 'auto' : 'smooth' });
	}

	function handleTabsWheel(e: WheelEvent) {
		if (!tabsTrackEl) return;
		// Ctrl+rotella e' il pinch-zoom della WebView: non deve diventare uno
		// scorrimento orizzontale della barra.
		if (e.ctrlKey) return;
		if (e.deltaY && !e.deltaX) {
			e.preventDefault();
			tabsTrackEl.scrollLeft += e.deltaY;
			updateScrollState();
		}
	}

	$effect(() => {
		const activeId = projectStore.activeId;
		if (!activeId || !tabsTrackEl) return;
		return afterPaint(() => {
			if (!tabsTrackEl) return;
			const activeEl = tabsTrackEl.querySelector<HTMLElement>(`[data-tab-id="${activeId}"]`);
			if (activeEl) {
				activeEl.scrollIntoView({
					behavior: motionReduced() ? 'auto' : 'smooth',
					block: 'nearest',
					inline: 'nearest'
				});
			}
			updateScrollState();
		});
	});

	$effect(() => {
		// Tracciamo il numero di progetti per ricalcolare lo scorrimento
		void unified.length;
		if (!tabsTrackEl) return;
		return afterPaint(updateScrollState);
	});


	// Il progetto chiuso dal pannello non lascia dietro un pannello orfano.
	$effect(() => {
		if (panel && !panelProject) closePanel();
	});

	$effect(() => {
		quotaStore.init();
		return () => {
			quotaStore.destroy();
		};
	});

	/**
	 * Aggiorna le statistiche git e upstream di un singolo progetto,
	 * proteggendo l'operazione con soglia temporale e tracciando i tempi.
	 */
	/**
	 * `false` quando la lettura non ha prodotto nulla (copia remota non ancora
	 * raggiungibile): chi ha una coda d'avvio se ne ricorda e riprova, invece
	 * di segnare la tessera come letta per sempre (S3-link-front-03).
	 */
	async function refreshTopBarProject(
		project: Project,
		reason: 'interval' | 'focus' | 'visible' | 'event' | 'boot',
		force = false,
		/** Lo stato e' gia' stato riletto: si aggiorna la tessera senza rileggerlo. */
		fresh = false
	): Promise<boolean> {
		const workspacePath = project.lane.kind !== 'lab' ? project.lane.workspacePath : null;
		if (!workspacePath) return false;
		// L'identità della copia si legge sulla cartella del progetto
		// (`canonicalProjectPath`, come in `projectOrder`), non su quella della
		// corsia: su un worktree le due differiscono e la tessera restava senza
		// upstream (R-MI-45). Lo stato della corsia resta quello del worktree.
		const identityPath = project.canonicalProjectPath ?? workspacePath;

		// Se non e' forzato ed entrambi gli stati sono gia' freschi (< 5 s),
		// saltiamo per evitare spawn git inutili e tracciamento a vuoto.
		if (fresh) {
			gitDiffStore.markSharedFresh(workspacePath, project.machineId);
			githubStore.markUpstreamStale(identityPath);
		} else if (
			!force &&
			gitDiffStore.wasRefreshedRecently(workspacePath, 5000, project.machineId) &&
			githubStore.wasUpstreamRefreshedRecently(identityPath, 5000)
		) {
			return true;
		}

		const end = perfSpan('poll', `topbar ${project.name} reason=${reason}`);
		try {
			const [, upstream] = await Promise.all([
				gitDiffStore.load(workspacePath, force, true, project.machineId),
				// La macchina che possiede la copia va dichiarata: a parità di
				// percorso `machineOfPath` sceglierebbe quella locale.
				// PF-Q3: i poll viaggiano come `background`: non occupano i posti
				// dei gesti e non accendono il chip «Macchine».
				githubStore.loadUpstreamStatus(identityPath, force, project.machineId, true)
			]);
			return upstream !== null;
		} finally {
			end();
		}
	}

	// Ricarica il progetto inattivo quando ci si ferma su di lui: una tessera
	// solo attraversata da tastiera non rilegge git (PERF-017).
	let previousActiveId: string | null = null;
	$effect(() => {
		const currentActiveId = projectSettle.id;
		if (currentActiveId && currentActiveId !== previousActiveId) {
			const isFirstRun = previousActiveId === null;
			previousActiveId = currentActiveId;
			if (!isFirstRun) {
				const proj = projectStore.projects.find((p) => p.id === currentActiveId);
				if (proj) {
					void refreshTopBarProject(proj, 'event');
				}
			}
		}
	});

	/**
	 * Copie già lette all'avvio e coda delle altre. La coda vive fuori
	 * dall'effetto apposta (R-MI-45): prima ogni riesecuzione dell'effetto
	 * (arrivo dello snapshot dell'host, salvataggi git, cambio di progetto)
	 * annullava il giro in corso e le copie remote — le ultime aggiunte — non
	 * venivano mai lette senza un clic.
	 */
	const bootedProjects = new Set<string>();
	/** Percorsi il cui watcher e' stato acceso, per progetto: si spengono alla
	 * chiusura del progetto o della corsia (P2-9). */
	const watchedProjectPaths = new Map<string, string[]>();
	const bootQueue: string[] = [];
	let bootRunning = false;
	let bootStopped = false;

	/** Tentativi ravvicinati della lettura d'avvio (S3-link-front-03). */
	const BOOT_RETRY_MS = 15_000;
	const BOOT_RETRIES = 20;
	const bootRetries = new Map<string, number>();

	function scheduleBootRetry(project: Project): void {
		if (bootStopped) return;
		const machine = project.machineId;
		// Macchina spenta: al ritorno in linea ci pensano il poller della barra
		// e i giri delle copie. Riprovare qui sarebbe una raffica a vuoto.
		if (machine && machine !== LOCAL_MACHINE && !linkStore.machineFor(machine)?.online) return;
		const attempt = (bootRetries.get(project.id) ?? 0) + 1;
		if (attempt > BOOT_RETRIES) {
			// Dopo qualche minuto la barra e il poller la rileggono quando serve:
			// una raffica perpetua sarebbe peggio della tessera senza stato git.
			bootRetries.delete(project.id);
			return;
		}
		bootRetries.set(project.id, attempt);
		window.setTimeout(() => {
			if (bootStopped || bootQueue.includes(project.id)) return;
			bootedProjects.delete(project.id);
			bootQueue.unshift(project.id);
			void drainBootQueue();
		}, BOOT_RETRY_MS * attempt);
	}

	async function drainBootQueue(): Promise<void> {
		if (bootRunning || bootStopped) return;
		bootRunning = true;
		try {
			while (!bootStopped) {
				const id = bootQueue.shift();
				if (id === undefined) break;
				if (bootedProjects.has(id)) continue;
				const project = projectStore.projects.find((p) => p.id === id);
				if (!project || project.lane.kind === 'lab' || !project.lane.workspacePath) continue;
				// Segnata prima della lettura: una riesecuzione dell'effetto la
				// esclude, ma il giro già partito arriva comunque in fondo.
				bootedProjects.add(id);
				watchedProjectPaths.set(
					id,
					[project.lane.workspacePath, project.canonicalProjectPath]
						.filter((path): path is NonNullable<typeof path> => path != null)
						.map((path) => String(path))
				);
				const read = await refreshTopBarProject(project, 'boot', true);
				// Una copia remota che non ha risposto non e' «letta»: si riprova
				// da sola invece di lasciare la tessera senza stato git finche'
				// qualcuno non la forza (S3-link-front-03).
				if (read) bootRetries.delete(id);
				else scheduleBootRetry(project);
				// Scaglionate per non rafficare spawn git all'avvio.
				if (!bootStopped) await new Promise((resolve) => setTimeout(resolve, 600));
			}
		} finally {
			bootRunning = false;
			// Arrivate copie nuove mentre il giro finiva: riparte subito.
			if (!bootStopped && bootQueue.length > 0) void drainBootQueue();
		}
	}

	$effect(() => {
		// Dipendenze: l'elenco dei progetti e quello attivo. Le copie senza
		// identità nota vengono per prime, così la fusione delle tessere (che
		// per loro non può contare sul record o sullo snapshot) si risolve
		// prima dello stato git delle altre.
		const projects = projectStore.projects;
		// Il progetto assestato, non quello attraversato: ogni passo di uno
		// scorrimento rifarebbe coda, poller e ascoltatori (PERF-017).
		const activeId = projectSettle.id;
		// Una copia che sparisce (macchina scollegata, scheda chiusa) e poi
		// torna va riletta: senza questo il segno restava per sempre.
		const present = new Set<string>(projects.map((p) => p.id));
		for (const id of bootedProjects) if (!present.has(id)) bootedProjects.delete(id);
		// Progetti chiusi: il loro watcher va spento, non deve restare acceso
		// (e accumulare handle di sistema) fino al riavvio (P2-9).
		for (const [id, paths] of watchedProjectPaths) {
			if (present.has(id)) continue;
			watchedProjectPaths.delete(id);
			for (const path of paths) void gitStateStore.unwatch(path);
		}
		const pending = projects
			.filter((p) => p.id !== activeId && p.lane.kind !== 'lab' && p.lane.workspacePath && !bootedProjects.has(p.id))
			.map((p, index) => ({ p, index, known: p.canonicalProjectPath ? projectStore.knownIdentityOf(p) : null }))
			.sort((a, b) => (a.known ? 1 : 0) - (b.known ? 1 : 0) || a.index - b.index)
			.map((entry) => entry.p.id);
		const active = projects.find((p) => p.id === activeId);
		bootQueue.length = 0;
		if (active && !bootedProjects.has(active.id) && active.lane.kind !== 'lab' && active.lane.workspacePath) {
			bootQueue.push(active.id);
		}
		bootQueue.push(...pending);
		if (!bootStopped) void drainBootQueue();
	});

	// Ascoltatori, poller e battito vivono quanto la barra: prima questo
	// effetto dipendeva anche dall'elenco progetti, quindi ogni cambio di
	// corsia o stato agente li smontava e ricreava, `listen` compreso (PERF-020).
	$effect(() => untrack(() => {
		const handleGitRefresh = (event: Event) => {
			const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
			const projectPath = detail?.projectPath;
			const sourceMachine = detail?.machine;
			if (projectPath) {
				const key = normalizeProjectPath(projectPath).toLowerCase();
				const proj = projectStore.projects.find((p) =>
					(sourceMachine === undefined || p.machineId === sourceMachine) &&
					[p.lane.workspacePath, p.canonicalProjectPath].some(
						(candidate) => candidate && normalizeProjectPath(candidate).toLowerCase() === key
					)
				);
				if (proj) {
					void refreshTopBarProject(proj, 'event', !detail?.fresh, detail?.fresh);
				}
				return;
			}
			// Evento senza percorso: aggiorna subito solo il progetto attivo e marca obsoleti gli altri
			const activeProject = projectStore.projects.find((p) => p.id === projectStore.activeId);
			if (activeProject?.lane.workspacePath) {
				const identityPath = activeProject.canonicalProjectPath ?? activeProject.lane.workspacePath;
				gitDiffStore.markOthersStale(activeProject.lane.workspacePath, activeProject.machineId);
				githubStore.markOtherUpstreamsStale(identityPath);
				void refreshTopBarProject(activeProject, 'event', true);
			}
		};

		// PF-G2: i poll sono un controllo di sicurezza, non il modo normale di
		// accorgersi dei cambiamenti (quello e' `git://state`). Ogni cinque
		// minuti, e al rientro a fuoco: il progetto attivo si rilegge; per gli
		// altri si confronta prima l'impronta dei file Git (mtime, nessun
		// processo) e si legge solo se e' cambiata. Prima erano 15/60 s per
		// ogni progetto, cioe' ~42 processi `git` al minuto a Studio fermo.
		// Una richiesta per macchina, le gemelle ogni dieci minuti (RV11-03).
		const safetyRound = new GitSafetyRound(LOCAL_MACHINE, supportsGitStateBeat);
		async function runSafetyCheck(reason: 'interval' | 'focus'): Promise<void> {
			const active = projectStore.projects.find((p) => p.id === projectStore.activeId);
			const plan = planGitSafetyCheck(
				projectStore.projects.map((p) => ({
					id: p.id,
					lab: p.lane.kind === 'lab',
					workspacePath: p.lane.kind !== 'lab' ? (p.lane.workspacePath ?? null) : null
				})),
				active?.id ?? null
			);
			// Il controllo di sicurezza rilegge per davvero: la cache non
			// deve poter restituire un evento perso (P0-1).
			if (active) void refreshTopBarProject(active, reason, true);
			const candidates = plan.fingerprint.flatMap((id) => {
				const project = projectStore.projects.find((p) => p.id === id);
				const path = project?.lane.workspacePath;
				return path ? [{ id, machine: project.machineId ?? LOCAL_MACHINE, path }] : [];
			});
			const started = await safetyRound.run(candidates, {
				now: () => Date.now(),
				changed: (machine, paths) => gitStateStore.fingerprintsChanged(paths, machine),
				refresh: (id) => {
					const project = projectStore.projects.find((p) => p.id === id);
					if (project) void refreshTopBarProject(project, reason, true);
				}
			});
			if (!started) studioLog.info('git', `controllo di sicurezza saltato (${reason}): giro precedente ancora in corso`);
		}

		const poller = createGitSafetyPoller({
			run: (reason) => {
				void runSafetyCheck(reason);
			}
		});

		const onSafetyFocus = () => poller.notifyFocus();
		const onSafetyVisibility = () => poller.notifyVisibility();
		window.addEventListener('focus', onSafetyFocus);
		document.addEventListener('visibilitychange', onSafetyVisibility);

		window.addEventListener('git-status-refresh', handleGitRefresh);

		// Progetto attivo oltre il tetto del watcher: l'albero non manda
		// eventi, quindi si rilegge ogni minuto finche' resta attivo (D-R5).
		const degradedTimer = window.setInterval(() => {
			if (document.visibilityState === 'hidden') return;
			const active = projectStore.projects.find((p) => p.id === projectStore.activeId);
			const path = active?.lane.kind !== 'lab' ? active?.lane.workspacePath : null;
			if (active && path && gitStateStore.isDegraded(path, active.machineId ?? LOCAL_MACHINE)) {
				void refreshTopBarProject(active, 'interval', true);
			}
		}, DEGRADED_CHECK_MS);

		// Battito di una gemella con l'impronta dei file Git cambiata
		// (RV11-03): si rilegge la tessera come per `git-status-refresh`. Al
		// collegamento ogni radice arriva una volta come nuova: se la tessera
		// e' appena stata letta non serve un'altra richiesta.
		let disposed = false;
		let stopBeat: (() => void) | null = null;
		void listen<{ machine: string; root: string }>('link:git-state-beat', (event) => {
			const { machine, root } = event.payload;
			if (gitStateStore.wasReadRecently(root, 60_000, machine)) return;
			handleGitRefresh(new CustomEvent('git-status-refresh', { detail: { projectPath: root, machine } }));
		}).then((stop) => {
			if (disposed) stop();
			else stopBeat = stop;
		});

		// La coda d'avvio resta nell'effetto sopra, che riparte a ogni cambio
		// di progetto; qui si chiude solo quanto la barra viene smontata.
		return () => {
			window.removeEventListener('git-status-refresh', handleGitRefresh);
			window.removeEventListener('focus', onSafetyFocus);
			document.removeEventListener('visibilitychange', onSafetyVisibility);
			poller.stop();
			window.clearInterval(degradedTimer);
			disposed = true;
			stopBeat?.();
		};
	}));

	$effect(() => () => {
		bootStopped = true;
		bootQueue.length = 0;
	});


	$effect(() => () => clearTimers());

	function projectHue(project: Project): number {
		if (!project.canonicalProjectPath || project.colorMode === 'custom') return project.hue;
		return automaticProjectHue(THEMES[themeStore.current], project.canonicalProjectPath);
	}

	/** Tinta che il tema assegnerebbe: serve al selettore per mostrare cosa si
	 *  ottiene tornando alla modalita' automatica. */
	function themeHue(project: Project): number {
		if (!project.canonicalProjectPath) return 0;
		return automaticProjectHue(THEMES[themeStore.current], project.canonicalProjectPath);
	}

	/** Sigla della tessera: sempre visibile, e' l'ancora spaziale della barra.
	 *  Il nome intero non la sostituisce piu', si affianca. */
	function projectCode(project: Project): string {
		if (project.label !== null) return project.label;
		return getInitials(project.name);
	}

	onMount(() => {
		let unlisten: any;
		appWindow.isMaximized().then(max => isMaximized = max);
		appWindow.onResized(() => {
			appWindow.isMaximized().then(max => isMaximized = max);
		}).then(u => unlisten = u);

		return () => {
			if (unlisten) unlisten();
		};
	});

	function getInitials(name: string) {
		return name.slice(0, 2).toUpperCase();
	}

	function clearTimers() {
		if (openTimer) clearTimeout(openTimer);
		if (closeTimer) clearTimeout(closeTimer);
		openTimer = null;
		closeTimer = null;
	}

	function openPanel(projectId: string, anchor: HTMLElement, pinned: boolean, invoker: HTMLElement | null = null) {
		clearTimers();
		pointerInsidePanel = false;
		panel = { projectId, anchor, pinned, invoker };
	}

	function handleTabMenuClick(projectId: string, event: MouseEvent) {
		event.stopPropagation();
		const invoker = event.currentTarget as HTMLElement;
		const anchor = invoker.closest<HTMLElement>('[data-tab-id]');
		if (!anchor) return;
		if (panel?.pinned && panel.projectId === projectId) closePanel(true);
		else openPanel(projectId, anchor, true, invoker);
	}

	function closePanel(returnFocus = false) {
		clearTimers();
		const anchor = panel?.anchor;
		const invoker = panel?.invoker;
		const wasPinned = panel?.pinned ?? false;
		panel = null;
		pointerInsidePanel = false;
		// Il fuoco torna alla tessera solo se era stato spostato: dopo un hover
		// nessuno lo ha mosso, e rubarlo qui interromperebbe la digitazione.
		if (returnFocus && wasPinned) (invoker?.isConnected ? invoker : anchor?.querySelector('button'))?.focus();
	}

	function handleTabPointerEnter(projectId: string, event: PointerEvent) {
		// Solo il mouse apre l'anteprima: con penna o dito non esiste "passare
		// sopra", e il pannello comparirebbe al tocco insieme alla selezione.
		if (event.pointerType !== 'mouse') return;
		if (draggedProjectId || isDraggingProject) return;
		if (panel?.pinned) return;
		const anchor = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-tab-id]');
		if (!anchor) return;
		clearTimers();
		if (panel && !panel.pinned) openPanel(projectId, anchor, false);
		else openTimer = setTimeout(() => openPanel(projectId, anchor, false), HOVER_OPEN_MS);
	}

	function handleTabPointerLeave() {
		if (openTimer) clearTimeout(openTimer);
		openTimer = null;
		if (panel?.pinned) return;
		scheduleHoverClose();
	}

	function scheduleHoverClose() {
		if (closeTimer) clearTimeout(closeTimer);
		closeTimer = setTimeout(() => {
			if (!pointerInsidePanel) closePanel();
		}, HOVER_CLOSE_MS);
	}

	function handlePanelHoverChange(inside: boolean) {
		pointerInsidePanel = inside;
		if (inside) {
			if (closeTimer) clearTimeout(closeTimer);
			closeTimer = null;
			return;
		}
		if (panel?.pinned) return;
		scheduleHoverClose();
	}

	function rewriteModeLabel(mode: AssistantRewriteMode): string {
		switch (mode) {
			case 'off': return m.settings_assistant_rewrite_off();
			case 'manual': return m.settings_assistant_rewrite_manual();
			case 'complex': return m.settings_assistant_rewrite_complex();
			case 'always': return m.settings_assistant_rewrite_always();
		}
	}

	function levelLabel(level: AssistantLevel): string {
		switch (level) {
			case 'A': return m.settings_assistant_level_a();
			case 'B': return m.settings_assistant_level_b();
			case 'C': return m.settings_assistant_level_c();
		}
	}

	function tabAnchor(projectId: string): HTMLElement | null {
		return tabsTrackEl?.querySelector<HTMLElement>(
			`[data-tab-id="${CSS.escape(projectId)}"] button.tab`
		) ?? null;
	}

	/**
	 * Menu rapido dell'assistente per il progetto: valori effettivi, override
	 * locali e ripristino dell'eredita' globale (CMP-054). Lo apre anche
	 * l'invito alla prima apertura.
	 */
	function openProjectAssistantMenu(
		projectId: string,
		options: { event?: MouseEvent; anchor?: HTMLElement; invoker?: HTMLElement } = {}
	) {
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		if (!project) return;
		const effective = assistantSettings.forProject(projectId);
		const hasOverride = assistantSettings.hasProjectOverride(projectId);
		const items: ContextMenuEntry[] = [
			{ kind: 'header', label: m.assistant_menu_header({ name: project.name }) },
			{
				kind: 'header',
				label: hasOverride ? m.assistant_menu_scope_override() : m.assistant_menu_scope_inherited()
			},
			{
				kind: 'item',
				label: m.assistant_menu_classify(),
				detail: effective.classify ? m.assistant_menu_on() : m.assistant_menu_off(),
				icon: effective.classify ? IconCheck : undefined,
				run: () => assistantSettings.setProjectOverride(projectId, { classify: !effective.classify })
			},
			{ kind: 'separator' },
			{ kind: 'header', label: m.assistant_menu_rewrite() },
			...(['off', 'manual', 'complex', 'always'] as const).map((mode): ContextMenuEntry => ({
				kind: 'item',
				label: rewriteModeLabel(mode),
				icon: effective.rewrite === mode ? IconCheck : undefined,
				run: () => assistantSettings.setProjectOverride(projectId, { rewrite: mode })
			})),
			{ kind: 'separator' },
			{ kind: 'header', label: m.assistant_menu_level() },
			...(['A', 'B', 'C'] as const).map((level): ContextMenuEntry => ({
				kind: 'item',
				label: levelLabel(level),
				icon: effective.level === level ? IconCheck : undefined,
				run: () => assistantSettings.setProjectOverride(projectId, { level })
			})),
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.assistant_menu_restore(),
				icon: IconRefresh,
				disabled: !hasOverride,
				run: () => assistantSettings.clearProjectOverride(projectId)
			},
			{
				kind: 'item',
				label: m.assistant_menu_settings(),
				icon: IconSparkles,
				run: () => onSettingsClick?.('assistant' as SettingsSection)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.assistant_menu_open_panel(),
				run: () => {
					const anchor = options.anchor ?? tabAnchor(projectId) ?? options.invoker;
					if (anchor) openPanel(projectId, anchor, true, options.invoker ?? null);
				}
			}
		];
		if (options.event) {
			contextMenu.open(options.event, {
				label: m.assistant_menu_header({ name: project.name }),
				items,
				invoker: options.invoker ?? (options.event.currentTarget as HTMLElement | null) ?? undefined
			});
			return;
		}
		const anchor = options.anchor ?? tabAnchor(projectId);
		if (!anchor) return;
		const rect = anchor.getBoundingClientRect();
		const synthetic = new MouseEvent('contextmenu', {
			bubbles: true,
			cancelable: true,
			clientX: rect.left,
			clientY: rect.bottom
		});
		contextMenu.open(synthetic, {
			label: m.assistant_menu_header({ name: project.name }),
			items,
			invoker: options.invoker ?? anchor
		});
	}

	/** Click destro sulla tessera, e anche tasto Menu o Shift+F10: la WebView
	 *  manda `contextmenu` in tutti e tre i casi. Il menu di default della
	 *  WebView si ferma qui con `preventDefault`. */
	function handleTabContextMenu(projectId: string, event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		const project = projectStore.projects.find((candidate) => candidate.id === projectId);
		// Le bozze e le cartelle esterne non hanno un assistente di progetto:
		// resta il pannello gia' esistente.
		if (!project || !project.canonicalProjectPath || project.external || project.labDraft) {
			openPanel(projectId, event.currentTarget as HTMLElement, true);
			return;
		}
		openProjectAssistantMenu(projectId, {
			event,
			anchor: tabAnchor(projectId) ?? undefined,
			invoker: event.currentTarget as HTMLElement
		});
	}

	// Invito alla prima apertura o creazione: compare solo se almeno una
	// funzione dell'assistente e' attiva globalmente (CMP-054) e una volta
	// per progetto. La scelta si puo' sempre cambiare dal menu contestuale.
	let inheritPromptProjectId = $state<string | null>(null);
	const inheritPromptProject = $derived(
		inheritPromptProjectId
			? projectStore.projects.find((candidate) => candidate.id === inheritPromptProjectId) ?? null
			: null
	);

	$effect(() => {
		const active = projectStore.activeProject;
		if (!active || !active.canonicalProjectPath || active.external || active.labDraft) return;
		if (inheritPromptProjectId !== null) return;
		if (!assistantSettings.shouldOfferInheritance(active.id)) return;
		assistantSettings.markPrompted(active.id);
		inheritPromptProjectId = active.id;
	});

	async function decideInheritance(choice: 'inherit' | 'customize' | 'later') {
		const projectId = inheritPromptProjectId;
		if (!projectId) return;
		inheritPromptProjectId = null;
		assistantSettings.markPrompted(projectId);
		if (choice === 'customize') {
			assistantSettings.customizeProject(projectId);
			await tick();
			openProjectAssistantMenu(projectId, { anchor: tabAnchor(projectId) ?? undefined });
		}
	}

	/** Le tessere in ordine di documento, che nella barra e' anche quello
	 *  visibile: il `#each` segue `projectOrder.unified` e nessuna regola CSS
	 *  inverte le righe, quindi le frecce restano coerenti anche dopo un
	 *  riordino manuale. `unified` è `list` con una sola tessera per
	 *  repository (R-MI-12), quindi la corrispondenza indice/tessera regge. */
	function tabButtons(): HTMLElement[] {
		if (!tabsTrackEl) return [];
		return Array.from(tabsTrackEl.querySelectorAll<HTMLElement>('button.tab[role="tab"]'));
	}

	/** Frecce, Inizio e Fine spostano solo il fuoco: il progetto cambia con
	 *  Invio o Spazio, che il `<button>` traduce in click da solo. Senza
	 *  `preventDefault` la traccia scorrerebbe di lato per conto suo. */
	function handleTabKeydown(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const tabs = tabButtons();
		const current = tabs.indexOf(event.currentTarget as HTMLElement);
		if (current < 0) return;
		let next: number;
		switch (event.key) {
			// La barra e' un anello: dall'ultima tessera si torna alla prima,
			// che con molti progetti aperti risparmia una traversata.
			case 'ArrowLeft': next = (current - 1 + tabs.length) % tabs.length; break;
			case 'ArrowRight': next = (current + 1) % tabs.length; break;
			case 'Home': next = 0; break;
			case 'End': next = tabs.length - 1; break;
			default: return;
		}
		event.preventDefault();
		// Il fuoco non deve trascinare uno scatto secco nella striscia: lo
		// spostamento visibile lo governa `scrollIntoView`, con la stessa curva
		// dei pulsanti di scorrimento e il rispetto del movimento ridotto.
		tabs[next].focus({ preventScroll: true });
		tabs[next].scrollIntoView({
			behavior: motionReduced() ? 'auto' : 'smooth',
			block: 'nearest',
			inline: 'nearest'
		});
	}

	// Riordino manuale della barra: ha senso solo con order === 'fixed'.
	// Il trascinamento usa Pointer Events per operare stabilmente sotto WebView2/Tauri.
	function handleTabPointerDown(event: PointerEvent, id: string) {
		if (event.button !== 0) return;
		if (settingsStore.projectBar.order !== 'fixed') return;
		dragCandidate = {
			id,
			startX: event.clientX,
			startY: event.clientY
		};
		isDraggingProject = false;
	}

	function handleWindowPointerMove(event: PointerEvent) {
		if (!dragCandidate) return;

		if (!isDraggingProject) {
			const dist = Math.hypot(
				event.clientX - dragCandidate.startX,
				event.clientY - dragCandidate.startY
			);
			if (dist >= DRAG_RESISTANCE_PX) {
				isDraggingProject = true;
				draggedProjectId = dragCandidate.id;
				closePanel();
				clearTimers();
			}
		}

		if (isDraggingProject && draggedProjectId) {
			const el = document.elementFromPoint(event.clientX, event.clientY);
			const targetContainer = el?.closest<HTMLElement>('.tab-container[data-tab-id]');
			const targetId = targetContainer?.dataset.tabId ?? null;

			if (targetId && targetId !== draggedProjectId) {
				dragOverProjectId = targetId;
				const rect = targetContainer!.getBoundingClientRect();
				dragOverAfter = event.clientX > rect.left + rect.width / 2;
			} else {
				dragOverProjectId = null;
				dragOverAfter = false;
			}
		}
	}

	function handleWindowPointerUp(event: PointerEvent) {
		if (!dragCandidate) return;

		if (isDraggingProject && draggedProjectId) {
			if (dragOverProjectId && dragOverProjectId !== draggedProjectId) {
				projectStore.moveProject(draggedProjectId, dragOverProjectId, dragOverAfter ? 'after' : 'before');
			}
			suppressTabClickUntil = Date.now() + 150;
		}

		dragCandidate = null;
		isDraggingProject = false;
		draggedProjectId = null;
		dragOverProjectId = null;
		dragOverAfter = false;
	}

	function handleWindowPointerCancel() {
		dragCandidate = null;
		isDraggingProject = false;
		draggedProjectId = null;
		dragOverProjectId = null;
		dragOverAfter = false;
	}

	function selectProjectOrder(order: ProjectBarOrder) {
		settingsStore.patchProjectBar({ order });
		orderMenuOpen = false;
	}

	/**
	 * Frecce e Inizio/Fine dentro i menu della barra. Il fuoco si sposta senza
	 * attivare, come nei menu di `MenuButton` e in `ContextMenu`; Tab resta
	 * libero e chiude il menu con il focus trap.
	 */
	function handleMenuKeydown(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const menu = event.currentTarget as HTMLElement;
		const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
		if (items.length === 0) return;
		const current = items.indexOf(document.activeElement as HTMLElement);
		let next: number;
		switch (event.key) {
			case 'ArrowDown':
				next = current < items.length - 1 ? current + 1 : 0;
				break;
			case 'ArrowUp':
				next = current > 0 ? current - 1 : items.length - 1;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = items.length - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		event.stopPropagation();
		const target = items[next];
		target?.focus({ preventScroll: true });
		target?.scrollIntoView({ block: 'nearest' });
	}

	function queueBadgeTitle(project: Project, queued: number, ready: boolean): string {
		const base = m.topbar_queue_count_label({ count: queued });
		if (settingsStore.projectBar.queueBadge !== 'count-state') return base;
		return ready ? `${base} · ${m.topbar_queue_ready()}` : `${base} · ${runReason?.(project.id) ?? m.topbar_queue_not_runnable()}`;
	}

	function handleMinimize(e: MouseEvent) {
		e.stopPropagation();
		appWindow.minimize().catch(err => console.error("Minimize error:", err));
	}

	async function handleToggleMaximize(e: MouseEvent) {
		e.stopPropagation();
		try {
			await appWindow.toggleMaximize();
			isMaximized = await appWindow.isMaximized();
		} catch (err) {
			console.error("Toggle maximize error:", err);
		}
	}

	function handleClose(e: MouseEvent) {
		e.stopPropagation();
		// Unica via d'uscita: `close()` passa per `close-requested`, dove la
		// pagina principale salva le code e lascia distruggere la finestra.
		appWindow.close().catch((err) => console.error('Close error:', err));
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (isDraggingProject) {
				dragCandidate = null;
				isDraggingProject = false;
				draggedProjectId = null;
				dragOverProjectId = null;
				dragOverAfter = false;
				return;
			}
			if (orderMenuOpen) {
				orderMenuOpen = false;
				return;
			}
			if (panel) {
				closePanel(true);
				return;
			}
		}
	}


	// Task programmati in attesa nei progetti aperti (Gate R35):
	// contatore con l'orologio sulla chip della quota, niente cruscotti.
	const scheduledSummary = $derived.by(() =>
		scheduleStore.waitingSummary(
			projectStore.projects.flatMap((project) =>
				project.canonicalProjectPath ? taskStore.tasksFor(project.canonicalProjectPath) : []
			)
		)
	);
	const scheduledTip = $derived(
		scheduledSummary.next !== undefined
			? m.schedule_quota_chip_tip({ count: scheduledSummary.count, when: scheduleStore.formatWhen(scheduledSummary.next) })
			: m.schedule_quota_chip_tip_unknown({ count: scheduledSummary.count })
	);
</script>

<svelte:window
	onkeydown={handleKeydown}
	onpointermove={handleWindowPointerMove}
	onpointerup={handleWindowPointerUp}
	onpointercancel={handleWindowPointerCancel}
/>

<header class="topbar" class:mac-chrome={IS_MAC} data-tauri-drag-region="deep">
	<div class="brand-section">
		<button
			type="button"
			class="app-icon-btn ui-press"
			class:collapsed={isSidebarCollapsed}
			onclick={(e) => {
				e.stopPropagation();
				settingsStore.toggleSidebar(activeLaneKind);
			}}
			title={isSidebarCollapsed
				? m.ui_topbar_mostra_barra_laterale_ctrl_alt_b_1e8b()
				: m.ui_topbar_nascondi_barra_laterale_ctrl_alt_b_093c()}
			aria-label={isSidebarCollapsed
				? m.ui_topbar_mostra_barra_laterale_ctrl_alt_b_1e8b()
				: m.ui_topbar_nascondi_barra_laterale_ctrl_alt_b_093c()}
			aria-expanded={!isSidebarCollapsed}
		>
			<span class="brand-swap">
				<BrandMark class="brand-logo-img" />
				<span class="brand-toggle-icon" aria-hidden="true">
					{#if sidebarOnRight}
						{#if isSidebarCollapsed}
							<IconPanelRightOpen size={18} />
						{:else}
							<IconPanelRightClose size={18} />
						{/if}
					{:else if isSidebarCollapsed}
						<IconPanelLeftOpen size={18} />
					{:else}
						<IconPanelLeftClose size={18} />
					{/if}
				</span>
			</span>
		</button>
	</div>

	<div class="tabs-nav" data-tauri-drag-region="false" class:is-dragging-tab={isDraggingProject}>
		{#if canScrollLeft}
			<button
				type="button"
				class="tab-scroll-btn left ui-press"
				onclick={() => scrollTabs(-180)}
				title={m.topbar_scroll_left()}
				aria-label={m.topbar_scroll_left()}
			><IconChevronLeft /></button>
		{/if}

		<div
			class="tabs-track"
			class:fade-left={canScrollLeft}
			class:fade-right={canScrollRight}
			bind:this={tabsTrackEl}
			onscroll={updateScrollState}
			onwheel={handleTabsWheel}
		>
			<!-- Le tessere sono schede: selezionandone una cambia il contenuto
			     della finestra sotto. Il pannello non ha un id stabile a cui
			     agganciare `aria-controls`, e inventarne uno che non punta a
			     niente sarebbe peggio dell'assenza. -->
			<div class="tabs" role="tablist" aria-orientation="horizontal" aria-label={m.topbar_open_projects()}>
		{#each unified as p, tileIndex (p.id)}
			{@const otherCopies = projectOrder.copiesOf(p)}
			<!-- Il badge conta le code di tutte le copie, una volta per id
			     (R-MI-13, F7): il lavoro replicato non vale doppio. -->
			{@const queued = countQueuedAcrossCopies([p, ...otherCopies].map((copy) =>
				copy.canonicalProjectPath
					? queuedByProject[normalizeProjectPath(copy.canonicalProjectPath).toLowerCase()] ?? []
					: []))}
			{@const isActive = projectStore.activeId === p.id}
			{@const showName = isActive || settingsStore.projectBar.label === 'name'}
			{@const queueStyle = settingsStore.projectBar.queueBadge}
			{@const gitDiff = p.lane.kind !== 'lab' && p.lane.workspacePath ? gitDiffStore.forPath(p.lane.workspacePath, p.machineId) : null}
			{@const gitDiffLabel = gitDiff && hasGitChanges(gitDiff) ? ` · Git +${gitDiff.additions} -${gitDiff.deletions}` : ''}
			{@const upstream = p.lane.kind === 'git' && p.lane.workspacePath
				? gitStateStore.snapshotFor(p.lane.workspacePath, p.machineId ?? LOCAL_MACHINE)
					?? githubStore.upstreamByPath[normalizeProjectPath(p.lane.workspacePath).toLowerCase()]
				: null}
			{@const upstreamLabel = (settingsStore.github.showUpstreamBadges && upstream)
				? (upstream.behind > 0 ? m.topbar_upstream_behind_aria({ count: upstream.behind }) : '') +
				  (upstream.ahead > 0 ? m.topbar_upstream_ahead_aria({ count: upstream.ahead }) : '')
				: ''}
			{@const aggState = groupAgentState([p, ...otherCopies])}
			{@const jumpLabel = projectJumpHints.visible ? projectJumpLabel(tileIndex, unified.length) : null}
			{@const prov = provenance(p)}
			{@const diverged = prov.kind === 'copies' && copyDivergence(p) !== null}
			{@const pending = prov.kind === 'copies' && copyPending(p).length > 0}
			{@const syncing = prov.kind === 'copies' && copySyncStore.runningFor(p.id)}
			<!-- Con una tessera sola, le corsie da contare sono quelle di tutte le
			     copie: la locale dal `laneStore`, le remote dallo snapshot della
			     loro macchina (R-MI-12). -->
			{@const copyLanes = [p, ...otherCopies].flatMap((copy) => copy === p
				? laneStore.lanesFor(p.id as ProjectId)
				: (linkStore.hosts[copy.machineId ?? '']?.lanes ?? []).filter((lane) => lane.projectId === copy.hostProjectId))}
			{@const secondaryLanes = copyLanes.filter((l) => l.laneId !== MAIN_LANE_ID && l.status !== 'archived' && l.status !== 'closed')}
			{@const gitLanesCount = secondaryLanes.filter((l) => l.kind !== 'lab').length}
			{@const labLanesCount = secondaryLanes.filter((l) => l.kind === 'lab').length}
			<!-- Il contenitore esiste solo per trascinamento, hover e menu
			     contestuale: con `role="presentation"` sparisce dall'albero
			     accessibile e la tessera resta figlia diretta del tablist, come
			     la relazione tablist/tab richiede. `role="presentation"` copre
			     anche i gestori senza semantica, percio' non serve piu' l'ignore
			     di a11y_no_static_element_interactions. -->
					<div
						class="tab-container"
						role="presentation"
						data-tab-id={p.id}
						animate:flip={{ duration: motionReduced() ? 0 : TAB_MOVE_MS, easing: revealEase }}
						class:can-reorder={settingsStore.projectBar.order === 'fixed'}
						class:dragging={draggedProjectId === p.id}
						class:drag-over={dragOverProjectId === p.id && draggedProjectId !== null && draggedProjectId !== p.id}
						class:drag-after={dragOverAfter && dragOverProjectId === p.id}
						class:panel-open={panel?.projectId === p.id}
						class:active-tab={isActive && !!p.canonicalProjectPath}
						class:has-menu={isActive}
						oncontextmenu={(event) => handleTabContextMenu(p.id, event)}
					>
				{#if jumpLabel !== null}
					<!-- Ctrl+N (Cmd+N su Mac) apre questa tessera (TPR-042): l'etichetta
					     accessibile non cambia, il numero e' solo un aiuto visivo. -->
					<span class="tab-jump" aria-hidden="true">{jumpLabel}</span>
				{/if}
				<!-- `aria-selected` dice quale progetto e' in primo piano, percio'
				     l'`aria-current` di prima sarebbe un doppione letto due volte.
				     Anche `aria-expanded` e' sparito: su una scheda descrive il
				     pannello di contenuto, non l'anteprima al passaggio del mouse,
				     e annuncerebbe "non espanso" su ogni tessera.
				     Invio e Spazio non hanno un gestore: il pulsante nativo li
				     traduce gia' in click, e intercettarli attiverebbe due volte. -->
				<button
					class="tab ui-press"
					type="button"
					role="tab"
					onpointerdown={(event) => handleTabPointerDown(event, p.id)}
					onpointerenter={(event) => handleTabPointerEnter(p.id, event)}
					onpointerleave={handleTabPointerLeave}
					class:active={isActive}
					class:attention={settingsStore.projectBar.showAgentDot && aggState === 'attention'}
					class:finished={settingsStore.projectBar.showAgentDot && aggState === 'finished'}
					class:quiet={aggState === 'idle' || aggState === 'unknown'}
					class:scratchpad={!p.canonicalProjectPath}
					style="--proj-hue: {projectHue(p)}"
					onclick={() => {
						if (Date.now() < suppressTabClickUntil) return;
						closePanel();
						projectStore.setActive(p.id);
					}}
					onkeydown={handleTabKeydown}
					aria-selected={isActive}
					tabindex={p.id === rovingTabId ? 0 : -1}
					aria-label={m.topbar_tab_aria_label({ type: p.labDraft ? m.lab_lane_draft_badge() : p.canonicalProjectPath ? m.topbar_tab_project() : m.topbar_tab_scratchpad(), name: p.name, state: AGENT_STATE_LABEL[aggState], queued: queued > 0 ? ` · ${m.topbar_queue_count_label({ count: queued })}` : '' }) + provenanceAria(prov, diverged, pending) + (gitLanesCount > 0 ? ` · ${m.topbar_tab_aria_worktrees({ count: gitLanesCount })}` : '') + (labLanesCount > 0 ? ` · ${m.topbar_tab_aria_prototypes({ count: labLanesCount })}` : '') + gitDiffLabel + upstreamLabel + (notificationManager.isMuted(p.id) ? ` · ${m.topbar_tab_muted()}` : '')}
				>

					<span
						class="tab-dot"
						class:working={aggState === 'working'}
						aria-hidden="true"
					></span>
					{#if p.canonicalProjectPath}
						<span class="tab-code">{projectCode(p)}</span>
					{:else if p.labDraft}
						<span class="tab-ghost" aria-hidden="true"><IconLab /></span>
					{:else}
						<span class="tab-ghost" aria-hidden="true"><IconGhost /></span>
					{/if}

					<span class="tab-reveal" class:show={showName}>
						<span class="tab-reveal-inner"><span class="tab-name">{p.name}</span></span>
					</span>

					{#if notificationManager.isMuted(p.id)}
						<span class="tab-ghost tab-muted" aria-hidden="true" title={m.topbar_tab_muted()}><IconBellOff /></span>
					{/if}
					{#if prov.kind !== 'local'}
						<span class="tab-machine" aria-hidden="true">
							<MachineGlyph
								kind={prov.kind === 'copies' ? 'copies' : prov.kind}
								copies={prov.marks}
								diverge={diverged}
								{pending}
								syncing={syncing}
							/>
						</span>
					{/if}
					{#if p.canonicalProjectPath && queueStyle !== 'off'}
						<span class="tab-reveal" class:show={isActive && queued > 0}>
							<span class="tab-reveal-inner">
								{#if queueStyle === 'dot'}
									<span class="tab-queue-dot" aria-hidden="true" title={m.topbar_queue_count_label({ count: queued })}></span>
								{:else}
									{@const ready = queueStyle === 'count-state' ? (canRunTask?.(p.id) ?? false) : false}
									<span
										class="tab-queue"
										class:ready={queueStyle === 'count-state' && ready}
										aria-hidden="true"
										title={queueBadgeTitle(p, queued, ready)}
									>{queued}</span>
								{/if}
							</span>
						</span>
					{/if}
					{#if gitLanesCount > 0}
						<span
							class="tab-lanes-badge"
							aria-hidden="true"
							title={m.topbar_lanes_badge_worktree_title({ count: gitLanesCount })}
						>
							<IconGitBranch />
							<span>{gitLanesCount}</span>
						</span>
					{/if}
					{#if labLanesCount > 0}
						<span
							class="tab-lanes-badge lab"
							aria-hidden="true"
							title={m.topbar_lanes_badge_lab_title({ count: labLanesCount })}
						>
							<IconLab />
							<span>{labLanesCount}</span>
						</span>
					{/if}
					{#if gitDiff && hasGitChanges(gitDiff)}
						<span class="tab-git-diff" aria-hidden="true">
							<GitDiffBadge
								additions={gitDiff.additions}
								deletions={gitDiff.deletions}
								compact
							/>
						</span>
					{/if}
					{#if settingsStore.github.showUpstreamBadges && upstream && (upstream.ahead > 0 || upstream.behind > 0)}
						<span class="tab-upstream" aria-hidden="true">
							{#if upstream.behind > 0}
								<span
									class="upstream-pill behind"
									title={m.topbar_upstream_behind_tooltip({ count: upstream.behind })}
								>
									<IconDownload />
									<span>{upstream.behind}</span>
								</span>
							{/if}
							{#if upstream.ahead > 0}
								<span
									class="upstream-pill ahead"
									title={m.topbar_upstream_ahead_tooltip({ count: upstream.ahead })}
								>
									↑{upstream.ahead}
								</span>
							{/if}
						</span>
					{/if}
				</button>
				{#if isActive}
					<button
						type="button"
						class="tab-menu ui-press"
						data-project-menu-trigger
						aria-label={m.project_tabs_core_commands({ name: p.name })}
						aria-haspopup="dialog"
						aria-expanded={panel?.pinned && panel.projectId === p.id}
						tabindex={p.id === rovingTabId ? 0 : -1}
						onpointerdown={(event) => event.stopPropagation()}
						onclick={(event) => handleTabMenuClick(p.id, event)}
					><IconMore /></button>
				{/if}

			</div>
		{/each}

		{#if externalProjects.length > 0}
			<div class="tab-container external-container" role="presentation">
				<button
					bind:this={externalTabEl}
					class="tab external-tab ui-press"
					type="button"
					role="tab"
					class:active={isExternalActive}
					onclick={handleExternalTileClick}
					onkeydown={handleTabKeydown}
					aria-selected={isExternalActive}
					tabindex={rovingTabId === 'external-tab' ? 0 : -1}
					aria-haspopup={externalProjects.length > 1 ? 'menu' : undefined}
					aria-expanded={externalProjects.length > 1 ? externalMenuOpen : undefined}
					aria-label={m.topbar_external_files()}
				>
					<span class="tab-ghost" aria-hidden="true"><IconFile /></span>
					<span class="tab-reveal show">
						<span class="tab-reveal-inner">
							<span class="tab-name">{m.topbar_external_files()}</span>
						</span>
					</span>
					{#if externalProjects.length > 1}
						<span class="external-count-badge">{externalProjects.length}</span>
					{/if}
				</button>

				{#if externalMenuOpen && externalProjects.length > 1}
					<button
						type="button"
						class="order-backdrop"
						onclick={() => (externalMenuOpen = false)}
						aria-label={m.common_close()}
						tabindex="-1"
					></button>
					<div
						class="order-popover rv-lift external-popover"
						popover="manual"
						use:anchoredPopover={{ anchor: externalTabEl }}
						role="menu"
						aria-label={m.topbar_external_files()}
						tabindex="-1"
						use:trapFocus={{ onEscape: () => (externalMenuOpen = false) }}
						onkeydown={handleMenuKeydown}
					>
						{#each externalProjects as ext (ext.id)}
							{@const isActive = projectStore.activeId === ext.id}
							<div class="external-menu-row" class:active={isActive}>
								<button
									type="button"
									class="order-option external-folder-btn ui-press"
									class:active={isActive}
									role="menuitem"
									title={ext.canonicalProjectPath ?? ext.lane.workspacePath ?? ext.name}
									onclick={() => {
										projectStore.setActive(ext.id);
										externalMenuOpen = false;
									}}
								>
									<span class="external-folder-name">{ext.name}</span>
									{#if ext.lane.openFiles.length > 0}
										<span class="external-folder-count">({ext.lane.openFiles.length})</span>
									{/if}
								</button>
								<button
									type="button"
									class="external-close-btn ui-press"
									title={m.topbar_close_external_folder()}
									aria-label={m.topbar_close_external_folder()}
									onclick={(e) => {
										e.stopPropagation();
										projectStore.closeProject(ext.id);
										if (projectStore.projects.filter((p) => p.external).length <= 1) {
											externalMenuOpen = false;
										}
									}}
								>
									<IconClose />
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
			</div>
		</div>

		{#if canScrollRight}
			<button
				type="button"
				class="tab-scroll-btn right ui-press"
				onclick={() => scrollTabs(180)}
				title={m.topbar_scroll_right()}
				aria-label={m.topbar_scroll_right()}
			><IconChevronRight /></button>
		{/if}

		<div class="tabs-actions">
			<button class="tab-add ui-press" onclick={() => onNewProject?.()} title={m.topbar_action_new_project()} aria-label={m.topbar_action_new_project()}><IconPlus /></button>
			<button
				type="button"
				class="tab-add ui-press"
				onclick={handleGhostButtonClick}
				title={m.topbar_action_scratchpad()}
				aria-label={m.topbar_action_scratchpad()}
			><IconGhost /></button>

			<div class="order-control">
				<button
					type="button"
					class="tab-add ui-press"
					onclick={(event) => { event.stopPropagation(); orderMenuOpen = !orderMenuOpen; }}
					title={m.topbar_action_sort_projects()}
					aria-label={m.topbar_action_sort_projects()}
					aria-haspopup="menu"
					aria-expanded={orderMenuOpen}
				><IconChevronDown /></button>
				{#if orderMenuOpen}
					<button type="button" class="order-backdrop" onclick={() => orderMenuOpen = false} aria-label={m.topbar_sort_menu_close()} tabindex="-1"></button>
					<div class="order-popover rv-lift" role="menu" tabindex="-1" aria-label={m.topbar_sort_menu_title()} use:trapFocus={{ onEscape: () => orderMenuOpen = false }} onkeydown={handleMenuKeydown}>
						{#each PROJECT_BAR_ORDER_OPTIONS as option (option.value)}
							<button
								type="button"
								class="order-option ui-press"
								role="menuitem"
								class:active={settingsStore.projectBar.order === option.value}
								onclick={() => selectProjectOrder(option.value)}
							>{option.label}</button>
						{/each}
						<div class="popover-divider"></div>
						<button
							type="button"
							class="order-option ui-press"
							role="menuitem"
							onclick={() => { orderMenuOpen = false; onSettingsClick?.('projectBar'); }}
						>{m.topbar_all_bar_settings()}</button>
					</div>
				{/if}
			</div>
		</div>
	</div>

	<!-- Il nome del progetto attivo vive dentro la sua tessera: qui resta solo
	     l'area di trascinamento della finestra, che senza decorazioni native e'
	     l'unico modo per spostarla. -->
	<div class="drag-spacer" data-tauri-drag-region="deep"></div>

	<div class="controls">
		{#if setupIncomplete}
			<button
				class="setup-chip ui-press"
				onclick={(e) => { e.stopPropagation(); onSetupClick?.(); }}
				title={m.topbar_setup_chip_title()}
				aria-label={m.topbar_setup_chip_aria()}
			>
				<IconWarning /> Setup
			</button>
		{/if}
		<button
			class="settings-chip ui-press"
			class:warn={modelSettingsStore.attentionLevel === 'warn'}
			class:info={modelSettingsStore.attentionLevel === 'info'}
			onclick={(e) => {
				e.stopPropagation();
				if (modelSettingsStore.attentionLevel !== 'none') {
					onSettingsClick?.('models');
				} else {
					onSettingsClick?.();
				}
			}}
			oncontextmenu={(e) => {
				e.preventDefault();
				e.stopPropagation();
				contextMenu.open(e, {
					label: m.ui_settingsmodal_impostazioni_d713(),
					items: [
						{ kind: 'item', label: m.ui_settingsmodal_impostazioni_d713(), run: () => onSettingsClick?.('general'), shortcut: 'Ctrl+Alt+,' },
						{ kind: 'item', label: m.settings_nav_models(), run: () => onSettingsClick?.('models'), shortcut: 'Ctrl+Alt+M' },
						{ kind: 'item', label: m.settings_nav_doctor(), run: () => onSettingsClick?.('doctor'), shortcut: 'Ctrl+Alt+D' }
					]
				});
			}}
			title={settingsChipTitle}
			aria-label={settingsChipTitle}
		>
			<IconSettings /> {m.ui_settingsmodal_impostazioni_d713()}
			{#if modelSettingsStore.attentionLevel === 'warn'}
				<span class="settings-badge warn" aria-hidden="true">!</span>
			{:else if modelSettingsStore.attentionLevel === 'info'}
				<span class="settings-badge info" aria-hidden="true"></span>
			{/if}
		</button>

		<QuotaChip
			showProvider={settingsStore.appearance.quotaChip.showProvider}
			alwaysShowPct={settingsStore.appearance.quotaChip.alwaysShowPct}
			semanticColors={settingsStore.appearance.quotaChip.semanticColors}
			status={activeQuotaStore.info.status}
			remainingPct={activeQuotaStore.info.remainingPct}
			shortName={activeQuotaStore.info.shortName}
			hasLimits={activeQuotaStore.info.hasLimits}
			title={scheduledSummary.count > 0 ? `${activeQuotaStore.info.tooltip}\n${scheduledTip}` : activeQuotaStore.info.tooltip}
			ariaLabel={scheduledSummary.count > 0 ? `${activeQuotaStore.info.tooltip}. ${scheduledTip}` : activeQuotaStore.info.tooltip}
			scheduledCount={scheduledSummary.count}
			longWindowAlert={activeQuotaStore.info.longWindowAlert}
			onclick={(e) => { e.stopPropagation(); onUsageClick?.(e.currentTarget instanceof HTMLElement ? e.currentTarget : null); }}
		/>
		{#if IS_WINDOWS}
			<!-- Su Windows Studio disegna i tre controlli personalizzati;
			     su macOS e Linux le decorazioni sono native per evitare doppie barre. -->
			<div class="window-controls">
				<button class="win-btn" onclick={handleMinimize} title={m.topbar_win_minimize()} aria-label={m.topbar_win_minimize()}>
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M3 8h10"/>
					</svg>
				</button>
				<button class="win-btn" onclick={handleToggleMaximize} title={isMaximized ? m.topbar_win_restore() : m.topbar_win_maximize()} aria-label={isMaximized ? m.topbar_win_restore() : m.l10n_cmp_topbar_maximize_aria()}>
					{#if isMaximized}
						<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M6 3h5a2 2 0 0 1 2 2v5"/>
							<rect x="3" y="6" width="7" height="7" rx="2"/>
						</svg>
					{:else}
						<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<rect x="3" y="3" width="10" height="10" rx="2.4"/>
						</svg>
					{/if}
				</button>
				<button class="win-btn close" onclick={handleClose} title={m.topbar_win_close()} aria-label={m.topbar_win_close_app_aria()}>
					<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="m4 4 8 8m0-8-8 8"/>
					</svg>
				</button>
			</div>
		{/if}
	</div>
</header>

<!-- Prima apertura del progetto: scelta esplicita fra eredita' globale e
     personalizzazione, solo se l'assistente e' attivo (CMP-054). -->
<Dialog
	open={inheritPromptProjectId !== null}
	title={m.assistant_first_prompt_title()}
	onClose={() => void decideInheritance('later')}
	initialFocus=".assistant-inherit-default"
>
	<div class="assistant-prompt">
		<p>
			{m.assistant_first_prompt_body({
				name: inheritPromptProject?.name ?? ''
			})}
		</p>
		<p class="assistant-prompt-note">{m.assistant_first_prompt_note()}</p>
	</div>
	{#snippet footer()}
		<button
			type="button"
			class="ui-button ui-button-secondary"
			onclick={() => void decideInheritance('later')}
		>
			{m.assistant_first_prompt_later()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-secondary"
			onclick={() => void decideInheritance('customize')}
		>
			{m.assistant_first_prompt_customize()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-primary assistant-inherit-default"
			onclick={() => void decideInheritance('inherit')}
		>
			{m.assistant_first_prompt_inherit()}
		</button>
	{/snippet}
</Dialog>

<!-- Eliminazione di una bozza del Laboratorio: la conferma sta sotto la
     scheda che sparira' e l'errore resta nello stesso popover (COM-003). -->
<AnchoredConfirm
	open={draftDelete !== null}
	anchor={draftDelete?.anchor ?? null}
	title={m.lab_delete_dialog_title()}
	body={draftDeleteBody}
	confirmLabel={m.lanestrip_delete_dialog_confirm()}
	cancelLabel={m.lanestrip_delete_dialog_cancel()}
	errorTitle={m.lab_delete_failed_title()}
	tone="danger"
	onConfirm={confirmDeleteDraft}
	onCancel={() => (draftDelete = null)}
/>

{#if panel && panelProject}
	<ProjectPopover
		project={panelProject}
		anchor={panel.anchor}
		pinned={panel.pinned}
		autoHue={themeHue(panelProject)}
		onClose={() => closePanel(true)}
		onHoverChange={handlePanelHoverChange}
		{onRunTask}
		{onEditTask}
		{onNewTask}
		{canRunTask}
		{runReason}
		{onRequestCloseProject}
		onReviewLane={(lane) => onReviewLane(lane.projectId, lane)}
		{onSwitchCopy}
	/>
{/if}


<style>
	.tab-muted { margin-inline-start: 6px; --icon-size: 12px; }

	.topbar {
		height: 48px;
		background-color: var(--bg-raised);
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 0 0 var(--space-2);
		z-index: var(--z-topbar);
		user-select: none;
		position: relative;
		gap: var(--space-2);
	}

	/* macOS: `titleBarStyle: Overlay` tiene i semafori nativi sopra la barra,
	   in alto a sinistra. Senza questo spazio coprirebbero il logo. */
	.topbar.mac-chrome {
		padding-left: 78px;
	}

	.brand-section {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-right: var(--space-2);
		flex-shrink: 0;
	}

	.app-icon-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 30px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		padding: 2px 4px;
		cursor: pointer;
	}

	.app-icon-btn:hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
	}

	.app-icon-btn:active {
		background: var(--bg-active);
		border-color: var(--line-strong);
	}

	.app-icon-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.app-icon-btn.collapsed {
		opacity: 0.6;
	}

	.app-icon-btn.collapsed:hover {
		opacity: 1;
	}

	/* Il glifo e' 6:5 e pieno fino ai bordi: 18px reggono il peso del vecchio
	   pi a 26px, che aveva aria attorno. */
	.app-icon-btn :global(.brand-logo-img) {
		display: block;
		height: 18px;
		width: auto;
		color: var(--ink);
	}

	/* Al passaggio il logo lascia il posto al glifo della barra laterale:
	   stesso riquadro, nessuno spostamento di layout. */
	.brand-swap {
		position: relative;
		display: grid;
		place-items: center;
	}

	.brand-swap > :global(*) {
		grid-area: 1 / 1;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.brand-toggle-icon {
		display: flex;
		color: var(--ink);
		opacity: 0;
	}

	.app-icon-btn:hover :global(.brand-logo-img),
	.app-icon-btn:focus-visible :global(.brand-logo-img) {
		opacity: 0;
	}

	.app-icon-btn:hover .brand-toggle-icon,
	.app-icon-btn:focus-visible .brand-toggle-icon {
		opacity: 1;
	}

	.tabs-nav {
		display: flex;
		align-items: center;
		flex: 0 1 auto;
		min-width: 0;
		max-width: min(58vw, 920px);
		position: relative;
		gap: 2px;
	}

	.tabs-track {
		display: flex;
		align-items: center;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
		-ms-overflow-style: none;
		min-width: 0;
		flex: 1 1 auto;
		scroll-behavior: smooth;
	}

	.tabs-track::-webkit-scrollbar {
		display: none;
	}

	/* Le estremita' sfumate dicono che la striscia continua oltre il bordo
	   visibile: senza, le tessere sembrano tagliate. La maschera e' solo
	   visiva e non intercetta clic ne' scorrimento. */
	.tabs-track.fade-left {
		-webkit-mask-image: linear-gradient(to right, transparent 0, black 14px);
		mask-image: linear-gradient(to right, transparent 0, black 14px);
	}
	.tabs-track.fade-right {
		-webkit-mask-image: linear-gradient(to left, transparent 0, black 14px);
		mask-image: linear-gradient(to left, transparent 0, black 14px);
	}
	.tabs-track.fade-left.fade-right {
		-webkit-mask-image: linear-gradient(
			to right,
			transparent 0,
			black 14px,
			black calc(100% - 14px),
			transparent 100%
		);
		mask-image: linear-gradient(
			to right,
			transparent 0,
			black 14px,
			black calc(100% - 14px),
			transparent 100%
		);
	}

	/* Con movimento ridotto la striscia si sposta senza animazione, anche
	   quando a guidarla e' un'API di scorrimento. */
	@media (prefers-reduced-motion: reduce) {
		.tabs-track {
			scroll-behavior: auto;
		}
	}

	:global(:root[data-animations="false"]) .tabs-track {
		scroll-behavior: auto;
	}

	.tabs {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
		padding: 2px 0;
		z-index: 2;
	}

	.tabs-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
		padding-left: 2px;
	}

	.tab-scroll-btn {
		height: 26px;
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
		z-index: 2;
		padding: 0;
	}
	.tab-scroll-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.tab-scroll-btn:active {
		background: var(--bg-active);
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.tab-scroll-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.tab-container {
		position: relative;
		display: flex;
		align-items: center;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		transition: border-color var(--dur-gesture) var(--ease-out);
	}
	/* Il filetto sta sul contenitore e non sulla tessera: abbraccia insieme
	   nome e pulsante del menu, come nel prototipo. La tessera ha il suo
	   bordo trasparente e il suo `overflow: hidden`, che lo taglierebbe. */
	.tab-container.active-tab { border-color: var(--line-strong); }
	.tab-container.panel-open { border-color: var(--ink-faint); }

	/* Numero del salto Ctrl+N (TPR-042): copre il punto del progetto finche'
	   si tiene il modificatore. Pieno in `--ink` per staccarsi da tessere
	   attive, tenui e in attesa allo stesso modo. */
	.tab-jump {
		position: absolute;
		left: 2px;
		top: 50%;
		z-index: 2;
		min-width: 16px;
		height: 16px;
		padding: 0 3px;
		display: grid;
		place-items: center;
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 600;
		line-height: 1;
		color: var(--bg-raised);
		background-color: var(--ink);
		pointer-events: none;
		transform: translateY(-50%);
		animation: tab-jump-in var(--dur-fast) var(--ease-out);
	}

	@keyframes tab-jump-in {
		from { opacity: 0; }
	}
	:global(:root[data-animations="false"]) .tab-jump {
		animation: none;
	}

	.tab-container:not(.has-menu) .tab { border-radius: var(--radius-md); }

	.tab-menu {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 6px;
		border: 0;
		border-left: 1px solid var(--line);
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		flex: none;
		--icon-size: 15px;
	}
	.tab-menu:hover,
	.tab-menu[aria-expanded='true'] { background: var(--bg-hover); color: var(--ink); }
	.tab-menu:active { background: var(--bg-active); color: var(--ink); }
	.tab-menu:focus-visible { outline: 2px solid var(--brand); outline-offset: -2px; }

	/* Riordino manuale: la tessera trascinata segnala il punto di sgancio con
	   una barra sottile, mai con un'animazione che distragga. */
	.tab-container.can-reorder .tab {
		cursor: grab;
	}

	.tab-container.can-reorder .tab:active,
	.tab-container.dragging .tab {
		cursor: grabbing;
	}

	.tab-container.dragging {
		opacity: 0.45;
	}

	.tab-container.drag-over::before {
		content: '';
		position: absolute;
		top: 2px;
		bottom: 2px;
		left: -2px;
		width: 2px;
		border-radius: var(--radius-full);
		background-color: var(--line-strong);
		pointer-events: none;
		z-index: 2;
	}

	.tab-container.drag-over.drag-after::before {
		left: auto;
		right: -2px;
	}

	:global(body.is-dragging-project-tab),
	.tabs-nav.is-dragging-tab,
	.tabs-nav.is-dragging-tab * {
		user-select: none !important;
		cursor: grabbing !important;
	}
	.tab,
	.tab-add {
		height: 30px;
		border-radius: var(--radius-md);
		border: none;
		display: flex;
		align-items: center;
		justify-content: center;
		font-weight: 600;
		font-size: var(--text-sm);
		font-family: var(--font-mono);
		cursor: pointer;
		padding: 0;
	}

	/* Tessera in focus da tastiera: filetto interno sottile come quello del
	   pannello aperto. L'outline da 2px della regola globale su WebKit (macOS)
	   compare anche dopo il click, perche' il fuoco torna alla tessera da script. */
	.tab:focus-visible,
	.tab-add:focus-visible {
		outline: none;
		box-shadow: inset 0 0 0 1px var(--ink-faint);
	}
	/* La tessera non ha piu' una larghezza massima: si allarga quando il suo
	   progetto viene aperto e si stringe quando un altro prende il posto. Il
	   solo tetto e' sul nome. */
	.tab {
		padding: 0 var(--space-2);
		border-radius: var(--radius-md) 0 0 var(--radius-md);
		white-space: nowrap;
		overflow: hidden;
	}

	.tab-add {
		width: 30px;
	}

	/* Tessera: neutra sempre. Il colore del progetto vive nel punto da 8px e
	   non nel riempimento, cosi' sei progetti aperti sono sei punti e non sei
	   blocchi saturi in cima allo schermo. */
	.tab {
		background-color: transparent;
		border: 1px solid transparent;
		position: relative;
	}

	.tab:hover {
		background-color: color-mix(in srgb, var(--ink) 5%, transparent);
	}

	.tab:active {
		background-color: var(--bg-active);
	}

	/* Nessun agente aperto: la tessera si ritira. Nelle tessere non aperte il
	   punto perde la tinta e il testo scende a --ink-faint, che resta sopra
	   4.5:1. La tessera attiva conserva il colore del progetto. */
	.tab.quiet:not(.active) .tab-dot {
		background-color: var(--ink-faint);
		opacity: 0.5;
	}

	/* Una tessera aperta non e' mai spenta: il progetto che stai guardando
	   resta leggibile anche quando nessun agente e' al lavoro. */
	.tab.quiet:not(.active) .tab-code,
	.tab.quiet:not(.active) .tab-name {
		color: var(--ink-faint);
	}

	.tab.scratchpad {
		border: 1px dashed var(--line-strong);
		color: var(--ink-faint);
	}

	.tab.scratchpad:hover {
		border-color: var(--ink-faint);
		color: var(--ink);
	}

	.tab.scratchpad.active {
		border-style: solid;
		border-color: var(--ink-faint);
		color: var(--ink);
	}


	/* Tessera con il pannello aperto: l'anello dice da dove esce il pannello,
	   cosi' con piu' progetti aperti si sa sempre di chi si stanno guardando
	   le azioni. */
	.tab-container.panel-open .tab { background-color: color-mix(in srgb, var(--ink) 5%, transparent); }

	.tab-add {
		background-color: transparent;
		color: var(--ink-faint);
	}
	.tab-add:hover {
		color: var(--ink);
		background-color: var(--bg-hover);
	}

	.tab-add:active {
		color: var(--ink);
		background-color: var(--bg-active);
	}

	.order-control {
		position: relative;
		display: flex;
		align-items: center;
	}

	/* Click-catcher, non un controllo da disegnare: e' un <button> per il focus
	   e la tastiera, e senza reset lo user agent gli dipinge `ButtonFace` piu'
	   un bordo `outset`, tingendo di grigio tutta la finestra. */
	.order-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-backdrop);
		background: transparent;
		border: none;
		padding: 0;
		cursor: default;
	}

	.order-popover {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		width: 200px;
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		padding: var(--space-1);
		z-index: var(--z-overlay);
		display: flex;
		flex-direction: column;
		gap: 2px;
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
	}

	.order-option {
		display: flex;
		align-items: center;
		background: transparent;
		border: none;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-label);
		padding: 7px 8px;
		border-radius: var(--radius-md);
		cursor: pointer;
		text-align: left;
	}

	.order-option:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.order-option:active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.order-option.active {
		background: var(--bg-active);
		color: var(--ink);
		font-weight: 500;
	}

	.external-tab {
		--proj-hue: 200;
	}

	.external-tab.active,
	.external-tab.active:hover {
		background-color: var(--bg-active);
	}

	.external-count-badge {
		font-size: var(--text-xs);
		background: var(--bg-hover);
		color: var(--ink-muted);
		padding: 0 5px;
		border-radius: var(--radius-full);
		margin-left: 4px;
	}

	.external-popover {
		width: 280px;
	}

	.external-menu-row {
		display: flex;
		align-items: center;
		border-radius: var(--radius-md);
		overflow: hidden;
	}

	.external-menu-row:hover {
		background: var(--bg-hover);
	}

	.external-menu-row.active {
		background: var(--bg-active);
	}

	.external-folder-btn {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 7px 8px;
		border: none;
		background: transparent;
	}

	.external-folder-name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.external-folder-count {
		font-size: var(--text-xs);
		color: var(--ink-faint);
		flex-shrink: 0;
	}

	.external-close-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		border-radius: var(--radius-sm);
		margin-right: 4px;
	}

	.external-close-btn:hover {
		color: var(--danger);
		background: var(--bg-sunken);
	}

	.external-close-btn:active {
		color: var(--danger);
		background: var(--bg-active);
	}

	/* Progetto aperto: fondo con tinta leggera del progetto (12%) e nome rivelato.
	   Nessun riempimento saturo pesante ne' bordi/ombre di elevazione. */
	.tab.active {
		background-color: color-mix(in srgb, oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue)) 12%, transparent);
	}

	.tab.active:hover {
		background-color: color-mix(in srgb, oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue)) 18%, transparent);
	}

	.tab.active:active {
		background-color: var(--bg-active);
	}

	/* Il nome e' l'etichetta del progetto aperto: sale a --ink, mentre le
	   altre tessere (quando mostrano il nome) restano mute. */
	.tab.active .tab-name {
		color: var(--ink);
	}

	.tab.scratchpad.active {
		background-color: var(--bg-hover);
	}

	.tab.scratchpad.active:hover,
	.tab.scratchpad.active:active {
		background-color: var(--bg-active);
	}

	/* Punto di identita': 8px, sempre presente. E' l'unico posto della barra
	   dove compare la tinta del progetto piena. Quando l'agente e' al lavoro
	   in background pulsa organicamente con breathing morbido. */
	.tab-dot {
		width: 8px;
		height: 8px;
		flex: none;
		border-radius: var(--radius-full);
		background-color: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue));
		position: relative;
		z-index: 1;
		transition: background-color var(--dur-calm) var(--ease-out),
		            opacity var(--dur-calm) var(--ease-out);
	}

	/* Agente al lavoro: il punto diventa un anello con un quarto in tinta
	   del progetto che gira. Stessa forma delle corsie. Occupa 10px con
	   margine negativo, cosi' la tessera non si sposta. */
	.tab-dot.working {
		box-sizing: border-box;
		width: 10px;
		height: 10px;
		margin: -1px;
		background-color: transparent;
		border: 1.5px solid var(--line-strong);
		border-top-color: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue));
		animation: spin 0.9s linear infinite;
	}

	/* Icona del fantasma (scratchpad) o beuta (bozza libera): distanziata
	   dal punto d'identita' come il codice progetto (tab-code), cosi' il
	   segnalino al lavoro, in attenzione o finito non tocca la sagoma. */
	.tab-ghost {
		display: flex;
		align-items: center;
		position: relative;
		z-index: 1;
		transition: color var(--dur-calm) var(--ease-out);
	}

	.tab-dot + .tab-ghost {
		margin-left: var(--space-2);
	}

	.tab-code {
		margin-left: var(--space-2);
		color: var(--ink);
		position: relative;
		z-index: 1;
		transition: color var(--dur-calm) var(--ease-out);
	}

	/* Rivelazione: la larghezza automatica si anima passando da 0fr a 1fr, che
	   e' l'unico modo di farlo senza cablare un max-width. Il figlio taglia il
	   contenuto mentre la colonna si stringe. */
	.tab-reveal {
		display: grid;
		grid-template-columns: 0fr;
		opacity: 0;
		position: relative;
		z-index: 1;
		transition: grid-template-columns var(--dur-move) var(--ease-out),
		            opacity var(--dur-move) var(--ease-out);
	}

	.tab-reveal.show {
		grid-template-columns: 1fr;
		opacity: 1;
	}

	.tab-reveal-inner {
		display: flex;
		align-items: center;
		min-width: 0;
		overflow: hidden;
	}

	.tab-name {
		margin-left: var(--space-2);
		max-width: 160px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-ui);
		font-weight: 450;
		color: var(--ink-muted);
		transition: color var(--dur-calm) var(--ease-out);
	}

	.tab-queue {
		margin-left: var(--space-2);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.tab-queue.ready {
		color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--proj-hue));
	}

	.tab-queue-dot {
		margin-left: var(--space-2);
		width: 6px;
		height: 6px;
		flex: none;
		border-radius: var(--radius-sm);
		background-color: var(--ink-faint);
	}

	.tab-git-diff {
		display: flex;
		align-items: center;
		margin-left: 6px;
		position: relative;
		z-index: 1;
	}
	.tab-lanes-badge {
		--icon-size: 10px;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		margin-left: var(--space-2);
		padding: 1px 5px;
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink-muted);
		background-color: var(--bg-hover);
		border: 1px solid var(--line);
		line-height: 1;
		flex-shrink: 0;
	}

	.tab-lanes-badge :global(svg) {
		width: var(--icon-size, 10px);
		height: var(--icon-size, 10px);
		flex-shrink: 0;
	}
	.tab-lanes-badge + .tab-lanes-badge {
		margin-left: 3px;
	}

	/* Dove gira il progetto (R-MI-19): un glifo senza testo, tenue, che si
	   schiarisce sulla tessera attiva. Niente riquadro: i nomi troncati del
	   vecchio badge sono stati scartati in anteprima (F21). */
	.tab-machine {
		display: inline-flex;
		align-items: center;
		margin-left: 6px;
		color: var(--ink-faint);
		position: relative;
		z-index: 1;
		flex-shrink: 0;
		transition: color var(--dur-calm) var(--ease-out);
	}
	.tab.active .tab-machine {
		color: var(--ink-muted);
	}


	/* Stato: sul punto d'identita', mai sul perimetro della tessera. L'anello
	   attorno al punto non tocca il bordo, quindi non ha angoli da sporcare ne'
	   un filetto da raddoppiare. Si muove solo quello che chiede una risposta:
	   "sta lavorando" non chiama nessuno, "finito" e' un fatto. */
	.tab.attention .tab-dot::after,
	.tab.finished .tab-dot::after {
		content: '';
		position: absolute;
		inset: -4px;
		border-radius: var(--radius-full);
		border: 1.5px solid var(--warn);
		pointer-events: none;
	}

	.tab.attention .tab-dot::after {
		animation: breathing-amber-ring var(--dur-breathing, 1.9s) var(--ease-breathing, cubic-bezier(0.4, 0, 0.2, 1)) infinite;
		will-change: opacity;
	}

	.tab.finished .tab-dot::after {
		border-color: var(--ink-faint);
	}

	@media (prefers-reduced-motion: reduce) {
		.tab.attention .tab-dot::after {
			animation: none;
			opacity: 1;
		}
		.tab-dot.working {
			animation: none;
			transform: none;
			opacity: 1;
		}
		.tab-jump {
			animation: none;
		}
	}

	:global(:root[data-animations="false"]) .tab.attention .tab-dot::after {
		animation: none;
		opacity: 1;
	}
	:global(:root[data-animations="false"]) .tab-dot.working {
		animation: none;
		transform: none;
		opacity: 1;
	}

	/* Il divisore serve ancora al menu di ordinamento. */
	.popover-divider {
		height: 1px;
		background: var(--line);
		margin: 4px 0;
	}

	.drag-spacer {
		flex: 1 1 auto;
		min-width: var(--space-3);
		height: 100%;
	}

	.controls {
		display: flex;
		align-items: center;
		height: 100%;
		flex-shrink: 0;
		z-index: 2;
	}
	.settings-chip {
		background: transparent;
		border: 1px solid var(--line);
		color: var(--ink-muted);
		height: 28px;
		padding: 0 8px;
		font-size: var(--text-caption);
		border-radius: var(--radius-md);
		cursor: pointer;
		margin-right: var(--space-2);
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.settings-chip:hover {
		color: var(--ink);
		border-color: var(--brand);
		background: var(--bg-hover);
	}

	/* Stato di attenzione per la salute dei modelli: coerente con .setup-chip */
	.settings-chip.warn {
		border-color: var(--warn-dim);
		color: var(--warn);
	}

	.settings-chip.warn:hover {
		border-color: var(--warn);
		background: var(--bg-hover);
	}

	.settings-chip.info {
		border-color: var(--brand-dim);
		color: var(--ink);
	}

	.settings-chip.info:hover {
		border-color: var(--brand);
		background: var(--bg-hover);
	}

	.settings-chip:active,
	.settings-chip.warn:active,
	.settings-chip.info:active {
		background: var(--bg-active);
	}


	.settings-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}

	.settings-badge.warn {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--warn);
		line-height: 1;
	}

	.settings-badge.info {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--brand);
	}

	/* Il solo chip che ha diritto di usare l'ambra: dice che una cosa manca,
	   ed e' anche il solo che compare e sparisce da solo. */
	.setup-chip {
		background: transparent;
		border: 1px solid var(--warn-dim);
		color: var(--warn);
		height: 28px;
		padding: 0 8px;
		font-size: var(--text-caption);
		border-radius: var(--radius-md);
		cursor: pointer;
		margin-right: var(--space-2);
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.setup-chip:hover {
		border-color: var(--warn);
		background: var(--bg-hover);
	}

	.setup-chip:active {
		background: var(--bg-active);
	}

	.controls :global(.quota-chip) {
		/* L'allineamento riguarda la barra principale, non la chip del Companion. */
		height: 28px;
		padding: 0 8px;
		margin-right: var(--space-3);
	}

	/* Native Window Controls */
	.window-controls {
		display: flex;
		align-items: stretch;
		height: 100%;
	}

	.win-btn {
		background: transparent;
		border: none;
		color: var(--ink-muted);
		width: 44px;
		height: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}

	.win-btn:hover {
		background-color: var(--bg-hover);
		color: var(--ink);
	}

	.win-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.win-btn.close:hover {
		background-color: var(--danger);
		color: var(--on-danger);
	}

	.tab-upstream {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		margin-left: 2px;
	}

	.upstream-pill {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 600;
		padding: 1px 4px;
		border-radius: var(--radius-sm);
		line-height: 1;
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}

	.upstream-pill :global(svg) {
		width: 9px;
		height: 9px;
		flex-shrink: 0;
	}

	/* «Da scaricare» e «da caricare» non sono lo stesso stato: il primo e' un
	   invito che arriva da fuori, il secondo e' lavoro locale non ancora
	   condiviso. Stessa sagoma, peso diverso. */
	.upstream-pill.behind {
		background: color-mix(in srgb, var(--brand) 12%, transparent);
		color: var(--brand-ink);
		border: 1px solid color-mix(in srgb, var(--brand) 28%, transparent);
	}

	.upstream-pill.ahead {
		background: var(--bg-hover);
		color: var(--ink-muted);
		border: 1px solid var(--line);
	}

	.assistant-prompt {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-width: 48ch;
	}

	.assistant-prompt p {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--ink);
	}

	.assistant-prompt-note {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
</style>
