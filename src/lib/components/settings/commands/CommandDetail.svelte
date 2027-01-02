<!-- Dettaglio del comando scelto: dove sta, come appare, cosa fa e come si usa. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { CommandManifestEntry, ComposerForm, ComposerLayout, ComposerZone } from '#lib/agent/commandCatalog/types.ts';
	import { itemsInZone, placementsFor } from '#lib/agent/commandCatalog/layout.ts';
	import { resolveCommandText } from '#lib/agent/commandCatalog/text.ts';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { IconArrowLeft, IconArrowRight, IconCheckbox, IconLock, IconType } from '#lib/icons.ts';
	import CommandIcon from './CommandIcon.svelte';
	import CopyButton from './CopyButton.svelte';
	import { ZONE_LABELS, slashName } from './commandText.ts';

	let { entry, layout, onToggle, onZone, onForm, onShift }: {
		entry: CommandManifestEntry;
		layout: ComposerLayout;
		onToggle: (id: string) => void;
		onZone: (id: string, zone: ComposerZone) => void;
		onForm: (id: string, form: ComposerForm) => void;
		onShift: (id: string, delta: -1 | 1) => void;
	} = $props();

	type Row = 'toolbar' | 'statusLine' | 'machine';

	const text = $derived(resolveCommandText(entry));
	const slash = $derived(slashName(entry));
	const placements = $derived(placementsFor(entry));
	const pin = $derived(layout.pinned.find((p) => p.id === entry.id));
	/** Il contesto in barra accende il bordo superiore: non ha un ordine fra i pulsanti. */
	const edge = $derived(entry.id === 'ctl.context' && pin?.zone === 'toolbar');
	const row = $derived<Row | undefined>(pin ? (pin.zone === 'right' ? 'toolbar' : pin.zone) : undefined);
	const rows = $derived(
		(['toolbar', 'statusLine', 'machine'] as const).filter((zone) => placements.some((p) => p.zone === zone))
	);
	const forms = $derived(pin ? placements.filter((p) => p.zone === pin.zone).map((p) => p.form) : []);
	const inBar = $derived(pin?.zone === 'toolbar' || pin?.zone === 'right');
	const siblings = $derived(pin ? itemsInZone(layout, pin.zone).filter((p) => p.id !== 'ctl.context') : []);
	const index = $derived(siblings.findIndex((p) => p.id === entry.id));

	const rowLabels: Record<Row, () => string> = {
		toolbar: m.stg_cmd_row_bar,
		statusLine: m.stg_cmd_row_status,
		machine: m.stg_cmd_row_machine
	};
	const originLabels = {
		omp: m.settings_commands_badge_origin_omp,
		studio: m.settings_commands_badge_origin_studio,
		control: m.settings_commands_badge_origin_control
	};
</script>

<article aria-label={text.title}>
	<header>
		<CommandIcon icon={entry.icon} />
		<h3>{text.title}</h3>
		{#if slash}<CopyButton text={slash} />{/if}
		{#if entry.locked}
			<span class="lock" title={m.settings_commands_locked_badge()}><IconLock /></span>
		{:else if placements.length}
			<button type="button" class={['ui-button', pin ? 'ui-button-ghost' : 'ui-button-primary']} onclick={() => onToggle(entry.id)}>
				{pin ? m.stg_cmd_remove() : m.stg_cmd_pin()}
			</button>
		{/if}
	</header>
	<p>{text.summary}</p>
	{#if entry.locked}<p class="note">{m.settings_commands_pin_switch_locked_desc()}</p>
	{:else if !placements.length}<p class="note">{m.l10n_cmp_commands_placement_unsupported()}</p>{/if}

	{#if pin && row}
		<div class="options">
			{#if rows.length > 1}
				<div class="option">
					<strong>{m.stg_cmd_row()}</strong>
					<Segmented boxed ariaLabel={m.stg_cmd_row()} value={row}
						options={rows.map((value) => ({ value, label: rowLabels[value]() }))}
						onChange={(zone) => onZone(entry.id, zone)} />
				</div>
			{/if}
			{#if inBar && placements.some((p) => p.zone === 'right')}
				<div class="option">
					<strong>{m.stg_cmd_align()}</strong>
					<Segmented boxed ariaLabel={m.stg_cmd_align()} value={pin.zone === 'right' ? 'right' : 'toolbar'}
						options={[
							{ value: 'toolbar' as const, label: m.stg_cmd_align_left(), leading: IconArrowLeft },
							{ value: 'right' as const, label: m.stg_cmd_zone_right(), leading: IconArrowRight }
						]}
						onChange={(zone) => onZone(entry.id, zone)} />
				</div>
			{/if}
			{#if forms.length > 1 && !edge}
				<div class="option">
					<strong>{m.stg_cmd_form()}</strong>
					<Segmented boxed ariaLabel={m.stg_cmd_form()} value={pin.form}
						options={[
							{ value: 'chip' as const, label: m.stg_cmd_form_chip(), leading: IconType },
							{ value: 'icon' as const, label: m.stg_cmd_form_icon(), leading: IconCheckbox }
						]}
						onChange={(form) => onForm(entry.id, form)} />
				</div>
			{/if}
			{#if !edge}
				<div class="option">
					<strong>{m.stg_cmd_position({ zone: ZONE_LABELS[pin.zone](), position: index + 1, total: siblings.length })}</strong>
					<span class="arrows">
						<button type="button" class="ui-button ui-button-ghost" disabled={index <= 0} aria-label={m.stg_cmd_move_before()} onclick={() => onShift(entry.id, -1)}><IconArrowLeft /></button>
						<button type="button" class="ui-button ui-button-ghost" disabled={index >= siblings.length - 1} aria-label={m.stg_cmd_move_after()} onclick={() => onShift(entry.id, 1)}><IconArrowRight /></button>
					</span>
				</div>
			{/if}
		</div>
	{/if}

	{#if slash && entry.argsHint}<code>{slash} {entry.argsHint}</code>{/if}
	{#if text.whenToUse}
		<h4>{m.settings_commands_when_to_use_title()}</h4>
		<p>{text.whenToUse}</p>
	{/if}
	{#if text.benefits.length}
		<h4>{m.settings_commands_benefits_title()}</h4>
		<ul>{#each text.benefits as benefit (benefit)}<li>{benefit}</li>{/each}</ul>
	{/if}
	{#if text.examples.length}
		<h4>{m.settings_commands_examples_title()}</h4>
		<ul>
			{#each text.examples as example (example.command)}
				<li><code>{example.command}</code>{#if example.note}<span class="note"> {example.note}</span>{/if}</li>
			{/each}
		</ul>
	{/if}
	<p class="note">{m.stg_cmd_origin({ origin: originLabels[entry.origin]() })}</p>
</article>

<style>
	article { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; padding-right: 6px; overflow-y: auto; }
	header { display: flex; align-items: center; gap: 8px; --icon-size: 15px; }
	header > :global(svg) { color: var(--brand-ink); }
	h3 { margin: 0 auto 0 0; font-size: var(--text-md); font-weight: 600; }
	h4 { margin: 4px 0 0; font-size: var(--text-label); font-weight: 600; }
	p, ul { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	ul { padding-left: 16px; }
	.lock { display: inline-flex; color: var(--ink-faint); }
	.note { color: var(--ink-faint); }
	.options { display: flex; flex-direction: column; gap: 6px; padding: 8px 0; border-block: 1px solid var(--line); }
	.option { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 32px; }
	.option strong { font-size: var(--text-label); font-weight: 600; }
	.arrows { display: flex; gap: 2px; }
	code { font-family: var(--font-mono); font-size: var(--text-caption); overflow-wrap: anywhere; }
</style>
