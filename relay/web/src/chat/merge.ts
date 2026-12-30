/**
 * Logica pura di fusione dei messaggi, gestione eventi in streaming e raggruppamento
 * dei turni/strumenti per la PWA (allineata alla grammatica di Studio).
 */
import type {
	RemoteChatEvent,
	RemoteChatMessage,
	RemoteChatPage,
	RemoteToolCall,
	RemoteToolCategory
} from '../../../src/protocol.ts';
import type {
	DisplayItem,
	ToolGroupRow,
	ToolGroupSummary,
	TurnDiffTotals,
	TurnFooterData
} from './types.ts';
import { t, getLanguage } from '../i18n.ts';

/** Quante attivita' restano visibili dal vivo; le precedenti si raccolgono in una riga. */
export const LIVE_WINDOW_SIZE = 5;

/** Soglia delle righe di sistema consecutive che diventano un gruppo (come in Studio). */
export const SYSTEM_GROUP_MIN = 3;

const TOOL_CATEGORY_BY_NAME: Record<string, RemoteToolCategory> = {
	read: 'read',
	cat: 'read',
	view: 'read',
	file: 'read',
	grep: 'search',
	glob: 'search',
	search: 'search',
	find: 'search',
	bash: 'run',
	sh: 'run',
	cmd: 'run',
	exec: 'run',
	terminal: 'run',
	edit: 'edit',
	write: 'edit',
	patch: 'edit',
	web_search: 'web',
	fetch: 'web',
	browser: 'web',
	think: 'think',
	wait: 'wait',
	task: 'task',
	todo: 'todo',
	ask: 'ask'
};

/**
 * Deduce la categoria visuale di uno strumento dal nome (per host precedenti).
 */
export function deduceToolCategory(toolName: string | null | undefined): RemoteToolCategory {
	if (!toolName) return 'other';
	const lower = toolName.toLowerCase();
	return TOOL_CATEGORY_BY_NAME[lower] ?? 'other';
}

/**
 * Normalizza un messaggio per compatibilita' con host vecchi privi di campi ricchi (`blocks`, `tool`).
 */
export function normalizeMessage(message: RemoteChatMessage): RemoteChatMessage {
	let normalized = message;

	// Assistente senza blocchi: crea blocco 'text' iniziale
	if (message.role === 'assistant' && (!message.blocks || message.blocks.length === 0)) {
		normalized = {
			...normalized,
			blocks: message.text ? [{ type: 'text', text: message.text }] : []
		};
	}

	// Tool senza dettagli ricchi: crea sintesi minima da toolName e text
	if (message.role === 'tool' && !message.tool) {
		const category = deduceToolCategory(message.toolName);
		const label = message.toolName ?? t('toolFallback');
		const syntheticTool: RemoteToolCall = {
			toolCallId: message.id,
			category,
			label,
			detail: message.text || null,
			meta: null,
			intent: null,
			status: 'ok',
			errorReason: null,
			startedAt: message.timestamp ?? Date.now(),
			endedAt: message.timestamp ?? Date.now(),
			diffStats: null,
			diff: null,
			output: null,
			todos: null
		};
		normalized = {
			...normalized,
			tool: syntheticTool
		};
	}

	return normalized;
}

/**
 * Applica un evento chat alla lista corrente di messaggi (sostituzione o delta stream).
 */
export function applyChatEvent(
	messages: RemoteChatMessage[],
	event: RemoteChatEvent
): RemoteChatMessage[] {
	if (event.kind === 'message') {
		const norm = normalizeMessage(event.message);
		const idx = messages.at(-1)?.id === norm.id ? messages.length - 1 : messages.findIndex((m) => m.id === norm.id);
		if (idx >= 0) {
			const next = [...messages];
			next[idx] = norm;
			return next;
		}
		return [...messages, norm];
	}

	if (event.kind === 'delta') {
		// In streaming quasi tutti i frammenti riguardano la coda, anche dopo molte pagine.
		const idx = messages.at(-1)?.id === event.messageId
			? messages.length - 1
			: messages.findIndex((m) => m.id === event.messageId);
		const blockType = event.block ?? 'text';
		const existing: RemoteChatMessage = idx >= 0 ? messages[idx] : {
			id: event.messageId, role: 'assistant', text: '', toolName: null, timestamp: Date.now()
		};
		const blocks = existing.blocks ? [...existing.blocks] : [];

		if (event.index !== undefined) {
			// Il primo frammento ricevuto dopo una riconnessione puo' non essere il primo blocco.
			if (!Number.isSafeInteger(event.index) || event.index < 0 || event.index > 30_000) return messages;
			while (blocks.length <= event.index) {
				blocks.push({ type: blockType, text: '' });
			}
			const target = blocks[event.index];
			// Una pagina puo' includere solo l'inizio di un lotto di delta.
			const overlap = event.offset === undefined ? 0 : Math.max(0, target.text.length - event.offset);
			if (overlap >= event.text.length) return messages;
			blocks[event.index] = {
				type: target.text ? target.type : blockType,
				text: target.text + event.text.slice(overlap)
			};
		} else if (blocks.length > 0 && blocks[blocks.length - 1].type === blockType) {
			// Accoda all'ultimo blocco se dello stesso tipo
			const lastIdx = blocks.length - 1;
			blocks[lastIdx] = {
				type: blockType,
				text: blocks[lastIdx].text + event.text
			};
		} else {
			// Nuovo blocco distinto
			blocks.push({ type: blockType, text: event.text });
		}

		// Aggiorna anche il testo complessivo (solo parti text)
		let newText = '';
		for (const block of blocks) {
			if (block.type === 'text') newText += block.text;
		}

		const updated: RemoteChatMessage = {
			...existing,
			text: newText,
			blocks
		};

		if (idx < 0) return [...messages, updated];
		const next = [...messages];
		next[idx] = updated;
		return next;
	}

	// reset gestito dal chiamante ricaricando lo storico
	return messages;
}

function contentSize(message: RemoteChatMessage): number {
	const blocks = message.blocks ?? [];
	if (blocks.length > 0) return blocks.reduce((sum, block) => sum + block.text.length, 0);
	return message.text?.length ?? 0;
}

/**
 * Riapplica un evento live sopra la fotografia dello storico. Un evento
 * `message` porta il messaggio intero: se la fotografia ne ha gia' una
 * versione piu' avanzata non si torna indietro. Con `offset` la
 * sovrapposizione di un delta e' nota e `applyChatEvent` evita il doppione.
 * Senza `offset` (host precedenti) un delta uguale alla coda si salta: se era
 * legittimo il testo torna completo con il messaggio finale, mentre un
 * doppione resterebbe in chat.
 */
export function applyLiveEventAfterSnapshot(
	messages: RemoteChatMessage[],
	event: RemoteChatEvent
): RemoteChatMessage[] {
	if (event.kind === 'message') {
		const index = messages.findIndex((message) => message.id === event.message.id);
		if (index >= 0) {
			const current = messages[index]!;
			const currentTool = current.tool?.status;
			const incomingTool = event.message.tool?.status;
			// Un tool passa da running all'esito: l'evento chiude il lavoro anche
			// se la sua sintesi e' piu' corta della fotografia.
			if (
				current.role === 'tool' &&
				currentTool === 'running' &&
				incomingTool !== undefined &&
				incomingTool !== 'running'
			) {
				return applyChatEvent(messages, event);
			}
			// La domanda mostra l'esito quando la chiamata si chiude, anche se il
			// riepilogo precedente aveva piu' testo (domande nell'argomento).
			if (
				current.role === 'tool' &&
				current.tool?.ask?.state === 'waiting' &&
				event.message.tool?.ask &&
				event.message.tool.ask.state !== 'waiting'
			) {
				return applyChatEvent(messages, event);
			}
			if (contentSize(current) >= contentSize(event.message)) return messages;
		}
		return applyChatEvent(messages, event);
	}
	if (event.kind !== 'delta') return messages;
	if (event.offset === undefined) {
		const blocks = messages.find((message) => message.id === event.messageId)?.blocks ?? [];
		const blockType = event.block ?? 'text';
		// Ragionamento e testo possono interlacciarsi: senza indice esplicito il
		// delta puo' stare in un blocco dello stesso tipo che non e' piu' l'ultimo.
		const included = event.index !== undefined
			? blocks[event.index]?.text.endsWith(event.text)
			: blocks.some((block) => block.type === blockType && block.text.endsWith(event.text));
		if (included) return messages;
	}
	return applyChatEvent(messages, event);
}

/**
 * Applica una pagina di storico ricevuta da `chat_history`.
 */
export function applyChatPage(
	existing: RemoteChatMessage[],
	page: RemoteChatPage,
	mode: 'replace' | 'prepend'
): { messages: RemoteChatMessage[]; before: string | null } {
	const normalizedPage = (page.messages || []).map(normalizeMessage);

	if (mode === 'replace') {
		return {
			messages: normalizedPage,
			before: page.before
		};
	}

	// prepend: preserva i messaggi gia' presenti evitando duplicati
	const existingIds = new Set(existing.map((m) => m.id));
	const older = normalizedPage.filter((m) => !existingIds.has(m.id));

	return {
		messages: [...older, ...existing],
		before: page.before
	};
}

function thinkingTextOf(message: RemoteChatMessage): string {
	return (message.blocks ?? [])
		.filter((block) => block.type === 'thinking')
		.map((block) => block.text)
		.join('\n\n');
}

/**
 * Testo di un passaggio di solo ragionamento (per la riga compatta del gruppo).
 */
function thinkingDetail(text: string): string {
	const firstLine = text.trim().split('\n', 1)[0] ?? '';
	return firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine;
}

/**
 * Due chiamate consecutive sono in parallelo solo con un'evidenza reale di
 * sovrapposizione (stessa regola di Studio): la seconda parte mentre la prima
 * e' ancora in corso o prima del suo esito.
 */
export function isParallelWithPrevious(
	previous: RemoteChatMessage | null | undefined,
	current: RemoteChatMessage
): boolean {
	if (!previous || previous.role !== 'tool' || current.role !== 'tool') return false;
	const prev = previous.tool;
	const curr = current.tool;
	if (!prev || !curr) return false;
	const prevStart = prev.startedAt;
	const currStart = curr.startedAt;
	if (!(prevStart > 0 && currStart > 0) || currStart < prevStart) return false;
	if (prev.endedAt != null) return currStart < prev.endedAt;
	return prev.status === 'running';
}

/**
 * Righe del gruppo (chiamate e ragionamento), con l'evidenza di parallelismo.
 */
export function buildToolGroupRows(messages: RemoteChatMessage[]): ToolGroupRow[] {
	const rows: ToolGroupRow[] = [];
	let previousMessage: RemoteChatMessage | null = null;
	for (const raw of messages) {
		const message = normalizeMessage(raw);
		const previous = previousMessage;
		previousMessage = message;
		if (message.role === 'tool') {
			const tool = message.tool;
			if (!tool) continue;
			rows.push({
				id: message.id,
				kind: 'tool',
				message,
				category: tool.category,
				label: tool.label || message.toolName || 'tool',
				intent: tool.intent,
				detail: tool.detail,
				meta: tool.meta,
				errorReason: tool.errorReason,
				status: tool.status,
				diffStats: tool.diffStats,
				startedAt: typeof tool.startedAt === 'number' ? tool.startedAt : null,
				endedAt: typeof tool.endedAt === 'number' ? tool.endedAt : null,
				parallel: isParallelWithPrevious(previous, message)
			});
			continue;
		}
		const text = thinkingTextOf(message);
		if (!text.trim()) continue;
		rows.push({
			id: message.id,
			kind: 'think',
			message,
			category: 'think',
			label: '',
			intent: null,
			detail: thinkingDetail(text),
			meta: null,
			errorReason: null,
			status: 'ok',
			diffStats: null,
			startedAt: typeof message.timestamp === 'number' ? message.timestamp : null,
			endedAt: typeof message.timestamp === 'number' ? message.timestamp : null,
			parallel: false
		});
	}
	return rows;
}

/** Raggruppa le righe in batch paralleli consecutivi (come in Studio). */
export function batchToolRows(rows: ToolGroupRow[]): ToolGroupRow[][] {
	const batches: ToolGroupRow[][] = [];
	for (const row of rows) {
		const current = batches[batches.length - 1];
		if (current && row.parallel) current.push(row);
		else batches.push([row]);
	}
	return batches;
}

/**
 * Ultime `limit` righe dal vivo; le precedenti si raccolgono in una riga
 * compatta. Oltre il limite la finestra segue le righe, non le sole chiamate.
 */
export function sliceLiveWindow<T>(rows: T[], limit = LIVE_WINDOW_SIZE): {
	visible: T[];
	hidden: T[];
	hiddenCount: number;
} {
	if (rows.length <= limit) return { visible: rows, hidden: [], hiddenCount: 0 };
	const hidden = rows.slice(0, rows.length - limit);
	return {
		visible: rows.slice(rows.length - limit),
		hidden,
		hiddenCount: hidden.length
	};
}

/**
 * Calcola le statistiche di sintesi per un gruppo di strumenti consecutivi.
 * I passaggi di solo ragionamento contano come attivita' ma non come chiamate.
 */
export function calculateToolGroupSummary(messages: RemoteChatMessage[]): ToolGroupSummary {
	let totalCalls = 0;
	let activityCount = 0;
	let minStarted = Infinity;
	let maxEnded = 0;
	const counts: Partial<Record<RemoteToolCategory, number>> = {};
	let totalAdd = 0;
	let totalDel = 0;
	let failedCount = 0;
	const failedReasons: string[] = [];
	let hasRunning = false;

	for (const raw of messages) {
		const msg = normalizeMessage(raw);
		if (msg.role === 'assistant') {
			if (!thinkingTextOf(msg).trim()) continue;
			activityCount++;
			counts.think = (counts.think ?? 0) + 1;
			continue;
		}
		if (msg.role !== 'tool') continue;
		const tool = msg.tool;
		activityCount++;
		totalCalls++;
		if (!tool) continue;
		const cat = tool.category || 'other';
		counts[cat] = (counts[cat] ?? 0) + 1;

		if (tool.status === 'running') hasRunning = true;
		if (tool.status === 'error') {
			failedCount++;
			if (tool.errorReason) failedReasons.push(tool.errorReason);
		}

		if (tool.diffStats) {
			totalAdd += tool.diffStats[0] ?? 0;
			totalDel += tool.diffStats[1] ?? 0;
		}

		if (typeof tool.startedAt === 'number' && tool.startedAt > 0 && tool.startedAt < minStarted) {
			minStarted = tool.startedAt;
		}
		if (typeof tool.endedAt === 'number' && tool.endedAt > maxEnded) {
			maxEnded = tool.endedAt;
		}
	}

	const durationMs = maxEnded > minStarted && minStarted !== Infinity ? maxEnded - minStarted : 0;

	return {
		totalCalls,
		activityCount,
		durationMs,
		counts,
		totalAdd,
		totalDel,
		failedCount,
		failedReasons,
		hasRunning
	};
}

/**
 * Messaggio dell'assistente senza testo per l'utente: solo ragionamento, oppure
 * niente del tutto (il passo che contiene solo chiamate ai tool). Non spezza il
 * gruppo di strumenti: altrimenti ogni chiamata, preceduta dal suo passo vuoto,
 * diventava un gruppo a se' da «1 chiamata».
 */
function isSilentAssistant(message: RemoteChatMessage): boolean {
	if (message.role !== 'assistant') return false;
	if (message.text && message.text.trim().length > 0) return false;
	return (message.blocks ?? []).every((b) => b.type === 'thinking' || !b.text.trim());
}

function headsUpTextOf(message: RemoteChatMessage): string | null {
	const text = message.tool?.headsup;
	if (typeof text === 'string' && text.trim()) return text.trim();
	if ((message.toolName ?? '').toLowerCase() === 'studio_headsup' && message.text.trim()) {
		return message.text.trim();
	}
	return null;
}

type SpecialToolKind = 'ask' | 'todo' | 'task' | 'corsia' | 'preview' | 'design' | 'headsup';

/**
 * Classifica i tool che in Studio hanno una riga propria fuori dal gruppo di
 * esecuzione: domande, lista todo, subagenti, corsie, anteprime, design e
 * heads-up. Le chiamate normali restano nel gruppo.
 */
export function classifySpecialTool(message: RemoteChatMessage): SpecialToolKind | null {
	if (message.role !== 'tool') return null;
	const name = (message.toolName ?? '').toLowerCase();
	const category = message.tool?.category;
	if (name === 'studio_headsup') return 'headsup';
	if (name === 'ask' || category === 'ask') return 'ask';
	if (name === 'todo' || category === 'todo') return 'todo';
	if (name === 'task' || category === 'task') return 'task';
	if (name.startsWith('corsia_')) return 'corsia';
	if (name === 'studio_preview' || name === 'studio_diagram') {
		return message.tool?.artifact ? 'preview' : 'corsia';
	}
	if (name === 'publish_boards') return 'design';
	return null;
}

function rowHasRunningTool(item: DisplayItem): boolean {
	if (item.kind === 'tool-group') return item.summary.hasRunning;
	if (item.kind === 'headsup' || item.kind === 'system' || item.kind === 'system-group') return false;
	if (item.kind === 'user' || item.kind === 'assistant') return false;
	return item.message.tool?.status === 'running';
}

function itemToolMessage(item: DisplayItem): RemoteChatMessage | null {
	if (
		item.kind === 'ask' ||
		item.kind === 'todo' ||
		item.kind === 'task' ||
		item.kind === 'corsia' ||
		item.kind === 'preview' ||
		item.kind === 'design'
	) {
		return item.message;
	}
	return null;
}

/**
 * Raggruppa i messaggi lineari in elementi visuali: gruppi di strumenti,
 * righe autonome (ask, todo, task, corsie, anteprime, design, heads-up),
 * gruppi di righe di sistema, turni utente e risposte. Calcola i pia' del
 * turno solo a turno concluso: `busy` segnala il turno finale ancora in corso
 * (lavoro o domanda aperta).
 */
export function groupMessages(
	messages: RemoteChatMessage[],
	options: { busy?: boolean } = {}
): {
	items: DisplayItem[];
	turnFootersByIndex: Map<number, TurnFooterData>;
} {
	const items: DisplayItem[] = [];
	let currentToolBatch: RemoteChatMessage[] = [];
	let currentSystems: RemoteChatMessage[] = [];
	let pendingHeadsUp: { message: RemoteChatMessage; text: string } | null = null;
	let waitingAskInTurn = false;

	function flushToolBatch() {
		if (currentToolBatch.length === 0) return;
		if (currentToolBatch.some((message) => message.role === 'tool')) {
			const summary = calculateToolGroupSummary(currentToolBatch);
			items.push({
				kind: 'tool-group',
				id: `tg-${currentToolBatch[0].id}`,
				messages: currentToolBatch,
				summary
			});
		} else {
			// Solo ragionamento senza chiamate: resta una risposta normale col
			// suo blocco thinking, non un gruppo vuoto.
			for (const message of currentToolBatch) {
				if (thinkingTextOf(message).trim()) {
					items.push({ kind: 'assistant', id: message.id, message });
				}
			}
		}
		currentToolBatch = [];
	}

	function flushSystems() {
		if (currentSystems.length === 0) return;
		if (currentSystems.length >= SYSTEM_GROUP_MIN) {
			items.push({
				kind: 'system-group',
				id: `sg-${currentSystems[0].id}`,
				messages: [...currentSystems]
			});
		} else {
			for (const message of currentSystems) {
				items.push({ kind: 'system', id: message.id, message });
			}
		}
		currentSystems = [];
	}

	function flushAll() {
		flushToolBatch();
		flushSystems();
	}

	function pushPendingHeadsUp() {
		if (!pendingHeadsUp) return;
		items.push({
			kind: 'headsup',
			id: `hu-${pendingHeadsUp.message.id}`,
			message: pendingHeadsUp.message,
			text: pendingHeadsUp.text
		});
		pendingHeadsUp = null;
	}

	for (const raw of messages) {
		const msg = normalizeMessage(raw);

		if (msg.role === 'system') {
			flushToolBatch();
			currentSystems.push(msg);
			continue;
		}

		if (msg.role === 'tool') {
			const headsUp = headsUpTextOf(msg);
			if (headsUp !== null) {
				pendingHeadsUp = { message: msg, text: headsUp };
				// La chiamata diretta non e' un passo di lavoro: la frase compare a
				// fine turno e le chiamate ai lati restano nello stesso gruppo. Un
				// bash che la invoca resta invece il suo passo normale.
				if ((msg.toolName ?? '').toLowerCase() === 'studio_headsup') continue;
			}
			const special = classifySpecialTool(msg);
			if (special) {
				// La domanda aperta appartiene al pannello sopra il composer: nel
				// transcript resta solo il suo storico quando e' chiusa.
				if (special === 'ask' && msg.tool?.ask?.state === 'waiting') {
					waitingAskInTurn = true;
					continue;
				}
				flushAll();
				if (special === 'ask') items.push({ kind: 'ask', id: msg.id, message: msg });
				else if (special === 'todo') items.push({ kind: 'todo', id: msg.id, message: msg });
				else if (special === 'task') items.push({ kind: 'task', id: msg.id, message: msg });
				else if (special === 'corsia') items.push({ kind: 'corsia', id: msg.id, message: msg });
				else if (special === 'preview') items.push({ kind: 'preview', id: msg.id, message: msg });
				else if (special === 'design') items.push({ kind: 'design', id: msg.id, message: msg });
				continue;
			}
			flushSystems();
			currentToolBatch.push(msg);
			continue;
		}

		if (isSilentAssistant(msg)) {
			// Il ragionamento resta nel gruppo come in Studio; il passo vuoto non si disegna.
			if (thinkingTextOf(msg).trim()) {
				flushSystems();
				currentToolBatch.push(msg);
			}
			continue;
		}

		flushAll();

		if (msg.role === 'user') {
			pushPendingHeadsUp();
			waitingAskInTurn = false;
			items.push({ kind: 'user', id: msg.id, message: msg });
		} else if (msg.role === 'assistant') {
			items.push({ kind: 'assistant', id: msg.id, message: msg });
		}
	}

	flushAll();

	let lastUserIndex = -1;
	for (let i = 0; i < items.length; i++) {
		if (items[i].kind === 'user') lastUserIndex = i;
	}
	const tail = items.slice(lastUserIndex + 1);
	const tailRunning = tail.some(rowHasRunningTool);
	const lastBusy = Boolean(options.busy) || tailRunning || waitingAskInTurn;
	if (!lastBusy) pushPendingHeadsUp();

	const turnFootersByIndex = new Map<number, TurnFooterData>();
	if (items.length === 0) return { items, turnFootersByIndex };

	let currentTurnStartIndex = -1;
	let currentTurnAssistantTexts: string[] = [];
	let currentTurnToolCalls = 0;
	let currentTurnModel: string | undefined;
	let currentTurnStartMs = 0;
	let currentTurnEndMs = 0;
	let currentTurnDiff: TurnDiffTotals = { added: 0, removed: 0 };

	function recordToolMessage(message: RemoteChatMessage) {
		currentTurnToolCalls++;
		const tool = message.tool;
		if (!tool) return;
		if (tool.diffStats) {
			currentTurnDiff.added += tool.diffStats[0] ?? 0;
			currentTurnDiff.removed += tool.diffStats[1] ?? 0;
		}
		if (tool.startedAt && (!currentTurnStartMs || tool.startedAt < currentTurnStartMs)) {
			currentTurnStartMs = tool.startedAt;
		}
		if (tool.endedAt && tool.endedAt > currentTurnEndMs) {
			currentTurnEndMs = tool.endedAt;
		}
	}

	function recordItem(item: DisplayItem) {
		if (item.kind === 'assistant') {
			if (item.message.text?.trim()) {
				currentTurnAssistantTexts.push(item.message.text.trim());
			}
			if (item.message.model) {
				currentTurnModel = item.message.model;
			}
			if (typeof item.message.timestamp === 'number') {
				if (!currentTurnStartMs || item.message.timestamp < currentTurnStartMs) {
					currentTurnStartMs = item.message.timestamp;
				}
				if (item.message.timestamp > currentTurnEndMs) {
					currentTurnEndMs = item.message.timestamp;
				}
			}
		} else if (item.kind === 'tool-group') {
			currentTurnToolCalls += item.summary.totalCalls;
			currentTurnDiff.added += item.summary.totalAdd;
			currentTurnDiff.removed += item.summary.totalDel;
			for (const message of item.messages) {
				const tool = message.tool;
				if (!tool) continue;
				if (tool.startedAt && (!currentTurnStartMs || tool.startedAt < currentTurnStartMs)) {
					currentTurnStartMs = tool.startedAt;
				}
				if (tool.endedAt && tool.endedAt > currentTurnEndMs) {
					currentTurnEndMs = tool.endedAt;
				}
			}
		} else {
			const toolMessage = itemToolMessage(item);
			if (toolMessage) recordToolMessage(toolMessage);
		}
	}

	function finishTurn(index: number) {
		if (
			currentTurnStartIndex < 0 ||
			(currentTurnAssistantTexts.length === 0 && currentTurnToolCalls === 0)
		) {
			return;
		}
		const duration = currentTurnEndMs > currentTurnStartMs ? currentTurnEndMs - currentTurnStartMs : 0;
		turnFootersByIndex.set(index, {
			assistantText: currentTurnAssistantTexts.join('\n\n'),
			toolCallsCount: currentTurnToolCalls,
			durationMs: duration,
			model: currentTurnModel,
			diff:
				currentTurnDiff.added > 0 || currentTurnDiff.removed > 0
					? { ...currentTurnDiff }
					: undefined
		});
	}

	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		if (item.kind === 'user') {
			finishTurn(i - 1);
			currentTurnStartIndex = i;
			currentTurnAssistantTexts = [];
			currentTurnToolCalls = 0;
			currentTurnModel = undefined;
			currentTurnStartMs = 0;
			currentTurnEndMs = 0;
			currentTurnDiff = { added: 0, removed: 0 };
		} else {
			if (currentTurnStartIndex === -1) currentTurnStartIndex = i;
			recordItem(item);
		}
	}

	// Il pia' dell'ultimo turno compare solo a turno concluso: durante il
	// lavoro o con una domanda aperta il turno non e' finito.
	if (!lastBusy) finishTurn(items.length - 1);

	return { items, turnFootersByIndex };
}

/**
 * Formatta i millisecondi come 'X,Y s' (italiano) o 'X.Y s' (inglese).
 */
export function formatDurationSecs(ms: number, lang: 'it' | 'en' = getLanguage()): string {
	if (ms <= 0) return lang === 'it' ? '0,0 s' : '0.0 s';
	const secs = (ms / 1000).toFixed(1);
	return lang === 'it' ? `${secs.replace('.', ',')} s` : `${secs} s`;
}
