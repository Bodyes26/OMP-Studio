<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	const backend = useProjectBackend();
	const { invoke } = backend;
	import { revealItemInDir } from '@tauri-apps/plugin-opener';
	import { Lingering, motionReduced, ROW_EXIT_MS } from '#lib/agent/motionState.svelte.ts';
	import { revealEase } from '#lib/agent/motion.ts';
	import type { TransitionConfig } from 'svelte/transition';
	import { onDestroy, setContext, getContext, tick, untrack } from 'svelte';
	import FileTree from './FileTree.svelte';
	import { registerSnapshot, pendingSwitch, switchSnapshot, dissolve } from '#lib/switchDissolve.ts';
	import {
		IconChevronRight,
		IconClose,
		IconDatabase,
		IconFile,
		IconFileArchive,
		IconFileBraces,
		IconFileCode,
		IconFileCog,
		IconFileImage,
		IconFileLock,
		IconFileMusic,
		IconFileSpreadsheet,
		IconFileTerminal,
		IconFileText,
		IconFileVideo,
		IconFolder,
		IconFolderOpen,
		IconRename,
		IconRefresh,
		IconCopy,
		IconTerminal,
		IconExternalLink,
		IconGitBranch,
		IconTrash,
		IconNewFile,
		IconNewFolder,
		IconSearch,
		IconDiff,
		IconSend
	} from '#lib/icons.ts';
	import { copyCompare } from '#lib/compare/copyCompare.svelte.ts';
	import { openTraySendProjectFile } from '#lib/tray/trayActions.svelte.ts';
	import { getDirtyFilesForProject } from '#lib/editorActivity.svelte.ts';
	import GitStatusMark from '#lib/ui/GitStatusMark.svelte';
	import { branchDiffStore } from '#lib/git/branchDiff.svelte.ts';
	import { buildDirStatusMap, remapRepoPaths } from '#lib/git/branchDiffTree.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import { joinProjectPath, isWindows, normalizeProjectPath } from '#lib/utils/paths.ts';
	import {
		provisionalEntry,
		renameTargetRel,
		withProvisionalEntry,
		withoutEntryPath,
		type TreeEntry
	} from './fileTreeProvisional.ts';
	import type { GitStatusRefreshDetail } from '#lib/stores/gitDiff.svelte.ts';
	import { gitStateStore, type GitStateSnapshot } from '#lib/stores/gitState.svelte.ts';
	import { REVEAL_LABEL } from '#lib/utils/platform.ts';

	let {
		projectPath,
		relPath = "",
		name = "src",
		isDir = true,
		level = 0,
		posInSet = 1,
		setSize = 1,
		onFileSelect,
		onFileDiff,
		dirtyFilePaths,
		onPathRenamed,
		onPathTrashed
	} = $props<{
		projectPath: string,
		relPath?: string,
		name?: string,
		isDir?: boolean,
		level?: number,
		posInSet?: number,
		setSize?: number,
		onFileSelect?: (path: string) => void,
		onFileDiff?: (path: string) => void,
		dirtyFilePaths?: string[],
		onPathRenamed?: (from: string, to: string, isDir: boolean) => void,
		onPathTrashed?: (path: string, isDir: boolean) => void
	}>();

	let expanded = $state(false);
	// Piegatura dei figli a --dur-row. Si anima solo dopo un gesto: la radice
	// che nasce aperta al montaggio resta ferma (Still-Room Rule).
	const childrenLinger = new Lingering<true>(ROW_EXIT_MS);
	let foldAnimated = $state(false);
	$effect(() => {
		childrenLinger.update(isDir && expanded ? true : undefined);
	});
	let loaded = $state(false);
	let loadError = $state<string | null>(null);
	let entries = $state<TreeEntry[]>([]);
	/** Nome mostrato subito dopo la rinomina, in attesa di `tree_read` (TM-9). */
	let optimisticName = $state<string | null>(null);
	let optimisticFrom = '';
	let trashing = $state(false);
	const displayName = $derived(optimisticName ?? name);
	$effect(() => {
		// Il genitore ha portato il nome definitivo: la voce provvisoria sparisce.
		if (optimisticName !== null && name !== optimisticFrom) optimisticName = null;
	});

	// Stato per creazione inline (nuovo file / cartella)
	let creatingType = $state<'file' | 'dir' | null>(null);
	let creationName = $state('');
	let creationError = $state<string | null>(null);
	let creationInputRef = $state<HTMLInputElement | null>(null);

	// Stato per rinomina inline
	let isRenaming = $state(false);
	let renameValue = $state('');
	let renameError = $state<string | null>(null);
	let renameInputRef = $state<HTMLInputElement | null>(null);

	interface FileSearchResult {
		name: string;
		path: string;
		is_dir: boolean;
		score: number;
		name_indices: number[];
		path_indices: number[];
	}

	// Stato per ricerca file (attivo solo alla radice level === 0)
	let searchQuery = $state('');
	let searchResults = $state<FileSearchResult[]>([]);
	let searchLoading = $state(false);
	let searchError = $state<string | null>(null);
	let selectedSearchIndex = $state(0);
	let searchInputRef = $state<HTMLInputElement | null>(null);
	let searchTimer: number | null = null;
	let searchRequestToken = 0;

	const NOISY_DIRS = ['bin', 'obj', '.vs', 'packages', 'node_modules'];
	let isNoisy = $derived(NOISY_DIRS.includes(name));

	// Percorsi esclusi da .gitignore: le cartelle ignorate per intero arrivano
	// come voce unica, quindi un nodo e' ignorato se lo e' lui o un antenato.
	const NO_IGNORED: ReadonlySet<string> = new Set();
	/** Sottopercorso del progetto dentro il repository Git ('' = radice). */
	let projectSubpath = $state('');
	// Gli ignorati di `git ls-files` arrivano gia' relativi alla cartella del
	// progetto (git li stampa rispetto alla cwd), a differenza di `git status`.
	let rootIgnored = $state<ReadonlySet<string>>(NO_IGNORED);
	const parentIgnored = getContext<() => ReadonlySet<string>>('gitIgnoredCtx');
	const getIgnored = () =>
		level === 0 ? rootIgnored : (parentIgnored ? parentIgnored() : NO_IGNORED);
	setContext('gitIgnoredCtx', getIgnored);

	function isPathIgnored(path: string): boolean {
		const ignored = getIgnored();
		if (ignored.size === 0) return false;
		let current = path;
		while (current) {
			if (ignored.has(current)) return true;
			const slash = current.lastIndexOf('/');
			if (slash < 0) return false;
			current = current.slice(0, slash);
		}
		return false;
	}

	let isIgnored = $derived(isPathIgnored(relPath));

	let rootGitStatusesRaw = $state<Record<string, string>>({});
	/** Gli stati di `git status` sono relativi alla radice del repository; le
	 * righe dell'albero usano i percorsi del progetto aperto. */
	const rootGitStatuses = $derived(remapRepoPaths(rootGitStatusesRaw, projectSubpath));
	/** Roll-up delle cartelle calcolato una volta per cambio di stato: prima
	 * ogni riga scandiva tutte le voci per prefisso (O(righe × file)). */
	const rootDirStatuses = $derived(buildDirStatusMap(rootGitStatuses));

	const parentGitStatuses = getContext<() => Record<string, string>>('gitStatusesCtx');
	// Il contesto va installato in modo sincrono, ma il valore della prop
	// `level` resta reattivo dentro la closure: leggerlo qui una sola volta
	// congelerebbe il ruolo root/nodo segnalato da Svelte.
	const getGitStatuses = () =>
		level === 0 ? rootGitStatuses : (parentGitStatuses ? parentGitStatuses() : {});
	setContext('gitStatusesCtx', getGitStatuses);
	let gitStatuses = $derived(getGitStatuses());

	const EMPTY_DIR_STATUSES: ReadonlyMap<string, string> = new Map();
	const parentDirStatuses = getContext<() => ReadonlyMap<string, string>>('gitDirStatusesCtx');
	const getDirStatuses = () =>
		level === 0 ? rootDirStatuses : (parentDirStatuses ? parentDirStatuses() : EMPTY_DIR_STATUSES);
	setContext('gitDirStatusesCtx', getDirStatuses);
	let dirStatuses = $derived(getDirStatuses());

	// Dissolvenza mirata dello switch: la radice fotografa le righe a schermo prima
	// che il genitore la rimonti ({#key} in +page.svelte); a caricamento finito
	// dissolve solo le righe che prima non c'erano. Tra progetti sono tutte nuove,
	// tra corsie dello stesso progetto cambiano solo i file diversi fra i worktree.
	$effect(() => {
		if (level !== 0) return;
		return registerSnapshot('fileTree', () => {
			const keys = new Set<string>();
			nodeEl?.querySelectorAll<HTMLElement>('.tree-row[data-tree-key]').forEach((row) => {
				keys.add(row.dataset.treeKey ?? '');
			});
			return keys;
		});
	});
	let switchHandled = 0;
	async function dissolveSwitchedRows() {
		const sw = pendingSwitch();
		if (!sw || sw.epoch === switchHandled) return;
		switchHandled = sw.epoch;
		await tick();
		if (!nodeEl) return;
		const before = sw.kind === 'lane' ? switchSnapshot<Set<string>>('fileTree') : undefined;
		const targets: HTMLElement[] = [];
		nodeEl.querySelectorAll<HTMLElement>('.tree-row[data-tree-key]').forEach((row) => {
			const key = row.dataset.treeKey ?? '';
			if (before?.has(key)) return;
			// La radice porta il nome del progetto: si dissolve il testo, non la riga intera.
			targets.push(key === 'row:' ? (row.querySelector<HTMLElement>('.name') ?? row) : row);
		});
		dissolve(targets);
	}

	async function loadEntries(force = false) {
		if (loaded && !force) return;
		loadError = null;
		const hadFocus = typeof document !== 'undefined' && nodeEl?.contains(document.activeElement);
		try {
			entries = await invoke('tree_read', { projectPath, rel: relPath });
			loaded = true;
			if (level === 0) void dissolveSwitchedRows();
			await nav.syncActive();
			if (hadFocus) {
				await nav.focusKey(activeKey);
			}
		} catch (e) {
			// Conserviamo l'errore reale per mostrare il messaggio all'utente con pulsante di riprova
			loadError = String(e);
		}
	}
	// Contesto per aggiornare solo il ramo genitore interessato da rinomina/eliminazione
	const parentRefresh = getContext<() => Promise<void>>('fileTreeRefreshDirCtx');
	const refreshThisDir = async () => {
		await loadEntries(true);
	};
	setContext('fileTreeRefreshDirCtx', refreshThisDir);

	// Riferimenti DOM del nodo: servono a riportare il focus su questa riga
	// quando una riga discendente sparisce (chiusura cartella, cestino).
	let nodeEl = $state<HTMLDivElement | null>(null);
	let rowEl = $state<HTMLButtonElement | null>(null);

	// Chiavi opache: il prefisso distingue la riga del nodo dalla riga di
	// errore, cosi due treeitem dello stesso percorso non collidono mai.
	let rowKey = $derived(`row:${relPath}`);
	// Navigazione ad albero: solo la radice possiede lo stato del roving
	// tabindex e lo condivide con i discendenti, cosi una sola riga per volta
	// resta nel tab order anche se ogni nodo e' un componente separato.
	type TreeNav = {
		isActive: (key: string) => boolean;
		setActive: (key: string) => void;
		focusKey: (key: string) => Promise<void>;
		syncActive: () => Promise<void>;
	};

	let treeEl = $state<HTMLDivElement | null>(null);
	let activeKey = $state('row:');
	let trashError = $state<string | null>(null);
	/** Riscontro breve delle azioni dal menu (copia, apri nel terminale). */
	let actionNotice = $state<string | null>(null);
	let actionNoticeTimer: number | null = null;
	let trashedFile = false;

	// Ogni nodo ha il suo timer di piega e il suo riscontro di riga: chiusa la
	// cartella o l'albero, nessuno dei due deve sopravvivere al componente.
	onDestroy(() => {
		childrenLinger.dispose();
		if (actionNoticeTimer !== null) window.clearTimeout(actionNoticeTimer);
	});


	// Una riga chiusa resta nel DOM per tutta la piegatura d'uscita: va
	// esclusa dalla navigazione, altrimenti il focus finisce su un nodo morente.
	function isRowLive(row: HTMLElement): boolean {
		if (row.closest('[inert]')) return false;
		let group = row.parentElement?.closest('.children') ?? null;
		while (group) {
			if (group.previousElementSibling?.getAttribute('aria-expanded') === 'false') return false;
			group = group.parentElement?.closest('.children') ?? null;
		}
		return true;
	}

	// L'ordine del DOM coincide con l'ordine visivo delle righe aperte:
	// non serve un registro dei nodi, basta interrogare l'albero renderizzato.
	function treeRows(): HTMLElement[] {
		const root = nodeEl ?? treeEl;
		if (!root) return [];
		return Array.from(root.querySelectorAll<HTMLElement>('[data-tree-key]')).filter(isRowLive);
	}

	function findRow(key: string): HTMLElement | null {
		return treeRows().find((row) => row.dataset.treeKey === key) ?? null;
	}

	function rowLevel(row: HTMLElement): number {
		return Number(row.getAttribute('aria-level') ?? '1');
	}

	function focusRow(row: HTMLElement | null | undefined) {
		if (!row) return;
		activeKey = row.dataset.treeKey ?? activeKey;
		row.focus();
	}

	async function syncActiveRow() {
		await tick();
		const root = nodeEl ?? treeEl;
		if (!root || findRow(activeKey)) return;
		// La riga nel tab order e' sparita (chiusura, cestino, ricarica):
		// senza questo rientro l'albero resterebbe irraggiungibile con Tab.
		activeKey = treeRows()[0]?.dataset.treeKey ?? 'row:';
	}

	const parentNav = getContext<TreeNav | undefined>('fileTreeNavCtx');
	const nav: TreeNav = parentNav ?? {
		isActive: (key) => activeKey === key,
		setActive: (key) => { activeKey = key; },
		focusKey: async (key) => {
			await tick();
			const row = findRow(key);
			if (!row) {
				await syncActiveRow();
				return;
			}
			activeKey = key;
			row.focus();
		},
		syncActive: syncActiveRow
	};
	if (!parentNav) setContext('fileTreeNavCtx', nav);

	function parentRow(rows: HTMLElement[], index: number): HTMLElement | null {
		const depth = rowLevel(rows[index]);
		for (let i = index - 1; i >= 0; i--) {
			if (rowLevel(rows[i]) < depth) return rows[i];
		}
		return null;
	}

	function handleTreeKeyDown(event: KeyboardEvent) {
		// Le scorciatoie applicative con modificatori restano di competenza della finestra
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		// Gli input inline non sono treeitem: la navigazione non li intercetta
		const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-tree-key]');
		if (!target) return;
		const rows = treeRows();
		const index = rows.indexOf(target);
		if (index < 0) return;
		const expandedAttr = target.getAttribute('aria-expanded');

		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				focusRow(rows[index + 1]);
				break;
			case 'ArrowUp':
				event.preventDefault();
				focusRow(rows[index - 1]);
				break;
			case 'Home':
				event.preventDefault();
				focusRow(rows[0]);
				break;
			case 'End':
				event.preventDefault();
				focusRow(rows[rows.length - 1]);
				break;
			case 'ArrowRight':
				event.preventDefault();
				if (expandedAttr === 'false') {
					// Il click passa da toggle(): l'apertura carica i figli su richiesta
					target.click();
				} else if (expandedAttr === 'true') {
					const child = rows[index + 1];
					// Cartella aperta ma vuota o ancora in caricamento: non si esce dal sottoalbero
					if (child && rowLevel(child) > rowLevel(target)) focusRow(child);
				}
				break;
			case 'ArrowLeft':
				event.preventDefault();
				if (expandedAttr === 'true') {
					target.click();
					break;
				}
				focusRow(parentRow(rows, index));
				break;
			case 'Enter':
				event.preventDefault();
				target.click();
				break;
		}
	}
	// Le protezioni delle righe leggono il registro condiviso dei file sporchi:
	// l'ultimo Editor montato non e' l'unica fonte quando la superficie e'
	// anteprima o diagramma (EditorShell-09). Il prop resta per i chiamanti
	// che passano gia' la lista.
	const activeDirtyPaths = $derived(
		dirtyFilePaths ?? getDirtyFilesForProject(projectPath, backend.machine)
	);

	// Verifica se il file o un discendente ha modifiche non salvate
	function isDirtyOrHasDirtyChildren(targetRel: string, isDirectory: boolean): boolean {
		const paths = activeDirtyPaths;
		if (paths.length === 0) return false;
		const normalize = (path: string) => {
			const normalized = path.replace(/\\/g, '/');
			return isWindows ? normalized.toLowerCase() : normalized;
		};
		const normTarget = normalize(targetRel);
		if (!isDirectory) {
			return paths.some((path: string) => normalize(path) === normTarget);
		}
		const prefix = normTarget === '' ? '' : (normTarget.endsWith('/') ? normTarget : `${normTarget}/`);
		return paths.some((path: string) => {
			const normalized = normalize(path);
			return prefix === '' || normalized === normTarget || normalized.startsWith(prefix);
		});
	}

	let isDirty = $derived(isDirtyOrHasDirtyChildren(relPath, isDir));

	let lastGitStatusLoadedAt = 0;

	function applyGitSnapshotData(statuses: Record<string, string>, ignored: readonly string[]) {
		// Un evento di scrittura cambia solo i contenuti, non le decorazioni:
		// riusare gli stessi oggetti evita di rimappare e rifare le mappe per
		// ogni nodo dell'albero (PERF-020).
		const previousKeys = Object.keys(rootGitStatusesRaw);
		let sameStatuses = previousKeys.length === Object.keys(statuses).length;
		if (sameStatuses) {
			for (const key of previousKeys) {
				if (rootGitStatusesRaw[key] !== statuses[key]) {
					sameStatuses = false;
					break;
				}
			}
		}
		if (!sameStatuses) rootGitStatusesRaw = statuses;
		if (ignored.length === 0) {
			if (rootIgnored.size > 0) rootIgnored = NO_IGNORED;
			return;
		}
		let same = ignored.length === rootIgnored.size;
		if (same) {
			for (const path of ignored) {
				if (!rootIgnored.has(path)) {
					same = false;
					break;
				}
			}
		}
		if (!same) rootIgnored = new Set(ignored);
	}

	function applyGitSnapshot(snapshot: GitStateSnapshot) {
		applyGitSnapshotData(snapshot.statuses || {}, snapshot.ignored);
	}

	/**
	 * `shared`: basta lo stato che `gitStateStore` ha gia' letto (o la cache del
	 * backend, valida finche' il watcher non segnala un cambiamento). Rileggere
	 * per forza a ogni montaggio costava una lettura intera per cambio di
	 * corsia (PERF-020).
	 */
	async function loadGitStatus(force = false, shared = false) {
		if (!projectPath) return;
		if (!force && !shared && Date.now() - lastGitStatusLoadedAt < 5000) return;
		try {
			// PF-G1: decorazioni e cartelle ignorate sono campi dello stato unico
			// del repository; con l'interruttore `gitWatch` restano i due comandi.
			const snapshot = await gitStateStore.load(projectPath, {
				machine: backend.machine,
				force,
				background: true
			});
			if (snapshot) {
				lastGitStatusLoadedAt = Date.now();
				applyGitSnapshot(snapshot);
				return;
			}
			const [res, ignored] = await Promise.all([
				invoke<{ statuses: Record<string, string> }>('project_git_status', { projectPath }),
				invoke<string[]>('project_git_ignored', { projectPath }).catch(() => [] as string[])
			]);
			lastGitStatusLoadedAt = Date.now();
			applyGitSnapshotData(res.statuses || {}, ignored);
		} catch {
			// Progetto non git o comando fallito: lo stato git degrada a vuoto
			applyGitSnapshotData({}, []);
		}
	}

	let lastLoadedPath = '';

	$effect(() => {
		if (level === 0 && projectPath) {
			if (lastLoadedPath !== projectPath) {
				lastLoadedPath = projectPath;
				projectSubpath = '';
				// Senza fuoco: al cambio di progetto il tasto successivo e' di chi
				// lo stava ricevendo (il composer), non del filtro (PERF-017).
				resetSearch();
				loaded = false;
				loadError = null;
				entries = [];
				if (!isNoisy) {
					expanded = true;
					void loadEntries();
				}
			}
			// Decorazioni gia' note: a schermo col primo disegno dell'albero.
			// Dentro `untrack` perche' aplicarli legge e scrive le decorazioni:
			// tracciarle farebbe ripartire l'effetto e azzererebbe il timer
			// della ricerca (PERF-020).
			untrack(() => {
				const known = gitStateStore.snapshotFor(projectPath, backend.machine);
				if (known) applyGitSnapshot(known);
			});
			void loadGitStatus(false, true);
			// Il sottopercorso serve a riportare gli stati di git sulla radice
			// del repository sui percorsi del progetto: una lettura per progetto,
			// poi la memoria dello store.
			void branchDiffStore.ensureOverview(projectPath, backend.machine).then((overview) => {
				if (overview) projectSubpath = overview.projectSubpath ?? '';
			});

			const handleGitRefresh = (event: Event) => {
				const detail = (event as CustomEvent<GitStatusRefreshDetail>).detail;
				if (detail?.machine && backend.machine !== LOCAL_MACHINE && detail.machine !== backend.machine) return;
				if (detail?.machine && backend.machine === LOCAL_MACHINE && detail.machine !== LOCAL_MACHINE) return;
				const target = detail?.projectPath;
				if (
					target &&
					normalizeProjectPath(target).toLowerCase() !== normalizeProjectPath(projectPath).toLowerCase()
				) {
					return;
				}
				void loadGitStatus(!detail?.fresh, detail?.fresh);
			};

			// Rientro a fuoco: rilettura vera, la cache non deve mascherare un
			// evento perso (P0-1).
			const handleFocus = () => {
				void loadGitStatus(true);
			};

			window.addEventListener('git-status-refresh', handleGitRefresh);
			window.addEventListener('focus', handleFocus);

			return () => {
				if (searchTimer !== null) {
					window.clearTimeout(searchTimer);
					searchTimer = null;
				}
				window.removeEventListener('git-status-refresh', handleGitRefresh);
				window.removeEventListener('focus', handleFocus);
			};
		}
	});
	let fileStatus = $derived.by(() => {
		if (isDir) return dirStatuses.get(relPath) ?? null;
		return gitStatuses[relPath] || null;
	});

	/** Stato della riga di un risultato di ricerca (file o cartella). */
	function statusForResult(path: string, isDirectory: boolean): string | null {
		return isDirectory ? (dirStatuses.get(path) ?? null) : (gitStatuses[path] || null);
	}

	function getStatusTitle(status: string | null, isDirectory: boolean): string {
		if (!status) return '';
		if (isDirectory) {
			return status === 'U' ? m.ui_filetree_contiene_file_non_tracciati_9bb3() : m.ui_filetree_contiene_modifiche_git_in_attesa_di_commit_7cb6();
		}
		switch (status) {
			case 'M': return m.ui_filetree_modificato_in_attesa_di_commit_45d7();
			case 'A': return m.ui_filetree_aggiunto_in_attesa_di_commit_3d4a();
			case 'U': return m.ui_filetree_non_tracciato_in_attesa_di_commit_36ca();
			case 'D': return m.ui_filetree_rimosso_in_attesa_di_commit_e3cf();
			case 'R': return m.ui_filetree_rinominato_in_attesa_di_commit_f9b2();
			case 'C': return m.file_tree_git_conflict();
			default: return m.ui_filetree_modificato_in_attesa_di_commit_45d7();
		}
	}


	async function toggle() {
		if (trashing) return;
		trashError = null;
		if (!isDir) {
			if (onFileSelect) onFileSelect(relPath);
			return;
		}

		foldAnimated = true;
		expanded = !expanded;
		if (expanded && (!loaded || loadError)) {
			await loadEntries();
		}
	}


	async function copyText(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			// Riscontro breve: senza, il clic non produceva nulla di visibile.
			actionNotice = m.file_tree_copied();
			armActionNotice();
		} catch (err) {
			console.error(m.ui_filetree_errore_copia_negli_appunti_7b94(), err);
			actionNotice = m.ui_filetree_errore_copia_negli_appunti_7b94();
			armActionNotice();
		}
	}

	function revealPath(targetRel: string) {
		const full = joinProjectPath(projectPath, targetRel);
		void revealItemInDir(full);
	}

	async function openInTerminal(targetRel: string) {
		try {
			await invoke('open_project_external', {
				projectPath,
				target: 'terminal',
				...(targetRel ? { rel: targetRel } : {})
			});
		} catch (err) {
			console.error(m.ui_filetree_errore_apertura_terminale_ce02(), err);
			// Il clic non poteva piu' fallire in silenzio: l'utente premeva e
			// non succedeva nulla. Il riscontro vive nella riga, come trashError.
			actionNotice = m.file_tree_error_open_terminal();
			armActionNotice();
		}
	}

	/** L'avviso di riga sparisce da solo: e' un riscontro, non un errore persistente. */
	function armActionNotice() {
		clearTimeout(actionNoticeTimer ?? undefined);
		actionNoticeTimer = window.setTimeout(() => {
			actionNoticeTimer = null;
			actionNotice = null;
		}, 2600);
	}

	async function refreshRoot() {
		await loadEntries(true);
		await loadGitStatus();
	}

	// Creazione inline
	async function startCreation(type: 'file' | 'dir') {
		trashError = null;
		if (!expanded) {
			foldAnimated = true;
			expanded = true;
		}
		if (!loaded || loadError) {
			await loadEntries(true);
		}
		creatingType = type;
		creationName = '';
		creationError = null;
		await tick();
		creationInputRef?.focus();
	}
	function cancelCreation() {
		creatingType = null;
		creationName = '';
		creationError = null;
	}

	async function commitCreation() {
		const trimmed = creationName.trim();
		if (!trimmed) {
			creationError = m.file_tree_name_empty();
			await tick();
			creationInputRef?.focus();
			return;
		}
		if (trimmed.includes('/') || trimmed.includes('\\')) {
			creationError = m.file_tree_name_slashes();
			await tick();
			creationInputRef?.focus();
			return;
		}
		const wasDir = creatingType === 'dir';
		const provisional = provisionalEntry(relPath, trimmed, wasDir);
		creationError = null;
		// TM-9: l'editor inline si chiude al gesto e la voce compare subito;
		// `tree_read` la riconcilia, un errore la toglie e riapre il campo.
		creatingType = null;
		creationName = '';
		entries = withProvisionalEntry(entries, provisional);
		try {
			if (wasDir) {
				await invoke('path_create_directory', {
					projectPath,
					parentRel: relPath,
					name: trimmed
				});
			} else {
				const res = await invoke<{ name: string; path: string; is_dir: boolean }>('path_create_file', {
					projectPath,
					parentRel: relPath,
					name: trimmed
				});
				if (res?.path && onFileSelect) {
					onFileSelect(res.path);
				}
			}
			await loadEntries(true);
			window.dispatchEvent(new CustomEvent('git-status-refresh'));
		} catch (err) {
			entries = withoutEntryPath(entries, provisional.path);
			creatingType = wasDir ? 'dir' : 'file';
			creationName = trimmed;
			creationError = String(err);
			await tick();
			creationInputRef?.focus();
		}
	}

	function handleCreationKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			cancelCreation();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			void commitCreation();
		}
	}

	function handleCreationBlur() {
		if (!creationError && creationName.trim() === '') {
			cancelCreation();
		}
	}

	// Rinomina inline
	async function startRename() {
		if (isDirty) return;
		trashError = null;
		isRenaming = true;
		renameValue = name;
		renameError = null;
		await tick();
		if (renameInputRef) {
			renameInputRef.focus();
			const lastDot = name.lastIndexOf('.');
			if (!isDir && lastDot > 0) {
				renameInputRef.setSelectionRange(0, lastDot);
			} else {
				renameInputRef.select();
			}
		}
	}

	function cancelRename() {
		isRenaming = false;
		renameValue = '';
		renameError = null;
	}

	async function commitRename() {
		const trimmed = renameValue.trim();
		if (!trimmed) {
			renameError = m.file_tree_name_empty();
			await tick();
			renameInputRef?.focus();
			return;
		}
		if (trimmed === name) {
			cancelRename();
			return;
		}
		if (trimmed.includes('/') || trimmed.includes('\\')) {
			renameError = m.file_tree_name_slashes();
			await tick();
			renameInputRef?.focus();
			return;
		}
		renameError = null;
		// TM-9: il campo si chiude subito e la riga mostra il nuovo nome; la
		// rilettura del genitore la riconcilia, l'errore la riporta indietro.
		optimisticFrom = name;
		optimisticName = trimmed;
		isRenaming = false;
		renameValue = '';
		try {
			const res = await invoke<{ name: string; path: string; is_dir: boolean }>('path_rename', {
				projectPath,
				rel: relPath,
				newName: trimmed
			});
			const oldRel = relPath;
			const newRel = res?.path || renameTargetRel(relPath, trimmed);

			if (parentRefresh) {
				await parentRefresh();
			}
			onPathRenamed?.(oldRel, newRel, isDir);
			window.dispatchEvent(new CustomEvent('git-status-refresh'));
		} catch (err) {
			optimisticName = null;
			isRenaming = true;
			renameValue = trimmed;
			renameError = String(err);
			await tick();
			renameInputRef?.focus();
		}
	}

	function handleRenameKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			cancelRename();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			void commitRename();
		}
	}

	function handleRenameBlur() {
		if (!renameError && (renameValue.trim() === '' || renameValue.trim() === name)) {
			cancelRename();
		}
	}

	function trashOutro(node: HTMLElement): TransitionConfig {
		if (!trashedFile || motionReduced()) return { duration: 0 };
		const height = node.offsetHeight;
		return {
			duration: 240,
			css: (_t, elapsed) => {
				const strike = Math.min(elapsed / 0.29, 1);
				const close = revealEase(Math.max(0, (elapsed - 0.4) / 0.6));
				return `--trash-strike: ${strike}; height: ${height * (1 - close)}px; opacity: ${1 - close}`;
			}
		};
	}

	// Cestino
	async function trashItem() {
		if (isDirty || trashing) return;
		trashError = null;
		// TM-9: il gesto si vede subito sulla riga (grigia), poi parte il cestino.
		trashing = true;
		try {
			await invoke('path_trash', { projectPath, rel: relPath });
			trashedFile = !isDir;
			trashError = null;
			if (parentRefresh) {
				await parentRefresh();
			}
			onPathTrashed?.(relPath, isDir);
			window.dispatchEvent(new CustomEvent('git-status-refresh'));
		} catch (err) {
			trashError = typeof err === 'string' ? err : (err instanceof Error ? err.message : String(err));
		} finally {
			trashing = false;
		}
	}

	// Costruzione dei menu contestuali
	function openFileMenu(event: MouseEvent) {
		const fullPath = joinProjectPath(projectPath, relPath);
		const revealLabel = REVEAL_LABEL;

		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.file_tree_menu_open(),
				icon: IconFile,
				run: () => onFileSelect?.(relPath)
			}
		];

		if (fileStatus && onFileDiff) {
			items.push({
				kind: 'item',
				label: m.file_tree_menu_git_diff(),
				icon: IconGitBranch,
				run: () => onFileDiff?.(relPath)
			});
		}

		if (copyCompare.canCompareWorkspace(projectPath, backend.machine)) {
			items.push({
				kind: 'item',
				label: m.compare_menu_file(),
				icon: IconDiff,
				run: () => void copyCompare.openFor(projectPath, relPath, backend.machine)
			});
		}
		items.push({
			kind: 'item',
			label: m.tray_menu_send_file(),
			icon: IconSend,
			run: () => openTraySendProjectFile(backend.machine, projectPath, relPath, name)
		});

		items.push(
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_copy_rel_path(),
				icon: IconCopy,
				run: () => void copyText(relPath)
			},
			{
				kind: 'item',
				label: m.file_tree_menu_copy_full_path(),
				icon: IconCopy,
				run: () => void copyText(fullPath)
			},
			{
				kind: 'item',
				label: revealLabel,
				icon: IconExternalLink,
				run: () => revealPath(relPath)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_rename(),
				icon: IconRename,
				disabled: isDirty,
				hint: isDirty ? m.ui_filetree_salva_le_modifiche_prima_di_rinominare_60a1() : undefined,
				run: () => void startRename()
			},
			{
				kind: 'item',
				label: m.file_tree_menu_trash(),
				icon: IconTrash,
				danger: true,
				disabled: isDirty,
				hint: isDirty ? m.ui_filetree_salva_le_modifiche_prima_di_eliminare_9cd7() : undefined,
				run: () => void trashItem()
			}
		);

		contextMenu.open(event, {
			label: m.file_tree_menu_file_label({ name }),
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}

	function openFolderMenu(event: MouseEvent) {
		const fullPath = joinProjectPath(projectPath, relPath);
		const revealLabel = REVEAL_LABEL;

		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.file_tree_menu_new_file(),
				icon: IconNewFile,
				run: () => void startCreation('file')
			},
			{
				kind: 'item',
				label: m.file_tree_menu_new_folder(),
				icon: IconNewFolder,
				run: () => void startCreation('dir')
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_refresh(),
				icon: IconRefresh,
				run: () => void loadEntries(true)
			},
			{
				kind: 'item',
				label: m.file_tree_menu_open_terminal(),
				icon: IconTerminal,
				run: () => void openInTerminal(relPath)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_copy_rel_path(),
				icon: IconCopy,
				run: () => void copyText(relPath)
			},
			{
				kind: 'item',
				label: m.file_tree_menu_copy_full_path(),
				icon: IconCopy,
				run: () => void copyText(fullPath)
			},
			{
				kind: 'item',
				label: revealLabel,
				icon: IconFolderOpen,
				run: () => revealPath(relPath)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_rename(),
				icon: IconRename,
				disabled: isDirty,
				hint: isDirty ? m.ui_filetree_salva_le_modifiche_prima_di_rinominare_60a1() : undefined,
				run: () => void startRename()
			},
			{
				kind: 'item',
				label: m.file_tree_menu_trash(),
				icon: IconTrash,
				danger: true,
				disabled: isDirty,
				hint: isDirty ? m.ui_filetree_salva_le_modifiche_prima_di_eliminare_9cd7() : undefined,
				run: () => void trashItem()
			}
		];

		contextMenu.open(event, {
			label: m.ui_filetree_cartella_value1_7a84({ value1: name }),
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}

	function openRootMenu(event: MouseEvent) {
		const revealLabel = REVEAL_LABEL;

		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.file_tree_menu_new_file(),
				icon: IconNewFile,
				run: () => void startCreation('file')
			},
			{
				kind: 'item',
				label: m.file_tree_menu_new_folder(),
				icon: IconNewFolder,
				run: () => void startCreation('dir')
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_refresh(),
				icon: IconRefresh,
				run: () => void refreshRoot()
			},
			{
				kind: 'item',
				label: m.file_tree_menu_copy_full_path(),
				icon: IconCopy,
				run: () => void copyText(projectPath)
			},
			{
				kind: 'item',
				label: revealLabel,
				icon: IconFolderOpen,
				run: () => revealPath('')
			},
			{
				kind: 'item',
				label: m.file_tree_menu_open_terminal(),
				icon: IconTerminal,
				run: () => void openInTerminal('')
			}
		];

		contextMenu.open(event, {
			label: m.file_tree_menu_project_label({ name }),
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}

	function handleRowContextMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		if (level === 0) {
			openRootMenu(event);
		} else if (isDir) {
			openFolderMenu(event);
		} else {
			openFileMenu(event);
		}
	}

	function handleRootContainerContextMenu(event: MouseEvent) {
		if (contextMenu.isOpen) return;
		event.preventDefault();
		event.stopPropagation();
		openRootMenu(event);
	}

	// Icona e tinta per linguaggio, come le icone di VS Code: la forma separa
	// la famiglia (codice, dati, config, media), la tinta il linguaggio. Le
	// tinte usano la rampa d'inchiostro dei progetti, che `applyAnchors`
	// abbassa sui temi chiari, cosi' restano leggibili su ogni sfondo.
	type FileKind = { icon: typeof IconFile; hue: number | null };
	const kind = (icon: typeof IconFile, hue: number | null = null): FileKind => ({ icon, hue });
	const PLAIN = kind(IconFile);
	const KINDS = {
		text: kind(IconFileText),
		markdown: kind(IconFileText, 230),
		pdf: kind(IconFileText, 25),
		json: kind(IconFileBraces, 90),
		npm: kind(IconFileBraces, 25),
		ts: kind(IconFileCode, 245),
		js: kind(IconFileCode, 95),
		svelte: kind(IconFileCode, 35),
		vue: kind(IconFileCode, 155),
		markup: kind(IconFileCode, 50),
		css: kind(IconFileCode, 215),
		sass: kind(IconFileCode, 350),
		rust: kind(IconFileCode, 55),
		python: kind(IconFileCode, 265),
		go: kind(IconFileCode, 200),
		csharp: kind(IconFileCode, 150),
		vb: kind(IconFileCode, 300),
		cfamily: kind(IconFileCode, 260),
		jvm: kind(IconFileCode, 30),
		ruby: kind(IconFileCode, 15),
		php: kind(IconFileCode, 285),
		xml: kind(IconFileCode, 65),
		shell: kind(IconFileTerminal, 140),
		config: kind(IconFileCog, 290),
		git: kind(IconFileCog, 30),
		lock: kind(IconFileLock),
		image: kind(IconFileImage, 310),
		svg: kind(IconFileImage, 80),
		audio: kind(IconFileMusic, 330),
		video: kind(IconFileVideo, 330),
		archive: kind(IconFileArchive, 75),
		data: kind(IconDatabase, 190),
		sheet: kind(IconFileSpreadsheet, 150)
	} satisfies Record<string, FileKind>;
	const byExt = (k: FileKind, exts: string[]) => exts.map((ext) => [ext, k] as const);
	const EXT_KINDS = new Map<string, FileKind>([
		...byExt(KINDS.text, ['txt', 'log', 'rst']),
		...byExt(KINDS.markdown, ['md', 'markdown', 'mdx']),
		...byExt(KINDS.pdf, ['pdf']),
		...byExt(KINDS.json, ['json', 'jsonc', 'json5']),
		...byExt(KINDS.ts, ['ts', 'tsx', 'mts', 'cts']),
		...byExt(KINDS.js, ['js', 'jsx', 'mjs', 'cjs']),
		...byExt(KINDS.svelte, ['svelte']),
		...byExt(KINDS.vue, ['vue']),
		...byExt(KINDS.markup, ['html', 'htm', 'aspx', 'ascx', 'master', 'asmx', 'ashx', 'cshtml', 'razor']),
		...byExt(KINDS.css, ['css']),
		...byExt(KINDS.sass, ['scss', 'sass', 'less']),
		...byExt(KINDS.rust, ['rs']),
		...byExt(KINDS.python, ['py', 'pyi', 'ipynb']),
		...byExt(KINDS.go, ['go']),
		...byExt(KINDS.csharp, ['cs', 'csx']),
		...byExt(KINDS.vb, ['vb', 'vbs']),
		...byExt(KINDS.cfamily, ['c', 'h', 'cpp', 'cc', 'hpp', 'm', 'mm', 'swift']),
		...byExt(KINDS.jvm, ['java', 'kt', 'kts', 'scala', 'gradle']),
		...byExt(KINDS.ruby, ['rb']),
		...byExt(KINDS.php, ['php']),
		...byExt(KINDS.xml, ['xml', 'xaml', 'plist', 'resx']),
		...byExt(KINDS.shell, ['sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1']),
		...byExt(KINDS.config, [
			'toml', 'yaml', 'yml', 'ini', 'conf', 'cfg', 'config', 'env', 'props', 'targets',
			'csproj', 'vbproj', 'sln', 'editorconfig'
		]),
		...byExt(KINDS.lock, ['lock', 'lockb']),
		...byExt(KINDS.image, ['png', 'jpg', 'jpeg', 'gif', 'ico', 'icns', 'webp', 'bmp', 'avif']),
		...byExt(KINDS.svg, ['svg']),
		...byExt(KINDS.audio, ['mp3', 'wav', 'ogg', 'flac', 'm4a']),
		...byExt(KINDS.video, ['mp4', 'mov', 'webm', 'mkv', 'avi']),
		...byExt(KINDS.archive, ['zip', 'tar', 'gz', 'tgz', '7z', 'rar']),
		...byExt(KINDS.data, ['sql', 'db', 'sqlite', 'sqlite3', 'mdf']),
		...byExt(KINDS.sheet, ['csv', 'tsv', 'xls', 'xlsx'])
	]);
	// Nomi che contano piu' dell'estensione (package-lock.json e' un lock, non JSON).
	const NAME_KINDS = new Map<string, FileKind>([
		['package.json', KINDS.npm],
		['package-lock.json', KINDS.lock],
		['.gitignore', KINDS.git],
		['.gitattributes', KINDS.git],
		['.gitmodules', KINDS.git],
		['dockerfile', KINDS.config],
		['makefile', KINDS.shell]
	]);

	function fileKind(filename: string): FileKind {
		const lower = filename.toLowerCase();
		const named = NAME_KINDS.get(lower);
		if (named) return named;
		const dot = lower.lastIndexOf('.');
		if (dot === -1) return PLAIN;
		return EXT_KINDS.get(lower.slice(dot + 1)) ?? PLAIN;
	}
	function getParentDirectory(path: string): string {
		const lastSlash = path.lastIndexOf('/');
		if (lastSlash > 0) {
			return path.substring(0, lastSlash);
		}
		return '';
	}

	async function executeSearch(q: string) {
		const trimmed = q.trim();
		if (!trimmed || !projectPath) {
			searchResults = [];
			searchLoading = false;
			searchError = null;
			selectedSearchIndex = 0;
			return;
		}

		const token = ++searchRequestToken;
		searchLoading = true;
		searchError = null;

		try {
			const results = await invoke<FileSearchResult[]>('project_files_search', {
				projectPath,
				query: trimmed,
				limit: 150
			});
			if (token === searchRequestToken) {
				searchResults = results;
				searchLoading = false;
				selectedSearchIndex = 0;
			}
		} catch (err) {
			if (token === searchRequestToken) {
				searchError = String(err);
				searchLoading = false;
				searchResults = [];
			}
		}
	}

	function handleSearchInput(e: Event) {
		const val = (e.target as HTMLInputElement).value;
		searchQuery = val;
		if (searchTimer !== null) window.clearTimeout(searchTimer);
		if (!val.trim()) {
			searchResults = [];
			searchLoading = false;
			searchError = null;
			selectedSearchIndex = 0;
			return;
		}
		searchTimer = window.setTimeout(() => {
			searchTimer = null;
			void executeSearch(val);
		}, 150);
	}

	function resetSearch() {
		searchQuery = '';
		if (searchTimer !== null) {
			window.clearTimeout(searchTimer);
			searchTimer = null;
		}
		searchResults = [];
		searchLoading = false;
		searchError = null;
		selectedSearchIndex = 0;
	}

	function clearSearch() {
		resetSearch();
		searchInputRef?.focus();
	}

	function handleSelectSearchResult(res: FileSearchResult) {
		if (res.is_dir) {
			clearSearch();
		} else if (onFileSelect) {
			onFileSelect(res.path);
		}
	}

	function renderHighlightedText(text: string, indices: number[]): { text: string; match: boolean }[] {
		if (!indices || indices.length === 0) {
			return [{ text, match: false }];
		}
		const matchSet = new Set(indices);
		const segments: { text: string; match: boolean }[] = [];
		const chars = Array.from(text);
		let currentSegment = '';
		let currentIsMatch = false;

		for (let i = 0; i < chars.length; i++) {
			const isMatch = matchSet.has(i);
			if (i === 0) {
				currentSegment = chars[i];
				currentIsMatch = isMatch;
			} else if (isMatch === currentIsMatch) {
				currentSegment += chars[i];
			} else {
				segments.push({ text: currentSegment, match: currentIsMatch });
				currentSegment = chars[i];
				currentIsMatch = isMatch;
			}
		}
		if (currentSegment) {
			segments.push({ text: currentSegment, match: currentIsMatch });
		}
		return segments;
	}

	function handleSearchKeyDown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (searchResults.length > 0) {
				selectedSearchIndex = 0;
				const firstRow = document.querySelector<HTMLButtonElement>('.search-result-row');
				firstRow?.focus();
			}
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (searchResults.length > 0) {
				const target = searchResults[selectedSearchIndex] || searchResults[0];
				handleSelectSearchResult(target);
			}
		} else if (e.key === 'Escape') {
			if (searchQuery) {
				e.preventDefault();
				clearSearch();
			}
		}
	}

	function handleSearchResultKeyDown(e: KeyboardEvent, index: number, res: FileSearchResult) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (index < searchResults.length - 1) {
				selectedSearchIndex = index + 1;
				const next = (e.currentTarget as HTMLElement).nextElementSibling as HTMLButtonElement | null;
				next?.focus();
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (index > 0) {
				selectedSearchIndex = index - 1;
				const prev = (e.currentTarget as HTMLElement).previousElementSibling as HTMLButtonElement | null;
				prev?.focus();
			} else {
				searchInputRef?.focus();
			}
		} else if (e.key === 'Home') {
			e.preventDefault();
			selectedSearchIndex = 0;
			const first = (e.currentTarget as HTMLElement).parentElement?.firstElementChild as HTMLButtonElement | null;
			first?.focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			selectedSearchIndex = searchResults.length - 1;
			const last = (e.currentTarget as HTMLElement).parentElement?.lastElementChild as HTMLButtonElement | null;
			last?.focus();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			handleSelectSearchResult(res);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			clearSearch();
		}
	}

	function handleSearchResultContextMenu(event: MouseEvent, res: FileSearchResult) {
		event.preventDefault();
		event.stopPropagation();

		const fullPath = joinProjectPath(projectPath, res.path);
		const revealLabel = REVEAL_LABEL;
		const resStatus = statusForResult(res.path, res.is_dir);

		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.file_tree_menu_open(),
				icon: IconFile,
				run: () => onFileSelect?.(res.path)
			}
		];

		if (resStatus && onFileDiff) {
			items.push({
				kind: 'item',
				label: m.file_tree_menu_git_diff(),
				icon: IconGitBranch,
				run: () => onFileDiff?.(res.path)
			});
		}

		if (!res.is_dir) {
			if (copyCompare.canCompareWorkspace(projectPath, backend.machine)) {
				items.push({
					kind: 'item',
					label: m.compare_menu_file(),
					icon: IconDiff,
					run: () => void copyCompare.openFor(projectPath, res.path, backend.machine)
				});
			}
			items.push({
				kind: 'item',
				label: m.tray_menu_send_file(),
				icon: IconSend,
				run: () => openTraySendProjectFile(backend.machine, projectPath, res.path, res.name)
			});
		}

		items.push(
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_copy_rel_path(),
				icon: IconCopy,
				run: () => void copyText(res.path)
			},
			{
				kind: 'item',
				label: m.file_tree_menu_copy_full_path(),
				icon: IconCopy,
				run: () => void copyText(fullPath)
			},
			{
				kind: 'item',
				label: revealLabel,
				icon: IconExternalLink,
				run: () => revealPath(res.path)
			}
		);

		if (res.is_dir) {
			items.push({
				kind: 'item',
				label: m.file_tree_menu_open_terminal(),
				icon: IconTerminal,
				run: () => void openInTerminal(res.path)
			});
		}

		contextMenu.open(event, {
			label: `${res.is_dir ? m.ui_filetree_cartella_ee2c() : m.ui_filetree_file_8635()}: ${res.name}`,
			items,
			invoker: event.currentTarget as HTMLElement
		});
	}
</script>
{#snippet typeIcon(fileName: string, isFolder: boolean = false, isExp: boolean = false)}
	{@const k = isFolder ? null : fileKind(fileName)}
	{@const Icon = k ? k.icon : (isExp ? IconFolderOpen : IconFolder)}
	<span
		class="type-icon"
		class:folder={isFolder}
		class:tinted={k?.hue != null}
		style:--ft-h={k?.hue ?? undefined}
		aria-hidden="true"
	><Icon /></span>
{/snippet}

<!-- Spazio della freccia per i file: allinea il loro nome a quello delle cartelle sorelle. -->
{#snippet twistie(isFolder: boolean, isExp: boolean)}
	{#if isFolder}
		<span class="arrow-icon" class:expanded={isExp}><IconChevronRight /></span>
	{:else}
		<span class="arrow-icon" aria-hidden="true"></span>
	{/if}
{/snippet}

<!-- Il nodo radice intercetta solo lo spazio vuoto; righe e pulsanti mantengono i propri ruoli. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="tree-node"
	class:tree-root={level === 0}
	bind:this={nodeEl}
	out:trashOutro|global
	role={level === 0 && !searchQuery.trim() ? "tree" : undefined}
	aria-label={level === 0 ? m.l10n_cmp_filetree_aria({ name }) : undefined}
	tabindex={level === 0 && !searchQuery.trim() ? -1 : undefined}
	onkeydown={level === 0 && !searchQuery.trim() ? handleTreeKeyDown : undefined}
	oncontextmenu={level === 0 && !searchQuery.trim() ? handleRootContainerContextMenu : undefined}
>
	{#if level === 0}
		<!-- Barra di ricerca file sempre visibile in cima al pannello FILE -->
		<div class="tree-search-bar">
			<div class="search-input-wrapper">
				{#if searchLoading}
					<span class="search-icon" aria-hidden="true"><StatusMark status="running" /></span>
				{:else}
					<span class="search-icon" aria-hidden="true">
						<IconSearch />
					</span>
				{/if}
				<input
					bind:this={searchInputRef}
					type="search"
					class="search-input"
					value={searchQuery}
					oninput={handleSearchInput}
					onkeydown={handleSearchKeyDown}
					placeholder={m.file_tree_search_placeholder()}
					aria-label={m.file_tree_search_aria()}
					aria-controls="file-search-results"
					spellcheck="false"
					autocomplete="off"
				/>
				{#if searchQuery}
					<button
						type="button"
						class="clear-search-btn ui-press"
						onclick={clearSearch}
						aria-label={m.file_tree_clear_search()}
					>
						<IconClose />
					</button>
				{/if}
			</div>
			{#if searchQuery.trim()}
				<div class="search-meta">
					{#if searchLoading}
						<span class="meta-label">{m.file_tree_searching()}</span>
					{:else if searchError}
						<span class="meta-label error">{searchError}</span>
					{:else}
						<span class="meta-label">
							{m.file_tree_found_count({ count: searchResults.length })}
						</span>
					{/if}
				</div>
			{/if}
		</div>
	{/if}

	{#if level === 0 && searchQuery.trim()}
		<!-- Vista Lista Risultati Ricerca -->
		<div class="search-results" id="file-search-results" role="listbox" aria-label={m.file_tree_results_aria()} aria-busy={searchLoading}>
			{#if searchLoading && searchResults.length === 0}
				<div class="search-state loading">
					<StatusMark status="running" />
					<span>{m.ui_filetree_ricerca_file_in_corso_c572()}</span>
				</div>
			{:else if searchError}
				<div class="search-state error" role="alert">
					<span>{searchError}</span>
					<button type="button" class="retry-btn ui-press" onclick={() => void executeSearch(searchQuery)}>{m.file_tree_retry()}</button>
				</div>
			{:else if searchResults.length === 0}
				<div class="search-state empty">
					<span>{m.ui_filetree_nessun_file_corrisponde_a_b494()}<strong>{searchQuery}</strong>"</span>
					<button type="button" class="reset-btn ui-press" onclick={clearSearch}>{m.file_tree_reset_filter()}</button>
				</div>
			{:else}
				{#each searchResults as res, i (res.path)}
					{@const resStatus = statusForResult(res.path, res.is_dir)}
					{@const isSelected = i === selectedSearchIndex}
					{@const parentDir = getParentDirectory(res.path)}
					<button
						type="button"
						role="option"
						aria-selected={isSelected}
						class="search-result-row ui-press"
						class:selected={isSelected}
						class:faint={isPathIgnored(res.path)}
						data-git={resStatus?.toLowerCase()}
						onmouseenter={() => (selectedSearchIndex = i)}
						onclick={() => {
							selectedSearchIndex = i;
							handleSelectSearchResult(res);
						}}
						onkeydown={(e) => handleSearchResultKeyDown(e, i, res)}
						oncontextmenu={(e) => handleSearchResultContextMenu(e, res)}
					>
						{@render typeIcon(res.name, res.is_dir, false)}
						<div class="result-info">
							<span class="result-name">
								{#each renderHighlightedText(res.name, res.name_indices) as seg}
									{#if seg.match}
										<mark class="match">{seg.text}</mark>
									{:else}
										{seg.text}
									{/if}
								{/each}
							</span>
							{#if parentDir}
								<span class="result-path" title={res.path}>
									{parentDir}
								</span>
							{/if}
						</div>
						{#if resStatus}
							<GitStatusMark status={resStatus} description={getStatusTitle(resStatus, res.is_dir)} />
						{/if}
					</button>
				{/each}
			{/if}
		</div>
	{:else}
		{#if isRenaming}
			<div class="tree-row inline-edit-row" style="padding-left: {level * 12 + 8}px;">
				{@render twistie(isDir, expanded)}
				{#if isDir}
					{@render typeIcon('folder', true, expanded)}
				{:else}
					{@render typeIcon(renameValue || name, false, false)}
				{/if}
				<form class="inline-form" onsubmit={(e) => { e.preventDefault(); void commitRename(); }}>
					<input
						bind:this={renameInputRef}
						bind:value={renameValue}
						type="text"
						class="inline-input"
						class:has-error={!!renameError}
						onkeydown={handleRenameKeyDown}
						onblur={handleRenameBlur}
						aria-label={m.l10n_cmp_filetree_rename_aria({ name })}
					/>
				</form>
			</div>
			{#if renameError}
				<div
					class="inline-error"
					role="alert"
					aria-live="polite"
					style="padding-left: {level * 12 + 28}px;"
				>
					{renameError}
				</div>
			{/if}
		{:else}
			<button
				bind:this={rowEl}
				type="button"
				class="tree-row ui-press"
				class:trashing
				role="treeitem"
				data-tree-key={rowKey}
				aria-level={level + 1}
				aria-setsize={setSize}
				aria-posinset={posInSet}
				aria-expanded={isDir ? expanded : undefined}
				aria-selected={isDir ? undefined : false}
				aria-busy={trashing || undefined}
				tabindex={nav.isActive(rowKey) ? 0 : -1}
				class:faint={isIgnored || isNoisy}
				data-git={level > 0 ? fileStatus?.toLowerCase() : undefined}
				style="padding-left: {level * 12 + 8}px;"
				disabled={trashing}
				onfocus={() => nav.setActive(rowKey)}
				onclick={toggle}
				oncontextmenu={handleRowContextMenu}
			>
				{@render twistie(isDir, expanded)}
				{@render typeIcon(displayName, isDir, expanded)}
				<span class="name"><span class="name-text">{displayName}</span></span>
				{#if fileStatus}
					<GitStatusMark status={fileStatus} description={getStatusTitle(fileStatus, isDir)} dot={isDir} />
				{/if}
			</button>
			{#if trashError}
				<div
					class="inline-error"
					role="alert"
					aria-live="polite"
					style="padding-left: {level * 12 + 28}px;"
				>
					{trashError}
				</div>
			{/if}
			{#if actionNotice}
				<div
					class="inline-notice"
					role="status"
					aria-live="polite"
					style="padding-left: {level * 12 + 28}px;"
				>
					{actionNotice}
				</div>
			{/if}
		{/if}

		{#if isDir && childrenLinger.shown}
			<div
				class={foldAnimated ? `children ${childrenLinger.leaving ? 'tray-out' : 'tray-in'}` : 'children'}
				class:guided={level > 0}
				style:--guide-x="{level * 12 + 14}px"
				role="group"
			>
				<div class="tray-fold-inner">
					{#if creatingType}
						<div class="tree-row inline-edit-row" style="padding-left: {(level + 1) * 12 + 8}px;">
							{@render twistie(creatingType === 'dir', false)}
							{#if creatingType === 'dir'}
								{@render typeIcon('', true, false)}
							{:else}
								{@render typeIcon(creationName, false, false)}
							{/if}
							<form class="inline-form" onsubmit={(e) => { e.preventDefault(); void commitCreation(); }}>
								<input
									bind:this={creationInputRef}
									bind:value={creationName}
									type="text"
									class="inline-input"
									class:has-error={!!creationError}
									placeholder={creatingType === 'dir' ? m.file_tree_input_folder_placeholder() : m.file_tree_input_file_placeholder()}
									onkeydown={handleCreationKeyDown}
									onblur={handleCreationBlur}
									aria-label={creatingType === 'dir' ? m.ui_filetree_nome_nuova_cartella_6114() : m.ui_filetree_nome_nuovo_file_1264()}
								/>
							</form>
						</div>
						{#if creationError}
							<div
								class="inline-error"
								role="alert"
								aria-live="polite"
								style="padding-left: {(level + 1) * 12 + 28}px;"
							>
								{creationError}
							</div>
						{/if}
					{/if}

					{#if loaded}
						{#each entries as entry, i (entry.path)}
							<FileTree
								projectPath={projectPath}
								relPath={entry.path}
								name={entry.name}
								isDir={entry.is_dir}
								level={level + 1}
								posInSet={i + 1}
								setSize={entries.length}
								onFileSelect={onFileSelect}
								onFileDiff={onFileDiff}
								dirtyFilePaths={activeDirtyPaths}
								onPathRenamed={onPathRenamed}
								onPathTrashed={onPathTrashed}
							/>
						{/each}
						{#if entries.length === 0 && !creatingType}
							<div class="empty" style="padding-left: {(level + 1) * 12 + 24}px;">{m.l10n_cmp_filetree_empty_folder()}</div>
						{/if}
					{:else if loadError}
						<div class="load-error" style="padding-left: {(level + 1) * 12 + 24}px;">
							<span class="error-text" title={loadError}>{loadError}</span>
							<button type="button" class="retry-btn ui-press" onclick={() => void loadEntries(true)}>{m.file_tree_retry()}</button>
						</div>
					{:else}
						<div class="loading" style="padding-left: {(level + 1) * 12 + 24}px;">
							<StatusMark status="running" />
							<span>{m.common_loading()}</span>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	{/if}
</div>

<style>
	.tree-node {
		overflow: hidden;
		outline: none;
	}
	.tree-node.tree-root {
		min-height: 100%;
		display: flex;
		flex-direction: column;
		flex: 1;
	}

	.tree-row {
		display: flex;
		align-items: center;
		width: 100%;
		height: 22px;
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		cursor: pointer;
		text-align: left;
		padding-right: var(--space-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		gap: 4px;
	}

	/* L'hover e' il passaggio del puntatore, il fuoco e' la riga su cui si sta
	   lavorando: il fuoco resta piu' marcato dell'hover, cosi' non si confondono
	   muovendo il mouse mentre si naviga da tastiera. */
	.tree-row:hover {
		background: var(--bg-hover);
	}

	.tree-row:active:not(:disabled) {
		background: var(--bg-active);
	}

	.tree-row:focus-visible {
		background: var(--bg-active);
	}

	/* Le righe vivono dentro contenitori con overflow nascosto: l'anello
	   globale va disegnato all'interno, o verrebbe tagliato sui bordi. */
	.tree-row:focus-visible,
	.search-result-row:focus-visible {
		outline-offset: -2px;
	}

	.inline-edit-row {
		background: var(--bg-hover);
		cursor: default;
	}

	.inline-form {
		display: flex;
		flex: 1;
		min-width: 0;
		height: 100%;
		align-items: center;
	}

	.inline-input {
		width: 100%;
		height: 18px;
		background: var(--bg-sunken);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		padding: 0 4px;
	}

	/* Il campo alto 18 px sta in una riga da 22: l'anello globale da 2 px
	   resta intero solo appoggiato al bordo. */
	.inline-input:focus-visible {
		outline-offset: 0;
	}

	.inline-input.has-error {
		border-color: var(--danger);
	}

	.inline-error {
		color: var(--danger);
		font-size: var(--text-xs);
		padding-top: 2px;
		padding-bottom: 4px;
		padding-right: var(--space-2);
		line-height: 1.2;
		word-break: break-word;
	}

	/* Riscontro breve di riga (copia, apertura nel terminale): stesso posto
	   dell'errore, tinta neutra perche' e' un esito atteso. */
	.inline-notice {
		color: var(--ink-muted);
		font-size: var(--text-xs);
		padding-top: 2px;
		padding-bottom: 4px;
		padding-right: var(--space-2);
		line-height: 1.2;
		word-break: break-word;
	}

	/* Esclusi da .gitignore e cartelle rumorose (bin, obj, node_modules): il
	   nome scende di un gradino senza andare sotto AA, l'icona si spegne. */
	.tree-row.faint,
	.search-result-row.faint .result-name {
		color: var(--ink-faint);
	}

	/* Sotto il puntatore la voce esclusa torna leggibile: lo stato faint resta
	   un'informazione, non un ostacolo alla lettura. */
	.tree-row.faint:hover {
		color: var(--ink-muted);
	}

	.tree-row.faint .type-icon,
	.search-result-row.faint .type-icon {
		opacity: 0.55;
	}

	/* TM-9: mentre il cestino e' in corso la riga si spegne e non riparte. */
	.tree-row.trashing {
		opacity: 0.45;
		cursor: default;
	}

	.arrow-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 12px;
		height: 12px;
		--icon-size: 12px;
		color: var(--ink-muted);
		transition: transform var(--dur-fast) var(--ease-out);
		flex-shrink: 0;
	}

	.arrow-icon.expanded {
		transform: rotate(90deg);
	}

	.type-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		flex-shrink: 0;
		color: var(--ink-muted);
	}

	/* Tinte sulla rampa d'inchiostro dei progetti: stessa luminanza per ogni
	   linguaggio, abbassata sui temi chiari da applyAnchors. */
	.type-icon.tinted {
		color: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--ft-h));
	}

	/* Cartelle neutre: la tinta resta ai file, e l'ambra di --warn sul nome di
	   una cartella modificata non si confonde con quella dell'icona. */
	.type-icon.folder {
		color: var(--ink-muted);
	}

	/* Piegatura dell'albero alla durata delle righe: si apre decine di volte
	   al minuto, e su cartelle grandi il layout per fotogramma dura la meta'. */
	.children {
		--dur-tray: var(--dur-row);
		position: relative;
	}

	/* Guida di rientro sotto la freccia della cartella, come in VS Code: dice a
	   colpo d'occhio dove finisce il contenuto. Sta sopra lo sfondo di hover
	   delle righe e si accende quando il puntatore o il fuoco e' su un figlio. */
	.children.guided::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: var(--guide-x);
		width: 1px;
		background: var(--line-strong);
		pointer-events: none;
		z-index: 1;
	}

	/* I figli sono istanze annidate di FileTree: il compilatore non le vede nel template. */
	.children.guided:has(> .tray-fold-inner > :global(.tree-node > .tree-row:is(:hover, :focus-visible)))::before {
		background: var(--ink-faint);
	}

	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.name-text {
		position: relative;
	}

	.name-text::after {
		content: '';
		position: absolute;
		inset: 50% 0 auto;
		height: 1px;
		background: var(--danger);
		transform: scaleX(var(--trash-strike, 0));
		transform-origin: left;
	}

	/* Decorazioni Git come in VS Code: il nome prende il colore dello stato
	   (le cartelle quello dei file che contengono) e la lettera a destra lo
	   ripete, cosi' lo stato non dipende dal solo colore. Eliminato = barrato. */
	.tree-row[data-git='m'] .name,
	.search-result-row[data-git='m'] .result-name {
		color: var(--warn);
	}

	.tree-row:is([data-git='a'], [data-git='u']) .name,
	.search-result-row:is([data-git='a'], [data-git='u']) .result-name {
		color: var(--success);
	}

	.tree-row:is([data-git='d'], [data-git='c']) .name,
	.search-result-row:is([data-git='d'], [data-git='c']) .result-name {
		color: var(--danger);
	}

	.tree-row[data-git='d'] .name,
	.search-result-row[data-git='d'] .result-name {
		text-decoration: line-through;
	}

	.empty, .loading {
		height: 22px;
		display: flex;
		align-items: center;
		color: var(--ink-faint);
		font-size: var(--text-xs);
	}

	.loading {
		gap: var(--space-2);
	}

	.load-error {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-right: var(--space-2);
		min-height: 22px;
		color: var(--danger);
		font-size: var(--text-xs);
	}

	.load-error .error-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
		min-width: 0;
	}

	.load-error .retry-btn {
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		padding: 1px 6px;
		cursor: pointer;
		flex-shrink: 0;
	}

	.load-error .retry-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	/* Barra di ricerca file */
	.tree-search-bar {
		padding: var(--space-2) var(--space-2) var(--space-1);
		display: flex;
		flex-direction: column;
		gap: 4px;
		background: var(--bg-base);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	/* Nessun riquadro: tutta la fascia sopra l'albero e' il campo di ricerca. */
	.search-input-wrapper {
		position: relative;
		display: flex;
		align-items: center;
		width: 100%;
		height: 26px;
		background: transparent;
		border: none;
		color: var(--ink);
		padding: 0 6px;
		gap: 6px;
		cursor: text;
		border-radius: var(--radius-md);
		transition: background-color var(--dur-gesture) var(--ease-out),
			box-shadow var(--dur-gesture) var(--ease-out);
	}

	/* La ricerca dice dove si sta scrivendo senza spostare l'albero. */
	.search-input-wrapper:focus-within {
		background: var(--bg-hover);
		box-shadow: inset 0 0 0 1px var(--brand);
	}

	.search-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--ink-faint);
		--icon-size: 13px;
		flex-shrink: 0;
	}

	.search-input {
		flex: 1;
		min-width: 0;
		height: 100%;
		background: transparent;
		border: none;
		outline: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		padding: 0;
	}

	.search-input::placeholder {
		color: var(--ink-faint);
	}

	.search-input::-webkit-search-decoration,
	.search-input::-webkit-search-cancel-button,
	.search-input::-webkit-search-results-button,
	.search-input::-webkit-search-results-decoration {
		display: none;
	}

	.clear-search-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		--icon-size: 12px;
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: var(--ink-faint);
		cursor: pointer;
		flex-shrink: 0;
	}

	.clear-search-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.clear-search-btn:active {
		background: var(--bg-active);
		color: var(--ink);
	}

	.search-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 2px;
	}

	.meta-label {
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
	}

	.meta-label.error {
		color: var(--danger);
	}

	/* Lista Risultati Ricerca */
	.search-results {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: hidden;
		padding: 4px 0;
	}

	.search-result-row {
		display: flex;
		align-items: center;
		width: 100%;
		min-height: 28px;
		padding: 3px var(--space-2);
		background: transparent;
		border: none;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-body);
		cursor: pointer;
		text-align: left;
		gap: 6px;
	}

	.search-result-row:hover,
	.search-result-row:focus-visible {
		background: var(--bg-hover);
	}

	/* La voce scelta resta distinta dall'hover, come nei menu. */
	.search-result-row.selected {
		background: var(--bg-active);
	}

	.search-result-row:active {
		background: var(--bg-active);
	}

	.result-info {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		line-height: 1.2;
	}

	.result-name {
		font-size: var(--text-body);
		color: var(--ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.result-path {
		font-size: var(--text-meta);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Lettere trovate come nelle palette: sottolineatura --warn da 2 px. */
	mark.match {
		background: transparent;
		color: inherit;
		font-weight: 700;
		text-decoration: underline 2px var(--warn);
		text-underline-offset: 2px;
	}


	.search-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: var(--space-4) var(--space-2);
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		text-align: center;
	}

	.search-state.error {
		color: var(--danger);
	}

	.search-state .reset-btn,
	.search-state .retry-btn {
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		color: var(--ink);
		font-size: var(--text-caption);
		padding: 3px 8px;
		cursor: pointer;
	}

	.search-state .reset-btn:hover,
	.search-state .retry-btn:hover {
		background: var(--bg-hover);
	}

	.load-error .retry-btn:active,
	.search-state .reset-btn:active,
	.search-state .retry-btn:active {
		background: var(--bg-active);
	}
</style>
