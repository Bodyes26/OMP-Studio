<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { trayUI } from './trayActions.svelte.ts';
	import { trayStore } from './trayStore.svelte.ts';
	import { trayErrorText, trayKindLabel } from './trayText.ts';
	import { deliverTrayItem } from './trayAttach.ts';
	import { isPhotoFile } from './tray.ts';

	const PREVIEW_LIMIT = 200_000;

	let imageUrl = $state<string | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const preview = $derived(trayUI.preview);
	const item = $derived(preview?.item ?? null);
	const bytes = $derived(preview?.bytes ?? null);

	const isImage = $derived(Boolean(item && (item.mimeType.startsWith('image/') || isPhotoFile(item.name, item.mimeType))));
	const isText = $derived(Boolean(item && !isImage && (
		item.kind === 'snippet'
		|| item.mimeType.startsWith('text/')
		|| /\.(txt|md|css|scss|js|ts|tsx|jsx|svelte|json|rs|toml|yml|yaml|ini|cfg|conf|html|xml|csv|log)$/i.test(item.name)
	)));

	const textPreview = $derived.by(() => {
		if (!bytes || !isText) return null;
		const slice = bytes.subarray(0, PREVIEW_LIMIT);
		return {
			text: new TextDecoder('utf-8', { fatal: false }).decode(slice),
			truncated: bytes.byteLength > PREVIEW_LIMIT
		};
	});

	$effect(() => {
		const current = bytes;
		const currentItem = item;
		if (!current || !currentItem || !isImage) {
			imageUrl = null;
			return;
		}
		const copy = new Uint8Array(current);
		const url = URL.createObjectURL(new Blob([copy.buffer], { type: currentItem.mimeType || 'image/png' }));
		imageUrl = url;
		return () => URL.revokeObjectURL(url);
	});

	$effect(() => {
		// Aprendo un altro contenuto l'errore del precedente non resta.
		void preview?.item.id;
		error = null;
	});

	$effect(() => {
		// Scaduto il contenuto, anche i byte gia' ritirati non restano visibili.
		const current = preview;
		if (!current) return;
		if (trayStore.remaining(current.item) <= 0) trayUI.closePreview();
	});

	async function attach(): Promise<void> {
		if (!item || !bytes || busy) return;
		busy = true;
		error = null;
		try {
			const target = deliverTrayItem(item, bytes);
			if (!target) {
				error = m.tray_attach_no_chat();
				return;
			}
			await trayStore.attached(item.id);
			machineAlertFeed.announce(m.tray_attached(), 'info');
			trayUI.closePreview();
		} catch (cause) {
			error = trayErrorText(cause);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog
	open={Boolean(preview)}
	title={m.tray_preview_title()}
	onClose={() => { if (!busy) trayUI.closePreview(); }}
	class="tray-preview"
	initialFocus="button.tray-preview-attach"
>
	{#snippet body()}
		{#if item && bytes}
			<div class="tray-preview-meta">
				<span class="tray-preview-name" title={item.name}>{item.name}</span>
				<span class="tray-preview-detail">
					{item.kind === 'snippet' ? m.tray_kind_snippet() : item.kind === 'photo' ? m.tray_kind_photo() : trayKindLabel(item.kind)}
					· {trayStore.bytes(bytes.byteLength)}
					· {m.tray_expires({ time: trayStore.countdown(item) })}
				</span>
			</div>
			{#if isImage && imageUrl}
				<div class="tray-preview-image">
					<img src={imageUrl} alt={m.tray_photo_preview({ name: item.name })} />
				</div>
			{:else if textPreview}
				<div class="tray-preview-text">
					<pre>{textPreview.text}</pre>
					{#if textPreview.truncated}
						<p class="tray-preview-note">{m.tray_preview_truncated()}</p>
					{/if}
				</div>
			{:else}
				<p class="tray-preview-ready">{m.tray_preview_ready()}</p>
			{/if}
			{#if error}<p class="tray-error" role="alert">{error}</p>{/if}
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" disabled={busy} onclick={() => trayUI.closePreview()}>
			{m.common_close()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-secondary"
			disabled={busy || !item}
			onclick={() => { if (item) trayUI.openSave(item); }}
		>
			{m.tray_save()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-primary tray-preview-attach"
			disabled={busy || !item}
			onclick={() => void attach()}
		>
			{m.tray_attach()}
		</button>
	{/snippet}
</Dialog>

<style>
	.tray-preview-meta {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.tray-preview-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-body);
	}
	.tray-preview-detail {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}
	.tray-preview-image {
		display: grid;
		place-items: center;
		max-height: 46vh;
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
	}
	.tray-preview-image img {
		max-width: 100%;
		max-height: 46vh;
		object-fit: contain;
	}
	.tray-preview-text {
		max-height: 46vh;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
	}
	.tray-preview-text pre {
		margin: 0;
		padding: 10px;
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.tray-preview-note {
		margin: 0;
		padding: 6px 10px;
		border-top: 1px solid var(--line);
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}
	.tray-preview-ready {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-body);
		line-height: 1.45;
	}
	.tray-error {
		margin: 0;
		padding: 6px 8px;
		border: 1px solid color-mix(in oklch, var(--danger) 35%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 9%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
</style>
