/** Porta in Studio indirizzo, ponte e token di un server appena preparato. */
import { linkStore, devicesSetServer } from '#lib/backend/link.svelte.ts';
import { remoteStore } from '#lib/remote/remoteStore.svelte.ts';

export async function applyServerSeed(seed: { url: string; irohUrl: string; irohToken: string }): Promise<void> {
	await devicesSetServer(seed.url);
	await linkStore.configure({
		enabled: true,
		name: linkStore.status.name || remoteStore.status.machineName,
		relayUrl: seed.irohUrl,
		relayToken: seed.irohToken
	});
}
