import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { cancelRuns, dispatchNightlyRun, findRedCheck, gateState, waitForGate, waitForRun } from '../scripts/nightly-cloud.mjs';

const run = { id: '7', url: 'https://github.com/o/r/actions/runs/7' };
const done = (name: string, conclusion = 'success') => ({ name, status: 'completed', conclusion });

describe('Run cloud avviati insieme alla build sul Mac (NLC-012)', () => {
	it('il gate e\' verde solo quando tutti i suoi job sono conclusi, e ignora gli altri', () => {
		const types = 'Gate di qualita / Tipi';
		const relay = 'Gate di qualita / Relay e PWA';
		assert.equal(gateState([]), 'pending', 'i job non sono ancora stati creati');
		assert.equal(gateState([done(types), { name: relay, status: 'in_progress', conclusion: null }]), 'pending');
		assert.equal(gateState([done(types), done(relay), done('Test Windows', 'failure')]), 'success');
		// Un job rosso o annullato basta, senza aspettare gli altri.
		assert.equal(gateState([done(types, 'failure'), { name: relay, status: 'in_progress', conclusion: null }]), 'failure');
		assert.equal(gateState([done(types, 'cancelled'), done(relay)]), 'failure');
	});

	it('avvia il run in attesa del Mac e rifiuta una risposta senza indirizzo', async () => {
		let args: string[] = [];
		const gh = async (value: string[]) => { args = value; return `${run.url}\n`; };
		const started = await dispatchNightlyRun({ commit: 'abc', buildId: 5, platforms: 'windows', gh });
		assert.deepEqual(started, { ...run, platforms: 'windows' });
		for (const field of ['commit=abc', 'build_id=5', 'platforms=windows', 'wait_for_local=true']) assert.ok(args.includes(field), field);
		await assert.rejects(dispatchNightlyRun({ commit: 'abc', buildId: 5, platforms: 'windows', gh: async () => '' }), /non ha restituito/);
	});

	it('supera un errore di rete, ma ferma la pubblicazione con il gate rosso', async () => {
		const replies = [new Error('502'), JSON.stringify([done('Gate di qualita / Tipi')])];
		const flaky = async () => {
			const reply = replies.shift()!;
			if (reply instanceof Error) throw reply;
			return reply;
		};
		await waitForGate(run, { gh: flaky, pollMs: 1 });
		const red = async () => JSON.stringify([done('Gate di qualita / Tipi', 'failure')]);
		await assert.rejects(waitForGate(run, { gh: red, pollMs: 1 }), /runs\/7/);
	});

	it('si ferma con il segnale, allo scadere del tempo e se GitHub non risponde piu\'', async () => {
		const pending = async () => JSON.stringify({ status: 'in_progress', conclusion: null });
		const controller = new AbortController();
		const waiting = waitForRun(run, { gh: pending, pollMs: 60_000, signal: controller.signal });
		controller.abort();
		await assert.rejects(waiting, { name: 'AbortError' });
		await assert.rejects(waitForRun(run, { gh: pending, pollMs: 1, timeoutMs: 0 }), /nessun esito/);
		await assert.rejects(waitForRun(run, { gh: async () => { throw new Error('giu\''); }, pollMs: 1 }), /giu'/);
	});

	it('riconosce un commit gia\' bocciato dal codice, non da rete o runner (NLC-016)', async () => {
		type Job = { name: string; conclusion: string | null; failed: string[] };
		const types = (conclusion: string, ...failed: string[]): Job => ({ name: 'Gate di qualita / Tipi', conclusion, failed });
		const check = (...runs: Job[][]) => findRedCheck('abc', {
			gh: async (args: string[]) => {
				const id = /runs\/(\d+)\/jobs/.exec(args[1])?.[1];
				if (id) return JSON.stringify(runs[Number(id)]);
				// Dal piu' vecchio, per non dipendere dall'ordine di GitHub.
				return JSON.stringify(runs.map((_, index) => ({ id: index, url: `run-${index}`, createdAt: `2026-12-31T1${index}:00:00Z` })));
			}
		});
		const smoke = 'Smoke test delle funzionalita critiche';
		assert.equal(await check(), null, 'commit mai controllato');
		assert.deepEqual(await check([types('failure', smoke)]), { job: 'Gate di qualita / Tipi', step: smoke, url: 'run-0' });
		assert.equal(await check([types('failure', 'Installa le dipendenze')]), null, 'errore di rete: si puo\' ritentare');
		assert.equal(await check([{ name: 'Build macOS', conclusion: 'cancelled', failed: [] }]), null, 'runner mai assegnato');
		assert.equal(await check([types('failure', smoke)], [types('success')]), null, 'ripetuto e passato');
		assert.equal((await check([types('success')], [types('failure', smoke)]))?.url, 'run-1');
		assert.equal((await check([types('failure', smoke)], [types('cancelled')]))?.url, 'run-0', 'un annullamento non assolve');
	});

	it('annulla tutti i run anche se uno rifiuta', async () => {
		const cancelled: string[] = [];
		await cancelRuns([{ id: '1' }, { id: '2' }], async (args: string[]) => {
			cancelled.push(args[2]);
			if (args[2] === '1') throw new Error('gia\' concluso');
			return '';
		});
		assert.deepEqual(cancelled, ['1', '2']);
	});
});
