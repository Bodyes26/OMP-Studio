/**
 * Dipendenze reali di «Allinea tutto», in un modulo a parte (R-MI-74).
 *
 * Sta fuori da `copyAlign.svelte.ts` perche' quello lo importano i test e la
 * striscia: la catena degli store (`copySync` -> `githubStore` -> Tauri) non si
 * carica in Node. La costruzione delle dipendenze sta invece in
 * `createAlignDeps`, cosi' i test provano lo stesso codice che gira nella
 * finestra, con un `invoke` finto al posto del confine IPC.
 */

import { invoke, LOCAL_MACHINE, routeErrorText } from '#lib/backend/ipc.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { studioLog } from '#lib/diagnostics/studioLog.ts';
import { requestCopyAlignResolution } from './copyConflictTask.ts';
import { CopyAlign, createAlignDeps, type AlignCopy, type AlignIpc, type AlignSyncRound } from './copyAlign.svelte.ts';
import { copySyncStore } from './copySync.svelte.ts';
import { machineName, provenance } from './projectMachines.svelte.ts';
import type { Project } from './projects.svelte';

/** Le copie del progetto, con la forma che serve al giro. */
function copiesOf(project: Project): AlignCopy[] {
	return provenance(project).copies.map((copy) => ({
		machine: copy.machineId,
		name: copy.name,
		path: copy.project.canonicalProjectPath ?? '',
		online: copy.online,
		local: copy.local
	}));
}

/** La copia di questa macchina: e' lei che unisce e che fa partire l'agente. */
function localCopy(project: Project): Project {
	return provenance(project).copies.find((copy) => copy.local)?.project ?? project;
}

/**
 * Nome della macchina per il messaggio fisso: quello configurato, non «Questo
 * computer». Il messaggio lo legge l'altra macchina (R-MI-74, come R-MI-73).
 */
function commitMachineName(machine: string): string {
	const own = machine === LOCAL_MACHINE ? linkStore.status.name?.trim() : '';
	return own ? own : machineName(machine);
}

const ipc: AlignIpc = {
	invoke: (command, args, machine) => invoke(command, args, { machine }),
	copies: copiesOf,
	async sync(project) {
		const local = localCopy(project);
		const pairs = copySyncStore.pairs().filter((pair) => pair.local.id === local.id);
		// Un confronto alla volta (S11-G5): le coppie della stessa copia locale
		// condividono la guardia del repository, e due `copy_sync` in parallelo
		// si toglierebbero il giro a vicenda (`busy`). Si usa il rapporto che
		// il giro appena concluso restituisce, non quello vecchio dello store:
		// un `busy` non e' una copia controllata.
		const rounds: AlignSyncRound[] = [];
		for (const pair of pairs) {
			const machine = pair.remote.machineId ?? '';
			const path = pair.remote.canonicalProjectPath ?? '';
			const report = await copySyncStore.sync(pair);
			rounds.push({ machine, path, report, skipped: report ? null : 'busy' });
		}
		// Le copie del gruppo senza un confronto in questo giro (spente, non
		// raggiungibili, senza coppia locale) restano nominate: non si
		// dichiarano allineate solo perche' non le si e' potute guardare.
		for (const copy of copiesOf(project)) {
			if (copy.local || !copy.path) continue;
			if (rounds.some((round) => round.machine === copy.machine && round.path === copy.path)) continue;
			rounds.push({
				machine: copy.machine,
				path: copy.path,
				report: null,
				skipped: copy.online ? 'noPair' : 'offline'
			});
		}
		return rounds;
	},
	async startAgent(project, conflicts) {
		// L'unione la fa un agente DI QUESTA MACCHINA: il compito va alla copia
		// locale, anche quando la chat aperta e' quella dell'altra (R-MI-74).
		return requestCopyAlignResolution({ project: localCopy(project), conflicts });
	},
	machineName: commitMachineName,
	// C5: un rifiuto di instradamento diventa «Mac non raggiungibile», non
	// l'inglese del trasporto con l'id della macchina.
	errorText: (error) => routeErrorText(error),
	log(level, message) {
		if (level === 'warn') studioLog.warn('copies', message);
		else studioLog.info('copies', message);
	}
};

export const copyAlign = new CopyAlign(createAlignDeps(ipc));
