<!-- Esito dell'ultimo comando (di Studio o di omp), nel mazzo degli avvisi. -->
<script lang="ts">
	import type { AgentSession } from '../session.svelte';
	import { NOTICE_MS, useNotices } from '#lib/ui/notices.svelte.ts';

	let { session, visible }: { session: AgentSession; visible: boolean } = $props();

	useNotices(() => {
		const notice = visible ? session.composerNotice : null;
		if (!notice) return [];
		return [{
			key: notice.id,
			tone: notice.level === 'warning' ? 'warn' : notice.level,
			text: notice.message,
			// L'errore non scade: deve restare finche' l'utente non lo ha letto.
			duration: notice.level === 'error' ? undefined : notice.level === 'warning' ? NOTICE_MS.read : NOTICE_MS.brief,
			onClose: () => session.dismissComposerNotice(notice.id)
		}];
	});
</script>
