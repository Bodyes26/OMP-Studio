import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	claimsForKey,
	decideExecutionGuard,
	executionBranch,
	executionKey,
	executionProjectKey,
	makeClaim,
	mergeChoices,
	openConflicts,
	raceWinner,
	validChoiceForKey,
	type ExecutionChoice,
	type ExecutionClaim,
	type GuardSnapshot
} from '../src/lib/stores/executionGuard.ts';
import {
	createExecutionGuardStore,
	type ExecutionGuardHost,
	type GuardAction
} from '../src/lib/stores/executionGuardStore.svelte.ts';

const PROJECT = 'origin:acme/app';
const KEY = executionKey(PROJECT, 'main');

function claim(over: Partial<ExecutionClaim> & { id: string; machineId: string }): ExecutionClaim {
	return makeClaim({
		projectKey: PROJECT,
		branch: 'main',
		laneId: 'main',
		sessionId: null,
		title: 'lavoro',
		startedAt: 10,
		...over
	});
}

function snapshot(revision: number, claims: ExecutionClaim[], choices: ExecutionChoice[] = []): GuardSnapshot {
	return { revision, claims: [...claims].sort((a, b) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id)), choices };
}

describe('executionGuard: chiave e decisioni pure', () => {
	it('lo stesso repository con percorsi diversi ha la stessa chiave progetto; rami diversi restano distinti', () => {
		const mac = executionProjectKey({
			canonicalPath: '/Users/maurizio/app',
			identity: { repoSlug: 'acme/app' }
		});
		const win = executionProjectKey({
			canonicalPath: 'C:\\dev\\app',
			identity: { repoSlug: 'Acme/App' }
		});
		assert.equal(mac, win);
		assert.equal(executionKey(mac, 'main'), executionKey(win, 'main'));
		assert.notEqual(executionKey(mac, 'main'), executionKey(win, 'feature/x'));
		// Senza origin ne' primo commit resta il percorso: non si inventa un'unione.
		const local = executionProjectKey({ canonicalPath: '/tmp/uno', identity: null });
		assert.match(local, /^path:/);
		assert.equal(executionBranch('  '), 'main');
	});

	it('senza reclami il ramo e libero', () => {
		const decision = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'mac',
			claims: [],
			online: { mac: true, win: true },
			mode: 'task'
		});
		assert.deepEqual(decision, { kind: 'allow' });
	});

	it('continuare la sessione gia al lavoro e riuso; un task nuovo sullo stesso ramo aspetta', () => {
		const active = claim({ id: 'exec:mac:k:main', machineId: 'mac', sessionId: 's1' });
		const continuation = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'mac',
			claims: [active],
			online: { mac: true, win: true },
			mode: 'session',
			target: { machineId: 'mac', laneId: 'main', sessionId: 's1' }
		});
		assert.equal(continuation.kind, 'reuse');
		assert.equal(continuation.kind === 'reuse' ? continuation.sameTarget : null, true);

		const task = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'mac',
			claims: [active],
			online: { mac: true, win: true },
			mode: 'task',
			target: { machineId: 'mac', laneId: 'main', sessionId: 's1' }
		});
		assert.equal(task.kind, 'busy');
		assert.equal(task.kind === 'busy' ? task.execution.id : null, active.id);
	});

	it('un ramo diverso continua a lavorare in parallelo', () => {
		const active = claim({ id: 'exec:mac:main', machineId: 'mac' });
		const decision = decideExecutionGuard({
			key: executionKey(PROJECT, 'feature/x'),
			selfMachineId: 'win',
			claims: [active],
			online: { mac: true, win: true },
			mode: 'task'
		});
		assert.deepEqual(decision, { kind: 'allow' });
	});

	it('un lavoro attivo su una macchina spenta non rende libero il ramo: serve conferma esplicita', () => {
		const active = claim({ id: 'exec:mac:main', machineId: 'mac', machineName: 'Mac' });
		const offline = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [active],
			online: { mac: false, win: true },
			mode: 'session',
			target: { machineId: 'win', laneId: 'main' }
		});
		assert.equal(offline.kind, 'offline');
		assert.deepEqual(offline.kind === 'offline' ? offline.machines : [], ['mac']);

		const forced = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [active],
			online: { mac: false, win: true },
			mode: 'session',
			target: { machineId: 'win', laneId: 'main' },
			force: true
		});
		assert.equal(forced.kind, 'allow');
		assert.equal(forced.kind === 'allow' ? forced.forced : null, true);
	});

	it('nessuna forzatura con attivita remota confermata', () => {
		const active = claim({ id: 'exec:mac:main', machineId: 'mac' });
		const decision = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [active],
			online: { mac: true, win: true },
			mode: 'task',
			force: true
		});
		assert.equal(decision.kind, 'busy');
	});

	it('due lavori attivi sullo stesso ramo bloccano gli avvii finche non si sceglie', () => {
		const a = claim({ id: 'exec:mac:main', machineId: 'mac', startedAt: 10, forced: true });
		const b = claim({ id: 'exec:win:main', machineId: 'win', startedAt: 12, forced: true });
		const conflict = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [a, b],
			online: { mac: true, win: true },
			mode: 'task'
		});
		assert.equal(conflict.kind, 'conflict');
		assert.equal(conflict.kind === 'conflict' ? conflict.executions.length : 0, 2);
		const open = openConflicts([a, b], []);
		assert.equal(open.length, 1);
		assert.deepEqual(open[0].executions.map((entry) => entry.id).sort(), [a.id, b.id]);

		const choice: ExecutionChoice = { key: KEY, executionId: b.id, chosenAt: 20, machineId: 'win' };
		assert.equal(validChoiceForKey([choice], KEY, [a, { ...b, startedAt: 21 }]), null);
		assert.equal(validChoiceForKey([choice], KEY, [a, b])?.executionId, b.id);
		const after = decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [a, b],
			online: { mac: true, win: true },
			choices: [choice],
			mode: 'session',
			target: { machineId: 'win', laneId: 'main' }
		});
		assert.equal(after.kind, 'reuse');
		assert.equal(after.kind === 'reuse' ? after.execution.id : null, b.id);
		assert.equal(openConflicts([a, b], [choice]).length, 0);
		// La scelta di un lavoro terminato non vale piu': il conflitto riapre.
		assert.equal(validChoiceForKey([choice], KEY, [a]), null);
		assert.equal(decideExecutionGuard({
			key: KEY,
			selfMachineId: 'win',
			claims: [a],
			online: { mac: true, win: true },
			choices: [choice],
			mode: 'task'
		}).kind, 'busy');
	});

	it('la scelta piu recente vince e la corsa simultanea ha un solo vincitore uguale ovunque', () => {
		const merged = mergeChoices([], [
			{ key: KEY, executionId: 'a', chosenAt: 10 },
			{ key: KEY, executionId: 'b', chosenAt: 5 },
			{ key: KEY, executionId: 'c', chosenAt: 10 }
		]);
		assert.equal(merged[KEY].executionId, 'c');

		const first = claim({ id: 'exec:mac:main', machineId: 'mac', startedAt: 50 });
		const second = claim({ id: 'exec:win:main', machineId: 'win', startedAt: 50 });
		const fromMac = raceWinner([first, second], KEY, first.id);
		const fromWin = raceWinner([first, second], KEY, second.id);
		assert.equal(fromMac.winner?.id, 'exec:mac:main');
		assert.equal(fromWin.winner?.id, 'exec:mac:main');
		assert.equal(fromMac.won, true);
		assert.equal(fromWin.won, false);
		assert.equal(claimsForKey([first, claim({ id: 'other', machineId: 'win', branch: 'feature' })], KEY).length, 1);
	});
});

/** Rete finta: ogni macchina ha il proprio registro, come `link/guard.rs`. */
interface Hub {
	local: ExecutionClaim[];
	remote: Map<string, ExecutionClaim[]>;
	choices: Map<string, ExecutionChoice>;
	revision: number;
}

function newHub(): Hub {
	return { local: [], remote: new Map(), choices: new Map(), revision: 0 };
}

function hubSnapshot(hub: Hub): GuardSnapshot {
	hub.revision += 1;
	return snapshot(
		hub.revision,
		[...hub.local, ...[...hub.remote.values()].flat()],
		[...hub.choices.values()]
	);
}

function applySync(hub: Hub, claims: ExecutionClaim[], choices: ExecutionChoice[] | undefined, replaceLocal: boolean | string): void {
	if (replaceLocal === true) hub.local = [...claims];
	else if (typeof replaceLocal === 'string') {
		if (claims.length === 0) hub.remote.delete(replaceLocal);
		else hub.remote.set(replaceLocal, [...claims]);
	}
	for (const choice of choices ?? []) {
		const known = hub.choices.get(choice.key);
		if (!known || choice.chosenAt > known.chosenAt ||
			(choice.chosenAt === known.chosenAt && choice.executionId > known.executionId)) {
			hub.choices.set(choice.key, choice);
		}
	}
}

function applyChoose(hub: Hub, choice: ExecutionChoice): void {
	const known = hub.choices.get(choice.key);
	if (!known || choice.chosenAt > known.chosenAt ||
		(choice.chosenAt === known.chosenAt && choice.executionId > known.executionId)) {
		hub.choices.set(choice.key, choice);
	}
}

/**
 * Costruisce lo host di una macchina collegata all'hub condiviso. `send(null)`
 * tocca il registro locale; `send(peer)` tocca quello del peer e ne restituisce
 * lo snapshot, come una richiesta `link_host_action` verso quella macchina.
 */
function makeHost(
	machineId: string,
	hubs: Record<string, Hub>,
	options: {
		online?: string[] | (() => string[]);
		hostClaims?: () => ExecutionClaim[];
		providerClaims?: () => ExecutionClaim[];
	} = {}
): ExecutionGuardHost {
	return {
		selfMachineId: () => machineId,
		onlineMachines: () => {
			const online = typeof options.online === 'function' ? options.online() : options.online ?? [];
			return Object.fromEntries(online.map((id) => [id, true]));
		},
		localClaims: () => options.providerClaims?.() ?? [],
		hostClaims: () => options.hostClaims?.() ?? [],
		hostChoices: () => [],
		machineName: (id) => (id === 'mac' ? 'Mac Studio' : id === 'win' ? 'PIE-CN' : id),
		async send(machine: string | null, action: GuardAction): Promise<GuardSnapshot> {
			const target = machine ?? machineId;
			const hub = hubs[target];
			if (!hub) throw new Error('machine_unreachable');
			if (action.op === 'state') return hubSnapshot(hub);
			if (action.op === 'sync') {
				if (machine === null) applySync(hub, action.claims, action.choices, true);
				else applySync(hub, action.claims, action.choices, machineId);
				return hubSnapshot(hub);
			}
			applyChoose(hub, action.choice);
			return hubSnapshot(hub);
		}
	};
}

async function settle(): Promise<void> {
	for (let index = 0; index < 6; index++) await Promise.resolve();
}

describe('executionGuardStore: avvii simultanei, coda, offline e conflitto', () => {
	it('due copie che avviano insieme lo stesso ramo lasciano partire un solo agente', async () => {
		const hubs = { mac: newHub(), win: newHub() };
		const storeMac = createExecutionGuardStore();
		const storeWin = createExecutionGuardStore();
		storeMac.configure(makeHost('mac', hubs, { online: ['win'] }));
		storeWin.configure(makeHost('win', hubs, { online: ['mac'] }));
		const [mac, win] = await Promise.all([
			storeMac.acquire({
				claim: claim({ id: 'exec:mac:k:main', machineId: 'mac', startedAt: 0 }),
				mode: 'task'
			}),
			storeWin.acquire({
				claim: claim({ id: 'exec:win:k:main', machineId: 'win', startedAt: 0 }),
				mode: 'task'
			})
		]);
		const outcomes = [mac.kind, win.kind].sort();
		assert.deepEqual(outcomes, ['acquired', 'blocked']);
		const winner = mac.kind === 'acquired' ? mac : win.kind === 'acquired' ? win : null;
		assert.ok(winner);
		const loserStore = mac.kind === 'acquired' ? storeWin : storeMac;
		const loser = mac.kind === 'acquired' ? win : mac;
		assert.equal(loser.kind, 'blocked');
		assert.ok(loser.kind === 'blocked' && (loser.decision.kind === 'busy' || loser.decision.kind === 'conflict'));
		// Il perdente ha ritirato il proprio reclamo: al giro successivo i
		// registri delle due copie convergono sullo stesso vincitore.
		await Promise.all([storeMac.syncWithPeers(), storeWin.syncWithPeers()]);
		assert.equal(claimsForKey(storeMac.knownClaims(), KEY).length, 1);
		assert.equal(claimsForKey(storeWin.knownClaims(), KEY).length, 1);
		assert.equal(claimsForKey(storeWin.knownClaims(), KEY)[0].id, winner.kind === 'acquired' ? winner.claim.id : '');
		await loserStore.release('exec:non-esiste');
	});

	it('la coda aspetta un lavoro attivo e riparte appena il ramo e libero', async () => {
		const hubs = { mac: newHub() };
		const store = createExecutionGuardStore();
		store.configure(makeHost('mac', hubs));
		const first = await store.acquire({
			claim: claim({ id: 'exec:mac:k:main', machineId: 'mac' }),
			mode: 'task'
		});
		assert.equal(first.kind, 'acquired');
		// Un altro ramo dello stesso progetto continua a lavorare in parallelo.
		const feature = claim({
			id: 'exec:mac:k-feature:main',
			machineId: 'mac',
			branch: 'feature/x',
			startedAt: 11
		});
		const parallel = await store.acquire({ claim: feature, mode: 'task' });
		assert.equal(parallel.kind, 'acquired');
		await store.release(feature.id);
		const second = await store.acquire({
			claim: claim({ id: 'exec:mac:k:main', machineId: 'mac', startedAt: 11 }),
			mode: 'queue'
		});
		assert.equal(second.kind, 'blocked');
		assert.equal(second.kind === 'blocked' ? second.decision.kind : null, 'busy');
		await store.release('exec:mac:k:main');
		const third = await store.acquire({
			claim: claim({ id: 'exec:mac:k:main', machineId: 'mac', startedAt: 12 }),
			mode: 'task'
		});
		assert.equal(third.kind, 'acquired');
	});

	it('un reclamo gia chiuso sull altra macchina non blocca: si chiede conferma prima di rifiutare', async () => {
		const hubs = { mac: newHub(), win: newHub() };
		const finished = claim({ id: 'exec:win:k:main', machineId: 'win' });
		hubs.win.local = [finished];
		const store = createExecutionGuardStore();
		store.configure(makeHost('mac', hubs, { online: ['win'] }));
		await store.syncWithPeers();
		const start = () => store.acquire({ claim: claim({ id: 'exec:mac:k:main', machineId: 'mac' }), mode: 'task' });

		const busy = await start();
		assert.equal(busy.kind === 'blocked' ? busy.decision.kind : null, 'busy', 'il lavoro vero ferma ancora l avvio');

		// Win ha finito, ma l'avviso si e' perso: qui resta il vecchio reclamo.
		hubs.win.local = [];
		assert.equal(store.decide(KEY, null, 'task').kind, 'busy');
		assert.equal((await start()).kind, 'acquired');
	});

	it('il terminale che finisce libera anche la prenotazione iniziale', async () => {
		const store = createExecutionGuardStore();
		store.configure(makeHost('win', { win: newHub() }, { online: [] }));
		const term = claim({ id: 'terminal', machineId: 'win' });
		const start = await store.acquire({ claim: term, mode: 'task' });
		assert.equal(start.kind, 'acquired');
		store.register(term);
		assert.equal(store.decide(KEY, null, 'queue').kind, 'busy');
		await store.release(term.id);
		assert.equal(store.decide(KEY, null, 'queue').kind, 'allow');
	});

	it('con il ramo occupato su una macchina spenta la conferma e esplicita e non automatica', async () => {
		const hubs = { win: newHub() };
		const active = claim({ id: 'exec:mac:k:main', machineId: 'mac', machineName: 'Mac Studio' });
		const store = createExecutionGuardStore();
		store.configure(makeHost('win', hubs, { hostClaims: () => [active], online: [] }));
		const noConfirm = await store.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win' }),
			mode: 'queue'
		});
		assert.equal(noConfirm.kind, 'blocked');
		assert.equal(noConfirm.kind === 'blocked' ? noConfirm.decision.kind : null, 'offline');

		const cancelled = store.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win' }),
			mode: 'session',
			confirmForce: true
		});
		await settle();
		assert.ok(store.forceRequest);
		assert.equal(store.forceRequest?.machineName('mac'), 'Mac Studio');
		store.answerForce(false);
		const refused = await cancelled;
		assert.equal(refused.kind, 'blocked');
		assert.equal(refused.kind === 'blocked' ? refused.decision.kind : null, 'offline');

		const confirmed = store.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win' }),
			mode: 'session',
			confirmForce: true
		});
		await settle();
		assert.ok(store.forceRequest);
		store.answerForce(true);
		const forced = await confirmed;
		assert.equal(forced.kind, 'acquired');
		assert.equal(forced.kind === 'acquired' ? forced.claim.forced : null, true);
		assert.equal(forced.kind === 'acquired' ? forced.forced : null, true);
	});

	it('dopo una forzatura il conflitto nasce al ritorno della macchina e si sceglie quale proseguire', async () => {
		const hubs = { mac: newHub(), win: newHub() };
		const remote = claim({ id: 'exec:mac:k:main', machineId: 'mac', title: 'Sul Mac', startedAt: 10 });
		let onlineMac = false;
		const store = createExecutionGuardStore();
		store.configure(makeHost('win', hubs, {
			online: () => (onlineMac ? ['mac'] : []),
			hostClaims: () => [remote]
		}));
		// Parte forzando in locale: la macchina spenta non rende libero il ramo.
		const forcedRun = store.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win', title: 'Sul PC', startedAt: 0 }),
			mode: 'session',
			confirmForce: true
		});
		await settle();
		assert.ok(store.forceRequest);
		store.answerForce(true);
		const acquired = await forcedRun;
		assert.equal(acquired.kind, 'acquired');
		// Finche' il Mac e' spento non c'e' una scelta da mostrare: il lavoro
		// locale tiene il ramo.
		assert.equal(store.conflicts.length, 0);
		assert.equal(store.decide(KEY, { machineId: 'win', laneId: 'main' }, 'session').kind, 'reuse');
		// Al rientro risultano due lavori attivi: nessun avvio nuovo finche'
		// l'utente non sceglie, e i due lavori restano distinti.
		hubs.mac.local = [remote];
		onlineMac = true;
		assert.equal(store.conflicts.length, 1);
		assert.deepEqual(store.conflicts[0].executions.map((entry) => entry.title).sort(), ['Sul Mac', 'Sul PC']);
		const blocked = await store.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win', startedAt: 20 }),
			mode: 'task'
		});
		assert.equal(blocked.kind, 'blocked');
		assert.equal(blocked.kind === 'blocked' ? blocked.decision.kind : null, 'conflict');
		await store.choose(KEY, remote.id);
		assert.equal(store.conflicts.length, 0);
		assert.equal(store.chosenFor(KEY)?.id, remote.id);
		assert.equal(store.decide(KEY, { machineId: 'win', laneId: 'main' }, 'task').kind, 'busy');
	});

	it('dopo una forzatura due lavori attivi si distinguono e l utente sceglie quale proseguire', async () => {
		const hubs = { mac: newHub(), win: newHub() };
		const a = claim({ id: 'exec:mac:k:main', machineId: 'mac', title: 'Sul Mac', startedAt: 10, forced: true });
		const b = claim({ id: 'exec:win:k:main', machineId: 'win', title: 'Sul PC', startedAt: 12, forced: true });
		hubs.mac.local = [a];
		hubs.win.local = [b];
		const storeMac = createExecutionGuardStore();
		const storeWin = createExecutionGuardStore();
		storeMac.configure(makeHost('mac', hubs, {
			online: ['win'],
			hostClaims: () => [b],
			providerClaims: () => [a]
		}));
		storeWin.configure(makeHost('win', hubs, {
			online: ['mac'],
			hostClaims: () => [a],
			providerClaims: () => [b]
		}));
		assert.equal(storeMac.conflicts.length, 1);
		const conflict = storeMac.conflicts[0];
		assert.deepEqual(conflict.executions.map((entry) => entry.title).sort(), ['Sul Mac', 'Sul PC']);
		const blocked = await storeMac.acquire({
			claim: claim({ id: 'exec:mac:k:main', machineId: 'mac', startedAt: 13 }),
			mode: 'task'
		});
		assert.equal(blocked.kind, 'blocked');
		assert.equal(blocked.kind === 'blocked' ? blocked.decision.kind : null, 'conflict');

		const choice = await storeMac.choose(KEY, b.id);
		assert.equal(choice?.executionId, b.id);
		assert.equal(storeMac.conflicts.length, 0);
		assert.equal(storeMac.chosenFor(KEY)?.id, b.id);
		assert.equal(await storeMac.choose(KEY, 'non-esiste'), null);
		// Continuare il lavoro scelto e riuso; un altro task nuovo resta bloccato.
		const reuse = await storeMac.acquire({
			claim: claim({ id: 'exec:win:k:main', machineId: 'win', startedAt: 20 }),
			target: { machineId: 'win', laneId: 'main' },
			mode: 'session'
		});
		assert.equal(reuse.kind, 'reuse');
		assert.equal(reuse.kind === 'reuse' ? reuse.execution.id : null, b.id);
		const newTask = await storeMac.acquire({
			claim: claim({ id: 'exec:mac:k:main', machineId: 'mac', startedAt: 21 }),
			mode: 'task'
		});
		assert.equal(newTask.kind, 'blocked');
	});
});
