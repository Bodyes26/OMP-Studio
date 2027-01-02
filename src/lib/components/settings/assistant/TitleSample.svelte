<!-- Esempio di titolo per un task e una sessione; senza titoli resta l'inizio del testo. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconComment, IconTasks } from '#lib/icons.ts';

	let { tasks, sessions }: { tasks: boolean; sessions: boolean } = $props();

	const examples = $derived([
		{
			Icon: IconTasks,
			caption: m.stg_assistant_sample_queued(),
			raw: m.stg_assistant_sample_queued_raw(),
			title: m.stg_assistant_sample_queued_title(),
			titled: tasks
		},
		{
			Icon: IconComment,
			caption: m.stg_assistant_sample_session(),
			raw: m.stg_assistant_sample_session_raw(),
			title: m.stg_assistant_sample_session_title(),
			titled: sessions
		}
	]);
</script>

<div class="sample">
	{#each examples as example (example.caption)}
		<div class="example">
			<small>{example.caption}</small>
			<p>{example.raw}</p>
			<div class="result">
				<example.Icon />
				<strong class:cut={!example.titled}>{example.titled ? example.title : example.raw}</strong>
			</div>
		</div>
	{/each}
	<small>{m.stg_assistant_sample_manual()}</small>
</div>

<style>
	.sample { padding: 14px 16px; border-radius: var(--radius-lg); background: var(--bg-sunken); font-size: var(--text-body); line-height: 1.55; }
	small { display: block; color: var(--ink-muted); font-size: var(--text-label); }
	.example { padding-bottom: 14px; margin-bottom: 12px; border-bottom: 1px solid var(--line); }
	p { margin: 4px 0 8px; color: var(--ink-muted); }
	.result { display: flex; align-items: center; gap: 10px; padding: 7px 11px; border-radius: var(--radius-md); background: var(--bg-raised); color: var(--brand-ink); --icon-size: 14px; }
	strong { min-width: 0; color: var(--ink); font-weight: 600; }
	strong.cut { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-muted); font-weight: 400; }
</style>
