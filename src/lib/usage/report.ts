/** Calcoli puri della vista «Uso di Studio» sui conteggi giornalieri di `usage_report`. */
import {
	USAGE_AREAS,
	USAGE_FEATURES,
	USAGE_SOURCES,
	type UsageArea,
	type UsageFeature,
	type UsageSource
} from './catalog.ts';

export interface UsageRow {
	/** Giorno locale della macchina, `YYYY-MM-DD`. */
	day: string;
	feature: string;
	source: string;
	detail: string;
	project: string;
	count: number;
}

export interface UsageData {
	enabled: boolean;
	/** Primo giorno con dati, `null` se non ce ne sono. */
	firstDay: string | null;
	rows: UsageRow[];
}

export interface UsageCount {
	id: string;
	count: number;
}

export interface FeatureUsage {
	id: UsageFeature;
	area: UsageArea;
	count: number;
	/** Conteggio del periodo precedente; `null` se i dati non lo coprono tutto. */
	previous: number | null;
	days: number;
	lastDay: string | null;
	details: UsageCount[];
	sources: UsageCount[];
}

export interface SourceUsage {
	id: UsageSource;
	count: number;
	features: UsageCount[];
}

export interface UsageReport {
	/** Giorni del periodo coperti dalla raccolta, oggi compreso (USO-006). */
	coveredDays: number;
	activeDays: number;
	features: FeatureUsage[];
	sources: SourceUsage[];
	projects: UsageCount[];
}

const DAY_MS = 86_400_000;

/** Qualita' di un messaggio gia' contato: nei totali varrebbero due volte. */
const MESSAGE_TRAITS: Record<string, true> = { branch_parallel: true, chat_attachment: true };

/** Sposta un giorno di calendario; UTC evita i giorni da 23 o 25 ore. */
export function shiftDay(day: string, delta: number): string {
	return new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

function bump(map: Map<string, number>, key: string, count: number): void {
	map.set(key, (map.get(key) ?? 0) + count);
}

function ranked(map: Map<string, number>): UsageCount[] {
	return [...map].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/** Unisce le macchine e riassume gli ultimi `days` giorni fino a `today`. */
export function buildUsageReport(data: readonly UsageData[], days: number, today: string): UsageReport {
	const start = shiftDay(today, 1 - days);
	const previousStart = shiftDay(start, -days);
	const firstDays = data.map((entry) => entry.firstDay).filter((day): day is string => day !== null).sort();
	const firstDay = firstDays[0] ?? null;
	const hasPrevious = firstDay !== null && firstDay <= previousStart;

	const slots = new Map<string, {
		count: number;
		previous: number;
		days: Set<string>;
		details: Map<string, number>;
		sources: Map<string, number>;
	}>();
	for (const id of Object.keys(USAGE_FEATURES)) {
		slots.set(id, { count: 0, previous: 0, days: new Set(), details: new Map(), sources: new Map() });
	}
	const activeDays = new Set<string>();
	const projects = new Map<string, number>();
	const sources = new Map<string, Map<string, number>>();

	for (const { rows } of data) {
		for (const row of rows) {
			// Una macchina con un'altra versione puo' avere funzioni che qui non esistono.
			const slot = slots.get(row.feature);
			if (!slot || row.day > today || row.day < previousStart) continue;
			if (row.day < start) {
				slot.previous += row.count;
				continue;
			}
			slot.count += row.count;
			slot.days.add(row.day);
			if (row.detail) bump(slot.details, row.detail, row.count);
			bump(slot.sources, row.source, row.count);
			if (MESSAGE_TRAITS[row.feature]) continue;
			let perSource = sources.get(row.source);
			if (!perSource) sources.set(row.source, (perSource = new Map()));
			bump(perSource, row.feature, row.count);
			// Un lavoro automatico non e' un giorno in cui hai usato Studio.
			if (row.source !== 'auto') {
				activeDays.add(row.day);
				if (row.project) bump(projects, row.project, row.count);
			}
		}
	}

	const features = Object.entries(USAGE_FEATURES).map(([id, area]): FeatureUsage => {
		const slot = slots.get(id)!;
		return {
			id: id as UsageFeature,
			area,
			count: slot.count,
			previous: hasPrevious ? slot.previous : null,
			days: slot.days.size,
			lastDay: [...slot.days].sort().at(-1) ?? null,
			details: ranked(slot.details),
			sources: ranked(slot.sources)
		};
	});
	features.sort((a, b) =>
		USAGE_AREAS.indexOf(a.area) - USAGE_AREAS.indexOf(b.area) || b.count - a.count);

	return {
		coveredDays: firstDay === null
			? 0
			: Math.min(days, Math.max(0, Math.round((Date.parse(today) - Date.parse(firstDay)) / DAY_MS) + 1)),
		activeDays: activeDays.size,
		features,
		sources: USAGE_SOURCES.flatMap((id) => {
			const perFeature = sources.get(id);
			if (!perFeature) return [];
			const list = ranked(perFeature);
			return [{ id, count: list.reduce((sum, entry) => sum + entry.count, 0), features: list }];
		}),
		projects: ranked(projects)
	};
}

export function countOf(report: UsageReport, id: UsageFeature): number {
	return report.features.find((feature) => feature.id === id)?.count ?? 0;
}

export interface UsageTexts {
	title: string;
	notes: string[];
	used: string;
	unused: string;
	sources: string;
	projects: string;
	days: string;
	area: (id: UsageArea) => string;
	feature: (id: UsageFeature) => string;
	source: (id: UsageSource) => string;
	detail: (id: string) => string;
}

/** Riepilogo da incollare in chat per ragionare sui miglioramenti (USO-009). */
export function usageMarkdown(report: UsageReport, texts: UsageTexts): string {
	const lines = [`# ${texts.title}`, ...texts.notes];
	lines.push('', `## ${texts.used}`);
	for (const area of USAGE_AREAS) {
		const used = report.features.filter((feature) => feature.area === area && feature.count > 0);
		if (used.length === 0) continue;
		lines.push('', `### ${texts.area(area)}`);
		for (const feature of used) {
			const details = feature.details.map((entry) => `${texts.detail(entry.id)} ${entry.count}`).join(', ');
			lines.push(
				`- ${texts.feature(feature.id)}: ${feature.count} (${texts.days} ${feature.days})${details ? ` — ${details}` : ''}`
			);
		}
	}
	lines.push('', `## ${texts.unused}`);
	for (const area of USAGE_AREAS) {
		const unused = report.features.filter((feature) => feature.area === area && feature.count === 0);
		if (unused.length > 0) {
			lines.push(`- ${texts.area(area)}: ${unused.map((feature) => texts.feature(feature.id)).join(', ')}`);
		}
	}
	lines.push('', `## ${texts.sources}`);
	for (const source of report.sources) {
		const features = source.features.map((entry) => `${texts.feature(entry.id as UsageFeature)} ${entry.count}`);
		lines.push(`- ${texts.source(source.id)}: ${source.count} — ${features.join(', ')}`);
	}
	if (report.projects.length > 0) {
		lines.push('', `## ${texts.projects}`, ...report.projects.map((project) => `- ${project.id}: ${project.count}`));
	}
	return lines.join('\n');
}
