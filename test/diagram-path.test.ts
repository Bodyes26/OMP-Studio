/** Percorso nei diagrammi e riga d'errore (ANT-014, ANT-015). */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagramFailure, flowGraph, initialTrail, nextEdges, pathStarts, stepTo, type FlowDb } from '../src/lib/diagramPath.ts';

function db(edges: [string, string, string?, string?, string?][], groups: { id: string; title: string }[] = []): FlowDb {
	const ids = [...new Set(edges.flatMap(([a, b]) => [a, b]))];
	return {
		getVertices: () => new Map(ids.map((id, i) => [id, { id, domId: `flowchart-${id}-${i}`, text: `Nodo<br>${id}` }])),
		getEdges: () => edges.map(([start, end, text = '', type = 'arrow_point', stroke = 'normal']) => ({ start, end, text, type, stroke, id: `L_${start}_${end}_0` })),
		getSubGraphs: () => groups
	};
}

test('biforcazione e ciclo: il ramo lo sceglie chi guarda e si puo tornare su un nodo', () => {
	const graph = flowGraph(db([['A', 'B'], ['B', 'C', 'No'], ['B', 'D', 'Si'], ['C', 'B']]), 'r');
	let trail = initialTrail(graph);
	assert.deepEqual(trail, [{ node: 'A', edge: null }]);
	trail = stepTo(graph, trail, 'B');
	assert.deepEqual(nextEdges(graph, 'B').map((edge) => edge.label), ['No', 'Si']);
	trail = stepTo(graph, stepTo(graph, trail, 'C'), 'B');
	assert.deepEqual(trail.map((step) => step.node), ['A', 'B', 'C', 'B']);
	assert.deepEqual(nextEdges(graph, 'D'), []);
	assert.equal(graph.nodes[0].label, 'Nodo A');
});

test('nessuna partenza inventata con piu inizi o in un ciclo chiuso', () => {
	const many = flowGraph(db([['A', 'C'], ['B', 'C']]), 'r');
	assert.deepEqual([initialTrail(many), pathStarts(many).map((node) => node.id)], [[], ['A', 'B']]);
	const cycle = flowGraph(db([['A', 'B'], ['B', 'A']]), 'r');
	assert.deepEqual([initialTrail(cycle), pathStarts(cycle).map((node) => node.id)], [[], ['A', 'B']]);
});

test('linee senza verso escluse, doppie frecce nei due versi, gruppi col titolo', () => {
	const graph = flowGraph(db([['A', 'B', '', 'arrow_open'], ['A', 'C', '', 'double_arrow_point'], ['A', 'D', '', 'arrow_open', 'invisible'], ['S', 'A']], [{ id: 'S', title: 'Gruppo' }]), 'r');
	assert.deepEqual(graph.edges.map((edge) => edge.from + edge.to), ['AC', 'CA', 'SA']);
	assert.deepEqual(graph.nodes.find((node) => node.id === 'S'), { id: 'S', label: 'Gruppo', elementId: 'r-S' });
});

test('un nodo lontano fa ripartire il percorso da li', () => {
	const graph = flowGraph(db([['A', 'B'], ['B', 'C']]), 'r');
	assert.deepEqual(stepTo(graph, initialTrail(graph), 'C'), [{ node: 'C', edge: null }]);
});

test('la riga di errore e quella del sorgente, anche con commenti e intestazione', () => {
	const error = new Error('Parse error on line 3:\n... --> [C\n-----^\nExpecting');
	const body = 'flowchart LR\n A --> B\n B --> [C';
	assert.equal(diagramFailure(error, body).line, 3);
	assert.deepEqual(diagramFailure(error, '%% nota\n\nflowchart LR\n%% altra\n A --> B\n B --> [C\n'), { message: error.message, line: 6, text: 'B --> [C' });
	assert.equal(diagramFailure(error, `---\ntitle: x\n---\n${body}`).line, 6);
	assert.deepEqual(diagramFailure(new Error('No diagram type detected'), 'bla'), { message: 'No diagram type detected' });
});
