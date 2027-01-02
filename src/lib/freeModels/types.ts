/**
 * Tipi del ruolo `free` gestito da Studio (docs/requisiti/modelli-gratuiti.md).
 * Specchio dei DTO di `src-tauri/src/free_models/`: i nomi dei campi sono quelli
 * serializzati da serde in camelCase.
 */

export interface Localized {
	it: string;
	en: string;
}

export type ProviderCatalogStatus = 'active' | 'advanced' | 'excluded' | 'dead';
export type Stability = 'permanent' | 'rotating' | 'quota' | 'trial';

export interface CustomTemplate {
	id: string;
	baseUrl: string;
	api: string;
	auth: 'none' | 'apiKey';
}

export interface OmpBinding {
	builtinId?: string;
	custom?: CustomTemplate;
}

export interface PrivacyInfo {
	text: Localized;
	settingUrl?: string;
	settingLabel?: Localized;
	trainsOnPrompts?: boolean;
}

export type Discovery =
	| { kind: 'openRouter' | 'kilo' | 'requesty' | 'orcaRouter' | 'nous' | 'anonymousList'; url: string }
	| { kind: 'ompSuffix' }
	| { kind: 'ompAllowlist'; ids: string[]; requiresFreeAccount: boolean }
	| { kind: 'freeOnlyHost'; host: string }
	| { kind: 'none' }
	| { kind: 'unknown' };

export interface CatalogProvider {
	id: string;
	label: string;
	status: ProviderCatalogStatus;
	/** Posizione fra i consigliati nel setup; assente = non consigliato. */
	recommended?: number;
	stability: Stability;
	/** Per `trial`: la stessa chiave fattura dopo la prova; assente = si'. */
	billsAfterTrial?: boolean;
	omp: OmpBinding;
	requirement: Localized;
	details: Localized;
	limits: Localized;
	privacy: PrivacyInfo;
	region: Localized;
	signupUrl?: string;
	keysUrl?: string;
	discovery: Discovery;
	excludedReason?: Localized;
	sources: { url: string; checkedAt: string }[];
}

export type ProbeOutcome =
	| { kind: 'ok' }
	| { kind: 'toolsBroken' }
	| { kind: 'privacySetting'; url: string | null }
	| { kind: 'appOnly' }
	| { kind: 'regionBlocked' }
	| { kind: 'dailyQuota' }
	| { kind: 'rateLimited' }
	| { kind: 'promptTooLarge' }
	| { kind: 'gone' }
	| { kind: 'notInCatalog' }
	| { kind: 'paid' }
	| { kind: 'unconfigured' }
	| { kind: 'providerDisabled' }
	| { kind: 'transient' }
	| { kind: 'timedOut' }
	| { kind: 'unknown' };

export type Exclusion =
	| { kind: 'noTools' }
	| { kind: 'notText' }
	| { kind: 'contextTooSmall'; context: number }
	| { kind: 'contextUnknown' }
	| { kind: 'expired'; on: string };

export type RowStatus =
	| { kind: 'active'; position: number }
	| { kind: 'degraded'; position: number; outcome: ProbeOutcome | null }
	| { kind: 'quota'; position: number; until: number | null }
	| { kind: 'reserve' }
	| { kind: 'untested' }
	| { kind: 'ineligible'; exclusion: Exclusion }
	| { kind: 'failed'; outcome: ProbeOutcome; retryAfter: number | null }
	| { kind: 'removed'; since: number }
	| { kind: 'userExcluded' }
	| { kind: 'providerExcluded' }
	| { kind: 'providerDisabled' }
	| { kind: 'preempted'; key: string }
	| { kind: 'denied'; reason: string }
	| { kind: 'needsFreeAccount' }
	| { kind: 'trialBills' };

export type FreeBasis = 'suffix' | 'declaredZeroPrice' | 'providerFlag' | 'freeOnlyProvider';

export interface ProbeRecord {
	outcome: ProbeOutcome;
	detail: string;
	at: number;
	nextAfter: number | null;
	latencyMs: number | null;
}

export interface RuntimeHealth {
	failures: number[];
	lastOutcome: ProbeOutcome | null;
	lastError: string | null;
}

export interface FreeModelRow {
	selector: string;
	provider: string;
	modelId: string;
	name: string;
	source: string;
	basis: FreeBasis;
	contextWindow: number | null;
	tools: boolean | null;
	textIo: boolean;
	expiresAt: string | null;
	trainsOnPrompts: boolean | null;
	needsFreeAccount: boolean;
	firstSeenAt: number;
	missingSince: number | null;
	exclusion: Exclusion | null;
	probe: ProbeRecord | null;
	runtime: RuntimeHealth;
	status: RowStatus;
	/** Id della voce di catalogo del provider. */
	catalogProvider: string | null;
}

export interface FreeModelsSettings {
	enabled: boolean;
	/** Ordine scelto a mano di pool e riserve; vuoto = ordine di Studio. */
	order: string[];
	excludedModels: string[];
	/** Provider (id di omp) di cui non si usano i modelli gratuiti. */
	excludedProviders: string[];
	excludedProjects: string[];
	subagentOverrides: string[];
	freeAgent: boolean;
	background: boolean;
	confirmedFreeAccounts: string[];
}

export interface ConflictItem {
	key: string;
	expected: string | null;
	found: string | null;
}

export interface ConfigInfo {
	fallbackOn: string;
	perCallModel: string;
	tiny: string[];
	tinyInPool: boolean;
	disabledProviders: string[];
}

export interface AgentInfo {
	name: string;
	bundled: boolean;
}

export type Connection = 'builtin' | 'custom' | 'anonymous' | 'notConnected';

export interface ProviderView extends CatalogProvider {
	connection: Connection;
	/** Id omp con cui il provider e' collegato (integrato o personalizzato). */
	connectedOmpId: string | null;
	/** L'id integrato e' in `disabledProviders` (FREE-006). */
	disabled: boolean;
	modelsFound: number;
	modelsInPool: number;
	/** Pagina dell'impostazione di privacy da attivare, da un esito di prova (FREE-022). */
	privacyUrl: string | null;
	/** Esito che vale per tutto il provider (credenziali, quota, solo app). */
	problem: ProbeOutcome | null;
}

export interface SourceReport {
	source: string;
	count: number;
	error: string | null;
}

export interface FreeModelsView {
	settings: FreeModelsSettings;
	managed: boolean;
	refreshing: boolean;
	refreshedAt: number | null;
	sources: SourceReport[];
	catalogError: string | null;
	catalogGeneratedAt: string;
	models: FreeModelRow[];
	pool: string[];
	/** Idonei oltre i primi 10, in ordine. */
	reserve: string[];
	conflict: ConflictItem[] | null;
	config: ConfigInfo | null;
	configError: string | null;
	agents: AgentInfo[];
	providers: ProviderView[];
}

export interface PoolChange {
	selector: string;
	name: string;
	status: RowStatus | null;
}

export interface FreeModelsChanged {
	view: FreeModelsView;
	added: PoolChange[];
	removed: PoolChange[];
}

export const FREE_MODELS_CHANGED_EVENT = 'free-models://changed';
export const FREE_ROLE = 'free';
export const FREE_AUTO_ROLE = 'free-auto';
