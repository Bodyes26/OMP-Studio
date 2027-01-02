// Tipi e calcoli puri della sezione Impostazioni > Statistiche.
// I dati arrivano da `stats_summary` (src-tauri/src/stats_ops.rs), che legge
// `~/.omp/stats.db` in sola lettura.

export interface StatsTotals {
	requests: number;
	failed: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	totalTokens: number;
	cost: number;
	unpriced: number;
	cacheRate: number;
	cacheSavings: number | null;
	avgTtftMs: number | null;
	avgTokensPerSecond: number | null;
	lastActivity: number | null;
	samples?: StatsSamples;
}

export interface StatsSamples {
	ttftSum: number;
	ttftCount: number;
	tpsSum: number;
	tpsCount: number;
	noCacheInputCost: number;
	cachedPromptCost: number;
}

export interface StatsHour {
	start: number;
	requests: number;
	failed: number;
	tokens: number;
	cost: number;
}

/** Un'ora di un provider, presente solo se ha lavorato. */
export interface StatsProviderHour {
	start: number;
	provider: string;
	requests: number;
	tokens: number;
	cost: number;
}

export interface StatsModel extends StatsTotals {
	model: string;
	provider: string;
}

export interface StatsFolder extends StatsTotals {
	folder: string;
	projectPath: string | null;
}

export interface StatsAgent extends StatsTotals {
	agentType: string;
}

export interface StatsSummary {
	from: number;
	to: number;
	totals: StatsTotals;
	hours: StatsHour[];
	/** Assente da una macchina con una versione precedente. */
	providers?: StatsProviderHour[];
	models: StatsModel[];
	folders: StatsFolder[];
	agents: StatsAgent[];
}

export type StatsRange = '24h' | '7d' | '30d' | '90d' | '1y';

export const RANGE_DAYS: Record<StatsRange, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
export const RANGE_HOURS: Record<StatsRange, number> = { '24h': 24, '7d': 24 * 7, '30d': 24 * 30, '90d': 24 * 90, '1y': 24 * 366 };

export function share(part: number, total: number): number {
	return total > 0 ? part / total : 0;
}

/** Etichetta leggibile di una cartella di sessioni senza progetto noto. */
export function folderLabel(folder: string): string {
	return folder.replace(/^-+|-+$/g, '') || folder;
}

export interface StatsFormatters {
	count: (n: number) => string;
	tokens: (n: number) => string;
	percent: (n: number) => string;
	cost: (n: number) => string;
	seconds: (ms: number | null) => string;
	rate: (n: number | null) => string;
	hour: (ms: number) => string;
	day: (ms: number) => string;
	dayHour: (ms: number) => string;
}

export function createFormatters(locale: string): StatsFormatters {
	const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
	const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
	const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
	const usd = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 2 });
	const usdSmall = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 3, minimumFractionDigits: 3 });
	const oneDecimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
	const hour = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
	const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
	const dayHour = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	return {
		count: (n: number) => (n >= 10_000 ? compact.format(n) : integer.format(n)),
		tokens: (n: number) => compact.format(n),
		percent: (n: number) => percent.format(n),
		cost: (n: number) => (n > 0 && n < 1 ? usdSmall.format(n) : usd.format(n)),
		seconds: (ms: number | null) => (ms === null ? '—' : `${oneDecimal.format(ms / 1000)} s`),
		rate: (n: number | null) => (n === null ? '—' : oneDecimal.format(n)),
		hour: (ms: number) => hour.format(ms),
		day: (ms: number) => day.format(ms),
		dayHour: (ms: number) => dayHour.format(ms)
	};
}
