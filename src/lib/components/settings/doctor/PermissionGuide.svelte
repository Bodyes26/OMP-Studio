<!-- Guida passo a passo per concedere un permesso di macOS. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeft, IconWarning } from '#lib/icons.ts';
	import type { PermissionMeta } from './permissions.ts';

	let { items, step, opened, busy, onStep, onBack, onClose, onRestart }: {
		items: PermissionMeta[];
		step: number;
		/** Il pannello di Sistema del permesso corrente e' gia' stato aperto. */
		opened: boolean;
		/** C'e' un agente al lavoro: il riavvio ora lo interromperebbe. */
		busy: boolean;
		onStep: () => void;
		onBack: () => void;
		onClose: () => void;
		onRestart: () => void;
	} = $props();

	const current = $derived(items[Math.min(step, items.length - 1)]);
</script>

<div class="guide">
	<div class="bar">
		<button type="button" class="back" onclick={onBack}><IconArrowLeft />{m.stg_dr_guide_back()}</button>
		<h3>{m.stg_dr_guide_title()}</h3>
	</div>
	{#if step >= items.length}
		<div class="body">
			<h4>{m.stg_dr_guide_restart_title()}</h4>
			<p>{m.stg_dr_guide_restart_text({ what: items.some((item) => item.restart) ? (items.length > 1 ? m.stg_dr_guide_restart_what_many() : m.stg_dr_guide_restart_what_one()) : m.stg_dr_guide_step_confirm() })}</p>
			{#if busy}<p class="warn"><IconWarning />{m.stg_dr_restart_busy()}</p>{/if}
			<div class="actions">
				<button type="button" class="ui-button ui-button-secondary" onclick={onClose}>{m.stg_dr_guide_later()}</button>
				<button type="button" class="ui-button ui-button-primary" onclick={onRestart}>{m.stg_dr_restart()}</button>
			</div>
		</div>
	{:else}
		{@const item = current}
		{@const Icon = item.icon}
		<div class="body">
			<div class="title"><Icon /><h4>{item.label()}</h4></div>
			<p>{item.detail('denied')}</p>
			{#if item.id === 'disk'}
				<p class="warn"><IconWarning />{m.stg_dr_guide_disk_warn()}</p>
			{/if}
			<ol class="howto">
				<li>{m.stg_dr_guide_step_system()}</li>
				<li>{item.id === 'disk' ? m.stg_dr_guide_step_switch_disk() : m.stg_dr_guide_step_switch()}</li>
				<li>{m.stg_dr_guide_step_confirm()}</li>
			</ol>
			<div class="actions">
				<button type="button" class="ui-button ui-button-primary" onclick={onStep}>{opened ? m.stg_dr_guide_next() : m.stg_dr_guide_open()}</button>
				<button type="button" class="ui-button ui-button-secondary" onclick={onStep}>{m.stg_dr_guide_skip()}</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.guide { border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-raised); overflow: hidden; }
	.bar { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
	h3, h4 { margin: 0; font-weight: 600; }
	h3 { font-size: var(--text-md); }
	h4 { font-size: var(--text-md); }
	.back { display: inline-flex; align-items: center; gap: 5px; padding: 4px 2px; border: 0; background: none; color: var(--ink-muted); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 13px; }
	.back:hover { color: var(--ink); }
	.body { display: flex; flex-direction: column; gap: 10px; padding: 16px; }
	p { margin: 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.title { display: flex; align-items: center; gap: 8px; --icon-size: 16px; color: var(--brand-ink); }
	.title h4 { color: var(--ink); }
	.warn { display: flex; align-items: flex-start; gap: 7px; padding: 8px 10px; border-radius: var(--radius-md); background: color-mix(in oklab, var(--warn) 10%, transparent); color: var(--warn); --icon-size: 15px; }
	.howto { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; font-size: var(--text-label); }
	.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
</style>
