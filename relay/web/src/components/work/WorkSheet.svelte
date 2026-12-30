<!--
  WorkSheet.svelte — Nuova chat a schermo intero, «Lavoro in coda» e
  «Salva come lavoro» (F16, S-03, S-12, S-13, S-17, S-27).

  La nuova chat segue il composer di Studio (V3): sopra il campo progetto,
  macchina, destinazione con la ragione e direttive; sotto ruolo, modello,
  «Metti in coda» e programmazione. Senza progetto resta una chat vuota e il
  progetto si sceglie senza far partire nulla (S-03). La bozza e' separata per
  progetto di partenza (S-13). Il lavoro in coda e il salvataggio rapido
  restano nel foglio che sale dal fondo, con gli stessi controlli di prima.
  Le conferme di Studio per un nuovo worktree si rispondono qui.
  Montato una volta in App.svelte, sopra la chat.
-->
<script lang="ts">
	import { formatFileSize } from '#lib/formatBytes.ts';
	import { t } from '../../i18n.ts';
	import { workSheet, type WhenChoice } from '../../work.svelte.ts';
	import { connection } from '../../connection.svelte.ts';
	import { explainDestination, providerResetEstimate } from '../../work.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { getProjectStatus, sortProjects } from '../../projectHelpers.ts';
	import { formatScheduleLabel } from '../../schedule.ts';
	import ConfigChips from './ConfigChips.svelte';
	import {
		IconArrowUp,
		IconCheck,
		IconChevronDown,
		IconChevronLeft,
		IconClose,
		IconFolder,
		IconGitBranch,
		IconImage,
		IconMore,
		IconPlus,
		IconQueue,
		IconSchedule
	} from '../../icons.ts';
	import { scrim, bottomSheet, popFloat } from '../../motion.ts';
	let promptEl = $state<HTMLTextAreaElement | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);

	const project = $derived(workSheet.project);
	const display = $derived(workSheet.display);
	const withOptions = $derived(workSheet.withOptions);
	const directives = $derived(workSheet.catalog?.directives ?? []);
	const editing = $derived(workSheet.mode === 'edit');
	const hint = $derived(explainDestination(project?.lanes ?? [], workSheet.newWorktree));
	const resetEstimate = $derived(
		providerResetEstimate(connection.hostStates[workSheet.hostId]?.state.quota ?? null, display.provider)
	);
	const queuedIndex = $derived(workSheet.queuedTasks.findIndex((task) => task.id === workSheet.taskId));
	const confirmation = $derived(workSheet.confirmation);
	const canSubmitText = $derived(workSheet.prompt.trim().length > 0 && !workSheet.busy && !workSheet.loading);
	const isNewChat = $derived(workSheet.isNewChat);
	const mainBusy = $derived(workSheet.mainBusy);
	const destinationIsNew = $derived(workSheet.newWorktree || mainBusy);
	const destinationLabel = $derived(destinationIsNew ? t('workIsolatedWorktree') : t('laneMain'));
	const machineName = $derived(workSheet.selectedMachine?.name ?? workSheet.hostName);
	const hasText = $derived(workSheet.prompt.trim().length > 0);
	const imagesReady = $derived(workSheet.newImages.every((image) => image.status === 'ready'));
	const canSubmitNew = $derived(
		hasText &&
			!workSheet.busy &&
			!workSheet.loading &&
			imagesReady &&
			(project ? workSheet.canStart || workSheet.canQueue : true)
	);
	const canQueueNew = $derived(
		hasText &&
			!workSheet.busy &&
			!workSheet.loading &&
			imagesReady &&
			(project ? workSheet.canQueue : true)
	);
	const canScheduleNew = $derived(canQueueNew);
	const machineOnline = $derived(
		workSheet.selectedMachine
			? workSheet.selectedMachine.online
			: (connection.hosts.find((host) => host.id === workSheet.hostId)?.online ?? false)
	);
	const newHint = $derived.by(() => {
		if (!project) return t('newChatPickProjectHint');
		if (!workSheet.canStart) return t('workQueueHint');
		const machine = machineName || project.name;
		if (!machineOnline) return t('newChatDestOffline', { machine });
		if (workSheet.newWorktree) return t('newChatDestNew', { machine });
		if (mainBusy) return t('newChatDestBusy', { machine });
		return t('newChatDestMain', { machine });
	});
	// Salvataggio rapido dalla chat: il progetto della chat in cima, gli altri nell'ordine della Home.
	const quickProjects = $derived.by(() => {
		const chatProjectId = workSheet.quick?.projectId;
		const sorted = sortProjects(workSheet.projects);
		const own = sorted.find((candidate) => candidate.id === chatProjectId);
		return own ? [own, ...sorted.filter((candidate) => candidate !== own)] : sorted;
	});
	const queuedCounts = $derived(workSheet.queuedCounts);
	const quickImages = $derived(workSheet.quick?.images.length ?? 0);

	/** Conferma della programmazione: senza progetto prima si sceglie dove. */
	function confirmWhen(): void {
		if (workSheet.project) {
			void workSheet.queue();
			return;
		}
		workSheet.pendingQueue = true;
		workSheet.view = 'project';
	}

	// La conferma arriva con l'istantanea successiva all'esito: si allinea a ogni aggiornamento.
	$effect(() => {
		void workSheet.confirmation;
		void workSheet.busy;
		workSheet.syncConfirmation();
	});

	// Il campo cresce con il testo fino a meta' schermo, poi scorre.
	$effect(() => {
		const el = promptEl;
		if (!el) return;
		void workSheet.prompt;
		el.style.height = 'auto';
		el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
	});

	// Su un lavoro nuovo si scrive subito; sul telefono la tastiera si apre solo al tocco.
	$effect(() => {
		const el = promptEl;
		if (!el || !workSheet.isOpen || editing || workSheet.view !== 'main') return;
		if (!window.matchMedia('(pointer: coarse)').matches) el.focus();
	});

	function onKeydown(event: KeyboardEvent): void {
		if (!workSheet.isOpen || event.key !== 'Escape') return;
		event.preventDefault();
		workSheet.back();
	}

	function pickFiles(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		if (input.files?.length) void workSheet.addFiles(input.files);
		input.value = '';
	}

	function chooseWhen(when: WhenChoice): void {
		workSheet.when = when;
	}

	/** «Metti in coda» con un tocco: sempre «quando lo avvio io» (R-REM-35). */
	function queueNow(): void {
		workSheet.when = 'manual';
		workSheet.queueOrPickProject();
	}

	function openWhen(): void {
		if (!hasText || workSheet.busy) return;
		workSheet.view = 'when';
	}

	function sendNew(): void {
		workSheet.submitNew();
	}

	function onPromptKeydown(event: KeyboardEvent): void {
		if (!isNewChat || event.isComposing) return;
		if (event.key !== 'Enter' || event.shiftKey) return;
		if (window.matchMedia('(pointer: coarse)').matches) return;
		event.preventDefault();
		if (canSubmitNew) workSheet.submitNew();
	}

	function openScheduleView(): void {
		const schedule = workSheet.task?.schedule;
		workSheet.when = schedule ? schedule.kind : 'manual';
		workSheet.atTime = workSheet.currentAtTime();
		workSheet.view = 'schedule';
	}

	const whenOptions = $derived<Array<{ id: WhenChoice; label: string; desc: string }>>([
		{ id: 'manual', label: editing ? t('workScheduleNone') : t('workWhenManual'), desc: t('workWhenManualDesc') },
		{
			id: 'reset',
			label: t('workWhenReset'),
			desc: resetEstimate
				? t('workWhenResetDesc', { provider: resetEstimate.provider, window: resetEstimate.window, time: resetEstimate.time })
				: t('workWhenResetDescFallback')
		},
		{ id: 'at', label: t('workWhenAt'), desc: t('workWhenAtDesc') }
	]);
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet sheetBody()}
			{#if workSheet.view === 'quick' && workSheet.quick}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{t('saveAsTaskTitle')}</h2>
						<span class="remote-sheet-sub">{t('saveAsTaskSub')}</span>
					</div>
					<button type="button" class="icon-btn" disabled={workSheet.busy} onclick={() => workSheet.close()} aria-label={t('close')} title={t('close')}>
						<IconClose />
					</button>
				</header>
				<div class="quick-preview" data-testid="quick-preview">
					<p class="quick-text">{workSheet.quick.prompt}</p>
					<p class="quick-meta">
						<span class="font-mono">{display.role}</span>
						{#if workSheet.quick.modelLabel ?? display.modelLabel}<span>· {workSheet.quick.modelLabel ?? display.modelLabel}</span>{/if}
						{#if display.thinking && display.thinking !== 'off'}<span>· {display.thinking}</span>{/if}
						{#if quickImages > 0}
							<span>· {quickImages === 1 ? t('chatImageCountSingular') : t('chatImagesCount', { count: quickImages })}</span>
						{/if}
					</p>
				</div>
				<p class="group-label">{t('saveAsTaskInto')}</p>
				<div class="list" role="list">
					{#each quickProjects as candidate (candidate.id)}
						{@const queued = queuedCounts.get(candidate) ?? 0}
						<button
							type="button"
							class="item"
							disabled={workSheet.busy}
							onclick={() => void workSheet.quickSave(candidate.id)}
							data-testid={`quick-project-${candidate.id}`}
						>
							<span class="dot {getProjectStatus(candidate)}" aria-hidden="true"></span>
							<span class="item-text">
								<strong>{candidate.name}</strong>
								<small>
									{candidate.id === workSheet.quick.projectId ? `${t('saveAsTaskThisChat')} · ` : ''}{queued === 0
										? t('saveAsTaskQueueEmpty')
										: t('queuedWorkCount', { count: queued })}
								</small>
							</span>
							{#if workSheet.quickProjectId === candidate.id}
								<span class="spinner" aria-hidden="true"></span>
							{/if}
						</button>
					{/each}
				</div>
				{#if workSheet.error}
					<p class="error" role="alert">{workSheet.error}</p>
				{/if}
			{:else if workSheet.view === 'main'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{editing ? t('workEditTitle') : t('projectActionNewWork')}</h2>
						<span class="remote-sheet-sub">{t('workOnMachine', { machine: workSheet.displayMachineName })}</span>
					</div>
					{#if editing && workSheet.canQueue}
						<button
							type="button"
							class="icon-btn"
							disabled={workSheet.busy}
							onclick={() => (workSheet.view = 'menu')}
							aria-label={t('workActionsTitle')}
							title={t('workActionsTitle')}
							data-testid="work-menu"
						>
							<IconMore />
						</button>
					{/if}
					<button type="button" class="icon-btn" disabled={workSheet.busy} onclick={() => workSheet.close()} aria-label={t('close')} title={t('close')}>
						<IconClose />
					</button>
				</header>

				<textarea
					bind:this={promptEl}
					bind:value={workSheet.prompt}
					class="prompt"
					rows="3"
					placeholder={t('workPromptPlaceholder')}
					aria-label={t('workPromptPlaceholder')}
					readonly={workSheet.promptLocked || workSheet.loading || workSheet.busy}
					data-testid="work-prompt"
				></textarea>
				{#if workSheet.promptLocked}
					<p class="hint warn">{t('workPromptLocked')}</p>
				{/if}

				{#if withOptions}
					<div class="media-bar">
						<button
							type="button"
							class="icon-btn"
							onclick={() => fileInput?.click()}
							aria-label={t('workAttachImage')}
							title={t('workAttachImage')}
							disabled={workSheet.busy}
						>
							<IconImage />
						</button>

						<div class="thumbs">
							{#each workSheet.keptImages as index (index)}
								{@const image = workSheet.existingImages[index]}
								<span class="thumb">
									{#if image?.data}
										<img src={`data:${image.mimeType};base64,${image.data}`} alt="" />
									{:else}
										<span class="thumb-placeholder" title={t('workImagePlaceholder')}><IconImage /></span>
									{/if}
									<button
										type="button"
										class="thumb-remove"
										disabled={workSheet.busy}
										onclick={() => workSheet.removeExistingImage(index)}
										aria-label={t('workRemoveImage', { name: String(index + 1) })}
									>
										<IconClose />
									</button>
								</span>
							{/each}
							{#each workSheet.newImages as image (image.id)}
								<span class="thumb" class:staging={image.status === 'staging'} class:failed={image.status === 'error'} title={image.error ?? image.name}>
									<img src={image.url} alt="" />
									<button
										type="button"
										class="thumb-remove"
										disabled={workSheet.busy}
										onclick={() => workSheet.removeNewImage(image.id)}
										aria-label={t('workRemoveImage', { name: image.name })}
									>
										<IconClose />
									</button>
								</span>
							{/each}
						</div>

						{#if directives.length > 0}
							<button type="button" class="chip" disabled={workSheet.busy || workSheet.loading} onclick={() => (workSheet.view = 'directives')} data-testid="work-directives">
								{workSheet.directiveIds.length > 0
									? t('workDirectivesCount', { count: workSheet.directiveIds.length })
									: t('workDirectives')}
							</button>
						{/if}
					</div>
				{/if}

				<div class="ctx">
					<button
						type="button"
						class="chip"
						disabled={editing || workSheet.busy}
						onclick={() => (workSheet.view = 'project')}
						aria-label={t('workProject')}
						data-testid="work-project"
					>
						{#if project}
							<span class="dot {getProjectStatus(project)}" aria-hidden="true"></span>
						{/if}
						<span class="trunc">{project?.name ?? t('workProjectChoose')}</span>
						{#if !editing}
							<span class="caret" aria-hidden="true"><IconChevronDown /></span>
						{/if}
					</button>
					<button
						type="button"
						class="chip"
						class:on={workSheet.newWorktree}
						aria-pressed={workSheet.newWorktree}
						disabled={!workSheet.canStart || workSheet.busy}
						onclick={() => (workSheet.newWorktree = !workSheet.newWorktree)}
						data-testid="work-worktree"
					>
						<span class="trunc">{t('workIsolatedWorktree')}</span>
					</button>
					{#if workSheet.canChooseMachine}
						<button
							type="button"
							class="chip"
							disabled={workSheet.busy || workSheet.loading}
							onclick={() => (workSheet.view = 'machine')}
							aria-label={t('workMachineChoose')}
							data-testid="work-machine"
						>
							<MachineGlyph
								kind={workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline'}
								size={12}
							/>
							<span class="trunc">
								{workSheet.selectedMachine?.name ?? t('workMachine')}
								{#if workSheet.selectedMachine && !workSheet.selectedMachine.online}
									· {t('workMachineNotReachable')}
								{/if}
							</span>
							<span class="caret" aria-hidden="true"><IconChevronDown /></span>
						</button>
					{/if}
					{#if withOptions && workSheet.catalog}
						<div class="cfg-row">
							<ConfigChips
								layout="row"
								catalog={workSheet.catalog}
								role={display.role}
								provider={display.provider}
								modelId={display.modelId}
								modelLabel={display.modelLabel}
								thinking={display.thinking}
								disabled={workSheet.busy || workSheet.loading}
								onRole={(roleId) => workSheet.setRole(roleId)}
								onModel={(provider, modelId) => workSheet.setModel(provider, modelId)}
								onThinking={(level) => workSheet.setThinking(level)}
							/>
						</div>
					{/if}
				</div>

				{#if workSheet.canStart && project}
					<p class="hint">{hint}</p>
				{/if}
				{#if editing && workSheet.task?.schedule}
					<p class="hint">{t('workScheduledAs', { schedule: formatScheduleLabel(workSheet.task.schedule) ?? '' })}</p>
				{/if}
				{#if workSheet.error}
					<p class="error" role="alert">{workSheet.error}</p>
				{/if}

				<div class="actions">
					{#if editing}
						{#if workSheet.canQueue}
							<button type="button" disabled={!canSubmitText || workSheet.promptLocked && !workSheet.dirty} onclick={() => void workSheet.save()} data-testid="work-save">
								{t('workSaveBtn')}
							</button>
						{/if}
					{:else if workSheet.canQueue}
						<!-- Un tocco mette in coda «quando lo avvio io»; la freccia programma (R-REM-35). -->
						<div class="split" role="group" aria-label={t('workQueueBtn')}>
							<button
								type="button"
								class="split-main"
								class:primary={!workSheet.canStart}
								disabled={!canSubmitText}
								onclick={() => workSheet.queueOrPickProject()}
								data-testid="queue-work"
							>
								{t('workQueueBtn')}
							</button>
							<button
								type="button"
								class="split-caret"
								class:primary={!workSheet.canStart}
								disabled={!canSubmitText}
								onclick={() => (workSheet.view = 'when')}
								aria-label={t('workWhenTitle')}
								title={t('workWhenTitle')}
								data-testid="queue-when"
							>
								<IconSchedule />
							</button>
						</div>
					{/if}
					{#if workSheet.canStart}
						<button type="button" class="primary" disabled={!canSubmitText || !project} onclick={() => void workSheet.start()} data-testid="start-work">
							{t('workStartBtn')}
						</button>
					{/if}
				</div>
			{:else if workSheet.view === 'project'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{workSheet.pendingQueue ? t('saveAsTaskInto') : t('workProjectChoose')}</h2>
						{#if project?.name}
							<span class="remote-sheet-sub">{project.name}</span>
						{/if}
					</div>
					<button
						type="button"
						class="icon-btn"
						onclick={() => {
							workSheet.pendingQueue = false;
							workSheet.view = 'main';
						}}
						aria-label={t('close')}
					>
						<IconClose />
					</button>
				</header>
				<div class="list">
					{#each workSheet.projectGroups as group (group.key)}
						{@const candidate = group.primary.project}
						<button
							type="button"
							class="item"
							onclick={() => workSheet.setProject(candidate.id, group.primary.hostId)}
							aria-pressed={group.key === workSheet.group?.key}
						>
							<span class="dot {group.status}" aria-hidden="true"></span>
							<span class="item-text"><strong>{group.name}</strong></span>
							{#if group.key === workSheet.group?.key}
								<span class="check" aria-hidden="true"><IconCheck /></span>
							{/if}
						</button>
					{/each}
				</div>
			{:else if workSheet.view === 'machine'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{t('workMachineChoose')}</h2>
						<span class="remote-sheet-sub">{project?.name ?? ''}</span>
					</div>
					<button type="button" class="icon-btn" onclick={() => (workSheet.view = 'main')} aria-label={t('close')}>
						<IconClose />
					</button>
				</header>
				<div class="list" role="radiogroup" aria-label={t('workMachineChoose')}>
					{#each workSheet.machines as machine (machine.id)}
						<button
							type="button"
							class="item"
							role="radio"
							aria-checked={workSheet.machineId === machine.id}
							onclick={() => {
								workSheet.applyMachine(machine.id);
								workSheet.view = 'main';
							}}
							data-testid={`machine-${machine.id}`}
						>
							<span class="item-text">
								<strong>{machine.name}</strong>
								{#if !machine.online}
									<small>{t('workMachineNotReachable')}</small>
								{/if}
							</span>
							{#if workSheet.machineId === machine.id}
								<span class="check" aria-hidden="true"><IconCheck /></span>
							{/if}
						</button>
					{/each}
				</div>
			{:else if workSheet.view === 'directives'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{t('workDirectives')}</h2>
						<span class="remote-sheet-sub">{project?.name ?? ''}</span>
					</div>
					<button type="button" class="icon-btn" onclick={() => (workSheet.view = 'main')} aria-label={t('close')}>
						<IconClose />
					</button>
				</header>
				<div class="list">
					{#each directives as directive (directive.id)}
						{@const selected = workSheet.directiveIds.includes(directive.id)}
						<button type="button" class="item" role="checkbox" aria-checked={selected} onclick={() => workSheet.toggleDirective(directive.id)}>
							<span class="box" class:on={selected} aria-hidden="true">{#if selected}<IconCheck />{/if}</span>
							<span class="item-text">
								<strong>{directive.name}</strong>
								{#if directive.description}<small>{directive.description}</small>{/if}
							</span>
						</button>
					{/each}
				</div>
				<div class="actions">
					<button type="button" class="primary" onclick={() => (workSheet.view = 'main')}>{t('workDoneBtn')}</button>
				</div>
			{:else if workSheet.view === 'when' || workSheet.view === 'schedule'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{workSheet.view === 'when' ? t('workWhenTitle') : t('workScheduleAction')}</h2>
						<span class="remote-sheet-sub">{project?.name ?? ''}</span>
					</div>
					<button type="button" class="icon-btn" onclick={() => workSheet.back()} aria-label={t('close')}>
						<IconClose />
					</button>
				</header>
				<div class="list" role="radiogroup" aria-label={t('workWhenTitle')}>
					{#each whenOptions as option (option.id)}
						<button
							type="button"
							class="item"
							role="radio"
							aria-checked={workSheet.when === option.id}
							onclick={() => chooseWhen(option.id)}
							data-testid={`when-${option.id}`}
						>
							<span class="item-text">
								<strong>{option.label}</strong>
								<small>{option.desc}</small>
							</span>
							{#if workSheet.when === option.id}
								<span class="check" aria-hidden="true"><IconCheck /></span>
							{/if}
						</button>
					{/each}
				</div>
				{#if workSheet.when === 'at'}
					<label class="time-field">
						<span>{t('workTimeLabel')}</span>
						<input type="time" bind:value={workSheet.atTime} />
					</label>
				{/if}
				{#if workSheet.view === 'when'}
					<p class="hint">{workSheet.newWorktree ? t('destNewLaneToggle') : t('workQueueHint')}</p>
				{/if}
				<div class="actions">
					{#if workSheet.view === 'when'}
						<button type="button" class="primary" disabled={workSheet.busy} onclick={confirmWhen} data-testid="confirm-queue">
							{t('workQueueBtn')}
						</button>
					{:else}
						<button type="button" class="primary" disabled={workSheet.busy} onclick={() => void workSheet.applySchedule(workSheet.when)} data-testid="confirm-schedule">
							{t('workSaveBtn')}
						</button>
					{/if}
				</div>
			{:else if workSheet.view === 'menu'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{t('workActionsTitle')}</h2>
						<span class="remote-sheet-sub">{workSheet.task?.title ?? ''}</span>
					</div>
					<button type="button" class="icon-btn" onclick={() => (workSheet.view = 'main')} aria-label={t('close')}>
						<IconClose />
					</button>
				</header>
				<div class="list">
					<button type="button" class="item" onclick={openScheduleView}>
						<span class="item-text"><strong>{t('workScheduleAction')}</strong></span>
					</button>
					<button type="button" class="item" disabled={queuedIndex <= 0 || workSheet.busy} onclick={() => void workSheet.move(-1)}>
						<span class="item-text"><strong>{t('workMoveUp')}</strong></span>
					</button>
					<button
						type="button"
						class="item"
						disabled={queuedIndex < 0 || queuedIndex >= workSheet.queuedTasks.length - 1 || workSheet.busy}
						onclick={() => void workSheet.move(1)}
					>
						<span class="item-text"><strong>{t('workMoveDown')}</strong></span>
					</button>
					<button type="button" class="item danger" onclick={() => (workSheet.view = 'delete')} data-testid="work-delete">
						<span class="item-text"><strong>{t('workDeleteBtn')}</strong></span>
					</button>
				</div>
			{:else if workSheet.view === 'delete'}
				<header class="head">
					<div class="head-text">
						<h2 class="remote-sheet-title">{t('workDeleteConfirmTitle')}</h2>
					</div>
				</header>
				<p class="body">
					{t('workDeleteConfirmBody', { title: workSheet.task?.title ?? '', project: project?.name ?? '' })}
				</p>
				<div class="actions">
					<button type="button" disabled={workSheet.busy} onclick={() => (workSheet.view = 'menu')}>{t('cancel')}</button>
					<button type="button" class="primary danger" disabled={workSheet.busy} onclick={() => void workSheet.remove()} data-testid="confirm-delete">
						{t('workDeleteConfirmBtn')}
					</button>
				</div>
			{:else if workSheet.view === 'confirm'}
				{#if confirmation?.kind === 'concurrency'}
					<header class="head">
						<div class="head-text">
							<h2 class="remote-sheet-title">{t('workConcurrencyTitle')}</h2>
							<span class="remote-sheet-sub">{confirmation.taskTitle}</span>
						</div>
					</header>
					<p class="body">{t('workConcurrencyBody', { count: confirmation.activeLanes.length })}</p>
					<div class="list">
						{#each confirmation.activeLanes as activeLane (activeLane.laneId)}
							<div class="item static">
								<span class="dot {activeLane.state === 'attention' ? 'question' : 'working'}" aria-hidden="true"></span>
								<span class="item-text">
									<strong>{activeLane.title}</strong>
									{#if activeLane.modelLabel}<small>{activeLane.modelLabel}</small>{/if}
								</span>
							</div>
						{/each}
					</div>
					<div class="actions">
						<button type="button" disabled={workSheet.busy} onclick={() => void workSheet.respond({ action: 'cancel' })}>
							{t('cancel')}
						</button>
						<button type="button" class="primary" disabled={workSheet.busy} onclick={() => void workSheet.respond({ action: 'confirm' })} data-testid="confirm-concurrency">
							{t('workConcurrencyConfirm')}
						</button>
					</div>
				{:else if confirmation?.kind === 'local_files'}
					<header class="head">
						<div class="head-text">
							<h2 class="remote-sheet-title">{t('workLocalFilesTitle')}</h2>
							<span class="remote-sheet-sub">{confirmation.taskTitle}</span>
						</div>
					</header>
					<p class="body">{t('workLocalFilesBody')}</p>
					<div class="list">
						{#each confirmation.files as file (file.path)}
							{@const selected = workSheet.selectedFiles.includes(file.path)}
							<button type="button" class="item" role="checkbox" aria-checked={selected} onclick={() => workSheet.toggleFile(file.path)}>
								<span class="box" class:on={selected} aria-hidden="true">{#if selected}<IconCheck />{/if}</span>
								<span class="item-text">
									<strong class="mono">{file.path}</strong>
									<small>{file.category}{file.bytes !== null ? ` · ${formatFileSize(file.bytes)}` : ''}</small>
								</span>
							</button>
						{/each}
					</div>
					<div class="actions">
						<button type="button" disabled={workSheet.busy} onclick={() => void workSheet.respond({ action: 'files', accepted: [] })}>
							{t('workLocalFilesNone')}
						</button>
						<button
							type="button"
							class="primary"
							disabled={workSheet.busy}
							onclick={() => void workSheet.respond({ action: 'files', accepted: [...workSheet.selectedFiles] })}
							data-testid="confirm-files"
						>
							{t('workLocalFilesCopy')}
						</button>
					</div>
					<button type="button" class="link" disabled={workSheet.busy} onclick={() => void workSheet.respond({ action: 'cancel' })}>
						{t('cancel')}
					</button>
				{:else}
					<div class="waiting" role="status">
						<span class="spinner" aria-hidden="true"></span>
						<span>{t('workConfirmWaiting')}</span>
					</div>
				{/if}
				{#if workSheet.error}
					<p class="error" role="alert">{workSheet.error}</p>
				{/if}
			{/if}
{/snippet}

{#if workSheet.isOpen}
	<input bind:this={fileInput} type="file" accept="image/*" multiple hidden onchange={pickFiles} />
	{#if isNewChat}
		<div class="new-view safe-top" role="dialog" aria-modal="true" aria-label={t('newChatTitle')} data-testid="new-chat">
			<header class="new-bar">
				<button
					type="button"
					class="icon-btn"
					disabled={workSheet.busy}
					onclick={() => workSheet.back()}
					aria-label={t('askBack')}
					title={t('askBack')}
					data-testid="new-chat-back"
				>
					<IconChevronLeft />
				</button>
				{#if workSheet.askProject}
					<button
						type="button"
						class="new-title"
						disabled={workSheet.busy}
						onclick={() => workSheet.browseProjects()}
						aria-label={project ? t('workProject') : t('workProjectChoose')}
						data-testid="new-chat-title"
					>
						<strong class="trunc">{project?.name ?? t('newChatTitle')}</strong>
						<span class="new-sub">
							{#if project}
								<span class="dot" aria-hidden="true"></span>
								<span class="trunc">{destinationLabel}</span>
								{#if machineName}
									<span class="new-mac">
										<MachineGlyph kind={workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline'} size={11} />
										<span class="trunc">{machineName}</span>
									</span>
								{/if}
							{:else}
								<span class="trunc">{t('workProjectChoose')}</span>
								<IconChevronDown />
							{/if}
						</span>
					</button>
				{:else}
					<div class="new-title static">
						<strong class="trunc">{project?.name ?? t('newChatTitle')}</strong>
						<span class="new-sub">
							{#if project}
								<span class="dot" aria-hidden="true"></span>
								<span class="trunc">{destinationLabel}</span>
								{#if machineName}
									<span class="new-mac">
										<MachineGlyph kind={workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline'} size={11} />
										<span class="trunc">{machineName}</span>
									</span>
								{/if}
							{/if}
						</span>
					</div>
				{/if}
				<span class="new-bar-spacer" aria-hidden="true"></span>
			</header>

			<div class="new-body">
				<div class="new-empty">
					<p class="new-kicker">{t('newChatTitle')}</p>
					<h2>{project?.name ?? t('newChatWhere')}</h2>
					{#if project}
						<p class="new-dest">
							<MachineGlyph kind={workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline'} size={15} />
							<span>
								{#if machineName}{t('workOnMachine', { machine: machineName })} · {/if}{destinationLabel}
							</span>
						</p>
					{:else}
						<button type="button" class="ui-button new-pick" onclick={() => workSheet.browseProjects()} data-testid="new-pick-project">
							{t('workProjectChoose')}
						</button>
					{/if}
				</div>
			</div>

			<footer class="new-footer">
				<div class="new-footer-inner">
					<div class="cp-root">
						{#if workSheet.error}
							<p class="error" role="alert">{workSheet.error}</p>
						{/if}
						{#if workSheet.promptLocked}
							<p class="hint warn">{t('workPromptLocked')}</p>
						{/if}
						<div class="cp-start">
							{#if workSheet.askProject}
								<button
									type="button"
									class="chip"
									class:cp-ask={!project}
									disabled={workSheet.busy}
									onclick={() => workSheet.browseProjects()}
									data-testid="new-project-chip"
								>
									<IconFolder />
									<span class="trunc">{project?.name ?? t('workProjectChoose')}</span>
									<IconChevronDown />
								</button>
							{/if}
							{#if project && workSheet.canChooseMachine}
								<button
									type="button"
									class="chip"
									disabled={workSheet.busy || workSheet.loading}
									onclick={() => (workSheet.view = 'machine')}
									aria-label={t('workMachineChoose')}
									data-testid="new-machine-chip"
								>
									<MachineGlyph kind={workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline'} size={12} />
									<span class="trunc">
										{workSheet.selectedMachine?.name ?? t('workMachine')}
										{#if workSheet.selectedMachine && !workSheet.selectedMachine.online}
											· {t('workMachineNotReachable')}
										{/if}
									</span>
									<IconChevronDown />
								</button>
							{/if}
							{#if project}
								<button
									type="button"
									class="chip"
									class:on={destinationIsNew}
									aria-pressed={destinationIsNew}
									disabled={workSheet.busy || workSheet.loading || !workSheet.canStart || mainBusy}
									onclick={() => (workSheet.newWorktree = !workSheet.newWorktree)}
									data-testid="new-worktree-chip"
								>
									{#if destinationIsNew}<IconGitBranch />{:else}<IconFolder />{/if}
									<span class="trunc">{destinationLabel}</span>
								</button>
								{#if withOptions}
									<button
										type="button"
										class="chip"
										disabled={workSheet.busy || workSheet.loading || !workSheet.catalog}
										onclick={() => (workSheet.view = 'directives')}
										data-testid="new-directives-chip"
									>
										<IconQueue />
										<span>
											{workSheet.directiveIds.length > 0
												? t('workDirectivesCount', { count: workSheet.directiveIds.length })
												: t('workDirectives')}
										</span>
									</button>
								{/if}
							{/if}
						</div>
						<p class="cp-why">{newHint}</p>
						{#if workSheet.newImages.length > 0}
							<div class="cp-att">
								{#each workSheet.newImages as image (image.id)}
									<span class="att">
										<img src={image.url} alt="" />
										<span class="att-info">
											<span class="trunc">{image.name}</span>
											{#if image.status === 'staging'}
												<span class="spinner" aria-hidden="true"></span>
											{:else if image.status === 'error'}
												<small class="bad">{image.error ?? t('chatAttachFailed')}</small>
											{/if}
										</span>
										<button
											type="button"
											class="icon-btn att-remove"
											disabled={workSheet.busy}
											onclick={() => workSheet.removeNewImage(image.id)}
											aria-label={t('workRemoveImage', { name: image.name })}
										>
											<IconClose />
										</button>
									</span>
								{/each}
							</div>
						{/if}
						<div class="cp-pill">
							<button
								type="button"
								class="icon-btn cp-plus"
								disabled={workSheet.busy || !project || workSheet.promptLocked}
								onclick={() => fileInput?.click()}
								aria-label={t('workAttachImage')}
								title={t('workAttachImage')}
								data-testid="new-attach"
							>
								<IconPlus />
							</button>
							<textarea
								bind:this={promptEl}
								bind:value={workSheet.prompt}
								class="cp-input"
								rows="1"
								placeholder={t('workPromptPlaceholder')}
								aria-label={t('workPromptPlaceholder')}
								readonly={workSheet.promptLocked || workSheet.loading || workSheet.busy}
								onkeydown={onPromptKeydown}
								data-testid="new-prompt"
							></textarea>
							<button
								type="button"
								class="cp-round cp-send"
								disabled={!canSubmitNew}
								onclick={sendNew}
								aria-label={t('send')}
								title={t('send')}
								data-testid="new-send"
							>
								<IconArrowUp />
							</button>
						</div>
						<div class="cp-tools">
							{#if !project || withOptions}
								<ConfigChips
									layout="inline"
									catalog={workSheet.catalog}
									role={display.role}
									provider={display.provider}
									modelId={display.modelId}
									modelLabel={display.modelLabel}
									thinking={display.thinking}
									disabled={!project || workSheet.busy || workSheet.loading || !workSheet.catalog}
									onRole={(roleId) => workSheet.setRole(roleId)}
									onModel={(provider, modelId) => workSheet.setModel(provider, modelId)}
									onThinking={(level) => workSheet.setThinking(level)}
								/>
							{/if}
							<div class="cp-queue">
								<button
									type="button"
									class="cp-queue-btn"
									disabled={!canQueueNew}
									onclick={queueNow}
									data-testid="new-queue"
								>
									<IconQueue />
									{t('workQueueBtn')}
								</button>
								<button
									type="button"
									class="icon-btn cp-when"
									disabled={!canScheduleNew}
									onclick={openWhen}
									aria-label={t('workWhenTitle')}
									title={t('workWhenTitle')}
									data-testid="new-when"
								>
									<IconSchedule />
								</button>
							</div>
						</div>
					</div>
				</div>
			</footer>
		</div>
		{#if workSheet.view !== 'main'}
			<div
				class="remote-backdrop backdrop"
				transition:scrim
				role="presentation"
				onclick={(event) => {
					if (event.target === event.currentTarget) workSheet.back();
				}}
			>
				<div
					class="remote-sheet sheet"
					transition:bottomSheet
					role="dialog"
					aria-modal="true"
					aria-busy={workSheet.busy}
					aria-label={t('newChatTitle')}
					data-testid="work-sheet"
				>
					<div class="remote-grip" aria-hidden="true"></div>
					{@render sheetBody()}
				</div>
			</div>
		{/if}
	{:else}
		<div
			class="remote-backdrop backdrop"
			transition:scrim
			role="presentation"
			onclick={(event) => {
				if (event.target === event.currentTarget) workSheet.back();
			}}
		>
			<div
				class="remote-sheet sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-busy={workSheet.busy}
				aria-label={workSheet.view === 'quick' ? t('saveAsTaskTitle') : editing ? t('workEditTitle') : t('projectActionNewWork')}
				data-testid="work-sheet"
			>
				<div class="remote-grip" aria-hidden="true"></div>
				{@render sheetBody()}
			</div>
		</div>
	{/if}
{/if}

{#if workSheet.toast}
	<div class="remote-toast" role="status" transition:popFloat data-testid="work-toast">
		<span>{workSheet.toast.message}</span>
		{#if workSheet.toast.action}
			{@const action = workSheet.toast.action}
			<button type="button" class="remote-toast-action" onclick={action.run} data-testid="toast-undo">{action.label}</button>
		{/if}
	</div>
{/if}

<style>
	/* Superficie, velo e maniglia sono la famiglia comune dei pannelli
	   (`.remote-*` in app.css, R-REM-31); qui solo il ritmo interno. */
	.backdrop {
		z-index: 300;
	}

	.sheet {
		gap: 10px;
		max-height: min(92dvh, calc(var(--app-height, 100dvh) - env(safe-area-inset-top, 0px) - 8px));
	}

	.head {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.head-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding-left: 4px;
	}

	.head-text .remote-sheet-sub {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Anteprima del testo che diventa lavoro: blocco prompt di Studio. */
	.quick-preview {
		padding: 10px 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-xl);
		background: var(--bg-base);
	}

	.quick-text {
		margin: 0;
		font-size: var(--text-chat);
		line-height: 24px;
		color: var(--ink);
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.quick-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin: 6px 0 0;
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.group-label {
		margin: 6px 4px 0;
		font-size: var(--text-group-label);
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		flex-shrink: 0;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 18px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.35;
	}

	/* Il prompt si scrive nella sagoma del composer: stessa superficie, voce chat. */
	.prompt {
		width: 100%;
		min-height: 88px;
		box-sizing: border-box;
		padding: 10px 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-2xl);
		background: var(--bg-raised);
		box-shadow: var(--shadow-dock);
		color: var(--ink);
		font: inherit;
		font-size: 16px;
		line-height: 24px;
		resize: none;
		transition:
			border-color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}

	.prompt::placeholder {
		color: var(--ink-faint);
	}

	.prompt:focus {
		outline: none;
		border-color: var(--line-strong);
		box-shadow: var(--shadow-dock);
	}

	.media-bar {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.thumbs {
		flex: 1;
		display: flex;
		gap: 6px;
		overflow-x: auto;
		scrollbar-width: none;
		min-width: 0;
	}

	.thumb {
		position: relative;
		width: 44px;
		height: 44px;
		flex-shrink: 0;
		border-radius: var(--radius-md);
		overflow: hidden;
		border: 1px solid var(--line);
		background: var(--bg-sunken);
	}

	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.thumb.staging img {
		opacity: 0.45;
	}

	.thumb.failed {
		border-color: var(--danger);
	}

	.thumb-placeholder {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		height: 100%;
		color: var(--ink-faint);
		--icon-size: 18px;
	}

	.thumb-remove {
		position: absolute;
		top: 2px;
		right: 2px;
		width: 20px;
		height: 20px;
		display: flex;
		align-items: center;
		justify-content: center;
		border: none;
		border-radius: 50%;
		background: color-mix(in oklab, var(--bg-sunken) 78%, transparent);
		color: var(--ink);
		cursor: pointer;
		--icon-size: 12px;
	}

	/* Progetto e worktree a meta' riga; ruolo e modello sulla riga intera (R-REM-09). */
	.ctx {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}

	.cfg-row {
		grid-column: 1 / -1;
		min-width: 0;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-width: 0;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.chip:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.chip:disabled {
		cursor: default;
		opacity: 0.85;
	}

	/* Scelta attiva: anello e fondo del tema, come l'opzione scelta di Studio. */
	.chip.on {
		border-color: color-mix(in oklch, var(--brand) 45%, var(--line));
		background: color-mix(in oklch, var(--brand) 12%, transparent);
		color: var(--ink);
		font-weight: 560;
	}

	.media-bar .chip {
		flex-shrink: 0;
		min-height: 44px;
		font-size: 13px;
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.caret {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--ink-faint);
		--icon-size: 14px;
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex-shrink: 0;
		background: var(--ink-faint);
	}

	.dot.question {
		background: var(--warn);
	}

	.dot.working {
		background: var(--brand);
	}

	.hint {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.hint.warn {
		color: var(--warn);
	}

	.error {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--danger);
	}

	.body {
		margin: 0;
		font-size: 15px;
		line-height: 1.45;
		color: var(--ink);
	}

	.actions {
		display: flex;
		gap: 8px;
		padding-top: 4px;
	}

	/* Azioni del pannello: `.ui-button` di Studio alla misura del dito. */
	.actions button {
		flex: 1;
		min-height: 48px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 560;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}

	.actions button:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.actions button.primary {
		background: var(--brand);
		border-color: transparent;
		color: var(--on-brand);
		font-weight: 600;
	}

	.actions button.primary:hover:not(:disabled) {
		background: color-mix(in oklab, var(--brand) 88%, var(--ink));
	}

	.actions button.danger {
		background: var(--danger);
		color: var(--on-danger);
	}

	.actions button:disabled {
		opacity: 0.4;
		cursor: default;
	}

	/* «Metti in coda» con un tocco e programmazione accanto (R-REM-35). */
	.split {
		flex: 1;
		display: flex;
		min-width: 0;
	}

	.actions .split .split-main {
		border-right-width: 0;
		border-radius: var(--radius-md) 0 0 var(--radius-md);
	}

	.actions .split .split-caret {
		flex: 0 0 48px;
		padding: 0;
		border-radius: 0 var(--radius-md) var(--radius-md) 0;
		--icon-size: 17px;
	}

	.actions .split .split-caret.primary {
		border-left: 1px solid color-mix(in oklab, var(--on-brand) 22%, transparent);
	}

	.list {
		display: flex;
		flex-direction: column;
		max-height: 50dvh;
		overflow-y: auto;
	}

	.item {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 8px 6px;
		border: none;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.item:last-child {
		border-bottom: none;
	}

	.item:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.item.static {
		cursor: default;
	}

	.item.danger strong {
		color: var(--danger);
	}

	.item-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.item-text strong {
		font-weight: 560;
		font-size: 15px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.item-text small {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.35;
	}

	.mono {
		font-family: var(--font-mono);
		font-size: 13px !important;
		word-break: break-all;
	}

	.check {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 18px;
	}

	.box {
		width: 22px;
		height: 22px;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1.5px solid var(--line-strong);
		border-radius: 6px;
		color: var(--bg-base);
		--icon-size: 14px;
	}

	.box.on {
		background: var(--brand-ink);
		border-color: var(--brand-ink);
	}

	.time-field {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 15px;
		color: var(--ink);
	}

	.time-field input {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line-strong);
		border-radius: 12px;
		background: var(--bg-base);
		color: var(--ink);
		font: inherit;
	}

	.link {
		align-self: center;
		min-height: 44px;
		padding: 0 12px;
		border: none;
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}

	.waiting {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 80px;
		color: var(--ink-muted);
		font-size: 15px;
	}

	.spinner {
		width: 18px;
		height: 18px;
		border: 2px solid var(--line);
		border-top-color: var(--ink);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	.chip:focus-visible,
	.item:focus-visible,
	.actions button:focus-visible,
	.icon-btn:focus-visible,
	.link:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.spinner {
		flex-shrink: 0;
	}

	/* Nuova chat a schermo intero (S-03, S-12, S-27). */
	.new-view {
		position: fixed;
		top: var(--app-top, 0px);
		left: 0;
		right: 0;
		height: var(--app-height, 100dvh);
		z-index: 250;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: clip;
		background: var(--bg-sunken);
		color: var(--ink);
		box-sizing: border-box;
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	@media (max-width: 1023px) {
		.new-view.safe-top {
			padding-top: max(0px, calc(var(--safe-top) - var(--app-top, 0px)));
		}
	}

	.new-bar {
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 52px;
		flex-shrink: 0;
		padding: 4px;
		background: var(--bg-sunken);
		border-bottom: 1px solid var(--line);
	}

	.new-title {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: flex-start;
		gap: 1px;
		padding: 4px 6px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		box-sizing: border-box;
	}

	button.new-title:not(:disabled):active {
		background: var(--bg-hover);
	}

	.new-title strong {
		display: block;
		max-width: 100%;
		font-size: var(--text-title);
		font-weight: 600;
		line-height: 1.25;
		letter-spacing: -0.01em;
	}

	.new-sub {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		max-width: 100%;
		font-size: 13px;
		line-height: 1.25;
		color: var(--ink-muted);
	}

	.new-sub :global(svg) {
		--icon-size: 14px;
	}

	.new-mac {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		min-width: 0;
		flex-shrink: 1;
	}

	.new-bar-spacer {
		width: 44px;
		flex-shrink: 0;
	}

	.new-body {
		flex: 1;
		min-height: 0;
		display: flex;
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	.new-empty {
		margin: auto;
		padding: 24px 20px;
		max-width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		text-align: center;
		box-sizing: border-box;
	}

	.new-kicker {
		margin: 0;
		font-size: 13px;
		color: var(--ink-muted);
	}

	.new-empty h2 {
		margin: 0;
		font-size: 22px;
		letter-spacing: -0.02em;
		overflow-wrap: anywhere;
		max-width: 100%;
	}

	.new-dest {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		flex-wrap: wrap;
		min-width: 0;
		margin: 0;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.new-pick {
		margin-top: 12px;
		min-height: 44px;
	}

	.new-footer {
		flex-shrink: 0;
		min-width: 0;
		padding: 4px 12px max(8px, var(--safe-bottom, 0px));
		box-sizing: border-box;
	}

	.new-footer-inner {
		width: 100%;
		max-width: 720px;
		margin: 0 auto;
		min-width: 0;
	}

	.cp-root {
		width: 100%;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.cp-start {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		min-width: 0;
		padding-top: 4px;
	}

	.cp-start .chip {
		flex: 1 1 auto;
		max-width: 100%;
		min-width: 0;
		box-sizing: border-box;
	}

	.cp-start .chip span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cp-start .chip :global(svg) {
		--icon-size: 16px;
	}

	.cp-start .chip.cp-ask {
		border-color: var(--line-strong);
		color: var(--brand-ink);
	}

	.cp-why {
		margin: 0;
		padding: 8px 4px;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.cp-att {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		max-height: 180px;
		overflow-y: auto;
		padding: 6px 0 8px;
		min-width: 0;
	}

	.att {
		display: flex;
		align-items: center;
		gap: 8px;
		max-width: 100%;
		min-width: 0;
		padding-left: 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
		box-sizing: border-box;
	}

	.att img {
		width: 40px;
		height: 40px;
		flex-shrink: 0;
		object-fit: cover;
		border-radius: var(--radius-sm);
	}

	.att-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13px;
	}

	.att-info small {
		font-size: 12px;
		line-height: 1.3;
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.att-info small.bad {
		color: var(--danger);
	}

	.att .spinner {
		width: 14px;
		height: 14px;
	}

	.att-remove {
		flex-shrink: 0;
		--icon-size: 16px;
	}

	.cp-pill {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		width: 100%;
		min-width: 0;
		padding: 4px;
		border: 1px solid var(--line);
		border-radius: 27px;
		background: var(--bg-raised);
		box-shadow: var(--shadow-dock);
		box-sizing: border-box;
	}

	.cp-pill:focus-within {
		border-color: var(--line-strong);
	}

	.cp-plus {
		border-radius: 50%;
		--icon-size: 22px;
	}

	.cp-input {
		flex: 1;
		min-width: 0;
		height: 44px;
		min-height: 44px;
		max-height: 337px;
		margin: 0;
		padding: 10px 4px;
		border: 0;
		border-radius: 0;
		background: none;
		resize: none;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-chat);
		line-height: 24px;
		overflow-y: auto;
		scrollbar-width: none;
		box-sizing: border-box;
	}

	.cp-input:focus {
		outline: none;
	}

	.cp-input::placeholder {
		color: var(--ink-faint);
		white-space: nowrap;
	}

	.cp-round {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		padding: 0;
		border: none;
		border-radius: 50%;
		cursor: pointer;
		-webkit-touch-callout: none;
		user-select: none;
		touch-action: manipulation;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out),
			scale var(--dur-fast) var(--ease-out);
	}

	.cp-send {
		background: var(--ink);
		color: var(--bg-base);
		--icon-size: 22px;
	}

	.cp-send:disabled {
		opacity: 0.28;
		cursor: default;
	}

	.cp-round:active:not(:disabled) {
		scale: 0.94;
	}

	.cp-round:focus-visible,
	.cp-queue-btn:focus-visible,
	.new-title:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.cp-tools {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		padding-top: 8px;
	}

	.cp-queue {
		display: flex;
		justify-content: flex-end;
		align-items: center;
		gap: 4px;
		min-width: 0;
	}

	.cp-queue-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		padding: 0 12px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
		--icon-size: 16px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}

	.cp-queue-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.cp-queue-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.cp-when {
		color: var(--brand-ink);
	}

	.cp-when:disabled {
		opacity: 0.35;
	}
</style>
