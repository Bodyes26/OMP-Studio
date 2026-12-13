/** Righe condivise fra la colonna Git e i suoi componenti. */
export interface CommitFileRow {
	path: string;
	status: string;
	insertions: number | null;
	deletions: number | null;
}

export interface CommitInfo {
	hash: string;
	short: string;
	author: string;
	time: number;
	subject: string;
	files: CommitFileRow[];
}
