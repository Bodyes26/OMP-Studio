<!-- Testata del dettaglio: icona, nome, stato e pochi fatti a destra. -->
<script lang="ts">
	import type { Component } from 'svelte';
	import type { DeviceMark } from './deviceStatus.ts';

	let { icon: Icon, name, mark, text, facts = [] }: {
		icon: Component;
		name: string;
		mark: DeviceMark;
		text: string;
		facts?: string[];
	} = $props();
</script>

<header>
	<span class="icon"><Icon /></span>
	<div>
		<h3>{name}</h3>
		<p role="status"><i class="dv-dot {mark}"></i>{text}</p>
	</div>
	{#if facts.length}<ul>{#each facts as fact (fact)}<li>{fact}</li>{/each}</ul>{/if}
</header>

<style>
	header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.icon { display: grid; place-items: center; width: 38px; height: 38px; border-radius: var(--radius-md); background: var(--bg-raised); color: var(--ink-muted); --icon-size: 18px; }
	h3 { margin: 0; font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
	p { margin: 2px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	ul { display: flex; flex-wrap: wrap; gap: 14px; margin: 0 0 0 auto; padding: 0; list-style: none; color: var(--ink-muted); font-size: var(--text-label); font-variant-numeric: tabular-nums; }
</style>
