import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
	computeCheckFingerprint,
	computeTestFingerprint,
	executeCached,
	getVerifyCachePath,
	readVerifyCache
} from '../scripts/verify-cache.mjs';

describe('Cache dei controlli locali check e test (PERF-024)', () => {
	let root: string;
	// Si simula la macchina locale anche quando i test girano su GitHub. `CI`
	// resta accesa: la shell degli agenti la imposta sempre e non deve contare.
	const localEnv: NodeJS.ProcessEnv = { ...process.env };
	localEnv.CI = 'true';
	delete localEnv.GITHUB_ACTIONS;

	const git = (...args: string[]) => {
		const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
			cwd: root,
			encoding: 'utf8',
			windowsHide: true,
			env: {
				...process.env,
				GIT_CONFIG_GLOBAL: join(tmpdir(), 'omp-studio-test-gitconfig-none'),
				GIT_CONFIG_NOSYSTEM: '1'
			}
		});
		assert.equal(result.status, 0, result.stderr);
		return result.stdout;
	};

	const write = (rel: string, content: string) => {
		const path = join(root, rel);
		mkdirSync(join(path, '..'), { recursive: true });
		writeFileSync(path, content);
		return path;
	};

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'omp-test-verify-cache-'));
		git('init', '-q');
		write('.gitignore', '/.omp/\n/node_modules/\n/.svelte-kit/\n/src/lib/paraglide/\n');
		write('package.json', JSON.stringify({ name: 'fixture', version: '1.0.0' }));
		write('bun.lock', 'lockfile\n');
		write('tsconfig.json', '{}\n');
		write('src/a.ts', 'export const a = 1;\n');
		write('node_modules/svelte-check/package.json', JSON.stringify({ version: '4.0.0' }));
		git('add', 'package.json', 'bun.lock', 'tsconfig.json', 'src/a.ts', '.gitignore');
		git('commit', '-qm', 'base');
	});

	afterEach(() => {
		try { rmSync(root, { recursive: true, force: true }); } catch {}
	});

	it('riusa il check verde sullo stesso contenuto e non su file, argomenti, untracked o cancellati', async () => {
		let runs = 0;
		const run = async () => { runs++; };
		const check = (args: string[] = [], force = false) => executeCached({
			root, key: 'check', kind: 'check', args, force, env: localEnv, run
		});

		assert.deepEqual((await check()).skipped, false);
		assert.deepEqual((await check()).skipped, true, 'stesso contenuto: salta');
		assert.equal(runs, 1);

		write('src/a.ts', 'export const a = 2;\n');
		assert.equal((await check()).skipped, false, 'file modificato: riesegue');
		assert.equal(runs, 2);
		assert.equal((await check()).skipped, true);

		assert.equal((await check(['--threshold', 'error'])).skipped, false, 'argomenti diversi: riesegue');
		assert.equal((await check(['--threshold', 'error'])).skipped, true);
		assert.equal((await check()).skipped, false, 'argomenti diversi dall\'ultima verde: riesegue');
		assert.equal((await check()).skipped, true);

		write('src/nuovo.ts', 'export const nuovo = true;\n');
		assert.equal((await check()).skipped, false, 'file untracked nuovo: riesegue');
		assert.equal((await check()).skipped, true);

		write('src/tracciato.ts', 'export const tracciato = 1;\n');
		git('add', 'src/tracciato.ts');
		assert.equal((await check()).skipped, false);
		assert.equal((await check()).skipped, true);
		unlinkSync(join(root, 'src/tracciato.ts'));
		assert.equal((await check()).skipped, false, 'file tracciato cancellato: riesegue');
	});

	it('non salva mai un fallimento e invalida la prova verde precedente', async () => {
		let runs = 0;
		await executeCached({ root, key: 'check', kind: 'check', env: localEnv, run: async () => { runs++; } });
		assert.equal(runs, 1);
		assert.equal(readVerifyCache(root).runs.check.fingerprint.length, 64);

		await assert.rejects(
			executeCached({
				root, key: 'check', kind: 'check', force: true, env: localEnv,
				run: async () => { throw new Error('rosso'); }
			}),
			/rosso/
		);
		assert.equal(readVerifyCache(root).runs.check, undefined, 'dopo il fallimento non resta una prova verde');
		assert.equal((await executeCached({ root, key: 'check', kind: 'check', env: localEnv, run: async () => { runs++; } })).skipped, false);
		assert.equal(runs, 2);

		assert.equal(existsSync(getVerifyCachePath(root)), true);
	});

	it('non usa ne scrive la cache in CI, e --force riesegue sempre', async () => {
		let runs = 0;
		const ciEnv = { ...process.env, GITHUB_ACTIONS: 'true' };
		assert.equal((await executeCached({
			root, key: 'check', kind: 'check', env: ciEnv, run: async () => { runs++; }
		})).skipped, false);
		assert.equal((await executeCached({
			root, key: 'check', kind: 'check', env: ciEnv, run: async () => { runs++; }
		})).skipped, false);
		assert.equal(runs, 2);
		assert.equal(existsSync(getVerifyCachePath(root)), false);

		assert.equal((await executeCached({ root, key: 'check', kind: 'check', env: localEnv, run: async () => { runs++; } })).skipped, false);
		assert.equal((await executeCached({ root, key: 'check', kind: 'check', env: localEnv, run: async () => { runs++; } })).skipped, true);
		assert.equal((await executeCached({ root, key: 'check', kind: 'check', force: true, env: localEnv, run: async () => { runs++; } })).skipped, false);
		assert.equal((await executeCached({ root, key: 'check', kind: 'check', env: localEnv, run: async () => { runs++; } })).skipped, true);
		assert.equal(runs, 4);
	});

	it('per --file usa gli import transitivi del test e ripiega sull\'intero insieme se non risolvibili', async () => {
		write('src/b.ts', 'export const b = 1;\n');
		write('test/a.test.ts', "import '../src/a.ts';\n");
		write('test/b.test.ts', "import '../src/b.ts';\n");
		write('test/dinamico.test.ts', 'const carica = (p: string) => import(p);\nexport { carica };\n');
		git('add', 'src/b.ts', 'test');

		let runs = 0;
		const runTest = (target: string) => executeCached({
			root, key: `test:${target}`, kind: 'test', args: ['--file', target], targets: [target],
			env: localEnv, run: async () => { runs++; }
		});
		assert.equal((await runTest('a.test.ts')).skipped, false);
		assert.equal((await runTest('a.test.ts')).skipped, true);

		write('src/b.ts', 'export const b = 2;\n');
		assert.equal((await runTest('a.test.ts')).skipped, true, 'un file non importato non invalida');
		assert.equal((await runTest('b.test.ts')).skipped, false, 'il test che importa b cambia');

		write('src/a.ts', 'export const a = 3;\n');
		assert.equal((await runTest('a.test.ts')).skipped, false, 'un import transitivo cambiato invalida');

		const beforeFallback = computeTestFingerprint(root, { args: [], targets: ['dinamico.test.ts'] });
		assert.ok(beforeFallback);
		write('src/b.ts', 'export const b = 3;\n');
		const afterFallback = computeTestFingerprint(root, { args: [], targets: ['dinamico.test.ts'] });
		assert.notEqual(afterFallback, beforeFallback, 'import non risolvibile: chiave sull\'intero insieme');
	});

	it('un test che legge un file per percorso non viene saltato quando quel file cambia', async () => {
		write('src/dati.json', '{"valore":1}\n');
		write('test/legge.test.ts', [
			"import { readFileSync } from 'node:fs';",
			"export const dati = readFileSync('src/dati.json', 'utf8');"
		].join('\n'));
		git('add', 'src/dati.json', 'test/legge.test.ts');
		let runs = 0;
		const runFileTest = () => executeCached({
			root,
			key: 'test:legge.test.ts',
			kind: 'test',
			args: ['--file', 'legge.test.ts'],
			targets: ['legge.test.ts'],
			env: localEnv,
			run: async () => { runs++; }
		});
		assert.equal((await runFileTest()).skipped, false);
		assert.equal((await runFileTest()).skipped, true);
		write('src/dati.json', '{"valore":2}\n');
		assert.equal((await runFileTest()).skipped, false, 'il file letto per percorso invalida la prova');
		assert.equal(runs, 2);
	});

	it('richiede i file generati e la versione di svelte-check per certificare la prova', () => {
		assert.ok(computeCheckFingerprint(root, { args: [] }));
		unlinkSync(join(root, 'node_modules', 'svelte-check', 'package.json'));
		assert.equal(computeCheckFingerprint(root, { args: [] }), null, 'senza versione di svelte-check non si riusa');
	});
});
