import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

import { callStudio, callTool, listTools, loadCredential } from '../agent-mcp/studio-mcp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'a'.repeat(64);
// Percorso corto: i socket Unix su macOS stanno sotto i 104 byte.
const dir = mkdtempSync('/tmp/aga-mcp-');
after(() => rmSync(dir, { recursive: true, force: true }));

interface ContentPart {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

interface ToolResult {
	content: ContentPart[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
}

function credential(name: string, socket: string): string {
	const path = join(dir, `${name}.json`);
	writeFileSync(path, JSON.stringify({ version: 1, hostId: 'host-1', socket, clientId: 'c-test', clientName: 'Hermes test', token: TOKEN }));
	return path;
}

function listen(server: Server, socket: string): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	server.listen(socket, resolve);
	return promise;
}

/** Prova d'identita' attesa dall'adapter per un nonce, con il token di prova. */
function challengeProof(nonce: string): string {
	const tokenHash = createHash('sha256').update(TOKEN, 'utf8').digest('hex');
	return createHmac('sha256', tokenHash).update(`omp-studio-agent:${nonce}`, 'utf8').digest('hex');
}

/** Risponde alla sfida d'identita' e dice se la riga era una sfida. */
function answerChallenge(connection: Socket, line: string): boolean {
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(line) as Record<string, unknown>;
	} catch {
		return false;
	}
	if (typeof parsed.challenge !== 'string') return false;
	const proof = challengeProof(parsed.challenge);
	connection.write(`${JSON.stringify({ v: 1, ok: true, hostId: 'host-1', data: { proof } })}\n`);
	return true;
}

/** Finto Studio: risponde con `reply` e registra le richieste. */
function fakeStudio(socket: string, reply: (request: Record<string, unknown>) => unknown): Promise<{ server: Server; requests: Record<string, unknown>[] }> {
	const requests: Record<string, unknown>[] = [];
	const server = createServer((connection) => {
		createInterface({ input: connection }).on('line', (line) => {
			if (answerChallenge(connection, line)) return;
			const request = JSON.parse(line) as Record<string, unknown>;
			requests.push(request);
			connection.end(`${JSON.stringify(reply(request))}\n`);
		});
	});
	const { promise, resolve } = Promise.withResolvers<{ server: Server; requests: Record<string, unknown>[] }>();
	server.listen(socket, () => resolve({ server, requests }));
	return promise;
}

function errorOf(result: ToolResult): Record<string, unknown> {
	assert.equal(result.isError, true);
	const error = (result.structuredContent?.error ?? {}) as Record<string, unknown>;
	return error;
}

describe('adapter MCP di Studio', () => {
	it('senza credenziale o con credenziale revocata non chiama Studio', async () => {
		const missing = (await callTool('studio_status', {}, {}, ['node', 'x'])) as ToolResult;
		assert.equal(errorOf(missing).code, 'unauthenticated');

		const path = credential('revoked', join(dir, 's1.sock'));
		unlinkSync(path);
		const revoked = (await callTool('studio_status', {}, { OMP_STUDIO_MCP_CREDENTIAL: path }, ['node', 'x'])) as ToolResult;
		assert.equal(errorOf(revoked).code, 'unauthenticated');
		assert.equal(errorOf(revoked).outcome, 'none');
	});

	it('con Studio chiuso risponde studio_unavailable senza effetti', async () => {
		const path = credential('closed', join(dir, 'closed.sock'));
		const result = (await callTool('studio_enqueue_job', { projectId: '/p', prompt: 'x', idempotencyKey: 'k' }, { OMP_STUDIO_MCP_CREDENTIAL: path }, ['node', 'x'])) as ToolResult;
		const error = errorOf(result);
		assert.equal(error.code, 'studio_unavailable');
		assert.equal(error.outcome, 'none');
	});

	it('un timeout di lettura e ripetibile, quello di un\'azione resta sconosciuto', async () => {
		const socket = join(dir, 'hang.sock');
		const server = createServer((connection) => {
			createInterface({ input: connection }).on('line', (line) => {
				answerChallenge(connection, line);
			});
		});
		await listen(server, socket);
		try {
			const loaded = loadCredential(credential('hang', socket));
			if (!loaded.ok) assert.fail('la credenziale deve caricarsi');
			const read = await callStudio(loaded.credential, 'get_job', {}, 50);
			assert.equal(read.ok, false);
			assert.equal(read.error.code, 'timeout');
			assert.equal(read.error.outcome, 'none');
			assert.match(String(read.error.message), /read can be repeated/);
			const write = await callStudio(loaded.credential, 'enqueue', {}, 50);
			assert.equal(write.ok, false);
			assert.equal(write.error.code, 'timeout');
			assert.equal(write.error.outcome, 'unknown');
			assert.match(String(write.error.message), /idempotencyKey/);
		} finally {
			server.close();
		}
	});

	it('una credenziale con socket vuoto e rifiutata senza chiamare Studio', async () => {
		const path = join(dir, 'empty-socket.json');
		writeFileSync(path, JSON.stringify({ version: 1, hostId: 'host-1', socket: '', clientId: 'c-test', token: TOKEN }));
		const result = (await callTool('studio_status', {}, { OMP_STUDIO_MCP_CREDENTIAL: path }, ['node', 'x'])) as ToolResult;
		assert.equal(errorOf(result).code, 'unauthenticated');
	});

	it('un tool sconosciuto risponde con un errore strutturato, non un errore di protocollo', async () => {
		const result = (await callTool('studio_shell', {}, {}, ['node', 'x'])) as ToolResult;
		const error = errorOf(result);
		assert.equal(error.code, 'unsupported');
		assert.equal(error.outcome, 'none');
	});

	it('tiene separate le risposte di chiamate simultanee, anche fuori ordine', async () => {
		const socket = join(dir, 'parallel.sock');
		// La risposta di get_job resta in attesa finche' status non ha risposto:
		// le due chiamate si completano in ordine inverso, senza attese a tempo.
		let slow: Socket | null = null;
		let fastDone = false;
		const flushSlow = () => {
			if (!fastDone || !slow) return;
			const connection = slow;
			slow = null;
			connection.end(`${JSON.stringify({ v: 1, ok: true, hostId: 'host-1', data: { marker: 'slow' } })}\n`);
		};
		const server = createServer((connection) => {
			createInterface({ input: connection }).on('line', (line) => {
				if (answerChallenge(connection, line)) return;
				const request = JSON.parse(line) as Record<string, unknown>;
				if (request.op === 'get_job') {
					slow = connection;
					flushSlow();
					return;
				}
				fastDone = true;
				connection.end(`${JSON.stringify({ v: 1, ok: true, hostId: 'host-1', data: { marker: 'fast' } })}\n`);
				flushSlow();
			});
		});
		await listen(server, socket);
		try {
			const env = { OMP_STUDIO_MCP_CREDENTIAL: credential('parallel', socket) };
			const [jobs, status] = await Promise.all([
				callTool('studio_get_job', { projectId: '/p', jobId: 'j1' }, env, ['node', 'x']),
				callTool('studio_status', {}, env, ['node', 'x'])
			]);
			const jobResult = jobs as ToolResult;
			const statusResult = status as ToolResult;
			const jobMeta = jobResult.structuredContent ?? {};
			const statusMeta = statusResult.structuredContent ?? {};
			assert.equal(jobMeta.marker, 'slow');
			assert.equal(jobMeta.jobId, undefined);
			assert.equal(statusMeta.marker, 'fast');
			assert.ok(statusMeta.capabilities);
		} finally {
			server.close();
		}
	});

	it('passa gli errori strutturati di Studio e non espone mai il token', async () => {
		const socket = join(dir, 'ready.sock');
		const { server, requests } = await fakeStudio(socket, (request) =>
			request.op === 'enqueue'
				? { v: 1, ok: false, hostId: 'host-1', error: { code: 'not_ready', message: 'Studio window is not ready yet', outcome: 'none' } }
				: { v: 1, ok: true, hostId: 'host-1', data: { protocol: 1, frontendReady: true, client: { id: 'c-test' } } }
		);
		try {
			const env = { OMP_STUDIO_MCP_CREDENTIAL: credential('ready', socket) };
			const status = (await callTool('studio_status', {}, env, ['node', 'x'])) as ToolResult;
			assert.equal(status.isError, undefined);
			assert.equal(status.structuredContent?.hostId, 'host-1');
			assert.ok(status.structuredContent?.capabilities);
			const notReady = (await callTool('studio_enqueue_job', { projectId: '/p', prompt: 'x', idempotencyKey: 'k' }, env, ['node', 'x'])) as ToolResult;
			assert.equal(errorOf(notReady).code, 'not_ready');
			assert.equal(requests[1].op, 'enqueue');
			assert.equal(requests[1].token, TOKEN, 'il token va solo sul socket');
			for (const result of [status, notReady]) assert.ok(!JSON.stringify(result).includes(TOKEN));
		} finally {
			server.close();
		}
	});

	it('consegna lo snapshot come ImageContent con metadati separati', async () => {
		const socket = join(dir, 'shot.sock');
		const { server } = await fakeStudio(socket, () => ({
			v: 1,
			ok: true,
			hostId: 'host-1',
			data: {
				preview: { previewId: 'call-1', render: 'rendered', width: 640, height: 480 },
				image: { mimeType: 'image/png', data: 'iVBORw0KGgo=' },
				staticHtml: { html: '<!doctype html><p>ok</p>', bytes: 24, limits: 'no scripts' },
				unavailable: []
			}
		}));
		try {
			const env = { OMP_STUDIO_MCP_CREDENTIAL: credential('shot', socket) };
			const args = { projectId: '/p', jobId: 'j1', previewId: 'call-1', includeHtml: true };
			const result = (await callTool('studio_get_preview_snapshot', args, env, ['node', 'x'])) as ToolResult;
			assert.deepEqual(result.content.map((part) => part.type), ['text', 'image', 'resource']);
			assert.equal(result.content[1].mimeType, 'image/png');
			const meta = result.structuredContent ?? {};
			assert.equal(meta.jobId, 'j1');
			assert.ok(!JSON.stringify(meta).includes('iVBORw0KGgo='), 'i metadati non duplicano l\'immagine');
		} finally {
			server.close();
		}
	});

	it('un messaggio JSON valido ma non JSON-RPC non chiude l\'adapter', async () => {
		const child = spawn(process.execPath, [join(ROOT, 'agent-mcp', 'studio-mcp.mjs')], { stdio: ['pipe', 'pipe', 'inherit'], env: {} });
		const lines = createInterface({ input: child.stdout });
		const replies: Record<string, unknown>[] = [];
		const got = Promise.withResolvers<void>();
		const exited = Promise.withResolvers<number | null>();
		lines.on('line', (line) => {
			replies.push(JSON.parse(line) as Record<string, unknown>);
			if (replies.length === 2) got.resolve();
		});
		child.on('exit', exited.resolve);
		child.stdin.write('null\n');
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })}\n`);
		const first = await Promise.race([got.promise.then(() => 'replies' as const), exited.promise.then(() => 'exit' as const)]);
		assert.equal(first, 'replies', 'l\'adapter non deve terminare su un messaggio non valido');
		child.stdin.end();
		assert.equal(await exited.promise, 0);
		assert.equal(replies[0].id, null);
		const invalid = replies[0].error;
		assert.equal(typeof invalid, 'object');
		assert.ok(invalid !== null && 'code' in invalid);
		assert.equal(invalid.code, -32600);
		assert.equal(replies[1].id, 3);
		assert.deepEqual(replies[1].result, {});
	});

	it('parla MCP su stdio: handshake ed elenco dei tool, nessun tool generico', async () => {
		const child = spawn(process.execPath, [join(ROOT, 'agent-mcp', 'studio-mcp.mjs')], { stdio: ['pipe', 'pipe', 'inherit'], env: {} });
		const lines = createInterface({ input: child.stdout });
		const replies: Record<string, unknown>[] = [];
		const { promise: done, resolve } = Promise.withResolvers<void>();
		lines.on('line', (line) => {
			replies.push(JSON.parse(line) as Record<string, unknown>);
			if (replies.length === 2) resolve();
		});
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })}\n`);
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
		await done;
		child.stdin.end();
		const init = replies[0].result as { protocolVersion: string; serverInfo: { name: string } };
		assert.equal(init.protocolVersion, '2025-06-18');
		assert.equal(init.serverInfo.name, 'omp-studio');
		const names = (replies[1].result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
		assert.deepEqual(names, listTools().map((tool: { name: string }) => tool.name));
		for (const name of names) assert.doesNotMatch(name, /shell|pty|sql|exec|relay|ipc/i);
	});
});

describe('adapter MCP di Studio: chiusura di stdin', () => {
	it('consegna una risposta grande anche se il client chiude stdin subito', async () => {
		const blob = 'x'.repeat(1024 * 1024);
		const socket = join(dir, 'large.sock');
		const server = createServer((connection) => {
			createInterface({ input: connection }).on('line', (line) => {
				if (answerChallenge(connection, line)) return;
				connection.end(`${JSON.stringify({ v: 1, ok: true, hostId: 'host-1', data: { frontendReady: true, blob } })}\n`);
			});
		});
		await listen(server, socket);
		try {
			const child = spawn(process.execPath, [join(ROOT, 'agent-mcp', 'studio-mcp.mjs')], {
				stdio: ['pipe', 'pipe', 'inherit'],
				env: { OMP_STUDIO_MCP_CREDENTIAL: credential('large', socket) }
			});
			let out = '';
			child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
			child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'studio_status', arguments: {} } })}\n`);
			const exited = Promise.withResolvers<number | null>();
			child.on('exit', exited.resolve);
			const code = await exited.promise;
			assert.equal(code, 0);
			const reply = JSON.parse(out.trim()) as { id: number; result: ToolResult };
			assert.equal(reply.id, 9);
			assert.equal(reply.result.structuredContent?.blob, blob);
		} finally {
			server.close();
		}
	});
	it('risponde alle chiamate in corso anche se il client chiude stdin subito', async () => {
		const socket = join(dir, 'slow.sock');
		const server = createServer((connection) => {
			createInterface({ input: connection }).on('line', (line) => {
				if (answerChallenge(connection, line)) return;
				setTimeout(() => connection.end(`${JSON.stringify({ v: 1, ok: true, hostId: 'host-1', data: { frontendReady: true } })}\n`), 300);
			});
		});
		await new Promise<void>((resolve) => server.listen(socket, resolve));
		try {
			const child = spawn(process.execPath, [join(ROOT, 'agent-mcp', 'studio-mcp.mjs')], {
				stdio: ['pipe', 'pipe', 'inherit'],
				env: { OMP_STUDIO_MCP_CREDENTIAL: credential('slow', socket) }
			});
			let out = '';
			child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
			child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'studio_status', arguments: {} } })}\n`);
			const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
			assert.equal(code, 0);
			const reply = JSON.parse(out.trim()) as { id: number; result: ToolResult };
			assert.equal(reply.id, 7);
			assert.equal(reply.result.structuredContent?.hostId, 'host-1');
		} finally {
			server.close();
		}
	});
});
