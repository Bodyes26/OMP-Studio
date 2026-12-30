<script lang="ts" module>
	export interface SelectedProjectMeta {
		name: string;
		label: string;
		hue?: number;
		path?: string;
	}

	export interface SelectedDirectiveMeta {
		id: string;
		name: string;
		tag?: string;
	}

	export interface SelectedRoleMeta {
		kind: 'role' | 'model';
		value: string;
		label: string;
		hue?: number;
	}

	/** Voci che la vista passa alla palette: i dati restano della vista, il filtro qui. */
	export interface CompanionSuggestSources {
		projects: { name: string; label: string; hue: number; path?: string; closed?: boolean }[];
		directives: { id?: string; value: string; label: string; hint?: string }[];
		roles: { value: string; label: string; hint?: string; hue?: number }[];
		models: { value: string; label: string; hint: string; search: string }[];
		commands?: AvailableCommand[];
	}
</script>

<script lang="ts">
	// Campo del nuovo task: la stessa sagoma e lo stesso editor a badge della
	// chat e del Task Editor (`.composer-shell`, `ComposerEditor`, `SuggestPanel`),
	// ridotto a cio' che serve per accodare: niente modello ne' thinking, il
	// ruolo si sceglie con il badge `!`. In piu' rispetto alla chat il companion
	// conosce `#progetto` e `!ruolo`, che diventano badge d'identita'.
	import { m } from '#lib/paraglide/messages.js';
	import type { AvailableCommand } from '#lib/agent/wire.ts';
	import ComposerEditor from '#lib/agent/components/ComposerEditor.svelte';
	import SuggestPanel, { type SuggestionItem } from '#lib/agent/components/SuggestPanel.svelte';
	import type { ComposerAttachment } from '#lib/agent/components/AttachmentThumb.svelte';
	import ComposerCollection from '#lib/agent/components/ComposerCollection.svelte';
	import {
		createCommandBadgeElement,
		createFileBadgeElement,
		type ComposerTrigger
	} from '#lib/agent/composerDoc.ts';
	import { computeCaretAnchorLeft } from '#lib/agent/fileMention.ts';
	import { referenceSuggestions } from '#lib/agent/referencePalette.ts';
	import { projectStore } from '#lib/stores/projects.svelte.ts';
	import { SUGGEST_WIDTH, commandSuggestions, suggestKeyAction } from '#lib/agent/suggestItems.ts';
	import { commandUses } from '#lib/usage/commandUses.ts';
	import { refreshCommandUses } from '#lib/usage/loadCommandUses.ts';
	import { matchesLooseQuery } from '#lib/looseSearch.ts';
	import { resolvePastedTokens } from '#lib/companion/pasteTokens.ts';
	import { fileDrop } from '#lib/ui/fileDrop.ts';
	import type { ComposerSegment } from '#lib/agent/composerDoc.ts';
	import { badgeReveal, chatReveal, trayFold } from '#lib/agent/motion.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		IconArrowUp,
		IconAt,
		IconAttach,
		IconCircleAlert,
		IconCircleCheck,
		IconClose,
		IconWarning
	} from '#lib/icons.ts';

	let {
		editor = $bindable(null as ComposerEditor | null),
		attachments = $bindable(),
		sources,
		fileProjectPath,
		destinationName = null,
		selectedProject = null,
		selectedDirectives = [],
		selectedRole = null,
		canSave,
		statusText,
		successNotice,
		errors,
		previewNotes,
		onInput,
		onSave,
		onFilesAdd,
		onAttachmentError,
		onOpenFileDialog,
		onSelectProject,
		onRemoveProject,
		onAddDirective,
		onRemoveDirective,
		onSelectRole,
		onRemoveRole
	} = $props<{
		editor?: ComposerEditor | null;
		attachments: ComposerAttachment[];
		sources: CompanionSuggestSources;
		/** Progetto da cui prendere i file per `@`; vuoto finche' manca `#progetto`. */
		fileProjectPath: string | null;
		/** Nome del progetto di destinazione del task, se noto. */
		destinationName?: string | null;
		selectedProject?: SelectedProjectMeta | null;
		selectedDirectives?: SelectedDirectiveMeta[];
		selectedRole?: SelectedRoleMeta | null;
		canSave: boolean;
		/** Salvataggio, interpretazione AI o immagini in preparazione. */
		statusText: string | null;
		successNotice: string | null;
		errors: string[];
		/** Ambiguita' o progetto mancante, dal parse locale o dall'AI. */
		previewNotes: string[];
		onInput: () => void;
		onSave: () => void;
		/** Prepara le immagini, le aggiunge ad `attachments` e ne rende gli id. */
		onFilesAdd: (files: FileList | File[]) => Promise<(string | number)[]>;
		onAttachmentError: (reason: string) => void;
		onOpenFileDialog: () => void;
		onSelectProject?: (proj: SelectedProjectMeta) => void;
		onRemoveProject?: () => void;
		onAddDirective?: (dir: SelectedDirectiveMeta) => void;
		onRemoveDirective?: (id: string) => void;
		onSelectRole?: (role: SelectedRoleMeta) => void;
		onRemoveRole?: () => void;
	}>();

	const TOKEN_HINTS = $derived([
		{ char: '#' as const, label: m.companion_token_project(), tooltip: m.ui_companionview_scegli_il_progetto_di_destinazione_254a() },
		{ char: '/' as const, label: m.companion_token_directive(), tooltip: m.ui_companionview_aggiungi_una_direttiva_al_task_e689() },
		{ char: '!' as const, label: m.companion_token_role(), tooltip: m.ui_companionview_forza_il_ruolo_o_il_modello_32cf() }
	]);
	// La palette si apre sotto la riga: il campo sta in cima alla finestra.
	// L'altezza di riga si legge dall'editor perche' la componente condivisa
	// puo' cambiare tipografia senza far sovrapporre la palette al testo.
	const FALLBACK_LINE_HEIGHT = 24;
	const MAX_PROJECT_ITEMS = 6;

	let shellEl = $state<HTMLDivElement | null>(null);
	let windowHeight = $state(typeof window !== 'undefined' ? window.innerHeight : 800);
	let isDragging = $state(false);
	const dropHandlers = fileDrop((files) => void addFiles(files), (active) => (isDragging = active));
	let currentTrigger = $state<ComposerTrigger | null>(null);
	let collection = $state<ComposerCollection>();
	let segments = $state.raw<ComposerSegment[]>([]);

	export async function addFiles(files: FileList | File[]) {
		for (const id of await onFilesAdd(files)) await collection?.insert(editor, id);
	}

	/** Dopo il salvataggio: via anche l'«Annulla» dell'ultima rimozione. */
	export function reset() {
		collection?.reset();
	}
	let suggestItems = $state<SuggestionItem[]>([]);
	let suggestIndex = $state(0);

	// `@` senza progetto apre la palette con l'invito a indicarlo: e' l'unico
	// caso in cui una lista vuota resta a vista.
	const fileNeedsProject = $derived(currentTrigger?.kind === '@' && !fileProjectPath);
	const panelVisible = $derived(currentTrigger !== null && (suggestItems.length > 0 || fileNeedsProject));

	$effect(() => void refreshCommandUses());

	$effect(() => {
		const trigger = currentTrigger;
		suggestIndex = 0;
		if (!trigger) {
			suggestItems = [];
			return;
		}
		const query = trigger.query.toLowerCase();
		if (trigger.kind === '#') {
			suggestItems = sources.projects
				.filter((p: CompanionSuggestSources['projects'][number]) =>
					!query || p.label.toLowerCase().includes(query) || p.name.toLowerCase().includes(query)
				)
				.slice(0, MAX_PROJECT_ITEMS)
				.map((p: CompanionSuggestSources['projects'][number]): SuggestionItem => ({
					kind: 'project',
					value: p.path ?? p.name,
					label: p.label,
					hint: p.closed ? `${p.name} · ${m.companion_project_closed()}` : p.name,
					hue: p.hue
				}));
		} else if (trigger.kind === '/') {
			const directiveItems: SuggestionItem[] = sources.directives
				.filter((d: CompanionSuggestSources['directives'][number]) =>
					!query || d.label.toLowerCase().includes(query) || d.value.toLowerCase().includes(query)
				)
				.map((d: CompanionSuggestSources['directives'][number]): SuggestionItem => ({ kind: 'directive', ...d }));
			void refreshCommandUses();
			const cmdItems: SuggestionItem[] = sources.commands
				? commandSuggestions(sources.commands, trigger.query, commandUses)
				: [];
			suggestItems = [...directiveItems, ...cmdItems];
		} else if (trigger.kind === '!') {
			suggestItems = [
				...sources.roles
					.filter((r: CompanionSuggestSources['roles'][number]) =>
						matchesLooseQuery(trigger.query, `${r.value} ${r.label} ${r.hint ?? ''}`.toLowerCase())
					)
					.map((r: CompanionSuggestSources['roles'][number]): SuggestionItem => ({ kind: 'role', ...r })),
				...sources.models
					.filter((model: CompanionSuggestSources['models'][number]) => matchesLooseQuery(trigger.query, model.search))
					.map(({ value, label, hint }: CompanionSuggestSources['models'][number]): SuggestionItem => ({
						kind: 'model',
						value,
						label,
						hint
					}))
			];
		} else if (fileProjectPath) {
			const projectPath = fileProjectPath;
			suggestItems = [];
			// Stessa palette della chat; senza conversazione mancano solo messaggi e strumenti.
			void referenceSuggestions(
				{
					projectKey: '',
					cwd: projectPath,
					laneId: null,
					machineId: projectStore.machineOfPath(projectPath),
					sessionId: null,
					sessionKey: '',
					entries: []
				},
				trigger.query,
				attachments
			).then((items) => {
				// Un tasto arrivato durante il caricamento ha gia' cambiato trigger.
				if (currentTrigger === trigger) suggestItems = items;
			}).catch(() => {
				if (currentTrigger === trigger) suggestItems = [];
			});
		} else {
			suggestItems = [];
		}
	});

	const suggestAnchor = $derived.by(() => {
		if (!currentTrigger || !shellEl) return { left: 0, top: 0 };
		const rect = shellEl.getBoundingClientRect();
		const editable = shellEl.querySelector<HTMLElement>('.composer-editable');
		const measured = editable ? Number.parseFloat(getComputedStyle(editable).lineHeight) : Number.NaN;
		const lineHeight = Number.isFinite(measured) ? measured : FALLBACK_LINE_HEIGHT;
		return {
			left: computeCaretAnchorLeft(currentTrigger.caretRect, rect, SUGGEST_WIDTH),
			top: currentTrigger.caretRect.top - rect.top + lineHeight + 6
		};
	});

	function pickSuggestion(item: SuggestionItem) {
		if (!currentTrigger || !editor) return;
		switch (item.kind) {
			case 'file': {
				const badge = createFileBadgeElement(item.item.path);
				editor.replaceTrigger(badge, currentTrigger);
				break;
			}
			case 'reference': {
				const selected = item.category === 'attachment'
					? attachments.find((a: ComposerAttachment) => String(a.id) === item.id)
					: undefined;
				editor.replaceTrigger(null, currentTrigger);
				if (selected) editor.insertAttachment(selected.id, { forceInline: true });
				else editor.insertReference(item.label, item.wire);
				break;
			}
			case 'cmd': {
				const badge = createCommandBadgeElement(item.command.name);
				editor.replaceTrigger(badge, currentTrigger);
				break;
			}
			case 'project': {
				editor.replaceTrigger(null, currentTrigger);
				const foundProj = sources.projects.find((p: CompanionSuggestSources['projects'][number]) => (p.path ?? p.name) === item.value);
				onSelectProject?.({
					name: foundProj?.name ?? item.label,
					label: item.label,
					hue: item.hue,
					path: foundProj?.path
				});
				break;
			}
			case 'directive': {
				editor.replaceTrigger(null, currentTrigger);
				const dirItem = item as SuggestionItem & { id?: string; hint?: string };
				onAddDirective?.({
					id: dirItem.id ?? item.value,
					name: item.label,
					tag: dirItem.hint ?? `/${item.value}`
				});
				break;
			}
			case 'role': {
				editor.replaceTrigger(null, currentTrigger);
				onSelectRole?.({
					kind: 'role',
					value: item.value,
					label: item.label,
					hue: item.hue
				});
				break;
			}
			case 'model': {
				editor.replaceTrigger(null, currentTrigger);
				onSelectRole?.({
					kind: 'model',
					value: item.value,
					label: item.label
				});
				break;
			}
		}
		currentTrigger = null;
	}

	// L'incolla non passa dal cursore: ogni token completo del frammento diventa
	// lo stesso badge che la palette avrebbe inserito scrivendolo.
	function preparePaste(text: string): ComposerSegment[] | null {
		const resolved = resolvePastedTokens(
			text,
			{
				projects: sources.projects,
				directives: sources.directives.flatMap((d: CompanionSuggestSources['directives'][number]) => {
					const id = d.id ?? d.value;
					if (!id) return [];
					return [{ id, name: d.label, tag: d.hint ?? (d.value ? `/${d.value}` : undefined) }];
				}),
				roles: sources.roles,
				models: sources.models.map((model: CompanionSuggestSources['models'][number]) => ({
					value: model.value,
					label: model.label
				})),
				commands: sources.commands ?? []
			},
			{ triggers: ['@', '#', '/', '!'], liftDirectives: true }
		);
		if (!resolved.changed) return null;
		if (resolved.project) onSelectProject?.(resolved.project);
		for (const directive of resolved.directives) onAddDirective?.(directive);
		if (resolved.role) onSelectRole?.(resolved.role);
		return resolved.segments;
	}

	function handleEditorKeydown(e: KeyboardEvent): boolean {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			e.stopPropagation();
			if (e.repeat) return true;
			currentTrigger = null;
			onSave();
			return true;
		}
		if (!currentTrigger) return false;
		// Escape chiude la palette anche quando e' vuota: mai la finestra nello
		// stesso gesto.
		if (e.key === 'Escape') {
			e.preventDefault();
			editor?.dismissCurrentTrigger(currentTrigger);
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

	function handleShellClick(e: MouseEvent) {
		// La sagoma intera porta il fuoco nell'editor, salvo i controlli e i badge.
		if ((e.target as HTMLElement).closest('button, .chat-badge, [contenteditable="true"]')) return;
		editor?.focusEnd();
	}
</script>

<svelte:window bind:innerHeight={windowHeight} />

<section class="quick-task-section">
	<div
		class="composer-area"
		role="group"
		aria-label={m.companion_composer_aria()}
		{...dropHandlers}
	>
		{#if panelVisible && currentTrigger}
			<SuggestPanel
				kind={currentTrigger.kind}
				query={currentTrigger.query}
				items={suggestItems}
				selectedIndex={suggestIndex}
				left={suggestAnchor.left}
				bottom={0}
				top={suggestAnchor.top}
				emptyMessage={fileNeedsProject ? m.companion_file_mention_no_project() : undefined}
				onPick={pickSuggestion}
				onHover={(index) => (suggestIndex = index)}
			/>
		{/if}

		<!-- Il clic sulla sagoma porta il fuoco nell'editor: comodita' del puntatore,
		     la tastiera ci arriva gia' con Tab. -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<div
			class="composer-shell"
			class:dragging={isDragging}
			bind:this={shellEl}
			role="presentation"
			style:--editor-min-height="{windowHeight >= 700 ? '48px' : '24px'}"
			onclick={handleShellClick}
		>
			<ComposerCollection
				bind:this={collection}
				bind:attachments
				{segments}
				getComposerText={() => editor?.getWireText() ?? ''}
				onMention={(text) => editor?.insertPlainText(text)}
				onInsert={(id) => editor?.insertAttachment(id, { forceInline: true })}
				onError={onAttachmentError}
			/>

			<ComposerEditor
				bind:this={editor}
				{attachments}
				onAttachmentClick={(id, anchor) => collection?.open(id, anchor)}
				onMissingImage={onOpenFileDialog}
				placeholder={m.companion_composer_placeholder()}
				ariaLabel={m.companion_composer_aria()}
				triggers={['@', '#', '/', '!']}
				submitWithModifier={true}
				onSend={() => onSave()}
				onFilesPaste={(files) => void addFiles(files)}
				onPreparePaste={preparePaste}
				onTriggerChange={(trigger) => (currentTrigger = trigger)}
				onKeydownFilter={handleEditorKeydown}
				onInput={() => {
					segments = editor?.getSegments() ?? [];
					onInput();
				}}
			/>

			<div class="composer-toolbar">
				<div class="composer-toolbar-left">
					<Tooltip text={m.companion_attach_images()} placement="top">
						<button
							type="button"
							class="composer-icon-btn"
							aria-label={m.companion_attach_images()}
							onclick={onOpenFileDialog}
						>
							<IconAttach />
						</button>
					</Tooltip>
					<Tooltip text={m.chat_v2_composer_mention_title()} placement="top">
						<button
							type="button"
							class="composer-icon-btn"
							aria-label={m.chat_v2_composer_mention_title()}
							onclick={() => editor?.insertTrigger('@')}
						>
							<IconAt />
						</button>
					</Tooltip>
				</div>
				<span class="composer-divider" aria-hidden="true"></span>
				<div class="token-hints">
					{#each TOKEN_HINTS as hint (hint.char)}
						<Tooltip text={hint.tooltip} placement="top">
							<button
								type="button"
								class="ui-chip token-hint"
								aria-label={`${hint.char} ${hint.label}`}
								onclick={() => editor?.insertTrigger(hint.char)}
							>
								<span class="token-char">{hint.char}</span>
								<span class="token-hint-label">{hint.label}</span>
							</button>
						</Tooltip>
					{/each}
				</div>
				<div class="composer-toolbar-end">
					<div class="composer-metadata-badges" role="list">
						{#if selectedProject}
							<span
								class="chat-badge chat-badge--project metadata-badge"
								style:--badge-h={selectedProject.hue}
								role="listitem"
								transition:badgeReveal
							>
								<span class="chat-badge-dot"></span>
								<span class="chat-badge-name">{selectedProject.name}</span>
								<button
									type="button"
									class="metadata-badge-remove"
									aria-label={m.companion_card_close_title()}
									onclick={(e) => { e.stopPropagation(); onRemoveProject?.(); }}
								>
									<IconClose />
								</button>
							</span>
						{:else if destinationName}
							<span class="capture-destination" role="listitem" transition:badgeReveal>
								<span class="capture-destination-text">
									{m.companion_destination_queue({ project: destinationName })}
								</span>
							</span>
						{/if}

						{#each selectedDirectives as directive (directive.id)}
							<span class="chat-badge chat-badge--cmd metadata-badge" role="listitem" transition:badgeReveal>
								<span class="chat-badge-name">{directive.tag ?? `/${directive.name}`}</span>
								<button
									type="button"
									class="metadata-badge-remove"
									aria-label={m.companion_card_close_title()}
									onclick={(e) => { e.stopPropagation(); onRemoveDirective?.(directive.id); }}
								>
									<IconClose />
								</button>
							</span>
						{/each}

						{#if selectedRole}
							<span
								class="chat-badge chat-badge--role metadata-badge"
								style:--badge-h={selectedRole.hue}
								role="listitem"
								transition:badgeReveal
							>
								{#if selectedRole.hue !== undefined}
									<span class="chat-badge-dot" class:is-default={selectedRole.value === 'default'}></span>
								{/if}
								<span class="chat-badge-name">!{selectedRole.label}</span>
								<button
									type="button"
									class="metadata-badge-remove"
									aria-label={m.companion_card_close_title()}
									onclick={(e) => { e.stopPropagation(); onRemoveRole?.(); }}
								>
									<IconClose />
								</button>
							</span>
						{/if}
					</div>
					<Tooltip text={m.ui_companionview_salva_il_task_invio_maiusc_invio_va_7235()} placement="top">
						<button
							type="button"
							class="ui-button ui-button-primary action-submit"
							disabled={!canSave}
							aria-label={m.companion_add_to_queue()}
							onclick={() => onSave()}
						>
							<IconArrowUp />
							<span>{m.companion_add_to_queue()}</span>
						</button>
					</Tooltip>
				</div>
			</div>

			{#if isDragging}
				<div class="composer-drop-overlay" aria-hidden="true">
					<IconAttach />
					<span>{m.companion_drop_overlay()}</span>
				</div>
			{/if}
		</div>
	</div>

	<div class="composer-notes" aria-live="polite">
		{#if statusText}
			<p class="composer-note" transition:trayFold>
				<StatusMark status="running" />
				<span class="text-shimmer">{statusText}</span>
			</p>
		{/if}
		{#if successNotice}
			<p class="composer-note" transition:trayFold>
				<span class="note-icon success"><IconCircleCheck /></span>
				<span>{successNotice}</span>
			</p>
		{/if}
		{#each errors as error (error)}
			<p class="composer-note" transition:trayFold>
				<span class="note-icon danger"><IconCircleAlert /></span>
				<span>{error}</span>
			</p>
		{/each}
		{#each previewNotes as note (note)}
			<p class="composer-note muted" transition:trayFold>
				<span class="note-icon warn"><IconWarning /></span>
				<span>{note}</span>
			</p>
		{/each}
	</div>
</section>

<style>
	.composer-metadata-badges {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-1);
		min-width: 0;
		max-width: 100%;
	}

	/* Pillole in linea nella barra: stesso corpo dei controlli, lettura UI
	   invece del mono dei badge nel testo. Il raggio pieno e il tocco da 28 px
	   tengono il pulsante di rimozione comodo anche a finestra stretta. */
	.metadata-badge {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		max-width: min(220px, 100%);
		margin: 0;
		padding: 0 var(--space-1) 0 10px;
		border-radius: var(--radius-full);
		font-family: var(--font-ui);
		font-size: var(--text-label);
		font-weight: 500;
		line-height: 1.4;
		vertical-align: baseline;
		user-select: none;
		white-space: nowrap;
	}

	.metadata-badge-remove {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 18px;
		height: 18px;
		padding: 0;
		margin-left: 0;
		border: none;
		background: transparent;
		color: inherit;
		opacity: 0.65;
		cursor: pointer;
		border-radius: var(--radius-full);
		--icon-size: 11px;
		transition: opacity var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out),
			scale var(--dur-fast) var(--ease-out);
	}

	.metadata-badge-remove:hover {
		opacity: 1;
		background: color-mix(in oklch, currentColor 15%, transparent);
	}

	@media (prefers-reduced-motion: no-preference) {
		.metadata-badge-remove:active {
			scale: 0.9;
		}
	}
</style>
