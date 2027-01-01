<script lang="ts">
	// Ultimo screenshot del turno, visibile senza aprire la scheda (BRW-007).
	import { m } from '#lib/paraglide/messages.js';
	import { agentUiHooks, browserTurnContext } from '../ui-context';
	import { browserStepsCount, type BrowserPath, type BrowserStep } from '../tools/browserPath.ts';
	import { IconDesign, IconGlobe } from '#lib/icons.ts';
	import ContentCard from './ContentCard.svelte';

	let { path, step, toolCallId }: { path: BrowserPath; step: BrowserStep; toolCallId: string } = $props();

	const hooks = agentUiHooks();
	const turnPath = browserTurnContext();
	const errors = $derived(path.steps.filter((entry) => entry.error).length);

	function open() {
		if (hooks.openBrowserPath && turnPath) {
			hooks.openBrowserPath({ path: () => turnPath(toolCallId), stepId: step.id });
		} else if (step.shot) hooks.openImage(step.shot.data, step.shot.mimeType);
	}
</script>

{#if step.shot}
	<div class="turn-shot">
		<ContentCard icon={IconGlobe}>
			{#snippet heading()}
				<span class="title">{m.bpath_title()}</span>
				<span class="meta">{browserStepsCount(path.steps.length)}</span>
				{#if errors > 0}
					<span class="meta errors">{errors === 1 ? m.bpath_errors_one() : m.bpath_errors_many({ count: errors })}</span>
				{/if}
			{/snippet}
			{#snippet actions()}
				{#if hooks.openBrowserDesign}
					<button type="button" class="cc-act" aria-label={m.bpath_design_open()} title={m.bpath_design_open()} onclick={() => hooks.openBrowserDesign?.(toolCallId)}>
						<IconDesign aria-hidden="true" />
					</button>
				{/if}
				<button type="button" class="cc-act" onclick={open}>{m.bpath_open()}</button>
			{/snippet}
			<button type="button" class="shot" onclick={open} title={m.bpath_open()}>
				<img src={`data:${step.shot!.mimeType};base64,${step.shot!.data}`} alt={m.bpath_last_shot_alt()} />
			</button>
		</ContentCard>
	</div>
{/if}

<style>
	.turn-shot {
		max-width: min(420px, 100%);
	}

	.title {
		font-weight: 550;
		white-space: nowrap;
	}

	.meta {
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		color: var(--ink-faint);
	}

	.errors {
		color: var(--danger);
	}

	.shot {
		display: flex;
		justify-content: center;
		width: 100%;
		padding: 12px;
		background: none;
		border: 0;
		cursor: pointer;
	}

	.shot:focus-visible {
		box-shadow: var(--focus-wash);
	}

	img {
		display: block;
		max-width: 100%;
		max-height: 260px;
		object-fit: contain;
	}
</style>
