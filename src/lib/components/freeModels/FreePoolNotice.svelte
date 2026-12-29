<!--
  Avviso non bloccante dei cambi del pool `free` (FREE-011).

  Montato una volta sola in `+page.svelte`: un modello che esce dai gratuiti si
  dice con il motivo, uno che entra con un cenno piu' breve. L'azione porta alle
  Impostazioni, sezione Modelli, scheda dei gratuiti.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { freeModelsStore } from '#lib/freeModels/store.svelte.ts';
	import { modelSettingsStore } from '#lib/stores/modelSettings.svelte.ts';
	import { NOTICE_MS, noticeDeck, type NoticeAction } from '#lib/ui/notices.svelte.ts';
	import { poolDepartureReason } from './status.ts';

	onMount(() => {
		void freeModelsStore.ensureListening();
		const actions: NoticeAction[] = [{
			label: m.free_notice_action(),
			title: m.free_notice_open(),
			run: () => modelSettingsStore.openModal('free'),
			primary: true,
			closes: true
		}];
		return freeModelsStore.onPoolChange((added, removed) => {
			// Una prima scoperta puo' cambiare dieci modelli insieme: gli avvisi
			// utili sono quelli delle uscite, e l'ultimo aperto sta davanti.
			for (const change of added.slice(0, 2)) {
				noticeDeck.show({
					tone: 'info',
					text: m.free_notice_added({ name: change.name }),
					duration: NOTICE_MS.brief,
					actions
				});
			}
			for (const change of removed.slice(0, 4)) {
				noticeDeck.show({
					tone: 'warn',
					text: m.free_notice_removed({ name: change.name, reason: poolDepartureReason(change.status) }),
					duration: NOTICE_MS.read,
					actions
				});
			}
		});
	});
</script>
