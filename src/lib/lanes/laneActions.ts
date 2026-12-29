// Flussi condivisi delle corsie e ciclo di vita dei prototipi Laboratorio
// (contratto §7). Il vecchio menu «+ ▾» e' stato sostituito dalla barra dei
// rami e dal suo pannello (RAM-005); qui restano i flussi usati dal popover.

import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { laneOrchestrator } from './laneOrchestrator.svelte';
import { labApi, labApiFor } from '#lib/lab/api.ts';
import { trackUsage } from '#lib/usage/track.ts';
import type { LabIndexEntry } from '#lib/lab/types.ts';
import { reviewProjectProfile } from './laneProfile';
import { requestRemoteLane } from './remoteLanes';
import {
	laneId,
	MAIN_LANE_ID,
	workspacePath,
	type LaneId,
	type ProjectId
} from '#lib/types/lanes.ts';
import type { LaneRecord } from '#lib/stores/lanePersistence.ts';
import { getLocale } from '#lib/paraglide/runtime.js';
/**
 * Formatta un timestamp in data relativa breve ("adesso", "2m fa", "3h fa", "ieri", "25 set")
 * usando Intl.RelativeTimeFormat e la lingua corrente.
 */
export function formatRelativeDate(timestamp: number): string {
	const locale = getLocale();
	const now = Date.now();
	const diffMs = timestamp - now;
	const diffSec = Math.round(diffMs / 1000);
	const diffMin = Math.trunc(diffSec / 60);
	const diffHours = Math.trunc(diffMin / 60);
	const diffDays = Math.trunc(diffHours / 24);

	try {
		const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
		// `format(0, 'second')` con numeric auto e' "ora"/"now"; con 'minute'
		// diventerebbe "questo minuto", che nessuno scriverebbe.
		if (Math.abs(diffMin) < 1) {
			return rtf.format(0, 'second');
		}
		if (Math.abs(diffHours) < 1) {
			return rtf.format(diffMin, 'minute');
		}
		if (Math.abs(diffDays) < 1) {
			return rtf.format(diffHours, 'hour');
		}
		if (Math.abs(diffDays) < 7) {
			return rtf.format(diffDays, 'day');
		}
		const date = new Date(timestamp);
		return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date);
	} catch {
		return new Date(timestamp).toLocaleDateString(locale);
	}
}

/**
 * Flusso condiviso di creazione worktree per LaneStrip e ProjectPopover:
 * controlla il profilo tecnico, richiede il consenso una tantum se necessario,
 * altrimenti crea la nuova corsia tramite laneOrchestrator.
 */
export async function startCreateWorktreeFlow(
	project: Project,
	callbacks?: {
		onProfileReview?: (review: unknown) => void;
	}
): Promise<void> {
	try {
		const review = await reviewProjectProfile(project);
		if (review?.needsConsent) {
			callbacks?.onProfileReview?.(review);
			return;
		}
	} catch (err) {
		console.error('Analisi profilo fallita:', err);
	}
	await laneOrchestrator.createNewLane(project);
}

/**
 * Corsia di un prototipo Lab, creata o riaperta senza spostare la vista. Il
 * registro delle corsie e' della macchina che possiede il progetto: per una
 * copia remota la registra lei (R-MI-06).
 */
export async function labLaneFor(project: Project, entry: LabIndexEntry): Promise<LaneRecord> {
	if (projectStore.isRemote(project)) {
		return requestRemoteLane(project, { op: 'open_lab', prototypeId: entry.id }, false);
	}
	const ownerProjectId = project.id as ProjectId;
	const targetLaneId = laneId(`lab-${entry.id}`);
	if (entry.status === 'closed') {
		try {
			await labApiFor(project).updateIndex(project.canonicalProjectPath, entry.id, { status: 'active' });
		} catch (err) {
			console.warn('Riapertura stato prototipo nell\'indice fallita:', err);
		}
	}
	const existing = laneStore.lanesFor(ownerProjectId).find((l) => l.laneId === targetLaneId);
	if (existing) {
		if (existing.status === 'archived' || existing.status === 'closed') {
			await laneStore.updateLane(ownerProjectId, targetLaneId, {
				status: 'active',
				archiveReason: null,
				archivedAt: null,
				closedAt: null,
				title: entry.title
			});
		}
		return existing;
	}
	const record: LaneRecord = {
		projectId: ownerProjectId,
		laneId: targetLaneId,
		title: entry.title,
		workspacePath: workspacePath(entry.workspacePath),
		branch: null,
		baseCommit: null,
		headCommit: null,
		targetBranch: null,
		createdAt: Date.now(),
		status: 'active',
		origin: 'manual',
		agentState: 'idle',
		openFiles: [],
		activeFile: null,
		surface: 'gui',
		sessionId: null,
		recoveryState: 'registered',
		archiveReason: null,
		archivedAt: null,
		recoveredAt: null,
		kind: 'lab',
		labPrototypeId: entry.id,
		closedAt: null,
		titleLocked: false,
		agentSummary: null,
		agentSummaryAt: null
	};
	await laneStore.upsertLane(record);
	return record;
}

/**
 * Apre una voce di prototipo Lab:
 * - se ownerProjectId e' null, apre o attiva la tessera bozza libera;
 * - altrimenti crea o attiva la corsia Lab corrispondente nel progetto.
 */
export async function openLabEntry(
	ownerProjectId: string | null,
	entry: LabIndexEntry
): Promise<void> {
	trackUsage('lab_open');
	if (ownerProjectId === null) {
		// Bozza libera (contratto §7 e §10)
		projectStore.openDraft(entry);
		if (entry.status === 'closed') {
			try {
				await labApi.updateIndex(null, entry.id, { status: 'active' });
			} catch (err) {
				console.warn('Riapertura stato bozza fallita:', err);
			}
		}
		return;
	}

	const project = projectStore.projects.find((p) => p.id === ownerProjectId);
	if (!project) return;

	projectStore.setActive(ownerProjectId);
	const lane = await labLaneFor(project, entry);
	await laneOrchestrator.switchLane(ownerProjectId as ProjectId, lane.laneId);
}

/**
 * Sincronizza il titolo aggiornato per un prototipo Lab con il titolo della corsia
 * o il nome della tessera bozza (contratto §7).
 */
export function syncLabTitle(
	targetProjectId: string,
	targetLaneId: string,
	title: string,
	options?: { titleLocked?: boolean }
): void {
	const project = projectStore.projects.find((p) => p.id === targetProjectId);
	if (project?.labDraft || targetLaneId === MAIN_LANE_ID) {
		projectStore.updateProjectTitle(targetProjectId, title);
	}

	const patch: { title: string; titleLocked?: boolean } = { title };
	if (options?.titleLocked !== undefined) {
		patch.titleLocked = options.titleLocked;
	}

	void laneStore
		.updateLane(targetProjectId as ProjectId, targetLaneId as LaneId, patch)
		.catch(() => undefined);

	if (
		projectStore.activeProject?.id === targetProjectId &&
		projectStore.activeProject?.lane.laneId === targetLaneId
	) {
		projectStore.activeProject.lane.title = title;
		if (options?.titleLocked !== undefined) {
			projectStore.activeProject.lane.titleLocked = options.titleLocked;
		}
	}
}

/**
 * Associa una bozza libera all'indice di un progetto reale aperto (contratto §7):
 * sposta la voce nell'indice del progetto, chiude la tessera bozza e apre il prototipo
 * come corsia Lab del progetto target.
 */
export async function associateDraftToProject(
	draftProject: Project,
	targetProjectPath: string
): Promise<void> {
	if (!draftProject.labDraft?.prototypeId) return;
	const prototypeId = draftProject.labDraft.prototypeId;

	const targetProject = projectStore.projects.find(
		(p) => p.canonicalProjectPath === targetProjectPath
	);
	if (!targetProject) return;

	// L'indice in cui la bozza entra e' quello del progetto di destinazione:
	// se vive su un'altra macchina, il comando gira la' (S3-link-front-05).
	const updatedEntry = await labApiFor(targetProject).associate(prototypeId, targetProjectPath);
	projectStore.closeProject(draftProject.id);
	await openLabEntry(targetProject.id, updatedEntry);
	projectStore.setActive(targetProject.id);
}
