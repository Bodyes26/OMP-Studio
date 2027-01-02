/** Righe gia' pronte che la vista principale mostra. */
export interface ModelRow {
	key: string;
	provider: string;
	model: string;
	/** Quota 0-1 sul totale del periodo. */
	share: number;
	/** Quota 0-1 rispetto al primo, per la barra. */
	bar: number;
	value: string;
}

export interface ProjectRow {
	key: string;
	name: string;
	title: string;
	/** Cartella di sessioni senza progetto di Studio: si mostra il nome della cartella. */
	unnamed: boolean;
	open: boolean;
	cost: number | null;
	tokens: number | null;
	actions: number | null;
}
