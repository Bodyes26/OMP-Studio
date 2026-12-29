// Ganci di risposta alle richieste di attenzione.
//
// La card del progetto ospita la domanda ma non la risolve: le risposte
// viaggiano verso la finestra principale attraverso lo store, e i loro
// gestori vivono nella vista. Raccoglierli in un tipo solo evita quindici
// prop ripetute su due componenti (CompanionAskBody deriva da qui le sue con
// `Omit`), e li tiene tipizzati (un `Record` di callback avrebbe perso proprio
// cio' che serve a non sbagliare argomento).

import type { AttentionRequest } from '#lib/stores/companion.svelte.ts';
import type { AskFormDraft, AskFormSubmission } from '#lib/agent/askForm.ts';

/** Bozze e risposte aperte sono della corsia: due corsie dello stesso progetto non le condividono. */
export function askKey(projectId: string, laneId?: string | null): string {
	return `${projectId}\0${(laneId ?? 'main').toLowerCase()}`;
}

export interface CompanionAskHandlers {
	/** Risposta libera aperta al posto delle opzioni, per `askKey`. */
	customReplies: Record<string, boolean>;
	onCustomReplyToggle: (key: string, open: boolean) => void;
	onReplyDraftChange: (key: string, value: string) => void;
	onQuickReplySelect: (projectId: string, value: string, laneId?: string | null, requestId?: string | null, note?: string) => void | Promise<void>;
	onQuickReplyConfirm: (projectId: string, confirmed: boolean, laneId?: string | null, requestId?: string | null) => void | Promise<void>;
	onQuickReplyCancel: (projectId: string, laneId?: string | null, requestId?: string | null) => void | Promise<void>;
	onQuickReplyText: (projectId: string, laneId?: string | null, requestId?: string | null, note?: string) => void | Promise<void>;
	onResolveQuotaBlocked: (projectId: string, selector: string, laneId?: string | null) => void | Promise<void>;
	onDismissQuotaBlocked: (projectId: string, laneId?: string | null) => void | Promise<void>;
	/** «Al reset 14:05»: la sessione riprende con `/retry` al reset della quota. */
	onWaitQuotaReset: (projectId: string, laneId?: string | null) => void | Promise<void>;
	draftFor: (req: AttentionRequest) => string;
	wantsText: (pending: AttentionRequest['pendingUi']) => boolean;
	onFormSubmit?: (projectId: string, submission: AskFormSubmission, laneId?: string | null, requestId?: string | null) => Promise<boolean>;
	onFormDraft?: (requestId: string, draft: AskFormDraft) => void;
	getFormDraft?: (requestId: string) => AskFormDraft | undefined;
}
