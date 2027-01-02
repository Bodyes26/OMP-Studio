<!--
  SmartTable.svelte — Intelligent UI: Tabella dati dinamica.
  Supporta:
  - Ricerca full-text rapida
  - Ordinamento per colonna (alfabetico e numerico)
  - Paginazione automatica per tabelle lunghe
  - Esportazione istantanea in CSV e Markdown
-->
<script lang="ts">
	import { m } from '../../paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import type { Token } from '../markdown';
	import MarkdownInline from '../components/MarkdownInline.svelte';
	import { getContext, tick } from 'svelte';
	import MenuButton from '../../ui/MenuButton.svelte';
	import { chatPreview } from '#lib/backend/remotePreview.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { tableView, changePercent, type TableView } from './tableView.ts';
	import { inferTable } from './tableInference.ts';
	import { splitInlineText } from '../markdownReferences';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits } from '#lib/textHits.ts';
	import {
		IconSearch,
		IconArrowUp,
		IconArrowDown,
		IconCheck,
		IconMore,
		IconClose,
		IconChevronLeft,
		IconChevronRight
	} from '../../icons';

	export interface TableCellItem {
		text: string;
		tokens?: Token[];
		align?: 'left' | 'center' | 'right' | null;
	}

	let {
		header = [],
		rows = [],
		onOpenFile
	}: {
		header: TableCellItem[];
		rows: TableCellItem[][];
		onOpenFile?: (path: string) => void;
	} = $props();

	const ready = getContext<(() => boolean) | undefined>('assistant-table-ready');
	const source = chatPreview();
	let host = $state<HTMLElement>();
	let menu = $state(false);
	let searching = $state(false);
	let input = $state<HTMLInputElement>();
	let grid = $state(false);
	const data = $derived.by(() => {
		const labels = header.map(c => c.text);
		const values = rows.map(row => row.map(c => c.text));
		return { labels, values, view: tableView(labels, values) };
	});
	let inferred = $state<TableView>('grid');
	const automatic = $derived(data.view ?? inferred);
	const view = $derived(grid ? 'grid' : automatic);

	$effect(() => {
		const { labels, values, view: local } = data;
		inferred = 'grid';
		if (local || !ready?.() || !host) return;
		const machine = source?.().machine ?? LOCAL_MACHINE;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const observer = new IntersectionObserver(([entry]) => {
			clearTimeout(timer);
			if (!entry.isIntersecting) return;
			timer = setTimeout(() => {
				observer.disconnect();
				void inferTable(labels, values, machine, controller.signal).then(result => {
					if (!controller.signal.aborted) inferred = result;
				});
			}, 250);
		});
		observer.observe(host);
		return () => {
			controller.abort();
			clearTimeout(timer);
			observer.disconnect();
		};
	});

	async function toggleSearch() {
		menu = false;
		searching = !searching;
		searchQuery = '';
		currentPage = 0;
		await tick();
		input?.focus();
	}

	function resultMark(value: string) {
		const text = value.replace(/[*`]/g, '').trim();
		if (/^[\u2705✓\u274c✗⚠]/u.test(text)) return '';
		if (/\b(?:fallit[oi]|error[ei]?|failed|failure|errors)\b/i.test(text.replace(/\b0 (?:error[ei]?|errors|falliti|failed)\b/gi, ''))) return '×';
		return /\b(?:superat[ieoa]|passat[ieoa]|verificat[ieoa]|passed|success|ok)\b/i.test(text) ? '✓' : '';
	}

	let searchQuery = $state('');
	let sortCol = $state<number | null>(null);
	let sortAsc = $state(true);
	let currentPage = $state(0);
	const PAGE_SIZE = 10;

	let copiedFormat = $state<'csv' | 'md' | null>(null);

	const filteredRows = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return rows;
		return rows.filter((row) =>
			row.some((cell) => cell.text.toLowerCase().includes(q))
		);
	});

	/** Testo di una cella senza formattazione, link ne' riferimenti; altrimenti `null`. */
	function plainText(cell: TableCellItem): string | null {
		if (!cell.tokens) return cell.text;
		const [token, ...rest] = cell.tokens;
		if (!token || rest.length > 0 || token.type !== 'text' || ('tokens' in token && token.tokens?.length)) return null;
		const parts = splitInlineText(token.text);
		// Gli indirizzi locali diventano link sulle macchine remote.
		if (parts.length !== 1 || parts[0].type !== 'text' || /localhost|127\.0\.0\.1|\[::1\]/i.test(token.text)) return null;
		return token.text;
	}

	const sortedRows = $derived.by(() => {
		if (sortCol === null) return filteredRows;
		const col = sortCol;
		const asc = sortAsc;

		return [...filteredRows].sort((a, b) => {
			const textA = a[col]?.text?.trim() ?? '';
			const textB = b[col]?.text?.trim() ?? '';

			const numA = Number(textA.replace(/[^0-9.-]+/g, ''));
			const numB = Number(textB.replace(/[^0-9.-]+/g, ''));
			const isNum = !isNaN(numA) && !isNaN(numB) && textA !== '' && textB !== '';

			if (isNum) {
				return asc ? numA - numB : numB - numA;
			}
			// Ordinamento secondo la lingua dell'interfaccia, non quella di sistema.
			const collator = i18n.formatLocale;
			return asc ? textA.localeCompare(textB, collator) : textB.localeCompare(textA, collator);
		});
	});

	const totalPages = $derived(Math.ceil(sortedRows.length / PAGE_SIZE) || 1);
	const paginatedRows = $derived.by(() => {
		if (sortedRows.length <= PAGE_SIZE) return sortedRows;
		const start = currentPage * PAGE_SIZE;
		return sortedRows.slice(start, start + PAGE_SIZE);
	});

	function handleSort(colIdx: number) {
		if (sortCol === colIdx) {
			if (sortAsc) {
				sortAsc = false;
			} else {
				sortCol = null;
				sortAsc = true;
			}
		} else {
			sortCol = colIdx;
			sortAsc = true;
		}
		currentPage = 0;
	}

	function buildCsv(): string {
		const escape = (str: string) => `"${str.replace(/"/g, '""')}"`;
		const lines: string[] = [];
		lines.push(header.map((h) => escape(h.text)).join(','));
		for (const r of sortedRows) {
			lines.push(r.map((c) => escape(c.text)).join(','));
		}
		return lines.join('\n');
	}

	function buildMarkdown(): string {
		const cell = (text: string) => text.replace(/\|/g, '\\|');
		const lines: string[] = [];
		lines.push(`| ${header.map((h) => cell(h.text)).join(' | ')} |`);
		lines.push(`| ${header.map(() => '---').join(' | ')} |`);
		for (const r of sortedRows) {
			lines.push(`| ${r.map((c) => cell(c.text)).join(' | ')} |`);
		}
		return lines.join('\n');
	}

	async function copyCsv() {
		try {
			await navigator.clipboard.writeText(buildCsv());
			copiedFormat = 'csv';
			setTimeout(() => (copiedFormat = null), 2000);
		} catch {
			// Clipboard non disponibile
		}
	}

	async function copyMd() {
		try {
			await navigator.clipboard.writeText(buildMarkdown());
			copiedFormat = 'md';
			setTimeout(() => (copiedFormat = null), 2000);
		} catch {
			// Clipboard non disponibile
		}
	}

	function downloadCsv() {
		const csv = buildCsv();
		const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `table-export-${Date.now()}.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}
</script>

<div bind:this={host} class="smart" data-view={view}>
	<div class="actions">
		{#if copiedFormat}<span role="status" aria-label={m.diagram_copied()}><IconCheck /></span>{/if}
		<MenuButton open={menu} title={m.smart_table_menu()} align="right" width="max-content"
			onToggle={() => menu = !menu} onClose={() => menu = false}>
			{#snippet trigger()}<IconMore />{/snippet}
			{#snippet children()}
				<div class="options">
					{#if automatic !== 'grid' || grid}
						<button type="button" role="menuitem" onclick={() => { grid = !grid; menu = false; }}>
							{grid ? m.smart_table_auto() : m.smart_table_grid()}
						</button>
					{/if}
					<button type="button" role="menuitem" onclick={toggleSearch}>{searching ? m.common_close() : m.smart_table_find()}</button>
					<button type="button" role="menuitem" onclick={() => { menu = false; void copyMd(); }}>{m.smart_table_copy_md()}</button>
					<button type="button" role="menuitem" onclick={() => { menu = false; void copyCsv(); }}>{m.smart_table_copy_csv()}</button>
					<button type="button" role="menuitem" onclick={() => { menu = false; downloadCsv(); }}>{m.smart_table_download_csv()}</button>
				</div>
			{/snippet}
		</MenuButton>
	</div>
	{#if searching}
		<div class="search-box">
			<span class="search-icon" aria-hidden="true"><IconSearch /></span>
			<input type="search" bind:this={input} bind:value={searchQuery} oninput={() => currentPage = 0}
				onkeydown={e => { if (e.key === 'Escape') { e.stopPropagation(); void toggleSearch(); } }}
				placeholder={m.smart_table_search_placeholder()} aria-label={m.smart_table_search_placeholder()} class="search-input" />
			<small>{m.smart_table_rows_count({ count: sortedRows.length })}</small>
			<button class="page-nav-btn" type="button" aria-label={m.common_close()} onclick={toggleSearch}><IconClose /></button>
		</div>
	{/if}
	<div class="table-scroll-container" class:framed={view === 'grid'}>
		<table class="data-table" class:stacked={view === 'questions' || view === 'description'}
			class:flat={view === 'shortcuts' || ((view === 'jobs' || view === 'checks') && header.length === 2)}
			class:responsive={view === 'comparison' || ((view === 'jobs' || view === 'checks') && header.length > 2)}>
			<thead>
				<tr>
					{#each header as cell, ci}
						<th
							style={cell.align ? `text-align: ${cell.align}` : undefined}
							aria-sort={sortCol === ci ? (sortAsc ? 'ascending' : 'descending') : undefined}
						>
							<button type="button" class="th-content" class:center={cell.align === 'center'} class:right={cell.align === 'right'}
								onclick={() => handleSort(ci)}>
								<span class="th-text">
									{#if cell.tokens}
										<MarkdownInline tokens={cell.tokens} {onOpenFile} />
									{:else}
										{cell.text}
									{/if}
								</span>
								<span class="sort-indicator">
									{#if sortCol === ci}
										{#if sortAsc}
											<IconArrowUp />
										{:else}
											<IconArrowDown />
										{/if}
									{/if}
								</span>
							</button>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#if paginatedRows.length === 0}
					<tr>
						<td colspan={header.length || 1} class="empty-cell">
							{m.l10n_intui_table_empty()}
						</td>
					</tr>
				{:else}
					{#each paginatedRows as row}
						<tr>
							{#each row as cell, ci}
								{@const plain = plainText(cell)}
								<td style:text-align={view === 'grid' ? cell.align : null}>
									{#if ci > 0}
										<span class="field">{header[ci]?.text}</span>
									{/if}
									<div class="value">
										{#if view === 'checks' && ci === row.length - 1}
											{@const mark = resultMark(cell.text)}
											{#if mark}<span aria-hidden="true" class:failed={mark === '×'} class="mark">{mark}</span>{/if}
										{:else if view === 'shares' && ci === 2}
											<span class="track" aria-hidden="true"><span style:width={cell.text.replace(/[*` ]/g, '').replace(',', '.')}></span></span>
										{/if}
										{#if plain === null}
											<MarkdownInline tokens={cell.tokens} {onOpenFile} />
										{:else}
											<span use:matchBands={phraseHits(searchQuery, plain)}>{plain}</span>
										{/if}
										{#if view === 'changes' && ci === 2}
											{@const delta = changePercent(row[1].text, cell.text)}
											{#if delta !== null}
												<span class="delta" aria-label={m.smart_table_change()}>{delta > 0 ? '+' : ''}{Math.round(delta)}%</span>
											{/if}
										{/if}
									</div>
								</td>
							{/each}
						</tr>
					{/each}
				{/if}
			</tbody>
		</table>
	</div>

	{#if totalPages > 1}
		<div class="table-pagination">
			<span class="page-info">
				{m.smart_table_page_info({ current: currentPage + 1, total: totalPages })}
			</span>
			<div class="pagination-buttons">
				<button
					type="button"
					class="page-nav-btn"
					disabled={currentPage === 0}
					onclick={() => currentPage = Math.max(0, currentPage - 1)}
					aria-label={m.pdf_previous_page()}
				>
					<IconChevronLeft />
				</button>
				<button
					type="button"
					class="page-nav-btn"
					disabled={currentPage >= totalPages - 1}
					onclick={() => currentPage = Math.min(totalPages - 1, currentPage + 1)}
					aria-label={m.pdf_next_page()}
				>
					<IconChevronRight />
				</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.smart {
		container-type: inline-size;
		position: relative;
		margin: var(--space-2) 0;
		line-height: 1.45;
		font-variant-numeric: tabular-nums;
	}
	.actions {
		position: absolute;
		top: 1px;
		right: 2px;
		display: flex;
		align-items: center;
		z-index: 4;
		--icon-size: 15px;
		color: var(--success);
	}
	.options button {
		display: block;
		width: 100%;
		text-align: left;
		padding: 6px 10px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		cursor: pointer;
		font: inherit;
		font-size: var(--text-body);
	}
	.options button:is(:hover, :focus-visible) { background: var(--bg-hover); }
	.framed { border: 1px solid var(--line); border-radius: var(--radius-md); }
	.framed :is(th,td) + :is(th,td) { border-left: 1px solid var(--line); }
	.data-table th:last-child { padding-right: 38px; }
	.data-table td { overflow-wrap: anywhere; }
	.field { display: none; }
	.mark { color: var(--success); margin-right: 4px; }
	.failed { color: var(--danger); }
	.smart:not([data-view="grid"]) thead { background: var(--bg-base); }
	.smart:not([data-view="grid"]) :is(td,th) { padding-inline-start: 4px; }
	.smart:not([data-view="grid"]) th { white-space: normal; }
	.smart:not([data-view="grid"]) .sort-indicator:empty { display: none; }
	.smart:is([data-view="shares"],[data-view="changes"]) :is(th,td):not(:first-child) {
		text-align: right;
		white-space: nowrap;
		width: 1%;
	}
	.smart:is([data-view="shares"],[data-view="changes"]) td:last-child {
		padding-right: 38px;
		font-weight: 600;
	}
	.track {
		display: inline-block;
		vertical-align: middle;
		width: min(16cqi, 128px);
		height: 7px;
		border-radius: 2px;
		background: var(--bg-hover);
		margin-right: 12px;
		overflow: hidden;
	}
	.track span { display: block; height: 100%; background: var(--brand-ink); }
	.delta { display: inline-block; min-width: 5ch; margin-left: 10px; font-weight: 450; color: var(--ink-muted); }
	.smart[data-view="comparison"] td:first-child { font-weight: 600; }
	.smart[data-view="checks"] .flat td:last-child { text-align: right; color: var(--ink-muted); }
	.smart[data-view="jobs"] .flat td:first-child { font: var(--text-label)/1.5 var(--font-mono); color: var(--ink-muted); }
	.smart[data-view="shortcuts"] td:first-child .value {
		display: inline-block;
		font-family: var(--font-mono);
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		padding: 1px 5px;
		background: var(--bg-raised);
	}
	.flat thead, .stacked thead { display: none; }
	.flat tr:first-child td { border-top: 0; }
	.flat td:last-child { padding-right: 38px; }
	.stacked, .stacked tbody, .stacked tr, .stacked td { display: block; }
	.stacked tr { padding: 5px 0 10px; }
	.stacked tr:first-child { padding-right: 36px; }
	.data-table.stacked td { padding: 0; border: 0; font-size: var(--text-prose); }
	.stacked td:first-child { font-weight: 600; }
	.stacked td + td { margin-top: 3px; color: var(--ink-muted); }
	@container (max-width: 520px) {
		.responsive, .responsive tbody, .responsive tr { display: block; }
		.responsive thead { display: none; }
		.responsive tr { border-bottom: 1px solid var(--line); padding: 6px 0 10px; }
		.data-table.responsive td { display: block; padding: 2px 0; border: none; }
		.data-table.responsive td:first-child { font-weight: 600; padding-right: 36px; }
		.data-table.responsive td + td {
			display: grid;
			grid-template-columns: minmax(0, 25%) minmax(0, 1fr);
			gap: 8px;
		}
		.field { color: var(--ink-muted); font-size: var(--text-label); }
		.responsive .field { display: block; }
		.smart:is([data-view="shares"],[data-view="changes"]) td:last-child { padding-right: 5px; }
		.track { display: block; margin: 0 0 2px auto; height: 4px; }
		.delta { display: block; }
	}
	.search-box {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		margin-right: 38px;
		white-space: nowrap;
		font-size: var(--text-label);
		border-bottom: 1px solid var(--line-strong);
	}

	.search-box:focus-within {
		border-bottom-color: var(--brand-ink);
	}

	.search-icon {
		color: var(--ink-faint);
		--icon-size: 12px;
		display: inline-grid;
		place-items: center;
	}

	.search-input {
		border: none;
		background: transparent;
		color: var(--ink);
		font-size: var(--text-label);
		outline: none;
		width: 100%;
		min-width: 0;
		padding: 2px 0;
	}

	.search-input::placeholder {
		color: var(--ink-faint);
	}

	.table-scroll-container {
		max-height: 480px;
		overflow: auto;
		-webkit-overflow-scrolling: touch;
		scrollbar-width: thin;
	}

	.data-table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-body);
		text-align: left;
	}

	.data-table thead {
		position: sticky;
		top: 0;
		z-index: 1;
		background: var(--bg-sunken);
	}

	.data-table th {
		height: 30px;
		padding: 0 12px;
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink-muted);
		white-space: nowrap;
		user-select: none;
	}

	.th-content:hover {
		color: var(--ink);
	}

	.th-content {
		display: inline-flex;
		border: none;
		background: transparent;
		cursor: pointer;
		color: inherit;
		font: inherit;
		text-align: inherit;
		padding: 0;
		align-items: center;
		gap: 4px;
	}

	.th-content.center {
		justify-content: center;
		width: 100%;
	}

	.th-content.right {
		justify-content: flex-end;
		width: 100%;
	}

	.sort-indicator {
		display: inline-grid;
		place-items: center;
		--icon-size: 12px;
		color: var(--brand-ink);
		min-width: 12px;
	}

	.data-table td {
		padding: 6px 12px;
		border-top: 1px solid var(--line);
		color: var(--ink);
		line-height: 1.45;
	}

	/* Solo nella griglia: nelle viste di lettura le righe sono testo, non elementi da premere. */
	.framed tbody tr:hover {
		background: var(--bg-hover);
	}

	.empty-cell {
		text-align: center;
		color: var(--ink-faint);
		padding: var(--space-4);
		font-style: italic;
	}

	.table-pagination {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 4px 12px;
		border-top: 1px solid var(--line);
	}

	.page-info {
		font-size: var(--text-caption);
		font-family: var(--font-mono);
		color: var(--ink-muted);
	}

	.pagination-buttons {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.page-nav-btn {
		width: 24px;
		height: 24px;
		display: inline-grid;
		place-items: center;
		padding: 0;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 14px;
	}

	.page-nav-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
		border-color: var(--line);
	}

	.page-nav-btn:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}

	/* Chat stretta: prima colonna fissa per non perdere il contesto scorrendo. */
	@container (max-width: 520px) {
		.search-box {
			flex-basis: 100%;
			max-width: none;
			min-height: 40px;
		}

		.search-input {
			/* 16px impedisce a iOS Safari lo zoom indesiderato al focus dell'input */
			font-size: 16px;
		}

		.table-pagination {
			min-height: 48px;
			padding: 8px 12px;
		}

		.page-nav-btn {
			width: 40px;
			height: 40px;
		}

		.framed th:first-child,
		.framed td:first-child {
			position: sticky;
			left: 0;
			z-index: 2;
			background: var(--bg-sunken);
			border-right: 1px solid var(--line);
		}

		.framed tbody tr:hover td:first-child {
			background: var(--bg-hover);
		}

		.framed th:first-child {
			z-index: 3;
		}
	}

	@media (pointer: coarse) {
		.search-input {
			font-size: 16px;
		}

		.page-nav-btn {
			min-width: 40px;
			min-height: 40px;
		}

		.data-table th {
			height: 40px;
		}
	}
</style>
