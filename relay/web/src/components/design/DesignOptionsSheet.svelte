<!--
  DesignOptionsSheet.svelte — Opzioni dichiarate dalla tavola interattiva:
  interruttori e scelte. Ogni cambiamento si rifa' subito dentro la tavola.
-->
<script lang="ts">
	import type { RemoteBoard } from '../../../../src/protocol.ts';
	import { t } from '../../i18n.ts';
	import { IconClose } from '../../icons.ts';
	import { scrim, bottomSheet } from '../../motion.ts';

	let {
		board,
		values,
		onChange,
		onReset,
		onClose
	}: {
		board: RemoteBoard;
		values: Record<string, boolean | string>;
		onChange: (id: string, value: boolean | string) => void;
		onReset: () => void;
		onClose: () => void;
	} = $props();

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
		aria-label={t('designOptions')}
	>
		<div class="remote-grip" aria-hidden="true"></div>
		<header class="sheet-head">
			<div class="titles">
				<h2>{t('designOptions')}</h2>
				<small>{board.name}</small>
			</div>
			<button type="button" class="icon-btn" onclick={onClose} aria-label={t('close')} title={t('close')}>
				<IconClose size={20} />
			</button>
		</header>

		<div class="sheet-body">
			{#each board.options as option (option.id)}
				{#if option.type === 'toggle'}
					{@const checked = values[option.id] === true}
					<button
						type="button"
						class="option-row"
						role="switch"
						aria-checked={checked}
						onclick={() => onChange(option.id, !checked)}
					>
						<span class="row-c"><strong>{option.label}</strong></span>
						<span class="sw" aria-checked={checked}></span>
					</button>
				{:else}
					{@const current = String(values[option.id] ?? option.value)}
					<div class="option-row choice-row">
						<span class="row-c"><strong>{option.label}</strong></span>
						<div class="choices" role="group" aria-label={option.label}>
							{#each option.choices ?? [] as choice (choice.value)}
								<button
									type="button"
									class="choice-btn"
									aria-pressed={current === choice.value}
									onclick={() => onChange(option.id, choice.value)}
								>
									{choice.label}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			{/each}
		</div>

		<div class="sheet-foot">
			<button type="button" class="ui-button ui-button-secondary foot-btn" onclick={onReset}>
				{t('designOptionsReset')}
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

	.option-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		min-height: 52px;
		padding: 10px 8px;
		border: 0;
		border-bottom: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		text-align: left;
		min-width: 0;
	}

	button.option-row {
		cursor: pointer;
	}

	button.option-row:active {
		background: var(--bg-hover);
	}

	.choice-row {
		flex-wrap: wrap;
	}

	.row-c {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-c strong {
		font-size: 14px;
		font-weight: 550;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.sw {
		position: relative;
		flex: none;
		width: 46px;
		height: 28px;
		border-radius: 99px;
		background: var(--line-strong);
		transition: background var(--dur-fast);
	}

	.sw::after {
		content: '';
		position: absolute;
		left: 3px;
		top: 3px;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--ink);
		transition: transform var(--dur-menu) var(--ease-out);
	}

	.sw[aria-checked='true'] {
		background: var(--brand-ink);
	}

	.sw[aria-checked='true']::after {
		transform: translateX(18px);
		background: var(--bg-sunken);
	}

	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		min-width: 0;
	}

	.choice-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}

	.choice-btn[aria-pressed='true'] {
		color: var(--ink);
		border-color: var(--brand-ink);
		background: var(--bg-hover);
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
