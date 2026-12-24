<script lang="ts">
	// Rendering inline dei token di marked. Ricorsivo su se stesso.
	// L'HTML non e' mai interpretato: viene reso come testo grezzo.
	// I link web aprono il browser esterno via Tauri; i riferimenti locali
	// diventano pillole navigabili (CMP-041..043); le citazioni brevi «...»
	// restano riconoscibili nel messaggio utente.
	import { isAllowedExternalUrl } from '#lib/utils/externalUrl.ts';
	import { openExternalUrl } from '#lib/utils/openExternal.ts';
	import { chatPreview, loopbackUrl, requestPreview } from '#lib/backend/remotePreview.svelte.ts';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import type { Token } from '../markdown';
	import {
		inlineReferenceFromCanonical,
		parseInlineCodeReference,
		parseInlineLinkReference,
		splitInlineText
	} from '../markdownReferences';
	import { openReference } from '../referenceNavigation';
	import { agentUiHooks, hasAgentUiHooks, hasChatQuoteSelection } from '../ui-context';
	import MarkdownInline from './MarkdownInline.svelte';
	import FileMentionChip from './FileMentionChip.svelte';
	import ReferencePill from './ReferencePill.svelte';
	import QuoteSelection from './QuoteSelection.svelte';

	// `onOpenFile` sostituisce i ganci dell'agente fuori dal transcript
	// (anteprime dei task); nel transcript resta vuoto.
	let {
		tokens = [],
		onOpenFile,
		manageSelection = true
	}: {
		tokens?: Token[];
		onOpenFile?: (path: string, line?: number | null) => void;
		manageSelection?: boolean;
	} = $props();

	const hooks = agentUiHooks();
	const hasFileActions = hasAgentUiHooks();
	// In chat la barra «Cita / Copia» e' una sola, montata da `Chat`: una per
	// frase erano migliaia di componenti in una conversazione lunga (PERF-020).
	const chatOwnsSelection = hasChatQuoteSelection();
	const previewSource = chatPreview();
	const remote = $derived(Boolean(previewSource && previewSource().machine !== LOCAL_MACHINE));
	const preview = (href: string) => previewSource ? requestPreview(previewSource(), href) : false;
	const textFragments = (text: string) => text.split(/((?<![\w/:])(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}(?:[/?#][^\s<>"']*)?(?![\w]))/gi);

	function handleLink(e: MouseEvent, href: string) {
		e.preventDefault();
		if (!href) return;
		const selection = typeof window !== 'undefined' ? window.getSelection() : null;
		if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
			const target = e.currentTarget as Node | null;
			const range = selection.getRangeAt(0);
			if (target && (range.intersectsNode(target) || target.contains(range.startContainer) || target.contains(range.endContainer))) {
				return;
			}
		}
		if (preview(href)) return;
		if (isAllowedExternalUrl(href)) {
			void openExternalUrl(href);
			return;
		}
		const reference = parseInlineLinkReference(href);
		if (reference) {
			openReference(reference, {
				openFile: onOpenFile,
				hooks: hasFileActions ? hooks : undefined
			});
		}
		// Un link relativo non risolto resta testo: niente apertura arbitraria
		// di un omonimo scelto dal backend (CMP-041).
	}
</script>

{#each tokens as token}
	{#if token.type === 'text'}
		{#if 'tokens' in token && token.tokens && token.tokens.length > 0}
			<MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} />
		{:else}
			{#each splitInlineText(token.text) as part, partIndex (partIndex)}
				{#if part.type === 'reference'}
					<ReferencePill reference={part.reference} {onOpenFile} />
				{:else if remote}
					{#each textFragments(part.text) as piece, index}
						{#if index % 2 === 1 && loopbackUrl(piece)}
							<a class="link" href={loopbackUrl(piece)?.href} onclick={(event) => handleLink(event, piece)}>{piece}</a>
						{:else}{piece}{/if}
					{/each}
				{:else}{part.text}{/if}
			{/each}
		{/if}
	{:else if token.type === 'strong'}
		<strong><MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} /></strong>
	{:else if token.type === 'em'}
		<em><MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} /></em>
	{:else if token.type === 'del'}
		<del><MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} /></del>
	{:else if token.type === 'fileMention'}
		{#if onOpenFile || hasFileActions}
			<FileMentionChip path={token.path} onOpen={onOpenFile} />
		{:else}
			<code class="codespan">{token.path}</code>
		{/if}
	{:else if token.type === 'commandMention'}
		<span class="chat-badge chat-badge--cmd">/{token.name}</span>
	{:else if token.type === 'canonicalReference'}
		<ReferencePill
			reference={inlineReferenceFromCanonical(token.kind, token.locator, token.raw)}
			{onOpenFile}
		/>
	{:else if token.type === 'inlineQuote'}
		<span class="inline-quote">«{token.text}»</span>
	{:else if token.type === 'codespan'}
		{@const reference = parseInlineCodeReference(token.text)}
		{#if remote && loopbackUrl(token.text)}
			<a class="link" href={loopbackUrl(token.text)?.href} onclick={(event) => handleLink(event, token.text)}><code class="codespan">{token.text}</code></a>
		{:else if reference}
			<ReferencePill {reference} {onOpenFile} />
		{:else}
			<code class="codespan">{token.text}</code>
		{/if}
	{:else if token.type === 'link'}
		{@const reference = parseInlineLinkReference(token.href)}
		{#if reference}
			<ReferencePill {reference} {onOpenFile} />
		{:else if remote && loopbackUrl(token.href)}
			<a class="link" href={loopbackUrl(token.href)?.href} onclick={(e) => handleLink(e, token.href)}>
				{#if token.tokens && token.tokens.length > 0}
					<MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} />
				{:else}
					{token.text}
				{/if}
			</a>
		{:else if isAllowedExternalUrl(token.href)}
			<a
				href={token.href}
				title={token.title ?? undefined}
				onclick={(e) => handleLink(e, token.href)}
				class="link"
			>
				{#if token.tokens && token.tokens.length > 0}
					<MarkdownInline tokens={token.tokens} {onOpenFile} manageSelection={false} />
				{:else}
					{token.text}
				{/if}
			</a>
		{:else}
			{token.text}
		{/if}
	{:else if token.type === 'image'}
		<img src={token.href} alt={token.text} title={token.title ?? undefined} class="inline-img" />
	{:else if token.type === 'br'}
		<br />
	{:else if token.type === 'escape'}
		{token.text}
	{:else if token.type === 'html' || token.type === 'tag'}
		{token.text}
	{:else if 'text' in token && typeof token.text === 'string'}
		{token.text}
	{:else if 'raw' in token && typeof token.raw === 'string'}
		{token.raw}
	{/if}
{/each}

{#if manageSelection && !chatOwnsSelection}<QuoteSelection />{/if}

<style>
	.codespan {
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		background: var(--bg-hover);
		padding: 1px var(--space-1);
		border-radius: var(--radius-sm);
		user-select: text;
	}

	.inline-quote {
		display: inline;
		padding: 1px 4px;
		border-radius: var(--radius-sm);
		background: color-mix(in oklab, var(--ink) 6%, transparent);
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--ink-muted);
		font-size: 0.94em;
		line-height: 1.45;
		-webkit-box-decoration-break: clone;
		box-decoration-break: clone;
		user-select: text;
	}

	.link {
		color: var(--brand-ink);
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}

	.link:hover {
		color: var(--ink);
	}

	.inline-img {
		max-width: 100%;
		vertical-align: middle;
		border-radius: var(--radius-sm);
	}
</style>
