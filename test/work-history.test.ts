/**
 * RAM-023: lo storico per lavoro collega sessioni e commit solo con le fonti
 * esplicite del Diario (id brevi o completi), senza vicinanza temporale.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkHistory, matchesCommitQuery, matchesWorkQuery } from '../src/lib/components/workHistory.ts';
import type { DiaryEntry } from '../src/lib/projectDocs/projectDocs.ts';
import type { SessionEntry } from '../src/lib/agent/sessionsList.ts';
import type { CommitInfo } from '../src/lib/components/git/types.ts';

function session(id: string, overrides: Partial<SessionEntry> = {}): SessionEntry {
	return {
		id,
		title: `Titolo ${id}`,
		prompt: `Prompt ${id}`,
		created_at: 1_800_000_000,
		...overrides
	};
}

function commit(hash: string, subject: string, overrides: Partial<CommitInfo> = {}): CommitInfo {
	return {
		hash,
		short: hash.slice(0, 7),
		author: 'Tizio',
		time: 1_800_000_000,
		subject,
		files: [],
		...overrides
	};
}

const entries: DiaryEntry[] = [
	{
		date: '2026-12-19',
		text: 'Primo lavoro sul composer',
		sources: [
			{ kind: 'sessione', id: 'aaaa1111', label: 'sessione aaaa1111' },
			{ kind: 'sessione', id: 'bbbb2222', label: 'sessione bbbb2222' }
		]
	},
	{
		date: '2026-12-20',
		text: 'Storico per lavoro',
		sources: [
			{ kind: 'sessione', id: 'aaaa1111', label: 'sessione aaaa1111' },
			{ kind: 'commit', id: 'abc1234', label: 'commit abc1234' }
		]
	},
	{
		date: '2026-12-20',
		text: 'Senza fonti',
		sources: []
	}
];

const sessions = [session('aaaa1111ffff0000', { title: 'Unire Git e sessioni' }), session('bbbb2222eeee0000')];
const commits = [commit('abc1234def5678abc1234def5678abc1234def5', 'Storico e commit condiviso')];

describe('RAM-023: storico per lavoro', () => {
	it('collega una sessione a due lavori e un lavoro a piu sessioni', () => {
		const index = buildWorkHistory({ entries, sessions, commits, hasGit: true });
		assert.equal(index.works.length, 3);
		const latest = index.works.find((work) => work.text === 'Storico per lavoro');
		assert.ok(latest);
		assert.deepEqual(latest.sessions.map((link) => link.entry?.id), ['aaaa1111ffff0000']);
		assert.equal(latest.commits[0].hash, commits[0].hash);
		assert.equal(latest.commits[0].subject, 'Storico e commit condiviso');

		const shared = index.worksBySession['aaaa1111ffff0000'];
		assert.deepEqual(shared.map((work) => work.text).sort(), ['Primo lavoro sul composer', 'Storico per lavoro'].sort());

		const first = index.works.find((work) => work.text === 'Primo lavoro sul composer');
		assert.deepEqual(first?.sessions.map((link) => link.entry?.id), ['aaaa1111ffff0000', 'bbbb2222eeee0000']);
	});

	it('dal commit si risalgono i lavori e tutte le sessioni che li attraversano', () => {
		const index = buildWorkHistory({ entries, sessions, commits, hasGit: true });
		const item = index.commits.find((entry) => entry.hash === commits[0].hash);
		assert.ok(item);
		assert.deepEqual(item.works.map((work) => work.text), ['Storico per lavoro']);
		assert.deepEqual(item.sessions.map((link) => link.entry?.id), ['aaaa1111ffff0000']);
	});

	it('una sessione non citata non finisce nei lavori e un lavoro senza fonti resta vuoto', () => {
		const extra = [session('cccc3333dddd0000'), ...sessions];
		const index = buildWorkHistory({ entries, sessions: extra, commits, hasGit: true });
		const bare = index.works.find((work) => work.text === 'Senza fonti');
		assert.deepEqual(bare?.sessions, []);
		assert.deepEqual(bare?.commits, []);
		assert.equal(index.worksBySession['cccc3333dddd0000'], undefined);
	});

	it('un commit non citato non acquista lavori per vicinanza temporale', () => {
		const other = commit('9999999aaaaaaa9999999aaaaaaa9999999aaaaaa', 'Stesso giorno');
		const index = buildWorkHistory({ entries, sessions, commits: [...commits, other], hasGit: true });
		const item = index.commits.find((entry) => entry.hash === other.hash);
		assert.ok(item);
		assert.deepEqual(item.works, []);
		assert.deepEqual(item.sessions, []);
	});

	it('senza Diario restano i commit e le sessioni accessibili', () => {
		const index = buildWorkHistory({ entries: [], sessions, commits, hasGit: true });
		assert.deepEqual(index.works, []);
		assert.equal(index.commits.length, 1);
		assert.deepEqual(index.commits[0].works, []);
	});

	it('senza Git non inventa commit ma conserva il collegamento alla sessione', () => {
		const index = buildWorkHistory({ entries, sessions, commits: [], hasGit: false });
		const latest = index.works.find((work) => work.text === 'Storico per lavoro');
		assert.equal(latest?.sessions[0].entry?.id, 'aaaa1111ffff0000');
		assert.equal(latest?.commits[0].hash, 'abc1234');
		assert.equal(latest?.commits[0].commit, null);
		assert.deepEqual(index.commits, []);
	});

	it('un commit citato ma fuori elenco resta apribile con l id breve', () => {
		const index = buildWorkHistory({ entries, sessions, commits: [], hasGit: true });
		assert.equal(index.commits.length, 1);
		assert.equal(index.commits[0].hash, 'abc1234');
		assert.equal(index.commits[0].subject, '');
		assert.deepEqual(index.commits[0].works.map((work) => work.text), ['Storico per lavoro']);
	});

	it('ordina i lavori dal piu recente e a pari data dall ultimo scritto', () => {
		const index = buildWorkHistory({ entries, sessions, commits, hasGit: true });
		assert.deepEqual(index.works.map((work) => work.text), [
			'Senza fonti',
			'Storico per lavoro',
			'Primo lavoro sul composer'
		]);
	});

	it('raggruppa le voci con lo stesso marcatore esplicito e unisce le fonti', () => {
		const tagged: DiaryEntry[] = [
			{
				date: '2026-12-18',
				text: '[lavoro Composer della chat] prima parte',
				sources: [{ kind: 'sessione', id: 'aaaa1111', label: 'sessione aaaa1111' }]
			},
			{
				date: '2026-12-20',
				text: '[work Composer della chat] seconda parte',
				sources: [{ kind: 'commit', id: 'abc1234', label: 'commit abc1234' }]
			},
			{
				date: '2026-12-20',
				text: 'Voce libera senza marcatore',
				sources: [{ kind: 'sessione', id: 'bbbb2222', label: 'sessione bbbb2222' }]
			}
		];
		const index = buildWorkHistory({ entries: tagged, sessions, commits, hasGit: true });
		assert.equal(index.works.length, 2);
		const grouped = index.works.find((work) => work.text === 'Composer della chat');
		assert.ok(grouped);
		assert.equal(grouped.text.includes('[work'), false);
		assert.equal(grouped.date, '2026-12-20');
		assert.deepEqual(grouped.sessions.map((link) => link.entry?.id), ['aaaa1111ffff0000']);
		assert.deepEqual(grouped.commits.map((link) => link.hash), [commits[0].hash]);
		assert.equal(grouped.detail, 'seconda parte');
		assert.equal(index.worksBySession['aaaa1111ffff0000'].length, 1);
		assert.deepEqual(index.commits[0].works.map((work) => work.text), ['Composer della chat']);
		assert.ok(index.works.some((work) => work.text === 'Voce libera senza marcatore'));
	});

	it('accetta id interi e lascia non risolte le sessioni mancanti senza inventare un id', () => {
		const full: DiaryEntry[] = [
			{
				date: '2026-12-20',
				text: 'Lavoro con id interi',
				sources: [
					{ kind: 'sessione', id: 'aaaa1111ffff0000', label: 'sessione aaaa1111ffff0000' },
					{ kind: 'sessione', id: 'dddd4444', label: 'sessione dddd4444' },
					{ kind: 'commit', id: commits[0].hash, label: `commit ${commits[0].hash}` }
				]
			}
		];
		const index = buildWorkHistory({ entries: full, sessions, commits, hasGit: true });
		const work = index.works[0];
		assert.equal(work.sessions[0].entry?.id, 'aaaa1111ffff0000');
		assert.equal(work.sessions[1].entry, null);
		assert.equal(work.sessions[1].id, 'dddd4444');
		assert.equal(work.commits[0].hash, commits[0].hash);
		assert.equal(work.commits[0].subject, 'Storico e commit condiviso');
	});

	it('la ricerca comune trova lavori e commit tramite testi e collegamenti espliciti', () => {
		const index = buildWorkHistory({ entries, sessions, commits, hasGit: true });
		const work = index.works.find((entry) => entry.text === 'Storico per lavoro');
		assert.ok(work);
		assert.equal(matchesWorkQuery(work, 'unire git'), true, 'trova il titolo della sessione collegata');
		assert.equal(matchesWorkQuery(work, 'abc123'), true, 'trova l hash del commit collegato');
		assert.equal(matchesWorkQuery(work, 'composer'), false);

		const item = index.commits[0];
		assert.equal(matchesCommitQuery(item, 'storico per lavoro'), true);
		assert.equal(matchesCommitQuery(item, 'unire git'), true);
		assert.equal(matchesCommitQuery(item, 'inesistente'), false);
	});
});
