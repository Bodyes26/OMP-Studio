<!-- I controlli di un gruppo: segno, nome, valore e consiglio. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import { getDoctorCheckName, getDoctorCheckRecommendation, getDoctorCheckValue } from '../doctorI18n.ts';
	import type { DoctorItem } from '#lib/stores/doctor.svelte.ts';

	let { items }: { items: DoctorItem[] } = $props();
</script>

<dl class="checks">
	{#each items as item (item.id)}
		<div class="row" class:bad={item.status !== 'ok'}>
			<dt>
				<StatusMark
					status={item.status === 'ok' ? 'completed' : item.status === 'warn' ? 'attention' : 'failed'}
					active={false}
					label={item.status === 'ok' ? m.settings_doctor_item_ok() : item.status === 'warn' ? m.settings_doctor_item_warn() : m.settings_doctor_item_error()}
				/>
				<span>{getDoctorCheckName(item)}</span>
			</dt>
			<dd class="value">{getDoctorCheckValue(item)}</dd>
			{#if item.recommendation && item.status !== 'ok'}
				<dd class="rec">{getDoctorCheckRecommendation(item)}</dd>
			{/if}
		</div>
	{/each}
</dl>

<style>
	.checks { display: flex; flex-direction: column; margin: 0; }
	.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 9px 0; border-bottom: 1px solid var(--line); }
	.row:last-child { border-bottom: 0; }
	dt { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: var(--text-label); }
	.value { margin: 0; text-align: right; font-family: var(--font-mono); font-size: var(--text-caption); color: var(--ink-muted); overflow-wrap: anywhere; }
	.bad .value { color: var(--ink); }
	.rec { grid-column: 1 / -1; margin: 0; color: var(--warn); font-size: var(--text-caption); line-height: 1.45; }
	.row.bad .rec { color: var(--danger); }
</style>
