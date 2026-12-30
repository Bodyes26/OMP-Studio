<!--
  DesignWaitingCard.svelte — Design da scegliere in cima all'elenco, con le
  miniature vere delle sue tavole (al massimo tre). Toccando una miniatura si
  apre quella tavola; l'intestazione apre la prima.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { RemoteDesign } from '../../../../src/protocol.ts';
	import { designs } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import { IconChevronRight } from '../../icons.ts';
	import DesignThumb from './DesignThumb.svelte';

	let {
		hostId,
		projectId,
		design
	}: {
		hostId: string;
		projectId: string;
		design: RemoteDesign;
	} = $props();

	const round = $derived(design.rounds[0] ?? null);
	const boards = $derived(round ? designs.boardsFor(hostId, projectId, design.id, round.rev) : []);
	const entry = $derived(round ? designs.boardsEntry(hostId, projectId, design.id, round.rev) : null);

	$effect(() => {
		void designs.isOnline(hostId);
		if (!round) return;
		untrack(() => void designs.loadBoards(hostId, projectId, design.id, round.rev));
	});
</script>

{#if round}
	<div class="wait-card">
		<button
			type="button"
			class="wait-head"
			onclick={() =>
				designs.openBoard(hostId, projectId, design.id, round.rev, boards[0]?.id ?? undefined)}
		>
			<span class="row-c">
				<strong>{design.name}</strong>
				<small>
					{t('designStateChoice')} · {t('designVersion', { number: round.number })}
				</small>
			</span>
			<IconChevronRight size={20} />
		</button>

		{#if boards.length > 0}
			<div class="thumbs" class:few={boards.length < 3}>
				{#each boards.slice(0, 3) as board (board.id)}
					<button
						type="button"
						class="pick"
						onclick={() => designs.openBoard(hostId, projectId, design.id, round.rev, board.id)}
						aria-label={t('designOpenBoardAria', { name: board.name })}
					>
						<DesignThumb
							{hostId}
							{projectId}
							designId={design.id}
							rev={round.rev}
							boardId={board.id}
							width={110}
						/>
						<small>{board.name}</small>
					</button>
				{/each}
			</div>
		{:else if entry && entry.status === 'error'}
			<p class="hint">{entry.error ?? t('designBoardLoadFailed')}</p>
		{:else if entry && entry.status === 'ready'}
			<p class="hint">{t('designBoardMissing')}</p>
		{:else}
			<div class="loading-row" role="status" aria-label={t('designLoading')}>
				<span class="spinner"></span>
			</div>
		{/if}
	</div>
{/if}

<style>
	.wait-card {
		padding: 4px 16px 18px;
		border-bottom: 1px solid var(--line);
		min-width: 0;
	}

	.wait-head {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 60px;
		padding: 6px 0;
		border: 0;
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
	}

	.wait-head > :global(svg) {
		flex: none;
		color: var(--ink-muted);
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-c strong {
		font-size: 16px;
		font-weight: 650;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.row-c small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.thumbs {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 12px;
		min-width: 0;
	}

	.thumbs.few {
		justify-content: flex-start;
	}

	.pick {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 110px;
		max-width: 100%;
		min-width: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		border-radius: var(--radius-md);
	}

	.pick small {
		font-size: 12.5px;
		line-height: 1.3;
		color: var(--ink-muted);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.hint {
		margin: 4px 0 0;
		font-size: 13px;
		color: var(--warn);
		overflow-wrap: anywhere;
	}

	.loading-row {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 80px;
	}

	.spinner {
		width: 16px;
		height: 16px;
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
