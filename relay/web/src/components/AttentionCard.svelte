<!--
  AttentionCard.svelte — Pannello fermo sopra il campo con la richiesta dell'agente (V3, S14-S17).
  Una domanda per volta, scelte mai preselezionate, «Altro» con testo, riduzione
  a una riga, azioni secondarie («Più tardi», «Annulla domanda», contesto recente)
  nel menu. Il testo scritto nel composer vale come risposta tramite
  `submitWordAnswer`, anche per i moduli di Studio.
-->
<script lang="ts">
	import type {
		CommandError,
		Feature,
		RemoteAnswer,
		RemoteAskQuestion,
		RemoteAttention,
		RemoteCommand,
		RemoteDesign,
		RemoteDesignRound
	} from '../../../src/protocol.ts';
	import { MAX_FRAME_BYTES as FRAME_LIMIT } from '../../../src/protocol.ts';
	import { remoteFrameMessage, t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { tick, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		applyAskWordAnswer,
		buildAskAnswer,
		initializeAskState,
		isQuestionAnswered,
		toggleOptionSelection,
		type QuestionAnswerState
	} from '../askAnswers.ts';
	import { formatCommandError } from '../errors.ts';
	import {
		IconAsk,
		IconCheck,
		IconChevronDown,
		IconChevronLeft,
		IconMore,
		IconSchedule,
		IconWarning,
		IconZoomIn,
		ProviderLogo
	} from '../icons.ts';
	import { remoteDraftStore } from '../remoteDrafts.svelte.ts';
	import { designs } from '../designs.svelte.ts';
	import DesignThumb from './design/DesignThumb.svelte';
	import AskForm from '#lib/agent/components/AskForm.svelte';
	import MermaidDiagram from '#lib/agent/components/MermaidDiagram.svelte';
	import {
		copyAskFormDraft,
		createAskFormDraft,
		type AskFormDraft,
		type AskFormSubmission
	} from '#lib/agent/askForm';

	let {
		hostId,
		hostName,
		hostFeatures,
		projectId,
		attention,
		supportsImages = true,
		online = true,
		sessionId = null
	}: {
		hostId: string;
		hostName: string;
		hostFeatures: Feature[];
		projectId: string;
		attention: RemoteAttention;
		supportsImages?: boolean;
		online?: boolean;
		sessionId?: string | null;
	} = $props();

	let isSubmitting = $state(false);
	let errorMessage = $state<string | null>(null);
	let textValue = $state('');
	let collapsed = $state(false);
	let later = $state(false);
	let askMenuOpen = $state(false);
	let showRecentContext = $state(false);

	// Per form HTML di Studio
	const isForm = $derived(attention.method === 'form' || Boolean(attention.form));
	let remoteFormDraft = $state<AskFormDraft | null>(null);
	let formRef = $state<ReturnType<typeof AskForm>>();
	const formCount = $derived((attention.form?.form.fields.length ?? 0) + (attention.form?.form.cards?.length ?? 0));

	$effect(() => {
		const form = attention.form;
		if (!form) {
			remoteFormDraft = null;
			return;
		}
		const existing = remoteDraftStore.getDraft(hostId, projectId, attention.requestId);
		if (existing) {
			const isDirty = remoteDraftStore.isDirty(hostId, projectId, attention.requestId);
			if (isDirty) {
				remoteFormDraft = existing;
				return;
			}
			remoteFormDraft = attention.formDraft ? copyAskFormDraft(attention.formDraft) : existing;
			return;
		}
		const initialDraft = attention.formDraft ? copyAskFormDraft(attention.formDraft) : createAskFormDraft(form);
		remoteDraftStore.setDraft(hostId, projectId, attention.requestId, initialDraft, false);
		remoteFormDraft = initialDraft;
	});

	function handleFormDraft(updated: AskFormDraft): void {
		remoteFormDraft = updated;
		remoteDraftStore.setDraft(hostId, projectId, attention.requestId, updated, true);
	}

	function commandErrorText(err: unknown): string {
		if (err && typeof err === 'object' && 'code' in err) {
			return formatCommandError(err as CommandError);
		}
		return err instanceof Error && err.message ? err.message : formatCommandError(null);
	}

	async function runCommand(actionFn: () => Promise<unknown>): Promise<boolean> {
		if (isSubmitting) return false;
		isSubmitting = true;
		errorMessage = null;
		try {
			await actionFn();
			return true;
		} catch (err) {
			errorMessage = commandErrorText(err);
			return false;
		} finally {
			isSubmitting = false;
		}
	}

	async function handleRemoteFormSubmit(submission: AskFormSubmission): Promise<boolean> {
		if (isSubmitting) return false;
		errorMessage = null;

		const command: RemoteCommand = {
			kind: 'respond_ui',
			projectId,
			laneId: attention.laneId,
			requestId: attention.requestId,
			answer: { action: 'form', submission }
		};

		// Considera l'intero frame envelope di connessione (ClientFrame) inviato via WebSocket:
		const envelope = {
			type: 'command' as const,
			commandId: '00000000-0000-0000-0000-000000000000',
			hostId,
			command
		};

		try {
			const json = JSON.stringify(envelope);
			const byteLength = new TextEncoder().encode(json).length;
			if (byteLength > FRAME_LIMIT) {
				const sizeKb = Math.round(byteLength / 1024);
				errorMessage = t('remoteFormImageBudgetExceeded', { size: sizeKb });
				return false;
			}
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : String(err);
			return false;
		}

		const ok = await runCommand(() => connection.sendCommand(hostId, command));
		if (ok) remoteDraftStore.deleteDraft(hostId, projectId, attention.requestId);
		return ok;
	}

	// Per ask: una domanda per volta; nessuna opzione parte preselezionata.
	let askState = $state<Record<string, QuestionAnswerState>>({});
	let step = $state(0);

	// Ogni istantanea della macchina porta un oggetto `attention` nuovo: lo stato
	// delle risposte si azzera solo quando cambia la richiesta, altrimenti le
	// scelte fatte sparirebbero mentre l'agente lavora su un'altra corsia.
	let initializedFor: string | null = null;
	$effect(() => {
		const requestId = attention.requestId;
		if (requestId === initializedFor) return;
		initializedFor = requestId;
		untrack(() => {
			textValue = attention.prefill || '';
			askState = initializeAskState(attention.questions || []);
			step = 0;
			collapsed = false;
			later = false;
			askMenuOpen = false;
			showRecentContext = false;
			isSubmitting = false;
			errorMessage = null;
		});
	});

	const questionCount = $derived(attention.questions.length);
	const currentIndex = $derived(
		questionCount > 0 ? Math.min(Math.max(step, 0), questionCount - 1) : 0
	);
	const currentQuestion = $derived<RemoteAskQuestion | undefined>(
		questionCount > 0 ? attention.questions[currentIndex] : undefined
	);
	const isLastQuestion = $derived(currentIndex >= questionCount - 1);

	// La domanda mostrata e' stata vista: la consigliata resta solo un'indicazione.
	$effect(() => {
		const q = currentQuestion;
		if (!q) return;
		const state = askState[q.id];
		if (state && !state.visited) state.visited = true;
	});

	const allAnswered = $derived(
		questionCount > 0 &&
			attention.questions.every((q: RemoteAskQuestion) => isQuestionAnswered(askState[q.id]))
	);
	const currentAnswered = $derived(
		currentQuestion ? isQuestionAnswered(askState[currentQuestion.id]) : false
	);
	const currentState = $derived<QuestionAnswerState>(
		(currentQuestion ? askState[currentQuestion.id] : undefined) ?? {
			selectedOptions: [],
			customInput: '',
			otherSelected: false
		}
	);

	// Opzioni che sono tavole di un design della sessione (S15): la miniatura
	// arriva da `DesignThumb`, solo quando ogni etichetta corrisponde a una tavola.
	interface BoardOptionInfo {
		designId: string;
		rev: string;
		boardId: string;
	}
	let boardOptions = $state<Record<string, BoardOptionInfo>>({});
	let boardLookupKey = '';
	$effect(() => {
		const sid = sessionId;
		const field = attention.form?.form.fields[step];
		const opts = field?.kind === 'choice'
			? field.options.map(o => ({ label: o.label.map(span => span.text).join('').trim() }))
			: currentQuestion?.options ?? [];
		if (!sid || !hostFeatures.includes('design') || opts.length === 0) {
			boardLookupKey = '';
			boardOptions = {};
			return;
		}
		const candidates: Array<{ design: RemoteDesign; round: RemoteDesignRound }> = [];
		for (const design of designs.list(hostId, projectId)) {
			const round = design.rounds.find(
				(candidate) => candidate.sessionId === sid && !candidate.approved && !candidate.working
			);
			if (round) candidates.push({ design, round });
		}
		const key = `${attention.requestId}:${field?.name ?? currentQuestion?.id}:${candidates
			.map((entry) => `${entry.design.id}@${entry.round.rev}`)
			.join('|')}:${opts.map((opt) => opt.label).join('|')}`;
		if (key === boardLookupKey) return;
		boardLookupKey = key;
		boardOptions = {};
		if (candidates.length === 0) {
			void designs.load(hostId, projectId);
			return;
		}
		void (async () => {
			for (const { design, round } of candidates) {
				try {
					const boards = await designs.loadBoards(hostId, projectId, design.id, round.rev);
					if (boardLookupKey !== key) return;
					if (boards.length === 0) continue;
					const next: Record<string, BoardOptionInfo> = {};
					let matched = true;
					for (const opt of opts) {
						const board = boards.find(
							(candidate) => candidate.id === opt.label || candidate.name === opt.label
						);
						if (!board) {
							matched = false;
							break;
						}
						next[opt.label] = { designId: design.id, rev: round.rev, boardId: board.id };
					}
					if (matched) {
						boardOptions = next;
						return;
					}
				} catch {
					// Nessuna tavola leggibile: restano le opzioni testuali.
				}
			}
		})();
	});
	const hasBoardOptions = $derived(Object.keys(boardOptions).length > 0);

	function questionState(id: string): QuestionAnswerState {
		if (!askState[id]) {
			askState[id] = { selectedOptions: [], customInput: '', otherSelected: false };
		}
		return askState[id];
	}

	// Scadenza live
	let now = $state(Date.now());
	$effect(() => {
		if (attention.deadline == null) return;
		const timer = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	const remainingSecs = $derived.by(() => {
		if (attention.deadline == null) return null;
		return Math.max(0, Math.floor((attention.deadline - now) / 1000));
	});

	const formattedDeadline = $derived.by(() => {
		if (remainingSecs == null) return null;
		if (remainingSecs === 0) return t('expired');
		const m = Math.floor(remainingSecs / 60);
		const s = remainingSecs % 60;
		return `${m}:${String(s).padStart(2, '0')}`;
	});

	const canQuotaAction = $derived(hostFeatures.includes('quota_actions'));

	const askMeta = $derived.by(() => {
		const parts: string[] = [];
		if (isForm && formCount > 1) {
			parts.push(t('askStepOf', { current: step + 1, total: formCount }));
		} else if (attention.method === 'ask' && questionCount > 1) {
			parts.push(t('askStepOf', { current: currentIndex + 1, total: questionCount }));
			if (currentQuestion?.header) parts.push(currentQuestion.header);
			if (currentQuestion?.multi) parts.push(t('askMultiHint'));
		} else {
			parts.push(t('askPanelAgentAsks'));
			if (currentQuestion?.header) parts.push(currentQuestion.header);
			if (currentQuestion?.multi) parts.push(t('askMultiHint'));
		}
		if (formattedDeadline) {
			parts.push(
				remainingSecs === 0 ? t('expired') : t('expiresIn', { time: formattedDeadline })
			);
		}
		return parts.join(' · ');
	});

	const panelTitle = $derived.by(() => {
		if (isForm) return attention.form?.title || attention.title || t('askFormTitle');
		if (attention.method === 'ask') {
			return currentQuestion?.question || attention.title || t('attentionFallbackTitle');
		}
		return attention.title || attention.message || t('attentionFallbackTitle');
	});
	const collapsedTitle = $derived.by(() => {
		if (isForm) return attention.form?.title || attention.title || t('askFormTitle');
		if (attention.method === 'ask') {
			return attention.title || currentQuestion?.header || t('attentionFallbackTitle');
		}
		return attention.title || attention.message || t('attentionFallbackTitle');
	});
	const panelDetail = $derived(
		!isForm && attention.method !== 'ask' && attention.message && attention.message !== attention.title
			? attention.message
			: null
	);

	function expandPanel(): void {
		collapsed = false;
		later = false;
		askMenuOpen = false;
	}

	function collapsePanel(): void {
		collapsed = true;
		askMenuOpen = false;
	}

	function deferPanel(): void {
		collapsed = true;
		later = true;
		askMenuOpen = false;
	}

	function selectOption(label: string): void {
		const q = currentQuestion;
		if (!q) return;
		const s = questionState(q.id);
		s.visited = true;
		s.otherSelected = false;
		s.customInput = '';
		s.selectedOptions = toggleOptionSelection(s.selectedOptions, label, q.multi);
	}

	function toggleOther(): void {
		const q = currentQuestion;
		if (!q) return;
		const s = questionState(q.id);
		s.visited = true;
		if (q.multi) {
			s.otherSelected = !s.otherSelected;
			if (!s.otherSelected) s.customInput = '';
			return;
		}
		s.selectedOptions = [];
		s.otherSelected = true;
	}

	function nextQuestion(): void {
		if (!currentQuestion || !currentAnswered) return;
		if (!isLastQuestion) {
			step = currentIndex + 1;
			askMenuOpen = false;
			return;
		}
		void handleAskSubmit();
	}

	function previousQuestion(): void {
		if (currentIndex <= 0) return;
		step = currentIndex - 1;
		askMenuOpen = false;
	}

	async function handleAskSubmit(): Promise<boolean> {
		if (!online || !allAnswered || isSubmitting) return false;
		const ok = await runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'respond_ui',
				projectId,
				laneId: attention.laneId,
				requestId: attention.requestId,
				answer: buildAskAnswer(attention.questions, askState)
			})
		);
		if (ok) askMenuOpen = false;
		return ok;
	}

	function handleSelectOption(val: string): void {
		void runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'respond_ui',
				projectId,
				laneId: attention.laneId,
				requestId: attention.requestId,
				answer: { action: 'select', value: val }
			})
		);
	}

	function handleConfirm(confirmed: boolean): void {
		void runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'respond_ui',
				projectId,
				laneId: attention.laneId,
				requestId: attention.requestId,
				answer: { action: 'confirm', confirmed }
			})
		);
	}

	function handleTextInputSubmit(): void {
		void runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'respond_ui',
				projectId,
				laneId: attention.laneId,
				requestId: attention.requestId,
				answer: {
					action: attention.method === 'editor' ? 'editor' : 'input',
					value: textValue
				}
			})
		);
	}

	async function handleCancel(): Promise<void> {
		askMenuOpen = false;
		const ok = await runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'respond_ui',
				projectId,
				laneId: attention.laneId,
				requestId: attention.requestId,
				answer: { action: 'cancel' }
			})
		);
		if (ok) remoteDraftStore.deleteDraft(hostId, projectId, attention.requestId);
	}

	function handleWaitQuota(): void {
		void runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'wait_quota_reset',
				projectId,
				laneId: attention.laneId
			})
		);
	}

	function handleDismissQuota(): void {
		askMenuOpen = false;
		void runCommand(() =>
			connection.sendCommand(hostId, {
				kind: 'dismiss_quota_blocked',
				projectId,
				laneId: attention.laneId
			})
		);
	}


	/**
	 * Risposta scritta nel campo del composer con una domanda aperta (S16).
	 * Restituisce true se il testo e' stato consumato come risposta o come
	 * avanzamento fra le domande; false se lo stato non accetta parole.
	 */
	export async function submitWordAnswer(raw: string): Promise<boolean> {
		const text = raw.trim();
		if (!text || !online || isSubmitting) return false;
		if (attention.quotaBlocked || attention.frameError) return false;

		if (isForm) {
			expandPanel();
			await tick();
			return (await formRef?.answerFromComposer(text)) ?? false;
		}

		if (attention.method === 'ask') {
			if (attention.questions.length === 0) return false;
			const result = applyAskWordAnswer(attention.questions, askState, currentIndex, text);
			askState = result.state;
			if (result.answer) {
				const ok = await runCommand(() =>
					connection.sendCommand(hostId, {
						kind: 'respond_ui',
						projectId,
						laneId: attention.laneId,
						requestId: attention.requestId,
						answer: result.answer as RemoteAnswer
					})
				);
				if (ok) askMenuOpen = false;
				return ok;
			}
			step = result.nextIndex;
			askMenuOpen = false;
			return true;
		}

		if (attention.method === 'input' || attention.method === 'editor') {
			const ok = await runCommand(() =>
				connection.sendCommand(hostId, {
					kind: 'respond_ui',
					projectId,
					laneId: attention.laneId,
					requestId: attention.requestId,
					answer: { action: attention.method as 'input' | 'editor', value: text }
				})
			);
			if (ok) textValue = '';
			return ok;
		}

		if (attention.method === 'select') {
			const match = attention.options.find(
				(option) => option.label.toLowerCase() === text.toLowerCase()
			);
			return await runCommand(() =>
				connection.sendCommand(hostId, {
					kind: 'respond_ui',
					projectId,
					laneId: attention.laneId,
					requestId: attention.requestId,
					answer: { action: 'select', value: match?.label ?? text }
				})
			);
		}

		if (attention.method === 'confirm') {
			const yes = /^(s[iì]|si|yes|y|ok|confermo|conferma|va bene|procedi|vai)$/i.test(text);
			const no = /^(no|n|annulla|cancel|stop|fermati)$/i.test(text);
			if (!yes && !no) return false;
			return await runCommand(() =>
				connection.sendCommand(hostId, {
					kind: 'respond_ui',
					projectId,
					laneId: attention.laneId,
					requestId: attention.requestId,
					answer: { action: 'confirm', confirmed: yes }
				})
			);
		}

		return false;
	}
</script>

<svelte:window
	onclick={() => {
		if (askMenuOpen) askMenuOpen = false;
	}}
/>

<div
	class="ask-panel"
	class:collapsed-panel={collapsed}
	id={`attention-${attention.requestId}`}
	role="region"
	aria-label={t('attentionFallbackTitle')}
	data-testid="attention"
>
	{#if collapsed}
		<button type="button" class="ask-mini" onclick={expandPanel}>
			{#if later}<IconSchedule />{:else}<IconAsk />{/if}
			<span class="ask-mini-title trunc">
				{#if later}{t('askLaterPrefix')} · {/if}{collapsedTitle}
			</span>
			<b>{t('askReply')}</b>
		</button>
	{:else}
		<div class="ask-head">
			<div class="ask-head-text">
				<small>{askMeta}</small>
				<strong>{panelTitle}</strong>
				{#if panelDetail}
					<span class="ask-detail">{panelDetail}</span>
				{/if}
			</div>
			<button
				type="button"
				class="icon-btn"
				aria-label={t('askMoreActions')}
				aria-haspopup="menu"
				aria-expanded={askMenuOpen}
				onclick={(event) => {
					event.stopPropagation();
					askMenuOpen = !askMenuOpen;
				}}
			>
				<IconMore />
			</button>
			<button
				type="button"
				class="icon-btn"
				aria-label={t('askCollapse')}
				onclick={collapsePanel}
			>
				<IconChevronDown />
			</button>
		</div>

		{#if askMenuOpen}
			<div class="ask-pop" role="menu">
				<button type="button" role="menuitem" onclick={deferPanel}>{t('askLater')}</button>
				{#if isForm}
					<button type="button" role="menuitem" disabled={!online || isSubmitting || !!Object.keys(remoteFormDraft?.clarifications ?? {}).length}
						onclick={() => { askMenuOpen = false; void formRef?.handleDelegate(); }}>{m.chat_v2_ask_decide()}</button>
				{/if}
				{#if attention.recentMessages && attention.recentMessages.length > 0}
					<button
						type="button"
						role="menuitem"
						onclick={() => {
							showRecentContext = !showRecentContext;
							askMenuOpen = false;
						}}
					>
						{t('recentContext')} ({attention.recentMessages.length})
					</button>
				{/if}
				{#if attention.quotaBlocked && canQuotaAction}
					<button type="button" role="menuitem" onclick={handleDismissQuota}>
						{t('dismissQuotaBlocked')}
					</button>
				{/if}
				<button
					type="button"
					role="menuitem"
					class="danger"
					disabled={!online || isSubmitting}
					onclick={() => void handleCancel()}
				>
					{t('askCancelQuestion')}
				</button>
			</div>
		{/if}

		<div class="ask-body" class:form-body={isForm && !showRecentContext}>
			{#if showRecentContext && attention.recentMessages && attention.recentMessages.length > 0}
				<div class="messages-stream" aria-label={t('recentContext')}>
					{#each attention.recentMessages as msg, idx (idx)}
						<div class="chat-line role-{msg.role}">
							<span class="role-badge">{msg.role}</span>
							<p class="msg-text">{msg.text}</p>
						</div>
					{/each}
				</div>
			{/if}

			{#if errorMessage}
				<div class="error-line" role="alert">{errorMessage}</div>
			{/if}

			{#if attention.quotaBlocked}
				<div class="quota-blocked-content">
					<p class="ask-detail">
						{attention.quotaBlocked.reason === 'quota_exhausted'
							? t('quotaBlockedTitle')
							: t('providerErrorTitle')}
						{#if attention.quotaBlocked.provider}
							<span class="quota-provider-badge">
								<ProviderLogo provider={attention.quotaBlocked.provider} size={13} />
								<span>({attention.quotaBlocked.provider})</span>
							</span>
						{/if}
					</p>
				</div>
			{:else if attention.frameError}
				<div class="frame-error-box" role="alert">
					<p class="frame-error-title">
						<IconWarning aria-hidden="true" />
						<span>{remoteFrameMessage(attention.frameError)}</span>
					</p>
					<p class="frame-error-hint">{t('remoteFormDesktopOnlyHint')}</p>
				</div>
			{:else if isForm && attention.form && remoteFormDraft}
				<div class="ask-form-wrap">
					{#snippet optionPreview(label: string)}
						{@const info = boardOptions[label]}
						{#if info}
							<DesignThumb {hostId} {projectId} designId={info.designId} rev={info.rev} boardId={info.boardId} width={64} />
						{/if}
					{/snippet}
					{#key attention.form.toolCallId}
						<AskForm
							bind:this={formRef}
							phone
							{optionPreview}
							bind:step
							form={attention.form}
							draft={remoteFormDraft}
							onDraft={handleFormDraft}
							onSubmit={handleRemoteFormSubmit}
							onCancel={handleCancel}
							{supportsImages}
							imageBudget={320_000}
							compact={true}
							mermaid={MermaidDiagram}
						/>
					{/key}
				</div>
			{:else if attention.method === 'select'}
				<div class="ask-options">
					{#each attention.options as opt, optIdx (optIdx)}
						<button
							type="button"
							class="ask-opt"
							disabled={isSubmitting || !online}
							onclick={() => handleSelectOption(opt.label)}
						>
							<span class="ask-mark" aria-hidden="true"><IconCheck /></span>
							<span class="ask-opt-body">
								<strong>{opt.label}</strong>
								{#if opt.description}
									<small>{opt.description}</small>
								{/if}
							</span>
						</button>
					{/each}
				</div>
			{:else if attention.method === 'input' || attention.method === 'editor'}
				<div class="text-input-form">
					<textarea
						class="ask-field text-area"
						rows={attention.method === 'editor' ? 5 : 2}
						placeholder={attention.placeholder || ''}
						bind:value={textValue}
						disabled={isSubmitting || !online}
					></textarea>
				</div>
			{:else if attention.method === 'ask'}
				{#if currentQuestion}
					{@const q = currentQuestion}
					{@const s = currentState}
					<div class="ask-options">
						{#if hasBoardOptions}
							<div class="ask-grid">
								{#each q.options as opt, optIdx (optIdx)}
									{@const isSelected = s.selectedOptions.includes(opt.label)}
									{@const isRecommended = q.recommended === optIdx}
									{@const info = boardOptions[opt.label]}
									<div class="ask-cell">
										<button
											type="button"
											class="ask-choice"
											role={q.multi ? 'checkbox' : 'radio'}
											aria-checked={isSelected}
											disabled={isSubmitting}
											onclick={() => selectOption(opt.label)}
										>
											{#if info}
												<DesignThumb
													hostId={hostId}
													{projectId}
													designId={info.designId}
													rev={info.rev}
													boardId={info.boardId}
													width={q.options.length > 3 ? 56 : 78}
												/>
											{/if}
											<span class="ask-choice-mark">
												<span class="ask-mark" class:square={q.multi} aria-hidden="true">
													<IconCheck />
												</span>
												<span class="ask-choice-label">{opt.label}</span>
											</span>
											{#if isRecommended}
												<span class="ask-rec">{t('recommendedBadge')}</span>
											{/if}
										</button>
										{#if info}
											<button
												type="button"
												class="ask-zoom"
												aria-label={t('artifactOpen')}
												onclick={() =>
													designs.openBoard(hostId, projectId, info.designId, info.rev, info.boardId)}
											>
												<IconZoomIn />
											</button>
										{/if}
									</div>
								{/each}
							</div>
						{:else}
							{#each q.options as opt, optIdx (optIdx)}
								{@const isSelected = s.selectedOptions.includes(opt.label)}
								{@const isRecommended = q.recommended === optIdx}
								<button
									type="button"
									class="ask-opt"
									role={q.multi ? 'checkbox' : 'radio'}
									aria-checked={isSelected}
									disabled={isSubmitting}
									onclick={() => selectOption(opt.label)}
								>
									<span class="ask-mark" class:square={q.multi} aria-hidden="true">
										<IconCheck />
									</span>
									<span class="ask-opt-body">
										<strong>{opt.label}</strong>
										{#if isRecommended}
											<span class="ask-rec">{t('recommendedBadge')}</span>
										{/if}
										{#if opt.description}
											<small>{opt.description}</small>
										{/if}
									</span>
								</button>
							{/each}
						{/if}

						<button
							type="button"
							class="ask-opt"
							role={q.multi ? 'checkbox' : 'radio'}
							aria-checked={Boolean(s.otherSelected)}
							disabled={isSubmitting}
							onclick={toggleOther}
						>
							<span class="ask-mark" class:square={q.multi} aria-hidden="true">
								<IconCheck />
							</span>
							<span class="ask-opt-body">
								<strong>{t('otherOption')}</strong>
							</span>
						</button>
						{#if s.otherSelected}
							<input
								type="text"
								class="ask-field other-input"
								placeholder={t('askOtherPlaceholder')}
								aria-label={t('askOtherPlaceholder')}
								value={s.customInput ?? ''}
								oninput={(event) => {
									questionState(q.id).customInput = event.currentTarget.value;
								}}
								disabled={isSubmitting}
							/>
						{/if}
					</div>
				{/if}
			{/if}
		</div>

		{#if !attention.frameError && !isForm}
			<div class="ask-foot">
				{#if attention.quotaBlocked}
					{#if canQuotaAction}
						<div class="ask-nav">
							<button
								type="button"
								class="ask-primary"
								disabled={isSubmitting || !online}
								onclick={handleWaitQuota}
							>
								{t('waitQuotaReset')}
							</button>
						</div>
					{/if}
				{:else if attention.method === 'confirm'}
					<div class="ask-nav">
						<button
							type="button"
							class="ask-secondary"
							disabled={isSubmitting || !online}
							onclick={() => handleConfirm(false)}
						>
							{t('no')}
						</button>
						<button
							type="button"
							class="ask-primary"
							disabled={isSubmitting || !online}
							onclick={() => handleConfirm(true)}
						>
							{t('yes')}
						</button>
					</div>
				{:else if attention.method === 'input' || attention.method === 'editor'}
					<div class="ask-nav">
						<button
							type="button"
							class="ask-primary"
							disabled={isSubmitting || !online || !textValue.trim()}
							onclick={handleTextInputSubmit}
						>
							{isSubmitting ? t('running') : t('send')}
						</button>
					</div>
				{:else if attention.method === 'select'}
					{#if !online}
						<p>{t('askWordsOffline', { machine: hostName })}</p>
					{/if}
				{:else if attention.method === 'ask'}
					<p>
						{online
							? t('askWordsHint')
							: t('askWordsOffline', { machine: hostName })}
					</p>
					<div class="ask-nav">
						{#if currentIndex > 0}
							<button
								type="button"
								class="ask-back"
								aria-label={t('askBack')}
								onclick={previousQuestion}
							>
								<IconChevronLeft />
							</button>
						{/if}
						{#if isLastQuestion}
							<button
								type="button"
								class="ask-primary"
								disabled={isSubmitting || !online || !allAnswered}
								onclick={() => void handleAskSubmit()}
							>
								{isSubmitting ? t('running') : t('askSendAnswer')}
							</button>
						{:else}
							<button
								type="button"
								class="ask-primary"
								disabled={isSubmitting || !online || !currentAnswered}
								onclick={nextQuestion}
							>
								{t('askNext')}
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</div>

<style>
	.ask-panel {
		position: relative;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		flex: none;
		display: flex;
		flex-direction: column;
		max-height: min(440px, 55dvh);
		margin-bottom: 4px;
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-bottom: 0;
		border-radius: var(--radius-2xl) var(--radius-2xl) 0 0;
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
	}

	.ask-mini {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 52px;
		padding: 4px 16px;
		border: 0;
		border-radius: inherit;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
		--icon-size: 18px;
	}

	.ask-mini > :global(svg) {
		flex: none;
		color: var(--warn);
	}

	.ask-mini-title {
		flex: 1;
		min-width: 0;
		font-size: 14px;
		font-weight: 600;
	}

	.ask-mini b {
		flex: none;
		color: var(--brand-ink);
		font-size: 14px;
		font-weight: 600;
	}

	.ask-head {
		flex: none;
		display: flex;
		align-items: flex-start;
		gap: 2px;
		padding: 8px 4px 4px 16px;
		min-width: 0;
	}

	.ask-head-text {
		flex: 1;
		min-width: 0;
		padding-top: 4px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.ask-head-text small {
		display: block;
		font-size: 12.5px;
		color: var(--warn);
		overflow-wrap: anywhere;
	}

	.ask-head-text strong {
		display: block;
		font-size: 16px;
		font-weight: 600;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.ask-detail {
		display: block;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.icon-btn {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 20px;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:focus-visible,
	.ask-mini:focus-visible,
	.ask-opt:focus-visible,
	.ask-choice:focus-visible,
	.ask-zoom:focus-visible,
	.ask-primary:focus-visible,
	.ask-secondary:focus-visible,
	.ask-back:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.ask-pop {
		position: absolute;
		top: 48px;
		right: 48px;
		z-index: 7;
		min-width: 200px;
		max-width: calc(100% - 24px);
		padding: 4px 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		box-shadow: var(--shadow-overlay);
		display: flex;
		flex-direction: column;
	}

	.ask-pop button {
		display: block;
		width: 100%;
		min-height: 44px;
		padding: 0 16px;
		border: 0;
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: 14px;
		text-align: left;
		cursor: pointer;
	}

	.ask-pop button:hover {
		background: var(--bg-hover);
	}

	.ask-pop button.danger {
		color: var(--danger);
	}

	.ask-pop button:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.ask-body {
		flex: 0 1 auto;
		min-height: 0;
		min-width: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 4px 12px;
	}

	.ask-options {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.ask-opt {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		width: 100%;
		min-height: 48px;
		padding: 11px 4px;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.ask-opt:first-child {
		border-top: 0;
	}

	.ask-opt[aria-checked='true'] strong {
		font-weight: 600;
	}

	.ask-opt:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.ask-mark {
		display: grid;
		place-items: center;
		flex: none;
		width: 20px;
		height: 20px;
		margin-top: 1px;
		border: 1.5px solid var(--line-strong);
		border-radius: 50%;
		color: var(--bg-sunken);
		--icon-size: 13px;
	}

	.ask-mark.square {
		border-radius: var(--radius-md);
	}

	.ask-opt[aria-checked='true'] .ask-mark {
		border-color: var(--brand-ink);
		background: var(--brand-ink);
	}

	.ask-mark :global(svg) {
		visibility: hidden;
	}

	.ask-opt[aria-checked='true'] .ask-mark :global(svg) {
		visibility: visible;
	}

	.ask-grid {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 8px;
		padding: 2px 0 6px;
		min-width: 0;
	}

	.ask-cell {
		position: relative;
		flex: 1 1 70px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
	}

	.ask-choice {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-start;
		gap: 6px;
		width: 100%;
		min-width: 0;
		padding: 4px 0;
		border: 0;
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: 12px;
		line-height: 1.3;
		text-align: center;
		cursor: pointer;
	}

	.ask-choice:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.ask-choice[aria-checked='true'] {
		color: var(--ink);
		font-weight: 600;
	}

	.ask-choice :global(.design-thumb) {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		pointer-events: none;
	}

	.ask-choice[aria-checked='true'] :global(.design-thumb) {
		border-color: var(--brand-ink);
		box-shadow: 0 0 0 2px var(--brand-ink);
	}

	.ask-choice[aria-checked='true'] .ask-mark {
		border-color: var(--brand-ink);
		background: var(--brand-ink);
	}

	.ask-choice[aria-checked='true'] .ask-mark :global(svg) {
		visibility: visible;
	}

	.ask-choice-mark {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		min-width: 0;
		max-width: 100%;
	}

	.ask-choice-label {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.ask-zoom {
		position: absolute;
		top: 0;
		right: 0;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: 50%;
		background: var(--bg-overlay);
		color: var(--ink);
		cursor: pointer;
		--icon-size: 18px;
	}

	.ask-zoom :global(svg) {
		width: 18px;
		height: 18px;
	}

	.ask-opt-body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.ask-opt-body strong {
		font-size: 14.5px;
		font-weight: 500;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.ask-opt-body small {
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.ask-rec {
		width: fit-content;
		font-size: 12px;
		color: var(--brand-ink);
	}

	.ask-field {
		width: 100%;
		max-width: 100%;
		min-height: 44px;
		padding: 10px 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font: inherit;
		box-sizing: border-box;
	}

	.ask-field::placeholder {
		color: var(--ink-faint);
		opacity: 1;
	}

	.other-input {
		margin: 6px 0 4px;
	}

	.text-area {
		resize: none;
		display: block;
		font: 16px/1.45 var(--font-ui);
	}

	.text-input-form {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.ask-foot {
		flex: none;
		padding: 6px 12px 8px;
		min-width: 0;
	}

	.ask-foot p {
		margin: 0 4px 6px;
		font-size: 12.5px;
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.ask-nav {
		display: flex;
		gap: 8px;
		min-width: 0;
	}

	.ask-primary,
	.ask-secondary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 16px;
		border-radius: var(--radius-md);
		font: inherit;
		font-size: 15px;
		font-weight: 600;
		cursor: pointer;
	}

	.ask-primary {
		flex: 1;
		border: 0;
		background: var(--brand-ink);
		color: var(--bg-sunken);
	}

	.ask-secondary {
		flex: 1;
		border: 1px solid var(--line-strong);
		background: transparent;
		color: var(--ink);
	}

	.ask-primary:disabled,
	.ask-secondary:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.ask-back {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 20px;
	}

	.error-line {
		padding: 4px 4px 6px;
		color: var(--danger);
		font-size: 12.5px;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.frame-error-box {
		padding: var(--space-3);
		border-radius: var(--radius-lg);
		background: color-mix(in srgb, var(--warn) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.frame-error-title {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		font-size: var(--text-base);
		font-weight: 500;
		color: var(--ink);
		line-height: 1.4;
		margin: 0;
	}

	.frame-error-hint {
		font-size: var(--text-sm);
		color: var(--ink-muted);
		line-height: 1.4;
		margin: 0;
	}

	.ask-body.form-body {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.ask-form-wrap {
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.quota-blocked-content {
		padding: 4px;
	}

	.quota-provider-badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		vertical-align: middle;
	}

	.messages-stream {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 4px 0 8px;
		padding: 8px 10px;
		background: var(--bg-sunken);
		border-radius: var(--radius-md);
		border: 1px solid var(--line);
		max-height: 180px;
		overflow-y: auto;
	}

	.chat-line {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.role-badge {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.msg-text {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink);
		line-height: 1.4;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@media (max-width: 320px) {
		.ask-head {
			padding-left: 12px;
		}

		.ask-body {
			padding: 4px 8px;
		}

		.ask-foot {
			padding: 6px 8px 8px;
		}
	}
</style>
