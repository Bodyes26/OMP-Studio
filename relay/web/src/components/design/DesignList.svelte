<!--
  DesignList.svelte — «Design e anteprime» del progetto (S22).
  Prima i design da scegliere con le miniature delle tavole, poi gli altri con
  stato e versione, poi le anteprime delle chat. Si aggiorna all'apertura, col
  pulsante in alto e quando arriva un nuovo stato dalla macchina.
-->
<script lang="ts">
	import { connection } from '../../connection.svelte.ts';
	import { designs, isPendingDesign } from '../../designs.svelte.ts';
	import { workSheet } from '../../work.svelte.ts';
	import { t } from '../../i18n.ts';
	import { IconChevronLeft, IconDesign, IconRefresh } from '../../icons.ts';
	import DesignWaitingCard from './DesignWaitingCard.svelte';
	import DesignRow from './DesignRow.svelte';
	import DesignPreviewRow from './DesignPreviewRow.svelte';

	const hostId = $derived(designs.hostId);
	const projectId = $derived(designs.projectId);
	const entry = $derived(designs.projectState(hostId, projectId));
	const all = $derived(entry.designs);
	const waiting = $derived(all.filter((design) => isPendingDesign(design)));
	const rest = $derived(all.filter((design) => !isPendingDesign(design)));
	const previews = $derived(entry.previews);
	const projectName = $derived(designs.projectName(hostId, projectId));
	const hostName = $derived(designs.hostName(hostId));
	const online = $derived(designs.isOnline(hostId));
	const supported = $derived(designs.supportsDesign(hostId));
	const loading = $derived(entry.loading);
	const empty = $derived(all.length === 0 && previews.length === 0);
	const canAsk = $derived(online && supported);

	let lastHost = '';
	let lastSeq = 0;
	let wasOnline = false;
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;

	// Lo stato della macchina cambia spesso: si ricarica l'elenco con calma,
	// solo quando la schermata e' visibile e dopo una breve pausa.
	$effect(() => {
		const seq = connection.hostStates[hostId]?.seq ?? 0;
		const nowOnline = designs.isOnline(hostId);
		if (hostId !== lastHost) {
			lastHost = hostId;
			lastSeq = seq;
			wasOnline = nowOnline;
			return;
		}
		const changed = seq !== lastSeq;
		const cameOnline = nowOnline && !wasOnline;
		lastSeq = seq;
		wasOnline = nowOnline;
		if (!nowOnline || !supported || !designs.isOpen || designs.screen !== 'list') return;
		if (!changed && !cameOnline) return;
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => {
			refreshTimer = null;
			void designs.refresh(hostId, projectId);
		}, 900);
	});

	$effect(() => () => {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = null;
	});

	function refresh(): void {
		if (!canAsk || loading) return;
		void designs.refresh(hostId, projectId);
	}

	function askInChat(): void {
		designs.close();
		workSheet.openNew({ hostId, projectId });
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		const target = event.target;
		if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;
		designs.close();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="design-page">
	<header class="bar">
		<button
			type="button"
			class="icon-btn"
			onclick={() => designs.close()}
			aria-label={t('previewBack')}
			title={t('previewBack')}
		>
			<IconChevronLeft size={24} />
		</button>
		<div class="bar-t">
			<strong>{t('designTitle')}</strong>
			{#if projectName}
				<small>{projectName}</small>
			{/if}
		</div>
		<button
			type="button"
			class="icon-btn"
			onclick={refresh}
			disabled={!canAsk || loading}
			aria-label={t('refreshApp')}
			title={t('refreshApp')}
		>
			{#if loading}
				<span class="spinner" aria-hidden="true"></span>
			{:else}
				<IconRefresh size={20} />
			{/if}
		</button>
	</header>

	{#if !supported || !online || entry.error}
		<div class="notices">
			{#if !supported}
				<p class="notice warn" role="status">{t('designUnsupported')}</p>
			{:else if !online}
				<p class="notice warn" role="status">
					{t('designMachineOffline', { machine: hostName || t('designList') })}
				</p>
			{/if}
			{#if entry.error}
				<p class="notice danger" role="alert">
					<span>{entry.error}</span>
					{#if canAsk}
						<button type="button" class="notice-action" onclick={refresh}>{t('retry')}</button>
					{/if}
				</p>
			{/if}
		</div>
	{/if}

	<div class="scroll">
		{#if loading && empty}
			<div class="loading-state" role="status">
				<span class="spinner"></span>
				<span>{t('designLoading')}</span>
			</div>
		{:else if empty}
			<div class="empty-state">
				<IconDesign size={38} />
				<strong>{t('designEmptyTitle')}</strong>
				<p>{t('designEmptyBody')}</p>
				{#if canAsk}
					<button type="button" class="ui-button ui-button-primary empty-btn" onclick={askInChat}>
						{t('designAskInChat')}
					</button>
				{/if}
			</div>
		{:else}
			{#if waiting.length > 0}
				<div class="label">{t('designToChoose')}</div>
				{#each waiting as design (design.id)}
					<DesignWaitingCard {hostId} {projectId} {design} />
				{/each}
			{/if}
			{#if rest.length > 0}
				<div class="label">{waiting.length > 0 ? t('designOthers') : t('designList')}</div>
				{#each rest as design (design.id)}
					<DesignRow {hostId} {projectId} {design} />
				{/each}
			{/if}
			{#if previews.length > 0}
				<div class="label">{t('designPreviews')}</div>
				{#each previews as preview (`${preview.laneId}:${preview.messageId}`)}
					<DesignPreviewRow {hostId} {projectId} {preview} />
				{/each}
			{/if}
		{/if}
	</div>
</div>

<style>
	.design-page {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		color: var(--ink);
		overflow: clip;
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 52px;
		padding: max(4px, env(safe-area-inset-top, 0px)) 8px 4px;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
	}

	.bar-t {
		flex: 1;
		min-width: 0;
		padding: 2px 4px;
	}

	.bar-t strong {
		display: block;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
		letter-spacing: -0.01em;
	}

	.bar-t small {
		display: block;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.icon-btn {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.spinner {
		width: 16px;
		height: 16px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	.notices {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 1px;
		border-bottom: 1px solid var(--line);
	}

	.notice {
		margin: 0;
		padding: 9px 16px;
		font-size: 13px;
		line-height: 1.4;
		display: flex;
		align-items: center;
		gap: 8px;
		overflow-wrap: anywhere;
	}

	.notice.warn {
		background: var(--warn-dim);
		color: var(--ink);
	}

	.notice.danger {
		background: var(--danger-dim);
		color: var(--ink);
	}

	.notice.danger span {
		flex: 1;
		min-width: 0;
	}

	.notice-action {
		flex: none;
		min-height: 44px;
		padding: 0 12px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font-weight: 600;
		cursor: pointer;
	}

	.notice-action:hover {
		background: var(--bg-hover);
	}

	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: clip;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding-bottom: calc(28px + env(safe-area-inset-bottom, 0px));
	}

	.label {
		padding: 16px 16px 6px;
		font-size: 13px;
		font-weight: 500;
		color: var(--ink-muted);
	}

	.loading-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 10px;
		min-height: 220px;
		color: var(--ink-muted);
		font-size: 14px;
	}

	.loading-state .spinner {
		width: 24px;
		height: 24px;
	}

	.empty-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		padding: 44px 24px;
		text-align: center;
		color: var(--ink-muted);
	}

	.empty-state > :global(svg) {
		color: var(--ink-muted);
	}

	.empty-state strong {
		font-size: 18px;
		font-weight: 650;
		color: var(--ink);
	}

	.empty-state p {
		margin: 0;
		font-size: 14px;
		line-height: 1.45;
		max-width: 300px;
	}

	.empty-btn {
		margin-top: 8px;
		min-height: 44px;
		padding: 0 18px;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
