/**
 * Pagina Provider: funzioni pure e flusso della chiave con un client finto.
 * La chiave deve andare solo nella risposta al prompt di omp.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { AgentSessionEvent } from '#lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);

// `window` deve esistere prima dell'import: i moduli Svelte .svelte.ts lo
// leggono al caricamento, quindi l'import statico non puo' funzionare qui.
(globalThis as unknown as { window: unknown }).window = {
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent: () => true,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	location: { href: 'http://localhost/' },
	__TAURI_INTERNALS__: { transformCallback: () => 0, invoke: async () => [] }
};

const { SetupLoginStore } = await import('#lib/components/setup/setupLogin.svelte.ts');
const data = await import('#lib/components/models/providers/providerData.ts');

type Handler = (event: AgentSessionEvent) => void;

/** omp finto: apre la pagina delle chiavi, chiede la chiave e accetta quella giusta. */
function fakeClient(options: { fail?: string } = {}) {
	const sent: unknown[] = [];
	const calls: string[] = [];
	let handler: Handler = () => {};
	let answer: (value: string) => void = () => {};
	const client = {
		isOpen: true,
		open: async () => 1,
		close: async () => {},
		onEvent(next: Handler) {
			handler = next;
			return () => {};
		},
		getLoginProviders: async () => [{ id: 'deepseek', name: 'DeepSeek', available: true, authenticated: false }],
		async login(providerId: string) {
			calls.push(providerId);
			const value = new Promise<string>((resolve) => (answer = resolve));
			handler({ type: 'extension_ui_request', id: 'u1', method: 'open_url', url: 'https://example.com/keys' } as AgentSessionEvent);
			handler({ type: 'extension_ui_request', id: 'i1', method: 'input', title: 'Paste your DeepSeek API key' } as AgentSessionEvent);
			const key = await value;
			if (options.fail) throw new Error(`${options.fail} ${key}`);
			return { providerId };
		},
		async respondUi(response: unknown) {
			sent.push(response);
			const value = (response as { value?: string }).value;
			if (value !== undefined) answer(value);
		}
	};
	return { client, sent, calls };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('chiave API dentro Studio', () => {
	it('la chiave va solo nella risposta al prompt di omp', async () => {
		const fake = fakeClient();
		const store = new SetupLoginStore({ secretsInApp: true, createClient: () => fake.client as never });
		const flow = store.start('deepseek', null, false);
		await settled();
		assert.equal(store.states.deepseek.promptSecret, true);
		assert.equal(store.states.deepseek.url, 'https://example.com/keys');
		await store.submitInput('deepseek', '  sk-segreta  ');
		await flow;
		assert.deepEqual(fake.sent, [{ type: 'extension_ui_response', id: 'i1', value: 'sk-segreta' }]);
		assert.deepEqual(fake.calls, ['deepseek']);
		assert.equal(store.states.deepseek.status, 'connected');
		assert.equal(JSON.stringify(store.states).includes('sk-segreta'), false);
	});

	it('un errore di omp non mostra la chiave', async () => {
		const fake = fakeClient({ fail: 'rejected' });
		const store = new SetupLoginStore({ secretsInApp: true, createClient: () => fake.client as never });
		const flow = store.start('deepseek', null, false);
		await settled();
		await store.submitInput('deepseek', 'sk-segreta');
		await flow;
		assert.equal(store.states.deepseek.status, 'error');
		assert.equal(store.states.deepseek.error, 'rejected •••');
	});

	it('nel setup la richiesta di chiave passa al terminale', async () => {
		const fake = fakeClient();
		const store = new SetupLoginStore({ createClient: () => fake.client as never });
		void store.start('deepseek', null, false);
		await settled();
		assert.equal(store.states.deepseek.status, 'terminal');
		assert.deepEqual(fake.sent, [{ type: 'extension_ui_response', id: 'i1', cancelled: true }]);
	});
});

describe('funzioni pure della pagina Provider', () => {
	const model = (id: string) => ({ id, selector: `p/${id}` });

	it('supera solo le versioni vecchie della stessa famiglia', () => {
		const models = ['claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-20261101', 'claude-haiku-4-5', 'gpt-oss:20b'].map(model);
		assert.deepEqual(data.supersededSelectors(models), ['p/claude-opus-4-8', 'p/claude-opus-5-20261101']);
	});

	it('riconosce i ruoli anche per la ricerca e le riserve', () => {
		const roles = [
			{ label: 'Web', primary: 'web/tavily', fallbacks: [] },
			{ label: 'Chat', primary: 'anthropic/x:high', fallbacks: ['openai-codex-device/gpt'] }
		];
		const aliases = { 'openai-codex-device': 'openai-codex' };
		assert.deepEqual(data.usedBy('tavily', roles, aliases), { primary: ['Web'], fallback: [] });
		assert.deepEqual(data.usedBy('openai-codex', roles, aliases), { primary: [], fallback: ['Chat'] });
	});

	it('elenca i collegati, il provider scelto e i server, spenti in coda', () => {
		const summary = (id: string, configured: boolean) =>
			({ id, name: id, configured, isCustom: false }) as never;
		const rows = data.providerRows(
			[summary('a', true), summary('b', false), summary('c', false), summary('d', true)],
			{ mio: { baseUrl: 'http://x', models: [] } },
			null,
			new Set(['a']),
			'c'
		);
		assert.deepEqual(rows.map((r) => r.id), ['c', 'd', 'mio', 'a']);
	});

	it('controllo accesso: con piu account non attribuisce il successo a tutti', () => {
		const account = (email: string) => ({ provider: 'anthropic', email }) as never;
		const reports = [{ provider: 'anthropic', limits: [{ id: 'l', label: 'l' }], metadata: { email: 'a@x' } }];
		assert.equal(data.accountCheck(account('a@x'), 2, reports, 'verified'), 'works');
		assert.equal(data.accountCheck(account('b@x'), 2, reports, 'verified'), 'providerWorks');
		assert.equal(data.accountCheck(account('b@x'), 1, [], 'unavailable'), 'unavailable');
	});

	it('server senza chiave diventa auth none; una chiave redatta resta', () => {
		const form = { baseUrl: ' http://x/v1 ', api: 'openai-completions' as const, apiKey: '', models: [{ id: 'm', name: '' }] };
		const open = data.serverDefinition(form, undefined);
		assert.equal(open.auth, 'none');
		assert.equal(open.apiKey, undefined);
		assert.equal(open.models[0].name, 'm');
		const redacted = data.serverDefinition(form, { baseUrl: 'http://x/v1', auth: 'apiKey', hasApiKey: true, models: [] });
		assert.equal(redacted.auth, 'apiKey');
		assert.equal(redacted.apiKey, undefined);
	});

	it('togliere i gratuiti esclude il provider, non un altro', () => {
		const view = { settings: { excludedProviders: ['kilo'], confirmedFreeAccounts: [] } } as never;
		const entry = { id: 'or', connectedOmpId: 'openrouter', omp: { builtinId: 'openrouter' }, discovery: { kind: 'none' } } as never;
		assert.deepEqual(data.freeUsagePatch(view, entry, false).excludedProviders, ['kilo', 'openrouter']);
		assert.equal(data.usedForFree(view, { ...entry, connection: 'builtin' } as never), true);
		assert.deepEqual(data.freeUsagePatch(view, { ...entry, connection: 'builtin' } as never, false).excludedProviders, ['kilo', 'openrouter']);
		const excluded = { settings: { excludedProviders: ['kilo', 'openrouter'], confirmedFreeAccounts: [] } } as never;
		assert.equal(data.usedForFree(excluded, { ...entry, connection: 'builtin' } as never), false);
		assert.deepEqual(data.freeUsagePatch(excluded, entry, true).excludedProviders, ['kilo']);
	});
});
