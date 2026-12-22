<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
	import { flip } from 'svelte/animate';
	import { selectionRail } from '#lib/ui/selectionRail.ts';
	import { revealEase } from '#lib/agent/motion.ts';
	import * as monaco from 'monaco-editor';
	import {
		disposeFileModel,
		getCurrentFileContent,
		getEditorInstance,
		openFileModel,
		revealLineInEditor,
		createDiffEditorInstance,
		updateGutterDecorations,
		applyEditorSettings,
		clearGutterDebounce,
		scheduleGutterDecorations,
		getAttachedLines,
		dissolveChangedLines,
		updateFileModelContent,
		getSymbolAtCursor,
		type ReadingShift
	} from './monaco';
	import { classifyFileReadFailure, decideFileReload } from './fileReloadDecision';
	import { languageForFile } from './languages';
	import type { EditorDiffRequest } from './editorDiffRequest';
	import { LOCAL_MACHINE, type UnlistenFn } from '#lib/backend/ipc.ts';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { machineFeedback } from '#lib/stores/machineFeedback.svelte.ts';
	const backend = useProjectBackend();
	const { invoke, listen } = backend;
	import { registerSnapshot, pendingSwitch, switchSnapshot, dissolve } from '#lib/switchDissolve.ts';
	import { perfSpan } from '#lib/perf.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import ImageViewer from './ImageViewer.svelte';
	import PdfViewer from './PdfViewer.svelte';
	import SvgPreview from './SvgPreview.svelte';
	import Markdown from '#lib/agent/components/Markdown.svelte';
	import Segmented, { type SegmentedOption } from '#lib/ui/Segmented.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import { lexMarkdown } from '#lib/agent/markdown.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { renderMermaidSvg, isMermaidFileName, computeMermaidPreviewState } from '#lib/mermaidSvg.ts';
	import { onThemeChange } from '#lib/theme.ts';
	import { projectStore, joinProjectPath, isWindows, pathKey, normalizeProjectPath } from '#lib/stores/projects.svelte.ts';
	import { IS_MAC, REVEAL_LABEL } from '#lib/utils/platform.ts';
	import { revealItemInDir } from '@tauri-apps/plugin-opener';
	import { contextMenu, type ContextMenuEntry } from '#lib/contextMenu.svelte.ts';
	import { getDirtyFilesForProject, registerEditorDirty, registerEditorSaveAll } from './editorActivity.svelte.ts';
	import {
		IconCheck,
		IconChevronLeft,
		IconChevronRight,
		IconClose,
		IconCloseOthers,
		IconCopy,
		IconCut,
		IconDiff,
		IconFolderOpen,
		IconPaste,
		IconRedo,
		IconSave,
		IconSearch,
		IconSend,
		IconSelectAll,
		IconUndo,
		IconViewCode,
		IconViewPreview,
		IconViewSplit,
		IconZoomIn,
		IconZoomOut
	} from '#lib/icons.ts';

	let {
		projectPath,
		filePaths,
		filePath,
		onFileSaved,
		openFileRequest,
		editorDiffRequest,
		onPreviewRequest,
		onDirtyFilesChange,
		onAskAgent,
		onFindUsages,
		readOnly = false,
		headerExtra
	} = $props<{
		projectPath: string;
		filePaths: string[];
		filePath: string | null;
		onFileSaved?: () => void;
		openFileRequest?: { filePath: string; line: number | null; id: number } | null;
		editorDiffRequest?: EditorDiffRequest | null;
		onPreviewRequest?: (filePath: string) => void;
		onDirtyFilesChange?: (paths: string[]) => void;
		/** Porta al composer, che ha gia' il riferimento alla selezione (EDC-003). */
		onAskAgent?: () => void;
		/** Cerca un nome nel progetto (EDC-004); assente dove manca l'albero. */
		onFindUsages?: (name: string, origin: { path: string; line: number }) => void;
		readOnly?: boolean;
		/** Controlli extra nella testata (es. Fissa della colonna locale, R-MI-96). */
		headerExtra?: Snippet;
	}>();
	function isSandboxPreviewable(path: string): boolean {
		return ['html', 'htm', 'jsx', 'tsx'].includes(path.split('.').pop()?.toLowerCase() || '');
	}

	type FileLoadError = 'too_large' | 'binary' | 'generic' | 'deleted' | 'unverified';

	interface FileState {
		initialContent: string;
		gitHeadContent: string | null;
		currentText: string;
		decorationIds: string[];
		checkAfterSave?: boolean;
	}

	/** `code` mostra solo Monaco, `split` Monaco piu' anteprima, `preview` solo
	 *  l'anteprima. Vale solo per i tipi con anteprima (markdown, SVG). */
	type ViewMode = 'code' | 'split' | 'preview';

	const fileStates = new Map<string, FileState>();
	const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp', 'ico'];

	let editorRoot = $state<HTMLElement>();
	let container = $state<HTMLElement>();
	let diffContainer = $state<HTMLElement>();
	let splitContainer = $state<HTMLElement>();
	// I modelli Monaco sopravvivono allo smontaggio della superficie.
	// Anche una scheda in secondo piano va protetta prima di riattivarla.
	const mountedRoot = untrack(() => projectPath);
	let dirtyFiles = $state<Record<string, boolean>>(Object.fromEntries(
		getDirtyFilesForProject(mountedRoot).map(path => [fileKey(mountedRoot, path), true])
	));
	/** TM-9: `file_write` in corso per scheda; il segno resta finche' non risolve. */
	let savingFiles = $state<Record<string, boolean>>({});
	let diskConflicts = $state<Record<string, { diskContent: string }>>({});
	/** Schede con contenuto in memoria ma stato su disco non verificabile (EXT-011). */
	let unverifiedFiles = $state<Record<string, boolean>>({});
	/** Spostamenti da mostrare, per scheda: quello di un file in secondo piano
	 *  aspetta che lo si guardi (EDC-002). */
	let readingShifts = $state<Record<string, ReadingShift>>({});
	const SHIFT_NOTICE_MS = 6000;

	function noteShift(key: string, shift: ReadingShift | null) {
		if (!shift) return;
		// Piu' modifiche di fila: conta lo spostamento complessivo.
		const delta = (readingShifts[key]?.delta ?? 0) + shift.delta;
		const removed = shift.removed ?? readingShifts[key]?.removed ?? null;
		const { [key]: _, ...rest } = readingShifts;
		readingShifts = delta !== 0 || removed ? { ...rest, [key]: { delta, removed } } : rest;
	}

	const activeShift = $derived(filePath ? (readingShifts[fileKey(projectPath, filePath)] ?? null) : null);

	$effect(() => {
		if (!activeShift || !filePath) return;
		const key = fileKey(projectPath, filePath);
		const timer = setTimeout(() => {
			const { [key]: _, ...rest } = readingShifts;
			readingShifts = rest;
		}, SHIFT_NOTICE_MS);
		return () => clearTimeout(timer);
	});

	let saveError = $state<string | null>(null);
	let loadErrors = $state<Record<string, FileLoadError>>({});
	let loadedKey: string | null = null;
	let requestedKey: string | null = null;
	let handledOpenFileRequest = 0;
	let pendingDiffFile: string | null = null;
	let handledEditorDiffRequest = 0;
	// Contenuto "prima" e "dopo" del diff attivo: working = HEAD vs disco,
	// commit = genitore del commit vs commit, base = merge-base vs cartella o
	// cima del ramo. Null quando il diff non e' di tipo commit/base.
	// Sono stato reattivo: i contenuti arrivano da git mentre il riquadro e'
	// gia' montato e devono sostituire il confronto provvisorio.
	let diffOriginalOverride = $state<string | null>(null);
	let diffModifiedOverride = $state<string | null>(null);
	/** Diff rispetto a una base richiesto e in caricamento (scheda compresa). */
	let baseDiffLoading = false;
	/** Contenuti pronti per la scheda richiesta: il riquadro si apre appena e' attiva. */
	let baseDiffReady = $state<{ projectPath: string; path: string } | null>(null);
	/** Ogni richiesta di diff base ha un id: una risposta lenta di A non deve
	 *  sovrascrivere il diff chiesto dopo (B, o un confronto con HEAD). */
	let baseDiffRequestId = 0;
	let loading = $state(false);
	let showDiff = $state(false);

	let savedKey = $state<string | null>(null);
	let savedTimer: ReturnType<typeof setTimeout>;
	let gitHeadContent = $state<string | null>(null);
	let currentText = $state('');
	let diffEditorInstance: any = null;
	let editor: any = null;

	let splitPercent = $state(50);
	let isResizing = $state(false);

	// Lo zoom dell'immagine vive nella barra dell'editor (una sola barra da
	// 32 px): ImageViewer espone i comandi, l'editor ne mostra lo stato.
	let imageViewer = $state<ReturnType<typeof ImageViewer>>();
	let imageScale = $state(1);
	let imageInfo = $state<{ width: number; height: number; bytes: number } | null>(null);

	function formatBytes(size: number): string {
		if (size < 1024) return `${size} B`;
		if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
		return `${(size / (1024 * 1024)).toFixed(1)} MB`;
	}

	let isDirty = $derived(filePath ? dirtyFiles[fileKey(projectPath, filePath)] === true : false);
	let isImage = $derived(filePath ? isImageFile(filePath) : false);
	let isPdf = $derived(filePath ? isPdfFile(filePath) : false);
	let isSvg = $derived(filePath ? filePath.split('.').pop()?.toLowerCase() === 'svg' : false);
	let isMarkdown = $derived(filePath ? ['md', 'markdown'].includes(filePath.split('.').pop()?.toLowerCase() || '') : false);
	let isMermaid = $derived(filePath ? isMermaidFileName(filePath) : false);

	// Vista scelta per file: la chiave e' fileKey, non il path, cosi' due
	// progetti con lo stesso file relativo non si sovrascrivono la scelta.
	// Vive fuori da FileState perche' sopravvive al caricamento e serve anche
	// prima che il contenuto sia arrivato.
	let viewModes = $state<Record<string, ViewMode>>({});
	let tabsTrackEl = $state<HTMLElement | null>(null);
	let canScrollLeft = $state(false);
	let canScrollRight = $state(false);
	let draggedTabPath = $state<string | null>(null);
	let dragOverTabPath = $state<string | null>(null);
	// La linea di inserimento sta dal lato verso cui la scheda si muove:
	// `moveFile` inserisce dopo il bersaglio quando lo si trascina in avanti.
	let dragOverAfter = $state(false);

	let previewCapable = $derived(isSvg || isMarkdown || isMermaid);
	let activeFileError = $derived.by<FileLoadError | null>(() => {
		if (!filePath || !projectPath) return null;
		const key = fileKey(projectPath, filePath);
		const error = loadErrors[key] ?? null;
		// Una scheda mai caricata con la lettura impossibile resta un errore:
		// senza contenuto in memoria non c'e' niente da mostrare al posto suo.
		// Se invece il file era gia' aperto (macchina spenta dopo) la scheda
		// resta com'e' e l'avviso vive nella banda sopra l'editor (F11-E3).
		if (error === 'unverified' && !fileStates.has(key)) return 'unverified';
		return error === 'unverified' ? null : error;
	});
	let activeFileUnverified = $derived.by(() => {
		if (!filePath || !projectPath) return false;
		const key = fileKey(projectPath, filePath);
		return loadErrors[key] === 'unverified' || unverifiedFiles[key] === true;
	});
	let viewMode = $derived.by<ViewMode>(() => {
		if (!filePath || !previewCapable) return 'code';
		return viewModes[fileKey(projectPath, filePath)] ?? 'split';
	});
	let markdownTokens = $derived(isMarkdown && viewMode !== 'code' ? lexMarkdown(currentText) : []);
	let mermaidSvg = $state('');
	let mermaidError = $state<string | null>(null);
	let mermaidThemeEpoch = $state(0);

	$effect(() => onThemeChange(() => mermaidThemeEpoch++));

	$effect(() => {
		if (!isMermaid || viewMode === 'code') {
			mermaidSvg = '';
			mermaidError = null;
			return;
		}
		const text = currentText;
		void mermaidThemeEpoch;
		let stale = false;

		const timer = setTimeout(() => {
			computeMermaidPreviewState(text, renderMermaidSvg).then((res) => {
				if (stale) return;
				mermaidSvg = res.svg;
				mermaidError = res.error;
			});
		}, 150);

		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});
	const viewOptions = $derived<SegmentedOption<ViewMode>[]>([
		{ value: 'code', label: m.editor_view_code(), icon: IconViewCode, tooltip: m.editor_view_tip({ view: m.editor_view_code() }) },
		{ value: 'split', label: m.editor_view_split(), icon: IconViewSplit, tooltip: m.editor_view_tip({ view: m.editor_view_split() }) },
		{ value: 'preview', label: m.editor_view_preview(), icon: IconViewPreview, tooltip: m.editor_view_tip({ view: m.editor_view_preview() }) }
	]);

	let currentProjectDirtyPaths = $derived.by(() => {
		if (!projectPath) return [];
		const prefix = `${projectPath}\u0000`;
		const paths: string[] = [];
		for (const [key, dirty] of Object.entries(dirtyFiles)) {
			if (dirty && key.startsWith(prefix)) {
				paths.push(key.slice(prefix.length));
			}
		}
		return paths;
	});

	$effect(() => {
		const paths = currentProjectDirtyPaths;
		onDirtyFilesChange?.(paths);
	});

	const knownFilesByProject = new Map<string, Set<string>>();

	$effect(() => {
		const currentProject = projectPath;
		const currentPaths = filePaths;
		if (!currentProject) return;

		const currentSet = new Set<string>(currentPaths);
		const prefix = `${currentProject}\u0000`;

		// Smaltisce fileState, vista, errori e modelli Monaco dei file di questo progetto non piu' in filePaths
		for (const key of Array.from(fileStates.keys())) {
			if (key.startsWith(prefix)) {
				const path = key.slice(prefix.length);
				if (!currentSet.has(path)) {
					fileStates.delete(key);
					delete loadErrors[key];
					delete diskConflicts[key];
					delete unverifiedFiles[key];
					clearDirty(key);
					clearViewMode(key);
					disposeFileModel(joinProjectPath(currentProject, path));
				}
			}
		}
		for (const key of Object.keys(loadErrors)) {
			if (key.startsWith(prefix)) {
				const path = key.slice(prefix.length);
				if (!currentSet.has(path)) {
					delete loadErrors[key];
				}
			}
		}

		const prev = knownFilesByProject.get(currentProject);
		if (prev) {
			for (const oldFile of prev) {
				if (!currentSet.has(oldFile)) {
					disposeFileModel(joinProjectPath(currentProject, oldFile));
				}
			}
		}
		knownFilesByProject.set(currentProject, currentSet);
	});
	const editorOwnerId = `editor:${crypto.randomUUID()}`;

	// Mantiene l'insieme dei percorsi osservati allineato alle tab attualmente aperte (EXT-011)
	$effect(() => {
		const currentProject = projectPath;
		const currentPaths = filePaths;
		if (!currentProject || currentPaths.length === 0) {
			void invoke('file_watch_set', { owner: editorOwnerId, paths: [] });
			return;
		}
		const absPaths = currentPaths.map((p: string) => joinProjectPath(currentProject, p));
		void invoke('file_watch_set', { owner: editorOwnerId, paths: absPaths });

		// All'attivazione del progetto, verifica le modifiche su disco per tutte le tab in cache (EXT-011)
		for (const p of currentPaths) {
			const key = fileKey(currentProject, p);
			const cached = fileStates.get(key);
			if (cached) {
				void syncFileFromDisk(currentProject, p, key, cached);
			}
		}
	});

	let unlistenFileChanged: UnlistenFn | null = null;

	$effect(() => {
		let active = true;
		void listen<{ path: string }>('studio://file-changed', (event) => {
			if (!active) return;
			void handleFileChangedOnDisk(event.payload.path);
		}).then((unlisten) => {
			if (!active) {
				unlisten();
			} else {
				unlistenFileChanged = unlisten;
			}
		});

		return () => {
			active = false;
			if (unlistenFileChanged) {
				unlistenFileChanged();
				unlistenFileChanged = null;
			}
		};
	});

	$effect(() => {
		if (backend.machine === LOCAL_MACHINE) return;
		let active = true;
		let unlisten: UnlistenFn | null = null;
		void backend.listenResync(() => {
			if (!active) return;
			for (const file of filePaths) {
				const key = fileKey(projectPath, file);
				const cached = fileStates.get(key);
				if (cached) void syncFileFromDisk(projectPath, file, key, cached);
			}
		}).then((cleanup) => {
			if (active) unlisten = cleanup;
			else cleanup();
		});
		return () => {
			active = false;
			unlisten?.();
		};
	});

	/** Toglie il segno «non verificabile» dopo una lettura riuscita (EXT-011). */
	function clearUnverified(targetKey: string) {
		if (!unverifiedFiles[targetKey] && loadErrors[targetKey] !== 'unverified') return;
		if (unverifiedFiles[targetKey]) {
			const { [targetKey]: _, ...remaining } = unverifiedFiles;
			unverifiedFiles = remaining;
		}
		if (loadErrors[targetKey] === 'unverified') {
			const { [targetKey]: _, ...remaining } = loadErrors;
			loadErrors = remaining;
		}
	}

	async function syncFileFromDisk(project: string, targetPath: string, targetKey: string, state: FileState) {
		const abs = joinProjectPath(project, targetPath);

		// Un evento del watcher puo' precedere la risposta di file_write.
		// Non ricaricare il buffer mentre l'utente scrive o annulla modifiche.
		if (savingFiles[targetKey]) {
			state.checkAfterSave = true;
			return;
		}
		const baseline = state.initialContent;
		// Rilettura da disco
		let diskContent: string | null = null;
		let readFailure: 'missing' | 'unreachable' | null = null;
		try {
			const res = await invoke<{ content: string }>('file_read', {
				projectPath: project,
				rel: targetPath
			});
			diskContent = res.content;
		} catch (error) {
			diskContent = null;
			readFailure = classifyFileReadFailure(error);
		}

		if (fileStates.get(targetKey) !== state) return;
		if (savingFiles[targetKey]) {
			state.checkAfterSave = true;
			return;
		}
		if (baseline !== state.initialContent) return;
		clearUnverified(targetKey);

		const currentContent = getCurrentFileContent(abs) ?? state.currentText;
		const decision = decideFileReload({
			diskContent,
			readFailure,
			baselineContent: state.initialContent,
			currentContent
		});

		// Macchina spenta, file bloccato o collegamento caduto: non e' una
		// cancellazione. Il contenuto in memoria resta e la scheda dice che lo
		// stato su disco non si puo' verificare (EXT-011, F11-E3).
		if (decision.action === 'unverified') {
			unverifiedFiles = { ...unverifiedFiles, [targetKey]: true };
			return;
		}

		if (decision.action === 'ignore') {
			if (diskConflicts[targetKey]) {
				const { [targetKey]: _, ...remaining } = diskConflicts;
				diskConflicts = remaining;
			}
			return;
		}

		if (decision.action === 'reload') {
			const newContent = decision.content;
			state.initialContent = newContent;
			state.currentText = newContent;
			if (targetPath === filePath && project === projectPath) {
				currentText = newContent;
			}
			noteShift(targetKey, updateFileModelContent(abs, newContent));
			setDirty(targetKey, false);

			if (diskConflicts[targetKey]) {
				const { [targetKey]: _, ...remaining } = diskConflicts;
				diskConflicts = remaining;
			}
			if (loadErrors[targetKey]) {
				const { [targetKey]: _, ...remaining } = loadErrors;
				loadErrors = remaining;
			}
			if (targetPath === filePath && project === projectPath && editor) {
				clearGutterDebounce();
				state.decorationIds = updateGutterDecorations(
					editor,
					state.gitHeadContent,
					newContent,
					state.decorationIds
				);
			}
			return;
		}

		if (decision.action === 'conflict') {
			diskConflicts = {
				...diskConflicts,
				[targetKey]: { diskContent: decision.diskContent }
			};
			return;
		}

		if (decision.action === 'deleted') {
			if (currentContent === state.initialContent) {
				loadErrors = { ...loadErrors, [targetKey]: 'deleted' };
			} else {
				diskConflicts = {
					...diskConflicts,
					[targetKey]: { diskContent: '' }
				};
			}
		}
	}

	async function handleFileChangedOnDisk(changedPath: string) {
		if (!projectPath || !filePaths || filePaths.length === 0) return;
		const normChanged = normalizeProjectPath(changedPath);

		// Individua la tab aperta corrispondente al percorso notificato
		const matchingTab = filePaths.find((tabPath: string) => {
			const abs = joinProjectPath(projectPath, tabPath);
			return pathKey(abs) === pathKey(normChanged);
		});
		if (!matchingTab) return;

		const targetPath = matchingTab;
		const targetKey = fileKey(projectPath, targetPath);

		const state = fileStates.get(targetKey);
		// Se il file non e' ancora mai stato aperto/istanziato in memoria/Monaco
		if (!state) {
			try {
				await invoke('file_read', { projectPath, rel: targetPath });
				if (loadErrors[targetKey] === 'deleted' || loadErrors[targetKey] === 'unverified') {
					const { [targetKey]: _, ...remaining } = loadErrors;
					loadErrors = remaining;
				}
				clearUnverified(targetKey);
			} catch (error) {
				// Anche qui solo il file davvero inesistente e' «cancellato»:
				// una macchina spenta lascia la scheda e dice «non verificabile».
				loadErrors = {
					...loadErrors,
					[targetKey]: classifyFileReadFailure(error) === 'missing' ? 'deleted' : 'unverified'
				};
			}
			return;
		}

		await syncFileFromDisk(projectPath, targetPath, targetKey, state);
	}
	/** Riprova a leggere dal disco una scheda «non verificabile» (EXT-011). */
	async function retryUnverified() {
		if (!projectPath || !filePath) return;
		const key = fileKey(projectPath, filePath);
		const state = fileStates.get(key);
		if (!state) {
			await load(projectPath, filePath, key);
			return;
		}
		await syncFileFromDisk(projectPath, filePath, key, state);
	}
	async function reloadConflictFromDisk(targetPath: string) {
		if (!projectPath) return;
		const targetKey = fileKey(projectPath, targetPath);
		const conflict = diskConflicts[targetKey];
		let content = conflict?.diskContent;
		if (content === undefined || content === null || content === '') {
			try {
				const res = await invoke<{ content: string }>('file_read', { projectPath, rel: targetPath });
				content = res.content;
			} catch {
				return;
			}
		}
		const state = fileStates.get(targetKey);
		const abs = joinProjectPath(projectPath, targetPath);
		if (state) {
			state.initialContent = content;
			state.currentText = content;
			if (targetPath === filePath) {
				currentText = content;
			}
			noteShift(targetKey, updateFileModelContent(abs, content));
			setDirty(targetKey, false);
			if (targetPath === filePath && editor) {
				clearGutterDebounce();
				state.decorationIds = updateGutterDecorations(
					editor,
					state.gitHeadContent,
					content,
					state.decorationIds
				);
			}
		}
		const { [targetKey]: _, ...remaining } = diskConflicts;
		diskConflicts = remaining;
	}

	function keepLocalConflict(targetPath: string) {
		if (!projectPath) return;
		const targetKey = fileKey(projectPath, targetPath);
		const conflict = diskConflicts[targetKey];
		const state = fileStates.get(targetKey);
		if (state && conflict) {
			state.initialContent = conflict.diskContent;
			state.currentText = getCurrentFileContent(joinProjectPath(projectPath, targetPath)) ?? state.currentText;
			setDirty(targetKey, state.currentText !== state.initialContent);
		}
		const { [targetKey]: _, ...remaining } = diskConflicts;
		diskConflicts = remaining;
	}

	function fileKey(project: string, path: string): string {
		return `${project}\u0000${path}`;
	}

	function isImageFile(path: string): boolean {
		return IMAGE_EXTS.includes(path.split('.').pop()?.toLowerCase() || '');
	}

	function isPdfFile(path: string): boolean {
		return path.split('.').pop()?.toLowerCase() === 'pdf';
	}

	function fileName(path: string): string {
		return path.split(/[\\/]/).pop() || path;
	}

	function setDirty(key: string, value: boolean) {
		if (dirtyFiles[key] === value) return;
		dirtyFiles = { ...dirtyFiles, [key]: value };
		const parts = key.split('\u0000');
		if (parts.length === 2) {
			registerEditorDirty(parts[0], parts[1], value);
		}
	}

	function setSaving(key: string, value: boolean) {
		if ((savingFiles[key] === true) === value) return;
		if (value) {
			savingFiles = { ...savingFiles, [key]: true };
			return;
		}
		const { [key]: _, ...remaining } = savingFiles;
		savingFiles = remaining;
	}

	function clearDirty(key: string) {
		if (!(key in dirtyFiles)) return;
		const { [key]: _, ...remaining } = dirtyFiles;
		dirtyFiles = remaining;
		const parts = key.split('\u0000');
		if (parts.length === 2) {
			registerEditorDirty(parts[0], parts[1], false);
		}
	}

	function clearViewMode(key: string) {
		if (!(key in viewModes)) return;
		const { [key]: _, ...remaining } = viewModes;
		viewModes = remaining;
	}

	function setViewMode(mode: ViewMode) {
		if (!filePath || !previewCapable) return;
		// Anteprima e diff occupano lo stesso spazio: scegliere una vista
		// chiude il diff, invece di lasciare due modi attivi insieme.
		if (showDiff) {
			showDiff = false;
			disposeDiff();
			clearDiffOverrides();
		}
		viewModes = { ...viewModes, [fileKey(projectPath, filePath)]: mode };
	}

	const VIEW_CYCLE: ViewMode[] = ['split', 'preview', 'code'];

	function cycleViewMode() {
		if (!filePath || !previewCapable) return;
		const next = VIEW_CYCLE[(VIEW_CYCLE.indexOf(viewMode) + 1) % VIEW_CYCLE.length];
		setViewMode(next);
	}

	function disposeDiff() {
		if (!diffEditorInstance) return;
		const models = diffEditorInstance.getModel?.();
		diffEditorInstance.dispose();
		models?.original?.dispose();
		models?.modified?.dispose();
		diffEditorInstance = null;
	}

	function activateLoadedFile(project: string, path: string, key: string, state: FileState, isFresh = false) {
		loadedKey = key;
		openFileModel(joinProjectPath(project, path), state.initialContent, languageForFile(path, state.initialContent));

		const content = getCurrentFileContent(joinProjectPath(project, path)) ?? state.currentText;
		if (isFresh && !dirtyFiles[key]) {
			// All'apertura da disco il testo effettivo istanziato nel modello fa da baseline canonica,
			// prevenendo falsi dirty se Monaco effettua normalizzazioni interne.
			state.initialContent = content;
		}
		gitHeadContent = state.gitHeadContent;
		state.currentText = content;
		currentText = content;
		setDirty(key, content !== state.initialContent);

		if (editor) {
			clearGutterDebounce();
			state.decorationIds = updateGutterDecorations(
				editor,
				state.gitHeadContent,
				content,
				state.decorationIds
			);
			setTimeout(() => editor?.layout(), 10);
		}
		dissolveSwitchedLines();
		// Un diff rispetto alla base aspetta i due contenuti da git: mostrarlo
		// qui userebbe HEAD come lato sinistro per un istante.
		if (pendingDiffFile === path && !baseDiffLoading) {
			pendingDiffFile = null;
			showDiff = true;
		}
	}

	// Dissolvenza mirata dello switch di progetto/corsia: prima dello switch l'editor
	// fotografa le righe a schermo e le schede aperte; dopo, rientrano a cascata solo
	// le righe visibili e le schede che sono diverse. Tra progetti e' tutto nuovo.
	interface EditorSwitchSnapshot {
		lines: string[] | null;
		tabs: string[];
	}
	let linesSwitchHandled = 0;
	let tabsSwitchHandled = 0;

	$effect(() =>
		registerSnapshot('editor', (): EditorSwitchSnapshot => ({
			lines: getAttachedLines(),
			tabs: [...filePaths]
		}))
	);

	function dissolveSwitchedLines() {
		const sw = pendingSwitch();
		if (!sw || sw.epoch === linesSwitchHandled) return;
		linesSwitchHandled = sw.epoch;
		const before = sw.kind === 'lane' ? switchSnapshot<EditorSwitchSnapshot>('editor') : undefined;
		// Il frame dopo, quando layout e vista ripristinata dicono quali righe sono visibili.
		requestAnimationFrame(() => dissolveChangedLines(before?.lines ?? null));
	}

	$effect(() => {
		void projectPath;
		void filePaths.length;
		const sw = pendingSwitch();
		if (!sw || sw.epoch === tabsSwitchHandled || !tabsTrackEl) return;
		tabsSwitchHandled = sw.epoch;
		const before = sw.kind === 'lane' ? switchSnapshot<EditorSwitchSnapshot>('editor')?.tabs : undefined;
		const labels = [...tabsTrackEl.querySelectorAll<HTMLElement>('.editor-tab-file')]
			.filter((tab) => !before?.includes(tab.title))
			.map((tab) => tab.querySelector<HTMLElement>('.tab-label') ?? tab);
		dissolve(labels);
	});

	async function fetchGitHeadInBackground(project: string, path: string, key: string, targetState: FileState) {
		const endHead = perfSpan('editor', `head ${path}`);
		try {
			const gitRes = await invoke<{ content: string; exists: boolean }>('file_git_head', {
				projectPath: project,
				rel: path
			});
			endHead(gitRes.exists ? 'ok' : 'missing');

			// Se lo stato per questa chiave e' cambiato nel frattempo (es. chiusura scheda o riapertura),
			// scartiamo il risultato obsoleto per evitare corse.
			if (fileStates.get(key) !== targetState) {
				return;
			}

			targetState.gitHeadContent = gitRes.exists ? gitRes.content : null;

			// Se questo file e' attualmente visualizzato nell'editor, applichiamo subito le decorazioni
			if (loadedKey === key && requestedKey === key) {
				gitHeadContent = targetState.gitHeadContent;
				if (editor) {
					clearGutterDebounce();
					targetState.decorationIds = updateGutterDecorations(
						editor,
						targetState.gitHeadContent,
						getCurrentFileContent(joinProjectPath(project, path)) ?? targetState.currentText,
						targetState.decorationIds
					);
				}
			}
		} catch {
			endHead('error');
			// Un file fuori da Git o un errore git non bloccano l'editor
		}
	}

	async function load(project: string, path: string, key: string) {
		const cached = fileStates.get(key);
		if (cached) {
			const endOpen = perfSpan('editor', `open ${path} cached`);
			activateLoadedFile(project, path, key, cached, false);
			endOpen('ok');
			void syncFileFromDisk(project, path, key, cached);
			return;
		}
		loading = true;
		delete loadErrors[key];
		clearUnverified(key);
		const endOpen = perfSpan('editor', `open ${path} uncached`);
		try {
			const res: { content: string } = await invoke('file_read', { projectPath: project, rel: path });

			const state: FileState = {
				initialContent: res.content,
				gitHeadContent: null,
				currentText: res.content,
				decorationIds: []
			};
			fileStates.set(key, state);

			if (requestedKey === key) {
				activateLoadedFile(project, path, key, state, true);
				endOpen('ok');
			} else {
				endOpen('stale');
			}

			// Recupera HEAD in background per mostrare il file all'istante
			void fetchGitHeadInBackground(project, path, key, state);
		} catch (error: any) {
			endOpen('error');
			const errStr = typeof error === 'string' ? error : error?.message || String(error);
			let errType: FileLoadError = 'generic';
			if (errStr.includes('ERR_FILE_TOO_LARGE')) {
				errType = 'too_large';
			} else if (errStr.includes('ERR_FILE_BINARY')) {
				errType = 'binary';
			}
			loadErrors = { ...loadErrors, [key]: errType };
			fileStates.delete(key);
			clearDirty(key);
			disposeFileModel(joinProjectPath(project, path));
			if (requestedKey === key) {
				loadedKey = key;
			}
			console.error('Failed to load file', error);
		} finally {
			if (requestedKey === key) loading = false;
		}
	}

	async function openCommitDiff(path: string, hash: string) {
		pendingDiffFile = path;
		if (path !== filePath) selectFile(path);
		try {
			// Il genitore lo risolve l'host: `hash~1` non viaggia piu' come
			// espressione di revisione verso il comando.
			const rev = (r: string, parent = false) =>
				invoke<{ content: string; exists: boolean }>('file_git_rev', {
					projectPath,
					rel: path,
					rev: r,
					parent
				});
			const [oldRes, newRes] = await Promise.all([rev(hash, true), rev(hash)]);
			diffOriginalOverride = oldRes.exists ? oldRes.content : '';
			diffModifiedOverride = newRes.exists ? newRes.content : '';
			if (pendingDiffFile === path && path === filePath) {
				pendingDiffFile = null;
				showDiff = true;
			}
		} catch (e) {
			console.error('Failed to load commit diff', e);
			pendingDiffFile = null;
		}
	}

	/**
	 * Diff rispetto alla base del ramo (merge-base). Lato sinistro sempre dal
	 * merge-base; lato destro dalla cartella, oppure dalla cima del ramo per i
	 * file solo committati (la cartella puo' essere su un altro ramo) e vuoto
	 * per i cancellati, che su disco non esistono.
	 */
	async function openBaseDiff(req: EditorDiffRequest, requestId: number) {
		const path = req.filePath;
		const baseRev = req.baseRev;
		if (!projectPath || !baseRev) return;
		baseDiffLoading = true;
		pendingDiffFile = path;
		if (path !== filePath) selectFile(path);
		try {
			// Per una rinomina il lato sinistro sta nel percorso vecchio.
			const rev = (rel: string, r: string) =>
				invoke<{ content: string; exists: boolean }>('file_git_rev', {
					projectPath,
					rel,
					rev: r,
					parent: false
				});
			const original = rev(req.oldPath ?? path, baseRev);
			const modified = req.tipRev
				? rev(path, req.tipRev)
				: req.deleted
					? Promise.resolve({ content: '', exists: false })
					: invoke<{ content: string }>('file_read', { projectPath, rel: path }).then((res) => ({
							content: res.content,
							exists: true
						}));
			const [oldRes, newRes] = await Promise.all([original, modified]);
			// Richiesta superata mentre git rispondeva: i contenuti di A non
			// appartengono piu' alla scheda attiva, si scartano in silenzio.
			if (requestId !== baseDiffRequestId) return;
			diffOriginalOverride = oldRes.exists ? oldRes.content : '';
			diffModifiedOverride = newRes.exists ? newRes.content : '';
			baseDiffReady = { projectPath, path };
		} catch (e) {
			if (requestId !== baseDiffRequestId) return;
			console.error('Failed to load base diff', e);
			pendingDiffFile = null;
			baseDiffReady = null;
		} finally {
			// `baseDiffLoading` descrive la richiesta corrente: una risposta
			// vecchia non deve spegnere quella nuova ancora in volo.
			if (requestId === baseDiffRequestId) baseDiffLoading = false;
		}
	}

	// Il pannello GIT chiede un diff: working usa HEAD vs disco (override a
	// null), commit usa le due revisioni scaricate da git, base il merge-base
	// del ramo contro la cartella (o la cima del ramo per i soli commit).
	$effect(() => {
		const req = editorDiffRequest;
		if (!req || req.id === handledEditorDiffRequest || !projectPath) return;
		handledEditorDiffRequest = req.id;
		// Ogni nuova richiesta invalida un eventuale diff base ancora in volo.
		baseDiffRequestId += 1;
		baseDiffLoading = false;
		if (req.mode === 'commit' && req.hash) {
			baseDiffReady = null;
			void openCommitDiff(req.filePath, req.hash);
		} else if (req.mode === 'base' && req.baseRev) {
			void openBaseDiff(req, baseDiffRequestId);
		} else {
			clearDiffOverrides();
			pendingDiffFile = req.filePath;
			if (req.filePath === filePath) {
				pendingDiffFile = null;
				showDiff = true;
			}
		}
	});

	$effect(() => {
		const path = filePath;
		const project = projectPath;
		disposeDiff();
		showDiff = false;

		if (!path || !project) {
			loadedKey = null;
			requestedKey = null;
			loading = false;
			return;
		}

		const key = fileKey(project, path);
		requestedKey = key;
		if (isImageFile(path) || isPdfFile(path)) {
			loadedKey = key;
			loading = false;
			return;
		}

		void load(project, path, key);
	});

	// I contenuti del diff rispetto alla base arrivano da git mentre la scheda
	// richiesta puo' non essere ancora attiva (o non caricarsi affatto, se il
	// file e' stato cancellato): il riquadro si apre quando la scheda e' quella
	// giusta, non quando il file compare su disco.
	$effect(() => {
		const ready = baseDiffReady;
		if (!ready || ready.projectPath !== projectPath || ready.path !== filePath) return;
		showDiff = true;
		pendingDiffFile = null;
	});

	$effect(() => {
		if (editor) {
			editor.updateOptions({ readOnly });
		}
	});

	$effect(() => {
		const host = container;
		if (!host) return;

		editor = untrack(() => getEditorInstance(host, projectPath || undefined));
		const disposables: { dispose: () => void }[] = [];

		// Nessun `addCommand` qui: Monaco viene ricreato quando cambia il
		// contenitore DOM (split <-> non split), quindi comandi agganciati
		// all'istanza sparirebbero senza preavviso. Le scorciatoie stanno tutte
		// nell'handler di finestra, che vale anche fuori dall'area di testo.

		const ctxListener = editor.onContextMenu((e: any) => {
			handleEditorContextMenu(e.event.browserEvent, editor);
		});
		if (ctxListener && typeof ctxListener.dispose === 'function') {
			disposables.push(ctxListener);
		}

		const changeListener = editor.onDidChangeModelContent(() => {
			if (!filePath || !projectPath || !loadedKey) return;
			const targetKey = loadedKey;
			const state = fileStates.get(targetKey);
			if (!state) return;
			const model = editor?.getModel();
			if (!model || targetKey !== fileKey(projectPath, filePath)) return;
			if (savedKey === targetKey) savedKey = null;
			// Una lunghezza diversa basta a riconoscere una modifica. In codice puro
			// evitiamo di ricostruire l'intero file ad ogni tasto. A parita' di
			// lunghezza serve il confronto esatto (sostituzione, annulla, BOM).
			const differentLength = model.getValueLength(undefined, true) !== state.initialContent.length;
			if (!differentLength || previewCapable) {
				state.currentText = model.getValue(undefined, true);
				currentText = state.currentText;
			}
			setDirty(targetKey, differentLength || state.currentText !== state.initialContent);

			// Debounce (~150 ms) per evitare di ricalcolare il diff riga per riga a ogni tasto premuto
			scheduleGutterDecorations(() => {
				if (loadedKey !== targetKey) return;
				const currentState = fileStates.get(targetKey);
				if (!currentState || !editor || editor.getModel() !== model) return;
				currentState.currentText = model.getValue(undefined, true);
				currentState.decorationIds = updateGutterDecorations(
					editor,
					currentState.gitHeadContent,
					currentState.currentText,
					currentState.decorationIds
				);
			}, 150);
		});
		if (changeListener && typeof changeListener.dispose === 'function') {
			disposables.push(changeListener);
		}

		editor.layout();

		return () => {
			clearGutterDebounce();
			for (const d of disposables) {
				d.dispose();
			}
		};
	});

	$effect(() => {
		const host = diffContainer;
		if (!host || !showDiff || !filePath) return;
		disposeDiff();
		const original = diffOriginalOverride ?? gitHeadContent ?? '';
		const modified = diffModifiedOverride ?? getCurrentFileContent(joinProjectPath(projectPath, filePath)) ?? currentText;
		const diffInst = createDiffEditorInstance(
			host,
			original,
			modified,
			languageForFile(filePath, modified)
		);
		diffEditorInstance = diffInst;

		const disposables: { dispose: () => void }[] = [];
		const origListener = diffInst.getOriginalEditor().onContextMenu((e: any) => {
			handleEditorContextMenu(e.event.browserEvent, diffInst.getOriginalEditor());
		});
		if (origListener && typeof origListener.dispose === 'function') {
			disposables.push(origListener);
		}

		const modListener = diffInst.getModifiedEditor().onContextMenu((e: any) => {
			handleEditorContextMenu(e.event.browserEvent, diffInst.getModifiedEditor());
		});
		if (modListener && typeof modListener.dispose === 'function') {
			disposables.push(modListener);
		}

		return () => {
			for (const d of disposables) {
				d.dispose();
			}
			disposeDiff();
		};
	});
	// Le preferenze dell'editor si applicano a caldo: leggere i singoli campi
	// (non l'oggetto) evita di rieseguire l'effetto per scritture che non
	// riguardano l'editor (es. terminale). Mai ricreare l'istanza per un
	// cambio di impostazione.
	$effect(() => {
		void settingsStore.editor.fontSize;
		void settingsStore.editor.fontFamily;
		void settingsStore.editor.minimap;
		void settingsStore.editor.wordWrap;
		void settingsStore.editor.tabSize;
		void settingsStore.editor.lineNumbers;
		// Anche il movimento ridotto si applica a caldo: cursore, scorrimento
		// fluido e caret animato devono spegnersi senza ricreare l'editor.
		void settingsStore.accessibility.animations;
		applyEditorSettings(diffEditorInstance);
	});

	// Il modello arriva dal filesystem in asincrono: il cursore va mosso solo
	// dopo il suo caricamento, anche quando il file era gia aperto.
	$effect(() => {
		const request = openFileRequest;
		if (
			!request ||
			request.id === handledOpenFileRequest ||
			request.filePath !== filePath ||
			!projectPath
		) return;

		if (showDiff) {
			showDiff = false;
			return;
		}
		if (isImage || isPdf || activeFileError) {
			handledOpenFileRequest = request.id;
			return;
		}

		const key = fileKey(projectPath, filePath);
		if (loading || loadedKey !== key || !container) return;
		if (request.line !== null && !revealLineInEditor(request.line)) return;
		handledOpenFileRequest = request.id;
	});

	onDestroy(() => {
		clearTimeout(savedTimer);
		clearGutterDebounce();
		disposeDiff();
		stopResize();
		void invoke('file_watch_set', { owner: editorOwnerId, paths: [] });
		// Il Monaco e' uno solo e passa all'editor del progetto successivo: una
		// lettura di questo arrivata dopo lo smontaggio aggiorna la cache dei
		// file, ma non deve agganciare il suo modello ne' le sue decorazioni
		// all'editor dell'altro progetto (PERF-017).
		requestedKey = null;
		loadedKey = null;
		editor = null;
	});

	async function saveFileByPath(targetPath: string) {
		if (readOnly) return;
		if (!targetPath || !projectPath || isImageFile(targetPath) || isPdfFile(targetPath)) return;
		const key = fileKey(projectPath, targetPath);
		if (savingFiles[key]) return;
		// Protezione assoluta: mai salvare file rifiutati (es. troppo grandi o binari)
		// per evitare sovrascritture distruttive su disco con contenuto vuoto.
		if (loadErrors[key] === 'too_large' || loadErrors[key] === 'binary') return;
		const state = fileStates.get(key);
		const abs = joinProjectPath(projectPath, targetPath);
		const content = getCurrentFileContent(abs) ?? state?.currentText;
		if (content === null || content === undefined) return;
		// Un salvataggio su un'altra macchina non è confermato dal disco locale:
		// l'esito lo dà solo la destinazione (IMP-006).
		const remote = backend.machine !== LOCAL_MACHINE;
		const op = remote ? machineFeedback.begin({
			kind: 'files',
			machineId: backend.machine,
			// Il percorso e' della corsia: il riscontro deve comparire sotto il
			// composer di QUEL progetto, non di ogni progetto della macchina.
			projectId: machineFeedback.projectIdForPath(projectPath)
		}) : null;
		setSaving(key, true);
		try {
			await invoke('file_write', { projectPath, rel: targetPath, content });
			if (op !== null) machineFeedback.confirm(op);
			if (fileStates.get(key) !== state) return;
			// Il disco conferma la versione inviata, non le battute successive.
			const live = getCurrentFileContent(abs) ?? state?.currentText ?? content;
			if (state) {
				state.initialContent = content;
				state.currentText = live;
			}
			if (loadedKey === key) {
				currentText = live;
			}
			setDirty(key, live !== content);
			if (live === content && !closing && editorRoot?.isConnected) {
				clearTimeout(savedTimer);
				savedKey = key;
				savedTimer = setTimeout(() => (savedKey = null), 1200);
			}
			delete diskConflicts[key];
			delete loadErrors[key];
			clearUnverified(key);
			if (state && loadedKey === key && editor) {
				clearGutterDebounce();
				state.decorationIds = updateGutterDecorations(
					editor,
					state.gitHeadContent,
					live,
					state.decorationIds
				);
			}
			onFileSaved?.();
			saveError = null;
		} catch (error) {
			console.error('Save failed', error);
			saveError = String(error);
			if (op !== null) machineFeedback.fail(op, String(error));
		} finally {
			setSaving(key, false);
			if (state?.checkAfterSave && fileStates.get(key) === state && editorRoot?.isConnected) {
				state.checkAfterSave = false;
				void syncFileFromDisk(mountedRoot, targetPath, key, state);
			}
		}
	}

	async function saveCurrentFile() {
		if (!filePath || activeFileError) return;
		await saveFileByPath(filePath);
	}

	// COM-007: «Salva tutto e continua» della scheda che sposta la chat salva
	// solo i file elencati nel blocco, che sono i buffer aperti qui. Quando uno
	// resta sporco (scrittura fallita, file rifiutato) si rifiuta: la scheda
	// mostra l'errore e non sposta la chat lasciando il file indietro.
	onMount(() => {
		const ownPath = projectPath;
		registerEditorSaveAll(ownPath, async (files) => {
			if (readOnly) throw new Error(m.ui_editor_file_in_sola_lettura_63b0());
			for (const file of files) await saveFileByPath(file);
			const remaining = files.filter((file) => dirtyFiles[fileKey(ownPath, file)] === true);
			if (remaining.length > 0) throw new Error(remaining.join(', '));
		});
		return () => registerEditorSaveAll(ownPath, null);
	});

	function selectFile(path: string) {
		if (projectStore.activeId) projectStore.openFile(projectStore.activeId, path);
	}

	type CloseRequest = {
		projectId: string;
		root: string;
		paths: string[];
		keep?: string;
		all: boolean;
	};
	let closing = $state.raw<CloseRequest | null>(null);
	let closeError = $state('');
	const closingDirty = $derived(closing?.paths.filter(path => dirtyFiles[fileKey(projectPath, path)]) ?? []);
	const closingBusy = $derived(closing?.paths.some(path => savingFiles[fileKey(projectPath, path)]) ?? false);

	function requestClose(path?: string, keep?: string) {
		const projectId = projectStore.activeId;
		if (!projectId || !projectPath || closing) return;
		const paths: string[] = path ? [path] : filePaths.filter((p: string) => p !== keep);
		if (!paths.length) return;
		closeError = '';
		const request = { projectId, root: projectPath, paths, keep, all: !path };
		if (paths.some(p => dirtyFiles[fileKey(projectPath, p)] || savingFiles[fileKey(projectPath, p)])) {
			closing = request;
		} else {
			finishClose(request);
		}
	}

	function finishClose(request: CloseRequest) {
		closing = null;
		const { projectId, root, paths, keep, all } = request;
		// Un altro progetto o una scheda aperta durante la scrittura non
		// facevano parte della richiesta confermata.
		if (!editorRoot?.isConnected || projectStore.activeId !== projectId || projectPath !== root) return;
		if (all && filePaths.length !== paths.length + (keep ? 1 : 0)) return;
		const open = new Set(filePaths);
		if ((keep && !open.has(keep)) || paths.some(p => !open.has(p))) return;
		if (filePath && paths.includes(filePath)) {
			disposeDiff();
			showDiff = false;
		}
		for (const path of paths) {
			const key = fileKey(root, path);
			fileStates.delete(key);
			if (savedKey === key) savedKey = null;
			delete loadErrors[key];
			delete diskConflicts[key];
			clearUnverified(key);
			clearDirty(key);
			clearViewMode(key);
			disposeFileModel(joinProjectPath(root, path));
		}
		if (keep) projectStore.closeOtherFiles(projectId, keep);
		else if (all) projectStore.closeAllFiles(projectId);
		else projectStore.closeFile(projectId, paths[0]);
	}

	async function saveBeforeClose() {
		const request = closing;
		if (!request || closingBusy) return;
		closeError = '';
		for (const path of closingDirty) {
			const key = fileKey(request.root, path);
			if (diskConflicts[key]) {
				closeError = m.editor_close_conflict({ path });
				return;
			}
			await saveFileByPath(path);
			if (closing !== request || !editorRoot?.isConnected || projectPath !== request.root) return;
			if (dirtyFiles[key]) {
				closeError = m.editor_close_failed({ path }) + (saveError ? ` ${saveError}` : '');
				return;
			}
		}
	}

	// Anche una chiusura chiesta a scrittura in corso attende l'esito.
	$effect(() => {
		const request = closing;
		if (request && !closingBusy && !closingDirty.length) untrack(() => finishClose(request));
	});

	/** Il confronto standard e' HEAD vs disco: ogni richiesta esplicita di
	 *  questo tipo azzera i contenuti scaricati da una base o da un commit. */
	function clearDiffOverrides() {
		baseDiffRequestId += 1;
		baseDiffLoading = false;
		diffOriginalOverride = null;
		diffModifiedOverride = null;
		baseDiffReady = null;
	}

	function openDiff(path: string) {
		if (isImageFile(path) || isPdfFile(path)) return;
		if (path === filePath) {
			toggleGitDiff();
			return;
		}
		clearDiffOverrides();
		pendingDiffFile = path;
		selectFile(path);
	}

	function toggleGitDiff() {
		if (isImage || isPdf || !filePath) return;
		showDiff = !showDiff;
		if (!showDiff) disposeDiff();
		// In entrambe le direzioni il confronto standard e' HEAD vs disco: un
		// diff base in volo non deve riaprire il riquadro appena chiuso.
		clearDiffOverrides();
	}

	/** Un `keydown` in cattura sulla finestra: l'unico posto dove vivono le
	 *  scorciatoie dell'editor. Escluso il terminale, dove Ctrl+W cancella la
	 *  parola nella shell, e i campi di testo dell'app - ma non l'area di
	 *  input di Monaco, che e' l'editor stesso. */
	function isInsideEditorSurface(target: EventTarget | null): boolean {
		return target instanceof Element && target.closest('.editor-wrapper') !== null;
	}

	function swallowsEditorShortcuts(target: EventTarget | null): boolean {
		if (!(target instanceof Element)) return false;
		if (target.closest('.xterm')) return true;
		if (isInsideEditorSurface(target)) return false;
		if (target.closest('input, textarea, [contenteditable="true"]')) return true;
		return false;
	}

	function findUsagesAtCursor(): boolean {
		const symbol = editor && filePath && onFindUsages ? getSymbolAtCursor(editor) : null;
		if (!symbol) return false;
		onFindUsages?.(symbol.name, { path: filePath!, line: symbol.line });
		return true;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		// Shift+F12 di Monaco guarda solo i file gia' aperti: qui vale il progetto.
		if (event.key === 'F12' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
			if (showDiff || !isInsideEditorSurface(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			findUsagesAtCursor();
			return;
		}
		if (!event.ctrlKey && !event.metaKey) return;
		if (event.altKey) return;
		if (swallowsEditorShortcuts(event.target)) return;

		const key = event.key.toLowerCase();
		if (closing) {
			if (key === 'w' || key === 'F4' || key === 's') event.preventDefault();
			return;
		}

		if (key === 's' && !event.shiftKey) {
			if (!filePath || isImage || activeFileError) return;
			event.preventDefault();
			void saveCurrentFile();
			return;
		}

		if (key === 'v' && event.shiftKey) {
			if (!previewCapable) return;
			event.preventDefault();
			cycleViewMode();
			return;
		}

		// Ctrl+W e Ctrl+F4 chiudono la scheda; con nessun file aperto non
		// fanno nulla, mai chiudere la finestra dell'app.
		if ((key === 'w' || event.key === 'F4') && !event.shiftKey) {
			if (!filePath) return;
			event.preventDefault();
			requestClose(filePath);
			return;
		}

		if (key === 'w' && event.shiftKey) {
			if (filePaths.length === 0) return;
			event.preventDefault();
			requestClose();
		}
	}

	function updateTabScrollState() {
		if (!tabsTrackEl) return;
		const { scrollLeft, scrollWidth, clientWidth } = tabsTrackEl;
		canScrollLeft = scrollLeft > 2;
		canScrollRight = scrollLeft + clientWidth < scrollWidth - 2;
	}

	function scrollTabs(delta: number) {
		// Con movimento ridotto lo scorrimento e' immediato: una corsa animata
		// della barra sarebbe proprio cio' che l'utente ha chiesto di evitare.
		tabsTrackEl?.scrollBy({ left: delta, behavior: motionReduced() ? 'auto' : 'smooth' });
	}

	function handleTabsWheel(event: WheelEvent) {
		if (!tabsTrackEl) return;
		if (event.deltaY && !event.deltaX) {
			event.preventDefault();
			tabsTrackEl.scrollLeft += event.deltaY;
			updateTabScrollState();
		}
	}

	// La scheda attiva deve restare visibile anche quando la barra scorre, e
	// le frecce vanno ricalcolate quando cambia il numero di schede.
	$effect(() => {
		const active = filePath;
		const count = filePaths.length;
		void count;
		if (!tabsTrackEl) return;
		if (active) {
			const activeEl = tabsTrackEl.querySelector<HTMLElement>(`[data-tab-path="${CSS.escape(active)}"]`);
			activeEl?.scrollIntoView({
				behavior: motionReduced() ? 'auto' : 'smooth',
				block: 'nearest',
				inline: 'nearest'
			});
		}
		requestAnimationFrame(updateTabScrollState);
	});

	// Il testo del file nuovo parte dall'inizio: senza questo, l'anteprima
	// Markdown o Mermaid ereditava lo scorrimento del file precedente e si
	// apriva a meta' documento.
	$effect(() => {
		void filePath;
		requestAnimationFrame(() => {
			editorRoot
				?.querySelectorAll<HTMLElement>('.markdown-preview-viewport, .mermaid-preview-viewport')
				.forEach((el) => {
					el.scrollTop = 0;
				});
		});
	});

	// Il tasto centrale su Windows avvia l'autoscroll: va fermato sul
	// mousedown, non basta chiudere la scheda sull'auxclick.
	function handleTabMouseDown(event: MouseEvent, path: string) {
		if (event.button !== 1) return;
		event.preventDefault();
		requestClose(path);
	}

	function handleTabDragStart(event: DragEvent, path: string) {
		draggedTabPath = path;
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', path);
		}
	}

	function handleTabDragOver(event: DragEvent, path: string) {
		if (!draggedTabPath) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		dragOverTabPath = path;
		dragOverAfter = filePaths.indexOf(path) > filePaths.indexOf(draggedTabPath);
	}

	function handleTabDragLeave(path: string) {
		if (dragOverTabPath === path) dragOverTabPath = null;
	}

	function handleTabDrop(event: DragEvent, path: string) {
		event.preventDefault();
		const source = draggedTabPath || event.dataTransfer?.getData('text/plain');
		if (source && source !== path && projectStore.activeId) {
			projectStore.moveFile(projectStore.activeId, source, path);
		}
		draggedTabPath = null;
		dragOverTabPath = null;
	}

	function handleTabDragEnd() {
		draggedTabPath = null;
		dragOverTabPath = null;
	}

	function handleTabContextMenu(event: MouseEvent, tabPath: string) {
		event.preventDefault();
		event.stopPropagation();
		if (!projectPath) return;

		const tabKey = fileKey(projectPath, tabPath);
		const isTabDirty = dirtyFiles[tabKey] === true;
		const isTabImage = isImageFile(tabPath);
		const isTabError = Boolean(loadErrors[tabKey]);
		const revealLabel = REVEAL_LABEL;

		const items: ContextMenuEntry[] = [
			{
				kind: 'item',
				label: m.context_menu_item_save(),
				icon: IconSave,
				shortcut: IS_MAC ? 'Cmd+S' : 'Ctrl+S',
				disabled: !isTabDirty || isTabImage || isTabError,
				hint: isTabError || isTabImage
					? m.ui_editor_file_non_modificabile_0083()
					: !isTabDirty
						? m.ui_editor_nessuna_modifica_da_salvare_f9aa()
						: undefined,
				run: () => void saveFileByPath(tabPath)
			},
			{
				kind: 'item',
				label: m.editor_compare_head(),
				icon: IconDiff,
				disabled: isTabImage || isTabError,
				hint: isTabImage ? m.editor_diff_no_images() : undefined,
				run: () => openDiff(tabPath)
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.file_tree_menu_copy_rel_path(),
				icon: IconCopy,
				run: async () => {
					await navigator.clipboard.writeText(tabPath);
				}
			},
			{
				kind: 'item',
				label: m.file_tree_menu_copy_full_path(),
				icon: IconCopy,
				run: async () => {
					await navigator.clipboard.writeText(joinProjectPath(projectPath, tabPath));
				}
			},
			{
				kind: 'item',
				label: revealLabel,
				icon: IconFolderOpen,
				run: async () => {
					try {
						await revealItemInDir(joinProjectPath(projectPath, tabPath));
					} catch (error) {
						console.error(m.ui_editor_impossibile_mostrare_il_file_nel_file_manager_f718(), error);
					}
				}
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.common_close(),
				icon: IconClose,
				shortcut: IS_MAC ? 'Cmd+W' : 'Ctrl+W',
				run: () => requestClose(tabPath)
			},
			{
				kind: 'item',
				label: m.ui_editor_chiudi_gli_altri_f1f6(),
				icon: IconCloseOthers,
				disabled: filePaths.length <= 1,
				hint: filePaths.length <= 1 ? m.ui_editor_nessun_altro_file_aperto_95c6() : undefined,
				run: () => requestClose(undefined, tabPath)
			},
			{
				kind: 'item',
				label: m.ui_editor_chiudi_tutti_c0bf(),
				icon: IconCloseOthers,
				shortcut: IS_MAC ? 'Cmd+Shift+W' : 'Ctrl+Shift+W',
				disabled: filePaths.length === 0,
				run: () => requestClose()
			}
		];

		contextMenu.open(event, {
			label: fileName(tabPath),
			items,
			invoker: (event.currentTarget as HTMLElement) ?? (event.target as HTMLElement)
		});
	}

	function handleEditorContextMenu(event: MouseEvent, targetEditor?: monaco.editor.IStandaloneCodeEditor | null) {
		event.preventDefault();
		event.stopPropagation();
		const ed = targetEditor ?? editor;
		if (!ed) return;

		const isMainEditor = ed === editor;
		const isReadOnly = Boolean(
			readOnly ||
			(ed.getOption?.(monaco.editor.EditorOption.readOnly) ??
			(ed as any).getRawOptions?.()?.readOnly)
		);
		const selection = ed.getSelection?.();
		const hasSelection = selection ? !selection.isEmpty() : false;
		const isDiffOriginal = isReadOnly && showDiff;
		const readOnlyHint = isDiffOriginal ? m.editor_original_read_only() : m.ui_editor_file_in_sola_lettura_63b0();

		const symbol = isMainEditor && onFindUsages ? getSymbolAtCursor(ed) : null;
		const codeItems: ContextMenuEntry[] = [];
		if (isMainEditor && onAskAgent) {
			codeItems.push({
				kind: 'item',
				label: m.editor_ask_agent(),
				icon: IconSend,
				disabled: !hasSelection,
				hint: hasSelection ? undefined : m.editor_no_selection(),
				run: () => onAskAgent()
			});
		}
		if (isMainEditor && onFindUsages) {
			codeItems.push({
				kind: 'item',
				label: symbol ? m.editor_find_usages_of({ name: symbol.name }) : m.editor_find_usages(),
				icon: IconSearch,
				shortcut: 'Shift+F12',
				disabled: !symbol,
				hint: symbol ? undefined : m.editor_find_usages_hint(),
				run: () => {
					if (symbol && filePath) onFindUsages(symbol.name, { path: filePath, line: symbol.line });
				}
			});
		}
		if (codeItems.length > 0) codeItems.push({ kind: 'separator' });

		const items: ContextMenuEntry[] = [
			...codeItems,
			{
				kind: 'item',
				label: m.context_menu_item_undo(),
				icon: IconUndo,
				shortcut: IS_MAC ? 'Cmd+Z' : 'Ctrl+Z',
				disabled: isReadOnly,
				hint: isReadOnly ? readOnlyHint : undefined,
				run: () => {
					ed.focus();
					ed.trigger('contextMenu', 'undo', null);
				}
			},
			{
				kind: 'item',
				label: m.context_menu_item_redo(),
				icon: IconRedo,
				shortcut: IS_MAC ? 'Cmd+Shift+Z' : 'Ctrl+Y',
				disabled: isReadOnly,
				hint: isReadOnly ? readOnlyHint : undefined,
				run: () => {
					ed.focus();
					ed.trigger('contextMenu', 'redo', null);
				}
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.context_menu_item_cut(),
				icon: IconCut,
				shortcut: IS_MAC ? 'Cmd+X' : 'Ctrl+X',
				disabled: isReadOnly || !hasSelection,
				hint: isReadOnly ? readOnlyHint : !hasSelection ? m.editor_no_selection() : undefined,
				run: async () => {
					ed.focus();
					const sel = ed.getSelection();
					const model = ed.getModel();
					if (sel && model && !sel.isEmpty()) {
						const text = model.getValueInRange(sel);
						if (navigator.clipboard?.writeText) {
							try {
								await navigator.clipboard.writeText(text);
							} catch {
								// ignora errore clipboard
							}
						}
						ed.trigger('contextMenu', 'editor.action.clipboardCutAction', null);
					}
				}
			},
			{
				kind: 'item',
				label: m.context_menu_item_copy(),
				icon: IconCopy,
				shortcut: IS_MAC ? 'Cmd+C' : 'Ctrl+C',
				disabled: !hasSelection,
				hint: !hasSelection ? m.editor_no_selection() : undefined,
				run: async () => {
					ed.focus();
					const sel = ed.getSelection();
					const model = ed.getModel();
					if (sel && model && !sel.isEmpty()) {
						const text = model.getValueInRange(sel);
						if (navigator.clipboard?.writeText) {
							try {
								await navigator.clipboard.writeText(text);
								return;
							} catch {
								// fallback a trigger Monaco
							}
						}
					}
					ed.trigger('contextMenu', 'editor.action.clipboardCopyAction', null);
				}
			},
			{
				kind: 'item',
				label: m.context_menu_item_paste(),
				icon: IconPaste,
				shortcut: IS_MAC ? 'Cmd+V' : 'Ctrl+V',
				disabled: isReadOnly,
				hint: isReadOnly ? readOnlyHint : undefined,
				run: async () => {
					ed.focus();
					if (navigator.clipboard?.readText) {
						try {
							const text = await navigator.clipboard.readText();
							if (text) {
								const sel = ed.getSelection() ?? new monaco.Range(1, 1, 1, 1);
								ed.executeEdits('paste', [{ range: sel, text, forceMoveMarkers: true }]);
								return;
							}
						} catch {
							// fallback a trigger Monaco
						}
					}
					ed.trigger('contextMenu', 'editor.action.clipboardPasteAction', null);
				}
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.context_menu_item_select_all(),
				icon: IconSelectAll,
				shortcut: IS_MAC ? 'Cmd+A' : 'Ctrl+A',
				run: () => {
					ed.focus();
					ed.trigger('contextMenu', 'editor.action.selectAll', null);
				}
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: m.context_menu_item_save(),
				icon: IconSave,
				shortcut: IS_MAC ? 'Cmd+S' : 'Ctrl+S',
				disabled: !isMainEditor || isReadOnly || !isDirty,
				hint: !isMainEditor
					? m.editor_save_main_only()
					: isReadOnly
						? readOnlyHint
						: !isDirty
							? m.ui_editor_nessuna_modifica_da_salvare_f9aa()
							: undefined,
				run: () => {
					void saveCurrentFile();
				}
			},
			{
				kind: 'item',
				label: showDiff ? m.ui_editor_chiudi_confronto_2e83() : m.editor_compare_head(),
				icon: IconDiff,
				disabled: isImage,
				hint: isImage ? m.editor_diff_no_images() : undefined,
				run: () => {
					toggleGitDiff();
				}
			},
			{
				kind: 'item',
				label: m.editor_switch_view(),
				icon: IconViewPreview,
				shortcut: IS_MAC ? 'Cmd+Shift+V' : 'Ctrl+Shift+V',
				disabled: !previewCapable,
				hint: !previewCapable ? m.ui_editor_nessuna_anteprima_per_questo_tipo_di_file_1a0b() : undefined,
				run: () => {
					cycleViewMode();
				}
			}
		];

		contextMenu.open(event, {
			label: 'Editor',
			items,
			invoker: (event.target as HTMLElement) ?? (event.currentTarget as HTMLElement)
		});
	}

	// Pointer capture: il trascinamento continua anche quando il puntatore
	// passa sopra Monaco o esce dalla finestra, senza listener globali.
	function startResize(event: PointerEvent) {
		if (event.button !== 0) return;
		event.preventDefault();
		isResizing = true;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	// Il layout di Monaco costa: un pointermove puo' arrivare piu' volte per
	// fotogramma e ogni chiamata rilancia misura e ridisegno. Si coalesce a un
	// solo layout per frame, cosi' il trascinamento resta fluido.
	let resizeFrame: number | null = null;
	function scheduleEditorLayout() {
		if (resizeFrame !== null) return;
		resizeFrame = requestAnimationFrame(() => {
			resizeFrame = null;
			editor?.layout();
		});
	}

	function handleResize(event: PointerEvent) {
		if (!isResizing || !splitContainer) return;
		const rect = splitContainer.getBoundingClientRect();
		const relativeY = event.clientY - rect.top;
		const newPercent = (relativeY / rect.height) * 100;
		splitPercent = Math.max(20, Math.min(80, newPercent));
		scheduleEditorLayout();
	}

	function stopResize(event?: PointerEvent) {
		isResizing = false;
		if (event) {
			const el = event.currentTarget as HTMLElement | null;
			if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
		}
		if (resizeFrame !== null) {
			cancelAnimationFrame(resizeFrame);
			resizeFrame = null;
		}
		editor?.layout();
	}

	function handleSplitterKeydown(event: KeyboardEvent) {
		const step = event.shiftKey ? 10 : 2;
		let next = splitPercent;
		if (event.key === 'ArrowUp') next -= step;
		else if (event.key === 'ArrowDown') next += step;
		else if (event.key === 'Home') next = 20;
		else if (event.key === 'End') next = 80;
		else return;
		event.preventDefault();
		splitPercent = Math.max(20, Math.min(80, next));
		scheduleEditorLayout();
	}

</script>

<svelte:window onkeydowncapture={handleWindowKeydown} />

<ConfirmDialog
	open={closing !== null}
	title={m.editor_close_changes()}
	confirmLabel={closingBusy ? m.tm_editor_saving() : m.project_popover_btn_save()}
	confirmDisabled={closingBusy}
	secondaryLabel={m.editor_close_discard()}
	onSecondary={() => { if (closing && !closingBusy) finishClose(closing); }}
	onConfirm={saveBeforeClose}
	onCancel={() => (closing = null)}
>
	<ul class="close-paths">
		{#each closingDirty as path}
			<li>{path}</li>
		{/each}
	</ul>
	{#if closeError}<p role="alert">{closeError}</p>{/if}
</ConfirmDialog>

<div class="editor-wrapper" bind:this={editorRoot}>
	<!-- Barra da 32 px sempre presente (D7): prende il posto della testata di
	     colonna e resta anche senza schede, cosi' la fascia superiore non salta
	     quando si apre il primo file. -->
	<div class="editor-header">
		{#if canScrollLeft}
			<Tooltip text={m.editor_scroll_tabs_left()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={() => scrollTabs(-180)}
					aria-label={m.editor_scroll_tabs_left()}
				><IconChevronLeft /></button>
			</Tooltip>
		{/if}
		<div
			class="editor-tabs"
			role="group"
			aria-label={m.editor_open_files_group()}
			bind:this={tabsTrackEl}
			use:selectionRail={filePath}
			onscroll={updateTabScrollState}
			onwheel={handleTabsWheel}
		>
			{#each filePaths as path (path)}
				{@const isActive = path === filePath}
				{@const isTabDirty = dirtyFiles[fileKey(projectPath, path)] === true}
				{@const isTabSaving = savingFiles[fileKey(projectPath, path)] === true}
				{@const justSaved = savedKey === fileKey(projectPath, path) && !isTabDirty}
				{@const hasConflict = !!diskConflicts[fileKey(projectPath, path)]}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="editor-tab"
					animate:flip={{ duration: motionReduced() ? 0 : 230, easing: revealEase }}
					class:active={isActive}
					class:has-conflict={hasConflict}
					class:saving={isTabSaving}
					class:dragging={draggedTabPath === path}
					class:drag-over={dragOverTabPath === path && draggedTabPath !== path}
					class:drag-after={dragOverAfter}
					data-tab-path={path}
					draggable="true"
					ondragstart={(event) => handleTabDragStart(event, path)}
					ondragover={(event) => handleTabDragOver(event, path)}
					ondragleave={() => handleTabDragLeave(path)}
					ondrop={(event) => handleTabDrop(event, path)}
					ondragend={handleTabDragEnd}
					onmousedown={(event) => handleTabMouseDown(event, path)}
					oncontextmenu={(event) => handleTabContextMenu(event, path)}
				>
					<span class="selection-rail" data-selected-rail={isActive ? '' : undefined} aria-hidden="true"></span>
					<!-- Il title porta il percorso completo, che il testo visibile tronca. -->
					<button
						class="editor-tab-file"
						aria-pressed={isActive}
						title={isTabSaving ? m.tm_editor_saving() : hasConflict ? `${path} (${m.editor_external_conflict_tab_tip()})` : path}
						onclick={() => selectFile(path)}
					>
						<span class="tab-label" class:unsaved={isTabDirty} class:conflict={hasConflict} class:saving={isTabSaving}>{fileName(path)}</span>
						{#if isTabDirty}<span class="sr-only">, {m.editor_unsaved()}</span>{/if}
						{#if isTabSaving}<span class="sr-only">, {m.tm_editor_saving()}</span>{/if}
					</button>
					<!-- Un solo posto per due segni: il punto delle modifiche non
					     salvate lascia il posto alla X al passaggio del mouse, cosi'
					     la larghezza della scheda non cambia mai. -->
					<span class="tab-slot" class:has-dot={isTabDirty || hasConflict || isTabSaving || justSaved}>
						{#if isTabSaving}
							<span class="saving-mark" aria-hidden="true"><StatusMark status="running" /></span>
						{:else if hasConflict}
							<span class="conflict-dot" aria-hidden="true" title={m.editor_external_conflict_tab_tip()}>!</span>
						{:else if isTabDirty}
							<span class="dirty-dot" aria-hidden="true"></span>
						{:else if justSaved}
							<span class="saved-mark" role="status"><IconCheck /><span class="sr-only">{m.task_editor_state_saved()}</span></span>
						{/if}
						<button
							type="button"
							class="close-tab ui-press"
							onclick={(event) => { event.stopPropagation(); requestClose(path); }}
							aria-label={m.editor_close_tab({ name: fileName(path) })}
						><IconClose /></button>
					</span>
				</div>
			{/each}
		</div>
		{#if canScrollRight}
			<Tooltip text={m.editor_scroll_tabs_right()} placement="bottom">
				<button
					type="button"
					class="icon-btn"
					onclick={() => scrollTabs(180)}
					aria-label={m.editor_scroll_tabs_right()}
				><IconChevronRight /></button>
			</Tooltip>
		{/if}

		{#if filePath}
			<div class="header-actions">
				<OriginSeal machine={backend.machine} size={12} />
				{@render headerExtra?.()}
				<!-- Zoom e misure compaiono quando l'immagine e' davvero caricata:
				     su un file illeggibile i controlli sarebbero morti. -->
				{#if isImage && !activeFileError && imageInfo}
					<span class="image-meta">
						{imageInfo.width} × {imageInfo.height} px{imageInfo.bytes ? ` · ${formatBytes(imageInfo.bytes)}` : ''}
					</span>
					<button type="button" class="ui-button ui-button-ghost" onclick={() => imageViewer?.fit()}>
						{m.viewer_fit()}
					</button>
					<Tooltip text={m.viewer_zoom_out()} placement="bottom">
						<button
							type="button"
							class="icon-btn"
							onclick={() => imageViewer?.zoomOut()}
							aria-label={m.viewer_zoom_out()}
						><IconZoomOut /></button>
					</Tooltip>
					<span class="zoom-level">{Math.round(imageScale * 100)}%</span>
					<Tooltip text={m.viewer_zoom_in()} placement="bottom">
						<button
							type="button"
							class="icon-btn"
							onclick={() => imageViewer?.zoomIn()}
							aria-label={m.viewer_zoom_in()}
						><IconZoomIn /></button>
					</Tooltip>
				{/if}
				{#if previewCapable && !activeFileError}
					<!-- La vista vale per la scheda attiva: un solo controllo,
					     non un pulsante per ogni linguetta. Col diff aperto nessuna
					     vista e' scelta, e sceglierne una chiude il diff. -->
					<Segmented
						options={viewOptions}
						value={showDiff ? undefined : viewMode}
						ariaLabel={m.ui_editor_vista_del_file_66d9()}
						onChange={setViewMode}
					/>
				{/if}
				{#if !isImage && !isPdf && !activeFileError}
					{@const diffLabel = showDiff ? m.ui_editor_chiudi_il_confronto_con_head_9d0b() : m.editor_diff_open()}
					<Tooltip text={diffLabel} placement="bottom">
						<button
							type="button"
							class="icon-btn"
							class:active={showDiff}
							onclick={toggleGitDiff}
							aria-label={diffLabel}
							aria-pressed={showDiff}
						><IconDiff /></button>
					</Tooltip>
				{/if}
				{#if isSandboxPreviewable(filePath) && !activeFileError}
					<Tooltip text={m.ui_editor_apri_anteprima_live_in_sandbox_d6b9()} placement="bottom">
						<button
							type="button"
							class="ui-button ui-button-secondary"
							onclick={() => onPreviewRequest?.(filePath)}
						>{m.editor_open_preview_btn()}</button>
					</Tooltip>
				{/if}
				{#if readOnly}
					<span class="readonly-badge" title={m.l10n_state_readonly_automation_title()}>
						{m.ui_editor_file_in_sola_lettura_63b0()}
					</span>
				{:else if isDirty && !isImage && !activeFileError}
					<Tooltip text={saveError ?? m.ui_editor_salva_modifiche_ctrl_s_5f4d()} placement="bottom">
						<button
							type="button"
							class="ui-button ui-button-primary"
							class:save-failed={Boolean(saveError)}
							disabled={!!filePath && savingFiles[fileKey(projectPath, filePath)]}
							onclick={() => void saveCurrentFile()}
						>{m.project_popover_btn_save()}</button>
					</Tooltip>
				{/if}
			</div>
		{/if}
	</div>

	{#if filePath && activeFileUnverified && !activeFileError}
		<div class="external-conflict-banner" role="status">
			<span class="conflict-message">{m.editor_file_unverified()}</span>
			<div class="conflict-actions">
				<button type="button" class="ui-button ui-button-secondary" onclick={() => void retryUnverified()}>
					{m.editor_external_reload()}
				</button>
			</div>
		</div>
	{/if}

	{#if filePath && diskConflicts[fileKey(projectPath, filePath)]}
		<div class="external-conflict-banner" role="alert">
			<span class="conflict-message">{m.editor_external_conflict_banner()}</span>
			<div class="conflict-actions">
				<button
					type="button"
					class="ui-button ui-button-secondary"
					onclick={() => void reloadConflictFromDisk(filePath!)}
				>
					{m.editor_external_reload()}
				</button>
				<button
					type="button"
					class="ui-button ui-button-secondary"
					onclick={() => keepLocalConflict(filePath!)}
				>
					{m.editor_external_keep()}
				</button>
			</div>
		</div>
	{/if}

	<div class="editor-body">
		{#if activeShift && !showDiff && !loading}
			<div class="shift-notice" role="status">
				{activeShift.removed
					? m.editor_shift_removed({ name: activeShift.removed })
					: activeShift.delta > 0
						? m.editor_shift_down({ count: activeShift.delta })
						: m.editor_shift_up({ count: -activeShift.delta })}
			</div>
		{/if}
		{#if loading}
			<div class="loading-overlay">
				<StatusMark status="running" />
				<span>{m.ui_editor_caricamento_in_corso_5dfd()}</span>
			</div>
		{/if}

		{#if !filePath}
			<div class="empty-state">
				<div class="empty-text">{m.ui_editor_seleziona_un_file_dall_albero_per_modificarlo_96fb()}</div>
				<div class="empty-hint">{m.ui_editor_ctrl_s_salva_ctrl_w_chiude_la_5466()}</div>
			</div>
		{:else if activeFileError && !showDiff}
			<div class="empty-state">
				<div class="empty-text">
					{#if activeFileError === 'too_large'}
						{m.editor_file_too_large()}
					{:else if activeFileError === 'binary'}
						{m.editor_file_binary()}
					{:else if activeFileError === 'deleted'}
						{m.editor_file_deleted()}
					{:else if activeFileError === 'unverified'}
						{m.editor_file_unverified()}
					{:else}
						{m.editor_file_load_error()}
					{/if}
				</div>
				<div class="empty-hint">
					{#if activeFileError === 'too_large'}
						{m.editor_file_too_large_hint()}
					{:else if activeFileError === 'binary'}
						{m.editor_file_binary_hint()}
					{:else if activeFileError === 'deleted'}
						{m.editor_file_deleted_hint()}
					{:else if activeFileError === 'unverified'}
						{m.editor_file_unverified_hint()}
					{:else}
						{m.editor_file_load_error_hint()}
					{/if}
				</div>
			</div>
		{:else if isPdf}
			<PdfViewer {projectPath} {filePath} />
		{:else if isImage}
			<ImageViewer
				bind:this={imageViewer}
				bind:scale={imageScale}
				bind:info={imageInfo}
				{projectPath}
				{filePath}
			/>
		{:else if showDiff}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="diff-wrapper"
				bind:this={diffContainer}
				oncontextmenu={(event) => handleEditorContextMenu(event, diffEditorInstance?.getModifiedEditor() ?? null)}
			></div>
		{:else if previewCapable && viewMode === 'preview'}
			<div class="preview-only">
				{#if isSvg}
					<div class="svg-preview-viewport">
						<SvgPreview content={currentText} title={m.editor_svg_preview_title({ name: fileName(filePath) })} />
					</div>
				{:else if isMermaid}
					<div class="mermaid-preview-viewport">
						{#if mermaidError}
							<div class="mermaid-error" role="alert">{mermaidError}</div>
						{:else if mermaidSvg}
							<div class="mermaid-host">{@html mermaidSvg}</div>
						{/if}
					</div>
				{:else}
					<div class="markdown-preview-viewport">
						<div class="markdown-column">
							<Markdown tokens={markdownTokens} />
						</div>
					</div>
				{/if}
			</div>
		{:else if previewCapable && viewMode === 'split'}
			<div class="split-container" bind:this={splitContainer}>
				<div class="split-top" style="height: {splitPercent}%;">
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="monaco-host"
						bind:this={container}
						oncontextmenu={(event) => handleEditorContextMenu(event, editor)}
					></div>
				</div>
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<!-- Il separatore e' anche un controllo da tastiera: senza valore e
				     tasti, chi non usa il puntatore non poteva ridimensionare la
				     vista. Le frecce muovono del 2%, con Shift del 10%. -->
				<div
					class="splitter-bar"
					class:dragging={isResizing}
					role="separator"
					tabindex="0"
					aria-orientation="horizontal"
					aria-valuemin={20}
					aria-valuemax={80}
					aria-valuenow={Math.round(splitPercent)}
					aria-label={m.editor_resize_splitter_title()}
					onpointerdown={startResize}
					onpointermove={handleResize}
					onpointerup={stopResize}
					onpointercancel={stopResize}
					onkeydown={handleSplitterKeydown}
				></div>
				<div class="split-bottom" style="height: {100 - splitPercent}%;">
					{#if isSvg}
						<div class="svg-preview-viewport">
							<SvgPreview content={currentText} title={m.editor_svg_preview_title({ name: fileName(filePath) })} />
						</div>
					{:else if isMermaid}
						<div class="mermaid-preview-viewport">
							{#if mermaidError}
								<div class="mermaid-error" role="alert">{mermaidError}</div>
							{:else if mermaidSvg}
								<div class="mermaid-host">{@html mermaidSvg}</div>
							{/if}
						</div>
					{:else}
						<div class="markdown-preview-viewport">
							<div class="markdown-column">
								<Markdown tokens={markdownTokens} />
							</div>
						</div>
					{/if}
				</div>
			</div>
		{:else}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="monaco-host"
				bind:this={container}
				oncontextmenu={(event) => handleEditorContextMenu(event, editor)}
			></div>
		{/if}
	</div>
</div>

<style>
	.close-paths {
		max-height: 35vh;
		overflow: auto;
		overflow-wrap: anywhere;
		padding-inline-start: var(--space-4);
	}
	.editor-wrapper {
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		position: relative;
	}

	/* Testata fusa da 32 px sul pozzo con una linea sotto: stessa misura e
	   stessa superficie della testata del Task Editor e di TERMINAL/GUI. */
	.editor-header {
		height: 32px;
		display: flex;
		align-items: stretch;
		gap: var(--space-1);
		padding: 0 var(--space-1) 0 0;
		border-bottom: 1px solid var(--line);
		font-size: var(--text-label);
		z-index: var(--z-sticky);
		flex-shrink: 0;
	}

	.editor-header > :global(.tooltip-wrapper) {
		align-self: center;
	}

	.editor-tabs {
		display: flex;
		align-items: stretch;
		min-width: 0;
		flex: 1;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.editor-tabs::-webkit-scrollbar {
		display: none;
	}

	/* Trigger iconico della barra: 28 px, raggio di controllo, nessun bordo. */
	.icon-btn {
		width: 28px;
		height: 28px;
		display: inline-grid;
		place-items: center;
		padding: 0;
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		color: var(--ink-muted);
		cursor: pointer;
		flex: none;
		--icon-size: 14px;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	/* Toggle acceso: neutro come il Segmented, mai una tinta brand. */
	.icon-btn.active {
		background: var(--bg-active);
		border-color: var(--line-strong);
		color: var(--ink);
	}

	.editor-tab {
		position: relative;
		display: flex;
		align-items: center;
		min-width: 0;
		color: var(--ink-muted);
		cursor: grab;
		border-right: 1px solid var(--line);
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.editor-tab:active {
		cursor: grabbing;
	}

	.editor-tab:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.editor-tab.active {
		color: var(--ink);
	}

	/* Indicatore unico da 2 px sul bordo superiore (D2, Single-Indicator Rule). */
	.editor-tab .selection-rail {
		top: 0;
		bottom: auto;
	}

	.saved-mark {
		display: inline-flex;
		color: var(--success);
		--icon-size: 13px;
		animation: saved-in var(--dur-gesture) var(--ease-out);
	}
	@keyframes saved-in {
		from { opacity: 0; transform: scale(.78); }
	}

	.editor-tab.dragging {
		opacity: 0.5;
	}

	/* Punto d'inserimento durante il trascinamento: e' un cursore, non un
	   accento decorativo. */
	.editor-tab.drag-over::after {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: 2px;
		background: var(--brand);
	}

	.editor-tab.drag-over.drag-after::after {
		inset: 0 0 0 auto;
	}

	.editor-tab-file {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
		max-width: 180px;
		height: 100%;
		padding: 0 var(--space-1) 0 var(--space-3);
		background: transparent;
		border: none;
		color: inherit;
		cursor: inherit;
		font: inherit;
		overflow: hidden;
		white-space: nowrap;
	}

	.editor-tab-file:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.tab-label {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Il corsivo dice "non salvato" anche a chi non distingue il colore del
	   punto (DESIGN.md: nessuna informazione affidata al solo colore). */
	.tab-label.unsaved {
		font-style: italic;
	}

	.readonly-badge {
		font-size: var(--text-xs);
		color: var(--ink-muted);
		padding: 2px 6px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		user-select: none;
	}

	.save-failed {
		border-color: var(--danger);
	}

	/* Cella di larghezza fissa: il punto e la X vivono nello stesso posto,
	   quindi passare col mouse non fa saltare la linguetta di qualche pixel. */
	.tab-slot {
		position: relative;
		width: 20px;
		height: 20px;
		margin-right: var(--space-1);
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.tab-slot > :global(.tooltip-wrapper) {
		position: absolute;
		inset: 0;
	}

	.dirty-dot {
		width: 6px;
		height: 6px;
		border-radius: var(--radius-full);
		background: var(--warn);
	}

	/* TM-9: il salvataggio in corso si vede sulla scheda, non solo nel compositore. */
	.tab-label.saving {
		color: var(--ink-muted);
	}

	.saving-mark {
		display: inline-flex;
		color: var(--ink-muted);
		--icon-size: 12px;
	}

	.close-tab {
		position: absolute;
		inset: 0;
		display: inline-grid;
		place-items: center;
		background: transparent;
		border: none;
		border-radius: var(--radius-md);
		color: inherit;
		cursor: pointer;
		padding: 0;
		opacity: 0;
		--icon-size: 12px;
		transition: background-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}

	.close-tab:hover {
		background: var(--bg-active);
		color: var(--ink);
	}

	.editor-tab:hover .close-tab {
		opacity: 1;
	}

	.close-tab:focus-visible {
		opacity: 1;
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}

	.editor-tab:hover .saved-mark,
	.editor-tab:hover .saving-mark,
	.tab-slot:focus-within .saved-mark,
	.tab-slot:focus-within .saving-mark,
	.editor-tab:hover .dirty-dot,
	.editor-tab:hover .conflict-dot,
	.tab-slot:focus-within .dirty-dot,
	.tab-slot:focus-within .conflict-dot {
		opacity: 0;
	}

	.conflict-dot {
		width: 14px;
		height: 14px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 11px;
		font-weight: 700;
		color: var(--color-warning, #d97706);
		user-select: none;
	}

	.tab-label.conflict {
		color: var(--color-warning, #d97706);
	}

	.external-conflict-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-4);
		background: var(--bg-hover);
		border-bottom: 1px solid var(--line);
		font-size: var(--text-body);
		color: var(--ink);
		flex-shrink: 0;
		z-index: 5;
	}

	.conflict-message {
		font-weight: 500;
	}

	.conflict-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	/* Senza modifiche pendenti la X resta visibile sulla scheda attiva: e'
	   l'azione piu' probabile su quella linguetta. */
	.editor-tab.active .tab-slot:not(.has-dot) .close-tab {
		opacity: 0.7;
	}

	.editor-tab.active:hover .close-tab {
		opacity: 1;
	}

	.header-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
		padding-left: var(--space-1);
	}

	.image-meta,
	.zoom-level {
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
		color: var(--ink-faint);
		white-space: nowrap;
	}

	.image-meta {
		margin-right: var(--space-1);
	}

	.zoom-level {
		min-width: 40px;
		text-align: center;
		color: var(--ink-muted);
	}

	.editor-body {
		flex: 1;
		width: 100%;
		position: relative;
		overflow: hidden;
	}

	.monaco-host, .diff-wrapper {
		width: 100%;
		height: 100%;
	}

	.split-container {
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
	}

	.split-top {
		width: 100%;
		position: relative;
		overflow: hidden;
	}

	/* Come gli splitter delle colonne: si colora solo la linea da 1 px, in
	   hover e durante il trascinamento, mai tutta la fascia. */
	.splitter-bar {
		height: 6px;
		flex-shrink: 0;
		cursor: ns-resize;
		touch-action: none;
		z-index: var(--z-splitter);
		background: linear-gradient(var(--line), var(--line)) center / 100% 1px no-repeat;
	}

	.splitter-bar:hover,
	.splitter-bar.dragging {
		background-image: linear-gradient(var(--brand), var(--brand));
	}

	.split-bottom {
		width: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-base);
		overflow: hidden;
	}

	/* Vista a tutta altezza: stessa impaginazione del pannello inferiore dello
	   split, senza il divisore. */
	.preview-only {
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		background: var(--bg-base);
		overflow: hidden;
	}

	.svg-preview-viewport {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-2);
		overflow: hidden;
		position: relative;
		/* Scacchiera di trasparenza: quadri traslucidi sopra il pozzo, cosi'
		   seguono la superficie invece di essere due grigi fissi. */
		--checker: color-mix(in srgb, var(--ink) 5%, transparent);
		background-color: var(--bg-sunken);
		background-image:
			linear-gradient(45deg, var(--checker) 25%, transparent 25%),
			linear-gradient(-45deg, var(--checker) 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, var(--checker) 75%),
			linear-gradient(-45deg, transparent 75%, var(--checker) 75%);
		background-size: 16px 16px;
	}

	/* Leggere un documento e' voce (Two Voices Rule): prosa 15/28 nella
	   colonna da 720 px del transcript. Nessuna regola sui figli: il markdown
	   arriva dal componente della chat, che porta i propri stili. */
	.markdown-preview-viewport {
		flex: 1;
		padding: var(--space-4) var(--space-3) var(--space-6);
		overflow-y: auto;
		color: var(--ink);
		font-family: var(--font-ui);
		font-size: var(--text-prose);
		line-height: 28px;
	}

	.markdown-column {
		max-width: 720px;
		margin: 0 auto;
	}

	.mermaid-preview-viewport {
		flex: 1;
		padding: var(--space-4) var(--space-3) var(--space-6);
		overflow: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
	}

	.mermaid-host {
		display: flex;
		justify-content: center;
		width: 100%;
		max-width: 900px;
		margin: 0 auto;
	}

	.mermaid-host :global(svg) {
		display: block;
		max-width: 100%;
		height: auto;
	}

	.mermaid-error {
		padding: var(--space-3) var(--space-4);
		background: var(--bg-sunken);
		border: 1px solid var(--danger);
		border-radius: var(--radius-md);
		color: var(--danger);
		font-family: var(--font-mono);
		font-size: var(--text-caption);
		white-space: pre-wrap;
		max-width: 600px;
		margin: var(--space-4) auto;
	}

	.loading-overlay, .empty-state {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		background: var(--bg-sunken);
		z-index: var(--z-splitter);
	}

	.loading-overlay {
		flex-direction: row;
		gap: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-body);
	}

	.empty-text {
		color: var(--ink-muted);
		font-size: var(--text-body);
		margin-bottom: var(--space-2);
	}

	.empty-hint {
		color: var(--ink-faint);
		font-size: var(--text-caption);
		font-family: var(--font-mono);
	}

	.shift-notice {
		position: absolute;
		top: var(--space-2);
		right: var(--space-4);
		z-index: var(--z-sticky);
		max-width: calc(100% - var(--space-4) * 2);
		padding: var(--space-1) var(--space-3);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
		pointer-events: none;
	}
</style>
