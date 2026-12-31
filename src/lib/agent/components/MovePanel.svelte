<!--
	Pannello dello spostamento di una chat (R-MI-102): lo stesso contenuto nel
	velo e nella fascia sopra la chat, su ogni computer. Conferma, blocchi,
	avanzamento ed esiti cambiano il testo, non la forma ne' il posto.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconClose } from '#lib/icons.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import type { MoveBlock, MoveDecisionStep } from '../sessionMove.ts';
	import { moveErrorText } from '../sessionMove.ts';
	import { runMoveAct, type LaneMove, type MoveAct } from '../moveViews.ts';
	import { documentVisible } from './activityVisibility.svelte';

	let { move, surface, active = true }: {
		move: LaneMove;
		surface: 'stage' | 'strip';
		/** A schermo: prende il fuoco (solo il velo) e tiene il tempo. */
		active?: boolean;
	} = $props();

	interface Button {
		label: string;
		act: MoveAct;
		kind: 'primary' | 'secondary' | 'ghost';
		/** Esc e Ctrl+Invio: sul pulsante che eseguono. */
		key?: 'esc' | 'enter';
	}
	interface Content {
		tone?: 'warn' | 'error';
		title: string;
		body?: string;
		facts?: [string, string][];
		files?: string[];
		error?: string;
		detail?: string;
		waiting?: string;
		steps?: MoveDecisionStep[];
		buttons: Button[];
	}

	const request = $derived(move.view.request);
	const outcome = $derived(move.view.outcome);
	const from = $derived(move.view.from.name);
	const to = $derived(move.view.to.name);

	let panel = $state<HTMLElement | null>(null);
	let model = $state('');
	let busy = $state<string | null>(null);
	let failure = $state<string | null>(null);
	let detailsOpen = $state(false);
	let now = $state(Date.now());

	// Un altro spostamento riparte pulito; lo stesso, aggiornato, conserva la
	// scelta del modello finche' resta valida (F11-S1).
	let lastId = '';
	$effect(() => {
		const options = request?.model;
		const id = move.view.id;
		const fresh = lastId !== id;
		lastId = id;
		untrack(() => {
			if (fresh) {
				failure = null;
				detailsOpen = false;
			}
			const valid = options && (model === options.fallback || options.choices.includes(model));
			if (fresh || !valid) model = options?.fallback ?? '';
		});
		// Una chat in secondo piano non ruba il fuoco, e la fascia mai: sotto
		// si sta leggendo o scrivendo.
		if (fresh && active && surface === 'stage' && document.hasFocus()) panel?.focus();
	});

	const since = $derived(request?.waitingSince ?? request?.startedAt ?? null);
	const resuming = $derived(request?.steps.some((step) => step.key === 'resume' && step.state === 'active') ?? false);
	let resumingSince = $state(0);
	$effect(() => {
		if (resuming) resumingSince = Date.now();
	});
	$effect(() => {
		if (since === null || !active || !documentVisible()) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const elapsed = $derived.by(() => {
		if (since === null) return '';
		const seconds = Math.max(0, Math.floor((now - since) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	});
	const slow = $derived(resuming && now - resumingSince > 10_000);

	const cancel: Button = $derived({ label: m.common_cancel(), act: { kind: 'cancel' }, kind: 'ghost', key: 'esc' });
	const retry: Button = $derived({ label: m.move_card_retry(), act: { kind: 'continue', model: model || null }, kind: 'primary', key: 'enter' });
	const stay: Button = $derived({ ...cancel, label: m.move_outcome_stay() });

	function blockContent(block: MoveBlock): Content {
		switch (block.reason) {
			case 'agent':
				return { title: m.move_card_block_agent_title({ machine: block.machine }), body: m.move_card_block_agent_body(), waiting: m.move_card_waiting({ time: elapsed }), buttons: [cancel] };
			case 'question':
				return { title: m.move_card_block_question_title({ machine: block.machine }), body: m.move_card_block_question_body(), waiting: m.move_card_waiting({ time: elapsed }), buttons: [cancel] };
			case 'unsaved':
				return {
					tone: 'warn',
					title: m.move_card_block_unsaved_title({ machine: block.machine }),
					body: m.move_card_block_unsaved_body({ machine: to }),
					files: block.files,
					error: block.error && m.move_card_save_error({ error: block.error }),
					buttons: [cancel, { label: m.move_card_save_all(), act: { kind: 'save' }, kind: 'primary', key: 'enter' }]
				};
			case 'conflict':
				return {
					tone: 'warn',
					title: m.move_card_block_conflict_title(),
					body: m.move_card_block_conflict_body(),
					files: block.files,
					buttons: [stay, { ...retry, kind: 'secondary', key: undefined }, { label: m.move_card_open_git(), act: { kind: 'git', side: 'to' }, kind: 'primary', key: 'enter' }]
				};
			case 'offline':
				return { tone: 'error', title: m.move_card_block_offline_title({ machine: block.machine }), body: m.move_card_block_offline_body(), buttons: [stay, retry] };
			case 'model':
				return { tone: 'error', title: m.move_card_block_model_title({ model: block.model, machine: block.machine }), body: m.move_card_block_model_body({ machine: block.machine }), buttons: [stay, retry] };
			case 'stop':
				return { tone: 'warn', title: m.move_card_stop_failed_title({ machine: block.machine }), body: m.move_card_stop_failed_body(), buttons: [stay, retry] };
			case 'chat':
				return { tone: 'error', title: m.move_card_block_chat_title(), body: block.detail, buttons: [stay, retry] };
			case 'align':
				return { tone: 'warn', title: m.move_card_block_align_title(), body: block.detail, buttons: [stay, retry] };
		}
	}

	const content = $derived.by((): Content => {
		if (outcome) {
			return {
				tone: outcome.tone === 'info' ? undefined : outcome.tone,
				title: outcome.title,
				body: outcome.body,
				detail: outcome.detail,
				waiting: outcome.waiting,
				buttons: [
					...(outcome.dismiss || outcome.actions.length === 0
						? [{ label: outcome.dismiss ?? m.ui_outcome_archive(), act: { kind: 'dismiss' }, kind: 'ghost', key: 'esc' } satisfies Button]
						: []),
					...outcome.actions
						.map((action, index): Button => ({
							label: action.label,
							act: action.local ? { kind: 'git', side: action.local === 'git-from' ? 'from' : 'to' } : { kind: 'outcome', index },
							kind: action.primary ? 'primary' : 'secondary',
							key: action.primary ? 'enter' : undefined
						}))
						.sort((a, b) => Number(a.kind === 'primary') - Number(b.kind === 'primary'))
				]
			};
		}
		if (!request) return { title: '', buttons: [] };
		if (request.interrupt === 'stopping') {
			return { title: m.move_card_stopping(), body: m.move_card_stopping_body({ machine: to }), waiting: m.move_card_waiting({ time: elapsed }), buttons: [] };
		}
		if (request.interrupt) {
			const question = request.block?.reason === 'question';
			const problem = request.interruptBlock && blockContent(request.interruptBlock);
			return {
				title: question ? m.move_card_own_question_title() : m.move_card_own_work_title(),
				body: question ? m.move_card_own_question_body({ machine: to }) : m.move_card_own_work_body({ machine: to }),
				waiting: question ? undefined : m.move_card_waiting({ time: elapsed }),
				error: problem ? `${problem.title}. ${problem.body}` : undefined,
				buttons: [
					question ? { ...cancel, label: m.move_card_question_first() } : cancel,
					{ label: question ? m.move_card_question_anyway() : m.move_card_interrupt(), act: { kind: 'interrupt' }, kind: 'primary', key: 'enter' }
				]
			};
		}
		if (request.block) return blockContent(request.block);
		if (request.phase === 'running') {
			return {
				title: move.side === 'from' ? m.move_card_title_running({ machine: to }) : m.move_arriving_title({ machine: from }),
				body: slow ? m.move_slow_open({ machine: to }) : undefined,
				steps: request.steps,
				buttons: []
			};
		}
		return {
			title: m.move_card_aria({ machine: to }),
			body: request.model ? m.move_card_model_missing({ model: request.model.requested, machine: to }) : undefined,
			facts: [
				[m.move_card_travels(), request.files > 0 ? m.move_card_travels_files({ count: request.files }) : m.move_card_travels_chat()],
				[m.move_card_stays(), m.move_card_stays_detail()]
			],
			buttons: [cancel, { ...retry, label: m.move_card_confirm() }]
		};
	});

	function stepLabel(step: MoveDecisionStep): string {
		const done = step.state === 'done';
		if (step.key === 'align') return done ? m.move_card_step_align() : m.move_card_step_align_active();
		if (step.key === 'transfer') return done ? m.move_card_step_transfer_done() : m.move_card_step_transfer();
		return done ? m.move_card_step_resume_done() : m.move_card_step_resume({ machine: to });
	}

	async function run(button: Button) {
		if (busy) return;
		busy = button.label;
		failure = null;
		try {
			await runMoveAct(move, button.act);
		} catch (error) {
			failure = moveErrorText(error);
		} finally {
			busy = null;
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		const key = event.key === 'Escape' ? 'esc' : event.key === 'Enter' && (event.ctrlKey || event.metaKey) ? 'enter' : null;
		const button = key && content.buttons.find((candidate) => candidate.key === key);
		if (!button) return;
		event.preventDefault();
		event.stopPropagation();
		void run(button);
	}
</script>

<!-- Esc e Ctrl+Invio valgono ovunque dentro il pannello. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="move-panel {surface}"
	role="region"
	aria-label={content.title}
	tabindex="-1"
	bind:this={panel}
	onkeydown={handleKeydown}
>
	<div class="head" role={content.tone ? 'alert' : 'status'}>
		{#if content.tone}<span class="sign {content.tone}" aria-hidden="true">!</span>{/if}
		<div class="text">
			<h3>{content.title}</h3>
			{#if content.body}<p>{content.body}</p>{/if}
		</div>
		{#if content.steps}<span class="time" aria-hidden="true">{elapsed}</span>{/if}
	</div>

	{#if content.facts}
		<dl>
			{#each content.facts as [term, value] (term)}
				<dt>{term}</dt>
				<dd>{value}</dd>
			{/each}
		</dl>
	{/if}
	{#if request?.model && content.facts}
		<label class="model">
			{m.move_card_model()}
			<select class="ui-select" bind:value={model}>
				<option value={request.model.fallback}>{m.move_card_model_default({ model: request.model.fallback, machine: to })}</option>
				{#each request.model.choices.filter((choice) => choice !== request.model?.fallback) as choice (choice)}
					<option value={choice}>{choice}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#if content.files && content.files.length > 0}
		<ul class="files">
			{#each content.files as file (file)}<li title={file}>{file}</li>{/each}
		</ul>
	{/if}
	{#if content.steps}
		<ul class="steps">
			{#each content.steps as step (step.key)}
				<li class={step.state}>
					<span class="mark" aria-hidden="true">
						{#if step.state === 'done'}<IconCheck />
						{:else if step.state === 'failed'}<IconClose />
						{:else if step.state === 'active'}<span class="ring"></span>
						{:else}<span class="dot"></span>{/if}
					</span>
					{stepLabel(step)}
				</li>
			{/each}
		</ul>
	{/if}
	{#if content.waiting}
		<div class="waiting"><span class="ring" aria-hidden="true"></span>{content.waiting}</div>
	{/if}
	{#if content.error ?? failure}<p class="error" role="alert">{content.error ?? failure}</p>{/if}
	{#if content.detail}
		<details bind:open={detailsOpen}>
			<summary>{m.move_card_details()}</summary>
			<p>{content.detail}</p>
		</details>
	{/if}
	{#if content.buttons.length > 0}
		<div class="actions">
			{#each content.buttons as button (button.label)}
				<button
					type="button"
					class="ui-button ui-button-{button.kind}"
					disabled={busy !== null}
					aria-busy={busy === button.label}
					onclick={() => void run(button)}
				>
					{button.label}
					{#if button.key && surface === 'stage'}
						<kbd class="ui-kbd">{button.key === 'esc' ? 'Esc' : IS_MAC ? '⌘ ↵' : 'Ctrl ↵'}</kbd>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.move-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: 100%;
		min-width: 0;
		padding: var(--space-4);
		background: var(--bg-raised);
		color: var(--ink);
		font: 400 var(--text-body)/1.5 var(--font-ui);
		text-align: left;
	}
	.move-panel:focus {
		outline: 0;
	}
	.stage {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		box-shadow: var(--shadow-raise);
	}
	.strip {
		flex: none;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--line-strong);
	}

	.head {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.text {
		min-width: 0;
		flex: 1;
	}
	h3 {
		margin: 0;
		font-size: var(--text-prose-h3);
		font-weight: 600;
		line-height: 1.4;
		text-wrap: balance;
		overflow-wrap: anywhere;
	}
	p {
		margin: 4px 0 0;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}
	.sign {
		flex: none;
		display: inline-grid;
		place-items: center;
		width: 18px;
		height: 18px;
		margin-top: 2px;
		border-radius: var(--radius-full);
		background: var(--warn);
		color: var(--bg-sunken);
		font-size: var(--text-caption);
		font-weight: 700;
	}
	.sign.error {
		background: var(--danger);
		color: var(--on-danger);
	}
	.time {
		flex: none;
		color: var(--ink-faint);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		line-height: 21px;
	}

	dl {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 4px 14px;
		margin: 0;
	}
	dt {
		color: var(--ink-faint);
	}
	dd {
		margin: 0;
	}
	.model {
		display: grid;
		gap: 4px;
		color: var(--ink-muted);
	}
	.model .ui-select {
		width: 100%;
	}
	.files {
		max-height: 120px;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		list-style: none;
		font: 400 var(--text-mono)/1.6 var(--font-mono);
	}
	.files li {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.steps {
		display: grid;
		gap: 7px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.steps li,
	.waiting {
		display: flex;
		align-items: center;
		gap: 9px;
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}
	.steps .done,
	.waiting {
		color: var(--ink-muted);
	}
	.steps .active {
		color: var(--ink);
	}
	.steps .failed {
		color: var(--danger);
	}
	.mark {
		flex: none;
		display: inline-grid;
		place-items: center;
		width: 14px;
		height: 14px;
		--icon-size: 12px;
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--line-strong);
	}
	.ring {
		flex: none;
		width: 14px;
		height: 14px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--brand-ink);
		border-radius: var(--radius-full);
		animation: move-spin 0.8s linear infinite;
	}
	@keyframes move-spin {
		to {
			transform: rotate(1turn);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ring {
			animation: none;
		}
	}
	:global(:root[data-animations='false']) .ring {
		animation: none;
	}

	.error {
		margin: 0;
		color: var(--danger);
	}
	summary {
		width: fit-content;
		color: var(--brand-ink);
		font-weight: 500;
		cursor: pointer;
		list-style: none;
	}
	details p {
		font: 400 var(--text-mono)/1.5 var(--font-mono);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	.stage .actions {
		margin-top: var(--space-1);
	}
</style>
