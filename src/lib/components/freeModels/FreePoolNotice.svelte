<!--
  Avviso non bloccante dei cambi del pool `free` (FREE-011).

  Vive nella pila degli avvisi del guscio, montato una volta sola in
  `+page.svelte`: un modello che esce dai gratuiti si dice con il motivo, uno
  che entra con un cenno piu' leggero. Il clic porta alle Impostazioni, sezione
  Modelli, scheda dei gratuiti. Si consuma da solo e il puntatore lo ferma,
  come gli altri avvisi.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { rvLift } from '#lib/agent/motion.ts';
	import { IconClose, IconInfo } from '#lib/icons.ts';
	import { poolDepartureReason } from './status.ts';

	interface PoolNotice {
		kind: 'removed' | 'added';
		text: string;
	}

	let notices = $state<PoolNotice[]>([]);
	let hovered = $state(false);

	onMount(() => {
		void freeModelsStore.ensureListening();
		const unsubscribe = freeModelsStore.onPoolChange((added, removed) => {
			const next: PoolNotice[] = [];
			// Una prima scoperta puo' cambiare dieci modelli insieme: gli avvisi
			// utili sono quelli delle uscite, le entrate bastano come cenno.
			for (const change of removed.slice(0, 4)) {
				next.push({
					kind: 'removed',
					text: m.free_notice_removed({
						name: change.name,
						reason: poolDepartureReason(change.status)
					})
				});
			}
			for (const change of added.slice(0, 2)) {
				next.push({
					kind: 'added',
					text: m.free_notice_added({ name: change.name })
				});
			}
			if (next.length > 0) notices = [...notices, ...next].slice(-8);
		});
		return () => unsubscribe();
	});

	// Gli avvisi si consumano da soli: uno uscito dal pool resta nove secondi,
	// un'entrata cinque. Con il puntatore sopra il tempo non scorre.
	const head = $derived(notices[0]);
	let timed: (typeof notices)[number] | undefined;
	let left = 0;
	$effect(() => {
		if (!head || hovered) return;
		if (timed !== head) {
			timed = head;
			left = head.kind === 'removed' ? 9000 : 5000;
		}
		const started = Date.now();
		const timer = window.setTimeout(() => {
			notices = notices.slice(1);
		}, left);
		return () => {
			window.clearTimeout(timer);
			left = Math.max(0, left - (Date.now() - started));
		};
	});

	function openFreeModels() {
		notices = notices.slice(1);
		modelSettingsStore.openModal('free');
	}

	function dismiss() {
		notices = notices.slice(1);
	}
</script>

{#if notices.length > 0}
	{@const notice = notices[0]}
	<div
		class="free-notice"
		class:removed={notice.kind === 'removed'}
		role="status"
		aria-live="polite"
		in:rvLift={{ duration: 150, distance: 0 }}
		onpointerenter={() => (hovered = true)}
		onpointerleave={() => (hovered = false)}
	>
		<button
			type="button"
			class="notice-body"
			onclick={openFreeModels}
			aria-label={m.free_notice_open()}
			title={m.free_notice_open()}
		>
			<span class="notice-icon" aria-hidden="true"><IconInfo /></span>
			<span class="notice-text">{notice.text}</span>
		</button>
		<button
			type="button"
			class="notice-close"
			onclick={dismiss}
			aria-label={m.common_close()}
		>
			<IconClose />
		</button>
	</div>
{/if}

<style>
	.free-notice {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: fit-content;
		max-width: min(80vw, 560px);
		padding: 0 4px 0 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-label);
	}

	.notice-body {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 6px var(--space-2) 6px var(--space-3);
		border: 0;
		border-radius: var(--radius-lg);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.notice-body:hover {
		background: var(--bg-hover);
	}

	.notice-icon {
		display: inline-flex;
		flex: none;
		color: var(--ink-muted);
		--icon-size: 14px;
	}

	.removed .notice-icon {
		color: var(--warn-dim);
	}

	.notice-text {
		min-width: 0;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.notice-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 12px;
	}

	.notice-close:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
</style>
