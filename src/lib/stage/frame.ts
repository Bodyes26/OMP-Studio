// Contratto fra il Laboratorio e la pagina `/stage-frame` (PERF-030).

export interface StageFrameProps {
	/** Cambia solo quando cambia la radice servita: ricrea l'iframe. */
	url: string;
	/** Indirizzo da caricare, con il numero di pubblicazione. */
	src: string;
	/** Torna indietro con `load`: dice quale pubblicazione si e' caricata. */
	seq: number;
	sandbox: string;
	title: string;
	/** Larghezza CSS del dispositivo simulato. */
	width: string;
	loading: boolean;
	/** Come in `PreviewFrameStatus`: compilazione in corso e aggiornamenti arrivati. */
	busyLabel: string | null;
	updatedSeq: number;
	/** Aiuto mostrato sopra il prototipo mentre si indica un elemento. */
	hint: string | null;
}
