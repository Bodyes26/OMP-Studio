/**
 * Fetta F della review 1.11 (RV-F1..F5): cancello dell'auto-avvio, fusione
 * delle copie per macchina, macchina dei task e interruttore per copia.
 *
 * Ogni caso riproduce lo scenario del rapporto
 * `ricerca/review-1.11/rapporti/FrontendUiReview.md`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { autoDispatchGate, chooseTaskStart, migrateTaskMachine, runsTaskHere, type StartCopy } from '../src/lib/stores/autoDispatchGate.ts';
import { autoDispatchPlan, autoDispatchRow } from '../src/lib/stores/autoDispatchPlan.ts';
import { groupByRepositoryPerMachine } from '../src/lib/stores/projectCopyIdentity.ts';
import { repositoryIdentityOf } from '../src/lib/stores/projectCopyIdentity.ts';
import { identityKey } from '../src/lib/stores/projectIdentity.ts';
import { nextAutoDispatchTask, nextDueScheduledTask } from '../src/lib/quota/scheduleQueue.ts';
import { choiceMachineId, machineChoices, taskPinnedTo } from '../src/lib/agent/machineChoice.ts';

const HERE = ['local', 'mac-uuid'];
const THERE = ['local', 'pc-uuid'];

describe('RV-F1: i programmati partono su un progetto a copia unica', () => {
	it('copia unica, auto-avvio spento: il cancello non blocca nulla (decide poi l interruttore)', () => {
		// 1.10.0 lasciava partire i programmati anche con l'interruttore spento:
		// `ScheduleMenu` lo promette ancora (TPR-016).
		const gate = autoDispatchGate(
			{ remote: false, copies: 1, owner: { machineId: null, offline: false } },
			HERE
		);
		assert.equal(gate.scheduled, true);
		assert.equal(gate.queue, true);
	});

	it('copia unica con l auto-avvio acceso: tutto passa', () => {
		const gate = autoDispatchGate(
			{ remote: false, copies: 1, owner: { machineId: 'local', offline: false } },
			HERE
		);
		assert.deepEqual(gate, { scheduled: true, queue: true });
	});

	it('due copie e interruttore spento ovunque: nulla parte (F20)', () => {
		const gate = autoDispatchGate(
			{ remote: false, copies: 2, owner: { machineId: null, offline: false } },
			HERE
		);
		assert.deepEqual(gate, { scheduled: false, queue: false });
	});

	it('due copie accese sull altra macchina: qui non parte nulla', () => {
		const gate = autoDispatchGate(
			{ remote: false, copies: 2, owner: { machineId: 'pc-uuid', offline: false } },
			HERE
		);
		assert.deepEqual(gate, { scheduled: false, queue: false });
	});

	it('due copie accese qui ma la gemella non risponde: la coda aspetta', () => {
		const gate = autoDispatchGate(
			{ remote: false, copies: 2, owner: { machineId: 'local', offline: true } },
			HERE
		);
		assert.deepEqual(gate, { scheduled: false, queue: false });
	});
});

describe('RV-F5: la tessera di un progetto remoto non avvia mai nulla', () => {
	it('progetto remoto: nessun candidato, nemmeno programmato', () => {
		const gate = autoDispatchGate(
			{ remote: true, copies: 1, owner: { machineId: 'local', offline: false } },
			HERE
		);
		assert.deepEqual(gate, { scheduled: false, queue: false });
	});
});

describe('RV-F2: un gruppo accoglie solo copie di macchine diverse', () => {
	const local = (slug: string) => ({ identity: repositoryIdentityOf({ upstream: { repoSlug: slug } }), machineId: null });
	const remote = (slug: string, machine: string) => ({
		identity: repositoryIdentityOf({ upstream: { repoSlug: slug } }),
		machineId: machine
	});

	it('due cloni locali dello stesso origin restano due tessere', () => {
		const groups = groupByRepositoryPerMachine([local('me/app'), local('me/app')]);
		assert.deepEqual(groups, [[0], [1]]);
	});

	it('una copia locale e una remota restano una tessera sola', () => {
		const groups = groupByRepositoryPerMachine([local('me/app'), remote('me/app', 'pc-uuid')]);
		assert.deepEqual(groups, [[0, 1]]);
	});

	it('tre copie su due macchine: la seconda della stessa macchina resta a se', () => {
		const groups = groupByRepositoryPerMachine([
			local('me/app'),
			remote('me/app', 'pc-uuid'),
			local('me/app')
		]);
		assert.deepEqual(groups, [[0, 1], [2]]);
	});

	it('la fusione per primo commit segue la stessa regola', () => {
		// Due progetti locali senza origin con la stessa radice: la conferma non
		// basta a unirli, perche' la domanda e' «stessa macchina».
		const root = repositoryIdentityOf({ upstream: { rootCommit: 'abc' } });
		const groups = groupByRepositoryPerMachine([
			{ identity: root, machineId: null },
			{ identity: root, machineId: null }
		]);
		assert.deepEqual(groups, [[0], [1]]);
	});

	it('le identita restano quelle di prima: nessuna regressione sulle copie unite', () => {
		const a = repositoryIdentityOf({ upstream: { repoSlug: 'Me/App' } });
		const b = repositoryIdentityOf({ upstream: { repoSlug: 'me/app' } });
		assert.equal(identityKey(a), identityKey(b));
	});
});

describe('RV-F3: la macchina del task salvata in forma assoluta', () => {
	it('la voce di questa macchina salva l id del collegamento, non `local`', () => {
		const choices = machineChoices(
			[
				{ machineId: 'local', name: 'Questo computer', online: true, lastUsed: 10 },
				{ machineId: 'pc-uuid', name: 'PC', online: true, lastUsed: 20 }
			],
			'local',
			'mac-uuid'
		);
		const here = choices.find((choice) => choice.id === 'local')!;
		assert.equal(choiceMachineId(here), 'mac-uuid', 'salvato qui deve valere la macchina, non «io»');
		const peer = choices.find((choice) => choice.id === 'pc-uuid')!;
		assert.equal(choiceMachineId(peer), 'pc-uuid', 'l id di un peer e gia assoluto');
	});

	it('senza id del collegamento resta `local`, come prima', () => {
		const choices = machineChoices(
			[{ machineId: 'local', name: 'Questo computer', online: true, lastUsed: 10 }],
			'local',
			''
		);
		assert.equal(choiceMachineId(choices[0]), 'local');
		assert.equal(choices[0].absoluteId, undefined);
	});

	it('un task salvato con `local` resta selezionato sulla voce di questa macchina', () => {
		const choices = machineChoices(
			[
				{ machineId: 'local', name: 'Questo computer', online: true, lastUsed: 10 },
				{ machineId: 'pc-uuid', name: 'PC', online: true, lastUsed: 20 }
			],
			'local',
			'mac-uuid'
		);
		const here = choices.find((choice) => choice.id === 'local')!;
		const peer = choices.find((choice) => choice.id === 'pc-uuid')!;
		assert.equal(taskPinnedTo('local', here), true, 'valore scritto prima di RV-F3');
		assert.equal(taskPinnedTo('mac-uuid', here), true, 'valore scritto dopo');
		assert.equal(taskPinnedTo('mac-uuid', peer), false);
		assert.equal(taskPinnedTo(undefined, here), false, 'nessuna scelta: «auto»');
	});

	it('`local` vale la macchina che ha scritto la coda, mai quella che legge', () => {
		assert.equal(runsTaskHere(undefined, HERE), true);
		// Coda scritta da questo Mac: `local` e' il Mac.
		assert.equal(runsTaskHere('local', HERE, 'mac-uuid'), true);
		// Stessa coda vista dal PC: `local` resta del Mac, non diventa il PC.
		assert.equal(runsTaskHere('local', THERE, 'mac-uuid'), false);
		// Senza proprietario noto non si attribuisce a chi legge.
		assert.equal(runsTaskHere('local', HERE), false);
		assert.equal(runsTaskHere('mac-uuid', HERE), true);
		assert.equal(runsTaskHere('pc-uuid', HERE), false);
	});

	it('un task assegnato altrove non blocca la coda: parte il successivo', () => {
		const tasks = [
			{ id: 'per-il-pc', status: 'queued' as const, position: 0, createdAt: 1, machineId: 'pc-uuid' },
			{ id: 'libero', status: 'queued' as const, position: 1, createdAt: 2 }
		];
		const next = nextAutoDispatchTask(tasks, new Set(), (machine) => runsTaskHere(machine, HERE));
		assert.equal(next?.id, 'libero');
	});

	it('senza filtro il comportamento e quello di prima (le prove non conoscono le macchine)', () => {
		const tasks = [{ id: 'a', status: 'queued' as const, position: 0, createdAt: 1 }];
		assert.equal(nextAutoDispatchTask(tasks, new Set())?.id, 'a');
	});

	it('anche i programmati saltano la macchina sbagliata', () => {
		const due = (id: string, position: number, machineId?: string) => ({
			id,
			status: 'queued' as const,
			position,
			createdAt: position,
			schedule: { kind: 'at' as const, origin: 'user' as const, setAt: 1, notBefore: 1 },
			machineId
		});
		const tasks = [due('per-il-pc', 0, 'pc-uuid'), due('per-qui', 1)];
		const next = nextDueScheduledTask(
			tasks,
			() => 'due',
			new Set(),
			(machine) => runsTaskHere(machine, HERE)
		);
		assert.equal(next?.id, 'per-qui');
	});

	it('una ripresa programmata assegnata altrove non ferma la coda qui', () => {
		// Il blocco della ripresa vale per le riprese che aspettano *qui*:
		// quella dell'altra macchina e' un lavoro suo (RV-F3).
		const tasks = [
			{
				id: 'ripresa-pc',
				status: 'queued' as const,
				position: 0,
				createdAt: 1,
				machineId: 'pc-uuid',
				resume: { sessionId: 's1' },
				schedule: { kind: 'reset' as const, origin: 'user' as const, setAt: 1 }
			},
			{ id: 'libero', status: 'queued' as const, position: 1, createdAt: 2 }
		];
		// La ripresa dell'altra macchina non blocca questa coda: parte il libero.
		assert.equal(
			nextAutoDispatchTask(tasks, new Set(), (m) => runsTaskHere(m, HERE))?.id,
			'libero'
		);
		// Una ripresa che aspetta qui continua a fermare la coda: e' il suo posto.
		const here = [{ ...tasks[0], machineId: undefined }];
		assert.equal(nextAutoDispatchTask(here, new Set(), (m) => runsTaskHere(m, HERE)), null);
	});
});

describe('RV-F4: l interruttore per copia spegne le altre e arriva all host', () => {
	const localCopy = { id: 'p-local', local: true, autoDispatch: true };
	const remoteCopy = { id: 'p-remote', machineId: 'pc-uuid', hostProjectId: 'host-1', local: false, autoDispatch: true };

	it('accendendo una copia si spengono le altre accese', () => {
		const plan = autoDispatchPlan([localCopy, remoteCopy], 'p-remote', true);
		assert.deepEqual(plan?.others.map((copy) => copy.id), ['p-local']);
	});

	it('spegnendo si tocca solo la copia scelta', () => {
		// Spegnere e una scelta dell'utente, non un conflitto da correggere.
		const plan = autoDispatchPlan([localCopy, remoteCopy], 'p-remote', false);
		assert.deepEqual(plan?.others, []);
	});

	it('una copia gia accesa non viene riscritta', () => {
		const plan = autoDispatchPlan([{ ...localCopy, autoDispatch: false }, remoteCopy], 'p-local', true);
		assert.deepEqual(plan?.others.map((copy) => copy.id), ['p-remote']);
	});
});

describe('RV-F4: la riga dell interruttore e la stessa per coda rapida e popover', () => {
	it('`local` e derivato dalla macchina, non passato a mano', () => {
		assert.equal(autoDispatchRow({ id: 'a', autoDispatch: false }).local, true, 'senza macchina = questa');
		assert.equal(autoDispatchRow({ id: 'b', machineId: 'local', autoDispatch: false }).local, true);
		assert.equal(autoDispatchRow({ id: 'c', machineId: 'pc-uuid', autoDispatch: false }).local, false);
	});

	it('porta con se l id del progetto sull host, che il comando richiede', () => {
		const row = autoDispatchRow({ id: 'c', machineId: 'pc-uuid', hostProjectId: 'host-9', autoDispatch: true });
		assert.equal(row.hostProjectId, 'host-9');
	});
});

describe('RV-F3: migrazione di `local` gia salvato nelle code', () => {
	it('`local` diventa l id di chi ha scritto la coda', () => {
		assert.equal(migrateTaskMachine('local', 'mac-uuid'), 'mac-uuid');
		assert.equal(migrateTaskMachine('local', 'pc-uuid'), 'pc-uuid', 'uno specchio dell host');
	});

	it('senza id del collegamento il task torna libero, non «io»', () => {
		// Un `local` senza proprietario non dice niente di affidabile.
		assert.equal(migrateTaskMachine('local', ''), undefined);
		assert.equal(migrateTaskMachine('local', null), undefined);
	});

	it('gli id assoluti non si toccano', () => {
		assert.equal(migrateTaskMachine('pc-uuid', 'mac-uuid'), 'pc-uuid');
		assert.equal(migrateTaskMachine(undefined, 'mac-uuid'), undefined);
	});
});

describe('S11-Q2: dove parte un avvio manuale', () => {
	const copy = (machineId: string, over: Partial<StartCopy> = {}): StartCopy => ({
		machineId,
		projectId: `p-${machineId}`,
		projectPath: `/p/${machineId}`,
		name: machineId,
		online: true,
		autoDispatch: false,
		enabledAt: null,
		lastUsed: null,
		...over
	});
	// HERE e' questo Mac (`local` + id assoluto `mac-uuid`): il peer e' `pc-uuid`.
	const copies = () => [
		copy('local', { self: true, lastUsed: 10, autoDispatch: true, enabledAt: 5 }),
		copy('pc-uuid', { lastUsed: 20 })
	];

	it('macchina assegnata: parte li', () => {
		const decision = chooseTaskStart(copies(), 'pc-uuid', 'local', HERE);
		assert.equal(decision?.kind, 'copy');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'assigned');
	});

	it('l id assoluto di questa macchina vale la copia locale', () => {
		const decision = chooseTaskStart(copies(), 'mac-uuid', 'local', HERE);
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? decision.copy.self : false, true);
	});

	it('assegnata ma spenta: stato esplicito, non un avvio altrove', () => {
		const list = copies();
		list[1]!.online = false;
		const decision = chooseTaskStart(list, 'pc-uuid', 'local', HERE);
		assert.equal(decision?.kind, 'unavailable');
		assert.equal(decision?.kind === 'unavailable' ? decision.reason : '', 'assigned');
		assert.equal(decision?.kind === 'unavailable' ? decision.unknown : true, false);
	});

	it('assegnata a una macchina sparita: stato esplicito', () => {
		const decision = chooseTaskStart(copies(), 'gone-uuid', 'local', HERE);
		assert.equal(decision?.kind, 'unavailable');
		assert.equal(decision?.kind === 'unavailable' ? decision.unknown : false, true);
	});

	it('senza assegnazione parte dove e acceso l auto-avvio', () => {
		const decision = chooseTaskStart(copies(), undefined, 'local', HERE);
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'owner');
	});

	it('auto-avvio spento ovunque: ultima copia usata', () => {
		const list = copies();
		list[0]!.autoDispatch = false;
		const decision = chooseTaskStart(list, null, 'local', HERE);
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'last-used');
	});

	it('auto-avvio spento ovunque e ultima copia spenta: parte sulla copia in linea (D-T1)', () => {
		const list = copies();
		list[0]!.autoDispatch = false;
		list[1]!.online = false;
		const decision = chooseTaskStart(list, undefined, 'local', HERE);
		assert.equal(decision?.kind, 'copy');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'fallback');
	});

	it('titolare dell auto-avvio spento ma lavoro non assegnato: parte qui (D-T1)', () => {
		// L'auto-avvio e' acceso sul PC, che e' spento: un lavoro non assegnato
		// non deve fermarsi. La macchina assegnata spenta resta uno stato
		// esplicito (test sopra).
		const list = copies();
		list[0]!.autoDispatch = false;
		list[1]!.autoDispatch = true;
		list[1]!.online = false;
		const decision = chooseTaskStart(list, undefined, 'local', HERE);
		assert.equal(decision?.kind, 'copy');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'fallback');
	});

	it('ripiego: se questa macchina e spenta vince la copia in linea piu recente', () => {
		const list = copies();
		list[0]!.online = false;
		list[1]!.online = true;
		// Senza auto-avvio e senza ultima copia usata: l'unica in linea.
		list[0]!.autoDispatch = false;
		list[0]!.lastUsed = null;
		list[1]!.lastUsed = null;
		const decision = chooseTaskStart(list, undefined, 'local', HERE);
		assert.equal(decision?.kind, 'copy');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'fallback');
	});

	it('un `local` nella coda vale la macchina che l ha scritta', () => {
		// Coda scritta dal PC: il suo `local` e' il PC, non questo Mac.
		const decision = chooseTaskStart(copies(), 'local', 'pc-uuid', HERE);
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
	});
});

describe('D-C1 / MI-1: avvio manuale di un lavoro non assegnato', () => {
	const copy = (machineId: string, over: Partial<StartCopy> = {}): StartCopy => ({
		machineId,
		projectId: `p-${machineId}`,
		projectPath: `/p/${machineId}`,
		name: machineId,
		online: true,
		autoDispatch: false,
		enabledAt: null,
		lastUsed: null,
		...over
	});
	/**
	 * Ultimo uso incrociato (F3): il peer e' l'ultima copia usata e il titolare
	 * dell'auto-avvio, questa finestra e' quella da cui si clicca.
	 */
	const crossed = () => [
		copy('local', { self: true, lastUsed: 10 }),
		copy('pc-uuid', { lastUsed: 20, autoDispatch: true, enabledAt: 5 })
	];

	it('copia scelta sotto il composer e in linea: parte li (D-C1)', () => {
		const decision = chooseTaskStart(crossed(), undefined, 'local', HERE, 'local');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'selected');
	});

	it('copia scelta sull altra macchina e in linea: parte la', () => {
		const decision = chooseTaskStart(crossed(), null, 'local', HERE, 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'selected');
	});

	it('copia scelta spenta: vale D-T1, il lavoro non si blocca', () => {
		const list = crossed();
		list[1]!.online = false;
		list[1]!.autoDispatch = false;
		const decision = chooseTaskStart(list, undefined, 'local', HERE, 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
	});

	it('copia scelta incompatibile: non e un via libera, vale D-T1 (F13)', () => {
		const list = crossed();
		list[1]!.compatible = false;
		const decision = chooseTaskStart(list, undefined, 'local', HERE, 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
	});

	it('l assegnazione esplicita resta autoritativa (R-MI-75)', () => {
		const decision = chooseTaskStart(crossed(), 'pc-uuid', 'local', HERE, 'local');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.reason : '', 'assigned');
	});

	it('assegnata ma incompatibile: stato esplicito, non «spenta» (F13)', () => {
		const list = crossed();
		list[1]!.compatible = false;
		const decision = chooseTaskStart(list, 'pc-uuid', 'local', HERE);
		assert.equal(decision?.kind, 'unavailable');
		assert.equal(decision?.kind === 'unavailable' ? decision.incompatible : false, true);
		assert.equal(decision?.kind === 'unavailable' ? decision.reason : '', 'assigned');
	});

	it('avvio ancorato: il ricevente esegue su di se, senza un secondo run_task', () => {
		// Il ricevente di un `run_task` (anchorHere) non rivaluta fra le copie:
		// questa prova fissa la regola che lo sostituisce — il suo id vale la
		// sua copia anche quando l'altra e' l'ultima usata e il titolare, quindi
		// non nasce nessun comando verso il peer.
		const decision = chooseTaskStart(crossed(), null, 'local', HERE, HERE[1]);
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'local');
		assert.equal(decision?.kind === 'copy' ? Boolean(decision.copy.self) : false, true);
	});

	it('ricevente senza copia propria: la copia scelta non trova posto, valgono le regole di sempre', () => {
		// Ancorare non inventa una copia: senza la tessera locale l'id scelto
		// non risolve e restano titolare, ultima usata e ripiego.
		const list = [copy('pc-uuid', { lastUsed: 20 })];
		const decision = chooseTaskStart(list, null, 'mac-uuid', HERE, 'mac-uuid');
		assert.equal(decision?.kind === 'copy' ? decision.copy.machineId : '', 'pc-uuid');
	});
});
