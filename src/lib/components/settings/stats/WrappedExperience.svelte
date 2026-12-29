<script lang="ts">
	/**
	 * Studio Wrapped — sequenza di titoli di testa sui dati annuali locali.
	 *
	 * Si apre solo su richiesta da Impostazioni > Statistiche e vive in un
	 * `<dialog>` modale proprio, sopra quello delle impostazioni: il pi greco
	 * resta lo stesso segno per tutta la sequenza e si ricompone cambiando
	 * scena. Nessun avanzamento automatico, nessun suono.
	 *
	 * Dati: al primo ingresso si sincronizza `stats_sync`, poi si legge
	 * `stats_wrapped`; il cambio anno legge soltanto. Un `generation` evita che
	 * una risposta vecchia sovrascriva l'anno scelto nel frattempo.
	 */
	import { onMount, tick } from 'svelte';
	import { invoke } from '#lib/backend/ipc.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { hostNoticesIn } from '#lib/ui/notices.svelte.ts';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { IconChevronLeft, IconChevronRight, IconClose, IconRefresh } from '#lib/icons.ts';
	import { createFormatters, share } from '#lib/stats/usageStats.ts';
	import type { WrappedSummary } from '#lib/stats/wrapped.ts';
	import WrappedPostcard from './WrappedPostcard.svelte';
	import Meter from '#lib/ui/Meter.svelte';

	interface Props {
		onClose: () => void;
	}

	let { onClose }: Props = $props();

	type SceneId = 'cover' | 'rhythm' | 'volume' | 'lineup' | 'finale';
	type Failure = 'missing' | 'unavailable';

	const CURRENT_YEAR = new Date().getUTCFullYear();

	let selectedYear = $state<number | null>(null);
	let data = $state<WrappedSummary | null>(null);
	let years = $state<{ first: number; current: number }>({ first: CURRENT_YEAR, current: CURRENT_YEAR });
	let failure = $state<Failure | null>(null);
	let loading = $state(true);
	let stale = $state(false);
	let sceneIndex = $state(0);
	let generation = 0;
	let dialogEl = $state<HTMLDialogElement | null>(null);
	let stageEl = $state<HTMLElement>();
	let nextButton = $state<HTMLButtonElement | null>(null);

	const reduced = $derived(motionReduced());
	const f = $derived(createFormatters(getLocale()));
	const monthShort = $derived(new Intl.DateTimeFormat(getLocale(), { month: 'short', timeZone: 'UTC' }));
	const monthLong = $derived(new Intl.DateTimeFormat(getLocale(), { month: 'long', timeZone: 'UTC' }));
	const decimal = $derived(new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }));

	const yearOptions = $derived.by(() => {
		const top = Math.max(years.current, years.first);
		const bottom = Math.min(years.current, years.first);
		const options: number[] = [];
		for (let year = top; year >= bottom; year--) options.push(year);
		return options;
	});
	const shownYear = $derived(data?.year ?? selectedYear ?? years.current);

	const scenes = $derived.by((): SceneId[] => {
		const list: SceneId[] = ['cover', 'rhythm', 'volume'];
		if ((data?.models.length ?? 0) > 0) list.push('lineup');
		list.push('finale');
		return list;
	});
	const activeIndex = $derived(Math.min(sceneIndex, scenes.length - 1));
	const scene = $derived(scenes[activeIndex] ?? 'cover');

	const busiestIndex = $derived.by(() => {
		const months = data?.months ?? [];
		let best = 0;
		for (let i = 1; i < months.length; i++) {
			if (months[i] > months[best]) best = i;
		}
		return best;
	});
	const busiestValue = $derived(data?.months[busiestIndex] ?? 0);
	const perActiveDay = $derived(data && data.activeDays > 0 ? data.requests / data.activeDays : 0);
	const topRequests = $derived(data?.models[0]?.requests ?? 0);

	function chapterLabel(id: SceneId): string {
		switch (id) {
			case 'cover':
				return m.wrapped_chapter_cover();
			case 'rhythm':
				return m.wrapped_chapter_rhythm();
			case 'volume':
				return m.wrapped_chapter_volume();
			case 'lineup':
				return m.wrapped_chapter_lineup();
			case 'finale':
				return m.wrapped_chapter_finale();
		}
	}
	const sceneTitle = $derived(chapterLabel(scene));

	function monthDate(index: number): number {
		return Date.UTC(shownYear, index, 1);
	}

	function monthHeight(value: number): string {
		return `${(value / busiestValue) * 100}%`;
	}

	function yearOptionLabel(year: number): string {
		return year === years.current ? `${year} · ${m.wrapped_year_in_progress()}` : String(year);
	}

	async function load(sync: boolean) {
		const token = ++generation;
		loading = true;
		failure = null;
		if (sync) {
			try {
				await invoke('stats_sync', {});
				if (token === generation) stale = false;
			} catch {
				// Una sincronizzazione fallita non impedisce di leggere lo storico salvato.
				if (token === generation) stale = true;
			}
			if (token !== generation) return;
		}

		try {
			const recap = await invoke<WrappedSummary>('stats_wrapped', { year: selectedYear });
			if (token !== generation) return;
			data = recap;
			selectedYear = recap.year;
			years = {
				current: recap.currentYear,
				first: recap.firstYear
			};
		} catch (error) {
			if (token !== generation) return;
			data = null;
			failure = String(error).startsWith('missing:') ? 'missing' : 'unavailable';
		} finally {
			if (token === generation) loading = false;
		}
	}

	onMount(() => {
		void load(true);
		return () => {
			generation += 1;
		};
	});

	function retry() {
		if (loading) return;
		void load(true);
	}

	function changeYear(raw: string) {
		const value = Number(raw);
		if (!Number.isInteger(value) || value === shownYear) return;
		selectedYear = value;
		data = null;
		sceneIndex = 0;
		void load(false);
	}

	function goTo(index: number) {
		const next = Math.max(0, Math.min(index, scenes.length - 1));
		if (next === activeIndex) return;
		sceneIndex = next;
		if (stageEl) stageEl.scrollTop = 0;
	}

	async function begin() {
		goTo(1);
		await tick();
		nextButton?.focus();
	}

	async function restart() {
		goTo(0);
		await tick();
		dialogEl?.querySelector<HTMLElement>('.wrapped-primary')?.focus();
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		const target = event.target instanceof Element ? event.target : null;
		if (!dialogEl?.contains(target)) return;
		// Il select dell'anno usa le frecce per sé; il resto della superficie no.
		if (target?.closest('select, input, textarea, [contenteditable="true"]')) return;
		if (!data || failure || data.requests === 0) return;
		event.preventDefault();
		const fromScene = target?.closest('.scene') !== null;
		goTo(event.key === 'ArrowLeft' ? activeIndex - 1 : activeIndex + 1);
		if (fromScene) void tick().then(() => {
			if (!dialogEl?.contains(document.activeElement)) nextButton?.focus();
		});
	}

	function wrappedDialog(node: HTMLDialogElement) {
		// Come Dialog.svelte: la trappola registra il fuoco precedente prima che
		// showModal() sposti il focus dentro il dialogo annidato.
		const focus = trapFocus(node, {
			onEscape: onClose,
			restoreFocus: true,
			initialFocus: '.wrapped-primary'
		});
		node.showModal();
		const releaseNotices = hostNoticesIn(node);
		return {
			update: focus.update,
			destroy() {
				releaseNotices();
				node.close();
				focus.destroy();
			}
		};
	}
</script>

<svelte:window onkeydown={onKeydown} />

<dialog
	class="wrapped-dialog"
	bind:this={dialogEl}
	use:wrappedDialog
	oncancel={(event) => {
		event.preventDefault();
		onClose();
	}}
	aria-label={m.wrapped_title()}
>
	<div class="shell" class:reduced>
		<header class="chrome">
			<span class="brand">{m.wrapped_title()}</span>
			<div class="tools">
				<label class="year-field">
					<span class="sr-only">{m.wrapped_year_aria()}</span>
					<select
						class="year-select"
						value={String(shownYear)}
						disabled={yearOptions.length < 2}
						onchange={(event) => changeYear(event.currentTarget.value)}
					>
						{#each yearOptions as year (year)}
							<option value={String(year)}>{yearOptionLabel(year)}</option>
						{/each}
					</select>
				</label>
				<button type="button" class="icon-button" onclick={onClose} aria-label={m.common_close()}>
					<IconClose size={18} />
				</button>
			</div>
		</header>

		<p class="scope">{m.wrapped_scope_note()}</p>

		{#if stale && !failure}
			<div class="stale" role="status">
				<span>{m.wrapped_stale()}</span>
				<button type="button" class="stale-retry" disabled={loading} onclick={retry}>
					{m.wrapped_retry()}
				</button>
			</div>
		{/if}

		{#if failure}
			<div class="state" role="alert">
				<p class="kicker">{shownYear}</p>
				<h2 class="state-title">
					{failure === 'missing' ? m.wrapped_missing_title() : m.wrapped_unavailable_title()}
				</h2>
				<p class="state-copy">
					{failure === 'missing' ? m.wrapped_missing_desc() : m.wrapped_unavailable_desc()}
				</p>
				<button type="button" class="wrapped-primary action-primary" disabled={loading} onclick={retry}>
					<IconRefresh size={15} />
					{m.wrapped_retry()}
				</button>
			</div>
		{:else if !data}
			<div class="state" role="status" aria-live="polite">
				<p class="kicker">{shownYear}</p>
				<p class="state-copy loading-copy">{m.wrapped_loading()}</p>
			</div>
		{:else if data.requests === 0}
			<div class="state" role="status">
				<p class="kicker">{shownYear}</p>
				<h2 class="state-title">{m.wrapped_empty_title({ year: data.year })}</h2>
				<p class="state-copy">{m.wrapped_empty_desc()}</p>
			</div>
		{:else}
			<main class="stage" bind:this={stageEl} aria-busy={loading}>
				<div class="art">
					<svg
						class="mark"
						class:scene-cover={scene === 'cover'}
						class:scene-rhythm={scene === 'rhythm'}
						class:scene-volume={scene === 'volume'}
						class:scene-lineup={scene === 'lineup'}
						class:scene-finale={scene === 'finale'}
						viewBox="-12 -16 120 112"
						aria-hidden="true"
						focusable="false"
					>
						<g class="piece piece-a"><rect width="96" height="16" rx="1" /></g>
						<g class="piece piece-b"><rect x="24" y="8" width="16" height="32" rx="1" /></g>
						<g class="piece piece-c"><rect x="56" y="8" width="16" height="72" rx="1" /></g>
						<g class="piece piece-d"><rect x="24" y="40" width="16" height="16" rx="1" /></g>
					</svg>
				</div>

				{#key scene}
					<section class="scene" aria-labelledby="wrapped-scene-title">
						{#if scene === 'cover'}
							<p class="kicker">{m.wrapped_chapter_cover()}</p>
							<h1 id="wrapped-scene-title" class="display cover-year">
								<span class="sr-only">{m.wrapped_title()} </span>{shownYear}
							</h1>
							<p class="lede">{m.wrapped_cover_subtitle()}</p>
							<button type="button" class="wrapped-primary action-primary begin" onclick={begin}>
								{m.wrapped_begin()}
								<IconChevronRight size={15} />
							</button>
						{:else if scene === 'rhythm'}
							<h2 id="wrapped-scene-title" class="display">{m.wrapped_rhythm_title()}</h2>
							<p class="lede">{m.wrapped_rhythm_desc()}</p>

							<div class="figures">
								<div class="figure">
									<span class="figure-value">{f.count(data.activeDays)}</span>
									<span class="figure-label">{m.wrapped_active_days()}</span>
								</div>
								<div class="figure">
									<span class="figure-value">{m.wrapped_streak_days({ count: data.longestStreak })}</span>
									<span class="figure-label">{m.wrapped_longest_streak()}</span>
								</div>
							</div>

							<ol class="months" role="list" aria-label={m.wrapped_months_aria()}>
								{#each data.months as value, index (index)}
									<li class="month" class:peak={index === busiestIndex}>
										<span class="sr-only">
											{monthLong.format(monthDate(index))} · {m.wrapped_requests_count({ count: value })}
										</span>
										<span class="month-track" aria-hidden="true">
											<span class="month-bar" class:empty={value === 0} style:--h={monthHeight(value)}>{'%%%%%%%%\n'.repeat(16)}</span>
										</span>
										<span class="month-label" aria-hidden="true">
											{monthShort.format(monthDate(index))}
										</span>
									</li>
								{/each}
							</ol>
							<p class="note-line">
								<span>{m.wrapped_busiest_month({ month: monthLong.format(monthDate(busiestIndex)) })}</span>
								<strong class="note-value">{f.count(busiestValue)}</strong>
							</p>
						{:else if scene === 'volume'}
							<h2 id="wrapped-scene-title" class="display">{m.wrapped_volume_title()}</h2>
							<p class="lede">{m.wrapped_volume_desc()}</p>

							<div class="mega-grid">
								<div class="mega">
									<span class="mega-value">{f.count(data.requests)}</span>
									<span class="mega-label">{m.wrapped_requests()}</span>
								</div>
								<div class="mega">
									<span class="mega-value">{f.tokens(data.tokens)}</span>
									<span class="mega-label">{m.wrapped_tokens()}</span>
								</div>
							</div>
							<p class="note-line">
								<span>{m.wrapped_requests_per_active_day()}</span>
								<strong class="note-value">{decimal.format(perActiveDay)}</strong>
							</p>
						{:else if scene === 'lineup'}
							<h2 id="wrapped-scene-title" class="display">{m.wrapped_lineup_title()}</h2>
							<p class="lede">{m.wrapped_lineup_desc()}</p>

							<ol class="lineup" role="list">
								{#each data.models as model, index (model.model + '\u0000' + model.provider)}
									<li class="model">
										<span class="rank" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
										<span class="model-main">
											<span class="model-name">{model.model}</span>
											<span class="model-provider">{model.provider}</span>
										</span>
										<span class="model-figures">
											<span>{m.wrapped_requests_count({ count: model.requests })}</span>
											<span>{m.wrapped_model_share({ percent: f.percent(share(model.requests, data.requests)) })}</span>
										</span>
										<span class="model-meter">
											<Meter value={topRequests > 0 ? model.requests / topRequests : 0} tone="brand" stretch />
										</span>
									</li>
								{/each}
							</ol>
						{:else}
							<h2 id="wrapped-scene-title" class="display">{m.wrapped_finale_title()}</h2>
							<p class="lede">{m.wrapped_finale_desc()}</p>
							<div class="postcard">
								<WrappedPostcard recap={data} />
							</div>
							<button type="button" class="text-action" onclick={restart}>
								<IconRefresh size={15} />
								{m.wrapped_restart()}
							</button>
						{/if}
					</section>
				{/key}
			</main>

			<footer class="controls">
				<div class="chapters">
					<span class="counter" aria-hidden="true">
						{String(activeIndex + 1).padStart(2, '0')}
						<span class="counter-total">/ {String(scenes.length).padStart(2, '0')}</span>
					</span>
					<nav class="dots" aria-label={m.wrapped_chapter_nav()}>
						{#each scenes as id, index (id)}
							<button
								type="button"
								class="chapter-dot"
								class:active={index === activeIndex}
								aria-label={chapterLabel(id)}
								aria-current={index === activeIndex ? 'step' : undefined}
								onclick={() => goTo(index)}
							>
								<span class="chapter-line" aria-hidden="true"></span>
							</button>
						{/each}
					</nav>
					<span class="key-hint">{m.wrapped_keyboard_hint()}</span>
				</div>
				<div class="steps">
					<button
						type="button"
						class="nav-button"
						aria-disabled={activeIndex === 0}
						onclick={() => goTo(activeIndex - 1)}
					>
						<IconChevronLeft size={15} />
						{m.wrapped_prev()}
					</button>
					<button
						type="button"
						class="nav-button"
						bind:this={nextButton}
						aria-disabled={activeIndex >= scenes.length - 1}
						onclick={() => goTo(activeIndex + 1)}
					>
						{m.wrapped_next()}
						<IconChevronRight size={15} />
					</button>
				</div>
			</footer>
		{/if}

		<p class="sr-only" aria-live="polite" aria-atomic="true">{sceneTitle}</p>
	</div>
</dialog>

<style>
	.wrapped-dialog {
		position: fixed;
		inset: 0;
		z-index: var(--z-dialog);
		width: 100vw;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--ink);
	}

	.wrapped-dialog::backdrop {
		background: var(--backdrop);
	}

	.shell {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--bg-sunken);
		color: var(--ink);
	}

	.chrome {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		padding: clamp(16px, 2.4vw, 30px) clamp(18px, 4vw, 48px) 0;
	}

	.brand {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-muted);
	}

	.tools {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.year-field {
		display: inline-flex;
	}

	.year-select {
		height: 32px;
		padding: 0 8px;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink);
		background: var(--bg-overlay);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.year-select:disabled {
		cursor: default;
		opacity: 0.7;
	}

	.icon-button {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		padding: 0;
		color: var(--ink-muted);
		background: transparent;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		cursor: pointer;
	}

	.icon-button:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	.scope {
		margin: var(--space-2) 0 0;
		padding: 0 clamp(18px, 4vw, 48px);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.stale {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin: var(--space-3) clamp(18px, 4vw, 48px) 0;
		padding: var(--space-2) var(--space-3);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink-muted);
		background: color-mix(in oklab, var(--warn) 9%, transparent);
		border: 1px solid color-mix(in oklab, var(--warn) 35%, transparent);
		border-radius: var(--radius-md);
	}

	.stale-retry {
		flex: none;
		padding: 0;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink);
		background: none;
		border: none;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}

	.stale-retry:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.stage {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: minmax(200px, 0.9fr) minmax(0, 1.1fr);
		align-items: center;
		gap: clamp(24px, 5vw, 80px);
		padding: clamp(8px, 2vh, 28px) clamp(18px, 4vw, 48px);
		overflow: auto;
	}

	.art {
		display: grid;
		place-items: center;
		min-width: 0;
		align-self: stretch;
		position: relative;
		background: var(--bg-base);
		border-block: 1px solid var(--line);
		padding: 24px;
	}

	.art::before,
	.art::after {
		content: '';
		position: absolute;
		width: 24px;
		height: 24px;
		pointer-events: none;
	}

	.art::before {
		inset: 12px auto auto 12px;
		border-block-start: 1px solid var(--line-strong);
		border-inline-start: 1px solid var(--line-strong);
	}

	.art::after {
		inset: auto 12px 12px auto;
		border-block-end: 1px solid var(--line-strong);
		border-inline-end: 1px solid var(--line-strong);
	}

	.mark {
		display: block;
		width: min(100%, 50vh, 30vw, 430px);
		height: auto;
		overflow: visible;
		animation: mark-in 720ms var(--ease-out-expo) both;
	}

	.piece {
		transform-box: fill-box;
		transform-origin: center;
		transition: transform 780ms var(--ease-out-expo), fill 280ms linear;
	}

	.mark.scene-cover {
		--pc-a: var(--brand);
		--pc-b: var(--ink);
		--pc-c: var(--ink);
		--pc-d: color-mix(in oklab, var(--ink) 45%, var(--bg-base));
	}

	.mark.scene-rhythm {
		--pc-a: var(--brand);
		--pc-b: var(--ink);
		--pc-c: var(--brand-ink);
		--pc-d: var(--ink-muted);
	}

	.mark.scene-volume {
		--pc-a: var(--ink);
		--pc-b: var(--brand);
		--pc-c: var(--ink-muted);
		--pc-d: var(--ink-faint);
	}

	.mark.scene-lineup {
		--pc-a: var(--ink-muted);
		--pc-b: var(--brand);
		--pc-c: var(--brand-ink);
		--pc-d: var(--ink);
	}

	.mark.scene-finale {
		--pc-a: var(--brand);
		--pc-b: var(--brand-ink);
		--pc-c: var(--ink);
		--pc-d: var(--ink-muted);
	}

	.piece-a {
		fill: var(--pc-a);
	}
	.piece-b {
		fill: var(--pc-b);
	}
	.piece-c {
		fill: var(--pc-c);
	}
	.piece-d {
		fill: var(--pc-d);
	}

	/* Le stesse quattro forme diventano istogramma, impulsi e titoli. */
	.scene-rhythm .piece-a { transform: translate(-32px, 37px) scaleY(0.62) rotate(90deg); }
	.scene-rhythm .piece-b { transform: translate(5px, 36px) scaleY(0.94); }
	.scene-rhythm .piece-c { transform: translate(-5px, -2px) scaleY(0.92); }
	.scene-rhythm .piece-d { transform: translate(48px, -18px) scaleY(5.62); }

	.scene-volume .piece-a { transform: translateY(3px); }
	.scene-volume .piece-b { transform: translate(13px, 9px) scaleX(2.8) rotate(90deg); }
	.scene-volume .piece-c { transform: translate(-22px, 11px) rotate(90deg); }
	.scene-volume .piece-d { transform: translate(-11px, 29px) scaleX(2.62); }

	.scene-lineup .piece-a { transform: translateY(9px); }
	.scene-lineup .piece-b { transform: translate(4px, 17px) scaleX(2.25) rotate(90deg); }
	.scene-lineup .piece-c { transform: translate(-35px, 21px) scaleX(0.8) rotate(90deg); }
	.scene-lineup .piece-d { transform: translate(-24px, 43px); }

	.scene-finale .piece-d { transform: translateY(8px); }

	.scene {
		min-width: 0;
		max-width: 42rem;
		animation: scene-in 540ms var(--ease-out) both;
	}

	.kicker {
		margin: 0 0 var(--space-3);
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.display {
		margin: 0;
		font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
		font-size: clamp(2.4rem, 4.6vw, 4.4rem);
		font-weight: 400;
		line-height: 0.96;
		letter-spacing: -0.02em;
		text-wrap: balance;
		color: var(--ink);
	}

	.cover-year {
		font-size: clamp(5rem, 16vw, 12rem);
		line-height: 0.82;
		font-variant-numeric: lining-nums tabular-nums;
	}

	.lede {
		max-width: 34rem;
		margin: var(--space-3) 0 0;
		font-family: var(--font-ui);
		font-size: var(--text-md);
		line-height: 1.55;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.action-primary {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		height: 40px;
		margin-top: clamp(18px, 3vh, 32px);
		padding: 0 18px;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--on-brand);
		background: var(--brand);
		border: 1px solid var(--brand);
		border-radius: var(--radius-full);
		cursor: pointer;
	}

	.action-primary:hover:not(:disabled) {
		filter: brightness(1.06);
	}

	.action-primary:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.figures {
		display: flex;
		flex-wrap: wrap;
		gap: clamp(20px, 4vw, 56px);
		margin-top: clamp(20px, 4vh, 40px);
	}

	.figure {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.figure-value {
		font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
		font-size: clamp(2rem, 4vw, 3.4rem);
		line-height: 1;
		font-variant-numeric: lining-nums tabular-nums;
	}

	.figure-label {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--ink-muted);
	}

	.months {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		gap: 4px;
		height: clamp(90px, 16vh, 150px);
		margin: clamp(20px, 4vh, 34px) 0 0;
		padding: 0;
		list-style: none;
	}

	.month {
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		gap: 6px;
		min-width: 0;
	}

	.month-track {
		display: flex;
		align-items: flex-end;
		min-height: 0;
		border-bottom: 1px solid var(--line-strong);
	}

	/* Colonne a caratteri, oppure piene con la scelta «barre» (GRA-012). */
	.month-bar {
		--bar: color-mix(in oklab, var(--brand) 72%, var(--ink));
		display: block;
		width: 100%;
		height: var(--h);
		min-height: 9px;
		overflow: hidden;
		white-space: pre;
		font-family: var(--font-mono);
		font-size: 9px;
		font-weight: 700;
		line-height: 9px;
		text-align: center;
		color: var(--bar);
		user-select: none;
	}

	.month-bar.empty {
		display: none;
	}

	.month.peak .month-bar {
		--bar: var(--brand-ink);
	}

	:global(:root[data-meters='bars']) .month-bar {
		min-height: 0;
		background: var(--bar);
		border-radius: 1px;
		font-size: 0;
	}

	.month-label {
		min-width: 0;
		overflow: hidden;
		font-family: var(--font-ui);
		font-size: var(--text-caption);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		text-align: center;
		color: var(--ink-faint);
	}

	.note-line {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-4);
		margin: var(--space-4) 0 0;
		padding-top: var(--space-3);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink-muted);
		border-top: 1px solid var(--line);
	}

	.note-value {
		font-family: var(--font-ui);
		font-size: var(--text-lg);
		font-weight: 550;
		font-variant-numeric: tabular-nums;
		color: var(--ink);
	}

	.mega-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: clamp(18px, 4vw, 48px);
		margin-top: clamp(20px, 4vh, 40px);
		padding-top: clamp(16px, 3vh, 28px);
		border-top: 1px solid var(--line);
	}

	.mega {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.mega-value {
		font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
		font-size: clamp(2.6rem, 6vw, 5rem);
		line-height: 0.9;
		letter-spacing: -0.02em;
		font-variant-numeric: lining-nums tabular-nums;
		overflow-wrap: anywhere;
	}

	.mega-label {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--ink-muted);
	}

	.lineup {
		display: grid;
		gap: 0;
		margin: clamp(20px, 4vh, 36px) 0 0;
		padding: 0;
		list-style: none;
	}

	.model {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 6px var(--space-4);
		padding: clamp(10px, 2vh, 16px) 0;
		border-top: 1px solid var(--line);
	}

	.model:last-child {
		border-bottom: 1px solid var(--line);
	}

	.rank {
		font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
		font-size: var(--text-lg);
		color: var(--ink-faint);
		font-variant-numeric: tabular-nums;
	}

	.model-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.model-name {
		font-family: var(--font-ui);
		font-size: var(--text-md);
		font-weight: 550;
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	.model-provider {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.model-figures {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink-muted);
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.model-meter {
		display: flex;
		grid-column: 1 / -1;
	}

	.postcard {
		max-width: 22rem;
		margin-top: clamp(18px, 3vh, 30px);
	}

	.text-action {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-4);
		padding: 0;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink-muted);
		background: none;
		border: none;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}

	.text-action:hover {
		color: var(--ink);
	}

	.controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-3) clamp(18px, 4vw, 48px) clamp(16px, 2.4vw, 30px);
		border-top: 1px solid var(--line);
	}

	.chapters,
	.steps {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.counter {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		color: var(--ink);
	}

	.counter-total {
		color: var(--ink-faint);
	}

	.dots {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.key-hint {
		font-family: var(--font-ui);
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.chapter-dot {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		background: none;
		border: none;
		cursor: pointer;
	}

	.chapter-line {
		display: block;
		width: 24px;
		height: 2px;
		background: var(--line-strong);
		transform: scaleX(0.58);
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chapter-dot:hover .chapter-line {
		background: var(--ink-muted);
	}

	.chapter-dot.active .chapter-line {
		transform: none;
		background: var(--brand);
	}

	.nav-button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 14px;
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		color: var(--ink);
		background: transparent;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-full);
		cursor: pointer;
	}

	.nav-button:hover:not([aria-disabled='true']) {
		background: var(--bg-hover);
	}

	.nav-button[aria-disabled='true'] {
		opacity: 0.35;
		cursor: default;
	}

	.state {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: var(--space-3);
		width: 100%;
		max-width: 42rem;
		margin: 0 auto;
		padding: clamp(24px, 6vh, 64px) clamp(18px, 4vw, 48px);
	}

	.state-title {
		margin: 0;
		font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
		font-size: clamp(2rem, 4vw, 3.2rem);
		font-weight: 400;
		line-height: 1;
		letter-spacing: -0.02em;
		text-wrap: balance;
	}

	.state-copy {
		margin: 0;
		font-family: var(--font-ui);
		font-size: var(--text-md);
		line-height: 1.55;
		color: var(--ink-muted);
		text-wrap: pretty;
	}

	.loading-copy {
		color: var(--ink-faint);
	}

	button:focus-visible,
	select:focus-visible {
		box-shadow: var(--focus-wash);
	}

	@keyframes scene-in {
		from {
			opacity: 0;
			transform: translateY(14px);
		}
	}

	@keyframes mark-in {
		from {
			opacity: 0;
			transform: scale(0.94);
		}
	}

	@media (max-width: 1100px) {
		.key-hint {
			display: none;
		}
	}

	@media (max-width: 860px) {
		.stage {
			grid-template-columns: minmax(0, 1fr);
			align-content: center;
			align-content: safe center;
			gap: clamp(12px, 2vh, 24px);
		}

		.art {
			order: 2;
		}

		.mark {
			width: clamp(104px, 24vh, 190px);
		}

		.scene {
			order: 1;
			max-width: 100%;
		}

		.controls {
			flex-wrap: wrap;
		}
	}

	@media (max-height: 680px) {
		.chrome {
			padding-top: 10px;
		}

		.scope {
			margin-top: 2px;
		}

		.stage {
			padding-block: 4px;
		}

		.mark {
			width: clamp(96px, 24vh, 220px);
		}

		.cover-year {
			font-size: clamp(3.6rem, 13vh, 7rem);
		}

		.display {
			font-size: clamp(1.9rem, 4vh, 2.8rem);
		}

		.lede {
			font-size: var(--text-sm);
		}

		.months {
			height: clamp(64px, 13vh, 110px);
		}

		.figures,
		.mega-grid,
		.lineup,
		.months {
			margin-top: var(--space-4);
		}

		.controls {
			padding-bottom: 10px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.mark,
		.scene,
		.piece,
		.chapter-line {
			animation: none !important;
			transition: none !important;
		}
	}

	:global(:root[data-animations='false']) .mark,
	:global(:root[data-animations='false']) .scene,
	:global(:root[data-animations='false']) .piece,
	:global(:root[data-animations='false']) .chapter-line {
		animation: none !important;
		transition: none !important;
	}

	.reduced .mark,
	.reduced .scene,
	.reduced .piece,
	.reduced .chapter-line {
		animation: none !important;
		transition: none !important;
	}
</style>
