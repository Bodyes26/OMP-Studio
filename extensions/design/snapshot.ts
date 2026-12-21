// Snapshot e misure delle tavole di Studio Design (SD-013).
//
// Nessun browser ne' server: la tavola si disegna con il nucleo
// (frameDocumentHtml) in un file della cartella di Studio, fuori dal progetto,
// e lo snapshot si chiede allo stesso percorso di `studio_preview` (file di
// scambio in ~/.omp-studio/previews, render nell'iframe sandbox di Studio).
// L'harness dell'anteprima restituisce anche le misure di ogni livello: si
// tengono accanto al render e valgono finche' la tavola non cambia.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { frameSource, pageFrames, topLevelOf } from "../../src/lib/design/document.ts";
import type { LayoutMap, NodeRecord, PaperDocument } from "../../src/lib/design/core.ts";
import type { DesignStore } from "./store.ts";

export interface PreviewAck {
	ok: boolean;
	errors?: Array<{ message: string }>;
	width?: number;
	height?: number;
	snapshot?: { mimeType: string; data: string };
	snapshotError?: string;
	layout?: LayoutMap;
}

function writeAtomic(path: string, content: string): void {
	const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
	writeFileSync(tmp, content, "utf8");
	try {
		renameSync(tmp, path);
	} catch {
		try {
			unlinkSync(path);
		} catch {}
		renameSync(tmp, path);
	}
}

function exchangeDir(env: NodeJS.ProcessEnv): string | null {
	if (process.platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "omp-studio", "previews");
	if (env.HOME) return join(env.HOME, ".omp-studio", "previews");
	return null;
}

async function waitForAck(path: string, timeoutMs: number, signal?: AbortSignal): Promise<PreviewAck | null> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline && !signal?.aborted) {
		try {
			return JSON.parse(readFileSync(path, "utf8")) as PreviewAck;
		} catch {
			// Assente o scritto a meta': si riprova al giro dopo.
		}
		await sleep(150);
	}
	return null;
}

const hashOf = (html: string) => createHash("sha1").update(html).digest("hex");
const layoutFile = (store: DesignStore, id: string, frameId: string) => join(store.renderDir(id), `${frameId.replace(/[^A-Za-z0-9_-]/g, "_")}.layout.json`);

export interface SnapshotResult {
	ack: PreviewAck | null;
	/** Tavola catturata: per un livello interno e' quella che lo contiene. */
	frame: NodeRecord;
	renderPath: string;
}

/**
 * Disegna la tavola che contiene `nodeId` e chiede a Studio lo snapshot. Lo
 * scambio e' lo stesso di studio_preview: Studio mostra il render anche
 * all'utente, nella colonna dell'anteprima.
 */
export async function snapshotFrame(
	store: DesignStore,
	id: string,
	doc: PaperDocument,
	nodeId: string,
	origin: { title: string; sessionId: string; toolCallId: string },
	opts: { timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}
): Promise<SnapshotResult> {
	const env = opts.env ?? process.env;
	const frame = topLevelOf(doc, nodeId);
	const dir = store.renderDir(id);
	mkdirSync(dir, { recursive: true });
	const fileName = `${frame.id.replace(/[^A-Za-z0-9_-]/g, "_")}.html`;
	const html = frameSource(doc, frame.id);
	writeAtomic(join(dir, fileName), html);

	const base = exchangeDir(env);
	if (!base) throw new Error("Cannot find Studio's preview exchange folder.");
	mkdirSync(base, { recursive: true });
	const exchangeId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const payload = {
		version: 1,
		id: exchangeId,
		title: origin.title,
		file_path: fileName,
		// La cartella del render e' quella di Studio: il progetto non viene toccato (SD-015).
		cwd: dir,
		session_id: origin.sessionId,
		lane_id: env.OMP_LANE_ID?.trim() || undefined,
		project_id: env.OMP_PROJECT_ID?.trim() || undefined,
		snapshot: true,
		// La corsia mostra il render dentro Studio Design, non nell'anteprima.
		design_id: id,
		tool_call_id: origin.toolCallId,
		created_at: new Date().toISOString()
	};
	writeAtomic(join(base, `${exchangeId}.json`), JSON.stringify(payload, null, 2));
	const ackPath = join(base, `${exchangeId}.ack.json`);
	const ack = await waitForAck(ackPath, opts.timeoutMs ?? 15_000, opts.signal);
	rmSync(ackPath, { force: true });
	if (ack?.layout) writeAtomic(layoutFile(store, id, frame.id), JSON.stringify({ hash: hashOf(html), layout: ack.layout }));
	return { ack, frame, renderPath: join(dir, fileName) };
}

/**
 * Avvisa Studio che `id` ha una versione nuova: la corsia apre (o aggiorna)
 * Studio Design. Nessun render: `render: false` e nessun file.
 */
export function notifyDesign(
	cwd: string,
	id: string,
	origin: { title: string; sessionId: string; toolCallId: string },
	env: NodeJS.ProcessEnv = process.env
): void {
	const base = exchangeDir(env);
	if (!base) return;
	mkdirSync(base, { recursive: true });
	const exchangeId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const payload = {
		version: 1,
		id: exchangeId,
		title: origin.title,
		file_path: "",
		cwd,
		session_id: origin.sessionId,
		lane_id: env.OMP_LANE_ID?.trim() || undefined,
		project_id: env.OMP_PROJECT_ID?.trim() || undefined,
		snapshot: false,
		design_id: id,
		render: false,
		tool_call_id: origin.toolCallId,
		created_at: new Date().toISOString()
	};
	writeAtomic(join(base, `${exchangeId}.json`), JSON.stringify(payload, null, 2));
}

/**
 * Misure note per le tavole di una pagina: quelle dell'ultimo snapshot di ogni
 * tavola, solo se la tavola e' ancora identica a quella misurata. Null se
 * nessuna tavola e' misurata: get_basic_info e get_tree_summary mostrano «?».
 */
export function knownLayout(store: DesignStore, id: string, doc: PaperDocument, pageId?: string): LayoutMap | null {
	const merged: LayoutMap = {};
	let found = false;
	for (const frame of pageFrames(doc, pageId)) {
		let cached: { hash: string; layout: LayoutMap };
		try {
			cached = JSON.parse(readFileSync(layoutFile(store, id, frame.id), "utf8"));
		} catch {
			continue;
		}
		if (cached.hash !== hashOf(frameSource(doc, frame.id))) continue;
		Object.assign(merged, cached.layout);
		found = true;
	}
	return found ? merged : null;
}
