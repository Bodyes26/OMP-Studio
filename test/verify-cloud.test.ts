import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	failedJobSteps,
	failedLogTails,
	formatCloudOutcome,
	selectRunForCommit,
	verifyCloudRun
} from '../scripts/verify-cloud.mjs';

const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';
const run = {
	databaseId: 42,
	headSha: COMMIT,
	createdAt: '2027-01-01T10:00:00Z',
	status: 'completed',
	conclusion: 'success',
	url: 'https://github.com/o/r/actions/runs/42'
};

const job = (name: string, conclusion: string | null, steps: Array<[string, string | null]> = []) => ({
	name,
	conclusion,
	steps: steps.map(([stepName, stepConclusion]) => ({ name: stepName, conclusion: stepConclusion }))
});

type FakeOptions = {
	runs?: unknown[];
	runsSequence?: unknown[][];
	view?: unknown;
	viewSequence?: unknown[];
	branchRuns?: unknown[];
	log?: string;
};

function fakeGh(options: FakeOptions) {
	let runListCalls = 0;
	let viewCalls = 0;
	const gh = async (args: string[]) => {
		if (args[0] === 'run' && args[1] === 'list') {
			if (args.includes('--branch')) return JSON.stringify(options.branchRuns ?? []);
			if (options.runsSequence) return JSON.stringify(options.runsSequence[Math.min(runListCalls++, options.runsSequence.length - 1)]);
			return JSON.stringify(options.runs ?? []);
		}
		if (args[0] === 'run' && args[1] === 'view' && args.includes('--json')) {
			if (options.viewSequence) return JSON.stringify(options.viewSequence[Math.min(viewCalls++, options.viewSequence.length - 1)]);
			return JSON.stringify(options.view ?? { status: 'completed', conclusion: run.conclusion, jobs: [] });
		}
		if (args[0] === 'run' && args[1] === 'view' && args.includes('--log-failed')) {
			return options.log ?? '';
		}
		throw new Error(`chiamata gh inattesa: ${args.join(' ')}`);
	};
	return gh;
}

const fast = { appearTimeoutMs: 100, appearPollMs: 1, waitTimeoutMs: 100, waitPollMs: 1 };

describe('Esito dei controlli cloud del ramo (PERF-027)', () => {
	it('considera solo i run dello SHA esatto e sceglie il piu\' recente', () => {
		const runs = [
			{ ...run, databaseId: 1, createdAt: '2027-01-01T09:00:00Z' },
			{ ...run, databaseId: 2, headSha: 'altro', createdAt: '2027-01-01T11:00:00Z' },
			{ ...run, databaseId: 3, createdAt: '2027-01-01T10:30:00Z' }
		];
		assert.equal(selectRunForCommit(runs, COMMIT)?.id, '3');
		assert.equal(selectRunForCommit(runs, 'inesistente'), null);
	});

	it('attende comparsa e conclusione del run e mappa il verde in uscita 0', async () => {
		const gh = fakeGh({
			runsSequence: [[], [run]],
			viewSequence: [
				{ status: 'in_progress', conclusion: null, jobs: [] },
				{ status: 'completed', conclusion: 'success', jobs: [job('Gate di qualita', 'success')] }
			]
		});
		const outcome = await verifyCloudRun({ commit: COMMIT, gh, ...fast });
		assert.equal(outcome.outcome, 'success');
		assert.equal(outcome.exitCode, 0);
		assert.match(outcome.message, /abcdef01/);
	});

	it('su fallimento stampa solo job e passi falliti e le ultime righe di log', async () => {
		const jobs = [
			job('Gate di qualita', 'success', [['Tipi del frontend', 'success']]),
			job('Test e lint Rust Linux x64', 'failure', [
				['Checkout', 'success'],
				['Test del backend Rust', 'failure']
			])
		];
		const gh = fakeGh({
			runs: [{ ...run, conclusion: 'failure' }],
			view: { status: 'completed', conclusion: 'failure', jobs },
			log: ['prima riga', 'seconda riga', 'errore finale'].join('\n')
		});
		const outcome = await verifyCloudRun({ commit: COMMIT, gh, ...fast, logTailLines: 2 });
		assert.equal(outcome.outcome, 'failure');
		assert.equal(outcome.exitCode, 1);
		assert.deepEqual(failedJobSteps(jobs), [{ job: 'Test e lint Rust Linux x64', steps: ['Test del backend Rust'] }]);
		assert.deepEqual(outcome.logLines, ['seconda riga', 'errore finale']);

		const logged: string[] = [];
		const errors: string[] = [];
		formatCloudOutcome(outcome, { log: (line: string) => logged.push(line), error: (line: string) => errors.push(line) });
		const all = [...logged, ...errors].join('\n');
		assert.match(all, /Test e lint Rust Linux x64/);
		assert.match(all, /Test del backend Rust/);
		assert.match(all, /errore finale/);
		assert.ok(!all.includes('Tipi del frontend'), 'i job verdi non vengono stampati');
		assert.ok(!all.includes('prima riga'), 'le righe di log oltre la coda non vengono stampate');
	});

	it('il log mostra ogni lavoro fallito, senza prefissi ne\' colori', () => {
		const log = [
			'Linux\tLint\t2027-01-01T16:57:52.2693968Z ^[[1m^[[91merror^[[0m: campo mai letto',
			'Linux\tLint\t2027-01-01T16:57:53.1Z ##[error]Process completed with exit code 101.',
			'Windows\tTest\t2027-01-01T16:58:01.6Z riga vecchia',
			'Windows\tTest\t2027-01-01T16:58:02.6Z \u001b[31mtest a ... FAILED\u001b[0m',
			'Windows\tTest\t2027-01-01T16:58:03.6Z'
		].join('\n');
		assert.deepEqual(failedLogTails(log, 1), [
			'[Linux / Lint]', '##[error]Process completed with exit code 101.',
			'[Windows / Test]', 'test a ... FAILED'
		]);
		assert.equal(failedLogTails(log)[1], 'error: campo mai letto');
	});

	it('distingue annullato, superato da un push successivo e saltato', async () => {
		const cancelled = { ...run, conclusion: 'cancelled' };
		const withoutNewer = await verifyCloudRun({
			commit: COMMIT, branch: 'ramo', gh: fakeGh({ runs: [cancelled], view: { status: 'completed', conclusion: 'cancelled', jobs: [] } }), ...fast
		});
		assert.equal(withoutNewer.outcome, 'cancelled');
		assert.equal(withoutNewer.exitCode, 1);
		assert.match(withoutNewer.message, /annullato/);

		const withNewer = await verifyCloudRun({
			commit: COMMIT,
			branch: 'ramo',
			gh: fakeGh({
				runs: [cancelled],
				view: { status: 'completed', conclusion: 'cancelled', jobs: [] },
				branchRuns: [{ ...run, databaseId: 99, createdAt: '2027-01-01T10:05:00Z' }]
			}),
			...fast
		});
		assert.equal(withNewer.outcome, 'superseded');
		assert.equal(withNewer.exitCode, 1);
		assert.match(withNewer.message, /superato/);
		assert.notEqual(withNewer.message, withoutNewer.message);

		const skipped = await verifyCloudRun({
			commit: COMMIT,
			gh: fakeGh({ runs: [{ ...run, conclusion: 'skipped' }], view: { status: 'completed', conclusion: 'skipped', jobs: [] } }),
			...fast
		});
		assert.equal(skipped.outcome, 'skipped');
		assert.equal(skipped.exitCode, 0);
		assert.match(skipped.message, /saltati/);
		assert.ok(!skipped.message.includes('?'), 'nessun punto interrogativo nel messaggio');
	});

	it('senza run distingue il commit solo docs/sito dal run mancante vero', async () => {
		const gh = fakeGh({ runs: [] });
		const docsOnly = await verifyCloudRun({
			commit: COMMIT, gh, ...fast, appearTimeoutMs: 0, isDocsOnly: async () => true
		});
		assert.equal(docsOnly.outcome, 'skipped');
		assert.equal(docsOnly.exitCode, 0);
		assert.match(docsOnly.message, /solo docs\/ o site/);

		const missing = await verifyCloudRun({
			commit: COMMIT, gh, ...fast, appearTimeoutMs: 0, isDocsOnly: async () => false
		});
		assert.equal(missing.outcome, 'missing');
		assert.equal(missing.exitCode, 1);
		assert.match(missing.message, /Nessun run di controlli-ramo\.yml/);
		assert.notEqual(missing.message, docsOnly.message);
	});

	it('se il run non finisce entro il limite si ferma con un esito di timeout', async () => {
		const pending = { status: 'in_progress', conclusion: null, jobs: [] };
		const outcome = await verifyCloudRun({
			commit: COMMIT,
			gh: fakeGh({ runs: [run], view: pending }),
			appearTimeoutMs: 100,
			appearPollMs: 1,
			waitTimeoutMs: 0,
			waitPollMs: 1
		});
		assert.equal(outcome.outcome, 'timeout');
		assert.equal(outcome.exitCode, 1);
		assert.match(outcome.message, /nessun esito/);
	});
});
