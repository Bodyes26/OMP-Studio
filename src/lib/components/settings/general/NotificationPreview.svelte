<!-- Come appare il banner, con gli stessi testi che spedisce `notificationManager`. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import BrandMark from '#lib/ui/BrandMark.svelte';
	import { IS_WINDOWS } from '#lib/utils/platform.ts';

	let { detailed, id }: { detailed: boolean; id: string } = $props();

	const project = $derived(m.stg_notif_example_project());
</script>

<div {id} class="banner" class:windows={IS_WINDOWS}>
	<span class="logo" aria-hidden="true"><BrandMark /></span>
	<div class="text">
		<div class="title">
			<b>{detailed ? `OMP Studio · ${project}` : 'OMP Studio'}</b>
			<small>{m.stg_notif_now()}</small>
		</div>
		<div>{detailed ? m.stg_notif_example_question() : m.l10n_state_needs_you_body({ project })}</div>
	</div>
</div>

<style>
	.banner { display: flex; align-items: center; gap: 10px; min-height: 84px; padding: 12px 14px; box-sizing: border-box; border: 1px solid var(--line-strong); border-radius: var(--radius-xl); background: var(--bg-overlay); color: var(--ink); font-size: var(--text-label); line-height: 1.45; text-align: left; }
	.banner.windows { border-radius: var(--radius-md); }
	.logo { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border: 1px solid var(--line-strong); border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.logo :global(svg) { width: 63%; }
	.text { flex: 1; min-width: 0; }
	.title { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 3px; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
</style>
