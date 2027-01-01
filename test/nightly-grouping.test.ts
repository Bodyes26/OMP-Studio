import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	missingNightlyInstallers,
	nightlyPublicationDecision,
	PUBLISH_LOCK_WAIT_MS
} from '../scripts/publish-nightly.mjs';

const commit = 'abcdef0123456789abcdef0123456789abcdef01';
const otherCommit = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const completeChecksums = {
	'OMP.Studio_2.0.2-nightly.1_universal.dmg': 'dmg-hash',
	'OMP.Studio_2.0.2-nightly.1_x64-setup.exe': 'exe-hash'
};

describe('Raggruppamento delle Nightly (NLC-019, NLC-020)', () => {
	it('tabella di decisione: salta solo con commit contenuto e installer attesi', () => {
		const table: Array<{
			label: string;
			published: { version?: string; commit?: string; checksums?: Record<string, string> } | null;
			ancestor?: boolean;
			republish?: boolean;
			action: 'publish' | 'skip';
			reason: string;
		}> = [
			{ label: 'nessuna Nightly pubblicata', published: null, action: 'publish', reason: 'no-published' },
			{
				label: 'manifest senza commit',
				published: { version: '2.0.2-nightly.1', checksums: completeChecksums },
				action: 'publish',
				reason: 'no-published'
			},
			{
				label: 'stesso commit con installer macOS e Windows',
				published: { version: '2.0.2-nightly.1', commit, checksums: completeChecksums },
				action: 'skip',
				reason: 'same-commit'
			},
			{
				label: 'stesso commit senza installer Windows',
				published: {
					version: '2.0.2-nightly.1',
					commit,
					checksums: { 'OMP.Studio_2.0.2-nightly.1_universal.dmg': 'dmg-hash' }
				},
				action: 'publish',
				reason: 'missing-installers'
			},
			{
				label: 'stesso commit senza installer macOS',
				published: {
					version: '2.0.2-nightly.1',
					commit,
					checksums: { 'OMP.Studio_2.0.2-nightly.1_x64-setup.exe': 'exe-hash' }
				},
				action: 'publish',
				reason: 'missing-installers'
			},
			{
				label: 'stesso commit con solo Linux: non basta, mancano macOS e Windows',
				published: {
					version: '2.0.2-nightly.1',
					commit,
					checksums: { 'OMP.Studio_2.0.2-nightly.1_amd64.deb': 'deb-hash' }
				},
				action: 'publish',
				reason: 'missing-installers'
			},
			{
				label: 'stesso commit completo ma --republish',
				published: { version: '2.0.2-nightly.1', commit, checksums: completeChecksums },
				republish: true,
				action: 'publish',
				reason: 'republish'
			},
			{
				label: 'commit contenuto in un discendente completo',
				published: { version: '2.0.2-nightly.2', commit: otherCommit, checksums: completeChecksums },
				ancestor: true,
				action: 'skip',
				reason: 'contained'
			},
			{
				label: 'commit contenuto in un discendente incompleto',
				published: {
					version: '2.0.2-nightly.2',
					commit: otherCommit,
					checksums: { 'OMP.Studio_2.0.2-nightly.2_universal.dmg': 'dmg-hash' }
				},
				ancestor: true,
				action: 'publish',
				reason: 'missing-installers'
			},
			{
				label: 'commit piu\' recente di quello pubblicato',
				published: { version: '2.0.2-nightly.2', commit: otherCommit, checksums: completeChecksums },
				ancestor: false,
				action: 'publish',
				reason: 'not-contained'
			},
			{
				label: 'storia non imparentata',
				published: { version: '2.0.2-nightly.3', commit: otherCommit, checksums: completeChecksums },
				ancestor: false,
				action: 'publish',
				reason: 'not-contained'
			}
		];
		for (const row of table) {
			let calls = 0;
			const decision = nightlyPublicationDecision({
				commit,
				published: row.published,
				isAncestor: () => {
					calls++;
					return row.ancestor ?? false;
				},
				republish: row.republish ?? false
			});
			assert.equal(decision.action, row.action, row.label);
			assert.equal(decision.reason, row.reason, row.label);
			const shouldCheckAncestor = !row.republish && Boolean(row.published?.commit) && row.published?.commit !== commit;
			assert.equal(calls, shouldCheckAncestor ? 1 : 0, row.label);
			if (decision.action === 'skip') {
				assert.match(decision.message ?? '', /nessuna nuova pubblicazione/);
				assert.match(decision.message ?? '', /abcdef01/);
			}
			if (decision.reason === 'missing-installers') {
				assert.match(decision.message ?? '', /incompleta/);
				assert.match(decision.message ?? '', /si ripubblica/);
			}
		}
	});

	it('gli installer attesi sono macOS e Windows; Linux non blocca', () => {
		assert.deepEqual(missingNightlyInstallers({ checksums: completeChecksums }), []);
		assert.deepEqual(missingNightlyInstallers({
			checksums: { ...completeChecksums, 'OMP.Studio_2.0.2-nightly.1_amd64.deb': 'deb-hash' }
		}), []);
		assert.deepEqual(missingNightlyInstallers({ checksums: { 'x.dmg': 'a' } }), ['Windows']);
		assert.deepEqual(missingNightlyInstallers({ checksums: { 'x.exe': 'a' } }), ['macOS']);
		assert.deepEqual(missingNightlyInstallers({ checksums: {} }), ['macOS', 'Windows']);
		assert.deepEqual(missingNightlyInstallers(null), ['macOS', 'Windows']);
	});

	it('la seconda pubblicazione attende a lungo prima di rivalutare il lock', () => {
		assert.ok(PUBLISH_LOCK_WAIT_MS >= 30 * 60_000);
	});
});
