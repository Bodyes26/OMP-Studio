<!--
	Popover di un ramo in barra (RAM-031): nome, stato in una frase e le azioni,
	una per riga a tutta larghezza. Quella consigliata e' piena.
-->
<script lang="ts">
	import { anchoredPopover } from '#lib/anchoredPopover.ts';

	export interface BranchPopoverAction {
		label: string;
		run: () => void;
		primary?: boolean;
	}

	let { anchor, name, status, actions, onEnter, onLeave, onClose }: {
		anchor: HTMLElement;
		name: string;
		status: string;
		actions: readonly BranchPopoverAction[];
		onEnter: () => void;
		onLeave: () => void;
		onClose: (restoreFocus: boolean) => void;
	} = $props();

	let root = $state<HTMLDivElement | null>(null);

	/** Freccia giu' dalla barra: il fuoco entra nelle azioni. */
	export function focusFirst(): boolean {
		const button = root?.querySelector('button');
		button?.focus();
		return Boolean(button);
	}

	export function contains(node: Node | null): boolean {
		return Boolean(node && root?.contains(node));
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onClose(true);
			return;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		const buttons = [...(root?.querySelectorAll('button') ?? [])];
		const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
		buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={root}
	popover="manual"
	data-passive
	class="branch-popover"
	role="group"
	aria-label={name}
	use:anchoredPopover={{ anchor, placement: 'bottom-start', offset: 4 }}
	onpointerenter={onEnter}
	onpointerleave={onLeave}
	onfocusout={(event) => { if (!contains(event.relatedTarget as Node | null)) onLeave(); }}
	{onkeydown}
>
	<strong>{name}</strong>
	<p>{status}</p>
	{#if actions.length > 0}
		<div class="actions">
			{#each actions as action (action.label)}
				<button type="button" class="ui-press" class:primary={action.primary} onclick={() => { onClose(false); action.run(); }}>
					{action.label}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.branch-popover {
		width: 252px;
		box-sizing: border-box;
		padding: var(--space-3);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font: 400 var(--text-label)/1.45 var(--font-ui);
	}
	strong {
		display: block;
		font-weight: 600;
		font-size: var(--text-body);
		overflow-wrap: anywhere;
	}
	p {
		margin: 2px 0 0;
		color: var(--ink-muted);
	}
	.actions {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: var(--space-3);
	}
	button {
		width: 100%;
		min-height: 32px;
		padding: 0 var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink);
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}
	button:hover {
		border-color: var(--line-strong);
		background: var(--bg-hover);
	}
	button.primary {
		border-color: transparent;
		background: var(--brand-ink);
		color: var(--bg-sunken);
		font-weight: 600;
	}
	button.primary:hover {
		background: color-mix(in oklab, var(--brand-ink) 88%, var(--ink));
	}
	button:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 1px;
	}
</style>
