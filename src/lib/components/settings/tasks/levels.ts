// Livelli di ragionamento dei task: nome e icona.
import type { Component } from 'svelte';
import { m } from '#lib/paraglide/messages.js';
import { IconBan, IconSignal, IconSignalHigh, IconSignalLow, IconSignalMedium, IconSkill } from '#lib/icons.ts';

const LEVELS: Record<string, { label: () => string; icon?: Component }> = {
	auto: { label: m.stg_tasks_level_auto, icon: IconSkill },
	off: { label: m.stg_tasks_level_off, icon: IconBan },
	minimal: { label: m.stg_tasks_level_minimal },
	low: { label: m.stg_tasks_level_low, icon: IconSignalLow },
	medium: { label: m.stg_tasks_level_medium, icon: IconSignalMedium },
	high: { label: m.stg_tasks_level_high, icon: IconSignalHigh },
	xhigh: { label: m.stg_tasks_level_xhigh },
	max: { label: m.stg_tasks_level_max, icon: IconSignal }
};

/** Quelli che si possono scegliere; `minimal` e `xhigh` si leggono soltanto, se salvati. */
export const OFFERED_LEVELS = ['auto', 'off', 'low', 'medium', 'high', 'max'];

export function levelInfo(id: string): { label: string; icon?: Component } {
	const level = LEVELS[id];
	return level ? { label: level.label(), icon: level.icon } : { label: id };
}
