<!--
  DesignStage.svelte — Studio Design nella sua WebView (PERF-030).

  Stesse proprieta' di DesignSurface. La superficie gira nella pagina
  `/design` dentro un palco; qui si passano i cambi e si eseguono le richieste
  che toccano chat e schede. Senza palco si disegna `Inline`, come prima.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type DesignSurface from './DesignSurface.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { useProjectBackend } from '#lib/backend/projectScope.ts';
	import { invoke } from '#lib/backend/ipc.ts';
	import ColumnPlaceholder from '#lib/components/ColumnPlaceholder.svelte';
	import StageHost from '#lib/stage/StageHost.svelte';
	import { onStage } from '#lib/stage/bridge.ts';
	import { liveBuilds } from './liveBuild.svelte.ts';
	import { LIVE_BYTES_PER_MS, LIVE_MIN_MS, nextStageLabel, type DesignStageCall, type DesignStageProps } from './stage.ts';

	let { Inline, ...surface }: { Inline: typeof DesignSurface } & ComponentProps<typeof DesignSurface> = $props();

	const backend = useProjectBackend();
	const label = nextStageLabel();
	let host = $state<ReturnType<typeof StageHost> | null>(null);
	let listening = $state(false);

	const shared = $derived<DesignStageProps>({
		designId: surface.designId ?? null,
		revision: surface.revision ?? 0,
		sessionId: surface.sessionId ?? null,
		openDesigns: [...(surface.openDesigns ?? [])],
		active: surface.active ?? true
	});

	$effect(() => {
		if (listening) host?.send('props', shared);
	});

	$effect(() =>
		onStage<DesignStageCall>(label, 'call', ({ name, args }) => {
			const [first, second] = args as [string, string];
			if (name === 'designChange') surface.onDesignChange?.(first, second);
			else if (name === 'openDesign') surface.onOpenDesign?.(first, second);
			else if (name === 'detached') surface.onDetached?.();
			else if (name === 'abandoned') surface.onAbandoned?.();
			else {
				if (name === 'toChat') void surface.onToChat?.(first);
				else surface.onOpenChat?.(first, second ?? null);
				// Si continua a scrivere in chat: la tastiera lascia il palco.
				void invoke('stage_focus', { label: null }).catch(() => {});
			}
		})
	);

	// La tavola che l'agente sta scrivendo (SD-031) nasce nella sessione, che
	// vive in questa pagina. Si manda per intero, tanto piu' di rado quanto piu'
	// pesa: lo script comune di un design puo' superare il mezzo megabyte.
	let sentAt = 0;
	let pause = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (!listening || !surface.projectId) return;
		const builds = [...liveBuilds.all()].filter((build) => build.projectKey === surface.projectId && build.machine === backend.machine);
		clearTimeout(timer);
		const send = () => {
			sentAt = performance.now();
			pause = Math.max(LIVE_MIN_MS, JSON.stringify(builds).length / LIVE_BYTES_PER_MS);
			host?.send('live', builds);
		};
		const wait = sentAt + pause - performance.now();
		// La fine di una scrittura arriva subito: la tavola vera e' gia' salvata.
		if (wait <= 0 || builds.length === 0) send();
		else timer = setTimeout(send, wait);
	});
	$effect(() => () => clearTimeout(timer));
</script>

<StageHost
	bind:this={host}
	{label}
	name={m.design_title()}
	kind="design"
	active={shared.active}
	args={{
		projectPath: surface.projectPath,
		machine: backend.machine,
		projectId: surface.projectId ?? null,
		laneId: surface.laneId ?? null,
		props: shared
	}}
	onReady={() => (listening = true)}
>
	{#snippet fallback()}
		<Inline {...surface} />
	{/snippet}
	{#snippet placeholder()}
		<ColumnPlaceholder kind="editor" />
	{/snippet}
</StageHost>
