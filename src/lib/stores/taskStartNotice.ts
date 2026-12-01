/**
 * Avviso per un task che non e' partito (T11-A1).
 *
 * `handleRunTask` restituisce `blocked` anche quando l'avvio arriva da un
 * evento (`studio-run-task`): chi ascolta deve dirlo, altrimenti il compito
 * resta in coda e l'utente non sa perche' non e' partito. Un avviso solo, con
 * il nome del task e il motivo, nella pila degli avvisi delle macchine.
 */

import { m } from '#lib/paraglide/messages.js';
import { machineAlertFeed } from './machineAlertFeed.svelte.ts';
import { taskLabel } from './taskTitle.ts';
import type { StudioTask } from './tasks.svelte.ts';

export function notifyTaskStartBlocked(
	task: Pick<StudioTask, 'prompt' | 'title' | 'titleHash'> | null | undefined,
	reason: string
): void {
	const name = (task ? taskLabel(task) : null) ?? m.queue_drawer_title_new_task();
	machineAlertFeed.announce(m.t11w2_task_start_blocked({ task: name, reason }), 'error');
}
