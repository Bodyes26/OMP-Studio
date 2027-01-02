<!-- Indicatori di consumo: chip nella barra superiore e dettaglio dei limiti. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsBlock from '../parts/SettingsBlock.svelte';
	import SettingsRow from '../parts/SettingsRow.svelte';

	const chip = $derived(settingsStore.appearance.quotaChip);
</script>

{#snippet toggle(label: string, checked: boolean, onChange: (value: boolean) => void, detail?: string)}
	<SettingsRow {label} {detail}>
		{#snippet control({ labelId, detailId })}
			<Switch {checked} ariaLabelledBy={labelId} ariaDescribedBy={detailId} {onChange} />
		{/snippet}
	</SettingsRow>
{/snippet}

<div class="quota">
	<SettingsBlock title={m.stg_appearance_topbar()}>
		{@render toggle(m.stg_appearance_show_provider(), chip.showProvider, (showProvider) => settingsStore.patchQuotaChip({ showProvider }))}
		{@render toggle(m.stg_appearance_always_pct(), chip.alwaysShowPct, (alwaysShowPct) => settingsStore.patchQuotaChip({ alwaysShowPct }), m.stg_appearance_always_pct_detail())}
		{@render toggle(m.stg_appearance_green(), chip.semanticColors, (semanticColors) => settingsStore.patchQuotaChip({ semanticColors }))}
	</SettingsBlock>
	<SettingsBlock title={m.stg_appearance_details()}>
		{@render toggle(m.stg_appearance_green(), settingsStore.appearance.quotaPopover.semanticColors, (semanticColors) => settingsStore.patchQuotaPopover({ semanticColors }), m.stg_appearance_green_detail())}
	</SettingsBlock>
</div>

<style>
	.quota { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 26px; align-items: start; }
</style>
