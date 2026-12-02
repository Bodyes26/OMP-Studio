/**
 * Avviso per un task che non e' partito (T11-A1, MI-2, R-MI-76).
 *
 * `handleRunTask` restituisce `blocked` anche quando l'avvio arriva da un
 * evento (`studio-run-task`): chi ascolta deve dirlo, altrimenti il compito
 * resta in coda e l'utente non sa perche' non e' partito. Da MI-2 l'avviso
 * nasce dentro `handleRunTask`, quindi vale per ogni superficie (cassetto,
 * colonna Agente, editor del task, eventi remoti) e non solo per l'evento.
 * Un avviso solo, con il nome del task e il motivo, nella pila degli avvisi
 * delle macchine.
 */

import { m } from '#lib/paraglide/messages.js';
import { machineAlertFeed, type MachineNoticeTone } from './machineAlertFeed.svelte.ts';
import { taskLabel } from './taskTitle.ts';
import type { StudioTask } from './tasks.svelte.ts';

type TaskName = Pick<StudioTask, 'prompt' | 'title' | 'titleHash'> | null | undefined;

/**
 * L'esito di un avvio, nella sola parte che serve a parlarne. Strutturale di
 * proposito: `RunTaskOutcome` (~`remote/commands.ts`) deve restare importabile
 * senza trascinare qui il protocollo delle macchine.
 */
export type TaskStartOutcome =
	| { kind: 'started' }
	| { kind: 'blocked'; reason: string }
	| { kind: 'failed'; message: string }
	| { kind: 'needs_confirmation'; message?: string };

export interface TaskStartNotice {
	text: string;
	tone: MachineNoticeTone;
}

/**
 * Cosa dire per un esito di avvio (MI-2). `null` per un avvio riuscito: il
 * riscontro lo da' la superficie che ha cliccato (`ProjectQueueView`) o
 * `startTaskOnCopy`, che sa su quale macchina e' finito.
 *
 * Puro, cosi' le frasi dei tre casi si provano senza finestra.
 */
export function taskStartNotice(outcome: TaskStartOutcome, task: TaskName): TaskStartNotice | null {
	const name = (task ? taskLabel(task) : null) ?? m.queue_drawer_title_new_task();
	switch (outcome.kind) {
		case 'blocked':
			return { text: m.t11w2_task_start_blocked({ task: name, reason: outcome.reason }), tone: 'error' };
		case 'failed':
			return { text: m.t11w2_task_start_blocked({ task: name, reason: outcome.message }), tone: 'error' };
		case 'needs_confirmation':
			return {
				text: m.task_start_needs_confirmation({
					task: name,
					reason: outcome.message || m.l10n_lab_remote_confirm_required()
				}),
				tone: 'info'
			};
		default:
			return null;
	}
}

/** Pubblica l'avviso dell'esito, se c'e' qualcosa da dire (MI-2). */
export function notifyTaskStartOutcome(outcome: TaskStartOutcome, task: TaskName): void {
	const notice = taskStartNotice(outcome, task);
	if (notice) machineAlertFeed.announce(notice.text, notice.tone);
}

export function notifyTaskStartBlocked(task: TaskName, reason: string): void {
	notifyTaskStartOutcome({ kind: 'blocked', reason }, task);
}
