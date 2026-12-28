// Snapshot e misure delle tavole di Studio Design (SD-013).
//
// Nessun browser ne' server: la tavola si disegna con il nucleo
// (frameDocumentHtml) in un file della cartella di Studio, fuori dal progetto,
// e lo snapshot si chiede allo stesso percorso di `studio_preview` (file di
// scambio in ~/.omp-studio/previews, render nell'iframe sandbox di Studio).
// L'harness dell'anteprima restituisce anche le misure di ogni livello: si
// tengono accanto al render e valgono finche' la tavola non cambia.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { frameSource, pageFrames, topLevelOf } from "../../src/lib/design/document.ts";
import type { LayoutMap, NodeRecord } from "../../src/lib/design/core.ts";
import { BOARDS_FILE, parseBoards, type OptionValues } from "../../src/lib/design/boards.ts";
import { docWithShared, parseShared, SHARED_FILE } from "../../src/lib/design/shared.ts";
import { TRIAL_HOST_MS, withTrial, type TrialResult, type TrialStep } from "../../src/lib/design/trial.ts";
import type { DesignState, DesignStore } from "./store.ts";

export interface PreviewAck {
	ok: boolean;
	errors?: Array<{ message: string }>;
	width?: number;
	height?: number;
	snapshot?: { mimeType: string; data: string };
	snapshotError?: string;
	layout?: LayoutMap;
	/** Opzioni dichiarate che il prototipo ascolta davvero (SD-019). */
	optionsWired?: string[];
	/** Esito dei passi di `try_board` (SD-039). */
	trial?: TrialResult;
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

async function waitForAck(path: string, timeoutMs: number, signal: AbortSignal | undefined, onWait: () => void): Promise<PreviewAck | null> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline && !signal?.aborted) {
		try {
			return JSON.parse(readFileSync(path, "utf8")) as PreviewAck;
		} catch {
			// Assente o scritto a meta': si riprova al giro dopo.
		}
		onWait();
		await sleep(150);
	}
	return null;
}

/** Oltre questa coda non si aspetta piu': il lavoro e' gia' salvato. */
const QUEUE_MS = 90_000;
/** Dopo una cattura senza risposta, per quanto le altre rinunciano subito. */
const UNANSWERED_MS = 60_000;

/**
 * Segno fra processi che Studio non ha risposto (chiuso, di solito): senza,
 * otto agenti aspetterebbero in fila una scadenza ciascuno. Scade da solo, cosi'
 * ogni tanto si riprova e uno Studio riaperto viene notato.
 */
function unanswered(mark: string): boolean {
	try {
		return Date.now() - statSync(mark).mtimeMs < UNANSWERED_MS;
	} catch {
		return false;
	}
}

/**
 * Studio cattura una tavola alla volta: l'attesa della risposta deve partire
 * quando tocca a noi, o con otto agenti gli ultimi scadrebbero in coda. Turno
 * fra processi con una cartella creata con `mkdir`, atteso senza bloccare.
 * Null se la coda non si libera o se intanto Studio non ha risposto a un altro.
 */
async function captureTurn(base: string, mark: string, holdMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
	const path = join(base, "capture.lock");
	const deadline = Date.now() + QUEUE_MS;
	const release = () => {
		try {
			rmdirSync(path);
		} catch {}
	};
	while (!signal?.aborted && !unanswered(mark)) {
		try {
			mkdirSync(path);
			return release;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		try {
			// Rimasta da un processo caduto.
			if (Date.now() - statSync(path).mtimeMs > holdMs) {
				release();
				continue;
			}
		} catch {}
		if (Date.now() >= deadline) break;
		await sleep(100);
	}
	return null;
}

/**
 * La pagina da disegnare: gli stessi stili comuni che vede l'utente. Una sola
 * per snapshot e misure, che cosi' si riconoscono.
 */
function boardSource(state: DesignState, frameId: string, values?: OptionValues): string {
	const doc = docWithShared(state.doc, parseShared(state.studio.get(SHARED_FILE)));
	return frameSource(doc, frameId, parseBoards(state.studio.get(BOARDS_FILE))[frameId], values);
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
	state: DesignState,
	nodeId: string,
	origin: { title: string; sessionId: string; toolCallId: string },
	opts: { timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv; values?: OptionValues; draft?: boolean; steps?: readonly TrialStep[] } = {}
): Promise<SnapshotResult> {
	const env = opts.env ?? process.env;
	const frame = topLevelOf(state.doc, nodeId);
	const dir = store.renderDir(id);
	mkdirSync(dir, { recursive: true });
	// Una prova non sostituisce il render della tavola salvata.
	const fileName = `${opts.draft || opts.values || opts.steps ? "draft-" : ""}${frame.id.replace(/[^A-Za-z0-9_-]/g, "_")}.html`;
	const source = boardSource(state, frame.id, opts.values);
	const html = opts.steps ? withTrial(source, opts.steps) : source;

	const base = exchangeDir(env);
	if (!base) throw new Error("Cannot find Studio's preview exchange folder.");
	mkdirSync(base, { recursive: true });
	const timeoutMs = opts.timeoutMs ?? (opts.steps ? TRIAL_HOST_MS + 1_000 : 15_000);
	const mark = join(base, "capture.unanswered");
	const release = await captureTurn(base, mark, timeoutMs + 10_000, opts.signal);
	if (!release) return { ack: null, frame, renderPath: join(dir, fileName) };
	// Dopo il turno: due catture della stessa tavola non si scambiano il file.
	writeAtomic(join(dir, fileName), html);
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
	const ackPath = join(base, `${exchangeId}.ack.json`);
	let ack: PreviewAck | null;
	try {
		// Il segno puo' essere comparso mentre si prendeva il turno.
		if (unanswered(mark)) return { ack: null, frame, renderPath: join(dir, fileName) };
		writeAtomic(join(base, `${exchangeId}.json`), JSON.stringify(payload, null, 2));
		// Una prova dura piu' di quanto gli altri aspettino prima di dare il turno
		// per abbandonato: chi lo tiene lo rinnova.
		const lock = join(base, "capture.lock");
		ack = await waitForAck(ackPath, timeoutMs, opts.signal, () => {
			try {
				utimesSync(lock, new Date(), new Date());
			} catch {}
		});
		rmSync(ackPath, { force: true });
		// Prima di lasciare il turno: chi e' in coda lo trova gia' scritto.
		if (ack) rmSync(mark, { force: true });
		else if (!opts.signal?.aborted) writeFileSync(mark, "");
	} finally {
		release();
	}
	if (ack?.layout && !opts.draft && !opts.steps) writeAtomic(layoutFile(store, id, frame.id), JSON.stringify({ hash: hashOf(html), layout: ack.layout }));
	return { ack, frame, renderPath: join(dir, fileName) };
}

/**
 * Misure note per le tavole di una pagina: quelle dell'ultimo snapshot di ogni
 * tavola, solo se la tavola e' ancora identica a quella misurata. Null se
 * nessuna tavola e' misurata: get_basic_info e get_tree_summary mostrano «?».
 */
export function knownLayout(store: DesignStore, id: string, state: DesignState, pageId?: string): LayoutMap | null {
	const merged: LayoutMap = {};
	let found = false;
	for (const frame of pageFrames(state.doc, pageId)) {
		let cached: { hash: string; layout: LayoutMap };
		try {
			cached = JSON.parse(readFileSync(layoutFile(store, id, frame.id), "utf8"));
		} catch {
			continue;
		}
		if (cached.hash !== hashOf(boardSource(state, frame.id))) continue;
		Object.assign(merged, cached.layout);
		found = true;
	}
	return found ? merged : null;
}
