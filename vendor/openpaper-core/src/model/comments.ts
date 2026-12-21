import type { CommentMessage, CommentThread, PaperDocument } from './types.ts';

/** The person using this OpenPaper, as a comment author. */
export const LOCAL_USER_ID = 'local-user';

export function visibleMessages(t: CommentThread): CommentMessage[] {
  return t.messages.filter((m) => !m.deletedAt);
}

/** A thread shows (on the canvas, in the panel, to agents) until it is deleted or its last message is. */
export function isThreadVisible(t: CommentThread): boolean {
  return !t.deletedAt && visibleMessages(t).length > 0;
}

export function visibleThreads(doc: Pick<PaperDocument, 'comments'>): CommentThread[] {
  return Object.values(doc.comments).filter(isThreadVisible);
}
