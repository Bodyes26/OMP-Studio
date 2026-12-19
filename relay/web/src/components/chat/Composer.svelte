<!--
  Composer.svelte — Campo di scrittura della chat, pensato per il telefono (Gate R48, R-REM-06).

  A riposo occupa una riga sola («+», campo, un solo tasto d'azione): sopra
  resta tutto lo spazio per leggere. Il tasto e' Stop finche' l'agente lavora
  e il campo e' vuoto, Invio appena si scrive (R-REM-29). Mentre scrivi
  compare la riga degli strumenti con i chip ruolo e modello condivisi
  (`ConfigChips`), la scelta «In coda | Reindirizza» e lo stato del turno con
  i subagenti (R-REM-32, R-REM-33). Il «+» o la pressione lunga su Invio
  salvano il testo come lavoro in coda senza inviarlo (R-REM-36).
-->
<script lang="ts">
	import type { RemoteComposerCatalog, RemoteSlashCommand } from '../../../../src/protocol.ts';
	import type { RemoteAttachmentTransport } from '../../chat/remoteAttachments.svelte.ts';
	import { t } from '../../i18n.ts';
	import { IconArrowUp, IconChevronRight, IconStop } from '../../icons.ts';
	import {
		commandSuggestions,
		suggestKeyAction,
		type CommandSuggestionItem
	} from '../../chat/suggest.ts';
	import {
		createRemoteAttachmentManager,
		type RemoteComposerAttachment
	} from '../../chat/remoteAttachments.svelte.ts';
	import SuggestTray from './SuggestTray.svelte';
	import ComposerAttachments from './ComposerAttachments.svelte';
	import ComposerAddMenu from './ComposerAddMenu.svelte';
	import ConfigChips from '../work/ConfigChips.svelte';
	import { workSheet } from '../../work.svelte.ts';
	import ComposerEditor from '#lib/agent/components/ComposerEditor.svelte';
	import { createCommandBadgeElement, segmentsToWireText, type ComposerTrigger } from '#lib/agent/composerDoc.ts';
	import { composerDraftStore } from '../../remoteDrafts.svelte.ts';

	let {
		isWorking = false,
		disabled = false,
		disabledReason = null,
		canSessionControl = true,
		hasLaneConfig = false,
		role = 'default',
		modelLabel = null,
		modelId = null,
		provider = null,
		thinkingLevel = 'off',
		catalog = null,
		hostId = '',
		projectId = '',
		laneId = null,
		connection = null,
		statusText = null,
		subagentCount = 0,
		canSaveTask = false,
		onOpenSteps,
		onNotice,
		onOpenImage,
		onSend,
		onStop,
		onSetRole,
		onSetModel,
		onSetThinking
	}: {
		isWorking?: boolean;
		disabled?: boolean;
		disabledReason?: string | null;
		canSessionControl?: boolean;
		hasLaneConfig?: boolean;
		role?: string | null;
		modelLabel?: string | null;
		modelId?: string | null;
		provider?: string | null;
		thinkingLevel?: string | null;
		catalog?: RemoteComposerCatalog | null;
		hostId?: string;
		projectId?: string;
		laneId?: string | null;
		connection?: RemoteAttachmentTransport | null;
		/** Cosa sta facendo l'agente, mostrato solo mentre si scrive (R-REM-33). */
		statusText?: string | null;
		/** Subagenti al lavoro: «N subagenti ›» apre i passaggi. */
		subagentCount?: number;
		/** La macchina accetta lavori in coda: abilita «Salva come lavoro». */
		canSaveTask?: boolean;
		onOpenSteps?: () => void;
		onNotice?: (variant: 'info' | 'warning' | 'error', message: string) => void;
		onOpenImage?: (url: string, mimeType?: string) => void;
		onSend: (text: string, whileBusy: 'steer' | 'follow_up', attachments?: RemoteComposerAttachment[]) => Promise<void>;
		onStop: () => Promise<void>;
		onSetRole?: (roleId: string) => Promise<void>;
		onSetModel?: (provider: string, modelId: string) => Promise<void>;
		onSetThinking?: (level: string) => Promise<void>;
	} = $props();

	let inputText = $state('');
	// Mentre l'agente lavora il messaggio parte a fine turno: reindirizzare
	// interrompe il lavoro, quindi va scelto apposta (R-REM-06).
	let whileBusy = $state<'steer' | 'follow_up'>('follow_up');
	let isSending = $state(false);
	let isStopping = $state(false);
	let hasFocus = $state(false);
	let editorRef = $state<ReturnType<typeof ComposerEditor> | null>(null);
	const submitWithModifier = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
	let isDragOver = $state(false);

	const attachmentMgr = createRemoteAttachmentManager({
		getHostId: () => hostId,
		getProjectId: () => projectId,
		getLaneId: () => laneId,
		getConnection: () => connection,
		onNotice: (variant, message) => onNotice?.(variant, message)
	});

	let slashToken = $state<ComposerTrigger | null>(null);
	let suggestIndex = $state(0);
	// Composizione IME in corso: il testo non e' ancora confermato, quindi non
	// va spedito ne' conservato come bozza in questa forma.
	let isComposing = $state(false);
	let draftRestored = false;

	// Il composer viene smontato cambiando progetto o ramo: al ritorno la bozza
	// salvata rientra nell'editor (senza rubare il fuoco, che aprirebbe la
	// tastiera virtuale). La macchina fa parte della chiave: le copie dello
	// stesso progetto hanno corsie distinte.
	$effect(() => {
		const editor = editorRef;
		if (!editor || draftRestored) return;
		draftRestored = true;
		const saved = composerDraftStore.getDraft(hostId, projectId, laneId);
		if (!saved || saved.length === 0 || !editor.getIsBlank()) return;
		editor.setSegments(saved);
	});

	const currentRole = $derived(role || 'default');
	const canSendWhileBusy = $derived(isWorking && canSessionControl);
	const hasContent = $derived(inputText.trim().length > 0 || attachmentMgr.hasAttachments);
	// Un solo tasto d'azione: Stop mentre l'agente lavora e il campo e' vuoto,
	// Invio appena c'e' qualcosa da mandare (R-REM-29).
	const showStop = $derived(canSendWhileBusy && !hasContent);
	// Un lavoro in coda porta testo e immagini; gli altri file restano alla chat.
	const canSaveAsTask = $derived(
		canSaveTask &&
		!disabled &&
		inputText.trim().length > 0 &&
		attachmentMgr.attachments.every((a) => a.kind === 'image' && a.status !== 'error')
	);

	// La riga degli strumenti serve solo mentre si compone: a riposo lascia lo
	// spazio alla conversazione.
	const toolsOpen = $derived(!disabled && (hasFocus || hasContent));

	const placeholder = $derived.by(() => {
		if (disabled) return disabledReason ?? t('composerDisabled');
		if (isWorking) return whileBusy === 'follow_up' ? t('composerPlaceholderQueued') : t('composerPlaceholderSteer');
		return t('chatInputPlaceholder');
	});

	const availableCommands = $derived<RemoteSlashCommand[]>(catalog?.commands ?? []);

	const suggestions = $derived.by(() => {
		if (!slashToken) return [];
		return commandSuggestions(availableCommands, slashToken.query);
	});

	const showSuggestions = $derived(slashToken !== null);

	function handleSelectSuggestion(item: CommandSuggestionItem): void {
		if (!slashToken || !editorRef) return;
		editorRef.replaceTrigger(createCommandBadgeElement(item.command.name), slashToken);
		slashToken = null;
		editorRef.focus();
	}

	const canSubmit = $derived(
		!disabled &&
		!isSending &&
		!attachmentMgr.isStaging &&
		attachmentMgr.attachments.every((attachment) => attachment.status === 'ready') &&
		canSessionControl &&
		(inputText.trim().length > 0 || attachmentMgr.hasAttachments)
	);

	async function handleSubmit(): Promise<void> {
		// Invio durante la composizione IME conferma il carattere, non il messaggio.
		if (isComposing) return;
		const text = inputText.trim();
		const currentAttachments = [...attachmentMgr.attachments];
		if (!canSubmit) return;

		isSending = true;
		try {
			await onSend(text, whileBusy, currentAttachments);
			inputText = '';
			slashToken = null;
			composerDraftStore.deleteDraft(hostId, projectId, laneId);
			attachmentMgr.clear();
			editorRef?.clear();
		} catch (error) {
			onNotice?.('error', error instanceof Error ? error.message : String(error));
		} finally {
			isSending = false;
		}
	}

	/**
	 * «Salva come lavoro» (R-REM-36): il pannello chiede il progetto; il composer
	 * si svuota solo a salvataggio riuscito e torna com'era con «Annulla».
	 */
	function saveAsTask(): void {
		if (!editorRef) return;
		if (!canSaveAsTask) {
			if (attachmentMgr.attachments.some((a) => a.kind !== 'image')) {
				onNotice?.('warning', t('saveAsTaskImagesOnly'));
			}
			return;
		}
		const segments = editorRef.getSegments();
		const attachments = [...attachmentMgr.attachments];
		// Il pannello sale dal fondo: la tastiera si chiude prima di coprirlo.
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		workSheet.openQuickSave({
			hostId,
			projectId,
			prompt: inputText.trim(),
			role: currentRole,
			modelSelector: provider && modelId ? `${provider}/${modelId}` : null,
			modelLabel,
			thinking: thinkingLevel,
			images: attachments.flatMap((a) =>
				a.base64 ? [{ name: a.name, base64: a.base64, mimeType: a.mimeType || 'image/jpeg' }] : []
			),
			onSaved: () => {
				inputText = '';
				slashToken = null;
				composerDraftStore.deleteDraft(hostId, projectId, laneId);
				attachmentMgr.clear();
				editorRef?.clear();
			},
			onUndone: () => {
				if (!editorRef?.getIsBlank()) return;
				editorRef.setSegments(segments);
				attachmentMgr.restore(attachments);
				handleInput();
			}
		});
	}

	// Pressione lunga su Invio: scorciatoia di «Salva come lavoro». Il tocco
	// breve resta l'invio; dopo la pressione lunga il clic che segue non invia.
	const LONG_PRESS_MS = 450;
	const holdHintId = $props.id();
	let pressTimer: ReturnType<typeof setTimeout> | undefined;
	let longPressed = false;

	function startPress(event: PointerEvent): void {
		longPressed = false;
		if (!canSaveAsTask || event.button > 0) return;
		clearTimeout(pressTimer);
		pressTimer = setTimeout(() => {
			longPressed = true;
			saveAsTask();
		}, LONG_PRESS_MS);
	}

	function endPress(): void {
		clearTimeout(pressTimer);
	}

	function handleSendClick(): void {
		if (longPressed) {
			longPressed = false;
			return;
		}
		void handleSubmit();
	}

	async function handleStop(): Promise<void> {
		if (isStopping || disabled || !canSessionControl) return;
		isStopping = true;
		try {
			await onStop();
		} finally {
			isStopping = false;
		}
	}

	function isSkillName(name: string): boolean {
		return availableCommands.some((command) => command.name === name && command.kind === 'skill');
	}

	function handleInput(): void {
		if (!editorRef) {
			inputText = '';
			return;
		}
		// Una sola lettura del DOM per battuta: serve sia al pulsante sia alla bozza.
		const segments = editorRef.getSegments();
		inputText = segmentsToWireText(segments, isSkillName);
		// A composizione conclusa si conserva il testo confermato, mai il
		// candidato che l'IME sta ancora mostrando.
		if (!isComposing) composerDraftStore.setDraft(hostId, projectId, laneId, segments);
	}

	function handleCompositionEnd(): void {
		isComposing = false;
		handleInput();
	}

	function handleKeydown(e: KeyboardEvent): boolean {
		if (showSuggestions && suggestions.length > 0) {
			const action = suggestKeyAction(e, suggestions.length, suggestIndex);
			if (action) {
				if (action.kind === 'move') {
					suggestIndex = action.index;
				} else if (action.kind === 'pick') {
					handleSelectSuggestion(suggestions[suggestIndex]);
				} else if (action.kind === 'dismiss') {
					slashToken = null;
				}
				return true;
			}
		}
		return false;
	}

	function handleDragOver(e: DragEvent): void {
		if (disabled || !canSessionControl || isSending) return;
		if (e.dataTransfer?.types?.includes('Files')) {
			e.preventDefault();
			isDragOver = true;
		}
	}

	function handleDragLeave(e: DragEvent): void {
		e.preventDefault();
		isDragOver = false;
	}

	function handleDrop(e: DragEvent): void {
		e.preventDefault();
		isDragOver = false;
		if (disabled || !canSessionControl || isSending) return;
		if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
			void attachmentMgr.addFiles(e.dataTransfer.files);
		}
	}

	function handleFocusOut(e: FocusEvent): void {
		const shell = e.currentTarget as HTMLElement;
		const next = e.relatedTarget as Node | null;
		// I popover dei chip vivono nel top layer ma restano nel sottoalbero del
		// composer: il fuoco che ci entra non deve richiudere la riga strumenti.
		if (next && shell.contains(next)) return;
		hasFocus = false;
	}
</script>

<div class="composer-root" class:tools-open={toolsOpen}>
	{#if showSuggestions}
		<SuggestTray
			items={suggestions}
			selectedIndex={suggestIndex}
			onSelect={handleSelectSuggestion}
			onHover={(idx) => (suggestIndex = idx)}
		/>
	{/if}

	<div
		class="composer-shell"
		class:disabled
		class:drag-over={isDragOver}
		ondragover={handleDragOver}
		ondragleave={handleDragLeave}
		ondrop={handleDrop}
		onfocusin={() => (hasFocus = true)}
		onfocusout={handleFocusOut}
		oncompositionstart={() => (isComposing = true)}
		oncompositionend={handleCompositionEnd}
		role="region"
		aria-label={t('composerRegion')}
	>
		{#if attachmentMgr.hasAttachments}
			<ComposerAttachments
				attachments={attachmentMgr.attachments}
				onRemove={(id) => attachmentMgr.removeAttachment(id)}
				{onOpenImage}
			/>
		{/if}

		<div class="field-row">
			<ComposerAddMenu
				disabled={disabled || !canSessionControl || isSending}
				canSaveAsTask={canSaveAsTask}
				onFiles={(files) => void attachmentMgr.addFiles(files)}
				onSaveAsTask={canSaveTask ? saveAsTask : undefined}
			/>

			<div class="editor-wrap">
				<ComposerEditor
					bind:this={editorRef}
					disabled={disabled || !canSessionControl || isSending}
					{placeholder}
					ariaLabel={placeholder}
					{submitWithModifier}
					triggers={['/']}
					onSend={() => void handleSubmit()}
					onFilesPaste={(files) => { if (!disabled && canSessionControl && !isSending) void attachmentMgr.addFiles(files); }}
					onInput={handleInput}
					onTriggerChange={(trigger) => { slashToken = trigger; suggestIndex = 0; }}
					onKeydownFilter={handleKeydown}
				/>
			</div>

			<!-- Un tasto alla volta: lo scambio entra con la curva di Studio. -->
			{#if showStop}
				<button
					type="button"
					class="round-btn stop-btn"
					disabled={isStopping || disabled}
					onclick={handleStop}
					aria-label={t('stopButton')}
					data-testid="composer-stop"
				>
					<IconStop />
				</button>
			{:else}
				<button
					type="button"
					class="round-btn send-btn"
					disabled={!canSubmit}
					onclick={handleSendClick}
					onpointerdown={startPress}
					onpointerup={endPress}
					onpointerleave={endPress}
					onpointercancel={endPress}
					oncontextmenu={(event) => event.preventDefault()}
					aria-label={t('send')}
					aria-describedby={canSaveAsTask ? holdHintId : undefined}
					data-testid="composer-send"
				>
					<IconArrowUp />
				</button>
			{/if}
			<span id={holdHintId} class="sr-only">{t('saveAsTaskHoldHint')}</span>
		</div>

		{#if toolsOpen && (hasLaneConfig || canSendWhileBusy)}
			<div class="tools-row" class:working={canSendWhileBusy}>
				{#if hasLaneConfig}
					<ConfigChips
						layout="inline"
						{catalog}
						role={currentRole}
						{provider}
						{modelId}
						{modelLabel}
						thinking={thinkingLevel}
						disabled={isWorking}
						onRole={(roleId) => void onSetRole?.(roleId)}
						onModel={(p, id) => void onSetModel?.(p, id)}
						onThinking={(level) => void onSetThinking?.(level)}
					/>
				{/if}

				{#if canSendWhileBusy}
					<div class="seg" role="radiogroup" aria-label={t('composerWhileBusy')}>
						<button
							type="button"
							role="radio"
							aria-checked={whileBusy === 'follow_up'}
							class:on={whileBusy === 'follow_up'}
							onclick={() => (whileBusy = 'follow_up')}
						>
							{t('composerQueue')}
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={whileBusy === 'steer'}
							class:on={whileBusy === 'steer'}
							onclick={() => (whileBusy = 'steer')}
						>
							{t('composerSteer')}
						</button>
					</div>

					<!-- Stato del turno solo mentre si scrive: a riposo resta nel transcript (R-REM-33). -->
					<div class="live-row" role="status">
						<span class="live-dot" aria-hidden="true"></span>
						<span class="live-text">{statusText || t('chatToolsWorking')}</span>
						{#if subagentCount > 0 && onOpenSteps}
							<button type="button" class="live-link" onclick={onOpenSteps} data-testid="composer-subagents">
								{subagentCount === 1
									? t('composerSubagentsOne')
									: t('composerSubagentsMany', { count: subagentCount })}
								<IconChevronRight />
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.composer-root {
		position: relative;
		width: 100%;
		display: flex;
		flex-direction: column;
		min-width: 0;
		container-type: inline-size;
		container-name: composer;
		--action-size: 44px;
		--field-inset: 4px;
		--field-border: 1px;
		--focus-ring: 0 0 0 2px color-mix(in oklab, var(--brand) 9%, transparent);
	}

	/* Superficie, bordo, raggio da conversazione (16 px) e ombra d'aggancio
	   arrivano da `.composer-shell` di Studio; a fuoco anche l'anello del tema. */
	.composer-shell {
		display: flex;
		flex-direction: column;
	}

	.composer-shell:focus-within {
		box-shadow: var(--shadow-dock), var(--focus-ring);
	}

	.composer-shell.drag-over {
		border-color: var(--brand-ink);
		box-shadow: inset 0 0 0 2px color-mix(in oklch, var(--brand) 25%, transparent);
	}

	.composer-shell.disabled {
		opacity: 0.75;
		background: var(--bg-sunken);
	}

	/* Riga a riposo: 44 px di tasti + 4 px di margine = 54 px con il bordo
	   (R-REM-06 chiede al massimo 64). */
	.field-row {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		padding: var(--field-inset);
		min-width: 0;
	}

	@media (max-width: 600px) {
		/* La pillola ha lo stesso centro dei tasti alle estremita'. Strumenti
		   e allegati non ne allungano la sagoma quando entrano. */
		.composer-shell,
		.composer-shell:focus-within,
		.composer-shell.drag-over,
		.composer-shell.disabled {
			border: 0;
			background: transparent;
			box-shadow: none;
		}

		.field-row {
			border: var(--field-border) solid var(--line);
			border-radius: calc(var(--action-size) / 2 + var(--field-inset) + var(--field-border));
			background: var(--bg-raised);
			box-shadow: var(--shadow-dock);
		}

		.composer-shell:focus-within .field-row {
			border-color: var(--line-strong);
			box-shadow: var(--shadow-dock), var(--focus-ring);
		}

		.composer-shell.drag-over .field-row {
			border-color: var(--brand-ink);
		}

		.composer-shell.disabled .field-row {
			background: var(--bg-sunken);
		}

		.composer-shell .tools-row {
			padding: 4px 4px 0;
		}
	}

	.editor-wrap {
		flex: 1;
		min-width: 0;
		align-self: center;
		/* Il campo cresce con il testo fino a un tetto, poi scorre: la chat resta leggibile. */
		max-height: max(var(--action-size), calc(var(--app-height, 100dvh) * 0.3));
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	.editor-wrap :global(.composer-editor) {
		padding: 10px 4px;
		min-height: 0;
	}

	/* Invio e Stop: i cerchi di Studio alla misura del dito. Invio e' neutro
	   (testo su inchiostro), Stop e' l'unico rosso della superficie. */
	.round-btn {
		width: var(--action-size);
		height: var(--action-size);
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		border-radius: var(--radius-full);
		cursor: pointer;
		-webkit-touch-callout: none;
		user-select: none;
		--icon-size: 18px;
		transition:
			opacity var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out),
			scale var(--dur-fast) var(--ease-out);
		/* Lo scambio Stop/Invio entra dal lato «from», come ogni ingresso di Studio. */
		animation: action-swap var(--dur-menu) var(--ease-reveal) backwards;
	}

	@keyframes action-swap {
		from {
			opacity: 0;
			scale: 0.82;
			filter: blur(2px);
		}
	}

	.send-btn {
		background: var(--ink);
		color: var(--bg-base);
	}

	.send-btn:hover:not(:disabled) {
		background: color-mix(in oklab, var(--ink) 88%, var(--bg-base));
	}

	.stop-btn {
		background: var(--danger);
		color: var(--on-danger);
		--icon-size: 16px;
	}

	.round-btn:active:not(:disabled) {
		scale: 0.94;
		transition-duration: 60ms;
	}

	.round-btn:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}

	.round-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	/* Strumenti mentre si scrive: chip a sinistra, modalita' d'invio a destra,
	   stato del turno sotto. Sotto i 420 px la modalita' va su una riga sua
	   (R-REM-32), cosi' a 320 px nulla esce dallo schermo. */
	.tools-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas:
			'chips seg'
			'live live';
		align-items: center;
		gap: 4px 8px;
		padding: 0 6px 6px;
		min-width: 0;
		animation: tools-in var(--dur-row) var(--ease-reveal) backwards;
	}

	.tools-row:not(.working) {
		grid-template-areas: 'chips chips';
	}

	@keyframes tools-in {
		from {
			opacity: 0;
			translate: 0 3px;
			filter: blur(4px);
		}
	}

	.tools-row :global(.config-chips) {
		grid-area: chips;
	}

	@container composer (max-width: 419px) {
		.tools-row {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'chips'
				'seg'
				'live';
		}

		.tools-row:not(.working) {
			grid-template-areas: 'chips';
		}

		.seg {
			justify-self: stretch;
		}

		.seg button {
			flex: 1;
		}
	}

	/* Segmented di Studio: gruppo sul pozzo, voce attiva in --bg-active. */
	.seg {
		grid-area: seg;
		display: flex;
		min-width: 0;
		padding: 2px;
		gap: 2px;
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
	}

	.seg button {
		min-height: 40px;
		padding: 0 12px;
		border: none;
		border-radius: calc(var(--radius-md) - 2px);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.seg button:hover:not(.on) {
		color: var(--ink);
	}

	.seg button.on {
		background: var(--bg-active);
		color: var(--ink);
		font-weight: 560;
	}

	.seg button:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	/* Etichetta di stato del turno (CMP-070 sul telefono): distinta dai tasti,
	   troncata, con il richiamo ai subagenti a destra. */
	.live-row {
		grid-area: live;
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		min-height: 36px;
		padding: 0 2px 0 6px;
		border-top: 1px solid var(--line);
		font-size: var(--text-trace);
		color: var(--ink-muted);
	}

	.live-dot {
		width: 6px;
		height: 6px;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--brand-ink);
		animation: state-pulse var(--dur-pulse, 1800ms) ease-in-out infinite;
	}

	.live-text {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.live-link {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		flex-shrink: 0;
		min-height: 44px;
		margin: -4px 0;
		padding: 0 6px 0 10px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-weight: 560;
		cursor: pointer;
		--icon-size: 14px;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.live-link:hover {
		background: var(--bg-hover);
	}

	.live-link:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.round-btn,
		.tools-row,
		.live-dot {
			animation: none;
		}
		.round-btn {
			transition: none;
		}
	}
</style>
