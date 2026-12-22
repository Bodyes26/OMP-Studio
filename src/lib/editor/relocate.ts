/**
 * Riposizionamento dopo una modifica esterna (EDC-001, EDC-002): funzioni pure.
 *
 * Le righe si allineano su quelle uniche in entrambe le versioni. Una funzione
 * spostata altrove non ha righe allineate: la si ritrova dal nome dichiarato.
 */
import { declaredName, symbolRulesFor } from './symbols.ts';

/** Sostituzione di righe: [start, end) del vecchio testo, [newStart, newEnd) del nuovo. */
export interface LineHunk {
	start: number;
	end: number;
	newStart: number;
	newEnd: number;
}

/** Per ogni riga vecchia (da 0) la riga nuova corrispondente, o -1. */
export function alignLines(before: readonly string[], after: readonly string[]): Int32Array {
	const map = new Int32Array(before.length).fill(-1);
	let head = 0;
	const shortest = Math.min(before.length, after.length);
	while (head < shortest && before[head] === after[head]) map[head] = head++;
	let endA = before.length;
	let endB = after.length;
	while (endA > head && endB > head && before[endA - 1] === after[endB - 1]) map[--endA] = --endB;
	if (head === endA || head === endB) return map;

	// Righe presenti una volta sola in entrambe le parti rimaste.
	const seen = new Map<string, { a: number; b: number }>();
	for (let i = head; i < endA; i++) {
		const entry = seen.get(before[i]);
		if (entry) entry.a = -2;
		else seen.set(before[i], { a: i, b: -1 });
	}
	for (let j = head; j < endB; j++) {
		const entry = seen.get(after[j]);
		if (entry) entry.b = entry.b === -1 ? j : -2;
	}
	const pairs = [...seen.values()].filter((entry) => entry.a >= 0 && entry.b >= 0);

	// Sottosequenza crescente piu' lunga: conserva l'ordine delle righe.
	const tails: number[] = [];
	const previous = new Int32Array(pairs.length).fill(-1);
	for (let i = 0; i < pairs.length; i++) {
		let low = 0;
		let high = tails.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (pairs[tails[mid]].b < pairs[i].b) low = mid + 1;
			else high = mid;
		}
		if (low > 0) previous[i] = tails[low - 1];
		tails[low] = i;
	}
	for (let i = tails.at(-1) ?? -1; i !== -1; i = previous[i]) map[pairs[i].a] = pairs[i].b;

	// Le righe uguali accanto a una allineata la seguono, senza incrociarsi.
	let limit = head;
	for (let i = head; i < endA; i++) {
		if (map[i] === -1 && i > head && map[i - 1] !== -1) {
			const next = map[i - 1] + 1;
			if (next < endB && before[i] === after[next]) map[i] = next;
		}
		if (map[i] !== -1) {
			// Un ancoraggio gia' superato dall'estensione precedente non vale piu'.
			if (map[i] < limit) map[i] = -1;
			else limit = map[i] + 1;
		}
	}
	let ceiling = endB;
	for (let i = endA - 1; i >= head; i--) {
		if (map[i] !== -1) {
			ceiling = map[i];
			continue;
		}
		const candidate = ceiling - 1;
		const floor = i > head && map[i - 1] !== -1 ? map[i - 1] : head - 1;
		if (candidate > floor && i + 1 <= endA && before[i] === after[candidate] && !takenBefore(map, i, candidate)) {
			map[i] = candidate;
			ceiling = candidate;
		}
	}
	return map;
}

/** Vero se una riga precedente e' gia' allineata a `target` o oltre. */
function takenBefore(map: Int32Array, index: number, target: number): boolean {
	for (let i = index - 1; i >= 0; i--) if (map[i] !== -1) return map[i] >= target;
	return false;
}

/** Sostituzioni minime che portano da una versione all'altra. */
export function hunksOf(map: Int32Array, afterLength: number): LineHunk[] {
	const hunks: LineHunk[] = [];
	let start = 0;
	let newStart = 0;
	for (let i = 0; i <= map.length; i++) {
		const mapped = i === map.length ? afterLength : map[i];
		if (mapped === -1) continue;
		if (i > start || mapped > newStart) hunks.push({ start, end: i, newStart, newEnd: mapped });
		start = i + 1;
		newStart = mapped + 1;
	}
	return hunks;
}

export interface Relocation {
	/** Riga nuova, da 1. */
	line: number;
	/** Dichiarazione che conteneva la riga e non esiste piu'. */
	removed: string | null;
}

/** Una riga come `}` o vuota si ripete ovunque: da sola non identifica nulla. */
function distinctive(line: string): boolean {
	return (line.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;
}

export function createRelocator(path: string, before: readonly string[], after: readonly string[], map: Int32Array) {
	const rules = symbolRulesFor(path);
	const declarations = (lines: readonly string[]) =>
		lines.flatMap((text, index) => {
			const name = declaredName(rules, text);
			return name ? [{ name, index }] : [];
		});
	const old = rules.length ? declarations(before) : [];
	const now = rules.length ? declarations(after) : [];

	/** Riga allineata piu' vicina, conservando la distanza. */
	function nearest(index: number, from: number, to: number): number | null {
		for (let step = 0; index - step >= from || index + step < to; step++) {
			for (const at of [index - step, index + step]) {
				if (at < from || at >= to || map[at] === -1) continue;
				if (step > 0 && !distinctive(before[at])) continue;
				return map[at] + (index - at);
			}
		}
		return null;
	}

	const clamp = (index: number) => Math.min(Math.max(index, 0), Math.max(after.length - 1, 0)) + 1;

	return function relocate(line: number): Relocation {
		const index = Math.min(Math.max(line - 1, 0), Math.max(before.length - 1, 0));
		const position = old.findLastIndex((entry) => entry.index <= index);
		const symbol = position === -1 ? null : old[position];
		const whole = (removed: string | null): Relocation => ({
			line: clamp(nearest(index, 0, before.length) ?? index),
			removed
		});
		if (!symbol) return whole(null);

		const end = old[position + 1]?.index ?? before.length;
		let body = 0;
		let kept = 0;
		for (let i = symbol.index + 1; i < end; i++) {
			if (!distinctive(before[i])) continue;
			body++;
			if (map[i] !== -1) kept++;
		}
		// Il corpo e' rimasto: spostato in blocco o rinominato.
		const aligned = map[symbol.index] !== -1 || (body > 0 && kept * 2 >= body);
		if (aligned) {
			const target = nearest(index, symbol.index, end);
			if (target !== null) return { line: clamp(target), removed: null };
		}
		// Riscritto o messo altrove: conta il nome, fra gli omonimi lo stesso ordinale.
		const sameName = now.filter((entry) => entry.name === symbol.name);
		if (sameName.length > 0) {
			const ordinal = old.slice(0, position).filter((entry) => entry.name === symbol.name).length;
			const found = sameName[Math.min(ordinal, sameName.length - 1)];
			const foundEnd = now[now.indexOf(found) + 1]?.index ?? after.length;
			const offset = Math.min(index - symbol.index, foundEnd - found.index - 1);
			let target = found.index + offset;
			if (distinctive(before[index]) && after[target] !== before[index]) {
				const exact = after.indexOf(before[index], found.index);
				if (exact !== -1 && exact < foundEnd) target = exact;
			}
			return { line: clamp(target), removed: null };
		}
		return whole(symbol.name);
	};
}
