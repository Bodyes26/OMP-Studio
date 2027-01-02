import type { Store } from '@tauri-apps/plugin-store';
import { loadSharedSettings } from './sharedSettings';
import { perfMark } from '#lib/perf.ts';
import { invoke } from '#lib/backend/ipc.ts';
import { debounce } from 'lodash-es';
import {
	type TaskDirective,
	type FactoryDirectiveKey,
	FACTORY_DIRECTIVES,
	sanitizeDirectivesCatalog,
	getFactoryDirective,
	directiveDisplayDescription,
	directiveDisplayName,
	directivePrompt
} from './taskDirectives';
import {
	type PromptSuggestion,
	type FactorySuggestionKey,
	FACTORY_SUGGESTIONS,
	sanitizeSuggestionsCatalog,
	getFactorySuggestion
} from './promptSuggestions';
import type { StreamingBehavior, QueueMode, InterruptMode, CacheWarmingMode } from '#lib/agent/wire.ts';
import { m as msg } from '#lib/paraglide/messages.js';
import { broadcastToWindows, listenFromWindows } from './windowBridge';
import type { SettingsSection } from '#lib/settings/navigation.ts';
import { readColumnOrder, type ColumnRole } from '#lib/panelGeometry.ts';
import {
	DEFAULT_CAPTURE_SHORTCUT,
	isCaptureMode,
	sanitizeCaptureShortcut,
	type CaptureMode
} from '#lib/shortcuts/captureShortcut.ts';
export type { CaptureMode };
import type { ComposerLayout, PinnedCommand, ComposerZone, ComposerForm } from '#lib/agent/commandCatalog/types.ts';
import {
	type BackgroundJobId,
	type BackgroundJobSettings,
	type BackgroundJobsSettings,
	DEFAULT_BACKGROUND_JOBS_SETTINGS,
	parseBackgroundJobsSettings
} from './backgroundJobsHelpers';
import {
	sanitizeGithubActionProjects,
	type GithubActionProjectPrefs
} from './githubActions';
export type { BackgroundJobId, BackgroundJobSettings, BackgroundJobsSettings };

import { setReducedMotionResolver } from '#lib/agent/motionState.svelte.ts';
import { applyPerfLegacy } from '#lib/perfLegacy.ts';
/** Annuncio inter-finestra di un salvataggio delle impostazioni. */
const SETTINGS_CHANGED_EVENT = 'studio-settings-changed';


/**
 * Personalizzazioni del guscio.
 *
 * Un solo posto per tutto quello che l'utente puo' cambiare e che non
 * appartiene ne' a `omp` (modelli, tema) ne' al singolo progetto: barra dei
 * progetti, editor, terminale e valori predefiniti dei task.
 *
 * Le impostazioni sono globali: una postazione, una preferenza. L'unica
 * eccezione sono i default dei task e l'auto-avvio, che cambiano da repo a
 * repo e vivono dentro `Project` (vedi `projects.svelte.ts`).
 *
 * `projectRoot` e il canale di aggiornamento restano di proprieta' dei loro
 * store (`projectStore`, `studioUpdaterStore`): il centro impostazioni li
 * mostra, non li duplica.
 */

/** Come si dispongono le tessere nella barra in alto. */
export type ProjectBarOrder = 'fixed' | 'mru' | 'priority' | 'alpha';

/** Che cosa dice la tessera sui task in coda. */
export type QueueBadgeStyle = 'count-state' | 'count' | 'dot' | 'off';

/** Contenuto della tessera: sigla di due lettere o nome troncato. */
export type ProjectLabelStyle = 'initials' | 'name';

/** Sorte della coda quando si chiude un progetto che ha task in attesa. */
export type LayoutMode = 'auto' | 'horizontal' | 'vertical';

export type CloseWithQueuedTasks = 'ask' | 'keep' | 'discard';

/** Superficie con cui nasce un progetto nuovo. */
export type DefaultSurface = 'terminal' | 'gui';

/** Larghezza e allineamento del flusso della chat: centrata per leggibilita' o a tutta colonna. */
export type ChatWidth = 'readable' | 'full';
/**
 * Comparsa del testo dell'agente: `blur` per frase (predefinita), `stream` token
 * per token senza animazioni, `final` tutto insieme a risposta conclusa.
 */
export type ChatReveal = 'blur' | 'stream' | 'final';
export type { StreamingBehavior, QueueMode, InterruptMode, CacheWarmingMode };


/** Pagine con «Ripristina». */
export type ResettableSection = 'general' | 'chat' | 'appearance' | 'notifications' | 'capture' | 'commands' | 'workspace' | 'projectBar' | 'backgroundJobs';
/** Dispositivo da aprire nel dettaglio della sezione «Dispositivi» (R-MI-52). */
export type DeviceTarget = { kind: 'computer' | 'phone'; id: string };
/** Stile del messaggio della notifica di sistema. */
export type NotificationStyle = 'brief' | 'detailed';

export interface NotificationSettings {
	/** Invio di notifiche toast del sistema operativo. */
	enabled: boolean;
	/** Stile del testo: sintetica ('OMP ha bisogno di te...') o completa (con la domanda/messaggio dell'agente). */
	style: NotificationStyle;
	/** Segnalatore visivo sull'icona dell'app (pallino rosso su Windows, badge numerico su macOS). */
	appBadge: boolean;
	/** Segnale sonoro alla notifica. */
	sound: boolean;
	/** Id dei progetti senza notifiche di sistema su questa macchina (CPN-005). */
	mutedProjects: string[];
}

export interface GithubSettings {
	cloneProtocol: 'https' | 'ssh';
	showUpstreamBadges: boolean;
	/** Interruttore storico: fallback per l'avviso di errore se il workflow non ha una preferenza propria. */
	notifyActionsFailure: boolean;
	/** Monitoraggio GitHub Actions per progetto e workflow (RAM-025). */
	actionsProjects: Record<string, GithubActionProjectPrefs>;
}

export interface AccessibilitySettings {
	/** Abilita animazioni e transizioni nell'interfaccia. */
	animations: boolean;
}

export interface QuotaChipSettings {
	showProvider: boolean;
	alwaysShowPct: boolean;
	semanticColors: boolean;
}

export interface QuotaPopoverSettings {
	semanticColors: boolean;
}

/** Vista delle righe task in coda: compatta su 3 piani o card ariosa. */
export type QueueViewVariant = 'compact' | 'cards';

/** Grafica delle misure (quota, contesto, avanzamenti): caratteri o barre piene (GRA-012). */
export type MeterStyle = 'characters' | 'bars';

export interface AppearanceSettings {
	meterStyle: MeterStyle;
	quotaChip: QuotaChipSettings;
	quotaPopover: QuotaPopoverSettings;
	queueView: QueueViewVariant;
}

export interface ProjectBarSettings {
	order: ProjectBarOrder;
	queueBadge: QueueBadgeStyle;
	label: ProjectLabelStyle;
	/** Puntino di stato dell'agente (attention / finished) accanto alla tessera. */
	showAgentDot: boolean;
	/** Elenco dei task in coda dentro il popover della tessera. */
	showQueuePeek: boolean;
}

export interface EditorSettings {
	fontSize: number;
	/** Famiglia aggiunta in testa allo stack monospazio; vuota = solo default. */
	fontFamily: string;
	minimap: boolean;
	wordWrap: boolean;
	tabSize: number;
	lineNumbers: boolean;
}

export interface TerminalSettings {
	fontSize: number;
	fontFamily: string;
	scrollback: number;
	/** Campanello sonoro: `omp` lo emette, il guscio decide se farlo suonare. */
	bell: boolean;
	cursorBlink: boolean;
}

export interface TaskDefaults {
	role: string;
	thinkingLevel: string;
	includeEditorContext: boolean;
	selectedDirectiveIds: string[];
}


export type LanguagePreference = 'system' | 'it' | 'en';

export interface GeneralSettings {
	language: LanguagePreference;
	defaultSurface: DefaultSurface;
	closeWithQueuedTasks: CloseWithQueuedTasks;
	/** Larghezza e allineamento della chat: centrata con larghezza massima leggibile o a tutta colonna. */
	chatWidth: ChatWidth;
	/** Come compare il testo dell'agente durante lo streaming. */
	chatReveal: ChatReveal;
	browserPathInDesign: boolean;
	/**
	 * Mostra nella timeline e nei cassetti i messaggi interni che omp marca
	 * come non destinati all'utente (display: false). Di default restano nascosti
	 * per non intasare la vista; questo interruttore li riporta a schermo per diagnosi.
	 */
	showInternalAgentMessages: boolean;
	/**
	 * Modalita layout della finestra principale:
	 * 'auto' (adatta in base all'orientamento e larghezza finestra),
	 * 'horizontal' (3 colonne affiancate),
	 * 'vertical' (sidebar sinistra + editor sopra + chat/terminale sotto).
	 */
	layoutMode: LayoutMode;
	/** Ordine globale delle tre colonne, da sinistra; in verticale decide lato della barra e impilamento. */
	columnOrder: ColumnRole[];
	/** Stato di collasso della barra laterale sinistra (a 0px). */
	sidebarCollapsed: boolean;
	/** Stato di collasso della barra laterale sinistra per corsie Lab (default true). */
	labSidebarCollapsed: boolean;
	/**
	 * Modalita di accodamento e interruzione.
	 * Vivono qui come preferenze persistenti (e non nella sessione volatile)
	 * per sopravvivere al riavvio della chat e venire riapplicate ad ogni sessione.
	 */
	defaultStreamingBehavior: StreamingBehavior;
	steeringMode: QueueMode;
	followUpMode: QueueMode;
	interruptMode: InterruptMode;
	cacheWarming: CacheWarmingMode;
}


export interface SuggestionSettings {
	/** Interruttore generale: spento nasconde testi fissi, scorciatoie e proposte, senza perdere nulla. */
	enabled: boolean;
	/** Abilita la generazione di suggerimenti dinamici con modello leggero a fine turno. */
	dynamicEnabled: boolean;
	/** Modello specifico per i suggerimenti ('provider/modello[:thinking]'); vuoto = ruolo smol. */
	modelSelector: string;
	/** Numero massimo di chip dinamiche mostrate (1..3). */
	maxDynamic: number;
	/** Timeout della richiesta di generazione in millisecondi (5000..60000). */
	timeoutMs: number;
}

/** Minuti dopo i quali una chat ferma e nascosta chiude il suo omp (PERF-026); 0 = mai. */
export const IDLE_CHAT_MINUTES = [0, 30, 60, 120] as const;
/** Comandi pesanti degli agenti insieme sulla stessa macchina (PERF-023). */
export const HEAVY_COMMAND_MODES = ['auto', 'one', 'two', 'off'] as const;

export interface PerformanceSettings {
	idleChatMinutes: (typeof IDLE_CHAT_MINUTES)[number];
	heavyCommands: (typeof HEAVY_COMMAND_MODES)[number];
}

/** Cattura schermo (CMP-049): scorciatoia globale e modo scelto dalla scorciatoia. */
export interface CaptureSettings {
	/** Registra la scorciatoia globale a livello di sistema. */
	enabled: boolean;
	/** Acceleratore canonico accettato da `global_hotkey`. */
	shortcut: string;
	/** Modo usato dalla scorciatoia globale; gli altri restano nel menu del composer. */
	defaultMode: CaptureMode;
}

export interface StudioSettings {
	projectBar: ProjectBarSettings;
	editor: EditorSettings;
	terminal: TerminalSettings;
	taskDefaults: TaskDefaults;
	backgroundJobs: BackgroundJobsSettings;
	taskDirectives: TaskDirective[];
	/** Direttive iniziali eliminate: senza questo elenco tornerebbero al riavvio. */
	removedDirectiveKeys: FactoryDirectiveKey[];
	promptSuggestions: PromptSuggestion[];
	suggestions: SuggestionSettings;
	general: GeneralSettings;
	notifications: NotificationSettings;
	accessibility: AccessibilitySettings;
	performance: PerformanceSettings;
	appearance: AppearanceSettings;
	capture: CaptureSettings;
	github: GithubSettings;
	composerLayout: ComposerLayout | null;
	/** Modelli tolti dai selettori di Studio (`provider/modello`); omp continua a vederli. */
	hiddenModels: string[];
}
export const DEFAULT_SETTINGS: StudioSettings = {
	projectBar: {
		// `fixed` e' il default: una tessera che si sposta da sola non e' un
		// punto di riferimento. Chi vuole il vecchio comportamento sceglie `mru`.
		order: 'fixed',
		queueBadge: 'count-state',
		label: 'initials',
		showAgentDot: true,
		showQueuePeek: true
	},
	github: {
		cloneProtocol: 'https',
		showUpstreamBadges: true,
		notifyActionsFailure: true,
		actionsProjects: {}
	},
	editor: {
		fontSize: 14,
		fontFamily: '',
		minimap: false,
		wordWrap: false,
		tabSize: 4,
		lineNumbers: true
	},
	terminal: {
		fontSize: 14,
		fontFamily: '',
		scrollback: 10000,
		bell: false,
		cursorBlink: true
	},
	taskDefaults: {
		role: 'default',
		thinkingLevel: 'auto',
		includeEditorContext: true,
		selectedDirectiveIds: []
	},
	backgroundJobs: {
		...DEFAULT_BACKGROUND_JOBS_SETTINGS,
		jobs: { ...DEFAULT_BACKGROUND_JOBS_SETTINGS.jobs }
	},
	taskDirectives: sanitizeDirectivesCatalog(FACTORY_DIRECTIVES),
	removedDirectiveKeys: [],
	promptSuggestions: sanitizeSuggestionsCatalog(FACTORY_SUGGESTIONS),
	suggestions: {
		// La generazione dinamica consuma chiamate al modello a ogni turno:
		// resta disattivata di default per non consumare quota all'insaputa dell'utente.
		dynamicEnabled: false,
		enabled: true,
		modelSelector: '',
		maxDynamic: 3,
		timeoutMs: 20000
	},
	general: {
		language: 'system',
		defaultSurface: 'terminal',
		closeWithQueuedTasks: 'ask',
		chatWidth: 'readable',
		chatReveal: 'blur',
		browserPathInDesign: false,
		showInternalAgentMessages: false,
		layoutMode: 'auto',
		columnOrder: ['files', 'agent', 'editor'],
		sidebarCollapsed: false,
		labSidebarCollapsed: true,
		defaultStreamingBehavior: 'steer',
		steeringMode: 'one-at-a-time',
		followUpMode: 'one-at-a-time',
		interruptMode: 'immediate',
		cacheWarming: 'idle'
	},
	notifications: {
		enabled: true,
		style: 'brief',
		appBadge: true,
		sound: true,
		mutedProjects: []
	},
	accessibility: {
		animations: true
	},
	performance: {
		idleChatMinutes: 30,
		heavyCommands: 'auto'
	},
	appearance: {
		meterStyle: 'characters',
		quotaChip: {
			showProvider: true,
			alwaysShowPct: true,
			semanticColors: false
		},
		quotaPopover: {
			semanticColors: false
		},
		queueView: 'compact'
	},
	capture: {
		enabled: true,
		shortcut: DEFAULT_CAPTURE_SHORTCUT,
		defaultMode: 'area'
	},
	composerLayout: null,
	hiddenModels: []
};

export const EDITOR_FONT_SIZE_RANGE = { min: 9, max: 28 } as const;
export const TERMINAL_FONT_SIZE_RANGE = { min: 9, max: 28 } as const;
export const SCROLLBACK_RANGE = { min: 1000, max: 200000 } as const;
export const TAB_SIZE_RANGE = { min: 2, max: 8 } as const;

export function clamp(value: unknown, min: number, max: number, fallback: number): number {
	const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
	if (!Number.isFinite(num)) return fallback;
	return Math.min(max, Math.max(min, Math.round(num)));
}

function bool(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function str(value: unknown, fallback: string): string {
	return typeof value === 'string' ? value : fallback;
}

function pick<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
	return allowed.includes(value as T) ? (value as T) : fallback;
}
const VALID_COMPOSER_ZONES: readonly ComposerZone[] = ['toolbar', 'right', 'statusLine', 'machine'];
const VALID_COMPOSER_FORMS: readonly ComposerForm[] = ['icon', 'chip'];

/**
 * Sanitizza un layout del composer salvato:
 * scarta pin malformati, conserva id sconosciuti, ordina per `order`, impone version: 1.
 * Restituisce null se il layout e' assente o non valido.
 */
export function sanitizeComposerLayout(value: unknown): ComposerLayout | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as Record<string, unknown>;
	if (record.version !== 1 || !Array.isArray(record.pinned)) {
		return null;
	}
	const sanitizedPins: PinnedCommand[] = [];
	for (const p of record.pinned) {
		if (!p || typeof p !== 'object') continue;
		const pin = p as Record<string, unknown>;
		if (typeof pin.id !== 'string' || pin.id.trim() === '') continue;
		if (typeof pin.zone !== 'string' || !VALID_COMPOSER_ZONES.includes(pin.zone as ComposerZone)) continue;
		if (typeof pin.form !== 'string' || !VALID_COMPOSER_FORMS.includes(pin.form as ComposerForm)) continue;
		const order = typeof pin.order === 'number' && Number.isFinite(pin.order) ? Math.round(pin.order) : 0;
		sanitizedPins.push({
			id: pin.id.trim(),
			zone: pin.zone as ComposerZone,
			form: pin.form as ComposerForm,
			order
		});
	}
	sanitizedPins.sort((a, b) => a.order - b.order);
	const known = Array.isArray(record.known)
		? record.known.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
		: undefined;
	return {
		version: 1,
		pinned: sanitizedPins,
		...(known ? { known } : {})
	};
}


/**
 * Legge quello che c'e' su disco senza fidarsene: una versione precedente,
 * un file modificato a mano o un campo mancante non devono lasciare il guscio
 * senza impostazioni. Ogni campo assente torna al suo default.
 */
export function parseSettings(value: unknown): StudioSettings {
	const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const bar = (record.projectBar && typeof record.projectBar === 'object' ? record.projectBar : {}) as Record<string, unknown>;
	const editor = (record.editor && typeof record.editor === 'object' ? record.editor : {}) as Record<string, unknown>;
	const terminal = (record.terminal && typeof record.terminal === 'object' ? record.terminal : {}) as Record<string, unknown>;
	const tasks = (record.taskDefaults && typeof record.taskDefaults === 'object' ? record.taskDefaults : {}) as Record<string, unknown>;
	const rawBgJobs = (record.backgroundJobs && typeof record.backgroundJobs === 'object' ? record.backgroundJobs : {}) as Record<string, unknown>;
	const rawJobs = (rawBgJobs.jobs && typeof rawBgJobs.jobs === 'object' ? rawBgJobs.jobs : {}) as Record<string, unknown>;
	const legacyTaskTitles = record.taskTitles && typeof record.taskTitles === 'object' ? (record.taskTitles as Record<string, unknown>) : null;
	const legacyGithub = record.github && typeof record.github === 'object' ? (record.github as Record<string, unknown>) : null;
	const rawDirectives = record.taskDirectives;
	const removedDirectives = Array.isArray(record.removedDirectiveKeys)
		? FACTORY_DIRECTIVES.flatMap((f) => (record.removedDirectiveKeys as unknown[]).includes(f.factoryKey) ? [f.factoryKey!] : [])
		: [];
	const rawPromptSuggestions = record.promptSuggestions;
	const rawSuggestions = (record.suggestions && typeof record.suggestions === 'object' ? record.suggestions : {}) as Record<string, unknown>;
	const general = (record.general && typeof record.general === 'object' ? record.general : {}) as Record<string, unknown>;
	const notif = (record.notifications && typeof record.notifications === 'object' ? record.notifications : {}) as Record<string, unknown>;
	const access = (record.accessibility && typeof record.accessibility === 'object' ? record.accessibility : {}) as Record<string, unknown>;
	const performance = (record.performance && typeof record.performance === 'object' ? record.performance : {}) as Record<string, unknown>;
	const appearance = (record.appearance && typeof record.appearance === 'object' ? record.appearance : {}) as Record<string, unknown>;
	const capture = (record.capture && typeof record.capture === 'object' ? record.capture : {}) as Record<string, unknown>;
	const quotaChip = (appearance.quotaChip && typeof appearance.quotaChip === 'object' ? appearance.quotaChip : {}) as Record<string, unknown>;
	const quotaPopover = (appearance.quotaPopover && typeof appearance.quotaPopover === 'object' ? appearance.quotaPopover : {}) as Record<string, unknown>;
	const d = DEFAULT_SETTINGS;
	const github = (record.github && typeof record.github === 'object' ? record.github : {}) as Record<string, unknown>;

	return {
		projectBar: {
			order: pick(bar.order, ['fixed', 'mru', 'priority', 'alpha'] as const, d.projectBar.order),
			queueBadge: pick(bar.queueBadge, ['count-state', 'count', 'dot', 'off'] as const, d.projectBar.queueBadge),
			label: pick(bar.label, ['initials', 'name'] as const, d.projectBar.label),
			showAgentDot: bool(bar.showAgentDot, d.projectBar.showAgentDot),
			showQueuePeek: bool(bar.showQueuePeek, d.projectBar.showQueuePeek)
		},
		editor: {
			fontSize: clamp(editor.fontSize as number, EDITOR_FONT_SIZE_RANGE.min, EDITOR_FONT_SIZE_RANGE.max, d.editor.fontSize),
			fontFamily: str(editor.fontFamily, d.editor.fontFamily),
			minimap: bool(editor.minimap, d.editor.minimap),
			wordWrap: bool(editor.wordWrap, d.editor.wordWrap),
			tabSize: clamp(editor.tabSize as number, TAB_SIZE_RANGE.min, TAB_SIZE_RANGE.max, d.editor.tabSize),
			lineNumbers: bool(editor.lineNumbers, d.editor.lineNumbers)
		},
		terminal: {
			fontSize: clamp(terminal.fontSize as number, TERMINAL_FONT_SIZE_RANGE.min, TERMINAL_FONT_SIZE_RANGE.max, d.terminal.fontSize),
			fontFamily: str(terminal.fontFamily, d.terminal.fontFamily),
			scrollback: clamp(terminal.scrollback as number, SCROLLBACK_RANGE.min, SCROLLBACK_RANGE.max, d.terminal.scrollback),
			bell: bool(terminal.bell, d.terminal.bell),
			cursorBlink: bool(terminal.cursorBlink, d.terminal.cursorBlink)
		},
		taskDefaults: {
			role: str(tasks.role, d.taskDefaults.role),
			thinkingLevel: str(tasks.thinkingLevel, d.taskDefaults.thinkingLevel),
			includeEditorContext: bool(tasks.includeEditorContext, d.taskDefaults.includeEditorContext),
			selectedDirectiveIds: Array.isArray(tasks.selectedDirectiveIds)
				? (tasks.selectedDirectiveIds.filter((id) => typeof id === 'string') as string[])
				: [
						...(tasks.planMode === true ? ['dir_factory_plan'] : []),
						...(tasks.discussionMode === true ? ['dir_factory_discussion'] : []),
						...(tasks.minimalMode === true ? ['dir_factory_minimal'] : []),
						...(tasks.researchMode === true ? ['dir_factory_research'] : [])
					]
		},
		backgroundJobs: parseBackgroundJobsSettings(rawBgJobs, legacyTaskTitles, legacyGithub, d.backgroundJobs),
		taskDirectives: sanitizeDirectivesCatalog(rawDirectives ?? d.taskDirectives, removedDirectives),
		removedDirectiveKeys: removedDirectives,
		promptSuggestions: sanitizeSuggestionsCatalog(rawPromptSuggestions ?? d.promptSuggestions),
		suggestions: {
			enabled: bool(rawSuggestions.enabled, d.suggestions.enabled),
			dynamicEnabled: bool(rawSuggestions.dynamicEnabled, d.suggestions.dynamicEnabled),
			modelSelector: str(rawSuggestions.modelSelector, d.suggestions.modelSelector),
			maxDynamic: clamp(rawSuggestions.maxDynamic as number, 1, 3, d.suggestions.maxDynamic),
			timeoutMs: clamp(rawSuggestions.timeoutMs as number, 5000, 60000, d.suggestions.timeoutMs)
		},
		general: {
			language: pick(general.language, ['system', 'it', 'en'] as const, d.general.language),
			defaultSurface: pick(general.defaultSurface, ['terminal', 'gui'] as const, d.general.defaultSurface),
			closeWithQueuedTasks: pick(general.closeWithQueuedTasks, ['ask', 'keep', 'discard'] as const, d.general.closeWithQueuedTasks),
			chatWidth: pick(general.chatWidth, ['readable', 'full'] as const, d.general.chatWidth),
			chatReveal: pick(general.chatReveal, ['blur', 'stream', 'final'] as const, d.general.chatReveal),
			browserPathInDesign: bool(general.browserPathInDesign, d.general.browserPathInDesign),
			showInternalAgentMessages: bool(general.showInternalAgentMessages, d.general.showInternalAgentMessages),
			layoutMode: pick(general.layoutMode, ['auto', 'horizontal', 'vertical'] as const, d.general.layoutMode),
			columnOrder: readColumnOrder(general.columnOrder) ?? [...d.general.columnOrder],
			sidebarCollapsed: bool(general.sidebarCollapsed, d.general.sidebarCollapsed),
			labSidebarCollapsed: bool(general.labSidebarCollapsed, d.general.labSidebarCollapsed),
			defaultStreamingBehavior: pick(
				general.defaultStreamingBehavior,
				['steer', 'followUp'] as const,
				d.general.defaultStreamingBehavior
			),
			steeringMode: pick(general.steeringMode, ['all', 'one-at-a-time'] as const, d.general.steeringMode),
			followUpMode: pick(general.followUpMode, ['all', 'one-at-a-time'] as const, d.general.followUpMode),
			interruptMode: pick(general.interruptMode, ['immediate', 'wait'] as const, d.general.interruptMode),
			cacheWarming: pick(general.cacheWarming, ['off', 'streaming', 'idle'] as const, d.general.cacheWarming)
		},
		notifications: {
			enabled: bool(notif.enabled, d.notifications.enabled),
			style: pick(notif.style, ['brief', 'detailed'] as const, d.notifications.style),
			appBadge: bool(notif.appBadge, d.notifications.appBadge),
			sound: bool(notif.sound, d.notifications.sound),
			mutedProjects: Array.isArray(notif.mutedProjects)
				? notif.mutedProjects.filter((id): id is string => typeof id === 'string')
				: []
		},
		accessibility: {
			animations: bool(access.animations, d.accessibility.animations)
		},
		performance: {
			idleChatMinutes: pick(performance.idleChatMinutes, IDLE_CHAT_MINUTES, d.performance.idleChatMinutes),
			heavyCommands: pick(performance.heavyCommands, HEAVY_COMMAND_MODES, d.performance.heavyCommands)
		},
		github: {
			cloneProtocol: pick(github.cloneProtocol, ['https', 'ssh'] as const, d.github.cloneProtocol),
			showUpstreamBadges: bool(github.showUpstreamBadges, d.github.showUpstreamBadges),
			notifyActionsFailure: bool(github.notifyActionsFailure, d.github.notifyActionsFailure),
			actionsProjects: sanitizeGithubActionProjects(github.actionsProjects)
		},
		appearance: {
			quotaChip: {
				showProvider: bool(quotaChip.showProvider, d.appearance.quotaChip.showProvider),
				// Prima della grafica 2.0 il valore salvato era quasi sempre il vecchio default: la percentuale fa parte della nuova quota (GRA-019).
				alwaysShowPct: 'meterStyle' in appearance ? bool(quotaChip.alwaysShowPct, d.appearance.quotaChip.alwaysShowPct) : true,
				semanticColors: bool(quotaChip.semanticColors, d.appearance.quotaChip.semanticColors)
			},
			quotaPopover: {
				semanticColors: bool(quotaPopover.semanticColors, d.appearance.quotaPopover.semanticColors)
			},
			meterStyle: pick(appearance.meterStyle, ['characters', 'bars'] as const, d.appearance.meterStyle),
			queueView: pick(appearance.queueView, ['compact', 'cards'] as const, d.appearance.queueView)
		},
		capture: {
			enabled: bool(capture.enabled, d.capture.enabled),
			shortcut: sanitizeCaptureShortcut(capture.shortcut, d.capture.shortcut),
			defaultMode: isCaptureMode(capture.defaultMode) ? capture.defaultMode : d.capture.defaultMode
		},
		composerLayout: sanitizeComposerLayout(record.composerLayout),
		hiddenModels: Array.isArray(record.hiddenModels) ? record.hiddenModels.filter((id): id is string => typeof id === 'string') : []
	};
}

/**
 * Compone lo stack dei font: la scelta dell'utente va in testa, lo stack
 * predefinito resta dietro. Senza la coda si perderebbero le glifi Nerd Font
 * che la TUI usa per icone e powerline.
 */
export function withFontFamily(preferred: string, fallbackStack: string): string {
	const name = preferred.trim();
	if (!name) return fallbackStack;
	const quoted = /[",]/.test(name) ? name : `"${name}"`;
	return `${quoted}, ${fallbackStack}`;
}

/**
 * Chiave della copia sincrona delle impostazioni: serve a dipingere il primo
 * frame con le preferenze dell'utente invece che con i default.
 */
const SETTINGS_CACHE_KEY = 'omp-studio-settings';

function cacheSnapshot(snapshot: StudioSettings) {
	try {
		localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(snapshot));
	} catch {
		// Storage assente o pieno: si perde solo il pre-paint.
	}
}

class SettingsStore {
	projectBar = $state<ProjectBarSettings>({ ...DEFAULT_SETTINGS.projectBar });
	editor = $state<EditorSettings>({ ...DEFAULT_SETTINGS.editor });
	terminal = $state<TerminalSettings>({ ...DEFAULT_SETTINGS.terminal });
	taskDefaults = $state<TaskDefaults>({ ...DEFAULT_SETTINGS.taskDefaults });
	backgroundJobs = $state<BackgroundJobsSettings>({
		...DEFAULT_SETTINGS.backgroundJobs,
		jobs: {
			taskTitles: { ...DEFAULT_SETTINGS.backgroundJobs.jobs.taskTitles },
			sessionTitles: { ...DEFAULT_SETTINGS.backgroundJobs.jobs.sessionTitles },
			sessionIndex: { ...DEFAULT_SETTINGS.backgroundJobs.jobs.sessionIndex },
			gitFetch: { ...DEFAULT_SETTINGS.backgroundJobs.jobs.gitFetch },
			updateCheck: { ...DEFAULT_SETTINGS.backgroundJobs.jobs.updateCheck }
		}
	});
	taskDirectives = $state<TaskDirective[]>(sanitizeDirectivesCatalog(DEFAULT_SETTINGS.taskDirectives));
	removedDirectiveKeys = $state<FactoryDirectiveKey[]>([]);
	promptSuggestions = $state<PromptSuggestion[]>(sanitizeSuggestionsCatalog(DEFAULT_SETTINGS.promptSuggestions));
	suggestions = $state<SuggestionSettings>({ ...DEFAULT_SETTINGS.suggestions });
	general = $state<GeneralSettings>({ ...DEFAULT_SETTINGS.general });
	notifications = $state<NotificationSettings>({ ...DEFAULT_SETTINGS.notifications });
	accessibility = $state<AccessibilitySettings>({ ...DEFAULT_SETTINGS.accessibility });
	performance = $state<PerformanceSettings>({ ...DEFAULT_SETTINGS.performance });
	appearance = $state<AppearanceSettings>({
		meterStyle: DEFAULT_SETTINGS.appearance.meterStyle,
		quotaChip: { ...DEFAULT_SETTINGS.appearance.quotaChip },
		quotaPopover: { ...DEFAULT_SETTINGS.appearance.quotaPopover },
		queueView: DEFAULT_SETTINGS.appearance.queueView
	});
	capture = $state<CaptureSettings>({ ...DEFAULT_SETTINGS.capture });
	github = $state<GithubSettings>({ ...DEFAULT_SETTINGS.github });
	composerLayout = $state<ComposerLayout | null>(DEFAULT_SETTINGS.composerLayout);
	hiddenModels = $state<string[]>([]);
	/** Errore dell'ultima registrazione della scorciatoia globale, mostrato nelle impostazioni. */
	captureShortcutError = $state<string | null>(null);
	/** Vero quando il disco e' stato letto: prima di allora valgono i default. */
	ready = $state(false);

	/** Stato del centro impostazioni: unica fonte, nessun secondo flag. */
	open = $state(false);
	section = $state<SettingsSection>('general');
	/** Pagine visitate da quando la finestra e' aperta, per il tasto indietro. */
	private history = $state<SettingsSection[]>([]);
	readonly canGoBack = $derived(this.history.length > 0);
	/**
	 * Dettaglio del dispositivo da mostrare quando si apre «Dispositivi»: lo
	 * impostano i chip e il pannello del progetto, che sanno quale macchina
	 * riguarda (R-MI-49, difetto del 2026-11-23). `null` apre l'elenco.
	 */
	deviceTarget = $state<DeviceTarget | null>(null);
	connectionMapRequested = $state(false);

	private store: Store | null = null;
	private initialized = false;
	private initPromise: Promise<void> | null = null;

	/**
	 * Le impostazioni arrivano da `settings.json` via IPC, cioe' dopo il primo
	 * paint: fino a quel momento valgono i default, e ogni preferenza che
	 * decide una forma - la variante della pastiglia quota, il layout della
	 * Companion, l'ordine della barra progetti - si vede cambiare sotto gli
	 * occhi. Questa copia sincrona riparte dall'ultimo stato noto; il disco
	 * resta la verita' e sovrascrive appena risponde.
	 */
	constructor() {
		try {
			const cached = localStorage.getItem(SETTINGS_CACHE_KEY);
			if (cached) this.apply(parseSettings(JSON.parse(cached)));
		} catch {
			// Cache assente o illeggibile: si parte dai default come prima.
		}
	}

	/**
	 * Idempotente e memoizzata: la chiamano sia il guscio all'avvio sia gli
	 * store che devono conoscere le impostazioni prima di ricostruire il
	 * proprio stato (l'ordinamento della barra dipende da qui).
	 */
	init(): Promise<void> {
		if (!this.initPromise) this.initPromise = this.load();
		return this.initPromise;
	}

	private async load() {
		// PERF-020: le tre letture indipendenti partono insieme; ognuna conserva
		// il proprio fallback non bloccante, cosi' un guasto non spegne le altre.
		const warmingPromise = invoke<string>('get_cache_warming_setting').catch(() => null);
		try {
			this.store = await loadSharedSettings();
			const [rawSettings, rawPerfLegacy] = await Promise.all([
				this.store.get<unknown>('studioSettings'),
				this.store.get<unknown>('perfLegacy')
			]);
			this.apply(parseSettings(rawSettings));
			applyPerfLegacy(rawPerfLegacy);
		} catch {
			// Impostazioni illeggibili: si lavora con i default, senza bloccare
			// l'avvio. Il costo di un errore qui deve restare zero.
			this.store = null;
		}
		try {
			const persistedWarming = await warmingPromise;
			if (persistedWarming === 'off' || persistedWarming === 'streaming' || persistedWarming === 'idle') {
				this.general.cacheWarming = persistedWarming;
			}
		} catch {
			// Fallback: mantiene il valore da settings.json o default 'idle'
		}
		this.initialized = true;
		this.ready = true;
		perfMark('boot', 'settings ready');

		// La cattura si iscrive quando lo store e' pronto: caricare il modulo
		// da qui evita di dover ricordare l'inizializzazione in +page e lascia
		// comunque una sola registrazione nel backend.
		void import('#lib/agent/capture.ts')
			.then((module) => module.initCapture())
			.catch(() => {});

		// La Companion e' una webview separata con la propria copia di questo
		// store: senza questo ascolto una preferenza cambiata nel centro
		// impostazioni (per esempio il layout della Companion) arriverebbe solo
		// al riavvio dell'applicazione.
		void listenFromWindows<StudioSettings>(SETTINGS_CHANGED_EVENT, (remote) => {
			this.apply(parseSettings(remote));
		});
	}

	/** Riversa uno snapshot validato nello stato reattivo. Nessuna scrittura su disco. */
	private apply(parsed: StudioSettings) {
		this.projectBar = parsed.projectBar;
		this.editor = parsed.editor;
		this.terminal = parsed.terminal;
		this.taskDefaults = parsed.taskDefaults;
		this.backgroundJobs = parsed.backgroundJobs;
		this.taskDirectives = parsed.taskDirectives;
		this.removedDirectiveKeys = parsed.removedDirectiveKeys;
		this.promptSuggestions = parsed.promptSuggestions;
		this.suggestions = parsed.suggestions;
		this.general = parsed.general;
		this.notifications = parsed.notifications;
		this.accessibility = parsed.accessibility;
		this.performance = parsed.performance;
		this.appearance = parsed.appearance;
		this.capture = parsed.capture;
		this.github = parsed.github;
		this.composerLayout = parsed.composerLayout;
		this.hiddenModels = parsed.hiddenModels;
		cacheSnapshot(parsed);
		this.notifyCaptureSync();
	}

	private paceChanged = false;

	private save = debounce(async () => {
		if (!this.initialized || !this.store) return;
		const snapshot: StudioSettings = {
			projectBar: $state.snapshot(this.projectBar),
			editor: $state.snapshot(this.editor),
			terminal: $state.snapshot(this.terminal),
			taskDefaults: $state.snapshot(this.taskDefaults),
			backgroundJobs: $state.snapshot(this.backgroundJobs),
			taskDirectives: $state.snapshot(this.taskDirectives),
			removedDirectiveKeys: $state.snapshot(this.removedDirectiveKeys),
			promptSuggestions: $state.snapshot(this.promptSuggestions),
			suggestions: $state.snapshot(this.suggestions),
			notifications: $state.snapshot(this.notifications),
			general: $state.snapshot(this.general),
			accessibility: $state.snapshot(this.accessibility),
			performance: $state.snapshot(this.performance),
			appearance: $state.snapshot(this.appearance),
			capture: $state.snapshot(this.capture),
			github: $state.snapshot(this.github),
			composerLayout: $state.snapshot(this.composerLayout),
			hiddenModels: $state.snapshot(this.hiddenModels)
		};
		// Lo stato in memoria e' gia' cambiato quando `patch*` chiama `save()`:
		// un rifiuto di `store.save()` diventerebbe una promessa rifiutata non
		// gestita, e l'utente crederebbe applicata una preferenza che alla
		// riapertura e' tornata indietro. Si registra l'esito e lo si mostra.
		try {
			await this.store.set('studioSettings', snapshot);
			await this.store.save();
		} catch (error) {
			this.saveError = error instanceof Error ? error.message : String(error);
			return;
		}
		this.saveError = null;
		cacheSnapshot(snapshot);
		if (this.paceChanged && snapshot.performance.heavyCommands === this.performance.heavyCommands) {
			this.paceChanged = false;
			void invoke('pace_snapshot').catch((error) => console.warn('pace_snapshot', error));
		}
		// Le altre finestre non rileggono il file: la modifica va annunciata.
		// Un annuncio fallito non tocca il disco appena scritto: resta un
		// avviso, non una promessa rifiutata.
		try {
			await broadcastToWindows(SETTINGS_CHANGED_EVENT, snapshot);
		} catch (error) {
			this.saveError = error instanceof Error ? error.message : String(error);
		}
	}, 250);

	/**
	 * Scrive subito la modifica in attesa e attende la fine della scrittura.
	 *
	 * Il salvataggio e' ritardato di 250 ms: uscendo prima che il timer scada
	 * `store.set` non era mai stato chiamato e plugin-store salvava in uscita il
	 * cache vecchio, perdendo l'ultima preferenza. `persistWorkBeforeQuit` la
	 * chiama insieme agli altri flush.
	 */
	async flush(): Promise<void> {
		// `flush()` di lodash esegue ora la chiamata in attesa e ne restituisce
		// il valore: la promessa del salvataggio, da attendere.
		await this.save.flush();
	}

	/** Esito dell'ultimo salvataggio, letto dall'interfaccia per avvisare. */
	saveError = $state<string | null>(null);

	openSection(section: SettingsSection = 'general') {
		this.navigate(section);
		// Aperta per sezione, «Dispositivi» mostra l'elenco e non l'ultimo dettaglio.
		this.deviceTarget = null;
		this.connectionMapRequested = false;
		this.open = true;
	}

	private navigate(section: SettingsSection) {
		if (!this.open) this.history = [];
		else if (section !== this.section) this.history.push(this.section);
		this.section = section;
	}

	back() {
		const previous = this.history.pop();
		if (previous) this.section = previous;
	}

	/**
	 * Apre «Dispositivi» sul dettaglio di un dispositivo: è il punto d'ingresso
	 * dei chip di stato e del pannello del progetto (R-MI-49, R-MI-52).
	 */
	openDevice(kind: DeviceTarget['kind'], id: string) {
		this.connectionMapRequested = false;
		this.deviceTarget = { kind, id };
		this.navigate('devices');
		this.open = true;
	}

	openConnectionMap() {
		this.deviceTarget = null;
		this.connectionMapRequested = true;
		this.navigate('devices');
		this.open = true;
	}

	close() {
		this.open = false;
	}

	patchProjectBar(patch: Partial<ProjectBarSettings>) {
		Object.assign(this.projectBar, patch);
		this.save();
	}

	patchEditor(patch: Partial<EditorSettings>) {
		Object.assign(this.editor, patch);
		this.save();
	}

	patchTerminal(patch: Partial<TerminalSettings>) {
		Object.assign(this.terminal, patch);
		this.save();
	}

	patchTaskDefaults(patch: Partial<TaskDefaults>) {
		Object.assign(this.taskDefaults, patch);
		this.save();
	}

	updateBackgroundJobs(patch: Partial<Omit<BackgroundJobsSettings, 'jobs'>>) {
		Object.assign(this.backgroundJobs, patch);
		this.save();
	}

	updateBackgroundJob(id: BackgroundJobId, patch: Partial<BackgroundJobSettings>) {
		if (this.backgroundJobs.jobs[id]) {
			Object.assign(this.backgroundJobs.jobs[id], patch);
			this.save();
		}
	}

	patchAppearance(patch: Partial<AppearanceSettings>) {
		if (patch.quotaChip) {
			Object.assign(this.appearance.quotaChip, patch.quotaChip);
		}
		if (patch.quotaPopover) {
			Object.assign(this.appearance.quotaPopover, patch.quotaPopover);
		}
		this.save();
	}

	patchQuotaChip(patch: Partial<QuotaChipSettings>) {
		Object.assign(this.appearance.quotaChip, patch);
		this.save();
	}

	patchQuotaPopover(patch: Partial<QuotaPopoverSettings>) {
		Object.assign(this.appearance.quotaPopover, patch);
		this.save();
	}

	patchMeterStyle(meterStyle: MeterStyle) {
		this.appearance.meterStyle = meterStyle;
		this.save();
	}

	patchQueueView(queueView: QueueViewVariant) {
		this.appearance.queueView = queueView;
		this.save();
	}

	patchCapture(patch: Partial<CaptureSettings>) {
		if (patch.enabled !== undefined) this.capture.enabled = patch.enabled;
		if (patch.shortcut !== undefined) {
			this.capture.shortcut = sanitizeCaptureShortcut(patch.shortcut);
		}
		if (patch.defaultMode !== undefined && isCaptureMode(patch.defaultMode)) {
			this.capture.defaultMode = patch.defaultMode;
		}
		this.save();
		this.notifyCaptureSync();
	}

	/**
	 * Il backend registra la scorciatoia su richiesta del frontend: chi la
	 * possiede (`agent/capture.ts`) si iscrive qui e riceve subito lo stato
	 * corrente, poi ogni modifica. Senza iscritti la preferenza resta salvata
	 * e verra' applicata appena il modulo si inizializza.
	 */
	registerCaptureSync(
		handler: (settings: CaptureSettings) => Promise<{ ok: boolean; error?: string } | void> | void
	): void {
		this.captureSyncHandler = handler;
		this.notifyCaptureSync();
	}

	private captureSyncHandler:
		| ((settings: CaptureSettings) => Promise<{ ok: boolean; error?: string } | void> | void)
		| null = null;
	private captureSyncSeq = 0;

	private notifyCaptureSync(): void {
		const handler = this.captureSyncHandler;
		if (!handler) return;
		const seq = ++this.captureSyncSeq;
		const snapshot: CaptureSettings = { ...$state.snapshot(this.capture) };
		void Promise.resolve(handler(snapshot))
			.then((result) => {
				if (seq !== this.captureSyncSeq) return;
				this.captureShortcutError = result && !result.ok ? (result.error ?? null) : null;
			})
			.catch((error) => {
				if (seq !== this.captureSyncSeq) return;
				this.captureShortcutError = error instanceof Error ? error.message : String(error);
			});
	}

	setTaskDirectives(directives: TaskDirective[]) {
		this.taskDirectives = sanitizeDirectivesCatalog(directives, this.removedDirectiveKeys);
		this.save();
	}

	upsertTaskDirective(directive: TaskDirective) {
		const list = [...this.taskDirectives];
		const index = list.findIndex((d) => d.id === directive.id);
		if (index >= 0) {
			const existing = list[index];
			const changed =
				// A parita' di testo cambiare lingua non e' una modifica.
				directiveDisplayName(existing) !== directiveDisplayName(directive) ||
				directiveDisplayDescription(existing) !== directiveDisplayDescription(directive) ||
				existing.tag !== directive.tag ||
				directivePrompt(existing) !== directivePrompt(directive) ||
				existing.placement !== directive.placement;
			list[index] = {
				...directive,
				revision: changed ? (existing.revision || 1) + 1 : existing.revision || 1
			};
		} else {
			list.push({
				...directive,
				revision: 1
			});
		}
		this.taskDirectives = sanitizeDirectivesCatalog(list, this.removedDirectiveKeys);
		this.save();
	}

	deleteTaskDirective(id: string) {
		const key = this.taskDirectives.find((d) => d.id === id)?.factoryKey;
		if (key && !this.removedDirectiveKeys.includes(key)) this.removedDirectiveKeys.push(key);
		const list = this.taskDirectives.filter((d) => d.id !== id);
		this.taskDirectives = sanitizeDirectivesCatalog(list, this.removedDirectiveKeys);
		if (this.taskDefaults.selectedDirectiveIds.includes(id)) {
			this.taskDefaults.selectedDirectiveIds = this.taskDefaults.selectedDirectiveIds.filter((dId) => dId !== id);
		}
		this.save();
	}

	/** Rimette le direttive iniziali eliminate, senza toccare quelle presenti. */
	restoreFactoryDirectives() {
		this.removedDirectiveKeys = [];
		this.taskDirectives = sanitizeDirectivesCatalog(this.taskDirectives);
		this.save();
	}

	resetFactoryDirective(key: FactoryDirectiveKey) {
		const factory = getFactoryDirective(key);
		if (!factory) return;
		this.removedDirectiveKeys = this.removedDirectiveKeys.filter((k) => k !== key);
		const list = [...this.taskDirectives];
		const index = list.findIndex((d) => d.factoryKey === key || d.id === factory.id);
		if (index >= 0) {
			list[index] = {
				...factory,
				revision: (list[index].revision || 1) + 1
			};
		} else {
			list.push({ ...factory });
		}
		this.taskDirectives = sanitizeDirectivesCatalog(list, this.removedDirectiveKeys);
		this.save();
	}

	patchSuggestions(patch: Partial<SuggestionSettings>) {
		if (patch.maxDynamic !== undefined) {
			const val = typeof patch.maxDynamic === 'string' ? Number(patch.maxDynamic) : patch.maxDynamic;
			patch.maxDynamic = Number.isFinite(val) ? Math.min(3, Math.max(1, Math.round(val))) : DEFAULT_SETTINGS.suggestions.maxDynamic;
		}
		if (patch.timeoutMs !== undefined) {
			const val = typeof patch.timeoutMs === 'string' ? Number(patch.timeoutMs) : patch.timeoutMs;
			patch.timeoutMs = Number.isFinite(val) ? Math.min(60000, Math.max(5000, Math.round(val))) : DEFAULT_SETTINGS.suggestions.timeoutMs;
		}
		Object.assign(this.suggestions, patch);
		this.save();
	}

	patchGithub(patch: Partial<GithubSettings>) {
		Object.assign(this.github, patch);
		this.save();
	}

	upsertPromptSuggestion(suggestion: PromptSuggestion) {
		const list = [...this.promptSuggestions];
		const index = list.findIndex((s) => s.id === suggestion.id);
		if (index >= 0) {
			list[index] = {
				...suggestion,
				label: suggestion.label.trim().slice(0, 28),
				prompt: suggestion.prompt.trim()
			};
		} else {
			list.push({
				...suggestion,
				label: suggestion.label.trim().slice(0, 28),
				prompt: suggestion.prompt.trim()
			});
		}
		this.promptSuggestions = sanitizeSuggestionsCatalog(list);
		this.save();
	}

	deletePromptSuggestion(id: string) {
		const list = this.promptSuggestions.filter((s) => s.id !== id);
		this.promptSuggestions = sanitizeSuggestionsCatalog(list);
		this.save();
	}

	movePromptSuggestion(id: string, targetIndex: number) {
		const list = [...this.promptSuggestions];
		const index = list.findIndex((s) => s.id === id);
		if (index === -1) return;
		if (targetIndex === index || targetIndex < 0 || targetIndex >= list.length) return;
		const [moved] = list.splice(index, 1);
		list.splice(targetIndex, 0, moved);
		list.forEach((item, idx) => {
			item.order = (idx + 1) * 10;
		});
		this.promptSuggestions = sanitizeSuggestionsCatalog(list);
		this.save();
	}

	setPromptSuggestionHidden(id: string, hidden: boolean) {
		const list = this.promptSuggestions.map((s) =>
			s.id === id ? { ...s, hidden } : s
		);
		this.promptSuggestions = sanitizeSuggestionsCatalog(list);
		this.save();
	}

	resetPromptSuggestionToFactory(key: FactorySuggestionKey) {
		const factory = getFactorySuggestion(key);
		if (!factory) return;
		const list = [...this.promptSuggestions];
		const index = list.findIndex((s) => s.factoryKey === key || s.id === factory.id);
		if (index >= 0) {
			list[index] = {
				...list[index],
				label: factory.label,
				prompt: factory.prompt,
				factoryKey: factory.factoryKey
			};
		} else {
			list.push({ ...factory });
		}
		this.promptSuggestions = sanitizeSuggestionsCatalog(list);
		this.save();
	}

	setComposerLayout(layout: ComposerLayout | null) {
		this.composerLayout = layout ? sanitizeComposerLayout(layout) : null;
		this.save();
	}


	patchGeneral(patch: Partial<GeneralSettings>) {
		Object.assign(this.general, patch);
		if (patch.cacheWarming) {
			void invoke('set_cache_warming_setting', { mode: patch.cacheWarming }).catch((err) => {
				console.error('Failed to persist cache warming to config.yml:', err);
			});
		}
		this.save();
	}

	async setCacheWarming(mode: CacheWarmingMode) {
		this.general.cacheWarming = mode;
		this.save();
		try {
			await invoke('set_cache_warming_setting', { mode });
		} catch (error) {
			console.error('Failed to persist cache warming setting:', error);
		}
	}

	toggleSidebar(kind: 'git' | 'lab' = 'git') {
		if (kind === 'lab') {
			this.general.labSidebarCollapsed = !this.general.labSidebarCollapsed;
		} else {
			this.general.sidebarCollapsed = !this.general.sidebarCollapsed;
		}
		this.save();
	}

	cycleLayoutMode() {
		const order: LayoutMode[] = ['auto', 'horizontal', 'vertical'];
		const currIndex = order.indexOf(this.general.layoutMode);
		const next = order[(currIndex + 1) % order.length];
		this.patchGeneral({ layoutMode: next });
	}

	patchNotifications(patch: Partial<NotificationSettings>) {
		Object.assign(this.notifications, patch);
		this.save();
	}

	patchAccessibility(patch: Partial<AccessibilitySettings>) {
		Object.assign(this.accessibility, patch);
		this.save();
	}

	setModelsHidden(selectors: readonly string[], hidden: boolean) {
		const rest = this.hiddenModels.filter((id) => !selectors.includes(id));
		this.hiddenModels = hidden ? [...rest, ...selectors] : rest;
		this.save();
	}

	patchPerformance(patch: Partial<PerformanceSettings>) {
		if (patch.heavyCommands !== undefined) this.paceChanged = true;
		Object.assign(this.performance, patch);
		this.save();
	}

	/** Riporta ai default le preferenze mostrate in una pagina. */
	reset(section: ResettableSection) {
		const d = DEFAULT_SETTINGS;
		switch (section) {
			case 'general': {
				const { language, defaultSurface, closeWithQueuedTasks, browserPathInDesign, sidebarCollapsed, labSidebarCollapsed } = d.general;
				Object.assign(this.general, { language, defaultSurface, closeWithQueuedTasks, browserPathInDesign, sidebarCollapsed, labSidebarCollapsed });
				break;
			}
			case 'chat': {
				const { chatWidth, chatReveal, showInternalAgentMessages, defaultStreamingBehavior, steeringMode, followUpMode, interruptMode, cacheWarming } = d.general;
				Object.assign(this.general, { chatWidth, chatReveal, showInternalAgentMessages, defaultStreamingBehavior, steeringMode, followUpMode, interruptMode, cacheWarming });
				void invoke('set_cache_warming_setting', { mode: cacheWarming }).catch(() => {});
				break;
			}
			case 'appearance':
				Object.assign(this.general, { layoutMode: d.general.layoutMode, columnOrder: [...d.general.columnOrder] });
				Object.assign(this.appearance, {
					meterStyle: d.appearance.meterStyle,
					quotaChip: { ...d.appearance.quotaChip },
					quotaPopover: { ...d.appearance.quotaPopover }
				});
				this.accessibility = { ...d.accessibility };
				break;
			case 'notifications':
				this.notifications = { ...d.notifications, mutedProjects: [] };
				break;
			case 'capture':
				this.capture = { ...d.capture };
				this.notifyCaptureSync();
				break;
			case 'commands':
				this.composerLayout = null;
				break;
			case 'workspace':
				this.editor = { ...d.editor };
				this.terminal = { ...d.terminal };
				break;
			case 'projectBar':
				this.projectBar = { ...d.projectBar };
				break;
			case 'backgroundJobs':
				this.paceChanged = true;
				this.performance = { ...d.performance };
				break;
		}
		this.save();
	}
}

export const settingsStore = new SettingsStore();
setReducedMotionResolver(() => !settingsStore.accessibility.animations);
