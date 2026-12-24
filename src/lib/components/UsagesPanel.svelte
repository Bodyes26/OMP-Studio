<script lang="ts">
	// Risultati di «Trova usi» (EDC-004) al posto dell'albero: file che
	// contengono il nome, per cartella. Dichiara sempre che e' ricerca nel testo.
	import { m } from '#lib/paraglide/messages.js';
	import { IconArrowLeft, IconClose } from '#lib/icons.ts';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import type { UsageSearch } from '#lib/editor/symbolUsages.svelte.ts';

	let {
		search,
		onOpen,
		onClose
	}: { search: UsageSearch; onOpen: (path: string, line: number) => void; onClose: () => void } = $props();

	const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

	/** Il nome cercato, come parola intera, evidenziato nella riga. */
	function segments(text: string): { text: string; match: boolean }[] {
		const line = text.trim();
		const escaped = search.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return line
			.split(new RegExp(`(?<![\\p{L}\\p{N}_])(${escaped})(?![\\p{L}\\p{N}_])`, 'u'))
			.map((part, index) => ({ text: part, match: index % 2 === 1 }));
	}
</script>

<section class="usages" aria-label={m.usages_title({ name: search.name })}>
	<header>
		<h3>{m.usages_title({ name: search.name })}</h3>
		<Tooltip text={m.usages_close()} placement="bottom">
			<button type="button" class="close" aria-label={m.usages_close()} onclick={onClose}><IconClose /></button>
		</Tooltip>
	</header>
	{#if search.origin}
		{@const origin = search.origin}
		<button type="button" class="back" onclick={() => onOpen(origin.path, origin.line)}>
			<IconArrowLeft aria-hidden="true" />
			<span>{m.usages_back({ file: fileName(origin.path), line: origin.line })}</span>
		</button>
	{/if}
	<div class="summary" role="status">
		{#if search.status === 'running'}
			<StatusMark status="running" /> {m.usages_running()}
		{:else if search.status === 'error'}
			{m.usages_error({ error: search.error ?? '' })}
		{:else if search.total === 0}
			{m.usages_empty()}
			{#if search.incomplete}<br />{m.usages_incomplete()}{:else if search.truncated}<br />{m.usages_truncated({ count: search.total })}{/if}
		{:else}
			{m.usages_summary({ count: search.total, files: search.files })}
			{#if search.incomplete}<br />{m.usages_incomplete()}{:else if search.truncated}<br />{m.usages_truncated({ count: search.total })}{/if}
		{/if}
	</div>

	<div class="results">
		{#each search.folders as folder (folder.folder)}
			<h4>{folder.folder || m.usages_root()}</h4>
			{#each folder.files as file (file.path)}
				<div class="file">{file.name} <span class="count">{file.usages.length}</span></div>
				{#each file.usages as usage (usage.line)}
					<button type="button" class="usage" title={`${usage.path}:${usage.line}`} onclick={() => onOpen(usage.path, usage.line)}>
						<span class="line">{usage.line}</span>
						<span class="text">{#each segments(usage.text) as part, i (i)}{#if part.match}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
					</button>
				{/each}
			{/each}
		{/each}
	</div>
</section>

<style>
	.usages {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		height: 100%;
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-2) 0 var(--space-3);
	}

	h3 {
		min-width: 0;
		margin: 0;
		font-size: var(--text-body);
		font-weight: 560;
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	button {
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	button:hover {
		background: var(--bg-hover);
	}

	button:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}

	.close {
		--icon-size: 14px;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border-radius: var(--radius-sm);
		color: var(--ink-faint);
	}

	.back {
		--icon-size: 14px;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 28px;
		padding: 0 var(--space-3);
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}

	.back span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.summary {
		padding: var(--space-1) var(--space-3) var(--space-2);
		border-bottom: 1px solid var(--line);
		color: var(--ink-muted);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}

	.results {
		flex: 1;
		min-height: 0;
		overflow: hidden auto;
		padding-bottom: var(--space-3);
	}

	h4 {
		margin: var(--space-3) 0 var(--space-1);
		padding: 0 var(--space-3);
		color: var(--ink-faint);
		font-size: var(--text-meta);
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.file {
		padding: 2px var(--space-3);
		color: var(--ink);
		font-size: var(--text-body);
		overflow-wrap: anywhere;
	}

	.count {
		color: var(--ink-faint);
		font-size: var(--text-meta);
	}

	.usage {
		display: flex;
		gap: var(--space-2);
		width: 100%;
		min-height: 24px;
		padding: 2px var(--space-3) 2px var(--space-4);
		font-family: var(--font-mono);
		font-size: var(--text-meta);
	}

	.line {
		flex: none;
		min-width: 3ch;
		color: var(--ink-faint);
		text-align: right;
	}

	.text {
		min-width: 0;
		overflow: hidden;
		color: var(--ink-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	mark {
		background: transparent;
		color: var(--ink);
		font-weight: 700;
	}
</style>
