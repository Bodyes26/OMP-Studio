<!--
  CompareSlider.svelte — Intelligent UI: Slider interattivo di comparazione Prima/Dopo.
-->
<script lang="ts">
	import { IconChevronLeft, IconChevronRight, IconColumns3 } from '../../icons';
	import ContentCard from '../components/ContentCard.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		before = '',
		after = '',
		labelBefore,
		labelAfter
	}: {
		before: string;
		after: string;
		labelBefore?: string;
		labelAfter?: string;
	} = $props();

	// Etichette risolte a render time: se l'autore del blocco non le indica
	// seguono la lingua attiva invece di restare fissate all'italiano.
	const badgeBefore = $derived(labelBefore || m.l10n_intui_compare_before());
	const badgeAfter = $derived(labelAfter || m.l10n_intui_compare_after());

	let splitPercent = $state(50);
	let isDragging = $state(false);
	let containerEl = $state<HTMLElement>();

	function handlePointerDown(e: PointerEvent) {
		isDragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		updateSplit(e);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!isDragging) return;
		updateSplit(e);
	}

	function handlePointerUp() {
		isDragging = false;
	}

	function updateSplit(e: PointerEvent) {
		if (!containerEl) return;
		const rect = containerEl.getBoundingClientRect();
		const x = e.clientX - rect.left;
		const pct = Math.max(10, Math.min(90, (x / rect.width) * 100));
		splitPercent = pct;
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft') {
			splitPercent = Math.max(10, splitPercent - 5);
			e.preventDefault();
		} else if (e.key === 'ArrowRight') {
			splitPercent = Math.min(90, splitPercent + 5);
			e.preventDefault();
		}
	}
</script>

<ContentCard icon={IconColumns3} title={m.l10n_intui_compare_title()}>
<div class="compare-card" bind:this={containerEl}>
	<div class="compare-header">
		<span>{badgeBefore}</span>
		<span>{badgeAfter}</span>
	</div>

	<div class="compare-stage">
		<div class="pane pane-before" style:width="{splitPercent}%">
			<pre class="content-pre">{before}</pre>
		</div>

		<div
			class="divider-handle"
			style:left="{splitPercent}%"
			onpointerdown={handlePointerDown}
			onpointermove={handlePointerMove}
			onpointerup={handlePointerUp}
			onpointercancel={handlePointerUp}
			role="slider"
			aria-valuenow={Math.round(splitPercent)}
			aria-label={m.l10n_intui_compare_divider_aria()}
			tabindex="0"
			onkeydown={handleKeyDown}
		>
			<div class="handle-pill">
				<IconChevronLeft />
				<IconChevronRight />
			</div>
		</div>

		<div class="pane pane-after" style:width="{100 - splitPercent}%">
			<pre class="content-pre">{after}</pre>
		</div>
	</div>
</div>
</ContentCard>

<style>
	.compare-card {
		/* Container query per la maniglia su colonna chat stretta */
		container-type: inline-size;
	}

	.compare-header {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
		padding: 4px 12px;
		border-bottom: 1px solid var(--line);
		font-size: var(--text-caption);
		color: var(--ink-faint);
	}

	.compare-stage {
		position: relative;
		display: flex;
		min-height: 160px;
		max-height: 400px;
		user-select: text;
		touch-action: pan-y;
	}

	.pane {
		overflow: auto;
		height: 100%;
	}

	.pane-after {
		background: var(--bg-base);
	}

	.content-pre {
		margin: 0;
		padding: var(--space-3);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--ink);
		white-space: pre-wrap;
	}

	.divider-handle {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--brand-ink);
		cursor: col-resize;
		transform: translateX(-50%);
		z-index: 10;
		/* touch-action: pan-y permette alla pagina/chat di scorrere verticalmente al tocco */
		touch-action: pan-y;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	/* Hitbox touch allargata ad almeno 44px lungo l'intera altezza del divisore */
	.divider-handle::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: 50%;
		width: 44px;
		transform: translateX(-50%);
	}

	.handle-pill {
		width: 28px;
		height: 28px;
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ink);
		--icon-size: 11px;
		position: relative;
		z-index: 1;
	}

	/* Su touch screen e contenitori stretti la pillola ha bersaglio >=44px */
	@media (pointer: coarse) {
		.handle-pill {
			width: 44px;
			height: 44px;
			--icon-size: 14px;
		}
	}

	@container (max-width: 480px) {
		.handle-pill {
			width: 44px;
			height: 44px;
			--icon-size: 14px;
		}
	}
</style>
