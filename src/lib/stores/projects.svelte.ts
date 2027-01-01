import { untrack } from 'svelte';
import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import type { DesktopHostSnapshot, LaneStateSummary, OpenItemsLane } from '#lib/backend/host.ts';
import { m } from '#lib/paraglide/messages.js';
import type { Store } from '@tauri-apps/plugin-store';
import { loadSharedSettings } from './sharedSettings';
import {
	parseTabsSnapshot,
	serializeTabsSnapshot,
	TABS_SNAPSHOT_KEY,
	TABS_SNAPSHOT_MAX,
	type TabsSnapshot
} from './tabsSnapshot';
import { perfMark } from '#lib/perf.ts';
import { homeDir } from '@tauri-apps/api/path';
import { debounce } from 'lodash-es';
import { settingsStore, type TaskDefaults } from './settings.svelte';
import {
	canonicalProjectPath,
	createMainLane,
	MAIN_LANE_ID,
	projectId,
	type AgentLane,
	type AgentState,
	type AgentSurface,
	type CanonicalProjectPath,
	type ProjectId,
	workspacePath
} from '#lib/types/lanes.ts';
import { labApi } from '#lib/lab/api.ts';
import type { LabIndexEntry } from '#lib/lab/types.ts';
import { noteProjectSwitch, studioLog } from '#lib/diagnostics/studioLog.ts';
import { studioHasFocus } from '#lib/stage/bridge.ts';
import { trackUsage } from '#lib/usage/track.ts';
import { readPanelGeometries } from '#lib/panelGeometry.ts';
import type { LaneRecord } from './lanePersistence.ts';
import { logicalClock } from './logicalClock.ts';
import { identityCacheKey, type KnownCopyIdentity } from './projectIdentity.ts';

import { isWindows, isWindowsPath, normalizeProjectPath, joinProjectPath, pathKey } from '#lib/utils/paths.ts';
import {
	applyTabRename,
	applyTabTrash,
	buildProjectMetadata,
	createProjectMetadataMap,
	pruneProjectMetadata,
	reorderItemsList,
	resolveProjectTabInfo,
	type ProjectColorMode,
	type ProjectLayout,
	type StoredProjectMetadata
} from './projectTabHelpers';
export { normalizeProjectPath, joinProjectPath, pathKey, isWindows };
export type { ProjectColorMode, ProjectLayout, StoredProjectMetadata };

export type { AgentState } from '#lib/types/lanes.ts';

export interface Project {
	id: ProjectId;
	/** La copia che esegue il lavoro; assente per i progetti locali storici. */
	machineId?: string;
	hostProjectId?: string;
	name: string;
	label: string | null;
	canonicalProjectPath: CanonicalProjectPath | null;
	hue: number;
	colorMode: ProjectColorMode;
	lane: AgentLane;
	layout: ProjectLayout;
	lastOpened: number;
	/** Il primo task in coda parte da solo appena il terminale e' libero. */
	autoDispatch: boolean;
	/**
	 * Istante (di `logicalClock`) dell'ultimo cambio dell'interruttore. Fra le
	 * copie di un progetto condiviso decide chi tiene l'auto-avvio quando due
	 * risultano accese (F20) e scarta i riepiloghi dell'host piu' vecchi della
	 * scelta appena fatta qui.
	 */
	autoDispatchAt?: number;
	/** Default dei task di questo progetto: sovrascrivono taskDefaults globali. */
	taskDefaults: Partial<TaskDefaults> | null;
	/** Configurazione bozza libera del Laboratorio (contratto §7). */
	labDraft?: { prototypeId: string } | null;
	/** Ripresa automatica dell'ultima chat nelle corsie worktree (--continue). */
	worktreeResumeChat: boolean;
	/** Vero per cartelle di file esterni aperte senza progetto (EXT-002..010). */
	external: boolean;
	/**
	 * Ultima identità nota della copia (R-MI-45): persa fra i riavvii per le
	 * copie locali, arriva nello snapshot per quelle remote. Permette alla barra
	 * di unire le tessere dal primo disegno, prima dello stato git. Lo stato git
	 * la conferma o la corregge; qui non è mai una verità di sincronizzazione.
	 */
	identity?: KnownCopyIdentity | null;
}

interface StoredProject {
	id: string;
	name: string;
	label?: string | null;
	path?: string;
	canonicalProjectPath?: string | null;
	hue?: number;
	colorMode?: ProjectColorMode;
	lane?: { surface?: AgentSurface };
	layout?: Partial<ProjectLayout> & { rightSection?: AgentSurface };
	lastOpened?: number;
	autoDispatch?: boolean;
	autoDispatchAt?: number;
	taskDefaults?: Partial<TaskDefaults> | null;
	labDraft?: { prototypeId: string } | null;
	/** Ultima identità nota (R-MI-45): l'unione in barra non attende git. */
	identity?: KnownCopyIdentity | null;
	worktreeResumeChat?: boolean;
	external?: boolean;
	openFiles?: string[];
	activeFile?: string | null;
}

export const PRESET_HUES = [355, 25, 60, 135, 175, 220, 265, 305];

function getProjectHue(path: string): number {
	const key = pathKey(path);
	let hash = 0;
	for (let i = 0; i < key.length; i++) {
		hash = key.charCodeAt(i) + ((hash << 5) - hash);
	}
	return PRESET_HUES[Math.abs(hash) % PRESET_HUES.length];
}

/**
 * Identità nota di una copia, ripulita dai campi assenti. `null` quando non c'è
 * né un origin né un primo commit: una copia senza ancore non deve fingersi
 * riconosciuta (R-MI-45).
 */
function normalizeStoredIdentity(value: unknown): KnownCopyIdentity | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	const text = (field: unknown) => (typeof field === 'string' && field.trim() ? field.trim() : null);
	const repoSlug = text(record.repoSlug);
	const rootCommit = text(record.rootCommit);
	if (!repoSlug && !rootCommit) return null;
	return { repoSlug, rootCommit, branch: text(record.branch), headCommit: text(record.headCommit) };
}

// Istantanea delle schede per il primo fotogramma (PF-A1): formato e
// convalida in `tabsSnapshot.ts`, qui solo il disco del browser.
function readTabsSnapshot(): TabsSnapshot<Project> | null {
	try {
		return parseTabsSnapshot<Project>(localStorage.getItem(TABS_SNAPSHOT_KEY));
	} catch {
		return null;
	}
}

function writeTabsSnapshot(raw: string): void {
	try {
		localStorage.setItem(TABS_SNAPSHOT_KEY, raw);
	} catch {
		// Quota o modalita' privata: la barra si disegna appena arriva il disco.
	}
}

/**
 * Campi che la barra legge al primo fotogramma (PERF-020): i tab aperti
 * restano fuori, cosi' aprire o chiudere file non riscrive l'istantanea.
 */
function tabsSnapshotProject(project: Project): Project {
	const lane = project.lane;
	return {
		id: project.id,
		machineId: project.machineId,
		hostProjectId: project.hostProjectId,
		name: project.name,
		label: project.label,
		canonicalProjectPath: project.canonicalProjectPath,
		hue: project.hue,
		colorMode: project.colorMode,
		lane: {
			projectId: lane.projectId,
			laneId: lane.laneId,
			title: lane.title,
			workspacePath: lane.workspacePath,
			branch: lane.branch,
			baseCommit: lane.baseCommit,
			targetBranch: lane.targetBranch,
			createdAt: lane.createdAt,
			status: lane.status,
			origin: lane.origin,
			agentState: lane.agentState,
			openFiles: [],
			activeFile: null,
			surface: lane.surface,
			kind: lane.kind,
			labPrototypeId: lane.labPrototypeId,
			titleLocked: lane.titleLocked,
			adopted: lane.adopted
		},
		layout: project.layout,
		lastOpened: project.lastOpened,
		autoDispatch: project.autoDispatch,
		autoDispatchAt: project.autoDispatchAt,
		taskDefaults: project.taskDefaults,
		labDraft: project.labDraft,
		worktreeResumeChat: project.worktreeResumeChat,
		external: project.external,
		identity: project.identity
	};
}

/** Uguaglianza di dati JSON: un campo assente vale `undefined`. */
function sameData(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameData(item, b[index]));
	}
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	for (const key in left) if (!sameData(left[key], right[key])) return false;
	for (const key in right) if (!(key in left) && right[key] !== undefined) return false;
	return true;
}

/** Riusa le voci invariate; se lo sono tutte restituisce il record di prima. */
function keepEntries<T>(current: Record<string, T>, next: Record<string, T>): Record<string, T> {
	let unchanged = Object.keys(current).length === Object.keys(next).length;
	for (const key in next) {
		if (key in current && sameData(current[key], next[key])) next[key] = current[key];
		else unchanged = false;
	}
	return unchanged ? current : next;
}

class ProjectStore {
	projects = $state<Project[]>([]);
	activeId = $state<string | null>(null);
	// R-MI-91: la copia remota non esiste ancora al prossimo avvio.
	restoredCopy: { remoteId: string; localId: string } | null = null;
	projectRoot = $state<string>('');
	/** Vero quando i progetti persistiti sono stati letti dal disco: prima di
	 *  allora `projects` e' vuoto perche' non si sa ancora niente, non perche'
	 *  l'utente non abbia progetti. */
	ready = $state(false);
	loadError = $state<string | null>(null);
	private metadata = new Map<string, StoredProjectMetadata>();
	private store: Store | null = null;
	private initialized = false;
	private initPromise: Promise<void> | null = null;
	/**
	 * Schede dell'ultimo avvio, **solo per il disegno** della barra finche' il
	 * disco non ha risposto (PF-A1). Non entrano mai in `projects`: sessioni,
	 * fetch, code e salvataggi leggono solo l'elenco operativo.
	 */
	private snapshotProjects = $state.raw<Project[]>([]);
	private tabsFrame: number | null = null;
	private tabsPending: string | null = null;
	private tabsWritten: string | null = null;

	/** Cio' che la barra disegna: l'istantanea prima del disco, poi i progetti veri. */
	get tabsProjects(): Project[] {
		return this.ready ? this.projects : this.snapshotProjects;
	}
	/**
	 * Tessere remote nascoste da questa finestra (R-MI-20), per id proiettato
	 * `macchina::id dell'host`. Il progetto resta aperto dove gira: senza
	 * questo elenco il riepilogo successivo dell'host lo rimetterebbe in barra.
	 */
	hiddenRemote = $state<string[]>([]);
	/**
	 * Cartelle locali non piu' presenti sul disco (R-MI-100): chiavi di
	 * `pathKey`. La UI dei progetti mancanti offre il ricollegamento.
	 */
	missingPaths = $state<Record<string, true>>({});
	/**
	 * Tessere remote chiuse da qui e non ancora confermate dall'host (R-MI-88):
	 * spariscono subito dal disegno, senza toccare il progetto ne' il suo stato
	 * (a differenza di `hideRemote`); se il comando fallisce tornano subito.
	 */
	closingRemote = $state<string[]>([]);

	constructor() {
		// PF-A1: le schede dell'ultimo avvio servono **solo al disegno** del
		// primo fotogramma. `init()` le sostituisce sempre con quelle del disco,
		// anche quando il disco non ha proprio la chiave: i progetti operativi e
		// il progetto attivo nascono solo da li', altrimenti un `settings.json`
		// azzerato si ritroverebbe i progetti vecchi riscritti.
		const snapshot = typeof window === 'undefined' ? null : readTabsSnapshot();
		if (snapshot) this.snapshotProjects = snapshot.projects;
		void this.init();
		if (typeof window !== 'undefined') {
			window.addEventListener('beforeunload', () => {
				this.flushTabsSnapshot();
				void this.save.flush();
			});
			// Ogni cambio degli stessi campi aggiorna l'istantanea per il
			// prossimo avvio; la scrittura e' al massimo una per fotogramma.
			$effect.root(() => {
				$effect(() => {
					// Prima del disco `projects` e' vuoto per ignoranza, non per
					// scelta: scriverlo cancellerebbe l'istantanea buona.
					if (!this.ready) return;
					const serialized = serializeTabsSnapshot(
						this.activeId,
						this.projects.slice(0, TABS_SNAPSHOT_MAX).map(tabsSnapshotProject)
					);
					untrack(() => this.queueTabsSnapshot(serialized));
				});
				return () => {};
			});
		}
	}

	private queueTabsSnapshot(serialized: string): void {
		if (serialized === this.tabsWritten || serialized === this.tabsPending) return;
		this.tabsPending = serialized;
		if (this.tabsFrame !== null) return;
		const schedule = typeof requestAnimationFrame === 'function'
			? requestAnimationFrame
			: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16) as unknown as number;
		this.tabsFrame = schedule(() => {
			this.tabsFrame = null;
			this.flushTabsSnapshot();
		});
	}

	private flushTabsSnapshot(): void {
		if (this.tabsFrame !== null) {
			if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.tabsFrame);
			else clearTimeout(this.tabsFrame);
			this.tabsFrame = null;
		}
		const pending = this.tabsPending;
		this.tabsPending = null;
		if (pending === null || pending === this.tabsWritten) return;
		this.tabsWritten = pending;
		writeTabsSnapshot(pending);
	}

	/**
	 * Idempotente e memoizzata come `settingsStore.init()`: la chiamano il
	 * costruttore e chiunque debba decidere qualcosa in base ai progetti
	 * salvati (per esempio il contratto di setup all'avvio).
	 */
	init(): Promise<void> {
		if (typeof window === 'undefined') {
			this.ready = true;
			return Promise.resolve();
		}
		if (!this.initPromise) {
			this.initPromise = this.initStore().catch((err) => {
				const errorMsg = err instanceof Error ? err.message : String(err);
				console.error('Caricamento progetti fallito:', err);
				this.loadError = errorMsg;
				this.ready = true;
				if (typeof window !== 'undefined') {
					window.dispatchEvent(new CustomEvent('studio-projects-ready'));
				}
			});
		}
		return this.initPromise;
	}

	private async initStore() {
		// Erano otto IPC in fila, e fino all'ultima la finestra mostrava lo
		// stato «nessun progetto»: qui l'unico ordine obbligatorio e' avere lo
		// store aperto prima di leggerlo. L'ordinamento (`mru` o no) decide se
		// piu' sotto si riordina: va letto da disco, non dal default.
		const [, store] = await Promise.all([
			settingsStore.init(),
			loadSharedSettings()
		]);
		this.store = store;
		const [storedProjects, storedMetadata, storedActiveId, storedRoot, storedHidden, home] = await Promise.all([
			store.get<StoredProject[]>('projects'),
			store.get<StoredProjectMetadata[]>('projectMetadata'),
			store.get<string>('activeProjectId'),
			store.get<string>('projectRoot'),
			store.get<string[]>('hiddenRemoteProjects'),
			homeDir()
		]);
		this.hiddenRemote = Array.isArray(storedHidden) ? storedHidden.filter((id) => typeof id === 'string') : [];
		this.metadata = createProjectMetadataMap(storedMetadata);
		// `join` del plugin path e' un altro giro di IPC per concatenare
		// segmenti gia' noti: `joinProjectPath` fa lo stesso in memoria.
		const defaultRoot = isWindows
			? joinProjectPath(normalizeProjectPath(home), 'source\\repos')
			: joinProjectPath(normalizeProjectPath(home), 'dev');
		this.projectRoot = normalizeProjectPath(storedRoot || defaultRoot);

		if (!storedProjects) {
			// Chiave assente (impostazioni azzerate): la verita' e' «nessun
			// progetto». L'istantanea del primo fotogramma non deve sopravvivere.
			this.projects = [];
			this.activeId = null;
		} else {
			const seen = new Set<string>();
			this.projects = [];
			// Ottimizzazione boot: elenca l'indice delle bozze Lab una sola volta
			// fuori dal ciclo e verifica workspaceExists in parallelo (PERF-BOOT).
			const hasLabDrafts = storedProjects.some((p) => p.labDraft?.prototypeId);
			let drafts: LabIndexEntry[] = [];
			if (hasLabDrafts) {
				try {
					drafts = await labApi.listIndex(null);
				} catch {
					drafts = [];
				}
			}
			const validLabMap = new Map<string, LabIndexEntry>();
			if (hasLabDrafts && drafts.length > 0) {
				const labChecks = await Promise.all(
					storedProjects.map(async (p) => {
						const pid = p.labDraft?.prototypeId;
						if (!pid) return null;
						const found = drafts.find((d) => d.id === pid);
						if (found && found.workspacePath) {
							try {
								const exists = await labApi.workspaceExists(found.workspacePath);
								if (exists) return { prototypeId: pid, entry: found };
							} catch {
								return null;
							}
						}
						return null;
					})
				);
				for (const res of labChecks) {
					if (res) validLabMap.set(res.prototypeId, res.entry);
				}
			}

			for (const p of storedProjects) {
				if (p.labDraft?.prototypeId) {
					const prototypeId = p.labDraft.prototypeId;
					const validEntry = validLabMap.get(prototypeId);
					if (!validEntry) continue;
					const id = projectId(p.id || `draft-${prototypeId}`);
					const project: Project = {
						id,
						name: validEntry.title || p.name || m.l10n_state_lab_draft_name(),
						label: null,
						canonicalProjectPath: null,
						hue: typeof p.hue === 'number' ? p.hue : 0,
						colorMode: 'auto',
						lane: createMainLane(id, null, 'gui', {
							kind: 'lab',
							labPrototypeId: prototypeId,
							workspacePath: workspacePath(validEntry.workspacePath),
							title: validEntry.title || p.name || m.l10n_state_lab_draft_name()
						}),
						layout: {
							left: typeof p.layout?.left === 'number' ? p.layout.left : 260,
							center: typeof p.layout?.center === 'number' ? p.layout.center : 0.5,
							leftSection: 'files',
							editorOpen: false,
							panelGeometry: readPanelGeometries(p.layout?.panelGeometry)
						},
						lastOpened: typeof p.lastOpened === 'number' ? p.lastOpened : 0,
						autoDispatch: false,
						taskDefaults: null,
						labDraft: { prototypeId },
						worktreeResumeChat: true,
						external: false
					};
					this.projects.push(project);
					continue;
				}

				if (p.external) {
					const rawPath =
						typeof p.canonicalProjectPath === 'string' ? p.canonicalProjectPath : p.path;
					const normalizedPath = normalizeProjectPath(rawPath ?? '');
					if (!normalizedPath || seen.has(pathKey(normalizedPath))) continue;

					const storedOpenFiles = Array.isArray(p.openFiles) ? p.openFiles : [];
					const validFiles: string[] = [];

					if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && storedOpenFiles.length > 0) {
						// PF-Q7: le schede esterne di questo progetto si verificano in
						// un solo lotto. `external_route_many` riporta un esito per
						// percorso: un file cancellato o spostato non torna (a
						// differenza di `resolve_project_file`, che cerca un omonimo).
						let outcomes: { route: { rootIndex: number | null; rel: string } | null; error: string | null }[] = [];
						try {
							outcomes = await invoke('external_route_many', {
								paths: storedOpenFiles.map((candidate) => `${normalizedPath}/${candidate}`),
								roots: [normalizedPath]
							});
						} catch {
							outcomes = [];
						}
						for (const outcome of outcomes) {
							if (outcome?.route && outcome.route.rootIndex === 0) validFiles.push(outcome.route.rel);
						}
					} else {
						validFiles.push(...storedOpenFiles);
					}

					// EXT-010: elimina i progetti esterni rimasti senza tab
					if (validFiles.length === 0) continue;

					seen.add(pathKey(normalizedPath));
					const id = projectId(p.id);
					const canonicalPath = canonicalProjectPath(normalizedPath);
					const activeFile =
						p.activeFile && validFiles.includes(p.activeFile) ? p.activeFile : validFiles[0];

					const project: Project = {
						id,
						name: p.name || (normalizedPath.split(/[\\/]/).filter(Boolean).pop() || m.topbar_external_files()),
						label: null,
						canonicalProjectPath: canonicalPath,
						hue: typeof p.hue === 'number' ? p.hue : getProjectHue(normalizedPath),
						colorMode: 'auto',
						lane: createMainLane(id, canonicalPath, 'gui'),
						layout: {
							left: typeof p.layout?.left === 'number' ? p.layout.left : 260,
							center: typeof p.layout?.center === 'number' ? p.layout.center : 0.5,
							leftSection: 'files',
							editorOpen: true,
							panelGeometry: readPanelGeometries(p.layout?.panelGeometry)
						},
						lastOpened: typeof p.lastOpened === 'number' ? p.lastOpened : 0,
						autoDispatch: false,
						taskDefaults: null,
						worktreeResumeChat: false,
						external: true
					};
					project.lane.openFiles = validFiles;
					project.lane.activeFile = activeFile;
					this.projects.push(project);
					continue;
				}

				const rawPath =
					typeof p.canonicalProjectPath === 'string' ? p.canonicalProjectPath : p.path;
				const normalizedPath = normalizeProjectPath(rawPath ?? '');
				// I doppioni nati prima della normalizzazione (stessa cartella con
				// separatori o maiuscole diverse) vanno collassati sul primo.
				if (!normalizedPath || seen.has(pathKey(normalizedPath))) continue;
				seen.add(pathKey(normalizedPath));
				const id = projectId(p.id);
				const canonicalPath = canonicalProjectPath(normalizedPath);
				const surface =
					p.lane?.surface === 'gui' || p.layout?.rightSection === 'gui' ? 'gui' : 'terminal';
				const project: Project = {
					id,
					name: p.name,
					label: typeof p.label === 'string' && p.label.trim() ? p.label.trim() : null,
					canonicalProjectPath: canonicalPath,
					hue: typeof p.hue === 'number' ? p.hue : getProjectHue(normalizedPath),
					// Le versioni precedenti non salvavano l'origine. Se la tinta
					// coincide con quella deterministica, puo' seguire il tema.
					colorMode:
						p.colorMode === 'custom' ||
						(typeof p.hue === 'number' && p.hue !== getProjectHue(normalizedPath))
							? 'custom'
							: 'auto',
					lane: createMainLane(id, canonicalPath, surface),
					layout: {
						left: typeof p.layout?.left === 'number' ? p.layout.left : 260,
						center: typeof p.layout?.center === 'number' ? p.layout.center : 0.5,
						leftSection: p.layout?.leftSection === 'sessions' ? 'sessions' : 'files',
						editorOpen: p.layout?.editorOpen !== false,
						panelGeometry: readPanelGeometries(p.layout?.panelGeometry)
					},
					lastOpened: typeof p.lastOpened === 'number' ? p.lastOpened : 0,
					autoDispatch: p.autoDispatch === true,
					autoDispatchAt: typeof p.autoDispatchAt === 'number' ? p.autoDispatchAt : undefined,
					taskDefaults: p.taskDefaults && typeof p.taskDefaults === 'object' ? p.taskDefaults : null,
					worktreeResumeChat: p.worktreeResumeChat ?? true,
					external: false,
					// L'identità salvata unisce la tessera al primo disegno (R-MI-45).
					identity: normalizeStoredIdentity(p.identity)
				};
				this.projects.push(project);
				// Istanti emessi in sessioni precedenti, forse oltre l'orologio di
				// questa macchina: le prossime scelte devono superarli.
				logicalClock.observe(project.lastOpened);
				logicalClock.observe(project.autoDispatchAt);
				this.syncProjectMetadata(project);
			}
		}

		if (storedActiveId && this.projects.some(p => p.id === storedActiveId)) {
			this.activeId = storedActiveId;
		} else if (this.projects.length > 0) {
			this.activeId = this.projects[0].id;
		}

		this.initialized = true;
		this.ready = true;
		perfMark('boot', `projects ready ${this.projects.length}`);
		// I lavori di fondo dei progetti partono da qui, non dall'istantanea.
		if (typeof window !== 'undefined') {
			window.dispatchEvent(new CustomEvent('studio-projects-ready'));
		}
		void this.checkMissingProjects();
	}

	/** Vero se una copia locale di questo progetto ha la cartella mancante. */
	isProjectMissing(project: Pick<Project, 'machineId' | 'canonicalProjectPath' | 'external' | 'labDraft'>): boolean {
		if (project.external || project.labDraft || !project.canonicalProjectPath) return false;
		if (project.machineId && project.machineId !== LOCAL_MACHINE) return false;
		return this.missingPaths[pathKey(project.canonicalProjectPath)] === true;
	}

	/** Progetti locali da ricollegare: cartella non trovata su questa macchina. */
	get missingProjects(): Project[] {
		return this.projects.filter((project) => this.isProjectMissing(project));
	}

	/**
	 * Ricontrolla in sola lettura l'esistenza delle cartelle locali note
	 * (R-MI-100). Le copie remote non si toccano: la macchina assente resta
	 * fuori da ogni verifica.
	 */
	async checkMissingProjects(): Promise<void> {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
		const localPaths = this.localProjects
			.filter((project) => !project.external && !project.labDraft && project.canonicalProjectPath)
			.map((project) => project.canonicalProjectPath as string);
		if (localPaths.length === 0) {
			if (Object.keys(this.missingPaths).length > 0) this.missingPaths = {};
			return;
		}
		try {
			const checks = await invoke<{ path: string; exists: boolean; isDir: boolean }[]>('project_paths_check', {
				paths: localPaths
			});
			const next: Record<string, true> = {};
			for (const check of checks) {
				if (!check.exists || !check.isDir) next[pathKey(check.path)] = true;
			}
			this.missingPaths = next;
		} catch (error) {
			console.warn('Controllo cartelle dei progetti non riuscito:', error);
		}
	}

	/**
	 * Sposta la tessera locale su una nuova cartella senza crearne una nuova
	 * (R-MI-100). Restituisce il percorso precedente, per l'annullamento.
	 * Non tocca file, repository o copie remote.
	 */
	relinkProjectPath(id: string, nextPath: string): string {
		const project = this.projects.find((candidate) => candidate.id === id);
		if (!project) throw new Error('relink-project-missing');
		if (this.isRemote(project)) throw new Error('relink-remote-project');
		if (project.external || project.labDraft || !project.canonicalProjectPath) throw new Error('relink-not-git-project');
		const normalized = normalizeProjectPath(nextPath);
		if (!normalized) throw new Error('relink-invalid-path');
		const canonical = canonicalProjectPath(normalized);
		const previous = project.canonicalProjectPath;
		const previousKey = pathKey(previous);
		const nextKey = pathKey(canonical);
		if (previousKey === nextKey) return previous;
		const clash = this.projects.find((candidate) =>
			candidate.id !== id
			&& !this.isRemote(candidate)
			&& candidate.canonicalProjectPath
			&& pathKey(candidate.canonicalProjectPath) === nextKey
		);
		if (clash) throw new Error('relink-path-in-use');
		const missing = { ...this.missingPaths };
		delete missing[previousKey];
		delete missing[nextKey];
		this.missingPaths = missing;
		this.metadata.delete(previousKey);
		project.canonicalProjectPath = canonical;
		if (project.lane.workspacePath && pathKey(project.lane.workspacePath) === previousKey) {
			project.lane.workspacePath = workspacePath(canonical);
		}
		this.syncProjectMetadata(project);
		this.save();
		return previous;
	}
	private syncProjectMetadata(p: Project) {
		const meta = buildProjectMetadata({
			id: p.id,
			name: p.name,
			label: p.label,
			canonicalProjectPath: p.canonicalProjectPath,
			hue: p.hue,
			colorMode: p.colorMode,
			layout: $state.snapshot(p.layout),
			lastOpened: p.lastOpened,
			autoDispatch: p.autoDispatch,
			taskDefaults: p.taskDefaults ? $state.snapshot(p.taskDefaults) : null,
			worktreeResumeChat: p.worktreeResumeChat
		});
		if (!meta || !p.canonicalProjectPath) return;
		this.metadata.set(pathKey(p.canonicalProjectPath), meta);
	}

	getProjectMetadata(path: string): StoredProjectMetadata | undefined {
		const normalized = normalizeProjectPath(path);
		if (!normalized) return undefined;
		return this.metadata.get(pathKey(normalized));
	}

	/** Catalogo noto anche per le automazioni: chiudere una scheda non dimentica il progetto. */
	get registeredProjectMetadata(): StoredProjectMetadata[] {
		const known = new Map(this.metadata);
		for (const project of this.localProjects) {
			if (!project.canonicalProjectPath || project.external) continue;
			const metadata = buildProjectMetadata({
				id: project.id,
				name: project.name,
				label: project.label,
				canonicalProjectPath: project.canonicalProjectPath,
				hue: project.hue,
				colorMode: project.colorMode,
				lastOpened: project.lastOpened
			});
			if (metadata) known.set(pathKey(project.canonicalProjectPath), metadata);
		}
		return [...known.values()];
	}

	async flushSave(): Promise<void> {
		await this.save.flush();
	}

	private save = debounce(async () => {
		if (!this.initialized || !this.store) {
			if (this.loadError) {
				console.warn('Salvataggio progetti rifiutato: store in errore di caricamento preliminare.');
			}
			return;
		}
		for (const p of this.localProjects) {
			if (p.canonicalProjectPath && !p.external) {
				this.syncProjectMetadata(p);
			}
		}
		const toSave = this.localProjects
			.filter((p) => p.canonicalProjectPath !== null || p.labDraft != null)
			.map((p) => ({
				id: p.id,
				name: p.name,
				label: p.label,
				canonicalProjectPath: p.canonicalProjectPath,
				hue: p.hue,
				colorMode: p.colorMode,
				lane: { surface: p.lane.surface },
				layout: $state.snapshot(p.layout),
				lastOpened: p.lastOpened,
				autoDispatch: p.autoDispatch,
				autoDispatchAt: p.autoDispatchAt,
				taskDefaults: p.taskDefaults ? $state.snapshot(p.taskDefaults) : null,
				labDraft: p.labDraft ?? undefined,
				identity: p.identity ? $state.snapshot(p.identity) : undefined,
				worktreeResumeChat: p.worktreeResumeChat,
				external: p.external ? true : undefined,
				openFiles: p.external ? $state.snapshot(p.lane.openFiles) : undefined,
				activeFile: p.external ? p.lane.activeFile : undefined
			}));
		const metaToSave = pruneProjectMetadata(Array.from(this.metadata.values()));
		await this.store.set('projects', toSave);
		await this.store.set('projectMetadata', metaToSave);
		const active = this.projects.find((p) => p.id === this.activeId);
		const localId = active && !this.isRemote(active) ? active.id
			: active && this.restoredCopy?.remoteId === active.id ? this.restoredCopy.localId : null;
		await this.store.set('activeProjectId', localId);
		await this.store.set('projectRoot', this.projectRoot);
		await this.store.set('hiddenRemoteProjects', $state.snapshot(this.hiddenRemote));
		await this.store.save();
	}, 500);

	openProject(path: string) {
		const normalizedPath = normalizeProjectPath(path);
		if (!normalizedPath) return null;
		const key = pathKey(normalizedPath);
		// Solo le copie di questa macchina: un progetto remoto con lo stesso
		// percorso e' un'altra superficie e non va riusato ne' risvegliato.
		const existing = this.projects.find(
			(p) => !this.isRemote(p) && p.canonicalProjectPath && pathKey(p.canonicalProjectPath) === key
		);
		if (existing) {
			if (existing.external) {
				existing.external = false;
			}
			existing.lastOpened = logicalClock.now();
			this.syncProjectMetadata(existing);
			this.activeId = existing.id;
			this.save();
			return existing.id;
		}

		const meta = this.metadata.get(key);
		const defaultHue = getProjectHue(normalizedPath);
		const resolved = resolveProjectTabInfo(normalizedPath, meta, defaultHue);

		const id =
			resolved.id && !this.projects.some((p) => p.id === resolved.id)
				? projectId(resolved.id)
				: projectId(crypto.randomUUID());
		const canonicalPath = canonicalProjectPath(normalizedPath);

		const newProj: Project = {
			id,
			name: resolved.name,
			label: resolved.label,
			canonicalProjectPath: canonicalPath,
			hue: resolved.hue,
			colorMode: resolved.colorMode,
			lane: createMainLane(id, canonicalPath, settingsStore.general.defaultSurface),
			layout: resolved.layout,
			lastOpened: logicalClock.now(),
			autoDispatch: resolved.autoDispatch,
			taskDefaults: resolved.taskDefaults,
			worktreeResumeChat: resolved.worktreeResumeChat,
			external: false
		};
		// Nuovo progetto: in coda con l'ordine manuale, in testa solo se
		// l'utente ha scelto `mru` (il piu' recente resta il piu' visibile).
		if (settingsStore.projectBar.order === 'mru') {
			this.projects.unshift(newProj);
		} else {
			this.projects.push(newProj);
		}
		this.activeId = id;
		this.syncProjectMetadata(newProj);
		this.save();
		return id;
	}

	/**
	 * Apre una cartella di lavoro per file esterni (EXT-004, EXT-008). Crea un progetto con `external: true`
	 * senza i side effect di un progetto normale, o riusa quello esistente.
	 */
	openExternal(workdir: string): ProjectId | null {
		const normalizedPath = normalizeProjectPath(workdir);
		if (!normalizedPath) return null;
		const key = pathKey(normalizedPath);
		// Solo le copie di questa macchina: un progetto remoto con lo stesso
		// percorso e' un'altra superficie e non va riusato (EXT-003).
		const existing = this.projects.find(
			(p) => !this.isRemote(p) && p.canonicalProjectPath && pathKey(p.canonicalProjectPath) === key
		);
		if (existing) {
			existing.lastOpened = logicalClock.now();
			this.save();
			return existing.id;
		}

		const id = projectId(crypto.randomUUID());
		const canonicalPath = canonicalProjectPath(normalizedPath);
		const defaultName = normalizedPath.split(/[\\/]/).filter(Boolean).pop() || m.topbar_external_files();

		const newProj: Project = {
			id,
			name: defaultName,
			label: null,
			canonicalProjectPath: canonicalPath,
			hue: getProjectHue(normalizedPath),
			colorMode: 'auto',
			lane: createMainLane(id, canonicalPath, 'gui'),
			layout: {
				left: 260,
				center: 0.5,
				leftSection: 'files',
				editorOpen: true
			},
			lastOpened: logicalClock.now(),
			autoDispatch: false,
			taskDefaults: null,
			worktreeResumeChat: false,
			external: true
		};

		this.projects.push(newProj);
		this.save();
		return id;
	}

	/**
	 * Promuove un progetto esterno a progetto ordinario di Studio (EXT-005).
	 * Passa `external` a false, sincronizza i metadati e salva.
	 */
	promoteExternal(id: string) {
		const p = this.projects.find((item) => item.id === id);
		if (!p || !p.external) return;
		p.external = false;
		this.syncProjectMetadata(p);
		this.activeId = p.id;
		this.save();
	}

	/** Cambia la cartella in cui cercare i progetti e la persiste. Usata dal
	 *  primo avvio guidato e dalle impostazioni. */
	setProjectRoot(path: string) {
		const canonical = normalizeProjectPath(path);
		if (!canonical) return;
		this.projectRoot = canonical;
		this.save();
	}

	openScratchpad() {
		const id = projectId(crypto.randomUUID());
		const scratchpadProj: Project = {
			id,
			name: 'Scratchpad',
			label: null,
			canonicalProjectPath: null,
			hue: 0,
			colorMode: 'auto',
			lane: createMainLane(id, null, settingsStore.general.defaultSurface),
			layout: {
				left: 260,
				center: 0.5,
				leftSection: 'files',
				editorOpen: false
			},
			lastOpened: logicalClock.now(),
			autoDispatch: false,
			taskDefaults: null,
			worktreeResumeChat: true,
			external: false
		};
		if (settingsStore.projectBar.order === 'mru') {
			this.projects.unshift(scratchpadProj);
		} else {
			this.projects.push(scratchpadProj);
		}
		this.activeId = id;
		this.save();
		return id;
	}

	openDraft(entry: LabIndexEntry): ProjectId {
		const existing = this.projects.find((p) => p.labDraft?.prototypeId === entry.id);
		if (existing) {
			this.activeId = existing.id;
			return existing.id;
		}
		const id = projectId(`draft-${entry.id}`);
		const draftProj: Project = {
			id,
			name: entry.title,
			label: null,
			canonicalProjectPath: null,
			hue: 0,
			colorMode: 'auto',
			lane: createMainLane(id, null, 'gui', {
				kind: 'lab',
				labPrototypeId: entry.id,
				workspacePath: workspacePath(entry.workspacePath),
				title: entry.title
			}),
			layout: {
				left: 260,
				center: 0.5,
				leftSection: 'files',
				editorOpen: false
			},
			lastOpened: logicalClock.now(),
			autoDispatch: false,
			taskDefaults: null,
			labDraft: { prototypeId: entry.id },
			worktreeResumeChat: true,
			external: false
		};
		if (settingsStore.projectBar.order === 'mru') {
			this.projects.unshift(draftProj);
		} else {
			this.projects.push(draftProj);
		}
		this.activeId = id;
		this.save();
		return id;
	}
	/**
	 * Chiudere una scheda deve chiudere anche il processo omp che le sta
	 * dietro: lo store non conosce le sessioni, quindi lo annuncia e chi le
	 * possiede (`routes/+page.svelte`) le dispone.
	 */
	closeProject(id: string) {
		const idx = this.projects.findIndex(p => p.id === id);
		if (idx === -1) return;
		const p = this.projects[idx];
		if (p.labDraft?.prototypeId) {
			void labApi.updateIndex(null, p.labDraft.prototypeId, { status: 'closed' }).catch((err) => {
				console.warn('Aggiornamento stato bozza chiusa fallito:', err);
			});
		}
		// Una copia remota non e' un progetto di questa macchina: il catalogo
		// locale non deve impararne il percorso solo perche' l'utente l'ha chiusa.
		if (p.canonicalProjectPath && !this.isRemote(p)) {
			this.syncProjectMetadata(p);
		}
		// Le radici viaggiano con l'annuncio: la pagina rilascia le cache
		// dell'editor e decide sui file non salvati (EditorShell-08).
		const closeMachine = p.machineId ?? LOCAL_MACHINE;
		const closePaths = [p.canonicalProjectPath, p.lane.workspacePath].filter((path) => path !== null);
		this.projects.splice(idx, 1);
		// Il runtime del Laboratorio vive con le corsie del progetto (PF-Q4):
		// chiuso il progetto, si fermano watcher e compilazioni.
		void import('#lib/lab/runtime.svelte.ts')
			.then(({ disposeLabRuntimesForProject }) => disposeLabRuntimesForProject(id))
			.catch(() => undefined);
		if (this.activeId === id) {
			this.activeId = this.projects.length > 0 ? this.projects[this.projects.length - 1].id : null;
		}
		this.save();
		if (typeof window !== 'undefined') {
			window.dispatchEvent(
				new CustomEvent('studio-project-closed', { detail: { projectId: id, machineId: closeMachine, paths: closePaths } })
			);
		}
	}

	setActive(id: string) {
		const idx = this.projects.findIndex(p => p.id === id);
		if (idx === -1) return;
		const p = this.projects[idx];
		if (this.activeId !== id) {
			const from = this.projects.find((x) => x.id === this.activeId)?.name ?? '-';
			noteProjectSwitch(from, p.name);
			trackUsage('project_switch', { projectPath: p.external ? null : p.canonicalProjectPath });
			studioLog.info('project', `attivo: ${from} -> ${p.name} agente=${p.lane.agentState} corsia=${p.lane.laneId}`);
		}
		p.lastOpened = logicalClock.now();
		// La chat conferma la lettura dal transcript visibile, non dal cambio scheda.
		if (p.lane.surface === 'terminal' && p.lane.agentState === 'finished') {
			p.lane.agentState = 'idle';
		}
		this.activeId = id;
		this.save();
	}

	/**
	 * La copia diventa quella in uso senza cambiare il progetto mostrato
	 * (R-MI-23): dal pannello di una tessera non attiva si sceglie dove
	 * partiranno le prossime chat, non si salta su quel progetto.
	 */
	markUsed(id: string) {
		const p = this.projects.find((x) => x.id === id);
		if (!p) return;
		p.lastOpened = logicalClock.now();
		this.save();
	}

	/**
	 * Toglie una tessera remota solo da questa finestra (R-MI-20): il
	 * progetto resta aperto sulla macchina che lo esegue e torna dal
	 * selettore con `showRemote`.
	 */
	hideRemote(id: string) {
		const p = this.projects.find((x) => x.id === id);
		if (!p || !this.isRemote(p)) return;
		if (!this.hiddenRemote.includes(id)) this.hiddenRemote = [...this.hiddenRemote, id];
		this.closeProject(id);
	}

	/** Rimette in barra una tessera nascosta; arriva con il riepilogo dell'host. */
	showRemote(id: string) {
		this.hiddenRemote = this.hiddenRemote.filter((hidden) => hidden !== id);
		this.save();
	}

	isHiddenRemote(id: string): boolean {
		return this.hiddenRemote.includes(id);
	}

	/** Chiusura remota partita: la tessera si nasconde finche' l'host risponde. */
	beginRemoteClose(id: string): void {
		if (!this.closingRemote.includes(id)) this.closingRemote = [...this.closingRemote, id];
	}

	/** Chiusura remota fallita: la tessera torna al suo posto. */
	endRemoteClose(id: string): void {
		if (this.closingRemote.includes(id)) this.closingRemote = this.closingRemote.filter((closing) => closing !== id);
	}
	/**
	 * Con ordinamento 'mru' ("Attività recente"), sposta il progetto in prima
	 * posizione a sinistra quando un agente inizia a lavorare o viene aggiunto.
	 */
	bringProjectToFront(id: string) {
		if (settingsStore.projectBar.order !== 'mru') return;
		const idx = this.projects.findIndex(p => p.id === id);
		if (idx > 0) {
			const [proj] = this.projects.splice(idx, 1);
			this.projects.unshift(proj);
			this.save();
		}
	}


	/** Riordino manuale: le copie `ids` vanno prima o dopo quelle di un altro progetto. */
	moveProjects(ids: readonly string[], targetIds: readonly string[], position: 'before' | 'after') {
		this.projects = reorderItemsList(this.projects, ids, targetIds, position);
		this.save();
	}

	setAutoDispatch(id: string, value: boolean) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		p.autoDispatch = value;
		p.autoDispatchAt = logicalClock.now();
		this.save();
	}

	/**
	 * Scelta fatta qui sull'auto-avvio di una copia remota, prima che l'host
	 * la confermi: l'istante tiene la vista ferma sulla scelta finche' non
	 * arriva un riepilogo almeno altrettanto recente (M8).
	 */
	markRemoteAutoDispatch(id: string, value: boolean): void {
		const p = this.projects.find((item) => item.id === id);
		if (!p || !this.isRemote(p)) return;
		p.autoDispatch = value;
		p.autoDispatchAt = logicalClock.now();
	}

	setWorktreeResumeChat(projectId: string, value: boolean) {
		const p = this.projects.find((item) => item.id === projectId);
		if (!p) return;
		p.worktreeResumeChat = value;
		this.save();
	}
	/** `patch` null azzera l'override; altrimenti si fonde col precedente e,
	 *  se il risultato e' vuoto, si torna a `null` (nessun override e' lo
	 *  stato canonico, non un oggetto vuoto perpetuo). */
	setTaskDefaults(id: string, patch: Partial<TaskDefaults> | null) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		if (patch === null) {
			p.taskDefaults = null;
		} else {
			const merged = { ...(p.taskDefaults ?? {}), ...patch };
			p.taskDefaults = Object.keys(merged).length > 0 ? merged : null;
		}
		this.save();
	}

	openFile(id: string, file: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p || !file) return;
		// Nessun save(): i tab sono stato di sessione, tranne per i progetti esterni (EXT-010).
		if (!p.lane.openFiles.includes(file)) p.lane.openFiles.push(file);
		p.lane.activeFile = file;
		if (p.external) this.save();
	}

	closeFile(id: string, file: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		const index = p.lane.openFiles.indexOf(file);
		if (index === -1) return;
		p.lane.openFiles.splice(index, 1);
		if (p.lane.activeFile === file) {
			p.lane.activeFile = p.lane.openFiles[index] ?? p.lane.openFiles[index - 1] ?? null;
		}
		if (p.external) {
			// Usa la chiusura ordinaria per liberare anche la sessione della cartella.
			if (p.lane.openFiles.length === 0) this.closeProject(id);
			else this.save();
		}
	}

	/** Sposta la scheda `file` nella posizione di `beforeFile`, come il
	 *  trascinamento della barra dei progetti. Nessun save(): l'ordine dei tab
	 *  e' stato di sessione. */
	moveFile(id: string, file: string, beforeFile: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p || file === beforeFile) return;
		const from = p.lane.openFiles.indexOf(file);
		const to = p.lane.openFiles.indexOf(beforeFile);
		if (from === -1 || to === -1) return;
		p.lane.openFiles.splice(from, 1);
		p.lane.openFiles.splice(to, 0, file);
		if (p.external) this.save();
	}

	/**
	 * Rinomina un file o tutti i tab discendenti da una directory rinominata.
	 * Preserva l'ordine dei tab e l'eventuale tab attivo rimappato.
	 */
	renamePath(id: string, from: string, to: string, isDir: boolean) {
		const p = this.projects.find(p => p.id === id);
		if (!p || !from || !to) return;
		const res = applyTabRename(p.lane.openFiles, p.lane.activeFile, from, to, isDir);
		p.lane.openFiles = res.openFiles;
		p.lane.activeFile = res.activeFile;
	}

	/**
	 * Rimuove i tab di un file o di tutti i file sotto una directory cestinata.
	 * Se il tab attivo viene rimosso, seleziona il tab adiacente piu' vicino
	 * (priorita' a destra, altrimenti a sinistra).
	 */
	trashPath(id: string, path: string, isDir: boolean) {
		const p = this.projects.find(p => p.id === id);
		if (!p || !path) return;
		const res = applyTabTrash(p.lane.openFiles, p.lane.activeFile, path, isDir);
		p.lane.openFiles = res.openFiles;
		p.lane.activeFile = res.activeFile;
	}

	closeOtherFiles(id: string, keepFile: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p || !keepFile) return;
		if (!p.lane.openFiles.includes(keepFile)) return;
		p.lane.openFiles = [keepFile];
		p.lane.activeFile = keepFile;
		if (p.external) this.save();
	}

	closeAllFiles(id: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		p.lane.openFiles = [];
		p.lane.activeFile = null;
		if (p.external) this.closeProject(id);
	}

	setPtyId(id: string, ptyId: number) {
		const p = this.projects.find(p => p.id === id);
		if (p) p.lane.ptyId = ptyId;
	}

	setProjectLane(id: string, target: AgentLane) {
		const p = this.projects.find((candidate) => candidate.id === id);
		if (!p) return;
		if (p.lane.laneId === target.laneId && p.lane.workspacePath === target.workspacePath) {
			return;
		}
		p.lane = {
			projectId: target.projectId,
			laneId: target.laneId,
			title: target.title,
			workspacePath: target.workspacePath,
			branch: target.branch,
			baseCommit: target.baseCommit,
			targetBranch: target.targetBranch,
			createdAt: target.createdAt,
			status: target.status,
			origin: target.origin,
			agentState: target.agentState,
			openFiles: [...target.openFiles],
			activeFile: target.activeFile,
			surface: target.surface,
			ptyId: target.ptyId,
			kind: target.kind,
			labPrototypeId: target.labPrototypeId,
			// Senza questo campo la corsia attiva risultava mai rinominata a mano
			// dove manca il record in lanes.json (bozze Lab, snapshot di
			// `saveLaneSnapshot`): il nome automatico poteva sovrascrivere il titolo.
			titleLocked: target.titleLocked,
			draft: target.draft
		};
	}

	updateProjectTitle(id: string, title: string) {
		const p = this.projects.find((candidate) => candidate.id === id);
		if (!p) return;
		p.name = title;
		p.lane.title = title;
		this.save();
	}

	setAgentState(id: string, state: AgentState) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		const previousState = p.lane.agentState;
		if (p.lane.agentState === 'working' && state === 'idle') {
			// Ha finito. Resta `finished` a meno che tu lo stia davvero
			// guardando: la companion deve poter distinguere "ho finito, leggi
			// cosa ho fatto" da "sono fermo, dammi un compito", e senza il
			// controllo sul fuoco della finestra un lavoro concluso mentre eri
			// in un'altra applicazione risultava identico a un progetto inerte
			// da ore.
			const watching =
				this.activeId === id && studioHasFocus();
			p.lane.agentState = watching ? 'idle' : 'finished';
			return;
		}
		// `finished` non retrocede a `idle` da solo: lo chiude l'utente
		// aprendo il progetto (`setActive`) o riportando il fuoco sulla
		// finestra (`acknowledgeFinished`).
		if (state === 'idle' && p.lane.agentState === 'finished') return;
		p.lane.agentState = state;
		if (state === 'working' && previousState !== 'working') {
			this.bringProjectToFront(id);
		}
	}

	/**
	 * Chiude lo stato "ha finito" del progetto indicato.
	 *
	 * Chiamata quando la finestra principale riprende il fuoco con quel
	 * progetto aperto: l'utente sta guardando il risultato, il segnale ha
	 * esaurito il suo scopo.
	 */
	acknowledgeFinished(id: string) {
		const p = this.projects.find(p => p.id === id);
		if (p && p.lane.agentState === 'finished') p.lane.agentState = 'idle';
	}

	setProjectHue(id: string, hue: number) {
		const p = this.projects.find(p => p.id === id);
		if (p) {
			p.hue = hue;
			p.colorMode = 'custom';
			this.syncProjectMetadata(p);
			this.save();
		}
	}

	useAutomaticProjectColor(id: string) {
		const p = this.projects.find(p => p.id === id);
		if (p) {
			p.colorMode = 'auto';
			this.syncProjectMetadata(p);
			this.save();
		}
	}

	renameProject(id: string, name: string) {
		const p = this.projects.find(p => p.id === id);
		const normalized = name.trim();
		if (!p || !normalized) return;
		p.name = normalized;
		this.syncProjectMetadata(p);
		this.save();
	}

	setProjectLabel(id: string, label: string) {
		const p = this.projects.find(p => p.id === id);
		if (!p) return;
		p.label = label.trim() || null;
		this.syncProjectMetadata(p);
		this.save();
	}

	updateLayout(id: string, layoutFn: (l: ProjectLayout) => void) {
		const p = this.projects.find(p => p.id === id);
		if (p) {
			layoutFn(p.layout);
			this.save();
		}
	}

	setSurface(id: string, surface: AgentSurface) {
		const p = this.projects.find(p => p.id === id);
		if (!p || p.lane.surface === surface) return;
		p.lane.surface = surface;
		this.save();
	}

	get activeProject(): Project | undefined {
		return this.projects.find(p => p.id === this.activeId);
	}

	/** Solo le copie di questa macchina: quelle remote non si persistono. */
	get localProjects(): Project[] {
		return this.projects.filter((p) => !p.machineId || p.machineId === LOCAL_MACHINE);
	}

	isRemote(project: Project): boolean {
		return Boolean(project.machineId && project.machineId !== LOCAL_MACHINE);
	}

	/** Corsie dei progetti remoti per id della tessera, dall'ultimo riepilogo dell'host. */
	remoteLanes = $state<Record<string, LaneRecord[]>>({});
	/**
	 * Riepilogo per corsia delle copie remote (F9): stato, attesa e heads-up
	 * delle sessioni che vivono di la', per badge e notifiche della tessera.
	 * Non e' persistito: vale finche' l'host lo manda.
	 */
	remoteLaneStates = $state<Record<string, LaneStateSummary[]>>({});
	/**
	 * Editor e anteprime aperte sull'altra macchina, per id della tessera
	 * (IMP-011): solo percorsi relativi al progetto, nessun contenuto. La
	 * finestra li mostra come cose già aperte là e li apre qui su richiesta.
	 */
	remoteOpenItems = $state<Record<string, OpenItemsLane[]>>({});
	/** Sistema di ogni macchina remota: i percorsi delle sue corsie seguono il suo formato. */
	private remoteHostWin: Record<string, boolean> = {};
	/** Piattaforma dichiarata da ogni macchina remota, per le chiavi di identità. */
	private remoteHostPlatform: Record<string, string> = {};
	/**
	 * Ultima identità nota per copia, con la macchina nella chiave (R-MI-45):
	 * due copie con lo stesso percorso su macchine diverse non si scambiano
	 * l'identità. Reattiva perché la barra la legge a ogni disegno.
	 */
	private knownIdentities = $state<Record<string, KnownCopyIdentity>>({});

	/**
	 * Identità nota di una copia senza attendere git: quella arrivata dallo
	 * snapshot dell'host o dall'ultima lettura git di questa finestra, altrimenti
	 * quella persistita col progetto.
	 */
	knownIdentityOf(project: Project): KnownCopyIdentity | null {
		const key = identityCacheKey(
			project.machineId,
			project.canonicalProjectPath,
			this.remoteHostPlatform[project.machineId ?? '']
		);
		return (key ? this.knownIdentities[key] : null) ?? project.identity ?? null;
	}

	/**
	 * Registra l'ultima identità vista (git, snapshot o avvio) e la persiste per
	 * le copie locali, così al riavvio la tessera è unita prima di git (R-MI-45).
	 */
	rememberIdentity(project: Project, identity: { repoSlug?: string | null; rootCommit?: string | null; branch?: string | null; headCommit?: string | null } | null): void {
		const normalized = normalizeStoredIdentity(identity);
		if (!normalized) return;
		const key = identityCacheKey(
			project.machineId,
			project.canonicalProjectPath,
			this.remoteHostPlatform[project.machineId ?? '']
		);
		const cached = key ? this.knownIdentities[key] : null;
		const reference = cached ?? project.identity ?? null;
		const merged: KnownCopyIdentity = {
			repoSlug: normalized.repoSlug ?? null,
			rootCommit: normalized.rootCommit ?? null,
			branch: normalized.branch ?? reference?.branch ?? null,
			headCommit: normalized.headCommit ?? reference?.headCommit ?? null
		};
		const changedCache = (cached?.repoSlug ?? null) !== merged.repoSlug
			|| (cached?.rootCommit ?? null) !== merged.rootCommit
			|| (cached?.branch ?? null) !== merged.branch
			|| (cached?.headCommit ?? null) !== merged.headCommit;
		if (key && changedCache) this.knownIdentities = { ...this.knownIdentities, [key]: merged };
		const current = project.identity ?? cached ?? null;
		const changedProject = (current?.repoSlug ?? null) !== merged.repoSlug
			|| (current?.rootCommit ?? null) !== merged.rootCommit
			|| (current?.branch ?? null) !== merged.branch
			|| (current?.headCommit ?? null) !== merged.headCommit;
		if (!changedProject) return;
		project.identity = merged;
		// Le copie remote non si persistono: la loro identità torna con lo snapshot.
		if (!this.isRemote(project)) this.save();
	}

	/**
	 * Lo stato git appena letto conferma o corregge l'identità nota (R-MI-45) e,
	 * per le copie locali, la lascia nel record salvato: al prossimo avvio la
	 * tessera è unita prima di git. Chiamato da `githubStore` dopo ogni lettura.
	 */
	rememberGitIdentity(machine: MachineId, projectPath: string, status: { repoSlug?: string | null; rootCommit?: string | null; branch?: string | null; headCommit?: string | null }): void {
		const owner = machine || LOCAL_MACHINE;
		const hostWin = this.remoteHostWin[owner] ?? isWindows;
		const key = pathKey(projectPath, hostWin);
		// Lo stato git si legge sulla cartella della corsia (che può essere un
		// worktree), ma l'identità è del progetto: si accetta l'una o l'altra.
		const project = this.projects.find((p) =>
			(p.machineId ?? LOCAL_MACHINE) === owner
			&& ((p.canonicalProjectPath != null && pathKey(p.canonicalProjectPath, hostWin) === key)
				|| (p.lane.workspacePath != null && pathKey(p.lane.workspacePath, hostWin) === key))
		);
		if (!project) return;
		this.rememberIdentity(project, {
			repoSlug: status.repoSlug ?? null,
			rootCommit: status.rootCommit ?? null,
			branch: status.branch ?? null,
			headCommit: status.headCommit ?? null
		});
	}

	/**
	 * Record di corsia restituito dall'host (`lane_action`): diventa subito
	 * parte della proiezione, senza aspettare il riepilogo successivo.
	 */
	adoptRemoteLane(project: Project, raw: LaneRecord): LaneRecord {
		const hostWin = this.remoteHostWin[project.machineId ?? ''] ?? false;
		const lane: LaneRecord = {
			...raw,
			projectId: project.id as ProjectId,
			workspacePath: raw.workspacePath ? workspacePath(raw.workspacePath, hostWin) : null,
			openFiles: [...(raw.openFiles ?? [])]
		};
		const current = this.remoteLanes[project.id] ?? [];
		this.remoteLanes = {
			...this.remoteLanes,
			[project.id]: [...current.filter((candidate) => candidate.laneId !== lane.laneId), lane]
		};
		return lane;
	}

	/**
	 * Macchina che possiede un percorso di progetto o di corsia: le letture
	 * per percorso (git, regole, diario, file) vanno chieste a quella macchina,
	 * non al disco di questa. A parità di percorso vince la copia locale.
	 */
	machineOfPath(projectPath: string | null | undefined): MachineId {
		if (!projectPath) return LOCAL_MACHINE;
		const key = normalizeProjectPath(projectPath).toLowerCase();
		const matches = (path: string | null | undefined) =>
			Boolean(path) && normalizeProjectPath(path!).toLowerCase() === key;
		const owners = this.projects.filter(
			(p) => matches(p.canonicalProjectPath) || matches(p.lane.workspacePath)
				|| (this.remoteLanes[p.id]?.some((lane) => matches(lane.workspacePath)) ?? false)
		);
		if (owners.length === 0 || owners.some((p) => !this.isRemote(p))) return LOCAL_MACHINE;
		return owners[0].machineId!;
	}

	/**
	 * Proiezione dei progetti di un'altra istanza: la stessa tessera delle
	 * locali, con `machineId` valorizzato. L'identificativo incorpora la
	 * macchina e l'id dell'host perche' due copie dello stesso repository sono
	 * due superfici distinte finche' la fase 2 non le unisce.
	 */
	syncRemoteProjects(machine: string, name: string, snapshot: DesktopHostSnapshot): void {
		// I percorsi dello snapshot sono del sistema della macchina che possiede
		// i progetti: normalizzarli con quello di chi guarda li corrompeva
		// (Windows li convertiva in `\Users\...` per il Mac, e `omp` sul Mac non
		// trovava piu' la cartella).
		const hostWin = isWindowsPath(snapshot.platform);
		this.remoteHostWin[machine] = hostWin;
		this.remoteHostPlatform[machine] = snapshot.platform;
		const existing = new Map(this.projects.filter((p) => p.machineId === machine).map((p) => [p.id, p]));
		const next: Project[] = [];
		const lanes: Record<string, LaneRecord[]> = {};
		// Editor e anteprime aperte là (IMP-011). I percorsi sono già relativi
		// alla radice del progetto sulla macchina che li ha aperti: si copiano
		// come arrivano, senza normalizzarli col separatore di chi guarda.
		const openItemsByProject = new Map(
			(snapshot.openItems ?? []).map((entry) => [entry.projectId, entry.lanes])
		);
		const openItems: Record<string, OpenItemsLane[]> = {};
		// Riepilogo per corsia (F9), gia' diviso per progetto dell'host: serve a
		// correggere il record persistito, che non conosce la sessione viva.
		const statesByHost = new Map<string, LaneStateSummary[]>();
		for (const summary of snapshot.laneStates ?? []) {
			if (!summary?.projectId || !summary.laneId) continue;
			const list = statesByHost.get(summary.projectId) ?? [];
			list.push(summary);
			statesByHost.set(summary.projectId, list);
		}
		const laneStates: Record<string, LaneStateSummary[]> = {};
		for (const host of snapshot.projects) {
			if (host.external || host.labDraft) continue;
			const id = projectId(`${machine}::${host.id}`);
			// Nascosta da questa finestra (R-MI-20): resta aperta dove gira.
			if (this.hiddenRemote.includes(id)) continue;
			const previous = existing.get(id);
			const hostStates = statesByHost.get(host.id) ?? [];
			const stateByLane = new Map(hostStates.map((summary) => [summary.laneId, summary]));
			if (hostStates.length) {
				laneStates[id] = hostStates.map((summary) => ({ ...summary, projectId: id }));
			}
			// Le corsie del progetto vivono sulla macchina che lo possiede: qui se
			// ne mostra la proiezione, con l'id della tessera e i percorsi nel
			// formato del suo sistema (R-MI-06).
			const projected = snapshot.lanes
				.filter((candidate) => candidate.projectId === host.id)
				.map((candidate) => ({
					...candidate,
					projectId: id,
					// Lo stato della sessione vince sul record salvato dall'host:
					// un worktree che aspetta una risposta non deve sembrare fermo
					// finche' l'host non riscrive lanes.json.
					agentState: stateByLane.get(candidate.laneId)?.agentState ?? candidate.agentState,
					workspacePath: candidate.workspacePath ? workspacePath(candidate.workspacePath, hostWin) : null,
					openFiles: [...candidate.openFiles]
				}));
			lanes[id] = projected;
			// Lo stato della tessera e' quello della Principale: prendere la prima
			// corsia trovata mostrerebbe lo stato di un worktree come stato del
			// progetto. La corsia mostrata resta quella scelta dall'utente, finche'
			// esiste ancora sulla macchina che la possiede.
			const main = projected.find((candidate) => candidate.laneId === MAIN_LANE_ID);
			const lane = projected.find((candidate) =>
				candidate.laneId === previous?.lane.laneId && candidate.status !== 'archived' && candidate.status !== 'closed'
			) ?? main;
			const canonical = host.canonicalProjectPath
				? canonicalProjectPath(host.canonicalProjectPath, hostWin)
				: null;
			const project: Project = previous ?? {
				id,
				machineId: machine,
				hostProjectId: host.id,
				name: host.name,
				label: host.label,
				canonicalProjectPath: canonical,
				hue: host.hue,
				colorMode: host.colorMode,
				lane: createMainLane(id, canonical, host.lane.surface),
				layout: {
					left: 260,
					center: 0.5,
					leftSection: 'files',
					editorOpen: true,
					panelGeometry: readPanelGeometries(undefined)
				},
				lastOpened: host.lastOpened,
				autoDispatch: false,
				taskDefaults: null,
				worktreeResumeChat: host.worktreeResumeChat,
				external: false,
				// Identità pubblicata dall'host nello snapshot (R-MI-45): senza,
				// la tessera restava doppia finché non arrivava il suo stato git.
				identity: normalizeStoredIdentity(host.identity)
			};
			// I riepiloghi precedenti possono non portarla: si conserva quella
			// già nota invece di azzerarla a ogni giro.
			const identity = normalizeStoredIdentity(host.identity) ?? project.identity ?? null;
			if (!sameData(project.identity, identity)) project.identity = identity;
			project.name = host.name || name;
			project.hostProjectId = host.id;
			project.canonicalProjectPath = canonical;
			project.hue = host.hue;
			project.colorMode = host.colorMode;
			// La scelta della copia in uso fatta qui (R-MI-13) non deve essere
			// cancellata dal riepilogo successivo, che porta l'uso visto dall'host.
			logicalClock.observe(host.lastOpened);
			project.lastOpened = Math.max(previous?.lastOpened ?? 0, host.lastOpened);
			// Chi ha l'auto-avvio lo dice l'host (F20), tranne quando la scelta
			// fatta qui e' piu' recente del riepilogo: un riepilogo partito prima
			// del comando riportava indietro l'interruttore per un giro (M8).
			logicalClock.observe(host.autoDispatchAt);
			if (!previous || (previous.autoDispatchAt ?? 0) <= (host.autoDispatchAt ?? 0)) {
				project.autoDispatch = Boolean(host.autoDispatch);
				project.autoDispatchAt = host.autoDispatchAt;
			}
			const shownLane: Project['lane'] = {
				...project.lane,
				projectId: id,
				laneId: lane?.laneId ?? MAIN_LANE_ID,
				title: lane?.title ?? project.lane.title,
				workspacePath: lane?.workspacePath
					?? (host.lane.workspacePath ? workspacePath(host.lane.workspacePath, hostWin) : null),
				branch: lane?.branch ?? null,
				baseCommit: lane?.baseCommit ?? null,
				targetBranch: lane?.targetBranch ?? null,
				status: lane?.status ?? 'active',
				origin: lane?.origin ?? 'main',
				agentState: main?.agentState
					?? stateByLane.get(MAIN_LANE_ID)?.agentState
					?? host.lane.agentState,
				surface: lane?.surface ?? host.lane.surface,
				kind: lane?.kind ?? host.lane.kind,
				labPrototypeId: lane?.labPrototypeId ?? host.lane.labPrototypeId,
				openFiles: lane ? [...lane.openFiles] : [...project.lane.openFiles],
				activeFile: lane ? lane.activeFile : project.lane.activeFile
			};
			if (!sameData(project.lane, shownLane)) project.lane = shownLane;
			// Sempre presente, anche vuoto: un progetto che non ha più nulla di
			// aperto là non deve restare elencato dallo snapshot precedente.
			const hostOpenItems = openItemsByProject.get(host.id) ?? [];
			openItems[id] = hostOpenItems
				.filter((lane) => lane.laneId)
				.map((lane) => ({
					laneId: lane.laneId,
					laneTitle: lane.laneTitle,
					openFiles: [...lane.openFiles],
					activeFile: lane.activeFile,
					previewFile: lane.previewFile
				}));
			next.push(project);
		}
		// Un progetto chiuso sull'host non è più nascosto: se si riapre lì,
		// deve tornare in barra.
		const present = new Set(snapshot.projects.map((host) => `${machine}::${host.id}`));
		const hidden = this.hiddenRemote.filter((id) => !id.startsWith(`${machine}::`) || present.has(id));
		if (hidden.length !== this.hiddenRemote.length) this.hiddenRemote = hidden;
		const kept = this.projects.filter((p) => p.machineId !== machine);
		// Le tessere gia' in barra restano al loro posto: rimetterle in coda a
		// ogni riepilogo annullava il riordino fatto qui.
		const incoming = new Map(next.map((project) => [project.id, project]));
		const placed = this.projects.flatMap((p) => {
			if (p.machineId !== machine) return [p];
			const project = incoming.get(p.id);
			incoming.delete(p.id);
			return project ? [project] : [];
		});
		// Uno snapshot con sola attivita' non deve toccare elenco, corsie e file
		// aperti: a parita' di dati restano gli stessi riferimenti (PERF-021).
		const ordered = [...placed, ...incoming.values()];
		if (ordered.length !== this.projects.length || ordered.some((project, index) => project !== this.projects[index])) {
			this.projects = ordered;
		}
		// Chiusura remota confermata: il progetto non arriva piu' dal riepilogo,
		// quindi la tesi non serve piu' e non deve nascondere una riapertura (R-MI-88).
		const closing = this.closingRemote.filter((id) => this.projects.some((p) => p.id === id));
		if (closing.length !== this.closingRemote.length) this.closingRemote = closing;
		const otherLanes = Object.fromEntries(
			Object.entries(this.remoteLanes).filter(([id]) => kept.some((p) => p.id === id))
		);
		const nextLanes = keepEntries(this.remoteLanes, { ...otherLanes, ...lanes });
		if (nextLanes !== this.remoteLanes) this.remoteLanes = nextLanes;
		const otherLaneStates = Object.fromEntries(
			Object.entries(this.remoteLaneStates).filter(([id]) => kept.some((p) => p.id === id))
		);
		const nextLaneStates = keepEntries(this.remoteLaneStates, { ...otherLaneStates, ...laneStates });
		if (nextLaneStates !== this.remoteLaneStates) this.remoteLaneStates = nextLaneStates;
		const otherOpenItems = Object.fromEntries(
			Object.entries(this.remoteOpenItems).filter(([id]) => kept.some((p) => p.id === id))
		);
		const nextOpenItems = keepEntries(this.remoteOpenItems, { ...otherOpenItems, ...openItems });
		if (nextOpenItems !== this.remoteOpenItems) this.remoteOpenItems = nextOpenItems;
		if (this.activeId && !this.projects.some((p) => p.id === this.activeId)) {
			this.activeId = this.projects[0]?.id ?? null;
		}
	}

	removeRemoteMachine(machine: string): void {
		const kept = this.projects.filter((p) => p.machineId !== machine);
		if (kept.length === this.projects.length) return;
		this.projects = kept;
		this.remoteLanes = Object.fromEntries(
			Object.entries(this.remoteLanes).filter(([id]) => kept.some((p) => p.id === id))
		);
		this.remoteLaneStates = Object.fromEntries(
			Object.entries(this.remoteLaneStates).filter(([id]) => kept.some((p) => p.id === id))
		);
		this.remoteOpenItems = Object.fromEntries(
			Object.entries(this.remoteOpenItems).filter(([id]) => kept.some((p) => p.id === id))
		);
		if (this.activeId && !this.projects.some((p) => p.id === this.activeId)) {
			this.activeId = this.projects[0]?.id ?? null;
		}
	}

	/**
	 * Macchina non raggiungibile (R-MI-11): l'ultimo stato ricevuto non è più
	 * vero. Una tessera rimasta «al lavoro» girava per sempre e contava come
	 * lavoro in corso per coda, companion e ordinamento; torna «sconosciuto»
	 * finché il prossimo riepilogo dell'host non dice com'è davvero.
	 */
	markRemoteMachineOffline(machine: string): void {
		for (const project of this.projects) {
			if (project.machineId !== machine) continue;
			if (project.lane.agentState !== 'unknown') project.lane.agentState = 'unknown';
			// Anche le altre corsie e i loro heads-up: senza macchina non sono
			// piu' veri, e un'attenzione ferma continuerebbe a notificare.
			for (const lane of this.remoteLanes[project.id] ?? []) {
				if (lane.agentState !== 'unknown') lane.agentState = 'unknown';
			}
		}
		const keptStates = Object.fromEntries(
			Object.entries(this.remoteLaneStates).filter(([id]) => !id.startsWith(`${machine}::`))
		);
		if (Object.keys(keptStates).length !== Object.keys(this.remoteLaneStates).length) {
			this.remoteLaneStates = keptStates;
		}
	}
}

export const projectStore = new ProjectStore();
