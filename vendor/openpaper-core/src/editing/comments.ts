import { isThreadVisible, LOCAL_USER_ID } from '../model/comments.ts';
import { ulid } from '../model/ids.ts';
import { OpError } from '../model/ops.ts';
import type { Transaction } from '../model/transaction.ts';
import type { CommentMessage, CommentThread } from '../model/types.ts';

/** Who writes a comment: the person using this OpenPaper (`LOCAL_USER_ID`), or an agent under an id of its own. */
export interface CommentAuthor {
  userId: string;
  displayName: string;
}

/** The person using this OpenPaper, shown under `userName`. */
export const localAuthor = (userName: string): CommentAuthor => ({ userId: LOCAL_USER_ID, displayName: userName });

function message(text: string, now: number, author: CommentAuthor): CommentMessage {
  return { id: ulid(), userId: author.userId, text, mentions: [], reactions: [], attachments: [], createdAt: now, updatedAt: now };
}

/** Remember the author's display name, so comment listings can show it. */
function signAs(tx: Transaction, author: CommentAuthor): void {
  if (tx.getUsers()[author.userId]?.displayName !== author.displayName) tx.putUser({ userId: author.userId, displayName: author.displayName });
}

function threadOf(tx: Transaction, id: string): CommentThread {
  const t = tx.getThread(id);
  if (!t || !isThreadVisible(t)) throw new OpError(`Comment thread not found: ${id}`);
  return t;
}

/** Start a thread pinned to a layer (or to the page, at a spot on the canvas). Returns its id. */
export function addComment(tx: Transaction, input: { pageId: string; nodeId: string | null; position: { x: number; y: number }; text: string; author: CommentAuthor }): string {
  const nodeId = input.nodeId ?? tx.getPage(input.pageId)?.rootId;
  if (!nodeId) throw new OpError('Page not found');
  if (!input.text.trim()) throw new OpError('A comment needs some text');
  signAs(tx, input.author);
  const now = Date.now();
  const id = ulid();
  tx.putThread({
    id,
    pageId: input.pageId,
    nodeId,
    xOffset: input.position.x,
    yOffset: input.position.y,
    status: 'open',
    userId: input.author.userId,
    messages: [message(input.text, now, input.author)],
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export function replyToComment(tx: Transaction, threadId: string, text: string, author: CommentAuthor): void {
  const t = threadOf(tx, threadId);
  if (!text.trim()) throw new OpError('A reply needs some text');
  signAs(tx, author);
  const now = Date.now();
  tx.putThread({ ...t, updatedAt: now, messages: [...t.messages, message(text, now, author)] });
}

export function setCommentStatus(tx: Transaction, threadId: string, status: 'open' | 'resolved'): void {
  const t = threadOf(tx, threadId);
  if (t.status !== status) tx.putThread({ ...t, status, updatedAt: Date.now() });
}
