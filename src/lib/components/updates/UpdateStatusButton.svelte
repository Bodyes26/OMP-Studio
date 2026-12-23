<!--
  Versioni di Studio e omp nella barra in basso, con un solo avviso alla volta
  (AGG-002): apre gli aggiornamenti, o le novita' se e' cio' che annuncia.
-->
<script lang="ts">
	import { badgeReveal } from '#lib/agent/motion.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ompUpdater } from '#lib/stores/ompUpdater.svelte.ts';
	import { ompVersionStore } from '#lib/stores/ompVersion.svelte.ts';
	import { studioUpdaterStore, formatVersion } from '#lib/stores/studioUpdater.svelte.ts';
	import { updateCenter } from '#lib/stores/updateCenter.svelte.ts';
	import { waitReasonText } from '#lib/updates/waitReasonText.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	const phase = $derived(updateCenter.phase);
	const busy = $derived(phase === 'checking' || phase === 'running' || phase === 'restarting');

	interface Notice { text: string; tone: 'accent' | 'error' | 'quiet'; news?: true }
	const notice = $derived.by<Notice | null>(() => {
		if (studioUpdaterStore.remoteNotice) return { text: studioUpdaterStore.remoteNotice, tone: 'quiet' };
		switch (phase) {
			case 'restarting': return { text: m.updates_restarting(), tone: 'quiet' };
			case 'running': return {
				text: studioUpdaterStore.isDownloading
					? `${Math.floor(studioUpdaterStore.downloadProgress?.percentage ?? 0)}%`
					: m.updates_bar_installing_omp(),
				tone: 'quiet'
			};
			case 'busy': return { text: m.updates_waiting({ reasons: waitReasonText(updateCenter.waiting) }), tone: 'quiet' };
			case 'ready': return { text: m.updates_restart(), tone: 'accent' };
			case 'error': return { text: m.updates_bar_error(), tone: 'error' };
		}
		if (ompUpdater.required) return { text: m.updates_omp_required({ version: ompUpdater.required }), tone: 'error' };
		if (updateCenter.studioChange) return { text: formatVersion(updateCenter.studioChange.to, { compact: true }), tone: 'accent' };
		if (updateCenter.ompChange) return { text: `omp ${updateCenter.ompChange.to}`, tone: 'accent' };
		if (updateCenter.unread > 0) return { text: m.updates_bar_unread({ count: updateCenter.unread }), tone: 'accent', news: true };
		return null;
	});
</script>

<Tooltip text={m.updates_title()}>
	<button
		type="button"
		class="versions"
		aria-busy={busy}
		onclick={() => (notice?.news ? updateCenter.showNews() : updateCenter.show())}
	>
		{#if busy}
			<span class="mark" transition:badgeReveal={{ duration: 160, blur: 2 }}><StatusMark status="running" /></span>
		{/if}
		<span>Studio {formatVersion(studioUpdaterStore.currentVersion, { compact: true })}</span>
		<span>omp {ompVersionStore.current ?? ''}</span>
		{#if notice}
			<span class="notice {notice.tone}" transition:badgeReveal>
				{#if notice.tone === 'accent'}<i aria-hidden="true"></i>{/if}{notice.text}
			</span>
		{/if}
	</button>
</Tooltip>

<style>
	.versions {
		display: inline-flex;
		align-items: center;
		gap: 12px;
		height: 20px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-faint);
		font: 450 11px/1 var(--font-ui);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
	}
	.versions:hover { color: var(--ink); background: var(--bg-hover); }
	.versions:focus-visible { outline: 2px solid var(--brand-ink); outline-offset: -1px; }
	.mark { display: inline-flex; flex-shrink: 0; }
	.notice { display: inline-flex; align-items: center; gap: 6px; max-width: 320px; overflow: hidden; text-overflow: ellipsis; font-weight: 600; color: var(--ink); }
	.notice.quiet { font-weight: 450; color: var(--ink-muted); }
	.notice.error { color: var(--danger); }
	i { width: 6px; height: 6px; border-radius: var(--radius-full); background: var(--brand-ink); }
</style>
