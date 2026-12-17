import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PieceTreeTextBufferBuilder } from '../node_modules/monaco-editor/esm/vs/editor/common/model/pieceTreeTextBuffer/pieceTreeTextBufferBuilder.js';
import { Range } from '../node_modules/monaco-editor/esm/vs/editor/common/core/range.js';
import {
	EDITOR_CONTEXT_MARKER,
	SOURCE_HINTS_MARKER,
	GIT_CONTEXT_MARKER,
	formatEditorContext,
	parseEditorContext,
	splitMessageAndEditorContext,
	stripEditorContext
} from '../src/lib/editor/editorContextParsing.ts';
describe('Editor Context: parsing, split e formattazione', () => {
	describe('formatEditorContext', () => {
		it('ritorna null senza riferimenti', () => {
			assert.equal(formatEditorContext([]), null);
		});

		it('formatta un riferimento dinamico con percorso e righe senza codice', () => {
			const res = formatEditorContext([{ file: 'src/file.txt', startLine: 12, endLine: 27 }]);
			assert.ok(res?.includes(EDITOR_CONTEXT_MARKER));
			assert.ok(res?.includes('- Dynamic reference (resolve current file at start): `src/file.txt` (lines 12-27)'));
			assert.ok(!res?.includes('```'));
			assert.ok(!res?.includes('Open files'));
		});

		it('formatta una riga singola come line N', () => {
			const res = formatEditorContext([{ file: 'src/file.txt', startLine: 7, endLine: 7 }]);
			assert.ok(res?.includes('`src/file.txt` (line 7)'));
		});

		it('include il contenuto solo per un istantanea esplicita', () => {
			const res = formatEditorContext([
				{
					file: 'src/file.txt',
					startLine: 10,
					endLine: 12,
					snapshot: true,
					text: 'const answer = 42;'
				}
			]);
			assert.ok(res?.includes('- Snapshot reference (captured at composition time): `src/file.txt` (lines 10-12):'));
			assert.ok(res?.includes('```\nconst answer = 42;\n```'));
		});

		it('non include il testo se il riferimento resta dinamico', () => {
			const res = formatEditorContext([
				{ file: 'src/file.txt', startLine: 10, endLine: 12, text: 'const answer = 42;' }
			]);
			assert.ok(res?.includes('Dynamic reference'));
			assert.ok(!res?.includes('const answer = 42;'));
		});

		it('usa un recinto piu lungo se il testo contiene backtick tripli e lo rilegge intero', () => {
			const text = '```\ncode\n```';
			const block = formatEditorContext([
				{ file: 'src/readme.md', startLine: 1, endLine: 3, snapshot: true, text }
			]);
			assert.ok(block?.includes('````\n'));
			const parsed = parseEditorContext(block!);
			assert.equal(parsed?.selection?.text, text);
		});
	});

	describe('parseEditorContext', () => {
		it('parsa correttamente open files, file attivo e selezione', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}
- Open files: \`src/main.rs\`, \`src/lib.rs\`
- Active file: \`src/main.rs\` (line 42, col 10)
- Active selection in \`src/main.rs\` (lines 40-50):
\`\`\`
fn main() {
    println!("hello");
}
\`\`\``;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.deepEqual(parsed.openFiles, ['src/main.rs', 'src/lib.rs']);
			assert.equal(parsed.activeFile, 'src/main.rs');
			assert.deepEqual(parsed.cursor, { line: 42, column: 10 });
			assert.ok(parsed.selection);
			assert.equal(parsed.selection.file, 'src/main.rs');
			assert.equal(parsed.selection.lineRange, 'lines 40-50');
			assert.equal(parsed.selection.startLine, 40);
			assert.equal(parsed.selection.text, 'fn main() {\n    println!("hello");\n}');
		});

		it('gestisce backtick all\'interno del codice selezionato', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}
- Active file: \`src/test.ts\` (line 12, col 1)
- Active selection in \`src/test.ts\` (line 12):
\`\`\`ts
const x = \`hello \${world}\`;
\`\`\``;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.equal(parsed.activeFile, 'src/test.ts');
			assert.ok(parsed.selection);
			assert.equal(parsed.selection.text, 'const x = `hello ${world}`;');
		});

		it('supporta ritorni a capo Windows CRLF', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}\r\n- Open files: \`index.html\`\r\n- Active file: \`index.html\` (line 1)\r\n`;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.deepEqual(parsed.openFiles, ['index.html']);
			assert.equal(parsed.activeFile, 'index.html');
			assert.deepEqual(parsed.cursor, { line: 1, column: undefined });
		});

		it('restituisce null se non contiene elementi validi', () => {
			assert.equal(parseEditorContext(''), null);
			assert.equal(parseEditorContext('[Editor Context]\nnessun dato valido'), null);
		});

		it('parsa riferimento dinamico senza file aperti né codice', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}
- Dynamic reference (resolve current file at start): \`file.txt\` (lines 12-27)`;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.deepEqual(parsed.openFiles, []);
			assert.equal(parsed.activeFile, null);
			assert.equal(parsed.selection?.file, 'file.txt');
			assert.equal(parsed.selection?.lineRange, 'lines 12-27');
			assert.equal(parsed.selection?.startLine, 12);
			assert.equal(parsed.selection?.endLine, 27);
			assert.equal(parsed.selection?.text, '');
			assert.equal(parsed.selection?.kind, 'dynamic');
		});

		it('parsa istantanea con codice e riferimenti multipli in ordine', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}
- Dynamic reference (resolve current file at start): \`src/a.ts\` (line 4)
- Snapshot reference (captured at composition time): \`src/b.ts\` (lines 2-3):
\`\`\`ts
const x = \`backtick\`;
const y = 2;
\`\`\``;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.equal(parsed.references?.length, 2);
			assert.equal(parsed.references?.[0].kind, 'dynamic');
			assert.equal(parsed.references?.[1].kind, 'snapshot');
			assert.equal(parsed.references?.[1].file, 'src/b.ts');
			assert.equal(parsed.references?.[1].startLine, 2);
			assert.equal(parsed.references?.[1].endLine, 3);
			assert.equal(parsed.references?.[1].text, 'const x = `backtick`;\nconst y = 2;');
		});

		it('non scambia per riferimenti le righe di codice contenute in un istantanea', () => {
			const raw = `${EDITOR_CONTEXT_MARKER}
- Snapshot reference (captured at composition time): \`src/a.ts\` (line 1):
\`\`\`
- Dynamic reference (resolve current file at start): \`src/fake.ts\` (line 9)
\`\`\``;
			const parsed = parseEditorContext(raw);
			assert.ok(parsed);
			assert.equal(parsed.references?.length, 1);
			assert.equal(parsed.references?.[0].file, 'src/a.ts');
			assert.equal(parsed.references?.[0].text, '- Dynamic reference (resolve current file at start): `src/fake.ts` (line 9)');
		});
	});

	describe('splitMessageAndEditorContext', () => {
		it('preserva messaggi senza marcatore di contesto', () => {
			const text = 'Ciao, come stai?';
			const res = splitMessageAndEditorContext(text);
			assert.equal(res.userMessage, text);
			assert.equal(res.context, null);
			assert.equal(res.rawContext, null);
		});

		it('separa il messaggio utente dal contesto editor', () => {
			const text = `Come rifattorizzo questa funzione?

${EDITOR_CONTEXT_MARKER}
- Open files: \`src/auth.ts\`
- Active file: \`src/auth.ts\` (line 20)
- Active selection in \`src/auth.ts\` (lines 20-30):
\`\`\`
export function login() {}
\`\`\``;
			const res = splitMessageAndEditorContext(text);
			assert.equal(res.userMessage, 'Come rifattorizzo questa funzione?');
			assert.ok(res.context);
			assert.equal(res.context.activeFile, 'src/auth.ts');
			assert.equal(res.context.selection?.text, 'export function login() {}');
		});

		it('gestisce prompt contenente solo contesto editor', () => {
			const text = `${EDITOR_CONTEXT_MARKER}\n- Open files: \`test.py\``;
			const res = splitMessageAndEditorContext(text);
			assert.equal(res.userMessage, '');
			assert.ok(res.context);
			assert.deepEqual(res.context.openFiles, ['test.py']);
		});

		it('taglia al marcatore piu precoce tra Source Hints, Git ed Editor Context continuando a parsare l Editor Context', () => {
			const text = `Messaggio utente\n\n${SOURCE_HINTS_MARKER}\nNote: ...\n\n${GIT_CONTEXT_MARKER}\n- [M] file.ts\n\n${EDITOR_CONTEXT_MARKER}\n- Open files: \`src/a.ts\``;
			const res = splitMessageAndEditorContext(text);
			assert.equal(res.userMessage, 'Messaggio utente');
			assert.ok(res.context);
			assert.deepEqual(res.context.openFiles, ['src/a.ts']);
		});
	});

	describe('stripEditorContext', () => {
		it('rimuove il blocco di contesto lasciando solo il messaggio utente', () => {
			const text = `Domanda utente\n\n${EDITOR_CONTEXT_MARKER}\n- Open files: \`a.ts\``;
			assert.equal(stripEditorContext(text), 'Domanda utente');
		});

		it('non altera messaggi privi del marcatore', () => {
			const text = 'Messaggio semplice';
			assert.equal(stripEditorContext(text), 'Messaggio semplice');
		});

		it('rimuove i blocchi tagliando al marcatore piu precoce di Source Hints o Git Context', () => {
			const text = `Messaggio utente\n\n${SOURCE_HINTS_MARKER}\nNote: ...\n\n${GIT_CONTEXT_MARKER}\n- [M] file.ts`;
			assert.equal(stripEditorContext(text), 'Messaggio utente');
		});
	});

	describe('Preservazione BOM e baseline dirty check', () => {
		it('preserva il BOM UTF-8 (\\uFEFF) evitando falsi positivi di modifica al caricamento', () => {
			const bom = '\uFEFF';
			const rawContentWithBom = `${bom}Public Class Form1\r\nEnd Class\r\n`;

			const builder = new PieceTreeTextBufferBuilder();
			builder.acceptChunk(rawContentWithBom);
			const factory = builder.finish();
			const { textBuffer } = factory.create(1);

			const range = new Range(1, 1, textBuffer.getLineCount(), textBuffer.getLineLength(textBuffer.getLineCount()) + 1);

			// Senza preservazione del BOM (comportamento predefinito errato di Monaco):
			const strippedContent = textBuffer.getValueInRange(range, 0);
			assert.notEqual(strippedContent, rawContentWithBom, 'Il testo senza BOM differisce da quello letto da disco');

			// Con preservazione del BOM (comportamento corretto di getCurrentFileContent):
			const preservedContent = textBuffer.getBOM() + textBuffer.getValueInRange(range, 0);
			assert.equal(preservedContent, rawContentWithBom, 'Il testo con BOM preservato coincide esattamente con il file');
		});

		it('non aggiunge BOM a file che ne sono privi', () => {
			const plainText = 'console.log("hello");\n';

			const builder = new PieceTreeTextBufferBuilder();
			builder.acceptChunk(plainText);
			const factory = builder.finish();
			const { textBuffer } = factory.create(1);

			const range = new Range(1, 1, textBuffer.getLineCount(), textBuffer.getLineLength(textBuffer.getLineCount()) + 1);
			const content = textBuffer.getBOM() + textBuffer.getValueInRange(range, 0);
			assert.equal(content, plainText);
		});
	});
});
