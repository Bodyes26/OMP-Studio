import type {
  CommentThread,
  CommentUser,
  DocCounters,
  KeyframesRecord,
  NodeRecord,
  PageListItem,
  PageRecord,
  PaperDocument,
  TokenRecord,
} from './types.ts';
import { formatNodeId, formatPageId } from './ids.ts';
import { cloneRuns } from './text-runs.ts';
import { applyPatch, KEYED_PARTS, WHOLE_PARTS, type KeyedChange, type KeyedPart, type KeyedRecords, type Patch, type WholePart, type WholeValues } from './patch.ts';

/** Read access shared by documents and in-flight transactions. */
export interface DocReader {
  getNode(id: string): NodeRecord | undefined;
  getPage(id: string): PageRecord | undefined;
  getPageList(): PageListItem[];
  getTokens(): TokenRecord[];
  getKeyframes(): KeyframesRecord[];
  getThread(id: string): CommentThread | undefined;
  allNodes(): Iterable<NodeRecord>;
  readonly fileId: string;
  readonly fileName: string;
}

export function readerOf(doc: PaperDocument): DocReader {
  return {
    getNode: (id) => doc.nodes[id],
    getPage: (id) => doc.pages[id],
    getPageList: () => doc.pageList,
    getTokens: () => doc.tokens,
    getKeyframes: () => doc.keyframes,
    getThread: (id) => doc.comments[id],
    allNodes: () => Object.values(doc.nodes),
    fileId: doc.id,
    fileName: doc.name,
  };
}

function cloneNode(n: NodeRecord): NodeRecord {
  return {
    ...n,
    children: [...n.children],
    styles: { ...n.styles },
    ...(n.attrs ? { attrs: { ...n.attrs } } : {}),
    ...(n.textRuns ? { textRuns: cloneRuns(n.textRuns) } : {}),
    ...(n.imageGeneration ? { imageGeneration: { ...n.imageGeneration } } : {}),
  };
}

type Touched = { [K in KeyedPart]: Map<string, KeyedRecords[K] | null> };

/** Same content, whatever the key order (a design folder stores keys in its own order). */
function sameRecord(a: object | undefined, b: object): boolean {
  if (a === b) return true;
  if (!a) return false;
  const keys = (o: object) => Object.keys(o).filter((k) => (o as Record<string, unknown>)[k] !== undefined);
  const ka = keys(a);
  const kb = keys(b);
  return ka.length === kb.length && ka.every((k) => JSON.stringify((a as Record<string, unknown>)[k]) === JSON.stringify((b as Record<string, unknown>)[k]));
}

/**
 * Copy-on-write transaction over a document. Mutate through the helpers, then `commit()` to get the new document
 * plus forward/inverse patches.
 *
 * Records read from a transaction are shared with the base document: change a node through `updateNode`, never
 * in place, and read it again after a write.
 */
export class Transaction implements DocReader {
  private readonly touched: Touched = { nodes: new Map(), pages: new Map(), comments: new Map() };
  private readonly whole: Partial<WholeValues> = {};
  private nameValue: string | undefined;
  private readonly counters: DocCounters;

  constructor(private readonly base: PaperDocument) {
    this.counters = { ...base.counters };
  }

  get fileId() {
    return this.base.id;
  }
  get fileName() {
    return this.nameValue ?? this.base.name;
  }

  private get<K extends KeyedPart>(part: K, id: string): KeyedRecords[K] | undefined {
    const touched = this.touched[part] as Map<string, KeyedRecords[K] | null>;
    if (touched.has(id)) return touched.get(id) ?? undefined;
    return (this.base[part] as Record<string, KeyedRecords[K]>)[id];
  }
  private put<K extends KeyedPart>(part: K, id: string, record: KeyedRecords[K] | null): void {
    (this.touched[part] as Map<string, KeyedRecords[K] | null>).set(id, record);
  }
  private wholeValue<K extends WholePart>(part: K): WholeValues[K] {
    return (this.whole[part] ?? this.base[part]) as WholeValues[K];
  }

  // ---- reads -------------------------------------------------------------
  getNode(id: string): NodeRecord | undefined {
    return this.get('nodes', id);
  }
  getPage(id: string): PageRecord | undefined {
    return this.get('pages', id);
  }
  getThread(id: string): CommentThread | undefined {
    return this.get('comments', id);
  }
  getPageList(): PageListItem[] {
    return this.wholeValue('pageList');
  }
  getTokens(): TokenRecord[] {
    return this.wholeValue('tokens');
  }
  getKeyframes(): KeyframesRecord[] {
    return this.wholeValue('keyframes');
  }
  getUsers(): Record<string, CommentUser> {
    return this.wholeValue('users');
  }
  *allNodes(): Iterable<NodeRecord> {
    for (const n of Object.values(this.base.nodes)) {
      if (!this.touched.nodes.has(n.id)) yield n;
    }
    for (const n of this.touched.nodes.values()) if (n) yield n;
  }

  // ---- writes ------------------------------------------------------------
  /** Mint a fresh node id. */
  nextNodeId(): string {
    let id = formatNodeId(++this.counters.nodes);
    // Ids may already be taken by content that came from elsewhere (a design folder, another branch).
    while (this.getNode(id)) id = formatNodeId(++this.counters.nodes);
    return id;
  }

  /** Mint a fresh page id. */
  nextPageId(): string {
    let id = formatPageId(++this.counters.pages);
    while (this.getPage(id)) id = formatPageId(++this.counters.pages);
    return id;
  }

  putNode(node: NodeRecord): void {
    this.put('nodes', node.id, node);
  }

  /** Clone-then-mutate a node. Returns the new record, or undefined if missing. */
  updateNode(id: string, fn: (draft: NodeRecord) => void): NodeRecord | undefined {
    const current = this.getNode(id);
    if (!current) return undefined;
    const draft = cloneNode(current);
    fn(draft);
    this.put('nodes', id, draft);
    return draft;
  }

  removeNodeRecord(id: string): void {
    this.put('nodes', id, null);
  }
  putPage(page: PageRecord): void {
    this.put('pages', page.id, page);
  }
  removePage(id: string): void {
    this.put('pages', id, null);
  }
  putThread(thread: CommentThread): void {
    this.put('comments', thread.id, thread);
  }
  removeThread(id: string): void {
    this.put('comments', id, null);
  }
  setPageList(list: PageListItem[]): void {
    this.whole.pageList = list;
  }
  setTokens(tokens: TokenRecord[]): void {
    this.whole.tokens = tokens;
  }
  setKeyframes(keyframes: KeyframesRecord[]): void {
    this.whole.keyframes = keyframes;
  }
  putUser(user: CommentUser): void {
    this.whole.users = { ...this.getUsers(), [user.userId]: user };
  }
  setName(name: string): void {
    this.nameValue = name;
  }

  /**
   * Make the document `target`'s content (another branch, an older version), changing only what differs.
   * Comment threads are replaced too when `comments` is set; comment authors are only ever added.
   */
  replaceWith(target: PaperDocument, opts: { comments: boolean }): void {
    for (const part of KEYED_PARTS) {
      if (part === 'comments' && !opts.comments) continue;
      const current = this.base[part] as Record<string, object>;
      const wanted = target[part] as Record<string, KeyedRecords[typeof part]>;
      for (const [id, record] of Object.entries(wanted)) if (!sameRecord(current[id], record)) this.put(part, id, record);
      for (const id of Object.keys(current)) if (!wanted[id]) this.put(part, id, null);
    }
    for (const part of WHOLE_PARTS) {
      if (part === 'users') continue;
      if (JSON.stringify(this.base[part]) !== JSON.stringify(target[part])) (this.whole as Record<WholePart, unknown>)[part] = target[part];
    }
    if (opts.comments) for (const user of Object.values(target.users)) if (JSON.stringify(this.base.users[user.userId]) !== JSON.stringify(user)) this.putUser(user);
    if (this.base.name !== target.name) this.setName(target.name);
    // Content from elsewhere may already use ids below the target's counters.
    this.counters.nodes = Math.max(this.counters.nodes, target.counters.nodes);
    this.counters.pages = Math.max(this.counters.pages, target.counters.pages);
  }

  get hasChanges(): boolean {
    return (
      KEYED_PARTS.some((part) => this.touched[part].size > 0) ||
      WHOLE_PARTS.some((part) => this.whole[part] !== undefined) ||
      this.nameValue !== undefined ||
      this.counters.nodes !== this.base.counters.nodes ||
      this.counters.pages !== this.base.counters.pages
    );
  }

  /** Build forward + inverse patches and the resulting document. */
  commit(): { doc: PaperDocument; patch: Patch; inverse: Patch } {
    const base = this.base;
    const now = new Date().toISOString();
    const patch: Patch = { meta: { updatedAt: now } };
    const inverse: Patch = { meta: { updatedAt: now } };
    for (const part of KEYED_PARTS) {
      const touched = this.touched[part] as Map<string, { id: string } | null>;
      if (!touched.size) continue;
      const before = base[part] as Record<string, { id: string }>;
      const fwd: KeyedChange<{ id: string }> = { upsert: [], remove: [] };
      const inv: KeyedChange<{ id: string }> = { upsert: [], remove: [] };
      for (const [id, value] of touched) {
        const old = before[id];
        if (value) fwd.upsert.push(value);
        else if (old) fwd.remove.push(id);
        if (old) inv.upsert.push(old);
        else if (value) inv.remove.push(id);
      }
      (patch as Record<KeyedPart, unknown>)[part] = fwd;
      (inverse as Record<KeyedPart, unknown>)[part] = inv;
    }
    for (const part of WHOLE_PARTS) {
      if (this.whole[part] === undefined) continue;
      (patch as Record<WholePart, unknown>)[part] = this.whole[part];
      (inverse as Record<WholePart, unknown>)[part] = base[part];
    }
    if (this.nameValue !== undefined) {
      patch.meta!.name = this.nameValue;
      inverse.meta!.name = base.name;
    }
    if (this.counters.nodes !== base.counters.nodes || this.counters.pages !== base.counters.pages) {
      patch.meta!.counters = { ...this.counters };
    }
    return { doc: applyPatch(base, patch), patch, inverse };
  }
}
