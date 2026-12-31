/**
 * La finestra passa alla chat in corso (R-MI-103).
 *
 * All'avvio ogni finestra apre una chat nuova in Principale: se poi un altro
 * computer riapre qui la chat che stava seguendo, nascono due processi nella
 * stessa corsia e questa finestra resta su quella vuota. Una chat vuota cede il
 * posto da sola; una con contenuto resta e propone «Apri».
 */

import { invoke } from '#lib/backend/ipc.ts';
import { composerDraft } from './composerDraft.ts';
import { sleep } from '../utils/sleep.ts';
import type { AgentSession } from './session.svelte';

export interface LiveChatOffer {
	sessionId: string;
	/** Computer da cui e' aperta. */
	machine: string;
	open: () => void;
}

class LiveChats {
	offers = $state.raw<Record<string, LiveChatOffer>>({});

	set(key: string, offer: LiveChatOffer | null): void {
		if (!offer && !this.offers[key]) return;
		const next = { ...this.offers };
		if (offer) next[key] = offer;
		else delete next[key];
		this.offers = next;
	}
}

export const liveChats = new LiveChats();

/** omp puo' impiegare decine di secondi a dire quale chat ha aperto. */
const ATTEMPTS = 40;
const WAIT_MS = 2_000;

function untouched(session: AgentSession): boolean {
	return !session.visibleEntries.length && !session.isStreaming && !session.hasPendingStartupPrompts
		&& !session.pendingUi && !composerDraft(session.sessionKey)?.trim();
}

export async function followLiveChat(options: {
	key: string;
	projectId: string;
	laneId: string;
	machine: string;
	session: () => AgentSession | undefined;
	open: (sessionId: string) => void;
}): Promise<void> {
	const { key, projectId, laneId } = options;
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		if (attempt > 0) await sleep(WAIT_MS);
		const chats = await invoke<(string | null)[]>('rpc_remote_chats', { projectId, laneId });
		const session = options.session();
		if (chats.length === 0 || (session?.sessionId && chats.includes(session.sessionId))) {
			liveChats.set(key, null);
			return;
		}
		const other = chats.find((chat) => chat !== null);
		if (!other || !session?.isReady || !session.sessionId) continue;
		if (untouched(session)) await session.reopen(other);
		else liveChats.set(key, { sessionId: other, machine: options.machine, open: () => options.open(other) });
		return;
	}
}
