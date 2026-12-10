/**
 * Istantanea delle schede per il primo fotogramma (PF-A1).
 *
 * La barra dei progetti si disegna subito con l'ultimo ordine conosciuto,
 * invece di mostrare il guscio vuoto finche' `settings.json` risponde; il
 * disco resta la verita' e riconcilia appena arriva. Qui vivono la chiave e la
 * convalida, separate dallo store per poterle provare.
 */

export const TABS_SNAPSHOT_KEY = 'studio.tabs.snapshot.v1';

/** Oltre questo numero l'istantanea non serve piu' a niente. */
export const TABS_SNAPSHOT_MAX = 40;

export interface TabsSnapshot<TProject> {
	version: 1;
	activeId: string | null;
	projects: TProject[];
}

/** L'istantanea salvata, oppure `null` se manca o non e' leggibile. */
export function parseTabsSnapshot<TProject>(raw: string | null): TabsSnapshot<TProject> | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<TabsSnapshot<TProject>>;
		if (parsed?.version !== 1 || !Array.isArray(parsed.projects)) return null;
		const activeId = typeof parsed.activeId === 'string' ? parsed.activeId : null;
		return { version: 1, activeId, projects: parsed.projects };
	} catch {
		// Istantanea illeggibile: si riparte dal disco, come prima.
		return null;
	}
}

/** Serializza al massimo `TABS_SNAPSHOT_MAX` schede. */
export function serializeTabsSnapshot<TProject>(
	activeId: string | null,
	projects: readonly TProject[]
): string {
	const snapshot: TabsSnapshot<TProject> = {
		version: 1,
		activeId,
		projects: projects.slice(0, TABS_SNAPSHOT_MAX)
	};
	return JSON.stringify(snapshot);
}
