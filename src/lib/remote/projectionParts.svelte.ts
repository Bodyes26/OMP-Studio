/**
 * Parti della proiezione tenute per chiave: ognuna ha le proprie derivate, cosi'
 * un cambio in un progetto non ricostruisce ne' riserializza gli altri (PERF-021).
 */
export function keyedParts<T>(create: (key: string) => () => T) {
	const parts = new Map<string, { read: () => T; destroy: () => void }>();
	return {
		read(keys: readonly string[]): T[] {
			const live = new Set(keys);
			for (const [key, part] of parts) {
				if (live.has(key)) continue;
				part.destroy();
				parts.delete(key);
			}
			return keys.map((key) => {
				let part = parts.get(key);
				if (!part) {
					let read!: () => T;
					// Radice propria: la parte sopravvive ai giri dell'effetto che la legge.
					const destroy = $effect.root(() => {
						read = create(key);
					});
					part = { read, destroy };
					parts.set(key, part);
				}
				return part.read();
			});
		},
		clear() {
			for (const part of parts.values()) part.destroy();
			parts.clear();
		}
	};
}

/** Restituisce l'elenco precedente finche' gli elementi sono gli stessi. */
export function sameItems<T>() {
	let last: T[] = [];
	return (next: T[]): T[] =>
		next.length === last.length && next.every((item, index) => item === last[index]) ? last : (last = next);
}
