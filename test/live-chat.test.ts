/**
 * R-MI-103: una finestra su una chat vuota passa a quella che un altro computer
 * ha aperto nella stessa corsia; una con contenuto non si tocca.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./session-svelte-loader.mjs', import.meta.url);

/** Risposte di `rpc_remote_chats`, una per lettura: l'ultima resta. */
let answers: (string | null)[][] = [];
const win = {
	addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, setTimeout, clearTimeout,
	localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
	__TAURI_INTERNALS__: {
		transformCallback: () => 0,
		invoke: async (command: string) => command === 'rpc_remote_chats'
			? (answers.length > 1 ? answers.shift() : answers[0])
			: null
	}
};
Object.assign(globalThis, { window: win, localStorage: win.localStorage });

// Import dinamici: il loader dei moduli Svelte e la finestra finta vengono prima.
const { followLiveChat, liveChats } = await import('../src/lib/agent/liveChat.svelte.ts');
const { rememberComposerDraft, forgetComposerDraft } = await import('../src/lib/agent/composerDraft.ts');

const KEY = 'lane:app:main';

function chat(over: Record<string, unknown> = {}) {
	const reopened: string[] = [];
	return {
		reopened, sessionKey: KEY, sessionId: 'vuota', isReady: true, isStreaming: false, pendingUi: null,
		visibleEntries: [] as unknown[], hasPendingStartupPrompts: false,
		reopen: async (id: string) => void reopened.push(id),
		...over
	};
}

const follow = (session: unknown) => followLiveChat({
	key: KEY, projectId: 'app', laneId: 'main', machine: 'MacBook Air', session: () => session as never, open: () => {}
});

beforeEach(() => {
	liveChats.set(KEY, null);
	forgetComposerDraft(KEY);
});

describe('La finestra passa alla chat in corso (R-MI-103)', () => {
	it('una chat vuota cede il posto da sola', async () => {
		answers = [['chat-del-mac']];
		const session = chat();
		await follow(session);
		assert.deepEqual(session.reopened, ['chat-del-mac']);
		assert.equal(liveChats.offers[KEY], undefined);
	});

	it('una chat con contenuto o con un testo iniziato resta e propone di aprirla', async () => {
		answers = [['chat-del-mac']];
		const used = chat({ visibleEntries: [{ id: 1 }] });
		await follow(used);
		assert.deepEqual(used.reopened, []);
		assert.equal(liveChats.offers[KEY]?.sessionId, 'chat-del-mac');

		liveChats.set(KEY, null);
		rememberComposerDraft(KEY, 'sto scrivendo');
		const drafting = chat();
		await follow(drafting);
		assert.deepEqual(drafting.reopened, []);
		assert.equal(liveChats.offers[KEY]?.machine, 'MacBook Air');
	});

	it('aspetta che omp dica quale chat ha aperto', async (t) => {
		t.mock.timers.enable({ apis: ['setTimeout'] });
		answers = [[null], [null], ['chat-del-mac']];
		const session = chat();
		const done = follow(session);
		for (let step = 0; step < 6; step++) {
			await new Promise((resolve) => setImmediate(resolve));
			t.mock.timers.tick(2_000);
		}
		await done;
		assert.deepEqual(session.reopened, ['chat-del-mac']);
	});

	it('se la finestra e\' gia\' sulla chat giusta non fa nulla', async () => {
		answers = [['vuota']];
		const session = chat();
		await follow(session);
		assert.deepEqual(session.reopened, []);
		assert.equal(liveChats.offers[KEY], undefined);
	});
});
