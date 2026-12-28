<!--
  VersionsMenu.svelte — Elenco delle versioni di un design (SD-017).

  Una riga per richiesta dell'utente: numero, titolo, tavole cambiate. I
  salvataggi intermedi dell'agente non compaiono. Il confronto delle tavole si
  chiede solo ad elenco aperto.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import MenuButton from '#lib/ui/MenuButton.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import StatusMark from '#lib/ui/StatusMark.svelte';
	import GhostText from '#lib/ui/GhostText.svelte';
	import { IconCheck, IconChevronDown, IconColumns3, IconComment, IconPencil } from '#lib/icons.ts';
	import type { BoardChanges } from './archive.ts';
	import type { DesignRound } from './rounds.ts';

	let {
		rounds,
		shown,
		latest,
		sessionId = null,
		loading = false,
		working = new Set(),
		atWork = false,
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
		/** La versione scelta tarda ad arrivare: il segno sta nel pulsante, le frecce non si spostano. */
		loading?: boolean;
		/** Versioni il cui turno non e' finito. */
		working?: ReadonlySet<string>;
		/** L'agente sta lavorando a cio' che si vede. */
		atWork?: boolean;
		loadChanges: (rounds: DesignRound[]) => Promise<Map<string, BoardChanges>>;
		onShow: (round: DesignRound) => void;
		onCompare: (round: DesignRound) => void;
		/** Risolve a rinomina salvata; rifiuta se non riesce. */
		onRename: (round: DesignRound, title: string) => Promise<void>;
		onOpenChat?: (round: DesignRound) => void;
	} = $props();

	let open = $state(false);
	let changes = $state<Map<string, BoardChanges>>(new Map());
	let countsLoading = $state(false);
	let renaming = $state<string | null>(null);
	let renamePending = $state(false);
	let renameError = $state(false);
	let renameToken = 0;
	let draft = $state('');

	$effect(() => {
		if (!open) return;
		const wanted = rounds;
		let live = true;
		// I conteggi arrivano dopo l'apertura: la riga prenota l'altezza con il
		// ghost finche' non sono pronti, cosi' l'elenco non salta.
		countsLoading = true;
		void loadChanges(wanted).then(
			(next) => {
				if (!live) return;
				changes = next;
				countsLoading = false;
			},
			() => {
				if (!live) return;
				// Caricamento fallito: niente ghost permanente.
				countsLoading = false;
			}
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
		renameError = false;
		renamePending = false;
		renameToken++;
	}

	function toggleOpen() {
		if (open) {
			close();
			return;
		}
		changes = new Map();
		countsLoading = true;
		renameError = false;
		open = true;
	}

	function startRename(round: DesignRound) {
		if (renamePending) return;
		renameToken++;
		renaming = round.key;
		draft = round.title;
		renameError = false;
	}

	function cancelRename() {
		if (renamePending) return;
		renameToken++;
		renaming = null;
		renameError = false;
	}

	function blurName(round: DesignRound) {
		// Dopo Enter o dopo un errore il blur non rilancia la rinomina.
		if (renamePending || renameError || renaming !== round.key) return;
		void commitName(round);
	}

	async function commitName(round: DesignRound) {
		if (renamePending || renaming !== round.key) return;
		const title = draft.trim();
		if (!title || title === round.title) {
			renaming = null;
			renameError = false;
			return;
		}
		const token = ++renameToken;
		renamePending = true;
		renameError = false;
		try {
			await onRename(round, title);
			if (token !== renameToken) return;
			renaming = null;
		} catch {
			if (token !== renameToken) return;
			// Il testo scritto resta nel campo per riprovare con Invio.
			renameError = true;
		} finally {
			if (token === renameToken) renamePending = false;
		}
	}
</script>

<MenuButton
	{open}
	className="versions-button"
	title={m.design_versions()}
	ariaLabel={`${m.design_versions()}: V${shown.number} ${shown.title}`}
	tooltip={`V${shown.number} · ${shown.title || m.design_untitled()}`}
	hasPopup="dialog"
	width="420px"
	maxHeight="min(60vh, 520px)"
	onToggle={toggleOpen}
	onClose={close}
>
	{#snippet trigger()}
		<span class="number" class:busy={atWork}>V{shown.number}</span>
		{#if atWork}
			<StatusMark status="running" label={m.design_round_working()} />
		{:else if loading}
			<StatusMark status="running" label={m.design_loading()} />
		{/if}
		<span class="title current">{shown.title || m.design_untitled()}</span>
		{#if shown.approved}<IconCheck aria-label={m.design_approved()} />{/if}
		<IconChevronDown aria-hidden="true" />
	{/snippet}
	{#snippet children()}
		<ul class="versions">
			{#each rounds as round (round.key)}
				<li class:shown={round.key === shown.key}>
					{#if renaming === round.key}
						<div class="rename">
							<div class="rename-field">
								<!-- svelte-ignore a11y_autofocus -->
								<input
									class="ui-input"
									aria-label={m.design_rename()}
									aria-invalid={renameError || undefined}
									bind:value={draft}
									readonly={renamePending}
									maxlength="80"
									autofocus
									onblur={() => blurName(round)}
									onkeydown={(event) => {
										if (event.key === 'Enter') {
											event.preventDefault();
											void commitName(round);
										} else if (event.key === 'Escape') {
											event.preventDefault();
											// Ferma sempre la chiusura del popover: in corso non si annulla.
											event.stopPropagation();
											cancelRename();
										}
									}}
								/>
								{#if renamePending}<StatusMark status="running" />{/if}
							</div>
							{#if renameError}
								<p class="rename-error" role="alert">{m.design_rename_failed()}</p>
							{/if}
						</div>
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
								{#if working.has(round.key)}
									<span class="busy"><StatusMark status="running" />{m.design_round_working()}</span>
								{:else if round.approved}<span class="ok">{m.design_approved()}</span>{/if}
							</span>
							<span class="meta" title={boardNames(round)}>
								{when(round.date)}{#if round.key === latest?.key}{` · ${m.design_latest()}`}{/if}
							</span>
							{#if countsLoading && !changes.has(round.hash)}
								<span class="counts">
									<GhostText width="55%" seed={round.number} />
									<span class="sr-only">{m.design_counts_loading()}</span>
								</span>
							{:else}
								<span class="counts"><span class="summary">{summary(round)}</span></span>
							{/if}
							{#if round.dropped}<span class="meta">{m.design_dropped({ text: round.dropped })}</span>{/if}
						</button>
						<span class="tools">
							{#if round.key !== shown.key}
								<Tooltip text={m.design_compare_with({ number: round.number })}>
									<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_compare_with({ number: round.number })} onclick={() => { onCompare(round); close(); }}><IconColumns3 /></button>
								</Tooltip>
							{/if}
							{#if onOpenChat && round.sessionId}
								{@const here = round.sessionId === sessionId}
								<Tooltip text={here ? m.design_goto_message() : m.design_open_chat()}>
									<button type="button" class="ui-button ui-button-ghost" aria-label={here ? m.design_goto_message() : m.design_open_chat()} onclick={() => { onOpenChat(round); close(); }}><IconComment /></button>
								</Tooltip>
							{/if}
							<Tooltip text={m.design_rename()}>
								<button type="button" class="ui-button ui-button-ghost" aria-label={m.design_rename()} disabled={renamePending} onclick={() => startRename(round)}><IconPencil /></button>
							</Tooltip>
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
		--icon-size: 12px;
	}

	.number {
		flex: none;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		color: var(--ink);
		transition: color var(--dur-fast) var(--ease-out);
	}

	/* In lavorazione il numero e' in colore d'avviso, poi si assesta nell'inchiostro. */
	.number.busy {
		color: var(--warn);
	}

	.busy:not(.number) {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
		color: var(--warn);
		font-size: var(--text-caption);
	}

	.title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Nella barra stretta del pulsante resta il numero (il titolo e' nel suggerimento). */
	@container design-version (max-width: 139px) {
		.title.current {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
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
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}

	li:hover,
	li:focus-within {
		background: var(--bg-hover);
	}

	/* La versione corrente si distingue dall'hover neutro con la tinta del tema. */
	li.shown {
		background: color-mix(in oklch, var(--brand) 12%, transparent);
	}

	li.shown .number {
		color: var(--brand-ink);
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
		transition: color var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}

	.counts {
		display: block;
		min-height: 15px;
		line-height: 15px;
		font-size: var(--text-caption);
		color: var(--ink-muted);
		font-variant-numeric: tabular-nums;
	}

	.summary {
		display: block;
		animation: counts-in var(--dur-base) var(--ease-out) backwards;
	}

	@keyframes counts-in {
		from {
			opacity: 0;
		}
	}

	.rename {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-1);
	}

	.rename-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.rename-field .ui-input {
		flex: 1;
		min-width: 0;
		margin: 0;
	}

	.rename-error {
		margin: 0;
		padding: 0 var(--space-1);
		color: var(--danger);
		font-size: var(--text-caption);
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

</style>
