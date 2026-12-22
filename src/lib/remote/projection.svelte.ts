/**
 * Reattore di proiezione dello stato della macchina per il controllo remoto (Gate R44).
 *
 * Esegue un $effect.root che osserva le collezioni reattive di Studio (progetti,
 * corsie, task, quote, attenzioni), produce HostState con buildHostState,
 * applica debounce di ~400ms, scarta snapshot JSON identiche e invia
 * lo stato aggiornato a Rust tramite remoteBridge.publishState.
 */

import { buildHostState, buildLaneStates, type LaneStateInput } from './projection';
import { snapshotPublisher } from './snapshotPublisher';
import { phoneActionNotices } from '#lib/github/relayActionResult.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { remoteStore } from './remoteStore.svelte';
import { remoteBridge } from './bridge';
import { normalizeProjectPath, projectStore } from '#lib/stores/projects.svelte.ts';
import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
import { dispatchConfirmationsStore } from '#lib/lanes/dispatchConfirmations.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { companionStore } from '#lib/stores/companion.svelte.ts';
import { taskStore } from '#lib/stores/tasks.svelte.ts';
import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
import { quotaStore } from '#lib/stores/quota.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { agentControl } from '#lib/agentAccess/control.svelte.ts';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import { onThemeChange, getCurrentAnchors } from '#lib/theme.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { buildRemoteSessionSnapshot } from './completion.svelte';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { githubStore } from '#lib/stores/github.svelte.ts';
import { copyKeyOf, projectLinks } from '#lib/stores/projectLinks.svelte.ts';
import { publishedProjectIdentity } from '#lib/stores/projectCopyIdentity.ts';
import { invoke } from '#lib/backend/ipc.ts';
import type { DesktopHostSnapshot } from '#lib/backend/host.ts';
import { laneSurfaceStore } from '#lib/stores/laneSurfaces.svelte.ts';
import { collectLocalOpenItems } from '#lib/stores/openItemsSnapshot.ts';
import { executionGuardStore } from '#lib/stores/executionGuardStore.svelte.ts';
import { executionClaimsForSnapshot, executionChoicesForSnapshot } from '#lib/stores/executionGuardRuntime.ts';

export interface RemoteProjectionOptions {
	getCandidateTaskId?: (projectId: string) => string | null;
}

/**
 * Una riga del riepilogo per corsia (F9): stato e attesa vengono dalla
 * sessione viva, che il viewer non ha; l'heads-up solo a turno chiuso e senza
 * una domanda pendente, la stessa regola della chat locale.
 */
function laneStateRow(
	projectId: string,
	laneId: string,
	recordState: string | null | undefined,
	session: AgentSession | undefined
): LaneStateInput {
	const settled = Boolean(
		session && !session.isStreaming && !session.suggestions.isAnalyzing
			&& !session.pendingUi && !session.inferredAttention
	);
	// Condotta da un client esterno: la domanda passa da lui (R-AGA-26).
	const led = agentControl.controllerOf(session?.sessionId) !== null;
	const agentState = session?.agentState ?? recordState;
	return {
		projectId,
		laneId,
		agentState: led && agentState === 'attention' ? 'working' : agentState,
		attention: !led && Boolean(session?.pendingUi || session?.inferredAttention),
		headsUp: settled ? session?.headsUp?.text ?? null : null,
		turn: session?.runEndSeq ?? null
	};
}

/**
 * Avvia la sincronizzazione continua dello stato verso il relay.
 * Restituisce una funzione per arrestare l'effetto e annullare timer pendenti.
 */
export function startRemoteProjection(options: RemoteProjectionOptions = {}): () => void {
	const publisher = snapshotPublisher();
	let themeAnchors = $state(getCurrentAnchors());
	const unlistenTheme = onThemeChange(() => {
		themeAnchors = getCurrentAnchors();
	});
	// R-REM-38: inattività reale dell'utente al computer. Il relay la usa per
	// preferire il telefono raggiungibile dopo dieci minuti; nessun sensore.
	let desktopIdleSeconds = $state<number | null>(null);
	const pollIdle = () => {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
		void invoke<number | null>('system_idle_seconds')
			.then((value) => {
				desktopIdleSeconds = typeof value === 'number' ? value : null;
			})
			.catch(() => {});
	};
	pollIdle();
	const idleTimer = setInterval(pollIdle, 30_000);
	const cleanupRoot = $effect.root(() => {
		$effect(() => {
			const enabled = remoteStore.status.enabled;
			const paired = remoteStore.status.paired;

			const phoneEnabled = enabled && paired;
			const desktopEnabled = linkStore.status.enabled;
			if (!phoneEnabled && !desktopEnabled) {
				publisher.reset();
				return;
			}

			// Registrazione delle dipendenze reattive di Studio
			const projects = projectOrder.list.filter((project) => !project.machineId || project.machineId === 'local');
			const localIds = new Set(projects.map((project) => String(project.id)));
			// Dipendenze reattive per le conferme di avvio
			const _pendingProfile = dispatchConfirmationsStore.profilePrompt;
			const activeId = projectStore.activeId;
			const lanes = laneStore.lanes.filter((lane) => localIds.has(lane.projectId));
			const runtimes = companionStore.projectRuntimes;
			const attentions = companionStore.attentionRequests;
			// Solo le code dei progetti di questa macchina: gli specchi delle code
			// di altre macchine (R-MI-15) non sono di questo host.
			const tasks = taskStore.ownTasks;
			const now = scheduleStore.now;
			const quotaReports = quotaStore.reports;
			const quotaFetchedAt = quotaStore.lastFetchedAt;
			const theme = themeAnchors;
			const rolesMap =
				modelSettingsStore.config?.modelRoles ||
				modelSettingsStore.draftConfig?.modelRoles ||
				{};
			const knownSelectors = modelSettingsStore.knownSelectors;
			// Superfici centrali (IMP-011): un'anteprima aperta o chiusa qui deve
			// arrivare all'altra macchina senza aspettare un altro cambio di stato.
			void laneSurfaceStore.version;
			// Chiave di fusione delle copie (R-REM-17) e ultimo uso (R-REM-18): la
			// stessa regola della barra, cosi' telefono e computer uniscono le
			// stesse copie. Le decisioni «stesso progetto» valgono anche qui: una
			// copia senza origin si fonde solo se l'utente l'ha confermata.
			//
			const projectInputs = projects.map((p) => {
				const upstream = p.canonicalProjectPath
					? githubStore.upstreamByPath[normalizeProjectPath(p.canonicalProjectPath).toLowerCase()]
					: undefined;
				const slug = upstream?.repoSlug ?? null;
				const identityInput = {
					canonicalProjectPath: p.canonicalProjectPath,
					upstream,
					canonicalSlug: slug ? projectLinks.canonicalSlug(slug) : null,
					// Il nome attuale dello slug conta sempre sul canale, non solo
					// con la multi-istanza accesa: le copie le confronta la PWA,
					// che vede tutte le macchine abbinate al relay (R-REM-17).
					multiMachine: true
				};
				return {
					id: p.id,
					name: p.name,
					canonicalProjectPath: p.canonicalProjectPath,
					hue: p.hue,
					autoDispatch: p.autoDispatch,
					identity: publishedProjectIdentity({
						...identityInput,
						confirmedRoot: (root) => projectLinks.isConfirmed(root, copyKeyOf(p))
					}),
					lastUsedAt: p.lastOpened ?? null
				};
			});
			const hostState = buildHostState({
				projects: projectInputs,
				activeProjectId: activeId,
				lanes: lanes.map((l) => ({
					projectId: l.projectId,
					laneId: l.laneId,
					title: l.title,
					surface: l.surface,
					kind: l.kind,
					agentState: l.agentState
				})),
				sessions: (projectId, laneId) => {
					const s = sessionRegistry.getLaneSession(projectId, laneId);
					if (s) {
						return {
							isOpen: s.isOpen,
							exited: s.exited,
							backgroundPending: s.backgroundPending,
							agentState: s.agentState,
							model: s.model,
							activityLine: s.activityLine,
							headsUp: s.headsUp,
							thinkingLevel: s.thinkingLevel,
							lastPickedRole: s.lastPickedRole,
							session: buildRemoteSessionSnapshot(s),
							context: {
								model: s.model ? {
									id: s.model.id,
									name: s.model.name,
									provider: s.model.provider,
									contextWindow: s.model.contextWindow,
									promptCache: s.model.promptCache
								} : null,
								contextUsage: s.contextUsage,
								currentContextReport: s.currentContextReport,
								contextReportStatus: s.contextReportStatus,
								isReady: s.isReady,
								isAttached: s.isAttached,
								isStreaming: s.isStreaming,
								isCompacting: s.isCompacting,
								isContextBusy: s.isContextBusy,
								sessionId: s.sessionId,
								contextReportVersion: s.contextReportVersion,
								sessionCost: s.sessionCost,
								subagentCost: s.subagentCost,
								promptCacheObservation: s.promptCacheObservation,
								promptCacheContextChanged: s.promptCacheContextChanged,
								cacheWarmingInFlight: s.cacheWarmingInFlight,
								cacheWarmingLast: s.cacheWarmingLast,
								cacheWarmingMode: settingsStore.general.cacheWarming
							}
						};
					}

					// Superficie terminale: interpola lo stato runtime reale del terminale
					const proj = projects.find((p) => p.id === projectId);
					if (proj) {
						const isMain = laneId === 'main' || proj.lane.laneId === laneId;
						const laneRecord = isMain ? null : lanes.find((l) => l.projectId === projectId && l.laneId === laneId);
						const surface = isMain ? proj.lane.surface : (laneRecord?.surface ?? 'gui');
						if (surface === 'terminal') {
							const termState = isMain ? proj.lane.agentState : (laneRecord?.agentState ?? 'unknown');
							if (termState && termState !== 'unknown') {
								return {
									isOpen: true,
									exited: false,
									agentState: termState,
									surface: 'terminal'
								};
							}
						}
					}

					return undefined;
				},
				runtimes,
				attentionRequests: attentions,
				tasks,
				resolveScheduleTarget: (t) => {
					const target = scheduleStore.targetFor(t, now);
					return { dueAt: target.dueAt, provider: target.provider };
				},
				candidateTaskIdForProject: (projId) => {
					return options.getCandidateTaskId?.(projId) ?? null;
				},
				quotaReports,
				quotaFetchedAt,
				theme,
				// Con la multi-istanza spenta resta vuoto: la PWA non mostra il
				// glifo della macchina e non attribuisce i lavori.
				linkMachineId: linkStore.status.machineId || null,
				// Peer abbinati e presenti nel collegamento (RV-R6): senza questo
				// elenco la PWA non puo' sapere se due macchine si parlano, e
				// proporrebbe una scelta che finirebbe in «machine unknown».
				linkPeerIds: linkStore.status.enabled
					? linkStore.status.peers.map((peer) => peer.id)
					: [],
				activity: { idleSeconds: desktopIdleSeconds },
				rolesMap,
				knownSelectors,
				dispatchConfirmationsForProject: (pId) => dispatchConfirmationsStore.getConfirmationsForProject(pId)
			});

			// L'identità nota (git letto o record salvato) viaggia nello snapshot
			// desktop: le altre macchine uniscono la tessera dal primo disegno
			// senza attendere il loro `git_upstream_status` (R-MI-45).
			// `knownIdentityOf` copre già lo stato git letto (lo registra
			// `rememberGitIdentity`) e il record salvato: un solo punto.
			const desktopProjects = projects.map((project) => ({
				...project,
				identity: projectStore.knownIdentityOf(project)
			}));
			// Editor e anteprime aperte qui (IMP-011): chi guarda dall'altra
			// macchina le vede senza rifare l'apertura. Viaggiano i percorsi
			// relativi, non il contenuto dei file.
			const openItems = collectLocalOpenItems(projects);
			// S69, R-MI-94: reclami di esecuzione locali e scelte note viaggiano
			// nello snapshot; la versione rende l'effetto dipendente dai cambi.
			void executionGuardStore.version;
			const executionClaims = executionClaimsForSnapshot();
			const executionChoices = executionChoicesForSnapshot();
			// Stato per corsia (F9): le sessioni delle corsie non principali non
			// arrivano al viewer per altra via, quindi badge e heads-up delle
			// corsie remote in background si reggono su questo riepilogo. Si parte
			// dalle sessioni per coprire anche una corsia appena aperta, che il
			// registro su disco non ha ancora.
			const laneStates = buildLaneStates(projects.flatMap((project) => {
				const rows = new Map<string, LaneStateInput>();
				const note = (laneId: string, recordState: string | null | undefined) => {
					if (rows.has(laneId)) return;
					rows.set(laneId, laneStateRow(
						project.id,
						laneId,
						recordState,
						sessionRegistry.getLaneSession(project.id, laneId)
					));
				};
				for (const session of sessionRegistry.getSessionsForProject(project.id)) {
					note(session.laneId ?? 'main', undefined);
				}
				note(project.lane.laneId, project.lane.agentState);
				for (const lane of lanes) {
					if (lane.projectId !== project.id) continue;
					if (lane.status === 'archived' || lane.status === 'closed') continue;
					note(lane.laneId, lane.agentState);
				}
				return [...rows.values()];
			}));
			const desktopState: DesktopHostSnapshot = {
				version: 1,
				platform: linkStore.status.platform,
				projectRoot: projectStore.projectRoot,
				projects: desktopProjects,
				lanes,
				tasks,
				sessions: projects.flatMap((project) => sessionRegistry.getSessionsForProject(project.id).map((session) => ({
					projectId: project.id, laneId: session.laneId ?? 'main',
					rpcId: session.client.id, sessionId: session.sessionId
				}))),
				laneStates,
				state: hostState,
				// Decisioni «stesso progetto / diversi» per le altre macchine (R-MI-44).
				linkDecisions: projectLinks.shared(),
				openItems,
				executionClaims,
				executionChoices
			};
			const desktopJson = desktopEnabled ? JSON.stringify(desktopState) : '';
			// I canali sono indipendenti. Aggiungere i dati per il telefono
			// soltanto dopo aver serializzato la proiezione per gli altri PC.
			let phoneKey = '';
			if (phoneEnabled && phoneActionNotices.size) {
				for (const project of hostState.projects) {
					const notices = phoneActionNotices.get(project.id);
					if (!notices) continue;
					project.actionNotices = notices;
					phoneKey += notices.map(n => n.id).join(',');
				}
			}
			const key = desktopEnabled ? (phoneEnabled ? `both:${phoneKey}:` : 'desktop:') + desktopJson
				: JSON.stringify(hostState);
			publisher.schedule(key, async () => {
				if (phoneEnabled && desktopEnabled) {
					const results = await Promise.allSettled([
						remoteBridge.publishState(hostState),
						invoke('link_publish_state', { state: desktopJson })
					]);
					for (const result of results) if (result.status === 'rejected') throw result.reason;
				} else if (phoneEnabled) {
					await remoteBridge.publishState(hostState);
				} else {
					await invoke('link_publish_state', { state: desktopJson });
				}
			});
		});
	});

	return () => {
		clearInterval(idleTimer);
		publisher.reset();
		cleanupRoot();
		unlistenTheme();
	};
}
