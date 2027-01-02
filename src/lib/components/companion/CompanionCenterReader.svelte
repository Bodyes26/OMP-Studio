<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { m } from '#lib/paraglide/messages.js';
	import { lexMarkdown } from '#lib/agent/markdown.ts';
	import { trayFold } from '#lib/agent/motion.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import StatusMark, { type StatusMarkType } from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		IconArrowDown,
		IconArrowLeft,
		IconArrowRight,
		IconAttach,
		IconCheck,
		IconChevronDown,
		IconCircleAlert,
		IconClose
	} from '#lib/icons.ts';
	import ComposerEditor from '#lib/agent/components/ComposerEditor.svelte';
	import SuggestPanel, { type SuggestionItem } from '#lib/agent/components/SuggestPanel.svelte';
	import { createCommandBadgeElement, createFileBadgeElement, type ComposerSegment, type ComposerTrigger } from '#lib/agent/composerDoc.ts';
	import { resolvePastedTokens } from '#lib/companion/pasteTokens.ts';
	import { computeCaretAnchorLeft } from '#lib/agent/fileMention.ts';
	import { referenceSuggestions } from '#lib/agent/referencePalette.ts';
	import ComposerCollection from '#lib/agent/components/ComposerCollection.svelte';
	import SuggestionChips from '#lib/agent/components/SuggestionChips.svelte';
	import { composerChord } from '#lib/agent/composerShortcuts.ts';
	import { composeSuggestionChips, visibleSuggestions, type SuggestionChipItem } from '#lib/stores/promptSuggestions.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import { SUGGEST_WIDTH, commandSuggestions, suggestKeyAction } from '#lib/agent/suggestItems.ts';
	import { STUDIO_SLASH_COMMANDS, mergeCommands } from '#lib/agent/commands.ts';
	import { commandUses } from '#lib/usage/commandUses.ts';
	import { refreshCommandUses } from '#lib/usage/loadCommandUses.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { directiveDisplayName } from '#lib/stores/taskDirectives.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import { companionStore, type AttentionRequest } from '#lib/stores/companion.svelte.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import { markConversationStateRead, type ConversationViewState } from '#lib/companion/companionPresentation.ts';
	import type { CompanionAskHandlers } from './companionAsk';
	import { askKey } from './companionAsk';
	import CompanionAskBody from './CompanionAskBody.svelte';
	import CompanionMarkdown from './CompanionMarkdown.svelte';
	let {
		project,
		hue,
		viewMode,
		convState,
		attention = null,
		agentState,
		queuedCount = 0,
		previousProjectName = null,
		ask,
		onFocusProject,
		onToggleExpanded,
		onDraftChange,
		onSendReply,
		onReplyFiles,
		onOpenImage,
		onReload,
		onReturnToPrevious,
		onCloseCard
	}: {
		project: Project;
		hue: number;
		viewMode: 'answer' | 'question';
		convState: ConversationViewState;
		attention?: AttentionRequest | null;
		agentState: Project['lane']['agentState'];
		queuedCount?: number;
		previousProjectName?: string | null;
		ask: CompanionAskHandlers;
		onFocusProject: (projectId: string) => void;
		onToggleExpanded: () => void;
		onDraftChange: (text: string, segments: ComposerSegment[]) => void;
		onSendReply: () => void;
		onReplyFiles: (files: FileList | File[]) => Promise<(string | number)[]>;
		onOpenImage: (src: string) => void;
		onReload: () => void;
		onReturnToPrevious: () => void;
		onCloseCard: () => void;
	} = $props();

	let replyFileEl = $state<HTMLInputElement | null>(null);
	let replyEditor = $state<ComposerEditor | null>(null);
	let collection = $state<ComposerCollection>();
	let replyShellEl = $state<HTMLDivElement | null>(null);
	let currentTrigger = $state<ComposerTrigger | null>(null);
	let suggestItems = $state<SuggestionItem[]>([]);
	let suggestIndex = $state(0);

	const knownDirectives = $derived(settingsStore.taskDirectives.filter((d) => !d.hidden));
	const replyCommands = $derived.by(() => {
		const laneCmds =
			convState.snapshot?.availableCommands ??
			companionStore.projectRuntimes.find(
				(r) => r.projectId.toLowerCase() === project.id.toLowerCase()
			)?.availableCommands ??
			[];
		return mergeCommands(STUDIO_SLASH_COMMANDS, laneCmds);
	});

	function prepareReplyPaste(text: string): ComposerSegment[] | null {
		const resolved = resolvePastedTokens(
			text,
			{
				projects: [],
				directives: knownDirectives.map((d) => ({
					id: d.id,
					name: directiveDisplayName(d),
					tag: d.tag
				})),
				roles: [],
				models: [],
				commands: replyCommands
			},
			{ triggers: ['@', '/'], liftDirectives: false }
		);
		return resolved.changed ? resolved.segments : null;
	}

	$effect(() => void refreshCommandUses());

	$effect(() => {
		const trigger = currentTrigger;
		suggestIndex = 0;
		if (!trigger) {
			suggestItems = [];
			return;
		}
		const query = trigger.query.toLowerCase();
		if (trigger.kind === '/') {
			void refreshCommandUses();
			const cmdSuggests = commandSuggestions(replyCommands, trigger.query, commandUses);

			const directiveSuggests: SuggestionItem[] = knownDirectives
				.filter(
					(d) =>
						!query ||
						directiveDisplayName(d).toLowerCase().includes(query) ||
						(d.tag ?? '').toLowerCase().includes(query)
				)
				.map((d) => ({
					kind: 'directive' as const,
					value: (d.tag ?? directiveDisplayName(d)).replace(/^\//, ''),
					label: directiveDisplayName(d),
					hint: d.tag
				}));

			suggestItems = [...cmdSuggests, ...directiveSuggests];
		} else if (trigger.kind === '@' && project.canonicalProjectPath) {
			const projectPath = project.canonicalProjectPath;
			suggestItems = [];
			const sessionId = convState.snapshot?.sessionId ?? null;
			void referenceSuggestions(
				{
					projectKey: project.id,
					cwd: project.lane.laneId === convState.laneId ? project.lane.workspacePath ?? projectPath : projectPath,
					laneId: convState.laneId,
					machineId: project.machineId ?? LOCAL_MACHINE,
					sessionId,
					sessionKey: '',
					entries: convState.snapshot?.entries ?? []
				},
				trigger.query,
				convState.attachments
			).then((items) => {
				if (currentTrigger === trigger) suggestItems = items;
			}).catch(() => {
				if (currentTrigger === trigger) suggestItems = [];
			});
		} else {
			suggestItems = [];
		}
	});

	const suggestAnchor = $derived.by(() => {
		if (!currentTrigger || !replyShellEl) return { left: 0, top: 0 };
		const rect = replyShellEl.getBoundingClientRect();
		return {
			left: computeCaretAnchorLeft(currentTrigger.caretRect, rect, SUGGEST_WIDTH),
			top: currentTrigger.caretRect.top - rect.top + 24 + 6
		};
	});

	function publishDraft() {
		if (!replyEditor) return;
		onDraftChange(replyEditor.getWireText(), replyEditor.getSegments());
	}

	async function addReplyFiles(files: FileList | File[]) {
		const conversation = `${convState.projectId}::${convState.laneId}`;
		const ids = await onReplyFiles(files);
		// Cambiando conversazione durante l'attesa il badge non va nella bozza
		// di un'altra: l'immagine resta nella raccolta della sua.
		for (const id of ids) {
			if (`${convState.projectId}::${convState.laneId}` !== conversation) return;
			await collection?.insert(replyEditor, id);
		}
	}

	function pickSuggestion(item: SuggestionItem) {
		if (!currentTrigger || !replyEditor) return;
		if (item.kind === 'reference') {
			const attached = item.category === 'attachment'
				? convState.attachments.find((a) => String(a.id) === item.id)
				: undefined;
			replyEditor.replaceTrigger(null, currentTrigger);
			if (attached) replyEditor.insertAttachment(attached.id, { forceInline: true });
			else replyEditor.insertReference(item.label, item.wire);
			currentTrigger = null;
			publishDraft();
			return;
		}
		let badge: HTMLElement;
		if (item.kind === 'file') {
			badge = createFileBadgeElement(item.item.path);
		} else if (item.kind === 'cmd') {
			badge = createCommandBadgeElement(item.command.name);
		} else if (item.kind === 'directive') {
			badge = createCommandBadgeElement(item.value);
		} else {
			return;
		}
		replyEditor.replaceTrigger(badge, currentTrigger);
		currentTrigger = null;
		publishDraft();
	}

	// La bozza vive nella conversazione, non nel DOM dell'editor. Cambiando
	// progetto o stanza il campo va riempito con il testo salvato: senza, la
	// bozza restava invisibile e l'invio spediva un testo che non si vedeva.
	// I badge si ricostruiscono dai token, cosi' `@file` e `/comando` restano
	// riconoscibili come quando sono stati scritti.
	let hydratedEditor: ComposerEditor | null = null;
	let hydratedKey = '';
	$effect(() => {
		const instance = replyEditor;
		// La sessione entra nella chiave: quando la corsia cambia chat la bozza
		// segue la nuova sessione, non resta appesa a quella archiviata.
		const key = `${convState.projectId}::${convState.laneId}::${convState.snapshot?.sessionId ?? ''}`;
		if (!instance) {
			hydratedEditor = null;
			return;
		}
		if (instance === hydratedEditor && key === hydratedKey) return;
		hydratedEditor = instance;
		hydratedKey = key;
		currentTrigger = null;
		untrack(() => {
			collection?.reset();
			const draft = convState.draft;
			if (!draft) {
				instance.clear();
				return;
			}
			// I segmenti salvati conservano i badge delle immagini.
			const segments = convState.draftSegments.length
				? $state.snapshot(convState.draftSegments)
				: prepareReplyPaste(draft);
			if (segments) instance.setSegments(segments);
			else instance.setPlainText(draft);
		});
	});

	// Dopo l'invio la conversazione azzera la bozza: il campo deve seguire.
	$effect(() => {
		if (!convState.draft && replyEditor && replyEditor.getWireText()) {
			replyEditor.clear();
		}
	});

	const name = $derived(project.name?.trim() || project.label?.trim() || project.id);
	let isComposerVisible = $state(false);
	let composerObserver: IntersectionObserver | null = null;

	$effect(() => {
		const el = replyShellEl;
		if (!el) {
			isComposerVisible = false;
			return;
		}
		composerObserver?.disconnect();
		composerObserver = new IntersectionObserver(
			(entries) => {
				const entry = entries[0];
				if (entry) {
					isComposerVisible = entry.isIntersecting;
				}
			},
			{ threshold: 0.1 }
		);
		composerObserver.observe(el);

		return () => {
			composerObserver?.disconnect();
			composerObserver = null;
		};
	});

	function handleAcknowledge() {
		if (viewMode === 'question' || Boolean(attention)) {
			return;
		}
		const msg = convState.snapshot?.message;
		const shownMessageId = msg?.id ?? null;
		const shownSessionId = convState.snapshot?.sessionId ?? null;
		if (shownMessageId && shownSessionId) {
			markConversationStateRead(convState, shownMessageId);
			// Solo la risposta mostrata: una arrivata nel frattempo resta da leggere.
			const latest = runtime?.latestAssistant;
			if (latest?.completionId && latest.sessionId === shownSessionId && latest.messageId === shownMessageId) {
				void companionStore.markAnswerRead(shownSessionId, latest.completionId);
			}
		}
		onCloseCard();
	}

	const isWorking = $derived(agentState === 'working');
	const isAsking = $derived(viewMode === 'question' && Boolean(attention));
	const runtime = $derived(
		companionStore.projectRuntimes.find(
			(r) => r.projectId.toLowerCase() === project.id.toLowerCase()
		)
	);
	const activeModelLabel = $derived(
		runtime?.modelLabel || runtime?.modelId || attention?.modelName || null
	);
	const activeProvider = $derived(runtime?.provider || null);

	const agentStatus = $derived.by<{ mark: StatusMarkType; label: string }>(() => {
		switch (agentState) {
			case 'attention':
				return { mark: 'attention', label: m.ui_companionview_chiede_risposta_de18() };
			case 'working':
				return { mark: 'running', label: m.companion_state_working() };
			case 'finished':
				return { mark: 'completed', label: m.companion_state_done() };
			case 'idle':
				return { mark: 'pending', label: m.companion_state_idle() };
			default:
				return { mark: 'pending', label: m.companion_state_unknown() };
		}
	});

	const answerTokens = $derived.by(() => {
		const text = convState.snapshot?.message?.text;
		return text ? lexMarkdown(text) : [];
	});

	// Gli stessi suggerimenti che la chat mostra sopra il composer (CPN-007):
	// riempiono la risposta, non la inviano.
	const suggestionChips = $derived.by<SuggestionChipItem[]>(() => {
		const { snapshot } = convState;
		if (isWorking || !snapshot?.message || !snapshot.canSend || convState.isSending) return [];
		if (convState.draft.trim() || convState.attachments.length > 0) return [];
		if (!settingsStore.suggestions.enabled) return [];
		// Generati su un'altra sessione o su una risposta successiva: non valgono qui.
		const latest = runtime?.latestAssistant;
		const current = latest?.sessionId === snapshot.sessionId && latest.messageId === snapshot.message.id;
		return composeSuggestionChips(
			visibleSuggestions(settingsStore.promptSuggestions),
			current ? runtime?.suggestions ?? [] : [],
			settingsStore.suggestions.maxDynamic
		);
	});

	function applySuggestion(prompt: string) {
		if (!replyEditor) return;
		replyEditor.setPlainText(prompt);
		publishDraft();
		replyEditor.focusEnd();
	}

	function handleSuggestionKey(e: KeyboardEvent) {
		if (e.defaultPrevented || viewMode !== 'answer' || !convState.expanded || composerChord(e, IS_MAC) !== 'letter') return;
		const digit = /^(?:Digit|Numpad)([1-6])$/.exec(e.code)?.[1];
		const chip = digit ? suggestionChips[Number(digit) - 1] : undefined;
		if (!chip) return;
		e.preventDefault();
		applySuggestion(chip.prompt);
	}

	const canSendReply = $derived.by(() => {
		if (convState.isSending || convState.isLoading || convState.loadError) return false;
		return Boolean((convState.draft.trim() || convState.attachments.length > 0) && convState.snapshot?.sessionId && convState.snapshot.canSend);
	});

	export function focusReply() {
		if (!convState.expanded) {
			onToggleExpanded();
		}
		void tick().then(() => {
			if (replyShellEl) {
				// Lo scorrimento animato e' movimento: con la preferenza ridotta
				// si arriva subito al campo, senza scivolamento.
				replyShellEl.scrollIntoView({
					behavior: motionReduced() ? 'auto' : 'smooth',
					block: 'nearest'
				});
			}
			if (replyEditor) {
				replyEditor.focusEnd();
			}
		});
	}

	// Con la palette aperta frecce, Invio/Tab ed Esc appartengono a lei, come nel
	// composer della chat: senza, Tab sposta il fuoco sul pulsante d'invio e Invio
	// spedisce il messaggio invece di scegliere il suggerimento.
	function handleReplyKeydown(e: KeyboardEvent): boolean {
		if (!currentTrigger) return false;
		if (e.key === 'Escape') {
			e.preventDefault();
			replyEditor?.dismissCurrentTrigger(currentTrigger);
			currentTrigger = null;
			return true;
		}
		const action = suggestKeyAction(e, suggestItems.length, suggestIndex);
		if (action?.kind === 'move') suggestIndex = action.index;
		else if (action?.kind === 'pick') {
			const target = suggestItems[suggestIndex];
			if (target) pickSuggestion(target);
		}
		return action !== null;
	}
</script>

<svelte:window onkeydown={handleSuggestionKey} />

{#snippet cardHeader(question: boolean)}
	<header class="card-top">
		<div class="card-row-name">
			<div class="identity-wrap">
				<button
					type="button"
					class="card-identity"
					onclick={() => onFocusProject(project.id)}
					title={m.companion_card_open_title({ project: name })}
				>
					{#if question}
						<span class="p-dot" style="background: var(--warn)"></span>
					{:else}
						<span class="p-dot lit" class:is-working={isWorking}></span>
					{/if}
					<span class="p-name">{name}</span>
					{#if project.label && project.label !== name}
						<span class="p-sigla-badge">{project.label}</span>
					{/if}
				</button>
			</div>
			<Tooltip text={m.companion_card_close_title()} placement="top">
				<button
					type="button"
					class="composer-icon-btn close-card-btn"
					aria-label={m.companion_card_close_title()}
					onclick={onCloseCard}
				>
					<IconClose />
				</button>
			</Tooltip>
		</div>
		<div class="card-row-meta">
			{#if activeModelLabel}
				<span class="p-model">
					<ProviderLogo provider={activeProvider || activeModelLabel} size={11} />
					<span>{activeModelLabel}</span>
				</span>
			{/if}
			{#if queuedCount > 0}
				<span class="p-queue-count">{queuedCount}</span>
			{/if}
			<span class="p-state">
				{#if question}
					<StatusMark status="attention" />
					<span>{m.ui_companionview_chiede_risposta_de18()}</span>
				{:else}
					<StatusMark status={agentStatus.mark} />
					{agentStatus.label}
				{/if}
			</span>
		</div>
	</header>
{/snippet}

<div class="priority-main">
	<p class="focus-section-label">
		{#if viewMode === 'question'}
			{name}
		{:else if isWorking}
			{m.companion_label_open_conversation()}
		{:else if convState.expanded}
			{m.companion_label_ready_answer()}
		{:else}
			{m.companion_label_reduced_answer()}
		{/if}
	</p>

	{#if isAsking && attention}
		<article
			class="project-card question-card focus-card"
			style="--proj-hue: {hue}"
			data-project-id={project.id}
			transition:trayFold
		>
			{@render cardHeader(true)}

			<CompanionAskBody
				req={attention}
				customReplyOpen={ask.customReplies[askKey(attention.projectId, attention.laneId)]}
				onCustomReplyToggle={ask.onCustomReplyToggle}
				onReplyDraftChange={ask.onReplyDraftChange}
				onQuickReplySelect={ask.onQuickReplySelect}
				onQuickReplyConfirm={ask.onQuickReplyConfirm}
				onQuickReplyCancel={ask.onQuickReplyCancel}
				onQuickReplyText={ask.onQuickReplyText}
				onResolveQuotaBlocked={ask.onResolveQuotaBlocked}
				onDismissQuotaBlocked={ask.onDismissQuotaBlocked}
				onWaitQuotaReset={ask.onWaitQuotaReset}
				draft={ask.draftFor(attention)}
				wantsText={ask.wantsText}
				onFormSubmit={ask.onFormSubmit}
				onFormDraft={ask.onFormDraft}
				getFormDraft={ask.getFormDraft}
				{onOpenImage}
			/>

			{#if previousProjectName}
				<div class="question-return">
					<button
						type="button"
						class="ui-button ui-button-ghost"
						onclick={onReturnToPrevious}
					>
						<IconArrowLeft />
						<span>{m.companion_rail_return_to({ project: previousProjectName })}</span>
					</button>
				</div>
			{/if}
		</article>
	{:else if viewMode === 'question'}
		<!-- Domanda non più presente: si chiude automaticamente -->
	{:else}
		<article
			class="project-card focus-card"
			style="--proj-hue: {hue}"
			data-project-id={project.id}
			transition:trayFold
		>
			{@render cardHeader(false)}

			<div class="card-body">
				<div class="reading-trigger">
					<button
						type="button"
						class="ui-button ui-button-ghost"
						onclick={onToggleExpanded}
						aria-expanded={convState.expanded}
					>
						<span>
							{convState.expanded ? m.companion_reduce_answer() : m.companion_read_full_answer()}
						</span>
						<span class="expand-icon" class:rotated={!convState.expanded}>
							<IconChevronDown />
						</span>
					</button>
					<button
						type="button"
						class="ui-button ui-button-ghost ack-btn"
						onclick={handleAcknowledge}
						title={m.companion_acknowledge()}
						aria-label={m.companion_acknowledge()}
					>
						<IconCheck />
						<span>OK</span>
					</button>
				</div>

				{#if convState.expanded}
					<div class="inline-answer">
						<div class="full-answer bubble-text" data-answer>
							{#if convState.isLoading}
								<p role="status">{m.companion_conversation_loading()}</p>
							{/if}
							{#if convState.loadError}
								<div class="reply-error" role="alert">
									<span>{convState.loadError}</span>
									<button type="button" class="ui-button ui-button-ghost" onclick={onReload}>{m.companion_conversation_reload()}</button>
								</div>
							{/if}
							{#if convState.snapshot?.message?.text}
								<CompanionMarkdown tokens={answerTokens} />
							{:else if !convState.isLoading && !convState.loadError}
								<p class="companion-empty-session">{convState.snapshot?.sessionId
									? m.companion_no_messages()
									: m.companion_no_active_session()}</p>
							{/if}
						</div>

						<section class="followup" aria-label={m.companion_reply_agent()}>
							{#if convState.lastSent}
								<div class="reply-sent">
									<IconCheck />
									<span>{m.companion_sent_notice({ text: convState.lastSent })}</span>
								</div>
							{/if}

							{#if convState.sendError}
								<div class="reply-error">
									<IconCircleAlert />
									<span>{convState.sendError}</span>
									<button type="button" class="ui-button ui-button-ghost" onclick={onReload}>{m.companion_conversation_reload()}</button>
								</div>
							{/if}

							{#if convState.snapshot?.canSend === false}
								<p class="companion-empty-session">
									{convState.snapshot.sendBlockReason || m.companion_reason_blocked_default()}
									<button type="button" class="ui-button ui-button-ghost" onclick={onReload}>{m.companion_conversation_reload()}</button>
								</p>
							{/if}

							{#if suggestionChips.length > 0}
								<div class="reply-suggestions" transition:trayFold>
									<SuggestionChips chips={suggestionChips} onSelect={applySuggestion} />
								</div>
							{/if}

							<div class="composer-area">
								{#if currentTrigger && suggestItems.length > 0}
									<SuggestPanel
										kind={currentTrigger.kind}
										query={currentTrigger.query}
										items={suggestItems}
										selectedIndex={suggestIndex}
										left={suggestAnchor.left}
										bottom={0}
										top={suggestAnchor.top}
										onPick={pickSuggestion}
										onHover={(index) => (suggestIndex = index)}
									/>
								{/if}

								<div
									class="composer-shell"
									role="presentation"
									bind:this={replyShellEl}
									onpointerdown={(e) => {
										const target = e.target as HTMLElement | null;
										if (target?.closest('button, input, select, textarea, a, .chat-badge, .suggest-panel, [role="button"], [contenteditable="true"]')) return;
										// Il default del puntatore sullo spazio vuoto toglierebbe il fuoco appena dato.
										e.preventDefault();
										replyEditor?.focusEnd();
									}}
								>
									<ComposerCollection
										bind:this={collection}
										bind:attachments={() => convState.attachments, (next) => (convState.attachments = next)}
										segments={convState.draftSegments}
										getComposerText={() => replyEditor?.getWireText() ?? ''}
										onMention={(text) => replyEditor?.insertPlainText(text)}
										onInsert={(id) => replyEditor?.insertAttachment(id, { forceInline: true })}
										onError={(reason) => (convState.sendError = reason)}
									/>
									<div class="composer-editor-wrapper">
										<ComposerEditor
											bind:this={replyEditor}
											attachments={convState.attachments}
											onAttachmentClick={(id, anchor) => collection?.open(id, anchor)}
											onMissingImage={() => replyFileEl?.click()}
											placeholder={m.companion_reply_placeholder()}
											ariaLabel={m.companion_reply_agent()}
											disabled={!convState.snapshot?.sessionId}
											triggers={['@', '/']}
											onTriggerChange={(t) => (currentTrigger = t)}
											onKeydownFilter={handleReplyKeydown}
											onPreparePaste={prepareReplyPaste}
											onFilesPaste={(files) => void addReplyFiles(files)}
											onInput={publishDraft}
											onSend={() => {
												if (canSendReply) onSendReply();
											}}
										/>
									</div>
									<div class="composer-toolbar">
										<Tooltip text={m.companion_reply_attach()} placement="top">
											<button
												type="button"
												class="composer-icon-btn"
												aria-label={m.companion_reply_attach()}
												disabled={!convState.snapshot?.sessionId}
												onclick={() => replyFileEl?.click()}
											>
												<IconAttach />
											</button>
										</Tooltip>
										<input
											bind:this={replyFileEl}
											type="file"
											accept="image/*"
											multiple
											hidden
											onchange={(event) => {
												if (event.currentTarget.files?.length) void addReplyFiles(Array.from(event.currentTarget.files));
												event.currentTarget.value = '';
											}}
										/>
										<Tooltip
											text={convState.snapshot?.canSend === false
												? convState.snapshot.sendBlockReason || m.companion_reason_blocked_default()
												: m.companion_send_message()}
											placement="top"
										>
											<button
												type="button"
												class="composer-send-btn send-message-btn"
												disabled={!canSendReply}
												onclick={onSendReply}
												aria-label={m.companion_send_message()}
											>
												<IconArrowRight />
											</button>
										</Tooltip>
									</div>
								</div>
							</div>
						</section>
					</div>
				{:else}
					<p class="card-reduced-notice">{m.companion_reduced_notice()}</p>
				{/if}
				{#if convState.expanded && !isComposerVisible}
					<div
						class="floating-reply-pill-wrap"
						transition:fade={{ duration: motionReduced() ? 0 : 150 }}
					>
						<button
							type="button"
							class="floating-reply-btn"
							onclick={focusReply}
							aria-label={m.companion_reply_action()}
						>
							<IconArrowDown />
							<span>{m.companion_reply_action()}</span>
						</button>
					</div>
				{/if}
			</div>
		</article>
	{/if}
</div>

<style>
	.expand-icon {
		display: inline-flex;
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.expand-icon.rotated {
		transform: rotate(-90deg);
	}

	.composer-area {
		position: relative;
	}

	:global(.followup .composer-shell) {
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		padding: var(--space-2);
	}

	:global(.followup .composer-editor) {
		font-size: var(--text-body) !important;
		line-height: 1.45;
		min-height: 48px;
	}

	.composer-toolbar {
		display: flex;
		justify-content: flex-end;
		align-items: center;
		margin-top: var(--space-2);
	}

	.send-message-btn {
		margin-left: auto;
	}

	.companion-empty-session {
		margin: var(--space-4) 0;
		font-size: var(--text-label);
		color: var(--ink-muted);
		font-style: italic;
	}
	.p-sigla-badge {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-muted);
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		padding: 1px 4px;
		letter-spacing: 0.04em;
		margin-left: var(--space-1);
		align-self: center;
	}

	.ack-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		font-weight: 500;
	}

	.floating-reply-pill-wrap {
		position: sticky;
		bottom: var(--space-4);
		align-self: flex-end;
		z-index: 25;
		pointer-events: none;
		display: flex;
		justify-content: flex-end;
		align-items: flex-end;
		min-height: 32px;
		margin-top: -36px;
		padding-right: var(--space-4);
	}

	.floating-reply-btn {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: 32px;
		padding: 0 var(--space-3);
		border-radius: var(--radius-full);
		background: var(--bg-surface);
		color: var(--ink);
		border: 1px solid var(--line-strong);
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16), 0 1px 3px rgba(0, 0, 0, 0.08);
		font-size: var(--text-label);
		font-weight: 500;
		cursor: pointer;
		backdrop-filter: blur(8px);
		transition:
			background var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out),
			transform var(--dur-fast) var(--ease-out);
	}

	.floating-reply-btn:hover {
		background: var(--bg-hover);
		border-color: var(--brand);
		box-shadow: 0 6px 16px rgba(0, 0, 0, 0.22);
		transform: translateY(-1px);
	}

	.floating-reply-btn:active {
		transform: translateY(1px);
	}

	:global(.followup .composer-shell) {
		cursor: text;
	}
</style>
