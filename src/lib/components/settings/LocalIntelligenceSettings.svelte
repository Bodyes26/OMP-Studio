<script lang="ts">
	/**
	 * Apple Intelligence (LOC-001): scelta per macchina fra Solo omp, Automatica e
	 * Solo Mac. La riga esiste solo dove il modello locale c'e'; se una scelta
	 * salvata resta senza modello, si mostra per poterla cambiare.
	 */
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { localIntelligence, type LocalMode } from '#lib/stores/localIntelligence.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';

	let saving = $state(false);
	let saveError = $state(false);
	// Prima della risposta di sistema «non disponibile» non e' ancora una notizia.
	let checked = $state(false);

	const unavailable = $derived(checked && !localIntelligence.available && localIntelligence.mode !== 'omp');
	const options = $derived<{ value: LocalMode; label: string; disabled?: boolean }[]>([
		{ value: 'omp', label: m.stg_assistant_apple_omp() },
		{ value: 'auto', label: m.stg_assistant_apple_auto(), disabled: unavailable },
		{ value: 'local', label: m.stg_assistant_apple_local(), disabled: unavailable }
	]);
	const modeDetail = $derived(
		localIntelligence.mode === 'auto'
			? m.stg_assistant_apple_auto_detail()
			: localIntelligence.mode === 'local'
				? m.stg_assistant_apple_local_detail()
				: m.stg_assistant_apple_omp_detail()
	);

	// La disponibilita' dipende dalla macchina: si rilegge a ogni apertura.
	onMount(() => {
		void localIntelligence.refresh().then(() => (checked = true));
	});

	async function changeMode(next: LocalMode) {
		if (saving) return;
		saveError = false;
		saving = true;
		try {
			await localIntelligence.setMode(next);
		} catch {
			saveError = true;
		} finally {
			saving = false;
		}
	}
</script>

{#if localIntelligence.available || unavailable}
	<SettingsRow label={m.stg_assistant_apple()}>
		{#snippet extra()}
			{modeDetail}<br />{m.stg_assistant_apple_scope()}
		{/snippet}
		{#snippet control({ labelId, detailId })}
			<Segmented
				boxed
				{options}
				value={localIntelligence.mode}
				disabled={saving}
				ariaLabelledBy={labelId}
				ariaDescribedBy={detailId}
				onChange={(mode) => void changeMode(mode)}
			/>
		{/snippet}
		{#snippet below()}
			{#if unavailable}
				<p class="warn" role="status">{m.stg_assistant_apple_unavailable()}</p>
			{/if}
			{#if saveError}
				<p class="error" role="alert">{m.settings_local_intelligence_save_error()}</p>
			{/if}
		{/snippet}
	</SettingsRow>
{/if}

<style>
	p { margin: 0 0 10px; font-size: var(--text-label); line-height: 1.4; }
	.warn { color: var(--warn); }
	.error { color: var(--danger); }
</style>
