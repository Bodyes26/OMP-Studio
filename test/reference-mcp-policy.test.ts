import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { validateAgentReferences, type AgentReferenceAccess } from '../src/lib/agentAccess/referencePolicy.ts';
import type { AgentPrincipal } from '../src/lib/agentAccess/protocol.ts';
import {
	attachmentReference,
	formatReference,
	projectReference,
	taskReference
} from '../src/lib/agent/referenceSyntax.ts';

function client(scopes: AgentPrincipal['scopes'], projects: string[]): AgentPrincipal {
	return {
		id: 'c-hermes',
		name: 'Hermes test',
		scopes,
		projects,
		allProjects: false
	};
}

function access(overrides: Partial<AgentReferenceAccess> = {}): AgentReferenceAccess {
	return {
		client: client(['read'], ['p-a']),
		projectId: 'p-a',
		ownsSession: (sessionId) => sessionId === 'sess-own',
		taskProjectId: (taskId) => {
			if (taskId === 'task-a') return 'p-a';
			if (taskId === 'task-b') return 'p-b';
			return null;
		},
		...overrides
	};
}

describe('riferimenti via MCP: stesso significato, nessun accesso in piu', () => {
	it('accetta la stessa sintassi canonica della GUI e non modifica il prompt', () => {
		const prompt = '  @ref:task:task-a\n  @ref:file:src/lib/a.ts\n  testo';
		const before = prompt;
		assert.equal(validateAgentReferences(prompt, access()), null);
		assert.equal(prompt, before);
		assert.equal(formatReference(taskReference('task-a')), '@ref:task:task-a');
		assert.equal(formatReference(projectReference('p-a')), '@ref:project:p-a');
	});

	it('un titolo ambiguo resta testo: non sceglie un oggetto arbitrario', () => {
		assert.equal(validateAgentReferences('vedi @composer in @Main', access()), null);
		const items = validateAgentReferences('vedi @composer', access({ client: client([], ['p-a']) }));
		assert.equal(items, null);
	});

	it('un riferimento fuori ambito non espone dati', () => {
		const projectIssue = validateAgentReferences('@ref:project:p-b', access());
		assert.equal(projectIssue?.code, 'project_not_allowed');
		assert.ok(projectIssue && !projectIssue.message.includes('p-b'));
		assert.ok(!projectIssue?.message.toLowerCase().includes('progetto b'));

		const taskIssue = validateAgentReferences('@ref:task:task-b', access());
		assert.equal(taskIssue?.code, 'project_not_allowed');
		assert.ok(taskIssue && !/composer|task-b|progetto/i.test(taskIssue.message));

		const missing = validateAgentReferences('@ref:task:task-x', access());
		assert.equal(missing?.code, 'not_found');
	});

	it('messaggi, strumenti e anteprime richiedono una sessione del client', () => {
		assert.equal(validateAgentReferences('@ref:message:sess-own#2', access()), null);
		assert.equal(validateAgentReferences('@ref:tool:sess-own#call-1', access()), null);
		assert.equal(validateAgentReferences('@ref:preview:sess-own#call-1', access()), null);

		const foreign = validateAgentReferences('@ref:message:sess-altra#2', access());
		assert.equal(foreign?.code, 'not_found');
		assert.ok(foreign && !foreign.message.includes('sess-altra'));
		assert.equal(validateAgentReferences('@ref:message:senza-id', access())?.code, 'invalid_request');
	});

	it('senza permesso read rifiuta i riferimenti; gli allegati del composer non esistono per MCP', () => {
		const forbidden = validateAgentReferences('@ref:task:task-a', access({ client: client(['queue'], ['p-a']) }));
		assert.equal(forbidden?.code, 'forbidden');
		assert.equal(validateAgentReferences('testo senza riferimenti', access({ client: client(['queue'], ['p-a']) })), null);

		const attachment = validateAgentReferences(formatReference(attachmentReference('att-1')), access());
		assert.equal(attachment?.code, 'invalid_request');
	});

	it('rifiuta sintassi rotta o tipi sconosciuti invece di interpretarli come testo', () => {
		assert.equal(validateAgentReferences('@ref:file:"non chiuso', access())?.code, 'invalid_request');
		assert.equal(validateAgentReferences('@ref:bogus:x', access())?.code, 'invalid_request');
	});

	it('file, cartelle, simboli, rami e commit restano nel progetto del lavoro', () => {
		const prompt = [
			'@ref:file:src/lib/a.ts',
			'@ref:folder:src/lib',
			'@ref:symbol:src/lib/a.ts#compose@3',
			'@ref:branch:main',
			'@ref:commit:abc1234'
		].join('\n');
		assert.equal(validateAgentReferences(prompt, access()), null);
	});
});
