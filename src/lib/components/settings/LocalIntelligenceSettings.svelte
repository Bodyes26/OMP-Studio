<script lang="ts">
	/**
	 * Intelligenza locale (LOC-001): scelta per macchina fra automatica, solo omp
	 * e solo locale. Il selettore esiste solo dove il dispositivo locale e'
	 * disponibile; sugli altri sistemi resta omp.
	 */
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { localIntelligence, type LocalMode } from '#lib/stores/localIntelligence.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	let saving = $state(false);
	let saveError = $state(false);

	const options = $derived<{ value: LocalMode; label: string }[]>([
		{ value: 'auto', label: m.settings_local_intelligence_mode_auto() },
		{ value: 'omp', label: m.settings_local_intelligence_mode_omp() },
		{ value: 'local', label: m.settings_local_intelligence_mode_local() }
	]);

	const modeDesc = $derived(
		localIntelligence.mode === 'auto'
			? m.settings_local_intelligence_mode_auto_desc()
			: localIntelligence.mode === 'local'
				? m.settings_local_intelligence_mode_local_desc()
				: m.settings_local_intelligence_mode_omp_desc()
	);

	// La disponibilita' dipende dalla macchina: si rilegge a ogni apertura.
	onMount(() => {
		void localIntelligence.refresh();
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

{#if localIntelligence.available}
	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<span id="bg-local-intelligence-label" class="form-row-label">
					{m.settings_local_intelligence_title()}
				</span>
				<span id="bg-local-intelligence-desc" class="form-row-desc">
					{m.settings_local_intelligence_desc()}
				</span>
				<span id="bg-local-intelligence-mode-desc" class="form-row-desc">
					{modeDesc}
				</span>
				{#if saveError}
					<span class="form-row-error" role="alert">
						{m.settings_local_intelligence_save_error()}
					</span>
				{/if}
			</div>
			<div class="form-row-control">
				<Segmented
					{options}
					value={localIntelligence.mode}
					disabled={saving}
					ariaLabelledBy="bg-local-intelligence-label"
					ariaDescribedBy="bg-local-intelligence-desc bg-local-intelligence-mode-desc"
					onChange={(mode) => void changeMode(mode)}
				/>
			</div>
		</div>
	</div>
{/if}

<style>
	.section-group {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.form-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3);
	}

	.form-row-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.form-row-label {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}

	.form-row-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.form-row-error {
		font-size: var(--text-caption);
		color: var(--danger);
		line-height: 1.4;
	}
</style>
