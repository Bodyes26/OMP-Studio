<script lang="ts">
	// Percorso nel browser di una cella, dentro la scheda in chat (BRW-006).
	// Gli screenshot stanno al passo in cui sono stati scattati; il clic apre la
	// vista grande dell'intero turno, o il visualizzatore dove la vista non c'e'.
	import { m } from '#lib/paraglide/messages.js';
	import { IconMaximize } from '#lib/icons.ts';
	import { agentUiHooks, browserTurnContext } from '../../ui-context';
	import type { BrowserPath, BrowserStep } from '../browserPath.ts';
	import BrowserStepRow from './BrowserStepRow.svelte';

	let { path, toolCallId }: { path: BrowserPath; toolCallId?: string } = $props();

	const PREVIEW_STEPS = 12;
	const hooks = agentUiHooks();
	const turnPath = browserTurnContext();

	let showAll = $state(false);
	const hiddenCount = $derived(showAll ? 0 : Math.max(0, path.steps.length - PREVIEW_STEPS));
	const canOpen = $derived(!!hooks.openBrowserPath && !!turnPath && !!toolCallId);

	function openPath(stepId?: string) {
		if (!hooks.openBrowserPath || !turnPath || !toolCallId) return;
		hooks.openBrowserPath({ path: () => turnPath(toolCallId), stepId });
	}

	function openShot(step: BrowserStep) {
		if (canOpen) openPath(step.id);
		else if (step.shot) hooks.openImage(step.shot.data, step.shot.mimeType);
	}
</script>

<div class="browser-cell">
	{#if path.omitted > 0}
		<p class="note">{m.bpath_omitted({ count: path.omitted })}</p>
	{/if}
	{#if hiddenCount > 0}
		<button type="button" class="more ui-press" onclick={() => (showAll = true)}>
			{hiddenCount === 1 ? m.bpath_previous_one() : m.bpath_previous_many({ count: hiddenCount })}
		</button>
	{/if}
	<ol>
		{#each path.steps as step, index (step.id)}
			{#if index >= hiddenCount}
				<li>
					<BrowserStepRow {step} number={index + 1} />
					{#if step.shot}
						<button type="button" class="shot" onclick={() => openShot(step)} title={m.bpath_open_shot()}>
							<img src={`data:${step.shot.mimeType};base64,${step.shot.data}`} alt={m.bpath_shot_alt({ number: index + 1 })} />
						</button>
						{#if step.unplaced}<p class="note">{m.bpath_unplaced()}</p>{/if}
					{/if}
				</li>
			{/if}
		{/each}
	</ol>
	{#if canOpen}
		<button type="button" class="ui-button ui-button-ghost open" onclick={() => openPath()}>
			<IconMaximize aria-hidden="true" />
			<span>{m.bpath_open()}</span>
		</button>
	{/if}
</div>

<style>
	.browser-cell {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		min-width: 0;
	}

	ol {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.note {
		margin: 0;
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	.more {
		padding: 0;
		border: none;
		background: none;
		font: inherit;
		font-size: var(--text-sm);
		color: var(--ink-muted);
		cursor: pointer;
	}

	.more:hover {
		color: var(--ink);
	}

	.shot {
		display: block;
		margin: var(--space-1) 0 var(--space-1) calc(2ch + var(--space-2));
		padding: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		overflow: hidden;
		line-height: 0;
		cursor: pointer;
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.shot:hover {
		border-color: var(--line-strong);
	}

	.shot img {
		display: block;
		max-width: min(320px, 100%);
		max-height: 200px;
		object-fit: contain;
	}

	.open {
		--icon-size: 13px;
	}
</style>
