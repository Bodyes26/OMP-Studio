<!--
  CompactChoiceCard.svelte.

  Scheda sopra il composer quando `/compact` (scritto o da pulsante) arriva
  con un modello che legge le immagini: snapcompact, soft o remote. La scelta
  si fa tutta da tastiera: appena compare prende il fuoco, frecce e tasti 1-3
  spostano la selezione e Invio conferma; il clic resta una scorciatoia.
  Come la TUI, snapcompact e' la proposta (tasto 1, preselezionata).
  Sparisce da sola alla scelta o con Esc; il composer resta usabile.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose } from '#lib/icons.ts';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { COMPACT_MODES, type CompactMode } from '../compactMode';
	import type { AgentSession } from '../session.svelte';

	let { session, visible = true } = $props<{ session: AgentSession; visible?: boolean }>();

	let selected = $state<CompactMode>(COMPACT_MODES[0]);
	let cardEl = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!visible) return;
		// Una chat in background non ruba il fuoco; appena torna visibile la
		// scheda lo prende cosi' Invio conferma subito la proposta.
		if (typeof document !== 'undefined' && document.hasFocus && !document.hasFocus()) return;
		cardEl?.focus();
	});

	function label(mode: CompactMode): string {
		return mode === 'snapcompact'
			? m.compact_choice_snapcompact()
			: mode === 'soft'
				? m.compact_choice_soft()
				: m.compact_choice_remote();
	}

	function description(mode: CompactMode): string {
		return mode === 'snapcompact'
			? m.compact_choice_snapcompact_desc()
			: mode === 'soft'
				? m.compact_choice_soft_desc()
				: m.compact_choice_remote_desc();
	}

	function choose(mode: CompactMode) {
		void session.compact(undefined, mode);
	}

	function moveSelection(step: number) {
		const current = COMPACT_MODES.indexOf(selected);
		const next = (current + step + COMPACT_MODES.length) % COMPACT_MODES.length;
		selected = COMPACT_MODES[next];
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!visible || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			session.compactChoiceOpen = false;
			return;
		}
		// I tasti valgono solo a composer vuoto: altrimenti sono testo.
		const target = e.target as HTMLElement | null;
		if (target?.closest('input, textarea, [contenteditable="true"]')) return;
		const insideCard = !!cardEl?.contains(target ?? document.activeElement);
		if (insideCard) {
			if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
				e.preventDefault();
				moveSelection(-1);
				return;
			}
			if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
				e.preventDefault();
				moveSelection(1);
				return;
			}
			if (e.key === 'Enter' || e.key === ' ') {
				const button = target instanceof HTMLElement ? target.closest('button') : null;
				// Sulla X lascia operare il pulsante; sulle opzioni e sulla scheda
				// Invio conferma sempre la scelta corrente, non un'opzione vecchia.
				if (button && !button.classList.contains('cc-opt')) return;
				if (e.key === 'Enter' || button?.classList.contains('cc-opt')) {
					e.preventDefault();
					choose(selected);
				}
				return;
			}
		}
		const mode = COMPACT_MODES[Number(e.key) - 1];
		if (mode) {
			e.preventDefault();
			selected = mode;
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<div
	class="compact-choice rv-lift"
	style="--dur: 200ms;"
	role="region"
	aria-label={m.compact_choice_title()}
	tabindex="-1"
	bind:this={cardEl}
>
	<div class="cc-head">
		<div class="cc-q ui-card-title">{m.compact_choice_title()}</div>
		<Tooltip text={m.compact_choice_cancel()}>
			<button
				type="button"
				class="cc-close"
				aria-label={m.compact_choice_cancel()}
				onclick={() => (session.compactChoiceOpen = false)}
			>
				<IconClose aria-hidden="true" />
			</button>
		</Tooltip>
	</div>
	<div class="cc-d">{m.compact_choice_desc()}</div>
	<div class="cc-opts" role="radiogroup" aria-label={m.compact_choice_title()}>
		{#each COMPACT_MODES as mode, index (mode)}
			<button
				type="button"
				class="cc-opt"
				class:sel={selected === mode}
				role="radio"
				aria-checked={selected === mode}
				tabindex={selected === mode ? 0 : -1}
				onclick={() => choose(mode)}
			>
				<span class="cc-opt-l">
					{label(mode)}
					<span class="ui-kbd font-mono">{index + 1}</span>
				</span>
				<span class="cc-opt-dd">{description(mode)}</span>
			</button>
		{/each}
	</div>
</div>

<style>
	.compact-choice {
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-2xl);
		box-shadow: var(--shadow-raise);
		padding: var(--space-3) var(--space-4);
		min-width: 0;
		margin-bottom: var(--space-2);
	}
	.cc-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.cc-close {
		display: inline-flex;
		padding: 4px;
		border: 0;
		background: transparent;
		color: var(--ink-faint);
		border-radius: var(--radius-sm);
		cursor: pointer;
		--icon-size: 14px;
	}
	.cc-close:hover {
		color: var(--ink);
		background: color-mix(in srgb, var(--ink) 8%, transparent);
	}
	.cc-d {
		font-size: var(--text-sm);
		color: var(--ink-muted);
		margin: 2px 0 10px;
	}
	.cc-opts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
		gap: var(--space-2);
	}
	.cc-opt {
		display: flex;
		flex-direction: column;
		gap: 4px;
		align-items: flex-start;
		text-align: left;
		padding: 8px 12px;
		font: inherit;
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		cursor: pointer;
		transition: background-color var(--dur-instant) var(--ease-out), border-color var(--dur-instant) var(--ease-out);
	}
	.cc-opt:hover {
		background: color-mix(in srgb, var(--ink) 6%, transparent);
		border-color: var(--line-strong);
	}
	.cc-opt.sel {
		border-color: var(--brand);
		background: color-mix(in srgb, var(--brand) 7%, transparent);
	}
	.cc-opt-l {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 13.5px;
		font-weight: 500;
		color: var(--ink);
	}
	.cc-opt-dd {
		font-size: var(--text-xs);
		color: var(--ink-muted);
		line-height: 1.4;
	}
</style>
