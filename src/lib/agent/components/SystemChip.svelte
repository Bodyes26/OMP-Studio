<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Riga singola per messaggi di sistema senza tessera propria.
	// Linguaggio v2: traccia leggera (--text-trace, --ink-muted, icona 14px, chevron espandibile).
	import type { SystemChipEntry } from '../session.svelte';
	import OutputBlock from '../tools/parts/OutputBlock.svelte';
	import { IconChevronRight, IconInfo } from '#lib/icons.ts';

	let { entry, fresh = false }: { entry: SystemChipEntry; fresh?: boolean } = $props();

	let expanded = $state(false);

	const hasBody = $derived(Boolean(entry.body && entry.body.trim().length > 0));

	const bodyPreview = $derived(
		entry.body ? entry.body.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
	);
</script>

<div
	class="system-chip-row agent-trace-row"
	class:rv-blur={fresh}
	class:internal={entry.internal}
	style={fresh ? '--dur: 400ms; --blur: 4px;' : undefined}
>
	{#if hasBody}
		<button
			type="button"
			class="chip-toggle agent-trace-btn"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
			title={expanded ? m.ui_systemchip_comprimi_messaggio_di_sistema_175d() : m.ui_systemchip_espandi_messaggio_di_sistema_b95f()}
		>
			<span class="chevron agent-trace-chevron" class:expanded aria-hidden="true">
				<IconChevronRight />
			</span>
			<span class="title" title={entry.title}>{entry.title}</span>
			{#if entry.internal}
				<span class="internal-tag" title={m.ui_systemchip_messaggio_di_sistema_interno_nascosto_di_default_4677()}>{m.l10n_agentcmp_system_chip_internal_tag()}</span>
			{/if}
			{#if !expanded && bodyPreview}
				<span class="preview">· {bodyPreview}</span>
			{/if}
		</button>
	{:else}
		<div class="chip-static agent-trace-static">
			<span class="static-icon agent-trace-icon" aria-hidden="true">
				<IconInfo />
			</span>
			<span class="title" title={entry.title}>{entry.title}</span>
			{#if entry.internal}
				<span class="internal-tag" title={m.ui_systemchip_messaggio_di_sistema_interno_nascosto_di_default_4677()}>{m.l10n_agentcmp_system_chip_internal_tag()}</span>
			{/if}
		</div>
	{/if}

	{#if hasBody && expanded}
		<div class="chip-body rv-blur" style="--dur: 200ms; --blur: 2px;">
			<OutputBlock text={entry.body} label={m.ui_systemchip_messaggio_19f2()} />
		</div>
	{/if}
</div>

<style>
	.chip-toggle {
		display: flex;
		width: 100%;
	}

	.title {
		color: var(--ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 0 1 auto;
		min-width: 0;
	}

	.preview {
		min-width: 0;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-faint);
	}

	.internal-tag {
		font-size: var(--text-caption);
		line-height: 1.2;
		padding: 0 4px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--line);
		color: var(--ink-faint);
		background: var(--bg-sunken);
		user-select: none;
		flex-shrink: 0;
	}

	.chip-body {
		margin-top: 2px;
		border-left: 1px solid var(--line);
		margin-left: 3px;
		padding-left: 10px;
	}
</style>
