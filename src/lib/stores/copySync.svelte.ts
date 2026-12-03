/**
 * Sincronizzazione delle copie dello stesso progetto su più macchine
 * (R-MI-26, R-MI-27). Ogni finestra si occupa solo delle proprie copie: legge
 * i commit delle gemelle in linea e avanza con un fast-forward quando la
 * cartella è libera. Chi possiede la copia è anche l'unico che sa se l'editor
 * ha file non salvati o un agente sta scrivendo lì.
 */

import { untrack } from 'svelte';
import { invoke, isTauri, LOCAL_MACHINE, routeErrorText } from '#lib/backend/ipc.ts';
import { pendingCalls } from '#lib/backend/pendingCalls.svelte.ts';
import { linkStore } from '#lib/backend/link.svelte.ts';
import { m } from '#lib/paraglide/messages.js';
import { githubStore } from './github.svelte';
import { busyPaths } from './copyBusy.ts';
import { beginCopyRound, endCopyRound } from './copyRound.ts';
import { machineAlertFeed } from './machineAlertFeed.svelte.ts';
import { normalizeProjectPath, projectStore, type Project } from './projects.svelte';
import { projectOrder } from './projectOrder.svelte';
import type { CaseConflict } from './projectCopies.ts';
import {
	emptySyncRetry,
	recordSyncFailure,
	recordSyncSuccess,
	syncDue,
	syncRetryDelay,
	type SyncRetryState
} from './copySyncRetry.ts';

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

/** Ogni quanto si rilegge l'altra macchina anche senza segnali di cambio. */
const SYNC_INTERVAL_MS = 60_000;
/** Con la finestra visibile le cime delle gemelle si rileggono spesso (R-MI-57). */
const HEAD_REFRESH_VISIBLE_MS = 10_000;
/** Da nascosta basta un minuto: nessuno sta guardando la tessera. */
const HEAD_REFRESH_HIDDEN_MS = 60_000;
/** Ogni quanto si guarda se il progetto attivo o le macchine in linea sono cambiati. */
const TRANSITION_POLL_MS = 2_000;
/** Attesa prima di riprovare un giro di fondo sospeso da un gesto (R-MI-89). */
const BACKGROUND_RESUME_MS = 1_000;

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
	private inFlight = new Set<string>();
	private signatures = new Map<string, string>();
	/** Cima dell'ultima lettura completa per (percorso gemello): `git_upstream_status` solo se cambia. */
	private peerHeads = new Map<string, string>();
	private headReads = new Set<string>();
	/** Fallimenti e attese per coppia (R-MI-57). */
	private retryHistory = new Map<string, SyncRetryState>();
	private retryTimers = new Map<string, number>();
	/** Riprova dei giri sospesi da un gesto (R-MI-89), separata dai ritenti lenti. */
	private resumeTimers = new Map<string, number>();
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
				if (!this.reachable(remote.machineId)) {
					// Al ritorno in linea il giro deve ripartire subito, anche se
					// cime e cartelle occupate sono le stesse di prima.
					this.signatures.delete(reportKey(local.id, remote.machineId));
					continue;
				}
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
	 */
	signature(pair: SyncPair): string {
		const remoteKey = pair.remote.canonicalProjectPath ? normalizeProjectPath(pair.remote.canonicalProjectPath).toLowerCase() : '';
		const localKey = pair.local.canonicalProjectPath ? normalizeProjectPath(pair.local.canonicalProjectPath).toLowerCase() : '';
		const remoteGit = remoteKey ? githubStore.upstreamByPath[remoteKey] : undefined;
		const localGit = localKey ? githubStore.upstreamByPath[localKey] : undefined;
		return [
			remoteGit?.headCommit ?? '-',
			localGit?.headCommit ?? '-',
			localGit ? String(localGit.changedFiles ?? (localGit.hasUncommitted ? 1 : 0)) : '-',
			...busyPaths(pair.local).sort()
		].join('|');
	}

	/** Giro solo se l'impronta è cambiata dall'ultimo. */
	syncIfChanged(pair: SyncPair, signature: string): void {
		if (this.signatures.get(pair.key) === signature) return;
		this.signatures.set(pair.key, signature);
		void this.sync(pair);
	}

	/**
	 * Giro di tutti i pari. Chi ha appena fallito aspetta la sua attesa
	 * crescente: ci pensa il timer di `scheduleRetry`, non il minuto, o si
	 * tenterebbe a ogni giro vanificando il ritento lento (R-MI-57).
	 * Chi ha gia' sincronizzato poco fa con la stessa impronta viene saltato:
	 * il giro completo costa un `copy_sync` per coppia (S3-link-front-29).
	 */
	syncAll(): void {
		const now = Date.now();
		for (const pair of this.pairs()) {
			if (!syncDue(this.retryHistory.get(pair.key) ?? emptySyncRetry(), now)) continue;
			const last = this.lastSyncAt[pair.key] ?? 0;
			if (now - last < SYNC_INTERVAL_MS && this.signatures.get(pair.key) === this.signature(pair)) continue;
			void this.sync(pair);
		}
	}

	/** Un gesto aspetta questa macchina? I giri di fondo si sospendono (R-MI-89). */
	private heldByGesture(machine: string | null | undefined): boolean {
		return !!machine && pendingCalls.waitingOn(machine).count > 0;
	}

	/** Riprova un giro sospeso appena il gesto ha finito, senza perdere l'impronta. */
	private resumeWhenIdle(pair: SyncPair): void {
		if (this.resumeTimers.has(pair.key)) return;
		this.signatures.delete(pair.key);
		const timer = window.setTimeout(() => {
			this.resumeTimers.delete(pair.key);
			void this.sync(pair);
		}, BACKGROUND_RESUME_MS);
		this.resumeTimers.set(pair.key, timer);
	}

	async sync(pair: SyncPair): Promise<CopySyncReport | null> {
		if (!isTauri() || this.inFlight.has(pair.key)) return null;
		// TM-11 (R-MI-89): la macchina sta rispondendo a un gesto. Il giro di
		// fondo aspetta: contendere il posto allungherebbe proprio quel gesto.
		if (this.heldByGesture(pair.remote.machineId)) {
			this.resumeWhenIdle(pair);
			return null;
		}
		this.inFlight.add(pair.key);
		this.active[pair.key] = true;
		// Il fast-forward da origin aspetta la fine di questo giro invece di
		// ritentare a tempo perso (S3-04).
		beginCopyRound();
		try {
			const report = await invoke<CopySyncReport>('copy_sync', {
				projectPath: pair.local.canonicalProjectPath,
				machine: pair.remote.machineId,
				peerPath: pair.remote.canonicalProjectPath,
				busyPaths: busyPaths(pair.local)
			}, { background: true });
			// Giro non avvenuto perche' la cartella era gia' occupata (C2):
			// non e' un esito, si riprova al giro successivo senza avvisare.
			if (report.skipped) return null;
			this.reports[pair.key] = report;
			this.retryHistory.set(pair.key, recordSyncSuccess());
			const moved = report.branches.filter((branch) =>
				branch.state === 'advanced' || branch.state === 'merged');
			const merged = report.branches.filter((branch) => branch.state === 'merged');
			this.outcomes[pair.key] = {
				at: Date.now(),
				machine: pair.remote.machineId ?? '',
				advanced: moved.reduce((count, branch) => count + branch.behind, 0),
				merged: merged.length > 0,
				journalOnly: merged.some((branch) => branch.reason === 'journal'),
				blocked: report.branches
					.filter((branch) => branch.state === 'pending' && branch.reason)
					.map((branch) => ({ branch: branch.name, reason: branch.reason ?? '', behind: branch.behind })),
				head: report.branches.find((branch) => branch.local)?.local ?? null
			};
			this.lastSyncAt[pair.key] = Date.now();
			if (moved.length > 0 && pair.local.canonicalProjectPath) {
				// Dopo un avanzamento la barra (stato git, divergenza) deve vederlo
				// subito e origin va riletto: i commit gia' pubblicati dall'altra
				// macchina non devono risultare «da pubblicare» (R-MI-58).
				void githubStore.loadUpstreamStatus(pair.local.canonicalProjectPath, true, undefined, true);
				void githubStore.checkRemote(pair.local.canonicalProjectPath, true);
			}
			return report;
		} catch (error) {
			// Un giro gia' in corso nel backend non e' un errore da mostrare:
			// fino a qui era l'unico modo di riconoscerlo (S2-06, C2).
			const text = String(error);
			if (text.includes('sync already running')) return null;
			// La frase per l'utente e' quella comune (C5): un rifiuto di
			// instradamento nomina la macchina invece dell'id (S3-link-front-08).
			this.failed(pair, routeErrorText(error));
			return null;
		} finally {
			// Anche un giro che esce subito per la guardia occupata sblocca chi
			// aspetta: la cartella potrebbe essersi liberata dopo.
			endCopyRound();
			this.inFlight.delete(pair.key);
			delete this.active[pair.key];
		}
	}

	/**
	 * Un giro fallito (R-MI-57): si ritenta con attesa crescente e, dopo tre
	 * fallimenti di fila, l'avviso delle macchine lo dice una volta sola. Gli
	 * errori non restano piu' solo nel pannello.
	 */
	private failed(pair: SyncPair, reason: string): void {
		const previous = this.retryHistory.get(pair.key) ?? emptySyncRetry();
		const { state, alertReason } = recordSyncFailure(previous, reason, Date.now());
		this.retryHistory.set(pair.key, state);
		if (alertReason !== null) {
			const machine = pair.remote.machineId ?? '';
			const name = linkStore.machineFor(machine)?.name ?? machine;
			// Variante errore (S3-link-front-22): un guasto si annuncia come tale,
			// non con la stessa veste neutra di «Diario, changelog e documenti uniti».
			machineAlertFeed.announce(m.copies_sync_error({ machine: name, error: alertReason }), 'error');
		}
		this.scheduleRetry(pair, syncRetryDelay(state.failures));
	}

	private scheduleRetry(pair: SyncPair, delay: number): void {
		window.clearTimeout(this.retryTimers.get(pair.key));
		this.retryTimers.set(pair.key, window.setTimeout(() => {
			this.retryTimers.delete(pair.key);
			void this.sync(pair);
		}, delay));
	}

	/**
	 * Rilegge la cima delle copie gemelle: e' l'unico modo perche' un commit
	 * dell'altra macchina si veda entro dieci secondi (R-MI-57). La cima si
	 * legge con `copy_sync_heads` (un solo `for-each-ref`); lo stato completo
	 * (`git_upstream_status`, che sull'altra macchina costa un `git status` di
	 * tutta la cartella) si rilegge solo quando la cima e' cambiata, al fuoco
	 * della finestra e da chi mostra la striscia (S3-link-front-07).
	 */
	private refreshPeerHeads(force = false): void {
		for (const pair of this.pairs()) void this.readPeerHead(pair, force);
	}

	/**
	 * `force` solo per i segnali «sei tornato» (fuoco, progetto attivato,
	 * macchina rientrata): li' lo stato completo va riletto anche a cima
	 * invariata, perche' puo' essere cambiato altro (branch, upstream).
	 */
	private async readPeerHead(pair: SyncPair, force: boolean): Promise<void> {
		const path = pair.remote.canonicalProjectPath;
		const machine = pair.remote.machineId;
		if (!path || !machine) return;
		// TM-11: la cima si rilegge al prossimo giro (10 s) se un gesto aspetta.
		if (this.heldByGesture(machine)) return;
		const key = `${machine}\u0000${normalizeProjectPath(path).toLowerCase()}`;
		if (this.headReads.has(key)) return;
		this.headReads.add(key);
		try {
			const heads = await invoke<CopyHeads>('copy_sync_heads', { projectPath: path }, { machine });
			const head = heads.branches
				.map((branch) => `${branch.name}@${branch.commit}`)
				.sort()
				.join('|');
			const changed = this.peerHeads.get(key) !== head;
			this.peerHeads.set(key, head);
			// Solo una cima nuova vale uno stato completo: sull'altra macchina
			// `git_upstream_status` legge tutta la cartella (S3-link-front-07).
			if (!changed && !force) return;
			await githubStore.loadUpstreamStatus(path, true, machine, true);
		} catch {
			// Gemella irraggiungibile: al ritorno in linea si rilegge comunque.
			this.peerHeads.delete(key);
		} finally {
			this.headReads.delete(key);
		}
	}

	/**
	 * Avvia i giri automatici (R-MI-57): un giro quando cambia un'impronta
	 * (effetto della pagina), il ritmo breve sulle cime delle gemelle, e i
	 * segnali che dicono «sei tornato»: fuoco o visibilita' della finestra,
	 * progetto attivato, macchina tornata in linea. Il minuto resta come rete
	 * di sicurezza. Restituisce la pulizia.
	 */
	start(): () => void {
		if (this.stopper !== null) return this.stopper;
		const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
		// Sfasato rispetto ai giri da 60 s della barra (`enqueueGitFetch`, S3-04):
		// partendo insieme si contendevano il SyncGuard a ogni giro. Il primo
		// giro e' a meta' intervallo, poi il ritmo e' quello di sempre.
		let timer: number | null = window.setTimeout(() => {
			this.syncAll();
			timer = window.setInterval(() => this.syncAll(), SYNC_INTERVAL_MS);
		}, SYNC_INTERVAL_MS / 2);
		// Visibile si legge ogni dieci secondi; da nascosta basta un tick su sei.
		let ticks = 0;
		const heads = setInterval(() => {
			ticks += 1;
			if (visible() || ticks % (HEAD_REFRESH_HIDDEN_MS / HEAD_REFRESH_VISIBLE_MS) === 0) {
				this.refreshPeerHeads();
			}
		}, HEAD_REFRESH_VISIBLE_MS);
		const wake = () => {
			this.refreshPeerHeads(true);
			this.syncAll();
		};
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
			const nextActive = projectStore.activeId;
			const nextOnline = this.onlineSignature();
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
			// Il primo giro e' un timeout, poi diventa un intervallo: si azzera
			// anche il riferimento, cosi' un secondo `start()` non lo riusa.
			if (timer !== null) {
				clearInterval(timer);
				timer = null;
			}
			clearInterval(heads);
			clearInterval(transitions);
			if (typeof window !== 'undefined') {
				window.removeEventListener('focus', wake);
				document.removeEventListener('visibilitychange', onVisibility);
			}
			for (const id of this.retryTimers.values()) window.clearTimeout(id);
			this.retryTimers.clear();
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
