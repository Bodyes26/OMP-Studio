<script lang="ts">
	/**
	 * Banner fisso in cima alla chat per l'obiettivo della sessione (goal mode):
	 * titolo, stato, avanzamento dei tentativi contro il tetto, budget di token,
	 * tempo e Pausa / Riprendi / Stop. Vale per ogni obiettivo, creato con
	 * l'intervista, con `/goal` o dall'agente con lo strumento `goal`.
	 *
	 * Sostituisce il vecchio riquadro nel vassoio del composer: l'obiettivo non
	 * e' una cosa da fare adesso ma la cornice di tutta la sessione.
	 */
	import { m } from '#lib/paraglide/messages.js';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { IconTarget, IconPause, IconPlay, IconStop, IconCheck, IconClose, IconChevronDown, IconChevronUp } from '#lib/icons.ts';
	import { formatTokens } from '#lib/utils/format.ts';
	import { formatTrayDuration } from '../subagentActivity';
	import { trayFold } from '../motion.ts';
	import type { Goal } from '../wire';
	import { goalSection, goalTitle } from '../guidedGoal';
	import { lexMarkdownInline } from '../markdown';
	import MarkdownInline from './MarkdownInline.svelte';

	let {
		goal,
		attempts = 0,
		cap = null,
		busy = false,
		onPause,
		onResume,
		onDrop,
		onDismiss
	} = $props<{
		goal: Goal;
		attempts?: number;
		cap?: number | null;
		/** Un'operazione sul goal e' in volo: i pulsanti aspettano. */
		busy?: boolean;
		onPause?: () => void;
		onResume?: () => void;
		onDrop?: () => void;
		/** Solo per l'obiettivo completato: toglie il banner. */
		onDismiss?: () => void;
	}>();

	let confirmingStop = $state(false);
	let details = $state(false);

	const title = $derived(goalTitle(goal.objective));
	const criteria = $derived(goalSection(goal.objective, 'success criteria'));
	const verification = $derived(goalSection(goal.objective, 'verification'));
	const complete = $derived(goal.status === 'complete');
	const statusLabel = $derived.by(() => {
		switch (goal.status) {
			case 'active':
				return m.chat_v2_tray_goal_status_active();
			case 'paused':
				return m.chat_v2_tray_goal_status_paused();
			case 'budget-limited':
				return m.chat_v2_tray_goal_status_budget_limited();
			case 'complete':
				return m.chat_v2_tray_goal_status_complete();
			default:
				return goal.status;
		}
	});
	const budgetPct = $derived(
		goal.tokenBudget && goal.tokenBudget > 0 ? Math.min(100, (goal.tokensUsed / goal.tokenBudget) * 100) : null
	);
	const segments = $derived(cap && cap > 0 && cap <= 20 ? Array.from({ length: cap }, (_, i) => i) : []);
	const elapsed = $derived(formatTrayDuration(goal.timeUsedSeconds * 1000) || '0s');
</script>

<section
	class="gbanner"
	class:complete
	class:paused={goal.status === 'paused' || goal.status === 'budget-limited'}
	aria-label={m.chat_v2_tray_goal_title()}
	transition:trayFold
>
	<div class="gb-row">
		<span class="gb-icon" aria-hidden="true">{#if complete}<IconCheck />{:else}<IconTarget />{/if}</span>
		<b class="gb-title" title={title}>{title}</b>
		<span
			class="gb-badge"
			class:live={goal.status === 'active'}
			class:ok={complete}
			class:warn={goal.status === 'paused' || goal.status === 'budget-limited'}>{statusLabel}</span
		>
		{#if confirmingStop}
			<span class="gb-confirm" role="alert">{m.goal_banner_stop_confirm()}</span>
			<Tooltip text={m.goal_banner_stop()} placement="top" offset={4}>
				<button
					type="button"
					class="ui-button ui-button-secondary ui-button-sm gb-btn gb-btn-compact danger"
					disabled={busy}
					aria-label={m.goal_banner_stop()}
					onclick={() => { confirmingStop = false; onDrop?.(); }}
				>
					<IconStop aria-hidden="true" /><span class="gb-btn-label">{m.goal_banner_stop()}</span>
				</button>
			</Tooltip>
			<button type="button" class="ui-button ui-button-secondary ui-button-sm gb-btn" onclick={() => (confirmingStop = false)}>
				{m.chat_v2_tray_goal_drop_confirm_no()}
			</button>
		{:else if complete}
			{#if onDismiss}
				<Tooltip text={m.goal_banner_dismiss()} placement="top" offset={4}>
					<button
						type="button"
						class="ui-button ui-button-ghost ui-button-sm gb-btn icon"
						aria-label={m.goal_banner_dismiss()}
						onclick={() => onDismiss?.()}
					>
						<IconClose aria-hidden="true" />
					</button>
				</Tooltip>
			{/if}
		{:else}
			{#if goal.status === 'active'}
				<Tooltip text={m.chat_v2_tray_goal_action_pause()} placement="top" offset={4}>
					<button
						type="button"
						class="ui-button ui-button-secondary ui-button-sm gb-btn gb-btn-compact"
						disabled={busy}
						aria-label={m.chat_v2_tray_goal_action_pause()}
						onclick={() => onPause?.()}
					>
						<IconPause aria-hidden="true" /><span class="gb-btn-label">{m.chat_v2_tray_goal_action_pause()}</span>
					</button>
				</Tooltip>
			{:else}
				<Tooltip text={m.chat_v2_tray_goal_action_resume()} placement="top" offset={4}>
					<button
						type="button"
						class="ui-button ui-button-secondary ui-button-sm gb-btn gb-btn-compact"
						disabled={busy}
						aria-label={m.chat_v2_tray_goal_action_resume()}
						onclick={() => onResume?.()}
					>
						<IconPlay aria-hidden="true" /><span class="gb-btn-label">{m.chat_v2_tray_goal_action_resume()}</span>
					</button>
				</Tooltip>
			{/if}
			<Tooltip text={m.goal_banner_stop()} placement="top" offset={4}>
				<button
					type="button"
					class="ui-button ui-button-secondary ui-button-sm gb-btn gb-btn-compact"
					disabled={busy}
					aria-label={m.goal_banner_stop()}
					onclick={() => (confirmingStop = true)}
				>
					<IconStop aria-hidden="true" /><span class="gb-btn-label">{m.goal_banner_stop()}</span>
				</button>
			</Tooltip>
		{/if}
		<Tooltip
			text={details ? m.goal_banner_hide_details() : m.goal_banner_details()}
			placement="bottom"
			offset={4}
		>
			<button
				type="button"
				class="ui-button ui-button-ghost ui-button-sm gb-btn icon"
				aria-expanded={details}
				aria-label={details ? m.goal_banner_hide_details() : m.goal_banner_details()}
				onclick={() => (details = !details)}
			>
				{#if details}<IconChevronUp aria-hidden="true" />{:else}<IconChevronDown aria-hidden="true" />{/if}
			</button>
		</Tooltip>
	</div>

	<div class="gb-stats">
		<div class="gstat">
			<span class="gs-k">{m.goal_banner_attempt()}</span>
			<b class="font-mono tabular-nums">{attempts}{#if cap}<span class="faint">/{cap}</span>{/if}</b>
		</div>
		{#if segments.length}
			<div
				class="gb-segs"
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={cap ?? segments.length}
				aria-valuenow={Math.min(attempts, cap ?? segments.length)}
				aria-label={m.goal_banner_progress({ done: attempts, total: cap ?? 0 })}
			>
				{#each segments as i (i)}
					<i class:done={i < attempts - (goal.status === 'active' && !complete ? 1 : 0)} class:cur={goal.status === 'active' && i === attempts - 1}></i>
				{/each}
			</div>
		{/if}
		<div class="gstat grow">
			<span class="gs-k">
				{#if goal.tokenBudget}
					{m.chat_v2_tray_goal_tokens_budget({ used: formatTokens(goal.tokensUsed), budget: formatTokens(goal.tokenBudget) })}
				{:else}
					{m.chat_v2_tray_goal_tokens({ used: formatTokens(goal.tokensUsed) })}
				{/if}
			</span>
			{#if budgetPct !== null}
				<div class="bbar" class:hot={budgetPct >= 85}><i style:width="{budgetPct}%"></i></div>
			{/if}
		</div>
		<div class="gstat">
			<span class="gs-k">{m.goal_banner_time()}</span>
			<b class="font-mono tabular-nums">{elapsed}</b>
		</div>
	</div>

	{#if details}
		<div class="gb-details">
			{#if criteria.length}
				<div class="gk">{m.guided_goal_field_criteria()}</div>
				<ul>
					{#each criteria as item, i (i)}
						<li class:ok={complete}><MarkdownInline tokens={lexMarkdownInline(item)} /></li>
					{/each}
				</ul>
			{/if}
			{#if verification.length}
				<div class="gk">{m.guided_goal_field_verification()}</div>
				<ul>
					{#each verification as item, i (i)}
						<li><MarkdownInline tokens={lexMarkdownInline(item)} /></li>
					{/each}
				</ul>
			{/if}
			{#if !criteria.length && !verification.length}
				<p class="gb-objective">{goal.objective}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	.gbanner {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: 10px var(--space-4);
		container-type: inline-size;
		border-bottom: 1px solid color-mix(in oklab, var(--brand) 40%, var(--line));
		background: color-mix(in oklab, var(--brand) 6%, var(--bg-raised));
		min-width: 0;
		z-index: var(--z-sticky);
	}
	.gbanner.paused {
		border-bottom-color: color-mix(in oklab, var(--warn) 40%, var(--line));
		background: color-mix(in oklab, var(--warn) 5%, var(--bg-raised));
	}
	.gbanner.complete {
		border-bottom-color: color-mix(in oklab, var(--success) 45%, var(--line));
		background: color-mix(in oklab, var(--success) 6%, var(--bg-raised));
	}
	.gb-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		min-width: 0;
	}
	.gb-row :global(.tooltip-wrapper) {
		flex: none;
	}
	.gb-icon {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 15px;
	}
	.gbanner.complete .gb-icon {
		color: var(--success);
	}
	.gb-title {
		flex: 1 1 7rem;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--ink);
		/* Il titolo cede spazio ma non fino a sparire: sotto questa soglia i
		   controlli vanno a capo invece di comprimerlo. */
		min-width: 5rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.gb-badge {
		flex: none;
		font-size: var(--text-caption);
		font-weight: 500;
		padding: 1px 7px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		color: var(--ink-muted);
	}
	/* Attivo e' lo stato normale, non un avviso: usa l'accento del banner.
	   L'ambra resta per pausa e limite budget, il verde per il completato. */
	.gb-badge.live {
		color: var(--brand-ink);
		border-color: color-mix(in oklab, var(--brand) 45%, transparent);
	}
	.gb-badge.warn {
		color: var(--warn);
		border-color: color-mix(in oklab, var(--warn) 45%, transparent);
		background: color-mix(in oklab, var(--warn) 10%, transparent);
	}
	.gb-badge.ok {
		color: var(--success);
		border-color: color-mix(in oklab, var(--success) 45%, transparent);
	}
	.gb-confirm {
		font-size: var(--text-xs);
		color: var(--warn);
		font-weight: 500;
		white-space: nowrap;
	}
	.gb-btn {
		flex: none;
		box-sizing: border-box;
		--icon-size: 12px;
	}
	.gb-btn.icon {
		width: 24px;
		padding: 0;
		justify-content: center;
		color: var(--ink-muted);
	}
	.gb-btn.danger:not(:disabled) {
		color: var(--danger);
		border-color: color-mix(in oklab, var(--danger) 45%, transparent);
	}
	.gb-btn:disabled {
		cursor: default;
	}
	/* Su colonne strette Pausa/Riprendi/Stop restano icone riconoscibili:
	   il nome arriva da Tooltip e aria-label. */
	@container (max-width: 420px) {
		.gb-btn-compact {
			width: 24px;
			padding: 0;
		}
		.gb-btn-label {
			display: none;
		}
	}
	.gb-stats {
		display: flex;
		align-items: flex-end;
		gap: var(--space-4);
		min-width: 0;
		flex-wrap: wrap;
	}
	.gstat {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		font-variant-numeric: tabular-nums;
	}
	.gstat b {
		font-size: var(--text-sm);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}
	.gstat.grow {
		flex: 1;
		min-width: 140px;
	}
	.gs-k {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
	}
	.faint {
		color: var(--ink-faint);
	}
	.gb-segs {
		display: flex;
		gap: 3px;
		align-items: flex-end;
		padding-bottom: 4px;
	}
	.gb-segs i {
		display: block;
		width: 14px;
		height: 6px;
		border-radius: 2px;
		background: var(--line);
	}
	.gb-segs i.done {
		background: var(--brand);
	}
	.gb-segs i.cur {
		background: color-mix(in oklab, var(--brand) 55%, var(--line));
		animation: gb-pulse 1.6s ease-in-out infinite;
	}
	@keyframes gb-pulse {
		50% {
			opacity: 0.55;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.gb-segs i.cur {
			animation: none;
		}
	}
	.bbar {
		height: 5px;
		background: var(--line);
		border-radius: 3px;
		overflow: hidden;
		margin-bottom: 4px;
	}
	.bbar i {
		display: block;
		height: 100%;
		background: var(--brand);
		transition: width 0.4s var(--ease-out);
	}
	.bbar.hot i {
		background: var(--warn);
	}
	.gb-details {
		border-top: 1px solid var(--line);
		padding-top: 6px;
		font-size: var(--text-xs);
		color: var(--ink-muted);
		max-height: 30vh;
		overflow-y: auto;
		scrollbar-gutter: stable;
	}
	.gb-details ul {
		margin: 2px 0 6px;
		padding-left: 18px;
	}
	.gb-details li.ok {
		color: var(--ink);
	}
	.gk {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.gb-objective {
		margin: 0;
		white-space: pre-wrap;
	}
</style>
