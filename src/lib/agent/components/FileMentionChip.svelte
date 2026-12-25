<script lang="ts">
	// Menzione `@percorso` resa nel punto del testo in cui e' stata scritta.
	// E' la targhetta neutra di `.chat-badge` (GRA-015), inline nella riga.
	import { IconFile } from '#lib/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { baseName } from '../tools/types';
	import { agentUiHooks } from '../ui-context';

	// `onOpen` serve alle superfici fuori dal transcript (anteprime dei task),
	// dove i ganci dell'agente non esistono e il clic non farebbe nulla.
	let { path, onOpen }: { path: string; onOpen?: (path: string) => void } = $props();

	const hooks = agentUiHooks();

	function open(event: MouseEvent) {
		// Nelle anteprime il chip sta dentro una card cliccabile: il clic apre
		// il file, non la card.
		event.stopPropagation();
		if (onOpen) onOpen(path);
		else hooks.openFile(path, null, 'user');
	}

	// `.chat-badge` ha `user-select: all`: senza questo ogni clic selezionerebbe
	// il chip e il clic successivo verrebbe preso per un gesto di selezione.
	function keepSelection(event: MouseEvent) {
		if (event.button === 0 && !event.shiftKey) event.preventDefault();
	}
</script>

<button
	type="button"
	class="chat-badge chat-badge--file file-mention-btn"
	title={m.user_message_open_file_title({ file: path })}
	onmousedown={keepSelection}
	onclick={open}
>
	<span class="chat-badge-glyph"><IconFile aria-hidden="true" /></span>
	<span class="chat-badge-name">{baseName(path)}</span>
</button>

<style>
	.file-mention-btn {
		cursor: pointer;
		text-align: left;
		transition: background-color var(--dur-fast) var(--ease-out);
	}

	.file-mention-btn:hover {
		background: var(--bg-active);
	}

	.file-mention-btn:focus-visible {
		outline: 2px solid var(--brand-ink);
		outline-offset: 1px;
	}
</style>
