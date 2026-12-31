<!--
  DesignSurface.svelte — Studio Design nella colonna centrale (o in una finestra
  staccata, SD-014).

  Una versione per richiesta (SD-017), le tavole in griglia o una alla volta
  (SD-018), due versioni o varianti affiancate (SD-005, SD-020), le opzioni di
  un prototipo portate in chat (SD-019), la specifica del design approvato
  (SD-009) e la posizione dell'archivio (SD-015).

  Le versioni le scrive l'agente: la superficie rilegge l'archivio quando
  arriva una notifica (`revision`) e, mentre e' visibile, controlla le cime
  ogni pochi secondi. La griglia segue l'agente dal vivo; finche' l'utente ha
  una tavola aperta, la versione che ha davanti resta ferma, a meno che non
  scelga lui di passare a quella nuova.

  Le versioni gia' lette stanno in un lettore per progetto (SD-025): il numero
  cambia al clic e la tavola vecchia resta a video finche' la nuova non c'e'.
  Il controllo periodico non annulla mai un cambio chiesto dall'utente.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke as invokeLocal } from '#lib/backend/ipc.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import GhostText from '#lib/ui/GhostText.svelte';
	import CharWave from '#lib/ui/CharWave.svelte';
	import { rvLift, trayFold } from '#lib/agent/motion.ts';
	import {
		IconCheck,
		IconChevronDown,
		IconChevronLeft,
		IconChevronRight,
		IconClose,
		IconColumns3,
		IconLayoutGrid,
		IconListTodo,
		IconMore,
		IconPlay,
		IconRefresh,
		IconSend
	} from '#lib/icons.ts';
	import DesignCanvas from './DesignCanvas.svelte';
	import SpecPanel from './SpecPanel.svelte';
	import VersionsMenu from './VersionsMenu.svelte';
	import {
		createDesignReader,
		designChanges,
		designHistory,
		designOverview,
		designShot,
		designSpec,
		markDesign,
		setDesignStorage,
		type BoardChanges,
		type DesignOverview,
		type DesignStorage,
		type DesignView
	} from './archive.ts';
	import { boardKey, defaultValues, KEY_OWNERS, type BoardKey, type OptionValues } from './boards.ts';
	import { SPACE_OWNERS, zoomKey, type ZoomCommand } from './navigation.ts';
	import { IS_MAC, MOD_LABEL } from '#lib/utils/platform.ts';
	import { approvalMessage, implementMessage, optionsMessage, type DesignRef } from './chatMessage.ts';
	import { boardStatus, nextStreams, progressOf, showsConstruction, showsStreams, streamBoards, type BoardStatus, type StreamBoard, type WorkingMark } from './construction.ts';
	import { containsEmbed, newDesign, pageFrames, type FrameBox } from './document.ts';
	import { liveBuilds } from './liveBuild.svelte.ts';
	import { listParts, type Part } from './parts.ts';
	import { designJobs } from './jobs.svelte.ts';
	import { latestRound, roundsOf, type DesignEvent, type DesignRound, type DesignSave } from './rounds.ts';
	import { openRows, specText, type DesignSpec } from './spec.ts';

	let {
		projectPath,
		projectId = null,
		laneId = null,
		sessionId = null,
		designId = null,
		revision = 0,
		detached = false,
		active = true,
		onDetached,
		onAbandoned,
		onDesignChange,
		openDesigns = [],
		onOpenDesign,
		onToChat,
		onOpenChat
	}: {
		projectPath: string;
		/** Chat a cui torna la finestra staccata. */
		projectId?: string | null;
		laneId?: string | null;
		/** Chat aperta nella corsia. */
		sessionId?: string | null;
		/** Il design della scheda; `null`: quello aggiornato per ultimo. */
		designId?: string | null;
		/** Cresce quando l'agente annuncia una versione nuova. */
		revision?: number;
		detached?: boolean;
		/** Falso quando la scheda e' nascosta: l'archivio non si interroga. */
		active?: boolean;
		/** La finestra staccata si e' aperta: la scheda si chiude. */
		onDetached?: () => void;
		/** La scrittura che creava questo design si e' interrotta: la scheda non ha niente da mostrare. */
		onAbandoned?: () => void;
		/** Il design mostrato e il suo nome, per la scheda o il titolo della finestra. */
		onDesignChange?: (id: string, name: string) => void;
		/** Design gia' aperti in una scheda: non si ripropongono. */
		openDesigns?: readonly string[];
		/** Apre un altro design nella sua scheda; senza, lo mostra qui. */
		onOpenDesign?: (id: string, name: string) => void;
		/** Prepara il testo nel composer, senza inviarlo. */
		onToChat?: (text: string) => void | Promise<void>;
		onOpenChat?: (sessionId: string, prompt: string | null) => void;
	} = $props();

	const backend = useProjectBackend();
	const POLL_MS = 2500;
	/** Sotto questa soglia il cambio di versione pare immediato: nessun segno di attesa. */
	const SLOW_MS = 150;
	/** Quanto resta a video l'esito riuscito sul controllo usato. */
	const DONE_MS = 1600;

	type Side = { view: DesignView; round: DesignRound; initial: Record<string, OptionValues> };
	type Action = 'approve' | 'chat' | 'implement' | 'storage' | 'live' | 'detach';
	interface Task {
		status: 'running' | 'done' | 'failed';
		/** Il nome del controllo usato, per dire in barra cosa non e' riuscito. */
		label: string;
		error: string;
		retry: () => void;
	}

	const uid = $props.id();

	let overview = $state<DesignOverview | null>(null);
	let selected = $state<string | null>(untrack(() => designId));
	/** Il design della scheda non e' (piu') nell'archivio. */
	let missing = $state(false);
	let history = $state.raw<DesignSave[]>([]);
	/** Versione davanti all'utente. */
	let view = $state.raw<DesignView | null>(null);
	/** Vero se l'utente ha scelto lui una versione vecchia. */
	let pinned = $state(false);
	/** Vero da quando apre una tavola: da li' la versione non cambia da sola. */
	let held = $state(false);
	let openId = $state<string | null>(null);
	let zoom = $state<number | 'fit' | null>(null);
	/** Scelte salvate con la versione, fissate quando la si apre. */
	let initial = $state.raw<Record<string, OptionValues>>({});
	let values = $state<Record<string, OptionValues>>({});
	let changed = $state.raw<BoardChanges | null>(null);
	let side = $state.raw<Side | null>(null);
	let sideId = $state<string | null>(null);
	let spec = $state.raw<{ spec: DesignSpec; text: string } | null>(null);
	let specOpen = $state(false);
	let specBusy = $state(false);
	let shot = $state.raw<{ name: string; url: string } | null>(null);
	let error = $state<string | null>(null);
	/** Versione o confronto che non si e' aperto. */
	let failure = $state.raw<{ message: string; retry: () => void } | null>(null);
	let tasks = $state.raw<Partial<Record<Action, Task>>>({});
	let canvas = $state<DesignCanvas | null>(null);
	let sideCanvas = $state<DesignCanvas | null>(null);
	let sidePane = $state<HTMLElement | null>(null);
	let surface = $state<HTMLDivElement | null>(null);
	const previousKeys = IS_MAC ? 'Ctrl+Fn+↑' : m.design_keys_previous();
	const nextKeys = IS_MAC ? 'Ctrl+Fn+↓' : m.design_keys_next();
	let moreOpen = $state(false);
	let boardsOpen = $state(false);
	let liveOpen = $state(false);
	let liveNote = $state('');
	let storageOpen = $state(false);
	let storageDraft = $state<DesignStorage>({ mode: 'studio' });
	/** Versione chiesta dall'utente e non ancora a video. */
	let wanted = $state.raw<DesignRound | null>(null);
	let slow = $state(false);
	let preload = $state.raw<Array<{ key: string; doc: DesignView['doc']; meta: DesignView['meta'] }>>([]);
	let flash = $state.raw<{ token: number; ids: string[] } | null>(null);
	/** Turni al lavoro; `undefined`: la macchina abbinata non lo dice. */
	let marks = $state.raw<WorkingMark[] | undefined>(undefined);
	/** Tavole che stanno arrivando in streaming, comprese quelle in attesa del salvataggio. */
	let streams = $state.raw<StreamBoard[]>([]);
	/** Quelle che hanno gia' qualcosa da vedere. */
	let visibleStreams = $state.raw<ReadonlySet<string>>(new Set());
	/** Tavole del turno in corso; null: tutte, o non ancora note. */
	let stoneNames = $state.raw<ReadonlySet<string> | null>(null);
	/** L'ultima versione guardata mentre veniva costruita: a turno finito si scava li'. */
	let builtRound = $state<string | null>(null);
	// Ogni richiesta asincrona ha un numero: una risposta arrivata dopo un'
	// altra scelta non deve sostituire la versione che l'utente sta vedendo.
	// `epoch` cambia con il design o il progetto e scarta le letture di prima.
	let epoch = 0;
	let showRequest = 0;
	let sideRequest = 0;
	let flashToken = 0;
	let slowTimer: ReturnType<typeof setTimeout> | undefined;
	/** Cima del design a cui corrisponde la storia letta. */
	let loadedTip: string | null = null;
	let refreshing: Promise<void> | null = null;
	let refreshAgain = false;
	/** Le differenze fra due salvataggi non cambiano mai. */
	const changes = new Map<string, BoardChanges>();

	const reader = $derived(createDesignReader(backend.invoke, projectPath));
	const current = $derived(overview?.designs.find((d) => d.id === selected) ?? null);
	const rounds = $derived(roundsOf(history));
	const latest = $derived(latestRound(rounds, history));
	const shown = $derived(rounds.find((round) => view !== null && round.saves.includes(view.hash)) ?? null);
	const shownIndex = $derived(shown ? rounds.indexOf(shown) : -1);
	/** Il numero in barra: cambia al clic, prima del contenuto. */
	const picked = $derived(wanted ? (rounds.find((round) => round.key === wanted!.key) ?? wanted) : shown);
	const pickedIndex = $derived(picked ? rounds.indexOf(picked) : -1);
	const neighbours = $derived(shownIndex < 0 ? '' : [rounds[shownIndex + 1]?.hash, rounds[shownIndex - 1]?.hash].filter(Boolean).join(' '));
	const pending = $derived(latest && view && latest.hash !== view.hash ? latest : null);
	const frames = $derived(view ? pageFrames(view.doc) : []);
	const board = $derived(frames.find((f) => f.id === openId) ?? null);
	const boardIndex = $derived(board ? frames.indexOf(board) : -1);
	const live = $derived(view && board ? containsEmbed(view.doc, board.id) : false);
	const options = $derived(board ? (view?.meta[board.id]?.options ?? []) : []);
	const jobs = $derived(selected ? designJobs.for(projectPath, backend.machine, selected) : []);
	const busyBoards = $derived((overview?.busy ?? []).filter((b) => b.designId === selected).map((b) => b.boardId));
	const working = $derived(board !== null && busyBoards.includes(board.id));
	const chatOptions = $derived(!working && options.length > 0 && onToChat !== undefined);

	// ---- costruzione a vista (SD-031) ------------------------------------------
	/** Le chiamate `publish_boards` in corso che riguardano questo design. */
	const sources = $derived(
		selected && projectId ? liveBuilds.forDesign({ projectKey: projectId, machine: backend.machine }, selected, overview?.designs.length === 1, overview !== null && current === null) : []
	);
	const progress = $derived(progressOf(selected ?? '', marks, rounds, sources));
	const shownWorked = $derived(shown !== null && progress.keys.has(shown.key));
	const following = $derived(
		showsConstruction({
			pinned,
			viewHash: view?.hash ?? null,
			latestHash: latest?.hash ?? null,
			open: openId !== null,
			worked: shownWorked || (shown !== null && shown.key === builtRound)
		})
	);
	/** Design ancora senza versioni: si vede la prima mentre l'agente la scrive (SD-040). */
	const drafting = $derived(view === null && (sources.length > 0 || streams.length > 0));
	const DRAFT = newDesign('');
	const construction = $derived(following ? { live: shownWorked, names: stoneNames } : drafting ? { live: true, names: null } : null);
	const streaming = $derived(drafting || showsStreams({ construction: following, open: openId !== null, held, worked: shownWorked }));
	const agentAtWork = $derived(shownWorked || (streaming && progress.active));

	// Spezzato: il preprocessore scambierebbe il tag scritto qui per lo stile del componente.
	const SHARED_CSS = new RegExp(`<${'style'} data-studio-shared>([\\s\\S]*?)</${'style'}>`);
	/** Le tavole a video, come le vede chi le riconosce in una scrittura. */
	const streamFrames = $derived(
		frames.map((frame) => {
			const interactive = containsEmbed(view!.doc, frame.id);
			return { ...frame, interactive, css: (interactive && SHARED_CSS.exec(view!.doc.nodes[frame.id]?.html ?? '')?.[1]) || null };
		})
	);

	/** Ricaricate e in scrittura: una chiamata finita resta finche' l'archivio non e' riletto. */
	const settling = new Set<string>();
	$effect(() => {
		const shownTab = active;
		// Nascosta e senza tavole in scrittura non c'e' niente da togliere: i frammenti non si leggono.
		if (!shownTab && untrack(() => streams.length) === 0) return;
		const current = streamBoards(sources, streamFrames);
		untrack(() => {
			const next = nextStreams(streams, current, shownTab);
			if (!next.list.length && !streams.length) return;
			if (!shownTab && next.list.length === streams.length) return;
			streams = next.list;
			const saved = next.settling.filter((key) => !settling.has(key));
			if (!saved.length) return;
			for (const key of saved) settling.add(key);
			void refresh().then(() => {
				for (const key of saved) settling.delete(key);
				streams = streams.filter((board) => !saved.includes(board.key));
			});
		});
	});

	$effect(() => {
		if (shownWorked) builtRound = shown!.key;
	});

	// Finita la scrittura senza un salvataggio (interrotta o rifiutata) la scheda
	// aperta in anticipo si chiude; se il design c'e', `view` e' gia' arrivata.
	let drafted = false;
	$effect(() => {
		if (drafting) drafted = true;
		else if (view) drafted = false;
		else if (drafted && active && missing) {
			drafted = false;
			onAbandoned?.();
		}
	});

	// Le tavole del turno: solo quelle nuove o cambiate nelle versioni al lavoro.
	let workedKeys = '';
	/** Cambia solo con un salvataggio del turno, non a ogni frammento in arrivo. */
	const workedSaves = $derived(rounds.filter((round) => progress.keys.has(round.key)).map((round) => `${round.key}:${round.hash}`).join(' '));
	$effect(() => {
		if (!workedSaves) return;
		untrack(() => {
			const worked = rounds.filter((round) => progress.keys.has(round.key));
			const keys = worked.map((round) => round.key).join(' ');
			if (keys !== workedKeys) stoneNames = null;
			workedKeys = keys;
			if (worked.some((round) => !round.base)) return;
			void loadChanges(worked).then(
				(diffs) => {
					if (keys === workedKeys) stoneNames = new Set([...diffs.values()].flatMap((diff) => [...diff.added, ...diff.changed]));
				},
				// Senza il confronto restano candidate tutte: la pietra copre solo parti vuote.
				() => {}
			);
		});
	});

	const partsByNode = new WeakMap<object, Part[]>();
	function savedParts(id: string): Part[] {
		const node = view?.doc.nodes[id];
		if (node?.component !== 'Embed' || !node.html) return [];
		let parts = partsByNode.get(node);
		if (!parts) partsByNode.set(node, (parts = listParts(node.html)));
		return parts;
	}

	function statusText(status: BoardStatus): string {
		if (status.kind === 'writing') return m.design_writing_code({ size: Math.max(1, Math.round(status.bytes / 1024)) });
		if (status.kind === 'incomplete') return m.design_incomplete({ parts: status.missing.join(', ') });
		return status.part ? m.design_working_part(status.part) : m.design_in_progress();
	}

	const labels = $derived.by(() => {
		const out: Record<string, { kind: 'working' | 'incomplete'; text: string }> = {};
		const arriving = streaming ? streams : [];
		const put = (id: string, parts: readonly Part[], working: boolean, stream: StreamBoard | undefined) => {
			const status = boardStatus({
				parts,
				working,
				// I byte servono solo finche' non c'e' niente da vedere: poi non si ricodifica tutto a ogni frammento.
				stream: stream ? { visible: visibleStreams.has(stream.key), bytes: visibleStreams.has(stream.key) ? 0 : new Blob([stream.html]).size } : null
			});
			if (status) out[id] = { kind: status.kind === 'incomplete' ? 'incomplete' : 'working', text: statusText(status) };
		};
		for (const frame of frames) {
			const parts = savedParts(frame.id);
			// Senza le differenze del turno si sa solo di chi ha ancora parti vuote.
			const inRound =
				shownWorked &&
				following &&
				(stoneNames?.has(frame.name) || (stoneNames === null && (!shown!.base || parts.some((part) => !part.done))));
			put(frame.id, parts, inRound || busyBoards.includes(frame.id), arriving.find((stream) => stream.frameId === frame.id));
		}
		for (const stream of arriving) if (stream.frameId === null) put(stream.key, [], true, stream);
		return out;
	});

	// A turno finito la griglia accende una volta sola le tavole cambiate (SD-028).
	let wasWorked: string | null = null;
	$effect(() => {
		const worked = shownWorked ? shown!.key : null;
		const ended = wasWorked !== null && worked === null && shown?.key === wasWorked;
		wasWorked = worked;
		if (!ended) return;
		untrack(() => {
			if (openId === null && following) void flashChanged(shown!, view!, showRequest);
		});
	});

	async function flashChanged(round: DesignRound, target: DesignView, mine: number) {
		const diff = (await loadChanges([round])).get(round.hash);
		if (mine !== showRequest || !diff) return;
		const ids = pageFrames(target.doc)
			.filter((f) => !round.base || diff.added.includes(f.name) || diff.changed.includes(f.name))
			.map((f) => f.id);
		if (ids.length) flash = { token: ++flashToken, ids };
	}
	/** Vicine della tavola aperta; in tondo, come le frecce della tastiera. */
	const previousBoard = $derived(board && frames.length > 1 ? frames[(boardIndex - 1 + frames.length) % frames.length]! : null);
	const nextBoard = $derived(board && frames.length > 1 ? frames[(boardIndex + 1) % frames.length]! : null);
	const boardLabel = $derived(
		board ? board.name : frames.length === 1 ? m.design_board_count_one() : m.design_board_count({ count: frames.length })
	);
	const specDone = $derived.by(() => {
		if (!spec) return null;
		const counted = spec.spec.rows.filter((row) => !row.excluded).length;
		return `${counted - openRows(spec.spec).length}/${counted}`;
	});
	/** Gli altri design, dal piu' recente (l'ordine dell'archivio). */
	const others = $derived((overview?.designs ?? []).filter((d) => d.id !== selected && !openDesigns.includes(d.id)));
	const specRound = $derived(spec ? (rounds.find((round) => round.saves.includes(spec!.spec.rev)) ?? null) : null);
	const shotUrl = $derived(shot && shot.name === spec?.spec.shot ? shot.url : null);

	// Il confronto che sta uscendo continua a leggere la sua versione fino alla
	// fine del movimento, anche se `side` e' gia' vuoto.
	let lastSide: Side | null = null;
	const sideShown = $derived.by(() => (side ? (lastSide = side) : lastSide));

	const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

	/** La stessa tavola in un'altra versione: per id, poi per nome (le vecchie cambiavano id). */
	function sameBoard(target: DesignView, from: FrameBox | null): string | null {
		if (!from) return null;
		const list = pageFrames(target.doc);
		return (list.find((f) => f.id === from.id) ?? list.find((f) => f.name === from.name))?.id ?? null;
	}

	/** Un controllo per volta; chi chiede nel frattempo ne ottiene uno in coda. */
	function refresh(): Promise<void> {
		// Una scheda nascosta non interroga l'archivio: rilegge quando torna.
		if (!active) return Promise.resolve();
		if (refreshing) {
			refreshAgain = true;
			return refreshing;
		}
		refreshing = (async () => {
			try {
				do {
					refreshAgain = false;
					await poll();
				} while (active && refreshAgain);
			} finally {
				refreshing = null;
			}
		})();
		return refreshing;
	}

	/**
	 * Una versione nuova prende da sola il posto di quella davanti: finche'
	 * l'utente non ne tiene una, oppure sta guardando costruire proprio questa
	 * (la griglia, o una tavola con parti ancora da scrivere).
	 */
	function follows(next: DesignRound): boolean {
		if (!held) return true;
		if (next.key !== shown?.key || !progress.keys.has(next.key)) return false;
		return openId === null || streams.some((s) => s.frameId === openId) || savedParts(openId).some((part) => !part.done);
	}

	/** Vero se la superficie deve raggiungere l'ultima versione da sola. */
	const behind = () => !wanted && !pinned && !!latest && view?.hash !== latest.hash && follows(latest);

	/** Rilegge le cime; se il design seguito e' cambiato rilegge la storia. */
	async function poll() {
		const path = projectPath;
		try {
			const next = await designOverview(backend.invoke, path);
			if (!active || path !== projectPath) return;
			overview = next;
			error = null;
			if (!selected) {
				const newest = next.designs[0]?.id;
				if (!newest) return;
				reset(newest);
				marks = next.working;
				await load();
				return;
			}
			// Chi comincia vale subito; chi finisce solo dopo aver riletto la storia,
			// altrimenti la versione di prima parrebbe finita con le parti vuote.
			if (next.working) marks = [...(marks ?? []), ...next.working.filter((w) => !marks?.some((k) => k.turn === w.turn && k.designId === w.designId))];
			if (!current) {
				// Sparito: non si passa a un altro. Le tavole lette si liberano.
				if (view || history.length) reset(selected);
				missing = true;
				return;
			}
			missing = false;
			if (current.tip !== loadedTip || !view || behind()) await load();
			if (path === projectPath) marks = next.working;
		} catch (err) {
			if (path === projectPath) error = describe(err);
		}
	}

	function reset(id: string | null) {
		epoch++;
		showRequest++;
		sideRequest++;
		clearTimeout(slowTimer);
		slow = false;
		wanted = null;
		loadedTip = null;
		preload = [];
		flash = null;
		failure = null;
		tasks = {};
		selected = id;
		missing = false;
		history = [];
		view = null;
		pinned = false;
		held = false;
		openId = null;
		zoom = null;
		side = null;
		spec = null;
		specOpen = false;
		shot = null;
		values = {};
		changed = null;
		marks = undefined;
		streams = [];
		visibleStreams = new Set();
		stoneNames = null;
		workedKeys = '';
		builtRound = null;
		wasWorked = null;
	}

	const isSpec = (save: DesignSave) => save.event?.kind === 'spec';

	async function load() {
		const id = selected;
		if (!id) return;
		const at = epoch;
		const tip = current?.tip ?? null;
		try {
			// Se una specifica c'e' gia', storia e specifica si leggono insieme.
			const [saves, early] = await Promise.all([
				designHistory(backend.invoke, projectPath, id),
				spec || history.some(isSpec) ? designSpec(backend.invoke, projectPath, id) : undefined
			]);
			const nextSpec = early !== undefined ? early : saves.some(isSpec) ? await designSpec(backend.invoke, projectPath, id) : null;
			if (at !== epoch) return;
			const coming = latestRound(roundsOf(saves), saves);
			// La versione che arrivera' da sola si legge prima di toccare la storia:
			// storia e tavole cambiano insieme e la pietra non sparisce nel mezzo.
			if (view && coming && coming.hash !== view.hash && !wanted && !pinned && follows(coming)) {
				await reader.at(id, coming.hash).catch(() => {});
				if (at !== epoch) return;
			}
			history = saves;
			spec = nextSpec;
			loadedTip = tip;
			if (latest && (!view || behind()) && !wanted) await show(latest, true);
		} catch (err) {
			if (at === epoch) error = describe(err);
		}
	}

	/**
	 * Mette a video una versione. `auto`: arriva da sola, non l'ha scelta
	 * l'utente. Vince l'ultima richiesta. Risponde se la versione e' a video.
	 */
	async function show(round: DesignRound, auto = false): Promise<boolean> {
		const id = selected;
		if (!id) return false;
		const mine = ++showRequest;
		const old = round.key !== latest?.key;
		clearTimeout(slowTimer);
		slow = false;
		failure = null;
		if (!auto) wanted = round;
		try {
			let next = reader.peek(id, round.hash);
			if (!next) {
				slowTimer = setTimeout(() => (slow = true), SLOW_MS);
				next = await reader.at(id, round.hash);
				if (mine !== showRequest) return false;
			}
			// Durante la lettura l'utente puo' aver aperto una tavola: non si cambia sotto.
			if (auto && view && (pinned || !follows(round))) return false;
			apply(next, round, auto, old, mine);
			return true;
		} catch (err) {
			if (mine !== showRequest) return false;
			wanted = null;
			failure = { message: m.design_show_failed({ number: round.number, error: describe(err) }), retry: () => void show(round) };
			return false;
		} finally {
			if (mine === showRequest) {
				clearTimeout(slowTimer);
				slow = false;
			}
		}
	}

	// Tutto in un passo sincrono: la tela deve vedere insieme vista, scelte e chiave.
	function apply(next: DesignView, round: DesignRound, auto: boolean, old: boolean, mine: number) {
		const arrived = auto && view !== null;
		const target = sameBoard(next, board);
		openId = target;
		held = target !== null;
		pinned = !auto && old;
		wanted = null;
		flash = null;
		error = null;
		if (side?.round.key === round.key) side = null;
		// La stessa versione scelta di nuovo tiene le scelte fatte sulla tavola.
		if (next !== view) {
			view = next;
			initial = round.choices;
			values = {};
			changed = null;
		}
		void annotate(next, round, arrived, mine);
	}

	async function annotate(next: DesignView, round: DesignRound, arrived: boolean, mine: number) {
		try {
			const diff = (await loadChanges([round])).get(round.hash);
			if (mine !== showRequest || !diff || !round.base) return;
			changed = diff;
			// Mentre il turno scrive non si lampeggia a ogni salvataggio: una volta, alla fine.
			if (!arrived || openId !== null || progress.keys.has(round.key)) return;
			const ids = pageFrames(next.doc)
				.filter((f) => diff.added.includes(f.name) || diff.changed.includes(f.name))
				.map((f) => f.id);
			if (ids.length) flash = { token: ++flashToken, ids };
		} catch (err) {
			if (mine === showRequest) error = describe(err);
		}
	}

	async function loadChanges(list: DesignRound[]): Promise<Map<string, BoardChanges>> {
		const id = selected;
		const keyOf = (round: DesignRound) => `${round.base ?? ''}:${round.hash}`;
		const missing = list.filter((round) => !changes.has(keyOf(round)));
		if (id && missing.length) {
			const found = await designChanges(backend.invoke, projectPath, id, missing.map((round) => ({ base: round.base, rev: round.hash })));
			missing.forEach((round, index) => changes.set(keyOf(round), found[index]!));
		}
		return new Map(list.flatMap((round) => (changes.has(keyOf(round)) ? [[round.hash, changes.get(keyOf(round))!] as const] : [])));
	}

	/** Affianca una versione (o una variante della stessa) a quella che si sta guardando. */
	async function beside(round: DesignRound, wanted?: string) {
		const id = selected;
		if (!id || !view) return;
		const mine = ++sideRequest;
		failure = null;
		try {
			const next = reader.peek(id, round.hash) ?? (await reader.at(id, round.hash));
			if (id !== selected || mine !== sideRequest) return;
			// Dalla griglia si parte dalla prima tavola cambiata: e' quella da giudicare.
			if (!board) {
				const diff = (await loadChanges([round])).get(round.hash);
				if (mine !== sideRequest) return;
				openBoard((frames.find((f) => diff?.changed.includes(f.name)) ?? frames[0])?.id ?? null);
			}
			sideId = wanted ?? sameBoard(next, frames.find((f) => f.id === openId) ?? null) ?? pageFrames(next.doc)[0]?.id ?? null;
			side = { view: next, round, initial: round.choices };
			specOpen = false;
		} catch (err) {
			if (mine === sideRequest) failure = { message: m.design_show_failed({ number: round.number, error: describe(err) }), retry: () => void beside(round, wanted) };
		}
	}

	function openBoard(id: string | null) {
		openId = id;
		if (!id) {
			side = null;
			// In griglia non si prova niente: si torna a seguire l'agente, anche
			// verso una versione arrivata intanto. La prova lasciata resta viva
			// nei livelli tenuti (SD-026) e si ritrova con la freccia.
			held = false;
			if (pending && !pinned) void show(pending);
			return;
		}
		held = true;
		// Il riquadro cliccato nella griglia sparisce: senza fuoco qui, le frecce non arrivano.
		void tick().then(() => {
			if (document.activeElement === document.body) surface?.focus({ preventScroll: true });
		});
	}

	/** Torna alla griglia con il fuoco sulla tavola da cui si esce. */
	function leaveBoard() {
		const from = openId;
		openBoard(null);
		if (from) void canvas?.focusBoard(from);
	}

	function step(by: number) {
		if (!frames.length) return;
		openBoard(frames[(boardIndex + by + frames.length) % frames.length]!.id);
	}

	/** Nel riquadro affiancato i tasti cambiano la sua tavola; il fuoco resta li'. */
	function stepSide(key: BoardKey) {
		if (key === 'grid' || !side) return;
		const list = pageFrames(side.view.doc);
		if (list.length < 2) return;
		const at = list.findIndex((f) => f.id === sideId);
		sideId = list[(at + (key === 'next' ? 1 : -1) + list.length) % list.length]!.id;
		sidePane?.focus({ preventScroll: true });
	}

	function onSideKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		const key = boardKey(event, KEY_OWNERS);
		if (!key || key === 'grid') return;
		stepSide(key);
		event.preventDefault();
	}

	// ---- zoom, trascinamento e scorrimento collegato (SD-043…SD-047) -----------
	/** Barra spaziatrice premuta: vale per entrambe le tele. */
	let grab = $state(false);
	/** Con questa pressione si e' trascinato: il pulsante col fuoco non deve scattare. */
	let dragged = false;
	/** Il riquadro che l'utente sta usando: l'altro lo segue. */
	let leader: 'main' | 'side' = 'main';

	function follow() {
		const [from, to] = leader === 'main' ? [canvas, sideCanvas] : [sideCanvas, canvas];
		const point = from?.position();
		if (point) to?.moveTo(point);
	}

	// Aprendo il confronto o cambiando tavola, scala o spazio si riparte dallo stesso punto.
	$effect(() => {
		void openId;
		void sideId;
		leader = 'main';
	});
	$effect(() => {
		if (!canvas || !sideCanvas) return;
		void openId;
		void sideId;
		void canvas.scale();
		void sideCanvas.scale();
		void tick().then(follow);
	});

	function runZoom(command: ZoomCommand) {
		leader = 'main';
		canvas?.command(command);
	}

	function setGrab(held: boolean) {
		if (held && !grab) dragged = false;
		grab = held;
	}

	/** Il tasto riguarda la tela: fuoco qui dentro, o nessun fuoco e puntatore qui sopra. */
	function onWindowKeydown(event: KeyboardEvent) {
		if (!active || event.defaultPrevented || !surface || !(event.target instanceof Element)) return;
		if (!surface.contains(event.target) && !(event.target === document.body && surface.matches(':hover'))) return;
		const command = zoomKey(event);
		if (command) {
			event.preventDefault();
			return runZoom(command);
		}
		if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.target.closest(SPACE_OWNERS)) return;
		// Un pulsante col fuoco scatta al rilascio, se nel frattempo non si e' trascinato.
		if (!event.target.closest('button, summary, [role="button"]')) event.preventDefault();
		setGrab(true);
	}

	function onWindowKeyup(event: KeyboardEvent) {
		if (event.key !== ' ' || !grab) return;
		grab = false;
		if (dragged) event.preventDefault();
	}

	/** Un altro design: nella sua scheda, o qui nella finestra che non ne ha. */
	function chooseDesign(id: string, name: string) {
		moreOpen = false;
		if (onOpenDesign) return onOpenDesign(id, name);
		reset(id);
		onDesignChange?.(id, name);
		void refresh();
	}

	const refFor = (round: DesignRound, target: FrameBox | null): DesignRef => ({
		designId: selected!,
		designName: current?.name ?? selected!,
		version: round.number,
		...(target ? { boardId: target.id, boardName: target.name } : {})
	});

	async function mark(event: DesignEvent, nextSpec?: { text: string; base: string }) {
		if (!selected) return;
		await markDesign(backend.invoke, projectPath, selected, event, nextSpec);
		await refresh();
	}

	function setTask(key: Action, task: Task | null) {
		const next = { ...tasks };
		if (task) next[key] = task;
		else delete next[key];
		tasks = next;
	}

	/**
	 * Un'azione per controllo alla volta, con attesa ed esito (SD-030). Riprova
	 * rilancia lo stesso lavoro, che ricorda i passi gia' riusciti.
	 */
	async function act(key: Action, label: string, work: () => Promise<unknown>) {
		if (tasks[key]?.status === 'running') return;
		const retry = () => void act(key, label, work);
		setTask(key, { label, status: 'running', error: '', retry });
		// Cambiato design, `tasks` e' vuoto e l'esito non riguarda piu' nessuno.
		const mine = () => tasks[key]?.retry === retry;
		try {
			await work();
			if (!mine()) return;
			setTask(key, { label, status: 'done', error: '', retry });
			setTimeout(() => {
				if (mine() && tasks[key]?.status === 'done') setTask(key, null);
			}, DONE_MS);
		} catch (err) {
			if (mine()) setTask(key, { label, status: 'failed', error: describe(err), retry });
		}
	}

	const markOf = (task: Task) => (task.status === 'done' ? 'completed' : task.status);
	// L'errore di un pannello aperto si legge li' dentro: in barra solo se e' chiuso.
	const failedTasks = $derived(
		(Object.entries(tasks) as Array<[Action, Task]>).filter(
			([key, task]) => task.status === 'failed' && !(key === 'storage' && storageOpen) && !(key === 'live' && liveOpen)
		)
	);

	/** Versione, tavola e stato completo delle opzioni nel composer (SD-019). */
	function toChat() {
		if (!shown || !board || !view || !onToChat) return;
		const state = $state.snapshot(values[board.id] ?? defaultValues(options));
		const event: DesignEvent = { kind: 'choices', rev: view.hash, board: board.id, values: state };
		const text = optionsMessage(refFor(shown, board), options, state);
		let sent = false;
		void act('chat', m.design_to_chat(), async () => {
			if (!sent) await onToChat(text);
			sent = true;
			await mark(event);
		});
	}

	function approve() {
		if (!shown || !view) return;
		const undo = shown.approved;
		const rev = view.hash;
		const ref = refFor(shown, null);
		const label = undo ? m.design_unapprove() : m.design_approve({ number: shown.number });
		let marked = false;
		void act('approve', label, async () => {
			if (!marked) await mark({ kind: undo ? 'unapprove' : 'approve', rev });
			marked = true;
			if (!undo) await onToChat?.(approvalMessage(ref));
		});
	}

	function implement() {
		const round = specRound;
		if (!round || !onToChat) return;
		const text = implementMessage(refFor(round, null));
		void act('implement', m.design_spec_to_chat(), async () => onToChat(text));
	}

	/** Rifiuta se la scrittura non riesce: l'errore lo mostra il pannello. */
	async function changeSpec(next: DesignSpec) {
		if (!spec) return;
		specBusy = true;
		try {
			const confirming = next.confirmed && !spec.spec.confirmed;
			const round = specRound;
			await mark({ kind: 'spec', rev: next.rev }, { text: specText(next), base: spec.text });
			// Confermare la specifica e' approvare la versione a cui si riferisce.
			// La specifica ormai e' scritta: se fallisce solo questo, si riprova da qui.
			if (confirming && round && !round.approved) await act('approve', m.design_approve({ number: round.number }), () => mark({ kind: 'approve', rev: next.rev }));
		} catch (err) {
			// La specifica potrebbe essere cambiata altrove: si rilegge per riprovare.
			loadedTip = null;
			void refresh();
			throw err;
		} finally {
			specBusy = false;
		}
	}

	async function pickSpecBoard(name: string) {
		if (specRound && view && !specRound.saves.includes(view.hash) && !(await show(specRound))) return;
		const target = (view ? pageFrames(view.doc) : []).find((f) => f.name === name || f.id === name);
		if (target) openBoard(target.id);
	}

	function makeLive() {
		if (!shown || !board) return;
		const ref = { ...refFor(shown, board), boardId: board.id, boardName: board.name };
		const note = liveNote;
		void act('live', m.design_make_live(), async () => {
			try {
				await designJobs.start(backend, projectPath, ref, note, () => void refresh());
				liveOpen = false;
				liveNote = '';
			} finally {
				void refresh();
			}
		});
	}

	function detach() {
		moreOpen = false;
		void act('detach', m.design_detach(), async () => {
			await invokeLocal('design_window_open', {
				args: { projectPath, machine: backend.machine, designId: selected, projectId, laneId, title: current?.name ?? 'Studio Design' }
			});
			onDetached?.();
		});
	}

	function openStorage() {
		moreOpen = false;
		storageDraft = { mode: overview?.storage.mode ?? 'studio', folder: overview?.storage.folder ?? 'design' };
		setTask('storage', null);
		storageOpen = true;
	}

	function applyStorage() {
		const draft = $state.snapshot(storageDraft);
		void act('storage', m.design_storage(), async () => {
			const next = await setDesignStorage(backend.invoke, projectPath, draft);
			// L'archivio e' un altro: cio' che si e' letto non vale piu'.
			reader.clear();
			changes.clear();
			preload = [];
			loadedTip = null;
			if (overview) overview = { ...overview, storage: next };
			storageOpen = false;
			await refresh();
		});
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || !board) return;
		const key = boardKey(event, KEY_OWNERS);
		if (!key) return;
		if (key === 'grid') leaveBoard();
		else step(key === 'next' ? 1 : -1);
		event.preventDefault();
	}

	/** Lo stesso tasto premuto dentro il prototipo, che e' un documento a parte. */
	function onPrototypeKey(key: BoardKey) {
		if (key === 'grid') return leaveBoard();
		if (frames.length < 2) return;
		step(key === 'next' ? 1 : -1);
		// Il prototipo che aveva il fuoco esce di scena.
		surface?.focus({ preventScroll: true });
	}

	// Un altro progetto e' un altro archivio: il lettore di prima si svuota.
	$effect(() => {
		const opened = reader;
		return () => opened.clear();
	});

	let shownProject = untrack(() => projectPath);
	$effect.pre(() => {
		const path = projectPath;
		if (path === shownProject) return;
		shownProject = path;
		untrack(() => {
			reset(null);
			overview = null;
			error = null;
			changes.clear();
		});
	});

	// Precedente e successiva si leggono e si preparano dopo quella davanti.
	$effect(() => {
		if (!active) return;
		const hashes = neighbours ? neighbours.split(' ') : [];
		const id = selected;
		const source = reader;
		if (!id || !hashes.length) return;
		let alive = true;
		void (async () => {
			const ready: typeof preload = [];
			for (const hash of hashes) {
				try {
					const next = await source.at(id, hash);
					ready.push({ key: next.hash, doc: next.doc, meta: next.meta });
				} catch {
					// In anticipo: se non si legge, l'errore compare quando la si apre.
				}
				if (!alive) return;
			}
			preload = ready;
		})();
		return () => (alive = false);
	});

	// Immagine dell'app da mettere accanto al prototipo congelato (SD-011).
	$effect(() => {
		const name = specOpen ? spec?.spec.shot : undefined;
		if (!name) return;
		let alive = true;
		void designShot(backend.invoke, projectPath, name).then(
			(url) => {
				if (alive) shot = { name, url };
			},
			() => {}
		);
		return () => (alive = false);
	});

	// Il nome del design mostrato va sulla scheda. Se se ne chiede un altro non
	// ancora letto, quello vecchio non riporta indietro la finestra.
	$effect(() => {
		const shownDesign = current;
		if (!shownDesign) return;
		untrack(() => {
			if (!designId || designId === shownDesign.id) onDesignChange?.(shownDesign.id, shownDesign.name);
		});
	});

	// La scheda in attesa riceve il suo design; la finestra staccata uno nuovo.
	$effect(() => {
		const asked = designId;
		untrack(() => {
			if (!asked || asked === selected) return;
			reset(asked);
			void refresh();
		});
	});

	// I menu stanno nel top layer: una scheda che si nasconde li chiude.
	$effect(() => {
		if (active) return;
		moreOpen = false;
		boardsOpen = false;
		liveOpen = false;
	});

	// Mentre la superficie e' visibile si controllano le cime: un salvataggio
	// arrivato dall'altra macchina o da un'altra chat compare da solo. Una
	// notifica dell'agente, il cambio di progetto o il ritorno sulla scheda
	// rileggono subito.
	$effect(() => {
		void revision;
		void projectPath;
		if (!active) return;
		untrack(() => void refresh());
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void refresh();
		}, POLL_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:window onkeydown={onWindowKeydown} onkeyup={onWindowKeyup} onblur={() => (grab = false)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={surface} class="design-surface" tabindex="-1" onkeydown={onKeydown}>
	<!-- Tre zone: versione, tavola, azioni (SD-032). Il nome del design sta sulla scheda. -->
	<div class="design-toolbar">
		<div class="zone">
			{#if picked}
				<span class="version-nav" aria-busy={slow}>
					<button type="button" class="ui-button ui-button-ghost" disabled={pickedIndex >= rounds.length - 1} aria-label={m.design_previous_version()} onclick={() => void show(rounds[pickedIndex + 1]!)}><IconChevronLeft /></button>
					<VersionsMenu
						{rounds}
						shown={picked}
						{latest}
						{sessionId}
						loading={slow}
						working={progress.keys}
						atWork={agentAtWork}
						{loadChanges}
						onShow={(round) => void show(round)}
						onCompare={(round) => void beside(round)}
						onRename={(round, title) => mark({ kind: 'title', rev: round.hash, title })}
						onOpenChat={onOpenChat ? (round) => onOpenChat(round.sessionId!, history.find((save) => save.hash === round.hash)?.prompt ?? null) : undefined}
					/>
					<button type="button" class="ui-button ui-button-ghost" disabled={pickedIndex <= 0} aria-label={m.design_next_version()} onclick={() => void show(rounds[pickedIndex - 1]!)}><IconChevronRight /></button>
				</span>
			{/if}
		</div>
		<div class="zone">
			{#if view}
				<Tooltip text={m.design_all_boards()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost" aria-pressed={!board} aria-label={m.design_all_boards()} onclick={() => openBoard(null)}><IconLayoutGrid /></button>
				</Tooltip>
				<MenuButton
					open={boardsOpen}
					className="board-picker"
					title={board ? (live ? m.design_kind_live() : m.design_kind_still()) : m.design_board()}
					ariaLabel={`${m.design_board()}: ${boardLabel}`}
					hasPopup="listbox"
					dropdown
					width="280px"
					onToggle={() => (boardsOpen = !boardsOpen)}
					onClose={() => (boardsOpen = false)}
				>
					{#snippet trigger()}
						{#if live}<span class="play"><IconPlay aria-hidden="true" /></span>{/if}
						<span class="board-name">{boardLabel}</span>
						<IconChevronDown aria-hidden="true" />
					{/snippet}
					{#snippet children()}
						<div class="more" role="listbox" aria-label={m.design_board()}>
							{#each frames as frame (frame.id)}
								<button type="button" role="option" aria-selected={frame.id === openId} onclick={() => { boardsOpen = false; openBoard(frame.id); }}>
									<span class="row-name">{frame.name}</span>
									<small>{view && containsEmbed(view.doc, frame.id) ? m.design_kind_live() : m.design_kind_still()}</small>
								</button>
							{/each}
						</div>
					{/snippet}
				</MenuButton>
			{/if}
		</div>
		<div class="zone actions">
			{#if board}
				{@const note = labels[board.id]}
				<span class="contextual" in:rvLift={{ x: 8, distance: 0 }}>
					{#if note}
						<Tooltip text={note.text} placement="bottom">
							<span class="working" role="status">
								{#if note.kind === 'working'}<CharWave cells={5} />{/if}
								<span class="label" class:live-label={note.kind === 'working'}>{note.kind === 'working' ? note.text : m.design_incomplete_tag()}</span>
							</span>
						</Tooltip>
					{/if}
					{#if !working}
						{#if live}
							<Tooltip text={m.design_restart()} placement="bottom">
								<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_restart()} onclick={() => canvas?.restart(openId!)}><IconRefresh /></button>
							</Tooltip>
						{/if}
						{#if chatOptions}
							{@const task = tasks.chat}
							<Tooltip text={m.design_to_chat()} placement="bottom">
								<button type="button" class="ui-button ui-button-primary" aria-label={m.design_to_chat()} disabled={task?.status === 'running'} aria-busy={task?.status === 'running'} onclick={toChat}>
									{#if task}<StatusMark status={markOf(task)} />{:else}<IconSend />{/if}
									<span class="label chat">{m.design_to_chat()}</span>
								</button>
							</Tooltip>
						{:else if !live && !pinned && note?.kind !== 'working'}
							<MenuButton open={liveOpen} title={m.design_make_live()} hasPopup="dialog" align="right" width="320px" onToggle={() => (liveOpen = !liveOpen)} onClose={() => (liveOpen = false)}>
								{#snippet trigger()}<span class="trigger-icon"><IconPlay aria-hidden="true" /></span><span class="label live-label">{m.design_make_live()}</span>{/snippet}
								{#snippet children()}
									<form
										class="live-form"
										onsubmit={(event) => {
											event.preventDefault();
											makeLive();
										}}
									>
										<label for="{uid}-note">{m.design_make_live_question()}</label>
										<textarea id="{uid}-note" class="ui-input" rows="3" bind:value={liveNote} placeholder={m.design_make_live_hint()}></textarea>
										<p>{m.design_make_live_info()}</p>
										{#if tasks.live?.status === 'failed'}<p class="error" role="alert">{tasks.live.error}</p>{/if}
										<button type="submit" class="ui-button ui-button-primary" disabled={tasks.live?.status === 'running'}>
											{#if tasks.live}<StatusMark status={markOf(tasks.live)} />{/if}
											{tasks.live?.status === 'running' ? m.design_make_live_starting() : tasks.live?.status === 'failed' ? m.design_retry() : m.design_make_live_start()}
										</button>
									</form>
								{/snippet}
							</MenuButton>
						{/if}
					{/if}
				</span>
			{/if}
			{#if specDone}
				<Tooltip text={m.design_spec()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost" aria-label={`${m.design_spec()} ${specDone}`} aria-pressed={specOpen} onclick={() => { specOpen = !specOpen; side = null; }}>
						<IconListTodo />
						<span class="label count">{specDone}</span>
					</button>
				</Tooltip>
			{/if}
			{#if shown}
				{@const task = tasks.approve}
				<Tooltip text={m.design_beside()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_beside()} aria-pressed={side !== null} onclick={() => (side ? (side = null) : void beside(rounds[shownIndex + 1] ?? shown))}><IconColumns3 /></button>
				</Tooltip>
				<!-- Mai pieno: l'unico pulsante pieno della barra e' «Porta in chat». -->
				<Tooltip text={shownWorked ? m.design_approve_busy() : shown.approved ? m.design_unapprove() : m.design_approve({ number: shown.number })} placement="bottom">
					<!-- `aria-disabled`: il pulsante resta raggiungibile e il suggerimento dice perche'. -->
					<button
						type="button"
						class="ui-button ui-button-ghost approve"
						aria-label={shown.approved ? m.design_unapprove() : m.design_approve({ number: shown.number })}
						disabled={task?.status === 'running'}
						aria-disabled={shownWorked || undefined}
						aria-busy={task?.status === 'running'}
						onclick={() => {
							if (!shownWorked) approve();
						}}
					>
						{#if task}<StatusMark status={markOf(task)} />{:else}<IconCheck />{/if}
						<span class="label approve-label">{shown.approved ? m.design_approved() : m.design_approve_short()}</span>
					</button>
				</Tooltip>
			{/if}
			{#if overview}
				<MenuButton open={moreOpen} title={m.design_more()} align="right" width="250px" onToggle={() => (moreOpen = !moreOpen)} onClose={() => (moreOpen = false)}>
					{#snippet trigger()}<span class="trigger-icon"><IconMore aria-hidden="true" /></span>{/snippet}
					{#snippet children()}
						<div class="more">
							{#if others.length}
								<div class="others" role="group" aria-labelledby="{uid}-others">
									<span class="heading" id="{uid}-others">{m.design_open_other()}</span>
									{#each others as design (design.id)}
										<button type="button" role="menuitem" onclick={() => chooseDesign(design.id, design.name)}><span class="row-name">{design.name}</span></button>
									{/each}
								</div>
							{/if}
							{#if !detached}
								<button type="button" role="menuitem" disabled={tasks.detach?.status === 'running'} onclick={detach}>{m.design_detach()}</button>
							{/if}
							<button type="button" role="menuitem" onclick={openStorage}>{m.design_storage()} · {overview?.storage.mode === 'project' ? overview.storage.folder : m.design_storage_studio_short()}</button>
						</div>
					{/snippet}
				</MenuButton>
			{/if}
		</div>
	</div>

	{#if progress.active && !pinned && held && !(shownWorked && !pending)}
		<div class="bar" role="status" transition:trayFold>
			<CharWave cells={5} />
			<span>{m.design_agent_working({ number: progress.number! })}</span>
		</div>
	{:else if pending && !pinned && held && side?.round.key !== pending.key}
		<div class="bar" role="status" transition:trayFold>
			<span>
				{#if pending.key === shown?.key}{m.design_version_updated({ number: pending.number })}
				{:else if pending.titled}{m.design_version_ready({ number: pending.number, title: pending.title })}
				{:else if marks}{m.design_version_ready_plain({ number: pending.number })}
				{:else}{m.design_version_coming({ number: pending.number })}{/if}
			</span>
			<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={() => void show(pending)}>{m.design_open_version()}</button>
			<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={() => void beside(pending)}>{m.design_beside()}</button>
		</div>
	{:else if pinned && shown && latest}
		<div class="bar" role="status" transition:trayFold>
			<span>{m.design_viewing_old({ number: shown.number })}</span>
			<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={() => void show(latest)}>{m.design_follow_latest()}</button>
		</div>
	{/if}
	{#each jobs as job (job.token)}
		<div class="bar" class:failed={job.error} role="status" transition:trayFold>
			<span>{job.error ? m.design_job_error({ name: job.boardName, error: job.error }) : m.design_job_running({ name: job.boardName })}</span>
			<button type="button" class="ui-button ui-button-sm ui-button-ghost" onclick={() => (job.error ? designJobs.dismiss(job.token) : job.stop())}>{job.error ? m.design_dismiss() : m.design_job_stop()}</button>
		</div>
	{/each}
	<!-- Il pulsante del pannello della specifica non ha un posto suo per l'esito. -->
	{#if tasks.implement && tasks.implement.status !== 'failed'}
		<div class="bar" role="status" transition:trayFold>
			<StatusMark status={markOf(tasks.implement)} />
			<span>{m.design_spec_to_chat()}</span>
		</div>
	{/if}
	{#each failedTasks as [key, task] (key)}
		<div class="bar failed" role="alert" transition:trayFold>
			<span>{task.label}: {task.error}</span>
			<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={task.retry}>{m.design_retry()}</button>
			<button type="button" class="ui-button ui-button-sm ui-button-ghost" onclick={() => setTask(key, null)}>{m.design_dismiss()}</button>
		</div>
	{/each}
	{#if failure && view}
		<div class="bar failed" role="alert" transition:trayFold>
			<span>{failure.message}</span>
			<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={failure.retry}>{m.design_retry()}</button>
			<button type="button" class="ui-button ui-button-sm ui-button-ghost" onclick={() => (failure = null)}>{m.design_dismiss()}</button>
		</div>
	{/if}
	{#if error && view}
		<div class="bar failed" role="alert" transition:trayFold>
			<span>{error}</span>
			<button type="button" class="ui-button ui-button-sm ui-button-ghost" onclick={() => (error = null)}>{m.design_dismiss()}</button>
		</div>
	{/if}

	{#if storageOpen}
		{@const task = tasks.storage}
		<form
			class="storage-panel"
			transition:trayFold
			onsubmit={(e) => {
				e.preventDefault();
				applyStorage();
			}}
		>
			<fieldset>
				<legend>{m.design_storage_question()}</legend>
				<label class="choice">
					<input type="radio" name="design-storage" value="studio" checked={storageDraft.mode === 'studio'} onchange={() => (storageDraft = { mode: 'studio' })} />
					<span>
						<strong>{m.design_storage_studio()}</strong>
						<small>{m.design_storage_hint_studio()}</small>
					</span>
				</label>
				<label class="choice">
					<input
						type="radio"
						name="design-storage"
						value="project"
						checked={storageDraft.mode === 'project'}
						onchange={() => (storageDraft = { mode: 'project', folder: storageDraft.folder || 'design' })}
					/>
					<span>
						<strong>{m.design_storage_project()}</strong>
						<small>{m.design_storage_hint_project()}</small>
					</span>
				</label>
				{#if storageDraft.mode === 'project'}
					<label class="folder">
						<span>{m.design_storage_folder()}</span>
						<input class="ui-input" type="text" bind:value={storageDraft.folder} placeholder="design" spellcheck="false" />
					</label>
				{/if}
			</fieldset>
			{#if task?.status === 'failed'}<p class="error" role="alert">{task.error}</p>{/if}
			<div class="actions">
				<button type="button" class="ui-button ui-button-ghost" disabled={task?.status === 'running'} onclick={() => { storageOpen = false; setTask('storage', null); }}>{m.design_cancel()}</button>
				<button type="submit" class="ui-button ui-button-primary" disabled={task?.status === 'running'} aria-busy={task?.status === 'running'}>
					{#if task}<StatusMark status={markOf(task)} />{/if}
					{task?.status === 'failed' ? m.design_retry() : m.design_storage_apply()}
				</button>
			</div>
		</form>
	{/if}

	<div class="design-body">
		{#if !view && !drafting && (error || failure)}
			<div class="empty" role="alert">
				<p>{failure?.message ?? m.design_error({ error: error! })}</p>
				<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={() => (failure ? failure.retry() : void refresh())}>{m.design_retry()}</button>
			</div>
		{:else if missing && !drafting}
			<p class="empty" role="status">{m.design_missing()}</p>
		{:else if !selected && overview && overview.designs.length === 0}
			<p class="empty">{m.design_empty()}</p>
		{:else if !view && !drafting}
			<div class="empty loading" role="status">
				<span class="loading-line"><StatusMark status="running" />{m.design_loading()}</span>
				<GhostText width="100%" seed={3} />
				<GhostText width="70%" seed={7} />
			</div>
		{:else}
			<!-- La tela principale resta sempre la stessa: affiancare non ricarica la prova. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<section class="pane" aria-label={m.design_canvas_label()} onpointerenter={() => (leader = 'main')} onfocusin={() => (leader = 'main')}>
				{#if side && shown}
					<header class="pane-head">
						<strong>V{shown.number}</strong>
						<span>{Object.keys(initial).length || held ? m.design_yours() : shown.title}</span>
					</header>
				{/if}
				{#if board && view?.meta[board.id]?.note}<p class="note">{view.meta[board.id]!.note}</p>{/if}
				<div class="stage">
					<!-- La finestra staccata cambia design: la tela riparte da capo. -->
					{#key selected}
						<!-- Nascosta, la scheda non tiene pronte le versioni vicine. -->
						<DesignCanvas
							bind:this={canvas}
							doc={view?.doc ?? DRAFT}
							versionKey={view?.hash ?? 'draft'}
							meta={view?.meta}
							preload={active ? preload : []}
							{flash}
							{construction}
							streams={streaming ? streams : []}
							{labels}
							paused={!active}
							onStreamVisible={(key) => (visibleStreams = new Set([...visibleStreams, key]))}
							bind:openId={() => openId, openBoard}
							bind:zoom
							initialValues={initial}
							{changed}
							onValues={(id, next) => (values[id] = next)}
							onKey={onPrototypeKey}
							onBack={leaveBoard}
							grab={grab && active}
							onGrab={setGrab}
							onPan={() => (dragged = true)}
							onCommand={runZoom}
							onScroll={() => leader === 'main' && follow()}
						/>
					{/key}
					{#if previousBoard && nextBoard}
						<span class="side-step previous">
							<Tooltip text={`${previousBoard.name} · ← · ${previousKeys}`} placement="right-start">
								<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_previous_board()} onclick={() => step(-1)}><IconChevronLeft /></button>
							</Tooltip>
						</span>
						<span class="side-step next">
							<Tooltip text={`${nextBoard.name} · → · ${nextKeys}`} placement="bottom-end">
								<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_next_board()} onclick={() => step(1)}><IconChevronRight /></button>
							</Tooltip>
						</span>
					{/if}
					<span class="zoom">
						<Tooltip text={`${m.design_zoom_out()} · ${MOD_LABEL}−`} placement="top">
							<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_zoom_out()} onclick={() => runZoom('out')}>−</button>
						</Tooltip>
						<Tooltip text={`${canvas?.atFullSize() ? m.design_fit() : m.design_full_size()} · ${MOD_LABEL}0`} placement="top">
							<button type="button" class="ui-button ui-button-ghost percent" aria-label={canvas?.atFullSize() ? m.design_fit() : m.design_full_size()} onclick={() => runZoom('toggle')}>{Math.round((canvas?.scale() ?? 1) * 100)}%</button>
						</Tooltip>
						<Tooltip text={`${m.design_zoom_in()} · ${MOD_LABEL}+`} placement="top-end">
							<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_zoom_in()} onclick={() => runZoom('in')}>+</button>
						</Tooltip>
					</span>
				</div>
			</section>
			{#if side}
				{@const other = sideShown!}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<section bind:this={sidePane} class="pane second" tabindex="-1" onkeydown={onSideKeydown} onpointerenter={() => (leader = 'side')} onfocusin={() => (leader = 'side')} aria-label={m.design_compare_right()} transition:rvLift={{ x: 16, distance: 0 }}>
					<header class="pane-head">
						<select class="ui-select pick" aria-label={m.design_compare_right()} value={other.round.key} onchange={(e) => { const next = rounds.find((r) => r.key === e.currentTarget.value); if (next) void beside(next); }}>
							{#each rounds as round (round.key)}
								<option value={round.key}>V{round.number} · {round.title || m.design_untitled()}</option>
							{/each}
						</select>
						<select class="ui-select pick" aria-label={m.design_board()} bind:value={sideId}>
							{#each pageFrames(other.view.doc) as frame (frame.id)}
								<option value={frame.id}>{frame.name}</option>
							{/each}
						</select>
						<span class="toolbar-spacer"></span>
						<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_beside_close()} onclick={() => (side = null)}><IconClose /></button>
					</header>
					{#if sideId && other.view.meta[sideId]?.note}<p class="note">{other.view.meta[sideId]!.note}</p>{/if}
					<DesignCanvas bind:this={sideCanvas} grab={grab && active} onGrab={setGrab} onPan={() => (dragged = true)} onCommand={runZoom} onScroll={() => leader === 'side' && follow()} doc={other.view.doc} versionKey={other.view.hash} meta={other.view.meta} bind:openId={sideId} bind:zoom initialValues={other.initial} label={m.design_compare_right()} paused={!active} onKey={stepSide} />
				</section>
			{/if}
			{#if !side && specOpen && spec && shotUrl}
				<section class="pane second shot" aria-label={m.design_app_shot()} transition:rvLift={{ x: 16, distance: 0 }}>
					<header class="pane-head"><strong>{m.design_app_shot()}</strong></header>
					<div><img src={shotUrl} alt={m.design_app_shot()} /></div>
				</section>
			{/if}
			{#if !side && specOpen && spec}
				<div class="spec-slot" transition:rvLift={{ x: 16, distance: 0 }}>
					<SpecPanel
						spec={spec.spec}
						version={specRound?.number ?? null}
						busy={specBusy}
						onPick={(name) => void pickSpecBoard(name)}
						onChange={changeSpec}
						onImplement={onToChat && specRound ? implement : undefined}
					/>
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.design-surface {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		min-height: 0;
		background: var(--bg-sunken);
	}

	/* Riceve il fuoco solo per i tasti fra tavole: nessun anello. */
	.design-surface:focus {
		outline: none;
	}

	/* Stessa testata da 32 px dell'anteprima e dell'editor. Le colonne laterali
	   sono uguali finche' c'e' posto; se a destra ne serve di piu' il centro si
	   sposta, prima che un testo lasci il posto alla sola icona. */
	.design-toolbar {
		container: design-toolbar / inline-size;
		height: 32px;
		display: grid;
		grid-template-columns: minmax(min-content, 1fr) auto minmax(min-content, 1fr);
		align-items: center;
		column-gap: var(--space-2);
		padding: 0 var(--space-1);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
	}

	.design-toolbar .ui-button {
		--icon-size: 12px;
		gap: var(--space-1);
		white-space: nowrap;
	}

	.zone,
	.contextual,
	.working {
		display: flex;
		align-items: center;
		min-width: 0;
	}

	.zone.actions {
		justify-content: flex-end;
		gap: 2px;
	}

	.contextual {
		gap: 2px;
	}

	.working .label {
		min-width: 0;
		max-width: 28ch;
		overflow: hidden;
		text-overflow: ellipsis;
		font-variant-numeric: tabular-nums;
	}

	.approve[aria-disabled='true'] {
		opacity: 0.5;
		cursor: default;
	}

	.working {
		gap: var(--space-1);
		padding-inline: var(--space-1);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	/* La larghezza dipende solo dalla colonna, mai dal titolo: le frecce restano
	   ferme. Il titolo e' il primo a cedere spazio (VersionsMenu). */
	.version-nav {
		container: design-version / inline-size;
		display: flex;
		align-items: center;
		width: clamp(112px, 100cqw - 534px, 240px);
	}

	.version-nav > .ui-button {
		flex: none;
		padding-inline: 5px;
	}

	/* Solo il pulsante delle versioni: l'elenco aperto e' anche lui un discendente. */
	.version-nav > :global(.menu-button-container),
	.version-nav > :global(.menu-button-container > .tooltip-wrapper) {
		flex: 1;
		min-width: 0;
	}

	.version-nav :global(.versions-button) {
		width: 100%;
	}

	.design-toolbar :global(.board-picker) {
		max-width: clamp(96px, 18cqw, 200px);
		--icon-size: 12px;
	}

	.board-name,
	.row-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.play,
	.trigger-icon {
		display: inline-flex;
		flex: none;
	}

	.play {
		color: var(--brand-ink);
	}

	.count {
		font-variant-numeric: tabular-nums;
	}

	.zone .ui-button,
	.zone :global(.menu-button) {
		padding-inline: 6px;
	}

	/* Il testo lascia il posto a icona e suggerimento, un pezzo alla volta:
	   Rendi interattiva, Approva, conteggio della specifica, per ultimo «Porta
	   in chat», l'azione principale. */
	@container design-toolbar (max-width: 659px) {
		.label.live-label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}

	@container design-toolbar (max-width: 639px) {
		.label.approve-label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}

	@container design-toolbar (max-width: 559px) {
		.label.count {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}

	@container design-toolbar (max-width: 539px) {
		.label.chat {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}

	.stage {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
	}

	.side-step,
	.zoom {
		position: absolute;
		display: flex;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-raised);
		box-shadow: var(--shadow-raise);
		--icon-size: 14px;
	}

	.side-step {
		top: 50%;
		translate: 0 -50%;
	}

	.side-step.previous {
		left: var(--space-1);
	}

	/* A destra lascia libera la barra di scorrimento della lettura. */
	.side-step.next {
		right: var(--space-3);
	}

	.side-step .ui-button {
		padding-inline: 4px;
	}

	.zoom {
		right: var(--space-3);
		bottom: var(--space-3);
	}

	.zoom .ui-button {
		padding-inline: 8px;
	}

	.storage-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-base);
		font-size: var(--text-label);
	}

	.storage-panel fieldset {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
	}

	.storage-panel legend {
		margin-bottom: var(--space-2);
		font-weight: 600;
		color: var(--ink);
	}

	.choice {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		cursor: pointer;
	}

	.choice span {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.choice strong {
		font-weight: 500;
		color: var(--ink);
	}

	.choice small {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		max-width: 70ch;
	}

	.folder {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-left: 22px;
		color: var(--ink-muted);
	}

	.folder .ui-input {
		width: 24ch;
	}

	.error {
		margin: 0;
		color: var(--danger);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}

	.design-body {
		flex: 1;
		min-height: 0;
		display: flex;
	}

	.empty {
		margin: auto;
		max-width: 46ch;
		padding: var(--space-4);
		text-align: center;
		color: var(--ink-muted);
		font-size: var(--text-label);
	}

	.loading {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		width: 32ch;
	}

	.loading-line {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.spec-slot {
		display: flex;
		flex: none;
		width: min(360px, 45%);
		min-height: 0;
	}

	.spec-slot > :global(.spec) {
		width: 100%;
	}

	.percent {
		min-width: 42px;
		font-variant-numeric: tabular-nums;
	}

	.pick {
		max-width: 26ch;
		min-height: 24px;
		padding-block: 2px;
		font-size: var(--text-caption);
	}

	.bar {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: none;
		padding: var(--space-1) var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-raised);
		color: var(--ink);
		font-size: var(--text-label);
	}

	.bar > span {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.bar > :global(.wave) {
		flex: none;
	}

	.bar.failed span {
		color: var(--danger);
	}

	.pane {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.pane.second {
		border-left: 1px solid var(--line);
	}

	/* Riceve il fuoco solo per i tasti fra tavole: nessun anello. */
	.pane.second:focus {
		outline: none;
	}

	.pane-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		height: 32px;
		flex: none;
		padding: 0 var(--space-2) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		background: var(--bg-base);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		--icon-size: 12px;
	}

	.pane-head strong {
		color: var(--ink);
	}

	.note {
		flex: none;
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--line);
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.shot div {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: var(--space-4);
	}

	.shot img {
		display: block;
		max-width: 100%;
	}

	.live-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		font-size: var(--text-label);
		white-space: normal;
	}

	.live-form p {
		margin: 0;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.live-form textarea {
		height: auto;
		min-height: 68px;
		resize: vertical;
	}

	.more {
		display: flex;
		flex-direction: column;
		padding: var(--space-1);
	}

	.more button {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		text-align: left;
		cursor: pointer;
	}

	.more button:hover,
	.more button:focus-visible {
		background: var(--bg-hover);
	}

	.more button[aria-selected='true'] {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
	}

	.more .row-name {
		flex: 1;
	}

	.more small {
		flex: none;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.others {
		display: flex;
		flex-direction: column;
		margin-bottom: var(--space-1);
		padding-bottom: var(--space-1);
		border-bottom: 1px solid var(--line);
	}

	.heading {
		padding: var(--space-1) var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 500;
	}
</style>
