import { it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FRAME_BYTES } from '$remote-protocol';
import { sessionRegistry } from '../src/lib/agent/sessionRegistry.ts';
import type { AgentSession } from '../src/lib/agent/session.svelte.ts';
import { newDesign, putBoard } from '../src/lib/design/document.ts';
import { designFiles } from '../src/lib/design/folder.ts';
import { boardChunk, remoteDesign } from '../src/lib/remote/designCommands.ts';

it('R-REM-45: il documento arriva integro anche con escape JSON e un carattere a cavallo di due frame', () => {
	const source = '\u0000'.repeat(79999) + '\u{1D11E}' + 'è'.repeat(95000);
	let offset: number | null = 0;
	let html = '';
	while (offset !== null) {
		const chunk = boardChunk(source, offset);
		assert.ok(Buffer.byteLength(JSON.stringify(chunk)) < MAX_FRAME_BYTES);
		assert.ok(chunk.html.isWellFormed());
		html += chunk.html;
		offset = chunk.next;
	}
	assert.equal(html, source);
	assert.throws(() => boardChunk(source, -1));
});

it('R-REM-45: tavola della versione richiesta, approvazione solo nella chat di origine e mai sopra una domanda', async t => {
	const projectId = 'remote-design';
	const path = '/remote-design';
	const { doc, id } = putBoard(newDesign('Orari'), { name: 'Sera', interactive: true, width: 390, height: 844, html: '<button>Conferma orario</button>' });
	const files = Object.fromEntries(designFiles(doc));
	const sent: string[] = [];
	const marks: unknown[] = [];
	const session = { scope: 'main', projectKey: projectId, laneId: 'main', sessionId: 'other', isOpen: true, isReady: true, entries: [], pendingUi: false,
		prompt: async (message: string) => { sent.push(message); return 'sent'; } };
	const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
	t.after(() => {
		sessionRegistry.removeLaneSession(projectId, 'main');
		if (prior) Object.defineProperty(globalThis, 'window', prior);
		else Reflect.deleteProperty(globalThis, 'window');
	});
	sessionRegistry.setLaneSession(projectId, 'main', session as unknown as AgentSession);
	Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
		invoke: async (cmd: string, args: Record<string, unknown>) => {
			assert.equal(args.projectPath, path);
			switch (cmd) {
				case 'design_overview': return { designs: [{ id: 'time', name: 'Orari' }], working: [] };
				case 'design_history': return [{ hash: 'rev1', turn: 'turn1', sessionId: 'source', toolCallId: 'call1', title: 'Orari' }];
				case 'design_files': assert.equal(args.rev, 'rev1'); return files;
				case 'design_mark': marks.push(args.event); return 'rev2';
				default: throw new Error(cmd);
			}
		}
	} } });
	const check = async () => {};
	const ref = { projectId, designId: 'time', rev: 'rev1', boardId: id };
	const page = await remoteDesign(path, { ...ref, kind: 'design_html', offset: 0 }, check);
	assert.ok('html' in page && page.html.includes('Conferma orario'));
	await assert.rejects(remoteDesign(path, { ...ref, kind: 'design_html', rev: 'HEAD', offset: 0 }, check), { code: 'not_found' });
	const feedback = { ...ref, kind: 'design_feedback', action: 'approve', note: 'Va bene' } as const;
	await assert.rejects(remoteDesign(path, feedback, check), { code: 'rejected' });
	session.sessionId = 'source';
	session.pendingUi = true;
	await assert.rejects(remoteDesign(path, feedback, check), { code: 'rejected' });
	assert.deepEqual(marks, []);
	assert.deepEqual(sent, []);
	session.pendingUi = false;
	assert.deepEqual(await remoteDesign(path, feedback, check), { laneId: 'main' });
	assert.deepEqual(marks, [{ kind: 'approve', rev: 'rev1' }]);
	assert.ok(sent[0]?.includes(`[studio-design:time@V1#${id}]`));
	assert.match(sent[0]!, /Va bene/);
});
