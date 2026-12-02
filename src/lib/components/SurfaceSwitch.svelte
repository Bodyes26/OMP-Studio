<!--
  SurfaceSwitch.svelte — lo switch TERMINALE/GUI della testata.

  Il cambio di superficie interrompe una sessione o un processo vivo: prima
  questa domanda era una finestra di sistema aperta dall'orchestratore
  (COM-004). Ora la testata riceve `needs_confirmation` con cio' che si
  interromperebbe e apre `AnchoredConfirm` sotto lo switch: la risposta resta
  dove e' nato il clic, nomina il lavoro in corso e, senza lavoro vivo, il
  cambio passa senza domande come prima.
-->
<script lang="ts">
	import ColumnTabs, { type ColumnTabItem } from '#lib/ui/ColumnTabs.svelte';
	import AnchoredConfirm from '#lib/ui/AnchoredConfirm.svelte';
	import type {
		SurfaceSwitchOutcome,
		SurfaceSwitchWork
	} from '#lib/lanes/laneOrchestrator.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		tabs,
		selected,
		projectId,
		onSwitch,
		ariaLabel,
		tabIdPrefix = 'surface-tab-',
		panelIdPrefix = 'surface-panel-'
	}: {
		tabs: ColumnTabItem[];
		selected: string;
		/** La corsia attiva al momento del clic: la conferma non cambia bersaglio
		 *  se nel frattempo si apre un'altra tessera. */
		projectId: string;
		/** `confirmed` salta la domanda: l'utente ha gia' risposto nel popover. */
		onSwitch: (
			projectId: string,
			target: 'terminal' | 'gui',
			confirmed: boolean
		) => Promise<SurfaceSwitchOutcome>;
		ariaLabel?: string;
		tabIdPrefix?: string;
		panelIdPrefix?: string;
	} = $props();

	let confirm = $state<{
		/** Il progetto del clic: la conferma non cambia bersaglio se nel
		 *  frattempo si apre un'altra tessera. */
		projectId: string;
		target: 'terminal' | 'gui';
		anchor: HTMLElement | null;
		work: SurfaceSwitchWork;
	} | null>(null);

	async function requestSurface(id: string) {
		if (id !== 'terminal' && id !== 'gui') return;
		const outcome = await onSwitch(projectId, id, false);
		if (outcome.kind !== 'needs_confirmation') return;
		// L'ancora e' la scheda appena premuta: `ColumnTabs` le da' un id stabile
		// con lo stesso prefisso che usa per `aria-controls` del pannello.
		confirm = {
			projectId,
			target: id,
			anchor: document.getElementById(`${tabIdPrefix}${id}`),
			work: outcome.work
		};
	}

	async function interruptAndSwitch() {
		const current = confirm;
		if (!current) return;
		// Con `confirmed` l'orchestratore esegue il cambio invece di chiedere:
		// quando la promessa si chiude il popover ha finito il suo lavoro.
		await onSwitch(current.projectId, current.target, true);
		confirm = null;
	}

	// La domanda appartiene alla testata del progetto da cui e' nata: se si apre
	// un'altra tessera, il popover non deve restare sopra un'altra corsia.
	$effect(() => {
		const current = confirm;
		if (current && current.projectId !== projectId) confirm = null;
	});

	const confirmTitle = $derived.by(() => {
		const work = confirm?.work;
		if (!work) return '';
		if (work.activity) return m.switch_surface_live_title_activity({ activity: work.activity });
		return work.surface === 'terminal'
			? m.switch_surface_live_title_terminal()
			: m.switch_surface_live_title_session();
	});
</script>

<ColumnTabs
	{tabs}
	{selected}
	{ariaLabel}
	{tabIdPrefix}
	{panelIdPrefix}
	onChange={(id) => void requestSurface(id)}
/>

<AnchoredConfirm
	open={confirm !== null}
	anchor={confirm?.anchor ?? null}
	placement="bottom-end"
	title={confirmTitle}
	body={confirm?.target === 'terminal'
		? m.switch_surface_live_body_terminal()
		: m.switch_surface_live_body_gui()}
	confirmLabel={confirm?.target === 'terminal'
		? m.switch_surface_interrupt_to_terminal()
		: m.switch_surface_interrupt_to_gui()}
	cancelLabel={confirm?.target === 'terminal'
		? m.switch_surface_stay_gui()
		: m.switch_surface_stay_terminal()}
	onConfirm={interruptAndSwitch}
	onCancel={() => (confirm = null)}
/>
