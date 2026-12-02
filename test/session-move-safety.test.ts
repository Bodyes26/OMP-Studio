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
import type { MoveDecisionRequest } from '../src/lib/agent/sessionMove.ts';

register('./session-svelte-loader.mjs', import.meta.url);

type Call = { command: string; args: Record<string, unknown>; machine?: string };
let calls: Call[] = [];
/** Cosa risponde il backend, comando per comando. */
let backend: (call: Call) => unknown = () => null;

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
const {
	answerMoveDecision,
	cancelMachineSwitch,
	cancelMoveDecision,
	continueSessionOn,
	dismissMoveOutcome,
	machineSwitchNotice,
	moveDecisionFor,
	moveOutcomesFor,
	saveFilesAndContinue,
	undoMovedChanges
} = await import('../src/lib/agent/sessionMove.ts');
const { modelSettingsStore } = await import('../src/lib/stores/modelSettings.svelte.ts');
const { registerEditorDirty, registerEditorSaveAll } = await import('../src/lib/editor/editorActivity.svelte.ts');
const { BackendRouteError } = await import('../src/lib/backend/ipc.ts');
const { snapshotChanges } = await import('../src/lib/stores/copyMove.ts');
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
			case 'session_move_manifest':
				// Comando locale della partenza (S3): origine e identita' del trasferimento.
				return { originPath: SOURCE_PATH, transferId: 'transfer-1' };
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

/** Risposta dell'export: il transcript, com'e' per un peer con Studio precedente. */
function exported(transcript = '{"type":"session"}') {
	return transcript;
}

beforeEach(() => {
	calls = [];
	backend = standardBackend();
	// Ogni test decide i ruoli modello col proprio backend: senza questo la
	// prima lettura resterebbe in cache per tutti gli altri.
	modelSettingsStore.config = null;
	modelSettingsStore.catalog = [];
	sessionRegistry.getAllSessions().forEach((entry) => sessionRegistry.removeLaneSession(entry.projectKey, entry.laneId ?? 'main'));
	laneStore.lanes = [];
	projectStore.projects = [project('source', undefined, SOURCE_PATH), project('dest', undefined, DEST_PATH)];
	// Scheda, avvisi ed esiti vivono fuori dalle rune e sopravvivono ai test.
	for (const key of ['lane:source:main', 'lane:dest:main']) {
		cancelMachineSwitch(key);
		for (const row of moveOutcomesFor(key)) dismissMoveOutcome(key, row.id);
	}
});

const commands = () => calls.map((call) => call.command);

/** La chat ha una scheda decisione aperta: e' quella che sostituisce le finestre. */
async function waitDecision(sessionKey = 'lane:source:main'): Promise<MoveDecisionRequest> {
	for (let step = 0; step < 50; step++) {
		const request = moveDecisionFor(sessionKey);
		if (request) return request;
		await flush();
	}
	throw new Error('la scheda decisione non e comparsa');
}

/**
 * Avvia lo spostamento e risponde «Continua» sulla scheda, come farebbe
 * l'utente: il flusso non apre finestre e non decide da solo.
 */
async function startMove(
	from: unknown,
	to: unknown,
	active: unknown,
	resume: () => Promise<void>
) {
	const running = continueSessionOn(from as never, to as never, active as never, resume);
	const request = await waitDecision();
	answerMoveDecision(request.id, { kind: 'continue', model: request.model?.fallback ?? null });
	return { running, request };
}

/** Testo degli esiti di una chat: quello che l'utente legge. */
function outcomeText(sessionKey = 'lane:source:main'): string {
	return moveOutcomesFor(sessionKey).map((outcome) => `${outcome.title} ${outcome.body ?? ''}`).join('\n');
}

describe('Spostamento chat: il lavoro non resta indietro (R-MI-62)', () => {
	it('un export che fallisce la prevalidatione non tocca le modifiche', async () => {
		backend = standardBackend({
			// La prevalidatione fallisce come per un transcript oltre i 12 MB.
			session_move_export: (call) => {
				if (call.args.checkOnly === true) {
					throw new Error('Session transcript is outside its folder or too large to transfer');
				}
				return exported();
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running, request } = await startMove(source, dest, session(), async () => {});
		const result = await running;

		assert.equal(result, 'blocked');
		assert.equal(request.files, 1, 'la scheda dice quanti file viaggiano');
		assert.ok(
			!commands().includes('copy_wip_snapshot'),
			`nessuna istantanea prima della prevalidatione: ${commands().join(', ')}`
		);
		assert.ok(
			!commands().includes('copy_wip_finish'),
			'la partenza non deve essere ripulita'
		);
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-failed');
		assert.match(outcomeText(), /too large/, 'l esito dice perche, senza finestre');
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

		const { running } = await startMove(source, dest, session(), async () => {});
		const result = await running;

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
		const text = outcomeText();
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-rolled-back');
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

		const { running } = await startMove(source, dest, session(), async () => {});
		const result = await running;

		assert.equal(result, 'blocked');
		const text = outcomeText();
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-stranded');
		assert.match(text, /stayed on/, `si dice dove sono finite: ${text}`);
	});

	it('il percorso felice sposta la chat e mostra l avviso con l annulla', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumed = 0;

		const { running } = await startMove(source, dest, session(), async () => {
			resumed++;
		});
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(resumed, 1);
		assert.equal(moveDecisionFor('lane:source:main'), null, 'la scheda si chiude a spostamento fatto');
		assert.deepEqual(moveOutcomesFor('lane:source:main'), [], 'nessun esito da sistemare');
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
		backend = standardBackend({ session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const { running } = await startMove(source, dest, session(), async () => {});
		assert.equal(await running, 'moved');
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
		const text = outcomeText('lane:dest:main');
		assert.equal(moveOutcomesFor('lane:dest:main')[0]?.key, 'undo-busy');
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

/** La corsia di arrivo che il flusso trova già aperta (nessun worktree da creare). */
function laneRecord(ownerId: string, id: string, branch: string, path: string) {
	return {
		projectId: ownerId, laneId: id, title: 'corsia', workspacePath: path,
		branch, baseCommit: HEAD, headCommit: HEAD, targetBranch: null, createdAt: 0,
		status: 'active', origin: 'local', sessionId: null, openFiles: [], activeFile: null,
		surface: 'gui', kind: 'git', recoveryState: 'none', archiveReason: null,
		archivedAt: null, recoveredAt: null, closedAt: null
	} as never;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Chat fra copie pulite (S11-S1)', () => {
	it('una chat non vuota passa senza istantanea WIP e senza ripulire la partenza', async () => {
		backend = standardBackend({
			// Il contratto nuovo: worktree pulito = JSON null, non un errore.
			copy_wip_snapshot: () => null,
			session_move_export: () => exported()
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumed = 0;

		const { running } = await startMove(source, dest, session(), async () => {
			resumed++;
		});
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(resumed, 1, 'la chat arriva lo stesso');
		assert.ok(!commands().includes('copy_wip_receive'), 'niente da ricevere');
		assert.ok(!commands().includes('copy_wip_finish'), 'la partenza era già pulita');
		assert.deepEqual(
			moveOutcomesFor('lane:source:main').filter((outcome) => outcome.tone !== 'info'),
			[],
			'nessun errore: «nessuna modifica» non è un guasto'
		);
	});

	it('la stessa chat pulita si sposta da una corsia', async () => {
		const LANE_PATH = '/Users/me/dev/app-lane';
		backend = standardBackend({
			copy_wip_snapshot: () => null,
			copy_receive_lane_branch: () => 'omp/continued-1',
			session_move_export: () => exported()
		});
		const dest = projectStore.projects[1];
		laneStore.lanes = [laneRecord(String(dest.id), 'lane-9', 'omp/continued-1', LANE_PATH)];
		const source = projectStore.projects[0];
		const laneSource = {
			...source,
			lane: { ...source.lane, laneId: 'lane-1' as never, branch: 'omp/feature', workspacePath: SOURCE_PATH }
		};
		projectStore.projects = [laneSource, dest] as never;
		let resumed = 0;

		const { running } = await startMove(laneSource, dest, session(), async () => {
			resumed++;
		});
		const result = await running;

		assert.equal(result, 'moved', outcomeText());
		assert.equal(resumed, 1);
		assert.ok(!commands().includes('copy_wip_finish'), 'la partenza della corsia era pulita');
	});

	it('un cambio di base non viene scambiato per «pulito»', async () => {
		// L'istantanea è di un altro commit: applicarla su questo albero
		// sarebbe sbagliato. Deve fermarsi, non sparire come «niente da portare».
		backend = standardBackend({
			copy_wip_snapshot: () => ({ id: 'wip-1', commit: HEAD, base: 'b'.repeat(40), branch: 'main', files: 0 })
		});
		await assert.rejects(
			snapshotChanges({ fromPath: SOURCE_PATH }, HEAD),
			/copy_wip_base/,
			'un cambio di base è un errore vero'
		);
	});
});

describe('Andata, ritorno e nuovo tentativo (S11-S2)', () => {
	it('un errore di trasporto ritenta con lo stesso transcript', async () => {
		let attempts = 0;
		const transcripts: string[] = [];
		backend = standardBackend({
			session_move_export: () => exported(),
			session_move_import: (call) => {
				attempts++;
				transcripts.push(String(call.args.transcript));
				if (attempts === 1) throw new Error('connection lost');
				return { reused: false, version: 'v1' };
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(attempts, 2, 'il tentativo si ripete');
		assert.equal(new Set(transcripts).size, 1, 'sempre la stessa versione, mai un transcript riletto');
	});

	it('un esito incerto lascia la partenza protetta e le modifiche dove sono', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		let imports = 0;
		backend = standardBackend({
			session_move_export: () => exported(),
			session_move_import: () => {
				imports++;
				throw new Error('connection lost');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const { running } = await startMove(source, dest, session(), async () => {
			throw new Error('non deve riaprire');
		});
		for (let step = 0; step < 8; step++) {
			await flush();
			t.mock.timers.tick(5_000);
		}
		const result = await running;

		assert.equal(result, 'blocked');
		assert.equal(imports, 3, 'i tentativi si esauriscono con lo stesso payload');
		assert.ok(
			!calls.some((call) => call.command === 'session_move_export' && call.args.clearMarker === true),
			'la partenza resta protetta: non si sa se la destinazione ha scritto'
		);
		assert.ok(
			!calls.some((call) => call.command === 'copy_wip_snapshot' && call.args.projectPath === DEST_PATH),
			'le modifiche non tornano indietro'
		);
		const text = outcomeText();
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-readonly');
		assert.match(text, /read-only here/, `si dice che prosegue sull'altra macchina: ${text}`);
		assert.ok(!text.includes('session-move-refused'), 'nessun marker interno a schermo');
	});

	it('un rifiuto certo riporta indietro chat e modifiche, una volta sola', async () => {
		let imports = 0;
		backend = standardBackend({
			session_move_export: () => exported(),
			session_move_import: () => {
				imports++;
				throw new Error('session-move-refused:The destination already has a different version of this session');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		const result = await running;

		assert.equal(result, 'blocked');
		assert.equal(imports, 1, 'un rifiuto certo non si ritenta');
		assert.equal(
			calls.filter((call) => call.command === 'session_move_export' && call.args.clearMarker === true).length,
			1,
			'la chat torna scrivibile qui'
		);
		const snapshots = calls
			.filter((call) => call.command === 'copy_wip_snapshot')
			.map((call) => call.args.projectPath);
		assert.deepEqual(snapshots, [SOURCE_PATH, DEST_PATH], 'le modifiche tornano alla partenza');
		const text = outcomeText();
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-rolled-back');
		assert.match(text, /different version/);
		assert.ok(!text.includes('session-move-refused'), 'il marker interno non arriva all utente');
	});

	it('se la riapertura fallisce la chat resta all arrivo e non torna indietro', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {
			throw new Error('reopen failed');
		});
		const result = await running;

		assert.equal(result, 'blocked');
		assert.ok(
			!calls.some((call) => call.command === 'session_move_export' && call.args.clearMarker === true),
			'la partenza resta protetta: la storia è arrivata'
		);
		assert.ok(
			!calls.some((call) => call.command === 'copy_wip_snapshot' && call.args.projectPath === DEST_PATH),
			'le modifiche non tornano indietro'
		);
		// La riga vive nella chat di arrivo: e' li' che la sessione non riparte.
		assert.equal(moveOutcomesFor('lane:dest:main')[0]?.key, 'move-resume-failed');
		assert.match(outcomeText('lane:dest:main'), /reopen the session/);
	});
});

describe('«Annulla» della prenotazione (S11-S3)', () => {
	it('resta oltre i 30 secondi e annullarla ferma davvero lo spostamento', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		// Un job in background tiene il turno aperto: lo spostamento si prenota.
		const active = { ...session(), settle: { running: true, settled: false } } as never;
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const result = await continueSessionOn(source, dest, active, async () => {});
		assert.equal(result, 'deferred');
		assert.equal(machineSwitchNotice('lane:source:main')?.kind, 'deferred');
		// La scheda mostra l'attesa al posto del composer, col motivo e il timer.
		const waitingCard = moveDecisionFor('lane:source:main');
		assert.equal(waitingCard?.block?.reason, 'agent', 'la scheda dice che l agente sta lavorando');
		assert.ok(waitingCard?.waitingSince, 'l attesa ha un inizio da mostrare');
		assert.equal(waitingCard?.phase, 'ask');

		t.mock.timers.tick(31_000);
		await flush();
		assert.equal(
			machineSwitchNotice('lane:source:main')?.kind,
			'deferred',
			'la prenotazione non scade con l avviso informativo: «Annulla» resta'
		);

		cancelMachineSwitch('lane:source:main');
		assert.equal(machineSwitchNotice('lane:source:main'), null, 'annullato: il comando sparisce');
		assert.equal(moveDecisionFor('lane:source:main'), null, 'e la scheda dell attesa si chiude');

		calls = [];
		(active as unknown as { settle: { running: boolean; settled: boolean } }).settle = { running: false, settled: true };
		for (let step = 0; step < 4; step++) {
			t.mock.timers.tick(1_000);
			await flush();
		}
		assert.ok(!commands().includes('session_move_export'), 'nessun trasferimento dopo l annullamento');
	});
});

describe('Destinazione gia avanti (T11-S1)', () => {
	it('un riuso dell import non sblocca la partenza e dichiara origine e trasferimento', async () => {
		backend = standardBackend({
			session_move_export: () => exported(),
			// La destinazione ha gia' questa storia con altri turni: il backend
			// risponde «riuso», mai un rifiuto (S1/F1).
			session_move_import: () => ({ reused: true, version: 'v2' })
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumed = 0;

		const { running } = await startMove(source, dest, session(), async () => {
			resumed++;
		});
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(resumed, 1, 'la chat e gia li: si riapre quella');
		assert.ok(
			!calls.some((call) => call.command === 'session_move_export' && call.args.clearMarker === true),
			'la partenza resta congelata: la destinazione e gia lo scrittore'
		);
		assert.ok(
			!calls.some((call) => call.command === 'copy_wip_snapshot' && call.args.projectPath === DEST_PATH),
			'le modifiche non tornano indietro'
		);
		const imported = calls.find((call) => call.command === 'session_move_import');
		assert.equal(imported?.args.origin, SOURCE_PATH, 'la partenza dichiara l origine verificata dell intestazione');
		assert.equal(imported?.args.transferId, 'transfer-1', 'e l identita del trasferimento, per riconoscere il nuovo tentativo');
	});
});

describe('Manifest della partenza (T11-S3)', () => {
	it('se il manifest manca si prosegue senza origine, come prima', async () => {
		backend = standardBackend({
			session_move_export: () => exported(),
			// Un peer piu' vecchio non ha il comando locale: non e' un guasto.
			session_move_manifest: () => {
				throw new Error('command session_move_manifest not found');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumed = 0;

		const { running } = await startMove(source, dest, session(), async () => {
			resumed++;
		});
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(resumed, 1);
		const imported = calls.find((call) => call.command === 'session_move_import');
		assert.equal(imported?.args.origin, '', 'senza manifest non si dichiara un origine');
		assert.equal(imported?.args.transferId, '', 'ne un identita: comportamento 1.11-pre');
		assert.deepEqual(
			moveOutcomesFor('lane:source:main').filter((outcome) => outcome.tone !== 'info'),
			[],
			'l assenza del manifest non e un errore per l utente'
		);
	});
});

describe('Nessun tentativo partito (T11-S4)', () => {
	it('una destinazione spenta prima dell invio sblocca la partenza', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		let imports = 0;
		backend = standardBackend({
			session_move_export: () => exported(),
			session_move_import: () => {
				imports++;
				// Rifiuto di instradamento: nasce prima di inviare qualsiasi cosa.
				throw new BackendRouteError('session_move_import', 'pc-1', 'machine_unreachable');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		for (let step = 0; step < 8; step++) {
			await flush();
			t.mock.timers.tick(5_000);
		}
		const result = await running;

		assert.equal(result, 'blocked');
		assert.equal(imports, 3, 'i tentativi si esauriscono senza aver inviato nulla');
		assert.equal(
			calls.filter((call) => call.command === 'session_move_export' && call.args.clearMarker === true).length,
			1,
			'la destinazione non ha nulla: la partenza torna scrivibile'
		);
		const text = outcomeText();
		// Le modifiche erano gia' arrivate: un rifiuto certo le riporta indietro.
		assert.equal(moveOutcomesFor('lane:source:main')[0]?.key, 'move-rolled-back');
		assert.ok(!text.includes('read-only here'), `non e un esito incerto: ${text}`);
		assert.match(text, /unreachable/, `si dice perche: ${text}`);
	});
});

describe('«Annulla» legato alla chat prenotata (T11-S5)', () => {
	it('sparisce quando la corsia riprende un altra chat', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const active = { ...session(), settle: { running: true, settled: false } } as never;
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const result = await continueSessionOn(source, dest, active, async () => {});
		assert.equal(result, 'deferred');
		assert.ok(machineSwitchNotice('lane:source:main'), 'la prenotazione mostra il suo annulla');
		assert.ok(moveDecisionFor('lane:source:main'), 'la scheda dell attesa e aperta');

		// La stessa corsia riprende un'altra chat: la prenotazione non vale piu'.
		sessionRegistry.setLaneSession('source', 'main', {
			cwd: SOURCE_PATH, projectKey: 'source', sessionKey: 'lane:source:main', laneId: 'main',
			sessionId: 'session-2', agentState: 'idle', pendingUi: null, isStreaming: false
		} as never);
		assert.equal(
			machineSwitchNotice('lane:source:main'),
			null,
			'l annulla di una chat che non e piu quella sotto il composer non si mostra'
		);
		assert.equal(
			moveDecisionFor('lane:source:main'),
			null,
			'nemmeno la scheda di una chat che non e piu quella'
		);
	});
});

describe('Scheda decisione: modello e blocco della destinazione (COM-005, COM-007)', () => {
	it('il modello assente propone il predefinito della destinazione, non lo impone', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		let resumedModel: string | null = null;
		const active = {
			...session(),
			model: { provider: 'anthropic', id: 'claude-opus-4-5', name: 'claude-opus-4-5' }
		} as never;

		const running = continueSessionOn(source, dest, active, async ({ model }) => {
			resumedModel = model;
		});
		const request = await waitDecision();
		assert.equal(request.block, null, 'il modello mancante non e un blocco: e una scelta');
		assert.equal(request.model?.requested, 'anthropic/claude-opus-4-5');
		assert.equal(request.model?.fallback, 'prov/model', 'il predefinito della destinazione e gia scelto');
		answerMoveDecision(request.id, { kind: 'continue', model: request.model?.fallback ?? null });
		const result = await running;

		assert.equal(result, 'moved');
		assert.equal(resumedModel, 'prov/model', 'la sessione riapre col sostituto scelto');
		assert.equal(moveDecisionFor('lane:source:main'), null, 'la scheda si chiude a spostamento fatto');
	});

	it('senza un predefinito la scheda resta ferma sul modello', async () => {
		backend = standardBackend({
			get_model_config: () => ({ modelRoles: { default: null }, cycleOrder: [], disabledProviders: [], fallbackChains: {} }),
			session_move_export: () => exported()
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const active = {
			...session(),
			model: { provider: 'anthropic', id: 'claude-opus-4-5', name: 'claude-opus-4-5' }
		} as never;

		const running = continueSessionOn(source, dest, active, async () => {});
		const request = await waitDecision();
		assert.equal(request.block?.reason, 'model');
		// «Riprova» senza aver scelto un modello non sposta nulla.
		answerMoveDecision(request.id, { kind: 'continue', model: null });
		await flush();
		const again = moveDecisionFor('lane:source:main');
		assert.equal(again?.block?.reason, 'model', 'il blocco resta finche il modello manca');
		assert.ok(!commands().includes('session_move_export'), 'la chat non si congela per un modello mancante');
		cancelMoveDecision(request.id);
		assert.equal(await running, 'cancelled');
		assert.equal(moveDecisionFor('lane:source:main'), null);
	});

	it('una macchina senza configurazione mostra il blocco offline e non parte', async () => {
		backend = standardBackend({ get_model_config: () => null, session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const running = continueSessionOn(source, dest, session(), async () => {});
		const request = await waitDecision();
		assert.equal(request.block?.reason, 'offline');
		cancelMoveDecision(request.id);
		assert.equal(await running, 'cancelled');
		assert.deepEqual(
			commands().filter((command) => command === 'session_move_export'),
			[],
			'nessun trasporto senza la destinazione'
		);
	});
});

describe('File non salvati: l elenco e il salvataggio (COM-007)', () => {
	it('elenca i file e non parte finche non sono salvati', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', true);
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const running = continueSessionOn(source, dest, session(), async () => {});
		const request = await waitDecision();
		assert.equal(request.block?.reason, 'unsaved');
		assert.deepEqual(request.block?.reason === 'unsaved' ? request.block.files : [], ['src/ordini/totals.ts']);
		// «Continua» non scavalca il blocco: la chat non si congela.
		answerMoveDecision(request.id, { kind: 'continue', model: null });
		await flush();
		assert.equal(moveDecisionFor('lane:source:main')?.block?.reason, 'unsaved');
		assert.ok(!commands().includes('session_move_export'));
		cancelMoveDecision(request.id);
		assert.equal(await running, 'cancelled');
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', false);
	});

	it('un salvataggio fallito resta nel blocco con l errore', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', true);
		registerEditorSaveAll(SOURCE_PATH, async () => {
			throw new Error('EBUSY: file bloccato');
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const running = continueSessionOn(source, dest, session(), async () => {});
		const request = await waitDecision();
		await saveFilesAndContinue(request.id);

		const blocked = moveDecisionFor('lane:source:main');
		assert.equal(blocked?.block?.reason, 'unsaved');
		assert.match(
			blocked?.block?.reason === 'unsaved' ? String(blocked.block.error) : '',
			/EBUSY/,
			'l errore di salvataggio resta nella scheda'
		);
		assert.ok(!commands().includes('session_move_export'), 'con un file non salvato la chat non si sposta');
		cancelMoveDecision(request.id);
		assert.equal(await running, 'cancelled');
		registerEditorSaveAll(SOURCE_PATH, null);
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', false);
	});

	it('salvati i file elencati, il salvataggio fa ripartire lo spostamento', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const saved: string[][] = [];
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', true);
		registerEditorSaveAll(SOURCE_PATH, async (files) => {
			saved.push([...files]);
			for (const file of files) registerEditorDirty(SOURCE_PATH, file, false);
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const running = continueSessionOn(source, dest, session(), async () => {});
		const request = await waitDecision();
		await saveFilesAndContinue(request.id);
		const result = await running;

		assert.deepEqual(saved, [['src/ordini/totals.ts']], 'si salvano solo i file del blocco');
		assert.equal(result, 'moved');
		registerEditorSaveAll(SOURCE_PATH, null);
	});
});

describe('Esiti dello spostamento nel transcript (COM-008)', () => {
	it('le modifiche rimaste su entrambe le copie diventano una riga con Apri Git', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		backend = standardBackend({
			session_move_export: () => exported(),
			// L'arrivo riceve le modifiche, la pulizia della partenza non riesce:
			// il lavoro e su entrambe le copie e va sistemato dopo.
			copy_wip_finish: () => {
				throw new Error('connection lost');
			}
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		for (let step = 0; step < 12; step++) {
			await flush();
			t.mock.timers.tick(5_000);
		}
		const result = await running;

		assert.equal(result, 'moved', 'la chat arriva lo stesso');
		const row = moveOutcomesFor('lane:dest:main')[0];
		assert.equal(row?.key, 'move-unfinished');
		assert.equal(row?.tone, 'warn');
		assert.deepEqual(row?.actions.map((action) => action.primary), [true], 'un azione concreta, in evidenza');
		assert.match(String(row?.body), /both copies/, 'il corpo dice cosa sistemare');
	});
});
