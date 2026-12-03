/** Attivita annuale registrata nel database delle statistiche di questo computer. */
export interface WrappedSummary {
	year: number;
	firstYear: number;
	currentYear: number;
	requests: number;
	tokens: number;
	activeDays: number;
	longestStreak: number;
	/** Conteggi da gennaio a dicembre, in UTC. */
	months: number[];
	models: { model: string; provider: string; requests: number }[];
}
