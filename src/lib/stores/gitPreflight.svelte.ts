/**
 * Controllo «manca un commit da origin» prima di avviare un lavoro (IMP-007).
 *
 * Il fetch su ogni copia in linea sommava le attese di tutte le macchine a
 * ogni «Avvia», e un avviso su una copia che non parte non cambiava quella
 * scelta. Si controlla quindi **solo la copia che eseguira' il lavoro**
 * (R-MI-88, TM-7); la richiesta IMP-007 «su tutte, sì ovviamente deve essere
 * forzabile» resta nel senso che l'avviso non blocca comunque l'avvio.
 * Il fetch precede la lettura (i ref di tracking da soli possono
 * essere vecchi); una copia spenta o non aggiornata con successo viene
 * dichiarata «non verificata», senza bloccare l'avvio su un sospetto.
 *
 * Il risultato non decide nulla: l'avviso elenca le copie indietro e l'utente
 * sceglie se aggiornare prima o partire comunque. Nessuna politica di retry
 * nuova: l'aggiornamento è lo stesso pull fast-forward delle superfici Git.
 */

import { invoke, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { githubStore } from './github.svelte';
import { machineName, projectGroup } from './projectMachines.svelte';
import { type Project } from './projects.svelte';

/** Una copia del progetto indietro rispetto al suo upstream. */
export interface BehindCopy {
	project: Project;
	/** Nome leggibile della macchina che possiede la copia. */
	machine: string;
	machineId: string;
	branch: string;
	/** Commit mancanti da origin. */
	behind: number;
	upstream: string | null;
}

export interface OriginCheck {
	behind: BehindCopy[];
	/** Copie non interrogabili: macchina spenta, incompatibile o senza git. */
	unchecked: Array<{ project: Project; machine: string; machineId: string }>;
}

/**
 * Avanzamento di una copia durante il controllo, per la riga in chat:
 * `fetch` aspetta GitHub (sulla macchina che possiede la copia), `status`
 * rilegge il branch, gli altri sono esiti.
 */
export type OriginStepPhase = 'fetch' | 'status' | 'ok' | 'behind' | 'unchecked';

export interface OriginStep {
	key: string;
	machineId: string;
	machine: string;
	local: boolean;
	phase: OriginStepPhase;
	behind?: number;
}

export type OriginProgress = (steps: readonly OriginStep[]) => void;

export interface OriginCheckOptions {
	onProgress?: OriginProgress;
	/**
	 * Macchina che eseguira' il lavoro: si controlla soltanto la sua copia.
	 * Assente = tutte le copie (le prove e chi non sa ancora dove si parte).
	 */
	runningMachineId?: string;
}

/**
 * Le copie che stanno sulla macchina del lavoro. Il confronto e' quello del
 * resto delle copie: `machineId` assente significa questa macchina.
 */
export function copiesOnMachine<T extends { machineId?: string }>(
	copies: readonly T[],
	machineId: string | undefined
): T[] {
	if (!machineId) return [...copies];
	return copies.filter((copy) => (copy.machineId ?? LOCAL_MACHINE) === machineId);
}

export interface UpdateOutcome {
	updated: string[];
	failed: Array<{ machine: string; error: string }>;
}

type CopyOutcome =
	| { kind: 'ok' }
	| { kind: 'behind'; copy: BehindCopy }
	| { kind: 'unchecked'; machine: string; machineId: string };

/**
 * Rilegge da git la copia che eseguira' il lavoro, con un fetch vero prima di
 * leggere: i ref di tracking possono essere vecchi, e dire «a posto» su un
 * `origin` che non si aggiorna da giorni sarebbe la risposta sbagliata. Il
 * fetch è lo stesso `git_sync_repo` delle superfici Git, senza pull: non tocca
 * il checkout. Una copia di cui il fetch non riesce non è dichiarata
 * aggiornata.
 */
export async function checkOriginBehind(project: Project, options: OriginCheckOptions = {}): Promise<OriginCheck> {
	const { onProgress, runningMachineId } = options;
	const copies = copiesOnMachine(projectGroup(project), runningMachineId);
	const steps: OriginStep[] = copies.map((copy) => {
		const machineId = copy.machineId ?? LOCAL_MACHINE;
		return {
			key: `${machineId}:${copy.id}`,
			machineId,
			machine: machineName(machineId),
			local: machineId === LOCAL_MACHINE,
			phase: 'fetch'
		};
	});
	const advance = (index: number, phase: OriginStepPhase, behind?: number) => {
		steps[index] = { ...steps[index], phase, behind };
		onProgress?.([...steps]);
	};
	onProgress?.([...steps]);

	const outcomes = await Promise.all(
		copies.map(async (copy, index): Promise<CopyOutcome> => {
			const path = copy.canonicalProjectPath;
			const { machineId, machine } = steps[index];
			const peer = machineId === LOCAL_MACHINE ? null : linkStore.machineFor(machineId);
			if (!path || (machineId !== LOCAL_MACHINE && !(peer?.online && peer.compatible))) {
				advance(index, 'unchecked');
				return { kind: 'unchecked', machine, machineId };
			}
			let fetched = true;
			try {
				await invoke<string>('git_sync_repo', { projectPath: path, action: 'fetch' }, { machine: machineId });
			} catch {
				fetched = false;
			}
			advance(index, 'status');
			const status = await githubStore.loadUpstreamStatus(path, true, machineId).catch(() => null);
			if (!status?.isGit) {
				advance(index, 'unchecked');
				return { kind: 'unchecked', machine, machineId };
			}
			if (status.behind > 0) {
				advance(index, 'behind', status.behind);
				return {
					kind: 'behind',
					copy: { project: copy, machine, machineId, branch: status.branch, behind: status.behind, upstream: status.upstream }
				};
			}
			// «Aggiornata» si può dire solo dopo un fetch riuscito: senza, i ref di
			// tracking non provano nulla.
			if (!fetched) {
				advance(index, 'unchecked');
				return { kind: 'unchecked', machine, machineId };
			}
			advance(index, 'ok');
			return { kind: 'ok' };
		})
	);

	const behind: BehindCopy[] = [];
	const unchecked: OriginCheck['unchecked'] = [];
	outcomes.forEach((outcome, index) => {
		if (outcome.kind === 'behind') behind.push(outcome.copy);
		else if (outcome.kind === 'unchecked') {
			unchecked.push({ project: copies[index], machine: outcome.machine, machineId: outcome.machineId });
		}
	});
	return { behind, unchecked };
}

/**
 * Aggiorna le copie indietro con un pull fast-forward, ognuna sulla propria
 * macchina. Un errore non nasconde gli altri: ogni copia riporta il suo esito.
 */
export async function updateBehindCopies(copies: readonly BehindCopy[]): Promise<UpdateOutcome> {
	const updated: string[] = [];
	const failed: UpdateOutcome['failed'] = [];
	for (const copy of copies) {
		const path = copy.project.canonicalProjectPath;
		if (!path) continue;
		try {
			await invoke<string>('git_sync_repo', { projectPath: path, action: 'pull-ff' }, {
				machine: copy.machineId
			});
			// Il pannello Git legge per percorso: la copia appena mossa va riletta.
			await githubStore.loadUpstreamStatus(path, true, copy.machineId);
			updated.push(copy.machine);
		} catch (error) {
			failed.push({ machine: copy.machine, error: error instanceof Error ? error.message : String(error) });
		}
	}
	return { updated, failed };
}
