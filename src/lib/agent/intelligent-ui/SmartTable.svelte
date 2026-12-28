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
	import Tooltip from '../../ui/Tooltip.svelte';
	import ContentCard from '../components/ContentCard.svelte';
	import { splitInlineText } from '../markdownReferences';
	import { matchBands } from '#lib/matchBands.ts';
	import { phraseHits } from '#lib/textHits.ts';
	import {
		IconSearch,
		IconArrowUp,
		IconArrowDown,
		IconCheck,
		IconRows2,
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

<ContentCard icon={IconRows2} title={m.content_card_table()} meta={m.smart_table_rows_count({ count: sortedRows.length })}>
	{#snippet actions()}
		<label class="search-box">
			<span class="search-icon" aria-hidden="true"><IconSearch /></span>
			<input
				type="search"
				bind:value={searchQuery}
				oninput={() => (currentPage = 0)}
				placeholder={m.smart_table_search_placeholder()}
				aria-label={m.smart_table_search_placeholder()}
				class="search-input"
			/>
		</label>
		<Tooltip text={copiedFormat === 'csv' ? m.diagram_copied() : m.smart_table_copy_csv()} placement="top">
			<button type="button" class="cc-act" onclick={copyCsv} aria-label={m.smart_table_copy_csv()}>
				{#if copiedFormat === 'csv'}<IconCheck />{/if}CSV
			</button>
		</Tooltip>
		<Tooltip text={copiedFormat === 'md' ? m.diagram_copied() : m.smart_table_copy_md()} placement="top">
			<button type="button" class="cc-act" onclick={copyMd} aria-label={m.smart_table_copy_md()}>
				{#if copiedFormat === 'md'}<IconCheck />{/if}Markdown
			</button>
		</Tooltip>
		<Tooltip text={m.smart_table_download_csv()} placement="top">
			<button type="button" class="cc-act" onclick={downloadCsv} aria-label={m.smart_table_download_csv()}>
				{m.context_menu_item_save()}
			</button>
		</Tooltip>
	{/snippet}

	<div class="table-scroll-container">
		<table class="data-table">
			<thead>
				<tr>
					{#each header as cell, ci}
						<th
							style={cell.align ? `text-align: ${cell.align}` : undefined}
							class="th-sortable"
							onclick={() => handleSort(ci)}
						>
							<div class="th-content" class:center={cell.align === 'center'} class:right={cell.align === 'right'}>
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
							</div>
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
								<td style={cell.align ? `text-align: ${cell.align}` : undefined}>
									{#if plain === null}
										<MarkdownInline tokens={cell.tokens} {onOpenFile} />
									{:else}
										<span use:matchBands={phraseHits(searchQuery, plain)}>{plain}</span>
									{/if}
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
</ContentCard>

<style>
	.search-box {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1 1 110px;
		min-width: 0;
		max-width: 200px;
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

	.th-sortable {
		cursor: pointer;
	}

	.th-sortable:hover {
		color: var(--ink);
	}

	.th-content {
		display: inline-flex;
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

	.data-table tbody tr:hover {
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

		.data-table th:first-child,
		.data-table td:first-child {
			position: sticky;
			left: 0;
			z-index: 2;
			background: var(--bg-sunken);
			border-right: 1px solid var(--line);
		}

		.data-table tbody tr:hover td:first-child {
			background: var(--bg-hover);
		}

		.data-table th:first-child {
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
