/**
 * Stato condiviso desktop per differenze (PERF-029).
 *
 * L'host manda prima lo stato pieno, poi solo le sezioni di primo livello
 * cambiate; dentro `projects`, `lanes`, `tasks`, `sessions` e `laneStates`
 * viaggiano solo le voci cambiate per chiave, quelle tolte e il nuovo ordine.
 * Ogni delta porta `seq`, `baseHash` (impronta dello stato su cui si applica)
 * e `hash` (impronta dello stato ricostruito): un buco o un disallineamento
 * non si indovina, il follower chiede lo stato pieno. Le funzioni qui sono
 * pure, senza Svelte ne' Tauri, cosi' il giro completo si prova senza rete.
 */

import { isRecord } from '#lib/utils/records.ts';

export const KEYED_SECTIONS = ['projects', 'lanes', 'tasks', 'sessions', 'laneStates'] as const;

export type KeyedSection = (typeof KEYED_SECTIONS)[number];

export interface CollectionDelta {
	/** Voci nuove o cambiate, per chiave. */
	changed?: Record<string, unknown>;
	/** Chiavi sparite. */
	removed?: string[];
	/** Nuovo ordine delle chiavi, presente solo quando cambia. */
	order?: string[];
	/** Sezione intera, quando le voci non hanno una chiave unica (ripiego). */
	full?: unknown[];
}

export interface StateDelta {
	kind: 'state-delta';
	version: 1;
	seq: number;
	baseHash: string;
	hash: string;
	/** Sezioni di primo livello cambiate per intero (`state`, `platform`, ...). */
	values?: Record<string, unknown>;
	/** Sezioni a voci per chiave. */
	collections?: Partial<Record<KeyedSection, CollectionDelta>>;
	/** Chiavi di primo livello sparite. */
	removed?: string[];
}

export interface StateMeta {
	seq: number;
	hash: string;
}

export type DeltaMismatchReason = 'shape' | 'base' | 'sequence' | 'hash' | 'collection';

export type ApplyDeltaResult =
	| { ok: true; state: Record<string, unknown>; meta: StateMeta }
	| { ok: false; reason: DeltaMismatchReason };

function isKeyedSection(key: string): key is KeyedSection {
	return (KEYED_SECTIONS as readonly string[]).includes(key);
}

/** Uguaglianza profonda dei valori JSON, senza dipendere dall'ordine delle chiavi. */
export function deepEqual(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (typeof left !== typeof right || left === null || right === null || typeof left !== 'object') return false;
	if (Array.isArray(left) || Array.isArray(right)) {
		if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
		return left.every((item, index) => deepEqual(item, right[index]));
	}
	const a = left as Record<string, unknown>;
	const b = right as Record<string, unknown>;
	const aKeys = Object.keys(a).filter((key) => a[key] !== undefined);
	const bKeys = Object.keys(b).filter((key) => b[key] !== undefined);
	if (aKeys.length !== bKeys.length) return false;
	return aKeys.every(
		(key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key])
	);
}

/** Testo canonico (chiavi ordinate) per un'impronta indipendente dall'ordine. */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	const record = value as Record<string, unknown>;
	const keys = Object.keys(record)
		.filter((key) => record[key] !== undefined)
		.sort();
	return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** Impronta corta e stabile dello stato (due hash a 32 bit, 16 esadecimali). */
export function stateHash(value: unknown): string {
	const text = canonicalJson(value);
	let a = 0x811c9dc5;
	let b = 0x9e3779b9;
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		a = Math.imul(a ^ code, 0x01000193) >>> 0;
		b = Math.imul(b ^ code, 0x85ebca6b) >>> 0;
	}
	return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

/**
 * Chiave stabile di una voce: `id` per progetti e task, `projectId`+`laneId`
 * per corsie, sessioni e riepiloghi. `null` se manca o non e' una stringa:
 * chi chiama ripiega sulla sezione intera.
 */
export function entryKey(section: KeyedSection, entry: unknown): string | null {
	if (!isRecord(entry)) return null;
	if (section === 'projects' || section === 'tasks') {
		const id = entry.id;
		if (typeof id === 'string' && id) return id;
		if (typeof id === 'number' && Number.isFinite(id)) return String(id);
		return null;
	}
	const projectId = entry.projectId;
	const laneId = entry.laneId;
	if (typeof projectId !== 'string' || !projectId) return null;
	if (typeof laneId !== 'string' || !laneId) return null;
	return `${projectId}\u0000${laneId}`;
}

function keyedMap(section: KeyedSection, value: unknown): Map<string, unknown> | null {
	if (!Array.isArray(value)) return null;
	const map = new Map<string, unknown>();
	for (const entry of value) {
		const key = entryKey(section, entry);
		if (key === null || map.has(key)) return null;
		map.set(key, entry);
	}
	return map;
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
	if (left.length !== right.length) return false;
	return left.every((key, index) => key === right[index]);
}

export interface DiffMeta extends StateMeta {
	baseHash: string;
}

/**
 * Differenza fra lo stato precedente e quello nuovo. `null` quando non c'e'
 * niente da mandare (o quando manca uno stato precedente: si manda il pieno).
 */
export function diffState(
	previous: Record<string, unknown> | null,
	next: Record<string, unknown>,
	meta: DiffMeta
): StateDelta | null {
	if (!previous || !isRecord(previous)) return null;
	const delta: StateDelta = {
		kind: 'state-delta',
		version: 1,
		seq: meta.seq,
		baseHash: meta.baseHash,
		hash: meta.hash
	};
	const values: Record<string, unknown> = {};
	const collections: Partial<Record<KeyedSection, CollectionDelta>> = {};

	for (const key of Object.keys(next)) {
		const nextValue = next[key];
		if (isKeyedSection(key)) {
			const previousValue = previous[key];
			if (!Array.isArray(nextValue)) {
				if (!deepEqual(previousValue, nextValue)) values[key] = nextValue;
				continue;
			}
			const nextMap = keyedMap(key, nextValue);
			const previousMap = Array.isArray(previousValue) ? keyedMap(key, previousValue) : null;
			if (!nextMap || !previousMap) {
				if (!deepEqual(previousValue, nextValue)) collections[key] = { full: nextValue };
				continue;
			}
			const changed: Record<string, unknown> = {};
			for (const [id, entry] of nextMap) {
				if (!previousMap.has(id) || !deepEqual(previousMap.get(id), entry)) changed[id] = entry;
			}
			const removed: string[] = [];
			for (const id of previousMap.keys()) {
				if (!nextMap.has(id)) removed.push(id);
			}
			const nextOrder = [...nextMap.keys()];
			const orderChanged = !sameOrder([...previousMap.keys()], nextOrder);
			if (Object.keys(changed).length > 0 || removed.length > 0 || orderChanged) {
				const collection: CollectionDelta = {};
				if (Object.keys(changed).length > 0) collection.changed = changed;
				if (removed.length > 0) collection.removed = removed;
				if (orderChanged) collection.order = nextOrder;
				collections[key] = collection;
			}
			continue;
		}
		if (!Object.prototype.hasOwnProperty.call(previous, key) || !deepEqual(previous[key], nextValue)) {
			values[key] = nextValue;
		}
	}
	const removedKeys = Object.keys(previous).filter((key) => !Object.prototype.hasOwnProperty.call(next, key));
	if (Object.keys(values).length > 0) delta.values = values;
	if (Object.keys(collections).length > 0) delta.collections = collections;
	if (removedKeys.length > 0) delta.removed = removedKeys;
	if (!delta.values && !delta.collections && !delta.removed) return null;
	return delta;
}

/**
 * Applica un delta allo stato corrente. Ogni dubbio (chiave mancante,
 * sequenza o impronta diversa) restituisce `ok: false`: il chiamante chiede
 * lo stato pieno invece di mostrare uno stato inventato.
 */
export function applyStateDelta(previous: unknown, meta: StateMeta | null, delta: StateDelta): ApplyDeltaResult {
	if (!isRecord(previous)) return { ok: false, reason: 'shape' };
	if (!delta || typeof delta !== 'object' || delta.kind !== 'state-delta' || delta.version !== 1) {
		return { ok: false, reason: 'shape' };
	}
	if (!Number.isInteger(delta.seq) || typeof delta.baseHash !== 'string' || typeof delta.hash !== 'string') {
		return { ok: false, reason: 'shape' };
	}
	if (!meta) return { ok: false, reason: 'base' };
	if (delta.baseHash !== meta.hash) return { ok: false, reason: 'base' };
	if (delta.seq !== meta.seq + 1) return { ok: false, reason: 'sequence' };

	const next: Record<string, unknown> = { ...previous };
	if (Array.isArray(delta.removed)) {
		for (const key of delta.removed) {
			if (typeof key === 'string') delete next[key];
		}
	}
	if (isRecord(delta.values)) {
		for (const [key, value] of Object.entries(delta.values)) next[key] = value;
	}
	if (isRecord(delta.collections)) {
		for (const section of KEYED_SECTIONS) {
			const collection = delta.collections[section];
			if (!collection) continue;
			if (collection.full !== undefined) {
				if (!Array.isArray(collection.full)) return { ok: false, reason: 'collection' };
				next[section] = collection.full;
				continue;
			}
			const currentMap = keyedMap(section, previous[section]);
			if (!currentMap) return { ok: false, reason: 'collection' };
			const map = new Map(currentMap);
			if (Array.isArray(collection.removed)) {
				for (const id of collection.removed) {
					if (typeof id !== 'string') return { ok: false, reason: 'collection' };
					map.delete(id);
				}
			}
			if (isRecord(collection.changed)) {
				for (const [id, entry] of Object.entries(collection.changed)) map.set(id, entry);
			}
			const order = Array.isArray(collection.order)
				? collection.order
				: [...currentMap.keys()].filter((id) => map.has(id));
			if (order.length !== map.size) return { ok: false, reason: 'collection' };
			const seen = new Set<string>();
			const entries: unknown[] = [];
			for (const id of order) {
				if (typeof id !== 'string' || seen.has(id) || !map.has(id)) return { ok: false, reason: 'collection' };
				seen.add(id);
				entries.push(map.get(id));
			}
			next[section] = entries;
		}
	}
	if (stateHash(next) !== delta.hash) return { ok: false, reason: 'hash' };
	return { ok: true, state: next, meta: { seq: delta.seq, hash: delta.hash } };
}

/**
 * Applica un delta con i controlli di sequenza e impronta e dice se serve
 * chiedere lo stato pieno. `current` e' lo stato che il follower mostra
 * (oggetto di `hosts`), `meta` l'ultima `seq`/`hash` conosciuti.
 */
export function receiveStateDelta(
	current: unknown,
	meta: StateMeta | null,
	delta: StateDelta
): { state: Record<string, unknown>; meta: StateMeta } | { resync: true; reason: DeltaMismatchReason } {
	const result = applyStateDelta(current, meta, delta);
	if (result.ok) return { state: result.state, meta: result.meta };
	return { resync: true, reason: result.reason };
}
