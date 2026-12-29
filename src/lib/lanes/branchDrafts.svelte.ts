/**
 * Scheda «nuovo ramo» prima del primo messaggio (RAM-029).
 *
 * Una bozza ha gia' l'identita' della corsia che nascera' (stesso `laneId`,
 * quindi stessa chat), ma nessun ramo e nessuna cartella: la sua chat gira
 * nella cartella del progetto. Vive solo in memoria e non entra nel registro
 * delle corsie, cosi' coda, barra remota e riconciliazione non la vedono.
 */
import type { Project } from '#lib/stores/projects.svelte.ts';
import { MAIN_LANE_ID, type AgentLane, type LaneId } from '#lib/types/lanes.ts';

export interface BranchDraft {
	lane: AgentLane;
	/** Ramo da cui parte; `null` = il ramo della copia principale. */
	base: string | null;
	/** Primo messaggio inviato: la cartella sta nascendo. */
	creating: boolean;
	/** File locali da autorizzare prima di creare la cartella. */
	consent: BranchDraftConsent | null;
	/** Perche' la creazione non e' riuscita: il messaggio e' tornato nel composer. */
	error: string | null;
}

export interface BranchDraftConsent {
	files: string[];
	answer: (copy: boolean) => void;
}

class BranchDrafts {
	private items = $state<Record<string, BranchDraft>>({});
	/** Progetto per cui aprire «Tutti i rami» dal menu del composer. */
	panelRequest = $state<string | null>(null);

	/** Crea ramo e cartella; lo registra `branchDraftLaunch`, che dipende dalle sessioni. */
	launcher: ((projectId: string, laneId: LaneId, message: string) => Promise<boolean>) | null = null;

	/**
	 * Cio' che il primo messaggio deve attraversare prima di partire. Lo chiede
	 * la sessione stessa e non il composer: nessun percorso di invio puo' far
	 * lavorare una bozza nella cartella del progetto (RAM-029).
	 */
	gateFor(projectId: string, laneId: string | null): ((message: string) => Promise<boolean>) | null {
		const draft = this.get(projectId, laneId);
		if (!draft) return null;
		return async (message) => (await this.launcher?.(projectId, draft.lane.laneId, message)) ?? false;
	}

	forProject(projectId: string): BranchDraft | null {
		return this.items[projectId] ?? null;
	}

	get(projectId: string, laneId: string | null | undefined): BranchDraft | null {
		const draft = this.items[projectId];
		return draft && draft.lane.laneId === laneId ? draft : null;
	}

	/** Una sola bozza per progetto: il + riporta a quella gia' aperta. */
	open(project: Project, laneId: LaneId, title: string): BranchDraft {
		const existing = this.items[project.id];
		if (existing) return existing;
		this.items[project.id] = {
			lane: {
				projectId: project.lane.projectId,
				laneId,
				title,
				workspacePath: project.canonicalProjectPath as string as AgentLane['workspacePath'],
				branch: null,
				baseCommit: null,
				targetBranch: null,
				createdAt: Date.now(),
				status: 'active',
				origin: 'manual',
				agentState: 'idle',
				openFiles: [],
				activeFile: null,
				surface: 'gui',
				kind: 'git',
				labPrototypeId: null,
				// Il nome lo da' il lancio, non la prima richiesta della chat.
				titleLocked: true,
				draft: true
			},
			base: null,
			creating: false,
			consent: null,
			error: null
		};
		return this.items[project.id];
	}

	setBase(projectId: string, base: string | null): void {
		const draft = this.items[projectId];
		if (draft && !draft.creating) draft.base = base;
	}

	remove(projectId: string): void {
		const draft = this.items[projectId];
		if (!draft) return;
		draft.consent?.answer(false);
		delete this.items[projectId];
	}
}

export const branchDrafts = new BranchDrafts();

/** Prossimo `wt-N` libero, contando anche la bozza ancora senza cartella. */
export function nextLaneNumber(
	lanes: readonly { laneId: string; title: string }[],
	reserved: string | null
): number {
	let highest = 0;
	for (const lane of lanes) {
		const match = lane.title.match(/^Worktree\s+(\d+)$/i) ?? lane.laneId.match(/^wt-(\d+)$/i);
		const byId = lane.laneId.match(/^wt-(\d+)$/i);
		for (const found of [match, byId]) {
			if (found) highest = Math.max(highest, Number.parseInt(found[1], 10));
		}
	}
	const used = new Set<string>([...lanes.map((lane) => lane.laneId), ...(reserved ? [reserved] : [])]);
	let next = highest + 1;
	while (used.has(`wt-${next}`)) next += 1;
	return next;
}

export function isDraftLane(lane: { laneId: string; draft?: boolean } | null | undefined): boolean {
	return lane?.draft === true && lane.laneId !== MAIN_LANE_ID;
}
