/** I permessi di macOS che Studio Doctor mostra e come si chiamano. */
import { m } from '#lib/paraglide/messages.js';
import type { Component } from 'svelte';
import {
	IconBell, IconHardDrive, IconInspect, IconMic, IconMonitor, IconWifi
} from '#lib/icons.ts';
import type { PermissionState } from '#lib/stores/doctor.svelte.ts';

export interface PermissionMeta {
	id: string;
	icon: Component;
	/** Serve al lavoro normale di Studio: se manca e' un problema. */
	recommended: boolean;
	/** macOS lo applica solo riavviando Studio. */
	restart: boolean;
	label: () => string;
	detail: (state: PermissionState) => string;
}

export const PERMISSIONS: PermissionMeta[] = [
	{
		id: 'screen', icon: IconMonitor, recommended: true, restart: true,
		label: m.stg_dr_pm_screen,
		detail: () => m.stg_dr_pm_screen_desc()
	},
	{
		id: 'disk', icon: IconHardDrive, recommended: true, restart: true,
		label: m.stg_dr_pm_disk,
		detail: () => m.stg_dr_pm_disk_desc()
	},
	{
		id: 'accessibility', icon: IconInspect, recommended: false, restart: true,
		label: m.stg_dr_pm_ax,
		detail: () => m.stg_dr_pm_ax_desc()
	},
	{
		id: 'microphone', icon: IconMic, recommended: false, restart: false,
		label: m.stg_dr_pm_mic,
		detail: () => m.stg_dr_pm_mic_desc()
	},
	{
		id: 'notifications', icon: IconBell, recommended: false, restart: false,
		label: m.stg_dr_pm_notif,
		detail: () => m.stg_dr_pm_notif_desc()
	},
	{
		id: 'network', icon: IconWifi, recommended: false, restart: false,
		label: m.stg_dr_pm_net,
		detail: (state) => state === 'unknown' ? `${m.stg_dr_pm_net_desc()}${m.stg_dr_pm_net_unknown()}` : m.stg_dr_pm_net_desc()
	}
];

export type ShownState = PermissionState | 'restart' | 'skipped';

export function shownState(id: string, state: PermissionState, restartNeeded: readonly string[], skipped: readonly string[]): ShownState {
	if (skipped.includes(id)) return 'skipped';
	if (state === 'granted' && restartNeeded.includes(id)) return 'restart';
	return state;
}

export function stateLabel(shown: ShownState): string {
	return shown === 'granted' ? m.stg_dr_pm_granted()
		: shown === 'denied' ? m.stg_dr_pm_denied()
			: shown === 'ask' ? m.stg_dr_pm_ask()
				: shown === 'restart' ? m.stg_dr_pm_restart()
					: shown === 'skipped' ? m.stg_dr_pm_skipped()
						: m.stg_dr_pm_unknown();
}
