/**
 * Contratto e regole pure del monitoraggio GitHub Actions (RAM-025).
 *
 * Il backend legge solo esecuzioni nel cloud GitHub: qui si decide l'esito
 * mostrato e notificato senza inventarlo. Un run senza `conclusion` esplicita
 * resta in corso o sconosciuto; successo ed errore esistono solo quando
 * GitHub li ha dichiarati. Le preferenze sono per progetto e per workflow:
 * monitoraggio, avviso di successo e avviso di errore.
 */

export interface GithubActionRun {
	id: number;
	name: string;
	workflowName?: string;
	runNumber?: number;
	status: string;
	conclusion: string | null;
	url: string;
	event: string;
	headSha: string;
	headBranch: string;
	createdAt: string;
	updatedAt?: string | null;
	displayTitle?: string | null;
	/** Sempre `cloud`: lo stato locale non entra nel risultato della CI. */
	source?: string;
	/** `owner/repo` del repository GitHub letto. */
	repoSlug?: string;
}

export interface GithubActionStep {
	number?: number | null;
	name: string;
	status: string;
	conclusion: string | null;
}

export interface GithubActionJob {
	id: number;
	name: string;
	status: string;
	conclusion: string | null;
	url: string;
	startedAt?: string | null;
	completedAt?: string | null;
	steps: GithubActionStep[];
}

export interface GithubActionWorkflow {
	id: number;
	name: string;
	path: string;
	state: string;
	repoSlug?: string;
}

export interface GithubActionWorkflowPrefs {
	enabled: boolean;
	notifySuccess: boolean;
	notifyFailure: boolean;
}

export interface GithubActionProjectPrefs {
	enabled: boolean;
	/** Canali di inoltro Studio: opt-in, spenti di default. */
	companion: boolean;
	remote: boolean;
	workflows: Record<string, GithubActionWorkflowPrefs>;
}

/** Repository ufficiale di OMP Studio: qui il comportamento iniziale è C. */
export const STUDIO_REPO_SLUG = 'bodyes26/omp-studio';

export function isStudioRepoSlug(slug: string | null | undefined): boolean {
	return (slug ?? '').trim().toLowerCase() === STUDIO_REPO_SLUG;
}

export type ActionOutcome =
	| 'success'
	| 'failure'
	| 'cancelled'
	| 'skipped'
	| 'neutral'
	| 'running'
	| 'queued'
	| 'pending'
	| 'unknown';

export type ActionNotificationKind = 'success' | 'failure';

/** Esito leggibile senza dedurre nulla da uno stato non concluso. */
export function actionOutcome(item: { status: string; conclusion: string | null }): ActionOutcome {
	const status = (item.status ?? '').toLowerCase();
	if (status !== 'completed') {
		if (status === 'in_progress') return 'running';
		if (status === 'queued' || status === 'waiting' || status === 'pending' || status === 'requested') {
			return 'queued';
		}
		return 'pending';
	}
	const conclusion = (item.conclusion ?? '').toLowerCase();
	if (conclusion === 'success') return 'success';
	if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure') {
		return 'failure';
	}
	if (conclusion === 'cancelled') return 'cancelled';
	if (conclusion === 'skipped') return 'skipped';
	if (conclusion === 'neutral') return 'neutral';
	return 'unknown';
}

/** Vero solo quando GitHub ha chiuso l'esecuzione con un esito dichiarato. */
export function actionFinished(item: { status: string; conclusion: string | null }): boolean {
	return (
		(item.status ?? '').toLowerCase() === 'completed' &&
		typeof item.conclusion === 'string' &&
		item.conclusion.trim() !== ''
	);
}

export function defaultGithubActionProjectPrefs(): GithubActionProjectPrefs {
	return { enabled: true, companion: false, remote: false, workflows: {} };
}

/**
 * Preferenze effettive di un workflow. `notifyFailure` assente eredita il
 * vecchio interruttore generale `notifyActionsFailure`, così chi lo aveva
 * spento non riceve notifiche di errore inattese dopo l'aggiornamento.
 */
export function resolveWorkflowPrefs(
	project: GithubActionProjectPrefs | undefined,
	workflowName: string,
	legacyNotifyFailure: boolean,
	studio = false
): GithubActionWorkflowPrefs {
	const saved = project?.workflows?.[workflowName];
	return {
		enabled: saved?.enabled ?? true,
		// Il successo è richiesto per Studio (comportamento iniziale C); per
		// gli altri progetti resta opt-in esplicito.
		notifySuccess: saved?.notifySuccess ?? studio,
		notifyFailure: saved?.notifyFailure ?? legacyNotifyFailure
	};
}

/** Quale avviso spetta a questo run, se ce n'è uno. */
export function actionNotificationKind(
	run: { status: string; conclusion: string | null },
	prefs: GithubActionWorkflowPrefs
): ActionNotificationKind | null {
	if (!prefs.enabled || !actionFinished(run)) return null;
	const outcome = actionOutcome(run);
	if (outcome === 'success') return prefs.notifySuccess ? 'success' : null;
	if (outcome === 'failure') return prefs.notifyFailure ? 'failure' : null;
	return null;
}

export function actionCommitShort(sha: string): string {
	return (sha ?? '').trim().slice(0, 7);
}

/** URL del commit ricavato dalla pagina del run, senza inventare host. */
export function commitUrlForRun(runUrl: string, sha: string): string | null {
	if (!/^[0-9a-f]{7,40}$/i.test(sha)) return null;
	try {
		const url = new URL(runUrl);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
		const parts = url.pathname.split('/').filter(Boolean);
		if (parts.length < 2) return null;
		return `${url.origin}/${parts[0]}/${parts[1]}/commit/${sha}`;
	} catch {
		return null;
	}
}

/** Nome del primo job fallito, per dire dove si è fermata la build. */
export function findFailedJobName(jobs: readonly GithubActionJob[]): string | null {
	const failed = jobs.find((job) => actionOutcome(job) === 'failure');
	return failed?.name ?? null;
}

/** Nomi dei workflow noti, nell'ordine: definiti nel repository, poi visti nei run. */
export function knownWorkflowNames(
	workflows: readonly GithubActionWorkflow[],
	runs: readonly GithubActionRun[]
): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const name of [...workflows.map((w) => w.name), ...runs.map((r) => r.name)]) {
		const trimmed = (name ?? '').trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		out.push(trimmed);
	}
	return out;
}

/** Sanifica le preferenze persistite senza fidarsi del file su disco. */
export function sanitizeGithubActionProjects(raw: unknown): Record<string, GithubActionProjectPrefs> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const out: Record<string, GithubActionProjectPrefs> = {};
	for (const [projectKey, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!projectKey || !value || typeof value !== 'object' || Array.isArray(value)) continue;
		const record = value as Record<string, unknown>;
		const rawWorkflows =
			record.workflows && typeof record.workflows === 'object' && !Array.isArray(record.workflows)
				? (record.workflows as Record<string, unknown>)
				: {};
		const workflows: Record<string, GithubActionWorkflowPrefs> = {};
		for (const [name, workflow] of Object.entries(rawWorkflows)) {
			if (!name || !workflow || typeof workflow !== 'object' || Array.isArray(workflow)) continue;
			const w = workflow as Record<string, unknown>;
			workflows[name] = {
				enabled: typeof w.enabled === 'boolean' ? w.enabled : true,
				notifySuccess: typeof w.notifySuccess === 'boolean' ? w.notifySuccess : false,
				notifyFailure: typeof w.notifyFailure === 'boolean' ? w.notifyFailure : true
			};
		}
		out[projectKey] = {
			enabled: typeof record.enabled === 'boolean' ? record.enabled : true,
			companion: typeof record.companion === 'boolean' ? record.companion : false,
			remote: typeof record.remote === 'boolean' ? record.remote : false,
			workflows
		};
	}
	return out;
}

/**
 * Rileva le transizioni verso un esito concluso. La prima lettura di una
 * chiave è una base: i run già conclusi all'avvio non generano notifiche.
 * Una lettura fallita non chiama `observe`, quindi non diventa una base vuota.
 */
export class ActionRunTracker {
	private known = new Map<string, Map<number, string>>();
	private baselined = new Set<string>();

	observe(key: string, runs: readonly GithubActionRun[]): GithubActionRun[] {
		const current = new Map<number, string>();
		for (const run of runs) current.set(run.id, this.signature(run));
		if (!this.baselined.has(key)) {
			this.baselined.add(key);
			this.known.set(key, current);
			return [];
		}
		const previous = this.known.get(key) ?? new Map<number, string>();
		const finished: GithubActionRun[] = [];
		for (const run of runs) {
			const signature = this.signature(run);
			if (previous.get(run.id) === signature) continue;
			if (!actionFinished(run)) continue;
			const old = previous.get(run.id);
			// Un run già concluso con lo stesso esito non si notifica due volte.
			if (old === signature) continue;
			finished.push(run);
		}
		this.known.set(key, current);
		return finished;
	}

	reset(key?: string): void {
		if (key === undefined) {
			this.known.clear();
			this.baselined.clear();
			return;
		}
		this.known.delete(key);
		this.baselined.delete(key);
	}

	private signature(run: { status: string; conclusion: string | null }): string {
		return `${(run.status ?? '').toLowerCase()}:${(run.conclusion ?? '').toLowerCase()}`;
	}
}
