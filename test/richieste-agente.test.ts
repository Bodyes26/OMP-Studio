/**
 * Richieste di un agente che aspettano un clic (RAM-044): devono vedersi anche
 * quando la chiamata non ha una card in trascrizione.
 *
 * Il tool dell'estensione e il servizio della GUI girano davvero; fra i due,
 * al posto del bridge Rust, c'e' una `fetch` che consegna la richiesta e
 * risolve con `lane_bridge_respond`. Gli id delle chiamate sono quelli
 * osservati con omp 19.9.2: `call_1` diretta, `call_1:cmd:0` da bash.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import studioLanesExtension from '../extensions/studio-lanes.ts';
import type { Project } from '../src/lib/stores/projects.svelte.ts';
import { canonicalProjectPath, createMainLane, projectId } from '../src/lib/types/lanes.ts';
import { useLocale } from './locale.ts';

// Il servizio importa componenti Svelte: il loader va registrato prima.
register('./session-svelte-loader.mjs', import.meta.url);
const { agentLanes } = await import('../src/lib/lanes/agentLanes.svelte.ts');
const { sessionRegistry } = await import('../src/lib/agent/sessionRegistry.ts');
const { projectStore } = await import('../src/lib/stores/projects.svelte.ts');

const PROJECT = projectId('project-richieste');

interface ToolResult {
	content: { text: string }[];
	isError?: boolean;
	details?: Record<string, unknown>;
}
interface Tool {
	name: string;
	loadMode?: string;
	execute(id: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult>;
}

function laneTools(): Map<string, Tool> {
	const node: Record<string, unknown> = {};
	const self = () => node;
	Object.assign(node, { optional: self, describe: self });
	const tools = new Map<string, Tool>();
	studioLanesExtension(
		{
			zod: { object: self, string: self, number: self, boolean: self, enum: self, array: self } as never,
			registerTool: (definition: unknown) => void tools.set((definition as Tool).name, definition as Tool)
		},
		{ bridgeUrl: 'http://127.0.0.1:1', bridgeToken: 'tok', laneId: 'main' }
	);
	return tools;
}

describe('RAM-044: richieste in attesa di un clic', () => {
	const saved = {
		window: (globalThis as { window?: unknown }).window,
		storage: (globalThis as { localStorage?: unknown }).localStorage,
		fetch: globalThis.fetch,
		projects: projectStore.projects
	};
	let waiting: Map<string, (response: unknown) => void>;
	let notes: { level: string; text: string }[];
	let count = 0;

	let timeouts: unknown[];

	const loose = () => agentLanes.looseRequests(PROJECT);
	const propose = (toolCallId: string, signal?: AbortSignal) =>
		laneTools().get('corsia_proponi')!.execute(toolCallId, { motivo: 'rm -rf dist', obiettivo: 'Pulizia' }, signal);

	beforeEach(() => {
		useLocale('it');
		waiting = new Map();
		notes = [];
		timeouts = [];
		Object.assign(globalThis, {
			localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
			window: {
				setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
				__TAURI_INTERNALS__: {
					invoke: async (command: string, payload: { requestId?: string; response?: unknown } = {}) => {
						if (command !== 'lane_bridge_respond') return null;
						const answer = waiting.get(payload.requestId!);
						// Come il bridge: chi se n'e' andato non riceve piu' nulla.
						if (!answer) throw new Error('richiesta scaduta');
						waiting.delete(payload.requestId!);
						answer(payload.response);
						return null;
					}
				}
			}
		});
		globalThis.fetch = ((url: string, init: RequestInit & { timeout?: unknown }) => {
			const requestId = `req_${++count}`;
			const { promise, resolve, reject } = Promise.withResolvers<Response>();
			timeouts.push(init.timeout);
			waiting.set(requestId, (response) => resolve(new Response(JSON.stringify(response))));
			init.signal?.addEventListener('abort', () => {
				waiting.delete(requestId);
				reject(new DOMException('annullato', 'AbortError'));
				agentLanes.handleBridgeClosed(requestId);
			});
			void agentLanes.handleBridgeRequest({
				requestId, route: url.split('/').at(-1), ownerKind: 'agent', ownerId: 1, projectId: PROJECT,
				callerLaneId: 'main', cwd: '/repos/app', laneId: null, message: '', body: JSON.parse(String(init.body))
			});
			return promise;
		}) as typeof fetch;
		const lane = createMainLane(PROJECT, canonicalProjectPath('/repos/app'), 'gui');
		projectStore.projects = [{ id: PROJECT, name: 'App', canonicalProjectPath: '/repos/app', lane } as Project];
		sessionRegistry.setLaneSession(PROJECT, 'main', {
			laneId: 'main', projectKey: PROJECT, sessionKey: `lane:${PROJECT}:main`, scope: 'lane', machineId: 'local',
			pushNotice: (level: string, text: string) => notes.push({ level, text })
		} as never);
	});

	afterEach(() => {
		agentLanes.proposals = {};
		agentLanes.resolvedProposals = {};
		sessionRegistry.removeLaneSession(PROJECT, 'main');
		projectStore.projects = saved.projects;
		globalThis.fetch = saved.fetch;
		Object.assign(globalThis, { window: saved.window, localStorage: saved.storage });
	});

	it('da bash: nessuna card in chat, la richiesta compare nel riquadro e il clic arriva al tool', async () => {
		const result = propose('call_1:cmd:0');
		// Senza, Bun chiude l'attesa dopo 5 minuti e la scheda resta orfana.
		assert.deepEqual(timeouts, [false]);
		const [request] = loose();
		assert.equal(request?.kind, 'proposal');
		assert.equal(request.kind === 'proposal' && request.proposal.motivo, 'rm -rf dist');
		assert.deepEqual(agentLanes.looseRequests('altro-progetto'), []);

		await agentLanes.resolveProposal(request.key, 'main');
		assert.equal((await result).details?.scelta, 'main');
		assert.deepEqual(loose(), []);
		assert.deepEqual(notes, []);
	});

	it('diretta: la card in chat basta, e se viene smontata subentra il riquadro', async () => {
		const detach = agentLanes.attachCard('call_1');
		const result = propose('call_1');
		assert.deepEqual(loose(), [], 'la stessa domanda non si vede due volte');
		detach();
		assert.equal(loose()[0]?.key, 'call_1');
		const again = agentLanes.attachCard('call_1');
		await agentLanes.resolveProposal('call_1', 'main');
		assert.equal((await result).isError, undefined);
		again();
	});

	it('annullata: la richiesta sparisce con un avviso e il tool ha un esito esplicito', async () => {
		const stop = new AbortController();
		const result = propose('call_2:cmd:0', stop.signal);
		const key = loose()[0].key;
		stop.abort();
		assert.match((await result).content[0].text, /corsia_proponi (annullato|cancelled)/);
		assert.equal((await result).isError, true);
		assert.deepEqual(loose(), []);
		assert.equal(notes.length, 1);
		assert.match(notes[0].text, /rm -rf dist/);
		// Un clic gia' partito non deve creare nulla per un agente che non c'e'.
		await agentLanes.resolveProposal(key, 'worktree');
		assert.equal(agentLanes.resolvedProposals[key], undefined);
	});

	it('scelta che non arriva piu a nessuno: lo dice un avviso, non il silenzio', async () => {
		void propose('call_3:cmd:0');
		waiting.clear();
		await agentLanes.resolveProposal(loose()[0].key, 'main');
		assert.deepEqual(loose(), []);
		assert.equal(notes[0]?.level, 'warning');
	});

	it('i tool che aspettano un clic restano tool diretti, non solo comandi di bash', () => {
		const essential = [...laneTools().values()].filter((tool) => tool.loadMode === 'essential').map((tool) => tool.name);
		assert.deepEqual(essential.sort(), ['corsia_proponi', 'corsia_revisione']);
	});
});
