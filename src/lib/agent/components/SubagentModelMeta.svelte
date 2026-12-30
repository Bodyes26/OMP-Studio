<script lang="ts">
	// Riga di metadati di un subagente (provider, modello, ragionamento, ripiego,
	// tipo, retry, contesto, costo). Unica per vassoio, traccia in chat e cassetto
	// cosi' le tre viste non divergono (VSUB-008).
	import { m } from '#lib/paraglide/messages.js';
	import { providerLabel } from '#lib/components/setup/setupProviders.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import type { AgentProgress } from '../wire';
	import { describeSubagentModel, formatSubagentCost } from '../subagentActivity';

	let {
		progress,
		name,
		class: className = ''
	}: { progress: AgentProgress; name?: string; class?: string } = $props();

	const info = $derived(describeSubagentModel(progress, name));
	const provider = $derived(providerLabel(info.providerId));

	type MetaItem = {
		key: string;
		kind: 'model' | 'text' | 'badge';
		text: string;
		cls?: string;
		title?: string;
		provider?: string;
	};

	// Le voci sono una sequenza esplicita: i separatori entrano fra tutte le
	// voci (badge compresi) senza finire dentro l'elemento che va a capo.
	const items = $derived.by<MetaItem[]>(() => {
		const out: MetaItem[] = [];
		if (info.model) {
			out.push({
				key: 'model',
				kind: 'model',
				text: info.model,
				cls: 'model',
				provider: provider || undefined,
				title: progress.resolvedModel
			});
		}
		if (info.effort) {
			out.push({ key: 'effort', kind: 'text', text: info.effort, title: m.subagent_meta_effort_hint() });
		}
		if (info.fallback) {
			out.push({
				key: 'fallback',
				kind: 'badge',
				text: m.subagent_meta_fallback(),
				title: m.subagent_meta_fallback_hint()
			});
		}
		if (info.retry) {
			out.push({
				key: 'retry',
				kind: 'badge',
				text: m.subagent_meta_retry({ attempt: info.retry.attempt, max: info.retry.max }),
				title: info.retry.error
			});
		}
		if (info.agentType) {
			out.push({ key: 'type', kind: 'text', text: info.agentType, cls: 'type' });
		}
		if (info.contextPct !== undefined) {
			out.push({
				key: 'context',
				kind: 'text',
				text: m.subagent_meta_context({ pct: info.contextPct }),
				cls: 'num',
				title: m.subagent_meta_context_hint({
					tokens: (info.contextTokens ?? 0).toLocaleString(),
					window: (info.contextWindow ?? 0).toLocaleString()
				})
			});
		}
		if (info.cost !== undefined) {
			out.push({ key: 'cost', kind: 'text', text: formatSubagentCost(info.cost), cls: 'num' });
		}
		return out;
	});
</script>

{#if items.length > 0}
	<span class="sub-meta {className}">
		{#each items as item, index (item.key)}
			{#if index > 0}<span class="sep" aria-hidden="true">·</span>{/if}
			{#if item.kind === 'model'}
				<span class="item model" title={item.title}>
					{#if info.providerId}<span class="logo"><ProviderLogo provider={info.providerId} size={11} /></span>{/if}
					{#if item.provider}<span class="provider">{item.provider}</span> · {/if}{item.text}
				</span>
			{:else}
				<span class="item {item.cls ?? ''}" class:warn={item.kind === 'badge'} title={item.title}>{item.text}</span>
			{/if}
		{/each}
	</span>
{/if}

<style>
	.sub-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		column-gap: 6px;
		row-gap: 2px;
		min-width: 0;
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		color: var(--ink-faint);
		line-height: 1.4;
	}
	.sep {
		flex-shrink: 0;
		color: var(--ink-faint);
	}
	.model {
		font-family: var(--font-mono);
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}
	.logo {
		display: inline-block;
		margin-right: 4px;
		vertical-align: -2px;
	}
	.provider {
		font-weight: 600;
	}
	.type {
		font-family: var(--font-mono);
	}
	.num,
	.warn {
		font-variant-numeric: tabular-nums;
	}
	.warn {
		color: var(--warn);
	}
</style>
