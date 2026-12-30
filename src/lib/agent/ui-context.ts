// Ganci che le card hanno verso il guscio: aprire un file nell'editor,
// aprire un'immagine nel visualizzatore, aprire il transcript di un
// subagent, passare alla scheda TERMINAL.
//
// Passati per contesto e non per prop: una card `edit` sta a tre livelli di
// profondita' dentro il transcript e infilare quattro callback in ogni
// componente intermedio sarebbe rumore che non aggiunge tipi.

import { getContext, hasContext, setContext } from 'svelte';
import type { SubagentTraceEvidence } from './subagentFailure';
import type { BrowserPath } from './tools/browserPath';

const KEY = Symbol('studio-agent-ui');
const BROWSER_TURN_KEY = Symbol('studio-browser-turn');
const ON_SCREEN_KEY = Symbol('studio-chat-on-screen');

/** Percorso nel browser da aprire; `path` e' una funzione perche' dal vivo cresce. */
export interface BrowserPathRequest {
	path: () => BrowserPath;
	stepId?: string;
}

export interface AgentUiHooks {
	/**
	 * Apre un percorso (relativo o assoluto) nell'editor Monaco. `mentionedBy`
	 * distingue i file nominati dall'utente da quelli dell'agente (USO-004).
	 */
	openFile(path: string, line?: number | null, mentionedBy?: 'user' | 'agent'): void;
	/**
	 * Apre il confronto con HEAD di un file (lo stesso del pannello Git).
	 * Facoltativo: dove manca, chi lo usa ripiega su `openFile`.
	 */
	openDiff?(path: string): void;
	openPreview?(filePath: string, origin?: string | null): void;
	openCommit?(hash: string): void;
	openSettings?(section?: string): void;
	/** Apre un'immagine base64 nel visualizzatore esistente. */
	openImage(data: string, mimeType: string): void;
	/** Byte di un file audio, video o 3D generato da omp; assente dove non si legge il disco. */
	readMedia?(path: string): Promise<ArrayBuffer>;
	/** Apre la vista grande del percorso nel browser (BRW-008). */
	openBrowserPath?(request: BrowserPathRequest): void;
	/** Apre il cassetto del transcript di un subagent. */
	openSubagent(subagentId: string): void;
	/** Ultimo passo e file di un subagente fermo; assente dove i transcript non si leggono. */
	readSubagentTrace?(subagentId: string, untilMs?: number): Promise<SubagentTraceEvidence | null>;
	/** Interrompe l'esecuzione di un subagent attivo. */
	cancelSubagent?(subagentId: string): void;
	/** Passa alla scheda TERMINAL di questo progetto. */
	switchToTerminal(): void;
	/** Apre un diagramma Mermaid sulla Whiteboard centrale di Studio. */
	openDiagram?(diagram: { title?: string; mermaid: string; origin?: string | null }): void;
	/**
	 * R-REM-37: apre il QR monouso per portare il punto della chat sul telefono
	 * già abbinato. Assente fuori da una chat o col controllo remoto spento.
	 */
	handoffToPhone?(entry: { id: number; kind: string; toolCallId?: string }): void;
	/** Vero solo quando il controllo remoto è acceso e abbinato. */
	canHandoffToPhone?(): boolean;
	/**
	 * Diramazioni dai messaggi del transcript. Opzionali: fuori dalla chat
	 * (cassetto dei subagenti, test) le voci di menu non compaiono.
	 */
	branch?: BranchHooks;
	/** Domande `ask` riprese (ASK-033). Assente dove non si puo' rispondere: niente pulsante. */
	ask?: {
		/** Il modulo di questa domanda e' aperto adesso. */
		isOpen(toolCallId: string): boolean;
		canReopen(toolCallId: string): boolean;
		reopen(toolCallId: string): void;
	};
}

export interface BranchHooks {
	/** Se una diramazione puo' partire adesso (agente fermo, niente domanda aperta). */
	canBranch(): boolean;
	/** Motivo del blocco, per il suggerimento della voce disabilitata. */
	blockedReason(): string | null;
	/** «Dirama da qui» (`fork`) o «Modifica e riprova» (`edit`) dal messaggio utente. */
	fromUserMessage(transcriptId: number, mode: 'fork' | 'edit'): void;
	/** «Dirama da qui» sotto una risposta: nuova sessione fino a fine turno. */
	afterTurn(turn: { userTranscriptId: number | null; assistantTs: number | null }): void;
}

/**
 * La chat dichiara se e' a schermo (PERF-020). Il guscio tiene montata una chat
 * per corsia: cronometri, lessicatura e rivelazione di quelle nascoste si
 * fermano e si riallineano al ritorno.
 */
export function setChatOnScreen(onScreen: () => boolean) {
	setContext(ON_SCREEN_KEY, onScreen);
}

/** Fuori da una chat (cassetti, anteprime) cio' che e' montato e' visibile. */
export function chatOnScreen(): () => boolean {
	return getContext<(() => boolean) | undefined>(ON_SCREEN_KEY) ?? (() => true);
}

/** Dentro una chat la barra «Cita / Copia» la monta `Chat`, una volta sola. */
export function hasChatQuoteSelection(): boolean {
	return hasContext(ON_SCREEN_KEY);
}

/** Il transcript dice ai renderer il percorso del turno di una chiamata. */
export function setBrowserTurnContext(turnPath: (toolCallId: string) => BrowserPath) {
	setContext(BROWSER_TURN_KEY, turnPath);
}

export function browserTurnContext(): ((toolCallId: string) => BrowserPath) | undefined {
	return getContext(BROWSER_TURN_KEY);
}

export function setAgentUiHooks(hooks: AgentUiHooks) {
	setContext(KEY, hooks);
}

/** Consente ai renderer condivisi di non offrire azioni native senza un host. */
export function hasAgentUiHooks(): boolean {
	return getContext<AgentUiHooks | undefined>(KEY) !== undefined;
}

/**
 * I ganci mancano solo se una card viene montata fuori dal transcript (nei
 * test, per esempio): in quel caso i clic non fanno niente invece di
 * lanciare.
 */
export function agentUiHooks(): AgentUiHooks {
	return (
		getContext<AgentUiHooks | undefined>(KEY) ?? {
			openFile: () => {},
			openImage: () => {},
			openSubagent: () => {},
			cancelSubagent: () => {},
			switchToTerminal: () => {},
			openDiagram: () => {}
		}
	);
}
