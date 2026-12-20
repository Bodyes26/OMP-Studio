<script lang="ts">
	// Mazzo di carte sì/no (ASK-018, ASK-024, ASK-025, ASK-027, ASK-029, ASK-031).
	// Il genitore possiede stato, cronologia, tastiera, piega e transizioni al
	// riepilogo; qui vivono il gesto di scorrimento sulla carta, i comandi di voto
	// e la striscia orizzontale dei voti già espressi, aggiornata in diretta.
	import { m } from '#lib/paraglide/messages.js';
	import { untrack, type Snippet } from 'svelte';
	import { IconArrowRight, IconCheck, IconClear, IconClose, IconSparkles, IconUndo } from '#lib/icons.ts';
	import type { AskFormDraft, FormCard } from '../askForm';


	let {
		cards,
		index,
		draft,
		folded,
		canUndo,
		onVote,
		onGo,
		onUndo,
		onClear,
		content,
		note
	}: {
		cards: FormCard[];
		index: number;
		draft: AskFormDraft;
		folded: boolean;
		canUndo: boolean;
		onVote: (v: boolean | 'skip') => void;
		onGo: (index: number) => void;
		onUndo: () => void;
		onClear: () => void;
		content: Snippet<[FormCard]>;
		note: Snippet<[string]>;
	} = $props();

	const uid = $props.id();
	const patternId = `ask-deck-weave-${uid}`;

	type CardState = 'yes' | 'no' | 'skip' | null;

	const safeIndex = $derived(Math.min(Math.max(index, 0), Math.max(cards.length - 1, 0)));
	const current = $derived(cards[safeIndex]);
	const currentState = $derived(current ? stateOf(current) : null);

	function plain(spans: readonly { text: string }[]): string {
		return spans.map((span) => span.text).join('');
	}

	function cardTitle(card: FormCard): string {
		const heading = card.blocks.find((block) => block.kind === 'text' && block.heading);
		const text = heading ?? card.blocks.find((block) => block.kind === 'text');
		if (text?.kind === 'text') {
			const value = plain(text.spans).trim();
			if (value) return value;
		}
		for (const block of card.blocks) {
			if ((block.kind === 'image' || block.kind === 'svg') && block.alt.trim()) return block.alt;
		}
		return card.name;
	}

	function stateOf(card: FormCard): CardState {
		const value = draft.data[card.name];
		if (value === true) return 'yes';
		if (value === false) return 'no';
		if (draft.skipped?.includes(card.name)) return 'skip';
		return null;
	}

	function yesLabel(card: FormCard): string {
		return card.yes.trim() || m.ask_deck_yes();
	}

	function noLabel(card: FormCard): string {
		return card.no.trim() || m.ask_deck_no();
	}

	function stateLabel(card: FormCard, state: CardState): string {
		if (state === 'yes') return yesLabel(card);
		if (state === 'no') return noLabel(card);
		if (state === 'skip') return m.ask_deck_skipped();
		return m.ask_deck_unrated();
	}

	const decided = $derived.by(() => {
		const items: { idx: number; card: FormCard; state: CardState; title: string; result: string }[] = [];
		cards.forEach((card, i) => {
			const state = stateOf(card);
			if (state) {
				items.push({ idx: i, card, state, title: cardTitle(card), result: stateLabel(card, state) });
			}
		});
		return items;
	});
	const doneCount = $derived(decided.length);
	const remaining = $derived(cards.length - doneCount);

	// Direzione dell'ultimo spostamento fra carte: l'animazione segue l'ultima
	// scelta e non trattiene il fuoco, che resta sull'articolo stabile.
	let lastIndex = untrack(() => index);
	let direction = $state(0);
	$effect(() => {
		const next = index;
		const previous = lastIndex;
		if (next !== previous) {
			direction = next > previous ? 1 : -1;
			lastIndex = next;
			untrack(() => cancelDrag());
		}
	});

	let deckEl = $state<HTMLDivElement>();
	let listEl = $state<HTMLDivElement | undefined>();
	let drag = $state<{ id: number; x: number; y: number } | null>(null);
	let dragX = $state(0);
	let side = $state<'' | 'yes' | 'no'>('');

	function reducedMotion(): boolean {
		return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	function sideOf(dx: number, dy: number): '' | 'yes' | 'no' {
		return Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5 ? (dx > 0 ? 'yes' : 'no') : '';
	}

	function onPointerDown(e: PointerEvent) {
		if (!e.isPrimary || e.button !== 0 || !deckEl) return;
		const target = e.target as HTMLElement | null;
		if (!target?.closest('.idea') || target.closest('button, textarea, select, input, label, a')) return;
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
		dragX = 0;
		side = '';
		try {
			deckEl.setPointerCapture(e.pointerId);
		} catch {
			// Il trascinamento resta attivo anche senza cattura del puntatore.
		}
	}

	function onPointerMove(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id) return;
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		side = sideOf(dx, dy);
		dragX = reducedMotion() ? 0 : Math.max(-100, Math.min(100, dx * 0.65));
	}

	function finishDrag(e: PointerEvent) {
		if (!drag || e.pointerId !== drag.id) return;
		const { x, y } = drag;
		drag = null;
		const finalSide = e.type === 'pointerup' ? sideOf(e.clientX - x, e.clientY - y) : '';
		side = '';
		dragX = 0;
		if (finalSide) onVote(finalSide === 'yes');
	}

	function cancelDrag(e?: PointerEvent) {
		if (e && drag && e.pointerId !== drag.id) return;
		drag = null;
		side = '';
		dragX = 0;
	}

	// Tiene visibile nella striscia la carta corrente appena votata o cambiata.
	$effect(() => {
		const card = currentState ? current : decided.at(-1)?.card;
		if (!listEl || !card) return;
		const chip = listEl.querySelector<HTMLElement>(`[data-card="${CSS.escape(card.name)}"]`);
		if (!chip) return;
		const listRect = listEl.getBoundingClientRect();
		const rect = chip.getBoundingClientRect();
		const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth';
		if (rect.left < listRect.left) {
			listEl.scrollBy({ left: rect.left - listRect.left - 8, behavior });
		} else if (rect.right > listRect.right) {
			listEl.scrollBy({ left: rect.right - listRect.right + 8, behavior });
		}
	});
</script>

<div class="ask-deck">
	<svg class="deck-defs" aria-hidden="true" width="0" height="0">
		<defs>
			<pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse">
				<path fill="var(--brand-ink)" d="M0 0h1v1H0zM3 3h1v1H3z" />
				<path fill="var(--brand-ink)" opacity=".45" d="M3 0h1v1H3zM0 3h1v1H0z" />
			</pattern>
		</defs>
	</svg>


	{#if current}
		<div
			class="deck"
			role="group"
			aria-label={cardTitle(current)}
			data-side={side}
			bind:this={deckEl}
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={finishDrag}
			onlostpointercapture={cancelDrag}
			onpointercancel={cancelDrag}
		>
			<div class="stack">
				{#if remaining > 2}
					<div class="sheet deep" aria-hidden="true"></div>
				{/if}
				{#if remaining > 1}
					<div class="sheet" aria-hidden="true"></div>
				{/if}
				<article
					class="idea"
					class:dragging={drag !== null}
					tabindex="-1"
					aria-live="polite"
					style:transform={drag ? `translateX(${dragX}px) rotate(${dragX * 0.025}deg)` : undefined}
				>
					<svg class="grain" aria-hidden="true">
						<rect width="100%" height="100%" fill={`url(#${patternId})`} />
					</svg>
					<div class="top">
						<span class="top-mark" aria-hidden="true"><IconSparkles /></span>
						<span class="top-label">{current.name.trim() || cardTitle(current)}</span>
						<span class="push serial">{stateLabel(current, currentState)} · {safeIndex + 1}/{cards.length}</span>
						<span class="push stamp yes">{yesLabel(current)}</span>
						<span class="push stamp no">{noLabel(current)}</span>
					</div>
					{#key current.name}
						<div class="idea-body" class:dir-next={direction > 0} class:dir-prev={direction < 0}>
							{@render content(current)}
						</div>
					{/key}
				</article>
			</div>

			<div class="row votes">
				<button
					type="button"
					class="vote vote-no"
					aria-pressed={currentState === 'no'}
					onclick={() => onVote(false)}
				>
					<IconClose aria-hidden="true" />
					<span>{noLabel(current)}</span>
					<kbd aria-hidden="true">1</kbd>
				</button>
				<button
					type="button"
					class="vote vote-skip"
					aria-pressed={currentState === 'skip'}
					onclick={() => onVote('skip')}
				>
					<IconArrowRight aria-hidden="true" />
					<span>{m.ask_deck_skip()}</span>
					<kbd aria-hidden="true">2</kbd>
				</button>
				<button
					type="button"
					class="vote vote-yes"
					aria-pressed={currentState === 'yes'}
					onclick={() => onVote(true)}
				>
					<IconCheck aria-hidden="true" />
					<span>{yesLabel(current)}</span>
					<kbd aria-hidden="true">3</kbd>
				</button>
			</div>

			<div class="revise">
				{#if canUndo}
					<button type="button" class="undo" aria-label={m.ask_deck_undo_aria()} onclick={onUndo}>
						<IconUndo aria-hidden="true" />
						<span>{m.ask_deck_undo()}</span>
						<kbd aria-hidden="true">⌫</kbd>
					</button>
				{/if}
				{#if currentState !== null}
					<button
						type="button"
						class="clear"
						aria-label={m.ask_deck_clear_aria({ title: cardTitle(current) })}
						onclick={onClear}
					>
						<IconClear aria-hidden="true" />
						<span>{m.ask_deck_clear()}</span>
					</button>
				{/if}
				<div class="deck-note">{@render note(current.name)}</div>
			</div>
		</div>

		{#if !folded}
			<div class="decisions" role="group" aria-label={m.ask_deck_votes_label()}>
				<small class="votes-count">{m.ask_deck_votes({ done: doneCount, total: cards.length })}</small>
				<div class="decision-list" bind:this={listEl}>
					{#if decided.length === 0}
						<small class="empty">{m.ask_deck_votes_empty()}</small>
					{:else}
						{#each decided as entry (entry.idx)}
							<button
								type="button"
								class="decision"
								data-card={entry.card.name}
								aria-current={entry.idx === safeIndex ? 'true' : undefined}
								aria-label={m.ask_deck_edit_aria({ title: entry.title, result: entry.result })}
								onclick={() => onGo(entry.idx)}
							>
								{#if entry.state === 'yes'}
									<IconCheck aria-hidden="true" />
								{:else if entry.state === 'no'}
									<IconClose aria-hidden="true" />
								{:else}
									<IconArrowRight aria-hidden="true" />
								{/if}
								<span class="decision-title">{entry.title}</span>
								<strong>{entry.result}</strong>
							</button>
						{/each}
					{/if}
				</div>
			</div>
		{/if}
	{/if}
</div>

<style>
	.ask-deck {
		--deck-surface: color-mix(in oklab, var(--bg-raised) 95%, var(--ink));
		--deck-wash: color-mix(in oklab, var(--brand) 10%, transparent);
		--deck-edge: color-mix(in oklab, var(--brand-ink) 45%, var(--line));
		--deck-tick: var(--bg-sunken);
		min-width: 0;
		container-type: inline-size;
	}

	.deck-defs {
		position: absolute;
		width: 0;
		height: 0;
		pointer-events: none;
	}

	.deck {
		padding: 12px 0 10px;
		overflow: hidden;
	}

	.stack {
		position: relative;
		isolation: isolate;
		width: calc(100% - 24px);
		margin: 23px auto 16px;
	}

	.sheet,
	.idea {
		background: var(--deck-surface);
		border: 1px solid var(--line-strong);
		border-radius: 14px;
	}

	.sheet {
		position: absolute;
		inset: -7px 10px 12px;
		z-index: -1;
		background: color-mix(in oklab, var(--bg-raised) 96%, var(--ink));
		pointer-events: none;
	}

	.sheet.deep {
		inset: -13px 22px 18px;
		z-index: -2;
		background: var(--bg-base);
	}

	.idea {
		position: relative;
		isolation: isolate;
		padding: 18px 24px 22px;
		text-align: left;
		overflow: hidden;
		transform-origin: 50% 95%;
		cursor: grab;
		user-select: none;
		touch-action: pan-y;
	}

	.idea.dragging {
		cursor: grabbing;
		transition: none;
	}

	.idea:focus-visible {
		outline: none;
		box-shadow:
			inset 0 0 0 1px var(--brand-ink),
			inset 0 0 0 4px var(--deck-wash);
	}

	.deck[data-side='yes'] .idea,
	.deck[data-side='no'] .idea {
		border-color: var(--brand-ink);
	}

	.grain {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		z-index: -1;
		pointer-events: none;
		color: var(--brand-ink);
		opacity: 0.08;
	}

	.top {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--ink-muted);
		font-size: 12px;
		min-width: 0;
	}

	.top-mark {
		display: inline-flex;
		color: var(--brand-ink);
		--icon-size: 16px;
	}

	.top-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.push {
		margin-left: auto;
	}

	.serial {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.stamp {
		display: none;
		white-space: nowrap;
	}

	.deck[data-side='yes'] .stamp.yes,
	.deck[data-side='no'] .stamp.no {
		display: block;
		color: var(--brand-ink);
		font-weight: 600;
	}

	.deck[data-side='yes'] .serial,
	.deck[data-side='no'] .serial {
		display: none;
	}

	.idea-body {
		min-width: 0;
	}

	.idea-body :global(p) {
		line-height: 20px;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.votes {
		justify-content: center;
	}

	button {
		font: inherit;
		color: var(--ink);
		background: none;
		border: 0;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.5;
		cursor: default;
	}

	button:focus-visible {
		outline: none;
		box-shadow:
			inset 0 0 0 1px var(--brand-ink),
			inset 0 0 0 4px var(--deck-wash);
	}

	.vote {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-width: 88px;
		min-height: 42px;
		padding: 8px 12px;
		border: 1px solid var(--line-strong);
		border-radius: 9px;
		font-size: 13px;
		font-weight: 500;
		line-height: 20px;
		transition:
			background-color 120ms var(--ease-out),
			border-color 120ms var(--ease-out),
			color 120ms var(--ease-out),
			transform 120ms var(--ease-out);
	}

	.vote:hover {
		border-color: var(--brand-ink);
	}

	.vote:active {
		transform: scale(0.984);
	}

	.vote[aria-pressed='true'] {
		border-color: var(--deck-edge);
		background: var(--deck-wash);
	}

	.deck[data-side='yes'] .vote-yes,
	.deck[data-side='no'] .vote-no {
		color: var(--ink);
		border-color: var(--brand);
		background: color-mix(in oklab, var(--brand) 12%, transparent);
	}

	kbd {
		font-family: inherit;
		font-weight: 500;
		font-size: 11px;
		line-height: 16px;
		min-width: 19px;
		text-align: center;
		padding: 0 4px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--bg-raised);
		color: var(--ink-muted);
	}

	.revise {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 4px;
		margin: 8px auto 0;
	}

	.revise button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 30px;
		padding: 4px 8px;
		border-radius: 8px;
		font-size: 12px;
		font-weight: 500;
		color: var(--ink-muted);
		transition:
			background-color 120ms var(--ease-out),
			border-color 120ms var(--ease-out),
			color 120ms var(--ease-out);
	}

	.revise button:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.revise .undo {
		color: var(--ink);
		border: 1px solid var(--line);
	}

	.revise .undo kbd {
		font-size: 11px;
	}

	.deck-note {
		min-width: 0;
		display: inline-flex;
		align-items: center;
	}

	.deck-note:has(:global(textarea)) {
		width: 100%;
		flex-basis: 100%;
		order: 3;
		display: block;
	}

	.decisions {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 16px;
		border-top: 1px solid var(--line);
		background: var(--bg-base);
		min-height: 60px;
		flex: none;
		min-width: 0;
	}

	.votes-count {
		font-size: 12px;
		font-weight: 550;
		white-space: nowrap;
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.decision-list {
		display: flex;
		gap: 8px;
		align-items: center;
		min-width: 0;
		flex: 1;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: thin;
		padding-block: 2px;
	}

	.empty {
		font-size: 11.5px;
		color: var(--ink-faint);
	}

	.decision {
		display: inline-flex;
		align-items: center;
		flex: none;
		gap: 7px;
		min-height: 36px;
		padding: 4px 10px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--bg-raised);
		font-size: 12px;
		color: var(--ink-muted);
		transition:
			background-color 120ms var(--ease-out),
			border-color 120ms var(--ease-out),
			color 120ms var(--ease-out);
	}

	.decision:is(:hover, [aria-current='true']) {
		border-color: var(--deck-edge);
		background: var(--deck-wash);
		color: var(--ink);
	}

	.decision :global(svg) {
		color: var(--brand-ink);
	}

	.decision-title {
		max-width: 180px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.decision strong {
		font-weight: 550;
		color: var(--ink);
		white-space: nowrap;
	}

	@container (max-width: 500px) {
		.idea {
			padding: 14px 16px 18px;
		}

		.stack {
			width: 98%;
		}

		.vote {
			min-width: 0;
			padding: 7px 10px;
			gap: 5px;
		}

		.decisions {
			gap: 8px;
			padding-inline: 10px;
		}

		.decision-title {
			max-width: 110px;
		}
	}

	@media (max-width: 540px) {
		.deck {
			padding: 10px 0 8px;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.idea {
			transition: transform 150ms var(--ease-reveal);
		}

		.idea-body {
			--deck-dx: 0px;
			animation: deck-card-in 210ms var(--ease-reveal);
		}

		.idea-body.dir-next {
			--deck-dx: 14px;
		}

		.idea-body.dir-prev {
			--deck-dx: -14px;
		}

		@keyframes deck-card-in {
			from {
				opacity: 0;
				transform: translateX(var(--deck-dx)) translateY(4px);
			}
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.idea,
		.vote,
		.revise button,
		.decision {
			transition: none;
		}

		.vote:active {
			transform: none;
		}
	}

	@media (forced-colors: active) {
		.deck button:focus-visible,
		.idea:focus-visible {
			outline: 2px solid Highlight;
			outline-offset: -3px;
			box-shadow: none;
		}
	}
</style>
