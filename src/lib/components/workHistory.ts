/**
 * Storico per lavoro (RAM-023): collega le voci del Diario alle sessioni e ai
 * commit che citano esplicitamente.
 *
 * Le relazioni vengono solo dalle fonti scritte nel Diario (`[sessione id]`,
 * `[commit sha]`): nessun abbinamento per vicinanza temporale. Le fonti del
 * Diario usano l'id breve (8 caratteri per la sessione, 7 per il commit),
 * quindi il confronto accetta i prefissi.
 */
import type { SessionEntry } from '../agent/sessionsList.ts';
import type { DiaryEntry } from '../projectDocs/projectDocs.ts';
import type { CommitInfo } from './git/types.ts';

export interface HistorySessionRow {
	entry: SessionEntry;
	machineId?: string;
}

export type HistorySessionSource = SessionEntry | HistorySessionRow;

export interface WorkSessionLink {
	/** Id completo se la sessione e' nota, altrimenti l'id citato. */
	id: string;
	sourceId: string;
	entry: SessionEntry | null;
	machineId?: string;
}

export interface WorkCommitLink {
	/** Hash completo se il commit e' noto, altrimenti l'id citato. */
	hash: string;
	short: string;
	subject: string;
	time: number | null;
	commit: CommitInfo | null;
	sourceId: string;
}

export interface WorkItem {
	id: string;
	date: string;
	/** Titolo del lavoro (senza il marcatore `[lavoro ...]`/`[work ...]`). */
	text: string;
	/** Testo rimasto nella voce dopo il marcatore esplicito, se presente. */
	detail?: string;
	sessions: WorkSessionLink[];
	commits: WorkCommitLink[];
}

export interface CommitHistoryItem {
	hash: string;
	short: string;
	subject: string;
	author: string;
	time: number | null;
	commit: CommitInfo | null;
	works: WorkItem[];
	sessions: WorkSessionLink[];
}

export interface WorkHistoryIndex {
	/** Dalla voce piu' recente; a pari data, l'ultima scritta nel Diario. */
	works: WorkItem[];
	commits: CommitHistoryItem[];
	workById: Record<string, WorkItem>;
	/** Chiave: hash minuscolo. */
	commitByHash: Record<string, CommitHistoryItem>;
	/** Chiave: id sessione minuscolo (risolto o citato). */
	worksBySession: Record<string, WorkItem[]>;
}

function findSession(sourceId: string, sessions: readonly HistorySessionRow[]): HistorySessionRow | undefined {
	const needle = sourceId.trim().toLowerCase();
	if (!needle) return undefined;
	const exact = sessions.find((row) => row.entry.id.toLowerCase() === needle);
	if (exact) return exact;
	if (needle.length < 4) return undefined;
	return sessions.find((row) => row.entry.id.toLowerCase().startsWith(needle));
}

function findCommit(sourceId: string, commits: readonly CommitInfo[]): CommitInfo | undefined {
	const needle = sourceId.trim().toLowerCase();
	if (!needle) return undefined;
	const exact = commits.find(
		(commit) => commit.hash.toLowerCase() === needle || commit.short.toLowerCase() === needle
	);
	if (exact) return exact;
	if (needle.length < 4) return undefined;
	return commits.find((commit) => {
		const hash = commit.hash.toLowerCase();
		const short = commit.short.toLowerCase();
		return hash.startsWith(needle) || needle.startsWith(hash) || short.startsWith(needle) || needle.startsWith(short);
	});
}

function sessionLink(sourceId: string, sessions: readonly HistorySessionRow[]): WorkSessionLink {
	const row = findSession(sourceId, sessions);
	if (!row) return { id: sourceId, sourceId, entry: null };
	return { id: row.entry.id, sourceId, entry: row.entry, machineId: row.machineId };
}

const WORK_TAG_RE = /\[(?:lavoro|work)\s+([^\]]+)\]/gi;

/** `[lavoro Titolo]` / `[work Title]` raggruppa piu' voci sotto lo stesso titolo. */
function extractWorkTag(text: string): { title: string; detail: string } {
	let title = '';
	const detail = text
		.replace(WORK_TAG_RE, (_match, raw: string) => {
			const clean = raw.trim().replace(/\s+/g, ' ');
			if (!title && clean) title = clean;
			return '';
		})
		.replace(/\s+/g, ' ')
		.trim();
	return { title, detail };
}

function commitLink(sourceId: string, commits: readonly CommitInfo[]): WorkCommitLink {
	const commit = findCommit(sourceId, commits);
	if (!commit) {
		return { hash: sourceId, short: sourceId, subject: '', time: null, commit: null, sourceId };
	}
	return {
		hash: commit.hash,
		short: commit.short,
		subject: commit.subject,
		time: commit.time,
		commit,
		sourceId
	};
}

export function buildWorkHistory(input: {
	entries: readonly DiaryEntry[];
	sessions?: readonly HistorySessionSource[];
	commits?: readonly CommitInfo[];
	hasGit?: boolean;
}): WorkHistoryIndex {
	const sessions: HistorySessionRow[] = (input.sessions ?? []).map((row) =>
		'entry' in row ? row : { entry: row }
	);
	const commitList = input.commits ?? [];
	const hasGit = input.hasGit ?? false;

	const works: WorkItem[] = [];
	const byTitle = new Map<string, WorkItem>();
	// Il Diario e' in ordine cronologico: l'ultima voce scritta e' la piu' recente.
	for (let index = input.entries.length - 1; index >= 0; index--) {
		const entry = input.entries[index];
		const tagged = extractWorkTag(entry.text);
		let work: WorkItem;
		if (tagged.title) {
			const key = tagged.title.toLocaleLowerCase();
			const existing = byTitle.get(key);
			if (existing) {
				work = existing;
				if (!work.detail && tagged.detail) work.detail = tagged.detail;
			} else {
				work = {
					id: `work:${key}`,
					date: entry.date,
					text: tagged.title,
					detail: tagged.detail || undefined,
					sessions: [],
					commits: []
				};
				byTitle.set(key, work);
				works.push(work);
			}
		} else {
			work = {
				id: `${entry.date}#${index}`,
				date: entry.date,
				text: entry.text,
				sessions: [],
				commits: []
			};
			works.push(work);
		}
		for (const source of entry.sources) {
			if (source.kind === 'sessione') {
				const link = sessionLink(source.id, sessions);
				const key = link.id.toLowerCase();
				if (!work.sessions.some((existing) => existing.id.toLowerCase() === key)) work.sessions.push(link);
			} else if (source.kind === 'commit') {
				const link = commitLink(source.id, commitList);
				const key = link.hash.toLowerCase();
				if (!work.commits.some((existing) => existing.hash.toLowerCase() === key)) work.commits.push(link);
			}
		}
	}
	// Sort stabile: a pari data resta l'ordine inverso di scrittura.
	works.sort((left, right) => right.date.localeCompare(left.date));

	const commits: CommitHistoryItem[] = commitList.map((commit) => ({
		hash: commit.hash,
		short: commit.short,
		subject: commit.subject,
		author: commit.author,
		time: commit.time,
		commit,
		works: [],
		sessions: []
	}));
	const byHash = new Map<string, CommitHistoryItem>();
	for (const item of commits) byHash.set(item.hash.toLowerCase(), item);

	const synthetic = new Map<string, CommitHistoryItem>();
	const attach = (item: CommitHistoryItem, work: WorkItem) => {
		if (!item.works.some((existing) => existing.id === work.id)) item.works.push(work);
		for (const session of work.sessions) {
			const key = session.id.toLowerCase();
			if (!item.sessions.some((existing) => existing.id.toLowerCase() === key)) item.sessions.push(session);
		}
	};

	const worksBySession: Record<string, WorkItem[]> = {};
	for (const work of works) {
		for (const link of work.commits) {
			let item = byHash.get(link.hash.toLowerCase());
			if (!item && hasGit) {
				item = synthetic.get(link.hash.toLowerCase());
				if (!item) {
					item = {
						hash: link.hash,
						short: link.short,
						subject: link.subject,
						author: '',
						time: link.time,
						commit: null,
						works: [],
						sessions: []
					};
					synthetic.set(link.hash.toLowerCase(), item);
					commits.push(item);
				}
			}
			if (item) attach(item, work);
		}
		for (const link of work.sessions) {
			const key = link.id.toLowerCase();
			(worksBySession[key] ??= []).push(work);
		}
	}

	const workById: Record<string, WorkItem> = {};
	for (const work of works) workById[work.id] = work;
	const commitByHash: Record<string, CommitHistoryItem> = {};
	for (const item of commits) commitByHash[item.hash.toLowerCase()] = item;

	return { works, commits, workById, commitByHash, worksBySession };
}

export function matchesWorkQuery(work: WorkItem, query: string): boolean {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return true;
	const haystack = [
		work.text,
		work.detail ?? '',
		work.date,
		...work.sessions.flatMap((link) => [link.id, link.sourceId, link.entry?.title ?? '', link.entry?.prompt ?? '']),
		...work.commits.flatMap((link) => [link.hash, link.short, link.subject, link.sourceId])
	]
		.join(' ')
		.toLocaleLowerCase();
	return haystack.includes(needle);
}

export function matchesCommitQuery(item: CommitHistoryItem, query: string): boolean {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return true;
	const haystack = [
		item.hash,
		item.short,
		item.subject,
		item.author,
		...item.works.flatMap((work) => [work.text, work.detail ?? '']),
		...item.sessions.flatMap((link) => [link.id, link.sourceId, link.entry?.title ?? '', link.entry?.prompt ?? ''])
	]
		.join(' ')
		.toLocaleLowerCase();
	return haystack.includes(needle);
}
