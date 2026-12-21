<!--
  ChatView.svelte — Chat di un ramo, pensata per il telefono (Gate R48, R-REM-04…07, R-REM-13).

  Intestazione su una riga (×, progetto con il ramo sotto, ⋯) e nient'altro fra
  intestazione e campo di scrittura: lo spazio va alla conversazione. Le domande
  dell'agente stanno nel flusso della chat, con un richiamo quando escono dalla
  vista; le richieste di altri progetti arrivano come avviso sovrapposto, senza
  spostare la vista ne' toccare la bozza. Se Studio chiude il ramo o il progetto
  la conversazione resta leggibile con il suo esito.
-->
<script lang="ts">
	import { t } from '../../i18n.ts';
	import { tick } from 'svelte';
	import { navigation, type LiveChatRoute } from '../../navigation.svelte.ts';
	import { connection } from '../../connection.svelte.ts';
	import { workSheet } from '../../work.svelte.ts';
	import type {
		Feature,
		RemoteAttention,
		RemoteChatEvent,
		RemoteChatMessage,
		RemoteChatPage,
		RemoteComposerCatalog,
		RemotePromptImage,
		RemoteLane,
		RemoteProject,
		RemoteCaptureResult
	} from '../../../../src/protocol.ts';
	import { applyChatEvent, applyChatPage } from '../../chat/merge.ts';
	import { getLaneStatus, getLaneSummary } from '../../projectHelpers.ts';
	import Transcript from './Transcript.svelte';
	import Composer from './Composer.svelte';
	import AttentionCard from '../AttentionCard.svelte';
	import ContextControl from './ContextControl.svelte';
	import QuotaSheet from '../QuotaSheet.svelte';
	import ProjectHistorySheet from '../ProjectHistorySheet.svelte';
	import MachineGlyph from '../MachineGlyph.svelte';
	import QuotaStrip from '../QuotaStrip.svelte';
	import { groupForProject, quotaSections as quotaSectionsOf, type ProjectCopy, type ProjectGroup } from '../../multiMachine.ts';
	import { IconClose, IconMore, IconChevronDown, IconArrowUp, IconArrowDown } from '../../icons.ts';
	import type { RemoteComposerAttachment } from '../../chat/remoteAttachments.svelte.ts';
	import { scrim, bottomSheet, dropNotice, popFloat } from '../../motion.ts';
	import { setAgentUiHooks } from '#lib/agent/ui-context.ts';
	import { PreviewStore, setPreviewContext } from '../../preview.svelte.ts';
	import PreviewSurface from './PreviewSurface.svelte';

	let { route }: { route: LiveChatRoute } = $props();

	const wireLaneId = $derived(route.laneId === 'main' ? null : route.laneId);

	// Lista sempre riassegnata in modo immutabile (merge e eventi restituiscono
	// un array nuovo): `$state.raw` evita un proxy profondo a ogni delta di
	// streaming, che e' il percorso piu' caldo della chat.
	let messages = $state.raw<RemoteChatMessage[]>([]);
	let beforeCursor = $state<string | null>(null);
	let loadingHistory = $state(false);
	let loadingOlder = $state(false);
	// Una risposta di `chat_history` arrivata dopo un reset, una riconnessione o
	// un'altra richiesta non deve sostituire lo stato piu' recente.
	let initialHistoryToken = 0;
	let olderHistoryToken = 0;
	// Eventi live ricevuti mentre una sostituzione completa e' in volo: la
	// fotografia puo' essere precedente all'evento, quindi vanno riapplicati
	// sopra la fotografia (senza duplicare i delta che contiene gia').
	let pendingReplaceEvents: RemoteChatEvent[] | null = null;
	let errorMessage = $state<string | null>(null);
	let transcriptRef = $state<ReturnType<typeof Transcript> | null>(null);
	let activeImageModal = $state<{ url: string; mimeType?: string } | null>(null);
	let imageDialogEl = $state<HTMLDialogElement | null>(null);
	let pageVisible = $state(false);
	let historyReady = $state(false);

	// Fogli aperti dal menu ⋯ e dall'intestazione: uno alla volta.
	let sheet = $state<'menu' | 'branches' | 'quota' | 'history' | null>(null);

	const preview = new PreviewStore();
	setPreviewContext(preview);
	let expandPreview = $state(false);

	$effect(() => {
		preview.setRouteContext({
			hostId: route.hostId,
			projectId: route.projectId,
			laneId: wireLaneId,
			isHistory: false
		});
	});

	$effect(() => () => preview.destroy());

	$effect(() => {
		if (!preview.isOpen) expandPreview = false;
	});

	setAgentUiHooks({
		openDiagram: (diagram) => {
			if (!hostFeatures.includes('artifacts')) return;
			void preview.open({
				kind: 'mermaid',
				title: diagram.title || t('artifactKindDiagram'),
				content: diagram.mermaid
			});
		},
		openImage: (data, mimeType) => {
			openImageModal(data.startsWith('data:') ? data : `data:${mimeType};base64,${data}`, mimeType);
		},
		openFile: () => {},
		openSubagent: () => {},
		switchToTerminal: () => {}
	});

	let isWide = $state(typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true);
	$effect(() => {
		const mql = window.matchMedia('(min-width: 1024px)');
		const handler = (e: MediaQueryListEvent) => {
			isWide = e.matches;
		};
		mql.addEventListener('change', handler);
		isWide = mql.matches;
		return () => mql.removeEventListener('change', handler);
	});

	$effect(() => {
		const update = () => {
			pageVisible = document.visibilityState === 'visible';
		};
		update();
		document.addEventListener('visibilitychange', update);
		return () => document.removeEventListener('visibilitychange', update);
	});

	$effect(() => {
		if (imageDialogEl && !imageDialogEl.open) imageDialogEl.showModal();
	});

	function openImageModal(url: string, mimeType?: string): void {
		activeImageModal = { url, mimeType };
	}

	function closeImageModal(): void {
		activeImageModal = null;
	}

	const host = $derived(connection.hosts.find((h) => h.id === route.hostId));
	const hostName = $derived(host?.name ?? '');
	const hostFeatures = $derived<Feature[]>(host?.features ?? []);
	const hostOnline = $derived(Boolean(host?.online));

	const hostState = $derived(connection.hostStates[route.hostId]?.state);
	// Il progetto puo' vivere su piu' macchine: storico e coda uniscono le copie (R-REM-21).
	const chatGroup = $derived.by<ProjectGroup | null>(() => {
		const found = groupForProject(connection.hosts, connection.hostStates, route.hostId, route.projectId);
		if (found) return found;
		return viewProject
			? {
					key: `${route.hostId}:${route.projectId}`,
					identity: viewProject.identity ?? null,
					name: viewProject.name,
					copies: [
						{
							hostId: route.hostId,
							hostName,
							online: hostOnline,
							linkMachineId: hostState?.linkMachineId ?? null,
							linkPeerIds: hostState?.linkPeerIds ?? null,
							project: viewProject
						}
					],
					primary: {
						hostId: route.hostId,
						hostName,
						online: hostOnline,
						linkMachineId: hostState?.linkMachineId ?? null,
						linkPeerIds: hostState?.linkPeerIds ?? null,
						project: viewProject
					},
					status: 'idle',
					lastUsedAt: viewProject.lastUsedAt ?? null,
					isShared: false,
					reachable: hostOnline
				}
			: null;
	});
	const quotaSections = $derived(quotaSectionsOf(connection.hosts, connection.hostStates));
	const project = $derived<RemoteProject | undefined>(hostState?.projects.find((p) => p.id === route.projectId));
	const lane = $derived<RemoteLane | undefined>(project?.lanes.find((l) => l.id === route.laneId));

	// Ultimo stato visto: quando Studio chiude ramo o progetto la chat resta
	// leggibile con il suo esito invece di svuotarsi (R-REM-13).
	let lastProject = $state<RemoteProject | null>(null);
	let lastLane = $state<RemoteLane | null>(null);
	$effect(() => {
		if (project) lastProject = project;
	});
	$effect(() => {
		if (lane) lastLane = lane;
	});

	const viewProject = $derived(project ?? lastProject);
	const viewLane = $derived(lane ?? lastLane);
	const projectClosed = $derived(Boolean(hostState && !project && lastProject));
	const laneClosed = $derived(Boolean(hostState && project && !lane && lastLane));

	const canSessionControl = $derived(hostFeatures.includes('session_control'));
	const canChat = $derived(hostFeatures.includes('chat'));
	const canLaneConfig = $derived(hostFeatures.includes('lane_config'));
	const isWorking = $derived(lane?.agent.state === 'working');

	let catalog = $state<RemoteComposerCatalog | null>(null);

	let optimisticRole = $state<string | null>(null);
	let optimisticModelLabel = $state<string | null>(null);
	let optimisticModelId = $state<string | null>(null);
	let optimisticProvider = $state<string | null>(null);
	let optimisticThinking = $state<string | null>(null);

	const activeRole = $derived(optimisticRole ?? lane?.agent.role ?? 'default');
	const activeThinking = $derived(optimisticThinking ?? lane?.agent.thinkingLevel ?? 'off');
	const activeModelLabel = $derived(optimisticModelLabel ?? lane?.agent.modelLabel ?? lane?.agent.modelId ?? null);
	const activeModelId = $derived(optimisticModelId ?? lane?.agent.modelId ?? null);
	const activeProvider = $derived(optimisticProvider ?? lane?.agent.provider ?? null);

	// L'override ottimistico vale finche' l'istantanea non conferma il nuovo valore.
	$effect(() => {
		if (lane?.agent.role && lane.agent.role === optimisticRole) optimisticRole = null;
		if (lane?.agent.modelId && lane.agent.modelId === optimisticModelId) {
			optimisticModelId = null;
			optimisticModelLabel = null;
			optimisticProvider = null;
		}
		if (lane?.agent.thinkingLevel && lane.agent.thinkingLevel === optimisticThinking) optimisticThinking = null;
	});

	const sessionSnapshot = $derived(lane?.session);

	// Ogni tentativo riguarda il risultato esatto gia' disegnato, non il prossimo turno.
	const attemptedCompletions = new Set<string>();
	$effect(() => {
		const completion = sessionSnapshot?.completion;
		const sessionId = sessionSnapshot?.id;
		if (!pageVisible || !hostOnline || connection.status !== 'connected' ||
			!hostFeatures.includes('fleet') || !historyReady || loadingHistory ||
			!transcriptRef?.isAtBottom() || !sessionId || !completion || completion.seen) return;
		const exactKey = `${sessionId}:${completion.id}`;
		if (attemptedCompletions.has(exactKey)) return;
		let cancelled = false;
		let frame = 0;
		void tick().then(() => {
			if (cancelled) return;
			frame = requestAnimationFrame(() => {
				if (cancelled || document.visibilityState !== 'visible' || !transcriptRef?.isAtBottom()) return;
				attemptedCompletions.add(exactKey);
				void connection.sendCommand(route.hostId, {
					kind: 'mark_session_seen',
					projectId: route.projectId,
					laneId: wireLaneId,
					sessionId,
					completionId: completion.id
				}).catch((error: unknown) => {
					errorMessage = messageOf(error, t('errFailed'));
				});
			});
		});
		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
		};
	});

	function messageOf(err: unknown, fallback: string): string {
		if (err instanceof Error && err.message) return err.message;
		const message = (err as { message?: unknown } | null)?.message;
		return typeof message === 'string' && message ? message : fallback;
	}

	async function fetchComposerCatalog(): Promise<void> {
		if (!canLaneConfig || connection.status !== 'connected') return;
		try {
			const res = (await connection.sendCommand(route.hostId, {
				kind: 'composer_catalog',
				projectId: route.projectId,
				laneId: wireLaneId
			})) as RemoteComposerCatalog | undefined;
			if (res) catalog = res;
		} catch (err: unknown) {
			console.warn('[ChatView] Catalogo del composer non disponibile:', err);
		}
	}

	async function handleSetRole(roleId: string): Promise<void> {
		if (!canLaneConfig) return;
		optimisticRole = roleId;
		const roleOpt = catalog?.roles.find((r) => r.id === roleId);
		if (roleOpt?.model) {
			const slash = roleOpt.model.indexOf('/');
			optimisticProvider = slash > 0 ? roleOpt.model.slice(0, slash) : null;
			optimisticModelId = slash > 0 ? roleOpt.model.slice(slash + 1) : roleOpt.model;
			optimisticModelLabel = roleOpt.modelLabel ?? optimisticModelId;
			if (roleOpt.thinking) optimisticThinking = roleOpt.thinking;
		}
		errorMessage = null;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'set_lane_role',
				projectId: route.projectId,
				laneId: wireLaneId,
				roleId
			});
			void fetchComposerCatalog();
		} catch (err: unknown) {
			optimisticRole = null;
			optimisticModelId = null;
			optimisticModelLabel = null;
			optimisticProvider = null;
			optimisticThinking = null;
			errorMessage = messageOf(err, t('errFailed'));
		}
	}

	async function handleSetModel(provider: string, modelId: string): Promise<void> {
		if (!canLaneConfig) return;
		optimisticProvider = provider;
		optimisticModelId = modelId;
		optimisticModelLabel = catalog?.models.find((m) => m.provider === provider && m.id === modelId)?.name ?? modelId;
		errorMessage = null;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'set_lane_model',
				projectId: route.projectId,
				laneId: wireLaneId,
				provider,
				modelId
			});
			// I livelli di ragionamento dipendono dal modello appena scelto.
			void fetchComposerCatalog();
		} catch (err: unknown) {
			optimisticModelId = null;
			optimisticModelLabel = null;
			optimisticProvider = null;
			errorMessage = messageOf(err, t('errFailed'));
		}
	}

	async function handleSetThinking(level: string): Promise<void> {
		if (!canLaneConfig) return;
		optimisticThinking = level;
		errorMessage = null;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'set_lane_thinking',
				projectId: route.projectId,
				laneId: wireLaneId,
				level
			});
		} catch (err: unknown) {
			optimisticThinking = null;
			errorMessage = messageOf(err, t('errFailed'));
		}
	}

	// Richiesta di questa corsia: quelle senza corsia sono della Principale.
	const pendingAttention = $derived<RemoteAttention | null>(
		project?.attention?.find((a) => a.laneId === route.laneId || (!a.laneId && route.laneId === 'main')) ?? null
	);

	// `RemoteAgent` pubblica provider e modello separati: la chiave composta
	// `provider/modello` serve solo a cercare la voce nel catalogo.
	const activeLaneModel = $derived(
		(optimisticModelId ?? activeModelId)
			? ((optimisticProvider ?? activeProvider)
				? `${optimisticProvider ?? activeProvider}/${optimisticModelId ?? activeModelId}`
				: (optimisticModelId ?? activeModelId))
			: null
	);
	const laneSupportsImages = $derived.by(() => {
		if (!activeLaneModel) return true;
		const opt = catalog?.models.find((m) => `${m.provider}/${m.id}` === activeLaneModel || m.id === activeLaneModel);
		if (opt && Array.isArray(opt.input)) {
			return opt.input.includes('image');
		}
		return true;
	});

	// --- Richiamo «Domanda in attesa» (R-REM-05) ---------------------------------
	let attentionEl = $state<HTMLDivElement | null>(null);
	let attentionPosition = $state<'visible' | 'above' | 'below'>('visible');

	$effect(() => {
		const el = attentionEl;
		if (!el) {
			attentionPosition = 'visible';
			return;
		}
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) {
					attentionPosition = 'visible';
					return;
				}
				const rootTop = entry.rootBounds?.top ?? 0;
				attentionPosition = entry.boundingClientRect.top < rootTop ? 'above' : 'below';
			},
			{ threshold: 0.2 }
		);
		observer.observe(el);
		return () => observer.disconnect();
	});

	function scrollToAttention(): void {
		// Scorre solo la conversazione (R-REM-27): `scrollIntoView` muoverebbe
		// anche i contenitori a overflow nascosto e la colonna resterebbe
		// spostata. Con il movimento ridotto la vista salta sulla scheda.
		if (attentionEl) transcriptRef?.reveal(attentionEl, 'center');
	}

	// --- Richieste in altri progetti (R-REM-05) -----------------------------------
	interface ElsewhereNotice {
		requestId: string;
		projectId: string;
		laneId: string;
		projectName: string;
		text: string;
	}

	let notice = $state<ElsewhereNotice | null>(null);
	// Richieste gia' presenti all'apertura: l'avviso riguarda solo quelle nuove.
	let knownRequests: Set<string> | null = null;

	$effect(() => {
		const projects = hostState?.projects;
		if (!projects) return;
		const current = new Set<string>();
		let fresh: ElsewhereNotice | null = null;
		for (const p of projects) {
			for (const a of p.attention ?? []) {
				current.add(a.requestId);
				if (p.id === route.projectId || !knownRequests || knownRequests.has(a.requestId)) continue;
				fresh = {
					requestId: a.requestId,
					projectId: p.id,
					laneId: a.laneId ?? 'main',
					projectName: p.name,
					text: a.questions[0]?.question || a.title || a.message || t('attentionFallbackTitle')
				};
			}
		}
		knownRequests = current;
		if (fresh) notice = fresh;
		else if (notice && !current.has(notice.requestId)) notice = null;
	});

	function openNotice(): void {
		const target = notice;
		if (!target) return;
		notice = null;
		navigation.openChat({ hostId: route.hostId, projectId: target.projectId, laneId: target.laneId });
	}

	// --- Stato del composer -------------------------------------------------------
	const disabledReason = $derived.by(() => {
		if (connection.status !== 'connected') return t('chatReconnecting');
		if (!hostOnline) return t('chatMachineOffline');
		if (!canSessionControl) return t('chatNoSessionControl');
		if (!project || !lane) return t('chatLaneDisappeared');
		return null;
	});

	async function handleRefreshContext(force = false): Promise<void> {
		if (!canSessionControl || disabledReason) return;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'refresh_context',
				projectId: route.projectId,
				laneId: wireLaneId,
				force
			});
		} catch (err: unknown) {
			errorMessage = messageOf(err, t('errFailed'));
		}
	}

	async function handleCompactContext(): Promise<void> {
		if (!canSessionControl || disabledReason) return;
		errorMessage = null;
		sheet = null;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'compact_context',
				projectId: route.projectId,
				laneId: wireLaneId
			});
		} catch (err: unknown) {
			errorMessage = messageOf(err, t('errFailed'));
		}
	}

	function contentSize(message: RemoteChatMessage): number {
		const blocks = message.blocks ?? [];
		if (blocks.length > 0) return blocks.reduce((sum, block) => sum + block.text.length, 0);
		return message.text?.length ?? 0;
	}

	/**
	 * Riapplica un evento live sopra la fotografia dello storico. Un evento
	 * `message` porta il messaggio intero: se la fotografia ne ha gia' una
	 * versione piu' avanzata non si torna indietro. Un delta viene invece
	 * applicato solo se il blocco di destinazione non termina gia' con lo
	 * stesso testo (la fotografia poteva includerlo): cosi' la risposta non
	 * sparisce e non viene duplicata.
	 */
	function applyLiveEventAfterSnapshot(messages: RemoteChatMessage[], event: RemoteChatEvent): RemoteChatMessage[] {
		if (event.kind === 'message') {
			const index = messages.findIndex((message) => message.id === event.message.id);
			if (index >= 0) {
				const current = messages[index];
				const currentTool = current.tool?.status;
				const incomingTool = event.message.tool?.status;
				// Un tool passa da running all'esito: l'evento chiude il lavoro anche
				// se la sua sintesi e' piu' corta della fotografia.
				if (current.role === 'tool' && currentTool === 'running' &&
					incomingTool !== undefined && incomingTool !== 'running') {
					return applyChatEvent(messages, event);
				}
				if (contentSize(current) >= contentSize(event.message)) return messages;
			}
			return applyChatEvent(messages, event);
		}
		if (event.kind === 'delta') {
			// Solo gli host precedenti non indicano la posizione nel blocco.
			if (event.offset !== undefined) return applyChatEvent(messages, event);
			const index = messages.findIndex((message) => message.id === event.messageId);
			if (index >= 0) {
				const message = messages[index];
				const blocks = message.blocks ?? [];
				const blockType = event.block ?? 'text';
				let target = event.index;
				if (target === undefined && blocks.length > 0 && blocks[blocks.length - 1].type === blockType) {
					target = blocks.length - 1;
				}
				// Il delta e' gia' in coda alla fotografia: riapplicarlo lo duplicherebbe.
				if (target !== undefined && blocks[target]?.text.endsWith(event.text)) return messages;
				if (target === undefined) {
					// Ragionamento e testo possono interlacciarsi: la fotografia puo'
					// aver gia' incluso il delta in un blocco dello stesso tipo che non
					// e' piu' l'ultimo. Senza indice esplicito lo si cerca prima di
					// creare un blocco nuovo.
					for (let i = blocks.length - 1; i >= 0; i--) {
						if (blocks[i].type === blockType && blocks[i].text.endsWith(event.text)) return messages;
					}
				}
			}
			return applyChatEvent(messages, event);
		}
		return messages;
	}

	/**
	 * Sostituisce lo storico conservando gli eventi arrivati mentre la richiesta
	 * era in volo. La fotografia e' nota fino a un certo punto; gli eventi
	 * successivi la completano senza ripetere cio' che conteneva gia'.
	 */
	function replaceHistoryKeepingLive(
		page: RemoteChatPage,
		buffered: RemoteChatEvent[] | null
	): { messages: RemoteChatMessage[]; before: string | null } {
		const merged = applyChatPage(messages, page, 'replace');
		let next = merged.messages;
		for (const event of buffered ?? []) next = applyLiveEventAfterSnapshot(next, event);
		return { messages: next, before: merged.before };
	}

	async function loadInitialHistory(): Promise<void> {
		if (!canChat) return;
		const token = ++initialHistoryToken;
		// Un caricamento del fondo pagina in volo appartiene allo stato precedente:
		// la risposta verra' scartata e il pulsante deve tornare disponibile.
		olderHistoryToken++;
		loadingOlder = false;
		const buffered: RemoteChatEvent[] = [];
		pendingReplaceEvents = buffered;
		historyReady = false;
		loadingHistory = true;
		errorMessage = null;
		try {
			const res = (await connection.sendCommand(route.hostId, {
				kind: 'chat_history',
				projectId: route.projectId,
				laneId: wireLaneId,
				before: null,
				limit: 50
			})) as RemoteChatPage | undefined;
			if (token !== initialHistoryToken) return;
			if (res && Array.isArray(res.messages)) {
				const merged = replaceHistoryKeepingLive(res, buffered);
				messages = merged.messages;
				beforeCursor = merged.before;
				historyReady = true;
			}
		} catch (err: unknown) {
			if (token === initialHistoryToken) errorMessage = messageOf(err, t('chatLoadError'));
		} finally {
			if (token === initialHistoryToken) {
				loadingHistory = false;
				if (pendingReplaceEvents === buffered) pendingReplaceEvents = null;
			}
		}
	}

	async function loadOlderMessages(): Promise<void> {
		// Durante una sostituzione completa il cursore appartiene alla vista che
		// sta per essere rimpiazzata: accodare li' mescolerebbe due storici.
		if (!beforeCursor || loadingOlder || loadingHistory || !canChat) return;
		const token = ++olderHistoryToken;
		loadingOlder = true;
		errorMessage = null;
		try {
			const res = (await connection.sendCommand(route.hostId, {
				kind: 'chat_history',
				projectId: route.projectId,
				laneId: wireLaneId,
				before: beforeCursor,
				limit: 50
			})) as RemoteChatPage | undefined;
			if (token !== olderHistoryToken) return;
			if (res && Array.isArray(res.messages)) {
				const merged = applyChatPage(messages, res, 'prepend');
				messages = merged.messages;
				beforeCursor = merged.before;
			}
		} catch (err: unknown) {
			if (token === olderHistoryToken) errorMessage = messageOf(err, t('chatLoadOlderError'));
		} finally {
			if (token === olderHistoryToken) loadingOlder = false;
		}
	}

	function handleIncomingChatEvent(event: RemoteChatEvent): void {
		if (event.kind === 'reset') {
			messages = [];
			beforeCursor = null;
			historyReady = false;
			preview.reset();
			// Il nuovo caricamento invalida da solo le risposte in volo.
			void loadInitialHistory();
			void fetchComposerCatalog();
			return;
		}
		pendingReplaceEvents?.push(event);
		messages = applyChatEvent(messages, event);
	}

	async function handleSend(
		text: string,
		whileBusy: 'steer' | 'follow_up',
		attachments?: RemoteComposerAttachment[]
	): Promise<void> {
		errorMessage = null;
		try {
			const effectiveAttachments = attachments ? [...attachments] : [];
			if (effectiveAttachments.some((a) => a.status === 'staging')) throw new Error(t('chatAttachStaging'));
			if (effectiveAttachments.some((a) => a.status === 'error')) throw new Error(t('chatAttachFailed'));

			const stagedNonImages = effectiveAttachments.filter((a) => a.kind !== 'image' && a.stagedPath);
			let totalInlineBytes = 0;
			let totalPhysicalImageBytes = 0;
			const imagesToSend: RemotePromptImage[] = [];
			for (const att of effectiveAttachments) {
				if (att.kind !== 'image') continue;
				if (att.stagedPath) {
					imagesToSend.push({ type: 'image', path: att.stagedPath, mimeType: att.mimeType || 'image/jpeg' });
				} else if (att.base64) {
					totalInlineBytes += att.base64.length;
					imagesToSend.push({ type: 'image', data: att.base64, mimeType: att.mimeType || 'image/jpeg' });
				}
				if (att.base64) totalPhysicalImageBytes += att.base64.length;
			}
			// Il frame del relay e' di 512 KiB: le immagini inline devono restarci dentro.
			if (totalInlineBytes > 400_000) throw new Error(t('chatImagesFrameLimit'));
			if (totalPhysicalImageBytes + text.length > 700_000) throw new Error(t('chatImagesModelLimit'));

			await connection.sendCommand(route.hostId, {
				kind: 'send_prompt',
				projectId: route.projectId,
				laneId: wireLaneId,
				text: text.trim(),
				whileBusy,
				images: imagesToSend.length > 0 ? imagesToSend : undefined,
				attachments: stagedNonImages.length > 0
					? stagedNonImages.map((a) => ({ path: a.stagedPath!, name: a.name }))
					: undefined
			});
			queueMicrotask(() => transcriptRef?.scrollToBottom(true));
		} catch (err: unknown) {
			errorMessage = messageOf(err, t('chatSendError'));
			throw err;
		}
	}

	let capturing = $state(false);

	async function handleCaptureWindow(): Promise<void> {
		if (capturing) return;
		capturing = true;
		errorMessage = null;
		sheet = null;
		try {
			const result = (await connection.sendCommand(route.hostId, {
				kind: 'capture_studio_window'
			})) as RemoteCaptureResult | undefined;
			if (!result || typeof result.data !== 'string' || !result.data) {
				throw new Error(t('chatCaptureFailed'));
			}
			openImageModal(`data:${result.mimeType || 'image/jpeg'};base64,${result.data}`, result.mimeType);
		} catch (err: unknown) {
			errorMessage = messageOf(err, t('chatCaptureFailed'));
		} finally {
			capturing = false;
		}
	}

	async function handleStop(): Promise<void> {
		errorMessage = null;
		try {
			await connection.sendCommand(route.hostId, {
				kind: 'abort',
				projectId: route.projectId,
				laneId: wireLaneId
			});
		} catch (err: unknown) {
			// L'errore resta a schermo nel composer: non c'e' una bozza da
			// conservare, quindi non serve rilanciare (eviterebbe una promessa
			// rifiutata senza gestore).
			errorMessage = messageOf(err, t('chatStopError'));
		}
	}

	$effect(() => {
		if (connection.status !== 'connected') return;
		// Iscrizione prima della fotografia: nessuna finestra senza ascolto.
		const unlisten = connection.subscribeChat(route.hostId, route.projectId, route.laneId, handleIncomingChatEvent);
		void loadInitialHistory();
		void fetchComposerCatalog();
		return () => {
			initialHistoryToken++;
			olderHistoryToken++;
			pendingReplaceEvents = null;
			unlisten();
		};
	});

	// R-REM-37: il QR dal desktop apre il messaggio esatto. Se non è nella
	// prima pagina si caricano le precedenti finché non compare.
	let focusToken = 0;
	$effect(() => {
		const target = route.messageId;
		if (!target || !historyReady) {
			focusToken++;
			return;
		}
		const token = ++focusToken;
		void focusHandoffMessage(target, token);
	});

	function findHandoffMessage(target: string): HTMLElement | null {
		const rows = document.querySelectorAll<HTMLElement>('[data-message-id], [data-message-ids]');
		for (const row of rows) {
			if (row.dataset.messageId === target) return row;
			if ((row.dataset.messageIds ?? '').split(/\s+/).includes(target)) return row;
		}
		return null;
	}

	async function focusHandoffMessage(target: string, token: number): Promise<void> {
		for (let attempt = 0; attempt < 40; attempt++) {
			if (token !== focusToken) return;
			await tick();
			if (token !== focusToken) return;
			const existing = findHandoffMessage(target);
			if (existing) {
				transcriptRef?.reveal(existing, 'center');
				existing.classList.remove('handoff-target');
				void existing.offsetWidth;
				existing.classList.add('handoff-target');
				window.setTimeout(() => existing.classList.remove('handoff-target'), 2200);
				return;
			}
			if (loadingOlder || loadingHistory) {
				const wait = Promise.withResolvers<void>();
				window.setTimeout(wait.resolve, 80);
				await wait.promise;
				continue;
			}
			if (!beforeCursor) return;
			await loadOlderMessages();
		}
	}

	// --- Navigazione fra rami e chiusure ------------------------------------------
	function openLane(laneId: string): void {
		sheet = null;
		if (laneId === route.laneId) return;
		navigation.openChat({ hostId: route.hostId, projectId: route.projectId, laneId });
	}

	let reopening = $state(false);
	const canReopen = $derived(Boolean(lastProject?.path) && hostFeatures.includes('projects') && hostOnline);

	async function reopenProject(): Promise<void> {
		const path = lastProject?.path;
		if (!path || reopening) return;
		reopening = true;
		errorMessage = null;
		try {
			const res = (await connection.sendCommand(route.hostId, { kind: 'open_project', path })) as
				| { projectId: string }
				| undefined;
			const projectId = res?.projectId ?? route.projectId;
			navigation.openChat({ hostId: route.hostId, projectId, laneId: 'main' });
		} catch (err: unknown) {
			errorMessage = messageOf(err, t('errFailed'));
		} finally {
			reopening = false;
		}
	}

	const laneKindLabel = $derived.by(() => {
		if (viewLane?.kind === 'main') return t('laneMain');
		if (viewLane?.kind === 'lab') return t('laneLab');
		return '';
	});
	const branchLabel = $derived(viewLane ? (viewLane.kind === 'main' ? t('laneMain') : viewLane.title) : route.laneId);
	const hasOtherLanes = $derived((project?.lanes.length ?? 0) > 1);

	const menuItems = $derived.by(() => {
		const items: Array<{ id: 'new' | 'branches' | 'history' | 'quota' | 'capture'; label: string }> = [];
		if (project && hostFeatures.includes('task_edit')) items.push({ id: 'new', label: t('chatMenuNewWork') });
		if (hasOtherLanes) items.push({ id: 'branches', label: t('chatMenuBranches') });
		const canHistory = (chatGroup?.copies ?? []).some((copy: ProjectCopy) =>
			(connection.hosts.find((candidate) => candidate.id === copy.hostId)?.features ?? []).includes('fleet')
		);
		if (viewProject && canHistory) items.push({ id: 'history', label: t('chatMenuHistory') });
		if (hostState?.quota) items.push({ id: 'quota', label: t('chatMenuQuota') });
		if (hostFeatures.includes('phone_capture') && hostOnline) {
			items.push({ id: 'capture', label: t('chatMenuCapture') });
		}
		return items;
	});

	function handleGlobalKeydown(event: KeyboardEvent): void {
		// Solo i fogli aperti da questa vista: quota e storico hanno i propri
		// gestori e non vanno chiusi due volte.
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		if (sheet !== 'menu' && sheet !== 'branches') return;
		event.preventDefault();
		sheet = null;
	}

	function pickMenu(id: 'new' | 'branches' | 'history' | 'quota' | 'capture'): void {
		if (id === 'new') {
			sheet = null;
			workSheet.openNew({ hostId: route.hostId, projectId: route.projectId });
			return;
		}
		if (id === 'capture') {
			void handleCaptureWindow();
			return;
		}
		sheet = id;
	}

	const showContextRow = $derived(Boolean(lane?.agent.context) && canSessionControl);
	// Subagenti al lavoro per il richiamo del composer (R-REM-33, CMP-071).
	const runningSubagents = $derived(
		(sessionSnapshot?.subagents ?? []).filter((s) => s.status === 'running' || s.status === 'working').length
	);
	const hideChatColumn = $derived(isWide && preview.isOpen && expandPreview);
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<div class="chat-view safe-top">
	<header class="chat-bar">
		<button
			type="button"
			class="icon-btn ui-press"
			onclick={() => navigation.closeChat()}
			aria-label={t('chatClose')}
			title={t('chatClose')}
			data-testid="back-home"
		>
			<IconClose />
		</button>

		<button
			type="button"
			class="bar-title ui-press"
			disabled={!hasOtherLanes}
			onclick={() => (sheet = 'branches')}
			aria-label={hasOtherLanes ? t('chatChangeBranch') : undefined}
			data-testid="branch-switch"
		>
			<span class="bar-project">{viewProject?.name ?? ''}</span>
			<span class="bar-branch">
				<span class="branch-dot {viewLane && project && lane ? getLaneStatus(project, lane) : 'idle'}" aria-hidden="true"></span>
				<span class="branch-name">{branchLabel}</span>
				{#if laneKindLabel && viewLane?.kind !== 'main'}
					<span class="branch-kind">· {laneKindLabel}</span>
				{/if}
				{#if hasOtherLanes}
					<span class="branch-caret" aria-hidden="true"><IconChevronDown /></span>
				{/if}
			</span>
			<!-- La macchina del ramo (R-REM-18, R-REM-23): solo quando il progetto vive altrove -->
			{#if chatGroup?.isShared}
				<span class="bar-machine" title={hostName} data-testid="chat-machine">
					<MachineGlyph glyph={{ kind: hostOnline ? 'remote' : 'offline' }} size={11} />
					<span class="bar-machine-name">{hostName}</span>
				</span>
			{/if}
		</button>

		<button
			type="button"
			class="icon-btn ui-press"
			onclick={() => (sheet = 'menu')}
			aria-label={t('chatMenu')}
			title={t('chatMenu')}
			aria-haspopup="dialog"
			data-testid="menu"
		>
			<IconMore />
		</button>
	</header>

	{#if errorMessage}
		<div class="chat-error" role="alert">
			<span>{errorMessage}</span>
			<button type="button" class="error-dismiss" onclick={() => (errorMessage = null)} aria-label={t('close')}>
				<IconClose />
			</button>
		</div>
	{/if}

	<div class="chat-split" class:has-preview={preview.isOpen}>
		<div class="chat-column" class:hidden={hideChatColumn}>
			<main class="chat-main">
				<Transcript
					bind:this={transcriptRef}
					{messages}
					{loadingOlder}
					hasOlder={Boolean(beforeCursor)}
					onLoadOlder={loadOlderMessages}
					{isWorking}
					agentActivityText={lane?.agent.activity?.text}
					agentActivityStartedAt={lane?.agent.activity?.at}
					onOpenImage={openImageModal}
					subagents={sessionSnapshot?.subagents ?? []}
					jobs={sessionSnapshot?.jobs ?? []}
					{hostFeatures}
					hostId={route.hostId}
					projectId={route.projectId}
					laneId={wireLaneId}
					isHistory={false}
				>
					{#if pendingAttention && project}
						<div class="attention-inline" bind:this={attentionEl} data-testid="attention">
							<AttentionCard
								hostId={route.hostId}
								{hostName}
								{hostFeatures}
								projectId={route.projectId}
								attention={pendingAttention}
								supportsImages={laneSupportsImages}
							/>
						</div>
					{/if}
				</Transcript>

				{#if pendingAttention && attentionPosition !== 'visible'}
					<button type="button" class="ask-pill ui-press" onclick={scrollToAttention} data-testid="ask-pill" transition:popFloat>
						<span class="ask-ping" aria-hidden="true"></span>
						<span>{t('chatAskPending')}</span>
						{#if attentionPosition === 'above'}
							<IconArrowUp />
						{:else}
							<IconArrowDown />
						{/if}
					</button>
				{/if}

				{#if notice}
					<div class="notice" transition:dropNotice role="status">
						<span class="notice-dot" aria-hidden="true"></span>
						<span class="notice-text">
							<strong>{notice.projectName}</strong>
							<span>{notice.text}</span>
						</span>
						<button type="button" class="notice-open ui-press" onclick={openNotice}>{t('chatNoticeOpen')}</button>
						<button type="button" class="icon-btn ui-press" onclick={() => (notice = null)} aria-label={t('close')}>
							<IconClose />
						</button>
					</div>
				{/if}
			</main>

			<footer class="chat-footer">
				<div class="footer-inner">
					{#if projectClosed}
						<div class="endbar" data-testid="project-closed">
							<span>{t('chatProjectClosed')}</span>
							{#if canReopen}
								<button type="button" class="endbar-btn ui-press" disabled={reopening} onclick={reopenProject}>
									{t('chatProjectReopen')}
								</button>
							{/if}
						</div>
					{:else if laneClosed}
						<div class="endbar" data-testid="branch-closed">
							<span>{t('chatBranchClosed')}</span>
							<button type="button" class="endbar-btn ui-press" onclick={() => openLane('main')}>
								{t('chatGoToMain')}
							</button>
						</div>
					{:else}
						<!-- Quote della macchina del ramo (R-REM-23). Solo per un progetto su
						     piu' macchine: su una sola il foglio ⋯ basta e la chat resta nuda
						     come chiede R-REM-04. -->
						{#if hostState?.quota && chatGroup?.isShared}
							<div class="chat-quota">
								<QuotaStrip
									quota={hostState.quota}
									projects={hostState.projects}
									onOpenQuotaSheet={() => (sheet = 'quota')}
								/>
							</div>
						{/if}
						<Composer
							isWorking={isWorking}
							disabled={Boolean(disabledReason)}
							{disabledReason}
							{canSessionControl}
							hasLaneConfig={canLaneConfig}
							role={activeRole}
							modelLabel={activeModelLabel}
							modelId={activeModelId}
							provider={activeProvider}
							thinkingLevel={activeThinking}
							{catalog}
							onSend={handleSend}
							onStop={handleStop}
							onSetRole={handleSetRole}
							onSetModel={handleSetModel}
							onSetThinking={handleSetThinking}
							onOpenImage={openImageModal}
							hostId={route.hostId}
							projectId={route.projectId}
							laneId={wireLaneId}
							{connection}
							statusText={lane?.agent.activity?.text ?? null}
							subagentCount={runningSubagents}
							canSaveTask={hostFeatures.includes('task_edit')}
							onOpenSteps={() => transcriptRef?.openLatestSteps()}
							onNotice={(_variant, msg) => {
								errorMessage = msg;
							}}
						/>
					{/if}
				</div>
			</footer>
		</div>

		<PreviewSurface
			{preview}
			{expandPreview}
			onToggleExpand={isWide ? () => (expandPreview = !expandPreview) : undefined}
		/>
	</div>

	{#if sheet === 'menu' || sheet === 'branches'}
		<div class="remote-backdrop backdrop" transition:scrim role="presentation" onclick={(e) => { if (e.target === e.currentTarget) sheet = null; }}>
			<div
				class="remote-sheet sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-label={sheet === 'menu' ? t('chatMenu') : t('chatMenuBranches')}
			>
				<div class="remote-grip" aria-hidden="true"></div>
				{#if sheet === 'menu'}
					<div class="sheet-head">
						<h2 class="remote-sheet-title">{viewProject?.name ?? ''}</h2>
						<span class="remote-sheet-sub">{branchLabel}</span>
					</div>
					<div class="menu-list">
						{#each menuItems as item (item.id)}
							<button type="button" class="menu-item ui-press" onclick={() => pickMenu(item.id)} data-testid={`menu-${item.id}`}>
								{item.label}
							</button>
						{/each}
						{#if showContextRow && lane?.agent.context}
							<div class="menu-item context-row">
								<span>{t('chatMenuContext')}</span>
								<ContextControl
									context={lane.agent.context}
									disabled={isWorking}
									onRefresh={handleRefreshContext}
									onCompact={handleCompactContext}
								/>
							</div>
						{/if}
					</div>
				{:else}
					<div class="sheet-head">
						<h2 class="remote-sheet-title">{t('chatMenuBranches')}</h2>
						<span class="remote-sheet-sub">{viewProject?.name ?? ''}</span>
					</div>
					<div class="menu-list">
						{#each project?.lanes ?? [] as candidate (candidate.id)}
							{@const status = getLaneStatus(project!, candidate)}
							<button
								type="button"
								class="menu-item branch-item ui-press"
								class:current={candidate.id === route.laneId}
								onclick={() => openLane(candidate.id)}
								aria-current={candidate.id === route.laneId ? 'true' : undefined}
								data-testid={`branch-${candidate.id}`}
							>
								<span class="branch-dot {status}" aria-hidden="true"></span>
								<span class="branch-text">
									<strong>{candidate.kind === 'main' ? t('laneMain') : candidate.title}</strong>
									<small>{getLaneSummary(project!, candidate)}</small>
								</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/if}

	{#if sheet === 'quota' && host && hostState}
		<QuotaSheet sections={quotaSections} highlightHostId={route.hostId} onClose={() => (sheet = null)} />
	{/if}

	{#if sheet === 'history' && chatGroup}
		<ProjectHistorySheet group={chatGroup} onClose={() => (sheet = null)} />
	{/if}

	{#if activeImageModal}
		<dialog
			bind:this={imageDialogEl}
			class="image-modal"
			aria-label={t('chatImageCountSingular')}
			onclick={(event) => { if (event.target === event.currentTarget) closeImageModal(); }}
			onclose={closeImageModal}
			oncancel={closeImageModal}
		>
			<button type="button" class="image-modal-close ui-press" onclick={closeImageModal} aria-label={t('close')}>
				<IconClose />
			</button>
			<img src={activeImageModal.url} alt={t('chatImageCountSingular')} class="image-modal-img" />
		</dialog>
	{/if}
</div>

<style>
	.chat-view {
		position: relative;
		width: 100%;
		height: 100%;
		background: var(--bg-sunken);
		display: flex;
		flex-direction: column;
		/* Ogni cambio di ramo o di sessione monta una chat nuova: il testo
		   compare invece di sostituirsi di scatto sotto il pollice. */
		animation: chat-route-in var(--dur-move) var(--ease-out) backwards;
		min-width: 0;
		/* `clip` e non `hidden`: un contenitore che non scorre non puo' essere
		   spostato da nessuno script, e la colonna resta ferma (R-REM-27). */
		overflow: clip;
		/* Notch di lato in orizzontale: intestazione e composer restano visibili. */
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	/* ------------------------------------------------ Intestazione a una riga */

	/* Testata fusa con la tela, come le testate delle viste di Studio: stesso
	   pozzo della conversazione e un filo sotto (R-REM-04, una riga). */
	.chat-bar {
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 52px;
		padding: 4px;
		background: var(--bg-sunken);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		flex-shrink: 0;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
		--icon-size: 20px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:active {
		background: var(--bg-active);
	}

	.icon-btn:focus-visible,
	.bar-title:focus-visible,
	.menu-item:focus-visible,
	.endbar-btn:focus-visible,
	.ask-pill:focus-visible,
	.notice-open:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.bar-title {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
		padding: 4px 6px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.bar-title:disabled {
		cursor: default;
	}

	.bar-title:not(:disabled):active {
		background: var(--bg-hover);
	}

	.bar-project {
		max-width: 100%;
		font-size: var(--text-title);
		font-weight: 600;
		letter-spacing: -0.01em;
		line-height: 1.25;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.bar-branch {
		display: flex;
		align-items: center;
		gap: 5px;
		max-width: 100%;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.25;
		min-width: 0;
	}

	.branch-name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}

	.branch-kind {
		flex-shrink: 0;
		color: var(--ink-faint);
	}

	.bar-machine {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		margin-left: 6px;
		color: var(--ink-muted);
		font-size: 11px;
		font-weight: 500;
		flex-shrink: 0;
	}

	.bar-machine-name {
		max-width: 90px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.branch-caret {
		display: inline-flex;
		flex-shrink: 0;
		--icon-size: 13px;
	}

	.branch-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex-shrink: 0;
		background: var(--ink-faint);
		/* Lo stato del ramo cambia mentre si legge: la tinta ci arriva, non
		   lampeggia da un colore all'altro in un fotogramma. */
		transition: background-color var(--dur-calm) var(--ease-out);
	}

	.branch-dot.question {
		background: var(--warn);
	}

	.branch-dot.working {
		background: var(--brand);
	}

	.chat-error {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 4px 4px 12px;
		background: color-mix(in oklch, var(--danger) 14%, var(--bg-raised));
		color: var(--danger);
		font-size: var(--text-caption);
		flex-shrink: 0;
	}

	.chat-error span {
		flex: 1;
		min-width: 0;
	}

	.error-dismiss {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		border-radius: var(--radius-md);
		border: none;
		background: transparent;
		color: inherit;
		cursor: pointer;
		--icon-size: 16px;
	}

	/* ------------------------------------------------ Corpo: chat e anteprima */

	.chat-split {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		overflow: clip;
	}

	.chat-column {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		height: 100%;
		overflow: clip;
	}

	.chat-column.hidden {
		display: none;
	}

	@media (min-width: 1024px) {
		.chat-split.has-preview .chat-column {
			min-width: 340px;
		}
	}

	.chat-main {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
		min-width: 0;
		overflow: clip;
	}

	.attention-inline {
		margin: 12px 0 4px;
		scroll-margin: 16px;
	}

	/* Richiamo della domanda: la riga d'attenzione del vassoio di Studio (fondo
	   ambra al 15%, punto con ping) come pillola galleggiante «in fondo». */
	.ask-pill {
		position: absolute;
		left: 50%;
		bottom: 12px;
		transform: translateX(-50%);
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		max-width: calc(100% - 24px);
		padding: 0 14px 0 16px;
		border: 1px solid color-mix(in oklab, var(--warn) 32%, var(--line));
		border-radius: var(--radius-full);
		background: color-mix(in oklch, var(--warn) 15%, var(--bg-overlay));
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 560;
		white-space: nowrap;
		box-shadow: var(--shadow-overlay);
		cursor: pointer;
		z-index: 5;
		--icon-size: 15px;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.ask-pill:hover {
		background: color-mix(in oklch, var(--warn) 22%, var(--bg-overlay));
	}

	.ask-ping {
		position: relative;
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--warn-glyph, var(--warn));
	}

	.ask-ping::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: inherit;
		animation: ask-ping 1.8s var(--ease-out) infinite;
	}

	@keyframes ask-ping {
		from {
			opacity: 0.55;
			transform: scale(1);
		}
		to {
			opacity: 0;
			transform: scale(2.6);
		}
	}

	.notice {
		position: absolute;
		top: 8px;
		left: 8px;
		right: 8px;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 0 0 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
		z-index: 6;
	}

	.notice-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--warn);
		flex-shrink: 0;
	}

	.notice-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		font-size: var(--text-caption);
		line-height: 1.3;
	}

	.notice-text strong {
		color: var(--ink);
	}

	.notice-text span {
		color: var(--ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.notice-open {
		min-height: 44px;
		padding: 0 12px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--brand-ink);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 600;
		cursor: pointer;
		flex-shrink: 0;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.notice-open:hover {
		background: var(--bg-hover);
	}

	/* ------------------------------------------------ Piede: composer o esito */

	/* Sopra la barra home resta solo l'area sicura: con la tastiera aperta
	   `--safe-bottom` vale zero e il composer poggia sulla tastiera. */
	.chat-footer {
		flex-shrink: 0;
		padding: 5px 8px max(5px, var(--safe-bottom, 0px));
		background: var(--bg-sunken);
	}

	.footer-inner {
		width: 100%;
		max-width: 720px;
		margin: 0 auto;
	}

	@media (max-width: 1023px) {
		/* In scrittura conta lo spazio per il testo; Quote resta nel menu. */
		:global(:root[data-keyboard]) .chat-quota {
			display: none;
		}

		:global(:root[data-keyboard]) .bar-title:has(.bar-machine) {
			display: grid;
			grid-template-columns: minmax(0, auto) minmax(0, 1fr);
			align-items: center;
			justify-content: start;
			column-gap: 8px;
		}

		:global(:root[data-keyboard]) .bar-project {
			grid-column: 1 / -1;
		}

		:global(:root[data-keyboard]) .bar-machine {
			min-width: 0;
			margin-left: 0;
		}
	}

	.endbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 52px;
		padding: 6px 6px 6px 14px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.endbar-btn {
		min-height: 44px;
		padding: 0 14px;
		border: none;
		border-radius: var(--radius-md);
		background: var(--brand);
		color: var(--on-brand);
		font: inherit;
		font-size: var(--text-label);
		font-weight: 600;
		cursor: pointer;
		flex-shrink: 0;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.endbar-btn:hover:not(:disabled) {
		background: color-mix(in oklab, var(--brand) 88%, var(--ink));
	}

	.endbar-btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* ------------------------------------------------ Fogli */

	/* Superficie, velo e maniglia: famiglia comune dei pannelli (R-REM-31). */
	.backdrop {
		z-index: 50;
	}

	.sheet-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 2px 6px 10px;
		border-bottom: 1px solid var(--line);
	}

	.menu-list {
		display: flex;
		flex-direction: column;
		gap: 1px;
		overflow-y: auto;
		padding-top: 4px;
		animation: menu-list-in var(--dur-menu) var(--ease-out) backwards;
	}

	/* Anche il passaggio menu -> rami resta dentro lo stesso foglio: senza
	   questo ingresso il contenuto cambierebbe senza alcun segnale. */
	@keyframes menu-list-in {
		from {
			opacity: 0;
			transform: translate3d(0, 6px, 0);
			filter: blur(3px);
		}
	}

	@keyframes chat-route-in {
		from {
			opacity: 0;
		}
	}

	/* La preferenza ridotta vale anche per gli ingressi nati qui: la regola
	   globale del foglio non copre i fogli che vorrebbero muoversi comunque. */
	@media (prefers-reduced-motion: reduce) {
		.chat-view,
		.menu-list,
		.ask-ping::after {
			animation: none;
		}
	}

	.menu-item {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 8px 10px;
		border: none;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-chat);
		text-align: left;
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.menu-item:hover {
		background: var(--bg-hover);
	}

	.menu-item:active {
		background: var(--bg-active);
	}

	.context-row {
		justify-content: space-between;
		cursor: default;
	}

	.branch-item.current {
		background: var(--bg-hover);
	}

	.branch-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.branch-text small {
		font-size: var(--text-caption);
		color: var(--ink-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}


	/* ------------------------------------------------ Immagine a schermo intero */

	/* Foto a schermo intero sul pozzo del tema; niente 100vw, che sui browser
	   con la barra di scorrimento visibile allargherebbe la pagina (R-REM-27). */
	.image-modal {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog);
		background: color-mix(in oklab, var(--bg-sunken) 94%, transparent);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-4);
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		border: 0;
		margin: 0;
		box-sizing: border-box;
	}

	.image-modal::backdrop {
		background: var(--backdrop);
	}

	.image-modal-close {
		position: absolute;
		top: calc(var(--space-3) + env(safe-area-inset-top, 0px));
		right: calc(var(--space-3) + env(safe-area-inset-right, 0px));
		width: 44px;
		height: 44px;
		border-radius: var(--radius-full);
		background: var(--bg-overlay);
		border: 1px solid var(--line);
		box-shadow: var(--shadow-overlay);
		color: var(--ink);
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		--icon-size: 20px;
	}

	.image-modal-img {
		max-width: 90vw;
		max-height: 85dvh;
		object-fit: contain;
		border-radius: var(--radius-md);
	}

</style>
