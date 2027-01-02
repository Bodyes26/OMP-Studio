/**
 * Regole pure di Dispositivi e Accesso agenti: stati dei computer e dei
 * telefoni, posizioni nella mappa, file del server e permessi del client.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computerStatus, phoneStatus, mapLayout, STALE_AFTER_MS } from '../src/lib/components/settings/devices/deviceStatus.ts';
import { buildServerFiles, maskKeys, normalizeDomain, validDomain } from '../src/lib/components/settings/devices/serverFiles.ts';
import { serverUpdate, stableBehind } from '../src/lib/components/settings/devices/serverUpdate.ts';
import { kindOf, levelOf, setupCommand, toggleScope } from '../src/lib/components/settings/agent-access/agentSetup.ts';
import type { AgentScope } from '../src/lib/agentAccess/protocol.ts';

const now = 2_000_000_000_000;

describe('Stato dei dispositivi', () => {
	const base = { linkEnabled: true, keyMissing: false, relayReachable: true, working: false, now };

	it('collegamento spento o chiave persa: fermo', () => {
		assert.equal(computerStatus({ online: true, compatible: true, lastSeen: null }, { ...base, linkEnabled: false }).code, 'stopped');
		assert.equal(computerStatus({ online: true, compatible: true, lastSeen: null }, { ...base, keyMissing: true }).code, 'stopped');
	});

	it('non in linea distingue il relay che non risponde dalla macchina spenta', () => {
		const offline = { online: false, compatible: true, lastSeen: now - 1000 };
		assert.equal(computerStatus(offline, { ...base, relayReachable: false }).code, 'unreachable');
		assert.equal(computerStatus(offline, base).code, 'offline');
	});

	it('versione incompatibile prima di al lavoro', () => {
		const peer = { online: true, compatible: false, lastSeen: now };
		assert.equal(computerStatus(peer, { ...base, working: true }).code, 'incompatible');
		assert.equal(computerStatus(peer, base).mark, 'warn');
	});

	it('non visto da oltre 30 giorni si segnala', () => {
		const old = now - STALE_AFTER_MS - 1;
		const peer = { online: false, compatible: true, lastSeen: old };
		const status = computerStatus(peer, base);
		assert.equal(status.stale, true);
		assert.equal(status.code, 'offline');
		assert.equal(computerStatus({ ...peer, lastSeen: now - 10 }, base).stale, false);
	});

	it('telefono: acceso ma relay giu e spento', () => {
		assert.equal(phoneStatus(true, { remoteEnabled: true, relayConnected: true }).code, 'online');
		assert.equal(phoneStatus(true, { remoteEnabled: true, relayConnected: false }).code, 'unreachable');
		assert.equal(phoneStatus(false, { remoteEnabled: true, relayConnected: true }).code, 'offline');
		assert.equal(phoneStatus(true, { remoteEnabled: false, relayConnected: true }).code, 'stopped');
	});
});

describe('Disposizione della mappa', () => {
	it('senza dispositivi restano le altezze minime', () => {
		const empty = mapLayout(0, 0);
		assert.equal(empty.height, 132);
		assert.deepEqual(empty.direct, []);
	});

	it('i dispositivi diretti stanno sopra quelli via server e il server e al loro centro', () => {
		const layout = mapLayout(1, 2);
		assert.equal(layout.height, 3 * 58 + 12);
		assert.ok(layout.direct[0] < layout.viaServer[0]);
		assert.equal(layout.serverY, (layout.viaServer[0] + layout.viaServer[1]) / 2);
		assert.equal(layout.meY, layout.height / 2);
	});
});

describe('File del server', () => {
	it('dominio normalizzato e validato', () => {
		assert.equal(normalizeDomain(' https://Casa.Example.com/x '), 'casa.example.com');
		assert.equal(validDomain('casa.example.com'), true);
		assert.equal(validDomain('localhost'), false);
		assert.equal(validDomain('casa..com'), false);
	});

	it('con un proxy proprio non aggiunge Caddy e usa la sua rete', () => {
		const plan = { domain: 'example.com', ownProxy: true, network: 'mia', adminToken: 'a'.repeat(64), irohToken: 'b'.repeat(64) };
		const files = buildServerFiles(plan);
		assert.ok(!('Caddyfile' in files));
		assert.match(files['compose.yaml'], /name: mia/);
		assert.equal(files['.env'], `RELAY_ADMIN_TOKEN=${'a'.repeat(64)}\nRELAY_IROH_RELAY_URL=https://relay.example.com\n`);
	});

	it('senza proxy aggiunge Caddy con i due indirizzi', () => {
		const plan = { domain: 'example.com', ownProxy: false, network: '', adminToken: 'a'.repeat(64), irohToken: 'b'.repeat(64) };
		const files = buildServerFiles(plan);
		assert.match(files.Caddyfile, /studio\.example\.com[\s\S]*studio-relay:8787/);
		assert.match(files.Caddyfile, /relay\.example\.com[\s\S]*iroh-relay:3340/);
		assert.match(files['compose.yaml'], /caddy:2/);
	});

	it('le chiavi si nascondono nell anteprima', () => {
		const masked = maskKeys('RELAY_ADMIN_TOKEN=' + 'a'.repeat(64));
		assert.ok(!masked.includes('a'.repeat(64)));
		assert.match(masked, /•/);
	});
});

describe('Aggiornamento del server (R-MI-104)', () => {
	it('un server stabile indietro indica la stabile da raggiungere', () => {
		assert.deepEqual(serverUpdate('1.12.0', '2.0.1'), { from: '1.12.0', to: '2.0.1' });
		assert.equal(serverUpdate('2.0.1', '2.0.1'), null);
		assert.equal(serverUpdate('2.1.0', '2.0.1'), null, 'server piu nuovo di Studio');
	});

	it('con Studio Nightly un server stabile si confronta con l ultima stabile', () => {
		assert.equal(stableBehind('2.0.1-nightly.5'), '2.0.0');
		assert.equal(stableBehind('2.1.0-nightly.3'), '2.0.0', 'schema precedente');
		assert.equal(serverUpdate('2.0.0', '2.0.1-nightly.5'), null);
		assert.deepEqual(serverUpdate('1.12.0', '2.0.1-nightly.5'), { from: '1.12.0', to: '2.0.0' });
	});

	it('un server Nightly si segnala solo se la sua base e superata', () => {
		const old = '1.12.1-nightly.1787753960479';
		assert.deepEqual(serverUpdate(old, '2.0.1-nightly.5'), { from: old, to: null });
		assert.equal(serverUpdate('2.0.1-nightly.1798000000000', '2.0.1-nightly.5'), null);
		assert.equal(serverUpdate('2.0.1-nightly.1798000000000', '2.0.0'), null);
	});

	it('versioni assenti o illeggibili non avvisano', () => {
		assert.equal(serverUpdate(null, '2.0.1'), null);
		assert.equal(serverUpdate('2.0.0', null), null);
		assert.equal(serverUpdate('dev', '2.0.1'), null);
	});
});

describe('Permessi dell agente', () => {
	it('il livello corrisponde solo a quei permessi esatti', () => {
		assert.equal(levelOf(['read']), 'read');
		assert.equal(levelOf(['read', 'queue', 'start', 'answer', 'present']), 'work');
		assert.equal(levelOf(['read', 'manage']), null);
	});

	it('condurre richiede leggere, e togliere lettura toglie condurre', () => {
		assert.deepEqual(toggleScope([], 'answer', true).sort(), ['answer', 'read']);
		assert.deepEqual(toggleScope(['read', 'answer', 'queue'], 'read', false), ['queue']);
	});

	it('il tipo si riconosce dal nome', () => {
		assert.equal(kindOf('Hermes'), 'hermes');
		assert.equal(kindOf('Claude Code 2'), 'claude');
		assert.equal(kindOf('Codex'), 'codex');
		assert.equal(kindOf('Assistente di casa'), 'other');
	});

	it('Hermes, Claude Code e Codex hanno il loro comando; un altro agente il JSON', () => {
		const adapter = '/dati/studio-mcp.mjs';
		const credential = '/dati/c-1.json';
		assert.match(setupCommand('hermes', adapter, credential), /^hermes mcp add omp-studio --command node/);
		assert.match(setupCommand('claude', adapter, credential), /^claude mcp add omp-studio --scope user/);
		assert.match(setupCommand('codex', adapter, credential), /^codex mcp add omp-studio/);
		const config = JSON.parse(setupCommand('other', adapter, credential)) as { mcpServers: Record<string, unknown> };
		assert.ok('omp-studio' in config.mcpServers);
		assert.deepEqual([...toggleScope(['read'], 'queue', true)].sort() as AgentScope[], ['queue', 'read']);
	});
});
