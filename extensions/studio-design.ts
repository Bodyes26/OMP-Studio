// Estensione omp <-> OMP Studio: strumenti di Studio Design.
//
// Registra un sottoinsieme degli strumenti MCP di Paper/OpenPaper con gli stessi
// nomi, parametri e forme di risposta, cosi' le istruzioni scritte per Paper
// valgono anche qui: create_file, get_basic_info, get_tree_summary, write_html,
// get_screenshot, get_version_history.
//
// - Versioni (SD-004, SD-015): ogni scrittura e' un commit su
//   `refs/studio/design/<fileId>`, nell'archivio di Studio (predefinito) o nel
//   repository del progetto, con sessione e chiamata d'origine (design/store.ts).
// - Snapshot (SD-013): render della tavola nella cartella di Studio e snapshot
//   dallo stesso percorso di `studio_preview` (design/snapshot.ts).
// - In piu' rispetto a Paper: publish_boards crea o aggiorna in una chiamata le
//   tavole di una richiesta (SD-017, SD-024); get_design_guide consegna le
//   regole (SD-022); la specifica segue il design approvato fino all'app
//   (SD-009…SD-011).
//
// Studio incorpora le estensioni come file singolo: questa si impacchetta con
// `npm run build:design` in extensions/dist/studio-design.js, il file che
// src-tauri include.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { extname, isAbsolute, join, resolve } from "node:path";
import { basicInfo, displayName, firstPageId, pageIdOfNode, readerOf, tokensContentHash, treeSummary, type PaperDocument } from "../src/lib/design/core.ts";
import { boardContent, newDesign, pageFrames, putBoard, removeBoards, restoreBoard, topLevelOf, writeHtml } from "../src/lib/design/document.ts";
import { acceptedValues, BOARDS_FILE, boardsText, cleanOptions, parseBoards, type BoardOption, type OptionValues } from "../src/lib/design/boards.ts";
import { roundsOf, type DesignRound } from "../src/lib/design/rounds.ts";
import { mergeRows, openRows, parseSpec, SPEC_FILE, SPEC_KINDS, specText, type DesignSpec } from "../src/lib/design/spec.ts";
import { buildGuide, documentAdvice, editRules, readRules, rulesPath, type RuleSection } from "./design/guide.ts";
import { currentTurn, rememberMainSession, type TurnSession } from "./design/turn.ts";
import { endWorking, followWorking, openStore, projectRoots, StoreError, type DesignState, type DesignStore } from "./design/store.ts";
import { knownLayout, snapshotFrame } from "./design/snapshot.ts";

// ---- tipi dell'API delle estensioni omp (vedi studio-diagram.ts) ------------

interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	object(shape: Record<string, ZodType>): ZodType;
	string(): ZodType;
	number(): ZodType;
	boolean(): ZodType;
	array(item: ZodType): ZodType;
	enum(values: readonly string[]): ZodType;
}

interface ToolContext {
	sessionManager?: TurnSession & { getCwd?: () => string };
	agent?: { kind?: string };
}

type ToolContentPart = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

interface ToolResult {
	content: ToolContentPart[];
	details?: Record<string, unknown>;
	isError?: boolean;
}

interface ToolDefinition<TParams> {
	name: string;
	label: string;
	description: string;
	parameters: ZodType;
	approval: "read" | "write" | "exec";
	loadMode?: "essential" | "discoverable";
	execute(toolCallId: string, params: TParams, signal: AbortSignal | undefined, onUpdate: unknown, ctx: ToolContext | undefined): Promise<ToolResult>;
}

export interface StudioDesignApi {
	zod: ZodBuilder;
	registerTool<TParams>(definition: ToolDefinition<TParams>): void;
	on?(
		event: "before_agent_start" | "message_start" | "agent_end" | "session_switch" | "session_shutdown",
		handler: (event: { willContinue?: boolean; message?: { role?: string } }, ctx: ToolContext | undefined) => void
	): void;
}

// ---- risultati nella forma di OpenPaper ------------------------------------

/** Intestazione dei risultati dei tool su file, come nel runtime di OpenPaper. */
function header(fileId: string, doc: PaperDocument): ToolContentPart {
	return { type: "text", text: JSON.stringify({ file: { id: fileId, name: doc.name }, contentHash: { tokens: tokensContentHash(doc.tokens) } }, null, 2) };
}

function dataResult(fileId: string, doc: PaperDocument, data: unknown, details?: Record<string, unknown>): ToolResult {
	return { content: [header(fileId, doc), { type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }], ...(details ? { details } : {}) };
}

function errorResult(message: string, file?: { id: string; doc: PaperDocument }): ToolResult {
	return { content: [...(file ? [header(file.id, file.doc)] : []), { type: "text", text: message }], isError: true };
}

function cwdOf(ctx: ToolContext | undefined): string {
	return ctx?.sessionManager?.getCwd?.() ?? process.cwd();
}

function originOf(ctx: ToolContext | undefined, toolCallId: string, tool: string, summary: string) {
	return { summary, tool, toolCallId, sessionId: ctx?.sessionManager?.getSessionId?.(), ...currentTurn(ctx?.sessionManager) };
}

interface OpenFile {
	id: string;
	doc: PaperDocument;
	state: DesignState;
	store: DesignStore;
}

/**
 * `fileId` esplicito, oppure l'unico design del progetto: Studio non ha ancora
 * un «file che l'utente sta guardando» a cui ricadere come fa OpenPaper.
 */
function openFile(ctx: ToolContext | undefined, fileId: string | undefined): OpenFile {
	const store = openStore(cwdOf(ctx));
	let id = fileId;
	if (id === undefined) {
		const all = store.list();
		if (all.length !== 1) {
			throw new StoreError(all.length ? `Pass fileId: this project has ${all.length} designs (${all.join(", ")}).` : "No design in this project yet. Call create_file first.");
		}
		id = all[0]!;
	}
	if (!store.exists(id)) throw new StoreError(`File not found: "${id}". Designs here: ${store.list().join(", ") || "none"}.`);
	const state = store.state(id);
	return { id, doc: state.doc, state, store };
}

/** Errori dell'archivio come risultato per l'agente; il resto risale come eccezione. */
function attempt(run: () => OpenFile): OpenFile | ToolResult {
	try {
		return run();
	} catch (error) {
		if (error instanceof StoreError) return errorResult(error.message);
		throw error;
	}
}

const isResult = (value: OpenFile | ToolResult): value is ToolResult => "content" in value;

function plainText(html: string): string {
	return html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

// ---- scritture di piu' chat sullo stesso design (SD-021) --------------------

/** Ultimo contenuto di ogni tavola visto o scritto da una sessione. */
const seen = new Map<string, string>();
const contentHash = (doc: PaperDocument, boardId: string) => createHash("sha1").update(boardContent(doc, boardId)).digest("hex");
const seenKey = (ctx: ToolContext | undefined, store: DesignStore, id: string, boardId: string) => [ctx?.sessionManager?.getSessionId?.() ?? "", store.studioDir, id, boardId].join("\n");

function markSeen(ctx: ToolContext | undefined, file: Pick<OpenFile, "id" | "store">, doc: PaperDocument, boardIds: readonly string[]): void {
	for (const boardId of boardIds) if (doc.nodes[boardId]) seen.set(seenKey(ctx, file.store, file.id, boardId), contentHash(doc, boardId));
}

/** Si ferma prima di cancellare il lavoro di un altro agente. */
function guardBoards(ctx: ToolContext | undefined, store: DesignStore, id: string, doc: PaperDocument, boardIds: readonly string[]): void {
	const pass = process.env.OMP_DESIGN_CLAIM?.trim();
	const claims = store.claims(id);
	for (const boardId of boardIds) {
		const node = doc.nodes[boardId];
		if (!node) continue;
		if (claims.some((claim) => claim.boardId === boardId && claim.token !== pass)) {
			throw new StoreError(`Another agent is working on the board "${displayName(node)}" right now. Work on other boards and come back to it later.`);
		}
		const known = seen.get(seenKey(ctx, store, id, boardId));
		if (known && known !== contentHash(doc, boardId)) {
			throw new StoreError(`Another chat changed the board "${displayName(node)}" after you last looked at it. Look at it again (get_screenshot or get_tree_summary) and repeat the change on the new content.`);
		}
	}
}

// ---- guida di design (SD-022) -----------------------------------------------

const guided = new Set<string>();

function guideText(ctx: ToolContext | undefined): string {
	const { root, mainRoot } = projectRoots(cwdOf(ctx));
	guided.add(ctx?.sessionManager?.getSessionId?.() ?? "");
	return buildGuide(root, mainRoot);
}

/** Chi scrive senza aver letto la guida la riceve con il primo risultato. */
function withGuide(ctx: ToolContext | undefined, result: ToolResult): ToolResult {
	if (result.isError || guided.has(ctx?.sessionManager?.getSessionId?.() ?? "")) return result;
	return { ...result, content: [...result.content, { type: "text", text: `You had not read the design guide yet. Compare what you just wrote with it and fix what differs before presenting it.\n\n${guideText(ctx)}` }] };
}

// ---- versioni ---------------------------------------------------------------

/** Tetto della storia letta per numerare le versioni: oltre, i numeri cambierebbero. */
const ALL_SAVES = 100_000;

function versionsOf(file: Pick<OpenFile, "id" | "store">): DesignRound[] {
	return roundsOf(file.store.history(file.id, ALL_SAVES));
}

/** «V2», «2» o un hash: il salvataggio da leggere. */
function resolveVersion(file: Pick<OpenFile, "id" | "store">, version: string): string {
	const number = /^v?(\d{1,4})$/i.exec(version.trim())?.[1];
	if (!number) return version.trim();
	const round = versionsOf(file).find((r) => r.number === Number(number));
	if (!round) throw new StoreError(`There is no version V${number} of this design.`);
	return round.hash;
}

/** «ID=valore» come lo scrive l'agente, controllato sulle opzioni della tavola. */
function valuesFrom(options: readonly BoardOption[], pairs: readonly string[]): OptionValues {
	const values: OptionValues = {};
	for (const pair of pairs) {
		const cut = pair.indexOf("=");
		const id = (cut < 0 ? pair : pair.slice(0, cut)).trim();
		const raw = cut < 0 ? "true" : pair.slice(cut + 1).trim();
		const option = options.find((o) => o.id === id);
		if (!option) throw new Error(`This board has no option "${id}". Options: ${options.map((o) => o.id).join(", ") || "none"}.`);
		values[id] = option.type === "toggle" ? raw === "true" : raw;
		if (acceptedValues(options, values)[id] !== values[id]) throw new Error(`Option "${id}" does not accept "${raw}".`);
	}
	return acceptedValues(options, values);
}

function describeSpec(spec: DesignSpec, rounds: readonly DesignRound[]): Record<string, unknown> {
	const round = rounds.find((r) => r.saves.includes(spec.rev));
	return {
		version: round ? `V${round.number}` : spec.rev,
		frozenRev: spec.rev,
		confirmedByUser: spec.confirmed,
		rows: spec.rows.map((row) => ({ ...row, ...(row.excluded ? { status: "excluded by the user" } : {}) })),
		stillOpen: openRows(spec).map((row) => row.id)
	};
}

const FILE_ID_OPTIONAL = "The file to operate on. Defaults to the only design in this project.";

function freeId(store: DesignStore, name: string): string {
	const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "design";
	let id = base;
	for (let n = 2; store.exists(id); n++) id = `${base}-${n}`;
	return id;
}

export default function studioDesignExtension(pi: StudioDesignApi): void {
	const z = pi.zod;

	// La sessione principale prima di ogni turno: i subagenti ne condividono il processo.
	pi.on?.("before_agent_start", (_event, ctx) => {
		if (ctx?.agent?.kind !== "sub") rememberMainSession(ctx?.sessionManager);
	});

	// Il turno al lavoro (SD-031). Un messaggio arrivato a giro aperto e' gia'
	// nella storia quando il modello inizia a rispondergli.
	pi.on?.("message_start", (event, ctx) => {
		const id = ctx?.sessionManager?.getSessionId?.();
		if (id && ctx?.agent?.kind !== "sub" && event.message?.role === "assistant") followWorking(id, () => currentTurn(ctx?.sessionManager).turn);
	});
	// Un `agent_end` chiude anche i giri annullati o in errore; con
	// `willContinue` la stessa richiesta va avanti (continuazioni, job in attesa).
	pi.on?.("agent_end", (event, ctx) => {
		const id = ctx?.sessionManager?.getSessionId?.();
		if (id && ctx?.agent?.kind !== "sub" && event.willContinue !== true) endWorking(id);
	});
	for (const name of ["session_switch", "session_shutdown"] as const) {
		pi.on?.(name, (_event, ctx) => {
			if (ctx?.agent?.kind !== "sub") endWorking();
		});
	}

	registerBoardTools(pi);
	registerGuideTools(pi);
	registerSpecTools(pi);

	pi.registerTool<{ name?: string }>({
		name: "create_file",
		label: "Studio Design",
		description: "Create an empty design file and return its id and name. Usually you want publish_boards, which creates the design and its boards in one call.",
		parameters: z.object({ name: z.string().optional().describe("Optional display name for the new file.") }),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			let store: DesignStore;
			try {
				store = openStore(cwdOf(ctx));
			} catch (error) {
				if (error instanceof StoreError) return errorResult(error.message);
				throw error;
			}
			const name = String(params?.name ?? "").trim().slice(0, 120) || "Untitled";
			const fileId = freeId(store, name);
			const doc = newDesign(name);
			store.save(fileId, doc, originOf(ctx, toolCallId, "create_file", `Created “${name}”`));
			return withGuide(ctx, { content: [{ type: "text", text: JSON.stringify({ fileId, name: doc.name, storage: store.mode }, null, 2) }] });
		}
	});

	pi.registerTool<{ fileId?: string; pageId?: string }>({
		name: "get_basic_info",
		label: "Studio Design",
		description: `Essential context about a design: file name, page name, node count, the page's artboards with sizes and canvas positions, the page list, font families in use and a compact list of design tokens. Call this first.
- Without pageId, the first page.
- worldX/worldY are canvas coordinates. Sizes and positions of flex children are null until the artboard has been measured by get_screenshot.`,
		parameters: z.object({
			pageId: z.string().optional().describe("The page to operate on. Defaults to the first page."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			const pageId = params?.pageId ?? firstPageId(file.doc);
			if (!pageId || !file.doc.pages[pageId]) {
				return errorResult(`Page not found: "${pageId}". Use get_basic_info to list the pages in the currently open file.`, file);
			}
			const layout = knownLayout(file.store, file.id, file.doc, pageId);
			const info = basicInfo(readerOf(file.doc), { pageId, activePageId: firstPageId(file.doc), layout, url: `studio-design:${file.id}` });
			const boardDetails = parseBoards(file.state.studio.get(BOARDS_FILE));
			return withGuide(ctx, dataResult(file.id, file.doc, { ...info, ...(Object.keys(boardDetails).length ? { boardDetails } : {}) }));
		}
	});

	pi.registerTool<{ fileId?: string; nodeId: string; depth?: number }>({
		name: "get_tree_summary",
		label: "Studio Design",
		description: `A compact, indented outline of a subtree.
- One line per node with its component type, name, id and size; sizes show "?" when they depend on layout not yet measured (get_screenshot measures the artboard).
- Use it to orient yourself before reading specific nodes.
- Errors if the node does not exist.`,
		parameters: z.object({
			nodeId: z.string().describe("Id of the root node."),
			depth: z.number().optional().describe("How many levels to show (default 3, max 10). Deeper nodes appear as a child count."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			const node = file.doc.nodes[params.nodeId];
			if (!node) {
				return errorResult(
					`Node not found: "${params.nodeId}". The node may have been deleted, the ID is incorrect, or it exists in a different file. Use get_basic_info to list the artboards, or get_tree_summary on an artboard to explore the hierarchy.`,
					file
				);
			}
			if (node.component !== "PageRoot") markSeen(ctx, file, file.doc, [topLevelOf(file.doc, node.id).id]);
			const layout = knownLayout(file.store, file.id, file.doc, pageIdOfNode(readerOf(file.doc), node.id) ?? undefined);
			return dataResult(file.id, file.doc, treeSummary(readerOf(file.doc), node, params.depth, layout));
		}
	});

	pi.registerTool<{ fileId?: string; html: string; targetNodeId: string; mode: "insert-children" | "replace"; title?: string }>({
		name: "write_html",
		label: "Studio Design",
		description: `Turn HTML into design layers, inside a node or in its place: for small corrections to a board. To create boards or rewrite whole ones use publish_boards. Everything written for the same user request is one version. The user sees it after you check the render with get_screenshot.
Markup rules:
- Styles go in style="..." attributes. A <style> element is resolved into inline styles; its @keyframes are kept and the custom properties of its :root block become the design's tokens, so var(--name) stays a token.
- Prefer the project's design tokens wherever they exist.
- Lay out with flexbox (display: flex, padding, gap). Not supported: margin, display: inline, display: grid, <table>.
- Give layers names with the layer-name attribute, e.g. <div layer-name="Hero">.
- Icons should be SVG, never emoji.
- To add an artboard, write a <div> with width and height into the page root (rootNodeId from get_basic_info).
- For an interactive prototype (scripts, real controls), wrap the whole page in <x-embed style="width:…;height:…">…</x-embed>: it runs in a sandbox as one layer.`,
		parameters: z.object({
			html: z.string().describe("HTML to turn into design nodes. Standard elements with inline CSS styles (a <style> element may define @keyframes and :root tokens)."),
			targetNodeId: z.string().describe('Target node. "insert-children" appends the new nodes inside it; "replace" removes it and puts the new nodes in its place.'),
			mode: z
				.enum(["insert-children", "replace"])
				.describe('"insert-children": add the new layers inside the target, after its existing children. "replace": put the new layers where the target was and remove the target; one replacement layer keeps the target id.'),
			title: z.string().optional().describe("Title of this version for the user, 2-6 words in their language. Pass it with the last write of the request."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			const text = plainText(String(params.html ?? ""));
			const summary = text ? `Wrote “${text.slice(0, 48)}${text.length > 48 ? "…" : ""}”` : "Wrote HTML";
			try {
				const saved = file.store.update(file.id, (current) => {
					if (!current) throw new StoreError(`File not found: "${file.id}".`);
					const target = current.doc.nodes[params.targetNodeId];
					const board = target && target.component !== "PageRoot" ? topLevelOf(current.doc, target.id).id : null;
					if (board) guardBoards(ctx, file.store, file.id, current.doc, [board]);
					const written = writeHtml(current.doc, { html: String(params.html ?? ""), targetNodeId: params.targetNodeId, mode: params.mode });
					return {
						state: { doc: written.doc, studio: current.studio },
						origin: { ...originOf(ctx, toolCallId, "write_html", summary), title: params.title?.trim() || undefined },
						result: { data: written.data, board }
					};
				});
				if (saved.result.board) markSeen(ctx, file, saved.state.doc, [saved.result.board]);
				return withGuide(ctx, dataResult(file.id, saved.state.doc, saved.result.data, { version: saved.version }));
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file);
			}
		}
	});

	pi.registerTool<{ fileId?: string; nodeId: string; scale?: number; options?: string[]; html?: string; version?: string }>({
		name: "get_screenshot",
		label: "Studio Design",
		description:
			"Capture a node as an image, rendered by Studio in its sandboxed preview (no browser, no server). Studio captures the whole artboard that contains the node, shows it to the user and measures its layers (sizes then appear in get_basic_info and get_tree_summary). Check your work with it after meaningful changes: the user sees the design once you looked at it. With `options` or `html` it is a trial: nothing is saved and the design does not change.",
		parameters: z.object({
			nodeId: z.string().describe("Id of the node to capture."),
			scale: z.number().optional().describe("Accepted for compatibility with Paper; Studio captures at its own display scale."),
			options: z.array(z.string()).optional().describe('Trial: values of the board\'s declared options, e.g. ["T1=true", "theme=light"].'),
			html: z.string().optional().describe("Trial: show the board with this HTML instead of its own, without saving it."),
			version: z.string().optional().describe('Version to look at, e.g. "V2". Defaults to the latest.'),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const file = attempt(() => {
				const open = openFile(ctx, params?.fileId);
				if (!params.version) return open;
				const state = open.store.state(open.id, resolveVersion(open, params.version));
				return { ...open, state, doc: state.doc };
			});
			if (isResult(file)) return file;
			const node = file.doc.nodes[params.nodeId];
			if (!node) {
				return errorResult(
					`Node not found: "${params.nodeId}". The node may have been deleted, the ID is incorrect, or it exists in a different file. Use get_basic_info or get_tree_summary to discover valid node IDs.`,
					file
				);
			}
			if (node.component === "PageRoot") {
				return errorResult("Cannot screenshot a page root node. Screenshot an artboard instead; use get_basic_info to list the artboards on the page.", file);
			}
			let shot;
			try {
				const board = topLevelOf(file.doc, node.id);
				let state = file.state;
				if (params.html !== undefined) {
					const size = pageFrames(file.doc, pageIdOfNode(readerOf(file.doc), board.id) ?? undefined).find((f) => f.id === board.id)!;
					state = { ...state, doc: putBoard(file.doc, { id: board.id, name: displayName(board), html: params.html, width: size.width, height: size.height, interactive: board.component === "Embed" }).doc };
				}
				const values = params.options?.length ? valuesFrom(parseBoards(state.studio.get(BOARDS_FILE))[board.id]?.options ?? [], params.options) : undefined;
				if (!params.version && params.html === undefined) markSeen(ctx, file, file.doc, [board.id]);
				shot = await snapshotFrame(
					file.store,
					file.id,
					state,
					// Con un HTML di prova i livelli interni non esistono piu': si guarda la tavola.
					board.id,
					{ title: `Studio Design · ${file.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId },
					{ signal, values, draft: params.html !== undefined || params.version !== undefined }
				);
			} catch (error) {
				return errorResult(`Failed to capture screenshot of node "${node.id}": ${(error as Error).message}`, file);
			}
			const { ack, frame } = shot;
			if (!ack?.snapshot?.data) {
				const reason = !ack ? "Studio did not answer in time (is it running?)" : ack.snapshotError ?? ack.errors?.map((e) => e.message).join("; ") ?? "no image";
				return errorResult(`Failed to capture screenshot of node "${node.id}": ${reason}`, file);
			}
			const content: ToolContentPart[] = [header(file.id, file.doc), { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" }];
			if (frame.id !== node.id) content.push({ type: "text", text: `Note: Studio captured the whole artboard "${displayName(frame)}" (${frame.id}) that contains this node.` });
			return { content, details: { renderPath: shot.renderPath, width: ack.width, height: ack.height, measured: Boolean(ack.layout) } };
		}
	});

	pi.registerTool<{ fileId?: string; limit?: number; skip?: number }>({
		name: "get_version_history",
		label: "Studio Design",
		description: "The design's versions as the user sees them (V1, V2…: one per request, with title and approval), then the single saves, newest first, with the chat session and tool call that produced each one.",
		parameters: z.object({
			limit: z.number().optional().describe("Most commits to list (default 20)."),
			skip: z.number().optional().describe("Newest commits to skip, to page back through history."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			const limit = Math.min(100, Math.max(1, Math.trunc(params?.limit ?? 20)));
			const commits = file.store.history(file.id, limit + 1, Math.max(0, Math.trunc(params?.skip ?? 0)));
			return dataResult(file.id, file.doc, {
				tracked: true,
				storage: file.store.mode,
				versions: versionsOf(file).map((r) => ({ version: `V${r.number}`, title: r.title, date: r.date, hash: r.hash, ...(r.approved ? { approved: true } : {}) })),
				commits: commits.slice(0, limit), moreCommits: commits.length > limit
			});
		}
	});
}

interface BoardParam {
	name: string;
	html: string;
	width: number;
	height: number;
	interactive?: boolean;
	id?: string;
	note?: string;
	group?: string;
	options?: unknown;
}

interface PublishParams {
	fileId?: string;
	name?: string;
	title: string;
	boards?: BoardParam[];
	restore?: Array<{ version: string; board: string }>;
	remove?: string[];
	dropped?: string;
	check?: boolean;
}

/** Immagini restituite da una pubblicazione: oltre, l'agente guarda con get_screenshot. */
const MAX_CHECKS = 4;

/** Tavola per id o per nome: l'agente ricorda piu' spesso il nome. */
function boardId(doc: PaperDocument, key: string): string {
	const frames = pageFrames(doc);
	const found = frames.find((f) => f.id === key) ?? frames.find((f) => f.name === key);
	if (!found) throw new StoreError(`Board not found: "${key}". Boards: ${frames.map((f) => f.name).join(", ") || "none"}.`);
	return found.id;
}

function registerBoardTools(pi: StudioDesignApi): void {
	const z = pi.zod;
	pi.registerTool<PublishParams>({
		name: "publish_boards",
		label: "Studio Design",
		// Montato come comando bash, i suoi argomenti non arrivano in streaming e
		// la tavola non si puo' mostrare mentre l'agente la scrive (SD-031).
		loadMode: "essential",
		description: `First choice whenever the user wants to see an interface: mockup, prototype, preview, component, card, dialog, dashboard, flow, redesign, variants. Use it also when they say "prototype" or "preview"; studio_preview is only the fallback for React/JSX code or when Studio Design fails.
Creates or updates all the boards of one request in one call, saves them as one version, shows them to the user in Studio Design and returns images to check.
- Call get_design_guide first, once per session: it carries the project's design rules and how boards, variants and options work.
- New design: pass name. Existing design: pass fileId (not needed when the project has only one). Continue the existing design for the same subject instead of creating another.
- A board with the same name, or the given id, is rewritten and stays the same board; the others are left alone.
- Still board (default): HTML and CSS become layers, scripts do not run. Interactive board (interactive: true): a complete HTML page with its scripts and real controls. No external frameworks or network.
- Everything you publish for the same user request is one version.`,
		parameters: z.object({
			title: z.string().describe("What changed, for the user: 2-6 words in their language, e.g. \"Added Tern options\"."),
			name: z.string().optional().describe("Name of a new design. Omit to update an existing one."),
			fileId: z.string().optional().describe("Design to update. Defaults to the only design in this project."),
			boards: z
				.array(
					z.object({
						name: z.string().describe('Board name, stable across versions, e.g. "Composer · dark" or "A · Compact".'),
						html: z.string().describe("Page HTML with its <style>. Still boards: flexbox layout."),
						width: z.number().describe("Width in px."),
						height: z.number().describe("Height in px, enough to show everything without inner scrolling."),
						interactive: z.boolean().optional().describe("True for a page with scripts the user can try."),
						id: z.string().optional().describe("Existing board to rewrite, when the name changes."),
						note: z.string().optional().describe("One sentence for the user: why this board or variant exists."),
						group: z.string().optional().describe("Boards with the same group are shown side by side (variants, light/dark)."),
						options: z
							.array(
								z.object({
									id: z.string().describe("Short id, stable across versions, e.g. T1."),
									label: z.string().describe("What the user reads."),
									type: z.enum(["toggle", "choice"]),
									value: z.string().optional().describe('Your suggested value: "true"/"false" for a toggle, one of the choices otherwise.'),
									choices: z.array(z.object({ value: z.string(), label: z.string() })).optional().describe("Only for a choice.")
								})
							)
							.optional()
							.describe("Every option the user can switch in an interactive board.")
					})
				)
				.optional()
				.describe("Boards to create or rewrite."),
			restore: z
				.array(z.object({ version: z.string().describe('e.g. "V2"'), board: z.string().describe("Board name or id in that version.") }))
				.optional()
				.describe("Boards to bring back from an older version."),
			remove: z.array(z.string()).optional().describe("Names or ids of boards to remove; older versions keep them."),
			dropped: z.string().optional().describe("Redesign of an existing screen: controls, states or hints of the real one that the design leaves out, and why. Omit if none."),
			check: z.boolean().optional().describe("Return images of the written boards (default true).")
		}),
		approval: "write",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const title = String(params?.title ?? "").trim().slice(0, 80);
			if (!title) return errorResult("title is required: tell the user in a few words what changed.");
			const boards = params.boards ?? [];
			const restore = params.restore ?? [];
			const remove = params.remove ?? [];
			if (!boards.length && !restore.length && !remove.length) return errorResult("Nothing to publish: pass boards, restore or remove.");
			let file: OpenFile | null = null;
			let store: DesignStore;
			let fileId: string;
			const name = String(params.name ?? "").trim().slice(0, 120);
			try {
				store = openStore(cwdOf(ctx));
				if (name && !params.fileId) fileId = freeId(store, name);
				else {
					file = openFile(ctx, params.fileId);
					fileId = file.id;
				}
			} catch (error) {
				if (error instanceof StoreError) return errorResult(error.message);
				throw error;
			}
			try {
				const saved = store.update(fileId, (current) => {
					if (file && !current) throw new StoreError(`File not found: "${fileId}".`);
					let doc = current?.doc ?? newDesign(name);
					const meta = { ...parseBoards(current?.studio.get(BOARDS_FILE)) };
					const written: string[] = [];
					const warnings: string[] = [];
					const removed = remove.map((key) => boardId(doc, key));
					guardBoards(ctx, store, fileId, doc, removed);
					if (removed.length) doc = removeBoards(doc, removed);
					for (const item of restore) {
						const old = store.state(fileId, resolveVersion({ id: fileId, store }, item.version));
						const oldId = boardId(old.doc, item.board);
						const same = pageFrames(doc).find((f) => f.name === displayName(old.doc.nodes[oldId]!));
						if (same) guardBoards(ctx, store, fileId, doc, [same.id]);
						const back = restoreBoard(doc, old.doc, oldId);
						doc = back.doc;
						const details = parseBoards(old.studio.get(BOARDS_FILE))[oldId];
						if (details) meta[back.id] = details;
						else delete meta[back.id];
						written.push(back.id);
					}
					for (const board of boards) {
						const label = String(board?.name ?? "").trim().slice(0, 120);
						if (!label) throw new Error("Every board needs a name.");
						if (!String(board.html ?? "").trim()) throw new Error(`Board "${label}" has no html.`);
						const width = Math.round(Number(board.width));
						const height = Math.round(Number(board.height));
						if (!(width >= 16 && width <= 8000 && height >= 16 && height <= 20000)) throw new Error(`Board "${label}" needs width and height in px.`);
						const options = cleanOptions(Array.isArray(board.options) ? board.options.map((o) => (o?.type === "toggle" ? { ...o, value: o.value === true || o.value === "true" } : o)) : board.options);
						if (options.length && !board.interactive) throw new Error(`Board "${label}" declares options but is still: pass interactive: true.`);
						const target = board.id ?? pageFrames(doc).find((f) => f.name === label)?.id;
						if (target) guardBoards(ctx, store, fileId, doc, [target]);
						const put = putBoard(doc, { name: label, html: board.html, width, height, interactive: board.interactive === true, id: board.id });
						doc = put.doc;
						meta[put.id] = { ...(board.note?.trim() ? { note: board.note.trim() } : {}), ...(board.group?.trim() ? { group: board.group.trim() } : {}), ...(options.length ? { options } : {}) };
						written.push(put.id);
						warnings.push(...put.warnings.map((warning) => `${label}: ${warning}`));
					}
					const studio = new Map(current?.studio ?? []);
					const text = boardsText(meta, (id) => !!doc.nodes[id]);
					if (text) studio.set(BOARDS_FILE, text);
					else studio.delete(BOARDS_FILE);
					const summary = `Published ${written.map((id) => `“${displayName(doc.nodes[id]!)}”`).slice(0, 3).join(", ") || title}`;
					return { state: { doc, studio }, origin: { ...originOf(ctx, toolCallId, "publish_boards", summary), title, dropped: params.dropped?.trim() || undefined }, result: { written, warnings } };
				});
				const { written, warnings } = saved.result;
				markSeen(ctx, { id: fileId, store }, saved.state.doc, written);
				const details = parseBoards(saved.state.studio.get(BOARDS_FILE));
				const images: ToolContentPart[] = [];
				const problems: string[] = [];
				const looked = params.check === false ? [] : written.slice(0, MAX_CHECKS);
				for (const id of looked) {
					const label = displayName(saved.state.doc.nodes[id]!);
					const shot = await snapshotFrame(store, fileId, saved.state, id, { title: `Studio Design · ${saved.state.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId }, { signal });
					const { ack } = shot;
					if (!ack) {
						problems.push("Studio did not confirm the render in time: tell the user you have not seen the result.");
						break;
					}
					for (const error of ack.errors ?? []) problems.push(`${label}: ${error.message}`);
					if (ack.snapshotError) problems.push(`${label}: ${ack.snapshotError}`);
					const deaf = (details[id]?.options ?? []).filter((option) => ack.optionsWired && !ack.optionsWired.includes(option.id));
					if (deaf.length) problems.push(`${label}: nothing on the page uses the options ${deaf.map((option) => option.id).join(", ")}. Add data-option or studioOptions.onChange.`);
					if (ack.snapshot?.data) images.push({ type: "text", text: `${label}:` }, { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" });
				}
				const round = versionsOf({ id: fileId, store }).find((r) => r.saves.includes(saved.version ?? ""));
				const data = {
					fileId,
					version: round ? `V${round.number}` : "unchanged",
					boards: written.map((id) => ({ id, name: displayName(saved.state.doc.nodes[id]!) })),
					...(warnings.length ? { warnings } : {}),
					...(problems.length ? { problems } : {}),
					...(written.length > looked.length && params.check !== false ? { notChecked: written.slice(looked.length).map((id) => displayName(saved.state.doc.nodes[id]!)) } : {})
				};
				const result = dataResult(fileId, saved.state.doc, data, { version: saved.version });
				return withGuide(ctx, { ...result, content: [...result.content, ...images], ...(problems.length ? { isError: images.length === 0 } : {}) });
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file ?? undefined);
			}
		}
	});
}

function registerGuideTools(pi: StudioDesignApi): void {
	const z = pi.zod;
	pi.registerTool<Record<string, never>>({
		name: "get_design_guide",
		label: "Studio Design",
		description: "The design rules for this project: the user's preferences, DESIGN.md and PRODUCT.md, the real style of the code or a starting point when there is none, and how boards, variants and options work. Read it before the first design or preview of the session.",
		parameters: z.object({}),
		approval: "read",
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
			return { content: [{ type: "text", text: guideText(ctx) }] };
		}
	});

	pi.registerTool<{ add?: Array<{ section: RuleSection; text: string }>; remove?: string[] }>({
		name: "design_rules",
		label: "Studio Design",
		description: 'Save lasting design rules in .omp/design-rules.md: "preference" is a taste the user confirmed; "translation" says how prototype elements and tokens become this app\'s components, styles and states. Ids stay stable; the user can edit the file.',
		parameters: z.object({
			add: z.array(z.object({ section: z.enum(["preference", "translation"]), text: z.string().describe("One rule, one line.") })).optional(),
			remove: z.array(z.string()).optional().describe("Ids to remove, e.g. P-02.")
		}),
		approval: "write",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const { root, mainRoot } = projectRoots(cwdOf(ctx));
			const path = rulesPath(root, mainRoot);
			return { content: [{ type: "text", text: `${path}\n\n${editRules(path, params?.add ?? [], params?.remove ?? [])}` }] };
		}
	});
}

function registerSpecTools(pi: StudioDesignApi): void {
	const z = pi.zod;
	const read = (ctx: ToolContext | undefined, fileId: string | undefined) => attempt(() => openFile(ctx, fileId));

	pi.registerTool<{ fileId?: string; version?: string; rows: Array<{ kind?: string; text?: string; board?: string }> }>({
		name: "write_spec",
		label: "Studio Design",
		description: "After the user approves a design, freeze that version and write what the app must have: one row per element, state, size, shortcut, text, token or behavior, precise enough to be checked one by one (\"options are 44 px high\", \"keys 1-9 visible\"). The user reviews and confirms it in Studio Design before the implementation starts. Calling it again replaces the rows; unchanged rows keep id and status.",
		parameters: z.object({
			rows: z.array(z.object({ kind: z.enum(SPEC_KINDS), text: z.string(), board: z.string().optional().describe("Board name where it is visible.") })),
			version: z.string().optional().describe('Approved version, e.g. "V5". Defaults to the latest.'),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const file = read(ctx, params?.fileId);
			if (isResult(file)) return file;
			try {
				const rounds = versionsOf(file);
				const rev = params.version ? resolveVersion(file, params.version) : (rounds.find((r) => r.approved) ?? rounds[0])?.hash;
				if (!rev) return errorResult("This design has no version yet.", file);
				// Le regole di traduzione si congelano con la versione: l'implementazione le legge da qui (SD-010).
				const { root, mainRoot } = projectRoots(cwdOf(ctx));
				const rules = readRules(rulesPath(root, mainRoot));
				const saved = file.store.update(file.id, (current) => {
					if (!current) throw new StoreError(`File not found: "${file.id}".`);
					const old = parseSpec(current.studio.get(SPEC_FILE));
					const spec: DesignSpec = { rev, confirmed: false, rows: mergeRows(old?.rows ?? [], params.rows ?? []) };
					if (!spec.rows.length) throw new Error("The spec needs at least one row.");
					const studio = new Map(current.studio);
					studio.set(SPEC_FILE, specText(spec));
					if (rules) studio.set("studio/rules.json", `${JSON.stringify({ text: rules }, null, 2)}\n`);
					return { state: { doc: current.doc, studio }, origin: { ...originOf(ctx, toolCallId, "write_spec", "Specification"), event: { kind: "spec", rev } }, result: spec };
				});
				const { root: projectRoot, mainRoot: main } = projectRoots(cwdOf(ctx));
				const result = dataResult(file.id, file.doc, describeSpec(saved.result, rounds));
				result.content.push({ type: "text", text: `The user now reviews the rows in Studio Design. Wait for their confirmation before implementing.\n\n${documentAdvice(projectRoot, main)}` });
				return result;
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file);
			}
		}
	});

	pi.registerTool<{ fileId?: string }>({
		name: "get_spec",
		label: "Studio Design",
		description: "The approved design to implement: frozen version, specification rows with their status and the project's translation rules. Read it before implementing a design and pass the relevant rows, with fileId and version, to every subagent: a prose summary does not replace them.",
		parameters: z.object({ fileId: z.string().optional().describe(FILE_ID_OPTIONAL) }),
		approval: "read",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const file = read(ctx, params?.fileId);
			if (isResult(file)) return file;
			const spec = parseSpec(file.state.studio.get(SPEC_FILE));
			if (!spec) return errorResult("This design has no specification yet: once the user approves a version, call write_spec.", file);
			const rounds = versionsOf(file);
			let rules: string | null = null;
			try {
				rules = (JSON.parse(file.state.studio.get("studio/rules.json") ?? "{}") as { text?: string }).text ?? null;
			} catch {}
			const frozen = file.store.read(file.id, spec.rev);
			const result = dataResult(file.id, file.doc, { ...describeSpec(spec, rounds), boards: pageFrames(frozen).map((f) => ({ id: f.id, name: f.name, width: f.width, height: f.height })), translationRules: rules ?? "none" });
			result.content.push({
				type: "text",
				text: `${spec.confirmed ? "Confirmed by the user." : "NOT confirmed by the user yet: ask them to review it in Studio Design before implementing."} Look at the frozen boards with get_screenshot and version "${spec.rev}". When done, report every row with check_spec: the work is finished only when no row is open.`
			});
			return result;
		}
	});

	pi.registerTool<{ fileId?: string; rows: Array<{ id: string; status: string; evidence?: string }>; screenshot?: string }>({
		name: "check_spec",
		label: "Studio Design",
		description: "Report how the app matches the specification, row by row, with evidence (file:line, test, or what the image shows). Use \"unverified\" when you could not check it: never \"met\" without evidence. If the user gave you an image of the app, pass its path to show it next to the prototype. Only the user can exclude a row.",
		parameters: z.object({
			rows: z.array(z.object({ id: z.string(), status: z.enum(["met", "missing", "unverified"]), evidence: z.string().optional() })),
			screenshot: z.string().optional().describe("Path of a PNG, JPEG or WebP image of the implemented screen."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const file = read(ctx, params?.fileId);
			if (isResult(file)) return file;
			try {
				const shot = params.screenshot ? keepShot(file.store, resolvePath(cwdOf(ctx), params.screenshot)) : undefined;
				const saved = file.store.update(file.id, (current) => {
					const spec = parseSpec(current?.studio.get(SPEC_FILE));
					if (!current || !spec) throw new StoreError("This design has no specification yet.");
					const rows = [...spec.rows];
					for (const report of params.rows ?? []) {
						const index = rows.findIndex((row) => row.id === report.id);
						if (index < 0) throw new Error(`There is no row "${report.id}".`);
						const evidence = report.evidence?.replace(/\s+/g, " ").trim();
						if (report.status === "met" && !evidence) throw new Error(`Row ${report.id} is "met" without evidence: say where or how you checked it.`);
						rows[index] = { ...rows[index]!, status: report.status === "met" ? "met" : report.status === "missing" ? "missing" : "unverified", evidence };
					}
					const next: DesignSpec = { ...spec, rows, ...(shot ? { shot } : {}) };
					const studio = new Map(current.studio);
					studio.set(SPEC_FILE, specText(next));
					return { state: { doc: current.doc, studio }, origin: { ...originOf(ctx, toolCallId, "check_spec", "Specification check"), event: { kind: "spec", rev: spec.rev } }, result: next };
				});
				const open = openRows(saved.result);
				const result = dataResult(file.id, file.doc, describeSpec(saved.result, versionsOf(file)));
				result.content.push({ type: "text", text: open.length ? `Not finished: ${open.length} rows are still open (${open.map((row) => row.id).join(", ")}). Fix the missing ones; tell the user which ones you could not verify.` : "Every row is met or excluded by the user." });
				return result;
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file);
			}
		}
	});
}

const SHOT_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_SHOT_BYTES = 12 << 20;

function resolvePath(cwd: string, path: string): string {
	return isAbsolute(path) ? path : resolve(cwd, path);
}

/** Copia l'immagine dell'app nella cartella di Studio: l'originale puo' essere temporaneo. */
function keepShot(store: DesignStore, path: string): string {
	const extension = extname(path).toLowerCase();
	if (!SHOT_TYPES.has(extension) || !existsSync(path)) throw new Error(`Not a readable image: ${path}`);
	const data = readFileSync(path);
	if (data.length > MAX_SHOT_BYTES) throw new Error("The image is larger than 12 MB.");
	const name = `${createHash("sha1").update(data).digest("hex").slice(0, 16)}${extension}`;
	const dir = join(store.studioDir, "shots");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, name), data);
	return name;
}
