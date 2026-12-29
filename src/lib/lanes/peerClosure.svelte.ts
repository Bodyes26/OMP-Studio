/**
 * Chiusura di un ramo unito sulle altre copie del progetto (RAM-039): il
 * secondo computer e GitHub. Si toglie solo cio' che e' gia' tutto dentro
 * l'unione; un computer spento viene servito quando torna in linea.
 */
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { gitApiFor } from '#lib/git/api.ts';
import { m } from '#lib/paraglide/messages.js';
import { laneStore } from '#lib/stores/lanes.svelte.ts';
import { provenance } from '#lib/stores/projectMachines.svelte.ts';
import { projectStore, type Project } from '#lib/stores/projects.svelte.ts';
import type { LaneId, ProjectId } from '#lib/types/lanes.ts';
import { noticeDeck, NOTICE_MS } from '#lib/ui/notices.svelte.ts';
import { closedBranches } from './closedBranches.svelte';
import { archiveRemoteLane } from './remoteLanes';
import { worktreeErrorCode } from './laneCleanup';

const STORAGE_KEY = 'omp-studio.peerClosures';

interface PendingClosure {
	/** Copia in cui il ramo e' stato unito: sa dire se un commit e' gia' dentro. */
	sourceProjectId: string;
	copyProjectId: string;
	machineName: string;
	branch: string;
	mergedTip: string;
	title: string;
}

type CopyOutcome = 'closed' | 'absent' | 'kept' | 'later';

class PeerClosures {
	private pending: PendingClosure[] = [];
	private running = false;

	init(): void {
		try {
			const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
			if (Array.isArray(stored)) this.pending = stored as PendingClosure[];
		} catch {
			this.pending = [];
		}
	}

	private save(): void {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(this.pending));
	}

	/** Chiude il ramo sulle altre copie e dice, a parole, com'e' andata. */
	async closeOnCopies(project: Project, branch: string, mergedTip: string, title: string): Promise<string[]> {
		const notes: string[] = [];
		for (const copy of provenance(project).copies) {
			if (copy.project.id === project.id) continue;
			const entry: PendingClosure = {
				sourceProjectId: project.id,
				copyProjectId: copy.project.id,
				machineName: copy.name,
				branch,
				mergedTip,
				title
			};
			const outcome = copy.online ? await this.closeCopy(entry) : 'later';
			if (outcome === 'closed') notes.push(m.union_peer_closed({ machine: copy.name }));
			else if (outcome === 'kept') notes.push(m.union_peer_kept({ machine: copy.name }));
			else if (outcome === 'later') {
				this.pending.push(entry);
				this.save();
				notes.push(m.union_peer_later({ machine: copy.name }));
			}
		}
		return notes;
	}

	/** Annullata l'unione, le chiusure non ancora fatte non servono piu'. */
	forget(projectId: string, branch: string): void {
		this.pending = this.pending.filter((entry) => entry.sourceProjectId !== projectId || entry.branch !== branch);
		this.save();
	}

	/** Un computer e' tornato in linea: si chiude cio' che lo aspettava. */
	async resume(): Promise<void> {
		if (this.running || this.pending.length === 0) return;
		this.running = true;
		try {
			for (const entry of [...this.pending]) {
				const outcome = await this.closeCopy(entry);
				if (outcome === 'later') continue;
				this.pending = this.pending.filter((candidate) => candidate !== entry);
				this.save();
				if (outcome === 'absent') continue;
				noticeDeck.show({
					tone: 'info',
					text: outcome === 'closed'
						? m.union_peer_closed_late({ branch: entry.branch, machine: entry.machineName })
						: m.union_peer_kept_late({ branch: entry.branch, machine: entry.machineName }),
					duration: NOTICE_MS.read
				});
			}
		} finally {
			this.running = false;
		}
	}

	private async closeCopy(entry: PendingClosure): Promise<CopyOutcome> {
		const source = projectStore.projects.find((project) => project.id === entry.sourceProjectId);
		const copy = projectStore.projects.find((project) => project.id === entry.copyProjectId);
		// Progetto chiuso su questo computer: non c'e' piu' nessuno a cui chiederlo.
		if (!source?.canonicalProjectPath || !copy?.canonicalProjectPath) return 'absent';
		const machine = (copy.machineId ?? LOCAL_MACHINE) as MachineId;
		if (machine !== LOCAL_MACHINE && !linkStore.machineFor(machine)?.online) return 'later';
		const lane = laneStore.lanesFor(copy.id as ProjectId).find(
			(candidate) => candidate.kind === 'git' && candidate.branch === entry.branch && candidate.status !== 'archived'
		);
		if (lane && linkStore.laneBusyRemotely(copy.id, lane.laneId)) return 'later';
		let info;
		try {
			info = (await gitApiFor(machine).overview(copy.canonicalProjectPath)).branches
				.find((branch) => branch.name === entry.branch);
		} catch {
			return 'later';
		}
		if (!info) return 'absent';
		if (info.isPrimary || info.isDefault) return 'kept';
		const contained = info.tip === entry.mergedTip || await invoke<boolean>(
			'worktree_commit_contained',
			{ args: { projectPath: source.canonicalProjectPath, commit: info.tip, container: entry.mergedTip } },
			{ machine: source.machineId }
		).catch(() => false);
		if (!contained) return 'kept';
		try {
			await closedBranches.close(copy, {
				branch: entry.branch, expectedTip: info.tip, title: entry.title, reason: 'integrated'
			});
		} catch (error) {
			const code = worktreeErrorCode(error);
			// Un file aperto o un processo ancora vivo passano; il lavoro no.
			return code === 'processes_active' || code === 'worktree_in_use' || code === null ? 'later' : 'kept';
		}
		if (lane) await this.archiveCopyLane(copy, lane.laneId as LaneId);
		return 'closed';
	}

	private async archiveCopyLane(copy: Project, laneId: LaneId): Promise<void> {
		try {
			if (projectStore.isRemote(copy)) {
				await archiveRemoteLane(copy, { op: 'archive', laneId, reason: 'integrated', stopProcesses: true });
			} else {
				await laneStore.archiveLane(copy.id as ProjectId, laneId, 'integrated', { stopProcesses: true });
			}
		} catch (error) {
			console.warn('Ramo chiuso ma scheda non ancora tolta sulla copia:', error);
		}
	}
}

export const peerClosures = new PeerClosures();
