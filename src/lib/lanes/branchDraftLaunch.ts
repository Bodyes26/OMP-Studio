/**
 * Dalla scheda «nuovo ramo» al ramo vero (RAM-029, RAM-030).
 *
 * Il primo messaggio passa da `startBranchDraft`: nasce la cartella, la chat della bozza
 * si sposta li' e solo allora il messaggio parte. Se qualcosa non riesce la
 * bozza resta com'era e il testo torna nel composer. Il nome arriva dopo,
 * senza far aspettare l'agente.
 */
import { invoke } from '#lib/backend/ipc.ts';
import type { AgentSession } from '#lib/agent/session.svelte.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { m } from '#lib/paraglide/messages.js';
import { branchStore } from '#lib/stores/branches.svelte.ts';
import { gitDiffStore } from '#lib/stores/gitDiff.svelte.ts';
import type { LaneRecord } from '#lib/stores/lanePersistence.ts';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import { laneId, MAIN_LANE_ID, type LaneId, type ProjectId } from '#lib/types/lanes.ts';
import { branchDrafts, nextLaneNumber, type BranchDraft } from './branchDrafts.svelte';
import { branchNameFromPrompt, branchNameFromTitle, uniqueBranchName } from './branchName';
import { laneCreations } from './laneCreations.svelte';
import { worktreeErrorMessage } from './laneCleanup';
import { laneOrchestrator } from './laneOrchestrator.svelte';
import { applyProfileToLane, recordAllowlistDecision, reviewProjectProfile } from './laneProfile';

/** Senza Git, o senza nemmeno un commit, un ramo non ha da dove partire. */
export function projectNeedsGit(project: Project): boolean {
	const overview = branchStore.overviewFor(project);
	if (overview) return overview.unborn;
	// Finche' i rami non sono letti non si accusa un progetto che Git ce l'ha.
	if (!branchStore.entryFor(project)?.error) return false;
	return gitDiffStore.forPath(project.canonicalProjectPath ?? '').isRepo === false;
}

/** Il + della barra: apre la scheda, o riporta a quella gia' aperta. */
export async function openBranchDraft(project: Project): Promise<void> {
	if (!project.canonicalProjectPath) return;
	if (projectStore.isRemote(project)) {
		// Ramo, cartella e chat nascono sul computer che possiede il progetto:
		// una bozza qui non avrebbe un posto in cui far girare la chat.
		if (laneCreations.forProject(project.id).some((item) => item.kind === 'lane' && item.status === 'pending')) return;
		laneCreations.start({
			projectId: project.id,
			kind: 'lane',
			label: m.branch_draft_title(),
			run: async () => { await laneOrchestrator.createNewLane(project, { surface: 'gui' }); }
		});
		return;
	}
	const next = nextLaneNumber(laneStore.lanesFor(project.id as ProjectId), null);
	const draft = branchDrafts.open(project, laneId(`wt-${next}`), m.branch_draft_title());
	laneOrchestrator.getOrCreateAgentSession(project, draft.lane);
	await laneOrchestrator.switchLane(project.id as ProjectId, draft.lane.laneId);
}

/** La × della scheda: non e' nato niente, non resta niente. */
export async function discardBranchDraft(project: Project): Promise<void> {
	const draft = branchDrafts.forProject(project.id);
	if (!draft || draft.creating) return;
	const id = draft.lane.laneId;
	if (project.lane.laneId === id) await laneOrchestrator.switchLane(project.id as ProjectId, MAIN_LANE_ID);
	branchDrafts.remove(project.id);
	laneOrchestrator.forgetTerminalMeta(project.id, id);
	const session = sessionRegistry.getLaneSession(project.id, id);
	if (session) await sessionRegistry.disposeSession(session);
}

async function askForLocalFiles(project: Project, draft: BranchDraft): Promise<void> {
	const review = await reviewProjectProfile(project).catch((error) => {
		console.warn('Analisi del profilo di progetto fallita:', error);
		return null;
	});
	if (!review?.needsConsent) return;
	const files = review.pendingCandidates.map((candidate) => candidate.relativePath);
	const { promise, resolve } = Promise.withResolvers<boolean>();
	draft.consent = { files, answer: resolve };
	const copy = await promise;
	draft.consent = null;
	await recordAllowlistDecision(project, { accepted: copy ? files : [], reviewed: files }).catch((error) =>
		console.warn('Consenso sui file locali non registrato:', error));
}

/**
 * Fa nascere ramo e cartella della bozza. La corsia restituita puo' ricevere il
 * messaggio o il task (RAM-040); `null` = non e' nata, il motivo e' nella bozza.
 */
export async function startBranchDraft(projectId: string, targetLaneId: LaneId, message: string): Promise<LaneRecord | null> {
	const project = projectStore.projects.find((candidate) => candidate.id === projectId);
	const draft = branchDrafts.get(projectId, targetLaneId);
	const session = sessionRegistry.getLaneSession(projectId, targetLaneId) as AgentSession | undefined;
	// Un secondo invio mentre la cartella nasce non crea un altro ramo.
	if (!project || !draft || !session || draft.creating) return null;
	draft.creating = true;
	draft.error = null;
	try {
		await askForLocalFiles(project, draft);
		// Il modello scelto nella bozza vale anche per il processo del ramo.
		const modelOverride = session.draftModelSelector;
		const overview = branchStore.overviewFor(project);
		const base = draft.base;
		const lane = await laneStore.createNewLane(project, {
			laneId: targetLaneId,
			surface: 'gui',
			title: draft.lane.title,
			titleLocked: true,
			activate: false,
			baseCommit: base ? overview?.branches.find((branch) => branch.name === base)?.tip ?? null : null,
			beforeRegister: (record) => {
				// Stesso tick: chi disegna le chat non deve mai vedere la corsia
				// in una cartella e la sua sessione in un'altra.
				session.cwd = record.workspacePath as string;
				branchDrafts.remove(projectId);
				laneOrchestrator.forgetTerminalMeta(projectId, targetLaneId);
				if (project.lane.laneId === targetLaneId) projectStore.setProjectLane(projectId, record);
			}
		});
		void nameBranch(project, lane.laneId, lane.branch, base ?? lane.targetBranch ?? 'main', message, session);
		await applyProfileToLane(project, lane).catch((error) =>
			console.warn('File locali non copiati nel ramo nuovo:', error));
		await session.reopen(null, { restart: true, fresh: true, modelOverride });
		void branchStore.refresh(project, true);
		return lane;
	} catch (error) {
		const reason = worktreeErrorMessage(error, String(error));
		const open = branchDrafts.get(projectId, targetLaneId);
		if (open) open.error = reason;
		// La cartella c'e' ma la chat non riparte: il ramo resta e il testo torna.
		else session.pushNotice('error', reason, 'studio');
		return null;
	} finally {
		const open = branchDrafts.get(projectId, targetLaneId);
		if (open) open.creating = false;
	}
}

async function nameBranch(
	project: Project,
	targetLaneId: LaneId,
	provisional: string | null,
	base: string,
	message: string,
	session: AgentSession
): Promise<void> {
	if (!provisional) return;
	const taken = (branchStore.overviewFor(project)?.branches ?? []).map((branch) => branch.name);
	let title: string | null = null;
	try {
		title = await invoke<string | null>('generate_lane_name', {
			kind: 'git',
			prompt: message,
			existingNames: taken,
			projectPath: project.canonicalProjectPath
		});
	} catch (error) {
		console.warn('Nome del ramo dal modello non disponibile:', error);
	}
	const name = uniqueBranchName((title && branchNameFromTitle(title)) || branchNameFromPrompt(message), taken);
	const lane = laneStore.lanesFor(project.id as ProjectId).find((candidate) => candidate.laneId === targetLaneId);
	// Nel frattempo l'utente gli ha dato un nome, o il ramo non c'e' piu'.
	if (!lane || lane.branch !== provisional || lane.status === 'archived') return;
	try {
		await laneOrchestrator.renameBranch(project, provisional, name);
		await laneStore.updateLane(project.id as ProjectId, targetLaneId, { title: name });
		if (project.lane.laneId === targetLaneId) project.lane.title = name;
		await session.waitUntilReady();
		session.pushNotice('info', m.branch_draft_created({ branch: name, base }), 'studio');
	} catch (error) {
		console.warn('Ramo creato ma non rinominato:', error);
	}
}

branchDrafts.launcher = async (projectId, targetLaneId, message) =>
	(await startBranchDraft(projectId, targetLaneId, message)) !== null;
