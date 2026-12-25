// Riconoscimento locale e deterministico dei comandi del composer.
//
// Non chiama modelli: i comandi espliciti («salva come task», «programma
// l'invio al reset») e le opzioni iniziali devono funzionare anche senza
// assistente configurato (CMP-008) e senza rallentare l'invio ordinario.
// Il parser lavora all'inizio del testo o su frasi intere per non scambiare
// una citazione dentro una spiegazione con un comando (CMP-017).

export type RewriteLevel = 'A' | 'B' | 'C';

export interface TaskOptions {
	model?: string;
	thinking?: string;
	research?: boolean;
	branch?: string;
}

export interface TaskSeedIntent extends TaskOptions {
	text: string;
}

export type PromptIntentKind = 'none' | 'task' | 'schedule';

export interface ParsedPromptIntent {
	kind: PromptIntentKind;
	/** Comando esplicito ancorato all'inizio del testo. */
	command: boolean;
	original: string;
	/** Richiesta ripulita dai comandi e dalle clausole di configurazione. */
	body: string;
	seed: TaskSeedIntent;
	schedule?: { when: 'reset'; body: string };
	/** Segnali locali che consigliano il controllo intelligente (CMP-024). */
	signals: string[];
	rewrite: RewriteDirective | null;
}

export type RewriteDirective =
	| { kind: 'level'; level: RewriteLevel; body: string; matched: string }
	| { kind: 'bypass'; body: string; matched: string };

const MODEL_TOKEN = String.raw`(?:(?:claude(?:\s+code)?[\s-]+)?(?:opus|sonnet|haiku)(?:[\s.-]?\d+(?:\.\d+)?)?|gpt(?:[\s.-]?\d+(?:\.\d+)?)?|gemini(?:\s+\d+(?:\.\d+)?)?(?:\s+(?:pro|flash|ultra|nano))?|o[134](?:[\s-]?mini)?|deepseek[\w.-]*|qwen[\w.-]*|mistral[\w.-]*)`;

const MODEL_STRONG = new RegExp(
	String.raw`\b(?:usa(?:re)?|using|usando|modello|model)\s+(?:il\s+modello\s+|the\s+model\s+)?(${MODEL_TOKEN})(?:\s+(?:con|with)\s+(?:ragionamento|thinking|reasoning)\s+(?:molto\s+)?\w+)?`,
	'i'
);

// «con Opus» come opzione si accetta solo in coda o accanto al ragionamento:
// «confronta con Opus la risposta» resta una richiesta, non una configurazione.
const MODEL_WEAK = new RegExp(
	String.raw`\b(?:con|with)\s+(?:il\s+modello\s+|the\s+model\s+)?(${MODEL_TOKEN})(?=\s*(?:$|[,;.]|\s+(?:con|with)\s+(?:ragionamento|thinking|reasoning)\b))`,
	'i'
);

const MODEL_STANDALONE = new RegExp(
	String.raw`(?:^|[,;]\s*)(${MODEL_TOKEN})(?=\s*(?:[,;]|$))`,
	'i'
);

const THINKING_WORD = String.raw`(?:molto\s+alto|al\s+massimo|massimo|alto|medio|basso|minimo|spento|nessuno|off|minimal|low|medium|high|xhigh|max)`;

const THINKING_CLAUSE = new RegExp(
	String.raw`\b(?:con\s+)?(?:ragionamento|thinking|reasoning|pensiero|sforzo(?:\s+di\s+ragionamento)?)\s+(?:livello\s+)?(${THINKING_WORD})\b`,
	'i'
);

const THINKING_VERB = new RegExp(
	String.raw`\bragiona(?:re)?\s+(?:in\s+modo\s+)?(?:molto\s+)?(${THINKING_WORD})\b`,
	'i'
);

const RESEARCH_SIGNAL =
	/\b(?:ricerca\s+(?:online|web|su\s+internet)|(?:fai|fare)\s+una\s+ricerca|(?:cerca|cercare|ricerca)\s+online|search\s+online|web\s*search|ricerca\s+web)\b/i;

const BRANCH_NAMED = new RegExp(
	String.raw`\b(?:(?:su(?:l)?|nel|sul|sulla)\s+|(?:crea(?:re)?|apri(?:re)?|usa(?:re)?)\s+(?:un\s+|il\s+|una\s+)?(?:nuovo\s+)?|lavora(?:re)?\s+su(?:l)?\s+)(?:ramo|branch)\s+([\w./-]+)`,
	'i'
);

const BRANCH_CONFIG = new RegExp(
	String.raw`(?:^|[,;]\s*)(?:ramo|branch)\s+([\w./-]+)`,
	'i'
);

const BRANCH_QUOTED = /\b(?:(?:su(?:l)?|nel|sul|sulla)\s+)?(?:ramo|branch)\s+[`'"“]([^`'"”]+)[`'"”]/i;

const BRANCH_NEW = /\b(?:su\s+)?(?:un\s+)?(?:nuovo|nuova|altro|altra|new|another)\s+(?:ramo|branch)(?:\s+([\w./-]+))?/i;

const TASK_PREFIX = new RegExp(
	String.raw`^(?:(?:per\s+favore|ok|va\s+bene|allora|please)[,\s]+)*(?:salva(?:mi|lo|la)?\s+(?:(?:come|in)\s+)?(?:(?:un|una|il|la)\s+)?(?:(?:nuovo|nuova)\s+)?(?:task|attivita|attività)|(?:crea|prepara|aggiungi|metti|fai|genera)(?:mi|lo|la)?\s+(?:(?:un|una|il|la)\s+)?(?:(?:nuovo|nuova)\s+)?(?:task|attivita|attività)|(?:nuovo|nuova)\s+(?:task|attivita|attività)|(?:save|create|prepare|add|make)\s+(?:this\s+|it\s+)?(?:as\s+)?(?:(?:a|the)\s+)?(?:(?:new)\s+)?task|new\s+task)(?=\s|$|[,;:.!?\-–—])`,
	'i'
);

const TASK_BARE = /^(?:task)(?=\s*(?:[,;:.!?\-–—]|$)|(?:\s+(?:al\s+reset|at\s+reset|con|with|su|per|usa|modello|model|ragionamento|thinking|branch|ramo|ricerca|online|web)\b))/i;

const SCHEDULE_PREFIX = new RegExp(
	String.raw`^(?:(?:per\s+favore|ok|va\s+bene|allora|please)[,\s]+)*(?:(?:programma(?:mi|lo|la)?|pianifica(?:mi)?)\s+(?:(?:l['’\s]?invio|invio|il\s+messaggio|questo\s+messaggio)\s+)?(?:al|al\s+prossimo|dopo\s+il|per\s+il)\s+reset|(?:invia(?:mi)?|manda(?:mi)?)\s+(?:questo\s+messaggio\s+)?al\s+reset|invio\s+al\s+reset|(?:schedule|send|queue)\s+(?:(?:this|the)\s+)?(?:message\s+)?(?:at|for|on)\s+(?:the\s+)?reset)\b`,
	'i'
);

const META_EXPLANATION =
	/^\s*(?:non\s+(?:funziona|serve|significa|esiste)|serve\s+a|significa\b|vuol\s+dire\b|è\b|e'\b|funziona\b)/i;

/** Spazio e separatori iniziali dopo un comando. */
function trimSeparators(value: string): string {
	return value.replace(/^[\s,;:.!?\-–—]+/, '').trim();
}

/** Pulisce virgole e spazi rimasti dopo aver tolto una clausola. */
function cleanupClauses(value: string): string {
	return value
		.replace(/[ \t]{2,}/g, ' ')
		.replace(/\s+([,.;:!?])/g, '$1')
		.replace(/([,;])\s*(?=[,;])/g, '')
		.replace(/^\s*[,;:.\-–—]+\s*/g, '')
		.replace(/\s*[,;:.\-–—]+\s*$/g, '')
		.replace(/\s*\n\s*\n+/g, '\n\n')
		.trim();
}

function stripSpan(value: string, match: RegExpExecArray): string {
	const before = value.slice(0, match.index);
	const after = value.slice(match.index + match[0].length);
	return cleanupClauses(`${before}${after}`);
}

function mapThinking(word: string): string {
	const normalized = word.trim().toLowerCase().replace(/\s+/g, ' ');
	if (normalized === 'molto alto' || normalized === 'al massimo') return 'xhigh';
	if (normalized === 'massimo' || normalized === 'max') return 'max';
	if (normalized === 'alto' || normalized === 'high') return 'high';
	if (normalized === 'medio' || normalized === 'medium') return 'medium';
	if (normalized === 'basso' || normalized === 'low') return 'low';
	if (normalized === 'minimo' || normalized === 'minimal') return 'minimal';
	return 'off';
}

/** Opzioni di richiesta lette dal testo, senza modificarlo. */
export function extractTaskOptions(text: string): TaskOptions {
	const modelMatch = MODEL_STRONG.exec(text) ?? MODEL_WEAK.exec(text) ?? MODEL_STANDALONE.exec(text);
	const thinkingMatch = THINKING_CLAUSE.exec(text) ?? THINKING_VERB.exec(text);
	const branchQuoted = BRANCH_QUOTED.exec(text);
	const branchNamed = branchQuoted ? null : BRANCH_NAMED.exec(text) ?? BRANCH_CONFIG.exec(text);
	const newBranchMatch = BRANCH_NEW.exec(text);
	const namedBranch =
		branchQuoted?.[1]?.trim() || branchNamed?.[1]?.trim() || newBranchMatch?.[1]?.trim();
	const branchStop: Record<string, true> = {
		nuovo: true,
		nuova: true,
		altro: true,
		altra: true,
		un: true,
		uno: true,
		una: true,
		il: true,
		lo: true,
		la: true,
		i: true,
		gli: true,
		le: true,
		di: true,
		del: true,
		della: true,
		al: true,
		alla: true,
		per: true,
		con: true,
		e: true,
		o: true,
		da: true,
		su: true,
		new: true,
		another: true,
		qualsiasi: true,
		qualunque: true,
		generico: true,
		generica: true
	};
	const explicitBranch = namedBranch && !branchStop[namedBranch.toLowerCase()] ? namedBranch : undefined;
	const newBranch = !explicitBranch && newBranchMatch !== null;
	return {
		model: modelMatch?.[1]?.trim() || undefined,
		thinking: thinkingMatch?.[1]?.trim() ? mapThinking(thinkingMatch[1]) : undefined,
		research: RESEARCH_SIGNAL.test(text) ? true : undefined,
		branch: explicitBranch ?? (newBranch ? 'new' : undefined)
	};
}

/** Segnali locali osservati nel testo per decidere se avviare il controllo. */
export function promptSignals(text: string): string[] {
	const signals: string[] = [];
	if (TASK_PREFIX.test(text.trimStart()) || TASK_BARE.test(text.trimStart())) signals.push('task');
	if (SCHEDULE_PREFIX.test(text.trimStart())) signals.push('schedule');
	if (/\bal\s+reset\b/i.test(text)) signals.push('reset');
	if (/\b(?:ramo|branch)\b/i.test(text)) signals.push('branch');
	if (new RegExp(String.raw`\b${MODEL_TOKEN}\b`, 'i').test(text)) signals.push('model');
	if (/\b(?:ragionamento|thinking|reasoning|ragiona)\b/i.test(text)) signals.push('thinking');
	if (RESEARCH_SIGNAL.test(text)) signals.push('research');
	if (parseRewriteDirective(text)) signals.push('rewrite');
	return signals;
}

/** Rimuove dal corpo di un task le clausole di configurazione riconosciute. */
function cleanTaskBody(body: string, options: TaskOptions): string {
	let cleaned = body;
	if (options.model) {
		const clause = MODEL_STRONG.exec(cleaned) ?? MODEL_WEAK.exec(cleaned);
		if (clause) cleaned = stripSpan(cleaned, clause);
		const standalone = MODEL_STANDALONE.exec(cleaned);
		if (standalone) cleaned = stripSpan(cleaned, standalone);
	}
	if (options.thinking) {
		const thinkingClause = THINKING_CLAUSE.exec(cleaned) ?? THINKING_VERB.exec(cleaned);
		if (thinkingClause) cleaned = stripSpan(cleaned, thinkingClause);
	}
	if (options.branch) {
		const branchClause =
			BRANCH_QUOTED.exec(cleaned) ??
			BRANCH_NAMED.exec(cleaned) ??
			BRANCH_CONFIG.exec(cleaned) ??
			BRANCH_NEW.exec(cleaned);
		if (branchClause) cleaned = stripSpan(cleaned, branchClause);
	}
	let result = cleanupClauses(cleaned);
	if (result !== body) result = result.replace(/^(?:e|ed|poi|and)\s+/i, '');
	return result;
}

// Frasi di riscrittura: solo forme esplicite, cosi' «migliora il login» resta
// una richiesta normale. Il comando puo' stare all'inizio (con separatore) o
// alla fine del testo; il livello vale per il solo invio e non tocca le
// preferenze salvate (CMP-052).
const REWRITE_BYPASS = /^(?:manda(?:lo)?\s+(?:cos[iì]|così)|invia(?:lo)?\s+(?:cos[iì]|così)|senza\s+riscrittura|cos[iì]\s+com['’]?[eè]|send\s+as\s+is|without\s+rewrit(?:e|ing))(?=\s|$|[,;:.!?\-–—])/i;
const REWRITE_C =
	/^(?:(?:migliora(?:lo)?|riscrivi(?:lo)?|potenzia(?:lo)?)\s+(?:al\s+massimo|il\s+pi[uù]\s+possibile|tantissimo|a\s+fondo|molto)|potenzia(?:lo)?|versione\s+potenziata|(?:improve|rewrite|enhance)(?:\s+(?:it|this))?\s+(?:as\s+much\s+as\s+possible|to\s+the\s+max|fully|max)|enhance)(?=\s|$|[,;:.!?\-–—])/i;
const REWRITE_A = /^(?:(?:ripulisci(?:lo)?|correggi\s+solo\s+il\s+dettato)(?:\s+(?:soltanto|solo|e\s+basta))?|clean\s+up(?:\s+(?:only|just))?)(?=\s|$|[,;:.!?\-–—])/i;
const REWRITE_B = /^(?:migliora(?:lo)?|improve)(?=\s|$|[,;:.!?\-–—])/i;

// Omit distribuito sui membri: un Omit diretto sull'unione perderebbe il discriminante.
type DirectiveHead = RewriteDirective extends infer D ? (D extends unknown ? Omit<D, 'body'> : never) : never;

function matchRewritePrefix(value: string): { directive: DirectiveHead; rest: string } | null {
	const trimmed = value.trim();
	const candidates: Array<{ re: RegExp; make: (matched: string) => DirectiveHead }> = [
		{ re: REWRITE_BYPASS, make: (matched) => ({ kind: 'bypass', matched }) },
		{ re: REWRITE_C, make: (matched) => ({ kind: 'level', level: 'C', matched }) },
		{ re: REWRITE_A, make: (matched) => ({ kind: 'level', level: 'A', matched }) },
		{ re: REWRITE_B, make: (matched) => ({ kind: 'level', level: 'B', matched }) }
	];
	for (const candidate of candidates) {
		const match = candidate.re.exec(trimmed);
		if (!match) continue;
		return { directive: candidate.make(match[0]), rest: trimmed.slice(match[0].length) };
	}
	return null;
}

/**
 * Direttiva di riscrittura esplicita.
 * - Testo uguale al comando: `body` vuoto, agisce sulla bozza corrente.
 * - Comando seguito da separatore forte o newline: il resto e' il corpo.
 * - Comando in coda dopo separatore forte o newline: il corpo e' cio' che precede.
 */
export function parseRewriteDirective(text: string): RewriteDirective | null {
	const trimmed = text.trim();
	if (!trimmed) return null;
	const leading = matchRewritePrefix(trimmed);
	if (leading) {
		const rest = leading.rest.trim();
		if (!rest) return { ...leading.directive, body: '' };
		if (/^[:;\n\-–—]/.test(leading.rest)) {
			return { ...leading.directive, body: trimSeparators(rest) };
		}
		// Senza separatore il comando e' valido solo se il resto comincia con
		// una lettera maiuscola o se il comando e' una frase completa.
		if (/^[,.]/.test(leading.rest)) {
			return { ...leading.directive, body: trimSeparators(rest) };
		}
		return null;
	}
	// Comando in coda su una riga separata o dopo punto e virgola.
	const tailMatch = /^(.*?)(?:\n|;)\s*((?:manda(?:lo)?\s+(?:cos[iì]|così)|invia(?:lo)?\s+(?:cos[iì]|così)|senza\s+riscrittura|cos[iì]\s+com['’]?[eè]|send\s+as\s+is|without\s+rewrit(?:e|ing)|(?:migliora(?:lo)?|riscrivi(?:lo)?|potenzia(?:lo)?)\s+(?:al\s+massimo|il\s+pi[uù]\s+possibile|tantissimo|a\s+fondo|molto)|potenzia(?:lo)?|versione\s+potenziata|(?:ripulisci(?:lo)?|correggi\s+solo\s+il\s+dettato)(?:\s+(?:soltanto|solo|e\s+basta))?|migliora(?:lo)?|(?:improve|rewrite|enhance)(?:\s+(?:it|this))?\s+(?:as\s+much\s+as\s+possible|to\s+the\s+max|fully|max)|enhance|clean\s+up(?:\s+(?:only|just))?|improve))\s*[.!?]*\s*$/is.exec(trimmed);
	if (tailMatch) {
		const rest = tailMatch[2].trim();
		const parsed = matchRewritePrefix(rest);
		if (parsed && !parsed.rest.trim()) {
			return { ...parsed.directive, body: tailMatch[1].replace(/[\s;]+$/, '').trim() };
		}
	}
	return null;
}

/** Interpreta il testo del composer senza chiamare modelli. */
export function parsePromptIntent(input: string): ParsedPromptIntent {
	const original = input;
	const trimmed = input.trim();
	const baseSeed: TaskSeedIntent = { text: trimmed };
	const signals = promptSignals(trimmed);
	const rewrite = parseRewriteDirective(trimmed);
	const empty: ParsedPromptIntent = {
		kind: 'none',
		command: false,
		original,
		body: trimmed,
		seed: baseSeed,
		signals,
		rewrite
	};
	if (!trimmed) return empty;

	// Un comando seguito da una spiegazione («Salva come task non funziona»)
	// resta testo normale: solo un comando seguito dal lavoro e' un comando.
	const taskMatch = TASK_PREFIX.exec(trimmed) ?? TASK_BARE.exec(trimmed);
	if (taskMatch) {
		const rest = trimmed.slice(taskMatch[0].length);
		if (!META_EXPLANATION.test(rest)) {
			const rawBody = trimSeparators(rest);
			const options = extractTaskOptions(rawBody);
			const body = cleanTaskBody(rawBody, options);
			const seed: TaskSeedIntent = { text: body, ...options };
			return {
				kind: 'task',
				command: true,
				original,
				body,
				seed,
				signals,
				rewrite: null
			};
		}
	}

	const scheduleMatch = SCHEDULE_PREFIX.exec(trimmed);
	if (scheduleMatch) {
		const rest = trimmed.slice(scheduleMatch[0].length);
		if (!META_EXPLANATION.test(rest)) {
			const body = cleanupClauses(trimSeparators(rest));
			return {
				kind: 'schedule',
				command: true,
				original,
				body,
				seed: { text: body },
				schedule: { when: 'reset', body },
				signals,
				rewrite: null
			};
		}
	}

	// Anche fuori comando le opzioni restano disponibili in lettura: il
	// chiamante decide se usarle per il controllo o per il seed.
	return {
		...empty,
		seed: { text: trimmed, ...extractTaskOptions(trimmed) }
	};
}

/** Vero quando il testo merita il controllo intelligente (CMP-023/024). */
export function shouldCheckPrompt(text: string, parsed = parsePromptIntent(text)): boolean {
	const trimmed = text.trim();
	if (!trimmed) return false;
	if (trimmed.length > LONG_MESSAGE_CHARS) return true;
	if (parsed.command) return true;
	return parsed.signals.some((signal) => signal !== 'rewrite');
}

/** Testo oltre il quale vale la pena classificare anche senza segnali locali. */
export const LONG_MESSAGE_CHARS = 150;

/** Chiave stabile per cache e riuso (contenuto + contesto). */
export function promptCacheKey(parts: {
	projectId: string;
	machineId: string;
	kind: 'classify' | 'rewrite';
	text: string;
	model: string;
	fallback: string;
	level?: RewriteLevel;
}): string {
	return [
		parts.kind,
		parts.projectId,
		parts.machineId,
		parts.model,
		parts.fallback,
		parts.level ?? '',
		parts.text
	].join('\u0000');
}
