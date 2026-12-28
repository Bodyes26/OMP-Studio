<!--
  Palette di apertura rapida (C-9, COM-012).

  Non e' una finestra del sistema e non ha un velo: e' la stessa famiglia
  della palette `@`, in cima alla vista, con la ricerca sui file del progetto.
  Un percorso assoluto digitato (`/`, `~/`, `C:/`) diventa il comando «Sfoglia»
  e apre lo sfogliatore di Studio nello stesso pannello.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { loadProjectFiles, type RankedFileItem } from '#lib/agent/fileMention.ts';
	import { joinProjectPath, normalizeProjectPath, pathKey } from '#lib/utils/paths.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { IconSearch } from '#lib/icons.ts';
	import { matchBands } from '#lib/matchBands.ts';
	import { looseHits } from '#lib/textHits.ts';
	import type { MachineId } from '#lib/backend/ipc.ts';
	import PathBrowser from '#lib/ui/PathBrowser.svelte';
	import {
		absolutePathForBrowse,
		isAbsolutePathQuery,
		rankQuickOpenFiles
	} from '#lib/stores/quickOpen.ts';

	let {
		machine,
		projectRoot,
		recent = [],
		onOpen,
		onClose
	}: {
		/** Macchina del progetto attivo: i file si leggono sul suo disco. */
		machine: MachineId;
		/** Radice della copia attiva; vuota quando nessun progetto e' aperto. */
		projectRoot: string;
		/** Tab aperti, dal piu' recente al piu' vecchio. */
		recent?: readonly string[];
		/**
		 * Scelta: `path` e' assoluto, `rel` e' l'identita' dentro il progetto
		 * (null quando si viene dallo sfogliatore). L'ospite apre il file sulla
		 * copia giusta: rel per il progetto, percorso per l'ingresso esterno.
		 */
		onOpen: (selection: { path: string; rel: string | null }) => void;
		onClose: () => void;
	} = $props();

	let query = $state('');
	let files = $state<string[]>([]);
	let loading = $state(false);
	let index = $state(0);
	let browsePath = $state<string | null>(null);
	let panelEl = $state<HTMLDivElement | null>(null);

	const matches = $derived(rankQuickOpenFiles(query, files, recent));
	const showsBrowse = $derived(isAbsolutePathQuery(query));
	/** Testo gia' pronto per `fs_browse`: `~` resta perche' il backend la risolve. */
	const browseTarget = $derived(absolutePathForBrowse(query));
	const rowCount = $derived(matches.length + (showsBrowse ? 1 : 0));

	onMount(() => {
		if (!projectRoot) return;
		let disposed = false;
		loading = true;
		void loadProjectFiles(projectRoot, machine)
			.then((list) => {
				if (!disposed) files = list;
			})
			.finally(() => {
				if (!disposed) loading = false;
			});
		return () => {
			disposed = true;
		};
	});

	// Una lista piu' corta non deve lasciare il cursore oltre la fine.
	$effect(() => {
		if (index > rowCount - 1) index = Math.max(0, rowCount - 1);
	});

	// La riga a fuoco resta visibile anche con otto risultati e finestre basse.
	$effect(() => {
		const row = index;
		const node = panelEl;
		if (!node) return;
		node.querySelector<HTMLElement>(`[data-row="${row}"]`)?.scrollIntoView({ block: 'nearest' });
	});

	// Passando allo sfogliatore il fuoco va al suo campo percorso: e' la
	// continuazione di cio' che l'utente stava scrivendo.
	$effect(() => {
		if (browsePath === null) return;
		requestAnimationFrame(() => {
			panelEl?.querySelector<HTMLInputElement>('input[type="text"]')?.focus();
		});
	});

	// Clic fuori: la palette si chiude come un popover, senza un velo che
	// intercetti la pagina.
	$effect(() => {
		const node = panelEl;
		if (!node) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (!target || node.contains(target)) return;
			onClose();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => document.removeEventListener('pointerdown', onPointerDown, true);
	});

	function move(delta: number): void {
		if (rowCount === 0) return;
		index = (index + delta + rowCount) % rowCount;
	}

	function openHit(hit: RankedFileItem): void {
		if (!projectRoot) return;
		onOpen({ path: joinProjectPath(projectRoot, hit.path), rel: hit.path });
	}

	/** Percorso assoluto dentro il progetto: lo sfogliatore puo' portare anche li'. */
	function relWithinProject(path: string): string | null {
		if (!projectRoot) return null;
		const root = normalizeProjectPath(projectRoot);
		const target = normalizeProjectPath(path);
		const separator = root.includes('\\') ? '\\' : '/';
		const prefix = root.endsWith(separator) ? root : root + separator;
		// Le maiuscole non contano solo nella forma Windows.
		const inside = separator === '\\' ? target.toLowerCase().startsWith(prefix.toLowerCase()) : target.startsWith(prefix);
		if (!inside) return null;
		const rel = target.slice(prefix.length).replace(/\\/g, '/');
		return rel || null;
	}

	function activate(row: number): void {
		if (showsBrowse && row === 0) {
			browsePath = browseTarget;
			return;
		}
		const hit = matches[row - (showsBrowse ? 1 : 0)];
		if (hit) openHit(hit);
	}

	function handleKeydown(event: KeyboardEvent): void {
		// Durante la composizione di un IME Invio conferma il testo, non la riga.
		if (event.isComposing) return;
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				move(1);
				break;
			case 'ArrowUp':
				event.preventDefault();
				move(-1);
				break;
			case 'Home':
				event.preventDefault();
				index = 0;
				break;
			case 'End':
				event.preventDefault();
				index = Math.max(0, rowCount - 1);
				break;
			case 'Enter':
				event.preventDefault();
				// Ctrl+Invio aprirebbe a lato: l'editor di Studio non ha una
				// seconda superficie, quindi apre come Invio invece di fingere.
				activate(index);
				break;
		}
	}

	function emptyText(): string {
		if (loading) return m.path_browser_loading();
		if (!projectRoot) return m.quick_open_no_project();
		return m.quick_open_empty();
	}
</script>

<div
	bind:this={panelEl}
	class="quick-open rv-lift {browsePath !== null ? 'quick-open-browse' : ''}"
	role="dialog"
	aria-label={m.quick_open_title()}
	use:trapFocus={{ onEscape: onClose, initialFocus: '.quick-open-input' }}
>
	{#if browsePath !== null}
		<PathBrowser
			mode="files"
			machine={machine}
			startPath={browsePath}
			actionLabel={m.quick_open_open()}
			height={320}
			onSelect={(selection) => {
				const first = selection.paths[0];
				if (!first) return;
				// Il percorso diventa relativo al progetto solo se viene dal
				// disco di quel progetto; da un'altra macchina resta esterno.
				const rel = selection.machine === machine ? relWithinProject(first) : null;
				onOpen({ path: first, rel });
			}}
			onCancel={onClose}
		/>
	{:else}
		<div class="quick-open-search">
			<span class="quick-open-search-icon" aria-hidden="true"><IconSearch /></span>
			<input
				class="quick-open-input"
				type="text"
				spellcheck="false"
				autocomplete="off"
				placeholder={m.quick_open_placeholder()}
				aria-label={m.quick_open_placeholder()}
				role="combobox"
				aria-expanded="true"
				aria-controls="quick-open-list"
				aria-autocomplete="list"
				aria-activedescendant={rowCount > 0 ? `quick-open-row-${index}` : undefined}
				value={query}
				oninput={(event) => {
					query = event.currentTarget.value;
					index = 0;
				}}
				onkeydown={handleKeydown}
			/>
		</div>

		<div class="quick-open-list" id="quick-open-list" role="listbox" aria-label={m.quick_open_list()} aria-busy={loading}>
			{#if rowCount > 0}
				{#if showsBrowse}
					<button
						type="button"
						role="option"
						aria-selected={index === 0}
						id="quick-open-row-0"
						data-row="0"
						class="quick-open-row browse ui-press"
						class:active={index === 0}
						onmousedown={(event) => event.preventDefault()}
						onmouseenter={() => (index = 0)}
						onclick={() => {
							browsePath = browseTarget;
						}}
					>
						<span class="quick-open-name">{m.quick_open_browse({ path: browseTarget })}</span>
					</button>
				{/if}
				{#if matches.length > 0}
					<div class="quick-open-section">
						{m.quick_open_project_files()}
					</div>
				{/if}
				{#each matches as hit, offset (hit.path)}
					{@const row = offset + (showsBrowse ? 1 : 0)}
					<button
						type="button"
						role="option"
						aria-selected={index === row}
						id={`quick-open-row-${row}`}
						data-row={row}
						class="quick-open-row ui-press"
						class:active={index === row}
						onmousedown={(event) => event.preventDefault()}
						onmouseenter={() => (index = row)}
						onclick={() => openHit(hit)}
					>
						<span class="quick-open-name" use:matchBands={looseHits(query, hit.name)}>{hit.name}</span>
						<span class="quick-open-path" use:matchBands={looseHits(query, hit.dir)}>{hit.dir}</span>
					</button>
				{/each}
			{/if}
		</div>

		{#if rowCount === 0}
			<p class="quick-open-empty" role="status">{emptyText()}</p>
		{/if}

		<div class="quick-open-foot">
			<span>{m.quick_open_hint()}</span>
		</div>
	{/if}
</div>

<style>
	.quick-open {
		/* Ingresso da menu (150 ms, 3 px): una palette che serve a digitare
		   non puo' aspettare la rivelazione lenta della chat. */
		--dur: var(--dur-menu);
		--blur: 3px;
		position: fixed;
		top: 12vh;
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-dialog);
		width: min(560px, calc(100vw - 32px));
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		overflow: hidden;
	}

	.quick-open-browse {
		width: min(680px, calc(100vw - 32px));
	}

	.quick-open-search {
		position: relative;
		display: flex;
		flex: none;
		margin: var(--space-2);
	}

	.quick-open-search-icon {
		position: absolute;
		left: 10px;
		top: 50%;
		transform: translateY(-50%);
		display: flex;
		color: var(--ink-faint);
		--icon-size: 13px;
		pointer-events: none;
	}

	.quick-open-input {
		/* Tutta la larghezza del campo: il riquadro e' la superficie di ricerca,
		   non un controllo appoggiato dentro un contenitore. */
		flex: 1;
		width: 100%;
		margin: 0;
		padding: 8px 10px 8px 31px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		transition: border-color var(--dur-gesture) var(--ease-out);
	}

	.quick-open-input::placeholder {
		color: var(--ink-faint);
		opacity: 1;
	}

	.quick-open-input:focus {
		border-color: var(--brand);
	}

	.quick-open-list {
		display: flex;
		flex-direction: column;
		min-height: 0;
		max-height: min(380px, 46vh);
		overflow-y: auto;
		/* Lo scorrimento delle voci non si propaga alla pagina sotto la palette. */
		overscroll-behavior: contain;
		padding: 0 var(--space-1) var(--space-1);
	}

	.quick-open-section {
		padding: 6px 8px 2px;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}

	.quick-open-row {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		padding: 6px 8px;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		text-align: left;
		cursor: pointer;
	}

	.quick-open-row.active {
		background: var(--bg-hover);
	}

	/* La pressione si vede subito, come nelle righe dei menu contestuali. */
	.quick-open-row:active {
		background: var(--bg-active);
	}

	.quick-open-row.browse {
		color: var(--ink-muted);
	}

	.quick-open-name {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.quick-open-path {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
	}

	.quick-open-empty {
		margin: 0;
		padding: var(--space-4);
		color: var(--ink-faint);
		font-size: var(--text-xs);
		text-align: center;
	}

	.quick-open-foot {
		flex: none;
		padding: 5px 12px;
		border-top: 1px solid var(--line);
		background: var(--bg-base);
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}
</style>
