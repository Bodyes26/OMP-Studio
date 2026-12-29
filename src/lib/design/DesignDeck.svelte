<script lang="ts" generics="T extends { key: string }, U">
	import type { Snippet } from 'svelte';

	let { current, resolve, children }: {
		current: T | null;
		resolve: (entry: T) => U | null;
		children: Snippet<[U, boolean]>;
	} = $props();

	// SD-042: spostare un iframe nel DOM lo ricarica. L'ordine di utilizzo
	// decide solo chi esce, mai la posizione delle lavagne gia' montate.
	const limit = 3;
	let mounted = $state.raw<T[]>([]);
	let recent: string[] = [];
	$effect.pre(() => {
		const open = mounted.filter((entry) => resolve(entry) !== null);
		recent = recent.filter((key) => open.some((entry) => entry.key === key));
		if (current && resolve(current) !== null) {
			const { key } = current;
			if (!recent.includes(key)) open.push(current);
			recent = [...recent.filter((id) => id !== key), key];
			if (recent.length > limit) {
				const oldest = recent.shift();
				open.splice(open.findIndex((entry) => entry.key === oldest), 1);
			}
		}
		if (open.length !== mounted.length || open.some((entry, i) => entry !== mounted[i])) mounted = open;
	});
</script>

{#each mounted as entry (entry.key)}
	{@const data = resolve(entry)}
	{@const shown = entry.key === current?.key}
	{#if data !== null}
		<div class="design-layer" class:hidden={!shown} inert={!shown}>
			{@render children(data, shown)}
		</div>
	{/if}
{/each}

<style>
	.design-layer {
		position: absolute;
		inset: var(--editor-header-height, 0px) 0 0;
		background: var(--bg-sunken);
	}
	.hidden {
		visibility: hidden;
		content-visibility: hidden;
	}
</style>
