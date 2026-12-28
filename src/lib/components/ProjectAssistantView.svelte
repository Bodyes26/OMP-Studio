<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { assistantSettings, type AssistantRewriteMode, type AssistantLevel } from '#lib/stores/composerAssistant.svelte.ts';
	import { IconCheck, IconChevronDown, IconExternalLink, IconInfo, IconSettings } from '#lib/icons.ts';
	import Switch from '#lib/ui/Switch.svelte';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import TaskPreparationSettings from './settings/TaskPreparationSettings.svelte';

	let { projectId, rewriteLabels, onSettings }: {
		projectId: string;
		rewriteLabels: Record<AssistantRewriteMode, string>;
		onSettings: () => void;
	} = $props();
	const id = $props.id();
	const inherited = $derived(!assistantSettings.hasProjectOverride(projectId));
	// Il riepilogo mostra lo stato operativo; qui si modificano le preferenze
	// anche quando manca ancora il modello necessario per attivarle.
	const local = $derived(assistantSettings.projects[projectId]);
	const global = $derived(assistantSettings.config);
	const rewrite = $derived(local?.rewrite ?? global.rewrite);
	const effective = $derived(assistantSettings.forProject(projectId));
	const missingModel = $derived(((local?.classify ?? global.classify) && !effective.classifier)
		|| (rewrite !== 'off' && !effective.rewriter));
	const modes: AssistantRewriteMode[] = ['off', 'manual', 'complex', 'always'];
	const levels = $derived([
		{ value: 'A', label: m.assistant_menu_clean(), tooltip: m.assistant_menu_clean_hint() },
		{ value: 'B', label: m.assistant_menu_improve(), tooltip: m.assistant_menu_improve_hint() },
		{ value: 'C', label: m.assistant_menu_enhance(), tooltip: m.assistant_menu_enhance_hint() }
	] satisfies { value: AssistantLevel; label: string; tooltip: string }[]);
	let open = $state(false);
	let preparationOpen = $state(false);

	function inherit(useGlobal: boolean) {
		open = false;
		if (useGlobal) assistantSettings.clearProjectOverride(projectId);
		else assistantSettings.customizeProject(projectId);
	}
</script>

{#snippet info(text: string)}
	<Tooltip {text}>
		<button class="info" aria-label={text}><IconInfo /></button>
	</Tooltip>
{/snippet}

<div class="assistant" class:preparation-open={preparationOpen}>
	<div class="field">
		<label for="{id}-inherit">{m.assistant_menu_inherit()}</label>
		<Switch id="{id}-inherit" checked={inherited} onChange={inherit} />
	</div>
	<div class="controls" class:inherited>
		<div class="field">
			<label for="{id}-classify">{m.assistant_menu_classify()}</label>
			{@render info(m.assistant_menu_classify_hint())}
			<Switch id="{id}-classify" checked={local?.classify ?? global.classify} disabled={inherited}
				onChange={(classify) => assistantSettings.setProjectOverride(projectId, { classify })} />
		</div>
		<div class="field">
			<span>{m.assistant_menu_rewrite()}</span>
			{@render info(m.assistant_menu_rewrite_hint())}
			<MenuButton {open} dropdown align="right" width="196px" disabled={inherited}
				ariaLabel={`${m.assistant_menu_rewrite()}: ${rewriteLabels[rewrite]}`}
				onToggle={() => open = !open} onClose={() => open = false}>
				{#snippet trigger()}{rewriteLabels[rewrite]}<IconChevronDown />{/snippet}
				<div class="choices">
					{#each modes as mode}
						<button role="menuitemradio" aria-checked={rewrite === mode} onclick={() => {
							open = false;
							assistantSettings.setProjectOverride(projectId, { rewrite: mode });
						}}>
							{rewriteLabels[mode]}{#if rewrite === mode}<IconCheck />{/if}
						</button>
					{/each}
				</div>
			</MenuButton>
		</div>
		<div class="level" id="{id}-level">{m.assistant_menu_level()}</div>
		<Segmented sliding options={levels} value={local?.level ?? global.level} disabled={inherited}
			ariaLabelledBy="{id}-level" onChange={(level) => assistantSettings.setProjectOverride(projectId, { level })} />
	</div>
	{#if missingModel}<p>{m.settings_assistant_no_model_warning()}</p>{/if}
	<details bind:open={preparationOpen}>
		<summary>{m.settings_task_prep_title()}</summary>
		{#if preparationOpen}
			<TaskPreparationSettings {projectId} disabled={inherited} />
		{/if}
	</details>
	<button class="settings" onclick={onSettings}><IconSettings />{m.assistant_menu_settings()}<IconExternalLink /></button>
</div>

<style>
	details > summary {
		cursor: pointer;
		font-weight: 600;
	}
	details[open] > summary {
		margin-bottom: var(--space-2);
	}
	.assistant { padding: 4px 14px 8px; }
	.assistant.preparation-open {
		max-height: max(0px, calc(min(82vh, var(--anchored-space, 82vh)) - 56px));
		overflow-y: auto;
	}
	.field { display: flex; align-items: center; min-height: 42px; gap: 2px; }
	.field label { cursor: pointer; }
	.field :global(.switch-root), .field :global(.menu-button-container) { margin-inline-start: auto; }
	.field :global(.switch-track), .field :global(.switch-thumb) { border-radius: var(--radius-full); transition-duration: 180ms; }
	.field :global(.checked .switch-track) { background: var(--brand); border-color: var(--brand); }
	.field :global(.switch-root .switch-thumb) { background: var(--ink); }
	.controls { border-block: 1px solid var(--line); margin-block: 4px; padding: 6px 0 12px; }
	.inherited label, .inherited .field > span, .inherited .level { opacity: .65; cursor: default; }
	button { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); font: inherit; cursor: pointer; }
	button:hover, button:focus-visible { background: var(--bg-hover); color: var(--ink); }
	.info { padding: 3px; --icon-size: 16px; cursor: help; }
	.field :global(.menu-button) { justify-content: space-between; width: 161px; height: 32px; padding-inline: 6px; background: var(--bg-sunken); color: var(--ink); font-size: var(--text-label); --icon-size: 13px; }
	.field :global(.menu-button.active svg) { transform: rotate(180deg); }
	.choices { padding: 4px; }
	.choices button { width: 100%; justify-content: space-between; font-size: var(--text-label); }
	.choices :global(svg) { color: var(--brand-ink); }
	.level { margin: 8px 0 6px; color: var(--ink-muted); font-size: var(--text-label); }
	p { margin: 8px 0; color: var(--ink-muted); font-size: var(--text-label); }
	.settings { width: calc(100% + 16px); margin-inline: -8px; min-height: 36px; }
	.settings :global(svg:last-child) { margin-inline-start: auto; }
</style>
