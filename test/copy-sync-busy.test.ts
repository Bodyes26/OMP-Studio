/**
 * Occupazione delle copie (R-MI-57, PERF-022): la cartella occupata e' una
 * guardia del giro, non lavoro. Si riparte al rilascio solo se c'e' qualcosa
 * in sospeso, e subito se lo stato Git cambia.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { CopySyncEngine, type EngineReport } from '../src/lib/stores/copySyncEngine.ts';

interface Pair { key: string }

function harness() {
	const pair: Pair = { key: 'p' };
	const rounds: Array<(report: EngineReport) => void> = [];
	const delayed: Array<() => void> = [];
	const engine = new CopySyncEngine<Pair, EngineReport>({
		invoke: <T>() => {
			const { promise, resolve } = Promise.withResolvers<T>();
			rounds.push(resolve as (report: EngineReport) => void);
			return promise;
		},
		timers: {
			setTimeout: (handler, ms) => {
				if (ms === 0) delayed.push(handler);
				return 1;
			},
			clearTimeout: () => {}
		},
		now: () => 0,
		enabled: () => true,
		pairs: () => [pair],
		machineOf: () => 'mac',
		localPath: () => '/qui',
		remotePath: () => '/la',
		pathKey: (path) => path,
		signature: () => 'a',
		busyPaths: () => [],
		heldByGesture: () => false,
		announces: () => true,
		isVisible: () => true,
		applyPeerSummary: () => {},
		loadUpstreamStatus: async () => {},
		onRoundStart: () => {},
		onRoundEnd: () => {},
		onReport: () => {},
		describeError: String,
		announceFailure: () => {}
	});
	let started = 0;
	return {
		offer: (signature: string) => engine.syncIfChanged(pair, signature),
		/** Chiude il prossimo giro aperto con questi stati dei rami. */
		async finish(...states: string[]) {
			const resolve = rounds[started++];
			assert.ok(resolve, 'nessun giro aperto');
			resolve({ branches: states.map((state) => ({ state, reason: state === 'pending' ? 'busy' : null })) });
			await flush();
			for (const run of delayed.splice(0)) run();
		},
		count: () => rounds.length
	};
}

describe('occupazione delle copie', () => {
	it('senza lavoro in sospeso occupare e liberare non fa giri', async () => {
		const app = harness();
		app.offer('a');
		await app.finish('equal', 'ahead');
		app.offer('a\n/qui');
		app.offer('a');
		assert.equal(app.count(), 1);
		app.offer('b');
		assert.equal(app.count(), 2);
	});

	it('cime locali cambiate o non seguite: il conteggio avanti non resta vecchio', async () => {
		const app = harness();
		app.offer('a|h1');
		await app.finish('ahead');
		app.offer('a|h2');
		assert.equal(app.count(), 2);
		await app.finish('ahead');
		app.offer('a|?\n/corsia');
		await app.finish('ahead');
		app.offer('a|?');
		assert.equal(app.count(), 4);
	});

	it('con un ramo in attesa riparte al rilascio, non quando si occupa altro', async () => {
		const app = harness();
		app.offer('a\n/qui');
		await app.finish('pending');
		app.offer('a\n/corsia\n/qui');
		assert.equal(app.count(), 1);
		app.offer('a\n/qui');
		assert.equal(app.count(), 2);
	});

	it('un rilascio durante il giro riparte solo se il giro lascia lavoro', async () => {
		for (const [state, expected] of [['pending', 2], ['equal', 1]] as const) {
			const app = harness();
			app.offer('a\n/qui');
			app.offer('a');
			await app.finish(state);
			assert.equal(app.count(), expected, state);
		}
	});
});
