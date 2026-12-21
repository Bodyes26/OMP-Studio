<!--
  Invii la cui ammissione sull'altra macchina e' ancora da verificare (R-MI-95).
  Visibile solo sulla postazione di invio: dice «Esito da verificare», non
  deduce un rifiuto dalla ricevuta mancante e non reinvia il messaggio.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { IconRefresh, IconUndo, IconClose } from '#lib/icons.ts';
	import type { AgentSession } from '../session.svelte';
	import { chatReceiptStore } from '../chatReceipts.svelte.ts';
	import { draftPreview, type ChatDraft } from '../chatReceipts.ts';

	let { session }: { session: AgentSession } = $props();

	const drafts = $derived(
		chatReceiptStore.forSession(session.sessionKey, session.machineId)
			.filter((draft) => draft.status !== 'sending')
	);

	function bodyText(draft: ChatDraft): string {
		const machine = machineName(draft.machineId);
		if (draft.status === 'rejected') return m.chat_receipt_rejected_body({ machine });
		if (draft.recoveredAt) return m.chat_receipt_recovered();
		const check = chatReceiptStore.lastCheck[draft.deliveryId];
		if (check?.result === 'missing') return m.chat_receipt_missing_body({ machine });
		if (check?.result === 'error' && linkStore.machineFor(draft.machineId)?.online !== true) {
			return m.chat_receipt_offline({ machine });
		}
		return m.chat_receipt_uncertain_body({ machine });
	}

	async function verify(draft: ChatDraft): Promise<void> {
		await chatReceiptStore.check(draft.deliveryId);
	}

	async function recover(draft: ChatDraft): Promise<void> {
		try {
			await session.recoverChatDraft(draft);
		} catch (error) {
			session.flashNotice(
				'error',
				m.chat_receipt_action_failed({ error: error instanceof Error ? error.message : String(error) })
			);
		}
	}

	async function discard(draft: ChatDraft): Promise<void> {
		try {
			await session.discardChatDraft(draft);
		} catch (error) {
			session.flashNotice(
				'error',
				m.chat_receipt_action_failed({ error: error instanceof Error ? error.message : String(error) })
			);
		}
	}
</script>

{#if drafts.length > 0}
	<section class="receipt-strip" aria-label={m.chat_receipt_aria()}>
		{#each drafts as draft (draft.deliveryId)}
			{@const checking = chatReceiptStore.checking[draft.deliveryId] === true}
			<div class="receipt-row" role="status">
				<div class="receipt-copy">
					<div class="receipt-head">
						<span class="receipt-title">
							{draft.status === 'rejected' ? m.chat_receipt_badge_rejected() : m.chat_receipt_uncertain()}
						</span>
						<span class="receipt-machine">{machineName(draft.machineId)}</span>
						{#if draft.images.length > 0}
							<span class="receipt-images">{m.chat_receipt_image_count({ count: draft.images.length })}</span>
						{/if}
					</div>
					<p class="receipt-body">{bodyText(draft)}</p>
					{#if draft.message.trim()}
						<p class="receipt-preview">{draftPreview(draft)}</p>
					{/if}
				</div>
				<div class="receipt-actions">
					<button
						type="button"
						class="receipt-btn ui-press"
						disabled={checking}
						onclick={() => void verify(draft)}
					>
						<span class="btn-icon" aria-hidden="true"><IconRefresh /></span>
						<span>{checking ? m.chat_receipt_checking() : m.chat_receipt_verify()}</span>
					</button>
					<button type="button" class="receipt-btn ui-press" onclick={() => void recover(draft)}>
						<span class="btn-icon" aria-hidden="true"><IconUndo /></span>
						<span>{m.chat_receipt_recover()}</span>
					</button>
					<button type="button" class="receipt-btn quiet ui-press" onclick={() => void discard(draft)}>
						<span class="btn-icon" aria-hidden="true"><IconClose /></span>
						<span>{m.chat_receipt_discard()}</span>
					</button>
				</div>
			</div>
		{/each}
	</section>
{/if}

<style>
	.receipt-strip {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0 var(--space-3) var(--space-2);
		min-width: 0;
	}

	.receipt-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding: 8px 10px;
		border: 1px solid color-mix(in oklch, var(--warn) 28%, var(--line));
		border-radius: var(--radius-xl);
		background: var(--bg-raised);
		color: var(--ink);
		min-width: 0;
	}

	.receipt-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.receipt-head {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-2);
		font-size: var(--text-caption);
	}

	.receipt-title {
		font-weight: 600;
		color: var(--warn);
	}

	.receipt-machine,
	.receipt-images {
		color: var(--ink-faint);
	}

	.receipt-body {
		margin: 0;
		font: 400 var(--text-trace)/1.45 var(--font-ui);
		color: var(--ink-muted);
	}

	.receipt-preview {
		margin: 2px 0 0;
		font-size: var(--text-caption);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 100%;
	}

	.receipt-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-1);
		flex: none;
	}

	.receipt-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 8px;
		border: 1px solid var(--line);
		border-radius: var(--radius-full);
		background: var(--bg-base);
		color: var(--ink-muted);
		font: 500 var(--text-caption)/1.3 var(--font-ui);
		cursor: pointer;
		transition: background-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}

	.receipt-btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
		border-color: var(--line-strong);
	}

	.receipt-btn:disabled {
		opacity: 0.55;
		cursor: default;
	}

	.receipt-btn:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}

	.receipt-btn.quiet {
		border-color: transparent;
		background: transparent;
	}

	.btn-icon {
		--icon-size: 12px;
		display: inline-flex;
		align-items: center;
	}

	@media (max-width: 720px) {
		.receipt-row {
			flex-direction: column;
		}
		.receipt-actions {
			justify-content: flex-start;
		}
	}
</style>
