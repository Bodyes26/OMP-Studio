<!--
  QueueView.svelte — Schermata Coda di un progetto (S-25, S-27;
  R-REM-11, R-REM-12, R-REM-19, R-REM-22).

  Una schermata sua, sopra la chat e l'elenco: ordine di partenza, «Prossimo»,
  macchina, modello, programmazione, «Avvia» diretto, trascinamento per
  riordinare, elimina con «Annulla» e aggiunta rapida in basso. Modifica del
  lavoro e conferme di avvio riusano il foglio dei lavori (`workSheet`).
  La macchina spenta si dice con il suo foglio: avvio sull'altra macchina,
  cambio macchina o «Lascialo in coda».
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { t } from '../i18n.ts';
	import { connection } from '../connection.svelte.ts';
	import { workSheet } from '../work.svelte.ts';
	import { queue } from '../queue.svelte.ts';
	import type { RemoteTask } from '../../../src/protocol.ts';
	import { formatHHMM, formatScheduleLabel } from '../schedule.ts';
	import { providerResetEstimate, splitSelector } from '../work.ts';
	import { ROLE_HUES } from '#lib/agent/roleHues.ts';
	import ProviderLogo from '#lib/components/models/ProviderLogo.svelte';
	import ThinkingMeter from '#lib/agent/components/ThinkingMeter.svelte';
	import type { ThinkingLevel } from '#lib/agent/wire.ts';
	import MachineGlyph from '#lib/ui/MachineGlyph.svelte';
	import { scrim, bottomSheet, popFloat } from '../motion.ts';
	import {
		IconArrowDown,
		IconArrowUp,
		IconCheck,
		IconChevronLeft,
		IconChevronUp,
		IconClose,
		IconImage,
		IconMachine,
		IconMore,
		IconPencil,
		IconPlay,
		IconPlus,
		IconQueue,
		IconSchedule,
		IconTrash,
		IconWarning
	} from '../icons.ts';

	const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

	interface SwipeState {
		id: string;
		dx: number;
		moving: boolean;
	}

	interface DragState {
		id: string;
		from: number;
		to: number;
		dy: number;
		h: number;
	}

	interface SwipeGesture {
		pointerId: number;
		id: string;
		x0: number;
		y0: number;
		base: number;
		row: HTMLElement;
		on: boolean;
	}

	interface DragGesture {
		pointerId: number;
		id: string;
		from: number;
		to: number;
		dy: number;
		h: number;
		y0: number;
		lastY: number;
		scrollEl: HTMLElement;
		scrollStart: number;
		tops: Array<{ top: number; height: number }>;
		raf: number;
	}

	let scrollEl = $state<HTMLDivElement | null>(null);
	let swipe = $state<SwipeState | null>(null);
	let drag = $state<DragState | null>(null);
	let swipeGesture: SwipeGesture | null = null;
	let dragGesture: DragGesture | null = null;
	let suppressClick = false;
	let lastProjectKey = '';

	const taskCount = $derived(queue.tasks.length);
	const headCount = $derived(taskCount === 1 ? t('queueCountOne') : t('queueCount', { count: taskCount }));
	const menuEntry = $derived(queue.menuTask);
	const menuIndex = $derived(queue.menuIndex);
	const offlineEntry = $derived(queue.offlineTask);
	const offlineInfo = $derived(queue.offlineInfo);
	const machineEntry = $derived(queue.machineTask);
	const scheduleEntry = $derived(queue.scheduleTask);
	const machines = $derived(queue.machines);

	const scheduleReset = $derived.by(() => {
		const task = scheduleEntry?.task;
		if (!task) return null;
		const provider = splitSelector(task.modelSelector ?? null).provider;
		const hostId = scheduleEntry?.copy.hostId ?? queue.hostId;
		return providerResetEstimate(connection.hostStates[hostId]?.state.quota ?? null, provider);
	});
	const resetDescription = $derived(
		scheduleReset
			? t('workWhenResetDesc', {
					provider: scheduleReset.provider,
					window: scheduleReset.window,
					time: scheduleReset.time
				})
			: t('workWhenResetDescFallback')
	);

	function calm(): boolean {
		return (
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches
		);
	}

	function roleOf(task: RemoteTask): string {
		return task.role || 'default';
	}

	function roleHue(role: string): number | undefined {
		return ROLE_HUES[role];
	}

	function modelOf(task: RemoteTask): { provider: string | null; name: string | null } {
		const selector = task.modelSelector ?? null;
		if (!selector) return { provider: null, name: null };
		const slash = selector.indexOf('/');
		if (slash <= 0) return { provider: null, name: selector };
		return { provider: selector.slice(0, slash), name: selector.slice(slash + 1) };
	}

	function thinkingLevel(level: string | null | undefined): ThinkingLevel | null {
		if (!level) return null;
		return (THINKING_LEVELS as readonly string[]).includes(level) ? (level as ThinkingLevel) : null;
	}

	function missedTime(task: RemoteTask): string {
		const when = task.schedule?.notBefore;
		return when != null ? formatHHMM(when) : '--:--';
	}

	// --- Gesti: trascinamento per riordinare e scorrimento per eliminare ------

	function itemTransform(taskId: string, index: number): string | undefined {
		if (!drag) return undefined;
		if (drag.id === taskId) return `transform: translateY(${drag.dy}px)`;
		const shift =
			drag.from < index && index <= drag.to
				? -drag.h
				: drag.to <= index && index < drag.from
					? drag.h
					: 0;
		return shift ? `transform: translateY(${shift}px)` : undefined;
	}

	function rowTransform(taskId: string): string | undefined {
		if (!swipe || swipe.id !== taskId) return undefined;
		return `transform: translateX(${swipe.dx}px)`;
	}

	function suppressClicks(): void {
		suppressClick = true;
		setTimeout(() => {
			suppressClick = false;
		}, 80);
	}

	/** Un tocco su una riga con lo scorrimento aperto chiude prima lo scorrimento. */
	function allowTap(): boolean {
		if (suppressClick) return false;
		if (swipe) {
			swipe = null;
			return false;
		}
		return true;
	}

	function startDrag(event: PointerEvent, taskId: string, index: number): void {
		if (event.button > 0 || dragGesture || queue.hasSheet || workSheet.isOpen) return;
		const scroller = scrollEl;
		if (!scroller) return;
		const list = scroller.querySelector('.q-list');
		if (!list) return;
		const items = Array.from(list.querySelectorAll<HTMLElement>('[data-queue-item]'));
		const box = scroller.getBoundingClientRect();
		const tops = items.map((item) => {
			const rect = item.getBoundingClientRect();
			return { top: rect.top - box.top + scroller.scrollTop, height: rect.height };
		});
		const mine = tops[index];
		if (!mine) return;
		event.preventDefault();
		event.stopPropagation();
		swipe = null;
		swipeGesture = null;
		const gesture: DragGesture = {
			pointerId: event.pointerId,
			id: taskId,
			from: index,
			to: index,
			dy: 0,
			h: mine.height,
			y0: event.clientY,
			lastY: event.clientY,
			scrollEl: scroller,
			scrollStart: scroller.scrollTop,
			tops,
			raf: 0
		};
		dragGesture = gesture;
		drag = { id: taskId, from: index, to: index, dy: 0, h: mine.height };
		const grip = event.currentTarget;
		if (grip instanceof HTMLElement) {
			try {
				grip.setPointerCapture(event.pointerId);
			} catch {
				// Mouse o browser senza cattura: bastano i listener su window.
			}
		}
		dragGesture.raf = requestAnimationFrame(() => autoscroll(gesture));
	}

	function updateDrag(gesture: DragGesture): void {
		const mine = gesture.tops[gesture.from];
		const first = gesture.tops[0];
		const last = gesture.tops[gesture.tops.length - 1];
		if (!mine || !first || !last) return;
		const min = first.top - mine.top;
		const max = last.top + last.height - mine.height - mine.top;
		const raw = gesture.lastY - gesture.y0 + (gesture.scrollEl.scrollTop - gesture.scrollStart);
		const dy = Math.max(min - 16, Math.min(max + 16, raw));
		const top = mine.top + dy;
		const bottom = top + mine.height;
		let to = gesture.from;
		gesture.tops.forEach((other, index) => {
			const mid = other.top + other.height / 2;
			if (index > gesture.from && bottom > mid) to = Math.max(to, index);
			if (index < gesture.from && top < mid) to = Math.min(to, index);
		});
		gesture.dy = dy;
		gesture.to = to;
		drag = { id: gesture.id, from: gesture.from, to, dy, h: mine.height };
	}

	function autoscroll(gesture: DragGesture): void {
		if (dragGesture !== gesture) return;
		const rect = gesture.scrollEl.getBoundingClientRect();
		const zone = 64;
		let delta = 0;
		if (gesture.lastY < rect.top + zone) delta = -Math.ceil((rect.top + zone - gesture.lastY) / 8);
		else if (gesture.lastY > rect.bottom - zone) delta = Math.ceil((gesture.lastY - rect.bottom + zone) / 8);
		if (delta) {
			const before = gesture.scrollEl.scrollTop;
			gesture.scrollEl.scrollTop = before + delta;
			if (gesture.scrollEl.scrollTop !== before) updateDrag(gesture);
		}
		gesture.raf = requestAnimationFrame(() => autoscroll(gesture));
	}

	function startSwipe(event: PointerEvent, taskId: string): void {
		if (event.button > 0 || dragGesture || queue.hasSheet || workSheet.isOpen) return;
		if (swipe && swipe.id !== taskId) swipe = null;
		const row = event.currentTarget;
		if (!(row instanceof HTMLElement)) return;
		const base = swipe && swipe.id === taskId ? swipe.dx : 0;
		swipeGesture = {
			pointerId: event.pointerId,
			id: taskId,
			x0: event.clientX,
			y0: event.clientY,
			base,
			row,
			on: false
		};
	}

	function onPointerMove(event: PointerEvent): void {
		if (dragGesture) {
			if (event.pointerId !== dragGesture.pointerId) return;
			dragGesture.lastY = event.clientY;
			updateDrag(dragGesture);
			return;
		}
		const gesture = swipeGesture;
		if (!gesture || event.pointerId !== gesture.pointerId) return;
		const dx = event.clientX - gesture.x0;
		const dy = event.clientY - gesture.y0;
		if (!gesture.on) {
			if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) {
				gesture.on = true;
				try {
					gesture.row.setPointerCapture(event.pointerId);
				} catch {
					// Senza cattura i listener su window seguono lo stesso il gesto.
				}
			} else {
				return;
			}
		}
		swipe = {
			id: gesture.id,
			dx: Math.min(0, Math.max(-240, gesture.base + dx)),
			moving: true
		};
	}

	function finishPointer(event: PointerEvent): void {
		if (dragGesture) {
			if (event.pointerId !== dragGesture.pointerId) return;
			const gesture = dragGesture;
			dragGesture = null;
			cancelAnimationFrame(gesture.raf);
			const current = drag;
			drag = null;
			if (event.type === 'pointerup' && current && current.to !== current.from) {
				suppressClicks();
				void queue.move(gesture.id, current.to);
			}
			return;
		}
		const gesture = swipeGesture;
		if (!gesture || event.pointerId !== gesture.pointerId) return;
		swipeGesture = null;
		if (!gesture.on) return;
		suppressClicks();
		const dx = swipe?.dx ?? 0;
		if (event.type === 'pointerup' && dx < -190) {
			swipe = null;
			queue.remove(gesture.id);
			return;
		}
		swipe = dx < -48 ? { id: gesture.id, dx: -96, moving: false } : null;
	}

	function onGripKey(event: KeyboardEvent, taskId: string): void {
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		event.preventDefault();
		if (suppressClick) return;
		queue.step(taskId, event.key === 'ArrowUp' ? -1 : 1);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (!queue.isOpen || workSheet.isOpen || event.defaultPrevented) return;
		if (event.key !== 'Escape') return;
		event.preventDefault();
		if (queue.scheduleTaskId) queue.closeSchedule();
		else if (queue.machineTaskId) queue.closeMachine();
		else if (queue.offlineTaskId) queue.closeOffline();
		else if (queue.menuTaskId) queue.closeMenu();
		else queue.close();
	}

	function runToastAction(): void {
		const action = queue.toast?.action;
		if (!action) return;
		queue.dismissToast();
		void action.run();
	}

	function backdropClose(event: MouseEvent, close: () => void): void {
		if (event.target === event.currentTarget) close();
	}

	// La coda sta sotto alla chat: se una chat si apre, lascia posto.
	$effect(() => {
		if (!queue.isOpen) return;
		queue.syncChatRoute();
	});

	// Cambiando progetto si azzerano i gesti iniziati sull'elenco precedente.
	$effect(() => {
		const key = queue.projectKey;
		if (key === lastProjectKey) return;
		lastProjectKey = key;
		swipe = null;
		drag = null;
		swipeGesture = null;
		dragGesture = null;
	});

	// Il lavoro appena aggiunto compare in fondo alla lista: portalo in vista.
	$effect(() => {
		const id = queue.lastAddedId;
		if (!id || !queue.isOpen) return;
		const present = queue.tasks.some((entry) => entry.task.id === id);
		if (!present) return;
		void tick().then(() => {
			const node = Array.from(scrollEl?.querySelectorAll<HTMLElement>('[data-queue-item]') ?? []).find(
				(item) => item.dataset.queueItem === id
			);
			node?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
		});
	});
</script>

<svelte:window
	onkeydown={onKeydown}
	onpointermove={onPointerMove}
	onpointerup={finishPointer}
	onpointercancel={finishPointer}
/>

{#snippet taskExtras(task: RemoteTask)}
	{#if task.schedule && !task.schedule.missed}
		{@const scheduleLabel = formatScheduleLabel(task.schedule)}
		{#if scheduleLabel}
			<span><IconSchedule />{scheduleLabel}</span>
		{/if}
	{/if}
	{#if task.directives && task.directives.length > 0}
		<span>
			<IconQueue />
			{task.directives.length === 1
				? t('workDirectiveSelectedSingle')
				: t('workDirectivesSelected', { count: task.directives.length })}
		</span>
	{/if}
	{#if task.imageCount && task.imageCount > 0}
		<span>
			<IconImage />
			{task.imageCount === 1 ? t('chatImageCountSingular') : t('chatImagesCount', { count: task.imageCount })}
		</span>
	{/if}
{/snippet}

{#if queue.isOpen}
	<div class="queue-screen" role="region" aria-label={t('queueTitle')} data-testid="queue-screen">
		<header class="q-bar">
			<button
				type="button"
				class="q-icon-btn"
				onclick={() => queue.close()}
				aria-label={t('queueBackAria')}
				title={t('queueBackAria')}
				data-testid="queue-back"
			>
				<IconChevronLeft />
			</button>
			<div class="q-bar-text">
				<strong>{t('queueTitle')}</strong>
				<small class="trunc">
					{#if queue.projectName}{queue.projectName} · {/if}{headCount}
				</small>
			</div>
			<button
				type="button"
				class="q-icon-btn"
				onclick={() => queue.newWork()}
				aria-label={t('projectActionNewWork')}
				title={t('projectActionNewWork')}
				data-testid="queue-new"
			>
				<IconPlus />
			</button>
		</header>

		<div class="q-scroll" bind:this={scrollEl} data-testid="queue-scroll">
			{#each queue.deferredGroups as group (group.hostId)}
				<section class="q-waiting">
					<p class="q-label">{t('deferredWaitingItem', { machine: group.hostName })}</p>
					{#each group.entries as entry (entry.commandId)}
						<div class="q-wait" data-testid="queue-deferred-{entry.commandId}">
							<span class="q-wait-text">
								<strong class="trunc">{entry.prompt}</strong>
								<small>{t('queueDeferredArrives')}</small>
							</span>
							<button
								type="button"
								class="q-btn ghost"
								onclick={() => queue.cancelDeferred(entry)}
								data-testid="queue-deferred-cancel-{entry.commandId}"
							>
								{t('deferredCancel')}
							</button>
						</div>
					{/each}
				</section>
			{/each}

			{#if taskCount > 0}
				<ul class="q-list" aria-label={t('queueTitle')}>
					{#each queue.tasks as entry, index (entry.task.id)}
						{@const task = entry.task}
						{@const model = modelOf(task)}
						{@const role = roleOf(task)}
						{@const hue = roleHue(role)}
						{@const thinking = thinkingLevel(task.thinkingLevel)}
						{@const missed = Boolean(task.schedule?.missed)}
						{@const swiping = swipe?.id === task.id}
						<li
							class="q-item"
							class:lift={drag?.id === task.id}
							class:swiping
							data-queue-item={task.id}
							data-testid="queue-task-{task.id}"
							style={itemTransform(task.id, index)}
						>
							<button
								type="button"
								class="q-under"
								class:visible={swiping}
								tabindex={swiping ? 0 : -1}
								aria-label={`${t('queueDeleteSwipe')} ${task.title}`}
								onclick={() => {
									swipe = null;
									queue.remove(task.id);
								}}
								data-testid="queue-delete-{task.id}"
							>
								<IconTrash />
								<span>{t('queueDeleteSwipe')}</span>
							</button>

							<!-- Gesto interpretato dalla schermata: tocco, scorrimento e trascinamento. -->
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div
								class="q-row"
								class:moving={swiping && swipe?.moving}
								style={rowTransform(task.id)}
								onpointerdown={(event) => startSwipe(event, task.id)}
							>
								<button
									type="button"
									class="q-grip"
									aria-label={t('queueDragAria', { title: task.title })}
									title={t('queueDragAria', { title: task.title })}
									onpointerdown={(event) => startDrag(event, task.id, index)}
									onkeydown={(event) => onGripKey(event, task.id)}
									data-testid="queue-grip-{task.id}"
								>
									<svg
										viewBox="0 0 24 24"
										width="20"
										height="20"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<circle cx="9" cy="5" r="1" />
										<circle cx="9" cy="12" r="1" />
										<circle cx="9" cy="19" r="1" />
										<circle cx="15" cy="5" r="1" />
										<circle cx="15" cy="12" r="1" />
										<circle cx="15" cy="19" r="1" />
									</svg>
								</button>

								<div class="q-body">
									<button
										type="button"
										class="q-open"
										onclick={() => {
											if (allowTap()) queue.edit(task.id);
										}}
										data-testid="queue-open-{task.id}"
									>
										{#if index === 0}
											<span class="q-next">{t('workNextBadge')}</span>
										{/if}
										<span class="q-title">{task.title}</span>
										<span class="q-meta">
											{#if queue.machineIsAuto(task)}
												<span class="q-glyph"><IconMachine /></span>
											{:else}
												<MachineGlyph kind={queue.machineOnline(task) ? 'remote' : 'offline'} size={13} />
											{/if}
											<span class="trunc" class:warn={!queue.machineOnline(task)}>
												{queue.machineLabel(task)}
											</span>
										</span>
										<span class="q-meta">
											<span
												class="q-role"
												class:has-hue={hue !== undefined}
												style={hue !== undefined ? `--role-h: ${hue}` : undefined}
											></span>
											<span class="mono">{role}</span>
											{#if model.provider}
												<ProviderLogo provider={model.provider} size={13} />
											{/if}
											<span class="trunc">{model.name ?? t('queueModelFallback')}</span>
											{#if thinking}
												<ThinkingMeter level={thinking} />
											{/if}
										</span>
									</button>

									{#if missed}
										<div class="q-missed">
											<p><IconWarning />{t('queueScheduleMissed', { time: missedTime(task) })}</p>
											<div class="q-extra">{@render taskExtras(task)}</div>
											<div class="q-acts">
												<button
													type="button"
													class="q-btn"
													class:primary={index === 0}
													disabled={queue.startingId !== null}
													onclick={() => {
														if (allowTap()) void queue.start(task.id);
													}}
													aria-label={t('queueStartAria', { title: task.title })}
													data-testid="queue-start-{task.id}"
												>
													{#if queue.startingId === task.id}
														<span class="q-spin" aria-hidden="true"></span>
													{:else}
														<IconPlay />
													{/if}
													{t('workStartBtn')}
												</button>
												<button
													type="button"
													class="q-btn"
													onclick={() => {
														if (allowTap()) queue.openSchedule(task.id);
													}}
													data-testid="queue-reschedule-{task.id}"
												>
													{t('queueReschedule')}
												</button>
												<button
													type="button"
													class="q-btn ghost"
													onclick={() => {
														if (allowTap()) void queue.clearSchedule(task.id);
													}}
													data-testid="queue-unschedule-{task.id}"
												>
													{t('queueUnschedule')}
												</button>
											</div>
										</div>
									{:else}
										<div class="q-foot">
											<div class="q-extra">{@render taskExtras(task)}</div>
											<button
												type="button"
												class="q-btn q-start"
												class:primary={index === 0}
												disabled={queue.startingId !== null}
												onclick={() => {
													if (allowTap()) void queue.start(task.id);
												}}
												aria-label={t('queueStartAria', { title: task.title })}
												data-testid="queue-start-{task.id}"
											>
												{#if queue.startingId === task.id}
													<span class="q-spin" aria-hidden="true"></span>
												{:else}
													<IconPlay />
												{/if}
												{t('queueStart')}
											</button>
										</div>
									{/if}
								</div>

								<button
									type="button"
									class="q-icon-btn q-menu-btn"
									onclick={() => {
										if (allowTap()) queue.openMenu(task.id);
									}}
									aria-label={t('queueActionsAria', { title: task.title })}
									title={t('workActionsTitle')}
									data-testid="queue-menu-{task.id}"
								>
									<IconMore />
								</button>
							</div>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="q-empty" data-testid="queue-empty">
					<IconQueue />
					<strong>{t('queueEmptyTitle')}</strong>
					<p>{t('queueEmptyBody')}</p>
					<button type="button" class="q-btn ghost" onclick={() => queue.newWork()} data-testid="queue-empty-new">
						<IconPlus />
						{t('queueNewWithOptions')}
					</button>
				</div>
			{/if}
		</div>

		<form
			class="q-quick"
			onsubmit={(event) => {
				event.preventDefault();
				void queue.quickAdd();
			}}
		>
			<input
				class="q-input"
				type="text"
				bind:value={queue.quickText}
				placeholder={t('queueAddPlaceholder')}
				aria-label={t('queueAddPlaceholder')}
				enterkeyhint="send"
				autocomplete="off"
				data-testid="queue-quick-input"
			/>
			<button
				type="submit"
				class="q-send"
				disabled={!queue.quickText.trim() || queue.quickBusy}
				aria-label={t('queueAddAction')}
				title={t('queueAddAction')}
				data-testid="queue-quick-add"
			>
				{#if queue.quickBusy}
					<span class="q-spin" aria-hidden="true"></span>
				{:else}
					<IconArrowUp />
				{/if}
			</button>
		</form>
	</div>

	{#if menuEntry && queue.menuTaskId}
		{@const task = menuEntry.task}
		<div
			class="remote-backdrop q-backdrop"
			transition:scrim
			role="presentation"
			onclick={(event) => backdropClose(event, () => queue.closeMenu())}
		>
			<div
				class="remote-sheet q-sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-label={t('workActionsTitle')}
				data-testid="queue-menu-sheet"
			>
				<div class="remote-grip" aria-hidden="true"></div>
				<header class="q-sheet-head">
					<div class="q-sheet-titles">
						<h2 class="remote-sheet-title">{t('workActionsTitle')}</h2>
						<small class="remote-sheet-sub trunc">{task.title}</small>
					</div>
					<button
						type="button"
						class="q-icon-btn"
						onclick={() => queue.closeMenu()}
						aria-label={t('close')}
						data-testid="queue-menu-close"
					>
						<IconClose />
					</button>
				</header>
				<div class="q-options" role="menu" aria-label={t('workActionsTitle')}>
					<button
						type="button"
						class="q-option"
						role="menuitem"
						onclick={() => queue.edit(task.id)}
						data-testid="queue-menu-edit"
					>
						<IconPencil />
						<span class="q-option-text"><strong>{t('queueEditAction')}</strong></span>
					</button>
					<button
						type="button"
						class="q-option"
						role="menuitem"
						onclick={() => queue.openSchedule(task.id)}
						data-testid="queue-menu-schedule"
					>
						<IconSchedule />
						<span class="q-option-text"><strong>{t('workScheduleAction')}</strong></span>
					</button>
					<button
						type="button"
						class="q-option"
						role="menuitem"
						disabled={menuIndex <= 0}
						onclick={() => {
							queue.closeMenu();
							queue.step(task.id, -1);
						}}
						data-testid="queue-menu-up"
					>
						<IconArrowUp />
						<span class="q-option-text"><strong>{t('workMoveUp')}</strong></span>
					</button>
					<button
						type="button"
						class="q-option"
						role="menuitem"
						disabled={menuIndex < 0 || menuIndex >= taskCount - 1}
						onclick={() => {
							queue.closeMenu();
							queue.step(task.id, 1);
						}}
						data-testid="queue-menu-down"
					>
						<IconArrowDown />
						<span class="q-option-text"><strong>{t('workMoveDown')}</strong></span>
					</button>
					<button
						type="button"
						class="q-option"
						role="menuitem"
						disabled={menuIndex <= 0}
						onclick={() => {
							queue.closeMenu();
							queue.moveToTop(task.id);
						}}
						data-testid="queue-menu-top"
					>
						<IconChevronUp />
						<span class="q-option-text"><strong>{t('queueMoveTop')}</strong></span>
					</button>
					<button
						type="button"
						class="q-option danger"
						role="menuitem"
						onclick={() => queue.remove(task.id)}
						data-testid="queue-menu-delete"
					>
						<IconTrash />
						<span class="q-option-text"><strong>{t('workDeleteBtn')}</strong></span>
					</button>
				</div>
			</div>
		</div>
	{/if}

	{#if offlineEntry && offlineInfo}
		{@const task = offlineEntry.task}
		{@const title = offlineInfo.lost
			? t('queueOfflineLostTitle')
			: t('queueOfflineMachineTitle', { machine: offlineInfo.machineName })}
		<div
			class="remote-backdrop q-backdrop"
			transition:scrim
			role="presentation"
			onclick={(event) => backdropClose(event, () => queue.closeOffline())}
		>
			<div
				class="remote-sheet q-sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-label={title}
				data-testid="queue-offline-sheet"
			>
				<div class="remote-grip" aria-hidden="true"></div>
				<header class="q-sheet-head">
					<div class="q-sheet-titles">
						<h2 class="remote-sheet-title">{title}</h2>
						<small class="remote-sheet-sub trunc">{task.title}</small>
					</div>
					<button
						type="button"
						class="q-icon-btn"
						onclick={() => queue.closeOffline()}
						aria-label={t('close')}
						data-testid="queue-offline-close"
					>
						<IconClose />
					</button>
				</header>
				<p class="q-note">
					{#if offlineInfo.lost}
						{t('queueOfflineLostNote')}
					{:else if offlineInfo.others.length > 0}
						{t('queueOfflineOthersNote')}
					{:else}
						{t('queueOfflineSoloNote')}
					{/if}
				</p>
				<div class="q-stack">
					{#each offlineInfo.others as machine, i (machine.id)}
						<button
							type="button"
							class="q-btn wide"
							class:primary={i === 0}
							onclick={() => void queue.startOnMachine(task.id, machine.id)}
							data-testid="queue-offline-start-{machine.id}"
						>
							<IconPlay />
							{t('queueOfflineStartOn', { machine: machine.name })}
						</button>
					{/each}
					{#if offlineInfo.canChangeMachine}
						<button
							type="button"
							class="q-btn wide"
							onclick={() => queue.openMachine(task.id)}
							data-testid="queue-offline-change"
						>
							{t('queueChangeMachine')}
						</button>
					{/if}
					<button
						type="button"
						class="q-btn wide"
						class:primary={offlineInfo.others.length === 0}
						class:ghost={offlineInfo.others.length > 0}
						onclick={() => queue.closeOffline()}
						data-testid="queue-offline-keep"
					>
						{t('queueKeepQueued')}
					</button>
				</div>
			</div>
		</div>
	{/if}

	{#if machineEntry}
		{@const task = machineEntry.task}
		<div
			class="remote-backdrop q-backdrop"
			transition:scrim
			role="presentation"
			onclick={(event) => backdropClose(event, () => queue.closeMachine())}
		>
			<div
				class="remote-sheet q-sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-label={t('workMachineChoose')}
				data-testid="queue-machine-sheet"
			>
				<div class="remote-grip" aria-hidden="true"></div>
				<header class="q-sheet-head">
					<div class="q-sheet-titles">
						<h2 class="remote-sheet-title">{t('workMachineChoose')}</h2>
						<small class="remote-sheet-sub trunc">
							{#if queue.projectName}{queue.projectName} · {/if}{task.title}
						</small>
					</div>
					<button
						type="button"
						class="q-icon-btn"
						onclick={() => queue.closeMachine()}
						aria-label={t('close')}
						data-testid="queue-machine-close"
					>
						<IconClose />
					</button>
				</header>
				<div class="q-options" role="radiogroup" aria-label={t('workMachineChoose')}>
					<button
						type="button"
						class="q-option"
						role="radio"
						aria-checked={!task.machineId}
						onclick={() => void queue.applyMachine(task.id, null)}
						data-testid="queue-machine-auto"
					>
						<span class="q-option-text"><strong>{t('workMachineAutoDispatch')}</strong></span>
						{#if !task.machineId}
							<span class="q-check"><IconCheck /></span>
						{/if}
					</button>
					{#each machines as machine (machine.id)}
						<button
							type="button"
							class="q-option"
							role="radio"
							aria-checked={task.machineId === machine.id}
							onclick={() => void queue.applyMachine(task.id, machine.id)}
							data-testid="queue-machine-{machine.id}"
						>
							<MachineGlyph kind={machine.online ? 'remote' : 'offline'} size={16} />
							<span class="q-option-text">
								<strong class="trunc">{machine.name}</strong>
								{#if !machine.online}
									<small>{t('workMachineNotReachable')}</small>
								{/if}
							</span>
							{#if task.machineId === machine.id}
								<span class="q-check"><IconCheck /></span>
							{/if}
						</button>
					{/each}
				</div>
			</div>
		</div>
	{/if}

	{#if scheduleEntry}
		{@const task = scheduleEntry.task}
		<div
			class="remote-backdrop q-backdrop"
			transition:scrim
			role="presentation"
			onclick={(event) => backdropClose(event, () => queue.closeSchedule())}
		>
			<div
				class="remote-sheet q-sheet"
				transition:bottomSheet
				role="dialog"
				aria-modal="true"
				aria-label={t('workWhenTitle')}
				data-testid="queue-schedule-sheet"
			>
				<div class="remote-grip" aria-hidden="true"></div>
				<header class="q-sheet-head">
					<div class="q-sheet-titles">
						<h2 class="remote-sheet-title">{t('workWhenTitle')}</h2>
						<small class="remote-sheet-sub trunc">{task.title}</small>
					</div>
					<button
						type="button"
						class="q-icon-btn"
						onclick={() => queue.closeSchedule()}
						aria-label={t('close')}
						data-testid="queue-schedule-close"
					>
						<IconClose />
					</button>
				</header>
				<div class="q-options" role="radiogroup" aria-label={t('workWhenTitle')}>
					<button
						type="button"
						class="q-option"
						role="radio"
						aria-checked={queue.scheduleWhen === 'manual'}
						onclick={() => (queue.scheduleWhen = 'manual')}
						data-testid="queue-schedule-manual"
					>
						<span class="q-radio" aria-hidden="true"></span>
						<span class="q-option-text">
							<strong>{t('workWhenManual')}</strong>
							<small>{t('workWhenManualDesc')}</small>
						</span>
					</button>
					<button
						type="button"
						class="q-option"
						role="radio"
						aria-checked={queue.scheduleWhen === 'reset'}
						onclick={() => (queue.scheduleWhen = 'reset')}
						data-testid="queue-schedule-reset"
					>
						<span class="q-radio" aria-hidden="true"></span>
						<span class="q-option-text">
							<strong>{t('workWhenReset')}</strong>
							<small>{resetDescription}</small>
						</span>
					</button>
					<button
						type="button"
						class="q-option"
						role="radio"
						aria-checked={queue.scheduleWhen === 'at'}
						onclick={() => (queue.scheduleWhen = 'at')}
						data-testid="queue-schedule-at"
					>
						<span class="q-radio" aria-hidden="true"></span>
						<span class="q-option-text">
							<strong>{t('workWhenAt')}</strong>
							<small>{t('workWhenAtDesc')}</small>
						</span>
					</button>
					{#if queue.scheduleWhen === 'at'}
						<div class="q-sub">
							<input
								type="time"
								class="q-field q-time"
								bind:value={queue.scheduleTime}
								aria-label={t('workTimeLabel')}
								data-testid="queue-schedule-time"
							/>
							<button
								type="button"
								class="q-chip"
								aria-pressed={queue.scheduleDay === 'today'}
								onclick={() => (queue.scheduleDay = 'today')}
								data-testid="queue-schedule-today"
							>
								{t('queueScheduleToday')}
							</button>
							<button
								type="button"
								class="q-chip"
								aria-pressed={queue.scheduleDay === 'tomorrow'}
								onclick={() => (queue.scheduleDay = 'tomorrow')}
								data-testid="queue-schedule-tomorrow"
							>
								{t('queueScheduleTomorrow')}
							</button>
						</div>
						{#if !queue.scheduleValid}
							<p class="q-err" role="alert">{t('queueSchedulePast')}</p>
						{/if}
					{/if}
				</div>
				<div class="q-sheet-actions">
					<button type="button" class="q-btn" onclick={() => queue.closeSchedule()}>
						{t('cancel')}
					</button>
					<button
						type="button"
						class="q-btn primary"
						disabled={!queue.scheduleValid}
						onclick={() => void queue.applySchedule()}
						data-testid="queue-schedule-confirm"
					>
						{t('workDoneBtn')}
					</button>
				</div>
			</div>
		</div>
	{/if}

	{#if queue.toast}
		{@const toast = queue.toast}
		<div class="remote-toast" role="status" transition:popFloat data-testid="queue-toast">
			<span>{toast.message}</span>
			{#if toast.action}
				{@const action = toast.action}
				<button
					type="button"
					class="remote-toast-action"
					onclick={runToastAction}
					data-testid="queue-toast-action"
				>
					{action.label}
				</button>
			{/if}
		</div>
	{/if}
{/if}

<style>
	.queue-screen {
		position: fixed;
		top: var(--app-top, 0px);
		left: 0;
		right: 0;
		height: var(--app-height, 100dvh);
		max-width: 100%;
		margin: 0 auto;
		z-index: 100;
		display: flex;
		flex-direction: column;
		background: var(--bg-sunken);
		color: var(--ink);
		/* `clip`: la schermata non scorre e nulla puo' spostarla in orizzontale. */
		overflow: clip;
		padding-top: max(0px, calc(env(safe-area-inset-top, 0px) - var(--app-top, 0px)));
		padding-left: env(safe-area-inset-left, 0px);
		padding-right: env(safe-area-inset-right, 0px);
	}

	@media (min-width: 1024px) {
		.queue-screen {
			max-width: 640px;
			border-left: 1px solid var(--line);
			border-right: 1px solid var(--line);
		}
	}

	/* Testata: una riga, freccia a sinistra, azioni a destra. */
	.q-bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: 2px;
		min-height: 56px;
		padding: 4px 8px 4px 4px;
		background: var(--bg-raised);
		border-bottom: 1px solid var(--line);
	}

	.q-bar-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 4px 6px;
	}

	.q-bar-text strong {
		font-size: 17px;
		font-weight: 600;
		line-height: 1.3;
		letter-spacing: -0.01em;
	}

	.q-bar-text small {
		display: block;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.35;
	}

	.q-icon-btn {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-muted);
		--icon-size: 22px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}

	.q-icon-btn:hover {
		background: var(--bg-hover);
		color: var(--ink);
	}

	.q-icon-btn:active {
		background: var(--bg-active);
	}

	.q-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: none;
		-webkit-overflow-scrolling: touch;
	}

	.q-scroll::-webkit-scrollbar {
		display: none;
	}

	/* Lavori in attesa di una macchina spenta (R-REM-22). */
	.q-label {
		margin: 0;
		padding: 18px 16px 6px;
		font-size: 13px;
		font-weight: 500;
		color: var(--ink-muted);
	}

	.q-wait {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 56px;
		padding: 6px 8px 6px 16px;
		border-bottom: 1px solid var(--line);
	}

	.q-wait-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.q-wait-text strong {
		font-size: 14px;
		font-weight: 500;
		color: var(--ink);
	}

	.q-wait-text small {
		font-size: 13px;
		color: var(--ink-muted);
	}

	/* Elenco dei lavori in coda. */
	.q-list {
		position: relative;
		list-style: none;
		margin: 0;
		padding: 0 0 8px;
	}

	.q-item {
		position: relative;
		border-bottom: 1px solid var(--line);
		background: var(--bg-sunken);
		transition: transform 180ms var(--ease-reveal);
	}

	.q-item.lift {
		z-index: 5;
		transition: none;
		box-shadow: var(--shadow-overlay);
	}

	.q-under {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: 96px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		border: 0;
		padding: 0;
		background: var(--danger);
		color: var(--on-danger);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		visibility: hidden;
		--icon-size: 20px;
	}

	.q-under.visible {
		visibility: visible;
	}

	.q-row {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 2px;
		padding: 10px 4px 12px 2px;
		background: var(--bg-sunken);
		touch-action: pan-y;
		transition: transform 200ms var(--ease-reveal);
	}

	.q-row.moving {
		transition: none;
	}

	.q-item.lift .q-row {
		background: var(--bg-overlay);
	}

	.q-grip {
		display: grid;
		place-items: center;
		flex: none;
		width: 40px;
		height: 44px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink-faint);
		touch-action: none;
		cursor: grab;
	}

	.q-grip:active {
		background: var(--bg-hover);
	}

	.q-grip svg {
		display: block;
		width: 20px;
		height: 20px;
	}

	.q-body {
		flex: 1;
		min-width: 0;
	}

	.q-open {
		display: block;
		width: 100%;
		min-height: 44px;
		padding: 1px 0 2px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
	}

	.q-next {
		display: block;
		font-size: 13px;
		font-weight: 600;
		color: var(--brand-ink);
		line-height: 1.35;
	}

	.q-title {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		padding-top: 1px;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.35;
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	.q-meta {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		margin-top: 4px;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
	}

	.q-meta :global(.machine-glyph),
	.q-meta :global(.provider-logo),
	.q-meta .q-glyph,
	.q-meta .q-role,
	.q-meta :global(.thinking-meter) {
		flex: none;
	}

	.q-glyph {
		display: inline-flex;
		color: var(--ink-muted);
		--icon-size: 13px;
	}

	.q-role {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex: none;
		background: var(--ink-faint);
	}

	.q-role.has-hue {
		background: oklch(var(--proj-l-ink) var(--proj-c-ink) var(--role-h));
	}

	.mono {
		font-family: var(--font-mono);
		font-size: 12px;
	}

	.trunc {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.warn {
		color: var(--warn);
	}

	.q-foot {
		display: flex;
		align-items: flex-end;
		gap: 8px;
		margin-top: 4px;
	}

	.q-extra {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 12px;
		align-self: center;
		font-size: 13px;
		color: var(--ink-muted);
		line-height: 1.4;
		--icon-size: 14px;
	}

	.q-extra:empty {
		display: none;
	}

	.q-extra span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
	}

	.q-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
		--icon-size: 16px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			opacity var(--dur-fast) var(--ease-out);
	}

	.q-btn:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.q-btn:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.q-btn.primary {
		background: var(--brand-ink);
		border-color: transparent;
		color: var(--bg-sunken);
		font-weight: 600;
	}

	.q-btn.primary:hover:not(:disabled) {
		background: color-mix(in oklab, var(--brand-ink) 88%, var(--ink));
	}

	.q-btn.ghost {
		border-color: transparent;
		color: var(--brand-ink);
	}

	.q-btn.ghost:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.q-btn.wide {
		width: 100%;
		white-space: normal;
		padding-top: 8px;
		padding-bottom: 8px;
		line-height: 1.3;
	}

	.q-start {
		flex: none;
		min-width: 88px;
		padding: 0 10px;
	}

	.q-missed {
		margin-top: 8px;
	}

	.q-missed > p {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		font-size: 13px;
		font-weight: 500;
		color: var(--warn);
		--icon-size: 15px;
	}

	.q-missed .q-extra {
		margin-top: 6px;
	}

	.q-acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}

	.q-acts .q-btn {
		padding: 0 10px;
		font-size: 14px;
	}

	.q-spin {
		width: 16px;
		height: 16px;
		flex: none;
		border: 2px solid var(--line-strong);
		border-top-color: var(--ink);
		border-radius: 50%;
		animation: q-spin 1s linear infinite;
	}

	.q-btn.primary .q-spin {
		border-color: color-mix(in oklab, var(--bg-sunken) 30%, transparent);
		border-top-color: var(--bg-sunken);
	}

	@keyframes q-spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* Coda vuota. */
	.q-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 56px 32px 24px;
		text-align: center;
		color: var(--ink-muted);
		--icon-size: 28px;
	}

	.q-empty strong {
		color: var(--ink);
		font-size: 17px;
		font-weight: 600;
	}

	.q-empty p {
		margin: 0;
		max-width: 280px;
		font-size: 14px;
		line-height: 1.45;
	}

	.q-empty .q-btn {
		margin-top: 6px;
	}

	/* Aggiunta rapida in fondo. */
	.q-quick {
		flex: none;
		display: flex;
		gap: 8px;
		padding: 10px 12px calc(10px + var(--safe-bottom, 0px));
		border-top: 1px solid var(--line);
		background: var(--bg-raised);
	}

	.q-input {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		padding: 10px 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font: inherit;
		font-size: 16px;
	}

	.q-input::placeholder {
		color: var(--ink-faint);
	}

	.q-input:focus {
		outline: none;
		border-color: var(--brand-ink);
	}

	.q-send {
		flex: none;
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--brand-ink);
		--icon-size: 20px;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.q-send:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.q-send:active:not(:disabled) {
		background: var(--bg-hover);
	}

	/* Fogli della coda: stessa famiglia `.remote-*` di app.css. */
	.q-backdrop {
		z-index: 300;
	}

	.q-sheet {
		gap: 8px;
	}

	.q-sheet-head {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.q-sheet-titles {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding-left: 4px;
	}

	.q-sheet-titles h2 {
		margin: 0;
	}

	.q-sheet-titles small {
		display: block;
	}

	.q-note {
		margin: 0;
		padding: 4px 4px 8px;
		font-size: 14px;
		line-height: 1.45;
		color: var(--ink-muted);
	}

	.q-stack {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 4px 4px 4px;
	}

	.q-options {
		display: flex;
		flex-direction: column;
		max-height: 55dvh;
		overflow-y: auto;
	}

	.q-option {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 52px;
		padding: 10px 4px;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		color: var(--ink);
		font: inherit;
		text-align: left;
		--icon-size: 20px;
	}

	.q-option > :global(svg.lucide) {
		flex: none;
		color: var(--ink-muted);
	}

	.q-option:hover:not(:disabled) {
		background: var(--bg-hover);
	}

	.q-option:disabled {
		opacity: 0.42;
		cursor: default;
	}

	.q-option.danger,
	.q-option.danger > :global(svg.lucide) {
		color: var(--danger);
	}

	.q-option-text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.q-option-text strong {
		font-size: 15px;
		font-weight: 560;
	}

	.q-option-text small {
		font-size: 13px;
		font-weight: 400;
		color: var(--ink-muted);
		line-height: 1.35;
	}

	.q-check {
		display: inline-flex;
		flex: none;
		color: var(--brand-ink);
		--icon-size: 18px;
	}

	.q-radio {
		width: 20px;
		height: 20px;
		flex: none;
		border: 2px solid var(--line-strong);
		border-radius: 50%;
	}

	.q-option[aria-checked='true'] > .q-radio {
		border: 6px solid var(--brand-ink);
	}

	.q-sub {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 2px 4px 10px 36px;
	}

	.q-field {
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-md);
		background: var(--bg-sunken);
		color: var(--ink);
		font: inherit;
	}

	.q-time {
		width: 128px;
	}

	.q-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: 14px;
		font-weight: 500;
	}

	.q-chip[aria-pressed='true'] {
		border-color: var(--brand-ink);
		color: var(--brand-ink);
	}

	.q-err {
		margin: 0;
		padding: 0 4px 6px;
		font-size: 13px;
		color: var(--warn);
	}

	.q-sheet-actions {
		display: flex;
		gap: 8px;
		padding-top: 4px;
	}

	.q-sheet-actions .q-btn {
		flex: 1;
	}

	.q-btn:focus-visible,
	.q-icon-btn:focus-visible,
	.q-open:focus-visible,
	.q-grip:focus-visible,
	.q-under:focus-visible,
	.q-option:focus-visible,
	.q-chip:focus-visible,
	.q-send:focus-visible {
		box-shadow: var(--focus-wash);
	}

	@media (prefers-reduced-motion: reduce) {
		.q-item,
		.q-row {
			transition-duration: 1ms;
		}

		.q-spin {
			animation-duration: 2s;
		}
	}
</style>
