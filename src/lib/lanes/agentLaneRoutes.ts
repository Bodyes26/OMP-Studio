// Logica pura dei tool `corsia_*` (bridge `/v1/corsie/<verbo>`).
//
// Niente rune ne' Tauri: permessi, risoluzione della corsia nominata
// dall'agente, stato sintetico, diffstat e pacchetto di consegna del
// Laboratorio devono poter essere verificati dagli smoke test con il solo
// type-stripping di Node. Il servizio reattivo (`agentLanes.svelte.ts`) usa
// queste funzioni e si occupa solo di I/O.
//
// Invarianti difese qui:
// 1. Dentro una corsia (worktree o Laboratorio) si possono chiamare solo
//    `fatto` e `stato`: lo stesso controllo vive in Rust, questo e' la difesa
//    in profondita' del frontend.
// 2. L'agente nomina una corsia per id, id del prototipo o titolo: un nome
//    ambiguo non sceglie a caso, restituisce l'elenco.
// 3. Il testo per l'agente non contiene mai istruzioni git: il "come" e' di Studio.

import { m } from '#lib/paraglide/messages.js';
import { MAIN_LANE_ID } from '../types/lanes.ts';

export const CORSIA_VERBI = [
	'avvia',
	'stato',
	'risultato',
	'integra',
	'chiudi',
	'scarta',
	'consegna',
	'fatto',
	'proponi',
	'revisione'
] as const;

export type CorsiaVerbo = (typeof CORSIA_VERBI)[number];

const VERBI: Record<string, true> = Object.fromEntries(CORSIA_VERBI.map((v) => [v, true]));

/** `corsia_integra` -> `integra`; qualunque altro nome -> null. */
export function corsiaVerboOf(toolName: string | null | undefined): CorsiaVerbo | null {
	const match = /^corsia_([a-z]+)$/.exec((toolName ?? '').trim().toLowerCase());
	if (!match || !VERBI[match[1]]) return null;
	return match[1] as CorsiaVerbo;
}

export function isCorsiaTool(toolName: string | null | undefined): boolean {
	return corsiaVerboOf(toolName) !== null;
}

/** Il verbo del bridge: il percorso arriva da Rust gia' validato, qui si rilegge difensivamente. */
export function parseCorsiaVerbo(route: unknown): CorsiaVerbo | null {
	return typeof route === 'string' && VERBI[route] ? (route as CorsiaVerbo) : null;
}

/** Una sessione senza corsia, o sulla Principale, e' la Principale. */
export function callerIsMain(callerLaneId: string | null | undefined): boolean {
	const lane = (callerLaneId ?? '').trim();
	return lane === '' || lane === MAIN_LANE_ID;
}

export function verboAllowedForCaller(verbo: CorsiaVerbo, callerLaneId: string | null | undefined): boolean {
	if (callerIsMain(callerLaneId)) return verbo !== 'fatto';
	return verbo === 'fatto' || verbo === 'stato';
}

/* ------------------------------------------------ risoluzione corsia --- */

export interface LaneRefCandidate {
	laneId: string;
	title: string;
	kind: 'git' | 'lab';
	status: string;
	labPrototypeId?: string | null;
}

export type LaneRefResolution<T extends LaneRefCandidate> =
	| { kind: 'found'; lane: T }
	| { kind: 'missing' }
	| { kind: 'ambiguous'; matches: T[] };

function isOpenLane(lane: LaneRefCandidate): boolean {
	return lane.laneId !== MAIN_LANE_ID && lane.status !== 'archived';
}

/**
 * Trova la corsia nominata dall'agente. Ordine: id esatto, id del prototipo,
 * titolo senza distinzione di maiuscole. Le archiviate non esistono piu' per
 * l'agente; le chiuse si', perche' si possono ancora scartare o leggere.
 */
export function resolveLaneRef<T extends LaneRefCandidate>(
	lanes: readonly T[],
	ref: string | null | undefined
): LaneRefResolution<T> {
	const wanted = (ref ?? '').trim();
	if (!wanted) return { kind: 'missing' };
	const candidates = lanes.filter(isOpenLane);
	const byId = candidates.find((lane) => lane.laneId === wanted);
	if (byId) return { kind: 'found', lane: byId };
	const byPrototype = candidates.find(
		(lane) => lane.kind === 'lab' && (lane.labPrototypeId === wanted || `lab-${lane.labPrototypeId}` === wanted)
	);
	if (byPrototype) return { kind: 'found', lane: byPrototype };
	const lower = wanted.toLowerCase();
	const byTitle = candidates.filter((lane) => lane.title.trim().toLowerCase() === lower);
	if (byTitle.length === 1) return { kind: 'found', lane: byTitle[0] };
	if (byTitle.length > 1) return { kind: 'ambiguous', matches: byTitle };
	return { kind: 'missing' };
}

/** Elenco leggibile delle corsie tra cui scegliere, per i messaggi d'errore all'agente. */
export function describeLaneChoices(lanes: readonly LaneRefCandidate[]): string {
	const open = lanes.filter((lane) => isOpenLane(lane) && lane.status !== 'closed');
	if (open.length === 0) return m.l10n_state_lanes_none_open();
	return `${m.l10n_state_lanes_header()}\n${open.map((lane) => `- ${lane.laneId}: ${lane.title}`).join('\n')}`;
}

/* ------------------------------------------------ rami (RAM-018) --- */

/** Ramo come lo racconta `worktree_list_branches`: locale o `remote/nome`. */
export interface BranchEntry {
	name: string;
	kind: 'local' | 'remote';
}

export interface BranchLaneCandidate {
	laneId: string;
	branch: string | null;
	kind: 'git' | 'lab';
	status: string;
}

/**
 * Percorso reale con cui l'agente e' partito: lo decide il codice che ha
 * eseguito l'avvio, non una deduzione dalla barra.
 */
export type LaneStartProvenance = 'copia_principale' | 'corsia_esistente' | 'corsia_riaperta' | 'worktree_nuovo';

export type BranchStartPlan =
	| {
			kind: 'reuse';
			laneId: string;
			branch: string;
			placement: 'worktree' | 'primary';
			/** La corsia era chiusa: va riaperta, non duplicata (la cartella esiste ancora). */
			reopen?: boolean;
	  }
	| { kind: 'main'; laneId: typeof MAIN_LANE_ID; branch: string }
	| { kind: 'open'; branch: string; branchKind: 'local' | 'remote' }
	| { kind: 'error'; message: string };

/**
 * Regole di `check-ref-format` che un nome di ramo deve rispettare. Servono
 * prima di passare il nome a Git: un errore di sintassi spiegato all'agente e'
 * meglio del rifiuto grezzo del comando.
 */
export function isValidBranchName(name: string): boolean {
	const branch = name.trim();
	if (!branch || branch === '@') return false;
	if (branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/')) return false;
	if (branch.endsWith('.') || branch.endsWith('.lock')) return false;
	if (branch.includes('..') || branch.includes('//') || branch.includes('@{') || branch.includes('@}')) return false;
	// Spazi, caratteri di controllo e i metacaratteri che Git rifiuta.
	if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(branch)) return false;
	return branch.split('/').every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}

/** Nome locale di un ramo remoto (`origin/feature/x` -> `feature/x`). */
function localBranchName(entry: BranchEntry): string {
	if (entry.kind !== 'remote') return entry.name;
	const slash = entry.name.indexOf('/');
	return slash >= 0 ? entry.name.slice(slash + 1) : entry.name;
}

/** Nomi dei remote noti, ricavati dai rami remoti (`origin/feature/x` -> `origin`). */
function knownRemotes(branches: readonly BranchEntry[]): Set<string> {
	const names = new Set<string>();
	for (const entry of branches) {
		if (entry.kind !== 'remote') continue;
		const slash = entry.name.indexOf('/');
		if (slash > 0) names.add(entry.name.slice(0, slash));
	}
	return names;
}

/**
 * Trova il ramo nominato dall'agente. `refs/heads/` e `refs/remotes/` sono
 * accettati perche' l'agente li vede nei comandi. Il prefisso di un ramo si
 * toglie solo quando e' davvero un remote conosciuto (`origin/feature/x` ->
 * `feature/x`): un ramo che si chiama `feature/x` non e' il locale `x`.
 * Un nome senza remote trova il remoto omonimo se il locale manca, cosi'
 * l'agente puo' scrivere il nome che vede nella barra.
 */
export function resolveBranchRef(
	branches: readonly BranchEntry[],
	ramo: string
): { kind: 'found'; entry: BranchEntry } | { kind: 'invalid' } | { kind: 'missing' } {
	const wanted = ramo.trim().replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '');
	if (!wanted || !isValidBranchName(wanted)) return { kind: 'invalid' };
	const exact = branches.find((entry) => entry.name === wanted);
	if (exact) return { kind: 'found', entry: exact };
	const remotes = knownRemotes(branches);
	const slash = wanted.indexOf('/');
	const prefix = slash > 0 ? wanted.slice(0, slash) : '';
	if (prefix && remotes.has(prefix)) {
		const local = branches.find((entry) => entry.kind === 'local' && entry.name === wanted.slice(slash + 1));
		if (local) return { kind: 'found', entry: local };
	}
	for (const remote of remotes) {
		const found = branches.find((entry) => entry.kind === 'remote' && entry.name === `${remote}/${wanted}`);
		if (found) return { kind: 'found', entry: found };
	}
	return { kind: 'missing' };
}

export interface BranchStartInput {
	ramo: string;
	/** Corsie del progetto: una gia' aperta sul ramo viene riusata, mai duplicata. */
	lanes: readonly BranchLaneCandidate[];
	branches: readonly BranchEntry[];
	/** Ramo in checkout nella copia principale. */
	primaryBranch: string;
	mainIdle: boolean;
}

/**
 * Dove far partire l'agente per un ramo esistente (RAM-018): corsia gia'
 * aperta (anche se chiusa: si riapre) -> li'; ramo della copia principale ->
 * Principale se libera; altro ramo -> cartella isolata. Nessun caso mette la
 * richiesta in coda (RAM-002): o parte subito, o l'errore dice all'agente cosa
 * riferire all'utente.
 */
export function planBranchStart(input: BranchStartInput): BranchStartPlan {
	const found = resolveBranchRef(input.branches, input.ramo);
	if (found.kind === 'invalid') {
		return { kind: 'error', message: m.l10n_state_lane_branch_invalid({ ramo: input.ramo.trim() }) };
	}
	if (found.kind === 'missing') {
		return {
			kind: 'error',
			message: m.l10n_state_lane_branch_unknown({ ramo: input.ramo.trim(), primary: input.primaryBranch || 'main' })
		};
	}
	const entry = found.entry;
	const localName = localBranchName(entry);
	// La copia principale si riconosce dal ramo che Git ha davvero in checkout
	// (`primaryBranch`), non dal ramo persistito nella corsia `main`: dopo un
	// `git switch` esterno il record e' vecchio e riuserebbe la chat di main per
	// un ramo che non c'e' piu'. Il suo ramo non puo' avere una seconda cartella:
	// ci lavora il suo agente, e se e' occupato lo decide l'utente.
	if (entry.name === input.primaryBranch || localName === input.primaryBranch) {
		return input.mainIdle
			? { kind: 'main', laneId: MAIN_LANE_ID, branch: input.primaryBranch }
			: { kind: 'error', message: m.l10n_state_lane_branch_primary_busy({ ramo: input.primaryBranch }) };
	}
	// La corsia `main` non entra mai nel confronto per ramo: la sua cartella e'
	// gia' coperta dal controllo sulla copia principale qui sopra.
	const matching = input.lanes.filter(
		(candidate) =>
			candidate.kind === 'git' &&
			candidate.laneId !== MAIN_LANE_ID &&
			candidate.status !== 'archived' &&
			(candidate.branch === entry.name || candidate.branch === localName)
	);
	// Una corsia chiusa conserva ramo e cartella (la chiusura e' reversibile):
	// riaprirla e' l'unico modo di riprendere quel lavoro. Aprirne una seconda
	// sul ramo creerebbe un doppione e, per un ramo remoto, il backend
	// rifiuterebbe il worktree gia' registrato (BranchCollision).
	const lane = matching.find((candidate) => candidate.status !== 'closed') ?? matching[0];
	if (lane) {
		return {
			kind: 'reuse',
			laneId: lane.laneId,
			branch: lane.branch ?? localName,
			placement: 'worktree',
			...(lane.status === 'closed' ? { reopen: true } : {})
		};
	}
	return { kind: 'open', branch: entry.name, branchKind: entry.kind };
}

/* -------------------------------------------------- stato sintetico --- */

/** Stato di una corsia come lo legge l'agente della Principale. */
export type AgentLaneState = 'in_corso' | 'finita' | 'bloccata' | 'chiusa';

export const AGENT_LANE_STATE_LABEL: Record<AgentLaneState, string> = {
	in_corso: 'in corso',
	finita: 'finita',
	bloccata: 'bloccata',
	chiusa: 'chiusa'
};

export interface AgentLaneStateInput {
	status: string;
	/** Stato proprio della corsia (`laneOrchestrator.laneAgentState`). */
	agentState: string;
	agentSummaryAt?: number | null;
	recoveryState?: string;
}

/**
 * `bloccata` vuol dire "serve l'utente": conflitti, una domanda aperta, una
 * pulizia rimasta a meta'. `finita` arriva da `corsia_fatto` o dalla
 * revisione pronta; il lavoro ripartito dopo il `fatto` torna `in corso`.
 */
export function classifyAgentLane(input: AgentLaneStateInput): AgentLaneState {
	if (input.status === 'closed' || input.status === 'archived') return 'chiusa';
	if (input.status === 'conflict' || input.recoveryState === 'cleanup_pending') return 'bloccata';
	if (input.agentState === 'attention') return 'bloccata';
	if (input.agentState === 'working' || input.status === 'integrating') return 'in_corso';
	if (input.agentSummaryAt || input.status === 'review_ready' || input.agentState === 'finished') {
		return 'finita';
	}
	return 'in_corso';
}

/* -------------------------------------------------------- diffstat --- */

export interface DiffFile {
	path: string;
	additions: number;
	deletions: number;
}

export interface Diffstat {
	files: number;
	additions: number;
	deletions: number;
	paths: string[];
}

export function computeDiffstat(files: readonly DiffFile[]): Diffstat {
	let additions = 0;
	let deletions = 0;
	for (const file of files) {
		additions += Number.isFinite(file.additions) ? file.additions : 0;
		deletions += Number.isFinite(file.deletions) ? file.deletions : 0;
	}
	return { files: files.length, additions, deletions, paths: files.map((file) => file.path) };
}

export function formatDiffstat(stat: Diffstat | null | undefined): string {
	if (!stat || stat.files === 0) return 'nessun file modificato';
	return `${stat.files} file, +${stat.additions} -${stat.deletions}`;
}

/** Al massimo `limit` percorsi, con il conto di quelli taciuti. */
export function listPaths(paths: readonly string[], limit = 12): string {
	if (paths.length === 0) return '';
	const shown = paths.slice(0, limit).join(', ');
	return paths.length > limit ? `${shown} (+${paths.length - limit})` : shown;
}

/* ------------------------------------------------------- testi stato --- */

export interface AgentLaneRow {
	laneId: string;
	title: string;
	kind: 'git' | 'lab';
	state: AgentLaneState;
	diffstat?: Diffstat | null;
	/** Ramo della corsia (assente per i prototipi). */
	branch?: string | null;
	/** Dove vive il ramo: cartella isolata o copia principale. */
	placement?: 'worktree' | 'primary' | null;
	/** Per i prototipi: messaggio dell'ultima revisione. */
	revision?: string | null;
	briefPending?: boolean;
	summary?: string | null;
}

/** Etichetta della riga: `ramo <nome>, in worktree`, oppure `prototipo`. */
function rowKindLabel(row: AgentLaneRow): string {
	if (row.kind === 'lab') return 'prototipo';
	const branch = row.branch?.trim();
	const label = branch ? m.l10n_state_lane_row_branch({ ramo: branch }) : m.l10n_state_lane_row_branch_unknown();
	const place =
		row.placement === 'primary'
			? m.l10n_state_lane_place_primary()
			: row.placement === 'worktree'
				? m.l10n_state_lane_place_worktree()
				: null;
	return place ? `${label}, ${place}` : label;
}

export function formatStatoText(rows: readonly AgentLaneRow[]): string {
	if (rows.length === 0) return m.l10n_state_lanes_none_open_or_queued();
	const lines = rows.map((row) => {
		const kind = rowKindLabel(row);
		const parts = [`- ${row.laneId} (${kind}) "${row.title}": ${AGENT_LANE_STATE_LABEL[row.state]}`];
		if (row.kind === 'git') {
			parts.push(`  diff: ${formatDiffstat(row.diffstat)}`);
			const paths = listPaths(row.diffstat?.paths ?? []);
			if (paths) parts.push(`  file: ${paths}`);
		}
		if (row.briefPending) parts.push(m.lane_brief_pending({ lane: row.laneId }));
		if (row.kind === 'lab' && row.revision) parts.push(`  ultima revisione: ${row.revision}`);
		if (row.summary) parts.push(`  riassunto: ${firstLine(row.summary)}`);
		return parts.join('\n');
	});
	return `Corsie del progetto:\n${lines.join('\n')}`;
}

function firstLine(text: string): string {
	const line = text.trim().split('\n', 1)[0] ?? '';
	return line.length > 160 ? `${line.slice(0, 159)}\u2026` : line;
}

/* ------------------------------------------------ consegna (handoff) --- */

export interface LabHandoffInput {
	prototypeId: string;
	title: string;
	summary: string;
	workspacePath: string;
	revision: { sha: string; message: string; date: string } | null;
	files: readonly string[];
	brief?: string | null;
	previewUrl?: string | null;
	previewErrors?: number;
}

/**
 * Limiti che il prototipo non dimostra: il pacchetto li rende espliciti
 * perche' la Principale non li scambi per comportamento reale (Gate R24 §7).
 */
export const LAB_SIMULATION_LIMITS: readonly string[] = [
	'I dati sono simulati: nessuna chiamata a backend, database o API reali.',
	"Autenticazione, permessi e gestione degli errori di rete non sono implementati.",
	"Le prestazioni con dati reali non sono state misurate.",
	"Il runtime e' React 19 + Tailwind v4 dell'anteprima: non va importato nel progetto."
];

/** Pacchetto di consegna di un prototipo del Laboratorio alla Principale. */
export function buildLabHandoffPackage(input: LabHandoffInput): string {
	const revision = input.revision
		? `${input.revision.sha.slice(0, 7)} "${input.revision.message}" (${input.revision.date})`
		: 'nessuna revisione registrata';
	const sources = input.files.filter((path) => !path.startsWith('.lab/') || path === '.lab/brief.md');
	const lines = [
		`# Consegna prototipo Laboratorio: ${input.title}`,
		'',
		`- Prototipo: ${input.prototypeId}`,
		`- Revisione: ${revision}`,
		`- Sorgenti (sola lettura): ${input.workspacePath}`
	];
	if (input.previewUrl) {
		const errors = input.previewErrors ?? 0;
		lines.push(`- Anteprima: ${input.previewUrl}${errors > 0 ? ` (${errors} errori aperti)` : ''}`);
	}
	lines.push('', '## Cosa fa', input.summary.trim() || '(nessun riepilogo lasciato dall\'agente del Laboratorio)');
	lines.push(
		'',
		'## Brief del prototipo',
		input.brief?.trim() || '(nessun brief presente in questa revisione: non presumere un obiettivo approvato)'
	);
	lines.push('', '## File del prototipo');
	lines.push(...(sources.length > 0 ? sources.map((path) => `- ${path}`) : ['- (nessun file)']));
	lines.push('', '## Limiti delle simulazioni');
	lines.push(...LAB_SIMULATION_LIMITS.map((limit) => `- ${limit}`));
	lines.push(
		'',
		'## Come procedere',
		"Leggi il brief e i sorgenti della revisione indicata, poi reimplementa l'interfaccia nello stack nativo di questo progetto " +
			'(componenti, stili e convenzioni esistenti). Se il workspace contiene modifiche successive, usa la revisione Git indicata ' +
			"come riferimento. Non copiare il runtime del prototipo e non modificare la sua cartella. " +
			"Se il lavoro e' rischioso o lungo, proponi una corsia con corsia_proponi."
	);
	return lines.join('\n');
}

/* ---------------------------------------------------------- proposta --- */

export type ProposalChoice = 'main' | 'worktree';

/** Testo restituito all'agente dopo il clic sulla card di proposta. */
export function proposalAgentText(
	choice: ProposalChoice,
	outcome?: { laneId: string; title: string; dispatched: boolean } | { error: string }
): string {
	if (choice === 'main') {
		return m.l10n_state_lane_main_restart();
	}
	if (!outcome) return m.l10n_state_lane_proposal_no_lane();
	if ('error' in outcome) {
		return m.l10n_state_lane_proposal_error({ error: outcome.error });
	}
	return outcome.dispatched
		? m.l10n_state_lane_proposal_dispatched({ id: outcome.laneId, title: outcome.title })
		: m.l10n_state_lane_proposal_opened({ id: outcome.laneId, title: outcome.title });
}
