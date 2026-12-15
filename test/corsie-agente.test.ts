/**
 * Tool `corsia_*` guidati dall'agente (Gate R43).
 *
 * Contratti verificati:
 * 1. Permessi per chiamante: dentro una corsia solo `fatto` e `stato`, nel
 *    Laboratorio solo `fatto`; la Principale vede tutto tranne `fatto`.
 * 2. L'estensione parla con `/v1/corsie/<verbo>` col token del bridge e
 *    inoltra il `toolCallId` della proposta (la card lo usa come chiave).
 * 3. Nessun testo per l'agente contiene istruzioni git (`git add`, merge...).
 * 4. La corsia nominata dall'agente si risolve per id, prototipo o titolo;
 *    un titolo ambiguo non sceglie a caso.
 * 5. Il riassunto di `corsia_fatto` sopravvive al giro su `lanes.json`.
 * 6. L'hook fail-closed del Laboratorio ammette `corsia_fatto` e nient'altro.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import studioLanesExtension, {
	callBridge,
	corsiaToolsFor,
	type CorsieEnvironment
} from '../extensions/studio-lanes.ts';
import { createLabToolCallHook, normalizePathForBinding } from '../extensions/studio-lab.ts';
import {
	buildLabHandoffPackage,
	classifyAgentLane,
	computeDiffstat,
	corsiaVerboOf,
	formatStatoText,
	isCorsiaTool,
	isValidBranchName,
	planBranchStart,
	proposalAgentText,
	resolveBranchRef,
	resolveLaneRef,
	verboAllowedForCaller,
	CORSIA_VERBI,
	type BranchEntry,
	type BranchLaneCandidate,
	type LaneRefCandidate
} from '../src/lib/lanes/agentLaneRoutes.ts';
import {
	laneRecordFromAgentLane,
	parseLaneStoreDocument,
	serializeLaneStoreDocument
} from '../src/lib/stores/lanePersistence.ts';
import { createMainLane, laneId, projectId, workspacePath } from '../src/lib/types/lanes.ts';
import { categorizeTool } from '../src/lib/agent/tools/categories.ts';
import { useLocale } from './locale.ts';

const BRIDGE: CorsieEnvironment = { bridgeUrl: 'http://127.0.0.1:4321/', bridgeToken: 'tok' };

interface RegisteredTool {
	name: string;
	description: string;
	approval: string;
	execute: (id: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<{
		content: { text: string }[];
		isError?: boolean;
		details?: Record<string, unknown>;
	}>;
}

/** Zod finto: basta che le chiamate a catena non esplodano. */
function fakeZod() {
	const node: Record<string, unknown> = {};
	const self = () => node;
	Object.assign(node, { optional: self, describe: self });
	return { object: self, string: self, number: self, boolean: self, enum: self, array: self };
}

function register(env: CorsieEnvironment): Map<string, RegisteredTool> {
	const tools = new Map<string, RegisteredTool>();
	studioLanesExtension(
		{
			zod: fakeZod() as never,
			registerTool: (definition: unknown) => {
				const tool = definition as RegisteredTool;
				tools.set(tool.name, tool);
			}
		},
		env
	);
	return tools;
}

describe('Gate R43 — tool corsia_* guidati dall\'agente', () => {
	describe('1. Permessi per chiamante', () => {
		it('la Principale vede tutti i verbi tranne fatto', () => {
			const tools = corsiaToolsFor({ ...BRIDGE, laneId: 'main' });
			assert.ok(tools.includes('corsia_revisione'));
			assert.deepEqual(
				[...tools].sort(),
				CORSIA_VERBI.filter((v) => v !== 'fatto').map((v) => `corsia_${v}`).sort()
			);
			assert.deepEqual(corsiaToolsFor({ ...BRIDGE }), tools, 'senza OMP_LANE_ID vale come Principale');
		});

		it('dentro un worktree solo fatto e stato, nel Laboratorio solo fatto', () => {
			assert.deepEqual(corsiaToolsFor({ ...BRIDGE, laneId: 'wt1' }), ['corsia_fatto', 'corsia_stato']);
			assert.deepEqual(corsiaToolsFor({ ...BRIDGE, laneId: 'lab-p-1', labSession: true }), ['corsia_fatto']);
		});

		it('senza bridge nessun tool', () => {
			assert.deepEqual(corsiaToolsFor({ laneId: 'main' }), []);
			assert.equal(register({}).size, 0);
		});

		it('il frontend rispecchia i permessi del bridge Rust', () => {
			for (const verbo of CORSIA_VERBI) {
				assert.equal(verboAllowedForCaller(verbo, 'main'), verbo !== 'fatto', `main/${verbo}`);
				assert.equal(verboAllowedForCaller(verbo, null), verbo !== 'fatto', `null/${verbo}`);
				assert.equal(
					verboAllowedForCaller(verbo, 'wt2'),
					verbo === 'fatto' || verbo === 'stato',
					`corsia/${verbo}`
				);
			}
		});

		it('ogni tool ha il suo livello di approvazione', () => {
			const main = register({ ...BRIDGE, laneId: 'main' });
			const approvals = Object.fromEntries([...main.values()].map((tool) => [tool.name, tool.approval]));
			assert.deepEqual(approvals, {
				corsia_avvia: 'write',
				corsia_stato: 'read',
				corsia_risultato: 'read',
				corsia_integra: 'write',
				corsia_chiudi: 'write',
				corsia_scarta: 'write',
				corsia_consegna: 'write',
				corsia_proponi: 'read',
				corsia_revisione: 'write',
				macchina_esegui: 'exec',
				macchina_stato: 'read',
				macchina_risultato: 'read',
				macchina_annulla: 'write'
			});
			assert.equal(register({ ...BRIDGE, laneId: 'wt1' }).get('corsia_fatto')?.approval, 'read');
		});
	});

	describe('2. Chiamate al bridge', () => {
		it('POST su /v1/corsie/<verbo> col token, esito ok come testo', async () => {
			const calls: Array<{ url: string; init: RequestInit }> = [];
			const fakeFetch = (async (url: string, init: RequestInit) => {
				calls.push({ url, init });
				return new Response(JSON.stringify({ ok: true, text: 'Corsia wt3 avviata', details: { corsia: 'wt3' } }));
			}) as unknown as typeof fetch;
			const result = await callBridge(BRIDGE, 'avvia', { obiettivo: 'x', tipo: 'worktree' }, undefined, fakeFetch);
			assert.equal(calls[0].url, 'http://127.0.0.1:4321/v1/corsie/avvia');
			assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer tok');
			assert.deepEqual(JSON.parse(String(calls[0].init.body)), { obiettivo: 'x', tipo: 'worktree' });
			assert.equal(result.isError, undefined);
			assert.equal(result.content[0].text, 'Corsia wt3 avviata');
			assert.equal(result.details?.corsia, 'wt3');
			assert.equal(result.details?.verbo, 'avvia');
		});

		it('un rifiuto del bridge diventa errore del tool, un JSON rotto pure', async () => {
			const denied = (async () =>
				new Response(JSON.stringify({ ok: false, text: 'Dentro una corsia sono ammessi solo corsia_fatto e corsia_stato' }), {
					status: 403
				})) as unknown as typeof fetch;
			const result = await callBridge(BRIDGE, 'integra', { messaggio: 'x' }, undefined, denied);
			assert.equal(result.isError, true);
			const broken = (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch;
			const brokenResult = await callBridge(BRIDGE, 'stato', {}, undefined, broken);
			assert.equal(brokenResult.isError, true);
			assert.match(brokenResult.content[0].text, /502/);
		});

		it('corsia_avvia inoltra il ramo quando c e', async () => {
			const original = globalThis.fetch;
			let body: Record<string, unknown> = {};
			globalThis.fetch = (async (_url: string, init: RequestInit) => {
				body = JSON.parse(String(init.body));
				return new Response(JSON.stringify({ ok: true, text: 'Avviata', details: { corsia: 'wt-7' } }));
			}) as unknown as typeof fetch;
			try {
				const tool = register({ ...BRIDGE, laneId: 'main' }).get('corsia_avvia')!;
				const result = await tool.execute('call-7', { obiettivo: 'Sistema il login', tipo: 'worktree', ramo: 'feature/login' });
				assert.deepEqual(body, { obiettivo: 'Sistema il login', tipo: 'worktree', ramo: 'feature/login' });
				assert.equal(result.isError, undefined);
				const withoutBranch = await tool.execute('call-8', { obiettivo: 'Sistema il login' });
				assert.equal(withoutBranch.isError, undefined);
				assert.equal('ramo' in body, false, 'senza ramo il campo non arriva al bridge');
			} finally {
				globalThis.fetch = original;
			}
		});

		it('tipo e corsia restano facoltativi come promesso dalla descrizione', async () => {
			const original = globalThis.fetch;
			const bodies: Record<string, unknown>[] = [];
			const urls: string[] = [];
			globalThis.fetch = (async (url: string, init: RequestInit) => {
				urls.push(String(url));
				bodies.push(JSON.parse(String(init.body)));
				return new Response(JSON.stringify({ ok: true, text: 'Fatto', details: {} }));
			}) as unknown as typeof fetch;
			try {
				const tools = register({ ...BRIDGE, laneId: 'main' });
				// Il modello puo' omettere 'tipo': l'esecuzione usa gia' worktree.
				const started = await tools.get('corsia_avvia')!.execute('call-9', { obiettivo: 'Sistema il login' });
				assert.equal(started.isError, undefined);
				assert.equal(bodies[0].tipo, 'worktree');
				// Una sola corsia aperta: integrare senza nominarla non e' un errore.
				const merged = await tools.get('corsia_integra')!.execute('call-10', { messaggio: 'Unisci il login' });
				assert.equal(merged.isError, undefined);
				assert.equal(urls[1], 'http://127.0.0.1:4321/v1/corsie/integra');
				assert.deepEqual(bodies[1], { messaggio: 'Unisci il login' });
			} finally {
				globalThis.fetch = original;
			}
		});

		it('corsia_proponi inoltra il toolCallId e gli argomenti', async () => {
			const original = globalThis.fetch;
			let body: Record<string, unknown> = {};
			globalThis.fetch = (async (_url: string, init: RequestInit) => {
				body = JSON.parse(String(init.body));
				return new Response(JSON.stringify({ ok: true, text: 'resta su main', details: { scelta: 'main' } }));
			}) as unknown as typeof fetch;
			try {
				const tool = register({ ...BRIDGE, laneId: 'main' }).get('corsia_proponi')!;
				const result = await tool.execute('call-42', { motivo: 'Cancella dist e node_modules', obiettivo: 'Pulizia build' });
				assert.deepEqual(body, { motivo: 'Cancella dist e node_modules', obiettivo: 'Pulizia build', toolCallId: 'call-42' });
				assert.equal(result.isError, undefined);
				const missing = await tool.execute('call-43', { motivo: '  ' });
				assert.equal(missing.isError, true, 'motivo vuoto non arriva al bridge');
			} finally {
				globalThis.fetch = original;
			}
		});

		it('corsia_revisione inoltra prototipo e toolCallId e resta solo della Principale', async () => {
			const original = globalThis.fetch;
			let url = '';
			let body: Record<string, unknown> = {};
			globalThis.fetch = (async (address: string, init: RequestInit) => {
				url = String(address);
				body = JSON.parse(String(init.body));
				return new Response(
					JSON.stringify({ ok: true, text: 'Brief approvato', details: { azione: 'approva', modalita: 'keep' } })
				);
			}) as unknown as typeof fetch;
			try {
				const tool = register({ ...BRIDGE, laneId: 'main' }).get('corsia_revisione')!;
				const result = await tool.execute('call-77', { prototipo: 'p-20260101-abc123' });
				assert.equal(url, `http://127.0.0.1:4321/v1/corsie/revisione`);
				assert.deepEqual(body, { prototipo: 'p-20260101-abc123', toolCallId: 'call-77' });
				assert.equal(result.isError, undefined);
				assert.equal(result.details?.verbo, 'revisione');
				const missing = await tool.execute('call-78', { prototipo: '  ' });
				assert.equal(missing.isError, true, 'prototipo vuoto non arriva al bridge');
				assert.equal(register({ ...BRIDGE, laneId: 'wt1' }).has('corsia_revisione'), false);
				assert.equal(register({ ...BRIDGE, laneId: 'lab-p-1', labSession: true }).has('corsia_revisione'), false);
				assert.match(tool.description, /Non approva mai da solo/);
				assert.match(tool.description, /Non risponde ad altre domande/);
			} finally {
				globalThis.fetch = original;
			}
		});
	});

	describe('3. Nessuna istruzione git per l\'agente', () => {
		it('le descrizioni dei tool non chiedono mai di usare git', () => {
			const tools = [...register({ ...BRIDGE, laneId: 'main' }).values(), ...register({ ...BRIDGE, laneId: 'wt1' }).values()];
			for (const tool of tools) {
				assert.doesNotMatch(tool.description, /git (add|merge|rebase|commit|worktree)\b/i, tool.name);
			}
			const integra = register({ ...BRIDGE }).get('corsia_integra')!;
			assert.match(integra.description, /conflitti NON li risolvi tu/);
			const proponi = register({ ...BRIDGE }).get('corsia_proponi')!;
			assert.match(proponi.description, /Non creare mai corsie in silenzio/);
			const avvia = register({ ...BRIDGE }).get('corsia_avvia')!;
			assert.match(avvia.description, /mai di tua iniziativa e mai in silenzio/);
		});

		it('lo stato indica come sbloccare solo il Lab con il brief in attesa', () => {
			const status = formatStatoText([
				{ laneId: 'lab-a', title: 'A', kind: 'lab', state: 'bloccata', briefPending: true },
				{ laneId: 'lab-b', title: 'B', kind: 'lab', state: 'bloccata' }
			]);
			assert.match(status, /corsia_revisione.*lab-a/);
			assert.equal(status.match(/corsia_revisione/g)?.length, 1);
		});
		it('stato e consegna non mostrano comandi git', () => {
			useLocale('it');
			const text = formatStatoText([
				{
					laneId: 'wt1',
					title: 'Login',
					kind: 'git',
					state: 'finita',
					branch: 'feature/login',
					placement: 'worktree',
					diffstat: computeDiffstat([{ path: 'a.ts', additions: 3, deletions: 1 }]),
					summary: 'Fatto'
				},
				{ laneId: 'main', title: 'principale', kind: 'git', state: 'in_corso', branch: 'main', placement: 'primary' }
			]);
			assert.match(text, /wt1 \(ramo feature\/login, in worktree\) "Login": finita/);
			assert.match(text, /main \(ramo main, copia principale\) "principale": in corso/);
			assert.match(text, /1 file, \+3 -1/);
			assert.doesNotMatch(text, /git /);
			// Il testo segue la lingua dell'interfaccia: si verifica il senso,
			// non la frase di una lingua sola.
			assert.match(proposalAgentText('main'), /copia principale|primary copy/);
			assert.match(
				proposalAgentText('worktree', { laneId: 'wt4', title: 'Prova', dispatched: true }),
				/Principale|copia principale|Main/
			);
		});
	});

	describe('4. Risoluzione della corsia nominata', () => {
		const lanes: LaneRefCandidate[] = [
			{ laneId: 'main', title: 'Principale', kind: 'git', status: 'active' },
			{ laneId: 'wt1', title: 'Login', kind: 'git', status: 'active' },
			{ laneId: 'wt2', title: 'Report', kind: 'git', status: 'closed' },
			{ laneId: 'wt3', title: 'Report', kind: 'git', status: 'active' },
			{ laneId: 'wt9', title: 'Vecchia', kind: 'git', status: 'archived' },
			{ laneId: 'lab-p-20260101-abc123', title: 'Dashboard', kind: 'lab', status: 'active', labPrototypeId: 'p-20260101-abc123' }
		];

		it('per id, prototipo o titolo', () => {
			assert.equal(resolveLaneRef(lanes, 'wt1').kind, 'found');
			const proto = resolveLaneRef(lanes, 'p-20260101-abc123');
			assert.equal(proto.kind === 'found' && proto.lane.laneId, 'lab-p-20260101-abc123');
			const title = resolveLaneRef(lanes, 'login');
			assert.equal(title.kind === 'found' && title.lane.laneId, 'wt1');
		});

		it('titolo ambiguo, archiviate e Principale non si scelgono', () => {
			assert.equal(resolveLaneRef(lanes, 'Report').kind, 'ambiguous');
			assert.equal(resolveLaneRef(lanes, 'wt9').kind, 'missing');
			assert.equal(resolveLaneRef(lanes, 'main').kind, 'missing');
			assert.equal(resolveLaneRef(lanes, '').kind, 'missing');
		});

		it('riconosce i nomi dei tool corsia', () => {
			assert.equal(corsiaVerboOf('corsia_integra'), 'integra');
			assert.equal(isCorsiaTool('corsia_proponi'), true);
			assert.equal(isCorsiaTool('corsia_merge'), false);
			assert.equal(isCorsiaTool('studio_lane_integrate'), false);
		});
	});

	describe('5. Stato sintetico e riassunto persistito', () => {
		it('bloccata quando serve l\'utente, finita dopo corsia_fatto', () => {
			assert.equal(classifyAgentLane({ status: 'conflict', agentState: 'idle' }), 'bloccata');
			assert.equal(classifyAgentLane({ status: 'active', agentState: 'attention' }), 'bloccata');
			assert.equal(classifyAgentLane({ status: 'active', agentState: 'idle', recoveryState: 'cleanup_pending' }), 'bloccata');
			assert.equal(classifyAgentLane({ status: 'active', agentState: 'working', agentSummaryAt: 5 }), 'in_corso');
			assert.equal(classifyAgentLane({ status: 'active', agentState: 'idle', agentSummaryAt: 5 }), 'finita');
			assert.equal(classifyAgentLane({ status: 'review_ready', agentState: 'unknown' }), 'finita');
			assert.equal(classifyAgentLane({ status: 'closed', agentState: 'idle' }), 'chiusa');
		});

		it('agentSummary sopravvive a lanes.json e un registro vecchio resta valido', () => {
			const pid = projectId('p1');
			const lane = {
				...laneRecordFromAgentLane({
					...createMainLane(pid, null, 'gui'),
					laneId: laneId('wt1'),
					title: 'Login',
					workspacePath: workspacePath('/repo/.omp-wt-app-wt1')
				}),
				agentSummary: 'Login rifatto, test verdi',
				agentSummaryAt: 1234
			};
			const doc = serializeLaneStoreDocument([lane], [], 3);
			const parsed = parseLaneStoreDocument(doc);
			assert.equal(parsed?.lanes[0].agentSummary, 'Login rifatto, test verdi');
			assert.equal(parsed?.lanes[0].agentSummaryAt, 1234);

			const legacy = JSON.parse(JSON.stringify(doc));
			delete legacy.lanes[0].agentSummary;
			delete legacy.lanes[0].agentSummaryAt;
			const reread = parseLaneStoreDocument(legacy);
			assert.equal(reread?.lanes.length, 1);
			assert.equal(reread?.lanes[0].agentSummary, null);
		});
	});

	describe('6. Laboratorio e consegna', () => {
		it('l\'hook fail-closed ammette corsia_fatto solo a brief approvato e blocca gli altri verbi', async () => {
			const workspace = mkdtempSync(join(tmpdir(), 'lab-ws-'));
			const previousProto = process.env.OMP_LAB_PROTOTYPE_ID;
			const previousProject = process.env.OMP_LAB_PROJECT_PATH;
			delete process.env.OMP_LAB_PROTOTYPE_ID;
			delete process.env.OMP_LAB_PROJECT_PATH;
			try {
				const hook = createLabToolCallHook({ workspaceDir: workspace, projectDir: null });
				const beforeApproval = await hook({ toolName: 'corsia_fatto', input: { riassunto: 'ok' } });
				assert.equal(beforeApproval?.block, true, 'senza brief approvato il prototipo non si chiude');

				mkdirSync(join(workspace, '.lab'));
				writeFileSync(
					join(workspace, '.lab', '.brief-approved.json'),
					JSON.stringify({
						approved: true,
						approvedAt: '2026-10-28T10:00:00.000Z',
						slug: 'brief',
						prototypeId: null,
						workspaceDir: normalizePathForBinding(workspace),
						projectDir: null
					})
				);
				assert.equal(await hook({ toolName: 'corsia_fatto', input: { riassunto: 'ok' } }), undefined);
				for (const verbo of CORSIA_VERBI.filter((v) => v !== 'fatto')) {
					const result = await hook({ toolName: `corsia_${verbo}`, input: {} });
					assert.equal(result?.block, true, `corsia_${verbo} deve restare bloccato`);
				}
			} finally {
				if (previousProto === undefined) delete process.env.OMP_LAB_PROTOTYPE_ID;
				else process.env.OMP_LAB_PROTOTYPE_ID = previousProto;
				if (previousProject === undefined) delete process.env.OMP_LAB_PROJECT_PATH;
				else process.env.OMP_LAB_PROJECT_PATH = previousProject;
				rmSync(workspace, { recursive: true, force: true });
			}
		});

		it('il pacchetto di consegna dichiara limiti e sorgenti senza i file interni', () => {
			const text = buildLabHandoffPackage({
				prototypeId: 'p-20260101-abc123',
				title: 'Dashboard',
				summary: 'Cruscotto ordini con filtri',
				workspacePath: 'C:/lab/p-20260101-abc123',
				revision: { sha: 'abcdef1234', message: 'Filtri per stato', date: '2026-10-01' },
				files: ['src/App.tsx', '.lab/meta.json', 'package.json'],
				previewUrl: 'http://127.0.0.1:5000/p',
				previewErrors: 1
			});
			assert.match(text, /abcdef1 "Filtri per stato"/);
			assert.match(text, /- src\/App\.tsx/);
			assert.doesNotMatch(text, /\.lab\/meta\.json/);
			assert.match(text, /Limiti delle simulazioni/);
			assert.match(text, /1 errori aperti/);
			assert.match(text, /stack nativo/);
		});
	});

	describe('7. Card in chat', () => {
		it('le chiamate corsia_* hanno etichette proprie', () => {
			useLocale('it');
			const summary = categorizeTool({ toolName: 'corsia_proponi', args: { motivo: 'rm -rf dist' } });
			assert.equal(summary.label, 'Operazione pericolosa, la spostiamo su un ramo isolato?');
			assert.equal(summary.detail, 'rm -rf dist');
			const avvia = categorizeTool({ toolName: 'corsia_avvia', args: { obiettivo: 'Rifai il login', ramo: 'feature/login' } });
			assert.equal(avvia.label, 'Corsia avviata');
			assert.equal(avvia.meta, 'feature/login');
			const revisione = categorizeTool({
				toolName: 'corsia_revisione',
				args: { prototipo: 'p-20260101-abc123' }
			});
			assert.equal(revisione.label, 'Revisione del brief');
			assert.equal(revisione.detail, 'p-20260101-abc123');
		});
	});

	describe('8. Ramo esistente in corsia_avvia', () => {
		const BRANCHES: BranchEntry[] = [
			{ name: 'main', kind: 'local' },
			{ name: 'feature/login', kind: 'local' },
			{ name: 'origin/feature/remote', kind: 'remote' }
		];

		function lanes(...entries: Array<[string, string | null]>): BranchLaneCandidate[] {
			return entries.map(([laneId, branch]) => ({ laneId, branch, kind: 'git' as const, status: 'active' }));
		}

		it('valida i nomi di ramo come check-ref-format', () => {
			for (const name of ['feature/login', 'fix/a-b_c', 'origin/main', 'release/2026.1']) {
				assert.equal(isValidBranchName(name), true, name);
			}
			for (const name of ['', ' ', '-x', '/x', 'x/', 'x..y', 'a//b', 'a b', 'x.lock', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', '@', 'a@{1}']) {
				assert.equal(isValidBranchName(name), false, name);
			}
			assert.equal(resolveBranchRef(BRANCHES, 'refs/heads/feature/login').kind, 'found');
			assert.equal(resolveBranchRef(BRANCHES, 'nope').kind, 'missing');
			assert.equal(resolveBranchRef(BRANCHES, 'a b').kind, 'invalid');
		});

		it('il prefisso si toglie solo per un remote noto, il locale vince', () => {
			// `origin/feature/login` e' lo stesso ramo del locale omonimo.
			const remotePrefixed = resolveBranchRef(BRANCHES, 'origin/feature/login');
			assert.equal(remotePrefixed.kind === 'found' && remotePrefixed.entry.name, 'feature/login');
			// `feature/login` esiste in locale: nessun remoto da scegliere.
			const local = resolveBranchRef(BRANCHES, 'feature/login');
			assert.equal(local.kind === 'found' && local.entry.kind, 'local');
			// `santo/x` non e' un remote: non diventa il locale `x`.
			const notARemote: BranchEntry[] = [
				{ name: 'main', kind: 'local' },
				{ name: 'x', kind: 'local' }
			];
			assert.equal(resolveBranchRef(notARemote, 'santo/x').kind, 'missing');
			// Nome senza remote ma solo remoto esistente: si trova comunque.
			const remoteOnly = resolveBranchRef(BRANCHES, 'feature/remote');
			assert.equal(remoteOnly.kind === 'found' && remoteOnly.entry.name, 'origin/feature/remote');
			assert.equal(remoteOnly.kind === 'found' && remoteOnly.entry.kind, 'remote');
		});

		it('un ramo con corsia gia aperta riusa quella corsia', () => {
			useLocale('it');
			const plan = planBranchStart({
				ramo: 'feature/login',
				lanes: lanes(['wt-1', 'feature/login'], ['wt-2', 'feature/altro']),
				branches: BRANCHES,
				primaryBranch: 'main',
				mainIdle: true
			});
			assert.deepEqual(plan, { kind: 'reuse', laneId: 'wt-1', branch: 'feature/login', placement: 'worktree' });
		});

		it('una corsia chiusa sul ramo si riapre invece di duplicare il lavoro', () => {
			useLocale('it');
			const reopen = (branch: string, status: string) =>
				planBranchStart({
					ramo: branch,
					lanes: [{ laneId: 'wt-2', branch, kind: 'git' as const, status }],
					branches: BRANCHES,
					primaryBranch: 'main',
					mainIdle: true
				});
			// La chiusura conserva ramo e cartella: riaprire e' un cambio di stato.
			assert.deepEqual(reopen('feature/login', 'closed'), {
				kind: 'reuse',
				laneId: 'wt-2',
				branch: 'feature/login',
				placement: 'worktree',
				reopen: true
			});
			// Su un ramo remoto aprire una seconda corsia sarebbe anche un errore
			// del backend: il worktree della corsia chiusa e' ancora registrato.
			const remote = reopen('feature/remote', 'closed');
			assert.equal(remote.kind === 'reuse' && remote.reopen, true);
			// Un'archiviata non torna in vita: il lavoro non c'e' piu'.
			assert.deepEqual(reopen('feature/login', 'archived'), {
				kind: 'open',
				branch: 'feature/login',
				branchKind: 'local'
			});
			// Con una corsia attiva e una chiusa sullo stesso ramo vince l'attiva.
			const both = planBranchStart({
				ramo: 'feature/login',
				lanes: [
					{ laneId: 'wt-2', branch: 'feature/login', kind: 'git', status: 'closed' },
					{ laneId: 'wt-3', branch: 'feature/login', kind: 'git', status: 'active' }
				],
				branches: BRANCHES,
				primaryBranch: 'main',
				mainIdle: true
			});
			assert.deepEqual(both, { kind: 'reuse', laneId: 'wt-3', branch: 'feature/login', placement: 'worktree' });
		});

		it('i rami remoti valgono per ogni remote, non solo origin', () => {
			const remotes: BranchEntry[] = [
				{ name: 'main', kind: 'local' },
				{ name: 'upstream/feature/x', kind: 'remote' },
				{ name: 'gitlab/fix/y', kind: 'remote' }
			];
			assert.equal(resolveBranchRef(remotes, 'upstream/feature/x').kind, 'found');
			assert.equal(resolveBranchRef(remotes, 'fix/y').kind, 'found');
			assert.deepEqual(
				planBranchStart({ ramo: 'upstream/feature/x', lanes: [], branches: remotes, primaryBranch: 'main', mainIdle: true }),
				{ kind: 'open', branch: 'upstream/feature/x', branchKind: 'remote' }
			);
		});

		it('ramo remoto: si apre sul remoto, il locale omonimo vince', () => {
			const plan = planBranchStart({
				ramo: 'origin/feature/remote',
				lanes: [],
				branches: BRANCHES,
				primaryBranch: 'main',
				mainIdle: true
			});
			assert.deepEqual(plan, { kind: 'open', branch: 'origin/feature/remote', branchKind: 'remote' });
			// `origin/feature/login` ricade sul locale `feature/login`.
			const local = planBranchStart({ ramo: 'origin/feature/login', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: true });
			assert.deepEqual(local, { kind: 'open', branch: 'feature/login', branchKind: 'local' });
			// Il nome senza remote trova il remoto quando il locale manca.
			const remoteOnly = planBranchStart({ ramo: 'feature/remote', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: true });
			assert.deepEqual(remoteOnly, { kind: 'open', branch: 'origin/feature/remote', branchKind: 'remote' });
		});

		it('ramo della copia principale: Principale se libera, errore se occupata', () => {
			useLocale('it');
			const free = planBranchStart({ ramo: 'main', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: true });
			assert.deepEqual(free, { kind: 'main', laneId: 'main', branch: 'main' });
			const busy = planBranchStart({ ramo: 'main', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: false });
			assert.equal(busy.kind, 'error');
			assert.match(busy.kind === 'error' ? busy.message : '', /copia principale.*sta lavorando/);
		});

		it('dopo un git switch esterno il ramo di main si legge da Git, non dal record (RAM-021)', () => {
			useLocale('it');
			const branches: BranchEntry[] = [
				{ name: 'main', kind: 'local' },
				{ name: 'develop', kind: 'local' },
				{ name: 'feature/x', kind: 'local' }
			];
			const staleMain = [{ laneId: 'main', branch: 'main', kind: 'git' as const, status: 'active' }];
			// Il checkout reale e' develop: li' il lavoro resta nella chat, anche
			// se il record di main dice ancora 'main'.
			assert.deepEqual(
				planBranchStart({ ramo: 'develop', lanes: staleMain, branches, primaryBranch: 'develop', mainIdle: true }),
				{ kind: 'main', laneId: 'main', branch: 'develop' }
			);
			// main non e' piu' il checkout: il vecchio record non deve riusare la
			// chat di main, serve una cartella isolata sul ramo.
			assert.deepEqual(
				planBranchStart({ ramo: 'main', lanes: staleMain, branches, primaryBranch: 'develop', mainIdle: true }),
				{ kind: 'open', branch: 'main', branchKind: 'local' }
			);
			// Lo stesso vale per un ramo qualsiasi rimasto nel record vecchio.
			const staleOther = [{ laneId: 'main', branch: 'feature/x', kind: 'git' as const, status: 'active' }];
			assert.deepEqual(
				planBranchStart({ ramo: 'feature/x', lanes: staleOther, branches, primaryBranch: 'develop', mainIdle: true }),
				{ kind: 'open', branch: 'feature/x', branchKind: 'local' }
			);
		});

		it('ramo sconosciuto: errore chiaro, nessuna corsia aperta', () => {
			useLocale('it');
			const plan = planBranchStart({ ramo: 'feature/inesistente', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: true });
			assert.equal(plan.kind, 'error');
			assert.match(plan.kind === 'error' ? plan.message : '', /non esiste in questo progetto/);
			const invalid = planBranchStart({ ramo: 'feature/..x', lanes: [], branches: BRANCHES, primaryBranch: 'main', mainIdle: true });
			assert.match(invalid.kind === 'error' ? invalid.message : '', /nome di ramo valido/);
		});

		it('nessuna coda: con cinque agenti al lavoro il sesto ramo parte subito', () => {
			const busy = lanes(
				['wt-1', 'feature/1'],
				['wt-2', 'feature/2'],
				['wt-3', 'feature/3'],
				['wt-4', 'feature/4'],
				['wt-5', 'feature/5']
			);
			const plan = planBranchStart({
				ramo: 'feature/sesto',
				lanes: busy,
				branches: [...BRANCHES, { name: 'feature/sesto', kind: 'local' }],
				primaryBranch: 'main',
				mainIdle: false
			});
			assert.deepEqual(plan, { kind: 'open', branch: 'feature/sesto', branchKind: 'local' });
		});
	});
});
