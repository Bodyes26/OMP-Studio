import { applyPatch, isEmptyPatch, KEYED_PARTS, patchIds, WHOLE_PARTS, type KeyedPart, type KeyedRecords, type Patch, type WholePart, type WholeValues } from './patch.ts';
import type { ActorInfo } from '../sync/protocol.ts';
import type { PaperDocument } from './types.ts';

/**
 * Undo and redo for a document many people and agents edit at once. Each actor undoes the newest change it
 * reaches; records someone else has edited since are left alone, so undoing never throws away another actor's
 * work.
 */

/** Undo steps kept per author, and in all. */
const MAX_PER_AUTHOR = 200;
const MAX_ENTRIES = 1000;

/**
 * The records a history entry touches, as they were right after it was (re)applied. Later edits by others are
 * found by comparing against these, so an entry keeps only what it touched, not a whole document.
 */
type Touched = { [K in KeyedPart]: Map<string, KeyedRecords[K] | undefined> } & { [K in WholePart]?: WholeValues[K] } & { name?: string };

interface Entry {
  author: ActorInfo;
  label: string;
  forward: Patch;
  inverse: Patch;
  after: Touched;
}

export function actorKey(actor: ActorInfo): string {
  return `${actor.kind}:${actor.id}`;
}

/**
 * Whose undo reaches a change: its author's, and for an agent's change, every person's as well (Ctrl+Z steps back
 * through what the agents did too; the Agents panel undoes one agent only).
 */
function reaches(undoer: ActorInfo, author: ActorInfo): boolean {
  return actorKey(undoer) === actorKey(author) || (undoer.kind === 'user' && author.kind === 'agent');
}

/** What `forward` and `inverse` touch, as it stands in `doc`. */
function touched(doc: PaperDocument, forward: Patch, inverse: Patch): Touched {
  const out = {} as Touched;
  for (const part of KEYED_PARTS) {
    const records = doc[part] as Record<string, unknown>;
    const map = new Map<string, unknown>();
    for (const id of [...patchIds(forward, part), ...patchIds(inverse, part)]) map.set(id, records[id]);
    (out as Record<KeyedPart, unknown>)[part] = map;
  }
  for (const part of WHOLE_PARTS) {
    if (forward[part] !== undefined || inverse[part] !== undefined) (out as Record<WholePart, unknown>)[part] = doc[part];
  }
  if (forward.meta?.name !== undefined || inverse.meta?.name !== undefined) out.name = doc.name;
  return out;
}

/** `patch` cut down to the records `kept` (an applied subset of it, or of its inverse) contains. */
function restrict(patch: Patch, kept: Patch): Patch {
  const out: Patch = {};
  for (const part of KEYED_PARTS) {
    const change = patch[part];
    if (!change) continue;
    const ids = new Set(patchIds(kept, part));
    (out as Record<KeyedPart, unknown>)[part] = { upsert: change.upsert.filter((r) => ids.has(r.id)), remove: change.remove.filter((id) => ids.has(id)) };
  }
  for (const part of WHOLE_PARTS) {
    if (patch[part] !== undefined && kept[part] !== undefined) (out as Record<WholePart, unknown>)[part] = patch[part];
  }
  if (patch.meta) {
    out.meta = { ...patch.meta };
    if (kept.meta?.name === undefined) delete out.meta.name;
  }
  return out;
}

/**
 * The nodes of a history patch that can still be applied: those nobody changed since `expected`. A node and its
 * parent (when both are in the patch) count as one unit, kept or skipped together: an insert also rewrites the
 * parent's child list, and applying half of it would leave an orphan or a dangling child.
 */
function applicableNodes(current: PaperDocument, patch: Patch, expected: Touched): Set<string> {
  const ids = patchIds(patch, 'nodes');
  const unit = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => {
    let root = id;
    while (unit.get(root) !== root) root = unit.get(root)!;
    unit.set(id, root);
    return root;
  };
  const upserts = new Map(patch.nodes!.upsert.map((n) => [n.id, n]));
  for (const id of ids) {
    for (const parent of [upserts.get(id)?.parentId, current.nodes[id]?.parentId, expected.nodes.get(id)?.parentId]) {
      if (parent && unit.has(parent)) unit.set(find(id), find(parent));
    }
  }
  const blocked = new Set<string>();
  for (const id of ids) if (current.nodes[id] !== expected.nodes.get(id)) blocked.add(find(id));
  return new Set(ids.filter((id) => !blocked.has(find(id))));
}

/** The part of a history patch nobody has changed since `expected`, or null when nothing is left. */
function stillApplicable(current: PaperDocument, patch: Patch, expected: Touched): Patch | null {
  const out: Patch = { meta: { updatedAt: new Date().toISOString() } };
  for (const part of KEYED_PARTS) {
    const change = patch[part];
    if (!change) continue;
    const records = current[part] as Record<string, unknown>;
    const ok = part === 'nodes' ? applicableNodes(current, patch, expected) : null;
    const unchanged = (id: string) => (ok ? ok.has(id) : records[id] === expected[part].get(id));
    (out as Record<KeyedPart, unknown>)[part] = { upsert: change.upsert.filter((r) => unchanged(r.id)), remove: change.remove.filter(unchanged) };
  }
  for (const part of WHOLE_PARTS) {
    if (patch[part] !== undefined && current[part] === expected[part]) (out as Record<WholePart, unknown>)[part] = patch[part];
  }
  if (patch.meta?.name !== undefined && current.name === expected.name) out.meta!.name = patch.meta.name;
  return isEmptyPatch(out) ? null : out;
}

/** The result of an undo or redo: the patch that was applied, the document after it, and the change's label. */
export interface HistoryStep {
  label: string;
  patch: Patch;
  doc: PaperDocument;
}

export class History {
  /** Every undoable change, oldest first. */
  private readonly entries: Entry[] = [];
  private readonly redoStacks = new Map<string, Entry[]>();

  /** Remember a change `author` made (`doc` is the document right after it). */
  record(author: ActorInfo, label: string, forward: Patch, inverse: Patch, doc: PaperDocument): void {
    this.push({ author, label, forward, inverse, after: touched(doc, forward, inverse) });
    // A new change ends the redo chain of everyone whose undo reaches it.
    for (const k of [...this.redoStacks.keys()]) {
      if (k === actorKey(author) || (author.kind === 'agent' && k.startsWith('user:'))) this.redoStacks.delete(k);
    }
  }

  private push(entry: Entry): void {
    this.entries.push(entry);
    // Each author has a budget, so one busy agent can't push a person's own steps off the end.
    const key = actorKey(entry.author);
    let own = 0;
    for (const e of this.entries) if (actorKey(e.author) === key) own++;
    if (own > MAX_PER_AUTHOR) this.entries.splice(this.entries.findIndex((e) => actorKey(e.author) === key), 1);
    if (this.entries.length > MAX_ENTRIES) this.entries.shift();
  }

  /**
   * Progress on an earlier change (an image finishing, a shader's frame being kept) is folded into the history:
   * the change it completes still counts as untouched, and redoing it brings back the finished result.
   */
  foldIn(before: PaperDocument, after: PaperDocument, patch: Patch): void {
    const ids = patchIds(patch, 'nodes');
    if (!ids.length) return;
    const fold = (entry: Entry, forward: boolean) => {
      for (const id of ids) {
        if (!entry.after.nodes.has(id) || entry.after.nodes.get(id) !== before.nodes[id]) continue;
        const next = after.nodes[id];
        entry.after.nodes.set(id, next);
        const upsert = entry.forward.nodes?.upsert;
        if (forward && next && upsert?.some((n) => n.id === id)) {
          entry.forward = { ...entry.forward, nodes: { upsert: upsert.map((n) => (n.id === id ? next : n)), remove: entry.forward.nodes!.remove } };
        }
      }
    };
    for (const entry of this.entries) fold(entry, true);
    // An undone change keeps its own result to redo; only what it expects to find is updated.
    for (const stack of this.redoStacks.values()) for (const entry of stack) fold(entry, false);
  }

  /** Forget every undo and redo step: the content was replaced from elsewhere (another Git branch, a pull). */
  clear(): void {
    this.entries.length = 0;
    this.redoStacks.clear();
  }

  /** Undo the newest change `actor` reaches in `doc`; a change others have since overwritten completely is skipped. */
  undo(actor: ActorInfo, doc: PaperDocument): HistoryStep | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]!;
      if (!reaches(actor, entry.author)) continue;
      this.entries.splice(i, 1);
      const applied = stillApplicable(doc, entry.inverse, entry.after);
      if (!applied) continue;
      const next = applyPatch(doc, applied);
      // Redo brings back only what this undo took back, never records left alone for someone else.
      const forward = restrict(entry.forward, applied);
      const inverse = restrict(entry.inverse, applied);
      const key = actorKey(actor);
      const redo = this.redoStacks.get(key) ?? [];
      redo.push({ ...entry, forward, inverse, after: touched(next, forward, inverse) });
      this.redoStacks.set(key, redo);
      return { label: entry.label, patch: applied, doc: next };
    }
    return null;
  }

  redo(actor: ActorInfo, doc: PaperDocument): HistoryStep | null {
    const stack = this.redoStacks.get(actorKey(actor));
    for (let entry = stack?.pop(); entry; entry = stack!.pop()) {
      const applied = stillApplicable(doc, entry.forward, entry.after);
      if (!applied) continue;
      const next = applyPatch(doc, applied);
      // Back on the timeline under its author, so the Agents panel can still undo an agent's change.
      const forward = restrict(entry.forward, applied);
      const inverse = restrict(entry.inverse, applied);
      this.push({ ...entry, forward, inverse, after: touched(next, forward, inverse) });
      return { label: entry.label, patch: applied, doc: next };
    }
    return null;
  }
}
