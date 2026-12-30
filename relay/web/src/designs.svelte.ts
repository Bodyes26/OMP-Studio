/**
 * designs.svelte.ts — stato e azioni di Studio Design e delle anteprime nella
 * PWA (F16, S21-S24). Le letture e i feedback passano da `connection.sendCommand`
 * con i comandi `list_designs`, `design_boards`, `design_html`, `design_feedback`
 * e `get_artifact`; la sorgente vera e' in `design_html`, a pezzi.
 *
 * Le tavole e le anteprime HTML si mostrano solo dopo pubblicazione su
 * `/v1/preview` e dentro un iframe `sandbox="allow-scripts"`: il telefono non
 * esegue mai il documento nel proprio DOM. I valori delle opzioni si validano
 * contro la dichiarazione della tavola; il punto del commento viaggia in pixel
 * della tavola, come lo controlla Studio.
 */

import {
	PREVIEW_MAX_HTML_BYTES,
	type CommandError,
	type RemoteArtifact,
	type RemoteBoard,
	type RemoteCommandData,
	type RemoteCommand,
	type RemoteDesign,
	type RemoteDesignRound
} from '../../src/protocol.ts';
import { connection } from './connection.svelte.ts';
import { navigation } from './navigation.svelte.ts';
import { t } from './i18n.ts';
import { formatCommandError } from './errors.ts';
import { publishPrototype } from './preview.svelte.ts';

export type DesignPreview = RemoteCommandData['list_designs']['previews'][number];
export type DesignScreen = 'list' | 'board' | 'preview';
export type FeedbackAction = 'approve' | 'choose' | 'comment';

export interface DesignComment {
	id: string;
	rev: string;
	boardId: string;
	text: string;
	point: { x: number; y: number } | null;
	at: number;
}

export interface DesignToast {
	message: string;
	laneId: string | null;
}

export interface DesignBoardScene {
	hostId: string;
	projectId: string;
	designId: string;
	rev: string;
	boardId: string | null;
	highlightId: string | null;
}

export interface DesignPreviewScene {
	hostId: string;
	projectId: string;
	laneId: string;
	messageId: string;
	artifact: RemoteArtifact;
	content: string | null;
	url: string | null;
	loading: boolean;
	error: string | null;
}

export interface ProjectDesigns {
	designs: RemoteDesign[];
	previews: DesignPreview[];
	loading: boolean;
	error: string | null;
	loadedAt: number;
}

export interface BoardCacheEntry {
	status: 'idle' | 'loading' | 'ready' | 'error';
	boards: RemoteBoard[];
	error: string | null;
}

export interface MediaEntry {
	status: 'idle' | 'loading' | 'ready' | 'error';
	url: string | null;
	error: string | null;
}

const EMPTY_PROJECT: ProjectDesigns = { designs: [], previews: [], loading: false, error: null, loadedAt: 0 };
const EMPTY_BOARDS: BoardCacheEntry = { status: 'idle', boards: [], error: null };
const IDLE_MEDIA: MediaEntry = { status: 'idle', url: null, error: null };
const MAX_NOTE_LENGTH = 20000;
const MAX_CHUNKS = 64;

function errorText(err: unknown): string {
	if (err && typeof err === 'object' && 'code' in err) return formatCommandError(err as CommandError);
	if (err instanceof Error && err.message) return err.message;
	return typeof err === 'string' && err ? err : t('errFailed');
}

/** I round arrivano dal server gia' recenti prima; ci si assicura comunque. */
export function roundsNewestFirst(rounds: readonly RemoteDesignRound[]): RemoteDesignRound[] {
	return [...rounds].sort((a, b) => b.number - a.number);
}

export function latestRoundOf(design: RemoteDesign | null | undefined): RemoteDesignRound | null {
	if (!design || design.rounds.length === 0) return null;
	return design.rounds.reduce((best, round) => (round.number > best.number ? round : best));
}

/** Design con l'ultima versione non ancora approvata e non in lavorazione. */
export function isPendingDesign(design: RemoteDesign): boolean {
	const latest = latestRoundOf(design);
	return Boolean(latest && !latest.approved && !latest.working);
}

function normalizeRound(raw: unknown): RemoteDesignRound | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Record<string, unknown>;
	if (typeof r.rev !== 'string' || r.rev.length === 0) return null;
	if (typeof r.number !== 'number' || !Number.isFinite(r.number)) return null;
	return {
		rev: r.rev,
		number: r.number,
		title: typeof r.title === 'string' ? r.title : '',
		approved: r.approved === true,
		sessionId: typeof r.sessionId === 'string' ? r.sessionId : null,
		toolCallId: typeof r.toolCallId === 'string' ? r.toolCallId : null,
		working: r.working === true
	};
}

/** Valida e ordina l'elenco dei design e delle anteprime proveniente dall'host. */
export function normalizeDesignsPayload(raw: unknown): { designs: RemoteDesign[]; previews: DesignPreview[] } {
	const payload = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const designs: RemoteDesign[] = [];
	if (Array.isArray(payload.designs)) {
		for (const item of payload.designs) {
			if (!item || typeof item !== 'object') continue;
			const d = item as Record<string, unknown>;
			if (typeof d.id !== 'string' || !d.id || typeof d.name !== 'string' || !Array.isArray(d.rounds)) continue;
			const rounds = roundsNewestFirst(
				d.rounds.map(normalizeRound).filter((round): round is RemoteDesignRound => round !== null)
			);
			if (rounds.length === 0) continue;
			designs.push({ id: d.id, name: d.name || d.id, rounds });
		}
	}
	const previews: DesignPreview[] = [];
	if (Array.isArray(payload.previews)) {
		for (const item of payload.previews) {
			if (!item || typeof item !== 'object') continue;
			const p = item as Record<string, unknown>;
			const artifact = normalizeArtifact(p.artifact);
			if (typeof p.laneId !== 'string' || typeof p.messageId !== 'string' || !artifact) continue;
			previews.push({ laneId: p.laneId, messageId: p.messageId, artifact });
		}
	}
	return { designs, previews };
}

function normalizeArtifact(raw: unknown): RemoteArtifact | null {
	if (!raw || typeof raw !== 'object') return null;
	const a = raw as Record<string, unknown>;
	const kind = a.kind;
	if (kind !== 'mermaid' && kind !== 'svg' && kind !== 'html') return null;
	if (typeof a.title !== 'string') return null;
	const bytes = typeof a.bytes === 'number' && Number.isFinite(a.bytes) && a.bytes >= 0 ? a.bytes : 0;
	const content = typeof a.content === 'string' ? a.content : null;
	return { kind, title: a.title, bytes, content };
}

/** Solo i valori che le opzioni della tavola accettano; il resto torna al valore predefinito. */
export function acceptedBoardValues(
	board: { options?: RemoteBoard['options']; values?: Record<string, unknown> } | null | undefined,
	input?: Record<string, unknown> | null
): Record<string, boolean | string> {
	const out: Record<string, boolean | string> = {};
	if (!board || !Array.isArray(board.options)) return out;
	for (const option of board.options) {
		const candidate = input?.[option.id] ?? board.values?.[option.id];
		if (option.type === 'toggle') {
			out[option.id] = typeof candidate === 'boolean' ? candidate : option.value === true;
		} else {
			const choices = option.choices ?? [];
			const valid = typeof candidate === 'string' && choices.some((choice) => choice.value === candidate);
			out[option.id] = valid ? (candidate as string) : option.value;
		}
	}
	return out;
}

/** Valori iniziali dichiarati dall'agente per le opzioni della tavola. */
export function defaultBoardValues(
	board: { options?: RemoteBoard['options'] } | null | undefined
): Record<string, boolean | string> {
	const out: Record<string, boolean | string> = {};
	if (!board || !Array.isArray(board.options)) return out;
	for (const option of board.options) out[option.id] = option.value;
	return out;
}
/** Valida e ripulisce le tavole lette da `design_boards`. */
export function normalizeBoardsPayload(raw: unknown): RemoteBoard[] {
	const list = Array.isArray(raw) ? raw : null;
	if (!list) return [];
	const boards: RemoteBoard[] = [];
	for (const item of list) {
		if (!item || typeof item !== 'object') continue;
		const b = item as Record<string, unknown>;
		if (typeof b.id !== 'string' || !b.id || typeof b.name !== 'string') continue;
		const width = typeof b.width === 'number' && Number.isFinite(b.width) && b.width > 0 ? b.width : 390;
		const height = typeof b.height === 'number' && Number.isFinite(b.height) && b.height > 0 ? b.height : 844;
		const options: RemoteBoard['options'] = [];
		if (Array.isArray(b.options)) {
			for (const rawOption of b.options) {
				if (!rawOption || typeof rawOption !== 'object') continue;
				const o = rawOption as Record<string, unknown>;
				if (typeof o.id !== 'string' || !o.id || typeof o.label !== 'string') continue;
				if (o.type === 'toggle') {
					options.push({ id: o.id, label: o.label, type: 'toggle', value: o.value === true });
				} else if (o.type === 'choice' && Array.isArray(o.choices)) {
					const choices = o.choices
						.map((choice) => {
							if (!choice || typeof choice !== 'object') return null;
							const c = choice as Record<string, unknown>;
							if (typeof c.value !== 'string' || !c.value) return null;
							return { value: c.value, label: typeof c.label === 'string' && c.label ? c.label : c.value };
						})
						.filter((choice): choice is { value: string; label: string } => choice !== null);
					if (choices.length < 2) continue;
					const rawChoice = o.value;
					const value =
						typeof rawChoice === 'string' && choices.some((choice) => choice.value === rawChoice)
							? rawChoice
							: choices[0]!.value;
					options.push({ id: o.id, label: o.label, type: 'choice', value, choices });
				}
			}
		}
		const rawValues =
			b.values && typeof b.values === 'object' && !Array.isArray(b.values)
				? (b.values as Record<string, unknown>)
				: null;
		const values = acceptedBoardValues({ options, values: rawValues ?? undefined }, rawValues);
		boards.push({
			id: b.id,
			name: b.name,
			width,
			height,
			interactive: b.interactive === true,
			note: typeof b.note === 'string' ? b.note : undefined,
			options,
			values
		});
	}
	return boards;
}

/** La sorgente di una tavola deve essere una stringa integra e sotto il tetto del relay. */
export function validateBoardSource(source: unknown): string {
	if (typeof source !== 'string' || source.trim().length === 0) {
		throw new Error(t('designBoardInvalid'));
	}
	if (new TextEncoder().encode(source).length > PREVIEW_MAX_HTML_BYTES) {
		throw new Error(t('designBoardTooLarge'));
	}
	return source;
}

/** Punto in pixel della tavola, dentro i suoi limiti. */
export function clampBoardPoint(
	board: { width: number; height: number },
	point: { x: number; y: number } | null | undefined
): { x: number; y: number } | null {
	if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
	const maxX = Math.max(0, Math.floor(board.width));
	const maxY = Math.max(0, Math.floor(board.height));
	const x = Math.min(Math.max(Math.round(point.x), 0), maxX);
	const y = Math.min(Math.max(Math.round(point.y), 0), maxY);
	return { x, y };
}

/** Trova design e round per una scheda della chat: toolCallId esatto o ultimo della sessione. */
export function findDesignRoundFor(
	designs: readonly RemoteDesign[],
	query: { toolCallId?: string | null; sessionId?: string | null }
): { design: RemoteDesign; round: RemoteDesignRound } | null {
	const toolCallId = query.toolCallId?.trim();
	if (toolCallId) {
		let found: { design: RemoteDesign; round: RemoteDesignRound } | null = null;
		for (const design of designs) {
			for (const round of design.rounds) {
				if (round.toolCallId !== toolCallId) continue;
				if (!found || round.number > found.round.number) found = { design, round };
			}
		}
		return found;
	}
	const sessionId = query.sessionId?.trim();
	if (!sessionId) return null;
	// L'elenco arriva dal design aggiornato piu' di recente: il primo che
	// appartiene alla sessione e' l'ultimo design preparato in quella chat.
	for (const design of designs) {
		const matches = design.rounds
			.filter((round) => round.sessionId === sessionId)
			.sort((a, b) => b.number - a.number);
		if (matches.length > 0) return { design, round: matches[0]! };
	}
	return null;
}

class DesignsStore {
	isOpen = $state(false);
	hostId = $state('');
	projectId = $state('');
	screen = $state<DesignScreen>('list');
	boardScene = $state<DesignBoardScene | null>(null);
	previewScene = $state<DesignPreviewScene | null>(null);
	toast = $state<DesignToast | null>(null);
	/** La tavola e' stata aperta dall'elenco: Indietro torna li', altrimenti alla chat. */
	private entryFromList = false;

	projectData = $state<Record<string, ProjectDesigns>>({});
	boardCache = $state<Record<string, BoardCacheEntry>>({});
	media = $state<Record<string, MediaEntry>>({});
	comments = $state<Record<string, DesignComment[]>>({});

	private sourceCache = new Map<string, string>();
	private artifactCache = new Map<string, { artifact: RemoteArtifact; content: string }>();
	private previewUrlCache = new Map<string, string>();
	private lastBoard = new Map<string, string>();
	private loadRequests = new Map<string, Promise<void>>();
	private loadTokens = new Map<string, number>();
	private boardRequests = new Map<string, Promise<RemoteBoard[]>>();
	private sourceRequests = new Map<string, Promise<string>>();
	private mediaRequests = new Map<string, Promise<string | null>>();
	private previewToken = 0;
	private commentCounter = 0;
	private toastTimer: ReturnType<typeof setTimeout> | null = null;

	private projectKey(hostId: string, projectId: string): string {
		return `${hostId}\0${projectId}`;
	}

	private boardKey(hostId: string, projectId: string, designId: string, rev: string): string {
		return `${hostId}\0${projectId}\0${designId}\0${rev}`;
	}

	private mediaKey(hostId: string, projectId: string, designId: string, rev: string, boardId: string): string {
		return `${hostId}\0${projectId}\0${designId}\0${rev}\0${boardId}`;
	}

	private commentKey(hostId: string, projectId: string, designId: string, rev: string): string {
		return `${hostId}\0${projectId}\0${designId}\0${rev}`;
	}

	/** La macchina deve dichiarare la funzione: gli host vecchi non ce l'hanno. */
	supportsDesign(hostId: string): boolean {
		const host = connection.hosts.find((h) => h.id === hostId);
		return host ? host.features.includes('design') : true;
	}

	supportsFeature(hostId: string, feature: 'design' | 'artifacts'): boolean {
		const host = connection.hosts.find((h) => h.id === hostId);
		return host ? host.features.includes(feature) : true;
	}

	isOnline(hostId: string): boolean {
		const host = connection.hosts.find((h) => h.id === hostId);
		return host ? host.online : true;
	}

	hostName(hostId: string): string {
		return connection.hosts.find((h) => h.id === hostId)?.name ?? '';
	}

	projectName(hostId: string, projectId: string): string {
		const project = connection.hostStates[hostId]?.state.projects.find((p) => p.id === projectId);
		return project?.name ?? '';
	}

	laneTitle(hostId: string, projectId: string, laneId: string): string {
		const project = connection.hostStates[hostId]?.state.projects.find((p) => p.id === projectId);
		const lane = project?.lanes.find((l) => l.id === laneId);
		if (lane) return lane.id === 'main' ? t('designMainLane') : lane.title;
		return laneId === 'main' ? t('designMainLane') : t('designBranchClosed');
	}

	projectState(hostId: string, projectId: string): ProjectDesigns {
		return this.projectData[this.projectKey(hostId, projectId)] ?? EMPTY_PROJECT;
	}

	list(hostId: string, projectId: string): RemoteDesign[] {
		return this.projectState(hostId, projectId).designs;
	}

	previews(hostId: string, projectId: string): DesignPreview[] {
		return this.projectState(hostId, projectId).previews;
	}

	count(hostId: string, projectId: string): number {
		const entry = this.projectState(hostId, projectId);
		return entry.designs.length + entry.previews.length;
	}

	hasPending(hostId: string, projectId: string): boolean {
		return this.list(hostId, projectId).some(isPendingDesign);
	}

	designById(hostId: string, projectId: string, designId: string): RemoteDesign | undefined {
		return this.list(hostId, projectId).find((design) => design.id === designId);
	}

	roundsOf(hostId: string, projectId: string, designId: string): RemoteDesignRound[] {
		return this.designById(hostId, projectId, designId)?.rounds ?? [];
	}

	latestNumber(hostId: string, projectId: string, designId: string): number {
		const latest = latestRoundOf(this.designById(hostId, projectId, designId));
		return latest?.number ?? 0;
	}

	/** Carica l'elenco del progetto (deduplicato e con una piccola finestra di freschezza). */
	async load(hostId: string, projectId: string): Promise<void> {
		if (!hostId || !projectId) return;
		const key = this.projectKey(hostId, projectId);
		const pending = this.loadRequests.get(key);
		if (pending) return pending;
		const existing = this.projectData[key];
		if (existing?.loadedAt && Date.now() - existing.loadedAt < 1000) return;
		return this.fetchProject(hostId, projectId);
	}

	/** Forza una nuova lettura del progetto, usata da open, refresh e dopo un feedback. */
	async refresh(hostId = this.hostId, projectId = this.projectId): Promise<void> {
		if (!hostId || !projectId) return;
		return this.fetchProject(hostId, projectId);
	}

	private fetchProject(hostId: string, projectId: string): Promise<void> {
		const key = this.projectKey(hostId, projectId);
		const previous = this.projectData[key];
		if (!this.supportsDesign(hostId) || !this.isOnline(hostId)) {
			if (this.loadRequests.get(key)) {
				// Un caricamento ancora in volo non deve ripartire da zero.
				return this.loadRequests.get(key)!;
			}
			this.projectData = {
				...this.projectData,
				[key]: {
					designs: previous?.designs ?? [],
					previews: previous?.previews ?? [],
					loading: false,
					error: null,
					loadedAt: previous?.loadedAt ?? 0
				}
			};
			return Promise.resolve();
		}
		const token = (this.loadTokens.get(key) ?? 0) + 1;
		this.loadTokens.set(key, token);
		this.projectData = {
			...this.projectData,
			[key]: {
				designs: previous?.designs ?? [],
				previews: previous?.previews ?? [],
				loading: true,
				error: null,
				loadedAt: previous?.loadedAt ?? 0
			}
		};
		let request: Promise<void> | undefined;
		request = (async () => {
			try {
				const result = await connection.sendCommand(hostId, { kind: 'list_designs', projectId });
				if (this.loadTokens.get(key) !== token) return;
				const normalized = normalizeDesignsPayload(result);
				this.projectData = {
					...this.projectData,
					[key]: {
						designs: normalized.designs,
						previews: normalized.previews,
						loading: false,
						error: null,
						loadedAt: Date.now()
					}
				};
			} catch (err) {
				if (this.loadTokens.get(key) !== token) return;
				const current = this.projectData[key];
				this.projectData = {
					...this.projectData,
					[key]: {
						designs: current?.designs ?? [],
						previews: current?.previews ?? [],
						loading: false,
						error: errorText(err),
						loadedAt: current?.loadedAt ?? 0
					}
				};
			} finally {
				if (request && this.loadRequests.get(key) === request) this.loadRequests.delete(key);
			}
		})();
		this.loadRequests.set(key, request);
		return request;
	}

	open(hostId: string, projectId: string): void {
		if (!hostId || !projectId) return;
		this.clearToast();
		this.hostId = hostId;
		this.projectId = projectId;
		this.screen = 'list';
		this.boardScene = null;
		this.previewScene = null;
		this.isOpen = true;
		void this.refresh(hostId, projectId);
	}

	close(): void {
		this.isOpen = false;
		this.screen = 'list';
		this.entryFromList = false;
		this.boardScene = null;
		this.previewScene = null;
		this.previewToken++;
		this.clearToast();
	}

	back(): void {
		if (this.screen === 'board') {
			if (this.entryFromList) {
				this.screen = 'list';
				this.boardScene = null;
				this.previewToken++;
				if (this.hostId && this.projectId) void this.refresh(this.hostId, this.projectId);
				return;
			}
			this.close();
			return;
		}
		if (this.screen === 'preview') {
			this.screen = 'list';
			this.previewScene = null;
			this.previewToken++;
			if (this.hostId && this.projectId) void this.refresh(this.hostId, this.projectId);
			return;
		}
		this.close();
	}

	// ------------------------------------------------------------------
	// Tavole
	// ------------------------------------------------------------------

	boardsEntry(hostId: string, projectId: string, designId: string, rev: string): BoardCacheEntry {
		return this.boardCache[this.boardKey(hostId, projectId, designId, rev)] ?? EMPTY_BOARDS;
	}

	boardsFor(hostId: string, projectId: string, designId: string, rev: string): RemoteBoard[] {
		return this.boardsEntry(hostId, projectId, designId, rev).boards;
	}

	async loadBoards(hostId: string, projectId: string, designId: string, rev: string): Promise<RemoteBoard[]> {
		const key = this.boardKey(hostId, projectId, designId, rev);
		const current = this.boardCache[key];
		if (current?.status === 'ready') return current.boards;
		const pending = this.boardRequests.get(key);
		if (pending) return pending;
		if (!this.supportsDesign(hostId)) {
			this.boardCache = {
				...this.boardCache,
				[key]: { status: 'error', boards: current?.boards ?? [], error: t('designUnsupported') }
			};
			return current?.boards ?? [];
		}
		if (!this.isOnline(hostId)) {
			this.boardCache = {
				...this.boardCache,
				[key]: { status: 'error', boards: current?.boards ?? [], error: t('chatMachineOffline') }
			};
			return current?.boards ?? [];
		}
		this.boardCache = {
			...this.boardCache,
			[key]: { status: 'loading', boards: current?.boards ?? [], error: null }
		};
		const request = (async () => {
			try {
				const result = await connection.sendCommand(hostId, { kind: 'design_boards', projectId, designId, rev });
				const rawBoards = result && typeof result === 'object' && 'boards' in result ? result.boards : null;
				const boards = normalizeBoardsPayload(rawBoards);
				this.boardCache = { ...this.boardCache, [key]: { status: 'ready', boards, error: null } };
				return boards;
			} catch (err) {
				const previous = this.boardCache[key];
				this.boardCache = {
					...this.boardCache,
					[key]: { status: 'error', boards: previous?.boards ?? [], error: errorText(err) }
				};
				return previous?.boards ?? [];
			} finally {
				this.boardRequests.delete(key);
			}
		})();
		this.boardRequests.set(key, request);
		return request;
	}

	openBoard(hostId: string, projectId: string, designId: string, rev: string, boardId?: string | null): void {
		this.clearToast();
		this.entryFromList = this.isOpen && this.screen === 'list';
		this.hostId = hostId;
		this.projectId = projectId;
		this.isOpen = true;
		this.screen = 'board';
		this.previewScene = null;
		this.previewToken++;
		const remembered = this.lastBoard.get(this.boardKey(hostId, projectId, designId, rev)) ?? null;
		this.boardScene = {
			hostId,
			projectId,
			designId,
			rev,
			boardId: boardId ?? remembered,
			highlightId: null
		};
		// Rilegge i round in sottofondo: se nel frattempo e' arrivata una
		// versione nuova, la tavola la segnala invece di restare indietro.
		void this.refresh(hostId, projectId);
		void this.ensureCurrentBoard();
	}

	private async ensureCurrentBoard(): Promise<void> {
		const scene = this.boardScene;
		if (!scene) return;
		const boards = await this.loadBoards(scene.hostId, scene.projectId, scene.designId, scene.rev);
		const current = this.boardScene;
		if (
			!current ||
			current.hostId !== scene.hostId ||
			current.projectId !== scene.projectId ||
			current.designId !== scene.designId ||
			current.rev !== scene.rev
		) {
			return;
		}
		if (!current.boardId || !boards.some((board) => board.id === current.boardId)) {
			this.boardScene = { ...current, boardId: boards[0]?.id ?? null };
		}
	}

	selectBoard(boardId: string): void {
		const scene = this.boardScene;
		if (!scene) return;
		this.lastBoard.set(this.boardKey(scene.hostId, scene.projectId, scene.designId, scene.rev), boardId);
		this.boardScene = { ...scene, boardId, highlightId: null };
	}

	selectRound(rev: string): void {
		const scene = this.boardScene;
		if (!scene) return;
		const remembered = this.lastBoard.get(this.boardKey(scene.hostId, scene.projectId, scene.designId, rev)) ?? null;
		this.boardScene = { ...scene, rev, boardId: remembered, highlightId: null };
		void this.ensureCurrentBoard();
	}

	selectLatestRound(): void {
		const scene = this.boardScene;
		if (!scene) return;
		const latest = latestRoundOf(this.designById(scene.hostId, scene.projectId, scene.designId));
		if (latest) this.selectRound(latest.rev);
	}

	setHighlight(id: string | null): void {
		const scene = this.boardScene;
		if (!scene) return;
		this.boardScene = { ...scene, highlightId: id };
	}

	/** Torna alla versione e alla tavola di un commento, evidenziandone il segnaposto. */
	jumpToComment(rev: string, boardId: string, commentId: string): void {
		const scene = this.boardScene;
		if (!scene) return;
		this.lastBoard.set(this.boardKey(scene.hostId, scene.projectId, scene.designId, rev), boardId);
		this.boardScene = { ...scene, rev, boardId, highlightId: commentId };
		void this.ensureCurrentBoard();
	}

	/** Nuovo tentativo dopo un errore di caricamento delle tavole. */
	retryBoards(hostId: string, projectId: string, designId: string, rev: string): Promise<RemoteBoard[]> {
		const key = this.boardKey(hostId, projectId, designId, rev);
		if (this.boardCache[key]?.status === 'error') {
			const cleared = { ...this.boardCache };
			delete cleared[key];
			this.boardCache = cleared;
		}
		return this.loadBoards(hostId, projectId, designId, rev);
	}

	mediaState(hostId: string, projectId: string, designId: string, rev: string, boardId: string): MediaEntry {
		return this.media[this.mediaKey(hostId, projectId, designId, rev, boardId)] ?? IDLE_MEDIA;
	}

	/** Scarica la sorgente della tavola a pezzi, la valida e la conserva. */
	async loadBoardSource(hostId: string, projectId: string, designId: string, rev: string, boardId: string): Promise<string> {
		const key = `${this.mediaKey(hostId, projectId, designId, rev, boardId)}\0src`;
		const cached = this.sourceCache.get(key);
		if (cached !== undefined) return cached;
		const pending = this.sourceRequests.get(key);
		if (pending) return pending;
		const request = (async () => {
			let offset: number | null = 0;
			let html = '';
			let chunks = 0;
			while (offset !== null) {
				if (++chunks > MAX_CHUNKS) throw new Error(t('designBoardInvalid'));
				const result = await connection.sendCommand(hostId, {
					kind: 'design_html',
					projectId,
					designId,
					rev,
					boardId,
					offset
				});
				if (!result || typeof result !== 'object' || !('html' in result) || typeof result.html !== 'string') {
					throw new Error(t('designBoardInvalid'));
				}
				const next = 'next' in result ? result.next : null;
				html += result.html;
				if (html.length > PREVIEW_MAX_HTML_BYTES) throw new Error(t('designBoardTooLarge'));
				if (next === null || next === undefined) {
					offset = null;
				} else if (typeof next === 'number' && Number.isInteger(next) && next > offset) {
					offset = next;
				} else {
					throw new Error(t('designBoardInvalid'));
				}
			}
			const source = validateBoardSource(html);
			this.sourceCache.set(key, source);
			return source;
		})();
		this.sourceRequests.set(key, request);
		try {
			return await request;
		} finally {
			this.sourceRequests.delete(key);
		}
	}

	/** Pubblica la tavola su /v1/preview e restituisce l'URL per l'iframe sandbox. */
	async loadBoardMedia(
		hostId: string,
		projectId: string,
		designId: string,
		rev: string,
		boardId: string,
		title?: string
	): Promise<string | null> {
		const key = this.mediaKey(hostId, projectId, designId, rev, boardId);
		const current = this.media[key];
		if (current?.status === 'ready' && current.url) return current.url;
		const pending = this.mediaRequests.get(key);
		if (pending) return pending;
		if (!this.supportsDesign(hostId)) {
			this.media = { ...this.media, [key]: { status: 'error', url: null, error: t('designUnsupported') } };
			return null;
		}
		if (!this.isOnline(hostId)) {
			this.media = { ...this.media, [key]: { status: 'error', url: null, error: t('chatMachineOffline') } };
			return null;
		}
		this.media = { ...this.media, [key]: { status: 'loading', url: null, error: null } };
		const request = (async () => {
			try {
				const source = await this.loadBoardSource(hostId, projectId, designId, rev, boardId);
				const url = await publishPrototype(source, title || t('designBoardFallbackTitle'));
				if (typeof url !== 'string' || url.length === 0) throw new Error(t('previewErrorPublish'));
				this.media = { ...this.media, [key]: { status: 'ready', url, error: null } };
				return url;
			} catch (err) {
				this.media = { ...this.media, [key]: { status: 'error', url: null, error: errorText(err) } };
				return null;
			} finally {
				this.mediaRequests.delete(key);
			}
		})();
		this.mediaRequests.set(key, request);
		return request;
	}

	/** Ricarica dalla rete la sorgente di una tavola gia' mostrata (Riprova/Ricarica). */
	async reloadBoard(hostId: string, projectId: string, designId: string, rev: string, boardId: string): Promise<void> {
		const key = this.mediaKey(hostId, projectId, designId, rev, boardId);
		this.sourceCache.delete(`${key}\0src`);
		this.media = { ...this.media, [key]: { status: 'idle', url: null, error: null } };
		await this.loadBoardMedia(hostId, projectId, designId, rev, boardId);
	}

	// ------------------------------------------------------------------
	// Commenti locali sul telefono e feedback verso la chat di origine
	// ------------------------------------------------------------------

	commentsFor(hostId: string, projectId: string, designId: string, rev: string): DesignComment[] {
		return this.comments[this.commentKey(hostId, projectId, designId, rev)] ?? [];
	}

	commentsForDesign(hostId: string, projectId: string, designId: string): Array<DesignComment & { rev: string }> {
		const rounds = this.roundsOf(hostId, projectId, designId);
		const out: Array<DesignComment & { rev: string }> = [];
		for (const round of rounds) {
			for (const comment of this.commentsFor(hostId, projectId, designId, round.rev)) {
				out.push({ ...comment, rev: round.rev });
			}
		}
		return out;
	}

	private addComment(
		hostId: string,
		projectId: string,
		designId: string,
		rev: string,
		comment: { boardId: string; text: string; point: { x: number; y: number } | null }
	): void {
		const key = this.commentKey(hostId, projectId, designId, rev);
		const entry: DesignComment = {
			id: `c-${++this.commentCounter}`,
			rev,
			boardId: comment.boardId,
			text: comment.text,
			point: comment.point,
			at: Date.now()
		};
		this.comments = { ...this.comments, [key]: [...(this.comments[key] ?? []), entry] };
	}

	async sendFeedback(
		hostId: string,
		projectId: string,
		designId: string,
		rev: string,
		boardId: string,
		action: FeedbackAction,
		input: { note?: string; point?: { x: number; y: number } | null; values?: Record<string, unknown> | null } = {}
	): Promise<{ laneId: string }> {
		const boards = await this.loadBoards(hostId, projectId, designId, rev);
		const board = boards.find((candidate) => candidate.id === boardId);
		if (!board) throw new Error(t('designBoardMissing'));
		const note = (input.note ?? '').trim();
		if (action === 'comment' && !note) throw new Error(t('designCommentRequired'));
		if (note.length > MAX_NOTE_LENGTH) throw new Error(t('designNoteTooLong'));

		let values: Record<string, boolean | string> | undefined;
		if (action !== 'approve' && board.options.length > 0) {
			values = acceptedBoardValues(board, input.values ?? board.values);
		}
		let point: { x: number; y: number } | undefined;
		if (action === 'comment' && input.point) {
			const clamped = clampBoardPoint(board, input.point);
			if (clamped) point = clamped;
		}

		const command: RemoteCommand = {
			kind: 'design_feedback',
			projectId,
			designId,
			rev,
			boardId,
			action,
			note,
			...(point ? { point } : {}),
			...(values ? { values } : {})
		};
		const result = await connection.sendCommand(hostId, command);
		const laneId =
			result && typeof result === 'object' && 'laneId' in result && typeof result.laneId === 'string'
				? result.laneId
				: 'main';

		if (action === 'approve') this.markApproved(hostId, projectId, designId, rev);
		if (action === 'choose' && values) this.updateBoardValues(hostId, projectId, designId, rev, boardId, values);
		if (action === 'comment') this.addComment(hostId, projectId, designId, rev, { boardId, text: note, point: point ?? null });

		this.showToast(t('designSentToast'), laneId);
		void this.refresh(hostId, projectId);
		return { laneId };
	}

	private markApproved(hostId: string, projectId: string, designId: string, rev: string): void {
		const key = this.projectKey(hostId, projectId);
		const entry = this.projectData[key];
		if (!entry) return;
		const designs = entry.designs.map((design) =>
			design.id !== designId
				? design
				: {
						...design,
						rounds: design.rounds.map((round) =>
							round.rev === rev ? { ...round, approved: true } : round
						)
					}
		);
		this.projectData = { ...this.projectData, [key]: { ...entry, designs } };
	}

	private updateBoardValues(
		hostId: string,
		projectId: string,
		designId: string,
		rev: string,
		boardId: string,
		values: Record<string, boolean | string>
	): void {
		const key = this.boardKey(hostId, projectId, designId, rev);
		const entry = this.boardCache[key];
		if (!entry) return;
		const boards = entry.boards.map((board) => (board.id === boardId ? { ...board, values: { ...values } } : board));
		this.boardCache = { ...this.boardCache, [key]: { ...entry, boards } };
	}

	showToast(message: string, laneId: string | null): void {
		this.clearToast();
		this.toast = { message, laneId };
		this.toastTimer = setTimeout(() => {
			this.toast = null;
			this.toastTimer = null;
		}, 6000);
	}

	private clearToast(): void {
		if (this.toastTimer !== null) {
			clearTimeout(this.toastTimer);
			this.toastTimer = null;
		}
		this.toast = null;
	}

	openToastChat(): void {
		const current = this.toast;
		if (!current?.laneId) return;
		const hostId = this.hostId;
		const projectId = this.projectId;
		const laneId = current.laneId;
		this.close();
		navigation.openChat({ hostId, projectId, laneId });
	}

	dismissToast(): void {
		this.clearToast();
	}

	// ------------------------------------------------------------------
	// Anteprime dalle chat
	// ------------------------------------------------------------------

	async loadArtifactContent(
		hostId: string,
		projectId: string,
		laneId: string | null,
		messageId: string,
		force = false
	): Promise<{ artifact: RemoteArtifact; content: string }> {
		const key = `${hostId}\0${projectId}\0${laneId ?? 'main'}\0${messageId}`;
		const cached = this.artifactCache.get(key);
		if (!force && cached) return cached;
		if (!this.supportsFeature(hostId, 'artifacts')) throw new Error(t('designPreviewUnavailable'));
		const result = await connection.sendCommand(hostId, {
			kind: 'get_artifact',
			projectId,
			laneId,
			messageId
		});
		const rawArtifact = result && typeof result === 'object' && 'artifact' in result ? result.artifact : null;
		const artifact = normalizeArtifact(rawArtifact);
		if (!artifact || typeof artifact.content !== 'string' || artifact.content.length === 0) {
			throw new Error(t('designPreviewMissing'));
		}
		const entry = { artifact, content: artifact.content };
		this.artifactCache.set(key, entry);
		return entry;
	}

	private previewUrlKey(hostId: string, projectId: string, messageId: string, artifact: RemoteArtifact): string {
		return `${hostId}\0${projectId}\0${messageId}\0${artifact.kind}\0${artifact.title}`;
	}

	async loadPreviewUrl(hostId: string, projectId: string, messageId: string, artifact: RemoteArtifact, content: string): Promise<string> {
		const key = this.previewUrlKey(hostId, projectId, messageId, artifact);
		const cached = this.previewUrlCache.get(key);
		if (cached) return cached;
		if (artifact.kind === 'html' && content.trim().length === 0) throw new Error(t('designPreviewMissing'));
		const url = await publishPrototype(content, artifact.title || t('designPreviewMetaHtml'));
		if (typeof url !== 'string' || url.length === 0) throw new Error(t('previewErrorPublish'));
		this.previewUrlCache.set(key, url);
		return url;
	}

	openPreview(hostId: string, projectId: string, preview: DesignPreview): void {
		this.clearToast();
		this.entryFromList = true;
		this.hostId = hostId;
		this.projectId = projectId;
		this.isOpen = true;
		this.screen = 'preview';
		this.boardScene = null;
		this.previewScene = {
			hostId,
			projectId,
			laneId: preview.laneId,
			messageId: preview.messageId,
			artifact: preview.artifact,
			content: null,
			url: null,
			loading: true,
			error: null
		};
		if (!this.projectData[this.projectKey(hostId, projectId)]?.loadedAt) void this.load(hostId, projectId);
		void this.fillPreview(false);
	}

	async reloadPreview(): Promise<void> {
		await this.fillPreview(true);
	}

	private async fillPreview(force: boolean): Promise<void> {
		const scene = this.previewScene;
		if (!scene) return;
		const token = ++this.previewToken;
		this.previewScene = { ...scene, loading: true, error: null };
		try {
			const loaded = await this.loadArtifactContent(
				scene.hostId,
				scene.projectId,
				scene.laneId === 'main' ? null : scene.laneId,
				scene.messageId,
				force
			);
			if (token !== this.previewToken) return;
			let url: string | null = null;
			if (loaded.artifact.kind === 'html') {
				if (force) {
					this.previewUrlCache.delete(this.previewUrlKey(scene.hostId, scene.projectId, scene.messageId, loaded.artifact));
				}
				url = await this.loadPreviewUrl(
					scene.hostId,
					scene.projectId,
					scene.messageId,
					loaded.artifact,
					loaded.content
				);
				if (token !== this.previewToken) return;
			}
			this.previewScene = {
				...scene,
				artifact: loaded.artifact,
				content: loaded.content,
				url,
				loading: false,
				error: null
			};
		} catch (err) {
			if (token !== this.previewToken) return;
			this.previewScene = { ...scene, loading: false, error: errorText(err) };
		}
	}
}

export const designs = new DesignsStore();
