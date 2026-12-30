<!--
  DesignRow.svelte — Riga di un design gia' lavorato o approvato, con stato e
  versione. La cornice a sinistra e' la miniatura vera della prima tavola.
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
	const firstBoard = $derived(boards[0] ?? null);
	const stateLabel = $derived(
		!round
			? ''
			: round.working
				? t('designStateWorking')
				: round.approved
					? t('designStateApproved')
					: t('designStateChoice')
	);

	$effect(() => {
		void designs.isOnline(hostId);
		if (!round) return;
		untrack(() => void designs.loadBoards(hostId, projectId, design.id, round.rev));
	});

	const boardsText = $derived(
		boards.length === 1
			? t('designBoardsOne')
			: boards.length > 1
				? t('designBoardsMany', { count: boards.length })
				: ''
	);
</script>

{#if round}
	<button
		type="button"
		class="design-row"
		onclick={() =>
			designs.openBoard(hostId, projectId, design.id, round.rev, firstBoard?.id ?? undefined)}
	>
		<span class="frame">
			{#if firstBoard}
				<DesignThumb
					{hostId}
					{projectId}
					designId={design.id}
					rev={round.rev}
					boardId={firstBoard.id}
					width={44}
				/>
			{:else}
				<span class="frame-empty" aria-hidden="true"></span>
			{/if}
		</span>
		<span class="row-c">
			<strong>{design.name}</strong>
			<small>
				{stateLabel} · {t('designVersion', { number: round.number })}{boardsText ? ` · ${boardsText}` : ''}
			</small>
		</span>
		<IconChevronRight size={20} />
	</button>
{/if}

<style>
	.design-row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 60px;
		padding: 10px 16px;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.design-row > :global(svg) {
		flex: none;
		color: var(--ink-muted);
	}

	.frame {
		flex: none;
		display: grid;
		place-items: center;
		min-width: 44px;
	}

	.frame-empty {
		display: block;
		width: 22px;
		height: 38px;
		border-radius: var(--radius-md);
		box-shadow: 0 0 0 1px var(--line-strong);
		background: var(--bg-sunken);
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-c strong {
		font-size: 15px;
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
</style>
