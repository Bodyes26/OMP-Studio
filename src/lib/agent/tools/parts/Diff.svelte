<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	// Diff a colonna singola.
	//
	// Il formato di `EditToolDetails.diff` **non** e' un diff unificato,
	// nonostante il nome: e' una riga per riga di diff, `<segno><numero>|<testo>`,
	// senza header di hunk (rilevato sul filo, `ricerca/TOOL-DETAILS.md`).
	// Segno ` ` e `-` numerano sul file vecchio, `+` sul nuovo, e un salto di
	// numerazione e' l'unico indizio di un nuovo hunk.
	//
	// Mai side-by-side: la colonna destra sta intorno a 820px su 1920 e la
	// griglia deve restare intatta.

	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import ContentCard from '../../components/ContentCard.svelte';
	import { IconDiff } from '#lib/icons.ts';

	let { diff, maxLines = 400, origin = null } = $props<{
		diff: string;
		maxLines?: number;
		/** Macchina che ha prodotto la modifica (R-MI-96). */
		origin?: string | null;
	}>();

	interface DiffRow {
		sign: '+' | '-' | ' ';
		line: number | null;
		text: string;
	}

	const LINE = /^([-+ ])(\d*)\|(.*)$/;

	let expanded = $state(false);

	const rows = $derived.by<DiffRow[]>(() => {
		const out: DiffRow[] = [];
		for (const raw of diff.split('\n')) {
			const match = LINE.exec(raw);
			if (!match) {
				// Riga fuori formato: si mostra come contesto invece di
				// scartarla, cosi' un cambio di formato a monte resta visibile.
				out.push({ sign: ' ', line: null, text: raw });
				continue;
			}
			const sign = match[1] === '+' || match[1] === '-' ? match[1] : ' ';
			out.push({ sign, line: match[2] ? Number(match[2]) : null, text: match[3] });
		}
		return out;
	});

	const added = $derived(rows.filter((row) => row.sign === '+').length);
	const removed = $derived(rows.filter((row) => row.sign === '-').length);

	// Diff enormi: testa e coda, con il conto di quello che manca in mezzo.
	const HEAD = 200;
	const TAIL = 100;
	const clipped = $derived(!expanded && rows.length > maxLines);
	const head = $derived(clipped ? rows.slice(0, HEAD) : rows);
	const tail = $derived(clipped ? rows.slice(rows.length - TAIL) : []);
	const omitted = $derived(clipped ? rows.length - HEAD - TAIL : 0);

	/** Salto di numerazione = confine di hunk. Serve una riga di stacco. */
	function gapBefore(list: DiffRow[], index: number): boolean {
		if (index === 0) return false;
		const previous = list[index - 1];
		const current = list[index];
		if (previous.line === null || current.line === null) return false;
		if (previous.sign === '+' && current.sign !== '+') return false;
		if (current.sign === '+' && previous.sign !== '+') return false;
		return current.line > previous.line + 1;
	}
</script>

{#snippet line(row: DiffRow)}
	<div class="row {row.sign === '+' ? 'add' : row.sign === '-' ? 'del' : 'ctx'}">
		<span class="num">{row.line ?? ''}</span>
		<span class="sign">{row.sign === ' ' ? '' : row.sign === '-' ? '−' : row.sign}</span>
		<span class="text">{row.text}</span>
	</div>
{/snippet}

<ContentCard icon={IconDiff} title={m.content_card_changes()}>
	{#snippet actions()}
		<span class="tally">
			{#if added > 0}<span class="plus">+{added}</span>{/if}
			{#if removed > 0}<span class="minus">−{removed}</span>{/if}
			<OriginSeal machine={origin} size={11} />
		</span>
	{/snippet}
	<div class="body">
		{#each head as row, index (index)}
			{#if gapBefore(head, index)}
				<div class="gap"></div>
			{/if}
			{@render line(row)}
		{/each}
		{#if clipped}
			<button type="button" class="omitted" onclick={() => (expanded = true)}>
				{i18n.formatNumber(omitted)} {m.ui_diff_righe_omesse_mostra_tutto_c087()}
			</button>
			{#each tail as row, index (index)}
				{#if gapBefore(tail, index)}
					<div class="gap"></div>
				{/if}
				{@render line(row)}
			{/each}
		{/if}
	</div>
</ContentCard>

<style>
	.tally {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-family: var(--font-mono);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.plus {
		color: var(--success);
	}

	.minus {
		color: var(--danger);
	}

	.body {
		display: flex;
		flex-direction: column;
		padding: 6px 0;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		line-height: 1.6;
		user-select: text;
	}

	.row {
		display: grid;
		grid-template-columns: 34px 8px minmax(0, 1fr);
		gap: 8px;
		padding: 0 12px 0 6px;
	}

	.num {
		text-align: right;
		color: var(--ink-faint);
		user-select: none;
		font-variant-numeric: tabular-nums;
	}

	.sign {
		user-select: none;
	}

	.text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.ctx .text {
		color: var(--ink-muted);
	}

	.add {
		background: color-mix(in oklab, var(--success) 11%, transparent);
	}

	.add .sign {
		color: var(--success);
	}

	.del {
		background: color-mix(in oklab, var(--danger) 11%, transparent);
	}

	.del .sign {
		color: var(--danger);
	}

	.gap {
		height: 1px;
		margin: var(--space-1) 0;
		background: var(--line);
	}

	.omitted {
		align-self: flex-start;
		margin: var(--space-1) 12px;
		background: transparent;
		border: none;
		padding: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-family: var(--font-ui);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
		transition: color var(--dur-fast) var(--ease-out);
	}

	.omitted:hover {
		color: var(--ink);
	}
</style>
