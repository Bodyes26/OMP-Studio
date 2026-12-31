/**
 * R-MI-38, R-MI-64: aggiornare Studio sull'altra macchina. Quando proporlo, su
 * quale canale, come si ordinano due versioni, quando chiederlo da soli e
 * quando l'altra macchina puo' installare e riavviare.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	autoUpdateKey,
	channelOf,
	compareStudioVersions,
	needsManualUpdate,
	needsUpdate,
	parseStudioVersion,
	peerBehind,
	shouldRequestAutoUpdate,
	updateFailureObsolete,
	waitReasons
} from '../src/lib/backend/peerUpdateRules.ts';
import {
	MachineOperationBook,
	SingleOperationGate,
	newUpdateOperationId,
	phaseIsTerminal,
	progressBelongsTo,
	statusBelongsTo,
	updateErrorCode,
	updateErrorText
} from '../src/lib/backend/peerUpdateOperation.ts';
import { followRemoteUpdate, installWhenIdle, type InstallWhenIdlePorts } from '../src/lib/backend/peerUpdate.svelte.ts';
import { useLocale } from './locale.ts';

const idle = { workingAgents: 0, pendingQuestions: 0, activeJobs: 0, incomingJobs: 0, unsavedProjects: 0 };

describe('Ordine delle versioni di Studio (R-MI-64, D5)', () => {
	it('legge base e numero di build', () => {
		assert.deepEqual(parseStudioVersion('1.10.1-nightly.1795999999999'), { base: [1, 10, 1], nightly: 1795999999999 });
		assert.deepEqual(parseStudioVersion('v1.10.1'), { base: [1, 10, 1], nightly: null });
		assert.deepEqual(parseStudioVersion('non-una-versione'), { base: null, nightly: null });
	});

	it('ordina per base semver', () => {
		assert.equal(compareStudioVersions('1.10.1', '1.9.9'), 1);
		assert.equal(compareStudioVersions('1.10.0', '1.10.1'), -1);
		assert.equal(compareStudioVersions('2.0.0', '1.99.99'), 1);
		assert.equal(compareStudioVersions('1.10.1', '1.10.1'), 0);
	});

	it('due Nightly della stessa base si ordinano per numero di build', () => {
		assert.equal(compareStudioVersions('1.10.1-nightly.1794865373032', '1.10.1-nightly.1795999999999'), -1);
		assert.equal(compareStudioVersions('1.10.1-nightly.1795999999999', '1.10.1-nightly.1794865373032'), 1);
		assert.equal(compareStudioVersions('1.10.1-nightly.7', '1.10.1-nightly.7'), 0);
	});

	it('a parita di base la stabile viene dopo la Nightly', () => {
		assert.equal(compareStudioVersions('1.10.1', '1.10.1-nightly.999999'), 1);
		assert.equal(compareStudioVersions('1.10.1-nightly.999999', '1.10.1'), -1);
	});

	it('le Nightly del vecchio schema precedono quelle che le sostituiscono (AGG-011)', () => {
		const ordered = [
			'2.0.0', '2.1.0-nightly.2', '2.1.0-nightly.3', '2.0.1-nightly.4', '2.0.1-nightly.10',
			'2.0.1', '2.0.2-nightly.1', '2.1.0', '2.1.1-nightly.1'
		];
		for (let index = 1; index < ordered.length; index++) {
			assert.equal(compareStudioVersions(ordered[index], ordered[index - 1]), 1, ordered[index]);
			assert.equal(compareStudioVersions(ordered[index - 1], ordered[index]), -1, ordered[index]);
		}
	});

	it('una versione illeggibile non ordina nulla', () => {
		assert.equal(compareStudioVersions('', '1.10.1'), 0);
		assert.equal(compareStudioVersions(null, '1.10.1'), 0);
	});
});

describe('Aggiornamento di un\'altra macchina (R-MI-38, R-MI-64)', () => {
	it('l avviso «diverso da qui» compare solo per una base incompatibile (D5)', () => {
		assert.equal(needsUpdate({ online: true, version: '1.10.0-nightly.1', compatible: false }, '1.10.0-nightly.2'), true);
		assert.equal(needsUpdate({ online: true, version: '1.9.0', compatible: false }, '1.10.0'), true);
		// Due Nightly della stessa base: nessun avviso, e' un aggiornamento.
		assert.equal(needsUpdate({ online: true, version: '1.10.0-nightly.1', compatible: true }, '1.10.0-nightly.2'), false);
		assert.equal(needsUpdate({ online: false, version: '1.9.0', compatible: false }, '1.10.0'), false, 'spenta: non si avvisa');
		assert.equal(needsUpdate({ online: true, version: null, compatible: false }, '1.10.0'), false);
	});

	it('l altra macchina e indietro solo se ha una versione piu vecchia', () => {
		assert.equal(peerBehind({ online: true, version: '1.10.0-nightly.1' }, '1.10.0-nightly.2'), true);
		// Canali diversi non si portano l'uno sull'altro: chi sta sulle Nightly
		// non vede l'altra macchina tornare alla stabile, e viceversa.
		assert.equal(peerBehind({ online: true, version: '1.10.0-nightly.5' }, '1.10.0'), false);
		assert.equal(peerBehind({ online: true, version: '1.10.0' }, '1.10.0-nightly.5'), false);
		assert.equal(peerBehind({ online: true, version: '1.10.0' }, '1.10.1'), true, 'stessa stabile, piu vecchia');
		assert.equal(peerBehind({ online: true, version: '1.10.1-nightly.9' }, '1.10.0'), false, 'piu nuova: niente richieste');
		assert.equal(peerBehind({ online: false, version: '1.0.0' }, '2.0.0'), false);
	});

	it('offre l aggiornamento a mano anche con base incompatibile o canale diverso (R-MI-38)', () => {
		assert.equal(
			needsManualUpdate({ online: true, version: '1.11.1-nightly.123', compatible: false }, '1.12.0'),
			true,
			'base incompatibile e piu vecchia: la riga deve offrire l aggiornamento'
		);
		assert.equal(
			needsManualUpdate({ online: true, version: '2.0.3-nightly.3', compatible: false }, '2.0.2'),
			false,
			'base incompatibile ma piu nuova: non si riporta indietro (AGG-015)'
		);
		assert.equal(
			needsManualUpdate({ online: true, version: '1.12.0-nightly.5', compatible: true }, '1.12.0'),
			true,
			'canale diverso ma versione piu vecchia: si offre a mano'
		);
		assert.equal(
			needsManualUpdate({ online: true, version: '1.13.0-nightly.1', compatible: true }, '1.12.0'),
			false,
			'piu nuova: non c e nulla da mandarle'
		);
		assert.equal(needsManualUpdate({ online: false, version: '1.11.1', compatible: false }, '1.12.0'), false);
		assert.equal(needsManualUpdate({ online: true, version: null, compatible: false }, '1.12.0'), false);
		// La regola automatica resta separata: due canali diversi non si
		// portano l uno sull altro da soli.
		assert.equal(peerBehind({ online: true, version: '1.12.0-nightly.5' }, '1.12.0'), false);
	});

	it('l aggiornamento si chiede da soli una volta per (macchina, versione di questa)', () => {
		const base = { peer: { id: 'pc', online: true, version: '1.10.0' }, own: '1.10.1', dev: false };
		assert.equal(shouldRequestAutoUpdate({ ...base, asked: new Set() }), true);
		assert.equal(shouldRequestAutoUpdate({
			...base,
			asked: new Set([autoUpdateKey('pc', '1.10.1')])
		}), false, 'gia chiesto in questa esecuzione');
		assert.equal(shouldRequestAutoUpdate({
			...base,
			peer: { id: 'pc', online: true, version: '1.10.2' },
			asked: new Set()
		}), false, 'mai verso una piu nuova');
		assert.equal(shouldRequestAutoUpdate({ ...base, dev: true, asked: new Set() }), false, 'mai da una build di sviluppo');
		assert.equal(shouldRequestAutoUpdate({
			...base,
			peer: { id: 'pc', online: false, version: '1.10.0' },
			asked: new Set()
		}), false);
	});

	it('un errore smette di valere quando la macchina e\' gia\' arrivata (R-MI-38)', () => {
		// L'altra macchina si e' aggiornata da sola dopo il fallimento: la riga
		// «non riuscito» direbbe il falso e non si chiuderebbe mai.
		assert.equal(updateFailureObsolete('1.10.1', '1.10.1', compareStudioVersions), true);
		assert.equal(updateFailureObsolete('1.10.1', '1.10.2', compareStudioVersions), true);
		assert.equal(updateFailureObsolete('1.10.1', '1.10.0', compareStudioVersions), false, 'ancora indietro: l errore resta');
		assert.equal(updateFailureObsolete('1.10.1', null, compareStudioVersions), false, 'versione non ancora letta: non si decide');
		assert.equal(updateFailureObsolete(null, '1.10.1', compareStudioVersions), false);
	});

	it('una Nightly porta l altra macchina sul canale Nightly', () => {
		assert.equal(channelOf('1.10.1-nightly.1795999999999'), 'nightly');
		assert.equal(channelOf('1.10.1'), 'stable');
	});

	it('installa solo a macchina libera e dice cosa la tiene occupata', () => {
		assert.deepEqual(waitReasons(idle), []);
		assert.deepEqual(waitReasons({ ...idle, workingAgents: 1 }), ['agents']);
		assert.deepEqual(waitReasons({ ...idle, activeJobs: 2 }), ['agents'], 'le automazioni al lavoro contano come agenti');
		assert.deepEqual(
			waitReasons({ workingAgents: 1, pendingQuestions: 1, activeJobs: 0, incomingJobs: 1, unsavedProjects: 3 }),
			['agents', 'questions', 'jobs', 'unsaved']
		);
	});
});

describe('Un aggiornamento mantiene la propria identita (S11-U1)', () => {
	it('un evento di progresso riguarda solo la propria operazione', () => {
		assert.equal(progressBelongsTo('A', 'A'), true);
		assert.equal(progressBelongsTo('A', 'B'), false, 'il download di un altra richiesta non completa questa');
		assert.equal(progressBelongsTo(null, 'A'), false, 'senza operazione non si adotta un evento altrui');
		assert.equal(progressBelongsTo('A', null), true, 'un backend precedente non dichiara l id');
		assert.equal(progressBelongsTo('A', undefined), true);
		assert.equal(progressBelongsTo(null, null), false);
	});

	it('un riscontro remoto appartiene alla richiesta che lo ha chiesto', () => {
		assert.equal(statusBelongsTo('A', { operationId: 'A' }), true);
		assert.equal(statusBelongsTo('A', { operationId: 'B' }), false, 'evento tardivo di un altra richiesta');
		assert.equal(statusBelongsTo('A', { operationId: null }), true, 'macchina piu vecchia: stato senza identita');
		assert.equal(statusBelongsTo('A', {}), true);
		assert.equal(statusBelongsTo('A', null), false);
	});

	it('solo un esito terminale libera l operazione', () => {
		assert.equal(phaseIsTerminal('failed'), true);
		assert.equal(phaseIsTerminal('manual'), true);
		assert.equal(phaseIsTerminal('cancelled'), true);
		assert.equal(phaseIsTerminal('starting'), false);
		assert.equal(phaseIsTerminal('downloading'), false);
		assert.equal(phaseIsTerminal('waiting'), false, 'un attesa lunga non e un esito');
		assert.equal(phaseIsTerminal('installing'), false);
		assert.equal(phaseIsTerminal(null), false);
	});

	it('una seconda richiesta sulla stessa macchina riceve uno stato esplicito', () => {
		const book = new MachineOperationBook();
		assert.equal(book.begin('mac', 'A'), 'started');
		assert.equal(book.begin('mac', 'B'), 'busy', 'non sostituisce A');
		assert.equal(book.begin('mac', 'A'), 'started', 'lo stesso evento ripetuto e innocuo');
		assert.equal(book.isCurrent('mac', 'A'), true);
		assert.equal(book.isCurrent('mac', 'B'), false);
		assert.equal(book.begin('other', 'B'), 'started', 'macchine diverse sono indipendenti');

		// Un riscontro tardivo di B non libera l operazione di A.
		book.end('mac', 'B');
		assert.equal(book.isCurrent('mac', 'A'), true);
		// L esito di A libera la macchina.
		book.end('mac', 'A');
		assert.equal(book.has('mac'), false);
		assert.equal(book.begin('mac', 'B'), 'started');
	});

	it('un solo download remoto alla volta su questa macchina', () => {
		const gate = new SingleOperationGate();
		assert.equal(gate.claim('A'), 'claimed');
		assert.equal(gate.claim('B'), 'busy', 'un evento tardivo non apre un secondo download');
		assert.equal(gate.claim('A'), 'same', 'lo stesso evento non riparte');
		assert.equal(gate.operationId, 'A');
		gate.release('B');
		assert.equal(gate.operationId, 'A', 'liberare un altra richiesta non tocca questa');
		gate.release('A');
		assert.equal(gate.operationId, null);
		assert.equal(gate.claim('B'), 'claimed');
	});

	it('ogni operazione ha un identificativo proprio', () => {
		const ids = new Set(Array.from({ length: 20 }, () => newUpdateOperationId()));
		assert.equal(ids.size, 20);
		for (const id of ids) assert.ok(id.length > 0);
	});
});

describe('Un aggiornamento chiesto da un altra macchina (T11-U2, T11-U3)', () => {
	useLocale('it');

	it('lega la propria operazione al negozio, cosi qui tornano barra e annulla', async () => {
		const notices: (string | null)[] = [];
		let installedWith: string | null = null;
		let startedArgs: Record<string, unknown> | null = null;
		type ProgressHandler = (event: { payload: { status: string; error?: string | null; operation_id?: string | null } }) => void;
		let progress: ProgressHandler | null = null;
		const store = {
			operationId: null as string | null,
			errorMessage: null as string | null,
			installNotice: null as string | null,
			setRemoteNotice(text: string | null) {
				notices.push(text);
			},
			async installAndRestart(operationId: string | null) {
				installedWith = operationId;
				return 'restarting' as const;
			}
		};
		const ports: InstallWhenIdlePorts = {
			store,
			async invoke(command, args) {
				assert.equal(command, 'start_studio_update_download');
				startedArgs = args;
				progress?.({ payload: { status: 'finished', operation_id: 'remote-1' } });
				return null;
			},
			async listen(_event, handler) {
				progress = handler;
				return () => {};
			},
			async waitReasons() {
				return [];
			},
			async sleep() {},
			errorText: (error) => String(error),
			incomingNotice: () => 'in arrivo',
			claim: () => 'claimed' as const,
			release: () => {}
		};

		await installWhenIdle(
			{ name: 'OMP-Studio.dmg', size: 10, download_url: 'https://github.com/x/y', sha256: 'a'.repeat(64) },
			{ operationId: 'remote-1', origin: 'remote', notice: true },
			ports
		);

		// Senza questa legatura gli eventi remoti venivano scartati: qui non si
		// vedeva il download, non si poteva annullarlo e «Scarica» restava attivo.
		assert.equal(store.operationId, 'remote-1', 'progresso, annulla e pulsante seguono la richiesta');
		assert.equal(startedArgs?.operationId, 'remote-1', 'il download parte con l identificativo giusto');
		assert.equal(installedWith, 'remote-1', 'si installa il pacchetto di questa richiesta');
		assert.deepEqual(notices, ['in arrivo', null], 'avviso mostrato e poi tolto');
	});

	it('aggiorna omp prima dell unico riavvio, e un errore di omp non trattiene Studio (AGG-007)', async () => {
		for (const ompFails of [false, true]) {
			const steps: string[] = [];
			let finish: (() => void) | null = null;
			await installWhenIdle(
				{ name: 'OMP-Studio.dmg', size: 10, download_url: 'https://github.com/x/y', sha256: 'a'.repeat(64) },
				{ operationId: 'remote-2', origin: 'remote', notice: false, withOmp: true },
				{
					store: {
						operationId: null, errorMessage: null, installNotice: null, setRemoteNotice() {},
						async installAndRestart() { steps.push('riavvio'); return 'restarting' as const; }
					},
					async invoke(command) {
						steps.push(command);
						if (command === 'start_studio_update_download') finish?.();
						else if (ompFails) throw new Error('rete assente');
						return null;
					},
					async listen(_event, handler) {
						finish = () => handler({ payload: { status: 'finished', operation_id: 'remote-2' } });
						return () => {};
					},
					async waitReasons() { return []; },
					async sleep() {},
					errorText: (error) => String(error),
					incomingNotice: () => '',
					claim: () => 'claimed' as const,
					release: () => {}
				}
			);
			assert.deepEqual(steps, ['start_studio_update_download', 'run_omp_update', 'riavvio']);
		}
	});

	it('traduce i codici del backend e lascia intatto il resto (T11-U3)', () => {
		assert.equal(updateErrorCode('update-error:busy'), 'busy');
		assert.equal(updateErrorCode(new Error('update-error:installing')), 'installing');
		assert.equal(updateErrorCode('Rete assente'), null);
		assert.equal(updateErrorCode(null), null);
		assert.ok(updateErrorText('update-error:prepared'));
		assert.notEqual(updateErrorText('update-error:prepared'), 'update-error:prepared');
		assert.equal(updateErrorText('Rete assente'), null);
	});
});

describe('Attesa remota lunga (F11-U7, R-MI-38, R-MI-64)', () => {
	it('sessanta minuti in attesa non chiudono la riga', async () => {
		let clock = 0;
		const seen: number[] = [];
		const stop = await followRemoteUpdate({
			isCurrent: () => clock < 60 * 60_000,
			machine: () => ({ online: true, version: '1.10.1' }),
			version: '1.10.2',
			status: async () => ({ phase: 'waiting' as const }),
			onStatus: () => seen.push(clock),
			sleep: async (ms) => {
				clock += ms;
			},
			now: () => clock,
			intervalMs: 3000,
			limitMs: 30 * 60_000
		});

		assert.equal(stop, 'cancelled');
		assert.ok(clock >= 60 * 60_000, 'la prova deve arrivare oltre sessanta minuti');
		const last = seen[seen.length - 1] ?? 0;
		// Il vecchio tetto era sul tempo totale: dopo trenta minuti la riga
		// «in attesa che finisca…» spariva mentre l'altra macchina aspettava.
		assert.ok(last >= 30 * 60_000, `ultimo riscontro: ${last}`);
	});

	it('scade solo per silenzio della macchina', async () => {
		let clock = 0;
		const stop = await followRemoteUpdate({
			isCurrent: () => clock < 10 * 60 * 60_000,
			machine: () => ({ online: true, version: '1.10.1' }),
			version: '1.10.2',
			status: async () => undefined,
			onStatus: () => {},
			sleep: async (ms) => {
				clock += ms;
			},
			now: () => clock,
			intervalMs: 3000,
			limitMs: 30 * 60_000
		});

		assert.equal(stop, 'silent');
		assert.ok(clock >= 30 * 60_000 && clock <= 30 * 60_000 + 3000);
	});

	it('un esito terminale chiude subito la riga', async () => {
		let clock = 0;
		let read = 0;
		const stop = await followRemoteUpdate({
			isCurrent: () => true,
			machine: () => ({ online: true, version: '1.10.1' }),
			version: '1.10.2',
			status: async () => (++read === 1 ? { phase: 'waiting' as const } : { phase: 'failed' as const }),
			onStatus: () => {},
			sleep: async (ms) => {
				clock += ms;
			},
			now: () => clock,
			intervalMs: 3000
		});

		assert.equal(stop, 'terminal');
		assert.equal(read, 2);
	});
});
