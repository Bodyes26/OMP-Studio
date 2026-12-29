<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Riga TTSR (Turn-by-Turn System Prompt Rules / Regole di contesto).
	// Linguaggio v2: traccia leggera (--text-trace, --ink-muted, icona 14px).
	import type { TtsrEntry } from '../session.svelte';
	import { IconRule } from '#lib/icons.ts';

	let { entry, fresh = false }: { entry: TtsrEntry; fresh?: boolean } = $props();
</script>

<div
	class="ttsr-row agent-trace-row"
	class:rv-blur={fresh}
	style={fresh ? '--dur: 400ms; --blur: 4px;' : undefined}
>
	<div class="main-line agent-trace-main">
		<span class="row-icon agent-trace-icon" aria-hidden="true">
			<IconRule />
		</span>
		<span class="label">{m.rules_context_rules_title()}:</span>
		{#if entry.rules && entry.rules.length > 0}
			<div class="rules-list">
				{#each entry.rules as rule, i (i)}
					<span class="rule-chip">{rule}</span>
				{/each}
			</div>
		{:else}
			<span class="empty">{m.ui_ttsrrow_nessuna_c7b1()}</span>
		{/if}
	</div>
</div>

<style>
	.main-line {
		flex-wrap: wrap;
	}

	.label {
		color: var(--ink-muted);
		flex-shrink: 0;
	}

	.rules-list {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		min-width: 0;
	}

	.rule-chip {
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		background: var(--bg-hover);
		padding: 1px 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		user-select: text;
	}

	.empty {
		color: var(--ink-faint);
		font-style: italic;
	}
</style>
