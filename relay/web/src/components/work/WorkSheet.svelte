<!--
  WorkSheet.svelte — Pannello «Nuovo lavoro» / «Lavoro in coda» (Gate R48, R-REM-09…12).

  Un foglio che parte dal testo. Sotto: immagini e direttive, poi progetto e
  «Nuovo worktree» a meta' riga, poi ruolo e modello a tutta larghezza, una
  riga che dice dove partira' il lavoro e le due azioni. Gli stessi controlli
  modificano un lavoro in coda; programmazione, ordine ed eliminazione stanno
  nel menu ⋯. Le conferme di Studio per un nuovo worktree si rispondono qui.
  Montato una volta in App.svelte, sopra la chat.
-->
<script lang="ts">
	import { t } from '../../i18n.ts';
	import { workSheet, type WhenChoice } from '../../work.svelte.ts';
	import { connection } from '../../connection.svelte.ts';
	import { explainDestination, providerResetEstimate } from '../../work.ts';
	import MachineGlyph from '../MachineGlyph.svelte';
	import { getProjectStatus, sortProjects } from '../../projectHelpers.ts';
	import { formatScheduleLabel } from '../../schedule.ts';
	import ConfigChips from './ConfigChips.svelte';
	import { IconClose, IconMore, IconImage, IconCheck, IconChevronDown, IconSchedule } from '../../icons.ts';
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

	function openScheduleView(): void {
		const schedule = workSheet.task?.schedule;
		workSheet.when = schedule ? schedule.kind : 'manual';
		workSheet.atTime = workSheet.currentAtTime();
		workSheet.view = 'schedule';
	}

	function formatBytes(bytes: number | null): string {
		if (bytes === null) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

{#if workSheet.isOpen}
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
			aria-label={workSheet.view === 'quick' ? t('saveAsTaskTitle') : editing ? t('workEditTitle') : t('workNewTitle')}
			data-testid="work-sheet"
		>
			<div class="remote-grip" aria-hidden="true"></div>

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
							<span>· {quickImages === 1 ? t('chatImageCountSingular') : t('saveAsTaskImages', { count: quickImages })}</span>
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
						<h2 class="remote-sheet-title">{editing ? t('workEditTitle') : t('workNewTitle')}</h2>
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
						<input bind:this={fileInput} type="file" accept="image/*" multiple hidden onchange={pickFiles} />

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
								glyph={{ kind: workSheet.selectedMachine?.online ?? true ? 'remote' : 'offline' }}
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
						<h2 class="remote-sheet-title">{workSheet.pendingQueue ? t('saveAsTaskInto') : t('workProject')}</h2>
						<span class="remote-sheet-sub">{t('workOnMachine', { machine: workSheet.displayMachineName })}</span>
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
					<button type="button" disabled={workSheet.busy} onclick={() => (workSheet.view = 'menu')}>{t('workCancelBtn')}</button>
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
							{t('workCancelBtn')}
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
									<small>{file.category}{file.bytes !== null ? ` · ${formatBytes(file.bytes)}` : ''}</small>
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
						{t('workCancelBtn')}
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
		</div>
	</div>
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
		box-shadow: var(--shadow-dock), 0 0 0 2px color-mix(in oklab, var(--brand) 9%, transparent);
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
		min-height: 36px;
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
		min-height: 40px;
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
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.spinner {
		flex-shrink: 0;
	}
</style>
