<!-- Esempio disegnato: la chat con l'agente da una parte, Studio dall'altra. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeftRight, IconFolder, IconLoader } from '#lib/icons.ts';
</script>

<div class="demo">
	<div class="card">
		<small>{m.stg_agents_demo_agent_side()}</small>
		<p class="me">{m.stg_agents_demo_me1()}</p>
		<p>{m.stg_agents_demo_reply()}</p>
		<p class="me">{m.stg_agents_demo_me2()}</p>
	</div>
	<IconArrowLeftRight />
	<div class="card">
		<small>{m.stg_agents_demo_studio()}</small>
		<span><IconFolder />{m.stg_agents_demo_project()}</span>
		<strong>{m.stg_agents_demo_task()}</strong>
		<span><IconLoader class="dv-spin" />{m.agent_access_job_running()}</span>
		<span class="lead">{m.stg_agents_demo_lead()}<b>{m.stg_agents_demo_resume()}</b></span>
	</div>
</div>

<style>
	.demo { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 16px; align-items: center; }
	.demo > :global(svg) { color: var(--brand-ink); }
	.card { display: flex; flex-direction: column; gap: 7px; align-self: stretch; padding: 14px; border-radius: var(--radius-lg); background: var(--bg-raised); font-size: var(--text-label); }
	small { color: var(--ink-muted); font-size: var(--text-caption); }
	p { width: fit-content; max-width: 88%; margin: 0; padding: 7px 11px; border-radius: var(--radius-md); background: var(--bg-hover); line-height: 1.45; }
	p.me { margin-left: auto; background: var(--bg-active); }
	span { display: flex; align-items: center; gap: 7px; color: var(--ink-muted); }
	.lead { justify-content: space-between; margin-top: auto; padding-top: 8px; border-top: 1px solid var(--line); }
	.lead b { color: var(--brand-ink); font-weight: 600; }
	@media (max-width: 700px) {
		.demo { grid-template-columns: minmax(0, 1fr); }
		.demo > :global(svg) { justify-self: center; transform: rotate(90deg); }
	}
</style>
