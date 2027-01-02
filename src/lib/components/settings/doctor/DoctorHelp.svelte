<!-- Qualcosa non va lo stesso? Le tre vie d'uscita del report. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconAgent, IconCopy, IconFolderOpen } from '#lib/icons.ts';
	import { doctorStore } from '#lib/stores/doctor.svelte.ts';

	let { ompMissing, onAsk, onOpenLog }: {
		ompMissing: boolean;
		onAsk: () => void;
		onOpenLog: () => void;
	} = $props();
</script>

<section aria-label={m.stg_dr_help_title()}>
	<h3>{m.stg_dr_help_title()}</h3>
	<div class="cards">
		<button type="button" disabled={ompMissing} onclick={onAsk}>
			<IconAgent />
			<span><strong>{m.stg_dr_ask_agent()}</strong><small>{ompMissing ? m.stg_dr_ask_agent_omp() : m.stg_dr_ask_agent_desc()}</small></span>
		</button>
		<button type="button" disabled={!doctorStore.report} onclick={() => void doctorStore.copyReport()}>
			<IconCopy />
			<span><strong>{doctorStore.copiedToast ? m.settings_doctor_copied() : m.stg_dr_copy()}</strong><small>{m.stg_dr_copy_desc()}</small></span>
		</button>
		<button type="button" onclick={onOpenLog}>
			<IconFolderOpen />
			<span><strong>{m.stg_dr_open_log()}</strong><small>{m.stg_dr_open_log_desc()}</small></span>
		</button>
	</div>
</section>

<style>
	h3 { margin: 0 0 10px; font-size: var(--text-md); font-weight: 600; }
	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
	button { display: flex; align-items: center; gap: 12px; padding: 11px 13px; border: 1px solid transparent; border-radius: var(--radius-lg); background: var(--bg-raised); color: var(--ink); font: inherit; text-align: left; cursor: pointer; --icon-size: 17px; }
	button:hover:not(:disabled) { border-color: var(--line-strong); }
	button:disabled { opacity: 0.5; cursor: default; }
	button:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	button > :global(svg) { flex: none; color: var(--ink-muted); }
	span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	strong { font-size: var(--text-label); font-weight: 600; }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
</style>
