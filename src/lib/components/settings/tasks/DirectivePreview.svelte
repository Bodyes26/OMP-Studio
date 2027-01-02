<!-- Come le direttive attive cambiano una richiesta di esempio. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconAttach, IconContextWindow } from '#lib/icons.ts';
	import { directiveDisplayName, directivePrompt, type TaskDirective } from '#lib/stores/taskDirectives.ts';

	let { directives, subtitle, editorContext }: {
		/** Solo quelle attive, nell'ordine del catalogo. */
		directives: TaskDirective[];
		subtitle: string;
		editorContext: boolean;
	} = $props();
</script>

{#snippet part(placement: 'before' | 'after')}
	{#each directives.filter((d) => d.placement === placement) as d (d.id)}
		<div class="part">
			<b>{placement === 'before' ? m.stg_tasks_dir_before() : m.stg_tasks_dir_after()} · {directiveDisplayName(d)}</b><br />{directivePrompt(d)}
		</div>
	{/each}
{/snippet}

<div class="box">
	<div class="head"><IconContextWindow /><h4>{m.stg_tasks_preview()}</h4></div>
	<p>{subtitle}</p>
	<div class="text">
		{@render part('before')}
		<strong>{m.stg_tasks_preview_request()}</strong>
		{@render part('after')}
	</div>
	<p>{#if editorContext}<IconAttach /> {m.stg_tasks_preview_context()}{:else}{m.stg_tasks_preview_no_context()}{/if}</p>
	<p>{directives.length ? m.stg_tasks_preview_note() : m.stg_tasks_preview_note_empty()}</p>
</div>

<style>
	.box { margin: 12px 0; padding: 13px 15px; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); --icon-size: 14px; }
	.head { display: flex; align-items: center; gap: 8px; }
	h4 { margin: 0; font-size: var(--text-body); font-weight: 600; }
	p { margin: 6px 0; color: var(--ink-muted); font-size: var(--text-label); }
	.text { max-height: 300px; overflow: auto; padding: 12px; border-radius: var(--radius-md); background: var(--bg-sunken); font-size: var(--text-body); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
	.part { margin: 7px 0; color: var(--ink-muted); font-size: var(--text-label); }
	b { color: var(--brand-ink); font-weight: 600; font-size: var(--text-caption); }
	strong { display: block; margin: 10px 0; font-weight: 500; }
</style>
