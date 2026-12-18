<script lang="ts">
	import { tick } from 'svelte';
	import { IconClose } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { inspection, type PromptInspection } from '../inspection.svelte.ts';
	import { chatReveal } from '../motion.ts';
	import { formatTokens } from '#lib/utils/format.ts';
	import { anyModalSurfaceOpen } from '#lib/focusTrap.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	let { request }: { request: PromptInspection } = $props();
	let compare = $state(false);
	const changed = $derived(request.original !== request.prepared);
	const bytes = $derived(request.attachments.reduce((sum, item) => sum + item.size, 0));

	// Alla chiusura il fuoco torna al composer vivo: quello del task se il
	// TaskEditor e' in primo piano, altrimenti quello della chat attiva.
	function focusComposer() {
		const candidates = Array.from(document.querySelectorAll<HTMLElement>('.composer-editable'));
		const target = candidates.find(
			(el) => el.getClientRects().length > 0 && !el.closest('[inert]')
		);
		target?.focus();
	}

	function close() {
		inspection.current = null;
		void tick().then(focusComposer);
	}

	// Esc chiude l'anteprima solo se nessuna palette, menu o popover aperto
	// lo sta gia' consumando: quei livelli hanno la precedenza.
	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		// Palette e menu aperti consumano Esc per primi; la palette @/ in chat
		// non e' ancora un popover nel top layer e si riconosce dal suo nodo.
		if (
			anyModalSurfaceOpen() ||
			document.querySelector('.menu-popover, .suggest-panel, .attach-palette')
		) {
			return;
		}
		event.preventDefault();
		close();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<section class="inspector" aria-label={m.cmp_inspect()} transition:chatReveal={{ duration: 180, distance: 4 }}>
	<header>
		<strong>{m.cmp_inspect()}</strong>
		{#if changed}<button type="button" class="ui-button ui-button-ghost" aria-pressed={compare} onclick={() => compare = !compare}>{m.cmp_compare()}</button>{/if}
		<Tooltip text={m.cmp_close()} placement="bottom" offset={6}>
			<button type="button" class="composer-icon-btn" aria-label={m.cmp_close()} onclick={close}><IconClose /></button>
		</Tooltip>
	</header>
	<div class="body">
		{#if compare && changed}
			<div transition:chatReveal><h3>{m.cmp_original()}</h3><pre>{request.original}</pre></div>
		{/if}
		<h3>{m.cmp_prepared()}</h3>
		<pre>{request.prepared}</pre>
		{#if request.attachments.length}
			<h3>{m.cmp_collection({count: request.attachments.length})} · {Math.ceil(bytes / 1024).toLocaleString()} KiB</h3>
			{#each request.attachments as attachment (attachment.id)}
				<div class="asset">
					{#if attachment.kind === 'image' && attachment.url}<img src={attachment.url} alt="" />{/if}
					<span>{attachment.name}</span>
				</div>
			{/each}
		{/if}
		{#if request.details.length}<h3>{m.cmp_details()}</h3>{#each request.details as line}<p>{line}</p>{/each}{/if}
		{#if request.estimatedTokens != null}<p>≈ {formatTokens(request.estimatedTokens)}{#if request.context} / {formatTokens(request.context)}{/if} token</p>{/if}
		<p class="hint">{m.cmp_inspect_info()}</p>
	</div>
</section>

<style>
	.inspector { display:flex; flex-direction:column; height:100%; min-width:0; color:var(--ink); background:var(--bg-base); }
	header,.asset {display:flex; align-items:center; gap:var(--space-2)}
	header {padding: 4px 10px 4px 15px; border-bottom:1px solid var(--line);font-size:var(--text-label)}
	strong {margin-right:auto}
	.body {overflow:auto; scrollbar-gutter:stable; padding: 0 clamp(14px,5%,36px) 25px; overflow-wrap:anywhere; font-size:var(--text-body); line-height:1.55; user-select:text; -webkit-user-select:text}
	h3 {color:var(--ink-muted); font-weight:550; font-size:var(--text-label); margin:22px 0 7px}
	pre {white-space:pre-wrap; font:inherit; margin:0}
	.asset {margin:6px 0}
	img {width:44px; height:44px; border-radius:var(--radius-md); object-fit:cover}
	.hint {color:var(--ink-muted); border-top:1px solid var(--line); padding-top:14px; font-size:var(--text-caption)}
</style>
