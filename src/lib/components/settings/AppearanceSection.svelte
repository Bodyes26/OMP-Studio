<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { IconArrowUpRight, IconLoop } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { themeStore } from '#lib/stores/theme.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import LayoutBlock from './appearance/LayoutBlock.svelte';
	import QuotaBlock from './appearance/QuotaBlock.svelte';
	import StudioPreview from './appearance/StudioPreview.svelte';
	import ThemePicker from './appearance/ThemePicker.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';

	let limitsOpen = $state(false);
	let low = $state(false);
	let replay = $state(0);
	let confirmReset = $state(false);

	function tryMotion() {
		if (settingsStore.accessibility.animations && !motionReduced()) replay += 1;
		else noticeDeck.show({ tone: 'info', text: m.stg_appearance_motion_reduced(), duration: NOTICE_MS.brief });
	}

	function reset() {
		confirmReset = false;
		low = false;
		settingsStore.reset('appearance');
	}
</script>

<SettingsPage section="appearance" intro={false}>
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmReset = true)}>{m.stg_reset()}</button>
	{/snippet}

	<section aria-labelledby="stg-appearance-theme">
		<div class="theme-head">
			<h3 id="stg-appearance-theme">{m.stg_appearance_theme()}</h3>
			<span class="current">{themeStore.current}</span>
			<button type="button" class="ui-button ui-button-ghost push" aria-pressed={limitsOpen} onclick={() => (limitsOpen = !limitsOpen)}>
				{limitsOpen ? m.stg_appearance_limits_hide() : m.stg_appearance_limits_show()}
			</button>
			<button type="button" class="ui-button ui-button-ghost" onclick={() => (low = !low)}>
				{m.stg_appearance_quota_try({ pct: low ? 72 : 24 })}
			</button>
		</div>
		<div class="duo">
			<ThemePicker />
			<div class="side">
				<StudioPreview {low} {limitsOpen} {replay} onToggleLimits={() => (limitsOpen = !limitsOpen)} />
				<div>
					<SettingsRow label={m.stg_appearance_indicators()} detail={m.stg_appearance_indicators_detail()}>
						{#snippet control({ labelId })}
							<Segmented
								boxed
								value={settingsStore.appearance.meterStyle}
								options={[
									{ value: 'characters', label: m.settings_appearance_meters_characters() },
									{ value: 'bars', label: m.stg_appearance_bars() }
								]}
								ariaLabelledBy={labelId}
								onChange={(style) => settingsStore.patchMeterStyle(style)}
							/>
						{/snippet}
					</SettingsRow>
					<SettingsRow label={m.stg_appearance_animations()}>
						{#snippet control({ labelId })}
							<Switch
								checked={settingsStore.accessibility.animations}
								ariaLabelledBy={labelId}
								onChange={(animations) => settingsStore.patchAccessibility({ animations })}
							/>
							<button type="button" class="ui-button ui-button-ghost try" onclick={tryMotion}>
								<IconLoop size={14} />{m.stg_appearance_animations_try()}
							</button>
						{/snippet}
					</SettingsRow>
				</div>
			</div>
		</div>
	</section>

	<LayoutBlock />
	<QuotaBlock />

	<div>
		<button type="button" class="ui-button ui-button-ghost queue" onclick={() => settingsStore.openSection('tasks')}>
			{m.stg_appearance_queue_link()}<IconArrowUpRight size={14} />
		</button>
	</div>
</SettingsPage>

<ConfirmDialog
	open={confirmReset}
	title={m.stg_appearance_reset_title()}
	message={m.stg_appearance_reset_message()}
	confirmLabel={m.stg_reset()}
	onConfirm={reset}
	onCancel={() => (confirmReset = false)}
/>

<style>
	.theme-head { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-bottom: 8px; }
	h3 { margin: 0; font-size: var(--text-md); font-weight: 600; letter-spacing: -0.01em; }
	.current { color: var(--ink-muted); font-family: var(--font-mono); font-size: var(--text-label); }
	.push { margin-left: auto; }
	.duo { display: grid; grid-template-columns: minmax(0, 272px) minmax(0, 1fr); gap: 18px; align-items: start; }
	.side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
	@media (max-width: 760px) {
		.duo { grid-template-columns: minmax(0, 1fr); }
	}
	.try, .queue { display: inline-flex; align-items: center; gap: 6px; }
	.queue { color: var(--brand-ink); }
</style>
