/**
 * Compatibilita' OMP 19.8: modalita' native di loop, goal, guided-goal e
 * piano. Un solo gestore per comando: i percorsi Studio restano quelli della
 * GUI, lo stato nativo ripreso da `get_state`/`loop_updated` non avvia un
 * secondo ciclo e le guardie del Piano non si sovrappongono.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent, RpcLoopState } from '../src/lib/agent/wire.ts';
import {
	nativeLoopView,
	parseNativeLoop,
	routeLoopSlash
} from '../src/lib/agent/loopMode.ts';
import { routePlanSlash, routeGoalSlash } from '../src/lib/agent/slashRouter.ts';
import { routeComposerSubmit } from '../src/lib/agent/composerSubmit.ts';

register('./session-svelte-loader.mjs', import.meta.url);
// L'import statico precederebbe la registrazione del compilatore delle rune.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { setPlanRoleSource } = await import('../src/lib/agent/planController.svelte.ts');
setPlanRoleSource({ ensureLoaded: async () => {}, roles: () => ({}), knownSelectors: () => undefined });

if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
	Object.assign(globalThis, { window: globalThis });
}
Object.assign(globalThis, {
	dispatchEvent: (globalThis as { dispatchEvent?: unknown }).dispatchEvent ?? (() => true)
});

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function deferred<T>() {
	return Promise.withResolvers<T>();
}

class FakeClient {
	handler: ((event: AgentSessionEvent) => void) | null = null;
	epoch = 1;
	id = 7;
	isOpen = true;
	sent: { type: string; message?: string; [key: string]: unknown }[] = [];
	state: Record<string, unknown> = { sessionId: 'S', isStreaming: false };
	nextState: (() => Promise<Record<string, unknown>>) | null = null;

	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}

	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}

	async send<T>(command: { type: string; [key: string]: unknown }): Promise<T> {
		this.sent.push(command);
		if (command.type === 'get_state') {
			if (this.nextState) return (await this.nextState()) as T;
			return this.state as T;
		}
		if (command.type === 'get_available_commands') return { commands: [] } as T;
		if (command.type === 'goal') {
			const active = Array.isArray(this.sent) && this.sent.filter((c) => c.type === 'goal').length > 0;
			if (active && command.op === 'create') {
				return {
					state: {
						enabled: true,
						mode: 'active',
						goal: {
							id: 'g1',
							objective: String(command.objective ?? ''),
							status: 'active',
							tokensUsed: 0,
							timeUsedSeconds: 0,
							createdAt: 0,
							updatedAt: 0
						}
					},
					goal: null
				} as T;
			}
			return {} as T;
		}
		return {} as T;
	}
	async respondUi() {}
	async abortAndRestoreQueue() {
		return null;
	}
	async abort() {}
	async forceKill() {}
	async close() {}
}

type Session = InstanceType<typeof AgentSession>;

function openSession(): { session: Session; client: FakeClient } {
	const client = new FakeClient();
	const session = new AgentSession({ cwd: '/work/modes', client: client as unknown as OmpRpcClient });
	session.isReady = true;
	session.isAttached = true;
	return { session, client };
}

function loopState(patch: Partial<RpcLoopState> = {}): RpcLoopState {
	return { state: 'running', limit: { kind: 'iterations', initial: 5, remaining: 3 }, ...patch };
}

describe('OMP-03: instradamento di comandi e modalita', () => {
	it('/plan distingue toggle, on, off e richiesta con testo', () => {
		assert.deepEqual(routePlanSlash('/plan'), { kind: 'plan', argument: '' });
		assert.deepEqual(routePlanSlash('/plan on'), { kind: 'plan-on' });
		assert.deepEqual(routePlanSlash('/plan off'), { kind: 'plan-off' });
		assert.deepEqual(routePlanSlash('/plan aggiungi export'), { kind: 'plan', argument: 'aggiungi export' });
		assert.deepEqual(routePlanSlash('/plan-review'), { kind: 'plan-review' });
		assert.equal(routePlanSlash('/planner'), null);
	});

	it('/loop off termina in ogni stato; /goal distingue i sottocomandi', () => {
		assert.deepEqual(routeLoopSlash('off', false), { kind: 'stop' });
		assert.deepEqual(routeLoopSlash('off', true), { kind: 'stop' });
		assert.equal(routeLoopSlash('', false).kind, 'setup');
		assert.deepEqual(routeGoalSlash('/goal set x'), { kind: 'create', objective: 'x', replace: true });
		assert.deepEqual(routeGoalSlash('/goal set'), { kind: 'usage' });
		assert.deepEqual(routeGoalSlash('/goal show'), { kind: 'show' });
		assert.deepEqual(routeGoalSlash('/goal resume'), { kind: 'resume' });
		assert.deepEqual(routeGoalSlash('/goal drop'), { kind: 'drop' });
		assert.deepEqual(routeGoalSlash('/goal budget 2M'), { kind: 'budget', argument: '2M' });
		assert.deepEqual(routeGoalSlash('/guided-goal idea'), { kind: 'interview', idea: 'idea' });
		for (const line of ['/loop', '/goal', '/guided-goal', '/plan']) {
			assert.equal(routeComposerSubmit(line).kind, 'studio', line);
		}
	});

	it('legge lo stato nativo del loop e lo proietta senza inventare un secondo ciclo', () => {
		const native = loopState() as RpcLoopState;
		assert.deepEqual(parseNativeLoop(native), native);
		assert.equal(parseNativeLoop({ state: 'boh' }), null);
		const view = nativeLoopView(native, null, { restored: true, now: 1000 })!;
		assert.equal(view.origin, 'native');
		assert.equal(view.restored, true);
		assert.equal(view.status, 'running');
		assert.equal(view.giro, 2);
		assert.equal(view.limit?.kind === 'iterations' ? view.limit.initial : 0, 5);
		const paused = nativeLoopView({ ...native, state: 'paused' }, view, { now: 2000 })!;
		assert.equal(paused.status, 'paused');
		assert.equal(paused.origin, 'native');
	});
});

describe('OMP-03: sessione con stato nativo', () => {
	it('budget e sostituzione raggiungono solo il builtin della sessione', async () => {
		const { session, client } = openSession();
		assert.equal(await session.changeGoal('budget', '2M'), false);
		session.availableCommands = [{ name: 'goal', source: 'builtin' }];
		assert.equal(await session.changeGoal('budget', 'off'), true);
		assert.equal(await session.changeGoal('set', 'nuovo obiettivo'), true);
		assert.deepEqual(client.sent.filter(c => c.type === 'prompt').map(c => c.message),
			['/goal budget off', '/goal set nuovo obiettivo']);
	});

	it('loop nativo ripreso da get_state: attivo, distinto dal locale, mai un secondo avvio', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false, loop: loopState(), planModeEnabled: false };
		await session.refreshState();
		assert.equal(session.loopActive, true);
		assert.equal(session.nativeLoop?.state, 'running');
		assert.equal(session.loop?.origin, 'native');
		assert.equal(session.loop?.restored, true);
		assert.equal(session.loop?.giro, 2);

		// Un nuovo /loop locale non deve avviare un secondo ciclo.
		client.sent = [];
		const started = await session.startLoopCommand('/loop 2 --until true non partire');
		assert.equal(started, false);
		assert.equal(client.sent.some((c) => c.type === 'prompt' && String(c.message ?? '').startsWith('/loop')), false);

		// Pausa: abort dell'host + loop_updated del motore.
		client.sent = [];
		assert.equal(await session.pauseLoop(), true);
		assert.equal(client.sent.some((c) => c.type === 'abort'), true);
		client.emit({ type: 'loop_updated', loop: loopState({ state: 'paused' }) });
		assert.equal(session.loop?.status, 'paused');
		assert.equal(session.loopActive, true);

		// Ripresa: manda il prompt al motore mantenendo limite/condizione esistenti.
		session.entries.push({ id: 1, kind: 'user', content: 'correggi il test', images: [] } as never);
		client.sent = [];
		assert.equal(await session.resumeLoop(), false);
		assert.equal(await session.resumeLoop('/loop off'), false);
		assert.equal(await session.resumeLoop('2 controlli'), true);
		assert.deepEqual(client.sent.filter(c => c.type === 'prompt').map(c => c.message), ['2 controlli']);

		// Stop nativo e termine (`null`): lo stato torna spento.
		client.sent = [];
		assert.equal(await session.stopLoop(), true);
		assert.equal(client.sent.find((c) => c.type === 'prompt')?.message, '/loop off');
		client.emit({ type: 'loop_updated', loop: null });
		assert.equal(session.loopActive, false);
		assert.equal(session.loop, null);
		assert.equal(session.nativeLoop, null);
	});

	it('una risposta get_state in volo non annulla un loop_updated piu recente', async () => {
		const { session, client } = openSession();
		const stale = deferred<Record<string, unknown>>();
		client.nextState = () => stale.promise;
		const pending = session.refreshState();
		client.emit({ type: 'loop_updated', loop: null });
		stale.resolve({ sessionId: 'S', loop: loopState(), planModeEnabled: false });
		await pending;
		assert.equal(session.loopActive, false);
		assert.equal(session.nativeLoop, null);
	});

	it('cambio chat: il loop nativo non segue la sessione nuova', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false, loop: loopState(), planModeEnabled: false };
		await session.refreshState();
		assert.equal(session.loopActive, true);
		client.emit({ type: 'studio_rebind' });
		assert.equal(session.loopActive, false);
		assert.equal(session.nativeLoop, null);
		assert.equal(session.loop, null);
	});

	it('piano nativo da planModeEnabled: una sola guardia, off con il comando nativo', async () => {
		const { session, client } = openSession();
		client.state = { sessionId: 'S', isStreaming: false, planModeEnabled: true };
		await session.refreshState();
		assert.equal(session.plan.active, true);
		assert.equal(session.plan.nativeActive, true);
		assert.equal(session.plan.nativeOnly, true);
		client.sent = [];
		await session.plan.enter();
		assert.equal(client.sent.some((c) => c.type === 'prompt' && c.message === '/studio-plan on'), false);

		client.sent = [];
		await session.plan.exit();
		assert.equal(session.plan.active, false);
		assert.equal(client.sent.find((c) => c.type === 'prompt')?.message, '/plan off');

		// Percorso Studio invariato: on/off passano dall'estensione, non dal builtin.
		client.state = { sessionId: 'S', isStreaming: false, planModeEnabled: false };
		await session.refreshState();
		client.sent = [];
		await session.plan.enter();
		await session.plan.enter();
		assert.equal(client.sent.filter((c) => c.type === 'prompt').map((c) => c.message).join('|'), '/studio-plan on');
		await session.plan.exit();
		assert.equal(session.plan.active, false);
		assert.equal(client.sent.at(-1)?.message, '/studio-plan off');
	});

	it('goal guidato: una domanda per volta, annullamento e ripresa non duplicano l\'obiettivo', () => {
		const { session } = openSession();
		assert.equal(session.startGuidedGoal(''), true);
		assert.equal(session.guidedGoal?.phase, 'idea');
		const questions = () =>
			session.entries.filter((entry) => entry.kind === 'guided-goal' && entry.part === 'question').length;
		assert.equal(questions(), 1);
		session.answerGuidedGoal('Rendi veloce l’avvio');
		assert.equal(questions(), 2, 'idea + prima domanda, una per volta');
		session.cancelGuidedGoal();
		assert.equal(session.guidedGoal?.phase, 'cancelled');
		assert.equal(session.startGuidedGoal('Rendi veloce l’avvio'), true);
		assert.equal(session.guidedGoal?.phase, 'asking');
		assert.equal(questions(), 3, 'la ripresa aggiunge una sola domanda nuova');
	});

	it('goal guidato: un solo primo turno, niente doppioni alla conferma ne durante un loop', async () => {
		const { session, client } = openSession();
		assert.deepEqual(routeGoalSlash('/goal set fatto'), { kind: 'create', objective: 'fatto', replace: true });
		assert.equal(session.startGuidedGoal('rendi veloce l’avvio'), true);
		// Si risponde con le opzioni consigliate fino alla bozza.
		for (let i = 0; i < 5; i++) {
			const field = ['criteria', 'verification', 'cap', 'boundaries', 'stop'][i] as
				| 'criteria'
				| 'verification'
				| 'cap'
				| 'boundaries'
				| 'stop';
			const interview = session.guidedGoal!;
			const question = interview.questions.find((q) => q.field === field)!;
			const option = question.options.find((o) => o.recommended) ?? question.options[0];
			session.answerGuidedGoal(option.value);
		}
		assert.equal(session.guidedGoal?.phase, 'draft');
		client.sent = [];
		const gate = deferred<void>();
		const original = client.send.bind(client);
		let goalCalls = 0;
		client.send = async <T>(command: { type: string; [key: string]: unknown }): Promise<T> => {
			if (command.type === 'goal') {
				goalCalls++;
				await gate.promise;
			}
			return original<T>(command);
		};
		const first = session.launchGuidedGoal();
		const second = session.launchGuidedGoal();
		assert.equal(await second, false);
		gate.resolve();
		assert.equal(await first, true);
		assert.equal(goalCalls, 1);
		assert.equal(session.guidedGoal?.phase, 'started');
		client.send = original;

		// Con un goal attivo il loop Studio non parte e viceversa.
		const activeGoal = { enabled: true, mode: 'active' as const, goal: { id: 'g1', objective: 'fatto', status: 'active' as const, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 0, updatedAt: 0 } };
		client.emit({ type: 'goal_updated', state: activeGoal });
		client.sent = [];
		assert.equal(await session.startLoopCommand('/loop 2 fatto'), false);
		assert.equal(client.sent.some((c) => c.type === 'prompt'), false);
		// Durante un loop, resume del goal non invia un secondo ciclo.
		client.emit({ type: 'loop_updated', loop: loopState() });
		client.sent = [];
		assert.equal(await session.setGoalOp('resume'), false);
		assert.equal(client.sent.some((c) => c.type === 'goal'), false);
		// Anche un nuovo goal non parte durante un loop.
		client.emit({ type: 'goal_updated', state: null });
		client.sent = [];
		assert.equal(await session.createGoal('altro obiettivo'), false);
		assert.equal(client.sent.some((c) => c.type === 'goal'), false);
	});
});
