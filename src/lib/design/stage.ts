// Contratto fra DesignStage e la pagina `/design` dentro un palco (PERF-030).

/** Cio' che cambia mentre la scheda resta aperta. */
export interface DesignStageProps {
	designId: string | null;
	revision: number;
	sessionId: string | null;
	openDesigns: string[];
	active: boolean;
}

/** Argomenti d'apertura: progetto e corsia non cambiano per la vita della scheda. */
export interface DesignStageArgs {
	projectPath: string;
	machine: string;
	projectId: string | null;
	laneId: string | null;
	props: DesignStageProps;
}

/** Cio' che la superficie chiede al resto di Studio. */
export interface DesignStageCall {
	name: 'toChat' | 'openChat' | 'detached' | 'abandoned' | 'designChange' | 'openDesign';
	args: (string | null)[];
}

/** La tavola in scrittura passa fra WebView a questo ritmo e a questa portata. */
export const LIVE_MIN_MS = 120;
export const LIVE_BYTES_PER_MS = 2000;

let count = 0;

/** Un nome per scheda: alla ricarica della pagina Rust chiude i palchi di prima. */
export function nextStageLabel(kind = 'design'): string {
	count += 1;
	return `stage-${kind}-${count}`;
}
