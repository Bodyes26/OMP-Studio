<!--
	Studio in miniatura su una conversazione. Usa i token del tema attivo, le
	misure vere (quota, indicatori) e la stessa griglia di `panelPlacement`.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconArrowUp, IconAttach, IconChevronDown, IconFileText, IconFolder, IconGitBranch, IconPlus, IconSearch, IconSettings
	} from '#lib/icons.ts';
	import { resolveLayout, panelPlacement } from '#lib/panelGeometry.ts';
	import { activeQuotaStore } from '#lib/stores/activeQuota.svelte.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Meter from '#lib/ui/Meter.svelte';
	import QuotaChip from '../../quota/QuotaChip.svelte';
	import QuotaLimitRow from '../../quota/QuotaLimitRow.svelte';

	let { low, limitsOpen, replay, onToggleLimits }: {
		/** Quota di esempio sotto la soglia di avviso. */
		low: boolean;
		limitsOpen: boolean;
		/** Ogni incremento rifa' comparire la risposta. */
		replay: number;
		onToggleLimits: () => void;
	} = $props();

	let width = $state(0);
	let height = $state(0);
	const chip = $derived(settingsStore.appearance.quotaChip);
	const percent = $derived(low ? 24 : 72);
	const order = $derived(settingsStore.general.columnOrder);
	const vertical = $derived(resolveLayout(settingsStore.general.layoutMode, width, height) === 'vertical');
	const grid = $derived(panelPlacement(order, vertical, 88, 1, vertical ? 96 : 150));

	const TREE = [
		{ name: 'demo-app', depth: 0, folder: true },
		{ name: 'src', depth: 1, folder: true },
		{ name: 'tasks', depth: 2, folder: true },
		{ name: 'form.ts', depth: 3 },
		{ name: 'store.ts', depth: 3 },
		{ name: 'weekly.ts', depth: 3, here: true },
		{ name: 'routes', depth: 1, folder: true },
		{ name: 'package.json', depth: 1 }
	];
	const CODE = [
		"import type { Task } from './store';",
		'',
		'export const WEEK = 7;',
		'',
		'export function weekly(',
		'  tasks: Task[],',
		'  today: Date',
		') {',
		'  return tasks.filter((task) =>',
		'    task.due >= today);',
		'}'
	];
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />

<div class="studio" role="group" aria-label={m.stg_appearance_preview()}>
	<div class="top">
		<span class="lights" aria-hidden="true"><i></i><i></i><i></i></span>
		<b class="project" aria-hidden="true">demo-app <IconGitBranch /> 1</b>
		<span aria-hidden="true"><IconPlus /></span>
		<span class="settings" aria-hidden="true"><IconSettings /> {m.stg_appearance_preview_settings()}</span>
		<span class="chip">
			<QuotaChip
				showProvider={chip.showProvider}
				alwaysShowPct={chip.alwaysShowPct}
				semanticColors={chip.semanticColors}
				status={low ? 'warn' : 'ok'}
				remainingPct={percent}
				shortName={activeQuotaStore.info.shortName || 'Anthropic'}
				hasLimits
				ariaLabel={m.stg_appearance_limits()}
				title={m.stg_appearance_limits()}
				onclick={onToggleLimits}
			/>
		</span>
	</div>
	<div class="branches" aria-hidden="true"><b>main</b><span><IconGitBranch /> lane-2</span><IconPlus /></div>
	<div class="desk" aria-hidden="true" style:grid-template-columns={grid.columns} style:grid-template-rows={grid.rows}>
		<div class="files" style:grid-column={grid.files.column} style:grid-row={grid.files.row}>
			<div class="tabs"><b>{m.stg_appearance_preview_files()}</b><span>{m.stg_appearance_preview_git()}</span><span>{m.stg_appearance_preview_queue()}</span></div>
			<div class="filter"><IconSearch /> {m.stg_appearance_preview_filter()}</div>
			{#each TREE as node (node.name)}
				<div class="node" class:here={node.here} style:padding-left="{6 + node.depth * 7}px">
					{#if node.folder}<IconFolder />{:else}<IconFileText />{/if}
					{node.name}
				</div>
			{/each}
		</div>
		<div class="editor" style:grid-column={grid.editor.column} style:grid-row={grid.editor.row}>
			<div class="tabs"><span>form.ts</span><b>weekly.ts</b></div>
			<div class="code">
				{#each CODE as line, i (i)}<div><span>{i + 1}</span>{line}</div>{/each}
			</div>
		</div>
		<div class="chat" style:grid-column={grid.agent.column} style:grid-row={grid.agent.row}>
			<div class="bubble">{m.stg_appearance_preview_request()}</div>
			<div class="trace">{m.stg_appearance_preview_worked()} <em>+38</em> <s>−3</s></div>
			{#key replay}
				<p class:play={replay > 0}>{m.stg_appearance_preview_reply()}</p>
			{/key}
			<div class="hints"><span>{m.stg_appearance_preview_continue()}</span><span>{m.stg_appearance_preview_explain()}</span></div>
			<div class="compose">
				<div class="context"><Meter value={0.2} cells={20} /> 20%</div>
				<div class="prompt">{m.stg_appearance_preview_prompt()}</div>
				<div class="bar"><span>Chat</span><IconChevronDown /><IconAttach /><span class="send"><IconArrowUp /></span></div>
			</div>
		</div>
	</div>
	{#if limitsOpen}
		<aside class="pop" class:quota-semantic={settingsStore.appearance.quotaPopover.semanticColors} aria-label={m.stg_appearance_limits()}>
			<strong>{m.stg_appearance_limits()}</strong>
			<QuotaLimitRow
				label={m.stg_appearance_limit_hours()}
				remainingPercent={percent}
				tone={low ? 'warn' : 'ok'}
				resetCountdown={m.quota_reset_in_hours({ hours: 3, min: 21 })}
			/>
			<QuotaLimitRow
				label={m.stg_appearance_limit_days()}
				remainingPercent={46}
				tone="ok"
				resetCountdown={m.quota_reset_in_days({ days: 4, hours: 2 })}
			/>
		</aside>
	{/if}
</div>

<style>
	.studio { position: relative; min-width: 0; overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--radius-md); background: var(--bg-base); color: var(--ink); font-size: 8px; line-height: 1.5; --icon-size: 8px; user-select: none; }
	.top, .branches { display: flex; align-items: center; gap: 8px; padding: 0 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
	.top { height: 24px; }
	.branches { height: 16px; color: var(--ink-muted); }
	.lights { display: flex; gap: 3px; }
	.lights i { width: 6px; height: 6px; border-radius: 50%; background: var(--line-strong); }
	.project { padding: 1px 6px; border-radius: var(--radius-sm); background: var(--bg-active); }
	.settings { margin-left: auto; color: var(--ink-muted); }
	.chip { display: flex; zoom: 0.75; }
	.desk { display: grid; height: 220px; background: var(--line); }
	.files, .editor, .chat { min-width: 0; min-height: 0; overflow: hidden; white-space: nowrap; }
	.files { background: var(--bg-raised); }
	.editor { background: var(--bg-sunken); }
	.chat { display: flex; flex-direction: column; gap: 5px; padding: 8px; background: var(--bg-base); white-space: normal; }
	.tabs { display: flex; gap: 7px; padding: 3px 7px; border-bottom: 1px solid var(--line); color: var(--ink-muted); }
	.tabs b { color: var(--ink); box-shadow: 0 1px 0 var(--brand-ink); }
	.filter { padding: 2px 7px; color: var(--ink-faint); }
	.node { display: flex; align-items: center; gap: 3px; }
	.node.here { background: var(--bg-active); }
	.code { padding: 4px 0; font-family: var(--font-mono); white-space: pre; }
	.code span { display: inline-block; width: 20px; padding-right: 6px; text-align: right; color: var(--ink-faint); }
	.bubble { align-self: flex-end; max-width: 85%; padding: 5px 8px; border-radius: var(--radius-md); background: var(--bg-raised); }
	.trace { color: var(--ink-muted); }
	.trace em { font-style: normal; color: var(--success); }
	.trace s { text-decoration: none; color: var(--danger); }
	p { margin: 0; }
	.play { animation: appear var(--dur-slow) var(--ease-out); }
	@keyframes appear { from { opacity: 0; filter: blur(4px); translate: 0 5px; } }
	@media (prefers-reduced-motion: reduce) { .play { animation: none; } }
	:global(:root[data-animations='false']) .play { animation: none; }
	.hints { display: flex; gap: 10px; margin-top: auto; color: var(--ink-muted); }
	.compose { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-raised); }
	.context { display: flex; align-items: center; justify-content: flex-end; gap: 4px; color: var(--ink-muted); }
	.context :global(.meter) { zoom: 0.65; }
	.prompt { color: var(--ink-faint); }
	.bar { display: flex; align-items: center; gap: 4px; }
	.send { display: inline-flex; margin-left: auto; padding: 2px; border-radius: 50%; background: var(--brand); color: var(--bg-base); }
	.pop { position: absolute; top: 24px; right: 6px; display: flex; flex-direction: column; gap: 6px; width: 250px; padding: 10px; border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-overlay); zoom: 0.8; }
	.pop strong { font-size: var(--text-label); }
</style>
