// La sessione deve aprire il modulo quando la busta contiene un diagramma
// Mermaid (omp 19.4) e non deve mai mostrare l'editor JSON grezzo quando il
// blocco e' sconosciuto: annulla la richiesta e lascia un avviso.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import type { OmpRpcClient } from '../src/lib/agent/client.ts';
import type { AgentSessionEvent } from '../src/lib/agent/wire.ts';

register('./session-svelte-loader.mjs', import.meta.url);
// La sessione passa dal loader Svelte, che deve essere registrato prima:
// per questo il modulo si carica qui e non con un import statico.
const { AgentSession } = await import('../src/lib/agent/session.svelte.ts');
const { ASK_FORM_TITLE_PREFIX, buildAskFormSubmission, createAskFormDraft } = await import('../src/lib/agent/askForm.ts');
const { promptBus } = await import('../src/lib/agent/promptBus.ts');

class FeedClient {
	id = 'feed';
	responses: unknown[] = [];
	private handler: ((event: AgentSessionEvent) => void) | null = null;
	onEvent(handler: (event: AgentSessionEvent) => void): () => void {
		this.handler = handler;
		return () => {
			if (this.handler === handler) this.handler = null;
		};
	}
	emit(event: AgentSessionEvent) {
		this.handler?.(event);
	}
	async respondUi(response: unknown) {
		this.responses.push(response);
	}
}

function formRequest(toolCallId: string, blocks: unknown[]): { title: string; prefill: string } {
	return {
		title: `${ASK_FORM_TITLE_PREFIX}${JSON.stringify({ version: 1, toolCallId })}`,
		prefill: JSON.stringify({
			version: 1,
			toolCallId,
			title: 'Domanda',
			html: '<form></form>',
			form: {
				sections: [{ title: [], blocks }],
				fields: [],
				cards: [],
				hidden: [],
				questions: {}
			},
			defaults: {}
		})
	};
}

function withWindow<T>(run: () => T): T {
	const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
	Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: () => 0 } });
	try {
		return run();
	} finally {
		if (original) Object.defineProperty(globalThis, 'window', original);
		else Reflect.deleteProperty(globalThis, 'window');
	}
}

describe('modulo ask in arrivo', () => {
	it('dopo il riaggancio conserva la bozza e accetta una sola risposta esplicita', async () => {
		const client = new FeedClient();
		const session = new AgentSession({ cwd: '/tmp/ask-rebind', client: client as unknown as OmpRpcClient });
		const id = 'req-rebind';
		const ask = () => {
			client.emit({ type: 'agent_start' });
			client.emit({ type: 'tool_execution_start', toolCallId: 'call-r', toolName: 'ask', args: {} });
			client.emit({ type: 'extension_ui_request', id, method: 'editor', ...formRequest('call-r', []) });
		};
		ask();
		promptBus.updateFormDraft(id, { data: { scelta: 'Mac' }, annotations: [], other: {} });
		client.emit({ type: 'studio_rebind', rpcId: 7 });
		assert.equal(promptBus.hasPending(id), false);
		ask();
		assert.equal(session.pendingUi?.formDraft?.data.scelta, 'Mac');
		assert.deepEqual(client.responses, []);
		const answer = { action: 'submit' as const, data: { scelta: 'Mac' }, annotations: [] };
		assert.equal(await session.submitAskForm(answer), true);
		assert.equal(await session.submitAskForm(answer), false);
		assert.equal(client.responses.length, 1);
	});

	it('dopo il riaggancio invia il dubbio obbligatorio senza la scelta precedente', async () => {
		const client = new FeedClient();
		const session = new AgentSession({ cwd: '/tmp/ask-doubt', client: client as unknown as OmpRpcClient });
		const id = 'req-doubt';
		const field = {
			kind: 'choice', name: 'migration', label: [{ text: 'Migrazione?' }], required: true,
			multi: false, other: true, select: false,
			options: ['A', 'B'].map(value => ({ value, label: [{ text: value }], disabled: false, checked: value === 'B' }))
		};
		const { title, prefill } = formRequest('call-doubt', [{ kind: 'field', field }]);
		const request = JSON.parse(prefill);
		request.form.fields = [field];
		request.defaults.migration = 'B';
		request.recommended = { migration: 'B' };
		const open = () => {
			client.emit({ type: 'agent_start' });
			client.emit({ type: 'tool_execution_start', toolCallId: 'call-doubt', toolName: 'ask', args: {} });
			client.emit({ type: 'extension_ui_request', id, method: 'editor', title, prefill: JSON.stringify(request) });
		};
		open();
		const draft = createAskFormDraft(session.pendingUi!.form!);
		assert.equal(draft.data.migration, undefined);
		draft.data.migration = 'A';
		draft.clarifications = { migration: 'Perché B richiede una migrazione?' };
		promptBus.updateFormDraft(id, draft);
		client.emit({ type: 'studio_rebind', rpcId: 8 });
		open();
		const pending = session.pendingUi!;
		const submission = buildAskFormSubmission(pending.form!.form, pending.formDraft!, 'submit');
		assert.equal(await session.submitAskForm(submission), true);
		assert.equal(client.responses.length, 1);
		const response = client.responses[0];
		assert.ok(response && typeof response === 'object' && 'value' in response && typeof response.value === 'string');
		const result = JSON.parse(response.value);
		assert.deepEqual(result.data, {});
		assert.deepEqual(result.clarifications, draft.clarifications);
	});

	it('apre il modulo con un blocco mermaid', () => {
		const client = new FeedClient();
		const session = new AgentSession({ cwd: '/tmp/ask-mermaid', client: client as unknown as OmpRpcClient });
		const emit = (event: AgentSessionEvent) => client.emit(event);
		emit({ type: 'agent_start' });
		emit({ type: 'tool_execution_start', toolCallId: 'call-m', toolName: 'ask', args: {} });
		const { title, prefill } = formRequest('call-m', [{ kind: 'mermaid', source: 'graph TD; A-->B' }]);
		emit({ type: 'extension_ui_request', id: 'req-m', method: 'editor', title, prefill });
		assert.equal(session.pendingUi?.method, 'form');
		const blocks = session.pendingUi?.form?.form.sections[0].blocks;
		assert.deepEqual(blocks?.[0], { kind: 'mermaid', source: 'graph TD; A-->B' });
	});

	it('annulla una busta con un blocco sconosciuto invece di aprire l editor', () => {
		const client = new FeedClient();
		const session = new AgentSession({ cwd: '/tmp/ask-unknown', client: client as unknown as OmpRpcClient });
		const emit = (event: AgentSessionEvent) => client.emit(event);
		emit({ type: 'agent_start' });
		emit({ type: 'tool_execution_start', toolCallId: 'call-x', toolName: 'ask', args: {} });
		const { title, prefill } = formRequest('call-x', [{ kind: 'chart', spec: '{}' }]);
		withWindow(() => {
			emit({ type: 'extension_ui_request', id: 'req-x', method: 'editor', title, prefill });
		});
		assert.equal(session.pendingUi, null);
		assert.deepEqual(client.responses, [{ type: 'extension_ui_response', id: 'req-x', cancelled: true }]);
	});
});
