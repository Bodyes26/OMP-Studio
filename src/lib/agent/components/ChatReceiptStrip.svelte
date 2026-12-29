<!--
  Invii la cui ammissione sull'altra macchina e' ancora da verificare (R-MI-95).
  Visibile solo sulla postazione di invio: dice «Esito da verificare», non
  deduce un rifiuto dalla ricevuta mancante e non reinvia il messaggio.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { linkStore } from '#lib/backend/link.svelte.ts';
	import { machineName } from '#lib/stores/projectMachines.svelte.ts';
	import { useNotices } from '#lib/ui/notices.svelte.ts';
	import type { AgentSession } from '../session.svelte';
	import { chatReceiptStore } from '../chatReceipts.svelte.ts';
	import { draftPreview, type ChatDraft } from '../chatReceipts.ts';

	let { session, visible }: { session: AgentSession; visible: boolean } = $props();

	const drafts = $derived(
		chatReceiptStore.forSession(session.sessionKey, session.machineId)
			.filter((draft) => draft.status !== 'sending')
	);

	function bodyText(draft: ChatDraft): string {
		const machine = machineName(draft.machineId);
		if (draft.recoveredAt) return m.chat_receipt_recovered();
		if (draft.status === 'rejected') return m.chat_receipt_rejected_body({ machine });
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

	useNotices(() => visible ? drafts.map((draft) => {
		const checking = chatReceiptStore.checking[draft.deliveryId] === true;
		return {
			key: draft.deliveryId,
			tone: 'error' as const,
			text: draft.status === 'rejected' ? m.chat_receipt_badge_rejected() : m.chat_receipt_uncertain(),
			detail: [
				machineName(draft.machineId),
				...(draft.images.length > 0 ? [m.chat_receipt_image_count({ count: draft.images.length })] : [])
			].join(' · '),
			note: bodyText(draft),
			preview: draft.message.trim() ? draftPreview(draft) : undefined,
			actions: [
				{ label: checking ? m.chat_receipt_checking() : m.chat_receipt_verify(), run: () => void verify(draft), primary: true, disabled: checking },
				{ label: m.chat_receipt_recover(), run: () => void recover(draft) },
				{ label: m.chat_receipt_discard(), run: () => void discard(draft) }
			],
			closable: false
		};
	}) : []);
</script>
