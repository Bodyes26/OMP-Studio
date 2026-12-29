import { it } from 'node:test';
import assert from 'node:assert/strict';
import { parseLines, rates } from '../scripts/perf-report.mjs';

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
