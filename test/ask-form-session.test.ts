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
const { ASK_FORM_TITLE_PREFIX } = await import('../src/lib/agent/askForm.ts');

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
