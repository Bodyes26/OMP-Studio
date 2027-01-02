<!-- Esempio fisso: mostra cosa fanno «Metti in ordine», riscrittura e intensita' scelte. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClear, IconListTree, IconPenLine, IconSkill } from '#lib/icons.ts';
	import type { AssistantLevel, AssistantRewriteMode } from '#lib/stores/composerAssistant.svelte.ts';

	let { order, rewrite, level }: { order: boolean; rewrite: AssistantRewriteMode; level: AssistantLevel } = $props();

	const active = $derived(rewrite === 'off' ? null : level);
	const texts = $derived(
		active === null
			? [m.stg_assistant_sample_raw_goal(), m.stg_assistant_sample_raw_instructions(), m.stg_assistant_sample_raw_constraints()]
			: active === 'A'
				? [m.stg_assistant_sample_clean_goal(), m.stg_assistant_sample_clean_instructions(), m.stg_assistant_sample_clean_constraints()]
				: [m.stg_assistant_sample_better_goal(), m.stg_assistant_sample_better_instructions(), m.stg_assistant_sample_better_constraints()]
	);
	const how = $derived.by(() => {
		const parts: string[] = order ? [m.stg_assistant_sample_order()] : [];
		if (active !== null) {
			const name =
				active === 'A' ? m.stg_assistant_level_clean() : active === 'B' ? m.stg_assistant_level_improve() : m.stg_assistant_level_boost();
			parts.push(rewrite === 'manual' ? m.stg_assistant_sample_on_request({ level: name }) : name);
		}
		return parts.join(' · ');
	});
	const Icon = $derived(order ? IconListTree : active === 'A' ? IconClear : active === 'B' ? IconPenLine : IconSkill);
</script>

<div class="sample">
	<small>{m.stg_assistant_sample_input()}</small>
	<p class="raw">{m.stg_assistant_sample_raw()}</p>
	{#if !order && active === null}
		<small class="end">{m.stg_assistant_sample_unchanged()}</small>
	{:else}
		<div class="arrow"><Icon /><span>{how}</span></div>
		{#key how}
			<div class="result">
				{#if order}
					{#each [m.stg_assistant_sample_goal(), m.stg_assistant_sample_instructions(), m.stg_assistant_sample_constraints()] as heading, index (index)}
						<div class="part"><small>{heading}</small><p>{texts[index]}</p></div>
					{/each}
				{:else}
					<p>{texts.join(' ')}</p>
				{/if}
				{#if active === 'C'}
					<div class="additions">
						<small>{m.stg_assistant_sample_additions()}</small>
						<ul><li>{m.stg_assistant_sample_addition()}</li></ul>
					</div>
				{/if}
			</div>
		{/key}
	{/if}
</div>

<style>
	.sample { padding: 14px 16px; border-radius: var(--radius-lg); background: var(--bg-sunken); font-size: var(--text-body); line-height: 1.55; }
	p { margin: 0; }
	small { display: block; margin-bottom: 4px; color: var(--ink-muted); font-size: var(--text-label); }
	.raw { color: var(--ink-muted); }
	.end { margin: 12px 0 0; }
	.arrow { display: flex; align-items: center; gap: 7px; margin: 12px 0 8px; color: var(--brand-ink); font-size: var(--text-label); --icon-size: 14px; }
	.arrow::after { content: ''; flex: 1; height: 1px; background: var(--line); }
	.part + .part { margin-top: 8px; }
	.part small { margin-bottom: 1px; color: var(--brand-ink); }
	.additions { margin-top: 10px; padding: 9px 12px; border-radius: var(--radius-md); background: var(--bg-raised); }
	ul { margin: 0; padding-left: 18px; }
	@media (prefers-reduced-motion: no-preference) {
		:global(:root:not([data-animations='false'])) .result { animation: arrive var(--dur-tray) var(--ease-out); }
	}
	@keyframes arrive { from { opacity: 0; } }
</style>
