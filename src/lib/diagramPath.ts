/**
 * Percorso passo passo in un diagramma di flusso ed errori di Mermaid (ANT-014,
 * ANT-015). Regole pure: l'ordine non si inventa mai, ai bivi sceglie chi guarda.
 */

export interface DiagramNode {
	id: string;
	label: string;
	/** Id dell'elemento nell'SVG. */
	elementId: string;
}

export interface DiagramEdge {
	from: string;
	to: string;
	label: string;
	elementId: string;
}

export interface DiagramGraph {
	nodes: DiagramNode[];
	/** Solo collegamenti con un verso; una doppia freccia vale nei due versi. */
	edges: DiagramEdge[];
}

/** Un passo: il nodo raggiunto e la freccia percorsa (assente alla partenza). */
export interface PathStep {
	node: string;
	edge: DiagramEdge | null;
}

/** Parti del database dei flowchart di Mermaid che servono qui. */
export interface FlowDb {
	getVertices(): Map<string, { id: string; domId: string; text?: string }>;
	getEdges(): { start: string; end: string; text?: string; type?: string; stroke?: string; id?: string }[];
	getSubGraphs(): { id: string; title?: string }[];
}

function plainLabel(text: string | undefined): string {
	return (text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function flowGraph(db: FlowDb, renderId: string): DiagramGraph {
	const groups = new Map(db.getSubGraphs().map((group) => [group.id, group]));
	const nodes: DiagramNode[] = [];
	for (const vertex of db.getVertices().values()) {
		// Un gruppo usato come estremo di una freccia compare anche fra i vertici.
		const group = groups.get(vertex.id);
		nodes.push({
			id: vertex.id,
			label: plainLabel(group ? group.title : vertex.text) || vertex.id,
			elementId: `${renderId}-${group ? vertex.id : vertex.domId}`
		});
	}
	const edges: DiagramEdge[] = [];
	for (const edge of db.getEdges()) {
		if (edge.stroke === 'invisible' || !edge.type || edge.type === 'arrow_open') continue;
		const elementId = `${renderId}-${edge.id ?? ''}`;
		const label = plainLabel(edge.text);
		edges.push({ from: edge.start, to: edge.end, label, elementId });
		if (edge.type.startsWith('double_')) edges.push({ from: edge.end, to: edge.start, label, elementId });
	}
	return { nodes, edges };
}

export function nextEdges(graph: DiagramGraph, node: string): DiagramEdge[] {
	return graph.edges.filter((edge) => edge.from === node);
}

/**
 * Punti di partenza: i nodi in cui non arriva nessuna freccia. In un ciclo
 * chiuso non ce ne sono, e vale qualunque nodo da cui si possa proseguire.
 */
export function pathStarts(graph: DiagramGraph): DiagramNode[] {
	const from = new Set(graph.edges.map((edge) => edge.from));
	const to = new Set(graph.edges.map((edge) => edge.to));
	const leaving = graph.nodes.filter((node) => from.has(node.id));
	const roots = leaving.filter((node) => !to.has(node.id));
	return roots.length > 0 ? roots : leaving;
}

/** Con una sola partenza possibile il percorso comincia da li'; altrimenti si chiede. */
export function initialTrail(graph: DiagramGraph): PathStep[] {
	const starts = pathStarts(graph);
	return starts.length === 1 ? [{ node: starts[0].id, edge: null }] : [];
}

/** Scelta di un nodo sul disegno: prosegue se e' il passo dopo, altrimenti riparte da li'. */
export function stepTo(graph: DiagramGraph, trail: PathStep[], node: string): PathStep[] {
	const current = trail.at(-1);
	if (current?.node === node) return trail;
	const edge = current && nextEdges(graph, current.node).find((candidate) => candidate.to === node);
	return edge ? [...trail, { node, edge }] : [{ node, edge: null }];
}

export interface DiagramFailure {
	message: string;
	/** Riga del sorgente scritto dall'agente, da 1. */
	line?: number;
	text?: string;
}

/**
 * Mermaid conta le righe dopo aver tolto intestazione, commenti e righe vuote
 * iniziali: il numero va riportato al sorgente originale.
 */
export function diagramFailure(error: unknown, source: string): DiagramFailure {
	const message = error instanceof Error ? error.message : String(error);
	const reported = Number(/\bon line (\d+)/i.exec(message)?.[1]);
	if (!reported) return { message };
	const lines = source.split(/\r?\n/);
	let index = 0;
	if (/^---\s*$/.test(lines[0])) {
		const close = lines.findIndex((line, at) => at > 0 && /^---\s*$/.test(line));
		if (close > 0) index = close + 1;
	}
	const kept: number[] = [];
	for (; index < lines.length; index++) {
		const line = lines[index];
		if (/^\s*%%(?!\{)/.test(line)) {
			// La stessa pulizia porta via anche le righe vuote prima del commento.
			while (kept.length > 0 && !lines[kept[kept.length - 1]].trim()) kept.pop();
			continue;
		}
		const blank = !line.replace(/%%\{.*?\}%%/g, '').trim();
		if (blank && kept.length === 0) continue;
		kept.push(index);
	}
	const at = kept[reported - 1];
	return at === undefined ? { message } : { message, line: at + 1, text: lines[at].trim() };
}
