<!--
  DesignThumb.svelte — Miniatura vera di una tavola di Studio Design.
  Pubblica la sorgente su /v1/preview e la mostra in un iframe sandbox
  allow-scripts scalato: nessun DOM della tavola entra nella PWA.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { designs } from '../../designs.svelte.ts';
	import { IconViewPreview } from '../../icons.ts';

	let {
		hostId,
		projectId,
		designId,
		rev,
		boardId,
		width = 110
	}: {
		hostId: string;
		projectId: string;
		designId: string;
		rev: string;
		boardId: string;
		width?: number;
	} = $props();

	const boards = $derived(designs.boardsFor(hostId, projectId, designId, rev));
	const board = $derived(boards.find((candidate) => candidate.id === boardId) ?? null);
	const entry = $derived(designs.boardsEntry(hostId, projectId, designId, rev));
	const media = $derived(designs.mediaState(hostId, projectId, designId, rev, boardId));

	$effect(() => {
		void designs.isOnline(hostId);
		if (!hostId || !projectId || !designId || !rev || !boardId) return;
		untrack(() => void designs.loadBoards(hostId, projectId, designId, rev));
	});

	$effect(() => {
		void designs.isOnline(hostId);
		if (!board) return;
		untrack(() => void designs.loadBoardMedia(hostId, projectId, designId, rev, boardId, board.name));
	});

	const logicalWidth = $derived(board?.width ?? 390);
	const logicalHeight = $derived(board?.height ?? 844);
	const boxWidth = $derived(Math.max(1, Math.round(width)));
	const boxHeight = $derived(Math.max(1, Math.round((boxWidth * logicalHeight) / logicalWidth)));
	const scale = $derived(boxWidth / logicalWidth);
	const failed = $derived(media.status === 'error' || entry.status === 'error');
</script>

	<span
		class="design-thumb"
		style="width: {boxWidth}px; height: {boxHeight}px"
		aria-hidden="true"
	>
	{#if media.url}
		<iframe
			sandbox="allow-scripts"
			src={media.url}
			title=""
			tabindex="-1"
			aria-hidden="true"
			loading="lazy"
			style="width: {logicalWidth}px; height: {logicalHeight}px; transform: scale({scale})"
		></iframe>
	{:else if failed}
		<span class="fallback"><IconViewPreview size={Math.min(22, Math.max(12, boxWidth / 3))} /></span>
	{:else}
		<span class="placeholder"><span class="spinner"></span></span>
	{/if}
</span>

<style>
	.design-thumb {
		position: relative;
		display: block;
		flex: none;
		overflow: hidden;
		border-radius: var(--radius-md);
		box-shadow: 0 0 0 1px var(--line-strong);
		background: var(--bg-sunken);
		pointer-events: none;
	}

	.design-thumb iframe {
		position: absolute;
		left: 0;
		top: 0;
		border: 0;
		transform-origin: 0 0;
		pointer-events: none;
		background: transparent;
	}

	.placeholder,
	.fallback {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: var(--ink-muted);
	}

	.spinner {
		width: 14px;
		height: 14px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
