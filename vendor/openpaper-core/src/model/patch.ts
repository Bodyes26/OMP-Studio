import type { CommentThread, CommentUser, DocCounters, KeyframesRecord, NodeRecord, PageListItem, PageRecord, PaperDocument, TokenRecord } from './types.ts';

/**
 * The parts of a document, described once. A keyed part holds records by id and changes record by record; a
 * whole part changes as one value. The file's name and id counters travel in `meta`. Patches, transactions,
 * undo history and document replacement all iterate these lists, so a new part is added here and in
 * `PaperDocument`, and nowhere else.
 */
export const KEYED_PARTS = ['nodes', 'pages', 'comments'] as const;
export const WHOLE_PARTS = ['pageList', 'tokens', 'keyframes', 'users'] as const;

export type KeyedPart = (typeof KEYED_PARTS)[number];
export type WholePart = (typeof WHOLE_PARTS)[number];

export interface KeyedRecords {
  nodes: NodeRecord;
  pages: PageRecord;
  comments: CommentThread;
}

export interface WholeValues {
  pageList: PageListItem[];
  tokens: TokenRecord[];
  keyframes: KeyframesRecord[];
  users: Record<string, CommentUser>;
}

export interface KeyedChange<R> {
  upsert: R[];
  remove: string[];
}

/**
 * The unit of change that flows from the server to every editor. Records are replaced wholesale (no field-level
 * diffs), which keeps clients trivial.
 */
export type Patch = { [K in KeyedPart]?: KeyedChange<KeyedRecords[K]> } & { [K in WholePart]?: WholeValues[K] } & {
  meta?: { name?: string; counters?: DocCounters; updatedAt?: string };
};

/** Ids a patch upserts or removes in a keyed part. */
export function patchIds(patch: Patch, part: KeyedPart): string[] {
  const change = patch[part];
  return change ? [...change.upsert.map((r) => r.id), ...change.remove] : [];
}

export function isEmptyPatch(p: Patch): boolean {
  return (
    KEYED_PARTS.every((part) => !p[part]?.upsert.length && !p[part]?.remove.length) &&
    WHOLE_PARTS.every((part) => p[part] === undefined) &&
    p.meta?.name === undefined &&
    p.meta?.counters === undefined
  );
}

function applyKeyed<K extends KeyedPart>(doc: PaperDocument, change: KeyedChange<KeyedRecords[K]>, part: K): Record<string, KeyedRecords[K]> {
  const records = { ...(doc[part] as Record<string, KeyedRecords[K]>) };
  for (const id of change.remove) delete records[id];
  for (const r of change.upsert) records[r.id] = r;
  return records;
}

/** Apply a patch, returning a new document (structural sharing for untouched records). */
export function applyPatch(doc: PaperDocument, patch: Patch): PaperDocument {
  const next: PaperDocument = { ...doc };
  for (const part of KEYED_PARTS) {
    const change = patch[part];
    if (change) (next as unknown as Record<KeyedPart, unknown>)[part] = applyKeyed(doc, change as KeyedChange<KeyedRecords[typeof part]>, part);
  }
  for (const part of WHOLE_PARTS) {
    const value = patch[part];
    if (value !== undefined) (next as unknown as Record<WholePart, unknown>)[part] = value;
  }
  if (patch.meta) {
    if (patch.meta.name !== undefined) next.name = patch.meta.name;
    if (patch.meta.counters !== undefined) {
      // Counters only move forward, even when an undo replays an older patch.
      next.counters = {
        nodes: Math.max(doc.counters.nodes, patch.meta.counters.nodes),
        pages: Math.max(doc.counters.pages, patch.meta.counters.pages),
      };
    }
    if (patch.meta.updatedAt !== undefined) next.updatedAt = patch.meta.updatedAt;
  }
  return next;
}
