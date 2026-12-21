import type { Transaction } from '../model/transaction.ts';

/** A file or folder name as stored: trimmed, at most 500 characters ("" when nothing is left). */
export function cleanResourceName(name: string | undefined): string {
  return (name ?? '').trim().slice(0, 500);
}

/** Rename the open file. An empty name keeps the current one. Returns the name it has now. */
export function renameFile(tx: Transaction, name: string): string {
  const clean = cleanResourceName(name);
  if (clean && clean !== tx.fileName) tx.setName(clean);
  return clean || tx.fileName;
}
