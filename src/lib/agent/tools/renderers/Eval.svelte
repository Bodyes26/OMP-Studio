<!--
  Renderer per il tool `eval`.

  Rappresenta l'esecuzione di codice interattivo (Python, JavaScript, ecc.)
  in celle REPL. Elenca ogni cella con codice sorgente in monospazio a 12px,
  output prodotto, codice di uscita, durata e stato di errore mirato.
  Se la cella usa il browser mostra il percorso al posto del codice, che resta
  apribile (BRW-006); le immagini prodotte da ogni altra cella stanno in fondo.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import BrowserCell from '../parts/BrowserCell.svelte';
	import ImageBlock from '../parts/ImageBlock.svelte';
	import OutputBlock from '../parts/OutputBlock.svelte';
	import { joinBrowserCells } from '../browserPath';
	import {
		asRecord,
		formatDuration,
		num,
		recordList,
		resultImages,
		resultText,
		str,
		toolStatusLabel,
		type ToolRenderProps
	} from '../types';

	let { args, result, toolCallId }: ToolRenderProps = $props();

	const browserPath = $derived(joinBrowserCells([{ kind: 'tool', toolName: 'eval', toolCallId, result }]));
	const usesBrowser = $derived(browserPath.steps.length > 0);
	const images = $derived(usesBrowser ? [] : resultImages(result));

	const details = $derived(asRecord(result?.details));

	interface CellItem {
		index?: number;
		title: string;
		code: string;
		output?: string;
		status: string;
		exitCode?: number;
		durationMs?: number;
	}

	const cells = $derived.by<CellItem[]>(() => {
		const raw = recordList(details?.cells);
		if (raw.length === 0) {
			const code = str(args.code) ?? str(args.input);
			if (code) {
				return [
					{
						title: str(args.title) ?? m.l10n_tools_label_cell(),
						code,
						output: resultText(result) || undefined,
						status: result?.isError ? 'error' : 'complete'
					}
				];
			}
			return [];
		}

		return raw.map((c, i) => {
			const idx = num(c.index) ?? i;
			return {
				index: idx,
				title: str(c.title) ?? m.l10n_tools_label_cell_n({ index: idx + 1 }),
				code: str(c.code) ?? '',
				output: str(c.output),
				status: str(c.status) ?? 'complete',
				exitCode: num(c.exitCode),
				durationMs: num(c.durationMs)
			};
		});
	});

	const textFallback = $derived(resultText(result));
</script>

{#snippet code()}
	{#if cells.length > 0}
		<div class="cells-list">
			{#each cells as cell, i (cell.index ?? i)}
				<div class="cell-card">
					<div class="cell-head">
						<span class="cell-title">{cell.title}</span>
						<div class="cell-meta">
							{#if cell.status !== 'complete'}
								<span class="cell-status status-{cell.status}">{toolStatusLabel(cell.status)}</span>
							{/if}
							{#if cell.exitCode !== undefined && cell.exitCode !== 0}
								<span class="exit-code">exit: {cell.exitCode}</span>
							{/if}
							{#if cell.durationMs !== undefined}
								<span class="cell-dur">{formatDuration(cell.durationMs)}</span>
							{/if}
						</div>
					</div>
					{#if cell.code}
						<pre class="cell-code"><code>{cell.code}</code></pre>
					{/if}
					{#if cell.output}
						<OutputBlock text={cell.output} label={m.l10n_tools_label_cell_output()} />
					{/if}
				</div>
			{/each}
		</div>
	{:else if textFallback}
		<OutputBlock text={textFallback} label={m.l10n_tools_label_eval_output()} />
	{/if}
{/snippet}

<div class="eval-body">
	{#if usesBrowser}
		<BrowserCell path={browserPath} {toolCallId} />
		<details class="cell-source">
			<summary>{m.bpath_code()}</summary>
			{@render code()}
		</details>
	{:else}
		{@render code()}
		<ImageBlock {images} />
	{/if}
</div>

<style>
	.eval-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.cell-source > summary {
		width: fit-content;
		font-size: var(--text-sm);
		color: var(--ink-muted);
		cursor: pointer;
	}

	.cells-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.cell-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-1) 0;
	}

	.cell-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.cell-title {
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		font-weight: 600;
		color: var(--ink);
	}

	.cell-meta {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.cell-status {
		font-weight: 500;
		color: var(--ink-faint);
	}

	.cell-status.status-running {
		color: var(--ink-muted);
	}

	.cell-status.status-error {
		color: var(--danger);
	}

	.exit-code {
		font-family: var(--font-mono);
		color: var(--danger);
	}

	.cell-dur {
		color: var(--ink-faint);
	}

	.cell-code {
		margin: 0;
		padding: var(--space-1) var(--space-2);
		background: transparent;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		line-height: 1.5;
		color: var(--ink-muted);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: text;
	}

	code {
		font-family: inherit;
		font-size: inherit;
	}
</style>
