<!--
  PhoneHandoffDialog.svelte — QR monouso per aprire il punto esatto della chat
  su un telefono già abbinato (R-REM-37). Non è un codice di abbinamento:
  scade dopo due minuti e si consuma una sola volta.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';
	import { qrSvg } from '#lib/remote/qr.ts';

	let {
		projectId,
		laneId,
		messageId,
		onClose
	}: {
		projectId: string;
		laneId: string;
		messageId: string;
		onClose: () => void;
	} = $props();

	let url = $state<string | null>(null);
	let expiresAt = $state<number | null>(null);
	let error = $state<string | null>(null);
	let now = $state(Date.now());

	const remaining = $derived.by(() => {
		if (expiresAt === null) return null;
		const total = Math.max(0, Math.ceil((expiresAt - now) / 1000));
		const minutes = Math.floor(total / 60);
		const seconds = total % 60;
		return `${minutes}:${String(seconds).padStart(2, '0')}`;
	});
	const svg = $derived(url ? qrSvg(url, { title: m.phone_handoff_title() }) : '');

	onMount(() => {
		let cancelled = false;
		const timer = window.setInterval(() => (now = Date.now()), 1000);
		void remoteStore.createHandoff(projectId, laneId, messageId).then((created) => {
			if (cancelled) return;
			if (!created) {
				error = m.phone_handoff_error({ error: remoteStore.actionError ?? '' });
				return;
			}
			url = created.url;
			expiresAt = created.expiresAt;
			now = Date.now();
		});
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	});
</script>

<Dialog open title={m.phone_handoff_title()} {onClose}>
	<div class="handoff">
		{#if error}
			<p class="handoff-error" role="alert">{error}</p>
		{:else if url}
			<div class="qr-card" aria-label={m.phone_handoff_open()}>
				{@html svg}
			</div>
			<p class="handoff-hint">{m.phone_handoff_hint()}</p>
			{#if remaining && expiresAt !== null}
				<p class="handoff-expiry" role="timer" aria-live="off">
					{remaining === '0:00'
						? m.phone_handoff_expired()
						: m.phone_handoff_expires({ time: remaining })}
				</p>
			{/if}
		{:else}
			<div class="qr-card qr-loading" aria-busy="true"></div>
		{/if}
	</div>
</Dialog>

<style>
	.handoff {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-3, 12px);
		text-align: center;
	}

	.qr-card {
		width: min(260px, 72vw);
		aspect-ratio: 1;
		display: grid;
		place-items: center;
		padding: 10px;
		border-radius: var(--radius-md);
		background: #ffffff;
		border: 1px solid var(--line);
	}

	.qr-card :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.qr-loading {
		background: var(--bg-sunken);
	}

	.handoff-hint {
		margin: 0;
		max-width: 34ch;
		font-size: var(--text-caption);
		line-height: 1.45;
		color: var(--ink-muted);
	}

	.handoff-expiry {
		margin: 0;
		font-variant-numeric: tabular-nums;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.handoff-error {
		margin: 0;
		color: var(--danger);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}
</style>
