<!--
  DesignCard.svelte — Scheda di un design presentato dall'agente nella chat
  (S21). Mostra nome, versione e stato, con le miniature vere delle tavole:
  toccandone una si apre quella tavola a tutto schermo. Con solo `sessionId`
  mostra l'ultimo design preparato in quella sessione.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { designs, findDesignRoundFor } from '../designs.svelte.ts';
	import { t } from '../i18n.ts';
	import { IconDesign, IconChevronRight } from '../icons.ts';
	import DesignThumb from './design/DesignThumb.svelte';

	let {
		hostId,
		projectId,
		toolCallId = undefined,
		sessionId = null
	}: {
		hostId: string;
		projectId: string;
		toolCallId?: string;
		sessionId?: string | null;
	} = $props();

	let settled = $state(false);

	$effect(() => {
		const h = hostId;
		const p = projectId;
		const tool = toolCallId;
		const sid = sessionId;
		if (!h || !p) return;
		let cancelled = false;
		settled = false;
		(async () => {
			await untrack(() => designs.load(h, p));
			if (cancelled) return;
			// Una scheda appena arrivata puo' precedere l'elenco in cache: se il
			// design non c'e', si rilegge una volta prima di dire che manca.
			if (tool || sid) {
				const found = untrack(() =>
					findDesignRoundFor(designs.list(h, p), { toolCallId: tool, sessionId: sid })
				);
				if (!found) {
					await untrack(() => designs.refresh(h, p));
					if (cancelled) return;
				}
			}
			settled = true;
		})();
		return () => {
			cancelled = true;
		};
	});

	const all = $derived(designs.list(hostId, projectId));
	const match = $derived(findDesignRoundFor(all, { toolCallId, sessionId }));
	const design = $derived(match?.design ?? null);
	const round = $derived(match?.round ?? null);
	const boards = $derived(
		design && round ? designs.boardsFor(hostId, projectId, design.id, round.rev) : []
	);
	const entry = $derived(
		design && round ? designs.boardsEntry(hostId, projectId, design.id, round.rev) : null
	);

	$effect(() => {
		void designs.isOnline(hostId);
		if (!design || !round) return;
		untrack(() => void designs.loadBoards(hostId, projectId, design.id, round.rev));
	});

	const latestNumber = $derived(design?.rounds[0]?.number ?? 0);
	const stateLabel = $derived(
		!round
			? ''
			: round.working
				? t('designStateWorking')
				: round.approved
					? t('designStateApproved')
					: round.number < latestNumber
						? t('designStateOld')
						: t('designStateChoice')
	);
	const boardsText = $derived(
		boards.length === 1
			? t('designBoardsOne')
			: boards.length > 1
				? t('designBoardsMany', { count: boards.length })
				: ''
	);
	const thumbWidth = $derived(boards.length <= 1 ? 160 : boards.length === 2 ? 118 : 96);

	function openBoard(boardId?: string): void {
		if (!design || !round) return;
		designs.openBoard(hostId, projectId, design.id, round.rev, boardId ?? boards[0]?.id);
	}
</script>

{#if design && round}
	<div class="design-card">
		<button type="button" class="card-head" onclick={() => openBoard()}>
			<IconDesign size={20} />
			<span class="row-c">
				<strong>{design.name}</strong>
				<small>
					{t('designVersion', { number: round.number })}{stateLabel ? ` · ${stateLabel}` : ''}{boardsText
						? ` · ${boardsText}`
						: ''}
				</small>
			</span>
			<IconChevronRight size={18} />
		</button>

		{#if boards.length > 0}
			<div class="thumbs">
				{#each boards as board (board.id)}
					<button
						type="button"
						class="thumb"
						onclick={() => openBoard(board.id)}
						aria-label={t('designOpenBoardAria', { name: board.name })}
					>
						<DesignThumb
							{hostId}
							{projectId}
							designId={design.id}
							rev={round.rev}
							boardId={board.id}
							width={thumbWidth}
						/>
						<small>{board.name}</small>
					</button>
				{/each}
			</div>
		{:else if entry?.status === 'error'}
			<p class="hint">{entry.error ?? t('designBoardLoadFailed')}</p>
		{:else if entry?.status === 'ready'}
			<p class="hint">{t('designBoardMissing')}</p>
		{:else}
			<div class="loading-row" role="status" aria-label={t('designLoading')}>
				<span class="spinner"></span>
			</div>
		{/if}
	</div>
{:else if settled && !match && toolCallId}
	<p class="missing">{t('designNotAvailable')}</p>
{/if}

<style>
	.design-card {
		width: 100%;
		max-width: 100%;
		min-width: 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.card-head {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 56px;
		padding: 8px 12px;
		border: 0;
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.card-head > :global(svg) {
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
		font-size: 14.5px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.row-c small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.thumbs {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		padding: 0 11px 12px;
		min-width: 0;
	}

	.thumb {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 5px;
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

	.thumb small {
		font-size: 12px;
		line-height: 1.3;
		color: var(--ink-muted);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.hint {
		margin: 0;
		padding: 0 12px 12px;
		font-size: 13px;
		line-height: 1.4;
		color: var(--warn);
		overflow-wrap: anywhere;
	}

	.loading-row {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 64px;
	}

	.spinner {
		width: 16px;
		height: 16px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	.missing {
		margin: 0;
		padding: 8px 12px;
		font-size: 13px;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
