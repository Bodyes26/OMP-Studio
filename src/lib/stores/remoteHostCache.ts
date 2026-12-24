/**
 * Ultimo riepilogo noto di ogni altra macchina, conservato fra i riavvii
 * (R-MI-11, R-MI-15). Senza, riaprendo Studio con il Mac spento i suoi
 * progetti sparivano dalla barra: niente tessera, niente coda su cui
 * registrare task in attesa che il Mac torni.
 *
 * Si conservano solo progetti e corsie: le code hanno il loro specchio nello
 * store dei task, e sessioni, stato del run e riepilogo per corsia al riavvio
 * sono comunque vecchi (e farebbero notificare un'attesa gia' finita).
 */

import { load, type Store } from '@tauri-apps/plugin-store';
import { throttle } from 'lodash-es';
import type { DesktopHostSnapshot } from '#lib/backend/host.ts';

const FILE = 'remote-hosts.json';
const KEY = 'hosts';

let store: Store | null = null;

async function open(): Promise<Store> {
	store ??= await load(FILE, { autoSave: false });
	return store;
}

let cachedLoad: Promise<Record<string, DesktopHostSnapshot>> | null = null;
let cachedLoaded = false;

export function loadCachedHosts(): Promise<Record<string, DesktopHostSnapshot>> {
	if (cachedLoad) return cachedLoad;
	cachedLoad = (async () => {
		try {
			const value = await (await open()).get<Record<string, DesktopHostSnapshot>>(KEY);
			cachedLoaded = true;
			return value && typeof value === 'object' ? value : {};
		} catch (error) {
			console.warn('Riepiloghi delle altre macchine non letti:', error);
			// Un errore di lettura non deve autorizzare una scrittura che
			// cancellerebbe il file: si riprova al prossimo richiamo.
			cachedLoad = null;
			return {};
		}
	})();
	return cachedLoad;
}

/**
 * Unisce i riepiloghi live con quelli in cache per le sole macchine ancora
 * abbinate (R-MI-11): un peer spento conserva la sua tessera, uno revocato
 * esce dalla cache (PERF-020).
 */
export function mergeCachedHosts(
	live: Readonly<Record<string, DesktopHostSnapshot>>,
	cached: Readonly<Record<string, DesktopHostSnapshot>> | null,
	peerIds: readonly string[]
): Record<string, DesktopHostSnapshot> {
	const result: Record<string, DesktopHostSnapshot> = {};
	for (const id of peerIds) {
		const current = live[id];
		const previous = cached?.[id];
		// Uno snapshot ridotto (versione incompatibile) non descrive le tessere:
		// se c'e' quello pieno in cache si conserva.
		const snapshot = current && !current.reduced ? current : previous ?? current;
		if (snapshot) result[id] = snapshot;
	}
	return result;
}

const writeCachedHosts = throttle(async (hosts: Record<string, DesktopHostSnapshot>) => {
	// Mai scrivere prima che la lettura iniziale sia conclusa: un `{}` al
	// mount cancellerebbe le tessere delle macchine ancora spente.
	await loadCachedHosts();
	const trimmed = Object.fromEntries(Object.entries(hosts)
		.filter(([, snapshot]) => !snapshot.reduced)
		.map(([machine, snapshot]) => [machine, {
			...snapshot, tasks: [], sessions: [], state: undefined, laneStates: undefined
		}]));
	try {
		const target = await open();
		await target.set(KEY, trimmed);
		await target.save();
	} catch (error) {
		console.warn('Riepiloghi delle altre macchine non salvati:', error);
	}
}, 10_000, { leading: true, trailing: true });

let finalFlushHooked = false;

/** Salva i riepiloghi completi; quelli ridotti (versione diversa) non descrivono le tessere. */
export function saveCachedHosts(hosts: Record<string, DesktopHostSnapshot>): void {
	// Prima della lettura iniziale non si scrive nulla; chi chiama riprova
	// quando la cache e' stata applicata.
	if (!cachedLoaded) return;
	if (!finalFlushHooked && typeof window !== 'undefined') {
		finalFlushHooked = true;
		const flush = () => void writeCachedHosts.flush();
		window.addEventListener('pagehide', flush);
		window.addEventListener('beforeunload', flush);
	}
	// PERF-020: al massimo una scrittura ogni 10 s, con l'ultima a riposo o alla chiusura.
	void writeCachedHosts(hosts);
}

/** Scrittura immediata dell'ultimo riepilogo in attesa (chiusura della finestra). */
export function flushCachedHosts(): Promise<void> {
	return Promise.resolve(writeCachedHosts.flush()).then(() => undefined);
}
