<!--
  InteractiveTabs.svelte — Intelligent UI: Schede a tab commutabili all'interno della chat.
-->
<script lang="ts">
	import CodeBlock from '../components/CodeBlock.svelte';
	import { m } from '../../paraglide/messages.js';

	export interface TabItem {
		id?: string;
		title: string;
		lang?: string;
		content: string;
	}

	let {
		tabs = [],
		onOpenFile
	}: {
		tabs: TabItem[];
		onOpenFile?: (path: string) => void;
	} = $props();

	let activeIndex = $state(0);
	const activeTab = $derived(tabs[activeIndex] || tabs[0]);
</script>

<div class="interactive-tabs-card">
	<div class="tabs-header" role="tablist">
		{#each tabs as tab, idx (idx)}
			<button
				type="button"
				role="tab"
				class="tab-btn"
				class:active={idx === activeIndex}
				aria-selected={idx === activeIndex}
				onclick={() => (activeIndex = idx)}
			>
				{tab.title || m.l10n_intui_tab_default_title({ n: idx + 1 })}
			</button>
		{/each}
	</div>

	<div class="tab-panel" role="tabpanel">
		{#if activeTab}
			{#if activeTab.lang}
				<CodeBlock lang={activeTab.lang} text={activeTab.content} {onOpenFile} />
			{:else}
				<div class="tab-prose">
					{activeTab.content}
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.interactive-tabs-card {
		margin: var(--space-2) 0;
		border: 1px solid var(--line);
		border-radius: calc(var(--radius) - 4px);
		background: var(--bg-base);
		overflow: hidden;
		/* Container query per adattare i pulsanti e lo scorrimento dei tab */
		container-type: inline-size;
	}

	.tabs-header {
		display: flex;
		gap: 18px;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		overflow-x: auto;
		scroll-snap-type: x mandatory;
		-webkit-overflow-scrolling: touch;
		scrollbar-width: thin;
	}

	.tab-btn {
		flex-shrink: 0;
		scroll-snap-align: start;
		height: 34px;
		padding: 0;
		background: transparent;
		border: none;
		border-bottom: 2px solid transparent;
		font-size: var(--text-trace);
		font-weight: 550;
		color: var(--ink-muted);
		cursor: pointer;
		white-space: nowrap;
		transition: var(--transition-control);
	}

	.tab-btn:hover {
		color: var(--ink);
	}

	.tab-btn.active {
		color: var(--ink);
		border-bottom-color: var(--brand-ink);
	}

	.tab-panel {
		background: var(--bg-sunken);
	}

	/* Il codice e' gia' dentro la card delle schede: niente riquadro annidato. */
	.tab-panel :global(.content-card) {
		margin: 0;
		border: 0;
		border-radius: 0;
	}

	.tab-prose {
		padding: 11px 12px;
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--ink);
		white-space: pre-wrap;
	}

	@media (pointer: coarse) {
		.tab-btn {
			height: 40px;
		}
	}

	@container (max-width: 480px) {
		.tab-btn {
			height: 40px;
		}
	}
</style>
