// Scritture di piu' agenti sullo stesso design (SD-021, SD-035): nessun lavoro
// si perde in silenzio.
//
// Regola unica: sostituire o togliere un contenuto non vuoto scritto da
// un'altra sessione richiede di averlo visto com'e' adesso, se e' stato scritto
// da quando e' cominciata la richiesta dell'utente in corso (senza un turno,
// sempre). Lo stesso se la sessione ne aveva visto una forma precedente. Il
// lavoro di richieste precedenti si riscrive liberamente, il proprio sempre.
//
// Le risorse sono la tavola senza il contenuto delle parti, con opzioni, note,
// gruppo ed eccezione di stile (`id`), ogni parte (`id#parte`) e il CSS e JS
// comuni. Chi le ha scritte per ultimo sta in un indice accanto a working.json,
// aggiornato sotto il lock del salvataggio; il controllo confronta prima e dopo,
// quindi vale per qualunque strumento.
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { displayName, type PaperDocument } from "../../src/lib/design/core.ts";
import { boardContent, pageRootId } from "../../src/lib/design/document.ts";
import { BOARDS_FILE, parseBoards } from "../../src/lib/design/boards.ts";
import { partContents, withoutParts } from "../../src/lib/design/parts.ts";
import { parseShared, SHARED_FILE, type SharedData } from "../../src/lib/design/shared.ts";
import { currentTurn, type TurnSession } from "./turn.ts";
import { readText, StoreError, writeAtomic, type Change, type DesignState, type DesignStore, type LockedArchive } from "./store.ts";

export interface GuardContext {
	agent?: { kind?: string };
	sessionManager?: TurnSession;
}

interface Author {
	/** Null: non si sa (salvataggio di un'altra macchina o interrotto). */
	session: string | null;
	turn?: string;
	/** Millisecondi dall'epoca. */
	at: number;
	/** Impronta di cio' che ha lasciato; `GONE` se l'ha tolto. */
	hash: string;
	what?: string;
	sub?: boolean;
}

interface Authors {
	/** Salvataggio a cui l'indice corrisponde. */
	head: string | null;
	entries: Record<string, Author>;
}

type Resources = Map<string, string>;

const sha = (text: string) => createHash("sha1").update(text).digest("hex");
const GONE = "";
const SHARED_KEYS = ["css", "js"] as const;

/** Impronte viste o scritte da ogni sessione. */
const seen = new Map<string, string>();
const keyOf = (ctx: GuardContext | undefined, store: DesignStore, id: string, resource: string) => [ctx?.sessionManager?.getSessionId?.() ?? "", store.studioDir, id, resource].join("\n");

export function boardHtml(doc: PaperDocument, boardId: string): string {
	const node = doc.nodes[boardId];
	return node?.component === "Embed" ? (node.html ?? "") : "";
}

const boardIds = (doc: PaperDocument): readonly string[] => doc.nodes[pageRootId(doc)]?.children ?? [];

interface Board {
	doc: PaperDocument;
	meta: ReturnType<typeof parseBoards>;
	own: SharedData["boards"];
}

const boardsOf = ({ doc, studio }: DesignState): Board => ({ doc, meta: parseBoards(studio.get(BOARDS_FILE)), own: parseShared(studio.get(SHARED_FILE)).boards });

function addBoard(out: Resources, { doc, meta, own }: Board, id: string): void {
	const node = doc.nodes[id];
	if (!node) return;
	const html = boardHtml(doc, id);
	const skeleton = node.component === "Embed" ? { ...doc, nodes: { ...doc.nodes, [id]: { ...node, html: withoutParts(html) } } } : doc;
	out.set(id, sha(JSON.stringify([boardContent(skeleton, id), meta[id] ?? null, own?.[id] === undefined ? "design" : own[id]])));
	for (const [part, content] of partContents(html)) if (content.trim()) out.set(`${id}#${part}`, sha(content));
}

function addShared(out: Resources, { studio }: DesignState): void {
	const shared = parseShared(studio.get(SHARED_FILE));
	for (const key of SHARED_KEYS) if (shared[key]) out.set(`shared.${key}`, sha(shared[key]));
}

/** La sessione ha ricevuto il contenuto di queste tavole (o lo ha fornito lei). */
export function markSeen(ctx: GuardContext | undefined, store: DesignStore, id: string, state: DesignState, boards: readonly string[]): void {
	const view = boardsOf(state);
	for (const board of boards) {
		const found: Resources = new Map();
		addBoard(found, view, board);
		// Anche le parti vuote: se si riempiono, chi le aveva viste vuote lo deve sapere.
		for (const part of partContents(boardHtml(state.doc, board)).keys()) if (!found.has(`${board}#${part}`)) found.set(`${board}#${part}`, GONE);
		for (const [resource, hash] of found) seen.set(keyOf(ctx, store, id, resource), hash);
	}
}

/** La sessione ha ricevuto una parte sola: le altre non le conosce. */
export function markPartSeen(ctx: GuardContext | undefined, store: DesignStore, id: string, state: DesignState, board: string, part: string): void {
	const content = partContents(boardHtml(state.doc, board)).get(part) ?? "";
	seen.set(keyOf(ctx, store, id, `${board}#${part}`), content.trim() ? sha(content) : GONE);
}

export function markSharedSeen(ctx: GuardContext | undefined, store: DesignStore, id: string, state: DesignState): void {
	const found: Resources = new Map();
	addShared(found, state);
	for (const key of SHARED_KEYS) seen.set(keyOf(ctx, store, id, `shared.${key}`), found.get(`shared.${key}`) ?? GONE);
}

const indexFile = (store: DesignStore, id: string) => join(store.studioDir, "authors", `${id}.json`);

/**
 * L'indice portato sull'ultimo salvataggio. Se non gli corrisponde (primo uso,
 * altra macchina, processo interrotto, decisione dell'utente) cio' che non
 * torna e' di autore ignoto, datato come l'ultimo salvataggio di lavoro.
 */
function authorsOf(store: DesignStore, id: string, current: DesignState | null, archive: LockedArchive): Authors {
	let index: Authors = { head: null, entries: {} };
	try {
		const raw = JSON.parse(readText(indexFile(store, id)) ?? "null") as Authors | null;
		if (raw?.entries) index = raw;
	} catch {
		// Illeggibile: si ricostruisce come se mancasse.
	}
	if (!current) return { head: null, entries: {} };
	if (index.head === archive.head) return index;
	const last = archive.history(20).find((save) => !save.event);
	// La storia ha secondi interi: nel dubbio l'ultimo istante di quel secondo.
	const unknown = { session: null, turn: last?.turn ?? undefined, at: last ? Date.parse(last.date) + 999 : 0 };
	const found: Resources = new Map();
	const view = boardsOf(current);
	for (const board of boardIds(current.doc)) addBoard(found, view, board);
	addShared(found, current);
	for (const [resource, hash] of found) if (index.entries[resource]?.hash !== hash) index.entries[resource] = { ...unknown, hash };
	for (const [resource, entry] of Object.entries(index.entries)) if (!found.has(resource) && entry.hash !== GONE) index.entries[resource] = { ...unknown, hash: GONE };
	return index;
}

/** Vero se il livello e i suoi discendenti sono gli stessi oggetti: non serve l'impronta. */
function untouched(before: PaperDocument, after: PaperDocument, id: string): boolean {
	const node = before.nodes[id];
	return !!node && after.nodes[id] === node && node.children.every((child) => untouched(before, after, child));
}

/** Prima e dopo delle sole risorse che il salvataggio puo' aver cambiato. */
function difference(current: DesignState | null, next: DesignState): { before: Resources; after: Resources; boards: string[] } {
	const before: Resources = new Map();
	const after: Resources = new Map();
	const old = current && boardsOf(current);
	const now = boardsOf(next);
	const boards: string[] = [];
	for (const id of new Set([...(current ? boardIds(current.doc) : []), ...boardIds(next.doc)])) {
		if (old && untouched(old.doc, now.doc, id) && JSON.stringify([old.meta[id], old.own?.[id]]) === JSON.stringify([now.meta[id], now.own?.[id]])) continue;
		boards.push(id);
		if (old) addBoard(before, old, id);
		addBoard(after, now, id);
	}
	if (current) addShared(before, current);
	addShared(after, next);
	for (const [resource, hash] of before) {
		if (after.get(resource) !== hash) continue;
		before.delete(resource);
		after.delete(resource);
	}
	return { before, after, boards };
}

const who = (author: Author) =>
	author.session === null ? "someone else" : `${author.sub ? "a subagent" : "another agent"} (session ${author.session.slice(0, 8) || "unknown"}${author.what ? `, “${author.what}”` : ""})`;

/**
 * `store.update` con il controllo degli autori: ogni strumento che salva passa
 * di qui.
 */
export function guardedUpdate<T>(ctx: GuardContext | undefined, store: DesignStore, id: string, change: (current: DesignState | null, archive: LockedArchive) => Change<T>) {
	return store.update(id, (current, archive) => {
		const made = change(current, archive);
		const index = authorsOf(store, id, current, archive);
		const { before, after, boards } = difference(current, made.state);
		// Anche cio' che un altro ha tolto si rimette solo sapendolo.
		const touched = new Set([...before.keys(), ...[...after.keys()].filter((resource) => index.entries[resource]?.hash === GONE)]);
		const me = ctx?.sessionManager?.getSessionId?.() ?? "";
		const { turn, since } = currentTurn(ctx?.sessionManager);
		const recent = (author: Author) => !turn || author.turn === turn || (since !== undefined && author.at >= since);

		const pass = process.env.OMP_DESIGN_CLAIM?.trim();
		const claims = store.claims(id);
		const delegated = new Set<string>();
		const nameOf = (board: string) => displayName((current?.doc.nodes[board] ?? made.state.doc.nodes[board])!);
		for (const board of boards) {
			const claim = claims.find((c) => c.boardId === board);
			if (!claim || ![...before.keys(), ...after.keys()].some((r) => r === board || r.startsWith(`${board}#`))) continue;
			if (claim.token !== pass) throw new StoreError(`Another agent is working on the board "${nameOf(board)}" right now. Work on other boards and come back to it later.`);
			// Affidata a questa sessione, e chiusa agli altri: non c'e' con chi scontrarsi.
			delegated.add(board);
		}

		const others = [...touched].flatMap((resource) => {
			const author = index.entries[resource];
			const [board, part] = resource.split("#") as [string, string?];
			return !author || author.session === me || delegated.has(board) ? [] : [{ resource, board, part, author, hash: before.get(resource) ?? GONE }];
		});

		// Svuotare la parte che un altro ha completato in questa richiesta (di
		// solito ripubblicando il proprio scheletro) non passa nemmeno da vista.
		const lost = others.filter((o) => o.part && turn && recent(o.author) && !after.has(o.resource) && made.state.doc.nodes[o.board]);
		if (lost.length) {
			throw new StoreError(`Rewriting "${nameOf(lost[0]!.board)}" would wipe the parts ${lost.map((o) => o.part).join(", ")}, which other agents completed during this request. Change single parts with write_part, or keep those parts filled between their markers.`);
		}

		for (const { resource, board, part, author, hash } of others) {
			const known = seen.get(keyOf(ctx, store, id, resource));
			if (known === hash || (known === undefined && !recent(author))) continue;
			const stale = known !== undefined;
			const during = `during this request by ${who(author)}`;
			if (resource.startsWith("shared.")) {
				throw new StoreError(`The shared styles were changed ${stale ? "after you last looked at them" : during}. Read them with get_basic_info, then repeat the change on the new ones.`);
			}
			if (part) {
				const problem = stale ? `changed after you last looked at it` : `was already written ${during}`;
				throw new StoreError(`Part "${part}" of "${nameOf(board)}" ${problem}. Look at the board (get_screenshot or get_tree_summary), then write the part again if it still needs it.`);
			}
			const problem = stale ? `Another chat changed the board "${nameOf(board)}" after you last looked at it.` : `The board "${nameOf(board)}" was written ${during} and you have not looked at it.`;
			throw new StoreError(`${problem} Look at it (get_screenshot or get_tree_summary), then repeat the change on the new content.`);
		}

		return {
			...made,
			committed: (head: string) => {
				const written = { session: me, turn, at: Date.now(), what: made.origin.summary, sub: ctx?.agent?.kind === "sub" || undefined };
				for (const resource of new Set([...before.keys(), ...after.keys()])) {
					const hash = after.get(resource) ?? GONE;
					index.entries[resource] = { ...written, hash };
					seen.set(keyOf(ctx, store, id, resource), hash);
				}
				index.head = head;
				try {
					mkdirSync(join(store.studioDir, "authors"), { recursive: true });
					writeAtomic(indexFile(store, id), JSON.stringify(index));
				} catch {
					// Senza indice l'autore risulta ignoto: si chiede di guardare.
				}
			}
		};
	});
}
