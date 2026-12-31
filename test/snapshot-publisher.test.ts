import { it } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotPublisher } from '../src/lib/remote/snapshotPublisher.ts';

it('con cambi continui invia lo stato più recente entro 1500 ms e annulla i ritorni allo stato pubblicato', async (t) => {
	t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100 });
	const publisher = snapshotPublisher();
	const sent: string[] = [];
	const schedule = (key: string) => publisher.schedule(() => ({ key, send: async () => { sent.push(key); } }));
	for (let i = 0; i < 5; i++) {
		schedule(String(i));
		t.mock.timers.tick(300);
	}
	await Promise.resolve();
	assert.deepEqual(sent, ['4']);
	schedule('5');
	t.mock.timers.tick(100);
	schedule('4');
	t.mock.timers.tick(500);
	assert.deepEqual(sent, ['4']);
});

it('un bridge lento non perde il ritorno A → B → A e non riapre una vista disattivata', async (t) => {
	t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
	const publisher = snapshotPublisher();
	const sent: string[] = [];
	const gate = Promise.withResolvers<void>();
	const schedule = (key: string) => publisher.schedule(() => ({
		key,
		send: () => {
			sent.push(key);
			return key === 'B' ? gate.promise : Promise.resolve();
		}
	}));
	schedule('A');
	t.mock.timers.tick(400);
	await Promise.resolve();
	schedule('B');
	t.mock.timers.tick(400);
	schedule('C');
	t.mock.timers.tick(400);
	schedule('A');
	assert.deepEqual(sent, ['A', 'B']);
	gate.resolve();
	await gate.promise;
	assert.deepEqual(sent, ['A', 'B', 'A']);
	schedule('D');
	publisher.reset();
	t.mock.timers.tick(2000);
	assert.deepEqual(sent, ['A', 'B', 'A']);
});

it('compone solo l ultima istantanea, al momento dell invio', async (t) => {
	t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
	const publisher = snapshotPublisher();
	const composed: string[] = [];
	for (const key of ['A', 'B', 'C']) {
		publisher.schedule(() => {
			composed.push(key);
			return { key, send: async () => {} };
		});
		t.mock.timers.tick(100);
	}
	assert.deepEqual(composed, []);
	t.mock.timers.tick(400);
	await Promise.resolve();
	assert.deepEqual(composed, ['C']);
});
