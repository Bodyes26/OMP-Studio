<!--
  CalloutCard.svelte — Intelligent UI: Box semantico per avvisi, note, tip e warning.
  Supporta la sintassi GitHub Flavored Markdown (> [!NOTE], > [!TIP], > [!WARNING], ecc.)
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	// Etichette di default risolte qui, non in costanti di modulo: cambiando
	// lingua la card deve riscriversi senza ricaricare la WebView.
	import { m } from '../../paraglide/messages.js';
	import {
		IconInfo,
		IconSparkles,
		IconWarning,
		IconCircleAlert,
		IconCircleCheck
	} from '../../icons';

	export type CalloutKind = 'note' | 'tip' | 'warning' | 'caution' | 'important' | 'success';

	let {
		kind = 'note',
		title,
		children
	}: {
		kind?: CalloutKind;
		title?: string;
		children?: Snippet;
	} = $props();

	const meta = $derived.by(() => {
		switch (kind) {
			case 'tip':
				return {
					label: title || m.l10n_intui_callout_tip(),
					icon: IconSparkles,
					className: 'callout-tip'
				};
			case 'warning':
			case 'caution':
				return {
					label: title || m.l10n_intui_callout_warning(),
					icon: IconWarning,
					className: 'callout-warning'
				};
			case 'important':
				return {
					label: title || m.l10n_intui_callout_important(),
					icon: IconCircleAlert,
					className: 'callout-important'
				};
			case 'success':
				return {
					label: title || m.l10n_intui_callout_success(),
					icon: IconCircleCheck,
					className: 'callout-success'
				};
			case 'note':
			default:
				return {
					label: title || m.l10n_intui_callout_note(),
					icon: IconInfo,
					className: 'callout-note'
				};
		}
	});

	const Icon = $derived(meta.icon);
</script>

<aside class="callout-card {meta.className}" role="note">
	<div class="callout-header">
		<span class="callout-icon" aria-hidden="true">
			<Icon />
		</span>
		<span class="callout-title">{meta.label}</span>
	</div>

	{#if children}
		<div class="callout-body">
			{@render children()}
		</div>
	{/if}
</aside>

<style>
	.callout-card {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr);
		column-gap: 11px;
		margin: var(--space-3) 0;
		min-width: 0;
		font-size: var(--text-md);
		line-height: 22px;
		color: var(--ink);
	}

	.callout-header {
		display: contents;
	}

	.callout-icon {
		display: inline-grid;
		place-items: center;
		height: 22px;
		color: var(--accent-color);
		--icon-size: 14px;
	}

	.callout-title {
		font-weight: 600;
	}

	.callout-body {
		grid-column: 2;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	.callout-body :global(p:first-child) {
		margin-top: 0;
	}

	.callout-body :global(p:last-child) {
		margin-bottom: 0;
	}

	.callout-note {
		--accent-color: var(--ink-muted);
	}

	.callout-tip {
		--accent-color: var(--brand-ink);
	}

	.callout-warning {
		--accent-color: var(--warn);
	}

	.callout-important {
		--accent-color: var(--danger);
	}

	.callout-success {
		--accent-color: var(--success);
	}
</style>
