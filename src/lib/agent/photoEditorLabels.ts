// Etichette localizzate del blocco note foto inviato all'agente.
import { m } from '#lib/paraglide/messages.js';
import type { PhotoNoteLabels } from './photoEditorModel.ts';

export function photoNoteLabels(): PhotoNoteLabels {
	return {
		point: m.photo_note_block_point(),
		rect: m.photo_note_block_rect(),
		ellipse: m.photo_note_block_ellipse(),
		arrow: m.photo_note_block_arrow(),
		label: m.photo_note_block_label(),
		note: m.photo_note_block_note(),
		blackout: m.photo_note_block_blackout(),
		noNote: m.photo_note_block_no_note()
	};
}
