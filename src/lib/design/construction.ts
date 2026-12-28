// Logica di stato della costruzione a vista (SD-031, F26), senza DOM ne' rune:
// quale versione e' in lavorazione, quali tavole, quali parti sono ancora
// pietra e quali tavole stanno arrivando in streaming. La usano la superficie e
// la tela; si prova da sola.
import type { Rect } from './excavation.ts';
import { designSlug } from './names.ts';
import { safePartialHtml } from './partialBoards.ts';
import { withShared } from './shared.ts';
import type { PartialBoard } from './partialBoards.ts';
import type { Part } from './parts.ts';

export interface WorkingMark {
	designId: string;
	sessionId: string;
	turn: string;
}

/** Cio' che serve di una chiamata `publish_boards` in corso. */
export interface BuildSource {
	sessionId: string;
	projectKey: string;
	machine: string;
	toolCallId: string | null;
	phase: 'writing' | 'saving';
	fileId: string | null;
	name: string | null;
	sharedCss: string | null;
	boards: readonly PartialBoard[];
}

export interface Progress {
	/** Qualcosa sta lavorando a questo design. */
	active: boolean;
	/** Versioni salvate il cui turno non e' finito. */
	keys: ReadonlySet<string>;
	/** Numero della versione a cui si lavora, anche se non ha ancora salvataggi. */
	number: number | null;
}

/**
 * Le chiamate che parlano di questo design, dello stesso progetto e della stessa
 * macchina. Senza file ne' nome e' «l'unico del progetto». `draft`: il design
 * non e' ancora nell'archivio, quindi vale la chiamata che lo sta creando (SD-040).
 */
export function buildsFor<T extends BuildSource>(
	target: { projectKey: string; machine: string; designId: string; only: boolean; draft?: boolean },
	builds: readonly T[]
): T[] {
	return builds.filter(
		(build) =>
			build.projectKey === target.projectKey &&
			build.machine === target.machine &&
			(build.fileId === target.designId || 
				(target.only && build.fileId === null && build.name === null) ||
				(target.draft === true && build.fileId === null && build.name !== null && designSlug(build.name) === target.designId))
	);
}

/**
 * La chiave di una versione e' il turno che l'ha prodotta: i segni di lavoro si
 * abbinano li'. Un turno senza salvataggi (o un testo che sta arrivando prima
 * del primo) e' la versione dopo l'ultima. `marks` manca dalle macchine
 * abbinate piu' vecchie.
 */
export function progressOf(
	designId: string,
	marks: readonly WorkingMark[] | undefined,
	rounds: ReadonlyArray<{ key: string; number: number }>,
	builds: readonly BuildSource[]
): Progress {
	const own = (marks ?? []).filter((mark) => mark.designId === designId);
	const keys = new Set<string>();
	let coming = false;
	let number = 0;
	for (const mark of own) {
		const round = rounds.find((r) => r.key === mark.turn);
		if (!round) coming = true;
		else {
			keys.add(round.key);
			number = Math.max(number, round.number);
		}
	}
	for (const build of builds) if (!own.some((mark) => mark.sessionId === build.sessionId)) coming = true;
	if (coming) number = rounds.reduce((max, round) => Math.max(max, round.number), 0) + 1;
	return { active: coming || keys.size > 0, keys, number: number || null };
}

/**
 * La pietra e l'anteprima in scrittura stanno solo sulla versione piu' recente
 * e solo se l'utente non ne ha scelta un'altra. Con una tavola aperta restano
 * sulla versione che si sta costruendo, mai su quella che l'utente provava
 * quando l'agente ha cominciato la successiva (SD-020).
 */
export function showsConstruction(state: { pinned: boolean; viewHash: string | null; latestHash: string | null; open: boolean; worked: boolean }): boolean {
	if (state.pinned || state.viewHash === null || state.viewHash !== state.latestHash) return false;
	return !state.open || state.worked;
}

/**
 * Con una tavola aperta lo streaming non copre mai una versione il cui turno e'
 * finito (SD-020); in griglia quello di un turno nuovo si vede solo se la
 * superficie sta seguendo l'ultima versione.
 */
export function showsStreams(state: { construction: boolean; open: boolean; held: boolean; worked: boolean }): boolean {
	return state.construction && (state.worked || (!state.open && !state.held));
}

/** Le parti vuote aspettano le misure fino al tempo di ripiego; poi la pietra se ne va. */
export function measureState(parts: readonly Part[], measured: boolean, expired: boolean): 'ready' | 'wait' | 'drop' {
	if (measured || parts.every((part) => part.done)) return 'ready';
	return expired ? 'drop' : 'wait';
}

export interface StoneRegion {
	id: string;
	rect: Rect;
	done: boolean;
}

/**
 * Le parti che sono (state) pietra. Una parte entra solo se vuota e misurata;
 * una volta scavata non torna pietra, e a turno finito si scava tutto.
 */
export function stoneRegions(
	previous: readonly StoneRegion[],
	parts: readonly Part[],
	rects: ReadonlyMap<string, Rect>,
	live: boolean
): StoneRegion[] {
	const byId = new Map(parts.map((part) => [part.id, part]));
	const next = previous.map((region) => {
		const part = byId.get(region.id);
		// La parte che non c'e' piu' e' stata riscritta col resto: si scopre.
		return { id: region.id, rect: rects.get(region.id) ?? region.rect, done: region.done || !live || !part || part.done };
	});
	if (!live) return next;
	for (const part of parts) {
		const rect = rects.get(part.id);
		if (!part.done && rect && !previous.some((region) => region.id === part.id)) next.push({ id: part.id, rect, done: false });
	}
	return next;
}

export type BoardStatus =
	/** Arriva il codice e a video non c'e' ancora niente. */
	| { kind: 'writing'; bytes: number }
	| { kind: 'working'; part: { label: string; n: number; total: number } | null }
	| { kind: 'incomplete'; missing: string[] };

/** Solo numeri veri: parti pronte e byte arrivati, mai un avanzamento stimato. */
export function boardStatus(input: {
	parts: readonly Part[];
	/** La tavola appartiene a una versione ancora in lavorazione, o un agente a parte la sta rifacendo. */
	working: boolean;
	stream: { visible: boolean; bytes: number } | null;
}): BoardStatus | null {
	const pending = input.parts.filter((part) => !part.done);
	if (input.stream && !input.stream.visible && input.stream.bytes > 0) return { kind: 'writing', bytes: input.stream.bytes };
	if (input.stream || input.working) {
		const first = pending[0];
		return { kind: 'working', part: first ? { label: first.label || first.id, n: input.parts.length - pending.length + 1, total: input.parts.length } : null };
	}
	return pending.length ? { kind: 'incomplete', missing: pending.map((part) => part.label || part.id) } : null;
}

export interface StreamBoard {
	/** Stabile per tutta la chiamata: diventa la chiave del posto nella griglia. */
	key: string;
	/** La tavola che si sta riscrivendo; null se e' nuova. */
	frameId: string | null;
	name: string;
	html: string;
	width: number;
	height: number;
	interactive: boolean | null;
	/** CSS comune da mettere prima degli stili della tavola; mai il js. */
	css: string | null;
	phase: 'writing' | 'saving';
}

interface Frame {
	id: string;
	name: string;
	width: number;
	height: number;
	interactive: boolean;
	/** Il CSS comune con cui e' disegnata ora; null se ne fa a meno. */
	css: string | null;
}

/**
 * Le tavole che stanno arrivando: quelle che esistono al loro posto (per id,
 * poi per nome), le nuove solo quando si conoscono le misure. Il nome di una
 * tavola puo' essere ancora a meta': vale quando dopo di lui e' arrivato altro.
 */
export function streamBoards(builds: readonly BuildSource[], frames: readonly Frame[]): StreamBoard[] {
	const out: StreamBoard[] = [];
	const taken = new Set<string>();
	// Prima chi sta scrivendo: fra due chat sulla stessa tavola si vede lei.
	for (const build of [...builds].sort((a, b) => Number(a.phase === 'saving') - Number(b.phase === 'saving'))) {
		build.boards.forEach((board, index) => {
			const named = board.html !== '' || board.width !== null || board.complete;
			const frame = frames.find((f) => f.id === board.id) ?? (named ? frames.find((f) => f.name === board.name) : undefined);
			if (!frame && (!board.name || board.width === null || board.height === null)) return;
			const target = frame?.id ?? `name:${board.name}`;
			if (taken.has(target)) return;
			taken.add(target);
			// Gli stili comuni valgono per le sole tavole interattive: quelli di questa
			// chiamata, altrimenti quelli con cui la tavola (o il design) e' disegnata.
			const interactive = board.interactive ?? frame?.interactive ?? null;
			const css = interactive === false || board.shared === false ? null : (build.sharedCss ?? (frame ? frame.css : (frames.find((f) => f.css !== null)?.css ?? null)));
			out.push({
				key: `stream:${build.toolCallId ?? build.sessionId}:${index}`,
				frameId: frame?.id ?? null,
				name: frame?.name ?? board.name,
				html: board.html,
				width: board.width ?? frame!.width,
				height: board.height ?? frame!.height,
				interactive: board.interactive,
				css,
				phase: build.phase
			});
		});
	}
	return out;
}

/** La pagina da mandare all'iframe di scrittura; vuota se non c'e' ancora niente. */
export function streamContent(stream: Pick<StreamBoard, 'html' | 'css'>): string {
	const html = safePartialHtml(stream.html);
	return html && withShared(html, stream.css ? { css: stream.css } : undefined);
}

/**
 * Cosa resta a video quando le chiamate cambiano. Chi spariva mentre scriveva
 * e' stato interrotto e va via subito; chi stava salvando resta finche' la
 * superficie non ha riletto l'archivio (`settling`). Una scheda nascosta non
 * aggiunge ne' rilegge: toglie soltanto, per liberare cio' che era aperto.
 */
export function nextStreams(
	previous: readonly StreamBoard[],
	current: readonly StreamBoard[],
	active: boolean
): { list: StreamBoard[]; settling: string[] } {
	const has = (board: StreamBoard) => current.some((c) => c.key === board.key);
	if (!active) return { list: previous.filter(has), settling: [] };
	const held = previous.filter((board) => board.phase === 'saving' && !has(board));
	return { list: [...current, ...held], settling: held.map((board) => board.key) };
}
