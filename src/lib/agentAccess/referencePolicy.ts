// Controllo dei riferimenti testuali arrivati dall'accesso agenti (CMP-039).
//
// I riferimenti MCP usano la stessa sintassi canonica `@ref:<tipo>:<locator>`
// della palette: stessa sintassi significa stesso significato e stesso badge
// in Studio. Qui non si cerca e non si risolve nulla: si accetta solo cio' che
// il client poteva gia' indicare esplicitamente, senza esporre titoli, contenuti
// o azioni ulteriori (R-AGA-04/05/13/16).
//
// Regole:
// - un titolo o una parola nuda (`@composer`) non sono riferimenti: restano
//   testo normale e non scelgono mai un oggetto arbitrario;
// - un riferimento esplicito a progetto/task fuori ambito viene rifiutato
//   con `project_not_allowed` senza alcun dato dell'oggetto;
// - messaggi, strumenti e anteprime sono accessibili solo se appartengono a
//   una sessione di un lavoro dello stesso client;
// - gli allegati del bozzetto del composer non esistono per MCP;
// - senza permesso `read` nessun riferimento viene accettato: non diventa una
//   scorciatoia per leggere dati o verificare esistenza di oggetti.

import type { AgentPrincipal } from './protocol.ts';
import {
	findMalformedReferences,
	findReferences,
	parseCompositeLocator,
	parseSymbolLocator,
	type ReferenceKind,
	type ReferenceSpan
} from '#lib/agent/referenceSyntax.ts';

export interface AgentReferenceAccess {
	client: AgentPrincipal;
	/** Progetto del lavoro in cui entra il prompt (gia' verificato dal chiamante). */
	projectId: string;
	/** Vero se la sessione appartiene a un lavoro consegnato a questo client. */
	ownsSession(sessionId: string): boolean;
	/** Progetto del task, se il task esiste in un progetto aperto; altrimenti null. */
	taskProjectId(taskId: string): string | null;
}

export type AgentReferenceErrorCode =
	| 'forbidden'
	| 'project_not_allowed'
	| 'not_found'
	| 'invalid_request';

export interface AgentReferenceIssue {
	code: AgentReferenceErrorCode;
	message: string;
}

function isValidBranchName(name: string): boolean {
	if (!name || name.length > 255 || name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) {
		return false;
	}
	if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
	for (const ch of name) {
		if (/\s/.test(ch) || ch.charCodeAt(0) < 32 || '~^:?*[\\'.includes(ch)) return false;
	}
	return !name.split('/').some((segment) => segment.startsWith('.') || segment.endsWith('.lock'));
}

/** Percorso relativo al progetto del lavoro: niente assoluti, drive o risalite. */
function isProjectRelativeLocator(locator: string): boolean {
	if (!locator || locator.length > 1024) return false;
	if (locator.includes('\0') || locator.includes('\n') || locator.includes('\r')) return false;
	if (locator.startsWith('/') || locator.startsWith('\\') || /^[A-Za-z]:/.test(locator)) return false;
	if (locator.includes('://') || locator.endsWith('/') || locator.endsWith('\\')) return false;
	const segments = locator.split(/[\\/]/);
	return !segments.some((segment) => segment === '' || segment === '..');
}

function checkReference(span: ReferenceSpan, access: AgentReferenceAccess): AgentReferenceIssue | null {
	const kind: ReferenceKind = span.kind;
	switch (kind) {
		case 'project': {
			if (!access.client.allProjects && !access.client.projects.includes(span.locator)) {
				return {
					code: 'project_not_allowed',
					message: 'The referenced project is not allowed for this client'
				};
			}
			return null;
		}
		case 'task': {
			const projectId = access.taskProjectId(span.locator);
			if (!projectId) {
				return { code: 'not_found', message: 'The referenced task was not found' };
			}
			if (!access.client.allProjects && !access.client.projects.includes(projectId)) {
				return {
					code: 'project_not_allowed',
					message: 'The referenced task belongs to a project not allowed for this client'
				};
			}
			return null;
		}
		case 'message':
		case 'tool':
		case 'preview': {
			const composite = parseCompositeLocator(span.locator);
			if (!composite) {
				return { code: 'invalid_request', message: 'The reference locator is malformed' };
			}
			if (!access.ownsSession(composite.sessionId)) {
				return { code: 'not_found', message: 'The referenced item was not found' };
			}
			return null;
		}
		case 'attachment':
			return {
				code: 'invalid_request',
				message: 'Attachment references belong to the Studio composer, not to agent access'
			};
		case 'file':
		case 'folder':
			if (!isProjectRelativeLocator(span.locator)) {
				return { code: 'invalid_request', message: 'The reference path must stay inside the job project' };
			}
			return null;
		case 'symbol': {
			const symbol = parseSymbolLocator(span.locator);
			if (!symbol || !isProjectRelativeLocator(symbol.path)) {
				return { code: 'invalid_request', message: 'The reference symbol must stay inside the job project' };
			}
			return null;
		}
		case 'branch':
			if (!isValidBranchName(span.locator)) {
				return { code: 'invalid_request', message: 'The reference branch name is not valid' };
			}
			return null;
		case 'commit':
			if (!/^[0-9a-f]{7,64}$/i.test(span.locator)) {
				return { code: 'invalid_request', message: 'The reference commit must be a hexadecimal hash' };
			}
			return null;
		default: {
			const exhaustive: never = kind;
			return { code: 'invalid_request', message: `Unsupported reference kind: ${String(exhaustive)}` };
		}
	}
}

/**
 * Verifica i riferimenti contenuti nel prompt. Restituisce null se il prompt
 * e' accettabile; il testo non viene modificato (ordine e rientri restano
 * esattamente quelli scritti). Non esegue nessuna azione sugli oggetti citati.
 */
export function validateAgentReferences(
	prompt: string,
	access: AgentReferenceAccess
): AgentReferenceIssue | null {
	if (!prompt.includes('@ref:')) return null;

	const malformed = findMalformedReferences(prompt);
	if (malformed.length > 0) {
		return {
			code: 'invalid_request',
			message: 'Malformed reference: use @ref:<kind>:<locator> with an explicit locator'
		};
	}

	const references = findReferences(prompt);
	if (references.length === 0) return null;

	if (!access.client.scopes.includes('read')) {
		return {
			code: 'forbidden',
			message: "References need the 'read' permission"
		};
	}

	for (const span of references) {
		const issue = checkReference(span, access);
		if (issue) return issue;
	}
	return null;
}
