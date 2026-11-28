import { invoke } from '#lib/backend/ipc.ts';
import { ask } from '@tauri-apps/plugin-dialog';
import { m } from '#lib/paraglide/messages.js';
import { studioLog } from '#lib/diagnostics/studioLog.ts';

/** Esito di `git_recover_pending_restore` (src-tauri/src/github/restore.rs). */
interface PendingRestoreReport {
	applied: string[];
	kept: string[];
	notice: string | null;
}

/**
 * Istantanee di modifiche locali rimaste da una pull interrotta (crash,
 * chiusura a meta': RV-G4, decisione D3). Il backend le riapplica da solo se
 * la cartella e' pulita; altrimenti restano nel riferimento e l'utente decide
 * quando ripristinarle. Una volta per percorso e per avvio della finestra.
 */
const checked = new Set<string>();

export async function recoverPendingRestore(projectPath: string): Promise<void> {
	if (checked.has(projectPath)) return;
	checked.add(projectPath);
	let report: PendingRestoreReport;
	try {
		report = await invoke<PendingRestoreReport>('git_recover_pending_restore', { projectPath });
	} catch (error) {
		studioLog.warn('git', `recupero istantanea non riuscito per ${projectPath}: ${String(error)}`);
		return;
	}
	if (report.applied.length) {
		studioLog.info('git', `istantanea ripristinata in ${projectPath}: ${report.applied.join(', ')}`);
	}
	while (report.notice) {
		const retry = await ask(`${projectPath}\n\n${report.notice}`, {
			title: m.pending_restore_title(),
			kind: 'warning',
			okLabel: m.pending_restore_retry(),
			cancelLabel: m.pending_restore_later()
		});
		if (!retry) return;
		try {
			report = await invoke<PendingRestoreReport>('git_recover_pending_restore', { projectPath });
		} catch (error) {
			studioLog.warn('git', `ripristino istantanea non riuscito per ${projectPath}: ${String(error)}`);
			return;
		}
	}
}
