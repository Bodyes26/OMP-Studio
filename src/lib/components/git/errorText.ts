/**
 * Testi degli errori Git per la colonna (RAM-009, RAM-016).
 *
 * Il backend serializza `{ code, message, detail }`: qui il codice diventa una
 * frase che dice cosa fare (autenticazione, rete, push rifiutato), mentre il
 * messaggio originale resta nel dettaglio espandibile. Nessun errore diventa
 * «[object Object]».
 */
import { m } from '#lib/paraglide/messages.js';
import { isGitOpError, type GitOpErrorCode } from '#lib/git/api.ts';
import type { PrimaryReason } from './primaryAction.ts';

export interface UiError {
	code: GitOpErrorCode | 'unknown';
	text: string;
	detail: string | null;
}

export function uiError(error: unknown): UiError {
	if (isGitOpError(error)) {
		const detail = error.detail?.trim() || error.message;
		const text = codeText(error.code, error.message);
		return { code: error.code, text, detail: detail && detail !== text ? detail : null };
	}
	const text = error instanceof Error ? error.message : String(error);
	return { code: 'unknown', text: text || m.gitcol_err_generic(), detail: null };
}

function codeText(code: GitOpErrorCode, message: string): string {
	if (code === 'auth') return m.gitcol_err_auth();
	if (code === 'network') return m.gitcol_err_network();
	if (code === 'timeout') return m.gitcol_err_timeout();
	if (code === 'rejected') return m.gitcol_err_rejected();
	if (code === 'conflict') return m.gitcol_err_conflict();
	if (code === 'diverged') return m.gitcol_err_diverged();
	if (code === 'no_upstream') return m.gitcol_reason_no_upstream();
	if (code === 'no_remote') return m.gitcol_reason_no_remote();
	if (code === 'dirty') return m.gitcol_reason_dirty();
	if (code === 'not_merged') return m.gitcol_err_not_merged();
	if (code === 'operation_in_progress') return m.gitcol_reason_operation();
	if (code === 'nothing_to_commit') return m.gitcol_commit_nothing();
	return message || m.gitcol_err_generic();
}

/** Motivo leggibile di un'azione primaria disabilitata. */
export function reasonText(reason: PrimaryReason): string {
	if (reason === 'running') return m.gitcol_reason_running();
	if (reason === 'not_git') return m.gitcol_reason_not_git();
	if (reason === 'detached') return m.gitcol_reason_detached();
	if (reason === 'unborn') return m.gitcol_reason_unborn();
	if (reason === 'operation') return m.gitcol_reason_operation();
	if (reason === 'no_remote') return m.gitcol_reason_no_remote();
	if (reason === 'no_upstream') return m.gitcol_reason_no_upstream();
	if (reason === 'no_base') return m.gitcol_reason_no_base();
	if (reason === 'on_base') return m.gitcol_reason_on_base();
	if (reason === 'draft') return m.gitcol_reason_draft();
	if (reason === 'conflicting') return m.gitcol_reason_conflicting();
	if (reason === 'checks_failing') return m.gitcol_reason_checks_failing();
	if (reason === 'checks_pending') return m.gitcol_reason_checks_pending();
	if (reason === 'checks_unknown') return m.gitcol_reason_checks_unknown();
	if (reason === 'review_changes') return m.gitcol_reason_review_changes();
	return m.gitcol_reason_primary();
}
