// Formato cartella dei design, portato da OpenPaper
// (packages/server/src/vcs/folder.ts, MIT, commit in vendor/openpaper-core/UPSTREAM.md).
//
//   openpaper.json   il file: id, nome, pagine in ordine
//   pages/<id>.json  i livelli di una pagina, genitori prima dei figli, una proprieta' per riga
//   tokens.json      token e @keyframes (assente se non ce ne sono)
//   comments.json    commenti (assente se non ce ne sono)
//   README.md        cosa e' la cartella, per chi sfoglia il repository
//   .gitattributes   JSON sempre LF
//
// Qui c'e' solo la parte pura (testo <-> documento), senza `node:` e quindi
// usabile anche dalla tela nel browser. Scrittura su disco, Git e media stanno
// in extensions/studio-design.ts. Differenze dall'originale: niente cartella
// `assets/` (Studio non ha ancora un archivio media), README che nomina Studio.
// Il formato dei file resta identico: una cartella scritta da Studio si apre in
// OpenPaper e viceversa.
import {
	countersFor,
	loadDocument,
	SCHEMA_VERSION,
	type CommentThread,
	type CommentUser,
	type KeyframesRecord,
	type NodeRecord,
	type PageListItem,
	type PageRecord,
	type PaperDocument,
	type TokenRecord
} from './core.ts';

export const MANIFEST = 'openpaper.json';
const FORMAT = 'openpaper-design';
const FORMAT_VERSION = 1;
export const TOKENS = 'tokens.json';
export const COMMENTS = 'comments.json';
export const README = 'README.md';
export const GITATTRIBUTES = '.gitattributes';
export const PAGES_DIR = 'pages';

/** Righe del README sotto questo segno sono di Studio; tolto il segno, il file e' dell'utente. */
export const README_MARKER = '<!-- Written by OMP Studio. Remove this line to keep your own text here. -->';

export const ATTRIBUTES = `# Written by OMP Studio: design files stay LF on every computer.
*.json text eol=lf
`;

type ManifestPage = ({ type: 'page'; unlisted?: true } & PageRecord) | { type: 'divider'; id: string };

interface Manifest {
	format: typeof FORMAT;
	formatVersion: number;
	schemaVersion: number;
	id: string;
	name: string;
	createdAt: string;
	pages: ManifestPage[];
	unplacedNodes?: NodeRecord[];
}

interface PageFile {
	page: string;
	nodes: NodeRecord[];
}

const NODE_KEYS = [
	'id',
	'component',
	'label',
	'labelIsModified',
	'parentId',
	'isVisible',
	'isLocked',
	'textValue',
	'textRuns',
	'src',
	'svg',
	'html',
	'attrs',
	'props',
	'imageGeneration',
	'styles',
	'children'
];

/** Stesse chiavi nello stesso ordine: il diff di un livello mostra solo cio' che e' cambiato. */
function orderedNode(node: NodeRecord): NodeRecord {
	const out: Record<string, unknown> = {};
	const record = node as unknown as Record<string, unknown>;
	for (const key of NODE_KEYS) if (record[key] !== undefined) out[key] = record[key];
	for (const [key, value] of Object.entries(record)) if (!(key in out) && value !== undefined) out[key] = value;
	return out as unknown as NodeRecord;
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/**
 * SHA-1 esadecimale di una stringa UTF-8. L'originale usa `node:crypto`; qui
 * serve sincrono anche nel browser, e solo per i nomi di pagina non sicuri.
 */
function sha1Hex(text: string): string {
	const bytes = new TextEncoder().encode(text);
	const length = bytes.length;
	const words = new Uint32Array((((length + 8) >> 6) + 1) * 16);
	for (let i = 0; i < length; i++) words[i >> 2] |= bytes[i]! << (24 - (i % 4) * 8);
	words[length >> 2] |= 0x80 << (24 - (length % 4) * 8);
	words[words.length - 1] = length * 8;
	let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
	const w = new Uint32Array(80);
	const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
	for (let block = 0; block < words.length; block += 16) {
		for (let t = 0; t < 16; t++) w[t] = words[block + t]!;
		for (let t = 16; t < 80; t++) w[t] = rotl(w[t - 3]! ^ w[t - 8]! ^ w[t - 14]! ^ w[t - 16]!, 1);
		let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
		for (let t = 0; t < 80; t++) {
			const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
			const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
			const temp = (rotl(a, 5) + f + e + k + w[t]!) >>> 0;
			e = d;
			d = c;
			c = rotl(b, 30) >>> 0;
			b = a;
			a = temp;
		}
		h0 = (h0 + a) >>> 0;
		h1 = (h1 + b) >>> 0;
		h2 = (h2 + c) >>> 0;
		h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0;
	}
	return [h0, h1, h2, h3, h4].map((h) => h.toString(16).padStart(8, '0')).join('');
}

/** `pages/<id>.json`, o un nome derivato dall'hash per id non sicuri come nomi di file. */
export function pageFile(pageId: string): string {
	const safe = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(pageId) && !WINDOWS_DEVICE.test(pageId);
	return `${PAGES_DIR}/${safe ? pageId : `page-${sha1Hex(pageId).slice(0, 12)}`}.json`;
}

function nodesByPage(doc: PaperDocument): { pages: Map<string, NodeRecord[]>; unplaced: NodeRecord[] } {
	const seen = new Set<string>();
	const pages = new Map<string, NodeRecord[]>();
	for (const page of Object.values(doc.pages)) {
		const list: NodeRecord[] = [];
		const visit = (id: string) => {
			const node = doc.nodes[id];
			if (!node || seen.has(id)) return;
			seen.add(id);
			list.push(orderedNode(node));
			for (const child of node.children) visit(child);
		};
		visit(page.rootId);
		pages.set(page.id, list);
	}
	const unplaced = Object.values(doc.nodes)
		.filter((n) => !seen.has(n.id))
		.map(orderedNode);
	return { pages, unplaced };
}

/** I file di testo della cartella per un documento (README e .gitattributes a parte), per percorso. */
export function designFiles(doc: PaperDocument, id = doc.id): Map<string, string> {
	const files = new Map<string, string>();
	const { pages, unplaced } = nodesByPage(doc);
	const listed = new Set(doc.pageList.map((p) => p.id));
	const manifestPages: ManifestPage[] = [];
	for (const item of doc.pageList) {
		if (item.type === 'divider') manifestPages.push({ type: 'divider', id: item.id });
		else if (doc.pages[item.id]) manifestPages.push({ type: 'page', ...doc.pages[item.id]! });
	}
	for (const page of Object.values(doc.pages)) if (!listed.has(page.id)) manifestPages.push({ type: 'page', ...page, unlisted: true });
	const manifest: Manifest = {
		format: FORMAT,
		formatVersion: FORMAT_VERSION,
		schemaVersion: doc.schemaVersion,
		id,
		name: doc.name,
		createdAt: doc.createdAt,
		pages: manifestPages,
		...(unplaced.length ? { unplacedNodes: unplaced } : {})
	};
	files.set(MANIFEST, json(manifest));
	for (const [pageId, nodes] of pages) files.set(pageFile(pageId), json({ page: pageId, nodes } satisfies PageFile));
	const keyframes = doc.keyframes ?? [];
	if (doc.tokens.length || keyframes.length) files.set(TOKENS, json({ tokens: doc.tokens, keyframes }));
	const threads = Object.values(doc.comments).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
	const users = doc.users ?? {};
	if (threads.length || Object.keys(users).length) files.set(COMMENTS, json({ threads, users }));
	return files;
}

export function readmeFor(doc: PaperDocument): string {
	const pages = doc.pageList.filter((p) => p.type === 'page' && doc.pages[p.id]).map((p) => doc.pages[p.id]!.name);
	return [
		`# ${doc.name}`,
		'',
		`A Studio Design prototype${pages.length ? ` with ${pages.length === 1 ? 'one page' : `${pages.length} pages`}: ${pages.join(', ')}` : ''}.`,
		'',
		`The folder uses [OpenPaper](https://github.com/arshit09/OpenPaper)'s design format: each page's layers are in`,
		`\`${PAGES_DIR}/\` and \`${MANIFEST}\` lists the pages in order. Its Git history holds every version.`,
		'',
		README_MARKER,
		''
	].join('\n');
}

/** Ricostruisce un documento dai file della cartella (`read` restituisce il testo, o undefined se manca). */
export function parseDesign(read: (path: string) => string | undefined, opts: { updatedAt?: string } = {}): PaperDocument {
	const raw = read(MANIFEST);
	if (raw === undefined) throw new Error(`No ${MANIFEST} here: this isn't a design folder.`);
	let manifest: Manifest;
	try {
		manifest = JSON.parse(raw) as Manifest;
	} catch {
		throw new Error(`${MANIFEST} isn't valid JSON.`);
	}
	if (manifest?.format !== FORMAT) throw new Error(`${MANIFEST} isn't an OpenPaper design.`);
	if (manifest.formatVersion > FORMAT_VERSION) throw new Error('This design was saved by a newer format version.');
	const nodes: Record<string, NodeRecord> = {};
	const pages: Record<string, PageRecord> = {};
	const pageList: PageListItem[] = [];
	for (const entry of manifest.pages ?? []) {
		if (entry.type === 'divider') {
			pageList.push({ type: 'divider', id: entry.id });
			continue;
		}
		const { type: _type, unlisted, ...page } = entry;
		pages[page.id] = page;
		if (!unlisted) pageList.push({ type: 'page', id: page.id });
		const text = read(pageFile(page.id));
		if (text === undefined) continue;
		const file = JSON.parse(text) as PageFile;
		for (const node of file.nodes ?? []) nodes[node.id] = node;
	}
	for (const node of manifest.unplacedNodes ?? []) nodes[node.id] = node;
	const tokensText = read(TOKENS);
	const tokens = tokensText ? (JSON.parse(tokensText) as { tokens?: TokenRecord[]; keyframes?: KeyframesRecord[] }) : {};
	const commentsText = read(COMMENTS);
	const comments = commentsText ? (JSON.parse(commentsText) as { threads?: CommentThread[]; users?: Record<string, CommentUser> }) : {};
	return loadDocument({
		schemaVersion: (manifest.schemaVersion ?? SCHEMA_VERSION) as typeof SCHEMA_VERSION,
		id: manifest.id,
		name: manifest.name,
		createdAt: manifest.createdAt,
		updatedAt: opts.updatedAt ?? new Date().toISOString(),
		pageList,
		pages,
		nodes,
		tokens: tokens.tokens ?? [],
		keyframes: tokens.keyframes ?? [],
		comments: Object.fromEntries((comments.threads ?? []).map((t) => [t.id, t])),
		users: comments.users ?? {},
		counters: countersFor(nodes, pages)
	} satisfies PaperDocument);
}

/** Se un percorso della cartella ('/') e' uno da cui si legge il design (non README, non file temporanei). */
export function isDesignPath(path: string): boolean {
	const name = path.slice(path.lastIndexOf('/') + 1);
	if (name.startsWith('.')) return false;
	return path === MANIFEST || path === TOKENS || path === COMMENTS || path === PAGES_DIR || path.startsWith(`${PAGES_DIR}/`);
}

/** Dati di Studio accanto al design (tavole, specifica): OpenPaper li ignora, Studio li conserva. */
export function isStudioPath(path: string): boolean {
	return /^studio\/[a-z][a-z-]*\.json$/.test(path);
}

/** Cosa e' un percorso cambiato, nei termini del design (per i messaggi di versione). */
export function changeLabel(path: string, doc: PaperDocument | undefined): string {
	if (path === MANIFEST) return 'Page list and file name';
	if (path === TOKENS) return 'Tokens and animations';
	if (path === COMMENTS) return 'Comments';
	if (path === README) return 'Readme';
	if (path === GITATTRIBUTES) return 'Git settings';
	if (isStudioPath(path)) return 'Board details';
	if (path.startsWith(`${PAGES_DIR}/`)) {
		const page = doc && Object.values(doc.pages).find((p) => pageFile(p.id) === path);
		return page ? `Page “${page.name}”` : 'A page';
	}
	return path;
}
