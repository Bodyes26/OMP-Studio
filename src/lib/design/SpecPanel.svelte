<!--
  SpecPanel.svelte — Specifica di un design approvato (SD-009, SD-011).

  L'utente rivede le righe, esclude cio' che non serve e conferma; a
  implementazione finita qui si legge l'esito di ogni riga accanto al
  prototipo congelato e, se c'e', all'immagine dell'app.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { openRows, type DesignSpec, type SpecRow } from './spec.ts';

	let {
		spec,
		version,
		busy = false,
		onPick,
		onChange,
		onImplement
	}: {
		spec: DesignSpec;
		version: number | null;
		busy?: boolean;
		onPick: (board: string) => void;
		onChange: (next: DesignSpec) => void;
		onImplement?: () => void;
	} = $props();

	const open = $derived(openRows(spec).length);
	const counted = $derived(spec.rows.filter((row) => !row.excluded).length);

	const STATUS: Record<SpecRow['status'], () => string> = {
		open: m.design_spec_open,
		met: m.design_spec_met,
		missing: m.design_spec_missing,
		unverified: m.design_spec_unverified
	};

	function toggle(row: SpecRow) {
		onChange({ ...spec, rows: spec.rows.map((entry) => (entry.id === row.id ? { ...entry, excluded: !entry.excluded } : entry)) });
	}
</script>

<aside class="spec" aria-label={m.design_spec()}>
	<header>
		<strong>{m.design_spec()}{version !== null ? ` · V${version}` : ''}</strong>
		<span class="count">{m.design_spec_progress({ done: counted - open, total: counted })}</span>
	</header>
	<ol>
		{#each spec.rows as row (row.id)}
			<li class:excluded={row.excluded}>
				<button type="button" class="row" disabled={!row.board} onclick={() => row.board && onPick(row.board)}>
					<span class="id">{row.id}</span>
					<span class="text">{row.text}</span>
					<span class="status {row.excluded ? 'excluded' : row.status}">{row.excluded ? m.design_spec_excluded() : STATUS[row.status]()}</span>
					{#if row.evidence}<span class="evidence">{row.evidence}</span>{/if}
				</button>
				<button type="button" class="ui-button ui-button-sm ui-button-ghost" disabled={busy} onclick={() => toggle(row)}>
					{row.excluded ? m.design_spec_include() : m.design_spec_exclude()}
				</button>
			</li>
		{/each}
	</ol>
	<footer>
		{#if !spec.confirmed}
			<p>{m.design_spec_review()}</p>
			<button type="button" class="ui-button ui-button-primary" disabled={busy || counted === 0} onclick={() => onChange({ ...spec, confirmed: true })}>{m.design_spec_confirm()}</button>
		{:else if open === 0}
			<p>{m.design_spec_done()}</p>
		{:else}
			<p>{m.design_spec_confirmed()}</p>
			{#if onImplement}
				<button type="button" class="ui-button ui-button-secondary" onclick={onImplement}>{m.design_spec_to_chat()}</button>
			{/if}
		{/if}
	</footer>
</aside>

<style>
	.spec {
		width: min(360px, 45%);
		flex: none;
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-left: 1px solid var(--line);
		background: var(--bg-base);
		font-size: var(--text-label);
	}

	header,
	footer {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
	}

	header {
		justify-content: space-between;
		border-bottom: 1px solid var(--line);
	}

	footer {
		flex-wrap: wrap;
		border-top: 1px solid var(--line);
	}

	footer p {
		flex: 1 1 18ch;
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.count,
	.id {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	ol {
		list-style: none;
		flex: 1;
		min-height: 0;
		overflow: auto;
		margin: 0;
		padding: var(--space-1);
	}

	li {
		display: flex;
		align-items: flex-start;
		gap: var(--space-1);
		border-radius: var(--radius-md);
	}

	li:hover {
		background: var(--bg-hover);
	}

	.row {
		flex: 1;
		min-width: 0;
		display: grid;
		grid-template-columns: auto 1fr auto;
		gap: 2px var(--space-2);
		align-items: baseline;
		padding: var(--space-2);
		border: 0;
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.row:disabled {
		cursor: default;
	}

	.excluded .text {
		color: var(--ink-muted);
		text-decoration: line-through;
	}

	.status {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.status.met {
		color: var(--success);
	}

	.status.missing {
		color: var(--danger);
	}

	.status.unverified {
		color: var(--warn);
	}

	.evidence {
		grid-column: 2 / -1;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}
</style>
