import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { canvasColors, onThemeChange } from '#lib/theme.ts';
import { settingsStore, withFontFamily } from '#lib/stores/settings.svelte.ts';
import { perfMark } from '#lib/perf.ts';
import {
	registerActiveEditorProvider,
	notifyActiveEditorChange,
	type EditorSelectionInfo,
	type ActiveEditorInfo
} from './activeEditor';
import { motionReduced } from '#lib/agent/motionState.svelte.ts';
import { DISSOLVE_MAX_DELAY_MS, DISSOLVE_MS } from '#lib/switchDissolve.ts';
import { joinProjectPath, pathKey } from '#lib/utils/paths.ts';

export type { EditorSelectionInfo, ActiveEditorInfo };

let monacoInitialized = false;

export function initMonaco() {
	if (!monacoInitialized) {
		monacoInitialized = true;
		perfMark('editor', 'monaco init');
	}
	self.MonacoEnvironment = {
		getWorker: function (_moduleId, label) {
			if (label === 'json') {
				return new JsonWorker();
			}
			if (label === 'css' || label === 'scss' || label === 'less') {
				return new CssWorker();
			}
			if (label === 'html' || label === 'handlebars' || label === 'razor') {
				return new HtmlWorker();
			}
			if (label === 'typescript' || label === 'javascript') {
				return new TsWorker();
			}
			return new EditorWorker();
		}
	};
	applyMonacoTheme();
	// Il tema cambia raramente: ridefinirlo e riapplicarlo e' piu' semplice
	// che tenere in vita due copie dei colori.
	onThemeChange(applyMonacoTheme);
}

let themeReady = false;

/**
 * Definisce il tema Studio una sola volta senza toccare worker ne' ambiente.
 * Serve a chi usa Monaco solo per colorare (blocchi di codice in chat), dove
 * nessun editor ha mai chiamato `initMonaco`: senza, `colorize` usa il tema
 * chiaro predefinito e sul tema scuro il testo risulta illeggibile.
 */
export function ensureMonacoTheme() {
	if (themeReady) return;
	themeReady = true;
	applyMonacoTheme();
	onThemeChange(applyMonacoTheme);
}

function applyMonacoTheme() {
	const c = canvasColors();
	monaco.editor.defineTheme('omp-studio', {
		base: c.isLight ? 'vs' : 'vs-dark',
		inherit: true,
		rules: [
			{ background: c.bgSunken.slice(1), token: '' },
		],
		colors: {
			'editor.background': c.bgSunken,
			'editor.foreground': c.ink,
			'editor.lineHighlightBackground': c.bgBase,
			'editorLineNumber.foreground': c.inkFaint,
			'editorLineNumber.activeForeground': c.inkMuted,
			'editor.selectionBackground': c.bgHover,
			'editorIndentGuide.background': c.line,
			'editorIndentGuide.activeBackground': c.lineStrong,
		}
	});
	monaco.editor.setTheme('omp-studio');
}

let editorInstance: monaco.editor.IStandaloneCodeEditor | null = null;
let disposeEditorActivity: (() => void) | null = null;

/** Selezione e modello dell'editor principale notificano i consumatori leggeri. */
function watchEditorActivity(editor: monaco.editor.IStandaloneCodeEditor): void {
	disposeEditorActivity?.();
	const selectionChange = editor.onDidChangeCursorSelection(() => notifyActiveEditorChange());
	const modelChange = editor.onDidChangeModel(() => notifyActiveEditorChange());
	disposeEditorActivity = () => {
		selectionChange.dispose();
		modelChange.dispose();
	};
	notifyActiveEditorChange();
}
// Stack letterale: Monaco misura i caratteri anche via canvas, dove
// `var(--font-mono)` non viene risolto.
const MONO_FONT = '"JetBrainsMono Nerd Font", "JetBrains Mono NF", "JetBrainsMonoNerdFont", "CaskaydiaCove Nerd Font", "CaskaydiaMono Nerd Font", "CaskaydiaCove NF", "Cascadia Code NF", "CascadiaMono NF", "Symbols Nerd Font Mono", "Symbols Nerd Font", "FiraCode Nerd Font", "MesloLGS NF", "Hack Nerd Font", "JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", "Cascadia Mono", Consolas, monospace';

/** Opzioni condivise dalle tre creazioni di Monaco: unica fonte le
 *  preferenze in settingsStore, cosi' i tre editor non possono divergere. */
function editorSettingsOptions(): monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions {
	const settings = settingsStore.editor;
	return {
		fontFamily: withFontFamily(settings.fontFamily, MONO_FONT),
		fontSize: settings.fontSize,
		minimap: { enabled: settings.minimap },
		wordWrap: settings.wordWrap ? 'on' : 'off',
		tabSize: settings.tabSize,
		lineNumbers: settings.lineNumbers ? 'on' : 'off',
		contextmenu: false,
		// Con movimento ridotto il cursore non lampeggia in dissolvenza e lo
		// scorrimento non viene animato: sono movimenti continui dell'editor,
		// non ingressi, e devono fermarsi insieme al resto dell'app.
		cursorSmoothCaretAnimation: motionReduced() ? 'off' : 'on',
		cursorBlinking: motionReduced() ? 'solid' : 'smooth',
		smoothScrolling: !motionReduced()
	};
}

const models = new Map<string, monaco.editor.ITextModel>();
/** Ultimo file richiesto: serve ad agganciare il modello se l'editor viene
 *  creato dopo `openFileModel` (host DOM non ancora montato). */
let activePath: string | null = null;
/** Vista (scroll, cursore, folding) per path: Monaco la perde a ogni
 *  `setModel`, quindi cambiare file o progetto riporterebbe il file in cima. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState>();
/** Path del modello agganciato all'editor: chiave con cui salvare la vista
 *  prima di sostituirlo. */
let attachedPath: string | null = null;

function stashViewState() {
	if (!editorInstance || !attachedPath) return;
	const state = editorInstance.saveViewState();
	if (state) viewStates.set(attachedPath, state);
}

function attachModel(path: string, model: monaco.editor.ITextModel) {
	if (!editorInstance) return;
	if (editorInstance.getModel() === model) {
		attachedPath = path;
		notifyActiveEditorChange();
		return;
	}
	clearGutterDebounce();
	stashViewState();
	editorInstance.setModel(model);
	attachedPath = path;
	const state = viewStates.get(path);
	if (state) editorInstance.restoreViewState(state);
	notifyActiveEditorChange();
}

/** Il file sta sotto la radice del progetto (stesso separatore di `joinProjectPath`). */
function underRoot(absPath: string, root: string): boolean {
	const child = pathKey(joinProjectPath(root, 'x'));
	return pathKey(absPath).startsWith(child.slice(0, -1));
}

/**
 * `ownerRoot` e' il progetto dell'editor che chiede l'istanza: un modello
 * agganciato da un altro progetto non passa al nuovo contenitore, altrimenti
 * cambiando progetto il file lasciato resterebbe a schermo finche' arriva il
 * proprio (PERF-017).
 */
export function getEditorInstance(container: HTMLElement, ownerRoot?: string) {
	const ours = (path: string | null): path is string =>
		path !== null && (ownerRoot === undefined || underRoot(path, ownerRoot));
	if (!editorInstance) {
		initMonaco();
		editorInstance = monaco.editor.create(container, {
			...editorSettingsOptions(),
			theme: 'omp-studio',
			lineHeight: 1.2,
			automaticLayout: true,
			scrollbar: {
				verticalScrollbarSize: 10,
				horizontalScrollbarSize: 10
			},
			padding: { top: 12, bottom: 12 },
			glyphMargin: true,
			lineNumbersMinChars: 3,
			folding: true
		});
		watchEditorActivity(editorInstance);
		const pending = ours(activePath) ? models.get(activePath) : undefined;
		if (pending && activePath) attachModel(activePath, pending);
	} else if (editorInstance.getContainerDomNode() !== container) {
		clearGutterDebounce();
		// Passa al nuovo editor solo un modello di file nostro. Senza file
		// agganciato (apertura fallita, nessun file ancora) Monaco tiene un
		// modello vuoto proprio che `dispose()` distrugge insieme all'editor:
		// ripassarlo a `create` lancia "Model is disposed!" dentro l'effetto
		// Svelte, e Svelte smette di aggiornare tutta l'interfaccia.
		const carriedPath = ours(attachedPath) ? attachedPath : null;
		const carriedModel = carriedPath ? (models.get(carriedPath) ?? null) : null;
		stashViewState();
		disposeEditorActivity?.();
		disposeEditorActivity = null;
		editorInstance.dispose();
		editorInstance = monaco.editor.create(container, {
			model: carriedModel,
			...editorSettingsOptions(),
			theme: 'omp-studio',
			lineHeight: 1.2,
			automaticLayout: true,
			scrollbar: {
				verticalScrollbarSize: 10,
				horizontalScrollbarSize: 10
			},
			padding: { top: 12, bottom: 12 },
			glyphMargin: true,
			lineNumbersMinChars: 3,
			folding: true
		});
		watchEditorActivity(editorInstance);
		if (carriedModel && carriedPath) {
			attachedPath = carriedPath;
			const carriedState = viewStates.get(carriedPath);
			if (carriedState) editorInstance.restoreViewState(carriedState);
		} else {
			attachedPath = null;
			const pending = ours(activePath) ? models.get(activePath) : undefined;
			if (pending && activePath) attachModel(activePath, pending);
		}
	}
	return editorInstance;
}

/** `absPath` e' il path assoluto del file: due progetti con lo stesso file
 *  relativo devono avere modelli e URI distinti. */
export function openFileModel(absPath: string, content: string, language?: string) {
	activePath = absPath;
	let model = models.get(absPath);
	if (!model) {
		model = monaco.editor.createModel(content, language, monaco.Uri.file(absPath));
		models.set(absPath, model);
	}
	attachModel(absPath, model);
}

/** Rilascia il testo non salvato quando il relativo tab viene chiuso. */
export function disposeFileModel(absPath: string) {
	const model = models.get(absPath);
	if (model) {
		if (editorInstance?.getModel() === model) {
			clearGutterDebounce();
			editorInstance.setModel(null);
			attachedPath = null;
		}
		model.dispose();
		models.delete(absPath);
	}
	viewStates.delete(absPath);
	if (activePath === absPath) activePath = null;
	notifyActiveEditorChange();
}

let arrivalTimer: ReturnType<typeof setTimeout> | undefined;
let arrival: monaco.editor.IEditorDecorationsCollection | undefined;

export function revealLineInEditor(line: number) {
	if (!editorInstance || !editorInstance.getModel()) return false;
	editorInstance.revealLineInCenter(
		line,
		motionReduced() ? monaco.editor.ScrollType.Immediate : monaco.editor.ScrollType.Smooth
	);
	editorInstance.setPosition({ lineNumber: line, column: 1 });
	// La riga resta riconoscibile anche se il salto non richiede scroll.
	clearTimeout(arrivalTimer);
	arrival?.clear();
	arrival = editorInstance.createDecorationsCollection([{
		range: new monaco.Range(line, 1, line, 1),
		options: { isWholeLine: true, className: 'editor-line-arrival' }
	}]);
	arrivalTimer = setTimeout(() => {
		arrival?.clear();
		arrival = undefined;
	}, 1200);
	// Il salto a una riga arriva da un click dell'utente: se la finestra non e'
	// in primo piano il click non c'e' stato, e prendersi il fuoco farebbe
	// risalire Studio sopra l'applicazione in uso.
	if (document.hasFocus()) editorInstance.focus();
	return true;
}

export function getCurrentFileContent(absPath: string): string | null {
	const model = models.get(absPath);
	return model ? model.getValue(undefined, true) : null;
}

/**
 * Aggiorna il contenuto di un modello esistente preservando la vista (cursore, scroll).
 * Se il modello e' attualmente agganciato all'editor, salva e ripristina il viewState.
 */
export function updateFileModelContent(absPath: string, content: string): boolean {
	const model = models.get(absPath);
	if (!model) return false;
	if (editorInstance && editorInstance.getModel() === model) {
		const state = editorInstance.saveViewState();
		model.setValue(content);
		if (state) {
			editorInstance.restoreViewState(state);
		}
	} else {
		model.setValue(content);
	}
	return true;
}

export function getActiveEditorInfo(): {
	activePath: string | null;
	selection: EditorSelectionInfo | null;
} {
	if (!editorInstance) {
		return { activePath, selection: null };
	}

	const model = editorInstance.getModel();
	const path = activePath;
	const hasFocus = editorInstance.hasWidgetFocus() || editorInstance.hasTextFocus();

	const selection = editorInstance.getSelection();
	const position = editorInstance.getPosition();

	if (!model || !selection) {
		return { activePath: path, selection: null };
	}

	const selectedText = model.getValueInRange(selection);

	return {
		activePath: path,
		selection: {
			selectionText: selectedText,
			startLine: selection.startLineNumber,
			startColumn: selection.startColumn,
			endLine: selection.endLineNumber,
			endColumn: selection.endColumn,
			hasFocus,
			cursorLine: position ? position.lineNumber : selection.positionLineNumber,
			cursorColumn: position ? position.column : selection.positionColumn
		}
	};
}

// Registra il provider per consentire la lettura live da editorContext senza import statico
registerActiveEditorProvider(getActiveEditorInfo);

export { languageForFile } from './languages';

export function createDiffEditorInstance(
	container: HTMLElement,
	originalContent: string,
	modifiedContent: string,
	language: string,
	readOnly = false
) {
	const sharedOptions = editorSettingsOptions();
	const diffEditor = monaco.editor.createDiffEditor(container, {
		...sharedOptions,
		contextmenu: false,
		theme: 'omp-studio',
		lineHeight: 1.2,
		automaticLayout: true,
		readOnly,
		originalEditable: false,
		renderSideBySide: true
	});

	const originalModel = monaco.editor.createModel(originalContent, language);
	const modifiedModel = monaco.editor.createModel(modifiedContent, language);

	diffEditor.setModel({
		original: originalModel,
		modified: modifiedModel
	});

	// `tabSize` e' un'opzione di modello (IGlobalEditorOptions), fuori dalle
	// opzioni di costruzione del diff editor: va applicata sui due editor
	// interni, non su `diffEditor` stesso.
	diffEditor.getOriginalEditor().updateOptions({ ...sharedOptions, readOnly: true });
	diffEditor.getModifiedEditor().updateOptions({ ...sharedOptions, readOnly });

	return diffEditor;
}

/** Riapplica a caldo le preferenze correnti alle istanze vive, senza
 *  ricrearle: cambiare un'impostazione non deve mai riavviare l'editor.
 *  `diffEditor`, se passato, e' l'istanza diff attualmente montata. */
export function applyEditorSettings(diffEditor?: monaco.editor.IStandaloneDiffEditor | null) {
	const sharedOptions = editorSettingsOptions();
	editorInstance?.updateOptions(sharedOptions);
	if (!diffEditor) return;
	diffEditor.updateOptions(sharedOptions);
	diffEditor.getOriginalEditor().updateOptions(sharedOptions);
	diffEditor.getModifiedEditor().updateOptions(sharedOptions);
}

let gutterDebounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Annulla qualsiasi aggiornamento delle decorazioni del gutter in attesa.
 * Da chiamare al cambio modello, alla distruzione dell'editor o quando
 * si effettua un aggiornamento immediato.
 */
export function clearGutterDebounce() {
	if (gutterDebounceTimer !== null) {
		clearTimeout(gutterDebounceTimer);
		gutterDebounceTimer = null;
	}
}

/**
 * Pianifica l'aggiornamento delle decorazioni del gutter con debounce (~150 ms)
 * per evitare di eseguire il diff completo delle righe a ogni battuta di tastiera.
 */
export function scheduleGutterDecorations(run: () => void, delayMs = 150) {
	clearGutterDebounce();
	gutterDebounceTimer = setTimeout(() => {
		gutterDebounceTimer = null;
		run();
	}, delayMs);
}

// Solo l'ultimo HEAD: fra due pause di digitazione cambiano le righe del
// buffer, non la base Git. Nessun indice permanente per scheda inattiva.
let gutterBase: { text: string; lines: string[]; unique: Set<string> } | undefined;

export function updateGutterDecorations(
	editor: monaco.editor.IStandaloneCodeEditor,
	originalText: string | null,
	currentText: string,
	oldDecorationIds: string[] = []
): string[] {
	if (originalText === null || originalText === currentText) {
		gutterBase = undefined;
		return oldDecorationIds.length ? editor.deltaDecorations(oldDecorationIds, []) : oldDecorationIds;
	}

	if (gutterBase?.text !== originalText) {
		const lines = originalText.split(/\r?\n/);
		gutterBase = { text: originalText, lines, unique: new Set(lines) };
	}
	const { lines: origLines, unique: origSet } = gutterBase;
	const currLines = currentText.split(/\r?\n/);

	const newDecorations: monaco.editor.IModelDeltaDecoration[] = [];

	let i = 0, j = 0;
	while (i < origLines.length || j < currLines.length) {
		if (i < origLines.length && j < currLines.length && origLines[i] === currLines[j]) {
			i++;
			j++;
		} else if (j < currLines.length && (!origSet.has(currLines[j]) || i >= origLines.length)) {
			newDecorations.push({
				range: new monaco.Range(j + 1, 1, j + 1, 1),
				options: {
					isWholeLine: true,
					linesDecorationsClassName: 'git-gutter-added'
				}
			});
			j++;
		} else if (i < origLines.length && j < currLines.length && origLines[i] !== currLines[j]) {
			newDecorations.push({
				range: new monaco.Range(j + 1, 1, j + 1, 1),
				options: {
					isWholeLine: true,
					linesDecorationsClassName: 'git-gutter-modified'
				}
			});
			i++;
			j++;
		} else {
			if (j < currLines.length) {
				newDecorations.push({
					range: new monaco.Range(j + 1, 1, j + 1, 1),
					options: {
						isWholeLine: true,
						linesDecorationsClassName: 'git-gutter-deleted'
					}
				});
			}
			i++;
		}
	}

	return editor.deltaDecorations(oldDecorationIds, newDecorations);
}

/** Righe del modello agganciato: la fotografia che lo switch confronta col file che arriva. */
export function getAttachedLines(): string[] | null {
	const model = editorInstance?.getModel();
	return model ? model.getLinesContent() : null;
}

/** Ultima classe di cascata definita in app.css (`.sw-l0` ... `.sw-l11`). */
const DISSOLVE_LAST_STAGGER_CLASS = 11;

/**
 * Dissolvenza mirata dello switch: il testo delle righe visibili che differiscono
 * da `previousLines` (stessa posizione, contenuto diverso) rientra a cascata.
 * Con `previousLines` nullo tutte le righe visibili sono nuove. Le righe uguali,
 * quelle vuote e il resto dell'editor restano fermi. Sono decorazioni inline con
 * classi globali, tolte a fine animazione: il modello resta com'era.
 */
export function dissolveChangedLines(previousLines: string[] | null): void {
	const editor = editorInstance;
	const model = editor?.getModel();
	if (!editor || !model || motionReduced()) return;

	const decorations: monaco.editor.IModelDeltaDecoration[] = [];
	let order = 0;
	for (const range of editor.getVisibleRanges()) {
		for (let line = range.startLineNumber; line <= range.endLineNumber; line++) {
			const maxColumn = model.getLineMaxColumn(line);
			if (maxColumn <= 1) continue;
			if (previousLines && previousLines[line - 1] === model.getLineContent(line)) continue;
			decorations.push({
				range: new monaco.Range(line, 1, line, maxColumn),
				options: {
					inlineClassName: `sw-dissolve-text sw-l${Math.min(order, DISSOLVE_LAST_STAGGER_CLASS)}`
				}
			});
			order += 1;
		}
	}
	if (decorations.length === 0) return;

	const ids = model.deltaDecorations([], decorations);
	window.setTimeout(() => {
		if (!model.isDisposed()) model.deltaDecorations(ids, []);
	}, DISSOLVE_MS + DISSOLVE_MAX_DELAY_MS + 120);
}
