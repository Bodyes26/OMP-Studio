<script lang="ts">
	// Immagine ingrandita dentro il Companion: il visualizzatore di Studio vive
	// nella finestra principale e aprirlo la' toglierebbe il fuoco da qui.
	import { m } from '#lib/paraglide/messages.js';

	let { src, onClose }: { src: string; onClose: () => void } = $props();
	let dialogEl = $state<HTMLDialogElement | null>(null);

	$effect(() => {
		dialogEl?.showModal();
	});

	// Esc chiude l'immagine, non la finestra che la contiene.
	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		onClose();
	}
</script>

<dialog bind:this={dialogEl} onkeydown={handleKeydown} onclose={onClose}>
	<button type="button" aria-label={m.common_close()} title={m.common_close()} onclick={onClose}>
		<img {src} alt="" />
	</button>
</dialog>

<style>
	dialog {
		max-width: 96vw;
		max-height: 94vh;
		padding: 0;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-lg);
		background: var(--bg-overlay);
		box-shadow: var(--shadow-overlay);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.6);
	}

	button {
		display: block;
		padding: 0;
		border: 0;
		background: none;
		cursor: zoom-out;
	}

	img {
		display: block;
		max-width: 94vw;
		max-height: 90vh;
		object-fit: contain;
	}
</style>
