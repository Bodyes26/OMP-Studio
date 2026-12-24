import { BackendRouteError, invoke, LOCAL_MACHINE, routeErrorText, type MachineId } from '#lib/backend/ipc.ts';
import { projectStore, normalizeProjectPath, joinProjectPath } from './projects.svelte';
import { conflictFiles } from '#lib/agent/machineSwitch.ts';
import { busyPaths } from './copyBusy.ts';
import { copyRoundIdle, copyRoundRunning } from './copyRound.ts';
import { settingsStore } from './settings.svelte';
import { notificationManager } from './notifications.svelte';
import { m } from '#lib/paraglide/messages.js';
import { ActionsPollGate } from './actionsPollGate';
import { machineFeedback } from './machineFeedback.svelte';
import { pendingCalls } from '#lib/backend/pendingCalls.svelte.ts';
import { gitStateStore, type GitStateSnapshot } from './gitState.svelte.ts';
import {
	ActionRunTracker,
	actionCommitShort,
	actionNotificationKind,
	defaultGithubActionProjectPrefs,
	findFailedJobName,
	isStudioRepoSlug,
	resolveWorkflowPrefs,
	type GithubActionJob,
	type GithubActionProjectPrefs,
	type GithubActionRun,
	type GithubActionWorkflow,
	type GithubActionWorkflowPrefs
} from './githubActions.ts';

export type {
	GithubActionJob,
	GithubActionProjectPrefs,
	GithubActionRun,
	GithubActionStep,
	GithubActionWorkflow,
	GithubActionWorkflowPrefs
} from './githubActions.ts';

export interface GithubAuthStatus {
	installed: boolean;
	authenticated: boolean;
	username: string | null;
	name: string | null;
	avatarUrl: string | null;
	method: 'gh_cli' | 'token' | 'none';
	protocol: 'https' | 'ssh';
	error: string | null;
}

export interface DetectedGithubRemote {
	folderName: string;
	path: string;
	repoOwner: string;
	repoName: string;
	fullName: string;
	url: string;
}

export interface GithubRemoteRepo {
	name: string;
	fullName: string;
	isPrivate: boolean;
	description: string | null;
	url: string;
	sshUrl: string | null;
	defaultBranch: string;
	updatedAt: string;
}

export interface CommitSummary {
	hash: string;
	shortHash: string;
	subject: string;
	author: string;
	date: string;
}

export interface GitUpstreamStatus {
	isGit: boolean;
	branch: string;
	upstream: string | null;
	ahead: number;
	behind: number;
	incomingCommits: CommitSummary[];
	outgoingCommits: CommitSummary[];
	hasUncommitted: boolean;
	/** `owner/repo` in minuscolo: lo stesso valore su ogni copia (R-MI-12). */
	repoSlug?: string | null;
	/** Primo commit: identifica le copie senza origin condiviso. */
	rootCommit?: string | null;
	/** Commit corrente: due copie sullo stesso branch con HEAD diversi divergono (R-MI-22). */
	headCommit?: string | null;
	/** File con modifiche non committate; assente dagli host precedenti. */
	changedFiles?: number;
}

/** Una branch locale avanzata o ferma rispetto alla sua upstream (R-MI-58). */
export interface UpstreamSyncState {
	name: string;
	upstream: string;
	ahead: number;
	behind: number;
	state: 'equal' | 'ahead' | 'diverged' | 'advanced' | 'pending';
	reason: string | null;
}

export interface FastForwardReport {
	branches: UpstreamSyncState[];
	/**
	 * Avanzamento non tentato perche' la cartella aveva gia' una
	 * sincronizzazione in corso (S2-06, contratto C2): `"busy"`. Non e' un
	 * errore e non dice nulla sui commit da scaricare.
	 */
	skipped?: string | null;
}

/** Tentativi quando la cartella ha gia' un giro in corso (come `sessionMove.ts`). */
const GUARD_RETRIES = 8;
const GUARD_WAIT_MS = 400;

/** Proiezione dello stato unico nella forma che le tessere leggono gia'. */
function upstreamFromState(state: GitStateSnapshot): GitUpstreamStatus {
	return {
		isGit: state.isGit,
		branch: state.branch,
		upstream: state.upstream,
		ahead: state.ahead,
		behind: state.behind,
		incomingCommits: state.incomingCommits,
		outgoingCommits: state.outgoingCommits,
		hasUncommitted: state.hasUncommitted,
		repoSlug: state.repoSlug,
		rootCommit: state.rootCommit,
		headCommit: state.headCommit,
		changedFiles: state.changedFiles
	};
}

class GithubStore {
	status = $state<GithubAuthStatus>({
		installed: false,
		authenticated: false,
		username: null,
		name: null,
		avatarUrl: null,
		method: 'none',
		protocol: 'https',
		error: null
	});

	isLoadingStatus = $state(false);
	isLoadingRepos = $state(false);
	isInstallingCli = $state(false);
	remoteRepos = $state<GithubRemoteRepo[]>([]);
	reposError = $state<string | null>(null);

	localRemotes = $state<DetectedGithubRemote[]>([]);
	isLoadingRemotes = $state(false);

	cloningRepoUrl = $state<string | null>(null);
	cloneError = $state<string | null>(null);
	private cloningTarget: string | null = null;

	upstreamByPath = $state<Record<string, GitUpstreamStatus>>({});
	isSyncingByPath = $state<Record<string, boolean>>({});
	remoteErrorByPath = $state<Record<string, string | null>>({});

	actionsByPath = $state<Record<string, GithubActionRun[]>>({});
	/** Ultime esecuzioni lette per progetto+branch, chiave come `ActionsPollGate`. */
	actionsByKey = $state<Record<string, GithubActionRun[]>>({});
	private actionsByBranch = new Map<string, GithubActionRun[]>();
	isLoadingActionsByPath = $state<Record<string, boolean>>({});
	isLoadingActionsByKey = $state<Record<string, boolean>>({});
	actionsErrorByKey = $state<Record<string, string | null>>({});
	actionJobsByKey = $state<Record<string, GithubActionJob[]>>({});
	actionJobsLoadingByKey = $state<Record<string, boolean>>({});
	actionJobsErrorByKey = $state<Record<string, string | null>>({});
	actionWorkflowsByPath = $state<Record<string, GithubActionWorkflow[]>>({});
	actionWorkflowsLoadingByPath = $state<Record<string, boolean>>({});
	actionWorkflowsErrorByPath = $state<Record<string, string | null>>({});
	/** `owner/repo` GitHub noto per progetto, letto dalle risposte Actions. */
	actionRepoSlugByPath = $state<Record<string, string>>({});
	private actionRunTracker = new ActionRunTracker();
	private actionsMonitorPolling = false;
	private ACTIONS_MONITOR_TICK_MS = 15_000;

	private upstreamUpdatedAt = new Map<string, number>();
	/**
	 * Macchina che ha prodotto lo stato in `upstreamByPath` per ogni percorso.
	 * La mappa resta indicizzata per percorso (la leggono pannelli e badge), ma
	 * l'identità va letta solo dalla copia che possiede davvero quel percorso:
	 * senza questo due macchine con `C:\dev\omp` si scambiavano il repository
	 * (R-MI-45).
	 */
	private upstreamOwner = new Map<string, MachineId>();
	private upstreamPending = new Map<string, Promise<GitUpstreamStatus | null>>();
	private UPSTREAM_CACHE_TTL_MS = 5_000;
	private remoteCheckedAt = new Map<string, number>();
	private remotePending = new Map<string, Promise<void>>();
	private notifiedIncoming = new Map<string, string>();
	private REMOTE_CHECK_INTERVAL_MS = 5 * 60_000;
	/** Riprova di un controllo di fondo sospeso da un gesto (R-MI-89). */
	private remoteResumeTimers = new Map<string, number>();

	private actionsGate = new ActionsPollGate();

	private lastReposFetch = 0;
	private REPOS_CACHE_TTL_MS = 60_000;

	constructor() {
		void this.loadStatus();
	}

	async loadStatus(): Promise<GithubAuthStatus> {
		this.isLoadingStatus = true;
		try {
			const res = await invoke<GithubAuthStatus>('github_get_status');
			this.status = res;
			return res;
		} catch (e) {
			console.error('github_get_status', e);
			this.status = {
				installed: false,
				authenticated: false,
				username: null,
				name: null,
				avatarUrl: null,
				method: 'none',
				protocol: 'https',
				error: String(e)
			};
			return this.status;
		} finally {
			this.isLoadingStatus = false;
		}
	}

	/**
	 * Collega Studio alla GitHub CLI: annulla un precedente «Disconnetti solo
	 * Studio», dopo il quale il backend ignora gh, e rilegge lo stato.
	 */
	async useGhCli(): Promise<GithubAuthStatus> {
		this.isLoadingStatus = true;
		try {
			const res = await invoke<GithubAuthStatus>('github_use_gh_cli');
			this.status = res;
			if (res.authenticated) {
				void this.loadRemoteRepos(true);
			}
			return res;
		} catch (e) {
			console.error('github_use_gh_cli', e);
			return await this.loadStatus();
		} finally {
			this.isLoadingStatus = false;
		}
	}

	async setToken(token: string): Promise<GithubAuthStatus> {
		this.isLoadingStatus = true;
		try {
			const res = await invoke<GithubAuthStatus>('github_set_token', { token });
			this.status = res;
			if (res.authenticated) {
				void this.loadRemoteRepos(true);
			}
			return res;
		} finally {
			this.isLoadingStatus = false;
		}
	}

	/**
	 * Scollega Studio da GitHub. `alsoGhCli` esegue anche `gh auth logout`:
	 * l'account di gh e' condiviso con terminale e altri strumenti, quindi lo si
	 * tocca solo su richiesta esplicita.
	 */
	async logout(opts: { alsoGhCli?: boolean } = {}): Promise<void> {
		try {
			await invoke('github_logout', { alsoGhCli: opts.alsoGhCli ?? false });
			this.status = {
				installed: this.status.installed,
				authenticated: false,
				username: null,
				name: null,
				avatarUrl: null,
				method: 'none',
				protocol: 'https',
				error: null
			};
			this.remoteRepos = [];
		} catch (e) {
			console.error('github_logout', e);
		}
	}

	async installCli(): Promise<string> {
		this.isInstallingCli = true;
		try {
			const msg = await invoke<string>('github_install_cli');
			await this.loadStatus();
			return msg;
		} finally {
			this.isInstallingCli = false;
		}
	}

	async loadRemoteRepos(force = false): Promise<GithubRemoteRepo[]> {
		if (!this.status.authenticated) return [];
		const now = Date.now();
		if (!force && this.remoteRepos.length > 0 && now - this.lastReposFetch < this.REPOS_CACHE_TTL_MS) {
			return this.remoteRepos;
		}

		this.isLoadingRepos = true;
		this.reposError = null;
		try {
			const repos = await invoke<GithubRemoteRepo[]>('github_list_remote_repos', { limit: 100 });
			this.remoteRepos = repos;
			this.lastReposFetch = Date.now();
			return repos;
		} catch (e) {
			this.reposError = String(e);
			console.error('github_list_remote_repos', e);
			return [];
		} finally {
			this.isLoadingRepos = false;
		}
	}

	async detectLocalRemotes(projectRoot?: string): Promise<DetectedGithubRemote[]> {
		const root = projectRoot || projectStore.projectRoot;
		if (!root) return [];
		this.isLoadingRemotes = true;
		try {
			const list = await invoke<DetectedGithubRemote[]>('project_detect_github_remotes', {
				projectRoot: root
			});
			this.localRemotes = list;
			return list;
		} catch (e) {
			console.error('project_detect_github_remotes', e);
			return [];
		} finally {
			this.isLoadingRemotes = false;
		}
	}

	async cloneRepo(repoUrl: string, targetPath?: string): Promise<string> {
		this.cloningRepoUrl = repoUrl;
		this.cloneError = null;
		try {
			let destination = targetPath;
			if (!destination) {
				// Estrae nome cartella dall'URL
				const clean = repoUrl.trim().replace(/\.git$/, '');
				const folderName = clean.split('/').pop() || 'cloned-repo';
				destination = joinProjectPath(projectStore.projectRoot, folderName);
			}
			// Il clone non ha scadenza (D7): l'unico modo di fermarlo e'
			// l'annullamento, che il backend riconosce dalla cartella di arrivo.
			this.cloningTarget = destination;

			const clonedPath = await invoke<string>('github_clone_repo', {
				repoUrl,
				targetPath: destination
			});

			// Apri subito il progetto in Studio
			projectStore.openProject(clonedPath);
			void this.detectLocalRemotes();
			return clonedPath;
		} catch (e) {
			this.cloneError = String(e);
			throw e;
		} finally {
			this.cloningRepoUrl = null;
			this.cloningTarget = null;
		}
	}

	/** Ferma il clone in corso; la cartella parziale la toglie il backend. */
	async cancelClone(): Promise<void> {
		if (!this.cloningTarget) return;
		await invoke('github_cancel_clone', { targetPath: this.cloningTarget });
	}

	/** Indica se lo stato upstream per il percorso e' stato aggiornato di recente. */
	wasUpstreamRefreshedRecently(projectPath: string, thresholdMs = this.UPSTREAM_CACHE_TTL_MS): boolean {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (!key) return false;
		return Date.now() - (this.upstreamUpdatedAt.get(key) ?? 0) < thresholdMs;
	}

	/** Invalida la cache upstream per forzare una nuova verifica remota. */
	markUpstreamStale(projectPath?: string): void {
		if (projectPath) {
			const key = normalizeProjectPath(projectPath).toLowerCase();
			if (key) this.upstreamUpdatedAt.delete(key);
		} else {
			this.upstreamUpdatedAt.clear();
		}
	}

	/** Marca obsoleti gli upstream di tutti i progetti tranne quello indicato. */
	markOtherUpstreamsStale(exceptProjectPath: string): void {
		const keepKey = normalizeProjectPath(exceptProjectPath).toLowerCase();
		for (const key of this.upstreamUpdatedAt.keys()) {
			if (key !== keepKey) {
				this.upstreamUpdatedAt.delete(key);
			}
		}
	}

	/**
	 * Stato upstream del percorso solo se l'ultima lettura l'ha fatta la
	 * macchina indicata: la mappa è per percorso, quindi due macchine con
	 * `C:\dev\omp` condividerebbero la chiave. `null` = non ancora letto da
	 * quella macchina, e chi fonde le tessere usa l'identità nota (R-MI-45).
	 */
	upstreamFor(machine: MachineId | null | undefined, projectPath: string | null | undefined): GitUpstreamStatus | null {
		const key = normalizeProjectPath(projectPath ?? '').toLowerCase();
		if (!key) return null;
		if ((this.upstreamOwner.get(key) ?? LOCAL_MACHINE) !== (machine || LOCAL_MACHINE)) return null;
		return this.upstreamByPath[key] ?? null;
	}

	/**
	 * `background` dichiara una lettura di fondo (poller): viaggia con priorita'
	 * bassa sull'host e non entra nel registro dei gesti (R-MI-89).
	 */
	async loadUpstreamStatus(projectPath: string, force = false, machine?: MachineId, background = false): Promise<GitUpstreamStatus | null> {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (!key) return null;
		// La macchina che possiede il percorso decide l'identità: se il
		// chiamante la conosce (una tessera remota) va usata, perché
		// `machineOfPath` preferisce la copia locale a parità di percorso.
		const owner = machine ?? projectStore.machineOfPath(projectPath);

		const cachedAt = this.upstreamUpdatedAt.get(key) ?? 0;
		if (!force && Date.now() - cachedAt < this.UPSTREAM_CACHE_TTL_MS && this.upstreamOwner.get(key) === owner) {
			return this.upstreamByPath[key] ?? null;
		}

		// La richiesta in corso è per macchina+percorso: la stessa cartella su
		// due macchine sono due letture diverse (R-MI-45).
		const pendingKey = `${owner}\u0000${key}`;
		const current = this.upstreamPending.get(pendingKey);
		if (current) return current;

		const request = (async () => {
			try {
				// PF-G1: barra superiore, pannello e copie leggono lo stesso stato
				// del repository; il comando di prima resta per l'interruttore
				// `gitWatch` e per gli host che non hanno ancora lo stato unico.
				const shared = await gitStateStore.load(projectPath, {
					machine: owner,
					background,
					force
				});
				const status = shared ? upstreamFromState(shared) : await invoke<GitUpstreamStatus>('git_upstream_status', { projectPath }, { machine: owner, background });
				// La macchina prima del valore: chi legge la mappa deve trovare
				// già coerenti stato e proprietario.
				this.upstreamOwner.set(key, owner);
				this.upstreamByPath[key] = status;
				this.upstreamUpdatedAt.set(key, Date.now());
				// Lo stato git è la conferma dell'identità: vale subito e, per le
				// copie locali, resta nel record per il prossimo avvio (R-MI-45).
				projectStore.rememberGitIdentity(owner, projectPath, status);
				return status;
			} catch (e) {
				// Un rifiuto di instradamento (macchina spenta) arriva a ogni giro
				// dei poller: nel registro va a INFO con la frase per l'utente, non
				// come errore in inglese con l'id della macchina (S3-link-front-08).
				if (e instanceof BackendRouteError) routeErrorText(e);
				else console.error('git_upstream_status', e);
				return null;
			} finally {
				this.upstreamPending.delete(pendingKey);
			}
		})();

		this.upstreamPending.set(pendingKey, request);
		return request;
	}

	/**
	 * Stato Git di una copia annunciato dalla gemella (PF-L2/PF-L3): stesso
	 * posto e stessa chiave di `loadUpstreamStatus`, cosi' tessera e pannello
	 * mostrano il riassunto ricevuto senza una richiesta a ogni apertura
	 * (PERF-005). La macchina va dichiarata: a parita' di percorso la copia
	 * locale vincerebbe (R-MI-45). Non e' un gesto: nessun registro di errore.
	 */
	applyPeerSummary(machine: MachineId, projectPath: string, summary: GitUpstreamStatus): void {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (!key) return;
		this.upstreamOwner.set(key, machine);
		this.upstreamByPath[key] = summary;
		this.upstreamUpdatedAt.set(key, Date.now());
		// Come `loadUpstreamStatus`: lo stato Git conferma l'identita' della copia.
		projectStore.rememberGitIdentity(machine, projectPath, summary);
	}

	/**
	 * Avanza da sole le branch solo indietro rispetto a origin (R-MI-58), con
	 * le stesse regole della gemella: mai merge, rebase o reset verso origin.
	 * Non fa fetch: chi chiama ha appena letto origin.
	 *
	 * `copy_sync` prende la stessa guardia per la stessa cartella e puo' tenerla
	 * attraverso le chiamate di rete (S2-06): con la cartella occupata si
	 * aspetta la fine di quel giro, non un tempo fisso, e si riprova
	 * (S3-link-front-04).
	 */
	async fastForwardUpstream(projectPath: string, busy: string[]): Promise<FastForwardReport | null> {
		// Un giro delle copie libera la cartella una volta sola: si aspetta la
		// sua fine prima di contare i tentativi brevi.
		let awaitedRound = false;
		for (let attempt = 0; ; attempt++) {
			try {
				const report = await invoke<FastForwardReport>('git_fast_forward_upstream', {
					projectPath,
					busyPaths: busy
				});
				// La guardia del backend e' occupata: si riprova, non si dice
				// «da scaricare» su un esito che non c'e' stato.
				if (report.skipped === 'busy' && attempt < GUARD_RETRIES) {
					awaitedRound = await this.waitForGuard(awaitedRound);
					continue;
				}
				return report;
			} catch (error) {
				// Fino a che il backend non risponde `skipped`, l'occupazione della
				// cartella arriva come errore testuale (C2 transitorio).
				const occupied = String(error).includes('sync already running');
				if (occupied && attempt < GUARD_RETRIES) {
					awaitedRound = await this.waitForGuard(awaitedRound);
					continue;
				}
				// Un blocco (cartella occupata, worktree staccato) arriva come
				// `pending` nel rapporto; qui restano solo errori veri.
				console.error('git_fast_forward_upstream', error);
				return null;
			}
		}
	}

	/**
	 * Attesa prima di riprovare con la guardia occupata (S3-04): se e' in corso
	 * un giro delle copie si aspetta la sua fine, che e' l'unico evento che
	 * libera davvero la cartella. Il giro si aspetta una volta sola; dopo, o
	 * se non ce n'era uno, l'attesa e' breve perche' l'occupazione e' di
	 * qualcun altro (agente, editor, un'altra finestra) e il tetto dei
	 * tentativi resta quello di prima.
	 */
	private async waitForGuard(alreadyAwaited: boolean): Promise<boolean> {
		if (!alreadyAwaited && copyRoundRunning()) {
			await copyRoundIdle(GUARD_RETRIES * GUARD_WAIT_MS);
			// Un giro delle copie si aspetta una volta sola: se la cartella resta
			// occupata, e' di qualcun altro e valgono i tentativi brevi.
			return true;
		}
		const { promise, resolve } = Promise.withResolvers<void>();
		setTimeout(resolve, GUARD_WAIT_MS);
		await promise;
		return alreadyAwaited;
	}

	/** Riprova del controllo di fondo sospeso, una sola volta per percorso. */
	private scheduleRemoteResume(
		projectPath: string,
		force: boolean,
		minIntervalMs: number = this.REMOTE_CHECK_INTERVAL_MS
	): void {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (this.remoteResumeTimers.has(key)) return;
		const timer = window.setTimeout(() => {
			this.remoteResumeTimers.delete(key);
			void this.checkRemote(projectPath, force, minIntervalMs);
		}, 1_000);
		this.remoteResumeTimers.set(key, timer);
	}

	/** Il controllo remoto non tocca il checkout e non apre prompt di credenziali.
	 * `minIntervalMs` lascia al fuoco la propria soglia (90 s) senza toccare i
	 * cinque minuti degli altri chiamanti (PERF-020). */
	async checkRemote(
		projectPath: string,
		force = false,
		minIntervalMs: number = this.REMOTE_CHECK_INTERVAL_MS
	): Promise<void> {
		await settingsStore.init();
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (!key || !settingsStore.backgroundJobs.enabled || !settingsStore.backgroundJobs.jobs.gitFetch.enabled) return;
		const pending = this.remotePending.get(key);
		if (pending) return pending;
		if (
			!force && (
				this.isSyncingByPath[key] ||
				Date.now() - (this.remoteCheckedAt.get(key) ?? 0) < minIntervalMs
			)
		) return;

		this.remoteCheckedAt.set(key, Date.now());
		const owner = projectStore.machineOfPath(projectPath);
		// TM-11 (R-MI-89): la macchina sta rispondendo a un gesto; il controllo
		// di fondo riparte fra un secondo invece di contendere il posto.
		if (pendingCalls.waitingOn(owner).count > 0) {
			this.scheduleRemoteResume(projectPath, force, minIntervalMs);
			return;
		}
		const request = (async () => {
			try {
				const before = await this.loadUpstreamStatus(projectPath, false, owner, true);
				if (!before) throw new Error(m.git_remote_status_error());
				if (!before.isGit || !settingsStore.backgroundJobs.enabled || !settingsStore.backgroundJobs.jobs.gitFetch.enabled) return;
				await this.syncRepo(projectPath, 'fetch-background');
				const project = projectStore.projects.find((candidate) =>
					candidate.canonicalProjectPath &&
					normalizeProjectPath(candidate.canonicalProjectPath).toLowerCase() === key
				);
				// Solo la copia di questa macchina si avanza: quella di una gemella
				// la muove la sua finestra (R-MI-12). `owner` lo dice.
				let blocked: string | null = null;
				let outcomeKnown = true;
				if (project && owner === LOCAL_MACHINE) {
					// La cartella occupata blocca l'avanzamento (R-MI-57): `busyPaths`
					// e' l'unica verita' su chi sta lavorando qui.
					const report = await this.fastForwardUpstream(projectPath, busyPaths(project));
					// Nessun esito (cartella ancora occupata dopo i tentativi, guasto
					// vero): non si dice «N commit da scaricare», perche' non si sa se
					// l'avanzamento fosse possibile (S3-link-front-04).
					outcomeKnown = report !== null && !report.skipped;
					const advanced = report?.branches.filter((branch) => branch.state === 'advanced') ?? [];
					// «Da scaricare» resta solo se qualcosa ha davvero impedito
					// l'avanzamento: l'avviso nomina i file in conflitto, gli altri
					// motivi restano la frase di oggi (R-MI-58).
					const reason = report?.branches.find((branch) => branch.state === 'pending' || branch.state === 'diverged')?.reason ?? '';
					blocked = conflictFiles(reason).join(', ') || null;
					if (advanced.length > 0) {
						const count = advanced.reduce((sum, branch) => sum + branch.behind, 0);
						const status = await this.loadUpstreamStatus(projectPath, true, owner, true);
						const signature = JSON.stringify(['arrived', key, status?.headCommit ?? '', count]);
						if (this.notifiedIncoming.get(key) !== signature) {
							this.notifiedIncoming.set(key, signature);
							await notificationManager.notifyGitUpdates(project, count, true);
						}
						return;
					}
				}
				if (!outcomeKnown) return;
				const status = this.upstreamByPath[key];
				if (!status?.behind) {
					this.notifiedIncoming.delete(key);
					return;
				}
				// Il tip remoto distingue nuovi commit da un pull parziale che riduce il conteggio.
				const signature = JSON.stringify([
					status.branch, status.upstream,
					status.incomingCommits[0]?.hash ?? status.behind
				]);
				if (this.notifiedIncoming.get(key) === signature) return;
				if (!project || !settingsStore.backgroundJobs.enabled || !settingsStore.backgroundJobs.jobs.gitFetch.enabled) return;
				this.notifiedIncoming.set(key, signature);
				await notificationManager.notifyGitUpdates(project, status.behind, false, blocked);
			} catch (error) {
				// Un rifiuto di instradamento (macchina spenta, versione diversa)
				// arriva qui a ogni giro del poller: si mostra con il nome della
				// macchina, non con l'inglese e l'id (S3-link-front-08).
				this.remoteErrorByPath[key] = routeErrorText(error);
			} finally {
				this.remotePending.delete(key);
			}
		})();
		this.remotePending.set(key, request);
		return request;
	}

	async syncRepo(projectPath: string, action: 'pull' | 'push' | 'sync' | 'fetch' | 'fetch-background' | 'pull-ff'): Promise<string> {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		if (this.isSyncingByPath[key]) throw new Error(m.git_remote_operation_busy());
		this.isSyncingByPath[key] = true;
		const owner = projectStore.machineOfPath(projectPath);
		// Su un'altra macchina l'esito di git è la sua risposta, non il nostro
		// stato: finché non torna, l'operazione è in attesa (IMP-006).
		const remote = owner !== LOCAL_MACHINE;
		const feedback = remote
			? machineFeedback.begin({ kind: 'git', machineId: owner, projectId: machineFeedback.projectIdForPath(projectPath) })
			: null;
		try {
			const result = await invoke<string>('git_sync_repo', { projectPath, action }, { machine: owner });
			if (feedback !== null) machineFeedback.confirm(feedback);
			// Un polling locale partito prima del fetch non deve ripubblicare lo stato vecchio.
			await this.upstreamPending.get(`${owner}\u0000${key}`);
			const status = await this.loadUpstreamStatus(projectPath, true, owner);
			if (!status) throw new Error(m.git_remote_status_error());
			this.remoteErrorByPath[key] = null;
			return result;
		} catch (e) {
			console.error('git_sync_repo', e);
			if (feedback !== null) machineFeedback.fail(feedback, routeErrorText(e));
			throw e;
		} finally {
			this.isSyncingByPath[key] = false;
		}
	}

	private actionKey(projectPath: string, branch?: string): string {
		return `${normalizeProjectPath(projectPath).toLowerCase()}\n${branch ?? ''}`;
	}

	private actionJobsKey(projectPath: string, runId: number): string {
		return `${normalizeProjectPath(projectPath).toLowerCase()}\n${runId}`;
	}

	/** Esecuzioni lette per progetto e ramo (chiave condivisa con `ActionsPollGate`). */
	actionsFor(projectPath: string, branch?: string): GithubActionRun[] {
		return this.actionsByKey[this.actionKey(projectPath, branch)] ?? [];
	}

	isLoadingActions(projectPath: string, branch?: string): boolean {
		return this.isLoadingActionsByKey[this.actionKey(projectPath, branch)] === true;
	}

	actionsErrorFor(projectPath: string, branch?: string): string | null {
		return this.actionsErrorByKey[this.actionKey(projectPath, branch)] ?? null;
	}

	jobsFor(projectPath: string, runId: number): GithubActionJob[] | undefined {
		return this.actionJobsByKey[this.actionJobsKey(projectPath, runId)];
	}

	isLoadingActionJobs(projectPath: string, runId: number): boolean {
		return this.actionJobsLoadingByKey[this.actionJobsKey(projectPath, runId)] === true;
	}

	actionJobsErrorFor(projectPath: string, runId: number): string | null {
		return this.actionJobsErrorByKey[this.actionJobsKey(projectPath, runId)] ?? null;
	}

	workflowsFor(projectPath: string): GithubActionWorkflow[] {
		return this.actionWorkflowsByPath[normalizeProjectPath(projectPath).toLowerCase()] ?? [];
	}

	isLoadingActionWorkflows(projectPath: string): boolean {
		return this.actionWorkflowsLoadingByPath[normalizeProjectPath(projectPath).toLowerCase()] === true;
	}

	actionWorkflowsErrorFor(projectPath: string): string | null {
		return this.actionWorkflowsErrorByPath[normalizeProjectPath(projectPath).toLowerCase()] ?? null;
	}

	actionProjectPrefs(projectPath: string): GithubActionProjectPrefs {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		return settingsStore.github.actionsProjects?.[key] ?? defaultGithubActionProjectPrefs();
	}

	/** Slug GitHub noto del progetto, senza chiedere nulla alla rete. */
	repoSlugFor(projectPath: string): string | null {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		const cached = this.actionRepoSlugByPath[key] ?? this.upstreamByPath[key]?.repoSlug;
		if (cached) return cached;
		const snapshot = gitStateStore.snapshotFor(projectPath);
		if (snapshot?.repoSlug) return snapshot.repoSlug;
		const project = projectStore.projects.find(
			(candidate) =>
				candidate.canonicalProjectPath &&
				normalizeProjectPath(candidate.canonicalProjectPath).toLowerCase() === key
		);
		return project ? (projectStore.knownIdentityOf(project)?.repoSlug ?? null) : null;
	}

	actionWorkflowPrefs(projectPath: string, workflowName: string): GithubActionWorkflowPrefs {
		return resolveWorkflowPrefs(
			this.actionProjectPrefs(projectPath),
			workflowName,
			settingsStore.github.notifyActionsFailure,
			isStudioRepoSlug(this.repoSlugFor(projectPath))
		);
	}

	private writeActionProjectPrefs(projectPath: string, prefs: GithubActionProjectPrefs): void {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		settingsStore.patchGithub({
			actionsProjects: {
				...(settingsStore.github.actionsProjects ?? {}),
				[key]: prefs
			}
		});
	}

	setActionProjectEnabled(projectPath: string, enabled: boolean): void {
		this.setActionProjectPrefs(projectPath, { enabled });
	}

	setActionProjectPrefs(
		projectPath: string,
		patch: Partial<Pick<GithubActionProjectPrefs, 'enabled' | 'companion' | 'remote'>>
	): void {
		const current = this.actionProjectPrefs(projectPath);
		if (patch.enabled !== undefined) this.actionRunTracker.reset(this.actionKey(projectPath));
		this.writeActionProjectPrefs(projectPath, {
			...current,
			...patch,
			workflows: { ...current.workflows }
		});
	}

	setActionWorkflowPref(
		projectPath: string,
		workflowName: string,
		patch: Partial<GithubActionWorkflowPrefs>
	): void {
		const current = this.actionProjectPrefs(projectPath);
		const previous = resolveWorkflowPrefs(
			current,
			workflowName,
			settingsStore.github.notifyActionsFailure,
			isStudioRepoSlug(this.repoSlugFor(projectPath))
		);
		this.writeActionProjectPrefs(projectPath, {
			...current,
			workflows: {
				...current.workflows,
				[workflowName]: { ...previous, ...patch }
			}
		});
	}

	private async requestActions(
		projectPath: string,
		branch: string | undefined,
		force: boolean
	): Promise<{ runs: GithubActionRun[]; fresh: boolean }> {
		const pathKey = normalizeProjectPath(projectPath).toLowerCase();
		const gateKey = this.actionKey(projectPath, branch);
		if (!this.actionsGate.tryAcquire(gateKey, Date.now(), force)) {
			// Cadenza rispettata, ma con i dati del branch richiesto: tornando su
			// un branch letto da poco il pannello non deve mostrare la CI dell'altro.
			const cached = this.actionsByBranch.get(gateKey);
			if (cached) {
				this.actionsByKey[gateKey] = cached;
				this.actionsByPath[pathKey] = cached;
			}
			return { runs: cached ?? this.actionsByKey[gateKey] ?? [], fresh: false };
		}
		this.isLoadingActionsByKey[gateKey] = true;
		this.isLoadingActionsByPath[pathKey] = true;
		try {
			const runs = await invoke<GithubActionRun[]>('github_get_actions_status', {
				projectPath,
				branch: branch || null
			});
			this.actionsByBranch.set(gateKey, runs);
			this.actionsByKey[gateKey] = runs;
			this.actionsByPath[pathKey] = runs;
			const slug = runs.find((run) => run.repoSlug)?.repoSlug;
			if (slug) this.actionRepoSlugByPath[pathKey] = slug;
			this.actionsErrorByKey[gateKey] = null;
			return { runs, fresh: true };
		} catch (e) {
			// La lettura fallita e' attesa durante un guasto di rete: l'errore
			// vive in `actionsErrorByKey` per la UI, senza stampa a ogni giro.
			const message = e instanceof Error ? e.message : String(e);
			this.actionsErrorByKey[gateKey] = message;
			const cached = this.actionsByBranch.get(gateKey);
			return { runs: cached ?? this.actionsByKey[gateKey] ?? [], fresh: false };
		} finally {
			this.isLoadingActionsByKey[gateKey] = false;
			this.isLoadingActionsByPath[pathKey] = false;
		}
	}

	/**
	 * Legge le ultime esecuzioni di GitHub Actions. Senza `force` rispetta la
	 * cadenza di `ActionsPollGate` e restituisce i dati gia' in memoria.
	 */
	async loadActionsStatus(
		projectPath: string,
		branch?: string,
		opts: { force?: boolean } = {}
	): Promise<GithubActionRun[]> {
		const { runs } = await this.requestActions(projectPath, branch || undefined, opts.force ?? false);
		return runs;
	}

	/** Job e step di un run: letti su richiesta quando si apre il dettaglio. */
	async loadActionJobs(
		projectPath: string,
		runId: number,
		opts: { force?: boolean } = {}
	): Promise<GithubActionJob[]> {
		const key = this.actionJobsKey(projectPath, runId);
		const cached = this.actionJobsByKey[key];
		if (!opts.force && cached) return cached;
		if (this.actionJobsLoadingByKey[key]) return cached ?? [];
		this.actionJobsLoadingByKey[key] = true;
		this.actionJobsErrorByKey[key] = null;
		try {
			const jobs = await invoke<GithubActionJob[]>('github_get_actions_jobs', {
				projectPath,
				runId
			});
			this.actionJobsByKey[key] = jobs;
			return jobs;
		} catch (e) {
			console.error('github_get_actions_jobs', e);
			this.actionJobsErrorByKey[key] = e instanceof Error ? e.message : String(e);
			return cached ?? [];
		} finally {
			this.actionJobsLoadingByKey[key] = false;
		}
	}

	/** Workflow definiti nel repository, per configurare le preferenze per workflow. */
	async loadActionWorkflows(projectPath: string, opts: { force?: boolean } = {}): Promise<GithubActionWorkflow[]> {
		const key = normalizeProjectPath(projectPath).toLowerCase();
		const cached = this.actionWorkflowsByPath[key];
		if (!opts.force && cached) return cached;
		if (this.actionWorkflowsLoadingByPath[key]) return cached ?? [];
		this.actionWorkflowsLoadingByPath[key] = true;
		this.actionWorkflowsErrorByPath[key] = null;
		try {
			const workflows = await invoke<GithubActionWorkflow[]>('github_get_actions_workflows', {
				projectPath
			});
			this.actionWorkflowsByPath[key] = workflows;
			const slug = workflows.find((workflow) => workflow.repoSlug)?.repoSlug;
			if (slug) this.actionRepoSlugByPath[key] = slug;
			return workflows;
		} catch (e) {
			console.error('github_get_actions_workflows', e);
			this.actionWorkflowsErrorByPath[key] = e instanceof Error ? e.message : String(e);
			return cached ?? [];
		} finally {
			this.actionWorkflowsLoadingByPath[key] = false;
		}
	}

	/**
	 * Monitoraggio di fondo: anche con la colonna Git chiusa, legge i progetti
	 * locali e notifica i run che passano a un esito concluso. Riusa
	 * `ActionsPollGate` (una lettura al minuto) e i canali di notifica Studio.
	 */
	startActionsMonitor(): () => void {
		const tick = () => void this.pollMonitoredProjects();
		const interval = window.setInterval(tick, this.ACTIONS_MONITOR_TICK_MS);
		window.addEventListener('studio-projects-ready', tick, { once: true });
		tick();
		return () => {
			window.clearInterval(interval);
			window.removeEventListener('studio-projects-ready', tick);
		};
	}

	private async pollMonitoredProjects(): Promise<void> {
		if (this.actionsMonitorPolling) return;
		if (!settingsStore.ready || !projectStore.ready) return;
		if (!settingsStore.notifications.enabled || !this.status.authenticated) {
			// Una pausa non deve lasciare basi vecchie che poi notificano run
			// conclusi mentre gli avvisi erano spenti.
			this.actionRunTracker.reset();
			return;
		}
		this.actionsMonitorPolling = true;
		try {
			const projects = projectStore.projects.filter(
				(project) =>
					!project.external &&
					Boolean(project.canonicalProjectPath) &&
					!projectStore.isRemote(project)
			);
			for (const project of projects) {
				const path = project.canonicalProjectPath;
				if (!path) continue;
				if (!this.actionProjectPrefs(path).enabled) continue;
				// Senza un'origine GitHub nota non si interroga l'API: niente
				// polling per repo non GitHub o senza dati Git.
				if (!this.repoSlugFor(path)) continue;
				await this.pollProjectActions(String(project.id), project.name, path);
			}
		} finally {
			this.actionsMonitorPolling = false;
		}
	}

	private async pollProjectActions(projectId: string, projectName: string, projectPath: string): Promise<void> {
		const key = this.actionKey(projectPath);
		const { runs, fresh } = await this.requestActions(projectPath, undefined, false);
		if (!fresh) return;
		const finished = this.actionRunTracker.observe(key, runs);
		for (const run of finished) {
			if (!this.actionProjectPrefs(projectPath).enabled) continue;
			const prefs = this.actionWorkflowPrefs(projectPath, run.name);
			const kind = actionNotificationKind(run, prefs);
			if (!kind) continue;
			let failedJob: string | null = null;
			if (kind === 'failure') {
				const jobs = await this.loadActionJobs(projectPath, run.id);
				failedJob = findFailedJobName(jobs);
			}
			await notificationManager.notifyActionsResult(
				{ id: projectId, name: projectName },
				{
					workflowName: run.name,
					runNumber: run.runNumber ?? 0,
					branch: run.headBranch,
					commit: actionCommitShort(run.headSha),
					outcome: kind,
					failedJob,
					prefs: this.actionProjectPrefs(projectPath)
				}
			);
		}
	}
}

export const githubStore = new GithubStore();
