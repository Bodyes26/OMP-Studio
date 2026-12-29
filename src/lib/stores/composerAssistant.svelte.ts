/**
 * Impostazioni persistenti e consumi dell'assistente del composer.
 *
 * Tiene separati i valori globali, le eccezioni per progetto e le statistiche
 * delle chiamate di classificazione e riscrittura. Le statistiche sono
 * registrate solo con i token reali comunicati dal provider e non entrano nei
 * totali dell'agente principale (CMP-057), cosi' non vengono contati due volte.
 */
import { loadSharedSettings } from './sharedSettings';
import { localIntelligence } from './localIntelligence.svelte.ts';
import type { Store } from '@tauri-apps/plugin-store';

export type AssistantRewriteMode = 'off' | 'manual' | 'complex' | 'always';
export type AssistantLevel = 'A' | 'B' | 'C';
export type AssistantModelMode = 'shared' | 'advanced';
export type AssistantKind = 'classify' | 'rewrite';

export interface TaskPreparationConfig {
	mode: 'off' | 'manual' | 'auto';
	level: AssistantLevel;
	model: string;
	files: boolean;
	history: boolean;
	timeoutSeconds: number;
	maxContextChars: number;
}

export const TASK_PREPARATION_LIMITS = { timeoutSeconds: 300, maxContextChars: 40000 } as const;

const DEFAULT_TASK_PREPARATION: TaskPreparationConfig = {
	mode: 'off',
	level: 'B',
	model: '',
	files: false,
	history: false,
	timeoutSeconds: 60,
	maxContextChars: 20000
};

export interface AssistantGlobalConfig {
	classify: boolean;
	rewrite: AssistantRewriteMode;
	level: AssistantLevel;
	mode: AssistantModelMode;
	sharedModel: string;
	sharedFallback: string;
	classifierModel: string;
	classifierFallback: string;
	rewriterModel: string;
	rewriterFallback: string;
	preparation: TaskPreparationConfig;
}

export interface AssistantProjectOverride {
	classify?: boolean;
	rewrite?: AssistantRewriteMode;
	level?: AssistantLevel;
	preparation?: Partial<TaskPreparationConfig>;
}

export interface AssistantEffectiveSettings {
	classify: boolean;
	rewrite: AssistantRewriteMode;
	level: AssistantLevel;
	classifier: string;
	rewriter: string;
	classifierFallback: string;
	rewriterFallback: string;
	preparation: TaskPreparationConfig;
}

export interface AssistantUsageBucket {
	requests: number;
	inputTokens: number;
	outputTokens: number;
	lastAt: number | null;
}

export interface AssistantModelUsage extends AssistantUsageBucket {
	kind: AssistantKind;
	model: string;
}

export interface AssistantStats {
	classify: AssistantUsageBucket;
	rewrite: AssistantUsageBucket;
	/** Chiave `${kind}\0${model}`: una riga per tipo e modello effettivo. */
	models: Record<string, AssistantModelUsage>;
}

export interface AssistantPersistedState {
	version: 1;
	config: AssistantGlobalConfig;
	projects: Record<string, AssistantProjectOverride>;
	stats: AssistantStats;
	promptedProjects: Record<string, true>;
	warningAcknowledged: boolean;
}

export const REWRITE_MODES: readonly AssistantRewriteMode[] = ['off', 'manual', 'complex', 'always'];
export const ASSISTANT_LEVELS: readonly AssistantLevel[] = ['A', 'B', 'C'];

export const DEFAULT_ASSISTANT_CONFIG: AssistantGlobalConfig = {
	// La classificazione e' facoltativa (CMP-008): nessuna chiamata remota
	// finche' l'utente non sceglie un modello e non la attiva.
	classify: false,
	// La riscrittura parte su richiesta e al livello B (CMP-051).
	rewrite: 'manual',
	level: 'B',
	mode: 'shared',
	sharedModel: '',
	sharedFallback: '',
	classifierModel: '',
	classifierFallback: '',
	rewriterModel: '',
	rewriterFallback: '',
	preparation: DEFAULT_TASK_PREPARATION
};

const STORE_KEY = 'composerAssistant';
function emptyBucket(): AssistantUsageBucket {
	return { requests: 0, inputTokens: 0, outputTokens: 0, lastAt: null };
}

export function emptyAssistantStats(): AssistantStats {
	return {
		classify: emptyBucket(),
		rewrite: emptyBucket(),
		models: {}
	};
}

function cleanText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function cleanBool(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function cleanCount(value: unknown): number {
	const num = typeof value === 'number' ? value : Number(value);
	if (!Number.isFinite(num) || num < 0) return 0;
	return Math.round(num);
}

function cleanBucket(value: unknown): AssistantUsageBucket {
	const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const lastAt = typeof record.lastAt === 'number' && Number.isFinite(record.lastAt) ? record.lastAt : null;
	return {
		requests: cleanCount(record.requests),
		inputTokens: cleanCount(record.inputTokens ?? record.input),
		outputTokens: cleanCount(record.outputTokens ?? record.output),
		lastAt
	};
}

function cleanPreparation(value: unknown): Partial<TaskPreparationConfig> {
	const fields: Partial<TaskPreparationConfig> = {};
	if (!value || typeof value !== 'object') return fields;
	const record = value as Record<string, unknown>;
	if (record.mode === 'off' || record.mode === 'manual' || record.mode === 'auto') fields.mode = record.mode;
	if (record.level === 'A' || record.level === 'B' || record.level === 'C') fields.level = record.level;
	if (typeof record.model === 'string') fields.model = cleanText(record.model);
	if (typeof record.files === 'boolean') fields.files = record.files;
	if (typeof record.history === 'boolean') fields.history = record.history;
	for (const key of ['timeoutSeconds', 'maxContextChars'] as const) {
		const n = record[key];
		if (typeof n === 'number' && Number.isFinite(n)) {
			fields[key] = Math.min(TASK_PREPARATION_LIMITS[key], Math.max(key === 'timeoutSeconds' ? 1 : 0, Math.round(n)));
		}
	}
	return fields;
}

export function sanitizeAssistantConfig(value: unknown): AssistantGlobalConfig {
	const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const rewrite = REWRITE_MODES.includes(record.rewrite as AssistantRewriteMode)
		? (record.rewrite as AssistantRewriteMode)
		: DEFAULT_ASSISTANT_CONFIG.rewrite;
	const level = ASSISTANT_LEVELS.includes(record.level as AssistantLevel)
		? (record.level as AssistantLevel)
		: DEFAULT_ASSISTANT_CONFIG.level;
	const mode: AssistantModelMode = record.mode === 'advanced' ? 'advanced' : 'shared';
	return {
		classify: cleanBool(record.classify, DEFAULT_ASSISTANT_CONFIG.classify),
		rewrite,
		level,
		mode,
		sharedModel: cleanText(record.sharedModel),
		sharedFallback: cleanText(record.sharedFallback),
		classifierModel: cleanText(record.classifierModel),
		classifierFallback: cleanText(record.classifierFallback),
		rewriterModel: cleanText(record.rewriterModel),
		rewriterFallback: cleanText(record.rewriterFallback),
		preparation: { ...DEFAULT_TASK_PREPARATION, ...cleanPreparation(record.preparation) }
	};
}

export function parseAssistantState(value: unknown): AssistantPersistedState {
	const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const config = sanitizeAssistantConfig(record.config);

	const projects: Record<string, AssistantProjectOverride> = {};
	const rawProjects = record.projects && typeof record.projects === 'object' ? record.projects : {};
	for (const [projectId, raw] of Object.entries(rawProjects as Record<string, unknown>)) {
		if (!projectId || !raw || typeof raw !== 'object') continue;
		const item = raw as Record<string, unknown>;
		const override: AssistantProjectOverride = {};
		if (typeof item.classify === 'boolean') override.classify = item.classify;
		if (REWRITE_MODES.includes(item.rewrite as AssistantRewriteMode)) {
			override.rewrite = item.rewrite as AssistantRewriteMode;
		}
		if (ASSISTANT_LEVELS.includes(item.level as AssistantLevel)) {
			override.level = item.level as AssistantLevel;
		}
		const preparation = cleanPreparation(item.preparation);
		if (Object.keys(preparation).length > 0) override.preparation = preparation;
		if (Object.keys(override).length > 0) projects[projectId] = override;
	}

	const rawStats = (record.stats && typeof record.stats === 'object' ? record.stats : {}) as Record<string, unknown>;
	const stats: AssistantStats = {
		classify: cleanBucket(rawStats.classify),
		rewrite: cleanBucket(rawStats.rewrite),
		models: {}
	};
	const rawModels = rawStats.models && typeof rawStats.models === 'object' ? rawStats.models : {};
	for (const [key, raw] of Object.entries(rawModels as Record<string, unknown>)) {
		if (!raw || typeof raw !== 'object') continue;
		const item = raw as Record<string, unknown>;
		const kind: AssistantKind = item.kind === 'rewrite' ? 'rewrite' : 'classify';
		const model = cleanText(item.model);
		const bucket = cleanBucket(item);
		if (!model || bucket.requests === 0) continue;
		stats.models[key] = { ...bucket, kind, model };
	}

	const promptedProjects: Record<string, true> = {};
	const rawPrompted = record.promptedProjects && typeof record.promptedProjects === 'object'
		? record.promptedProjects
		: {};
	for (const [projectId, seen] of Object.entries(rawPrompted as Record<string, unknown>)) {
		if (projectId && seen) promptedProjects[projectId] = true;
	}

	return {
		version: 1,
		config,
		projects,
		stats,
		promptedProjects,
		warningAcknowledged: cleanBool(record.warningAcknowledged, false)
	};
}

/**
 * Unisce globale ed eccezione di progetto (precedenza progetto, eredita
 * dinamica per i campi non sovrascritti). Senza un modello utilizzabile la
 * funzione resta spenta: un classificatore assente non deve mai ricevere
 * richieste di riscrittura ne' far partire chiamate remote (CMP-008/056).
 */
export function resolveEffectiveAssistant(
	config: AssistantGlobalConfig,
	override?: AssistantProjectOverride,
	local = false
): AssistantEffectiveSettings {
	const advanced = config.mode === 'advanced';
	const classifier = advanced ? config.classifierModel : config.sharedModel;
	const rewriter = advanced ? config.rewriterModel : config.sharedModel;
	const classifierFallback = advanced ? config.classifierFallback : config.sharedFallback;
	const rewriterFallback = advanced ? config.rewriterFallback : config.sharedFallback;
	const rawClassify = override?.classify ?? config.classify;
	const rawRewrite = override?.rewrite ?? config.rewrite;
	const level = override?.level ?? config.level;
	return {
		classify: rawClassify && (local || classifier !== ''),
		rewrite: local || rewriter !== '' ? rawRewrite : 'off',
		level,
		classifier: classifier || '',
		rewriter: rewriter || '',
		classifierFallback: classifierFallback || '',
		rewriterFallback: rewriterFallback || '',
		preparation: { ...config.preparation, ...override?.preparation }
	};
}

export function assistantFeatureActive(effective: AssistantEffectiveSettings): boolean {
	return effective.classify || effective.rewrite !== 'off';
}

export function recordAssistantUsage(
	stats: AssistantStats,
	kind: AssistantKind,
	model: string,
	input: number,
	output: number,
	at: number = Date.now()
): AssistantStats {
	const cleanModel = model.trim() || 'unknown';
	const inputTokens = cleanCount(input);
	const outputTokens = cleanCount(output);
	const nextKind = { ...stats[kind] };
	nextKind.requests += 1;
	nextKind.inputTokens += inputTokens;
	nextKind.outputTokens += outputTokens;
	nextKind.lastAt = at;

	const key = `${kind}\0${cleanModel}`;
	const existing = stats.models[key];
	const nextModel: AssistantModelUsage = {
		kind,
		model: cleanModel,
		requests: (existing?.requests ?? 0) + 1,
		inputTokens: (existing?.inputTokens ?? 0) + inputTokens,
		outputTokens: (existing?.outputTokens ?? 0) + outputTokens,
		lastAt: at
	};
	return {
		classify: kind === 'classify' ? nextKind : { ...stats.classify },
		rewrite: kind === 'rewrite' ? nextKind : { ...stats.rewrite },
		models: { ...stats.models, [key]: nextModel }
	};
}

export function assistantStatsTotal(stats: AssistantStats): AssistantUsageBucket {
	const lastA = stats.classify.lastAt;
	const lastB = stats.rewrite.lastAt;
	const lastAt = lastA === null ? lastB : lastB === null ? lastA : Math.max(lastA, lastB);
	return {
		requests: stats.classify.requests + stats.rewrite.requests,
		inputTokens: stats.classify.inputTokens + stats.rewrite.inputTokens,
		outputTokens: stats.classify.outputTokens + stats.rewrite.outputTokens,
		lastAt
	};
}

class ComposerAssistantStore {
	config = $state<AssistantGlobalConfig>({ ...DEFAULT_ASSISTANT_CONFIG });
	projects = $state<Record<string, AssistantProjectOverride>>({});
	stats = $state<AssistantStats>(emptyAssistantStats());
	promptedProjects = $state<Record<string, true>>({});
	warningAcknowledged = $state(false);
	ready = $state(false);

	private store: Store | null = null;
	private initPromise: Promise<void> | null = null;
	private touched = false;
	private saving: Promise<void> | null = null;
	private saveQueued = false;

	constructor() {
		// Altri moduli (helper, composer) possono usare lo store senza montare
		// impostazioni: carichiamo subito, una volta sola.
		void this.init();
	}

	init(): Promise<void> {
		if (!this.initPromise) this.initPromise = this.load();
		return this.initPromise;
	}

	private async load(): Promise<void> {
		try {
			const store = await loadSharedSettings();
			this.store = store;
			const raw = await store.get<unknown>(STORE_KEY);
			const parsed = parseAssistantState(raw);
			// Se nel frattempo l'utente ha gia' cambiato qualcosa, la memoria
			// vince sul disco vecchio; altrimenti si applica lo stato salvato.
			if (!this.touched) {
				this.config = parsed.config;
				this.projects = parsed.projects;
				this.stats = parsed.stats;
				this.promptedProjects = parsed.promptedProjects;
				this.warningAcknowledged = parsed.warningAcknowledged;
			}
		} catch {
			// Store assente o illeggibile: valgono i default senza bloccare l'avvio.
			this.store = null;
		}
		this.ready = true;
	}

	/** Valori effettivi per un progetto: override locali sopra il globale. */
	forProject(projectId: string): AssistantEffectiveSettings {
		return resolveEffectiveAssistant(this.config, this.projects[projectId], localIntelligence.mode !== 'omp');
	}

	/**
	 * Registra una richiesta dell'assistente con i token reali del provider.
	 * Chiamare una sola volta per richiesta riuscita: le statistiche non
	 * duplicano il conteggio dell'agente principale.
	 */
	record(kind: AssistantKind, model: string, input: number, output: number): void {
		this.touched = true;
		this.stats = recordAssistantUsage(this.stats, kind, model, input, output);
		this.queueSave();
	}

	patchGlobal(patch: Partial<AssistantGlobalConfig>): void {
		this.touched = true;
		this.config = sanitizeAssistantConfig({ ...this.config, ...patch });
		this.queueSave();
	}

	patchPreparation(patch: Partial<TaskPreparationConfig>, projectId?: string): void {
		const preparation = cleanPreparation(patch);
		if (projectId !== undefined) {
			this.setProjectOverride(projectId, {
				preparation: { ...this.projects[projectId]?.preparation, ...preparation }
			});
		} else {
			this.patchGlobal({ preparation: { ...this.config.preparation, ...preparation } });
		}
	}

	setProjectOverride(projectId: string, patch: Partial<AssistantProjectOverride>): void {
		if (!projectId) return;
		this.touched = true;
		const next: AssistantProjectOverride = { ...(this.projects[projectId] ?? {}) };
		if ('classify' in patch) {
			if (patch.classify === undefined) delete next.classify;
			else next.classify = patch.classify;
		}
		if ('rewrite' in patch) {
			if (patch.rewrite === undefined) delete next.rewrite;
			else next.rewrite = patch.rewrite;
		}
		if ('level' in patch) {
			if (patch.level === undefined) delete next.level;
			else next.level = patch.level;
		}
		if ('preparation' in patch) {
			const preparation = cleanPreparation(patch.preparation);
			if (Object.keys(preparation).length === 0) delete next.preparation;
			else next.preparation = preparation;
		}
		const projects = { ...this.projects };
		if (Object.keys(next).length === 0) delete projects[projectId];
		else projects[projectId] = next;
		this.projects = projects;
		this.queueSave();
	}

	clearProjectOverride(projectId: string): void {
		if (!this.projects[projectId]) return;
		const projects = { ...this.projects };
		delete projects[projectId];
		this.projects = projects;
		this.touched = true;
		this.queueSave();
	}

	/**
	 * Fissa le preferenze, non la disponibilita' dei modelli: un modello
	 * ancora da scegliere non deve trasformare una preferenza in "off".
	 */
	customizeProject(projectId: string): void {
		const local = this.projects[projectId];
		this.setProjectOverride(projectId, {
			classify: local?.classify ?? this.config.classify,
			rewrite: local?.rewrite ?? this.config.rewrite,
			level: local?.level ?? this.config.level,
			preparation: { ...this.config.preparation, ...local?.preparation }
		});
	}

	hasProjectOverride(projectId: string): boolean {
		return Boolean(this.projects[projectId] && Object.keys(this.projects[projectId]).length > 0);
	}

	/** Almeno una funzione e' attiva e configurata con un modello. */
	globalFeatureActive(): boolean {
		return assistantFeatureActive(resolveEffectiveAssistant(this.config, undefined, localIntelligence.mode !== 'omp'));
	}

	/**
	 * True alla prima apertura o creazione del progetto, solo se almeno una
	 * funzione e' attiva globalmente e il progetto non ha gia' una scelta.
	 */
	shouldOfferInheritance(projectId: string): boolean {
		if (!projectId) return false;
		if (this.promptedProjects[projectId]) return false;
		if (this.hasProjectOverride(projectId)) return false;
		return this.globalFeatureActive();
	}

	markPrompted(projectId: string): void {
		if (!projectId || this.promptedProjects[projectId]) return;
		this.promptedProjects = { ...this.promptedProjects, [projectId]: true };
		this.touched = true;
		this.queueSave();
	}

	/** Avviso unico di prima attivazione da confermare. */
	warningPending(): boolean {
		return this.globalFeatureActive() && !this.warningAcknowledged;
	}

	acknowledgeWarning(): void {
		if (this.warningAcknowledged) return;
		this.warningAcknowledged = true;
		this.touched = true;
		this.queueSave();
	}

	statsTotal(): AssistantUsageBucket {
		return assistantStatsTotal(this.stats);
	}

	resetGlobal(): void {
		this.touched = true;
		this.config = { ...DEFAULT_ASSISTANT_CONFIG };
		this.projects = {};
		this.warningAcknowledged = false;
		this.queueSave();
	}

	private snapshot(): AssistantPersistedState {
		const projects: Record<string, AssistantProjectOverride> = {};
		for (const [projectId, value] of Object.entries(this.projects)) {
			projects[projectId] = value.preparation
				? { ...value, preparation: { ...value.preparation } }
				: { ...value };
		}
		return {
			version: 1,
			config: { ...this.config, preparation: { ...this.config.preparation } },
			projects,
			stats: { classify: { ...this.stats.classify }, rewrite: { ...this.stats.rewrite }, models: Object.fromEntries(Object.entries(this.stats.models).map(([key, value]) => [key, { ...value }])) },
			promptedProjects: { ...this.promptedProjects },
			warningAcknowledged: this.warningAcknowledged
		};
	}

	private queueSave(): void {
		this.saveQueued = true;
		if (this.saving) return;
		this.saving = (async () => {
			await this.init();
			while (this.saveQueued) {
				this.saveQueued = false;
				if (!this.store) return;
				try {
					await this.store.set(STORE_KEY, this.snapshot());
					await this.store.save();
				} catch {
					// Un errore di scrittura non deve rompere digitazione o invio:
					// lo stato in memoria resta valido per la sessione.
					return;
				}
			}
		})().finally(() => {
			this.saving = null;
		});
	}
}

export const assistantSettings = new ComposerAssistantStore();
