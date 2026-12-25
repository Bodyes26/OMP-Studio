/**
 * R-MI-77 / D-C2 — Anteprime e diagrammi prodotti su un'altra macchina.
 *
 * Difende quello che il difetto F1/F2 non faceva:
 * 1. `project_id` di un evento remoto e' l'id dell'host; qui si rimappa sulla
 *    copia di questa finestra (`<macchina>::<id>`) solo quando la copia e'
 *    nota, altrimenti si scarta.
 * 2. Un solo progetto locale con la corsia `main` non cattura mai un evento
 *    remoto: senza rimappatura finirebbe proprio li'.
 * 3. Le corsie remote fanno parte del contesto di instradamento, cosi' anche
 *    una corsia worktree dell'altra macchina trova la sua superficie.
 * 4. Il nome dell'evento passa da un'allowlist: da `link:surface-event` non
 *    puo' arrivare un nome arbitrario che apre un pannello (F18).
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
	SURFACE_EVENTS,
	copyProjectId,
	isSurfaceEvent,
	mapRemoteSurfaceEvent,
	parseRemoteSurfaceEvent,
	type SurfacePayload
} from '../src/lib/remote/surfaceEvents.ts';
import { resolveTargetLane, type LaneResolutionContext } from '../src/lib/agent/laneRouting.ts';
import { LaneSurfaceManager, activeSurfaceTab, type LanePreviewPayload } from '../src/lib/agent/laneSurfaces.ts';

const MAC = 'mac-1';

/** Finestra Windows con un solo progetto locale; il Mac ha lo stesso progetto. */
function localOnlyContext(): LaneResolutionContext {
	return {
		projects: [
			{
				id: 'local-omp',
				canonicalProjectPath: 'C:/repos/omp',
				lane: { laneId: 'main', workspacePath: 'C:/repos/omp' }
			}
		],
		lanes: [
			{ projectId: 'local-omp', laneId: 'main', workspacePath: 'C:/repos/omp' }
		],
		activeProjectId: 'local-omp',
		activeLaneId: 'main'
	};
}

/** Stessa finestra, con la copia del Mac in barra e le sue corsie proiettate. */
function withRemoteCopyContext(): LaneResolutionContext {
	return {
		projects: [
			{
				id: 'local-omp',
				canonicalProjectPath: 'C:/repos/omp',
				lane: { laneId: 'main', workspacePath: 'C:/repos/omp' }
			},
			{
				id: copyProjectId(MAC, 'p1'),
				canonicalProjectPath: '/Users/mac/dev/omp',
				lane: { laneId: 'main', workspacePath: '/Users/mac/dev/omp' }
			}
		],
		lanes: [
			{ projectId: 'local-omp', laneId: 'main', workspacePath: 'C:/repos/omp' },
			{ projectId: copyProjectId(MAC, 'p1'), laneId: 'main', workspacePath: '/Users/mac/dev/omp' },
			{
				projectId: copyProjectId(MAC, 'p1'),
				laneId: 'lane-auth',
				workspacePath: '/Users/mac/dev/.omp-wt-omp-lane-auth'
			}
		],
		activeProjectId: 'local-omp',
		activeLaneId: 'main'
	};
}

/** Payload come lo scrive l'estensione sulla macchina che esegue. */
function hostPreview(overrides: Partial<LanePreviewPayload> = {}): LanePreviewPayload {
	return {
		id: 'prev-1',
		title: 'Card',
		file_path: 'proto/card.html',
		cwd: '/Users/mac/dev/omp',
		session_id: 'sess-mac-1',
		lane_id: 'main',
		project_id: 'p1',
		...overrides
	};
}

/** La scheda di superficie scelta in una corsia, `null` se si vede il file. */
function shown(surfaces: LaneSurfaceManager, projectId: string, laneId: string) {
	return activeSurfaceTab(surfaces.getLaneSurface(projectId, laneId), true);
}

/** File dell'anteprima a video in una corsia. */
function previewFile(surfaces: LaneSurfaceManager, projectId: string, laneId: string) {
	const tab = shown(surfaces, projectId, laneId);
	return tab?.kind === 'preview' ? tab.filePath : null;
}

describe('R-MI-77 — superfici dell’altra macchina', () => {
	let surfaces: LaneSurfaceManager;

	beforeEach(() => {
		surfaces = new LaneSurfaceManager();
	});

	describe('1. Rimappatura degli id e scarto esplicito', () => {
		it('rimappa project_id sulla copia di questa finestra', () => {
			const known = new Set([copyProjectId(MAC, 'p1')]);
			const mapped = mapRemoteSurfaceEvent(MAC, hostPreview(), known);
			assert.ok(mapped);
			assert.equal(mapped.project_id, `${MAC}::p1`);
			assert.equal(mapped.file_path, 'proto/card.html');
			// Il payload originale non si tocca: altri lettori lo usano com'e'.
			assert.equal(hostPreview().project_id, 'p1');
		});

		it('scarta l’evento quando la copia non e’ in barra', () => {
			assert.equal(mapRemoteSurfaceEvent(MAC, hostPreview(), new Set(['local-omp'])), null);
			// Altro id dello stesso progetto: nessun indovinare per somiglianza.
			assert.equal(mapRemoteSurfaceEvent(MAC, hostPreview(), new Set(['other::p1'])), null);
		});

		it('scarta un evento senza project_id invece di fidarsi di corsia e cwd', () => {
			const noProject = hostPreview({ project_id: undefined });
			assert.equal(mapRemoteSurfaceEvent(MAC, noProject, new Set([copyProjectId(MAC, 'p1')])), null);
			const blank = hostPreview({ project_id: '  ' });
			assert.equal(mapRemoteSurfaceEvent(MAC, blank, new Set([copyProjectId(MAC, 'p1')])), null);
		});
	});

	describe('2. Il progetto locale omonimo non cattura l’evento', () => {
		it('un solo progetto locale con la corsia main non apre l’anteprima remota', () => {
			const context = localOnlyContext();
			// Payload senza `project_id`: il cwd e' un percorso dell'altra
			// macchina, sconosciuto qui. Prova che il pericolo e' reale: senza
			// lo scarto esplicito il ripiego single-lane sceglie `main` locale.
			const payload = hostPreview({ project_id: undefined });
			const leak = resolveTargetLane(
				{ projectId: null, laneId: payload.lane_id, cwd: payload.cwd },
				context
			);
			assert.equal(leak.matched, true);
			assert.equal(leak.projectId, 'local-omp');

			// Il percorso completo del listener: parse, rimappatura, instradamento
			// solo se la copia e' nota.
			const known = new Set(context.projects.map((project) => project.id));
			const parsed = parseRemoteSurfaceEvent({ machine: MAC, event: 'preview://new', payload });
			assert.ok(parsed);
			const mapped = mapRemoteSurfaceEvent(parsed.machine, parsed.payload, known);
			assert.equal(mapped, null);
			assert.equal(previewFile(surfaces, 'local-omp', 'main'), null);
			assert.equal(shown(surfaces, 'local-omp', 'main'), null);
		});

		it('un id di progetto sconosciuto non si risolve con la sola corsia', () => {
			// Difesa in profondita': anche se un payload arrivasse senza la
			// rimappatura, la corsia `main` di un altro progetto non lo prende.
			const resolution = resolveTargetLane(
				{ projectId: 'p1', laneId: 'main', cwd: '/Users/mac/dev/omp' },
				localOnlyContext()
			);
			assert.equal(resolution.matched, false);
			assert.equal(resolution.isAmbiguous, true);
		});
	});

	describe('3. Instradamento sulla copia giusta', () => {
		it('l’anteprima rimappata apre la corsia Principale della copia remota', () => {
			const context = withRemoteCopyContext();
			const mapped = mapRemoteSurfaceEvent(
				MAC,
				hostPreview(),
				new Set(context.projects.map((project) => project.id))
			);
			assert.ok(mapped);

			const routed = surfaces.routePreviewEvent(mapped, context);
			assert.equal(routed.handled, true);
			assert.equal(routed.targetProjectId, `${MAC}::p1`);
			assert.equal(routed.targetLaneId, 'main');

			assert.equal(previewFile(surfaces, `${MAC}::p1`, 'main'), 'proto/card.html');
			assert.equal(shown(surfaces, 'local-omp', 'main'), null);
		});

		it('una corsia worktree remota trova la sua superficie con le corsie remote nel contesto', () => {
			const context = withRemoteCopyContext();
			const payload = hostPreview({
				id: 'prev-auth',
				lane_id: 'lane-auth',
				cwd: '/Users/mac/dev/.omp-wt-omp-lane-auth',
				file_path: 'proto/login.html'
			});
			const mapped = mapRemoteSurfaceEvent(
				MAC,
				payload,
				new Set(context.projects.map((project) => project.id))
			);
			assert.ok(mapped);

			const routed = surfaces.routePreviewEvent(mapped, context);
			assert.equal(routed.handled, true);
			assert.equal(routed.targetLaneId, 'lane-auth');
			assert.equal(
				previewFile(surfaces, `${MAC}::p1`, 'lane-auth'),
				'proto/login.html'
			);
			// La Principale della stessa copia non si muove.
			assert.equal(shown(surfaces, `${MAC}::p1`, 'main'), null);
		});

		it('un diagramma remoto arriva alla whiteboard della copia remota', () => {
			const context = withRemoteCopyContext();
			const mapped = mapRemoteSurfaceEvent(
				MAC,
				{ ...hostPreview({ file_path: undefined }), id: 'diag-1', mermaid: 'graph TD\nA-->B' },
				new Set(context.projects.map((project) => project.id))
			);
			assert.ok(mapped);
			const routed = surfaces.routeDiagramEvent(mapped, context);
			assert.equal(routed.handled, true);
			const tab = shown(surfaces, `${MAC}::p1`, 'main');
			assert.ok(tab?.kind === 'diagram');
			assert.equal(tab.payload.id, 'diag-1');
		});
	});

	describe('4. Forma e allowlist di link:surface-event', () => {
		it('accetta solo gli eventi di superficie', () => {
			for (const name of SURFACE_EVENTS) assert.equal(isSurfaceEvent(name), true);
			assert.equal(isSurfaceEvent('studio://file-changed'), false);
			assert.equal(isSurfaceEvent('plugin:shell|execute'), false);
			assert.equal(isSurfaceEvent(null), false);
		});

		it('valida macchina, evento e payload', () => {
			const good = parseRemoteSurfaceEvent({
				machine: MAC,
				event: 'preview://new',
				payload: hostPreview()
			});
			assert.equal(good?.machine, MAC);
			assert.equal(good?.event, 'preview://new');

			assert.equal(parseRemoteSurfaceEvent(null), null);
			assert.equal(parseRemoteSurfaceEvent('preview://new'), null);
			assert.equal(
				parseRemoteSurfaceEvent({ machine: '', event: 'preview://new', payload: hostPreview() }),
				null
			);
			assert.equal(
				parseRemoteSurfaceEvent({ machine: MAC, event: 'lab://changed', payload: {} }),
				null
			);
			assert.equal(
				parseRemoteSurfaceEvent({ machine: MAC, event: 'preview://new', payload: [] }),
				null
			);
			assert.equal(
				parseRemoteSurfaceEvent({ machine: MAC, event: 'preview://new', payload: { file_path: 'proto/a.html' } }),
				null
			);
		});

		it('un payload senza project_id non supera la rimappatura anche se ben formato', () => {
			const parsed = parseRemoteSurfaceEvent({
				machine: MAC,
				event: 'preview://new',
				payload: { ...hostPreview(), project_id: undefined }
			});
			assert.ok(parsed);
			const mapped = mapRemoteSurfaceEvent(
				parsed.machine,
				parsed.payload as SurfacePayload,
				new Set([copyProjectId(MAC, 'p1')])
			);
			assert.equal(mapped, null);
		});
	});
});
