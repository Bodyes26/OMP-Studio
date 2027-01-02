<!--
	Anteprima di una chat: mostra larghezza, comparsa della risposta e messaggi
	interni scelti, senza toccare nessuna chat vera.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconFileText, IconLoop } from '#lib/icons.ts';
	import type { ChatReveal, ChatWidth } from '#lib/stores/settings.svelte.ts';

	let { width, reveal, internal }: { width: ChatWidth; reveal: ChatReveal; internal: boolean } = $props();

	let run = $state(0);

	const sentences = $derived([m.stg_chat_preview_first(), m.stg_chat_preview_second()]);
	// Gli stessi tre ritmi della chat: una frase, una parola o tutto alla fine.
	const pieces = $derived(
		reveal === 'stream' ? sentences.join(' ').split(' ') : reveal === 'final' ? [sentences.join(' ')] : sentences
	);
	const delayOf = (index: number) => (reveal === 'final' ? 1200 : index * (reveal === 'stream' ? 85 : 790));
</script>

<div class="preview">
	<div class="top">
		<span>{m.stg_chat_preview()}</span>
		<button type="button" class="ui-button ui-button-ghost" onclick={() => run++}>
			<IconLoop />{m.stg_chat_preview_replay()}
		</button>
	</div>
	<div class="thread" class:wide={width === 'full'}>
		<p class="prompt">{m.stg_chat_preview_prompt()}</p>
		{#if internal}
			<p class="trace"><IconFileText />{m.stg_chat_preview_internal()}</p>
		{/if}
		{#key `${run}:${reveal}`}
			<p class="prose" class:blur={reveal === 'blur'}>
				{#each pieces as piece, index (index)}<span style:animation-delay="{delayOf(index)}ms">{piece}</span>{' '}{/each}
			</p>
		{/key}
	</div>
</div>

<style>
	.preview { margin-top: 12px; padding: 10px 16px 16px; border-radius: var(--radius-md); background: var(--bg-sunken); }
	.top { display: flex; align-items: center; justify-content: space-between; color: var(--ink-muted); font-size: var(--text-label); }
	.top button { gap: 6px; --icon-size: 13px; }
	.thread { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 530px; min-height: 104px; margin: 6px auto 0; }
	.thread.wide { max-width: none; }
	p { margin: 0; font-size: var(--text-body); line-height: 2; }
	.prompt { align-self: flex-end; padding: 4px 12px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); line-height: 1.8; }
	.trace { display: flex; align-items: center; gap: 7px; color: var(--ink-faint); font-size: var(--text-label); --icon-size: 13px; }
	@media (prefers-reduced-motion: no-preference) {
		:global(:root:not([data-animations='false'])) .prose span { animation: appear 1ms linear both; }
		:global(:root:not([data-animations='false'])) .prose.blur span { animation: dissolve var(--dur-tray) var(--ease-out) both; }
	}
	@keyframes appear { from { opacity: 0; } }
	@keyframes dissolve { from { opacity: 0; filter: blur(4px); } }
</style>
