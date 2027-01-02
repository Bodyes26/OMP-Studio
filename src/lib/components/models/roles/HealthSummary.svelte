<!--
	Esito del controllo dei modelli: data, eta' del catalogo, errori, assegnazioni
	non verificabili e correzioni multiple. I singoli avvisi stanno sotto i ruoli.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconWarning } from '#lib/icons.ts';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		modelSettingsStore as store,
		findingKey,
		type ModelFinding,
		type ModelFixItem
	} from '#lib/stores/modelSettings.svelte.ts';

	const report = $derived(store.healthReport);
	const actionable = $derived(
		[...store.blockingFindings, ...store.upgradeFindings].filter(
			(f) => f.code !== 'provider_reauth_required' && f.code !== 'unverified' && (f.suggestedSelector || f.kind === 'fallback')
		)
	);
	/** Tutte scelte finche' l'utente non ne toglie. */
	const skipped = new SvelteSet<string>();
	const chosen = $derived(actionable.filter((f) => !skipped.has(findingKey(f))));

	const label = (f: ModelFinding) =>
		`${store.roleInfo(f.role).label} · ${f.kind === 'primary' ? m.model_health_slot_primary() : m.model_health_slot_fallback({ n: (f.index ?? 0) + 1 })}`;

	function age(days: number): string {
		if (days < 1) return i18n.formatRelativeTime(-Math.max(1, Math.round(days * 24)), 'hour');
		return i18n.formatRelativeTime(-Math.round(days), 'day');
	}

	function apply() {
		void store.applyFixes(chosen.map((f): ModelFixItem => ({
			role: f.role,
			kind: f.kind,
			index: f.index,
			action: f.suggestedSelector ? 'replace' : 'remove',
			newSelector: f.suggestedSelector
		})));
	}
</script>

{#if report && (store.visibleFindings.length > 0 || report.catalogError)}
	<section aria-label={m.model_health_modal_title()}>
		<p class="meta">
			{m.ui_modelhealthmodal_ultima_verifica_aab9()}
			{i18n.formatDate(report.checkedAt, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
			{#if report.catalogAgeDays != null}· {m.model_health_catalog_updated({ age: age(report.catalogAgeDays) })}{/if}
		</p>
		{#if report.catalogError}
			<p class="warn"><IconWarning />{m.model_health_remote_catalog_error({ error: report.catalogError })}</p>
		{/if}
		{#if actionable.length > 1}
			<strong>{m.stg_roles_apply_fixes()}</strong>
			<ul>
				{#each actionable as finding (findingKey(finding))}
					{@const key = findingKey(finding)}
					<li>
						<label>
							<input type="checkbox" class="ui-checkbox" checked={!skipped.has(key)} onchange={() => (skipped.has(key) ? skipped.delete(key) : skipped.add(key))} />
							<span>{label(finding)}: {finding.currentModelId} → {finding.suggestedModelName ?? finding.suggestedSelector ?? m.ui_modelhealthmodal_rimuovi_riserva_447f()}</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="actions">
				<small>{m.model_health_reasoning_preserved_hint()}</small>
				<button type="button" class="ui-button ui-button-primary" disabled={chosen.length === 0 || store.saving} onclick={apply}>
					{store.saving ? m.model_health_applying() : m.model_health_apply_fixes({ count: chosen.length })}
				</button>
			</div>
		{/if}
		{#if store.unverifiedFindings.length > 0}
			<strong>{m.stg_roles_unverified()}</strong>
			<p class="meta">{m.models_health_incomplete_hint()}</p>
			<ul>
				{#each store.unverifiedFindings as finding (findingKey(finding))}
					<li>{label(finding)} · {finding.currentSelector}: {finding.reason}</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

<style>
	section { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--radius-lg); background: var(--bg-raised); font-size: var(--text-label); }
	.meta, small { margin: 0; color: var(--ink-muted); }
	.warn { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--warn); }
	strong { font-weight: 600; }
	ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
	label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
	.actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
</style>
