import { untrack } from 'svelte';
import { invoke } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { replaceCommandUses } from './commandUses.ts';
import { shiftDay, type UsageData } from './report.ts';
import { flushUsage } from './track.ts';

/** Un mese: l'ordine segue le abitudini di adesso, non quelle di un anno fa. */
const WINDOW_DAYS = 30;
const REFRESH_MS = 60 * 60_000;

let loadedAt = 0;
let loadedPeers = '';

/**
 * Rilegge gli usi dei comandi da questo computer e da quelli abbinati in linea.
 * Si puo' chiamare a ogni apertura della palette: rilegge una volta all'ora o
 * quando cambia chi e' in linea.
 */
export async function refreshCommandUses(): Promise<void> {
	const peers = untrack(() => linkStore.status.peers.filter((peer) => peer.online).map((peer) => peer.id));
	const key = peers.join(',');
	const now = Date.now();
	if (key === loadedPeers && now - loadedAt < REFRESH_MS) return;
	loadedPeers = key;
	loadedAt = now;
	// Un giorno UTC di scarto non conta su una finestra di un mese.
	const fromDay = shiftDay(new Date(now).toISOString().slice(0, 10), 1 - WINDOW_DAYS);
	await flushUsage();
	try {
		const [local, ...remote] = await Promise.all([
			invoke<UsageData>('usage_report', { fromDay }, { background: true }),
			...peers.map((peer) =>
				invoke<UsageData>('usage_report', { fromDay }, { machine: peer, background: true }).catch(() => null))
		]);
		replaceCommandUses([local, ...remote].flatMap((data) =>
			data?.rows.filter((row) => row.feature === 'chat_slash') ?? []));
	} catch {
		// Restano gli usi gia' noti: la palette funziona comunque.
	}
}
