<!--
  DesignView.svelte — Contenitore di Studio Design nella PWA (S21-S24).
  Montato una volta in App senza props: mostra l'elenco del progetto, la tavola
  a tutto schermo o l'anteprima di una chat secondo lo stato di `designs`.
-->
<script lang="ts">
	import { designs } from '../designs.svelte.ts';
	import { t } from '../i18n.ts';
	import DesignList from './design/DesignList.svelte';
	import DesignBoard from './design/DesignBoard.svelte';
	import DesignPreview from './design/DesignPreview.svelte';
</script>

{#if designs.isOpen}
	<div class="design-overlay" role="region" aria-label={t('designTitle')}>
		{#if designs.screen === 'board' && designs.boardScene}
			{#key `${designs.boardScene.hostId}:${designs.boardScene.projectId}:${designs.boardScene.designId}:${designs.boardScene.rev}`}
				<DesignBoard />
			{/key}
		{:else if designs.screen === 'preview' && designs.previewScene}
			<DesignPreview />
		{:else}
			<DesignList />
		{/if}
	</div>
{/if}

{#if designs.toast}
	<div class="remote-toast" role="status">
		<span>{designs.toast.message}</span>
		{#if designs.toast.laneId}
			<button type="button" class="remote-toast-action" onclick={() => designs.openToastChat()}>
				{t('designOpenChat')}
			</button>
		{/if}
	</div>
{/if}

<style>
	.design-overlay {
		position: fixed;
		top: var(--app-top, 0px);
		left: 0;
		right: 0;
		height: var(--app-height, 100dvh);
		z-index: 160;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		color: var(--ink);
		overflow: clip;
	}
</style>
