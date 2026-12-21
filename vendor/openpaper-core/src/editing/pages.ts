import { newPageRecord, pageRootNode } from '../model/document.ts';
import { duplicateSubtree, OpError } from '../model/ops.ts';
import { subtreeOf } from '../model/tree.ts';
import type { Transaction } from '../model/transaction.ts';
import type { PageListItem, PageRecord } from '../model/types.ts';

/**
 * Page edits. A page is a PageRecord, its PageRoot node and its entry in the page list; these keep the three
 * together. Dividers share the page list (and the page id counter) but have no record of their own.
 */

/** The first `Page <n>` name no page has yet. */
function freshPageName(tx: Transaction): string {
  const list = tx.getPageList();
  const names = new Set(list.filter((p) => p.type === 'page').map((p) => tx.getPage(p.id)?.name));
  let n = list.filter((p) => p.type === 'page').length + 1;
  while (names.has(`Page ${n}`)) n++;
  return `Page ${n}`;
}

/** Add a page after `afterId` (default: at the end). Returns the new page. */
export function createPage(tx: Transaction, opts: { name?: string; icon?: string | null; afterId?: string } = {}): PageRecord {
  const pageId = tx.nextPageId();
  const page = newPageRecord(pageId, opts.name?.trim() || freshPageName(tx), opts.icon ?? null);
  tx.putPage(page);
  tx.putNode(pageRootNode(pageId));
  const list = [...tx.getPageList()];
  const idx = opts.afterId ? list.findIndex((p) => p.id === opts.afterId) : -1;
  list.splice(idx >= 0 ? idx + 1 : list.length, 0, { type: 'page', id: pageId });
  tx.setPageList(list);
  return page;
}

/** Change a page's name, icon or canvas colour (`null` icon/colour clears it). */
export function updatePage(tx: Transaction, pageId: string, patch: { name?: string; icon?: string | null; canvasColor?: string | null }): PageRecord {
  if (tx.getPageList().find((p) => p.id === pageId)?.type === 'divider') throw new OpError(`${pageId} is a divider, which has no name or icon`);
  const page = tx.getPage(pageId);
  if (!page) throw new OpError(`Page not found: ${pageId}`);
  const next = { ...page };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.icon !== undefined) next.icon = patch.icon;
  if (patch.canvasColor !== undefined) {
    if (patch.canvasColor) next.canvasColor = patch.canvasColor;
    else delete next.canvasColor;
  }
  tx.putPage(next);
  return next;
}

/** Delete a page with everything on it, or a divider. The last page stays. */
export function deletePage(tx: Transaction, id: string): void {
  const list = tx.getPageList();
  const item = list.find((p) => p.id === id);
  if (!item) throw new OpError(`Page not found: ${id}`);
  if (item.type === 'page') {
    if (list.filter((p) => p.type === 'page').length <= 1) throw new OpError("The last page can't be deleted");
    const page = tx.getPage(id)!;
    for (const n of subtreeOf(tx, page.rootId)) tx.removeNodeRecord(n.id);
    tx.removePage(id);
  }
  tx.setPageList(list.filter((p) => p.id !== id));
}

/** Copy a page and everything on it, right after it. Returns the copy. */
export function duplicatePage(tx: Transaction, pageId: string): PageRecord {
  const page = tx.getPage(pageId);
  if (!page) throw new OpError(`Page not found: ${pageId}`);
  const copy = newPageRecord(tx.nextPageId(), `${page.name} copy`, page.icon);
  tx.putPage(copy);
  const root = pageRootNode(copy.id);
  tx.putNode(root);
  for (const childId of tx.getNode(page.rootId)!.children) duplicateSubtree(tx, childId, root.id);
  const list = [...tx.getPageList()];
  list.splice(list.findIndex((p) => p.id === pageId) + 1, 0, { type: 'page', id: copy.id });
  tx.setPageList(list);
  return copy;
}

/** Add a divider after `afterId` (default: at the end). */
export function addDivider(tx: Transaction, afterId?: string): string {
  const list = [...tx.getPageList()];
  const idx = afterId ? list.findIndex((p) => p.id === afterId) : list.length - 1;
  const id = tx.nextPageId();
  list.splice(idx + 1, 0, { type: 'divider', id });
  tx.setPageList(list);
  return id;
}

/**
 * Put the page list in a new order. Every page and divider must be listed once, or named in `removeDividers`;
 * `{ type: 'divider' }` entries add new dividers. Throws, changing nothing, with every problem found.
 */
export function arrangePages(tx: Transaction, order: ReadonlyArray<string | { type: 'divider' }>, removeDividers: readonly string[] = []): void {
  const current = tx.getPageList();
  const byId = new Map(current.map((p) => [p.id, p]));
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const item of order) {
    if (typeof item !== 'string') continue;
    if (seen.has(item)) problems.push(`${item} is listed more than once in order`);
    else if (!byId.has(item)) problems.push(`${item} is not in the page list`);
    seen.add(item);
  }
  for (const id of removeDividers) {
    const item = byId.get(id);
    if (!item) problems.push(`${id} in removeDividerIds is not in the page list`);
    else if (item.type === 'page') problems.push(`${id} in removeDividerIds is a page; only dividers can be removed`);
    if (seen.has(id)) problems.push(`${id} is listed both in order and in removeDividerIds`);
  }
  for (const item of current) {
    if (seen.has(item.id) || removeDividers.includes(item.id)) continue;
    if (item.type === 'divider') problems.push(`Divider ${item.id} is missing from order; list it or add it to removeDividerIds`);
    else problems.push(`Page ${item.id} ("${tx.getPage(item.id)?.name ?? ''}") is missing from order`);
  }
  if (problems.length) throw new OpError(`Nothing was changed:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  const next: PageListItem[] = order.map((item) => (typeof item === 'string' ? byId.get(item)! : { type: 'divider', id: tx.nextPageId() }));
  tx.setPageList(next);
}
