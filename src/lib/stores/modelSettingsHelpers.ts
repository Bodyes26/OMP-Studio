/**
 * Helper e definizioni pure per la gestione dei modelli, provider e autenticazione.
 *
 * Mantiene la logica di merge, filtri di visualizzazione e sanitizzazione isolata
 * da dipendenze runtime SvelteKit / Tauri per consentire test di unità deterministici.
 */
import { m as msg } from '#lib/paraglide/messages.js';


export interface ModelCost {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
}

export interface ModelThinkingInfo {
	mode?: string;
	efforts?: string[];
}

export interface ModelDto {
	id: string;
	name: string;
	provider: string;
	selector: string;
	kind: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	thinking?: ModelThinkingInfo;
	input?: string[];
	cost?: ModelCost;
	isCustom: boolean;
}

/** Da quale versione di omp il limite al livello del padre è fisso e da quale è configurabile. */
export type SubagentEffortCapSupport = 'configurable' | 'fixed' | 'none' | 'unknown';

/**
 * Capacita' di `task.capEffortAtParent` nell'omp installato:
 * - da 19.8.7 in poi il campo esiste (predefinito attivo);
 * - in 19.8.5/19.8.6 il limite e' fisso e non ha un interruttore;
 * - prima di 19.8.5 il limite non esiste;
 * - una versione assente o illeggibile resta sconosciuta, mai un'assunzione.
 */
export function subagentEffortCapSupport(
	version: string | null | undefined
): SubagentEffortCapSupport {
	const match = /(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
	if (!match) return 'unknown';
	const [major, minor, patch] = match.slice(1, 4).map(Number);
	if (major > 19 || (major === 19 && (minor > 8 || (minor === 8 && patch >= 7)))) {
		return 'configurable';
	}
	if (major > 19 || (major === 19 && (minor > 8 || (minor === 8 && patch >= 5)))) {
		return 'fixed';
	}
	return 'none';
}

/** I ruoli specializzati possono mantenere anche le riserve chat supportate da omp. */
export function modelSupportsRole(model: ModelDto, role: string): boolean {
	if (model.kind === 'chat') return true;
	switch (role) {
		case 'web': return model.kind === 'search';
		case 'image': return model.kind === 'image';
		case 'speech': return model.kind === 'tts';
		case 'dictation': return model.kind === 'stt';
		case 'judge': return model.kind === 'judge';
		default: return false;
	}
}

export interface AuthAccount {
	id: number;
	provider: string;
	credentialType: string;
	identityKey?: string;
	email?: string;
	accountId?: string;
	orgId?: string;
	orgName?: string;
	plan?: string;
	disabledCause?: string;
	hasCredential: boolean;
	createdAt?: number;
	updatedAt?: number;
}

export interface ProviderAuthentication {
	status: 'unconfigured' | 'unverified' | 'verified' | 'reauth_required' | 'unavailable';
	checkedAt: number | null;
	detail?: string | null;
}

export interface ProviderSummary {
	id: string;
	name: string;
	source: string; // "builtin" | "plugin" | "custom"
	enabled: boolean;
	configured: boolean;
	authOrigin?: string; // "oauth" | "api_key" | "env" | "custom"
	availableModelCount: number;
	accountCount: number;
	hasOauth: boolean;
	isCustom: boolean;
	authentication: ProviderAuthentication;
}

/**
 * Unisce i modelli rinfrescati di un singolo provider nel catalogo esistente senza
 * troncare i modelli degli altri provider o corrompere i ruoli/cicli configurati.
 */
export function mergeProviderIntoCatalog(
	currentCatalog: ModelDto[],
	providerId: string,
	refreshedModels: ModelDto[]
): ModelDto[] {
	const otherModels = currentCatalog.filter((m) => m.provider !== providerId);
	return [...otherModels, ...refreshedModels];
}

/**
 * Determina se un account di autenticazione e' attivo (non eliminato dall'utente).
 */
export function isAuthAccountActive(account: AuthAccount): boolean {
	return account.disabledCause !== 'deleted by user';
}

/**
 * Suggerimento della variabile d'ambiente standard per i provider API-Key noti.
 */
export function getProviderEnvVarHint(providerId: string): string | null {
	switch (providerId.toLowerCase()) {
		case 'anthropic': return 'ANTHROPIC_API_KEY';
		case 'openai':
		case 'openai-codex': return 'OPENAI_API_KEY';
		case 'google':
		case 'google-antigravity': return 'GEMINI_API_KEY';
		case 'perplexity': return 'PERPLEXITY_API_KEY';
		case 'groq': return 'GROQ_API_KEY';
		case 'cerebras': return 'CEREBRAS_API_KEY';
		case 'mistral': return 'MISTRAL_API_KEY';
		case 'cohere': return 'COHERE_API_KEY';
		case 'deepseek': return 'DEEPSEEK_API_KEY';
		case 'openrouter': return 'OPENROUTER_API_KEY';
		default: return null;
	}
}

/**
 * Sanitizza il valore di maxDynamic accettando numeri e stringhe numeriche legacy,
 * limitando il valore nell'intervallo [1, 3].
 */
export function sanitizeMaxDynamic(value: unknown, fallback: number = 3): number {
	const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
	if (!Number.isFinite(num)) return fallback;
	return Math.min(3, Math.max(1, Math.round(num)));
}

export const THINKING_LEVELS = [
	'auto',
	'off',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max'
] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export interface ThinkingLevelItem {
	id: ThinkingLevel;
	label: string;
	readonly desc: string;
}

export const THINKING_LEVEL_ITEMS: readonly ThinkingLevelItem[] = [
	{ id: 'auto', label: 'Auto', get desc() { return msg.ui_ts_modelsettings_deciso_dal_modello_a27c(); } },
	{ id: 'off', label: 'Off', get desc() { return msg.ui_ts_modelsettings_disabilitato_de7e(); } },
	{ id: 'minimal', label: 'Minimal', get desc() { return msg.l10n_state_thinking_minimal(); } },
	{ id: 'low', label: 'Low', get desc() { return msg.l10n_state_thinking_low(); } },
	{ id: 'medium', label: 'Medium', get desc() { return msg.l10n_state_thinking_medium(); } },
	{ id: 'high', label: 'High', get desc() { return msg.l10n_state_thinking_high(); } },
	{ id: 'xhigh', label: 'Extra High', get desc() { return msg.l10n_state_thinking_xhigh(); } },
	{ id: 'max', label: 'Max', get desc() { return msg.l10n_state_thinking_max(); } }
] as const;
/** Quanto basta di un modello per leggerne gli sforzi: `ModelInfo` di sessione o `ModelDto` di catalogo. */
export interface ThinkingCapableModel {
	reasoning?: boolean;
	thinking?: boolean | string[] | ModelThinkingInfo;
}

/**
 * Livelli di thinking che omp accetta per il modello, in ordine crescente con
 * `off` in testa. Rispecchia `getAvailableThinkingLevels` di omp: senza
 * `reasoning` resta solo `off`, altrimenti valgono gli sforzi dichiarati
 * (`omp models --json` li pubblica come elenco piatto, `get_state` e la cache
 * come `{ mode, efforts }`). `null` se il modello non e' noto o non dichiara
 * sforzi: allora si offre la scala intera e omp riporta il livello al piu' vicino.
 */
export function supportedThinkingLevels(
	model: ThinkingCapableModel | null | undefined
): Exclude<ThinkingLevel, 'auto'>[] | null {
	if (!model) return null;
	if (model.reasoning === false) return ['off'];
	const thinking = model.thinking;
	const efforts = Array.isArray(thinking)
		? thinking
		: thinking && typeof thinking === 'object'
			? thinking.efforts
			: undefined;
	if (!efforts || efforts.length === 0) return null;
	return THINKING_LEVELS.filter(
		(level): level is Exclude<ThinkingLevel, 'auto'> =>
			level === 'off' || (level !== 'auto' && efforts.includes(level))
	);
}

/**
 * Livello che omp usa davvero quando `level` non e' tra quelli offerti: il piu'
 * alto non superiore a quello chiesto, altrimenti il primo sforzo disponibile
 * (stessa regola di omp al cambio di modello). `off` se il modello non ragiona,
 * `null` se non c'e' un corrispondente. `offered` va in ordine crescente.
 */
export function clampThinkingLevel(level: string, offered: readonly string[]): string | null {
	if (offered.includes(level)) return level;
	const rank = (THINKING_LEVELS as readonly string[]).indexOf(level);
	const offRank = THINKING_LEVELS.indexOf('off');
	if (rank <= offRank) return null;
	const efforts = offered.filter((candidate) => (THINKING_LEVELS as readonly string[]).indexOf(candidate) > offRank);
	const below = efforts.filter((candidate) => (THINKING_LEVELS as readonly string[]).indexOf(candidate) <= rank);
	return below.at(-1) ?? efforts[0] ?? (offered.includes('off') ? 'off' : null);
}

/**
 * Separa `provider/model[:livelloThinking]`.
 * `knownSelectors`: insieme opzionale dei selettori esistenti in catalogo (`provider/id`).
 *
 * Regole, nell'ordine:
 * 1. se `selector` intero e' presente in `knownSelectors` -> { base: selector, thinking: null }
 *    (copre `nanogpt/anthropic/claude-opus-4.6:thinking:max`, che e' un id vero)
 * 2. altrimenti, se il segmento dopo l'ULTIMO ':' e' in THINKING_LEVELS -> { base: segmento-precedente, thinking: livello }
 * 3. altrimenti -> { base: selector, thinking: null } (copre `kilo/arcee-ai/trinity-large-preview:free`)
 */
export function splitModelSelector(
	selector: string,
	knownSelectors?: ReadonlySet<string>
): { base: string; thinking: string | null } {
	if (knownSelectors && knownSelectors.has(selector)) {
		return { base: selector, thinking: null };
	}

	const lastColon = selector.lastIndexOf(':');
	if (lastColon !== -1) {
		const candidateThinking = selector.slice(lastColon + 1);
		if ((THINKING_LEVELS as readonly string[]).includes(candidateThinking)) {
			return {
				base: selector.slice(0, lastColon),
				thinking: candidateThinking
			};
		}
	}

	return { base: selector, thinking: null };
}

/**
 * Risolve il `ModelDto` di catalogo a partire da un selettore di ruolo/fallback.
 *
 * Utilizza `splitModelSelector` con l'insieme dei selettori noti per separare l'eventuale
 * suffisso thinking senza troncare i selettori il cui ID contiene due punti.
 * Prova in ordine: match esatto sul selettore intero, poi sul selettore base, poi sull'ID.
 */
export function resolveCatalogModel(
	catalog: ModelDto[],
	rawSelector: string
): ModelDto | undefined {
	if (!rawSelector) return undefined;
	const knownSelectors = new Set(catalog.map((m) => m.selector));
	const { base } = splitModelSelector(rawSelector, knownSelectors);
	return (
		catalog.find((m) => m.selector === rawSelector) ??
		catalog.find((m) => m.selector === base) ??
		catalog.find((m) => m.id === base)
	);
}

/**
 * Selettore di ruolo (`provider/id[:thinking]`) scomposto per `set_model`: il provider
 * e' il primo segmento, l'id tutto il resto (`nanogpt/anthropic/claude` resta intero).
 */
export function parseRoleSelector(
	selector: string,
	knownSelectors?: ReadonlySet<string>
): { provider: string; modelId: string; thinking: string | null } {
	const { base, thinking } = splitModelSelector(selector, knownSelectors);
	const slash = base.indexOf('/');
	return {
		provider: slash >= 0 ? base.slice(0, slash) : '',
		modelId: slash >= 0 ? base.slice(slash + 1) : base,
		thinking
	};
}

function roleUsesModel(
	selector: string,
	model: { provider?: string; id?: string },
	knownSelectors?: ReadonlySet<string>
): boolean {
	const { base } = splitModelSelector(selector, knownSelectors);
	return !!model.id && (base === model.id || base === `${model.provider}/${model.id}`);
}

/**
 * Ruolo attivo di una sessione. omp non espone il ruolo via RPC, quindi Studio lo
 * deduce dal modello. Piu' ruoli possono puntare allo stesso modello (default e plan
 * su Opus con thinking diversi, smol/task/commit sullo stesso Flash): dedurlo solo
 * dal modello mostrava sempre il primo, e il cambio di ruolo sembrava non avvenire.
 * Ordine: il ruolo scelto per ultimo finche' il suo modello e' quello attivo, poi il
 * primo con stesso modello e stesso thinking, poi il primo con lo stesso modello.
 */
export function resolveActiveRole(
	rolesMap: Readonly<Record<string, string>>,
	model: { provider?: string; id?: string } | null | undefined,
	thinkingLevel: string | null | undefined,
	lastPicked: string | null | undefined,
	knownSelectors?: ReadonlySet<string>
): string | null {
	if (!model?.id) return null;
	if (lastPicked && rolesMap[lastPicked] && roleUsesModel(rolesMap[lastPicked], model, knownSelectors)) {
		return lastPicked;
	}
	const sameModel = Object.keys(rolesMap).filter((role) => roleUsesModel(rolesMap[role], model, knownSelectors));
	return (
		sameModel.find((role) => splitModelSelector(rolesMap[role], knownSelectors).thinking === thinkingLevel) ??
		sameModel[0] ??
		null
	);
}

/** Ruolo successivo nel ciclo rapido, saltando i ruoli senza modello assegnato. */
export function nextCycleRole(
	cycleOrder: readonly string[],
	rolesMap: Readonly<Record<string, string>>,
	currentRole: string | null
): string | null {
	const order = cycleOrder.length > 0 ? cycleOrder : Object.keys(rolesMap);
	const configured = order.filter((role) => Boolean(rolesMap[role]));
	if (configured.length === 0) return null;
	const index = currentRole ? configured.indexOf(currentRole) : -1;
	return configured[(index + 1) % configured.length];
}

export interface RoleDefinition {
	id: string;
	label: string;
	abbr: string;
	desc: string;
}

export const STANDARD_ROLE_METAS: readonly RoleDefinition[] = [
	{ id: 'default', label: 'Default / Chat', abbr: 'CH', get desc() { return msg.ui_ts_modelsettings_modello_principale_per_conversazione_e_attivita_generali_5d00(); } },
	{ id: 'plan', label: 'Architectural Plan', abbr: 'PL', get desc() { return msg.ui_ts_modelsettings_modello_per_pianificazione_e_analisi_architetturale_b3e1(); } },
	{ id: 'smol', label: 'Smol (Fast)', abbr: 'SM', get desc() { return msg.ui_ts_modelsettings_modello_ultra_rapido_per_compiti_leggeri_esplorazione_24a7(); } },
	{ id: 'slow', label: 'Slow (Reasoning)', abbr: 'SL', get desc() { return msg.ui_ts_modelsettings_modello_per_ragionamenti_complessi_e_deduzioni_approfondite_6f2d(); } },
	{ id: 'vision', label: 'Vision / Images', abbr: 'VI', get desc() { return msg.ui_ts_modelsettings_modello_multimodale_per_ispezione_e_comprensione_immagini_a594(); } },
	{ id: 'task', label: 'Task Subagents', abbr: 'TS', get desc() { return msg.ui_ts_modelsettings_modello_delegato_per_subagenti_ed_esecuzioni_parallele_427f(); } },
	{ id: 'commit', label: 'Git Commit', abbr: 'CM', get desc() { return msg.ui_ts_modelsettings_modello_per_generazione_messaggi_di_commit_e_44fc(); } },
	{ id: 'advisor', label: 'Advisor (Reviewer)', abbr: 'AD', get desc() { return msg.ui_ts_modelsettings_modello_di_revisione_e_controllo_passivo_di_f294(); } }
];

export type FallbackOnMode = 'any' | 'usage-limit' | 'except-usage-limit';

export const FALLBACK_ON_MODES: readonly FallbackOnMode[] = [
	'any',
	'usage-limit',
	'except-usage-limit'
] as const;

export const BUILTIN_CONTEXT_FILES: readonly string[] = [
	'agents.md',
	'claude.md',
	'gemini.md',
	'copilot-instructions.md'
] as const;

export type ExtraContextFileValidationError = 'empty' | 'builtin' | 'path' | 'duplicate';

export type ExtraContextFileValidationResult =
	| { ok: true; name: string }
	| { ok: false; reason: ExtraContextFileValidationError; value: string };

/**
 * Valida un nome di file per `contextFiles.extra` replicando i vincoli di omp
 * (`custom-context-files.ts`): solo nomi di file semplici non vuoti, mai percorsi
 * o file di contesto predefiniti (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `copilot-instructions.md`).
 */
export function validateExtraContextFileName(
	raw: string,
	existing: readonly string[] = []
): ExtraContextFileValidationResult {
	const trimmed = raw.trim();
	if (!trimmed) {
		return { ok: false, reason: 'empty', value: '' };
	}
	if (BUILTIN_CONTEXT_FILES.includes(trimmed.toLowerCase())) {
		return { ok: false, reason: 'builtin', value: trimmed };
	}
	if (
		trimmed === '.' ||
		trimmed === '..' ||
		trimmed.includes('/') ||
		trimmed.includes('\\') ||
		trimmed.includes('\0')
	) {
		return { ok: false, reason: 'path', value: trimmed };
	}
	if (existing.some((entry) => entry.trim() === trimmed)) {
		return { ok: false, reason: 'duplicate', value: trimmed };
	}
	return { ok: true, name: trimmed };
}

export type ModelRoleStorage = 'global' | 'project' | 'session';

export interface ModelPresetDto {
	/** `null` azzera il ruolo anche dove i ruoli configurati lo assegnano. */
	modelRoles: Record<string, string | null>;
	defaultThinkingLevel?: string;
}

export interface ModelConfigDto {
	/** Ruoli salvati in `config.yml` globale (non quelli effettivi della chat). */
	modelRoles: Record<string, string>;
	cycleOrder: string[];
	disabledProviders: string[];
	fallbackChains: Record<string, string[]>;
	fallbackOn?: FallbackOnMode;
	extraContextFiles?: string[];
	defaultThinkingLevel?: string;
	cacheWarming?: string;
	/** Preset di avvio configurato (`modelPreset` globale). */
	modelPreset?: string;
	/** Preset di avvio che esiste davvero dopo progetto/globale. */
	effectiveModelPreset?: string;
	modelPresets?: Record<string, ModelPresetDto>;
	projectModelPresets?: Record<string, ModelPresetDto>;
	modelRoleStorage?: ModelRoleStorage;
	projectModelRoles?: Record<string, string | null>;
	effectiveModelRoles?: Record<string, string>;
	roleOrigins?: Record<string, 'project' | 'global'>;
	projectPath?: string;
	projectConfigPath?: string;
	projectConfigError?: string;
}

export function normalizeModelRoleStorage(value: unknown): ModelRoleStorage {
	return value === 'project' || value === 'session' ? value : 'global';
}

export function modelRoleStorageOf(config: Pick<ModelConfigDto, 'modelRoleStorage'> | null | undefined): ModelRoleStorage {
	return normalizeModelRoleStorage(config?.modelRoleStorage);
}

export type ModelRoleOrigin = 'preset' | 'project' | 'global' | 'none';

export interface ModelRoleAssignment {
	selector: string;
	origin: ModelRoleOrigin;
	presetName?: string;
	/** Il valore viene da uno strato inferiore, non dal preset di avvio. */
	inherited: boolean;
	/** Il preset di avvio azzera esplicitamente il ruolo. */
	clearedByPreset?: boolean;
}

/** Preset effettivo per nome: una voce di progetto vince intera su quella globale. */
export function findEffectiveModelPreset(
	config: Pick<ModelConfigDto, 'modelPresets' | 'projectModelPresets'> | null | undefined,
	name: string
): { name: string; preset: ModelPresetDto; origin: 'project' | 'global' } | null {
	if (!config || !name) return null;
	const project = config.projectModelPresets?.[name];
	if (project) return { name, preset: project, origin: 'project' };
	const global = config.modelPresets?.[name];
	if (global) return { name, preset: global, origin: 'global' };
	return null;
}

/** Preset di avvio in vigore: `modelPreset` solo finché quel preset esiste. */
export function startupModelPreset(
	config: Pick<ModelConfigDto, 'modelPreset' | 'modelPresets' | 'projectModelPresets'> | null | undefined
): { name: string; preset: ModelPresetDto; origin: 'project' | 'global' } | null {
	const name = config?.modelPreset?.trim();
	if (!name) return null;
	return findEffectiveModelPreset(config, name);
}

/** Ruolo dallo strato configurato (progetto sopra globale), senza preset di sessione. */
export function configuredRoleAssignment(
	config: Pick<ModelConfigDto, 'modelRoles' | 'projectModelRoles'> | null | undefined,
	role: string
): ModelRoleAssignment {
	const projectValue = config?.projectModelRoles?.[role];
	if (typeof projectValue === 'string') {
		return { selector: projectValue, origin: 'project', inherited: false };
	}
	const globalValue = config?.modelRoles?.[role];
	if (typeof globalValue === 'string') {
		return { selector: globalValue, origin: 'global', inherited: false };
	}
	return { selector: '', origin: 'none', inherited: false };
}

/**
 * Ruolo che una nuova chat riceverebbe dai soli dati salvati: il preset di
 * avvio, quando c'e' e decide il ruolo, altrimenti progetto/globale. Non e'
 * lo stato della chat aperta, cui omp puo' applicare un preset di sessione.
 */
export function startupRoleAssignment(
	config: Pick<ModelConfigDto, 'modelPreset' | 'modelPresets' | 'projectModelPresets' | 'modelRoles' | 'projectModelRoles'> | null | undefined,
	role: string
): ModelRoleAssignment {
	const startup = startupModelPreset(config);
	if (startup && Object.hasOwn(startup.preset.modelRoles, role)) {
		const value = startup.preset.modelRoles[role];
		if (value === null) {
			return {
				selector: '',
				origin: 'preset',
				presetName: startup.name,
				inherited: false,
				clearedByPreset: true
			};
		}
		if (typeof value === 'string') {
			return {
				selector: value,
				origin: 'preset',
				presetName: startup.name,
				inherited: false
			};
		}
	}
	const configured = configuredRoleAssignment(config, role);
	return startup ? { ...configured, inherited: true } : configured;
}

export type QuotaSemanticStatus = 'ok' | 'warn' | 'critical' | 'exhausted' | 'unconfigured' | 'offline';
