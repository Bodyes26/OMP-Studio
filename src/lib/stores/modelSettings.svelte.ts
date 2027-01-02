import { invoke, LOCAL_MACHINE, type MachineId } from '#lib/backend/ipc.ts';
import { FREE_AUTO_ROLE, FREE_ROLE } from '#lib/freeModels/types.ts';
import { sessionRegistry } from '#lib/agent/sessionRegistry.ts';
import { load, type Store } from '@tauri-apps/plugin-store';
import { restartOmpTerminals } from '../terminal/terminalEvents.ts';
import { settingsStore } from './settings.svelte';
import { roleInfoFrom, type CustomRoleMeta, type RoleInfo } from '#lib/components/models/roles/roleCatalog.ts';
import type {
	ModelConfigDto,
	ModelCost,
	ModelThinkingInfo,
	ModelDto,
	AuthAccount,
	ProviderSummary,
	ProviderAuthentication,
	ThinkingLevel,
	FallbackOnMode,
	ExtraContextFileValidationError,
	ExtraContextFileValidationResult,
	ModelPresetDto,
	ModelRoleStorage,
	ModelRoleAssignment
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
	validateExtraContextFileName,
	modelRoleStorageOf,
	configuredRoleAssignment,
	startupRoleAssignment
} from './modelSettingsHelpers';
import { m as msg } from '#lib/paraglide/messages.js';
import { NOTICE_MS, noticeDeck } from '#lib/ui/notices.svelte.ts';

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
	ExtraContextFileValidationResult,
	ModelPresetDto,
	ModelRoleStorage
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
	validateExtraContextFileName,
	modelRoleStorageOf,
	configuredRoleAssignment,
	startupRoleAssignment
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

/** Identita' di un avviso: «Ignora» vale finche' assegnazione e motivo restano gli stessi. */
export function findingKey(f: Pick<ModelFinding, 'code' | 'role' | 'kind' | 'index' | 'currentSelector'>): string {
	return `${f.code}|${f.role}|${f.kind}|${f.index ?? -1}|${f.currentSelector}`;
}

function standardRole(id: string, abbr: string) {
	return {
		id,
		abbr,
		get icon() { return roleInfoFrom(id).icon; },
		get label() { return roleInfoFrom(id).label; },
		get desc() { return roleInfoFrom(id).desc; }
	};
}

export const STANDARD_ROLES = [
	standardRole('default', 'CH'),
	standardRole('plan', 'PL'),
	standardRole('smol', 'SM'),
	standardRole('slow', 'SL'),
	standardRole('vision', 'VI'),
	standardRole('task', 'TS'),
	standardRole('commit', 'CM'),
	standardRole('advisor', 'AD')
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

function cloneData<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function sameJson(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Unisce tre stati (bozza, base letta prima, nuovo stato su disco): conserva le
 * modifiche non salvate dell'utente e applica quelle esterne alle chiavi che
 * l'utente non ha toccato.
 */
function mergeDraftValue(draft: unknown, base: unknown, next: unknown): unknown {
	if (sameJson(draft, base)) return next;
	if (
		typeof draft === 'object' &&
		draft !== null &&
		!Array.isArray(draft) &&
		typeof base === 'object' &&
		base !== null &&
		!Array.isArray(base) &&
		typeof next === 'object' &&
		next !== null &&
		!Array.isArray(next)
	) {
		const d = draft as Record<string, unknown>;
		const b = base as Record<string, unknown>;
		const n = next as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		const keys = new Set([...Object.keys(b), ...Object.keys(n), ...Object.keys(d)]);
		for (const key of keys) {
			const hasDraft = Object.hasOwn(d, key);
			const hasBase = Object.hasOwn(b, key);
			const hasNext = Object.hasOwn(n, key);
			const draftValue = d[key];
			const baseValue = b[key];
			const nextValue = n[key];
			if (hasDraft) {
				if (hasBase && sameJson(draftValue, baseValue)) {
					if (hasNext) out[key] = nextValue;
				} else if (
					hasBase &&
					hasNext &&
					typeof draftValue === 'object' &&
					draftValue !== null &&
					!Array.isArray(draftValue) &&
					typeof baseValue === 'object' &&
					baseValue !== null &&
					!Array.isArray(baseValue) &&
					typeof nextValue === 'object' &&
					nextValue !== null &&
					!Array.isArray(nextValue)
				) {
					out[key] = mergeDraftValue(draftValue, baseValue, nextValue);
				} else {
					out[key] = draftValue;
				}
			} else if (!hasBase && hasNext) {
				out[key] = nextValue;
			}
		}
		return out;
	}
	return draft;
}

function mergeProviderDraft(
	oldBase: Record<string, CustomProviderDef>,
	oldDraft: Record<string, CustomProviderDef>,
	nextBase: Record<string, CustomProviderDef>,
	deleted: ReadonlySet<string>
): Record<string, CustomProviderDef> {
	const out: Record<string, CustomProviderDef> = {};
	const ids = new Set([
		...Object.keys(oldBase),
		...Object.keys(oldDraft),
		...Object.keys(nextBase)
	]);
	for (const id of ids) {
		if (deleted.has(id)) continue;
		const hasDraft = Object.hasOwn(oldDraft, id);
		const hasBase = Object.hasOwn(oldBase, id);
		const hasNext = Object.hasOwn(nextBase, id);
		if (hasDraft) {
			const draftValue = oldDraft[id];
			if (hasBase && sameJson(draftValue, oldBase[id])) {
				if (hasNext) out[id] = cloneData(nextBase[id]);
			} else if (hasBase && hasNext) {
				out[id] = mergeDraftValue(draftValue, oldBase[id], nextBase[id]) as CustomProviderDef;
			} else {
				out[id] = cloneData(draftValue);
			}
		} else if (hasNext) {
			out[id] = cloneData(nextBase[id]);
		}
	}
	return out;
}

class ModelSettingsStore {
	/** Apertura/sezione hanno un'unica fonte: `settingsStore`. Nessun secondo flag da tenere allineato. */
	get isOpen() {
		return settingsStore.open && (settingsStore.section === 'roles' || settingsStore.section === 'providers');
	}
	/** Selettore dei modelli aperto sulla chat (senza le Impostazioni); `onPick` assente = chat attiva. */
	picker = $state.raw<{ onPick: ((selector: string) => void) | null } | null>(null);
	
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
	/** `null` finche' la vista dei gratuiti non dice se Studio gestisce il ruolo. */
	freeRoleManaged = $state<boolean | null>(null);
	private deletedCustomProviders = new Set<string>();
	providers = $state<ProviderSummary[]>([]);
	authAccounts = $state<AuthAccount[]>([]);
	/** Id accettati da `omp login` (OAuth e chiave API); null finche' nessuna sessione pronta li ha elencati. */
	loginProviderIds = $state<Set<string> | null>(null);
	selectedProviderId = $state<string | null>(null);
	
	healthReport = $state<ModelHealthReport | null>(null);
	lastCheckAt = $state<number>(0);
	ignoredFindings = $state.raw<ReadonlySet<string>>(new Set());
	/** Una scelta salvata che le chat gia' aperte non vedono ancora. */
	changedSinceRestart = $state(false);
	/** Con `modelRoleStorage: project` l'utente sceglie se scrivere progetto o globale. */
	private roleScopeOverride = $state<'global' | null>(null);
	private refreshPromise: Promise<void> | null = null;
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


	/** Nome, scopo e icona dei ruoli creati qui; l'id e' l'unica cosa che omp conosce. */
	customRoles = $state<Record<string, CustomRoleMeta>>({});

	roleInfo(id: string): RoleInfo {
		return roleInfoFrom(id, this.customRoles[id]);
	}

	suggestionsCache = new Map<string, RoleSuggestionsResponse>();
	loadingSuggestionsRole = $state<string | null>(null);

	configurationRoles = $derived.by(() => {
		const known = new Set<string>(STANDARD_ROLES.map((role) => role.id));
		const configured = this.draftConfig ?? this.config;
		const extra = new Set([
			...Object.keys(configured?.modelRoles ?? {}),
			...Object.keys(configured?.projectModelRoles ?? {}),
			...Object.keys(configured?.fallbackChains ?? {}),
			...Object.keys(this.customRoles)
		]);
		return [...STANDARD_ROLES, ...[...extra].filter((id) => !known.has(id)).map((id) => {
			const info = this.roleInfo(id);
			return { id, label: info.label, abbr: id.slice(0, 2).toUpperCase(), icon: info.icon, desc: info.desc };
		})]
			// `free-auto` esiste per le automazioni e la sua catena la scrive Studio:
			// mostrarlo fra i ruoli assegnabili inviterebbe a romperla a mano.
			.filter((role) => role.id !== FREE_AUTO_ROLE);
	});

	setFreeRoleManaged(managed: boolean | null): void {
		this.freeRoleManaged = managed;
	}

	isRoleLocked(role: string): boolean {
		return role === FREE_ROLE && this.freeRoleManaged !== false;
	}

	hasUnsavedChanges = $derived.by(() => {
		if (!this.config || !this.draftConfig) return false;
		const cfgChanged = JSON.stringify(this.config) !== JSON.stringify(this.draftConfig);
		const customChanged = JSON.stringify(this.customProviders) !== JSON.stringify(this.draftCustomProviders);
		return cfgChanged || customChanged;
	});

	/** Destinazione decisa da omp (`modelRoleStorage`), mai dedotta dalla chat. */
	get roleStorage(): ModelRoleStorage {
		return modelRoleStorageOf(this.draftConfig ?? this.config);
	}

	/** Ambito in cui le modifiche dell'editor vengono salvate. */
	get activeRoleScope(): 'global' | 'project' | 'session' {
		const storage = this.roleStorage;
		if (storage === 'project') {
			if (this.roleScopeOverride === 'global' || !this.draftConfig?.projectPath) return 'global';
			return 'project';
		}
		return storage;
	}

	get canEditRoles(): boolean {
		return this.roleStorage !== 'session';
	}

	setRoleWriteScope(scope: 'global' | 'project'): void {
		if (this.roleStorage === 'project' && (scope === 'global' || scope === 'project')) {
			this.roleScopeOverride = scope === 'global' ? 'global' : null;
		}
	}

	/** Valore del ruolo nell'ambito di scrittura scelto (stringa vuota = non assegnato li'). */
	roleValueInScope(role: string): string {
		if (!this.draftConfig) return '';
		if (this.activeRoleScope === 'project') {
			const value = this.draftConfig.projectModelRoles?.[role];
			return typeof value === 'string' ? value : '';
		}
		if (this.activeRoleScope === 'session') return '';
		return this.draftConfig.modelRoles[role] ?? '';
	}

	/** Valore configurato effettivo (progetto sopra globale), senza preset di sessione. */
	configuredRole(role: string): ModelRoleAssignment {
		return configuredRoleAssignment(this.draftConfig, role);
	}

	/** Valore che una nuova chat riceverebbe dai dati salvati (preset di avvio incluso). */
	startupRole(role: string): ModelRoleAssignment {
		return startupRoleAssignment(this.draftConfig, role);
	}

	roleHasProjectOverride(role: string): boolean {
		return typeof this.draftConfig?.projectModelRoles?.[role] === 'string';
	}

	// La finestra principale possiede la selezione. Importare qui lo store
	// progetti aprirebbe tutti i progetti anche per una lettura dei consumi.
	projectPath = $state<string | null>(null);

	private configInvokeArgs(): { projectPath: string | null } {
		return { projectPath: this.projectPath };
	}

	private syncRoleScope(config: ModelConfigDto | null, reset: boolean): void {
		const storage = modelRoleStorageOf(config);
		if (reset || storage !== 'project') this.roleScopeOverride = null;
	}

	/**
	 * Rilegge la configurazione salvata per il progetto attivo (cambio progetto,
	 * ripresa, apertura pannello). Non tocca catalogo/provider.
	 */
	async refreshForPanel(): Promise<void> {
		if (this.loading) return;
		if (this.refreshPromise) {
			await this.refreshPromise;
			if (this.configMatchesProject(this.config)) return;
		}
		if (!this.config) {
			await this.ensureLoaded();
			return;
		}
		this.refreshPromise = (async () => {
			try {
				const cfg = await invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs());
				if (!this.configMatchesProject(cfg)) return;
				const previousProject = this.config?.projectPath ?? null;
				const nextProject = cfg.projectPath ?? null;
				const projectChanged = previousProject !== nextProject;
				const hadUnsaved = this.hasUnsavedChanges;
				const oldBase = this.config;
				this.config = cfg;
				if (hadUnsaved && !projectChanged && oldBase && this.draftConfig) {
					// La bozza tiene solo le proprie modifiche: il resto segue il file.
					this.draftConfig = mergeDraftValue(this.draftConfig, oldBase, cfg) as ModelConfigDto;
				} else {
					this.draftConfig = JSON.parse(JSON.stringify(cfg));
					this.syncRoleScope(cfg, projectChanged);
				}
			} catch (e) {
				console.warn('Aggiornamento configurazione modelli non riuscito:', e);
			} finally {
				this.refreshPromise = null;
			}
		})();
		return this.refreshPromise;
	}

	/**
	 * Dopo una scrittura della scheda Gratuiti su `models.yml` o `config.yml`
	 * rilegge i file e riallinea base e bozza: conserva le modifiche non salvate
	 * dell'utente e prende le voci arrivate dall'altra scheda.
	 */
	async realignAfterFreeAction(): Promise<void> {
		if (!this.customProvidersLoaded && !this.config) return;
		try {
			const [cfg, custom] = await Promise.all([
				this.config
					? invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs()).catch(() => null)
					: Promise.resolve(null),
				this.customProvidersLoaded
					? invoke<CustomProvidersFile>('get_custom_providers').catch(() => null)
					: Promise.resolve(null)
			]);
			if (cfg && this.configMatchesProject(cfg)) {
				const oldBase = this.config;
				const oldDraft = this.draftConfig;
				this.config = cfg;
				if (oldBase && oldDraft && !sameJson(oldBase, oldDraft)) {
					this.draftConfig = mergeDraftValue(oldDraft, oldBase, cfg) as ModelConfigDto;
				} else {
					this.draftConfig = cloneData(cfg);
					this.syncRoleScope(cfg, true);
				}
			}
			if (custom) {
				const nextBase = cloneData(custom.providers ?? {});
				const mergedDraft = mergeProviderDraft(
					this.customProviders,
					this.draftCustomProviders,
					nextBase,
					this.deletedCustomProviders
				);
				this.customProviders = nextBase;
				this.draftCustomProviders = mergedDraft;
				this.customProvidersLoaded = true;
			}
		} catch (e) {
			console.warn('Riallineamento impostazioni modelli non riuscito:', e);
		}
	}

	knownSelectors = $derived.by<ReadonlySet<string>>(() => {
		const list = this.completeCatalog;
		return new Set(list.map((m) => m.selector));
	});

	visibleFindings = $derived.by<ModelFinding[]>(() =>
		(this.healthReport?.findings ?? []).filter((f) => !this.ignoredFindings.has(findingKey(f)))
	);

	blockingFindings = $derived.by<ModelFinding[]>(() => {
		return this.visibleFindings.filter((f) => f.severity !== 'info' && f.code !== 'upgrade');
	});

	upgradeFindings = $derived.by<ModelFinding[]>(() => {
		return this.visibleFindings.filter((f) => f.code === 'upgrade');
	});

	unverifiedFindings = $derived.by(() => this.visibleFindings.filter((f) => f.code === 'unverified'));
	reauthProviders = $derived.by(() => this.providers.filter((p) => p.enabled && p.authentication.status === 'reauth_required'));
	attentionCount = $derived.by(() => {
		if (this.reauthProviders.length > 0) return this.reauthProviders.length;
		if (this.blockingFindings.length > 0) return new Set(this.blockingFindings.map((finding) => splitModelSelector(finding.currentSelector, this.knownSelectors).base)).size;
		return this.upgradeFindings.length + this.unverifiedFindings.length;
	});

	attentionLevel = $derived.by<'none' | 'info' | 'warn'>(() => {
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

	openModal(tab: 'roles' | 'providers' | 'free' = 'roles', targetProvider?: string) {
		if (targetProvider) this.selectedProviderId = targetProvider;
		settingsStore.openSection(tab);
		void this.loadAll();
	}

	closeModal() {
		settingsStore.close();
	}

	openPicker(onPick: ((selector: string) => void) | null = null) {
		this.picker = { onPick };
		void this.ensureLoaded();
	}

	openForSelection(callback: (selector: string) => void) {
		this.openPicker(callback);
	}

	closePicker() {
		this.picker = null;
	}

	showToast(text: string, tone: 'info' | 'error' = 'info') {
		noticeDeck.show({ tone, text, duration: tone === 'error' ? NOTICE_MS.read : NOTICE_MS.brief });
	}

	async loadAll() {
		void this.loadCustomRoles();
		this.loading = true;
		try {
			const [cfg, cat, available, custom] = await Promise.all([
				invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs()),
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
			this.syncRoleScope(cfg, true);
			this.catalog = cat;
			this.availableCatalog = available;
			this.availableCatalogLoaded = true;
			this.customProviders = custom.providers || {};
			this.draftCustomProviders = JSON.parse(JSON.stringify(custom.providers || {}));
			this.customProvidersLoaded = true;
			this.deletedCustomProviders.clear();
			await Promise.all([this.loadProviders(), this.loadAccounts()]);
		} catch (e) {
			console.error('Failed to load model settings:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_caricamento_impostazioni_value1_1361({ value1: String(e) }), 'error');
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
		const index = this.providers.findIndex((provider) => provider.id === providerId);
		if (index >= 0) {
			const current = this.providers[index].authentication;
			// PERF-020: una lettura identica non deve sostituire l'array reattivo.
			if (
				current.status !== authentication.status ||
				current.checkedAt !== authentication.checkedAt ||
				(current.detail ?? null) !== (authentication.detail ?? null)
			) {
				this.providers = this.providers.map((provider, i) =>
					i === index ? { ...provider, authentication } : provider
				);
			}
		}
		if (this.healthReport && authentication.status !== 'reauth_required') {
			const filtered = this.healthReport.findings.filter((finding) =>
				finding.currentProvider !== providerId || finding.code !== 'provider_reauth_required'
			);
			if (filtered.length !== this.healthReport.findings.length) {
				this.healthReport = { ...this.healthReport, findings: filtered };
			}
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

	/** PERF-020: ultimo esito riportato per provider, per non ripetere `verified`. */
	private observedAuthentication = new Map<
		string,
		{ outcome: 'verified' | 'reauth_required' | 'unavailable'; at: number }
	>();

	async observeAuthentication(providerId: string, outcome: 'verified' | 'reauth_required' | 'unavailable'): Promise<void> {
		// PERF-020: il backend rilegge tutte le credenziali a ogni esito; un
		// `verified` gia' confermato e ancora visibile come verificato negli ultimi
		// 5 minuti non aggiunge nulla. Se lo stato e' cambiato (o l'esito e' un
		// fallimento) si riporta subito, e solo dopo la conferma dell'IPC si deduplica.
		const previous = this.observedAuthentication.get(providerId);
		const current = this.providers.find((provider) => provider.id === providerId)?.authentication;
		if (
			outcome === 'verified' &&
			previous?.outcome === 'verified' &&
			Date.now() - previous.at < 5 * 60_000 &&
			current?.status === 'verified'
		) {
			return;
		}
		try {
			const authentication = await invoke<ProviderAuthentication>('record_provider_authentication', { providerId, outcome });
			this.observedAuthentication.set(providerId, { outcome, at: Date.now() });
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
			this.showToast(msg.ui_ts_modelsettings_errore_rimozione_account_value1_077a({ value1: String(e) }), 'error');
		}
	}

	/** Imposta il provider attivo/selezionato nella tab Provider. */
	selectProvider(id: string | null) {
		this.selectedProviderId = id;
	}

	/** Carica la configurazione e i cataloghi in background senza mostrare toast o bloccare l'interfaccia. */
	private configMatchesProject(config: ModelConfigDto | null | undefined): boolean {
		return (config?.projectPath ?? null) === this.projectPath;
	}

	async ensureLoaded() {
		void this.loadCustomRoles();
		if (
			this.config &&
			this.catalog.length > 0 &&
			this.availableCatalogLoaded &&
			this.customProvidersLoaded &&
			this.configMatchesProject(this.config)
		) return;
		if (this.ensureLoadedPromise) return this.ensureLoadedPromise;
		if (!this.providersRequested) {
			this.providersRequested = true;
			void this.loadProviders();
		}

		this.ensureLoadedPromise = (async () => {
			try {
				const [cfg, cat, available, custom] = await Promise.all([
					invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs()),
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
				if (this.configMatchesProject(cfg) && (!this.config || !this.configMatchesProject(this.config))) {
					this.config = cfg;
					this.draftConfig = JSON.parse(JSON.stringify(cfg));
					this.syncRoleScope(cfg, true);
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
					this.deletedCustomProviders.clear();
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
		if (this.config && this.catalog.length > 0 && this.configMatchesProject(this.config)) return;
		if (this.configCatalogPromise) return this.configCatalogPromise;

		this.configCatalogPromise = (async () => {
			try {
				const [cfg, cat] = await Promise.all([
					invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs()),
					invoke<ModelDto[]>('get_models_catalog')
				]);
				if (this.configMatchesProject(cfg) && (!this.config || !this.configMatchesProject(this.config))) {
					this.config = cfg;
					this.draftConfig = JSON.parse(JSON.stringify(cfg));
					this.syncRoleScope(cfg, true);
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

	/**
	 * Configurazione dei ruoli della macchina che esegue la sessione; null
	 * finché non è letta. `modelRoles` espone lo strato configurato effettivo
	 * (progetto sopra globale), non il solo file globale.
	 */
	configFor(machine: MachineId = LOCAL_MACHINE, cwd?: string): ModelConfigDto | null {
		const config =
			machine === LOCAL_MACHINE
				? this.config ?? this.draftConfig
				: this.machineModels[machine]?.config ?? null;
		if (!config) return null;
		// Una chat in secondo piano non deve usare le scelte del progetto in primo piano.
		if (!config.effectiveModelRoles || !config.projectPath || cwd !== config.projectPath) return config;
		return { ...config, modelRoles: config.effectiveModelRoles };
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
					invoke<ModelConfigDto>('get_model_config', { projectPath: null }, { machine }),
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

	private applyQueue: Promise<unknown> = Promise.resolve();
	private undoNotice: number | null = null;

	/**
	 * Applica e salva subito una modifica a ruoli o provider, con «Annulla».
	 * Le scritture sono in fila: ognuna parte dalla configurazione appena riletta.
	 * `message: null` salta l'avviso. Se il salvataggio fallisce torna il valore di prima.
	 */
	applyNow(message: string | null, mutate: () => void): Promise<boolean> {
		const run = this.applyQueue.then(async () => {
			const before = this.snapshotChoices();
			const rolesBefore = this.customRoles;
			mutate();
			if (!(await this.saveConfig({ quiet: true }))) {
				this.customRoles = rolesBefore;
				this.resetDraft();
				return false;
			}
			if (this.customRoles !== rolesBefore) await this.saveCustomRoles();
			this.changedSinceRestart = true;
			this.offerUndo(message, before);
			return true;
		});
		this.applyQueue = run.catch(() => {});
		return run;
	}

	private snapshotChoices(): string {
		return JSON.stringify({
			config: this.draftConfig,
			custom: this.draftCustomProviders,
			roles: this.customRoles
		});
	}

	/** «Annulla» riporta allo stato prima dell'ultima modifica: una nuova lo sostituisce. */
	private offerUndo(message: string | null, before: string) {
		if (this.undoNotice !== null) noticeDeck.remove(this.undoNotice);
		this.undoNotice = message === null ? null : noticeDeck.show({
			tone: 'info',
			text: message,
			duration: NOTICE_MS.read,
			actions: [{
				label: msg.stg_undo(),
				closes: true,
				run: () => void this.applyNow(null, () => this.restoreChoices(before))
			}]
		});
	}

	private restoreChoices(snapshot: string) {
		const previous = JSON.parse(snapshot) as { config: ModelConfigDto; custom: Record<string, CustomProviderDef>; roles: Record<string, CustomRoleMeta> };
		for (const id of Object.keys(this.draftCustomProviders)) {
			if (!previous.custom[id]) this.deletedCustomProviders.add(id);
		}
		this.draftConfig = previous.config;
		this.draftCustomProviders = previous.custom;
		this.customRoles = previous.roles;
	}

	async saveConfig(opts: { quiet?: boolean } = {}) {
		if (!this.draftConfig) return false;
		this.saving = true;
		try {
			const storage = this.roleStorage;
			const globalComparable = (config: ModelConfigDto) =>
				JSON.stringify({
					modelRoles: storage === 'session' ? null : config.modelRoles,
					cycleOrder: config.cycleOrder,
					disabledProviders: config.disabledProviders,
					fallbackChains: config.fallbackChains,
					fallbackOn: config.fallbackOn ?? null,
					extraContextFiles: config.extraContextFiles ?? null,
					defaultThinkingLevel: config.defaultThinkingLevel ?? null,
					cacheWarming: config.cacheWarming ?? null
				});
			const cfgChanged = !this.config || globalComparable(this.config) !== globalComparable(this.draftConfig);
			// Solo i provider spenti cambiano l'elenco dei modelli: un ruolo non lo rilegge.
			const disabledChanged = JSON.stringify(this.config?.disabledProviders ?? []) !== JSON.stringify(this.draftConfig.disabledProviders ?? []);
			const projectChanged =
				storage === 'project' &&
				JSON.stringify(this.config?.projectModelRoles ?? {}) !==
					JSON.stringify(this.draftConfig.projectModelRoles ?? {});
			const customChanged = JSON.stringify(this.customProviders) !== JSON.stringify(this.draftCustomProviders);

			if (cfgChanged) {
				const payload: ModelConfigDto = {
					...this.draftConfig,
					// Con storage di sessione i ruoli vanno nella chat, non nel file globale.
					modelRoles: storage === 'session' && this.config ? this.config.modelRoles : this.draftConfig.modelRoles
				};
				await invoke('save_model_config', { config: payload });
			}
			if (projectChanged) {
				const projectPath = this.draftConfig.projectPath;
				if (!projectPath) {
					throw new Error(msg.ui_ts_modelsettings_errore_salvataggio_value1_1433({ value1: 'project path' }));
				}
				// Il backend lascia le chiavi non ricevute: quelle tolte vanno azzerate.
				const modelRoles: Record<string, string | null> = { ...this.draftConfig.projectModelRoles };
				for (const role of Object.keys(this.config?.projectModelRoles ?? {})) {
					if (!Object.hasOwn(modelRoles, role)) modelRoles[role] = null;
				}
				await invoke('save_project_model_roles', { projectPath, modelRoles });
			}
			if (cfgChanged || projectChanged) {
				const cfg = await invoke<ModelConfigDto>('get_model_config', this.configInvokeArgs());
				this.config = cfg;
				this.draftConfig = JSON.parse(JSON.stringify(cfg));
				this.syncRoleScope(cfg, true);
			}

			if (customChanged && this.customProvidersLoaded) {
				// Un provider presente nel file e assente dalla bozza si elimina solo
				// se l'utente l'ha cancellato: rileggerlo evita di perdere quelli
				// collegati da un'altra scheda con una bozza stantia.
				const latest = await invoke<CustomProvidersFile>('get_custom_providers').catch(
					() => null
				);
				const providers: Record<string, CustomProviderDef> = JSON.parse(
					JSON.stringify(this.draftCustomProviders)
				);
				for (const [id, def] of Object.entries(latest?.providers ?? this.customProviders)) {
					if (providers[id] || this.deletedCustomProviders.has(id)) continue;
					providers[id] = JSON.parse(JSON.stringify(def));
				}
				await invoke('save_custom_providers', { data: { providers } });
				this.customProviders = JSON.parse(JSON.stringify(providers));
				this.draftCustomProviders = JSON.parse(JSON.stringify(providers));
				this.deletedCustomProviders.clear();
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
			} else if (disabledChanged) {
				const cat = await invoke<ModelDto[]>('refresh_models_catalog');
				this.catalog = cat;
				this.availableCatalog = await invoke<ModelDto[]>('get_available_models_catalog').catch(() => cat);
				this.availableCatalogLoaded = true;
			}
			this.clearSuggestionsCache();
			if (!opts.quiet) this.showToast(msg.l10n_state_models_config_saved());
			return true;
		} catch (e) {
			console.error('Failed to save model config:', e);
			this.showToast(msg.ui_ts_modelsettings_errore_salvataggio_value1_1433({ value1: String(e) }), 'error');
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
					// Vuoto = automatico (chiave tolta da `models.yml`): capacita' ignote qui.
					input: m.input?.length ? m.input : undefined,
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
		// Un provider personalizzato eliminato non e' piu' nella bozza: via anche le sue voci.
		const kept = base.filter((m) => m.isCustom === false || (!customProviders.has(m.provider) && !m.isCustom));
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
			this.showToast(msg.ui_ts_modelsettings_errore_aggiornamento_catalogo_value1_d489({ value1: String(e) }), 'error');
		} finally {
			this.isRefreshingCatalog = false;
		}
	}

	// Metodi per modificare draftCustomProviders
	setDraftCustomProvider(name: string, def: CustomProviderDef) {
		this.deletedCustomProviders.delete(name);
		this.draftCustomProviders = {
			...this.draftCustomProviders,
			[name]: JSON.parse(JSON.stringify(def))
		};
	}

	deleteDraftCustomProvider(name: string) {
		this.deletedCustomProviders.add(name);
		const updated = { ...this.draftCustomProviders };
		delete updated[name];
		this.draftCustomProviders = updated;
		if (this.selectedProviderId === name) this.selectedProviderId = null;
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

	/** Toglie un ruolo dell'utente da ogni strato; i modelli restano negli altri ruoli. */
	deleteRole(role: string) {
		const config = this.draftConfig;
		if (!config || !this.canEditRoles || this.isRoleLocked(role)) return;
		delete config.modelRoles[role];
		delete config.fallbackChains[role];
		if (config.projectModelRoles) delete config.projectModelRoles[role];
		config.cycleOrder = config.cycleOrder?.filter((id) => id !== role) ?? [];
		const customRoles = { ...this.customRoles };
		delete customRoles[role];
		this.customRoles = customRoles;
	}

	setCustomRole(role: string, meta: CustomRoleMeta) {
		this.customRoles = { ...this.customRoles, [role]: meta };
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
			const data = await store.get<{ lastCheckAt?: number; ignored?: string[] }>('modelHealth');
			if (data && typeof data === 'object') {
				if (typeof data.lastCheckAt === 'number' && Number.isFinite(data.lastCheckAt)) {
					this.lastCheckAt = data.lastCheckAt;
				}
				if (Array.isArray(data.ignored)) {
					this.ignoredFindings = new Set(data.ignored.filter((key) => typeof key === 'string'));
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
				ignored: [...this.ignoredFindings]
			});
			await store.save();
		} catch (e) {
			console.error(msg.ui_ts_modelsettings_errore_salvataggio_impostazioni_modelhealth_in_settings_json_e934(), e);
		}
	}

	private customRolesLoaded: Promise<void> | null = null;

	/** Legge nomi e icone dei ruoli creati in Studio; una volta per finestra. */
	loadCustomRoles(): Promise<void> {
		this.customRolesLoaded ??= (async () => {
			const store = await this.ensureHealthSettingsStore();
			const saved = await store?.get<Record<string, CustomRoleMeta>>('customRoles');
			if (saved && typeof saved === 'object') this.customRoles = saved;
		})().catch((error) => console.warn('Custom roles:', error));
		return this.customRolesLoaded;
	}

	private async saveCustomRoles(): Promise<void> {
		try {
			const store = await this.ensureHealthSettingsStore();
			await store?.set('customRoles', this.customRoles);
			await store?.save();
		} catch (error) {
			console.error('Failed to save custom roles:', error);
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
			// L'impronta comprende i provider da riautenticare: senza elenco cambierebbe.
			if (this.providers.length === 0) await this.loadProviders();
			await this.syncAuthentication();
			this.lastCheckAt = report.checkedAt || Date.now();

			void this.saveHealthSettings();

			if (!silent) {
				const count = this.blockingFindings.length + this.upgradeFindings.length + this.unverifiedFindings.length;
				this.showToast(count > 0 ? msg.stg_roles_check_found({ count }) : msg.model_health_no_issues());
			}
		} catch (e) {
			if (!silent) {
				console.error('Failed to check model health:', e);
				this.showToast(msg.ui_ts_modelsettings_errore_verifica_modelli_value1_27f1({ value1: String(e) }), 'error');
			} else {
				console.error('Failed to check model health (silent):', e);
			}
		} finally {
			this.isCheckingHealth = false;
		}
	}

	applyFixes(fixes: ModelFixItem[]): Promise<void> {
		if (fixes.length === 0) return Promise.resolve();
		const run = this.applyQueue.then(async () => {
			this.saving = true;
			const before = this.snapshotChoices();
			try {
				await invoke('apply_model_fixes', { fixes });
				// `loadAll` butterebbe una bozza non salvata: si riallinea tenendola.
				if (this.hasUnsavedChanges) await this.realignAfterFreeAction();
				else await this.loadAll();
				this.clearSuggestionsCache();
				await this.checkHealth({ refresh: false, silent: true });
				this.changedSinceRestart = true;
				this.offerUndo(
					fixes.length === 1
						? msg.ui_ts_modelsettings_correzione_modello_applicata_4a31()
						: msg.l10n_state_models_fixes_applied({ count: fixes.length }),
					before
				);
			} catch (e) {
				console.error('Failed to apply model fixes:', e);
				this.showToast(msg.ui_ts_modelsettings_errore_applicazione_correzioni_value1_d4bc({ value1: String(e) }), 'error');
			} finally {
				this.saving = false;
			}
		});
		this.applyQueue = run.catch(() => {});
		return run;
	}

	/** «Ignora»: l'avviso resta nascosto finche' assegnazione e motivo non cambiano. */
	async ignoreFinding(finding: ModelFinding): Promise<void> {
		this.ignoredFindings = new Set([...this.ignoredFindings, findingKey(finding)]);
		await this.saveHealthSettings();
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
		this.changedSinceRestart = false;
		restartOmpTerminals(targetCwd);
		this.showToast(msg.l10n_state_omp_sessions_restarted());
	}

	// Utility di modifica draftConfig
	setRoleModel(role: string, modelSelector: string, thinkingLevel?: string) {
		if (!this.draftConfig || !this.canEditRoles || this.isRoleLocked(role)) return;
		const scope = this.activeRoleScope;
		let val = modelSelector;
		if (thinkingLevel && thinkingLevel !== 'auto') {
			val = `${modelSelector}:${thinkingLevel}`;
		} else if (thinkingLevel === 'auto') {
			val = modelSelector;
		} else {
			// preserva eventuale livello di thinking esistente nell'ambito o ereditato
			const current =
				this.roleValueInScope(role) ||
				configuredRoleAssignment(this.draftConfig, role).selector;
			if (current) {
				const { thinking } = splitModelSelector(current, this.knownSelectors);
				if (thinking) {
					val = `${modelSelector}:${thinking}`;
				}
			}
		}
		if (scope === 'project') {
			this.draftConfig.projectModelRoles = {
				...(this.draftConfig.projectModelRoles ?? {}),
				[role]: val
			};
		} else if (scope === 'global') {
			this.draftConfig.modelRoles = {
				...this.draftConfig.modelRoles,
				[role]: val
			};
		}
	}

	setRoleThinking(role: string, thinkingLevel: string) {
		if (!this.draftConfig || !this.canEditRoles || this.isRoleLocked(role)) return;
		const current = this.roleValueInScope(role);
		if (!current) return;
		const { base } = splitModelSelector(current, this.knownSelectors);
		const val = thinkingLevel === 'auto' ? base : `${base}:${thinkingLevel}`;
		if (this.activeRoleScope === 'project') {
			this.draftConfig.projectModelRoles = {
				...(this.draftConfig.projectModelRoles ?? {}),
				[role]: val
			};
		} else {
			this.draftConfig.modelRoles = {
				...this.draftConfig.modelRoles,
				[role]: val
			};
		}
	}

	removeRole(role: string) {
		if (!this.draftConfig || !this.canEditRoles || this.isRoleLocked(role)) return;
		if (this.activeRoleScope === 'project') {
			// Azzerare il ruolo di progetto lo fa ereditare di nuovo dal globale.
			this.draftConfig.projectModelRoles = {
				...(this.draftConfig.projectModelRoles ?? {}),
				[role]: null
			};
			return;
		}
		const updated = { ...this.draftConfig.modelRoles };
		delete updated[role];
		this.draftConfig.modelRoles = updated;
	}

	addFallback(role: string, modelSelector: string) {
		if (!this.draftConfig || !this.canEditRoles || this.isRoleLocked(role)) return;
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
		if (!this.draftConfig || !this.draftConfig.fallbackChains[role] || this.isRoleLocked(role)) return;
		const list = [...this.draftConfig.fallbackChains[role]];
		list.splice(index, 1);
		this.draftConfig.fallbackChains = {
			...this.draftConfig.fallbackChains,
			[role]: list
		};
	}

	moveFallback(role: string, fromIndex: number, toIndex: number) {
		if (!this.draftConfig || !this.draftConfig.fallbackChains[role] || this.isRoleLocked(role)) return;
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
	resetDraft() {
		this.deletedCustomProviders.clear();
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
