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
import { basicInfo, displayName, firstPageId, pageIdOfNode, readerOf, tokensContentHash, Transaction, treeSummary, type PaperDocument } from "../src/lib/design/core.ts";
import { newDesign, pageFrames, putBoard, removeBoards, restoreBoard, topLevelOf, writeHtml } from "../src/lib/design/document.ts";
import { hasPartMarkers, listParts, partContents, partProblems, replacePart } from "../src/lib/design/parts.ts";
import { parseShared, SHARED_FILE, sharedFor, sharedText, withShared, type SharedStyles } from "../src/lib/design/shared.ts";
import { acceptedValues, BOARDS_FILE, boardsText, cleanOptions, parseBoards, type BoardOption, type OptionValues } from "../src/lib/design/boards.ts";
import { roundsOf, type DesignRound } from "../src/lib/design/rounds.ts";
import { designSlug } from "../src/lib/design/names.ts";
import { cleanSteps, TRIAL_ACTIONS } from "../src/lib/design/trial.ts";
import { mergeRows, openRows, parseSpec, SPEC_FILE, SPEC_KINDS, specText, type DesignSpec } from "../src/lib/design/spec.ts";
import { buildGuide, documentAdvice, editRules, readRules, rulesPath, type RuleSection } from "./design/guide.ts";
import { currentTurn, rememberMainSession, type TurnSession } from "./design/turn.ts";
import { endWorking, followWorking, openStore, projectRoots, StoreError, type Change, type DesignState, type DesignStore, type LockedArchive } from "./design/store.ts";
import { knownLayout, snapshotFrame } from "./design/snapshot.ts";
import { htmlFrom, writeSource } from "./design/source.ts";
import { componentPages, componentRecipe, type ComponentInput } from "./design/component.ts";
import { partWarnings } from "./design/lint.ts";
import { boardInBrowser, noteDesignWork, type BrowserCall } from "./design/browser.ts";
import { boardHtml, guardedUpdate, markPartSeen, markSeen, markSharedSeen } from "./design/guard.ts";

// ---- tipi dell'API delle estensioni omp (vedi studio-diagram.ts) ------------

interface ZodType {
	optional(): ZodType;
	describe(text: string): ZodType;
}

interface ZodBuilder {
	record(key: ZodType, value: ZodType): ZodType;
	unknown(): ZodType;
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
	on?(event: "tool_call", handler: (event: BrowserCall, ctx: ToolContext | undefined) => { block: true; reason: string } | undefined): void;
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

/** Salvataggi letti per trovare il titolo della richiesta in corso. */
const RECENT_SAVES = 500;

const isSub = (ctx: ToolContext | undefined) => ctx?.agent?.kind === "sub";

function originOf(ctx: ToolContext | undefined, toolCallId: string, tool: string, summary: string) {
	return { summary, tool, toolCallId, sessionId: ctx?.sessionManager?.getSessionId?.(), sub: isSub(ctx), ...currentTurn(ctx?.sessionManager) };
}

/**
 * Titolo da registrare: quello di un subagente cede a quello gia' dato dal
 * principale nella stessa richiesta; dal principale vale sempre l'ultimo, anche
 * quando non cambia nient'altro.
 */
function titleOf(ctx: ToolContext | undefined, archive: LockedArchive, raw: unknown): { title?: string; retitle?: () => boolean } {
	const title = String(raw ?? "").trim().slice(0, 80);
	if (!title) return {};
	const inTurn = () => {
		const { turn } = currentTurn(ctx?.sessionManager);
		return turn ? archive.history(RECENT_SAVES).filter((save) => save.turn === turn) : [];
	};
	if (isSub(ctx)) return inTurn().some((save) => save.title && !save.sub) ? {} : { title };
	return {
		title,
		retitle: () => {
			const saves = inTurn();
			return saves.length > 0 && saves.find((save) => save.title)?.title !== title;
		}
	};
}

interface OpenFile {
	id: string;
	doc: PaperDocument;
	state: DesignState;
	store: DesignStore;
}

function onlyDesign(store: DesignStore): string {
	const all = store.list();
	if (all.length === 1) return all[0]!;
	throw new StoreError(all.length ? `Pass fileId: this project has ${all.length} designs (${all.join(", ")}).` : "No design in this project yet. Call create_file first.");
}

/**
 * `fileId` esplicito, oppure l'unico design del progetto: Studio non ha ancora
 * un «file che l'utente sta guardando» a cui ricadere come fa OpenPaper.
 */
function openFile(ctx: ToolContext | undefined, fileId: string | undefined): OpenFile {
	const store = openStore(cwdOf(ctx));
	const id = fileId ?? onlyDesign(store);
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

// ---- guida di design (SD-022) -----------------------------------------------

const guided = new Set<string>();

function guideText(ctx: ToolContext | undefined): string {
	const { root, mainRoot } = projectRoots(cwdOf(ctx));
	guided.add(ctx?.sessionManager?.getSessionId?.() ?? "");
	noteDesignWork();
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

interface Saves {
	history(limit: number): ReturnType<LockedArchive["history"]>;
}

const savesOf = ({ id, store }: Pick<OpenFile, "id" | "store">): Saves => ({ history: (limit) => store.history(id, limit) });

function versionsOf(saves: Saves): DesignRound[] {
	return roundsOf(saves.history(ALL_SAVES));
}

/** «V2», «2» o un hash: il salvataggio da leggere. */
function resolveVersion(saves: Saves, version: string): string {
	const number = /^v?(\d{1,4})$/i.exec(version.trim())?.[1];
	if (!number) return version.trim();
	const round = versionsOf(saves).find((r) => r.number === Number(number));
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

/** Sotto questa misura l'HTML sta anche nella risposta. */
const INLINE_HTML_BYTES = 4096;

const FILE_ID_OPTIONAL = "The file to operate on. Defaults to the only design in this project.";

const NAME_TAKEN = Symbol("name taken");

/**
 * Il design chiamato `name`: quello creato con lo stesso nome durante questa
 * richiesta (due subagenti non ne fanno due), altrimenti il primo id libero.
 * La scelta avviene sotto il lock dell'archivio, quindi vale fra processi.
 */
function updateNamed<T>(ctx: ToolContext | undefined, store: DesignStore, name: string, change: (id: string, current: DesignState | null, archive: LockedArchive) => Change<T>) {
	const base = designSlug(name);
	const { turn } = currentTurn(ctx?.sessionManager);
	for (let n = 1; ; n++) {
		const id = n === 1 ? base : `${base}-${n}`;
		try {
			const saved = guardedUpdate(ctx, store, id, (current, archive) => {
				if (current && !(turn && current.doc.name === name && archive.history(ALL_SAVES).at(-1)?.turn === turn)) throw NAME_TAKEN;
				return change(id, current, archive);
			});
			return { id, ...saved };
		} catch (error) {
			if (error !== NAME_TAKEN) throw error;
		}
	}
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
	// Una domanda aperta non chiude il giro, ma l'agente e' fermo e la versione
	// si puo' giudicare: il segno se ne va e torna col prossimo salvataggio.
	// La chiama studio-ask, che e' un'estensione a parte nello stesso processo.
	(globalThis as Record<symbol, unknown>)[Symbol.for("omp-studio.question-open")] = () => endWorking();

	pi.on?.("tool_call", (event, ctx) => boardInBrowser(event, () => openStore(cwdOf(ctx)).studioDir));

	registerBoardTools(pi);
	registerTrialTool(pi);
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
			const given = String(params?.name ?? "").trim().slice(0, 120);
			const name = given || "Untitled";
			const create = (current: DesignState | null) => ({
				state: current ?? { doc: newDesign(name), studio: new Map<string, string>() },
				origin: originOf(ctx, toolCallId, "create_file", `Created “${name}”`),
				result: null
			});
			// Senza nome non c'e' niente per riconoscerlo: ogni chiamata ne crea uno.
			let fileId = "untitled";
			let doc: PaperDocument;
			if (given) {
				const made = updateNamed(ctx, store, name, (_id, current) => create(current));
				fileId = made.id;
				doc = made.state.doc;
			} else {
				for (let n = 2; store.exists(fileId); n++) fileId = `untitled-${n}`;
				doc = guardedUpdate(ctx, store, fileId, create).state.doc;
			}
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
			const layout = knownLayout(file.store, file.id, file.state, pageId);
			const info = basicInfo(readerOf(file.doc), { pageId, activePageId: firstPageId(file.doc), layout, url: `studio-design:${file.id}` });
			const boardDetails = parseBoards(file.state.studio.get(BOARDS_FILE));
			const boardParts = Object.fromEntries(
				pageFrames(file.doc, pageId)
					.map((frame) => [frame.id, listParts(boardHtml(file.doc, frame.id))] as const)
					.filter(([, parts]) => parts.length)
			);
			const sharedRaw = file.state.studio.get(SHARED_FILE);
			markSharedSeen(ctx, file.store, file.id, file.state);
			return withGuide(
				ctx,
				dataResult(file.id, file.doc, {
					...info,
					...(Object.keys(boardDetails).length ? { boardDetails } : {}),
					...(Object.keys(boardParts).length ? { boardParts } : {}),
					...(sharedRaw ? { shared: parseShared(sharedRaw) } : {})
				})
			);
		}
	});

	pi.registerTool<{ fileId?: string; nodeId: string; depth?: number; part?: string }>({
		name: "get_tree_summary",
		label: "Studio Design",
		description: `A compact, indented outline of a subtree.
- One line per node with its component type, name, id and size; sizes show "?" when they depend on layout not yet measured (get_screenshot measures the artboard).
- Use it to orient yourself before reading specific nodes.
- A component board returns its component recipe for publish_boards. Other interactive boards return htmlPath: edit that file and publish it back with htmlPath. With shared styles, renderedPath is the page as drawn (read only).
- Errors if the node does not exist.`,
		parameters: z.object({
			nodeId: z.string().describe("Id of the root node."),
			depth: z.number().optional().describe("How many levels to show (default 3, max 10). Deeper nodes appear as a child count."),
			part: z.string().optional().describe("Interactive board: the file holds only this part."),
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
			const layout = knownLayout(file.store, file.id, file.state, pageIdOfNode(readerOf(file.doc), node.id) ?? undefined);
			const summary = treeSummary(readerOf(file.doc), node, params.depth, layout);
			const whole = node.component !== "PageRoot" && topLevelOf(file.doc, node.id).id === node.id;
			const part = String(params.part ?? "").trim();
			if (node.component !== "Embed") {
				if (part) return errorResult(`"${displayName(node)}" is not an interactive board: it has no parts.`, file);
				// Visto solo cio' che arriva: la tavola intera, non un suo livello interno.
				if (whole) markSeen(ctx, file.store, file.id, file.state, [node.id]);
				return dataResult(file.id, file.doc, summary);
			}
			// Una pagina interattiva e' un livello solo: il suo contenuto e' l'HTML.
			const page = node.html ?? "";
			const component = !part && componentRecipe(page);
			if (component) {
				if (whole) markSeen(ctx, file.store, file.id, file.state, [node.id]);
				return dataResult(file.id, file.doc, { ...summary, component, edit: "Republish component with props or edits. Paths read the current project; restore to get the original frozen render." });
			}
			const html = part ? partContents(page).get(part) : page;
			if (html === undefined) return errorResult(`There is no part "${part}". Parts: ${listParts(page).map((p) => p.id).join(", ") || "none"}.`, file);
			const htmlPath = writeSource(file.store.renderDir(file.id), ctx?.sessionManager?.getSessionId?.() ?? "", part ? `${node.id}-${part}` : node.id, html);
			// Consegnare il percorso vale come sguardo su com'e' adesso.
			if (whole) {
				if (part) markPartSeen(ctx, file.store, file.id, file.state, node.id, part);
				else markSeen(ctx, file.store, file.id, file.state, [node.id]);
			}
			const bytes = Buffer.byteLength(html, "utf8");
			const parts = listParts(page);
			const warnings = partWarnings(page, part || undefined);
			const styles = sharedFor(parseShared(file.state.studio.get(SHARED_FILE)), node.id);
			const renderedPath = styles && writeSource(file.store.renderDir(file.id), ctx?.sessionManager?.getSessionId?.() ?? "", node.id, withShared(page, styles), true);
			return dataResult(file.id, file.doc, { ...summary, htmlPath, bytes, ...(renderedPath ? { renderedPath } : {}), ...(parts.length ? { parts } : {}), ...(warnings.length ? { warnings } : {}), ...(bytes < INLINE_HTML_BYTES ? { html } : {}) });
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
				const saved = guardedUpdate(ctx, file.store, file.id, (current, archive) => {
					if (!current) throw new StoreError(`File not found: "${file.id}".`);
					const target = current.doc.nodes[params.targetNodeId];
					const board = target && target.component !== "PageRoot" ? topLevelOf(current.doc, target.id).id : null;
					const written = writeHtml(current.doc, { html: String(params.html ?? ""), targetNodeId: params.targetNodeId, mode: params.mode });
					return {
						state: { doc: written.doc, studio: current.studio },
						origin: {
							...originOf(ctx, toolCallId, "write_html", summary),
							...titleOf(ctx, archive, params.title)
						},
						result: { data: written.data }
					};
				});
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
				const state = open.store.state(open.id, resolveVersion(savesOf(open), params.version));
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
			if (!params.version && params.html === undefined) markSeen(ctx, file.store, file.id, file.state, [frame.id]);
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
				versions: versionsOf(savesOf(file)).map((r) => ({ version: `V${r.number}`, title: r.title, date: r.date, hash: r.hash, ...(r.approved ? { approved: true } : {}) })),
				commits: commits.slice(0, limit), moreCommits: commits.length > limit
			});
		}
	});
}

interface BoardParam {
	name: string;
	component?: ComponentInput;
	html?: string;
	htmlPath?: string;
	shared?: boolean;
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
	title?: string;
	shared?: SharedStyles;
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

/** Rende le tavole indicate e raccoglie immagini e problemi per l'agente. */
async function lookAt(ctx: ToolContext | undefined, store: DesignStore, fileId: string, state: DesignState, ids: readonly string[], toolCallId: string, signal: AbortSignal | undefined) {
	const details = parseBoards(state.studio.get(BOARDS_FILE));
	const images: ToolContentPart[] = [];
	const problems: string[] = [];
	for (const id of ids) {
		const label = displayName(state.doc.nodes[id]!);
		const { ack } = await snapshotFrame(store, fileId, state, id, { title: `Studio Design · ${state.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId }, { signal });
		if (!ack) {
			problems.push("Studio did not confirm the render in time: tell the user you have not seen the result.");
			break;
		}
		for (const error of ack.errors ?? []) problems.push(`${label}: ${error.message}`);
		if (ack.snapshotError) problems.push(`${label}: ${ack.snapshotError}`);
		const deaf = (details[id]?.options ?? []).filter((option) => ack.optionsWired && !ack.optionsWired.includes(option.id));
		if (deaf.length) problems.push(`${label}: nothing on the page uses the options ${deaf.map((option) => option.id).join(", ")}. Add data-option or studioOptions.onChange.`);
		if (!ack.snapshot?.data) continue;
		markSeen(ctx, store, fileId, state, [id]);
		images.push({ type: "text", text: `${label}:` }, { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" });
	}
	return { images, problems };
}

function registerBoardTools(pi: StudioDesignApi): void {
	const z = pi.zod;
	pi.registerTool<PublishParams>({
		name: "publish_boards",
		label: "Studio Design",
		// Montato come comando bash, i suoi argomenti non arrivano in streaming e
		// la tavola non si puo' mostrare mentre l'agente la scrive (SD-031).
		// Le spiegazioni stanno nella guida: questa descrizione e' in ogni chat.
		loadMode: "essential",
		description: `First choice whenever the user wants to see an interface (mockup, prototype, preview, component, dialog, dashboard, flow, redesign, variants), also when they say "prototype" or "preview"; studio_preview is only the fallback.
Creates or updates boards in one call, as one version per user request, shows them to the user while you write them and returns images. Call get_design_guide first, once per session. New design: pass name; existing: fileId. A board with the same name or id is rewritten.
This is the visual conversation with the user, not a report at the end: publish rough boards at once, before any app code, and refine what they choose. To click, type or measure in a board use try_board, never a browser.`,
		parameters: z.object({
			title: z.string().optional().describe("What changed, 2-6 words in the user's language. Required unless you are a subagent."),
			name: z.string().optional().describe("Name of a new design."),
			fileId: z.string().optional().describe("Design to update. Defaults to the only one."),
			shared: z.object({ css: z.string().optional(), js: z.string().optional() }).optional().describe("Styles and script for every interactive board of the design, stored once."),
			boards: z
				.array(
					z.object({
						// Nome e misure prima dell'HTML: la superficie da' alla tavola il suo
						// posto mentre il resto e' ancora in arrivo (SD-031).
						name: z.string().describe("Stable across versions."),
						id: z.string().optional().describe("Board to rewrite, when the name changes."),
						width: z.number().describe("px"),
						height: z.number().describe("px, no inner scrolling."),
						html: z.string().optional().describe("Page HTML with its <style>. Default for new boards: the user watches it arrive."),
						htmlPath: z.string().optional().describe("File to read instead of html, only to touch up a board already published."),
						component: z.object({
							path: z.string().optional().describe("Project-relative .svelte, .tsx or .jsx entry."),
							code: z.string().optional().describe("Inline entry instead of disk, optionally at path."),
							framework: z.enum(["svelte", "react"]).optional().describe("Inferred from path; inline defaults to React TSX."),
							exportName: z.string().optional().describe("Named React export instead of default."),
							props: z.record(z.string(), z.unknown()).optional(),
							styles: z.array(z.string()).optional().describe("Project CSS paths, in order."),
							files: z.array(z.object({ path: z.string(), code: z.string() })).optional().describe("Virtual project files or overrides."),
							edits: z.array(z.object({ path: z.string().optional(), find: z.string(), replace: z.string() })).optional().describe("Unique literal replacements in memory; path defaults to entry.")
						}).optional().describe("Interactive Svelte 5 or React component instead of html. Prefer the actual project file."),
						interactive: z.boolean().optional().describe("Page with scripts and real controls. Otherwise HTML/CSS layers (flexbox)."),
						shared: z.boolean().optional().describe("false: without the shared styles."),
						note: z.string().optional().describe("Why this board or variant exists."),
						group: z.string().optional().describe("Same group: shown side by side."),
						options: z
							.array(
								z.object({
									id: z.string().describe("Stable, e.g. T1."),
									label: z.string(),
									type: z.enum(["toggle", "choice"]),
									value: z.string().optional().describe('Suggested: "true"/"false" or a choice.'),
									choices: z.array(z.object({ value: z.string(), label: z.string() })).optional()
								})
							)
							.optional()
							.describe("Switches of an interactive board.")
					})
				)
				.optional(),
			restore: z
				.array(z.object({ version: z.string().describe('e.g. "V2"'), board: z.string() }))
				.optional()
				.describe("Boards to bring back from an older version."),
			remove: z.array(z.string()).optional().describe("Boards to remove."),
			dropped: z.string().optional().describe("Controls or states of the real screen the design leaves out, and why."),
			check: z.boolean().optional().describe("Return images (default true).")
		}),
		approval: "write",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const title = String(params?.title ?? "").trim();
			if (!title && !isSub(ctx)) return errorResult("title is required: tell the user in a few words what changed.");
			const boards = params.boards ?? [];
			const restore = params.restore ?? [];
			const remove = params.remove ?? [];
			// Solo il titolo: dà il nome alla versione gia' salvata, per esempio dai subagenti.
			const titleOnly = !boards.length && !restore.length && !remove.length && !params.shared;
			const nothing = "Nothing to publish: pass boards, restore, remove or shared. A title alone names the version this request already saved.";
			if (titleOnly && (!title || (params.name && !params.fileId))) return errorResult(nothing);
			let file: OpenFile | null = null;
			let store: DesignStore;
			const name = String(params.name ?? "").trim().slice(0, 120);
			const creating = !!name && !params.fileId;
			let pages: string[];
			try {
				store = openStore(cwdOf(ctx));
				if (!creating) file = openFile(ctx, params.fileId);
				pages = [];
				const cwd = cwdOf(ctx);
				const compile = boards.some(b => b.component) ? componentPages(projectRoots(cwd).root) : null;
				for (const board of boards) {
					const label = `Board "${board.name}"`;
					if (!board.component) {
						pages.push(htmlFrom(cwd, ctx?.sessionManager, join(store.studioDir, "render"), board, label));
						continue;
					}
					if (board.html || board.htmlPath || board.interactive === false) throw new Error(`${label}: component is interactive and replaces html/htmlPath.`);
					signal?.throwIfAborted();
					try {
						pages.push(await compile!(board.component));
					} catch (error) {
						throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
					}
					signal?.throwIfAborted();
				}
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file ?? undefined);
			}
			const change = (fileId: string, current: DesignState | null, archive: LockedArchive) => {
				if (file && !current) throw new StoreError(`File not found: "${fileId}".`);
				let doc = current?.doc ?? newDesign(name);
				const meta = { ...parseBoards(current?.studio.get(BOARDS_FILE)) };
				const shared = parseShared(current?.studio.get(SHARED_FILE));
				const own = { ...shared.boards };
				const written: string[] = [];
				const warnings: string[] = [];
				const removed = remove.map((key) => boardId(doc, key));
				if (removed.length) doc = removeBoards(doc, removed);
				for (const id of removed) delete own[id];
				if (params.shared) {
					for (const key of ["css", "js"] as const) if (params.shared[key] !== undefined) shared[key] = params.shared[key] || undefined;
				}
				for (const item of restore) {
					const old = archive.state(resolveVersion(archive, item.version));
					const oldId = boardId(old.doc, item.board);
					const back = restoreBoard(doc, old.doc, oldId);
					doc = back.doc;
					const details = parseBoards(old.studio.get(BOARDS_FILE))[oldId];
					if (details) meta[back.id] = details;
					else delete meta[back.id];
					// La tavola torna com'era: se gli stili comuni di allora erano
					// diversi, li tiene lei sola.
					const then = parseShared(old.studio.get(SHARED_FILE));
					const styles = sharedFor(then, oldId);
					const now = sharedFor({ css: shared.css, js: shared.js }, back.id);
					if (then.boards?.[oldId] !== null && styles?.css === now?.css && styles?.js === now?.js) delete own[back.id];
					else own[back.id] = styles ?? null;
					written.push(back.id);
				}
				for (const [index, board] of boards.entries()) {
					const label = String(board?.name ?? "").trim().slice(0, 120);
					if (!label) throw new Error("Every board needs a name.");
					const html = pages[index]!;
					const width = Math.round(Number(board.width));
					const height = Math.round(Number(board.height));
					if (!(width >= 16 && width <= 8000 && height >= 16 && height <= 20000)) throw new Error(`Board "${label}" needs width and height in px.`);
					const options = cleanOptions(Array.isArray(board.options) ? board.options.map((o) => (o?.type === "toggle" ? { ...o, value: o.value === true || o.value === "true" } : o)) : board.options);
					const interactive = !!board.component || board.interactive === true;
					if (options.length && !interactive) throw new Error(`Board "${label}" declares options but is still: pass interactive: true.`);
					const broken = interactive && !board.component ? partProblems(html) : [];
					if (broken.length) throw new Error(`Board "${label}": ${broken.join("; ")}.`);
					const put = putBoard(doc, { name: label, html, width, height, interactive, id: board.id });
					doc = put.doc;
					meta[put.id] = { ...(board.note?.trim() ? { note: board.note.trim() } : {}), ...(board.group?.trim() ? { group: board.group.trim() } : {}), ...(options.length ? { options } : {}) };
					if (board.shared === false) own[put.id] = null;
					else delete own[put.id];
					written.push(put.id);
					warnings.push(...put.warnings.map((warning) => `${label}: ${warning}`));
				}
				const studio = new Map(current?.studio ?? []);
				const text = boardsText(meta, (id) => !!doc.nodes[id]);
				if (text) studio.set(BOARDS_FILE, text);
				else studio.delete(BOARDS_FILE);
				shared.boards = own;
				const styles = sharedText(shared);
				if (styles) studio.set(SHARED_FILE, styles);
				else studio.delete(SHARED_FILE);
				const summary = titleOnly ? `Titled “${title}”` : `Published ${written.map((id) => `“${displayName(doc.nodes[id]!)}”`).slice(0, 3).join(", ") || title || "boards"}`;
				return {
					state: { doc, studio },
					origin: { ...originOf(ctx, toolCallId, "publish_boards", summary), ...titleOf(ctx, archive, title), dropped: params.dropped?.trim() || undefined },
					result: { written, warnings }
				};
			};
			try {
				const saved = creating ? updateNamed(ctx, store, name, change) : { id: file!.id, ...guardedUpdate(ctx, store, file!.id, (current, archive) => change(file!.id, current, archive)) };
				const fileId = saved.id;
				if (titleOnly && !saved.version) return errorResult(nothing, file ?? undefined);
				const { written, warnings } = saved.result;
				// Le tavole scritte le ha fornite l'agente, parti comprese.
				markSeen(ctx, store, fileId, saved.state, written);
				if (params.shared) markSharedSeen(ctx, store, fileId, saved.state);
				// Cambiati solo gli stili comuni: si guardano le tavole che li usano.
				const data = parseShared(saved.state.studio.get(SHARED_FILE));
				const affected = written.length || !params.shared ? written : pageFrames(saved.state.doc).filter((f) => f.component === "Embed" && sharedFor(data, f.id)).map((f) => f.id);
				const looked = params.check === false ? [] : affected.slice(0, MAX_CHECKS);
				const { images, problems } = await lookAt(ctx, store, fileId, saved.state, looked, toolCallId, signal);
				// Le parti di chi ha ignorato l'avviso si rivedono qui; con il solo titolo, tutte.
				for (const id of titleOnly ? pageFrames(saved.state.doc).map((f) => f.id) : written) {
					warnings.push(...partWarnings(boardHtml(saved.state.doc, id)).map((warning) => `${displayName(saved.state.doc.nodes[id]!)}: ${warning}`));
				}
				const round = versionsOf(savesOf({ id: fileId, store })).find((r) => r.saves.includes(saved.version ?? ""));
				const variants = !isSub(ctx) && hasVariants(boards.map((board) => board.group));
				const output = {
					fileId,
					version: round ? `V${round.number}` : "unchanged",
					// Con il solo titolo non ci sono tavole da elencare: si dice cosa e' successo.
					...(titleOnly ? { titled: round?.title === title.slice(0, 80) ? `Saved the title “${round.title}” for this version.` : `Title not saved: the version is already titled “${round?.title ?? ""}” by the main agent.` } : {}),
					boards: written.map((id) => {
						const parts = listParts(boardHtml(saved.state.doc, id));
						return { id, name: displayName(saved.state.doc.nodes[id]!), ...(parts.length ? { parts } : {}) };
					}),
					...(warnings.length ? { warnings } : {}),
					...(problems.length ? { problems } : {}),
					...(affected.length > looked.length && params.check !== false ? { notChecked: affected.slice(looked.length).map((id) => displayName(saved.state.doc.nodes[id]!)) } : {}),
					...(variants ? { next: "These are variants: fix only what is broken, then stop and ask the user which one they prefer. No refinements, no app code before their answer." } : {})
				};
				const result = dataResult(fileId, saved.state.doc, output, { version: saved.version });
				return withGuide(ctx, { ...result, content: [...result.content, ...images], ...(problems.length ? { isError: images.length === 0 } : {}) });
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file ?? undefined);
			}
		}
	});

	pi.registerTool<{ fileId?: string; board: string; part: string; html?: string; htmlPath?: string; title?: string; check?: boolean }>({
		name: "write_part",
		label: "Studio Design",
		description: "Replace the content of one part (between <!--part:ID--> and <!--/part:ID-->) of an interactive board, leaving the rest as it is now: several agents can fill different parts of one board at the same time.",
		parameters: z.object({
			board: z.string().describe("Board name or id."),
			part: z.string().describe("Part id."),
			html: z.string().optional().describe("Content of the part, without its markers; its <style> and <script> stay with it."),
			htmlPath: z.string().optional().describe("File to read instead of html."),
			title: z.string().optional().describe("Version title; a subagent leaves it to the main agent."),
			check: z.boolean().optional().describe("Return an image of the board (default false)."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const part = String(params.part ?? "").trim();
			try {
				// Il documento si legge una volta sola, sotto il lock: su Windows ogni
				// processo Git costa.
				const store = openStore(cwdOf(ctx));
				const fileId = params.fileId ?? onlyDesign(store);
				const content = htmlFrom(cwdOf(ctx), ctx?.sessionManager, join(store.studioDir, "render"), params, `Part "${part}"`);
				if (hasPartMarkers(content)) return errorResult("Pass only the content of the part, without part markers.");
				const saved = guardedUpdate(ctx, store, fileId, (current, archive) => {
					if (!current) throw new StoreError(`File not found: "${fileId}".`);
					const id = boardId(current.doc, params.board);
					const name = displayName(current.doc.nodes[id]!);
					const html = boardHtml(current.doc, id);
					const parts = listParts(html);
					if (!parts.some((p) => p.id === part)) {
						const known = parts.map((p) => `${p.id} (${p.done ? "done" : "pending"})`).join(", ");
						throw new StoreError(known ? `"${name}" has no part "${part}". Parts: ${known}.` : `"${name}" has no parts: publish it interactive with <!--part:ID--><!--/part:ID--> markers.`);
					}
					const next = replacePart(html, part, content);
					// Un commento, uno script o uno stile lasciati aperti si mangiano i marcatori.
					if (partProblems(next).length || listParts(next).map((p) => p.id).join() !== parts.map((p) => p.id).join()) {
						throw new Error(`Part "${part}" leaves a comment, <script>, <style> or <textarea> open: close it.`);
					}
					const tx = new Transaction(current.doc);
					tx.updateNode(id, (node) => {
						node.html = next;
					});
					return {
						state: { doc: tx.commit().doc, studio: current.studio },
						origin: { ...originOf(ctx, toolCallId, "write_part", `Wrote part ${part} of “${name}”`), ...titleOf(ctx, archive, params.title) },
						result: { id, name }
					};
				});
				const { id, name } = saved.result;
				const { images, problems } = await lookAt(ctx, store, fileId, saved.state, params.check === true ? [id] : [], toolCallId, signal);
				const pending = listParts(boardHtml(saved.state.doc, id)).filter((p) => !p.done).map((p) => p.id);
				const warnings = partWarnings(boardHtml(saved.state.doc, id), part);
				const result = dataResult(fileId, saved.state.doc, { board: { id, name }, part, pending, ...(warnings.length ? { warnings } : {}), ...(problems.length ? { problems } : {}) }, { version: saved.version });
				return withGuide(ctx, { ...result, content: [...result.content, ...images] });
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error));
			}
		}
	});
}

/** Due tavole nello stesso gruppo sono alternative fra cui l'utente deve scegliere (SD-037). */
function hasVariants(groups: ReadonlyArray<string | undefined>): boolean {
	const named = groups.map((group) => group?.trim()).filter(Boolean);
	return new Set(named).size < named.length;
}

function registerTrialTool(pi: StudioDesignApi): void {
	const z = pi.zod;
	pi.registerTool<{ board: string; steps: unknown; options?: string[]; version?: string; fileId?: string }>({
		name: "try_board",
		label: "Studio Design",
		description: `Use an interactive board like a user and see what happens: click, type, press keys, hover, scroll, drag, measure, take images. It runs in Studio, on the published board, without a browser and without taking the user's keyboard. Every trial starts from a fresh page and changes nothing in the design.
Steps run in order and stop at the first that fails; each waits for the page and its animations to be still. Example: {"board":"A","steps":[{"do":"fill","target":".search input","text":"gpt 6"},{"do":"shot","at":90},{"do":"press","key":"ArrowDown"},{"do":"read","target":"[role=option][aria-selected=true]"},{"do":"eval","code":"document.querySelectorAll('.row').length"}]}`,
		parameters: z.object({
			board: z.string().describe("Board name or id."),
			steps: z
				.array(
					z.object({
						do: z.enum(TRIAL_ACTIONS).describe("fill replaces the text at once, type writes it key by key, select picks in a native select, read returns text, box and state."),
						target: z.string().optional().describe('CSS selector or "text=Visible text"; the first visible match. In shot it crops the image to that element; in wait it is what must appear.'),
						to: z.string().optional().describe("drag: where to drop, same syntax."),
						text: z.string().optional().describe("fill, type, select."),
						key: z.string().optional().describe('press: "Enter", "ArrowDown", "Shift+Tab", "Meta+K".'),
						by: z.number().optional().describe("scroll: px down, negative up."),
						ms: z.number().optional().describe("wait: duration, or the limit for target."),
						at: z.number().optional().describe("shot, read, eval: freeze the animations started by the previous step at this many ms, instead of waiting for them to end."),
						code: z.string().optional().describe("eval: JavaScript run in the page, an expression or a body with return; await works.")
					})
				)
				.describe("At most 40 steps, 6 shots and 20 seconds. A final image always comes back."),
			options: z.array(z.string()).optional().describe('Values of the board\'s declared options to start with, e.g. ["theme=dark"].'),
			version: z.string().optional().describe('Version to try, e.g. "V2". Defaults to the latest.'),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "read",
		async execute(toolCallId, params, signal, _onUpdate, ctx) {
			const file = attempt(() => {
				const open = openFile(ctx, params?.fileId);
				if (!params.version) return open;
				const state = open.store.state(open.id, resolveVersion(savesOf(open), params.version));
				return { ...open, state, doc: state.doc };
			});
			if (isResult(file)) return file;
			try {
				const id = boardId(file.doc, String(params.board ?? ""));
				if (file.doc.nodes[id]!.component !== "Embed") throw new Error("This board is still: there is nothing to operate. Look at it with get_screenshot, or publish it with interactive: true.");
				const steps = cleanSteps(params.steps);
				const values = params.options?.length ? valuesFrom(parseBoards(file.state.studio.get(BOARDS_FILE))[id]?.options ?? [], params.options) : undefined;
				const { ack } = await snapshotFrame(file.store, file.id, file.state, id, { title: `Studio Design · ${file.doc.name}`, sessionId: ctx?.sessionManager?.getSessionId?.() ?? "unknown", toolCallId }, { signal, values, steps });
				if (!ack) throw new Error("Studio did not answer in time (is it running?). The trial has no result.");
				const trial = ack.trial;
				if (!trial || trial.error) throw new Error(`The trial did not run: ${trial?.error ?? ack.errors?.map((e) => e.message).join("; ") ?? "this Studio is older than the tool"}.`);
				if (!params.version) markSeen(ctx, file.store, file.id, file.state, [id]);
				const lines = steps.map((step, index) => {
					const done = trial.steps[index];
					const name = `${index + 1}. ${step.do}`;
					return done ? `${name}: ${done.ok ? "" : "FAILED, "}${done.detail}` : `${name}: not run`;
				});
				const failed = trial.steps.some((step) => !step.ok);
				const errors = (ack.errors ?? []).map((e) => e.message);
				const content: ToolContentPart[] = [header(file.id, file.doc), { type: "text", text: [...lines, ...(errors.length ? [`Page errors: ${errors.join("; ")}`] : [])].join("\n") }];
				for (const [index, shot] of trial.shots.entries()) content.push({ type: "text", text: `Image ${index + 1}, step ${shot.step + 1}:` }, { type: "image", data: shot.data, mimeType: shot.mimeType });
				// L'ultimo passo e' gia' l'immagine finale, se mostrava la pagina intera e ferma.
				const last = steps.at(-1)!;
				const repeated = !failed && last.do === "shot" && last.at === undefined && !last.target;
				if (ack.snapshot?.data && !repeated) content.push({ type: "text", text: failed ? "Where it stopped:" : "At the end:" }, { type: "image", data: ack.snapshot.data, mimeType: ack.snapshot.mimeType || "image/png" });
				return { content, ...(failed ? { isError: true } : {}) };
			} catch (error) {
				return errorResult(error instanceof Error ? error.message : String(error), file);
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

	pi.registerTool<{ fileId?: string; version?: string; chatApproval?: string; rows: Array<{ kind?: string; text?: string; board?: string }> }>({
		name: "write_spec",
		label: "Studio Design",
		description: "Freeze the chosen version with one checkable row per element, state, size, shortcut, text, token or behavior. When the user explicitly approves or asks to implement it in chat, pass version and chatApproval: this approves the design and confirms the spec together, no extra click. Otherwise leave it for review. Replaces rows; unchanged rows keep id and status.",
		parameters: z.object({
			rows: z.array(z.object({ kind: z.enum(SPEC_KINDS), text: z.string(), board: z.string().optional().describe("Board name where it is visible.") })),
			version: z.string().optional().describe('Approved version, e.g. "V5". Defaults to the latest.'),
			chatApproval: z.string().optional().describe("Exact quote from the current user message explicitly approving this version or directing implementation. Never infer from praise, quoted examples, proposed changes or ambiguous references."),
			fileId: z.string().optional().describe(FILE_ID_OPTIONAL)
		}),
		approval: "write",
		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const file = read(ctx, params?.fileId);
			if (isResult(file)) return file;
			try {
				const rounds = versionsOf(savesOf(file));
				const confirmed = params.chatApproval !== undefined;
				if (confirmed) {
					const quote = params.chatApproval?.trim().replace(/\s+/g, " ");
					const request = currentTurn(ctx?.sessionManager, Infinity);
					if (isSub(ctx) || !quote || !request.prompt?.includes(quote)) {
						return errorResult("Chat approval requires the main agent and a direct quote from the current user request.", file);
					}
					if (!params.version) return errorResult("Specify the exact version the user approved in chat.", file);
				}
				const rev = params.version ? resolveVersion(savesOf(file), params.version) : (rounds.find((r) => r.approved) ?? rounds[0])?.hash;
				if (!rev) return errorResult("This design has no version yet.", file);
				// Le regole di traduzione si congelano con la versione: l'implementazione le legge da qui (SD-010).
				const { root, mainRoot } = projectRoots(cwdOf(ctx));
				const rules = readRules(rulesPath(root, mainRoot));
				const saved = guardedUpdate(ctx, file.store, file.id, (current, archive) => {
					if (!current) throw new StoreError(`File not found: "${file.id}".`);
					// Mai trasferire il consenso a un ritocco arrivato mentre si congelava la versione.
					if (confirmed && !versionsOf(archive).some(round => round.hash === rev)) {
						throw new StoreError("The approved revision is not a current version of this design. Check get_version_history.");
					}
					const old = parseSpec(current.studio.get(SPEC_FILE));
					const spec: DesignSpec = { rev, confirmed, rows: mergeRows(old?.rows ?? [], params.rows ?? []) };
					if (!spec.rows.length) throw new Error("The spec needs at least one row.");
					const studio = new Map(current.studio);
					studio.set(SPEC_FILE, specText(spec));
					if (rules) studio.set("studio/rules.json", `${JSON.stringify({ text: rules }, null, 2)}\n`);
					return { state: { doc: current.doc, studio }, origin: { ...originOf(ctx, toolCallId, "write_spec", confirmed ? "Approved in chat" : "Specification"), event: { kind: confirmed ? "approve" : "spec", rev } }, result: spec };
				});
				const { root: projectRoot, mainRoot: main } = projectRoots(cwdOf(ctx));
				const result = dataResult(file.id, file.doc, describeSpec(saved.result, rounds));
				const next = confirmed ? "Approved in chat. Implement from get_spec without another confirmation." : "Pending review. If the user explicitly approves or requests implementation in chat, call write_spec with version and chatApproval instead of asking for a click.";
				result.content.push({ type: "text", text: `${next}\n\n${documentAdvice(projectRoot, main)}` });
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
			const rounds = versionsOf(savesOf(file));
			let rules: string | null = null;
			try {
				rules = (JSON.parse(file.state.studio.get("studio/rules.json") ?? "{}") as { text?: string }).text ?? null;
			} catch {}
			const frozen = file.store.read(file.id, spec.rev);
			const result = dataResult(file.id, file.doc, { ...describeSpec(spec, rounds), boards: pageFrames(frozen).map((f) => ({ id: f.id, name: f.name, width: f.width, height: f.height })), translationRules: rules ?? "none" });
			result.content.push({
				type: "text",
				text: `${spec.confirmed ? "Confirmed by the user." : "Pending review. Explicit chat approval or a request to implement counts: call write_spec with the chosen version, rows and chatApproval; never require another click."} Look at the frozen boards with get_screenshot and version "${spec.rev}". When done, report every row with check_spec: the work is finished only when no row is open.`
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
				const saved = guardedUpdate(ctx, file.store, file.id, (current) => {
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
				const result = dataResult(file.id, file.doc, describeSpec(saved.result, versionsOf(savesOf(file))));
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
