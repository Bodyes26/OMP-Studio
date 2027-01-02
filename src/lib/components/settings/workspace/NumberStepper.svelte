<!-- Numero intero con limiti: pulsanti, frecce, Invio per confermare ed Esc per annullare. -->
<script lang="ts">
	import { IconMinus, IconPlus } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { clamp } from '#lib/stores/settings.svelte.ts';

	let { value, range, step = 1, label, wide = false, onChange }: {
		value: number;
		range: { readonly min: number; readonly max: number };
		step?: number;
		label: string;
		wide?: boolean;
		onChange: (value: number) => void;
	} = $props();

	function commit(input: HTMLInputElement, raw: string | number): void {
		// I separatori delle migliaia scritti a mano non contano.
		const next = clamp(String(raw).replace(/[.,\s]/g, ''), range.min, range.max, value);
		input.value = String(next);
		if (next !== value) onChange(next);
	}

	let inputEl = $state() as HTMLInputElement;

	function handleKey(event: KeyboardEvent): void {
		if (event.key === 'Enter') {
			event.preventDefault();
			inputEl.blur();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			inputEl.value = String(value);
			inputEl.blur();
		} else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			event.preventDefault();
			commit(inputEl, value + (event.key === 'ArrowUp' ? step : -step));
		}
	}
</script>

<div class="stepper">
	<button type="button" aria-label={m.stg_ws_decrease({ name: label })} disabled={value <= range.min} onclick={() => commit(inputEl, value - step)}><IconMinus /></button>
	<input
		bind:this={inputEl}
		inputmode="numeric"
		class:wide
		aria-label={label}
		value={String(value)}
		onfocus={() => inputEl.select()}
		onchange={() => commit(inputEl, inputEl.value)}
		onkeydown={handleKey}
	/>
	<button type="button" aria-label={m.stg_ws_increase({ name: label })} disabled={value >= range.max} onclick={() => commit(inputEl, value + step)}><IconPlus /></button>
</div>

<style>
	.stepper { display: flex; align-items: center; height: 30px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-sunken); --icon-size: 13px; }
	.stepper:focus-within { border-color: var(--brand-ink); }
	button { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 26px; padding: 0; border: 0; border-radius: var(--radius-sm); background: none; color: var(--ink-muted); cursor: pointer; }
	button:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	button:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	button:disabled { opacity: 0.35; cursor: default; }
	input { width: 34px; height: 26px; padding: 0 3px; border: 0; outline: none; background: none; color: var(--ink); font: inherit; font-size: var(--text-body); font-variant-numeric: tabular-nums; text-align: center; }
	input.wide { width: 62px; }
</style>
