// Agente a parte di Studio Design (SD-021): rende interattiva una tavola ferma
// mentre la chat dell'utente resta libera.
//
// Gira in un processo omp proprio che legge il progetto in sola lettura e
// scrive solo nell'archivio dei design: non e' una seconda esecuzione sul ramo
// (R-MI-94) e non prende il blocco del progetto. La tavola resta riservata con
// un lasciapassare che scade da solo se Studio si chiude.
import { OmpRpcClient } from '#lib/agent/client.ts';
import type { ProjectBackend } from '#lib/backend/projectScope.ts';
import { m } from '#lib/paraglide/messages.js';
import type { DesignRef } from './chatMessage.ts';

const RENEW_MS = 3 * 60_000;
const LIMIT_MS = 40 * 60_000;
const READY_MS = 90_000;

export interface DesignJob {
	token: string;
	projectPath: string;
	machine: string;
	designId: string;
	boardId: string;
	boardName: string;
	error: string | null;
	stop: () => void;
}

class DesignJobs {
	list = $state<DesignJob[]>([]);

	for(projectPath: string, machine: string, designId: string): DesignJob[] {
		return this.list.filter((job) => job.projectPath === projectPath && job.machine === machine && job.designId === designId);
	}

	dismiss(token: string) {
		this.list = this.list.filter((job) => job.token !== token);
	}

	/** Riserva la tavola e avvia l'agente. L'errore di avvio torna a chi ha premuto il pulsante. */
	async start(backend: ProjectBackend, projectPath: string, ref: DesignRef & { boardId: string; boardName: string }, note: string, onDone: () => void): Promise<void> {
		const { designId, boardId, boardName } = ref;
		const token = await backend.invoke<string>('design_claim', { projectPath, designId, boardId, renew: null });
		const client = new OmpRpcClient(backend.machine);
		const finished = Promise.withResolvers<void>();
		const ready = Promise.withResolvers<void>();
		// Un'uscita prima di essere pronto si racconta una volta sola, da chi attende.
		finished.promise.catch(() => {});
		ready.promise.catch(() => {});
		const fail = (message: string) => {
			ready.reject(new Error(message));
			finished.reject(new Error(message));
		};
		const stopListening = client.onEvent((event) => {
			const frame = event as { type: string; id?: string; method?: string; status?: string; error?: unknown; message?: unknown; stderr?: unknown };
			if (frame.type === 'ready') ready.resolve();
			else if (frame.type === 'session_settled') finished.resolve();
			else if (frame.type === 'prompt_result' && frame.status === 'error') fail(String(frame.error ?? m.design_job_failed()));
			else if (frame.type === 'studio_exit' || frame.type === 'studio_error') fail(String(frame.message ?? frame.stderr ?? '') || m.design_job_failed());
			// Nessuno puo' rispondere a questo agente: una domanda in attesa lo fermerebbe per sempre.
			else if (frame.type === 'extension_ui_request' && frame.id) void client.respondUi({ type: 'extension_ui_response', id: frame.id, cancelled: true }).catch(() => {});
		});
		const release = () => backend.invoke('design_release', { projectPath, token }).catch(() => {});
		const readyTimer = setTimeout(() => fail(m.design_job_failed()), READY_MS);
		try {
			const requests = await backend.invoke<string[]>('design_requests', { projectPath, designId }).catch(() => []);
			await client.open(projectPath, null, { laneId: `design-${token}`, readOnly: true, designClaim: token, allowedRoots: [projectPath] });
			await ready.promise;
			await client.send({ type: 'prompt', message: jobPrompt(ref, note, requests) });
		} catch (error) {
			stopListening();
			await client.close().catch(() => {});
			await release();
			throw error;
		} finally {
			clearTimeout(readyTimer);
		}

		let stopped = false;
		const job: DesignJob = {
			token,
			projectPath,
			machine: backend.machine,
			designId,
			boardId,
			boardName,
			error: null,
			stop: () => {
				stopped = true;
				finished.resolve();
			}
		};
		this.list = [...this.list, job];
		const renew = setInterval(() => void backend.invoke('design_claim', { projectPath, designId, boardId, renew: token }).catch(() => {}), RENEW_MS);
		const limit = setTimeout(() => fail(m.design_job_timeout()), LIMIT_MS);
		void finished.promise
			.then(
				() => null,
				(error: unknown) => (error instanceof Error ? error.message : String(error))
			)
			.then(async (error) => {
				clearInterval(renew);
				clearTimeout(limit);
				stopListening();
				if (stopped) await client.forceKill().catch(() => {});
				await client.close().catch(() => {});
				await release();
				if (error) this.list = this.list.map((entry) => (entry.token === token ? { ...entry, error } : entry));
				else this.dismiss(token);
				onDone();
			});
	}
}

function jobPrompt(ref: DesignRef & { boardId: string; boardName: string }, note: string, requests: readonly string[]): string {
	return [
		`Make the still board "${ref.boardName}" interactive in the design "${ref.designName}" (fileId "${ref.designId}", board id "${ref.boardId}", from version V${ref.version}).`,
		`The user asked for this from the board itself. ${note.trim() ? `What must work, in their words: "${note.trim()}"` : 'They gave no details: make every control the board shows behave as it would in the real app.'}`,
		'How:',
		'1. Call get_design_guide, then look at the board (get_screenshot, get_tree_summary) and at the sources of the real screen, if there is one.',
		`2. Publish it with publish_boards: fileId "${ref.designId}", one board with id "${ref.boardId}", name "${ref.boardName}", interactive true, same size. It replaces the still one: do not add copies and do not touch other boards.`,
		'3. Keep look, content and data identical: only behavior is added. Declare options if the board shows alternatives.',
		'4. Check the image and fix what differs. You can read the project but not change it, and nobody can answer questions: decide from the context.',
		'Write the version title in the language of the user\'s requests below.',
		...(requests.length ? ['', 'What the user asked for this design so far, oldest first (context, not new tasks):', ...requests.slice(-12).map((text, index) => `--- ${index + 1}\n${text}`)] : [])
	].join('\n');
}

export const designJobs = new DesignJobs();
