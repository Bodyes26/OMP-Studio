<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { trayUI } from './trayActions.svelte.ts';
	import { trayStore } from './trayStore.svelte.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { machineAlertFeed } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { deliverTrayItem } from './trayAttach.ts';
	import { trayErrorText, trayKindLabel } from './trayText.ts';
	import {
		IconAttach,
		IconFile,
		IconFileImage,
		IconFileText,
		IconSave,
		IconSend,
		IconTrash
	} from '#lib/icons.ts';

	let busyId = $state<string | null>(null);
	let error = $state<string | null>(null);

	const incoming = $derived(trayStore.incoming);
	const outgoing = $derived(trayStore.outgoing);
	const used = $derived(trayStore.usedBytes);
	const max = $derived(trayStore.maxBytes);
	const percent = $derived(max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0);
	const disabled = $derived(busyId !== null);

	async function run(itemId: string, action: () => Promise<void>): Promise<void> {
		if (busyId !== null) return;
		busyId = itemId;
		error = null;
		try {
			await action();
		} catch (cause) {
			error = trayErrorText(cause);
		} finally {
			busyId = null;
		}
	}

	async function take(item: (typeof incoming)[number]): Promise<void> {
		await run(item.id, async () => {
			const bytes = await trayStore.take(item.id);
			trayUI.openPreview(item, bytes);
		});
	}

	async function attach(item: (typeof incoming)[number]): Promise<void> {
		await run(item.id, async () => {
			const bytes = await trayStore.take(item.id);
			const target = deliverTrayItem(item, bytes);
			if (!target) {
				error = m.tray_attach_no_chat();
				return;
			}
			await trayStore.attached(item.id);
			if (trayUI.preview?.item.id === item.id) trayUI.closePreview();
			machineAlertFeed.announce(m.tray_attached(), 'info');
		});
	}

	async function discard(item: (typeof incoming)[number]): Promise<void> {
		await run(item.id, async () => {
			await trayStore.discard(item.id);
			if (trayUI.preview?.item.id === item.id) trayUI.closePreview();
		});
	}

	async function cancel(item: (typeof outgoing)[number]): Promise<void> {
		await run(item.id, () => trayStore.cancel(item.id));
	}
</script>

<Dialog
	open={trayUI.panelOpen}
	title={m.tray_title()}
	onClose={() => { if (!disabled) trayUI.closePanel(); }}
	class="tray-panel"
	initialFocus="button.tray-new-send"
>
	{#snippet body()}
		<p class="tray-sub">{m.tray_subtitle()}</p>
		<div class="tray-usage">
			<div class="tray-usage-row">
				<span>{m.tray_used({ used: trayStore.bytes(used), max: trayStore.bytes(max) })}</span>
				<span class="tray-usage-pct">{percent}%</span>
			</div>
			<div class="tray-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={m.tray_used_aria()}>
				<span class="tray-meter-fill" style:width="{percent}%"></span>
			</div>
		</div>

		{#if error}
			<p class="tray-error" role="alert">{error}</p>
		{/if}

		<section class="tray-section" aria-labelledby="tray-incoming-title">
			<div class="tray-section-head">
				<h3 id="tray-incoming-title">{m.tray_section_incoming()}</h3>
				{#if incoming.length > 0}<span class="tray-count">{incoming.length}</span>{/if}
			</div>
			{#if incoming.length === 0}
				<p class="tray-empty">{m.tray_empty_incoming()}</p>
			{:else}
				<div class="tray-list">
					{#each incoming as item (item.id)}
						<div class="tray-row" class:pending={item.status === 'pending'}>
							<span class="tray-kind" aria-hidden="true">
								{#if item.kind === 'photo'}<IconFileImage />{:else if item.kind === 'snippet'}<IconFileText />{:else}<IconFile />{/if}
							</span>
							<div class="tray-main">
								<div class="tray-name" title={item.name}>{item.name}</div>
								<div class="tray-meta">
									{m.tray_from({ machine: machineName(item.peerId) })} · {trayKindLabel(item.kind)} · {trayStore.bytes(item.size)}
								</div>
								<div class="tray-meta tray-expiry">
									{m.tray_expires({ time: trayStore.countdown(item) })}
									· <span class="tray-status">{item.status === 'taken' ? m.tray_taken() : m.tray_pending()}</span>
								</div>
							</div>
							<div class="tray-actions">
								<button
									type="button"
									class="ui-button ui-button-sm ui-button-primary"
									disabled={disabled}
									onclick={() => void take(item)}
								>
									{#if item.status === 'taken'}{m.tray_preview()}{:else}{m.tray_take()}{/if}
								</button>
								<button
									type="button"
									class="ui-button ui-button-sm ui-button-secondary"
									disabled={disabled}
									onclick={() => trayUI.openSave(item)}
								>
									<IconSave /> {m.tray_save()}
								</button>
								<button
									type="button"
									class="ui-button ui-button-sm ui-button-secondary"
									disabled={disabled}
									onclick={() => void attach(item)}
								>
									<IconAttach /> {m.tray_attach()}
								</button>
								<button
									type="button"
									class="ui-button ui-button-sm ui-button-ghost tray-discard"
									disabled={disabled}
									aria-label={m.tray_discard_aria({ name: item.name })}
									title={m.tray_discard()}
									onclick={() => void discard(item)}
								>
									<IconTrash />
								</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</section>

		<section class="tray-section" aria-labelledby="tray-outgoing-title">
				<div class="tray-section-head">
					<h3 id="tray-outgoing-title">{m.tray_section_outgoing()}</h3>
					<span class="tray-count">{outgoing.length}</span>
				</div>
				<div class="tray-list">
					{#each outgoing as item (item.id)}
						<div class="tray-row">
							<span class="tray-kind" aria-hidden="true">
								{#if item.kind === 'photo'}<IconFileImage />{:else if item.kind === 'snippet'}<IconFileText />{:else}<IconFile />{/if}
							</span>
							<div class="tray-main">
								<div class="tray-name" title={item.name}>{item.name}</div>
								<div class="tray-meta">
									{m.tray_to({ machine: machineName(item.peerId) })} · {trayKindLabel(item.kind)} · {trayStore.bytes(item.size)}
								</div>
								<div class="tray-meta tray-expiry">
									{m.tray_sent_pending()} · {m.tray_expires({ time: trayStore.countdown(item) })}
								</div>
							</div>
							<div class="tray-actions">
								<button
									type="button"
									class="ui-button ui-button-sm ui-button-ghost"
									disabled={disabled}
									onclick={() => void cancel(item)}
								>
									{m.tray_cancel()}
								</button>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{#if outgoing.length === 0}
			<p class="tray-empty">{m.tray_empty_outgoing()}</p>
		{/if}
	{/snippet}
	{#snippet footer()}
		<button type="button" class="ui-button ui-button-ghost" disabled={disabled} onclick={() => trayUI.closePanel()}>
			{m.common_close()}
		</button>
		<button type="button" class="ui-button ui-button-primary tray-new-send" disabled={disabled} onclick={() => trayUI.openSend(null)}>
			<IconSend /> {m.tray_new()}
		</button>
	{/snippet}
</Dialog>

<style>
	:global(.dialog-surface.tray-panel) {
		max-width: 680px;
	}
	.tray-sub {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-usage {
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.tray-usage-row {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}
	.tray-usage-pct {
		color: var(--ink-faint);
	}
	.tray-meter {
		height: 4px;
		border-radius: var(--radius-full);
		background: var(--bg-sunken);
		overflow: hidden;
	}
	.tray-meter-fill {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--brand);
		transition: width var(--dur-fast) var(--ease-out);
	}
	.tray-error {
		margin: 0;
		padding: 7px 9px;
		border: 1px solid color-mix(in oklch, var(--danger) 35%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 9%, var(--bg-raised));
		color: var(--ink);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-section {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.tray-section-head {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.tray-section-head h3 {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 560;
		letter-spacing: 0.02em;
	}
	.tray-count {
		min-width: 18px;
		padding: 0 5px;
		border-radius: var(--radius-full);
		background: var(--bg-active);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	.tray-empty {
		margin: 0;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.45;
	}
	.tray-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.tray-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		padding: 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}
	.tray-row.pending {
		border-color: color-mix(in oklch, var(--brand) 32%, var(--line));
	}
	.tray-kind {
		display: grid;
		place-items: center;
		flex: none;
		width: 28px;
		height: 28px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink-muted);
		--icon-size: 15px;
	}
	.tray-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.tray-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
		font-size: var(--text-body);
		font-weight: 540;
	}
	.tray-meta {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.tray-expiry {
		font-variant-numeric: tabular-nums;
	}
	.tray-status {
		color: var(--ink-faint);
	}
	.tray-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 4px;
		flex: none;
		max-width: 46%;
	}
	.tray-actions :global(.ui-button) {
		white-space: nowrap;
	}
	.tray-discard {
		color: var(--ink-faint);
	}
	.tray-discard:hover:not(:disabled) {
		color: var(--danger);
	}
	.tray-new-send {
		gap: 5px;
	}
	@media (max-width: 560px) {
		.tray-row {
			flex-wrap: wrap;
		}
		.tray-actions {
			max-width: none;
			width: 100%;
			justify-content: flex-start;
		}
	}
</style>
