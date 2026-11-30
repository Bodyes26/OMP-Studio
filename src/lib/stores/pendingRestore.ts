import { invoke } from '#lib/backend/ipc.ts';
import { ask } from '@tauri-apps/plugin-dialog';
import { m } from '#lib/paraglide/messages.js';
import { studioLog } from '#lib/diagnostics/studioLog.ts';

/** Istantanea rimasta, con il worktree a cui appartiene (S11-G2). */
interface PendingSnapshotInfo {
	reference: string;
	commit: string;
	base: string;
	files: number;
	operation: string | null;
	branch: string | null;
	/** Worktree registrato: `null` per i riferimenti di un formato precedente. */
	worktree: string | null;
	legacy: boolean;
	currentWorktree: boolean;
}

/**
 * Esito di `git_recover_pending_restore` (src-tauri/src/github/restore.rs).
 *
 * `kept` sono gli stati bloccati in questo worktree, `elsewhere` quelli di un
 * altro worktree o di un formato precedente. Solo `applied` e le richieste
 * esplicite consumano un riferimento: un recupero automatico non tocca il
 * lavoro di un'altra cartella.
 */
interface PendingRestoreReport {
	applied: string[];
	kept: string[];
	elsewhere: string[];
	notice: string | null;
	pending: PendingSnapshotInfo[];
}

/**
 * Istantanee di modifiche locali rimaste da un'operazione git interrotta
 * (crash, chiusura a meta': RV-G4, S11-G2). Il backend le riapplica da solo nel
 * worktree giusto se la cartella e' pulita; le altre restano nel riferimento e
 * l'utente decide se ripristinarle, indicando il riferimento: un'altra cartella
 * del repository non le riceve mai per deduzione. Una volta per percorso e per
 * avvio della finestra.
 */
const checked = new Set<string>();

async function readReport(projectPath: string): Promise<PendingRestoreReport | null> {
	try {
		return await invoke<PendingRestoreReport>('git_recover_pending_restore', { projectPath });
	} catch (error) {
		studioLog.warn('git', `recupero istantanea non riuscito per ${projectPath}: ${String(error)}`);
		return null;
	}
}

export async function recoverPendingRestore(projectPath: string): Promise<void> {
	if (checked.has(projectPath)) return;
	checked.add(projectPath);
	let report = await readReport(projectPath);
	if (!report) return;
	logApplied(projectPath, report);

	// Un riferimento di un altro worktree (o di un formato precedente) si
	// ripristina solo su richiesta, nella cartella che gli appartiene. Una
	// richiesta rifiutata resta nel report: il ciclo non la ripropone in questa
	// passata e "Più tardi" chiude la domanda.
	const attempted = new Set<string>();
	for (;;) {
		const next: PendingSnapshotInfo | undefined = report.pending.find(
			(entry) => !attempted.has(entry.reference)
		);
		if (!next) return;
		attempted.add(next.reference);
		const destination: string = next.worktree ?? projectPath;
		const text = next.currentWorktree && report.notice
			? `${projectPath}\n\n${report.notice}`
			: `${destination}\n\n${m.pending_restore_elsewhere()}`;
		const retry = await ask(text, {
			title: m.pending_restore_title(),
			kind: 'warning',
			okLabel: m.pending_restore_retry(),
			cancelLabel: m.pending_restore_later()
		});
		if (!retry) return;
		try {
			report = await invoke<PendingRestoreReport>('git_recover_pending_restore', {
				projectPath,
				legacyReference: next.reference,
				destination
			});
		} catch (error) {
			studioLog.warn('git', `ripristino istantanea non riuscito per ${projectPath}: ${String(error)}`);
			continue;
		}
		logApplied(projectPath, report);
	}
}

function logApplied(projectPath: string, report: PendingRestoreReport): void {
	if (!report.applied.length) return;
	studioLog.info('git', `istantanea ripristinata in ${projectPath}: ${report.applied.join(', ')}`);
}
