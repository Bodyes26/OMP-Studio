/**
 * Scelta del dispositivo a cui consegnare un avviso (R-REM-38).
 *
 * - Preferisce il dispositivo usato più di recente, misurato con l'ultimo uso
 *   reale registrato dal relay (nessuna posizione né sensore).
 * - Dopo dieci minuti di inattività dei computer preferisce il telefono
 *   raggiungibile (con sottoscrizione Web Push), anche se usato prima.
 * - Senza dati sufficienti per escludere un dispositivo consegna lo stesso:
 *   un doppio avviso è preferibile a uno perso.
 */

import type { HostState, PushNotificationPayload } from './protocol.ts';

export const PHONE_PREFERENCE_IDLE_SECONDS = 10 * 60;

export interface NotificationDevice {
	id: string;
	lastActiveAt: number | null;
	lastSeenAt: number | null;
}

export interface NotificationTargetInput {
	payload: PushNotificationPayload;
	state: HostState | null | undefined;
	/** Dispositivi con almeno una sottoscrizione Web Push valida. */
	pushDeviceIds: ReadonlySet<string>;
	/** Dispositivi con l'app visibile in questo momento: l'avviso locale basta. */
	visibleDeviceIds: ReadonlySet<string>;
	devices: readonly NotificationDevice[];
	now: number;
}

export interface NotificationTarget {
	/** `null` = tutti i dispositivi con sottoscrizione (ritiri e avvisi senza host). */
	targetDeviceId: string | null;
	skip: boolean;
}

function lastUsed(device: NotificationDevice): number | null {
	if (typeof device.lastActiveAt === 'number') return device.lastActiveAt;
	if (typeof device.lastSeenAt === 'number') return device.lastSeenAt;
	return null;
}

export function chooseNotificationTarget(input: NotificationTargetInput): NotificationTarget {
	const { payload, state, pushDeviceIds, visibleDeviceIds, devices, now } = input;
	if (payload.data?.type === 'dismiss') {
		return { targetDeviceId: null, skip: false };
	}

	const candidates = devices
		.filter((device) => pushDeviceIds.has(device.id) && !visibleDeviceIds.has(device.id))
		.map((device) => ({ device, used: lastUsed(device) }))
		.sort((a, b) => {
			if (a.used === null && b.used === null) return a.device.id.localeCompare(b.device.id);
			if (a.used === null) return 1;
			if (b.used === null) return -1;
			return b.used - a.used || a.device.id.localeCompare(b.device.id);
		});

	const phone = candidates[0] ?? null;
	if (!phone) return { targetDeviceId: null, skip: true };

	const idleSeconds = state?.activity?.idleSeconds;
	if (typeof idleSeconds === 'number') {
		if (idleSeconds >= PHONE_PREFERENCE_IDLE_SECONDS) {
			return { targetDeviceId: phone.device.id, skip: false };
		}
		const desktopUsed = now - Math.max(0, idleSeconds) * 1000;
		if (phone.used !== null && desktopUsed >= phone.used) {
			// Il computer è stato usato più di recente del telefono.
			return { targetDeviceId: null, skip: true };
		}
		return { targetDeviceId: phone.device.id, skip: false };
	}

	// Attività del computer non nota: consegna lo stesso al telefono più recente.
	return { targetDeviceId: phone.device.id, skip: false };
}
