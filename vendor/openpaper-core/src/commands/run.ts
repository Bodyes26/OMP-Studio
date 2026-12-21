import { insertHtml, type HtmlSource } from '../editing/html.ts';
import { deleteLayers, duplicateLayer, groupLayers, moveLayer, renameLayer, setLayerFlags, setPlayback, setText, ungroupLayers } from '../editing/layers.ts';
import { addComment, localAuthor, replyToComment, setCommentStatus } from '../editing/comments.ts';
import { renameFile } from '../editing/file.ts';
import { addDivider, createPage, deletePage, duplicatePage, updatePage } from '../editing/pages.ts';
import { placer, type Box, type Placer } from '../editing/placement.ts';
import { setShaderFrames, updateShader } from '../editing/shaders.ts';
import { applyStyles } from '../editing/styles.ts';
import { createToken, deleteToken, updateToken } from '../editing/tokens.ts';
import { createSubtree } from '../model/ops.ts';
import { pageIdOfNode, pageRootOfNode } from '../model/tree.ts';
import type { Transaction } from '../model/transaction.ts';
import type { CommandResult, EditorCommand } from './types.ts';

/** What a command may need from outside the document. */
export interface CommandContext {
  /** Pasted HTML's images and media, resolved before the transaction (insertHtml). */
  html?: Omit<HtmlSource, 'html'>;
  /** The local user's name, for comments. */
  userName: string;
  /** The part of a page the user is looking at, so new layers land in view. */
  viewportFor?: (pageId: string) => Box | null;
}

type Spec<C extends EditorCommand> = {
  /** How the change shows in undo history ("Undo Paste"). */
  label: string | ((cmd: C) => string);
  /** Not on the undo stack (progress the user didn't make as an edit). */
  undoable?: false;
  run(tx: Transaction, cmd: C, ctx: CommandContext): CommandResult<C>;
};

type Specs = { [T in EditorCommand['type']]: Spec<Extract<EditorCommand, { type: T }>> };

/** Places layers new on the canvas that `nodeId` is on, in the part of the page the user sees. */
function canvasPlacer(tx: Transaction, nodeId: string, ctx: CommandContext): Placer | undefined {
  const root = pageRootOfNode(tx, nodeId);
  if (!root) return undefined;
  const pageId = pageIdOfNode(tx, root.id);
  return placer(tx, root.id, { viewport: pageId ? ctx.viewportFor?.(pageId) : null });
}

const COMMANDS: Specs = {
  createNodes: {
    label: 'Create',
    run: (tx, cmd) => ({ ids: cmd.nodes.map((node, i) => createSubtree(tx, cmd.parentId, node, cmd.index === undefined ? undefined : cmd.index + i).id) }),
  },
  insertHtml: {
    label: 'Paste',
    run(tx, cmd, ctx) {
      const src = { html: cmd.html, ...ctx.html };
      // Paste to replace: every target gets its own copy, in its slot and position.
      if (cmd.replaceIds?.length) {
        const ids = cmd.replaceIds.filter((id) => tx.getNode(id)?.parentId).flatMap((id) => insertHtml(tx, src, { replace: id }, { keyframes: 'rename' }).topLevelIds);
        return { ids };
      }
      const result = insertHtml(tx, src, { into: cmd.parentId, index: cmd.index }, {
        // Pasted animations never change the ones already in this file.
        keyframes: 'rename',
        placer: canvasPlacer(tx, cmd.parentId, ctx),
        keepLayout: cmd.keepLayout,
        at: cmd.at,
      });
      return { ids: result.topLevelIds };
    },
  },
  updateStyles: {
    label: 'Edit styles',
    run(tx, cmd) {
      for (const u of cmd.updates) for (const id of u.nodeIds) applyStyles(tx, id, u.styles);
      return {};
    },
  },
  setShaderProps: {
    label: 'Edit shader',
    run(tx, cmd) {
      for (const id of cmd.nodeIds) updateShader(tx, id, { preset: cmd.preset, params: cmd.patch });
      return {};
    },
  },
  setShaderFrame: {
    label: 'Shader frame',
    undoable: false,
    run(tx, cmd) {
      setShaderFrames(tx, cmd.frames);
      return {};
    },
  },
  setText: {
    label: 'Edit text',
    run(tx, cmd) {
      setText(tx, cmd.nodeId, cmd.runs?.length ? { runs: cmd.runs } : { text: cmd.text });
      return {};
    },
  },
  rename: {
    label: 'Rename',
    run(tx, cmd) {
      renameLayer(tx, cmd.nodeId, cmd.name);
      return {};
    },
  },
  delete: {
    label: 'Delete',
    run(tx, cmd) {
      deleteLayers(tx, cmd.nodeIds);
      return {};
    },
  },
  move: {
    label: 'Move',
    run(tx, cmd) {
      for (const m of cmd.moves) {
        moveLayer(tx, m.nodeId, { parentId: m.parentId, index: m.index });
        if (m.styles) applyStyles(tx, m.nodeId, m.styles);
      }
      return {};
    },
  },
  duplicate: {
    label: 'Duplicate',
    run(tx, cmd, ctx) {
      const ids: string[] = [];
      const placers = new Map<string, Placer | undefined>();
      for (const id of cmd.nodeIds) {
        const src = tx.getNode(id);
        if (!src?.parentId) continue;
        const place = cmd.place?.[id];
        if (!placers.has(src.parentId)) placers.set(src.parentId, canvasPlacer(tx, src.parentId, ctx));
        ids.push(duplicateLayer(tx, id, { index: place?.index, styles: place?.styles, offset: cmd.offset, placer: placers.get(src.parentId) }).rootId);
      }
      return { ids };
    },
  },
  setFlags: {
    label: 'Change visibility',
    run(tx, cmd) {
      for (const id of cmd.nodeIds) setLayerFlags(tx, id, { isVisible: cmd.isVisible, isLocked: cmd.isLocked });
      return {};
    },
  },
  setPlayback: {
    label: 'Change playback',
    run(tx, cmd) {
      for (const id of cmd.nodeIds) setPlayback(tx, id, { loop: cmd.loop, speed: cmd.speed });
      return {};
    },
  },
  group: {
    label: 'Group',
    run: (tx, cmd) => ({ ids: [groupLayers(tx, cmd.nodeIds, { label: cmd.label, styles: cmd.styles, ordered: cmd.ordered })] }),
  },
  ungroup: {
    label: 'Ungroup',
    run: (tx, cmd) => ({ ids: ungroupLayers(tx, cmd.nodeIds) }),
  },
  createPage: {
    label: 'Add page',
    run: (tx, cmd) => ({ pageId: createPage(tx, { name: cmd.name }).id }),
  },
  updatePage: {
    label: 'Edit page',
    run(tx, cmd) {
      updatePage(tx, cmd.pageId, { name: cmd.name, icon: cmd.icon, canvasColor: cmd.canvasColor });
      return {};
    },
  },
  deletePage: {
    label: 'Delete page',
    run(tx, cmd) {
      deletePage(tx, cmd.pageId);
      return {};
    },
  },
  duplicatePage: {
    label: 'Duplicate page',
    run: (tx, cmd) => ({ pageId: duplicatePage(tx, cmd.pageId).id }),
  },
  addDivider: {
    label: 'Add divider',
    run(tx, cmd) {
      addDivider(tx, cmd.afterId);
      return {};
    },
  },
  createToken: {
    label: 'Add token',
    run(tx, cmd) {
      createToken(tx, cmd.token);
      return {};
    },
  },
  updateToken: {
    label: 'Edit token',
    run(tx, cmd) {
      updateToken(tx, cmd.name, { value: cmd.value, newName: cmd.newName });
      return {};
    },
  },
  deleteToken: {
    label: 'Delete token',
    run(tx, cmd) {
      deleteToken(tx, cmd.name);
      return {};
    },
  },
  renameFile: {
    label: 'Rename file',
    run(tx, cmd) {
      renameFile(tx, cmd.name);
      return {};
    },
  },
  createComment: {
    label: 'Comment',
    run: (tx, cmd, ctx) => ({ threadId: addComment(tx, { pageId: cmd.pageId, nodeId: cmd.nodeId, position: cmd.position, text: cmd.text, author: localAuthor(ctx.userName) }) }),
  },
  replyComment: {
    label: 'Reply',
    run(tx, cmd, ctx) {
      replyToComment(tx, cmd.threadId, cmd.text, localAuthor(ctx.userName));
      return {};
    },
  },
  setCommentStatus: {
    label: (cmd) => (cmd.status === 'resolved' ? 'Resolve comment' : 'Reopen comment'),
    run(tx, cmd) {
      setCommentStatus(tx, cmd.threadId, cmd.status);
      return {};
    },
  },
};

function specOf<C extends EditorCommand>(cmd: C): Spec<C> {
  return COMMANDS[cmd.type as C['type']] as unknown as Spec<C>;
}

export function commandLabel(cmd: EditorCommand): string {
  const { label } = specOf(cmd);
  return typeof label === 'string' ? label : label(cmd);
}

export function isUndoable(cmd: EditorCommand): boolean {
  return specOf(cmd).undoable !== false;
}

/** Run an editor command inside a transaction. */
export function runCommand<C extends EditorCommand>(tx: Transaction, cmd: C, ctx: CommandContext): CommandResult<C> {
  return specOf(cmd).run(tx, cmd, ctx);
}
