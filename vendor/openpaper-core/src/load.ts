import { cleanSvgMarkup } from './html/svg.ts';
import { normalizeDocument } from './model/document.ts';
import type { KeyframesRecord, PaperDocument } from './model/types.ts';

/**
 * A document read from storage or a design folder. Files can be edited by hand or come from anywhere, so the
 * shape is checked and stored SVG is cleaned exactly like imported SVG; keyframes an SVG's own sheet defines are
 * kept, as on import.
 */
export function loadDocument(raw: unknown): PaperDocument {
  const doc = normalizeDocument(raw);
  const found: KeyframesRecord[] = [];
  for (const node of Object.values(doc.nodes)) if (node.svg) node.svg = cleanSvgMarkup(node.svg, found);
  const known = new Set(doc.keyframes.map((k) => k.name));
  for (const k of found) {
    if (known.has(k.name)) continue;
    known.add(k.name);
    doc.keyframes.push(k);
  }
  return doc;
}
