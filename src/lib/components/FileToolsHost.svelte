<script lang="ts">
	import TrayChip from '#lib/tray/TrayChip.svelte';
	import TrayDialogs from '#lib/tray/TrayDialogs.svelte';
	import CopyCompareHost from '#lib/compare/CopyCompareHost.svelte';
</script>

<!-- Superfici globali di S72: vassoio, invio/ritiro e confronto fra copie.
     Stanno qui una volta sola, accanto ai chip della barra di stato, cosi'
     menu file e qualsiasi progetto aprono gli stessi dialoghi. -->
<TrayChip />
<TrayDialogs />
<CopyCompareHost />
