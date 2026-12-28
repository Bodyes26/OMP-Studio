<script lang="ts">
	/**
	 * Comando Git in corso e suo esito (RAM-028): che cosa sta facendo, da
	 * quanto, e com'e' finito. L'esito positivo si ritira da solo dopo essere
	 * stato a vista; un errore resta finche' non lo si chiude o si riprova.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconChevronDown, IconClose } from '#lib/icons.ts';
	import { chatReveal, trayFold } from '#lib/agent/motion.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import type { GitWork, GitWorkKey } from '#lib/stores/gitWork.svelte.ts';

	let { work }: { work: GitWork } = $props();

	const NOTICE_MS = 8000;
	/** Sotto questa durata il tempo trascorso sarebbe solo rumore. */
	const ELAPSED_FROM_S = 3;

	const labels: Record<GitWorkKey, () => string> = {
		commit: m.gitcol_running_commit,
		commit_push: m.gitcol_running_commit,
		publish: m.gitcol_running_publish,
		push: m.gitcol_running_push,
		pull: m.gitcol_running_pull,
		fetch: m.gitcol_running_fetch,
		merge: m.gitcol_running_merge,
		delete: m.gitcol_running_delete,
		base: m.gitcol_running_base,
		pr_create: m.gitcol_running_pr_create,
		pr_merge: m.gitcol_running_pr_merge,
		operation: m.gitcol_running_operation
	};

	let now = $state(Date.now());
	let detailOpen = $state(false);
	const seconds = $derived(Math.max(0, Math.floor((now - work.startedAt) / 1000)));

	$effect(() => {
		if (!work.running) return;
		detailOpen = false;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		if (work.running || !work.notice) return;
		const timer = setTimeout(() => work.clearNotice(), NOTICE_MS);
		return () => clearTimeout(timer);
	});
</script>

{#if work.running}
	<div class="running" role="status" transition:chatReveal={{ blur: 3 }}>
		<div class="running-line">
			<StatusMark status="running" />
			<span class="running-label">{labels[work.running]()}</span>
			{#if seconds >= ELAPSED_FROM_S}<span class="elapsed" aria-hidden="true">{seconds}s</span>{/if}
		</div>
		<span class="track" aria-hidden="true"><span class="sweep"></span></span>
	</div>
{:else if work.notice}
	<div class="notice" role="status" transition:chatReveal={{ blur: 3 }}>
		<span class="notice-icon" aria-hidden="true"><IconCheck /></span>{work.notice}
	</div>
{/if}
{#if work.error && !work.running}
	<div class="error" role="alert" transition:chatReveal={{ blur: 3 }}>
		<div class="error-line">
			<button
				type="button"
				class="error-head ui-press"
				aria-expanded={detailOpen}
				disabled={!work.error.detail}
				onclick={() => (detailOpen = !detailOpen)}
			>
				<span class="error-text">{work.error.text}</span>
				{#if work.error.detail}
					<span class="error-chevron" class:open={detailOpen} aria-hidden="true"><IconChevronDown /></span>
				{/if}
			</button>
			<button type="button" class="error-close ui-press" aria-label={m.common_close()} title={m.common_close()} onclick={() => (work.error = null)}>
				<IconClose />
			</button>
		</div>
		{#if detailOpen && work.error.detail}
			<pre class="error-detail" transition:trayFold>{work.error.detail}</pre>
		{/if}
	</div>
{/if}

<style>
	.running {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: var(--space-2) var(--space-2) 0;
	}

	.running-line {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.running-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.elapsed {
		margin-left: auto;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.track {
		position: relative;
		height: 2px;
		border-radius: var(--radius-full);
		background: var(--line);
		overflow: hidden;
	}

	/* git non dichiara un avanzamento: la barra dice solo che sta lavorando. */
	.sweep {
		position: absolute;
		inset: 0 auto 0 0;
		width: 35%;
		border-radius: inherit;
		background: var(--brand-ink);
		animation: git-sweep 1.3s var(--ease-in-out) infinite;
	}

	@keyframes git-sweep {
		from { transform: translateX(-100%); }
		to { transform: translateX(290%); }
	}

	.notice {
		display: flex;
		align-items: center;
		gap: 5px;
		margin: var(--space-1) var(--space-2) 0;
		font-size: var(--text-meta);
		color: var(--success);
		--icon-size: 13px;
	}

	.notice-icon {
		display: inline-flex;
		flex-shrink: 0;
		animation: git-pop var(--dur-move) var(--ease-out) backwards;
	}

	@keyframes git-pop {
		from { opacity: 0; transform: scale(0.4); }
	}

	.error {
		margin: var(--space-1) var(--space-2) 0;
		padding: var(--space-1) var(--space-2);
		background: color-mix(in oklab, var(--danger) 8%, transparent);
		border: 1px solid color-mix(in oklab, var(--danger) 30%, var(--line));
		border-radius: var(--radius-md);
	}

	.error-line {
		display: flex;
		align-items: flex-start;
		gap: 4px;
	}

	.error-head {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		padding: 0;
		background: none;
		border: none;
		color: var(--danger);
		font-size: var(--text-meta);
		cursor: pointer;
		text-align: left;
	}

	.error-head:disabled {
		cursor: default;
	}

	.error-text {
		min-width: 0;
		line-height: 1.3;
		word-break: break-word;
	}

	.error-chevron {
		display: inline-flex;
		margin-left: auto;
		transition: transform var(--dur-fast) var(--ease-out);
		--icon-size: 12px;
	}

	.error-chevron.open {
		transform: rotate(180deg);
	}

	.error-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 18px;
		height: 18px;
		padding: 0;
		background: none;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		--icon-size: 12px;
	}

	.error-close:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.error-detail {
		margin: var(--space-1) 0 0;
		padding: var(--space-1);
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		line-height: 1.4;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 180px;
		overflow: auto;
	}
</style>
