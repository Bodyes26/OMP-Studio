import { invoke, LOCAL_MACHINE, routeErrorText, type MachineId } from '#lib/backend/ipc.ts';
import { pendingCalls } from '#lib/backend/pendingCalls.svelte.ts';
import { accountPinHash, shortestWindowLimit, remainingFractionOf } from '../quota/resolve';
import { providersMatch } from '../quota/providers';
import { m as msg } from '#lib/paraglide/messages.js';
import { createAdaptivePoller, type AdaptivePoller } from '#lib/utils/windowActivity.svelte.ts';
import { QUOTA_IDLE_POLL_MS, QUOTA_POLL_MS, QUOTA_QUIET_AFTER_MS, QUOTA_REUSE_MS } from '#lib/quota/pollBudget.ts';
import {
	buildAccountResetSummaries,
	findResetSummaryForReport,
	selectResetPromptCandidate,
	type AccountResetSummary,
	type ResetProviderPolicy,
	type ResetPromptCandidate,
	type UsageResetListRaw
} from '../quota/usageResets';

export type ProviderHost = {
	provider: string;
	model: string;
	host: string;
	project: string;
	project_path?: string;
	last_active_ms: number;
	credential_pin?: string;
};


export type QuotaStatus = 'idle' | 'loading' | 'ok' | 'warning' | 'exhausted' | 'unconfigured' | 'offline';

export interface QuotaLimit {
	id: string;
	label: string;
	scope?: {
		provider?: string;
		projectId?: string;
		windowId?: string;
		shared?: boolean;
		sharedGroup?: string;
	};
	window?: {
		id?: string;
		label?: string;
		durationMs?: number;
		resetsAt?: number;
	};
	resetsAt?: number;
	amount?: {
		unit?: string;
		remainingFraction?: number;
		usedFraction?: number;
		remaining?: number;
		used?: number;
		limit?: number;
	};
	status?: string;
}

export interface QuotaReport {
	provider: string;
	fetchedAt?: number;
	limits?: QuotaLimit[];
	metadata?: {
		endpoint?: string;
		projectId?: string;
		email?: string;
		planType?: string;
		allowed?: boolean;
		limitReached?: boolean;
		orgId?: string;
		orgName?: string;
		accountId?: string;
		[key: string]: unknown;
	};
	notes?: string[];
	resetCredits?: {
		availableCount?: number;
		redeemableCount?: number;
		eligible?: boolean;
		reason?: string;
		nextCreditId?: string;
		credits?: Array<{
			id?: string;
			title?: string;
			program?: string;
			status?: string;
			remainingCount?: number;
			usable?: boolean;
			requiresLimit?: boolean;
			clears?: string[];
			blocking?: string[];
			usedFractions?: Record<string, number>;
			grantedAt?: string;
			expiresAt?: string;
		}>;
	};
}

export interface DisabledCredential {
	id: number;
	provider: string;
	type: string;
	cause: string;
	email?: string;
	accountId?: string;
	disabledAtMs?: number;
}

export interface AccountWithoutUsage {
	provider: string;
	type: string;
}
export interface QuotaSnapshotRaw {
	generatedAt?: number;
	reports?: QuotaReport[];
	disabledCredentials?: DisabledCredential[];
	accountsWithoutUsage?: AccountWithoutUsage[];
	capacity?: Record<string, unknown>;
	resetSettings?: Partial<Record<string, Partial<ResetProviderPolicy>>>;
	[key: string]: unknown;
}

// Cadenze del polling: a fuoco 90 s (lo stesso TTL della cache del backend,
// PF-Q2), a riposo 5 minuti. `pollBudget.ts` le raccoglie con il perche' e le
// usa il test del budget (PERF-014).

class QuotaStore {
	/** Macchina di cui si leggono le quote: account e `omp usage` sono suoi (R-MI-06). */
	readonly machine: MachineId;

	constructor(machine: MachineId = LOCAL_MACHINE) {
		this.machine = machine;
	}

	status = $state<QuotaStatus>('idle');
	loading = $state(false);
	error = $state<string | null>(null);
	rawJson = $state<QuotaSnapshotRaw | null>(null);
	providerHosts = $state<ProviderHost[]>([]);
	lastFetchedAt = $state<number | null>(null);
	lowestRemainingPercent = $state<number | null>(null);
	reportPinHashes = $state<(string | undefined)[]>([]);
	reports = $derived<QuotaReport[]>(this.rawJson?.reports ?? []);
	disabledCredentials = $derived<DisabledCredential[]>(this.rawJson?.disabledCredentials ?? []);
	accountsWithoutUsage = $derived<AccountWithoutUsage[]>(this.rawJson?.accountsWithoutUsage ?? []);
	resetListRaw = $state<UsageResetListRaw | null>(null);
	dismissedResetEpisodes = $state<string[]>([]);
	redeemingTarget = $state<string | null>(null);
	lastRedeemOutcome = $state<{ ok: boolean; target: string; message: string; at: number } | null>(null);

	resetSummaries = $derived.by<AccountResetSummary[]>(() =>
		buildAccountResetSummaries({
			reports: this.reports,
			resetAccounts: this.resetListRaw?.accounts,
			// `usage_snapshot` riporta sempre le impostazioni appena lette; la
			// cache dei reset puo' avere un `resetSettings` piu' vecchio.
			resetSettings: this.rawJson?.resetSettings ?? this.resetListRaw?.resetSettings
		})
	);

	// Testo senza glifi: l'icona la mette il chip nella barra (IconQuota),
	// cosi' l'etichetta resta leggibile anche dentro un aria-label.
	chipLabel = $derived.by(() => {
		switch (this.status) {
			case 'offline':
				return 'Offline';
			case 'unconfigured':
				return msg.quota_chip_unconfigured();
			case 'exhausted':
				return msg.quota_chip_exhausted();
			case 'warning':
				return this.lowestRemainingPercent !== null
					? msg.l10n_state_quota_chip_value({ pct: this.lowestRemainingPercent })
					: msg.l10n_state_quota_chip_low();
			case 'loading':
				return this.rawJson ? `${msg.quota_chip_label()}...` : msg.quota_chip_label();
			default:
				return msg.quota_chip_label();
		}
	});

	chipTooltip = $derived.by(() => {
		switch (this.status) {
			case 'offline':
				return msg.l10n_state_quota_tip_offline_retry({ detail: this.error ? `: ${this.error}` : '' });
			case 'unconfigured':
				return msg.l10n_state_quota_tip_configure_models();
			case 'exhausted':
				return msg.ui_ts_quota_limite_di_quota_raggiunto_su_uno_o_b96d();
			case 'warning':
				return msg.l10n_state_quota_tip_low({ pct: this.lowestRemainingPercent ?? '< 15' });
			default:
				return msg.l10n_state_quota_tip_view();
		}
	});

	/**
	 * Generazione delle invalidazioni (PF-Q2): se un turno finisce mentre una
	 * lettura e' in volo, quella lettura e' **precedente** al turno e non puo'
	 * chiudere la richiesta. Si segna sporco e si fa un solo giro in coda, con
	 * il pavimento di dieci secondi dei refresh manuali.
	 */
	private dirty = false;
	/** Numero dell'ultima lettura partita: le risposte piu' vecchie non si applicano. */
	private requestSeq = 0;
	private trailingTimer: number | null = null;
	private lastInvalidatedAt = 0;
	/** Ultimo gesto dell'utente: il fuoco da solo non tiene il poll a 90 s. */
	private lastActivityAt = Date.now();
	private activityCleanup: (() => void) | null = null;
	private poller: AdaptivePoller | null = null;
	private startupDeferTimer: number | null = null;
	/** Riprova di un refresh di fondo sospeso da un gesto (R-MI-89). */
	private backgroundResumeTimer: number | null = null;
	private startupCleanup: (() => void) | null = null;
	private initialized = false;
	private inFlightRefresh: Promise<void> | null = null;

	init() {
		if (this.initialized) return;
		this.initialized = true;

		// Il primo usage_snapshot viene differito per non competere con l'avvio della sessione:
		// parte ~10s dopo il boot oppure quando la sessione attiva e' pronta, a seconda di cosa arriva prima.
		if (typeof window !== 'undefined') {
			let done = false;
			const triggerInitial = () => {
				if (done) return;
				done = true;
				if (this.startupDeferTimer !== null) {
					window.clearTimeout(this.startupDeferTimer);
					this.startupDeferTimer = null;
				}
				this.startupCleanup?.();
				this.startupCleanup = null;
				void this.refresh(false, true);
			};

			this.startupDeferTimer = window.setTimeout(triggerInitial, 10_000);
			const onReady = () => triggerInitial();
			window.addEventListener('studio-active-session-ready', onReady, { once: true });
			this.startupCleanup = () => window.removeEventListener('studio-active-session-ready', onReady);
		} else {
			void this.refresh(false, true);
		}

		if (typeof window !== 'undefined') {
			// Poller adattivo a 90 s: sospeso a finestra nascosta (`visibilityState === 'hidden'`),
			// rallentato se non a fuoco e rieseguito subito al rientro del fuoco se stale (>5 s).
			// PF-015: a finestra non usata (nessun gesto da `QUOTA_QUIET_AFTER_MS`)
			// il giro scende a cinque minuti anche con il fuoco: 12 coppie l'ora.
			const markActivity = () => {
				this.lastActivityAt = Date.now();
			};
			for (const event of ['pointerdown', 'keydown', 'wheel'] as const) {
				window.addEventListener(event, markActivity, { passive: true });
			}
			this.activityCleanup = () => {
				for (const event of ['pointerdown', 'keydown', 'wheel'] as const) {
					window.removeEventListener(event, markActivity);
				}
			};
			this.poller = createAdaptivePoller({
				focusedIntervalMs: QUOTA_POLL_MS,
				unfocusedIntervalMs: QUOTA_IDLE_POLL_MS,
				quietIntervalMs: QUOTA_IDLE_POLL_MS,
				isQuiet: () => Date.now() - this.lastActivityAt >= QUOTA_QUIET_AFTER_MS,
				cooldownMs: 5000,
				action: () => {
					void this.refresh(false, true);
				}
			});
		}
	}

	destroy() {
		if (this.startupDeferTimer !== null) {
			window.clearTimeout(this.startupDeferTimer);
			this.startupDeferTimer = null;
		}
		this.startupCleanup?.();
		this.startupCleanup = null;
		if (this.poller !== null) {
			this.poller.destroy();
			this.poller = null;
		}
		if (this.backgroundResumeTimer !== null) {
			window.clearTimeout(this.backgroundResumeTimer);
			this.backgroundResumeTimer = null;
		}
		if (this.trailingTimer !== null) {
			window.clearTimeout(this.trailingTimer);
			this.trailingTimer = null;
		}
		this.activityCleanup?.();
		this.activityCleanup = null;
		this.dirty = false;
		this.initialized = false;
	}

	/**
	 * `background` distingue il poller (priorita' bassa, si ferma davanti a un
	 * gesto, R-MI-89) dal refresh chiesto dall'utente: quello parte sempre.
	 */
	async refresh(force = false, background = false): Promise<void> {
		// Se c'e' gia' un refresh in corso, riutilizziamo la stessa Promise
		// per evitare spawn concorrenti di `omp usage` CLI.
		if (this.inFlightRefresh) {
			if (!force || background) return this.inFlightRefresh;
			// Quella in volo e' partita prima della richiesta (per esempio di un
			// riscatto): ne serve una nuova, una sola per chi la chiede intanto.
			this.queuedForce ??= this.inFlightRefresh.catch(() => {}).then(() => {
				this.queuedForce = null;
				return this.refresh(true);
			});
			return this.queuedForce;
		}
		// Un dato appena letto vale ancora; non dopo un turno o un errore.
		if (!force && !this.dirty && this.status !== 'offline' && this.lastFetchedAt !== null
			&& Date.now() - this.lastFetchedAt < QUOTA_REUSE_MS) return;
		// TM-11: la macchina sta rispondendo a un gesto; il giro di fondo riparte
		// appena finisce, senza perdere il `force` chiesto.
		if (background && pendingCalls.waitingOn(this.machine).count > 0) {
			this.scheduleBackgroundResume(force);
			return;
		}
		return this.track(this.doRefresh(force, background));
	}

	/**
	 * Tiene la lettura in volo. Alla fine libera **solo** se stessa (una piu'
	 * nuova non va cancellata) e, se nel frattempo un turno ha sporcato il
	 * dato, programma il giro in coda.
	 */
	private queuedForce: Promise<void> | null = null;

	private track(work: Promise<void>): Promise<void> {
		const run: Promise<void> = work.finally(() => {
			if (this.inFlightRefresh === run) this.inFlightRefresh = null;
			if (this.dirty) this.scheduleTrailingRefresh();
		});
		this.inFlightRefresh = run;
		return run;
	}

	/**
	 * Fine di un turno (PF-Q2): il consumo e' cambiato adesso, non al prossimo
	 * giro. La lettura scarta la cache del backend invece di aspettare il TTL,
	 * cosi' la chip mostra il valore nuovo senza un processo in piu' di quelli
	 * del giro.
	 */
	refreshAfterTurn(): Promise<void> {
		if (this.inFlightRefresh) {
			// La lettura in volo e' precedente al turno: non puo' valere come
			// risposta. Un solo giro in coda, non uno per ogni chat che finisce.
			this.dirty = true;
			this.scheduleTrailingRefresh();
			return this.inFlightRefresh;
		}
		return this.startInvalidatingRefresh();
	}

	/** Lettura che scarta la cache del backend; registra l'istante. */
	private startInvalidatingRefresh(): Promise<void> {
		this.dirty = false;
		this.lastInvalidatedAt = Date.now();
		return this.track(this.doRefresh(true, true, true));
	}

	/** Un solo giro in coda, al massimo uno ogni dieci secondi (pavimento `force`). */
	private scheduleTrailingRefresh(): void {
		if (this.trailingTimer !== null) return;
		const wait = Math.max(0, 10_000 - (Date.now() - this.lastInvalidatedAt));
		this.trailingTimer = window.setTimeout(() => {
			this.trailingTimer = null;
			// Con una lettura in volo il timer non fa niente: la sua fine
			// (`track`) riprogramma il giro sporco.
			if (!this.dirty || this.inFlightRefresh) return;
			void this.startInvalidatingRefresh();
		}, wait);
	}

	private scheduleBackgroundResume(force: boolean): void {
		if (this.backgroundResumeTimer !== null) return;
		this.backgroundResumeTimer = window.setTimeout(() => {
			this.backgroundResumeTimer = null;
			void this.refresh(force, true);
		}, 1_000);
	}

	private async doRefresh(force: boolean, background: boolean, invalidate = false): Promise<void> {
		const seq = ++this.requestSeq;
		this.loading = true;
		try {
			const machine = this.machine;
			const [usage, hosts, resets] = await Promise.all([
				invoke<{ raw_json: QuotaSnapshotRaw }>(
					'usage_snapshot',
					{ force, invalidate },
					{ machine, background }
				),
				invoke<ProviderHost[]>('provider_hosts', undefined, { machine, background }).catch(() => [] as ProviderHost[]),
				// I reset cambiano con un riscatto, non con un turno: li rilegge il gesto (PERF-020).
				invoke<{ raw_json: UsageResetListRaw }>(
					'usage_reset_list',
					{ force, invalidate: force && !background },
					{ machine, background }
				).catch(() => null)
			]);
			// Una lettura superata da una piu' nuova non sovrascrive il dato.
			if (seq !== this.requestSeq) return;

			this.rawJson = usage.raw_json;
			this.providerHosts = hosts || [];
			if (resets?.raw_json) {
				this.resetListRaw = resets.raw_json;
			}
			this.lastFetchedAt = Date.now();
			this.error = null;

			this.evaluateStatus();
			await this.updateReportPinHashes(this.reports);
			this.poller?.markRefreshed(this.lastFetchedAt);
			// Lo stato degli accessi nelle Impostazioni e' quello di questa macchina.
			if (machine === LOCAL_MACHINE) {
				void import('./modelSettings.svelte.ts').then(({ modelSettingsStore }) =>
					modelSettingsStore.syncAuthentication()
				).catch(() => {});
			}
		} catch (err) {
			if (seq !== this.requestSeq) return;
			// Resilienza totale: non rilanciamo mai l'errore per evitare crash del renderer UI
			this.error = routeErrorText(err);
			this.status = 'offline';
			this.reportPinHashes = [];
		} finally {
			if (seq === this.requestSeq) this.loading = false;
		}
	}
	/**
	 * Trova il report associato a uno specifico pin credenziale verificando
	 * che il provider coincida (tramite providersMatch) e che l'hash SHA-256
	 * corrisponda a quello calcolato sulle credenziali del report.
	 */
	findReportByPin(provider: string, pinHash: string | undefined): QuotaReport | undefined {
		if (!pinHash) return undefined;
		const reports = this.reports;
		const hashes = this.reportPinHashes;
		for (let i = 0; i < reports.length; i++) {
			const report = reports[i];
			if (providersMatch(report.provider, provider)) {
				if (hashes[i] === pinHash) {
					return report;
				}
			}
		}
		return undefined;
	}

	findResetSummary(report: QuotaReport): AccountResetSummary | undefined {
		return findResetSummaryForReport(report, this.resetSummaries);
	}

	activeResetCandidate(options?: {
		activeProvider?: string;
		activeAccountEmail?: string;
		activeBlockedProvider?: string;
		suppressForSessionPrompt?: boolean;
	}): ResetPromptCandidate | null {
		return selectResetPromptCandidate({
			summaries: this.resetSummaries,
			activeProvider: options?.activeProvider,
			activeAccountEmail: options?.activeAccountEmail,
			activeBlockedProvider: options?.activeBlockedProvider,
			dismissedKeys: new Set(this.dismissedResetEpisodes),
			suppressForSessionPrompt: options?.suppressForSessionPrompt
		});
	}

	dismissResetEpisode(episodeKey: string) {
		if (!episodeKey || this.dismissedResetEpisodes.includes(episodeKey)) return;
		this.dismissedResetEpisodes = [...this.dismissedResetEpisodes, episodeKey];
	}

	clearLastRedeemOutcome() {
		this.lastRedeemOutcome = null;
	}

	async redeemReset(target: string): Promise<{ ok: boolean; target: string; message: string }> {
		if (this.redeemingTarget) {
			return { ok: false, target, message: msg.l10n_state_redeem_in_progress() };
		}
		this.redeemingTarget = target;
		try {
			const res = await invoke<{ ok: boolean; target: string; message: string }>('usage_reset_redeem', {
				target
			}, { machine: this.machine });
			this.lastRedeemOutcome = { ...res, at: Date.now() };
			await this.refresh(true);
			return res;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			const failed = { ok: false, target, message };
			this.lastRedeemOutcome = { ...failed, at: Date.now() };
			return failed;
		} finally {
			this.redeemingTarget = null;
		}
	}

	private async updateReportPinHashes(reports: QuotaReport[]): Promise<void> {
		try {
			const hashes = await Promise.all(
				reports.map(async (r) => {
					try {
						return await accountPinHash(r.provider, r.metadata);
					} catch {
						return undefined;
					}
				})
			);
			this.reportPinHashes = hashes;
		} catch {
			this.reportPinHashes = [];
		}
	}


	private evaluateStatus() {
		const reports = this.reports;
		let totalLimitsCount = 0;
		let hasExhausted = false;
		let minRemainingFraction = 1;

		// Aggregazione a due livelli, coerente con la chip:
		// per ogni account conta solo la finestra piu' breve (quella che blocca il lavoro adesso),
		// fra piu' account dello stesso provider vince il migliore (un account esaurito non
		// allarma se un altro dello stesso provider ha quota), fra provider vince il peggiore.
		const bestByProvider = new Map<string, { remaining: number; exhausted: boolean }>();

		for (const report of reports) {
			if (!report.limits || report.limits.length === 0) continue;
			totalLimitsCount += report.limits.length;

			const shortest = shortestWindowLimit(report.limits);
			if (!shortest) continue;
			const remaining = remainingFractionOf(shortest);
			const exhausted = report.limits.some(
				(limit) => limit.status === 'exhausted' || remainingFractionOf(limit) <= 0.001
			);

			const key = report.provider.trim().toLowerCase();
			const current = bestByProvider.get(key);
			if (!current || remaining > current.remaining) {
				bestByProvider.set(key, { remaining, exhausted });
			}
		}

		for (const entry of bestByProvider.values()) {
			if (entry.remaining < minRemainingFraction) {
				minRemainingFraction = entry.remaining;
			}
			if (entry.exhausted) {
				hasExhausted = true;
			}
		}

		if (totalLimitsCount === 0) {
			this.lowestRemainingPercent = null;
			this.status = 'unconfigured';
			return;
		}

		this.lowestRemainingPercent = Math.round(minRemainingFraction * 100);

		// Soglie allineate a quelle della chip: 30% avviso, 10% critico.
		if (hasExhausted || minRemainingFraction <= 0.001) {
			this.status = 'exhausted';
		} else if (minRemainingFraction <= 0.3) {
			this.status = 'warning';
		} else {
			this.status = 'ok';
		}
	}
}

export const quotaStore = new QuotaStore();

const machineQuotaStores = new Map<MachineId, QuotaStore>();

/**
 * Quote della macchina indicata. `quotaStore` resta quello locale: scheduler
 * e ripresa dopo il blocco decidono per i lavori di questa macchina. Le altre
 * si creano alla prima richiesta e si aggiornano con lo stesso poller.
 */
export function quotaStoreFor(machine: MachineId | undefined): QuotaStore {
	if (!machine || machine === LOCAL_MACHINE) return quotaStore;
	let store = machineQuotaStores.get(machine);
	if (!store) {
		store = new QuotaStore(machine);
		machineQuotaStores.set(machine, store);
		store.init();
		void store.refresh(false);
	}
	return store;
}

export type { QuotaStore };

/** Ferma poller e ascolti delle macchine non piu' abbinate. */
export function dropQuotaStoresExcept(known: ReadonlySet<string>): void {
	for (const [machine, store] of machineQuotaStores) {
		if (known.has(machine)) continue;
		store.destroy();
		machineQuotaStores.delete(machine);
	}
}
