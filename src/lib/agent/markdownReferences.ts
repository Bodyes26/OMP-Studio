// Riconoscimento dei riferimenti nelle risposte e nei messaggi (CMP-040..044).
// Modulo puro: nessun DOM, nessuno store, nessuna azione eseguita. Trasforma
// codespan, link e testo in riferimenti tipizzati; la navigazione vive in
// referenceNavigation.ts e i componenti decidono solo come mostrarli.

import type { SettingsSection } from '../settings/navigation.ts';
import { findFileMentions } from './fileMentionSyntax.ts';
import {
	findReferences,
	parseCompositeLocator,
	parseReference,
	parseSymbolLocator,
	type ReferenceKind as CanonicalReferenceKind
} from './referenceSyntax.ts';

export type SettingsSectionId = SettingsSection;

export type InlineReference =
	| {
			kind: 'file';
			path: string;
			startLine: number | null;
			endLine: number | null;
			label?: string;
			raw?: string;
	  }
	| {
			kind: 'preview';
			path: string | null;
			sessionId?: string;
			previewId?: string;
			label?: string;
			raw?: string;
	  }
	| { kind: 'commit'; hash: string; label?: string; raw?: string }
	| { kind: 'settings'; section: SettingsSectionId; label?: string; raw?: string }
	| {
			kind: 'symbol';
			path: string;
			name: string;
			line: number | null;
			label?: string;
			raw?: string;
	  }
	| {
			kind: 'reference';
			refKind: CanonicalReferenceKind;
			locator: string;
			label?: string;
			raw?: string;
	  };

export type InlineTextPart =
	| { type: 'text'; text: string }
	| { type: 'reference'; reference: InlineReference; raw: string };

const SETTINGS_ALIASES: Record<string, SettingsSectionId> = {
	general: 'general',
	generale: 'general',
	appearance: 'appearance',
	aspetto: 'appearance',
	accessibility: 'appearance',
	accessibilita: 'appearance',
	notifications: 'notifications',
	notifiche: 'notifications',
	companion: 'general',
	workspace: 'workspace',
	areadilavoro: 'workspace',
	projectbar: 'projectBar',
	barraprogetti: 'projectBar',
	barradeiprogetti: 'projectBar',
	tasks: 'tasks',
	taskdirettive: 'tasks',
	tasksdirettives: 'tasks',
	commands: 'commands',
	comandi: 'commands',
	suggestions: 'suggestions',
	suggerimenti: 'suggestions',
	backgroundjobs: 'backgroundJobs',
	processiinbackground: 'backgroundJobs',
	lavoriinbackground: 'backgroundJobs',
	doctor: 'doctor',
	studiodoctor: 'doctor',
	stats: 'stats',
	statistiche: 'stats',
	statistics: 'stats',
	models: 'roles',
	modelli: 'roles',
	modelliai: 'roles',
	aimodels: 'roles',
	devices: 'devices',
	dispositivi: 'devices',
	altreistanze: 'devices',
	otherinstances: 'devices',
	agentaccess: 'agentAccess',
	accessoagenti: 'agentAccess',
	github: 'github',
	roles: 'roles',
	ruoli: 'roles',
	providers: 'providers',
	provider: 'providers',
	freemodels: 'free',
	modelligratuiti: 'free',
	capture: 'capture',
	cattura: 'capture',
	chat: 'chat',
	assistant: 'assistant',
	assistente: 'assistant',
	editoreterminale: 'workspace',
	editorandterminal: 'workspace',
	updates: 'updates',
	aggiornamenti: 'updates',
	performance: 'backgroundJobs',
	prestazioni: 'backgroundJobs',
	usage: 'stats',
	usodistudio: 'stats'
};

// Etichette umane riconosciute dopo la freccia delle impostazioni. Sono
// volutamente esplicite: un titolo generico non deve aprire una sezione a caso.
const SETTINGS_LABELS: Array<{ raw: string; section: SettingsSectionId }> = [
	{ raw: 'Accessibilità', section: 'appearance' },
	{ raw: 'Accessibilita', section: 'appearance' },
	{ raw: 'Barra Progetti', section: 'projectBar' },
	{ raw: 'Barra dei Progetti', section: 'projectBar' },
	{ raw: 'Task & Direttive', section: 'tasks' },
	{ raw: 'Task e Direttive', section: 'tasks' },
	{ raw: 'Tasks & Directives', section: 'tasks' },
	{ raw: 'Processi in background', section: 'backgroundJobs' },
	{ raw: 'Lavori in background', section: 'backgroundJobs' },
	{ raw: 'Background jobs', section: 'backgroundJobs' },
	{ raw: 'Area di Lavoro', section: 'workspace' },
	{ raw: 'Studio Doctor', section: 'doctor' },
	{ raw: 'Altre istanze', section: 'devices' },
	{ raw: 'Other instances', section: 'devices' },
	{ raw: 'Accesso agenti', section: 'agentAccess' },
	{ raw: 'Agent access', section: 'agentAccess' },
	{ raw: 'Project Bar', section: 'projectBar' },
	{ raw: 'AI Models', section: 'roles' },
	{ raw: 'Models', section: 'roles' },
	{ raw: 'Modelli AI', section: 'roles' },
	{ raw: 'Modelli', section: 'roles' },
	{ raw: 'Appearance', section: 'appearance' },
	{ raw: 'Aspetto', section: 'appearance' },
	{ raw: 'Notifications', section: 'notifications' },
	{ raw: 'Notifiche', section: 'notifications' },
	{ raw: 'Suggestions', section: 'suggestions' },
	{ raw: 'Suggerimenti', section: 'suggestions' },
	{ raw: 'Commands', section: 'commands' },
	{ raw: 'Comandi', section: 'commands' },
	{ raw: 'Statistics', section: 'stats' },
	{ raw: 'Statistiche', section: 'stats' },
	{ raw: 'Devices', section: 'devices' },
	{ raw: 'Dispositivi', section: 'devices' },
	{ raw: 'General', section: 'general' },
	{ raw: 'Generale', section: 'general' },
	{ raw: 'Workspace', section: 'workspace' },
	{ raw: 'Companion', section: 'general' },
	{ raw: 'GitHub', section: 'github' },
	{ raw: 'Doctor', section: 'doctor' },
	{ raw: 'Modelli gratuiti', section: 'free' },
	{ raw: 'Free models', section: 'free' },
	{ raw: 'Editor e terminale', section: 'workspace' },
	{ raw: 'Editor and terminal', section: 'workspace' },
	{ raw: 'Uso di Studio', section: 'stats' },
	{ raw: 'Ruoli', section: 'roles' },
	{ raw: 'Roles', section: 'roles' },
	{ raw: 'Provider', section: 'providers' },
	{ raw: 'Cattura', section: 'capture' },
	{ raw: 'Capture', section: 'capture' },
	{ raw: 'Assistente', section: 'assistant' },
	{ raw: 'Assistant', section: 'assistant' },
	{ raw: 'Aggiornamenti', section: 'updates' },
	{ raw: 'Updates', section: 'updates' },
	{ raw: 'Prestazioni', section: 'backgroundJobs' },
	{ raw: 'Performance', section: 'backgroundJobs' }
];

function normalizeLabel(value: string): string {
	return value
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '');
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SETTINGS_LABEL_RE = new RegExp(
	`\\b(?:Impostazioni|Settings)\\s*(?:→|->|›|>)\\s*(${SETTINGS_LABELS.map((entry) => escapeRegExp(entry.raw)).join('|')})(?![A-Za-z0-9])`,
	// `g` obbligatorio: il ciclo `exec` avanza solo con lastIndex.
	'gi'
);

function isUniquePath(path: string): boolean {
	return /[\\/]/.test(path) || /^[A-Za-z]:/.test(path);
}

function stripWrapping(text: string): string {
	let value = text.trim();
	if (value.length >= 2 && value.startsWith('`') && value.endsWith('`')) {
		value = value.slice(1, -1).trim();
	}
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"') && !value.slice(1, -1).includes('"')) {
		value = value.slice(1, -1).trim();
	}
	return value;
}

function stripSentencePunctuation(text: string): string {
	return text.replace(/[.,;:!?)\]}>]+$/g, '');
}

function isPreviewPath(path: string): boolean {
	const clean = path.replace(/\\/g, '/').replace(/^\.\//, '');
	return /^proto\//i.test(clean) && /\.(?:html?|jsx|tsx)$/i.test(clean);
}

interface FileLocation {
	path: string;
	startLine: number | null;
	endLine: number | null;
}

function lineRangeFromText(text: string): { path: string; startLine: number | null; endLine: number | null } {
	let path = text;
	let startLine: number | null = null;
	let endLine: number | null = null;
	const setLines = (start: string | undefined, end?: string) => {
		const parsedStart = start ? Number.parseInt(start, 10) : NaN;
		if (Number.isFinite(parsedStart) && parsedStart > 0) startLine = parsedStart;
		const parsedEnd = end ? Number.parseInt(end, 10) : NaN;
		if (Number.isFinite(parsedEnd) && parsedEnd > 0) endLine = parsedEnd;
		if (startLine !== null && endLine !== null && endLine < startLine) endLine = startLine;
	};

	let match = /^(.*?)\s*\(lines?\s*(\d+)(?:\s*[-–—]\s*(\d+))?\)\s*$/i.exec(path);
	if (match) {
		path = match[1];
		setLines(match[2], match[3]);
		return { path, startLine, endLine };
	}
	match = /^(.*?)\s*[·•]\s*(?:riga|righe|line|lines)\s*(\d+)(?:\s*[-–—]\s*(\d+))?$/i.exec(path);
	if (match) {
		path = match[1];
		setLines(match[2], match[3]);
		return { path, startLine, endLine };
	}
	match = /^(.*?)#L(\d+)(?:\s*[-–—]\s*L?(\d+))?$/i.exec(path);
	if (match) {
		path = match[1];
		setLines(match[2], match[3]);
		return { path, startLine, endLine };
	}
	match = /^(.*?):(\d+)(?:[-–—](\d+))?(?::\d+)?$/.exec(path);
	if (match) {
		path = match[1];
		setLines(match[2], match[3]);
	}
	return { path, startLine, endLine };
}

function parseFileLocation(input: string, allowBare = false): FileLocation | null {
	let text = stripWrapping(input);
	if (!text) return null;
	if (text.startsWith('@') && !text.startsWith('@ref:')) {
		text = text.slice(1);
	}
	if (/^file:\/\//i.test(text)) {
		text = text.replace(/^file:\/\//i, '');
	}
	if (!text || text.includes('\0') || text.includes('\n') || text.includes('\r')) return null;
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null;
	if (/https?:\/\//i.test(text)) return null;

	const { path: rawPath, startLine, endLine } = lineRangeFromText(text);
	const path = rawPath.trim();
	if (!path) return null;
	if (/[\\/]$/.test(path)) return null;
	if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) return null;
	if (path.includes('://')) return null;
	if (!allowBare && !isUniquePath(path)) return null;
	return { path, startLine, endLine };
}

function parsePreviewLocation(locator: string, raw = ''): InlineReference | null {
	const text = stripWrapping(locator);
	if (!text) return null;
	const hash = text.lastIndexOf('#');
	if (hash > 0 && hash < text.length - 1) {
		const before = text.slice(0, hash);
		// Un percorso contiene slash o un'estensione: il prefisso di un
		// locator composto e' invece un id di sessione.
		if (!/[\\/]/.test(before) && !/\.[a-z0-9]{1,8}$/i.test(before)) {
			const composite = parseCompositeLocator(text);
			if (composite) {
				return {
					kind: 'preview',
					path: null,
					sessionId: composite.sessionId,
					previewId: composite.id,
					raw
				};
			}
		}
	}
	const location = parseFileLocation(text, true);
	if (!location) return null;
	return { kind: 'preview', path: location.path, raw };
}

function parsePreviewToken(input: string): InlineReference | null {
	const text = stripWrapping(input);
	const match = /^(?:preview|studio-preview):\/\/(.+)$/i.exec(text) ?? /^(?:preview|studio-preview):(.+)$/i.exec(text);
	if (!match) return null;
	return parsePreviewLocation(stripSentencePunctuation(match[1].trim()), input.trim());
}

function parseCommitToken(input: string): InlineReference | null {
	const text = stripSentencePunctuation(stripWrapping(input));
	const explicit =
		/^(?:commit|git):\/\/([0-9a-f]{7,40})$/i.exec(text) ??
		/^(?:commit|git)(?::|\s+)([0-9a-f]{7,40})$/i.exec(text);
	if (explicit) return { kind: 'commit', hash: explicit[1], raw: input.trim() };
	if (/^[0-9a-f]{7,40}$/i.test(text) && /[0-9]/.test(text) && /[a-f]/i.test(text)) {
		return { kind: 'commit', hash: text, raw: input.trim() };
	}
	return null;
}

function parseSettingsToken(input: string): InlineReference | null {
	const text = stripWrapping(input).trim();
	if (!text) return null;
	const arrow = /^(?:Impostazioni|Settings)\s*(?:→|->|›|>)\s*(.+)$/i.exec(text);
	if (arrow) {
		const section = SETTINGS_ALIASES[normalizeLabel(stripSentencePunctuation(arrow[1]))];
		if (section) return { kind: 'settings', section, raw: input.trim() };
	}
	const scheme = /^(?:settings?|impostazioni)(?:\/\/|:|\/)\s*(.+)$/i.exec(text);
	if (scheme) {
		const section = SETTINGS_ALIASES[normalizeLabel(stripSentencePunctuation(scheme[1]))];
		if (section) return { kind: 'settings', section, raw: input.trim() };
	}
	return null;
}

function parseFileOrPreview(input: string, allowBare: boolean): InlineReference | null {
	const location = parseFileLocation(input, allowBare);
	if (!location) return null;
	if (isPreviewPath(location.path)) {
		return { kind: 'preview', path: location.path };
	}
	return {
		kind: 'file',
		path: location.path,
		startLine: location.startLine,
		endLine: location.endLine
	};
}

/** Converte un token canonico `@ref:<kind>:<locator>` in un riferimento UI. */
export function inlineReferenceFromCanonical(
	kind: CanonicalReferenceKind | string,
	locator: string,
	raw?: string
): InlineReference {
	if (kind === 'file') {
		const location = parseFileLocation(locator, true);
		if (location) {
			return {
				kind: 'file',
				path: location.path,
				startLine: location.startLine,
				endLine: location.endLine,
				raw
			};
		}
	} else if (kind === 'preview') {
		const preview = parsePreviewLocation(locator, raw ?? '');
		if (preview) return preview;
	} else if (kind === 'commit') {
		if (/^[0-9a-f]{7,40}$/i.test(locator)) {
			return { kind: 'commit', hash: locator, raw };
		}
	} else if (kind === 'symbol') {
		const symbol = parseSymbolLocator(locator);
		if (symbol) {
			return {
				kind: 'symbol',
				path: symbol.path,
				name: symbol.name,
				line: symbol.line ?? null,
				raw
			};
		}
	}
	const known = kind as CanonicalReferenceKind;
	return { kind: 'reference', refKind: known, locator, raw };
}

function parseCanonicalToken(raw: string): InlineReference | null {
	const target = parseReference(raw);
	if (!target) return null;
	return inlineReferenceFromCanonical(target.kind, target.locator, raw);
}

/**
 * Un codespan contiene un comando o una coppia generica piu' spesso di un
 * percorso: spazi, metacaratteri shell e nomi senza estensione restano testo
 * copiabile (CMP-041, CMP-043).
 */
function isCodePath(path: string): boolean {
	if (/[\s|&;<>()$`"']/.test(path)) return false;
	return /\.[A-Za-z0-9_-]{1,10}$/.test(path);
}

/** Riconosce il contenuto di un codespan o di un percorso in backtick. */
export function parseInlineCodeReference(input: string): InlineReference | null {
	const text = stripWrapping(input);
	if (!text) return null;
	if (text.startsWith('@ref:')) return parseCanonicalToken(text);
	const preview = parsePreviewToken(text);
	if (preview) return preview;
	const commit = parseCommitToken(text);
	if (commit) return commit;
	const settings = parseSettingsToken(text);
	if (settings) return settings;
	const reference = parseFileOrPreview(text, false);
	if (!reference) return null;
	const path = reference.kind === 'file' || reference.kind === 'preview' ? reference.path : null;
	return path && isCodePath(path) ? reference : null;
}

/** Riconosce l'href (o il testo) di un link Markdown come riferimento locale. */
export function parseInlineLinkReference(href: string): InlineReference | null {
	let value = href.trim();
	if (!value || value.startsWith('#')) return null;
	try {
		value = decodeURIComponent(value);
	} catch {
		// Un href con percentuali non valide resta com'e'.
	}
	if (value.startsWith('@ref:')) return parseCanonicalToken(value);
	if (/^(?:preview|studio-preview):/i.test(value)) return parsePreviewToken(value);
	if (/^(?:commit|git):/i.test(value)) return parseCommitToken(value);
	if (/^(?:settings?|impostazioni)(?:\/\/|:|\/)/i.test(value)) return parseSettingsToken(value);
	if (/^file:\/\//i.test(value)) {
		return parseFileOrPreview(value.replace(/^file:\/\//i, ''), false);
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
	const settingsPhrase = parseSettingsToken(value);
	if (settingsPhrase) return settingsPhrase;
	return parseFileOrPreview(value, false);
}

interface Candidate {
	start: number;
	end: number;
	priority: number;
	reference: InlineReference;
	raw: string;
}

/**
 * Divide testo semplice in parti e riferimenti riconosciuti. Non interpreta
 * titoli nudi: solo token canonici, schemi espliciti, percorsi con cartella,
 * commit in forma esplicita e percorsi delle impostazioni conosciuti.
 */
export function splitInlineText(text: string): InlineTextPart[] {
	if (!text) return [];
	if (!/[@\\/]|preview|commit|settings|Impostazioni|Settings/i.test(text)) {
		return [{ type: 'text', text }];
	}
	const candidates: Candidate[] = [];

	for (const span of findReferences(text)) {
		const reference = inlineReferenceFromCanonical(span.kind, span.locator, span.raw);
		candidates.push({ start: span.start, end: span.end, priority: 0, reference, raw: span.raw });
	}

	const schemes: Array<{ re: RegExp; parse: (raw: string) => InlineReference | null }> = [
		{ re: /(?:preview|studio-preview):\/\/[^\s<>"'`]+/gi, parse: parsePreviewToken },
		{ re: /(?:commit|git):\/\/[0-9a-f]{7,40}\b/gi, parse: parseCommitToken },
		{ re: /(?:settings?|impostazioni):\/\/[a-zA-Z0-9_-]+/gi, parse: parseSettingsToken },
		{ re: /(?:settings?|impostazioni)[:\/](?!\/)[a-zA-Z0-9_-]+/gi, parse: parseSettingsToken }
	];
	for (const { re, parse } of schemes) {
		re.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = re.exec(text)) !== null) {
			const raw = stripSentencePunctuation(match[0]);
			const end = match.index + raw.length;
			const reference = parse(raw);
			if (reference) candidates.push({ start: match.index, end, priority: 1, reference, raw });
		}
	}

	SETTINGS_LABEL_RE.lastIndex = 0;
	let labelMatch: RegExpExecArray | null;
	while ((labelMatch = SETTINGS_LABEL_RE.exec(text)) !== null) {
		const reference = parseSettingsToken(labelMatch[0]);
		if (reference) {
			candidates.push({ start: labelMatch.index, end: labelMatch.index + labelMatch[0].length, priority: 1, reference, raw: labelMatch[0] });
		}
	}

	const commitProse = /\b(?:commit)\s+([0-9a-f]{7,40})\b/gi;
	let commitMatch: RegExpExecArray | null;
	while ((commitMatch = commitProse.exec(text)) !== null) {
		const hash = commitMatch[1];
		const hashStart = commitMatch.index + commitMatch[0].lastIndexOf(hash);
		const reference = parseCommitToken(hash);
		if (reference) {
			candidates.push({ start: hashStart, end: hashStart + hash.length, priority: 2, reference, raw: hash });
		}
	}

	for (const mention of findFileMentions(text)) {
		if (text.startsWith('@ref:', mention.start)) continue;
		if (!isUniquePath(mention.path)) continue;
		const location = parseFileLocation(mention.path, false);
		if (!location) continue;
		const reference: InlineReference = isPreviewPath(location.path)
			? { kind: 'preview', path: location.path }
			: { kind: 'file', path: location.path, startLine: location.startLine, endLine: location.endLine };
		candidates.push({ start: mention.start, end: mention.end, priority: 3, reference, raw: mention.raw });
	}

	// Percorsi completi scritti in prosa (con almeno una cartella): un nome
	// nudo resta testo perche' potrebbe essere omonimo (CMP-041).
	const prosePathRe =
		/(?<![\w:/@.-])((?:\.{1,2}[\\/]|[A-Za-z]:[\\/]|[\\/])?(?:[A-Za-z0-9_.\-\[\]]+[\\/])+[A-Za-z0-9_.\-\[\]]+\.[A-Za-z0-9_-]{1,10}(?::\d+(?:[-–—]\d+)?|#L\d+(?:[-–—]L?\d+)?)?)/g;
	let proseMatch: RegExpExecArray | null;
	while ((proseMatch = prosePathRe.exec(text)) !== null) {
		const raw = proseMatch[1];
		if (!raw) continue;
		const reference = parseFileOrPreview(raw, false);
		if (!reference) continue;
		candidates.push({ start: proseMatch.index, end: proseMatch.index + raw.length, priority: 4, reference, raw });
	}

	if (candidates.length === 0) return [{ type: 'text', text }];
	candidates.sort((a, b) => a.start - b.start || a.priority - b.priority || b.end - a.end);

	const parts: InlineTextPart[] = [];
	let cursor = 0;
	for (const candidate of candidates) {
		if (candidate.start < cursor) continue;
		if (candidate.start > cursor) parts.push({ type: 'text', text: text.slice(cursor, candidate.start) });
		parts.push({ type: 'reference', reference: candidate.reference, raw: candidate.raw });
		cursor = candidate.end;
	}
	if (cursor < text.length) parts.push({ type: 'text', text: text.slice(cursor) });
	return parts.length > 0 ? parts : [{ type: 'text', text }];
}

/** Etichetta breve per un percorso con riga o intervallo. */
export function fileReferenceRangeLabel(reference: { startLine: number | null; endLine: number | null }): string {
	if (reference.startLine === null) return '';
	const end = reference.endLine ?? reference.startLine;
	return end > reference.startLine ? `${reference.startLine}–${end}` : `${reference.startLine}`;
}
