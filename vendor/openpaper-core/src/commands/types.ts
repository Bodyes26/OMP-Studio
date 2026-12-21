import type { NewNode } from '../model/ops.ts';
import type { TextRun, TokenType } from '../model/types.ts';
import type { StyleInput } from '../editing/styles.ts';

/**
 * Edits the editor UI sends to the server. Each runs one of the core edits that MCP tools use too, so a change
 * made on the canvas and the same change made by an agent end in the same records.
 */
export type EditorCommand =
  | { type: 'createNodes'; parentId: string; index?: number; nodes: NewNode[] }
  /**
   * keepLayout: pasting onto the canvas keeps the layers' relative positions (left/top) as one group.
   * at: put the pasted layers at this position in the parent (paste on top of a selection).
   * replaceIds: each of these layers is replaced by a copy of the pasted layers, in its place.
   */
  | {
      type: 'insertHtml';
      parentId: string;
      index?: number;
      html: string;
      keepLayout?: boolean;
      at?: { x: number; y: number };
      replaceIds?: string[];
    }
  | { type: 'updateStyles'; updates: Array<{ nodeIds: string[]; styles: StyleInput }> }
  /** Shader layers: apply a preset (its background becomes the fill) and/or patch params (null removes). */
  | { type: 'setShaderProps'; nodeIds: string[]; preset?: string; patch?: Record<string, unknown> }
  /** Remember the animation time a shader is showing (not undoable). */
  | { type: 'setShaderFrame'; frames: Record<string, number> }
  /** runs: rich text (text runs with inline styles); without them the node becomes plain `text`. */
  | { type: 'setText'; nodeId: string; text: string; runs?: TextRun[] }
  | { type: 'rename'; nodeId: string; name: string }
  | { type: 'delete'; nodeIds: string[] }
  /** styles: applied to the layer once it has moved (its spot in the new parent, say). */
  | { type: 'move'; moves: Array<{ nodeId: string; parentId: string; index?: number; styles?: StyleInput }> }
  /** place: per source id, where its copy goes (child index, styles such as a drop position) instead of the default spot. */
  | {
      type: 'duplicate';
      nodeIds: string[];
      offset?: { x: number; y: number };
      place?: Record<string, { index?: number; styles?: StyleInput }>;
    }
  | { type: 'setFlags'; nodeIds: string[]; isVisible?: boolean; isLocked?: boolean }
  /** Video and Lottie layers: loop (false plays once) and speed (1 = normal). */
  | { type: 'setPlayback'; nodeIds: string[]; loop?: boolean; speed?: number }
  /** Wrap layers in a new frame. styles are applied to the frame; ordered keeps nodeIds order inside it (else layer order). */
  | { type: 'group'; nodeIds: string[]; label?: string; styles?: StyleInput; ordered?: boolean }
  | { type: 'ungroup'; nodeIds: string[] }
  | { type: 'createPage'; name?: string }
  | { type: 'updatePage'; pageId: string; name?: string; icon?: string | null; canvasColor?: string | null }
  /** A page with everything on it, or a divider. */
  | { type: 'deletePage'; pageId: string }
  | { type: 'duplicatePage'; pageId: string }
  | { type: 'addDivider'; afterId?: string }
  | { type: 'createToken'; token: { type: TokenType; name: string; value: string } }
  /** `name`: the token's CSS variable name (`--brand`). */
  | { type: 'updateToken'; name: string; value?: string; newName?: string }
  | { type: 'deleteToken'; name: string }
  | { type: 'renameFile'; name: string }
  | { type: 'createComment'; pageId: string; nodeId: string | null; position: { x: number; y: number }; text: string }
  | { type: 'replyComment'; threadId: string; text: string }
  | { type: 'setCommentStatus'; threadId: string; status: 'open' | 'resolved' };

/** What each command answers (commands not listed answer `{}`). */
export interface CommandResults {
  createNodes: { ids: string[] };
  insertHtml: { ids: string[] };
  duplicate: { ids: string[] };
  group: { ids: string[] };
  ungroup: { ids: string[] };
  createPage: { pageId: string };
  duplicatePage: { pageId: string };
  createComment: { threadId: string };
}

export type CommandResult<C extends EditorCommand = EditorCommand> = C['type'] extends keyof CommandResults ? CommandResults[C['type']] : Record<string, never>;
