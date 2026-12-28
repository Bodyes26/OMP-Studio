// Studio Design: tempi e stato dello scavo (F26).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DIG_MAX_MS, DIG_MIN_MS, digDuration, ExcavationModel, FrameLoop, type ExcavationRegion } from '../src/lib/design/excavation.ts';

const part = (id: string, done = false, h = 400, front?: number): ExcavationRegion => ({ id, done, front, rect: { x: 0, y: 0, w: 300, h } });

/** Avanza a fotogrammi e restituisce i millisecondi passati finche' qualcosa si muove. */
function run(model: ExcavationModel, limit = 5000): number {
	let elapsed = 0;
	while (model.moving && elapsed < limit) {
		model.step(10);
		elapsed += 10;
	}
	return elapsed;
}

describe('scavo', () => {
	it('dura in proporzione all\'altezza, fra 350 e 900 ms', () => {
		assert.equal(digDuration(10), DIG_MIN_MS);
		assert.equal(digDuration(4000), DIG_MAX_MS);
		assert.ok(digDuration(800) > digDuration(500));
		for (const h of [20, 600, 4000]) {
			const model = new ExcavationModel();
			model.setRegions([part('a', false, h)]);
			model.setRegions([part('a', true, h)]);
			assert.ok(Math.abs(run(model) - digDuration(h)) <= 20, `altezza ${h}`);
			assert.ok(model.complete);
		}
	});

	it('scava due parti ciascuna per conto suo', () => {
		const model = new ExcavationModel();
		model.setRegions([part('a'), part('b')]);
		model.setRegions([part('a', true), part('b')]);
		model.step(100);
		const [a, b] = model.regions;
		assert.ok(a!.front! > -20);
		assert.equal(b!.front, null);
		model.setRegions([part('a', true), part('b', true)]);
		model.step(100);
		assert.ok(a!.front! > b!.front!);
		run(model);
		assert.ok(model.complete);
	});

	it('senza niente di nuovo resta fermo', () => {
		const model = new ExcavationModel();
		model.setRegions([part('a')]);
		assert.equal(model.moving, false);
		model.setRegions([part('a', false, 400, 120)]);
		run(model);
		assert.equal(model.regions[0]!.front, 120);
		assert.equal(model.moving, false);
		model.setRegions([part('a', false, 400, 120)]);
		assert.equal(model.moving, false);
		assert.equal(model.complete, false);
	});

	it('in streaming il fronte non torna mai indietro e non supera la parte', () => {
		const model = new ExcavationModel();
		let previous = -Infinity;
		for (const arrived of [50, 200, 90, 0, 260, 9000]) {
			model.setRegions([part('a', false, 400, arrived)]);
			for (let i = 0; i < 40; i++) {
				model.step(16);
				const front = model.regions[0]!.front!;
				assert.ok(front >= previous);
				previous = front;
			}
		}
		run(model);
		assert.equal(model.regions[0]!.front, 400);
		assert.equal(model.complete, false);
	});

	it('finish scava tutto entro 900 ms, anche le parti arrivate dopo', () => {
		const model = new ExcavationModel();
		model.setRegions([part('a', false, 4000), part('b', false, 4000, 100)]);
		model.step(16);
		model.finish();
		model.setRegions([part('a', false, 4000), part('b', false, 4000), part('c', false, 4000)]);
		assert.ok(run(model) <= DIG_MAX_MS + 10);
		assert.ok(model.complete);
	});

	it('segue il rettangolo che cambia senza riportare indietro il fronte', () => {
		const model = new ExcavationModel();
		model.setRegions([part('a', false, 800)]);
		model.setRegions([part('a', true, 800)]);
		model.step(300);
		const before = model.regions[0]!.front!;
		assert.equal(model.setRegions([part('a', true, 100)]), true);
		model.step(10);
		assert.ok(model.regions[0]!.front! >= before);
		assert.equal(model.setRegions([part('a', true, 100)]), false);
		run(model);
		assert.ok(model.complete);
	});

	it('con movimento ridotto non si muove e sparisce quando la parte e\' pronta', () => {
		const model = new ExcavationModel(true);
		model.setRegions([part('a', false, 400, 200)]);
		assert.equal(model.moving, false);
		assert.equal(model.regions[0]!.front, null);
		model.setRegions([part('a', true)]);
		assert.equal(model.moving, false);
		assert.ok(model.complete);
	});

	it('il ciclo dei fotogrammi si ferma quando nessuno si muove e in pausa', () => {
		const queue: ((now: number) => void)[] = [];
		const loop = new FrameLoop((callback) => queue.push(callback), () => queue.pop());
		let left = 2;
		loop.add(() => --left > 0);
		loop.pause(true);
		assert.equal(loop.running, false);
		loop.pause(false);
		queue.shift()!(0);
		assert.equal(loop.running, true);
		queue.shift()!(16);
		assert.equal(loop.running, false);
		assert.equal(queue.length, 0);
	});
});
