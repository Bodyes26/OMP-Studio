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
			// Un comando instradato arriva come `link_invoke`: lo specchio
			// risponde come il peer, cosi' un test puo' usare una macchina
			// collegata senza passare dal backend vero.
			if (command === 'link_invoke') {
				const routed = args as { machine: string; command: string; args: Record<string, unknown> };
				const routedCall: Call = { command: routed.command, args: routed.args ?? {}, machine: routed.machine };
				calls.push(routedCall);
				return backend(routedCall);
			}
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
	interruptAndMove,
	machineSwitchNotice,
	moveDecisionFor,
	moveOutcomesFor,
	saveFilesAndContinue,
	undoMovedChanges
} = await import('../src/lib/agent/sessionMove.ts');
const { modelSettingsStore } = await import('../src/lib/stores/modelSettings.svelte.ts');
const { registerEditorDirty, registerEditorSaveAll } = await import('../src/lib/editor/editorActivity.svelte.ts');
const { BackendRouteError, updateLinkedMachines } = await import('../src/lib/backend/ipc.ts');
const { linkStore } = await import('../src/lib/backend/link.svelte.ts');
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
	return moveOutcomesFor(sessionKey).map((outcome) => `${outcome.title} ${outcome.body ?? ''} ${outcome.detail ?? ''}`).join('\n');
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
	it('un errore di trasporto ritenta con lo stesso transcript', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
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
		for (let step = 0; step < 8; step++) {
			await flush();
			t.mock.timers.tick(5_000);
		}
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
		assert.match(text, /stays locked here/, `si dice che la chat resta bloccata: ${text}`);
		assert.ok(!text.includes('session-move-refused'), 'nessun marker interno a schermo');

		// «Controlla ora» con il collegamento tornato: stesso trasferimento, chat arrivata.
		backend = standardBackend({ session_move_import: () => ({ reused: true, version: 'v1' }) });
		await moveOutcomesFor('lane:source:main')[0].actions[0].run?.();
		assert.equal(moveOutcomesFor('lane:source:main').length, 0, 'l esito incerto si scioglie');
		assert.equal(moveOutcomesFor('lane:dest:main')[0]?.key, 'move-resume-failed', 'e la chat prova ad aprirsi all arrivo');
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
		assert.match(outcomeText('lane:dest:main'), /reopen failed/, 'il motivo vero resta nei dettagli');
	});

	it('un nuovo tentativo riapre la chat gia arrivata senza spostarla di nuovo', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const [source, dest] = projectStore.projects;
		const chat = session() as unknown as { client: { id: number | null } };
		let ready = false;
		const resume = async () => {
			if (!ready) throw new Error('omp lento');
		};
		const { running } = await startMove(source, dest, chat, resume);
		assert.equal(await running, 'blocked');

		// L'export ha chiuso omp sulla partenza: la chat li' non ha piu' un processo.
		chat.client.id = null;
		ready = true;
		calls = [];
		assert.equal(await continueSessionOn(source, dest, chat as never, resume), 'moved');
		assert.ok(!commands().some((command) => command.startsWith('session_move_')), 'nessun secondo trasferimento');
		assert.equal(moveOutcomesFor('lane:dest:main').length, 0, 'il problema risolto sparisce');
	});

	it('una chat arrivata e mai aperta si riporta indietro con le sue modifiche', async () => {
		backend = standardBackend({ session_move_export: () => exported() });
		const [source, dest] = projectStore.projects;
		const reopened: string[] = [];
		const chat = { ...(session() as Record<string, unknown>), reopen: async (id: string) => void reopened.push(id) };
		const { running } = await startMove(source, dest, chat, async () => {
			throw new Error('omp non parte');
		});
		assert.equal(await running, 'blocked');
		calls = [];
		const back = moveOutcomesFor('lane:dest:main')[0].actions.find((action) => !action.primary);
		await back?.run?.();

		const exportCall = calls.find((call) => call.command === 'session_move_export');
		assert.equal(exportCall?.args.projectPath, DEST_PATH, 'parte dalla copia di arrivo');
		assert.equal(exportCall?.args.rpcId, null, 'li non c e un processo');
		assert.equal(calls.find((call) => call.command === 'session_move_import')?.args.projectPath, SOURCE_PATH);
		assert.ok(calls.some((call) => call.command === 'copy_wip_snapshot' && call.args.projectPath === DEST_PATH), 'tornano anche i file');
		assert.deepEqual(reopened, ['session-1'], 'la chat si riapre alla partenza');
		assert.equal(moveOutcomesFor('lane:dest:main').length, 0);
	});

	it('una chat senza processo e mai spostata lo dice in chiaro', async () => {
		const [source, dest] = projectStore.projects;
		const chat = { ...(session() as Record<string, unknown>), sessionId: 'mai-spostata', client: { id: null } };
		assert.equal(await continueSessionOn(source, dest, chat as never, async () => {}), 'blocked');
		assert.match(outcomeText(), /not open/);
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
		assert.deepEqual(row?.actions.map((action) => action.local), ['git-from'], 'apre Git sulla partenza, dovunque si prema');
		assert.match(String(row?.title), /both computers/, 'dice cosa sistemare');
	});
});

describe('Modello assente su una prenotazione (F11-S1)', () => {
	it('la prenotazione non riparte da sola: la scheda mostra il selettore e usa la scelta', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		backend = standardBackend({
			get_models_catalog: () => [{ selector: 'prov/other' }],
			session_move_export: () => exported()
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const active = {
			...session(),
			model: { provider: 'anthropic', id: 'claude-opus-4-5', name: 'claude-opus-4-5' },
			// Un job in background tiene il turno aperto: lo spostamento si prenota.
			settle: { running: true, settled: false }
		} as never;
		let resumedModel: string | null = null;

		const result = await continueSessionOn(source, dest, active, async ({ model }) => {
			resumedModel = model;
		});
		assert.equal(result, 'deferred');

		// Il turno finisce: la prenotazione e' matura, ma il modello va scelto.
		(active as unknown as { settle: { running: boolean; settled: boolean } }).settle = { running: false, settled: true };
		for (let step = 0; step < 8; step++) {
			t.mock.timers.tick(1_000);
			await flush();
		}

		const card = moveDecisionFor('lane:source:main');
		assert.ok(card, 'la scheda resta aperta sui fatti');
		assert.equal(card?.phase, 'ask');
		assert.equal(card?.block, null, 'il modello mancante non e un blocco');
		assert.equal(card?.model?.requested, 'anthropic/claude-opus-4-5');
		assert.ok(
			card?.model?.choices.includes('prov/other'),
			`il selettore propone le alternative: ${card?.model?.choices?.join(', ')}`
		);
		assert.ok(!commands().includes('session_move_export'), 'con un modello assente non si parte da soli');
		assert.ok(!commands().includes('copy_wip_snapshot'), 'nessuna modifica trasferita senza la scelta');

		answerMoveDecision(card!.id, { kind: 'continue', model: 'prov/other' });
		for (let step = 0; step < 40 && resumedModel === null; step++) await flush();

		assert.equal(resumedModel, 'prov/other', 'la ripresa usa la scelta, non il predefinito');
		assert.equal(moveDecisionFor('lane:source:main'), null, 'la scheda si chiude a spostamento fatto');
	});

	it('partita da un blocco, il selettore compare prima di ripartire', async () => {
		backend = standardBackend({
			get_models_catalog: () => [{ selector: 'prov/other' }],
			session_move_export: () => exported()
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const active = {
			...session(),
			model: { provider: 'anthropic', id: 'claude-opus-4-5', name: 'claude-opus-4-5' }
		} as never;
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', true);
		registerEditorSaveAll(SOURCE_PATH, async (files) => {
			for (const file of files) registerEditorDirty(SOURCE_PATH, file, false);
		});
		let resumedModel: string | null = null;

		const running = continueSessionOn(source, dest, active, async ({ model }) => {
			resumedModel = model;
		});
		const blocked = await waitDecision();
		assert.equal(blocked.block?.reason, 'unsaved', 'la prima scheda e il blocco, non i fatti');

		// «Salva tutto e continua» scioglie il blocco: il modello va ancora scelto.
		await saveFilesAndContinue(blocked.id);
		for (let step = 0; step < 20; step++) await flush();
		const facts = moveDecisionFor('lane:source:main');
		assert.ok(facts, 'la scheda resta aperta');
		assert.equal(facts?.block, null, 'il blocco e sciolto');
		assert.equal(facts?.model?.requested, 'anthropic/claude-opus-4-5', 'il selettore e tornato');
		assert.ok(facts?.model?.choices.includes('prov/other'), 'con le alternative della destinazione');
		assert.ok(!commands().includes('session_move_export'), 'senza scelta non si parte col predefinito');

		answerMoveDecision(facts!.id, { kind: 'continue', model: 'prov/other' });
		for (let step = 0; step < 40 && resumedModel === null; step++) await flush();
		assert.equal(resumedModel, 'prov/other', 'la ripresa usa la scelta fatta sui fatti');
		assert.equal(await running, 'moved');
		registerEditorSaveAll(SOURCE_PATH, null);
		registerEditorDirty(SOURCE_PATH, 'src/ordini/totals.ts', false);
	});
});

/** Rapporto di allineamento con le copie sullo stesso commit. */
function equalSync(machine = 'local'): unknown {
	return {
		machine,
		branches: [{ name: 'main', local: HEAD, peer: HEAD, ahead: 0, behind: 0, state: 'equal', reason: null }]
	};
}

describe('Un secondo comando durante lo spostamento (F11-S2)', () => {
	it('non annulla la scheda dei passi e non avvia un secondo trasferimento', async () => {
		const gate = Promise.withResolvers<unknown>();
		const snapshot = { id: 'wip-1', commit: HEAD, base: HEAD, branch: 'main', files: 1 };
		backend = standardBackend({
			session_move_export: () => exported(),
			copy_sync: (call) => equalSync(call.machine ?? 'local'),
			// Il trasferimento resta appeso: e' il momento in cui i passi girano.
			copy_wip_snapshot: (call) => (call.args.projectPath === SOURCE_PATH ? gate.promise : snapshot)
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		try {
			for (let step = 0; step < 60 && moveDecisionFor('lane:source:main')?.phase !== 'running'; step++) await flush();
			const steps = moveDecisionFor('lane:source:main');
			assert.equal(steps?.phase, 'running', 'lo spostamento e in corso');

			assert.equal(
				await continueSessionOn(source, dest, session(), async () => {}),
				'pending',
				'un secondo comando non ne avvia un altro'
			);
			assert.equal(moveDecisionFor('lane:source:main')?.id, steps?.id, 'la scheda dei passi resta la stessa');
			assert.equal(moveDecisionFor('lane:source:main')?.phase, 'running', 'e non torna alla vista dei fatti');

			// Nemmeno «Annulla» chiude un passo gia' partito.
			cancelMachineSwitch('lane:source:main');
			assert.equal(moveDecisionFor('lane:source:main')?.id, steps?.id, '«Annulla» non ferma il passo in corso');
		} finally {
			gate.resolve(snapshot);
		}
		assert.equal(await running, 'moved');
		assert.equal(
			calls.filter((call) => call.command === 'copy_wip_snapshot').length,
			1,
			'un solo trasferimento'
		);
	});
});

describe('Annulla durante un blocco dell allineamento (F11-S2)', () => {
	it('chiude il passo e ferma lo spostamento', async () => {
		const BEHIND = 'b'.repeat(40);
		backend = standardBackend({
			session_move_export: () => exported(),
			// Le copie divergono: la scheda dei passi mostra il conflitto con
			// Annulla e Riprova, ed e' li' che l'annulla deve arrivare.
			copy_sync: () => ({
				machine: 'local',
				branches: [{
					name: 'main', local: BEHIND, peer: HEAD, ahead: 0, behind: 1,
					state: 'diverged', reason: 'conflict:src/a.ts'
				}]
			}),
			git_last_commit: (call) => ({ hash: call.args.projectPath === DEST_PATH ? BEHIND : HEAD })
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		let card = moveDecisionFor('lane:source:main');
		for (let step = 0; step < 60; step++) {
			card = moveDecisionFor('lane:source:main');
			if (card?.block?.reason === 'conflict') break;
			await flush();
		}
		assert.equal(card?.phase, 'running', 'i passi girano');
		assert.equal(card?.block?.reason, 'conflict', 'il conflitto e nella scheda dei passi');

		cancelMoveDecision(card!.id);

		assert.equal(await running, 'cancelled', 'l annulla ferma davvero lo spostamento');
		assert.equal(moveDecisionFor('lane:source:main'), null, 'la scheda si chiude');
		assert.ok(!commands().includes('copy_wip_snapshot'), 'nessuna modifica trasferita dopo l annulla');
	});
});

describe('«Annulla attesa» dalla scheda (F11-S3)', () => {
	it('toglie la prenotazione e il suo avviso sotto il composer', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		backend = standardBackend({ session_move_export: () => exported() });
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];
		const active = { ...session(), settle: { running: true, settled: false } } as never;

		assert.equal(await continueSessionOn(source, dest, active, async () => {}), 'deferred');
		const card = moveDecisionFor('lane:source:main');
		assert.ok(card, 'la scheda dell attesa e aperta');
		assert.equal(machineSwitchNotice('lane:source:main')?.kind, 'deferred');

		cancelMoveDecision(card!.id);

		assert.equal(machineSwitchNotice('lane:source:main'), null, 'nessun «Annulla» residuo sotto il composer');
		assert.equal(moveDecisionFor('lane:source:main'), null, 'la scheda si chiude');

		calls = [];
		(active as unknown as { settle: { running: boolean; settled: boolean } }).settle = { running: false, settled: true };
		for (let step = 0; step < 4; step++) {
			t.mock.timers.tick(1_000);
			await flush();
		}
		assert.ok(!commands().includes('session_move_export'), 'annullata: lo spostamento non parte');
	});
});

describe('«Annulla» delle modifiche portate: percorso e macchina (F11-S4)', () => {
	it('con lo stesso percorso su due macchine guarda la corsia giusta e rifiuta', async () => {
		const LANE_PATH = '/Users/me/dev/app-lane';
		backend = standardBackend({
			copy_wip_snapshot: () => ({ id: 'wip-1', commit: HEAD, base: HEAD, branch: 'main', files: 1 }),
			copy_receive_lane_branch: () => 'omp/continued-1',
			session_move_export: () => exported()
		});
		const source = projectStore.projects[0];
		const dest = { ...projectStore.projects[1], machineId: 'pc-1' };
		// Un progetto locale con lo stesso percorso del worktree di arrivo: il
		// solo percorso sceglierebbe questa copia, che non e quella che ha
		// ricevuto le modifiche.
		const localSame = project('local-same', undefined, LANE_PATH);
		const laneSource = {
			...source,
			lane: { ...source.lane, laneId: 'lane-1' as never, branch: 'omp/feature', workspacePath: SOURCE_PATH }
		};
		projectStore.projects = [laneSource, localSame, dest] as never;
		laneStore.lanes = [laneRecord(String(dest.id), 'lane-9', 'omp/continued-1', LANE_PATH)];
		// La macchina che ha ricevuto le modifiche e' collegata: i comandi
		// instradati arrivano al finto peer come quelli locali.
		updateLinkedMachines([{ id: 'pc-1', name: 'PC', online: true, compatible: true }]);

		try {
			const { running } = await startMove(laneSource, dest, session(), async () => {});
			assert.equal(await running, 'moved', outcomeText());
			const notice = machineSwitchNotice('lane:dest:lane-9');
			assert.equal(notice?.kind, 'moved', 'le modifiche sono arrivate con la corsia');

			// Sulla corsia di arrivo un agente sta lavorando.
			sessionRegistry.setLaneSession(String(dest.id), 'lane-9', {
				cwd: LANE_PATH, projectKey: String(dest.id), sessionKey: 'lane:dest:lane-9', laneId: 'lane-9',
				agentState: 'idle', pendingUi: null, isStreaming: true, isCompacting: false,
				settle: { running: false }, awaitingRun: false, loop: null, loopActive: false,
				backgroundPending: false, sessionId: 'session-2'
			} as never);
			calls = [];

			await undoMovedChanges('lane:dest:lane-9', notice!.id);

			assert.ok(!commands().includes('copy_wip_snapshot'), `nessun trasporto dalla copia sbagliata: ${commands().join(', ')}`);
			assert.equal(moveOutcomesFor('lane:dest:lane-9')[0]?.key, 'undo-busy', 'la corsia occupata ferma l annulla');
		} finally {
			updateLinkedMachines([]);
		}
	});
});

describe('Giro delle copie occupato (F11-S5)', () => {
	it('un rapporto busy si riprova e lo spostamento prosegue', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const BEHIND = 'b'.repeat(40);
		let destSyncs = 0;
		let settled = false;
		backend = standardBackend({
			session_move_export: () => exported(),
			copy_sync: (call) => {
				if (call.args.projectPath !== DEST_PATH) return equalSync(call.machine ?? 'local');
				destSyncs++;
				// Il giro della finestra tiene la copia: la prima risposta non
				// dice nulla sull'allineamento, la seconda e' quella vera.
				if (destSyncs === 1) return { machine: 'local', branches: [], skipped: 'busy' };
				settled = true;
				return equalSync(call.machine ?? 'local');
			},
			// Finche' il giro non ha davvero sincronizzato, l'arrivo e' indietro.
			git_last_commit: (call) => ({ hash: call.args.projectPath === DEST_PATH && !settled ? BEHIND : HEAD })
		});
		const source = projectStore.projects[0];
		const dest = projectStore.projects[1];

		const { running } = await startMove(source, dest, session(), async () => {});
		// Il riprova attende GUARD_WAIT_MS: l'orologio finto la fa scadere.
		// Un blocco qui e' il difetto; la scheda lo ferma davvero (F11-S2) e
		// l'esito vero dice se lo spostamento e' ripartito.
		for (let step = 0; step < 20 && moveDecisionFor('lane:source:main')?.block == null; step++) {
			await flush();
			t.mock.timers.tick(500);
			await flush();
		}
		const blocked = moveDecisionFor('lane:source:main');
		if (blocked?.block) cancelMoveDecision(blocked.id);

		assert.equal(await running, 'moved', 'il giro occupato non ferma lo spostamento');
	});
});

describe('Interrompi, sposta e riprendi (R-MI-101)', () => {
	/** Una chat al lavoro: lo Stop la ferma, i subagenti restano finche' `left` non si svuota. */
	function workingChat(over: Record<string, unknown> = {}) {
		const chat = {
			...(session() as Record<string, unknown>),
			settle: { running: true, settled: false },
			backgroundPending: false,
			aborts: 0,
			left: [] as string[],
			async abort() {
				chat.aborts++;
				chat.settle = { running: false, settled: true };
				chat.backgroundPending = false;
				chat.pendingUi = null;
			},
			async runningSubagentIds() {
				return chat.left;
			},
			...over
		};
		return chat;
	}
	async function pump(t: { mock: { timers: { tick(ms: number): void } } }, done: () => boolean) {
		for (let step = 0; step < 60 && !done(); step++) {
			await flush();
			t.mock.timers.tick(1_000);
		}
		await flush();
	}
	async function begin(chat: unknown, resumed: { continueWork: boolean }[]) {
		backend = standardBackend({ session_move_export: () => exported() });
		const [source, dest] = projectStore.projects;
		const result = await continueSessionOn(source, dest, chat as never, async (arrival) => void resumed.push(arrival));
		assert.equal(result, 'deferred');
		const card = moveDecisionFor('lane:source:main')!;
		assert.equal(card.interrupt, 'available', 'la scelta si vede subito');
		return card.id;
	}

	it('ferma il lavoro, sposta la chat e la fa ripartire', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat = workingChat();
		const resumed: { continueWork: boolean }[] = [];
		void interruptAndMove(await begin(chat, resumed));
		await pump(t, () => resumed.length > 0);
		assert.equal(chat.aborts, 1);
		assert.equal(resumed[0]?.continueWork, true);
	});

	it('senza interrompere aspetta anche i subagenti, e poi non rilancia nulla', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat = workingChat({ settle: { running: false, settled: false }, backgroundPending: true });
		const resumed: { continueWork: boolean }[] = [];
		await begin(chat, resumed);
		await pump(t, () => false);
		assert.ok(!commands().includes('session_move_export'), 'con i subagenti attivi non parte');
		chat.backgroundPending = false;
		await pump(t, () => resumed.length > 0);
		assert.equal(resumed[0]?.continueWork, false);
		assert.equal(chat.aborts, 0);
	});

	it('con il solo /tan al lavoro chiede, e interrotto non rilancia la chat (VSUB-030)', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat: Record<string, unknown> = workingChat({ settle: { running: false, settled: true }, parallelRunning: true });
		const abort = chat.abort as () => Promise<void>;
		chat.abort = async () => { await abort(); chat.parallelRunning = false; };
		const resumed: { continueWork: boolean }[] = [];
		const id = await begin(chat, resumed);
		await pump(t, () => false);
		assert.ok(!commands().includes('session_move_export'), 'aspetta il lavoro parallelo');
		void interruptAndMove(id);
		await pump(t, () => resumed.length > 0);
		assert.equal(resumed[0]?.continueWork, false);
	});

	it('un subagente che non si ferma blocca lo spostamento e lo dice', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat = workingChat({ left: ['Alfa'] });
		// omp si dichiara fermo, ma la cartella e' ancora in uso.
		const abort = chat.abort;
		chat.abort = async () => { await abort(); chat.backgroundPending = true; };
		const id = await begin(chat, []);
		void interruptAndMove(id);
		await pump(t, () => moveDecisionFor('lane:source:main')?.interruptBlock != null);
		assert.equal(moveDecisionFor('lane:source:main')?.interruptBlock?.reason, 'stop');
		assert.equal(moveDecisionFor('lane:source:main')?.interrupt, 'available', 'si puo riprovare');
		assert.ok(!commands().includes('copy_wip_snapshot'));
		cancelMoveDecision(id);
	});

	it('con la destinazione non raggiungibile non ferma l agente', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat = workingChat();
		const id = await begin(chat, []);
		// La configurazione letta prima e' ancora in cache: conta lo stato del collegamento.
		projectStore.projects[1].machineId = 'pc-1';
		const machineFor = linkStore.machineFor;
		linkStore.machineFor = (() => ({ online: false })) as never;
		t.after(() => { linkStore.machineFor = machineFor; });
		void interruptAndMove(id);
		await pump(t, () => moveDecisionFor('lane:source:main')?.interruptBlock != null);
		assert.equal(moveDecisionFor('lane:source:main')?.interruptBlock?.reason, 'offline');
		assert.equal(chat.aborts, 0);
		cancelMoveDecision(id);
	});

	it('con una chat non trasferibile non ferma l agente e dice perche', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const chat = workingChat();
		const id = await begin(chat, []);
		backend = standardBackend({ session_move_export: () => { throw new Error('file illeggibile'); } });
		void interruptAndMove(id);
		await pump(t, () => moveDecisionFor('lane:source:main')?.interruptBlock != null);
		const block = moveDecisionFor('lane:source:main')?.interruptBlock;
		assert.ok(block?.reason === 'chat');
		assert.match(block.detail, /file illeggibile/);
		assert.equal(chat.aborts, 0);
		cancelMoveDecision(id);
	});
});
