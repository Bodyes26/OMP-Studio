import { FREEFORM_DISPLAY, isFreeform, laysOutChildren, positionedRect } from '../model/layout.ts';
import { canHaveChildren, createSubtree, deleteSubtree, duplicateSubtree, moveNode, OpError, patchStyles } from '../model/ops.ts';
import { applyTextRuns } from '../model/text-runs.ts';
import { isAncestorOf } from '../model/tree.ts';
import type { Transaction } from '../model/transaction.ts';
import type { LayoutMap, NodeRecord, TextRun } from '../model/types.ts';
import { displayName } from '../model/labels.ts';
import { stripInertStyles } from '../styles/normalize.ts';
import { boxOf, type Placer } from './placement.ts';
import { pxValue } from '../styles/css.ts';
import { applyStyles, type StyleInput } from './styles.ts';

/**
 * The edits people and agents make to layers. Editor commands and MCP tools both call these, so a change made
 * from the canvas and the same change made by an agent end in the same records. Each edit checks its input
 * before it writes anything, and throws an OpError when it can't be made.
 */

/** Longest layer name kept; a longer one is cut and ends with "…". */
export const LABEL_MAX = 200;

function nodeOf(tx: Transaction, id: string): NodeRecord {
  const node = tx.getNode(id);
  if (!node) throw new OpError(`Node not found: ${id}`);
  return node;
}

/** Rename a layer. An empty name keeps the current one. Returns the name it has now. */
export function renameLayer(tx: Transaction, id: string, name: string): string {
  const node = nodeOf(tx, id);
  const trimmed = name.trim();
  if (!trimmed) return node.label;
  const label = trimmed.length > LABEL_MAX ? `${trimmed.slice(0, LABEL_MAX)}…` : trimmed;
  tx.updateNode(id, (n) => {
    n.label = label;
    n.labelIsModified = true;
  });
  return label;
}

export type TextContent = { text: string } | { runs: ReadonlyArray<Pick<TextRun, 'text'> & { styles?: Record<string, unknown> }> };

/** Set a Text layer's text: plain, or styled runs (a single style left over moves onto the layer). */
export function setText(tx: Transaction, id: string, content: TextContent): NodeRecord {
  const node = nodeOf(tx, id);
  if (node.component !== 'Text') throw new OpError(`Node "${displayName(node)}" is a ${node.component}, not a Text node`);
  return tx.updateNode(id, (n) => {
    if ('runs' in content) applyTextRuns(n, content.runs);
    else {
      n.textValue = content.text;
      delete n.textRuns;
    }
  })!;
}

export function setLayerFlags(tx: Transaction, id: string, flags: { isVisible?: boolean; isLocked?: boolean }): void {
  nodeOf(tx, id);
  tx.updateNode(id, (n) => {
    if (flags.isVisible !== undefined) n.isVisible = flags.isVisible;
    if (flags.isLocked !== undefined) n.isLocked = flags.isLocked;
  });
}

/** Delete layers with everything inside them. Ids already gone (inside an earlier one) are skipped. */
export function deleteLayers(tx: Transaction, ids: readonly string[]): void {
  for (const id of ids) if (tx.getNode(id)?.component === 'PageRoot') throw new OpError('Cannot delete a page root node');
  for (const id of ids) if (tx.getNode(id)) deleteSubtree(tx, id);
}

/** Video and Lottie layers: loop (false plays once) and speed (1 = normal, 0.1–16). Other layers are left alone. */
export function setPlayback(tx: Transaction, id: string, playback: { loop?: boolean; speed?: number }): void {
  const node = nodeOf(tx, id);
  if (node.component !== 'Video' && node.component !== 'Lottie') return;
  tx.updateNode(id, (n) => {
    const attrs = { ...n.attrs };
    if (playback.loop !== undefined) {
      if (playback.loop) delete attrs.loop;
      else attrs.loop = 'false';
    }
    if (playback.speed !== undefined) {
      const speed = Math.min(16, Math.max(0.1, playback.speed));
      if (!Number.isFinite(speed) || speed === 1) delete attrs.speed;
      else attrs.speed = String(Math.round(speed * 100) / 100);
    }
    if (Object.keys(attrs).length) n.attrs = attrs;
    else delete n.attrs;
  });
}

// ---- moving ---------------------------------------------------------------------------------------------

/** Where a moved layer goes: a parent and its index there (appended when omitted), or next to a sibling. */
export type MoveTarget = { parentId: string; index?: number } | { before: string } | { after: string };

/** Index of `id` among `parentId`'s children once a moved `nodeId` is taken out of them. */
function indexWithout(tx: Transaction, parentId: string, nodeId: string, id: string): number {
  return tx.getNode(parentId)!.children.filter((c) => c !== nodeId).indexOf(id);
}

/**
 * Move a layer to another place in the tree. Into a freeform frame (or onto the canvas) it keeps where it is on
 * screen when `worldOf` knows that; into a flow frame it gives up its left/top unless it is absolutely positioned.
 * Styles that can't apply in its new parent are dropped. Returns where it ended up.
 */
export function moveLayer(
  tx: Transaction,
  nodeId: string,
  to: MoveTarget,
  opts: { worldOf?: (id: string) => { worldX: number; worldY: number } | undefined } = {}
): { parentId: string; index: number; moved: boolean } {
  const node = nodeOf(tx, nodeId);
  if (node.component === 'PageRoot') throw new OpError('Cannot move a page root node');
  let parentId: string;
  let index: number | undefined;
  if ('parentId' in to) {
    parentId = to.parentId;
    index = to.index;
    if (!tx.getNode(parentId)) throw new OpError(`Target parent not found: ${parentId}`);
  } else {
    const siblingId = 'before' in to ? to.before : to.after;
    const sib = tx.getNode(siblingId);
    if (!sib) throw new OpError(`Sibling not found: ${siblingId}`);
    if (sib.id === node.id) throw new OpError('Sibling cannot be the moved node itself');
    if (!sib.parentId) throw new OpError(`Sibling "${siblingId}" has no parent (is it the root?)`);
    parentId = sib.parentId;
    index = indexWithout(tx, parentId, node.id, sib.id) + ('after' in to ? 1 : 0);
  }
  const parent = tx.getNode(parentId)!;
  if (!canHaveChildren(parent)) throw new OpError(`Target parent "${displayName(parent)}" (${parent.component}) cannot have children`);
  if (parentId === node.id || isAncestorOf(tx, node.id, parentId)) throw new OpError('Cannot move node under itself or one of its descendants');

  const oldParentId = node.parentId!;
  const without = parent.children.filter((c) => c !== node.id);
  const at = index === undefined ? without.length : Math.max(0, Math.min(Math.floor(index), without.length));
  if (oldParentId === parentId && parent.children.indexOf(node.id) === at) return { parentId, index: at, moved: false };

  moveNode(tx, node.id, parentId, at);
  if (oldParentId !== parentId) {
    const world = opts.worldOf?.(node.id);
    tx.updateNode(node.id, (n) => {
      if (isFreeform(parent)) {
        const destWorld = parent.component === 'PageRoot' ? { worldX: 0, worldY: 0 } : opts.worldOf?.(parent.id);
        if (world && destWorld) {
          n.styles.left = `${Math.round(world.worldX - destWorld.worldX)}px`;
          n.styles.top = `${Math.round(world.worldY - destWorld.worldY)}px`;
        }
        delete n.styles.position;
      } else if (n.styles.position !== 'absolute') {
        for (const k of ['left', 'top', 'right', 'bottom']) delete n.styles[k];
      }
      stripInertStyles(n.styles, parent.component === 'PageRoot' ? FREEFORM_DISPLAY : parent.styles.display, n.component === 'Text');
    });
  }
  return { parentId, index: tx.getNode(parentId)!.children.indexOf(node.id), moved: true };
}

// ---- duplicating ----------------------------------------------------------------------------------------

export interface DuplicateOptions {
  /** Where the copy goes (default: its source's parent, right after the source; another parent: appended). */
  parentId?: string;
  index?: number;
  /** Styles for the copy (a drop position, say) instead of the default spot. */
  styles?: StyleInput;
  /** A copy in a freeform frame (or an absolute layer's copy) moves by this much from its source. */
  offset?: { x: number; y: number };
  /** Places a copy that lands on the canvas: in a free spot next to its source. */
  placer?: Placer;
  layout?: LayoutMap | null;
}

/** Copy a layer with everything inside it. Returns the copy's id and the map from source ids to copy ids. */
export function duplicateLayer(tx: Transaction, id: string, opts: DuplicateOptions = {}): { rootId: string; idMap: Record<string, string> } {
  const src = nodeOf(tx, id);
  if (src.component === 'PageRoot') throw new OpError('Cannot duplicate a page root node');
  const parentId = opts.parentId ?? src.parentId!;
  const parent = tx.getNode(parentId);
  if (!parent) throw new OpError(`Target parent not found: ${parentId}`);
  if (!canHaveChildren(parent)) throw new OpError(`Target parent "${displayName(parent)}" (${parent.component}) cannot have children`);
  const copy = duplicateSubtree(tx, id, parentId, opts.index);
  if (opts.styles) applyStyles(tx, copy.rootId, opts.styles);
  else if (parent.component === 'PageRoot' && opts.placer) {
    const b = boxOf(src, opts.layout);
    const spot = opts.placer.spot(b.width, b.height, { minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height });
    opts.placer.placed(copy.rootId);
    patchStyles(tx, copy.rootId, { left: `${spot.x}px`, top: `${spot.y}px` });
  } else if (opts.offset && (isFreeform(parent) || src.styles.position === 'absolute')) {
    const r = positionedRect(src);
    patchStyles(tx, copy.rootId, { left: `${r.left + opts.offset.x}px`, top: `${r.top + opts.offset.y}px` });
  }
  return copy;
}

// ---- grouping -------------------------------------------------------------------------------------------

/**
 * Wrap layers that share a parent in a new frame. Positioned layers keep their place inside a freeform frame
 * sized to them; flow layers get a flex frame that lays them out the way their parent did. `styles` go on the
 * frame; a frame that lays out its children takes them out of absolute positioning. `ordered` keeps the ids'
 * order inside the frame (else layer order).
 */
export function groupLayers(tx: Transaction, ids: readonly string[], opts: { label?: string; styles?: StyleInput; ordered?: boolean } = {}): string {
  const nodes = ids.map((id) => tx.getNode(id)).filter((n): n is NodeRecord => !!n);
  if (!nodes.length) throw new OpError('Nothing to group');
  const parentId = nodes[0]!.parentId!;
  if (nodes.some((n) => n.parentId !== parentId)) throw new OpError('Only layers with the same parent can be grouped');
  const parent = tx.getNode(parentId)!;
  const byLayer = [...nodes].sort((a, b) => parent.children.indexOf(a.id) - parent.children.indexOf(b.id));
  const order = opts.ordered ? nodes : byLayer;
  const index = parent.children.indexOf(byLayer[0]!.id);
  // Absolutely positioned layers in a flow frame are wrapped like freeform ones, in place.
  const absolute = !isFreeform(parent) && nodes.every((n) => n.styles.position === 'absolute');
  const freeform = isFreeform(parent) || absolute;
  const rects = order.map(positionedRect);
  const minX = Math.min(...rects.map((r) => r.left));
  const minY = Math.min(...rects.map((r) => r.top));
  const maxX = Math.max(...rects.map((r) => r.left + r.width));
  const maxY = Math.max(...rects.map((r) => r.top + r.height));
  const frame = createSubtree(
    tx,
    parentId,
    {
      component: 'Frame',
      label: opts.label?.trim() || 'Group',
      styles: freeform
        ? {
            ...(absolute ? { position: 'absolute' } : {}),
            left: `${minX}px`,
            top: `${minY}px`,
            width: `${maxX - minX}px`,
            height: `${maxY - minY}px`,
            display: FREEFORM_DISPLAY,
          }
        : { display: 'flex', flexDirection: parent.styles.flexDirection?.startsWith('row') ? 'row' : 'column', gap: parent.styles.gap ?? '0px' },
    },
    index
  );
  const laidOut = laysOutChildren(opts.styles?.display ? String(opts.styles.display) : undefined);
  order.forEach((n, i) => {
    moveNode(tx, n.id, frame.id, i);
    if (laidOut) patchStyles(tx, n.id, { position: null, left: null, top: null, right: null, bottom: null });
    else if (freeform) {
      const r = positionedRect(n);
      patchStyles(tx, n.id, { left: `${r.left - minX}px`, top: `${r.top - minY}px` });
    }
  });
  if (opts.styles) applyStyles(tx, frame.id, opts.styles);
  return frame.id;
}

/** Take frames' children out into the frames' parents, in their place, and remove the frames. Returns the children. */
export function ungroupLayers(tx: Transaction, ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const frame = tx.getNode(id);
    if (!frame || frame.component !== 'Frame' || !frame.parentId) continue;
    const parent = tx.getNode(frame.parentId)!;
    let index = parent.children.indexOf(id);
    const offset = positionedRect(frame);
    // Children of a freeform frame keep their place (as absolute layers when the parent is a flow frame).
    const keepPlace = isFreeform(frame) && (isFreeform(parent) || frame.styles.position === 'absolute');
    for (const childId of [...frame.children]) {
      moveNode(tx, childId, parent.id, index++);
      if (keepPlace) {
        const r = positionedRect(tx.getNode(childId)!);
        patchStyles(tx, childId, { ...(isFreeform(parent) ? {} : { position: 'absolute' }), left: `${r.left + offset.left}px`, top: `${r.top + offset.top}px` });
      }
      out.push(childId);
    }
    deleteSubtree(tx, id);
  }
  return out;
}

// ---- artboards ------------------------------------------------------------------------------------------

/** Size of a new artboard nobody gave a size: a desktop page. */
export const ARTBOARD_SIZE = { width: 1440, height: 900 } as const;

/**
 * Add an artboard to a page, in a free spot: a frame that clips its content, white unless `styles` give it a
 * fill. Returns its id and the `paper-gen://` images its styles ask for.
 */
export function createArtboard(tx: Transaction, rootId: string, opts: { name: string; styles: StyleInput; placer: Placer }): { id: string; generations: string[] } {
  const w = pxValue(String(opts.styles.width ?? '')) ?? ARTBOARD_SIZE.width;
  const h = pxValue(String(opts.styles.height ?? '')) ?? ARTBOARD_SIZE.height;
  const spot = opts.placer.spot(w, h);
  const id = createSubtree(tx, rootId, { component: 'Frame', styles: { display: FREEFORM_DISPLAY, overflow: 'clip', width: `${w}px`, height: `${h}px` } }).id;
  opts.placer.placed(id);
  renameLayer(tx, id, opts.name);
  const { left: _left, top: _top, ...rest } = opts.styles;
  const { generations } = applyStyles(tx, id, rest);
  tx.updateNode(id, (n) => {
    n.styles.left = `${spot.x}px`;
    n.styles.top = `${spot.y}px`;
    if (!n.styles.backgroundColor && !n.styles.background && !n.styles.backgroundImage) n.styles.backgroundColor = '#FFFFFF';
  });
  return { id, generations };
}
