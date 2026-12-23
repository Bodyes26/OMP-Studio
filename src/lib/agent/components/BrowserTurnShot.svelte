<script lang="ts">
	// Ultimo screenshot del turno, visibile senza aprire la scheda (BRW-007).
	import { m } from '#lib/paraglide/messages.js';
	import { agentUiHooks, browserTurnContext } from '../ui-context';
	import { browserStepsCount, type BrowserPath, type BrowserStep } from '../tools/browserPath.ts';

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
	<button type="button" class="turn-shot" onclick={open} title={m.bpath_open()}>
		<img src={`data:${step.shot.mimeType};base64,${step.shot.data}`} alt={m.bpath_last_shot_alt()} />
		<span class="caption">
			<span class="title">{m.bpath_title()}</span>
			<span class="tabular-nums">{browserStepsCount(path.steps.length)}</span>
			{#if errors > 0}
				<span class="errors tabular-nums">{errors === 1 ? m.bpath_errors_one() : m.bpath_errors_many({ count: errors })}</span>
			{/if}
		</span>
	</button>
{/if}

<style>
	.turn-shot {
		display: flex;
		flex-direction: column;
		width: fit-content;
		max-width: min(420px, 100%);
		margin: var(--space-2) 0;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		overflow: hidden;
		cursor: pointer;
		text-align: left;
		transition: border-color var(--dur-fast) var(--ease-out);
	}

	.turn-shot:hover {
		border-color: var(--line-strong);
	}

	img {
		display: block;
		max-width: 100%;
		max-height: 260px;
		object-fit: contain;
	}

	.caption {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-2);
		border-top: 1px solid var(--line);
		font-family: var(--font-ui);
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	.title {
		color: var(--ink);
	}

	.errors {
		color: var(--danger);
	}
</style>
