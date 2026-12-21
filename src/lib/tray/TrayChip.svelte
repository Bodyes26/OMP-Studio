<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IconDownload, IconSend } from '#lib/icons.ts';
	import { trayStore } from './trayStore.svelte.ts';
	import { trayUI } from './trayActions.svelte.ts';

	let initialized = false;
	const seen = new Set<string>();

	onMount(() => {
		void trayStore.start();
		return () => trayStore.destroy();
	});

	const pendingItems = $derived(trayStore.incoming.filter((item) => item.status === 'pending'));
	const pending = $derived(pendingItems.length);
	const active = $derived(trayStore.activeCount);
	const visible = $derived(linkStore.status.enabled || active > 0);

	// Un arrivo nuovo apre il pannello una volta, come avviso per ritirarlo.
	$effect(() => {
		if (!trayStore.ready) return;
		const current = pendingItems;
		if (!initialized) {
			initialized = true;
			for (const item of current) seen.add(item.id);
			if (current.length > 0 && !trayUI.panelOpen && !trayUI.sendOpen && !trayUI.preview && !trayUI.saveItem) {
				trayUI.openPanel();
			}
			return;
		}
		let arrived = false;
		for (const item of current) {
			if (seen.has(item.id)) continue;
			seen.add(item.id);
			arrived = true;
		}
		if (arrived && !trayUI.panelOpen && !trayUI.sendOpen && !trayUI.preview && !trayUI.saveItem) {
			trayUI.openPanel();
		}
	});

	const label = $derived(
		pending > 0
			? m.tray_chip_pending({ count: pending })
			: active > 0
				? m.tray_chip_count({ count: active })
				: m.tray_chip_label()
	);
	const tip = $derived(
		pending > 0 ? m.tray_chip_tip_pending({ count: pending }) : m.tray_chip_title()
	);

	function toggle(): void {
		if (trayUI.panelOpen) trayUI.closePanel();
		else trayUI.openPanel();
	}
</script>

{#if visible}
	<Tooltip text={tip} placement="top">
		<button
			type="button"
			class="statusbar-chip brand tray-chip"
			class:pending={pending > 0}
			aria-haspopup="dialog"
			aria-expanded={trayUI.panelOpen}
			aria-label={tip}
			onclick={(event) => {
				event.stopPropagation();
				toggle();
			}}
		>
			{#if pending > 0}<IconDownload />{:else}<IconSend />{/if}
			<span class="chip-label">{label}</span>
		</button>
	</Tooltip>
{/if}

<style>
	/* Stessa sagoma degli altri chip della barra di stato: lo stile del
	   genitore non attraversa il confine del componente. */
	.statusbar-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 20px;
		max-width: 240px;
		padding: 0 6px;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		cursor: pointer;
		transition: var(--transition-control);
	}
	.statusbar-chip .chip-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.statusbar-chip:hover {
		color: var(--ink);
		background: var(--bg-hover);
		border-color: var(--line);
	}
	.statusbar-chip:focus-visible {
		outline: none;
		border-color: var(--brand);
		box-shadow: 0 0 0 1px var(--brand);
	}
	.statusbar-chip.brand {
		color: var(--brand-ink);
		border-color: var(--brand-dim);
	}
	.statusbar-chip.brand:hover {
		border-color: var(--brand);
		color: var(--ink);
	}
	.tray-chip {
		gap: 5px;
	}
	.tray-chip.pending {
		color: var(--ink);
		border-color: color-mix(in srgb, var(--brand) 45%, var(--line));
		background: color-mix(in oklch, var(--brand) 10%, transparent);
	}
	.tray-chip :global(svg) {
		--icon-size: 12px;
	}
</style>
