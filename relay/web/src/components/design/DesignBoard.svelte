<!--
  DesignBoard.svelte — Tavola a tutto schermo di Studio Design (S23, S24).
  La tavola vera arriva da design_html, si valida e si pubblica su /v1/preview
  dentro un iframe sandbox allow-scripts. Si scorre fra le tavole, si zooma e
  si adatta, si provano le opzioni delle tavole interattive, si commenta un
  punto (in pixel della tavola), si sceglie una variante o si approva la
  versione: ogni feedback parte verso la chat che ha preparato il design.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { designs, acceptedBoardValues, defaultBoardValues } from '../../designs.svelte.ts';
	import { t } from '../../i18n.ts';
	import {
		IconChevronLeft,
		IconChevronDown,
		IconSliders,
		IconReset,
		IconMessageSquare,
		IconMaximize,
		IconZoomIn,
		IconZoomOut,
		IconCheck,
		IconWarning
	} from '../../icons.ts';
	import DesignVersionsSheet from './DesignVersionsSheet.svelte';
	import DesignCommentsSheet from './DesignCommentsSheet.svelte';
	import DesignOptionsSheet from './DesignOptionsSheet.svelte';

	type FormKind = 'comment' | 'choose' | 'approve';
	type SheetKind = 'versions' | 'comments' | 'options';
	type GestureKind = 'pending' | 'pinch' | 'pan' | 'swipe' | 'none';

	interface PointerPos {
		x: number;
		y: number;
	}

	interface Gesture {
		kind: GestureKind;
		startX: number;
		startY: number;
		startPanX: number;
		startPanY: number;
		startTime: number;
		pinchDist: number;
		pinchZoom: number;
		moved: boolean;
	}

	const scene = $derived(designs.boardScene);
	const hostId = $derived(scene?.hostId ?? '');
	const projectId = $derived(scene?.projectId ?? '');
	const designId = $derived(scene?.designId ?? '');
	const rev = $derived(scene?.rev ?? '');

	const design = $derived(scene ? designs.designById(hostId, projectId, designId) : undefined);
	const rounds = $derived(scene ? designs.roundsOf(hostId, projectId, designId) : []);
	const latestRound = $derived(rounds[0] ?? null);
	const latestNumber = $derived(latestRound?.number ?? 0);
	const round = $derived(rounds.find((item) => item.rev === rev) ?? null);
	const isOld = $derived(Boolean(round && latestRound && round.number < latestRound.number));
	const boards = $derived(scene ? designs.boardsFor(hostId, projectId, designId, rev) : []);
	const boardsEntry = $derived(scene ? designs.boardsEntry(hostId, projectId, designId, rev) : null);
	const board = $derived(boards.find((candidate) => candidate.id === scene?.boardId) ?? boards[0] ?? null);
	const media = $derived(
		scene && board ? designs.mediaState(hostId, projectId, designId, rev, board.id) : null
	);
	const comments = $derived(scene ? designs.commentsFor(hostId, projectId, designId, rev) : []);
	const online = $derived(scene ? designs.isOnline(hostId) : false);
	const hostName = $derived(designs.hostName(hostId));
	const versionText = $derived(round ? t('designVersion', { number: round.number }) : '');
	const latestText = $derived(latestNumber ? t('designVersion', { number: latestNumber }) : '');

	let viewW = $state(0);
	let viewH = $state(0);
	let topH = $state(0);
	let footH = $state(0);
	let stageEl = $state<HTMLDivElement | null>(null);
	let iframeEl = $state<HTMLIFrameElement | null>(null);

	let zoom = $state(1);
	let panX = $state(0);
	let panY = $state(0);
	let swipeOffset = $state(0);
	let dragging = $state(false);

	let mode = $state<'look' | 'try'>('look');
	let bare = $state(false);
	let form = $state<FormKind | null>(null);
	let formText = $state('');
	let formBusy = $state(false);
	let formError = $state<string | null>(null);
	let point = $state<{ x: number; y: number; boardId: string } | null>(null);
	let sheet = $state<SheetKind | null>(null);
	let values = $state<Record<string, boolean | string>>({});
	let generation = $state(0);
	let seenNumber = $state(0);

	let lastBoardKey = '';
	let pointers = new Map<number, PointerPos>();
	let gesture: Gesture | null = null;
	let lastTapTime = 0;
	let lastTapX = 0;
	let lastTapY = 0;
	let bareTimer: ReturnType<typeof setTimeout> | null = null;

	const isTrying = $derived(mode === 'try' && Boolean(board?.interactive));
	const logicalWidth = $derived(board?.width ?? 390);
	const logicalHeight = $derived(board?.height ?? 844);
	const effectiveTop = $derived(bare ? 0 : topH);
	const effectiveFoot = $derived(bare ? 0 : footH);
	const availWidth = $derived(Math.max(1, viewW));
	const availHeight = $derived(Math.max(1, viewH - effectiveTop - effectiveFoot));
	const fit = $derived(
		Math.max(0.01, Math.min((availWidth - 16) / logicalWidth, (availHeight - 16) / logicalHeight))
	);
	const scale = $derived(Math.max(0.01, fit * zoom));
	const scaledWidth = $derived(logicalWidth * scale);
	const scaledHeight = $derived(logicalHeight * scale);
	const maxPanX = $derived(Math.max(0, (scaledWidth - availWidth) / 2 + 8));
	const maxPanY = $derived(Math.max(0, (scaledHeight - availHeight) / 2 + 8));
	const offsetX = $derived((availWidth - scaledWidth) / 2 + clamp(panX, -maxPanX, maxPanX) + swipeOffset);
	const offsetY = $derived(
		effectiveTop + (availHeight - scaledHeight) / 2 + clamp(panY, -maxPanY, maxPanY)
	);
	const news = $derived(seenNumber > 0 && latestNumber > seenNumber && isOld);
	const index = $derived(board ? Math.max(0, boards.findIndex((b) => b.id === board.id)) : 0);

	function clamp(value: number, min: number, max: number): number {
		return Math.min(max, Math.max(min, value));
	}

	function shortName(name: string): { lead: string; text: string } {
		const match = /^(.) · (.*)$/.exec(name);
		return match ? { lead: match[1]!, text: match[2]! } : { lead: '', text: name };
	}

	function stopBareTimer(): void {
		if (bareTimer) {
			clearTimeout(bareTimer);
			bareTimer = null;
		}
	}

	const tabNames = $derived(boards.map((item) => shortName(item.name)));

	// ------------------------------------------------------------------
	// Caricamento, valori e sincronizzazione
	// ------------------------------------------------------------------

	$effect(() => {
		const currentScene = scene;
		if (!currentScene) return;
		void designs.isOnline(currentScene.hostId);
		untrack(() => void designs.loadBoards(currentScene.hostId, currentScene.projectId, currentScene.designId, currentScene.rev));
	});

	$effect(() => {
		const current = board;
		const currentScene = scene;
		if (!current || !currentScene) return;
		void designs.isOnline(currentScene.hostId);
		untrack(() =>
			void designs.loadBoardMedia(
				currentScene.hostId,
				currentScene.projectId,
				currentScene.designId,
				currentScene.rev,
				current.id,
				current.name
			)
		);
	});

	// Cambiando tavola si torna in vista centrata e con i valori dichiarati.
	$effect(() => {
		const currentScene = scene;
		const currentBoard = board;
		if (!currentScene || !currentBoard) return;
		const key = `${currentScene.rev}:${currentBoard.id}`;
		if (key === lastBoardKey) return;
		lastBoardKey = key;
		zoom = 1;
		panX = 0;
		panY = 0;
		swipeOffset = 0;
		point = null;
		formError = null;
		generation = 0;
		values = acceptedBoardValues(currentBoard, currentBoard.values);
		if (!currentBoard.interactive) mode = 'look';
	});

	$effect(() => {
		if (!design) return;
		if (seenNumber === 0) seenNumber = latestNumber;
	});

	$effect(() => {
		if (round && latestRound && round.rev === latestRound.rev && latestRound.number > seenNumber) {
			seenNumber = latestRound.number;
		}
	});

	function pushValues(): void {
		const win = iframeEl?.contentWindow;
		const current = board;
		if (!win || !current || current.options.length === 0) return;
		win.postMessage(
			{ type: 'studio-design-set', values: acceptedBoardValues(current, values) },
			'*'
		);
	}

	$effect(() => {
		if (!board || board.options.length === 0) return;
		void JSON.stringify(values);
		void iframeEl;
		pushValues();
	});

	$effect(() => {
		const handler = (event: MessageEvent) => {
			const win = iframeEl?.contentWindow;
			const current = board;
			if (!win || !current || event.source !== win) return;
			const data: unknown = event.data;
			if (!data || typeof data !== 'object') return;
			if ('type' in data && data.type === 'studio-design-options') {
				if ('ready' in data && data.ready === true) {
					pushValues();
					return;
				}
				if ('values' in data && data.values && typeof data.values === 'object') {
					const next = acceptedBoardValues(current, Object.fromEntries(Object.entries(data.values)));
					if (JSON.stringify(next) !== JSON.stringify(values)) values = next;
				}
				return;
			}
			if ('type' in data && data.type === 'studio-design-key' && 'key' in data && typeof data.key === 'string') {
				if (data.key === 'next') nextBoard();
				else if (data.key === 'previous') prevBoard();
				else if (data.key === 'grid') designs.back();
			}
		};
		window.addEventListener('message', handler);
		return () => window.removeEventListener('message', handler);
	});

	$effect(() => () => {
		if (bareTimer) clearTimeout(bareTimer);
		bareTimer = null;
	});

	// ------------------------------------------------------------------
	// Zoom, pan e gesti sulla tavola
	// ------------------------------------------------------------------

	function clampPan(): void {
		const currentScale = fit * zoom;
		const width = logicalWidth * currentScale;
		const height = logicalHeight * currentScale;
		const areaHeight = Math.max(1, viewH - effectiveTop - effectiveFoot);
		const maxX = Math.max(0, (width - availWidth) / 2 + 8);
		const maxY = Math.max(0, (height - areaHeight) / 2 + 8);
		panX = clamp(panX, -maxX, maxX);
		panY = clamp(panY, -maxY, maxY);
	}

	function applyZoom(nextZoom: number, clientX?: number, clientY?: number): void {
		const el = stageEl;
		const target = clamp(nextZoom, 1, 5);
		if (!el) {
			zoom = target;
			clampPan();
			return;
		}
		const rect = el.getBoundingClientRect();
		const px = clientX !== undefined ? clientX - rect.left : viewW / 2;
		const py = clientY !== undefined ? clientY - rect.top : viewH / 2;
		const oldScale = Math.max(0.01, fit * zoom);
		const boardX = (px - offsetX) / oldScale;
		const boardY = (py - offsetY) / oldScale;
		const newScale = Math.max(0.01, fit * target);
		const nextPanX = px - boardX * newScale - (availWidth - logicalWidth * newScale) / 2;
		const nextPanY =
			py -
			boardY * newScale -
			(effectiveTop + (availHeight - logicalHeight * newScale) / 2);
		zoom = target;
		panX = nextPanX;
		panY = nextPanY;
		clampPan();
	}

	function zoomIn(): void {
		applyZoom(zoom * 1.5);
	}

	function zoomOut(): void {
		applyZoom(zoom / 1.5);
	}

	function fitView(): void {
		zoom = 1;
		panX = 0;
		panY = 0;
	}

	$effect(() => {
		const el = stageEl;
		if (!el) return;
		const handler = (event: WheelEvent) => {
			if (!board || isTrying) return;
			event.preventDefault();
			if (event.ctrlKey || event.metaKey) {
				applyZoom(zoom * Math.exp(-event.deltaY / 200), event.clientX, event.clientY);
				return;
			}
			if (zoom > 1.001) {
				panX -= event.deltaX;
				panY -= event.deltaY;
				clampPan();
			}
		};
		el.addEventListener('wheel', handler, { passive: false });
		return () => el.removeEventListener('wheel', handler);
	});

	function nextBoard(): void {
		if (!board || boards.length < 2) return;
		const next = boards[(index + 1) % boards.length];
		if (next) designs.selectBoard(next.id);
	}

	function prevBoard(): void {
		if (!board || boards.length < 2) return;
		const previous = boards[(index - 1 + boards.length) % boards.length];
		if (previous) designs.selectBoard(previous.id);
	}

	function onPointerDown(event: PointerEvent): void {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		if (isTrying || !stageEl || !board) return;
		stopBareTimer();
		try {
			stageEl.setPointerCapture(event.pointerId);
		} catch {
			// Il puntatore puo' essere gia' stato rilasciato.
		}
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 1) {
			gesture = {
				kind: 'pending',
				startX: event.clientX,
				startY: event.clientY,
				startPanX: panX,
				startPanY: panY,
				startTime: performance.now(),
				pinchDist: 0,
				pinchZoom: zoom,
				moved: false
			};
			dragging = true;
		} else if (pointers.size === 2) {
			const [a, b] = Array.from(pointers.values());
			gesture = {
				kind: 'pinch',
				startX: event.clientX,
				startY: event.clientY,
				startPanX: panX,
				startPanY: panY,
				startTime: performance.now(),
				pinchDist: Math.hypot(a.x - b.x, a.y - b.y),
				pinchZoom: zoom,
				moved: true
			};
			swipeOffset = 0;
		}
	}

	function onPointerMove(event: PointerEvent): void {
		if (!pointers.has(event.pointerId)) return;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		const current = gesture;
		if (!current) return;
		if (current.kind === 'pinch') {
			if (pointers.size < 2) return;
			const [a, b] = Array.from(pointers.values());
			const distance = Math.hypot(a.x - b.x, a.y - b.y);
			if (current.pinchDist > 0 && distance > 0) {
				applyZoom(
					current.pinchZoom * (distance / current.pinchDist),
					(a.x + b.x) / 2,
					(a.y + b.y) / 2
				);
			}
			return;
		}
		const dx = event.clientX - current.startX;
		const dy = event.clientY - current.startY;
		if (!current.moved) {
			if (Math.hypot(dx, dy) < 8) return;
			current.moved = true;
			if (zoom > 1.001) current.kind = 'pan';
			else if (Math.abs(dx) > Math.abs(dy) && boards.length > 1) current.kind = 'swipe';
			else current.kind = 'none';
		}
		if (current.kind === 'pan') {
			panX = current.startPanX + dx;
			panY = current.startPanY + dy;
			clampPan();
		} else if (current.kind === 'swipe') {
			swipeOffset = dx;
		}
	}

	function finishPointer(event: PointerEvent, cancelled: boolean): void {
		if (!pointers.has(event.pointerId)) return;
		pointers.delete(event.pointerId);
		const current = gesture;
		if (!current) return;
		if (current.kind === 'pinch') {
			if (pointers.size === 0) {
				gesture = null;
				swipeOffset = 0;
				dragging = false;
			}
			return;
		}
		gesture = null;
		dragging = false;
		swipeOffset = 0;
		if (cancelled || current.kind === 'none' || current.kind === 'pan') return;
		const dx = event.clientX - current.startX;
		const dt = performance.now() - current.startTime;
		if (current.kind === 'swipe') {
			const fast = Math.abs(dx) / Math.max(1, dt) > 0.4;
			if (Math.abs(dx) > 70 || (fast && Math.abs(dx) > 28)) {
				if (dx < 0) nextBoard();
				else prevBoard();
			}
			return;
		}
		if (!current.moved) handleTap(event.clientX, event.clientY);
	}

	function handleTap(clientX: number, clientY: number): void {
		if (!board) return;
		if (form === 'comment') {
			setPointFromClient(clientX, clientY);
			return;
		}
		if (bare) {
			bare = false;
			return;
		}
		if (isTrying) return;
		const now = performance.now();
		if (now - lastTapTime < 300 && Math.hypot(clientX - lastTapX, clientY - lastTapY) < 40) {
			lastTapTime = 0;
			stopBareTimer();
			if (zoom > 1.001) fitView();
			else applyZoom(2.2, clientX, clientY);
			return;
		}
		lastTapTime = now;
		lastTapX = clientX;
		lastTapY = clientY;
		stopBareTimer();
		bareTimer = setTimeout(() => {
			bareTimer = null;
			if (!form && !sheet && !isTrying) bare = true;
		}, 260);
	}

	function setPointFromClient(clientX: number, clientY: number): void {
		const el = stageEl;
		const current = board;
		if (!el || !current) return;
		const rect = el.getBoundingClientRect();
		const boardX = (clientX - rect.left - offsetX) / scale;
		const boardY = (clientY - rect.top - offsetY) / scale;
		if (boardX < 0 || boardY < 0 || boardX > logicalWidth || boardY > logicalHeight) return;
		point = { x: boardX, y: boardY, boardId: current.id };
	}

	// ------------------------------------------------------------------
	// Pins, modi, moduli e feedback
	// ------------------------------------------------------------------

	const pins = $derived.by(() => {
		const out: Array<{
			id: string;
			number: number;
			x: number;
			y: number;
			hi: boolean;
			fresh: boolean;
		}> = [];
		const current = board;
		if (!current) return out;
		comments.forEach((comment, order) => {
			if (comment.boardId === current.id && comment.point) {
				out.push({
					id: comment.id,
					number: order + 1,
					x: comment.point.x,
					y: comment.point.y,
					hi: scene?.highlightId === comment.id,
					fresh: false
				});
			}
		});
		if (point && point.boardId === current.id) {
			out.push({
				id: 'new',
				number: comments.length + 1,
				x: point.x,
				y: point.y,
				hi: false,
				fresh: true
			});
		}
		return out;
	});

	const screenPins = $derived(
		pins.map((pin) => ({ ...pin, left: offsetX + pin.x * scale, top: offsetY + pin.y * scale }))
	);

	function setMode(next: 'look' | 'try'): void {
		if (next === 'try' && !board?.interactive) return;
		stopBareTimer();
		mode = next;
		fitView();
		swipeOffset = 0;
		point = null;
		form = null;
		formText = '';
		formError = null;
		bare = false;
	}

	function openForm(kind: FormKind): void {
		if (!online) return;
		stopBareTimer();
		form = kind;
		formText = '';
		formError = null;
		point = null;
		bare = false;
		sheet = null;
		if (kind === 'comment') mode = 'look';
	}

	function cancelForm(): void {
		stopBareTimer();
		form = null;
		formText = '';
		formError = null;
		point = null;
	}

	function openSheet(kind: SheetKind): void {
		if (kind === 'versions' && !round) return;
		if (kind === 'options' && (!board || board.options.length === 0)) return;
		stopBareTimer();
		sheet = kind;
		bare = false;
	}

	function changeOption(id: string, value: boolean | string): void {
		const current = board;
		if (!current) return;
		values = acceptedBoardValues(current, { ...values, [id]: value });
	}

	function resetOptions(announce: boolean): void {
		const current = board;
		if (!current) return;
		stopBareTimer();
		values = defaultBoardValues(current);
		generation += 1;
		fitView();
		swipeOffset = 0;
		if (announce) designs.showToast(t('designRestarted'), null);
	}

	async function submitForm(): Promise<void> {
		const currentScene = scene;
		const currentBoard = board;
		const currentRound = round;
		if (!currentScene || !currentBoard || !currentRound || !form || formBusy) return;
		formError = null;
		const note = formText.trim();
		if (form === 'comment' && !note) {
			formError = t('designCommentRequired');
			return;
		}
		formBusy = true;
		try {
			if (form === 'comment') {
				await designs.sendFeedback(
					currentScene.hostId,
					currentScene.projectId,
					currentScene.designId,
					currentScene.rev,
					currentBoard.id,
					'comment',
					{
						note,
						values: currentBoard.options.length > 0 ? acceptedBoardValues(currentBoard, values) : undefined,
						point:
							point && point.boardId === currentBoard.id
								? { x: point.x, y: point.y }
								: null
					}
				);
			} else if (form === 'choose') {
				await designs.sendFeedback(
					currentScene.hostId,
					currentScene.projectId,
					currentScene.designId,
					currentScene.rev,
					currentBoard.id,
					'choose',
					{ note, values: acceptedBoardValues(currentBoard, values) }
				);
			} else {
				await designs.sendFeedback(
					currentScene.hostId,
					currentScene.projectId,
					currentScene.designId,
					currentScene.rev,
					currentBoard.id,
					'approve',
					{ note: '' }
				);
			}
			form = null;
			formText = '';
			point = null;
		} catch (err) {
			formError = err instanceof Error && err.message ? err.message : t('errFailed');
		} finally {
			formBusy = false;
		}
	}

	function retryBoards(): void {
		if (!scene) return;
		void designs.retryBoards(scene.hostId, scene.projectId, scene.designId, scene.rev);
	}

	function retryMedia(): void {
		if (!scene || !board) return;
		void designs.reloadBoard(scene.hostId, scene.projectId, scene.designId, scene.rev, board.id);
	}

	function selectLatest(): void {
		stopBareTimer();
		sheet = null;
		designs.selectLatestRound();
	}

	function selectVersion(nextRev: string): void {
		stopBareTimer();
		sheet = null;
		if (!scene) return;
		if (nextRev === scene.rev) return;
		designs.selectRound(nextRev);
	}

	function goToComment(targetRev: string, commentId: string): void {
		if (!scene) return;
		const comment = designs
			.commentsFor(scene.hostId, scene.projectId, scene.designId, targetRev)
			.find((item) => item.id === commentId);
		if (!comment) return;
		sheet = null;
		bare = false;
		designs.jumpToComment(targetRev, comment.boardId, comment.id);
	}

	function onNewComment(): void {
		sheet = null;
		openForm('comment');
	}

	function onKeydown(event: KeyboardEvent): void {
		if (!scene) return;
		if (sheet) return;
		if (event.key === 'Escape') {
			if (form) {
				event.preventDefault();
				cancelForm();
				return;
			}
			if (bare) {
				event.preventDefault();
				bare = false;
				return;
			}
			if (!event.defaultPrevented) {
				event.preventDefault();
				designs.back();
			}
			return;
		}
		const target = event.target;
		if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return;
		if (form) return;
		if (event.key === 'ArrowRight') {
			event.preventDefault();
			nextBoard();
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			prevBoard();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="board-view"
	class:bare
	bind:clientWidth={viewW}
	bind:clientHeight={viewH}
>
	{#if scene}
		<div
			class="stage"
			class:trying={isTrying}
			class:animated={!dragging}
			bind:this={stageEl}
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={(event) => finishPointer(event, false)}
			onpointercancel={(event) => finishPointer(event, true)}
			role="application"
			aria-label={board?.name ?? t('designTitle')}
		>
			{#if boards.length === 0}
				<div class="stage-center">
					{#if boardsEntry?.status === 'error'}
						<IconWarning size={30} />
						<p>{boardsEntry.error || t('designBoardLoadFailed')}</p>
						<button type="button" class="ui-button ui-button-secondary retry-btn" onclick={retryBoards}>
							{t('retry')}
						</button>
					{:else if boardsEntry?.status === 'ready'}
						<p>{t('designBoardMissing')}</p>
					{:else}
						<span class="spinner"></span>
						<p>{t('designLoading')}</p>
					{/if}
				</div>
			{:else if board}
				{#if media?.status === 'error'}
					<div class="stage-center">
						<IconWarning size={30} />
						<p>{media.error || t('designBoardLoadFailed')}</p>
						<button type="button" class="ui-button ui-button-secondary retry-btn" onclick={retryMedia}>
							{t('retry')}
						</button>
					</div>
				{:else if media?.url}
					<div
						class="board-wrap"
						class:live={isTrying}
						style="width: {logicalWidth}px; height: {logicalHeight}px; transform: translate({offsetX}px, {offsetY}px) scale({scale})"
					>
						{#key `${rev}:${board.id}:${generation}`}
							<iframe
								bind:this={iframeEl}
								sandbox="allow-scripts"
								src={media.url}
								title={board.name}
								onload={() => pushValues()}
							></iframe>
						{/key}
					</div>
					{#if screenPins.length > 0}
						<div class="pins" aria-hidden="true">
							{#each screenPins as pin (pin.id)}
								<span
									class="pin"
									class:hi={pin.hi}
									class:fresh={pin.fresh}
									style="left: {pin.left}px; top: {pin.top}px"
								>{pin.number}</span>
							{/each}
						</div>
					{/if}
				{:else}
					<div class="stage-center">
						<span class="spinner"></span>
						<p>{t('designLoading')}</p>
					</div>
				{/if}
			{:else}
				<div class="stage-center">
					<span class="spinner"></span>
					<p>{t('designLoading')}</p>
				</div>
			{/if}
		</div>

		<div class="top" bind:clientHeight={topH}>
			<header class="bar">
				<button
					type="button"
					class="icon-btn"
					onclick={() => designs.back()}
					aria-label={t('previewBack')}
					title={t('previewBack')}
				>
					<IconChevronLeft size={24} />
				</button>
				<div class="bar-t">
					<strong>{board?.name || t('designTitle')}</strong>
					{#if design}
						<small>{design.name}</small>
					{/if}
				</div>
				<button
					type="button"
					class="ver-btn"
					disabled={!round}
					onclick={() => openSheet('versions')}
					aria-label={round ? t('designVersionAria', { version: versionText }) : t('designVersions')}
					title={t('designVersions')}
				>
					{versionText}
					<IconChevronDown size={16} />
				</button>
				{#if board && board.options.length > 0}
					<button
						type="button"
						class="icon-btn"
						onclick={() => openSheet('options')}
						aria-label={t('designBoardOptionsAria')}
						title={t('designOptions')}
					>
						<IconSliders size={20} />
					</button>
				{/if}
				{#if board?.interactive}
					<button
						type="button"
						class="icon-btn"
						onclick={() => resetOptions(true)}
						aria-label={t('designRestart')}
						title={t('designRestart')}
					>
						<IconReset size={20} />
					</button>
				{/if}
			</header>
		</div>

		{#if !bare && !form}
			<div class="side left" style="top: {effectiveTop + 10}px">
				<button
					type="button"
					class="side-btn"
					onclick={() => openSheet('comments')}
					aria-label={t('designCommentsAria', { count: comments.length })}
					title={t('designComments')}
				>
					<IconMessageSquare size={20} />
					{#if comments.length > 0}
						<span class="count">{comments.length}</span>
					{/if}
				</button>
				<button
					type="button"
					class="side-btn"
					onclick={() => {
						bare = true;
					}}
					aria-label={t('designHideControls')}
					title={t('designHideControls')}
				>
					<IconMaximize size={20} />
				</button>
			</div>
			<div class="side right" style="top: {effectiveTop + 10}px">
				<button
					type="button"
					class="side-btn"
					disabled={zoom >= 5}
					onclick={zoomIn}
					aria-label={t('previewZoomIn')}
					title={t('previewZoomIn')}
				>
					<IconZoomIn size={20} />
				</button>
				<button
					type="button"
					class="side-btn"
					disabled={zoom <= 1}
					onclick={zoomOut}
					aria-label={t('previewZoomOut')}
					title={t('previewZoomOut')}
				>
					<IconZoomOut size={20} />
				</button>
				<button
					type="button"
					class="side-btn fit-btn"
					onclick={fitView}
					aria-label={t('previewFit')}
					title={t('previewFit')}
				>
					{zoom > 1.001 ? `${Math.round(zoom * 100)}%` : '1×'}
				</button>
			</div>
		{/if}

		{#if bare}
			<p class="bare-hint" role="status">{t('designShowControls')}</p>
		{/if}

		<div class="foot" bind:clientHeight={footH}>
			{#if boards.length > 1}
				<div class="tabs" role="tablist">
					{#each boards as item, boardIndex (item.id)}
						{@const label = tabNames[boardIndex] ?? { lead: '', text: item.name }}
						<button
							type="button"
							role="tab"
							class="tab"
							aria-selected={item.id === board?.id}
							onclick={() => designs.selectBoard(item.id)}
						>
							{#if label.lead}
								<b>{label.lead}</b>
							{/if}
							<span>{label.text}</span>
						</button>
					{/each}
				</div>
			{/if}

			{#if board?.interactive && !form}
				<div class="modes" role="group" aria-label={t('designMode')}>
					<button
						type="button"
						class="mode-btn"
						aria-pressed={!isTrying}
						onclick={() => setMode('look')}
					>
						{t('designModeLook')}
					</button>
					<button
						type="button"
						class="mode-btn"
						aria-pressed={isTrying}
						onclick={() => setMode('try')}
					>
						{t('designModeTry')}
					</button>
				</div>
			{/if}

			{#if !online}
				<p class="notice warn" role="status">
					{t('designMachineOffline', { machine: hostName || t('designList') })}
				</p>
			{/if}

			{#if form === 'comment'}
				<div class="form">
					<p class="form-line">
						{#if point}
							<span>{t('designCommentPinned', { number: comments.length + 1 })}</span>
							<button type="button" class="link-btn" onclick={() => (point = null)}>
								{t('designCommentUnpin')}
							</button>
						{:else}
							<span>
								{board && board.options.length > 0
									? t('designCommentWithOptions')
									: t('designCommentPinPrompt')}
							</span>
						{/if}
					</p>
					<input
						class="field"
						type="text"
						bind:value={formText}
						placeholder={t('designCommentPlaceholder')}
						aria-label={t('designComment')}
						disabled={formBusy}
					/>
					{#if formError}
						<p class="form-error" role="alert">{formError}</p>
					{/if}
					<div class="acts">
						<button type="button" class="ui-button ui-button-secondary act-btn" onclick={cancelForm}>
							{t('cancel')}
						</button>
						<button
							type="button"
							class="ui-button ui-button-primary act-btn"
							disabled={!online || formBusy || !formText.trim()}
							onclick={() => void submitForm()}
						>
							{t('designCommentSend')}
						</button>
					</div>
				</div>
			{:else if form === 'choose'}
				<div class="form">
					<p class="form-line">
						<span>{t('designChooseTitle', { name: board?.name ?? '' })}</span>
					</p>
					<input
						class="field"
						type="text"
						bind:value={formText}
						placeholder={t('designChooseNote')}
						aria-label={t('designChooseNote')}
						disabled={formBusy}
					/>
					{#if formError}
						<p class="form-error" role="alert">{formError}</p>
					{/if}
					<div class="acts">
						<button type="button" class="ui-button ui-button-secondary act-btn" onclick={cancelForm}>
							{t('cancel')}
						</button>
						<button
							type="button"
							class="ui-button ui-button-primary act-btn"
							disabled={!online || formBusy}
							onclick={() => void submitForm()}
						>
							{t('designChooseSend')}
						</button>
					</div>
				</div>
			{:else if form === 'approve'}
				<div class="form">
					<p class="form-line">
						<span>{t('designApproveIntro', { version: versionText })}</span>
					</p>
					{#if formError}
						<p class="form-error" role="alert">{formError}</p>
					{/if}
					<div class="acts">
						<button type="button" class="ui-button ui-button-secondary act-btn" onclick={cancelForm}>
							{t('cancel')}
						</button>
						<button
							type="button"
							class="ui-button ui-button-primary act-btn"
							disabled={!online || formBusy || Boolean(round?.working)}
							onclick={() => void submitForm()}
						>
							{t('designApproveAction', { version: versionText })}
						</button>
					</div>
				</div>
			{:else}
				{#if news && !sheet}
					<div class="note" role="status">
						<span>{t('designLatestArrived', { version: latestText })}</span>
						<button type="button" class="note-btn" onclick={selectLatest}>
							{t('designOpenLatest')}
						</button>
					</div>
				{:else if isOld && !sheet}
					<div class="note" role="status">
						<span>{t('designOldNotice', { current: versionText, latest: latestText })}</span>
						<button type="button" class="note-btn" onclick={selectLatest}>
							{t('designBackLatest')}
						</button>
					</div>
				{/if}

				{#if round?.working}
					<p class="said">
						<span class="dot working" aria-hidden="true"></span>
						<span>{t('designWorkingNotice')}</span>
					</p>
				{:else if round?.approved}
					<p class="said approved">
						<IconCheck size={16} />
						<span>{t('designApprovedVersion', { version: versionText })}</span>
					</p>
				{/if}

				{#if round && board}
					<div class="acts">
						<button
							type="button"
							class="ui-button ui-button-secondary act-btn"
							disabled={!online}
							onclick={() => openForm('comment')}
						>
							<IconMessageSquare size={16} />
							{t('designComment')}
						</button>
						{#if isOld}
							<button
								type="button"
								class="ui-button ui-button-primary act-btn"
								onclick={selectLatest}
							>
								{t('designBackLatest')}
							</button>
						{:else if !round.approved && !round.working}
							{#if boards.length > 1}
								<button
									type="button"
									class="ui-button ui-button-secondary act-btn"
									disabled={!online}
									onclick={() => openForm('choose')}
									aria-label={t('designChooseAria', { name: board.name })}
								>
									{t('designChooseThis')}
								</button>
							{/if}
							<button
								type="button"
								class="ui-button ui-button-primary act-btn"
								disabled={!online}
								onclick={() => openForm('approve')}
							>
								{t('designApproveShort')}
							</button>
						{:else if round.working}
							<button type="button" class="ui-button ui-button-primary act-btn" disabled>
								{t('designApproveShort')}
							</button>
						{/if}
					</div>
				{/if}
			{/if}
		</div>

		{#if sheet === 'versions' && round}
			<DesignVersionsSheet
				{hostId}
				{projectId}
				{designId}
				currentRev={rev}
				onSelect={selectVersion}
				onClose={() => (sheet = null)}
			/>
		{:else if sheet === 'comments'}
			<DesignCommentsSheet
				{hostId}
				{projectId}
				{designId}
				{rev}
				{online}
				onGoTo={goToComment}
				onNewComment={onNewComment}
				onClose={() => (sheet = null)}
			/>
		{:else if sheet === 'options' && board && board.options.length > 0}
			<DesignOptionsSheet
				{board}
				{values}
				onChange={changeOption}
				onReset={() => resetOptions(false)}
				onClose={() => (sheet = null)}
			/>
		{/if}
	{/if}
</div>

<style>
	.board-view {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		overflow: hidden;
		background: var(--bg-sunken);
		color: var(--ink);
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	.stage {
		position: absolute;
		inset: 0;
		z-index: 1;
		overflow: hidden;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		background: var(--bg-sunken);
	}

	.stage.trying {
		touch-action: auto;
	}

	.board-wrap {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
		background: var(--bg-base);
		box-shadow: 0 0 0 1px var(--line-strong);
	}

	.stage.animated .board-wrap {
		transition: transform 220ms var(--ease-reveal);
	}

	.board-wrap iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: 0;
		background: transparent;
		pointer-events: none;
	}

	.board-wrap.live iframe {
		pointer-events: auto;
	}

	.stage-center {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 24px;
		text-align: center;
		color: var(--ink-muted);
		font-size: 14px;
		line-height: 1.45;
	}

	.stage-center p {
		margin: 0;
		max-width: 280px;
		overflow-wrap: anywhere;
	}

	.spinner {
		width: 22px;
		height: 22px;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: var(--radius-full);
		animation: spin 0.9s linear infinite;
	}

	.retry-btn {
		min-height: 44px;
		padding: 0 16px;
	}

	.pins {
		position: absolute;
		inset: 0;
		z-index: 2;
		pointer-events: none;
	}

	.pin {
		position: absolute;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50% 50% 50% 0;
		background: var(--warn);
		color: var(--bg-sunken);
		font-size: 13px;
		font-weight: 700;
		transform: translate(-50%, -100%);
		box-shadow: var(--shadow-raise);
	}

	.pin.fresh {
		background: var(--brand-ink);
	}

	.pin.hi {
		outline: 3px solid var(--ink);
	}

	.top {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		z-index: 4;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
		transition:
			transform 240ms var(--ease-reveal),
			visibility 0s;
	}

	.foot {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 4;
		background: var(--bg-raised);
		border-top: 1px solid var(--line);
		padding-bottom: env(safe-area-inset-bottom, 0px);
		transition:
			transform 240ms var(--ease-reveal),
			visibility 0s;
	}

	.bare .top {
		transform: translateY(-101%);
		visibility: hidden;
		pointer-events: none;
		transition:
			transform 240ms var(--ease-reveal),
			visibility 0s 240ms;
	}

	.bare .foot {
		transform: translateY(101%);
		visibility: hidden;
		pointer-events: none;
		transition:
			transform 240ms var(--ease-reveal),
			visibility 0s 240ms;
	}

	.bar {
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 52px;
		padding: max(4px, env(safe-area-inset-top, 0px)) 6px 4px;
	}

	.bar-t {
		flex: 1;
		min-width: 0;
		padding: 2px 4px;
	}

	.bar-t strong {
		display: block;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.3;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar-t small {
		display: block;
		font-size: 12.5px;
		color: var(--ink-muted);
		line-height: 1.3;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.icon-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.icon-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.ver-btn {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		min-width: 54px;
		min-height: 44px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}

	.ver-btn:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.ver-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.side {
		position: absolute;
		z-index: 3;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.side.left {
		left: 6px;
	}

	.side.right {
		right: 6px;
	}

	.side-btn {
		position: relative;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: var(--bg-overlay);
		color: var(--ink-muted);
		cursor: pointer;
		box-shadow: var(--shadow-dock);
	}

	.side-btn:hover:not(:disabled) {
		color: var(--ink);
		background: var(--bg-raised);
	}

	.side-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.side-btn.fit-btn {
		font-size: 12px;
		font-weight: 600;
		color: var(--ink);
	}

	.count {
		position: absolute;
		right: -3px;
		top: -3px;
		min-width: 18px;
		height: 18px;
		padding: 0 4px;
		border-radius: 9px;
		background: var(--warn);
		color: var(--bg-sunken);
		font-size: 11px;
		font-weight: 700;
		line-height: 18px;
		text-align: center;
	}

	.bare-hint {
		position: absolute;
		left: 50%;
		bottom: calc(34px + env(safe-area-inset-bottom, 0px));
		transform: translateX(-50%);
		z-index: 3;
		margin: 0;
		padding: 6px 14px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: var(--bg-overlay);
		color: var(--ink-muted);
		font-size: 13px;
		white-space: nowrap;
		pointer-events: none;
	}

	.tabs {
		display: flex;
		padding: 0 6px;
		border-bottom: 1px solid var(--line);
	}

	.tab {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-height: 48px;
		padding: 4px;
		border: 0;
		border-top: 2px solid transparent;
		margin-top: -1px;
		background: transparent;
		color: var(--ink-muted);
		font-size: 12.5px;
		line-height: 1.3;
		cursor: pointer;
	}

	.tab b {
		font-size: 14px;
		font-weight: 700;
	}

	.tab span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tab[aria-selected='true'] {
		border-color: var(--brand-ink);
		color: var(--ink);
	}

	.modes {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		padding: 2px 8px;
	}

	.mode-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 44px;
		min-width: 84px;
		padding: 0 12px;
		border: 0;
		border-bottom: 2px solid transparent;
		background: transparent;
		color: var(--ink-muted);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}

	.mode-btn[aria-pressed='true'] {
		color: var(--ink);
		border-color: var(--brand-ink);
	}

	.notice {
		margin: 0;
		padding: 8px 16px;
		font-size: 13px;
		line-height: 1.4;
		overflow-wrap: anywhere;
	}

	.notice.warn {
		background: var(--warn-dim);
		color: var(--ink);
	}

	.note {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 8px 0 16px;
		background: var(--bg-overlay);
		border-bottom: 1px solid var(--line);
		font-size: 13px;
		color: var(--ink);
	}

	.note span {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.note-btn {
		flex: none;
		min-height: 44px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--brand-ink);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}

	.note-btn:hover {
		background: var(--bg-hover);
	}

	.said {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		margin: 0;
		padding: 10px 16px 0;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ink-muted);
		text-align: center;
	}

	.said span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.said.approved {
		color: var(--success);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex: none;
		background: var(--ink-faint);
	}

	.dot.working {
		background: var(--brand);
	}

	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		padding: 10px 12px 8px;
	}

	.act-btn {
		flex: 1 1 88px;
		min-width: 0;
		min-height: 44px;
		padding: 0 10px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px 8px;
	}

	.form-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 24px;
		margin: 0;
		font-size: 13px;
		line-height: 1.4;
		color: var(--ink-muted);
	}

	.form-line span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.link-btn {
		flex: none;
		min-height: 44px;
		margin: -10px 0;
		padding: 0 4px;
		border: 0;
		background: transparent;
		color: var(--brand-ink);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}

	.field {
		width: 100%;
		min-height: 44px;
		padding: 10px 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font-size: 16px;
	}

	.field::placeholder {
		color: var(--ink-faint);
		opacity: 1;
	}

	.form-error {
		margin: 0;
		font-size: 13px;
		line-height: 1.4;
		color: var(--danger);
		overflow-wrap: anywhere;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
