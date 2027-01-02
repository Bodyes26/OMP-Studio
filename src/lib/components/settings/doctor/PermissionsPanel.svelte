<!-- I permessi di macOS con il loro stato vero e come concederli. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconRefresh } from '#lib/icons.ts';
	import { PERMISSIONS, shownState, stateLabel } from './permissions.ts';
	import type { PermissionItem } from '#lib/stores/doctor.svelte.ts';

	let { items, restartNeeded, skipped, onOpenPane, onGuide }: {
		items: PermissionItem[];
		restartNeeded: string[];
		skipped: string[];
		/** Apre il pannello di Sistema del permesso. */
		onOpenPane: (id: string) => void;
		/** Avvia la guida per i permessi indicati. */
		onGuide: (ids: string[]) => void;
	} = $props();

	const rows = $derived(PERMISSIONS.map((meta) => {
		const state = items.find((item) => item.id === meta.id)?.state ?? 'unknown';
		return { meta, state, shown: shownState(meta.id, state, restartNeeded, skipped) };
	}));
	const missing = $derived(rows.filter((row) => row.meta.recommended && row.state === 'denied').map((row) => row.meta.id));
</script>

<div class="perms">
	<p class="intro">{m.stg_dr_pm_intro()}</p>
	<ul>
		{#each rows as row (row.meta.id)}
			{@const Icon = row.meta.icon}
			<li>
				<span class="icon"><Icon /></span>
				<span class="copy">
					<strong>{row.meta.label()}</strong>
					<small>{row.meta.detail(row.state)}</small>
				</span>
				{#if row.shown === 'granted'}
					<em class="on"><IconCheck />{stateLabel(row.shown)}</em>
				{:else if row.shown === 'restart'}
					<em class="restart"><IconRefresh />{stateLabel(row.shown)}</em>
				{:else if row.shown === 'denied' || row.shown === 'skipped'}
					<button type="button" class="ui-button ui-button-secondary" class:primary={row.shown === 'denied' && row.meta.recommended} onclick={() => onGuide([row.meta.id])}>{m.stg_dr_pm_grant()}</button>
				{:else}
					<button type="button" class="link" onclick={() => onOpenPane(row.meta.id)}>{m.stg_dr_pm_check()}</button>
				{/if}
			</li>
		{/each}
	</ul>
	{#if missing.length > 0}
		<div class="actions"><button type="button" class="ui-button ui-button-primary" onclick={() => onGuide(missing)}>{m.stg_dr_perm_fix()}</button></div>
	{/if}
</div>

<style>
	.perms { display: flex; flex-direction: column; gap: 12px; }
	.intro { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	ul { display: flex; flex-direction: column; gap: 0; margin: 0; padding: 0; list-style: none; }
	li { display: flex; align-items: center; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--line); }
	li:last-child { border-bottom: 0; }
	.icon { display: inline-flex; flex: none; color: var(--ink-muted); --icon-size: 16px; }
	.copy { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
	strong { font-size: var(--text-label); font-weight: 500; }
	small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	em { display: inline-flex; align-items: center; gap: 5px; flex: none; font-style: normal; font-size: var(--text-caption); --icon-size: 13px; }
	.on { color: var(--success); }
	.restart { color: var(--warn); }
	.link { flex: none; border: 0; background: none; padding: 4px 0; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; }
	.link:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
	.actions { display: flex; gap: 8px; }
</style>
