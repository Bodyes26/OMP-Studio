// Unico punto d'ingresso di Studio nel nucleo di OpenPaper.
//
// `vendor/openpaper-core/` e' una copia non modificata (vedi UPSTREAM.md e
// scripts/openpaper-sync.mjs): gli adattamenti di Studio stanno in questa
// cartella e importano il nucleo solo da qui, cosi' un aggiornamento che
// cambia un nome si corregge in un posto.
export {
	appendToSvg,
	basicInfo,
	createArtboard,
	createDocument,
	createToken,
	deleteLayers,
	updateToken,
	displayName,
	firstPageId,
	insertHtml,
	isArtboard,
	loadDocument,
	nodesToHtml,
	normalizeDocument,
	OpError,
	renameLayer,
	pageIdOfNode,
	pageRootOfNode,
	parseStyledFragment,
	placer,
	positionOf,
	pxValue,
	readerOf,
	renderDocumentHtml,
	SCHEMA_VERSION,
	countersFor,
	tokensContentHash,
	Transaction,
	treeSummary,
	artboardOf
} from '../../../vendor/openpaper-core/src/index.ts';

export type {
	CommentThread,
	CommentUser,
	DocReader,
	KeyframesRecord,
	LayoutMap,
	NodeRecord,
	PageListItem,
	PageRecord,
	PaperDocument,
	RenderContext,
	TokenRecord
} from '../../../vendor/openpaper-core/src/index.ts';
