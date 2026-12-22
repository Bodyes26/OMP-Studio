<script lang="ts">
	// Al posto del composer quando conduce un client esterno (R-AGA-26, 27):
	// la domanda aperta si legge, ma si risponde solo prendendo il controllo.
	import { m } from '#lib/paraglide/messages.js';

	let {
		clientName,
		question,
		onTake
	}: { clientName: string; question: string | null; onTake: () => void } = $props();
</script>

<div class="bar" role="status">
	<div class="copy">
		<span class="lead">{question ? m.agent_control_question_sent({ client: clientName }) : m.agent_control_bar({ client: clientName })}</span>
		{#if question}<span class="question">{question}</span>{/if}
	</div>
	<button type="button" class="ui-button ui-button-primary" onclick={onTake}>
		{question ? m.agent_control_answer_here() : m.agent_control_take()}
	</button>
</div>

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		border: 1px solid var(--line);
		border-radius: var(--radius-2xl);
		background: var(--bg-raised);
	}

	.copy {
		display: flex;
		flex: 1 1 200px;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.lead {
		font-size: var(--text-label);
		color: var(--ink-muted);
	}

	.question {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		color: var(--ink);
		overflow-wrap: anywhere;
	}

	button {
		flex: none;
	}
</style>
