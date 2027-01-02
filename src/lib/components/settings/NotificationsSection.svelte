<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification';
	import { settingsStore, type NotificationStyle } from '#lib/stores/settings.svelte.ts';
	import { notificationManager } from '#lib/stores/notifications.svelte.ts';
	import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
	import { IconBellOff, IconBellRing, IconCheck } from '#lib/icons.ts';
	import AlertBanner from '#lib/components/AlertBanner.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import { IS_MAC, IS_WINDOWS } from '#lib/utils/platform.ts';
	import SettingsBlock from './parts/SettingsBlock.svelte';
	import SettingsPage from './parts/SettingsPage.svelte';
	import SettingsRow from './parts/SettingsRow.svelte';
	import NotificationPreview from './general/NotificationPreview.svelte';

	const uid = $props.id();
	let permissionStatus = $state<'granted' | 'denied' | 'default' | 'unknown'>('unknown');
	let testResult = $state<{ ok: boolean; message: string; diagnostic?: string } | null>(null);
	let sendingTest = $state(false);
	let confirmReset = $state(false);

	const STYLE_OPTIONS: { id: NotificationStyle; label: () => string }[] = [
		{ id: 'brief', label: m.stg_notif_brief },
		{ id: 'detailed', label: m.stg_notif_detailed }
	];

	const denied = $derived(permissionStatus === 'denied');
	const on = $derived(settingsStore.notifications.enabled && !denied);
	const contentHint = $derived(
		!on
			? m.stg_notif_off_hint()
			: settingsStore.notifications.style === 'detailed'
				? m.stg_notif_detailed_hint()
				: m.stg_notif_brief_hint()
	);
	// Una riga per tessera: le copie dello stesso progetto si silenziano insieme (CPN-005).
	const muted = $derived(
		projectOrder.groups.filter((members) =>
			members.some((copy) => settingsStore.notifications.mutedProjects.includes(copy.id))
		)
	);

	async function checkPermission() {
		try {
			const granted = await isPermissionGranted();
			permissionStatus = granted ? 'granted' : 'default';
		} catch {
			permissionStatus = 'unknown';
		}
	}

	async function runTestNotification() {
		if (sendingTest) return;
		sendingTest = true;
		testResult = null;
		try {
			const res = await notificationManager.sendTestNotification();
			if (res.ok) {
				testResult = {
					ok: true,
					message: m.ui_notificationssection_notifica_inviata_con_successo_al_sistema_operativo_f0fb()
				};
			} else {
				testResult = {
					ok: false,
					message: m.settings_notifications_test_undelivered(),
					diagnostic: res.error ?? m.ui_notificationssection_errore_sconosciuto_nel_canale_notifiche_247a()
				};
			}
			await checkPermission();
		} catch (e) {
			testResult = {
				ok: false,
				message: m.ui_notificationssection_errore_durante_l_invio_della_notifica_di_ebdc(),
				diagnostic: String(e)
			};
		} finally {
			sendingTest = false;
		}
	}

	async function toggleSystemNotifications(enabled: boolean) {
		testResult = null;
		if (!enabled) {
			settingsStore.patchNotifications({ enabled: false });
			return;
		}
		try {
			let granted = await isPermissionGranted();
			if (!granted) {
				const res = await requestPermission();
				granted = res === 'granted';
				permissionStatus = res;
			} else {
				permissionStatus = 'granted';
			}
			settingsStore.patchNotifications({ enabled: granted });
		} catch (e) {
			console.warn(m.ui_notificationssection_errore_autorizzazione_notifiche_0900(), e);
			settingsStore.patchNotifications({ enabled: true });
		}
	}

	$effect(() => {
		void checkPermission();
	});
</script>

<SettingsPage section="notifications">
	{#snippet actions()}
		<button type="button" class="ui-button ui-button-secondary" onclick={() => (confirmReset = true)}>{m.stg_reset()}</button>
	{/snippet}

	{#if denied}
		<AlertBanner
			variant="warning"
			title={m.stg_notif_blocked_title({ os: IS_WINDOWS ? 'Windows' : IS_MAC ? 'macOS' : 'Linux' })}
			message={IS_WINDOWS
				? m.stg_notif_blocked_windows()
				: IS_MAC
					? m.stg_notif_blocked_mac()
					: m.stg_notif_blocked_other()}
		/>
	{/if}

	{#if testResult}
		<AlertBanner
			variant={testResult.ok ? 'success' : 'error'}
			title={testResult.ok ? m.ui_notificationssection_test_notifica_completato_365b() : m.ui_notificationssection_test_notifica_fallito_9b03()}
			message={testResult.message}
			diagnostic={testResult.diagnostic}
			dismissible={true}
			onDismiss={() => (testResult = null)}
			onRetry={!testResult.ok ? runTestNotification : undefined}
			retryLabel={m.settings_notifications_btn_retry_test()}
		/>
	{/if}

	<div>
		<SettingsRow label={m.stg_notif_system()} detail={denied ? m.stg_notif_system_blocked() : m.stg_notif_system_detail()}>
			{#snippet control({ labelId, detailId })}
				<Switch
					checked={on}
					disabled={denied}
					ariaLabelledBy={labelId}
					ariaDescribedBy={detailId}
					onChange={(checked) => void toggleSystemNotifications(checked)}
				/>
			{/snippet}
		</SettingsRow>

		<div class="content">
			<strong id="{uid}-content">{m.stg_notif_content()}</strong>
			<div class="styles" role="radiogroup" aria-labelledby="{uid}-content">
				{#each STYLE_OPTIONS as option (option.id)}
					{@const selected = settingsStore.notifications.style === option.id}
					<label class:selected class:off={!on}>
						<input
							type="radio"
							name="{uid}-style"
							checked={selected}
							disabled={!on}
							aria-label={option.label()}
							aria-describedby="{uid}-{option.id}"
							onchange={() => { testResult = null; settingsStore.patchNotifications({ style: option.id }); }}
						/>
						<span class="name">{option.label()}{#if selected}<IconCheck />{/if}</span>
						<NotificationPreview id="{uid}-{option.id}" detailed={option.id === 'detailed'} />
					</label>
				{/each}
			</div>
			<small>{contentHint}</small>
		</div>

		<div class="pair">
			<SettingsRow label={m.stg_notif_sound()} detail={on ? m.stg_notif_sound_detail() : m.stg_notif_sound_off()} disabled={!on}>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={on && settingsStore.notifications.sound}
						disabled={!on}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(sound) => settingsStore.patchNotifications({ sound })}
					/>
				{/snippet}
			</SettingsRow>
			<SettingsRow
				label={IS_WINDOWS ? m.stg_notif_icon_windows() : m.stg_notif_icon_mac()}
				detail={IS_WINDOWS ? m.stg_notif_icon_windows_detail() : m.stg_notif_icon_mac_detail()}
			>
				{#snippet control({ labelId, detailId })}
					<Switch
						checked={settingsStore.notifications.appBadge}
						ariaLabelledBy={labelId}
						ariaDescribedBy={detailId}
						onChange={(appBadge) => settingsStore.patchNotifications({ appBadge })}
					/>
				{/snippet}
			</SettingsRow>
		</div>

		<div class="test">
			<button type="button" class="ui-button ui-button-secondary" disabled={!on || sendingTest} onclick={runTestNotification}>
				<IconBellRing />
				{sendingTest ? m.stg_notif_testing() : m.stg_notif_test()}
			</button>
		</div>
	</div>

	{#if muted.length}
		<SettingsBlock title={m.stg_notif_muted()} icon={IconBellOff} detail={m.stg_notif_muted_detail()}>
			<div>
				{#each muted as members (members[0].id)}
					<SettingsRow label={members[0].name}>
						{#snippet control()}
							<button
								type="button"
								class="ui-button ui-button-secondary"
								aria-label={m.stg_notif_unmute_label({ name: members[0].name })}
								onclick={() => notificationManager.setMuted(members[0].id, false)}
							>
								{m.stg_notif_unmute()}
							</button>
						{/snippet}
					</SettingsRow>
				{/each}
			</div>
		</SettingsBlock>
	{/if}
</SettingsPage>

<ConfirmDialog
	open={confirmReset}
	title={m.stg_reset()}
	message={m.stg_notif_reset_confirm()}
	confirmLabel={m.stg_reset()}
	onConfirm={() => { confirmReset = false; testResult = null; settingsStore.reset('notifications'); }}
	onCancel={() => (confirmReset = false)}
/>

<style>
	.content { padding: 15px 0; border-bottom: 1px solid var(--line); }
	strong { font-size: var(--text-body); font-weight: 550; }
	.styles { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin: 9px 0 6px; }
	label { position: relative; display: flex; flex-direction: column; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-sunken); color: var(--ink-muted); cursor: pointer; }
	label.selected { border-color: var(--brand-ink); background: var(--bg-raised); color: var(--ink); }
	label:has(input:focus-visible) { box-shadow: var(--focus-wash); }
	label.off { opacity: 0.5; cursor: default; }
	input { position: absolute; opacity: 0; pointer-events: none; }
	.name { display: flex; align-items: center; justify-content: space-between; font-size: var(--text-label); --icon-size: 14px; }
	.name :global(svg) { color: var(--brand-ink); }
	small { display: block; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.55; }
	.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: center; border-bottom: 1px solid var(--line); }
	.pair > :global(.row) { border: 0; }
	.test { padding-top: 12px; }
	.test button { display: inline-flex; align-items: center; gap: 7px; --icon-size: 14px; }

	@media (max-width: 760px) {
		.styles, .pair { grid-template-columns: 1fr; }
	}
</style>
