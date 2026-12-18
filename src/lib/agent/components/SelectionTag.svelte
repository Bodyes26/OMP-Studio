<script lang="ts">
	// Tag della selezione attiva nell'editor, mostrato nel composer. Segue la
	// selezione Monaco del progetto della sessione e permette di fissare
	// esplicitamente un'istantanea del testo scelto (CMP-033..035).
	import { m } from '#lib/paraglide/messages.js';
	import { IconFile, IconPin } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import {
		getActiveSelectionReference,
		subscribeSelectionContext,
		toggleSelectionSnapshot,
		type SelectionScope
	} from '../selectionContext';

	let { session }: { session: SelectionScope | null | undefined } = $props();

	let revision = $state(0);

	$effect(() => {
		return subscribeSelectionContext(() => {
			revision = revision + 1;
		});
	});

	const reference = $derived.by(() => {
		void revision;
		if (!session) return null;
		// La lettura dei campi tiene il derive agganciato al cambio progetto.
		void session.cwd;
		void session.projectKey;
		void session.laneId;
		return getActiveSelectionReference(session);
	});

	const label = $derived.by(() => {
		const ref = reference;
		if (!ref) return '';
		if (ref.startLine === ref.endLine) {
			return m.selection_tag_label_line({ file: ref.file, line: String(ref.startLine) });
		}
		return m.selection_tag_label_lines({
			file: ref.file,
			start: String(ref.startLine),
			end: String(ref.endLine)
		});
	});

	function toggleSnapshot() {
		if (!session) return;
		toggleSelectionSnapshot(session);
		revision = revision + 1;
	}
</script>

{#if reference}
	{@const tag = reference}
	<div class="selection-tag-row" role="group" aria-label={m.selection_tag_aria()}>
		<div class="selection-tag" class:is-snapshot={tag.snapshot}>
			<span class="selection-tag-icon" aria-hidden="true"><IconFile /></span>
			<span class="selection-tag-label" title={label}>{label}</span>
			<Tooltip
				text={tag.snapshot ? m.selection_tag_unpin_snapshot() : m.selection_tag_pin_title()}
				placement="top"
				offset={6}
			>
				<button
					type="button"
					class="selection-tag-pin"
					class:active={tag.snapshot}
					aria-pressed={tag.snapshot}
					aria-label={tag.snapshot ? m.selection_tag_unpin_snapshot() : m.selection_tag_pin_snapshot()}
					onclick={toggleSnapshot}
				>
					<span class="selection-tag-pin-icon" aria-hidden="true"><IconPin /></span>
				</button>
			</Tooltip>
		</div>
	</div>
{/if}

<style>
	.selection-tag-row {
		display: flex;
		min-width: 0;
		padding: 8px var(--composer-gutter, 14px) 0;
	}

	.selection-tag {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		max-width: 100%;
		padding: 4px 6px 4px 8px;
		border-radius: var(--radius-md);
		background: var(--bg-hover);
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		animation: selection-tag-in var(--dur-base) var(--ease-reveal);
	}

	.selection-tag.is-snapshot {
		box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--brand) 42%, var(--line));
		background: color-mix(in oklch, var(--brand) 8%, var(--bg-hover));
	}

	.selection-tag-icon {
		display: inline-flex;
		flex: none;
		color: var(--brand-ink);
		--icon-size: 12px;
	}

	.selection-tag-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink);
	}

	.selection-tag-pin {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		flex: none;
		min-height: 20px;
		padding: 1px 5px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-faint);
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		cursor: pointer;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}

	.selection-tag-pin:hover {
		background: var(--bg-active);
		color: var(--ink);
	}

	.selection-tag-pin:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	/* Lo stato attivo resta sull'icona, senza testo aggiunto che allarghi la
	   puntina e tronchi il nome del file (D096). */
	.selection-tag-pin.active {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
		box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--brand) 32%, transparent);
		color: var(--brand-ink);
	}

	.selection-tag-pin-icon {
		display: inline-flex;
		--icon-size: 11px;
	}

	@keyframes selection-tag-in {
		from {
			opacity: 0;
			transform: translateY(-2px);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

</style>
