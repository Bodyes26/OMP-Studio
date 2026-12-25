<script module lang="ts">
	// Preferenza di espansione condivisa per la sessione: l'ultima
	// scelta dell'utente diventa il default per i blocchi successivi (Gate R32 - C06).
	let lastExpandedPreference = $state(false);
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { lexMarkdown } from '../markdown';
	import Markdown from './Markdown.svelte';
	import CharWave from '#lib/ui/CharWave.svelte';
	import { chatReveal } from '../motion';
	import { chatOnScreen } from '../ui-context';
	import { IconChevronRight } from '#lib/icons.ts';

	let {
		text = '',
		streaming = false
	}: {
		text?: string;
		streaming?: boolean;
	} = $props();

	const onScreen = chatOnScreen();
	let expanded = $state(lastExpandedPreference);

	function toggleExpanded() {
		expanded = !expanded;
		lastExpandedPreference = expanded;
	}

	const bodyId = `thinking-${Math.random().toString(36).slice(2, 9)}`;
	const lines = $derived(text ? text.split('\n') : []);
	const linesCount = $derived(lines.length);
	const lineUnit = $derived(
		linesCount === 1
			? m.chat_v2_thinking_line_singular()
			: m.chat_v2_thinking_line_plural()
	);
	const label = $derived(
		linesCount > 0
			? m.chat_v2_thinking_lines({ count: linesCount, unit: lineUnit })
			: m.chat_v2_thinking_label()
	);
	const markdownTokens = $derived(text ? lexMarkdown(text) : []);
</script>

{#if streaming}
	<div class="thinking-streaming rv-blur" role="status" aria-live="polite">
		<CharWave active={onScreen()} />
		<span>{m.chat_v2_thinking_streaming()}</span>
	</div>
{:else if text}
	<div class="thinking-block rv-blur">
		<button
			type="button"
			class="header-btn"
			class:expanded
			aria-expanded={expanded}
			aria-controls={bodyId}
			aria-label={`${label}. ${expanded ? m.l10n_agentcmp_thinking_collapse() : m.l10n_agentcmp_thinking_expand()}`}
			onclick={toggleExpanded}
			title={expanded ? m.l10n_agentcmp_thinking_collapse() : m.l10n_agentcmp_thinking_expand()}
		>
			<span class="chevron" class:expanded aria-hidden="true"><IconChevronRight /></span>
			<span class="label">{label}</span>
		</button>
		{#if expanded}
			<div id={bodyId} class="thinking-body" transition:chatReveal={{ duration: 210, blur: 3, distance: 2 }}>
				<Markdown tokens={markdownTokens} />
			</div>
		{/if}
	</div>
{/if}

<style>
	.thinking-streaming {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) 0;
		/* Stessa misura di «Sto pensando…» nella riga di stato (DESIGN 13,5 px). */
		font-size: 13.5px;
		color: var(--ink-muted);
		user-select: none;
	}

	.thinking-block {
		display: flex;
		flex-direction: column;
		min-width: 0;
		margin: var(--space-1) 0;
	}

	/* L'intestazione e' un comando: parte da ink-muted, non dal grigio delle
	   didascalie, e sale a ink solo sotto il puntatore. */
	.header-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		color: var(--ink-muted);
		font-size: var(--text-xs);
		cursor: pointer;
		text-align: left;
		user-select: none;
		width: fit-content;
		transition: var(--transition-control);
	}

	.header-btn:hover {
		color: var(--ink);
		background: var(--bg-hover);
	}

	/* Focus dentro il box, come il resto dei controlli: la riga non deve
	   allargare il layout quando arriva da tastiera. */
	.header-btn:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}

	.chevron {
		--icon-size: 12px;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 12px;
		height: 12px;
		transition: transform var(--dur-fast) var(--ease-out);
	}

	.chevron.expanded {
		transform: rotate(90deg);
	}

	.label {
		font-size: var(--text-xs);
		line-height: 1.4;
	}

	/* Filo da 1px, non una barra: segna il rientro del ragionamento senza
	   diventare un accento laterale. La misura limita la riga a una lettura
	   comoda anche quando la colonna e' larga. */
	.thinking-body {
		margin-top: var(--space-2);
		padding-left: var(--space-3);
		border-left: 1px solid var(--line);
		max-width: 72ch;
		color: var(--ink-muted);
		font-size: var(--text-base);
		line-height: 1.65;
	}
</style>
