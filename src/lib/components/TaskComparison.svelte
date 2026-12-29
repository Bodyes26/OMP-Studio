<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconClose, IconSparkles } from '#lib/icons.ts';
	import { chooseProposal, type PreparedChoice, type TaskProposal } from '#lib/agent/taskPreparation.ts';
	import type { StudioTask } from '#lib/stores/taskSerialization.ts';
	import { directiveDisplayName } from '#lib/stores/taskDirectives.ts';
	import { trapFocus } from '#lib/focusTrap.ts';
	import { hostNoticesIn } from '#lib/ui/notices.svelte.ts';
	import { EDITOR_CONTEXT_MARKER } from '#lib/editor/editorContextParsing.ts';

	let { task, proposal, launch, onChoose }: {
		task: StudioTask;
		proposal: TaskProposal;
		launch: boolean;
		onChoose: (choice: PreparedChoice | 'original' | null) => void;
	} = $props();
	const id = $props.id();
	let text = $state('');
	let skills = $state<string[]>([]);
	let directives = $state<string[]>([]);
	function dismiss() { onChoose(null); }

	// Il dialogo deve stare sopra anche al cassetto della coda, senza ridimensionare Monaco.
	function show(node: HTMLDialogElement) {
		const references = proposal.sources.filter(s => s.path && !proposal.prompt.includes(s.label));
		text = proposal.prompt;
		if (references.length) {
			const marker = text.indexOf(EDITOR_CONTEXT_MARKER);
			const end = marker < 0 ? text.length : marker;
			const links = references.map(source => `- ${source.label}`).join('\n');
			text = `${text.slice(0, end).trimEnd()}\n\n${m.prep_context()}:\n${links}${marker < 0 ? '' : '\n\n' + text.slice(end)}`;
		}
		const column = node.parentElement!;
		const place = () => {
			const bounds = column.getBoundingClientRect();
			if (!bounds.width || !bounds.height) return;
			node.style.left = `${bounds.left}px`;
			node.style.top = `${bounds.top}px`;
			node.style.width = `${bounds.width}px`;
			node.style.height = `${bounds.height}px`;
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(column);
		window.addEventListener('resize', place);
		const focus = trapFocus(node, { onEscape: dismiss, restoreFocus: true });
		node.showModal();
		const releaseNotices = hostNoticesIn(node);
		return { destroy() {
			releaseNotices();
			observer.disconnect();
			window.removeEventListener('resize', place);
			node.close();
			focus.destroy();
		} };
	}
</script>

<dialog use:show aria-labelledby={id} oncancel={(event) => { event.preventDefault(); dismiss(); }}>
	<header><IconSparkles /><strong id={id}>{m.prep_title()}</strong>
		<button class="ui-button ui-button-ghost" onclick={dismiss} aria-label={m.common_close()}><IconClose /></button>
	</header>
	<div class="content">
		<div class="meta">{proposal.level === 'A' ? m.settings_task_prep_level_a() : proposal.level === 'B' ? m.settings_task_prep_level_b() : m.settings_task_prep_level_c()} · {proposal.targetModel || m.task_sentence_model_default()}</div>
		<div class="versions">
			<label>{m.prep_original()}<textarea readonly value={task.prompt}></textarea></label>
			<label>{m.prep_editable()}<textarea bind:value={text}></textarea></label>
		</div>
		{#if proposal.sources.length}
			<details open><summary>{m.prep_context()} · {proposal.sources.length}</summary>
				<ul>{#each proposal.sources as source}<li>{source.label}</li>{/each}</ul>
			</details>
		{/if}
		{#if proposal.skills.length || proposal.directives.length}
			<fieldset><legend>{m.prep_suggestions()}</legend>
				{#each proposal.skills as name}
					<label><input type="checkbox" bind:group={skills} value={name} /> /{name}</label>
				{/each}
				{#each proposal.directives as directive}
					<label title={directive.description}><input type="checkbox" bind:group={directives} value={directive.id} /> {directiveDisplayName(directive)}</label>
				{/each}
			</fieldset>
		{/if}
		{#if proposal.analysis}<details><summary>{m.prep_analysis()}</summary><p>{proposal.analysis}</p></details>{/if}
	</div>
	<footer>
		<button class="ui-button ui-button-secondary" onclick={() => onChoose('original')}>{launch ? m.prep_run_original() : m.prep_keep()}</button>
		<button class="ui-button ui-button-primary" disabled={!text.trim()} onclick={() => onChoose(chooseProposal(task, proposal, text, skills, directives))}>{launch ? m.prep_run_new() : m.prep_save()}</button>
	</footer>
</dialog>

<style>
	dialog { position:fixed; inset:auto; margin:0; padding:0; max-width:100vw; max-height:100vh; box-sizing:border-box; background:var(--bg-base); color:var(--ink); border:1px solid var(--line); font:var(--text-body)/1.5 var(--font-ui); container-type:inline-size; }
	dialog[open] { display:flex; flex-direction:column; }
	dialog::backdrop { background:transparent; }
	header,footer { display:flex; align-items:center; gap:8px; padding:8px 12px; flex-wrap:wrap; }
	header { border-bottom:1px solid var(--line); --icon-size:16px; }
	header button { margin-left:auto; }
	footer { justify-content:space-between; border-top:1px solid var(--line); }
	.content { width:min(100%, 840px); margin-inline:auto; box-sizing:border-box; padding:16px; overflow:auto; flex:1; display:flex; flex-direction:column; gap:16px; overflow-wrap:anywhere; }
	.meta, details { color:var(--ink-muted); font-size:var(--text-label); }
	.versions { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; flex:1 0 auto; }
	.versions label { display:flex; flex-direction:column; gap:8px; min-width:0; font-weight:550; }
	textarea { flex:1; width:100%; min-height:200px; box-sizing:border-box; padding:12px; font:400 15px/1.5 var(--font-ui); resize:vertical; border:1px solid var(--line); border-radius:var(--radius-md); background:var(--bg-raised); color:var(--ink); }
	textarea[readonly] { color:var(--ink-muted); background:var(--bg-sunken); }
	fieldset { display:flex; gap:8px; flex-wrap:wrap; margin:0; padding:0; border:0; min-width:0; font-size:var(--text-label); }
	legend { margin-bottom:6px; }
	fieldset label { padding:4px 8px; background:var(--bg-raised); border:1px solid var(--line); border-radius:var(--radius-md); }
	fieldset label,summary { cursor:pointer; }
	input { accent-color:var(--brand-ink); vertical-align:middle; }
	ul { margin:6px 0 0; padding-inline-start:18px; }
	p { white-space:pre-wrap; }
	@container (max-width: 620px) { .versions { grid-template-columns:minmax(0,1fr); } textarea { min-height:150px; } }
</style>
