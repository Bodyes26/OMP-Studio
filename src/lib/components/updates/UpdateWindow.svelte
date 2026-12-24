<!--
  Finestra unica degli aggiornamenti (AGG-001…008): decidere e seguire
  l'aggiornamento di Studio e omp, oppure leggere le novita'.
-->
<script lang="ts">
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { updateCenter } from '#lib/stores/updateCenter.svelte.ts';
	import UpdateView from './UpdateView.svelte';
	import NewsView from './NewsView.svelte';
</script>

<Dialog
	open={updateCenter.view !== null}
	ariaLabel={updateCenter.view === 'news' ? m.updates_news() : m.updates_title()}
	initialFocus="[data-update-primary]"
	onClose={() => updateCenter.close()}
	class="update-window"
	flush
>
	{#if updateCenter.view === 'news'}
		<NewsView />
	{:else}
		<UpdateView />
	{/if}
</Dialog>

<style>
	:global(.dialog-surface.update-window) {
		position: relative;
		max-width: 860px;
		/* Niente light-dark(): la build lo traduce in variabili che esistono solo con
		   un color-scheme dichiarato nel CSS, mentre qui lo imposta theme.ts. Lo
		   sfondo diventava trasparente. */
		background: var(--bg-base);
	}
</style>
