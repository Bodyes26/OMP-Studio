<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { invoke } from '#lib/backend/ipc.ts';
	import { settingsStore, type CaptureMode } from '#lib/stores/settings.svelte.ts';
	import { DEFAULT_CAPTURE_SHORTCUT } from '#lib/shortcuts/captureShortcut.ts';
	import { IconAppWindow, IconAttach, IconCheck, IconCrop, IconMessageMore, IconPanelLeft } from '#lib/icons.ts';
	import { SHELL_PLATFORM } from '#lib/utils/platform.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import CaptureScene from './general/CaptureScene.svelte';
	import ShortcutRow from './general/ShortcutRow.svelte';
	import { companionShortcut } from './general/companionShortcut.svelte.ts';
	import { shortcutText } from './general/shortcutText.ts';

	const MODE_OPTIONS = [
		{ id: 'area', icon: IconCrop, label: m.settings_capture_mode_area_title, desc: m.settings_capture_mode_area_desc },
		{ id: 'window', icon: IconAppWindow, label: m.settings_capture_mode_window_title, desc: m.settings_capture_mode_window_desc },
		{ id: 'studio', icon: IconPanelLeft, label: m.settings_capture_mode_studio_title, desc: m.settings_capture_mode_studio_desc }
	] as const;

	const uid = $props.id();
	const enabled = $derived(settingsStore.capture.enabled);
	let recordError = $state<string | null>(null);
	let confirmReset = $state(false);
	const error = $derived(
		recordError
			?? (settingsStore.captureShortcutError
				? m.settings_capture_shortcut_conflict({ error: settingsStore.captureShortcutError })
				: null)
	);

	onMount(() => void companionShortcut.load());

	/** Si salva solo cio' che il sistema accetta: sul conflitto resta la precedente. */
	async function record(accelerator: string): Promise<void> {
		recordError = null;
		const current = shortcutText(settingsStore.capture.shortcut);
		if (accelerator === companionShortcut.active) {
			recordError = m.stg_shortcut_used_by({ owner: m.stg_companion_title(), current });
			return;
		}
		try {
			await invoke('capture_set_shortcut', { shortcut: accelerator, mode: settingsStore.capture.defaultMode });
		} catch (failure) {
			console.warn('Registrazione della scorciatoia di cattura non riuscita:', failure);
			recordError = m.stg_shortcut_taken({ combo: shortcutText(accelerator), current });
			return;
		}
		settingsStore.patchCapture({ shortcut: accelerator });
	}

	function setMode(defaultMode: CaptureMode): void {
		settingsStore.patchCapture({ defaultMode });
	}

	function reset(): void {
		confirmReset = false;
		recordError = null;
		settingsStore.reset('capture');
	}
</script>

<SettingsPage section="capture">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmReset = true)}>{m.stg_reset()}</button>
	{/snippet}

	<div class="shortcut">
		<ShortcutRow
			label={m.stg_capture_shortcut()}
			detail={enabled ? m.stg_companion_shortcut_detail() : m.stg_capture_shortcut_off()}
			value={settingsStore.capture.shortcut}
			custom={settingsStore.capture.shortcut !== DEFAULT_CAPTURE_SHORTCUT}
			disabled={!enabled}
			{error}
			onRecord={(accelerator) => void record(accelerator)}
			onDefault={() => void record(DEFAULT_CAPTURE_SHORTCUT)}
		>
			{#snippet trailing()}
				<Switch
					checked={enabled}
					ariaLabel={m.stg_capture_shortcut()}
					onChange={(checked) => { recordError = null; settingsStore.patchCapture({ enabled: checked }); }}
				/>
			{/snippet}
		</ShortcutRow>
	</div>

	<div>
		<strong id="{uid}-modes">{m.stg_capture_mode()}</strong>
		<div class="modes" class:off={!enabled} role="radiogroup" aria-labelledby="{uid}-modes">
			{#each MODE_OPTIONS as option (option.id)}
				{@const selected = settingsStore.capture.defaultMode === option.id}
				<label class:selected>
					<input
						type="radio"
						name="{uid}-mode"
						checked={selected}
						disabled={!enabled}
						aria-label={option.label()}
						aria-describedby="{uid}-{option.id}"
						onchange={() => setMode(option.id)}
					/>
					<CaptureScene mode={option.id} />
					<span class="name">
						<span class="icon"><option.icon /></span>
						<b>{option.label()}</b>
						{#if selected}<span class="check"><IconCheck /></span>{/if}
					</span>
					<small id="{uid}-{option.id}">{option.desc()}</small>
				</label>
			{/each}
		</div>
		<p class="note"><IconMessageMore /><span>{m.stg_capture_note()}</span></p>
	</div>

	<div class="menu-note">
		<p class="note"><IconAttach /><span>{m.stg_capture_menu_note()}</span></p>
		{#if SHELL_PLATFORM === 'other'}
			<p class="note">{m.settings_capture_platform_note()}</p>
		{/if}
	</div>
</SettingsPage>

<ConfirmDialog
	open={confirmReset}
	title={m.stg_reset()}
	message={m.stg_capture_reset_confirm()}
	confirmLabel={m.stg_reset()}
	onConfirm={reset}
	onCancel={() => (confirmReset = false)}
/>

<style>
	.shortcut { border-block: 1px solid var(--line); }
	strong { display: block; margin-bottom: 10px; font-size: var(--text-body); }
	.modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
	.modes.off { opacity: 0.45; }
	label { position: relative; display: flex; flex-direction: column; padding: 9px 9px 13px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-sunken); cursor: pointer; }
	.modes:not(.off) label:hover { background: var(--bg-hover); }
	.modes.off label { cursor: default; }
	.modes label.selected { border-color: var(--brand-ink); background: var(--bg-raised); }
	label:has(input:focus-visible) { box-shadow: var(--focus-wash); }
	input { position: absolute; opacity: 0; pointer-events: none; }
	.name { display: flex; align-items: center; gap: 7px; margin: 12px 4px 0; font-size: var(--text-body); --icon-size: 15px; }
	.icon { display: inline-flex; color: var(--ink-muted); }
	.selected .icon, .check { color: var(--brand-ink); }
	.check { display: inline-flex; margin-left: auto; }
	small { margin: 4px 4px 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.note { display: flex; gap: 9px; margin: 14px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; --icon-size: 14px; }
	.note :global(svg) { flex: none; margin-top: 2px; }
	.menu-note { border-top: 1px solid var(--line); }

	@media (max-width: 760px) {
		.modes { grid-template-columns: 1fr; }
	}
</style>
