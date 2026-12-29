import { m } from '#lib/paraglide/messages.js';
import { scheduleStore } from '#lib/stores/schedule.svelte.ts';
import { createScheduleUndoRecord, sameSchedule, type ScheduleUndoRecord } from '#lib/agent/homeRow.ts';
import type { StudioTask } from '#lib/stores/tasks.svelte.ts';

export interface ScheduleFeedback {
	record: ScheduleUndoRecord;
	message: string;
}

/**
 * Record e messaggio del feedback dopo un cambio di programmazione; `null`
 * quando la programmazione non e' cambiata. Timer e stato restano al chiamante.
 */
export function scheduleFeedbackFor(
	task: StudioTask,
	previous: StudioTask['schedule'],
	applied: StudioTask['schedule']
): ScheduleFeedback | null {
	if (sameSchedule(previous, applied)) return null;
	const record = createScheduleUndoRecord(task, previous, applied);
	let message = m.home_row_schedule_removed();
	if (applied) {
		const appliedLabel = scheduleStore.labelFor({
			options: task.options,
			schedule: applied,
			resume: task.resume
		});
		message = appliedLabel
			? m.home_row_scheduled({ when: appliedLabel.text })
			: m.home_row_scheduled_generic();
	}
	return { record, message };
}
