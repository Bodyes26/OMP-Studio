<!--
	Card di `corsia_revisione`: la richiesta della Principale fa comparire qui la
	revisione del brief di un prototipo Lab fermo in attesa di decisione. Mostra
	il brief vero, chiede il clic dell'utente (approva con cronologia o
	compattazione, chiede modifiche, chiude) e solo dopo risponde al bridge.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconCheck,
		IconPlan,
		IconRefresh,
		IconWarning
	} from '#lib/icons.ts';
	import Segmented, { type SegmentedOption } from '#lib/ui/Segmented.svelte';
	import { agentLanes } from '#lib/lanes/agentLanes.svelte.ts';
	import Markdown from '../../components/Markdown.svelte';
	import { lexMarkdown } from '../../markdown';
	import { asRecord, resultText, str, type ToolRenderProps } from '../types';

	type ReviewMode = 'keep' | 'compact';

	/** `docked`: mostrata dal riquadro della pagina, fuori dalla trascrizione. */
	let { args, result, running, toolCallId, docked = false }: ToolRenderProps & { docked?: boolean } = $props();

	$effect(() => {
		if (toolCallId && !docked) return agentLanes.attachCard(toolCallId);
	});

	const pending = $derived(toolCallId ? agentLanes.planReviews[toolCallId] : undefined);
	const resolved = $derived(toolCallId ? agentLanes.resolvedPlanReviews[toolCallId] : undefined);
	const details = $derived(asRecord(result?.details) ?? {});
	const planTitle = $derived(str(details.titolo) ?? pending?.laneTitle ?? str(args.prototipo) ?? '');
	let mode = $state<ReviewMode>('keep');
	let feedback = $state('');

	const busy = $derived(pending?.resolving === true || resolved !== undefined);
	const waiting = $derived(Boolean(pending) && !resolved);
	const tokens = $derived(pending?.content ? lexMarkdown(pending.content) : []);
	const modeOptions = $derived<SegmentedOption<ReviewMode>[]>([
		{
			value: 'keep',
			label: m.corsia_review_mode_keep(),
			tooltip: m.corsia_review_mode_keep_desc()
		},
		{
			value: 'compact',
			label: m.corsia_review_mode_compact(),
			tooltip: m.corsia_review_mode_compact_desc()
		}
	]);
	const outcomeText = $derived.by(() => {
		if (!resolved) return '';
		if (!resolved.ok) {
			return m.corsia_review_error({ error: resolved.error ?? '—' });
		}
		if (resolved.action === 'approve') {
			return resolved.mode === 'compact'
				? m.corsia_review_approved_compact()
				: m.corsia_review_approved_keep();
		}
		if (resolved.action === 'refine') return m.corsia_review_refined();
		return m.corsia_review_cancelled();
	});

	function approve() {
		if (!toolCallId || busy) return;
		void agentLanes.resolvePlanReview(toolCallId, { action: 'approve', mode });
	}

	function refine() {
		const text = feedback.trim();
		if (!toolCallId || busy || !text) return;
		void agentLanes.resolvePlanReview(toolCallId, { action: 'refine', feedback: text });
	}

	function cancel() {
		if (!toolCallId || busy) return;
		void agentLanes.resolvePlanReview(toolCallId, { action: 'cancel' });
	}
</script>

<article
	class="review-card"
	class:is-waiting={waiting && !busy}
	aria-label={m.corsia_review_title()}
>
	<header class="rv-head">
		<span class="rv-icon" aria-hidden="true"><IconPlan /></span>
		<div class="rv-head-text">
			<div class="rv-title">{m.corsia_review_title()}</div>
			{#if planTitle}
				<div class="rv-sub">{planTitle}{#if pending?.title} · {pending.title}{/if}</div>
			{/if}
		</div>
	</header>

	<div class="rv-body">
		{#if resolved}
			<p class="rv-outcome" class:error={!resolved.ok}>
				{#if resolved.ok}<IconCheck aria-hidden="true" />{:else}<IconWarning aria-hidden="true" />{/if}
				{outcomeText}
			</p>
			{#if resolved.ok && resolved.savedPath}
				<p class="rv-hint font-mono">{m.corsia_review_saved({ path: resolved.savedPath })}</p>
			{/if}
			{#if resolved.warning}
				<p class="rv-hint">{resolved.warning}</p>
			{/if}
		{:else if pending}
			<p class="rv-desc">{m.corsia_review_desc({ title: pending.laneTitle })}</p>

			<section class="rv-doc-section" aria-label={m.corsia_review_document()}>
				<div class="rv-label">
					{m.corsia_review_document()}
					<span class="rv-file font-mono">{pending.planFilePath}</span>
				</div>
				<div class="rv-doc"><Markdown {tokens} /></div>
			</section>

			<div class="rv-field">
				<div class="rv-label">{m.corsia_review_mode()}</div>
				<Segmented
					options={modeOptions}
					value={mode}
					disabled={busy}
					ariaLabel={m.corsia_review_mode()}
					onChange={(value) => (mode = value)}
				/>
				<p class="rv-hint">
					{mode === 'keep' ? m.corsia_review_mode_keep_desc() : m.corsia_review_mode_compact_desc()}
				</p>
			</div>

			<label class="rv-field">
				<span class="rv-label">{m.corsia_review_feedback()}</span>
				<textarea
					class="rv-feedback"
					rows="3"
					bind:value={feedback}
					disabled={busy}
					placeholder={m.corsia_review_feedback_placeholder()}
					aria-label={m.corsia_review_feedback()}
				></textarea>
			</label>

			<div class="rv-actions">
				<button type="button" class="ui-button ui-button-primary rv-btn" disabled={busy} onclick={approve}>
					{#if busy}<span class="spin" aria-hidden="true"><IconRefresh /></span>{:else}<IconCheck aria-hidden="true" />{/if}
					{m.corsia_review_approve()}
				</button>
				<button
					type="button"
					class="ui-button ui-button-secondary rv-btn"
					disabled={busy || !feedback.trim()}
					onclick={refine}
				>
					{m.corsia_review_refine()}
				</button>
				<button type="button" class="rv-cancel" disabled={busy} onclick={cancel}>
					{m.corsia_review_cancel()}
				</button>
			</div>
			<p class="rv-hint" role="status">{m.corsia_review_waiting()}</p>
		{:else if running}
			<p class="rv-desc">
				<span class="spin" aria-hidden="true"><IconRefresh /></span>
				{m.corsia_review_running()}
			</p>
		{:else}
			<p class="rv-desc">{resultText(result) || m.corsia_review_closed()}</p>
		{/if}
	</div>
</article>

<style>
	.review-card {
		width: 100%;
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		font-size: var(--text-trace);
		line-height: 1.5;
		margin: 6px 0;
		overflow: hidden;
	}

	.review-card.is-waiting {
		box-shadow: inset 0 0 0 1.5px var(--warn);
		border-color: transparent;
	}

	.rv-head {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--line);
	}

	.rv-icon {
		--icon-size: 14px;
		display: inline-flex;
		color: var(--warn);
		padding-top: 2px;
	}

	.rv-head-text {
		min-width: 0;
	}

	.rv-title {
		font-size: var(--text-body);
		font-weight: 500;
		color: var(--ink);
	}

	.rv-sub {
		font-size: var(--text-meta);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.rv-body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 10px 12px;
		min-width: 0;
	}

	.rv-desc,
	.rv-hint,
	.rv-outcome {
		margin: 0;
	}

	.rv-desc {
		color: var(--ink);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.rv-hint {
		color: var(--ink-muted);
		font-size: var(--text-meta);
	}

	.rv-outcome {
		--icon-size: 14px;
		display: inline-flex;
		align-items: flex-start;
		gap: 6px;
		color: var(--ink);
	}

	.rv-outcome :global(svg) {
		color: var(--success);
		flex-shrink: 0;
		margin-top: 2px;
	}

	.rv-outcome.error {
		color: var(--danger);
	}

	.rv-outcome.error :global(svg) {
		color: var(--danger);
	}

	.rv-doc-section,
	.rv-field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.rv-label {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		color: var(--ink-muted);
		font-size: var(--text-meta);
		font-weight: 500;
	}

	.rv-file {
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
		text-align: right;
	}

	.rv-doc {
		max-height: 360px;
		overflow: auto;
		padding: 10px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.rv-feedback {
		width: 100%;
		resize: vertical;
		min-height: 68px;
		padding: 8px 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-base);
		color: var(--ink);
		font: inherit;
	}

	.rv-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.rv-btn {
		--icon-size: 14px;
		gap: 6px;
		border-radius: var(--radius-full);
		padding-inline: 14px;
	}

	.rv-cancel {
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-meta);
		padding: 4px 6px;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.rv-cancel:hover:not(:disabled) {
		color: var(--ink);
		background: color-mix(in srgb, var(--ink) 8%, transparent);
	}

	.rv-cancel:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.spin {
		display: inline-flex;
		animation: review-spin 1s linear infinite;
	}

	@keyframes review-spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
	}
</style>
