<!-- Elenco a comparsa di Studio: al posto del menu di sistema quando le scelte sono piu' di quattro o lunghe. -->
<script lang="ts" generics="T extends string = string">
	import type { Component } from 'svelte';
	import { IconCheck, IconSelect } from '#lib/icons.ts';
	import MenuButton from './MenuButton.svelte';

	interface SelectOption { value: T; label: string; detail?: string; icon?: Component; disabled?: boolean }

	let { options, value, ariaLabel, placeholder = '', width = '220px', disabled = false, onChange }: {
		options: readonly SelectOption[];
		value: T;
		ariaLabel: string;
		/** Testo quando il valore non e' fra le scelte. */
		placeholder?: string;
		width?: string;
		disabled?: boolean;
		onChange: (value: T) => void;
	} = $props();

	let open = $state(false);
	let typed = '';
	let typedAt = 0;
	const selected = $derived(options.find((option) => option.value === value));

	function choose(next: T): void {
		open = false;
		if (next !== value) onChange(next);
	}

	/** Come in un menu di sistema: le lettere portano alla prima voce che inizia cosi'. */
	function typeahead(event: KeyboardEvent): void {
		if (event.key.length !== 1 || event.key === ' ' || event.metaKey || event.ctrlKey || event.altKey) return;
		const now = Date.now();
		typed = (now - typedAt > 700 ? '' : typed) + event.key.toLocaleLowerCase();
		typedAt = now;
		const index = options.findIndex((option) => !option.disabled && option.label.toLocaleLowerCase().startsWith(typed));
		if (index >= 0) (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="option"]')[index]?.focus();
	}
</script>

<div class="select" style:--select-width={width}>
	<MenuButton
		{open}
		{disabled}
		dropdown
		align="right"
		hasPopup="listbox"
		{width}
		ariaLabel={`${ariaLabel}: ${selected?.label ?? placeholder}`}
		className="select-trigger"
		onToggle={() => (open = !open)}
		onClose={() => (open = false)}
	>
		{#snippet trigger()}
			{#if selected?.icon}<selected.icon />{/if}
			<span class="value" class:placeholder={!selected}>{selected?.label ?? placeholder}</span>
			<IconSelect />
		{/snippet}
		<!-- svelte-ignore a11y_interactive_supports_focus -->
		<div class="list" role="listbox" aria-label={ariaLabel} onkeydown={typeahead}>
			{#each options as option (option.value)}
				<button
					type="button"
					role="option"
					aria-selected={option.value === value}
					disabled={option.disabled}
					onclick={() => choose(option.value)}
				>
					{#if option.icon}<option.icon />{/if}
					<span class="copy">
						<span>{option.label}</span>
						{#if option.detail}<small>{option.detail}</small>{/if}
					</span>
					{#if option.value === value}<span class="check"><IconCheck /></span>{/if}
				</button>
			{/each}
		</div>
	</MenuButton>
</div>

<style>
	.select { width: var(--select-width); max-width: 100%; }
	.select :global(.menu-button-container), .select :global(.tooltip-wrapper) { display: flex; width: 100%; }
	.select :global(.select-trigger) {
		width: 100%; height: 32px; padding: 0 10px; gap: 8px;
		border-color: var(--line-strong); background: var(--bg-base); color: var(--ink); font-size: var(--text-body);
	}
	.value { flex: 1; min-width: 0; overflow: hidden; text-align: left; text-overflow: ellipsis; }
	.placeholder { color: var(--ink-muted); }
	.list { display: flex; flex-direction: column; gap: 1px; padding: 4px; }
	.list button {
		display: flex; align-items: center; gap: 8px; width: 100%; min-height: 30px; padding: 5px 8px;
		border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink);
		font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer;
	}
	.list button:hover:not(:disabled), .list button:focus-visible { background: var(--bg-hover); outline: none; }
	.list button:disabled { color: var(--ink-faint); cursor: not-allowed; }
	.copy { display: flex; flex-direction: column; flex: 1; min-width: 0; }
	small { color: var(--ink-muted); font-size: var(--text-caption); line-height: 1.4; }
	.check { display: inline-flex; color: var(--brand-ink); }
</style>
