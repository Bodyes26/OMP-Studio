<!--
	Anteprima della barra: nomi, sigle, colori e ordine sono quelli veri; code e avvisi sono un
	esempio dichiarato, perche' senza non si vedrebbe l'effetto delle scelte.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconChevronLeft, IconChevronRight, IconLoop, IconTasks } from '#lib/icons.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { automaticProjectHue, THEMES } from '#lib/theme.ts';

	type Mark = 'idle' | 'finished' | 'attention';
	const SAMPLE_QUEUE = 3;

	const bar = $derived(settingsStore.projectBar);
	const projects = $derived(projectOrder.unified.filter((p) => p.canonicalProjectPath));
	let chosenId = $state<string | null>(null);
	const active = $derived(
		projects.find((p) => p.id === (chosenId ?? projectStore.activeId)) ?? projects[0]
	);
	const realActive = $derived(projects.find((p) => p.id === projectStore.activeId) ?? projects[0]);

	// Con l'ordine per priorita' chi attende una risposta deve stare per primo anche nell'esempio.
	const marks = $derived.by(() => {
		const others = projects.filter((p) => p.id !== active?.id);
		const order: Mark[] = bar.order === 'priority' ? ['attention', 'finished'] : ['finished', 'attention'];
		return new Map<string, Mark>(order.flatMap((mark, i) => (others[i] ? [[others[i].id, mark]] : [])));
	});

	let rail = $state<HTMLDivElement | null>(null);
	let stage = $state<HTMLDivElement | null>(null);
	let peek = $state<{ project: Project; left: number } | null>(null);
	let peekTimer: ReturnType<typeof setTimeout> | undefined;

	const hue = (p: Project) =>
		p.colorMode === 'custom' ? p.hue : automaticProjectHue(THEMES[themeStore.current], p.canonicalProjectPath!);
	const code = (p: Project) => p.label ?? p.name.slice(0, 2).toUpperCase();
	const stateLabel = (mark: Mark) =>
		mark === 'attention' ? m.topbar_agent_state_attention()
			: mark === 'finished' ? m.topbar_agent_state_finished()
				: m.topbar_agent_state_idle();
	const queuedFor = (p: Project) => (p.id === active?.id ? SAMPLE_QUEUE : 0);

	function hidePeek(): void {
		clearTimeout(peekTimer);
		peek = null;
	}

	function showPeek(project: Project, tile: HTMLElement): void {
		hidePeek();
		peekTimer = setTimeout(() => {
			if (!stage) return;
			const box = stage.getBoundingClientRect();
			const left = Math.max(0, Math.min(tile.getBoundingClientRect().left - box.left, box.width - 250));
			peek = { project, left };
		}, 270);
	}

	$effect(() => () => clearTimeout(peekTimer));
</script>

{#if active}
	<div class="preview">
		<div class="stage" bind:this={stage}>
			<div class="bar">
				{#if bar.label === 'name'}
					<button type="button" class="arrow" aria-label={m.stg_pb_scroll_left()} onclick={() => rail?.scrollBy({ left: -260, behavior: 'smooth' })}><IconChevronLeft /></button>
				{/if}
				<div class="rail" bind:this={rail} onscroll={hidePeek}>
					{#each projects as p (p.id)}
						{@const mark = marks.get(p.id) ?? 'idle'}
						{@const queued = queuedFor(p)}
						<button
							type="button"
							class="tile"
							style:--proj-hue={hue(p)}
							aria-pressed={p.id === active.id}
							aria-label={`${p.name}, ${stateLabel(mark)}, ${m.topbar_queue_count_label({ count: queued })}`}
							onclick={() => { chosenId = p.id; hidePeek(); }}
							onmouseenter={(event) => showPeek(p, event.currentTarget)}
							onmouseleave={hidePeek}
							onfocus={(event) => showPeek(p, event.currentTarget)}
							onblur={hidePeek}
							onkeydown={(event) => {
								if (event.key === 'Escape' && peek) {
									event.stopPropagation();
									hidePeek();
								}
							}}
						>
							{#if bar.showAgentDot && mark !== 'idle'}
								<b class="flag {mark}" aria-hidden="true">{mark === 'attention' ? '!' : '✓'}</b>
							{:else}
								<i class="dot" aria-hidden="true"></i>
							{/if}
							<code>{code(p)}</code>
							{#if p.id === active.id || bar.label === 'name'}<span class="name">{p.name}</span>{/if}
							{#if queued > 0 && bar.queueBadge === 'dot'}
								<i class="queue-dot" aria-hidden="true"></i>
							{:else if queued > 0 && bar.queueBadge !== 'off'}
								<span class="queue" class:ready={bar.queueBadge === 'count-state'} aria-hidden="true">{bar.queueBadge === 'count-state' ? '▸' : ''}{queued}</span>
							{/if}
						</button>
					{/each}
				</div>
				{#if bar.label === 'name'}
					<button type="button" class="arrow" aria-label={m.stg_pb_scroll_right()} onclick={() => rail?.scrollBy({ left: 260, behavior: 'smooth' })}><IconChevronRight /></button>
				{/if}
				<span class="total"><IconTasks />{m.stg_pb_queue_chip()} <b>{SAMPLE_QUEUE}</b></span>
			</div>
			{#if peek}
				{@const mark = marks.get(peek.project.id) ?? 'idle'}
				{@const queued = queuedFor(peek.project)}
				<div class="peek" style:left={`${peek.left}px`} role="tooltip">
					<strong>{peek.project.name}</strong>
					<small>{stateLabel(mark)} · {queued > 0 ? m.topbar_queue_count_label({ count: queued }) : m.stg_pb_queue_empty()}</small>
					{#if bar.showQueuePeek && queued > 0}
						{#each [m.stg_pb_sample_task_1(), m.stg_pb_sample_task_2(), m.stg_pb_sample_task_3()] as task (task)}
							<span class="task"><IconTasks />{task}</span>
						{/each}
					{/if}
				</div>
			{/if}
		</div>
		<div class="hint">
			<small>{m.stg_pb_preview_hint()}</small>
			{#if realActive && realActive.id !== active.id}
				<button type="button" onclick={() => (chosenId = null)}><IconLoop />{realActive.name}</button>
			{/if}
		</div>
	</div>
{:else}
	<p class="empty">{m.stg_pb_preview_empty()}</p>
{/if}

<style>
	.stage { position: relative; }
	.bar { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.rail { display: flex; flex: 1; gap: 4px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
	.rail::-webkit-scrollbar { display: none; }
	.tile { display: flex; align-items: center; flex: none; gap: 7px; min-height: 32px; padding: 6px 9px; border: 0; border-radius: var(--radius-md); background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-label); white-space: nowrap; cursor: pointer; }
	.tile:hover, .tile:focus-visible { background: var(--bg-hover); outline: none; }
	.tile[aria-pressed='true'] { background: var(--bg-raised); box-shadow: inset 0 0 0 1px var(--line); color: var(--ink); }
	.tile code { color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--proj-hue)); font-family: var(--font-mono); font-size: var(--text-caption); font-weight: 600; }
	.name { max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
	.dot { width: 8px; height: 8px; border-radius: var(--radius-full); background: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue)); }
	.flag { width: 8px; font-family: var(--font-mono); font-size: 12px; font-weight: 800; line-height: 1; text-align: center; }
	.flag.attention { color: var(--warn); }
	.flag.finished { color: var(--ink-muted); }
	.queue { color: var(--ink-faint); font-family: var(--font-mono); font-size: var(--text-caption); font-weight: 700; font-variant-numeric: tabular-nums; }
	.queue.ready { color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--proj-hue)); }
	.queue-dot { width: 6px; height: 6px; border-radius: var(--radius-sm); background: var(--ink-faint); }
	.arrow { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 20px; min-height: 24px; padding: 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); cursor: pointer; }
	.arrow:hover { background: var(--bg-hover); color: var(--ink); }
	.total { display: flex; align-items: center; flex: none; gap: 6px; padding-left: 12px; border-left: 1px solid var(--line); color: var(--ink-muted); font-size: var(--text-label); --icon-size: 13px; }
	.total b { color: var(--ink); font-family: var(--font-mono); font-weight: 500; }
	.peek { position: absolute; z-index: 1; top: 52px; display: flex; flex-direction: column; gap: 4px; width: 250px; padding: 12px 14px; box-sizing: border-box; border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-raised); box-shadow: var(--shadow-overlay); font-size: var(--text-label); pointer-events: none; }
	.peek small { color: var(--ink-muted); }
	.task { display: flex; align-items: center; gap: 7px; margin-top: 4px; --icon-size: 13px; }
	.hint { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-top: 8px; color: var(--ink-muted); font-size: var(--text-label); }
	.hint button { display: inline-flex; align-items: center; flex: none; gap: 5px; padding: 3px 6px; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); font: inherit; cursor: pointer; --icon-size: 13px; }
	.hint button:hover { background: var(--bg-hover); color: var(--ink); }
	.empty { margin: 0; padding: 16px; border: 1px dashed var(--line-strong); border-radius: var(--radius-lg); color: var(--ink-muted); font-size: var(--text-label); text-align: center; }
</style>
