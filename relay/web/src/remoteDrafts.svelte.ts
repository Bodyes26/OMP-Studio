import type { AskFormDraft } from '#lib/agent/askForm.ts';
import { copyAskFormDraft } from '#lib/agent/askForm.ts';
import type { ComposerSegment } from '#lib/agent/composerDoc.ts';

interface RemoteDraftEntry {
	draft: AskFormDraft;
	dirty: boolean;
	updatedAt: number;
}

class RemoteDraftStore {
	private drafts = $state<Record<string, RemoteDraftEntry>>({});

	private makeKey(hostId: string, projectId: string, requestId: string): string {
		return `${hostId}:${projectId}:${requestId}`;
	}

	getDraft(hostId: string, projectId: string, requestId: string): AskFormDraft | undefined {
		const key = this.makeKey(hostId, projectId, requestId);
		const entry = this.drafts[key];
		return entry ? copyAskFormDraft(entry.draft) : undefined;
	}

	isDirty(hostId: string, projectId: string, requestId: string): boolean {
		const key = this.makeKey(hostId, projectId, requestId);
		return Boolean(this.drafts[key]?.dirty);
	}

	setDraft(hostId: string, projectId: string, requestId: string, draft: AskFormDraft, dirty = true): void {
		const key = this.makeKey(hostId, projectId, requestId);
		this.drafts[key] = {
			draft: copyAskFormDraft(draft),
			dirty,
			updatedAt: Date.now()
		};
	}

	deleteDraft(hostId: string, projectId: string, requestId: string): void {
		const key = this.makeKey(hostId, projectId, requestId);
		delete this.drafts[key];
	}

	deleteByRequestId(requestId: string): void {
		for (const key of Object.keys(this.drafts)) {
			if (key.endsWith(`:${requestId}`)) {
				delete this.drafts[key];
			}
		}
	}
}

export const remoteDraftStore = new RemoteDraftStore();

/**
 * Bozza del testo libero della chat. Vive in memoria per la sessione della PWA:
 * cambiando progetto o ramo il composer viene smontato, ma tornando indietro
 * l'utente ritrova quello che stava scrivendo. La chiave comprende la macchina
 * perche' due copie dello stesso progetto hanno corsie e sessioni distinte.
 */
class ComposerDraftStore {
	private drafts = new Map<string, ComposerSegment[]>();

	private makeKey(hostId: string, projectId: string, laneId: string | null): string {
		return `${hostId}\0${projectId}\0${laneId ?? 'main'}`;
	}

	getDraft(hostId: string, projectId: string, laneId: string | null): ComposerSegment[] | undefined {
		// I segmenti arrivano gia' nuovi da `getSegments()` e vengono solo letti
		// dal renderer: copiarli a ogni battuta sarebbe lavoro inutile.
		return this.drafts.get(this.makeKey(hostId, projectId, laneId));
	}

	setDraft(hostId: string, projectId: string, laneId: string | null, segments: ComposerSegment[]): void {
		const key = this.makeKey(hostId, projectId, laneId);
		const hasContent = segments.some((segment) => segment.t !== 'text' || segment.s.trim().length > 0);
		// Un editor svuotato dopo l'invio non lascia una bozza vuota da ripristinare.
		if (!hasContent) {
			this.drafts.delete(key);
			return;
		}
		this.drafts.set(key, segments);
	}

	deleteDraft(hostId: string, projectId: string, laneId: string | null): void {
		this.drafts.delete(this.makeKey(hostId, projectId, laneId));
	}
}

export const composerDraftStore = new ComposerDraftStore();
