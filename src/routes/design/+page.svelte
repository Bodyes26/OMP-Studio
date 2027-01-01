<!--
  Studio Design fuori dalla pagina principale. Due casi:
  - finestra staccata (SD-014): Rust la apre con `design_window_open` e tiene
    progetto, macchina e design per la sua etichetta (`design_window_args`);
  - palco dentro la finestra di Studio (PERF-030): gli argomenti vengono da
    `stage_args`, i cambi e le richieste passano da `#lib/stage/bridge.ts`.
  Versioni e note stanno nell'archivio, non qui: staccare non perde nulla.
-->
<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { emit, invoke, isTauri, listen, LOCAL_MACHINE } from '#lib/backend/ipc.ts';
	import ProjectScope from '#lib/backend/ProjectScope.svelte';
	import DesignSurface from '#lib/design/DesignSurface.svelte';
	import { liveBuilds, type LiveBuild } from '#lib/design/liveBuild.svelte.ts';
	import type { DesignStageArgs, DesignStageCall, DesignStageProps } from '#lib/design/stage.ts';
	import { onStage, sendStage, shareInput } from '#lib/stage/bridge.ts';
	import { windowLabel } from '#lib/stores/windowBridge.ts';

	interface DesignWindowArgs {
		projectPath: string;
		machine: string | null;
		designId: string | null;
		projectId: string | null;
		laneId: string | null;
		title: string;
	}

	/** Nome del palco, se questa pagina ci vive dentro. */
	const stage = windowLabel?.startsWith('stage-') ? windowLabel : null;

	let args = $state<DesignWindowArgs | null>(null);
	let missing = $state(false);
	let revision = $state(0);
	let props = $state.raw<DesignStageProps | null>(null);

	const toChat = (text: string) => emit('studio-design-to-chat', { projectId: args?.projectId, laneId: args?.laneId, text });

	function call(name: DesignStageCall['name'], ...values: (string | null)[]) {
		if (stage) sendStage(stage, 'call', { name, args: values } satisfies DesignStageCall);
	}

	/** Senza schede, il design scelto si mostra in questa finestra. */
	function follow(id: string, name: string) {
		if (!args) return;
		args.designId = id;
		args.title = name;
	}

	// `<title>` non arriva alla barra della finestra: il titolo nativo va detto.
	// In un palco la finestra e' quella di Studio e il titolo resta il suo.
	$effect(() => {
		const title = args?.title;
		if (title && !stage && isTauri()) void getCurrentWindow().setTitle(`Studio Design · ${title}`);
	});

	$effect(() => {
		if (!stage) return;
		const label = stage;
		const stops = [
			onStage<DesignStageProps>(label, 'props', (next) => (props = next)),
			onStage<LiveBuild[]>(label, 'live', (builds) => {
				const writing = new Set(builds.map((build) => build.sessionId));
				for (const { sessionId } of [...liveBuilds.all()]) if (!writing.has(sessionId)) liveBuilds.set(sessionId, null);
				for (const build of builds) liveBuilds.set(build.sessionId, build);
			}),
			shareInput(label)
		];
		void invoke<DesignStageArgs | null>('stage_args').then(
			(value) => {
				if (!value) return void (missing = true);
				props = value.props;
				args = { ...value, designId: value.props.designId, title: '' };
				// Il palco si mostra adesso: la pagina ha gia' il suo sfondo.
				sendStage(label, 'ready');
			},
			() => (missing = true)
		);
		return () => stops.forEach((stop) => stop());
	});

	$effect(() => {
		if (stage) return;
		void invoke<DesignWindowArgs | null>('design_window_args').then(
			(value) => {
				args = value;
				missing = !value;
			},
			() => (missing = true)
		);
		// Staccare di nuovo dallo stesso progetto riporta qui il design scelto.
		const unlisten = listen<DesignWindowArgs>('design-window://args', (event) => {
			args = event.payload;
			revision += 1;
		});
		return () => void unlisten.then((stop) => stop());
	});
</script>

<svelte:head><title>Studio Design{args?.title ? ` · ${args.title}` : ''}</title></svelte:head>

<main class="design-window">
	{#if args}
		{#key `${args.machine ?? LOCAL_MACHINE}:${args.projectPath}`}
			<ProjectScope machine={args.machine ?? LOCAL_MACHINE}>
				{#if props}
					<DesignSurface
						projectPath={args.projectPath}
						projectId={args.projectId}
						laneId={args.laneId}
						sessionId={props.sessionId}
						designId={props.designId}
						revision={props.revision}
						active={props.active}
						openDesigns={props.openDesigns}
						onToChat={(text) => call('toChat', text)}
						onOpenChat={(id, prompt) => call('openChat', id, prompt)}
						onDetached={() => call('detached')}
						onAbandoned={() => call('abandoned')}
						onDesignChange={(id, name) => call('designChange', id, name)}
						onOpenDesign={(id, name) => call('openDesign', id, name)}
					/>
				{:else}
					<DesignSurface onToChat={args.projectId && args.laneId ? toChat : undefined} projectPath={args.projectPath} designId={args.designId} {revision} detached onDesignChange={follow} />
				{/if}
			</ProjectScope>
		{/key}
	{:else if missing}
		<p class="empty">{m.design_window_missing()}</p>
	{/if}
</main>

<style>
	.design-window {
		width: 100vw;
		height: 100vh;
		background: var(--bg-sunken);
		color: var(--ink);
		font-family: var(--font-ui);
	}

	.empty {
		padding: var(--space-6);
		color: var(--ink-muted);
	}
</style>
