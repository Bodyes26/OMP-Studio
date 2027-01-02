<!--
	Riga «nome e spiegazione a sinistra, controllo a destra». Passa al controllo
	gli id di etichetta e spiegazione, cosi' il nome accessibile non si ripete.
-->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';

	let { label, detail, icon: Icon, disabled = false, control, extra, below }: {
		label: string;
		detail?: string;
		icon?: Component;
		disabled?: boolean;
		control?: Snippet<[{ labelId: string; detailId: string | undefined }]>;
		/** Spiegazione con tasti o collegamenti, al posto di `detail`. */
		extra?: Snippet;
		/** Contenuto a tutta larghezza sotto la riga. */
		below?: Snippet;
	} = $props();
	const id = $props.id();
	const detailId = $derived(detail || extra ? `${id}-detail` : undefined);
</script>

<div class="row" class:disabled>
	<div class="line">
		{#if Icon}<span class="icon"><Icon /></span>{/if}
		<div class="copy">
			<span class="label" {id}>{label}</span>
			{#if extra}<span class="detail" id={detailId}>{@render extra()}</span>
			{:else if detail}<span class="detail" id={detailId}>{detail}</span>{/if}
		</div>
		{#if control}<div class="control">{@render control({ labelId: id, detailId })}</div>{/if}
	</div>
	{#if below}{@render below()}{/if}
</div>

<style>
	.row { border-bottom: 1px solid var(--line); }
	.row:last-child { border-bottom: 0; }
	.line { display: flex; align-items: center; gap: 18px; min-height: 52px; padding: 11px 0; box-sizing: border-box; }
	.icon { display: inline-flex; margin-right: -6px; color: var(--ink-muted); --icon-size: 16px; }
	.copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
	.label { font-size: var(--text-body); font-weight: 500; }
	.detail { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; text-wrap: pretty; }
	.detail :global(kbd) { font-family: var(--font-mono); font-size: 10.5px; }
	.control { display: flex; align-items: center; gap: var(--space-2); flex: none; max-width: 65%; }
	.disabled .label, .disabled .detail { color: var(--ink-faint); }
</style>
