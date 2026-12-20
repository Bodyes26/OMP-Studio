// RAM-026: la Home propone di riprendere l'ultima sessione interrotta.
// Il segnale viene dal transcript persistito (ruolo e stopReason), mai dal
// titolo; un turno concluso o una sessione viva al lavoro non suggeriscono nulla.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	INTERRUPTED_TAIL_LIMIT,
	RESUME_INTERRUPTED_EVENT,
	classifySessionTail,
	detectInterruptedSession,
	dispatchResumeInterrupted,
	type InterruptedSessionDeps,
	type InterruptedSessionQuery
} from '../src/lib/agent/interruptedSession.ts';
import type { SessionEntry } from '../src/lib/agent/sessionsList.ts';

const NOW = 1_797_760_000_000;

function entry(id: string, created_at: number, overrides: Partial<SessionEntry> = {}): SessionEntry {
	return { id, title: `Sessione ${id}`, prompt: `Richiesta ${id}`, created_at, ...overrides };
}

function user(ts = NOW, role = 'user') {
	return { type: 'message', role, timestamp: ts, content: [{ type: 'text', text: 'fai qualcosa' }] };
}

function assistant(stopReason: string | undefined, ts = NOW, content = [{ type: 'text', text: 'fatto' }]) {
	return { type: 'message', role: 'assistant', stopReason, timestamp: ts, content };
}

function toolResult(ts = NOW) {
	return { type: 'message', role: 'toolResult', timestamp: ts, content: [{ type: 'text', text: 'output' }] };
}

function custom(customType: string, timestamp = new Date(NOW).toISOString()) {
	return { type: 'custom', customType, timestamp, data: {} };
}

function query(overrides: Partial<InterruptedSessionQuery> = {}): InterruptedSessionQuery {
	return {
		projectId: 'progetto-1',
		laneId: 'main',
		projectPath: '/progetto',
		machineId: 'local',
		...overrides
	};
}

function harness(
	sessions: SessionEntry[],
	tails: Record<string, readonly unknown[]>,
	options: { failures?: string[]; order?: string[] } = {}
) {
	const order = options.order ?? [];
	const failures = new Set(options.failures ?? []);
	const calls: { method: string; sessionId?: string; tailLimit?: number }[] = [];
	const deps: InterruptedSessionDeps = {
		listSessions: async (projectPath, machineId) => {
			calls.push({ method: `list:${projectPath}:${machineId}` });
			order.push('list');
			return sessions;
		},
		readTail: async (_projectPath, sessionId, _machineId, knownWorktreePaths) => {
			calls.push({ method: 'read', sessionId });
			order.push(`read:${sessionId}:${knownWorktreePaths.length}`);
			if (failures.has(sessionId)) throw new Error('transcript assente');
			return tails[sessionId] ?? [];
		}
	};
	return { deps, calls, order };
}

describe('classifySessionTail — segnali del transcript', () => {
	it('un turno chiuso con stop resta concluso anche dopo i record di servizio', () => {
		const verdict = classifySessionTail([
			user(),
			assistant('stop', NOW + 10),
			custom('session_exit'),
			custom('session_activation')
		]);
		assert.deepEqual(verdict, { state: 'completed', at: NOW + 10 });
	});

	it('un turno chiuso con errore è concluso: niente ripresa automatica', () => {
		assert.deepEqual(classifySessionTail([user(), assistant('error', NOW + 5)]), {
			state: 'completed',
			at: NOW + 5
		});
	});

	it('assistente interrotto dall’utente (aborted) o a metà tool loop è interruzione', () => {
		assert.deepEqual(classifySessionTail([user(), assistant('aborted', NOW + 3)]), {
			state: 'interrupted',
			at: NOW + 3
		});
		assert.deepEqual(classifySessionTail([user(), assistant('toolUse', NOW + 4), toolResult(NOW + 5)]), {
			state: 'interrupted',
			at: NOW + 5
		});
		assert.equal(classifySessionTail([user(), assistant('toolUse', NOW + 4)]).state, 'interrupted');
	});

	it('una richiesta utente senza risposta o un toolResult finale sono interruzioni', () => {
		assert.deepEqual(classifySessionTail([user(NOW + 1), custom('session_exit')]), {
			state: 'interrupted',
			at: NOW + 1
		});
		assert.deepEqual(
			classifySessionTail([
				user(NOW),
				assistant('toolUse', NOW + 2, [{ type: 'toolCall', id: 't1', name: 'read', arguments: {} }]),
				toolResult(NOW + 3)
			]),
			{ state: 'interrupted', at: NOW + 3 }
		);
	});

	it('accetta timestamp ISO dei record e non guarda il titolo o i campi testuali', () => {
		const verdict = classifySessionTail([
			{ role: 'user', timestamp: new Date(NOW).toISOString(), content: 'x' },
			{
				role: 'assistant',
				stopReason: 'aborted',
				timestamp: new Date(NOW + 60_000).toISOString(),
				content: [{ type: 'text', text: 'Riprendi ultima sessione interrotta' }]
			}
		]);
		assert.deepEqual(verdict, { state: 'interrupted', at: NOW + 60_000 });
	});

	it('sessione vuota o solo metadati non è un lavoro da riprendere', () => {
		assert.deepEqual(classifySessionTail([]), { state: 'empty', at: null });
		assert.deepEqual(classifySessionTail([custom('session_exit'), { type: 'model_usage' }]), {
			state: 'empty',
			at: null
		});
	});

	it('un assistente senza stopReason riconoscibile non viene indovinato', () => {
		assert.equal(classifySessionTail([user(), assistant(undefined)]).state, 'unknown');
		assert.equal(
			classifySessionTail([user(), assistant(undefined, NOW, [{ type: 'toolCall', id: 't', name: 'read', arguments: {} }])]).state,
			'interrupted',
			'un toolCall senza stopReason è comunque un turno sospeso'
		);
	});
});

describe('detectInterruptedSession — ultima sessione della corsia', () => {
	it('propone l’ultima sessione interrotta con i dati per il guscio', async () => {
		const sessions = [entry('vecchia', 100), entry('ultima', 200, { title: 'Unire Git e sessioni' })];
		const { deps, order } = harness(sessions, {
			vecchia: [user(), assistant('stop', NOW - 5000)],
			ultima: [user(), assistant('aborted', NOW + 42)]
		});
		const result = await detectInterruptedSession(query(), deps);
		assert.deepEqual(result, {
			projectId: 'progetto-1',
			laneId: 'main',
			sessionId: 'ultima',
			title: 'Unire Git e sessioni',
			prompt: 'Richiesta ultima',
			interruptedAt: NOW + 42
		});
		assert.deepEqual(order, ['list', 'read:ultima:0'], 'si ferma alla prima sessione con messaggi');
	});

	it('a lavoro concluso non suggerisce nemmeno una sessione interrotta più vecchia', async () => {
		const sessions = [entry('interrotta-vecchia', 100), entry('conclusa', 200)];
		const { deps, calls } = harness(sessions, {
			'interrotta-vecchia': [user(), assistant('aborted', NOW)],
			conclusa: [user(), assistant('stop', NOW + 10)]
		});
		assert.equal(await detectInterruptedSession(query(), deps), null);
		assert.equal(calls.filter((call) => call.method === 'read').length, 1);
	});

	it('salta la sessione vuota appena aperta e guarda la precedente', async () => {
		const sessions = [entry('nuova', 300), entry('precedente', 200), entry('vecchia', 100)];
		const { deps, calls } = harness(sessions, {
			nuova: [],
			precedente: [user(), assistant('aborted', NOW + 7)],
			vecchia: [user(), assistant('stop', NOW)]
		});
		const result = await detectInterruptedSession(query(), deps);
		assert.equal(result?.sessionId, 'precedente');
		assert.deepEqual(calls.filter((call) => call.method === 'read').map((call) => call.sessionId), [
			'nuova',
			'precedente'
		]);
	});

	it('esclude la sessione corrente e rispetta l’ordine per creazione', async () => {
		const sessions = [entry('corrente', 400), entry('viva', 300), entry('aperta', 200)];
		const { deps, calls } = harness(sessions, {
			viva: [user(), assistant('aborted', NOW)],
			aperta: [user(), assistant('aborted', NOW + 1)]
		});
		const result = await detectInterruptedSession(
			query({ excludeSessionIds: ['corrente'] }),
			deps
		);
		assert.equal(result?.sessionId, 'viva');
		assert.deepEqual(calls.filter((call) => call.method === 'read').map((call) => call.sessionId), ['viva']);
	});

	it('una sessione viva al lavoro non è un’interruzione e ferma il suggerimento', async () => {
		const sessions = [entry('viva', 300), entry('vecchia', 200)];
		const { deps, calls } = harness(sessions, {
			viva: [user(), assistant('toolUse', NOW)],
			vecchia: [user(), assistant('aborted', NOW)]
		});
		const result = await detectInterruptedSession(
			query({ isBusy: (id) => id === 'viva' }),
			deps
		);
		assert.equal(result, null);
		assert.equal(calls.some((call) => call.method === 'read'), false);
	});

	it('un transcript illeggibile non fa indovinare una sessione più vecchia', async () => {
		const sessions = [entry('mancante', 300), entry('interrotta', 200)];
		const { deps } = harness(
			sessions,
			{ interrotta: [user(), assistant('aborted', NOW)] },
			{ failures: ['mancante'] }
		);
		assert.equal(await detectInterruptedSession(query(), deps), null);
	});

	it('errore nell’elenco sessioni: nessun suggerimento', async () => {
		const deps: InterruptedSessionDeps = {
			listSessions: async () => {
				throw new Error('backend non disponibile');
			},
			readTail: async () => []
		};
		assert.equal(await detectInterruptedSession(query(), deps), null);
	});

	it('usa il progetto, la corsia e la coda di lettura configurati', async () => {
		const sessions = [entry('id-1', 10)];
		const { deps, calls } = harness(sessions, { 'id-1': [user(), assistant('aborted', NOW)] });
		const result = await detectInterruptedSession(
			query({ projectId: 'p-2', laneId: 'lane-wt', projectPath: '/wt-1', machineId: 'pc' }),
			deps
		);
		assert.equal(result?.projectId, 'p-2');
		assert.equal(result?.laneId, 'lane-wt');
		assert.equal(result?.sessionId, 'id-1');
		assert.equal(calls[0].method, 'list:/wt-1:pc');
		assert.ok(INTERRUPTED_TAIL_LIMIT >= 2);
	});
});

describe('dispatchResumeInterrupted — contratto col guscio', () => {
	it('emette studio-resume-interrupted con il solo dettaglio richiesto', () => {
		const target = new EventTarget();
		let received: CustomEvent | null = null;
		target.addEventListener(RESUME_INTERRUPTED_EVENT, (event) => {
			received = event as CustomEvent;
		});
		const detail = { projectId: 'p1', laneId: 'main', sessionId: 's1' };
		assert.equal(dispatchResumeInterrupted(detail, target), true);
		assert.ok(received);
		assert.equal(received!.type, 'studio-resume-interrupted');
		assert.deepEqual(received!.detail, detail);
		assert.deepEqual(Object.keys(received!.detail).sort(), ['laneId', 'projectId', 'sessionId']);
	});

	it('senza window disponibile non fallisce', () => {
		assert.equal(dispatchResumeInterrupted({ projectId: 'p', laneId: 'main', sessionId: 's' }, undefined), false);
	});
});
