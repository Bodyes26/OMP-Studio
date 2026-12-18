<!--
  Pannello di /schedule, sopra il composer. Il messaggio resta parcheggiato
  finche' non scade; l'invio lo fa Studio nella stessa sessione.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AgentSession } from '../session.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		emptyScheduleDraft,
		scheduledMessages,
		type ScheduleDraft,
		type ScheduleMode
	} from '../scheduledMessages.svelte';
	import type { ParkedMessage } from '../scheduledMessage';
	import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
	import { IconClose, IconSchedule } from '#lib/icons.ts';
	import { chatReveal } from '../motion';

	let { session, onClose } = $props<{ session: AgentSession; onClose?: () => void }>();

	const openDraft = $derived(scheduledMessages.panel(session.sessionKey));
	const draft = $derived(openDraft ?? emptyScheduleDraft());
	const parked = $derived(scheduledMessages.forSession(session.sessionId));
	const modes: ScheduleMode[] = ['30m', '2h', 'clock', 'reset', 'custom'];
	let modeEls = $state<(HTMLButtonElement | null)[]>([]);

	function patch(partial: Partial<ScheduleDraft>) {
		scheduledMessages.open(session.sessionKey, { ...draft, ...partial, invalid: partial.invalid ?? '' });
	}

	// Radiogroup con roving tabindex: una sola pillola nel giro Tab, frecce e
	// Home/End cambiano scelta come in un gruppo radio nativo.
	function onModeKeydown(event: KeyboardEvent, index: number) {
		let next: number | null = null;
		switch (event.key) {
			case 'ArrowRight':
			case 'ArrowDown':
				next = (index + 1) % modes.length;
				break;
			case 'ArrowLeft':
			case 'ArrowUp':
				next = (index - 1 + modes.length) % modes.length;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = modes.length - 1;
				break;
			default:
				return;
		}
		if (next === null) return;
		event.preventDefault();
		const nextIndex = next;
		const mode = modes[nextIndex];
		patch({ mode });
		void tick().then(() => modeEls[nextIndex]?.focus());
	}

	function modeLabel(mode: ScheduleMode): string {
		switch (mode) {
			case '30m':
				return m.schedmsg_mode_30m();
			case '2h':
				return m.schedmsg_mode_2h();
			case 'clock':
				return m.schedmsg_mode_clock();
			case 'reset':
				return m.schedmsg_mode_reset();
			case 'custom':
				return m.schedmsg_mode_custom();
		}
	}

	function whenLabel(item: ParkedMessage): string {
		if (item.missed) return m.schedmsg_missed();
		if (item.kind === 'reset' && item.graceUntil === null && item.dueAt === null) return m.schedmsg_reset_unknown();
		if (item.dueAt === null) return m.schedmsg_reset_unknown();
		const when = scheduleStore.formatWhen(item.dueAt);
		const countdown = scheduleStore.formatCountdown(item.dueAt);
		return countdown ? m.schedmsg_when({ when, countdown }) : when;
	}

	function park() {
		const result = scheduledMessages.park({
			sessionId: session.sessionId,
			text: draft.text,
			draft,
			provider: session.model?.provider ?? '',
			modelId: session.model?.id ?? ''
		});
		if (!result.ok) {
			session.flashNotice(
				'warning',
				result.error === 'no-session'
					? m.schedmsg_need_session()
					: result.error === 'empty'
						? m.schedmsg_need_text()
						: m.schedmsg_when_invalid()
			);
			return;
		}
		scheduledMessages.open(session.sessionKey, emptyScheduleDraft());
		session.flashNotice('info', m.schedmsg_parked({ id: result.item.id, when: whenLabel(result.item) }));
	}

	function close() {
		scheduledMessages.close(session.sessionKey);
		onClose?.();
	}

	function onKey(event: KeyboardEvent) {
		if (!openDraft || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
		// Un Esc gia' consumato da palette, menu o campo in primo piano non chiude anche il pannello.
		const target = event.target;
		if (target instanceof Element && target.closest('.suggest-panel')) return;
		event.preventDefault();
		close();
	}
</script>

<svelte:window onkeydown={onKey} />

{#if openDraft}
<section
	class="sched"
	aria-label={m.schedmsg_panel_aria()}
	transition:chatReveal={{ duration: 200, blur: 4, distance: 2 }}
>
	<header class="sched-head">
		<span class="sched-icon" aria-hidden="true"><IconSchedule /></span>
		<strong>{m.schedmsg_title()}</strong>
		<Tooltip text={m.schedmsg_close()} placement="top" offset={6}>
			<button type="button" class="sched-x" aria-label={m.schedmsg_close()} onclick={close}>
				<IconClose />
			</button>
		</Tooltip>
	</header>

	<div class="sched-modes" role="radiogroup" aria-label={m.schedmsg_when_label()}>
		{#each modes as mode, index (mode)}
			<button
				bind:this={modeEls[index]}
				type="button"
				class="sched-mode"
				class:on={draft.mode === mode}
				role="radio"
				aria-checked={draft.mode === mode}
				tabindex={draft.mode === mode ? 0 : -1}
				onclick={() => patch({ mode })}
				onkeydown={(event) => onModeKeydown(event, index)}
			>
				{modeLabel(mode)}
			</button>
		{/each}
	</div>

	{#if draft.mode === 'clock'}
		<input
			class="ui-input sched-clock"
			type="time"
			value={draft.clock}
			aria-label={m.schedmsg_clock_label()}
			oninput={(event) => patch({ clock: event.currentTarget.value })}
		/>
	{:else if draft.mode === 'custom'}
		<input
			class="ui-input"
			type="text"
			value={draft.custom}
			placeholder={m.schedmsg_custom_placeholder()}
			aria-label={m.schedmsg_custom_placeholder()}
			oninput={(event) => patch({ custom: event.currentTarget.value })}
		/>
	{:else if draft.mode === 'reset'}
		<p class="sched-note">{m.schedmsg_reset_note()}</p>
	{/if}

	{#if draft.invalid}
		<p class="sched-note">{m.schedmsg_token_invalid({ token: draft.invalid })}</p>
	{/if}

	<textarea
		class="sched-text"
		rows="3"
		placeholder={m.schedmsg_message_placeholder()}
		aria-label={m.schedmsg_message_label()}
		value={draft.text}
		oninput={(event) => patch({ text: event.currentTarget.value })}
	></textarea>

	<div class="sched-actions">
		<button type="button" class="ui-button ui-button-primary" onclick={park}>{m.schedmsg_park()}</button>
	</div>

	{#if parked.length > 0}
		<ul class="sched-list">
			{#each parked as item (item.id)}
				<li>
					<span class="sched-id font-mono tabular-nums">#{item.id}</span>
					<span class="sched-when font-mono tabular-nums">{whenLabel(item)}</span>
					<span class="sched-preview" title={item.text}>{item.text}</span>
					{#if item.missed}
						<button type="button" class="ui-button ui-button-primary sched-mini" onclick={() => session.sessionId && scheduledMessages.sendMissedNow(session.sessionId, item.id)}>
							{m.schedmsg_send_now()}
						</button>
					{/if}
					<button
						type="button"
						class="ui-button ui-button-ghost sched-mini"
						onclick={() => session.sessionId && scheduledMessages.cancel(session.sessionId, item.id)}
					>
						{m.schedmsg_cancel()}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>
{:else if parked.length > 0}
	{@const first = parked[0]}
	{@const stripText = first
		? parked.length === 1
			? m.schedmsg_strip_one({ when: whenLabel(first) })
			: m.schedmsg_strip_many({ count: parked.length, when: whenLabel(first) })
		: ''}
	<div
		class="sched-strip"
		role="status"
		transition:chatReveal={{ duration: 180, blur: 3, distance: 2 }}
	>
		<span class="sched-icon" aria-hidden="true"><IconSchedule /></span>
		<span class="sched-strip-text" title={stripText}>{stripText}</span>
		<button type="button" class="ui-button ui-button-secondary sched-mini" onclick={() => scheduledMessages.open(session.sessionKey)}>
			{m.schedmsg_open()}
		</button>
	</div>
{/if}

<style>
	.sched {
		margin: 0 0 8px;
		padding: 10px 12px;
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
	}
	.sched-head {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
	}
	.sched-head strong {
		flex: 1;
		font-size: var(--text-base);
		font-weight: 600;
	}
	.sched-icon {
		display: inline-flex;
		color: var(--ink-muted);
	}
	.sched-icon :global(svg) {
		width: 16px;
		height: 16px;
	}
	.sched-x {
		display: inline-flex;
		width: 28px;
		height: 28px;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		transition: var(--transition-control);
	}
	.sched-x:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.sched-modes {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 8px;
	}
	.sched-mode {
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-sm);
		padding: 4px 10px;
		cursor: pointer;
		transition: var(--transition-control);
	}
	.sched-mode:not(.on):hover {
		background: var(--bg-hover);
		border-color: var(--line-strong);
		color: var(--ink);
	}
	.sched-mode.on {
		color: var(--ink);
		border-color: var(--line-strong);
		background: var(--bg-active);
	}
	.sched-clock,
	.sched-text,
	.ui-input {
		width: 100%;
		margin-bottom: 8px;
	}
	.sched-text {
		display: block;
		resize: vertical;
		min-height: 64px;
		padding: 8px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-base);
		transition: border-color var(--dur-fast) var(--ease-out);
	}
	.sched-text:focus {
		border-color: var(--brand);
	}
	.sched-note {
		margin: 0 0 8px;
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
	.sched-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 4px var(--space-2);
	}
	.sched-list {
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.sched-list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		min-width: 0;
	}
	.sched-id,
	.sched-when {
		flex: none;
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}
	.sched-preview {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}
	.sched-mini {
		flex: none;
		min-height: 28px;
		padding: 0 8px;
		white-space: nowrap;
	}
	.sched :global(.ui-button),
	.sched-strip :global(.ui-button) {
		white-space: nowrap;
	}
	.sched-strip {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 0 8px;
		padding: 6px 10px;
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
	}
	.sched-strip-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}
</style>
