import {
	CompanionConversationError,
	type CompanionAssistantMessage,
	type CompanionAssistantReference,
	type CompanionConversationSnapshot,
	type CompanionConversationTarget,
	type CompanionConversationFailureCode
} from './conversation';
import type { ImageContent } from '#lib/agent/wire.ts';
import type { TranscriptEntry, AssistantEntry } from '#lib/agent/session.svelte.ts';
import type { SessionRegistry, AgentSessionLike } from '#lib/agent/sessionRegistry.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { projectStore } from '#lib/stores/projects.svelte.ts';
import { laneOrchestrator } from '#lib/lanes/laneOrchestrator.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { trackMessage, trackSlash } from '#lib/usage/track.ts';
import { emit, listen, type UnlistenFn } from '#lib/backend/ipc.ts';

export interface CompanionHostOptions {
	registry?: SessionRegistry;
	onSlashCommand?: (projectId: string, laneId: string, raw: string) => boolean;
	emitFn?: <T>(event: string, payload: T) => Promise<void>;
	listenFn?: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<UnlistenFn>;
}

export interface CompanionSendOptions {
	registry?: SessionRegistry;
	onSlashCommand?: (projectId: string, laneId: string, raw: string) => boolean;
}

function isPlanHandingOff(session: unknown): boolean {
	if (!session || typeof session !== 'object' || !('plan' in session)) return false;
	const plan = session.plan;
	if (!plan || typeof plan !== 'object' || !('handingOff' in plan)) return false;
	return Boolean((plan as { handingOff?: unknown }).handingOff);
}

function isSessionClosed(session: unknown): boolean {
	if (!session || typeof session !== 'object' || !('isOpen' in session)) return false;
	return (session as { isOpen?: unknown }).isOpen === false;
}

function latestConcludedAssistant(
	entries: readonly TranscriptEntry[],
	isStreaming = false,
	agentState?: string
): AssistantEntry | null {
	if (isStreaming || agentState === 'working') return null;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.kind === 'user') return null;
		if (entry.kind !== 'assistant') continue;
		if (entry.stopReason === 'error' || entry.stopReason === 'aborted' ||
			entry.stopReason === 'toolUse' || entry.stopReason === 'tool_use') return null;
		return entry.blocks.some((block) => block.type === 'text' && /\S/.test(block.text)) ? entry : null;
	}
	return null;
}

function assistantIdentity(entry: AssistantEntry): string {
	// mapHistory riassegna gli id locali; il timestamp del messaggio sopravvive al rebuild.
	return entry.messageTs && entry.messageTs > 0 ? `ts:${entry.messageTs}` : `entry:${entry.id}`;
}

/** Testo completo solo su richiesta, senza thinking, tool intermedi o turni interrotti. */
export function extractLatestAssistantMessage(
	entries: readonly TranscriptEntry[],
	isStreaming = false,
	agentState?: string
): { message: CompanionAssistantMessage; reference: CompanionAssistantReference } | null {
	const entry = latestConcludedAssistant(entries, isStreaming, agentState);
	if (!entry) return null;
	const message = {
		id: assistantIdentity(entry),
		at: entry.messageTs && entry.messageTs > 0 ? entry.messageTs : 0,
		text: entry.blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
	};
	return {
		message,
		reference: { laneId: '', sessionId: '', messageId: message.id, at: message.at }
	};
}

/** Il digest frequente legge solo i metadati: non ricopia la risposta completa. */
export function resolveLatestAssistantReference(session: {
	entries?: readonly TranscriptEntry[];
	isStreaming?: boolean;
	agentState?: string;
	laneId?: string | null;
	sessionId?: string | null;
}): CompanionAssistantReference | undefined {
	if (!session.sessionId || !session.entries) return undefined;
	const entry = latestConcludedAssistant(session.entries, session.isStreaming, session.agentState);
	if (!entry) return undefined;
	return {
		laneId: session.laneId ?? 'main',
		sessionId: session.sessionId,
		messageId: assistantIdentity(entry),
		at: entry.messageTs && entry.messageTs > 0 ? entry.messageTs : 0
	};
}

function assertLiveConversation(
	registry: SessionRegistry,
	projectId: string,
	laneId: string,
	sessionId: string,
	session: AgentSessionLike
) {
	if (registry.getLaneSession(projectId, laneId) !== session || session.sessionId !== sessionId) {
		throw new CompanionConversationError('session_changed', m.l10n_lab_remote_conversation_changed());
	}
	if (session.pendingUi) {
		throw new CompanionConversationError('unavailable', m.l10n_lab_remote_answer_pending_first());
	}
	if (isPlanHandingOff(session)) {
		throw new CompanionConversationError('unavailable', m.l10n_lab_remote_plan_handoff_running());
	}
}

/**
 * Legge lo snapshot della conversazione per una specifica corsia/progetto direttamente
 * dal registro delle sessioni attivo nella finestra principale di Studio.
 */
export async function readConversationSnapshot(
	projectId: string,
	laneId: string = 'main',
	registry: SessionRegistry = sessionRegistry
): Promise<CompanionConversationSnapshot> {
	const project = projectStore.projects.find((p) => !p.external && p.id.toLowerCase() === projectId.toLowerCase());
	if (!project) {
		throw new CompanionConversationError('not_found', m.l10n_lab_remote_project_not_found({ project: projectId }));
	}

	const isMain = !laneId || laneId.toLowerCase() === 'main';
	const effectiveLaneId = isMain ? 'main' : laneId;

	const lane = laneOrchestrator.laneRecord(project, effectiveLaneId);
	if (!lane && !isMain) {
		throw new CompanionConversationError(
			'not_found',
			m.l10n_lab_remote_lane_not_found({ lane: effectiveLaneId, project: project.id })
		);
	}

	const surface = project.lane.laneId === effectiveLaneId ? project.lane.surface : (lane?.surface ?? 'gui');

	const session = registry.getLaneSession(project.id, effectiveLaneId);
	const sessionId = session?.sessionId ?? null;

	let canSend = Boolean(sessionId);
	let sendBlockReason: string | undefined = sessionId ? undefined : m.companion_no_active_session();

	if (surface === 'terminal') {
		canSend = false;
		sendBlockReason = m.l10n_lab_remote_send_terminal_unavailable();
	} else if (session?.pendingUi) {
		canSend = false;
		sendBlockReason = m.l10n_lab_remote_answer_waiting();
	} else if (isPlanHandingOff(session)) {
		canSend = false;
		sendBlockReason = m.l10n_lab_remote_plan_handoff_running();
	}

	let message: CompanionAssistantMessage | null = null;
	if (session && session.entries) {
		const extracted = extractLatestAssistantMessage(session.entries, session.isStreaming, session.agentState);
		message = extracted?.message ?? null;
	}

	return {
		projectId: project.id,
		laneId: effectiveLaneId,
		sessionId,
		message,
		canSend,
		sendBlockReason,
		availableCommands: session?.availableCommands ? [...session.availableCommands] : [],
		entries: session?.entries ? [...session.entries] : []
	};
}

/**
 * Invia un messaggio o comando alla sessione della corsia indicata, garantendo la corrispondenza
 * rigorosa dell'identita' di sessione (fail-closed se la sessione e' cambiata o ambigua).
 */
export async function sendConversationToSession(
	target: CompanionConversationTarget,
	text: string,
	options: CompanionSendOptions = {},
	images: ImageContent[] = []
): Promise<void> {
	const trimmed = (text ?? '').trim();
	if (!trimmed && images.length === 0) {
		throw new CompanionConversationError('failed', m.l10n_lab_remote_message_empty());
	}

	const project = projectStore.projects.find((p) => !p.external && p.id.toLowerCase() === target.projectId.toLowerCase());
	if (!project) {
		throw new CompanionConversationError('not_found', m.l10n_lab_remote_project_not_found({ project: target.projectId }));
	}

	const isMain = !target.laneId || target.laneId.toLowerCase() === 'main';
	const effectiveLaneId = isMain ? 'main' : target.laneId;

	const lane = laneOrchestrator.laneRecord(project, effectiveLaneId);
	if (!lane && !isMain) {
		throw new CompanionConversationError(
			'not_found',
			m.l10n_lab_remote_lane_not_found({ lane: target.laneId, project: project.id })
		);
	}

	const surface = project.lane.laneId === effectiveLaneId ? project.lane.surface : (lane?.surface ?? 'gui');
	if (surface === 'terminal') {
		throw new CompanionConversationError('unavailable', m.l10n_lab_remote_send_terminal_unavailable());
	}

	if (lane?.kind === 'lab' && !lane.labPrototypeId) {
		throw new CompanionConversationError('failed', m.l10n_lab_remote_lab_lane_no_prototype());
	}

	const registry = options.registry ?? sessionRegistry;
	const session = registry.getLaneSession(project.id, effectiveLaneId);
	if (!session) {
		throw new CompanionConversationError(
			'not_found',
			m.l10n_lab_remote_session_for_lane_not_found({ lane: effectiveLaneId, project: project.id })
		);
	}

	// Verifica rigorosa identita' prima di qualsiasi await
	if (!session.sessionId || session.sessionId !== target.sessionId) {
		throw new CompanionConversationError(
			'session_changed',
			m.l10n_lab_remote_session_mismatch({
				active: session.sessionId ?? m.l10n_lab_remote_session_none(),
				read: target.sessionId
			})
		);
	}
	assertLiveConversation(registry, project.id, effectiveLaneId, target.sessionId, session);

	// Se la sessione e' chiusa, prova ad aprirla verificando l'identita' prima e dopo l'apertura
	if (isSessionClosed(session)) {
		if (typeof session.open === 'function') {
			await session.open(target.sessionId);
			// Controllo identita' post-await: nessun rebind silenzioso a un'altra sessione
			if (session.sessionId !== target.sessionId) {
				throw new CompanionConversationError(
					'session_changed',
					m.l10n_lab_remote_session_changed_opening({
						active: session.sessionId ?? m.l10n_lab_remote_session_none(),
						read: target.sessionId
					})
				);
			}
		} else {
			throw new CompanionConversationError('unavailable', m.l10n_lab_remote_session_closed());
		}
	}
	assertLiveConversation(registry, project.id, effectiveLaneId, target.sessionId, session);

	// Verifica se e' un comando slash gestito dalla superficie GUI di Studio
	if (trimmed.startsWith('/')) {
		if (options.onSlashCommand) {
			const handled = options.onSlashCommand(project.id, effectiveLaneId, trimmed);
			if (handled) {
				trackSlash(trimmed, 'companion');
				return;
			}
		}
	}

	// Slash custom (come /pubblica-progetto adesso) o testo normale: inoltra a session.prompt
	if (typeof session.prompt !== 'function') {
		throw new CompanionConversationError('unavailable', m.l10n_lab_remote_session_no_prompt());
	}

	// Controllo identita' prima della consegna
	if (session.sessionId !== target.sessionId) {
		throw new CompanionConversationError(
			'session_changed',
			m.l10n_lab_remote_session_changed_before_send({
				active: session.sessionId ?? m.l10n_lab_remote_session_none(),
				read: target.sessionId
			})
		);
	}

	const behavior = session.isStreaming ? 'steer' : 'followUp';
	try {
		const result = await session.prompt(trimmed, images, behavior);
		if (result === 'failed') {
			throw new CompanionConversationError('failed', m.l10n_lab_remote_send_failed());
		}
		if (result === 'empty') {
			throw new CompanionConversationError('failed', m.l10n_lab_remote_message_empty_rejected());
		}
		trackMessage({ source: 'companion', attachments: images.length > 0, projectPath: project.canonicalProjectPath });
	} catch (err) {
		if (err instanceof CompanionConversationError) {
			throw err;
		}
		throw new CompanionConversationError(
			'failed',
			m.l10n_lab_remote_send_error({ error: err instanceof Error ? err.message : String(err) })
		);
	}
}

/**
 * Registra gli handler host per gestire le richieste IPC provenienti dalla finestra Companion.
 * Restituisce una funzione di pulizia (unlisten).
 */
export function setupCompanionConversationHost(options: CompanionHostOptions = {}): () => void {
	const registry = options.registry ?? sessionRegistry;
	const emitEvent = options.emitFn ?? emit;
	const listenEvent = options.listenFn ?? listen;

	const unlisteners: UnlistenFn[] = [];
	let disposed = false;

	// Richiesta di snapshot della conversazione da Companion
	void listenEvent<{ correlationId: string; projectId: string; laneId?: string }>(
		'companion-load-conversation-req',
		async (event) => {
			if (disposed || !event.payload?.correlationId) return;
			const { correlationId, projectId, laneId } = event.payload;
			try {
				const snapshot = await readConversationSnapshot(projectId, laneId, registry);
				if (disposed) return;
				await emitEvent('companion-load-conversation-res', {
					correlationId,
					snapshot
				});
			} catch (err) {
				if (disposed) return;
				const failure =
					err instanceof CompanionConversationError
						? err
						: new CompanionConversationError('failed', err instanceof Error ? err.message : String(err));
				await emitEvent('companion-load-conversation-res', {
					correlationId,
					error: {
						code: failure.code,
						message: failure.message
					}
				});
			}
		}
	).then((unlisten) => {
		if (disposed) unlisten();
		else unlisteners.push(unlisten);
	});

	// Richiesta di invio messaggio a una specifica sessione da Companion
	void listenEvent<{ correlationId: string; target: CompanionConversationTarget; text: string; images?: ImageContent[] }>(
		'companion-send-conversation-req',
		async (event) => {
			if (disposed || !event.payload?.correlationId) return;
			const { correlationId, target, text, images } = event.payload;
			try {
				await sendConversationToSession(target, text, {
					registry,
					onSlashCommand: options.onSlashCommand
				}, images);
				if (disposed) return;
				await emitEvent('companion-send-conversation-res', {
					correlationId,
					ok: true
				});
			} catch (err) {
				if (disposed) return;
				const failure =
					err instanceof CompanionConversationError
						? err
						: new CompanionConversationError('failed', err instanceof Error ? err.message : String(err));
				await emitEvent('companion-send-conversation-res', {
					correlationId,
					error: {
						code: failure.code,
						message: failure.message
					}
				});
			}
		}
	).then((unlisten) => {
		if (disposed) unlisten();
		else unlisteners.push(unlisten);
	});

	return () => {
		disposed = true;
		for (const u of unlisteners) {
			u();
		}
		unlisteners.length = 0;
	};
}
