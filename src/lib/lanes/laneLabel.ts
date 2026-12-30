import { m } from '#lib/paraglide/messages.js';
import { MAIN_LANE_ID } from '#lib/types/lanes.ts';

export interface LaneLabelParts {
	laneId?: string | null;
	kind?: string | null;
	branch?: string | null;
	title?: string | null;
}

/**
 * Etichetta di una corsia con le stesse regole della barra dei rami (RAM-003):
 * il nome del ramo, tranne i rami provvisori `omp/lane-*` che mostrano il
 * titolo del lavoro e i prototipi Lab. La Principale prende il ramo della
 * copia principale (main, develop...), non «Principale».
 */
export function laneLabel(parts: LaneLabelParts | null | undefined): string {
	const laneId = parts?.laneId?.trim() || '';
	const title = parts?.title?.trim() || '';
	const branch = parts?.branch?.trim() || '';
	if (parts?.kind === 'lab') return title || laneId || m.lanestrip_tab_main();
	if (branch) return branch.startsWith('omp/lane-') ? title || branch : branch;
	if (!laneId || laneId === MAIN_LANE_ID) return title || m.lanestrip_tab_main();
	return title || laneId;
}
