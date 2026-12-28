#!/usr/bin/env node
// Controlla il DMG universale della release stabile: provenienza (versione e
// commit scritti nell'Info.plist firmato), architetture e firma. Lo eseguono sia
// scripts/release-macos.mjs subito dopo la build sul Mac locale, sia il job macOS
// di release.yml prima di pubblicare: il DMG non nasce in CI, quindi la CI deve
// poter dimostrare da sola che appartiene al commit del tag.
//
// Uso:
//   node scripts/verify-macos-dmg.mjs --dmg <file> --version <x.y.z> --commit <sha>
//        [--require-team-id] [--require-notarization]

import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** Chiave dell'Info.plist con il commit compilato: la firma la protegge. */
export const COMMIT_PLIST_KEY = 'OMPStudioCommit';

const APP_NAME = 'OMP Studio.app';

/** Esegue uno strumento di sistema; codesign e spctl scrivono anche su stderr. */
function run(cmd, args) {
	const res = spawnSync(cmd, args, { encoding: 'utf8' });
	if (res.error) throw res.error;
	const output = `${res.stdout}${res.stderr}`.trim();
	if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: codice ${res.status}\n${output}`);
	return output;
}

function checkApp(app, { version, commit, requireTeamId, requireNotarization }) {
	const plist = join(app, 'Contents', 'Info.plist');
	const readKey = (key) => run('plutil', ['-extract', key, 'raw', '-o', '-', plist]);

	const actualVersion = readKey('CFBundleShortVersionString');
	if (actualVersion !== version) throw new Error(`Il DMG contiene la versione ${actualVersion}, attesa ${version}.`);
	const actualCommit = readKey(COMMIT_PLIST_KEY);
	if (actualCommit !== commit) throw new Error(`Il DMG e' stato compilato dal commit ${actualCommit}, atteso ${commit}.`);

	const executable = join(app, 'Contents', 'MacOS', readKey('CFBundleExecutable'));
	const archs = run('lipo', ['-archs', executable]).split(/\s+/).sort();
	if (archs.join(' ') !== 'arm64 x86_64') throw new Error(`Il DMG non e' universale: architetture ${archs.join(', ')}.`);

	run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
	const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(run('codesign', ['-dv', '--verbose=4', app]))?.[1] ?? null;
	// Il requisito designato deve citare il certificato, non l'hash del binario:
	// e' cio' che fa riconoscere a macOS la stessa app da una versione all'altra.
	const adHoc = run('codesign', ['-d', '-r-', app]).includes('cdhash');
	if (requireTeamId && (adHoc || !team)) {
		throw new Error('Il bundle macOS non e\' firmato con un certificato con Team ID Apple (R-MI-66).');
	}

	if (requireNotarization) {
		run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
		run('xcrun', ['stapler', 'validate', app]);
	}
	return { version, commit, archs, team, adHoc, notarized: Boolean(requireNotarization) };
}

/**
 * @param {{ dmg: string, version: string, commit: string, requireTeamId?: boolean, requireNotarization?: boolean }} options
 */
export function verifyMacDmg({ dmg, ...expected }) {
	const mountPoint = mkdtempSync(join(tmpdir(), 'omp-studio-dmg-'));
	try {
		run('hdiutil', ['attach', resolve(dmg), '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mountPoint]);
		try {
			return checkApp(join(mountPoint, APP_NAME), expected);
		} finally {
			run('hdiutil', ['detach', mountPoint, '-force']);
		}
	} finally {
		rmdirSync(mountPoint);
	}
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectExecution) {
	try {
		const { values } = parseArgs({
			options: {
				dmg: { type: 'string' },
				version: { type: 'string' },
				commit: { type: 'string' },
				'require-team-id': { type: 'boolean', default: false },
				'require-notarization': { type: 'boolean', default: false }
			}
		});
		if (!values.dmg || !values.version || !values.commit) {
			throw new Error('Servono --dmg, --version e --commit.');
		}
		const result = verifyMacDmg({
			dmg: values.dmg,
			version: values.version,
			commit: values.commit,
			requireTeamId: values['require-team-id'],
			requireNotarization: values['require-notarization']
		});
		console.log(`DMG macOS ${result.version} valido: commit ${result.commit}, ${result.archs.join(' + ')}, Team ID ${result.team ?? 'assente'}.`);
		if (process.env.GITHUB_ACTIONS === 'true') {
			if (result.adHoc) console.log('::warning::DMG macOS con firma ad-hoc: permessi e portachiavi si richiedono a ogni aggiornamento.');
			if (!result.notarized) console.log('::notice::DMG macOS non notarizzato: Gatekeeper avvisa chi lo scarica dal browser.');
		}
		if (process.env.GITHUB_STEP_SUMMARY) {
			appendFileSync(process.env.GITHUB_STEP_SUMMARY, `macOS · commit \`${result.commit}\` · Team ID: \`${result.team ?? 'assente'}\`\n`);
		}
	} catch (error) {
		console.error(process.env.GITHUB_ACTIONS === 'true' ? `::error::${error.message.replace(/\n/g, '%0A')}` : error.message);
		process.exit(1);
	}
}
