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
//
// Studio incorpora le estensioni come file singolo: questa si impacchetta con
// `npm run build:design` in extensions/dist/studio-design.js, il file che
// src-tauri include.

import { basicInfo, displayName, firstPageId, pageIdOfNode, readerOf, tokensContentHash, treeSummary, type PaperDocument } from "../src/lib/design/core.ts";
import { newDesign, writeHtml } from "../src/lib/design/document.ts";
import { openStore, StoreError, type DesignStore } from "./design/store.ts";
import { knownLayout, notifyDesign, snapshotFrame } from "./design/snapshot.ts";

// ---- tipi dell'API delle estensioni omp (vedi studio-diagram.ts) ------------

interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	object(shape: Record<string, ZodType>): ZodType;
	string(): ZodType;
	number(): ZodType;
	enum(values: readonly string[]): ZodType;
}

interface ToolContext {
	sessionManager?: { getCwd?: () => string; getSessionId?: () => string };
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
	execute(toolCallId: string, params: TParams, signal: AbortSignal | undefined, onUpdate: unknown, ctx: ToolContext | undefined): Promise<ToolResult>;
}

export interface StudioDesignApi {
	zod: ZodBuilder;
	registerTool<TParams>(definition: ToolDefinition<TParams>): void;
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
	return { summary, tool, toolCallId, sessionId: ctx?.sessionManager?.getSessionId?.() };
}

interface OpenFile {
	id: string;
	doc: PaperDocument;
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
	return { id, doc: store.read(id), store };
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
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const FILE_ID_OPTIONAL = "The file to operate on. Defaults to the only design in this project.";

export default function studioDesignExtension(pi: StudioDesignApi): void {
	const z = pi.zod;

	pi.registerTool<{ name?: string }>({
		name: "create_file",
		label: "Studio Design",
		description: "Create a new design file for this project and return its id and name. Every change to it is kept as a version. Pass the id as fileId to the other design tools.",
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
			const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "design";
			let fileId = base;
			for (let n = 2; store.exists(fileId); n++) fileId = `${base}-${n}`;
			const doc = newDesign(name);
			store.save(fileId, doc, originOf(ctx, toolCallId, "create_file", `Created “${name}”`));
			notifyDesign(cwdOf(ctx), fileId, { title: name, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId });
			return { content: [{ type: "text", text: JSON.stringify({ fileId, name: doc.name, storage: store.mode }, null, 2) }] };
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
			return dataResult(file.id, file.doc, basicInfo(readerOf(file.doc), { pageId, activePageId: firstPageId(file.doc), layout, url: `studio-design:${file.id}` }));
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
			const layout = knownLayout(file.store, file.id, file.doc, pageIdOfNode(readerOf(file.doc), node.id) ?? undefined);
			return dataResult(file.id, file.doc, treeSummary(readerOf(file.doc), node, params.depth, layout));
		}
	});

	pi.registerTool<{ fileId?: string; html: string; targetNodeId: string; mode: "insert-children" | "replace" }>({
		name: "write_html",
		label: "Studio Design",
		description: `Turn HTML into design layers, inside a node or in its place. Work in small steps: each call adds one visible piece (a header, a row, a group of buttons). Every call is saved as a version of the design.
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
				.describe('"insert-children": add the new layers inside the target, after its existing children. "replace": put the new layers where the target was and remove the target.'),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			let result;
			try {
				result = writeHtml(file.doc, { html: String(params.html ?? ""), targetNodeId: params.targetNodeId, mode: params.mode });
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file);
			}
			const text = plainText(String(params.html ?? ""));
			const summary = text ? `Wrote “${text.slice(0, 48)}${text.length > 48 ? "…" : ""}”` : "Wrote HTML";
			let version: string | null;
			try {
				version = file.store.save(file.id, result.doc, originOf(ctx, toolCallId, "write_html", summary));
			} catch (error) {
				if (error instanceof StoreError) return errorResult(`The design changed while writing (another chat saved a version). Read it again and retry. (${error.message})`, file);
				throw error;
			}
			if (version) notifyDesign(cwdOf(ctx), file.id, { title: result.doc.name, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId });
			return dataResult(file.id, result.doc, result.data, { version });
		}
	});

	pi.registerTool<{ fileId?: string; nodeId: string; scale?: number }>({
		name: "get_screenshot",
		label: "Studio Design",
		description:
			"Capture a node as an image, rendered by Studio in its sandboxed preview (no browser, no server). Studio captures the whole artboard that contains the node, shows it to the user and measures its layers (sizes then appear in get_basic_info and get_tree_summary). Check your work with it after meaningful changes.",
		parameters: z.object({
			nodeId: z.string().describe("Id of the node to capture."),
			scale: z.number().optional().describe("Accepted for compatibility with Paper; Studio captures at its own display scale."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const file = attempt(() => openFile(ctx, params?.fileId));
			if (isResult(file)) return file;
			const node = file.doc.nodes[params.nodeId];
			if (!node) {
				return errorResult(
					`Node not found: "${params.nodeId}". The node may have been deleted, the ID is incorrect, or it exists in a different file. Use get_tree_summary or get_children to discover valid node IDs.`,
					file
				);
			}
			if (node.component === "PageRoot") {
				return errorResult("Cannot screenshot a page root node. Screenshot an artboard instead; use get_basic_info to list the artboards on the page.", file);
			}
			let shot;
			try {
				shot = await snapshotFrame(
					file.store,
					file.id,
					file.doc,
					node.id,
					{ title: `Studio Design · ${file.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId },
					{ signal }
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
		description: "The design's versions, newest first: hash, message, date and the chat session and tool call that produced each one. Every write is a version.",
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
			return dataResult(file.id, file.doc, { tracked: true, storage: file.store.mode, commits: commits.slice(0, limit), moreCommits: commits.length > limit });
		}
	});
}
