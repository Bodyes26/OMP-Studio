<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import {
		DEFAULT_SETTINGS,
		EDITOR_FONT_SIZE_RANGE,
		SCROLLBACK_RANGE,
		TAB_SIZE_RANGE,
		TERMINAL_FONT_SIZE_RANGE,
		settingsStore
	} from '#lib/stores/settings.svelte.ts';
	import { IconEditor, IconTerminal, IconVolume } from '#lib/icons.ts';
	import { ringBell } from '#lib/terminal/bell.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import CodePreview from './workspace/CodePreview.svelte';
	import FontPicker from './workspace/FontPicker.svelte';
	import NumberStepper from './workspace/NumberStepper.svelte';
	import { loadMonoFonts } from './workspace/monoFonts.svelte.ts';

	type Env = 'editor' | 'terminal';
	let env = $state<Env>('editor');
	let confirming = $state<Env | 'all' | null>(null);
	let previewFont = $state<string | null>(null);
	let audio: AudioContext | null = null;

	onMount(() => {
		void loadMonoFonts();
		return () => void audio?.close();
	});

	const chosenFont = $derived(env === 'editor' ? settingsStore.editor.fontFamily : settingsStore.terminal.fontFamily);
	const shownFont = $derived(previewFont ?? chosenFont);
	const confirmTitle = $derived(
		confirming === 'editor' ? m.stg_ws_reset_editor_confirm()
			: confirming === 'terminal' ? m.stg_ws_reset_terminal_confirm()
				: m.stg_ws_reset_all_confirm()
	);

	function applyReset(): void {
		if (confirming === 'editor') settingsStore.patchEditor({ ...DEFAULT_SETTINGS.editor });
		else if (confirming === 'terminal') settingsStore.patchTerminal({ ...DEFAULT_SETTINGS.terminal });
		else settingsStore.reset('workspace');
		confirming = null;
	}

	function testBell(): void {
		try {
			audio ??= new AudioContext();
			ringBell(audio);
		} catch (error) {
			console.warn('bell test', error);
			noticeDeck.show({ tone: 'warn', text: m.stg_ws_bell_error(), duration: NOTICE_MS.read });
		}
	}
</script>

{#snippet fontRow()}
	<SettingsRow label={m.stg_ws_font()}>
		{#snippet control()}
			{#key env}
				<FontPicker
					label={env === 'editor' ? m.stg_ws_font_editor() : m.stg_ws_font_terminal()}
					value={chosenFont}
					onChange={(fontFamily) => env === 'editor' ? settingsStore.patchEditor({ fontFamily }) : settingsStore.patchTerminal({ fontFamily })}
					onPreview={(name) => (previewFont = name)}
				/>
			{/key}
		{/snippet}
	</SettingsRow>
{/snippet}

{#snippet toggleRow(label: string, detail: string, checked: boolean, onChange: (checked: boolean) => void)}
	<SettingsRow {label} {detail}>
		{#snippet control({ labelId, detailId })}
			<Switch {checked} ariaLabelledBy={labelId} ariaDescribedBy={detailId} {onChange} />
		{/snippet}
	</SettingsRow>
{/snippet}

<SettingsPage section="workspace">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirming = 'all')}>{m.stg_ws_reset_all()}</button>
	{/snippet}

	<div class="workspace">
		<div class="nav">
			<Segmented
				boxed
				ariaLabel={m.stg_ws_surface()}
				value={env}
				options={[
					{ value: 'editor', label: m.settings_workspace_editor_title(), leading: IconEditor },
					{ value: 'terminal', label: m.settings_general_terminal(), leading: IconTerminal }
				]}
				onChange={(next) => { env = next; previewFont = null; }}
			/>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (confirming = env)}>
				{env === 'editor' ? m.stg_ws_reset_editor() : m.stg_ws_reset_terminal()}
			</button>
		</div>

		<div class="grid">
			<div class="fields">
				{@render fontRow()}
				{#if env === 'editor'}
					<SettingsRow label={m.stg_ws_size()} detail={m.stg_ws_size_detail(EDITOR_FONT_SIZE_RANGE)}>
						{#snippet control()}
							<NumberStepper label={m.stg_ws_size_editor()} value={settingsStore.editor.fontSize} range={EDITOR_FONT_SIZE_RANGE} onChange={(fontSize) => settingsStore.patchEditor({ fontSize })} />
						{/snippet}
					</SettingsRow>
					<SettingsRow label={m.stg_ws_tab()} detail={m.stg_ws_tab_detail(TAB_SIZE_RANGE)}>
						{#snippet control()}
							<NumberStepper label={m.stg_ws_tab()} value={settingsStore.editor.tabSize} range={TAB_SIZE_RANGE} onChange={(tabSize) => settingsStore.patchEditor({ tabSize })} />
						{/snippet}
					</SettingsRow>
					{@render toggleRow(m.settings_workspace_line_numbers(), m.stg_ws_line_numbers_detail(), settingsStore.editor.lineNumbers, (lineNumbers) => settingsStore.patchEditor({ lineNumbers }))}
					{@render toggleRow(m.settings_workspace_word_wrap(), m.stg_ws_wrap_detail(), settingsStore.editor.wordWrap, (wordWrap) => settingsStore.patchEditor({ wordWrap }))}
					{@render toggleRow(m.settings_workspace_minimap(), m.stg_ws_minimap_detail(), settingsStore.editor.minimap, (minimap) => settingsStore.patchEditor({ minimap }))}
				{:else}
					<SettingsRow label={m.stg_ws_size()} detail={m.stg_ws_size_detail(TERMINAL_FONT_SIZE_RANGE)}>
						{#snippet control()}
							<NumberStepper label={m.stg_ws_size_terminal()} value={settingsStore.terminal.fontSize} range={TERMINAL_FONT_SIZE_RANGE} onChange={(fontSize) => settingsStore.patchTerminal({ fontSize })} />
						{/snippet}
					</SettingsRow>
					<SettingsRow
						label={m.stg_ws_scrollback()}
						detail={m.stg_ws_scrollback_detail({ min: i18n.formatNumber(SCROLLBACK_RANGE.min), max: i18n.formatNumber(SCROLLBACK_RANGE.max) })}
					>
						{#snippet control()}
							<NumberStepper wide step={1000} label={m.stg_ws_scrollback()} value={settingsStore.terminal.scrollback} range={SCROLLBACK_RANGE} onChange={(scrollback) => settingsStore.patchTerminal({ scrollback })} />
						{/snippet}
					</SettingsRow>
					{@render toggleRow(m.settings_workspace_cursor_blink(), m.stg_ws_blink_detail(), settingsStore.terminal.cursorBlink, (cursorBlink) => settingsStore.patchTerminal({ cursorBlink }))}
					<SettingsRow label={m.settings_workspace_bell()} detail={m.stg_ws_bell_detail()}>
						{#snippet control({ labelId, detailId })}
							<button type="button" class="ui-button ui-button-ghost" onclick={testBell}><IconVolume />{m.stg_ws_bell_test()}</button>
							<Switch checked={settingsStore.terminal.bell} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={(bell) => settingsStore.patchTerminal({ bell })} />
						{/snippet}
					</SettingsRow>
				{/if}
			</div>

			<div class="side">
				<CodePreview kind={env} font={shownFont} />
				<span class="family">{shownFont || m.stg_ws_default_detail()}</span>
				<small>{m.stg_ws_fallback_note()}</small>
			</div>
		</div>
	</div>
</SettingsPage>

<ConfirmDialog
	open={confirming !== null}
	title={confirmTitle}
	cancelLabel={m.common_cancel()}
	confirmLabel={m.stg_reset()}
	onConfirm={applyReset}
	onCancel={() => (confirming = null)}
/>

<style>
	.workspace { display: flex; flex-direction: column; gap: 15px; }
	.nav { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
	.grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
	.side { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
	.family { color: var(--ink-muted); font-size: var(--text-label); }
	small { color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
</style>
