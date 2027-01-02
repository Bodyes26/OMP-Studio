<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { tick, untrack } from 'svelte';
	import { perfMark } from '#lib/perf.ts';
	// assegnato all'inserimento, mai l'indice). Delega il rendering per `kind`.
	//
	// Rendering a finestre: se ci sono piu' di 300 entry mostra le ultime 300
	// e un bottone «Carica precedenti» in cima che ne scopre altre 300 preservando la viewport.
	import type {
		AgentSession,
		AssistantEntry,
		Block,
		NoticeEntry,
		SubagentResultEntry,
		SystemChipEntry,
		ToolEntry,
		TranscriptEntry
	} from '../session.svelte';
	import BackgroundWait from './BackgroundWait.svelte';
	import { chatReveal } from '../motion';
	import { motionReduced } from '../motionState.svelte';
	import OmpWelcome from './OmpWelcome.svelte';
	import ToolGroup, { type ToolGroupEntry } from '../tools/ToolGroup.svelte';
	import { groupsInExecution, rendererFor } from '../tools/registry';
	import { isCorsiaTool } from '#lib/lanes/agentLaneRoutes.ts';
	import { categoryForTool } from '../tools/categories';
	import type { TodoTraceItem } from '../todoTrace';
	import AssistantText from './AssistantText.svelte';
	import TurnFooter, { type TurnFooterData } from './TurnFooter.svelte';
	import { addToolToTurnDiff, emptyTurnDiff, type TurnDiffStats } from '../turnDiff';
	import TurnHeadsUp from './TurnHeadsUp.svelte';
	import { isHeadsUpToolEntry, type TurnHeadsUp as TurnHeadsUpData } from '../turnHeadsUp';
	import { headsUpSeen } from '../headsUpSeen.svelte';
	import TurnReview from './TurnReview.svelte';
	import { turnReviews } from '../turnReview.svelte';
	import { locateQuote, type ReviewEvidence, type ReviewPoint, type TodoGaps } from '../turnReview';
	import { agentUiHooks, setBrowserTurnContext } from '../ui-context';
	import CompactionRow from './CompactionRow.svelte';
	import TurnRule from './TurnRule.svelte';
	import CharWave from '#lib/ui/CharWave.svelte';
	import GhostText from '#lib/ui/GhostText.svelte';
	import NoticeRow from './NoticeRow.svelte';
	import RetryRow from './RetryRow.svelte';
	import { TurnSpeed } from '../turnStats';
	import TtsrRow from './TtsrRow.svelte';
	import UserMessage from './UserMessage.svelte';
	import ParallelWorkRow from './ParallelWorkRow.svelte';
	import { IconPause } from '#lib/icons.ts';
	import SubagentResultCard from './SubagentResultCard.svelte';
	import TodoTraceRow from './TodoTraceRow.svelte';
	import SubagentTrace from './SubagentTrace.svelte';
	import AskTrace from './AskTrace.svelte';
	import SubagentOutcomes from './SubagentOutcomes.svelte';
	import type { JobResult } from '../notices';
	import { awaitedOutcomes, outcomeIndexFor, splitJobs } from '../subagentDetail';
	import LaneLandingCard from './LaneLandingCard.svelte';
	import PlanEntryView from './PlanEntryView.svelte';
	import PlanApprovedCard from './PlanApprovedCard.svelte';
	import { parseApprovedPlanMessage } from '../planMode';
	import GuidedGoalEntry from './GuidedGoalEntry.svelte';
	import SystemChip from './SystemChip.svelte';
	import NoticeGroup from './NoticeGroup.svelte';
	import ActivityIndicator from './ActivityIndicator.svelte';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import LoopTranscriptRow from './LoopTranscriptRow.svelte';
	import { foldLoopItems, giroHeadline, isGiroClosed, isLoopActive } from '../loopMode';
	import RowBoundary from './RowBoundary.svelte';
	import { TranscriptIndex } from './transcriptIndex';
	import { TimelineIndex, type TimelineMark } from '../timeline';
	import { RENDER_WINDOW } from '../transcriptWindow';
	import { lexMarkdown } from '../markdown';
	import { buildAskHistory } from '../askHistory';
	import BrowserTurnShot from './BrowserTurnShot.svelte';
	import {
		browserCellPath,
		browserTurnPath,
		joinBrowserCells,
		type BrowserPath,
		type BrowserStep
	} from '../tools/browserPath';

	import { promptLine } from '#lib/design/rounds.ts';

	let {
		session,
		visible = true,
		historyStart = null,
		onPage,
		onTimelineMarks
	} = $props<{
		session: AgentSession;
		visible?: boolean;
		historyStart?: number | null;
		onPage?: (index: number) => void;
		/** Segnalibri per la rotaia dei tick e la richiesta fissata in Chat. */
		onTimelineMarks?: (marks: TimelineMark[]) => void;
	}>();

	// Indice incrementale di tracce todo e heads-up: le entry si visitano una
	// volta sola, non a ogni flush dello streaming (S5-02).
	const transcriptIndex = new TranscriptIndex();
	// Stesso principio per i segnalibri della conversazione: si scandisce la
	// storia intera, anche oltre la finestra visibile, per poterci saltare.
	const timelineIndex = new TimelineIndex((entry) =>
		entry.toolName !== 'todo' && entry.toolName !== 'task' &&
		categoryForTool(entry.toolName) !== 'ask' && !isCorsiaTool(entry.toolName) &&
		groupsInExecution(entry.toolName)
	);
	// Finestra visibile materializzata una volta per aggiornamento: il getter
	// alloca una copia e scansiona le entry, e il template lo leggeva piu' volte.
	const visibleEntries = $derived(historyStart === null ? session.visibleEntries :
		session.entries.slice(historyStart, historyStart + RENDER_WINDOW));
	const earlierCount = $derived(historyStart ?? Math.max(0, session.entries.length - session.visibleCount));

	const activeAssistant = $derived(
		visibleEntries.find(
			(entry: TranscriptEntry) => entry.kind === 'assistant' && entry.id === session.activeAssistantId
		)
	);
	const activeAssistantHasContent = $derived(
		activeAssistant?.kind === 'assistant'
			&& (activeAssistant.hasContent !== undefined
				? activeAssistant.hasContent
				: activeAssistant.blocks.some((block: Block) => block.type !== 'text' || block.text.length > 0))
	);
	const hasRunningTool = $derived(
		visibleEntries.some((entry: TranscriptEntry) => entry.kind === 'tool' && entry.running)
	);
	// Timer adattivo di 400ms: se l'avvio della sessione omp richiede tempo (spawn/handshake),
	// mostra l'indicatore di attivita' con il testo di avvio senza fliccherii nei casi rapidi.
	let showStartupIndicator = $state(false);
	$effect(() => {
		if (session.startupPhase === 'starting') {
			const timer = setTimeout(() => {
				showStartupIndicator = true;
			}, 400);
			return () => {
				clearTimeout(timer);
				showStartupIndicator = false;
			};
		} else {
			showStartupIndicator = false;
		}
	});

	// Indicatore di attesa in-turn: compare nelle pause oltre 450ms durante lo streaming
	// quando nessun testo sta arrivando e nessun tool e' in esecuzione (Gate R32 - C06).
	let showInTurnIdle = $state(false);
	$effect(() => {
		const isIdle = historyStart === null && session.isStreaming
			&& session.startupPhase !== 'starting'
			&& !activeAssistantHasContent
			&& !hasRunningTool
			&& !session.pendingUi;

		if (isIdle) {
			const timer = setTimeout(() => {
				showInTurnIdle = true;
			}, 450);
			return () => {
				clearTimeout(timer);
				showInTurnIdle = false;
			};
		} else {
			showInTurnIdle = false;
		}
	});

	type DisplayItem =
		| { kind: 'single'; entry: TranscriptEntry }
		| { kind: 'tool-group'; id: number; entries: ToolGroupEntry[] }
		| { kind: 'system-group'; id: number; entries: (SystemChipEntry | NoticeEntry)[] }
		| { kind: 'todo-trace'; id: string; entry: ToolEntry; trace: TodoTraceItem; countTool: boolean }
		| { kind: 'subagent-trace'; id: number; entry: ToolEntry }
		| { kind: 'subagent-outcome'; id: number; entries: (SubagentResultEntry | ToolEntry)[]; jobs: JobResult[] }
		| { kind: 'ask-trace'; id: number; entry: ToolEntry }
		| { kind: 'corsia-trace'; id: number; entry: ToolEntry }
		// /loop: giro chiuso ripiegato (o intestazione del giro aperto), separatore
		// del giro in corso e riga finale con l'esito.
		| { kind: 'loop-giro'; id: string; n: number; open: boolean; headline: string }
		| { kind: 'loop-sep'; id: string; n: number }
		| { kind: 'loop-end'; id: string };

	/** Giri aperti a mano, per id dell'entry del prompt ripetuto. */
	let openGiri = $state<Record<string, boolean>>({});
	function hasResponseContent(entry: AssistantEntry): boolean {
		if (entry.hasResponseContent !== undefined) {
			return entry.hasResponseContent;
		}
		return entry.blocks.some(
			(b) => (b.type === 'text' && b.text.trim().length > 0) || b.type === 'image'
		);
	}

	function isExecutionEntry(entry: TranscriptEntry): boolean {
		if (entry.kind === 'tool') {
			return groupsInExecution(entry.toolName);
		}
		if (entry.kind === 'assistant') {
			// Se l'assistente non ha emesso testo per l'utente ne immagini,
			// si tratta di un passaggio di ragionamento interno (thinking) o
			// dell'invocazione di uno strumento operativo: appartiene al flusso di esecuzione.
			// I commenti testuali e le spiegazioni restano invece nella timeline principale.
			return !hasResponseContent(entry);
		}
		return false;
	}

	// Raggruppa chiamate tool operativi e relativi passaggi di ragionamento interno
	// (thinking / turni intermedi senza testo) in un blocco compatto. Messaggi narrativi
	// dell'assistente e interazioni utente (come `ask`) restano nella timeline principale.
	const displayItems = $derived.by<DisplayItem[]>(() => {
		const items: DisplayItem[] = [];
		let currentSegment: ToolGroupEntry[] = [];
		// Tracce calcolate sull'intera storia, ma con una sola visita delle entry
		// nuove: una lista todo creata prima della finestra visibile conta ancora
		// per le righe che si vedono (S5-02).
		const todoTraces = transcriptIndex.todoTraces(session.entries);
		const entries = visibleEntries;

		function flushSegment() {
			if (currentSegment.length === 0) return;
			const hasTools = currentSegment.some((e) => e.kind === 'tool');
			if (hasTools) {
				items.push({
					kind: 'tool-group',
					id: currentSegment[0].id,
					entries: currentSegment
				});
			} else {
				for (const entry of currentSegment) {
					items.push({ kind: 'single', entry });
				}
			}
			currentSegment = [];
		}

		for (const entry of entries) {
			// La chiamata `studio_headsup` non e' un passo di lavoro: la sua frase
			// diventa la card prima del piè di turno (Gate R40).
			if (isHeadsUpToolEntry(entry)) continue;
			if (entry.kind === 'tool' && entry.toolName === 'todo') {
				flushSegment();
				const traces = todoTraces.get(entry.id) ?? [];
				if (traces.length === 0 && entry.result?.isError) items.push({ kind: 'single', entry });
				for (const [index, trace] of traces.entries()) {
					items.push({ kind: 'todo-trace', id: `${entry.id}-${trace.id}`, entry, trace, countTool: index === 0 });
				}
				continue;
			}
			if (entry.kind === 'tool' && entry.toolName === 'task') {
				flushSegment();
				items.push({ kind: 'subagent-trace', id: entry.id, entry });
				continue;
			}
			// Una domanda all'utente e' contenuto primario, non un passo di esecuzione:
			// nascosta dentro un gruppo tool non si vedrebbe a cosa si e' risposto.
			if (entry.kind === 'tool' && categoryForTool(entry.toolName) === 'ask') {
				flushSegment();
				items.push({ kind: 'ask-trace', id: entry.id, entry });
				continue;
			}
			// Ogni tool `corsia_*` ha la sua card (e la proposta di worktree aspetta
			// un clic): dentro un gruppo chiuso non si vedrebbe.
			if (entry.kind === 'tool' && isCorsiaTool(entry.toolName)) {
				flushSegment();
				items.push({ kind: 'corsia-trace', id: entry.id, entry });
				continue;
			}
			// Artefatti studio_preview/studio_diagram: card propria in chat, cosi'
			// i precedenti restano raggiungibili anche con la colonna fissa (R-MI-96).
			if (entry.kind === 'tool' && (entry.toolName === 'studio_preview' || entry.toolName === 'studio_diagram')) {
				flushSegment();
				items.push({ kind: 'corsia-trace', id: entry.id, entry });
				continue;
			}
			if (isExecutionEntry(entry)) {
				currentSegment.push(entry as ToolGroupEntry);
				const awaited = entry.kind === 'tool' ? awaitedOutcomes(entry) : [];
				if (awaited.length > 0) {
					flushSegment();
					items.push({ kind: 'subagent-outcome', id: entry.id, entries: [entry as ToolEntry], jobs: awaited.map((outcome) => outcome.job) });
				}
			} else {
				flushSegment();
				items.push({ kind: 'single', entry });
			}
		}

		flushSegment();

		// Secondo passaggio:
		// 1. Scarta le entry `system-chip` con `internal === true` quando l'impostazione
		//    diagnostica `showInternalAgentMessages` e' disattivata.
		// 2. Accorpa le righe di sistema consecutive in un `system-group` quando sono
		//    3 o piu'. Con 1 o 2 restano `single`. Contano come riga di sistema solo
		//    `system-chip` e `notice`. Tessere come `subagent-result` non
		//    entrano nel gruppo: sono contenuto primario e interrompono la sequenza.
		const showInternal = Boolean(settingsStore.general?.showInternalAgentMessages);
		const filteredItems: DisplayItem[] = [];
		for (const item of items) {
			if (
				item.kind === 'single' &&
				item.entry.kind === 'system-chip' &&
				item.entry.internal &&
				!showInternal
			) {
				continue;
			}
			// I messaggi fra agenti stanno nel riquadro del subagente.
			if (item.kind === 'single' && item.entry.kind === 'irc') continue;
			if (item.kind === 'single' && item.entry.kind === 'subagent-result') {
				const { subagents, others } = splitJobs(item.entry.jobs);
				const previous = filteredItems.at(-1);
				if (subagents.length > 0 && previous?.kind === 'subagent-outcome') {
					previous.entries.push(item.entry);
					previous.jobs.push(...subagents);
				} else if (subagents.length > 0) {
					filteredItems.push({ kind: 'subagent-outcome', id: item.entry.id, entries: [item.entry], jobs: subagents });
				}
				if (others.length > 0) filteredItems.push(item);
				continue;
			}
			filteredItems.push(item);
		}

		const finalItems: DisplayItem[] = [];
		let systemSegment: (SystemChipEntry | NoticeEntry)[] = [];

		function flushSystemSegment() {
			if (systemSegment.length === 0) return;
			if (systemSegment.length >= 3) {
				finalItems.push({
					kind: 'system-group',
					id: systemSegment[0].id,
					entries: [...systemSegment]
				});
			} else {
				for (const entry of systemSegment) {
					finalItems.push({ kind: 'single', entry });
				}
			}
			systemSegment = [];
		}

		for (const item of filteredItems) {
			if (
				item.kind === 'single' &&
				(item.entry.kind === 'system-chip' || item.entry.kind === 'notice')
			) {
				systemSegment.push(item.entry as SystemChipEntry | NoticeEntry);
			} else {
				flushSystemSegment();
				finalItems.push(item);
			}
		}

		flushSystemSegment();
		return reuseItems(foldLoop(finalItems));
	});

	/**
	 * Elementi dell'ultimo giro, per chiave. Una riga che mostra le stesse entry
	 * conserva il proprio oggetto: senza, ogni strumento avviato o concluso
	 * rivalutava tutte le righe gia' a schermo (PERF-020).
	 */
	let itemsByKey = new Map<string | number, DisplayItem>();
	function itemKey(item: DisplayItem): string | number {
		return item.kind === 'single' ? item.entry.id : `${item.kind}-${item.id}`;
	}
	function sameItem(a: DisplayItem, b: DisplayItem): boolean {
		if (a.kind !== b.kind) return false;
		if (a.kind === 'tool-group' || a.kind === 'system-group' || a.kind === 'subagent-outcome') {
			const before: readonly TranscriptEntry[] = a.entries;
			const after: readonly TranscriptEntry[] = (b as typeof a).entries;
			return before.length === after.length && before.every((entry, i) => entry === after[i]);
		}
		if (a.kind === 'todo-trace') {
			const other = b as typeof a;
			return a.entry === other.entry && a.trace === other.trace && a.countTool === other.countTool;
		}
		if ('entry' in a) return a.entry === (b as typeof a).entry;
		return false;
	}
	function reuseItems(items: DisplayItem[]): DisplayItem[] {
		const next = new Map<string | number, DisplayItem>();
		for (let i = 0; i < items.length; i++) {
			const key = itemKey(items[i]);
			const known = itemsByKey.get(key);
			if (known && sameItem(known, items[i])) items[i] = known;
			next.set(key, items[i]);
		}
		itemsByKey = next;
		return items;
	}

	/** Cache dei titoli dei giri ripiegati per non rileggere i blocchi di testo. */
	const loopHeadlineCache = new Map<string, string>();
	/** Testo dell'assistente dentro un giro: la sua ultima riga titola la riga ripiegata. */
	function assistantTexts(items: readonly DisplayItem[]): string[] {
		const texts: string[] = [];
		for (const item of items) {
			if (item.kind !== 'single' || item.entry.kind !== 'assistant') continue;
			for (const block of item.entry.blocks) if (block.type === 'text' && block.text.trim()) texts.push(block.text);
		}
		return texts;
	}

	/**
	 * Variante B del /loop: i giri chiusi diventano una riga nel transcript, il
	 * giro in corso ha un separatore al posto del prompt ripetuto, il messaggio
	 * d'avvio resta la bolla «/loop». Senza giri marcati la lista non cambia.
	 */
	function foldLoop(items: DisplayItem[]): DisplayItem[] {
		const loop = session.loop;
		if (session.entries.length === 0) loopHeadlineCache.clear();
		const hasGiri = items.some((item) => item.kind === 'single' && item.entry.kind === 'user' && item.entry.loopGiro !== undefined);
		if (!hasGiri) return items;
		const folded = foldLoopItems(
			items,
			(item) => {
				if (item.kind !== 'single' || item.entry.kind !== 'user') return { user: false, key: '' };
				return { user: true, giro: item.entry.loopGiro, key: String(item.entry.id) };
			},
			(n) => (loop ? isGiroClosed(loop, n) : true),
			(key) => openGiri[key] === true
		);
		const out: DisplayItem[] = [];
		for (const part of folded) {
			if (part.kind === 'item') out.push(part.item);
			else if (part.kind === 'giro-sep') out.push({ kind: 'loop-sep', id: part.key, n: part.n });
			else {
				let headline = loopHeadlineCache.get(part.key);
				if (!headline) {
					headline = giroHeadline(assistantTexts(part.items));
					loopHeadlineCache.set(part.key, headline);
				}
				out.push({ kind: 'loop-giro', id: part.key, n: part.n, open: part.open, headline });
			}
		}
		if (loop && !isLoopActive(loop) && loop.giro > 0) out.push({ kind: 'loop-end', id: loop.id });
		return out;
	}

	/**
	 * Frasi `studio_headsup` per turno, indicizzate per id del messaggio utente
	 * che apre il turno (-1 = prima di ogni messaggio). Si leggono dalle entry
	 * complete: la chiamata non entra in `displayItems`.
	 */
	const agentHeadsUpByTurn = $derived.by<Map<number, { text: string; entryId: number }>>(() => {
		// Stesso indice incrementale delle tracce: si conservano solo le chiamate
		// `studio_headsup`, non tutte le entry della storia (S5-02).
		return transcriptIndex.headsUpByTurn(session.entries);
	});

	/** Indice dell'elemento visualizzato che contiene ciascuna entry: serve al clic sull'heads-up. */
	const displayIndexByEntryId = $derived.by<Map<number, number>>(() => {
		const map = new Map<number, number>();
		displayItems.forEach((item, index) => {
			if (item.kind === 'tool-group' || item.kind === 'system-group') {
				for (const entry of item.entries) map.set(entry.id, index);
			} else if (item.kind === 'single') {
				map.set(item.entry.id, index);
			} else if ('entry' in item) {
				map.set(item.entry.id, index);
			}
			// Le righe del /loop (giro ripiegato, separatore, fine) non hanno una
			// entry propria: un heads-up dentro un giro chiuso non ha dove scorrere.
		});
		return map;
	});

	/**
	 * Heads-up del turno che chiude all'indice di piè dato. Per l'ultimo turno
	 * vale la frase della sessione (agente o fatti); per i turni gia'
	 * passati solo quella dell'agente, che resta nel `.jsonl`. Le frasi gia'
	 * segnate come viste non tornano.
	 */
	function headsUpForTurn(userEntryId: number, isLastTurn: boolean): TurnHeadsUpData | undefined {
		let candidate: TurnHeadsUpData | null = null;
		if (isLastTurn && session.headsUp) {
			candidate = session.headsUp;
		} else {
			const agent = agentHeadsUpByTurn.get(userEntryId);
			if (agent) candidate = { text: agent.text, source: 'agent', targetEntryId: null };
		}
		if (!candidate || headsUpSeen.isSeen(session.sessionId, candidate.text)) return undefined;
		return candidate;
	}

	const uiHooks = agentUiHooks();
	const outcomes = $derived(outcomeIndexFor(session).outcomes(session.entries));
	setBrowserTurnContext((toolCallId) => browserTurnPath(session.entries, toolCallId));

	/**
	 * Ultimo screenshot di ogni turno (BRW-007), sotto la riga che lo contiene:
	 * nel gruppo di strumenti, chiuso a fine turno, non lo vedrebbe nessuno.
	 */
	const browserShots = $derived.by(() => {
		const out = new Map<number, { path: BrowserPath; step: BrowserStep; toolCallId: string }>();
		let cells: ToolEntry[] = [];
		let at = -1;
		let toolCallId = '';
		const closeTurn = () => {
			if (at >= 0) {
				const path = joinBrowserCells(cells);
				const step = path.steps.findLast((entry) => entry.shot);
				if (step) out.set(at, { path, step, toolCallId });
			}
			cells = [];
			at = -1;
		};
		displayItems.forEach((item, index) => {
			if (item.kind === 'single' && item.entry.kind === 'user') closeTurn();
			const entries =
				item.kind === 'tool-group' ? item.entries : item.kind === 'single' ? [item.entry] : [];
			for (const entry of entries) {
				if (entry.kind !== 'tool' || entry.toolName !== 'eval') continue;
				const path = browserCellPath(entry.result);
				if (!path) continue;
				cells.push(entry);
				if (path.steps.some((step) => step.shot)) {
					at = index;
					toolCallId = entry.toolCallId;
				}
			}
		});
		closeTurn();
		return out;
	});

	/** Lista di lavoro incompleta (CRI-005): le voci aperte contano solo sull'ultimo turno. */
	function todoGapsFor(userEntryId: number | null | undefined, isLastTurn: boolean): TodoGaps | null {
		const gaps = transcriptIndex.todoGapsByTurn(session.entries).get(userEntryId ?? -1);
		if (!gaps) return null;
		const open = isLastTurn ? gaps.open : [];
		return open.length + gaps.dropped.length > 0 ? { open, dropped: gaps.dropped } : null;
	}

	function gotoReviewEvidence(item: ReviewEvidence) {
		if (item.path) {
			uiHooks.openFile(item.path);
			return;
		}
		const entry = session.entries.find((candidate: TranscriptEntry) => candidate.kind === 'tool' && candidate.toolCallId === item.toolCallId);
		gotoHeadsUpTarget(entry?.id ?? null);
	}

	function gotoReviewQuote(point: ReviewPoint) {
		gotoHeadsUpTarget(locateQuote(session.entries, point));
	}

	// «Vai al messaggio» da una versione di Studio Design (SD-017).
	$effect(() => {
		const goto = (event: Event) => {
			const { sessionId, prompt } = (event as CustomEvent<{ sessionId: string; prompt: string }>).detail;
			if (session.sessionId !== sessionId) return;
			const index = session.entries.findLastIndex((entry: TranscriptEntry) => entry.kind === 'user' && promptLine(entry.content) === prompt);
			if (index < 0) return;
			const id = session.entries[index].id;
			if (displayIndexByEntryId.get(id) === undefined) onPage?.(index);
			void tick().then(() => gotoHeadsUpTarget(id));
		};
		window.addEventListener('studio-goto-prompt', goto);
		return () => window.removeEventListener('studio-goto-prompt', goto);
	});

	function gotoHeadsUpTarget(entryId: number | null) {
		if (!transcriptEl) return;
		const index = entryId !== null ? displayIndexByEntryId.get(entryId) : undefined;
		if (index === undefined) return;
		const row = transcriptEl.querySelector<HTMLElement>(`[data-display-index="${index}"]`);
		if (!row) return;
		// Con movimento ridotto il salto e' immediato: `scroll-behavior` globale
		// non governa lo `scrollIntoView` esplicito.
		row.scrollIntoView({ block: 'center', behavior: motionReduced() ? 'auto' : 'smooth' });
		row.classList.remove('headsup-flash');
		void row.offsetWidth;
		row.classList.add('headsup-flash');
		window.setTimeout(() => row.classList.remove('headsup-flash'), 1400);
	}

	// Piè del turno dell'agente: calcola i metadati di ogni turno concluso (Gate R32 - C07).
	//
	// Cache per turno (S5-03): un turno chiuso non cambia, e leggere ogni volta
	// il testo di tutte le sue risposte e ricomporre `.join` costava O(testo
	// storico) per frame. Il turno si riconosce dal messaggio utente che lo apre
	// e da un'impronta dei campi che entrano nei metadati: se anche l'ultima
	// entry e' la stessa, i valori gia' calcolati valgono ancora. Il ciclo resta
	// O(righe), ma e' di sole somme intere, non di stringhe ricomposte.
	interface CachedTurn {
		lastEntry: TranscriptEntry | null;
		/** Impronta dei campi letti (id, testi, esiti, costi): regge alle modifiche sul posto. */
		signature: number;
		/**
		 * Risposta in streaming esclusa dal testo del turno. Alla fine dello
		 * streaming lo stesso blocco entra nel conteggio senza che la sua
		 * impronta cambi: senza questo campo il pie' resterebbe senza quella parte.
		 */
		streamingActive: number;
		/** Ripiego del provider quando la risposta non ne dichiara uno: cambia col modello. */
		fallbackProvider: string | undefined;
		data: TurnFooterData;
	}
	const turnCache = new Map<number, CachedTurn>();
	/** Testo gia' estratto da una risposta conclusa: i suoi blocchi non cambiano piu'. */
	const assistantTextCache = new WeakMap<AssistantEntry, { signature: number; text: string[] }>();
	let turnCacheGeneration = 0;
	const turnCacheStamp = new Map<number, number>();

	function textsOfAssistant(entry: AssistantEntry): string[] {
		// Firma O(blocchi): tipo e lunghezza di ciascuno. Un blocco cresciuto
		// (streaming fra due giri di tool, con `isStreaming` gia' spento) o
		// sostituito da un altro tipo cambia la firma, quindi la cache non
		// resta indietro. Il testo di una risposta chiusa non cambia piu'.
		let signature = 0;
		for (const block of entry.blocks) {
			const size = 'text' in block ? block.text.length : block.data.length;
			signature = (Math.imul(signature, 31) + block.type.charCodeAt(0) * 7 + size) | 0;
		}
		const cached = assistantTextCache.get(entry);
		if (cached && cached.signature === signature) return cached.text;
		const text: string[] = [];
		for (const block of entry.blocks) {
			if (block.type === 'text' && block.text.trim()) text.push(block.text.trim());
		}
		assistantTextCache.set(entry, { signature, text });
		return text;
	}

	/**
	 * Identita' degli oggetti che arrivano in sostituzione (`result` di un tool
	 * prima parziale e poi finale): omp li sostituisce, non li muta, e un cambio
	 * di oggetto e' l'unico segnale che il bilancio `+N -M` del turno puo'
	 * essere cambiato. Fuori dal `$derived`: le impronte di giri diversi devono
	 * usare la stessa numerazione, altrimenti la cache non colpisce mai.
	 */
	const objectIds = new WeakMap<object, number>();
	let nextObjectId = 1;
	function objectId(value: object | undefined): number {
		if (!value) return 0;
		const known = objectIds.get(value);
		if (known !== undefined) return known;
		const id = nextObjectId++;
		objectIds.set(value, id);
		return id;
	}

	const turnFootersByIndex = $derived.by<Map<number, TurnFooterData & { headsUp?: TurnHeadsUpData }>>(() => {
		const map = new Map<number, TurnFooterData & { headsUp?: TurnHeadsUpData }>();
		if (displayItems.length === 0) return map;
		let currentUserEntryId = -1;
		const calls = transcriptIndex.toolCallsByTurn(session.entries);

		let currentTurnStartIndex = -1;
		let currentTurnLastEntry: TranscriptEntry | null = null;
		let currentTurnSignature = 0;
		let currentTurnAssistantTexts: string[] = [];
		let currentTurnToolCalls = 0;
		let currentTurnCost = 0;
		let currentTurnSpeed = new TurnSpeed();
		let currentTurnModel: string | undefined;
		let currentTurnProvider: string | undefined;
		let currentTurnStartMs = 0;
		let currentTurnEndMs = 0;
		let currentTurnUserId: number | null = null;
		let currentTurnAssistantTs: number | null = null;
		let currentTurnDiff: TurnDiffStats = emptyTurnDiff();

		function turnDiffOrUndefined(): TurnDiffStats | undefined {
			return currentTurnDiff.added > 0 || currentTurnDiff.removed > 0 ? currentTurnDiff : undefined;
		}

		/**
		 * Impronta dei campi che entrano nei metadati del turno. Costa qualche
		 * somma intera per entry, contro la rilettura e la ricomposizione di tutto
		 * il testo del turno; serve perche' le entry cambiano sul posto (`result`
		 * di un tool, coda dell'ultima risposta) senza cambiare di identita'.
		 */
		function mix(hash: number, value: number): number {
			return (Math.imul(hash, 31) + (value | 0)) | 0;
		}
		function mixText(hash: number, text: string | undefined): number {
			if (!text) return mix(hash, 0);
			let next = mix(hash, text.length);
			for (let i = 0; i < text.length; i++) next = (Math.imul(next, 31) + text.charCodeAt(i)) | 0;
			return next;
		}
		function recordSignature(entry: TranscriptEntry): void {
			let hash = mix(currentTurnSignature, entry.id);
			// La risposta in scrittura non entra nel pie' e `streamingActive` la
			// distingue gia' nella cache: leggerne i blocchi farebbe ripartire
			// questo calcolo su tutte le righe a ogni frammento (PERF-020).
			if (entry.kind === 'assistant' && !(session.isStreaming && entry.id === session.activeAssistantId)) {
				hash = mix(hash, entry.blocks.length);
				for (const block of entry.blocks) {
					hash = mix(hash, block.type === 'text' ? block.text.length : block.type.length);
				}
				hash = mix(hash, Math.round((entry.usage?.cost?.total ?? 0) * 1e6));
				hash = mix(hash, entry.usage?.output ?? 0);
				hash = mix(hash, entry.genMs ?? 0);
				hash = mix(hash, entry.messageTs ?? 0);
				hash = mixText(hash, entry.model);
				hash = mixText(hash, entry.provider);
			} else if (entry.kind === 'tool') {
				hash = mix(hash, entry.running ? 1 : 0);
				hash = mix(hash, objectId(entry.result));
				hash = mix(hash, objectId(entry.args));
				hash = mix(hash, entry.startedAt);
				hash = mix(hash, entry.endedAt ?? 0);
			}
			currentTurnSignature = hash;
		}

		function recordEntries(entries: TranscriptEntry[]) {
			for (const entry of entries) {
				currentTurnLastEntry = entry;
				recordSignature(entry);
				if (entry.kind === 'assistant') {
					// Non leggiamo i blocchi di testo dell'assistente attivo durante
					// lo streaming per evitare invalidazioni reattive a ogni frame
					// (il footer del turno attivo verra calcolato solo a fine streaming).
					const isStreamingActive = session.isStreaming && entry.id === session.activeAssistantId;
					if (!isStreamingActive) {
						const texts = textsOfAssistant(entry);
						for (const text of texts) currentTurnAssistantTexts.push(text);
					}
					if (entry.usage?.cost?.total) {
						currentTurnCost += entry.usage.cost.total;
					}
					currentTurnSpeed.add(entry.usage?.output, entry.genMs);
					if (entry.model) {
						currentTurnModel = entry.model;
						currentTurnProvider = entry.provider || session.model?.provider || undefined;
					}
					if (typeof entry.messageTs === 'number') {
						currentTurnAssistantTs = entry.messageTs;
					}
				} else if (entry.kind === 'tool') {
					if (currentUserEntryId === -1) currentTurnToolCalls++;
					addToolToTurnDiff(currentTurnDiff, entry);
					if (entry.startedAt && (!currentTurnStartMs || entry.startedAt < currentTurnStartMs)) {
						currentTurnStartMs = entry.startedAt;
					}
					if (entry.endedAt && entry.endedAt > currentTurnEndMs) {
						currentTurnEndMs = entry.endedAt;
					}
				}
			}
		}

		/** Risposta ancora in scrittura, esclusa dal testo del turno (0 = nessuna). */
		function streamingActive(): number {
			return session.isStreaming && session.activeAssistantId !== null ? session.activeAssistantId + 1 : 0;
		}

		/** Riusa i metadati di un turno gia' visto, se non e' cambiato. */
		function cachedFooter(userEntryId: number): TurnFooterData | null {
			if (currentTurnStartIndex < 0) return null;
			const cached = turnCache.get(userEntryId);
			if (
				!cached ||
				cached.lastEntry !== currentTurnLastEntry ||
				cached.signature !== currentTurnSignature ||
				cached.streamingActive !== streamingActive() ||
				cached.fallbackProvider !== session.model?.provider
			) {
				return null;
			}
			turnCacheStamp.set(userEntryId, turnCacheGeneration);
			return cached.data;
		}

		function storeFooter(userEntryId: number, data: TurnFooterData): TurnFooterData {
			turnCache.set(userEntryId, {
				lastEntry: currentTurnLastEntry,
				signature: currentTurnSignature,
				streamingActive: streamingActive(),
				fallbackProvider: session.model?.provider,
				data
			});
			turnCacheStamp.set(userEntryId, turnCacheGeneration);
			return data;
		}

		function currentFooterData(): TurnFooterData {
			return {
				assistantText: currentTurnAssistantTexts.join('\n\n'),
				toolCallsCount: currentTurnToolCalls,
				durationMs: currentTurnEndMs > currentTurnStartMs ? currentTurnEndMs - currentTurnStartMs : 0,
				model: currentTurnModel,
				provider: currentTurnProvider || session.model?.provider || undefined,
				cost: currentTurnCost > 0 ? currentTurnCost : undefined,
				tokensPerSecond: currentTurnSpeed.tokensPerSecond,
				userTranscriptId: currentTurnUserId,
				assistantTs: currentTurnAssistantTs,
				diff: turnDiffOrUndefined()
			};
		}

		turnCacheGeneration += 1;

		for (let i = 0; i < displayItems.length; i++) {
			const item = displayItems[i];
			const isUser = item.kind === 'single' && item.entry.kind === 'user';

			if (isUser) {
				// A pagine il primo turno puo' essere tagliato: senza la sua domanda i totali sarebbero parziali.
				const whole = historyStart === null || currentUserEntryId !== -1;
				if (whole && currentTurnStartIndex >= 0 && (currentTurnAssistantTexts.length > 0 || currentTurnToolCalls > 0)) {
					const data = cachedFooter(currentUserEntryId) ?? storeFooter(currentUserEntryId, currentFooterData());
					map.set(i - 1, { ...data, headsUp: headsUpForTurn(currentUserEntryId, false) });
				}
				currentUserEntryId = item.entry.id;
				currentTurnStartIndex = i;
				currentTurnLastEntry = item.entry;
				currentTurnToolCalls = calls.get(currentUserEntryId) ?? 0;
				currentTurnSignature = currentTurnToolCalls;
				currentTurnAssistantTexts = [];
				currentTurnCost = 0;
				currentTurnSpeed = new TurnSpeed();
				currentTurnModel = undefined;
				currentTurnProvider = undefined;
				currentTurnStartMs = 0;
				currentTurnEndMs = 0;
				currentTurnUserId = item.entry.id;
				currentTurnAssistantTs = null;
				currentTurnDiff = emptyTurnDiff();
			} else {
				if (currentTurnStartIndex === -1) {
					currentTurnStartIndex = i;
				}
				if (item.kind === 'single') {
					recordEntries([item.entry]);
				} else if (item.kind === 'tool-group' || item.kind === 'system-group') {
					recordEntries(item.entries as unknown as TranscriptEntry[]);
				} else if (item.kind === 'subagent-outcome') {
					// Un `wait` e' gia' contato nel suo gruppo di strumenti.
					recordEntries(item.entries.filter((entry) => entry.kind !== 'tool'));
				} else if ((item.kind === 'todo-trace' && item.countTool) || item.kind === 'subagent-trace' || item.kind === 'ask-trace') {
					recordEntries([item.entry]);
				} else if (item.kind === 'corsia-trace') {
					recordEntries([item.entry]);
				}
			}
		}

		// Un turno ceduto con lavoro ancora in background non e' concluso: il
		// risultato del job lo fara' ripartire, e il piè lo farebbe sembrare finito.
		if (
			currentTurnStartIndex >= 0
			&& historyStart === null
			&& !session.isStreaming
			&& !session.backgroundPending
			&& !hasRunningTool
			&& (currentTurnAssistantTexts.length > 0 || currentTurnToolCalls > 0)
		) {
			const data = cachedFooter(currentUserEntryId) ?? storeFooter(currentUserEntryId, currentFooterData());
			map.set(displayItems.length - 1, { ...data, headsUp: headsUpForTurn(currentUserEntryId, true) });
		}

		// Potatura: i turni non piu' incontrati (finestra scorsa, storia riscritta)
		// non servono, e la cache non deve crescere con la chat.
		for (const [userId] of turnCache) {
			if (turnCacheStamp.get(userId) !== turnCacheGeneration) {
				turnCache.delete(userId);
				turnCacheStamp.delete(userId);
			}
		}

		return map;
	});
	function entryKind(item: DisplayItem): 'user' | 'system' | 'content' {
		// Classifica l'item per il ritmo verticale: il confine di turno
		// (messaggio utente) merita piu' distacco dal turno precedente; le
		// righe di sistema consecutive (notice/system-chip/system-group/retry/ttsr/compaction)
		// restano ravvicinate perche' sono note a margine; le tessere di contenuto
		// (tool-group, subagent-outcome, subagent-result) prendono il respiro pieno di --space-3.
		if (item.kind === 'tool-group') return 'content';
		if (item.kind === 'system-group') return 'system';
		if (item.kind === 'todo-trace' || item.kind === 'subagent-trace' || item.kind === 'subagent-outcome' || item.kind === 'ask-trace' || item.kind === 'corsia-trace') return 'content';
		if (item.kind === 'loop-giro' || item.kind === 'loop-sep' || item.kind === 'loop-end') return 'system';
		const k = item.entry.kind;
		if (k === 'user') return 'user';
		// Le risposte dell'intervista dell'obiettivo sono bolle dell'utente.
		if (k === 'guided-goal') {
			const part = item.entry.part;
			if (part === 'command' || part === 'answer') return 'user';
			if (part === 'started' || part === 'note') return 'system';
			return 'content';
		}
		if (k === 'notice' || k === 'system-chip' || k === 'compaction' || k === 'retry' || k === 'ttsr') return 'system';
		if (k === 'subagent-result') return 'content';
		if (k === 'plan' && (item.entry.kind === 'plan') && (item.entry.variant === 'enter' || item.entry.variant === 'exit')) return 'system';
		return 'content';
	}

	/**
	 * Segnalibri visibili: la storia intera piu' le eventuali entry provvisorie
	 * quando `entries` e' ancora vuoto. Le voci presenti nella finestra ma
	 * nascoste dal rendering (gruppi ripiegati, chip interni spenti) restano
	 * fuori: un tick deve portare a una riga vera.
	 */
	const timelineSource = $derived(
		session.entries.length === 0 ? visibleEntries : session.entries
	);
	// Le risposte concluse non cambiano piu': non rilessicare lo storico
	// quando arriva un token o si apre un gruppo.
	const codeMarks = new WeakMap<TimelineMark, TimelineMark[]>();
	function appendCodeMarks(mark: TimelineMark, out: TimelineMark[]) {
		if (mark.entry.kind !== 'assistant' || mark.entryId === session.activeAssistantId) return;
		let cached = codeMarks.get(mark);
		if (!cached) {
			cached = [];
			for (const block of mark.entry.blocks) {
				if (block.type !== 'text' || !/```|~~~|^ {4}/m.test(block.text)) continue;
				for (const token of lexMarkdown(block.text)) {
					if (token.type !== 'code' || token.lang?.startsWith('ui:')) continue;
					cached.push({ ...mark, kind: 'code', codeIndex: cached.length,
						preview: token.text.slice(0, 220).trim() });
				}
			}
			codeMarks.set(mark, cached);
		}
		out.push(...cached);
	}
	const askMarks = new WeakMap<TimelineMark, { result: ToolEntry['result']; marks: TimelineMark[] }>();
	function appendAskMarks(mark: TimelineMark, out: TimelineMark[]) {
		const entry = mark.entry;
		if (entry.kind !== 'tool' || !entry.result) {
			out.push(mark);
			return;
		}
		const saved = askMarks.get(mark);
		if (saved && saved.result === entry.result) {
			out.push(...saved.marks);
			return;
		}
		const history = buildAskHistory(entry.args, entry.result);
		const marks = [history.headline ? { ...mark, preview: history.headline.slice(0, 220) } : mark];
		if (history.answerAvailable) {
			marks.push({ ...mark, kind: 'answer',
				preview: history.answers.flatMap(a => [...a.choices, a.clarification, a.note]).filter(Boolean).join(' · ').slice(0, 220) });
		}
		askMarks.set(mark, { result: entry.result, marks });
		out.push(...marks);
	}
	function rowId(item: DisplayItem): number | undefined {
		if ('entry' in item) return item.entry.id;
		if (item.kind === 'subagent-outcome') return item.id;
		if (item.kind === 'tool-group') return item.entries.find(entry => entry.kind === 'tool')?.id;
	}
	const effectiveTimelineMarks = $derived.by((): TimelineMark[] => {
		const marks = timelineIndex.marks(timelineSource);
		if (marks.length === 0) return marks;
		const loaded = new Set<number>();
		for (const entry of visibleEntries) loaded.add(entry.id);
		const displayed = new Set<number>();
		for (const item of displayItems) {
			const id = rowId(item);
			if (id !== undefined) displayed.add(id);
		}
		const out: TimelineMark[] = [];
		for (const mark of marks) {
			if (loaded.has(mark.entryId) && !displayed.has(mark.entryId)) continue;
			if (mark.kind === 'ask') appendAskMarks(mark, out);
			else out.push(mark);
			if (mark.kind === 'assistant') appendCodeMarks(mark, out);
		}
		return out;
	});
	$effect(() => {
		if (!visible) return;
		const publish = onTimelineMarks;
		if (!publish) return;
		const marks = effectiveTimelineMarks;
		// Chat legge e azzera le posizioni delle tacche prima della misura.
		// Queste letture non devono riattivare la pubblicazione delle tacche.
		untrack(() => publish(marks));
	});

	/** Larghezze delle due righe di ogni segnaposto: variano per non sembrare un elenco. */
	const PENDING_WIDTHS: readonly (readonly [string, string])[] = [
		['38%', '22%'],
		['86%', '64%'],
		['72%', '41%']
	];

	/** Segnaposto della ricostruzione progressiva; `null` se non c'e' niente in arrivo. */
	const historyPending = $derived.by(() => {
		const load = session.transcriptLoad;
		if (!load) return null;
		const remaining = load.total === null ? null : Math.max(0, load.total - load.loaded);
		if (remaining === 0) return null;
		return {
			rows: Math.min(remaining ?? PENDING_WIDTHS.length, PENDING_WIDTHS.length),
			label:
				load.total === null
					? m.l10n_agentcmp_transcript_loading()
					: m.l10n_agentcmp_transcript_loading_count({ loaded: load.loaded, total: load.total })
		};
	});

	let transcriptEl = $state<HTMLElement | null>(null);
	let disableAnimations = $state(false);

	// Memoria dell'effetto, non stato: se fossero $state l'effetto che le
	// scrive dipenderebbe anche da loro.
	let lastRenderedSessionId: string | null = null;
	let prevEntriesCount = 0;

	/**
	 * Disabilita le animazioni di ingresso (chatReveal) durante i caricamenti massivi:
	 * cambio sessione iniziale, ripresa da storico (resume) o ricostruzione transcript.
	 * Mantiene le animazioni fluide per i singoli messaggi nuovi che arrivano in tempo reale.
	 * Registra un perf mark quando il rendering massivo e' terminato nel DOM.
	 */
	$effect(() => {
		const currentSessionId = session.sessionId ?? null;
		const currentCount = session.entries.length;
		const isRebuilding = session.isRebuildingTranscript;
		const isAttaching = session.isAttaching;
		const isResuming = session.isResuming;

		const isNewSession = currentSessionId !== lastRenderedSessionId;
		const countDelta = currentCount - prevEntriesCount;
		// La ricostruzione progressiva e' fatta per essere vista: i blocchi che
		// arrivano entrano con la loro animazione invece di comparire di colpo.
		const isProgressive = session.transcriptLoad !== null;
		const isBulk = !isProgressive && (isNewSession || isRebuilding || isAttaching || isResuming || countDelta > 2);

		if (isBulk && currentCount > 0) {
			disableAnimations = true;
			void tick().then(() => {
				perfMark('session', `transcript rendered ${currentCount} entries`);
				requestAnimationFrame(() => {
					disableAnimations = false;
				});
			});
		}

		lastRenderedSessionId = currentSessionId;
		prevEntriesCount = currentCount;
	});
	async function handleShowEarlier() {
		if (!transcriptEl) {
			session.showEarlier();
			return;
		}

		const scrollContainer = (transcriptEl.closest('.scroll-area') || transcriptEl.parentElement || document.scrollingElement) as HTMLElement | null;
		const firstRow = transcriptEl.querySelector('.entry-row') as HTMLElement | null;
		const topOffsetBefore = firstRow ? firstRow.getBoundingClientRect().top : null;
		const prevScrollHeight = scrollContainer ? scrollContainer.scrollHeight : 0;
		const prevScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;

		disableAnimations = true;
		session.showEarlier();
		await tick();

		if (firstRow && scrollContainer && topOffsetBefore !== null) {
			const topOffsetAfter = firstRow.getBoundingClientRect().top;
			const diff = topOffsetAfter - topOffsetBefore;
			if (Math.abs(diff) > 0) {
				scrollContainer.scrollTop = prevScrollTop + diff;
			}
		} else if (scrollContainer && prevScrollHeight > 0) {
			const delta = scrollContainer.scrollHeight - prevScrollHeight;
			if (delta > 0) {
				scrollContainer.scrollTop = prevScrollTop + delta;
			}
		}

		requestAnimationFrame(() => {
			disableAnimations = false;
		});
	}
</script>

<div
	bind:this={transcriptEl}
	class="transcript"
	class:is-empty={visibleEntries.length === 0}
	aria-busy={session.isStreaming}
>
	{#if earlierCount > 0 && !session.transcriptLoad}
		<div class="earlier-bar">
			<button type="button" class="earlier-btn ui-press" onclick={() => historyStart === null ? handleShowEarlier() : onPage?.(earlierCount - 1)}>
				{m.l10n_agentcmp_load_earlier({ count: earlierCount })}
			</button>
		</div>
	{/if}

	{#if visibleEntries.length === 0}
		<!-- Stesso componente per caricamento e chat vuota: il lockup in fil di
		     ferro si riempie sul posto quando omp e' pronto. -->
		<OmpWelcome {visible} loading={session.isLoading} />
	{:else}
		{#each displayItems as item, i (itemKey(item))}
			{@const kind = entryKind(item)}
			{@const prevKind = i > 0 ? entryKind(displayItems[i - 1]) : null}
			<div
				class="entry-row"
				data-display-index={i}
				data-entry-id={rowId(item)}
				class:turn-boundary={kind === 'user' && i > 0}
				class:after-user={prevKind === 'user'}
				class:system-tight={kind === 'system' && prevKind === 'system'}
				in:chatReveal={{ duration: disableAnimations || historyStart !== null || !visible || (rowId(item) ?? Infinity) <= session.adoptedEntryId ? 0 : 210 }}
			>
				{#if kind === 'user'}<TurnRule at={item.kind === 'single' && item.entry.kind === 'user' ? item.entry.messageTs : undefined} seed={i} />{/if}
				{#if item.kind === 'tool-group'}
					<ToolGroup entries={item.entries} activeAssistantId={session.activeAssistantId}
						liveTurn={historyStart === null && session.isStreaming && i === displayItems.length - 1} />
				{:else if item.kind === 'todo-trace'}
					<TodoTraceRow trace={item.trace} />
				{:else if item.kind === 'subagent-trace'}
					<SubagentTrace entry={item.entry} subagents={session.subagents} {outcomes}
						busy={session.isStreaming || session.backgroundPending} />
				{:else if item.kind === 'subagent-outcome'}
					<RowBoundary name="subagent-outcome"><SubagentOutcomes jobs={item.jobs} /></RowBoundary>
				{:else if item.kind === 'ask-trace'}
					<AskTrace entry={item.entry} />
				{:else if item.kind === 'corsia-trace'}
					{@const corsia = rendererFor(item.entry.toolName)}
					<RowBoundary name={`corsia-${item.entry.toolName}`}>
						<corsia.component
							name={item.entry.toolName}
							args={item.entry.args}
							result={item.entry.result}
							running={item.entry.running}
							toolCallId={item.entry.toolCallId}
							origin={item.entry.origin}
						/>
					</RowBoundary>
				{:else if item.kind === 'system-group'}
					<NoticeGroup entries={item.entries} fresh={!disableAnimations} />
				{:else if item.kind === 'loop-giro'}
					<LoopTranscriptRow
						kind="giro"
						loop={session.loop}
						n={item.n}
						open={item.open}
						headline={item.headline}
						onToggle={() => (openGiri = { ...openGiri, [item.id]: !item.open })}
					/>
				{:else if item.kind === 'loop-sep'}
					<LoopTranscriptRow kind="sep" n={item.n} />
				{:else if item.kind === 'loop-end'}
					<LoopTranscriptRow kind="end" loop={session.loop} />
				{:else if item.entry.kind === 'user' && item.entry.loopStart}
					<LoopTranscriptRow
						kind="start"
						loop={session.loop?.id === item.entry.loopStart ? session.loop : null}
						prompt={item.entry.content}
					/>
				{:else if item.entry.kind === 'user'}
					{@const approved = parseApprovedPlanMessage(item.entry.content)}
					{#if approved}
						<RowBoundary name="plan-approved"><PlanApprovedCard {approved} /></RowBoundary>
					{:else}
						<UserMessage
							entry={item.entry}
							planBadge={session.plan.isPlanPrompt(item.entry)}
							planBadgeText={session.plan.isLab ? m.plan_lab_badge() : m.plan_badge()}
						/>
					{/if}
				{:else if item.entry.kind === 'assistant'}
					<AssistantText
						entry={item.entry}
						streaming={item.entry.id === session.activeAssistantId}
					/>
				{:else if item.entry.kind === 'tool'}
					<ToolGroup entries={[item.entry]} activeAssistantId={session.activeAssistantId} liveTurn={item.entry.running} />
				{:else if item.entry.kind === 'subagent-result'}
					<RowBoundary name="subagent-result"><SubagentResultCard entry={item.entry} /></RowBoundary>
				{:else if item.entry.kind === 'system-chip'}
					<SystemChip entry={item.entry} fresh={!disableAnimations} />
				{:else if item.entry.kind === 'notice'}
					<NoticeRow entry={item.entry} fresh={!disableAnimations} />
				{:else if item.entry.kind === 'parallel-work'}
					<RowBoundary name="parallel-work"><ParallelWorkRow entry={item.entry} {session} {outcomes} readOnly={!uiHooks.branch} /></RowBoundary>
				{:else if item.entry.kind === 'compaction'}
					<CompactionRow entry={item.entry} fresh={!disableAnimations} />
				{:else if item.entry.kind === 'retry'}
					<RetryRow entry={item.entry} fresh={!disableAnimations} />
				{:else if item.entry.kind === 'ttsr'}
					<TtsrRow entry={item.entry} fresh={!disableAnimations} />
				{:else if item.entry.kind === 'lane-landing'}
					<RowBoundary name="lane-landing"><LaneLandingCard entry={item.entry} /></RowBoundary>
				{:else if item.entry.kind === 'plan'}
					<RowBoundary name="plan"><PlanEntryView {session} entry={item.entry} /></RowBoundary>
				{:else if item.entry.kind === 'guided-goal'}
					<RowBoundary name="guided-goal"><GuidedGoalEntry entry={item.entry} {session} /></RowBoundary>
				{/if}
				{#if browserShots.has(i)}
					{@const last = browserShots.get(i)!}
					<BrowserTurnShot path={last.path} step={last.step} toolCallId={last.toolCallId} />
				{/if}
			</div>
			{@const footer = turnFootersByIndex.get(i)}
			{#if footer}
				{#if footer.headsUp}
					{@const hu = footer.headsUp}
					<TurnHeadsUp
						headsUp={hu}
						onGoto={hu.targetEntryId !== null ? () => gotoHeadsUpTarget(hu.targetEntryId) : undefined}
						onDismiss={() => headsUpSeen.markSeen(session.sessionId, hu.text)}
					/>
				{/if}
				<!-- Il controllo costa una chiamata: solo dove si lavora, non nei cassetti di sola lettura. -->
				{@const reviewTurn =
					uiHooks.branch && footer.assistantText && typeof footer.userTranscriptId === 'number'
						? { userEntryId: footer.userTranscriptId, assistantTs: footer.assistantTs ?? null }
						: null}
				{@const review = reviewTurn ? turnReviews.get(session, reviewTurn) : null}
				{@const gaps = todoGapsFor(footer.userTranscriptId, i === displayItems.length - 1)}
				<TurnFooter
					data={footer}
					reviewing={review?.status === 'running'}
					onReview={reviewTurn ? () => void turnReviews.run(session, reviewTurn) : undefined}
				/>
				{#if review || gaps}
					<TurnReview
						{review}
						{gaps}
						onEvidence={gotoReviewEvidence}
						onQuote={gotoReviewQuote}
						onName={(path, line) => uiHooks.openFile(path, line)}
						onClose={() => reviewTurn && turnReviews.dismiss(session, reviewTurn)}
					/>
				{/if}
			{/if}
		{/each}
		{#if historyPending}
			<!-- Messaggi dello storico non ancora arrivati: segnaposto sotto quelli
			     gia' disegnati, finche' omp non manda l'ultima pagina. -->
			<div
				class="history-pending"
				role="status"
				aria-live="polite"
				transition:chatReveal={{ duration: 180, blur: 3, distance: 2 }}
			>
				{#each PENDING_WIDTHS.slice(0, historyPending.rows) as widths, i (i)}
					<div class="pending-row" aria-hidden="true">
						<GhostText width={widths[0]} seed={i * 2} />
						<GhostText width={widths[1]} seed={i * 2 + 1} />
					</div>
				{/each}
				<span class="pending-label">{historyPending.label}</span>
			</div>
		{/if}
	{/if}


	{#if historyStart !== null}
		<div class="earlier-bar">
			<button type="button" class="earlier-btn ui-press" onclick={() => onPage?.((historyStart ?? 0) + RENDER_WINDOW)}>
				{m.chat_timeline_next()}
			</button>
		</div>
	{:else if showStartupIndicator}
		<div
			class="agent-activity"
			transition:chatReveal={{ duration: 180, blur: 3, distance: 2 }}
		>
			<ActivityIndicator
				startedAt={session.seededPrompt?.createdAt}
				label={m.chat_session_starting_label()}
			/>
		</div>
	{:else if session.paused}
		<div class="agent-activity in-turn-idle" role="status">
			<IconPause size={13} aria-hidden="true" />
			<span>{hasRunningTool ? m.pause_row_finishing() : m.pause_row()}</span>
		</div>
	{:else if showInTurnIdle}
		<div class="agent-activity in-turn-idle rv-blur" role="status" aria-live="polite">
			<CharWave active={visible} />
			<span>{m.chat_v2_thinking_streaming()}</span>
		</div>
	{:else if session.backgroundPending}
		<BackgroundWait jobs={session.backgroundJobs} />
	{/if}
</div>

<style>
	.transcript {
		display: flex;
		flex-direction: column;
		/* Il padding destro arriva dalla colonna di lettura: 12 px in readable
		   (simmetrico al composer), oppure la gutter della rotaia in full (D086). */
		padding: var(--space-3) var(--transcript-pad-right, clamp(35px, 3vw, 49px)) var(--space-6) var(--space-3);
		min-width: 0;
		user-select: text;
	}

	/* Ritmo verticale: niente gap uniforme. Ogni entry porta il proprio
	   margin-top, cosi' il confine di turno (utente) puo' distanziarsi di
	   piu' delle righe di sistema consecutive fra loro. */
	.entry-row {
		margin-top: var(--space-3);
		min-width: 0;
		user-select: text;
		/* PERF-011: le righe fuori vista non si disegnano. `auto` fa ricordare
		   l'altezza reale dopo il primo disegno, quindi la stima da 96 px vale
		   solo per le righe mai viste e il cursore della rotaia si assesta lì. */
		content-visibility: auto;
		contain-intrinsic-size: auto 96px;
	}

	.entry-row:first-child {
		margin-top: 0;
	}

	.entry-row.turn-boundary {
		margin-top: var(--space-6);
	}

	.entry-row.after-user {
		margin-top: var(--space-4);
	}

	.entry-row.system-tight {
		margin-top: var(--space-1);
	}

	/* Arrivo dal clic sull'heads-up: un lampo neutro, solo `from` (From-Only Rule). */
	.entry-row:global(.headsup-flash) {
		animation: headsup-flash 1.4s var(--ease-out, ease-out);
		border-radius: var(--radius-md);
	}

	@keyframes headsup-flash {
		from {
			background: color-mix(in oklch, var(--warn) 14%, transparent);
		}
	}

	/* Arrivo da un tick della cronologia: gamma neutra dell'accento, solo
	   `from`; il movimento ridotto la spegne con la regola globale. */
	.entry-row:global(.timeline-land) {
		animation: timeline-land 1.05s var(--ease-out, ease-out);
		border-radius: var(--radius-md);
	}

	@keyframes timeline-land {
		from {
			background-color: color-mix(in srgb, var(--brand) 14%, transparent);
			box-shadow: 0 0 0 5px color-mix(in srgb, var(--brand) 10%, transparent);
		}
	}

	.agent-activity {
		margin-top: var(--space-3);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: fit-content;
		min-height: 26px;
	}

	.agent-activity.in-turn-idle {
		font-size: 13.5px;
		color: var(--ink-muted);
		user-select: none;
	}

	.history-pending {
		margin-top: var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.pending-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.pending-label {
		font-size: var(--text-xs);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
		user-select: none;
	}



	.transcript.is-empty {
		flex: 1;
		justify-content: center;
		padding-right: var(--space-3);
	}

	.earlier-bar {
		display: flex;
		justify-content: center;
		padding: var(--space-1) 0;
	}

	.earlier-btn {
		background: var(--bg-hover);
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		padding: var(--space-1) var(--space-3);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.earlier-btn:hover {
		color: var(--ink);
		border-color: var(--line-strong);
	}

</style>
