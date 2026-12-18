<script module lang="ts">
	import type { AvailableCommand } from '#lib/agent/wire.ts';
	import type { RankedFileItem } from '#lib/agent/fileMention.ts';
	import type { ReferenceKind } from '#lib/agent/referenceSyntax.ts';

	/** Voce del companion: valore inserito nel badge, nome leggibile e dettaglio in mono. */
	interface NamedSuggestion {
		value: string;
		label: string;
		hint?: string;
		hits?: number[];
	}

	/**
	 * Riferimento unificato della palette `@`: la categoria distingue la riga,
	 * `label` e' il testo leggibile e `wire` il testo canonico da inserire.
	 */
	export interface ReferenceSuggestionItem {
		kind: 'reference';
		category: ReferenceKind;
		/** Locator stabile dell'oggetto (senza prefisso `@ref:`). */
		id: string;
		label: string;
		/** Testo canonico `@ref:<categoria>:<locator>`. */
		wire: string;
		hint?: string;
		hits?: number[];
	}

	export type SuggestionItem =
		| { kind: 'file'; item: RankedFileItem; hits?: number[] }
		| { kind: 'cmd'; command: AvailableCommand; isSkill: boolean; hits?: number[] }
		| ReferenceSuggestionItem
		| ({ kind: 'project'; hue: number } & NamedSuggestion)
		| ({ kind: 'directive' } & NamedSuggestion)
		| ({ kind: 'role'; hue?: number } & NamedSuggestion)
		| ({ kind: 'model' } & NamedSuggestion);
</script>

<script lang="ts">
	/**
	 * Tendina dei suggerimenti per menzioni file (@) e comandi slash (/) nel composer (C20);
	 * nel companion anche progetti (#), direttive (/) e ruoli o modelli (!).
	 * Si posiziona sopra il cursore usando le coordinate del Range rettangolo del caret.
	 */
	import type { ComposerTriggerKind } from '#lib/agent/composerDoc.ts';
	import {
		IconFile,
		IconEditor,
		IconHistory,
		IconSparkles,
		IconFolder,
		IconFolderOpen,
		IconListTodo,
		IconTerminal,
		IconGitBranch,
		IconRoleCommit,
		IconComment,
		IconAttach,
		IconViewPreview
	} from '#lib/icons.ts';
	import { formatTokens } from '#lib/utils/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { anchoredPopover, type AnchoredOptions } from '#lib/anchoredPopover.ts';
	let {
		kind = '@',
		query = '',
		items = [],
		selectedIndex = 0,
		left = 0,
		bottom = 0,
		top,
		emptyMessage,
		onPick,
		onHover
	} = $props<{
		kind: ComposerTriggerKind;
		query: string;
		items: SuggestionItem[];
		selectedIndex: number;
		left: number;
		bottom: number;
		/** Se presente la palette si apre sotto la riga (editor in cima alla vista). */
		top?: number;
		/** Sostituisce il messaggio a lista vuota (es. «indica prima il progetto»). */
		emptyMessage?: string;
		onPick: (s: SuggestionItem) => void;
		onHover: (index: number) => void;
	}>();

	const NAMED_HEADERS: Record<'project' | 'directive' | 'role' | 'model', () => string> = {
		project: m.suggest_section_projects,
		directive: m.suggest_section_directives,
		role: m.suggest_section_roles,
		model: m.suggest_section_models
	};

	const REFERENCE_HEADERS: Record<ReferenceKind, () => string> = {
		file: m.suggest_section_files,
		folder: m.suggest_section_folders,
		symbol: m.suggest_section_symbols,
		task: m.suggest_section_tasks,
		message: m.suggest_section_messages,
		tool: m.suggest_section_tools,
		branch: m.suggest_section_branches,
		commit: m.suggest_section_commits,
		attachment: m.suggest_section_attachments,
		project: m.suggest_section_projects,
		preview: m.suggest_section_previews
	};

	let listEl = $state<HTMLDivElement | null>(null);
	let anchorEl = $state<HTMLDivElement | null>(null);

	/** Altezza dell'ancora: una riga di testo del composer, cosi' il ribaltamento resta a 6 px. */
	const ANCHOR_HEIGHT = 24;
	const openBelow = $derived(top !== undefined);

	// L'ancora invisibile vive nello stesso contenitore del vecchio pannello assoluto:
	// anchoredPopover legge il suo rettangolo in coordinate viewport e porta la palette
	// nel top layer, dove nessun overflow puo' tagliarla ne' serve un ribaltamento a mano.
	const anchorStyle = $derived(
		top !== undefined
			? `left:${left}px; top:${top - 6 - ANCHOR_HEIGHT}px; height:${ANCHOR_HEIGHT}px;`
			: `left:${left}px; bottom:${bottom - 6 - ANCHOR_HEIGHT}px; height:${ANCHOR_HEIGHT}px;`
	);

	type PaletteAnchor = {
		anchor: HTMLElement | null;
		openBelow: boolean;
		left: number;
		bottom: number;
		top?: number;
	};

	/** Le coordinate cambiano a ogni tasto: ogni update ri-piazza la palette sul caret. */
	function anchoredAtCaret(node: HTMLElement, options: PaletteAnchor) {
		const place = (current: PaletteAnchor): AnchoredOptions => ({
			anchor: current.anchor,
			placement: current.openBelow ? 'bottom-start' : 'top-start',
			offset: 6,
			constrainHeight: true,
			motion: true
		});
		const control = anchoredPopover(node, place(options));
		return {
			update(next: PaletteAnchor) {
				control.update(place(next));
			},
			destroy() {
				control.destroy();
			}
		};
	}

	$effect(() => {
		if (!listEl || items.length === 0) return;
		const el = listEl.querySelector(`[data-index="${selectedIndex}"]`) as HTMLElement | null;
		el?.scrollIntoView({ block: 'nearest' });
	});
</script>

{#snippet highlightText(text: string, hits: number[] = [], offset = 0)}
	{#if hits.length === 0}
		{text}
	{:else}
		{@const hitSet = new Set(hits)}
		{#each [...text] as ch, i}
			{#if hitSet.has(i + offset)}
				<mark class="highlight-char">{ch}</mark>
			{:else}
				<span>{ch}</span>
			{/if}
		{/each}
	{/if}
{/snippet}

<div class="suggest-anchor" bind:this={anchorEl} style={anchorStyle} aria-hidden="true"></div>

{#if anchorEl}
<div
	class="suggest-panel"
	popover="manual"
	use:anchoredAtCaret={{ anchor: anchorEl, openBelow, left, bottom, top }}
>
	<div bind:this={listEl} class="suggest-list" role={items.length ? 'listbox' : 'status'} tabindex="-1">
		{#if items.length === 0}
			<div class="empty-notice">
				{emptyMessage ??
					(kind === '@'
						? m.suggest_no_references({ query })
						: m.chat_v2_composer_no_commands({ query }))}
			</div>
		{:else}
			{#each items as item, index}
				{@const active = index === selectedIndex}
				{@const prev = items[index - 1]}

				<!-- Header di sezione -->
				{#if item.kind === 'file' && index === 0}
					<div class="section-header">
						{query.trim().length === 0
							? m.chat_v2_composer_recent_files()
							: m.chat_v2_composer_project_files()}
					</div>
				{:else if item.kind === 'cmd' && (!prev || (prev.kind === 'cmd' && prev.isSkill !== item.isSkill))}
					<div class="section-header">
						{item.isSkill
							? m.chat_v2_composer_skills()
							: m.chat_v2_composer_commands()}
					</div>
				{:else if item.kind === 'reference' && (!prev || prev.kind !== 'reference' || prev.category !== item.category)}
					<div class="section-header">{REFERENCE_HEADERS[item.category as ReferenceKind]()}</div>
				{:else if item.kind !== 'file' && item.kind !== 'cmd' && item.kind !== 'reference' && (!prev || prev.kind !== item.kind)}
					<div class="section-header">{NAMED_HEADERS[item.kind as keyof typeof NAMED_HEADERS]()}</div>
				{/if}

				{#if item.kind === 'file'}
					{@const file = item.item}
					{@const nameIdx = file.path.lastIndexOf('/') + 1}
					{@const tokenShort = formatTokens(Math.min(40000, Math.round(file.path.length * 30)))}
					<button
						type="button"
						role="option"
						aria-selected={active}
						data-index={index}
						class="suggest-row"
						class:active
						title={file.path}
						onmousedown={(e) => e.preventDefault()}
						onmouseenter={() => onHover(index)}
						onclick={() => onPick(item)}
					>
						<span class="row-icon">
							{#if file.priority === 'active' || file.priority === 'open'}
								<IconEditor />
							{:else if file.priority === 'touched'}
								<IconHistory />
							{:else}
								<IconFile />
							{/if}
						</span>

						<span class="file-name">
							{@render highlightText(file.path.slice(nameIdx), item.hits, nameIdx)}
						</span>

						{#if nameIdx > 0}
							<span class="file-dir font-mono">
								{@render highlightText(file.path.slice(0, nameIdx), item.hits, 0)}
							</span>
						{/if}

						<span class="token-est font-mono tabular-nums">~{tokenShort} tok</span>
					</button>
				{:else if item.kind === 'cmd'}
					{@const cmd = item.command}
					<button
						type="button"
						role="option"
						aria-selected={active}
						data-index={index}
						class="suggest-row cmd-row"
						class:active
						title={cmd.description}
						onmousedown={(e) => e.preventDefault()}
						onmouseenter={() => onHover(index)}
						onclick={() => onPick(item)}
					>
						<span class="row-icon">
							{#if item.isSkill}
								<IconSparkles />
							{:else}
								<span class="slash-glyph font-mono">/</span>
							{/if}
						</span>

						<div class="cmd-content">
							<div class="cmd-top">
								<span class="cmd-name font-mono">
									/<span>{@render highlightText(cmd.name, item.hits)}</span>
								</span>
								{#if cmd.input?.hint}
									<span class="cmd-args font-mono">‹{cmd.input.hint}›</span>
								{/if}
								{#if !item.isSkill && (cmd.source === 'studio' || ['new', 'compact', 'copy', 'model', 'role', 'thinking'].includes(cmd.name))}
									<span class="cmd-badge-immediate">{m.chat_v2_composer_immediate()}</span>
								{/if}
							</div>
							<span class="cmd-desc">{cmd.description}</span>
						</div>
					</button>
				{:else if item.kind === 'reference'}
					<button
						type="button"
						role="option"
						aria-selected={active}
						data-index={index}
						data-category={item.category}
						class="suggest-row reference-row"
						class:active
						title={item.hint && item.hint !== item.label ? `${item.label} — ${item.hint}` : item.label}
						onmousedown={(e) => e.preventDefault()}
						onmouseenter={() => onHover(index)}
						onclick={() => onPick(item)}
					>
						<span class="row-icon">
							{#if item.category === 'folder'}
								<IconFolder />
							{:else if item.category === 'symbol'}
								<IconEditor />
							{:else if item.category === 'task'}
								<IconListTodo />
							{:else if item.category === 'message'}
								<IconComment />
							{:else if item.category === 'tool'}
								<IconTerminal />
							{:else if item.category === 'branch'}
								<IconGitBranch />
							{:else if item.category === 'commit'}
								<IconRoleCommit />
							{:else if item.category === 'attachment'}
								<IconAttach />
							{:else if item.category === 'project'}
								<IconFolderOpen />
							{:else if item.category === 'preview'}
								<IconViewPreview />
							{:else}
								<IconFile />
							{/if}
						</span>
						<span class="file-name">{@render highlightText(item.label, item.hits)}</span>
						{#if item.hint && item.hint !== item.label}
							<span class="file-dir font-mono">{item.hint}</span>
						{/if}
					</button>
				{:else}
					<button
						type="button"
						role="option"
						aria-selected={active}
						data-index={index}
						class="suggest-row"
						class:active
						title={item.hint && item.hint !== item.label ? `${item.label} — ${item.hint}` : item.label}
						onmousedown={(e) => e.preventDefault()}
						onmouseenter={() => onHover(index)}
						onclick={() => onPick(item)}
					>
						<span class="row-icon">
							{#if item.kind === 'project'}
								<span class="identity-dot project" style="--dot-h: {item.hue}"></span>
							{:else if item.kind === 'role'}
								{#if item.hue !== undefined}
									<span class="identity-dot role" style="--dot-h: {item.hue}"></span>
								{:else if item.value === 'default'}
									<span class="identity-dot role is-default"></span>
								{/if}
							{:else if item.kind === 'directive'}
								<span class="slash-glyph font-mono">/</span>
							{:else}
								<IconSparkles />
							{/if}
						</span>
						<span class="file-name">{@render highlightText(item.label, item.hits)}</span>
						{#if item.hint && item.hint !== item.label}
							<span class="file-dir font-mono">{item.hint}</span>
						{/if}
					</button>
				{/if}
			{/each}
		{/if}
	</div>

	<div class="suggest-footer">
		<span><kbd class="ui-kbd">↑↓</kbd> {m.l10n_agentcmp_suggest_footer_navigate()}</span>
		<span
			><kbd class="ui-kbd">↵</kbd> {m.shortcuts_footer_hint_or()} <kbd class="ui-kbd">Tab</kbd>
			{m.l10n_agentcmp_suggest_footer_insert()}</span
		>
		<span><kbd class="ui-kbd">Esc</kbd> {m.l10n_agentcmp_suggest_footer_close()}</span>
	</div>
</div>
{/if}

<style>
	.suggest-anchor {
		position: absolute;
		width: 0;
		pointer-events: none;
		visibility: hidden;
	}

	.suggest-panel {
		position: fixed;
		inset: auto;
		margin: 0;
		padding: 0;
		z-index: var(--z-overlay);
		/* Larghezza allineata a SUGGEST_WIDTH in Composer.svelte (calcolo dell'ancoraggio). */
		width: 440px;
		max-width: calc(100vw - 16px);
		max-height: min(332px, var(--anchored-space, calc(100vh - 16px)));
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		overflow: hidden;
		display: flex;
		flex-direction: column;
		/* La palette segue la digitazione: comparsa rapida, non la rivelazione lenta della chat. */
		--dur: var(--dur-menu);
		--blur: 3px;
	}

	.suggest-list {
		padding: var(--space-1);
		flex: 1 1 auto;
		min-height: 0;
		max-height: 280px;
		overflow-x: hidden;
		overflow-y: auto;
		scrollbar-gutter: stable;
		/* Alla fine della lista lo scorrimento non passa alla chat sotto. */
		overscroll-behavior: contain;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.section-header {
		padding: var(--space-2) var(--space-2) 2px;
		font-size: var(--text-group-label);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--ink-faint);
	}

	.suggest-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 5px var(--space-2);
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		text-align: left;
		cursor: pointer;
		transition: var(--transition-control);
	}

	.suggest-row:hover {
		background: var(--bg-hover);
	}

	/* La riga scelta non si confonde con l'hover: fondo attivo, senza filo colorato. */
	.suggest-row.active {
		background: var(--bg-active);
	}

	.cmd-row {
		align-items: flex-start;
		padding: 6px var(--space-2);
	}

	.row-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--ink-muted);
		flex-shrink: 0;
		width: 16px;
		height: 16px;
		margin-top: 1px;
		--icon-size: 14px;
	}

	/* Tinte discrete per categoria, coerenti con i badge del transcript. */
	.reference-row[data-category='symbol'] .row-icon,
	.reference-row[data-category='message'] .row-icon {
		color: var(--brand-ink);
	}

	.reference-row[data-category='task'] .row-icon,
	.reference-row[data-category='branch'] .row-icon,
	.reference-row[data-category='commit'] .row-icon {
		color: var(--warn-dim);
	}

	.reference-row[data-category='preview'] .row-icon {
		color: var(--success-dim);
	}

	.slash-glyph {
		font-weight: 700;
		color: var(--ink-muted);
	}

	/* Punto d'identita' (D1): progetto nella rampa di riempimento delle tessere,
	   ruolo nella rampa d'inchiostro come nel menu dei ruoli. */
	.identity-dot {
		width: 7px;
		height: 7px;
		border-radius: var(--radius-full);
	}

	.identity-dot.project {
		background: oklch(var(--proj-l-fill) var(--proj-c-fill) var(--dot-h, 260));
	}

	.identity-dot.role {
		background: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--dot-h, 260));
	}

	.identity-dot.role.is-default {
		background: var(--brand-ink);
	}

	.file-name {
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--ink);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
		flex-shrink: 1;
	}

	.file-dir {
		font-size: var(--text-caption);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		flex: 1;
		min-width: 0;
	}

	.token-est {
		/* Slot a larghezza fissa: il percorso accanto non cambia misura quando
		   cambia la riga attiva o il conteggio. */
		flex: 0 0 9ch;
		min-width: 9ch;
		text-align: right;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		margin-left: auto;
	}

	.cmd-content {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.cmd-top {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.cmd-name {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink);
	}

	.cmd-args {
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.cmd-badge-immediate {
		margin-left: auto;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		padding: 0 4px;
		background: var(--bg-base);
		border-radius: var(--radius-sm);
	}

	.cmd-desc {
		font-size: var(--text-caption);
		line-height: 1.35;
		color: var(--ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.suggest-row.active .cmd-desc {
		white-space: normal;
	}

	.highlight-char {
		background: transparent;
		color: var(--ink);
		font-weight: 700;
		text-decoration: underline;
		text-decoration-color: var(--warn);
		text-decoration-thickness: 2px;
		text-underline-offset: 2px;
	}

	.empty-notice {
		padding: var(--space-4);
		text-align: center;
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.suggest-footer {
		flex: none;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 2px var(--space-3);
		padding: 5px var(--space-3);
		border-top: 1px solid var(--line);
		background: var(--bg-base);
		font-size: var(--text-caption);
		color: var(--ink-faint);
		border-bottom-left-radius: var(--radius-lg);
		border-bottom-right-radius: var(--radius-lg);
	}
</style>
