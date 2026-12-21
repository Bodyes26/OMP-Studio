import { cssUrls, normalizeStyleValue } from '../styles/css.ts';
import { normalizeNodeStyles, stripInertStyles } from '../styles/normalize.ts';
import { FREEFORM_DISPLAY } from '../model/layout.ts';
import { OpError } from '../model/ops.ts';
import { isGenerationUrl } from '../routes.ts';
import type { Transaction } from '../model/transaction.ts';

/** Style patch: `null` / `""` removes a property; numbers get `px` where CSS expects lengths. */
export type StyleInput = Record<string, string | number | null>;

/** The longhands a shorthand overrides. */
const FAMILIES: Record<string, string[]> = {
  padding: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'paddingBlock', 'paddingInline', 'paddingBlockStart', 'paddingBlockEnd', 'paddingInlineStart', 'paddingInlineEnd'],
  margin: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'marginBlock', 'marginInline'],
  gap: ['rowGap', 'columnGap'],
  borderRadius: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
  overflow: ['overflowX', 'overflowY'],
  inset: ['top', 'right', 'bottom', 'left'],
  border: [
    'borderWidth',
    'borderStyle',
    'borderColor',
    'borderTop',
    'borderRight',
    'borderBottom',
    'borderLeft',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderTopColor',
    'borderRightColor',
    'borderBottomColor',
    'borderLeftColor',
    'borderTopStyle',
    'borderRightStyle',
    'borderBottomStyle',
    'borderLeftStyle',
  ],
  background: ['backgroundColor', 'backgroundImage', 'backgroundSize', 'backgroundPosition', 'backgroundRepeat', 'backgroundClip', 'backgroundOrigin', 'backgroundAttachment'],
  transform: ['translate', 'rotate', 'scale'],
  whiteSpace: ['whiteSpaceCollapse', 'textWrapMode'],
  flex: ['flexGrow', 'flexShrink', 'flexBasis'],
  font: ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight'],
  outline: ['outlineWidth', 'outlineStyle', 'outlineColor'],
};

export interface StyleResult {
  /** Input properties that have no effect on this layer where it is (and were dropped). */
  ignored: string[];
  /** `paper-gen://` image URLs the new styles ask for (the caller starts the generations). */
  generations: string[];
}

/**
 * Merge a style patch into a layer, as a person or an agent restyles it: a shorthand replaces its longhands,
 * values are normalized, and properties that can't apply where the layer is are dropped.
 */
export function applyStyles(tx: Transaction, nodeId: string, input: StyleInput): StyleResult {
  const node = tx.getNode(nodeId);
  if (!node) throw new OpError(`Node not found: ${nodeId}`);
  if (node.component === 'PageRoot') throw new OpError('Cannot update styles on a page root node');
  const parent = node.parentId ? tx.getNode(node.parentId) : undefined;
  let ignored: string[] = [];
  tx.updateNode(nodeId, (n) => {
    const s = n.styles;
    for (const [prop, raw] of Object.entries(input)) {
      const value = normalizeStyleValue(prop, raw);
      const family = FAMILIES[prop] ?? [];
      for (const k of family) delete s[k];
      delete s[prop];
      // `transform: none` means "no transform": it clears translate/rotate/scale too.
      if (value !== null && !(prop === 'transform' && value === 'none')) s[prop] = value;
    }
    const normalized = normalizeNodeStyles(s, { isText: n.component === 'Text', isSvg: n.component === 'SVG', isReplaced: n.component === 'SVG' });
    const removed = stripInertStyles(normalized, parent?.component === 'PageRoot' ? FREEFORM_DISPLAY : parent?.styles.display, n.component === 'Text');
    ignored = removed.filter((k) => k in input);
    n.styles = normalized;
  });
  const generations = Object.values(input).flatMap((v) => (v === null ? [] : cssUrls(String(v)).filter(isGenerationUrl)));
  return { ignored, generations };
}
