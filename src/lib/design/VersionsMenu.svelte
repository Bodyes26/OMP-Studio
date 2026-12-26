<!--
  VersionsMenu.svelte — Elenco delle versioni di un design (SD-017).

  Una riga per richiesta dell'utente: numero, titolo, tavole cambiate. I
  salvataggi intermedi dell'agente non compaiono. Il confronto delle tavole si
  chiede solo ad elenco aperto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import { IconCheck, IconChevronDown, IconColumns3, IconComment, IconPencil } from '#lib/icons.ts';
	import type { BoardChanges } from './archive.ts';
	import type { DesignRound } from './rounds.ts';

	let {
		rounds,
		shown,
		latest,
		sessionId = null,
		loadChanges,
		onShow,
		onCompare,
		onRename,
		onOpenChat
	}: {
		rounds: DesignRound[];
		shown: DesignRound;
		latest: DesignRound | null;
		/** Chat aperta nella corsia: la sua richiesta si raggiunge senza cambiare chat. */
		sessionId?: string | null;
		loadChanges: (rounds: DesignRound[]) => Promise<Map<string, BoardChanges>>;
		onShow: (round: DesignRound) => void;
		onCompare: (round: DesignRound) => void;
		onRename: (round: DesignRound, title: string) => void;
		onOpenChat?: (round: DesignRound) => void;
	} = $props();

	let open = $state(false);
	let changes = $state<Map<string, BoardChanges>>(new Map());
	let renaming = $state<string | null>(null);
	let draft = $state('');

	$effect(() => {
		if (!open) return;
		const wanted = rounds;
		let live = true;
		void loadChanges(wanted).then(
			(next) => {
				if (live) changes = next;
			},
			() => {}
		);
		return () => (live = false);
	});

	function when(iso: string): string {
		const date = new Date(iso);
		return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
	}

	function summary(round: DesignRound): string {
		const change = changes.get(round.hash);
		if (!change) return '';
		return [
			change.added.length ? m.design_added({ count: change.added.length }) : '',
			change.changed.length ? m.design_changed({ count: change.changed.length }) : '',
			change.removed.length ? m.design_removed({ count: change.removed.length }) : ''
		]
			.filter(Boolean)
			.join(' · ');
	}

	function boardNames(round: DesignRound): string {
		const change = changes.get(round.hash);
		return change ? [...change.added, ...change.changed, ...change.removed].join('\n') : '';
	}

	function close() {
		open = false;
		renaming = null;
	}

	function commitName(round: DesignRound) {
		const title = draft.trim();
		renaming = null;
		if (title && title !== round.title) onRename(round, title);
	}
</script>

<MenuButton
	{open}
	className="versions-button"
	title={m.design_versions()}
	ariaLabel={`${m.design_versions()}: V${shown.number} ${shown.title}`}
	hasPopup="dialog"
	width="420px"
	maxHeight="min(60vh, 520px)"
	onToggle={() => (open ? close() : (open = true))}
	onClose={close}
>
	{#snippet trigger()}
		<span class="number">V{shown.number}</span>
		<span class="title">{shown.title || m.design_untitled()}</span>
		{#if shown.approved}<IconCheck aria-label={m.design_approved()} />{/if}
		<IconChevronDown aria-hidden="true" />
	{/snippet}
	{#snippet children()}
		<ul class="versions">
			{#each rounds as round (round.key)}
				<li class:shown={round.key === shown.key}>
					{#if renaming === round.key}
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="ui-input"
							aria-label={m.design_rename()}
							bind:value={draft}
							maxlength="80"
							autofocus
							onblur={() => commitName(round)}
							onkeydown={(event) => {
								if (event.key === 'Enter') commitName(round);
								else if (event.key === 'Escape') {
									event.stopPropagation();
									renaming = null;
								}
							}}
						/>
					{:else}
						<button
							type="button"
							class="open"
							aria-current={round.key === shown.key ? 'true' : undefined}
							onclick={() => {
								onShow(round);
								close();
							}}
						>
							<span class="line">
								<span class="number">V{round.number}</span>
								<span class="title">{round.title || m.design_untitled()}</span>
								{#if round.approved}<span class="ok">{m.design_approved()}</span>{/if}
							</span>
							<span class="meta" title={boardNames(round)}>
								{when(round.date)}{#if round.key === latest?.key}{` · ${m.design_latest()}`}{/if}{#if summary(round)}{` · ${summary(round)}`}{/if}
							</span>
							{#if round.dropped}<span class="meta">{m.design_dropped({ text: round.dropped })}</span>{/if}
						</button>
						<span class="tools">
							{#if round.key !== shown.key}
								<button type="button" class="ui-button ui-button-ghost" title={m.design_compare_with({ number: round.number })} aria-label={m.design_compare_with({ number: round.number })} onclick={() => { onCompare(round); close(); }}><IconColumns3 /></button>
							{/if}
							{#if onOpenChat && round.sessionId}
								{@const here = round.sessionId === sessionId}
								<button type="button" class="ui-button ui-button-ghost" title={here ? m.design_goto_message() : m.design_open_chat()} aria-label={here ? m.design_goto_message() : m.design_open_chat()} onclick={() => { onOpenChat(round); close(); }}><IconComment /></button>
							{/if}
							<button type="button" class="ui-button ui-button-ghost" title={m.design_rename()} aria-label={m.design_rename()} onclick={() => { draft = round.title; renaming = round.key; }}><IconPencil /></button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>
	{/snippet}
</MenuButton>

<style>
	:global(.versions-button) {
		min-width: 0;
		max-width: 34ch;
	}

	.number {
		flex: none;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		color: var(--ink);
	}

	.title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.versions {
		list-style: none;
		margin: 0;
		padding: var(--space-1);
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		border-radius: var(--radius-md);
	}

	li:hover,
	li:focus-within {
		background: var(--bg-hover);
	}

	li.shown {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
	}

	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-2);
		border: 0;
		background: transparent;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-label);
		text-align: left;
		cursor: pointer;
	}

	.line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.ok {
		flex: none;
		color: var(--success);
		font-size: var(--text-caption);
	}

	.meta {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-variant-numeric: tabular-nums;
	}

	.tools {
		display: flex;
		flex: none;
		padding-right: var(--space-1);
		--icon-size: 13px;
	}

	li .ui-input {
		flex: 1;
		margin: var(--space-2);
	}
</style>
