import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decideSpawn, exhaustedUntil, namedByUser, type ModelRef, type UsageReport } from '../extensions/studio-quota.ts';

const NOW = Date.parse('2026-12-29T21:04:00Z');
const RESET = NOW + 3_600_000;
const window5h = (remaining: number, over: object = {}) => ({
	id: '5h', status: remaining > 0 ? 'ok' : 'exhausted', scope: { shared: true }, window: { resetsAt: RESET }, amount: { remainingFraction: remaining }, ...over
});
const report = (provider: string, ...limits: UsageReport['limits']): UsageReport => ({ provider, fetchedAt: NOW, limits });
const model = (selector: string): ModelRef => ({ provider: selector.split('/')[0], id: selector.split('/')[1].split(':')[0] });
const SONNET = 'anthropic/claude-sonnet-5-6:medium';
const FLASH = 'opencode-go/deepseek-v4.1-flash:high';
const CURSOR = 'cursor/deepseek-v41-flash-1017';

const decide = (patterns: string[], reports: UsageReport[], requested = false) =>
	decideSpawn({ agent: 'sonnet-medium', patterns }, {
		reports, reserves: [FLASH, CURSOR], requested: () => requested, now: NOW,
		resolve: async (pattern) => (pattern.includes('/') ? model(pattern) : undefined)
	});

describe('quota dei subagenti (SUB-010…012)', () => {
	it('con le 5 ore di Anthropic esaurite passa alla prima riserva con quota', async () => {
		const spent = report('anthropic', window5h(0), window5h(0.7, { id: '7d' }));
		assert.deepEqual((await decide([SONNET], [spent]))?.model, [FLASH, CURSOR]);
		const both = await decide([SONNET], [spent, report('opencode-go', window5h(0))]);
		assert.deepEqual(both?.model, [CURSOR]);
		assert.match(both?.note ?? '', /claude-sonnet-5-6.*deepseek-v41-flash-1017/);
	});

	it('prova prima gli altri modelli dell\'agente', async () => {
		const result = await decide([SONNET, 'openai-codex/gpt-6-luna'], [report('anthropic', window5h(0))]);
		assert.equal(result?.model?.[0], 'openai-codex/gpt-6-luna');
	});

	it('non interviene con quota residua, ignota o senza riserve', async () => {
		assert.equal(await decide([SONNET], [report('anthropic', window5h(0.01))]), undefined);
		assert.equal(await decide([SONNET], []), undefined);
		assert.equal(await decide(['@sconosciuto'], [report('anthropic', window5h(0))]), undefined);
		assert.equal(await decide([SONNET], ['anthropic', 'opencode-go', 'cursor'].map((p) => report(p, window5h(0)))), undefined);
	});

	it('se il modello lo ha chiesto l\'utente blocca e fa domandare', async () => {
		const result = await decide([SONNET], [report('anthropic', window5h(0))], true);
		assert.equal(result?.block, true);
		assert.equal(result?.model, undefined);
		assert.match(result?.reason ?? '', /ask tool.*opencode-go\/deepseek-v4\.1-flash/);
	});

	it('legge finestre, account e ambiti dei limiti', () => {
		const sonnet = model(SONNET);
		assert.equal(exhaustedUntil(sonnet, [report('anthropic', window5h(0))], NOW), RESET);
		// Un secondo account con quota basta.
		assert.equal(exhaustedUntil(sonnet, [report('anthropic', window5h(0)), report('anthropic', window5h(0.5))], NOW), undefined);
		// Finestra azzerata dopo la lettura.
		assert.equal(exhaustedUntil(sonnet, [report('anthropic', window5h(0))], RESET + 1), undefined);
		// Limite di un'altra famiglia.
		const opus = window5h(0, { scope: { tier: 'opus' } });
		assert.equal(exhaustedUntil(sonnet, [report('anthropic', window5h(0.5), opus)], NOW), undefined);
		assert.equal(exhaustedUntil(model('anthropic/claude-opus-5-6'), [report('anthropic', window5h(0.5), opus)], NOW), RESET);
		// Cursor: un bacino esaurito senza ambito dichiarato non ferma gli altri.
		const pool = (remaining: number) => window5h(remaining, { scope: {} });
		assert.equal(exhaustedUntil(model(CURSOR), [report('cursor', pool(0), pool(1))], NOW), undefined);
		assert.equal(exhaustedUntil(model(CURSOR), [report('cursor', pool(0), pool(0))], NOW), RESET);
	});

	it('riconosce il modello nominato dall\'utente', () => {
		assert.equal(namedByUser('Usa Sonnet per i test', 'task', model(SONNET)), true);
		assert.equal(namedByUser('lancia sonnet-medium', 'sonnet-medium', model(SONNET)), true);
		assert.equal(namedByUser('Dividi il lavoro, ragionamento medium', 'sonnet-medium', model(SONNET)), false);
		assert.equal(namedByUser('fai il task', 'task', model(FLASH)), false);
	});
});
