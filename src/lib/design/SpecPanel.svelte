<!--
  SpecPanel.svelte — Specifica di un design approvato (SD-009, SD-011).

  L'utente rivede le righe, esclude cio' che non serve e conferma; a
  implementazione finita qui si legge l'esito di ogni riga accanto al
  prototipo congelato e, se c'e', all'immagine dell'app.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import StatusMark from '#lib/ui/StatusMark.svelte';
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
		/** Risolve a modifica salvata; rifiuta se non riesce. */
		onChange: (next: DesignSpec) => Promise<void>;
		onImplement?: () => void;
	} = $props();

	const open = $derived(openRows(spec).length);
	const counted = $derived(spec.rows.filter((row) => !row.excluded).length);

	const rowKey = (row: SpecRow) => `row:${row.id}`;
	let pending = $state<string | null>(null);
	let errors = $state<Record<string, boolean>>({});

	const STATUS: Record<SpecRow['status'], () => string> = {
		open: m.design_spec_open,
		met: m.design_spec_met,
		missing: m.design_spec_missing,
		unverified: m.design_spec_unverified
	};

	async function submit(key: string, next: DesignSpec) {
		// Una modifica per volta: evita doppie scritture sulla stessa specifica.
		if (pending !== null || busy) return;
		pending = key;
		if (errors[key]) {
			const { [key]: _cleared, ...rest } = errors;
			errors = rest;
		}
		try {
			await onChange(next);
			if (errors[key]) {
				const { [key]: _done, ...rest } = errors;
				errors = rest;
			}
		} catch {
			errors = { ...errors, [key]: true };
		} finally {
			if (pending === key) pending = null;
		}
	}

	function toggle(row: SpecRow) {
		const next: DesignSpec = {
			...spec,
			rows: spec.rows.map((entry) => (entry.id === row.id ? { ...entry, excluded: !entry.excluded } : entry))
		};
		return submit(rowKey(row), next);
	}

	function confirmSpec() {
		return submit('confirm', { ...spec, confirmed: true });
	}

	function retry(key: string) {
		if (key === 'confirm') {
			void confirmSpec();
			return;
		}
		if (!key.startsWith('row:')) return;
		const id = key.slice(4);
		const row = spec.rows.find((entry) => entry.id === id);
		if (row) void toggle(row);
	}
</script>

<aside class="spec" aria-label={m.design_spec()}>
	<header>
		<strong>{m.design_spec()}{version !== null ? ` · V${version}` : ''}</strong>
		<span class="count">{m.design_spec_progress({ done: counted - open, total: counted })}</span>
	</header>
	<ol>
		{#each spec.rows as row (row.id)}
			{@const key = rowKey(row)}
			{@const waiting = pending === key}
			{@const failed = Boolean(errors[key])}
			<li class:excluded={row.excluded} class:waiting class:failed>
				<button type="button" class="row" disabled={!row.board} onclick={() => row.board && onPick(row.board)}>
					<span class="id">{row.id}</span>
					<span class="text">{row.text}</span>
					<span class="status {row.excluded ? 'excluded' : row.status}">{row.excluded ? m.design_spec_excluded() : STATUS[row.status]()}</span>
					{#if row.evidence}<span class="evidence">{row.evidence}</span>{/if}
				</button>
				<button type="button" class="ui-button ui-button-sm ui-button-ghost" disabled={busy || pending !== null} onclick={() => void toggle(row)}>
					{#if waiting}<StatusMark status="running" />{/if}
					{row.excluded ? m.design_spec_include() : m.design_spec_exclude()}
				</button>
				{#if failed}
					<div class="row-error" role="alert">
						<span>{m.design_spec_failed()}</span>
						<button type="button" class="ui-button ui-button-sm ui-button-ghost" disabled={busy || pending !== null} onclick={() => retry(key)}>{m.design_retry()}</button>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
	<footer>
		{#if !spec.confirmed}
			<p>{m.design_spec_review()}</p>
			<button type="button" class="ui-button ui-button-primary" disabled={busy || pending !== null || counted === 0} onclick={() => void confirmSpec()}>
				{#if pending === 'confirm'}<StatusMark status="running" />{/if}
				{m.design_spec_confirm()}
			</button>
			{#if errors['confirm']}
				<div class="row-error footer-error" role="alert">
					<span>{m.design_spec_failed()}</span>
					<button type="button" class="ui-button ui-button-sm ui-button-ghost" disabled={busy || pending !== null} onclick={() => retry('confirm')}>{m.design_retry()}</button>
				</div>
			{/if}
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
		flex-wrap: wrap;
		align-items: flex-start;
		gap: var(--space-1);
		border-radius: var(--radius-md);
		transition: background-color var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}

	li:hover {
		background: var(--bg-hover);
	}

	.row-error {
		flex: 1 0 100%;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: 0 var(--space-2) var(--space-2);
		color: var(--danger);
		font-size: var(--text-caption);
	}

	.footer-error {
		padding: 0;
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
		transition: color var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}

	.row:disabled {
		cursor: default;
	}

	.text,
	.status,
	.evidence {
		transition: color var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}

	.excluded .text {
		color: var(--ink-muted);
		opacity: 0.7;
		text-decoration: line-through;
	}

	.status {
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.status.excluded {
		color: var(--ink-faint);
		opacity: 0.7;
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
