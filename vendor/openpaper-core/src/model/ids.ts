import { parseEditorHash } from '../routes.ts';
import type { DocCounters, NodeRecord, PageRecord, TokenRecord } from './types.ts';

/**
 * Id formats, and the parsers that read them back.
 *
 * Ids follow Paper's visible formats so agents that know Paper feel at home:
 *   node        `<counter>-<client>` in upper-case base-36, e.g. `1-0`, `2F-0`
 *   page        `p-<counter>-<client>`, e.g. `p-1-0` (page dividers share the page counter)
 *   page root   `root_node_<pageId>`
 *   token       `t:<counter>-<client>` in base-36, e.g. `t:1a-0`
 *   file        a ULID
 * The OpenPaper server is the only writer, so the client index is always 0.
 */

export function formatNodeId(counter: number): string {
  return `${counter.toString(36).toUpperCase()}-0`;
}

export function formatPageId(counter: number): string {
  return `p-${counter.toString(36)}-0`;
}

const NODE_ID = /^([0-9A-Z]+)-[0-9A-Z]+$/;
const PAGE_ID = /^p-([0-9a-z]+)-[0-9a-z]+$/;
const TOKEN_ID = /^t:([0-9a-z]+)-/;

function counterOf(re: RegExp, id: string): number {
  const m = re.exec(id);
  return m ? parseInt(m[1]!, 36) || 0 : 0;
}

/** Id counters past every id in use, so new ids never clash (for a document rebuilt from files). */
export function countersFor(nodes: Record<string, NodeRecord>, pages: Record<string, PageRecord>): DocCounters {
  let n = 0;
  let p = 0;
  for (const id of Object.keys(nodes)) n = Math.max(n, counterOf(NODE_ID, id));
  for (const id of Object.keys(pages)) p = Math.max(p, counterOf(PAGE_ID, id));
  return { nodes: n, pages: p };
}

/** A token id after the highest one in `tokens`. */
export function nextTokenId(tokens: readonly TokenRecord[]): string {
  const max = tokens.reduce((m, t) => Math.max(m, counterOf(TOKEN_ID, t.id)), 0);
  return `t:${(max + 1).toString(36)}-0`;
}

const ROOT_PREFIX = 'root_node_';

export function pageRootIdFor(pageId: string): string {
  return `${ROOT_PREFIX}${pageId}`;
}

/** Page id for a PageRoot node id (`root_node_<pageId>`). */
export function pageIdFromRootId(rootId: string): string | null {
  return rootId.startsWith(ROOT_PREFIX) ? rootId.slice(ROOT_PREFIX.length) : null;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26-char ULID (48-bit time + 80-bit randomness, Crockford base32) — Paper's file id shape. */
export function ulid(): string {
  let time = '';
  let t = Date.now();
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += CROCKFORD[bytes[i]! % 32];
  return time + rand;
}

export const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Parse a file id from a bare id, a `/file/<id>[/<pageId>]` route or a full editor URL.
 * Returns null when no valid id is found.
 */
export function parseFileReference(raw: unknown): { fileId: string; pageId: string | null } | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  if (s.includes('://')) {
    try {
      const url = new URL(s);
      // Editor URLs keep the route in the hash: http://127.0.0.1:29880/#/file/<id>/<page>
      s = url.hash.startsWith('#/') ? url.hash : url.pathname;
    } catch {
      return null;
    }
  } else {
    s = s.split(/[?#]/)[0]!;
  }
  const route = s.includes('file/') ? parseEditorHash(s.slice(s.indexOf('file/'))) : null;
  const fileId = route ? (route.name === 'file' ? route.fileId : null) : s.split('/').filter(Boolean)[0];
  if (!fileId || !ULID_RE.test(fileId)) return null;
  return { fileId, pageId: route?.name === 'file' ? (route.pageId ?? null) : null };
}
