<!--
  DesignSurface.svelte — Studio Design nella colonna centrale (o in una finestra
  staccata, SD-014).

  Una versione per richiesta (SD-017), le tavole in griglia o una alla volta
  (SD-018), due versioni o varianti affiancate (SD-005, SD-020), le opzioni di
  un prototipo portate in chat (SD-019), la specifica del design approvato
  (SD-009) e la posizione dell'archivio (SD-015).

  Le versioni le scrive l'agente: la superficie rilegge l'archivio quando
  arriva una notifica (`revision`) e, mentre e' visibile, controlla le cime
  ogni pochi secondi. La griglia segue l'agente dal vivo; da quando l'utente
  apre una tavola, la versione che ha davanti resta ferma finche' non sceglie
  lui di passare a quella nuova.

  Le versioni gia' lette stanno in un lettore per progetto (SD-025): il numero
  cambia al clic e la tavola vecchia resta a video finche' la nuova non c'e'.
  Il controllo periodico non annulla mai un cambio chiesto dall'utente.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke as invokeLocal } from '#lib/backend/ipc.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import GhostText from '#lib/ui/GhostText.svelte';
	import { rvLift, trayFold } from '#lib/agent/motion.ts';
	import { IconChevronLeft, IconChevronRight, IconClose, IconLayoutGrid, IconMore, IconPlay, IconRefresh } from '#lib/icons.ts';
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
	import { defaultValues, type OptionValues } from './boards.ts';
	import { approvalMessage, implementMessage, optionsMessage, type DesignRef } from './chatMessage.ts';
	import { containsEmbed, pageFrames, type FrameBox } from './document.ts';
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
		onDesignChange,
		onToChat,
		onOpenChat
	}: {
		projectPath: string;
		/** Chat a cui torna la finestra staccata. */
		projectId?: string | null;
		laneId?: string | null;
		/** Chat aperta nella corsia. */
		sessionId?: string | null;
		designId?: string | null;
		/** Cresce quando l'agente annuncia una versione nuova. */
		revision?: number;
		detached?: boolean;
		/** Falso quando la scheda e' nascosta: l'archivio non si interroga. */
		active?: boolean;
		/** La finestra staccata si e' aperta: la scheda si chiude. */
		onDetached?: () => void;
		/** La scelta del design (e il suo nome) resta alla scheda: tornandoci si ritrova. */
		onDesignChange?: (id: string, name?: string) => void;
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

	let overview = $state<DesignOverview | null>(null);
	let selected = $state<string | null>(null);
	let history = $state.raw<DesignSave[]>([]);
	/** Versione davanti all'utente. */
	let view = $state.raw<DesignView | null>(null);
	/** Vero se l'utente ha scelto lui una versione vecchia. */
	let pinned = $state(false);
	/** Vero da quando apre una tavola: da li' la versione non cambia da sola. */
	let held = $state(false);
	let openId = $state<string | null>(null);
	let zoom = $state<number | null>(null);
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
	let moreOpen = $state(false);
	let liveOpen = $state(false);
	let liveNote = $state('');
	let storageOpen = $state(false);
	let storageDraft = $state<DesignStorage>({ mode: 'studio' });
	/** Versione chiesta dall'utente e non ancora a video. */
	let wanted = $state.raw<DesignRound | null>(null);
	let slow = $state(false);
	let preload = $state.raw<Array<{ key: string; doc: DesignView['doc']; meta: DesignView['meta'] }>>([]);
	let flash = $state.raw<{ token: number; ids: string[] } | null>(null);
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
		if (refreshing) {
			refreshAgain = true;
			return refreshing;
		}
		refreshing = (async () => {
			try {
				do {
					refreshAgain = false;
					await poll();
				} while (refreshAgain);
			} finally {
				refreshing = null;
			}
		})();
		return refreshing;
	}

	/** Vero se la griglia deve raggiungere l'ultima versione da sola. */
	const behind = () => !wanted && !pinned && !held && !!latest && view?.hash !== latest.hash;

	/** Rilegge le cime; se il design seguito e' cambiato rilegge la storia. */
	async function poll() {
		const path = projectPath;
		try {
			const next = await designOverview(backend.invoke, path);
			if (path !== projectPath) return;
			overview = next;
			error = null;
			if (!selected || !next.designs.some((d) => d.id === selected)) {
				const asked = designId && next.designs.some((d) => d.id === designId) ? designId : (next.designs[0]?.id ?? null);
				if (asked !== selected) {
					reset(asked);
					await load();
				}
				return;
			}
			if ((current?.tip ?? null) !== loadedTip || !view || behind()) await load();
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
			if (auto && view && (pinned || held)) return false;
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
			if (!arrived || openId !== null) return;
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
		if (id) held = true;
		else side = null;
	}

	function step(by: number) {
		if (!frames.length) return;
		openBoard(frames[(boardIndex + by + frames.length) % frames.length]!.id);
	}

	function pickDesign(id: string) {
		reset(id);
		onDesignChange?.(id);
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
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !board) return;
		if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [role="dialog"], [role="menu"]')) return;
		if (event.key === 'Escape') openBoard(null);
		else if (event.key === 'ArrowRight') step(1);
		else if (event.key === 'ArrowLeft') step(-1);
		else return;
		event.preventDefault();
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

	// Il nome del design mostrato va sulla scheda. Se la corsia ne chiede un
	// altro non ancora letto, quello vecchio non la riporta indietro.
	$effect(() => {
		const shownDesign = current;
		if (!shownDesign) return;
		untrack(() => {
			if (!designId || designId === shownDesign.id) onDesignChange?.(shownDesign.id, shownDesign.name);
		});
	});

	// Un design chiesto dalla corsia (notifica dell'agente) prende il posto di quello mostrato.
	$effect(() => {
		const wanted = designId;
		if (wanted && wanted !== selected && overview?.designs.some((d) => d.id === wanted)) pickDesign(wanted);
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="design-surface" onkeydown={onKeydown}>
	<div class="design-toolbar">
		<!-- Nella colonna centrale il titolo sta sulla scheda. -->
		{#if detached}
			<span class="design-title">{m.design_title()}</span>
		{/if}
		{#if overview && overview.designs.length > 1}
			<select class="ui-select pick" aria-label={m.design_pick()} value={selected} onchange={(e) => pickDesign(e.currentTarget.value)}>
				{#each overview.designs as design (design.id)}
					<option value={design.id}>{design.name}</option>
				{/each}
			</select>
		{/if}
		{#if picked}
			<span class="group" aria-busy={slow}>
				<button type="button" class="ui-button ui-button-ghost" disabled={pickedIndex >= rounds.length - 1} aria-label={m.design_previous_version()} onclick={() => void show(rounds[pickedIndex + 1]!)}><IconChevronLeft /></button>
				<VersionsMenu
					{rounds}
					shown={picked}
					{latest}
					{sessionId}
					{loadChanges}
					onShow={(round) => void show(round)}
					onCompare={(round) => void beside(round)}
					onRename={(round, title) => mark({ kind: 'title', rev: round.hash, title })}
					onOpenChat={onOpenChat ? (round) => onOpenChat(round.sessionId!, history.find((save) => save.hash === round.hash)?.prompt ?? null) : undefined}
				/>
				{#if slow}<StatusMark status="running" label={m.design_loading()} />{/if}
				<button type="button" class="ui-button ui-button-ghost" disabled={pickedIndex <= 0} aria-label={m.design_next_version()} onclick={() => void show(rounds[pickedIndex - 1]!)}><IconChevronRight /></button>
			</span>
		{/if}
		{#if board}
			<span class="group boards">
				<Tooltip text={m.design_all_boards()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_all_boards()} onclick={() => openBoard(null)}><IconLayoutGrid /></button>
				</Tooltip>
				<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_previous_board()} onclick={() => step(-1)}><IconChevronLeft /></button>
				<select class="ui-select pick" aria-label={m.design_board()} value={openId} onchange={(e) => openBoard(e.currentTarget.value)}>
					{#each frames as frame (frame.id)}
						<option value={frame.id}>{frame.name}</option>
					{/each}
				</select>
				<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_next_board()} onclick={() => step(1)}><IconChevronRight /></button>
			</span>
			<span class="kind" class:live>{live ? m.design_kind_live() : m.design_kind_still()}</span>
			{#if live}
				<Tooltip text={m.design_restart()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_restart()} onclick={() => canvas?.restart(openId!)}><IconRefresh /></button>
				</Tooltip>
			{/if}
		{/if}
		<span class="toolbar-spacer"></span>
		{#if board && options.length && onToChat}
			{@const task = tasks.chat}
			<button type="button" class="ui-button ui-button-primary" disabled={task?.status === 'running'} aria-busy={task?.status === 'running'} onclick={toChat}>
				{#if task}<StatusMark status={markOf(task)} />{/if}
				{m.design_to_chat()}
			</button>
		{:else if board && !live}
			{#if busyBoards.includes(board.id)}
				<span class="kind">{m.design_busy()}</span>
			{:else if !pinned}
				<MenuButton open={liveOpen} title={m.design_make_live()} hasPopup="dialog" align="right" width="320px" onToggle={() => (liveOpen = !liveOpen)} onClose={() => (liveOpen = false)}>
					{#snippet trigger()}<IconPlay aria-hidden="true" />{m.design_make_live()}{/snippet}
					{#snippet children()}
						<form
							class="live-form"
							onsubmit={(event) => {
								event.preventDefault();
								makeLive();
							}}
						>
							<label for="design-live-note">{m.design_make_live_question()}</label>
							<textarea id="design-live-note" class="ui-input" rows="3" bind:value={liveNote} placeholder={m.design_make_live_hint()}></textarea>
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
		{#if spec}
			{@const counted = spec.spec.rows.filter((row) => !row.excluded).length}
			<button type="button" class="ui-button ui-button-ghost" aria-pressed={specOpen} onclick={() => { specOpen = !specOpen; side = null; }}>
				{m.design_spec()} {counted - openRows(spec.spec).length}/{counted}
			</button>
		{/if}
		{#if view}
			<span class="group zoom">
				<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_zoom_out()} onclick={() => canvas?.zoomBy(1 / 1.25)}>−</button>
				<Tooltip text={m.design_fit()} placement="bottom">
					<button type="button" class="ui-button ui-button-ghost percent" aria-label={m.design_fit()} onclick={() => canvas?.fit()}>{Math.round((canvas?.scale() ?? 1) * 100)}%</button>
				</Tooltip>
				<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_zoom_in()} onclick={() => canvas?.zoomBy(1.25)}>+</button>
			</span>
		{/if}
		{#if overview}
			<MenuButton open={moreOpen} title={m.design_more()} align="right" width="250px" onToggle={() => (moreOpen = !moreOpen)} onClose={() => (moreOpen = false)}>
				{#snippet trigger()}<IconMore aria-hidden="true" />{/snippet}
				{#snippet children()}
					<div class="more">
						{#if shown}
							{@const task = tasks.approve}
							<button type="button" role="menuitem" disabled={task?.status === 'running'} aria-busy={task?.status === 'running'} onclick={approve}>
								{#if task}<StatusMark status={markOf(task)} />{/if}
								{shown.approved ? m.design_unapprove() : m.design_approve({ number: shown.number })}
							</button>
							<button type="button" role="menuitem" onclick={() => { moreOpen = false; void beside(rounds[shownIndex + 1] ?? shown); }}>{m.design_mode_compare()}</button>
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

	{#if pending && !pinned && held && side?.round.key !== pending.key}
		<div class="bar" role="status" transition:trayFold>
			<span>
				{#if pending.key === shown?.key}{m.design_version_updated({ number: pending.number })}
				{:else if pending.titled}{m.design_version_ready({ number: pending.number, title: pending.title })}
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
		{#if !view && (error || failure)}
			<div class="empty" role="alert">
				<p>{failure?.message ?? m.design_error({ error: error! })}</p>
				<button type="button" class="ui-button ui-button-sm ui-button-secondary" onclick={() => (failure ? failure.retry() : void refresh())}>{m.design_retry()}</button>
			</div>
		{:else if overview && overview.designs.length === 0}
			<p class="empty">{m.design_empty()}</p>
		{:else if !view}
			<div class="empty loading" role="status">
				<span class="loading-line"><StatusMark status="running" />{m.design_loading()}</span>
				<GhostText width="100%" seed={3} />
				<GhostText width="70%" seed={7} />
			</div>
		{:else}
			<!-- La tela principale resta sempre la stessa: affiancare non ricarica la prova. -->
			<section class="pane" aria-label={m.design_canvas_label()}>
				{#if side && shown}
					<header class="pane-head">
						<strong>V{shown.number}</strong>
						<span>{Object.keys(initial).length || held ? m.design_yours() : shown.title}</span>
					</header>
				{/if}
				{#if board && view.meta[board.id]?.note}<p class="note">{view.meta[board.id]!.note}</p>{/if}
				{#key selected}
					<DesignCanvas
						bind:this={canvas}
						doc={view.doc}
						versionKey={view.hash}
						meta={view.meta}
						{preload}
						{flash}
						bind:openId={() => openId, openBoard}
						bind:zoom
						initialValues={initial}
						busy={busyBoards}
						{changed}
						onValues={(id, next) => (values[id] = next)}
					/>
				{/key}
			</section>
			{#if side}
				{@const other = sideShown!}
				<section class="pane second" aria-label={m.design_compare_right()} transition:rvLift={{ x: 16, distance: 0 }}>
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
					<DesignCanvas doc={other.view.doc} versionKey={other.view.hash} meta={other.view.meta} bind:openId={sideId} bind:zoom initialValues={other.initial} label={m.design_compare_right()} />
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

	/* Stessa testata da 32 px dell'anteprima e dell'editor. */
	.design-toolbar {
		height: 32px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0 var(--space-1) 0 var(--space-3);
		border-bottom: 1px solid var(--line);
		flex-shrink: 0;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
	}

	.design-toolbar .ui-button {
		--icon-size: 12px;
		gap: var(--space-1);
		white-space: nowrap;
	}

	.design-title {
		color: var(--ink);
		font-size: var(--text-label);
		font-weight: 500;
		white-space: nowrap;
	}

	.toolbar-spacer {
		flex: 1;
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

	.group {
		display: inline-flex;
		align-items: center;
		min-width: 0;
	}

	.group .ui-button {
		padding-inline: 5px;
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

	.kind {
		flex: none;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		white-space: nowrap;
	}

	.kind.live {
		color: var(--brand-ink);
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

	.bar span {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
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
</style>
