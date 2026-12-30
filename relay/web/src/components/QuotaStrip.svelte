<!--
  QuotaStrip.svelte — Striscia compatta dei provider in uso (Gate R48, R-REM-08).
  Home V3: sta a destra nella riga sotto «Progetti» e mostra i provider usati dai
  rami attivi con percentuale e barra della finestra piu consumata. Se nessun
  provider e in uso mostra «Quote ›». Il tocco apre il foglio completo.
  Con `sections` legge le quote di tutte le macchine (Home multimacchina);
  con `quota` e `projects` resta la striscia di una sola macchina (chat).
-->
<script lang="ts">
	import type { RemoteQuota, RemoteProject, RemoteQuotaProvider } from '../../../src/protocol.ts';
	import type { QuotaSection } from '../multiMachine.ts';
	import { t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { IconChevronRight, ProviderLogo } from '../icons.ts';
	import {
		getLaneStatus,
		getProvidersInUse,
		getQuotaLevel,
		getWorstQuotaWindow,
		normalizeProvider,
		providerDisplayName
	} from '../projectHelpers.ts';

	interface UsedProviderItem {
		providerRaw: string;
		name: string;
		pct: string;
		label: string;
		usedFraction: number;
		tone: 'ok' | 'warning' | 'exhausted';
	}

	let {
		quota = null,
		projects = [],
		sections = null,
		offlineCount = 0,
		onOpenQuotaSheet
	}: {
		quota?: RemoteQuota | null;
		projects?: readonly RemoteProject[];
		/** Home multimacchina: una sezione per macchina con la sua quota. */
		sections?: readonly QuotaSection[] | null;
		/** Macchine spente: con una sola voce nasconde l'etichetta come nel modello. */
		offlineCount?: number;
		onOpenQuotaSheet: () => void;
	} = $props();

	function itemOf(
		providerRaw: string,
		quotaProvider: RemoteQuotaProvider,
		fraction: number,
		label: string
	): UsedProviderItem {
		return {
			providerRaw,
			name: providerDisplayName(providerRaw),
			pct: `${Math.round(fraction * 100)}%`,
			label: label.toLowerCase(),
			usedFraction: fraction,
			tone: getQuotaLevel(fraction, quotaProvider.status)
		};
	}

	const usedProviders = $derived.by<UsedProviderItem[]>(() => {
		const out = new Map<string, UsedProviderItem>();

		if (sections) {
			// Un ramo attivo porta il provider del suo modello; la quota arriva
			// dalla macchina che possiede quel progetto (R-REM-23).
			for (const section of sections) {
				const quotaProviders = section.quota?.providers ?? [];
				if (quotaProviders.length === 0) continue;
				for (const project of section.projects) {
					for (const lane of project.lanes) {
						if (getLaneStatus(project, lane) === 'idle') continue;
						const raw = lane.agent.provider;
						if (!raw) continue;
						const providerId = normalizeProvider(raw);
						const match = quotaProviders.find(
							(candidate) => normalizeProvider(candidate.provider) === providerId
						);
						if (!match) continue;
						const worst = getWorstQuotaWindow(match);
						if (!worst) continue;
						const fraction = worst.usedFraction ?? 0;
						const existing = out.get(providerId);
						if (existing && existing.usedFraction >= fraction) continue;
						out.set(providerId, itemOf(match.provider, match, fraction, worst.label ?? ''));
					}
				}
			}
			return [...out.values()];
		}

		// Chat: la striscia mostra la quota della macchina del ramo.
		if (!quota?.providers || quota.providers.length === 0) return [];
		const inUse = getProvidersInUse(projects);
		for (const quotaProvider of quota.providers) {
			const providerId = normalizeProvider(quotaProvider.provider);
			if (!inUse.has(providerId)) continue;
			const worst = getWorstQuotaWindow(quotaProvider);
			const fraction = worst?.usedFraction ?? 0;
			const existing = out.get(providerId);
			if (existing && existing.usedFraction >= fraction) continue;
			out.set(providerId, itemOf(quotaProvider.provider, quotaProvider, fraction, worst?.label ?? ''));
		}
		return [...out.values()];
	});

	const showLabel = $derived(
		usedProviders.length === 1 &&
			!(offlineCount > 0 && connection.status === 'connected')
	);
</script>

{#if usedProviders.length === 0}
	<button
		type="button"
		class="hm-quota"
		onclick={onOpenQuotaSheet}
		data-testid="quota"
		aria-label={t('homeQuotaAriaNone')}
	>
		<span class="hm-q hm-q-empty">
			<span>{t('homeQuota')}</span>
			<IconChevronRight />
		</span>
	</button>
{:else}
	<button
		type="button"
		class="hm-quota"
		onclick={onOpenQuotaSheet}
		data-testid="quota"
		aria-label={t('homeQuotaAriaUsed')}
	>
		{#each usedProviders as item (item.providerRaw)}
			<span class="hm-q">
				<ProviderLogo provider={item.providerRaw} size={14} />
				{#if usedProviders.length < 3}
					<span class="hm-q-name">{item.name}</span>
				{/if}
				<strong class="num">{item.pct}</strong>
				<span
					class="hm-meter"
					class:tone-warning={item.tone === 'warning'}
					class:tone-exhausted={item.tone === 'exhausted'}
					aria-hidden="true"
				>
					<i style="width: {Math.max(4, Math.min(100, Math.round(item.usedFraction * 100)))}%"></i>
				</span>
				{#if showLabel && item.label}
					<em>{item.label}</em>
				{/if}
			</span>
		{/each}
	</button>
{/if}

<style>
	.hm-quota {
		display: inline-flex;
		align-items: center;
		gap: 14px;
		margin-left: auto;
		min-height: 44px;
		min-width: 0;
		max-width: 100%;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font-size: 13px;
		color: var(--ink-muted);
		white-space: nowrap;
		overflow: hidden;
		cursor: pointer;
	}

	.hm-quota:active {
		background: var(--bg-hover);
	}

	.hm-q {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.hm-q-name {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.hm-q strong {
		font-weight: 600;
		color: var(--ink);
	}

	.hm-q em {
		font-style: normal;
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.hm-q-empty {
		gap: 4px;
		--icon-size: 14px;
	}

	.num {
		font-variant-numeric: tabular-nums;
	}

	.hm-meter {
		display: block;
		flex: none;
		width: 36px;
		height: 4px;
		border-radius: 2px;
		background: var(--line-strong);
		overflow: hidden;
	}

	.hm-meter i {
		display: block;
		height: 100%;
		background: var(--brand);
	}

	.hm-meter.tone-warning i {
		background: var(--warn);
	}

	.hm-meter.tone-exhausted i {
		background: var(--danger);
	}

	/* A 320 px i nomi e l'etichetta si tolgono per non far scorrere la testata. */
	@media (max-width: 380px) {
		.hm-quota {
			gap: 8px;
			padding: 0 4px;
		}

		.hm-q {
			gap: 4px;
		}

		.hm-q-name,
		.hm-q em {
			display: none;
		}

		.hm-meter {
			width: 24px;
		}
	}
</style>
