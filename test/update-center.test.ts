/**
 * AGG-015: aprendo la finestra degli aggiornamenti si controlla prima questa
 * macchina, e nessun'altra viene riportata a una versione inferiore.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setImmediate as nextTurn } from 'node:timers/promises';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { command: string; args: Record<string, unknown>; machine?: string };
let calls: Call[] = [];
/** Ultima versione pubblicata per chi controlla da questa macchina. */
let published = '';

function updateInfo(current: string, latest: string) {
	return {
		current_version: current, latest_version: latest, tag_name: 'nightly', release_name: latest, release_notes: '',
		published_at: null, html_url: '', has_update: current !== latest, release_channel: 'nightly',
		ahead_of_channel: false, source_ref: null,
		asset: { name: 'studio.exe', size: 1, download_url: 'https://github.com/x', sha256: 'a'.repeat(64) }
	};
}

function respond(call: Call): unknown {
	calls.push(call);
	if (call.command === 'plugin:store|load') return 1;
	if (call.command === 'plugin:store|get') return [null, false];
	if (call.command === 'check_studio_update') return updateInfo('2.0.2', call.machine ? String(call.args.preferredVersion) : published);
	return null;
}

const win = {
	addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
	setTimeout, clearTimeout, setInterval, clearInterval,
	localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	location: { href: 'http://localhost/' },
	document: { documentElement: { classList: { add() {}, remove() {} }, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string, args: Record<string, unknown> = {}) => command === 'link_invoke'
			? respond({ command: args.command as string, args: args.args as Record<string, unknown>, machine: args.machine as string })
			: respond({ command, args })
	}
};
Object.assign(globalThis, { window: win, localStorage: win.localStorage, document: win.document, matchMedia: win.matchMedia });

// Import dinamici: il loader dei moduli Svelte e la finestra finta vengono prima.
const { updateCenter } = await import('../src/lib/stores/updateCenter.svelte.ts');
const { studioUpdaterStore } = await import('../src/lib/stores/studioUpdater.svelte.ts');
const { linkStore } = await import('../src/lib/backend/link.svelte.ts');
const { updateLinkedMachines } = await import('../src/lib/backend/ipc.ts');

async function settled(done: () => boolean) {
	for (let step = 0; step < 100 && !done(); step++) await nextTurn();
	assert.ok(done(), 'lo stato atteso non e\' arrivato');
}

function connectMac(version: string) {
	const mac = { id: 'mac', name: 'Mac', online: true, compatible: false, version };
	linkStore.status = { ...linkStore.status, machineId: 'pc', peers: [mac] } as never;
	updateLinkedMachines([mac] as never);
}

const toMac = () => calls.filter((call) => call.machine === 'mac' && /studio_update/.test(call.command));

beforeEach(() => {
	calls = [];
	studioUpdaterStore.currentVersion = '2.0.2';
	studioUpdaterStore.updateInfo = null;
	studioUpdaterStore.hasUpdate = false;
	studioUpdaterStore.isDownloading = false;
	studioUpdaterStore.operationId = null;
});

describe('Finestra degli aggiornamenti con un\'altra macchina (AGG-015)', () => {
	it('con il Mac piu\' avanti aggiorna solo questa macchina', async () => {
		connectMac('2.0.3-nightly.3');
		published = '2.0.3-nightly.3';
		assert.equal(updateCenter.peersBehind, false, 'il Mac e\' avanti anche se la base e\' incompatibile');

		updateCenter.show();
		assert.equal(updateCenter.phase, 'checking', 'prima del controllo non c\'e\' nulla da premere');
		await settled(() => !updateCenter.checking);
		assert.equal(updateCenter.studioChange?.to, '2.0.3-nightly.3');

		updateCenter.updateAll();
		await settled(() => calls.some((call) => call.command === 'start_studio_update_download'));
		assert.deepEqual(toMac(), []);
	});

	it('con il Mac indietro controlla prima qui e poi gli manda la versione nuova', async () => {
		connectMac('2.0.1');
		published = '2.0.3-nightly.3';
		updateCenter.show();
		assert.equal(updateCenter.phase, 'checking');
		await settled(() => !updateCenter.checking);

		updateCenter.updateAll();
		await settled(() => toMac().length > 0);
		assert.equal(toMac()[0].args.preferredVersion, '2.0.3-nightly.3');
	});
});
