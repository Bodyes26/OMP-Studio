<!-- Riporta un solo valore del progetto a quello globale. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconLoop } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	let { label, onUndo }: { label: string; onUndo: () => void } = $props();
	const text = $derived(m.stg_tasks_undo_value({ label }));
</script>

<Tooltip {text}>
	<button type="button" class="ui-button ui-button-ghost undo" aria-label={text} onclick={onUndo}><IconLoop /></button>
</Tooltip>

<style>
	.undo { padding: 0; width: 26px; height: 26px; justify-content: center; --icon-size: 13px; }
</style>
