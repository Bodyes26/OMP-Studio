<!-- Testata e ritmo comuni a tutte le pagine delle Impostazioni. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { SettingsSection } from '#lib/settings/navigation.ts';
	import { SECTION_META } from '../sectionMeta.ts';

	let { section, intro = true, actions, children }: {
		section: SettingsSection;
		/** Spento dove i gruppi si spiegano gia' da soli. */
		intro?: boolean;
		actions?: Snippet;
		children: Snippet;
	} = $props();

	const meta = $derived(SECTION_META[section]);
</script>

<div class="settings-page">
	<header>
		<span class="icon"><meta.icon /></span>
		<h2>{meta.label()}</h2>
		{#if actions}<div class="actions">{@render actions()}</div>{/if}
	</header>
	{#if intro}<p class="intro">{meta.intro()}</p>{/if}
	<div class="content">{@render children()}</div>
</div>

<style>
	header { display: flex; align-items: center; gap: 11px; min-height: 32px; }
	.icon { display: inline-flex; color: var(--brand-ink); --icon-size: 21px; }
	h2 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.3; }
	.actions { display: flex; align-items: center; gap: var(--space-2); margin-left: auto; }
	.intro { margin: 5px 0 0; color: var(--ink-muted); font-size: var(--text-body); line-height: 1.5; text-wrap: pretty; }
	.content { display: flex; flex-direction: column; gap: 26px; margin-top: 20px; }
</style>
