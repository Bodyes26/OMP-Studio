import type { AgentSession } from './session.svelte.ts';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';
import type { ProjectDraft } from './projectDrafts.svelte.ts';
import type { TaskMerge } from './taskHomeRequest.ts';
import type { ImageRef } from './userImages.ts';

export interface TaskSeed {
	text: string;
	attachments: ComposerAttachment[];
	imageRefs?: ImageRef[];
	model?: string;
	thinking?: string;
	research?: boolean;
	branch?: string;
	/** La bozza preparata e' stata modificata nella chat del task. */
	edited?: boolean;
	/** Unione dalla coda: non consuma il messaggio sospeso e al salvataggio
	 *  toglie dalla coda gli originali. */
	merge?: TaskMerge;
}

interface ComposerPort {
	suspend(): Promise<string | null>;
	parkedDraft(): ProjectDraft | undefined;
	shell(): HTMLElement | null;
	resume(): void;
	consume(): void;
	restore(draft: ProjectDraft): Promise<void>;
}

// La selezione e gli URL blob restano nel composer proprietario, mai in un altro progetto.
const ports = new WeakMap<AgentSession, ComposerPort>();
export function registerComposer(session: AgentSession, port: ComposerPort) {
	ports.set(session, port);
	return () => { if (ports.get(session) === port) ports.delete(session); };
}
export function composerFor(session?: AgentSession) {
	return session && ports.get(session);
}
export const taskHandoff = $state<{ session: AgentSession | null; prepare?: (session: AgentSession, seed: TaskSeed) => void }>({ session: null });
