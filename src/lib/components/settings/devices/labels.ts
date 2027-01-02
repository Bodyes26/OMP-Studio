/** Parole per gli stati: mappa, dettaglio e avvisi usano le stesse. */
import { m } from '#lib/paraglide/messages.js';
import { i18n } from '#lib/i18n/i18n.svelte.ts';
import type { ComputerCode, PhoneCode } from './deviceStatus.ts';

export function statusLabel(code: ComputerCode | PhoneCode): string {
	switch (code) {
		case 'stopped': return m.stg_devices_st_stopped();
		case 'unreachable': return m.stg_devices_st_unreachable();
		case 'offline': return m.stg_devices_st_offline();
		case 'incompatible': return m.stg_devices_st_incompatible();
		case 'working': return m.stg_devices_st_working();
		case 'online': return m.stg_devices_st_online();
	}
}

export function lastSeenText(timestamp: number | null, now: number): string {
	if (timestamp === null) return m.devices_seen_unknown();
	const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
	const units: [number, Intl.RelativeTimeFormatUnit][] = [
		[31_536_000, 'year'],
		[2_592_000, 'month'],
		[86_400, 'day'],
		[3600, 'hour'],
		[60, 'minute'],
		[1, 'second']
	];
	const [size, unit] = units.find(([size]) => seconds >= size) ?? units[units.length - 1];
	return m.devices_last_seen({ time: i18n.formatRelativeTime(-Math.floor(seconds / size), unit) });
}
