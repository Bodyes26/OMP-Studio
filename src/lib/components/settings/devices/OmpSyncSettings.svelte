<!-- Impostazioni di omp in comune con un altro computer (R-MI-42). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { categories, ompSync, type Category } from '#lib/backend/ompSync.svelte.ts';
	import type { LinkedMachine } from '#lib/backend/link.svelte.ts';
	import { modelSettingsStore, STANDARD_ROLES } from '#lib/stores/modelSettings.svelte.ts';
	import { IconCheck, IconGitCompare, IconRefresh } from '#lib/icons.ts';
	import Fold from './Fold.svelte';

	let { peer }: { peer: LinkedMachine } = $props();
	let error = $state('');
	let saving = $state(false);
	let chosen = $state<boolean | null>(null);
	const enabled = $derived(ompSync.preferences.categories[peer.id] ?? []);
	const conflicts = $derived(ompSync.conflicts.filter((c) => c.machine === peer.id));
	const failure = $derived(error || ompSync.errors[peer.id] || ompSync.errors.local || '');
	const labels: Record<Category, () => string> = {
		roles: m.omp_sync_roles,
		general: m.omp_sync_general,
		agents: m.omp_sync_agents,
		skills: m.omp_sync_skills,
		rules: m.omp_sync_rules,
		mcp: m.omp_sync_mcp,
		free: m.omp_sync_free
	};
	const known = $derived(modelSettingsStore.knownSelectorsFor());
	const roles = $derived(modelSettingsStore.configFor()?.modelRoles ?? {});
	const unavailable = $derived(
		STANDARD_ROLES.map((role) => roles[role.id]).filter(
			(model): model is string => Boolean(model) && known.size > 0 && !known.has(model) && !known.has(model.replace(/:[^/:]+$/, ''))
		)
	);
	/** Si apre da se' quando c'e' qualcosa da decidere. */
	const open = $derived(chosen ?? (conflicts.length > 0 || Boolean(ompSync.errors[peer.id])));

	async function perform(action: () => Promise<void>) {
		if (saving) return;
		saving = true;
		error = '';
		try { await action(); } catch (reason) { error = String(reason); }
		finally { saving = false; }
	}
</script>

<Fold
	title={m.stg_devices_sync_title()}
	meta={enabled.length ? m.stg_devices_sync_count({ count: enabled.length, total: categories.length }) : m.stg_devices_sync_none()}
	bind:open={() => open, (value) => { chosen = value; }}
>
	<p class="dv-text">{m.stg_devices_sync_text({ name: peer.name })}</p>
	<div class="chips" role="group" aria-label={m.stg_devices_sync_title()}>
		{#each categories as category (category)}
			<button type="button" class="ui-chip" aria-pressed={enabled.includes(category)} disabled={saving} onclick={() => void perform(() => ompSync.enable(peer.id, category, !enabled.includes(category)))}>
				{#if enabled.includes(category)}<IconCheck />{/if}{labels[category]()}
			</button>
		{/each}
	</div>
	{#if enabled.includes('roles')}
		<p class="dv-warn">{m.omp_sync_roles_free_local()}</p>
		<p class="dv-text">{m.omp_sync_pinned()}</p>
		<div class="chips" role="group" aria-label={m.omp_sync_pinned()}>
			{#each STANDARD_ROLES as role (role.id)}
				{@const pinned = ompSync.preferences.pinned.includes(role.id)}
				<button type="button" class="ui-chip" aria-pressed={pinned} disabled={saving} onclick={() => void perform(() => ompSync.pin(role.id, !pinned))}>
					{#if pinned}<IconCheck />{/if}{role.id}
				</button>
			{/each}
		</div>
		{#each unavailable as model, index (index)}
			<p class="dv-warn">{m.omp_sync_unavailable({ model })}</p>
		{/each}
	{/if}
	{#each conflicts as conflict (conflict.id)}
		<section aria-label={conflict.here.key || conflict.here.category}>
			<strong><IconGitCompare />{m.omp_sync_conflict({ file: conflict.here.key || conflict.here.category })}</strong>
			<div class="versions">
				<div><small>{m.stg_devices_this_computer()}</small><pre>{conflict.here.text ?? m.omp_sync_deleted()}</pre></div>
				<div><small>{peer.name}</small><pre>{conflict.there.text ?? m.omp_sync_deleted()}</pre></div>
			</div>
			<div class="dv-actions">
				<button type="button" class="ui-button ui-button-secondary" disabled={saving || ompSync.busy} onclick={() => void perform(() => ompSync.resolve(conflict, true))}>{m.omp_sync_keep_here()}</button>
				<button type="button" class="ui-button ui-button-secondary" disabled={saving || ompSync.busy} onclick={() => void perform(() => ompSync.resolve(conflict, false))}>{m.omp_sync_keep_there({ machine: peer.name })}</button>
			</div>
		</section>
	{/each}
	<div class="dv-actions">
		<button type="button" class="ui-button ui-button-secondary" disabled={saving || ompSync.busy || !peer.online || !enabled.length} onclick={() => void perform(() => ompSync.sync(peer.id))}><IconRefresh />{m.omp_sync_now()}</button>
	</div>
	{#if failure}<p class="dv-error" role="alert">{failure}</p>{/if}
</Fold>

<style>
	.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	section { display: flex; flex-direction: column; gap: var(--space-2); }
	strong { display: flex; align-items: center; gap: 8px; font-size: var(--text-label); }
	.versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	pre { margin: 4px 0 0; padding: 8px; border-radius: var(--radius-md); background: var(--bg-sunken); font-size: var(--text-caption); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
