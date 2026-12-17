import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	appendSelectionReference,
	formatSelectionReferenceBlock,
	resolveSelectionFromEditor
} from '../src/lib/agent/selectionContext.ts';
import { EDITOR_CONTEXT_MARKER } from '../src/lib/editor/editorContextParsing.ts';
import type { ActiveEditorInfo, EditorSelectionInfo } from '../src/lib/editor/activeEditor.ts';

function editorInfo(path: string, over: Partial<EditorSelectionInfo> = {}): ActiveEditorInfo {
	return {
		activePath: path,
		selection: {
			selectionText: 'const answer = 42;',
			startLine: 12,
			startColumn: 1,
			endLine: 27,
			endColumn: 8,
			hasFocus: true,
			cursorLine: 27,
			cursorColumn: 8,
			...over
		}
	};
}

describe('Contesto selezione editor: isolamento, dinamico e istantanea', () => {
	it('estrae file relativo e righe dalla selezione attiva', () => {
		const res = resolveSelectionFromEditor(editorInfo('/repo/file.txt'), '/repo', 'file.txt');
		assert.ok(res);
		assert.equal(res.reference.file, 'file.txt');
		assert.equal(res.reference.startLine, 12);
		assert.equal(res.reference.endLine, 27);
		assert.equal(res.reference.snapshot, false);
		assert.equal(res.selectedText, 'const answer = 42;');
	});

	it('ignora il solo cursore senza intervallo selezionato', () => {
		const res = resolveSelectionFromEditor(
			editorInfo('/repo/file.txt', { selectionText: '', startLine: 12, endLine: 12 }),
			'/repo',
			'file.txt'
		);
		assert.equal(res, null);
	});

	it('non attribuisce la selezione a un progetto diverso o a un editor rimasto su un altro file', () => {
		assert.equal(resolveSelectionFromEditor(editorInfo('/other/file.txt'), '/repo', 'file.txt'), null);
		assert.equal(resolveSelectionFromEditor(editorInfo('/repo/other.txt'), '/repo', 'file.txt'), null);
		assert.equal(resolveSelectionFromEditor(editorInfo('/repo/file.txt'), '/repo', null), null);
	});

	it('normalizza i ritorni a capo e il verso della selezione', () => {
		const res = resolveSelectionFromEditor(
			editorInfo('/repo/src/a.ts', {
				startLine: 30,
				startColumn: 9,
				endLine: 10,
				endColumn: 2
			}),
			'/repo',
			'src/a.ts'
		);
		assert.ok(res);
		assert.equal(res.reference.startLine, 10);
		assert.equal(res.reference.endLine, 30);
		assert.equal(res.reference.startColumn, 2);
		assert.equal(res.reference.endColumn, 9);
	});

	it('scrive il riferimento dinamico senza copiare il codice selezionato', () => {
		const resolved = resolveSelectionFromEditor(editorInfo('/repo/file.txt'), '/repo', 'file.txt');
		assert.ok(resolved);
		const block = formatSelectionReferenceBlock(resolved.reference);
		assert.ok(block?.startsWith(EDITOR_CONTEXT_MARKER));
		assert.ok(block?.includes('Dynamic reference'));
		assert.ok(block?.includes('`file.txt` (lines 12-27)'));
		assert.ok(!block?.includes('const answer = 42;'));
	});

	it('include il codice solo nel riferimento con istantanea e non duplica il blocco', () => {
		const resolved = resolveSelectionFromEditor(editorInfo('/repo/file.txt'), '/repo', 'file.txt');
		assert.ok(resolved);
		const snapshot = { ...resolved.reference, snapshot: true, text: resolved.selectedText };
		const block = formatSelectionReferenceBlock(snapshot);
		assert.ok(block?.includes('Snapshot reference'));
		assert.ok(block?.includes('const answer = 42;'));

		const once = appendSelectionReference('sì, procedi', snapshot);
		assert.ok(once.includes(EDITOR_CONTEXT_MARKER));
		assert.ok(once.includes('sì, procedi'));
		assert.equal(appendSelectionReference(once, snapshot), once);
	});
});
