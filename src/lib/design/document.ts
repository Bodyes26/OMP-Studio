// Operazioni di Studio Design su un PaperDocument, sopra il nucleo di OpenPaper.
//
// Le stesse funzioni servono alla tela (browser), agli strumenti dell'agente
// (extensions/studio-design.ts) e ai test: nessuna dipendenza da Node o dal DOM.
import {
	appendToSvg,
	artboardOf,
	createArtboard,
	createDocument,
	deleteLayers,
	displayName,
	firstPageId,
	insertHtml,
	pageRootOfNode,
	parseStyledFragment,
	placer,
	positionOf,
	pxValue,
	readerOf,
	renameLayer,
	renderDocumentHtml,
	Transaction,
	type NodeRecord,
	type PaperDocument,
	type RenderContext
} from './core.ts';
import { keysScript, optionsScript, partsScript, type BoardMeta, type OptionValues } from './boards.ts';
import { hasPartMarkers, headStart } from './parts.ts';
import { navigationScript } from './navigation.ts';
import { liftRootTokens } from './tokens.ts';

/** Colore della tela quando la pagina non ne ha uno (lo stesso di OpenPaper). */
export const DEFAULT_CANVAS_COLOR = '#F5F5F5';

/**
 * URL dei media lasciati come sono: la tela e lo snapshot vivono in iframe con
 * origine opaca e senza rete verso Studio, quindi `/media/...` non si risolve.
 */
const STUDIO_RENDER: RenderContext = { resolveUrl: (src) => src };

export function newDesign(name: string): PaperDocument {
	return createDocument({ name });
}

export function pageRootId(doc: PaperDocument, pageId = firstPageId(doc)): string {
	const page = pageId ? doc.pages[pageId] : undefined;
	if (!page) throw new Error('This design has no pages.');
	return page.rootId;
}

export interface ImportedPrototype {
	doc: PaperDocument;
	artboardId: string;
	createdIds: string[];
	warnings: string[];
	keyframesDefined: string[];
	/** Proprieta' personalizzate di `:root` diventate token del documento. */
	tokensDefined: string[];
}

/**
 * Importa una pagina HTML intera in una nuova tavola: la stessa strada di
 * write_html con una tavola creata prima, come farebbe l'agente in Paper.
 */
export function importPrototype(
	doc: PaperDocument,
	html: string,
	opts: { name: string; width: number; height: number; background?: string }
): ImportedPrototype {
	const tx = new Transaction(doc);
	const rootId = pageRootId(doc);
	const tokens = liftRootTokens(tx, html);
	// Lo sfondo di <body>/<html> non diventa un livello: senza riportarlo sulla
	// tavola, una pagina scura finisce su bianco (createArtboard mette #FFFFFF).
	const root = parseStyledFragment(tokens.html).rootStyles;
	const background = opts.background ?? root.backgroundColor ?? root.background;
	const board = createArtboard(tx, rootId, {
		name: opts.name,
		styles: { width: `${opts.width}px`, height: `${opts.height}px`, ...(background ? { background } : {}) },
		placer: placer(tx, rootId)
	});
	const result = insertHtml(tx, { html: tokens.html }, { into: board.id }, { keyframes: 'replace' });
	return {
		doc: tx.commit().doc,
		artboardId: board.id,
		createdIds: result.createdIds,
		warnings: result.warnings,
		keyframesDefined: result.keyframesDefined,
		tokensDefined: tokens.lifted
	};
}

export interface WriteHtmlArgs {
	html: string;
	targetNodeId: string;
	mode: 'insert-children' | 'replace';
}

/**
 * write_html di Paper su un documento: stesso risultato (`createdNodes`,
 * `keyframesDefined`, `warnings`) del tool di OpenPaper, senza immagini
 * generate e senza risoluzione degli asset locali.
 */
export function writeHtml(doc: PaperDocument, args: WriteHtmlArgs): { doc: PaperDocument; data: Record<string, unknown> } {
	const target = doc.nodes[args.targetNodeId];
	if (!target) throw new Error(`Node not found: ${args.targetNodeId}`);
	const tx = new Transaction(doc);
	// Scrivere dentro un SVG aggiunge markup al disegno (come in OpenPaper).
	if (args.mode === 'insert-children' && target.component === 'SVG') {
		appendToSvg(tx, args.targetNodeId, args.html);
		return { doc: tx.commit().doc, data: { createdNodes: [] } };
	}
	const root = pageRootOfNode(tx, args.targetNodeId);
	const tokens = liftRootTokens(tx, args.html);
	const result = insertHtml(tx, { html: tokens.html }, args.mode === 'replace' ? { replace: args.targetNodeId } : { into: args.targetNodeId }, {
		keyframes: 'replace',
		placer: root ? placer(tx, root.id) : undefined
	});
	let after = tx.commit().doc;
	// Un livello riscritto resta lo stesso livello: note, opzioni, confronto e
	// lavori in corso lo ritrovano per id (SD-018).
	if (args.mode === 'replace' && result.topLevelIds.length === 1) {
		const fresh = result.topLevelIds[0]!;
		after = withNodeId(after, fresh, args.targetNodeId);
		result.createdIds = result.createdIds.map((id) => (id === fresh ? args.targetNodeId : id));
	}
	const reader = readerOf(after);
	const createdNodes = result.createdIds
		.map((id) => after.nodes[id])
		.filter((n): n is NodeRecord => !!n)
		.map((n) => ({ id: n.id, name: displayName(n), component: n.component, ...positionOf(reader, n, null) }));
	return {
		doc: after,
		data: {
			createdNodes,
			...(result.keyframesDefined.length ? { keyframesDefined: result.keyframesDefined } : {}),
			...(tokens.lifted.length ? { tokensDefined: tokens.lifted } : {}),
			...(result.warnings.length ? { warnings: result.warnings } : {})
		}
	};
}

/** Il documento con il livello `from` chiamato `to` (id libero). */
function withNodeId(doc: PaperDocument, from: string, to: string): PaperDocument {
	const node = doc.nodes[from];
	if (!node || from === to || doc.nodes[to]) return doc;
	const { [from]: _old, ...nodes } = doc.nodes;
	nodes[to] = { ...node, id: to };
	for (const child of node.children) if (nodes[child]) nodes[child] = { ...nodes[child]!, parentId: to };
	const parent = node.parentId ? nodes[node.parentId] : undefined;
	if (parent) nodes[parent.id] = { ...parent, children: parent.children.map((id) => (id === from ? to : id)) };
	return { ...doc, nodes };
}

export interface BoardInput {
	name: string;
	html: string;
	width: number;
	height: number;
	/** Pagina con script e controlli veri, invece di livelli. */
	interactive?: boolean;
	/** Tavola da riscrivere; senza, vale quella con lo stesso nome. */
	id?: string;
}

/** Un documento intero: un frammento con script verrebbe scambiato per JSX dall'anteprima. */
function wholePage(html: string): string {
	return /^\s*(<!doctype|<html[\s>])/i.test(html) ? html.trim() : `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${html}</body></html>`;
}

/**
 * Crea o riscrive una tavola intera (SD-024). Quella riscritta tiene id, posto
 * nella pagina e posizione, anche quando da ferma diventa interattiva.
 */
export function putBoard(doc: PaperDocument, input: BoardInput): { doc: PaperDocument; id: string; created: boolean; warnings: string[] } {
	const rootId = pageRootId(doc);
	const boards = doc.nodes[rootId]!.children;
	if (input.id && !boards.includes(input.id)) throw new Error(`Board not found: ${input.id}`);
	const old = input.id ?? boards.find((id) => displayName(doc.nodes[id]!) === input.name);
	let next: PaperDocument;
	let id: string;
	let warnings: string[] = [];
	if (input.interactive) {
		const made = writeHtml(doc, {
			targetNodeId: rootId,
			mode: 'insert-children',
			html: `<x-embed style="width:${input.width}px;height:${input.height}px">.</x-embed>`
		});
		id = (made.data.createdNodes as Array<{ id: string }>)[0]!.id;
		const tx = new Transaction(made.doc);
		renameLayer(tx, id, input.name);
		tx.updateNode(id, (node) => {
			node.html = wholePage(input.html);
		});
		next = tx.commit().doc;
	} else {
		const made = importPrototype(doc, input.html, { name: input.name, width: input.width, height: input.height });
		id = made.artboardId;
		next = made.doc;
		warnings = made.warnings;
	}
	if (!old) return { doc: next, id, created: true, warnings };
	const { left, top } = doc.nodes[old]!.styles;
	const tx = new Transaction(next);
	deleteLayers(tx, [old]);
	tx.updateNode(id, (node) => {
		if (left !== undefined) node.styles.left = left;
		if (top !== undefined) node.styles.top = top;
	});
	next = withNodeId(tx.commit().doc, id, old);
	const root = next.nodes[rootId]!;
	const children = root.children.filter((child) => child !== old);
	children.splice(boards.indexOf(old), 0, old);
	return { doc: { ...next, nodes: { ...next.nodes, [rootId]: { ...root, children } } }, id: old, created: false, warnings };
}

/** Riporta una tavola di un'altra versione: con lo stesso nome riscrive quella attuale, altrimenti si aggiunge. */
export function restoreBoard(doc: PaperDocument, source: PaperDocument, sourceId: string): { doc: PaperDocument; id: string } {
	const board = source.nodes[sourceId];
	if (!board || !source.nodes[pageRootId(source)]!.children.includes(sourceId)) throw new Error(`Board not found: ${sourceId}`);
	const name = displayName(board);
	const made = putBoard(doc, { name, html: '<p>.</p>', width: pxValue(board.styles.width) ?? FALLBACK.width, height: pxValue(board.styles.height) ?? FALLBACK.height });
	const tx = new Transaction(made.doc);
	const target = tx.getNode(made.id)!;
	deleteLayers(tx, target.children);
	const copy = (id: string, parentId: string): string => {
		const node = source.nodes[id]!;
		const next = tx.nextNodeId();
		tx.putNode({ ...node, id: next, parentId, children: [] });
		const children = node.children.map((child) => copy(child, next));
		tx.updateNode(next, (draft) => {
			draft.children = children;
		});
		return next;
	};
	const children = board.children.map((child) => copy(child, made.id));
	const { left, top } = target.styles;
	tx.putNode({ ...board, id: made.id, parentId: target.parentId, children, styles: { ...board.styles, left: left!, top: top! } });
	return { doc: tx.commit().doc, id: made.id };
}

export function removeBoards(doc: PaperDocument, ids: readonly string[]): PaperDocument {
	const boards = doc.nodes[pageRootId(doc)]!.children;
	for (const id of ids) if (!boards.includes(id)) throw new Error(`Board not found: ${id}`);
	const tx = new Transaction(doc);
	deleteLayers(tx, ids);
	return tx.commit().doc;
}

/** Contenuto di una tavola senza id ne' posizione: due tavole uguali danno lo stesso testo. */
export function boardContent(doc: PaperDocument, id: string): string {
	const visit = (nodeId: string, top: boolean): unknown => {
		const node = doc.nodes[nodeId];
		if (!node) return null;
		const { id: _id, parentId: _parent, children, styles, ...rest } = node;
		const { left, top: y, ...own } = styles;
		return [Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)), Object.entries(top ? own : { ...own, left, top: y }).sort(([a], [b]) => (a < b ? -1 : 1)), children.map((child) => visit(child, false))];
	};
	return JSON.stringify(visit(id, true));
}

/** Vero se il livello, o un suo discendente, e' un prototipo interattivo (Embed). */
export function containsEmbed(doc: PaperDocument, nodeId: string): boolean {
	const node = doc.nodes[nodeId];
	if (!node) return false;
	if (node.component === 'Embed') return true;
	return node.children.some((child) => containsEmbed(doc, child));
}

/** La tavola (o il livello di primo piano) dentro cui un nodo viene disegnato. */
export function topLevelOf(doc: PaperDocument, nodeId: string): NodeRecord {
	const reader = readerOf(doc);
	const board = artboardOf(reader, nodeId);
	if (board) return board;
	let node = doc.nodes[nodeId]!;
	while (node.parentId) {
		const parent = doc.nodes[node.parentId];
		if (!parent || parent.component === 'PageRoot') break;
		node = parent;
	}
	return node;
}

export interface FrameBox {
	id: string;
	name: string;
	component: NodeRecord['component'];
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Misure ripiego per i livelli con dimensione dal contenuto: la tela non misura il layout. */
const FALLBACK = { width: 400, height: 300 };

/** I livelli di primo piano di una pagina con posizione e misura sulla tela. */
export function pageFrames(doc: PaperDocument, pageId = firstPageId(doc)): FrameBox[] {
	const root = doc.nodes[pageRootId(doc, pageId)]!;
	return root.children
		.map((id) => doc.nodes[id])
		.filter((n): n is NodeRecord => !!n && n.isVisible)
		.map((n) => ({
			id: n.id,
			name: displayName(n),
			component: n.component,
			x: pxValue(n.styles.left) ?? 0,
			y: pxValue(n.styles.top) ?? 0,
			width: pxValue(n.styles.width) ?? FALLBACK.width,
			height: pxValue(n.styles.height) ?? FALLBACK.height
		}));
}

/** Attributo HTML sicuro per un valore che va dentro virgolette doppie. */
function escapeAttr(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Un Embed figlio viene disegnato dal nucleo come iframe verso `/__op/embed/`,
 * rotta che esiste solo nel server di OpenPaper: in Studio nessuno la serve e
 * il riquadro resterebbe vuoto. Al suo posto si mette il suo HTML in un iframe
 * `srcdoc` con la stessa sandbox (`allow-scripts`, senza `allow-same-origin`),
 * cosi' la tela e lo snapshot mostrano il prototipo anche dentro una tavola o
 * un wrapper.
 */
function inlineNestedEmbeds(html: string, doc: PaperDocument): string {
	const frame = /<iframe src="\/__op\/embed\/([^/"]+)\/([^"?]+)\?v=[^"]*"([^>]*)><\/iframe>/g;
	return html.replace(frame, (match, _fileId: string, encodedId: string, attrs: string) => {
		let nodeId: string;
		try {
			nodeId = decodeURIComponent(encodedId);
		} catch {
			return match;
		}
		const node = doc.nodes[nodeId];
		if (!node || node.component !== 'Embed' || node.html === undefined) return match;
		return `<iframe srcdoc="${escapeAttr(node.html)}"${attrs}></iframe>`;
	});
}

/**
 * Documento HTML autonomo di un livello di primo piano, con il livello in
 * (0,0) e il corpo grande quanto lui: per l'iframe della tela e per lo
 * snapshot dell'anteprima, che cattura `document.body`.
 */
export function frameDocumentHtml(doc: PaperDocument, nodeId: string): string {
	const top = topLevelOf(doc, nodeId);
	const reader = readerOf(doc);
	const width = pxValue(top.styles.width) ?? FALLBACK.width;
	const height = pxValue(top.styles.height) ?? FALLBACK.height;
	const pageId = Object.values(doc.pages).find((p) => p.rootId === top.parentId)?.id;
	const rendered = renderDocumentHtml(reader, STUDIO_RENDER, {
		rootIds: [top.id],
		offsetX: pxValue(top.styles.left) ?? 0,
		offsetY: pxValue(top.styles.top) ?? 0,
		background: (pageId && doc.pages[pageId]?.canvasColor) || DEFAULT_CANVAS_COLOR,
		fontCss: [],
		extraCss: `html,body{width:${width}px;height:${height}px}`
	});
	const page = inlineNestedEmbeds(rendered, doc);
	// L'harness dell'anteprima legge questa misura: cattura la tavola e misura i livelli.
	return page.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta name="studio-design-frame" content="${width} ${height}">`);
}

/**
 * Documento da mostrare per un livello di primo piano: la tavola disegnata dal
 * nucleo, oppure, per un prototipo interattivo (Embed), il suo HTML intero.
 * Il nucleo disegnerebbe l'Embed come iframe verso il server di OpenPaper,
 * che in Studio non c'e'.
 */
export function frameSource(doc: PaperDocument, frameId: string, meta?: BoardMeta, values?: OptionValues, navigation = false): string {
	const node = doc.nodes[frameId];
	if (node?.component !== 'Embed') return frameDocumentHtml(doc, frameId);
	// Misura della tavola per lo snapshot, tasti fra tavole e opzioni prima di
	// ogni script della pagina, sulla stessa riga: gli errori tengono le righe
	// dell'agente. L'HTML salvato nell'archivio resta il suo.
	const size = `<meta name="studio-design-frame" content="${pxValue(node.styles.width) ?? FALLBACK.width} ${pxValue(node.styles.height) ?? FALLBACK.height}">`;
	const html = node.html ?? '';
	// Zoom e spostamento solo sulla tela di Studio: sul telefono e nelle prove non c'e' chi li riceve.
	const head = size + keysScript() + (navigation ? navigationScript() : '') + (meta?.options?.length ? optionsScript(meta.options, values) : '') + (hasPartMarkers(html) ? partsScript() : '');
	const cut = headStart(html);
	return html.slice(0, cut) + head + html.slice(cut);
}
