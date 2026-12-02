import { invoke } from '#lib/backend/ipc.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { pathKey } from '#lib/utils/paths.ts';

/** Istantanea rimasta, con il worktree a cui appartiene (S11-G2). */
export interface PendingSnapshotInfo {
	reference: string;
	commit: string;
	base: string;
	files: number;
	/** Percorsi toccati, elencati nell'avviso della colonna Git. */
	paths: string[];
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

/** Argomenti del ripristino esplicito, come li riceve il backend. */
export interface RestoreRequest {
	projectPath: string;
	legacyReference: string;
	destination: string;
}

/** Le due chiamate del recupero, separabili per i test. */
export interface RestorePorts {
	read(projectPath: string): Promise<PendingRestoreReport | null>;
	recover(args: RestoreRequest): Promise<PendingRestoreReport>;
}

/** `error` tiene il testo di git: il riferimento non e' stato consumato. */
export type PendingRestoreStatus = 'idle' | 'restoring' | 'error';

/**
 * Stato dell'avviso per una cartella: una istantanea per volta (COM-006).
 * `collapsed` e' «Piu tardi»: l'avviso si riduce al punto ambra sulla scheda
 * Git e si riapre cliccandola. `index`/`total` dicono «1 di N».
 */
export interface PendingRestoreState {
	pending: PendingSnapshotInfo[];
	index: number;
	total: number;
	status: PendingRestoreStatus;
	error: string | null;
	collapsed: boolean;
	/** Testo del backend per i riferimenti bloccati in questa cartella. */
	notice: string | null;
}

async function readReport(projectPath: string): Promise<PendingRestoreReport | null> {
	try {
		return await invoke<PendingRestoreReport>('git_recover_pending_restore', { projectPath });
	} catch (error) {
		studioLog.warn('git', `recupero istantanea non riuscito per ${projectPath}: ${String(error)}`);
		return null;
	}
}

function recoverReport(args: RestoreRequest): Promise<PendingRestoreReport> {
	return invoke<PendingRestoreReport>('git_recover_pending_restore', {
		projectPath: args.projectPath,
		legacyReference: args.legacyReference,
		destination: args.destination
	});
}

const livePorts: RestorePorts = { read: readReport, recover: recoverReport };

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
 * ripiego sulla cartella attuale del progetto lo decide `restoreEntry` dopo
 * l'errore `missing-destination:`, perche' solo il backend sa se esiste.
 */
export function destinationFor(entry: PendingSnapshotInfo, projectPath: string): string {
	return entry.worktree ?? projectPath;
}

/**
 * Ripristina una sola istantanea nella cartella che le appartiene (G3). Un
 * riferimento di un altro worktree o di un formato precedente arriva qui solo
 * per richiesta esplicita; se la cartella registrata non esiste piu' si riprova
 * dove il progetto sta adesso. Ogni altro errore risale al chiamante, che lo
 * mostra nell'avviso senza consumare il riferimento.
 */
export async function restoreEntry(
	projectPath: string,
	entry: PendingSnapshotInfo,
	ports: Pick<RestorePorts, 'recover'>
): Promise<PendingRestoreReport> {
	let destination = destinationFor(entry, projectPath);
	for (;;) {
		try {
			return await ports.recover({
				projectPath,
				legacyReference: entry.reference,
				destination
			});
		} catch (error) {
			if (destination !== projectPath && isMissingDestination(error)) {
				destination = projectPath;
				continue;
			}
			throw error;
		}
	}
}

/**
 * Istantanee di modifiche locali rimaste da un'operazione git interrotta
 * (crash, chiusura a meta': RV-G4, S11-G2). Il backend le riapplica da solo nel
 * worktree giusto se la cartella e' pulita; le altre restano nel riferimento e
 * l'utente decide dall'avviso della colonna Git se ripristinarle, indicando il
 * riferimento: un'altra cartella del repository non le riceve mai per deduzione.
 * Una volta per percorso e per avvio della finestra.
 */
export class PendingRestoreStore {
	private states = $state<Record<string, PendingRestoreState>>({});
	private checked = new Set<string>();
	private ports: RestorePorts;

	constructor(ports: RestorePorts = livePorts) {
		this.ports = ports;
	}

	/** Stato dell'avviso per la cartella, `null` se non c'e' nulla da ripristinare. */
	forPath(projectPath: string): PendingRestoreState | null {
		const key = pathKey(projectPath);
		return key ? (this.states[key] ?? null) : null;
	}

	/** Vero quando «Piu tardi» ha ridotto l'avviso al punto sulla scheda Git. */
	isCollapsed(projectPath: string): boolean {
		return this.forPath(projectPath)?.collapsed === true;
	}

	/**
	 * Legge una volta per percorso le istantanee rimaste. Il recupero automatico
	 * del backend non chiede nulla: se restano riferimenti si accende l'avviso.
	 */
	async recover(projectPath: string): Promise<void> {
		const key = pathKey(projectPath);
		if (!key || this.checked.has(key)) return;
		this.checked.add(key);
		const report = await this.ports.read(projectPath);
		if (!report) return;
		logApplied(projectPath, report);
		this.applyReport(projectPath, report);
	}

	/** «Ripristina» (o «Riprova» dopo un errore): consuma la prima istantanea. */
	async restore(projectPath: string): Promise<void> {
		const key = pathKey(projectPath);
		const state = this.states[key];
		if (!state || state.status === 'restoring' || !state.pending.length) return;
		const entry = state.pending[0];
		state.status = 'restoring';
		state.error = null;
		try {
			const report = await restoreEntry(projectPath, entry, this.ports);
			logApplied(projectPath, report);
			const current = this.states[key];
			if (!current) return;
			if (!report.pending.length) {
				delete this.states[key];
				return;
			}
			this.states[key] = {
				...current,
				pending: report.pending,
				index: 1,
				total: report.pending.length,
				status: 'idle',
				error: null,
				collapsed: false,
				notice: report.notice
			};
		} catch (error) {
			const current = this.states[key];
			if (!current) return;
			current.status = 'error';
			current.error = restoreErrorText(error);
		}
	}

	/** «Piu tardi»: l'avviso si riduce al punto ambra sulla scheda Git. */
	later(projectPath: string): void {
		const state = this.forPath(projectPath);
		if (state) state.collapsed = true;
	}

	/** Clic sulla scheda Git: l'avviso torna al suo posto. */
	reopen(projectPath: string): void {
		const state = this.forPath(projectPath);
		if (state) state.collapsed = false;
	}

	private applyReport(projectPath: string, report: PendingRestoreReport): void {
		const key = pathKey(projectPath);
		if (!key) return;
		if (!report.pending.length) {
			delete this.states[key];
			return;
		}
		this.states[key] = {
			pending: report.pending,
			index: 1,
			total: report.pending.length,
			status: 'idle',
			error: null,
			collapsed: false,
			notice: report.notice
		};
	}
}

export const pendingRestore = new PendingRestoreStore();

/** Avvio del recupero per un worktree locale (chiamato da +page.svelte). */
export function recoverPendingRestore(projectPath: string): Promise<void> {
	return pendingRestore.recover(projectPath);
}

function logApplied(projectPath: string, report: PendingRestoreReport): void {
	if (!report.applied.length) return;
	studioLog.info('git', `istantanea ripristinata in ${projectPath}: ${report.applied.join(', ')}`);
}
