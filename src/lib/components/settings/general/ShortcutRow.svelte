<!-- Riga con una scorciatoia globale e il suo registratore (Companion e Cattura). -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { captureShortcutParts, eventToCaptureAccelerator } from '#lib/shortcuts/captureShortcut.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import SettingsRow from '../parts/SettingsRow.svelte';
	import { shortcutText } from './shortcutText.ts';

	let { label, detail, value, custom = false, disabled = false, error = null, onRecord, onDefault, trailing }: {
		label: string;
		detail: string;
		/** Combinazione attiva, o `null` se non ce n'e' una. */
		value: string | null;
		/** Diversa dalla predefinita: compare «Predefinita». */
		custom?: boolean;
		disabled?: boolean;
		error?: string | null;
		onRecord: (accelerator: string) => void;
		onDefault: () => void;
		trailing?: Snippet;
	} = $props();

	let recording = $state(false);
	let modifierError = $state(false);
	let controlEl = $state<HTMLElement | null>(null);

	const keys = $derived(
		value ? captureShortcutParts(value, IS_MAC).map((key) => (key === 'Space' ? m.stg_shortcut_space() : key)) : []
	);
	const alert = $derived(
		modifierError
			? (IS_MAC ? m.stg_shortcut_need_modifier_mac() : m.stg_shortcut_need_modifier())
			: error
	);

	function toggle(): void {
		recording = !recording;
		modifierError = false;
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (!recording) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
		if (key === 'Escape' && !ctrlKey && !metaKey && !altKey && !shiftKey) {
			recording = false;
			return;
		}
		// I soli modificatori non chiudono la registrazione: si aspetta il tasto.
		if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock'].includes(key)) return;
		// Con il solo Maiusc una scorciatoia globale toglierebbe una lettera a tutto il sistema.
		const needsModifier = !ctrlKey && !metaKey && !altKey && !/^F\d+$/.test(code);
		const accelerator = needsModifier
			? null
			: eventToCaptureAccelerator({ key, code, ctrlKey, metaKey, altKey, shiftKey }, IS_MAC);
		recording = false;
		modifierError = !accelerator;
		if (accelerator) onRecord(accelerator);
	}

	function handlePointerdown(event: PointerEvent): void {
		if (recording && !controlEl?.contains(event.target as Node)) recording = false;
	}
</script>

<svelte:window onkeydowncapture={handleKeydown} onpointerdowncapture={handlePointerdown} />

<SettingsRow {label} {disabled}>
	{#snippet extra()}
		{#if alert && !recording}
			<span class="warn" role="alert">{alert}</span>
		{:else}
			{recording ? m.stg_shortcut_esc() : detail}
		{/if}
	{/snippet}
	{#snippet control({ detailId })}
		<div class="shortcut" bind:this={controlEl}>
			{#if custom && !recording && !disabled}
				<button type="button" class="ui-button ui-button-ghost" onclick={() => { modifierError = false; onDefault(); }}>
					{m.stg_shortcut_default()}
				</button>
			{/if}
			<span class="keys" class:recording class:off={disabled} aria-live="polite">
				{#if recording}
					{m.stg_shortcut_press()}
				{:else if keys.length}
					<span class="sr-only">{shortcutText(value ?? '')}</span>
					{#each keys as key, index (index)}
						{#if !IS_MAC && index > 0}<i aria-hidden="true">+</i>{/if}
						<kbd aria-hidden="true">{key}</kbd>
					{/each}
				{:else}
					{m.stg_shortcut_none()}
				{/if}
			</span>
			<button
				type="button"
				class="ui-button ui-button-secondary"
				aria-pressed={recording}
				aria-label={recording ? m.stg_shortcut_cancel_label({ name: label }) : m.stg_shortcut_change_label({ name: label })}
				aria-describedby={detailId}
				{disabled}
				onclick={toggle}
			>
				{recording ? m.common_cancel() : m.stg_shortcut_change()}
			</button>
			{@render trailing?.()}
		</div>
	{/snippet}
</SettingsRow>

<style>
	.warn { color: var(--warn); }
	.shortcut { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; }
	.keys { position: relative; display: flex; align-items: center; gap: 5px; min-height: 32px; border-radius: var(--radius-md); color: var(--ink-muted); font-size: var(--text-label); }
	.keys.off { opacity: 0.45; }
	.keys.recording { padding: 0 12px; background: var(--bg-sunken); box-shadow: 0 0 0 1px var(--brand-ink); }
	kbd { display: grid; place-items: center; min-width: 27px; height: 27px; padding: 0 8px; box-sizing: border-box; border: 1px solid var(--line-strong); border-bottom-width: 2px; border-radius: var(--radius-sm); background: var(--bg-sunken); color: var(--ink); font-family: var(--font-ui); font-size: var(--text-label); font-weight: 500; line-height: 1; }
	i { color: var(--ink-faint); font-style: normal; }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
