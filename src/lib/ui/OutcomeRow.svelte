<!--
  OutcomeRow.svelte — Riga d'esito persistente per transcript e pannelli.

  Una finestra «OK» chiude l'avviso e porta via il contesto: qui l'esito resta
  dove e' successo (la chat che si e' spostata, la corsia appena avviata) finche'
  non lo si archivia o il problema sparisce. Tre toni, sempre con il testo:

  - `info`: cerchio `--bg-active` con l'icona info, per cio' che e' solo successo.
  - `warn`: cerchio `--warn`, per qualcosa da sistemare dopo.
  - `error`: cerchio `--danger-dim` con la croce `--danger` (come lo StatusMark
    fallito), solo quando qualcosa e' perso o fermo.

  Il colore non e' mai l'unica informazione: tono, icona e la frase di titolo
  dicono lo stesso fatto. Le azioni riusano `.ui-button`: la principale e' una
  secondaria bordata, le altre sono fantasma; «Archivia» c'e' solo se il
  chiamante passa `onDismiss`. L'ingresso e' `chatReveal`, come le altre righe
  che compaiono nel racconto.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { chatReveal } from '#lib/agent/motion.ts';
	import { IconClose, IconInfo, IconWarning } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	export type OutcomeTone = 'info' | 'warn' | 'error';

	export interface OutcomeAction {
		label: string;
		run: () => unknown;
		/** L'azione che l'utente deve trovare per prima: resta bordata. */
		primary?: boolean;
	}

	let {
		tone = 'info',
		title,
		body,
		children,
		actions = [],
		onDismiss,
		dismissLabel = m.ui_outcome_archive()
	}: {
		tone?: OutcomeTone;
		title: string;
		/** Testo semplice del corpo; `children` serve il contenuto ricco. */
		body?: string;
		children?: Snippet;
		actions?: OutcomeAction[];
		/** Presente solo se la riga si puo' archiviare. */
		onDismiss?: () => void;
		dismissLabel?: string;
	} = $props();

	function reportActionError(error: unknown) {
		console.error(m.ui_outcome_action_error(), error);
	}

	// Un'azione puo' essere asincrona (aprire Git, riprovare uno spostamento):
	// l'errore resta nel registro di Studio, la riga non si rompe.
	function runAction(action: OutcomeAction) {
		try {
			void Promise.resolve(action.run()).catch(reportActionError);
		} catch (error) {
			reportActionError(error);
		}
	}
</script>

<div
	class="outcome-row"
	class:is-warn={tone === 'warn'}
	class:is-error={tone === 'error'}
	role={tone === 'error' ? 'alert' : 'status'}
	transition:chatReveal={{ blur: 4, distance: 2 }}
>
	<span class="outcome-mark" aria-hidden="true">
		{#if tone === 'error'}
			<IconClose />
		{:else if tone === 'warn'}
			<IconWarning />
		{:else}
			<IconInfo />
		{/if}
	</span>
	<div class="outcome-main">
		<div class="outcome-title">{title}</div>
		{#if body}
			<p class="outcome-body">{body}</p>
		{/if}
		{@render children?.()}
		{#if actions.length > 0 || onDismiss}
			<div class="outcome-actions">
				{#each actions as action (action.label)}
					<button
						type="button"
						class="ui-button outcome-action"
						class:ui-button-secondary={action.primary}
						class:ui-button-ghost={!action.primary}
						onclick={() => runAction(action)}
					>
						{action.label}
					</button>
				{/each}
				{#if onDismiss}
					<button
						type="button"
						class="ui-button ui-button-ghost outcome-action"
						onclick={onDismiss}
					>
						{dismissLabel}
					</button>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.outcome-row {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 10px 12px;
		background: var(--bg-base);
		border: 1px solid var(--line);
		border-radius: var(--radius-lg);
		color: var(--ink-muted);
		font-family: var(--font-ui);
		font-size: var(--text-trace);
		line-height: 1.5;
		box-sizing: border-box;
	}

	.outcome-mark {
		display: grid;
		place-items: center;
		flex: none;
		width: 16px;
		height: 16px;
		margin-top: 2px;
		border-radius: var(--radius-full);
		box-sizing: border-box;
		--icon-size: 10px;
	}

	/* Info: neutro, nessun colore d'esito per un fatto che non chiede nulla. */
	.outcome-row:not(.is-warn):not(.is-error) .outcome-mark {
		background: var(--bg-active);
		color: var(--ink);
	}

	/* Ambra: c'e' qualcosa da sistemare dopo, ma niente e' perduto. */
	.outcome-row.is-warn .outcome-mark {
		background: var(--warn);
		color: var(--bg-sunken);
	}

	/* Rosso: solo se qualcosa e' perso o fermo (stessa coppia dello StatusMark fallito). */
	.outcome-row.is-error .outcome-mark {
		background: var(--danger-dim);
		color: var(--danger);
	}

	.outcome-main {
		flex: 1;
		min-width: 0;
	}

	.outcome-title {
		color: var(--ink);
		font-weight: 550;
	}

	.outcome-body {
		margin: 2px 0 0;
	}

	.outcome-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}

	/* Azioni compatte: la riga e' una traccia, non una card d'azione. */
	.outcome-action {
		padding: 3px 10px;
		font-size: var(--text-meta);
	}
</style>
