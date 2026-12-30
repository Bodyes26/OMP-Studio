<!--
  Il mazzo degli avvisi: uno davanti, gli altri che spuntano dietro, un solo
  retino nel colore di quello davanti (stesso linguaggio di AgentControlFrame).

  Il retino e' anche il conto alla rovescia: si ritira dai lati verso la pillola
  e quando e' finito l'avviso si chiude. Chi sta dietro non consuma il suo tempo.
  Col puntatore o il fuoco sopra il mazzo si apre e il tempo si ferma.

  Montato una volta sola nella pagina. E' un popover perche' deve stare sopra
  gli altri pannelli, e si sposta dentro il dialogo modale aperto: fuori di li'
  `showModal()` lo renderebbe coperto e inerte.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { TransitionConfig } from 'svelte/transition';
	import { m } from '#lib/paraglide/messages.js';
	import { motionReduced } from '#lib/agent/motionState.svelte.ts';
	import { revealEase } from '#lib/agent/motion.ts';
	import { IconClose } from '#lib/icons.ts';
	import { noticePlace } from './noticeAnchor.svelte.ts';
	import { frontSpan, noticeDeck, noticeModalHost, orderNotices, type NoticeTone } from './notices.svelte.ts';

	const TONE: Record<NoticeTone, string> = {
		info: 'var(--brand-ink)',
		warn: 'var(--warn)',
		error: 'var(--danger)'
	};
	/** Quanto spunta ogni avviso dietro, e quanti se ne vedono. */
	const PEEK = 8;
	const PEEKING = 2;
	const GAP = 7;
	const ENTER_MS = 420;

	const place = $derived(noticePlace());
	const ordered = $derived(orderNotices(noticeDeck.entries));
	const front = $derived(ordered[0]);
	const frontId = $derived(front?.id ?? null);
	const frontDuration = $derived(front?.duration ?? 0);
	const any = $derived(ordered.length > 0);

	let homeEl = $state<HTMLElement | null>(null);
	let deckEl = $state<HTMLElement | null>(null);
	let hitEl = $state<HTMLElement | null>(null);
	let dotsEl = $state<HTMLElement | null>(null);

	let hovered = $state(false);
	let focused = $state(false);
	const open = $derived(any && (hovered || focused));

	// Un avviso tolto sotto il puntatore o con il fuoco dentro non sempre lo
	// annuncia: senza rileggere, il mazzo resterebbe aperto e il tempo fermo.
	$effect(() => {
		void noticeDeck.entries;
		if (!any) hovered = false;
		focused = hitEl?.contains(document.activeElement) ?? false;
	});

	// ---- Misure -----------------------------------------------------------

	let sizes = $state.raw<Readonly<Record<number, { width: number; height: number }>>>({});

	function measured(node: HTMLElement, id: number) {
		const read = () => {
			const width = node.offsetWidth + 2;
			const height = node.offsetHeight + 2;
			const known = untrack(() => sizes[id]);
			if (known?.width !== width || known.height !== height) {
				sizes = { ...untrack(() => sizes), [id]: { width, height } };
			}
		};
		read();
		const observer = new ResizeObserver(read);
		observer.observe(node);
		return {
			destroy() {
				observer.disconnect();
				const { [id]: _gone, ...rest } = sizes;
				sizes = rest;
			}
		};
	}

	interface Slot {
		index: number;
		behind: boolean;
		style: string;
	}

	const layout = $derived.by(() => {
		const slots = new Map<number, Slot>();
		const head = front ? sizes[front.id] : undefined;
		let stacked = 0;
		let widest = 0;
		ordered.forEach((entry, index) => {
			const own = sizes[entry.id];
			const behind = index > 0 && !open;
			const box = behind ? head : own;
			const lift = open ? stacked : index * PEEK;
			const scale = open ? 1 : 1 - index * 0.06;
			const opacity = open ? 1 : index > PEEKING ? 0 : 1 - index * 0.18;
			slots.set(entry.id, {
				index,
				behind,
				style: `z-index:${100 - index};opacity:${opacity};transform:translate(-50%, ${-lift}px) scale(${scale});`
					+ (box ? `width:${box.width}px;height:${box.height}px;` : '')
			});
			if (own) {
				stacked += own.height + GAP;
				widest = Math.max(widest, own.width);
			}
		});
		const height = open
			? Math.max(0, stacked - GAP)
			: (head?.height ?? 0) + Math.min(Math.max(0, ordered.length - 1), PEEKING) * PEEK;
		return { slots, height, width: open ? widest : head?.width ?? 0 };
	});

	// Gli avvisi che restano non coprono l'ultima riga della chat.
	const standing = $derived(ordered.find((entry) => !entry.duration));
	const room = $derived(standing && place ? (sizes[standing.id]?.height ?? 0) + 20 : 0);
	$effect(() => {
		noticeDeck.room = room;
	});

	// ---- Dove vive --------------------------------------------------------

	$effect(() => {
		const host = noticeModalHost() ?? homeEl;
		if (!deckEl || !host) return;
		if (deckEl.parentElement !== host) host.append(deckEl);
		if (!any) return;
		// Il top layer ordina per apertura: riaprirlo lo riporta in cima.
		if (deckEl.matches(':popover-open')) deckEl.hidePopover();
		deckEl.showPopover();
	});
	$effect(() => {
		const node = deckEl;
		return () => node?.remove();
	});

	// ---- Tempo ------------------------------------------------------------

	const left = new Map<number, number>();
	let drain: Animation | null = null;

	$effect(() => {
		const id = frontId;
		const duration = frontDuration;
		const dots = dotsEl;
		if (id === null || !dots) return;
		return untrack(() => {
			const reduced = motionReduced();
			let from = 50;
			let spent: (() => void) | undefined;
			if (duration) {
				const crowded = ordered.some((entry) => entry.id !== id && entry.duration);
				const span = frontSpan(duration, left.get(id), crowded);
				from = (span / duration) * 50;
				const running = dots.animate(
					[{ '--notice-spread': `${from}%` }, { '--notice-spread': '0%' }],
					{ duration: span, fill: 'forwards', easing: reduced ? 'steps(6)' : 'linear' }
				);
				running.onfinish = () => noticeDeck.close(id);
				if (open) running.pause();
				drain = running;
				spent = () => {
					running.onfinish = null;
					const rest = span - Number(running.currentTime ?? 0);
					if (noticeDeck.entries.some((entry) => entry.id === id)) left.set(id, rest);
					else left.delete(id);
					running.cancel();
					if (drain === running) drain = null;
				};
			}
			// Dopo il conto, cosi' l'ingresso lo copre finche' il retino si apre.
			if (!reduced) {
				dots.animate(
					[{ '--notice-spread': '8%' }, { '--notice-spread': `${from}%` }],
					{ duration: ENTER_MS, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' }
				);
			}
			return spent;
		});
	});

	$effect(() => {
		if (open) drain?.pause();
		else if (drain?.playState === 'paused') drain.play();
	});

	// ---- Uscita -----------------------------------------------------------

	function leave(node: HTMLElement): TransitionConfig {
		if (motionReduced()) return { duration: 0 };
		const opacity = Number(node.style.opacity || 1);
		return {
			duration: 220,
			easing: revealEase,
			css: (t, u) => `opacity:${t * opacity};filter:blur(${u * 4}px);translate:0 ${u * 14}px;scale:${1 - u * 0.05};`
		};
	}
</script>

<div bind:this={homeEl} class="notice-home">
	<div
		bind:this={deckEl}
		class="notice-deck"
		class:on-composer={place !== null}
		popover="manual"
		data-passive
		style:left={place && `${place.left}px`}
		style:width={place && `${place.width}px`}
		style:bottom={place && `${place.bottom}px`}
	>
		<div
			class="glow"
			style:height="{layout.height + 24}px"
			style:--notice-rise={any ? '100%' : '0%'}
			style:--notice-tone={front ? TONE[front.tone] : undefined}
			aria-hidden="true"
		>
			<span bind:this={dotsEl} class="dots"></span>
		</div>
		<div
			bind:this={hitEl}
			class="hit"
			role="group"
			style:width="{layout.width}px"
			style:height="{any ? layout.height + 9 : 0}px"
			onpointerenter={() => (hovered = true)}
			onpointerleave={() => (hovered = false)}
			onfocusin={() => (focused = true)}
			onfocusout={(event) => (focused = event.relatedTarget instanceof Node && (hitEl?.contains(event.relatedTarget) ?? false))}
		>
			<!-- Nell'ordine d'arrivo, non in quello del mazzo: spostare un nodo ne
			     azzererebbe le transizioni. La posizione la danno gli stili. -->
			{#each noticeDeck.entries as entry (entry.id)}
				{@const slot = layout.slots.get(entry.id)}
				<div
					class="card"
					class:behind={slot?.behind}
					style={slot?.style}
					style:--tone={TONE[entry.tone]}
					role={entry.tone === 'error' ? 'alert' : 'status'}
					out:leave
					onoutrostart={(event) => (event.currentTarget.inert = true)}
				>
					<div class="content" class:bare={!entry.actions?.length && entry.closable === false} inert={slot?.behind} use:measured={entry.id}>
						<div class="copy">
							<span class="lead">{entry.text}</span>
							{#if entry.detail}<span class="detail">· {entry.detail}</span>{/if}
							{#if entry.note}<div class="detail">{entry.note}</div>{/if}
							{#if entry.preview}<div class="preview">{entry.preview}</div>{/if}
						</div>
						{#if slot?.index === 0 && !open && ordered.length > 1}
							<span class="more">+{ordered.length - 1}</span>
						{/if}
						{#if entry.actions?.length || entry.closable !== false}
							<div class="actions">
								{#each entry.actions ?? [] as action (action.label)}
									<button
										type="button"
										class:primary={action.primary}
										disabled={action.disabled}
										title={action.title}
										onclick={() => {
											action.run();
											if (action.closes) noticeDeck.close(entry.id);
										}}
									>
										{action.label}
									</button>
								{/each}
								{#if entry.closable !== false}
									<button type="button" class="close" aria-label={m.common_close()} onclick={() => noticeDeck.close(entry.id)}>
										<IconClose aria-hidden="true" />
									</button>
								{/if}
							</div>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	</div>
</div>

<style>
	.notice-home { display: contents; }

	.notice-deck {
		--settle: 300ms var(--ease-reveal);
		position: fixed;
		inset: auto auto 26px max(var(--space-3), calc(50% - 340px));
		width: min(100% - 2 * var(--space-3), 680px);
		height: 0;
		margin: 0;
		padding: 0;
		border: 0;
		overflow: visible;
		background: transparent;
		color: var(--ink);
		font: 400 var(--text-label)/1.4 var(--font-ui);
		pointer-events: none;
		container-type: inline-size;
		/* Fuori dal top layer non dovrebbe mai trovarsi; se succede, sta sopra. */
		z-index: var(--z-toast);
	}

	.glow {
		position: absolute;
		inset: auto 0 0;
		mask-image: linear-gradient(to top, #000 calc(var(--notice-rise) * 0.1), transparent var(--notice-rise));
		transition: height var(--settle), --notice-rise 400ms var(--ease-reveal), --notice-tone var(--settle);
	}

	.dots {
		--edge: min(18%, var(--notice-spread));
		position: absolute;
		inset: 0;
		opacity: 0.85;
		background:
			radial-gradient(circle, var(--notice-tone) 1px, transparent 1.2px) 0 0 / 6px 6px,
			radial-gradient(circle, var(--notice-tone) 1px, transparent 1.2px) 3px 3px / 6px 6px;
		mask-image: linear-gradient(
			to right,
			transparent calc(50% - var(--notice-spread)),
			#000 calc(50% - var(--notice-spread) + var(--edge)),
			#000 calc(50% + var(--notice-spread) - var(--edge)),
			transparent calc(50% + var(--notice-spread))
		);
	}

	.hit {
		position: absolute;
		bottom: 0;
		left: 50%;
		transform: translateX(-50%);
		pointer-events: auto;
	}

	.card {
		position: absolute;
		bottom: 9px;
		left: 50%;
		box-sizing: border-box;
		display: flex;
		justify-content: center;
		overflow: hidden;
		border: 1px solid color-mix(in oklab, var(--tone) 40%, var(--line));
		border-radius: 17px;
		background: var(--bg-raised);
		box-shadow: var(--shadow-dock);
		transform-origin: 50% 100%;
		transition: transform var(--settle), width var(--settle), height var(--settle), opacity 220ms var(--ease-reveal);
		animation: notice-in 300ms var(--ease-reveal) 70ms backwards;
	}

	/* `translate` e `scale` separati: `transform` e' della posizione nel mazzo. */
	@keyframes notice-in {
		from {
			opacity: 0;
			filter: blur(4px);
			translate: 0 14px;
			scale: 0.94;
		}
	}

	.content {
		flex: none;
		box-sizing: border-box;
		align-self: flex-start;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-1) var(--space-2);
		width: max-content;
		max-width: min(640px, 100cqw - 2px);
		min-height: 32px;
		padding: 4px 6px 4px 14px;
		transition: opacity 180ms var(--ease-reveal);
	}
	.content.bare { padding-right: 14px; }
	/* Chat stretta: le azioni vanno sotto invece di schiacciare il testo. */
	@container (max-width: 460px) {
		.content { flex-wrap: wrap; }
	}
	.behind .content { opacity: 0; }

	.copy {
		flex: 1 1 auto;
		min-width: 0;
		max-width: 100%;
		max-height: 40vh;
		overflow: hidden auto;
		overflow-wrap: anywhere;
		user-select: text;
	}
	.lead { font-weight: 500; }
	.detail { color: var(--ink-muted); }
	.preview {
		max-width: 60ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
		font-size: var(--text-caption);
	}
	.more {
		color: var(--ink-faint);
		font-size: var(--text-meta);
		font-variant-numeric: tabular-nums;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
		max-width: 100%;
	}

	button {
		display: inline-flex;
		align-items: center;
		min-height: 22px;
		padding: 2px 10px;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		cursor: pointer;
		--icon-size: 12px;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out);
	}
	button:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}
	button.primary {
		background: color-mix(in oklab, var(--tone) 14%, transparent);
		color: var(--tone);
		font-weight: 600;
	}
	button.primary:hover:not(:disabled) {
		background: color-mix(in oklab, var(--tone) 22%, transparent);
		color: var(--tone);
	}
	button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	button:focus-visible {
		outline: none;
		box-shadow: var(--focus-wash);
	}
	button.close {
		justify-content: center;
		width: 22px;
		padding: 0;
	}
</style>
