<script lang="ts">
	// Riquadro della chat spostata (COM-009): l'errore di «Continua» resta qui,
	// sotto il pulsante, che diventa «Riprova». Il riquadro non si chiude: e'
	// il punto d'azione, non un avviso da rincorrere.
	import Dialog from '#lib/ui/Dialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { moveErrorText } from '../sessionMove.ts';

	let { machine, transcript, onClose, onContinue }: {
		machine: string;
		transcript: string;
		onClose: () => void;
		/** Rifiuta con l'errore mostrato sotto il pulsante. */
		onContinue?: () => Promise<void>;
	} = $props();

	let busy = $state(false);
	let error = $state<string | null>(null);

	async function runContinue() {
		if (!onContinue || busy) return;
		busy = true;
		error = null;
		try {
			await onContinue();
		} catch (failure) {
			error = moveErrorText(failure);
		} finally {
			busy = false;
		}
	}

	function messagesOf(transcript: string) {
		const rows: { role: string; text: string }[] = [];
		for (const line of transcript.split('\n')) {
			try {
				const record = JSON.parse(line);
				const message = record.type === 'message' ? record.message : null;
				if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
				const content = message.content;
				const text = typeof content === 'string' ? content : Array.isArray(content) ? content
					.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n') : '';
				if (text) rows.push({ role: message.role, text });
			} catch { /* I record incompleti non fanno parte della conversazione. */ }
		}
		return rows;
	}
	const entries = $derived(messagesOf(transcript));
</script>

<Dialog open title={m.session_move_readonly({ machine })} dismissible={!busy} {onClose}>
	{#snippet body()}
		<div class="archive">
			{#each entries as entry}
				<p class:user={entry.role === 'user'}>{entry.text}</p>
			{/each}
		</div>
	{/snippet}
	{#snippet footer()}
		<div class="foot">
			{#if error}
				<p class="error" role="alert">{error}</p>
			{/if}
			<div class="actions">
				<button type="button" class="ui-button ui-button-ghost" onclick={onClose} disabled={busy}>{m.common_cancel()}</button>
				{#if onContinue}
					<button
						type="button"
						class="ui-button ui-button-primary"
						onclick={() => void runContinue()}
						disabled={busy}
						aria-busy={busy ? 'true' : undefined}
					>
						{#if busy}<span class="spinner" aria-hidden="true"></span>{/if}
						{busy
							? m.moved_session_dialog_moving()
							: error
								? m.move_card_retry()
								: m.session_move_title({ machine })}
					</button>
				{/if}
			</div>
		</div>
	{/snippet}
</Dialog>

<style>
	.archive { display: flex; flex-direction: column; gap: 1rem; max-height: 55vh; overflow: auto; scrollbar-gutter: stable; }
	.archive p { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
	.archive p.user { background: var(--bg-raised); padding: 0.75rem; }

	/* Errore e pulsanti insieme, con l'errore sopra il pulsante premuto. */
	.foot { display: flex; flex-direction: column; gap: 0.5rem; width: 100%; }
	.error { margin: 0; color: var(--danger); font-size: var(--text-sm); }
	.actions { display: flex; justify-content: flex-end; gap: 0.5rem; }
	/* Lo spostamento dura qualche secondo: senza spinner e testo sembra che
	   il clic non abbia fatto nulla. */
	.spinner {
		display: inline-block;
		flex: none;
		width: 12px;
		height: 12px;
		border: 1.5px solid color-mix(in oklab, currentColor 30%, transparent);
		border-top-color: currentColor;
		border-radius: var(--radius-full);
		box-sizing: border-box;
		animation: spin 0.8s linear infinite;
	}
</style>
