<!-- Consumi dell'assistente, per funzione e per modello: contati a parte dall'agente (CMP-057). -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { assistantSettings, type AssistantKind, type AssistantUsageBucket } from '#lib/stores/composerAssistant.svelte.ts';
	import SettingsFold from '../chat/SettingsFold.svelte';

	const total = $derived(assistantSettings.statsTotal());
	const models = $derived(
		Object.values(assistantSettings.stats.models).sort(
			(a, b) =>
				b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) ||
				b.requests - a.requests ||
				a.model.localeCompare(b.model)
		)
	);

	const kindLabel = (kind: AssistantKind) => (kind === 'classify' ? m.stg_assistant_row_order() : m.stg_assistant_row_rewrite());
	const when = (at: number | null) => (at === null ? '—' : i18n.formatDate(at, { dateStyle: 'short', timeStyle: 'short' }));
</script>

{#snippet numbers(bucket: AssistantUsageBucket)}
	<td>{i18n.formatNumber(bucket.requests)}</td>
	<td>{i18n.formatNumber(bucket.inputTokens)}</td>
	<td>{i18n.formatNumber(bucket.outputTokens)}</td>
	<td>{when(bucket.lastAt)}</td>
{/snippet}

{#snippet head(first: string)}
	<thead>
		<tr>
			<th scope="col">{first}</th>
			<th scope="col">{m.stg_assistant_usage_requests()}</th>
			<th scope="col">{m.stg_assistant_usage_input()}</th>
			<th scope="col">{m.stg_assistant_usage_output()}</th>
			<th scope="col">{m.stg_assistant_usage_last()}</th>
		</tr>
	</thead>
{/snippet}

<SettingsFold
	title={m.stg_assistant_usage()}
	summary={total.requests === 0 ? m.stg_assistant_usage_empty() : m.stg_assistant_usage_summary({ count: i18n.formatNumber(total.requests) })}
>
	{#if total.requests === 0}
		<p>{m.settings_assistant_stats_empty()}</p>
	{:else}
		<table>
			{@render head('')}
			<tbody>
				{#each ['classify', 'rewrite'] as const as kind (kind)}
					<tr><th scope="row">{kindLabel(kind)}</th>{@render numbers(assistantSettings.stats[kind])}</tr>
				{/each}
				<tr class="total"><th scope="row">{m.stg_assistant_usage_total()}</th>{@render numbers(total)}</tr>
			</tbody>
		</table>
		{#if models.length > 0}
			<table>
				{@render head(m.stg_assistant_usage_by_model())}
				<tbody>
					{#each models as row (`${row.kind}:${row.model}`)}
						<tr>
							<th scope="row"><code>{row.model}</code><small>{kindLabel(row.kind)}</small></th>
							{@render numbers(row)}
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	{/if}
</SettingsFold>

<style>
	p { margin: 8px 0 0; color: var(--ink-muted); font-size: var(--text-label); }
	table { width: 100%; border-collapse: collapse; font-size: var(--text-label); font-variant-numeric: tabular-nums; }
	table + table { margin-top: 14px; }
	th, td { padding: 7px 4px; border-bottom: 1px solid var(--line); text-align: right; }
	th:first-child { text-align: left; }
	thead th { color: var(--ink-muted); font-weight: 500; }
	tbody th { font-weight: 600; }
	.total td, .total th { font-weight: 700; border-bottom: 0; }
	code { font-family: var(--font-mono); font-size: var(--text-meta); overflow-wrap: anywhere; }
	small { display: block; color: var(--ink-muted); font-weight: 400; }
</style>
