<script lang="ts">
	// Scheda decisione dello spostamento della chat (COM-005, COM-007): prende
	// il posto del composer con la stessa sagoma della scheda domanda. Una
	// sola scheda per tutti gli stati: cosa viaggia, il modello sostitutivo,
	// il blocco con l'azione che lo risolve, i passi in corso. Nessuna finestra
	// di sistema e nessuna decisione presa dal codice.
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconClose, IconMonitor } from '#lib/icons.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import {
		answerMoveDecision,
		cancelMoveDecision,
		interruptAndMove,
		openMoveBlockGit,
		saveFilesAndContinue,
		type MoveBlock,
		type MoveDecisionRequest,
		type MoveDecisionStepKey
	} from '../sessionMove.ts';
	import { documentVisible } from './activityVisibility.svelte';

	let { decision, visible = true }: { decision: MoveDecisionRequest; visible?: boolean } = $props();

	let cardEl = $state<HTMLElement | null>(null);
	// Modello scelto nella scheda: parte dal predefinito della destinazione.
	let model = $state('');
	let saving = $state(false);
	// La scheda resta la stessa mentre il flusso la aggiorna (file, blocco,
	// passi): modello e fuoco si riarmano solo per una richiesta nuova, non a
	// ogni aggiornamento, altrimenti il selettore torna al predefinito mentre
	// l'utente lo cambia (F11-S1).
	let lastModelId: number | null = null;
	let lastFocusId: number | null = null;

	$effect(() => {
		// Una richiesta nuova riparte dal predefinito, non dalla scelta di
		// quella prima (magari per un'altra macchina).
		// Il modello puo' arrivare a scheda gia' aperta: una scelta non piu'
		// valida torna al predefinito.
		const id = decision.id;
		const options = decision.model;
		const current = untrack(() => model);
		const valid = !options || current === options.fallback || options.choices.includes(current);
		if (lastModelId === id && valid) return;
		lastModelId = id;
		model = options?.fallback ?? '';
	});

	$effect(() => {
		// Il fuoco va sulla scheda che ha preso il posto del composer, ma solo
		// se la finestra e' in primo piano: una chat in background non lo ruba.
		const id = decision.id;
		if (untrack(() => lastFocusId) === id) return;
		lastFocusId = id;
		if (!visible || !document.hasFocus()) return;
		cardEl?.focus();
	});

	// L'attesa dell'agente mostra quanto dura: un'attesa muta sembra un blocco.
	// Nascosta o in secondo piano la scheda non tiene un timer; al ritorno
	// riporta subito il tempo reale trascorso.
	let elapsed = $state(0);
	$effect(() => {
		const since = decision.waitingSince;
		if (since === null || !visible || !documentVisible()) return;
		elapsed = Math.max(0, Math.floor((Date.now() - since) / 1000));
		const timer = setInterval(() => {
			elapsed = Math.max(0, Math.floor((Date.now() - since) / 1000));
		}, 1000);
		return () => clearInterval(timer);
	});
	const elapsedText = $derived(
		`${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
	);

	const waiting = $derived(
		decision.block?.reason === 'agent' || decision.block?.reason === 'question'
	);
	// Avanzamento dei passi: un dato di targa, non una frase da tradurre.
	const stepsDone = $derived(decision.steps.filter((step) => step.state === 'done').length);
	const cardTitle = $derived(
		decision.phase === 'running'
			? m.move_card_title_running({ machine: decision.toMachine })
			: m.move_card_aria({ machine: decision.toMachine })
	);

	// Libretto dei testi del blocco: la scheda compone la frase, il flusso
	// pubblica solo il motivo e i dati che le servono.
	function blockTexts(block: MoveBlock | null) {
		if (!block) return null;
		switch (block.reason) {
			case 'agent':
				return decision.interrupt
					? { title: m.move_card_own_work_title(), body: m.move_card_own_work_body({ machine: decision.toMachine }) }
					: {
						title: m.move_card_block_agent_title({ machine: block.machine }),
						body: m.move_card_block_agent_body()
					};
			case 'question':
				return {
					title: m.move_card_block_question_title({ machine: block.machine }),
					body: decision.interrupt
						? m.move_card_own_question_body({ machine: decision.toMachine })
						: m.move_card_block_question_body()
				};
			case 'stop':
				return {
					title: m.move_card_stop_failed_title({ machine: block.machine }),
					body: m.move_card_stop_failed_body()
				};
			case 'chat':
				return { title: m.move_outcome_failed_title(), body: block.detail };
			case 'unsaved':
				return {
					title: m.move_card_block_unsaved_title({ machine: block.machine }),
					body: m.move_card_block_unsaved_body()
				};
			case 'conflict':
				return {
					title: m.move_card_block_conflict_title(),
					body: m.move_card_block_conflict_body()
				};
			case 'offline':
				return {
					title: m.move_card_block_offline_title({ machine: block.machine }),
					body: m.move_card_block_offline_body()
				};
			case 'model':
				return {
					title: m.move_card_block_model_title({ model: block.model, machine: block.machine }),
					body: m.move_card_block_model_body({ machine: block.machine })
				};
			default:
				return { title: m.move_card_block_align_title(), body: block.detail };
		}
	}
	const texts = $derived(blockTexts(decision.block));
	const interruptTexts = $derived(blockTexts(decision.interruptBlock));
	const stopping = $derived(decision.interrupt === 'stopping');
	const unsaved = $derived(decision.block?.reason === 'unsaved' ? decision.block : null);
	const files = $derived(unsaved?.files ?? []);
	const saveError = $derived(unsaved?.error);
	const otherModels = $derived(
		decision.model?.choices.filter((choice) => choice !== decision.model?.fallback) ?? []
	);

	function stepLabel(key: MoveDecisionStepKey, state: string): string {
		if (key === 'align') {
			if (state === 'failed') return m.move_card_step_align_failed();
			return state === 'done' || state === 'pending' ? m.move_card_step_align() : m.move_card_step_align_active();
		}
		if (key === 'transfer') {
			if (state === 'done') return m.move_card_step_transfer_done();
			if (state === 'failed') return m.move_card_step_transfer_failed();
			return m.move_card_step_transfer();
		}
		if (state === 'done') return m.move_card_step_resume_done({ machine: decision.toMachine });
		if (state === 'failed') return m.move_card_step_resume_failed();
		return m.move_card_step_resume({ machine: decision.toMachine });
	}

	function continueNow() {
		if (waiting || saving) return;
		answerMoveDecision(decision.id, {
			kind: 'continue',
			model: decision.model ? (model || decision.model.fallback) : null
		});
	}

	function cancelNow() {
		if (saving) return;
		cancelMoveDecision(decision.id);
	}

	async function saveAll() {
		if (saving) return;
		saving = true;
		try {
			await saveFilesAndContinue(decision.id);
		} finally {
			saving = false;
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			cancelNow();
			return;
		}
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			if (decision.interrupt) void interruptAndMove(decision.id);
			else continueNow();
		}
	}
</script>

<!-- La scheda prende il posto del composer: Esc e Ctrl+Invio valgono ovunque al suo interno. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="mv-card rv-lift"
	role="region"
	aria-label={m.move_card_aria({ machine: decision.toMachine })}
	tabindex="-1"
	bind:this={cardEl}
	onkeydown={handleKeydown}
>
	<div class="mv-head">
		<span class="mv-icon" aria-hidden="true"><IconMonitor /></span>
		<span class="mv-title ui-card-title" title={cardTitle}>
			{cardTitle}
		</span>
		{#if decision.phase === 'running' && decision.steps.length > 0}
			<span class="mv-count" aria-hidden="true">{stepsDone}/{decision.steps.length}</span>
		{/if}
	</div>

	{#if decision.phase === 'running' && decision.steps.length > 0}
		<ul class="mv-steps" aria-label={m.move_card_title_running({ machine: decision.toMachine })}>
			{#each decision.steps as step (step.key)}
				<li class="mv-step" class:done={step.state === 'done'} class:active={step.state === 'active'} class:failed={step.state === 'failed'}>
					<span class="mv-step-mark" aria-hidden="true">
						{#if step.state === 'done'}
							<IconCheck />
						{:else if step.state === 'failed'}
							<IconClose />
						{:else if step.state === 'active'}
							<span class="mv-spin"></span>
						{:else}
							<span class="mv-pend"></span>
						{/if}
					</span>
					<span>{stepLabel(step.key, step.state)}</span>
				</li>
			{/each}
		</ul>
	{/if}

	{#if decision.block && texts}
		<div class="mv-attn" class:err={decision.block.reason === 'offline' || decision.block.reason === 'model'} role="alert">
			<b>{texts.title}</b>
			{#if texts.body}<p>{texts.body}</p>{/if}
			{#if files.length > 0}
				<ul class="mv-files">
					{#each files as file (file)}
						<li class="font-mono" title={file}>{file}</li>
					{/each}
				</ul>
			{/if}
			{#if saveError}
				<p class="mv-error font-mono">{m.move_card_save_error({ error: saveError })}</p>
			{/if}
			{#if interruptTexts}
				<p class="mv-error">{interruptTexts.title}. {interruptTexts.body}</p>
			{/if}
			{#if waiting}
				<div class="mv-wait">
					<span class="mv-spin"></span>
					<span>{stopping ? m.move_card_stopping() : m.move_card_waiting({ time: elapsedText })}</span>
				</div>
			{/if}
		</div>
		<div class="mv-actions">
			{#if waiting}
				<button type="button" class="ui-button ui-button-ghost" onclick={cancelNow}>
					{m.move_card_cancel_wait()}
				</button>
				{#if decision.interrupt}
					<button type="button" class="ui-button ui-button-primary" disabled={stopping} onclick={() => void interruptAndMove(decision.id)}>
						{m.move_card_interrupt({ machine: decision.toMachine })} <kbd class="ui-kbd">{IS_MAC ? '⌘+↵' : 'Ctrl+↵'}</kbd>
					</button>
				{/if}
			{:else}
				<button type="button" class="ui-button ui-button-ghost" onclick={cancelNow}>
					{m.common_cancel()}
				</button>
				{#if decision.block.reason === 'unsaved'}
					<button type="button" class="ui-button ui-button-ghost" disabled={saving} onclick={continueNow}>
						{m.move_card_retry()}
					</button>
					<button type="button" class="ui-button ui-button-primary" disabled={saving} onclick={() => void saveAll()}>
						{m.move_card_save_all()}
					</button>
				{:else if decision.block.reason === 'conflict'}
					<button type="button" class="ui-button ui-button-secondary" onclick={() => openMoveBlockGit(decision.id)}>
						{m.move_card_open_git()}
					</button>
					<button type="button" class="ui-button ui-button-primary" onclick={continueNow}>
						{m.move_card_retry()}
					</button>
				{:else}
					<button type="button" class="ui-button ui-button-primary" onclick={continueNow}>
						{m.move_card_retry()}
					</button>
				{/if}
			{/if}
		</div>
	{:else if decision.phase === 'ask'}
		<dl class="mv-facts">
			<dt>{m.move_card_travels()}</dt>
			<dd>
				{decision.files > 0
					? m.move_card_travels_files({ count: decision.files })
					: m.move_card_travels_chat()}
			</dd>
			<dt>{m.move_card_stays()}</dt>
			<dd>{m.move_card_stays_detail()}</dd>
			{#if decision.model}
				<dt>{m.move_card_model()}</dt>
				<dd class="mv-model">
					<span>
						{m.move_card_model_missing({ model: decision.model.requested, machine: decision.toMachine })} →
					</span>
					<select class="ui-select" bind:value={model} aria-label={m.move_card_model()}>
						<option value={decision.model.fallback}>
							{m.move_card_model_default({ model: decision.model.fallback, machine: decision.toMachine })}
						</option>
						{#each otherModels as choice (choice)}
							<option value={choice}>{choice}</option>
						{/each}
					</select>
				</dd>
			{/if}
		</dl>
		<div class="mv-actions">
			<button type="button" class="ui-button ui-button-ghost" onclick={cancelNow}>
				{m.common_cancel()} <kbd class="ui-kbd">Esc</kbd>
			</button>
			<button type="button" class="ui-button ui-button-primary" onclick={continueNow}>
				{m.session_move_title({ machine: decision.toMachine })} <kbd class="ui-kbd">{IS_MAC ? '⌘+↵' : 'Ctrl+↵'}</kbd>
			</button>
		</div>
	{/if}
</div>

<style>
	.mv-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		/* La scheda prende il posto del composer con lo stesso ingresso delle
		   altre schede che lo sostituiscono. */
		--dur: var(--dur-slow);
		--blur: 3px;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		/* Il pie' e' ancorato come nella scheda domanda: il padding inferiore
		   arriva da li'. */
		padding: var(--space-3) var(--space-4) 0;
		min-width: 0;
		max-height: 58vh;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		box-shadow: var(--shadow-raise);
	}
	.mv-card > * {
		flex-shrink: 0;
	}
	/* Le varianti senza azioni chiudono con lo stesso respiro in basso. */
	.mv-card > :last-child:not(.mv-actions) {
		margin-bottom: var(--space-3);
	}

	.mv-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.mv-icon {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--ink-muted);
		--icon-size: 16px;
	}
	.mv-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mv-count {
		margin-left: auto;
		flex: none;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
		line-height: 1.4;
	}

	/* Cosa viaggia e cosa resta: due righe leggibili, non un paragrafo. */
	.mv-facts {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 5px var(--space-3);
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}
	.mv-facts dt {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 500;
		line-height: 1.55;
		padding-top: 1px;
	}
	.mv-facts dd {
		margin: 0;
		color: var(--ink);
	}
	.mv-model {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.mv-model .ui-select {
		max-width: 100%;
	}

	/* Blocco: motivo in evidenza, ambra normale, rosso quando la macchina o
	   il modello non ci sono. */
	.mv-attn {
		border: 1px solid color-mix(in oklab, var(--warn) 45%, var(--line));
		background: color-mix(in oklab, var(--warn) 8%, var(--bg-raised));
		border-radius: var(--radius-lg);
		padding: 10px 12px;
		font-size: var(--text-sm);
		color: var(--ink-muted);
	}
	.mv-attn.err {
		border-color: color-mix(in oklab, var(--danger) 45%, var(--line));
		background: color-mix(in oklab, var(--danger) 8%, var(--bg-raised));
	}
	.mv-attn b {
		color: var(--ink);
		font-weight: 550;
	}
	.mv-attn p {
		margin: 4px 0 0;
	}
	.mv-files {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
		max-height: 84px;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		font-size: var(--text-caption);
		color: var(--ink);
	}
	.mv-files li {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		line-height: 1.55;
	}
	/* Un percorso e' un nome proprio: mono. */
	.font-mono {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
	}
	.mv-error {
		margin: 6px 0 0;
		color: var(--danger);
		font-size: var(--text-caption);
	}
	.mv-wait {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 8px;
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.mv-steps {
		display: flex;
		flex-direction: column;
		gap: 7px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}
	.mv-step {
		display: flex;
		align-items: center;
		gap: 8px;
		transition: color var(--dur-fast) var(--ease-out);
	}
	/* Il passo che sta avvenendo e' l'unico acceso: quello concluso resta
	   leggibile ma cede il primo piano. */
	.mv-step.done {
		color: var(--ink-muted);
	}
	.mv-step.active {
		color: var(--ink);
	}
	.mv-step.failed {
		color: var(--danger);
	}
	.mv-step-mark {
		display: inline-grid;
		place-items: center;
		width: 14px;
		height: 14px;
		--icon-size: 12px;
	}
	.mv-step.done .mv-step-mark {
		color: var(--success);
	}
	.mv-step.failed .mv-step-mark {
		color: var(--danger);
	}
	.mv-pend {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--line-strong);
	}
	.mv-spin {
		width: 11px;
		height: 11px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--brand);
		border-radius: var(--radius-full);
		animation: mv-spin 0.8s linear infinite;
	}
	@keyframes mv-spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* Pie' a tutta larghezza, ancorato in fondo quando la scheda scorre. */
	.mv-actions {
		position: sticky;
		bottom: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
		margin: 0 calc(-1 * var(--space-4));
		padding: var(--space-2) var(--space-3);
		border-top: 1px solid var(--line);
		background: color-mix(in oklab, var(--bg-sunken) 45%, var(--bg-raised));
	}
</style>
