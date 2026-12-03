<script lang="ts">
	import { invoke } from '#lib/backend/ipc.ts';
	import { IconDownload } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { WrappedSummary } from '#lib/stats/wrapped.ts';

	type PostcardData = Pick<WrappedSummary, 'year' | 'currentYear' | 'activeDays' | 'requests' | 'tokens' | 'longestStreak'>;
	let { recap }: { recap: PostcardData } = $props();
	let canvas = $state<HTMLCanvasElement>();
	let saving = $state(false);
	let feedback = $state<{ file: string } | 'error'>();
	const SIZE = 1080;
	const number = $derived(new Intl.NumberFormat(getLocale()));
	const counters = $derived([
		[m.wrapped_active_days(), number.format(recap.activeDays)],
		[m.wrapped_requests(), number.format(recap.requests)],
		[m.wrapped_tokens(), number.format(recap.tokens)],
		[m.wrapped_card_streak(), number.format(recap.longestStreak)]
	]);

	$effect(() => {
		const ctx = canvas?.getContext('2d');
		if (!ctx) return;
		// La cartolina ha una propria tiratura: resta identica fuori dal tema di Studio.
		const paper = '#251921';
		const ink = '#f9ede2';
		const accent = '#f098b4';
		const rules = '#755761';
		ctx.setTransform(2, 0, 0, 2, 0, 0);
		ctx.fillStyle = paper;
		ctx.fillRect(0, 0, 540, 540);
		ctx.strokeStyle = rules;
		ctx.strokeRect(16.5, 16.5, 507, 507);
		for (const y of [62.5, 262.5, 367.5, 472.5]) {
			ctx.beginPath();
			ctx.moveTo(17, y);
			ctx.lineTo(523, y);
			ctx.stroke();
		}
		ctx.beginPath();
		ctx.moveTo(270.5, 263);
		ctx.lineTo(270.5, 472);
		ctx.stroke();

		ctx.fillStyle = accent;
		ctx.font = '600 13px Menlo, Consolas, monospace';
		ctx.fillText('OMP STUDIO / WRAPPED', 34, 45);
		// Pi di Studio, nelle stesse proporzioni del marchio della barra superiore.
		ctx.save();
		ctx.translate(327, 91);
		ctx.scale(1.7, 1.7);
		ctx.fillRect(0, 0, 96, 16);
		ctx.fillRect(24, 8, 16, 32);
		ctx.fillRect(56, 8, 16, 72);
		ctx.globalAlpha = 0.45;
		ctx.fillRect(24, 40, 16, 16);
		ctx.restore();

		ctx.fillStyle = ink;
		ctx.font = 'italic 105px Georgia, serif';
		ctx.fillText(String(recap.year), 29, 202, 285);
		ctx.font = '600 12px Menlo, Consolas, monospace';
		ctx.fillText((recap.year === recap.currentYear ? m.wrapped_card_in_progress() : m.wrapped_card_annual()).toLocaleUpperCase(getLocale()), 35, 241, 282);

		for (const [i, [label, value]] of counters.entries()) {
			const x = i % 2 === 0 ? 34 : 290;
			const y = i < 2 ? 263 : 368;
			ctx.fillStyle = accent;
			ctx.font = '600 12px Menlo, Consolas, monospace';
			ctx.fillText(label.toLocaleUpperCase(getLocale()), x, y + 29, 218);
			ctx.fillStyle = ink;
			ctx.font = '46px Georgia, serif';
			ctx.fillText(value, x - 1, y + 81, 218);
		}
		ctx.fillStyle = ink;
		ctx.font = '600 12px Menlo, Consolas, monospace';
		ctx.fillText(m.wrapped_card_source().toLocaleUpperCase(getLocale()), 34, 505, 465);
	});

	async function save() {
		const picture = canvas;
		if (!picture || saving) return;
		const year = String(recap.year);
		saving = true;
		feedback = undefined;
		try {
			const blob = await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, 'image/png'));
			if (!blob) throw new Error('invalid_png');
			const file = await invoke<string>('wrapped_save_postcard', await blob.arrayBuffer(), {
				headers: { 'x-studio-wrapped-year': year }
			});
			feedback = { file };
		} catch {
			feedback = 'error';
		} finally {
			saving = false;
		}
	}
</script>

<figure class="postcard">
	<div role="img" aria-label={`Studio Wrapped ${recap.year} · ${counters.map(([label, count]) => `${label}: ${count}`).join(' · ')}`}>
		<canvas bind:this={canvas} width={SIZE} height={SIZE} aria-hidden="true"></canvas>
	</div>
	<figcaption>
		<button type="button" class="ui-button ui-button-primary" disabled={saving} onclick={save}>
			<IconDownload size={15} aria-hidden="true" />
			{m.wrapped_card_save()}
		</button>
		<p>{m.wrapped_card_private()}</p>
		{#if feedback === 'error'}
			<p role="alert">{m.wrapped_card_error()}</p>
		{:else if feedback}
			<p role="status">{m.wrapped_card_saved({ file: feedback.file })}</p>
		{/if}
	</figcaption>
</figure>

<style>
	.postcard {
		width: min(100%, 22rem);
		min-width: 0;
		margin: 0;
		display: grid;
		gap: 12px;
	}
	canvas {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--line-strong);
	}
	figcaption {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		column-gap: 12px;
		row-gap: 8px;
	}
	figcaption p {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
	button { min-height: 36px; }
</style>
