import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { pruneTarget } from '../scripts/prune-target.mjs';

const DAY = 86_400_000;
const NOW = Date.now();

describe('Pulizia di target prima della Nightly (prune-target.mjs)', () => {
	let target: string;

	// Crea una cartella con un file dentro e ne fissa la data `daysAgo` giorni fa.
	const dir = (relative: string, daysAgo: number, bytes = 10) => {
		const path = join(target, relative);
		mkdirSync(path, { recursive: true });
		writeFileSync(join(path, 'f'), Buffer.alloc(bytes));
		const time = new Date(NOW - daysAgo * DAY);
		utimesSync(path, time, time);
		return path;
	};

	// Profilo con impronte e directory radice alla stessa data dell'ultimo uso.
	const profile = (name: string, daysAgo: number, bytes = 10) => {
		dir(`${name}/deps`, daysAgo, bytes);
		dir(`${name}/.fingerprint/unit-abc`, daysAgo);
		const time = new Date(NOW - daysAgo * DAY);
		utimesSync(join(target, name, '.fingerprint'), time, time);
		utimesSync(join(target, name), time, time);
	};

	beforeEach(() => {
		target = mkdtempSync(join(tmpdir(), 'omp-prune-target-'));
	});

	afterEach(() => {
		rmSync(target, { recursive: true, force: true });
	});

	it('per ogni crate tiene la variante incrementale piu recente e toglie le altre ferme da oltre 7 giorni', () => {
		profile('debug', 0);
		const newest = dir('debug/incremental/omp_studio_app_lib-aaa', 20);
		const old = dir('debug/incremental/omp_studio_app_lib-bbb', 25);
		const recent = dir('debug/incremental/omp_studio_app-ccc', 2);
		const recentOther = dir('debug/incremental/omp_studio_app-ddd', 3);

		const result = pruneTarget({ targetDir: target, now: NOW });

		assert.deepEqual(result.removed.map((item) => item.path), [old]);
		assert.ok(existsSync(newest), 'la variante piu recente resta anche se vecchia');
		assert.ok(existsSync(recent) && existsSync(recentOther), 'le varianti usate di recente restano');
	});

	it('toglie i profili fermi da oltre 30 giorni, anche sotto un triple', () => {
		profile('debug', 1);
		profile('release', 40);
		profile('aarch64-apple-darwin/release', 45);

		const result = pruneTarget({ targetDir: target, now: NOW });

		assert.deepEqual(
			result.removed.map((item) => item.path).sort(),
			[join(target, 'aarch64-apple-darwin', 'release'), join(target, 'release')].sort()
		);
		assert.ok(existsSync(join(target, 'debug')));
	});

	it('oltre la soglia toglie il profilo usato meno di recente ma mai l ultimo', () => {
		profile('debug', 1, 1000);
		profile('nightly', 5, 1000);

		const result = pruneTarget({ targetDir: target, now: NOW, limits: { maxTargetBytes: 1500 } });

		assert.deepEqual(result.removed.map((item) => item.path), [join(target, 'nightly')]);
		assert.ok(existsSync(join(target, 'debug')));

		rmSync(join(target, '.prune-size-check'));
		const again = pruneTarget({ targetDir: target, now: NOW, limits: { maxTargetBytes: 1 } });
		assert.deepEqual(again.removed, [], 'l ultimo profilo resta anche sopra soglia');
	});

	it('in prova non cancella nulla', () => {
		profile('release', 40);
		const result = pruneTarget({ targetDir: target, now: NOW, dryRun: true });
		assert.equal(result.removed.length, 1);
		assert.ok(existsSync(join(target, 'release')));
	});
});
