<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { settingsStore, type CaptureMode } from '#lib/stores/settings.svelte.ts';
	import {
		formatCaptureShortcut,
		eventToCaptureAccelerator
	} from '#lib/shortcuts/captureShortcut.ts';
	import { IS_MAC, SHELL_PLATFORM } from '#lib/utils/platform.ts';
	import Switch from '#lib/ui/Switch.svelte';

	const MODE_OPTIONS: { id: CaptureMode; label: () => string; desc: () => string }[] = [
		{
			id: 'studio',
			label: () => m.settings_capture_mode_studio_title(),
			desc: () => m.settings_capture_mode_studio_desc()
		},
		{
			id: 'area',
			label: () => m.settings_capture_mode_area_title(),
			desc: () => m.settings_capture_mode_area_desc()
		},
		{
			id: 'window',
			label: () => m.settings_capture_mode_window_title(),
			desc: () => m.settings_capture_mode_window_desc()
		}
	];

	let recording = $state(false);
	const shortcutLabel = $derived(
		formatCaptureShortcut(settingsStore.capture.shortcut, IS_MAC)
	);

	function toggleRecording(): void {
		recording = !recording;
	}

	function handleKeydownCapture(event: KeyboardEvent): void {
		if (!recording) return;
		event.preventDefault();
		event.stopPropagation();
		if (
			event.key === 'Escape' &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey &&
			!event.shiftKey
		) {
			recording = false;
			return;
		}
		const accelerator = eventToCaptureAccelerator(
			{
				key: event.key,
				code: event.code,
				ctrlKey: event.ctrlKey,
				metaKey: event.metaKey,
				altKey: event.altKey,
				shiftKey: event.shiftKey
			},
			IS_MAC
		);
		// I soli modificatori non chiudono la registrazione: si aspetta il tasto.
		if (!accelerator) return;
		recording = false;
		settingsStore.patchCapture({ shortcut: accelerator });
	}

	function setMode(mode: CaptureMode): void {
		settingsStore.patchCapture({ defaultMode: mode });
	}
</script>

<svelte:window onkeydowncapture={handleKeydownCapture} />

<div class="settings-section">
	<div class="section-header">
		<h4>{m.settings_nav_capture()}</h4>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => settingsStore.reset('capture')}>
			{m.settings_section_reset()}
		</button>
	</div>

	<div class="section-group">
		<div class="form-row">
			<div class="form-row-copy">
				<span class="form-row-label">{m.settings_capture_enabled_title()}</span>
				<span class="form-row-desc">{m.settings_capture_enabled_desc()}</span>
			</div>
			<div class="form-row-control">
				<Switch
					checked={settingsStore.capture.enabled}
					ariaLabel={m.settings_capture_enabled_title()}
					onChange={(checked) => settingsStore.patchCapture({ enabled: checked })}
				/>
			</div>
		</div>

		<div class="form-row">
			<div class="form-row-copy">
				<span class="form-row-label">{m.settings_capture_shortcut_title()}</span>
				<span class="form-row-desc">{m.settings_capture_shortcut_desc()}</span>
			</div>
			<div class="form-row-control shortcut-control">
				<kbd class="shortcut-value" class:listening={recording}>{shortcutLabel}</kbd>
				<button
					type="button"
					class="ui-button ui-button-secondary"
					aria-pressed={recording}
					onclick={toggleRecording}
				>
					{recording ? m.settings_capture_recording_action() : m.settings_capture_record()}
				</button>
			</div>
		</div>

		{#if recording}
			<div class="capture-note" role="status">{m.settings_capture_recording_hint()}</div>
		{/if}
		{#if settingsStore.captureShortcutError}
			<div class="capture-note capture-error" role="alert">
				{m.settings_capture_shortcut_conflict({ error: settingsStore.captureShortcutError })}
			</div>
		{/if}
	</div>

	<div class="section-block">
		<div class="block-titles">
			<h4>{m.settings_capture_mode_title()}</h4>
			<span class="block-desc">{m.settings_capture_mode_desc()}</span>
		</div>
		<div
			class="capture-mode-grid"
			role="radiogroup"
			aria-label={m.settings_capture_mode_title()}
		>
			{#each MODE_OPTIONS as option (option.id)}
				<label class="ui-choice">
					<div class="mode-head">
						<input
							type="radio"
							name="settings-capture-mode"
							value={option.id}
							checked={settingsStore.capture.defaultMode === option.id}
							onchange={() => setMode(option.id)}
						/>
						<span class="mode-title">{option.label()}</span>
					</div>
					<p class="mode-desc">{option.desc()}</p>
				</label>
			{/each}
		</div>
	</div>

	{#if SHELL_PLATFORM === 'other'}
		<p class="capture-note">{m.settings_capture_platform_note()}</p>
	{/if}
</div>

<style>
	.settings-section {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
	}

	.section-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--line);
	}

	.section-header h4 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink);
	}

	.section-group {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		overflow: hidden;
	}

	.form-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
	}

	.form-row:last-of-type {
		border-bottom: none;
	}

	.form-row-copy,
	.block-titles {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.form-row-label {
		font-size: var(--text-label);
		font-weight: 500;
		color: var(--ink);
	}

	.form-row-desc,
	.block-desc {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.form-row-control {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.shortcut-control {
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.shortcut-value {
		display: inline-flex;
		align-items: center;
		min-height: 28px;
		padding: 2px 10px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.shortcut-value.listening {
		border-color: var(--brand);
		color: var(--brand);
	}

	.capture-note {
		padding: var(--space-2) var(--space-3);
		font-size: var(--text-caption);
		color: var(--ink-muted);
		border-top: 1px solid var(--line);
		line-height: 1.4;
	}

	.capture-error {
		color: var(--danger, var(--ink));
	}

	.section-block {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.block-titles h4 {
		margin: 0;
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.capture-mode-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--space-3);
	}

	@media (max-width: 640px) {
		.capture-mode-grid {
			grid-template-columns: 1fr;
		}
	}

	.mode-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.mode-title {
		font-size: var(--text-label);
		font-weight: 600;
		color: var(--ink);
	}

	.mode-desc {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		line-height: 1.4;
	}
</style>
