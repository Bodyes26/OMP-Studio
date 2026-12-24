// Operazioni di Studio Design su un PaperDocument, sopra il nucleo di OpenPaper.
//
// Le stesse funzioni servono alla tela (browser), agli strumenti dell'agente
// (extensions/studio-design.ts) e ai test: nessuna dipendenza da Node o dal DOM.
import {
	appendToSvg,
	artboardOf,
	createArtboard,
	createDocument,
	displayName,
	firstPageId,
	insertHtml,
	pageRootOfNode,
	parseStyledFragment,
	placer,
	positionOf,
	pxValue,
	readerOf,
	renderDocumentHtml,
	Transaction,
	type NodeRecord,
	type PaperDocument,
	type RenderContext
} from './core.ts';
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
	const after = tx.commit().doc;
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
export function frameSource(doc: PaperDocument, frameId: string): string {
	const node = doc.nodes[frameId];
	return node?.component === 'Embed' ? (node.html ?? '') : frameDocumentHtml(doc, frameId);
}
