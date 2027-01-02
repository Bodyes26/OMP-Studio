<!-- Registro delle azioni remote (R-MI-39), letto solo quando si apre. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import type { LinkedMachine } from '#lib/backend/link.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Select from '#lib/ui/Select.svelte';
	import { IconRefresh } from '#lib/icons.ts';
	import Fold from './Fold.svelte';

	/** Voce del registro delle azioni remote, come la scrive `link/audit.rs`. */
	interface AuditEntry {
		at: number;
		machineId: string;
		machineName: string;
		action: string;
		projectId?: string;
		projectName?: string;
	}

	const PAGE = 30;

	let { peer }: { peer: LinkedMachine } = $props();

	let open = $state(false);
	// «here»: cosa ha fatto `peer` su questa macchina (registro locale);
	// «there»: cosa e' stato fatto su `peer`, letto dal suo registro.
	let side = $state<'here' | 'there'>('here');
	let entries = $state<AuditEntry[]>([]);
	let project = $state('');
	let loading = $state(false);
	let error = $state('');
	let all = $state(false);

	const projects = $derived.by(() => {
		const seen = new Map<string, string>();
		for (const entry of entries) if (entry.projectId) seen.set(entry.projectId, entry.projectName ?? entry.projectId);
		return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
	});
	const visible = $derived(project ? entries.filter((entry) => entry.projectId === project) : entries);
	const shown = $derived(all ? visible : visible.slice(0, PAGE));

	let loadToken = 0;

	async function load(): Promise<void> {
		// Vale solo l'ultima richiesta: l'altro lato puo' rispondere dopo.
		const token = ++loadToken;
		loading = true;
		error = '';
		try {
			const next = side === 'here'
				? await invoke<AuditEntry[]>('link_audit', { machineId: peer.id }, { machine: LOCAL_MACHINE })
				: await invoke<AuditEntry[]>('link_audit', {}, { machine: peer.id });
			if (token !== loadToken) return;
			entries = next;
			if (project && !entries.some((entry) => entry.projectId === project)) project = '';
		} catch (reason) {
			if (token !== loadToken) return;
			entries = [];
			error = reason instanceof Error ? reason.message : String(reason);
		} finally {
			if (token === loadToken) loading = false;
		}
	}

	$effect(() => {
		if (!open) return;
		void side;
		void peer.online;
		void load();
	});

	function when(at: number): string {
		return i18n.formatDate(at, { dateStyle: 'short', timeStyle: 'short' });
	}
</script>

<Fold title={m.devices_activity()} bind:open>
	<div class="dv-actions">
		<Segmented
			boxed
			ariaLabel={m.stg_devices_direction()}
			value={side}
			options={[
				{ value: 'here' as const, label: m.instances_activity_here({ name: peer.name }) },
				{ value: 'there' as const, label: m.instances_activity_there({ name: peer.name }), disabled: !peer.online }
			]}
			onChange={(value) => { side = value; all = false; }}
		/>
		<Select
			ariaLabel={m.instances_activity_project_filter()}
			value={project}
			options={[{ value: '', label: m.instances_activity_all_projects() }, ...projects.map(([value, label]) => ({ value, label }))]}
			onChange={(value) => { project = value; }}
		/>
		<button type="button" class="ui-button ui-button-ghost" disabled={loading} onclick={() => void load()}><IconRefresh />{m.instances_activity_refresh()}</button>
	</div>
	{#if error}
		<p class="dv-error" role="alert">{error}</p>
	{:else if loading && entries.length === 0}
		<p class="dv-text">{m.instances_activity_loading()}</p>
	{:else if visible.length === 0}
		<p class="dv-text">{m.instances_activity_empty()}</p>
	{:else}
		<ol>
			{#each shown as entry, index (index)}
				<li>
					<time datetime={new Date(entry.at).toISOString()}>{when(entry.at)}</time>
					<code>{entry.action}</code>
					{#if entry.projectName ?? entry.projectId}<span>{entry.projectName ?? entry.projectId}</span>{/if}
					{#if side === 'there'}<span>{m.instances_activity_from({ name: entry.machineName })}</span>{/if}
				</li>
			{/each}
		</ol>
		{#if visible.length > shown.length}
			<div><button type="button" class="ui-button ui-button-ghost" onclick={() => (all = true)}>{m.stg_devices_show_all({ count: visible.length })}</button></div>
		{/if}
	{/if}
</Fold>

<style>
	ol { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
	li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 4px 0; font-size: var(--text-label); }
	time, span { color: var(--ink-muted); font-variant-numeric: tabular-nums; }
	code { font-family: var(--font-mono); font-size: var(--text-caption); }
</style>
