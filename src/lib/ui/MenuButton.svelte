<script lang="ts">
	/**
	 * MenuButton unificato per la barra del composer e superfici popover.
	 *
	 * - Ancoraggio top-layer (fixed) tramite anchoredPopover, esce verso l'alto
	 *   a 8px dal trigger con ribaltamento automatico se lo spazio sopra manca.
	 * - Animazione rv-lift con --dur-menu (150ms) e blur 3px.
	 * - Nessun title nativo sul trigger: se presente, adotta il Tooltip accessibile.
	 * - Chiusura con click esterno (in cattura) ed Escape con ripristino del focus.
	 * - Tab non viene intrappolato: esce naturalmente e chiude il menu.
	 * - Frecce e Home/End navigano le voci senza interferire con campi input/ricerca.
	 */
	import type { Snippet } from 'svelte';
	import { anchoredPopover } from '#lib/anchoredPopover.ts';
	import { isElementFocusable } from '#lib/focusTrap.ts';
	import Tooltip from './Tooltip.svelte';

	let {
		open = false,
		title,
		ariaLabel,
		tooltip,
		hasPopup = 'menu',
		contentRole,
		maxHeight,
		width = '320px',
		align = 'left',
		dropdown = false,
		className = '',
		disabled = false,
		onToggle,
		onClose,
		trigger,
		children
	} = $props<{
		open: boolean;
		title?: string;
		ariaLabel?: string;
		tooltip?: string;
		hasPopup?: 'menu' | 'dialog' | 'listbox' | 'tree' | 'grid';
		contentRole?: string;
		maxHeight?: string;
		width?: string;
		align?: 'left' | 'right';
		/** Selettore di campo: subito sotto il valore, senza animazione di ingresso. */
		dropdown?: boolean;
		className?: string;
		disabled?: boolean;
		onToggle: () => void;
		onClose: () => void;
		trigger: Snippet;
		children: Snippet;
	}>();

	let triggerBtnEl = $state<HTMLButtonElement | null>(null);
	let popoverEl = $state<HTMLDivElement | null>(null);
	const popoverId = $props.id();
	let focusOnOpen = $state<'first' | 'last' | null>(null);

	const tooltipText = $derived(tooltip || title || '');
	// Il valore esplicito (ariaLabel o tooltip) vince sul titolo generico del
	// menu: chi ascolta deve sentire il dato corrente, non solo il nome del campo.
	const accessibleName = $derived(ariaLabel || tooltip || title || '');

	const popupType = $derived(hasPopup);

	const computedRole = $derived.by(() => {
		if (contentRole) return contentRole;
		if (popupType === 'dialog') return 'dialog';
		if (popupType === 'listbox') return 'region';
		return 'menu';
	});

	function getFocusableElements(container: HTMLElement): HTMLElement[] {
		return Array.from(
			container.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]')
		).filter(isElementFocusable);
	}

	$effect(() => {
		if (open && popoverEl) {
			const target = focusOnOpen;
			focusOnOpen = null;
			requestAnimationFrame(() => {
				if (!popoverEl || !open) return;
				// Se il contenuto gestisce gia' il focus (es. autoFocus input in ModelPickerList), non sovrascrivere
				if (popoverEl.contains(document.activeElement)) return;
				const focusables = getFocusableElements(popoverEl);
				if (focusables.length === 0) return;
				if (target === 'last') {
					focusables[focusables.length - 1].focus();
				} else {
					// Anche listbox e dialog aperti col mouse prendono il fuoco: le
					// frecce funzionano subito senza dover arrivare col Tab.
					focusables[0].focus();
				}
			});
		}
	});

	// Dopo una scelta o un Esc consumato dal contenuto il popover puo' sparire
	// lasciando il fuoco sul documento: in quel caso torna al trigger. Se il
	// chiamante ha gia' spostato il fuoco altrove, non glielo strappiamo.
	function restoreFocusAfterSelection() {
		requestAnimationFrame(() => {
			if (open) return;
			const active = document.activeElement;
			if (!active || active === document.body || active === document.documentElement) {
				triggerBtnEl?.focus();
			}
		});
	}

	function handleTriggerKeyDown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
			if (!open) {
				e.preventDefault();
				focusOnOpen = 'first';
				onToggle();
			}
		} else if (e.key === 'ArrowUp') {
			if (!open) {
				e.preventDefault();
				focusOnOpen = 'last';
				onToggle();
			}
		} else if (e.key === 'Escape' && open) {
			e.stopPropagation();
			onClose();
		}
	}

	function handlePopoverKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
			triggerBtnEl?.focus();
			return;
		}

		if (e.key === 'Tab') {
			// Tab esce naturalmente senza bloccare la tastiera
			requestAnimationFrame(() => {
				if (
					popoverEl &&
					!popoverEl.contains(document.activeElement)
				) {
					onClose();
				}
			});
			return;
		}

		// Non intercettare frecce o Home/End se il focus e' in un campo di testo
		const activeEl = document.activeElement as HTMLElement | null;
		const isTextInput =
			activeEl &&
			(activeEl.tagName === 'INPUT' ||
				activeEl.tagName === 'TEXTAREA' ||
				activeEl.isContentEditable);
		if (isTextInput) {
			return;
		}

		if (!popoverEl || (computedRole !== 'menu' && popupType !== 'listbox')) return;
		const focusables = getFocusableElements(popoverEl).filter(
			(element) => popupType !== 'listbox' || element.getAttribute('role') === 'option'
		);
		if (focusables.length === 0) return;
		const currentIndex = focusables.indexOf(activeEl!);

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			const nextIndex = currentIndex < focusables.length - 1 ? currentIndex + 1 : 0;
			focusables[nextIndex].focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const prevIndex = currentIndex > 0 ? currentIndex - 1 : focusables.length - 1;
			focusables[prevIndex].focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			focusables[0].focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			focusables[focusables.length - 1].focus();
		}
	}

	function handleFocusOut(e: FocusEvent) {
		const related = e.relatedTarget as Node | null;
		// Su macOS un clic su un pulsante non sposta il fuoco e qui arriva `null`:
		// chiudere farebbe riaprire il menu al clic sul trigger. Il clic fuori lo
		// gestisce gia' il listener `pointerdown`.
		if (!related) return;
		if (!popoverEl?.contains(related) && !triggerBtnEl?.contains(related)) {
			onClose();
		}
	}

	$effect(() => {
		if (!open) return;

		const handlePointerDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (!target) return;
			if (triggerBtnEl?.contains(target) || popoverEl?.contains(target)) {
				return;
			}
			onClose();
		};

		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	});
</script>

<div class="menu-button-container">
	<Tooltip text={tooltipText} disabled={open || disabled || !tooltipText} placement="top" offset={6}>
		<button
			bind:this={triggerBtnEl}
			type="button"
			class="menu-button ui-press {className}"
			class:active={open}
			{disabled}
			aria-expanded={open}
			aria-haspopup={popupType}
			aria-controls={open ? popoverId : undefined}
			aria-label={accessibleName}
			onclick={(e) => {
				e.stopPropagation();
				onToggle();
			}}
			onkeydown={handleTriggerKeyDown}
		>
			{@render trigger()}
		</button>
	</Tooltip>

	{#if open}
		<div
			bind:this={popoverEl}
			id={popoverId}
			class="menu-popover"
			class:rv-lift={!dropdown}
			class:align-right={align === 'right'}
			style="width: {width}; {maxHeight ? `--menu-max-height: ${maxHeight};` : ''}"
			role={computedRole}
			aria-label={computedRole === 'dialog' ? accessibleName : undefined}
			tabindex="-1"
			popover="manual"
			use:anchoredPopover={{
				anchor: triggerBtnEl,
				placement: dropdown
					? (align === 'right' ? 'bottom-end' : 'bottom-start')
					: (align === 'right' ? 'top-end' : 'top-start'),
				offset: dropdown ? 6 : 8,
				constrainHeight: true,
				motion: !dropdown
			}}
			onkeydown={handlePopoverKeyDown}
			onkeydowncapture={(e) => {
				if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
					restoreFocusAfterSelection();
				}
			}}
			onclickcapture={() => restoreFocusAfterSelection()}
			onfocusout={handleFocusOut}
		>
			{@render children()}
		</div>
	{/if}
</div>

<style>
	.menu-button-container {
		position: relative;
		display: inline-flex;
		align-items: center;
	}

	.menu-button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 8px;
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		color: var(--ink-muted);
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		cursor: pointer;
		user-select: none;
		white-space: nowrap;
	}

	.menu-button:hover:not(:disabled):not(.active) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.menu-button:active:not(:disabled) {
		background: var(--bg-active);
		color: var(--ink);
	}

	/* Aperto il trigger sale a --bg-active e conserva il bordo: cosi' lo stato
	   non dipende dal puntatore, che puo' essere gia' dentro il menu. */
	.menu-button.active {
		background: var(--bg-active);
		color: var(--ink);
		border-color: var(--line);
	}

	.menu-button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	/* Nel top layer (popover="manual") il menu non viene tagliato da nessun overflow
	   antenato. Il posizionamento fixed e il ribaltamento sono governati da anchoredPopover. */
	.menu-popover {
		position: fixed;
		inset: auto;
		margin: 0;
		z-index: var(--z-overlay);
		max-width: calc(100vw - 24px);
		max-height: min(var(--anchored-space, calc(100vh - 24px)), var(--menu-max-height, 380px));
		overflow-x: hidden;
		overflow-y: auto;
		scrollbar-gutter: stable;
		overscroll-behavior: contain;
		background: var(--bg-raised);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		font-family: var(--font-ui);
		outline: none;
		/* Movimento rapido a token per i menu a comparsa */
		--dur: var(--dur-menu, 150ms);
		--blur: 3px;
	}
</style>
