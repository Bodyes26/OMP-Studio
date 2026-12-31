import { it } from 'node:test';
import assert from 'node:assert/strict';
import { metrics, parseLines, rates } from '../scripts/perf-report.mjs';
import { PerfWindow } from '../src/lib/perfMetrics.ts';

it('PERF-021: percentili pesati, carichi distinti e contatori RPC non duplicati', () => {
	const samples = new PerfWindow();
	for (let i = 0; i < 19; i++) samples.add('frame.ms@2:3', 16.4, true);
	const first = samples.drain();
	samples.add('frame.ms@2:3', 101, true);
	samples.add('frame.ms@1:0', 32, true);
	const result = metrics(parseLines(`1000 1 web metrics 0 ${first}
2000 2 web metrics 0 ${samples.drain()}
2100 2 web metrics 0 {"tronco"
2200 2 rust rpc 0 traffic session=a phase=periodic bytes=60
2300 2 rust rpc 0 traffic session=a phase=final bytes=90
2400 2 rust resources 0 {"native.rss.bytes":123}`));
	assert.equal(result[0].p95, 17);
	assert.equal(result[0].over100, 1);
	assert.equal(result[1].p95, 32);
	assert.equal(result[2].sum, 90);
	assert.equal(result[3].max, 123);
	assert.equal(samples.drain(), null);
});

it('PERF-003/004/014: conta i processi e le richieste, non cache, fasi o tempo fra eventi', () => {
	const rows = parseLines(`1000 1 rust git 0 git-state cache-hit
2000 2 rust git 0 git-state cache-miss
2000 2 rust git 0 git-state read /repo
2000 2 rust git 20 git-state /repo
2000 2 rust git 15 git status --porcelain=v2
3000 3 rust link 1 phase send machine=pc command=git_state_snapshot
3000 3 rust link 10 invoke machine=pc command=git_state_snapshot
3000 3 web link 11 pc git_state_snapshot ok
4000 4 rust poll 200 omp usage --json
4000 4 rust poll 200 omp usage reset --json`);
	assert.deepEqual(rates(rows, 0, 3_600_000), {
		minutes: 60, gitPerMinute: 1 / 60, linkPerMinute: 1 / 60, usagePairsPerHour: 1
	});
});
