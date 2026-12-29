<script lang="ts">
	// Riga di retry: notifica di un tentativo ripetuto del modello o del tool.
	// Linguaggio v2: traccia leggera (--text-trace, --ink-muted, icona 14px).
	import type { RetryEntry } from '../session.svelte';
	import { IconRefresh } from '#lib/icons.ts';

	let { entry, fresh = false }: { entry: RetryEntry; fresh?: boolean } = $props();
</script>

<div
	class="retry-row agent-trace-row"
	class:rv-blur={fresh}
	style={fresh ? '--dur: 400ms; --blur: 4px;' : undefined}
>
	<div class="main-line agent-trace-main">
		<span class="row-icon agent-trace-icon" aria-hidden="true">
			<IconRefresh />
		</span>
		<span class="message">{entry.message}</span>
	</div>
</div>

<style>
	.message {
		color: var(--ink-muted);
		user-select: text;
		word-break: break-word;
	}
</style>
