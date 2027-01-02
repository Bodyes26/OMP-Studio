<!--
	Un controllo dell'anteprima, disegnato con i componenti e le classi del composer
	vero. E' solo da guardare: selezione e trascinamento li gestisce chi lo contiene.
-->
<script lang="ts">
	import type { CommandManifestEntry, PinnedCommand } from '#lib/agent/commandCatalog/types.ts';
	import ComposerPinnedItem from '#lib/agent/components/ComposerPinnedItem.svelte';
	import ThinkingMeter from '#lib/agent/components/ThinkingMeter.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import { IconAside, IconAt, IconAttach, IconChevronUp, IconPlan } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { pin, entry }: { pin: PinnedCommand; entry: CommandManifestEntry } = $props();
</script>

{#snippet menu(face: import('svelte').Snippet)}
	<MenuButton open={false} onToggle={() => {}} onClose={() => {}}>
		{#snippet trigger()}{@render face()}{/snippet}
		{#snippet children()}{/snippet}
	</MenuButton>
{/snippet}

{#snippet attach()}<span class="toolbar-attach-icon"><IconAttach /></span>{/snippet}
{#snippet role()}<span class="active-role-dot"></span><span class="role-name font-mono">default</span>{/snippet}
{#snippet model()}<span class="model-name-label">{m.chat_v2_composer_model_fallback()}</span><span class="chevron-indicator"><IconChevronUp /></span>{/snippet}
{#snippet thinking()}<ThinkingMeter level="medium" /><span class="thinking-label font-mono">medium</span>{/snippet}

{#if pin.id === 'ctl.attach'}
	{@render menu(attach)}
{:else if pin.id === 'ctl.mention'}
	<button type="button" class="composer-icon-btn" tabindex="-1"><IconAt /></button>
{:else if pin.id === 'btw'}
	<button type="button" class="btw-pill" tabindex="-1"><IconAside /><span class="btw-pill-label">{m.btw_title()}</span></button>
{:else if pin.id === 'plan'}
	<button type="button" class="plan-pill" tabindex="-1"><IconPlan /><span class="plan-pill-label">{m.plan_pill_label()}</span></button>
{:else if pin.id === 'ctl.role'}
	{@render menu(role)}
{:else if pin.id === 'ctl.model'}
	{@render menu(model)}
{:else if pin.id === 'ctl.thinking'}
	{@render menu(thinking)}
{:else}
	<ComposerPinnedItem {entry} form={pin.form} zone={pin.zone} />
{/if}
