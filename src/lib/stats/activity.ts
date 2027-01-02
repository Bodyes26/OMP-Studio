// Calcoli puri della vista «Un anno» di Statistiche: giorni locali, serie, ora
// di punta, intensita' dei quadretti e serie per provider.

import type { UsageData } from '#lib/usage/report.ts';
import type { StatsHour, StatsProviderHour } from './usageStats.ts';

export interface DayTotals {
	requests: number;
	failed: number;
	tokens: number;
	cost: number;
}

/** Giorno di calendario locale, con le stesse chiavi dei conteggi di `usage_report`. */
export function dayKey(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Mezzogiorno locale di una chiave: lontano dai cambi d'ora. */
export function dayMs(key: string): number {
	const [year, month, day] = key.split('-').map(Number);
	return new Date(year, month - 1, day, 12).getTime();
}

/** Gli ultimi `count` giorni fino a `endMs` compreso, dal piu' vecchio. */
export function lastDays(endMs: number, count: number): string[] {
	const cursor = new Date(dayMs(dayKey(endMs)));
	const keys: string[] = [];
	for (let i = 0; i < count; i++) {
		keys.push(dayKey(cursor.getTime()));
		cursor.setDate(cursor.getDate() - 1);
	}
	return keys.reverse();
}

export function dailyTotals(hours: readonly StatsHour[]): Map<string, DayTotals> {
	const days = new Map<string, DayTotals>();
	for (const hour of hours) {
		if (hour.requests === 0) continue;
		const key = dayKey(hour.start);
		const day = days.get(key);
		if (!day) days.set(key, { requests: hour.requests, failed: hour.failed, tokens: hour.tokens, cost: hour.cost });
		else {
			day.requests += hour.requests;
			day.failed += hour.failed;
			day.tokens += hour.tokens;
			day.cost += hour.cost;
		}
	}
	return days;
}

/**
 * Azioni in Studio per giorno. `branch_parallel` descrive un messaggio gia'
 * contato: sommarlo lo conterebbe due volte.
 */
export function dailyActions(data: readonly UsageData[]): Map<string, number> {
	const days = new Map<string, number>();
	for (const { rows } of data) {
		for (const row of rows) {
			if (row.feature === 'branch_parallel' || row.feature === 'chat_attachment') continue;
			days.set(row.day, (days.get(row.day) ?? 0) + row.count);
		}
	}
	return days;
}

/** Giorni consecutivi con attivita': oggi ancora vuoto non spezza la serie. */
export function streaks(values: readonly number[]): { current: number; longest: number } {
	let run = 0;
	let longest = 0;
	for (const value of values) {
		run = value > 0 ? run + 1 : 0;
		longest = Math.max(longest, run);
	}
	let end = values.length;
	if (end > 0 && values[end - 1] <= 0) end--;
	let current = 0;
	while (end > 0 && values[end - 1] > 0) {
		current++;
		end--;
	}
	return { current, longest };
}

/** Ora del giorno (0-23) con piu' token, `null` senza attivita'. */
export function peakHour(hours: readonly StatsHour[]): number | null {
	const totals = new Array<number>(24).fill(0);
	for (const hour of hours) totals[new Date(hour.start).getHours()] += hour.tokens;
	const max = Math.max(...totals);
	return max > 0 ? totals.indexOf(max) : null;
}

/** Intensita' 0-4: le soglie sono i quantili dei soli giorni attivi. */
export function heatLevels(values: readonly number[]): number[] {
	const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
	if (sorted.length === 0) return values.map(() => 0);
	const at = (p: number) => sorted[Math.floor(sorted.length * p)];
	const [low, mid, high] = [at(0.25), at(0.55), at(0.85)];
	return values.map((value) => (value <= 0 ? 0 : value < low ? 1 : value < mid ? 2 : value < high ? 3 : 4));
}

export type SeriesMetric = 'requests' | 'tokens' | 'cost';

/**
 * Una serie per provider sulle colonne `keys` (giorni, o inizio ora per le 24
 * ore), dalla piu' grande alla piu' piccola.
 */
export function providerSeries(
	rows: readonly StatsProviderHour[],
	keys: readonly string[],
	keyOf: (start: number) => string,
	metric: SeriesMetric
): { provider: string; total: number; values: number[] }[] {
	const column = new Map(keys.map((key, index) => [key, index]));
	const series = new Map<string, number[]>();
	for (const row of rows) {
		const index = column.get(keyOf(row.start));
		if (index === undefined) continue;
		let values = series.get(row.provider);
		if (!values) series.set(row.provider, (values = new Array<number>(keys.length).fill(0)));
		values[index] += row[metric];
	}
	return [...series]
		.map(([provider, values]) => ({ provider, values, total: values.reduce((sum, value) => sum + value, 0) }))
		.sort((a, b) => b.total - a.total);
}
