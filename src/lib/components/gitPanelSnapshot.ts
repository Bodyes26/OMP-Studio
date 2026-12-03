/**
 * Ultimo stato Git letto per progetto e macchina (TM-6, D-TM4).
 *
 * Vive in memoria per la sessione di Studio: alla riapertura della scheda il
 * pannello disegna subito l'ultimo dato noto, attenuato, invece del vuoto.
 * La chiave include la macchina perche' due copie dello stesso progetto su
 * sistemi diversi possono avere lo stesso percorso.
 */

export interface GitPanelWorkingFile {
	path: string;
	status: string;
	insertions: number | null;
	deletions: number | null;
}

export interface GitPanelCommitFile {
	path: string;
	status: string;
	insertions: number | null;
	deletions: number | null;
}

export interface GitPanelCommit {
	hash: string;
	short: string;
	author: string;
	time: number;
	subject: string;
	files: GitPanelCommitFile[];
}

export interface GitPanelSnapshot {
	branch: string;
	branches: { name: string; current: boolean }[];
	workingFiles: GitPanelWorkingFile[];
	lastCommit: GitPanelCommit | null;
	commits: GitPanelCommit[];
	notRepo: boolean;
	savedAt: number;
}

const snapshots = new Map<string, GitPanelSnapshot>();

/** I percorsi delle copie remote usano il separatore della loro macchina. */
function foldPath(projectPath: string): string {
	return projectPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function gitPanelCacheKey(machine: string | undefined, projectPath: string): string {
	return `${machine ?? 'local'}\u0000${foldPath(projectPath)}`;
}

export function readGitPanelSnapshot(key: string): GitPanelSnapshot | null {
	return snapshots.get(key) ?? null;
}

export function writeGitPanelSnapshot(key: string, snapshot: Omit<GitPanelSnapshot, 'savedAt'>): GitPanelSnapshot {
	// Il chiamante passa stato reattivo: la cache di sessione conserva solo dati
	// semplici, non i proxy del componente che l'ha scritta.
	const stored: GitPanelSnapshot = {
		...(JSON.parse(JSON.stringify(snapshot)) as Omit<GitPanelSnapshot, 'savedAt'>),
		savedAt: Date.now()
	};
	snapshots.set(key, stored);
	return stored;
}

/** Solo per le prove: la cache e' di sessione e non ha altri consumatori. */
export function clearGitPanelSnapshots(): void {
	snapshots.clear();
}
