<!-- Esito complessivo in testa a Studio Doctor, con il rimedio principale. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconDownload, IconRefresh, IconWarning } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { getDoctorCheckName } from '../doctorI18n.ts';
	import type { DoctorItem } from '#lib/stores/doctor.svelte.ts';

	let {
		tone, ompMissing, failingProvider, missingNames, restarting, busy, when, onRun,
		onInstall, onFix, onSkip, onProviders, onAsk, onRestart
	}: {
		tone: 'ok' | 'warn' | 'bad' | 'run';
		ompMissing: boolean;
		failingProvider: DoctorItem | undefined;
		missingNames: string[];
		restarting: boolean;
		busy: boolean;
		when: string;
		onRun: () => void;
		onInstall: () => void;
		onFix: () => void;
		onSkip: () => void;
		onProviders: () => void;
		onAsk: () => void;
		onRestart: () => void;
	} = $props();
</script>

{#if tone === 'run'}
	<div class="top run">
		<span class="mark"><StatusMark status="running" /></span>
		<div><h3>{m.stg_dr_checking()}</h3><p>{m.stg_dr_checking_desc()}</p></div>
	</div>
{:else if restarting}
	<div class="top warn">
		<span class="mark"><IconWarning /></span>
		<div>
			<h3>{m.stg_dr_perm_restart_title()}</h3>
			<p>{m.stg_dr_perm_restart_desc()}</p>
			{#if busy}<p>{m.stg_dr_restart_busy()}</p>{/if}
			<div class="actions"><button type="button" class="primary" onclick={onRestart}>{m.stg_dr_restart()}</button></div>
		</div>
	</div>
{:else if ompMissing}
	<div class="top bad">
		<span class="mark"><IconWarning /></span>
		<div>
			<h3>{m.stg_dr_omp_title()}</h3>
			<p>{m.stg_dr_omp_desc()}</p>
			<div class="actions">
				<button type="button" class="primary" onclick={onInstall}><IconDownload /> {m.stg_dr_omp_install()}</button>
				<button type="button" onclick={onRun}>{m.stg_dr_recheck()}</button>
			</div>
		</div>
	</div>
{:else if failingProvider}
	<div class="top bad">
		<span class="mark"><IconWarning /></span>
		<div>
			<h3>{m.stg_dr_provider_title({ name: getDoctorCheckName(failingProvider) })}</h3>
			<p>{m.stg_dr_provider_desc()}</p>
			<div class="actions">
				<button type="button" class="primary" onclick={onRun}><IconRefresh /> {m.settings_doctor_run()}</button>
				<button type="button" onclick={onProviders}>{m.stg_dr_open_providers()}</button>
				<button type="button" onclick={onAsk}>{m.stg_dr_ask_agent()}</button>
			</div>
		</div>
	</div>
{:else if missingNames.length > 0}
	<div class="top warn">
		<span class="mark"><IconWarning /></span>
		<div>
			<h3>{missingNames.length > 1 ? m.stg_dr_perm_title_two() : m.stg_dr_perm_title_one()}</h3>
			<p>{m.stg_dr_perm_missing_names({ names: missingNames.join(', ').toLocaleLowerCase() })} {m.stg_dr_perm_desc()}</p>
			<div class="actions">
				<button type="button" class="primary" onclick={onFix}>{m.stg_dr_perm_fix()}</button>
				<button type="button" onclick={onSkip}>{m.stg_dr_perm_skip()}</button>
			</div>
		</div>
	</div>
{:else if tone === 'ok'}
	<div class="top ok">
		<span class="mark"><StatusMark status="completed" /></span>
		<div><h3>{m.stg_dr_all_ok()}</h3><p>{m.stg_dr_all_ok_desc({ when })}</p></div>
	</div>
{:else}
	<div class="top warn">
		<span class="mark"><StatusMark status="attention" active={false} /></span>
		<div><h3>{m.settings_doctor_status_warn()}</h3><p>{m.settings_doctor_item_warn()}</p></div>
	</div>
{/if}

<style>
	.top { display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px; border-radius: var(--radius-lg); border: 1px solid var(--line); background: var(--bg-raised); }
	.top.ok { border-color: color-mix(in oklab, var(--success) 35%, var(--line)); }
	.top.warn { border-color: color-mix(in oklab, var(--warn) 35%, var(--line)); }
	.top.bad { border-color: color-mix(in oklab, var(--danger) 40%, var(--line)); }
	.mark { display: inline-flex; flex: none; margin-top: 2px; color: var(--ink-muted); --icon-size: 18px; }
	.top.warn .mark { color: var(--warn); }
	.top.bad .mark { color: var(--danger); }
	h3 { margin: 0; font-size: var(--text-md); font-weight: 600; }
	p { margin: 4px 0 0; color: var(--ink-muted); font-size: var(--text-label); line-height: 1.5; }
	.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
	button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); background: transparent; color: var(--ink); font: inherit; font-size: var(--text-label); cursor: pointer; --icon-size: 14px; }
	button:hover { background: var(--bg-hover); }
	button:focus-visible { outline: none; box-shadow: var(--focus-wash); }
	button.primary { border-color: var(--brand-ink); background: var(--brand-ink); color: var(--bg-sunken); font-weight: 600; }
</style>
