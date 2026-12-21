import type { AgentSession } from './session.svelte.ts';
import type { ComposerAttachment } from './components/AttachmentThumb.svelte';
import type { ProjectDraft } from './projectDrafts.svelte.ts';

export interface TaskSeed {
	text: string;
	attachments: ComposerAttachment[];
	model?: string;
	thinking?: string;
	research?: boolean;
	branch?: string;
	/** La bozza preparata e' stata modificata nella chat del task. */
	edited?: boolean;
	/** Una preparazione dalla coda non consuma il messaggio sospeso.
	 *  `cleanup` e' la riga che chiede all'agente di eliminare gli originali. */
	merge?: { model: string; sources: { id: string; text: string }[]; cleanup: string };
}

interface ComposerPort {
	suspend(): Promise<string | null>;
	parkedDraft(): ProjectDraft | undefined;
	shell(): HTMLElement | null;
	resume(): void;
	consume(): void;
	returnToChat(seed: TaskSeed): void;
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
