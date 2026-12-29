<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { ignoredFilesPreview } from '#lib/lanes/laneCleanup.ts';
	import { IconWarning } from '#lib/icons.ts';

	let { files, compact = false }: { files: readonly string[]; compact?: boolean } = $props();
	const ignored = $derived(ignoredFilesPreview(files));
</script>

<div class="branch-dialog-warn" role="alert">
	<IconWarning />
	<span>{m.lanestrip_delete_ignored_warning()}</span>
</div>
<ul class="ignored-files-list">
	{#each ignored.shown as file (file)}
		<li title={file}>{file}</li>
	{/each}
</ul>
{#if ignored.more > 0}
	<p class="branch-dialog-hint" class:compact>
		{m.lanestrip_delete_ignored_more({ count: ignored.more })}
	</p>
{/if}

<style>
	.branch-dialog-warn {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin: 0;
		color: var(--danger);
		font-size: var(--text-body);
	}

	.branch-dialog-warn :global(svg) {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
		margin-top: 2px;
	}

	.ignored-files-list {
		margin: 0;
		padding-left: 18px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}

	.branch-dialog-hint.compact {
		margin: 0;
		font-size: var(--text-caption);
		color: var(--ink-muted);
	}
</style>
