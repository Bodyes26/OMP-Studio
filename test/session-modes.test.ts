/**
 * Visibilita' della modalita' rapida nella riga di stato (src/lib/agent/sessionModes.ts).
 *
 * omp non espone via RPC se il modello regge /fast prima di accenderla: Studio
 * ricalca la sua regola. Qui si provano i confini che decidono se la voce compare.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { modelSupportsFastMode, resolveFastModeControl } from '../src/lib/agent/sessionModes.ts';

describe('modelSupportsFastMode', () => {
	it('accetta i provider con livello priority', () => {
		assert.equal(modelSupportsFastMode({ provider: 'anthropic', api: 'anthropic-messages' }), true);
		assert.equal(modelSupportsFastMode({ provider: 'openai', api: 'openai-responses' }), true);
		assert.equal(modelSupportsFastMode({ provider: 'google-vertex' }), true);
	});

	it('esclude i proxy con protocollo Anthropic e i provider senza livelli', () => {
		assert.equal(modelSupportsFastMode({ provider: 'my-proxy', api: 'anthropic-messages' }), false);
		assert.equal(modelSupportsFastMode({ provider: 'ollama', api: 'openai-completions' }), false);
		assert.equal(modelSupportsFastMode(null), false);
	});

	it('su OpenRouter decide la famiglia del modello', () => {
		assert.equal(modelSupportsFastMode({ provider: 'openrouter', identity: { class: 'openai' } }), true);
		assert.equal(modelSupportsFastMode({ provider: 'openrouter', identity: { class: 'anthropic' } }), false);
	});

	it('Codex rispetta i livelli dichiarati dal modello', () => {
		const codex = { provider: 'openai-codex', api: 'openai-codex-responses' };
		assert.equal(modelSupportsFastMode({ ...codex, serviceTiers: ['default', 'flex'] }), false);
		assert.equal(modelSupportsFastMode({ ...codex, serviceTiers: ['default', 'priority'] }), true);
		assert.equal(modelSupportsFastMode(codex), true);
	});
});

describe('resolveFastModeControl', () => {
	const openai = { provider: 'openai', api: 'openai-responses' };
	const ollama = { provider: 'ollama', api: 'openai-completions' };

	it('modello commutabile: effetto reale, preferenza e pausa restano distinti', () => {
		const off = resolveFastModeControl(openai, { enabled: false, active: false, supported: true });
		assert.equal(off.visible, true);
		assert.equal(off.disabled, false);
		assert.equal(off.on, false);
		assert.equal(off.nextEnabled, true);

		const on = resolveFastModeControl(openai, { enabled: true, active: true, supported: true });
		assert.equal(on.on, true);
		assert.equal(on.pressed, true);
		assert.equal(on.nextEnabled, false);

		const paused = resolveFastModeControl(openai, { enabled: true, active: false, supported: true });
		assert.equal(paused.visible, true);
		assert.equal(paused.paused, true);
		assert.equal(paused.on, false);
		assert.equal(paused.disabled, false);
		assert.equal(paused.nextEnabled, false);
	});

	it('sempre Fast: mostra l’effetto reale ma resta disabilitato con spiegazione', () => {
		const control = resolveFastModeControl(openai, {
			enabled: false,
			active: true,
			supported: false
		});
		assert.equal(control.visible, true);
		assert.equal(control.on, true);
		assert.equal(control.pressed, true);
		assert.equal(control.alwaysActive, true);
		assert.equal(control.disabled, true);
		assert.equal(control.reason, 'always-active');
		assert.equal(control.nextEnabled, null);
	});

	it('non compatibile: non invia quando è spento; la preferenza accesa può spegnersi', () => {
		const off = resolveFastModeControl(ollama, {
			enabled: false,
			active: false,
			supported: false
		});
		assert.equal(off.visible, false);
		assert.equal(off.disabled, true);
		assert.equal(off.reason, 'unavailable');
		assert.equal(off.nextEnabled, null);

		const requested = resolveFastModeControl(ollama, {
			enabled: true,
			active: false,
			supported: false
		});
		assert.equal(requested.visible, true);
		assert.equal(requested.paused, true);
		assert.equal(requested.disabled, false);
		assert.equal(requested.nextEnabled, false);
	});

	it('campo assente: conserva visibilità e toggle precedenti', () => {
		const unsupported = resolveFastModeControl(ollama, {
			enabled: false,
			active: false,
			supported: null
		});
		assert.equal(unsupported.visible, false);
		assert.equal(unsupported.disabled, false);
		assert.equal(unsupported.nextEnabled, true);

		const active = resolveFastModeControl(ollama, {
			enabled: false,
			active: true,
			supported: undefined
		});
		assert.equal(active.visible, true);
		assert.equal(active.on, false);
		assert.equal(active.pressed, false);
		assert.equal(active.disabled, false);
		assert.equal(active.nextEnabled, true);
	});
});
