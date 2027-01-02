<!-- Catalogo delle direttive: vista dentro la pagina Task, con ritorno indietro. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeft, IconContextWindow, IconLibrary, IconMessagesSquare, IconPlus, IconSparkles } from '#lib/icons.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';
	import {
		directiveDisplayDescription,
		directiveDisplayName,
		directivePrompt,
		FACTORY_DIRECTIVES,
		getFactoryDirective,
		type TaskDirective
	} from '#lib/stores/taskDirectives.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import DirectiveActions from './DirectiveActions.svelte';
	import DirectiveAi from './DirectiveAi.svelte';
	import DirectiveEditor from './DirectiveEditor.svelte';
	import DirectivePreview from './DirectivePreview.svelte';
	import { draftFrom, type AiProposal, type DirectiveDraft } from './directiveDraft.ts';
	import { levelInfo } from './levels.ts';
	import { scopeDefaults, setDefault } from './taskScope.ts';

	let { project, projects, onBack }: { project: Project | null; projects: Project[]; onBack: () => void } = $props();

	let draft = $state<DirectiveDraft | null>(null);
	let dirty = false;
	let ai = $state<'generate' | 'scan' | null>(null);
	let preview = $state(false);
	let pending = $state<(() => void) | null>(null);
	let confirming = $state<{ kind: 'reset' | 'delete'; directive: TaskDirective } | null>(null);
	let backButton = $state<HTMLButtonElement | null>(null);

	const values = $derived(scopeDefaults(project));
	const scopeName = $derived(project?.name ?? m.stg_tasks_all_projects());
	const editing = $derived(settingsStore.taskDirectives.find((d) => d.id === draft?.id));
	const subtitle = $derived(`${modelSettingsStore.roleInfo(values.role).label} · ${levelInfo(values.thinkingLevel).label}`);
	const active = $derived(settingsStore.taskDirectives.filter((d) => !d.hidden && values.selectedDirectiveIds.includes(d.id)));
	const missingFactory = $derived(
		FACTORY_DIRECTIVES.some((f) => !settingsStore.taskDirectives.some((d) => d.factoryKey === f.factoryKey))
	);

	$effect(() => {
		void tick().then(() => {
			backButton?.closest('.settings-page')?.scrollIntoView({ block: 'start' });
			backButton?.focus({ preventScroll: true });
		});
	});

	function edit(fields: Partial<DirectiveDraft>): void {
		if (!draft) return;
		Object.assign(draft, fields);
		dirty = true;
	}

	/** Con modifiche non salvate chiede prima di buttarle. */
	function guard(action: () => void): void {
		if (draft && dirty) pending = action;
		else action();
	}

	function open(next: DirectiveDraft | null, changed = false): void {
		draft = next;
		dirty = changed;
		ai = null;
	}

	const create = () => guard(() => open({ id: null, name: '', description: '', tag: '', prompt: '', placement: 'before' }));

	function copy(d: TaskDirective): void {
		guard(() => open({
			...draftFrom(d),
			id: null,
			name: m.ui_taskssection_value1_copia_f056({ value1: directiveDisplayName(d) }),
			tag: d.tag ? `${d.tag}-copy` : 'copy',
			order: d.order + 1
		}, true));
	}

	function startAi(mode: 'generate' | 'scan'): void {
		guard(() => {
			open(null);
			ai = mode;
		});
	}

	function use(proposal: AiProposal): void {
		const { name, description, tag, prompt, placement } = proposal;
		open({ id: null, name, description, tag, prompt, placement }, true);
	}

	function toggle(id: string): void {
		const ids = values.selectedDirectiveIds;
		setDefault(project, { selectedDirectiveIds: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
	}

	function confirmAction(): void {
		if (!confirming) return;
		const { kind, directive } = confirming;
		confirming = null;
		if (kind === 'delete') {
			settingsStore.deleteTaskDirective(directive.id);
			if (draft?.id === directive.id) open(null);
		} else if (directive.factoryKey) {
			settingsStore.resetFactoryDirective(directive.factoryKey);
			const restored = getFactoryDirective(directive.factoryKey);
			if (restored && draft?.id === directive.id) open(draftFrom(restored));
		}
	}

</script>

{#snippet rowActions(directive: TaskDirective, inEditor: boolean)}
	<DirectiveActions
		{directive}
		onEdit={inEditor ? undefined : () => guard(() => open(draftFrom(directive)))}
		onCopy={() => copy(directive)}
		onReset={() => (confirming = { kind: 'reset', directive })}
		onDelete={() => (confirming = { kind: 'delete', directive })}
	/>
{/snippet}

<div class="library">
	<div class="head">
		<button bind:this={backButton} type="button" class="ui-button ui-button-ghost" aria-label={m.stg_tasks_library_back()} onclick={() => guard(onBack)}>
			<IconArrowLeft />
		</button>
		<span class="icon"><IconLibrary /></span>
		<h3>{m.stg_tasks_library()}</h3>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => startAi('generate')}><IconSparkles />{m.stg_tasks_library_generate()}</button>
		<button type="button" class="ui-button ui-button-secondary" onclick={() => startAi('scan')}><IconMessagesSquare />{m.stg_tasks_library_scan()}</button>
		<button type="button" class="ui-button ui-button-secondary" onclick={create}><IconPlus />{m.stg_tasks_library_new()}</button>
	</div>
	<p class="hint">{m.stg_tasks_library_hint({ scope: scopeName })}</p>

	<ul aria-label={m.settings_tasks_list_aria()}>
		{#each settingsStore.taskDirectives as d (d.id)}
			<li class:editing={draft?.id === d.id}>
				<Switch
					checked={!d.hidden && values.selectedDirectiveIds.includes(d.id)}
					disabled={d.hidden}
					ariaLabel={m.stg_tasks_dir_toggle({ name: directiveDisplayName(d), scope: scopeName })}
					onChange={() => toggle(d.id)}
				/>
				<button type="button" class="label" onclick={() => guard(() => open(draftFrom(d)))}>
					<strong>{directiveDisplayName(d)}</strong>
					{#if d.tag}<code>{d.tag}</code>{/if}
					<small>{d.hidden ? `${m.stg_tasks_dir_hidden()} · ` : ''}{directiveDisplayDescription(d) || directivePrompt(d)}</small>
				</button>
				<span class="slot">{d.placement === 'before' ? m.stg_tasks_dir_before() : m.stg_tasks_dir_after()}</span>
				{@render rowActions(d, false)}
			</li>
		{/each}
	</ul>
	{#if settingsStore.taskDirectives.length === 0}<p class="hint">{m.stg_tasks_library_empty()}</p>{/if}

	{#if draft}
		<DirectiveEditor {draft} {project} {projects} onEdit={edit} onSaved={() => open(null)} onCancel={() => open(null)}>
			{#snippet actions()}
				{#if editing}{@render rowActions(editing, true)}{/if}
			{/snippet}
		</DirectiveEditor>
	{:else if ai}
		<DirectiveAi mode={ai} {projects} {project} onUse={use} onClose={() => (ai = null)} />
	{/if}

	<div class="bar">
		<button type="button" class="ui-button ui-button-secondary" aria-expanded={preview} onclick={() => (preview = !preview)}>
			<IconContextWindow />{preview ? m.stg_tasks_preview_close() : m.stg_tasks_preview()}
		</button>
		{#if missingFactory}
			<button type="button" class="ui-button ui-button-ghost" onclick={() => settingsStore.restoreFactoryDirectives()}>{m.stg_tasks_library_recover()}</button>
		{/if}
	</div>
	{#if preview}
		<DirectivePreview directives={active} {subtitle} editorContext={values.includeEditorContext} />
	{/if}
</div>

<ConfirmDialog
	open={confirming !== null}
	title={confirming?.kind === 'delete'
		? m.stg_tasks_dir_delete_title({ name: directiveDisplayName(confirming.directive) })
		: m.stg_tasks_dir_reset_title({ name: confirming ? directiveDisplayName(confirming.directive) : '' })}
	message={confirming?.kind === 'delete' ? m.stg_tasks_dir_delete_body() : m.stg_tasks_dir_reset_body()}
	confirmLabel={confirming?.kind === 'delete' ? m.stg_tasks_dir_delete() : m.stg_reset()}
	tone={confirming?.kind === 'delete' ? 'danger' : 'primary'}
	onConfirm={confirmAction}
	onCancel={() => (confirming = null)}
/>
<ConfirmDialog
	open={pending !== null}
	title={m.stg_tasks_discard_title()}
	confirmLabel={m.stg_tasks_discard()}
	tone="danger"
	onConfirm={() => { const run = pending; pending = null; dirty = false; run?.(); }}
	onCancel={() => (pending = null)}
/>

<style>
	.head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 32px; padding-bottom: 6px; border-bottom: 1px solid var(--line-strong); }
	.icon { display: inline-flex; color: var(--brand-ink); --icon-size: 15px; }
	h3 { flex: 1; margin: 0; font-size: var(--text-md); font-weight: 600; }
	.hint { margin: 8px 0; color: var(--ink-muted); font-size: var(--text-label); }
	ul { list-style: none; margin: 0; padding: 0; }
	li { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 6px 0; border-bottom: 1px solid var(--line); }
	li.editing { background: var(--bg-hover); }
	.label { flex: 1; min-width: 0; padding: 2px 4px; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-body); text-align: left; cursor: pointer; }
	.label:hover strong { color: var(--brand-ink); }
	.label:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	strong { font-weight: 600; }
	code { margin-left: 8px; color: var(--ink-muted); font: var(--text-caption) var(--font-mono); }
	small { display: block; overflow: hidden; color: var(--ink-muted); font-size: var(--text-label); white-space: nowrap; text-overflow: ellipsis; }
	.slot { min-width: 46px; color: var(--ink-muted); font-size: var(--text-caption); }
	.bar { display: flex; align-items: center; gap: var(--space-2); margin-top: 14px; }
</style>
