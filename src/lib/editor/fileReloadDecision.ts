/**
 * Decisione sull'allineamento di un file aperto tra memoria/editor e disco (EXT-011).
 * Funzione pura per test deterministici sia nel frontend che in ambiente Node/CI.
 */

export type FileReloadAction =
	| { action: 'ignore' }
	| { action: 'reload'; content: string }
	| { action: 'conflict'; diskContent: string }
	| { action: 'deleted' }
	/** La lettura non ha potuto dire se il file c'e' ancora (EXT-011, F11-E3). */
	| { action: 'unverified' };

export interface DecideFileReloadParams {
	/** Contenuto attuale su disco (null se il file e' stato cancellato o non e' leggibile) */
	diskContent: string | null;
	/** Perche' la lettura non ha dato contenuto: manca il file o non lo si sa. */
	readFailure?: 'missing' | 'unreachable' | null;
	/** Baseline: contenuto dell'ultimo caricamento o salvataggio */
	baselineContent: string;
	/** Contenuto attuale nell'editor (eventualmente modificato dall'utente) */
	currentContent: string;
}

/**
 * Valuta l'evento di modifica su disco per un file aperto nell'editor:
 * - Se il file su disco non esiste piu' -> 'deleted'
 * - Se il contenuto su disco e' uguale alla baseline -> 'ignore' (es. salvataggio di Studio stesso o touch)
 * - Se il file e' pulito nell'editor (currentContent === baselineContent) -> 'reload' (ricarica automatica)
 * - Se il file ha modifiche non salvate (currentContent !== baselineContent):
 *     - se il disco coincide gia' con l'editor -> 'reload' (allineamento silenzioso)
 *     - altrimenti -> 'conflict' (avviso non modale per scegliere quale versione tenere)
 */
export function decideFileReload(params: DecideFileReloadParams): FileReloadAction {
	const { diskContent, baselineContent, currentContent } = params;

	// File cancellato o inaccessibile sul filesystem. Solo un file davvero
	// inesistente e' «cancellato»: con la macchina spenta o il file bloccato
	// la scheda resta com'e' e dice che lo stato non si puo' verificare
	// (EXT-011, F11-E3). Senza il motivo, il vecchio comportamento resta.
	if (diskContent === null) {
		if (params.readFailure === 'unreachable') return { action: 'unverified' };
		return { action: 'deleted' };
	}

	// Il contenuto su disco non e' cambiato rispetto all'ultimo caricamento/salvataggio:
	// ignora (copre i salvataggi di Studio stesso o eventi spuri del filesystem)
	if (diskContent === baselineContent) {
		return { action: 'ignore' };
	}

	// Il file nell'editor non ha modifiche non salvate (pulito)
	const isClean = currentContent === baselineContent;
	if (isClean) {
		return { action: 'reload', content: diskContent };
	}

	// Il file ha modifiche non salvate (sporco):
	// Se il disco coincide gia' con le modifiche locali correnti, allinea senza conflitto
	if (diskContent === currentContent) {
		return { action: 'reload', content: diskContent };
	}

	// Conflitto: file sporco con versione su disco diversa sia dalla baseline che dalle modifiche locali
	return { action: 'conflict', diskContent };
}

/** Esito di una lettura fallita: il file non c'e' piu', oppure non lo si sa. */
export type FileReadFailure = 'missing' | 'unreachable';

/**
 * Distingue un file davvero inesistente da una lettura che non ha potuto
 * verificare lo stato (macchina spenta, file bloccato, collegamento caduto).
 * Solo il primo caso puo' marcare la scheda «eliminata»: per gli altri la
 * scheda resta com'e' e dice «non verificabile» (EXT-011, F11-E3).
 */
export function classifyFileReadFailure(error: unknown): FileReadFailure {
	const text =
		typeof error === 'string'
			? error
			: error instanceof Error
				? error.message
				: String(error ?? '');
	// `std::io::Error` scrive sempre «(os error 2)» accanto alla frase
	// localizzata dal sistema; le macchine abbinate aggiungono i propri codici.
	if (/os error 2\b|ENOENT|no such file|not found|does not exist|non trovat|inesistent|impossibile trovare il file/i.test(text)) {
		return 'missing';
	}
	return 'unreachable';
}
