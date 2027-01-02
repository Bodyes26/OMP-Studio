import { m } from '#lib/paraglide/messages.js';
import type { StatsRange } from '#lib/stats/usageStats.ts';

export function rangeOptions(): { value: StatsRange; label: string }[] {
	return [
		{ value: '24h', label: m.settings_stats_range_24h() },
		{ value: '7d', label: m.settings_stats_range_7d() },
		{ value: '30d', label: m.settings_stats_range_30d() },
		{ value: '90d', label: m.stg_stats_range_90d() },
		{ value: '1y', label: m.stg_stats_range_1y() }
	];
}
