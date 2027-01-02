<!-- Anteprima viva di editor e terminale, con lo stesso stack di caratteri delle superfici vere. -->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { i18n } from '#lib/i18n/i18n.svelte.ts';
	import { IconFileCode, IconTerminal } from '#lib/icons.ts';
	import { editorFontFamily } from '#lib/editor/editorFont.ts';
	import { terminalFontFamily } from '#lib/terminal/terminalFont.ts';
	import { settingsStore } from '#lib/stores/settings.svelte.ts';

	let { kind, font }: { kind: 'editor' | 'terminal'; font: string } = $props();

	// Codice d'esempio: non e' testo dell'interfaccia e non va tradotto.
	const LINES: { indent: string; parts: [string, string][] }[] = [
		{ indent: '', parts: [['export const', 'key'], [' progetto', 'name'], [' = {', '']] },
		{ indent: '\t', parts: [['nome: ', ''], ['"OMP Studio"', 'text'], [',', '']] },
		{ indent: '\t', parts: [['ramo: ', ''], ['"main"', 'text'], [',', '']] },
		{ indent: '\t', parts: [['file: ', ''], ['"src/lib/components/Impostazioni.svelte"', 'text'], [',', '']] },
		{ indent: '', parts: [['};', '']] }
	];

	const editor = $derived(settingsStore.editor);
	const terminal = $derived(settingsStore.terminal);
	const size = $derived(kind === 'editor' ? editor.fontSize : terminal.fontSize);
	const family = $derived(kind === 'editor' ? editorFontFamily(font) : terminalFontFamily(font));
</script>

<div class="frame">
	<div class="caption">
		{#if kind === 'editor'}<IconFileCode /><span>progetto.ts</span>{:else}<IconTerminal /><span>{m.settings_general_terminal()}</span>{/if}
		<span class="grow"></span>
		{#if kind === 'terminal'}<span>{m.stg_ws_lines({ count: i18n.formatNumber(terminal.scrollback) })}</span>{/if}
		<span>{size} px</span>
	</div>
	<div class="body" aria-hidden="true">
		{#if kind === 'editor'}
			<div class="code" class:wrap={editor.wordWrap} style:font-family={family} style:font-size={`${size}px`} style:tab-size={editor.tabSize}>
				{#each LINES as line, index (index)}
					<div class="line">
						{#if editor.lineNumbers}<b>{index + 1}</b>{/if}
						<span>{line.indent}{#each line.parts as [text, tone] (text)}<i class={tone}>{text}</i>{/each}</span>
					</div>
				{/each}
			</div>
			{#if editor.minimap}
				<div class="minimap">{#each LINES as line, index (index)}<i style:width={`${Math.min(100, line.parts.reduce((sum, [text]) => sum + text.length, 0) * 2.4)}%`}></i>{/each}</div>
			{/if}
		{:else}
			<div class="code terminal" style:font-family={family} style:font-size={`${size}px`}><span class="prompt">studio</span> <i class="name">git:(main)</i> $ git status{'\n'}On branch main{'\n'}working tree clean{'\n'}<span class="prompt">studio</span> <i class="name">git:(main)</i> $ <span class="caret" class:blink={terminal.cursorBlink}></span></div>
		{/if}
	</div>
</div>

<style>
	.frame { display: flex; flex-direction: column; height: 248px; overflow: hidden; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--bg-sunken); }
	.caption { display: flex; align-items: center; flex: none; gap: 8px; height: 33px; padding: 0 11px; border-bottom: 1px solid var(--line); background: var(--bg-raised); color: var(--ink-muted); font-size: var(--text-label); font-variant-numeric: tabular-nums; --icon-size: 14px; }
	.grow { flex: 1; }
	.body { display: flex; flex: 1; min-height: 0; }
	.code { flex: 1; min-width: 0; padding: 8px 10px; overflow: hidden; color: var(--ink); line-height: 1.55; white-space: pre; font-variant-ligatures: none; }
	.line { display: flex; align-items: flex-start; }
	.line > span { flex: 1; min-width: 0; }
	.wrap .line > span { white-space: pre-wrap; overflow-wrap: anywhere; }
	b { min-width: 2ch; margin-right: 1.5ch; color: var(--ink-faint); font-weight: 400; text-align: right; }
	i { font-style: normal; }
	.key { color: var(--brand-ink); }
	.name { color: var(--warn); }
	.text, .prompt { color: var(--success); }
	.minimap { flex: none; width: 42px; padding: 10px 4px; }
	.minimap i { display: block; height: 2px; margin-bottom: 3px; background: var(--ink-faint); }
	.terminal { line-height: 1.2; white-space: pre-wrap; }
	.caret { display: inline-block; width: 0.58em; height: 1.12em; vertical-align: -0.2em; background: currentColor; }
	@media (prefers-reduced-motion: no-preference) {
		:global(:root:not([data-animations='false'])) .caret.blink { animation: blink 1.15s steps(1, end) infinite; }
	}
	@keyframes blink { 50% { opacity: 0; } }
</style>
