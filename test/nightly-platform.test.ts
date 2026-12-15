import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { getPlatformConfig } from '../scripts/publish-nightly.mjs';

function usesNightlyProfile(args: string[]) {
	const separator = args.indexOf('--');
	return separator >= 0 &&
		args[separator + 1] === '--profile' &&
		args[separator + 2] === 'nightly';
}

describe('Profili Nightly per piattaforma (publish-nightly.mjs)', () => {
	it('usa il profilo Cargo nightly su Windows, macOS e Linux con percorsi bundle coerenti', () => {
		const windows = getPlatformConfig('win32');
		assert.equal(windows.key, 'windows');
		assert.equal(usesNightlyProfile(windows.bundleArgs), true);
		assert.ok(windows.bundleArgs.includes(join('src-tauri', 'tauri.nightly.conf.json')));
		assert.ok(windows.bundleDir.endsWith(join('src-tauri', 'target', 'nightly', 'bundle', 'nsis')));

		const macos = getPlatformConfig('darwin');
		assert.equal(macos.key, 'macos');
		assert.equal(usesNightlyProfile(macos.bundleArgs), true);
		assert.ok(macos.bundleDir.endsWith(join('src-tauri', 'target', 'nightly', 'bundle', 'dmg')));
		assert.deepEqual(macos.extensions, ['.dmg']);

		const linux = getPlatformConfig('linux');
		assert.equal(linux.key, 'linux');
		assert.equal(usesNightlyProfile(linux.bundleArgs), true);
		assert.ok(linux.bundleDir.endsWith(join('src-tauri', 'target', 'nightly', 'bundle')));
		assert.deepEqual(linux.extensions, ['.deb', '.AppImage', '.appimage']);
	});

	it('rifiuta piattaforme non supportate', () => {
		assert.throws(() => getPlatformConfig('freebsd'), /Piattaforma non supportata/);
	});
});
