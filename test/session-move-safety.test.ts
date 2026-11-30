/**
 * R-MI-62 / R-MI-28: spostare una chat non deve lasciare il lavoro nel posto
 * sbagliato.
 *
 * Due difetti veri:
 * - l'export del transcript veniva tentato DOPO aver trasferito le modifiche
 *   non committate; un transcript oltre i 12 MB (chat con immagini) falliva e
 *   il lavoro restava sull'altra macchina, la chat no, senza avviso ne'
 *   «Annulla»;
 * - «Annulla» sull'avviso «Portate N modifiche» non guardava se la
 *   destinazione stava lavorando: entro i 30 s l'agente poteva aver scritto
 *   li', e le sue modifiche fresche tornavano indietro mentre girava.
 *
 * Il backend e' finto ma parla il contratto vero (nomi dei comandi e forma
 * dei payload); i progetti sono quelli dello store, cosi' la decisione e il
 * flusso usano le stesse funzioni della finestra.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { command: string; args: Record<string, unknown>; machine?: string };
let calls: Call[] = [];
/** Cosa risponde il backend, comando per comando. */
let backend: (call: Call) => unknown = () => null;
/** Trascrizione delle finestre di dialogo mostrate all'utente. */
let dialogs: Array<{ message: string; title?: string; kind?: string }> = [];

const memory = new Map<string, string>();
const win: Record<string, unknown> = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent: () => true,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	localStorage: {
		getItem: (key: string) => memory.get(key) ?? null,
		setItem: (key: string, value: string) => void memory.set(key, value),
		removeItem: (key: string) => void memory.delete(key)
	},
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
	location: { href: 'http://localhost/' },
	document: { documentElement: { classList: { add() {}, remove() {} }, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null },
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string, args: Record<string, unknown>, options?: { headers?: Record<string, string> }) => {
			const call: Call = { command, args: args ?? {}, machine: options?.headers?.['x-studio-machine'] };
			calls.push(call);
			// Il plugin del dialog: la conferma dice sempre si, gli avvisi si annotano.
			if (command === 'plugin:dialog|message') {
				const buttons = (args?.buttons ?? {}) as {
					OkCancelCustom?: [string, string];
					OkCustom?: string;
					YesNo?: string;
				};
				dialogs.push({ message: String(args?.message ?? ''), title: args?.title as string | undefined, kind: args?.kind as string | undefined });
				// La conferma dello spostamento e la domanda: si risponde sempre
				// col pulsante principale; gli avvisi hanno un solo «Ok».
				if (buttons.OkCancelCustom) return buttons.OkCancelCustom[0];
				if (buttons.OkCustom) return buttons.OkCustom;
				return 'Ok';
			}
			// Il plugin dello store parla per coppie `[valore, esiste]`; gli
			// store dei task si caricano da soli all'import.
			if (command === 'plugin:store|load') return 1;
			if (command === 'plugin:store|get') return [null, false];
			if (command === 'plugin:store|set' || command === 'plugin:store|save') return null;
			if (command === 'plugin:path|resolve_directory') return '/tmp';
			return backend(call);
		}
	}
};
Object.assign(globalThis, { window: win, localStorage: win.localStorage, document: win.document, matchMedia: win.matchMedia });

const { projectStore } = await import('../src/lib/stores/projects.svelte.ts');
const { laneStore } = await import('../src/lib/stores/lanes.svelte.ts');
const { sessionRegistry } = await import('../src/lib/agent/sessionRegistry.ts');
const { continueSessionOn, machineSwitchNotice, undoMovedChanges } = await import(
	'../src/lib/agent/sessionMove.ts'
);
const { createMainLane, canonicalProjectPath, projectId } = await import('../src/lib/types/lanes.ts');

const SOURCE_PATH = '/Users/me/dev/app';
const DEST_PATH = '/Users/me/dev/app-2';
const HEAD = 'a'.repeat(40);

function project(id: string, machineId: string | undefined, path: string, laneId = 'main') {
	const pid = projectId(id);
	// Percorsi POSIX anche su Windows: senza `false` la normalizzazione della
	// piattaforma li riscrive con `\` e non combaciano piu' con `session.cwd`.
	const canonical = canonicalProjectPath(path, false);
	const lane = { ...createMainLane(pid, canonical, 'gui'), laneId: laneId as never };
	return {
		id: pid,
		machineId,
		name: id,
		label: null,
		canonicalProjectPath: canonical,
		hue: 200,
		colorMode: 'auto' as const,
		lane,
		layout: { left: 260, center: 0.6, leftSection: 'files' as const, editorOpen: false },
		lastOpened: 0,
		autoDispatch: false,
		taskDefaults: null,
		worktreeResumeChat: true,
		external: false
	};
}

/** La sessione come la vede `perform`: solo i campi che il flusso legge. */
function session() {
	return {
		sessionId: 'session-1',
		client: { id: 7 },
		cwd: SOURCE_PATH,
		model: null,
		machineId: 'local',
		projectKey: 'source',
		sessionKey: 'lane:source:main',
		isStreaming: false,
		pendingUi: null,
		agentState: 'idle',
		settle: { running: false, settled: true },
		entries: [{ id: 1, kind: 'user', content: 'prepara il modulo' }],
		hostProjectId: 'source'
	} as never;
}

/** Il catalogo dei comandi del backend finto. */
function standardBackend(overrides: Record<string, (call: Call) => unknown> = {}) {
	return (call: Call): unknown => {
		const custom = overrides[call.command];
		if (custom) return custom(call);
		switch (call.command) {
			case 'get_model_config':
				return { modelRoles: { default: 'prov/model' }, cycleOrder: [], disabledProviders: [], fallbackChains: {} };
			case 'get_models_catalog':
				return [];
			case 'copy_sync':
				return {
					machine: 'local',
					branches: [{ name: 'main', local: HEAD, peer: HEAD, ahead: 0, behind: 0, state: 'equal', reason: null }]
				};
			case 'git_last_commit':
				return { hash: HEAD };
			case 'copy_wip_estimate':
				return { files: 1 };
			case 'copy_wip_snapshot':
				return { id: 'wip-1', commit: HEAD, base: HEAD, branch: 'main', files: 1 };
			case 'copy_wip_receive':
			case 'copy_wip_finish':
				return null;
			case 'git_upstream_status':
				return { isGit: true, branch: 'main', upstream: null, ahead: 0, behind: 0, incomingCommits: [], outgoingCommits: [], hasUncommitted: false };
			default:
				return null;
		}
	};
}

beforeEach(() => {
	calls = [];
	dialogs = [];
	backend = standardBackend();
	sessionRegistry.getAllSessions().forEach((entry) => sessionRegistry.removeLaneSession(entry.projectKey, entry.laneId ?? 'main'));
	laneStore.lanes = [];
	projectStore.projects = [project('source', undefined, SOURCE_PATH), project('dest', undefined, DEST_PATH)];
});

const commands = () => calls.map((call) => call.command);

describe('Spostamento chat: il lavoro non resta indietro (R-MI-62)', () => {
	it('un export che fallisce la prevalidatione non tocca le modifiche', async () => {
		backend = standardBackend({
			// La prevalidatione fallisce come per un transcript oltre i 12 MB.
			session_move_export: (call) => {
				if (call.args.checkOnly === true) {
					throw new Error('Session transcript is outside its folder or too large to transfer');
				}
				return '{"type":"session"}';
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const result = await continueSessionOn(source, dest, session(), async () => {});

		assert.equal(result, 'blocked');
		assert.ok(
			!commands().includes('copy_wip_snapshot'),
			`nessuna istantanea prima della prevalidatione: ${commands().join(', ')}`
		);
		assert.ok(
			!commands().includes('copy_wip_finish'),
			'la partenza non deve essere ripulita'
		);
		assert.match(dialogs.map((entry) => entry.message).join('\n'), /too large/);
	});

	it('se l export vero fallisce dopo il trasporto, le modifiche tornano indietro', async () => {
		let exports = 0;
		backend = standardBackend({
			session_move_export: (call) => {
				if (call.args.checkOnly === true || call.args.clearMarker === true) return '';
				exports++;
				throw new Error('session transcript disappeared');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const result = await continueSessionOn(source, dest, session(), async () => {});

		assert.equal(result, 'blocked');
		assert.equal(exports, 1, 'la prevalidatione e l export vero sono due chiamate');
		// Il trasporto e' avvenuto: istantanea alla partenza, pulizia, e poi il
		// ritorno con lo stesso procedimento al contrario.
		const destinations = calls
			.filter((call) => call.command === 'copy_wip_snapshot')
			.map((call) => call.args.projectPath);
		assert.deepEqual(destinations, [SOURCE_PATH, DEST_PATH], 'la seconda istantanea e quella del ritorno');
		const finishes = calls.filter((call) => call.command === 'copy_wip_finish').map((call) => call.args.projectPath);
		assert.deepEqual(finishes, [SOURCE_PATH, DEST_PATH], 'la destinazione viene ripulita dal ritorno');
		// Il marker «di sola lettura» scritto dall'export viene tolto: la chat
		// resta qui e deve poter ripartire.
		const clears = calls.filter(
			(call) => call.command === 'session_move_export' && call.args.clearMarker === true
		);
		assert.equal(clears.length, 1, 'lo spostamento fallito non lascia la chat congelata');
		const text = dialogs.map((entry) => entry.message).join('\n');
		assert.match(text, /came back to/, `l utente deve sapere che le modifiche sono tornate: ${text}`);
	});

	it('se il ritorno non riesce dice dove sono rimaste le modifiche', async () => {
		backend = standardBackend({
			session_move_export: (call) => {
				if (call.args.checkOnly === true || call.args.clearMarker === true) return '';
				throw new Error('session transcript disappeared');
			},
			// Il secondo snapshot (quello del ritorno) fallisce.
			copy_wip_snapshot: (call) => {
				if (call.args.projectPath === DEST_PATH) throw new Error('collegamento caduto');
				return { id: 'wip-1', commit: HEAD, base: HEAD, branch: 'main', files: 1 };
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const result = await continueSessionOn(source, dest, session(), async () => {});

		assert.equal(result, 'blocked');
		const text = dialogs.map((entry) => entry.message).join('\n');
		assert.match(text, /stayed on/, `si dice dove sono finite: ${text}`);
	});

	it('il percorso felice sposta la chat e mostra l avviso con l annulla', async () => {
		backend = standardBackend({ session_move_export: () => '{"type":"session"}' });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumed = 0;

		const result = await continueSessionOn(source, dest, session(), async () => {
			resumed++;
		});

		assert.equal(result, 'moved');
		assert.equal(resumed, 1);
		assert.ok(commands().includes('session_move_import'));
		// La prevalidatione precede l'istantanea: e' l'ordine che protegge il lavoro.
		const preflight = calls.findIndex((call) => call.command === 'session_move_export');
		const snapshot = calls.findIndex((call) => call.command === 'copy_wip_snapshot');
		assert.ok(preflight >= 0 && snapshot > preflight, 'la verifica viene prima del trasporto');
		const notice = machineSwitchNotice('lane:dest:main');
		assert.ok(notice, 'l avviso vive sulla corsia di arrivo');
		assert.equal(notice?.kind, 'moved');
		assert.equal(notice?.count, 1);
	});
});

describe('Annulla dello spostamento: la destinazione conta (R-MI-28)', () => {
	async function movedNoticeId(): Promise<number> {
		backend = standardBackend({ session_move_export: () => '{"type":"session"}' });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		await continueSessionOn(source, dest, session(), async () => {});
		const notice = machineSwitchNotice('lane:dest:main');
		assert.ok(notice, 'serve un avviso da annullare');
		return notice!.id;
	}

	it('con un agente al lavoro sulla destinazione l annulla e rifiutato', async () => {
		const id = await movedNoticeId();
		// Sulla destinazione l'agente ha ripreso a scrivere: la sessione vive
		// li' e la sua cartella e' occupata.
		sessionRegistry.setLaneSession('dest', 'main', {
			cwd: DEST_PATH, projectKey: 'dest', sessionKey: 'lane:dest:main', laneId: 'main',
			agentState: 'working', pendingUi: null, isStreaming: false, isCompacting: false,
			settle: { running: false }, awaitingRun: false, loop: null, loopActive: false,
			backgroundPending: false, sessionId: 'session-2'
		} as never);
		calls = [];

		await undoMovedChanges('lane:dest:main', id);

		assert.ok(!commands().includes('copy_wip_snapshot'), `nessun trasporto: ${commands().join(', ')}`);
		const text = dialogs.map((entry) => entry.message).join('\n');
		assert.match(text, /agent at work/, `il motivo si dice: ${text}`);
		assert.equal(
			machineSwitchNotice('lane:dest:main')?.kind,
			'moved',
			"l'avviso resta: a destinazione libera l'annulla si puo' ritentare"
		);
	});

	it('con la destinazione libera le modifiche tornano', async () => {
		const id = await movedNoticeId();
		calls = [];

		await undoMovedChanges('lane:dest:main', id);

		const snapshots = calls.filter((call) => call.command === 'copy_wip_snapshot').map((call) => call.args.projectPath);
		assert.deepEqual(snapshots, [DEST_PATH], 'il trasporto parte dalla destinazione');
		assert.equal(machineSwitchNotice('lane:dest:main')?.kind, 'moved-back');
	});
});
