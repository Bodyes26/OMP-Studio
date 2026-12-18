<script lang="ts">
	import { tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeft, IconChevronDown, IconColumns3, IconSparkles } from '#lib/icons.ts';
	import type { StudioTask } from '#lib/stores/taskSerialization.ts';
	import TaskHomeRow from './TaskHomeRow.svelte';
	import {
		TASK_HOME_VISIBLE_LIMIT,
		buildTaskHomeView,
		selectedQueuedIds,
		suggestTaskHome,
		type TaskHomeGroup,
		type TaskHomeKind,
		type TaskHomeSuggestion
	} from '../taskHome.ts';

	interface TaskHomeProps {
		/** Solo i task in coda del progetto attivo. */
		tasks: StudioTask[];
		expanded: boolean;
		selected: string[];
		hasDraft: boolean;
		onEdit: (id: string) => void;
		onRun: (id: string, shiftKey: boolean) => void;
		onOpenImage: (data: string, mimeType: string) => void;
		onPrepare: (kind: TaskHomeKind, ids: string[]) => void;
	}

	let {
		tasks,
		expanded = $bindable(false),
		selected = $bindable<string[]>([]),
		hasDraft,
		onEdit,
		onRun,
		onOpenImage,
		onPrepare
	}: TaskHomeProps = $props();

	let selecting = $state(false);
	let rootEl = $state<HTMLElement | null>(null);
	const collapsed = new SvelteSet<string>();
	const uid = $props.id();

	const view = $derived(buildTaskHomeView(tasks));
	type Section = Pick<TaskHomeGroup, 'id' | 'label' | 'count' | 'tasks' | 'taskIds'>;
	const sections = $derived.by(() => {
		const groups: Section[] = view.groups.filter(group => group.affinity);
		const other = view.groups.filter(group => !group.affinity).flatMap(group => group.tasks);
		if (other.length) groups.push({
			id: 'other', label: groups.length ? m.home_other() : m.home_saved(),
			count: other.length, tasks: other, taskIds: other.map(task => task.id)
		});
		return groups;
	});
	const selectedSet = $derived(new Set(selected));
	const multi = $derived(selecting || selected.length > 0);
	const suggestion = $derived(suggestTaskHome(view, { hasDraft, hasSelection: multi }));
	const visible = $derived(
		view.reason === 'few' ? view.ranked : view.ranked.slice(0, TASK_HOME_VISIBLE_LIMIT)
	);
	const visibleIds = $derived(new Set(visible.map((task) => task.id)));
	const topics = $derived.by(() =>
		view.reason !== 'few'
			? view.groups
					.map((group) => ({
						group,
						remaining: group.taskIds.filter((id) => !visibleIds.has(id)).length
					}))
					.filter((entry) => entry.remaining > 0 && entry.group.affinity)
					.slice(0, 5)
			: []
	);
	const reasonText = $derived.by(() => {
		if (view.reason === 'few') return m.home_board_reason_few({ count: view.counts.total });
		if (view.reason === 'scheduled') {
			return m.home_board_reason_scheduled({ count: view.counts.total });
		}
		if (view.reason === 'numerous') {
			return m.home_board_reason_numerous({ count: view.counts.total });
		}
		return '';
	});

	// I task possono partire o sparire mentre sono selezionati: la selezione
	// perde solo gli id non più in coda e conserva gli altri.
	$effect(() => {
		const next = selectedQueuedIds(view.tasks, selected);
		if (next.length !== selected.length || next.some((id, index) => id !== selected[index])) {
			selected = next;
		}
	});

	function toggleSelecting() {
		if (selecting || selected.length > 0) {
			selecting = false;
			selected = [];
		} else {
			selecting = true;
		}
	}

	function toggleTask(id: string) {
		selecting = false;
		if (selected.includes(id)) {
			selected = selected.filter((taskId) => taskId !== id);
		} else {
			selected = selectedQueuedIds(view.tasks, [...selected, id]);
		}
	}

	function groupState(group: Section) {
		let chosen = 0;
		for (const id of group.taskIds) if (selectedSet.has(id)) chosen++;
		return {
			all: chosen === group.taskIds.length,
			some: chosen > 0 && chosen < group.taskIds.length
		};
	}

	function toggleGroup(group: Section) {
		selecting = true;
		const all = group.taskIds.every((id) => selectedSet.has(id));
		if (all) {
			const removing = new Set(group.taskIds);
			selected = selected.filter((id) => !removing.has(id));
		} else {
			selected = selectedQueuedIds(view.tasks, [...selected, ...group.taskIds]);
		}
	}

	function prepare(kind: TaskHomeKind) {
		const ids = selectedQueuedIds(view.tasks, selected);
		if (!ids.length) return;
		if (kind !== 'discuss' && ids.length < 2) return;
		onPrepare(kind, ids);
		selecting = false;
	}

	function prepareSuggestion(item: TaskHomeSuggestion) {
		onPrepare(item.kind, item.ids.slice());
	}

	function toggleGroupOpen(id: string) {
		if (collapsed.has(id)) collapsed.delete(id);
		else collapsed.add(id);
	}

	async function revealGroup(id: string) {
		collapsed.delete(id);
		expanded = true;
		await tick();
		const sections = rootEl?.querySelectorAll<HTMLElement>('[data-home-group]') ?? [];
		const target = Array.from(sections).find((element) => element.dataset.homeGroup === id);
		if (!target) return;
		target.scrollIntoView({ block: 'nearest' });
		target.querySelector<HTMLButtonElement>('.home-group-toggle')?.focus({ preventScroll: true });
	}
</script>

{#if view.mode !== 'empty'}
	<section class="task-home" aria-label={m.home_board_aria()} bind:this={rootEl}>
		<div class="home-head">
			<span class="home-title">
				{expanded ? m.home_board_title_board() : view.reason === 'few' ? m.home_saved() : m.home_board_title_resume()}
			</span>
			<small class="home-reason">{reasonText}</small>
			{#if view.counts.scheduled > 0 && view.reason !== 'scheduled'}
				<small class="home-scheduled">
					{m.home_board_scheduled_count({ count: view.counts.scheduled })}
				</small>
			{/if}
			<span class="home-spacer"></span>
			<div class="home-head-actions">
				<button
					type="button"
					class="home-btn"
					class:is-accent={multi}
					aria-pressed={multi}
					onclick={toggleSelecting}
				>
					{multi ? m.home_board_done() : m.home_board_select()}
				</button>
				<button
					type="button"
					class="home-btn"
					class:is-accent={expanded}
					aria-expanded={expanded}
					aria-controls={`${uid}-body`}
					onclick={() => (expanded = !expanded)}
				>
					{#if expanded}
						<IconArrowLeft aria-hidden="true" />
					{:else}
						<IconColumns3 aria-hidden="true" />
					{/if}
					{expanded ? m.home_board_collapse() : m.home_board_expand()}
				</button>
			</div>
		</div>

		<div id={`${uid}-body`} class="home-body">
			{#if expanded}
				<div class="home-board">
					{#each sections as group, groupIndex (group.id)}
						{@const isCollapsed = collapsed.has(group.id)}
						{@const selection = groupState(group)}
						{@const panelId = `${uid}-group-${groupIndex}`}
						{@const label = group.label || m.home_board_untitled()}
						<section class="home-group" data-home-group={group.id}>
							<div class="home-group-head">
								{#if multi}
									<input
										type="checkbox"
										class="ui-checkbox"
										checked={selection.all}
										indeterminate={selection.some}
										aria-label={m.home_board_select_group_aria({ label })}
										onchange={() => toggleGroup(group)}
									/>
								{/if}
								<button
									type="button"
									class="home-group-toggle"
									aria-expanded={!isCollapsed}
									aria-controls={panelId}
									onclick={() => toggleGroupOpen(group.id)}
								>
									<span
										class="home-group-chevron"
										class:is-collapsed={isCollapsed}
										aria-hidden="true"
									>
										<IconChevronDown />
									</span>
									<span class="home-group-label" title={label}>{label}</span>
									<small class="home-group-count">{group.count}</small>
								</button>
							</div>
							<!-- Il pannello resta nel DOM e si piega in altezza: l'id di
							     aria-controls non resta mai pendente e la chiusura e' fluida. -->
							<div
								id={panelId}
								class="home-group-fold"
								class:tray-in={!isCollapsed}
								class:tray-out={isCollapsed}
								class:is-collapsed={isCollapsed}
								aria-hidden={isCollapsed}
								inert={isCollapsed}
							>
								<div class="home-group-items tray-fold-inner">
									{#each group.tasks as task (task.id)}
										<TaskHomeRow
											{task}
											board={true}
											{hasDraft}
											selecting={multi}
											selected={selectedSet.has(task.id)}
											onToggle={() => toggleTask(task.id)}
											onEdit={() => onEdit(task.id)}
											onRun={(shiftKey) => onRun(task.id, shiftKey)}
											{onOpenImage}
										/>
									{/each}
								</div>
							</div>
						</section>
					{/each}
				</div>
			{:else}
				<div class="home-recent">
					{#each visible as task (task.id)}
						<TaskHomeRow
							{task}
							board={false}
							{hasDraft}
							selecting={multi}
							selected={selectedSet.has(task.id)}
							onToggle={() => toggleTask(task.id)}
							onEdit={() => onEdit(task.id)}
							onRun={(shiftKey) => onRun(task.id, shiftKey)}
							{onOpenImage}
						/>
					{/each}
				</div>
				{#if topics.length > 0}
					<div class="home-topics">
						{#each topics as entry (entry.group.id)}
							{@const label = entry.group.label || m.home_board_untitled()}
							<button
								type="button"
								class="home-topic"
								title={label}
								aria-label={m.home_board_reveal_group({
									label,
									count: entry.remaining
								})}
								onclick={() => revealGroup(entry.group.id)}
							>
								<span class="home-topic-icon" aria-hidden="true"><IconColumns3 /></span>
								<span class="home-topic-label">{label}</span>
								<small class="home-topic-count">+{entry.remaining}</small>
							</button>
						{/each}
					</div>
				{/if}
			{/if}
		</div>

		{#if selected.length > 0}
			<div class="home-actions" role="group" aria-label={m.home_board_actions_aria()}>
				<span class="home-actions-count">
					{m.home_board_selected_count({ count: selected.length })}
				</span>
				<button
					type="button"
					class="ui-button ui-button-secondary"
					aria-label={m.home_board_prepare_discuss_aria()}
					onclick={() => prepare('discuss')}
				>
					{m.home_board_prepare_discuss()}
				</button>
				{#if selected.length > 1}
					<button
						type="button"
						class="ui-button ui-button-secondary"
						aria-label={m.home_board_prepare_compare_aria()}
						onclick={() => prepare('compare')}
					>
						{m.home_board_prepare_compare()}
					</button>
					<button
						type="button"
						class="ui-button ui-button-primary"
						aria-label={m.home_board_prepare_merge_aria()}
						onclick={() => prepare('merge')}
					>
						{m.home_board_prepare_merge()}
					</button>
				{/if}
			</div>
		{:else if suggestion}
			<div class="home-suggest" role="group" aria-label={m.home_board_suggestion_region_aria()}>
				<button
					type="button"
					class="home-suggest-btn"
					aria-label={m.home_board_suggest_aria({ count: suggestion.count })}
					onclick={() => prepareSuggestion(suggestion)}
				>
					<IconSparkles aria-hidden="true" />
					<span>
						{suggestion.kind === 'merge'
							? m.home_board_suggest_merge({
									count: suggestion.count,
									term: suggestion.term
								})
							: m.home_board_suggest_compare({
									count: suggestion.count,
									term: suggestion.term
								})}
					</span>
				</button>
			</div>
		{/if}
	</section>
{/if}

<style>
	.task-home {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
		container-type: inline-size;
		margin-top: var(--space-4);
		/* Spazio sotto la barra sticky per non coprire l'ultima riga. */
		padding-bottom: var(--space-2);
	}

	.home-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		padding: 0 var(--space-1);
	}

	.home-title {
		font-size: var(--text-label);
		font-weight: 550;
		color: var(--ink);
	}

	.home-reason,
	.home-scheduled {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.home-scheduled {
		color: var(--brand-ink);
		white-space: nowrap;
	}

	.home-spacer {
		flex: 1 1 var(--space-2);
	}

	.home-head-actions {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
	}

	.home-btn,
	.home-topic,
	.home-group-toggle,
	.home-suggest-btn {
		border: 0;
		background: transparent;
		font: inherit;
		cursor: pointer;
		color: var(--ink-muted);
		border-radius: var(--radius-sm);
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.home-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 26px;
		padding: 4px 7px;
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.home-btn :global(svg) {
		flex: none;
		width: 14px;
		height: 14px;
	}

	.home-btn:hover,
	.home-topic:hover,
	.home-group-toggle:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.home-btn.is-accent {
		color: var(--brand-ink);
	}

	.home-btn:focus-visible,
	.home-topic:focus-visible,
	.home-group-toggle:focus-visible,
	.home-suggest-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.home-body {
		min-width: 0;
	}

	.home-recent,
	.home-group-items {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.home-board {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
		gap: var(--space-3);
		align-items: start;
		min-width: 0;
	}

	.home-group {
		min-width: 0;
	}

	.home-group-head {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}

	.home-group-toggle {
		flex: 1;
		min-width: 0;
		min-height: 30px;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 4px;
		text-align: left;
		color: var(--ink);
	}

	.home-group-chevron {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.home-group-chevron :global(svg) {
		width: 14px;
		height: 14px;
	}

	.home-group-chevron.is-collapsed {
		transform: rotate(-90deg);
	}

	/* Con le animazioni spente il pannello chiuso resta piegato a 0fr. */
	@media (prefers-reduced-motion: reduce) {
		.home-group-fold.is-collapsed {
			grid-template-rows: 0fr;
			opacity: 0;
		}
	}

	:global(:root[data-animations='false']) .home-group-fold.is-collapsed {
		grid-template-rows: 0fr;
		opacity: 0;
	}

	.home-group-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-body);
		font-weight: 550;
		letter-spacing: -0.01em;
	}

	.home-group-count {
		flex: none;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.home-topics {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
		gap: 2px var(--space-2);
		margin-top: var(--space-1);
	}

	.home-topic {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		min-height: 30px;
		padding: 6px;
		text-align: left;
		font-size: var(--text-label);
	}

	.home-topic-icon {
		display: inline-flex;
		flex: none;
		color: var(--ink-faint);
	}

	.home-topic-icon :global(svg) {
		width: 14px;
		height: 14px;
	}

	.home-topic-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
	}

	.home-topic-count {
		flex: none;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.home-actions {
		position: sticky;
		bottom: var(--space-2);
		z-index: var(--z-sticky);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		padding: var(--space-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-dock);
	}

	.home-actions-count {
		margin-right: auto;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.home-suggest {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.home-suggest-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 30px;
		max-width: 100%;
		padding: 6px 10px;
		border-radius: var(--radius-md);
		background: var(--bg-base);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		text-align: left;
	}

	.home-suggest-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.home-suggest-btn :global(svg) {
		flex: none;
		width: 14px;
		height: 14px;
		color: var(--brand-ink);
	}

	.home-suggest-btn span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	@container (max-width: 420px) {
		.home-head {
			align-items: flex-start;
		}
		.home-head-actions {
			margin-left: auto;
		}
	}

	@media (pointer: coarse) {
		.home-btn,
		.home-topic,
		.home-group-toggle,
		.home-suggest-btn {
			min-height: 44px;
		}
	}
</style>
