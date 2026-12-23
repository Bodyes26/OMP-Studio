/**
 * Esito del disegno per l'agente (ANT-016). `studio_diagram` rispondeva
 * «inviato» anche per un sorgente rotto, che cosi' nessuno correggeva. Conferma
 * la macchina che esegue l'agente, dovunque la Lavagna sia aperta.
 */

import { invoke } from '#lib/backend/ipc.ts';
import { diagramFailure } from './diagramPath.ts';
import { renderMermaidSvg } from './mermaidSvg.ts';

export async function confirmDiagram(diagram: { id: string; mermaid: string }): Promise<void> {
	const ack = await renderMermaidSvg(diagram.mermaid).then(
		() => ({ ok: true }),
		(error: unknown) => ({ ok: false, ...diagramFailure(error, diagram.mermaid) })
	);
	try {
		await invoke('studio_preview_ack', { id: diagram.id, ack });
	} catch (error) {
		console.error('Conferma del diagramma non scritta:', error);
	}
}
