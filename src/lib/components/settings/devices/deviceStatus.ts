/**
 * Stato di computer e telefoni e disposizione della mappa: regole pure, cosi'
 * mappa, dettaglio e avvisi dicono la stessa cosa.
 */

/** `work` al lavoro, `idle` in linea, `warn` da guardare, `down` non collegato. */
export type DeviceMark = 'work' | 'idle' | 'warn' | 'down';

export type ComputerCode = 'stopped' | 'unreachable' | 'offline' | 'incompatible' | 'working' | 'online';
export type PhoneCode = 'stopped' | 'unreachable' | 'offline' | 'online';

/** R-MI-29: oltre un mese di silenzio una macchina va segnalata. */
export const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export function isStale(peer: { online: boolean; lastSeen: number | null }, now: number): boolean {
	return !peer.online && peer.lastSeen !== null && now - peer.lastSeen > STALE_AFTER_MS;
}

export function computerStatus(
	peer: { online: boolean; compatible: boolean; lastSeen: number | null },
	context: { linkEnabled: boolean; keyMissing: boolean; relayReachable: boolean | null; working: boolean; now: number }
): { code: ComputerCode; mark: DeviceMark; stale: boolean } {
	const stale = isStale(peer, context.now);
	if (!context.linkEnabled || context.keyMissing) return { code: 'stopped', mark: 'down', stale };
	if (!peer.online) {
		const code = context.relayReachable === false ? 'unreachable' : 'offline';
		return { code, mark: stale ? 'warn' : 'down', stale };
	}
	if (!peer.compatible) return { code: 'incompatible', mark: 'warn', stale };
	return context.working ? { code: 'working', mark: 'work', stale } : { code: 'online', mark: 'idle', stale };
}

export function phoneStatus(
	online: boolean,
	context: { remoteEnabled: boolean; relayConnected: boolean }
): { code: PhoneCode; mark: DeviceMark } {
	if (!context.remoteEnabled) return { code: 'stopped', mark: 'down' };
	if (!context.relayConnected) return { code: 'unreachable', mark: 'down' };
	return online ? { code: 'online', mark: 'idle' } : { code: 'offline', mark: 'down' };
}

export interface MapSlot {
	/** Centro verticale in pixel. */
	y: number;
}

const ROW = 58;

/**
 * Colonna destra della mappa: prima i collegamenti diretti, poi quelli che
 * passano dal server, con il nodo del server all'altezza del loro centro.
 */
export function mapLayout(direct: number, viaServer: number): { height: number; direct: number[]; viaServer: number[]; meY: number; serverY: number } {
	const total = direct + viaServer;
	const height = Math.max(132, total * ROW + 12);
	const top = (height - total * ROW) / 2 + ROW / 2;
	const ys = Array.from({ length: total }, (_, index) => top + index * ROW);
	const via = ys.slice(direct);
	return {
		height,
		direct: ys.slice(0, direct),
		viaServer: via,
		meY: height / 2,
		serverY: via.length ? (via[0] + via[via.length - 1]) / 2 : height - 36
	};
}
