/**
 * La tavola che l'agente sta scrivendo, prima che il tool la salvi (SD-031).
 * La sessione alimenta un `LiveBuildFeed` coi suoi delta; la superficie legge
 * `liveBuilds`. Vale solo per la chiamata diretta a `publish_boards`: passando
 * da bash o eval gli argomenti non arrivano in streaming e qui non c'e' nulla,
 * la superficie si affida al solo segnale `working`.
 */

import { SvelteMap } from 'svelte/reactivity';
import type { AssistantMessageEvent } from '../agent/wire';
import type { MachineId } from '../backend/ipc';
import { buildsFor } from './construction';
import { PartialBoardsParser, publishFromArguments, type PartialPublish } from './partialBoards';

/** Di quale archivio parla la chat: gli id dei design vengono dal nome e si ripetono fra progetti. */
export interface BuildOwner {
	projectKey: string;
	machine: MachineId;
}

export interface LiveBuild extends PartialPublish, BuildOwner {
	sessionId: string;
	toolCallId: string | null;
	tool: 'publish_boards';
	/** `saving`: argomenti finiti, il tool non ha ancora risposto. */
	phase: 'writing' | 'saving';
}

/** PERF: l'anteprima ridisegna un iframe, non piu' spesso di cosi'. */
const PUBLISH_INTERVAL_MS = 100;

class LiveBuilds {
	readonly #bySession = new SvelteMap<string, LiveBuild>();

	for(sessionId: string): LiveBuild | null {
		return this.#bySession.get(sessionId) ?? null;
	}

	/** Le chiamate delle chat di quel progetto e di quella macchina sul design: le corsie condividono l'archivio. */
	forDesign(owner: BuildOwner, designId: string, only: boolean, draft = false): LiveBuild[] {
		return buildsFor({ ...owner, designId, only, draft }, [...this.#bySession.values()]);
	}

	all(): Iterable<LiveBuild> {
		return this.#bySession.values();
	}

	set(sessionId: string, build: LiveBuild | null): void {
		if (build) this.#bySession.set(sessionId, build);
		else this.#bySession.delete(sessionId);
	}
}

export const liveBuilds = new LiveBuilds();

interface Call {
	/** Posizione nel messaggio; `null` quando un'altra chiamata l'ha ripresa. */
	index: number | null;
	id: string | null;
	/** Presente finche' il modello scrive. */
	parser: PartialBoardsParser | null;
	/** Gli argomenti interi, dopo `toolcall_end`. */
	done: PartialPublish | null;
}

/** Le chiamate in corso di una sessione; una per `AgentSession`. */
export class LiveBuildFeed {
	#calls: Call[] = [];
	/** Chiave sotto cui si e' pubblicato: la pulizia vale anche a sessione gia' azzerata. */
	#sessionId: string | null = null;
	#publishedAt = -Infinity;
	readonly #owner: () => BuildOwner;
	readonly #now: () => number;

	constructor(owner: () => BuildOwner, now: () => number = () => Date.now()) {
		this.#owner = owner;
		this.#now = now;
	}

	/** `message_update` di tipo `toolcall_start`, `toolcall_delta`, `toolcall_end`. */
	event(sessionId: string | null, inner: AssistantMessageEvent): void {
		const index = inner.contentIndex ?? 0;
		const call = inner.toolCall ?? (Array.isArray(inner.partial?.content)
			? (inner.partial.content[index] as { id?: string; name?: string; arguments?: unknown } | undefined)
			: undefined);
		if (inner.type === 'toolcall_delta') {
			this.delta(sessionId, index, inner.delta ?? '', call);
			return;
		}
		const ours = call?.name === 'publish_boards';
		if (inner.type === 'toolcall_start') {
			this.#release(index);
			if (ours && sessionId) {
				this.#open(sessionId, index, call?.id ?? null);
				this.#publish(true);
				// La chiamata vuota non fa aspettare il primo contenuto.
				this.#publishedAt = -Infinity;
			}
			return;
		}
		if (!ours || !sessionId) return;
		let current = this.#calls.find((c) => c.index === index);
		current ??= this.#open(sessionId, index, null);
		current.id = call?.id ?? current.id;
		current.done = call?.arguments ? publishFromArguments(call.arguments) : (current.parser?.snapshot() ?? current.done);
		current.parser = null;
		this.#publish(true);
	}

	/** Frammento degli argomenti; quelli ricomposti dal backend non dicono il tool. */
	delta(sessionId: string | null, index: number, delta: string, call?: { id?: string; name?: string }): void {
		if (call?.name !== undefined && call.name !== 'publish_boards') return;
		let current = this.#calls.find((c) => c.index === index);
		if (!current) {
			if (call?.name !== 'publish_boards' || !sessionId) return;
			current = this.#open(sessionId, index, call.id ?? null);
		}
		if (!current.parser) return;
		current.id = call?.id ?? current.id;
		current.parser.write(delta);
		this.#publish(false);
	}

	/** Il tool ha risposto. */
	result(toolCallId: string): void {
		this.#drop((c) => c.id === toolCallId);
	}

	/** Il messaggio che li scriveva e' finito male o ne comincia un altro. */
	dropWriting(): void {
		this.#drop((c) => c.parser !== null);
		for (const call of this.#calls) call.index = null;
	}

	clear(): void {
		this.#drop(() => true);
	}

	#open(sessionId: string, index: number, id: string | null): Call {
		this.#sessionId = sessionId;
		this.#publishedAt = -Infinity;
		const call: Call = { index, id, parser: new PartialBoardsParser(), done: null };
		this.#calls.push(call);
		return call;
	}

	/** Un'altra chiamata occupa la posizione: i suoi delta non sono nostri. */
	#release(index: number): void {
		this.#drop((c) => c.index === index && c.parser !== null);
		for (const call of this.#calls) if (call.index === index) call.index = null;
	}

	#drop(match: (call: Call) => boolean): void {
		if (this.#calls.length === 0) return;
		const kept = this.#calls.filter((c) => !match(c));
		if (kept.length === this.#calls.length) return;
		this.#calls = kept;
		this.#publish(true);
	}

	/** Si vede la chiamata che si sta scrivendo, altrimenti la prima da salvare. */
	#publish(force: boolean): void {
		if (!this.#sessionId) return;
		const now = this.#now();
		if (!force && now - this.#publishedAt < PUBLISH_INTERVAL_MS) return;
		this.#publishedAt = now;
		const call = this.#calls.findLast((c) => c.parser !== null) ?? this.#calls[0];
		const args = call?.parser?.snapshot() ?? call?.done;
		liveBuilds.set(
			this.#sessionId,
			call && args
				? { ...args, ...this.#owner(), sessionId: this.#sessionId, toolCallId: call.id, tool: 'publish_boards', phase: call.parser ? 'writing' : 'saving' }
				: null
		);
	}
}
