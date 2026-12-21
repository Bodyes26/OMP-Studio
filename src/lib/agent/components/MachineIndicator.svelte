<!--
  Dove sta girando questa sessione (R-MI-13, F19).

  Compare solo quando il progetto esiste su più di una macchina: su un progetto
  di una sola macchina la domanda non si pone, e un'etichetta fissa sarebbe
  rumore. Il clic apre l'elenco delle copie; sceglierne una passa su quella
  macchina.

  Sempre cliccabile (R-MI-62): una chat vuota passa subito, una chat ferma si
  sposta, un turno in corso prenota il cambio a fine turno. Non c'è più uno
  stato «a turno fermo»: era quello a dire «aspetta la fine del turno» anche
  quando nessuno stava lavorando.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconMonitor } from '#lib/icons.ts';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { escapeDismiss } from '#lib/ui/escapeDismiss.ts';
	import type { MachineChoice } from '../machineChoice.ts';
	import EnvironmentDialog from '#lib/components/machines/EnvironmentDialog.svelte';
	let compare = $state(false);

	let {
		machines,
		current,
		blocked,
		onChange
	}: {
		machines: MachineChoice[];
		current: string;
		/**
		 * Perché il cambio verso quella macchina non può partire adesso (R-MI-62).
		 * È lo stesso predicato del flusso: un turno in corso non compare qui,
		 * perché quello si prenota a fine turno.
		 */
		blocked?: (machineId: string) => string | null;
		onChange: (machineId: string) => void;
	} = $props();

	let open = $state(false);
	let root = $state<HTMLElement | null>(null);
	let triggerEl = $state<HTMLButtonElement | null>(null);

	const currentName = $derived(machines.find((machine) => machine.id === current)?.name ?? current);
	// Una sola macchina: niente indicatore, non c'è nulla da scegliere.
	const visible = $derived(machines.length > 1);

	$effect(() => {
		if (!open) return;
		function onPointerDown(event: PointerEvent) {
			if (root && event.target instanceof Node && !root.contains(event.target)) open = false;
		}
		document.addEventListener('pointerdown', onPointerDown);
		return () => document.removeEventListener('pointerdown', onPointerDown);
	});

	function pick(machine: MachineChoice): void {
		open = false;
		if (machine.id !== current) onChange(machine.id);
	}
</script>

{#if visible}
	<div class="machine-indicator" bind:this={root} use:escapeDismiss={() => (open = false)}>
		<button
			bind:this={triggerEl}
			type="button"
			class="chip"
			title={m.machine_indicator_title({ name: currentName })}
			aria-label={m.machine_indicator_aria({ name: currentName })}
			aria-haspopup="menu"
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			<IconMonitor />
			<span class="chip-name">{currentName}</span>
		</button>
		{#if open}
			<!-- Nel top layer nativo il menu non viene tagliato dagli overflow del
			     piede e anchoredPopover lo ribalta se sopra manca spazio. -->
			<div
				class="menu rv-lift"
				role="menu"
				aria-label={m.machine_indicator_menu()}
				popover="manual"
				use:anchoredPopover={{
					anchor: triggerEl,
					placement: 'top-start',
					offset: 8,
					constrainHeight: true,
					motion: true
				}}
			>
				{#each machines as machine (machine.id)}
					{@const reason = machine.id === current ? null : blocked?.(machine.id) ?? null}
					<button
						type="button"
						role="menuitemradio"
						aria-checked={machine.id === current}
						class="row"
						disabled={reason !== null}
						title={reason ?? undefined}
						onclick={() => pick(machine)}
					>
						<span class="mark">{#if machine.id === current}<IconCheck />{/if}</span>
						<span class="body">
							<span class="name">{machine.name}</span>
							<!-- Il motivo del blocco sta nella riga: un pulsante disattivato
							     non riceve hover, e il solo title non arriverebbe mai. -->
							{#if reason}<span class="why">{reason}</span>{/if}
						</span>
						{#if !machine.online}<span class="off">{m.machine_indicator_offline()}</span>{/if}
					</button>
				{/each}
				<button type="button" class="row" role="menuitem" onclick={() => { open = false; compare = true; }}>
					<span class="mark"><IconMonitor /></span>{m.env_title()}
				</button>
			</div>
		{/if}
	</div>
{/if}

{#if compare}
	<EnvironmentDialog {machines} {current} onClose={() => (compare = false)} />
{/if}

<style>
	.machine-indicator {
		position: relative;
		display: inline-flex;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		max-width: 200px;
		padding: 2px 6px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-size: var(--text-caption);
		cursor: pointer;
		--icon-size: 12px;
		transition: var(--transition-control);
	}
	.chip:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}
	/* A menu aperto la chip resta accesa: e' l'ancora della superficie. */
	.chip[aria-expanded='true'] {
		color: var(--ink);
		background: var(--bg-active);
	}
	/* Il nome della macchina e' un nome proprio: mono, tabulare, con ellissi. */
	.chip-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
		line-height: 1.5;
	}
	.menu {
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
		position: fixed;
		inset: auto;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 200px;
		max-width: min(320px, calc(100vw - 24px));
		max-height: min(var(--anchored-space, calc(100vh - 24px)), 320px);
		overflow-x: hidden;
		overflow-y: auto;
		scrollbar-gutter: stable;
		overscroll-behavior: contain;
		padding: 4px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-raised);
		box-shadow: var(--shadow-overlay);
		z-index: var(--z-overlay);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 7px 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-body);
		font-weight: 450;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	.row:hover:not(:disabled),
	.row:focus-visible {
		background: var(--bg-hover);
	}
	/* La riga non si spegne in blocco: il motivo deve restare leggibile anche
	   quando il pulsante non riceve hover. */
	.row:disabled {
		color: var(--ink-faint);
		cursor: not-allowed;
	}
	.row:disabled .mark {
		opacity: 0.5;
	}
	.row[aria-checked='true'] .name {
		font-weight: 500;
	}
	.mark {
		display: inline-flex;
		width: 14px;
		flex: none;
		--icon-size: 12px;
	}
	/* La spunta e' l'unico segno di selezione: accento per testo, come le voci
	   di branch. */
	.row[aria-checked='true'] .mark {
		color: var(--brand-ink);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 1px;
		flex: 1;
		min-width: 0;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		line-height: 1.45;
	}
	.why {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		line-height: 1.4;
	}
	.off {
		flex: none;
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-weight: 500;
		line-height: 1.4;
	}
</style>
