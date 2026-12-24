// Stub minimale di Monaco per montare Editor.svelte in Node senza editor reale.
// Registra i contenuti di modello che il componente gli consegna, cosi' i test
// possono verificare cosa mostra l'editor dopo le letture.
export const monacoState = {
	models: new Map(),
	activeModelPath: null,
	changeListeners: new Set(),
	disposed: []
};

export function resetMonacoState() {
	monacoState.models.clear();
	monacoState.activeModelPath = null;
	monacoState.changeListeners.clear();
	monacoState.disposed = [];
}

function makeModel(path) {
	const existing = monacoState.models.get(path);
	if (existing) return existing;
	const model = {
		path,
		content: '',
		getValue() {
			return model.content;
		},
		getValueLength() {
			return model.content.length;
		},
		getValueInRange() {
			return '';
		},
		dispose() {}
	};
	monacoState.models.set(path, model);
	return model;
}

export function openFileModel(abs, content) {
	const model = makeModel(abs);
	model.content = content;
	monacoState.activeModelPath = abs;
}

export function getCurrentFileContent(abs) {
	return monacoState.models.has(abs) ? monacoState.models.get(abs).content : null;
}

export function disposeFileModel(abs) {
	monacoState.models.delete(abs);
	monacoState.disposed.push(abs);
}

export function updateFileModelContent(abs, content) {
	const model = makeModel(abs);
	model.content = content;
	return null;
}

export function setModelContent(abs, content) {
	const model = makeModel(abs);
	model.content = content;
	for (const listener of [...monacoState.changeListeners]) listener();
}

export function getActiveModelContent() {
	const active = monacoState.activeModelPath;
	return active ? monacoState.models.get(active)?.content ?? null : null;
}

const fakeEditor = {
	onContextMenu() {
		return { dispose() {} };
	},
	onDidChangeModelContent(listener) {
		monacoState.changeListeners.add(listener);
		return {
			dispose() {
				monacoState.changeListeners.delete(listener);
			}
		};
	},
	onDidChangeCursorSelection() {
		return { dispose() {} };
	},
	onDidChangeModel() {
		return { dispose() {} };
	},
	getModel() {
		const active = monacoState.activeModelPath;
		return active ? monacoState.models.get(active) ?? null : null;
	},
	getSelection() {
		return null;
	},
	getOption() {
		return false;
	},
	trigger() {},
	focus() {},
	layout() {},
	updateOptions() {},
	dispose() {}
};

export function getEditorInstance() {
	return fakeEditor;
}

export function revealLineInEditor() {
	return true;
}

export function createDiffEditorInstance() {
	const side = {
		onContextMenu() {
			return { dispose() {} };
		},
		getSelection() {
			return null;
		},
		trigger() {}
	};
	return {
		getModel() {
			return { original: null, modified: null };
		},
		getOriginalEditor() {
			return side;
		},
		getModifiedEditor() {
			return side;
		},
		dispose() {}
	};
}

export function updateGutterDecorations() {
	return [];
}

export function applyEditorSettings() {}
export function clearGutterDebounce() {}
export function scheduleGutterDecorations(callback) {
	if (typeof callback === 'function') callback();
}
export function getAttachedLines() {
	return [];
}
export function dissolveChangedLines() {}
export function getSymbolAtCursor() {
	return null;
}

export const editor = {
	EditorOption: { readOnly: 1 },
	defineTheme() {},
	setTheme() {}
};

export class Range {
	constructor(a, b, c, d) {
		this.startLineNumber = a;
		this.startColumn = b;
		this.endLineNumber = c;
		this.endColumn = d;
	}
}
