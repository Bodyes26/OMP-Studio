/**
 * COM-006: il recupero esplicito di un'istantanea e' uno stato osservabile per
 * progetto, non un dialogo. Gli stessi comportamenti di T11-G3 restano: la
 * cartella registrata sparita riprova in quella attuale, l'errore del
 * ripristino resta visibile con il riferimento al suo posto, «Piu tardi»
 * riduce l'avviso e lo si riapre dalla scheda Git. Il backend e' iniettato:
 * la prova non tocca git ne' l'interfaccia.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	MISSING_DESTINATION,
	PendingRestoreStore,
	destinationFor,
	isMissingDestination,
	restoreEntry,
	restoreErrorText,
	type PendingRestoreReport,
	type PendingSnapshotInfo
} from '../src/lib/stores/pendingRestore.svelte.ts';

// Il ripristino riuscito scrive nel log di Studio, che rimanda lo scarico con
// un timer di finestra: qui basta che il timer esista, lo scarico non serve.
if (!('window' in globalThis)) {
	Object.assign(globalThis, { window: { setTimeout: () => 0 } });
}

const project = '/Users/me/dev/omp';
const recorded = '/Users/me/dev/omp-worktrees/wt-1';

function entry(overrides: Partial<PendingSnapshotInfo> = {}): PendingSnapshotInfo {
	return {
		reference: 'refs/studio/pending-restore/a1',
		commit: 'c1',
		base: 'b1',
		files: 2,
		paths: ['src/a.ts', 'src/b.ts'],
		operation: 'pull',
		branch: 'main',
		worktree: recorded,
		legacy: false,
		currentWorktree: false,
		...overrides
	};
}

function report(
	pending: PendingSnapshotInfo[],
	overrides: Partial<PendingRestoreReport> = {}
): PendingRestoreReport {
	return { applied: [], kept: [], elsewhere: [], notice: null, pending, ...overrides };
}

describe('Recupero esplicito delle istantanee (COM-006)', () => {
	it('una cartella registrata sparita riprova nella cartella attuale del progetto', async () => {
		const destinations: string[] = [];
		let attempts = 0;
		const result = await restoreEntry(project, entry(), {
			recover: async ({ destination }) => {
				destinations.push(destination);
				attempts += 1;
				if (attempts === 1) {
					throw new Error(`${MISSING_DESTINATION}La cartella di destinazione '${recorded}' non esiste`);
				}
				return report([], { applied: ['refs/studio/pending-restore/a1'] });
			}
		});

		assert.deepEqual(
			destinations,
			[recorded, project],
			'la prima prova usa la cartella registrata, la seconda quella attuale'
		);
		assert.deepEqual(result.applied, ['refs/studio/pending-restore/a1']);
	});

	it('un riferimento di un formato precedente si cerca nella cartella attuale', async () => {
		const calls: { destination: string; legacyReference: string }[] = [];
		const legacy = entry({ worktree: null, legacy: true });

		await restoreEntry(project, legacy, {
			recover: async ({ destination, legacyReference }) => {
				calls.push({ destination, legacyReference });
				return report([]);
			}
		});

		assert.deepEqual(calls, [{ destination: project, legacyReference: legacy.reference }]);
	});

	it('un errore del ripristino resta nell\'avviso e il riferimento non si consuma', async () => {
		let fail = true;
		const store = new PendingRestoreStore({
			read: async () => report([entry()]),
			recover: async () => {
				if (fail) {
					throw new Error('Ripristino non eseguito: conflitto su a.txt. Il riferimento è ancora lì.');
				}
				return report([], { applied: ['refs/studio/pending-restore/a1'] });
			}
		});

		await store.recover(project);
		const initial = store.forPath(project);
		assert.equal(initial?.status, 'idle');
		assert.equal(initial?.total, 1);

		const restoring = store.restore(project);
		assert.equal(store.forPath(project)?.status, 'restoring', 'lo stato e\' osservabile durante il lavoro');
		await restoring;

		const failed = store.forPath(project);
		assert.ok(failed, 'l\'avviso resta al suo posto');
		assert.equal(failed.status, 'error');
		assert.match(failed.error ?? '', /conflitto su a\.txt/);
		assert.equal(failed.pending.length, 1, 'il riferimento resta da recuperare');

		fail = false;
		await store.restore(project);
		assert.equal(store.forPath(project), null, 'riuscito, l\'avviso sparisce');
	});

	it('«Più tardi» riduce l\'avviso e la scheda Git lo riapre', async () => {
		const store = new PendingRestoreStore({
			read: async () => report([entry()]),
			recover: async () => report([])
		});
		await store.recover(project);
		assert.equal(store.isCollapsed(project), false);

		store.later(project);
		assert.equal(store.isCollapsed(project), true);
		assert.equal(store.forPath(project)?.collapsed, true);

		store.reopen(project);
		assert.equal(store.isCollapsed(project), false);
	});

	it('con più istantanee mostra «1 di N» e consuma quella proposta', async () => {
		const second = entry({ reference: 'refs/studio/pending-restore/b2', worktree: null });
		const store = new PendingRestoreStore({
			read: async () => report([entry(), second]),
			recover: async () => report([second])
		});

		await store.recover(project);
		const first = store.forPath(project);
		assert.equal(first?.index, 1);
		assert.equal(first?.total, 2);

		await store.restore(project);
		const next = store.forPath(project);
		assert.equal(next?.index, 1);
		assert.equal(next?.total, 1);
		assert.equal(next?.pending[0]?.reference, second.reference);
	});

	it('il recupero automatico non accende l\'avviso e si legge una volta per percorso', async () => {
		let reads = 0;
		const store = new PendingRestoreStore({
			read: async () => {
				reads += 1;
				return report([], { applied: ['refs/studio/pending-restore/a1'] });
			},
			recover: async () => report([])
		});

		await store.recover(project);
		await store.recover(project);

		assert.equal(reads, 1, 'una lettura per percorso e per avvio della finestra');
		assert.equal(store.forPath(project), null, 'niente da decidere, niente avviso');
	});

	it('la cartella registrata ha la precedenza, il progetto e\' il ripiego', () => {
		assert.equal(destinationFor(entry(), project), recorded);
		assert.equal(destinationFor(entry({ worktree: null }), project), project);
	});

	it('il prefisso della cartella mancante si riconosce e non si mostra', () => {
		const error = `${MISSING_DESTINATION}La cartella di destinazione '${recorded}' non esiste`;
		assert.equal(isMissingDestination(error), true);
		assert.equal(isMissingDestination('conflitto su a.txt'), false);
		assert.equal(restoreErrorText(error), `La cartella di destinazione '${recorded}' non esiste`);
		assert.equal(restoreErrorText('conflitto su a.txt'), 'conflitto su a.txt');
	});
});
