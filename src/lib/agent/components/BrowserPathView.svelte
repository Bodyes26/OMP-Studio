<script lang="ts">
	// Vista grande del percorso nel browser (BRW-008): passi a sinistra, schermata
	// a destra. Legge solo cio' che la chat conserva gia': non riapre la pagina.
	import { tick, untrack } from 'svelte';
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconPencil, IconRefresh } from '#lib/icons.ts';
	import {
		browserStepsCount,
		shotForStep,
		type BrowserPath,
		type BrowserStep
	} from '../tools/browserPath.ts';
	import BrowserStepRow from '../tools/parts/BrowserStepRow.svelte';

	let {
		path,
		stepId,
		embedded = false,
		following = false,
		onFollow,
		onPause,
		onClose,
		onReport,
		onRepeat
	}: {
		path: BrowserPath;
		stepId?: string;
		embedded?: boolean;
		following?: boolean;
		onFollow?: () => void;
		onPause?: (id: string) => void;
		onClose: () => void;
		/** Assenti dove non c'e' un composer (chat di sola lettura). */
		onReport?: (steps: readonly BrowserStep[], index: number) => void;
		onRepeat?: (steps: readonly BrowserStep[]) => void;
	} = $props();

	const steps = $derived(path.steps);
	// Senza un passo richiesto si parte dal primo errore, che di solito e' il
	// motivo per cui si apre la vista; altrimenti dall'inizio.
	let selectedId = $state<string | undefined>(
		untrack(() => stepId ?? path.steps.find((step) => step.error)?.id ?? path.steps[0]?.id)
	);
	const selected = $derived.by(() => {
		if (!following) {
			const index = steps.findIndex((step) => step.id === (embedded ? stepId : selectedId));
			if (index >= 0) return index;
		}
		const lastShot = steps.findLastIndex((step) => step.shot);
		return lastShot >= 0 ? lastShot : steps.length - 1;
	});
	const step = $derived(steps[selected]);
	const shown = $derived(shotForStep(steps, selected));
	const shot = $derived(shown ? steps[shown.index].shot : undefined);
	let listEl = $state<HTMLElement | null>(null);

	$effect(() => {
		if (embedded && step) listEl?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
	});

	const caption = $derived.by(() => {
		if (!shown) return m.bpath_no_shot();
		if (steps[shown.index].unplaced) return m.bpath_unplaced();
		if (shown.when === 'after') return m.bpath_shot_after({ number: shown.index + 1 });
		if (shown.when === 'before') return m.bpath_shot_before({ number: shown.index + 1 });
		return m.bpath_shot_here({ number: shown.index + 1 });
	});

	function select(index: number) {
		const next = steps[index];
		if (!next) return;
		onPause?.(next.id);
		selectedId = next.id;
		void tick().then(() => {
			const row = listEl?.querySelector<HTMLElement>('[aria-current="step"]');
			row?.focus({ preventScroll: true });
			row?.scrollIntoView({ block: 'nearest' });
		});
	}

	function selectShot(direction: 1 | -1) {
		for (let i = selected + direction; i >= 0 && i < steps.length; i += direction) {
			if (steps[i].shot) return select(i);
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
		if (event.key === 'ArrowDown') select(selected + 1);
		else if (event.key === 'ArrowUp') select(selected - 1);
		else if (event.key === 'ArrowRight') selectShot(1);
		else if (event.key === 'ArrowLeft') selectShot(-1);
		else return;
		event.preventDefault();
	}
</script>

{#snippet actions()}
		{#if onRepeat}
			<button type="button" class="ui-button ui-button-secondary" onclick={() => onRepeat(steps)}>
				<IconRefresh aria-hidden="true" />
				<span>{m.bpath_repeat()}</span>
			</button>
		{/if}
{/snippet}

{#snippet content()}
	<!-- Le frecce valgono in tutta la vista, qualunque comando abbia il fuoco. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="layout" class:embedded {onkeydown}>
		<div class="steps" bind:this={listEl}>
			<p class="summary tabular-nums">
				{browserStepsCount(steps.length)}
				{#if path.omitted > 0}· {m.bpath_omitted({ count: path.omitted })}{/if}
			</p>
			<ol aria-label={m.bpath_steps_aria()}>
				{#each steps as entry, index (entry.id)}
					<li>
						<button
							type="button"
							class="row"
							class:selected={index === selected}
							aria-current={index === selected ? 'step' : undefined}
							tabindex={index === selected ? 0 : -1}
							onclick={() => select(index)}
						>
							<BrowserStepRow step={entry} number={index + 1} />
						</button>
					</li>
				{/each}
			</ol>
		</div>
		<div class="stage">
			<div class="canvas">
				{#if shot && shown}
					<img src={`data:${shot.mimeType};base64,${shot.data}`} alt={m.bpath_shot_alt({ number: shown.index + 1 })} />
				{/if}
			</div>
			<footer>
				<div class="captions">
					<span>{caption}</span>
					{#if step?.page}<span class="page" title={step.page}>{m.bpath_page({ url: step.page })}</span>{/if}
				</div>
				{#if onReport && shown}
					<button
						type="button"
						class="ui-button ui-button-primary"
						onclick={() => onReport(steps, shown.index)}
					>
						<IconPencil aria-hidden="true" />
						<span>{m.bpath_report()}</span>
					</button>
				{/if}
			</footer>
		</div>
	</div>
{/snippet}

{#if embedded}
	<div class="inline">
		<div class="tools">
			<button type="button" class="ui-button ui-button-ghost" aria-pressed={following}
				onclick={onFollow}>{m.bpath_follow()}</button>
			{@render actions()}
		</div>
		{@render content()}
	</div>
{:else}
	<Dialog open title={m.bpath_title()} {onClose} size="full" flush initialFocus='[aria-current="step"]' {actions}>
		{@render content()}
	</Dialog>
{/if}

<style>
	.inline {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.tools {
		display: flex;
		justify-content: space-between;
		flex-wrap: wrap;
		padding: var(--space-1);
		border-bottom: 1px solid var(--line);
	}
	.tools [aria-pressed='true'] { background: var(--bg-active); }
	.embedded.layout { flex: 1; grid-template-columns: minmax(210px, 30%) minmax(0, 1fr); }
	@container (max-width: 650px) {
		.embedded.layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(0, 2fr); }
		.embedded .steps { border-right: none; border-bottom: 1px solid var(--line); }
		.embedded footer { flex-wrap: wrap; gap: var(--space-1); }
	}

	.layout {
		display: grid;
		grid-template-columns: minmax(240px, 360px) minmax(0, 1fr);
		height: 100%;
		min-height: 0;
		--icon-size: 14px;
	}

	.steps {
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-2);
		border-right: 1px solid var(--line);
	}

	.summary {
		margin: 0;
		padding: var(--space-1) var(--space-2) var(--space-2);
		font-size: var(--text-meta);
		color: var(--ink-faint);
	}

	ol {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.row {
		width: 100%;
		padding: var(--space-1) var(--space-2);
		border: none;
		border-radius: var(--radius-md);
		background: none;
		cursor: pointer;
	}

	.row:hover {
		background: var(--bg-hover);
	}

	.row.selected {
		background: var(--bg-active);
	}

	.stage {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}

	.canvas {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: 1 1 0;
		min-height: 0;
		padding: var(--space-3);
		background: var(--bg-sunken);
	}

	.canvas img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
		border-radius: var(--radius-md);
	}

	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 52px;
		padding: var(--space-2) var(--space-3);
		border-top: 1px solid var(--line);
	}

	.captions {
		display: flex;
		flex-direction: column;
		min-width: 0;
		font-size: var(--text-sm);
		color: var(--ink);
	}

	.page {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-meta);
		color: var(--ink-muted);
	}

	@media (max-width: 720px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(0, 2fr) minmax(0, 3fr);
		}

		.steps {
			border-right: none;
			border-bottom: 1px solid var(--line);
		}
	}
</style>
