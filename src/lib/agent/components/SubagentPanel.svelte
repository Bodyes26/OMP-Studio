<!--
  Riquadro dei subagenti nel composer (VSUB-013): elenco, poi il subagente al
  posto dell'elenco, poi la lettura intera di richiesta, risposta, messaggi o
  passaggi. Esc e il pulsante in testa tornano indietro di un livello.
-->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconArrowLeft, IconCheck, IconChevronLeft, IconChevronRight, IconCopy, IconStop } from '#lib/icons.ts';
	import { baseName } from '#lib/git/branchDiffTree.ts';
	import FleetSign from '#lib/ui/FleetSign.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { lexMarkdown } from '../markdown';
	import type { AgentSession } from '../session.svelte';
	import {
		applyTranscript,
		firstReadableLine,
		type SubagentDetail,
		type SubagentMessage,
		type SubagentReading
	} from '../subagentDetail';
	import { failureCause, isStoppedSubagent, type SubagentTraceEvidence } from '../subagentFailure';
	import { failureText } from '../subagentFailureText';
	import { describeSubagentActivity, describeSubagentModel } from '../subagentActivity';
	import type { SubagentPeek } from '../subagentPeek.svelte';
	import type { SubagentOutcome } from '../subagentTrace';
	import { formatDuration, formatElapsed } from '../tools/types';
	import { agentUiHooks } from '../ui-context';
	import type { AgentProgress } from '../wire';
	import Markdown from './Markdown.svelte';
	import SubagentModelMeta from './SubagentModelMeta.svelte';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';

	const POLL_MS = 1500;
	/** Oltre questa misura l'estratto e' tagliato e si apre in lettura. */
	const EXCERPT_CHARS = 420;

	let {
		peek,
		subagents,
		outcomes,
		session,
		visible = true,
		readOnly = false
	}: {
		peek: SubagentPeek;
		subagents: AgentProgress[];
		outcomes: ReadonlyMap<string, SubagentOutcome>;
		session: Pick<AgentSession, 'readSubagentTranscript' | 'readSubagentTrace' | 'cancelSubagent' | 'steerSubagent'>;
		visible?: boolean;
		readOnly?: boolean;
	} = $props();

	const hooks = agentUiHooks();
	const sub = $derived(peek.id ? subagents.find((s) => s.id === peek.id) : undefined);
	const live = $derived(sub?.status === 'running' || sub?.status === 'pending');
	const anyLive = $derived(subagents.some((s) => s.status === 'running'));
	const outcome = $derived(peek.id ? outcomes.get(peek.id) : undefined);

	let root = $state<HTMLElement | null>(null);
	let field = $state<HTMLInputElement | null>(null);
	let detail = $state.raw<SubagentDetail | undefined>();
	let detailOf: string | null = null;
	let missing = $state(false);
	let evidence = $state.raw<SubagentTraceEvidence | null>(null);
	let now = $state(Date.now());
	let writing = $state(false);
	let draft = $state('');
	let sending = $state(false);
	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(copiedTimer));

	// Il conto del passaggio in corso avanza solo se qualcuno lo sta guardando.
	$effect(() => {
		if (!visible || !anyLive) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		const id = peek.id;
		if (!id || !visible) return;
		const running = live;
		if (detailOf !== id) {
			detailOf = id;
			detail = undefined;
			missing = false;
			writing = false;
			draft = '';
		}
		let stale = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		// Finito il lavoro, omp puo' scrivere la risposta un attimo dopo lo stato.
		let closing = running ? 0 : 1;
		async function load(target: string) {
			try {
				const read = await session.readSubagentTranscript(target, untrack(() => detail)?.nextByte ?? 0);
				if (stale) return;
				missing = read === null && !untrack(() => detail);
				if (read) detail = applyTranscript(untrack(() => detail), read);
			} catch (error) {
				if (stale) return;
				missing = !untrack(() => detail);
				console.warn('Errore lettura trascrizione subagente:', error);
			}
			if (running || (closing-- > 0 && !untrack(() => detail)?.answer)) {
				timer = setTimeout(() => void load(target), POLL_MS);
			}
		}
		void load(id);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	const halted = $derived(sub?.status === 'failed' || sub?.status === 'aborted');
	$effect(() => {
		const id = peek.id;
		const at = outcome?.at;
		evidence = null;
		if (!id || !halted) return;
		let stale = false;
		void session.readSubagentTrace(id, at).then((read) => {
			if (!stale) evidence = read;
		});
		return () => (stale = true);
	});

	$effect(() => {
		if (peek.focus > 0) void focus(untrack(() => peek.id) ? '.back' : '.row');
	});

	const task = $derived(detail?.task ?? sub?.assignment ?? sub?.task ?? '');
	const answer = $derived(detail?.answer ?? outcome?.job.envelope?.body ?? '');
	const messages = $derived(detail?.messages ?? []);
	const lastMessage = $derived(messages.at(-1));
	const steps = $derived(detail?.steps ?? []);
	const currentStep = $derived(steps.findLast((step) => step.end === undefined) ?? steps.at(-1));
	const previousStep = $derived.by(() => {
		const index = currentStep ? steps.indexOf(currentStep) : -1;
		return index > 0 ? steps[index - 1] : undefined;
	});
	const meta = $derived<AgentProgress | undefined>(sub && {
		...sub,
		agent: sub.agent ?? detail?.agent,
		resolvedModel: sub.resolvedModel ?? detail?.model,
		resolvedThinkingLevel: sub.resolvedThinkingLevel ?? detail?.thinkingLevel
	});

	const TITLES: Record<SubagentReading, () => string> = {
		request: m.subagent_peek_request,
		answer: m.subagent_peek_answer,
		messages: m.subagent_peek_messages,
		steps: m.subagent_peek_steps
	};

	function word(status: AgentProgress['status']): string {
		switch (status) {
			case 'running': return m.subagent_peek_state_running();
			case 'completed': return m.subagent_peek_state_completed();
			case 'failed': return m.subagent_peek_state_failed();
			case 'aborted': return m.subagent_peek_state_aborted();
			default: return m.subagent_peek_state_pending();
		}
	}
	function peer(id: string | null): string {
		if (id === null) return sub?.id ?? '';
		if (id === 'user') return m.subagent_peek_you();
		if (id === 'all') return m.subagent_peek_everyone();
		return id === 'Main' ? m.subagent_peek_main() : id;
	}
	const isLong = (text: string) => text.length > EXCERPT_CHARS;
	const clock = (at: number) => i18n.formatDate(new Date(at), { timeStyle: 'short' });

	function causeOf(id: string | undefined): string {
		const job = id ? outcomes.get(id)?.job : undefined;
		return job && isStoppedSubagent(job) ? failureText(failureCause(job)) : '';
	}
	/** Frase dell'agente, non strumento e argomenti (VSUB-015). */
	function activity(s: AgentProgress): string {
		if (s.status === 'failed' || s.status === 'aborted') return causeOf(s.id) || s.lastIntent || '';
		if (s.status === 'completed') {
			const envelope = s.id ? outcomes.get(s.id)?.job.envelope : undefined;
			return firstReadableLine(envelope?.summaryLine || envelope?.body) || s.lastIntent || '';
		}
		if (s.retryState) return m.subagent_peek_retry({ attempt: s.retryState.attempt, max: s.retryState.maxAttempts });
		if (s.lastIntent) return s.lastIntent;
		const { kind, tool, args } = describeSubagentActivity(s);
		return kind === 'tool' ? [tool, args].filter(Boolean).join(' ') : m.subagent_peek_starting();
	}
	function since(start: number | undefined): string {
		return start === undefined ? '' : m.subagent_peek_since({ duration: formatElapsed(now - start) });
	}

	async function focus(selector: string) {
		await tick();
		root?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
	}
	function open(id: string) {
		peek.id = id;
		void focus('.back');
	}
	function read(view: SubagentReading) {
		peek.reading = view;
		void focus('.back');
	}
	function back() {
		if (peek.reading) {
			const from = peek.reading;
			peek.reading = null;
			void focus(`[data-read="${from}"]`);
			return;
		}
		const from = peek.id;
		peek.id = null;
		void focus(`[data-sub="${CSS.escape(from ?? '')}"]`);
	}
	function move(delta: number) {
		const index = subagents.findIndex((s) => s.id === peek.id);
		peek.id = subagents[(index + delta + subagents.length) % subagents.length]?.id ?? null;
	}
	async function write() {
		writing = true;
		await tick();
		field?.focus();
	}
	async function send() {
		const text = draft.trim();
		if (!text || !peek.id || sending) return;
		sending = true;
		// Il testo resta se l'invio non riesce: l'avviso lo da' la sessione.
		if (await session.steerSubagent(peek.id, text)) {
			draft = '';
			writing = false;
		}
		sending = false;
	}
	async function copy() {
		await navigator.clipboard.writeText(peek.reading === 'request' ? task : answer);
		copied = true;
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = false), 1500);
	}
	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		if (writing) writing = false;
		else if (peek.id) back();
		else peek.close();
	}
</script>

{#snippet message(entry: SubagentMessage, clamp = false)}
	<div class="msg">
		<div class="msg-head">
			<strong>{peer(entry.from)}</strong><span aria-hidden="true">→</span><strong>{peer(entry.to)}</strong>
			{#if entry.at}<time>{clock(entry.at)}</time>{/if}
		</div>
		<div class="copy" class:clamp><Markdown tokens={lexMarkdown(entry.text)} /></div>
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="subs" bind:this={root} {onkeydown}>
	{#if !sub}
		<div class="list">
			{#each subagents as s, index (s.id ?? index)}
				<button type="button" class="row" data-sub={s.id} disabled={!s.id} onclick={() => s.id && open(s.id)}>
					<span class="mark"><FleetSign status={s.status ?? 'pending'} label={word(s.status)} /></span>
					<span class="line">
						<span class="name">{s.id ?? s.agent}</span>
						<span class="side num">{#if s.resolvedModel}{@const info = describeSubagentModel(s)}<span class="model" title={s.resolvedModelRoute}>{s.resolvedModelRoute ? `${m.subagent_meta_fallback()}: ` : ''}{#if info.providerId}<ProviderLogo provider={info.providerId} size={11} />{/if}{info.model?.split('/').at(-1)}{s.durationMs === undefined ? '' : ' · '}</span>{/if}{formatDuration(s.durationMs) ?? ''}</span>
					</span>
					<span class="line second">
						<span class="what" class:bad={s.status === 'failed'} class:live={s.status === 'running'}>{activity(s)}</span>
						{#if s.status === 'running' && !s.retryState}<span class="side num">{since(s.currentToolStartMs)}</span>{/if}
					</span>
				</button>
			{/each}
		</div>
	{:else}
		<header class="head">
			<button type="button" class="back" onclick={back}><IconArrowLeft aria-hidden="true" />{peek.reading ? sub.id : m.subagent_peek_all()}</button>
			{#if peek.reading}
				<h2>{TITLES[peek.reading]()}</h2>
				{#if peek.reading === 'request' || peek.reading === 'answer'}
					<span class="nav">
						<Tooltip text={m.subagent_peek_copy()} placement="top" offset={4}>
							<button type="button" class="icon" aria-label={m.subagent_peek_copy()} onclick={copy}>{#if copied}<IconCheck />{:else}<IconCopy />{/if}</button>
						</Tooltip>
					</span>
				{/if}
			{:else}
				<FleetSign status={sub.status ?? 'pending'} />
				<h2 class="mono">{sub.id}</h2>
				<span class="state num">{[word(sub.status), formatDuration(sub.durationMs)].filter(Boolean).join(' · ')}</span>
				{#if subagents.length > 1}
					<span class="nav">
						<button type="button" class="icon" aria-label={m.subagent_peek_previous()} onclick={() => move(-1)}><IconChevronLeft /></button>
						<button type="button" class="icon" aria-label={m.subagent_peek_next()} onclick={() => move(1)}><IconChevronRight /></button>
					</span>
				{/if}
			{/if}
		</header>

		{#key `${peek.id}:${peek.reading}`}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="body" class:reading={peek.reading} tabindex={peek.reading ? 0 : undefined} role={peek.reading ? 'region' : undefined} aria-label={peek.reading ? TITLES[peek.reading]() : undefined}>
				{#if peek.reading === 'request'}
					<div class="doc"><Markdown tokens={lexMarkdown(task)} /></div>
					{#if detail?.context}
						<details class="shared">
							<summary>{m.subagent_peek_shared()}</summary>
							<div class="doc"><Markdown tokens={lexMarkdown(detail.context)} /></div>
						</details>
					{/if}
				{:else if peek.reading === 'answer'}
					<div class="doc"><Markdown tokens={lexMarkdown(answer)} /></div>
				{:else if peek.reading === 'messages'}
					{#each messages as entry, index (index)}{@render message(entry)}{/each}
				{:else if peek.reading === 'steps'}
					{#each steps as step, index (index)}
						<div class="step" class:live={live && step === currentStep}>
							<span>{step.text}</span>
							<span class="num">{step.end !== undefined ? formatElapsed(step.end - step.at) : live ? formatElapsed(now - step.at) : ''}</span>
						</div>
					{/each}
				{:else}
					{#if sub.resolvedModelRoute}<section><p class="note">{sub.resolvedModelRoute}</p></section>{/if}
					{#if halted}
						<section>
							{#if sub.status === 'aborted' && currentStep}
								<h3>{m.subagent_peek_stopped_while()}</h3>
								<p class="lead">{currentStep.text}</p>
								{#if causeOf(sub.id)}<p class="note">{causeOf(sub.id)}</p>{/if}
							{:else}
								<p class="lead" class:bad={sub.status === 'failed'}>{causeOf(sub.id) || word(sub.status)}</p>
							{/if}
							{#if evidence}
								<p class="note">{evidence.lastTool ? m.subagent_failure_last_step({ step: evidence.lastIntent ?? [evidence.lastTool, evidence.lastTarget?.split('\n')[0].slice(0, 120)].filter(Boolean).join(' ') }) : m.subagent_failure_no_step()}</p>
								{#if evidence.files.length}
									<p class="note files">
										<span>{m.subagent_failure_files({ count: evidence.files.length })}</span>
										{#each evidence.files as file (file)}
											<button type="button" class="file" title={file} onclick={() => (hooks.openDiff ?? hooks.openFile)(file)}>{baseName(file)}</button>
										{/each}
									</p>
								{:else if evidence.lastTool}
									<p class="note">{m.subagent_failure_no_files()}</p>
								{/if}
								{#if evidence.ranCommands}<p class="note">{m.subagent_failure_commands()}</p>{/if}
							{/if}
						</section>
					{:else if sub.status === 'completed'}
						{#if answer}
							<section>
								<h3>{m.subagent_peek_answer()}</h3>
								<div class="copy cut tall" class:faded={isLong(answer)}><Markdown tokens={lexMarkdown(answer)} /></div>
								{#if outcome?.job.envelope?.mergeSummary}<p class="note">{m.subagent_result_merge()} {outcome.job.envelope.mergeSummary}</p>{/if}
								{#if isLong(answer)}<button type="button" class="more" data-read="answer" onclick={() => read('answer')}>{m.subagent_peek_read_answer()}</button>{/if}
							</section>
						{/if}
					{:else}
						<section>
							<h3>{m.subagent_peek_now()}</h3>
							<p class="lead">{activity(sub)}{#if sub.status === 'running' && !sub.retryState && currentStep?.end === undefined && currentStep}<span class="num ago">{since(currentStep.at)}</span>{/if}</p>
							{#if previousStep}<p class="note">{m.subagent_peek_before({ step: previousStep.text })}{#if previousStep.end !== undefined}<span class="num">{' · '}{formatElapsed(previousStep.end - previousStep.at)}</span>{/if}</p>{/if}
						</section>
					{/if}
					{#if task}
						<section>
							<h3>{m.subagent_peek_request()}</h3>
							<div class="copy cut" class:faded={isLong(task)}><Markdown tokens={lexMarkdown(task.replace(/^# Target\n/, ''))} /></div>
							{#if isLong(task) || detail?.context}<button type="button" class="more" data-read="request" onclick={() => read('request')}>{m.subagent_peek_read_request()}</button>{/if}
						</section>
					{/if}
					{#if lastMessage}
						<section>
							<h3>{m.subagent_peek_last_message()}</h3>
							{@render message(lastMessage, true)}
							<button type="button" class="more" data-read="messages" onclick={() => read('messages')}>{messages.length > 1 ? m.subagent_peek_all_messages({ count: messages.length }) : m.subagent_peek_read_message()}</button>
						</section>
					{/if}
					{#if steps.length}
						<section><button type="button" class="more solo" data-read="steps" onclick={() => read('steps')}>{steps.length === 1 ? m.subagent_peek_see_step() : m.subagent_peek_see_steps({ count: steps.length })}</button></section>
					{/if}
					{#if missing}<section><p class="note">{m.subagent_peek_unavailable()}</p></section>{/if}
				{/if}
			</div>
		{/key}

		{#if !peek.reading && meta}
			<footer class="foot">
				{#if writing && live}
					<input class="ui-input" bind:this={field} bind:value={draft} aria-label={m.subagent_peek_write_to({ name: sub.id ?? '' })} placeholder={m.subagent_peek_write_to({ name: sub.id ?? '' })} onkeydown={(event) => event.key === 'Enter' && !event.isComposing && void send()} />
					<button type="button" class="ui-button ui-button-ghost ui-button-sm" onclick={() => (writing = false)}>{m.common_cancel()}</button>
					<button type="button" class="ui-button ui-button-secondary ui-button-sm" disabled={!draft.trim() || sending} onclick={() => void send()}>{m.subagent_steer_send()}</button>
				{:else}
					<SubagentModelMeta class="meta" progress={meta} name={sub.id} />
					{#if live && !readOnly}
						{#if sub.status === 'running'}<button type="button" class="ui-button ui-button-secondary ui-button-sm" onclick={write}>{m.subagent_peek_write()}</button>{/if}
						<button type="button" class="ui-button ui-button-secondary ui-button-sm" onclick={() => sub.id && void session.cancelSubagent(sub.id)}><IconStop aria-hidden="true" />{m.subagent_peek_stop()}</button>
					{/if}
				{/if}
			</footer>
		{/if}
	{/if}
</div>

<style>
	.subs { --icon-size: 14px; font-family: var(--font-ui); }
	.num { font-variant-numeric: tabular-nums; }
	.list { max-height: min(40vh, 24rem); overflow: hidden auto; scrollbar-width: thin; padding: 4px 8px 8px; }
	.row { display: grid; grid-template-columns: 16px minmax(0, 1fr); column-gap: var(--space-2); row-gap: 1px; align-items: center; width: 100%; padding: 6px var(--space-1); border: 0; border-radius: var(--radius-md); background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
	.row:hover { background: var(--bg-hover); }
	.row:focus-visible, .back:focus-visible, .icon:focus-visible, .more:focus-visible, .file:focus-visible, summary:focus-visible { outline: 0; box-shadow: var(--focus-wash); }
	.mark { display: grid; place-items: center; }
	.name, .mono { font-family: var(--font-mono); font-size: var(--text-mono); font-weight: 600; }
	.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.side { text-align: right; font-size: var(--text-meta); color: var(--ink-faint); white-space: nowrap; }
	.side :global(.provider-logo) { margin-right: 4px; vertical-align: -2px; }
	.line { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); min-width: 0; }
	.second { grid-column: 2; }
	.side { flex: none; }
	.what { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-trace); line-height: 1.5; color: var(--ink-muted); }
	.what.live { color: var(--ink); }
	.what.bad, .lead.bad { color: var(--danger); }
	.head { display: flex; align-items: center; gap: var(--space-2); min-height: 36px; padding: 4px 10px; }
	.back { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 7px; margin-right: 2px; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; }
	.back:hover, .icon:hover { background: var(--bg-hover); color: var(--ink); }
	h2 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	h2.mono { font-size: var(--text-mono); }
	.state { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-meta); color: var(--ink-faint); }
	.nav { flex: none; display: flex; gap: 2px; margin-left: auto; }
	.icon { display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); cursor: pointer; }
	.body { overflow-x: hidden; max-height: min(52vh, 28rem); overflow-y: auto; scrollbar-width: thin; padding: 0 16px 10px; animation: chat-in var(--dur-row) var(--ease-reveal); }
	.body.reading { max-height: min(56vh, 34rem); padding: 4px 16px 16px; border-top: 1px solid var(--line); outline: 0; }
	@keyframes chat-in { from { opacity: 0; } }
	section { padding: 10px 0; }
	section + section { border-top: 1px solid var(--line); }
	section:first-child { padding-top: 4px; }
	h3 { margin: 0 0 3px; font-size: var(--text-label); font-weight: 500; color: var(--ink-faint); }
	p { margin: 0; }
	.lead { font-size: 14px; line-height: 22px; font-weight: 500; }
	.ago { margin-left: 8px; font-weight: 400; font-size: var(--text-trace); color: var(--ink-muted); }
	.file { padding: 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink); font: inherit; cursor: pointer; }
	.file:hover { text-decoration: underline; text-underline-offset: 2px; }
	.files { display: flex; flex-wrap: wrap; column-gap: var(--space-2); }
	.note { font-size: var(--text-trace); line-height: 1.55; color: var(--ink-muted); }
	.copy, .doc { font-size: 13.5px; line-height: 21px; color: var(--ink); user-select: text; overflow-wrap: anywhere; }
	.copy :global(.markdown-scope), .doc :global(.markdown-scope) { font-size: inherit; line-height: inherit; }
	.copy :global(.paragraph), .copy :global(li), .doc :global(.paragraph), .doc :global(li) { font-size: inherit; line-height: inherit; max-width: 72ch; }
	.copy :global(.heading), .doc :global(.heading) { font-size: 14px; line-height: 21px; font-weight: 600; margin: 14px 0 4px; }
	.doc :global(.heading:first-child), .copy :global(.heading:first-child), .copy :global(.paragraph:first-child) { margin-top: 0; }
	.cut { max-height: 105px; overflow: hidden; }
	.cut.tall { max-height: 168px; }
	.cut.faded { mask-image: linear-gradient(#000 calc(100% - 26px), transparent); }
	.clamp { max-height: 42px; overflow: hidden; }
	.more { margin: 4px 0 0 -4px; padding: 2px 4px; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-trace); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--line-strong); cursor: pointer; }
	.more:hover { color: var(--ink); text-decoration-color: currentColor; }
	.more.solo { margin-top: 0; }
	.msg-head { display: flex; align-items: baseline; gap: 6px; font-size: var(--text-trace); color: var(--ink-muted); }
	.msg-head strong { font-weight: 600; color: var(--ink); }
	.msg-head time { margin-left: auto; font-size: var(--text-meta); color: var(--ink-faint); font-variant-numeric: tabular-nums; }
	.reading .msg { padding: 10px 0; }
	.reading .msg + .msg { border-top: 1px solid var(--line); }
	.step { display: flex; justify-content: space-between; gap: 16px; padding: 4px 0; font-size: var(--text-trace); color: var(--ink-muted); }
	.step .num { flex: none; color: var(--ink-faint); }
	.step.live { color: var(--ink); font-weight: 500; }
	.shared { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--line); }
	summary { width: fit-content; margin-bottom: 6px; border-radius: var(--radius-sm); font-size: var(--text-trace); color: var(--ink-muted); cursor: pointer; }
	summary:hover { color: var(--ink); }
	.foot { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--space-2); min-height: 40px; padding: 6px 12px 6px 16px; border-top: 1px solid var(--line); }
	.foot :global(.meta) { flex: 1 1 14rem; }
	@container (max-width: 460px) { .model { display: none; } .foot :global(.meta) { flex-basis: 100%; } }
	.foot .ui-input { flex: 1; min-width: 0; }
	.foot .ui-button { --icon-size: 11px; flex: none; }
	@media (prefers-reduced-motion: reduce) { .body { animation: none; } }
</style>
