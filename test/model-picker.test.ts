/** Il selettore unico: una voce per modello, niente nascosti (salvo l'uso), niente Apple. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

const { selectableModels, exhaustedProviders, priceLabel, isFreeModel } = await import(
	'../src/lib/components/models/picker/pickerModels.ts'
);

const model = (provider: string, id: string, extra: Record<string, unknown> = {}) => ({
	id,
	name: id,
	provider,
	selector: `${provider}/${id}`,
	kind: 'chat',
	...extra
});

describe('SelectableModels: deduplica e visibilita', () => {
	it('tiene una sola voce quando lo stesso modello arriva da piu account', () => {
		const list = selectableModels([model('anthropic', 'sonnet'), model('anthropic', 'sonnet'), model('cursor', 'sonnet')], []);
		assert.deepEqual(list.map((m) => m.selector), ['anthropic/sonnet', 'cursor/sonnet']);
	});

	it('esclude i nascosti, ma lascia quello in uso anche con livello di ragionamento', () => {
		const list = selectableModels(
			[model('anthropic', 'a'), model('anthropic', 'b'), model('anthropic', 'c')],
			['anthropic/a', 'anthropic/b'],
			'anthropic/a:high'
		);
		assert.deepEqual(list.map((m) => m.selector), ['anthropic/a', 'anthropic/c']);
	});

	it('Apple Intelligence non compare mai', () => {
		assert.deepEqual(selectableModels([model('apple', 'on-device'), model('openai', 'gpt')], []).map((m) => m.selector), [
			'openai/gpt'
		]);
	});
});

describe('Prezzi e quota dei modelli', () => {
	it('riconosce gratis e prezzo per milione', () => {
		const free = model('x', 'f', { cost: { input: 0, output: 0 } });
		assert.equal(isFreeModel(free), true);
		assert.equal(priceLabel(free, 'Gratis'), 'Gratis');
		const paid = model('x', 'p', { cost: { input: 1.5, output: 4 } });
		assert.equal(isFreeModel(paid), false);
		assert.equal(priceLabel(paid, 'Gratis'), '$1.50/$4.00');
		assert.equal(priceLabel(model('x', 'n'), 'Gratis'), null);
	});

	it('dichiara la quota finita solo se tutti gli account del provider sono esauriti', () => {
		const exhausted = (remaining: number) => ({
			provider: 'anthropic',
			limits: [{ window: { durationMs: 3600_000 }, amount: { remainingFraction: remaining } }]
		});
		assert.deepEqual([...exhaustedProviders(['anthropic'], [exhausted(0), exhausted(0.5)])], []);
		assert.deepEqual([...exhaustedProviders(['anthropic'], [exhausted(0), exhausted(0)])], ['anthropic']);
	});
});
