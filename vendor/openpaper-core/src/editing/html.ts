import { importHtml, type ImportOptions } from '../html/import.ts';
import { cleanSvgMarkup } from '../html/svg.ts';
import { mergeKeyframes } from '../animation/keyframes.ts';
import { isFreeform } from '../model/layout.ts';
import { canHaveChildren, moveNode, OpError } from '../model/ops.ts';
import { displayName } from '../model/labels.ts';
import { pxValue } from '../styles/css.ts';
import type { Transaction } from '../model/transaction.ts';
import type { KeyframesRecord } from '../model/types.ts';
import { insertImported, type InsertResult } from './insert.ts';
import { FALLBACK_SIZE, type Placer } from './placement.ts';

/** HTML to turn into layers, with the URLs it uses already resolved (see collectImageUrls / collectMediaUrls). */
export interface HtmlSource {
  html: string;
  resolveImage?: ImportOptions['resolveImage'];
  resolveMedia?: ImportOptions['resolveMedia'];
}

/** Where the layers go: into a parent (appended, or at `index`), or in place of one layer. */
export type HtmlTarget = { into: string; index?: number } | { replace: string };

export interface HtmlOptions {
  /**
   * `@keyframes` that come with the HTML. `replace` redefines rules with the same name (an agent updating its
   * animation); `rename` keeps the file's own and renames the incoming ones (paste from another file).
   */
  keyframes: 'replace' | 'rename';
  /** Places layers that land on the canvas. */
  placer?: Placer;
  /** On the canvas: keep the layers' arrangement, as one group in a free spot. */
  keepLayout?: boolean;
  /** Put the layers at this spot in their parent (pasting on top of a selection). */
  at?: { x: number; y: number };
}

export interface HtmlResult extends InsertResult {
  /** Names of the `@keyframes` the HTML defined. */
  keyframesDefined: string[];
  warnings: string[];
}

/** Turn HTML into layers (paste, write_html). HTML with only `@keyframes` (re)defines animations. */
export function insertHtml(tx: Transaction, src: HtmlSource, target: HtmlTarget, opts: HtmlOptions): HtmlResult {
  const targetId = 'into' in target ? target.into : target.replace;
  const node = tx.getNode(targetId);
  if (!node) throw new OpError(`Node not found: ${targetId}`);
  if ('replace' in target && node.component === 'PageRoot') throw new OpError('Cannot replace a page root node');
  if ('into' in target && !canHaveChildren(node)) throw new OpError(`Node "${displayName(node)}" (${node.component}) cannot have children`);

  let imported;
  try {
    imported = importHtml(src.html, { resolveImage: src.resolveImage, resolveMedia: src.resolveMedia, nodeExists: (id) => !!tx.getNode(id) });
  } catch (error) {
    throw new OpError(`HTML parsing failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { roots, warnings } = imported;
  const keyframesDefined = imported.keyframes.map((k) => k.name);
  if (!roots.length) {
    if (!imported.keyframes.length) throw new OpError(`HTML produced no design nodes${warnings.length ? ` (${warnings.join('; ')})` : ''}`);
    const merged = mergeKeyframes(tx.getKeyframes(), imported.keyframes, opts.keyframes);
    if (merged.changed) tx.setKeyframes(merged.keyframes);
    return { createdIds: [], topLevelIds: [], generations: [], keyframesDefined, warnings };
  }

  const parent = 'into' in target ? node : tx.getNode(node.parentId!)!;
  const onCanvas = parent.component === 'PageRoot';
  let spots: Array<{ x: number; y: number }> | null = null;
  if (opts.at && onCanvas) spots = roots.map(() => ({ ...opts.at! }));
  else if (opts.at) {
    // In a flow frame the layers float at that spot, like the absolutely positioned layers they cover.
    for (const r of roots) Object.assign(r.styles, isFreeform(parent) ? {} : { position: 'absolute' }, { left: `${opts.at.x}px`, top: `${opts.at.y}px` });
  } else if (opts.keepLayout && onCanvas && opts.placer) {
    const boxes = roots.map((r) => ({
      x: pxValue(r.styles.left) ?? 0,
      y: pxValue(r.styles.top) ?? 0,
      w: pxValue(r.styles.width) ?? FALLBACK_SIZE.width,
      h: pxValue(r.styles.height) ?? FALLBACK_SIZE.height,
    }));
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const spot = opts.placer.spot(Math.max(...boxes.map((b) => b.x + b.w)) - minX, Math.max(...boxes.map((b) => b.y + b.h)) - minY);
    spots = boxes.map((b) => ({ x: spot.x + b.x - minX, y: spot.y + b.y - minY }));
  }
  const placer = opts.placer;
  const result = insertImported(tx, roots, targetId, 'into' in target ? 'insert-children' : 'replace', {
    placeTopLevel: spots
      ? () => spots!.shift()!
      : placer
      ? (styles) => placer.spot(pxValue(styles.width) ?? FALLBACK_SIZE.width, pxValue(styles.height) ?? FALLBACK_SIZE.height)
      : undefined,
    keyframes: { list: imported.keyframes, mode: opts.keyframes },
  });
  if ('into' in target && target.index !== undefined) result.topLevelIds.forEach((id, i) => moveNode(tx, id, parent.id, target.index! + i));
  return { ...result, keyframesDefined, warnings };
}

/** Add SVG markup to a drawing (cleaned like imported SVG; its `@keyframes` join the file's). */
export function appendToSvg(tx: Transaction, nodeId: string, markup: string): void {
  const node = tx.getNode(nodeId);
  if (!node) throw new OpError(`Node not found: ${nodeId}`);
  if (node.component !== 'SVG') throw new OpError(`Node "${displayName(node)}" is a ${node.component}, not an SVG layer`);
  const keyframes: KeyframesRecord[] = [];
  tx.updateNode(nodeId, (n) => {
    const drawing = n.svg ?? '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    // The full clean, not just sanitizing: it also inlines <style> rules, which would otherwise apply to the
    // whole editor page, and drops <foreignObject>.
    n.svg = cleanSvgMarkup(drawing.replace(/<\/svg>\s*$/i, `${markup}</svg>`), keyframes);
  });
  const merged = mergeKeyframes(tx.getKeyframes(), keyframes, 'replace');
  if (merged.changed) tx.setKeyframes(merged.keyframes);
}
