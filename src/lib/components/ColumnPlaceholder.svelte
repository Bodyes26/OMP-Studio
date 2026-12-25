<script lang="ts">
	import CharWave from '#lib/ui/CharWave.svelte';
	import ErodedLine from '#lib/ui/ErodedLine.svelte';

	// Struttura neutra di una colonna mentre il progetto non e' ancora assestato
	// (PERF-017): righe di caratteri senza testo, cosi' non compare mai il contenuto
	// del progetto lasciato ne' quello di una tessera solo attraversata. L'unico
	// movimento e' l'onda, sul compositore.
	let { kind }: { kind: 'rows' | 'editor' } = $props();
	const widths = [46, 62, 54, 70, 38, 58, 66, 44];
</script>

<div class="column-placeholder" class:editor={kind === 'editor'} aria-busy="true">
	{#if kind === 'editor'}
		<div class="tab-strip"></div>
	{/if}
	<div class="rows">
		<CharWave />
		{#each widths as width, i (i)}
			<span class="row" style:width={`${width}%`}><ErodedLine seed={i + 4} length={120} hold={0.02} /></span>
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
		gap: 4px;
		padding: var(--space-3) var(--space-3);
	}
	.editor .rows {
		padding-left: var(--space-8);
	}
	.row {
		display: flex;
	}
</style>
