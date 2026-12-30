// Scelta della vista per una tabella in chat (GRA-026/GRA-027).
// Regole locali prudenti: senza una risposta del modello si restituisce una
// vista solo quando la forma è chiara, altrimenti null (griglia).
// Con una risposta (lettera D/L/C/E/K/V/G o nome della vista) si verifica la
// compatibilità strutturale con la vista richiesta; se non regge, griglia.

export type TableView =
	| 'grid'
	| 'description'
	| 'questions'
	| 'jobs'
	| 'checks'
	| 'shortcuts'
	| 'comparison'
	| 'changes'
	| 'shares';

const clean = (s: string): string =>
	String(s)
		.replace(/[*`]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '');

const NAME_HEADER =
	/^(?:nome|voce|voci|contenuto|contenuti|elemento|elementi|tabella|tabelle|sezione|sezioni|categoria|categorie|sorgente|fonti|fonte|file|cartella|modulo|risorsa|risorse|operazione|operazioni|modifica|modifiche|parametro|parametri|impostazione|impostazioni|opzione|opzioni|chiave|chiavi|azione|azioni|name|item|items|content|table|tables|section|sections|category|categories|source|folder|module|resource|operation|operations|change|changes|parameter|parameters|setting|settings|option|options|key|keys|action|actions)$/;

const QUOTA_HEADER =
	/^(?:quota|quote|quota percentuale|quota %|percentuale|percentuale %|%|share|shares|percentage|percent)$/;

const BEFORE_HEADER =
	/^(?:prima|prima di|prima del|valore prima|valore iniziale|iniziale|precedente|attuale|old|before|da|from|previous|initial)$/;
const AFTER_HEADER =
	/^(?:dopo|dopo di|dopo il|valore dopo|valore finale|finale|nuovo|new|after|a|to|next|final|risultante)$/;

const ID_HEADER =
	/^(?:id|id\.|identificativo|task|task id|requisito|requisiti|ticket|issue|issues|codice|code|lavoro|lavori|intervento|interventi|job|jobs|pr|mr|riferimento|rif)$/;
const ID_VALUE = /^#?(?:[a-z]{1,12}[-_ ]?)?\d+(?:[–/_.-][a-z0-9]+)*$/i;
const DATE_VALUE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/;

const CHECK_HEADER =
	/^(?:controllo|controlli|verifica|verifiche|check|checks|test|tests|prova|prove|requisito|requisiti|voce|voci|item|items|condizione|condizioni|aspetto|aspetti|attivita|step|passo|passi)$/;
const OUTCOME_HEADER = /^(?:esito|esiti|risultato|risultati|stato|stati|status|result|results|outcome|outcomes)$/;
const OUTCOME_VALUE =
	/^(?:✅|❌|✓|✗|✔|✘|⚠️?|🟢|🔴|🟡|(?:ok|okay|ko|pass|passed|passato|passati|superato|superati|fail|failed|fallito|falliti|warn|warning|attenzione|skip|skipped|saltato|saltati|parziale|parziali|partial|pulito|pubblicato|pubblicati|success|successo|riuscito|riusciti|errore|error|errori|incluso|inclusi|escluso|esclusi|misto|misti|mixed|todo|da fare|in corso|done|fatto|fatti|completato|completati|completed|aperto|aperti|chiuso|chiusi|attivo|attivi|inattivo|n\/a|nd|n\.d\.|si|no|yes|true|false)(?:$|\b)|\d+\s+(?:superati|passati|falliti|saltati|eseguiti|ok|ko)\b)/;

const SHORTCUT_KEY_HEADER =
	/^(?:tasto|tasti|scorciatoia|scorciatoie|comando|comandi|chiave|chiavi|combinazione|combinazioni|acceleratore|acceleratori|hotkey|hotkeys|shortcut|shortcuts|key|keys|binding|bindings)$/;
const SHORTCUT_ACTION_HEADER =
	/^(?:azione|azioni|funzione|funzioni|comando|comandi|operazione|operazioni|effetto|effetti|significato|cosa fa|descrizione|scopo|risultato|action|actions|function|functions|command|commands|effect|effects|meaning|description|purpose|behavior|behaviour|what it does)$/;
const CHORD_KEY = /^[a-z0-9?]+(?:\s*\+\s*[a-z0-9?]+)+$/;
const SPECIAL_KEY =
	/^(?:f(?:[1-9]|1[0-2])|esc|escape|enter|return|invio|tab|space|spazio|backspace|canc|delete|del|home|end|ins|insert|pgup|pgdn|pageup|pagedown|up|down|left|right|→|←|↑|↓|⇥|⌫|⌦|⎋|⏎|↵)$/;

const QUESTION_HEADER = /^(?:domanda|domande|questione|questioni|quesito|quesiti|question|questions|dubbio|dubbi)$/;

const DESC_HEADER =
	/^(?:cosa(?:\b|\s)|come(?:\b|\s)|significato\b|descrizione\b|spiegazione\b|azione\b|effetto\b|comportamento\b|funzione\b|responsabilita\b|scopo\b|uso\b|utilizzo\b|note\b|dettagli\b|definizione\b|che cos'?e\b|what(?:\b|\s)|how(?:\b|\s)|meaning\b|definition\b|description\b|action\b|effect\b|behaviou?r\b|function\b|purpose\b|usage\b|role\b|details\b)/;

const PRO_HEADER =
	/^(?:pro|pros|vantaggio|vantaggi|beneficio|benefici|benefit|benefits|plus|punto di forza|punti di forza|positivo|positivi|advantage|advantages)$/;
const CON_HEADER =
	/^(?:contro|limite|limiti|limitation|limitations|svantaggio|svantaggi|rischio|rischi|drawback|drawbacks|cons|minus|punto debole|punti deboli|negativo|negativi|downside|downsides)$/;

const ANSWER_MAP: Record<string, TableView> = {
	d: 'description',
	descrizione: 'description',
	description: 'description',
	l: 'jobs',
	lavori: 'jobs',
	interventi: 'jobs',
	jobs: 'jobs',
	c: 'comparison',
	confronto: 'comparison',
	comparison: 'comparison',
	e: 'checks',
	esiti: 'checks',
	checks: 'checks',
	k: 'shortcuts',
	scorciatoie: 'shortcuts',
	shortcuts: 'shortcuts',
	v: 'changes',
	variazioni: 'changes',
	valori: 'changes',
	changes: 'changes',
	g: 'grid',
	griglia: 'grid',
	grid: 'grid',
	shares: 'shares',
	quote: 'shares',
	quota: 'shares',
	questions: 'questions',
	domande: 'questions'
};

interface Table {
	header: string[];
	rows: string[][];
}

function normalizeTable(header: string[], rows: string[][]): Table | null {
	if (!Array.isArray(header) || !Array.isArray(rows)) return null;
	const n = header.length;
	if (n < 2 || rows.length === 0) return null;
	const h = header.map(clean);
	if (h.some(cell => cell.length === 0)) return null;
	if (rows.some(row => !Array.isArray(row) || row.length !== n)) return null;
	const data = rows.map(row => row.map(clean));
	if (data.some(row => row.every(cell => cell.length === 0))) return null;
	return { header: h, rows: data };
}

interface Amount {
	value: number;
	unit: string;
}

function parseAmount(raw: string): Amount | null {
	const text = clean(raw);
	const match = /^([+-]?\d+(?:[.,]\d+)?)\s*([a-z%µ/]+)?$/i.exec(text);
	if (!match) return null;
	const value = Number(match[1].replace(',', '.'));
	if (!Number.isFinite(value)) return null;
	return { value, unit: (match[2] ?? '').toLowerCase() };
}

function comparablePair(before: string, after: string): boolean {
	const a = parseAmount(before);
	const b = parseAmount(after);
	return a !== null && b !== null && a.unit === b.unit && a.unit !== '%';
}

/**
 * Variazione percentuale tra due valori nella stessa unità.
 * Restituisce null se non confrontabili, se la base è zero o se si tratterebbe
 * di una variazione tra percentuali.
 */
export function changePercent(before: string, after: string): number | null {
	const a = parseAmount(before);
	const b = parseAmount(after);
	if (!a || !b) return null;
	if (a.unit !== b.unit || a.unit === '%') return null;
	if (a.value === 0) return null;
	const raw = ((b.value - a.value) / Math.abs(a.value)) * 100;
	const rounded = Math.round(raw * 10) / 10;
	return Object.is(rounded, -0) ? 0 : rounded;
}

function percentValue(cell: string): number | null {
	const match = /^(\d+(?:[.,]\d+)?)\s*%$/.exec(cell);
	if (!match) return null;
	const value = Number(match[1].replace(',', '.'));
	return Number.isFinite(value) && value <= 100 ? value : null;
}

function looksLikeShortcut(cell: string): boolean {
	if (!cell || cell.length > 24) return false;
	if (cell.length === 1) return true;
	if (CHORD_KEY.test(cell)) return true;
	if (/[⌘⌃⌥⇧]./.test(cell)) return true;
	if (SPECIAL_KEY.test(cell)) return true;
	return false;
}

function outcomeColumn(header: string[], rows: string[][]): { outcome: number; check: number } | null {
	const oi = header.findIndex(cell => OUTCOME_HEADER.test(cell));
	if (oi < 0) return null;
	if (!rows.every(row => row[oi].length > 0)) return null;
	const ci = header.findIndex((cell, i) => i !== oi && CHECK_HEADER.test(cell));
	if (ci >= 0) return rows.every(row => row[ci].length > 0) ? { outcome: oi, check: ci } : null;
	const ratio = rows.filter(row => OUTCOME_VALUE.test(row[oi])).length / rows.length;
	return header.length === 2 && ratio >= 0.6 ? { outcome: oi, check: oi === 0 ? 1 : 0 } : null;
}

function isShares(header: string[], rows: string[][]): boolean {
	if (header.length !== 3) return false;
	if (!NAME_HEADER.test(header[0]) || !QUOTA_HEADER.test(header[2])) return false;
	return rows.every(([name, count, pct]) =>
		name.length > 0 && /^\d+$/.test(count) && percentValue(pct) !== null
	);
}

function isChanges(header: string[], rows: string[][]): boolean {
	if (header.length !== 3) return false;
	if (!NAME_HEADER.test(header[0]) || !BEFORE_HEADER.test(header[1]) || !AFTER_HEADER.test(header[2])) return false;
	return rows.every(([name, before, after]) =>
		name.length > 0 && before.length > 0 && after.length > 0 && comparablePair(before, after)
	);
}

function isShortcuts(header: string[], rows: string[][]): boolean {
	if (header.length !== 2) return false;
	if (!SHORTCUT_KEY_HEADER.test(header[0]) || !SHORTCUT_ACTION_HEADER.test(header[1])) return false;
	return rows.every(([key, action]) => looksLikeShortcut(key) && action.length > 0);
}

function isQuestions(header: string[], rows: string[][]): boolean {
	if (header.length !== 2) return false;
	const questionHeader = QUESTION_HEADER.test(header[0]);
	return rows.every(([question, answer]) => {
		if (answer.length === 0 || !question.endsWith('?')) return false;
		if (question === '?') return questionHeader;
		return !looksLikeShortcut(question);
	});
}

function isJobs(header: string[], rows: string[][]): boolean {
	if (header.length < 2) return false;
	if (!ID_HEADER.test(header[0])) return false;
	return rows.every(
		row => ID_VALUE.test(row[0]) && !DATE_VALUE.test(row[0]) && row.slice(1).some(cell => cell.length > 0)
	);
}

function isChecks(header: string[], rows: string[][]): boolean {
	if (header.length < 2) return false;
	return outcomeColumn(header, rows) !== null;
}

function isComparison(header: string[], rows: string[][]): boolean {
	if (header.length < 3) return false;
	if (PRO_HEADER.test(header[0]) || CON_HEADER.test(header[0])) return false;
	const rest = header.slice(1);
	if (!rest.some(cell => PRO_HEADER.test(cell)) || !rest.some(cell => CON_HEADER.test(cell))) return false;
	return rows.every(row => row.every(cell => cell.length > 0));
}

function isDescription(header: string[], rows: string[][]): boolean {
	if (header.length !== 2 || !DESC_HEADER.test(header[1])) return false;
	if (rows.every(([term]) => looksLikeShortcut(term))) return false;
	let longer = 0;
	for (const [term, description] of rows) {
		if (!term || !description || term.length > 90) return false;
		if (parseAmount(description) !== null) return false;
		if (description.length > term.length) longer++;
	}
	return longer / rows.length >= 0.6;
}

function compatible(view: TableView, header: string[], rows: string[][]): boolean {
	const n = header.length;
	const complete = (row: string[]) => row.every(cell => cell.length > 0);
	switch (view) {
		case 'grid':
			return true;
		case 'shares':
			return (
				n === 3 &&
				rows.every(([name, count, pct]) => name.length > 0 && /^\d+$/.test(count) && percentValue(pct) !== null)
			);
		case 'changes':
			return (
				n === 3 &&
				rows.every(([name, before, after]) =>
					name.length > 0 && before.length > 0 && after.length > 0 && comparablePair(before, after)
				)
			);
		case 'description':
		case 'questions':
		case 'shortcuts':
			return n === 2 && rows.every(complete);
		case 'jobs':
			return n >= 2 && rows.every(row => row[0].length > 0 && row.slice(1).some(cell => cell.length > 0));
		case 'checks':
			return n >= 2 && (outcomeColumn(header, rows) !== null || hasOutcomeColumn(header, rows));
		case 'comparison':
			return (
				n >= 2 &&
				rows.every(row => row[0].length > 0 && row.slice(1).some(cell => cell.length > 0))
			);
	}
}

function hasOutcomeColumn(header: string[], rows: string[][]): boolean {
	if (header.length < 2) return false;
	for (let j = 0; j < header.length; j++) {
		if (!rows.every(row => row[j].length > 0)) continue;
		const ratio = rows.filter(row => OUTCOME_VALUE.test(row[j])).length / rows.length;
		if (OUTCOME_HEADER.test(header[j]) || ratio >= 0.8) return true;
	}
	return false;
}

function parseAnswer(answer: string): TableView | null {
	const raw = clean(answer).replace(/^["'`]+|["'`]+$/g, '').trim();
	if (!raw) return null;
	const exact = ANSWER_MAP[raw];
	if (exact) return exact;
	const token = raw.split(/[\s,;:.!()\-–—]+/).filter(Boolean)[0] ?? '';
	return ANSWER_MAP[token] ?? null;
}

/**
 * Sceglie la vista per una tabella.
 * Senza risposta usa regole locali e restituisce null se resta dubbia.
 * Con risposta valida la compatibilità strutturale e ripiega su 'grid'.
 */
export function tableView(header: string[], rows: string[][], answer?: string): TableView | null {
	const table = normalizeTable(header, rows);
	if (!table) return answer === undefined ? null : 'grid';
	const { header: h, rows: data } = table;

	if (answer !== undefined) {
		const view = parseAnswer(answer);
		if (!view) return 'grid';
		return compatible(view, h, data) ? view : 'grid';
	}

	if (isShares(h, data)) return 'shares';
	if (isChanges(h, data)) return 'changes';
	if (isShortcuts(h, data)) return 'shortcuts';
	if (isQuestions(h, data)) return 'questions';
	if (isJobs(h, data)) return 'jobs';
	if (isChecks(h, data)) return 'checks';
	if (isComparison(h, data)) return 'comparison';
	if (isDescription(h, data)) return 'description';
	return null;
}
