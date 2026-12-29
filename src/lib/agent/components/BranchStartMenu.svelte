<!--
	«Parte da main» nel composer della scheda nuovo ramo (RAM-029): l'unica cosa
	in piu' rispetto alla chat normale. Scegliere la base e' facoltativo.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { IconCheck, IconChevronDown, IconGitBranch, IconLab } from '#lib/icons.ts';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import { branchDrafts, type BranchDraft } from '#lib/lanes/branchDrafts.svelte.ts';
	import { discardBranchDraft } from '#lib/lanes/branchDraftLaunch.ts';
	import { startPrototype } from '#lib/lanes/laneActions.ts';
	import { branchStore } from '#lib/stores/branches.svelte.ts';
	import type { Project } from '#lib/stores/projects.svelte.ts';

	let { project, draft, open, onToggle, onClose }: {
		project: Project;
		draft: BranchDraft;
		open: boolean;
		onToggle: () => void;
		onClose: () => void;
	} = $props();

	const overview = $derived(branchStore.overviewFor(project));
	const primary = $derived(overview?.primaryBranch ?? 'main');
	const current = $derived(draft.base ?? primary);
	const bases = $derived([
		primary,
		...(overview?.branches ?? [])
			.filter((branch) => branch.name !== primary)
			.sort((a, b) => b.committerDate - a.committerDate)
			.slice(0, 8)
			.map((branch) => branch.name)
	]);

	function pick(base: string) {
		branchDrafts.setBase(project.id, base === primary ? null : base);
		onClose();
	}

	async function prototype() {
		onClose();
		await discardBranchDraft(project);
		startPrototype(project);
	}
</script>

<MenuButton
	{open}
	title={m.branch_draft_base_title()}
	ariaLabel={m.branch_draft_base({ base: current })}
	width="min(280px, calc(100vw - 16px))"
	disabled={draft.creating}
	{onToggle}
	{onClose}
>
	{#snippet trigger()}
		<span class="base"><IconGitBranch /><span>{m.branch_draft_base({ base: current })}</span><IconChevronDown /></span>
	{/snippet}
	{#snippet children()}
		<div class="items">
			{#each bases as base (base)}
				<button type="button" role="menuitemradio" class="ui-press" aria-checked={base === current} onclick={() => pick(base)}>
					<span class="name">{base}</span>
					{#if base === current}<IconCheck />{/if}
				</button>
			{/each}
			<div class="rule"></div>
			<button type="button" role="menuitem" class="ui-press" onclick={() => { onClose(); branchDrafts.panelRequest = project.id; }}>
				<IconGitBranch /><span class="name">{m.branch_draft_open_existing()}</span>
			</button>
			<button type="button" role="menuitem" class="ui-press" onclick={() => void prototype()}>
				<IconLab /><span class="name">{m.branch_draft_prototype()}</span>
			</button>
		</div>
	{/snippet}
</MenuButton>

<style>
	.base {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 220px;
		font-size: var(--text-label);
		color: var(--ink-muted);
		white-space: nowrap;
		--icon-size: 13px;
	}
	.base span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.items {
		display: flex;
		flex-direction: column;
		max-height: 320px;
		overflow-y: auto;
		padding: var(--space-1);
	}
	.items button {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 32px;
		padding: 0 var(--space-2);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		text-align: left;
		cursor: pointer;
		--icon-size: 14px;
	}
	.items button:hover,
	.items button:focus-visible {
		background: var(--bg-hover);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rule {
		height: 1px;
		margin: var(--space-1) 0;
		background: var(--line);
	}
</style>
