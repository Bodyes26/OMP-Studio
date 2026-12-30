<!--
  MachinePickSheet.svelte — Scelta della macchina per la nuova chat di un progetto.
  Home V3 (S-04): il pulsante accanto a «Nuova chat» apre questo foglio quando
  il progetto vive su piu macchine. Una macchina spenta non si sceglie; la
  riga dice se la Principale e' libera, in attesa o al lavoro.
-->
<script lang="ts">
	import { t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { getLaneStatus } from '../projectHelpers.ts';
	import { machineOptions, type MachineOption, type ProjectGroup } from '../multiMachine.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { IconCheck, IconClose } from '../icons.ts';
	import { scrim, bottomSheet } from '../motion.ts';

	let {
		group,
		value = null,
		onPick,
		onClose
	}: {
		group: ProjectGroup;
		value?: string | null;
		onPick: (machineId: string) => void;
		onClose: () => void;
	} = $props();

	const options = $derived(machineOptions(group));
	const net = $derived(connection.status === 'connected');

	const lastUsedId = $derived.by(() => {
		let best: MachineOption | null = null;
		for (const option of options) {
			if (option.lastUsedAt == null) continue;
			if (!best || option.lastUsedAt > (best.lastUsedAt ?? 0)) best = option;
		}
		return best?.id ?? null;
	});

	function ago(ts: number): string {
		const diff = Math.max(0, Date.now() - ts);
		const minute = 60_000;
		const hour = 60 * minute;
		const day = 24 * hour;
		if (diff < minute) return t('homeAgoNow');
		if (diff < hour) return t('homeAgoMinutes', { count: Math.round(diff / minute) });
		if (diff < day) {
			const hours = Math.round(diff / hour);
			return hours <= 1 ? t('homeAgoHour') : t('homeAgoHours', { count: hours });
		}
		if (diff < 2 * day) return t('homeAgoYesterday');
		return t('homeAgoDays', { count: Math.round(diff / day) });
	}

	function stateText(option: MachineOption): string {
		if (!net) return t('homeMachineNoConnection');
		if (!option.online) {
			const host = connection.hosts.find((candidate) => candidate.id === option.copy.hostId);
			const lastSeen = host?.lastSeenAt;
			return lastSeen ? t('homeMachineOfflineLast', { time: ago(lastSeen) }) : t('homeMachineOffline');
		}
		const main = option.copy.project.lanes.find((lane) => lane.kind === 'main');
		if (!main) return t('homeMachineFree');
		const status = getLaneStatus(option.copy.project, main);
		if (status === 'idle') return t('homeMachineFree');
		if (status === 'question') return t('homeMachineQuestion');
		const activity = main.agent.activity?.text;
		return activity
			? t('homeMachineWorkingActivity', { activity })
			: t('homeMachineWorking');
	}

	function choose(option: MachineOption): void {
		onPick(option.id);
		onClose();
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape' && !event.defaultPrevented) onClose();
	}}
/>

<div
	class="remote-backdrop"
	transition:scrim
	onclick={(event) => {
		if (event.target === event.currentTarget) onClose();
	}}
	role="presentation"
>
	<div
		class="remote-sheet"
		transition:bottomSheet
		role="dialog"
		aria-modal="true"
		aria-label={t('homeMachinePickTitle')}
	>
		<div class="remote-grip" aria-hidden="true"></div>

		<div class="mp-head">
			<div class="mp-titles">
				<h2>{t('homeMachinePickTitle')}</h2>
				<small class="trunc">{group.name}</small>
			</div>
			<button type="button" class="mp-close" onclick={onClose} aria-label={t('close')}>
				<IconClose />
			</button>
		</div>

		<div class="mp-list" role="radiogroup" aria-label={t('homeMachineAria')}>
			{#each options as option (option.id)}
				{@const online = net && option.online}
				<button
					type="button"
					class="mp-row"
					role="radio"
					aria-checked={value === option.id}
					disabled={!online}
					onclick={() => choose(option)}
					data-testid={`machine-pick-${option.id}`}
				>
					<MachineGlyph kind={online ? 'remote' : 'offline'} size={18} />
					<span class="mp-info">
						<strong class="trunc">{option.name}</strong>
						<small class="trunc">{stateText(option)}</small>
						{#if option.id === lastUsedId}
							<small class="mp-last">{t('homeMachineLastUsed')}</small>
						{/if}
					</span>
					{#if value === option.id}
						<span class="mp-check selected"><IconCheck /></span>
					{:else}
						<span class="mp-check"></span>
					{/if}
				</button>
			{/each}
		</div>
	</div>
</div>

<style>
	.mp-head {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 0 8px 4px;
	}

	.mp-titles {
		flex: 1;
		min-width: 0;
	}

	.mp-titles h2 {
		margin: 0;
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
	}

	.mp-titles small {
		display: block;
		font-size: 13px;
		color: var(--ink-muted);
	}

	.mp-close {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		--icon-size: 18px;
	}

	.mp-close:active {
		background: var(--bg-hover);
	}

	.mp-list {
		display: flex;
		flex-direction: column;
	}

	.mp-row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 60px;
		padding: 10px 4px;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		text-align: left;
		color: var(--ink);
	}

	.mp-row:active:not(:disabled) {
		background: var(--bg-hover);
	}

	.mp-row:disabled {
		opacity: 0.55;
		cursor: default;
	}

	.mp-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.mp-info strong {
		font-size: 15px;
		font-weight: 600;
	}

	.mp-info small {
		font-size: 13px;
		color: var(--ink-muted);
	}

	.mp-info small.mp-last {
		font-size: 12px;
		color: var(--ink-faint);
	}

	.mp-check {
		flex: none;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		--icon-size: 20px;
	}

	.mp-check.selected {
		color: var(--brand-ink);
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
