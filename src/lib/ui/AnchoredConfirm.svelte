<!--
  AnchoredConfirm.svelte — Conferma agganciata all'elemento che la provoca.

  Sostituisce le finestre del sistema quando la domanda nasce da un oggetto
  preciso (la scheda di un prototipo, lo switch TERMINALE/GUI, la scheda di una
  corsia in creazione): il popover sta a 8 px da quell'oggetto, nel top layer,
  con la superficie dei menu (`--bg-raised`, `--line-strong`, `--radius-lg`,
  `--shadow-overlay`) e l'ingresso `rv-lift` da 150 ms.

  - Annulla e conferma riusano `.ui-button`; `tone="danger"` colora la conferma
    di `--danger` e porta il fuoco iniziale su Annulla, come una finestra di
    sistema.
  - `onConfirm` puo' essere asincrona: mentre gira i pulsanti restano disabili,
    Esc e il clic fuori non chiudono, e il pulsante mostra lo spinner. Se
    l'operazione fallisce l'esito compare **dentro lo stesso popover**, con
    «Riprova» (ripete `onConfirm`) e «Chiudi» (annulla), e il fuoco va su
    Riprova. Una seconda finestra per l'errore sarebbe un secondo contesto da
    ritrovare.
  - Il fuoco torna all'ancora alla chiusura, se e' ancora nella pagina: la
    scheda eliminata puo' sparire, in quel caso non si forza nulla.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { anchoredPopover, type AnchorPlacement } from '#lib/anchoredPopover.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		open = false,
		anchor = null,
		placement = 'bottom-start',
		title,
		body,
		children,
		confirmLabel,
		cancelLabel = m.common_cancel(),
		tone = 'primary',
		errorTitle = m.ui_confirm_error_title(),
		errorCancelLabel = m.common_close(),
		onConfirm,
		onCancel
	}: {
		/** Il popover esiste solo mentre e' aperto: lo stato lo governa il chiamante. */
		open?: boolean;
		anchor?: HTMLElement | null;
		placement?: AnchorPlacement;
		title: string;
		/** Testo semplice del corpo; `children` serve il contenuto ricco. */
		body?: string;
		children?: Snippet;
		confirmLabel: string;
		cancelLabel?: string;
		/** `danger` per cio' che distrugge o interrompe: conferma rossa e fuoco su Annulla. */
		tone?: 'primary' | 'danger';
		/** Titolo dell'esito d'errore, quando il caso ha una frase propria («Prototipo non creato»). */
		errorTitle?: string;
		/** Etichetta dell'uscita dall'errore: «Chiudi» di norma, «Scarta» quando l'oggetto si abbandona. */
		errorCancelLabel?: string;
		/** Se restituisce una promessa, il popover resta fermo finche' non si risolve. */
		onConfirm: () => void | Promise<void>;
		onCancel: () => void;
	} = $props();

	const uid = $props.id();
	const titleId = `${uid}-title`;
	const detailId = `${uid}-detail`;

	let panelEl = $state<HTMLDivElement | null>(null);
	let retryEl = $state<HTMLButtonElement | null>(null);
	let pending = $state(false);
	let failure = $state<string | null>(null);

	// Riaprire lo stesso componente (la scheda resta, la conferma si richiude)
	// non deve mostrare l'errore o lo stato «in corso» della volta prima.
	$effect(() => {
		if (!open) return;
		pending = false;
		failure = null;
	});

	// Ripristino del fuoco all'ancora: `trapFocus` lo farebbe sull'elemento
	// attivo al montaggio (la voce di menu che sparisce), non sull'oggetto che
	// resta a schermo.
	$effect(() => {
		if (!open) return;
		const target = anchor;
		return () => {
			if (target?.isConnected) {
				try {
					target.focus();
				} catch {
					// Ancora non piu' focalizzabile: nessun ripristino da forzare.
				}
			}
		};
	});

	function cancel() {
		if (pending) return;
		onCancel();
	}

	async function run() {
		if (pending) return;
		// Un nuovo tentativo tiene l'esito a schermo: sparire e ricomparire
		// farebbe saltare il DOM e il fuoco sotto chi ha premuto «Riprova».
		pending = true;
		try {
			await onConfirm();
			failure = null;
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error ?? '');
			failure = text.trim() || m.ui_confirm_error_unknown();
			// Il fuoco va su «Riprova»: e' l'azione che ripara, non un'OK da premere.
			requestAnimationFrame(() => retryEl?.focus());
		} finally {
			pending = false;
		}
	}

	// Clic fuori = Annulla, tranne mentre l'operazione gira: il popover resta
	// fermo finche' la promessa non si chiude.
	$effect(() => {
		if (!open) return;
		function onPointerDown(event: PointerEvent) {
			if (pending) return;
			const target = event.target as Node | null;
			if (target && panelEl?.contains(target)) return;
			onCancel();
		}
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => document.removeEventListener('pointerdown', onPointerDown, true);
	});
</script>

{#if open}
	<div
		bind:this={panelEl}
		class="anchored-confirm"
		popover="manual"
		role={tone === 'danger' ? 'alertdialog' : 'dialog'}
		aria-labelledby={titleId}
		aria-describedby={failure || body || children ? detailId : undefined}
		aria-busy={pending ? 'true' : undefined}
		tabindex="-1"
		use:anchoredPopover={{
			anchor,
			placement,
			offset: 8,
			padding: 8,
			constrainHeight: true,
			motion: true
		}}
		use:trapFocus={{
			initialFocus: tone === 'danger' ? '[data-confirm-cancel]' : '[data-confirm-ok]',
			restoreFocus: false,
			onEscape: cancel
		}}
	>
		{#if failure}
			<div id={titleId} class="confirm-title is-error">{errorTitle}</div>
			<p id={detailId} class="confirm-detail confirm-error" role="alert">
				<span class="confirm-error-text">{failure}</span>
			</p>
			<div class="confirm-actions">
				<button
					type="button"
					class="ui-button ui-button-ghost"
					disabled={pending}
					onclick={cancel}
				>
					{errorCancelLabel}
				</button>
				<button
					bind:this={retryEl}
					type="button"
					class="ui-button ui-button-secondary"
					disabled={pending}
					aria-busy={pending ? 'true' : undefined}
					onclick={run}
				>
					{#if pending}
						<span class="confirm-spinner" aria-hidden="true"></span>
					{/if}
					{m.surface_error_retry()}
				</button>
			</div>
		{:else}
			<div id={titleId} class="confirm-title">{title}</div>
			{#if body || children}
				<div id={detailId} class="confirm-detail">
					{#if body}<p class="confirm-text">{body}</p>{/if}
					{@render children?.()}
				</div>
			{/if}
			<div class="confirm-actions">
				<button
					type="button"
					class="ui-button ui-button-ghost"
					data-confirm-cancel="true"
					disabled={pending}
					onclick={cancel}
				>
					{cancelLabel}
				</button>
				<button
					type="button"
					class="ui-button"
					class:ui-button-primary={tone === 'primary'}
					class:ui-button-danger={tone === 'danger'}
					data-confirm-ok="true"
					disabled={pending}
					aria-busy={pending ? 'true' : undefined}
					onclick={run}
				>
					{#if pending}
						<span class="confirm-spinner" aria-hidden="true"></span>
					{/if}
					{confirmLabel}
				</button>
			</div>
		{/if}
	</div>
{/if}

<style>
	/* Nel top layer il popover non viene tagliato da nessun overflow antenato;
	   il piazzamento e il ribaltamento li governa anchoredPopover. */
	.anchored-confirm {
		position: fixed;
		inset: auto;
		margin: 0;
		z-index: var(--z-overlay);
		width: 320px;
		max-width: calc(100vw - 24px);
		max-height: min(var(--anchored-space, calc(100vh - 24px)), 560px);
		overflow-y: auto;
		scrollbar-gutter: stable;
		padding: 14px 16px 12px;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-base);
		line-height: 1.45;
		outline: none;
		/* Stessa durata e sfocatura dei menu a comparsa. */
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
	}

	.anchored-confirm::backdrop {
		background: transparent;
	}

	.confirm-title {
		margin: 0 0 4px;
		font-size: var(--text-md);
		font-weight: 550;
		line-height: 1.3;
		color: var(--ink);
		text-wrap: pretty;
	}

	.confirm-title.is-error {
		color: var(--danger);
	}

	.confirm-detail {
		margin: 0 0 12px;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.confirm-text {
		margin: 0;
	}

	.confirm-error-text {
		font-family: var(--font-mono);
		font-size: var(--text-mono);
		color: var(--ink-muted);
		overflow-wrap: anywhere;
	}

	.confirm-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
	}

	.confirm-spinner {
		display: inline-block;
		flex: none;
		width: 12px;
		height: 12px;
		border: 1.5px solid var(--line-strong);
		border-top-color: currentColor;
		border-radius: var(--radius-full);
		box-sizing: border-box;
		animation: spin 0.8s linear infinite;
	}
</style>
