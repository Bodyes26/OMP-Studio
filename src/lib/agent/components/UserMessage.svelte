<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Messaggio dell'utente nel transcript (Gate R32 - C08).
	// Allineato a destra, bolla --bg-raised con raggio 16px (in basso a destra 6px),
	// max-width 80%, tipografia 15px / 24px.
	// Badge cliccabili per immagini, @file e /comando,
	// citazioni compatte espandibili, riferimenti di selezione dell'editor e
	// cassetto snippet per i contesti storici.
	import { agentUiHooks } from '../ui-context';
	import { lexMarkdownInlineWithMentions, type Token } from '../markdown';
	import type { UserEntry } from '../session.svelte';
	import MarkdownInline from './MarkdownInline.svelte';
	import ReferencePill from './ReferencePill.svelte';
	import { splitMessageAndEditorContext, type ParsedEditorSelection } from '#lib/editor/editorContext.ts';
	import { parseUserMessageParts } from '../userMessageFormat';
	import { imageRefs } from '../userImages.ts';
	import { baseName } from '../tools/types';
	import { IconChevronDown, IconClose, IconCopy, IconEditRetry, IconFile, IconFork, IconMore, IconPhone } from '#lib/icons.ts';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { isRemoteOrigin } from '#lib/agent/origin.ts';

	// `planBadge`: messaggio mandato in modalita' Piano (badge «Piano» come nel prototipo).
	let { entry, planBadge = false, planBadgeText = null }: { entry: UserEntry; planBadge?: boolean; planBadgeText?: string | null } = $props();

	const hooks = agentUiHooks();
	const isNonStandardAttribution = $derived(
		Boolean(entry.attribution && entry.attribution !== 'user')
	);
	const attributionLabel = $derived(
		isNonStandardAttribution ? entry.attribution : ''
	);

	const parsed = $derived(
		entry.content
			? splitMessageAndEditorContext(entry.content)
			: { userMessage: '', context: null, rawContext: null }
	);

	const displayMessage = $derived(
		parsed.userMessage || (!parsed.context ? entry.content : '')
	);

	const content = $derived.by(() => {
		const photos = entry.images;
		const refs = imageRefs(displayMessage, photos);
		const used = refs.length ? new Set<number>() : null;
		const blocks: Array<
			| { type: 'text'; tokens: Token[] }
			| { type: 'image'; image: number; label: string }
			| { type: 'quote'; text: string }
		> = [];
		function text(value: string) {
			if (value) blocks.push({ type: 'text', tokens: lexMarkdownInlineWithMentions(value) });
		}
		let cursor = 0;
		for (const part of parseUserMessageParts(displayMessage)) {
			if (part.type === 'quote') {
				blocks.push(part);
				continue;
			}
			if (!refs.length) {
				text(part.text);
				continue;
			}
			// Una frase ripetuta nel blocco citato non e' il richiamo del composer.
			let start = displayMessage.indexOf(part.text, cursor);
			while (start >= 0 && start !== 0 && displayMessage[start - 1] !== '\n') {
				start = displayMessage.indexOf(part.text, start + 1);
			}
			if (start < 0) {
				text(part.text);
				continue;
			}
			cursor = start + part.text.length;
			let from = start;
			for (const ref of refs) {
				if (ref.start < from || ref.end > cursor || !photos[ref.image]) continue;
				text(displayMessage.slice(from, ref.start));
				blocks.push({ type: 'image', image: ref.image, label: displayMessage.slice(ref.start, ref.end) });
				used?.add(ref.image);
				from = ref.end;
			}
			text(displayMessage.slice(from, cursor));
		}
		return { blocks, used };
	});

	let expandedQuotes = $state<Record<number, boolean>>({});
	let overflowingQuotes = $state<Record<number, boolean>>({});
	let openSnippetIndex = $state<number | null>(null);

	const references = $derived.by((): ParsedEditorSelection[] => {
		const ctx = parsed.context;
		if (!ctx) return [];
		if (ctx.references && ctx.references.length > 0) return ctx.references;
		return ctx.selection ? [ctx.selection] : [];
	});

	const legacyFiles = $derived.by(() => {
		const ctx = parsed.context;
		if (!ctx) return [];
		const referenced = new Set(references.map((reference) => reference.file));
		const list: string[] = [];
		if (ctx.activeFile && !referenced.has(ctx.activeFile)) {
			list.push(ctx.activeFile);
		}
		for (const file of ctx.openFiles) {
			if (!list.includes(file) && !referenced.has(file)) {
				list.push(file);
			}
		}
		return list;
	});

	const legacySelectionIndex = $derived(
		references.findIndex((reference) => !reference.kind && Boolean(reference.text))
	);
	const legacySelection = $derived(
		legacySelectionIndex >= 0 ? references[legacySelectionIndex] ?? null : null
	);

	function referenceLabel(reference: ParsedEditorSelection): string {
		const file = baseName(reference.file);
		if (reference.startLine != null) {
			const end = reference.endLine ?? reference.startLine;
			return end > reference.startLine
				? m.selection_tag_label_lines({ file, start: reference.startLine, end })
				: m.selection_tag_label_line({ file, line: reference.startLine });
		}
		return file;
	}

	function referenceOpenTitle(reference: ParsedEditorSelection): string {
		const end = reference.endLine ?? reference.startLine;
		const lines = reference.startLine != null
			? end != null && end > reference.startLine
				? `:${reference.startLine}-${end}`
				: `:${reference.startLine}`
			: '';
		return m.user_message_open_file_title({ file: `${reference.file}${lines}` });
	}

	function toggleQuote(index: number) {
		expandedQuotes = { ...expandedQuotes, [index]: !expandedQuotes[index] };
	}

	/**
	 * Misura se la citazione supera le due righe: solo in quel caso mostriamo
	 * il chevron di espansione, che resta visibile anche da aperta per ridurla.
	 */
	function quoteOverflow(node: HTMLElement, open: boolean) {
		const index = Number(node.dataset.quoteIndex);
		let currentOpen = open;
		let frame = 0;
		const measure = () => {
			frame = 0;
			if (currentOpen) return;
			const overflowing = node.scrollHeight > node.clientHeight + 1;
			if (Boolean(overflowingQuotes[index]) !== overflowing) {
				overflowingQuotes = { ...overflowingQuotes, [index]: overflowing };
			}
		};
		const schedule = () => {
			if (frame) return;
			frame = requestAnimationFrame(measure);
		};
		schedule();
		const observer = new ResizeObserver(schedule);
		observer.observe(node);
		return {
			update(nextOpen: boolean) {
				currentOpen = nextOpen;
				schedule();
			},
			destroy() {
				if (frame) cancelAnimationFrame(frame);
				observer.disconnect();
			}
		};
	}

	function handleQuoteKeydown(event: KeyboardEvent, index: number) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			toggleQuote(index);
		}
	}

	// Menu del messaggio: diramazioni (se la chat le offre) e copia del testo.
	// Le voci di ramo restano visibili anche quando non possono partire, con il
	// motivo nel suggerimento: sparire a meta' turno sarebbe piu' confuso. Il
	// suggerimento (title) spiega cosa fa la voce; `detail` e' per valori brevi.
	const branch = hooks.branch;
	const canBranch = $derived(branch ? branch.canBranch() : false);

	function menuItems(): ContextMenuEntry[] {
		const items: ContextMenuEntry[] = [];
		if (branch) {
			const blocked = canBranch ? null : branch.blockedReason();
			items.push(
				{
					kind: 'item',
					label: m.branch_action_fork_here(),
					icon: IconFork,
					disabled: !canBranch,
					hint: blocked ?? m.branch_action_fork_here_hint(),
					run: () => branch.fromUserMessage(entry.id, 'fork')
				},
				{
					kind: 'item',
					label: m.branch_action_edit_retry(),
					icon: IconEditRetry,
					disabled: !canBranch,
					hint: blocked ?? m.branch_action_edit_retry_hint(),
					run: () => branch.fromUserMessage(entry.id, 'edit')
				},
				{ kind: 'separator' }
			);
		}
		if (hooks.handoffToPhone && (hooks.canHandoffToPhone?.() ?? true)) {
			items.push({
				kind: 'item',
				label: m.phone_handoff_open(),
				icon: IconPhone,
				run: () => hooks.handoffToPhone?.({ id: entry.id, kind: 'user' })
			});
		}
		items.push({
			kind: 'item',
			label: m.branch_action_copy(),
			icon: IconCopy,
			disabled: !displayMessage,
			run: async () => {
				try {
					await navigator.clipboard.writeText(displayMessage);
				} catch {
					// Copia non riuscita: niente da annunciare, il testo resta selezionabile.
				}
			}
		});
		return items;
	}

	function openMenu(event: MouseEvent, invoker?: HTMLElement) {
		contextMenu.open(event, { label: m.branch_message_menu_label(), items: menuItems(), invoker });
	}

	function handleBubbleContextMenu(event: MouseEvent) {
		// Il gestore globale ha gia' aperto «Copia» su una selezione: si rispetta.
		if (contextMenu.isOpen) return;
		event.preventDefault();
		openMenu(event);
	}
</script>

<div class="user-message-container">
	{#if isRemoteOrigin(entry.origin, LOCAL_MACHINE)}
		<div class="entry-origin"><OriginSeal machine={entry.origin} size={11} /></div>
	{/if}
	{#if entry.deliveryState === 'uncertain' || entry.deliveryState === 'rejected'}
		<div class="delivery-state" class:rejected={entry.deliveryState === 'rejected'} role="status">
			{entry.deliveryState === 'rejected' ? m.chat_receipt_badge_rejected() : m.chat_receipt_uncertain()}
		</div>
	{/if}
	{#if entry.held}
		<div class="delivery-state held" role="status">{m.chat_v2_prompt_held_compaction()}</div>
	{/if}
	{#if isNonStandardAttribution}
		<div class="user-attribution">
			<span class="attribution-badge">{attributionLabel}</span>
		</div>
	{/if}

	{#snippet photo(index: number, label: string)}
		{@const img = entry.images[index]}
		<button
			type="button"
			class="chat-badge image-badge"
			aria-label={`${m.user_message_open_image()}: ${label}`}
			title={label}
			onclick={() => hooks.openImage(img.data, img.mimeType)}
		><span class="thumb"><img src={`data:${img.mimeType};base64,${img.data}`} alt="" /></span><span class="chat-badge-name">{label}</span></button>
	{/snippet}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="user-bubble rv-lift" oncontextmenu={handleBubbleContextMenu}>
		{#if displayMessage || planBadge}
			<div class="content">
				{#if planBadge}<span class="plan-badge-inline font-mono">{planBadgeText ?? m.plan_badge()}</span>{/if}
				{#each content.blocks as block, index (index)}
					{#if block.type === 'image'}
						{@render photo(block.image, block.label)}
					{:else if block.type === 'text'}
						<MarkdownInline
							tokens={block.tokens}
							onOpenFile={(path, line) => hooks.openFile(path, line ?? null, 'user')}
							manageSelection={false}
						/>
					{:else}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							class="quote-block"
							class:open={Boolean(expandedQuotes[index])}
							role="button"
							tabindex="0"
							aria-expanded={Boolean(expandedQuotes[index])}
							onclick={() => toggleQuote(index)}
							onkeydown={(event) => handleQuoteKeydown(event, index)}
						>
							<div
								class="quote-text"
								data-quote-index={index}
								use:quoteOverflow={Boolean(expandedQuotes[index])}
							>{block.text}</div>
							{#if overflowingQuotes[index]}
								<span class="quote-toggle-slot" aria-hidden="true">
									<Tooltip
										text={expandedQuotes[index]
											? m.replies_quote_collapse()
											: m.replies_quote_expand()}
									>
										<span class="quote-toggle">
											<IconChevronDown />
										</span>
									</Tooltip>
								</span>
							{/if}
						</div>
					{/if}
				{/each}
			</div>
		{/if}

		{#if (content.used?.size ?? 0) < entry.images.length}
			<div class="remaining-images">
				{#each entry.images as _, i (i)}
					{#if !content.used?.has(i)}
						{@render photo(i, m.task_editor_image_name({ index: i + 1 }))}
					{/if}
				{/each}
			</div>
		{/if}

		{#if parsed.context}
			<div class="editor-context" role="region" aria-label={m.user_message_context_editor_aria()}>
				<div class="context-chips-row">
					<span class="context-tag" title={m.ui_usermessage_file_aperti_nell_editor_inclusi_nel_contesto_75cd()}>
						<svg class="context-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5L9 1.5z" />
							<polyline points="9 1.5 9 5.5 13 5.5" />
						</svg>
						<span class="context-tag-text">{m.user_message_context_editor_label()}</span>
					</span>

					{#each references as reference, refIndex (refIndex)}
						{@const isLegacy = !reference.kind && Boolean(reference.text)}
						<div class="file-chip-wrap selected-file" class:snapshot-file={reference.kind === 'snapshot'}>
							<ReferencePill
								reference={{
									kind: 'file',
									path: reference.file,
									startLine: reference.startLine ?? null,
									endLine: reference.endLine ?? null
								}}
								label={referenceLabel(reference)}
								meta=""
								marker={reference.kind === 'snapshot' ? m.selection_tag_snapshot() : null}
								title={referenceOpenTitle(reference)}
								onOpenFile={(path, line) => hooks.openFile(path, line ?? null, 'user')}
							/>
							{#if isLegacy && refIndex === legacySelectionIndex}
								<button
									type="button"
									class="snippet-toggle-btn"
									class:open={openSnippetIndex === refIndex}
									onclick={() => (openSnippetIndex = openSnippetIndex === refIndex ? null : refIndex)}
									title={openSnippetIndex === refIndex ? m.ui_usermessage_nascondi_codice_selezionato_f3bb() : m.user_message_show_selection()}
									aria-expanded={openSnippetIndex === refIndex}
									aria-label={m.ui_usermessage_mostra_o_nascondi_codice_selezionato_47d2()}
								>
									<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
										<polyline points={openSnippetIndex === refIndex ? '4 10 8 6 12 10' : '4 6 8 10 12 6'} />
									</svg>
									<span>{openSnippetIndex === refIndex ? m.ui_usermessage_nascondi_82ca() : m.l10n_agentcmp_user_code_toggle()}</span>
								</button>
							{/if}
						</div>
					{/each}

					{#each legacyFiles as file (file)}
						{@const isActive = file === parsed.context.activeFile}
						{@const targetLine = isActive && parsed.context.cursor ? parsed.context.cursor.line : null}
						<div class="file-chip-wrap" class:active-file={isActive}>
							<button
								type="button"
								class="file-chip"
								title={m.user_message_open_file_title({ file: `${file}${targetLine ? `:${targetLine}` : ''}` })}
								onclick={() => hooks.openFile(file, targetLine, 'user')}
							>
								<span class="file-glyph"><IconFile aria-hidden="true" /></span>
								<span class="file-name">{baseName(file)}</span>
								{#if isActive && parsed.context.cursor}
									<span class="chip-badge cursor-badge" title={m.user_message_cursor_badge({ line: parsed.context.cursor.line })}>
										:{parsed.context.cursor.line}
									</span>
								{:else if isActive}
									<span class="chip-badge active-badge" title={m.ui_usermessage_file_attivo_nell_editor_7b31()}>
										{m.user_message_active_file_badge()}
									</span>
								{/if}
							</button>
						</div>
					{/each}
				</div>

				{#if legacySelection && openSnippetIndex === legacySelectionIndex}
					<div class="snippet-preview" role="region" aria-label={m.user_message_selection_region()}>
						<div class="snippet-header">
							<span class="snippet-title">
								<code>{legacySelection.file}</code> ({legacySelection.lineRange})
							</span>
							<Tooltip text={m.ui_usermessage_chiudi_visualizzazione_codice_602d()}>
								<button
									type="button"
									class="snippet-close"
									aria-label={m.ui_usermessage_chiudi_visualizzazione_codice_602d()}
									onclick={() => (openSnippetIndex = null)}
								>
									<IconClose aria-hidden="true" />
								</button>
							</Tooltip>
						</div>
						<pre class="snippet-code"><code>{legacySelection.text}</code></pre>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<div class="message-actions">
		<Tooltip text={m.branch_message_menu_aria()} placement="top" offset={4}>
			<button
				type="button"
				class="actions-btn"
				aria-label={m.branch_message_menu_aria()}
				aria-haspopup="menu"
				onclick={(event) => openMenu(event, event.currentTarget as HTMLElement)}
			>
				<IconMore aria-hidden="true" />
			</button>
		</Tooltip>
	</div>
</div>

<style>
	.user-message-container {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		margin-left: auto;
		max-width: 80%;
		gap: var(--space-2);
		min-width: 0;
		position: relative;
	}

	.entry-origin {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		margin-bottom: calc(var(--space-1) * -1);
	}

	.delivery-state {
		font: 500 var(--text-caption)/1.4 var(--font-ui);
		color: var(--warn);
		background: color-mix(in oklch, var(--warn) 12%, transparent);
		border: 1px solid color-mix(in oklch, var(--warn) 30%, var(--line));
		border-radius: var(--radius-full);
		padding: 1px 8px;
	}

	.delivery-state.held {
		color: var(--ink-muted);
		background: none;
		border-color: var(--line);
	}

	.delivery-state.rejected {
		color: var(--danger);
		background: color-mix(in oklch, var(--danger) 12%, transparent);
		border-color: color-mix(in oklch, var(--danger) 30%, var(--line));
	}

	/* Azioni del messaggio: fuori dal flusso, cosi' non aggiungono 24 px sotto
	   la bolla e il distacco dalla risposta resta quello previsto (D085). */
	.message-actions {
		position: absolute;
		top: 100%;
		right: 0;
		display: flex;
		justify-content: flex-end;
		opacity: 0;
		pointer-events: none;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.user-message-container:hover .message-actions,
	.user-message-container:focus-within .message-actions {
		opacity: 1;
		pointer-events: auto;
	}

	/* Senza hover non c'e' un gesto che riveli le azioni: su touch restano
	   visibili, altrimenti sarebbero raggiungibili solo da tastiera. */
	@media (hover: none) {
		.message-actions {
			opacity: 1;
			pointer-events: auto;
		}
	}

	.actions-btn {
		--icon-size: 14px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 20px;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		transition:
			background var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.actions-btn:hover {
		background: var(--bg-hover);
		color: var(--ink-muted);
	}

	.actions-btn:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.user-attribution {
		display: flex;
		align-items: center;
		padding-right: var(--space-2);
	}

	.attribution-badge {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		font-family: var(--font-mono);
	}

	.remaining-images {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		font-size: var(--text-chat);
	}

	.image-badge {
		cursor: pointer;
		user-select: text;
	}

	/* Anche con vertical-align: middle il badge deve stare nei 24 px (CMP-089). */
	.content .image-badge {
		margin-block: -1.5px;
	}

	.thumb {
		flex: none;
		width: 1.5em;
		height: 1.5em;
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--bg-active);
	}

	.thumb img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.image-badge:is(:hover, :focus-visible) {
		background: var(--bg-active);
		border-color: var(--line-strong);
	}

	.image-badge:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 1px;
	}

	@media (prefers-reduced-motion: no-preference) {
		:global(:root:not([data-animations='false'])) .image-badge {
			transition: background-color var(--dur-fast) var(--ease-out),
				border-color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
		}

		:global(:root:not([data-animations='false'])) .thumb img {
			transition: transform var(--dur-fast) var(--ease-out);
			animation: photo-in var(--dur-reveal) var(--ease-reveal) backwards;
		}

		:global(:root:not([data-animations='false'])) .image-badge:is(:hover, :focus-visible) img {
			transform: scale(1.14);
		}

		:global(:root:not([data-animations='false'])) .image-badge:active {
			transform: scale(.97);
		}
	}

	@keyframes photo-in {
		from { opacity: 0; transform: scale(.85); }
	}

	.plan-badge-inline {
		font-size: 0.84em;
		border: 1px dashed var(--line-strong);
		color: var(--ink);
		border-radius: var(--radius-sm);
		padding: 0 5px;
		margin-right: 4px;
	}

	.user-bubble {
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-radius: var(--radius-2xl) var(--radius-2xl) var(--radius-md) var(--radius-2xl);
		padding: 10px 14px;
		color: var(--ink);
		user-select: text;
		word-break: break-word;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: fit-content;
		min-width: 0;
	}

	.content {
		font-size: var(--text-chat);
		line-height: 24px;
		color: var(--ink);
	}

	.editor-context {
		margin-top: var(--space-1);
		padding-top: var(--space-2);
		border-top: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.context-chips-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
	}

	.context-tag {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 2px 6px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		user-select: none;
	}

	.context-icon {
		opacity: 0.7;
	}

	.context-tag-text {
		font-weight: 500;
	}

	.file-chip-wrap {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		padding: 1px 4px;
		font-size: var(--text-caption);
		/* La pillola nei chip non scende sotto la didascalia (D039). */
		--ref-pill-font: var(--text-caption);
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.file-chip-wrap:hover {
		border-color: var(--line-strong);
	}

	.file-chip-wrap.active-file {
		border-color: var(--line-strong);
	}

	.file-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		background: transparent;
		border: none;
		padding: 0;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		cursor: pointer;
		text-align: left;
	}

	.file-chip:hover {
		color: var(--ink);
	}

	.file-glyph {
		--icon-size: 11px;
		display: inline-flex;
		align-items: center;
		width: 11px;
		height: 11px;
		opacity: 0.7;
	}

	.file-name {
		font-weight: 500;
		max-width: 140px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chip-badge {
		font-size: var(--text-caption);
		padding: 0 3px;
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		color: var(--ink-faint);
	}

	.chip-badge.active-badge {
		background: color-mix(in oklch, var(--brand) 15%, transparent);
		color: var(--brand-ink);
	}

	.snippet-toggle-btn {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		background: transparent;
		border: none;
		padding: 0 2px;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		cursor: pointer;
		border-radius: var(--radius-sm);
		transition: var(--transition-control);
	}

	/* Cassetto aperto: lo stato resta leggibile anche senza hover. */
	.snippet-toggle-btn.open {
		color: var(--ink-muted);
		background: var(--bg-hover);
	}

	.snippet-toggle-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.snippet-preview {
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		padding: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		max-height: 240px;
		overflow: hidden;
	}

	.snippet-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.snippet-title code {
		font-family: var(--font-mono);
		color: var(--brand-ink);
	}

	.snippet-close {
		--icon-size: 12px;
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		cursor: pointer;
		padding: 2px;
		display: flex;
		align-items: center;
		transition: var(--transition-control);
	}

	.snippet-close:hover {
		color: var(--ink);
	}

	.snippet-code {
		margin: 0;
		padding: var(--space-1);
		font-family: var(--font-mono);
		/* Stessa misura del codice nei blocchi: 12 px, non la didascalia. */
		font-size: var(--text-mono);
		line-height: 1.5;
		overflow-x: auto;
		background: var(--bg-sunken);
		border-radius: var(--radius-sm);
		color: var(--ink);
		max-height: 180px;
		overflow-y: auto;
		scrollbar-gutter: stable;
	}


	.quote-block {
		position: relative;
		margin: 2px 0;
		padding: 6px 10px;
		border-radius: var(--radius-lg);
		background: color-mix(in oklab, var(--ink) 6%, transparent);
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--ink-muted);
		font-size: var(--text-base);
		line-height: 1.5;
		cursor: pointer;
		user-select: text;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}

	.quote-text {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.quote-block.open .quote-text {
		display: block;
		-webkit-line-clamp: unset;
		overflow: visible;
	}

	.quote-toggle-slot {
		position: absolute;
		right: 6px;
		bottom: 4px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.quote-toggle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		border-radius: var(--radius-full);
		background: color-mix(in oklab, var(--ink) 8%, transparent);
		color: var(--ink-muted);
		--icon-size: 12px;
		transition: transform var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
	}

	.quote-block:hover .quote-toggle {
		background: color-mix(in oklab, var(--ink) 14%, transparent);
		color: var(--ink);
	}

	.quote-block.open .quote-toggle {
		transform: rotate(180deg);
	}

	.quote-block:hover {
		background: color-mix(in oklab, var(--ink) 9%, transparent);
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}

	.quote-block:focus-visible {
		box-shadow: var(--focus-wash);
	}

	.file-chip-wrap.selected-file {
		border-color: var(--line-strong);
		padding: 1px;
	}

	.file-chip-wrap.snapshot-file {
		border-style: dashed;
	}

	@media (prefers-reduced-motion: reduce) {
		.quote-block,
		.quote-toggle {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .quote-block,
	:global(:root[data-animations='false']) .quote-toggle {
		transition: none;
	}
</style>
