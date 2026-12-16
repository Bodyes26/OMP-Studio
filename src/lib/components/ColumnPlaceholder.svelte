<script lang="ts">
	// Struttura neutra di una colonna mentre il progetto non e' ancora assestato
	// (PERF-017): righe senza testo, ferme, cosi' non compare mai il contenuto
	// del progetto lasciato ne' quello di una tessera solo attraversata.
	let { kind }: { kind: 'rows' | 'editor' } = $props();
	const widths = [46, 62, 54, 70, 38, 58, 66, 44];
</script>

<div class="column-placeholder" class:editor={kind === 'editor'} aria-busy="true">
	{#if kind === 'editor'}
		<div class="tab-strip"></div>
	{/if}
	<div class="rows">
		{#each widths as width, i (i)}
			<span class="row" style:width={`${width}%`}></span>
		{/each}
	</div>
</div>

<style>
	.column-placeholder {
		height: 100%;
		display: flex;
		flex-direction: column;
		pointer-events: none;
	}
	.tab-strip {
		height: 32px;
		flex: none;
		border-bottom: 1px solid var(--line);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: var(--space-3) var(--space-3);
	}
	.editor .rows {
		padding-left: var(--space-8);
	}
	.row {
		height: 8px;
		border-radius: 4px;
		background: var(--bg-hover);
	}
</style>
