<!-- Copia negli appunti, con conferma sul pulsante stesso. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconCopy } from '#lib/icons.ts';

	let { text }: { text: string } = $props();

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	$effect(() => () => clearTimeout(timer));

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			return;
		}
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1800);
	}
</script>

<button type="button" class="ui-button ui-button-ghost" aria-label={m.stg_cmd_copy_named({ name: text })} onclick={copy}>
	{#if copied}<IconCheck />{m.stg_cmd_copied()}{:else}<IconCopy />{m.stg_cmd_copy()}{/if}
</button>
