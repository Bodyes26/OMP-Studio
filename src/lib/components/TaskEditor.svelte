<script lang="ts" module>
	// Task gia' mostrato a schermo: rimontare lo stesso task (cambio di progetto e
	// ritorno) non rianima la schermata, perche' cambiare progetto e' cambiare
	// stanza (Still-Room Rule). Si azzera alla chiusura esplicita.
	let presentedTaskId: string | null = null;
</script>

<script lang="ts">
	/**
	 * Task nel composer compatto (CMP-003/004/011/019/055).
	 *
	 * - La bozza resta locale quando nasce dal composer (`seed` + task preparato
	 *   non ancora in coda): nessuna scrittura ne' allegato finche' non si salva
	 *   o avvia davvero. I task gia' in coda continuano ad autosalvare.
	 * - La frase interattiva (TaskSentence) espone avvio, ramo, modello,
	 *   ragionamento e direttive; «Opzioni» apre il pannello completo senza
	 *   modale. Gli aggiornamenti esterni entrano solo nei gruppi non sporchi.
	 * - La selezione dell'editor viene catturata alla composizione (o quando si
	 *   preme il pin in SelectionTag) e resta nel prompt del task; il dispatch
	 *   non legge piu' la selezione viva.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { runPromptHelper } from '#lib/agent/promptHelper.ts';
	import { findReferences } from '#lib/agent/referenceSyntax.ts';
	import { withMergeCleanup } from '#lib/agent/taskHomeRequest.ts';
	import { taskStore, formatTaskPrompt, type StudioTask, type StudioTaskOptions, type TaskSchedule, type TaskEditorUndo } from '#lib/stores/tasks.svelte.ts';
	import { offerTaskUndo } from './task-editor/TaskSaveNotice.svelte';
	import { trackUsage } from '#lib/usage/track.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import {
		createDirectiveSnapshot,
		compareDirectiveRevision,
		directiveDisplayName,
		directiveDisplayDescription,
		getFactoryDirective,
		type TaskDirective,
		type TaskDirectiveSnapshot
	} from '#lib/stores/taskDirectives.ts';
	import { rankFrequentTaskModelConfigurations, sameFieldValue } from '#lib/stores/taskSerialization.ts';
	import { freshGeneratedTitle } from '#lib/stores/taskTitle.ts';
	import { requestTaskTitle } from '#lib/stores/backgroundJobs.svelte.ts';
	import { modelSettingsStore, STANDARD_ROLES } from '#lib/stores/modelSettings.svelte.ts';
	import { supportedThinkingLevels, THINKING_LEVEL_ITEMS } from '#lib/stores/modelSettingsHelpers.ts';
	import type { ModelDto } from '#lib/stores/modelSettingsHelpers.ts';
	import { quotaStore, type ProviderHost } from '#lib/stores/quota.svelte.ts';
	import { providersMatch } from '#lib/quota/providers.ts';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import {
		buildAtSchedule,
		isOtherDay,
		nextOccurrence,
		parseClockTime,
		schedulePresets
	} from '#lib/quota/scheduleTarget.ts';
	import type { AgentSession } from '#lib/agent/session.svelte.ts';
	import type { AvailableCommand, ImageContent } from '#lib/agent/wire.ts';
	import { prepareImage, isImageFile } from '#lib/agent/images.ts';
	import { STUDIO_SLASH_COMMANDS, mergeCommands } from '#lib/agent/commands.ts';
	import {
		loadProjectFiles,
		rankFileCandidates,
		extractTouchedFilesFromTranscript,
		computeCaretAnchorLeft
	} from '#lib/agent/fileMention.ts';
	import { createFileBadgeElement, createCommandBadgeElement, type ComposerTrigger } from '#lib/agent/composerDoc.ts';
	import {
		SUGGEST_WIDTH,
		commandSuggestions,
		fileSuggestions,
		isSkillName,
		suggestKeyAction
	} from '#lib/agent/suggestItems.ts';
	import { rvLift } from '#lib/agent/motion.ts';
	import { resolveContextWindow } from '#lib/agent/contextReport.ts';
	import { projectStore, pathKey, type Project } from '#lib/stores/projects.svelte.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import { startTargetForProject } from '#lib/stores/startTargets.ts';
	import { taskStartPending } from '#lib/stores/taskStartPending.svelte.ts';
	import { inspection, inspectPrompt } from '#lib/agent/inspection.svelte.ts';
	import type { TaskSeed } from '#lib/agent/taskHandoff.svelte.ts';
	import {
		EDITOR_CONTEXT_MARKER,
		splitMessageAndEditorContext
	} from '#lib/editor/editorContextParsing.ts';
	import {
		appendSelectionReference,
		formatSelectionReferenceBlock,
		getActiveSelectionReference,
		subscribeSelectionContext,
		type SelectionScope
	} from '#lib/agent/selectionContext.ts';
	import ComposerEditor from '#lib/agent/components/ComposerEditor.svelte';
	import SuggestPanel, { type SuggestionItem } from '#lib/agent/components/SuggestPanel.svelte';
	import AttachmentThumb, { type ComposerAttachment } from '#lib/agent/components/AttachmentThumb.svelte';
	import SelectionTag from '#lib/agent/components/SelectionTag.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import TaskSentence from './task-editor/TaskSentence.svelte';
	import TaskOptionsPanel, {
		type SelectedModelContext,
		type FrequentTaskConfiguration,
		type DirectiveNotice
	} from './task-editor/TaskOptionsPanel.svelte';
	import { roleConfigFromSelector } from './taskRoleConfig';
	import {
		DEFAULT_TASK_OPTIONS,
		attachmentsFromImages,
		branchNameLooksValid,
		changedDraftGroups,
		copyAttachments,
		copyTaskImages,
		copyTaskOptions,
		directiveSuggestions,
		hasPersistableTaskContent,
		imageFromAttachment,
		promptWithAttachmentPaths,
		seedBranch,
		shouldApplyRoleDefault,
		syncEditorDraft,
		taskImagesFromAttachments,
		unpersistableAttachments,
		type ExternalTaskDraft
	} from './taskEditorDraft';
	import ScheduleChip from './schedule/ScheduleChip.svelte';
	import EnvironmentDialog from './machines/EnvironmentDialog.svelte';
	import { choiceMachineId, taskPinnedTo, type MachineChoice } from '#lib/agent/machineChoice.ts';
	import {
		IconArrowLeft,
		IconAttach,
		IconAt,
		IconChevronUp,
		IconClose,
		IconGitBranch,
		IconListTodo,
		IconMonitor,
		IconPlay,
		IconTrash,
		IconViewPreview
	} from '#lib/icons.ts';

	let {
		task,
		seed,
		session,
		guiHosts = [],
		onClose,
		onSaved,
		onPrepare,
		preparation,
		suspendedReply,
		parkedTitle,
		onResumeParked,
		onRunTask,
		onOpenImage,
		machines = [],
		project = null
	}: {
		task: StudioTask;
		/** Bozza proveniente dal composer (CMP-003/019): resta locale finche' non si salva/avvia. */
		seed?: TaskSeed;
		session?: AgentSession | null;
		guiHosts?: ProviderHost[];
		onClose: (saved?: boolean) => void;
		onSaved?: (task: StudioTask) => void;
		onPrepare?: (task: StudioTask) => void;
		preparation?: Snippet;
		suspendedReply?: string | null;
		parkedTitle?: string;
		onResumeParked?: () => void;
		/** `newLane`: avvio forzato in una corsia isolata, come Shift su «Avvia» nella coda. */
		onRunTask?: (taskId: string, options: { newLane: boolean }) => void;
		onOpenImage?: (data: string, mimeType: string) => void;
		/**
		 * Macchine su cui il progetto esiste (F17): il task può chiedere dove
		 * partire. Vuoto o una sola voce: nessuna scelta, la domanda non si pone.
		 */
		machines?: MachineChoice[];
		/** Progetto del task: dice dove partirebbe «Auto» (R-MI-13, F7). */
		project?: Project | null;
	} = $props();

	type RoleChoice = 'default' | 'smol' | 'plan' | 'slow' | 'custom';
	const ROLE_CHOICES: RoleChoice[] = ['default', 'smol', 'plan', 'slow', 'custom'];

	// Dopo un avvio non riuscito il task resta in coda: la bozza preparata e'
	// ormai persistita e torna ad autosalvare come qualsiasi task esistente.
	let enqueuedTask = $state(untrack(() => !!seed && !!taskStore.taskInProject(task.projectPath, task.id)));
	const isPrepared = $derived(seed !== undefined && !enqueuedTask);

	let prompt = $state('');
	let compareEnvironment = $state(false);
	let attachments = $state<ComposerAttachment[]>([]);
	let options = $state<StudioTaskOptions>({ ...DEFAULT_TASK_OPTIONS });
	let localSchedule = $state<TaskSchedule | undefined>(undefined);
	let localMachineId = $state<string | undefined>(undefined);
	let branch = $state('');
	let branchAsksNew = $state(false);
	// Blocco [Editor Context] gia' catturato (dal task salvato o dal pin): resta
	// separato dal testo visibile, cosi' l'editor non lo duplica.
	let editorContextRaw = $state<string | undefined>(undefined);
	let contextCapturedFromPin = false;
	let contextBeforePin: string | undefined;

	// Cio' che l'editor ha caricato o salvato da ultimo: il confronto dice se
	// l'utente ha cambiato davvero un gruppo, o se sono solo i valori di
	// partenza rimandati a ogni tasto (S11-Q3). Gli aggiornamenti esterni si
	// adottano solo sui gruppi non sporchi.
	let baselinePrompt = '';
	let baselineImages: ImageContent[] = [];
	let baselineOptions: StudioTaskOptions = { ...DEFAULT_TASK_OPTIONS };

	let lastTaskKey = '';
	// Una scelta esplicita di modello o ragionamento non si fa piu' toccare
	// dal default asincrono del ruolo.
	let userChoseConfiguration = false;
	let userEditedContent = false;
	let seedModelApplied = false;
	// Durante il caricamento della bozza l'editor emette input: non sono modifiche.
	let loadingDraft = false;
	// Modifiche locali di una bozza preparata non ancora in coda, e se e' gia'
	// stata chiusa/esplicita (allora il cleanup non deve toccare la bozza della chat).
	let dirty = false;
	// Le modifiche agli allegati e al testo sopravvivono al cambio di progetto.
	let contentDirty = false;
	let preparedPersisted = false;
	let closedExplicitly = false;

	let deleteArmed = $state(false);
	let deleteTimer: number | null = null;
	/** Commit del testo differito: un tasto non deve far partire sweep e salvataggi. */
	const TEXT_COMMIT_MS = 300;
	let textCommitTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingCommitTask: StudioTask | null = null;

	function cancelTextCommit(): void {
		if (textCommitTimer !== null) {
			clearTimeout(textCommitTimer);
			textCommitTimer = null;
		}
		pendingCommitTask = null;
	}

	function flushTextCommit(): boolean {
		if (pendingCommitTask === null) return false;
		const target = pendingCommitTask;
		cancelTextCommit();
		return commitExistingTask(target);
	}

	function scheduleTextCommit(): void {
		if (isPrepared) {
			markContentDirty();
			return;
		}
		pendingCommitTask = task;
		if (textCommitTimer !== null) clearTimeout(textCommitTimer);
		textCommitTimer = setTimeout(() => {
			textCommitTimer = null;
			const target = pendingCommitTask;
			pendingCommitTask = null;
			if (target) commitExistingTask(target);
		}, TEXT_COMMIT_MS);
	}
	let editorRef = $state<ComposerEditor | null>(null);
	let sentence = $state<TaskSentence | null>(null);
	let composerEl = $state<HTMLElement | null>(null);
	let fileInputEl = $state<HTMLInputElement | null>(null);
	let isDragging = $state(false);
	let activeMenu = $state<'run' | null>(null);

	let currentTrigger = $state<ComposerTrigger | null>(null);
	let suggestItems = $state<SuggestionItem[]>([]);
	let suggestIndex = $state(0);

	let previewOpen = $state(false);
	let saving = $state(false);
	let saveFailed = $state(false);
	let destroyed = false;
	let previous: TaskEditorUndo = {};
	const pendingImages = new Set<Promise<void>>();
	let previewSignature = '';

	// Letto una volta al montaggio: decide solo se questa apertura entra animata.
	const mountedTaskId = untrack(() => task.id);
	const entering = mountedTaskId !== presentedTaskId;
	presentedTaskId = mountedTaskId;

	const allCommands = $derived(mergeCommands(STUDIO_SLASH_COMMANDS, session?.availableCommands ?? []));
	const isSkill = (name: string) => isSkillName(allCommands, name);
	const attachedImages = $derived(taskImagesFromAttachments(attachments));
	// Solo cio' che il task sa conservare abilita il salvataggio: documenti
	// senza percorso non vengono conteggiati e vanno rimossi prima di salvare.
	const unsupportedAttachments = $derived(unpersistableAttachments(attachments));
	const hasContent = $derived(hasPersistableTaskContent(prompt, attachments));

	const effectiveSchedule = $derived<TaskSchedule | undefined>(
		isPrepared ? localSchedule : task.schedule
	);
	const effectiveMachineId = $derived<string | undefined>(
		isPrepared ? localMachineId : task.machineId
	);

	const selectionScope = $derived<SelectionScope>({
		cwd: task.projectPath,
		projectKey: project?.id ?? null
	});

	const storedWithoutLive = $derived(
		storedFromVisible(prompt, options.includeEditorContext !== false, editorContextRaw)
	);
	const title = $derived(
		freshGeneratedTitle({ prompt, title: task.title, titleHash: task.titleHash }) ||
		freshGeneratedTitle({ prompt: storedWithoutLive, title: task.title, titleHash: task.titleHash }) ||
		(seed?.merge && prompt.startsWith('@ref:task:') ? m.home_board_prepare_merge() : '') ||
		// Senza titolo generato la prima riga del testo dice gia' di che task si tratta.
		prompt.trim().split('\n', 1)[0].slice(0, 72) ||
		m.agent_panel_new_task_btn()
	);

	// Avvio gia' in corso per questo task (R-MI-88, TM-7): «Avvia» resta spento
	// finche' l'esito non arriva, cosi' un doppio clic non lo fa partire due volte.
	const startPending = $derived(taskStartPending.forTask(task.id));
	const activeRole = $derived<string>(options.role || 'custom');
	// Un ruolo fuori dall'elenco breve (per esempio `vision`) compare solo se e' quello scelto.
	const roleOptions = $derived(
		(ROLE_CHOICES.includes(activeRole as RoleChoice) ? ROLE_CHOICES : [...ROLE_CHOICES, activeRole])
			.map((id) => ({ value: id, label: id === 'default' ? 'Default' : id }))
	);
	const selectedModel = $derived<ModelDto | undefined>(
		modelSettingsStore.assignableCatalog.find((model) => model.selector === options.modelSelector) ??
		modelSettingsStore.catalog.find((model) => model.selector === options.modelSelector)
	);
	// «Auto» lascia decidere a omp; gli altri passi sono quelli che il modello accetta.
	const offeredThinkingLevels = $derived.by<readonly (typeof THINKING_LEVEL_ITEMS)[number]['id'][] | undefined>(() => {
		const supported = supportedThinkingLevels(selectedModel);
		return supported ? (['auto', ...supported] as const) : undefined;
	});
	const frequentModelConfigurations = $derived.by<FrequentTaskConfiguration[]>(() => {
		const ranked = rankFrequentTaskModelConfigurations(taskStore.originsFor(task.projectPath));
		return ranked.flatMap((configuration) => {
			const model = modelSettingsStore.assignableCatalog.find(
				(candidate) => candidate.selector === configuration.modelSelector
			);
			return model ? [{ ...configuration, model }] : [];
		});
	});
	const selectedModelContext = $derived.by<SelectedModelContext | null>(() => {
		if (!selectedModel) return null;
		const reports = quotaStore.reports.filter((report) =>
			providersMatch(report.provider, selectedModel.provider)
		);
		const windows = reports.flatMap((report) =>
			(report.limits ?? []).flatMap((limit) => {
				const remaining = limit.amount?.remainingFraction ??
					(limit.amount?.usedFraction === undefined ? undefined : 1 - limit.amount.usedFraction);
				if (remaining === undefined) return [];
				const resetsAt = limit.window?.resetsAt ?? limit.resetsAt;
				return [{
					label: limit.label,
					remainingPercent: Math.round(Math.max(0, Math.min(1, remaining)) * 100),
					resetsAt
				}];
			})
		);
		let detail = '';
		let detailTitle = '';
		if (reports.length > 0) {
			if (windows.length > 0) {
				const minimum = Math.min(...windows.map((window) => window.remainingPercent));
				detail = m.task_editor_quota_min({ percent: minimum });
				detailTitle = windows
					.map((window) => {
						const reset = window.resetsAt
							? ` · reset ${i18n.formatDate(window.resetsAt, { dateStyle: 'short', timeStyle: 'short' })}`
							: '';
						return `${window.label}: ${window.remainingPercent}%${reset}`;
					})
					.join(' · ');
			} else {
				detail = m.task_editor_quota_unavailable();
				detailTitle = m.task_editor_quota_unavailable_detail();
			}
		} else if (selectedModel.cost) {
			const formatCost = (value: number | undefined) =>
				i18n.formatNumber(value ?? 0, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
			detail = m.task_editor_model_cost({
				input: formatCost(selectedModel.cost.input),
				output: formatCost(selectedModel.cost.output)
			});
			detailTitle = m.ui_taskeditor_costo_api_indicativo_per_un_milione_di_7767();
		}

		const currentProjectPath = task.projectPath.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
		const currentProjectName = currentProjectPath.split('/').filter(Boolean).at(-1);
		const projects = [...new Set([...guiHosts, ...quotaStore.providerHosts]
			.filter((host) => {
				const hostProjectPath = host.project_path
					?.replaceAll('\\', '/')
					.replace(/\/+$/, '')
					.toLowerCase();
				const belongsToAnotherProject = hostProjectPath
					? hostProjectPath !== currentProjectPath
					: host.project.toLowerCase() !== currentProjectName;
				return (
					providersMatch(host.provider, selectedModel.provider) &&
					(host.model === selectedModel.id ||
						host.model === selectedModel.selector ||
						host.model.endsWith(`/${selectedModel.id}`)) &&
					belongsToAnotherProject
				);
			})
			.map((host) => host.project)
			.filter(Boolean))];

		return {
			detail,
			detailTitle,
			usage: projects.length > 0 ? m.task_editor_quota_used_elsewhere() : '',
			usageTitle: projects.length > 0 ? m.task_editor_quota_used_in({ projects: projects.join(', ') }) : ''
		};
	});

	const availableDirectives = $derived.by<(TaskDirective | TaskDirectiveSnapshot)[]>(() => {
		const catalog = settingsStore.taskDirectives;
		const snapshots = options.directives || [];
		const list: (TaskDirective | TaskDirectiveSnapshot)[] = [];
		const seenIds = new Set<string>();

		for (const cat of catalog) {
			if (!cat.hidden || snapshots.some((s) => s.id === cat.id)) {
				list.push(cat);
				seenIds.add(cat.id);
			}
		}

		for (const snap of snapshots) {
			if (!seenIds.has(snap.id)) {
				list.push(snap);
				seenIds.add(snap.id);
			}
		}

		return list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
	});

	/** Direttive attive che chiedono attenzione: versione nuova nel catalogo o rimosse. */
	const directiveNotices = $derived<DirectiveNotice[]>(
		(options.directives ?? []).flatMap((snapshot) => {
			const status = compareDirectiveRevision(snapshot, settingsStore.taskDirectives);
			if (status === 'up_to_date') return [];
			const revision = settingsStore.taskDirectives.find((d) => d.id === snapshot.id)?.revision ?? 0;
			return [{ snapshot, status, revision }];
		})
	);

	const activeFlags = $derived(
		(options.directives ?? []).map((directive) => ({
			id: directive.id,
			name: directiveDisplayName(directive)
		}))
	);

	const resetDetail = $derived(scheduleStore.resetMenuDetail({ options }));
	const presets = $derived(
		schedulePresets(scheduleStore.now).map((at) => ({
			at,
			label: m.schedule_menu_at({ time: scheduleStore.formatWhen(at, at) }),
			day: isOtherDay(at, scheduleStore.now) ? m.schedule_menu_tomorrow() : m.schedule_menu_today()
		}))
	);
	const scheduleViewTask = $derived({
		options,
		schedule: effectiveSchedule,
		resume: task.resume
	});
	const scheduleKind = $derived<'queue' | 'reset' | 'at'>(
		effectiveSchedule?.kind === 'reset' ? 'reset' : effectiveSchedule?.kind === 'at' ? 'at' : 'queue'
	);
	const scheduleLabel = $derived.by(() => {
		if (!effectiveSchedule) return m.task_sentence_in_queue();
		if (effectiveSchedule.kind === 'reset') return m.schedule_menu_reset();
		return scheduleStore.labelFor({ options, schedule: effectiveSchedule, resume: task.resume })?.text
			?? scheduleStore.formatWhen(effectiveSchedule.notBefore ?? Date.now());
	});

	const branchEntry = $derived(project ? branchStore.entryFor(project) : null);
	const branchOverview = $derived(project ? branchStore.overviewFor(project) : null);
	const branchLoading = $derived(Boolean(branchEntry?.loading));
	const branchOptions = $derived.by(() => {
		const names: string[] = [];
		const push = (name: string | null | undefined) => {
			const clean = name?.trim();
			if (clean && !names.includes(clean)) names.push(clean);
		};
		push(branchOverview?.primaryBranch ?? project?.lane.branch ?? '');
		for (const info of branchOverview?.branches ?? []) push(info.name);
		for (const remote of branchOverview?.remoteBranches ?? []) push(remote.ref);
		return names.slice(0, 60);
	});
	const defaultBranch = $derived(
		branchOverview?.primaryBranch?.trim() || project?.lane.branch?.trim() || ''
	);

	const modelName = $derived(selectedModel?.name || options.modelSelector || '');
	const modelProvider = $derived(selectedModel?.provider || options.modelSelector?.split('/')[0] || '');

	$effect(() => {
		void modelSettingsStore.ensureLoaded();
	});

	$effect(() => {
		if (project) branchStore.ensure(project);
	});

	// Il default del ruolo si applica una volta; per una bozza preparata non
	// conta come modifica dell'utente (non deve toccare la seed alla chiusura).
	$effect(() => {
		const role = options.role;
		if (!role || !shouldApplyRoleDefault(options, userChoseConfiguration)) return;
		const { model, thinking } = resolveRoleConfig(role);
		if (!model) return;
		options.modelSelector = model;
		options.thinkingLevel = thinking;
		seedModelApplied = true;
		if (!isPrepared) saveTask();
	});

	// Il modello del dettato puo' arrivare prima che il catalogo sia caricato:
	// si risolve appena i selettori sono disponibili, senza sovrascrivere una
	// scelta fatta nel frattempo.
	$effect(() => {
		if (!isPrepared || !seed?.model || seedModelApplied) return;
		const selector = resolveSeedModel(seed.model, [
			...modelSettingsStore.assignableCatalog,
			...modelSettingsStore.catalog
		]);
		if (!selector) return;
		options.modelSelector = selector;
		seedModelApplied = true;
	});

	const draftKey = () => `${task.projectPath}\u0000${task.id}`;

	function resolveSeedModel(value: string | undefined, catalog: readonly ModelDto[]): string | undefined {
		const needle = value?.trim();
		if (!needle) return undefined;
		const lower = needle.toLowerCase();
		const exact = catalog.find((model) => model.selector === needle || model.id === needle);
		if (exact) return exact.selector;
		const byName = catalog.find((model) =>
			model.name?.trim().toLowerCase() === lower ||
			model.name?.trim().toLowerCase().includes(lower) ||
			model.id.toLowerCase().includes(lower)
		);
		if (byName) return byName.selector;
		// Un selettore esplicito provider/modello resta valido anche se il
		// catalogo non e' ancora arrivato; una parola nuda aspetta il catalogo.
		return needle.includes('/') ? needle : undefined;
	}

	function resolveSeedThinking(value: string | undefined): string | undefined {
		const needle = value?.trim().toLowerCase();
		if (!needle) return undefined;
		const direct = THINKING_LEVEL_ITEMS.find((item) => item.id === needle);
		if (direct) return direct.id;
	}

	function withResearchDirective(
		current: TaskDirectiveSnapshot[] | undefined
	): TaskDirectiveSnapshot[] | undefined {
		const list = current ? [...current] : [];
		if (list.some((directive) => directive.id === 'dir_factory_research' || directive.factoryKey === 'research')) {
			return list;
		}
		const fromCatalog = settingsStore.taskDirectives.find(
			(directive) => directive.id === 'dir_factory_research' || directive.factoryKey === 'research'
		);
		const source = fromCatalog ?? getFactoryDirective('research');
		if (!source) return current;
		list.push(createDirectiveSnapshot(source));
		list.sort((a, b) => a.order - b.order);
		return list;
	}

	function withoutResearchDirective(
		current: TaskDirectiveSnapshot[] | undefined
	): TaskDirectiveSnapshot[] | undefined {
		if (!current) return undefined;
		const list = current.filter(
			(directive) => directive.id !== 'dir_factory_research' && directive.factoryKey !== 'research'
		);
		return list.length > 0 ? list : undefined;
	}

	function hasResearchDirective(): boolean {
		return Boolean(
			options.directives?.some(
				(directive) => directive.id === 'dir_factory_research' || directive.factoryKey === 'research'
			)
		);
	}

	function storedFromVisible(
		visiblePrompt: string,
		includeContext: boolean,
		rawContext: string | undefined
	): string {
		if (!includeContext || !rawContext) return visiblePrompt;
		const trimmed = visiblePrompt.trim();
		if (trimmed.includes(EDITOR_CONTEXT_MARKER)) return trimmed;
		return trimmed ? `${trimmed}\n\n${rawContext}` : rawContext;
	}

	function composeStoredPrompt(includeContext: boolean, captureLive: boolean): string {
		let body = storedFromVisible(
			promptWithAttachmentPaths(prompt, attachments),
			includeContext,
			editorContextRaw
		);
		if (includeContext && captureLive && !editorContextRaw) {
			const reference = getActiveSelectionReference(selectionScope);
			if (reference) body = appendSelectionReference(body, reference);
		}
		return body;
	}

	// Diversa dalla baseline di replica, che avanza anche a ogni autosalvataggio.
	function currentDraft() {
		return { prompt, editorContextRaw, attachments, options, branch, branchAsksNew,
			schedule: effectiveSchedule, machineId: effectiveMachineId };
	}
	let initial = $state.raw<ReturnType<typeof currentDraft> | undefined>();

	export function hasLocalChanges(): boolean {
		return !!initial && !sameFieldValue(currentDraft(), initial);
	}

	function loadDraft(editor: ComposerEditor) {
		loadingDraft = true;
		closedExplicitly = false;
		preparedPersisted = false;
		dirty = false;
		contentDirty = false;
		deleteArmed = false;
		currentTrigger = null;
		activeMenu = null;
		previewOpen = false;
		saveFailed = false;
		previous = {};
		previewSignature = '';
		contextCapturedFromPin = false;
		contextBeforePin = undefined;
		inspection.current = null;

		if (isPrepared && seed) {
			const stagedSplit = task.prompt?.includes(EDITOR_CONTEXT_MARKER)
				? splitMessageAndEditorContext(task.prompt)
				: null;
			editorContextRaw = stagedSplit?.rawContext ?? undefined;
			attachments = copyAttachments(seed.attachments);
			prompt = seed.text ?? '';

			const nextOptions = copyTaskOptions(task.options ?? DEFAULT_TASK_OPTIONS);
			const resolvedModel = resolveSeedModel(seed.model, [
				...modelSettingsStore.assignableCatalog,
				...modelSettingsStore.catalog
			]);
			if (resolvedModel) nextOptions.modelSelector = resolvedModel;
			seedModelApplied = Boolean(!seed.model || resolvedModel);
			if (seed.thinking) {
				const thinking = resolveSeedThinking(seed.thinking);
				if (thinking) nextOptions.thinkingLevel = thinking;
			}
			if (seed.research === true) nextOptions.directives = withResearchDirective(nextOptions.directives);
			else if (seed.research === false) nextOptions.directives = withoutResearchDirective(nextOptions.directives);
			options = nextOptions;
			// Il riferimento della selezione si cattura alla preparazione del
			// nuovo task: una selezione diversa al dispatch non lo cambia.
			if (!editorContextRaw && nextOptions.includeEditorContext !== false) {
				const reference = getActiveSelectionReference(selectionScope);
				const block = reference ? formatSelectionReferenceBlock(reference) : null;
				if (block) editorContextRaw = block;
			}

			const branchSeed = seedBranch(seed.branch ?? task.branch);
			branch = branchSeed.branch;
			branchAsksNew = branchSeed.asksNew;
			localSchedule = task.schedule ? { ...task.schedule } : undefined;
			localMachineId = task.machineId;
			userChoseConfiguration = Boolean(seed.model || seed.thinking);
			userEditedContent = false;
			contentDirty = Boolean(seed.edited);
			baselinePrompt = prompt;
			baselineImages = taskImagesFromAttachments(attachments);
			baselineOptions = copyTaskOptions(options);
			editor.setPlainText(prompt, isSkill);
			loadingDraft = false;
			return;
		}

		const split = splitMessageAndEditorContext(task.prompt);
		prompt = split.userMessage;
		editorContextRaw = split.rawContext ?? undefined;
		attachments = attachmentsFromImages(task.images, (index) => m.task_editor_image_name({ index: index + 1 }));
		options = copyTaskOptions(task.options);
		branch = task.branch?.trim() ?? '';
		branchAsksNew = false;
		localSchedule = task.schedule ? { ...task.schedule } : undefined;
		localMachineId = task.machineId;
		userChoseConfiguration = Boolean(options.modelSelector || options.thinkingLevel);
		seedModelApplied = true;
		userEditedContent = false;
		baselinePrompt = task.prompt;
		baselineImages = copyTaskImages(task.images);
		baselineOptions = copyTaskOptions(options);
		editor.setPlainText(prompt, isSkill);
		loadingDraft = false;
	}

	// Carica la bozza nell'editor e mette il fuoco in fondo al cambio di task.
	$effect(() => {
		const editor = editorRef;
		const key = draftKey();
		if (!editor || key === lastTaskKey) return;
		// Prima di caricare un altro task, il testo in sospeso va nel task che
		// lo conteneva: `task` e' gia' il nuovo, quindi serve il bersaglio salvato.
		flushTextCommit();
		lastTaskKey = key;
		untrack(() => {
			loadDraft(editor);
			initial = $state.snapshot(currentDraft());
		});
		void tick().then(() => editor.focusEnd());
	});

	// Un'altra copia o un comando esterno puo' aggiornare lo stesso task mentre
	// l'editor e' aperto: si adotta solo cio' che l'utente non sta modificando.
	// Le bozze preparate non sono ancora in coda: restano locali.
	$effect(() => {
		if (isPrepared) return;
		const external: ExternalTaskDraft = {
			prompt: task.prompt,
			images: task.images,
			options: task.options
		};
		const key = draftKey();
		untrack(() => syncDraftFromTask(key, external));
	});

	// Il ramo di un task esistente puo' cambiare da un'altra copia o da Branch.
	$effect(() => {
		if (isPrepared) return;
		const next = task.branch?.trim() ?? '';
		if (branch !== next) branch = next;
	});

	// Una selezione fissata col pin di SelectionTag entra nel task anche se non
	// e' una preparazione nuova; un task esistente non cattura invece la
	// selezione viva a ogni salvataggio (CMP-034/035).
	$effect(() => {
		return subscribeSelectionContext(() => {
			if (loadingDraft || options.includeEditorContext === false) return;
			const reference = getActiveSelectionReference(selectionScope);
			if (reference?.snapshot) {
				const block = formatSelectionReferenceBlock(reference);
				if (!block) return;
				if (editorContextRaw !== block) {
					if (!contextCapturedFromPin) contextBeforePin = editorContextRaw;
					editorContextRaw = block;
					contextCapturedFromPin = true;
					if (isPrepared) markDirty();
					else saveExistingTask();
				}
				return;
			}
			if (contextCapturedFromPin) {
				const previous = contextBeforePin;
				contextCapturedFromPin = false;
				contextBeforePin = undefined;
				if (editorContextRaw !== previous) {
					editorContextRaw = previous;
					if (isPrepared) markDirty();
					else saveExistingTask();
				}
			}
		});
	});

	// Anteprima aperta: segue le modifiche della bozza senza richiudersi.
	$effect(() => {
		if (!previewOpen) return;
		if (!inspection.current) {
			previewOpen = false;
			return;
		}
		const signature = JSON.stringify([
			prompt,
			editorContextRaw,
			options,
			branch,
			effectiveSchedule,
			effectiveMachineId,
			attachments.map((attachment) => [
				attachment.id,
				attachment.name,
				attachment.size,
				attachment.mimeType,
				attachment.base64?.length ?? attachment.url?.length ?? 0
			])
		]);
		if (signature === previewSignature) return;
		previewSignature = signature;
		untrack(() => refreshInspection());
	});

	function markDirty() {
		if (isPrepared) dirty = true;
	}

	function markContentDirty() {
		if (isPrepared) {
			dirty = true;
			contentDirty = true;
		}
	}

	function syncDraftFromTask(key: string, external: ExternalTaskDraft) {
		if (key !== lastTaskKey) return;
		const localStored = composeStoredPrompt(options.includeEditorContext !== false, false);
		const result = syncEditorDraft(
			{ prompt: localStored, images: attachedImages, options },
			{ prompt: baselinePrompt, images: baselineImages, options: baselineOptions },
			external,
			{ content: userEditedContent, options: userChoseConfiguration || 'options' in previous }
		);
		// Se la replica diverge dopo il salvataggio, conserva la scelta visibile
		// e confrontala col nuovo dato al prossimo input, chiusura o avvio.
		baselinePrompt = result.baseline.prompt;
		baselineImages = result.baseline.images;
		baselineOptions = result.baseline.options;
		if (result.contentAdopted) {
			const split = splitMessageAndEditorContext(result.local.prompt);
			const nextPrompt = split.userMessage;
			const promptChanged = nextPrompt !== prompt;
			editorContextRaw = split.rawContext ?? undefined;
			if (promptChanged) {
				prompt = nextPrompt;
				const editor = editorRef;
				if (editor) {
					loadingDraft = true;
					editor.setPlainText(nextPrompt, isSkill);
					loadingDraft = false;
				}
			}
			attachments = attachmentsFromImages(result.local.images, (index) =>
				m.task_editor_image_name({ index: index + 1 })
			);
		}
		if (result.optionsAdopted) {
			options = result.local.options;
		}
	}

	/**
	 * Salva una modifica di un task gia' in coda. La bozza preparata non ha
	 * ancora una riga in tasks.json: le sue modifiche restano locali.
	 */
	function saveTask(): boolean {
		if (isPrepared) {
			markDirty();
			return true;
		}
		return saveExistingTask();
	}

	function commitExistingTask(target: StudioTask): boolean {
		// L'editor rimanda anche immagini e opzioni a ogni tasto: al gruppo si
		// dice solo cio' che l'utente ha davvero cambiato, altrimenti un
		// salvataggio a vuoto batterebbe la modifica fatta altrove sullo stesso
		// lavoro (S11-Q3). Il confronto e' con l'ultimo valore caricato o
		// salvato, non con quello iniziale.
		const storedPrompt = composeStoredPrompt(options.includeEditorContext !== false, false);
		const changed = changedDraftGroups(
			{ prompt: storedPrompt, images: attachedImages, options },
			{ prompt: baselinePrompt, images: baselineImages, options: baselineOptions }
		);
		// Svuotare temporaneamente il campo non equivale a eliminare il task.
		if (!hasContent) return false;
		// Un allegato non persistibile non puo' sparire in un salvataggio
		// riuscito: si rifiuta qui, lasciando l'editor com'e'.
		if (unpersistableAttachments(attachments).length > 0) return false;
		if (!changed.content && !changed.options) return false;
		if (changed.content) {
			userEditedContent = true;
			if (!('prompt' in previous)) {
				previous.prompt = target.prompt;
				previous.images = target.images;
				previous.title = target.title;
				previous.titleHash = target.titleHash;
			}
		}
		if (changed.options && !('options' in previous)) previous.options = target.options;
		taskStore.updateTask(
			target.id,
			storedPrompt,
			changed.images ? copyTaskImages(attachedImages) : undefined,
			changed.options ? copyTaskOptions(options) : undefined,
			target.projectPath
		);
		baselinePrompt = storedPrompt;
		if (changed.images) baselineImages = copyTaskImages(attachedImages);
		if (changed.options) baselineOptions = copyTaskOptions(options);
		if (changed.content) requestTaskTitle(target.id, target.projectPath);
		return true;
	}

	function saveExistingTask(): boolean {
		if (isPrepared) {
			cancelTextCommit();
			markDirty();
			return true;
		}
		// Qualunque azione che legge il task (chiusura, avvio, opzioni) scrive
		// subito anche il testo ancora in sospeso.
		const target = pendingCommitTask ?? task;
		cancelTextCommit();
		return commitExistingTask(target);
	}

	function handleEditorInput() {
		if (loadingDraft || !editorRef) return;
		const nextPrompt = editorRef.getWireText(isSkill);
		if (nextPrompt === prompt) return;
		prompt = nextPrompt;
		if (isPrepared) markContentDirty();
		else scheduleTextCommit();
	}

	async function loadAvailableCommands() {
		if (!session || !session.client.isOpen) return;
		try {
			const res = await session.client.send({ type: 'get_available_commands' });
			if (res && typeof res === 'object' && 'commands' in res && Array.isArray((res as { commands: unknown }).commands)) {
				session.availableCommands = (res as { commands: AvailableCommand[] }).commands;
			}
		} catch {
			// Restano i comandi di Studio.
		}
	}

	// Voci della palette per il trigger corrente: file del progetto del task con
	// precedenza ai file aperti o toccati di recente, oppure comandi e skill.
	$effect(() => {
		const trigger = currentTrigger;
		if (!trigger) {
			suggestItems = [];
			suggestIndex = 0;
			return;
		}
		const query = trigger.query;
		if (trigger.kind === '/') {
			if (session && session.availableCommands.length === 0) void loadAvailableCommands();
			suggestItems = [
				...directiveSuggestions(availableDirectives, options.directives, query),
				...commandSuggestions(allCommands, query)
			];
			suggestIndex = 0;
			return;
		}
		if (!task.projectPath) {
			suggestItems = [];
			return;
		}
		void loadProjectFiles(task.projectPath, projectStore.machineOfPath(task.projectPath)).then((files) => {
			if (currentTrigger !== trigger) return;
			const key = pathKey(task.projectPath);
			const projectRow = projectStore.projects.find(
				(p) =>
					(p.canonicalProjectPath && pathKey(p.canonicalProjectPath) === key) ||
					(p.lane.workspacePath && pathKey(p.lane.workspacePath) === key)
			);
			suggestItems = fileSuggestions(
				rankFileCandidates(query, files, {
					activeFile: projectRow?.lane.activeFile,
					openFiles: projectRow?.lane.openFiles,
					touchedFiles: session?.entries ? extractTouchedFilesFromTranscript(session.entries) : undefined
				}, 8)
			);
			suggestIndex = 0;
		});
	});

	// Altezza della palette con il piede (lista massima 280 px): se sopra la riga
	// non c'e' spazio nella vista, la palette si apre sotto, come un menu ribaltato.
	const SUGGEST_MAX_HEIGHT = 330;
	const LINE_HEIGHT = 24;

	// La palette si apre sopra la riga in cui si scrive, allineata al trigger.
	const suggestAnchor = $derived.by(() => {
		if (!currentTrigger || !composerEl) return { left: 0, bottom: 0, top: undefined };
		const rect = composerEl.getBoundingClientRect();
		const viewTop = 0;
		const left = computeCaretAnchorLeft(currentTrigger.caretRect, rect, SUGGEST_WIDTH);
		if (currentTrigger.caretRect.top - viewTop < SUGGEST_MAX_HEIGHT) {
			return { left, bottom: 0, top: currentTrigger.caretRect.top - rect.top + LINE_HEIGHT + 6 };
		}
		return { left, bottom: Math.max(0, rect.bottom - currentTrigger.caretRect.top + 6), top: undefined };
	});

	function pickSuggestion(item: SuggestionItem) {
		if (!currentTrigger || !editorRef) return;
		if (item.kind === 'directive') {
			// Il comando di scelta non deve mai entrare nel prompt salvato.
			editorRef.replaceTrigger(null, currentTrigger);
			currentTrigger = null;
			toggleDirectiveById(item.value);
			return;
		}
		if (item.kind !== 'file' && item.kind !== 'cmd') return;
		const badge = item.kind === 'file'
			? createFileBadgeElement(item.item.path)
			: createCommandBadgeElement(item.command.name);
		editorRef.replaceTrigger(badge, currentTrigger);
		currentTrigger = null;
	}

	function handleEditorKeydown(e: KeyboardEvent): boolean {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return false;
		if (!currentTrigger || suggestItems.length === 0) return false;
		const action = suggestKeyAction(e, suggestItems.length, suggestIndex);
		if (action?.kind === 'move') suggestIndex = action.index;
		else if (action?.kind === 'pick') {
			const target = suggestItems[suggestIndex];
			if (target) pickSuggestion(target);
		} else if (action?.kind === 'dismiss') {
			editorRef?.dismissCurrentTrigger(currentTrigger);
			currentTrigger = null;
		}
		return action !== null;
	}

	/** Nome concreto per un «nuovo ramo» senza nome: il sentinella `new` non
	 *  entra mai in `StudioTask.branch` (contratto Branch). */
	function generatedBranchName(): string {
		const suffix =
			task.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) ||
			crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
		return `omp/task-${suffix}`;
	}

	function previewBranchName(): string {
		const explicit = branch.trim();
		if (explicit) return explicit;
		return branchAsksNew ? generatedBranchName() : '';
	}

	/** Modello e thinking configurati per un ruolo, letti dalla configurazione dei modelli. */
	function resolveRoleConfig(roleId: string): { model: string; thinking: string } {
		const rolesMap = modelSettingsStore.config?.modelRoles || modelSettingsStore.draftConfig?.modelRoles || {};
		return roleConfigFromSelector(rolesMap[roleId] || '', modelSettingsStore.knownSelectors);
	}

	function syncRoleToConfiguration(modelSelector: string, thinkingLevel: string) {
		const matchingRole = STANDARD_ROLES.find((role) => {
			const configured = resolveRoleConfig(role.id);
			return configured.model === modelSelector && configured.thinking === thinkingLevel;
		});
		options.role = matchingRole?.id ?? 'custom';
	}

	/**
	 * Macchina scelta per il task (F17). `null` toglie la scelta: parte dove
	 * l'auto-avvio è acceso (F20). Si salva subito, come le altre opzioni.
	 */
	function updateMachine(machine: MachineChoice | null) {
		const machineId = machine ? choiceMachineId(machine) : null;
		if (isPrepared) {
			localMachineId = machineId ?? undefined;
			markDirty();
			return;
		}
		// Passa dallo store: e' li' che `local` diventa l'id assoluto della
		// macchina e che il campo prende il proprio istante (S11-Q2/Q3).
		if (!('machineId' in previous)) previous.machineId = task.machineId;
		taskStore.setTaskMachine(task.id, machineId, task.projectPath);
	}

	/**
	 * Con «Auto» e piu' copie, l'utente deve sapere dove finira' il lavoro
	 * prima di avviarlo (R-MI-13, F7): la regola e' quella dell'avvio, non
	 * una seconda. Vuoto quando la domanda non si pone.
	 */
	const autoTargetHint = $derived.by(() => {
		if (!project || effectiveMachineId || machines.length <= 1) return '';
		const target = startTargetForProject(project, { ...task, machineId: effectiveMachineId });
		if (!target) return '';
		const machine = target.name ?? target.machineId;
		const base = m.task_editor_auto_target({ machine });
		if (target.unknown) return base;
		if (target.incompatible) return `${base} · ${m.queue_start_target_incompatible()}`;
		return target.offline ? `${base} · ${m.machine_indicator_offline()}` : base;
	});

	function selectRole(roleId: string) {
		options.role = roleId;
		if (roleId !== 'custom') {
			const { model, thinking } = resolveRoleConfig(roleId);
			options.modelSelector = model;
			options.thinkingLevel = thinking;
		}
		userChoseConfiguration = roleId === 'custom' || Boolean(options.modelSelector);
		seedModelApplied = true;
		saveTask();
	}

	function handleModelSelect(selector: string, _model: ModelDto) {
		userChoseConfiguration = true;
		seedModelApplied = true;
		options.modelSelector = selector;
		syncRoleToConfiguration(selector, options.thinkingLevel || 'auto');
		saveTask();
	}

	function handleThinkingChange(level: string) {
		userChoseConfiguration = true;
		options.thinkingLevel = level;
		syncRoleToConfiguration(options.modelSelector || '', level);
		saveTask();
	}

	function applyFrequentConfiguration(modelSelector: string, thinkingLevel: string) {
		userChoseConfiguration = true;
		seedModelApplied = true;
		options.modelSelector = modelSelector;
		options.thinkingLevel = thinkingLevel;
		syncRoleToConfiguration(modelSelector, thinkingLevel);
		saveTask();
	}

	function thinkingLabel(level: string): string {
		return THINKING_LEVEL_ITEMS.find((candidate) => candidate.id === level)?.label ?? level;
	}

	function toggleDirective(item: TaskDirective | TaskDirectiveSnapshot) {
		const current = [...(options.directives || [])];
		const index = current.findIndex((d) => d.id === item.id);
		if (index >= 0) {
			current.splice(index, 1);
		} else {
			const cat = settingsStore.taskDirectives.find((d) => d.id === item.id);
			current.push(createDirectiveSnapshot(cat || item));
		}
		current.sort((a, b) => a.order - b.order);
		options.directives = current.length > 0 ? current : undefined;
		saveTask();
	}

	function toggleDirectiveById(id: string) {
		const directive = availableDirectives.find((candidate) => candidate.id === id);
		if (directive) toggleDirective(directive);
		editorRef?.focus();
	}

	function upgradeDirective(directiveId: string) {
		const cat = settingsStore.taskDirectives.find((d) => d.id === directiveId);
		if (!cat) return;
		const current = [...(options.directives || [])];
		const index = current.findIndex((d) => d.id === directiveId);
		if (index < 0) return;
		current[index] = createDirectiveSnapshot(cat);
		current.sort((a, b) => a.order - b.order);
		options.directives = current;
		saveTask();
	}

	function directiveTooltip(directive: TaskDirective | TaskDirectiveSnapshot): string {
		const placement = directive.placement === 'after' ? m.task_editor_directive_after_tooltip() : '';
		return [directiveDisplayDescription(directive), placement].filter(Boolean).join(' · ');
	}

	function setIncludeEditorContext(checked: boolean) {
		options.includeEditorContext = checked;
		saveTask();
	}

	function toggleIncludeEditorContext() {
		setIncludeEditorContext(options.includeEditorContext === false);
	}

	function togglePrewalk() {
		options.prewalk = options.prewalk ? undefined : true;
		saveTask();
	}

	function setScheduleValue(next: TaskSchedule | undefined) {
		if (isPrepared) {
			localSchedule = next ? { ...next } : undefined;
			markDirty();
			return;
		}
		if (!('schedule' in previous)) previous.schedule = task.schedule;
		taskStore.setSchedule(task.id, next ? { ...next } : undefined, task.projectPath);
	}

	function chooseReset() {
		const schedule = scheduleStore.buildReset({ options }, 'user');
		if (!schedule) return;
		setScheduleValue(schedule);
	}

	function chooseAt(at: number) {
		setScheduleValue(buildAtSchedule(at, Date.now()));
	}

	function chooseCustomTime(value: string): boolean {
		const parsed = parseClockTime(value);
		if (!parsed) return false;
		chooseAt(nextOccurrence(parsed.hours, parsed.minutes, Date.now()));
		return true;
	}

	function chooseQueue() {
		setScheduleValue(undefined);
	}

	function removeSchedule() {
		setScheduleValue(undefined);
	}

	function updateBranch(next: string) {
		const clean = next.trim();
		if (clean && !branchNameLooksValid(clean)) return;
		branchAsksNew = false;
		branch = clean;
		if (isPrepared) {
			markDirty();
			return;
		}
		if (!('branch' in previous)) previous.branch = task.branch;
		taskStore.setTaskBranch(task.id, clean || null, task.projectPath);
	}

	function addFiles(files: FileList | File[]) {
		const work = addImages(files);
		pendingImages.add(work);
		void work.finally(() => pendingImages.delete(work));
	}

	async function addImages(files: FileList | File[]) {
		const added: ComposerAttachment[] = [];
		for (const file of Array.from(files)) {
			if (!isImageFile(file)) continue;
			const res = await prepareImage(file);
			if ('error' in res) continue;
			const attachment: ComposerAttachment = {
				id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
				kind: 'image',
				name: file.name,
				size: file.size,
				url: `data:${res.mimeType};base64,${res.data}`,
				mimeType: res.mimeType,
				base64: res.data,
				tokens: 1600
			};
			attachments = [...attachments, attachment];
			added.push(attachment);
		}
		if (added.length === 0) return;
		if (isPrepared) markContentDirty();
		await tick();
		for (const attachment of added) editorRef?.insertAttachment(attachment.id);
		if (!isPrepared) saveExistingTask();
	}

	function removeAttachment(id: string | number) {
		attachments = attachments.filter((attachment) => attachment.id !== id);
		if (isPrepared) markContentDirty();
		else saveExistingTask();
	}

	function openAttachment(attachment: ComposerAttachment) {
		if (attachment.kind !== 'image') return;
		const image = imageFromAttachment(attachment);
		if (image) onOpenImage?.(image.data, image.mimeType);
	}

	function handleAttachmentClick(id: string | number, _anchor: HTMLElement) {
		const attachment = attachments.find((candidate) => candidate.id === id);
		if (attachment) openAttachment(attachment);
	}

	/**
	 * Persiste la bozza preparata solo su azione esplicita (Salva o Avvia).
	 * Il task preparato non era in coda: si muta l'oggetto locale e si chiama
	 * `enqueuePreparedTask`, poi si applicano schedule/macchina con lo store.
	 */
	function enqueuePrepared(): string | null {
		if (!isPrepared) return task.id;
		if (preparedPersisted) return task.id;
		// Un documento senza percorso non sopravvive al riavvio: si rifiuta
		// prima di scrivere, lasciando intatto cio' che l'utente ha nell'editor.
		if (unpersistableAttachments(attachments).length > 0) return null;
		const storedPrompt = composeStoredPrompt(options.includeEditorContext !== false, true);
		const images = copyTaskImages(attachedImages);
		const finalOptions = copyTaskOptions(options);
		const finalBranch = previewBranchName();
		if (finalBranch && !branch.trim()) {
			branch = finalBranch;
			branchAsksNew = false;
		}
		const storedSplit = splitMessageAndEditorContext(storedPrompt);
		if (storedSplit.rawContext) editorContextRaw = storedSplit.rawContext;
		task.prompt = storedPrompt;
		task.images = images;
		task.options = finalOptions;
		if (finalBranch) task.branch = finalBranch;
		else delete task.branch;
		baselinePrompt = storedPrompt;
		baselineImages = copyTaskImages(images);
		baselineOptions = copyTaskOptions(finalOptions);
		taskStore.enqueuePreparedTask(task);
		trackUsage('task_create', { projectPath: task.projectPath });
		if (localSchedule) taskStore.setSchedule(task.id, { ...localSchedule }, task.projectPath);
		if (localMachineId) taskStore.setTaskMachine(task.id, localMachineId, task.projectPath);
		if (task.branch) taskStore.setTaskBranch(task.id, task.branch, task.projectPath);
		if (storedPrompt.trim()) requestTaskTitle(task.id, task.projectPath);
		preparedPersisted = true;
		enqueuedTask = true;
		dirty = false;
		contentDirty = false;
		seedModelApplied = true;
		return task.id;
	}

	/**
	 * Cleanup su cambio progetto mentre la bozza preparata non e' salvata:
	 * conserva testo e allegati nella seed e le altre scelte nel task locale,
	 * cosi' tornando nella stanza la bozza non riparte da zero.
	 */
	function stagePreparedLocally() {
		if (!isPrepared || preparedPersisted || !dirty) return;
		const storedPrompt = composeStoredPrompt(options.includeEditorContext !== false, true);
		const images = copyTaskImages(attachedImages);
		const finalOptions = copyTaskOptions(options);
		const finalBranch = branch.trim();
		task.prompt = storedPrompt;
		task.images = images;
		task.options = finalOptions;
		if (finalBranch) task.branch = finalBranch;
		else delete task.branch;
		if (localSchedule) task.schedule = { ...localSchedule };
		else delete task.schedule;
		if (localMachineId) task.machineId = localMachineId;
		else delete task.machineId;
		if (seed) {
			seed.text = prompt;
			seed.attachments = copyAttachments(attachments);
			if (options.modelSelector) seed.model = options.modelSelector;
			else delete seed.model;
			if (options.thinkingLevel) seed.thinking = options.thinkingLevel;
			else delete seed.thinking;
			seed.research = hasResearchDirective();
			if (finalBranch) seed.branch = finalBranch;
			else if (branchAsksNew) seed.branch = 'new';
			else delete seed.branch;
			if (contentDirty) seed.edited = true;
		}
	}

	function refreshInspection() {
		const includeContext = options.includeEditorContext !== false;
		const storedPrompt = composeStoredPrompt(includeContext, isPrepared);
		const previewTask: StudioTask = {
			...task,
			prompt: storedPrompt,
			images: attachedImages,
			options,
			schedule: effectiveSchedule,
			machineId: effectiveMachineId,
			branch: branch.trim() || undefined
		};
		const preparedPrompt = formatTaskPrompt(previewTask, task.projectPath);
		const details = buildInspectionDetails(storedPrompt);
		const estimatedTokens =
			storedPrompt.trim() || attachments.length > 0
				? Math.ceil(storedPrompt.trim().length / 4) +
					attachments.reduce((sum, attachment) => sum + (Number.isFinite(attachment.tokens) ? Math.max(0, attachment.tokens) : 0), 0)
				: undefined;
		const contextWindow =
			selectedModel?.contextWindow || session?.contextUsage?.contextWindow
				? resolveContextWindow(session?.contextUsage, selectedModel?.contextWindow)
				: undefined;
		inspectPrompt({
			original: prompt,
			prepared: preparedPrompt,
			attachments: copyAttachments(attachments),
			details,
			estimatedTokens,
			context: contextWindow
		});
	}

	function buildInspectionDetails(storedPrompt: string): string[] {
		const lines: string[] = [];
		const directiveNames = (options.directives ?? []).map((directive) => directiveDisplayName(directive));
		if (directiveNames.length > 0) {
			lines.push(m.task_inspect_directives({ names: directiveNames.join(', ') }));
		}
		if (options.includeEditorContext === false) {
			lines.push(m.task_inspect_selection_excluded());
		} else {
			const split = splitMessageAndEditorContext(storedPrompt);
			const references = split.context?.references ?? (split.context?.selection ? [split.context.selection] : []);
			if (references.length === 0) {
				lines.push(m.task_inspect_selection_none());
			} else {
				for (const reference of references) {
					const snapshot = reference.kind === 'snapshot' || Boolean(reference.text);
					lines.push(
						m.task_inspect_selection({
							reference: `${reference.file} · ${reference.lineRange}`,
							mode: snapshot ? m.task_inspect_selection_snapshot() : m.task_inspect_selection_dynamic()
						})
					);
				}
			}
		}
		lines.push(m.task_inspect_role({ role: activeRole }));
		if (selectedModel || options.modelSelector) {
			lines.push(m.task_inspect_model({ model: selectedModel?.name || options.modelSelector || '' }));
		}
		lines.push(m.task_inspect_thinking({ level: thinkingLabel(options.thinkingLevel || 'auto') }));
		lines.push(m.task_inspect_schedule({ when: scheduleLabel }));
		const plannedBranch = previewBranchName();
		if (plannedBranch) {
			lines.push(m.task_inspect_branch({ branch: plannedBranch }));
		} else {
			lines.push(m.task_inspect_branch_default());
		}
		if (effectiveMachineId) {
			const machine = machines.find((candidate) => taskPinnedTo(effectiveMachineId, candidate));
			lines.push(m.task_inspect_machine({ machine: machine?.name ?? effectiveMachineId }));
		}
		if (options.prewalk) lines.push(m.task_inspect_prewalk());
		return lines;
	}

	function showPreview() {
		previewSignature = '';
		previewOpen = true;
		refreshInspection();
	}

	function openPreview() {
		if (previewOpen && inspection.current) {
			inspection.current = null;
			previewOpen = false;
			return;
		}
		showPreview();
	}

	let merging = $state<AbortController | null>(null);
	let mergeError = $state('');
	let merged = $state(false);
	const merge = $derived(seed?.merge);
	const cleanupOn = $derived(!!merge && prompt.includes(merge.cleanup));

	function setCleanup(on: boolean) {
		if (!merge || !editorRef || merging) return;
		const next = withMergeCleanup(prompt, merge.cleanup, on);
		editorRef.setPlainText(next, isSkill);
		prompt = next;
		markContentDirty();
	}
	const savedSources = $derived.by(() => {
		if (isPrepared || !task.prompt.includes('@ref:task:')) return [];
		const ids = new Set(findReferences(task.prompt)
			.filter(ref => ref.kind === 'task' && ref.locator !== task.id)
			.map(ref => ref.locator));
		return Array.from(ids, id => taskStore.taskInProject(task.projectPath, id))
			.filter((source): source is StudioTask => !!source);
	});

	async function consolidate() {
		if (!merge || merging || !editorRef || !session) return;
		const input = prompt;
		// La riga di pulizia resta fuori dalla riscrittura: il modello potrebbe
		// parafrasarla o perderla, e l'interruttore non la riconoscerebbe piu'.
		const keepCleanup = input.includes(merge.cleanup);
		const controller = new AbortController();
		merging = controller;
		mergeError = '';
		try {
			const rewritten = await runPromptHelper({
				kind: 'merge', model: merge.model, fallback: '', level: 'B',
				text: withMergeCleanup(input, merge.cleanup, false),
				signal: controller.signal, machineId: session.machineId ?? 'local'
			});
			if (controller.signal.aborted || !editorRef || !merge) return;
			if (input !== prompt) {
				mergeError = m.cmp_changed();
				return;
			}
			const refs = new Set(findReferences(rewritten).filter(ref => ref.kind === 'task').map(ref => ref.locator));
			if (!rewritten.trim() || merge.sources.some(source => !refs.has(source.id))) {
				mergeError = m.home_sources_changed();
				return;
			}
			const result = withMergeCleanup(rewritten, merge.cleanup, keepCleanup);
			editorRef.setPlainText(result, isSkill);
			prompt = result;
			markContentDirty();
			merged = true;
		} catch (error) {
			if (!controller.signal.aborted) mergeError = String(error);
		} finally {
			merging = null;
		}
	}

	type SaveIntent = 'close' | 'resume' | 'prepare' | 'run' | 'lane';

	export function saveAndClose(): Promise<boolean> {
		return finish('close');
	}

	export async function prepareNow(): Promise<void> {
		if (onPrepare) await finish('prepare');
	}

	export async function applyPrepared(text: string, directives: TaskDirectiveSnapshot[]): Promise<boolean> {
		if (saving || !editorRef || !text.trim()) return false;
		const split = splitMessageAndEditorContext(text);
		prompt = split.rawContext ? split.userMessage : text;
		if (split.rawContext) editorContextRaw = split.rawContext;
		options.directives = directives.length ? directives.map((directive) => ({ ...directive })) : undefined;
		editorRef.setPlainText(prompt, isSkill);
		markContentDirty();
		return saveAndClose();
	}

	async function finish(intent: SaveIntent): Promise<boolean> {
		const run = intent === 'run' || intent === 'lane';
		if (saving || destroyed || unsupportedAttachments.length || (run && (!onRunTask || startPending))) return false;
		if (merging) {
			if (run || intent === 'prepare') return false;
			merging.abort();
		}
		activeMenu = null;
		saving = true;
		saveFailed = false;
		const key = draftKey();
		try {
			if (pendingImages.size) await Promise.all(pendingImages);
			if (destroyed || key !== draftKey()) return false;
			if (!hasContent) {
				if (run || intent === 'prepare') return false;
				cancelTextCommit();
			} else {
				if (isPrepared) {
					if (!enqueuePrepared()) return false;
				} else saveExistingTask();
				const persisted = await taskStore.saveProjectImmediate(task.projectPath);
				if (destroyed || key !== draftKey()) return false;
				const saved = taskStore.taskInProject(task.projectPath, task.id);
				if (!persisted || !saved || saved.status !== 'queued') {
					saveFailed = true;
					return false;
				}
				if (intent === 'prepare') {
					initial = $state.snapshot(currentDraft());
					onPrepare?.(saved);
					return true;
				}
				if (!run) offerTaskUndo(saved, seed ? null : previous);
				onSaved?.(saved);
			}
			closedExplicitly = true;
			presentedTaskId = null;
			if (run) onRunTask?.(task.id, { newLane: intent === 'lane' });
			else if (intent === 'resume') onResumeParked?.();
			else onClose(hasContent);
			return true;
		} finally {
			saving = false;
			if (saveFailed) void tick().then(() => editorRef?.focus());
		}
	}

	// Esc chiude solo se la tastiera e' dentro l'editor e nessuna palette o menu
	// e' aperto: palette e popover consumano Esc per primi.
	function handleRootKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat) return;
		e.preventDefault();
		e.stopPropagation();
		if (currentTrigger && suggestItems.length > 0) {
			editorRef?.dismissCurrentTrigger(currentTrigger);
			currentTrigger = null;
			return;
		}
		if (activeMenu) {
			activeMenu = null;
			return;
		}
		if (sentence?.dismissMenu()) return;
		if (previewOpen && inspection.current) {
			inspection.current = null;
			previewOpen = false;
			return;
		}
		void saveAndClose();
	}

	function requestDelete() {
		if (deleteArmed) {
			window.clearTimeout(deleteTimer ?? undefined);
			deleteTimer = null;
			presentedTaskId = null;
			cancelTextCommit();
			if (isPrepared) {
				closedExplicitly = true;
				presentedTaskId = null;
				dirty = false;
				contentDirty = false;
				onClose(false);
				return;
			}
			taskStore.deleteTask(task.id, task.projectPath);
			onClose(false);
			return;
		}
		deleteArmed = true;
		window.clearTimeout(deleteTimer ?? undefined);
		deleteTimer = window.setTimeout(() => (deleteArmed = false), 4000);
	}

	onMount(() => {
		// Il testo in sospeso non deve perdersi uscendo o chiudendo l'editor.
		const flush = () => {
			if (pendingCommitTask) flushTextCommit();
		};
		// Anche l'uscita da menu/tray che non passa da onCloseRequested deve
		// scrivere il testo in sospeso prima di `persistWorkBeforeQuit`.
		const unregisterFlush = taskStore.registerEditorDraftFlush(() => {
			// L'uscita confermata chiude anche l'editor. La semplice richiesta
			// di chiusura della finestra puo' invece finire nel tray.
			if (!closedExplicitly && isPrepared && hasContent) enqueuePrepared();
			else flush();
		});
		window.addEventListener('beforeunload', flush);
		window.addEventListener('pagehide', flush);
		let unlistenClose: (() => void) | undefined;
		if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
			void getCurrentWindow().onCloseRequested((event) => {
				// Il wrapper Tauri chiude se nessun ascoltatore previene: la
				// chiusura la decide il guscio, qui si salva e basta.
				event.preventDefault();
				flush();
			}).then((off) => {
				unlistenClose = off;
			}).catch(() => {});
		}
		return () => {
			unregisterFlush();
			window.removeEventListener('beforeunload', flush);
			window.removeEventListener('pagehide', flush);
			unlistenClose?.();
		};
	});

	onDestroy(() => {
		destroyed = true;
		window.clearTimeout(deleteTimer ?? undefined);
		merging?.abort();
		if (!isPrepared && pendingCommitTask) flushTextCommit();
		if (isPrepared && !preparedPersisted && dirty && !closedExplicitly) {
			stagePreparedLocally();
		}
	});
</script>

{#if compareEnvironment}
	<EnvironmentDialog
		{machines}
		{prompt}
		current={effectiveMachineId || (project && startTargetForProject(project, { machineId: effectiveMachineId })?.machineId) || machines[0]?.id || 'local'}
		onClose={() => (compareEnvironment = false)}
	/>
{/if}

{#if parkedTitle}
	<button type="button" class="suspended-reply" onclick={() => finish('resume')}>
		<IconArrowLeft aria-hidden="true" />
		<span>{m.home_parked({ text: parkedTitle })}</span>
	</button>
{:else if suspendedReply}
	<button type="button" class="suspended-reply" title={m.task_editor_return_to_chat()}
		aria-label={`${m.task_editor_return_to_chat()}: ${suspendedReply}`} onclick={saveAndClose}>
		<IconArrowLeft aria-hidden="true" />
		<span>{suspendedReply}</span>
	</button>
{/if}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	class="task-editor"
	inert={saving}
	aria-busy={saving}
	aria-label={m.task_editor_region_aria()}
	onkeydown={handleRootKeydown}
	onfocusout={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) flushTextCommit();
	}}
	in:rvLift={{ duration: entering ? undefined : 0 }}
>
	<header class="task-head">
		<div class="task-head-main">
			<span class="task-mark" aria-hidden="true"><IconListTodo /></span>
			<h2 class="task-title" title={title}>{title}</h2>
			<span class="task-state">
				{saving ? m.task_editor_saving() : saveFailed ? m.task_editor_unsaved()
					: isPrepared ? m.task_editor_state_new() : m.task_editor_state_saved()}
			</span>
		</div>
		<div class="head-actions">
			<button type="button" class="header-icon-btn" title={m.env_title()} aria-label={m.env_title()}
				onclick={() => (compareEnvironment = true)}>
				<IconMonitor />
			</button>
			<button
				type="button"
				class="head-return"
				aria-label={m.task_editor_return_to_chat()}
				title={m.task_editor_return_to_chat()}
				onclick={saveAndClose}
			>
				<IconArrowLeft />
				<span class="head-return-label">{m.task_editor_return_to_chat()}</span>
			</button>
			<button
				type="button"
				class="delete-btn"
				class:armed={deleteArmed}
				aria-label={deleteArmed ? m.ui_taskeditor_conferma_eliminazione_task_43a9() : m.ui_taskeditor_elimina_task_f0ee()}
				title={deleteArmed ? undefined : m.ui_taskeditor_elimina_questo_task_867e()}
				onclick={requestDelete}
			>
				<span class="delete-icon"><IconTrash /></span>
				<span class="delete-confirm-text">{m.ui_taskeditor_conferma_eliminazione_task_43a9()}</span>
				{#if deleteArmed}
					<span class="delete-progress" aria-hidden="true"></span>
				{/if}
			</button>
			<button
				type="button"
				class="header-icon-btn"
				aria-label={m.task_editor_close_aria()}
				title={m.task_editor_close_aria()}
				onclick={saveAndClose}
			>
				<IconClose />
			</button>
		</div>
	</header>

	{#if merge && !enqueuedTask}
		<div class="task-merge">
			<details>
				<summary>{m.home_originals({count: merge.sources.length})}</summary>
				{#each merge.sources as source (source.id)}
					<p>{source.text}</p>
				{/each}
			</details>
			<div class="merge-controls">
				<span>{m.home_merge_scope()}</span>
				{#if merging}
					<button type="button" class="ui-button" onclick={() => merging?.abort()}>{m.common_cancel()}</button>
				{:else if !merged}
					<button type="button" class="ui-button" onclick={consolidate} disabled={!hasContent}>
						{m.home_merge_do({model:merge.model})}
					</button>
				{/if}
			</div>
			<div class="merge-cleanup">
				<Switch
					checked={cleanupOn}
					disabled={!!merging}
					label={m.home_merge_cleanup()}
					onChange={setCleanup}
				/>
			</div>
			{#if mergeError}<span role="alert">{mergeError}</span>{/if}
		</div>
	{:else if savedSources.length}
		<div class="task-merge">
			<details>
				<summary>{m.home_originals({count:savedSources.length})}</summary>
				{#each savedSources as source (source.id)}
					<p>{splitMessageAndEditorContext(source.prompt).userMessage}</p>
				{/each}
			</details>
		</div>
	{/if}

	{@render preparation?.()}
	{#if saveFailed}
		<p class="attachments-warning" role="alert">{m.task_editor_save_error()}</p>
	{/if}

	<div
		class="task-composer"
		role="group"
		aria-label={m.task_editor_prompt_area_aria()}
		ondragover={(e) => {
			if (e.dataTransfer?.types.includes('Files')) {
				e.preventDefault();
				isDragging = true;
			}
		}}
		ondragleave={(e) => {
			if (e.currentTarget.contains(e.relatedTarget as Node)) return;
			isDragging = false;
		}}
		ondrop={(e) => {
			if (e.dataTransfer?.files.length) {
				e.preventDefault();
				isDragging = false;
				void addFiles(e.dataTransfer.files);
			}
		}}
	>
		{#if currentTrigger && suggestItems.length > 0}
			<SuggestPanel
				kind={currentTrigger.kind}
				query={currentTrigger.query}
				items={suggestItems}
				selectedIndex={suggestIndex}
				left={suggestAnchor.left}
				bottom={suggestAnchor.bottom}
				top={suggestAnchor.top}
				onPick={pickSuggestion}
				onHover={(index) => (suggestIndex = index)}
			/>
		{/if}

		<div class="composer-shell" class:dragging={isDragging} bind:this={composerEl}>
			{#if attachments.length > 0}
				<div class="attachments-row" role="list" aria-label={m.task_editor_images_aria()}>
					{#each attachments as attachment (attachment.id)}
						<div role="listitem">
							<AttachmentThumb
								attachment={attachment}
								onOpen={() => openAttachment(attachment)}
								onRemove={() => removeAttachment(attachment.id)}
							/>
						</div>
					{/each}
				</div>
			{/if}
			{#if unsupportedAttachments.length > 0}
				<p class="attachments-warning" role="alert">
					{m.task_editor_attachments_unsupported({
						names: unsupportedAttachments.map((attachment) => attachment.name).join(', ')
					})}
				</p>
			{/if}

			{#if options.includeEditorContext !== false}
				<SelectionTag session={selectionScope} />
			{/if}

			<ComposerEditor
				bind:this={editorRef}
				attachments={attachments}
				onAttachmentClick={handleAttachmentClick}
				onMissingImage={() => fileInputEl?.click()}
				placeholder={m.task_editor_prompt_placeholder()}
				ariaLabel={m.task_editor_prompt_label()}
				submitWithModifier
				onSend={() => saveAndClose()}
				onFilesPaste={(files) => void addFiles(files)}
				onTriggerChange={(trigger) => (currentTrigger = trigger)}
				onKeydownFilter={handleEditorKeydown}
				onInput={handleEditorInput}
			/>

			<TaskSentence
				bind:this={sentence}
				{scheduleKind}
				{scheduleLabel}
				{resetDetail}
				{presets}
				hasSchedule={Boolean(effectiveSchedule)}
				onScheduleQueue={chooseQueue}
				onScheduleReset={chooseReset}
				onScheduleAt={chooseAt}
				onScheduleCustom={chooseCustomTime}
				onScheduleRemove={removeSchedule}
				{branch}
				{defaultBranch}
				asksNewBranch={branchAsksNew}
				{branchOptions}
				{branchLoading}
				onBranchChange={updateBranch}
				catalog={modelSettingsStore.assignableCatalog}
				modelSelector={options.modelSelector || ''}
				{modelName}
				{modelProvider}
				onModelSelect={handleModelSelect}
				thinking={options.thinkingLevel || 'auto'}
				thinkingLabel={thinkingLabel(options.thinkingLevel || 'auto')}
				thinkingLevels={offeredThinkingLevels}
				onThinkingChange={handleThinkingChange}
				activeFlags={activeFlags}
				onToggleDirective={toggleDirectiveById}
			>
				{#snippet optionsPanel()}
					<TaskOptionsPanel
						{options}
						{activeRole}
						{roleOptions}
						onRoleChange={selectRole}
						{machines}
						machineId={effectiveMachineId}
						{autoTargetHint}
						onMachineSelect={updateMachine}
						{selectedModelContext}
						frequentConfigurations={frequentModelConfigurations}
						{thinkingLabel}
						onApplyFrequent={applyFrequentConfiguration}
						{availableDirectives}
						{directiveNotices}
						{directiveTooltip}
						onToggleDirective={toggleDirective}
						onUpgradeDirective={upgradeDirective}
						onManageDirectives={() => settingsStore.openSection('tasks')}
						onTogglePrewalk={togglePrewalk}
						onToggleIncludeEditorContext={toggleIncludeEditorContext}
					/>
				{/snippet}
			</TaskSentence>

			<div class="composer-toolbar">
				<div class="toolbar-left">
					<Tooltip text={m.task_editor_attach_image_title()} placement="top" offset={6}>
						<button
							type="button"
							class="composer-icon-btn"
							aria-label={m.task_editor_attach_image_title()}
							onclick={() => fileInputEl?.click()}
						>
							<IconAttach />
						</button>
					</Tooltip>
					<Tooltip text={m.chat_v2_composer_mention_title()} placement="top" offset={6}>
						<button
							type="button"
							class="composer-icon-btn"
							aria-label={m.chat_v2_composer_mention_title()}
							onclick={() => editorRef?.insertTrigger('@')}
						>
							<IconAt />
						</button>
					</Tooltip>
					{#if effectiveSchedule}
						<span class="schedule-chip-slot"><ScheduleChip task={scheduleViewTask} /></span>
					{/if}
				</div>

				<div class="toolbar-right">
					<Tooltip text={m.task_editor_preview_aria()} placement="top" offset={6}>
						<button
							type="button"
							class="composer-icon-btn"
							class:active={previewOpen}
							aria-label={m.task_editor_preview_aria()}
							aria-pressed={previewOpen}
							onclick={openPreview}
						>
							<IconViewPreview />
						</button>
					</Tooltip>

					<div class="save-split">
						<button
							type="button"
							class="ui-button save-main"
							disabled={!!merging || !hasContent}
							onclick={saveAndClose}
							aria-label={m.task_editor_save_close_aria()}
						>
							{isPrepared ? m.task_editor_save_task_btn() : m.task_editor_save_changes_btn()}
							<kbd>Ctrl+↵</kbd>
						</button>
						<MenuButton
							open={activeMenu === 'run'}
							title={m.task_editor_run_menu_title()}
							hasPopup="menu"
							align="right"
							width="min(280px, calc(100vw - 16px))"
							className="save-split-trigger"
							onToggle={() => (activeMenu = activeMenu === 'run' ? null : 'run')}
							onClose={() => (activeMenu = null)}
						>
							{#snippet trigger()}
								<span class="split-chevron"><IconChevronUp /></span>
							{/snippet}
							{#snippet children()}
								<div class="run-menu">
									{#if onRunTask}
										<button
											type="button"
											role="menuitem"
											class="run-option"
											disabled={!!merging || !hasContent || startPending !== null}
											onclick={() => finish('run')}
										>
											<span class="run-icon"><IconPlay /></span>
											<span class="run-title">{m.task_editor_run_now_btn()}</span>
										</button>
										<button
											type="button"
											role="menuitem"
											class="run-option"
											disabled={!!merging || !hasContent || startPending !== null}
											onclick={() => finish('lane')}
										>
											<span class="run-icon"><IconGitBranch /></span>
											<span class="run-title">{m.task_editor_run_new_lane_btn()}</span>
										</button>
									{/if}
								</div>
							{/snippet}
						</MenuButton>
					</div>
				</div>
			</div>

			{#if isDragging}
				<div class="composer-drop-overlay" aria-hidden="true">
					<IconAttach />
					<span>{m.chat_v2_composer_drop_overlay()}</span>
				</div>
			{/if}
		</div>

		<input
			bind:this={fileInputEl}
			type="file"
			accept="image/*"
			multiple
			hidden
			onchange={(e) => {
				if (e.currentTarget.files?.length) void addFiles(e.currentTarget.files);
				e.currentTarget.value = '';
			}}
		/>
	</div>
</section>

<style>
	.task-merge {
		padding: var(--space-3);
		font-size: var(--text-label);
		color: var(--ink-muted);
		border-bottom: 1px solid var(--line);
		overflow-wrap: anywhere;
	}
	.task-merge summary {cursor:pointer;color:var(--ink)}
	.task-merge details[open] {max-height:24vh;overflow-y:auto}
	.task-merge p {white-space:pre-wrap}
	.merge-controls {display:flex;align-items:center;gap:var(--space-2);margin-top:var(--space-2);flex-wrap:wrap}
	.merge-controls span {flex:1 1 200px}
	.merge-controls button {max-width:100%;white-space:normal;height:auto;color:var(--brand-ink)}
	.merge-cleanup {margin-top:var(--space-2)}
	.suspended-reply {
		flex: none;
		align-self: flex-end;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-3);
		max-width: 76%;
		border: 1px solid var(--line);
		border-radius: var(--radius-xl);
		padding: 9px 14px;
		box-shadow: var(--shadow-dock);
		color: var(--ink-muted);
		background: var(--bg-raised);
		font-size: var(--text-label);
		cursor: pointer;
	}
	.suspended-reply span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.suspended-reply:hover, .suspended-reply:focus-visible { color: var(--ink); border-color: var(--brand); }
	/* Overlay compatto sopra la chat: stessa sagoma del composer, non una
	   schermata separata (CMP-003). La superficie resta nel flusso del
	   `.task-overlay` che la ancora in basso. */
	.task-editor {
		display: flex;
		flex-direction: column;
		width: min(760px, calc(100% - 24px));
		max-height: 100%;
		min-height: 0;
		min-width: 0;
		margin: 0 auto 12px;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		box-shadow: var(--shadow-overlay);
		overflow: visible;
		font-family: var(--font-ui);
	}

	.task-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 36px;
		padding: 3px 6px 3px 12px;
		border-bottom: 1px solid var(--line);
		border-radius: var(--radius-2xl) var(--radius-2xl) 0 0;
		background: var(--bg-base);
	}

	.task-head-main {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		flex: 1;
	}

	.task-mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		flex: none;
		border-radius: var(--radius-sm);
		background: var(--tint);
		color: var(--brand-ink);
		--icon-size: 12px;
	}

	.task-title {
		margin: 0;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-label);
		font-weight: 550;
		color: var(--ink);
	}

	.task-state {
		flex: none;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.head-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		flex: none;
	}

	.head-return,
	.header-icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		height: 28px;
		min-width: 28px;
		padding: 0 7px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 14px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.header-icon-btn {
		padding: 0;
	}

	.head-return:hover,
	.header-icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.head-return {
		white-space: nowrap;
	}

	.delete-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 28px;
		width: 28px;
		max-width: 28px;
		padding: 0;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 14px;
		overflow: hidden;
		white-space: nowrap;
		transition:
			max-width var(--dur-slow) var(--ease-out-expo),
			width var(--dur-slow) var(--ease-out-expo),
			padding var(--dur-slow) var(--ease-out-expo),
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.delete-btn:hover:not(.armed) {
		background: color-mix(in oklab, var(--danger) 12%, transparent);
		color: var(--danger);
	}

	.delete-btn.armed {
		width: auto;
		max-width: 260px;
		padding: 0 10px 0 8px;
		gap: 6px;
		background: var(--danger);
		color: var(--on-danger);
	}

	.delete-icon {
		display: grid;
		place-items: center;
		width: 14px;
		height: 14px;
		flex-shrink: 0;
	}

	.delete-btn.armed .delete-icon {
		color: var(--on-danger);
	}

	.delete-confirm-text {
		display: inline-block;
		max-width: 0;
		overflow: hidden;
		opacity: 0;
		color: var(--on-danger);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 600;
		white-space: nowrap;
		transition:
			max-width var(--dur-slow) var(--ease-out-expo),
			opacity var(--dur-base) var(--ease-out);
	}

	.delete-btn.armed .delete-confirm-text {
		max-width: 220px;
		opacity: 1;
	}

	.delete-progress {
		position: absolute;
		left: 0;
		bottom: 0;
		width: 100%;
		height: 2px;
		background: color-mix(in oklch, var(--on-danger) 65%, transparent);
		transform-origin: left;
		animation: delete-countdown 4000ms linear forwards;
	}

	@keyframes delete-countdown {
		from {
			transform: scaleX(1);
		}
		to {
			transform: scaleX(0);
		}
	}

	.task-composer {
		position: relative;
		--editor-min-height: 76px;
		--editor-max-height: 70vh;
		display: flex;
		flex-direction: column;
		min-height: 0;
		padding: 8px 8px 4px;
	}

	.task-composer .composer-shell {
		display: flex;
		flex-direction: column;
		min-height: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-xl);
		background: var(--bg-sunken);
		box-shadow: none;
		overflow: visible;
	}

	.task-composer :global(.composer-editor-wrapper) {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.attachments-row {
		max-height: 16vh;
		overflow: auto;
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: 10px 12px 2px;
	}

	.attachments-warning {
		margin: 0;
		padding: 0 12px;
		color: var(--danger);
		font-size: var(--text-label, 12px);
	}

	.schedule-chip-slot {
		display: inline-flex;
		min-width: 0;
		overflow: hidden;
	}

	.composer-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 6px;
		padding: 2px 8px 8px;
	}

	.toolbar-left,
	.toolbar-right {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}

	.toolbar-right {
		margin-left: auto;
		gap: 4px;
	}

	.save-split {
		margin-left: auto;
		display: flex;
		align-items: center;
		border-radius: var(--radius-md);
		background: var(--brand);
	}

	.save-main {
		height: 28px;
		padding: 0 10px;
		gap: var(--space-2);
		white-space: nowrap;
		background: transparent;
		border: 1px solid transparent;
		color: var(--on-brand);
		font-weight: 600;
		font-size: var(--text-label);
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.save-main:hover:not(:disabled) {
		background: color-mix(in oklch, var(--on-brand) 12%, transparent);
		color: var(--on-brand);
	}

	.save-split:has(:global(.save-split-trigger)) .save-main {
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}

	.save-main kbd {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--on-brand);
		background: color-mix(in oklch, var(--on-brand) 16%, transparent);
		border: 1px solid color-mix(in oklch, var(--on-brand) 32%, transparent);
		border-radius: var(--radius-sm);
		padding: 1px 4px;
		line-height: 1.2;
	}

	:global(.menu-button.save-split-trigger) {
		height: 28px;
		padding: 0 8px 0 6px;
		background: transparent;
		color: var(--on-brand);
		border: 1px solid transparent;
		border-left: 1px solid color-mix(in oklch, var(--on-brand) 25%, transparent);
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	:global(.menu-button.save-split-trigger:hover:not(:disabled)),
	:global(.menu-button.save-split-trigger.active) {
		background: color-mix(in oklch, var(--on-brand) 12%, transparent);
		color: var(--on-brand);
		border-color: transparent;
		border-left-color: color-mix(in oklch, var(--on-brand) 25%, transparent);
	}

	.split-chevron {
		display: inline-flex;
		--icon-size: 12px;
	}

	.run-menu {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-1);
	}

	.run-option {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 6px 8px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.run-option:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.run-option:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.run-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		color: var(--ink-muted);
		--icon-size: 14px;
	}

	.run-title {
		font-size: var(--text-body);
		font-weight: 450;
	}

	@media (prefers-reduced-motion: reduce) {
		.delete-btn,
		.delete-confirm-text,
		.delete-progress,
		.head-return,
		.header-icon-btn,
		.save-main,
		:global(.menu-button.save-split-trigger),
		.run-option {
			transition: none !important;
			animation: none !important;
		}
	}

	@media (max-width: 560px) {
		.task-editor {
			width: calc(100% - 12px);
			margin-bottom: 6px;
		}

		.task-composer {
			padding: 6px 6px 3px;
		}

		.head-return-label {
			display: none;
		}

		.task-state {
			display: none;
		}

		.save-main kbd {
			display: none;
		}
	}
</style>
