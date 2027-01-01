<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import BrowserPathView from '#lib/agent/components/BrowserPathView.svelte';
	import type { BrowserWorkspace } from './browserWorkspace.svelte.ts';
	const modes = ['board', 'browser', 'both'] as const;

	let { workspace, children }: {
		workspace?: BrowserWorkspace;
		children: Snippet<[boolean]>;
	} = $props();
	const mode = $derived(workspace?.latest ? workspace.mode : 'board');
</script>

<div class="workspace">
	{#if workspace?.latest}
		<div class="modes" role="group" aria-label={m.design_title()}>
			{#each modes as option}
				<button type="button" class="ui-button ui-button-ghost" aria-pressed={mode === option}
					onclick={() => { if (workspace) workspace.mode = option; }}>
					{option === 'board' ? m.bpath_board() : option === 'browser' ? m.bpath_title() : m.design_beside()}
				</button>
			{/each}
		</div>
	{/if}
	<div class="panes" class:both={mode === 'both'}>
		<div class="board" hidden={mode === 'browser'}>
			{@render children(mode !== 'browser')}
		</div>
		{#if workspace && mode !== 'board' && workspace.path}
			{@const source = workspace}
			<div class="browser">
				{#key source}
					<BrowserPathView path={workspace.path} onReport={source.report} onRepeat={source.repeat}
						onClose={() => source.mode = 'board'} embedded
						following={!source.pinned} stepId={source.stepId}
						onFollow={() => { source.stepId = undefined; source.pinned = null; }}
						onPause={(id) => { source.pinned ??= source.latest; source.stepId = id; }} />
				{/key}
			</div>
		{/if}
	</div>
</div>

<style>
	.workspace { display: flex; flex-direction: column; height: 100%; container-type: inline-size; }
	.modes { display: flex; flex-wrap: wrap; gap: var(--space-1); padding: var(--space-1); border-bottom: 1px solid var(--line); }
	.modes [aria-pressed='true'] { background: var(--bg-active); color: var(--ink); }
	.panes { flex: 1; min-height: 0; display: flex; }
	.board, .browser { flex: 1; min-width: 0; min-height: 0; }
	.browser { container-type: inline-size; }
	.both .browser { border-left: 1px solid var(--line); }
	@container (max-width: 780px) {
		.both { flex-direction: column; }
		.both .browser { border-left: none; border-top: 1px solid var(--line); }
	}
</style>
