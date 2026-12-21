import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { alternative, assess, hints, safeReport, type Workstation } from '../src/lib/agent/workstation.ts';

const mac: Workstation = {
	machine: { id: 'local', absoluteId: 'desk', online: true, name: 'Private Mac' },
	environment: { os: 'macos', studio: '1.11.0', tools: [{ name: 'git', found: true, version: '2.45.0', path: '/Users/private/git' }] }
};
const pc: Workstation = {
	machine: { id: 'pc', name: 'Windows', online: true },
	environment: { os: 'windows', studio: '1.11.0', tools: [{ name: 'msbuild', found: true, version: '17.4.0' }] }
};

describe('R-MI-99 · compatibilità su richiesta', () => {
	it('non propone una macchina offline né sostituisce una scelta compatibile', () => {
		const offline = { ...pc, machine: { ...pc.machine, online: false } };
		assert.equal(alternative([mac, offline], 'desk', 'windows', ['msbuild']), undefined);
		assert.equal(assess(offline, 'windows', ['msbuild']), 'offline');
		assert.equal(alternative([mac, pc], 'desk', 'windows', ['msbuild']), pc.machine);
		assert.equal(alternative([mac, pc], 'pc', '', []), undefined);
	});
	it('distingue strumento assente, versione ignota e sistema diverso', () => {
		assert.equal(assess(mac, 'windows', []), 'system');
		assert.equal(assess(mac, '', ['cargo']), 'unknown');
		assert.equal(assess({ ...mac, environment: { ...mac.environment!, tools: [{ name: 'cargo', found: false, version: null }] } }, '', ['cargo']), 'missing');
		assert.deepEqual(hints('Build Windows con MSBuild'), { os: 'windows', required: ['msbuild'] });
		assert.equal(hints('macOS e Windows').os, '');
	});
	it('il rapporto copiabile esclude nomi, percorsi, variabili e testo delle sonde', () => {
		const other: Workstation = { ...pc, environment: { ...pc.environment!, studio: 'TOKEN=secret', tools: [{ name: 'git', found: true, version: '/private/bin/2.1' }] } };
		const text = safeReport([mac, other], 'AppleWebKit/605.1.15 Chrome/125.0.0.1 private');
		assert.doesNotMatch(text, /private|Users|TOKEN|secret/i);
		assert.match(text, /Chrome\/125.0.0.1/);
		assert.match(text, /git: 2.45.0/);
	});
});
