/**
 * T11-G3: il recupero esplicito di un'istantanea non tace i suoi errori e,
 * quando la cartella registrata dal backup non esiste piu', riprova nella
 * cartella attuale del progetto. Il dialogo e le chiamate al backend sono
 * iniettati, quindi la prova non tocca l'interfaccia ne' git.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	MISSING_DESTINATION,
	destinationFor,
	isMissingDestination,
	restoreErrorText,
	restorePending,
	type PendingRestoreReport,
	type PendingSnapshotInfo
} from '../src/lib/stores/pendingRestore.ts';

const project = '/Users/me/dev/omp';
const recorded = '/Users/me/dev/omp-worktrees/wt-1';

function entry(overrides: Partial<PendingSnapshotInfo> = {}): PendingSnapshotInfo {
	return {
		reference: 'refs/studio/pending-restore/a1',
		commit: 'c1',
		base: 'b1',
		files: 2,
		operation: 'pull',
		branch: 'main',
		worktree: recorded,
		legacy: false,
		currentWorktree: false,
		...overrides
	};
}

function report(pending: PendingSnapshotInfo[], overrides: Partial<PendingRestoreReport> = {}): PendingRestoreReport {
	return { applied: [], kept: [], elsewhere: [], notice: null, pending, ...overrides };
}

describe('Recupero esplicito delle istantanee (T11-G3)', () => {
	it('una cartella registrata sparita riprova nella cartella attuale del progetto', async () => {
		const destinations: string[] = [];
		const dialogs: string[] = [];
		let attempts = 0;
		const ports = {
			ask: async (message: string) => {
				dialogs.push(message);
				return true;
			},
			recover: async ({ destination }: { destination: string }) => {
				destinations.push(destination);
				attempts += 1;
				if (attempts === 1) {
					throw new Error(`${MISSING_DESTINATION}La cartella di destinazione '${recorded}' non esiste`);
				}
				return report([], { applied: ['refs/studio/pending-restore/a1'] });
			}
		};

		const result = await restorePending(project, report([entry()]), ports);

		assert.deepEqual(
			destinations,
			[recorded, project],
			'la prima prova usa la cartella registrata, la seconda quella attuale'
		);
		assert.deepEqual(result.applied, ['refs/studio/pending-restore/a1']);
		assert.equal(dialogs.length, 1, 'solo il dialogo di conferma, nessun errore da mostrare');
	});

	it('un errore del ripristino si mostra nel dialogo e il riferimento resta', async () => {
		const dialogs: { message: string; kind: string }[] = [];
		const ports = {
			ask: async (message: string, options: { kind: string }) => {
				dialogs.push({ message, kind: options.kind });
				return true;
			},
			recover: async () => {
				throw new Error('Ripristino non eseguito: conflitto su a.txt. Il riferimento è ancora lì.');
			}
		};

		const result = await restorePending(project, report([entry()]), ports);

		const shown = dialogs.find((dialog) => dialog.kind === 'error');
		assert.ok(shown, "l'errore non e' arrivato all'utente");
		assert.match(shown.message, /conflitto su a\.txt/);
		assert.equal(result.pending.length, 1, 'il riferimento resta da recuperare');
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
