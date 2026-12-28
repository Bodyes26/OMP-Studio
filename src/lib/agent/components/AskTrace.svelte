<script lang="ts">
	// Traccia del tool `ask` nella chat. La scheda interattiva sta sopra il
	// composer (AskCard): qui, finche' la domanda e' aperta, resta solo il
	// richiamo; dopo l'invio, lo storico espandibile delle risposte.
	import { m } from '#lib/paraglide/messages.js';
	import { IconAsk, IconCheck, IconChevronRight, IconNote, IconWarning } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import type { ToolEntry } from '../session.svelte';
	import { buildAskHistory } from '../askHistory';
	import { agentUiHooks } from '../ui-context';

	let { entry } = $props<{ entry: ToolEntry }>();

	const hooks = agentUiHooks();
	// Una domanda ripresa ha gia' un esito «interrotta»: finche' il modulo e'
	// aperto si mostra in attesa, come una domanda viva.
	const open = $derived(hooks.ask?.isOpen(entry.toolCallId) === true);
	const history = $derived(buildAskHistory(entry.args, open ? undefined : entry.result, entry.running || open));
	const canReopen = $derived(history.state === 'closed' && hooks.ask?.canReopen(entry.toolCallId) === true);
</script>

{#snippet reopenButton()}
	<button type="button" class="ask-reopen ui-press" onclick={() => hooks.ask?.reopen(entry.toolCallId)}>
		{m.chat_v2_ask_reopen()}
	</button>
{/snippet}

{#if history.state === 'waiting'}
	<div class="ask-waiting" role="status">
		<IconAsk aria-hidden="true" />
		<span class="who">
			{history.answers.length > 1 ? m.chat_v2_ask_pending_many() : m.chat_v2_ask_pending_one()}
		</span>
		<span class="hint">· {m.chat_v2_ask_pending_hint()}</span>
	</div>
	{:else if history.state === 'closed' && !history.expandable}
		<div class="ask-closed">
			<IconAsk aria-hidden="true" />
			<span>{m.chat_v2_ask_closed()}</span>
			{#if canReopen}{@render reopenButton()}{/if}
		</div>
{:else if history.state === 'closed'}
	<details class="ask-record closed">
		<summary>
			<span class="summary-icon muted"><IconAsk aria-hidden="true" /></span>
			<span class="summary-q">
				{history.headline || m.chat_v2_ask_agent_question()}{#if history.extra > 0}<span class="summary-more">
						· +{history.extra}</span>{/if}
			</span>
			<span class="summary-state">{m.chat_v2_ask_closed()}</span>
			<span class="chevron"><IconChevronRight aria-hidden="true" /></span>
		</summary>
		<div class="ask-body">
			{#each history.answers as item, index (item.id + index)}
				<div class="ask-qa">
					{#if item.header && item.header !== item.question}
						<span class="ask-kicker">{item.header}</span>
					{/if}
					<p class="ask-question">{item.question}</p>
					<p class="ask-none">{m.chat_v2_ask_no_answer()}</p>
				</div>
			{/each}
		</div>
	</details>
	{#if canReopen}{@render reopenButton()}{/if}
{:else}
	<details class="ask-record" class:timed={history.state === 'timed-out'}>
		<summary>
			{#if history.state === 'timed-out'}
				<span class="summary-icon warn"><IconWarning aria-hidden="true" /></span>
			{:else}
				<span class="summary-icon done"><IconCheck aria-hidden="true" /></span>
			{/if}
			<span class="summary-q">
				{history.headline || m.chat_v2_ask_agent_question()}{#if history.extra > 0}<span class="summary-more">
						· +{history.extra}</span>{/if}
			</span>
			<span class="summary-state">
				{history.state === 'timed-out'
					? m.chat_v2_ask_timed_out()
					: history.clarificationOnly
						? m.chat_v2_ask_clarification_given()
						: history.answers.every((item) => item.kind === 'decided')
							? m.chat_v2_ask_decide_active()
							: m.chat_v2_ask_answer_given()}
			</span>
			<span class="chevron"><IconChevronRight aria-hidden="true" /></span>
		</summary>
		<div class="ask-body" data-ask-answer={history.answerAvailable ? '' : undefined}>
			{#if history.state === 'timed-out'}
				<p class="ask-timeout-note">
					<IconWarning aria-hidden="true" />
					<span>{m.chat_v2_ask_timeout_notice()}</span>
				</p>
			{/if}
			{#each history.answers as item, index (item.id + index)}
				<div class="ask-qa">
					{#if item.header && item.header !== item.question}
						<span class="ask-kicker">{item.header}</span>
					{/if}
					<p class="ask-question">{item.question}</p>
					<div class="ask-reply">
						{#if history.state === 'answered'}
							<span class="ask-who">{m.chat_timeline_kind_user()}</span>
						{/if}
						{#if item.kind === 'decided'}
							<span class="ask-decided">{m.chat_v2_ask_decide_active()}</span>
						{:else if item.clarification}
							<p class="ask-choice"><strong>{m.ask_flow_doubt()}:</strong> {item.clarification}</p>
						{:else if item.kind === 'none' || item.choices.length === 0}
							<span class="ask-none">{m.chat_v2_ask_no_answer()}</span>
						{:else if item.choices.length === 1}
							<p class="ask-choice">{item.choices[0]}</p>
						{:else}
							<ul class="ask-choices">
								{#each item.choices as choice, choiceIndex (choiceIndex)}
									<li>{choice}</li>
								{/each}
							</ul>
						{/if}
						{#if item.note}
							<p class="ask-note">
								<IconNote aria-hidden="true" />
								<span class="ask-note-text">
									<span class="sr-only">{m.chat_v2_ask_note()}: </span>{item.note}
								</span>
							</p>
						{/if}
						{#if item.images.length > 0}
							<div class="ask-images" role="group" aria-label={m.ask_images_aria()}>
								{#each item.images as img, imageIndex (imageIndex)}
									<Tooltip text={m.user_message_open_image()}>
										<button
											type="button"
											class="thumb-btn"
											onclick={() => hooks.openImage(img.data, img.mimeType)}
											aria-label={m.user_message_open_image()}
										>
											<img
												class="ask-thumb"
												src={`data:${img.mimeType};base64,${img.data}`}
												alt=""
											/>
										</button>
									</Tooltip>
								{/each}
							</div>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	</details>
{/if}

<style>
	.ask-waiting,
	.ask-closed {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-trace);
		--icon-size: 14px;
	}
	.ask-waiting {
		color: var(--warn);
	}
	.ask-waiting .who {
		font-weight: 500;
	}
	.ask-waiting .hint {
		color: color-mix(in oklab, var(--warn) 65%, transparent);
	}
	.ask-closed {
		color: var(--ink-faint);
	}
	.ask-reopen {
		min-height: 28px;
		padding: 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-trace);
		font-weight: 500;
		cursor: pointer;
	}
	.ask-record + .ask-reopen {
		margin-top: 6px;
	}
	.ask-reopen:hover {
		color: var(--brand-ink);
	}
	.ask-reopen:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.ask-record {
		min-width: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		font-size: var(--text-trace);
		line-height: 1.45;
	}
	.ask-record.timed {
		border-color: color-mix(in oklab, var(--warn) 35%, var(--line));
	}
	.ask-record.closed {
		background: transparent;
	}
	.ask-record > summary {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		gap: 2px 8px;
		padding: 9px 12px;
		list-style: none;
		cursor: pointer;
		color: var(--ink);
		--icon-size: 15px;
	}
	.ask-record > summary::-webkit-details-marker {
		display: none;
	}
	.ask-record > summary:hover .summary-q {
		color: var(--brand-ink);
	}
	.ask-record > summary:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
		border-radius: var(--radius-md);
	}
	.summary-icon {
		display: inline-flex;
		grid-column: 1;
		grid-row: 1;
		margin-top: 1px;
		color: var(--brand-ink);
	}
	.summary-icon.done {
		color: var(--success);
	}
	.summary-icon.warn {
		color: var(--warn);
	}
	.summary-icon.muted {
		color: var(--ink-faint);
	}
	.summary-q {
		grid-column: 2;
		grid-row: 1;
		min-width: 0;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.summary-more {
		color: var(--ink-faint);
		font-weight: 400;
	}
	.summary-state {
		grid-column: 2;
		grid-row: 2;
		min-width: 0;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}
	.chevron {
		display: inline-flex;
		grid-column: 3;
		grid-row: 1;
		margin-top: 1px;
		color: var(--ink-faint);
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.ask-record[open] .chevron {
		transform: rotate(90deg);
	}
	.ask-record.closed .summary-q {
		color: var(--ink-muted);
		font-weight: 450;
	}

	.ask-body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 0 12px 12px;
		min-width: 0;
	}
	.ask-qa {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}
	.ask-qa + .ask-qa {
		border-top: 1px solid var(--line);
		padding-top: 10px;
	}
	.ask-kicker {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow-wrap: anywhere;
	}
	.ask-question {
		margin: 0;
		color: var(--ink);
		font-weight: 500;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ask-record.closed .ask-question {
		color: var(--ink-muted);
		font-weight: 450;
	}
	.ask-reply {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		padding: 8px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-raised);
	}
	.ask-who {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 500;
	}
	.ask-choice,
	.ask-choices {
		margin: 0;
		color: var(--ink);
		overflow-wrap: anywhere;
	}
	.ask-choice {
		white-space: pre-wrap;
	}
	.ask-choices {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding-left: 18px;
	}
	.ask-choices li {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ask-decided {
		font-style: italic;
		color: var(--ink-muted);
	}
	.ask-none {
		margin: 0;
		font-style: italic;
		color: var(--ink-faint);
	}
	.ask-note {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin: 2px 0 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		--icon-size: 13px;
	}
	.ask-note :global(svg) {
		margin-top: 2px;
		flex-shrink: 0;
	}
	.ask-note-text {
		min-width: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.ask-images {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 2px;
	}
	.thumb-btn {
		display: inline-flex;
		padding: 0;
		overflow: hidden;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: none;
		cursor: pointer;
		transition: border-color var(--dur-fast) var(--ease-out);
	}
	.thumb-btn:hover {
		border-color: var(--line-strong);
	}
	.thumb-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}
	.ask-thumb {
		display: block;
		width: 48px;
		height: 48px;
		object-fit: cover;
	}
	.ask-timeout-note {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		margin: 0;
		padding: 7px 9px;
		border-radius: var(--radius-sm);
		background: color-mix(in oklab, var(--warn) 12%, transparent);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		--icon-size: 14px;
	}
	.ask-timeout-note :global(svg) {
		margin-top: 1px;
		flex-shrink: 0;
		color: var(--warn);
	}
	.ask-timeout-note span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
