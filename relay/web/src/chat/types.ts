/**
 * Tipi del modello dati della chat PWA (allineati a Studio).
 */
import type {
	RemoteChatMessage,
	RemoteToolCategory,
} from '../../../src/protocol.ts';

export interface ToolGroupSummary {
	totalCalls: number;
	/** Righe del gruppo: chiamate piu' i passaggi di solo ragionamento. */
	activityCount: number;
	durationMs: number;
	counts: Partial<Record<RemoteToolCategory, number>>;
	totalAdd: number;
	totalDel: number;
	failedCount: number;
	failedReasons: string[];
	hasRunning: boolean;
}

/** Riga del gruppo di esecuzione: una chiamata a tool o un passaggio di ragionamento. */
export interface ToolGroupRow {
	id: string;
	kind: 'tool' | 'think';
	message: RemoteChatMessage;
	category: RemoteToolCategory;
	label: string;
	intent: string | null;
	detail: string | null;
	meta: string | null;
	errorReason: string | null;
	status: 'running' | 'ok' | 'error';
	diffStats: [number, number] | null;
	startedAt: number | null;
	endedAt: number | null;
	parallel: boolean;
}

export interface TurnDiffTotals {
	added: number;
	removed: number;
}

export interface TurnFooterData {
	assistantText: string;
	toolCallsCount: number;
	durationMs: number;
	model?: string;
	diff?: TurnDiffTotals;
}

export type DisplayItem =
	| { kind: 'user'; id: string; message: RemoteChatMessage }
	| { kind: 'assistant'; id: string; message: RemoteChatMessage }
	| {
			kind: 'tool-group';
			id: string;
			messages: RemoteChatMessage[];
			summary: ToolGroupSummary;
	  }
	| { kind: 'system'; id: string; message: RemoteChatMessage }
	| { kind: 'system-group'; id: string; messages: RemoteChatMessage[] }
	| { kind: 'ask'; id: string; message: RemoteChatMessage }
	| { kind: 'todo'; id: string; message: RemoteChatMessage }
	| { kind: 'task'; id: string; message: RemoteChatMessage }
	| { kind: 'corsia'; id: string; message: RemoteChatMessage }
	| { kind: 'preview'; id: string; message: RemoteChatMessage }
	| { kind: 'design'; id: string; message: RemoteChatMessage }
	| { kind: 'headsup'; id: string; message: RemoteChatMessage; text: string };
