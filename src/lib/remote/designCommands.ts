import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { invoke } from '#lib/backend/ipc.ts';
import { createDesignReader, designHistory, designOverview, markDesign, type DesignReader } from '#lib/design/archive.ts';
import { acceptedValues } from '#lib/design/boards.ts';
import { approvalMessage, optionsMessage } from '#lib/design/chatMessage.ts';
import { frameSource, pageFrames } from '#lib/design/document.ts';
import { latestRound, roundsOf } from '#lib/design/rounds.ts';
import { m } from '#lib/paraglide/messages.js';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import type { ProjectId } from '#lib/types/lanes.ts';
import { PREVIEW_MAX_HTML_BYTES, type RemoteCommandData, type RemoteDesign } from '$remote-protocol';
import { artifactForToolEntry } from './artifacts.ts';
import { remoteMessageId } from './chatProjection.ts';
import { RemoteCommandFailure, type RemoteCommandExecutor } from './commands.ts';

const encoder = new TextEncoder();
const missing = () => new RemoteCommandFailure('not_found', m.design_missing());

function bounded<T>(result: T): T {
	const bytes = encoder.encode(JSON.stringify(result)).length;
	if (bytes > 480 * 1024) throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_artifact_too_large({ size: String(Math.ceil(bytes / 1024)) }));
	return result;
}

// Anche con soli caratteri di controllo JSON usa al massimo sei byte per unita' UTF-16.
export function boardChunk(source: string, offset: number): RemoteCommandData['design_html'] {
	if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.length) throw missing();
	let end = Math.min(source.length, offset + 80000);
	if (end < source.length && /[\uD800-\uDBFF]/.test(source[end - 1]!)) end--;
	return { html: source.slice(offset, end), next: end < source.length ? end : null };
}

function projectSessions(projectId: string) {
	const open = new Set<string>(['main']);
	for (const lane of laneStore.lanesFor(projectId as ProjectId)) {
		if (lane.status !== 'closed' && lane.status !== 'archived' && lane.surface === 'gui') open.add(lane.laneId);
	}
	return sessionRegistry.getLaneSessions().filter(s => s.projectKey === projectId && open.has(s.laneId ?? 'main'));
}

function previewsFor(projectId: string) {
	const previews: RemoteCommandData['list_designs']['previews'] = [];
	for (const session of projectSessions(projectId)) {
		for (const entry of session.entries) {
			if (entry.kind !== 'tool') continue;
			const artifact = artifactForToolEntry(entry);
			if (artifact) previews.push({ laneId: session.laneId ?? 'main', messageId: remoteMessageId(entry), artifact: { ...artifact, content: null } });
		}
	}
	return previews.reverse();
}

// Il lettore conserva solo revisioni immutabili, mai l'elenco o le autorizzazioni.
let cache: { path: string; reader: DesignReader } | undefined;

export const remoteDesign: RemoteCommandExecutor['design'] = async (path, command, check) => {
	const { projectId } = command;
	const overview = await designOverview(invoke, path);
	const working = (id: string, key: string) => overview.working.some(w => w.designId === id && w.turn === key);
	if (command.kind === 'list_designs') {
		const designs: RemoteDesign[] = [];
		for (const { id, name } of overview.designs) {
			const history = await designHistory(invoke, path, id);
			const rounds = roundsOf(history);
			const latest = latestRound(rounds, history);
			if (!latest) continue;
			if (latest !== rounds[0]) rounds.unshift(...rounds.splice(rounds.indexOf(latest), 1));
			designs.push({ id, name, rounds: rounds.map(r => ({
				rev: r.hash, number: r.number, title: r.title, approved: r.approved,
				sessionId: r.sessionId, toolCallId: r.toolCallId, working: working(id, r.key)
			})) });
		}
		return bounded({ designs, previews: previewsFor(projectId) });
	}

	// Mai passare un riferimento Git o un percorso scelto dal telefono all'archivio.
	const design = overview.designs.find(d => d.id === command.designId);
	if (!design) throw missing();
	const round = roundsOf(await designHistory(invoke, path, design.id)).find(r => r.hash === command.rev);
	if (!round) throw missing();
	if (cache?.path !== path) cache = { path, reader: createDesignReader(invoke, path) };
	const { doc, meta } = await cache.reader.at(design.id, round.hash);
	const frames = Object.keys(doc.pages).flatMap(page => pageFrames(doc, page));
	if (command.kind === 'design_boards') {
		return bounded({ boards: frames.map(({ id, name, width, height, component }) => ({
			id, name, width, height, interactive: component === 'Embed', note: meta[id]?.note,
			options: meta[id]?.options ?? [], values: acceptedValues(meta[id]?.options ?? [], round.choices[id])
		})) });
	}
	const board = frames.find(b => b.id === command.boardId);
	if (!board) throw missing();
	if (command.kind === 'design_html') {
		const source = frameSource(doc, board.id, meta[board.id]);
		const bytes = encoder.encode(source).length;
		if (bytes > PREVIEW_MAX_HTML_BYTES) throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_artifact_too_large({ size: String(Math.ceil(bytes / 1024)) }));
		return boardChunk(source, command.offset);
	}

	const { action, point, note } = command;
	if (!['choose', 'approve', 'comment'].includes(action) || typeof note !== 'string' || (action === 'comment' && !note.trim())) throw missing();
	if (point && (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.y < 0 || point.x > board.width || point.y > board.height)) throw missing();
	if (action === 'approve' && working(design.id, round.key)) throw new RemoteCommandFailure('rejected', m.design_approve_busy());
	const ref = { designId: design.id, designName: design.name, version: round.number, boardId: board.id, boardName: board.name };
	const options = meta[board.id]?.options ?? [];
	const values = acceptedValues(options, command.values ?? round.choices[board.id]);
	const message = [
		action === 'approve' ? approvalMessage(ref) : optionsMessage(ref, options, values),
		action === 'choose' ? m.remote_design_choose() : '',
		point ? m.remote_design_point({ x: Math.round(point.x), y: Math.round(point.y) }) : '',
		note.trim()
	].filter(Boolean).join('\n');
	if (message.length > 20000) throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_prompt_text_too_long());
	// La chat del design puo' essere sospesa (PERF-026): la scelta la riapre.
	const asleep = projectSessions(projectId).find(s => round.sessionId && s.sessionId === round.sessionId && s.sleeping);
	if (asleep) {
		await asleep.wake().catch(() => undefined);
		await asleep.waitUntilReady(10_000);
		await asleep.waitUntilAttached(10_000);
	}
	const origin = () => projectSessions(projectId).find(s => round.sessionId && s.sessionId === round.sessionId && s.isOpen && s.isReady);
	await check();
	const session = origin();
	if (!session) throw new RemoteCommandFailure('rejected', m.design_chat_unavailable());
	if (session.pendingUi) throw new RemoteCommandFailure('rejected', m.l10n_lab_remote_answer_pending_first());
	const mark = action === 'approve' ? !round.approved : action === 'choose';
	if (mark) {
		await markDesign(invoke, path, design.id, action === 'approve'
			? { kind: 'approve', rev: round.hash }
			: { kind: 'choices', rev: round.hash, board: board.id, values });
		await check();
	}
	// prompt annullerebbe un modulo in attesa. Ricontrollare anche dopo la scrittura.
	if (origin() !== session || session.pendingUi || await session.prompt(message, [], 'followUp', { skipEditorContext: true }) === 'failed') {
		throw new RemoteCommandFailure('failed', mark ? m.remote_design_partial() : m.l10n_lab_remote_send_failed());
	}
	return { laneId: session.laneId ?? 'main' };
};
