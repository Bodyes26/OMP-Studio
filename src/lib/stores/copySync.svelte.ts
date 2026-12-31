/**
 * Sincronizzazione delle copie dello stesso progetto su più macchine
 * (R-MI-26, R-MI-27). Ogni finestra si occupa solo delle proprie copie: legge
 * i commit delle gemelle in linea e avanza con un fast-forward quando la
 * cartella è libera. Chi possiede la copia è anche l'unico che sa se l'editor
 * ha file non salvati o un agente sta scrivendo lì.
 */

import { untrack } from 'svelte';
import {
	invoke, isTauri, listen, LOCAL_MACHINE, routeErrorText, supportsGitState, type BackendCommand
} from '#lib/backend/ipc.ts';
import { pendingCalls } from '#lib/backend/pendingCalls.svelte.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { githubStore, type GitUpstreamStatus } from './github.svelte';
import { busyPaths } from './copyBusy.ts';
import { beginCopyRound, endCopyRound } from './copyRound.ts';
import { CopySyncEngine, HEADS_UNKNOWN } from './copySyncEngine.ts';
import { gitStateStore } from './gitState.svelte.ts';
import { perfLegacy } from '#lib/perfLegacy.ts';
import { machineAlertFeed } from './machineAlertFeed.svelte.ts';
import { normalizeProjectPath, projectStore, type Project } from './projects.svelte';
import { projectOrder } from './projectOrder.svelte';
import type { CaseConflict } from './projectCopies.ts';

export type BranchSyncState =
	| 'equal'
	| 'ahead'
	/** Commit propri su entrambe le copie e l'unione ha conflitti (R-MI-61). */
	| 'diverged'
	/** Commit arrivati e copia avanzata (R-MI-27): `behind` e' quanti. */
	| 'advanced'
	/** Era divergente, nessun conflitto: la copia e' sul commit di unione (R-MI-61). */
	| 'merged'
	| 'pending'
	| 'onlyPeer'
	| 'caseConflict';

export interface BranchSync {
	name: string;
	local: string | null;
	peer: string;
	ahead: number;
	behind: number;
	state: BranchSyncState;
	/**
	 * Per `pending`: `busy` (agente/editor/automazione), `detached` (HEAD
	 * staccato), `conflict:<file>[,<file>…]` (modifiche locali che non si
	 * riapplicano, R-MI-47), altrimenti il messaggio di git. Per `diverged`:
	 * `conflict:<file>[,<file>…]` con i file che git non unisce da solo
	 * (R-MI-61). Per `merged`: `journal` quando le modifiche delle due parti
	 * stavano solo in file che crescono per righe (`docs/diario/**`,
	 * `CHANGELOG*.md`, `docs/progetto/*.md`, R-MI-72), altrimenti `null`.
	 */
	reason: string | null;
}

export interface CopySyncReport {
	machine: string;
	branches: BranchSync[];
	/**
	 * Giro non avvenuto perche' la cartella aveva gia' una sincronizzazione in
	 * corso (S2-06, contratto C2): `"busy"`. Non e' un errore, si riprova dopo.
	 */
	skipped?: string | null;
}

/** Cime delle copie gemelle, come le riporta `copy_sync_heads`. */
interface CopyHeads {
	branches: Array<{ name: string; commit: string }>;
}

/**
 * Esito riassunto di un giro, quello che serve alla barra e agli avvisi
 * (R-MI-49, R-MI-50, R-MI-51, R-MI-72): quanti commit sono arrivati, se
 * l'unione ha toccato solo diario, changelog e documenti di progetto, cosa
 * resta bloccato e perche'.
 */
export interface SyncOutcome {
	at: number;
	machine: string;
	/** Commit arrivati (`advanced` e `merged`, il loro `behind`). */
	advanced: number;
	/** Questa macchina ha unito una branch divergente senza conflitti (R-MI-61). */
	merged: boolean;
	/** L'unione riguardava solo diario, changelog e documenti di progetto: l'avviso dice «Diario, changelog e documenti uniti» (R-MI-48, R-MI-72). */
	journalOnly: boolean;
	/** Avanzamenti rimasti indietro con il motivo, uno per branch. */
	blocked: Array<{ branch: string; reason: string; behind: number }>;
	/** Cima della copia locale dopo il giro: distingue commit nuovi da un conteggio uguale. */
	head: string | null;
}

/** Ogni quanto si guarda se il progetto attivo o le macchine in linea sono cambiati. */
const TRANSITION_POLL_MS = 2_000;

function isLocal(project: Project): boolean {
	return !project.machineId || project.machineId === LOCAL_MACHINE;
}

function reportKey(localId: string, machine: string): string {
	return `${localId}|${machine}`;
}

/**
 * Cartelle della copia locale che non si toccano (R-MI-57, D1, D2). La regola
 * sta in `copyBusy.ts`, che `githubStore` usa senza cicli; qui resta
 * esportata perche' e' da qui che la cercano i chiamanti (contratto di
 * `copy_sync`).
 */
export { busyPaths } from './copyBusy.ts';

interface SyncPair {
	key: string;
	local: Project;
	remote: Project;
}

class CopySyncStore {
	reports = $state<Record<string, CopySyncReport>>({});
	/**
	 * Coppie con un giro in corso: la tessera anima le frecce e il chip della
	 * barra mostra l'indicatore finche' c'e' almeno una chiave (R-MI-49,
	 * R-MI-50). Reattivo, a differenza del Set che serve solo a non sovrapporre
	 * due giri della stessa coppia.
	 */
	active = $state<Record<string, true>>({});
	/** Esito dell'ultimo giro concluso per coppia, per barra e avvisi (R-MI-51). */
	outcomes = $state<Record<string, SyncOutcome>>({});
	/** Ultimo giro concluso per coppia, in ms epoch (R-MI-50). */
	lastSyncAt = $state<Record<string, number>>({});
	/**
	 * Il motore dei giri (PF-L2, PF-L3, PERF-004): decide quando si chiede
	 * qualcosa all'altra macchina. Qui resta solo lo stato reattivo per la
	 * barra; il test di budget guida lo stesso motore con un orologio finto.
	 */
	private engine = new CopySyncEngine<SyncPair, CopySyncReport>({
		invoke: (command, args, options) => invoke(command as BackendCommand, args, options),
		timers: {
			setTimeout: (handler, ms) => window.setTimeout(handler, ms),
			clearTimeout: (id) => window.clearTimeout(id)
		},
		now: () => Date.now(),
		enabled: () => isTauri(),
		pairs: () => this.pairs(),
		machineOf: (pair) => pair.remote.machineId ?? '',
		localPath: (pair) => pair.local.canonicalProjectPath ?? '',
		remotePath: (pair) => pair.remote.canonicalProjectPath ?? '',
		pathKey: (path) => normalizeProjectPath(path).toLowerCase(),
		signature: (pair) => this.signature(pair),
		busyPaths: (pair) => busyPaths(pair.local),
		heldByGesture: (machine) => !!machine && pendingCalls.waitingOn(machine).count > 0,
		// Gli annunci valgono per coppia: interruttore spento e capacita'
		// negoziata dalla gemella (item 8, D-P5, R-MI-10).
		announces: (machine) => !perfLegacy('linkPush') && supportsGitState(machine),
		isVisible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
		applyPeerSummary: (machine, path, summary) =>
			githubStore.applyPeerSummary(machine, path, summary as GitUpstreamStatus),
		loadUpstreamStatus: (path, machine) => githubStore.loadUpstreamStatus(path, true, machine, true),
		onRoundStart: (pair) => {
			this.active[pair.key] = true;
			// Il fast-forward da origin aspetta la fine di questo giro invece di
			// ritentare a tempo perso (S3-04).
			beginCopyRound();
		},
		onRoundEnd: (pair) => {
			// Anche un giro che esce subito per la guardia occupata sblocca chi
			// aspetta: la cartella potrebbe essersi liberata dopo.
			endCopyRound();
			delete this.active[pair.key];
		},
		onReport: (pair, report) => this.applyReport(pair, report),
		// La frase per l'utente e' quella comune (C5): un rifiuto di
		// instradamento nomina la macchina invece dell'id (S3-link-front-08).
		describeError: (error) => routeErrorText(error),
		announceFailure: (pair, reason) => {
			const machine = pair.remote.machineId ?? '';
			const name = linkStore.machineFor(machine)?.name ?? machine;
			// Variante errore (S3-link-front-22): un guasto si annuncia come tale.
			machineAlertFeed.announce(m.copies_sync_error({ machine: name, error: reason }), 'error');
		}
	});
	/** Pulizia di `start()`: la pagina la chiama una volta sola. */
	private stopper: (() => void) | null = null;

	reportFor(localId: string, machine: string): CopySyncReport | null {
		if (!this.reachable(machine)) return null;
		return this.reports[reportKey(localId, machine)] ?? null;
	}

	/** Un giro che riguarda questa copia locale e' in corso? */
	runningFor(localId: string): boolean {
		const prefix = `${localId}|`;
		return Object.keys(this.active).some((key) => key.startsWith(prefix));
	}

	/**
	 * Finestra iniziale del sync automatico per questa copia locale (R-MI-93):
	 * un giro e' in corso oppure una gemella in linea non ha ancora chiuso il
	 * primo confronto. Finche' e' vero la striscia delle copie resta nascosta,
	 * perche' la divergenza letta prima del giro puo' essere transitoria.
	 */
	initialSyncPendingFor(localId: string): boolean {
		const prefix = `${localId}|`;
		if (Object.keys(this.active).some((key) => key.startsWith(prefix))) return true;
		const pairs = this.pairs().filter((pair) => pair.local.id === localId);
		if (pairs.length === 0) return false;
		return pairs.some((pair) => this.reports[pair.key] === undefined);
	}

	/** Almeno un giro in corso in tutta la finestra: anima il chip «Macchine». */
	get anyRunning(): boolean {
		return Object.keys(this.active).length > 0;
	}

	/** Ultima sincronizzazione di questa copia, tutte le gemelle: la piu' recente. */
	lastSyncFor(localId: string): number | null {
		const prefix = `${localId}|`;
		let latest: number | null = null;
		for (const [key, at] of Object.entries(this.lastSyncAt)) {
			if (!key.startsWith(prefix)) continue;
			if (latest === null || at > latest) latest = at;
		}
		return latest;
	}

	/** Esito dell'ultimo giro con una gemella raggiungibile. */
	outcomeFor(localId: string, machine: string): SyncOutcome | null {
		if (!this.reachable(machine)) return null;
		return this.outcomes[reportKey(localId, machine)] ?? null;
	}

	private reachable(machineId: string): boolean {
		const machine = linkStore.machineFor(machineId);
		return Boolean(machine?.online && machine.compatible);
	}

	/** Coppie (copia di questa macchina, gemella in linea e compatibile). */
	pairs(): SyncPair[] {
		const result: SyncPair[] = [];
		for (const group of projectOrder.groups) {
			const local = group.find(isLocal);
			if (!local?.canonicalProjectPath) continue;
			for (const remote of group) {
				if (remote === local || !remote.machineId || !remote.canonicalProjectPath) continue;
				// Al ritorno in linea il giro deve ripartire subito, anche se
				// cime e cartelle occupate sono le stesse di prima: lo stato
				// dell'impronta lo tiene il motore, che a macchina spenta non
				// ha coppie e quindi non la ricorda.
				if (!this.reachable(remote.machineId)) continue;
				result.push({ key: reportKey(local.id, remote.machineId), local, remote });
			}
		}
		return result;
	}

	/**
	 * Impronta di ciò che può cambiare l'esito: cime note delle due copie,
	 * numero di file modificati e cartelle occupate. Letta dentro un `$effect`,
	 * rilancia il giro quando l'altra macchina committa, quando l'editor salva
	 * o cambia i file aperti (R-MI-47: un file sporco che i commit non toccano
	 * non blocca piu', ma se tocca bisogna riprovare) o quando la corsia si libera.
	 * Le cartelle occupate stanno una per riga dopo lo stato Git: il motore le
	 * guarda solo al rilascio e se c'e' lavoro in sospeso.
	 */
	signature(pair: SyncPair): string {
		const remoteKey = pair.remote.canonicalProjectPath ? normalizeProjectPath(pair.remote.canonicalProjectPath).toLowerCase() : '';
		const localKey = pair.local.canonicalProjectPath ? normalizeProjectPath(pair.local.canonicalProjectPath).toLowerCase() : '';
		const remoteGit = remoteKey ? githubStore.upstreamByPath[remoteKey] : undefined;
		const localGit = localKey ? githubStore.upstreamByPath[localKey] : undefined;
		// Tutte le cime locali: un commit in corsia non muove `headCommit` della
		// radice ma cambia i conteggi delle copie. Senza watcher vivo il valore
		// puo' essere vecchio e non vale.
		const localPath = pair.local.canonicalProjectPath;
		const localHeads = localPath && gitStateStore.hasLocalWatcher(localPath)
			? gitStateStore.snapshotFor(localPath)?.headsFingerprint
			: null;
		const git = [
			remoteGit?.headCommit ?? '-',
			localGit?.headCommit ?? '-',
			localGit ? String(localGit.changedFiles ?? (localGit.hasUncommitted ? 1 : 0)) : '-',
			localHeads ?? HEADS_UNKNOWN
		].join('|');
		return [git, ...busyPaths(pair.local).sort()].join('\n');
	}

	/** Giro solo se l'impronta porta lavoro (effetto della pagina). */
	syncIfChanged(pair: SyncPair, signature: string): void {
		this.engine.syncIfChanged(pair, signature);
	}

	/** Giro di tutti i pari, con le regole del motore. */
	syncAll(): void {
		this.engine.syncAll();
	}

	/** Un giro subito per questa coppia (fine turno, «Allinea tutto»). */
	sync(pair: SyncPair): Promise<CopySyncReport | null> {
		return this.engine.sync(pair);
	}

	/** Esito di un giro nello stato reattivo della barra e degli avvisi (R-MI-51). */
	private applyReport(pair: SyncPair, report: CopySyncReport): void {
		this.reports[pair.key] = report;
		const moved = report.branches.filter((branch) =>
			branch.state === 'advanced' || branch.state === 'merged');
		const merged = report.branches.filter((branch) => branch.state === 'merged');
		this.outcomes[pair.key] = {
			at: Date.now(),
			machine: pair.remote.machineId ?? '',
			advanced: moved.reduce((count, branch) => count + branch.behind, 0),
			merged: merged.length > 0,
			journalOnly: merged.length > 0 && merged.every((branch) => branch.reason === 'journal'),
			blocked: report.branches
				.filter((branch) => branch.state === 'pending' && branch.reason)
				.map((branch) => ({ branch: branch.name, reason: branch.reason ?? '', behind: branch.behind })),
			// Tutte le cime: con la sola prima branch, un'altra che avanza due
			// volte dello stesso numero di commit darebbe la stessa firma.
			head: report.branches
				.filter((branch) => branch.local)
				.map((branch) => `${branch.name}@${branch.local}`)
				.sort()
				.join('|') || null
		};
		this.lastSyncAt[pair.key] = Date.now();
		if (moved.length > 0 && pair.local.canonicalProjectPath) {
			// Dopo un avanzamento la barra (stato git, divergenza) deve vederlo
			// subito e origin va riletto: i commit gia' pubblicati dall'altra
			// macchina non devono risultare «da pubblicare» (R-MI-58).
			void githubStore.loadUpstreamStatus(pair.local.canonicalProjectPath, true, undefined, true);
			void githubStore.checkRemote(pair.local.canonicalProjectPath, true);
		}
	}

	/**
	 * Avvia i giri automatici (R-MI-57): il motore con il suo schedulatore,
	 * gli annunci della gemella (PF-L2, PF-L3) e i segnali «sei tornato»:
	 * fuoco o visibilita' della finestra, progetto attivato, macchina tornata
	 * in linea. Restituisce la pulizia.
	 */
	start(): () => void {
		if (this.stopper !== null) return this.stopper;
		const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
		this.engine.start();
		const wake = () => this.engine.wake();

		// `link:git-heads` e' l'impronta del battito (il backend scrive solo
		// quando cambia) e l'annuncio `git://state` della gemella, che l'host
		// inoltra sulla stessa rotta. Con l'interruttore `linkPush` il backend
		// non lo emette: l'ascolto resta muto.
		const unlisten: Array<() => void> = [];
		if (typeof window !== 'undefined') {
			void listen<{ machine: string; root?: string }>('link:git-heads', (event) => {
				this.engine.peerGitState(event.payload?.machine ?? '', event.payload?.root);
			}).then((off) => unlisten.push(off), () => {});
		}
		// Solo al ritorno: nascondere la finestra non e' un segnale per rileggere.
		const onVisibility = () => {
			if (visible()) wake();
		};

		// Progetto attivato e macchina tornata in linea sono transizioni, non
		// valori: si guardano da un giro leggero invece che da un effetto, cosi'
		// `start()` resta chiamabile da qualunque punto (lo fa la pagina dentro
		// un `$effect`) senza creare una radice di effetti annidata.
		let activeId = untrack(() => projectStore.activeId);
		let online = untrack(() => this.onlineSignature());
		const transitions = setInterval(() => {
			// PERF-020: senza collegamento o gemella raggiungibile non c'e' nulla
			// da sincronizzare; al ritorno dei peer il cambio di firma sveglia.
			const reachable = linkStore.status.enabled
				&& linkStore.status.peers.some((peer) => peer.online && peer.compatible);
			const nextOnline = this.onlineSignature();
			if (!reachable) {
				online = nextOnline;
				return;
			}
			const nextActive = projectStore.activeId;
			const peerBack = nextOnline !== online && linkStore.status.peers.some((peer) => peer.online);
			const projectChanged = nextActive !== activeId;
			activeId = nextActive;
			online = nextOnline;
			if (peerBack || projectChanged) wake();
		}, TRANSITION_POLL_MS);

		if (typeof window !== 'undefined') {
			window.addEventListener('focus', wake);
			document.addEventListener('visibilitychange', onVisibility);
		}
		this.stopper = () => {
			this.engine.stop();
			clearInterval(transitions);
			for (const off of unlisten) off();
			unlisten.length = 0;
			if (typeof window !== 'undefined') {
				window.removeEventListener('focus', wake);
				document.removeEventListener('visibilitychange', onVisibility);
			}
			this.stopper = null;
		};
		return this.stopper;
	}

	/** Chi e' in linea adesso: la forma cambia solo quando cambia la presenza. */
	private onlineSignature(): string {
		return linkStore.status.peers.map((peer) => `${peer.id}:${peer.online}`).join('|');
	}

	/**
	 * Branch divergenti con la gemella che li ha causati e i file in conflitto
	 * (R-MI-61): serve a «Risolvi», che deve sapere quale ref unire.
	 */
	divergedDetails(local: Project): Array<{ branch: BranchSync; machine: string }> {
		const prefix = `${local.id}|`;
		const seen = new Set<string>();
		const result: Array<{ branch: BranchSync; machine: string }> = [];
		for (const [key, report] of Object.entries(this.reports)) {
			if (!key.startsWith(prefix)) continue;
			const machine = key.slice(prefix.length);
			if (!this.reachable(machine)) continue;
			for (const branch of report.branches) {
				if (branch.state !== 'diverged' || seen.has(branch.name)) continue;
				seen.add(branch.name);
				result.push({ branch, machine });
			}
		}
		return result;
	}

	/** Branch che collidono per maiuscole con una gemella in linea (R-MI-35). */
	caseConflicts(local: Project): CaseConflict[] {
		const seen = new Set<string>();
		const result: CaseConflict[] = [];
		for (const report of this.liveReports(local)) {
			for (const branch of report.branches) {
				if (branch.state !== 'caseConflict' || seen.has(branch.name)) continue;
				seen.add(branch.name);
				result.push({ branch: branch.name, other: branch.reason ?? '' });
			}
		}
		return result;
	}

	/** Branch indietro che aspettano la cartella libera («da aggiornare»). */
	pendingBranches(local: Project): BranchSync[] {
		const seen = new Set<string>();
		const result: BranchSync[] = [];
		for (const report of this.liveReports(local)) {
			for (const branch of report.branches) {
				if (branch.state === 'pending' && !seen.has(branch.name)) {
					seen.add(branch.name);
					result.push(branch);
				}
			}
		}
		return result;
	}

	/** Rami che esistono solo sulle gemelle raggiungibili, con la loro macchina (RAM-017). */
	peerOnlyBranches(local: Project): { branch: string; machineId: string }[] {
		return this.liveReports(local).flatMap((report) =>
			report.branches
				.filter((branch) => branch.state === 'onlyPeer')
				.map((branch) => ({ branch: branch.name, machineId: report.machine })));
	}

	/**
	 * Esiti delle gemelle ancora raggiungibili. Quello di una macchina spenta
	 * descrive com'era al suo ultimo giro: lasciava accesi «≠» e «da
	 * aggiornare» per ore, finché la macchina non tornava (M9).
	 */
	private liveReports(local: Project): CopySyncReport[] {
		const result: CopySyncReport[] = [];
		const prefix = `${local.id}|`;
		for (const [key, report] of Object.entries(this.reports)) {
			if (!key.startsWith(prefix)) continue;
			if (this.reachable(key.slice(prefix.length))) result.push(report);
		}
		return result;
	}
}

export const copySyncStore = new CopySyncStore();
