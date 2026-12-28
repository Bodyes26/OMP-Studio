// Studio Design: quali tavole restano vive, si condividono e si vedono (SD-025, SD-026, SD-027).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LayerStack, type BoardSource } from '../src/lib/design/layers.ts';

const board = (frameId: string, html: string): BoardSource => ({ frameId, html, width: 100, height: 100, interactive: true });

/** Disegna tutto cio' che aspetta e chiude le dissolvenze. */
function finish(stack: LayerStack) {
	for (const layer of stack.layers) stack.ready(layer.id);
	for (const { frameId, id } of stack.incoming()) stack.settle(frameId, id);
}

const show = (stack: LayerStack, key: string, ...boards: BoardSource[]) => {
	stack.show(key, boards);
	finish(stack);
};

const visible = (stack: LayerStack, frameId: string) => stack.visible(frameId)?.html;
const htmls = (stack: LayerStack) => stack.layers.map((l) => l.html);

describe('livelli delle tavole', () => {
	it('A -> B -> A: la tavola uguale e\u0300 condivisa e il ritorno non ricarica nulla', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'), board('g', 'g1'));
		const first = stack.layers.map((l) => l.id);
		show(stack, 'B', board('f', 'f2'), board('g', 'g1'));
		assert.deepEqual(htmls(stack), ['f1', 'g1', 'f2']);
		stack.show('A', [board('f', 'f1'), board('g', 'g1')]);
		assert.equal(visible(stack, 'f'), 'f1');
		assert.equal(stack.loaded, true);
		assert.deepEqual(stack.layers.map((l) => l.id).slice(0, 2), first);
	});

	it('il vecchio resta a video finche\u0301 il nuovo non e\u0300 disegnato, poi sfuma', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'));
		stack.show('B', [board('f', 'f2')]);
		const [old, fresh] = stack.layers;
		assert.equal(stack.role(old!), 'shown');
		assert.equal(stack.role(fresh!), 'loading');
		assert.equal(stack.loaded, false);
		stack.ready(fresh!.id);
		assert.equal(stack.role(old!), 'outgoing');
		assert.equal(stack.role(fresh!), 'incoming');
		stack.settle('f', fresh!.id);
		assert.equal(stack.role(old!), 'hidden');
		assert.equal(stack.role(fresh!), 'shown');
	});

	it('quattro versioni di fila: la prima si libera, le tavole condivise restano', () => {
		const stack = new LayerStack();
		for (const n of [1, 2, 3, 4]) show(stack, `v${n}`, board('f', `f${n}`), board('g', 'g'));
		assert.deepEqual(htmls(stack), ['g', 'f2', 'f3', 'f4']);
	});

	it('A -> B -> C rapido: il load tardivo di B non torna a video e C entra senza dissolvenza', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'));
		stack.show('B', [board('f', 'f2')]);
		const late = stack.layers[1]!;
		stack.show('C', [board('f', 'f3')]);
		assert.equal(visible(stack, 'f'), 'f1');
		stack.ready(late.id);
		assert.equal(visible(stack, 'f'), 'f1');
		assert.equal(stack.role(late), 'hidden');
		stack.ready(stack.target('f')!.id);
		assert.equal(visible(stack, 'f'), 'f3');
		assert.deepEqual(stack.incoming(), []);
	});

	it('un cambio durante la dissolvenza scambia netto', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'));
		stack.show('B', [board('f', 'f2')]);
		stack.ready(stack.target('f')!.id);
		stack.show('A', [board('f', 'f1')]);
		assert.equal(visible(stack, 'f'), 'f1');
		assert.deepEqual(stack.incoming(), []);
	});

	it('una tavola tolta esce, quella nuova entra, e rientrando non mostra un contenuto vecchio', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'), board('g', 'g1'));
		show(stack, 'B', board('f', 'f1'), board('h', 'h1'));
		assert.deepEqual(stack.slots().map((s) => [s.frameId, s.present]), [['f', true], ['g', false], ['h', true]]);
		stack.show('C', [board('f', 'f1'), board('g', 'g2')]);
		assert.equal(visible(stack, 'g'), undefined);
	});

	it('le tavole preparate non contano fra le versioni tenute e si liberano quando non servono', () => {
		const stack = new LayerStack();
		show(stack, 'B', board('f', 'f2'));
		stack.preload('A', board('f', 'f1'));
		stack.preload('C', board('f', 'f3'));
		finish(stack);
		assert.equal(visible(stack, 'f'), 'f2');
		assert.deepEqual(htmls(stack), ['f2', 'f1', 'f3']);
		stack.show('C', [board('f', 'f3')]);
		assert.equal(visible(stack, 'f'), 'f3');
		stack.keepPreloads([]);
		assert.deepEqual(htmls(stack), ['f2', 'f3']);
	});

	it('Ricomincia sostituisce il livello e lo tiene a video finche\u0301 il nuovo non e\u0300 pronto', () => {
		const stack = new LayerStack();
		show(stack, 'A', board('f', 'f1'));
		const old = stack.layers[0]!;
		stack.restart('f');
		const fresh = stack.target('f')!;
		assert.notEqual(fresh.id, old.id);
		assert.equal(stack.visible('f'), old);
		finish(stack);
		assert.deepEqual(stack.layers, [fresh]);
	});
});
