/**
 * Un elenco solo con i progetti di tutte le macchine abbinate (R-REM-17…R-REM-23).
 *
 * Le regole sono pure perche' le usano pagina iniziale, espansione, coda,
 * storico, Nuovo lavoro e chat: devono dare la stessa risposta ovunque.
 * Ogni macchina pubblica la chiave della propria copia (`RemoteProject.identity`,
 * R-MI-12): due copie con la stessa chiave non nulla sono lo stesso progetto.
 * Senza chiave la copia resta un progetto a se', com'e' per gli host vecchi.
 */

import type {
	Feature,
	HostState,
	HostSummary,
	RemoteLane,
	RemoteProject,
	RemoteQuota,
	RemoteTask
} from '../../src/protocol.ts';
import {
	getLaneStatus,
	getProjectPriority,
	type ProjectStatus
} from './projectHelpers.ts';
import { chooseTaskStart, type StartCopy, type TaskStartReason } from '#lib/stores/autoDispatchGate.ts';

/** Una copia di un progetto su una macchina del relay. */
export interface ProjectCopy {
	hostId: string;
	hostName: string;
	/** Il relay ha la macchina collegata adesso. */
	online: boolean;
	/** Id della macchina nel collegamento fra computer (`HostState.linkMachineId`). */
	linkMachineId: string | null;
	/**
	 * Macchine collegate a questa (`HostState.linkPeerIds`). `null` quando
	 * l'host e' vecchio e non lo pubblica: la PWA non puo' sapere se le
	 * macchine si parlano, quindi non propone la scelta (RV-R6).
	 */
	linkPeerIds: string[] | null;
	project: RemoteProject;
}

/** Le copie dello stesso progetto su macchine diverse, una riga sola. */
export interface ProjectGroup {
	/** Chiave stabile: `identity` o la coppia host/progetto per le copie senza chiave. */
	key: string;
	identity: string | null;
	name: string;
	copies: ProjectCopy[];
	/** La copia che rappresenta la riga: prima quella in attesa, poi l'ultima usata. */
	primary: ProjectCopy;
	status: ProjectStatus;
	lastUsedAt: number | null;
	isShared: boolean;
	/** Almeno una copia e' raggiungibile adesso. */
	reachable: boolean;
}

/** Un ramo di una copia, con la macchina che lo possiede. */
export interface LaneEntry {
	copy: ProjectCopy;
	lane: RemoteLane;
	status: ProjectStatus;
}

/** Un lavoro della coda unica (R-REM-19). */
export interface TaskEntry {
	task: RemoteTask;
	/** La copia che ha pubblicato la voce piu' recente. */
	copy: ProjectCopy;
}

/** Una macchina proponibile per un lavoro nuovo (R-REM-20). */
export interface MachineOption {
	/** Id nel collegamento fra computer; per gli host vecchi e' l'hostId del relay. */
	id: string;
	name: string;
	online: boolean;
	lastUsedAt: number | null;
	/** La copia da usare quando si sceglie questa macchina. */
	copy: ProjectCopy;
}

function lastUsed(copy: ProjectCopy): number {
	const value = copy.project.lastUsedAt;
	return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Copie di tutti i progetti pubblicati, anche quelle di macchine spente (ultimo stato noto). */
function collectCopies(
	hosts: readonly HostSummary[],
	hostStates: Record<string, { state: HostState }>,
	target?: RemoteProject
): ProjectCopy[] {
	const copies: ProjectCopy[] = [];
	for (const host of hosts) {
		const snapshot = hostStates[host.id];
		if (!snapshot?.state?.projects) continue;
		const linkMachineId = snapshot.state.linkMachineId ?? null;
		const linkPeerIds = Array.isArray(snapshot.state.linkPeerIds)
			? snapshot.state.linkPeerIds
			: null;
		for (const project of snapshot.state.projects) {
			if (target && (target.identity ? project.identity !== target.identity : project !== target)) continue;
			copies.push({
				hostId: host.id,
				hostName: host.name,
				online: host.online,
				linkMachineId,
				linkPeerIds,
				project
			});
		}
	}
	return copies;
}

/**
 * Unisce le copie con la stessa `identity` non nulla (R-REM-17) e ordina i
 * gruppi come l'elenco di Studio (R-REM-02): prima le richieste, poi il
 * lavoro, poi i fermi; dentro un gruppo l'ordine di pubblicazione della
 * prima copia incontrata.
 */
export function groupProjects(
	hosts: readonly HostSummary[],
	hostStates: Record<string, { state: HostState }>
): ProjectGroup[] {
	const buckets = new Map<string, ProjectCopy[]>();

	for (const copy of collectCopies(hosts, hostStates)) {
		const identity = copy.project.identity ?? null;
		const key = identity ? `id:${identity}` : `h:${copy.hostId}:${copy.project.id}`;
		const bucket = buckets.get(key);
		if (bucket) {
			bucket.push(copy);
		} else {
			buckets.set(key, [copy]);
		}
	}

	const groups: ProjectGroup[] = [];
	for (const [key, copies] of buckets) groups.push(buildGroup(key, copies));
	return groups.sort((a, b) => getProjectPriorityOf(a.status) - getProjectPriorityOf(b.status));
}

function buildGroup(key: string, copies: ProjectCopy[]): ProjectGroup {
	copies.sort((a, b) => lastUsed(b) - lastUsed(a));
	const primary = pickOpenCopyOf(copies);
	const status = copies.reduce<ProjectStatus>((worst, copy) => {
		const current = getProjectStatusOf(copy);
		return getProjectPriorityOf(current) < getProjectPriorityOf(worst) ? current : worst;
	}, 'idle');
	return {
		key,
		identity: primary.project.identity ?? null,
		name: primary.project.name,
		copies,
		primary,
		status,
		lastUsedAt: primary.project.lastUsedAt ?? null,
		isShared: copies.length > 1,
		reachable: copies.some((copy) => copy.online)
	};
}

/**
 * Il gruppo che contiene una specifica copia: la si cerca per host e id
 * locale, perche' due macchine possono numerare i progetti in modo diverso.
 */
export function groupForProject(
	hosts: readonly HostSummary[],
	hostStates: Record<string, { state: HostState }>,
	hostId: string,
	projectId: string
): ProjectGroup | null {
	// Chat e pannello lavoro non devono ricostruire e ordinare l'intera home a ogni snapshot.
	const target = hostStates[hostId]?.state.projects.find((project) => project.id === projectId);
	if (!target || !hosts.some((host) => host.id === hostId)) return null;
	const copies = collectCopies(target.identity ? hosts : hosts.filter((host) => host.id === hostId), hostStates, target);
	return buildGroup(target.identity ? `id:${target.identity}` : `h:${hostId}:${projectId}`, copies);
}

/** Stato di una copia: richiesta, lavoro o ferma. */
export function getProjectStatusOf(copy: ProjectCopy): ProjectStatus {
	const own = getProjectPriority(copy.project);
	if (own === 0) return 'question';
	if (own === 1) return 'working';
	return 'idle';
}

function getProjectPriorityOf(status: ProjectStatus): number {
	if (status === 'question') return 0;
	if (status === 'working') return 1;
	return 2;
}

/**
 * La copia da aprire toccando la riga (R-REM-18): prima chi aspetta una
 * risposta, poi l'ultima usata. Una copia spenta non puo' aprire la chat, per
 * cui si preferisce una copia in attesa raggiungibile; se sono tutte spente
 * vale l'ordine puro, cosi' la riga resta quella del lavoro da riprendere.
 */
function pickOpenCopyOf(copies: readonly ProjectCopy[]): ProjectCopy {
	const ranked = copies;
	return (
		ranked.find((copy) => copy.online && getProjectStatusOf(copy) === 'question') ??
		ranked.find((copy) => copy.online) ??
		ranked.find((copy) => getProjectStatusOf(copy) === 'question') ??
		ranked[0]!
	);
}

/** La copia che la riga rappresenta (R-REM-18): prima chi aspetta, poi l'ultima usata. */
export function pickOpenCopy(group: ProjectGroup): ProjectCopy {
	return group.primary;
}

/** Rami di tutte le copie, ognuno con la macchina che lo possiede. */
export function mergedLanes(group: ProjectGroup): LaneEntry[] {
	const entries: LaneEntry[] = [];
	for (const copy of group.copies) {
		for (const lane of copy.project.lanes) {
			entries.push({ copy, lane, status: getLaneStatus(copy.project, lane) });
		}
	}
	return entries;
}

/** Copie con una richiesta in attesa: se una e' in linea, le spente non contano. */
function waitingCopies(group: ProjectGroup): ProjectCopy[] {
	const waiting = group.copies.filter((copy) => getProjectStatusOf(copy) === 'question');
	const reachable = waiting.filter((copy) => copy.online);
	return reachable.length > 0 ? reachable : waiting;
}

/**
 * Rami che aspettano una risposta su tutte le copie: contano insieme
 * (R-REM-18). Piu' di uno significa espansione, non apertura automatica.
 */
export function waitingLanes(group: ProjectGroup): LaneEntry[] {
	const entries: LaneEntry[] = [];
	for (const copy of waitingCopies(group)) {
		for (const lane of copy.project.lanes) {
			if (getLaneStatus(copy.project, lane) === 'question') entries.push({ copy, lane, status: 'question' });
		}
	}
	return entries;
}

export type GroupOpenTarget =
	| { action: 'chat'; hostId: string; projectId: string; laneId: string }
	| { action: 'expand' };

/**
 * Cosa fare al tocco della riga (R-REM-03 applicato all'insieme delle copie):
 * una sola richiesta apre la chat di quel ramo e di quella macchina; un solo
 * ramo con coda vuota apre la sua chat; altrimenti si espande.
 */
export function decideGroupOpenTarget(group: ProjectGroup): GroupOpenTarget {
	// Una copia spenta non ha una chat da aprire: al massimo si espande e si
	// legge il suo ultimo stato (R-REM-22).
	const waiting = waitingLanes(group).filter((entry) => entry.copy.online);
	if (waiting.length === 1) {
		const entry = waiting[0]!;
		return {
			action: 'chat',
			hostId: entry.copy.hostId,
			projectId: entry.copy.project.id,
			laneId: entry.lane.id
		};
	}

	// Due richieste su due copie si mostrano entrambe: aprire l'una
	// nasconderebbe l'altra (R-REM-18). La coda e' quella unica, gia' dedotta.
	const totalLanes = group.copies.reduce((sum, copy) => sum + copy.project.lanes.length, 0);
	if (totalLanes === 1 && mergedTasks(group).length === 0) {
		const copy = group.copies.find((candidate) => candidate.project.lanes.length === 1);
		if (copy?.online) {
			return {
				action: 'chat',
				hostId: copy.hostId,
				projectId: copy.project.id,
				laneId: copy.project.lanes[0]!.id
			};
		}
	}
	return { action: 'expand' };
}

/**
 * Coda unica (R-REM-19): ogni lavoro una volta sola, vince la voce con
 * `updatedAt` piu' recente. La copia che la pubblica dice anche dove andare
 * a modificarla.
 */
export function mergedTasks(group: ProjectGroup): TaskEntry[] {
	const byId = new Map<string, TaskEntry>();
	for (const copy of group.copies) {
		for (const task of copy.project.tasks ?? []) {
			const previous = byId.get(task.id)?.task;
			const stamp = task.updatedAt ?? 0;
			const priorStamp = previous?.updatedAt ?? 0;
			// Una replica in ritardo non deve riproporre «Avvia» per un lavoro gia' partito.
			if (!previous || stamp > priorStamp ||
				(stamp === priorStamp && previous.status === 'queued' && task.status !== 'queued')) {
				byId.set(task.id, { task, copy });
			}
		}
	}
	return Array.from(byId.values()).filter(({ task }) => task.status === 'queued');
}

/** La macchina del lavoro: `undefined` quando il lavoro segue l'auto-avvio. */
export function taskMachine(group: ProjectGroup, task: RemoteTask): MachineOption | undefined {
	if (!task.machineId) return undefined;
	return machineOptions(group).find((option) => option.id === task.machineId);
}

/**
 * Le macchine del gruppo si parlano davvero? (RV-R6)
 *
 * La PWA puo' proporre una macchina per un lavoro solo se ogni copia pubblica
 * `linkMachineId` e ognuna elenca le altre fra i propri peer: il lavoro
 * viaggia come `machineId` del collegamento fra computer, e Studio rifiuta un
 * id che non sia il proprio o un peer abbinato («machine unknown»). Due
 * macchine abbinate allo stesso relay ma non collegate fra loro restano quindi
 * senza scelta, e il lavoro va dove l'auto-avvio lo prende.
 *
 * Un host vecchio non pubblica `linkPeerIds`: vale come «non collegato», che
 * e' la risposta prudente (la stessa del rilascio precedente, che non offriva
 * la scelta a chi non aveva il campo).
 */
export function machinesAreLinked(group: ProjectGroup): boolean {
	if (group.copies.length < 2) return true;
	// Prima si raccolgono gli id: ogni copia deve pubblicarne uno e i peer.
	const linked: Array<{ id: string; peers: string[] }> = [];
	for (const copy of group.copies) {
		if (!copy.linkMachineId || !copy.linkPeerIds) return false;
		linked.push({ id: copy.linkMachineId, peers: copy.linkPeerIds });
	}
	for (const machine of linked) {
		for (const other of linked) {
			if (other.id === machine.id) continue;
			if (!machine.peers.includes(other.id)) return false;
		}
	}
	return true;
}

/**
 * Macchine su cui il progetto esiste, una voce per macchina (R-REM-20).
 * L'id e' quello del collegamento fra computer; gli host vecchi, che non lo
 * pubblicano, restano distinguibili per hostId del relay.
 */
export function machineOptions(group: ProjectGroup): MachineOption[] {
	const seen = new Map<string, MachineOption>();
	for (const copy of group.copies) {
		const id = copy.linkMachineId ?? copy.hostId;
		const existing = seen.get(id);
		if (!existing) {
			seen.set(id, {
				id,
				name: copy.hostName,
				online: copy.online,
				lastUsedAt: copy.project.lastUsedAt ?? null,
				copy
			});
			continue;
		}
		// Una macchina con piu' copie dello stesso progetto vale una volta sola.
		if (lastUsed(copy) > lastUsed(existing.copy)) {
			seen.set(id, {
				id,
				name: copy.hostName,
				online: copy.online || existing.online,
				lastUsedAt: copy.project.lastUsedAt ?? null,
				copy
			});
		} else if (copy.online) {
			existing.online = true;
		}
	}
	return [...seen.values()].sort(
		(a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name)
	);
}

/**
 * Macchina proposta per un lavoro nuovo (R-MI-13, F18): l'ultima usata,
 * preferendo una raggiungibile perche' una macchina spenta non puo' partire.
 */
export function proposedMachine(group: ProjectGroup): MachineOption | null {
	// RV-R6: senza collegamento fra le macchine non c'e' una scelta da
	// proporre; il lavoro segue l'auto-avvio, come chiede R-REM-19.
	if (!machinesAreLinked(group)) return null;
	const options = machineOptions(group);
	if (options.length === 0) return null;
	const ranked = [...options].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
	return ranked.find((option) => option.online) ?? ranked[0]!;
}

/** La copia di una macchina scelta, se quella macchina ha il progetto. */
export function copyForMachine(group: ProjectGroup, machineId: string | null): ProjectCopy | undefined {
	if (!machineId) return undefined;
	const option = machineOptions(group).find((candidate) => candidate.id === machineId);
	return option?.copy;
}

/**
 * Dove mandare «Avvia» (R-REM-19, S11-Q2): la decisione è la stessa del
 * desktop — macchina assegnata; se assente il titolare dell'auto-avvio;
 * altrimenti l'ultima usata. Una macchina assegnata ma spenta o sparita è uno
 * stato esplicito, non un via libera a partire altrove.
 *
 * `machineId` è l'assegnazione appena confermata dal foglio (R-REM-19): dopo
 * un cambio di macchina è quella, non la copia ancora in ritardo nello
 * snapshot.
 */
export type TaskRunTarget =
	| { kind: 'copy'; copy: ProjectCopy }
	| {
			kind: 'unavailable';
			machineId: string;
			name?: string;
			// Stesso tipo del desktop: un'unione scritta a mano restava indietro
			// quando `chooseTaskStart` imparava un motivo nuovo (`selected`, F11-P1).
			reason: TaskStartReason;
			unknown: boolean;
	  };

export function runTaskTarget(
	group: ProjectGroup,
	task: RemoteTask,
	machineId?: string | null
): TaskRunTarget {
	const options = machineOptions(group);
	const copies: StartCopy[] = options.map((option) => ({
		machineId: option.id,
		projectId: option.copy.project.id,
		name: option.name,
		online: option.online,
		autoDispatch: option.copy.project.autoDispatch === true,
		// La PWA non riceve l'istante dell'accensione (protocollo invariato):
		// a parità resta l'ordine stabile per macchina.
		enabledAt: null,
		lastUsed: option.lastUsedAt
	}));
	const assignment = machineId !== undefined ? machineId : task.machineId;
	const decision = chooseTaskStart(copies, assignment ?? null, null);
	if (!decision) {
		return { kind: 'unavailable', machineId: assignment ?? '', reason: 'assigned', unknown: true };
	}
	if (decision.kind === 'unavailable') {
		return {
			kind: 'unavailable',
			machineId: decision.machineId,
			name: decision.name,
			reason: decision.reason,
			unknown: decision.unknown
		};
	}
	const option = options.find((candidate) => candidate.id === decision.copy.machineId);
	if (!option) {
		return { kind: 'unavailable', machineId: decision.copy.machineId, reason: decision.reason, unknown: true };
	}
	return { kind: 'copy', copy: option.copy };
}

/**
 * La copia di «Avvia» quando la macchina è raggiungibile. Resta per i
 * chiamanti che vogliono solo la copia: la decisione esplicita è
 * `runTaskTarget`, che sa dire anche «spenta».
 */
export function runTaskCopy(group: ProjectGroup, task: RemoteTask, machineId?: string | null): ProjectCopy {
	const target = runTaskTarget(group, task, machineId);
	if (target.kind === 'copy') return target.copy;
	// Macchina non disponibile: si tiene la sua copia, cosi' il comando
	// fallisce in modo esplicito invece di partire su un'altra macchina.
	return (
		group.copies.find((copy) => (copy.linkMachineId ?? copy.hostId) === target.machineId) ??
		group.primary
	);
}

/**
 * Dove mandare modifica, spostamento o eliminazione (R-REM-19): una copia
 * raggiungibile, preferendo la macchina del lavoro; la replica della coda
 * porta la modifica alle altre. Solo se nessuna e' in linea si sceglie la
 * macchina del lavoro comunque, cosi' l'errore e' esplicito.
 */
export function editTaskCopy(group: ProjectGroup, task: RemoteTask, fallback?: ProjectCopy): ProjectCopy {
	const ranked = [...group.copies].sort((a, b) => lastUsed(b) - lastUsed(a));
	const machine = taskMachine(group, task);
	if (machine) {
		const online = group.copies.find(
			(copy) => copy.online && (copy.linkMachineId ?? copy.hostId) === machine.id
		);
		if (online) return online;
	}
	const reachable = ranked.find((copy) => copy.online);
	if (reachable) return reachable;
	if (machine) return machine.copy;
	return fallback ?? ranked[0]!;
}

/**
 * Copia su cui creare un lavoro per una macchina scelta (R-REM-20, R-REM-22).
 * Se la macchina scelta e' spenta ma un'altra copia e' raggiungibile, il
 * lavoro nasce li' con `machineId` della macchina spenta: la replica della
 * coda lo portera' a destinazione quando quella torna.
 */
export function createTaskCopy(group: ProjectGroup, machineId: string | null): ProjectCopy {
	const chosen = copyForMachine(group, machineId);
	if (chosen?.online) return chosen;
	if (chosen) {
		const reachable = [...group.copies]
			.sort((a, b) => lastUsed(b) - lastUsed(a))
			.find((copy) => copy.online);
		return reachable ?? chosen;
	}
	return pickOpenCopy(group);
}

export interface DeferredEntry {
	hostId: string;
	hostName: string;
	commandId: string;
	projectId: string;
	prompt: string;
	createdAt: number;
}

/**
 * Macchina usata per ultima fra tutte le copie note: e' la proposta di «+ Nuovo»
 * quando nessun progetto e' ancora scelto (R-REM-20). A parita' vince una
 * macchina in linea, cosi' il foglio non parte da una spenta.
 */
export function lastUsedHostId(
	hosts: readonly HostSummary[],
	hostStates: Record<string, { state: HostState }>
): string {
	let best: { id: string; at: number } | null = null;
	let bestOnline: { id: string; at: number } | null = null;
	for (const host of hosts) {
		for (const project of hostStates[host.id]?.state.projects ?? []) {
			const at = lastUsed({ hostId: host.id, hostName: host.name, online: host.online, linkMachineId: null, linkPeerIds: null, project });
			if (!best || at > best.at) best = { id: host.id, at };
			if (host.online && (!bestOnline || at > bestOnline.at)) bestOnline = { id: host.id, at };
		}
	}
	return (
		bestOnline?.id ??
		best?.id ??
		hosts.find((host) => host.online)?.id ??
		hosts[0]?.id ??
		''
	);
}

/** Lavori che aspettano il ritorno di una macchina spenta (R-REM-22). */
export function deferredEntries(hosts: readonly HostSummary[]): DeferredEntry[] {
	const out: DeferredEntry[] = [];
	for (const host of hosts) {
		for (const entry of host.deferred ?? []) {
			out.push({
				hostId: host.id,
				hostName: host.name,
				commandId: entry.commandId,
				projectId: entry.projectId,
				prompt: entry.prompt,
				createdAt: entry.createdAt
			});
		}
	}
	return out;
}

/** Lavori in attesa che riguardano un progetto (per id di una delle copie). */
export function deferredForGroup(group: ProjectGroup, hosts: readonly HostSummary[]): DeferredEntry[] {
	const projectIds = new Set(group.copies.map((copy) => copy.project.id));
	const hostIds = new Set(group.copies.map((copy) => copy.hostId));
	return deferredEntries(hosts).filter(
		(entry) => hostIds.has(entry.hostId) && projectIds.has(entry.projectId)
	);
}

export type MachineMark = 'use' | 'on' | 'off';

export interface GlyphSpec {
	kind: 'remote' | 'offline' | 'copies';
	copies?: MachineMark[];
}

/** Glifo della riga: una macchina, l'altra o tutte e due (R-MI-19). */
export function groupGlyph(group: ProjectGroup): GlyphSpec {
	if (group.copies.length <= 1) {
		const copy = group.copies[0];
		return { kind: copy && !copy.online ? 'offline' : 'remote' };
	}
	const primary = pickOpenCopy(group);
	const ordered = [...group.copies].sort((a, b) => lastUsed(b) - lastUsed(a));
	return {
		kind: 'copies',
		copies: ordered.map((copy) => {
			if (!copy.online) return 'off';
			return copy === primary ? 'use' : 'on';
		})
	};
}

/** Copie raggiungibili: storico e quote le interrogano una per una (R-REM-21, R-REM-23). */
export function reachableCopies(group: ProjectGroup): ProjectCopy[] {
	return group.copies.filter((copy) => copy.online);
}

/** Una macchina nel foglio delle quote (R-REM-23): provider e account suoi. */
export interface QuotaSection {
	hostId: string;
	hostName: string;
	online: boolean;
	features: Feature[];
	quota: RemoteQuota | null;
	projects: readonly RemoteProject[];
}

/** Le macchine di cui il foglio quote mostra una sezione, in ordine di elenco. */
export function quotaSections(
	hosts: readonly HostSummary[],
	hostStates: Record<string, { state: HostState }>
): QuotaSection[] {
	const sections: QuotaSection[] = [];
	for (const host of hosts) {
		const state = hostStates[host.id]?.state;
		if (!state) continue;
		sections.push({
			hostId: host.id,
			hostName: host.name,
			online: host.online,
			features: host.features,
			quota: state.quota,
			projects: state.projects
		});
	}
	return sections;
}
