<!--
  DesignVersionsSheet.svelte — Versioni di un design, dalla piu' recente.
  Segnala quelle superate e quale e' aperta; scegliendone una si cambia tavola.
-->
<script lang="ts">
	import { designs } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import { IconChevronRight, IconClose, IconViewPreview } from '../../icons.ts';
	import { scrim, bottomSheet } from '../../motion.ts';

	let {
		hostId,
		projectId,
		designId,
		currentRev,
		onSelect,
		onClose
	}: {
		hostId: string;
		projectId: string;
		designId: string;
		currentRev: string;
		onSelect: (rev: string) => void;
		onClose: () => void;
	} = $props();

	const design = $derived(designs.designById(hostId, projectId, designId));
	const rounds = $derived(designs.roundsOf(hostId, projectId, designId));
	const latestNumber = $derived(rounds[0]?.number ?? 0);

	function stateLabel(number: number, working: boolean, approved: boolean): string {
		if (working) return t('designStateWorking');
		if (approved) return t('designStateApproved');
		if (number < latestNumber) return t('designStateOld');
		return t('designStateChoice');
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
		aria-label={t('designVersions')}
	>
		<div class="remote-grip" aria-hidden="true"></div>
		<header class="sheet-head">
			<div class="titles">
				<h2>{t('designVersions')}</h2>
				{#if design}
					<small>{design.name}</small>
				{/if}
			</div>
			<button type="button" class="icon-btn" onclick={onClose} aria-label={t('close')} title={t('close')}>
				<IconClose size={20} />
			</button>
		</header>

		<div class="sheet-body">
			{#each rounds as round (round.rev)}
				<button
					type="button"
					class="version-row"
					aria-current={round.rev === currentRev}
					onclick={() => onSelect(round.rev)}
				>
					<span class="row-c">
						<strong>
							{t('designVersion', { number: round.number })}{round.title ? ` · ${round.title}` : ''}
						</strong>
						<small>{stateLabel(round.number, round.working, round.approved)}</small>
					</span>
					{#if round.rev === currentRev}
						<span class="open-tag">
							<IconViewPreview size={16} />
							{t('designVersionOpen')}
						</span>
					{:else}
						<IconChevronRight size={18} />
					{/if}
				</button>
			{/each}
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
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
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

	.version-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 56px;
		padding: 10px 8px;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		min-width: 0;
	}

	.version-row:active {
		background: var(--bg-hover);
	}

	.version-row > :global(svg) {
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
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.row-c small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.open-tag {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 13px;
		color: var(--brand-ink);
		padding: 4px 2px;
	}
</style>
