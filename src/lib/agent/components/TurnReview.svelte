<script lang="ts">
	// Sotto il pie' del turno: lista di lavoro incompleta (fatti, CRI-005) ed
	// esito di «Controlla» (CRI-001…004). Lo stato e' scritto a parole: il
	// colore resta nel solo segno.
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose, IconListTodo } from '#lib/icons.ts';
	import StatusMark, { type StatusMarkType } from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import type { ReviewEvidence, ReviewPoint, ReviewState, TodoGaps } from '../turnReview';
	import type { TurnReviewState } from '../turnReview.svelte';

	let {
		review,
		gaps,
		onEvidence,
		onQuote,
		onName,
		onClose
	}: {
		review: TurnReviewState | null;
		gaps: TodoGaps | null;
		onEvidence: (item: ReviewEvidence) => void;
		onQuote: (point: ReviewPoint) => void;
		onName: (path: string, line: number) => void;
		onClose: () => void;
	} = $props();

	const LABELS: Record<ReviewState, () => string> = {
		addressed: m.turn_review_state_addressed,
		answered: m.turn_review_state_answered,
		claimed: m.turn_review_state_claimed,
		stale: m.turn_review_state_stale,
		contradicted: m.turn_review_state_contradicted,
		silent: m.turn_review_state_silent,
		unverifiable: m.turn_review_state_unverifiable
	};
	const MARKS: Record<ReviewState, StatusMarkType> = {
		addressed: 'completed',
		answered: 'completed',
		claimed: 'pending',
		stale: 'pending',
		contradicted: 'failed',
		silent: 'aborted',
		unverifiable: 'pending'
	};
	const MAX_REFERENCES = 5;
	const nameCheck = $derived(review && review.status !== 'running' ? review.names : null);
	const names = $derived(nameCheck === 'error' ? null : nameCheck);
</script>

{#snippet gapLine(label: string, items: string[])}
	<p class="gap">
		<span class="gap-icon" aria-hidden="true"><IconListTodo /></span>
		<span><strong>{label}</strong> {items.join(' · ')}</span>
	</p>
{/snippet}

<div class="turn-review">
	{#if gaps && gaps.open.length > 0}
		{@render gapLine(m.turn_review_todo_open({ count: gaps.open.length }), gaps.open)}
	{/if}
	{#if gaps && gaps.dropped.length > 0}
		{@render gapLine(m.turn_review_todo_dropped({ count: gaps.dropped.length }), gaps.dropped)}
	{/if}

	{#if review}
		<section class="panel" aria-label={m.turn_review_title()}>
			<header>
				<span class="title">{m.turn_review_title()}</span>
				{#if review.status !== 'running'}
					<Tooltip text={m.turn_review_close()} placement="top">
						<button type="button" class="close" aria-label={m.turn_review_close()} onclick={onClose}><IconClose /></button>
					</Tooltip>
				{/if}
			</header>
			<div role="status" aria-live="polite">
				{#if review.status === 'running'}
					<p class="line"><StatusMark status="running" active /><span class="text-shimmer">{m.turn_review_running()}</span></p>
				{:else if review.status === 'error'}
					<p class="line error">{m.turn_review_error({ error: review.message })}</p>
				{:else if review.points.length === 0}
					<p class="line">{m.turn_review_empty()}</p>
				{:else}
					<ul>
						{#each review.points as point, i (i)}
							<li>
								<span class="mark"><StatusMark status={MARKS[point.state]} active={false} /></span>
								<div class="body">
									<span class="label">{point.label}</span>
									<span class="state">{LABELS[point.state]()}</span>
									{#if point.quote}
										<button type="button" class="ref quote" onclick={() => onQuote(point)}>«{point.quote}»</button>
									{/if}
									{#each point.evidence as item (item.ref)}
										<button type="button" class="ref mono" onclick={() => onEvidence(item)}>
											{item.label}{item.ok ? '' : ` · ${m.turn_review_evidence_failed()}`}
										</button>
									{/each}
								</div>
							</li>
						{/each}
					</ul>
					<p class="note">{review.truncated ? m.turn_review_note_truncated() : m.turn_review_note()}</p>
				{/if}
				{#if nameCheck === 'error'}
					<p class="line">{m.turn_names_error()}</p>
				{:else if names && names.dangling.length + names.unused.length > 0}
					<h4>{m.turn_names_title()}</h4>
					<ul>
						{#each names.dangling as item (item.name)}
							<li>
								<span class="mark"><StatusMark status="failed" active={false} /></span>
								<div class="body">
									<span class="label mono">{item.name}</span>
									<span class="state">{m.turn_names_dangling({ count: item.usages.length })}</span>
									{#each item.usages.slice(0, MAX_REFERENCES) as usage (`${usage.path}:${usage.line}`)}
										<button type="button" class="ref mono" onclick={() => onName(usage.path, usage.line)}>{usage.path}:{usage.line}</button>
									{/each}
									{#if item.usages.length > MAX_REFERENCES}
										<span class="state">{m.turn_names_more({ count: item.usages.length - MAX_REFERENCES })}</span>
									{/if}
								</div>
							</li>
						{/each}
						{#each names.unused as item (item.name)}
							<li>
								<span class="mark"><StatusMark status="pending" active={false} /></span>
								<div class="body">
									<span class="label mono">{item.name}</span>
									<span class="state">{item.exported ? m.turn_names_unused_exported() : m.turn_names_unused()}</span>
									<button type="button" class="ref mono" onclick={() => onName(item.path, item.line)}>{item.path}:{item.line}</button>
								</div>
							</li>
						{/each}
					</ul>
					<p class="note">{names.partial ? m.turn_names_note_partial() : m.turn_names_note()}</p>
				{/if}
			</div>
		</section>
	{/if}
</div>

<style>
	.turn-review {
		display: grid;
		gap: var(--space-2);
		margin-top: var(--space-1);
		font-size: var(--text-trace);
		line-height: 1.45;
		color: var(--ink-muted);
	}

	.gap {
		display: flex;
		gap: var(--space-2);
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.gap strong {
		color: var(--ink);
		font-weight: 560;
	}

	.gap-icon {
		--icon-size: 14px;
		display: inline-flex;
		flex: none;
		margin-top: 2px;
	}

	.panel {
		padding: var(--space-2) var(--space-3) var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 24px;
	}

	.title {
		color: var(--ink);
		font-weight: 560;
	}

	.close {
		--icon-size: 12px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.close:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-1) 0 0;
	}

	.error {
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	ul {
		display: grid;
		gap: var(--space-2);
		margin: var(--space-1) 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		gap: var(--space-2);
		min-width: 0;
	}

	.mark {
		display: inline-flex;
		flex: none;
		justify-content: center;
		width: 16px;
		padding-top: 2px;
	}

	.body {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px var(--space-2);
		min-width: 0;
	}

	.label {
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	.ref {
		flex-basis: 100%;
		min-width: 0;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink-muted);
		font: inherit;
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}

	h4 {
		margin: var(--space-3) 0 0;
		color: var(--ink);
		font-size: inherit;
		font-weight: 560;
	}

	.label.mono {
		font-family: var(--font-mono);
	}

	.ref.mono {
		font-family: var(--font-mono);
		font-size: var(--text-meta);
	}

	.ref:hover {
		color: var(--ink);
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}

	.ref:focus-visible,
	.close:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: 1px;
		border-radius: var(--radius-sm);
	}

	.note {
		margin: var(--space-2) 0 0;
		color: var(--ink-faint);
		font-size: var(--text-meta);
	}
</style>
