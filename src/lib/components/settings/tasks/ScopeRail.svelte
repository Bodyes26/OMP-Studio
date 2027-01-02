<!-- Globale per primo, poi i progetti aperti come le tessere della barra, scorrevoli. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import { automaticProjectHue, THEMES } from '#lib/theme.ts';
	import { IconChevronLeft, IconChevronRight, IconGlobe } from '#lib/icons.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { hasOverrides, resetScope } from './taskScope.ts';

	let { projects, project, onSelect }: {
		projects: Project[];
		/** `null` e' l'ambito Globale. */
		project: Project | null;
		onSelect: (id: string | null) => void;
	} = $props();

	let tabs = $state<HTMLDivElement | null>(null);
	let overflow = $state(false);
	let atStart = $state(true);
	let atEnd = $state(false);
	let confirming = $state(false);

	function hue(p: Project): number {
		if (!p.canonicalProjectPath || p.colorMode === 'custom') return p.hue;
		return automaticProjectHue(THEMES[themeStore.current], p.canonicalProjectPath);
	}

	function measure(): void {
		if (!tabs) return;
		overflow = tabs.scrollWidth > tabs.clientWidth + 1;
		atStart = tabs.scrollLeft <= 1;
		atEnd = tabs.scrollLeft >= tabs.scrollWidth - tabs.clientWidth - 1;
	}

	function scroll(delta: number): void {
		tabs?.scrollBy({ left: delta, behavior: 'smooth' });
	}

	function wheel(event: WheelEvent): void {
		if (!tabs || !overflow || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
		event.preventDefault();
		tabs.scrollLeft += event.deltaY;
	}

	$effect(() => {
		const node = tabs;
		void projects.length;
		if (!node) return;
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		node.addEventListener('wheel', wheel, { passive: false });
		measure();
		return () => {
			observer.disconnect();
			node.removeEventListener('wheel', wheel);
		};
	});

	$effect(() => {
		void project?.id;
		tabs?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
</script>

<div class="scope">
	<div class="rail" role="group" aria-label={m.stg_tasks_scope_aria()}>
		<button type="button" class="tab" aria-pressed={!project} onclick={() => onSelect(null)}>
			<IconGlobe />{m.stg_tasks_scope_global()}
		</button>
		{#if overflow}
			<button type="button" class="nav" aria-label={m.stg_tasks_scope_prev()} disabled={atStart} onclick={() => scroll(-400)}><IconChevronLeft /></button>
		{/if}
		<div class="tabs" bind:this={tabs} onscroll={measure}>
			{#each projects as p (p.id)}
				<button type="button" class="tab" style="--proj-hue: {hue(p)}" aria-pressed={project?.id === p.id} title={p.name} onclick={() => onSelect(p.id)}>
					<i></i><code>{p.label ?? p.name.slice(0, 2).toUpperCase()}</code><b>{p.name}</b>
				</button>
			{/each}
		</div>
		{#if overflow}
			<button type="button" class="nav" aria-label={m.stg_tasks_scope_next()} disabled={atEnd} onclick={() => scroll(400)}><IconChevronRight /></button>
		{/if}
	</div>
	<div class="hint">
		{#if !project}
			{m.stg_tasks_scope_hint_global()}
		{:else if hasOverrides(project)}
			{m.stg_tasks_scope_hint_custom({ name: project.name })}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (confirming = true)}>{m.stg_tasks_reset_all()}</button>
		{:else}
			{m.stg_tasks_scope_hint_inherit()}
		{/if}
	</div>
</div>

<ConfirmDialog
	open={confirming}
	title={m.stg_tasks_reset_all_title()}
	message={m.stg_tasks_reset_all_body({ name: project?.name ?? '' })}
	confirmLabel={m.stg_tasks_reset_all()}
	onConfirm={() => { if (project) resetScope(project); confirming = false; }}
	onCancel={() => (confirming = false)}
/>

<style>
	.rail { display: flex; align-items: center; gap: 4px; min-width: 0; }
	.tabs { display: flex; flex: 1; gap: 4px; min-width: 0; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; }
	.tabs::-webkit-scrollbar { display: none; }
	.tab, .nav {
		display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 8px; height: 32px;
		border: 1px solid transparent; border-radius: var(--radius-md); background: transparent;
		color: var(--ink-muted); font: inherit; font-size: var(--text-body); white-space: nowrap; cursor: pointer;
		--icon-size: 15px;
	}
	.tab { padding: 0 10px; }
	.nav { width: 24px; padding: 0; }
	.nav:disabled { opacity: 0.3; cursor: default; }
	.tab:hover, .nav:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	.tab[aria-pressed='true'] { background: var(--bg-raised); border-color: var(--line); color: var(--ink); }
	.tab:focus-visible, .nav:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	i { width: 8px; height: 8px; border-radius: var(--radius-full); background: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--proj-hue)); }
	code { font: 600 var(--text-caption) var(--font-mono); color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--proj-hue)); }
	b { max-width: 145px; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
	.hint { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 28px; margin-top: 4px; color: var(--ink-muted); font-size: var(--text-label); }
</style>
