/**
 * Commit di fine turno dell'agente (R-MI-73).
 *
 * Nei progetti che vivono su piu' macchine collegate il lavoro dell'agente
 * deve viaggiare da solo verso l'altra copia: a fine turno Studio committa i
 * soli file che l'agente ha cambiato in quel turno, con un messaggio fisso e
 * senza costo. Le modifiche fatte a mano restano non committate.
 *
 * «Cambiato in quel turno» si misura confrontando lo stato del working tree
 * all'inizio del turno (`git_turn_snapshot`, preso su `agent_start`) con quello
 * alla fine: un file gia' sporco prima e non toccato dall'agente resta fuori,
 * mentre uno gia' sporco e cambiato di nuovo entra.
 *
 * Non si committa quando il turno e' finito per un errore di omp o per
 * l'uscita del processo a meta' lavoro: li' il working tree puo' essere in uno
 * stato che l'agente non ha finito di sistemare. Dopo lo Stop dell'utente
 * invece si committa, perche' il lavoro fatto fino a quel punto e' comunque
 * lavoro del turno.
 *
 * Se il backend risponde `busy` (cartella occupata da un giro delle copie o
 * da un'altra chat) la base non si butta: il commit riprova con attesa
 * crescente di 2, 5, 15, 30, 60 secondi e poi a ogni fine del giro delle
 * copie. Se intanto parte un turno nuovo, il turno nuovo usa la base vecchia
 * (non la sua istantanea, che ha gia' il contenuto cambiato: usarla farebbe
 * sembrare quei file sporchi da prima), quindi i file del turno precedente
 * restano nell'auto-commit. Un turno nuovo che finisce male non butta il
 * tentativo in pausa: riparte da solo (D-F2).
 *
 * Il tentativo rimandato pero' non si fida della sola base: fra la fine del
 * turno e il suo commit passa anche un minuto, e in quel tempo l'utente puo'
 * salvare a mano un file (o un'altra chat puo' lavorare nella stessa
 * cartella). Quando il primo tentativo risponde `busy` si prende quindi una
 * fotografia dello stato di quel momento, e i tentativi successivi committano
 * solo i file che hanno ancora quello stesso contenuto: chi e' cambiato dopo
 * resta nel working tree, com'e' giusto per un lavoro che non e' del turno
 * (R-MI-73). Senza fotografia il tentativo non riparte: meglio il lavoro
 * ancora non committato che un commit che porta con se' modifiche a mano.
 *
 * La logica sta in un oggetto con dipendenze iniettate: i test la esercitano
 * con un `invoke` finto, senza aprire store ne' collegamenti. L'aggancio agli
 * store veri sta in `turnCommitLive.ts`, cosi' questo modulo resta caricabile
 * da Node senza la catena di `githubStore` e dei suoi comandi Tauri.
 */

import type { MachineId } from '#lib/backend/ipc.ts';
import { m } from '#lib/paraglide/messages.js';
import { copyRoundIdle, copyRoundRunning } from './copyRound.ts';
import type { Project } from './projects.svelte';

/** Voce dell'istantanea dei file sporchi: percorso e impronta del contenuto. */
export interface SnapshotEntry {
	path: string;
	hash: string;
}

/** Esito del comando Rust `git_turn_commit`. */
export interface TurnCommitResult {
	committed: string[];
	commit: string | null;
	skipped: string | null;
}

/**
 * Come e' finito il turno:
 * - `normal`: l'agente ha concluso;
 * - `stop`: fermato dall'utente (il lavoro fatto resta lavoro del turno);
 * - `error`: errore di omp o del provider, il working tree puo' essere a meta';
 * - `exit`: processo uscito o crash prima della fine del turno.
 */
export type TurnOutcome = 'normal' | 'stop' | 'error' | 'exit';

/** Dati della sessione che servono al commit di fine turno. */
export interface TurnContext {
	/** Chiave della sessione (corsia), per accoppiare inizio e fine turno. */
	sessionKey: string;
	/** Progetto della sessione; `null` per sessioni senza progetto. */
	project: Project | null;
	/** Cartella in cui lavora la sessione (radice o worktree della corsia). */
	cwd: string | null;
	/** Macchina che esegue la sessione: e' lei che deve committare. */
	machine: MachineId;
	/** Titolo della chat; assente finche' non ne ha uno. */
	title: string | null;
}

/** Dipendenze del commit di fine turno: i test le sostituiscono. */
export interface TurnCommitDeps {
	/** Vero quando il progetto vive su piu' macchine collegate. */
	active(context: TurnContext): boolean | Promise<boolean>;
	/** Istantanea dei file sporchi della cartella. */
	snapshot(context: TurnContext): Promise<SnapshotEntry[]>;
	/**
	 * Commit dei soli file cambiati dalla baseline. `end` e' la fotografia di
	 * fine turno dei tentativi rimandati (`null` alla prima prova): con quella
	 * il backend committa solo i file che non sono stati toccati dopo.
	 */
	commit(
		context: TurnContext,
		baseline: SnapshotEntry[],
		end: SnapshotEntry[] | null,
		message: string
	): Promise<TurnCommitResult>;
	/** Nome leggibile della macchina per il messaggio fisso. */
	machineName(machine: MachineId): string | Promise<string>;
	/** Dopo un commit riuscito: la sincronizzazione delle copie deve ripartire. */
	afterCommit(context: TurnContext): void;
	/** Attesa fra un tentativo e il successivo (D-F2). */
	wait(ms: number): Promise<void>;
	/** C'e' un giro delle copie in corso adesso? */
	copyRoundRunning(): boolean;
	/** Si risolve alla fine del giro delle copie, o al tetto indicato. */
	copyRoundIdle(timeoutMs: number): Promise<void>;
	log(level: 'info' | 'warn', message: string): void;
}

/**
 * Messaggio fisso del commit: macchina e titolo della chat. Senza titolo si
 * usa un ripiego localizzato, mai una stringa vuota.
 */
export function turnCommitMessage(machine: string, title: string | null): string {
	const name = title?.trim() ? title.trim() : m.turn_commit_untitled();
	return m.turn_commit_message({ machine, title: name });
}

/**
 * R-MI-73 vale solo per i progetti che vivono su piu' macchine: su un
 * progetto che esiste su una macchina sola il commit di fine turno non serve
 * e non si fa (nessuna istantanea, nessun commit).
 *
 * `machines` sono le macchine delle copie del gruppo del progetto, questa
 * compresa; `localMachine` e' l'identificativo di questa finestra, che vale
 * anche per le copie senza `machineId` (`undefined` = questa macchina). Si
 * contano le identita' DISTINTE (S11-G4): una copia sola aperta da remoto —
 * macchina diversa da questa, ma nessuna gemella — non e' un progetto
 * condiviso e non deve ricevere commit. Accese o spente non cambia: il commit
 * e' proprio quello che la gemella trova al suo ritorno (R-MI-26).
 */
export function isSharedProject(
	project: Project | null,
	machines: readonly (string | undefined)[],
	localMachine: string
): boolean {
	if (!project) return false;
	// I prototipi del Laboratorio hanno le revisioni del Laboratorio, non
	// commit sul repository dell'utente.
	if (project.labDraft || !project.canonicalProjectPath) return false;
	const identities = new Set(machines.map((machine) => machine || localMachine));
	return identities.size > 1;
}

/** Il turno merita il commit solo se e' finito per davvero (R-MI-73). */
export function commitsOnOutcome(outcome: TurnOutcome): boolean {
	return outcome === 'normal' || outcome === 'stop';
}

/** Il confine IPC per il commit di fine turno: i test ne mettono uno finto. */
export interface TurnCommitIpc {
	invoke<T>(
		command: 'git_turn_snapshot' | 'git_turn_commit',
		args: Record<string, unknown>,
		machine: MachineId
	): Promise<T>;
	/** Vero per i progetti con un'altra copia su un'altra macchina. */
	isShared(project: Project): boolean;
	machineName(machine: MachineId): string;
	/** Dopo un commit riuscito: la sincronizzazione delle copie deve ripartire. */
	afterCommit(project: Project): void;
	log(level: 'info' | 'warn', message: string): void;
}

/**
 * Le dipendenze reali, costruite sopra il confine IPC. Sta qui e non nel modulo
 * che le collega agli store veri perche' cosi' i test possono sostituire
 * `invoke` e controllare che comando e argomenti siano quelli che il backend
 * Rust si aspetta (`projectPath`, `baseline`, `message`, macchina della
 * sessione) senza caricare la finestra.
 */
export function createTurnCommitDeps(ipc: TurnCommitIpc): TurnCommitDeps {
	return {
		active: (context) => (context.project ? ipc.isShared(context.project) : false),
		snapshot: (context) =>
			ipc.invoke<SnapshotEntry[]>('git_turn_snapshot', { projectPath: context.cwd }, context.machine),
		commit: (context, baseline, end, message) => {
			const args: Record<string, unknown> = { projectPath: context.cwd, baseline, message };
			// `end` c'e' solo nei tentativi rimandati: nella prima prova il
			// working tree e' gia' quello di fine turno.
			if (end) args.end = end;
			return ipc.invoke<TurnCommitResult>('git_turn_commit', args, context.machine);
		},
		machineName: (machine) => ipc.machineName(machine),
		afterCommit: (context) => {
			if (context.project) ipc.afterCommit(context.project);
		},
		// Un `setTimeout` vero: nella finestra l'attesa crescente di D-F2 e'
		// quella che l'utente percepisce. I test la sostituiscono.
		wait: (ms) => {
			const { promise, resolve } = Promise.withResolvers<void>();
			setTimeout(resolve, ms);
			return promise;
		},
		copyRoundRunning,
		copyRoundIdle,
		log: (level, message) => ipc.log(level, message)
	};
}

export interface TurnTracker {
	/** Baseline del turno; la chiama `agent_start`. */
	onTurnStart(context: TurnContext): Promise<void>;
	/** Commit dei soli file cambiati; la chiama `agent_end`. */
	onTurnEnd(context: TurnContext, outcome: TurnOutcome): Promise<void>;
	/** Baseline ancora in attesa di fine turno, per i test e il log. */
	baselineFor(sessionKey: string): SnapshotEntry[] | null;
	/**
	 * Attende i nuovi tentativi in volo. I test la usano con attese iniettate
	 * che si risolvono subito; nella finestra non serve a nessuno.
	 */
	settle(): Promise<void>;
}

/**
 * Attese fra i tentativi dopo un `busy` (D-F2): 2, 5, 15, 30, 60 secondi.
 * Esaurite queste si riprova a ogni fine del giro delle copie, e comunque
 * almeno una volta al minuto se nessun giro e' in corso.
 */
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
const ROUND_WAIT_MS = 60_000;

/** Un commit di fine turno rimasto da fare dopo un `busy`. */
interface PendingCommit {
	baseline: SnapshotEntry[];
	/**
	 * Stato del working tree alla fine del turno (fotografia presa sul
	 * `busy`): i tentativi committano solo cio' che ha ancora questo
	 * contenuto. `null` solo per i tentativi nati prima di questa regola.
	 */
	end: SnapshotEntry[] | null;
	context: TurnContext;
	message: string;
}

export function createTurnTracker(deps: TurnCommitDeps): TurnTracker {
	/** Baseline per sessione: presa all'inizio del turno, consumata alla fine. */
	const baselines = new Map<string, SnapshotEntry[]>();
	/**
	 * Generazione del turno aperto per sessione. L'istantanea e' una chiamata
	 * che puo' tornare dopo la fine del turno (o dopo l'inizio del successivo):
	 * senza questo numero la sua risposta registrerebbe una baseline vecchia
	 * che il turno dopo userebbe come se fosse la propria.
	 */
	const openTurn = new Map<string, number>();
	/** Commit rimandati da un `busy`, pronti a ripartire (D-F2). */
	const pending = new Map<string, PendingCommit>();
	/**
	 * Commit in pausa perche' un turno nuovo sta lavorando: la loro base resta
	 * quella del turno vecchio, cosi' i file che ha cambiato restano
	 * «cambiati» (`changed_since` tratta come pulito cio' che manca dalla
	 * base, quindi usare l'istantanea nuova li farebbe sparire).
	 */
	const carried = new Map<string, PendingCommit>();
	/** Tentativi in volo, per `settle` nei test. */
	const tasks = new Set<Promise<void>>();
	let turnSeq = 0;

	function baselineFor(sessionKey: string): SnapshotEntry[] | null {
		return baselines.get(sessionKey) ?? null;
	}

	/**
	 * Fotografia del working tree alla fine del turno, per un tentativo
	 * rimandato (R-MI-73). `null` se git non risponde: senza questo
	 * riferimento il tentativo committerebbe anche cio' che l'utente salva
	 * dopo la fine del turno, quindi chi chiama non lo riprogramma.
	 */
	async function endSnapshot(context: TurnContext): Promise<SnapshotEntry[] | null> {
		try {
			return await deps.snapshot(context);
		} catch (error) {
			deps.log('warn', `istantanea di fine turno non letta: ${String(error)}`);
			return null;
		}
	}

	/**
	 * Rimanda il commit di un turno trovato `busy`: la base resta qui finche'
	 * un tentativo non riesce, o finche' un turno nuovo non lo mette in pausa
	 * (D-F2). Senza questo, il lavoro dell'agente restava nel working tree e
	 * nessuno lo committava piu'.
	 */
	function scheduleRetry(sessionKey: string, pendingState: PendingCommit): void {
		// Copia con identita' nuova: un tentativo rimasto in volo dalla stessa
		// base (turno nuovo + fine male) deve fermarsi al controllo qui sotto.
		const state: PendingCommit = { ...pendingState };
		carried.delete(sessionKey);
		pending.set(sessionKey, state);
		const task = (async () => {
			let step = 0;
			for (;;) {
				const delay = RETRY_DELAYS_MS[step];
				if (delay !== undefined) {
					await deps.wait(delay);
				} else if (deps.copyRoundRunning()) {
					await deps.copyRoundIdle(ROUND_WAIT_MS);
				} else {
					await deps.wait(ROUND_WAIT_MS);
				}
				// Un turno nuovo ha preso in carico la base (o il commit e'
				// riuscito): questa attesa non serve piu'.
				if (pending.get(sessionKey) !== state) return;
				let result;
				try {
					result = await deps.commit(state.context, state.baseline, state.end, state.message);
				} catch (error) {
					pending.delete(sessionKey);
					deps.log('warn', `commit di fine turno non riuscito: ${String(error)}`);
					return;
				}
				if (pending.get(sessionKey) !== state) {
					// Un turno nuovo ha preso la base: se intanto il commit e'
					// riuscito il lavoro e' comunque arrivato.
					if (result.commit) deps.afterCommit(state.context);
					return;
				}
				if (result.commit) {
					pending.delete(sessionKey);
					deps.log(
						'info',
						`commit di fine turno ${result.commit.slice(0, 8)} (${result.committed.length} file)`
					);
					deps.afterCommit(state.context);
					return;
				}
				if (result.skipped && result.skipped !== 'busy') {
					pending.delete(sessionKey);
					deps.log('info', `commit di fine turno saltato: ${result.skipped}`);
					return;
				}
				step = delay === undefined ? RETRY_DELAYS_MS.length : step + 1;
			}
		})();
		tasks.add(task);
		void task.then(
			() => tasks.delete(task),
			() => tasks.delete(task)
		);
	}

	async function onTurnStart(context: TurnContext): Promise<void> {
		// Una baseline vecchia rimasta appesa (turno chiuso senza `agent_end`)
		// non deve essere usata dal turno nuovo.
		baselines.delete(context.sessionKey);
		const turn = ++turnSeq;
		openTurn.set(context.sessionKey, turn);
		if (!context.cwd || !context.project) return;
		if (!(await deps.active(context))) return;
		// D-F2: il tentativo rimasto `busy` si mette in pausa mentre il turno
		// nuovo lavora. La sua base NON si fonde con la nuova istantanea: per
		// un file cambiato dal turno vecchio l'istantanea nuova ha gia' il
		// contenuto cambiato, e usarlo come base lo farebbe sembrare «sporco
		// da prima», quindi non verrebbe mai committato.
		const running = pending.get(context.sessionKey) ?? null;
		if (running) {
			pending.delete(context.sessionKey);
			carried.set(context.sessionKey, running);
		}
		try {
			const entries = await deps.snapshot(context);
			// Nel frattempo il turno puo' essere finito o riaperto: in entrambi
			// i casi questa istantanea non descrive il turno in corso.
			if (openTurn.get(context.sessionKey) !== turn) return;
			// Letto ora: un commit in volo puo' essere tornato `busy` nell'attesa.
			baselines.set(context.sessionKey, carried.get(context.sessionKey)?.baseline ?? entries);
		} catch (error) {
			deps.log('warn', `istantanea del turno non letta: ${String(error)}`);
			// Senza istantanea resta valida la base del turno rimasto `busy`:
			// i suoi file erano gia' cambiati prima di questo turno.
			const paused = carried.get(context.sessionKey);
			if (paused && openTurn.get(context.sessionKey) === turn) {
				baselines.set(context.sessionKey, paused.baseline);
			}
		}
	}

	async function onTurnEnd(context: TurnContext, outcome: TurnOutcome): Promise<void> {
		const own = baselines.get(context.sessionKey) ?? null;
		const running = pending.get(context.sessionKey) ?? null;
		const paused = carried.get(context.sessionKey) ?? null;
		baselines.delete(context.sessionKey);
		openTurn.delete(context.sessionKey);
		pending.delete(context.sessionKey);
		carried.delete(context.sessionKey);
		const resumable = running ?? paused;
		if (!commitsOnOutcome(outcome)) {
			// D-F2: un turno finito male non butta il commit rimasto `busy`. Il
			// suo lavoro e' di un turno concluso, non di questo.
			if (resumable) scheduleRetry(context.sessionKey, resumable);
			return;
		}
		if (!context.cwd || !context.project) {
			if (resumable) scheduleRetry(context.sessionKey, resumable);
			return;
		}
		// Senza baseline il turno e' partito prima che questa funzione fosse
		// ascoltata: non si sa cosa ha toccato l'agente, e un commit «di tutto»
		// prenderebbe anche il lavoro a mano (R-MI-73 lo vieta).
		const baseline = own ?? resumable?.baseline ?? null;
		if (baseline === null) return;
		if (!(await deps.active(context))) return;
		try {
			const message = turnCommitMessage(await deps.machineName(context.machine), context.title);
			const result = await deps.commit(context, baseline, null, message);
			if (result.commit) {
				deps.log('info', `commit di fine turno ${result.commit.slice(0, 8)} (${result.committed.length} file)`);
				deps.afterCommit(context);
			} else if (result.skipped === 'busy') {
				// D-F2: la cartella e' occupata. La base resta qui e il commit
				// riprova da solo; `busy` non consuma niente.
				deps.log('info', 'commit di fine turno rimandato: cartella occupata');
				// R-MI-73: la fotografia di adesso e' il limite dei tentativi
				// successivi, cosi' un file salvato a mano dopo il turno non
				// finisce nel commit con il messaggio del turno.
				const end = await endSnapshot(context);
				const rejected = end ? { baseline, end, context, message } : null;
				if (rejected && openTurn.has(context.sessionKey)) {
					// Il turno seguente e' gia' partito: porta con se' questo lavoro,
					// altrimenti lo prenderebbe per file sporchi da prima.
					carried.set(context.sessionKey, rejected);
					if (baselines.has(context.sessionKey)) baselines.set(context.sessionKey, baseline);
				} else if (rejected) scheduleRetry(context.sessionKey, rejected);
				else deps.log('warn', 'commit di fine turno non riproposto: istantanea di fine turno non letta');
			} else if (result.skipped) {
				deps.log('info', `commit di fine turno saltato: ${result.skipped}`);
			}
		} catch (error) {
			// Un commit mancato non e' un errore da mostrare in chat: il lavoro
			// resta nel working tree e il giro delle copie lo segnala.
			deps.log('warn', `commit di fine turno non riuscito: ${String(error)}`);
		}
	}

	async function settle(): Promise<void> {
		while (tasks.size > 0) {
			await Promise.all([...tasks]);
		}
	}

	return { onTurnStart, onTurnEnd, baselineFor, settle };
}
