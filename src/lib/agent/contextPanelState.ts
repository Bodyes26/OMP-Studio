import type { ContextReport } from './contextReport';
import type { PromptCacheObservation } from './promptCache';
import type { CacheWarmingInFlight, CacheWarmingLast } from './sessionModes';
import type { CacheWarmingMode, CompactionBoundaries } from './wire';

/** Contratto serializzabile del pannello: indipendente da sessioni, DOM e Tauri. */
export interface ContextPanelState {
	model: {
		id?: string;
		name?: string;
		provider?: string;
		contextWindow?: number;
		promptCache?: { short?: number; long?: number };
	} | null;
	contextUsage: { tokens?: number; contextWindow?: number; percent?: number } | null;
	/** Assente sui motori che non la comunicano; `null` se non scatterebbe. */
	compactionBoundaries?: CompactionBoundaries | null;
	/** Preset dei modelli attivo in questa chat. */
	activePreset?: string | null;
	currentContextReport: ContextReport | null;
	contextReportStatus: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
	isReady: boolean;
	isAttached: boolean;
	isStreaming: boolean;
	isCompacting: boolean;
	isContextBusy: boolean;
	sessionId: string | null;
	contextReportVersion: number;
	sessionCost: number | null;
	subagentCost: number;
	promptCacheObservation: PromptCacheObservation | null;
	promptCacheContextChanged: boolean;
	cacheWarmingInFlight: CacheWarmingInFlight | null;
	cacheWarmingLast: CacheWarmingLast | null;
}

export type RemoteContextSnapshot = ContextPanelState & { cacheWarmingMode: CacheWarmingMode };

export type ContextPanelSession = ContextPanelState & {
	availableCommands?: unknown;
	refreshContextReport: (force?: boolean) => Promise<void>;
};
