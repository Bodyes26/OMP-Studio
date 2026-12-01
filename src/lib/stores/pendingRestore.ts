import { invoke } from '#lib/backend/ipc.ts';
import { ask } from '@tauri-apps/plugin-dialog';
import { m } from '#lib/paraglide/messages.js';
import { studioLog } from '#lib/diagnostics/studioLog.ts';

/** Istantanea rimasta, con il worktree a cui appartiene (S11-G2). */
export interface PendingSnapshotInfo {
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
export interface PendingRestoreReport {
	applied: string[];
	kept: string[];
	elsewhere: string[];
	notice: string | null;
	pending: PendingSnapshotInfo[];
}

/**
 * Prefisso con cui il backend segnala una cartella di destinazione sparita
 * (`restore.rs`, `MISSING_DESTINATION`): il progetto e' stato spostato o la
 * corsia eliminata, quindi il lavoro si cerca nella cartella attuale.
 */
export const MISSING_DESTINATION = 'missing-destination:';

/** Le due chiamate del recupero esplicito, separabili per i test. */
export interface RestorePorts {
	ask(message: string, options: RestoreAskOptions): Promise<boolean>;
	recover(args: {
		projectPath: string;
		legacyReference: string;
		destination: string;
	}): Promise<PendingRestoreReport>;
}

interface RestoreAskOptions {
	title: string;
	kind: 'warning' | 'error';
	okLabel: string;
	cancelLabel: string;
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

/** Vero se l'errore dice che la cartella registrata dal backup non esiste piu'. */
export function isMissingDestination(error: unknown): boolean {
	const text = error instanceof Error ? error.message : String(error);
	return text.startsWith(MISSING_DESTINATION);
}

/** Testo dell'errore senza il prefisso di classificazione. */
export function restoreErrorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return text.startsWith(MISSING_DESTINATION) ? text.slice(MISSING_DESTINATION.length) : text;
}

/**
 * Cartella in cui ripristinare: quella registrata dal backup, se c'e'. Il
 * ripiego sulla cartella attuale del progetto lo decide `restorePending` dopo
 * l'errore `missing-destination:`, perche' solo il backend sa se esiste.
 */
export function destinationFor(entry: PendingSnapshotInfo, projectPath: string): string {
	return entry.worktree ?? projectPath;
}

/**
 * Consegna all'utente ogni istantanea rimasta, una alla volta. Un riferimento
 * di un altro worktree (o di un formato precedente) si ripristina solo su
 * richiesta, nella cartella che gli appartiene; un errore del ripristino si
 * mostra nel dialogo invece di finire solo nel log (G3).
 */
export async function restorePending(
	projectPath: string,
	initial: PendingRestoreReport,
	ports: RestorePorts
): Promise<PendingRestoreReport> {
	let report = initial;
	const attempted = new Set<string>();
	for (;;) {
		const next: PendingSnapshotInfo | undefined = report.pending.find(
			(entry) => !attempted.has(entry.reference)
		);
		if (!next) return report;
		attempted.add(next.reference);
		let destination = destinationFor(next, projectPath);
		const text = next.currentWorktree && report.notice
			? `${projectPath}\n\n${report.notice}`
			: `${destination}\n\n${m.pending_restore_elsewhere()}`;
		const retry = await ports.ask(text, {
			title: m.pending_restore_title(),
			kind: 'warning',
			okLabel: m.pending_restore_retry(),
			cancelLabel: m.pending_restore_later()
		});
		if (!retry) return report;
		for (;;) {
			try {
				report = await ports.recover({
					projectPath,
					legacyReference: next.reference,
					destination
				});
				break;
			} catch (error) {
				// La cartella registrata non esiste piu': il lavoro si cerca
				// dove il progetto sta adesso. Ogni altro errore si mostra, e il
				// riferimento resta al suo posto.
				if (destination !== projectPath && isMissingDestination(error)) {
					destination = projectPath;
					continue;
				}
				await ports.ask(`${m.t11w1_pending_restore_failed()}\n\n${restoreErrorText(error)}`, {
					title: m.pending_restore_title(),
					kind: 'error',
					okLabel: m.t11w1_pending_restore_close(),
					cancelLabel: m.pending_restore_later()
				});
				break;
			}
		}
	}
}

export async function recoverPendingRestore(projectPath: string): Promise<void> {
	if (checked.has(projectPath)) return;
	checked.add(projectPath);
	const report = await readReport(projectPath);
	if (!report) return;
	logApplied(projectPath, report);
	const final = await restorePending(projectPath, report, {
		ask: (message, options) => ask(message, options),
		recover: ({ projectPath: path, legacyReference, destination }) =>
			invoke<PendingRestoreReport>('git_recover_pending_restore', {
				projectPath: path,
				legacyReference,
				destination
			})
	});
	logApplied(projectPath, final);
}

function logApplied(projectPath: string, report: PendingRestoreReport): void {
	if (!report.applied.length) return;
	studioLog.info('git', `istantanea ripristinata in ${projectPath}: ${report.applied.join(', ')}`);
}
