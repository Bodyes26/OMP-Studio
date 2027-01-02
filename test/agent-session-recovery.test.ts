/**
 * Regressioni della sessione agente (fetta S4 del piano di polish).
 *
 * Ognuno di questi casi e' un difetto vero osservato nei log: insediamento che
 * salta lo storico per un comando accessorio, ricostruzione superata che scrive
 * nella sessione nuova, compattazione automatica che fa sparire il testo in
 * streaming, risposta a una domanda scaduta consegnata a quella nuova, Stop
 * seguito da un `agent_end` tardivo contato come turno concluso, task perso
 * quando la chat si chiude durante l'insediamento.
 *
 * Il tempo e' controllato: i timer della sessione sono finti (`mock.timers`) e
 * l'attesa e' su una condizione vera, mai su una durata indovinata.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);
// L'import statico precederebbe la registrazione del compilatore delle rune.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { linkStore } = await import('../src/lib/backend/link.svelte.ts');
const { SessionRegistry } = await import('../src/lib/agent/sessionRegistry.ts');
const { PromptBus, promptBus } = await import('../src/lib/agent/promptBus.ts');
const { isExpectedTransportError } = await import('../src/lib/agent/transportErrors.ts');
const { projectStore } = await import('../src/lib/stores/projects.svelte.ts');
const { executionGuardStore } = await import('../src/lib/stores/executionGuardStore.svelte.ts');

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

/** Lascia girare le promesse in sospeso senza attendere il tempo vero. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Attende che una condizione diverta vera: nessuna durata indovinata. */
async function until(predicate: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (predicate()) return;
		await flush();
	}
	assert.ok(predicate(), label);
}

function deferred<T>() {
	return Promise.withResolvers<T>();
}

/** Client finto: le risposte si decidono per comando, i frame si emettono a mano. */
class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	sent: string[] = [];
	/** Sessioni chieste a `open`: serve alle prove sulla ripresa superata. */
	opened: (string | null)[] = [];
	pageResponder: () => Promise<{ messages?: unknown[]; totalMessages?: number }> = async () => ({ messages: [] });
	subagentsResponder: () => Promise<{ subagents?: unknown[] }> = async () => ({ subagents: [] });
	failSubscriptions = 0;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: { type: string }): Promise<T> {
		this.sent.push(command.type);
		if (command.type === 'get_messages_page') return (await this.pageResponder()) as T;
		if (command.type === 'get_state') return { sessionId: 'S', isStreaming: false } as T;
		if (command.type === 'get_subagents') return (await this.subagentsResponder()) as T;
		if (command.type === 'set_subagent_subscription' && this.failSubscriptions > 0) {
			this.failSubscriptions -= 1;
			throw new Error('No response to "set_subagent_subscription" within 8s');
		}
		return {} as T;
	}

	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async open(_cwd: string, resume?: string | null) {
		this.opened.push(resume ?? null);
		this.isOpen = true;
	}
	async abort() {}
	async forceKill() {}
	async close() {}
	markExited() {}
}

type Session = InstanceType<typeof AgentSession>;

function openSession(cwd: string): { session: Session; client: FakeClient } {
	const client = new FakeClient();
	const session = new AgentSession({ cwd, client: client as unknown as OmpRpcClient });
	return { session, client };
}

describe('OMP-08: ripartizione del contesto', () => {
	async function probe(state: Record<string, unknown>) {
		const { session, client } = openSession('/work/contesto');
		const sent: string[] = [];
		client.send = async (command: { type: string }) => {
			sent.push(command.type);
			if (command.type === 'get_state') return { sessionId: 'S', isStreaming: false, ...state } as never;
			if (command.type === 'get_context_breakdown') {
				return {
					contextWindow: 1000, usedTokens: 100, autoCompactBufferTokens: 200, freeTokens: 700,
					categories: [{ id: 'user-messages', label: 'User messages', tokens: 100 }]
				} as never;
			}
			if (command.type === 'prompt') {
				client.emit({ type: 'command_output', text: 'Context window: 1000 tokens (10% used)\n  Messages         [█] 10%  100 tokens' });
				return { agentInvoked: false } as never;
			}
			return {} as never;
		};
		await session.refreshState();
		session.isReady = true;
		session.isAttached = true;
		session.availableCommands = [{ name: 'context' }] as never;
		sent.length = 0;
		await session.refreshContextReport();
		return { session, sent };
	}

	it('con omp 19.9 legge i dati strutturati, la soglia e il preset', async () => {
		const { session, sent } = await probe({
			modelPresets: { names: ['review'], active: 'review' },
			compactionBoundaries: { thresholdPercent: 80, speculationPercent: null }
		});
		assert.deepEqual(sent, ['get_context_breakdown']);
		assert.equal(session.currentContextReport?.categories[0].id, 'userMessages');
		assert.equal(session.activePreset, 'review');
		assert.equal(session.compactionBoundaries?.thresholdPercent, 80);
	});

	it('con un motore precedente resta /context e la soglia non si inventa', async () => {
		const { session, sent } = await probe({});
		assert.deepEqual(sent, ['prompt']);
		assert.equal(session.currentContextReport?.categories[0].id, 'messages');
		assert.equal(session.activePreset, null);
		assert.equal(session.compactionBoundaries, undefined);
	});
});

describe('OMP-01: attività della sessione', () => {
	const phases = [{ name: 'Test', tasks: [{ content: 'Smoke', status: 'pending' as const }] }];

	it('un evento completo supera una lettura in volo senza duplicare le fasi', async () => {
		const { session, client } = openSession('/work/todos');
		const stale = deferred<unknown>();
		client.send = () => stale.promise as Promise<never>;
		const pending = session.refreshState();
		client.emit({ type: 'todo_updated', phases });
		client.emit({ type: 'todo_updated', phases });
		stale.resolve({ sessionId: 'S', todoPhases: [] });
		await pending;
		assert.deepEqual(session.todoPhases, phases);
		for (const status of ['completed', 'abandoned'] as const) {
			session.todoReminder = { attempt: 1, max: 2 };
			client.emit({ type: 'todo_updated', phases: [{ name: 'Test', tasks: [{ content: 'Smoke', status }] }] });
			assert.equal(session.todoReminder, null);
			assert.equal(session.todoPhases[0].tasks[0].status, status);
		}
		client.emit({ type: 'todo_updated', phases: [] });
		assert.deepEqual(session.todoPhases, []);
	});

	it('OMP-11: una regola scattata compare con il suo nome', () => {
		const { session, client } = openSession('/work/rules');
		client.emit({
			type: 'ttsr_triggered',
			rules: [
				{ name: 'ts-no-any', path: 'builtin:ts-no-any', content: 'Never use any' },
				{ name: 'ts-import-type', path: 'builtin:ts-import-type', content: 'Use import type' }
			]
		});
		const rows = session.entries.filter((entry) => entry.kind === 'ttsr');
		assert.deepEqual(rows.map((row) => row.rules), [['ts-no-any', 'ts-import-type']]);
	});

	it('non torna alla chat precedente se due letture si concludono in ordine inverso', async () => {
		const { session, client } = openSession('/work/todos');
		const stale = deferred<unknown>();
		client.send = () => stale.promise as Promise<never>;
		const pending = session.refreshState();
		client.send = async () => ({ sessionId: 'new', todoPhases: [] }) as never;
		await session.refreshState();
		stale.resolve({ sessionId: 'old', todoPhases: phases });
		await pending;
		assert.equal(session.sessionId, 'new');
		assert.deepEqual(session.todoPhases, []);
	});

	it('ripristina le attività da get_state ma non dopo una cancellazione o un cambio motore', async () => {
		const { session, client } = openSession('/work/todos');
		client.send = async () => ({ sessionId: 'S', todoPhases: phases }) as never;
		for (const type of ['todo_auto_clear', 'studio_rebind']) {
			await session.refreshState();
			assert.deepEqual(session.todoPhases, phases);
			const pending = session.refreshState();
			client.emit({ type });
			await pending;
			assert.deepEqual(session.todoPhases, []);
		}
	});
});

const userTexts = (session: Session) =>
	session.entries.filter((entry) => entry.kind === 'user').map((entry) => (entry as { content: string }).content);

const assistantTexts = (session: Session) =>
	session.entries
		.filter((entry) => entry.kind === 'assistant')
		.map((entry) => (entry as { blocks: { text: string }[] }).blocks.map((block) => block.text).join(''));

describe('R-MI-07: Windows segue il processo del Mac', () => {
	it('dopo exit aspetta la stessa corsia online e ricostruisce turno e storico senza rilanciare il prompt', async (t) => {
		const machine = 'mac-test';
		const client = new FakeClient();
		const session = new AgentSession({ machineId: machine, projectKey: 'site', cwd: '/work/site', client: client as unknown as OmpRpcClient });
		const previousPeers = linkStore.status.peers;
		t.after(() => {
			linkStore.status.peers = previousPeers;
			delete linkStore.hosts[machine];
			delete linkStore.responded[machine];
		});
		linkStore.status.peers = [{ id: machine, online: true } as typeof previousPeers[number]];
		const live = { projectId: 'site', laneId: 'main', rpcId: 8, sessionId: 'S' };
		linkStore.hosts[machine] = { sessions: [live] } as typeof linkStore.hosts[string];
		client.isOpen = false;
		client.emit({ type: 'studio_exit', code: 0, stderr: [] });
		assert.equal(session.exited, true);
		await session.recoverRemoteExit();
		linkStore.responded[machine] = true;
		linkStore.hosts[machine].sessions = [{ ...live, laneId: 'other' }, { ...live, projectId: 'other' }, { ...live, rpcId: null }];
		await session.recoverRemoteExit();
		assert.deepEqual(client.opened, []);
		linkStore.hosts[machine].sessions = [live];
		client.pageResponder = async () => ({ messages: [{ role: 'user', content: 'lavoro sul Mac', timestamp: 1 }] });
		const original = client.send.bind(client);
		client.send = async (command: { type: string }) => command.type === 'get_state'
			? { sessionId: 'S', isStreaming: true } as never : original(command);
		let attached: number | undefined;
		const open = client.open.bind(client);
		client.open = async (cwd, resume, opts?: { attachRpcId?: number }) => {
			attached = opts?.attachRpcId;
			await open(cwd, resume);
		};
		await Promise.all([session.recoverRemoteExit(), session.recoverRemoteExit()]);
		assert.equal(attached, 8);
		assert.deepEqual(client.opened, [null]);
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && userTexts(session).length > 0, 'la chat remota deve tornare visibile');
		assert.equal(session.exited, false);
		assert.equal(session.isStreaming, true);
		assert.equal(session.agentState, 'working');
		assert.deepEqual(userTexts(session), ['lavoro sul Mac']);
		assert.ok(!session.entries.some((entry) => entry.kind === 'notice'));
		assert.ok(!client.sent.includes('prompt'));
		await session.close();
	});
});

describe('Insediamento (S4-01, S1-rpc-04, S14-06)', () => {
	it('un comando accessorio fallito non salta la ricostruzione dello storico', async () => {
		const { session, client } = openSession('/tmp/attach-accessorio');
		const original = client.send.bind(client);
		client.send = async (command: { type: string }) => {
			if (command.type === 'set_subagent_subscription') {
				client.sent.push(command.type);
				const error = new Error('No response to "set_subagent_subscription" within 8s');
				Object.assign(error, { code: 'timeout' });
				throw error;
			}
			return original(command);
		};
		client.pageResponder = async () => ({ messages: [{ role: 'user', content: 'storico', timestamp: 1 }] });

		client.emit({ type: 'ready' });
		await until(() => session.isAttached && userTexts(session).length > 0, 'la sessione deve insediarsi con lo storico');

		assert.ok(client.sent.includes('get_messages_page'), 'lo storico deve essere stato chiesto comunque');
		assert.deepEqual(userTexts(session), ['storico']);
		// Il comando fallisce sempre: la riaffermazione ha un timer attivo.
		await session.close();
	});
});

describe('Ricostruzione del transcript (S4-04)', () => {
	it('una ricostruzione superata non scrive nella sessione nuova', async () => {
		const { session, client } = openSession('/tmp/rebuild-superata');
		// La prima lettura resta appesa finche' il test non la lascia andare:
		// e' la ricostruzione che verra' superata dal cambio di sessione.
		const firstPage = deferred<{ messages: unknown[] }>();
		let call = 0;
		client.pageResponder = () => {
			const mine = ++call;
			if (mine === 1) return firstPage.promise;
			return Promise.resolve({ messages: [{ role: 'user', content: 'NUOVA sessione', timestamp: 2 }] });
		};

		client.emit({ type: 'ready' });
		await until(() => call === 1, 'la prima ricostruzione deve aver chiesto la pagina');
		// Cambio di sessione deciso da un'altra finestra.
		client.emit({ type: 'studio_session_changed', requestId: 'altra-finestra' } as AgentSessionEvent);
		await until(() => userTexts(session).includes('NUOVA sessione'), 'la sessione nuova deve leggere il suo storico');
		// Ora arriva la pagina della chat precedente: la ricostruzione superata
		// deve uscire in silenzio.
		firstPage.resolve({ messages: [{ role: 'user', content: 'VECCHIA sessione', timestamp: 1 }] });
		await flush();
		await flush();

		const texts = userTexts(session);
		assert.ok(!texts.includes('VECCHIA sessione'), `il transcript della chat precedente non deve comparire: ${JSON.stringify(texts)}`);
		assert.deepEqual(texts, ['NUOVA sessione']);
	});
});

describe('Chat nuova aperta da un\'altra finestra (R-MI-07)', () => {
	const notices = (session: Session) =>
		session.entries.flatMap((entry) => (entry.kind === 'notice' ? [entry.source ?? 'avviso'] : []));
	const prompt = { role: 'user', content: 'lavoro nuovo', timestamp: 5 };

	/** Sessione insediata su `S`; da qui lo stato e le pagine li decide il test. */
	async function settled(cwd: string) {
		const opened = openSession(cwd);
		const { session, client } = opened;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		const omp: { state: Record<string, unknown>; busy: boolean } = { state: { sessionId: 'S', isStreaming: false }, busy: false };
		const titles: unknown[] = [];
		Object.assign(session, {
			invoke: async (command: string, args: unknown) => {
				if (command === 'session_title_save') titles.push(args);
				return null;
			}
		});
		const original = client.send.bind(client);
		client.send = async <T,>(command: { type: string }): Promise<T> => {
			if (command.type === 'get_state') return omp.state as T;
			if (command.type === 'get_messages_page' && omp.busy) {
				client.sent.push(command.type);
				throw Object.assign(new Error('busy'), { code: 'session_busy' });
			}
			return original<T>(command);
		};
		return { ...opened, omp, titles };
	}

	const startTurn = (client: FakeClient) => {
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'message_start', message: prompt } as AgentSessionEvent);
		client.emit({ type: 'message_end', message: prompt } as AgentSessionEvent);
	};

	it('con il turno gia\' partito non avvisa e non copia il titolo', async () => {
		const { session, client, omp, titles } = await settled('/tmp/altra-nuova');
		session.sessionName = 'Titolo vecchio';
		omp.state = { sessionId: 'N', isStreaming: true, messageCount: 1 };
		omp.busy = true;
		client.emit({ type: 'studio_session_changed', requestId: 'altra-finestra' } as AgentSessionEvent);
		startTurn(client);
		await until(() => session.isAttached, 'la chat nuova deve insediarsi senza attese');
		assert.equal(session.sessionId, 'N');
		assert.deepEqual(userTexts(session), ['lavoro nuovo']);
		assert.deepEqual(notices(session), []);
		assert.deepEqual(titles, []);
		await session.close();
	});

	it('se mancano messaggi li recupera a fine turno', async (t) => {
		const { session, client, omp } = await settled('/tmp/altra-meta-turno');
		t.mock.timers.enable({ apis: ['setTimeout'] });
		omp.state = { sessionId: 'N', isStreaming: true, messageCount: 9 };
		omp.busy = true;
		client.emit({ type: 'studio_session_changed', requestId: 'altra-finestra' } as AgentSessionEvent);
		startTurn(client);
		for (let step = 0; step < 20 && !session.isAttached; step++) {
			await flush();
			t.mock.timers.tick(1_200);
		}
		assert.equal(session.isAttached, true);
		assert.equal(notices(session).length, 1);
		omp.busy = false;
		omp.state = { sessionId: 'N', isStreaming: false, messageCount: 10 };
		client.pageResponder = async () => ({ messages: [{ role: 'user', content: 'di prima', timestamp: 1 }, prompt] });
		client.emit({ type: 'agent_end' } as AgentSessionEvent);
		await until(() => userTexts(session).includes('di prima'), 'lo storico deve arrivare a fine turno');
		assert.deepEqual(userTexts(session), ['di prima', 'lavoro nuovo']);
		assert.deepEqual(notices(session), []);
		await session.close();
	});

	it('una lettura partita prima della nuova chat locale non fa scattare l\'avviso', async () => {
		const { session, client, omp } = await settled('/tmp/nuova-locale');
		const original = client.send.bind(client);
		client.send = async <T,>(command: { type: string }): Promise<T> => {
			if (command.type === 'new_session') {
				await session.refreshState();
				omp.state = { sessionId: 'N', isStreaming: false };
			}
			return original<T>(command);
		};
		assert.equal(await session.newSession(), 'N');
		assert.deepEqual(notices(session), []);
		await session.close();
	});

	it('avvisa quando e\' omp a lasciare il file, non per una scrittura fallita', async () => {
		const { session, client, omp } = await settled('/tmp/file-conteso');
		const persistence = (level: string) =>
			client.emit({ type: 'notice', level, message: 'x', source: 'session-persistence' } as AgentSessionEvent);
		persistence('error');
		await flush();
		assert.deepEqual(notices(session), []);
		omp.state = { sessionId: 'N', isStreaming: false };
		persistence('warning');
		await until(() => session.sessionId === 'N', 'lo stato nuovo deve arrivare');
		assert.deepEqual(notices(session), ['session-persistence']);
		await session.close();
	});
});

describe('Chiusura a meta ricostruzione (S4-04)', () => {
	it('non rimette il transcript precedente e non avvisa', async () => {
		const { session, client } = openSession('/tmp/rebuild-chiusa');
		// La pagina resta appesa: la ricostruzione e' certamente in volo quando
		// arriva la chiusura.
		const page = deferred<{ messages: unknown[] }>();
		client.pageResponder = () => page.promise;

		client.emit({ type: 'ready' });
		await until(() => client.sent.includes('get_messages_page'), 'la ricostruzione deve aver chiesto la pagina');
		await session.close();
		// La risposta arriva dopo la chiusura: la ricostruzione superata esce in
		// silenzio, senza rimettere il transcript di prima ne' avvisare.
		page.resolve({ messages: [{ role: 'user', content: 'vecchia', timestamp: 1 }] });
		await flush();
		await flush();

		assert.deepEqual(session.entries, []);
		assert.equal(session.isRebuildingTranscript, false);
	});
});

describe('Attesa della fine del turno (S4-13)', () => {
	it('considera il run vivo e si sblocca con false alla chiusura', async () => {
		const { session, client } = openSession('/tmp/wait-idle');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		assert.equal(await session.waitForIdle(1_000), true, 'a sessione ferma non c’e’ nulla da attendere');

		client.emit({ type: 'agent_start' });
		// Il run e' vivo: l'attesa resta appesa finche' la chat non si chiude.
		const waiting = session.waitForIdle(60_000);
		await flush();
		await session.close();

		assert.equal(await waiting, false, 'una sessione chiusa non vedra’ mai finire il turno');
	});
});

describe('Compattazione scelta dalla scheda (CMP-076...078)', () => {
	/** omp 19: risponde subito al prompt, poi compatta e manda la fine. */
	async function compacting(cwd: string) {
		const opened = openSession(cwd);
		const { session, client } = opened;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		const prompts: { message: string; streamingBehavior?: string }[] = [];
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string; message?: string; streamingBehavior?: string }) => {
			if (command.type === 'prompt') prompts.push({ message: command.message ?? '', streamingBehavior: command.streamingBehavior });
			return answer<T>(command);
		};
		const running = session.compact(undefined, 'snapcompact');
		await until(() => prompts.length === 1, 'la riga slash deve partire');
		client.emit({ type: 'manual_compaction_start', mode: 'snapcompact' } as AgentSessionEvent);
		await flush();
		return { ...opened, prompts, running };
	}
	const finish = (client: FakeClient) => {
		client.pageResponder = async () => ({ messages: [{ role: 'compactionSummary', summary: 'S', tokensBefore: 100, tokensAfter: 60 }] });
		client.emit({ type: 'manual_compaction_end', result: { summary: 'S', tokensBefore: 100 } } as AgentSessionEvent);
		client.emit({ type: 'command_output', text: 'Snapcompacted. Tokens: 100 -> 60 (saved 40).' } as AgentSessionEvent);
	};
	const rows = (session: Session) => session.entries.filter((entry) => entry.kind === 'compaction');

	it('resta in corso dopo la risposta di omp e finisce con i token veri', async () => {
		const { session, client, running } = await compacting('/tmp/compact-vera');
		assert.equal(session.isCompacting, true);
		assert.equal(rows(session)[0]?.running, true);
		finish(client);
		assert.equal(await running, true);
		assert.equal(session.isCompacting, false);
		assert.deepEqual(rows(session).map((row) => [row.running, row.tokensBefore, row.tokensAfter]), [[false, 100, 60]]);
	});

	it('i messaggi scritti intanto partono alla fine, in ordine', async (t) => {
		const { session, client, prompts, running } = await compacting('/tmp/compact-attesa');
		t.mock.timers.enable({ apis: ['setTimeout'] });
		assert.equal(await session.prompt('primo'), 'deferred');
		assert.equal(await session.prompt('secondo'), 'deferred');
		assert.equal(prompts.length, 1, 'omp non deve ricevere nulla mentre compatta');
		assert.deepEqual(session.entries.filter((e) => e.kind === 'user').map((e) => e.kind === 'user' && e.held), [true, true]);
		finish(client);
		await running;
		await until(() => prompts.length === 2, 'il primo messaggio deve partire');
		await flush();
		assert.equal(prompts.length, 2, 'il secondo aspetta che il turno sia partito');
		client.emit({ type: 'agent_start' });
		t.mock.timers.tick(50);
		await until(() => prompts.length === 3, 'il secondo messaggio deve partire');
		assert.deepEqual(prompts.slice(1).map((p) => p.message), ['primo', 'secondo']);
		assert.equal(prompts[2].streamingBehavior, 'followUp');
		await session.close();
	});

	it('Stop annulla: nessun errore e i messaggi tornano nel composer', async () => {
		const { session, client, prompts, running } = await compacting('/tmp/compact-stop');
		const restored: string[] = [];
		session.registerQueueRestoreHandler((entries) => void restored.push(...entries.map((entry) => entry.text)));
		await session.prompt('non perdermi');
		client.abort = async () => {
			client.emit({ type: 'manual_compaction_end', aborted: true, errorMessage: 'Compaction cancelled' } as AgentSessionEvent);
		};
		await session.abort();
		assert.equal(await running, false);
		assert.deepEqual([session.isCompacting, session.isAborting, rows(session).length], [false, false, 0]);
		assert.deepEqual(restored, ['non perdermi']);
		assert.equal(prompts.length, 1);
		assert.equal(session.entries.some((entry) => entry.kind === 'notice' && entry.level === 'error'), false);
	});

	it('uno get_state partito prima di /compact non spegne isCompacting', async () => {
		const { session, client } = openSession('/tmp/compact-stale');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		const prompts: string[] = [];
		const answer = client.send.bind(client);
		const stale = deferred<unknown>();
		let served = false;
		client.send = async <T,>(command: { type: string; message?: string }) => {
			if (command.type === 'get_state' && !served) {
				served = true;
				return stale.promise as Promise<T>;
			}
			if (command.type === 'prompt') prompts.push(command.message ?? '');
			return answer<T>(command);
		};
		const refreshing = session.refreshState();
		const running = session.compact(undefined, 'snapcompact');
		await until(() => prompts.length === 1, 'la riga /compact deve partire');
		client.emit({ type: 'manual_compaction_start', mode: 'snapcompact' } as AgentSessionEvent);
		stale.resolve({ sessionId: session.sessionId, isCompacting: false, isStreaming: false });
		await refreshing;
		assert.equal(session.isCompacting, true, 'lo snapshot vecchio non deve spegnere la compattazione');
		assert.equal(await session.prompt('trattenuto'), 'deferred', 'il messaggio resta trattenuto');
		client.abort = async () => {
			client.emit({ type: 'manual_compaction_end', aborted: true, errorMessage: 'Compaction cancelled' } as AgentSessionEvent);
		};
		await session.abort();
		await running;
		await session.close();
	});

	it('studio_rebind restituisce al composer i messaggi trattenuti senza inviarli alla nuova sessione', async () => {
		const { session, client, prompts, running } = await compacting('/tmp/compact-rebind');
		const restored: string[] = [];
		session.registerQueueRestoreHandler((entries) => void restored.push(...entries.map((entry) => entry.text)));
		assert.equal(await session.prompt('non spedirlo'), 'deferred');
		assert.equal(prompts.length, 1, 'solo la riga /compact e partita');
		client.emit({ type: 'studio_rebind' });
		assert.deepEqual(restored, ['non spedirlo'], 'il testo trattenuto torna al composer');
		assert.equal(prompts.length, 1, 'nessun prompt deve partire verso la sessione nuova');
		assert.equal(session.entries.some((entry) => entry.kind === 'user'), false);
		client.emit({ type: 'manual_compaction_end', aborted: true, errorMessage: 'Compaction cancelled' } as AgentSessionEvent);
		await running;
		await session.close();
	});
});

describe('Invio dal composer (CMP-085)', () => {
	const noGit = { searchSource: async () => ({ literal: '', matches: [], omitted: 0 }), timeoutMs: 60_000 };

	async function attached(cwd: string) {
		const { session, client } = openSession(cwd);
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		const restored: string[] = [];
		session.registerQueueRestoreHandler((entries) => void restored.push(...entries.map((entry) => entry.text)));
		const users = () => session.entries.flatMap((entry) => (entry.kind === 'user' ? [entry.content] : []));
		return { session, client, restored, users };
	}

	it('bolla e composer non aspettano il contesto del progetto ne\' omp', async () => {
		const { session, client, users } = await attached('/tmp/invio-subito');
		const git = deferred<{ statuses: Record<string, string> }>();
		session.setPreflightDeps({ ...noGit, getGitStatus: () => git.promise } as never);
		let released = 0;
		const sending = session.prompt('ciao', [], 'steer', { onShown: () => released++ });
		await flush();
		assert.deepEqual([users(), released, client.sent.includes('prompt')], [['ciao'], 1, false]);
		git.resolve({ statuses: {} });
		assert.equal(await sending, 'sent');
		assert.deepEqual([users(), released], [['ciao'], 1], 'una bolla sola');
		await session.close();
	});

	it('se omp rifiuta la bolla sparisce e il testo torna nel composer', async () => {
		const { session, client, restored, users } = await attached('/tmp/invio-rifiutato');
		session.setPreflightDeps({ ...noGit, getGitStatus: async () => ({ statuses: {} }) } as never);
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string }) => {
			if (command.type === 'prompt') throw new Error('rifiutato');
			return answer<T>(command);
		};
		assert.equal(await session.prompt('non perdermi', [], 'steer', { onShown: () => {} }), 'failed');
		assert.deepEqual([users(), restored], [[], ['non perdermi']]);
		// A turno in corso non c'e' bolla, ma il composer si era svuotato lo stesso.
		client.emit({ type: 'agent_start' });
		assert.equal(await session.prompt('nemmeno io', [], 'steer', { onShown: () => {} }), 'failed');
		assert.deepEqual([users(), restored], [[], ['non perdermi', 'nemmeno io']]);
		await session.close();
	});

	it('una skill invocata resta il solo messaggio dell\'utente, anche riaprendo la chat (CMP-086)', async () => {
		const skill = {
			role: 'custom', customType: 'skill-prompt', display: true, timestamp: 42, attribution: 'user',
			content: '[IMPORTANT: User invoked the "x" skill]', details: { name: 'x', args: 'adesso' }
		};
		const { session, client, users } = await attached('/tmp/skill');
		session.setPreflightDeps({ ...noGit, getGitStatus: async () => ({ statuses: {} }) } as never);
		await session.prompt('/skill:x adesso', [], 'steer', { onShown: () => {} });
		client.emit({ type: 'message_start', message: skill } as unknown as AgentSessionEvent);
		assert.deepEqual([users(), session.entries.length], [['/skill:x adesso'], 1]);
		await session.close();

		const reopened = openSession('/tmp/skill-riaperta');
		reopened.client.pageResponder = async () => ({ messages: [skill], totalMessages: 1 });
		reopened.client.emit({ type: 'ready' });
		await until(() => reopened.session.entries.length > 0, 'lo storico deve arrivare');
		assert.deepEqual(reopened.session.entries.map((e) => (e.kind === 'user' ? e.content : e.kind)), ['/skill:x adesso']);
		await reopened.session.close();
	});
});

describe('Compattazione a run vivo (S4-05)', () => {
	it('non sostituisce il transcript mentre la risposta sta arrivando', async () => {
		const { session, client } = openSession('/tmp/compaction-run');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');

		// La ricostruzione post-compattazione resterebbe appesa: la risposta in
		// streaming non deve sparire mentre aspetta.
		const page = deferred<{ messages: unknown[] }>();
		client.pageResponder = () => page.promise;

		client.emit({ type: 'agent_start' });
		client.emit({ type: 'auto_compaction_start' });
		client.emit({ type: 'auto_compaction_end' });
		client.emit({ type: 'turn_start' });
		client.emit({ type: 'message_start', message: { role: 'assistant', timestamp: 5 } });
		client.emit({ type: 'studio_delta', kind: 'text', contentIndex: 0, delta: 'Risposta viva' });

		assert.equal(assistantTexts(session).length, 1, 'la risposta in streaming deve essere visibile');

		await flush();
		client.emit({ type: 'studio_delta', kind: 'text', contentIndex: 0, delta: ' e continua' });

		assert.ok(
			assistantTexts(session).some((text) => text.includes('Risposta viva')),
			`il testo in streaming non deve sparire: ${JSON.stringify(assistantTexts(session))}`
		);
		// A fine run la ricostruzione rinviata parte davvero.
		page.resolve({ messages: [{ role: 'user', content: 'prima', timestamp: 1 }] });
		client.emit({ type: 'agent_end', isTerminal: true } as AgentSessionEvent);
		await until(() => userTexts(session).includes('prima'), 'a fine run la ricostruzione rinviata deve leggere lo storico');
	});

	it('una compattazione automatica interrotta o fallita non si racconta come riuscita', async () => {
		const { session, client } = openSession('/tmp/compaction-fallita');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');

		// Stop dell'utente: la voce «in corso» sparisce, senza finto successo
		// e senza un errore che l'utente non ha causato.
		client.emit({ type: 'auto_compaction_start' });
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'compaction').length,
			1,
			'la voce di avanzamento compare'
		);
		client.emit({ type: 'auto_compaction_end', aborted: true } as AgentSessionEvent);
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'compaction').length,
			0,
			'interrotta: non diventa «compattato»'
		);
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'notice' && entry.level === 'error').length,
			0,
			'interrotta da noi: nessun errore da mostrare'
		);

		// Guasto vero: la voce sparisce e il motivo finisce negli avvisi.
		client.emit({ type: 'auto_compaction_start' });
		client.emit({ type: 'auto_compaction_end', errorMessage: 'contesto non leggibile' } as AgentSessionEvent);
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'compaction').length,
			0,
			'fallita: non diventa «compattato»'
		);
		assert.equal(
			session.entries.filter((entry) => entry.kind === 'notice' && entry.level === 'error').length,
			1,
			'il motivo deve arrivare all utente'
		);
		assert.ok(
			session.entries.some(
				(entry) =>
					entry.kind === 'notice' &&
					entry.level === 'error' &&
					entry.message.includes('contesto non leggibile')
			),
			'il messaggio riporta il motivo del guasto'
		);

		// `errorMessage: ''` arriva anche sugli esiti riusciti: un campo vuoto
		// non deve trasformare una compattazione riuscita in un fallimento.
		client.emit({ type: 'auto_compaction_start' });
		client.emit({ type: 'auto_compaction_end', errorMessage: '' } as AgentSessionEvent);
		assert.ok(
			session.entries.some((entry) => entry.kind === 'compaction' && !entry.running),
			'campo vuoto: la voce resta e si chiude come riuscita'
		);
	});
});

describe('Risposta a una domanda scaduta (S4-07, ASK-009)', () => {
	it('con un requestId senza corrispondenza la risposta fallisce chiusa', async () => {
		const registry = new SessionRegistry<Record<string, unknown>>();
		let answered: string | undefined;
		const session = {
			cwd: '/tmp/ask-scaduta',
			scope: 'main',
			laneId: 'main',
			projectKey: 'p1',
			sessionKey: 'lane:p1:main',
			sessionId: 'sx',
			// La domanda aperta adesso e' B, quella a cui l'utente NON ha risposto.
			pendingUi: { kind: 'ask', requestId: 'req-B' },
			open: async () => {},
			close: async () => {},
			abort: async () => {},
			answerSelect: async (value: string) => {
				answered = value;
			}
		};
		registry.setLaneSession('p1', 'main', session as never);

		const routed = await registry.routeUiResponse({
			projectId: 'p1',
			laneId: 'main',
			requestId: 'req-A',
			response: { action: 'select', value: 'Si, cancella' }
		});

		assert.equal(routed, false, 'la risposta destinata ad A non deve essere consegnata');
		assert.equal(answered, undefined, 'la domanda B non deve ricevere la risposta di A');
	});
});

describe('Stop esplicito (S4-08, D2)', () => {
	it('un agent_end tardivo dopo lo Stop non conta come turno concluso', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const { session, client } = openSession('/tmp/stop-tardivo');
		let turnEnds = 0;
		(session.suggestions as unknown as { notifyTurnEnd: () => void }).notifyTurnEnd = () => {
			turnEnds++;
		};

		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'message_start', message: { role: 'assistant', timestamp: 1 } });
		client.emit({
			type: 'message_update',
			assistantMessageEvent: { type: 'text_end', contentIndex: 0, content: 'Sto lavorando' }
		} as AgentSessionEvent);
		await session.abort();
		// Oltre la rete di sicurezza dell'interruzione: da qui un `agent_end`
		// e' quello del turno fermato, non di un turno concluso.
		t.mock.timers.tick(2_700);
		client.emit({ type: 'agent_end', isTerminal: true } as AgentSessionEvent);
		await flush();

		assert.equal(turnEnds, 0, 'un turno fermato dall’utente non deve chiudersi come normale');
	});

	it('lo Stop ferma anche i subagenti, compresi quelli mai visti dalla finestra (VSUB-024)', async () => {
		const { session, client } = openSession('/tmp/stop-subagenti');
		client.isOpen = true;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		client.subagentsResponder = async () => ({
			subagents: [
				{ id: 'Alfa', status: 'running' },
				{ id: 'Beta', status: 'completed' },
				{ id: 'Gamma', status: 'pending' }
			]
		});
		const order: string[] = [];
		client.abortAndRestoreQueue = async () => {
			order.push('abort');
			return null;
		};
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string; subagentId?: string }) => {
			if (command.type === 'cancel_subagent') order.push(command.subagentId ?? '');
			return answer<T>(command);
		};
		await session.abort();
		assert.deepEqual(order, ['abort', 'Alfa', 'Gamma']);
		await session.close();
	});

	it('lo Stop dell’utente lascia continuare i lavori /tan, gli altri arresti no (VSUB-025)', async () => {
		const { session, client } = openSession('/tmp/stop-tan');
		client.isOpen = true;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		client.subagentsResponder = async () => ({
			subagents: [
				{ id: 'Alfa', agent: 'task', status: 'running' },
				{ id: 'Parallelo', agent: 'tan', status: 'running' }
			]
		});
		client.emit({ type: 'subagent_lifecycle', payload: { id: 'Parallelo', agent: 'tan', status: 'started', index: 0 } } as never);
		await flush();
		const cancelled: string[] = [];
		client.abortAndRestoreQueue = async () => null;
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string; subagentId?: string }) => {
			if (command.type === 'cancel_subagent') cancelled.push(command.subagentId ?? '');
			return answer<T>(command);
		};
		await session.abort({ keepParallel: true });
		assert.deepEqual(cancelled, ['Alfa']);
		assert.equal(session.subagents.find((sub) => sub.id === 'Parallelo')?.status, 'running');
		cancelled.length = 0;
		await session.abort();
		assert.deepEqual(cancelled, ['Alfa', 'Parallelo']);
		await session.close();
	});

	it('Pausa: stato da omp, e lo Stop la toglie (CMP-096)', async () => {
		const { session, client } = openSession('/tmp/pausa');
		client.isOpen = true;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		assert.equal(session.pauseSupported, false, 'omp che non riporta la pausa non la offre');
		client.emit({ type: 'paused_changed', paused: true } as never);
		await flush();
		assert.equal(session.paused, true);
		const sent: unknown[] = [];
		client.abortAndRestoreQueue = async () => null;
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string; paused?: boolean }) => {
			if (command.type === 'set_paused') {
				sent.push(command.paused);
				return { paused: command.paused } as T;
			}
			return answer<T>(command);
		};
		await session.abort({ keepParallel: true });
		assert.deepEqual(sent, [false]);
		assert.equal(session.paused, false);
		await session.close();
	});

	it('lavoro parallelo: parte come prompt, una riga sola, e occupa la coda (CMP-094, VSUB-029, VSUB-030)', async () => {
		const { session, client } = openSession('/tmp/parallelo');
		client.isOpen = true;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		assert.equal(await session.startParallel('scrivi il test'), false, 'senza /tan non parte nulla');
		client.emit({ type: 'available_commands_update', commands: [{ name: 'tan', source: 'builtin' }] } as never);
		client.emit({ type: 'agent_start' });
		await flush();
		const prompts: Record<string, unknown>[] = [];
		const answer = client.send.bind(client);
		client.send = async <T,>(command: { type: string }) => {
			if (command.type === 'prompt') {
				prompts.push(command as Record<string, unknown>);
				return { agentInvoked: false } as T;
			}
			return answer<T>(command);
		};
		assert.equal(await session.startParallel('scrivi il test'), true);
		assert.equal(prompts[0].message, '/tan scrivi il test');
		assert.equal(prompts[0].streamingBehavior, 'steer');

		const progress = { id: 'Prova', agent: 'tan', status: 'running', task: 'scrivi il test' };
		for (let i = 0; i < 2; i++) client.emit({ type: 'subagent_progress', payload: { id: 'Prova', agent: 'tan', task: 'scrivi il test', index: 0, progress } } as never);
		const dispatch = { role: 'custom', customType: 'background-tan-dispatch', display: true, content: 'scrivi il test', details: { agentId: 'Prova' }, timestamp: 5 };
		client.emit({ type: 'message_start', message: dispatch } as never);
		client.emit({ type: 'message_end', message: dispatch } as never);
		await flush();
		const rows = session.entries.filter((entry) => entry.kind === 'parallel-work');
		assert.equal(rows.length, 1);
		assert.equal(session.parallelRunning, true);
		assert.equal(session.automationSnapshot.subagentsRunning, true);
		client.emit({ type: 'subagent_lifecycle', payload: { id: 'Prova', agent: 'tan', status: 'completed', index: 0 } } as never);
		await flush();
		assert.equal(session.parallelRunning, false);
		await session.close();
	});

	it('lo Stop scarta il prompt in attesa dell’insediamento senza rimetterlo in coda', async () => {
		const { session } = openSession('/tmp/stop-startup');
		let requeued = 0;
		session.onStartupPromptsDropped = () => {
			requeued++;
		};
		session.setPreflightDeps({
			searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
			getGitStatus: async () => ({ statuses: {} }),
			timeoutMs: 1
		} as never);

		const delivery = await session.prompt('task dalla coda');
		assert.equal(delivery, 'deferred');
		assert.equal(session.hasPendingStartupPrompts, true);

		await session.abort();

		assert.equal(session.hasPendingStartupPrompts, false);
		assert.equal(requeued, 0, 'D2: lo Stop esplicito scarta il task, non lo rimette in coda');
	});

	it('la chiusura durante l’insediamento rimette il task in coda (S4-06)', async () => {
		const { session } = openSession('/tmp/chiusura-startup');
		let requeued = 0;
		session.onStartupPromptsDropped = () => {
			requeued++;
		};
		session.setPreflightDeps({
			searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
			getGitStatus: async () => ({ statuses: {} }),
			timeoutMs: 1
		} as never);

		const delivery = await session.prompt('task dalla coda');
		assert.equal(delivery, 'deferred');
		await session.close();

		assert.equal(session.hasPendingStartupPrompts, false);
		assert.equal(requeued, 1, 'il task deve tornare in coda una volta sola');
		assert.ok(
			!session.entries.some((entry) => entry.kind === 'user'),
			'la bolla ottimistica del prompt perduto deve sparire'
		);
	});
});

/**
 * ASK-003: dopo un reload o un attach remoto l'hub usa `Resume::Fresh` e non
 * ripete `tool_execution_start`. Le card arrivano dallo storico con
 * `running: false`, quindi nessuna card viva corrispondeva al modulo: la
 * richiesta restava parcheggiata e l'agente aspettava senza scadenza.
 */
describe('Modulo ask dopo un reload (ASK-003)', () => {
	const TOOL_CALL = 'call-ask-1';

	function formRequest(toolCallId: string): { title: string; prefill: string } {
		return {
			title: `studio-ask-form:${JSON.stringify({ version: 1, toolCallId })}`,
			prefill: JSON.stringify({
				version: 1,
				toolCallId,
				title: 'Modulo',
				html: '<form></form>',
				form: { sections: [], fields: [], hidden: [], questions: {} },
				defaults: {}
			})
		};
	}

	/** Storico con la chiamata `ask` e nessun risultato: il modulo e' ancora aperto. */
	function historyWithAsk(): unknown[] {
		return [
			{ role: 'user', content: 'prepara il modulo', timestamp: 1 },
			{
				role: 'assistant',
				timestamp: 2,
				content: [{ type: 'toolCall', id: TOOL_CALL, name: 'ask', arguments: {} }]
			}
		];
	}

	it('attiva il modulo di un ask dello storico rimasto senza risultato', async () => {
		const { session, client } = openSession('/tmp/ask-dopo-reload');
		client.pageResponder = async () => ({ messages: historyWithAsk(), totalMessages: 2 });

		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.entries.some((entry) => entry.kind === 'tool'), 'storico ricostruito');
		// La card e' quella della storia: nessuna esecuzione viva.
		assert.equal(session.pendingUi, null);

		// Il replay dell'hub ripete il frame della UI, non la partenza del tool.
		const request = formRequest(TOOL_CALL);
		client.emit({ type: 'extension_ui_request', id: 'ui-1', method: 'editor', ...request });

		assert.ok(session.pendingUi, 'il modulo deve aprirsi senza aspettare un evento che non arrivera’');
		assert.equal(session.pendingUi?.kind, 'ask');
		assert.equal(session.pendingUi?.requestId, 'ui-1');
		assert.equal(session.pendingUi?.toolCallId, TOOL_CALL);
		assert.equal(session.pendingUi?.form?.toolCallId, TOOL_CALL);
		// Il modulo e' registrato sul bus: Companion e finestra remota lo vedono.
		assert.equal(promptBus.hasPending('ui-1'), true);
		await promptBus.cancelRequest('ui-1', undefined, true);
	});

	it('lo stesso frame ripetuto non riapre ne duplica il modulo', async () => {
		const { session, client } = openSession('/tmp/ask-replay-doppio');
		client.pageResponder = async () => ({ messages: historyWithAsk(), totalMessages: 2 });
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.entries.some((entry) => entry.kind === 'tool'), 'storico ricostruito');

		const request = formRequest(TOOL_CALL);
		client.emit({ type: 'extension_ui_request', id: 'ui-2', method: 'editor', ...request });
		const first = session.pendingUi;
		client.emit({ type: 'extension_ui_request', id: 'ui-2', method: 'editor', ...request });

		assert.equal(session.pendingUi, first, 'il secondo frame non deve sostituire la richiesta');
		assert.equal(promptBus.getPendingsForProject('/tmp/ask-replay-doppio').length, 1);
		await promptBus.cancelRequest('ui-2', undefined, true);
	});

	it('il frame accodato durante l insediamento trova lo storico gia ricostruito', async () => {
		const { session, client } = openSession('/tmp/ask-frame-accodato');
		// La pagina resta appesa finche' il test non la lascia andare: il frame
		// della UI arriva certo prima dello storico, e finisce nella coda.
		const page = deferred<{ messages: unknown[] }>();
		client.pageResponder = () => page.promise;
		client.emit({ type: 'ready' });
		await until(() => client.sent.includes('get_messages_page'), 'la ricostruzione deve aver chiesto la pagina');

		const request = formRequest(TOOL_CALL);
		client.emit({ type: 'extension_ui_request', id: 'ui-4', method: 'editor', ...request });
		assert.equal(session.pendingUi, null, 'in coda non si apre nulla');

		page.resolve({ messages: historyWithAsk(), totalMessages: 2 });
		await until(() => session.pendingUi !== null, 'a coda svuotata il modulo si apre');
		assert.equal(session.pendingUi?.requestId, 'ui-4');
		assert.equal(session.pendingUi?.form?.toolCallId, TOOL_CALL);
		await promptBus.cancelRequest('ui-4', undefined, true);
	});

	/** omp fermo sulla domanda: `session_busy` finche' nessuno risponde. */
	function busyOnQuestion(client: FakeClient): void {
		const original = client.send.bind(client);
		client.send = async <T,>(command: { type: string }): Promise<T> => {
			if (command.type === 'get_state') return { sessionId: 'S', isStreaming: true, messageCount: 2 } as T;
			if (command.type === 'get_messages_page') {
				client.sent.push(command.type);
				throw Object.assign(new Error('busy'), { code: 'session_busy' });
			}
			return original<T>(command);
		};
	}

	it('agganciandosi a domanda gia posta il modulo si apre anche se omp nega lo storico (ASK-035)', async () => {
		const { session, client } = openSession('/tmp/ask-storico-negato');
		busyOnQuestion(client);
		Object.assign(session, {
			invoke: async (command: string) => command === 'read_historical_session_messages' ? historyWithAsk() : null
		});
		client.emit({ type: 'ready' });
		client.emit({ type: 'extension_ui_request', id: 'ui-5', method: 'editor', ...formRequest(TOOL_CALL) });

		await until(() => session.pendingUi !== null, 'la domanda deve comparire senza aspettare la fine del turno');
		assert.equal(session.agentState, 'attention');
		assert.equal(client.sent.filter((type) => type === 'get_messages_page').length, 1, 'niente nuovi tentativi a vuoto');
		await until(() => userTexts(session).length > 0, 'la conversazione fino alla domanda viene dal file');
		assert.deepEqual(userTexts(session), ['prepara il modulo']);
		assert.ok(!session.entries.some((entry) => entry.kind === 'notice'));

		// La risposta aggiorna la card arrivata dal file, senza duplicarla.
		client.emit({
			type: 'tool_execution_end', toolCallId: TOOL_CALL, toolName: 'ask',
			result: { content: [{ type: 'text', text: 'ok' }] }
		} as AgentSessionEvent);
		const asks = session.entries.filter((entry) => entry.kind === 'tool' && entry.toolCallId === TOOL_CALL);
		assert.equal(asks.length, 1);
		assert.ok(asks[0]?.kind === 'tool' && asks[0].result);
		await promptBus.cancelRequest('ui-5', undefined, true);
		await session.close();
	});

	it('la domanda compare anche se il file della sessione non risponde o l insediamento fallisce (ASK-035)', async () => {
		const slow = openSession('/tmp/ask-file-muto');
		busyOnQuestion(slow.client);
		Object.assign(slow.session, { invoke: () => new Promise(() => {}) });
		slow.client.emit({ type: 'ready' });
		slow.client.emit({ type: 'extension_ui_request', id: 'ui-6', method: 'editor', ...formRequest(TOOL_CALL) });
		await until(() => slow.session.pendingUi !== null, 'il file lento non deve trattenere la domanda');
		await promptBus.cancelRequest('ui-6', undefined, true);
		await slow.session.close();

		const failed = openSession('/tmp/ask-insediamento-fallito');
		failed.client.send = async () => { throw new Error('get_state scaduto'); };
		failed.client.emit({ type: 'ready' });
		failed.client.emit({ type: 'extension_ui_request', id: 'ui-7', method: 'editor', ...formRequest(TOOL_CALL) });
		await until(() => failed.session.pendingUi !== null, 'un insediamento fallito non deve perdere la domanda');
		await promptBus.cancelRequest('ui-7', undefined, true);
		await failed.session.close();
	});

	it('la domanda che anticipa la sua tool call si apre subito e una volta sola', async () => {
		const { session, client } = openSession('/tmp/ask-senza-storico');
		client.pageResponder = async () => ({ messages: [{ role: 'user', content: 'ciao', timestamp: 1 }] });
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && userTexts(session).length > 0, 'storico ricostruito');

		const request = formRequest('call-mai-vista');
		client.emit({ type: 'extension_ui_request', id: 'ui-3', method: 'editor', ...request });

		const opened = session.pendingUi;
		assert.ok(opened);
		client.emit({ type: 'agent_start' });
		client.emit({ type: 'tool_execution_start', toolCallId: 'call-mai-vista', toolName: 'ask', args: {} });
		assert.equal(session.pendingUi, opened);
		assert.equal(session.agentState, 'attention', 'gli eventi del turno non nascondono la domanda');
		assert.equal(promptBus.hasPending('ui-3'), true);
		await promptBus.cancelRequest('ui-3', undefined, true);
	});
});

describe('Errori attesi del trasporto (S4-03, D1, C6)', () => {
	it('riconosce sessione chiusa, turno interrotto, comando accodato e macchina irraggiungibile', () => {
		assert.equal(isExpectedTransportError({ code: 'closed' }), true);
		assert.equal(isExpectedTransportError({ code: 'aborted' }), true);
		assert.equal(isExpectedTransportError({ code: 'transport' }), true);
		assert.equal(isExpectedTransportError({ code: 'busy' }), true);
		assert.equal(isExpectedTransportError(new Error('guasto vero')), false);
		assert.equal(isExpectedTransportError(null), false);
	});

	it('preferenze di coda non rimandate quando i valori non cambiano (S4-02)', async () => {
		const { session, client } = openSession('/tmp/queue-modes');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		await session.applyQueueModes();
		await session.applyQueueModes();
		const steering = client.sent.filter((type) => type === 'set_steering_mode').length;
		assert.equal(steering, 1, 'la seconda chiamata con gli stessi valori non deve rimandare i comandi');
	});

	it('la sottoscrizione ai subagenti passa a off a chat non visibile (C4, S14-04)', async () => {
		const { session, client } = openSession('/tmp/vista-subagenti');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		client.sent = [];
		session.setViewVisible(false);
		await flush();
		assert.deepEqual(
			client.sent.filter((type) => type === 'set_subagent_subscription'),
			['set_subagent_subscription'],
			'un solo comando al passaggio a non visibile'
		);
	});
});

describe('Vassoio dei subagenti live (VSUB-009)', () => {
	it('lo snapshot di get_subagents appiattisce progress e mostra subagenti gia in corso all insediamento', async () => {
		const { session, client } = openSession('/tmp/subagenti-snapshot');
		client.subagentsResponder = async () => ({
			subagents: [{
				id: 's1',
				index: 0,
				agent: 'task',
				status: 'running',
				progress: { id: 's1', status: 'running', lastIntent: 'Esamino', toolCount: 4 }
			}]
		});
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.subagents.length === 1, 'snapshot applicato');
		assert.equal(session.subagents[0]?.lastIntent, 'Esamino');
		assert.equal(session.subagents[0]?.agent, 'task');
		assert.equal(session.subagents[0]?.toolCount, 4);
	});

	it('riafferma la sottoscrizione scaduta con omp occupato', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		const { session, client } = openSession('/tmp/subagenti-retry');
		client.failSubscriptions = 1;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'insediamento');
		const calls = () => client.sent.filter((type) => type === 'set_subagent_subscription').length;
		await until(() => calls() === 1, 'primo tentativo');
		await flush();
		t.mock.timers.tick(15_000);
		await until(() => calls() === 2, 'secondo tentativo confermato');
	});

	it('uno snapshot vecchio non riporta indietro un esito live gia concluso', async () => {
		const { session, client } = openSession('/tmp/subagenti-terminale');
		const gate = deferred<{ subagents?: unknown[] }>();
		client.subagentsResponder = () => gate.promise;
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'insediamento');
		client.emit({ type: 'subagent_lifecycle', payload: { id: 's1', index: 0, agent: 'task', status: 'started' } });
		client.emit({
			type: 'subagent_progress',
			payload: { id: 's1', progress: { id: 's1', status: 'completed', lastIntent: 'Fatto' } }
		});
		gate.resolve({ subagents: [{ id: 's1', index: 0, status: 'running', progress: { id: 's1', status: 'running' } }] });
		await until(() => session.subagents.length === 1, 'snapshot elaborato');
		await flush();
		assert.equal(session.subagents[0]?.status, 'completed');
		assert.equal(session.subagents[0]?.lastIntent, 'Fatto');
	});
});

describe('Bus delle domande (S4-10)', () => {
	it('la prima risposta vince anche dopo la potatura della voce', async () => {
		const bus = new PromptBus({ autoInit: false });
		let calls = 0;
		bus.registerRequest({
			requestId: 'req-potata',
			projectId: 'p1',
			title: 'Domanda',
			responder: async () => {
				calls++;
				return true;
			}
		});
		assert.equal(await bus.resolveRequest('req-potata', { action: 'select', value: 'A' }), true);
		// La voce resta tra le chiuse: una seconda risposta non passa.
		assert.equal(await bus.resolveRequest('req-potata', { action: 'select', value: 'B' }), false);
		assert.equal(calls, 1);
	});

describe('Ripresa: la coda provvisoria non entra nella storia (PF-S1)', () => {
	const page = [
		{ role: 'user', content: 'vecchia', id: 't1', timestamp: 1 },
		{ role: 'assistant', content: 'risposta', id: 't2', timestamp: 2 }
	];

	async function settled(tail: unknown[] | null) {
		const { session, client } = openSession('/tmp/tail-doppia');
		// La sola strada per la coda nei test e' il comando IPC: si sostituisce
		// l'invoke della sessione, che e' quello usato davvero.
		(session as unknown as { invoke: unknown }).invoke = async (command: string) =>
			command === 'read_historical_session_messages' ? (tail ?? []) : {};
		client.pageResponder = async () => ({ messages: page, totalMessages: page.length });
		if (tail) {
			(session as unknown as { beginTailTranscript: (resume: string) => void }).beginTailTranscript('S');
			await flush();
			assert.ok(
				(session as unknown as { provisionalEntries: unknown[] | null }).provisionalEntries,
				'la coda deve essere pronta prima del frame ready'
			);
		}
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'la sessione deve insediarsi');
		await until(() => !session.isRebuildingTranscript, 'la ricostruzione deve finire');
		return session;
	}

	it('le voci finali sono le stesse con e senza coda, senza duplicati', async () => {
		const conCoda = await settled([{ role: 'user', content: 'vecchia', id: 't1', timestamp: 1 }]);
		const senzaCoda = await settled(null);
		// Gli id interni sono numerati dal riduttore: si confronta cio' che si
		// vede (testi e numero di voci), non il contatore.
		assert.equal(conCoda.entries.length, senzaCoda.entries.length, 'la coda non deve aggiungere voci');
		assert.deepEqual(userTexts(conCoda), userTexts(senzaCoda));
		assert.deepEqual(assistantTexts(conCoda), assistantTexts(senzaCoda));
		assert.deepEqual(userTexts(conCoda), ['vecchia'], 'il messaggio provvisorio non si duplica');
		// Le righe provvisorie restano fuori dalla storia.
		assert.equal((conCoda as unknown as { provisionalEntries: unknown[] | null }).provisionalEntries, null);
	});
});

describe('Ripresa senza riscrivere la conversazione (RSE-008)', () => {
	const line = (index: number) => index % 2 === 0
		? { role: 'user', content: `domanda ${index}`, timestamp: index + 1 }
		: { role: 'assistant', content: [{ type: 'text', text: `risposta ${index}` }], timestamp: index + 1 };
	const history = Array.from({ length: 6 }, (_, index) => line(index));

	it('la coda resta a schermo finche lo storico e completo e le sue righe non cambiano id', async () => {
		const { session, client } = openSession('/tmp/coda-stabile');
		(session as unknown as { invoke: unknown }).invoke = async (command: string) =>
			command === 'read_historical_session_messages' ? history.slice(-2) : {};
		// omp consegna le pagine dalla piu' vecchia.
		const pages = [deferred<unknown>(), deferred<unknown>()];
		let asked = 0;
		client.pageResponder = () => pages[asked++].promise as never;
		(session as unknown as { beginTailTranscript: (resume: string, explicit: boolean) => void }).beginTailTranscript('S', true);
		await flush();
		const shown = session.visibleEntries.map((entry) => entry.id);
		assert.equal(shown.length, 2);

		client.emit({ type: 'ready' });
		await until(() => asked === 1, 'prima pagina chiesta');
		pages[0].resolve({ messages: history.slice(0, 3), nextCursor: 'c', totalMessages: 6 });
		await until(() => asked === 2, 'seconda pagina chiesta');
		await flush();
		assert.deepEqual(session.visibleEntries.map((entry) => entry.id), shown, 'la pagina vecchia non sostituisce la coda');

		pages[1].resolve({ messages: history.slice(3), totalMessages: 6 });
		await until(() => session.isAttached, 'insediamento');
		assert.equal(session.entries.length, 6);
		assert.deepEqual(session.visibleEntries.slice(-2).map((entry) => entry.id), shown, 'stesse righe, stesso id');
		assert.equal(new Set(session.entries.map((entry) => entry.id)).size, 6, 'nessun id doppio');
		assert.deepEqual(userTexts(session), ['domanda 0', 'domanda 2', 'domanda 4']);
	});
});

describe('Domanda interrotta dalla chiusura (ASK-033)', () => {
	const html = '<form><input name="colore"></form>';
	const call = { role: 'assistant', timestamp: 2, content: [{ type: 'toolCall', id: 'ask-1', name: 'ask', arguments: { html } }] };
	const interrupted = {
		role: 'toolResult', toolCallId: 'ask-1', toolName: 'ask', isError: true, timestamp: 3,
		content: [{ type: 'text', text: 'RPC client disconnected before extension UI response completed' }]
	};
	const answer = {
		role: 'custom', customType: 'studio-ask-answer', display: true, timestamp: 4,
		content: [{ type: 'text', text: 'User answers' }],
		details: { toolCallId: 'ask-1', html, answers: [{ name: 'colore', question: 'Colore?', answer: 'Blu' }] }
	};
	const reopened = {
		type: 'extension_ui_request', method: 'editor',
		title: `studio-ask-form:${JSON.stringify({ version: 1, toolCallId: 'ask-1' })}`,
		prefill: JSON.stringify({
			version: 1, toolCallId: 'ask-1', title: 'Modulo', html, reopened: true,
			form: { sections: [], fields: [], hidden: [], questions: {} }, defaults: {}
		})
	};
	const asks = (session: Session) => session.entries.filter((entry) => entry.kind === 'tool');

	async function resumed(cwd: string, messages: unknown[]) {
		const { session, client } = openSession(cwd);
		const prompts: string[] = [];
		const send = client.send.bind(client);
		client.send = async (command: { type: string; message?: string }) => {
			if (command.type === 'prompt') prompts.push(command.message ?? '');
			if (command.type === 'get_available_commands') return { commands: [{ name: 'studio-ask' }] } as never;
			return send(command);
		};
		client.pageResponder = async () => ({ messages, totalMessages: messages.length });
		client.emit({ type: 'ready' });
		await until(() => prompts.length > 0, 'la ripresa chiede la domanda interrotta');
		return { session, client, prompts };
	}

	it('chiede il modulo alla ripresa, lo apre e la risposta chiude la stessa card', async () => {
		const { session, client, prompts } = await resumed('/tmp/ask-interrotta', [{ role: 'user', content: 'ciao', timestamp: 1 }, call, interrupted]);
		assert.deepEqual(prompts, ['/studio-ask resume']);
		assert.equal(session.canReopenAsk('ask-1'), true);
		client.emit({ ...reopened, id: 'ui-r1' });
		assert.equal(session.pendingUi?.requestId, 'ui-r1');
		assert.equal(session.canReopenAsk('ask-1'), false, 'modulo gia aperto');
		await promptBus.cancelRequest('ui-r1', undefined, true);
		client.emit({ type: 'message_start', message: answer });
		assert.equal(asks(session).length, 1);
		assert.equal((asks(session)[0] as { result?: { isError?: boolean } }).result?.isError, false);
		assert.equal(session.canReopenAsk('ask-1'), false, 'una domanda con risposta non si riapre');
	});

	it('mostra la domanda anche se omp l ha tolta dallo storico', async () => {
		const { session, client } = await resumed('/tmp/ask-sparita', [{ role: 'user', content: 'ciao', timestamp: 1 }]);
		assert.equal(asks(session).length, 0);
		client.emit({ ...reopened, id: 'ui-r2' });
		assert.equal(session.pendingUi?.requestId, 'ui-r2');
		assert.equal(asks(session).length, 1);
		await promptBus.cancelRequest('ui-r2', undefined, true);
	});

	it('rilegge la risposta dallo storico, anche in una pagina diversa o senza la chiamata', async () => {
		const { session, client } = openSession('/tmp/ask-pagine');
		const pages = [{ messages: [call, interrupted], nextCursor: 'c' }, { messages: [answer] }];
		client.pageResponder = async () => pages.shift() ?? {};
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'insediamento');
		assert.equal(asks(session).length, 1);
		assert.equal((asks(session)[0] as { result?: { isError?: boolean } }).result?.isError, false);

		const alone = openSession('/tmp/ask-sola');
		alone.client.pageResponder = async () => ({ messages: [answer] });
		alone.client.emit({ type: 'ready' });
		await until(() => alone.session.isAttached, 'insediamento');
		assert.equal(asks(alone.session).length, 1);
	});
});

describe('Chat spostata fra macchine (R-MI-101)', () => {
	it('la ripresa aspetta che omp dica quale chat ha aperto', async () => {
		const { session, client } = openSession('/tmp/ripresa-spostata');
		const state = deferred<void>();
		const send = client.send.bind(client);
		client.send = async (command: { type: string }) => {
			if (command.type === 'get_state') await state.promise;
			return (await send(command)) as never;
		};
		const resumed = session.waitUntilResumed('S', 60_000);
		const other = session.waitUntilResumed('altra', 60_000);
		client.emit({ type: 'ready' });
		await flush();
		assert.equal(session.sessionId, null, 'pronto, ma la chat aperta non e\' ancora nota');
		state.resolve();
		assert.equal(await resumed, true);
		assert.equal(await other, false, 'un\'altra chat non vale come ripresa');
	});

	it('la chiusura per spostamento non si racconta come un guasto', async () => {
		const { session, client } = openSession('/tmp/chiusa-spostata');
		client.emit({ type: 'ready' });
		await until(() => session.isAttached, 'insediamento');
		client.emit({ type: 'studio_exit', rpcId: 7, code: null, stderr: [], movedTo: 'pc-1' });
		const notice = session.entries.at(-1);
		assert.ok(notice?.kind === 'notice');
		assert.equal(notice.level, 'info');
		assert.match(notice.message, /pc-1/);
	});
});

describe('Riapertura della stessa sessione (PF-S3)', () => {
	it('una ripresa programmatica riusa il processo, la scelta esplicita lo riavvia', async () => {
		const { session, client } = openSession('/tmp/riapertura');
		let closes = 0;
		client.close = async () => {
			closes += 1;
		};
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.sessionId === 'S', 'la sessione deve insediarsi su S');

		await session.reopen('S');
		assert.equal(closes, 0, 'stessa sessione confermata e processo sano: nessun riavvio');

		await session.reopen('S', { restart: true });
		assert.equal(closes, 1, 'la scelta esplicita dallo storico riavvia come prima');
	});

	it('un id diverso da quello confermato non viene riusato', async () => {
		const { session, client } = openSession('/tmp/riapertura-altra');
		let closes = 0;
		client.close = async () => {
			closes += 1;
		};
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.sessionId === 'S', 'la sessione deve insediarsi su S');

		await session.reopen('A');
		assert.equal(closes, 1, 'la conversazione viva e\' un\'altra: si cambia davvero');
	});

	it('una ripresa superata non apre: vince quella chiesta dopo', async () => {
		const { session, client } = openSession('/tmp/riapertura-superata');
		client.close = async () => {
			client.isOpen = false;
		};
		client.emit({ type: 'ready' });
		await until(() => session.isAttached && session.sessionId === 'S', 'la sessione deve insediarsi su S');

		// Due riprese ravvicinate sullo stesso processo: dentro `reopen` la
		// seconda supersede la prima. `reopen` dice quale e' atterrata, ed e'
		// quel valore che `+page.svelte` usa per non riaprire i tab di una
		// chat mai aperta.
		const [firstLanded, secondLanded] = await Promise.all([session.reopen('A'), session.reopen('B')]);

		assert.deepEqual(client.opened, ['B'], 'si apre solo l ultima sessione chiesta');
		assert.equal(firstLanded, false, 'la ripresa superata non risulta atterrata');
		assert.equal(secondLanded, true, 'l ultima ripresa atterra');
	});
});
});

describe('LinkMachines-02: il reclamo del prompt differito', () => {
	function deferredProject(id: string) {
		return {
			id,
			machineId: 'local',
			hostProjectId: id,
			name: 'app',
			label: null,
			canonicalProjectPath: '/work/app',
			hue: 200,
			colorMode: 'auto',
			lane: {
				laneId: 'main',
				workspacePath: '/work/app',
				branch: 'main',
				surface: 'gui',
				agentState: 'idle'
			},
			layout: {},
			lastOpened: 1,
			autoDispatch: false,
			taskDefaults: null,
			worktreeResumeChat: false,
			external: false,
			identity: null
		} as never;
	}

	it('il prompt differito rilascia il reclamo se scartato e lo riprende quando parte', async () => {
		const previousProjects = projectStore.projects;
		try {
			projectStore.projects = [deferredProject('proj-defer')];
			let revision = 0;
			executionGuardStore.configure({
				selfMachineId: () => 'local',
				onlineMachines: () => ({}),
				localClaims: () => [],
				hostClaims: () => [],
				hostChoices: () => [],
				machineName: () => null,
				async send() {
					revision += 1;
					return { revision, claims: [], choices: [] };
				}
			});
			const client = new FakeClient();
			const session = new AgentSession({
				cwd: '/work/app',
				projectKey: 'proj-defer',
				laneId: 'main',
				client: client as unknown as OmpRpcClient
			});
			session.setPreflightDeps({
				searchSource: async () => ({ literal: '', matches: [], omitted: 0 }),
				getGitStatus: async () => ({ statuses: {} }),
				timeoutMs: 1
			} as never);

			assert.equal(await session.prompt('trattenuto'), 'deferred');
			assert.equal(executionGuardStore.localClaims().length, 0, 'il reclamo non resta dopo il differimento');
			session.clearPendingStartupPrompts();
			assert.equal(executionGuardStore.localClaims().length, 0, 'scartare il differito non lascia reclami');

			assert.equal(await session.prompt('spedito dopo'), 'deferred');
			const promptSent = deferred<{ agentInvoked?: boolean }>();
			const answer = client.send.bind(client);
			let prompts = 0;
			client.send = async <T,>(command: { type: string; message?: string }) => {
				if (command.type === 'prompt') {
					prompts += 1;
					return (await promptSent.promise) as T;
				}
				return answer<T>(command);
			};
			client.emit({ type: 'ready' });
			await until(() => prompts === 1, 'il prompt differito deve ripartire dopo il ready');
			assert.ok(
				executionGuardStore.localClaims().length > 0,
				'un prompt che parte deve tenere di nuovo il reclamo'
			);
			promptSent.resolve({ agentInvoked: true });
			await until(
				() => executionGuardStore.localClaims().length === 0,
				'confermato l\'invio, la sessione viva riprende il reclamo'
			);
			await session.close();
		} finally {
			projectStore.projects = previousProjects;
		}
	});
});
