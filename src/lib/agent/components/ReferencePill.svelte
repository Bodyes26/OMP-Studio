<script lang="ts">
	// Pillola in linea per riferimenti a file, anteprime, commit, impostazioni
	// e token canonici `@ref:` (CMP-041..043). Il clic naviga solo se il
	// riferimento e' risolvibile; una selezione di testo attiva non apre nulla.
	import { m } from '#lib/paraglide/messages.js';
	import {
		IconFileCode,
		IconFolder,
		IconListTodo,
		IconComment,
		IconTerminal,
		IconGitBranch,
		IconAttach,
		IconViewPreview,
		IconDiff,
		IconSettings,
		IconAt,
		IconEditor
	} from '#lib/icons.ts';
	import { agentUiHooks, hasAgentUiHooks } from '../ui-context';
	import { basenameOfPath, fileReferenceRangeLabel, type InlineReference, type SettingsSectionId } from '../markdownReferences';
	import { openReference, resolvePreviewFilePath } from '../referenceNavigation';
	import type { ReferenceKind as CanonicalReferenceKind } from '../referenceSyntax';

	let {
		reference,
		onOpenFile,
		label = null,
		meta = null,
		marker = null,
		title = null
	}: {
		reference: InlineReference;
		onOpenFile?: (path: string, line?: number | null) => void;
		label?: string | null;
		meta?: string | null;
		marker?: string | null;
		title?: string | null;
	} = $props();

	const hooks = agentUiHooks();
	const hasFileHooks = hasAgentUiHooks();

	function settingsLabel(section: SettingsSectionId): string {
		switch (section) {
			case 'general':
				return m.settings_nav_general();
			case 'appearance':
				return m.settings_nav_appearance();
			case 'accessibility':
				return m.settings_nav_accessibility();
			case 'notifications':
				return m.settings_nav_notifications();
			case 'companion':
				return m.settings_nav_companion();
			case 'workspace':
				return m.settings_nav_workspace();
			case 'projectBar':
				return m.settings_nav_project_bar();
			case 'tasks':
				return m.settings_nav_tasks();
			case 'commands':
				return m.settings_nav_commands();
			case 'suggestions':
				return m.settings_nav_suggestions();
			case 'backgroundJobs':
				return m.settings_nav_background_jobs();
			case 'doctor':
				return m.settings_nav_doctor();
			case 'stats':
				return m.settings_nav_stats();
			case 'models':
				return m.settings_nav_models();
			case 'devices':
				return m.devices_title();
			case 'agentAccess':
				return m.agent_access_title();
			case 'github':
				return 'GitHub';
			default:
				return section;
		}
	}

	function kindLabel(kind: CanonicalReferenceKind): string {
		switch (kind) {
			case 'folder':
				return m.replies_ref_kind_folder();
			case 'symbol':
				return m.replies_ref_kind_symbol();
			case 'task':
				return m.replies_ref_kind_task();
			case 'message':
				return m.replies_ref_kind_message();
			case 'tool':
				return m.replies_ref_kind_tool();
			case 'branch':
				return m.replies_ref_kind_branch();
			case 'commit':
				return m.replies_ref_kind_commit();
			case 'attachment':
				return m.replies_ref_kind_attachment();
			case 'project':
				return m.replies_ref_kind_project();
			case 'preview':
				return m.replies_ref_kind_preview();
			case 'file':
				return m.replies_ref_kind_file();
			default:
				return kind;
		}
	}

	function shortIdentifier(locator: string): string {
		const composite = locator.lastIndexOf('#');
		const value = composite >= 0 ? locator.slice(composite + 1) : locator;
		return value.length > 14 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
	}

	const interactive = $derived.by(() => {
		if (reference.kind === 'file' || reference.kind === 'symbol') {
			return Boolean(onOpenFile) || hasFileHooks;
		}
		return reference.kind === 'preview' || reference.kind === 'commit' || reference.kind === 'settings';
	});

	const icon = $derived.by(() => {
		switch (reference.kind) {
			case 'file':
			case 'symbol':
				return reference.kind === 'symbol' ? IconEditor : IconFileCode;
			case 'preview':
				return IconViewPreview;
			case 'commit':
				return IconDiff;
			case 'settings':
				return IconSettings;
			default:
				switch (reference.refKind) {
					case 'folder':
						return IconFolder;
					case 'task':
						return IconListTodo;
					case 'message':
						return IconComment;
					case 'tool':
						return IconTerminal;
					case 'branch':
						return IconGitBranch;
					case 'commit':
						return IconDiff;
					case 'attachment':
						return IconAttach;
					case 'preview':
						return IconViewPreview;
					default:
						return IconAt;
				}
		}
	});

	const text = $derived.by(() => {
		if (label) return label;
		switch (reference.kind) {
			case 'file':
			case 'symbol':
				return basenameOfPath(reference.path);
			case 'preview': {
				const resolved = reference.path ?? resolvePreviewFilePath(reference);
				if (resolved) return basenameOfPath(resolved);
				return reference.previewId
					? `${m.replies_ref_preview_untitled()} · ${shortIdentifier(reference.previewId)}`
					: m.replies_ref_preview_untitled();
			}
			case 'commit':
				return reference.hash.slice(0, 7);
			case 'settings':
				return settingsLabel(reference.section);
			default:
				if (reference.refKind === 'branch' || reference.refKind === 'project' || reference.refKind === 'folder') {
					return shortIdentifier(reference.locator) || kindLabel(reference.refKind);
				}
				return `${kindLabel(reference.refKind)} · ${shortIdentifier(reference.locator)}`;
		}
	});

	const metaText = $derived.by(() => {
		if (meta !== null) return meta;
		if (reference.kind === 'file') {
			const range = fileReferenceRangeLabel(reference);
			return range ? `· ${range}` : '';
		}
		if (reference.kind === 'symbol' && reference.line !== null) {
			return `· ${reference.line}`;
		}
		return '';
	});

	const accessibleTitle = $derived.by(() => {
		if (title) return title;
		switch (reference.kind) {
			case 'file': {
				const end = reference.endLine ?? reference.startLine;
				if (reference.startLine !== null && end !== null && end > reference.startLine) {
					return m.replies_ref_open_file_lines({ file: reference.path, start: reference.startLine, end });
				}
				if (reference.startLine !== null) {
					return m.replies_ref_open_file_line({ file: reference.path, line: reference.startLine });
				}
				return m.replies_ref_open_file({ file: reference.path });
			}
			case 'symbol':
				return reference.line !== null
					? m.replies_ref_open_file_line({ file: reference.path, line: reference.line })
					: m.replies_ref_open_file({ file: reference.path });
			case 'preview': {
				const resolved = reference.path ?? resolvePreviewFilePath(reference);
				return m.replies_ref_open_preview({ file: resolved ?? reference.previewId ?? '' });
			}
			case 'commit':
				return m.replies_ref_open_commit({ hash: reference.hash });
			case 'settings':
				return m.replies_ref_open_settings({ section: settingsLabel(reference.section) });
			default:
				return reference.locator;
		}
	});

	// Nomi che non sono codice (anteprima, impostazioni, task, messaggio): font di interfaccia.
	const words = $derived(
		reference.kind === 'preview' ||
			reference.kind === 'settings' ||
			(reference.kind !== 'file' &&
				reference.kind !== 'symbol' &&
				reference.kind !== 'commit' &&
				['task', 'message', 'project', 'attachment', 'preview', 'tool'].includes(reference.refKind))
	);

	// Stato della selezione all'inizio del gesto: WebKit non la azzera quando si
	// preme un <button>, quindi una selezione rimasta da prima (testo copiato)
	// bloccherebbe per sempre il clic sulle pillole che contiene.
	let pressedWithSelection = false;
	let pressX = 0;
	let pressY = 0;

	function handlePointerDown(event: PointerEvent) {
		const selection = window.getSelection();
		pressedWithSelection = Boolean(selection && !selection.isCollapsed);
		pressX = event.clientX;
		pressY = event.clientY;
	}

	// `user-select: all` serve a copiare la pillola intera quando una selezione
	// la attraversa, ma da solo fa selezionare la pillola a ogni clic: il clic
	// sembrava un gesto di selezione e il file non si apriva. Il clic semplice
	// non deve selezionare; il trascinamento da fuori resta una selezione.
	function handleMouseDown(event: MouseEvent) {
		if (event.button === 0 && !event.shiftKey) event.preventDefault();
	}

	function handleClick(event: MouseEvent) {
		// Se il gesto stesso ha creato una selezione che attraversa la pillola,
		// e' copiare/citare: il rilascio non deve aprire editor o anteprime
		// (CMP-040/044). Un clic fermo su una selezione preesistente apre.
		const selection = typeof window !== 'undefined' ? window.getSelection() : null;
		const dragged = Math.abs(event.clientX - pressX) > 3 || Math.abs(event.clientY - pressY) > 3;
		// detail 0: attivazione da tastiera, mai un gesto di selezione.
		if (event.detail !== 0 && selection && !selection.isCollapsed && selection.rangeCount > 0 && (dragged || !pressedWithSelection)) {
			const target = event.currentTarget as Node | null;
			const range = selection.getRangeAt(0);
			if (target && (range.intersectsNode(target) || target.contains(range.startContainer) || target.contains(range.endContainer))) {
				event.preventDefault();
				event.stopPropagation();
				return;
			}
		}
		// Dentro un link Markdown la pillola non deve far seguire l'anchor.
		event.preventDefault();
		event.stopPropagation();
		openReference(reference, {
			openFile: onOpenFile,
			hooks: hasFileHooks ? hooks : undefined
		});
	}
</script>

{#if interactive}
	{@const Icon = icon}
	<button type="button" class="chat-badge ref-pill" class:ref-pill--words={words} title={accessibleTitle} onpointerdown={handlePointerDown} onmousedown={handleMouseDown} onclick={handleClick}>
		<span class="chat-badge-glyph ref-pill-icon"><Icon aria-hidden="true" /></span>
		<span class="chat-badge-name ref-pill-text">{text}</span>
		{#if metaText}<span class="ref-pill-meta">{metaText}</span>{/if}
		{#if marker}<span class="ref-pill-marker">{marker}</span>{/if}
	</button>
{:else}
	{@const Icon = icon}
	<span class="chat-badge ref-pill" class:ref-pill--words={words} title={accessibleTitle}>
		<span class="chat-badge-glyph ref-pill-icon"><Icon aria-hidden="true" /></span>
		<span class="chat-badge-name ref-pill-text">{text}</span>
		{#if metaText}<span class="ref-pill-meta">{metaText}</span>{/if}
		{#if marker}<span class="ref-pill-marker">{marker}</span>{/if}
	</span>
{/if}

<style>
	/* Forma e misure vengono da `.chat-badge`; qui solo interazione e code. */
	.ref-pill {
		/* Nei contesti stretti (chip dell'editor a 11 px) non scende sotto la
		   didascalia (D039). */
		font-size: max(var(--ref-pill-font, 0.86em), var(--text-caption));
		text-align: left;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.ref-pill--words {
		font-family: var(--font-ui);
		font-size: max(var(--ref-pill-font, 0.95em), var(--text-caption));
	}

	button.ref-pill {
		cursor: pointer;
	}

	button.ref-pill:hover {
		background: var(--bg-active);
	}

	button.ref-pill:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 1px;
	}

	.ref-pill-meta,
	.ref-pill-marker {
		flex: none;
		color: var(--ink-muted);
		font-size: 0.86em;
		font-variant-numeric: tabular-nums;
	}

	.ref-pill-marker {
		padding-inline-start: 4px;
		border-inline-start: 1px solid var(--line);
	}

	@media (prefers-reduced-motion: reduce) {
		.ref-pill {
			transition: none;
		}
	}

	:global(:root[data-animations='false']) .ref-pill {
		transition: none;
	}
</style>
