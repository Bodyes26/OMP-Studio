<!--
  Sfogliatore di Studio (C-P3, D-C5).

  Blocco incorporabile: nessun velo e nessuna finestra propria. L'ospite lo
  mette in un popover, sotto un campo o dentro un passo della configurazione,
  e riceve la scelta con `onSelect`. La macchina si sceglie qui perche' lo
  stesso percorso vale solo sul disco che lo contiene.
-->
<script module lang="ts">
	// Id univoci per `aria-activedescendant`: piu' sfogliatori possono vivere
	// nella stessa pagina (palette, impostazioni, selettore progetti).
	let instances = 0;
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import {
		IconArrowUp,
		IconCheck,
		IconChevronRight,
		IconEyeOff,
		IconFile,
		IconFolder,
		IconRefresh,
		IconViewPreview
	} from '#lib/icons.ts';
	import {
		PathBrowser as PathBrowserState,
		type BrowseEntry,
		type BrowseShortcut,
		type PathBrowserMode,
		type PathBrowserSelection
	} from '#lib/stores/pathBrowser.svelte.ts';

	let {
		mode = 'folders',
		multiple = false,
		machine = LOCAL_MACHINE,
		startPath = '',
		actionLabel,
		height = 300,
		showMachine = true,
		filter,
		onSelect,
		onCancel
	}: {
		/** `folders` entra nelle cartelle e conferma quella corrente; `files` sceglie file. */
		mode?: PathBrowserMode;
		/** In modalita' file: piu' percorsi insieme, con le caselle. */
		multiple?: boolean;
		machine?: MachineId;
		startPath?: string;
		/** Etichetta dell'azione primaria, decisa dalla superficie ospite. */
		actionLabel: string;
		/** Altezza del blocco: numero in px oppure una misura CSS (`100%`). */
		height?: number | string;
		/** Nasconde solo il selettore (Impostazioni, primo avvio): `machine` resta quella passata. */
		showMachine?: boolean;
		/** Filtro dell'ospite sui file (tipi accettati, COM-017): le cartelle restano sempre. */
		filter?: (entry: BrowseEntry) => boolean;
		onSelect?: (selection: PathBrowserSelection) => void;
		onCancel?: () => void;
	} = $props();

	// Lo store nasce una volta con la configurazione dell'ospite: modo,
	// selezione e filtro non cambiano durante la vita del blocco.
	const browser = untrack(() => new PathBrowserState({
		mode,
		multiple,
		machine,
		filter,
		machineName: (id) =>
			id === LOCAL_MACHINE
				? linkStore.status.name || m.path_browser_this_machine()
				: linkStore.machineFor(id)?.name ?? id
	}));
	const listId = `path-browser-${++instances}`;

	interface MachineOption {
		id: MachineId;
		name: string;
		online: boolean;
	}

	const machines = $derived.by<MachineOption[]>(() => {
		const list: MachineOption[] = [
			{ id: LOCAL_MACHINE, name: m.path_browser_this_machine(), online: true }
		];
		for (const peer of linkStore.status.peers) {
			if (!peer.online || !peer.compatible) continue;
			list.push({ id: peer.id, name: peer.name, online: true });
		}
		if (!list.some((entry) => entry.id === browser.machine)) {
			const peer = linkStore.machineFor(browser.machine);
			list.push({
				id: browser.machine,
				name: peer ? m.path_browser_offline({ machine: peer.name }) : browser.machine,
				online: false
			});
		}
		return list;
	});

	const currentPeer = $derived(
		browser.machine === LOCAL_MACHINE ? null : linkStore.machineFor(browser.machine)
	);
	const glyphKind = $derived<'here' | 'remote' | 'offline'>(
		browser.machine === LOCAL_MACHINE ? 'here' : currentPeer?.online ? 'remote' : 'offline'
	);

	let listElement = $state<HTMLDivElement | null>(null);

	onMount(() => {
		void browser.open(machine, startPath || startPathFor(machine));
	});

	// La riga a fuoco deve restare visibile anche con cinquanta elementi; una
	// cartella nuova riparte dalla cima invece di conservare lo scorrimento.
	$effect(() => {
		const listing = browser.path;
		const index = browser.cursor;
		const list = listElement;
		if (!list) return;
		if (index === 0 && listing) {
			list.scrollTop = 0;
			return;
		}
		list.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
	});

	/** Dalla macchina la si sceglie dove ha senso partire, non dalla home locale. */
	function startPathFor(id: MachineId): string {
		// `startPath` e' un percorso della macchina di partenza, non di un'altra.
		if (id === machine && startPath) return startPath;
		if (id === LOCAL_MACHINE) return '';
		const host = linkStore.hosts[id];
		if (!host) return '';
		const project = host.projects.find((entry) => entry.canonicalProjectPath);
		return host.projectRoot || project?.canonicalProjectPath || '';
	}

	async function chooseMachine(id: MachineId): Promise<void> {
		await browser.open(id, startPathFor(id));
	}

	function shortcutLabel(shortcut: BrowseShortcut): string {
		switch (shortcut.kind) {
			case 'home': return m.path_browser_home();
			case 'desktop': return m.path_browser_desktop();
			case 'documents': return m.path_browser_documents();
			case 'downloads': return m.path_browser_downloads();
			case 'project': return shortcut.name || m.path_browser_projects();
			case 'drive': return m.path_browser_drive({ name: shortcut.name });
		}
	}

	function statusText(): string {
		if (browser.loading && !browser.path) return m.path_browser_loading();
		if (browser.mode === 'files') {
			if (browser.selectedCount === 0) return m.path_browser_selected_none();
			if (browser.selectedCount === 1) return m.path_browser_selected_one();
			return m.path_browser_selected_many({ count: browser.selectedCount });
		}
		return browser.path;
	}

	async function submitPath(event: KeyboardEvent): Promise<void> {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		await browser.submitPath();
	}

	function pathKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		// Un testo non ancora navigato si annulla; altrimenti Esc chiude la
		// superficie dell'ospite, come dal resto dello sfogliatore.
		if (browser.pathInput !== browser.path) {
			browser.resetPathInput();
			return;
		}
		onCancel?.();
	}

	async function listKeydown(event: KeyboardEvent): Promise<void> {
		// Le frecce spostano il cursore della lista, non quello di una riga:
		// il fuoco resta sul contenitore e `aria-activedescendant` annuncia la
		// riga corrente anche dopo un clic col mouse.
		if (event.key !== 'Escape' && event.key !== 'Tab') listElement?.focus();
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				browser.moveCursor(1);
				break;
			case 'ArrowUp':
				event.preventDefault();
				browser.moveCursor(-1);
				break;
			case 'Home':
				event.preventDefault();
				browser.moveCursorTo(0);
				break;
			case 'End':
				event.preventDefault();
				browser.moveCursorTo(browser.visibleEntries.length - 1);
				break;
			case 'PageDown':
				event.preventDefault();
				browser.moveCursor(8);
				break;
			case 'PageUp':
				event.preventDefault();
				browser.moveCursor(-8);
				break;
			case 'Enter':
			case 'ArrowRight':
				event.preventDefault();
				await browser.activate();
				break;
			case 'ArrowLeft':
			case 'Backspace':
				event.preventDefault();
				await browser.goParent();
				break;
			case ' ':
				event.preventDefault();
				{
					const entry = browser.visibleEntries[browser.cursor];
					if (entry) browser.toggle(entry);
				}
				break;
			case 'Escape':
				event.preventDefault();
				event.stopPropagation();
				onCancel?.();
				break;
		}
	}

	function confirm(): void {
		const selection = browser.confirm();
		if (selection) onSelect?.(selection);
	}
</script>

<div class="path-browser" style:height={typeof height === 'number' ? `${height}px` : height}>
	<div class="pb-top">
		{#if showMachine}
			<span class="pb-machine-glyph" aria-hidden="true"><MachineGlyph kind={glyphKind} size={12} /></span>
			<select
				class="ui-select pb-machine"
				aria-label={m.path_browser_machine()}
				value={browser.machine}
				onchange={(event) => void chooseMachine(event.currentTarget.value as MachineId)}
			>
				{#each machines as option (option.id)}
					<option value={option.id} disabled={!option.online}>{option.name}</option>
				{/each}
			</select>
		{/if}
		<input
			class="ui-input pb-path"
			type="text"
			spellcheck="false"
			autocomplete="off"
			aria-label={m.path_browser_path()}
			value={browser.pathInput}
			oninput={(event) => (browser.pathInput = event.currentTarget.value)}
			onkeydown={(event) => void submitPath(event)}
			onkeydowncapture={pathKeydown}
		/>
		<button
			type="button"
			class="pb-icon-button"
			aria-pressed={browser.showHidden}
			aria-label={browser.showHidden ? m.path_browser_hide_hidden() : m.path_browser_show_hidden()}
			title={browser.showHidden ? m.path_browser_hide_hidden() : m.path_browser_show_hidden()}
			onclick={() => {
				browser.showHidden = !browser.showHidden;
				browser.moveCursorTo(browser.cursor);
			}}
		>
			{#if browser.showHidden}<IconEyeOff />{:else}<IconViewPreview />{/if}
		</button>
	</div>

	{#if browser.completions.length > 0}
		<div class="pb-completions" role="group" aria-label={m.path_browser_completion()}>
			{#each browser.completions as completion (completion)}
				<button
					type="button"
					class="pb-completion"
					onclick={() => {
						browser.pathInput = `${completion}/`;
					}}
				>
					<IconFolder /><span>{completion}</span>
				</button>
			{/each}
		</div>
	{/if}

	{#if browser.shortcuts.length > 0}
		<div class="pb-shortcuts" role="group" aria-label={m.path_browser_shortcuts()}>
			{#each browser.shortcuts as shortcut (shortcut.path)}
				<button type="button" class="ui-chip pb-shortcut" onclick={() => void browser.goShortcut(shortcut)}>
					{shortcutLabel(shortcut)}
				</button>
			{/each}
		</div>
	{/if}

	<nav class="pb-crumbs" aria-label={m.path_browser_breadcrumbs()}>
		<button
			type="button"
			class="pb-crumb pb-up"
			disabled={!browser.parent}
			title={m.path_browser_parent()}
			aria-label={m.path_browser_parent()}
			onclick={() => void browser.goParent()}
		>
			<IconArrowUp />
		</button>
		{#each browser.breadcrumbs as crumb, index (crumb.path)}
			{#if index > 0}<span class="pb-crumb-sep" aria-hidden="true">/</span>{/if}
			<button
				type="button"
				class="pb-crumb"
				aria-label={m.path_browser_go({ name: crumb.name })}
				onclick={() => void browser.go(crumb.path)}
			>
				{crumb.name}
			</button>
		{/each}
	</nav>

	{#if browser.error}
		<div class="pb-error" role="alert">
			<span class="pb-error-text">{browser.error}</span>
			<button type="button" class="pb-retry" onclick={() => void browser.retry()}>
				<IconRefresh /> {m.path_browser_retry()}
			</button>
		</div>
	{/if}

	{#if browser.mode === 'files' && !browser.filesAllowed}
		<p class="pb-note">{m.path_browser_only_folders()}</p>
	{/if}

	<div
		class="pb-list"
		bind:this={listElement}
		role="listbox"
		tabindex="0"
		aria-busy={browser.loading}
		aria-label={m.path_browser_list()}
		aria-multiselectable={browser.mode === 'files' && browser.multiple}
		aria-activedescendant={browser.visibleEntries.length > 0
			? `${listId}-${Math.min(browser.cursor, browser.visibleEntries.length - 1)}`
			: undefined}
		onkeydown={(event) => void listKeydown(event)}
	>
		{#if browser.visibleEntries.length === 0}
			<p class="pb-empty">
				{browser.loading ? m.path_browser_loading() : m.path_browser_empty()}
			</p>
		{:else}
			{#each browser.visibleEntries as entry, index (entry.path)}
				<button
					type="button"
					class="pb-row"
					class:dir={entry.isDir}
					class:sel={browser.isSelected(entry)}
					class:cursor={index === browser.cursor}
					class:hidden-entry={entry.hidden}
					class:file={!entry.isDir}
					role="option"
					tabindex="-1"
					id={`${listId}-${index}`}
					aria-selected={browser.isSelected(entry)}
					data-index={index}
					onclick={() => {
						listElement?.focus();
						void browser.choose(entry);
					}}
				>
					{#if browser.mode === 'files'}
						{#if entry.isDir}
							<span class="pb-check" aria-hidden="true"></span>
						{:else}
							<span class="pb-check" class:on={browser.isSelected(entry)} aria-hidden="true">
								{#if browser.isSelected(entry)}<IconCheck />{/if}
							</span>
						{/if}
					{/if}
					<span class="pb-entry-icon" aria-hidden="true">
						{#if entry.isDir}<IconFolder />{:else}<IconFile />{/if}
					</span>
					<span class="pb-name">{entry.name}</span>
					{#if entry.isGitRepo}
						<span class="pb-git" title={m.path_browser_git_repo()}>{m.path_browser_git()}</span>
					{/if}
					{#if entry.isDir}
						<span class="pb-enter" aria-hidden="true"><IconChevronRight /></span>
					{/if}
				</button>
			{/each}
		{/if}
	</div>

	<div class="pb-foot">
		<span class="pb-status" title={statusText()}>{statusText()}</span>
		<button type="button" class="ui-button ui-button-ghost" onclick={() => onCancel?.()}>
			{m.common_cancel()}
		</button>
		<button
			type="button"
			class="ui-button ui-button-primary"
			disabled={!browser.canConfirm}
			onclick={confirm}
		>
			{actionLabel}{#if browser.multiple && browser.mode === 'files' && browser.selectedCount > 0} {browser.selectedCount}{/if}
		</button>
	</div>
</div>

<style>
	.path-browser {
		display: flex;
		flex-direction: column;
		min-height: 0;
		color: var(--ink);
		font-family: var(--font-ui);
		--icon-size: 14px;
	}

	.pb-top {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px;
		border-bottom: 1px solid var(--line);
	}

	.pb-machine-glyph {
		display: grid;
		place-items: center;
		flex: none;
		color: var(--ink-faint);
	}

	.pb-machine {
		flex: none;
		max-width: 34%;
		height: 26px;
		font-size: var(--text-caption);
	}

	.pb-path {
		flex: 1;
		min-width: 0;
		height: 26px;
		padding: 0 var(--space-2);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}

	.pb-icon-button {
		display: grid;
		place-items: center;
		flex: none;
		width: 26px;
		height: 26px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: none;
		color: var(--ink-faint);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}

	.pb-icon-button:hover,
	.pb-icon-button[aria-pressed='true'] {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pb-completions {
		display: flex;
		flex-direction: column;
		padding: 4px;
		border-bottom: 1px solid var(--line);
		background: var(--bg-raised);
	}

	.pb-completion {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 5px 8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--ink-muted);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		text-align: left;
		cursor: pointer;
	}

	.pb-completion span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pb-completion:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pb-shortcuts {
		display: flex;
		gap: 4px;
		padding: 6px 8px 0;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.pb-shortcuts::-webkit-scrollbar {
		display: none;
	}

	.pb-shortcut {
		flex: none;
		white-space: nowrap;
	}

	.pb-crumbs {
		display: flex;
		align-items: center;
		gap: 1px;
		padding: 5px 8px;
		overflow-x: auto;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		scrollbar-width: none;
	}

	.pb-crumbs::-webkit-scrollbar {
		display: none;
	}

	.pb-crumb {
		flex: none;
		max-width: 180px;
		padding: 1px 4px;
		overflow: hidden;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.pb-crumb:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.pb-crumb:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.pb-up {
		display: grid;
		place-items: center;
		padding: 2px;
	}

	.pb-crumb-sep {
		color: var(--ink-faint);
	}

	.pb-error {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		margin: 0 8px 4px;
		padding: 6px 8px;
		border: 1px solid color-mix(in oklch, var(--danger) 40%, var(--line));
		border-radius: var(--radius-md);
		background: color-mix(in oklch, var(--danger) 8%, transparent);
		color: var(--ink);
		font-size: var(--text-caption);
	}

	.pb-error-text {
		flex: 1;
		min-width: 0;
	}

	.pb-retry {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink);
		font: inherit;
		font-weight: 550;
		cursor: pointer;
	}

	.pb-note {
		margin: 0 8px 4px;
		padding: 5px 8px;
		border-radius: var(--radius-md);
		background: var(--bg-hover);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: 1.45;
	}

	.pb-list {
		flex: 1;
		min-height: 0;
		padding: 4px;
		overflow: auto;
		outline: none;
		scrollbar-gutter: stable;
	}

	.pb-list:focus-visible {
		box-shadow: inset 0 0 0 1px var(--brand);
		border-radius: var(--radius-md);
	}

	.pb-row {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		box-sizing: border-box;
		padding: 6px 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: default;
		outline: none;
	}

	.pb-row:hover {
		background: var(--bg-hover);
	}

	.pb-list:focus-within .pb-row.cursor {
		background: var(--bg-hover);
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}

	.pb-row.sel {
		background: color-mix(in oklab, var(--brand) 7%, transparent);
		box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--brand) 28%, transparent);
	}

	.pb-row.hidden-entry {
		opacity: 0.55;
	}

	.pb-check {
		display: grid;
		place-items: center;
		flex: none;
		width: 14px;
		height: 14px;
		border-radius: var(--radius-sm);
		--icon-size: 10px;
	}

	.pb-check.on {
		border: 1px solid var(--brand);
		background: var(--brand);
		color: var(--on-brand);
	}

	.pb-row.file:not(.sel) .pb-check {
		border: 1px solid var(--ink-faint);
		background: var(--bg-sunken);
	}

	.pb-entry-icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 16px;
		color: var(--ink-faint);
	}

	.pb-row.dir .pb-entry-icon {
		color: var(--ink-muted);
	}

	.pb-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-body);
	}

	.pb-row.dir .pb-name {
		font-weight: 500;
	}

	.pb-git {
		flex: none;
		padding: 0 5px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
		font-family: var(--font-ui);
		font-size: 10.5px;
		font-weight: 500;
		line-height: 1.5;
	}

	.pb-enter {
		display: grid;
		place-items: center;
		flex: none;
		color: var(--ink-faint);
	}

	.pb-empty {
		margin: 0;
		padding: 10px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}

	.pb-foot {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px;
		border-top: 1px solid var(--line);
		border-radius: 0 0 var(--radius-lg) var(--radius-lg);
	}

	.pb-status {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: 11.5px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pb-foot .ui-button {
		flex: none;
	}
</style>
