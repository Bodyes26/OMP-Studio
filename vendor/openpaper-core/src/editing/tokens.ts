import { parse as parseColor } from 'culori';
import { cleanSvgMarkup } from '../html/svg.ts';
import { nextTokenId } from '../model/ids.ts';
import { OpError } from '../model/ops.ts';
import type { Transaction } from '../model/transaction.ts';
import type { TokenRecord, TokenType } from '../model/types.ts';
import { resolveTokenValue, tokenCssName } from '../tokens/tokens.ts';

/**
 * Token edits. Tokens are CSS variables; a value is checked for its type before it is stored, an alias may not
 * form a cycle, and deleting or renaming a token rewrites every reference to it (styles, SVG drawings, other
 * tokens), so no layer is left pointing at a variable that no longer exists.
 */

const SIZE_TYPES = new Set<TokenType>(['breakpoint', 'container', 'fontSize', 'letterSpacing', 'lineHeight', 'radius', 'spacing']);
const PX_TYPES = new Set<TokenType>(['breakpoint', 'container', 'fontSize', 'letterSpacing', 'radius', 'spacing']);
const NUMERIC = /^-?\d*\.?\d+$/;
const ALIAS = /^\s*var\(\s*(--[A-Za-z0-9_-]+)\s*\)\s*$/;

/** A token's stored name: the CSS variable name without its leading `--`. */
export function tokenName(name: string): string {
  return name.trim().replace(/^--/, '');
}

/** Check a token value for its type. Returns the stored CSS value; throws OpError when it isn't valid. */
export function parseTokenValue(type: TokenType, raw: string | number, all: readonly TokenRecord[], selfName?: string): string {
  const invalid = () => new OpError(`Invalid value "${raw}" for token type "${type}".`);
  if (typeof raw === 'string') {
    const alias = ALIAS.exec(raw);
    if (alias) {
      const target = all.find((t) => tokenCssName(t) === alias[1]);
      if (!target) throw invalid();
      const compatible = target.type === type || (SIZE_TYPES.has(type) && /^-?\d*\.?\d+px$/.test(resolveTokenValue(target.value, all)));
      if (!compatible) throw invalid();
      if (selfName) {
        let cursor: TokenRecord | undefined = target;
        for (let guard = 0; cursor && guard < 64; guard++) {
          if (tokenCssName(cursor) === selfName) throw new OpError(`Circular token reference "${raw}".`);
          const nextName: string | undefined = ALIAS.exec(cursor.value)?.[1];
          cursor = nextName ? all.find((t) => tokenCssName(t) === nextName) : undefined;
        }
      }
      return `var(${alias[1]})`;
    }
  }
  const s = String(raw).trim();
  // Never part of a CSS value; a value that holds them could break out of the style it is written into.
  if (/[<>{};]/.test(s)) throw invalid();
  switch (type) {
    case 'color':
      if (parseColor(s)) return s;
      throw invalid();
    case 'fontWeight':
      if (NUMERIC.test(s)) return String(Number(s));
      break;
    case 'lineHeight':
      if (typeof raw === 'number' || NUMERIC.test(s)) return `${Math.round(Number(s) * 100 * 1000) / 1000}%`;
      break;
    case 'opacity': {
      let n: number | null = null;
      if (typeof raw === 'number' || NUMERIC.test(s)) n = Number(s);
      else if (/^-?\d*\.?\d+%$/.test(s)) n = Number(s.slice(0, -1)) / 100;
      if (n === null || !Number.isFinite(n)) throw invalid();
      return `${Math.round(Math.min(1, Math.max(0, n)) * 100 * 1000) / 1000}%`;
    }
    default:
      if (PX_TYPES.has(type) && (typeof raw === 'number' || NUMERIC.test(s))) return `${Number(s)}px`;
  }
  if (!s) throw invalid();
  return s;
}

/** Replace `var(--from)` with `to(match)` across layer styles, SVG drawings and other tokens. */
function rewriteRefs(tx: Transaction, tokens: TokenRecord[], from: string, to: (match: string) => string): TokenRecord[] {
  const re = new RegExp(`var\\(\\s*${from.replace(/[-]/g, '\\-')}\\s*(?:,[^)]*)?\\)`, 'g');
  for (const node of [...tx.allNodes()]) {
    let changed = false;
    const styles = { ...node.styles };
    for (const [k, v] of Object.entries(styles)) {
      if (!v.includes(from)) continue;
      const next = v.replace(re, (m) => to(m));
      if (next !== v) {
        styles[k] = next;
        changed = true;
      }
    }
    const svg = node.svg?.includes(from) ? node.svg.replace(re, (m) => to(m)) : node.svg;
    if (changed || svg !== node.svg) {
      tx.updateNode(node.id, (n) => {
        n.styles = styles;
        // A value inlined into markup is cleaned like any other SVG (a quote in it could open an attribute).
        if (svg !== undefined) n.svg = svg === node.svg ? svg : cleanSvgMarkup(svg);
      });
    }
  }
  return tokens.map((t) => (t.value.includes(from) ? { ...t, value: t.value.replace(re, (m) => to(m)) } : t));
}

/** Add a token at the end of its type's group. A token with the same name and value already there is kept. */
export function createToken(tx: Transaction, input: { type: TokenType; name: string; value: string | number }): TokenRecord {
  const tokens = [...tx.getTokens()];
  const name = tokenName(input.name);
  if (!name) throw new OpError('A token needs a name.');
  const cssName = tokenCssName({ name });
  const value = parseTokenValue(input.type, input.value, tokens, cssName);
  const same = tokens.find((t) => tokenCssName(t) === cssName);
  if (same) {
    if (same.type === input.type && same.value === value) return same;
    throw new OpError(`${cssName} already exists: change its value instead.`);
  }
  const token: TokenRecord = { id: nextTokenId(tokens), type: input.type, name, value };
  let at = tokens.length;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i]!.type === input.type) {
      at = i + 1;
      break;
    }
  }
  tokens.splice(at, 0, token);
  tx.setTokens(tokens);
  return token;
}

/** Change a token's value and/or name (references follow a rename). Returns the token as it is now. */
export function updateToken(tx: Transaction, cssName: string, patch: { value?: string | number; newName?: string }): TokenRecord {
  let tokens = [...tx.getTokens()];
  const token = tokens.find((t) => tokenCssName(t) === cssName);
  if (!token) throw new OpError(`Token not found: "${cssName}". No token has that CSS variable name.`);
  let next: TokenRecord = { ...token };
  if (patch.value !== undefined) next.value = parseTokenValue(token.type, patch.value, tokens, cssName);
  if (patch.newName !== undefined) {
    const name = tokenName(patch.newName);
    if (!name) throw new OpError('A token needs a name.');
    next = { ...next, name };
    const newCss = tokenCssName(next);
    if (newCss !== cssName) {
      if (tokens.some((t) => t.id !== token.id && tokenCssName(t) === newCss)) throw new OpError(`${newCss} already exists.`);
      tokens = rewriteRefs(tx, tokens, cssName, (m) => m.replace(cssName, newCss));
    }
  }
  tokens = tokens.map((t) => (t.id === token.id ? next : t));
  tx.setTokens(tokens);
  return next;
}

/** Delete a token; every reference to it becomes its value. */
export function deleteToken(tx: Transaction, cssName: string): void {
  const tokens = tx.getTokens();
  const token = tokens.find((t) => tokenCssName(t) === cssName);
  if (!token) throw new OpError(`Token not found: "${cssName}". No token has that CSS variable name.`);
  const literal = resolveTokenValue(token.value, tokens);
  tx.setTokens(rewriteRefs(tx, tokens.filter((t) => t.id !== token.id), cssName, () => literal));
}
