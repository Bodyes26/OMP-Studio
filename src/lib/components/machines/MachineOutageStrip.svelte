<!--
  La macchina di questa chat e' caduta mentre un agente ci lavorava (IMP-008).

  Sta solo nella chat interessata, compare dopo mezzo minuto di assenza (i salti
  brevi della rete non sono notizie) e sparisce da sola quando la macchina torna.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { machineAlertFeed, OUTAGE_GRACE_MS } from '#lib/stores/machineAlertFeed.svelte.ts';
	import { useNotices } from '#lib/ui/notices.svelte.ts';

	let { machineId, visible, onSwitch }: { machineId: string; visible: boolean; onSwitch?: () => void } = $props();

	const MINUTE_MS = 60_000;

	const outage = $derived(machineAlertFeed.outages[machineId]);
	const since = $derived(outage?.since);
	let now = $state(0);

	$effect(() => {
		if (since === undefined) return;
		let timer: number;
		const tick = () => {
			const current = Date.now();
			const elapsed = current - since;
			now = current;
			timer = window.setTimeout(tick, elapsed < OUTAGE_GRACE_MS
				? OUTAGE_GRACE_MS - elapsed
				: MINUTE_MS - (elapsed % MINUTE_MS));
		};
		tick();
		return () => window.clearTimeout(timer);
	});

	function age(minutes: number): string | undefined {
		if (minutes < 1) return undefined;
		return minutes < 60
			? m.machines_outage_minutes({ count: minutes })
			: m.machines_outage_hours({ count: Math.floor(minutes / 60) });
	}

	useNotices(() => {
		if (!visible || !outage || now - outage.since < OUTAGE_GRACE_MS) return [];
		return [{
			key: outage.since,
			tone: 'warn',
			text: m.machines_alert_offline({ name: outage.name }),
			detail: age(Math.floor((now - outage.since) / MINUTE_MS)),
			actions: onSwitch ? [{ label: m.machines_outage_switch(), run: onSwitch, primary: true }] : [],
			onClose: () => machineAlertFeed.dismissOutage(machineId)
		}];
	});
</script>
