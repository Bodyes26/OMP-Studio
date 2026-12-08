#!/usr/bin/env node
/**
 * Smoke test dell'adapter MCP di OMP Studio, come lo vede un client MCP vero:
 * avvia `studio-mcp.mjs` su stdio, fa l'handshake, elenca i tool e li chiama.
 *
 *   OMP_STUDIO_MCP_CREDENTIAL=<file> node agent-mcp/smoke.mjs                 # sola lettura
 *   ... smoke.mjs --project <id> --enqueue "<prompt>" --key <chiave> [--start] # accoda (e avvia)
 *   ... smoke.mjs --project <id> --job <jobId> [--cursor <c>]                 # riprende un lavoro
 *   ... smoke.mjs --project <id> --job <jobId> --watch [--snapshot out.png] [--present]
 *
 * `--watch` legge lo stato ogni 5 s finche' il lavoro e' finale o serve
 * Maurizio, stampando solo domande, blocchi e risultato finale.
 */

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name) => {
	const index = argv.indexOf(`--${name}`);
	return index >= 0 ? argv[index + 1] : undefined;
};

const adapter = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'studio-mcp.mjs')], {
	stdio: ['pipe', 'pipe', 'inherit'],
	env: process.env
});
const pending = new Map();
let nextId = 1;
createInterface({ input: adapter.stdout }).on('line', (line) => {
	const message = JSON.parse(line);
	pending.get(message.id)?.(message);
	pending.delete(message.id);
});

function rpc(method, params) {
	const id = nextId++;
	adapter.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
	return new Promise((resolve) => pending.set(id, resolve));
}

async function tool(name, args = {}) {
	const { result, error } = await rpc('tools/call', { name, arguments: args });
	if (error) throw new Error(`${name}: ${error.message}`);
	return result;
}

function show(label, result) {
	const text = result.content.find((part) => part.type === 'text')?.text ?? '';
	const images = result.content.filter((part) => part.type === 'image').length;
	console.log(`\n# ${label}${result.isError ? ' (isError)' : ''}${images ? ` [+${images} image]` : ''}\n${text}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
	const init = await rpc('initialize', {
		protocolVersion: '2025-06-18',
		capabilities: {},
		clientInfo: { name: 'studio-mcp-smoke', version: '1.0.0' }
	});
	console.log(`server: ${init.result.serverInfo.name} ${init.result.serverInfo.version}, protocol ${init.result.protocolVersion}`);
	adapter.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
	const { result: list } = await rpc('tools/list', {});
	console.log(`tools: ${list.tools.map((entry) => entry.name).join(', ')}`);

	show('studio_status', await tool('studio_status'));
	show('studio_list_projects', await tool('studio_list_projects'));

	const projectId = option('project');
	let jobId = option('job');
	if (projectId && option('enqueue')) {
		const key = option('key') ?? `smoke-${Date.now()}`;
		const queued = await tool('studio_enqueue_job', { projectId, prompt: option('enqueue'), idempotencyKey: key });
		show(`studio_enqueue_job (key ${key})`, queued);
		jobId = queued.structuredContent?.job?.ref?.jobId ?? jobId;
		if (jobId && flag('start')) show('studio_start_job', await tool('studio_start_job', { projectId, jobId }));
	}
	if (projectId && jobId) {
		let cursor = option('cursor');
		let snapshot = await tool('studio_get_job', { projectId, jobId, ...(cursor ? { cursor } : {}) });
		show('studio_get_job', snapshot);
		cursor = snapshot.structuredContent?.cursor;
		while (flag('watch')) {
			const job = snapshot.structuredContent?.job;
			if (!job || job.final || job.attention) break;
			await sleep(5000);
			snapshot = await tool('studio_get_job', { projectId, jobId, ...(cursor ? { cursor } : {}) });
			cursor = snapshot.structuredContent?.cursor ?? cursor;
			const next = snapshot.structuredContent?.job;
			if (next && (next.final || next.attention)) show('studio_get_job (attention/final)', snapshot);
		}
		const previews = snapshot.structuredContent?.job?.previews ?? [];
		const preview = previews.findLast?.((entry) => entry.render === 'rendered') ?? previews.at(-1);
		if (preview && flag('present')) {
			show('studio_present_preview', await tool('studio_present_preview', { projectId, jobId, previewId: preview.previewId }));
		}
		const out = option('snapshot');
		if (preview && out) {
			const shot = await tool('studio_get_preview_snapshot', { projectId, jobId, previewId: preview.previewId, includeHtml: true });
			show('studio_get_preview_snapshot', shot);
			const image = shot.content.find((part) => part.type === 'image');
			if (image) {
				writeFileSync(out, Buffer.from(image.data, 'base64'));
				console.log(`snapshot written to ${out}`);
			}
			const html = shot.content.find((part) => part.type === 'resource');
			if (html) {
				writeFileSync(`${out}.html`, html.resource.text);
				console.log(`static HTML written to ${out}.html`);
			}
		}
		console.log(`\nresume with: --project ${JSON.stringify(projectId)} --job ${jobId}${cursor ? ` --cursor ${cursor}` : ''}`);
	}
} finally {
	adapter.stdin.end();
}
