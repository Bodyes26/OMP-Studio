<script lang="ts">
	import { untrack, type Component } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeft, IconClose, IconRelated, IconSearch } from '#lib/icons.ts';
	import { RELATED_SECTIONS, SETTINGS_GROUPS, SETTINGS_SECTIONS, searchSections, type SettingsSection } from '#lib/settings/navigation.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { doctorStore } from '#lib/stores/doctor.svelte.ts';
	import { IS_MAC } from '#lib/utils/platform.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import StoneCanvas from '../updates/StoneCanvas.svelte';
	import RolesTab from '../models/RolesTab.svelte';
	import ProvidersTab from '../models/ProvidersTab.svelte';
	import FreeModelsTab from '../freeModels/FreeModelsTab.svelte';
	import GeneralSection from './GeneralSection.svelte';
	import AppearanceSection from './AppearanceSection.svelte';
	import NotificationsSection from './NotificationsSection.svelte';
	import CaptureSection from './CaptureSection.svelte';
	import ChatSection from './ChatSection.svelte';
	import AssistantSection from './AssistantSection.svelte';
	import CommandsSection from './CommandsSection.svelte';
	import SuggestionsSection from './SuggestionsSection.svelte';
	import TasksSection from './TasksSection.svelte';
	import WorkspaceSection from './WorkspaceSection.svelte';
	import ProjectBarSection from './ProjectBarSection.svelte';
	import GithubSection from './GithubSection.svelte';
	import DevicesSection from './devices/DevicesSection.svelte';
	import PairRequestDialog from './devices/PairRequestDialog.svelte';
	import AgentAccessSection from './AgentAccessSection.svelte';
	import UpdatesSection from './UpdatesSection.svelte';
	import BackgroundJobsSection from './BackgroundJobsSection.svelte';
	import StatsSection from './StatsSection.svelte';
	import DoctorSection from './DoctorSection.svelte';
	import { GROUP_LABELS, SECTION_META } from './sectionMeta.ts';

	// Ogni pagina ha prop sue: il tipo generico basta a montarle tutte.
	// svelte-check ignora i props qui, quindi la conformita' la tiene il compilatore Svelte.
	const PAGES = {
		roles: RolesTab,
		providers: ProvidersTab,
		free: FreeModelsTab,
		general: GeneralSection,
		appearance: AppearanceSection,
		notifications: NotificationsSection,
		capture: CaptureSection,
		chat: ChatSection,
		assistant: AssistantSection,
		commands: CommandsSection,
		suggestions: SuggestionsSection,
		tasks: TasksSection,
		workspace: WorkspaceSection,
		projectBar: ProjectBarSection,
		github: GithubSection,
		devices: DevicesSection,
		agentAccess: AgentAccessSection,
		updates: UpdatesSection,
		backgroundJobs: BackgroundJobsSection,
		stats: StatsSection,
		doctor: DoctorSection
	} satisfies Record<SettingsSection, Component<any>>;

	const section = $derived(settingsStore.section);
	const Page = $derived(PAGES[section]);
	const usesModels = $derived(section === 'roles' || section === 'providers');

	let query = $state('');
	let searchEl = $state<HTMLInputElement | null>(null);
	let pageEl = $state<HTMLElement | null>(null);
	const searchable = SETTINGS_SECTIONS.map((id) => ({
		id,
		label: SECTION_META[id].label(),
		keywords: SECTION_META[id].keywords()
	}));
	const results = $derived(searchSections(query, searchable));

	// Solo un numero dice che una pagina ha qualcosa da sistemare.
	const counts = $derived.by((): Partial<Record<SettingsSection, { value: number; detail: string }>> => ({
		...(modelSettingsStore.attentionLevel === 'warn'
			? { roles: { value: modelSettingsStore.attentionCount, detail: modelSettingsStore.attentionTooltip || m.settings_models_attention_fallback() } }
			: {}),
		...(doctorStore.issuesCount > 0
			? { doctor: { value: doctorStore.issuesCount, detail: m.settings_doctor_issues_detected({ count: doctorStore.issuesCount }) } }
			: {})
	}));

	let showDiscardConfirm = $state(false);

	function go(next: SettingsSection): void {
		query = '';
		settingsStore.openSection(next);
	}

	function requestClose(): void {
		// Esc toglie prima la ricerca e il referto, poi chiude la finestra.
		if (query) {
			query = '';
		} else if (modelSettingsStore.hasUnsavedChanges) {
			showDiscardConfirm = true;
		} else {
			forceClose();
		}
	}

	function forceClose(): void {
		showDiscardConfirm = false;
		modelSettingsStore.resetDraft();
		modelSettingsStore.closeModal();
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (!settingsStore.open || event.altKey || event.shiftKey || !(IS_MAC ? event.metaKey : event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
		event.preventDefault();
		event.stopPropagation();
		searchEl?.focus();
		searchEl?.select();
	}

	$effect(() => {
		void section;
		pageEl?.scrollTo({ top: 0 });
	});

	// Ruoli e Provider si aprono anche dal menu, senza passare da `openModal()`.
	$effect(() => {
		if (!settingsStore.open || !usesModels) return;
		void modelSettingsStore.projectPath;
		untrack(() => {
			void modelSettingsStore.ensureLoaded();
			void modelSettingsStore.refreshForPanel();
		});
	});
</script>

<svelte:window onkeydowncapture={handleKeydown} />

{#snippet navItem(id: SettingsSection)}
	{@const meta = SECTION_META[id]}
	{@const count = counts[id]}
	<Tooltip text={count?.detail} placement="bottom" disabled={!count}>
		<button
			type="button"
			class="nav-item"
			class:active={section === id}
			aria-current={section === id ? 'page' : undefined}
			onclick={() => go(id)}
		>
			<meta.icon />
			<span>{meta.label()}</span>
			{#if count}<span class="ui-count attention">{count.value}</span>{/if}
		</button>
	</Tooltip>
{/snippet}

<Dialog
	open={settingsStore.open}
	ariaLabel={m.ui_settingsmodal_impostazioni_d713()}
	onClose={requestClose}
	size="wide"
	flush
	initialFocus=".nav-item.active"
>
	{#snippet header()}
		<header class="top">
			<span class="stone">
				<StoneCanvas state={{ layout: 'start', text: '', from: '', accent: false, fill: 0, dim: false }} />
			</span>
			<h1>{m.ui_settingsmodal_impostazioni_d713()}</h1>
			<button type="button" class="icon-button" aria-label={m.stg_back()} disabled={!settingsStore.canGoBack} onclick={() => settingsStore.back()}>
				<IconArrowLeft />
			</button>
			<label class="search">
				<IconSearch />
				<input
					bind:this={searchEl}
					bind:value={query}
					type="text"
					placeholder={m.stg_search()}
					aria-label={m.stg_search()}
					autocomplete="off"
					spellcheck="false"
					onkeydown={(event) => { if (event.key === 'Enter' && results[0]) go(results[0]); }}
				/>
				{#if query}
					<button type="button" class="icon-button small" aria-label={m.stg_search_clear()} onclick={() => { query = ''; searchEl?.focus(); }}><IconClose /></button>
				{:else}
					<kbd>{IS_MAC ? '⌘' : 'Ctrl'} K</kbd>
				{/if}
			</label>
			<button type="button" class="icon-button" aria-label={m.common_close()} onclick={requestClose}><IconClose /></button>
		</header>
	{/snippet}

	<div class="layout">
		<nav aria-label={m.ui_settingsmodal_sezioni_impostazioni_7e84()}>
			{#if query.trim()}
				<span class="nav-heading" role="status">{m.stg_results({ count: results.length })}</span>
				{#each results as id (id)}{@render navItem(id)}{:else}<p class="empty">{m.stg_no_results()}</p>{/each}
			{:else}
				{#each SETTINGS_GROUPS as group (group.id)}
					<span class="nav-heading">{GROUP_LABELS[group.id]()}</span>
					{#each group.sections as id (id)}{@render navItem(id)}{/each}
				{/each}
			{/if}
		</nav>

		<div class="main">
			<div class="scroll" bind:this={pageEl}>
				{#if usesModels && modelSettingsStore.loading}
					<div class="loading"><StatusMark status="running" /><span>{m.ui_settingsmodal_caricamento_configurazione_modelli_omp_71c9()}</span></div>
				{:else}
					{#key section}
						<div class="rv-blur page"><Page /></div>
					{/key}
					<footer class="related">
						<IconRelated />
						<span>{m.stg_related()}</span>
						{#each RELATED_SECTIONS[section] as id (id)}
							<button type="button" onclick={() => go(id)}>{SECTION_META[id].label()}</button>
						{/each}
					</footer>
				{/if}
			</div>
			{#if usesModels && modelSettingsStore.hasUnsavedChanges}
				<div class="draft">
					<span>{m.settings_models_unsaved_changes()}</span>
					<button type="button" class="ui-button ui-button-secondary" disabled={modelSettingsStore.saving} onclick={() => modelSettingsStore.resetDraft()}>{m.settings_models_reset_draft()}</button>
					<button type="button" class="ui-button ui-button-primary" disabled={modelSettingsStore.saving} onclick={() => void modelSettingsStore.saveConfig()}>{m.ui_settingsmodal_salva_modifiche_891d()}</button>
				</div>
			{/if}
		</div>
	</div>

	{#snippet outside()}
		<!-- Le richieste di abbinamento riguardano tutta l'app, non solo Dispositivi (R-MI-54). -->
		<PairRequestDialog />
		<Dialog open={showDiscardConfirm} title={m.settings_models_discard_title()} onClose={() => (showDiscardConfirm = false)} initialFocus=".discard-keep">
			<p>{m.ui_settingsmodal_hai_apportato_modifiche_alla_configurazione_dei_modelli_171d()}</p>
			{#snippet footer()}
				<button type="button" class="ui-button ui-button-secondary discard-keep" onclick={() => (showDiscardConfirm = false)}>{m.settings_models_keep_editing()}</button>
				<button type="button" class="ui-button ui-button-danger" onclick={forceClose}>{m.ui_settingsmodal_scarta_e_chiudi_3a7c()}</button>
			{/snippet}
		</Dialog>
	{/snippet}
</Dialog>

<style>
	.top { display: flex; align-items: center; gap: 10px; flex: none; height: 65px; padding: 0 14px; box-sizing: border-box; border-bottom: 1px solid var(--line); }
	.stone { position: relative; flex: none; width: 52px; height: 48px; }
	h1 { margin: 0 4px 0 0; font-size: 17px; font-weight: 600; letter-spacing: -0.02em; }
	.icon-button { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); cursor: pointer; }
	.icon-button:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
	.icon-button:disabled { opacity: 0.35; cursor: default; }
	.icon-button.small { width: 22px; height: 22px; --icon-size: 12px; }
	.search { display: flex; align-items: center; gap: 8px; width: 264px; height: 32px; margin-left: auto; padding: 0 8px 0 10px; box-sizing: border-box; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--bg-sunken); color: var(--ink-muted); }
	.search:focus-within { border-color: var(--brand-ink); }
	.search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: none; color: var(--ink); font: inherit; font-size: var(--text-body); }
	.search input::placeholder { color: var(--ink-muted); }
	kbd { font-family: var(--font-mono); font-size: var(--text-caption); color: var(--ink-muted); }

	.layout { display: flex; flex: 1; min-height: 0; }
	nav { display: flex; flex-direction: column; flex: none; width: 235px; padding: 8px 11px 20px; box-sizing: border-box; border-right: 1px solid var(--line); background: var(--bg-raised); overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
	nav > :global(.tooltip-wrapper) { display: flex; flex: none; }
	.nav-heading { flex: none; margin: 17px 9px 5px; color: var(--ink-faint); font-size: var(--text-group-label); font-weight: 600; letter-spacing: 0.05em; text-transform: uppercase; }
	.nav-heading:first-child { margin-top: 7px; }
	.nav-item { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; min-height: 29px; padding: 5px 9px; border: 0; border-radius: var(--radius-md); background: transparent; color: var(--ink-muted); font: inherit; font-size: var(--text-body); font-weight: 450; text-align: left; cursor: pointer; }
	.nav-item > span:not(.ui-count) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.nav-item:hover { background: var(--bg-hover); color: var(--ink); }
	.nav-item:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	.nav-item.active { background: color-mix(in srgb, var(--brand-ink) 12%, transparent); color: var(--ink); font-weight: 550; }
	.nav-item.active > :global(svg) { color: var(--brand-ink); }
	.empty { margin: 4px 9px; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }

	.main { display: flex; flex-direction: column; flex: 1; min-width: 0; }
	.scroll { flex: 1; min-height: 0; padding: 26px 32px 32px; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
	.page { --dur: var(--dur-move); --blur: 3px; }
	.loading { display: flex; align-items: center; justify-content: center; gap: var(--space-2); height: 100%; color: var(--ink-muted); font-size: var(--text-label); }
	.related { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; margin-top: 24px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: var(--text-label); --icon-size: 13px; }
	.related > :global(svg) { margin-right: -7px; }
	.related button { padding: 0; border: 0; background: none; color: var(--brand-ink); font: inherit; cursor: pointer; }
	.related button:hover { text-decoration: underline; text-underline-offset: 3px; }
	.draft { display: flex; align-items: center; gap: var(--space-2); padding: 10px 32px; border-top: 1px solid var(--line); background: var(--bg-raised); font-size: var(--text-label); }
	.draft span { flex: 1; }
</style>
