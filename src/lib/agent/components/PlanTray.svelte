<!--
  PlanTray.svelte (Gate R36).

  Vassoio «Piano in costruzione» sopra il composer: le cinque sezioni del
  formato del Piano si spuntano man mano che l'agente scrive `local://*-plan.md`.
  Le sezioni extra scritte dall'agente si accodano.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconPlan } from '#lib/icons.ts';
	import { Lingering, TRAY_EXIT_MS } from '../motionState.svelte';
	import type { ExpectedSectionId, OutlineItem } from '../planMode';

	let { outline, planFilePath = null, isLab = false, visible = true } = $props<{
		outline: OutlineItem[];
		planFilePath?: string | null;
		isLab?: boolean;
		visible?: boolean;
	}>();

	interface PlanTraySnapshot {
		outline: OutlineItem[];
		planFilePath: string | null;
		isLab: boolean;
	}

	// Il componente resta montato anche a piano finito: Lingering tiene l'ultima
	// fotografia per il tempo dell'uscita, cosi' la striscia si piega invece di
	// sparire e spostare il composer.
	const linger = new Lingering<PlanTraySnapshot>(TRAY_EXIT_MS);
	$effect(() => {
		linger.update(visible ? { outline, planFilePath, isLab } : undefined);
	});
	$effect(() => () => linger.dispose());

	const shown = $derived(linger.shown);
	const done = $derived((shown?.outline ?? []).filter((item: OutlineItem) => item.state === 'done').length);

	function label(item: OutlineItem): string {
		const expected: Record<ExpectedSectionId, () => string> = {
			context: m.plan_section_context,
			approach: m.plan_section_approach,
			files: m.plan_section_files,
			verification: m.plan_section_verification,
			surface: m.plan_section_surface,
			assumptions: m.plan_section_assumptions,
			domain: m.plan_section_domain,
			data: m.plan_section_data,
			design: m.plan_section_design,
			variants: m.plan_section_variants
		};
		return item.expected ? (expected[item.expected as ExpectedSectionId]?.() ?? (item.heading ?? '')) : (item.heading ?? '');
	}
</script>
{#if shown}
	<div class="plan-tray-fold" class:tray-out={linger.leaving} class:tray-in={!linger.leaving}>
		<div class="tray-fold-inner">
			<section class="plan-tray" aria-label={shown.isLab ? m.plan_lab_tray_title() : m.plan_tray_title()}>
				<div class="sr-only" aria-live="polite">{m.plan_tray_progress({ done, total: shown.outline.length })}</div>
				<div class="plan-tray-head">
					<span class="plan-tray-icon" aria-hidden="true"><IconPlan /></span>
					<span class="plan-tray-title">{shown.isLab ? m.plan_lab_tray_title() : m.plan_tray_title()}</span>
					<span class="plan-badge live">{m.plan_tray_progress({ done, total: shown.outline.length })}</span>
					{#if shown.planFilePath}
						<span class="plan-tray-meta font-mono" title={shown.planFilePath}>{shown.planFilePath}</span>
					{/if}
				</div>
				<div class="plan-outline">
					{#each shown.outline as item, index (item.expected ?? `x-${index}-${item.heading}`)}
						<span class="plan-ol {item.state}">
							{#if item.state === 'done'}
								<span class="plan-ol-mark" aria-hidden="true"><IconCheck /></span>
							{:else if item.state === 'writing'}
								<span class="plan-ol-spin" aria-hidden="true"></span>
							{/if}
							{label(item)}
						</span>
					{/each}
				</div>
			</section>
		</div>
	</div>
{/if}

<style>
	/* Stessa geometria delle strisce agganciate sopra il composer: rientro di
	   12 px, bordo --line senza lato inferiore, raggio solo sopra, traccia 12,5. */
	.plan-tray {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0 var(--space-3);
		padding: 7px 10px;
		background: var(--bg-raised);
		border: 1px solid var(--line);
		border-bottom: 0;
		border-radius: var(--radius-xl) var(--radius-xl) 0 0;
		font: 400 var(--text-trace)/1.4 var(--font-ui);
		color: var(--ink);
		min-width: 0;
	}
	.plan-tray-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.plan-tray-icon {
		display: inline-flex;
		color: var(--brand-ink);
	}
	.plan-tray-title {
		font-weight: 550;
		color: var(--ink);
	}
	.plan-tray-meta {
		margin-left: auto;
		font-size: var(--text-meta);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}
	.plan-badge {
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		padding: 1px 7px;
		border-radius: var(--radius-full);
		border: 1px solid var(--line-strong);
		color: var(--ink-muted);
		white-space: nowrap;
	}
	.plan-badge.live {
		color: var(--warn);
		border-color: color-mix(in oklab, var(--warn) 45%, transparent);
	}
	.plan-outline {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.plan-ol {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-meta);
		padding: 2px var(--space-2);
		border-radius: var(--radius-full);
		background: var(--bg-hover);
		color: var(--ink-muted);
		--icon-size: 11px;
		transition: color var(--dur-calm) var(--ease-out);
	}
	.plan-ol.done,
	.plan-ol.writing {
		color: var(--ink);
	}
	/* Le sezioni attese restano leggibili: niente velatura, si distinguono
	   con il grigio tenue e un contorno tenue. */
	.plan-ol.pending {
		background: transparent;
		color: var(--ink-faint);
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.plan-ol-mark {
		display: inline-flex;
	}
	.plan-ol-spin {
		width: 9px;
		height: 9px;
		border: 1.4px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: plan-spin 0.9s linear infinite;
	}
	@keyframes plan-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.plan-ol-spin {
			animation: none;
		}
	}
</style>
