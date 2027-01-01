/**
 * Reattore di proiezione dello stato della macchina per il controllo remoto (Gate R44).
 *
 * Esegue un $effect.root che osserva le collezioni reattive di Studio (progetti,
 * corsie, task, quote, attenzioni). Ogni progetto ha le proprie parti derivate,
 * ricostruite e serializzate solo quando cambiano; dopo un debounce di ~400ms le
 * unisce, scarta le istantanee identiche e invia lo stato aggiornato a Rust.
 */

import {
	buildHostHeader,
	buildLaneStates,
	buildRemoteProject,
	joinHostStateJson,
	tasksOfProject,
	type LaneStateInput,
	type ProjectInput
} from './projection';
import { keyedParts, sameItems } from './projectionParts.svelte';
import { perfSample } from '#lib/perf.ts';
import { snapshotPublisher } from './snapshotPublisher';
import { phoneActionNotices } from '#lib/github/relayActionResult.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { remoteStore } from './remoteStore.svelte';
import { remoteBridge } from './bridge';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { projectOrder } from '#lib/stores/projectOrder.svelte.ts';
import { dispatchConfirmationsStore } from '#lib/lanes/dispatchConfirmations.svelte.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { laneLanding } from '#lib/lanes/laneLanding.svelte.ts';
import { companionStore } from '#lib/stores/companion.svelte.ts';
import { taskStore, type StudioTask } from '#lib/stores/tasks.svelte.ts';
import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
import { quotaStore } from '#lib/stores/quota.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { clientHandlesAttention } from '#lib/agentAccess/control.svelte.ts';
import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
import { onThemeChange, getCurrentAnchors } from '#lib/theme.ts';
import { settingsStore } from '#lib/stores/settings.svelte.ts';
import { buildRemoteSessionSnapshot } from './completion.svelte';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { githubStore } from '#lib/stores/github.svelte.ts';
import { copyKeyOf, projectLinks } from '#lib/stores/projectLinks.svelte.ts';
import { publishedProjectIdentity, resolveGitIdentity } from '#lib/stores/projectCopyIdentity.ts';
import { invoke } from '#lib/backend/ipc.ts';
import { diffState, stateHash } from '#lib/backend/stateDelta.ts';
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
	// Condotta da un client esterno: solo la domanda che puo' girargli passa da
	// lui (R-AGA-26); un Piano da approvare resta attenzione per l'utente.
	const handledByClient = clientHandlesAttention(session ?? {});
	const agentState = session?.agentState ?? recordState;
	return {
		projectId,
		laneId,
		agentState: handledByClient && agentState === 'attention' ? 'working' : agentState,
		attention: !handledByClient && Boolean(session?.pendingUi || session?.inferredAttention),
		headsUp: settled ? session?.headsUp?.text ?? null : null,
		turn: session?.runEndSeq ?? null
	};
}

/** Scheda del progetto per il relay: identita' e chiave di fusione delle copie. */
function projectInput(p: Project): ProjectInput {
	// `upstreamFor` scarta lo stato letto da un'altra macchina sullo stesso percorso.
	const upstream = resolveGitIdentity(
		githubStore.upstreamFor(p.machineId, p.canonicalProjectPath),
		projectStore.knownIdentityOf(p)
	);
	const slug = upstream.repoSlug;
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
}

/** La sessione di una corsia come la legge la proiezione. */
function sessionProjection(s: AgentSession) {
	return {
		// Una chat sospesa si riapre al primo messaggio (PERF-026): da fuori e' ferma, non spenta.
		isOpen: s.isOpen || s.sleeping,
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
			compactionBoundaries: s.compactionBoundaries,
			activePreset: s.activePreset,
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

/**
 * Avvia la sincronizzazione continua dello stato verso il relay.
 * Restituisce una funzione per arrestare l'effetto e annullare timer pendenti.
 */
export function startRemoteProjection(options: RemoteProjectionOptions = {}): () => void {
	const publisher = snapshotPublisher();
	// PERF-029: ultimo stato desktop pubblicato, per mandare solo le parti
	// cambiate dopo il primo stato pieno. Vive qui: il telefono e il relay
	// restano sul loro protocollo.
	let published: { json: string; seq: number; hash: string; parsed: Record<string, unknown> } | null = null;
	// Con nessun peer collegato non si calcola nulla; il primo invio dopo un
	// collegamento torna pieno (delta null).
	let hadPeer = false;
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

	let disposeParts = () => {};

	const cleanupRoot = $effect.root(() => {
		// PERF-020: si proietta con un telefono abbinato o il collegamento
		// attivo (anche senza peer in linea, per lo snapshot che Rust conserva);
		// spenti entrambi non si costruisce nulla.
		const phoneEnabled = $derived(remoteStore.status.enabled && remoteStore.status.paired);
		// Il collegamento attivo pubblica anche senza peer in linea: Rust
		// conserva l'ultimo snapshot per il peer che torna e le radici locali
		// restano aggiornate (R-MI-11); le parti in cache rendono il giro piccolo.
		const desktopEnabled = $derived(linkStore.status.enabled);

		$effect(() => {
			if (!phoneEnabled && !desktopEnabled) return;
			pollIdle();
			const timer = setInterval(pollIdle, 30_000);
			return () => clearInterval(timer);
		});

		const projects = $derived(projectOrder.list.filter((project) => !project.machineId || project.machineId === 'local'));
		const projectIds = $derived(projects.map((project) => String(project.id)));
		const localIds = $derived(new Set(projectIds));
		const lanes = $derived(laneStore.lanes.filter((lane) => localIds.has(lane.projectId)));
		const tasks = $derived(taskStore.ownTasks);

		// Una parte per progetto: le derivate intermedie fermano la propagazione
		// quando per quel progetto non cambia nulla, cosi' l'attivita' di una
		// sessione non rifa' identita', corsie e task degli altri (PERF-021).
		const parts = keyedParts((id) => {
			const record = $derived(projects.find((project) => String(project.id) === id)!);
			const inputKey = $derived(JSON.stringify(projectInput(record)));
			const runtimeKey = $derived(JSON.stringify(
				companionStore.projectRuntimes.find((runtime) => runtime.projectId === id) ?? null
			));
			const keepAttention = sameItems<(typeof companionStore.attentionRequests)[number]>();
			const attention = $derived(keepAttention(
				companionStore.attentionRequests.filter((request) => request.projectId === id)
			));
			const keepLanes = sameItems<(typeof lanes)[number]>();
			const projectLanes = $derived(keepLanes(lanes.filter((lane) => lane.projectId === id)));
			const keepTasks = sameItems<StudioTask>();
			const projectTasks = $derived(keepTasks(tasksOfProject(tasks, record)));
			const candidate = $derived(options.getCandidateTaskId?.(id) ?? null);
			const active = $derived(projectStore.activeId === id);

			const remote = $derived.by(() => {
				const start = performance.now();
				const runtime = JSON.parse(runtimeKey);
				const project = buildRemoteProject({
					activeProjectId: active ? id : null,
					lanesForProject: () => projectLanes,
					sessions: (projectId, laneId) => {
						const s = sessionRegistry.getLaneSession(projectId, laneId);
						if (s) return sessionProjection(s);

						// Superficie terminale: interpola lo stato runtime reale del terminale
						const isMain = laneId === 'main' || record.lane.laneId === laneId;
						const laneRecord = isMain ? null : projectLanes.find((l) => l.laneId === laneId);
						const surface = isMain ? record.lane.surface : (laneRecord?.surface ?? 'gui');
						if (surface === 'terminal') {
							const termState = isMain ? record.lane.agentState : (laneRecord?.agentState ?? 'unknown');
							if (termState && termState !== 'unknown') {
								return { isOpen: true, exited: false, agentState: termState, surface: 'terminal' };
							}
						}
						return undefined;
					},
					runtimes: runtime ? [runtime] : [],
					attentionRequests: attention,
					tasksForProject: () => projectTasks,
					// L'orologio si legge solo per un task programmato: il suo
					// battito non ricostruisce i progetti senza programmazioni.
					resolveScheduleTarget: (t) => {
						const target = scheduleStore.targetFor(t, scheduleStore.now);
						return { dueAt: target.dueAt, provider: target.provider };
					},
					candidateTaskIdForProject: () => candidate,
					// Letto solo se un task ha scelto questa macchina.
					get linkMachineId() {
						return linkStore.status.machineId || null;
					},
					rolesMap:
						modelSettingsStore.config?.modelRoles ||
						modelSettingsStore.draftConfig?.modelRoles ||
						{},
					knownSelectors: modelSettingsStore.knownSelectors,
					dispatchConfirmationsForProject: (pId) => dispatchConfirmationsStore.getConfirmationsForProject(pId)
				}, JSON.parse(inputKey));
				const built = performance.now();
				const json = JSON.stringify(project);
				perfSample('remote.build', built - start);
				perfSample('remote.serialize', performance.now() - built);
				perfSample('remote.project_chars', json.length);
				return { project, json };
			});

			// L'identita' nota (git letto o record salvato) viaggia nello snapshot
			// desktop: le altre macchine uniscono la tessera dal primo disegno
			// senza attendere il loro `git_upstream_status` (R-MI-45).
			const recordJson = $derived(JSON.stringify({ ...record, identity: projectStore.knownIdentityOf(record) }));
			const sessionsJson = $derived(sessionRegistry.getSessionsForProject(record.id).map((session) => {
				// Il client puo' essere sostituito quando omp esce e riprende la
				// stessa sessione: `isReady`/`exited` sono le dipendenze reattive.
				void session.isReady;
				void session.exited;
				return JSON.stringify({
					projectId: record.id, laneId: session.laneId ?? 'main',
					rpcId: session.client.id, sessionId: session.sessionId
				});
			}).join(','));
			// Stato per corsia (F9): le sessioni delle corsie non principali non
			// arrivano al viewer per altra via, quindi badge e heads-up delle
			// corsie remote in background si reggono su questo riepilogo. Si parte
			// dalle sessioni per coprire anche una corsia appena aperta, che il
			// registro su disco non ha ancora.
			const laneStatesJson = $derived.by(() => {
				const rows = new Map<string, LaneStateInput>();
				const note = (laneId: string, recordState: string | null | undefined) => {
					if (rows.has(laneId)) return;
					rows.set(laneId, laneStateRow(
						record.id,
						laneId,
						recordState,
						sessionRegistry.getLaneSession(record.id, laneId)
					));
				};
				for (const session of sessionRegistry.getSessionsForProject(record.id)) {
					note(session.laneId ?? 'main', undefined);
				}
				note(record.lane.laneId, record.lane.agentState);
				for (const lane of projectLanes) {
					if (lane.status === 'archived' || lane.status === 'closed') continue;
					note(lane.laneId, lane.agentState);
				}
				return buildLaneStates([...rows.values()]).map((summary) => JSON.stringify(summary)).join(',');
			});

			const part = {
				get remote() { return remote; },
				get recordJson() { return recordJson; },
				get sessionsJson() { return sessionsJson; },
				get laneStatesJson() { return laneStatesJson; }
			};
			return () => part;
		});
		disposeParts = () => parts.clear();

		const header = $derived.by(() => {
			const value = buildHostHeader({
				quotaReports: quotaStore.reports,
				quotaFetchedAt: quotaStore.lastFetchedAt,
				theme: themeAnchors,
				// Con la multi-istanza spenta resta vuoto: la PWA non mostra il
				// glifo della macchina e non attribuisce i lavori.
				linkMachineId: linkStore.status.machineId || null,
				// Peer abbinati e presenti nel collegamento (RV-R6): senza questo
				// elenco la PWA non puo' sapere se due macchine si parlano, e
				// proporrebbe una scelta che finirebbe in «machine unknown».
				linkPeerIds: linkStore.status.enabled
					? linkStore.status.peers.map((peer) => peer.id)
					: [],
				activity: { idleSeconds: desktopIdleSeconds }
			});
			return { value, json: JSON.stringify(value) };
		});

		// Parti dello snapshot desktop di macchina, ognuna riserializzata solo
		// quando cambiano i suoi dati (PERF-020, PERF-021).
		const lanesJson = $derived(JSON.stringify(lanes.map((lane) => {
			const union = laneLanding.unionFor(lane.projectId, lane.laneId);
			if (!union) return lane;
			const { stage, after, files } = union;
			return { ...lane, remoteUnion: { stage, after, fileCount: files.length } };
		})));
		const tasksJson = $derived(JSON.stringify(tasks));
		// Decisioni «stesso progetto / diversi» per le altre macchine (R-MI-44).
		const linkDecisionsJson = $derived(JSON.stringify(projectLinks.shared()));
		// Editor e anteprime aperte qui (IMP-011): chi guarda dall'altra
		// macchina le vede senza rifare l'apertura. Viaggiano i percorsi
		// relativi, non il contenuto dei file.
		const openItemsJson = $derived.by(() => {
			void laneSurfaceStore.version;
			return JSON.stringify(collectLocalOpenItems(projects));
		});
		// S69, R-MI-94: reclami di esecuzione locali e scelte note viaggiano
		// nello snapshot; la versione rende l'effetto dipendente dai cambi.
		const execution = $derived.by(() => {
			void executionGuardStore.version;
			return {
				claims: JSON.stringify(executionClaimsForSnapshot()),
				choices: JSON.stringify(executionChoicesForSnapshot())
			};
		});

		$effect(() => {
			const phone = phoneEnabled;
			const desktop = desktopEnabled;
			if (!phone && !desktop) {
				publisher.reset();
				parts.clear();
				return;
			}
			const live = parts.read(projectIds);
			const remotes = live.map((part) => part.remote);
			const head = header;
			// Gli avvisi di GitHub Actions vanno solo al telefono.
			let noticeKey = '';
			const phoneRemotes = phone ? remotes.map((remote) => {
				const notices = phoneActionNotices.get(remote.project.id);
				if (!notices) return remote;
				noticeKey += notices.map((notice) => notice.id).join(',');
				const project = { ...remote.project, actionNotices: notices };
				return { project, json: desktop ? '' : JSON.stringify(project) };
			}) : [];
			const phoneState = phone
				? { ...head.value, projects: phoneRemotes.map((remote) => remote.project) }
				: null;
			const desktopParts = desktop ? {
				platform: linkStore.status.platform,
				projectRoot: projectStore.projectRoot,
				projects: live.map((part) => part.recordJson),
				lanes: lanesJson,
				tasks: tasksJson,
				sessions: live.map((part) => part.sessionsJson),
				laneStates: live.map((part) => part.laneStatesJson),
				linkDecisions: linkDecisionsJson,
				openItems: openItemsJson,
				execution
			} : null;

			publisher.schedule(() => {
				const start = performance.now();
				const d = desktopParts;
				const json = d
					? `{"version":1,"platform":${JSON.stringify(d.platform)},"projectRoot":${JSON.stringify(d.projectRoot)}` +
						`,"projects":[${d.projects.join(',')}],"lanes":${d.lanes},"tasks":${d.tasks}` +
						`,"sessions":[${d.sessions.filter(Boolean).join(',')}]` +
						`,"laneStates":[${d.laneStates.filter(Boolean).join(',')}]` +
						`,"state":${joinHostStateJson(remotes.map((remote) => remote.json), head.json)}` +
						`,"linkDecisions":${d.linkDecisions},"openItems":${d.openItems}` +
						`,"executionClaims":${d.execution.claims},"executionChoices":${d.execution.choices}}`
					: '';
				let key: string;
				if (json && phoneState) key = `both:${noticeKey}:${json}`;
				else if (json) key = `desktop:${json}`;
				else key = joinHostStateJson(phoneRemotes.map((remote) => remote.json), head.json);
				perfSample('remote.assemble', performance.now() - start);
				perfSample('remote.snapshot_chars', key.length);
				return {
					key,
					send: async () => {
						// PERF-029: parse, impronta e delta si calcolano solo qui,
						// quando il publisher invia davvero e c'e' almeno un peer
						// collegato. Un ritentativo con lo stesso stato rimanda il
						// pieno, non un delta con una base gia' consumata.
						const sendDesktop = async () => {
							if (!json) return;
							const hasPeer = linkStore.status.peers.some((peer) => peer.online);
							if (!hasPeer) {
								hadPeer = false;
								published = null;
								await invoke('link_publish_state', {
									state: json,
									delta: null,
									seq: null,
									hash: null,
									baseHash: null
								});
								return;
							}
							const firstAfterConnect = !hadPeer;
							hadPeer = true;
							const parsed = JSON.parse(json) as Record<string, unknown>;
							const hash = stateHash(parsed);
							const same = !firstAfterConnect && published?.json === json;
							const seq = same && published ? published.seq : (published?.seq ?? 0) + 1;
							const baseHash = firstAfterConnect ? '' : (published?.hash ?? '');
							const delta = !firstAfterConnect && published && !same
								? diffState(published.parsed, parsed, { seq, baseHash, hash })
								: null;
							await invoke('link_publish_state', {
								state: json,
								delta: delta ? JSON.stringify(delta) : null,
								seq,
								hash,
								baseHash
							});
							if (firstAfterConnect || !same) {
								published = { json, seq, hash, parsed };
							}
						};
						if (phoneState && json) {
							const results = await Promise.allSettled([
								remoteBridge.publishState(phoneState),
								sendDesktop()
							]);
							for (const result of results) if (result.status === 'rejected') throw result.reason;
						} else if (phoneState) {
							await remoteBridge.publishState(phoneState);
						} else {
							await sendDesktop();
						}
					}
				};
			});
		});
	});

	return () => {
		publisher.reset();
		cleanupRoot();
		disposeParts();
		unlistenTheme();
	};
}
