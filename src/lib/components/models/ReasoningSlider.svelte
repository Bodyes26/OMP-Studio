<script lang="ts">
	// Slider fluido del livello di ragionamento: una scala continua da 0 a 1
	// segue il puntatore, ma il livello si aggancia al passo intero durante il
	// trascinamento e si assesta solo al rilascio. Sopra la traccia resta solo
	// il nome del livello; la descrizione vive nel valore accessibile. I livelli
	// offerti li sceglie il chiamante: «Auto» c'e' solo dove ha senso (task e
	// ruoli), la chat parte da «off», e ogni superficie toglie gli sforzi che
	// il modello non accetta. Un valore salvato fuori scala si mostra sul
	// livello a cui omp lo riporta, senza riscriverlo.
	import { m } from '#lib/paraglide/messages.js';
	import { THINKING_LEVEL_ITEMS, clampThinkingLevel } from '#lib/stores/modelSettingsHelpers.ts';

	type LevelId = (typeof THINKING_LEVEL_ITEMS)[number]['id'];

	let {
		value = 'auto',
		levels,
		disabled = false,
		onChange
	} = $props<{
		value?: string;
		levels?: readonly LevelId[];
		disabled?: boolean;
		onChange?: (val: string) => void;
	}>();

	const TRACK_H = 24;
	const DROPS = Array.from({ length: 18 }, (_, i) => ({
		x: 14 + i * 4.4,
		y: 28 + ((i * 29) % 45),
		delay: -(i * 0.83),
		duration: 2.4 + (i % 6) * 0.42
	}));
	const DROP_STYLES = DROPS.map(
		(drop) =>
			`--x: ${drop.x.toFixed(1)}%; --y: ${drop.y}%; --delay: ${drop.delay.toFixed(2)}s; --duration: ${drop.duration.toFixed(2)}s;`
	);

	let trackEl = $state<HTMLDivElement | null>(null);
	let dragging = $state(false);
	let dragPos = $state(0);
	// Indice appena chiesto al genitore: resta visibile finche' la prop `value`
	// non lo raggiunge, perche' l'applicazione del livello passa dall'agente.
	let pendingIndex = $state<number | null>(null);
	let lastPropValue = value;
	let lastEmittedId = value;

	$effect(() => {
		const next = value;
		if (next !== lastPropValue) {
			lastPropValue = next;
			lastEmittedId = next;
			pendingIndex = null;
		}
	});

	const offered = $derived(
		levels ? THINKING_LEVEL_ITEMS.filter((level) => levels.includes(level.id)) : THINKING_LEVEL_ITEMS
	);
	const lastIndex = $derived(Math.max(0, offered.length - 1));

	const valueIndex = $derived.by(() => {
		const shown = clampThinkingLevel(
			value,
			offered.map((level) => level.id)
		);
		const idx = offered.findIndex((level) => level.id === shown);
		return idx >= 0 ? idx : 0;
	});

	const currentIndex = $derived.by(() => {
		if (dragging && lastIndex > 0) return Math.round(dragPos * lastIndex);
		return pendingIndex ?? valueIndex;
	});

	const currentLevel = $derived(offered[currentIndex] ?? offered[0]);

	const visualPos = $derived.by(() => {
		if (lastIndex <= 0) return 0;
		if (dragging) return dragPos;
		return currentIndex / lastIndex;
	});
	const depth = $derived(Math.pow(visualPos, 1.3));
	const foam = $derived(Math.max(0, (visualPos - 0.38) * 1.5));

	const stepPercents = $derived(
		offered.map((_, i) => (lastIndex > 0 ? (i / lastIndex) * 100 : 0))
	);

	function positionFromClientX(clientX: number): number {
		if (!trackEl) return 0;
		const rect = trackEl.getBoundingClientRect();
		const knob = rect.height || TRACK_H;
		const usable = rect.width - knob;
		if (usable <= 0) return 0;
		return Math.min(1, Math.max(0, (clientX - rect.left - knob / 2) / usable));
	}

	function commitIndex(index: number) {
		const level = offered[index];
		if (!level) return;
		pendingIndex = index;
		if (level.id !== lastEmittedId) {
			lastEmittedId = level.id;
			onChange?.(level.id);
		}
	}

	function handlePointerDown(e: PointerEvent) {
		if (disabled || e.button !== 0 || dragging) return;
		e.preventDefault();
		trackEl?.focus({ preventScroll: true });
		trackEl?.setPointerCapture(e.pointerId);
		dragging = true;
		lastEmittedId = offered[valueIndex]?.id ?? value;
		dragPos = positionFromClientX(e.clientX);
		commitIndex(lastIndex > 0 ? Math.round(dragPos * lastIndex) : 0);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!dragging) return;
		dragPos = positionFromClientX(e.clientX);
		commitIndex(lastIndex > 0 ? Math.round(dragPos * lastIndex) : 0);
	}

	function handlePointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragPos = positionFromClientX(e.clientX);
		commitIndex(lastIndex > 0 ? Math.round(dragPos * lastIndex) : 0);
		dragging = false;
	}

	function cancelDrag() {
		if (!dragging) return;
		dragging = false;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (disabled) return;
		let next = currentIndex;
		switch (e.key) {
			case 'ArrowRight':
			case 'ArrowUp':
				next = Math.min(lastIndex, currentIndex + 1);
				break;
			case 'ArrowLeft':
			case 'ArrowDown':
				next = Math.max(0, currentIndex - 1);
				break;
			case 'PageUp':
				next = Math.min(lastIndex, currentIndex + 2);
				break;
			case 'PageDown':
				next = Math.max(0, currentIndex - 2);
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = lastIndex;
				break;
			default:
				return;
		}
		e.preventDefault();
		if (next === currentIndex) return;
		dragging = false;
		dragPos = lastIndex > 0 ? next / lastIndex : 0;
		commitIndex(next);
	}
</script>

<div class="reasoning-slider" class:disabled>
	<span class="level-name" aria-hidden="true">{currentLevel.label}</span>
	<div
		bind:this={trackEl}
		role="slider"
		tabindex={disabled ? -1 : 0}
		aria-label={m.reasoning_slider_label()}
		aria-orientation="horizontal"
		aria-valuemin={0}
		aria-valuemax={lastIndex}
		aria-valuenow={currentIndex}
		aria-valuetext={`${currentLevel.label}: ${currentLevel.desc}`}
		aria-disabled={disabled}
		class="liquid-track"
		class:grabbing={dragging}
		style="--pos: {visualPos}; --depth: {depth}; --foam: {foam};"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		onpointercancel={cancelDrag}
		onlostpointercapture={cancelDrag}
		onkeydown={handleKeydown}
	>
		<div class="liquid-stops" aria-hidden="true">
			{#each stepPercents as percent, i (offered[i].id)}
				<span class="liquid-stop" style="left: {percent}%;"></span>
			{/each}
		</div>
		<div class="liquid-fill" aria-hidden="true">
			{#each DROP_STYLES as style, i (i)}
				<i style={style}></i>
			{/each}
		</div>
		<div class="liquid-knob" aria-hidden="true"></div>
	</div>
</div>

<style>
	.reasoning-slider {
		display: flex;
		flex-direction: column;
		gap: 9px;
		width: 100%;
		user-select: none;
	}

	.reasoning-slider.disabled {
		opacity: 0.5;
	}

	.level-name {
		display: block;
		margin: 0;
		font-size: 14px;
		font-weight: 560;
		line-height: 20px;
		text-align: center;
		color: var(--brand-ink);
		font-variant-numeric: tabular-nums;
	}

	/* Traccia da 24 px: il liquido riempie fino al centro del cursore, le
	   particelle emergono solo nella meta alta della corsa. La tinta del
	   binario mescola l'inchiostro alla superficie, cosi' resta un gradino
	   percettibile sia sui temi scuri sia su quelli chiari. */
	.liquid-track {
		--d: 24px;
		--pos: 0;
		--depth: 0;
		--foam: 0;
		--end: calc((100% - var(--d)) * var(--pos));
		--liquid-chip: color-mix(in oklab, var(--bg-raised) 90%, var(--ink));
		position: relative;
		isolation: isolate;
		height: var(--d);
		border-radius: 14px;
		background: var(--liquid-chip);
		box-shadow: inset 0 0 0 1px var(--line);
		cursor: grab;
		touch-action: none;
		user-select: none;
	}

	.liquid-track:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 3px;
	}

	.liquid-track.grabbing {
		cursor: grabbing;
	}

	.reasoning-slider.disabled .liquid-track {
		pointer-events: none;
		cursor: default;
	}

	.liquid-stops {
		position: absolute;
		inset: 50% calc(var(--d) / 2) auto;
		pointer-events: none;
	}

	.liquid-stop {
		position: absolute;
		top: 0;
		width: 3px;
		height: 3px;
		border-radius: 50%;
		background: var(--ink-faint);
		opacity: 0.58;
		transform: translate(-50%, -50%);
	}

	.liquid-fill {
		position: absolute;
		inset: 0 auto 0 0;
		width: calc(var(--end) + var(--d));
		overflow: hidden;
		border-radius: inherit;
		background-color: color-mix(
			in oklab,
			var(--brand) calc(26% + var(--depth) * 74%),
			var(--liquid-chip)
		);
		transition:
			width 0.24s var(--ease-out),
			background-color 0.18s ease;
		pointer-events: none;
	}

	.liquid-fill::before {
		content: '';
		position: absolute;
		inset: -40% -20%;
		background:
			radial-gradient(ellipse at 18% 30%, rgb(255 255 255 / 0.42), transparent 58%),
			radial-gradient(ellipse at 78% 80%, rgb(255 255 255 / 0.25), transparent 52%);
		animation: liquid-flow 4s ease-in-out infinite alternate;
	}

	.liquid-fill i {
		position: absolute;
		left: var(--x);
		top: var(--y);
		width: 1.6px;
		height: 1.6px;
		border-radius: 50%;
		background: #fff;
		opacity: calc(0.24 * var(--foam));
		animation: liquid-dust var(--duration) linear var(--delay) infinite;
	}

	.liquid-knob {
		position: absolute;
		top: 3px;
		left: calc(var(--end) + 3px);
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: var(--ink);
		box-shadow:
			0 1px 3px color-mix(in oklab, var(--bg-sunken) 52%, transparent),
			0 0 0 0.5px var(--line);
		transition:
			left 0.24s var(--ease-out),
			transform 0.17s var(--ease-out);
		pointer-events: none;
	}

	.liquid-track:hover .liquid-knob {
		transform: scale(1.08);
	}

	.liquid-track.grabbing .liquid-knob {
		transform: scale(1.29);
		transition-property: transform;
	}

	.liquid-track.grabbing .liquid-fill {
		transition-property: background-color;
	}

	@keyframes liquid-flow {
		to {
			transform: translate3d(8%, 6%, 0) scale(1.05);
		}
	}

	@keyframes liquid-dust {
		0% {
			transform: translate(-12px, 2px);
			opacity: 0;
		}
		40% {
			opacity: calc(0.35 * var(--foam));
		}
		100% {
			transform: translate(12px, -2px);
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.liquid-fill::before,
		.liquid-fill i {
			animation: none;
		}

		.liquid-track * {
			transition: none !important;
		}
	}
</style>
