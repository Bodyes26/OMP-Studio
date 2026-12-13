import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { FREE_AUTO_ROLE } from '#lib/freeModels/types.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { load, type Store } from '@tauri-apps/plugin-store';
import { restartOmpTerminals } from '../terminal/terminalEvents.ts';
import { settingsStore } from './settings.svelte';
import {
	IconRoleDefault,
	IconRolePlan,
	IconRoleSmol,
	IconRoleSlow,
	IconRoleVision,
	IconRoleTask,
	IconRoleCommit,
	IconRoleAdvisor
} from '../icons';
import type {
	ModelCost,
	ModelThinkingInfo,
	ModelDto,
	AuthAccount,
	ProviderSummary,
	ProviderAuthentication,
	ThinkingLevel,
	FallbackOnMode,
	ExtraContextFileValidationError,
	ExtraContextFileValidationResult
} from './modelSettingsHelpers';
import {
	mergeProviderIntoCatalog,
	isAuthAccountActive,
	getProviderEnvVarHint,
	resolveCatalogModel,
	sanitizeMaxDynamic,
	splitModelSelector,
	FALLBACK_ON_MODES,
	modelSupportsRole,
	BUILTIN_CONTEXT_FILES,
	validateExtraContextFileName
} from './modelSettingsHelpers';
import { m as msg } from '#lib/paraglide/messages.js';

export type {
	ModelCost,
	ModelThinkingInfo,
	ModelDto,
	AuthAccount,
	ProviderSummary,
	ProviderAuthentication,
	ThinkingLevel,
	FallbackOnMode,
	ExtraContextFileValidationError,
	ExtraContextFileValidationResult
};
export {
	mergeProviderIntoCatalog,
	isAuthAccountActive,
	getProviderEnvVarHint,
	resolveCatalogModel,
	sanitizeMaxDynamic,
	splitModelSelector,
	FALLBACK_ON_MODES,
	BUILTIN_CONTEXT_FILES,
	validateExtraContextFileName
};
export interface CustomModelDef {
	id: string;
	name: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	input?: string[];
}

export interface CustomProviderDef {
	baseUrl: string;
	apiKey?: string;
	api?: string;
	/** `apiKey`, `none` o `oauth`: schema dei provider personalizzati di omp. */
	auth?: string;
	/** Scoperta lato omp (`openai-models-list`…), opaca per Studio. */
	discovery?: Record<string, unknown>;
	models: CustomModelDef[];
	/**
	 * La risposta arriva da un'altra macchina e la chiave e' stata redatta
	 * (RV-L1, R-MI-09): `apiKey` e' assente per scelta, non perche' manchi.
	 * Il campo dice solo se una chiave c'e'; il valore non attraversa mai il
	 * collegamento.
	 */
	hasApiKey?: boolean;
}

export interface CustomProvidersFile {
	providers: Record<string, CustomProviderDef>;
}


export interface ModelConfigDto {
	modelRoles: Record<string, string>;
	cycleOrder: string[];
	disabledProviders: string[];
	fallbackChains: Record<string, string[]>;
	fallbackOn?: FallbackOnMode;
	extraContextFiles?: string[];
	defaultThinkingLevel?: string;
	cacheWarming?: string;
}

/**
 * Mappa i provider di login che sono alias verso il provider canonico che memorizza le credenziali.
 * In omp 18.7+ `openai-codex-device` memorizza sotto `openai-codex`, e `zai-coding-plan` sotto `zai`.
 */
export const OAUTH_PROVIDER_ALIASES: Record<string, string> = {
	'openai-codex-device': 'openai-codex',
	'zai-coding-plan': 'zai'
};

export interface ModelFinding {
	role: string;
	kind: 'primary' | 'fallback';
	index: number | null;
	currentSelector: string;
	currentModelId: string;
	currentProvider: string;
	currentThinking: string | null;
	severity: 'error' | 'warn' | 'info';
	code: 'removed' | 'not_offered' | 'provider_disabled' | 'provider_unconfigured' | 'provider_reauth_required' | 'unverified' | 'upgrade';
	reason: string;
	suggestedSelector: string | null;
	suggestedModelName: string | null;
}

export interface ModelHealthReport {
	checkedAt: number;
	catalogAgeDays: number | null;
	catalogError: string | null;
	findings: ModelFinding[];
}

export interface ModelFixItem {
	role: string;
	kind: 'primary' | 'fallback';
	index: number | null;
	action: 'replace' | 'remove';
	newSelector: string | null;
}

/**
 * Calcola un fingerprint deterministico e compatto a partire dall'elenco di findings.
 * Concatena i campi identificativi ordinati per rilevare variazioni del referto.
 */
export function computeFindingsFingerprint(findings: ModelFinding[]): string {
	if (findings.length === 0) return '';
	const sorted = [...findings].sort((a, b) => {
		const keyA = `${a.code}|${a.role}|${a.kind}|${a.index ?? -1}|${a.currentSelector}`;
		const keyB = `${b.code}|${b.role}|${b.kind}|${b.index ?? -1}|${b.currentSelector}`;
		return keyA.localeCompare(keyB);
	});
	return sorted
		.map((f) => `${f.code}|${f.role}|${f.kind}|${f.index ?? -1}|${f.currentSelector}`)
		.join(';');
}

export const STANDARD_ROLES = [
	{ id: 'default', label: 'Default / Chat', icon: IconRoleDefault, abbr: 'CH', get desc() { return msg.ui_ts_modelsettings_modello_principale_per_conversazione_e_attivita_generali_5d00(); } },
	{ id: 'plan', label: 'Architectural Plan', icon: IconRolePlan, abbr: 'PL', get desc() { return msg.ui_ts_modelsettings_modello_per_pianificazione_e_analisi_architetturale_b3e1(); } },
	{ id: 'smol', label: 'Smol (Fast)', icon: IconRoleSmol, abbr: 'SM', get desc() { return msg.ui_ts_modelsettings_modello_ultra_rapido_per_compiti_leggeri_esplorazione_24a7(); } },
	{ id: 'slow', label: 'Slow (Reasoning)', icon: IconRoleSlow, abbr: 'SL', get desc() { return msg.ui_ts_modelsettings_modello_per_ragionamenti_complessi_e_deduzioni_approfondite_6f2d(); } },
	{ id: 'vision', label: 'Vision / Images', icon: IconRoleVision, abbr: 'VI', get desc() { return msg.ui_ts_modelsettings_modello_multimodale_per_ispezione_e_comprensione_immagini_a594(); } },
	{ id: 'task', label: 'Task Subagents', icon: IconRoleTask, abbr: 'TS', get desc() { return msg.ui_ts_modelsettings_modello_delegato_per_subagenti_ed_esecuzioni_parallele_427f(); } },
	{ id: 'commit', label: 'Git Commit', icon: IconRoleCommit, abbr: 'CM', get desc() { return msg.ui_ts_modelsettings_modello_per_generazione_messaggi_di_commit_e_44fc(); } },
	{ id: 'advisor', label: 'Advisor (Reviewer)', icon: IconRoleAdvisor, abbr: 'AD', get desc() { return msg.ui_ts_modelsettings_modello_di_revisione_e_controllo_passivo_di_f294(); } }
] as const;
export interface SuggestedModelItem {
	selector: string;
	reason: string;
	badge?: string;
	recommendedThinking?: string;
	arenaElo?: number;
	tokensPerSec?: number;
	isSubscription?: boolean;
	isFree?: boolean;
}
export interface RoleSuggestionsResponse {
	roleId: string;
	primary: SuggestedModelItem[];
	fallback: SuggestedModelItem[];
}


class ModelSettingsStore {
	/** Apertura/sezione hanno un'unica fonte: `settingsStore`. Nessun secondo flag da tenere allineato. */
	get isOpen() {
		return settingsStore.open && settingsStore.section === 'models';
	}
	activeTab = $state<'roles' | 'catalog' | 'providers' | 'free'>('roles');
	
	loading = $state(false);
	saving = $state(false);
	isRefreshingCatalog = $state(false);
	isCheckingHealth = $state(false);
	config = $state<ModelConfigDto | null>(null);
	draftConfig = $state<ModelConfigDto | null>(null);
	catalog = $state<ModelDto[]>([]);
	availableCatalog = $state<ModelDto[]>([]);
	availableCatalogLoaded = $state(false);
	customProviders = $state<Record<string, CustomProviderDef>>({});
	draftCustomProviders = $state<Record<string, CustomProviderDef>>({});
	customProvidersLoaded = $state(false);
	providers = $state<ProviderSummary[]>([]);
	authAccounts = $state<AuthAccount[]>([]);
	/** Id accettati da `omp login` (OAuth e chiave API); null finche' nessuna sessione pronta li ha elencati. */
	loginProviderIds = $state<Set<string> | null>(null);
	selectedProviderId = $state<string | null>(null);
	catalogFilterProviderId = $state<string | null>(null);
	
	healthReport = $state<ModelHealthReport | null>(null);
	healthModalOpen = $state(false);
	lastCheckAt = $state<number>(0);
	dismissedFingerprint = $state<string>('');
	statusToast = $state<string | null>(null);
	modelPickCallback = $state<((selector: string) => void) | null>(null);
	private healthWatchInitialized = false;
	private healthIntervalTimer: number | null = null;
	private healthBootstrapTimer: number | null = null;
	private healthSettingsStore: Store | null = null;
	private loadProvidersPromise: Promise<void> | null = null;
	private ensureLoadedPromise: Promise<void> | null = null;
	private configCatalogPromise: Promise<void> | null = null;
	private providersRequested = false;
	checkingAuthentication = $state<string[]>([]);
	private authenticationChecks = new Map<string, Promise<void>>();


	suggestionsCache = new Map<string, RoleSuggestionsResponse>();
	loadingSuggestionsRole = $state<string | null>(null);

	configurationRoles = $derived.by(() => {
		const known = new Set<string>(STANDARD_ROLES.map((role) => role.id));
		const configured = this.draftConfig ?? this.config;
		const extra = new Set([...Object.keys(configured?.modelRoles ?? {}), ...Object.keys(configured?.fallbackChains ?? {})]);
		return [...STANDARD_ROLES, ...[...extra].filter((id) => !known.has(id)).map((id) => ({
			id, label: id, abbr: id.slice(0, 2).toUpperCase(), icon: IconRoleDefault, desc: ''
		}))]
			// `free-auto` esiste per le automazioni e la sua catena la scrive Studio:
			// mostrarlo fra i ruoli assegnabili inviterebbe a romperla a mano.
			.filter((role) => role.id !== FREE_AUTO_ROLE);
	});

	hasUnsavedChanges = $derived.by(() => {
		if (!this.config || !this.draftConfig) return false;
		const cfgChanged = JSON.stringify(this.config) !== JSON.stringify(this.draftConfig);
		const customChanged = JSON.stringify(this.customProviders) !== JSON.stringify(this.draftCustomProviders);
		return cfgChanged || customChanged;
	});

	knownSelectors = $derived.by<ReadonlySet<string>>(() => {
		const list = this.completeCatalog;
		return new Set(list.map((m) => m.selector));
	});

	blockingFindings = $derived.by<ModelFinding[]>(() => {
		return (this.healthReport?.findings ?? []).filter((f) => f.severity !== 'info' && f.code !== 'upgrade');
	});

	upgradeFindings = $derived.by<ModelFinding[]>(() => {
		return (this.healthReport?.findings ?? []).filter((f) => f.code === 'upgrade');
	});

	unverifiedFindings = $derived.by(() => (this.healthReport?.findings ?? []).filter((f) => f.code === 'unverified'));
	reauthProviders = $derived.by(() => this.providers.filter((p) => p.enabled && p.authentication.status === 'reauth_required'));
	attentionCount = $derived.by(() => {
		if (this.reauthProviders.length > 0) return this.reauthProviders.length;
		if (this.blockingFindings.length > 0) return new Set(this.blockingFindings.map((finding) => splitModelSelector(finding.currentSelector, this.knownSelectors).base)).size;
		return this.upgradeFindings.length + this.unverifiedFindings.length;
	});

	currentFingerprint = $derived.by<string>(() => {
		return `${computeFindingsFingerprint(this.healthReport?.findings ?? [])}|${this.reauthProviders.map((p) => p.id).sort().join(',')}`;
	});

	attentionLevel = $derived.by<'none' | 'info' | 'warn'>(() => {
		const findings = this.healthReport?.findings ?? [];
		if (findings.length === 0 && this.reauthProviders.length === 0) return 'none';
		if (this.currentFingerprint === this.dismissedFingerprint) return 'none';
		if (this.blockingFindings.length > 0 || this.reauthProviders.length > 0) return 'warn';
		if (this.upgradeFindings.length > 0 || this.unverifiedFindings.length > 0) return 'info';
		return 'none';
	});

	attentionTooltip = $derived.by<string>(() => {
		if (this.attentionLevel === 'none') return '';
		if (this.reauthProviders.length > 0) return msg.models_health_reauth_summary({ count: this.reauthProviders.length });
		if (this.blockingFindings.length > 0) {
			const assignments = this.blockingFindings.length;
			const models = new Set(this.blockingFindings.map((f) => splitModelSelector(f.currentSelector, this.knownSelectors).base)).size;
			const label = msg.models_health_assignments_summary({ models, assignments });
			const details = this.blockingFindings
				.map((f) => (f.kind === 'fallback' ? `${f.role} #${(f.index ?? 0) + 1}` : f.role))
				.join(', ');
			return `${label}: ${details}`;
		}
		if (this.unverifiedFindings.length > 0) return msg.models_health_unverified_summary({ count: this.unverifiedFindings.length });
		if (this.upgradeFindings.length > 0) {
			const count = this.upgradeFindings.length;
			return count === 1
				? msg.ui_ts_modelsettings_1_aggiornamento_modello_disponibile_5605()
				: msg.ui_ts_modelsettings_value1_aggiornamenti_modello_disponibili_eae9({ value1: count });
		}
		return '';
	});

	/** Unisce i metadati live specializzati senza trasformare la cache chat in fonte autoritativa. */
	completeCatalog = $derived.by(() => {
		const models = new Map(this.catalog.map((model) => [model.selector, model]));
		for (const model of this.availableCatalog) models.set(model.selector, model);
		return [...models.values()];
	});

	/** Il catalogo dei modelli non certifica il login; i selettori chat restano solo chat. */
	assignableCatalog = $derived.by(() => {
		const live = this.availableCatalog.length > 0;
		const source = live ? this.availableCatalog : this.catalog;
		const disabled = new Set(this.config?.disabledProviders ?? []);
		const configured = new Set(this.providers.filter((provider) => provider.configured).map((provider) => provider.id));
		return source.filter((model) => model.kind === 'chat' && !disabled.has(model.provider)
			&& (live || configured.size === 0 || configured.has(model.provider)));
	});

	catalogForRole(role: string): ModelDto[] {
		const source = this.availableCatalog.length > 0 ? this.availableCatalog : this.catalog;
		const disabled = new Set(this.config?.disabledProviders ?? []);
		return source.filter((model) => modelSupportsRole(model, role) && !disabled.has(model.provider));
	}

	openModal(tab: 'roles' | 'catalog' | 'providers' | 'free' = 'roles', targetProvider?: string) {
		this.activeTab = tab;
		if (targetProvider) {
			if (tab === 'catalog') {
				this.catalogFilterProviderId = targetProvider;
			} else {
				this.selectedProviderId = targetProvider;
			}
		}
		settingsStore.openSection('models');
		void this.loadAll();
	}

	closeModal() {
		this.modelPickCallback = null;
		settingsStore.close();
	}

	openForSelection(callback: (selector: string) => void) {
		this.modelPickCallback = callback;
		this.openModal('catalog');
	}

	selectModel(selector: string) {
		const cb = this.modelPickCallback;
		this.modelPickCallback = null;
		this.closeModal();
		cb?.(selector);
	}

	showToast(msg: string, duration = 3500) {
		this.statusToast = msg;
		setTimeout(() => {
			if (this.statusToast === msg) {
				this.statusToast = null;
			}
		}, duration);
	}

	async loadAll() {
		this.loading = true;
		try {
			const [cfg, cat, available, custom] = await Promise.all([
				invoke<ModelConfigDto>('get_model_config'),
				invoke<ModelDto[]>('get_models_catalog'),
				invoke<ModelDto[]>('get_available_models_catalog').catch((error) => {
					console.warn('Available models catalog:', error);
					return [];
				}),
				invoke<CustomProvidersFile>('get_custom_providers').catch((error) => {
					console.warn('Custom providers:', error);
					return { providers: {} };
				})
			]);

			this.config = cfg;
			this.draftConfig = JSON.parse(JSON.stringify(cfg));
			this.catalog = cat;
			this.availableCatalog = available;
			this.availableCatalogLoaded = true;
			this.customProviders = custom.providers || {};
			this.draftCustomProviders = JSON.parse(JSON.stringify(custom.providers || {}));
			this.customProvidersLoaded = true;
			await Promise.all([this.loadProviders(), this.loadAccounts()]);
		} catch (e) {
			console.error('Failed to load model settings:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_caricamento_impostazioni_value1_1361({ value1: String(e) }));
		} finally {
			this.loading = false;
		}
	}

	/** Carica il catalogo provider dinamici (builtin, plugin, custom). Errori loggati, non bloccano `loadAll`. */
	async loadProviders() {
		if (this.loadProvidersPromise) return this.loadProvidersPromise;
		this.loadProvidersPromise = (async () => {
			try {
				this.providers = await invoke<ProviderSummary[]>('get_model_providers');
			} catch (e) {
				console.error('Failed to load model providers:', e);
				if (this.providers.length > 0) {
					this.providers = [];
				}
			} finally {
				this.loadProvidersPromise = null;
			}
		})();
		return this.loadProvidersPromise;
	}

	private updateAuthentication(providerId: string, authentication: ProviderAuthentication) {
		this.providers = this.providers.map((provider) =>
			provider.id === providerId ? { ...provider, authentication } : provider
		);
		if (this.healthReport && authentication.status !== 'reauth_required') {
			this.healthReport = { ...this.healthReport, findings: this.healthReport.findings.filter((finding) =>
				finding.currentProvider !== providerId || finding.code !== 'provider_reauth_required'
			) };
		}
	}

	async syncAuthentication(): Promise<void> {
		try {
			const states = await invoke<Record<string, ProviderAuthentication>>('get_provider_authentication_states');
			for (const [providerId, authentication] of Object.entries(states)) this.updateAuthentication(providerId, authentication);
		} catch {
			// La diagnostica non deve interrompere quote o sessioni.
		}
	}

	async checkProviderAuthentication(providerId: string): Promise<void> {
		const pending = this.authenticationChecks.get(providerId);
		if (pending) return pending;
		this.checkingAuthentication = [...this.checkingAuthentication, providerId];
		const check = (async () => {
			try {
				const authentication = await invoke<ProviderAuthentication>('check_provider_authentication', { providerId });
				this.updateAuthentication(providerId, authentication);
			} catch {
				this.updateAuthentication(providerId, { status: 'unavailable', checkedAt: Date.now(), detail: null });
			} finally {
				this.checkingAuthentication = this.checkingAuthentication.filter((id) => id !== providerId);
				this.authenticationChecks.delete(providerId);
			}
		})();
		this.authenticationChecks.set(providerId, check);
		return check;
	}

	async observeAuthentication(providerId: string, outcome: 'verified' | 'reauth_required' | 'unavailable'): Promise<void> {
		try {
			const authentication = await invoke<ProviderAuthentication>('record_provider_authentication', { providerId, outcome });
			this.updateAuthentication(providerId, authentication);
		} catch {
			// Nessuna scrittura di credenziali: l'esito resta solo diagnostico.
		}
	}

	/** Carica gli account di autenticazione, opzionalmente filtrati per provider. */
	async loadAccounts(providerId?: string) {
		try {
			this.authAccounts = await invoke<AuthAccount[]>('get_auth_accounts', { providerId: providerId ?? null });
		} catch (e) {
			console.error('Failed to load auth accounts:', e);
			this.authAccounts = [];
		}
	}

	/** Chiede alla prima sessione pronta quali provider accetta `omp login`. Senza sessione
	 *  l'elenco resta ignoto e la UI non filtra: un id sconosciuto lo segnala omp nel terminale. */
	async loadLoginProviders() {
		const ready = sessionRegistry.getAllSessions().find((s) => s.isReady && !s.exited);
		if (!ready) return;
		try {
			const providers = await ready.client.getLoginProviders();
			if (providers.length > 0) this.loginProviderIds = new Set(providers.map((p) => p.id));
		} catch {
			// Runtime senza il comando o sessione in chiusura: resta senza filtro.
		}
	}

	/** Rimuove un account con ottimismo + fallback alias-aware su DB lock. */
	async removeAccount(provider: string, credentialId: number) {
		const canonicalProvider = OAUTH_PROVIDER_ALIASES[provider] ?? provider;
		const aliasProvider = Object.entries(OAUTH_PROVIDER_ALIASES).find(([, v]) => v === provider)?.[0] ?? null;
		// Optimistic splice immediato per i buggati (disabledCause giallo/rosso).
		const prev = this.authAccounts;
		this.authAccounts = prev.filter((a) => a.id !== credentialId);
		try {
			const readySession = sessionRegistry.getAllSessions().find((s) => s.isReady && !s.exited);
			if (readySession && readySession.logout) {
				try {
					const result = await readySession.logout(canonicalProvider, credentialId);
					await Promise.all([this.loadAccounts(), this.loadProviders()]);
					if (result?.remainingSource) {
						this.showToast(msg.providers_tab_account_removed_remaining_source_toast({ source: result.remainingSource }));
					} else {
						this.showToast(msg.providers_tab_account_removed_toast());
					}
					return;
				} catch (e) {
					// Se il runtime non conosce il comando, ripiega sul DB.
					const msg_e = String(e);
					if (!msg_e.includes('unknown') && !msg_e.includes('logout')) throw e;
				}
			}
			// Tentativo canonicale + tentativi su alias storico se il primo non matcha.
			try {
				await invoke('remove_auth_account', { provider: canonicalProvider, credentialId });
			} catch (err) {
				const m = String(err);
				const notFound = m.includes('Nessuna credenziale') || m.includes('No credential');
				if (notFound && provider !== canonicalProvider) {
					await invoke('remove_auth_account', { provider, credentialId });
				} else if (notFound && aliasProvider) {
					await invoke('remove_auth_account', { provider: aliasProvider, credentialId });
				} else {
					throw err;
				}
			}
			await Promise.all([this.loadAccounts(), this.loadProviders()]);
			this.showToast(msg.providers_tab_account_removed_toast());
		} catch (e) {
			console.error('Failed to remove auth account:', e);
			this.authAccounts = prev;
			await this.loadAccounts();
			this.showToast(msg.ui_ts_modelsettings_errore_rimozione_account_value1_077a({ value1: String(e) }));
		}
	}

	/** Imposta il provider attivo/selezionato nella tab Provider. */
	selectProvider(id: string | null) {
		this.selectedProviderId = id;
	}

	/** Imposta il filtro per provider nella tab Catalogo (`null` = tutti i modelli). */
	setCatalogFilter(id: string | null) {
		this.catalogFilterProviderId = id;
	}

	/** Carica la configurazione e i cataloghi in background senza mostrare toast o bloccare l'interfaccia. */
	async ensureLoaded() {
		if (this.config && this.catalog.length > 0 && this.availableCatalogLoaded && this.customProvidersLoaded) return;
		if (this.ensureLoadedPromise) return this.ensureLoadedPromise;
		if (!this.providersRequested) {
			this.providersRequested = true;
			void this.loadProviders();
		}

		this.ensureLoadedPromise = (async () => {
			try {
				const [cfg, cat, available, custom] = await Promise.all([
					invoke<ModelConfigDto>('get_model_config'),
					invoke<ModelDto[]>('get_models_catalog'),
					invoke<ModelDto[]>('get_available_models_catalog').catch((error) => {
						console.warn('Available models catalog:', error);
						return [];
					}),
					invoke<CustomProvidersFile>('get_custom_providers').catch((error) => {
						console.warn('Custom providers:', error);
						return { providers: {} };
					})
				]);
				if (!this.config) {
					this.config = cfg;
					this.draftConfig = JSON.parse(JSON.stringify(cfg));
				}
				if (this.catalog.length === 0) {
					this.catalog = cat;
				}
				this.availableCatalog = available;
				this.availableCatalogLoaded = true;
				if (!this.customProvidersLoaded) {
					this.customProviders = custom.providers || {};
					this.draftCustomProviders = JSON.parse(JSON.stringify(custom.providers || {}));
					this.customProvidersLoaded = true;
				}
			} catch (e) {
				console.error('ensureLoaded failed:', e);
			} finally {
				this.ensureLoadedPromise = null;
			}
		})();

		return this.ensureLoadedPromise;
	}

	/**
	 * Carica solo quel che serve a comporre le opzioni di un task: i ruoli
	 * configurati e il catalogo dei modelli, cioe' `config.yml` e
	 * `models.db`. Non chiama `get_available_models_catalog`, che avvia
	 * `omp models --json`: chi salva un task non puo' aspettare un processo.
	 */
	async ensureConfigAndCatalog(): Promise<void> {
		if (this.config && this.catalog.length > 0) return;
		if (this.configCatalogPromise) return this.configCatalogPromise;

		this.configCatalogPromise = (async () => {
			try {
				const [cfg, cat] = await Promise.all([
					invoke<ModelConfigDto>('get_model_config'),
					invoke<ModelDto[]>('get_models_catalog')
				]);
				if (!this.config) {
					this.config = cfg;
					this.draftConfig = JSON.parse(JSON.stringify(cfg));
				}
				if (this.catalog.length === 0) {
					this.catalog = cat;
				}
			} catch (e) {
				console.error('ensureConfigAndCatalog failed:', e);
			} finally {
				this.configCatalogPromise = null;
			}
		})();

		return this.configCatalogPromise;
	}

	/**
	 * Ruoli e catalogo di un'altra macchina (R-MI-06). Una chat remota gira con
	 * `config.yml` e account di quella macchina: applicarle i ruoli di questa
	 * mandava un `set_model` con un modello che là può mancare. Le Impostazioni
	 * restano sulla configurazione locale; queste copie sono di sola lettura.
	 */
	private machineModels = $state<Record<string, { config: ModelConfigDto; catalog: ModelDto[]; at: number }>>({});
	private machineModelsPromises = new Map<string, Promise<void>>();

	/** Configurazione dei ruoli della macchina che esegue la sessione; null finché non è letta. */
	configFor(machine: MachineId = LOCAL_MACHINE): ModelConfigDto | null {
		if (machine === LOCAL_MACHINE) return this.config ?? this.draftConfig;
		return this.machineModels[machine]?.config ?? null;
	}

	catalogFor(machine: MachineId = LOCAL_MACHINE): ModelDto[] {
		if (machine === LOCAL_MACHINE) return this.catalog;
		return this.machineModels[machine]?.catalog ?? [];
	}

	knownSelectorsFor(machine: MachineId = LOCAL_MACHINE): ReadonlySet<string> {
		if (machine === LOCAL_MACHINE) return this.knownSelectors;
		return new Set(this.catalogFor(machine).map((model) => model.selector));
	}

	/**
	 * Legge ruoli e catalogo della macchina indicata. La copia remota si
	 * rilegge dopo un minuto: i ruoli si cambiano dalle Impostazioni
	 * dell'altra macchina e qui non arriva alcun evento.
	 */
	async ensureMachineModels(machine: MachineId = LOCAL_MACHINE): Promise<void> {
		if (machine === LOCAL_MACHINE) return this.ensureConfigAndCatalog();
		const cached = this.machineModels[machine];
		if (cached && Date.now() - cached.at < 60_000) return;
		const pending = this.machineModelsPromises.get(machine);
		if (pending) return pending;
		const request = (async () => {
			try {
				const [config, catalog] = await Promise.all([
					invoke<ModelConfigDto>('get_model_config', undefined, { machine }),
					invoke<ModelDto[]>('get_models_catalog', undefined, { machine })
				]);
				this.machineModels = { ...this.machineModels, [machine]: { config, catalog, at: Date.now() } };
			} catch (e) {
				// Macchina non raggiungibile: resta l'ultima copia letta, se c'era.
				console.warn(`Model config of ${machine} unavailable:`, e);
			} finally {
				this.machineModelsPromises.delete(machine);
			}
		})();
		this.machineModelsPromises.set(machine, request);
		return request;
	}

	updateDraftCustomProvider(name: string, patch: Partial<CustomProviderDef>) {
		const cur = this.draftCustomProviders[name];
		if (!cur) return;
		this.draftCustomProviders = { ...this.draftCustomProviders, [name]: { ...cur, ...patch } };
	}

	updateDraftCustomModel(providerName: string, modelIndex: number, patch: Partial<CustomModelDef>) {
		const prov = this.draftCustomProviders[providerName];
		if (!prov || !prov.models[modelIndex]) return;
		const models = [...prov.models];
		models[modelIndex] = { ...models[modelIndex], ...patch };
		this.draftCustomProviders = {
			...this.draftCustomProviders,
			[providerName]: { ...prov, models }
		};
	}

	async saveConfig() {
		if (!this.draftConfig) return false;
		this.saving = true;
		try {
			const cfgChanged = JSON.stringify(this.config) !== JSON.stringify(this.draftConfig);
			const customChanged = JSON.stringify(this.customProviders) !== JSON.stringify(this.draftCustomProviders);

			if (cfgChanged) {
				await invoke('save_model_config', { config: this.draftConfig });
				this.config = JSON.parse(JSON.stringify(this.draftConfig));
			}

			if (customChanged && this.customProvidersLoaded) {
				await invoke('save_custom_providers', { data: { providers: this.draftCustomProviders } });
				this.customProviders = JSON.parse(JSON.stringify(this.draftCustomProviders));
			}
			if (customChanged) {
				// Solo i custom non richiedono un refresh globale costoso: aggiorniamo localmente.
				const customCat = this.buildLocalCustomCatalog();
				// Se abbiamo un catalogo caricato, fondiamo i custom locali senza troncare gli altri provider.
				this.catalog = this.mergeLocalCatalog(this.catalog, customCat);
				this.availableCatalog = this.mergeLocalCatalog(this.availableCatalog, customCat);
				this.availableCatalogLoaded = true;
				// Allineiamo comunque i provider senza avviare `omp models refresh`.
				void this.loadProviders();
			} else if (cfgChanged) {
				const cat = await invoke<ModelDto[]>('refresh_models_catalog');
				this.catalog = cat;
				this.availableCatalog = await invoke<ModelDto[]>('get_available_models_catalog').catch(() => cat);
				this.availableCatalogLoaded = true;
			}
			this.clearSuggestionsCache();
			this.showToast(msg.l10n_state_models_config_saved());
			return true;
		} catch (e) {
			console.error('Failed to save model config:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_salvataggio_value1_1433({ value1: String(e) }));
			return false;
		} finally {
			this.saving = false;
		}
	}

	private buildLocalCustomCatalog(): ModelDto[] {
		const out: ModelDto[] = [];
		for (const [provider, def] of Object.entries(this.draftCustomProviders)) {
			for (const m of def.models) {
				out.push({
					id: m.id,
					name: m.name,
					provider,
					selector: `${provider}/${m.id}`,
					kind: 'chat',
					contextWindow: m.contextWindow,
					maxTokens: m.maxTokens,
					reasoning: m.reasoning,
					thinking: undefined,
					input: m.input,
					cost: undefined,
					isCustom: true
				});
			}
		}
		return out;
	}

	private mergeLocalCatalog(base: ModelDto[], customCat: ModelDto[]): ModelDto[] {
		if (base.length === 0) return customCat;
		const customProviders = new Set(Object.keys(this.draftCustomProviders));
		const kept = base.filter((m) => !customProviders.has(m.provider) || m.isCustom === false);
		// Evita duplicati con selector già presenti da non-custom.
		const seen = new Set(kept.map((m) => m.selector));
		for (const m of customCat) if (!seen.has(m.selector)) { kept.push(m); seen.add(m.selector); }
		return kept;
	}

	async refreshCatalog(providerId?: string) {
		this.isRefreshingCatalog = true;
		try {
			if (providerId) {
				const providerModels = await invoke<ModelDto[]>('refresh_model_provider', { providerId });
				// Ricarichiamo il catalogo completo o fondiamo per non troncare gli altri provider
				const fullCatalog = await invoke<ModelDto[]>('get_models_catalog').catch(() => []);
				this.catalog = fullCatalog.length > 0
					? fullCatalog
					: mergeProviderIntoCatalog(this.catalog, providerId, providerModels);
				this.availableCatalog = await invoke<ModelDto[]>('get_available_models_catalog').catch(() => []);
				this.availableCatalogLoaded = true;
				this.clearSuggestionsCache();
				void this.loadProviders();
				this.showToast(
					msg.l10n_state_models_catalog_updated_provider({
						provider: providerId,
						count: providerModels.length
					})
				);
			} else {
				const cat = await invoke<ModelDto[]>('refresh_models_catalog');
				this.catalog = cat;
				this.availableCatalog = await invoke<ModelDto[]>('get_available_models_catalog').catch(() => []);
				this.availableCatalogLoaded = true;
				this.clearSuggestionsCache();
				void this.loadProviders();
				this.showToast(msg.l10n_state_models_catalog_updated({ count: cat.length }));
			}
		} catch (e) {
			console.error('Failed to refresh models catalog:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_aggiornamento_catalogo_value1_d489({ value1: String(e) }));
		} finally {
			this.isRefreshingCatalog = false;
		}
	}

	// Metodi per modificare draftCustomProviders
	setDraftCustomProvider(name: string, def: CustomProviderDef) {
		this.draftCustomProviders = {
			...this.draftCustomProviders,
			[name]: JSON.parse(JSON.stringify(def))
		};
	}

	deleteDraftCustomProvider(name: string) {
		const updated = { ...this.draftCustomProviders };
		delete updated[name];
		this.draftCustomProviders = updated;
		if (this.selectedProviderId === name) this.selectedProviderId = null;
		if (this.catalogFilterProviderId === name) this.catalogFilterProviderId = null;
	}

	addDraftCustomModel(providerName: string, model: CustomModelDef) {
		const prov = this.draftCustomProviders[providerName];
		if (!prov) return;
		const updatedModels = [...prov.models, { ...model }];
		this.draftCustomProviders = {
			...this.draftCustomProviders,
			[providerName]: {
				...prov,
				models: updatedModels
			}
		};
	}

	deleteDraftCustomModel(providerName: string, modelIndex: number) {
		const prov = this.draftCustomProviders[providerName];
		if (!prov) return;
		const updatedModels = [...prov.models];
		updatedModels.splice(modelIndex, 1);
		this.draftCustomProviders = {
			...this.draftCustomProviders,
			[providerName]: {
				...prov,
				models: updatedModels
			}
		};
	}

	findingFor(
		role: string,
		kind: 'primary' | 'fallback',
		index?: number | null
	): ModelFinding | undefined {
		const findings = this.healthReport?.findings ?? [];
		return findings.find((f) => {
			if (f.role !== role || f.kind !== kind) return false;
			if (kind === 'fallback') {
				return f.index === (index ?? null);
			}
			return true;
		});
	}

	private async ensureHealthSettingsStore(): Promise<Store | null> {
		if (this.healthSettingsStore) return this.healthSettingsStore;
		try {
			this.healthSettingsStore = await load('settings.json', { autoSave: false });
			return this.healthSettingsStore;
		} catch (e) {
			console.error('Impossibile caricare store settings.json per modelHealth', e);
			return null;
		}
	}

	private async loadHealthSettings(): Promise<void> {
		try {
			const store = await this.ensureHealthSettingsStore();
			if (!store) return;
			const data = await store.get<{ lastCheckAt?: number; dismissedFingerprint?: string }>('modelHealth');
			if (data && typeof data === 'object') {
				if (typeof data.lastCheckAt === 'number' && Number.isFinite(data.lastCheckAt)) {
					this.lastCheckAt = data.lastCheckAt;
				}
				if (typeof data.dismissedFingerprint === 'string') {
					this.dismissedFingerprint = data.dismissedFingerprint;
				}
			}
		} catch (e) {
			console.error(msg.ui_ts_modelsettings_errore_lettura_impostazioni_modelhealth_da_settings_json_a058(), e);
		}
	}

	private async saveHealthSettings(): Promise<void> {
		try {
			const store = await this.ensureHealthSettingsStore();
			if (!store) return;
			await store.set('modelHealth', {
				lastCheckAt: this.lastCheckAt,
				dismissedFingerprint: this.dismissedFingerprint
			});
			await store.save();
		} catch (e) {
			console.error(msg.ui_ts_modelsettings_errore_salvataggio_impostazioni_modelhealth_in_settings_json_e934(), e);
		}
	}

	async checkHealth(opts: { refresh?: boolean; silent?: boolean } = {}): Promise<void> {
		const refresh = opts.refresh ?? true;
		const silent = opts.silent ?? false;
		this.isCheckingHealth = true;

		try {
			const currentRoles = this.draftConfig?.modelRoles ?? this.config?.modelRoles ?? null;
			const currentFallbacks =
				this.draftConfig?.fallbackChains ?? this.config?.fallbackChains ?? null;

			const report = await invoke<ModelHealthReport>('check_model_health', {
				roles: currentRoles,
				fallbackChains: currentFallbacks,
				refreshCatalog: refresh ? true : false,
				maxCatalogAgeHours: refresh ? null : 24
			});

			if (refresh) {
				const fullCatalog = await invoke<ModelDto[]>('get_models_catalog').catch(() => []);
				if (fullCatalog.length > 0) {
					this.catalog = fullCatalog;
				}
				this.availableCatalog = await invoke<ModelDto[]>('get_available_models_catalog').catch(() => []);
				this.availableCatalogLoaded = true;
			}

			this.healthReport = report;
			await this.syncAuthentication();
			this.lastCheckAt = report.checkedAt || Date.now();

			const newFingerprint = this.currentFingerprint;
			if (newFingerprint !== this.dismissedFingerprint) {
				// Referto con findings diversi da quelli ignorati: azzera il dismiss per riaccendere il badge
				this.dismissedFingerprint = '';
			}
			void this.saveHealthSettings();

			if (!silent) {
				if (report.findings && report.findings.length > 0) {
					this.healthModalOpen = true;
				} else {
					this.showToast(msg.model_health_no_issues());
				}
			}
		} catch (e) {
			if (!silent) {
				console.error('Failed to check model health:', e);
				this.showToast(msg.ui_ts_modelsettings_errore_verifica_modelli_value1_27f1({ value1: String(e) }));
			} else {
				console.error('Failed to check model health (silent):', e);
			}
		} finally {
			this.isCheckingHealth = false;
		}
	}

	async applyFixes(fixes: ModelFixItem[]): Promise<void> {
		if (fixes.length === 0) return;
		this.saving = true;
		try {
			await invoke('apply_model_fixes', { fixes });
			await this.loadAll();
			this.clearSuggestionsCache();
			this.healthModalOpen = false;
			await this.checkHealth({ refresh: false, silent: true });
			const count = fixes.length;
			this.showToast(
				count === 1
					? msg.ui_ts_modelsettings_correzione_modello_applicata_4a31()
					: msg.l10n_state_models_fixes_applied({ count })
			);
		} catch (e) {
			console.error('Failed to apply model fixes:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_applicazione_correzioni_value1_d4bc({ value1: String(e) }));
		} finally {
			this.saving = false;
		}
	}

	async dismissHealthFindings(): Promise<void> {
		this.dismissedFingerprint = this.currentFingerprint;
		await this.saveHealthSettings();
		this.healthModalOpen = false;
	}

	initHealthWatch(): void {
		if (this.healthWatchInitialized) return;
		this.healthWatchInitialized = true;

		void this.loadHealthSettings().then(() => {
			if (typeof window !== 'undefined') {
				const HEALTH_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
				const HEALTH_BOOTSTRAP_DELAY_MS = 20_000;

				this.healthBootstrapTimer = window.setTimeout(() => {
					this.healthBootstrapTimer = null;
					const elapsed = Date.now() - this.lastCheckAt;
					if (elapsed > HEALTH_CHECK_INTERVAL_MS) {
						void this.checkHealth({ refresh: false, silent: true });
					}
				}, HEALTH_BOOTSTRAP_DELAY_MS);

				this.healthIntervalTimer = window.setInterval(() => {
					void this.checkHealth({ refresh: false, silent: true });
				}, HEALTH_CHECK_INTERVAL_MS);
			}
		});
	}

	destroyHealthWatch(): void {
		if (typeof window !== 'undefined') {
			if (this.healthBootstrapTimer !== null) {
				clearTimeout(this.healthBootstrapTimer);
				this.healthBootstrapTimer = null;
			}
			if (this.healthIntervalTimer !== null) {
				clearInterval(this.healthIntervalTimer);
				this.healthIntervalTimer = null;
			}
		}
		this.healthWatchInitialized = false;
	}

	restartOmpSessions(targetCwd?: string) {
		restartOmpTerminals(targetCwd);
		this.showToast(msg.l10n_state_omp_sessions_restarted());
	}

	// Utility di modifica draftConfig
	setRoleModel(role: string, modelSelector: string, thinkingLevel?: string) {
		if (!this.draftConfig) return;
		let val = modelSelector;
		if (thinkingLevel && thinkingLevel !== 'auto') {
			val = `${modelSelector}:${thinkingLevel}`;
		} else if (thinkingLevel === 'auto') {
			val = modelSelector;
		} else {
			// preserva eventuale livello di thinking esistente
			const current = this.draftConfig.modelRoles[role];
			if (current) {
				const { thinking } = splitModelSelector(current, this.knownSelectors);
				if (thinking) {
					val = `${modelSelector}:${thinking}`;
				}
			}
		}
		this.draftConfig.modelRoles = {
			...this.draftConfig.modelRoles,
			[role]: val
		};
	}

	setRoleThinking(role: string, thinkingLevel: string) {
		if (!this.draftConfig) return;
		const current = this.draftConfig.modelRoles[role];
		if (!current) return;
		const { base } = splitModelSelector(current, this.knownSelectors);
		const val = thinkingLevel === 'auto' ? base : `${base}:${thinkingLevel}`;
		this.draftConfig.modelRoles = {
			...this.draftConfig.modelRoles,
			[role]: val
		};
	}

	removeRole(role: string) {
		if (!this.draftConfig) return;
		const updated = { ...this.draftConfig.modelRoles };
		delete updated[role];
		this.draftConfig.modelRoles = updated;
	}

	addFallback(role: string, modelSelector: string) {
		if (!this.draftConfig) return;
		const list = this.draftConfig.fallbackChains[role] ? [...this.draftConfig.fallbackChains[role]] : [];
		if (!list.includes(modelSelector)) {
			list.push(modelSelector);
		}
		this.draftConfig.fallbackChains = {
			...this.draftConfig.fallbackChains,
			[role]: list
		};
	}

	removeFallback(role: string, index: number) {
		if (!this.draftConfig || !this.draftConfig.fallbackChains[role]) return;
		const list = [...this.draftConfig.fallbackChains[role]];
		list.splice(index, 1);
		this.draftConfig.fallbackChains = {
			...this.draftConfig.fallbackChains,
			[role]: list
		};
	}

	moveFallback(role: string, fromIndex: number, toIndex: number) {
		if (!this.draftConfig || !this.draftConfig.fallbackChains[role]) return;
		const list = [...this.draftConfig.fallbackChains[role]];
		if (toIndex < 0 || toIndex >= list.length) return;
		const [item] = list.splice(fromIndex, 1);
		list.splice(toIndex, 0, item);
		this.draftConfig.fallbackChains = {
			...this.draftConfig.fallbackChains,
			[role]: list
		};
	}

	setFallbackOn(mode: FallbackOnMode) {
		if (!this.draftConfig) return;
		this.draftConfig.fallbackOn = mode;
	}

	addExtraContextFile(filename: string): ExtraContextFileValidationResult {
		const current = this.draftConfig?.extraContextFiles ?? [];
		const result = validateExtraContextFileName(filename, current);
		if (!result.ok || !this.draftConfig) return result;
		this.draftConfig.extraContextFiles = [...current, result.name];
		return result;
	}

	removeExtraContextFile(index: number) {
		if (!this.draftConfig) return;
		const current = [...(this.draftConfig.extraContextFiles ?? [])];
		if (index < 0 || index >= current.length) return;
		current.splice(index, 1);
		this.draftConfig.extraContextFiles = current;
	}

	toggleProviderDisabled(provider: string) {
		if (!this.draftConfig) return;
		const current = [...this.draftConfig.disabledProviders];
		const idx = current.indexOf(provider);
		if (idx >= 0) {
			current.splice(idx, 1);
		} else {
			current.push(provider);
		}
		this.draftConfig.disabledProviders = current;
	}

	setCycleOrder(order: string[]) {
		if (!this.draftConfig) return;
		this.draftConfig.cycleOrder = order;
	}
	addToCycle(selector: string) {
		if (!this.draftConfig) return;
		const current = [...(this.draftConfig.cycleOrder || [])];
		if (!current.includes(selector)) {
			current.push(selector);
			this.draftConfig.cycleOrder = current;
		}
	}

	removeFromCycle(index: number) {
		if (!this.draftConfig || !this.draftConfig.cycleOrder) return;
		const current = [...this.draftConfig.cycleOrder];
		current.splice(index, 1);
		this.draftConfig.cycleOrder = current;
	}

	moveCycleItem(fromIndex: number, toIndex: number) {
		if (!this.draftConfig || !this.draftConfig.cycleOrder) return;
		const order = [...this.draftConfig.cycleOrder];
		if (toIndex < 0 || toIndex >= order.length) return;
		const [item] = order.splice(fromIndex, 1);
		order.splice(toIndex, 0, item);
		this.draftConfig.cycleOrder = order;
	}

	resetDraft() {
		if (this.config) {
			this.draftConfig = JSON.parse(JSON.stringify(this.config));
		}
		if (this.customProviders) {
			this.draftCustomProviders = JSON.parse(JSON.stringify(this.customProviders));
		}
		// Se il provider selezionato era un draft cancellato, azzera.
		if (this.selectedProviderId && !(this.providers.some((p) => p.id === this.selectedProviderId) || this.draftCustomProviders[this.selectedProviderId])) {
			this.selectedProviderId = null;
		}
	}
	clearSuggestionsCache() {
		this.suggestionsCache.clear();
	}

	async getRoleSuggestions(
		roleId: string,
		currentPrimary?: string,
		currentFallbacks: string[] = [],
		forceRefresh = false
	): Promise<RoleSuggestionsResponse | null> {
		const primaryRaw = currentPrimary
			? splitModelSelector(currentPrimary, this.knownSelectors).base
			: '';
		const cacheKey = `${roleId}:${primaryRaw}`;

		if (!forceRefresh && this.suggestionsCache.has(cacheKey)) {
			return this.suggestionsCache.get(cacheKey)!;
		}
		this.loadingSuggestionsRole = roleId;
		try {
			const res = await invoke<RoleSuggestionsResponse>('get_role_suggestions', {
				roleId,
				currentPrimary: primaryRaw || null,
				currentFallbacks
			});
			this.suggestionsCache.set(cacheKey, res);
			return res;
		} catch (e) {
			console.error('Failed to fetch role suggestions:', e);
			return null;
		} finally {
			if (this.loadingSuggestionsRole === roleId) {
				this.loadingSuggestionsRole = null;
			}
		}
	}
}
export const modelSettingsStore = new ModelSettingsStore();
