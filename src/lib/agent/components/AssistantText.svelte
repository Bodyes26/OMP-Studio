<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	// Testo dell'assistente nel transcript (Gate R32 - C05).
	// Rivelazione per frasi (variante blur) con scheduler a 140ms,
	// ghost lines per testo in arrivo, lexing a 20fps con cache LRU.
	// Modalita' blur, stream e final secondo impostazioni;
	// resa statica (senza animazioni) per messaggi conclusi e storici.
	// Tipografia della prosa a 15px / 28px (DESIGN §7.14).
	import { onDestroy, setContext, untrack } from 'svelte';
	import { agentUiHooks, chatOnScreen } from '../ui-context';
	import { IncrementalMarkdownLexer, lexMarkdown, lexMarkdownInline, lexMarkdownStreaming, type Token, type Tokens } from '../markdown';
	import { announcementText, parseReveal, splitSentences, type RevealBlock, type RevealResult } from '../reveal';
	import type { AssistantEntry, Block } from '../session.svelte';
	import Markdown from './Markdown.svelte';
	import MarkdownInline from './MarkdownInline.svelte';
	import ThinkingBlock from './ThinkingBlock.svelte';
	import { RevealScheduler } from '../revealScheduler.svelte';
	import RowBoundary from './RowBoundary.svelte';
	import GhostText from '#lib/ui/GhostText.svelte';
	import { contextMenu } from '#lib/contextMenu.svelte.ts';
	import { IconPhone } from '#lib/icons.ts';
	import OriginSeal from '#lib/ui/OriginSeal.svelte';
	import { LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import { isRemoteOrigin } from '#lib/agent/origin.ts';

	let {
		entry,
		streaming = false
	}: {
		entry: AssistantEntry;
		streaming?: boolean;
	} = $props();

	const hooks = agentUiHooks();
	const onScreen = chatOnScreen();
	setContext('assistant-table-ready', () => !streaming && onScreen());

	function handleMessageMenu(event: MouseEvent) {
		if (!hooks.handoffToPhone || !(hooks.canHandoffToPhone?.() ?? true)) return;
		event.preventDefault();
		contextMenu.open(event, {
			label: m.phone_handoff_title(),
			items: [
				{
					kind: 'item',
					label: m.phone_handoff_open(),
					icon: IconPhone,
					run: () => hooks.handoffToPhone?.({ id: entry.id, kind: 'assistant' })
				}
			]
		});
	}

	const lastBlockIndex = $derived(entry.blocks.length - 1);
	const lastBlock = $derived(entry.blocks[lastBlockIndex] as Block | undefined);
	const isStreamingLastText = $derived(
		streaming && lastBlock !== undefined && lastBlock.type === 'text'
	);
	const targetText = $derived(lastBlock?.type === 'text' ? lastBlock.text : '');

	// Lexing con limite di frequenza a ~20 fps (48ms) per evitare ricalcoli inutili.
	// Un paragrafo lungo ancora aperto si rilessa tutto a ogni giro: la pausa
	// cresce con il costo misurato, cosi' il testo non occupa mai piu' di un
	// quarto del thread (PERF-020).
	const STREAM_PARSE_INTERVAL_MS = 48;
	const STREAM_PARSE_MAX_INTERVAL_MS = 400;
	let parseInterval = STREAM_PARSE_INTERVAL_MS;
	let throttledText = $state('');
	let throttledTokens = $state<Token[] | null>(null);
	/** Blocco a cui appartengono testo e token in streaming. */
	let throttledKey = $state('');
	let lastParseTime = 0;
	let throttleTimer: number | null = null;
	// Un lessicatore incrementale per blocco in streaming: a ogni tick si
	// rilessa solo la coda dopo l'ultimo confine stabile, riusando i token dei
	// blocchi chiusi (S5-04). Un blocco nuovo (o riscritto) riparte da zero
	// dentro `IncrementalMarkdownLexer`.
	let blockLexer: IncrementalMarkdownLexer | null = null;
	let blockLexerKey = '';

	function clearThrottleTimer(): void {
		if (throttleTimer !== null) {
			clearTimeout(throttleTimer);
			throttleTimer = null;
		}
	}

	function lexStreaming(key: string, text: string): Token[] {
		if (!blockLexer || blockLexerKey !== key) {
			blockLexer = new IncrementalMarkdownLexer();
			blockLexerKey = key;
		}
		return lexMarkdownStreaming(blockLexer, text);
	}

	const scheduler = new RevealScheduler();
	/** Unita' arrivate a chat nascosta: compaiono gia' ferme, senza rivelarsi tutte insieme. */
	let staticUnits = $state(0);
	let staticKey = '';
	let suspended = false;
	/** Al ritorno a schermo cio' che e' gia' arrivato non si annuncia: si riparte dalle frasi nuove. */
	let skipAnnounced = false;

	// Chiave dell'ultimo blocco di testo visto in streaming: serve agli annunci
	// per frasi, che non devono rileggere lo storico ne' ogni singolo token.
	let liveKey = $state<string | null>(null);
	let announced = $state('');
	let announceKey = '';
	let announcedCount = 0;
	/** Testo da cui e' stato ricavato `scheduler.parsed`, per riconoscere le liste. */
	let revealParsedText = $state('');
	/** Cache non reattiva: l'effetto che la scrive non deve dipenderne. */
	let revealParsedTokens: Token[] | null = null;

	// I token inline di una frase chiusa non cambiano fra due scatti della
	// rivelazione: senza cache ogni unita' gia' visibile veniva rilessata a
	// ogni nuova frase, con costo quadratico sulla risposta lunga. La mappa e'
	// locale alla bolla e limitata, cosi' non cresce con la conversazione.
	const inlineTokenCache = new Map<string, Token[]>();
	function inlineTokens(text: string): Token[] {
		let tokens = inlineTokenCache.get(text);
		if (!tokens) {
			tokens = lexMarkdownInline(text);
			if (inlineTokenCache.size >= 600) inlineTokenCache.clear();
			inlineTokenCache.set(text, tokens);
		}
		return tokens;
	}

	interface RevealListMeta {
		group: number;
		ordered: boolean;
		start: number;
		index: number;
		task: boolean;
		checked: boolean;
	}

	type RevealSegment =
		| {
				kind: 'list';
				ordered: boolean;
				start: number;
				items: Array<{ block: RevealBlock; meta: RevealListMeta }>;
		  }
		| { kind: 'text'; block: RevealBlock }
		| { kind: 'atom'; unit: number };

	/**
	 * Lega ogni token del Markdown alle unita' della rivelazione: `parseReveal`
	 * appiattisce le voci di lista in blocchi separati, qui si risale al token
	 * per conoscere ordine, numerazione, checkbox e raggruppamento (D087).
	 */
	const revealSegments = $derived.by<Array<RevealSegment | undefined>>(() => {
		const parsed = scheduler.parsed;
		if (!parsed) return [];
		const tokens = revealParsedTokens ?? lexMarkdown(revealParsedText);
		const segments: Array<RevealSegment | undefined> = [];
		let blockIndex = 0;
		for (let t = 0; t < tokens.length && blockIndex < parsed.blocks.length; t++) {
			const token = tokens[t];
			if (token.type === 'space') continue;
			if (token.type === 'list') {
				const ordered = Boolean(token.ordered);
				const start = typeof token.start === 'number' ? token.start : 1;
				const items: Array<{ block: RevealBlock; meta: RevealListMeta }> = [];
				token.items.forEach((item: Tokens.ListItem, index: number) => {
					if (blockIndex >= parsed.blocks.length) return;
					if (splitSentences(item.text).length === 0) return;
					items.push({
						block: parsed.blocks[blockIndex++],
						meta: { index, task: Boolean(item.task), checked: Boolean(item.checked) }
					});
				});
				segments[t] = { kind: 'list', ordered, start, items };
				continue;
			}
			if (token.type === 'paragraph' || token.type === 'heading') {
				const text = 'text' in token && typeof token.text === 'string' ? token.text : '';
				if (splitSentences(text).length > 0) {
					segments[t] = { kind: 'text', block: parsed.blocks[blockIndex++] };
				}
				continue;
			}
			const text =
				'text' in token && typeof token.text === 'string'
					? token.text
					: 'raw' in token && typeof token.raw === 'string'
						? token.raw
						: '';
			if (token.type === 'code' || token.type === 'blockquote' || token.type === 'table' || text) {
				segments[t] = { kind: 'atom', unit: parsed.blocks[blockIndex++].units[0].index };
			}
		}
		return segments;
	});

	/** Ultimi token mostrati per blocco: a chat nascosta la vista resta questa. */
	const views: Array<{ text: string; tokens: Token[] } | undefined> = [];
	/** Blocchi rivelati dal vivo: tengono i contenitori anche dopo l'assestamento. */
	const revealSlots: Array<((token: Token, index: number) => 'hidden' | 'pending' | 'wrap' | 'lift' | undefined) | undefined> = [];
	const lifted = new Set<string>();

	function liveTokens(i: number): Token[] {
		if (throttledKey !== `${entry.id}:${i}` || !throttledTokens) return [];
		views[i] = { text: throttledText, tokens: throttledTokens };
		return throttledTokens;
	}

	function settledTokens(block: Extract<Block, { type: 'text' }>, i: number): Token[] {
		const view = views[i];
		// Il testo di una chat nascosta non si legge nemmeno: si lessica al ritorno.
		if (!onScreen()) return view?.tokens ?? [];
		const text = block.text;
		if (view?.text === text) return view.tokens;
		const key = `${entry.id}:${i}`;
		// Stesso lessicatore dello streaming: i blocchi chiusi restano gli stessi token.
		const tokens = key === blockLexerKey ? lexStreaming(key, text) : lexMarkdown(text);
		views[i] = { text, tokens };
		return tokens;
	}

	function revealSlotFor(i: number, live: boolean) {
		if (!live || scheduler.effectiveMode !== 'blur') return revealSlots[i];
		return (revealSlots[i] ??= (token: Token, t: number) => {
			if (token.type === 'space') return undefined;
			const text = token.type === 'paragraph' || token.type === 'heading' || token.type === 'list';
			const revealing = i === lastBlockIndex && revealLastText && scheduler.effectiveMode === 'blur';
			if (text) return revealing ? 'pending' : undefined;
			const key = `${i}:${t}`;
			if (revealing) {
				const segment = revealSegments[t];
				if (segment?.kind !== 'atom' || segment.unit >= scheduler.revealedCount) return 'hidden';
				if (segment.unit >= staticUnits) lifted.add(key);
			}
			return lifted.has(key) ? 'lift' : 'wrap';
		});
	}

	$effect(() => {
		const key = `${entry.id}:${lastBlockIndex}`;
		const streamingText = isStreamingLastText;
		// Chat nascosta: il testo non si legge ne' si lessica, nemmeno quando lo
		// stream finisce, cosi' i frammenti non fanno ripartire l'effetto. Si
		// riallinea al ritorno.
		if (!onScreen()) {
			clearThrottleTimer();
			scheduler.suspend();
			suspended = true;
			return;
		}
		const text = targetText;
		// Cache e scheduler sono uscite dell'effetto: rileggerle lo farebbe
		// ripartire con i nuovi array a ogni passaggio (effect_update_depth_exceeded).
		untrack(() => {
			if (staticKey !== key) {
				staticKey = key;
				staticUnits = 0;
			}
			if (suspended) throttledTokens = null;
			applyText(key, text, streamingText);
			if (suspended) {
				staticUnits = scheduler.catchUp();
				skipAnnounced = true;
			}
			suspended = false;
		});
	});

	function parseStreaming(key: string, text: string) {
		const started = performance.now();
		throttledKey = key;
		throttledText = text;
		throttledTokens = lexStreaming(key, text);
		revealParsedText = text;
		revealParsedTokens = throttledTokens;
		scheduler.update(key, text, true, throttledTokens);
		lastParseTime = performance.now();
		parseInterval = Math.min(
			STREAM_PARSE_MAX_INTERVAL_MS,
			Math.max(STREAM_PARSE_INTERVAL_MS, (lastParseTime - started) * 4)
		);
	}

	function applyText(key: string, targetText: string, isStreamingLastText: boolean) {
		if (!isStreamingLastText) {
			clearThrottleTimer();
			throttledKey = key;
			throttledText = targetText;
			throttledTokens = !targetText
				? null
				: key === blockLexerKey
					? lexStreaming(key, targetText)
					: lexMarkdown(targetText);
			revealParsedText = targetText;
			revealParsedTokens = throttledTokens;
			scheduler.update(key, targetText, false, throttledTokens ?? undefined);
			return;
		}

		liveKey = key;
		const now = performance.now();
		const elapsed = now - lastParseTime;

		if (elapsed >= parseInterval || !throttledTokens) {
			clearThrottleTimer();
			parseStreaming(key, targetText);
		} else {
			clearThrottleTimer();
			const timerKey = key;
			throttleTimer = window.setTimeout(() => {
				throttleTimer = null;
				if (timerKey !== `${entry.id}:${lastBlockIndex}`) return;
				parseStreaming(timerKey, targetText);
			}, parseInterval - elapsed);
		}
	}

	// Annuncio per frase: la live region riceve solo il delta delle unita'
	// appena comparse, mai il testo intero a ogni token. In blur seguono la
	// rivelazione; in stream e final le frasi complete del testo accodato.
	$effect(() => {
		const key = `${entry.id}:${lastBlockIndex}`;
		if (liveKey !== key || !onScreen()) return;
		const mode = scheduler.effectiveMode;
		let parsed: RevealResult | null = null;
		let complete = 0;

		if (mode === 'blur') {
			parsed = scheduler.parsed;
			if (!parsed) return;
			complete = Math.min(scheduler.revealedCount, parsed.totalUnits);
		} else if (mode === 'stream') {
			if (!throttledTokens) return;
			parsed = parseReveal(throttledText, !isStreamingLastText, throttledTokens);
			complete = parsed.completeUnits;
		} else {
			if (isStreamingLastText) return;
			parsed = parseReveal(targetText, true, throttledTokens ?? undefined);
			complete = parsed.totalUnits;
		}

		if (key !== announceKey) {
			announceKey = key;
			announcedCount = 0;
			announced = '';
		}
		if (skipAnnounced) {
			skipAnnounced = false;
			announcedCount = Math.max(announcedCount, complete);
			return;
		}
		if (complete <= announcedCount) return;
		const delta = announcementText(parsed.units, announcedCount, complete);
		announcedCount = complete;
		if (delta) announced = delta;
	});

	onDestroy(() => {
		clearThrottleTimer();
		scheduler.dispose();
	});

	const revealLastText = $derived(
		lastBlock?.type === 'text' && (isStreamingLastText || !scheduler.settled)
	);

	const showGhost = $derived(
		isStreamingLastText
			&& scheduler.effectiveMode === 'blur'
			&& !scheduler.settled
			&& (scheduler.ghostLines.length > 0)
	);
</script>

{#snippet sentences(block: RevealBlock)}
	{#each block.units.filter((u) => u.index < scheduler.revealedCount) as u, ui (u.index)}
		{#if ui > 0}{' '}{/if}
		<span class:rv-blur={u.index >= staticUnits}><MarkdownInline tokens={inlineTokens(u.text)} /></span>
	{/each}
{/snippet}

<!-- Testo ancora in rivelazione: stesso markup del Markdown, frase per frase. -->
{#snippet pendingText(index: number)}
	{@const seg = revealSegments[index]}
	{#if seg?.kind === 'list'}
		{@const visibleItems = seg.items.filter(({ block }) => block.units[0].index < scheduler.revealedCount)}
		{#if visibleItems.length > 0}
			<svelte:element
				this={seg.ordered ? 'ol' : 'ul'}
				start={seg.ordered ? seg.start : undefined}
				class={seg.ordered ? 'list ordered' : 'list unordered'}
			>
				{#each visibleItems as { block, meta } (meta.index)}
					<li
						class="list-item"
						class:task-item={meta.task}
						data-num={seg.ordered ? `${seg.start + meta.index}.` : undefined}
					>
						{#if meta.task}
							<input type="checkbox" checked={meta.checked} disabled class="task-checkbox" />
						{/if}
						<div class="item-content">{@render sentences(block)}</div>
					</li>
				{/each}
			</svelte:element>
		{/if}
	{:else if seg?.kind === 'text' && seg.block.units[0].index < scheduler.revealedCount}
		{#if seg.block.kind === 'h'}
			<svelte:element this={'h' + (seg.block.depth || 3)} class="heading h{seg.block.depth || 3}">
				{@render sentences(seg.block)}
			</svelte:element>
		{:else}
			<p class="paragraph">{@render sentences(seg.block)}</p>
		{/if}
	{/if}
{/snippet}

<div class="assistant-entry" class:streaming data-assistant-id={entry.id} oncontextmenu={handleMessageMenu}>
	{#if isRemoteOrigin(entry.origin, LOCAL_MACHINE)}
		<div class="entry-origin"><OriginSeal machine={entry.origin} size={11} /></div>
	{/if}
	<!-- Boundary per messaggio (S5-01): un throw nella rivelazione o in un
	     parser di intelligent-ui ferma questa bolla, non la chat. Il composer e
	     la bozza non inviata vivono nello stato di Chat, che resta montata. -->
	<RowBoundary name={`assistant-${entry.id}`}>
		<div class="blocks">
			{#each entry.blocks as block, i (`${block.type}-${i}`)}
				{@const isLastBlock = i === lastBlockIndex}
				<div class="assistant-block">
					{#if block.type === 'text'}
						{@const live = isLastBlock && revealLastText}
						{#if live && scheduler.effectiveMode === 'final'}
							<div class="writing-label">{m.chat_v2_reveal_writing()}</div>
						{:else}
							<!-- Un solo ramo per vivo e assestato: il blocco non si rimonta. -->
							<div class="markdown-wrap">
								<Markdown
									tokens={live ? liveTokens(i) : settledTokens(block, i)}
									revealSlot={revealSlotFor(i, live)}
									pending={pendingText}
								/>
								{#if live && showGhost}
									<div class="ghost-wrap" aria-hidden="true">
										{#each scheduler.ghostLines as line, li (li)}
											<GhostText width="{line.width}%" seed={li} />
										{/each}
									</div>
								{/if}
							</div>
						{/if}
					{:else if block.type === 'thinking'}
						<ThinkingBlock
							text={block.text}
							streaming={streaming && isLastBlock}
						/>
					{:else if block.type === 'image'}
						<div class="image-wrap">
							<button
								type="button"
								class="image-btn ui-press"
								onclick={() => hooks.openImage(block.data, block.mimeType)}
								title={m.ui_assistanttext_apri_immagine_f45c()}
							>
								<img
									src={`data:${block.mimeType};base64,${block.data}`}
									alt={m.l10n_agentcmp_assistant_image_alt()}
								/>
							</button>
						</div>
					{/if}
				</div>
			{/each}
		</div>
	</RowBoundary>
</div>
<div
	class="sr-only"
	role="status"
	aria-live="polite"
	aria-atomic="false"
	data-assistant-announce={entry.id}
>{announced}</div>

<style>
	.assistant-entry {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
		position: relative;
		user-select: text;
	}

	.entry-origin {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		margin-bottom: calc(var(--space-1) * -1);
	}

	.blocks {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.assistant-block {
		min-width: 0;
	}

	.markdown-wrap {
		min-width: 0;
		font-size: var(--text-prose);
		line-height: 28px;
		color: var(--ink);
		/* Il testo della risposta si seleziona e si copia, anche attraverso
		   i badge inline; la scelta e' esplicita per non dipendere dal tema. */
		user-select: text;
	}

	.paragraph {
		margin: 0 0 var(--space-2) 0;
	}

	.paragraph:last-child {
		margin-bottom: 0;
	}

	.heading {
		color: var(--ink);
		margin: var(--space-3) 0 var(--space-1) 0;
	}

	.heading:first-child {
		margin-top: 0;
	}

	.heading.h1 { font-size: var(--text-prose-h1); font-weight: 600; line-height: 1.3; }
	.heading.h2 { font-size: var(--text-prose-h2); font-weight: 600; line-height: 1.35; }
	.heading.h3,
	.heading.h4,
	.heading.h5,
	.heading.h6 { font-size: var(--text-prose-h3); font-weight: 600; line-height: 28px; }
	.ghost-wrap {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-top: var(--space-2);
	}

	.writing-label {
		color: var(--ink-muted);
		font-size: var(--text-prose);
		line-height: 28px;
		user-select: none;
	}

	.image-wrap {
		display: flex;
		margin: var(--space-1) 0;
	}

	.image-btn {
		padding: 0;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--bg-sunken);
		cursor: pointer;
		overflow: hidden;
		line-height: 0;
	}

	.image-btn:hover {
		border-color: var(--line-strong);
	}

	.image-btn img {
		display: block;
		max-width: 240px;
		max-height: 180px;
		object-fit: contain;
	}
</style>
