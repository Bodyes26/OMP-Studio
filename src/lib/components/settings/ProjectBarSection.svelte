<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconAppWindow, IconGrip, IconLayoutGrid, IconListOrdered, IconSchedule, IconSortAlpha } from '#lib/icons.ts';
	import {
		settingsStore,
		type ProjectBarOrder,
		type ProjectLabelStyle,
		type QueueBadgeStyle
	} from '#lib/stores/settings.svelte.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import ProjectBarPreview from './workspace/ProjectBarPreview.svelte';

	let confirming = $state(false);

	const bar = $derived(settingsStore.projectBar);

	// Ogni scelta porta la sua spiegazione: l'effetto si deve capire prima di cambiarla.
	const orders = $derived([
		{ value: 'fixed' as ProjectBarOrder, label: m.settings_project_bar_order_fixed(), leading: IconGrip, detail: m.stg_pb_order_fixed_detail() },
		{ value: 'mru' as ProjectBarOrder, label: m.settings_project_bar_order_mru(), leading: IconSchedule, detail: m.stg_pb_order_mru_detail() },
		{ value: 'priority' as ProjectBarOrder, label: m.settings_project_bar_order_priority(), leading: IconListOrdered, detail: m.stg_pb_order_priority_detail() },
		{ value: 'alpha' as ProjectBarOrder, label: m.settings_project_bar_order_alpha(), leading: IconSortAlpha, detail: m.stg_pb_order_alpha_detail() }
	]);

	// Il segno davanti all'etichetta e' quello che compare nella tessera.
	const badges = $derived(
		([
			{ value: 'count-state' as QueueBadgeStyle, sign: '▸ 3', name: m.ui_projectbarsection_numero_e_stato_1099(), detail: m.stg_pb_badge_state_detail() },
			{ value: 'count' as QueueBadgeStyle, sign: '3', name: m.settings_project_bar_badge_count(), detail: m.stg_pb_badge_count_detail() },
			{ value: 'dot' as QueueBadgeStyle, sign: '•', name: m.settings_project_bar_badge_dot(), detail: m.stg_pb_badge_dot_detail() },
			{ value: 'off' as QueueBadgeStyle, sign: '—', name: m.settings_project_bar_badge_off(), detail: m.stg_pb_badge_off_detail() }
		]).map((option) => ({ ...option, label: `${option.sign}\u2002${option.name}`, ariaLabel: option.name }))
	);
</script>

<SettingsPage section="projectBar">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirming = true)}>{m.stg_reset()}</button>
	{/snippet}

	<ProjectBarPreview />

	<div class="choice">
		<h3 id="pb-order">{m.stg_pb_order_title()}</h3>
		<Segmented boxed fill ariaLabelledBy="pb-order" ariaDescribedBy="pb-order-detail" value={bar.order} options={orders} onChange={(order) => settingsStore.patchProjectBar({ order })} />
		<p id="pb-order-detail">{orders.find((option) => option.value === bar.order)?.detail}</p>
	</div>

	<div class="choice">
		<h3 id="pb-badge">{m.stg_pb_badge_title()}</h3>
		<Segmented boxed fill ariaLabelledBy="pb-badge" ariaDescribedBy="pb-badge-detail" value={bar.queueBadge} options={badges} onChange={(queueBadge) => settingsStore.patchProjectBar({ queueBadge })} />
		<p id="pb-badge-detail">{badges.find((option) => option.value === bar.queueBadge)?.detail}</p>
	</div>

	<div>
		<SettingsRow label={m.stg_pb_name_label()} detail={bar.label === 'name' ? m.stg_pb_name_all_detail() : m.stg_pb_name_open_detail()}>
			{#snippet control({ labelId, detailId })}
				<Segmented
					boxed
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					value={bar.label}
					options={[
						{ value: 'initials' as ProjectLabelStyle, label: m.stg_pb_name_active(), leading: IconAppWindow },
						{ value: 'name' as ProjectLabelStyle, label: m.stg_pb_name_all(), leading: IconLayoutGrid }
					]}
					onChange={(label) => settingsStore.patchProjectBar({ label })}
				/>
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.stg_pb_agent_label()} detail={m.stg_pb_agent_detail()}>
			{#snippet control({ labelId, detailId })}
				<Switch checked={bar.showAgentDot} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={(showAgentDot) => settingsStore.patchProjectBar({ showAgentDot })} />
			{/snippet}
		</SettingsRow>
		<SettingsRow label={m.stg_pb_peek_label()} detail={m.stg_pb_peek_detail()}>
			{#snippet control({ labelId, detailId })}
				<Switch checked={bar.showQueuePeek} ariaLabelledBy={labelId} ariaDescribedBy={detailId} onChange={(showQueuePeek) => settingsStore.patchProjectBar({ showQueuePeek })} />
			{/snippet}
		</SettingsRow>
	</div>
</SettingsPage>

<ConfirmDialog
	open={confirming}
	title={m.stg_pb_reset_confirm()}
	cancelLabel={m.common_cancel()}
	confirmLabel={m.stg_reset()}
	onConfirm={() => { settingsStore.reset('projectBar'); confirming = false; }}
	onCancel={() => (confirming = false)}
/>

<style>
	.choice h3 { margin: 0 0 8px; font-size: var(--text-md); font-weight: 600; }
	.choice p { margin: 7px 0 0; min-height: 18px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.45; }
</style>
