<!--
  DesignCommentsSheet.svelte — Commenti di una versione del design, con numero
  del segnaposto, tavola e se il commento e' su un punto. I commenti delle altre
  versioni stanno sotto; toccandone uno si torna a quella tavola.
-->
<script lang="ts">
	import { designs, type DesignComment } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import { IconClose } from '../../icons.ts';
	import { scrim, bottomSheet } from '../../motion.ts';

	let {
		hostId,
		projectId,
		designId,
		rev,
		online,
		onGoTo,
		onNewComment,
		onClose
	}: {
		hostId: string;
		projectId: string;
		designId: string;
		rev: string;
		online: boolean;
		onGoTo: (rev: string, commentId: string) => void;
		onNewComment: () => void;
		onClose: () => void;
	} = $props();

	const design = $derived(designs.designById(hostId, projectId, designId));
	const rounds = $derived(designs.roundsOf(hostId, projectId, designId));
	const currentRound = $derived(rounds.find((round) => round.rev === rev));
	const current = $derived(designs.commentsFor(hostId, projectId, designId, rev));
	const others = $derived.by(() => {
		const list: DesignComment[] = [];
		for (const round of rounds) {
			if (round.rev === rev) continue;
			for (const comment of designs.commentsFor(hostId, projectId, designId, round.rev)) list.push(comment);
		}
		return list;
	});

	function boardName(commentRev: string, boardId: string): string {
		const board = designs.boardsFor(hostId, projectId, designId, commentRev).find((item) => item.id === boardId);
		return board?.name ?? boardId;
	}

	function versionLabel(commentRev: string): string {
		const round = rounds.find((item) => item.rev === commentRev);
		return round ? t('designVersion', { number: round.number }) : '';
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.preventDefault();
		onClose();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="remote-backdrop backdrop"
	transition:scrim
	onclick={(event) => {
		if (event.target === event.currentTarget) onClose();
	}}
	role="presentation"
>
	<div
		class="remote-sheet sheet"
		transition:bottomSheet
		role="dialog"
		aria-modal="true"
		aria-label={t('designComments')}
	>
		<div class="remote-grip" aria-hidden="true"></div>
		<header class="sheet-head">
			<div class="titles">
				<h2>{t('designComments')}</h2>
				{#if design}
					<small>
						{design.name} · {t('designVersion', { number: currentRound?.number ?? 0 })}
					</small>
				{/if}
			</div>
			<button type="button" class="icon-btn" onclick={onClose} aria-label={t('close')} title={t('close')}>
				<IconClose size={20} />
			</button>
		</header>

		<div class="sheet-body">
			{#if current.length > 0}
				{#each current as comment, index (comment.id)}
					<button type="button" class="comment-row" onclick={() => onGoTo(rev, comment.id)}>
						<span class="num" aria-hidden="true">{index + 1}</span>
						<span class="row-c">
							<strong>{comment.text}</strong>
							<small>
								{boardName(rev, comment.boardId)} ·
								{comment.point ? t('designOnPoint') : t('designOnBoard')}
							</small>
						</span>
					</button>
				{/each}
			{:else}
				<p class="empty">
					{t('designNoComments', { version: t('designVersion', { number: currentRound?.number ?? 0 }) })}
				</p>
			{/if}

			{#if others.length > 0}
				<div class="label">{t('designOtherVersions')}</div>
				{#each others as comment (comment.id)}
					<button type="button" class="comment-row" onclick={() => onGoTo(comment.rev, comment.id)}>
						<span class="num" aria-hidden="true">
							{designs.commentsFor(hostId, projectId, designId, comment.rev).findIndex((item) => item.id === comment.id) + 1}
						</span>
						<span class="row-c">
							<strong>{comment.text}</strong>
							<small>
								{versionLabel(comment.rev)} · {boardName(comment.rev, comment.boardId)} ·
								{comment.point ? t('designOnPoint') : t('designOnBoard')}
							</small>
						</span>
					</button>
				{/each}
			{/if}
		</div>

		<div class="sheet-foot">
			<button
				type="button"
				class="ui-button ui-button-primary foot-btn"
				disabled={!online}
				onclick={onNewComment}
			>
				{t('designNewComment')}
			</button>
		</div>
	</div>
</div>

<style>
	.backdrop {
		z-index: 40;
	}

	.sheet {
		max-height: min(78dvh, calc(var(--app-height, 100dvh) - 64px));
		overflow: hidden;
	}

	.sheet-head {
		flex: none;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
		padding: 0 4px 8px 4px;
		border-bottom: 1px solid var(--line);
	}

	.titles {
		flex: 1;
		min-width: 0;
		padding: 4px 0 0 4px;
	}

	.titles h2 {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
	}

	.titles small {
		display: block;
		margin-top: 2px;
		font-size: 13px;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.icon-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}

	.icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.sheet-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		padding: 4px 0;
	}

	.comment-row {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		width: 100%;
		min-height: 52px;
		padding: 10px 8px;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.comment-row:active {
		background: var(--bg-hover);
	}

	.num {
		flex: none;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50% 50% 50% 0;
		background: var(--warn);
		color: var(--bg-sunken);
		font-size: 13px;
		font-weight: 700;
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.row-c strong {
		font-size: 14px;
		font-weight: 500;
		line-height: 1.4;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}

	.row-c small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.label {
		padding: 14px 16px 4px;
		font-size: 13px;
		font-weight: 500;
		color: var(--ink-muted);
	}

	.empty {
		margin: 0;
		padding: 28px 20px;
		text-align: center;
		color: var(--ink-muted);
		font-size: 14px;
		line-height: 1.45;
	}

	.sheet-foot {
		flex: none;
		display: flex;
		gap: 10px;
		padding: 10px 12px 4px;
		border-top: 1px solid var(--line);
	}

	.foot-btn {
		flex: 1;
		min-height: 44px;
	}
</style>
