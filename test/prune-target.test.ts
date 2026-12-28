import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getWorkspacePackages, pruneTarget } from '../scripts/prune-target.mjs';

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

	// Unita' nel formato nuovo di Cargo: `build/<pacchetto>/<hash>/fingerprint`.
	// `id` fa da impronta; Cargo la scrive in esadecimale little-endian nel file
	// dell'unita' e come intero a 64 bit in chi la usa.
	const unit = (profileName: string, pkg: string, kind: string, id: bigint, deps: bigint[], daysAgo: number) => {
		const bytes = Buffer.alloc(8);
		bytes.writeBigUInt64LE(id);
		const hash = bytes.toString('hex');
		const relative = `${profileName}/build/${pkg}/${hash}`;
		const fingerprint = dir(`${relative}/fingerprint`, daysAgo);
		writeFileSync(join(fingerprint, kind), hash);
		writeFileSync(
			join(fingerprint, `${kind}.json`),
			`{"rustc":1,"deps":[${deps.map((dep) => `[1,"dep",false,${dep}]`).join(',')}],"local":[]}`
		);
		const time = new Date(NOW - daysAgo * DAY);
		utimesSync(fingerprint, time, time);
		utimesSync(join(target, relative), time, time);
		return join(target, relative);
	};
	const newProfile = (name: string) => {
		mkdirSync(join(target, name), { recursive: true });
		writeFileSync(join(target, name, '.cargo-lock'), '');
	};
	const packages = ['app'];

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

	it('formato nuovo: toglie le versioni superate e le sole dipendenze che nessuno usa piu', () => {
		newProfile('debug');
		// Oltre 2^53: letta come numero JavaScript non corrisponderebbe piu'.
		const deep = 18147399225752235593n;
		const live = [
			unit('debug', 'app', 'lib-app', 10n, [20n], 0),
			unit('debug', 'app', 'test-lib-app', 11n, [20n], 25),
			unit('debug', 'app', 'lib-app', 12n, [21n], 2),
			unit('debug', 'serde', 'lib-serde', 20n, [deep], 60),
			unit('debug', 'serde', 'lib-serde', 21n, [], 60),
			unit('debug', 'syn', 'lib-syn', deep, [], 60),
			unit('debug', 'appena-compilata', 'lib-x', 30n, [], 1)
		];
		const stale = [
			unit('debug', 'app', 'lib-app', 13n, [22n], 5),
			unit('debug', 'serde', 'lib-serde', 22n, [], 60)
		];

		const result = pruneTarget({ targetDir: target, packages, now: NOW });

		assert.deepEqual(result.removed.map((item) => item.path).sort(), stale.sort());
		assert.ok(live.every((path) => existsSync(path)));
	});

	it('formato nuovo: con --target tiene le macro compilate nel profilo dell host', () => {
		newProfile('release');
		newProfile('x86_64-apple-darwin/release');
		unit('x86_64-apple-darwin/release', 'app', 'lib-app', 10n, [20n], 0);
		const macro = unit('release', 'serde_derive', 'lib-serde_derive', 20n, [], 20);

		assert.deepEqual(pruneTarget({ targetDir: target, packages, now: NOW }).removed, []);
		assert.ok(existsSync(macro));
	});

	it('formato nuovo: se i collegamenti fra impronte non tornano tiene tutte le dipendenze', () => {
		newProfile('debug');
		unit('debug', 'app', 'lib-app', 10n, [99n], 0);
		unit('debug', 'serde', 'lib-serde', 20n, [], 60);

		assert.deepEqual(pruneTarget({ targetDir: target, packages, now: NOW }).removed, []);
	});

	it('toglie i resti del formato vecchio solo dove il profilo usa quello nuovo', () => {
		profile('nightly', 10);
		profile('debug', 10);
		const oldBuild = dir('debug/build/serde-0123456789abcdef', 10);
		unit('debug', 'app', 'lib-app', 10n, [], 0);

		const result = pruneTarget({ targetDir: target, packages, now: NOW });

		assert.deepEqual(
			result.removed.map((item) => item.path).sort(),
			[join(target, 'debug', '.fingerprint'), join(target, 'debug', 'deps'), oldBuild].sort()
		);
		assert.ok(existsSync(join(target, 'nightly', 'deps')));
	});

	it('riconosce i crate del workspace dai manifest', () => {
		assert.deepEqual(getWorkspacePackages(join(import.meta.dirname, '..')), ['omp-studio-app', 'omp-studio-setup']);
	});

	it('in prova non cancella nulla', () => {
		profile('release', 40);
		const result = pruneTarget({ targetDir: target, now: NOW, dryRun: true });
		assert.equal(result.removed.length, 1);
		assert.ok(existsSync(join(target, 'release')));
	});
});
