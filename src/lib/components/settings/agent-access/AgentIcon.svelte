<!-- Logo dell'agente, riconosciuto dal nome. -->
<script lang="ts">
	import { IconFeather, IconPlug, ProviderLogo } from '#lib/icons.ts';
	import type { AgentKind } from './agentSetup.ts';

	let { kind, size = 16 }: { kind: AgentKind; size?: number } = $props();
</script>

<span style:--icon-size="{size}px">
	{#if kind === 'claude'}<ProviderLogo provider="anthropic" {size} ariaHidden />
	{:else if kind === 'codex'}<ProviderLogo provider="openai" {size} ariaHidden />
	{:else if kind === 'hermes'}<IconFeather />
	{:else}<IconPlug />{/if}
</span>

<style>
	span { display: inline-flex; flex: none; color: var(--ink-muted); }
</style>
